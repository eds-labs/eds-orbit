import { readFile, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// A single module without runtime imports: no bundler or new dependency needed.
const source = await readFile(
  new URL("./src/index.ts", import.meta.url),
  "utf8",
);
const result = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2020,
    module: ts.ModuleKind.ES2020,
    removeComments: true,
  },
  fileName: "index.ts",
});
const directory = new URL("./dist/", import.meta.url);
await mkdir(directory, { recursive: true });
const output = new URL("orbit-analytics.js", directory);
await writeFile(output, result.outputText);
process.stdout.write(
  `${fileURLToPath(output)} (${Buffer.byteLength(result.outputText)} bytes)\n`,
);
