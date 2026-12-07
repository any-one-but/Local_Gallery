/* Hidden checks and single-file rename */

function isDirHidden(dirNode) {
  if (!dirNode) return false;
  return metaHasHidden(dirNode.path || "");
}

// A hidden folder that is checked out (library/storage.js) is still hidden
// itself, but no longer hides what is inside it. Only a real check-out does
// that: with HIDDEN_FOLDERS_ARE_LOADED every hidden folder counts as checked
// out for opening, yet still hides what is inside it.
function isDirOrAncestorHidden(dirNode) {
  const visitedPaths = new Set();
  const selfPath = normalizeDirPathValue(dirNode && dirNode.path);
  const hides = (path) =>
    metaHasHidden(path) &&
    (path === selfPath ||
      !CHECKED_OUT_HIDDEN_FOLDERS.has(normalizeDirPathValue(path)));
  let cur = dirNode;
  while (cur) {
    const path = normalizeDirPathValue(cur.path || "");
    if (path) visitedPaths.add(path);
    if (hides(path)) return true;
    cur = cur.parent;
  }
  const parts = selfPath.split("/").filter(Boolean);
  for (let i = parts.length - 1; i > 0; i--) {
    const ancestorPath = parts.slice(0, i).join("/");
    if (!visitedPaths.has(ancestorPath) && hides(ancestorPath))
      return true;
  }
  return false;
}

async function renameSingleFile(rec, nextName) {
  if (!rec) return false;
  if (!WS.meta.fsRootHandle) {
    showStatusMessage("Can't rename right now: the library isn't open. Refresh the app (Tab menu, last row) and try again.");
    return false;
  }

  const clean = String(nextName || "").trim();
  if (!isValidFileName(clean)) {
    showStatusMessage("That name can't be used for a file. Try one without a slash or colon.");
    return false;
  }
  if (clean === String(rec.name || "")) return true;

  const dirPath = String(rec.dirPath || "");
  let dirHandle = null;
  try {
    dirHandle = await getDirectoryHandleForPath(WS.meta.fsRootHandle, dirPath);
  } catch {}
  if (!dirHandle) {
    showStatusMessage("Couldn't rename it. Check that no other app is using it.");
    return false;
  }
  let existing = false;
  try {
    await dirHandle.getFileHandle(clean);
    existing = true;
  } catch {}
  if (existing) {
    showStatusMessage("A file with that name already exists.");
    return false;
  }

  showBusyOverlay("Renaming file...");
  try {
    const fileHandle = await dirHandle.getFileHandle(String(rec.name || ""));
    const ok = await renameFileOnDisk(
      dirHandle,
      fileHandle,
      String(rec.name || ""),
      clean,
    );
    if (!ok) {
      showStatusMessage("Couldn't rename it. Check that no other app is using it.");
      return false;
    }

    const dirNode = WS.dirByPath.get(dirPath) || null;
    if (dirNode) {
      const renameMap = new Map([[String(rec.name || ""), clean]]);
      await updateFileRecordsForFileRenames(dirNode, renameMap, dirHandle);
    }

    metaComputeFingerprints();
    metaTrackDirtyDocIds([
      META_DOC_IDS.scores,
      META_DOC_IDS.tags,
          META_DOC_IDS.appearanceAssignments,
    ]);
    try {
      if (WS.meta.storageMode === "fs") await metaSaveFsNow();
    } catch {}
    refreshCurrentViewAfterCatalogMutation();

    showStatusMessage("Rename complete.");
    return true;
  } catch {
    showStatusMessage("Couldn't rename it. Check that no other app is using it.");
    return false;
  } finally {
    hideBusyOverlay();
  }
}

