/* Native layer
   How the page reaches the Mac app: one call, lgInvoke, to the app's
   commands (electron/commands.js), and folder and file handles over it that
   the library code reads, writes, renames and moves through. Loaded first. */

// The one door to the app (electron/preload.js). Rejects with the app's error
// message as a plain string.
function lgInvoke(cmd, args) {
  const ipc = window.__lgIpc;
  if (!ipc || typeof ipc.invoke !== "function")
    return Promise.reject("The app is not reachable.");
  return ipc.invoke(String(cmd), args || {});
}

/* --- Handles ---------------------------------------------------------------
   A handle is a path and a name. Its methods follow the shape the library
   code was written against (getFileHandle, createWritable, entries, move...),
   so a folder walk, a save or a rename reads the same everywhere. */

function lgJoinPath(base, name) {
  return `${String(base || "").replace(/\/+$/, "")}/${String(name || "")}`;
}

function lgBaseName(p) {
  const parts = String(p || "").split("/").filter(Boolean);
  return parts.length ? parts[parts.length - 1] : String(p || "");
}

function lgParentPath(p) {
  const s = String(p || "").replace(/\/+$/, "");
  const i = s.lastIndexOf("/");
  return i > 0 ? s.slice(0, i) : "/";
}

// The library code branches on these names (NotFoundError and so on).
function lgFsError(name, message) {
  const err = new Error(message || name);
  err.name = name;
  return err;
}

async function lgBytesOf(data) {
  if (data == null) return new Uint8Array(0);
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data))
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (typeof data === "string") return new TextEncoder().encode(data);
  if (typeof data.arrayBuffer === "function")
    return new Uint8Array(await data.arrayBuffer());
  if (typeof data === "object" && "data" in data) return lgBytesOf(data.data);
  return new Uint8Array(0);
}

// Renames on disk; refuses to overwrite (rename_path).
async function lgMoveHandle(handle, a, b) {
  let newName;
  let parent;
  if (typeof a === "string") {
    newName = a;
    parent = lgParentPath(handle._path);
  } else if (a && a._path) {
    parent = a._path;
    newName = typeof b === "string" && b ? b : handle.name;
  } else {
    throw lgFsError("TypeError", "invalid move() arguments");
  }
  const to = lgJoinPath(parent, newName);
  await lgInvoke("rename_path", { from: handle._path, to });
  handle._path = to;
  handle.name = newName;
}

// A file's contents, read only when asked for. `path` is how the library
// finds a file's place on disk (getNativePathForFile). The reading methods
// live on the class, not on each file: a library holds one of these for every
// file it lists (~200,000), and two new functions apiece added up.
class LgFile {
  constructor(absPath, name, size, lastModified) {
    this.name = name;
    this.size = size;
    this.lastModified = lastModified;
    this.type = "";
    this.path = absPath;
  }
  _readBytes() {
    return lgInvoke("read_file_bytes", { path: this.path });
  }
  arrayBuffer() {
    return this._readBytes().then((u8) =>
      u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength),
    );
  }
  text() {
    return this._readBytes().then((u8) => new TextDecoder().decode(u8));
  }
}

function lgFileFor(absPath, name, meta) {
  return new LgFile(
    absPath,
    name,
    meta && typeof meta.size === "number" ? meta.size : 0,
    meta && typeof meta.mtime_ms === "number" ? meta.mtime_ms : 0,
  );
}

// Collects what is written and saves it in one go on close (write_file_bytes
// writes a temporary file and renames it over the old one).
class LgWritable {
  constructor(absPath) {
    this._path = absPath;
    this._chunks = [];
  }
  async write(data) {
    this._chunks.push(await lgBytesOf(data));
  }
  async truncate() {}
  async seek() {}
  async abort() {
    this._chunks = [];
  }
  close() {
    let total = 0;
    for (const c of this._chunks) total += c.length;
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const c of this._chunks) {
      bytes.set(c, at);
      at += c.length;
    }
    this._chunks = [];
    return lgInvoke("write_file_bytes", { path: this._path, bytes });
  }
}

class LgFileHandle {
  constructor(absPath, name, meta = null) {
    this.kind = "file";
    this.name = name;
    this._path = absPath;
    this._meta = meta;
  }
  // A handle got by name carries no size or date; only its bytes are read.
  async getFile() {
    return lgFileFor(this._path, this.name, this._meta || { size: 0, mtime_ms: Date.now() });
  }
  async createWritable() {
    return new LgWritable(this._path);
  }
  move(a, b) {
    return lgMoveHandle(this, a, b);
  }
}

class LgDirHandle {
  constructor(absPath, name = lgBaseName(absPath)) {
    this.kind = "directory";
    this.name = name;
    this._path = absPath;
  }
  async *entries() {
    const listing = await lgInvoke("scan_dir", { path: this._path });
    for (const dn of listing.dirs || []) {
      yield [dn, new LgDirHandle(lgJoinPath(this._path, dn), dn)];
    }
    for (const f of listing.files || []) {
      yield [
        f.name,
        new LgFileHandle(lgJoinPath(this._path, f.name), f.name, {
          size: f.size,
          mtime_ms: f.mtime_ms,
        }),
      ];
    }
  }
  // The whole tree below this folder in one call (see electron/library-scan.js).
  // Asked for as text: one string comes across far faster than the objects.
  async scanTree(opts = null) {
    const answer = await lgInvoke("scan_tree", {
      path: this._path,
      skip: (opts && opts.skip) || [],
      skipRootNames: (opts && opts.skipRootNames) || [],
      asText: true,
    });
    return typeof answer === "string" ? JSON.parse(answer) : answer;
  }
  async *values() {
    for await (const [, handle] of this.entries()) yield handle;
  }
  async *keys() {
    for await (const [name] of this.entries()) yield name;
  }
  [Symbol.asyncIterator]() {
    return this.entries();
  }
  async getDirectoryHandle(name, opts) {
    const child = lgJoinPath(this._path, name);
    const kind = await lgInvoke("path_kind", { path: child });
    if (kind === "dir") return new LgDirHandle(child, name);
    if (kind === "none" && opts && opts.create) {
      await lgInvoke("make_dir", { path: child });
      return new LgDirHandle(child, name);
    }
    if (kind === "none") throw lgFsError("NotFoundError", `${name} not found`);
    throw lgFsError("TypeMismatchError", `${name} is not a folder`);
  }
  async getFileHandle(name, opts) {
    const child = lgJoinPath(this._path, name);
    const kind = await lgInvoke("path_kind", { path: child });
    if (kind === "file") return new LgFileHandle(child, name);
    if (kind === "none" && opts && opts.create) {
      await lgInvoke("touch_file", { path: child });
      return new LgFileHandle(child, name, { size: 0, mtime_ms: Date.now() });
    }
    if (kind === "none") throw lgFsError("NotFoundError", `${name} not found`);
    throw lgFsError("TypeMismatchError", `${name} is not a file`);
  }
  removeEntry(name, opts) {
    return lgInvoke("remove_path", {
      path: lgJoinPath(this._path, name),
      recursive: !!(opts && opts.recursive),
    });
  }
  move(a, b) {
    return lgMoveHandle(this, a, b);
  }
  // The names leading from this folder to a handle inside it, or null.
  async resolve(inner) {
    if (!inner || !inner._path) return null;
    const base = this._path.replace(/\/+$/, "");
    if (inner._path === base) return [];
    if (inner._path.startsWith(`${base}/`))
      return inner._path.slice(base.length + 1).split("/").filter(Boolean);
    return null;
  }
}

/* --- The library's folders and media URLs --------------------------------- */

// rootPath is the open library; metaPath its hidden data folder.
window.__lg = {
  rootPath: "",
  metaPath: "",
};

// Media loads over lgmedia:// (electron/media.js), which serves only folders
// the app has been told about here.
function lgMediaUrl(absPath) {
  const p = String(absPath || "");
  return p ? `lgmedia://localhost/${encodeURIComponent(p)}` : "";
}
window.__lg.assetUrl = lgMediaUrl;
window.__lg.videoUrl = lgMediaUrl;

window.__lg.ensureAppRoots = async function () {
  try {
    const [mediaRaw, metaRaw] = await Promise.all([
      lgInvoke("get_media_root"),
      lgInvoke("get_metadata_root"),
    ]);
    const media = String(mediaRaw || "").replace(/\/+$/, "");
    const meta = String(metaRaw || "").replace(/\/+$/, "");
    window.__lg.rootPath = media;
    window.__lg.metaPath = meta;
    await Promise.all([
      lgInvoke("allow_media_scope", { path: media }),
      lgInvoke("allow_media_scope", { path: meta }),
      lgInvoke("allow_media_scope", { path: `${meta}/thumbs` }),
    ]);
    return { media, meta };
  } catch (err) {
    console.warn("[native] could not find the library folders", err);
    return { media: "", meta: "", error: String(err || "") };
  }
};

window.__lg.getAppMediaDirectoryHandle = async function () {
  const { media } = await window.__lg.ensureAppRoots();
  if (!media) throw lgFsError("NotFoundError", "could not find the library folder");
  return new LgDirHandle(media);
};

// The open library's data folder (<library>/.local-gallery).
window.__lg.getAppMetaDirectoryHandle = async function () {
  const root = String(window.__lg.rootPath || "").replace(/\/+$/, "");
  if (root) {
    const p = `${root}/.local-gallery`;
    await lgInvoke("make_dir", { path: p });
    return new LgDirHandle(p, ".local-gallery");
  }
  const { meta } = await window.__lg.ensureAppRoots();
  if (!meta) throw lgFsError("NotFoundError", "could not find the library's data folder");
  return new LgDirHandle(meta, ".local-gallery");
};

window.__lg.revealPath = (p) => lgInvoke("reveal_path", { path: String(p || "") });

window.__lg.probeVideoTiming = (p) => lgInvoke("probe_video_timing", { path: String(p || "") });

// A thumbnail for a media file, made once and kept in the library's
// .local-gallery/thumbs; resolves to its URL, or "" when it could not be made.
// Asking twice at once waits for the same one.
const LG_THUMB_INFLIGHT = new Map();
function lgThumbOutDir() {
  const meta = String(window.__lg.metaPath || "").replace(/\/+$/, "");
  const root = String(window.__lg.rootPath || "").replace(/\/+$/, "");
  return (meta ? `${meta}/thumbs` : root ? `${root}/.local-gallery/thumbs` : "") || null;
}
window.__lg.requestThumb = function (path, edge, frameTime) {
  const ft = typeof frameTime === "number" && isFinite(frameTime) ? frameTime : null;
  const key = `${path}::${edge || 512}::${ft == null ? "d" : Math.round(ft * 1000)}`;
  if (LG_THUMB_INFLIGHT.has(key)) return LG_THUMB_INFLIGHT.get(key);
  const p = lgInvoke("generate_thumbnail", {
    path: String(path),
    maxEdge: edge || 512,
    outDir: lgThumbOutDir(),
    frameTime: ft,
  })
    .then((thumbPath) => (thumbPath ? lgMediaUrl(thumbPath) : ""))
    .catch(() => "");
  LG_THUMB_INFLIGHT.set(key, p);
  const clear = () => LG_THUMB_INFLIGHT.delete(key);
  p.then(clear, clear);
  return p;
};

// The thumbnails already made for many files ({ path, edge, frameTime }
// each), in one trip and without making any: resolves to one URL per item,
// "" where none is made yet.
window.__lg.lookupThumbs = function (items) {
  const list = (items || []).map((it) => ({
    path: String(it.path),
    maxEdge: it.edge || 512,
    frameTime: typeof it.frameTime === "number" && isFinite(it.frameTime) ? it.frameTime : null,
  }));
  if (!list.length) return Promise.resolve([]);
  return lgInvoke("lookup_thumbnails", { items: list, outDir: lgThumbOutDir() })
    .then((paths) => list.map((_, i) => (paths && paths[i] ? lgMediaUrl(paths[i]) : "")))
    .catch(() => list.map(() => ""));
};
