/* Thumbnail demand
   Which records need thumbnails, per root child, and the navigation snapshot. */

function bumpThumbnailDemandToken() {
  WS.thumbnailDemandToken = ((Number(WS.thumbnailDemandToken) || 0) + 1) >>> 0;
  return WS.thumbnailDemandToken;
}


function elementNearVisibleInContainer(container, el, overscanPx = 0) {
  if (!container || !el || !el.getBoundingClientRect) return false;
  const containerRect = container.getBoundingClientRect();
  const rect = el.getBoundingClientRect();
  const overscan = Math.max(0, Number(overscanPx) || 0);
  return (
    rect.bottom >= containerRect.top - overscan &&
    rect.top <= containerRect.bottom + overscan &&
    rect.right >= containerRect.left - overscan &&
    rect.left <= containerRect.right + overscan
  );
}

function applyPreviewState(state) {
  const next = state && typeof state === "object" ? state : {};
  const prevKind = WS.preview.kind || null;
  const prevDirPath = String(WS.preview.dirNode?.path || "");
  const prevFileId = String(WS.preview.fileId || "");
  WS.preview.kind = next.kind || null;
  WS.preview.dirNode = next.dirNode || null;
  WS.preview.fileId = next.fileId || null;
  const nextKind = WS.preview.kind || null;
  const nextDirPath = String(WS.preview.dirNode?.path || "");
  const nextFileId = String(WS.preview.fileId || "");
  if (WS.view) {
    if (nextKind === "file" && nextFileId) WS.view.lastPreviewStateKey = `file:${nextFileId}`;
    else if (nextKind === "dir" && nextDirPath) WS.view.lastPreviewStateKey = `dir:${nextDirPath}`;
    else WS.view.lastPreviewStateKey = "";
  }
  if (
    prevKind !== nextKind ||
    prevDirPath !== nextDirPath ||
    prevFileId !== nextFileId
  ) {
    notePreviewTargetChanged({
      kind: nextKind,
      dirNode: WS.preview.dirNode,
      fileId: nextFileId,
    });
    if (nextKind === "file" && nextFileId) {
      schedulePreviewFileObjectsWarm(WS.preview.dirNode || WS.nav.dirNode, 0);
    } else if (nextKind === "dir" && WS.preview.dirNode) {
      scheduleSelectedDirectoryPreviewRefresh(WS.preview.dirNode, {
        reason: "preview-state-change",
      });
    }
    schedulePreviewRenderForStateChange(nextKind, nextFileId);
  }
}

function schedulePreviewRenderForStateChange(kind, fileId = "") {
  if (kind !== "file" || !fileId) return;
  PREVIEW_STATE_RENDER_FILE_ID = String(fileId || "");
  if (PREVIEW_STATE_RENDER_RAF) return;
  PREVIEW_STATE_RENDER_RAF = requestAnimationFrame(() => {
    PREVIEW_STATE_RENDER_RAF = 0;
    const targetFileId = String(PREVIEW_STATE_RENDER_FILE_ID || "");
    PREVIEW_STATE_RENDER_FILE_ID = "";
    if (
      WS.preview &&
      WS.preview.kind === "file" &&
      String(WS.preview.fileId || "") === targetFileId
    ) {
      renderPreviewPane(false, true);
      kickVideoThumbsForPreview();
      kickImageThumbsForPreview();
    }
  });
}

function currentNavigationSnapshot() {
  return {
    dirNode: WS.nav.dirNode,
    preview: {
      kind: WS.preview.kind,
      dirNode: WS.preview.dirNode,
      fileId: WS.preview.fileId,
    },
  };
}

async function runWithConcurrency(items, limit, worker) {
  const list = Array.isArray(items) ? items.slice() : [];
  if (!list.length) return;
  const concurrency = Math.max(1, Math.min(list.length, Number(limit) || 1));
  let index = 0;
  async function pump() {
    while (index < list.length) {
      const currentIndex = index++;
      await worker(list[currentIndex], currentIndex);
    }
  }
  const workers = [];
  for (let i = 0; i < concurrency; i++) workers.push(pump());
  await Promise.all(workers);
}

function collectNavigationManifestRecords(
  dirNode,
  maxFiles = 0,
  maxChildLeadIds = 0,
) {
  if (!dirNode) return [];
  if (shouldUseLightweightTagAlbumThumbnailsForNode(dirNode)) return [];
  let manifest = null;
  try {
    manifest = getDirectoryNavManifest(dirNode);
  } catch (error) {
    console.error("Directory thumbnail manifest read failed.", error);
    return [];
  }
  if (!manifest) return [];
  const out = [];
  const seen = new Set();
  const pushId = (id) => {
    const normalized = String(id || "");
    if (!normalized || seen.has(normalized)) return;
    const rec = WS.fileById.get(normalized);
    if (!rec) return;
    seen.add(normalized);
    out.push(rec);
  };
  const fileIds = Array.isArray(manifest.fileIds) ? manifest.fileIds : [];
  const childLeadIds = Array.isArray(manifest.childLeadRecordIds)
    ? manifest.childLeadRecordIds
    : [];
  const fileLimit = Math.max(0, Number(maxFiles) || 0);
  const childLimit = Math.max(0, Number(maxChildLeadIds) || 0);
  for (let i = 0; i < fileIds.length && i < fileLimit; i++) pushId(fileIds[i]);
  for (let i = 0; i < childLeadIds.length && i < childLimit; i++)
    pushId(childLeadIds[i]);
  return out;
}

function collectVisibleThumbRecordsForTagEntry(entry) {
  return [];
}
function collectFullNavigationEntryRecords(
  dirNode,
  includeFiles = true,
  opts = null,
) {
  if (!dirNode) return [];
  const options = opts && typeof opts === "object" ? opts : {};
  const useCurrentViewEntries = !!options.useCurrentViewEntries;
  const dirRotateKeyPrefix =
    String(options.dirRotateKeyPrefix || "preview-dir") || "preview-dir";
  const previewEntries = getPreviewFolderAndFileEntries(dirNode, {
    includeFiles,
    useCurrentViewEntries,
  });
  const out = [];
  const seen = new Set();
  const addRecord = (rec) => {
    const id = String(rec?.id || "");
    if (!id || seen.has(id)) return;
    seen.add(id);
    out.push(rec);
  };
  const addEntryThumbRecords = (entry) => {
    if (!entry) return;
    if (entry.kind === "file") {
      addRecord(WS.fileById.get(String(entry.id || "")));
      return;
    }
    if (entry.kind === "dir" && entry.node) {
      if (shouldUseLightweightTagAlbumThumbnailsForNode(entry.node)) return;
      const leadInfo = getDisplayLeadPreviewForDir(
        entry.node,
        dirRotateKeyPrefix,
      );
      if (leadInfo && leadInfo.record) addRecord(leadInfo.record);
      return;
    }
    if (entry.kind === "tag") {
      const records = collectVisibleThumbRecordsForTagEntry(entry);
      for (let i = 0; i < records.length; i++) addRecord(records[i]);
    }
  };

  const folderEntries = Array.isArray(previewEntries.folderEntries)
    ? previewEntries.folderEntries
    : [];
  for (let i = 0; i < folderEntries.length; i++)
    addEntryThumbRecords(folderEntries[i]);
  if (includeFiles) {
    const fileIds = Array.isArray(previewEntries.fileIds)
      ? previewEntries.fileIds
      : [];
    for (let i = 0; i < fileIds.length; i++)
      addRecord(WS.fileById.get(String(fileIds[i] || "")));
  }
  return out;
}

function collectNavigationEntryWindowRecords(
  dirNode,
  maxEntries = NAVIGATION_PREP_ENTRY_WINDOW,
  opts = null,
) {
  if (!dirNode || dirNode !== WS.nav.dirNode) return [];
  const options = opts && typeof opts === "object" ? opts : {};
  const includeFiles = options.includeFiles !== false;
  const dirRotateKeyPrefix =
    String(options.dirRotateKeyPrefix || "dir") || "dir";
  const entries = Array.isArray(WS.nav.entries) ? WS.nav.entries : [];
  if (!entries.length) return [];

  const entryLimit = Math.max(
    1,
    Number(maxEntries) || NAVIGATION_PREP_ENTRY_WINDOW,
  );
  const selectedIndex = clampNumber(
    Number(WS.nav.selectedIndex) || 0,
    0,
    Math.max(0, entries.length - 1),
    0,
  );
  let start = Math.max(0, selectedIndex - Math.floor(entryLimit / 3));
  if (start + entryLimit > entries.length)
    start = Math.max(0, entries.length - entryLimit);
  const endExclusive = Math.min(entries.length, start + entryLimit);

  const out = [];
  const seen = new Set();
  const addRecord = (rec) => {
    const id = String((rec && rec.id) || "");
    if (!id || seen.has(id)) return;
    seen.add(id);
    out.push(rec);
  };

  for (let i = start; i < endExclusive; i++) {
    const entry = entries[i];
    if (!entry) continue;
    if (entry.kind === "file") {
      if (!includeFiles) continue;
      addRecord(WS.fileById.get(String(entry.id || "")));
      continue;
    }
    if (entry.kind !== "dir" || !entry.node) continue;
    if (shouldUseLightweightTagAlbumThumbnailsForNode(entry.node)) continue;
    const leadInfo = getDisplayLeadPreviewForDir(
      entry.node,
      dirRotateKeyPrefix,
    );
    if (!(leadInfo && leadInfo.record)) continue;
    addRecord(leadInfo.record);
  }
  return out;
}

function collectNavigationSnapshotRecords(snapshot, opts = null) {
  const options = opts && typeof opts === "object" ? opts : {};
  const full = !!options.full;
  const out = [];
  const seen = new Set();
  const addRecord = (rec) => {
    const id = String((rec && rec.id) || "");
    if (!id || seen.has(id)) return;
    seen.add(id);
    out.push(rec);
  };
  const addRecords = (records) => {
    const list = Array.isArray(records) ? records : [];
    for (let i = 0; i < list.length; i++) addRecord(list[i]);
  };

  if (snapshot && snapshot.dirNode) {
    if (full) {
      addRecords(
        collectFullNavigationEntryRecords(
          snapshot.dirNode,
          shouldAutoLoadFileThumbnails(),
          {
            useCurrentViewEntries: true,
            dirRotateKeyPrefix: "dir",
          },
        ),
      );
    } else {
      const windowRecords = collectNavigationEntryWindowRecords(
        snapshot.dirNode,
        NAVIGATION_PREP_ENTRY_WINDOW,
        {
          includeFiles: shouldAutoLoadFileThumbnails(),
          dirRotateKeyPrefix: "dir",
        },
      );
      if (windowRecords.length) addRecords(windowRecords);
      else
        addRecords(
          collectNavigationManifestRecords(
            snapshot.dirNode,
            shouldAutoLoadFileThumbnails() ? NAVIGATION_PREP_DIR_FILE_LIMIT : 0,
            NAVIGATION_PREP_CHILD_LEAD_LIMIT,
          ),
        );
    }
  }

  if (
    snapshot &&
    snapshot.preview &&
    snapshot.preview.kind === "dir" &&
    snapshot.preview.dirNode
  ) {
    if (full) {
      addRecords(
        collectFullNavigationEntryRecords(
          snapshot.preview.dirNode,
          shouldAutoLoadFileThumbnails(),
          {
            useCurrentViewEntries:
              snapshot.preview.dirNode === snapshot.dirNode,
            dirRotateKeyPrefix: "preview-dir",
          },
        ),
      );
    } else if (snapshot.preview.dirNode !== snapshot.dirNode) {
      addRecords(
        collectNavigationManifestRecords(
          snapshot.preview.dirNode,
          shouldAutoLoadFileThumbnails()
            ? NAVIGATION_PREP_PREVIEW_FILE_LIMIT
            : 0,
          NAVIGATION_PREP_PREVIEW_CHILD_LIMIT,
        ),
      );
    }
  } else if (
    snapshot &&
    snapshot.preview &&
    snapshot.preview.kind === "file" &&
    snapshot.preview.fileId
  ) {
    if (!shouldAutoLoadFileThumbnails()) return out;
    addRecord(WS.fileById.get(String(snapshot.preview.fileId || "")));
  }
  return out;
}

function collectPinnedHotDirectoryPaths(rootNode = null) {
  const startNode = rootNode || WS.root;
  if (!startNode) return [];
  const scoreMemo = new Map();
  const scoreDir = (dirNode) => {
    if (!dirNode) return 0;
    const key = String(dirNode.path || "");
    if (scoreMemo.has(key)) return scoreMemo.get(key) || 0;
    let score =
      getOrderedFileIdsForDir(dirNode, false).length +
      getChildDirsForNode(dirNode).length;
    const children = getChildDirsForNode(dirNode);
    for (let i = 0; i < children.length; i++) score += scoreDir(children[i]);
    scoreMemo.set(key, score);
    return score;
  };
  const allDirs = [];
  const stack = [startNode];
  while (stack.length) {
    const dirNode = stack.pop();
    if (!dirNode) continue;
    allDirs.push(dirNode);
    const children = getChildDirsForNode(dirNode);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  allDirs.sort((a, b) => scoreDir(b) - scoreDir(a));
  const out = [];
  const seen = new Set();
  const pushPath = (dirNode) => {
    if (!dirNode) return;
    const path = String(dirNode.path || "");
    if (seen.has(path)) return;
    seen.add(path);
    out.push(path);
  };
  pushPath(startNode);
  for (
    let i = 0;
    i < allDirs.length && out.length < HOT_NAV_LARGE_DIR_LIMIT + 1;
    i++
  ) {
    pushPath(allDirs[i]);
  }
  return out;
}

function syncPinnedHotNavigationDirectories(rootNode = null) {
  PINNED_HOT_NAV_DIR_PATHS.clear();
  const paths = collectPinnedHotDirectoryPaths(rootNode || WS.root);
  for (let i = 0; i < paths.length; i++)
    PINNED_HOT_NAV_DIR_PATHS.add(String(paths[i] || ""));
  return paths;
}

async function warmNearbyDirectoriesInRam(snapshot) {
  const records = navigationSnapshotPendingRecords(snapshot, { full: false });
  if (!records.length) return;
  await runWithConcurrency(
    records,
    navigationThumbWorkerLimit("background"),
    ensureNavigationThumbReady,
  );
  releaseColdNavigationThumbs();
}

function scheduleNearbyDirectoryRamWarm(snapshot, delayMs = 0) {
  if (!thumbnailPushQueueEnabled()) return;
  const token = ++HOT_NAV_CACHE_TOKEN;
  if (HOT_NAV_CACHE_TIMER) {
    try {
      clearTimeout(HOT_NAV_CACHE_TIMER);
    } catch {}
  }
  const waitMs = shouldDeferNonEssentialNavigationWork()
    ? Math.max(180, Number(delayMs) || 0)
    : Math.max(80, Number(delayMs) || 0);
  HOT_NAV_CACHE_TIMER = setTimeout(() => {
    HOT_NAV_CACHE_TIMER = 0;
    if (token !== HOT_NAV_CACHE_TOKEN) return;
    warmNearbyDirectoriesInRam(snapshot).catch(() => {});
  }, waitMs);
}

function navigationSnapshotPendingRecords(snapshot, opts = null) {
  const options = opts && typeof opts === "object" ? opts : {};
  const records = collectNavigationSnapshotRecords(snapshot, options);
  return records.filter((rec) => {
    if (!rec) return false;
    if (rec.type === "video") {
      const mode = currentVideoThumbMode();
      if (videoThumbModeSkipsLoading(mode)) return false;
      return !(rec.videoThumbUrl && rec.videoThumbMode === mode);
    }
    if (rec.type === "image") {
      const mode = currentImageThumbMode();
      if (imageThumbModeSkipsLoading(mode)) return false;
      return !(rec.thumbUrl && rec.thumbMode === mode);
    }
    return false;
  });
}

function shouldUseWindowedPreviewBridgeSnapshot(snapshot = null) {
  const src = snapshot || currentNavigationSnapshot();
  return !!(
    WS.view &&
    WS.view.previewFolderBridgeReturnState &&
    String(WS.view.activePane || "") === "preview" &&
    isViewingTagFolder() &&
    src &&
    src.preview &&
    src.preview.kind === "dir" &&
    src.preview.dirNode &&
    src.preview.dirNode !== src.dirNode
  );
}

async function prepareNavigationSnapshot(
  snapshot,
  label = "Preparing thumbnails...",
  opts = null,
) {
  const options = opts && typeof opts === "object" ? opts : {};
  const full = options.full !== false;
  const scheduleWarm = options.scheduleWarm !== false;
  const keepBusyOverlay = !!options.keepBusyOverlay;
  if (!tortoiseNavigationEnabled()) {
    if (scheduleWarm) scheduleNearbyDirectoryRamWarm(snapshot);
    return true;
  }
  let pending = [];
  try {
    pending = navigationSnapshotPendingRecords(snapshot, { full });
  } catch (error) {
    console.error("Preparing thumbnail snapshot failed.", error);
    if (scheduleWarm) scheduleNearbyDirectoryRamWarm(snapshot);
    return false;
  }
  if (!pending.length) {
    if (scheduleWarm) scheduleNearbyDirectoryRamWarm(snapshot);
    return true;
  }
  const token = ++NAVIGATION_PREP_TOKEN;
  showBusyOverlay(label);
  try {
    await runWithConcurrency(
      pending,
      navigationThumbWorkerLimit("blocking"),
      async (rec, index) => {
        try {
          await ensureNavigationThumbDisplayReady(rec, index);
        } catch (error) {
          console.error("Preparing thumbnail failed.", {
            recordId: String(rec?.id || ""),
            error,
          });
        }
      },
    );
  } finally {
    if (token === NAVIGATION_PREP_TOKEN && !keepBusyOverlay)
      hideBusyOverlay();
  }
  if (token === NAVIGATION_PREP_TOKEN && scheduleWarm)
    scheduleNearbyDirectoryRamWarm(snapshot);
  return token === NAVIGATION_PREP_TOKEN;
}

let NAVIGATION_RENDER_TOKEN = 0;
function cancelPendingNavigationRender() {
  NAVIGATION_RENDER_TOKEN++;
}

async function finalizeDirectoryNavigationRender(opts = null) {
  const options = opts && typeof opts === "object" ? opts : {};
  const animatePreview = options.animatePreview !== false;
  const keepDirectoriesScroll = !!options.keepDirectoriesScroll;
  const keepPreviewScroll = !!options.keepPreviewScroll;
  const activatePreviewSelectionAfterRender =
    !!options.activatePreviewSelection;
  const shouldRecordHistory = !!options.recordHistory;
  const prepareFull = options.prepareFull !== false;
  const schedulePreparedWarm = options.schedulePreparedWarm !== false;
  const deferDirectoriesRender = !!options.deferDirectoriesRender;
  const showBusyBeforeRender =
    !!options.showBusyBeforeRender && tortoiseNavigationEnabled();
  const snapshot = currentNavigationSnapshot();
  const token = ++NAVIGATION_RENDER_TOKEN;
  if (showBusyBeforeRender) {
    showBusyOverlay(options.busyLabel || "Updating preview...");
    await waitForNextPaint();
    if (token !== NAVIGATION_RENDER_TOKEN) {
      hideBusyOverlay();
      return false;
    }
  }
  if (!tortoiseNavigationEnabled()) {
    renderDirectoriesPane(keepDirectoriesScroll);
    renderPreviewPane(false, keepPreviewScroll);
    if (activatePreviewSelectionAfterRender && WS.view.activePane === "preview")
      activatePreviewPaneSelection();
    else updatePreviewSelectionClasses();
    syncButtons();
    kickVideoThumbsForPreview();
    kickImageThumbsForPreview();
    // Repair only when the first paint actually looks empty — not on every nav.
    if (
      WS.preview.kind === "dir" &&
      WS.preview.dirNode &&
      previewFolderGridNeedsRepair(WS.preview.dirNode)
    ) {
      schedulePreviewFolderGridRepairForCurrentTarget(1);
    }
    if (shouldRecordHistory) recordDirHistory();
    if (schedulePreparedWarm) scheduleNearbyDirectoryRamWarm(snapshot, 80);
    return true;
  }
  try {
    const effectivePrepareFull = prepareFull && !isViewingPerformanceSensitiveTagAlbumFolder();
    await prepareNavigationSnapshot(
      snapshot,
      "Preparing directory view...",
      {
        full: effectivePrepareFull,
        scheduleWarm: schedulePreparedWarm,
        keepBusyOverlay: showBusyBeforeRender,
      },
    );
    if (token !== NAVIGATION_RENDER_TOKEN) return false;
    if (deferDirectoriesRender) {
      renderPreviewPane(animatePreview, keepPreviewScroll);
    } else {
      renderDirectoriesPane(keepDirectoriesScroll);
      renderPreviewPane(animatePreview, keepPreviewScroll);
    }
    if (activatePreviewSelectionAfterRender && WS.view.activePane === "preview")
      activatePreviewPaneSelection();
    else updatePreviewSelectionClasses();
    syncButtons();
    kickVideoThumbsForPreview();
    kickImageThumbsForPreview();
    schedulePreviewFolderGridRepairForCurrentTarget(2);
    if (shouldRecordHistory) recordDirHistory();
    if (deferDirectoriesRender) {
      requestAnimationFrame(() => {
        try {
          if (token !== NAVIGATION_RENDER_TOKEN) return;
          renderDirectoriesPane(keepDirectoriesScroll, {
            suppressSelectionReveal: true,
          });
          updatePreviewSelectionClasses();
          syncButtons();
          kickVideoThumbsForPreview();
          kickImageThumbsForPreview();
          schedulePreviewFolderGridRepairForCurrentTarget(2);
        } finally {
          if (showBusyBeforeRender && token === NAVIGATION_RENDER_TOKEN)
            hideBusyOverlay();
        }
      });
    }
    return true;
  } finally {
    if (
      showBusyBeforeRender &&
      (!deferDirectoriesRender || token !== NAVIGATION_RENDER_TOKEN)
    )
      hideBusyOverlay();
  }
}

function scheduleWorkspaceNavigationWarm(rootNode = null, delayMs = 1200) {
  return;
}
