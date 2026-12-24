import { hasToken, leadingComment, lineRange, newId, signatureOf, walk } from "./common.js";

const SKIP_IN_SCAN = new Set(["string", "comment"]);

export function extractPython(root, lines) {
  const symbols = [];
  const imports = [];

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

  // imports anywhere in the file (including inside functions and try/except)
  for (const node of walk(root, SKIP_IN_SCAN)) {
    if (node.type === "import_statement") {
      for (const c of node.namedChildren) {
        const target = c.type === "aliased_import" ? c.childForFieldName("name") : c.type === "dotted_name" ? c : null;
        if (target) imports.push({ kind: "import", source: target.text, names: [], line: node.startPosition.row + 1 });
      }
    } else if (node.type === "import_from_statement") {
      const mod = node.childForFieldName("module_name");
      if (!mod) continue;
      const names = [];
      for (const c of node.namedChildren) {
        if (c.startIndex === mod.startIndex) continue;
        if (c.type === "dotted_name") names.push(c.text);
        else if (c.type === "aliased_import") {
          const n = c.childForFieldName("name");
          if (n) names.push(n.text);
        } else if (c.type === "wildcard_import") names.push("*");
      }
      imports.push({ kind: "from-import", source: mod.text, names, line: node.startPosition.row + 1 });
    }
  }

  return { symbols, imports };
}