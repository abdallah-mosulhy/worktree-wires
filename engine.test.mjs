import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile, parseManifest, dotenv, audit, diff, swap } from "./engine.mjs";
const raw = readFileSync("example.json", "utf8");
const stale = readFileSync("stale.txt", "utf8");
const input = () => parseManifest(raw);
const plan = compile(input()),
  ui = "ui-checkout",
  planned = dotenv(plan, ui);
function rejection(edit, pattern) {
  const config = input();
  edit(config);
  assert.throws(() => compile(config), pattern);
}
function cli(args, stdin = "") {
  const r = spawnSync(process.execPath, ["cli.mjs", ...args], { input: stdin, encoding: "utf8" });
  assert.ifError(r.error);
  return r;
}

test("Generate frontend HTTP and WS plus reciprocal backend origin", () => {
  assert.equal(
    planned,
    "PORT=5174\nVITE_API_URL=http://localhost:8081/v1\nVITE_EVENTS_URL=ws://localhost:8081/events\n",
  );
  assert.equal(dotenv(plan, "tax-214"), "PORT=8081\nWEB_ORIGIN=http://localhost:5174\n");
});
test("Identify the other tree by declared authority without echoing the snippet", () => {
  const r = audit(plan, ui, stale);
  assert.equal(r.ok, false);
  assert.deepEqual(
    r.rows.map((x) => x.status),
    ["ok", "other-tree", "ok"],
  );
  assert.equal(r.rows[1].observed, "server-main");
  assert.equal(r.rows[1].target, "tax-214");
  assert.ok(!JSON.stringify(r).includes("8080"));
});
test("Every rendered snippet checks cleanly", () => {
  for (const t of plan.trees) assert.ok(audit(plan, t.id, dotenv(plan, t.id)).ok);
});
test("Swapping two APIs updates six assignments without moving ports", () => {
  const before = input(),
    after = swap(before, "api", "main", "checkout");
  const d = diff(compile(before), compile(after));
  assert.deepEqual(before, input());
  assert.equal(d.length, 6);
  assert.deepEqual(
    [...new Set(d.map((r) => r.tree))],
    ["server-main", "tax-214", "ui-checkout", "ui-main"],
  );
  assert.ok(d.every((row) => row.key !== "PORT"));
  assert.deepEqual(swap(after, "api", "main", "checkout"), before);
});
test("All permutations of three distinct backends preserve reciprocal bindings", () => {
  const config = input();
  config.services.web.trees.third = 5175;
  config.services.api.trees.beta = 8082;
  config.groups.more = { web: "third", api: "beta" };
  const ids = Object.keys(config.services.api.trees);
  for (const a of ids)
    for (const b of ids)
      for (const c of ids) {
        if (new Set([a, b, c]).size !== 3) continue;
        Object.values(config.groups).forEach((g, i) => (g.api = [a, b, c][i]));
        const p = compile(config);
        for (const { web, api } of Object.values(config.groups)) {
          assert.ok(
            dotenv(p, web).includes("http://localhost:" + config.services.api.trees[api] + "/v1"),
          );
          assert.ok(
            dotenv(p, api).includes(
              "WEB_ORIGIN=http://localhost:" + config.services.web.trees[web] + "\n",
            ),
          );
        }
      }
});
test("Reject invalid swaps", () => {
  assert.throws(() => swap(input(), "other", "main", "checkout"));
  assert.throws(() => swap(input(), "api", "main", "main"));
});
test("Added and removed bindings have explicit null values", () => {
  const config = input();
  delete config.services.web.env.VITE_EVENTS_URL;
  config.services.api.env.WEB_PORT = "web.port";
  const d = diff(plan, compile(config));
  assert.equal(d.filter((r) => r.after === null).length, 2);
  assert.equal(d.filter((r) => r.before === null).length, 2);
  assert.deepEqual(diff(plan, compile(input())), []);
});
test("TLS, IPv6 and custom literal paths", () => {
  const m = input();
  m.services.api.trees["tax-214"] = { host: "[::1]", tls: true, port: 8443 };
  m.services.web.env.API_HOST = "api.host";
  m.services.web.env.API_PORT = "api.port";
  const text = dotenv(compile(m), ui);
  assert.ok(text.includes("https://[::1]:8443/v1"));
  assert.ok(text.includes("wss://[::1]:8443/events"));
  assert.ok(text.includes("API_HOST=[::1]\nAPI_PORT=8443\n"));
});
test("Status distinguishes wrong tree, scheme, suffix and unknown authority", () => {
  for (const [v, status, observed] of [
    ["https://localhost:8081/v1", "mismatch", "tax-214"],
    ["http://localhost:8081/v2", "mismatch", "tax-214"],
    ["http://localhost:8080", "other-tree", "server-main"],
    ["http://localhost:8080.example/v1", "mismatch", null],
    ["http://127.0.0.1:8080/v1", "mismatch", null],
    ["http://localhost:8080@other.invalid/", "mismatch", null],
    ["http://localhost:8888", "mismatch", null],
  ]) {
    const r = audit(plan, ui, "VITE_API_URL=" + v).rows[1];
    assert.deepEqual([r.status, r.observed], [status, observed]);
  }
});
test("Simple quoted values, export, BOM, whitespace, comments and CRLF", () => {
  const snippet =
    "\ufeff# sample\r\n" +
    planned
      .trim()
      .split("\n")
      .map((line) => {
        const [k, v] = line.split("=");
        return "export " + k + " = '" + v + "' # local";
      })
      .join("\r\n");
  assert.equal(audit(plan, ui, snippet).ok, true);
});
test("No interpolation, guessing precedence or reporting unrelated assignments", () => {
  const r = audit(plan, ui, "PORT=5174\nPORT=5174\nVITE_API_URL=$API\nOTHER=private-value");
  assert.deepEqual(
    r.rows.map((x) => x.status),
    ["duplicate", "dynamic", "missing"],
  );
  assert.ok(!JSON.stringify(r).includes("private-value"));
});
test("Reject malformed, escaped, multiline and oversized input", () => {
  for (const line of [
    "oops",
    'PORT="abc',
    "KEY=multi word",
    "KEY=x\\y",
    "A=\0",
    "A=" + "a".repeat(200000),
  ])
    assert.throws(() => audit(plan, ui, line));
});
test("A stale port number identifies the other checkout", () => {
  assert.equal(audit(plan, ui, "PORT=5173").rows[0].observed, "ui-main");
});
function shared() {
  const m = input();
  delete m.services.api.trees["tax-214"];
  m.groups.checkout.api = "server-main";
  return m;
}
test("Reject incompatible assignments for one shared tree", () => {
  assert.throws(() => compile(shared()), /Shared tree server-main needs different WEB_ORIGIN/);
});
test("Permit a shared dependency with consistent configuration", () => {
  const m = shared();
  m.services.api.env = { PORT: "api.port", WEB_HOST: "web.host" };
  const p = compile(m);
  const server = p.trees.find((t) => t.id === "server-main");
  assert.deepEqual(server.groups, ["main", "checkout"]);
  assert.equal(server.bindings[1].target, null);
  assert.ok(audit(p, server.id, dotenv(p, server.id)).ok);
  assert.throws(() => swap(m, "api", "main", "checkout"), /share/);
});
test("No duplicate ports, even across different loopback names", () => {
  rejection(
    (m) => (m.services.api.trees["tax-214"] = { port: 5173, host: "127.0.0.1" }),
    /Port 5173/,
  );
});
test("Every checkout belongs to a complete group with one tree per service", () => {
  rejection((m) => delete m.groups.main.api, /known api/);
  rejection((m) => (m.groups.main.web = "server-main"), /known web/);
  rejection((m) => (m.services.web.trees.other = 5377), /Unpaired tree/);
  rejection((m) => (m.services.web.trees["server-main"] = 5377), /listed twice/);
  rejection((m) => (m.groups.main.extra = "x"), /unknown/);
});
test("Reject port, loopback, service and naming mistakes", () => {
  for (const value of [
    0,
    -1,
    65536,
    1.5,
    "8080",
    { port: 8080, tls: "yes" },
    { host: "example.org", port: 8080 },
  ]) {
    rejection((m) => (m.services.api.trees["server-main"] = value));
  }
  rejection((m) => (m.services.api.env.PATH = "web.host"), /invalid name/);
  rejection((m) => (m.services.api.env.API_URL = "missing.origin"), /Unknown/);
  rejection((m) => (m.services.web.trees["bad name"] = 5555), /invalid name/);
  rejection((m) => (m.unused = true), /unknown/);
  assert.throws(() => dotenv(plan, "unknown"));
});
test("Only simple URL paths are generated", () => {
  for (const rule of [
    "api.port/a",
    "api.host/v1",
    "web.origin?q=1",
    "api.ws/a/../b",
    "api.origin//host",
    "api.origin/a b",
    "api.origin/x\nX=3",
    "api.origin/$value",
  ]) {
    rejection((m) => (m.services.web.env.VITE_API_URL = rule));
  }
});
test("Reject duplicate JSON keys including equivalent escapes", () => {
  assert.throws(() => parseManifest('{"key":"x","k\\u0065y":"y"}'), /Duplicate/);
  assert.throws(() => parseManifest('{"x":[{"a":1,"a":2}]}'), /Duplicate/);
  assert.equal(parseManifest('{"a":"{}","b":{"a":1}}').b.a, 1);
  assert.deepEqual(parseManifest("\ufeff" + raw), input());
  assert.throws(() => parseManifest('{"missing":}'), /Invalid/);
});
test("CLI supports clean and failing stdin without echoing values", () => {
  assert.equal(cli(["--demo", "--audit", ui, "-"], planned).status, 0);
  const r = cli(["example.json", "--audit", ui, "-", "--json"], stale + "\nIGNORE_ME=neverEcho");
  assert.equal(r.status, 1);
  assert.equal(JSON.parse(r.stdout).rows[1].observed, "server-main");
  assert.doesNotMatch(r.stdout + r.stderr, /neverEcho/);
});
test("CLI emits reusable JSON and dotenv and never needs a project directory", () => {
  assert.equal(cli(["--demo", "--env", ui]).stdout, planned);
  const result = cli(["--demo", "--swap", "api", "main", "checkout"]);
  const changed = compile(parseManifest(result.stdout));
  assert.equal(diff(plan, changed).length, 6);
  const check = cli(["--demo", "--diff", "-", "--json"], result.stdout);
  assert.deepEqual(JSON.parse(check.stdout), diff(plan, changed));
});
test("CLI invalid plan, unknown checkout or invalid source exit 2", () => {
  for (const args of [
    [],
    ["--wrong"],
    ["--demo", "--env", "none"],
    ["--demo", "--bad"],
    ["--demo", "--audit", ui, "missing-private-file"],
  ]) {
    const r = cli(args);
    assert.equal(r.status, 2);
    assert.doesNotMatch(r.stderr, /missing-private-file/);
  }
});
test("Node's native env-file parser reads generated files without extra shell quoting", () => {
  const dir = mkdtempSync(join(tmpdir(), "ww-"));
  try {
    const file = join(dir, "test.env");
    writeFileSync(file, planned);
    const result = spawnSync(
      process.execPath,
      ["--env-file=" + file, "-p", "process.env.VITE_API_URL"],
      { env: {}, encoding: "utf8" },
    );
    assert.equal(result.status, 0);
    assert.equal(result.stdout.trim(), "http://localhost:8081/v1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
