/* Storage
   Models kept out of the library as uncompressed ZIPs in the Storage folder,
   shown as they were and locked until they are taken out.

   Send to Storage (a Model's select menu) writes the Model folder into
   `__LOCAL_GALLERY_STORAGE__/<Model>.zip` and removes the folder
   (electron/stored-zip.js); Remove from Storage writes it back into the root
   and removes the archive. Only Models go to Storage, never Sets.

   The library walk lists each archive as the folder it holds, so a stored Model
   is in the tree at `__LOCAL_GALLERY_STORAGE__/<Model>` with its Sets and file
   records, and everything the app knows about it (score, Tags, thumbnail pick,
   crops, video frames, counts, size) is filed under that path exactly as the
   Trash does it (updateMetaPathsForRename). Its pictures come out of the
   archive. Nothing reloads: both moves change the tree in memory
   (applyDirectoryMoveInMemory) and redraw, like Move to Trash.

   The Storage node is not one of the root's children: it is in WS.dirByPath,
   with the root as its parent, and reached only through its card in the root
   (a utility container, like the Trash). So the root's counts, All Models,
   random jumps and everything else that walks the library leave stored Models
   out, while the directory index (core/directory-index.js) still counts each
   stored Model for its card.

   A stored Model is locked (storedItemIsLocked): it can't be opened, renamed,
   trashed, scored, tagged, favorited, hidden or have any setting or thumbnail
   changed. Its select menu holds Remove from Storage and nothing else. */

function getStorageFolderRootNode() {
  return (WS.dirByPath && WS.dirByPath.get(STORAGE_FOLDER_DIR_NAME)) || null;
}

// Called once the tree is built: the Storage node leaves the root's children.
function detachStorageFolderFromRoot() {
  const node = getStorageFolderRootNode();
  if (!node || !WS.root) return null;
  node.parent = WS.root;
  if (Array.isArray(WS.root.childrenDirs)) {
    WS.root.childrenDirs = WS.root.childrenDirs.filter((child) => child !== node);
  }
  return node;
}

function ensureStorageFolderRootNode() {
  let node = getStorageFolderRootNode();
  if (node) return node;
  if (!WS.root) return null;
  node = makeDirNode(STORAGE_FOLDER_DIR_NAME, WS.root);
  node.path = STORAGE_FOLDER_DIR_NAME;
  node.loadState = "loaded";
  node.subtreeLoadState = "loaded";
  const rootAbs = String(WS.meta?.fsRootHandle?._path || "");
  if (rootAbs) {
    node.fsHandle = new LgDirHandle(lgJoinPath(rootAbs, STORAGE_FOLDER_DIR_NAME), STORAGE_FOLDER_DIR_NAME);
  }
  WS.dirByPath.set(STORAGE_FOLDER_DIR_NAME, node);
  return node;
}

function storageFolderModelCount() {
  const node = getStorageFolderRootNode();
  return node && Array.isArray(node.childrenDirs) ? node.childrenDirs.length : 0;
}

// The Storage card shows in the root with the other utility containers, once
// something is in it.
function shouldShowRootStorageFolderEntry(dirNode) {
  return !!(
    dirNode &&
    dirNode === WS.root &&
    showUtilityContainersEnabled() &&
    storageFolderModelCount() > 0
  );
}

function buildRootStorageFolderEntry() {
  const node = getStorageFolderRootNode();
  if (!node) return null;
  return { kind: "dir", node, specialRootStorage: true };
}

function isStorageFolderPortalEntry(entry) {
  return !!(entry && entry.kind === "dir" && entry.specialRootStorage && isStorageFolderDirNode(entry.node));
}

function isStorageFolderPortalNode(node) {
  return !!node && node.parent === WS.root && isStorageFolderDirNode(node);
}

// The Trash's portal card or Storage's: a fixed icon, no picture.
function isSystemPortalNode(node) {
  return isTrashRootPortalNode(node) || isStorageFolderPortalNode(node);
}

// "<storage>/<Model>" for anything in a stored Model, else "".
function storedModelPathForPath(path) {
  const normalized = normalizeWorkspaceRelPath(path);
  if (!isPathInsideStoredModel(normalized)) return "";
  const name = normalized.slice(STORAGE_FOLDER_DIR_NAME.length + 1).split("/")[0] || "";
  return name ? `${STORAGE_FOLDER_DIR_NAME}/${name}` : "";
}

function storedItemIsLocked(path) {
  return !!storedModelPathForPath(path);
}

function storedFileRecordIsLocked(rec) {
  return !!rec && storedItemIsLocked(String(rec.dirPath || rec.relPath || ""));
}

// Whatever a selection would act on, if any of it is stored: the refusal
// message, else "".
function storedSelectionRefusal(paths) {
  const list = Array.isArray(paths) ? paths : [];
  if (!list.some((p) => storedItemIsLocked(p))) return "";
  return "That's in Storage. Remove it from Storage first.";
}

function refuseOpeningStoredModel(node) {
  const name = String(node?.name || "") || "That Model";
  showStatusMessage(`${name} is in Storage. Remove it from Storage to open it.`);
}

// A Model can go to Storage: directly in the root, on disk, not the Trash or
// Storage, and without ALT versions (those are folders of their own beside it).
function storageRefusalForModelPath(path) {
  const p = normalizeWorkspaceRelPath(path);
  const node = p ? WS.dirByPath.get(p) : null;
  if (!node || node.parent !== WS.root || p.includes("/")) return "Only Models can go to Storage.";
  if (isPathOutsideLibrary(p)) return "Only Models can go to Storage.";
  if (node.isMissingPlaceholder) return "That Model isn't on disk.";
  if (altSourceDiskPathsForNode(node).length)
    return `${node.name} has ALT versions, which can't go to Storage yet.`;
  return "";
}

function canSendModelPathToStorage(path) {
  return !!WS.meta?.fsRootHandle && !storageRefusalForModelPath(path);
}

// File records under a moved folder point at their new place on disk (or in
// the archive), so pictures and thumbnails are asked for where they are now.
function repointFileRecordsUnder(prefix) {
  const rootAbs = String(WS.meta?.fsRootHandle?._path || "");
  if (!rootAbs) return;
  const under = prefix + "/";
  for (const rec of WS.fileById.values()) {
    if (!rec) continue;
    const rel = String(rec.relPath || "");
    if (!rel.startsWith(under)) continue;
    try {
      revokeRecordObjectURLs(rec);
    } catch {}
    const abs = lgJoinPath(rootAbs, rel);
    rec.file = lgFileFor(abs, rec.name, { size: Number(rec.size) || 0, mtime_ms: Number(rec.lastModified) || 0 });
    rec.nativePath = abs;
    rec.url = null;
    rec.thumbUrl = null;
    rec.videoThumbUrl = null;
  }
  for (const node of WS.dirByPath.values()) {
    const p = String(node?.path || "");
    if (node && (p === prefix || p.startsWith(under))) {
      node.fsHandle = new LgDirHandle(lgJoinPath(rootAbs, p), node.name);
    }
  }
}

function storageMoveTrackDirtyDocs() {
  metaTrackDirtyDocIds([
    META_DOC_IDS.scores,
    META_DOC_IDS.scoreHistory,
    META_DOC_IDS.tags,
    META_DOC_IDS.appearanceAssignments,
  ]);
}

async function sendModelPathsToStorage(paths) {
  // Undo cannot follow a change on disk (features/undo.js).
  if (typeof undoBarrier === "function") undoBarrier();
  const rootAbs = String(WS.meta?.fsRootHandle?._path || "");
  if (!rootAbs) {
    showStatusMessage("Can't use Storage right now: the library isn't open. Refresh the app (Tab menu, last row) and try again.");
    return false;
  }
  const requested = Array.from(new Set((paths || []).map((p) => normalizeWorkspaceRelPath(p)).filter(Boolean)));
  const refusals = requested.map((p) => storageRefusalForModelPath(p)).filter(Boolean);
  const list = requested.filter((p) => !storageRefusalForModelPath(p));
  if (!list.length) {
    showStatusMessage(refusals[0] || "No Models selected.");
    return false;
  }
  await persistDirtyMetadataNow();
  const moved = [];
  const failed = [];
  showBusyOverlay("Sending to Storage...");
  try {
    for (const path of list) {
      const node = WS.dirByPath.get(path);
      if (!node) continue;
      try {
        await lgInvoke("store_model", { root: rootAbs, folder: lgJoinPath(rootAbs, path) });
      } catch (err) {
        failed.push(String(err || ""));
        continue;
      }
      const storageNode = ensureStorageFolderRootNode();
      const newPath = `${STORAGE_FOLDER_DIR_NAME}/${node.name}`;
      applyDirectoryMoveInMemory(node, storageNode, node.name);
      repointFileRecordsUnder(newPath);
      storageMoveTrackDirtyDocs();
      moved.push(path);
    }
  } finally {
    hideBusyOverlay();
  }
  if (moved.length) {
    await persistDirtyMetadataNow();
    refreshCurrentViewAfterCatalogMutation();
  }
  const names = moved.map((p) => p.split("/").pop());
  if (!moved.length) {
    showStatusMessage(failed[0] || "Couldn't send that to Storage.");
    return false;
  }
  showStatusMessage(
    (moved.length === 1 ? `Sent ${names[0]} to Storage.` : `Sent ${moved.length} Models to Storage.`) +
      (failed.length ? ` ${failed.length} couldn't go: ${failed[0]}` : ""),
  );
  return true;
}

async function removeStoredModelPaths(paths) {
  if (typeof undoBarrier === "function") undoBarrier();
  const rootAbs = String(WS.meta?.fsRootHandle?._path || "");
  if (!rootAbs) {
    showStatusMessage("Can't use Storage right now: the library isn't open. Refresh the app (Tab menu, last row) and try again.");
    return false;
  }
  const list = Array.from(new Set((paths || []).map((p) => storedModelPathForPath(p)).filter(Boolean)));
  if (!list.length) {
    showStatusMessage("Nothing selected is in Storage.");
    return false;
  }
  await persistDirtyMetadataNow();
  const moved = [];
  const failed = [];
  showBusyOverlay("Taking out of Storage...");
  try {
    for (const path of list) {
      const node = WS.dirByPath.get(path);
      const name = path.slice(STORAGE_FOLDER_DIR_NAME.length + 1);
      if (WS.dirByPath.has(name)) {
        failed.push(`The library already has a folder called ${name}.`);
        continue;
      }
      try {
        await lgInvoke("unstore_model", { root: rootAbs, name });
      } catch (err) {
        failed.push(String(err || ""));
        continue;
      }
      if (node) {
        applyDirectoryMoveInMemory(node, WS.root, name);
        repointFileRecordsUnder(name);
      } else {
        updateMetaPathsForRename(path, name);
      }
      storageMoveTrackDirtyDocs();
      moved.push(name);
    }
  } finally {
    hideBusyOverlay();
  }
  if (moved.length) {
    await persistDirtyMetadataNow();
    refreshCurrentViewAfterCatalogMutation();
  }
  if (!moved.length) {
    showStatusMessage(failed[0] || "Couldn't take that out of Storage.");
    return false;
  }
  showStatusMessage(
    (moved.length === 1 ? `Took ${moved[0]} out of Storage.` : `Took ${moved.length} Models out of Storage.`) +
      (failed.length ? ` ${failed.length} couldn't: ${failed[0]}` : ""),
  );
  return true;
}

// Leaves Storage when its card stops being shown (its last Model taken out,
// or utility containers hidden).
// Also leaves a Model that has just gone to Storage while you were inside it.
function navigateOutOfStorageFolderIfHidden() {
  const navPath = String(WS.nav.dirNode?.path || "");
  const previewDirPath = String(getPreviewTargetDir()?.path || "");
  if (isPathInsideStoredModel(navPath) || isPathInsideStoredModel(previewDirPath))
    return navigateToTopLevelRootAfterSystemPortalDisappears();
  if (shouldShowRootStorageFolderEntry(WS.root)) return false;
  if (!isPathInsideStorageFolder(navPath) && !isPathInsideStorageFolder(previewDirPath)) return false;
  return navigateToTopLevelRootAfterSystemPortalDisappears();
}
