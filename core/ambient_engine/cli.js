#!/usr/bin/env node
"use strict";

const path = require("path");
const manager = require("./daemon_manager");
const ambient = require("./index");
const { AmbientEngine } = require("./index");

const args = process.argv.slice(2);
const command = args[0] || "status";
const wsIndex = args.indexOf("--workspace");
const workspace = path.resolve(wsIndex >= 0 ? args[wsIndex + 1] : process.cwd());

function print(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

if (command === "start") {
  print(manager.start({ workspace }));
} else if (command === "stop") {
  print(manager.stop({ workspace }));
} else if (command === "restart") {
  print(manager.restart({ workspace }));
} else if (command === "scan") {
  const engine = new AmbientEngine({ workspace });
  engine.init({ cold: false });
  const result = engine.scan("cli");
  print({ ...result, status: engine.status() });
  engine.close();
} else if (command === "context") {
  const query = args.slice(1).filter((item) => item !== "--workspace" && item !== workspace).join(" ") || "fitur apa saja";
  print(ambient.context(query, { workspace }));
} else {
  print(manager.status({ workspace }));
}
