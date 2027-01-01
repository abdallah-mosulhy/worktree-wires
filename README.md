# Worktree Wires · Git worktree API and WebSocket checks

**Find the checkout behind a stale local URL.** Pair frontend and backend Git worktrees from separate repositories. Check the API URL, WebSocket URL and return origin together, then preview every assignment that would change if you swapped two backends.

[Try the interactive example](https://abdallah-mosulhy.github.io/worktree-wires/) · [Single offline HTML file](https://github.com/abdallah-mosulhy/worktree-wires/releases/download/v1.0.0/worktree-wires.html) · [Node CLI and library](https://github.com/abdallah-mosulhy/worktree-wires/releases/download/v1.0.0/worktree-wires-1.0.0.tgz) · [العربية](README.ar.md) · [More examples](https://abdallah-mosulhy.github.io/kitfold-html/examples.html)

[![Web port 5174 → Check target 8080 → Expected 8081](walkthrough.gif)](https://abdallah-mosulhy.github.io/worktree-wires/)

| Group | Web checkout | API checkout |
| --- | --- | --- |
| main | ui-main · 5173 | server-main · 8080 |
| checkout | ui-checkout · 5174 | tax-214 · 8081 |

All four ports are different. A copied config still sends checkout requests to **server-main** on 8080 while WebSocket messages come from **tax-214** on 8081. No bind error will tell you the two connections disagree.

Open the example, choose **Try planned values**, then **Preview swap**. Reassigning the API trees changes six variables across four checkouts, including both return origins. Every port stays put.

![The example catches the stale API connection while the port and WebSocket URL match](preview.png)

## Command line

Use Node.js 20.6+ from a checkout. No dependencies or Git hooks.

```sh
node cli.mjs --demo
node cli.mjs example.json --audit ui-checkout stale.txt
```

The second command exits with **1** and identifies the other checkout.

```text
ok  PORT → ui-checkout
other-tree  VITE_API_URL → tax-214  (points to server-main)
ok  VITE_EVENTS_URL → tax-214
```

Generate only the assignments that belong to one checkout.

```sh
node cli.mjs example.json --env ui-checkout
```

```dotenv
PORT=5174
VITE_API_URL=http://localhost:8081/v1
VITE_EVENTS_URL=ws://localhost:8081/events
```

Preview a temporary pairing with a teammate's backend. The following example uses a POSIX shell and a fresh output filename.

```sh
node cli.mjs example.json --swap api main checkout > proposed.json
node cli.mjs example.json --diff proposed.json
node cli.mjs proposed.json --env tax-214
```

Only the shell redirection writes a file. Keep your original plan and any existing environment files separate. Merge the reviewed lines into each checkout using your normal configuration workflow. Restart dev processes that read settings at startup. A framework may require a separate option for the listening port. For example, make sure your dev server actually consumes `PORT`.

For installation from the [release archive](https://github.com/abdallah-mosulhy/worktree-wires/releases/latest), run these commands inside a local Node project.

```sh
npm install --ignore-scripts ./worktree-wires-1.0.0.tgz
npx --no-install worktree-wires --demo --env ui-checkout
```

## Make a plan

Use **Edit plan** in the browser or adapt [example.json](example.json). Tree IDs are your own short aliases. Branch names can differ completely. The file contains no repository paths.

```json
{
  "services": {
    "web": {
      "trees": { "ui-main": 5173, "ui-checkout": 5174 },
      "env": {
        "PORT": "web.port",
        "VITE_API_URL": "api.origin/v1",
        "VITE_EVENTS_URL": "api.ws/events"
      }
    },
    "api": {
      "trees": { "server-main": 8080, "tax-214": 8081 },
      "env": { "PORT": "api.port", "WEB_ORIGIN": "web.origin" }
    }
  },
  "groups": {
    "main": { "web": "ui-main", "api": "server-main" },
    "checkout": { "web": "ui-checkout", "api": "tax-214" }
  }
}
```

A group selects one tree from every service. The web tree in `checkout` resolves `api.origin` through `checkout.api`. The API in that same group resolves `web.origin` through `checkout.web`. The reverse direction is explicit so you can name the variables your framework uses.

| Rule | Example result for `tax-214` |
| --- | --- |
| `api.port` | `8081` |
| `api.host` | `localhost` |
| `api.origin` | `http://localhost:8081` |
| `api.origin/v1` | `http://localhost:8081/v1` |
| `api.ws/events` | `ws://localhost:8081/events` |

Instead of an integer, a tree may use `{"port":8443,"host":"127.0.0.1","tls":true}`. This produces HTTPS and WSS URLs without configuring certificates. Hosts are limited to `localhost`, `127.0.0.1` and `[::1]`. Brackets stay in the host field. URL paths accept ASCII letters, numbers, dots, underscores, slashes and hyphens. Empty interior segments, traversal, queries and interpolation are excluded.

### Can two groups share a dependency?

Yes, if every assignment on the shared checkout resolves to the same value. A shared API with only `PORT=8080` can serve multiple frontends. If its single `WEB_ORIGIN` would need both 5173 and 5174, the plan fails and names the conflicting variable and groups. Use separate API checkouts or model multi-origin configuration outside the plan. Every declared tree must belong to a group. A shared host-only binding has no unique target when different checkouts share the same hostname.

### Audit local settings

Limit the input to a small snippet of non-secret URL and port lines. You can also pipe a snippet into stdin.

```sh
node cli.mjs example.json --audit ui-checkout - --json < stale.txt
```

| Status | Meaning |
| --- | --- |
| `ok` | Exact string match |
| `other-tree` | The port or explicit loopback host and port identify another declared checkout |
| `mismatch` | A different value, including a wrong path, scheme, alias or unknown endpoint |
| `missing` | No assignment for this key |
| `dynamic` | Contains a dollar sign or backtick. Expressions are never evaluated |
| `duplicate` | Several assignments to the same managed key |

The parser accepts simple single-line assignments, optional `export`, outer single or double quotes, comments, CRLF and a UTF-8 BOM. It checks the syntax of every line and compares only declared keys. Multiline and escaped values are outside this subset. An unquoted `#` starts a comment. No interpolation, precedence rules, process environment or framework-specific overrides are applied.

The CLI returns **0** on a clean audit or successful planning command, **1** on audit drift and **2** on invalid input. `--diff` is informational. Append `--json` to a summary, diff or audit to consume the result programmatically. Audit output includes expected values from the plan, status codes and recognized tree IDs. It omits original snippet values.

## JavaScript API

```js
import { readFileSync } from "node:fs"
import { parseManifest, compile, audit, dotenv, swap, diff } from "./engine.mjs"

const source = parseManifest(readFileSync("example.json", "utf8"))
const plan = compile(source)
const text = dotenv(plan, "ui-checkout")
console.log(audit(plan, "ui-checkout", text).ok) // true
const next = compile(swap(source, "api", "main", "checkout"))
console.log(diff(plan, next).length) // 6
```

Use `"worktree-wires"` as the import after installing the archive. `swap` returns a new manifest. `diff` compares emitted values by checkout and key. A pairing change with identical emitted values has no assignment diff.

## Scope and limits

This is a static check against your declared endpoints. It cannot tell which process is actually running, whether a port is free or what a bundler has already embedded in a running app. It never scans ports, reads Git, automatically loads an environment file, starts servers or edits a checkout. The browser keeps snippets in memory by checkout until you load another plan or close the page. Saved plans omit those snippets. Use only synthetic or non-sensitive data.

Each plan allows 12 services, 100 groups, 100 trees per service and 32 bindings per service. Each port from 1 to 65535 may appear once across the plan, even for different host aliases. IDs are 1–48 lowercase ASCII letters, digits or hyphens starting with a letter. The name `constructor` is reserved. Keys are uppercase identifiers starting with a letter and ending in a component such as `PORT`, `URL`, `URI`, `ORIGIN`, `HOST`, `ENDPOINT`, `ADDRESS`, `PROXY` or `BASE`. Use underscores to separate a prefix. Rules are limited to 180 characters. The input cap is 200,000 UTF-16 units per file and 800,000 bytes in the CLI.

## Why this exists

[Worktrunk #1757](https://github.com/max-sixty/worktrunk/issues/1757) describes the difficulty of connecting already isolated worktrees in different repositories. [VS Code #313472](https://github.com/microsoft/vscode/issues/313472) discusses competing dev servers. Tools such as [port-selector](https://github.com/dapi/port-selector) assign local ports and [worktree-env](https://pypi.org/project/worktree-env/) automates setup. Worktree Wires takes the ports you chose and checks whether the *relationships* are still correct.

## Development

```sh
node --test engine.test.mjs
node bundle.mjs
```

The tests include all six three-backend pairings, conflicting shared checkouts and Node's built-in env-file loader. Optional `node interop.mjs` checks generated fixture files with Vite and dotenv installed in a clean checkout. Optional `node browser.cjs` uses Playwright with Chromium, Firefox and WebKit. It verifies interactive swaps, download and reimport, small screens and no HTTP requests. The generated `index.html` contains the same engine as the CLI.

[MIT license](LICENSE)

## Related tools

- [Branch Bind](https://github.com/abdallah-mosulhy/branch-bind) — Catch Python arguments that change meaning after a clean merge.
- [Delegate Latch](https://github.com/abdallah-mosulhy/delegate-latch) — Give one agent the task. See when another needs to review it again.
