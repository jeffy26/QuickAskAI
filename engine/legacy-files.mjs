import { createHash } from "node:crypto";
import { lstat, readdir, readFile, rmdir, unlink } from "node:fs/promises";
import { join } from "node:path";

// A previous Windows package copied whole npm libraries. Clean up only an
// exact match of a shipped dependency tree. Never follow a directory link.
export async function inventory(root) {
  const files = [],
    folders = [];
  const hash = createHash("sha256");
  async function walk(dir) {
    const info = await lstat(dir);
    if (!info.isDirectory() || info.isSymbolicLink())
      throw Error("not a package");
    for (const name of (await readdir(dir)).sort()) {
      const path = join(dir, name);
      const stat = await lstat(path);
      if (stat.isDirectory()) await walk(path);
      else if (stat.isFile()) {
        hash.update(path.slice(root.length).replaceAll("\\", "/")).update("\0");
        hash.update(
          createHash("sha256")
            .update(await readFile(path))
            .digest(),
        );
        files.push(path);
      } else throw Error("unexpected package entry");
    }
    folders.push(dir);
  }
  await walk(root);
  return { hash: hash.digest("hex"), files, folders };
}

export async function retirePackages(modules, expected) {
  if (!(await lstat(modules)).isDirectory()) return;
  for (const [name, digest] of Object.entries(expected)) {
    try {
      const tree = await inventory(join(modules, name));
      if (tree.hash !== digest) continue;
      for (const file of tree.files) await unlink(file);
      for (const dir of tree.folders) await rmdir(dir);
    } catch {
      /* absent or modified dependency, leave it alone */
    }
  }
}
