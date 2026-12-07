/* Building the workspace
   Building the tree from the library folder. */

// How long each part of the last library open took, in milliseconds. Shown in
// the debug report ("Last library open") so a slow open can be measured on the
// real library, not guessed at.
const LIBRARY_OPEN_TIMINGS = { last: null };

function libraryOpenTimer() {
  const startedAt = performance.now();
  let mark = startedAt;
  const parts = [];
  return {
    step(name) {
      const now = performance.now();
      parts.push([name, Math.round(now - mark)]);
      mark = now;
    },
    finish(extra = null) {
      const result = {
        at: new Date().toISOString(),
        totalMs: Math.round(performance.now() - startedAt),
        parts: Object.fromEntries(parts),
        ...(extra || {}),
      };
      LIBRARY_OPEN_TIMINGS.last = result;
      try {
        debugModeLog(
          "open",
          `Library opened in ${result.totalMs}ms`,
          parts.map(([n, ms]) => `${n} ${ms}`).join(", "),
        );
      } catch {}
      return result;
    },
  };
}

async function buildWorkspaceFromDirectoryHandle(rootHandle, opts = null) {
  const openTimer = libraryOpenTimer();
  const buildToken = ++WORKSPACE_BUILD_TOKEN;
  let catalogCheck = null;
  const silent = !!(opts && (opts.silent || opts.noLoader || opts.skipLoader));
  // A rebuild of the *same* already-open root (refresh, add content, storage
  // toggle, processing, ...) should never dump the user back at the root's first
  // item. Detect that case up front (same handle identity as the loaded root)
  // and snapshot the current directory + selection + view so we can restore it
  // after the tree is rebuilt. A genuinely fresh open (Choose Root with a new
  // handle, or opts.freshOpen) keeps the default root-landing behaviour.
  const preserveView =
    !(opts && opts.freshOpen) &&
    !!(WS.root && WS.root.fsHandle && WS.root.fsHandle === rootHandle);
  const preservedState = preserveView ? snapshotRefreshState() : null;
  // Capture the exact previewed location (the "location you are at") before the
  // tree is torn down, so a same-root rebuild restores it verbatim instead of
  // snapping the preview to the file-pane selection.
  if (preservedState) preservedState.previewState = capturePreviewRestoreState();
  if (!silent) {
    holdBusyOverlay();
    showBlockingLoaderOverlay("Opening root folder...", "Preparing workspace...");
    await waitForBusyOverlayPaint();
  }
  try {
    await flushPendingMetadataSaveNow();
    if (!silent) {
      updateBlockingLoaderOverlay("Preparing workspace...", "Resetting previous gallery state...");
      await waitForBusyOverlayPaint();
    }
    resetWorkspace();
    clearWorkspaceEmptyState();

    if (!silent) {
      updateBlockingLoaderOverlay("Preparing workspace...", "Checking gallery storage...");
      await waitForBusyOverlayPaint();
    }
    const trashDirAvailable = await ensureInternalTrashDirectoryForRootHandle(
      rootHandle,
    );
    const ok = await metaEnsureFsHandles(rootHandle);
    const storedPaths = await preloadStoragePathsForRootHandle(rootHandle);
    await initVideoThumbCacheForWorkspace(rootHandle);
    openTimer.step("prepare");

    if (!silent) {
      updateBlockingLoaderOverlay("Opening root folder...", "Scanning folders and media files...");
      await waitForBusyOverlayPaint();
    }
    const stats = { folders: 0, mediaFiles: 0, allFiles: 0, entries: 0, lastUpdate: 0 };
    const updateScanProgress = (path = "", force = false) => {
      if (silent) return;
      const now = Date.now();
      if (!force && now - stats.lastUpdate < 80) return;
      stats.lastUpdate = now;
      updateBlockingLoaderOverlay(
        "Opening root folder...",
        formatBusyProgressDetail(
          `Loaded ${stats.folders} folders, ${stats.mediaFiles} media files`,
          path,
        ),
      );
    };
    WS.root = makeDirNode(String(rootHandle?.name || "root"), null);
    WS.root.path = "";
    WS.root.fsHandle = rootHandle;
    WS.root.loadState = "loaded";
    WS.root.subtreeLoadState = "loaded";
    WS.dirByPath.set("", WS.root);
    DIR_HANDLE_CACHE.set("", rootHandle);
    const scanDir = async (dirHandle, dirPath, dirNode) => {
      if (!dirHandle || !dirNode) return;
      stats.folders++;
      updateScanProgress(dirPath);
      const childDirEntries = [];
      const fileEntries = [];
      for await (const [name, handle] of dirHandle.entries()) {
        const relPath = dirPath ? `${dirPath}/${name}` : name;
        if (pathIsWithinStoredFolder(relPath, storedPaths)) {
          if (handle.kind === "directory") noteHiddenFolderOnDisk(relPath);
          continue;
        }
        stats.entries++;
        if (handle.kind === "directory") {
          if (name === ".local-gallery") continue; // in-library metadata/cache dir
          if (!dirPath && name === INTERNAL_MUSIC_DIR_NAME) continue; // music player folder
          childDirEntries.push({ name, handle, path: relPath });
          continue;
        }
        if (handle.kind !== "file") continue;
        stats.allFiles++;
        if (String(name || "")[0] === ".") continue;
        if (!isImageName(name) && !isVideoName(name) && !isMarkdownName(name)) continue;
        fileEntries.push({ name, handle, path: relPath });
      }
      childDirEntries.sort((a, b) =>
        String(a.name || "").localeCompare(String(b.name || ""), undefined, {
          numeric: true,
          sensitivity: "base",
        }),
      );
      for (let i = 0; i < childDirEntries.length; i++) {
        const entry = childDirEntries[i];
        const child = makeDirNode(entry.name, dirNode);
        child.path = normalizeDirPathValue(entry.path);
        child.fsHandle = entry.handle;
        child.loadState = "loaded";
        child.subtreeLoadState = "loaded";
        dirNode.childrenDirs.push(child);
        WS.dirByPath.set(child.path, child);
        DIR_HANDLE_CACHE.set(child.path, entry.handle);
        await scanDir(entry.handle, child.path, child);
      }
      fileEntries.sort((a, b) =>
        String(a.name || "").localeCompare(String(b.name || ""), undefined, {
          numeric: true,
          sensitivity: "base",
        }),
      );
      const fileRecords = new Array(fileEntries.length);
      await runWithConcurrency(fileEntries, 6, async (entry, index) => {
        try {
          const file = await entry.handle.getFile();
          const relPath = normalizeWorkspaceRelPath(entry.path);
          const desc = fileDescriptorFromFile(file, relPath);
          if (!desc || WS.fileById.has(desc.id)) return;
          const rec = {
            id: desc.id,
            file,
            name: desc.name,
            relPath: desc.relPath,
            dirPath: desc.dirPath,
            ext: desc.ext,
            type: desc.type,
            size: desc.size,
            lastModified: desc.lastModified,
            url: null,
            thumbUrl: null,
            videoThumbUrl: null,
            indices: null,
            thumbMode: null,
            videoThumbMode: null,
            nativePath: getNativePathForFile(file),
            aspectRatio: desc.aspectRatio,
            aspectRatioBucket: desc.aspectRatioBucket || "",
          };
          fileRecords[index] = rec;
          stats.mediaFiles++;
          updateScanProgress(desc.relPath);
        } catch {}
      });
      for (let i = 0; i < fileRecords.length; i++) {
        const rec = fileRecords[i];
        if (!rec || WS.fileById.has(rec.id)) continue;
        WS.fileById.set(rec.id, rec);
        dirNode.childrenFiles.push(rec.id);
      }
      dirNode.loadState = "loaded";
      dirNode.subtreeLoadState = "loaded";
    };
    if (rootHandle && typeof rootHandle.scanTree === "function") {
      if (!silent) {
        updateBlockingLoaderOverlay("Opening root folder...", "Reading the library...");
        await waitForBusyOverlayPaint();
      }
      const skip = Array.from(storedPaths || [])
        .map((p) => normalizeDirPathValue(p))
        .filter(Boolean);
      const scanOpts = { skip, skipRootNames: [INTERNAL_MUSIC_DIR_NAME] };
      let listing = (opts && opts.listing) || null;
      if (!listing && opts && opts.reuseLastReading)
        listing = await listingAfterHiddenChange(rootHandle, skip);
      // Launch: draw from the catalog, then check it against the disk.
      if (!listing && LIBRARY_CATALOG_ON && opts && opts.fromCatalog && typeof rootHandle.readCatalog === "function") {
        const saved = await rootHandle.readCatalog(scanOpts).catch(() => null);
        if (saved && saved.listingText) {
          try {
            listing = JSON.parse(saved.listingText);
            catalogCheck = { rootHandle, scanOpts, stamp: saved.stamp };
          } catch {
            listing = null;
          }
        }
      }
      if (!listing && LIBRARY_CATALOG_ON && typeof rootHandle.scanTreeIntoCatalog === "function") {
        const fresh = await rootHandle.scanTreeIntoCatalog(scanOpts).catch(() => null);
        if (fresh && fresh.listingText) listing = JSON.parse(fresh.listingText);
      }
      if (!listing) listing = await rootHandle.scanTree(scanOpts);
      LAST_LIBRARY_LISTING = { rootPath: String(rootHandle._path || ""), listing };
      buildWorkspaceTreeFromListing(rootHandle, listing, stats);
    } else {
      await scanDir(rootHandle, "", WS.root);
    }
    if (trashDirAvailable && !WS.dirByPath.has(INTERNAL_TRASH_DIR_NAME)) {
      try {
        const trashHandle = await rootHandle.getDirectoryHandle(INTERNAL_TRASH_DIR_NAME);
        const trashNode = makeDirNode(INTERNAL_TRASH_DIR_NAME, WS.root);
        trashNode.path = INTERNAL_TRASH_DIR_NAME;
        trashNode.fsHandle = trashHandle;
        trashNode.loadState = "loaded";
        trashNode.subtreeLoadState = "loaded";
        WS.root.childrenDirs.push(trashNode);
        WS.dirByPath.set(INTERNAL_TRASH_DIR_NAME, trashNode);
        DIR_HANDLE_CACHE.set(INTERNAL_TRASH_DIR_NAME, trashHandle);
      } catch {}
    }
    updateScanProgress("", true);
    openTimer.step("scan");

    applyMediaFilterFromOptions();

    if (!silent) {
      updateBlockingLoaderOverlay(
        "Loading saved data...",
        "Reading saved tags, scores, and preferences...",
      );
      await waitForBusyOverlayPaint();
    }
    try {
      if (!ok) {
        WS.meta.storageMode = "none";
        WS.meta.storageKey = String(computeWorkspaceSeed() >>> 0);
        metaInitForCurrentWorkspace();
        showStatusMessage(
          "Local Gallery can't open this library's data folder (.local-gallery), so tags, scores and settings won't be saved. Check the folder isn't locked, then refresh the app (Tab menu, last row).",
          "",
          { force: true },
        );
      } else {
        WS.meta.storageKey = String(computeWorkspaceSeed() >>> 0);
        await metaInitForCurrentWorkspaceFs({
          loadHeavyLogs: true,
        });
        if (WS.meta.saveTimer) {
          clearTimeout(WS.meta.saveTimer);
          WS.meta.saveTimer = null;
        }
        if (WS.meta.dirtyDocIds && WS.meta.dirtyDocIds.size) metaScheduleSave();
      }
    } finally {
      if (!silent) hideBlockingLoaderOverlay();
    }
    applyMediaFilterFromOptions();
    openTimer.step("savedData");

    await finalizeAspectRatiosAndStorageForLoadedWorkspace();
    finalizeFolderAltsForWorkspace();
    openTimer.step("aspectAndAlts");

    if (!silent) {
      showBlockingLoaderOverlay("Preparing folder view...", "Building folder statistics...");
      await waitForBusyOverlayPaint();
    }
    try {
      rebuildDirectoryDerivedIndex();
    } finally {
      if (!silent) hideBlockingLoaderOverlay();
    }
    openTimer.step("counts");

    if (!silent) {
      updateBlockingLoaderOverlay("Preparing folder view...", "Preparing root navigation...");
      await waitForBusyOverlayPaint();
    }
    WS.view.randomSeed = computeWorkspaceSeed();
    WS.view.randomFolderCache = new Map();

    if (preservedState) {
      // Same-root rebuild: put the panes back exactly where they were instead
      // of landing on the root's first item.
      restoreRefreshViewState(preservedState.view);
      WS.nav.dirNode =
        WS.dirByPath.get(preservedState.dirPath || "") || WS.root;
    } else {
      WS.nav.dirNode = WS.root;
      // Open one level "above root" so the root's folders are shown in the
      // preview grid (mirrors leaveDirectory()'s at-root behaviour) instead of
      // descending into the first child.
      WS.view.aboveRootView = showRootViewEnabled();
    }
    syncActivePaneWithLayout();
    syncBulkSelectionForCurrentDir();
    syncFavoritesUi();
    syncTagUiForCurrentDir();

    if (!silent) {
      updateBlockingLoaderOverlay("Preparing folder view...", "Building folder and file rows...");
      await waitForBusyOverlayPaint();
    }
    if (
      preservedState &&
      (WS.view.dirSearchPinned || String(WS.view.dirSearchQuery || "").trim())
    ) {
      computeDirectorySearchResults();
    }
    rebuildDirectoriesEntries();
    if (preservedState) {
      const restoredIdx = restoreRefreshSelection(preservedState.entryKey);
      WS.nav.selectedIndex = findNearestSelectableIndex(restoredIdx, 1);
    } else {
      WS.nav.selectedIndex = 0;
      WS.nav.selectedIndex = findNearestSelectableIndex(WS.nav.selectedIndex, 1);
    }
    // Restore the exact previewed location when it still exists; only fall back
    // to deriving it from the selection when the captured target is gone (e.g.
    // the previewed folder is the one just sent to storage). This keeps a
    // storage toggle / refresh from teleporting the preview.
    if (
      !(
        preservedState &&
        applyCapturedPreviewStateAfterRebuild(preservedState.previewState)
      )
    ) {
      syncPreviewToSelection({ force: true });
    }
    applySessionResumeView();
    openTimer.step("navigation");

    if (!silent) {
      await prepareNavigationSnapshot(
        currentNavigationSnapshot(),
        "Preparing directory view...",
        { keepBusyOverlay: true },
      );
    }
    // silent startup skips the prepare snapshot (which shows busy) for instant open;
    // thumbnails are primed at the end of build anyway.

    if (!silent) {
      updateBlockingLoaderOverlay("Rendering folder view...", "Populating files and preview panes...");
      await waitForBusyOverlayPaint();
    }
    openTimer.step("navigationSnapshot");
    renderDirectoriesPane();
    renderPreviewPane(true);
    cancelPendingSelectedDirectoryRerender();
    syncButtons();
    openTimer.step("render");
    kickVideoThumbsForPreview();
    kickImageThumbsForPreview();
    scheduleWorkspaceNavigationWarm(WS.root, 1000);
    startVideoThumbWarm();
    syncMetaButtons();
    initDirHistory();
    scheduleWorkspaceCacheWarm();
    if (catalogCheck) scheduleCatalogCheck(catalogCheck, buildToken);
    openTimer.step("finish");
    openTimer.finish({
      folders: WS.dirByPath.size,
      files: WS.fileById.size,
      silent,
      fromCatalog: !!catalogCheck,
    });
  } finally {
    if (!silent) {
      releaseBusyOverlayHold({ hide: true });
    } else {
      hideBusyOverlay(true);
    }
    // Kick the passive thumbnail loader now the panes have their final size, so
    // thumbnails start loading on startup without needing a navigation nudge.
    scheduleInitialThumbnailPrime();
  }
}

/* The catalog (electron/library-scan.js). At launch the library is drawn from
   the last whole-library reading saved on disk, so the root is up before the
   library has been read. Shortly after, the library is read again in the
   background (the page stays free while the main process reads); if anything
   changed on disk since the catalog was saved, the library is rebuilt from the
   new reading in place, keeping where you are, exactly as a refresh does.
   Any later rebuild (refresh, a change on disk the app made) reads the disk
   and saves a new catalog. */
// Off: the library is read from the disk at every launch and no catalog is
// read or saved (for comparing the two).
const LIBRARY_CATALOG_ON = false;
let WORKSPACE_BUILD_TOKEN = 0;
const catalogLog = (...args) => {
  if (typeof debugModeLog === "function") debugModeLog(...args);
};
const CATALOG_CHECK_DELAY_MS = 2500;

function scheduleCatalogCheck(check, buildToken) {
  setTimeout(async () => {
    if (buildToken !== WORKSPACE_BUILD_TOKEN) return;
    let fresh = null;
    try {
      fresh = await check.rootHandle.scanTreeIntoCatalog(check.scanOpts, check.stamp);
    } catch (err) {
      catalogLog("open", "catalog check failed", String(err && err.message ? err.message : err));
      return;
    }
    if (!fresh || fresh.same || !fresh.listingText) {
      catalogLog("open", "catalog matches the disk");
      return;
    }
    // Something else was built meanwhile (a refresh, another library): it read
    // the disk itself.
    if (buildToken !== WORKSPACE_BUILD_TOKEN) return;
    let listing = null;
    try {
      listing = JSON.parse(fresh.listingText);
    } catch {
      return;
    }
    catalogLog("open", "library changed on disk since the catalog; rebuilding");
    await buildWorkspaceFromDirectoryHandle(check.rootHandle, { silent: true, listing });
  }, CATALOG_CHECK_DELAY_MS);
}

// Names sort the way Finder sorts them (numbers by value, case ignored). One
// collator for the whole walk: localeCompare with options builds one per call.
const WORKSPACE_NAME_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

// Builds WS.root's tree and file records from scan_tree's single answer (see
// electron/library-scan.js). Gives the same tree, in the same order, with the
// same records, as the folder-by-folder walk in buildWorkspaceFromDirectoryHandle.
function buildWorkspaceTreeFromListing(rootHandle, listing, stats) {
  const dirs = (listing && listing.dirs) || {};
  const skipped = (listing && listing.skipped) || [];
  for (let i = 0; i < skipped.length; i++) noteHiddenFolderOnDisk(skipped[i]);
  const rootAbs = String(rootHandle._path || "");
  const byName = (a, b) => WORKSPACE_NAME_COLLATOR.compare(a, b);
  const byFirst = (a, b) => WORKSPACE_NAME_COLLATOR.compare(a[0], b[0]);
  const fill = (dirPath, dirNode) => {
    const entry = dirs[dirPath];
    if (!entry) return;
    stats.folders++;
    const childNames = (entry.d || []).slice().sort(byName);
    for (let i = 0; i < childNames.length; i++) {
      const name = childNames[i];
      const relPath = dirPath ? `${dirPath}/${name}` : name;
      const handle = new LgDirHandle(lgJoinPath(rootAbs, relPath), name);
      const child = makeDirNode(name, dirNode);
      child.path = normalizeDirPathValue(relPath);
      child.fsHandle = handle;
      child.loadState = "loaded";
      child.subtreeLoadState = "loaded";
      dirNode.childrenDirs.push(child);
      WS.dirByPath.set(child.path, child);
      DIR_HANDLE_CACHE.set(child.path, handle);
      fill(relPath, child);
    }
    const files = (entry.f || []).slice().sort(byFirst);
    stats.entries += childNames.length + files.length;
    for (let i = 0; i < files.length; i++) {
      const [name, size, mtimeMs] = files[i];
      stats.allFiles++;
      if (String(name || "")[0] === ".") continue;
      if (!isImageName(name) && !isVideoName(name) && !isMarkdownName(name)) continue;
      const relPath = normalizeWorkspaceRelPath(dirPath ? `${dirPath}/${name}` : name);
      const file = lgFileFor(lgJoinPath(rootAbs, relPath), name, {
        size,
        mtime_ms: mtimeMs,
      });
      const desc = fileDescriptorFromFile(file, relPath);
      if (!desc || WS.fileById.has(desc.id)) continue;
      WS.fileById.set(desc.id, {
        id: desc.id,
        file,
        name: desc.name,
        relPath: desc.relPath,
        dirPath: desc.dirPath,
        ext: desc.ext,
        type: desc.type,
        size: desc.size,
        lastModified: desc.lastModified,
        url: null,
        thumbUrl: null,
        videoThumbUrl: null,
        indices: null,
        thumbMode: null,
        videoThumbMode: null,
        nativePath: getNativePathForFile(file),
        aspectRatio: desc.aspectRatio,
        aspectRatioBucket: desc.aspectRatioBucket || "",
      });
      dirNode.childrenFiles.push(desc.id);
      stats.mediaFiles++;
    }
    dirNode.loadState = "loaded";
    dirNode.subtreeLoadState = "loaded";
  };
  fill("", WS.root);
}

// Caches the first screen does not need (every Tag's folders, every folder's
// lead picture) are filled after it has been drawn, not before: each walks the
// whole library, and anything that needs one sooner fills it on demand.
let WORKSPACE_CACHE_WARM_TIMER = 0;
function scheduleWorkspaceCacheWarm() {
  if (WORKSPACE_CACHE_WARM_TIMER) clearTimeout(WORKSPACE_CACHE_WARM_TIMER);
  const root = WS.root;
  WORKSPACE_CACHE_WARM_TIMER = setTimeout(() => {
    WORKSPACE_CACHE_WARM_TIMER = 0;
    if (!root || WS.root !== root) return;
    try {
      primeTagDerivedCachesForDir(root);
    } catch {}
    try {
      primeDirectoryNavManifests(root);
    } catch {}
  }, 1500);
}

// The last reading of the library (scan_tree's answer), kept so hiding or
// unhiding a folder does not read the whole library from disk again: hiding
// drops the folder from it, unhiding reads just that folder. A refresh, or
// opening the library, always reads everything.
let LAST_LIBRARY_LISTING = null;

async function listingAfterHiddenChange(rootHandle, skipPaths) {
  const last = LAST_LIBRARY_LISTING;
  if (!last || last.rootPath !== String(rootHandle._path || "")) return null;
  const prev = last.listing;
  const dirs = Object.assign(Object.create(null), prev.dirs);
  const skip = new Set(skipPaths);
  const wasSkipped = new Set(prev.skipped || []);
  const parentOf = (p) => {
    const i = p.lastIndexOf("/");
    return i >= 0 ? p.slice(0, i) : "";
  };
  const nameOf = (p) => p.slice(p.lastIndexOf("/") + 1);
  const isUnder = (p, top) => p === top || p.startsWith(top + "/");
  const skipped = [];
  // Newly hidden: drop the folder and everything in it.
  for (const path of skip) {
    if (wasSkipped.has(path)) {
      // Still hidden; listed only while its parent is still read.
      if (dirs[parentOf(path)]) skipped.push(path);
      continue;
    }
    const parent = dirs[parentOf(path)];
    if (!parent || !dirs[path]) continue; // inside another hidden folder, or gone
    dirs[parentOf(path)] = { d: parent.d.filter((n) => n !== nameOf(path)), f: parent.f };
    for (const key of Object.keys(dirs)) if (isUnder(key, path)) delete dirs[key];
    skipped.push(path);
  }
  // Newly unhidden: read just that folder (minus anything hidden inside it).
  for (const path of wasSkipped) {
    if (skip.has(path)) continue;
    const parentPath = parentOf(path);
    const parent = dirs[parentPath];
    if (!parent) continue; // its parent is hidden now
    let sub;
    try {
      sub = await new LgDirHandle(lgJoinPath(rootHandle._path, path)).scanTree({
        skip: skipPaths
          .filter((p) => p !== path && isUnder(p, path))
          .map((p) => p.slice(path.length + 1)),
      });
    } catch {
      continue; // gone from disk
    }
    for (const key of Object.keys(sub.dirs)) {
      dirs[key ? `${path}/${key}` : path] = sub.dirs[key];
    }
    for (const rel of sub.skipped || []) skipped.push(`${path}/${rel}`);
    if (!parent.d.includes(nameOf(path))) {
      dirs[parentPath] = { d: parent.d.concat([nameOf(path)]), f: parent.f };
    }
  }
  return { dirs, skipped };
}
