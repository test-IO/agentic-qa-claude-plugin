"use strict";
var found = process.versions.node;
if (Number(found.split(".")[0]) < 20) {
  process.stderr.write("Agentic QA needs Node.js 20 or newer, found " + found + ". Install it from https://nodejs.org and restart Claude.\n");
  process.exit(1);
}
require("./server.cjs");
