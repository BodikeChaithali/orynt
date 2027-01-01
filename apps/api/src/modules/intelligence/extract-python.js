import { dedupeRelations, enclosingSymbol, hasToken, leadingComment, lineRange, newId, signatureOf, walk } from "./common.js";

const SKIP_IN_SCAN = new Set(["string", "comment"]);

// Built-in functions are never repository code, so they are not stored
const BUILTINS = new Set([
  "print", "len", "range", "str", "int", "float", "bool", "list", "dict", "set", "tuple", "frozenset", "bytes",
  "isinstance", "issubclass", "super", "open", "enumerate", "zip", "map", "filter", "sorted", "reversed", "min",
  "max", "sum", "any", "all", "abs", "round", "getattr", "setattr", "hasattr", "delattr", "type", "repr", "id",
  "iter", "next", "format", "input", "hash", "vars", "dir", "callable", "property", "staticmethod", "classmethod",
  "Exception", "ValueError", "TypeError", "KeyError", "RuntimeError", "NotImplementedError",
]);

/** { name, qualifier } for a callee or base-class node, or null when it is not a plain name. */
function pyRef(n) {
  if (n.type === "identifier") return { name: n.text, qualifier: null };
  if (n.type === "attribute") {
    const obj = n.childForFieldName("object");
    const attr = n.childForFieldName("attribute");
    if (!obj || !attr) return null;
    if (obj.type === "identifier") return { name: attr.text, qualifier: obj.text };
    if (obj.type === "call" && obj.childForFieldName("function")?.text === "super") return { name: attr.text, qualifier: "super" };
  }
  return null; // a.b.c() and f().g() are too dynamic to trace
}

export function extractPython(root, lines) {
  const symbols = [];
  const imports = [];
  const heritageRefs = [];
  const calls = [];

  function docstring(defNode) {
    const first = defNode.childForFieldName("body")?.namedChildren[0];
    if (first?.type !== "expression_statement") return null;
    const str = first.namedChildren[0];
    if (str?.type !== "string") return null;
    const m = str.text.match(/^[rRuUbBfF]{0,2}("""|'''|"|')([\s\S]*?)\1$/);
    return m ? m[2].trim().replace(/\s+/g, " ").slice(0, 500) : null;
  }

  function add({ name, kind, defNode, rangeNode, decorators = [], parent = null, isAsync = false }) {
    const { startLine, endLine } = lineRange(rangeNode);
    const comment = leadingComment(rangeNode);
    const sig = signatureOf(defNode.startPosition.row, defNode.childForFieldName("body"), lines, { python: true });
    const sym = {
      id: newId(),
      name,
      qualifiedName: parent ? `${parent.qualifiedName}.${name}` : name,
      kind,
      parentId: parent ? parent.id : null,
      signature: decorators.length ? `${decorators.join(" ")} ${sig}`.slice(0, 240) : sig,
      doc: docstring(defNode) ?? comment?.text ?? null,
      docStartLine: comment?.startLine ?? null,
      exported: !parent && !name.startsWith("_"), // Python convention: a leading underscore means private
      isAsync,
      startLine,
      endLine,
    };
    symbols.push(sym);
    return sym;
  }

  function addFunction(def, rangeNode, parent, decorators) {
    const name = def.childForFieldName("name")?.text;
    if (!name) return;
    add({ name, kind: parent ? "method" : "function", defNode: def, rangeNode, decorators, parent, isAsync: hasToken(def, "async") });
  }

  function addClass(def, rangeNode, parent, decorators) {
    const name = def.childForFieldName("name")?.text;
    if (!name) return;
    const cls = add({ name, kind: "class", defNode: def, rangeNode, decorators, parent });
    for (const base of def.childForFieldName("superclasses")?.namedChildren ?? []) {
      const ref = pyRef(base); // keyword arguments (metaclass=...) and subscripts (Generic[T]) are skipped
      if (ref) heritageRefs.push({ kind: "extends", fromSymbolId: cls.id, name: ref.name, qualifier: ref.qualifier, line: base.startPosition.row + 1 });
    }
    for (const m of def.childForFieldName("body")?.namedChildren ?? []) visit(m, cls);
  }

  function visit(node, parent = null) {
    switch (node.type) {
      case "function_definition":
        return addFunction(node, node, parent, []);
      case "class_definition":
        return addClass(node, node, parent, []);
      case "decorated_definition": {
        const def = node.childForFieldName("definition");
        if (!def) return;
        const decorators = node.namedChildren
          .filter((c) => c.type === "decorator")
          .map((c) => c.text.trim().split("\n")[0]);
        if (def.type === "function_definition") addFunction(def, node, parent, decorators);
        else if (def.type === "class_definition") addClass(def, node, parent, decorators);
        return;
      }
      case "expression_statement": {
        if (parent) return; // class-level assignments are not symbols
        const a = node.namedChildren[0];
        if (a?.type !== "assignment") return;
        const left = a.childForFieldName("left");
        if (left?.type !== "identifier") return;
        const name = left.text;
        add({ name, kind: /^[A-Z][A-Z0-9_]*$/.test(name) ? "constant" : "variable", defNode: node, rangeNode: node });
        return;
      }
      default:
    }
  }

  for (const node of root.namedChildren) visit(node);

  // imports and calls anywhere in the file (including inside functions and try/except)
  for (const node of walk(root, SKIP_IN_SCAN)) {
    if (node.type === "import_statement") {
      for (const c of node.namedChildren) {
        let target = null;
        let alias = null;
        if (c.type === "aliased_import") {
          target = c.childForFieldName("name");
          alias = c.childForFieldName("alias");
        } else if (c.type === "dotted_name") target = c;
        if (!target) continue;
        const bindings = [];
        if (alias) bindings.push({ imported: "*", local: alias.text });
        else if (!target.text.includes(".")) bindings.push({ imported: "*", local: target.text });
        imports.push({ kind: "import", source: target.text, names: [], bindings, line: node.startPosition.row + 1 });
      }
    } else if (node.type === "import_from_statement") {
      const mod = node.childForFieldName("module_name");
      if (!mod) continue;
      const names = [];
      const bindings = [];
      for (const c of node.namedChildren) {
        if (c.startIndex === mod.startIndex) continue;
        if (c.type === "dotted_name") {
          names.push(c.text);
          bindings.push({ imported: c.text, local: c.text });
        } else if (c.type === "aliased_import") {
          const n = c.childForFieldName("name");
          const al = c.childForFieldName("alias");
          if (n) {
            names.push(n.text);
            bindings.push({ imported: n.text, local: al ? al.text : n.text });
          }
        } else if (c.type === "wildcard_import") names.push("*");
      }
      imports.push({ kind: "from-import", source: mod.text, names, bindings, line: node.startPosition.row + 1 });
    } else if (node.type === "call") {
      const fn = node.childForFieldName("function");
      const ref = fn ? pyRef(fn) : null;
      if (!ref) continue;
      if (!ref.qualifier && BUILTINS.has(ref.name)) continue;
      calls.push({ kind: "calls", name: ref.name, qualifier: ref.qualifier, line: node.startPosition.row + 1 });
    }
  }

  const attributed = calls.map((c) => ({ ...c, fromSymbolId: enclosingSymbol(symbols, c.line)?.id ?? null }));
  return { symbols, imports, relations: dedupeRelations([...heritageRefs, ...attributed]) };
}