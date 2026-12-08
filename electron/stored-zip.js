// Storage: Models kept as uncompressed ZIP archives in the library's Storage
// folder (`__LOCAL_GALLERY_STORAGE__/<Model>.zip`).
//
// A Model sent to Storage is written into one ZIP whose entries are stored,
// not compressed (method 0), so every file's bytes sit in the archive exactly
// as they were on disk. That is what lets the app go on showing a stored
// Model as it was: the library walk lists each archive's contents as if the
// folder were still there (`<storage>/<Model>/<Set>/<file>`, a "stored path"),
// thumbnails are made from a file's bytes read straight out of the archive, and
// lgmedia serves a stored path as a range of the archive.
//
// Each entry carries the file's modification time to the millisecond (an
// extra field of our own, id 0x4c47 "LG"), so a file taken out of Storage has
// the size and date it went in with, and everything the app remembers about it
// by size and date still matches. ZIP64 is used where sizes or offsets need it.
//
// Nothing is deleted until what replaces it has been written and checked:
// storing writes `<Model>.zip.partial`, reads it back, renames it into place and
// only then removes the folder; taking out writes the folder beside the
// archive, checks every file's CRC, moves it into the root, and only then
// removes the archive.

"use strict";

const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const zlib = require("zlib");

const STORAGE_DIR_NAME = "__LOCAL_GALLERY_STORAGE__";
const LG_EXTRA_ID = 0x4c47;
const ZIP64_EXTRA_ID = 0x0001;
const MAX32 = 0xffffffff;
const MAX16 = 0xffff;
const COPY_CHUNK = 4 * 1024 * 1024;

// --- crc32 -------------------------------------------------------------------

let CRC_TABLE = null;
function crc32Update(crc, buf) {
  if (typeof zlib.crc32 === "function") return zlib.crc32(buf, crc);
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// --- dates -------------------------------------------------------------------

function dosDateTime(ms) {
  const d = new Date(ms);
  let year = d.getFullYear();
  if (year < 1980) return { time: 0, date: (0 << 9) | (1 << 5) | 1 };
  if (year > 2107) year = 2107;
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

function fromDosDateTime(time, date) {
  const year = ((date >> 9) & 0x7f) + 1980;
  const month = ((date >> 5) & 0x0f) - 1;
  const day = date & 0x1f;
  return new Date(year, month, day, (time >> 11) & 0x1f, (time >> 5) & 0x3f, (time & 0x1f) * 2).getTime();
}

// --- writing -----------------------------------------------------------------

// Every file and folder under `abs`, folders before what is in them, names in
// a stable order. Links are followed (as the library walk does).
async function collectTree(abs) {
  const out = [];
  let total = 0;
  const walk = async (dirAbs, rel) => {
    const names = (await fsp.readdir(dirAbs)).sort();
    for (const name of names) {
      const childAbs = path.join(dirAbs, name);
      const childRel = rel ? `${rel}/${name}` : name;
      let st;
      try {
        st = await fsp.stat(childAbs);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        out.push({ rel: childRel, abs: childAbs, dir: true, mtimeMs: st.mtimeMs, mode: st.mode });
        await walk(childAbs, childRel);
      } else if (st.isFile()) {
        out.push({ rel: childRel, abs: childAbs, dir: false, size: st.size, mtimeMs: st.mtimeMs, mode: st.mode });
        total += st.size;
      }
    }
  };
  await walk(abs, "");
  return { entries: out, totalBytes: total };
}

function lgExtra(mtimeMs) {
  const b = Buffer.alloc(12);
  b.writeUInt16LE(LG_EXTRA_ID, 0);
  b.writeUInt16LE(8, 2);
  b.writeDoubleLE(Number(mtimeMs) || 0, 4);
  return b;
}

function zip64Extra(values) {
  const b = Buffer.alloc(4 + values.length * 8);
  b.writeUInt16LE(ZIP64_EXTRA_ID, 0);
  b.writeUInt16LE(values.length * 8, 2);
  values.forEach((v, i) => b.writeBigUInt64LE(BigInt(v), 4 + i * 8));
  return b;
}

function localHeader(entry, crc) {
  const name = Buffer.from(entry.name, "utf8");
  const big = entry.size >= MAX32;
  const extra = Buffer.concat([big ? zip64Extra([entry.size, entry.size]) : Buffer.alloc(0), lgExtra(entry.mtimeMs)]);
  const h = Buffer.alloc(30);
  const { time, date } = dosDateTime(entry.mtimeMs);
  h.writeUInt32LE(0x04034b50, 0);
  h.writeUInt16LE(big ? 45 : 20, 4);
  h.writeUInt16LE(0x0800, 6); // UTF-8 names
  h.writeUInt16LE(0, 8); // stored
  h.writeUInt16LE(time, 10);
  h.writeUInt16LE(date, 12);
  h.writeUInt32LE(crc >>> 0, 14);
  h.writeUInt32LE(big ? MAX32 : entry.size, 18);
  h.writeUInt32LE(big ? MAX32 : entry.size, 22);
  h.writeUInt16LE(name.length, 26);
  h.writeUInt16LE(extra.length, 28);
  return Buffer.concat([h, name, extra]);
}

function centralHeader(entry) {
  const name = Buffer.from(entry.name, "utf8");
  const z64 = [];
  if (entry.size >= MAX32) z64.push(entry.size, entry.size);
  if (entry.offset >= MAX32) z64.push(entry.offset);
  const extra = Buffer.concat([z64.length ? zip64Extra(z64) : Buffer.alloc(0), lgExtra(entry.mtimeMs)]);
  const h = Buffer.alloc(46);
  const { time, date } = dosDateTime(entry.mtimeMs);
  h.writeUInt32LE(0x02014b50, 0);
  h.writeUInt16LE((3 << 8) | 45, 4); // made by: Unix
  h.writeUInt16LE(z64.length ? 45 : 20, 6);
  h.writeUInt16LE(0x0800, 8);
  h.writeUInt16LE(0, 10);
  h.writeUInt16LE(time, 12);
  h.writeUInt16LE(date, 14);
  h.writeUInt32LE(entry.crc >>> 0, 16);
  h.writeUInt32LE(entry.size >= MAX32 ? MAX32 : entry.size, 20);
  h.writeUInt32LE(entry.size >= MAX32 ? MAX32 : entry.size, 24);
  h.writeUInt16LE(name.length, 28);
  h.writeUInt16LE(extra.length, 30);
  h.writeUInt16LE(0, 32);
  h.writeUInt16LE(0, 34);
  h.writeUInt16LE(0, 36);
  const mode = (entry.mode & 0o7777) | (entry.dir ? 0o040000 : 0o100000);
  h.writeUInt32LE(((mode << 16) | (entry.dir ? 0x10 : 0)) >>> 0, 38);
  h.writeUInt32LE(entry.offset >= MAX32 ? MAX32 : entry.offset, 42);
  return Buffer.concat([h, name, extra]);
}

// Writes the folder `srcAbs` into a new stored ZIP at `zipAbs`, every entry
// under `<rootName>/`. `onProgress(doneBytes, totalBytes)` is called as it goes.
async function writeStoredZip(srcAbs, zipAbs, rootName, onProgress = null) {
  const tree = await collectTree(srcAbs);
  const fh = await fsp.open(zipAbs, "wx");
  let pos = 0;
  let done = 0;
  const written = [];
  const write = async (buf, at = null) => {
    if (at === null) {
      await fh.write(buf, 0, buf.length, pos);
      pos += buf.length;
    } else {
      await fh.write(buf, 0, buf.length, at);
    }
  };
  try {
    const rootSt = await fsp.stat(srcAbs);
    const all = [{ rel: "", dir: true, mtimeMs: rootSt.mtimeMs, mode: rootSt.mode }].concat(tree.entries);
    const buf = Buffer.allocUnsafe(COPY_CHUNK);
    for (const item of all) {
      const name = item.rel ? `${rootName}/${item.rel}${item.dir ? "/" : ""}` : `${rootName}/`;
      const entry = { name, dir: item.dir, size: item.dir ? 0 : item.size, mtimeMs: item.mtimeMs, mode: item.mode, offset: pos, crc: 0 };
      const header = localHeader(entry, 0);
      await write(header);
      if (!item.dir) {
        const src = await fsp.open(item.abs, "r");
        let crc = 0;
        let copied = 0;
        try {
          while (copied < entry.size) {
            const want = Math.min(COPY_CHUNK, entry.size - copied);
            const { bytesRead } = await src.read(buf, 0, want, copied);
            if (!bytesRead) break;
            const chunk = buf.subarray(0, bytesRead);
            crc = crc32Update(crc, chunk);
            await write(chunk);
            copied += bytesRead;
            done += bytesRead;
            if (onProgress) onProgress(done, tree.totalBytes);
          }
        } finally {
          await src.close();
        }
        if (copied !== entry.size) throw new Error(`${item.rel} changed while it was being stored`);
        entry.crc = crc >>> 0;
        // The header was written before the CRC was known; put it in now.
        const crcBuf = Buffer.alloc(4);
        crcBuf.writeUInt32LE(entry.crc, 0);
        await write(crcBuf, entry.offset + 14);
      }
      written.push(entry);
    }
    const cdStart = pos;
    for (const entry of written) await write(centralHeader(entry));
    const cdSize = pos - cdStart;
    const needZip64 = written.length >= MAX16 || cdStart >= MAX32 || cdSize >= MAX32;
    if (needZip64) {
      const z64At = pos;
      const rec = Buffer.alloc(56);
      rec.writeUInt32LE(0x06064b50, 0);
      rec.writeBigUInt64LE(44n, 4);
      rec.writeUInt16LE((3 << 8) | 45, 12);
      rec.writeUInt16LE(45, 14);
      rec.writeUInt32LE(0, 16);
      rec.writeUInt32LE(0, 20);
      rec.writeBigUInt64LE(BigInt(written.length), 24);
      rec.writeBigUInt64LE(BigInt(written.length), 32);
      rec.writeBigUInt64LE(BigInt(cdSize), 40);
      rec.writeBigUInt64LE(BigInt(cdStart), 48);
      await write(rec);
      const loc = Buffer.alloc(20);
      loc.writeUInt32LE(0x07064b50, 0);
      loc.writeUInt32LE(0, 4);
      loc.writeBigUInt64LE(BigInt(z64At), 8);
      loc.writeUInt32LE(1, 16);
      await write(loc);
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(needZip64 ? MAX16 : written.length, 8);
    end.writeUInt16LE(needZip64 ? MAX16 : written.length, 10);
    end.writeUInt32LE(needZip64 ? MAX32 : cdSize, 12);
    end.writeUInt32LE(needZip64 ? MAX32 : cdStart, 16);
    await write(end);
    await fh.sync();
  } finally {
    await fh.close();
  }
  return { entries: written.length, files: tree.entries.filter((e) => !e.dir).length, bytes: tree.totalBytes };
}

// --- reading -----------------------------------------------------------------

function readSync(fd, length, position) {
  const b = Buffer.alloc(length);
  let got = 0;
  while (got < length) {
    const n = fs.readSync(fd, b, got, length - got, position + got);
    if (!n) break;
    got += n;
  }
  return got === length ? b : b.subarray(0, got);
}

function parseExtra(extra, entry, needSize, needOffset) {
  let i = 0;
  while (i + 4 <= extra.length) {
    const id = extra.readUInt16LE(i);
    const len = extra.readUInt16LE(i + 2);
    const body = extra.subarray(i + 4, i + 4 + len);
    if (id === ZIP64_EXTRA_ID) {
      let j = 0;
      if (needSize.uncompressed && j + 8 <= body.length) {
        entry.size = Number(body.readBigUInt64LE(j));
        j += 8;
      }
      if (needSize.compressed && j + 8 <= body.length) {
        entry.compressedSize = Number(body.readBigUInt64LE(j));
        j += 8;
      }
      if (needOffset && j + 8 <= body.length) entry.localOffset = Number(body.readBigUInt64LE(j));
    } else if (id === LG_EXTRA_ID && len >= 8) {
      const ms = body.readDoubleLE(0);
      if (Number.isFinite(ms) && ms > 0) entry.mtimeMs = ms;
    }
    i += 4 + len;
  }
}

// The archive's entries from its central directory: name, folder or not,
// method, sizes, CRC, where its local header is, modification time.
function readZipIndexSync(zipAbs) {
  const fd = fs.openSync(zipAbs, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 22 + 65535 + 20);
    const tail = readSync(fd, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error("not a zip archive");
    let count = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdStart = tail.readUInt32LE(eocd + 16);
    if (count === MAX16 || cdSize === MAX32 || cdStart === MAX32) {
      const locAt = eocd - 20;
      if (locAt >= 0 && tail.readUInt32LE(locAt) === 0x07064b50) {
        const z64At = Number(tail.readBigUInt64LE(locAt + 8));
        const rec = readSync(fd, 56, z64At);
        if (rec.readUInt32LE(0) !== 0x06064b50) throw new Error("bad zip64 record");
        count = Number(rec.readBigUInt64LE(32));
        cdSize = Number(rec.readBigUInt64LE(40));
        cdStart = Number(rec.readBigUInt64LE(48));
      }
    }
    const cd = readSync(fd, cdSize, cdStart);
    const entries = [];
    let p = 0;
    for (let n = 0; n < count && p + 46 <= cd.length; n++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error("bad central directory");
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      const time = cd.readUInt16LE(p + 12);
      const date = cd.readUInt16LE(p + 14);
      const crc = cd.readUInt32LE(p + 16);
      const compressedSize = cd.readUInt32LE(p + 20);
      const usize = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const localOffset = cd.readUInt32LE(p + 42);
      const nameBuf = cd.subarray(p + 46, p + 46 + nameLen);
      const name = flags & 0x0800 ? nameBuf.toString("utf8") : nameBuf.toString("latin1");
      const entry = {
        name,
        dir: name.endsWith("/"),
        method,
        crc,
        size: usize,
        compressedSize,
        localOffset,
        mtimeMs: fromDosDateTime(time, date),
      };
      parseExtra(
        cd.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen),
        entry,
        { uncompressed: usize === MAX32, compressed: compressedSize === MAX32 },
        localOffset === MAX32,
      );
      entries.push(entry);
      p += 46 + nameLen + extraLen + commentLen;
    }
    return { size, entries };
  } finally {
    fs.closeSync(fd);
  }
}

// Where an entry's bytes start: past its local header, whose extra field can
// differ in length from the central directory's.
function entryDataStartSync(fd, entry) {
  const h = readSync(fd, 30, entry.localOffset);
  if (h.length < 30 || h.readUInt32LE(0) !== 0x04034b50) throw new Error("bad local header");
  return entry.localOffset + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
}

// --- the index of each archive, kept while it is unchanged -------------------

const INDEX_CACHE = new Map(); // zipAbs -> { key, model }

// What the app sees of an archive: the Model's name and, by path inside the
// Model ("Set/file.jpg"), each entry. A Model's archive normally holds one
// folder named after it; an archive made some other way is taken as it is.
function storedModelIndex(zipAbs) {
  const st = fs.statSync(zipAbs);
  const key = `${st.size}:${st.mtimeMs}`;
  const cached = INDEX_CACHE.get(zipAbs);
  if (cached && cached.key === key) return cached.model;
  const { entries } = readZipIndexSync(zipAbs);
  const modelName = path.basename(zipAbs).replace(/\.zip$/i, "");
  const prefix = `${modelName}/`;
  const allUnder = entries.every((e) => e.name === prefix || e.name.startsWith(prefix));
  const byRel = new Map();
  for (const e of entries) {
    let rel = allUnder ? e.name.slice(prefix.length) : e.name;
    rel = rel.replace(/\/+$/, "");
    if (!rel || rel.split("/").some((part) => part === ".." || part === "")) continue;
    byRel.set(rel, e);
  }
  const model = { modelName, byRel };
  INDEX_CACHE.set(zipAbs, { key, model });
  return model;
}

// A stored Model as the library walk answers it: `dirs` keyed like scan_tree's
// (relative to the library root), so the page builds it the same way.
function storedModelListing(zipAbs, modelRel) {
  const { byRel } = storedModelIndex(zipAbs);
  const dirs = Object.create(null);
  const ensure = (rel) => {
    if (!dirs[rel]) dirs[rel] = { d: [], f: [] };
    return dirs[rel];
  };
  ensure(modelRel);
  const addDir = (rel) => {
    const full = rel ? `${modelRel}/${rel}` : modelRel;
    if (dirs[full]) return;
    ensure(full);
    const slash = rel.lastIndexOf("/");
    const parentRel = slash >= 0 ? rel.slice(0, slash) : "";
    addDir(parentRel);
    ensure(parentRel ? `${modelRel}/${parentRel}` : modelRel).d.push(rel.slice(slash + 1));
  };
  for (const [rel, e] of byRel) {
    if (rel === ".local-gallery" || rel.startsWith(".local-gallery/")) continue;
    if (e.dir) {
      addDir(rel);
      continue;
    }
    const slash = rel.lastIndexOf("/");
    const parentRel = slash >= 0 ? rel.slice(0, slash) : "";
    if (parentRel) addDir(parentRel);
    ensure(parentRel ? `${modelRel}/${parentRel}` : modelRel).f.push([
      rel.slice(slash + 1),
      e.size,
      Math.floor(e.mtimeMs),
    ]);
  }
  return dirs;
}

// The Storage folder's part of the library walk: one folder per archive.
function storageListing(rootAbs) {
  const storageAbs = path.join(rootAbs, STORAGE_DIR_NAME);
  let names;
  try {
    names = fs.readdirSync(storageAbs);
  } catch {
    return null;
  }
  const dirs = Object.create(null);
  const models = [];
  for (const name of names.sort()) {
    if (!/\.zip$/i.test(name) || name.startsWith(".")) continue;
    const zipAbs = path.join(storageAbs, name);
    const modelName = name.replace(/\.zip$/i, "");
    try {
      Object.assign(dirs, storedModelListing(zipAbs, `${STORAGE_DIR_NAME}/${modelName}`));
      models.push(modelName);
    } catch {}
  }
  dirs[STORAGE_DIR_NAME] = { d: models, f: [] };
  return dirs;
}

// A path inside a stored Model, as the page names it
// (`<root>/__LOCAL_GALLERY_STORAGE__/<Model>/<Set>/<file>`): the archive and
// entry holding it, or null.
function resolveStoredPath(absPath) {
  const p = path.resolve(String(absPath || ""));
  const marker = `${path.sep}${STORAGE_DIR_NAME}${path.sep}`;
  const at = p.lastIndexOf(marker);
  if (at < 0) return null;
  const storageAbs = p.slice(0, at + marker.length - 1);
  const rest = p.slice(at + marker.length).split(path.sep).filter(Boolean);
  if (rest.length < 2) return null;
  const zipAbs = path.join(storageAbs, `${rest[0]}.zip`);
  let model;
  try {
    model = storedModelIndex(zipAbs);
  } catch {
    return null;
  }
  const rel = rest.slice(1).join("/");
  const entry = model.byRel.get(rel);
  if (!entry || entry.dir) return null;
  // The path the file had in the root, which is what its cached thumbnails
  // were made under.
  const originalPath = path.join(p.slice(0, at), rest[0], ...rest.slice(1));
  return { zipAbs, entry, originalPath };
}

// Where a stored file's bytes are in its archive: { zipAbs, start, size }.
// Only stored (uncompressed) entries can be read in place.
function storedFileRange(absPath) {
  const hit = resolveStoredPath(absPath);
  if (!hit || hit.entry.method !== 0) return null;
  const fd = fs.openSync(hit.zipAbs, "r");
  try {
    const start = entryDataStartSync(fd, hit.entry);
    return { zipAbs: hit.zipAbs, start, size: hit.entry.size, entry: hit.entry, originalPath: hit.originalPath };
  } finally {
    fs.closeSync(fd);
  }
}

// --- copying entries out -----------------------------------------------------

async function copyEntryTo(zipFh, entry, dataStart, outAbs) {
  const out = await fsp.open(outAbs, "wx");
  let crc = 0;
  try {
    if (entry.method === 0) {
      const buf = Buffer.allocUnsafe(COPY_CHUNK);
      let copied = 0;
      while (copied < entry.size) {
        const want = Math.min(COPY_CHUNK, entry.size - copied);
        const { bytesRead } = await zipFh.read(buf, 0, want, dataStart + copied);
        if (!bytesRead) break;
        const chunk = buf.subarray(0, bytesRead);
        crc = crc32Update(crc, chunk);
        await out.write(chunk);
        copied += bytesRead;
      }
      if (copied !== entry.size) throw new Error(`${entry.name} is cut short in the archive`);
    } else if (entry.method === 8) {
      const raw = Buffer.alloc(entry.compressedSize);
      await zipFh.read(raw, 0, raw.length, dataStart);
      const data = zlib.inflateRawSync(raw);
      if (data.length !== entry.size) throw new Error(`${entry.name} has the wrong size`);
      crc = crc32Update(crc, data);
      await out.write(data);
    } else {
      throw new Error(`${entry.name} is packed in a way Local Gallery can't read`);
    }
  } finally {
    await out.close();
  }
  if ((crc >>> 0) !== (entry.crc >>> 0)) throw new Error(`${entry.name} doesn't match its checksum`);
}

// One stored file copied out to `outAbs` (for making its thumbnail).
async function extractStoredFile(absPath, outAbs) {
  const hit = resolveStoredPath(absPath);
  if (!hit) throw new Error(`not a stored file: ${absPath}`);
  const fh = await fsp.open(hit.zipAbs, "r");
  try {
    const h = Buffer.alloc(30);
    await fh.read(h, 0, 30, hit.entry.localOffset);
    const start = hit.entry.localOffset + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
    await copyEntryTo(fh, hit.entry, start, outAbs);
  } finally {
    await fh.close();
  }
}

// A date for utimes that reads back as the same whole millisecond: the
// library compares files by size and date to the millisecond, and seconds as a
// float can land a hair under it.
function fileTimeSeconds(ms) {
  return (Math.floor(Number(ms) || 0) + 0.5) / 1000;
}

// Every entry of a Model's archive written out under `destAbs` (which must not
// exist), with its files' dates put back.
async function extractStoredModel(zipAbs, destAbs) {
  const { byRel } = storedModelIndex(zipAbs);
  await fsp.mkdir(destAbs);
  const fh = await fsp.open(zipAbs, "r");
  const dirTimes = [];
  try {
    const rels = Array.from(byRel.keys()).sort();
    for (const rel of rels) {
      const entry = byRel.get(rel);
      const outAbs = path.join(destAbs, ...rel.split("/"));
      if (!outAbs.startsWith(destAbs + path.sep)) continue;
      if (entry.dir) {
        await fsp.mkdir(outAbs, { recursive: true });
        dirTimes.push([outAbs, entry.mtimeMs]);
        continue;
      }
      await fsp.mkdir(path.dirname(outAbs), { recursive: true });
      const h = Buffer.alloc(30);
      await fh.read(h, 0, 30, entry.localOffset);
      if (h.readUInt32LE(0) !== 0x04034b50) throw new Error(`${rel}: bad local header`);
      const start = entry.localOffset + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
      await copyEntryTo(fh, entry, start, outAbs);
      const t = fileTimeSeconds(entry.mtimeMs);
      await fsp.utimes(outAbs, t, t);
    }
  } finally {
    await fh.close();
  }
  // Folders last, deepest first: writing into a folder changes its date.
  dirTimes.sort((a, b) => b[0].length - a[0].length);
  for (const [abs, ms] of dirTimes) {
    const t = fileTimeSeconds(ms);
    await fsp.utimes(abs, t, t).catch(() => {});
  }
}

// --- the two moves -----------------------------------------------------------

function existsSync(p) {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

// Old leftovers of an interrupted move, cleared before the next one.
async function clearLeftovers(storageAbs) {
  let names = [];
  try {
    names = await fsp.readdir(storageAbs);
  } catch {
    return;
  }
  for (const name of names) {
    if (!/^\.lg-(storing|unstoring)-/.test(name) && !/\.zip\.partial$/.test(name)) continue;
    await fsp.rm(path.join(storageAbs, name), { recursive: true, force: true }).catch(() => {});
  }
}

// Sends Model folders (directly in `rootAbs`) to Storage together: a Model
// and its ALT folders, each its own archive. Every archive is written and
// read back before any folder moves, so a failure part way leaves the library
// as it was.
async function storeModels({ rootAbs, folders }) {
  const root = path.resolve(String(rootAbs || ""));
  const list = (Array.isArray(folders) ? folders : [folders]).map((f) => path.resolve(String(f || "")));
  if (!list.length) throw new Error("Nothing to store.");
  const storageAbs = path.join(root, STORAGE_DIR_NAME);
  const jobs = [];
  for (const folder of list) {
    if (path.dirname(folder) !== root) throw new Error("Only Models can go to Storage.");
    const name = path.basename(folder);
    const st = await fsp.stat(folder).catch(() => null);
    if (!st || !st.isDirectory()) throw new Error(`${name} isn't in the library any more.`);
    const zipAbs = path.join(storageAbs, `${name}.zip`);
    if (existsSync(zipAbs)) throw new Error(`Storage already holds a Model called ${name}.`);
    jobs.push({ folder, name, zipAbs, partial: `${zipAbs}.partial` });
  }
  await fsp.mkdir(storageAbs, { recursive: true });
  await clearLeftovers(storageAbs);
  let totalBytes = 0;
  for (const job of jobs) totalBytes += (await collectTree(job.folder)).totalBytes;
  try {
    const fsStat = await fsp.statfs(storageAbs);
    const free = Number(fsStat.bavail) * Number(fsStat.bsize);
    if (free < totalBytes + 64 * 1024 * 1024)
      throw new Error(
        `Not enough free space on the drive to store ${jobs[0].name} (it needs ${Math.ceil(totalBytes / 1e9)} GB free for a moment).`,
      );
  } catch (err) {
    if (err && /Not enough free space/.test(err.message)) throw err;
  }
  const dropPartials = async () => {
    for (const job of jobs) await fsp.rm(job.partial, { force: true }).catch(() => {});
  };
  try {
    for (const job of jobs) {
      job.summary = await writeStoredZip(job.folder, job.partial, job.name);
      // Read it back: every file the folder had.
      const check = readZipIndexSync(job.partial);
      const files = check.entries.filter((e) => !e.dir);
      if (check.entries.length !== job.summary.entries || files.length !== job.summary.files)
        throw new Error(`the archive of ${job.name} didn't read back whole`);
    }
  } catch (err) {
    await dropPartials();
    throw err;
  }
  // Each folder steps aside (one rename), its archive takes its place, and
  // the folders are removed last.
  const stamp = Date.now();
  const moved = [];
  try {
    for (const job of jobs) {
      job.aside = path.join(storageAbs, `.lg-storing-${stamp}-${job.name}`);
      try {
        await fsp.rename(job.folder, job.aside);
      } catch (err) {
        throw new Error(`Couldn't move ${job.name}: ${err.message}. Check that no other app is using it.`);
      }
      moved.push(job);
    }
    for (const job of jobs) await fsp.rename(job.partial, job.zipAbs);
  } catch (err) {
    for (const job of moved) {
      await fsp.rm(job.zipAbs, { force: true }).catch(() => {});
      await fsp.rename(job.aside, job.folder).catch(() => {});
    }
    await dropPartials();
    throw err;
  }
  for (const job of jobs) {
    await fsp.rm(job.aside, { recursive: true, force: true }).catch(() => {});
    INDEX_CACHE.delete(job.zipAbs);
  }
  return {
    zipPaths: jobs.map((j) => j.zipAbs),
    files: jobs.reduce((n, j) => n + j.summary.files, 0),
    bytes: jobs.reduce((n, j) => n + j.summary.bytes, 0),
  };
}

function storeModel({ rootAbs, folderAbs }) {
  return storeModels({ rootAbs, folders: [folderAbs] });
}

// Takes Models out of Storage together and puts them back in the root as the
// folders they were. `names[0]` must be there; the others (its ALTs) are
// taken out when they are.
async function unstoreModels({ rootAbs, names }) {
  const root = path.resolve(String(rootAbs || ""));
  const storageAbs = path.join(root, STORAGE_DIR_NAME);
  const list = (Array.isArray(names) ? names : [names]).map((n) => String(n || ""));
  const jobs = [];
  list.forEach((modelName, i) => {
    if (!modelName || modelName.includes("/") || modelName.startsWith("."))
      throw new Error("That isn't a stored Model.");
    const zipAbs = path.join(storageAbs, `${modelName}.zip`);
    if (!existsSync(zipAbs)) {
      if (i === 0) throw new Error(`${modelName} isn't in Storage any more.`);
      return;
    }
    const dest = path.join(root, modelName);
    if (existsSync(dest)) throw new Error(`The library already has a folder called ${modelName}.`);
    jobs.push({ modelName, zipAbs, dest });
  });
  await clearLeftovers(storageAbs);
  const stamp = Date.now();
  try {
    for (const job of jobs) {
      job.work = path.join(storageAbs, `.lg-unstoring-${stamp}-${job.modelName}`);
      await extractStoredModel(job.zipAbs, job.work);
    }
  } catch (err) {
    for (const job of jobs) if (job.work) await fsp.rm(job.work, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
  const placed = [];
  try {
    for (const job of jobs) {
      await fsp.rename(job.work, job.dest);
      placed.push(job);
    }
  } catch (err) {
    for (const job of placed) await fsp.rename(job.dest, job.work).catch(() => {});
    for (const job of jobs) await fsp.rm(job.work, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
  for (const job of jobs) {
    INDEX_CACHE.delete(job.zipAbs);
    await fsp.rm(job.zipAbs, { force: true });
  }
  return { paths: jobs.map((j) => j.dest), names: jobs.map((j) => j.modelName) };
}

function unstoreModel({ rootAbs, name }) {
  return unstoreModels({ rootAbs, names: [name] });
}

module.exports = {
  STORAGE_DIR_NAME,
  storageListing,
  resolveStoredPath,
  storedFileRange,
  extractStoredFile,
  storeModel,
  storeModels,
  unstoreModel,
  unstoreModels,
  _writeStoredZip: writeStoredZip,
  _readZipIndexSync: readZipIndexSync,
};
