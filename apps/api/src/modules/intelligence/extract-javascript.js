import {
  dedupeRelations, enclosingSymbol, hasToken, leadingComment, lineRange, newId, signatureOf, stripQuotes, walk,
} from "./common.js";

const FUNC_VALUES = new Set(["arrow_function", "function_expression", "function", "generator_function"]);
const SKIP_IN_SCAN = new Set(["string", "template_string", "comment", "regex"]);

// Calls on these globals are never repository code, so they are not stored
const NOISE_QUALIFIERS = new Set([
  "console", "Math", "JSON", "Object", "Array", "Promise", "String", "Number", "Boolean", "Date", "RegExp",
  "Symbol", "Reflect", "Error", "Map", "Set", "Buffer", "process", "window", "document", "globalThis",
]);

/** { name, qualifier } for a callee or base-class node, or null when it is not a plain name. */
function nameRef(n) {
  switch (n.type) {
    case "identifier":
    case "type_identifier":
      return { name: n.text, qualifier: null };
    case "member_expression": {
      const obj = n.childForFieldName("object");
      const prop = n.childForFieldName("property");
      if (!obj || !prop || prop.type !== "property_identifier") return null;
      if (obj.type === "this" || obj.type === "super") return { name: prop.text, qualifier: obj.type };
      if (obj.type === "identifier") return { name: prop.text, qualifier: obj.text };
      return null; // a.b.c() and f().g() are too dynamic to trace
    }
    case "nested_type_identifier": {
      const parts = n.text.split(".");
      return parts.length === 2 ? { name: parts[1], qualifier: parts[0] } : null;
    }
    case "generic_type": {
      const inner = n.childForFieldName("name");
      return inner ? nameRef(inner) : null;
    }
    default:
      return null;
  }
}

/** `const x = require("m")` and `const { a, b: c } = require("m")` → the local names they create. */
function requireBindings(callNode) {
  const parent = callNode.parent;
  if (!parent || parent.type !== "variable_declarator") return [];
  const value = parent.childForFieldName("value");
  if (!value || value.startIndex !== callNode.startIndex || value.endIndex !== callNode.endIndex) return [];
  const target = parent.childForFieldName("name");
  if (!target) return [];
  if (target.type === "identifier") return [{ imported: "*", local: target.text }];
  if (target.type !== "object_pattern") return [];
  const out = [];
  for (const p of target.namedChildren) {
    if (p.type === "shorthand_property_identifier_pattern") out.push({ imported: p.text, local: p.text });
    else if (p.type === "pair_pattern") {
      const k = p.childForFieldName("key");
      const v = p.childForFieldName("value");
      if (k && v && v.type === "identifier") out.push({ imported: stripQuotes(k.text), local: v.text });
    }
  }
  return out;
}

export function extractJavaScript(root, lines) {
  const symbols = [];
  const imports = [];
  const heritageRefs = [];
  const calls = [];
  const exportedNames = new Set();

  function add({ name, kind, rangeNode, bodyNode = null, parent = null, exported = false, isAsync = false }) {
    const { startLine, endLine } = lineRange(rangeNode);
    const doc = leadingComment(rangeNode);
    const sym = {
      id: newId(),
      name,
      qualifiedName: parent ? `${parent.qualifiedName}.${name}` : name,
      kind,
      parentId: parent ? parent.id : null,
      signature: signatureOf(rangeNode.startPosition.row, bodyNode, lines),
      doc: doc?.text ?? null,
      docStartLine: doc?.startLine ?? null,
      exported,
      isAsync,
      startLine,
      endLine,
    };
    symbols.push(sym);
    return sym;
  }

  function pushHeritage(kind, from, node) {
    const ref = nameRef(node);
    if (ref) heritageRefs.push({ kind, fromSymbolId: from.id, name: ref.name, qualifier: ref.qualifier, line: node.startPosition.row + 1 });
  }

  /** class A extends B implements C  /  interface A extends B */
  function classHeritage(node, sym) {
    for (const h of node.namedChildren) {
      if (h.type === "class_heritage") {
        const clauses = h.namedChildren.filter((c) => c.type === "extends_clause" || c.type === "implements_clause");
        if (clauses.length === 0) {
          if (h.namedChildren[0]) pushHeritage("extends", sym, h.namedChildren[0]); // plain JavaScript
        } else {
          for (const c of clauses) {
            const kind = c.type === "implements_clause" ? "implements" : "extends";
            for (const t of c.namedChildren) pushHeritage(kind, sym, t);
          }
        }
      } else if (h.type === "extends_type_clause" || h.type === "extends_clause") {
        for (const t of h.namedChildren) pushHeritage("extends", sym, t); // interface extends
      }
    }
  }

  function memberName(m) {
    const n = m.childForFieldName("name") ?? m.childForFieldName("property");
    if (!n || n.type === "computed_property_name") return null;
    return stripQuotes(n.text);
  }

  function addMember(m, cls) {
    switch (m.type) {
      case "method_definition":
      case "abstract_method_signature":
      case "method_signature": {
        const name = memberName(m);
        if (!name) return;
        add({ name, kind: "method", rangeNode: m, bodyNode: m.childForFieldName("body"), parent: cls, isAsync: hasToken(m, "async") });
        return;
      }
      case "public_field_definition":
      case "field_definition": {
        // only fields holding a function (handler = () => {}) count as methods
        const value = m.childForFieldName("value");
        if (!value || !FUNC_VALUES.has(value.type)) return;
        const name = memberName(m);
        if (!name) return;
        add({ name, kind: "method", rangeNode: m, bodyNode: value.childForFieldName("body"), parent: cls, isAsync: hasToken(value, "async") });
        return;
      }
      default:
    }
  }

  function addClass(node, rangeNode, exported) {
    const nameNode = node.childForFieldName("name");
    if (!nameNode) return;
    const body = node.childForFieldName("body");
    const cls = add({ name: nameNode.text, kind: "class", rangeNode, bodyNode: body, exported });
    classHeritage(node, cls);
    for (const m of body?.namedChildren ?? []) addMember(m, cls);
  }

  function visitDeclaration(node, rangeNode, exported) {
    switch (node.type) {
      case "function_declaration":
      case "generator_function_declaration": {
        const name = node.childForFieldName("name")?.text;
        if (!name) return;
        add({ name, kind: "function", rangeNode, bodyNode: node.childForFieldName("body"), exported, isAsync: hasToken(node, "async") });
        return;
      }
      case "class_declaration":
      case "abstract_class_declaration":
        addClass(node, rangeNode, exported);
        return;
      case "interface_declaration":
      case "type_alias_declaration":
      case "enum_declaration": {
        const name = node.childForFieldName("name")?.text;
        if (!name) return;
        const kind = node.type === "interface_declaration" ? "interface" : node.type === "enum_declaration" ? "enum" : "type";
        const sym = add({ name, kind, rangeNode, bodyNode: node.childForFieldName("body"), exported });
        if (kind === "interface") classHeritage(node, sym);
        return;
      }
      case "internal_module":
      case "module": {
        const name = node.childForFieldName("name")?.text;
        if (name) add({ name: stripQuotes(name), kind: "namespace", rangeNode, bodyNode: node.childForFieldName("body"), exported });
        return;
      }
      case "ambient_declaration":
        for (const c of node.namedChildren) visitDeclaration(c, rangeNode, exported);
        return;
      case "lexical_declaration":
      case "variable_declaration": {
        const isConst = node.type === "lexical_declaration" && node.children[0]?.type === "const";
        for (const d of node.namedChildren) {
          if (d.type !== "variable_declarator") continue;
          const nameNode = d.childForFieldName("name");
          if (!nameNode || nameNode.type !== "identifier") continue; // skip destructuring
          const value = d.childForFieldName("value");
          if (value && FUNC_VALUES.has(value.type)) {
            add({ name: nameNode.text, kind: "function", rangeNode, bodyNode: value.childForFieldName("body"), exported, isAsync: hasToken(value, "async") });
          } else if (value?.type === "call_expression" && value.childForFieldName("function")?.text === "require") {
            continue; // recorded as an import instead
          } else {
            add({ name: nameNode.text, kind: isConst ? "constant" : "variable", rangeNode, exported });
          }
        }
        return;
      }
      default:
    }
  }

  function clauseNames(exportNode) {
    if (exportNode.children.some((c) => c.type === "*" || c.type === "namespace_export")) return ["*"];
    const names = [];
    for (const c of exportNode.namedChildren) {
      if (c.type !== "export_clause") continue;
      for (const spec of c.namedChildren) {
        const n = spec.childForFieldName("name");
        if (n) names.push(n.text);
      }
    }
    return names;
  }

  function handleExport(node) {
    const source = node.childForFieldName("source");
    if (source) {
      imports.push({ kind: "export-from", source: stripQuotes(source.text), names: clauseNames(node), bindings: [], line: node.startPosition.row + 1 });
      return;
    }
    const decl = node.childForFieldName("declaration");
    if (decl) return visitDeclaration(decl, node, true);

    const value = node.childForFieldName("value"); // export default <expression>
    if (value) {
      if (FUNC_VALUES.has(value.type)) {
        add({ name: "default", kind: "function", rangeNode: node, bodyNode: value.childForFieldName("body"), exported: true, isAsync: hasToken(value, "async") });
      } else if (value.type === "class") {
        const sym = add({ name: "default", kind: "class", rangeNode: node, bodyNode: value.childForFieldName("body"), exported: true });
        classHeritage(value, sym);
      } else if (value.type === "identifier") {
        exportedNames.add(value.text);
      }
      return;
    }
    for (const n of clauseNames(node)) exportedNames.add(n); // export { a, b }
  }

  /** module.exports = ... and exports.foo = ... (CommonJS) */
  function handleCommonJs(stmt) {
    const expr = stmt.namedChildren[0];
    if (!expr || expr.type !== "assignment_expression") return;
    const left = expr.childForFieldName("left");
    const right = expr.childForFieldName("right");
    if (!left || !right || left.type !== "member_expression") return;

    if (left.text === "module.exports") {
      if (right.type === "identifier") exportedNames.add(right.text);
      else if (right.type === "object") {
        for (const c of right.namedChildren) {
          if (c.type === "shorthand_property_identifier") exportedNames.add(c.text);
          else if (c.type === "pair") {
            const k = c.childForFieldName("key");
            if (k) exportedNames.add(stripQuotes(k.text));
          }
        }
      } else if (FUNC_VALUES.has(right.type)) {
        add({ name: "module.exports", kind: "function", rangeNode: stmt, bodyNode: right.childForFieldName("body"), exported: true, isAsync: hasToken(right, "async") });
      }
      return;
    }
    const obj = left.childForFieldName("object")?.text;
    const prop = left.childForFieldName("property")?.text;
    if ((obj === "exports" || obj === "module.exports") && prop) {
      if (FUNC_VALUES.has(right.type)) {
        add({ name: prop, kind: "function", rangeNode: stmt, bodyNode: right.childForFieldName("body"), exported: true, isAsync: hasToken(right, "async") });
      } else {
        add({ name: prop, kind: "variable", rangeNode: stmt, exported: true });
      }
    }
  }

  function addCall(calleeNode, atNode) {
    const ref = nameRef(calleeNode);
    if (!ref) return;
    if (!ref.qualifier && ref.name === "require") return;
    if (ref.qualifier && NOISE_QUALIFIERS.has(ref.qualifier)) return;
    calls.push({ kind: "calls", name: ref.name, qualifier: ref.qualifier, line: atNode.startPosition.row + 1 });
  }

  // 1) symbols: top-level declarations (and class members)
  for (const node of root.namedChildren) {
    if (node.type === "export_statement") handleExport(node);
    else if (node.type === "expression_statement") handleCommonJs(node);
    else visitDeclaration(node, node, false);
  }
  for (const s of symbols) if (!s.parentId && exportedNames.has(s.name)) s.exported = true;

  // 2) imports and calls, anywhere in the file
  for (const node of walk(root, SKIP_IN_SCAN)) {
    if (node.type === "import_statement") {
      const imp = parseImport(node);
      if (imp) imports.push(imp);
    } else if (node.type === "call_expression") {
      const fn = node.childForFieldName("function");
      if (!fn) continue;
      const isRequire = fn.type === "identifier" && fn.text === "require";
      const isDynamic = fn.type === "import";
      if (isRequire || isDynamic) {
        const first = node.childForFieldName("arguments")?.namedChildren[0];
        if (first && first.type === "string") {
          imports.push({
            kind: isRequire ? "require" : "dynamic",
            source: stripQuotes(first.text),
            names: [],
            bindings: isRequire ? requireBindings(node) : [],
            line: node.startPosition.row + 1,
          });
        }
        continue;
      }
      addCall(fn, node);
    } else if (node.type === "new_expression") {
      const ctor = node.childForFieldName("constructor");
      if (ctor) addCall(ctor, node);
    } else if (node.type === "jsx_self_closing_element" || node.type === "jsx_opening_element") {
      const n = node.childForFieldName("name"); // <Header /> renders the Header component
      if (n && n.type === "identifier" && /^[A-Z]/.test(n.text)) {
        calls.push({ kind: "calls", name: n.text, qualifier: null, line: node.startPosition.row + 1 });
      }
    }
  }

  const attributed = calls.map((c) => ({ ...c, fromSymbolId: enclosingSymbol(symbols, c.line)?.id ?? null }));
  return { symbols, imports, relations: dedupeRelations([...heritageRefs, ...attributed]) };
}

function parseImport(node) {
  let sourceNode = node.childForFieldName("source");
  const names = [];
  const bindings = [];
  for (const c of node.namedChildren) {
    if (c.type === "import_clause") {
      for (const p of c.namedChildren) {
        if (p.type === "identifier") {
          names.push("default");
          bindings.push({ imported: "default", local: p.text });
        } else if (p.type === "namespace_import") {
          names.push("*");
          const id = p.namedChildren.find((x) => x.type === "identifier");
          if (id) bindings.push({ imported: "*", local: id.text });
        } else if (p.type === "named_imports") {
          for (const s of p.namedChildren) {
            if (s.type !== "import_specifier") continue;
            const n = s.childForFieldName("name");
            if (!n) continue;
            names.push(n.text);
            const alias = s.childForFieldName("alias");
            bindings.push({ imported: n.text, local: alias ? alias.text : n.text });
          }
        }
      }
    } else if (c.type === "import_require_clause") {
      sourceNode ??= c.namedChildren.find((x) => x.type === "string");
      names.push("default");
      const id = c.namedChildren.find((x) => x.type === "identifier");
      if (id) bindings.push({ imported: "*", local: id.text });
    }
  }
  if (!sourceNode) return null;
  return { kind: "import", source: stripQuotes(sourceNode.text), names, bindings, line: node.startPosition.row + 1 };
}