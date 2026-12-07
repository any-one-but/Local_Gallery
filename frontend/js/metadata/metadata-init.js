/* Loading metadata
   Loading a library's metadata and finding stored folders. */

// When the library's data folder cannot be opened: start from nothing saved,
// and keep nothing (workspace-build.js says so on screen).
function metaInitForCurrentWorkspace() {
  metaComputeFingerprints();
  const dirtyDocs = new Set();

  if (cleanupLegacyProcessingDisabledMetadata()) {
    dirtyDocs.add(META_DOC_IDS.tags);
    dirtyDocs.add(META_DOC_IDS.appearanceAssignments);
  }
  if (metaReclaimRestoredTrashOrigins()) {
    for (let i = 0; i < META_ALL_DOC_IDS.length; i++)
      dirtyDocs.add(META_ALL_DOC_IDS[i]);
  }
  if (metaFollowMovedThumbnailFiles()) dirtyDocs.add(META_DOC_IDS.thumbnails);
  // Tags made simpler (2026-10-25): contents rules become ordinary tags, and
  // commas leave Tag names. Renaming touches every document keyed by a Tag.
  if (metaMaterializeContentRules()) dirtyDocs.add(META_DOC_IDS.tags);
  if (metaRemoveCommasFromTagNames()) {
    for (let i = 0; i < META_ALL_DOC_IDS.length; i++)
      dirtyDocs.add(META_ALL_DOC_IDS[i]);
  }
  if (metaPromotePendingFolderMetadata()) {
    dirtyDocs.add(META_DOC_IDS.scores);
    dirtyDocs.add(META_DOC_IDS.tags);
    dirtyDocs.add(META_DOC_IDS.thumbnails);
    dirtyDocs.add(META_DOC_IDS.appearanceAssignments);
  }

  metaFinalizeLoadedState();
  if (dirtyDocs.size) {
    const list = Array.from(dirtyDocs);
    metaMarkDirty(...list);
  }
  syncMetaButtons();
  applyLoadedOptionsToDocument();
}

async function metaInitForCurrentWorkspaceFs(opts = null) {
  const options = opts && typeof opts === "object" ? opts : {};
  const loadHeavyLogs = options.loadHeavyLogs !== false;
  metaComputeFingerprints();
  const dirtyDocs = new Set();
  const legacyHandles =
    WS.meta && WS.meta.fsLegacyDocHandles ? WS.meta.fsLegacyDocHandles : {};

  const loadOrder = [
    META_DOC_IDS.appearancePresets,
    META_DOC_IDS.prefGeneral,
    META_DOC_IDS.prefAppearance,
    META_DOC_IDS.prefPlayback,
    META_DOC_IDS.prefThumbnails,
    META_DOC_IDS.prefFilenames,
    META_DOC_IDS.prefControls,
    META_DOC_IDS.scores,
    META_DOC_IDS.scoreHistory,
    META_DOC_IDS.dailyJournals,
    META_DOC_IDS.tags,
    META_DOC_IDS.tagAlbums,
    META_DOC_IDS.trash,
    META_DOC_IDS.thumbnails,
    META_DOC_IDS.aspectRatios,
    META_DOC_IDS.appearanceAssignments,
    META_DOC_IDS.keybinds,
  ];
  const splitDocs = [];
  for (let i = 0; i < loadOrder.length; i++) {
    const docId = loadOrder[i];
    if (!loadHeavyLogs && docId === META_DOC_IDS.aspectRatios) continue;
    if (!metadataDocEnabled(docId)) continue;
    const log = await metaLoadFsDoc(metaFsHandleForDocId(docId));
    if (!log) continue;
    splitDocs.push([docId, log]);
  }
  for (const docId of await convertLoadedTagDocs(splitDocs, backupTagDocsToFs))
    dirtyDocs.add(docId);

  if (splitDocs.length) {
    for (let i = 0; i < splitDocs.length; i++) {
      metaApplyDocLogById(splitDocs[i][0], splitDocs[i][1]);
    }
    const legacyDisabledPaths = new Set();
    const legacyCombinedLog = await metaLoadFsDoc(legacyHandles.combined);
    const legacyTagsLog = await metaLoadFsDoc(legacyHandles.tags);
    for (const path of collectLegacyProcessingDisabledPathsFromLog(
      legacyCombinedLog,
    ))
      legacyDisabledPaths.add(path);
    for (const path of collectLegacyProcessingDisabledPathsFromLog(
      legacyTagsLog,
    ))
      legacyDisabledPaths.add(path);
    if (cleanupLegacyProcessingDisabledMetadata(legacyDisabledPaths)) {
      dirtyDocs.add(META_DOC_IDS.tags);
      dirtyDocs.add(META_DOC_IDS.appearanceAssignments);
    }
    await metaClearLegacyFsDocs(legacyHandles);
  } else {
    const legacyCombinedLog = await metaLoadFsDoc(legacyHandles.combined);
    const legacyScoresLog = await metaLoadFsDoc(legacyHandles.scores);
    const legacyTagsLog = await metaLoadFsDoc(legacyHandles.tags);
    const legacyOptionsLog = await metaLoadFsDoc(legacyHandles.options);

    if (legacyCombinedLog) {
      metaApplyFromLog(legacyCombinedLog);
      for (let i = 0; i < META_ALL_DOC_IDS.length; i++)
        dirtyDocs.add(META_ALL_DOC_IDS[i]);
    }
    if (legacyScoresLog) {
      metaApplyScoresLog(legacyScoresLog);
      for (let i = 0; i < META_ALL_DOC_IDS.length; i++)
        dirtyDocs.add(META_ALL_DOC_IDS[i]);
    }
    if (legacyTagsLog) {
      metaApplyTagsLog(legacyTagsLog);
      for (let i = 0; i < META_ALL_DOC_IDS.length; i++)
        dirtyDocs.add(META_ALL_DOC_IDS[i]);
    }
    if (legacyOptionsLog) {
      metaApplyOptionsLog(legacyOptionsLog);
      for (let i = 0; i < META_ALL_DOC_IDS.length; i++)
        dirtyDocs.add(META_ALL_DOC_IDS[i]);
    }
  }

  if (metaReclaimRestoredTrashOrigins()) {
    for (let i = 0; i < META_ALL_DOC_IDS.length; i++)
      dirtyDocs.add(META_ALL_DOC_IDS[i]);
  }
  if (metaFollowMovedThumbnailFiles()) dirtyDocs.add(META_DOC_IDS.thumbnails);
  // Tags made simpler (2026-10-25): contents rules become ordinary tags, and
  // commas leave Tag names. Renaming touches every document keyed by a Tag.
  if (metaMaterializeContentRules()) dirtyDocs.add(META_DOC_IDS.tags);
  if (metaRemoveCommasFromTagNames()) {
    for (let i = 0; i < META_ALL_DOC_IDS.length; i++)
      dirtyDocs.add(META_ALL_DOC_IDS[i]);
  }
  if (metaPromotePendingFolderMetadata()) {
    dirtyDocs.add(META_DOC_IDS.scores);
    dirtyDocs.add(META_DOC_IDS.tags);
    dirtyDocs.add(META_DOC_IDS.thumbnails);
    dirtyDocs.add(META_DOC_IDS.appearanceAssignments);
  }

  if (cleanupLegacyProcessingDisabledMetadata()) {
    dirtyDocs.add(META_DOC_IDS.tags);
    dirtyDocs.add(META_DOC_IDS.appearanceAssignments);
  }

  metaFinalizeLoadedState();
  if (dirtyDocs.size) metaMarkDirty(...Array.from(dirtyDocs));
  syncMetaButtons();
  applyLoadedOptionsToDocument();
  retireLibraryAiFiles();
}

// Earlier versions wrote AI instructions and a tool into the library's data
// folder; the app takes its own copies out again (electron/library-cleanup.js).
function retireLibraryAiFiles() {
  const fh = metaFsHandleForDocId(META_DOC_IDS.tags);
  if (!fh || !fh._path) return;
  const root = String(fh._path).replace(/\/[^/]+\/[^/]+$/, "");
  lgInvoke("retire_library_ai", { root }).catch(() => {});
}

function collectStorageTaggedFolderPathsFromTagsLog(log) {
  const out = new Set();
  if (!log || typeof log !== "object") return out;
  const folders =
    log.folders && typeof log.folders === "object" ? log.folders : {};
  for (const rawPath of Object.keys(folders)) {
    const normalizedPath = normalizeDirPathValue(rawPath);
    const item = folders[rawPath];
    const tags = item && Array.isArray(item.tags) ? normalizeTagList(item.tags) : [];
    if (!normalizedPath || isPathInsideInternalTrash(normalizedPath)) continue;
    if (!tags.includes(STORAGE_TAG)) continue;
    // Checked out for this session: loaded like any folder.
    if (hiddenFolderIsCheckedOut(normalizedPath)) continue;
    out.add(normalizedPath);
  }
  return out;
}

function pathIsWithinStoredFolder(path, storedPaths) {
  const normalizedPath = normalizeWorkspaceRelPath(path);
  if (!normalizedPath || !storedPaths || !storedPaths.size) return false;
  for (const storedPath of storedPaths.values()) {
    const prefix = normalizeDirPathValue(storedPath);
    if (!prefix) continue;
    if (normalizedPath === prefix || normalizedPath.startsWith(prefix + "/")) {
      return true;
    }
  }
  return false;
}

async function preloadStoragePathsForRootHandle(rootHandle) {
  if (!rootHandle) return new Set();
  let sysHandle = null;
  try {
    if (window.__lg && typeof window.__lg.getAppMetaDirectoryHandle === "function") {
      sysHandle = await window.__lg.getAppMetaDirectoryHandle();
    } else {
      sysHandle = await rootHandle.getDirectoryHandle(".local-gallery");
    }
  } catch {}
  if (!sysHandle) return new Set();
  let tagsHandle = null;
  try {
    tagsHandle = await sysHandle.getFileHandle(META_DOC_FILE_NAMES[META_DOC_IDS.tags]);
  } catch {}
  if (!tagsHandle) return new Set();
  const log = await metaLoadFsDoc(tagsHandle);
  return collectStorageTaggedFolderPathsFromTagsLog(log);
}
