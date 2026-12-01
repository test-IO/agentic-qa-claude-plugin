import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PLUGIN = "plugins/agentic-qa/.claude-plugin/plugin.json";
const SHIPPED = ["plugins/agentic-qa/", ".claude-plugin/", "manifest.json"];
const run = (command) => execSync(command, { encoding: "utf8" }).trim();

const tags = run("git tag --list 'v*' --sort=-v:refname").split("\n").filter(Boolean);
if (tags.length === 0) {
  console.log("No release tag yet; nothing to compare.");
  process.exit(0);
}

const lastTag = tags[0];
const changed = run(`git diff --name-only ${lastTag} -- ${SHIPPED.join(" ")}`);
const version = JSON.parse(readFileSync(PLUGIN, "utf8")).version;

if (changed && `v${version}` === lastTag) {
  console.error(`These files changed since ${lastTag}, but the version is still ${version}:\n${changed}`);
  console.error("Users installed from the marketplace only receive changes with a new version: npm run set-version -- <next>");
  process.exit(1);
}
console.log(changed ? `Version ${version} is newer than ${lastTag}.` : `No shipped files changed since ${lastTag}.`);
