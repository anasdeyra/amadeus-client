#!/usr/bin/env node
/**
 * Post-build step: write a tiny `package.json` into each dist subdir so that
 * Node treats the emitted `.js` files with the correct module type, even
 * though the package's root `package.json` does not declare `"type": "module"`.
 *
 *   dist/cjs/package.json  → {"type": "commonjs"}
 *   dist/esm/package.json  → {"type": "module"}
 *
 * This is the standard dual-package layout and lets us keep `.js` (not `.cjs`
 * / `.mjs`) filenames in both builds while still satisfying Node's ESM
 * resolver.
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const targets = [
  { dir: path.join(ROOT, "dist", "cjs"), type: "commonjs" },
  { dir: path.join(ROOT, "dist", "esm"), type: "module" },
];

for (const { dir, type } of targets) {
  if (!fs.existsSync(dir)) {
    console.error(`fix-dist: missing ${dir} — did the build run?`);
    process.exit(1);
  }
  const file = path.join(dir, "package.json");
  fs.writeFileSync(file, JSON.stringify({ type }, null, 2) + "\n");
  console.log(`fix-dist: wrote ${path.relative(ROOT, file)} (type=${type})`);
}
