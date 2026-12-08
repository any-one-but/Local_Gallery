/* Folder operations
   Scrub, set merges, moving to the Trash, putting back and deleting. */

async function entryExistsInDir(dirHandle, name) {
  if (!dirHandle || !name) return false;
  try {
    await dirHandle.getFileHandle(name);
    return true;
  } catch {}
  try {
    await dirHandle.getDirectoryHandle(name);
    return true;
  } catch {}
  return false;
}

async function uniqueDirNameInParent(parentHandle, name) {
  let candidate = String(name || "") || "Merged Items";
  let n = 2;
  while (await entryExistsInDir(parentHandle, candidate)) {
    candidate = `${name} (${n})`;
    n += 1;
  }
  return candidate;
}

function collapseNestedFolderPaths(paths) {
  const unique = Array.from(
    new Set((paths || []).map((p) => normalizeWorkspaceRelPath(p)).filter(Boolean)),
  );
  unique.sort((a, b) => {
    const depthA = a.split("/").filter(Boolean).length;
    const depthB = b.split("/").filter(Boolean).length;
    if (depthA !== depthB) return depthA - depthB;
    return a.localeCompare(b, undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });
  const out = [];
  for (let i = 0; i < unique.length; i++) {
    const path = unique[i];
    if (out.some((parent) => path === parent || path.startsWith(parent + "/")))
      continue;
    out.push(path);
  }
  return out;
}

async function moveDirectoryOnDiskToParent(oldPath, destParentPath, newName) {
  const rootHandle = WS.meta.fsRootHandle;
  if (!rootHandle) throw new Error("No writable folder loaded.");
  const parts = String(oldPath || "")
    .split("/")
    .filter(Boolean);
  const oldName = parts.pop() || "";
  const srcParentPath = parts.join("/");
  if (!oldName) throw new Error("Folder path is unavailable.");
  const srcParentHandle = await getDirectoryHandleForPath(rootHandle, srcParentPath);
  const destParentHandle = await getDirectoryHandleForPath(
    rootHandle,
    destParentPath,
  );
  let existing = null;
  try {
    existing = await destParentHandle.getDirectoryHandle(newName);
  } catch {}
  if (existing) throw new Error("Target folder exists.");
  const srcHandle = await srcParentHandle.getDirectoryHandle(oldName);
  if (typeof srcHandle.move === "function") {
    try {
      await srcHandle.move(destParentHandle, newName);
      invalidateDirHandleCache(srcParentPath);
      invalidateDirHandleCache(destParentPath);
      return;
    } catch {}
  }
  const dstHandle = await destParentHandle.getDirectoryHandle(newName, {
    create: true,
  });
  await copyDirectoryHandle(srcHandle, dstHandle);
  await srcParentHandle.removeEntry(oldName, { recursive: true });
  invalidateDirHandleCache(srcParentPath);
  invalidateDirHandleCache(destParentPath);
}

async function persistDirtyMetadataNow() {
  if (WS.meta.storageMode === "fs") await metaSaveFsNow();
}

async function moveFolderPathsToTrash(paths) {
  // Undo cannot follow a change on disk (features/undo.js).
  if (typeof undoBarrier === "function") undoBarrier();
  if (!WS.meta.fsRootHandle) {
    showStatusMessage("Can't move to the Trash right now: the library isn't open. Refresh the app (Tab menu, last row) and try again.");
    return false;
  }
  const requested = collapseNestedFolderPaths(paths);
  if (requested.some((path) => storedItemIsLocked(path))) {
    showStatusMessage("That's in Storage. Remove it from Storage first.");
    return false;
  }
  if (requested.some((path) => hiddenFolderIsRestricted(path))) {
    showStatusMessage(
      "Unhide hidden items before moving them to Trash.",
    );
    return false;
  }
  const list = requested.filter(
    (path) => isFolderPathMovableToTrash(path),
  );
  if (!list.length) {
    showStatusMessage("No folders available to move to Trash.");
    return false;
  }
  const rootHandle = WS.meta.fsRootHandle;
  let trashHandle = null;
  try {
    trashHandle = await rootHandle.getDirectoryHandle(INTERNAL_TRASH_DIR_NAME, {
      create: true,
    });
  } catch {}
  if (!trashHandle) {
    showStatusMessage("Couldn't reach the Trash folder. Refresh the app (Tab menu, last row) and try again.");
    return false;
  }
  const failed = [];
  const moved = [];
  showBusyOverlay("Moving folders to Trash...");
  try {
    for (let i = 0; i < list.length; i++) {
      const path = list[i];
      const parts = path.split("/").filter(Boolean);
      const folderName = parts.pop() || "";
      const parentPath = parts.join("/");
      if (!folderName || isInternalTrashDirName(folderName)) {
        failed.push(path);
        continue;
      }
      let parentHandle = null;
      let entryHandle = null;
      try {
        parentHandle = await getDirectoryHandleForPath(rootHandle, parentPath);
        entryHandle = await parentHandle.getDirectoryHandle(folderName);
      } catch {}
      if (!parentHandle || !entryHandle) {
        failed.push(path);
        continue;
      }
      try {
        const dirNode = WS.dirByPath.get(path) || null;
        const altDisk = altSourceDiskPathsForNode(dirNode);
        for (let a = 0; a < altDisk.length; a++) {
          try {
            const altMovedName = await uniqueDirNameInParent(
              trashHandle,
              altDisk[a].name,
            );
            await moveDirectoryOnDiskToParent(
              altDisk[a].path,
              INTERNAL_TRASH_DIR_NAME,
              altMovedName,
            );
            const altSource =
              dirNode && dirNode.altVariants
                ? dirNode.altVariants[altDisk[a].label]
                : null;
            if (altSource) {
              altSource.sourcePath = `${INTERNAL_TRASH_DIR_NAME}/${altMovedName}`;
              altSource.name = altMovedName;
            }
          } catch {}
        }
        const movedName = await uniqueDirNameInParent(trashHandle, folderName);
        const trashPath = `${INTERNAL_TRASH_DIR_NAME}/${movedName}`;
        await moveDirectoryOnDiskToParent(path, INTERNAL_TRASH_DIR_NAME, movedName);
        const trashRootNode =
          getInternalTrashRootNode() || ensureDirPath(INTERNAL_TRASH_DIR_NAME);
        if (dirNode && trashRootNode) {
          applyDirectoryMoveInMemory(dirNode, trashRootNode, movedName);
        } else {
          updateMetaPathsForRename(path, trashPath);
          updateViewStatePathsForRename(path, trashPath);
          updateFileRecordsForRename(path, trashPath);
        }
        metaTrackDirtyDocIds([
          META_DOC_IDS.scores,
          META_DOC_IDS.scoreHistory,
          META_DOC_IDS.tags,
                  META_DOC_IDS.appearanceAssignments,
          META_DOC_IDS.trash,
        ]);
        metaSetTrashRestoreInfo(trashPath, path);
        moved.push(path);
      } catch {
        failed.push(path);
      }
    }
  } finally {
    hideBusyOverlay();
  }
  if (!moved.length && failed.length) {
    showStatusMessage("Couldn't move it to the Trash. Check that no other app is using it.");
    return false;
  }
  await persistDirtyMetadataNow();
  refreshCurrentViewAfterCatalogMutation();
  if (failed.length) {
    showStatusMessage(
      `Moved ${moved.length} folder${moved.length === 1 ? "" : "s"} to Trash. ${failed.length} failed.`,
    );
  } else {
    showStatusMessage(
      `Moved ${moved.length} folder${moved.length === 1 ? "" : "s"} to Trash.`,
    );
  }
  return moved.length > 0;
}

async function putBackTrashFolderPaths(paths) {
  // Undo cannot follow a change on disk (features/undo.js).
  if (typeof undoBarrier === "function") undoBarrier();
  if (!WS.meta.fsRootHandle) {
    showStatusMessage("Can't put back right now: the library isn't open. Refresh the app (Tab menu, last row) and try again.");
    return false;
  }
  const trashTargets = Array.from(
    new Set(
      (paths || [])
        .map((path) => trashTopLevelItemPathForPath(path))
        .filter(Boolean),
    ),
  );
  const list = collapseNestedFolderPaths(trashTargets).filter((path) =>
    isPutBackEligibleTrashPath(path),
  );
  if (!list.length) {
    showStatusMessage("No trashed folders selected.");
    return false;
  }
  const rootHandle = WS.meta.fsRootHandle;
  const failed = [];
  const skipped = [];
  const restored = [];
  showBusyOverlay("Putting folders back...");
  try {
    for (let i = 0; i < list.length; i++) {
      const trashPath = list[i];
      let originalPath = restoreTargetPathForTrashPath(trashPath);
      if (!originalPath) {
        skipped.push(trashPath);
        continue;
      }
      let parts = originalPath.split("/").filter(Boolean);
      let folderName = parts.pop() || "";
      let parentPath = parts.join("/");
      if (!folderName) {
        skipped.push(trashPath);
        continue;
      }
      let parentHandle = null;
      try {
        parentHandle = await getDirectoryHandleForPath(rootHandle, parentPath);
      } catch {}
      const fallbackPath = fallbackRootRestorePathForTrashPath(trashPath);
      if (!parentHandle && fallbackPath && fallbackPath !== originalPath) {
        originalPath = fallbackPath;
        parts = originalPath.split("/").filter(Boolean);
        folderName = parts.pop() || "";
        parentPath = parts.join("/");
        try {
          parentHandle = await getDirectoryHandleForPath(rootHandle, parentPath);
        } catch {}
      }
      if (!parentHandle) {
        skipped.push(trashPath);
        continue;
      }
      try {
        if (await entryExistsInDir(parentHandle, folderName)) {
          if (fallbackPath && fallbackPath !== originalPath) {
            const fallbackParts = fallbackPath.split("/").filter(Boolean);
            const fallbackFolderName = fallbackParts.pop() || "";
            const fallbackParentPath = fallbackParts.join("/");
            let fallbackParentHandle = null;
            try {
              fallbackParentHandle = await getDirectoryHandleForPath(
                rootHandle,
                fallbackParentPath,
              );
            } catch {}
            if (
              fallbackFolderName &&
              fallbackParentHandle &&
              !(await entryExistsInDir(fallbackParentHandle, fallbackFolderName))
            ) {
              originalPath = fallbackPath;
              parentPath = fallbackParentPath;
              folderName = fallbackFolderName;
              parentHandle = fallbackParentHandle;
            } else {
              skipped.push(trashPath);
              continue;
            }
          } else {
            skipped.push(trashPath);
            continue;
          }
        }
        await moveDirectoryOnDiskToParent(trashPath, parentPath, folderName);
        const dirNode = WS.dirByPath.get(trashPath) || null;
        const restoreParentNode =
          WS.dirByPath.get(parentPath) || ensureDirPath(parentPath);
        if (dirNode) {
          applyDirectoryMoveInMemory(dirNode, restoreParentNode, folderName);
        } else {
          updateMetaPathsForRename(trashPath, originalPath);
          updateViewStatePathsForRename(trashPath, originalPath);
          updateFileRecordsForRename(trashPath, originalPath);
        }
        if (dirNode && dirNode.altVariants) {
          for (const label of Object.keys(dirNode.altVariants)) {
            if (!label) continue;
            const altSource = dirNode.altVariants[label];
            const altTrashPath = String(altSource?.sourcePath || "");
            if (!altTrashPath || !isPathInsideInternalTrash(altTrashPath))
              continue;
            const altName = formatAltFolderName(folderName, label);
            try {
              if (await entryExistsInDir(parentHandle, altName)) continue;
              await moveDirectoryOnDiskToParent(
                altTrashPath,
                parentPath,
                altName,
              );
              const restoredAltPath = parentPath
                ? `${parentPath}/${altName}`
                : altName;
              remapAltSourceTreePaths(altSource, altTrashPath, restoredAltPath);
              altSource.name = altName;
              updateFileRecordsForRename(altTrashPath, restoredAltPath);
            } catch {}
          }
        }
        metaTrackDirtyDocIds([
          META_DOC_IDS.scores,
          META_DOC_IDS.scoreHistory,
          META_DOC_IDS.tags,
                  META_DOC_IDS.appearanceAssignments,
          META_DOC_IDS.trash,
        ]);
        metaDeleteTrashRestoreInfo(trashPath);
        restored.push(trashPath);
      } catch {
        failed.push(trashPath);
      }
    }
  } finally {
    hideBusyOverlay();
  }
  if (!restored.length && (failed.length || skipped.length)) {
    showStatusMessage(
      failed.length
        ? `Put Back failed for ${failed.length} folder${failed.length === 1 ? "" : "s"}.`
        : "Put Back skipped.",
    );
    return false;
  }
  await persistDirtyMetadataNow();
  refreshCurrentViewAfterCatalogMutation();
  const parts = [];
  parts.push(
    `Put back ${restored.length} folder${restored.length === 1 ? "" : "s"}.`,
  );
  if (skipped.length)
    parts.push(`${skipped.length} skipped.`);
  if (failed.length)
    parts.push(`${failed.length} failed.`);
  showStatusMessage(parts.join(" "));
  return restored.length > 0;
}

async function emptyInternalTrashPermanently() {
  // Undo cannot follow a change on disk (features/undo.js).
  if (typeof undoBarrier === "function") undoBarrier();
  if (!WS.meta.fsRootHandle) {
    showStatusMessage("Can't empty the Trash right now: the library isn't open. Refresh the app (Tab menu, last row) and try again.");
    return false;
  }
  const rootHandle = WS.meta.fsRootHandle;
  let trashHandle = null;
  try {
    trashHandle = await getDirectoryHandleForPath(
      rootHandle,
      INTERNAL_TRASH_DIR_NAME,
    );
  } catch {}
  if (!trashHandle) {
    showStatusMessage("Couldn't reach the Trash folder. Refresh the app (Tab menu, last row) and try again.");
    return false;
  }

  const targets = [];
  try {
    for await (const [name, handle] of trashHandle.entries()) {
      const itemName = String(name || "");
      if (!itemName || isInternalTrashDirName(itemName)) continue;
      const kind = String(handle?.kind || "");
      if (kind !== "directory" && kind !== "file") continue;
      targets.push({ name: itemName, kind });
    }
  } catch {
    showStatusMessage("Couldn't reach the Trash folder. Refresh the app (Tab menu, last row) and try again.");
    return false;
  }

  if (!targets.length) {
    showStatusMessage("Trash is already empty.");
    return false;
  }

  const label =
    targets.length === 1
      ? "Permanently delete 1 item from Trash?"
      : `Permanently delete ${targets.length} items from Trash?`;
  if (
    !(await showAppMenuConfirm(`${label} This cannot be undone.`, {
      danger: true,
    }))
  ) {
    return false;
  }

  showBusyOverlay("Emptying Trash...");
  let deleted = 0;
  let failed = 0;
  try {
    for (const target of targets) {
      try {
        await trashHandle.removeEntry(target.name, {
          recursive: target.kind === "directory",
        });
        deleted++;
        const trashPath = `${INTERNAL_TRASH_DIR_NAME}/${target.name}`;
        invalidateDirHandleCache(trashPath);
        // The origin record stays: it is how a folder put back at the place it
        // was trashed from gets its metadata handed back to it later.
      } catch {
        failed++;
      }
    }
    invalidateDirHandleCache(INTERNAL_TRASH_DIR_NAME);
  } finally {
    hideBusyOverlay();
  }

  if (!deleted) {
    showStatusMessage("Couldn't empty the Trash completely. Refresh the app (Tab menu, last row) and try again.");
    return false;
  }

  await persistDirtyMetadataNow();
  await refreshWorkspaceFromRootHandle();

  if (failed) {
    showStatusMessage(
      `Emptied ${deleted} item${deleted === 1 ? "" : "s"} from Trash. ${failed} failed.`,
    );
  } else {
    showStatusMessage(
      `Emptied ${deleted} item${deleted === 1 ? "" : "s"} from Trash.`,
    );
  }
  return true;
}
