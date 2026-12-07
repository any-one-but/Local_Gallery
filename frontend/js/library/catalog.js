/* Catalog
   The on-disk catalog for deferred loading of large libraries. */

function showBlockingLoaderOverlay(_label, _detail = "") {
  showBusyOverlay();
}

function updateBlockingLoaderOverlay(_label, _detail = "") {
  // Keep the overlay up, but never rewrite the label with paths/progress —
  // the busy screen is fixed "Loading" only.
  BUSY_OVERLAY_PENDING_HIDE = false;
  if (busyLabel) busyLabel.textContent = "Loading";
  if (busyDetail) busyDetail.textContent = "";
  if (busyOverlay && !busyOverlay.classList.contains("active")) {
    busyOverlay.classList.add("active");
    busyOverlay.setAttribute("aria-busy", "true");
  }
}

function hideBlockingLoaderOverlay() {
  hideBusyOverlay();
}

async function waitForBusyOverlayPaint() {
  if (!busyOverlay || !busyOverlay.classList.contains("active")) return;
  if (typeof waitForNextPaint === "function") await waitForNextPaint();
}

function formatBusyProgressDetail(_countText = "", _path = "") {
  return "";
}

function updateBusyProgress(_label, _countText = "", _path = "", force = false, state = null) {
  const tracker = state && typeof state === "object" ? state : null;
  if (tracker) {
    const now = Date.now();
    if (!force && now - Number(tracker.lastUpdate || 0) < 80) return;
    tracker.lastUpdate = now;
  }
  updateBlockingLoaderOverlay();
}

function catalogAspectEntryMatchesDescriptor(entry, desc) {
  if (!entry || !desc) return false;
  const entryPath = normalizeWorkspaceRelPath(entry.relPath);
  const descPath = normalizeWorkspaceRelPath(desc.relPath);
  if (!entryPath || entryPath !== descPath) return false;
  const entrySize = Number(entry.size);
  const descSize = Number(desc.size);
  if (Number.isFinite(entrySize) && Number.isFinite(descSize) && entrySize !== descSize)
    return false;
  const entryModified = Number(entry.lastModified);
  const descModified = Number(desc.lastModified);
  if (
    Number.isFinite(entryModified) &&
    Number.isFinite(descModified) &&
    Math.abs(entryModified - descModified) > ASPECT_RATIO_LOG_MTIME_TOLERANCE_MS
  ) {
    return false;
  }
  const entryType = String(entry.type || "");
  if (entryType && desc.type && entryType !== desc.type) return false;
  return Number(entry.aspectRatio) > 0;
}

function catalogApplyAspectEntryToDescriptor(desc, entry) {
  if (!desc || !catalogAspectEntryMatchesDescriptor(entry, desc)) return desc;
  const aspect = normalizePreviewAspect(Number(entry.aspectRatio), 4 / 3);
  desc.aspectRatio = aspect;
  desc.aspectRatioBucket = String(entry.bucket || aspectRatioBucketForValue(aspect) || "");
  return desc;
}

function fileDescriptorFromFile(file, relPath, aspectEntriesByPath = null) {
  const normalizedRelPath = normalizeWorkspaceRelPath(relPath);
  if (!file || !normalizedRelPath) return null;
  const filename = normalizedRelPath.split("/").filter(Boolean).pop() || file.name;
  const isImg = isImageName(filename);
  const isVid = isVideoName(filename);
  if (!isImg && !isVid && !isMarkdownName(filename)) return null;
  const extDot = filename.lastIndexOf(".");
  const ext = extDot >= 0 ? filename.slice(extDot).toLowerCase() : "";
  const desc = {
    id: fileKey(file, normalizedRelPath),
    relPath: normalizedRelPath,
    name: filename,
    dirPath: normalizedRelPath.split("/").slice(0, -1).join("/"),
    ext,
    type: fileTypeForName(filename),
    size: Number(file.size) || 0,
    lastModified: Number(file.lastModified) || 0,
    aspectRatio: null,
    aspectRatioBucket: "",
  };
  const aspectEntry = aspectEntriesByPath && aspectEntriesByPath.get(normalizedRelPath);
  return catalogApplyAspectEntryToDescriptor(desc, aspectEntry);
}

function normalizeCatalogFileDescriptor(raw) {
  if (!raw || typeof raw !== "object") return null;
  const relPath = normalizeWorkspaceRelPath(raw.relPath);
  const name = String(raw.name || relPath.split("/").pop() || "");
  const type = String(raw.type || "");
  if (!relPath || !name || (type !== "image" && type !== "video" && type !== "markdown")) return null;
  const id = String(raw.id || `${name}::${Number(raw.lastModified) || 0}::${Number(raw.size) || 0}::${relPath}`);
  if (!id) return null;
  return {
    id,
    relPath,
    name,
    dirPath: normalizeDirPathValue(raw.dirPath || relPath.split("/").slice(0, -1).join("/")),
    ext: String(raw.ext || ""),
    type,
    size: Math.max(0, Number(raw.size) || 0),
    lastModified: Math.max(0, Number(raw.lastModified) || 0),
    aspectRatio: Number(raw.aspectRatio) > 0 ? Number(raw.aspectRatio) : null,
    aspectRatioBucket: String(raw.aspectRatioBucket || ""),
  };
}

function createFileRecordFromDescriptor(desc, file = null) {
  const d = normalizeCatalogFileDescriptor(desc);
  if (!d) return null;
  return {
    id: d.id,
    file: file || null,
    name: d.name,
    relPath: d.relPath,
    dirPath: d.dirPath,
    ext: d.ext,
    type: d.type,
    size: d.size,
    lastModified: d.lastModified,
    url: null,
    thumbUrl: null,
    videoThumbUrl: null,
    indices: null,
    thumbMode: null,
    videoThumbMode: null,
    nativePath: "",
    aspectRatio: d.aspectRatio,
    aspectRatioBucket: d.aspectRatioBucket || "",
    catalogBacked: true,
  };
}

function registerCatalogFileDescriptor(desc, location = null) {
  const d = normalizeCatalogFileDescriptor(desc);
  if (!d || !WS.catalog) return null;
  WS.catalog.fileDescriptorsById.set(d.id, d);
  WS.catalog.fileDescriptorsByRelPath.set(d.relPath, d);
  const loc =
    location && typeof location === "object"
      ? Object.assign({}, location, {
          id: d.id,
          relPath: d.relPath,
          dirPath: d.dirPath,
        })
      : { id: d.id, relPath: d.relPath, dirPath: d.dirPath };
  WS.catalog.fileLocationsById.set(d.id, loc);
  WS.catalog.fileLocationsByRelPath.set(d.relPath, loc);
  return d;
}

function getFileDescriptorByRelPath(relPath) {
  const key = normalizeWorkspaceRelPath(relPath);
  return key && WS.catalog
    ? WS.catalog.fileDescriptorsByRelPath.get(key) || null
    : null;
}

function ensureFileRecordFromDescriptor(desc, file = null) {
  const d = registerCatalogFileDescriptor(desc);
  if (!d) return null;
  let rec = WS.fileById.get(d.id) || null;
  if (!rec) {
    rec = createFileRecordFromDescriptor(d, file);
    if (!rec) return null;
    WS.fileById.set(rec.id, rec);
  } else if (file && !rec.file) {
    rec.file = file;
    rec.size = Number(file.size) || rec.size;
    rec.lastModified = Number(file.lastModified) || rec.lastModified;
  }
  return rec;
}

function getCatalogFolderSummary(path) {
  const p = normalizeDirPathValue(path);
  if (!WS.catalog || !WS.catalog.folderSummaries) return null;
  return WS.catalog.folderSummaries.get(p) || null;
}

function getCatalogSummaryForNode(node) {
  if (!node) return null;
  return node.summary || getCatalogFolderSummary(node.path || "");
}

function applyCatalogSummaryToDirNode(node, summary) {
  if (!node || !summary) return node;
  node.summary = summary;
  node.catalogPathKey = String(summary.path || "");
  node.directFileCount = Math.max(0, Number(summary.directFileCount) || 0);
  node.directFolderCount = Math.max(0, Number(summary.directFolderCount) || 0);
  node.recursiveFileCount = Math.max(0, Number(summary.recursiveFileCount) || 0);
  node.recursiveFolderCount = Math.max(0, Number(summary.recursiveFolderCount) || 0);
  node.recursiveItemCount = Math.max(0, Number(summary.recursiveItemCount) || 0);
  node.recursiveImageCount = catalogSummaryMediaBucketCountForTagFilter(
    summary,
    "images",
  );
  node.recursiveVideoCount = catalogSummaryMediaBucketCountForTagFilter(
    summary,
    "videos",
  );
  node.recursiveTextCount = catalogSummaryMediaBucketCountForTagFilter(
    summary,
    "text",
  );
  node.recursiveSizeBytes = Math.max(0, Number(summary.recursiveSizeBytes) || 0);
  if (!node.loadState) node.loadState = "summary";
  if (summary.leadFile) registerCatalogFileDescriptor(summary.leadFile, {
    shardName: summary.shardName,
    dirPath: normalizeDirPathValue(summary.leadFile.dirPath),
  });
  if (summary.directLeadFile) registerCatalogFileDescriptor(summary.directLeadFile, {
    shardName: summary.shardName,
    dirPath: normalizeDirPathValue(summary.directLeadFile.dirPath),
  });
  return node;
}

function ensureCatalogDirNode(path) {
  const normalized = normalizeDirPathValue(path);
  if (!normalized) return WS.root;
  const existing = WS.dirByPath.get(normalized);
  if (existing) return existing;
  const parts = normalized.split("/").filter(Boolean);
  let parent = WS.root;
  let accum = "";
  for (let i = 0; i < parts.length; i++) {
    accum = accum ? `${accum}/${parts[i]}` : parts[i];
    let node = WS.dirByPath.get(accum);
    if (!node) {
      node = makeDirNode(parts[i], parent || null);
      node.path = accum;
      node.loadState = "summary";
      applyCatalogSummaryToDirNode(node, getCatalogFolderSummary(accum));
      WS.dirByPath.set(accum, node);
      if (parent && Array.isArray(parent.childrenDirs) && !parent.childrenDirs.includes(node)) {
        parent.childrenDirs.push(node);
      }
    }
    parent = node;
  }
  return parent;
}

function ensureDirectoryChildNodesFromCatalog(dirNode) {
  if (!dirNode) return [];
  const summary = getCatalogSummaryForNode(dirNode);
  const childPaths = Array.isArray(summary?.childDirPaths)
    ? summary.childDirPaths
    : [];
  if (!childPaths.length) return Array.isArray(dirNode.childrenDirs) ? dirNode.childrenDirs : [];
  const seen = new Set((dirNode.childrenDirs || []).map((child) => String(child?.path || "")));
  for (let i = 0; i < childPaths.length; i++) {
    const childPath = normalizeDirPathValue(childPaths[i]);
    if (!childPath || seen.has(childPath)) continue;
    const child = ensureCatalogDirNode(childPath);
    if (child && !dirNode.childrenDirs.includes(child)) dirNode.childrenDirs.push(child);
    seen.add(childPath);
  }
  foldAltFoldersInNode(dirNode);
  applySavedFolderAlts(dirNode);
  // Folders arriving late out of the catalog take back whatever the logs
  // remembered for their paths, the same way a restored folder does. Cheap
  // when there is nothing waiting, which is the usual case.
  metaPromotePendingFolderMetadata();
  return dirNode.childrenDirs;
}

async function ensureFileObjectForRecord(rec) {
  if (!rec || rec.file) return rec && rec.file ? rec.file : null;
  if (!WS.meta || !WS.meta.fsRootHandle) return null;
  const relPath = normalizeWorkspaceRelPath(rec.relPath || "");
  if (!relPath) return null;
  const cacheKey = String(rec.id || relPath);
  if (cacheKey && PREVIEW_FILE_OBJECT_PROMISES.has(cacheKey)) {
    return PREVIEW_FILE_OBJECT_PROMISES.get(cacheKey);
  }
  const parts = relPath.split("/").filter(Boolean);
  const fileName = parts.pop();
  if (!fileName) return null;
  const dirPath = parts.join("/");
  const loadPromise = (async () => {
    try {
      const dirHandle = await getDirectoryHandleForPath(WS.meta.fsRootHandle, dirPath);
      const fileHandle = await dirHandle.getFileHandle(fileName);
      const file = await fileHandle.getFile();
      rec.file = file;
      rec.size = Number(file.size) || rec.size;
      rec.lastModified = Number(file.lastModified) || rec.lastModified;
      rec.nativePath = getNativePathForFile(file) || rec.nativePath || "";
      return file;
    } catch {
      return null;
    } finally {
      if (cacheKey) PREVIEW_FILE_OBJECT_PROMISES.delete(cacheKey);
    }
  })();
  if (cacheKey) PREVIEW_FILE_OBJECT_PROMISES.set(cacheKey, loadPromise);
  return loadPromise;
}

function shouldWarmPreviewFileObjects() {
  return !!(getElectronApi() && WS.meta && WS.meta.fsRootHandle);
}

function schedulePreviewFileObjectsWarm(dirNode = null, delayMs = 40) {
  if (!shouldWarmPreviewFileObjects()) return;
  const node = dirNode || WS.nav.dirNode || null;
  if (!node || !Array.isArray(node.childrenFiles) || !node.childrenFiles.length)
    return;
  PREVIEW_FILE_OBJECT_WARM_TOKEN++;
  const token = PREVIEW_FILE_OBJECT_WARM_TOKEN;
  if (PREVIEW_FILE_OBJECT_WARM_TIMER) {
    try { clearTimeout(PREVIEW_FILE_OBJECT_WARM_TIMER); } catch {}
    PREVIEW_FILE_OBJECT_WARM_TIMER = 0;
  }
  PREVIEW_FILE_OBJECT_WARM_TIMER = setTimeout(() => {
    PREVIEW_FILE_OBJECT_WARM_TIMER = 0;
    warmPreviewFileObjectsForDir(node, token).catch(() => {});
  }, Math.max(0, Number(delayMs) || 0));
}

async function warmPreviewFileObjectsForDir(dirNode, token) {
  if (!shouldWarmPreviewFileObjects()) return;
  if (token !== PREVIEW_FILE_OBJECT_WARM_TOKEN) return;
  let ids = [];
  if (WS.nav.dirNode === dirNode && Array.isArray(WS.nav.entries)) {
    const selected = Math.max(0, Number(WS.nav.selectedIndex) || 0);
    const start = Math.max(0, selected - 24);
    const end = Math.min(WS.nav.entries.length, selected + 49);
    for (let i = start; i < end; i++) {
      const entry = WS.nav.entries[i];
      if (entry && entry.kind === "file" && entry.id) ids.push(String(entry.id));
    }
  }
  if (!ids.length && Array.isArray(dirNode?.childrenFiles)) {
    ids = dirNode.childrenFiles.slice(0, 96);
  }
  if (!ids.length) return;
  await runWithConcurrency(ids, 6, async (id) => {
    if (token !== PREVIEW_FILE_OBJECT_WARM_TOKEN) return;
    const rec = WS.fileById.get(String(id || ""));
    if (!rec || rec.file) return;
    await ensureFileObjectForRecord(rec);
  });
  if (token !== PREVIEW_FILE_OBJECT_WARM_TOKEN || !WS.preview) return;
  const previewDirPath = String(WS.preview.dirNode?.path || "");
  const warmedDirPath = String(dirNode?.path || "");
  const previewUsesWarmedDir =
    WS.preview.dirNode === dirNode ||
    (!!previewDirPath && previewDirPath === warmedDirPath) ||
    (WS.preview.dirNode === WS.root && dirNode === WS.root);
  if (
    WS.preview.kind === "file" &&
    WS.preview.fileId &&
    previewUsesWarmedDir
  ) {
    renderPreviewPane(false, true);
  } else if (WS.preview.kind === "dir" && previewUsesWarmedDir) {
    renderPreviewPane(false, true);
  }
}

const SELECTED_DIR_PREVIEW_REFRESH = {
  token: 0,
  raf: 0,
  timer: 0,
  materializeTimer: 0,
};

function selectedDirectoryPreviewStillCurrent(dirNode) {
  if (!dirNode || !WS || !WS.preview || WS.preview.kind !== "dir") return false;
  const current = WS.preview.dirNode || null;
  if (current === dirNode) return true;
  const currentPath = String(current?.path || "");
  const targetPath = String(dirNode.path || "");
  if (current === WS.root && dirNode === WS.root) return true;
  return !!currentPath && !!targetPath && currentPath === targetPath;
}

function collectSelectedDirectoryPreviewFileIds(dirNode, limit = 160) {
  const node = canonicalDirNodeForActiveState(dirNode) || dirNode;
  if (!node || !WS || !WS.fileById) return [];
  let ids = [];
  try {
    const entries = getPreviewFolderAndFileEntries(node, {
      includeFiles: true,
      useCurrentViewEntries: false,
    });
    ids = Array.isArray(entries.fileIds) ? entries.fileIds.slice() : [];
  } catch {
    ids = [];
  }
  if (!ids.length && Array.isArray(node.childrenFiles)) {
    ids = node.childrenFiles.slice();
  }
  const out = [];
  const seen = new Set();
  const max = Math.max(1, Number(limit) || 160);
  for (let i = 0; i < ids.length && out.length < max; i++) {
    const id = String(ids[i] || "");
    if (!id || seen.has(id)) continue;
    const rec = WS.fileById.get(id);
    if (!rec || (rec.type !== "image" && rec.type !== "video")) continue;
    if (!passesFilter(rec)) continue;
    if (!recordPassesContextualTagMediaFilterForDir(rec, node)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function selectedDirectoryPreviewHasMissingMedia(dirNode) {
  const ids = collectSelectedDirectoryPreviewFileIds(dirNode, 96);
  for (let i = 0; i < ids.length; i++) {
    const rec = WS.fileById.get(String(ids[i] || ""));
    if (!rec) continue;
    if (!rec.url && !rec.file && WS.meta && WS.meta.fsRootHandle) return true;
    if (rec.type === "image" && !ensureMediaUrl(rec) && WS.meta && WS.meta.fsRootHandle) return true;
    if (rec.type === "video" && mediaThumbnailsEnabled() && !ensureMediaUrl(rec) && WS.meta && WS.meta.fsRootHandle) return true;
  }
  return false;
}

async function materializeSelectedDirectoryPreviewMedia(dirNode, token) {
  const node = canonicalDirNodeForActiveState(dirNode) || dirNode;
  if (!node || !WS || !WS.meta || !WS.meta.fsRootHandle) return false;
  if (!selectedDirectoryPreviewStillCurrent(node)) return false;
  const ids = collectSelectedDirectoryPreviewFileIds(node, 160);
  if (!ids.length) return false;
  let touched = 0;
  await runWithConcurrency(ids, 6, async (id) => {
    if (token !== SELECTED_DIR_PREVIEW_REFRESH.token) return;
    const rec = WS.fileById.get(String(id || ""));
    if (!rec || (rec.type !== "image" && rec.type !== "video")) return;
    if (!rec.file && !rec.url) await ensureFileObjectForRecord(rec);
    if (rec.file || rec.url) {
      ensureMediaUrl(rec);
      touched++;
    }
  });
  return touched > 0;
}

function rerenderSelectedDirectoryPreviewIfCurrent(dirNode, keepScroll = true) {
  const node = canonicalDirNodeForActiveState(dirNode) || dirNode;
  if (!selectedDirectoryPreviewStillCurrent(node)) return false;
  renderPreviewPane(false, !!keepScroll);
  kickVideoThumbsForPreview();
  kickImageThumbsForPreview();
  scheduleThumbnailDemandRefresh();
  return true;
}

function scheduleSelectedDirectoryPreviewRefresh(dirNode, opts = null) {
  const node = canonicalDirNodeForActiveState(dirNode) || dirNode;
  if (!node) return;
  const options = opts && typeof opts === "object" ? opts : {};
  SELECTED_DIR_PREVIEW_REFRESH.token++;
  const token = SELECTED_DIR_PREVIEW_REFRESH.token;
  const keepScroll = options.keepScroll !== false;

  if (SELECTED_DIR_PREVIEW_REFRESH.raf) {
    try { cancelAnimationFrame(SELECTED_DIR_PREVIEW_REFRESH.raf); } catch {}
    SELECTED_DIR_PREVIEW_REFRESH.raf = 0;
  }
  if (SELECTED_DIR_PREVIEW_REFRESH.timer) {
    try { clearTimeout(SELECTED_DIR_PREVIEW_REFRESH.timer); } catch {}
    SELECTED_DIR_PREVIEW_REFRESH.timer = 0;
  }
  if (SELECTED_DIR_PREVIEW_REFRESH.materializeTimer) {
    try { clearTimeout(SELECTED_DIR_PREVIEW_REFRESH.materializeTimer); } catch {}
    SELECTED_DIR_PREVIEW_REFRESH.materializeTimer = 0;
  }

  const guardedRender = () => {
    if (token !== SELECTED_DIR_PREVIEW_REFRESH.token) return false;
    const rendered = rerenderSelectedDirectoryPreviewIfCurrent(node, keepScroll);
    if (rendered) {
      // The rAF and the fallback timer both target this same render; once one
      // succeeds, cancel the other so a single selection move doesn't rebuild
      // the preview grid twice.
      if (SELECTED_DIR_PREVIEW_REFRESH.raf) {
        try { cancelAnimationFrame(SELECTED_DIR_PREVIEW_REFRESH.raf); } catch {}
        SELECTED_DIR_PREVIEW_REFRESH.raf = 0;
      }
      if (SELECTED_DIR_PREVIEW_REFRESH.timer) {
        try { clearTimeout(SELECTED_DIR_PREVIEW_REFRESH.timer); } catch {}
        SELECTED_DIR_PREVIEW_REFRESH.timer = 0;
      }
    }
    return rendered;
  };

  SELECTED_DIR_PREVIEW_REFRESH.raf = requestAnimationFrame(() => {
    SELECTED_DIR_PREVIEW_REFRESH.raf = 0;
    guardedRender();
  });

  // Fallback only if the rAF paint was skipped (e.g. tab hidden). Keep short.
  SELECTED_DIR_PREVIEW_REFRESH.timer = setTimeout(() => {
    SELECTED_DIR_PREVIEW_REFRESH.timer = 0;
    guardedRender();
  }, Math.max(16, Number(options.delayMs) || 32));

  // Materialize missing media without a forced re-render cascade. The old path
  // re-rendered at +15ms and again at +120ms after every selection change.
  SELECTED_DIR_PREVIEW_REFRESH.materializeTimer = setTimeout(() => {
    SELECTED_DIR_PREVIEW_REFRESH.materializeTimer = 0;
    Promise.resolve()
      .then(async () => {
        if (token !== SELECTED_DIR_PREVIEW_REFRESH.token) return false;
        if (!selectedDirectoryPreviewStillCurrent(node)) return false;
        if (node.loadState !== "loaded") {
          try {
            await ensureDirectoryHydratedForOpen(node, {
              label: "Loading preview...",
              showOverlay: false,
            });
          } catch {}
        }
        if (token !== SELECTED_DIR_PREVIEW_REFRESH.token) return false;
        if (!selectedDirectoryPreviewStillCurrent(node)) return false;
        if (selectedDirectoryPreviewHasMissingMedia(node)) {
          return await materializeSelectedDirectoryPreviewMedia(node, token);
        }
        return false;
      })
      .then((changed) => {
        if (!changed) return;
        if (token !== SELECTED_DIR_PREVIEW_REFRESH.token) return;
        if (!selectedDirectoryPreviewStillCurrent(node)) return;
        guardedRender();
      })
      .catch(() => {});
  }, 40);
}

async function ensureDirectoryLoaded(dirNode, opts = null) {
  if (dirNode) {
    dirNode.loadState = "loaded";
    dirNode.loadPromise = null;
  }
  return true;
}

async function ensureDirectoryHydratedForOpen(node, opts = null) {
  if (!node) return true;
  // Already materialized — open path must stay instant (no busy flash).
  if (node.loadState === "loaded") return true;
  // Hydration is currently a lightweight mark-loaded path; never raise the
  // full-screen busy overlay for it (that made every first open feel slow).
  await ensureDirectoryLoaded(node, opts);
  await ensureRootChildWorkspaceThumbnailsLoaded(node, {
    label: "Loading folder media...",
    showOverlay: false,
    hideOverlay: false,
  });
  return true;
}

async function ensureInternalTrashDirectoryForRootHandle(rootHandle) {
  if (!rootHandle) return false;
  try {
    await rootHandle.getDirectoryHandle(INTERNAL_TRASH_DIR_NAME, {
      create: true,
    });
    return true;
  } catch {
    try {
      await rootHandle.getDirectoryHandle(INTERNAL_TRASH_DIR_NAME);
      return true;
    } catch {
      return false;
    }
  }
}
