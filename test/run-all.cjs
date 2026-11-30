"use strict";

// Runs the Node test suite of the broker client, one file at a time, and stops at
// the first failure.
//
//   node test/run-all.cjs           every test in test/client
//   node test/run-all.cjs status    only files whose path contains "status"
//
// The tests use no framework: each file prints PASS/FAIL lines and exits
// non-zero on failure, which is all this runner needs. They load the REAL
// renderer files in a vm, so the code that ships is the code that is tested.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const TEST_DIR = path.join(__dirname, "client");

function collect() {
  return fs
    .readdirSync(TEST_DIR)
    .filter((file) => file.endsWith(".test.cjs"))
    .sort()
    .map((file) => path.join(TEST_DIR, file));
}

const filters = process.argv.slice(2);
const files = collect().filter((file) => {
  if (filters.length === 0) return true;
  const relative = path.relative(__dirname, file).replace(/\\/g, "/");
  return filters.some((needle) => relative.includes(needle));
});

if (files.length === 0) {
  console.error("No tests matched: " + (filters.join(" ") || "(all)"));
  process.exit(1);
}

let passed = 0;
for (const file of files) {
  const relative = path.relative(process.cwd(), file).replace(/\\/g, "/");
  console.log("\n=== " + relative + " ===");

  const result = spawnSync(process.execPath, [file], { stdio: "inherit" });
  if (result.status !== 0) {
    console.error("\nFAILED: " + relative);
    process.exit(result.status || 1);
  }
  passed++;
}

console.log("\n" + passed + " test files passed");
