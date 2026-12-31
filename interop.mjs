// Optional integration test. Install vite and dotenv in a throwaway checkout.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadEnv } from "vite";
import { parse } from "dotenv";
import { compile, dotenv, parseManifest } from "./engine.mjs";
const example = parseManifest(readFileSync("example.json", "utf8"));
const plan = compile(example);
const dir = mkdtempSync(join(tmpdir(), "worktree-wires-"));
try {
  for (const tree of plan.trees) {
    const checkout = join(dir, tree.id);
    mkdirSync(checkout);
    const text = dotenv(plan, tree.id);
    writeFileSync(join(checkout, ".env.local"), text);
    const expected = Object.fromEntries(tree.bindings.map((b) => [b.key, b.value]));
    assert.deepEqual(parse(text), expected);
    const vite = loadEnv("development", checkout, "VITE_");
    for (const [key, value] of Object.entries(expected)) {
      if (!key.startsWith("VITE_")) continue;
      if (Object.hasOwn(process.env, key))
        throw new Error("Use a clean test environment without overrides.");
      assert.equal(vite[key], value);
    }
  }
  console.log(
    "PASS dotenv and Vite loaded the planned local assignments across four fixture trees.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
