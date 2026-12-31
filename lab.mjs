import { compile, parseManifest, dotenv, audit, swap, diff } from "./engine.mjs";
const $ = (id) => document.getElementById(id);
const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
let manifest, plan, current, draft;
const snippets = new Map();
const statuses = {
  ok: "Matches",
  "other-tree": "Wrong tree",
  mismatch: "Value differs",
  missing: "Missing",
  duplicate: "Duplicate",
  dynamic: "Dynamic",
};
const pretty = (value) => JSON.stringify(value, null, 2) + "\n";
function save(name, text) {
  const a = node("a", "");
  a.download = name;
  a.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function checkNow() {
  const text = $("observed").value;
  snippets.set(current, text);
  $("warning").hidden = true;
  $("checks").replaceChildren();
  $("hint").textContent = "";
  let result;
  try {
    result = audit(plan, current, text);
  } catch (e) {
    $("warning").textContent = e.message;
    $("warning").hidden = false;
    $("state").className = "bad";
    $("state").textContent = "Check input";
    return;
  }
  const bad = result.rows.filter((r) => r.status !== "ok");
  const empty = !text.trim();
  $("state").className = empty ? "neutral" : result.ok ? "good" : "bad";
  $("state").textContent = empty
    ? "Plan only"
    : result.ok
      ? "All values match"
      : "Review " + bad.length + " of " + result.rows.length;
  for (const r of result.rows) {
    const row = $("checks").insertRow();
    row.insertCell().append(node("code", r.key));
    row.insertCell().textContent = r.target ?? "Shared host";
    row.insertCell().textContent =
      r.status === "ok" ? (r.kind === "host" ? "Host only" : r.target) : (r.observed ?? "—");
    row
      .insertCell()
      .append(
        node(
          "span",
          empty ? "Unchecked" : statuses[r.status],
          empty ? "neutral" : r.status === "ok" ? "good" : "bad",
        ),
      );
  }
  const stale = bad.find((r) => r.status === "other-tree");
  $("hint").textContent = empty
    ? "Paste a snippet to check this tree."
    : stale
      ? stale.key + " points to " + stale.observed + ". The planned target is " + stale.target + "."
      : bad.length
        ? "Compare the flagged lines with your plan. Dynamic values cannot be resolved here."
        : "The declared values agree. Runtime settings and port availability are outside this check.";
}
function selectTree(id) {
  current = id;
  for (const btn of $("groups").querySelectorAll("button"))
    btn.setAttribute("aria-pressed", String(btn.dataset.id === id));
  $("heading").textContent = "Check · " + id;
  $("planned").value = dotenv(plan, id);
  $("observed").value = snippets.get(id) ?? "";
  checkNow();
}
function renderMap() {
  const area = $("groups");
  area.replaceChildren();
  const byId = new Map(plan.trees.map((t) => [t.id, t]));
  for (const [group, choice] of Object.entries(manifest.groups)) {
    const row = node("div", "", "group");
    row.append(node("b", group));
    const choices = node("div", "", "choices");
    for (const service of Object.keys(manifest.services)) {
      const tree = byId.get(choice[service]);
      const btn = node("button", "", "tree");
      btn.dataset.id = tree.id;
      btn.append(node("span", service), node("strong", tree.id), node("code", ":" + tree.port));
      btn.addEventListener("click", () => selectTree(tree.id));
      choices.append(btn);
    }
    row.append(choices);
    area.append(row);
  }
  $("relink").disabled = Object.keys(manifest.groups).length < 2;
  $("swap").hidden = true;
  selectTree(current);
}
function setPlan(input, sample = false) {
  const next = compile(input);
  manifest = input;
  plan = next;
  snippets.clear();
  current = sample ? "ui-checkout" : plan.trees[0].id;
  if (sample) snippets.set(current, demo[1]);
  $("editor").hidden = true;
  renderMap();
}
function preview() {
  draft = null;
  $("changes").replaceChildren();
  $("accept").disabled = true;
  try {
    const next = swap(manifest, $("role").value, $("left").value, $("right").value);
    const changes = diff(plan, compile(next));
    for (const x of changes) {
      const row = $("changes").insertRow();
      for (const v of [x.tree, x.key, x.before, x.after]) row.insertCell().textContent = v ?? "—";
    }
    draft = next;
    const count = new Set(changes.map((x) => x.tree)).size;
    $("summary").textContent =
      changes.length +
      " assignment changes across " +
      count +
      " checkouts. Existing snippets stay with their checkout.";
    $("accept").disabled = false;
  } catch (e) {
    $("summary").textContent = e.message;
  }
}
function options(id, values, index) {
  const sel = $(id);
  sel.replaceChildren(...values.map((v) => new Option(v, v)));
  sel.selectedIndex = index;
}
$("relink").onclick = () => {
  $("swap").hidden = false;
  options(
    "role",
    Object.keys(manifest.services),
    Object.hasOwn(manifest.services, "api") ? Object.keys(manifest.services).indexOf("api") : 0,
  );
  options("left", Object.keys(manifest.groups), 0);
  options("right", Object.keys(manifest.groups), 1);
  preview();
};
for (const k of ["role", "left", "right"]) $(k).onchange = preview;
$("accept").onclick = () => {
  if (!draft) return;
  manifest = draft;
  plan = compile(manifest);
  draft = null;
  renderMap();
};
$("dismiss").onclick = () => {
  $("swap").hidden = true;
  draft = null;
};
$("observed").oninput = checkNow;
$("use").onclick = () => {
  $("observed").value = $("planned").value;
  checkNow();
};
$("clear").onclick = () => {
  $("observed").value = "";
  checkNow();
};
$("env-save").onclick = () => save(current + ".env.txt", dotenv(plan, current));
$("plan-save").onclick = () => save("wires.json", pretty(manifest));
$("edit").onclick = () => {
  $("editor").hidden = false;
  $("swap").hidden = true;
  $("manifest").value = pretty(manifest);
  $("error").hidden = true;
  $("manifest").focus();
};
$("cancel").onclick = () => {
  $("editor").hidden = true;
};
function showError(message) {
  $("error").textContent = message;
  $("error").hidden = false;
}
$("apply").onclick = () => {
  try {
    setPlan(parseManifest($("manifest").value));
  } catch (e) {
    showError(e.message);
  }
};
$("reset").onclick = () => setPlan(demo[0], true);
$("import").onclick = () => $("file").click();
$("file").onchange = async (event) => {
  const f = event.target.files[0];
  if (!f) return;
  event.target.value = "";
  try {
    if (f.size > 800000) throw Error();
    const value = await f.text();
    parseManifest(value);
    $("manifest").value = value;
    $("error").hidden = true;
  } catch {
    showError("Choose a valid JSON plan up to 200,000 characters.");
  }
};
setPlan(demo[0], true);
