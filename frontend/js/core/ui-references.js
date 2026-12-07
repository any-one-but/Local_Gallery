/* UI references
   Element lookups, pane widths, the dividers and the transient UI state shared
   across the app. getQuadPlaybackSlots is here because setupDivider needs it
   at load; the preview ResizeObserver is set up in boot.js. */

/* =========================================================
       UI references
       ========================================================= */

const $ = (id) => document.getElementById(id);

// Title Pane
const refreshBtn = $("refreshBtn");
const titleLabel = $("titleLabel");
const titleInfo = $("titleInfo");

// Menu Overlay


const keybindHelpOverlayEl = $("keybindHelpOverlay");
const keybindHelpCloseBtn = $("keybindHelpCloseBtn");

let keybindHelpPreviousFocusEl = null;

function keybindHelpIsOpen() {
  return !!(
    keybindHelpOverlayEl && keybindHelpOverlayEl.classList.contains("active")
  );
}

function hideKeybindHelpOverlay() {
  if (!keybindHelpOverlayEl) return false;
  const wasOpen = keybindHelpIsOpen();
  keybindHelpOverlayEl.classList.remove("active");
  keybindHelpOverlayEl.setAttribute("aria-hidden", "true");
  if (wasOpen && keybindHelpPreviousFocusEl?.isConnected) {
    try {
      keybindHelpPreviousFocusEl.focus();
    } catch {}
  }
  keybindHelpPreviousFocusEl = null;
  return wasOpen;
}

if (keybindHelpCloseBtn) {
  keybindHelpCloseBtn.addEventListener("click", () => {
    hideKeybindHelpOverlay();
  });
}
if (keybindHelpOverlayEl) {
  keybindHelpOverlayEl.addEventListener("click", (e) => {
    if (e.target === keybindHelpOverlayEl) hideKeybindHelpOverlay();
  });
}

// A resize can arrive while the page's later scripts are still loading (the
// window going full screen at launch); everything below lives in them.
window.addEventListener("resize", () => {
  if (document.readyState === "loading") return;
  refreshPreviewGridTracks();
  refreshFitInsidePreviewGrids();
  scheduleGridModeCardSizing();
  updateGridModeListTopInset();
  scheduleDirectoriesVirtualViewportRefresh();
  schedulePreviewVirtualGridRefresh();
  scheduleThumbnailDemandRefresh();
});

// List Pane
const directoriesListEl = $("directoriesList");
const directoriesHeader = $("directoriesHeader");
const favoritesBtn = $("favoritesBtn");
const hiddenBtn = $("hiddenBtn");
const directoriesTagsRowEl = $("directoriesTagsRow");
const directoriesActionRowEl = $("directoriesActionRow");
const directoriesSelectAllBtn = $("directoriesSelectAllBtn");
const directoriesActionMenuEl = $("directoriesActionMenu");
const directoriesBulkRowEl = $("directoriesBulkRow");
const directoriesSearchInput = $("directoriesSearchInput");
const directoriesSearchClearBtn = $("directoriesSearchClearBtn");
const tagActionMenuEl = $("tagActionMenu");
if (tagActionMenuEl) {
  if (tagActionMenuEl.parentElement !== document.body) {
    document.body.appendChild(tagActionMenuEl);
  }
  tagActionMenuEl.addEventListener("click", (e) => e.stopPropagation());
}
const dirBackBtn = $("dirBackBtn");
const dirForwardBtn = $("dirForwardBtn");
const dirUpBtn = $("dirUpBtn");
const busyOverlay = $("busyOverlay");
const busyLabel = $("busyLabel");
const busyDetail = $("busyDetail");

const itemsPill = $("itemsPill");
const previewPane = $("previewPane");
const previewContentEl = $("previewContent");
const previewMainStackEl = $("previewMainStack");
const previewBodyEl = $("previewBody");
const previewActionMenuEl = $("previewActionMenu");
const appActionMenuEl = $("appActionMenu");
const controlPane = $("controlPane");
const controlPrevItemBtn = $("controlPrevItemBtn");
const controlSkipBackBtn = $("controlSkipBackBtn");
const controlPlayPauseBtn = $("controlPlayPauseBtn");
const controlSkipForwardBtn = $("controlSkipForwardBtn");
const controlNextItemBtn = $("controlNextItemBtn");
const controlMuteBtn = $("controlMuteBtn");
const controlProgressRange = $("controlProgressRange");
const controlTimecode = $("controlTimecode");
if (previewActionMenuEl) {
  previewActionMenuEl.addEventListener("click", (e) => e.stopPropagation());
}
if (appActionMenuEl) {
  if (appActionMenuEl.parentElement !== document.body) {
    document.body.appendChild(appActionMenuEl);
  }
  appActionMenuEl.addEventListener("click", (e) => e.stopPropagation());
}
directoriesListEl.addEventListener("scroll", () => {
  if (WS.view.scrollBusyDirs) return;
  scheduleDirectoriesVirtualViewportRefresh();
  scheduleThumbnailDemandRefresh();
});

/* Gallery Mode (Overlay) */
const overlay = $("overlay");
const viewport = $("viewerViewport");
const closeBtn = $("closeBtn");
const filenameEl = $("filename");

const statusMessageEl = document.createElement("div");
statusMessageEl.id = "statusMessage";
overlay.appendChild(statusMessageEl);

const mainStatusMessageEl = document.createElement("div");
mainStatusMessageEl.id = "mainStatusMessage";
document.body.appendChild(mainStatusMessageEl);

const banicOverlayEl = document.createElement("div");
banicOverlayEl.id = "banicOverlay";
document.body.appendChild(banicOverlayEl);

let VIEWER_MODE = false;
let viewerDirNode = null;
let viewerItems = []; // { isFolder, dirNode } or { isFolder:false, id }
let viewerIndex = 0;
let VIEWER_LAYOUT_MODE = "single";
let VIEWER_SKIP_DIR_SYNC_ON_CLOSE = false;
let VIEWER_CLOSE_RESTORE_STATE = null;
let uiHideTimer = null;
let globalCursorHideTimer = null;

let viewerImgEl = null;
let viewerVideoEl = null;
let viewerFolderEl = null;
let viewerQuadGridEl = null;
let viewerQuadSlots = [];
let viewerTransitionCanvas = null;
let VIEWER_TRANSITION_TOKEN = 0;
let VIEWER_TRANSITION_HIDE_TIMER = 0;
let QUAD_PLAYBACK = { active: false, fileIds: [], activeId: "", muted: false };

function getQuadPlaybackSlots() {
  return Array.isArray(viewerQuadSlots) ? viewerQuadSlots : [];
}

let DIR_HANDLE_CACHE = new Map();

let previewViewportBox = null;
let previewImgEl = null;
let PREVIEW_IMAGE_SWAP_TOKEN = 0;
let PREVIEW_SUPPRESS_STALE_FRAME_ONCE = false;
let PREVIEW_STATE_RENDER_RAF = 0;
let PREVIEW_STATE_RENDER_FILE_ID = "";
let PREVIEW_FILE_OBJECT_PROMISES = new Map();
let PREVIEW_FILE_OBJECT_WARM_TIMER = 0;
let PREVIEW_FILE_OBJECT_WARM_TOKEN = 0;
let LOADED_THUMB_RELEASE_TIMER = 0;
let previewVideoEl = null;
let previewVideoTransitionCanvas = null;
let PREVIEW_VIDEO_TRANSITION_TOKEN = 0;
let PREVIEW_VIDEO_TRANSITION_HIDE_TIMER = 0;
let PREVIEW_VIDEO_POSTER_TIMER = 0;
let PREVIEW_VIDEO_POSTER_TOKEN = 0;
let previewFolderEl = null;
const CONTROL_PANE_AUTO_HIDE_MS = 1800;
let CONTROL_PANE_HIDE_TIMER = 0;
let CONTROL_PANE_HOVER = false;
let CONTROL_PANE_DRAGGING = false;
let CONTROL_PANE_DRAG_POINTER_ID = null;
let CONTROL_PANE_DRAG_OFFSET_X = 0;
let CONTROL_PANE_DRAG_OFFSET_Y = 0;
let CONTROL_PANE_SESSION_POSITION = null;
let CONTROL_PANE_ACTIVE_KEY = "";

// Divider setup: attach drag handlers and initialize position
(function setupDivider() {
  const appEl = document.getElementById("app");
  const divider = document.getElementById("divider");
  if (!appEl || !divider) return;

  let dragging = false;
  let activePointerId = null;

  function onMoveClientX(clientX) {
    const rect = appEl.getBoundingClientRect();
    const min = Math.max(180, Math.round(rect.width * 0.12));
    const max = Math.max(min + 50, rect.width - 200);
    let left = Math.min(Math.max(clientX - rect.left, min), max);
    const pct = left / rect.width;
    if (!WS.meta.options || typeof WS.meta.options !== "object")
      WS.meta.options = normalizeOptions(null);
    WS.meta.options.leftPaneWidthPct = pct;
    metaTrackDirtyDocIds([META_DOC_IDS.prefGeneral]);
    if (typeof metaScheduleSave === "function") metaScheduleSave();
    setDividerPositionFromPct(pct);
    refreshFitInsidePreviewGrids();
    refreshActivePreviewMediaLayout();
  }

  divider.addEventListener("pointerdown", (ev) => {
    if (!directoriesPaneOpenEnabled()) return;
    ev.preventDefault();
    dragging = true;
    activePointerId = ev.pointerId;
    try {
      divider.setPointerCapture(activePointerId);
    } catch (e) {}
  });

  document.addEventListener("pointermove", (ev) => {
    if (!dragging) return;
    onMoveClientX(ev.clientX);
  });

  document.addEventListener("pointerup", (ev) => {
    if (!dragging) return;
    dragging = false;
    try {
      divider.releasePointerCapture(activePointerId);
    } catch (e) {}
    activePointerId = null;
    if (typeof metaScheduleSave === "function") metaScheduleSave();
  });

  window.addEventListener("resize", () => {
    if (document.readyState === "loading") return;
    applyPaneDividerFromOptions();
    refreshFitInsidePreviewGrids();
    refreshActivePreviewMediaLayout();
  });

  // initial apply from saved options
  applyPaneDividerFromOptions();
  applyMediaFilterFromOptions();
})();


let MAIN_STATUS_TIMEOUT = null;
let WORKSPACE_REFRESH_IN_FLIGHT = false;

let ACTIVE_MEDIA_SURFACE = "none";
let CONTROL_PROGRESS_DRAGGING = false;
let PREVIEW_VIDEO_USER_PAUSE_FILE_ID = null;
const RESPONSIVE_VIDEO_SEEK_STATES = new WeakMap();

let PREVIEW_VIDEO_PAUSE = {
  active: false,
  fileId: null,
  time: 0,
  wasPlaying: false,
};

let VIDEO_CARRY = { active: false, fileId: null, time: 0, wasPlaying: false };

let PRELOAD_CACHE = new Map();

const BLACK_POSTER_URL =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='2' height='2'><rect width='2' height='2' fill='black'/></svg>";

let TAG_EDIT_PATH = null;
// When true, the single-folder tag edit (TAG_EDIT_PATH) was initiated from the
// preview pane and must render only there (never in the file pane), even when
// the same folder also appears in the file pane's current directory.
let TAG_EDIT_IN_PREVIEW = false;
let TAG_CONTEXT_MENU_STATE = null;
let PREVIEW_CONTEXT_MENU_STATE = null;
let APP_MENU_STATE = null;
// The app menu's on-screen position is fixed at open time and reused for every
// in-place rebuild, so activating an option never jumps the menu (a detached
// anchor would otherwise measure as 0,0 and fling it to the top-left corner).
let APP_MENU_DOCK_POS = null;
// When set, the app menu shows an "Are You Sure?" confirmation page instead of
// its normal contents. Holds { title, message, confirmLabel, danger, resolve }.
// showAppMenuConfirm() drives it; the Yes/No buttons settle the promise.
let APP_MENU_CONFIRM = null;
let APP_MENU_FILTER_EDIT_KEY = "";
// Controls submenu edit state: the control row whose Assign/Clear options are
// open, which of those two is focused (0 = Assign, 1 = Clear), and the control
// currently waiting for a captured key.
let APP_MENU_CONTROLS_EDIT_ID = "";
let APP_MENU_CONTROLS_EDIT_BTN = 0;
let APP_MENU_CONTROLS_CAPTURE_ID = "";
// WASD (move) + QE (open/exit) + the four folder steps + Tab (settings menu)
// are hard-coded: non-editable, left out of Controls (the hold-[ page lists
// them), and their keys can't be assigned to anything else.
const APP_MENU_CONTROLS_HARDCODED_IDS = Object.freeze([
  "selectUp",
  "selectLeft",
  "selectDown",
  "selectRight",
  "leaveDir",
  "enterDir",
  "prevFolder",
  "nextFolder",
  "prevRootFolder",
  "nextRootFolder",
  "settingsMenu",
  "keyHelp",
  "openAppMenu",
]);
const APP_MENU_CONTROLS_HARDCODED_SET = new Set(APP_MENU_CONTROLS_HARDCODED_IDS);
const APP_MENU_SETTINGS_CONTROL_BINDING = Object.freeze({
  id: "settingsMenu",
  label: "Settings menu",
  hint: "Toggle the settings menu.",
  section: "folderActions",
  key: "Tab",
});
const APP_MENU_KEY_HELP_CONTROL_BINDING = Object.freeze({
  id: "keyHelp",
  label: "Show all controls (hold)",
  hint: "Hold to list every control; press ] while holding to open Controls.",
  section: "folderActions",
  key: "[",
});
const APP_MENU_DEBUG_CONTROL_BINDING = Object.freeze({
  id: "debugMode",
  label: "Debug mode",
  hint: "Show the debug panel; \u2325` copies a report for a coding agent.",
  section: "folderActions",
  key: "`",
});
let APP_MENU_PRESET_RENAME_STATE = null;
let APP_MENU_PRESET_DELETE_CONFIRM_ID = "";
let SCORE_HISTORY_DAY_MENU_STATE = null;
let DAILY_JOURNAL_STATE = null;
let TAG_ENTRY_RENAME_STATE = null;
let BULK_TAG_PLACEHOLDER = null;
let PREVIEW_BULK_TAG_EDIT = null;
let RENAME_EDIT_PATH = null;
let RENAME_EDIT_FILE_ID = null;
let RENAME_BUSY = false;

let PREVIEW_MEDIA_LAYOUT_RAF = 0;
let BANIC_ACTIVE = false;
let BANIC_STATE = {
  preview: null,
  viewer: null,
  quad: [],
};
// Panic mode must survive a WebView reload (the content process can crash and
// auto-reload — the "blank then content reappears" hiccup — which would drop
// BANIC_ACTIVE back to false and flash hidden content back on screen). Persist
// the flag and, on boot, raise the opaque cover *synchronously* before anything
// renders. BANIC_ACTIVE is set here too so the normal video/autoplay guards
// (which all check BANIC_ACTIVE) keep playback silent behind the cover.
const BANIC_PERSIST_KEY = "lg.banic.active";
try {
  if (localStorage.getItem(BANIC_PERSIST_KEY) === "1") {
    BANIC_ACTIVE = true;
    banicOverlayEl.classList.add("active");
  }
} catch {}
