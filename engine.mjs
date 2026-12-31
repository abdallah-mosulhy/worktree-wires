/** Compile declared checkouts into loopback-only values. No I/O. */
const ID = /^[a-z][a-z0-9-]{0,47}$/;
const KEY = /^(?:[A-Z][A-Z0-9_]*_)?(?:URL|URI|ORIGIN|HOST|PORT|ENDPOINT|ADDRESS|PROXY|BASE)$/;
const RULE = /^([a-z][a-z0-9-]{0,47})\.(origin|ws|port|host)(\/[A-Za-z0-9._/-]*)?$/;
const own = (o, k) => Object.hasOwn(o, k);
const LIMIT = 200000;
function requireThat(condition, detail) {
  if (!condition) throw new Error(detail);
}
function object(value, context, allowed) {
  requireThat(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null),
    context + " needs an object.",
  );
  if (allowed)
    requireThat(
      Object.keys(value).every((k) => allowed.includes(k)),
      context + " contains an unknown field.",
    );
}
function entries(value, context, limit, pattern = ID) {
  object(value, context);
  const list = Object.entries(value);
  requireThat(
    list.length > 0 && list.length <= limit,
    context + " needs 1 to " + limit + " entries.",
  );
  for (const [key] of list)
    requireThat(pattern.test(key) && key !== "constructor", context + " contains an invalid name.");
  return list;
}
export function parseManifest(input) {
  requireThat(
    typeof input === "string" && input.length <= LIMIT,
    "Plan must be at most 200,000 characters.",
  );
  const text = input.replace(/^\uFEFF/, "");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw Error("Invalid plan. Use strict JSON with double-quoted keys.");
  }
  // JSON.parse keeps the last duplicate key. Verify key uniqueness in the
  // validated source as well, decoding escapes before comparing names.
  const seen = [];
  for (const m of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/gu)) {
    const token = m[0];
    if (token === "{") seen.push(new Set());
    else if (token === "}") seen.pop();
    else if (token.endsWith(":")) {
      const key = JSON.parse(token.slice(0, -1));
      requireThat(!seen.at(-1).has(key), "Duplicate JSON key. Keep exactly one definition.");
      seen.at(-1).add(key);
    }
  }
  return data;
}
function endpoint(value) {
  const config = typeof value === "number" ? { port: value } : value;
  object(config, "Endpoint", ["port", "host", "tls"]);
  const { port, host = "localhost", tls = false } = config;
  requireThat(
    Number.isInteger(port) && port >= 1 && port <= 65535,
    "Use an integer port between 1 and 65535.",
  );
  requireThat(
    ["localhost", "127.0.0.1", "[::1]"].includes(host),
    "Use localhost, 127.0.0.1 or [::1].",
  );
  requireThat(typeof tls === "boolean", "tls must be a boolean.");
  const address = host + ":" + port;
  return {
    host,
    port,
    tls,
    origin: (tls ? "https://" : "http://") + address,
    ws: (tls ? "wss://" : "ws://") + address,
  };
}
function ruleFor(value, services, key) {
  requireThat(typeof value === "string" && value.length <= 180, "Check the rule for " + key + ".");
  const parts = RULE.exec(value);
  requireThat(parts && own(services, parts[1]), "Unknown service or binding for " + key + ".");
  const [, service, kind, path = ""] = parts;
  requireThat(!path || ["ws", "origin"].includes(kind), "Paths need origin or ws.");
  requireThat(
    !path.includes("//") && !path.split("/").some((v) => v === "." || v === ".."),
    "Use a literal path without empty or dot segments.",
  );
  return { key, service, kind, path };
}
export function compile(manifest) {
  object(manifest, "Plan", ["services", "groups"]);
  const { services, groups } = manifest;
  const types = entries(services, "services", 12);
  const links = entries(groups, "groups", 100);
  const trees = new Map(),
    ports = new Map(),
    rules = new Map();
  for (const [name, service] of types) {
    object(service, "Service " + name, ["trees", "env"]);
    const settings = entries(service.env, name + ".env", 32, KEY);
    rules.set(
      name,
      settings.map(([key, rule]) => ruleFor(rule, services, key)),
    );
    for (const [id, address] of entries(service.trees, name + ".trees", 100)) {
      requireThat(!trees.has(id), "Tree " + id + " is listed twice.");
      const ep = endpoint(address);
      requireThat(
        !ports.has(ep.port),
        "Port " + ep.port + " is assigned to " + ports.get(ep.port) + " and " + id + ".",
      );
      ports.set(ep.port, id);
      trees.set(id, { id, service: name, ...ep, groups: [], bindings: [] });
    }
  }
  for (const [name, group] of links) {
    object(
      group,
      "Group " + name,
      types.map(([service]) => service),
    );
    for (const [role] of types) {
      requireThat(
        own(group, role) &&
          typeof group[role] === "string" &&
          trees.get(group[role])?.service === role,
        "Group " + name + " needs one known " + role + " tree.",
      );
    }
    for (const [role] of types) {
      const tree = trees.get(group[role]);
      const next = rules.get(role).map(({ key, service, kind, path }) => {
        const target = trees.get(group[service]);
        return { key, kind, target: target.id, value: String(target[kind]) + path };
      });
      if (tree.groups.length) {
        const conflict = next.find((wire, i) => wire.value !== tree.bindings[i].value);
        requireThat(
          !conflict,
          "Shared tree " +
            tree.id +
            " needs different " +
            conflict?.key +
            " values in " +
            tree.groups[0] +
            " and " +
            name +
            ". Give it separate checkouts or remove the conflicting rule.",
        );
        for (const [i, wire] of next.entries()) {
          if (wire.kind === "host" && tree.bindings[i].target !== wire.target)
            tree.bindings[i].target = null;
        }
      } else tree.bindings = next;
      tree.groups.push(name);
    }
  }
  for (const tree of trees.values())
    requireThat(tree.groups.length > 0, "Unpaired tree " + tree.id + ". Include it in a group.");
  return { version: 1, trees: [...trees.values()] };
}

function find(plan, id) {
  const tree = plan.trees.find((t) => t.id === id);
  requireThat(tree, "Select a tree from the plan.");
  return tree;
}
export function dotenv(plan, id) {
  return (
    find(plan, id)
      .bindings.map((b) => b.key + "=" + b.value)
      .join("\n") + "\n"
  );
}

function parseLines(text, wanted) {
  requireThat(
    typeof text === "string" && text.length <= LIMIT && !text.includes("\0"),
    "Use a small, text-only assignment snippet.",
  );
  const found = new Map();
  for (const [i, raw] of text.split(/\r\n?|\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    requireThat(m, "Expected one KEY=value per line. Check line " + (i + 1) + ".");
    const [, key, v] = m;
    const literal = /^(?:"([^"\\]*)"|'([^'\\]*)'|([^\s"'\\#\x60]*))\s*(?:#.*)?$/.exec(v);
    requireThat(literal, "Use simple assignments only. Check line " + (i + 1) + ".");
    if (!wanted.has(key)) continue;
    const value = literal[1] ?? literal[2] ?? literal[3];
    const status = value.includes("$") || value.includes("\x60") ? "dynamic" : "literal";
    found.set(key, found.has(key) ? { status: "duplicate" } : { value, status });
  }
  return found;
}
function ownerOf(plan, binding, value) {
  if (binding.kind === "host") return null;
  if (binding.kind === "port") {
    return plan.trees.find((t) => String(t.port) === value)?.id ?? null;
  }
  // Compare plain loopback authorities only. Never resolve hosts or fetch URLs.
  const literal = /^(?:https?|wss?):\/\/(localhost|127\.0\.0\.1|\[::1\]):(\d{1,5})(?:[/?#]|$)/.exec(
    value,
  );
  if (!literal) return null;
  return plan.trees.find((t) => t.host === literal[1] && t.port === Number(literal[2]))?.id ?? null;
}
export function audit(plan, id, text) {
  const tree = find(plan, id);
  const found = parseLines(text, new Set(tree.bindings.map((b) => b.key)));
  const rows = tree.bindings.map((b) => {
    const hit = found.get(b.key);
    let status = "missing",
      observed = null;
    if (hit) {
      status = hit.status;
      if (status === "literal") {
        if (hit.value === b.value) status = "ok";
        else {
          observed = ownerOf(plan, b, hit.value);
          status = observed && observed !== b.target ? "other-tree" : "mismatch";
        }
      }
    }
    return { key: b.key, kind: b.kind, expected: b.value, target: b.target, status, observed };
  });
  return { tree: id, ok: rows.every((r) => r.status === "ok"), rows };
}

export function diff(previous, next) {
  const flatten = (plan) =>
    new Map(
      plan.trees.flatMap((t) =>
        t.bindings.map((b) => [t.id + ":" + b.key, { tree: t.id, key: b.key, value: b.value }]),
      ),
    );
  const a = flatten(previous),
    b = flatten(next);
  const ids = [...new Set([...a.keys(), ...b.keys()])].sort();
  return ids.flatMap((id) => {
    const before = a.get(id),
      after = b.get(id);
    if (before?.value === after?.value) return [];
    const { tree, key } = before ?? after;
    return [{ tree, key, before: before?.value ?? null, after: after?.value ?? null }];
  });
}

export function swap(manifest, service, left, right) {
  compile(manifest);
  requireThat(
    left !== right &&
      own(manifest.services, service) &&
      own(manifest.groups, left) &&
      own(manifest.groups, right),
    "Select a service and two different groups.",
  );
  const result = structuredClone(manifest);
  const a = result.groups[left],
    b = result.groups[right];
  requireThat(a[service] !== b[service], "Both groups already share this checkout.");
  [a[service], b[service]] = [b[service], a[service]];
  compile(result);
  return result;
}
