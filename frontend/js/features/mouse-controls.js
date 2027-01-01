/* Mouse controls
   The settings button in the top bar, the ⋯ button on every card, clicking
   through both menus, click / ⌘-click / ⇧-click selection and the mouse's back
   button. Everything here only calls what the keys already call: no feature is
   reachable by mouse alone. */

/* =========================================================
       Mouse controls
       ========================================================= */

// The mouse is "in use" from the moment it really moves until the next key.
// Only then do the mouse-only marks show (the ⋯ on a card, the back chevron in
// the menu) and does hovering move the menu's cursor, so a pointer resting
// somewhere while the keys are used changes nothing on screen.
const MOUSE_IN_USE_CLASS = "lgPointerActive";
let MOUSE_LAST_POS = null;

const MOUSE_ELLIPSIS_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>';

function mouseIsInUse() {
  return document.documentElement.classList.contains(MOUSE_IN_USE_CLASS);
}

document.addEventListener(
  "pointermove",
  (e) => {
    if (e.pointerType && e.pointerType !== "mouse") return;
    // Chromium sends a move when the page changes under a pointer that has not
    // moved; only a real change of place counts.
    const pos = { x: e.clientX, y: e.clientY };
    const last = MOUSE_LAST_POS;
    MOUSE_LAST_POS = pos;
    if (!last || (last.x === pos.x && last.y === pos.y)) return;
    const root = document.documentElement;
    if (!root.classList.contains(MOUSE_IN_USE_CLASS)) {
      root.classList.add(MOUSE_IN_USE_CLASS);
      // Cards and the menu only start taking the pointer now, so what is
      // under it is looked up again.
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const card = previewCardForEventTarget(under);
      if (card) ensureCardMenuButton(card);
      mouseHoverMenuRow(under);
      return;
    }
    mouseHoverMenuRow(e.target);
  },
  true,
);
// Any key but a modifier hands back to the keyboard. ⌘, ⇧, ⌥ and ⌃ alone
// are the mouse's own (⌘-click, ⇧-click): letting them end "in use" made the
// card under a resting pointer stop taking clicks, so a ⌘-click on the card
// already selected fell through to the space behind it.
const MOUSE_MODIFIER_KEYS = new Set(["Meta", "Shift", "Control", "Alt", "CapsLock", "Fn", "OS"]);
window.addEventListener(
  "keydown",
  (e) => {
    if (MOUSE_MODIFIER_KEYS.has(e.key)) return;
    document.documentElement.classList.remove(MOUSE_IN_USE_CLASS);
  },
  true,
);

/* ----- Back, forward and up in the top bar ----- */

// Left of the path, as Finder has them (Jo, 2026-12-09; they replaced the
// gear, since every settings tab has its own icon in the middle of the bar).
// Back and forward walk the places you have been (TB_HISTORY: grids only, so
// stepping through files in a Set is not a hundred places), and up is the
// leave key.
const TB_NAV_ICONS = {
  back: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
  forward: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
  up: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 7-7 7 7"/><path d="M12 19V5"/></svg>',
};

function installTitleNavButtons() {
  const top = document.getElementById("titlePaneTop");
  if (!top || document.getElementById("titleNavBtns")) return;
  const group = document.createElement("div");
  group.id = "titleNavBtns";
  [
    ["back", "Back (\u2318[)"],
    ["forward", "Forward (\u2318])"],
    ["up", "Up a level"],
  ].forEach(([key, label]) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "titleNavBtn";
    btn.dataset.titleNav = key;
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.innerHTML = TB_NAV_ICONS[key];
    group.appendChild(btn);
  });
  top.appendChild(group);
}
installTitleNavButtons();

const TB_HISTORY = { stack: [], index: -1, restoring: false, timer: 0 };

function tbLocationKey() {
  if (!WS.root || !WS.preview || WS.preview.kind === "file") return "";
  return getCurrentTitleText();
}

// Called after every title update, settled a moment so a render has finished.
function tbNoteLocation() {
  clearTimeout(TB_HISTORY.timer);
  TB_HISTORY.timer = setTimeout(() => {
    const key = tbLocationKey();
    if (key) {
      const cur = TB_HISTORY.stack[TB_HISTORY.index];
      const state = captureViewerCloseRestoreState();
      if (cur && cur.key === key) cur.state = state;
      else if (!TB_HISTORY.restoring) {
        TB_HISTORY.stack.splice(TB_HISTORY.index + 1);
        TB_HISTORY.stack.push({ key, state });
        if (TB_HISTORY.stack.length > 100) TB_HISTORY.stack.shift();
        TB_HISTORY.index = TB_HISTORY.stack.length - 1;
      }
    }
    TB_HISTORY.restoring = false;
    tbSyncNavButtons();
  }, 120);
}

function tbSyncNavButtons() {
  const set = (key, enabled) => {
    const b = document.querySelector(`#titleNavBtns [data-title-nav="${key}"]`);
    if (b) b.disabled = !enabled;
  };
  set("back", TB_HISTORY.index > 0);
  set("forward", TB_HISTORY.index < TB_HISTORY.stack.length - 1);
  set("up", tbCrumbCount() > 1 || (WS.preview && WS.preview.kind === "file"));
}

function tbGoHistory(delta) {
  const next = TB_HISTORY.index + delta;
  const entry = TB_HISTORY.stack[next];
  if (!entry || !WS.root) return;
  TB_HISTORY.index = next;
  TB_HISTORY.restoring = true;
  restoreViewerCloseState(entry.state, { restorePreviewForAnyPane: true });
  tbNoteLocation();
}

// Up: what the leave key does where you are.
// The same order of handlers galleryKeydown runs for the leave key.
function tbGoUp() {
  if (!WS.root || BANIC_ACTIVE) return;
  const inFile = WS.preview.kind === "file" && !!WS.preview.fileId;
  const previewActive =
    !directoriesPaneOpenEnabled() || WS.view.activePane === "preview";
  if (restorePanesClosedByFilePaneEnter()) return;
  if (handleClosedFilePaneNavigationAction("leaveDir")) return;
  if (previewActive && !inFile) {
    handlePreviewPaneAction("leaveDir", false);
    return;
  }
  if (previewActive && handlePreviewPaneAction("leaveDir", inFile)) return;
  if (handleDirectoriesPaneSwitchAction("leaveDir")) return;
  if (inFile) {
    if (WS.view.previewFileSelectionBridgeActive) closeFilePreviewToFolder();
    else goDirUp();
    return;
  }
  leaveDirectory();
}

function tbCrumbCount() {
  return String(getCurrentTitleText() || "").split(TITLE_PATH_SEPARATOR).length;
}

// A crumb goes to that place: up, one level at a time, until the path is that
// long -- the same steps the leave key takes, so Tags and views come out the
// way they always do.
async function tbGoToCrumb(index) {
  for (let step = 0; step < 12; step++) {
    const before = getCurrentTitleText();
    if (before.split(TITLE_PATH_SEPARATOR).length <= index + 1) break;
    tbGoUp();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    if (getCurrentTitleText() === before) break;
  }
}

(function wrapTitleLabelForNav() {
  const original = window.updateTitleLabel;
  if (typeof original !== "function") return;
  window.updateTitleLabel = function () {
    const result = original.apply(this, arguments);
    try {
      document.querySelectorAll("#titleLabel .titleCrumb").forEach((el, i, all) => {
        el.dataset.crumbIndex = String(i);
        el.classList.toggle("titleCrumbLink", i < all.length - 1);
      });
      tbNoteLocation();
    } catch {}
    return result;
  };
})();

/* ----- The ⋯ button on every card ----- */

function previewCardForEventTarget(target) {
  const el = target?.closest?.("[data-preview-item-key]");
  if (!el || !previewBodyEl || !previewBodyEl.contains(el)) return null;
  return el;
}

// What the select menu would be about if this card were the selection --
// the card branch of appMenuSelectionTarget.
function selectMenuTargetForCard(card) {
  const kind = String(card?.dataset?.previewItemKind || "");
  if (kind === "file") {
    const rec = WS.fileById.get(String(previewFileIdForCard(card) || ""));
    return rec ? { kind: "file", rec, card } : null;
  }
  if (kind === "dir") {
    const path = String(previewDirPathForCard(card) || "");
    const node =
      resolveDirNodeForPathOrStorageStub(path) || WS.dirByPath.get(path) || null;
    return node ? { kind: "dir", node, card } : null;
  }
  if (kind === "tag") {
    const entry = card.__previewTagEntry || null;
    return entry ? { kind: "tag", entry, card } : null;
  }
  return null;
}

// Does this card have a select menu right now? Utility containers never do,
// and the Trash has one only while it holds something; a card without one gets
// no ⋯ and right-click on it only selects it. Asked of the same builder the
// select menu uses, so the two can never disagree.
function cardHasSelectMenu(card) {
  const target = selectMenuTargetForCard(card);
  if (!target) return false;
  if (target.kind === "dir") {
    if (isStorageFolderPortalNode(target.node)) return false;
    if (isTrashRootPortalNode(target.node) && !internalTrashHasItems()) return false;
  }
  try {
    const items = selectedItemMenuSectionItems({ target });
    return !!(items && items.some((el) => el && el.nodeType === 1));
  } catch {
    return false;
  }
}

function ensureCardMenuButton(card) {
  if (!card) return;
  const existing = card.querySelector(":scope .lgCardMenuBtn");
  // Asked again each time the pointer comes onto the card: whether it has a
  // menu can change (the Trash emptied) without the card being redrawn.
  const wanted = cardIsInBulkSelection(card) || cardHasSelectMenu(card);
  if (!wanted) {
    if (existing) existing.remove();
    return;
  }
  if (existing) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "lgCardMenuBtn";
  btn.title = "Actions";
  btn.setAttribute("aria-label", "Actions");
  btn.innerHTML = MOUSE_ELLIPSIS_ICON_SVG;
  card.appendChild(btn);
}

document.addEventListener(
  "pointerover",
  (e) => {
    const card = previewCardForEventTarget(e.target);
    if (!card) return;
    // Only when the pointer comes onto the card, not moving inside it.
    const from = previewCardForEventTarget(e.relatedTarget);
    if (from === card) return;
    ensureCardMenuButton(card);
  },
  true,
);

function cardIsInBulkSelection(card) {
  if (!hasBulkSelection()) return false;
  const kind = String(card.dataset.previewItemKind || "");
  if (kind === "dir")
    return WS.view.bulkTagSelectedPaths.has(previewDirPathForCard(card));
  if (kind === "file")
    return WS.view.bulkFileSelectedIds.has(previewFileIdForCard(card));
  if (kind === "tag")
    return WS.view.bulkTagFolderSelectedKeys.has(previewTagFolderKeyForCard(card));
  return false;
}

// The select menu for a card: the card becomes the selection first, unless it
// is part of a several-item selection, which then stays whole (Finder's rule
// for a right-click).
function openSelectMenuForCard(card) {
  if (!card) return;
  const key = String(card.dataset.previewItemKey || "");
  if (!key) return;
  if (!cardIsInBulkSelection(card)) {
    mouseSelectOnly(card);
    if (!cardHasSelectMenu(card)) return;
  }
  // The mouse's own version of the select menu (features/top-bar-panels.js);
  // a key pressed in it hands over to the keyboard menu.
  if (tpSelectMenuOpenOn(card)) {
    closeTopPanel();
    return;
  }
  openMouseSelectPanel(card);
}

/* ----- Choosing cards with the mouse, as Finder does ----- */

/* A click picks one card. ⌘-click adds a card or takes it out. ⇧-click adds
   everything from the anchor (the last card picked with a click or ⌘-click)
   to the card clicked, on top of what was picked before that range -- so
   ⌘ and ⇧ weave together freely, and a second ⇧-click from the same anchor
   replaces that range instead of adding a new one, as Finder does. */
const MOUSE_SELECTION = {
  context: "", // the grid these belong to
  anchorKey: "",
  base: null, // what was picked before the anchor's range
  last: null, // what the last mouse pick left, to notice key changes since
  started: false, // the bulk selection was started with the mouse
};

function mouseSelectionContext() {
  return String(currentPreviewSelectionContextKeyFromState() || "");
}

function mouseSelectionSnapshot() {
  return {
    p: Array.from(WS.view.bulkTagSelectedPaths || []),
    t: Array.from(WS.view.bulkTagFolderSelectedKeys || []),
    f: Array.from(WS.view.bulkFileSelectedIds || []),
  };
}

function mouseSelectionSnapshotKey(snap) {
  if (!snap) return "";
  return [snap.p.slice().sort(), snap.t.slice().sort(), snap.f.slice().sort()]
    .map((list) => list.join("\u0000"))
    .join("\u0001");
}

// The sets are shared per folder (syncBulkSelectionForCurrentDir), so they are
// refilled in place, never replaced.
function mouseSelectionRestore(snap) {
  WS.view.bulkTagSelectedPaths.clear();
  WS.view.bulkTagFolderSelectedKeys.clear();
  WS.view.bulkFileSelectedIds.clear();
  if (!snap) return;
  snap.p.forEach((v) => WS.view.bulkTagSelectedPaths.add(v));
  snap.t.forEach((v) => WS.view.bulkTagFolderSelectedKeys.add(v));
  snap.f.forEach((v) => WS.view.bulkFileSelectedIds.add(v));
}

function mouseSelectionCardCount() {
  return (
    WS.view.bulkTagSelectedPaths.size +
    WS.view.bulkTagFolderSelectedKeys.size +
    WS.view.bulkFileSelectedIds.size
  );
}

function mouseSelectionFinish(key) {
  if (!mouseSelectionCardCount()) WS.view.bulkSelectMode = false;
  MOUSE_SELECTION.context = mouseSelectionContext();
  MOUSE_SELECTION.last = mouseSelectionSnapshot();
  MOUSE_SELECTION.started = !!WS.view.bulkSelectMode;
  setPreviewSelectionKey(key, { activate: true, skipReveal: true });
  refreshBulkSelectionUiFromPreview();
}

// The mouse's picks are still what is selected (no key or other grid has
// changed them since).
function mouseSelectionIsCurrent() {
  return (
    MOUSE_SELECTION.context === mouseSelectionContext() &&
    !!WS.view.bulkSelectMode &&
    mouseSelectionSnapshotKey(MOUSE_SELECTION.last) ===
      mouseSelectionSnapshotKey(mouseSelectionSnapshot())
  );
}

function mouseSelectOnly(card) {
  const key = String(card?.dataset?.previewItemKey || "");
  if (!key) return;
  if (WS.view.bulkSelectMode || mouseSelectionCardCount()) {
    clearBulkTagSelection();
    WS.view.bulkSelectMode = false;
  }
  WS.view.previewSelectAnchorKey = key;
  MOUSE_SELECTION.anchorKey = key;
  MOUSE_SELECTION.base = { p: [], t: [], f: [] };
  mouseSelectionFinish(key);
}

function mouseSelectToggle(card) {
  const key = String(card?.dataset?.previewItemKey || "");
  if (!key) return;
  if (!WS.view.bulkSelectMode) {
    // Starting a selection: ⌘-click picks exactly the card clicked. The card
    // the cursor was on is not pulled in with it (Jo's call: it read as two
    // cards picked by one click).
    mouseSelectionRestore(null);
    WS.view.bulkSelectMode = true;
  }
  togglePreviewCardBulkSelection(card);
  WS.view.previewSelectAnchorKey = key;
  MOUSE_SELECTION.anchorKey = key;
  MOUSE_SELECTION.base = mouseSelectionSnapshot();
  mouseSelectionFinish(key);
}

function mouseSelectRange(card) {
  const key = String(card?.dataset?.previewItemKey || "");
  if (!key) return;
  let anchor = "";
  let base = null;
  if (mouseSelectionIsCurrent() && MOUSE_SELECTION.anchorKey) {
    anchor = MOUSE_SELECTION.anchorKey;
    base = MOUSE_SELECTION.base;
  } else if (WS.view.bulkSelectMode) {
    // Changed by the keys since: build on what is selected now.
    anchor = String(WS.view.previewSelectAnchorKey || WS.view.previewSelectedKey || key);
    base = mouseSelectionSnapshot();
  } else {
    anchor = String(WS.view.previewSelectedKey || key);
    base = { p: [], t: [], f: [] };
  }
  if (!findPreviewSelectableCardByKey(anchor)) anchor = key;
  mouseSelectionRestore(base);
  addPreviewSelectionRange(anchor, key, false);
  WS.view.bulkSelectMode = true;
  WS.view.previewSelectAnchorKey = anchor;
  MOUSE_SELECTION.anchorKey = anchor;
  MOUSE_SELECTION.base = base;
  mouseSelectionFinish(key);
}

function mouseOpenCard(card) {
  const key = String(card?.dataset?.previewItemKey || "");
  if (!key) return;
  if (WS.view.previewSelectedKey !== key) mouseSelectOnly(card);
  if (typeof card.__previewOpenAction === "function") card.__previewOpenAction();
  else openSelectedPreviewItem();
}

// No card marked: the keys' cursor is kept, but not drawn, until a card is
// clicked or a key is pressed.
function setNoCardSelected(on) {
  document.documentElement.classList.toggle("lgNoCardSelected", !!on);
}
window.addEventListener(
  "keydown",
  (e) => {
    if (!MOUSE_MODIFIER_KEYS.has(e.key)) setNoCardSelected(false);
  },
  true,
);

function mouseClickCard(card, e) {
  setNoCardSelected(false);
  if (!previewThumbnailSelectionEnabled()) {
    mouseOpenCard(card);
    return;
  }
  const cmd = e.metaKey || e.ctrlKey;
  if (e.shiftKey) mouseSelectRange(card);
  else if (cmd) mouseSelectToggle(card);
  else if (e.detail >= 2) return;
  else {
    // One click opens (Jo, 2026-12-09); a picked selection is let go of.
    if (hasBulkSelection()) clearSelectionFromTopBar();
    mouseOpenCard(card);
  }
}

/* ----- What is selected, made plain ----- */

// While a selection of several is up, the cards in it are marked alike (ring,
// fill, a thicker ring than one selected card; the key cursor inside the
// selection thicker still), the key cursor on a card outside it is not drawn as if it
// were picked, and the top bar says how many there are.
const MOUSE_CHECK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';

function syncSelectionMarks() {
  const bulk = hasBulkSelection();
  const root = document.documentElement;
  if (!bulk) MOUSE_SELECTION.started = false;
  root.classList.toggle("lgBulkSelecting", bulk);
  if (previewBodyEl) {
    previewBodyEl.querySelectorAll(".lgSelCheck").forEach((el) => {
      const card = el.closest("[data-preview-item-key]");
      if (!bulk || !card || !card.classList.contains("bulkSelected")) el.remove();
    });
    if (bulk) {
      previewBodyEl.querySelectorAll("[data-preview-item-key].bulkSelected").forEach((card) => {
        const host = card.querySelector(":scope > .cardPicture, :scope .dirSquareCard") || card;
        if (card.querySelector(".lgSelCheck")) return;
        const mark = document.createElement("span");
        mark.className = "lgSelCheck";
        mark.setAttribute("aria-hidden", "true");
        mark.innerHTML = MOUSE_CHECK_SVG;
        host.appendChild(mark);
      });
    }
  }
  let count = document.getElementById("titleSelectionCount");
  const btns = document.getElementById("titleBtns");
  if (!count && btns) {
    count = document.createElement("button");
    count.type = "button";
    count.id = "titleSelectionCount";
    count.title = "Clear the selection";
    btns.insertBefore(count, btns.querySelector("#titleFilterChips"));
  }
  if (count) {
    const n = bulk ? mouseSelectionCardCount() : 0;
    count.hidden = !n;
    count.textContent = n ? `${n} selected` : "";
  }
}

// Every change of selection is drawn by updatePreviewSelectionClasses, keys or
// mouse; the marks follow it. (Top-level functions are window properties, so
// replacing it reaches every caller, as debug mode's timings do.)
(function wrapSelectionClassesForMarks() {
  const original = window.updatePreviewSelectionClasses;
  if (typeof original !== "function") return;
  window.updatePreviewSelectionClasses = function () {
    const result = original.apply(this, arguments);
    try {
      syncSelectionMarks();
    } catch {}
    return result;
  };
})();

function clearSelectionFromTopBar() {
  clearBulkTagSelection();
  WS.view.bulkSelectMode = false;
  refreshBulkSelectionUiFromPreview();
}

/* ----- Clicking through the menus ----- */

function mouseMenuOptionsInView(menu) {
  return numberedMenuOptionsForPanel(activeNumberedMenuPanel(menu));
}

// Hovering a row puts the menu's cursor on it, so a click and the enter key
// always mean the same row. No scrolling: the row is under the pointer.
function mouseHoverMenuRow(target) {
  const menu = appActionMenuEl;
  if (!menu || !menu.classList.contains("open")) return;
  const btn = target?.closest?.("button");
  if (!btn || !menu.contains(btn) || btn.disabled) return;
  if (btn.classList.contains(MENU_KEY_ACTIVE_CLASS)) return;
  if (APP_MENU_CONTROLS_EDIT_ID || APP_MENU_CONTROLS_CAPTURE_ID) return;
  if (APP_MENU_FILTER_EDIT_KEY) return;
  if (APP_MENU_HISTORY_DELETE_FOCUS_ROOT) return;
  if (!mouseMenuOptionsInView(menu).includes(btn)) return;
  // A cursor put back after a rebuild must not pull the highlight off the row
  // under the pointer on the next frame.
  PENDING_MENU_KEY_STATE = null;
  clearMenuHighlight(menu);
  btn.classList.add(MENU_KEY_ACTIVE_CLASS);
}

function mouseFollowPointerInMenu() {
  if (!mouseIsInUse() || !MOUSE_LAST_POS) return;
  const under = document.elementFromPoint(MOUSE_LAST_POS.x, MOUSE_LAST_POS.y);
  const menu = appActionMenuEl;
  const btn = under?.closest?.("button");
  if (!menu || !btn || !menu.contains(btn)) return;
  if (btn.classList.contains(MENU_KEY_ACTIVE_CLASS)) {
    PENDING_MENU_KEY_STATE = null;
    return;
  }
  mouseHoverMenuRow(under);
}

// A stand-in for the key event the menu's own key handlers are given.
const MOUSE_FAKE_KEY_EVENT = Object.freeze({ repeat: false, key: "" });

// Back one level: what the left key does, wherever the menu is.
function mouseMenuBack(menu) {
  if (handleAppMenuJumpKey(menu, "selectLeft", MOUSE_FAKE_KEY_EVENT)) return;
  if (handleAppMenuHistoryDayKey(menu, "leaveDir", MOUSE_FAKE_KEY_EVENT)) return;
  if (handleAppMenuScoreChartKey(menu, "leaveDir", MOUSE_FAKE_KEY_EVENT)) return;
  if (handleAppMenuCalendarKey(menu, "leaveDir", MOUSE_FAKE_KEY_EVENT)) return;
  if (!menu.querySelector(".dropdownMenuSubmenu.submenuOpen")) return;
  collapseOrCloseNumberedMenu(menu);
}

function mouseClickJumpRow(menu, row) {
  const host = appMenuActiveJumpPanelHost(menu);
  const panel = host?.querySelector(":scope > .appMenuJumpPanel");
  const stack = ensureAppMenuJumpStack();
  if (!panel || !stack) return;
  const column = row.closest(".appMenuJumpColumn");
  const columns = Array.from(panel.querySelectorAll(".appMenuJumpColumn"));
  const colIndex = columns.indexOf(column);
  if (colIndex < 0) return;
  // In a chain every level is a column; one level at a time only the last is.
  const level =
    panel.dataset.jumpMode === "cascade" ? colIndex : stack.length - 1;
  stack.length = level + 1;
  const rows = Array.from(column.querySelectorAll(".appMenuJumpRow"));
  stack[level].index = Math.max(0, rows.indexOf(row));
  handleAppMenuJumpKey(menu, "selectRight", MOUSE_FAKE_KEY_EVENT);
}

function mouseDoubleClickJumpRow(menu) {
  handleAppMenuJumpKey(menu, "enterDir", MOUSE_FAKE_KEY_EVENT);
}

function mouseClickCalendarDay(menu, cell) {
  const panel = appMenuActiveCalendarPanel(menu);
  if (!panel) return;
  const cells = appMenuCalendarDayCells(panel);
  const idx = cells.indexOf(cell);
  if (idx < 0) return;
  applyAppMenuCalendarSelectionIndex(panel, idx, false);
  handleAppMenuCalendarKey(menu, "enterDir", MOUSE_FAKE_KEY_EVENT);
}

// A click in the settings or select menu. Returns true when it was handled
// here and must go no further.
function mouseClickInAppMenu(menu, e) {
  const target = e.target;
  if (target.closest(".appMenuDrillHeader")) {
    mouseMenuBack(menu);
    return true;
  }
  const jumpRow = target.closest(".appMenuJumpRow");
  if (jumpRow) {
    if (e.detail >= 2) mouseDoubleClickJumpRow(menu);
    else mouseClickJumpRow(menu, jumpRow);
    return true;
  }
  const day = target.closest(".appMenuCalendar [data-score-history-day]");
  if (day) {
    mouseClickCalendarDay(menu, day);
    return true;
  }
  if (target.closest(".appMenuCalendarChartLink")) {
    openAppMenuScoreChart();
    return true;
  }
  const btn = target.closest("button");
  if (!btn || btn.disabled) return !!btn;
  if (btn.dataset.appMenuHistoryRoot) {
    // A day page's folder row: the first click steps onto its Delete cell,
    // the second deletes, as the keys do.
    setMenuHighlight(menu, btn);
    handleAppMenuHistoryDayKey(menu, "enterDir", MOUSE_FAKE_KEY_EVENT);
    return true;
  }
  if (btn.dataset.appMenuControl) {
    // A Controls row, one click per job: the key cell (or the name) waits for
    // the new key -- "Press key…", then any key -- and Clear clears. A click
    // on the waiting cell again stops waiting.
    const id = btn.dataset.appMenuControl;
    if (APP_MENU_CONTROLS_CAPTURE_ID === id) {
      APP_MENU_CONTROLS_CAPTURE_ID = "";
      renderAppMenuControlRow(id);
      return true;
    }
    if (APP_MENU_CONTROLS_EDIT_ID !== id) startAppMenuControlsEdit(id);
    const clearCell = target.closest(
      ".appMenuControlClear:not(.appMenuControlClearEmpty)",
    );
    APP_MENU_CONTROLS_EDIT_BTN = clearCell ? 1 : 0;
    renderAppMenuControlRow(id);
    handleAppMenuControlsKey(menu, "enterDir", MOUSE_FAKE_KEY_EVENT);
    return true;
  }
  const step = target.closest(".lgFilterStep");
  if (step && btn.dataset.appMenuFilterControl) {
    // A filter's − and +: five points a click, as the keys step it.
    suppressMenuAutoClose();
    APP_MENU_FILTER_EDIT_KEY = btn.dataset.appMenuFilterControl;
    setMenuHighlight(menu, btn);
    stepAppMenuFilterEdit(Number(step.dataset.step) < 0 ? -1 : 1);
    return true;
  }
  if (btn.classList.contains("dropdownMenuSubmenuTrigger")) {
    // A row with a chevron opens its level, the right key's job. (The enter
    // key's other meaning on a few of them -- a cycler's next value, Jump
    // to...'s root -- is one more click inside.)
    if (APP_MENU_FILTER_EDIT_KEY) stopAppMenuFilterEdit();
    if (APP_MENU_CONTROLS_EDIT_ID) stopAppMenuControlsEdit();
    setMenuHighlight(menu, btn);
    enterMenuSubmenuFromTrigger(menu, btn);
    return true;
  }
  // An ordinary row runs as it does from the enter key: it is its own click.
  setMenuHighlight(menu, btn);
  return false;
}

/* ----- One router for every click ----- */

window.addEventListener(
  "click",
  (e) => {
    if (!e.isTrusted || e.button !== 0) return;
    const target = e.target;
    if (!target?.closest) return;

    const navBtn = target.closest("#titleNavBtns .titleNavBtn");
    if (navBtn) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (navBtn.disabled) return;
      if (topPanelIsOpen()) closeTopPanel();
      const key = navBtn.dataset.titleNav;
      if (key === "back") tbGoHistory(-1);
      else if (key === "forward") tbGoHistory(1);
      else tbGoUp();
      return;
    }
    const crumb = target.closest("#titleLabel .titleCrumbLink");
    if (crumb) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (topPanelIsOpen()) closeTopPanel();
      tbGoToCrumb(Number(crumb.dataset.crumbIndex) || 0);
      return;
    }

    const cardBtn = target.closest(".lgCardMenuBtn");
    if (cardBtn) {
      e.preventDefault();
      e.stopImmediatePropagation();
      openSelectMenuForCard(previewCardForEventTarget(cardBtn));
      return;
    }

    if (target.closest("#titleSelectionCount")) {
      e.preventDefault();
      e.stopImmediatePropagation();
      clearSelectionFromTopBar();
      return;
    }

    const menu = appActionMenuEl;
    const menuOpen = !!(menu && menu.classList.contains("open"));
    if (menuOpen && menu.contains(target)) {
      if (mouseClickInAppMenu(menu, e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      return;
    }

    // Waiting for a key for a Controls row: a click anywhere else cancels.
    if (APP_MENU_CONTROLS_CAPTURE_ID) stopAppMenuControlsEdit();

    const card = previewCardForEventTarget(target);
    if (card && !target.closest("input, textarea, .tagEditInput")) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (menuOpen) {
        allowMenuClose();
        closeAppMenu();
      }
      mouseClickCard(card, e);
      return;
    }

    // A click on the empty space around the cards lets go of the selection,
    // as in Finder: a selection of several is cleared, and no card is left
    // marked (setNoCardSelected).
    if (
      !card &&
      previewBodyEl &&
      previewBodyEl.contains(target) &&
      !target.closest("input, textarea, button")
    ) {
      if (hasBulkSelection()) clearSelectionFromTopBar();
      setNoCardSelected(true);
    }
  },
  true,
);

// Right-click on a card is the ⋯ button, as in Finder.
window.addEventListener(
  "contextmenu",
  (e) => {
    const card = previewCardForEventTarget(e.target);
    if (card) {
      e.preventDefault();
      e.stopImmediatePropagation();
      openSelectMenuForCard(card);
      return;
    }
    // In the menu, a right-click steps back a level.
    const menu = appActionMenuEl;
    if (menu && menu.classList.contains("open") && menu.contains(e.target)) {
      if (isTextInputTarget(e.target)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      mouseMenuBack(menu);
      return;
    }
    // On empty space in the grid, or on open media, a right-click goes up a
    // level, as the leave key does (Jo, 2026-12-09).
    if (
      e.target?.closest?.("#previewPane") &&
      !isTextInputTarget(e.target) &&
      !(menu && menu.classList.contains("open")) &&
      !topPanelIsOpen() &&
      !slideshowIsPaused()
    ) {
      e.preventDefault();
      e.stopImmediatePropagation();
      tbGoUp();
    }
  },
  true,
);

// Shift-click and ⌘-click choose cards; they must not also select text or
// start dragging a picture out of the window.
window.addEventListener(
  "mousedown",
  (e) => {
    if (!previewCardForEventTarget(e.target)) return;
    if (e.shiftKey || e.metaKey) e.preventDefault();
  },
  true,
);
window.addEventListener(
  "dragstart",
  (e) => {
    if (previewCardForEventTarget(e.target)) e.preventDefault();
  },
  true,
);

// The mouse's own back button is the back key (Escape).
window.addEventListener(
  "mouseup",
  (e) => {
    if (e.button !== 3) return;
    e.preventDefault();
    setNoCardSelected(false);
    const menu = appActionMenuEl;
    if (menu && menu.classList.contains("open")) {
      if (menu.querySelector(".dropdownMenuSubmenu.submenuOpen")) mouseMenuBack(menu);
      else {
        allowMenuClose();
        closeAppMenu();
      }
      return;
    }
    if (typeof lockScreenIsOpen === "function" && lockScreenIsOpen()) return;
    if (typeof variationsIsOpen === "function" && variationsIsOpen()) return;
    handleBackAction();
  },
  true,
);

/* ----- Scrolling through open media ----- */

// With a file open (and not zoomed in), a sideways scroll or trackpad swipe
// steps to the next or previous file and an up-and-down one to the next or
// previous folder -- the same steps the keys take. One gesture is one step:
// the deltas add up to a threshold, then nothing more counts until the wheel
// has been quiet for a moment (a trackpad keeps sending as it coasts). With
// no file open the wheel just scrolls. A zoomed picture's wheel (and a pinch,
// or ⌘ with the wheel, which zoom) is left to media-zoom.js.
// On hold (Jo, 2026-12-09): the wheel and trackpad keep zooming open media
// as they did. True turns the stepping on and makes zoom a pinch or ⌘-wheel.
// Experimental -> Scroll through media (mediaWheelNavigation, on by default).
// Off, the wheel and trackpad zoom open media again (media/media-zoom.js).
function mediaWheelNavigationEnabled() {
  return WS.meta?.options?.mediaWheelNavigation !== false;
}
function toggleMediaWheelNavigation() {
  const next = !mediaWheelNavigationEnabled();
  setOptionValue("mediaWheelNavigation", next);
  showStatusMessage(`Scroll through media: ${next ? "On" : "Off"}`);
  return true;
}
const MEDIA_WHEEL = { x: 0, y: 0, locked: false, quiet: 0, lastMag: 0, stepAt: 0 };
// How far a gesture must scroll to take a step: Experimental -> Scroll
// sensitivity. 100% is 60px (Jo's ceiling, 2026-12-10: 6px was far too
// eager), 50% twice that, 5% twenty times it; 0% turns scrolling through
// media off. Stored as mediaWheelSensitivity: the first try of this setting
// (mediaScrollSensitivity) used a scale ten times as eager and is not read.
const MEDIA_WHEEL_STEP_PX = 60;
const MEDIA_SCROLL_SENSITIVITY_CYCLE = Object.freeze(
  Array.from({ length: 21 }, (_, i) =>
    Object.freeze({ value: i * 5, label: i === 0 ? "Off" : `${i * 5}%` }),
  ),
);
function mediaWheelSensitivity() {
  const v = Number(WS.meta?.options?.mediaWheelSensitivity);
  return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 50;
}
function mediaWheelStepPx() {
  return (MEDIA_WHEEL_STEP_PX * 100) / Math.max(1, mediaWheelSensitivity());
}
// Experimental -> One step per swipe: on, a gesture takes one step and
// nothing more counts until the scrolling has stopped for a moment (the
// glide included), so a fresh swipe started mid-glide is not taken.
const MEDIA_WHEEL_ONE_STEP_QUIET_MS = 180;
function mediaWheelOneStepEnabled() {
  return WS.meta?.options?.mediaWheelOneStep === true;
}
function toggleMediaWheelOneStep() {
  const next = !mediaWheelOneStepEnabled();
  setOptionValue("mediaWheelOneStep", next);
  showStatusMessage(`One step per swipe: ${next ? "On" : "Off"}`);
  return true;
}
function setAppMenuMediaScrollSensitivity(value) {
  const v = Math.max(0, Math.min(100, Math.round(Number(value) / 5) * 5));
  if (!Number.isFinite(v)) return false;
  setOptionValue("mediaWheelSensitivity", v);
  showStatusMessage(
    `Scroll sensitivity: ${labelForCycleValue(MEDIA_SCROLL_SENSITIVITY_CYCLE, v)}`,
  );
  return true;
}
const MEDIA_WHEEL_QUIET_MS = 120;

function mediaWheelNavigate(dx, dy) {
  if (!WS.preview || WS.preview.kind !== "file") return false;
  if (slideshowIsPaused() || topPanelIsOpen()) return false;
  if (mediaWheelSensitivity() <= 0) return false;
  clearTimeout(MEDIA_WHEEL.quiet);
  MEDIA_WHEEL.quiet = setTimeout(() => {
    MEDIA_WHEEL.locked = false;
    MEDIA_WHEEL.x = 0;
    MEDIA_WHEEL.y = 0;
  }, mediaWheelOneStepEnabled() ? MEDIA_WHEEL_ONE_STEP_QUIET_MS : MEDIA_WHEEL_QUIET_MS);
  // A trackpad keeps sending a dying glide after the fingers lift, and every
  // event of it pushes the quiet out, so a second swipe made during the glide
  // used to be swallowed as part of the first. The glide only ever gets
  // weaker: an event clearly stronger than the one before it is a new swipe.
  const mag = Math.max(Math.abs(dx), Math.abs(dy));
  const rising = mag >= 3 && mag > MEDIA_WHEEL.lastMag * 1.5;
  MEDIA_WHEEL.lastMag = mag;
  if (MEDIA_WHEEL.locked) {
    if (mediaWheelOneStepEnabled()) return true;
    if (!rising || performance.now() - MEDIA_WHEEL.stepAt < 60) return true;
    MEDIA_WHEEL.locked = false;
    MEDIA_WHEEL.x = 0;
    MEDIA_WHEEL.y = 0;
  }
  MEDIA_WHEEL.x += dx;
  MEDIA_WHEEL.y += dy;
  const ax = Math.abs(MEDIA_WHEEL.x);
  const ay = Math.abs(MEDIA_WHEEL.y);
  if (Math.max(ax, ay) < mediaWheelStepPx()) return true;
  MEDIA_WHEEL.locked = true;
  MEDIA_WHEEL.stepAt = performance.now();
  const action =
    ax > ay
      ? MEDIA_WHEEL.x > 0
        ? "selectRight"
        : "selectLeft"
      : MEDIA_WHEEL.y > 0
        ? "nextFolder"
        : "prevFolder";
  if (!handleClosedFilePaneNavigationAction(action)) handlePreviewPaneAction(action, true);
  return true;
}

// The picture under the pointer is replaced at every step, and Chromium keeps
// aiming the next wheel events at the element that was there (now gone from
// the page) until the pointer moves, so "is it inside the preview" answered no
// after the first step. With a file open, any wheel counts except one over
// something that scrolls or takes typing of its own.
function mediaWheelTargetIsMedia(target) {
  if (!target || !target.isConnected) return true;
  if (target === document.body || target === document.documentElement) return true;
  if (target.closest?.("#previewPane")) return true;
  if (isTextInputTarget(target)) return false;
  return !target.closest?.(
    "#appActionMenu, #lgTopPanel, #variations, #dailyJournalOverlay, #titlePane, #lgDebugHud, #lgVideoOverlay",
  );
}

window.addEventListener(
  "wheel",
  (e) => {
    if (!mediaWheelNavigationEnabled() || e.ctrlKey || e.metaKey) return;
    if (!WS.preview || WS.preview.kind !== "file") return;
    if (!mediaWheelTargetIsMedia(e.target)) return;
    if (MEDIA_ZOOM.scale > 1) return;
    const box = typeof previewViewportBox !== "undefined" ? previewViewportBox : null;
    if (box && mediaZoomScrollModeActive(box)) return;
    const px = e.deltaMode === 1 ? MEDIA_ZOOM_LINE_PX : 1;
    if (mediaWheelNavigate((Number(e.deltaX) || 0) * px, (Number(e.deltaY) || 0) * px))
      e.preventDefault();
  },
  { capture: true, passive: false },
);

/* ----- Double-click a filter's name: back to none ----- */
window.addEventListener(
  "dblclick",
  (e) => {
    const row = e.target?.closest?.("#appActionMenu .appMenuFilterControl");
    if (!row || e.target.closest(".lgFilterStep")) return;
    const key = row.dataset.appMenuFilterControl;
    const control = FILTER_MENU_COLOR_CONTROLS.concat(FILTER_MENU_EFFECT_CONTROLS).find(
      (c) => c.key === key,
    );
    if (!control) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    setFilterMenuControlPercent(control, 0);
    refreshAppMenuContents();
  },
  true,
);
