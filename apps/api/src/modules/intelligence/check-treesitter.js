import { GRAMMARS, getParser } from "./languages.js";

const SAMPLES = {
  javascript: "export function add(a, b) {\n  return a + b;\n}\n",
  typescript: "export interface User { id: number }\nfunction f(x: User): number { return x.id; }\n",
  tsx: "export const App = () => <div className=\"x\">hi</div>;\n",
  python: "def add(a, b):\n    return a + b\n",
};

// Newer versions expose hasError as a method, older ones as a property
const hasError = (n) => (typeof n.hasError === "function" ? n.hasError() : Boolean(n.hasError));

let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) console.log(`  ✔ ${name}`);
  else { failed++; console.log(`  ✘ ${name} ${detail}`); }
};

async function main() {
  for (const grammar of GRAMMARS) {
    console.log(grammar);
    try {
      const parser = await getParser(grammar);
      check("grammar loaded", true);

      const tree = parser.parse(SAMPLES[grammar]);
      const root = tree.rootNode;
      check(`parsed a sample (root node: ${root.type})`, root.type === "program" || root.type === "module", `got ${root.type}`);
      check("no syntax errors in valid code", !hasError(root));
      check("has child nodes", root.namedChildren.length > 0);
      check("line numbers are available", root.endPosition.row >= 1, JSON.stringify(root.endPosition));
      console.log(`    tree: ${root.toString().slice(0, 110)}…`);
      tree.delete();

      // broken code must not crash the parser: Tree-sitter returns a tree and flags the error
      const broken = parser.parse("function ( {{{ def ::: ");
      check("broken code does not crash, and is flagged", hasError(broken.rootNode));
      broken.delete();

      check("same parser is reused", (await getParser(grammar)) === parser);
    } catch (err) {
      failed++;
      console.log(`  ✘ crashed: ${err.message}`);
    }
  }

  const unknown = await getParser("cobol").then(() => false, () => true);
  console.log("unknown grammar");
  check("is rejected with an error", unknown);

  console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed ✔");
  process.exit(failed ? 1 : 0);
}

main();