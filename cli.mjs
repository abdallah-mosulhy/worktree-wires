#!/usr/bin/env node
import { openSync, closeSync, readSync, fstatSync, statSync } from "node:fs";
import { parseManifest, compile, dotenv, audit, diff, swap } from "./engine.mjs";
const help = [
  "worktree-wires <plan.json | --demo> [command]",
  "  --env TREE                    Print this checkout's planned assignments",
  "  --audit TREE FILE [--json]    Check a local snippet. Use - for stdin",
  "  --diff NEW-PLAN [--json]      Show added, removed or changed assignments",
  "  --swap ROLE GROUP GROUP       Print a revised plan as JSON",
  "  --json                        Show the compiled plan",
  "No command prints a summary. Audit drift exits 1. Invalid input exits 2.",
].join("\n");
function read(source) {
  let fd;
  const pipe = source === "-";
  try {
    if (!pipe && !statSync(source).isFile()) throw Error();
    fd = pipe ? 0 : openSync(source, "r");
    if (!pipe && !fstatSync(fd).isFile()) throw Error();
    const data = Buffer.alloc(800001);
    let length = 0;
    while (length < data.length) {
      const count = readSync(fd, data, length, data.length - length);
      if (!count) break;
      length += count;
    }
    if (length === data.length) throw Error();
    return new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(0, length));
  } catch {
    throw Error("Expected a readable UTF-8 file up to 800,000 bytes.");
  } finally {
    if (!pipe && fd !== undefined) closeSync(fd);
  }
}
function run(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(help);
    return 0;
  }
  const [file, ...command] = args;
  if (!file || file === "-" || (file.startsWith("-") && file !== "--demo")) throw Error(help);
  const input = parseManifest(
    read(file === "--demo" ? new URL("./example.json", import.meta.url) : file),
  );
  const plan = compile(input);
  const json = command.at(-1) === "--json";
  if (json) command.pop();
  const [cmd, a, b, c] = command;
  const print = (data) => console.log(JSON.stringify(data, null, 2));
  if (!cmd) {
    if (json) print(plan);
    else
      for (const t of plan.trees)
        console.log(t.id + "  " + t.origin + "  [" + t.groups.join(", ") + "]");
  } else if (cmd === "--env" && command.length === 2 && !json)
    process.stdout.write(dotenv(plan, a));
  else if (cmd === "--swap" && command.length === 4 && !json) print(swap(input, a, b, c));
  else if (cmd === "--audit" && command.length === 3) {
    dotenv(plan, a);
    const result = audit(plan, a, read(b));
    if (json) print(result);
    else
      for (const r of result.rows)
        console.log(
          r.status +
            "  " +
            r.key +
            " → " +
            (r.target ?? "shared host") +
            (r.observed ? "  (points to " + r.observed + ")" : ""),
        );
    return result.ok ? 0 : 1;
  } else if (cmd === "--diff" && command.length === 2) {
    const changes = diff(plan, compile(parseManifest(read(a))));
    if (json) print(changes);
    else if (!changes.length) console.log("No assignment changes.");
    else
      for (const d of changes)
        console.log(
          d.tree + "  " + d.key + "  " + (d.before ?? "(new)") + " → " + (d.after ?? "(removed)"),
        );
  } else throw Error(help);
  return 0;
}
try {
  process.exitCode = run(process.argv.slice(2));
} catch (e) {
  console.error(e.message);
  process.exitCode = 2;
}
