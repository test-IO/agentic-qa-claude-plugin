import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const DIST = "plugins/agentic-qa/dist";

await build({
  entryPoints: ["src/server.ts"],
  outfile: `${DIST}/server.cjs`,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  define: { __VERSION__: JSON.stringify(version) },
});

copyFileSync("src/logo-128.png", `${DIST}/logo-128.png`);

writeFileSync(
  `${DIST}/launch.cjs`,
  `"use strict";
var found = process.versions.node;
if (Number(found.split(".")[0]) < 20) {
  process.stderr.write("Agentic QA needs Node.js 20 or newer, found " + found + ". Install it from https://nodejs.org and restart Claude.\\n");
  process.exit(1);
}
require("./server.cjs");
`,
);
