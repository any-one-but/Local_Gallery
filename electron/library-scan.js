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
const crypto = require("crypto");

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
      // Files whose names start with a dot are never shown (the library
      // leaves them out), and Finder rewrites its .DS_Store whenever a window
      // is opened on the folder: listing them made the catalog look out of
      // date at nearly every launch, and the library was built twice.
      dirs[rel] = { d: keptDirs, f: files.filter((f) => f[0][0] !== ".") };
    };
    pump();
  });

  if (failure) throw `read_dir ${rootAbs}: ${failure.message || failure}`;
  return { dirs, skipped };
}

/* The catalog: the last whole-library answer, kept on disk so the next launch
   can draw the library before reading it.

   One file per library, in the app's own data folder (never in the library):
   a first line of JSON saying which library and which scan options it is for,
   then the answer itself as JSON, in a fixed order (keys and names sorted) so
   the same library always gives the same text. Its SHA-1 is the stamp: the
   page opens from the catalog, then asks for a fresh reading with the stamp it
   used, and gets back only "same" when nothing on disk changed.

   The text is handed to the page as a string (one copy, parsed there) rather
   than as an object (cloned piece by piece across processes). */

const CATALOG_VERSION = 1;

const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function canonicalListing(listing) {
  const dirs = Object.create(null);
  for (const key of Object.keys(listing.dirs).sort(byCodePoint)) {
    const entry = listing.dirs[key];
    dirs[key] = {
      d: entry.d.slice().sort(byCodePoint),
      f: entry.f.slice().sort((a, b) => byCodePoint(a[0], b[0])),
    };
  }
  return { dirs, skipped: listing.skipped.slice().sort(byCodePoint) };
}

function catalogOptionsKey({ skip, skipRootNames } = {}) {
  return JSON.stringify({
    skip: (Array.isArray(skip) ? skip : []).map(String).sort(byCodePoint),
    skipRootNames: (Array.isArray(skipRootNames) ? skipRootNames : []).map(String).sort(byCodePoint),
  });
}

function catalogFilePath(catalogDir, rootAbs) {
  const id = crypto.createHash("sha1").update(String(rootAbs)).digest("hex").slice(0, 20);
  return path.join(catalogDir, `${id}.json`);
}

async function readCatalog(catalogDir, args = {}) {
  const rootAbs = String(args.path || "");
  if (!rootAbs) return null;
  let text;
  try {
    text = await fsp.readFile(catalogFilePath(catalogDir, rootAbs), "utf8");
  } catch {
    return null;
  }
  const cut = text.indexOf("\n");
  if (cut < 0) return null;
  let head;
  try {
    head = JSON.parse(text.slice(0, cut));
  } catch {
    return null;
  }
  if (
    !head ||
    head.version !== CATALOG_VERSION ||
    head.root !== rootAbs ||
    head.options !== catalogOptionsKey(args) ||
    !head.stamp
  )
    return null;
  return { stamp: head.stamp, savedAt: head.savedAt || 0, listingText: text.slice(cut + 1) };
}

async function writeCatalog(catalogDir, rootAbs, args, stamp, listingText) {
  await fsp.mkdir(catalogDir, { recursive: true });
  const file = catalogFilePath(catalogDir, rootAbs);
  const head = JSON.stringify({
    version: CATALOG_VERSION,
    root: rootAbs,
    options: catalogOptionsKey(args),
    stamp,
    savedAt: Date.now(),
  });
  const temp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(temp, `${head}\n${listingText}`, "utf8");
  await fsp.rename(temp, file);
}

// A fresh reading of the whole library, saved as its catalog. With the stamp
// of what the page already has (`knownStamp`), answers { same: true } when the
// library is unchanged; otherwise { stamp, listingText }.
async function scanTreeIntoCatalog(catalogDir, args = {}) {
  const rootAbs = String(args.path || "");
  const listing = canonicalListing(await scanTree(args));
  const listingText = JSON.stringify(listing);
  const stamp = crypto.createHash("sha1").update(listingText).digest("hex");
  const known = String(args.knownStamp || "");
  if (known && known === stamp) return { same: true, stamp };
  try {
    await writeCatalog(catalogDir, rootAbs, args, stamp, listingText);
  } catch {
    // A catalog that cannot be written only costs the next launch its head start.
  }
  return { stamp, listingText };
}

module.exports = { scanTree, readCatalog, scanTreeIntoCatalog };
