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
//
// The Storage folder (stored-zip.js) is not walked: each Model archive in it is
// listed from the archive's own index, as the folder it holds
// (`__LOCAL_GALLERY_STORAGE__/<Model>/...`), so a stored Model reads like any
// other.

"use strict";

const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const storedZip = require("./stored-zip");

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

// The walk is done by a few helper threads, each reading whole Models with
// plain blocking calls: the promise-per-file walk below spent most of its time
// on its own bookkeeping (on the copy 3-5 s for ~198,000 files, against 0.7 s
// read in one go), and on their own threads the blocking calls never hold up
// the app. The answer is the same, in the same order; if a helper cannot be
// started the walk below runs instead.
async function scanTree(args = {}) {
  return JSON.parse(await scanTreeText(args));
}

// The same answer as JSON text, the way it is handed to the page: one string
// crosses between the threads and to the page far faster than ~35,000 small
// objects, and the helpers' parts are joined without being read back.
async function scanTreeText(args = {}) {
  try {
    return await scanTreeInHelpers(args);
  } catch (err) {
    if (err && err.scanRootFailed) throw err.message;
    return JSON.stringify(await scanTreeAsync(args));
  }
}

// One folder, read the way the walk below reads it: its subfolders (links to
// folders after the real ones), then its files with size and date.
function readFolderSync(fs, path, rootAbs, rel, skipSet, skipRoot) {
  const abs = rel ? path.join(rootAbs, rel) : rootAbs;
  const dirents = fs.readdirSync(abs, { withFileTypes: true });
  const childNames = [];
  const files = [];
  const linked = [];
  for (const ent of dirents) {
    if (ent.isDirectory()) childNames.push(ent.name);
    else if (ent.isFile() || ent.isSymbolicLink()) linked.push(ent.name);
  }
  for (const name of linked) {
    let st = null;
    try {
      st = fs.statSync(path.join(abs, name));
    } catch {}
    if (!st) continue;
    if (st.isDirectory()) childNames.push(name);
    else if (st.isFile()) files.push([name, st.size, Math.floor(st.mtimeMs)]);
  }
  const keptDirs = [];
  const childRels = [];
  const skipped = [];
  for (const name of childNames) {
    if (name === ".local-gallery") continue;
    if (!rel && skipRoot.has(name)) continue;
    const childRel = rel ? `${rel}/${name}` : name;
    if (skipSet.has(childRel)) {
      skipped.push(childRel);
      continue;
    }
    keptDirs.push(name);
    childRels.push(childRel);
  }
  return { entry: { d: keptDirs, f: files }, childRels, skipped };
}

// A whole subtree; a folder that cannot be read is left out, as below.
function readSubtreeSync(fs, path, rootAbs, startRel, skipSet) {
  const dirs = Object.create(null);
  const skipped = [];
  const queue = [startRel];
  const noRootSkip = new Set();
  while (queue.length) {
    const rel = queue.pop();
    let read = null;
    try {
      read = readFolderSync(fs, path, rootAbs, rel, skipSet, noRootSkip);
    } catch {
      continue;
    }
    dirs[rel] = read.entry;
    for (let i = 0; i < read.skipped.length; i++) skipped.push(read.skipped[i]);
    for (let i = 0; i < read.childRels.length; i++) queue.push(read.childRels[i]);
  }
  return { dirs, skipped };
}

const SCAN_HELPER_SOURCE = `
const { parentPort, workerData } = require("worker_threads");
const fs = require("fs");
const path = require("path");
${readFolderSync.toString()}
${readSubtreeSync.toString()}
const skipSet = new Set(workerData.skip);
parentPort.on("message", (rel) => {
  if (rel === null) return process.exit(0);
  const part = readSubtreeSync(fs, path, workerData.rootAbs, rel, skipSet);
  parentPort.postMessage({ rel, dirsText: JSON.stringify(part.dirs).slice(1, -1), skipped: part.skipped });
});
parentPort.postMessage({ ready: true });
`;

function scanHelperCount() {
  const cpus = (os.cpus() || []).length || 2;
  return Math.max(2, Math.min(6, cpus - 1));
}

async function scanTreeInHelpers({ path: rootAbs, skip, skipRootNames } = {}) {
  const { Worker } = require("worker_threads");
  const fs = require("fs");
  const skipList = (Array.isArray(skip) ? skip : []).map((p) => String(p || "")).filter(Boolean);
  const skipSet = new Set(skipList);
  const skipRoot = new Set(Array.isArray(skipRootNames) ? skipRootNames.map(String) : []);
  skipRoot.add(storedZip.STORAGE_DIR_NAME);
  let top;
  try {
    top = readFolderSync(fs, path, rootAbs, "", skipSet, skipRoot);
  } catch (failure) {
    const err = new Error(`read_dir ${rootAbs}: ${failure.message || failure}`);
    err.scanRootFailed = true;
    throw err;
  }
  const stored = storedZip.storageListing(rootAbs);
  if (stored) top.entry.d.push(storedZip.STORAGE_DIR_NAME);
  const parts = [`"":${JSON.stringify(top.entry)}`];
  if (stored) {
    const text = JSON.stringify(stored).slice(1, -1);
    if (text) parts.push(text);
  }
  const skipped = top.skipped.slice();
  const pending = top.childRels.slice().reverse();
  const answer = () => `{"dirs":{${parts.join(",")}},"skipped":${JSON.stringify(skipped)}}`;
  if (!pending.length) return answer();
  const count = Math.min(scanHelperCount(), pending.length);
  const helpers = [];
  try {
    await new Promise((resolve, reject) => {
      let outstanding = pending.length;
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      for (let i = 0; i < count; i++) {
        const helper = new Worker(SCAN_HELPER_SOURCE, {
          eval: true,
          workerData: { rootAbs, skip: skipList },
        });
        helpers.push(helper);
        const next = () => {
          if (pending.length) helper.postMessage(pending.pop());
          else helper.postMessage(null);
        };
        helper.on("message", (msg) => {
          if (settled) return;
          if (msg && msg.ready) return next();
          if (msg && msg.dirsText) parts.push(msg.dirsText);
          if (msg && msg.skipped) for (const rel of msg.skipped) skipped.push(rel);
          outstanding--;
          if (outstanding === 0) {
            settled = true;
            resolve();
          } else next();
        });
        helper.on("error", fail);
        helper.on("exit", (code) => {
          if (!settled && code !== 0) fail(new Error(`scan helper exited with ${code}`));
        });
      }
    });
  } finally {
    for (const helper of helpers) helper.terminate().catch(() => {});
  }
  return answer();
}

async function scanTreeAsync({ path: rootAbs, skip, skipRootNames } = {}) {
  const skipSet = new Set((Array.isArray(skip) ? skip : []).map((p) => String(p || "")).filter(Boolean));
  const skipRoot = new Set(Array.isArray(skipRootNames) ? skipRootNames.map(String) : []);
  skipRoot.add(storedZip.STORAGE_DIR_NAME);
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
  const stored = storedZip.storageListing(rootAbs);
  if (stored && dirs[""]) {
    dirs[""].d.push(storedZip.STORAGE_DIR_NAME);
    Object.assign(dirs, stored);
  }
  return { dirs, skipped };
}

module.exports = { scanTree, scanTreeText, _scanTreeAsync: scanTreeAsync };
