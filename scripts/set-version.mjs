import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) {
  console.error("Usage: npm run set-version -- <major.minor.patch>");
  process.exit(1);
}

const update = (path, apply) => {
  const json = JSON.parse(readFileSync(path, "utf8"));
  apply(json);
  writeFileSync(path, `${JSON.stringify(json, null, 2)}\n`);
  console.log(`${path} -> ${version}`);
};

update("package.json", (json) => (json.version = version));
update("package-lock.json", (json) => {
  json.version = version;
  if (json.packages?.[""]) json.packages[""].version = version;
});
update("plugins/agentic-qa/.claude-plugin/plugin.json", (json) => (json.version = version));
update(".claude-plugin/marketplace.json", (json) => json.plugins.forEach((plugin) => (plugin.version = version)));
update("manifest.json", (json) => (json.version = version));

execSync("node build.mjs", { stdio: "inherit" });
console.log("dist/ rebuilt");
