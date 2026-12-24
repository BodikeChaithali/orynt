import { hasToken, leadingComment, lineRange, newId, signatureOf, stripQuotes, walk } from "./common.js";

const FUNC_VALUES = new Set(["arrow_function", "function_expression", "function", "generator_function"]);
const SKIP_IN_SCAN = new Set(["string", "template_string", "comment", "regex"]);

export function extractJavaScript(root, lines) {
  const symbols = [];
  const imports = [];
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
        add({ name, kind, rangeNode, bodyNode: node.childForFieldName("body"), exported });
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
      imports.push({ kind: "export-from", source: stripQuotes(source.text), names: clauseNames(node), line: node.startPosition.row + 1 });
      return;
    }
    const decl = node.childForFieldName("declaration");
    if (decl) return visitDeclaration(decl, node, true);

    const value = node.childForFieldName("value"); // export default <expression>
    if (value) {
      if (FUNC_VALUES.has(value.type)) {
        add({ name: "default", kind: "function", rangeNode: node, bodyNode: value.childForFieldName("body"), exported: true, isAsync: hasToken(value, "async") });
      } else if (value.type === "class") {
        add({ name: "default", kind: "class", rangeNode: node, bodyNode: value.childForFieldName("body"), exported: true });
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

  // 1) symbols: top-level declarations (and class members)
  for (const node of root.namedChildren) {
    if (node.type === "export_statement") handleExport(node);
    else if (node.type === "expression_statement") handleCommonJs(node);
    else visitDeclaration(node, node, false);
  }
  for (const s of symbols) if (!s.parentId && exportedNames.has(s.name)) s.exported = true;

  // 2) imports: static import, require(), dynamic import(), anywhere in the file
  for (const node of walk(root, SKIP_IN_SCAN)) {
    if (node.type === "import_statement") {
      const imp = parseImport(node);
      if (imp) imports.push(imp);
    } else if (node.type === "call_expression") {
      const fn = node.childForFieldName("function");
      if (!fn) continue;
      const isRequire = fn.type === "identifier" && fn.text === "require";
      const isDynamic = fn.type === "import";
      if (!isRequire && !isDynamic) continue;
      const first = node.childForFieldName("arguments")?.namedChildren[0];
      if (first && first.type === "string") {
        imports.push({ kind: isRequire ? "require" : "dynamic", source: stripQuotes(first.text), names: [], line: node.startPosition.row + 1 });
      }
    }
  }

  return { symbols, imports };
}

function parseImport(node) {
  let sourceNode = node.childForFieldName("source");
  const names = [];
  for (const c of node.namedChildren) {
    if (c.type === "import_clause") {
      for (const p of c.namedChildren) {
        if (p.type === "identifier") names.push("default");
        else if (p.type === "namespace_import") names.push("*");
        else if (p.type === "named_imports") {
          for (const s of p.namedChildren) {
            if (s.type !== "import_specifier") continue;
            const n = s.childForFieldName("name");
            if (n) names.push(n.text);
          }
        }
      }
    } else if (c.type === "import_require_clause") {
      sourceNode ??= c.namedChildren.find((x) => x.type === "string");
      names.push("default");
    }
  }
  if (!sourceNode) return null;
  return { kind: "import", source: stripQuotes(sourceNode.text), names, line: node.startPosition.row + 1 };
}