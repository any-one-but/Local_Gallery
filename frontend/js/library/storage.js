/* Hidden folders
   Hidden folders, their stub nodes and the one picture loaded for each.

   Hidden is a state a folder is in, not a place it goes: the folder keeps its
   place in the library, is left out of every scan, and is listed in that place
   (as a stub carrying the Hidden mark) only while hidden items are revealed --
   the ordinary Hidden filter (isDirOrAncestorHidden) does that, since
   metaHasHidden answers yes for it. It cannot be opened until it is unhidden.
   Its mark is STORAGE_TAG; the code still says "storage" and "stored" for it,
   from when it was called Storage and sat in a container of its own. */


/* Checking out. A hidden folder can be checked out for the session: it is
   loaded and can be opened like any folder, and stays hidden (its mark, its
   eye icon, and the Hidden filter on its card are unchanged) -- only what is
   inside it is no longer hidden along with it. Nothing is saved: the list
   lives in this page (and its sessionStorage, so a reload of the page keeps
   it) and is gone once the app quits. Any number at a time.

   Opening a hidden folder says it is hidden and how to check it out; trying to
   open the same folder again while that message is up checks it out and opens
   it. The select menu of a hidden folder offers Check out as well. */
const CHECKED_OUT_STORAGE_KEY = "lgCheckedOutHiddenFolders";
const CHECKED_OUT_HIDDEN_FOLDERS = new Set(
  (() => {
    try {
      const raw = JSON.parse(sessionStorage.getItem(CHECKED_OUT_STORAGE_KEY) || "[]");
      return Array.isArray(raw) ? raw.map((p) => normalizeDirPathValue(p)).filter(Boolean) : [];
    } catch {
      return [];
    }
  })(),
);
const HIDDEN_OPEN_OFFER_MS = 5000;
let HIDDEN_OPEN_OFFER = { path: "", until: 0 };

function rememberCheckedOutHiddenFolders() {
  try {
    sessionStorage.setItem(
      CHECKED_OUT_STORAGE_KEY,
      JSON.stringify(Array.from(CHECKED_OUT_HIDDEN_FOLDERS)),
    );
  } catch {}
}

function hiddenFolderIsCheckedOut(path) {
  return CHECKED_OUT_HIDDEN_FOLDERS.has(normalizeDirPathValue(path));
}

// Hiding or unhiding a folder ends its check-out.
function forgetHiddenFolderCheckOut(path) {
  if (CHECKED_OUT_HIDDEN_FOLDERS.delete(normalizeDirPathValue(path)))
    rememberCheckedOutHiddenFolders();
}

// Whether a folder may be opened: not hidden, or hidden and checked out.
function hiddenFolderBlocksOpen(node) {
  if (!node || node === WS.root) return false;
  if (isStorageStubDirNode(node)) return true;
  if (!isDirHidden(node)) return false;
  return !hiddenFolderIsCheckedOut(node.path || "");
}

// Called instead of opening a hidden folder. The first try explains; a second
// try on the same folder while the message is up checks it out and opens it.
function refuseOrCheckOutHiddenFolder(node) {
  const path = normalizeDirPathValue(node && node.path);
  if (!path) return;
  const now = performance.now();
  if (HIDDEN_OPEN_OFFER.path === path && now < HIDDEN_OPEN_OFFER.until) {
    HIDDEN_OPEN_OFFER = { path: "", until: 0 };
    checkOutHiddenFolders([path], { open: true }).catch(() => {});
    return;
  }
  HIDDEN_OPEN_OFFER = { path, until: now + HIDDEN_OPEN_OFFER_MS };
  const name = path.split("/").pop() || path;
  showStatusMessage(
    `${name} is Hidden. Unhide it to open it, or open it again to check it out for this session.`,
  );
}

async function checkOutHiddenFolders(paths, opts = {}) {
  const list = (Array.isArray(paths) ? paths : [])
    .map((p) => normalizeDirPathValue(p))
    .filter((p) => p && metaHasStorage(p) && !CHECKED_OUT_HIDDEN_FOLDERS.has(p));
  if (!list.length) return false;
  try {
    allowMenuClose();
    closeActionMenus();
  } catch {}
  list.forEach((p) => CHECKED_OUT_HIDDEN_FOLDERS.add(p));
  rememberCheckedOutHiddenFolders();
  const rebuilt = await rebuildWorkspaceAfterStorageStateChange();
  if (!rebuilt) return false;
  const node = opts.open && list.length === 1 ? WS.dirByPath.get(list[0]) : null;
  if (node) await navigateToDirectory(node);
  showStatusMessage(
    list.length === 1
      ? `Checked out ${list[0].split("/").pop()} for this session.`
      : `Checked out ${list.length} hidden folders for this session.`,
  );
  return true;
}

function getStoredFolderPaths() {
  const out = [];
  const seen = new Set();
  const pushFrom = (mapLike) => {
    if (!mapLike || typeof mapLike.entries !== "function") return;
    for (const [rawPath, rawTags] of mapLike.entries()) {
      const path = normalizeDirPathValue(rawPath);
      const tags = normalizeTagList(rawTags);
      if (
        !path ||
        seen.has(path) ||
        isPathInsideInternalTrash(path) ||
        !tags.includes(STORAGE_TAG)
      )
        continue;
      seen.add(path);
      out.push(path);
    }
  };
  pushFrom(WS.meta && WS.meta.dirTags ? WS.meta.dirTags : null);
  pushFrom(WS.meta && WS.meta.pendingTagsByPath ? WS.meta.pendingTagsByPath : null);
  out.sort((a, b) => {
    const al = String(storageDisplayPathForPath(a) || a || "").toLowerCase();
    const bl = String(storageDisplayPathForPath(b) || b || "").toLowerCase();
    const cmp = al.localeCompare(bl);
    if (cmp) return cmp;
    return String(a || "").localeCompare(String(b || ""));
  });
  return out;
}

// The hidden folders the last scan actually found on disk (and skipped). The
// metadata keeps marks and Tags for folders long gone from the library, so
// only these get a card.
const HIDDEN_FOLDERS_ON_DISK = new Set();

function hiddenFolderIsOnDisk(path) {
  return HIDDEN_FOLDERS_ON_DISK.has(normalizeDirPathValue(path));
}

function noteHiddenFolderOnDisk(path) {
  const p = normalizeDirPathValue(path);
  if (p) HIDDEN_FOLDERS_ON_DISK.add(p);
}

// One stub per path for the workspace, so a stub listed in a grid is the same
// object the next render lists (selection and focus hold on to it).
const STORAGE_STUB_NODES = new Map();

function makeStorageStubDirNode(path) {
  const normalizedPath = normalizeDirPathValue(path);
  if (!normalizedPath) return null;
  const cached = STORAGE_STUB_NODES.get(normalizedPath);
  if (cached) return cached;
  const node = buildStorageStubDirNode(normalizedPath);
  if (node) STORAGE_STUB_NODES.set(normalizedPath, node);
  return node;
}

// The hidden folders that sit directly in dirNode, as stubs. The Hidden filter
// drops them again unless hidden items are revealed. A hidden folder inside
// another one is never listed: its parent cannot be opened.
function storedStubChildDirsForNode(dirNode) {
  if (!dirNode) return [];
  if (isStorageStubDirNode(dirNode)) return [];
  const parentPath = normalizeDirPathValue(dirNode.path || "");
  if (isPathInsideInternalTrash(parentPath)) return [];
  const paths = storedFolderPathsByParent().get(parentPath);
  if (!paths) return [];
  const out = [];
  for (const path of paths) {
    if (WS.dirByPath.has(path)) continue;
    if (!HIDDEN_FOLDERS_ON_DISK.has(path)) continue;
    const node = makeStorageStubDirNode(path);
    if (!node) continue;
    // Point at the live parent, which a refresh replaces.
    node.parent = dirNode;
    out.push(node);
  }
  return out;
}

// Every folder listing asks for its Stored children, and a walk over the
// library lists every folder, so the Stored paths are grouped by parent once
// and reused until a tag changes (invalidateDirMetricsCaches bumps
// NAV_ENTRY_RESTORE_REVISION) or the metadata is reloaded.
let STORED_PATHS_BY_PARENT = null;
let STORED_PATHS_BY_PARENT_KEY = "";

function storedFolderPathsByParent() {
  const key = [
    String(NAV_ENTRY_RESTORE_REVISION || 0),
    WS.meta && WS.meta.dirTags ? WS.meta.dirTags.size : 0,
    WS.meta && WS.meta.pendingTagsByPath ? WS.meta.pendingTagsByPath.size : 0,
    WS.dirByPath ? WS.dirByPath.size : 0,
  ].join(":");
  if (STORED_PATHS_BY_PARENT && STORED_PATHS_BY_PARENT_KEY === key)
    return STORED_PATHS_BY_PARENT;
  const byParent = new Map();
  for (const path of getStoredFolderPaths()) {
    const cut = path.lastIndexOf("/");
    const parent = cut < 0 ? "" : path.slice(0, cut);
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(path);
  }
  STORED_PATHS_BY_PARENT = byParent;
  STORED_PATHS_BY_PARENT_KEY = key;
  return byParent;
}

function buildStorageStubDirNode(normalizedPath) {
  const parts = normalizedPath.split("/").filter(Boolean);
  const name = parts[parts.length - 1] || normalizedPath;
  const parentPath = parts.slice(0, -1).join("/");
  const parentNode = WS.dirByPath.get(parentPath) || WS.root || null;
  return {
    type: "dir",
    name,
    parent: parentNode,
    childrenDirs: [],
    childrenFiles: [],
    path: normalizedPath,
    preserveOrder: false,
    _storageStub: true,
    _storageGhost: true,
  };
}

function isStorageStubDirNode(node) {
  return !!node && !!node._storageStub;
}

function resolveDirNodeForPathOrStorageStub(path) {
  const normalizedPath = normalizeDirPathValue(path);
  if (!normalizedPath && normalizedPath !== "") return null;
  const loaded = WS.dirByPath.get(normalizedPath);
  if (loaded) return loaded;
  if (!metaHasStorage(normalizedPath)) return null;
  return makeStorageStubDirNode(normalizedPath);
}

// The hidden folders really on disk directly inside one folder: what that
// folder's Hidden utility container holds, the way Untagged holds its untagged
// children (hidden Models in the root's, hidden Sets in their Model's). With no
// folder given, every one in the library.
function getAllStorageDirNodes(scopePath) {
  const paths =
    scopePath === undefined || scopePath === null
      ? getStoredFolderPaths()
      : (storedFolderPathsByParent().get(normalizeDirPathValue(scopePath)) || []);
  return paths
    .map((path) =>
      WS.dirByPath.get(path) ||
      (HIDDEN_FOLDERS_ON_DISK.has(path) ? makeStorageStubDirNode(path) : null),
    )
    .filter((node) => node && dirCanAppearUnderCurrentContentFilters(node));
}


/* A stored folder is left out of every scan, so nothing about it is loaded --
   except one picture, so its card shows what it is. That picture is the
   folder's pinned thumbnail when it has one; otherwise the first image found
   walking it in name order, which for a Model is its first Set's first image
   (a video when that Set holds no image). Blank shows the storage icon. The
   walk reads folder listings only and stops at the first folder holding media,
   and each folder is looked up once per workspace (STORAGE_STUB_THUMBS). */
const STORAGE_STUB_THUMBS = new Map(); // path -> Promise<{ src, kind } | null>
const STORAGE_STUB_THUMB_BLOB_URLS = new Set();

function resetStorageStubThumbs() {
  STORAGE_STUB_THUMB_BLOB_URLS.forEach((url) => {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  });
  STORAGE_STUB_THUMB_BLOB_URLS.clear();
  STORAGE_STUB_THUMBS.clear();
  STORAGE_STUB_NODES.clear();
  STORED_PATHS_BY_PARENT = null;
  HIDDEN_FOLDERS_ON_DISK.clear();
}

/* Hidden used to leave a folder loaded and only filter it out, by its own mark
   (HIDDEN_TAG). Such folders are loaded one last time, so the
   file each card shows can be remembered; then own marks move to STORAGE_TAG,
   the library is marked converted (hiddenFoldersVersion), and the workspace is
   rebuilt without them. Runs after a workspace has loaded, once. */
let LEGACY_HIDDEN_CONVERSION_RUNNING = false;

function scheduleLegacyHiddenFolderConversion() {
  if (LEGACY_HIDDEN_CONVERSION_RUNNING) return;
  if (!WS.meta || WS.meta.hiddenFoldersVersion >= HIDDEN_FOLDERS_VERSION) return;
  setTimeout(() => {
    convertLegacyHiddenFolders().catch(() => {});
  }, 0);
}

async function convertLegacyHiddenFolders() {
  if (LEGACY_HIDDEN_CONVERSION_RUNNING || !WS.meta || !WS.root) return false;
  if (WS.meta.hiddenFoldersVersion >= HIDDEN_FOLDERS_VERSION) return false;
  if (WS.meta.storageMode !== "fs") return false;
  LEGACY_HIDDEN_CONVERSION_RUNNING = true;
  try {
    // A copy of the Tags document as it was, written once, beside it.
    if (!(await backupTagsDocBeforeHiddenMerge())) return false;
    const marked = new Set();
    for (const map of [WS.meta.dirTags, WS.meta.pendingTagsByPath]) {
      if (!map || typeof map.entries !== "function") continue;
      for (const [rawPath, rawTags] of map.entries()) {
        const path = normalizeDirPathValue(rawPath);
        if (!path || isPathInsideInternalTrash(path)) continue;
        if (normalizeTagList(rawTags).includes(HIDDEN_TAG)) marked.add(path);
      }
    }
    const loadedHidden = [];
    for (const path of marked) if (WS.dirByPath.has(path)) loadedHidden.push(path);
    // Pick each card's picture the way it was picked with hidden items
    // revealed: a hidden folder's own folders are hidden along with it.
    withHiddenItemsRevealed(() => {
      for (const path of loadedHidden) rememberStoredFolderThumb(path);
    });
    for (const path of marked) {
      const rest = metaGetTags(path).filter(
        (t) => t !== STORAGE_TAG && t !== HIDDEN_TAG,
      );
      metaSetTagsForPath(path, [STORAGE_TAG].concat(rest));
    }
    WS.meta.hiddenFoldersVersion = HIDDEN_FOLDERS_VERSION;
    metaMarkDirty(META_DOC_IDS.tags);
    await persistDirtyMetadataNow();
    if (marked.size) await rebuildWorkspaceAfterStorageStateChange();
    return true;
  } finally {
    LEGACY_HIDDEN_CONVERSION_RUNNING = false;
  }
}

async function backupTagsDocBeforeHiddenMerge() {
  const sys = WS.meta && WS.meta.fsSysDirHandle;
  if (!sys) return false;
  try {
    const fh = await sys.getFileHandle("tags.before-hidden-merge.log.json", {
      create: true,
    });
    const existing = await fh.getFile();
    if (existing && existing.size > 0) return true;
    const writable = await fh.createWritable();
    await writable.write(JSON.stringify(metaMakeTagsDocObject()));
    await writable.close();
    return true;
  } catch (err) {
    console.error("Could not back up the Tags document before merging Hidden.", err);
    return false;
  }
}

function withHiddenItemsRevealed(fn) {
  const opt = WS.meta && WS.meta.options ? WS.meta.options : null;
  const was = !!(opt && opt.showHiddenFolder);
  const reset = () => {
    invalidateHiddenVisibilityState();
    clearPreviewThumbTargetCache();
  };
  if (opt && !was) {
    opt.showHiddenFolder = true;
    reset();
  }
  try {
    fn();
  } finally {
    if (opt && !was) {
      opt.showHiddenFolder = false;
      reset();
    }
  }
}

// Remembers the file a folder's card shows at the moment it is hidden, so its
// hidden card shows that same file, with the same crop, without loading the
// folder. Called before the folder is dropped from the scan.
function rememberStoredFolderThumb(path) {
  const p = normalizeDirPathValue(path);
  if (!p || !WS.meta || !(WS.meta.storedThumbByPath instanceof Map)) return;
  WS.meta.storedThumbByPath.delete(p);
  const node = WS.dirByPath.get(p);
  if (!node) return;
  let lead = null;
  try {
    lead = getDisplayLeadPreviewForDir(node, "preview-dir");
  } catch {
    lead = null;
  }
  const rec = lead && lead.record;
  const relPath = rec ? normalizeWorkspaceRelPath(rec.relPath || "") : "";
  if (relPath) WS.meta.storedThumbByPath.set(p, relPath);
}

function storageStubMediaType(name) {
  const n = String(name || "");
  if (!n || n[0] === ".") return "";
  if (isImageName(n)) return "image";
  if (isVideoName(n)) return "video";
  return "";
}

function compareStorageStubNames(a, b) {
  return String(a.name).localeCompare(String(b.name), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

async function firstStorageStubMediaEntry(dirHandle, depth, relDir) {
  const files = [];
  const dirs = [];
  for await (const [name, handle] of dirHandle.entries()) {
    if (!name || name[0] === ".") continue;
    if (handle.kind === "file") {
      const type = storageStubMediaType(name);
      if (type) files.push({ name, handle, type, dirPath: relDir });
    } else if (handle.kind === "directory" && depth > 0) {
      dirs.push({ name, handle });
    }
  }
  files.sort(compareStorageStubNames);
  const image = files.find((f) => f.type === "image");
  if (image) return image;
  if (files.length) return files[0];
  dirs.sort(compareStorageStubNames);
  for (let i = 0; i < dirs.length; i++) {
    const found = await firstStorageStubMediaEntry(
      dirs[i].handle,
      depth - 1,
      relDir ? `${relDir}/${dirs[i].name}` : dirs[i].name,
    );
    if (found) return found;
  }
  return null;
}

async function storageStubPinnedMediaEntry(rootHandle, relPath) {
  const parts = normalizeWorkspaceRelPath(relPath).split("/").filter(Boolean);
  const name = parts.pop();
  const type = storageStubMediaType(name);
  if (!type) return null;
  try {
    const dir = await getDirectoryHandleForPath(rootHandle, parts.join("/"));
    const handle = await dir.getFileHandle(name);
    return { name, handle, type, dirPath: parts.join("/") };
  } catch {
    return null;
  }
}

async function resolveStorageStubThumb(path) {
  const rootHandle = WS.meta && WS.meta.fsRootHandle;
  if (!rootHandle || !path) return null;
  const pinned = defaultThumbnailsOnlyEnabled()
    ? ""
    : String(
        (WS.meta.dirThumbPresets && WS.meta.dirThumbPresets.get(path)) ||
          (WS.meta.pendingDirThumbPresets &&
            WS.meta.pendingDirThumbPresets.get(path)) ||
          "",
      );
  if (pinned === FOLDER_THUMB_NONE_SENTINEL) return null;
  let entry = null;
  // The file its card showed when it was Stored, when that was remembered.
  const remembered =
    WS.meta.storedThumbByPath instanceof Map
      ? String(WS.meta.storedThumbByPath.get(path) || "")
      : "";
  if (remembered) entry = await storageStubPinnedMediaEntry(rootHandle, remembered);
  if (!entry && pinned && pinned !== FOLDER_THUMB_ROTATE_SENTINEL)
    entry = await storageStubPinnedMediaEntry(rootHandle, pinned);
  if (!entry) {
    let dir = null;
    try {
      dir = await getDirectoryHandleForPath(rootHandle, path);
    } catch {
      return null;
    }
    // A Model holds Sets, which hold the media: two levels is the whole tree.
    entry = await firstStorageStubMediaEntry(dir, 2, path);
  }
  if (!entry) return null;
  const file = await entry.handle.getFile();
  if (!file) return null;
  // Stands in for the file's record, which a stored folder never has: enough
  // for its thumbnail edits (crop and zoom, a video's frame), which are keyed
  // by the file's path.
  const rec = storageStubThumbRecord(entry);
  if (tauriThumbnailsActive()) {
    // The app makes a small copy of either kind, as it does for every tile.
    const nativePath = getNativePathForFile(file);
    if (!nativePath) return null;
    const frameTime =
      entry.type === "video" ? metaGetVideoThumbnailTimeForRecord(rec) : null;
    const edge = fullResThumbnailsEnabled() ? FULL_QUALITY_THUMB_EDGE : TAURI_THUMB_EDGE;
    const src = await window.__lg.requestThumb(nativePath, edge, frameTime);
    return src ? { src: String(src), kind: "img", rec } : null;
  }
  const src = ensureMediaUrl({ file, type: entry.type });
  if (!src) return null;
  if (src.startsWith("blob:")) STORAGE_STUB_THUMB_BLOB_URLS.add(src);
  return { src, kind: entry.type === "video" ? "video" : "img", rec };
}

function storageStubThumbRecord(entry) {
  const dirPath = normalizeWorkspaceRelPath(entry.dirPath || "");
  const relPath = dirPath ? `${dirPath}/${entry.name}` : entry.name;
  const dot = entry.name.lastIndexOf(".");
  return {
    id: `storage::${relPath}`,
    name: entry.name,
    relPath,
    dirPath,
    ext: dot > 0 ? entry.name.slice(dot + 1).toLowerCase() : "",
    type: entry.type,
  };
}

function storageStubThumb(path) {
  const key = normalizeDirPathValue(path);
  if (!STORAGE_STUB_THUMBS.has(key))
    STORAGE_STUB_THUMBS.set(key, resolveStorageStubThumb(key).catch(() => null));
  return STORAGE_STUB_THUMBS.get(key);
}

// Puts the stored folder's picture in place of the card's icon slot once it
// has been found. The card may have been redrawn by then, which is fine: the
// new card asked for the same cached answer.
function mountStorageStubThumb(card, slot, path, label) {
  if (!mediaThumbnailsEnabled()) return;
  storageStubThumb(path).then((thumb) => {
    // The slot may sit in the card's picture square (card-pictures.js) rather
    // than directly in the card.
    if (!thumb || !slot.isConnected || !card.contains(slot)) return;
    let el = null;
    if (thumb.kind === "video") {
      el = document.createElement("video");
      el.muted = true;
      el.playsInline = true;
      el.preload = "metadata";
      el.src = `${thumb.src}#t=0.1`;
    } else {
      el = document.createElement("img");
      el.decoding = "async";
      el.alt = label;
      el.src = thumb.src;
    }
    el.className = "folderThumb";
    el.draggable = false;
    const mode = String(card.dataset.thumbMode || "cover");
    const contain = mode === "contain" || mode === "contain-no-name";
    el.style.objectFit = contain ? "contain" : "cover";
    if (card.classList.contains("fitInsideCard")) {
      const onSize = () => {
        const w = Number(el.naturalWidth || el.videoWidth) || 0;
        const h = Number(el.naturalHeight || el.videoHeight) || 0;
        if (!(w > 0 && h > 0)) return;
        card.dataset.aspect = String(normalizePreviewAspect(w / h, 1));
        const grid = card.parentElement;
        if (grid && grid.classList.contains("fitInsideJustified"))
          requestAnimationFrame(() => applyFitInsideJustifiedLayout(grid));
      };
      el.addEventListener(thumb.kind === "video" ? "loadedmetadata" : "load", onSize);
    }
    // The file's own crop and zoom, as on any other card.
    if (thumb.rec && applyFileThumbCropStyle(el, thumb.rec))
      attachFileThumbCropAspectReapply(el, thumb.rec);
    slot.replaceWith(el);
  });
}

// Storage portal rows must remain metadata-only. Use the stored workspace-relative
// path directly instead of reconstructing an absolute path from loaded media records.
function storageDisplayPathForPath(path) {
  const normalizedPath = normalizeDirPathValue(path);
  if (!normalizedPath && normalizedPath !== "") return "";
  return String(normalizedPath || "");
}

function dirUiLabel(node) {
  if (isStorageStubDirNode(node)) {
    return (
      storageDisplayPathForPath(String(node?.path || "")) ||
      dirDisplayName(node) ||
      "folder"
    );
  }
  const trashLabel = trashItemDisplayPathForPath(String(node?.path || ""));
  if (trashLabel) return trashLabel;
  return dirDisplayName(node) || "folder";
}
