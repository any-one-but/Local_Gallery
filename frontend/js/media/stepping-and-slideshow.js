/* Stepping and slideshow
   Stepping through an open folder's files, the slideshow, and the cursor
   that hides when the mouse rests. */

/* =========================================================
       Image thumbnails (lazy) for Preview Pane
       ========================================================= */

/* =========================================================
       Gallery Mode (Overlay)
       - Rotated control model:
         Up/Down = previous/next item
         Left/Right = leave/enter directory
       - Nav buttons now represent Left/Right directory actions
       ========================================================= */

function buildViewerItemsForDir(dirNode) {
  const items = [];
  if (!dirNode) return items;
  const usePreviewContextItems =
    WS.preview &&
    WS.preview.kind === "file" &&
    WS.preview.dirNode === dirNode;
  if (usePreviewContextItems) {
    const previewEntries = getPreviewFolderAndFileEntries(dirNode, {
      includeFiles: true,
      useCurrentViewEntries: true,
    });
    const folderEntries = Array.isArray(previewEntries.folderEntries)
      ? previewEntries.folderEntries
      : [];
    const fileIds = Array.isArray(previewEntries.fileIds)
      ? previewEntries.fileIds
      : [];
    for (let i = 0; i < folderEntries.length; i++) {
      const entry = folderEntries[i];
      if (!entry) continue;
      if (entry.kind === "dir" && entry.node) {
        items.push({ isFolder: true, dirNode: entry.node });
        continue;
      }
      if (entry.kind === "tag") {
        const tagNode = makeTagPreviewNode(entry);
        if (tagNode) items.push({ isFolder: true, dirNode: tagNode });
      }
    }
    for (let i = 0; i < fileIds.length; i++)
      items.push({ isFolder: false, id: fileIds[i] });
    return items;
  }

  const dirs = getChildDirsForNode(dirNode);
  for (const d of dirs) items.push({ isFolder: true, dirNode: d });

  const ids = getOrderedFileIdsForDir(dirNode);
  for (const id of ids) items.push({ isFolder: false, id });

  return items;
}

/* ===== Slideshow ===== */
// Basics -> Slideshow and Duration. While it is on, an open image stays on
// screen for the duration and an open video plays to its end; then the app
// steps to the next file, exactly as the next key would (across Sets too). Slideshow duration: Cycle turns the Slideshow
// toggle into a cycler: Off, then each duration, then Off. On/off lives in
// WS.view only, so a launch, a refresh or any reset turns it off.
//
// One timer checks ten times a second rather than one timeout per item, so
// nothing has to tell it the file changed: whatever moves to another file (a
// key, a jump, the slideshow itself) restarts that file's full duration, and
// a video's end is only noted, so the step after it waits the same way. Time
// does not run while there is no open file, a menu is up, the lock screen
// is showing, the panic screen is on or a text field has the caret.
const SLIDESHOW_SECONDS = Object.freeze([1, 3, 5, 10, 20]);
const SLIDESHOW_DURATION_CYCLE = Object.freeze(
  SLIDESHOW_SECONDS.map((n) => ({ value: String(n), label: `${n} sec` })).concat(
    [{ value: "cycle", label: "Cycle" }],
  ),
);
const SLIDESHOW_MODE_CYCLE = Object.freeze(
  [{ value: "0", label: "Off" }].concat(
    SLIDESHOW_SECONDS.map((n) => ({ value: String(n), label: `${n} sec` })),
  ),
);
const SLIDESHOW_TICK_MS = 100;
const SLIDESHOW_CLOCK = { fileKey: "", shownAt: 0, videoEndedKey: "" };

function slideshowDurationSetting() {
  const opt = WS.meta && WS.meta.options ? WS.meta.options : null;
  return normalizeSlideshowDurationValue(opt && opt.slideshowDuration);
}

function slideshowCycleMode() {
  return slideshowDurationSetting() === "cycle";
}

function slideshowSecondsLabel(seconds) {
  return seconds > 0 ? `${seconds} sec` : "Off";
}

function slideshowOpenFileKey() {
  if (WS.preview && WS.preview.kind === "file" && WS.preview.fileId)
    return `preview:${WS.preview.fileId}`;
  return "";
}

function slideshowOpenFileIsVideo() {
  let id = "";
  if (WS.preview && WS.preview.kind === "file") {
    id = String(WS.preview.fileId || "");
  }
  const rec = id ? WS.fileById.get(id) : null;
  return !!(rec && rec.type === "video");
}

// A video's `ended` (set in both video render paths while the slideshow runs,
// and by syncSlideshowVideos when it starts mid-video).
function slideshowNoteVideoEnded() {
  if (!WS.view.slideshowActive) return;
  SLIDESHOW_CLOCK.videoEndedKey = slideshowOpenFileKey();
}

function slideshowIsPaused() {
  if (BANIC_ACTIVE) return true;
  if (typeof lockScreenIsOpen === "function" && lockScreenIsOpen()) return true;
  if (document.querySelector(".dropdownMenu.open")) return true;
  if (variationsIsOpen()) return true;
  if (isTextInputTarget(document.activeElement)) return true;
  return false;
}

function slideshowStepToNextFile() {
  // The open file in the preview pane: the same step the next key takes.
  if (handleClosedFilePaneNavigationAction("selectRight")) return true;
  return handlePreviewPaneAction("selectRight", true);
}

function slideshowTick() {
  if (!WS.view.slideshowActive || !(WS.view.slideshowSeconds > 0)) return;
  const now = performance.now();
  const key = slideshowOpenFileKey();
  if (key !== SLIDESHOW_CLOCK.fileKey) SLIDESHOW_CLOCK.videoEndedKey = "";
  if (!key || slideshowIsPaused() || key !== SLIDESHOW_CLOCK.fileKey) {
    // Nothing to time, or a different file: its clock starts now.
    SLIDESHOW_CLOCK.fileKey = key;
    SLIDESHOW_CLOCK.shownAt = now;
    return;
  }
  if (slideshowOpenFileIsVideo()) {
    // No duration for a video: it moves on once it has played to its end.
    if (SLIDESHOW_CLOCK.videoEndedKey !== key) return;
  } else if (now - SLIDESHOW_CLOCK.shownAt < WS.view.slideshowSeconds * 1000) {
    return;
  }
  SLIDESHOW_CLOCK.videoEndedKey = "";
  try {
    slideshowStepToNextFile();
  } catch (err) {
    debugModeLog("error", `Slideshow step failed: ${err && err.message}`);
  }
  // The file just stepped to starts its duration now, not on the next tick.
  SLIDESHOW_CLOCK.fileKey = slideshowOpenFileKey();
  SLIDESHOW_CLOCK.shownAt = performance.now();
}

// A video already on screen when the slideshow starts or stops: while it runs
// a video does not loop, so it can end; afterwards it goes back to the video
// end behaviour (a "next" video steps on its next render, as before).
function syncSlideshowVideos() {
  const on = !!WS.view.slideshowActive;
  for (const vid of [previewVideoEl]) {
    if (!vid) continue;
    vid.loop = on ? false : videoEndBehavior() === "loop";
    if (on) vid.onended = slideshowNoteVideoEnded;
  }
}

function stopSlideshow() {
  const wasActive = WS.view.slideshowActive;
  WS.view.slideshowActive = false;
  WS.view.slideshowSeconds = 0;
  SLIDESHOW_CLOCK.videoEndedKey = "";
  if (WS.view.slideshowTimer) {
    clearInterval(WS.view.slideshowTimer);
    WS.view.slideshowTimer = null;
  }
  if (wasActive) syncSlideshowVideos();
}

function startSlideshow(seconds) {
  const n = Number(seconds) | 0;
  if (!(n > 0)) {
    stopSlideshow();
    return;
  }
  if (WS.view.slideshowTimer) clearInterval(WS.view.slideshowTimer);
  WS.view.slideshowActive = true;
  WS.view.slideshowSeconds = n;
  // The file on screen gets the whole new duration from now.
  SLIDESHOW_CLOCK.fileKey = slideshowOpenFileKey();
  SLIDESHOW_CLOCK.shownAt = performance.now();
  WS.view.slideshowTimer = setInterval(slideshowTick, SLIDESHOW_TICK_MS);
  syncSlideshowVideos();
}

function setSlideshowSeconds(seconds) {
  const n = Number(seconds) | 0;
  if (n > 0) startSlideshow(n);
  else stopSlideshow();
  showSlideshowMessage(`Slideshow: ${slideshowSecondsLabel(WS.view.slideshowSeconds)}`);
  return true;
}

// The Slideshow toggle (Basics, and the bindable "slideshow" control): on/off
// at the chosen duration, or under Cycle the next of Off, 1, 3, 5, 10, 20 sec.
function toggleSlideshow() {
  if (slideshowCycleMode()) {
    const current = WS.view.slideshowActive ? WS.view.slideshowSeconds : 0;
    const at = SLIDESHOW_SECONDS.indexOf(current);
    return setSlideshowSeconds(
      at + 1 < SLIDESHOW_SECONDS.length ? SLIDESHOW_SECONDS[at + 1] : 0,
    );
  }
  if (WS.view.slideshowActive) return setSlideshowSeconds(0);
  return setSlideshowSeconds(Number(slideshowDurationSetting()));
}

// Basics -> Slideshow duration. A running slideshow carries on at the new duration;
// switching to Cycle keeps it at the duration it was running at.
function setSlideshowDuration(value) {
  const next = normalizeSlideshowDurationValue(value);
  setOptionValue("slideshowDuration", next);
  if (WS.view.slideshowActive && next !== "cycle") startSlideshow(Number(next));
  showStatusMessage(
    `Slideshow duration: ${labelForCycleValue(SLIDESHOW_DURATION_CYCLE, next)}`,
  );
  return true;
}

function showGlobalCursor() {
  document.body.classList.remove("cursor-hidden");
}

// Variations is its own sub-app, worked with the mouse: the cursor never
// hides while it is open.
function hideGlobalCursor() {
  if (typeof variationsIsOpen === "function" && variationsIsOpen()) return;
  // The video overlay keeps the cursor while it is up; they go together.
  if (typeof videoOverlayKeepsCursor === "function" && videoOverlayKeepsCursor()) return;
  document.body.classList.add("cursor-hidden");
}

/* With media open the cursor goes fast and stays gone (Jo, 2026-12-09): it
   hides 0.6 s after the last move, at once on a scroll or a key, and a hidden
   cursor comes back only for a real move -- 24px of travel, 140px within 1.5 s
   of a scroll or a key, so a hand resting on the trackpad while scrolling
   never brings it back. Elsewhere it hides after 2 s, as before. */
const CURSOR_MEDIA_HIDE_MS = 600;
const CURSOR_MEDIA_QUIET_MS = 1500;
const CURSOR_MEDIA = { quietUntil: 0, travel: 0, lastX: null, lastY: null, lastAt: 0 };

function cursorMediaIsOpen() {
  if (!WS.preview || WS.preview.kind !== "file") return false;
  if (document.querySelector(".dropdownMenu.open")) return false;
  if (typeof topPanelIsOpen === "function" && topPanelIsOpen()) return false;
  if (typeof variationsIsOpen === "function" && variationsIsOpen()) return false;
  return true;
}

function cursorMediaHideNow() {
  if (!cursorMediaIsOpen()) return;
  if (globalCursorHideTimer) clearTimeout(globalCursorHideTimer);
  globalCursorHideTimer = null;
  CURSOR_MEDIA.quietUntil = performance.now() + CURSOR_MEDIA_QUIET_MS;
  CURSOR_MEDIA.travel = 0;
  hideGlobalCursor();
}

function resetGlobalCursorHideTimer(e) {
  if (cursorMediaIsOpen() && e && document.body.classList.contains("cursor-hidden")) {
    const now = performance.now();
    const x = Number(e.clientX) || 0;
    const y = Number(e.clientY) || 0;
    if (CURSOR_MEDIA.lastX == null || now - CURSOR_MEDIA.lastAt > 300) CURSOR_MEDIA.travel = 0;
    else CURSOR_MEDIA.travel += Math.hypot(x - CURSOR_MEDIA.lastX, y - CURSOR_MEDIA.lastY);
    CURSOR_MEDIA.lastX = x;
    CURSOR_MEDIA.lastY = y;
    CURSOR_MEDIA.lastAt = now;
    const needed = now < CURSOR_MEDIA.quietUntil ? 140 : 24;
    if (CURSOR_MEDIA.travel < needed) return;
  }
  CURSOR_MEDIA.travel = 0;
  showGlobalCursor();
  if (globalCursorHideTimer) {
    clearTimeout(globalCursorHideTimer);
    globalCursorHideTimer = null;
  }
  // Checked every 0.6 s, so media opened after the last move (by a click)
  // still hides the cursor fast.
  const movedAt = performance.now();
  const check = () => {
    const idle = performance.now() - movedAt;
    if (cursorMediaIsOpen() || idle >= 2000) {
      globalCursorHideTimer = null;
      hideGlobalCursor();
      return;
    }
    globalCursorHideTimer = setTimeout(check, Math.min(CURSOR_MEDIA_HIDE_MS, 2000 - idle));
  };
  globalCursorHideTimer = setTimeout(check, CURSOR_MEDIA_HIDE_MS);
}

document.addEventListener("mousemove", resetGlobalCursorHideTimer, {
  passive: true,
});
window.addEventListener("wheel", cursorMediaHideNow, { capture: true, passive: true });
window.addEventListener("keydown", cursorMediaHideNow, true);
resetGlobalCursorHideTimer();

function findFirstFileIndex(items) {
  for (let i = 0; i < items.length; i++) if (!items[i].isFolder) return i;
  return -1;
}

function findLastFileIndex(items) {
  for (let i = items.length - 1; i >= 0; i--) if (!items[i].isFolder) return i;
  return -1;
}

function moveToNextDirectoryFile() {
  if (!viewerDirNode) return false;
  const originalDir = viewerDirNode;

  const siblingDirs = getVisibleSiblingDirsForSlide(viewerDirNode);
  const idx = siblingDirs.indexOf(viewerDirNode);
  if (idx === -1) return false;

  for (let s = idx + 1; s < siblingDirs.length; s++) {
    const dir = siblingDirs[s];
    viewerDirNode = dir;
    viewerItems = buildViewerItemsForDir(viewerDirNode);
    if (!viewerItems.length) continue;

    const firstFileIndex = findFirstFileIndex(viewerItems);
    if (firstFileIndex === -1) continue;

    viewerIndex = firstFileIndex;
    syncDirectoriesToViewerState();
    return true;
  }

  viewerDirNode = originalDir;
  viewerItems = buildViewerItemsForDir(viewerDirNode);
  return false;
}

function moveToPrevDirectoryFile() {
  if (!viewerDirNode) return false;
  const originalDir = viewerDirNode;

  const siblingDirs = getVisibleSiblingDirsForSlide(viewerDirNode);
  const idx = siblingDirs.indexOf(viewerDirNode);
  if (idx === -1) return false;

  for (let s = idx - 1; s >= 0; s--) {
    const dir = siblingDirs[s];
    viewerDirNode = dir;
    viewerItems = buildViewerItemsForDir(viewerDirNode);
    if (!viewerItems.length) continue;

    const lastFileIndex = findLastFileIndex(viewerItems);
    if (lastFileIndex === -1) continue;

    viewerIndex = lastFileIndex;
    syncDirectoriesToViewerState();
    return true;
  }

  viewerDirNode = originalDir;
  viewerItems = buildViewerItemsForDir(viewerDirNode);
  return false;
}

function moveToPrevDirectoryFirstFile() {
  if (!viewerDirNode) return false;
  const originalDir = viewerDirNode;

  const siblingDirs = getVisibleSiblingDirsForSlide(viewerDirNode);
  const idx = siblingDirs.indexOf(viewerDirNode);
  if (idx === -1) return false;

  for (let s = idx - 1; s >= 0; s--) {
    const dir = siblingDirs[s];
    viewerDirNode = dir;
    viewerItems = buildViewerItemsForDir(viewerDirNode);
    if (!viewerItems.length) continue;

    const firstFileIndex = findFirstFileIndex(viewerItems);
    if (firstFileIndex === -1) continue;

    viewerIndex = firstFileIndex;
    syncDirectoriesToViewerState();
    return true;
  }

  viewerDirNode = originalDir;
  viewerItems = buildViewerItemsForDir(viewerDirNode);
  return false;
}

function viewerStepMediaOnly(delta) {
  normalizeViewerStateForCurrentFilters();
  if (!viewerItems.length) return false;
  const direction = delta < 0 ? -1 : 1;
  const prevDir = viewerDirNode;
  const prevIdx = viewerIndex;
  const behavior = normalizeFolderBehavior(WS.view.folderBehavior, "slide");

  let i = viewerIndex + direction;
  while (i >= 0 && i < viewerItems.length) {
    const item = viewerItems[i];
    if (item && !item.isFolder) {
      viewerIndex = i;
      syncDirectoriesToViewerState();
      return !(prevDir === viewerDirNode && prevIdx === viewerIndex);
    }
    i += direction;
  }

  if (behavior === "slide") {
    return direction > 0 ? moveToNextDirectoryFile() : moveToPrevDirectoryFile();
  }

  return false;
}

function viewerStep(delta) {
  normalizeViewerStateForCurrentFilters();
  if (!viewerItems.length) return false;
  const n = viewerItems.length;
  const prevDir = viewerDirNode;
  const prevIdx = viewerIndex;
  const behavior = normalizeFolderBehavior(WS.view.folderBehavior, "slide");

  let i = viewerIndex + delta;

  if (behavior === "slide") {
    if (i < 0) {
      if (!moveToPrevDirectoryFile()) return false;
      return true;
    }
    if (i >= n) {
      if (!moveToNextDirectoryFile()) return false;
      return true;
    }

    viewerIndex = i;
    syncDirectoriesToViewerState();
    return !(prevDir === viewerDirNode && prevIdx === viewerIndex);
  }

  if (i < 0) i = 0;
  if (i >= n) i = n - 1;

  viewerIndex = i;
  syncDirectoriesToViewerState();
  return !(prevDir === viewerDirNode && prevIdx === viewerIndex);
}

function viewerJumpRelative(delta) {
  if (!viewerItems.length) return;
  const step = delta > 0 ? 1 : -1;
  let remaining = Math.abs(delta);
  while (remaining > 0) {
    const moved = viewerStep(step);
    if (!moved) break;
    remaining--;
  }
}

function viewerJumpToNextFolderFirstFile() {
  if (!viewerDirNode) return;
  moveToNextDirectoryFile();
}

function viewerJumpToPrevFolderFirstFile() {
  if (!viewerDirNode) return;
  moveToPrevDirectoryFirstFile();
}

function getActiveMediaVideos() {
  if (ACTIVE_MEDIA_SURFACE === "preview")
    return previewVideoEl && previewVideoEl.style.display !== "none"
      ? [previewVideoEl]
      : [];
  return [];
}

