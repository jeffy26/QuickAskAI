import { build } from "esbuild";
import { mkdir, cp, copyFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
const root = new URL("../", import.meta.url);
await mkdir(new URL("src-tauri/resources/node_modules", root), {
  recursive: true,
});
await mkdir(new URL("src-tauri/binaries", root), { recursive: true });
await build({
  entryPoints: [
    new URL("engine/index.mjs", root).pathname.replace(/^\/(.:\/)/, "$1"),
  ],
  outfile: new URL("src-tauri/resources/engine.mjs", root).pathname.replace(
    /^\/(.:\/)/,
    "$1",
  ),
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
});
for (const pkg of [
  "playwright-core",
  "marked",
  "katex",
  "highlight.js",
  "commander",
]) {
  try {
    await cp(
      new URL(`node_modules/${pkg}`, root),
      new URL(`src-tauri/resources/node_modules/${pkg}`, root),
      { recursive: true },
    );
  } catch (e) {
    if (pkg !== "commander") throw e;
  }
}
await writeFile(
  new URL("src-tauri/resources/package.json", root),
  '{"type":"module"}',
);
await copyFile(new URL('licenses/Node-LICENSE.txt',root),new URL('src-tauri/resources/Node-LICENSE.txt',root));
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
