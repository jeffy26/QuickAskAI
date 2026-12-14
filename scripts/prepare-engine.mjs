import { build } from "esbuild";
import { mkdir, cp, copyFile, writeFile, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inventory, retirePackages } from "../engine/legacy-files.mjs";
const root = new URL("../", import.meta.url);
const output = new URL("src-tauri/resources/", root);
const modules = new URL("node_modules/", output);
await mkdir(modules, { recursive: true });
await mkdir(new URL("src-tauri/binaries", root), { recursive: true });

// PDF export runs on Chromium. Inline WOFF2 once and drop fallback copies.
const cssFile = new URL(
  "../node_modules/katex/dist/katex.min.css",
  import.meta.url,
);
let css = (await readFile(cssFile, "utf8")).replace(
  /,url\(fonts\/[^)]+\.(?:woff|ttf)\) format\("[^"]+"\)/g,
  "",
);
for (const [token, font] of css.matchAll(/url\((fonts\/[^)]+\.woff2)\)/g)) {
  const data = await readFile(new URL(font, cssFile));
  css = css.replaceAll(
    token,
    "url(data:font/woff2;base64," + data.toString("base64") + ")",
  );
}
if (css.includes("url(fonts/")) throw Error("Unbundled font in KaTeX CSS");
const legacy = {};
const licenses = [];
for (const pkg of ["marked", "highlight.js", "katex", "commander"]) {
  const dir = new URL("node_modules/" + pkg + "/", root);
  legacy[pkg] = (await inventory(fileURLToPath(dir).slice(0, -1))).hash;
  licenses.push(
    pkg +
      "\n" +
      (await readFile(
        new URL(pkg === "marked" ? "LICENSE.md" : "LICENSE", dir),
        "utf8",
      )),
  );
}
await retirePackages(fileURLToPath(modules), legacy);
await writeFile(
  new URL("Libraries-LICENSE.txt", output),
  licenses.join("\n\n"),
);
await build({
  entryPoints: [fileURLToPath(new URL("engine/index.mjs", root))],
  outfile: fileURLToPath(new URL("engine.mjs", output)),
  bundle: true,
  platform: "node",
  format: "esm",
  external: ["playwright-core"],
  define: {
    __QUICKASK_KATEX__: JSON.stringify(css),
    __QUICKASK_LEGACY__: JSON.stringify(legacy),
  },
});
await cp(
  new URL("node_modules/playwright-core", root),
  new URL("playwright-core", modules),
  { recursive: true },
);
await writeFile(
  new URL("src-tauri/resources/package.json", root),
  '{"type":"module"}',
);
await copyFile(
  new URL("licenses/Node-LICENSE.txt", root),
  new URL("src-tauri/resources/Node-LICENSE.txt", root),
);
let triple = process.env.TAURI_ENV_TARGET_TRIPLE;
if (!triple) {
  try {
    triple = execFileSync("rustc", ["-vV"], { encoding: "utf8" })
      .match(/host: (.+)/)[1]
      .trim();
  } catch {
    triple =
      process.platform === "win32"
        ? "x86_64-pc-windows-msvc"
        : `${process.arch === "arm64" ? "aarch64" : "x86_64"}-apple-darwin`;
  }
}
await copyFile(
  process.execPath,
  new URL(
    `src-tauri/binaries/quickask-node-${triple}${process.platform === "win32" ? ".exe" : ""}`,
    root,
  ),
);
console.log(
  "Prepared Node sidecar and libraries. No browser binaries are included.",
);
