import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

async function measure(dir) {
  const files = [];
  async function visit(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) await visit(full);
      else if (entry.isFile() && entry.name.endsWith(".js")) files.push(full);
    }
  }
  await visit(dir);
  if (!files.length) throw Error(`No JavaScript output found in ${dir}`);
  const entry = await readFile(join(dir, "index.js"));
  if (!entry.length) throw Error(`Empty package entry in ${dir}`);
  const sizes = await Promise.all(
    files.map(async (path) => gzipSync(await readFile(path)).length),
  );
  return {
    entry: gzipSync(entry).length,
    total: sizes.reduce((a, b) => a + b, 0),
    files: files.length,
  };
}

const [currentDir, baselineDir] = process.argv.slice(2);
if (!currentDir || !baselineDir)
  throw Error("Usage: compare-package-size.mjs CURRENT_DIST BASELINE_DIST");
const [current, baseline] = await Promise.all([
  measure(currentDir),
  measure(baselineDir),
]);
let failed = false;
for (const key of ["entry", "total"]) {
  const allowance = Math.max(4096, Math.ceil(baseline[key] * 0.01));
  console.log(
    `size ${key}: baseline=${baseline[key]} current=${current[key]} allowed_delta=${allowance}`,
  );
  if (current[key] > baseline[key] + allowance) failed = true;
}
console.log(
  `JavaScript files: baseline=${baseline.files} current=${current.files}`,
);
if (failed) throw Error("Package size regression exceeds 1% or 4 KiB");
