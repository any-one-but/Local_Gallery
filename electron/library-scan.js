// The library walk the page asks for when it opens a library: `scan_tree`.
//
// The page used to walk the library itself, asking for one folder at a time
// (`scan_dir`) and waiting for each answer before asking for the next. On a
// library of ~35,000 folders that was ~35,000 trips in a row and the bulk of
// the time it took to open. Here the whole tree is read in one go, many
// folders at once, and handed back in one answer.
//
// Answer: { dirs: { "<relPath>": { d: [childDirName...], f: [[name, size,
// mtimeMs]...] } }, skipped: [relPath...] }. `""` is the root. Folders in
// `skip` (Hidden folders, relative paths) are not read; the ones that exist
// are listed in `skipped`. `.local-gallery` is never read, at any depth, and
// the names in `skipRootNames` are left out at the top level only.

"use strict";

const fsp = require("fs/promises");
const path = require("path");

const SCAN_CONCURRENCY = 24;

function joinRel(parent, name) {
  return parent ? `${parent}/${name}` : name;
}

async function classifyEntries(absDir, dirents) {
  const dirs = [];
  const files = [];
  const statFile = async (name) => {
    try {
      const st = await fsp.stat(path.join(absDir, name));
      if (st.isDirectory()) return { dir: name };
      if (st.isFile()) return { file: [name, st.size, Math.floor(st.mtimeMs)] };
    } catch {}
    return null;
  };
  const pending = [];
  for (const ent of dirents) {
    // A plain folder needs no stat; files need their size and date, and a
    // link is followed to see what it points at.
    if (ent.isDirectory()) dirs.push(ent.name);
    else if (ent.isFile() || ent.isSymbolicLink()) pending.push(statFile(ent.name));
  }
  for (const r of await Promise.all(pending)) {
    if (!r) continue;
    if (r.dir) dirs.push(r.dir);
    else files.push(r.file);
  }
  return { dirs, files };
}

async function scanTree({ path: rootAbs, skip, skipRootNames } = {}) {
  const skipSet = new Set((Array.isArray(skip) ? skip : []).map((p) => String(p || "")).filter(Boolean));
  const skipRoot = new Set(Array.isArray(skipRootNames) ? skipRootNames.map(String) : []);
  const dirs = Object.create(null);
  const skipped = [];
  const queue = [""];
  let active = 0;
  let failure = null;

  await new Promise((resolve) => {
    const pump = () => {
      if (failure) return active === 0 && resolve();
      while (active < SCAN_CONCURRENCY && queue.length) {
        const rel = queue.pop();
        active++;
        readOne(rel)
          .catch((err) => {
            // Only the root failing is fatal; an unreadable folder further
            // down is left out, as the old walk did.
            if (rel === "") failure = err;
          })
          .finally(() => {
            active--;
            pump();
          });
      }
      if (active === 0 && !queue.length) resolve();
    };
    const readOne = async (rel) => {
      const abs = rel ? path.join(rootAbs, rel) : rootAbs;
      const dirents = await fsp.readdir(abs, { withFileTypes: true });
      const { dirs: childNames, files } = await classifyEntries(abs, dirents);
      const keptDirs = [];
      for (const name of childNames) {
        if (name === ".local-gallery") continue;
        if (!rel && skipRoot.has(name)) continue;
        const childRel = joinRel(rel, name);
        if (skipSet.has(childRel)) {
          skipped.push(childRel);
          continue;
        }
        keptDirs.push(name);
        queue.push(childRel);
      }
      dirs[rel] = { d: keptDirs, f: files };
    };
    pump();
  });

  if (failure) throw `read_dir ${rootAbs}: ${failure.message || failure}`;
  return { dirs, skipped };
}

module.exports = { scanTree };
