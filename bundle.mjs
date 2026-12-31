import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const read = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const modules = ["engine.mjs", "lab.mjs"]
  .map((file) =>
    read(file)
      .replace(/^import [^;]+;\s*/gm, "")
      .replace(/^export /gm, ""),
  )
  .join("\n");
const examples = JSON.stringify([JSON.parse(read("example.json")), read("stale.txt")]).replaceAll(
  "<",
  "\\u003c",
);
const js =
  "/*\n" + read("LICENSE") + "\n*/\n(()=>{\nconst demo=" + examples + ";\n" + modules + "\n})();";
const css = read("style.css");
if (/<\/script/i.test(js) || /<\/style/i.test(css)) throw Error("Unexpected closing tag.");
const html = read("lab.html")
  .replace("/*STYLE*/", () => css)
  .replace("/*LOGIC*/", () => js);
mkdirSync("dist", { recursive: true });
for (const file of ["index.html", "dist/worktree-wires.html"]) writeFileSync(file, html);
