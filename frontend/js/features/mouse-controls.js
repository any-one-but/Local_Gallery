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

const MOUSE_SETTINGS_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>';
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
window.addEventListener(
  "keydown",
  () => {
    document.documentElement.classList.remove(MOUSE_IN_USE_CLASS);
  },
  true,
);

/* ----- The settings button in the top bar ----- */

function installTitleSettingsButton() {
  const top = document.getElementById("titlePaneTop");
  if (!top || document.getElementById("titleSettingsBtn")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "titleSettingsBtn";
  btn.title = "Settings (Tab)";
  btn.setAttribute("aria-label", "Settings");
  btn.innerHTML = MOUSE_SETTINGS_ICON_SVG;
  top.appendChild(btn);
}
installTitleSettingsButton();

// The settings menu, dropped under the button the way a Mac menu drops from
// its title. Tab still opens it wherever Menu placement says.
function openSettingsMenuFromButton(btn) {
  const wasOpen =
    appActionMenuEl?.classList?.contains("open") && !appMenuModeIsSelect();
  if (!toggleAppMenuFromReservedKey() || wasOpen) return;
  requestAnimationFrame(() => {
    const menu = appActionMenuEl;
    if (!menu || !menu.classList.contains("open")) return;
    if (appMenuShowsAsSidebar()) return;
    const b = btn.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    const left = Math.max(4, Math.min(b.right - m.width, window.innerWidth - m.width - 4));
    const top = Math.max(4, Math.min(b.bottom + 6, window.innerHeight - m.height - 4));
    APP_MENU_DOCK_POS = { left, top };
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  });
}

/* ----- The ⋯ button on every card ----- */

function previewCardForEventTarget(target) {
  const el = target?.closest?.("[data-preview-item-key]");
  if (!el || !previewBodyEl || !previewBodyEl.contains(el)) return null;
  return el;
}

function ensureCardMenuButton(card) {
  if (!card || card.querySelector(":scope .lgCardMenuBtn")) return;
  // Missing placeholders (an ALT without this item) have no actions.
  if (card.classList.contains("isMissingPlaceholder")) return;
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
    if (card) ensureCardMenuButton(card);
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
    if (hasBulkSelection()) {
      clearBulkTagSelection();
      WS.view.bulkSelectMode = false;
      refreshBulkSelectionUiFromPreview();
    }
    WS.view.previewSelectAnchorKey = key;
    setPreviewSelectionKey(key, { activate: true, skipReveal: true });
  }
  const menuOpenOnIt =
    appActionMenuEl?.classList?.contains("open") &&
    appMenuModeIsSelect() &&
    APP_MENU_STATE?.anchor === card;
  if (menuOpenOnIt) {
    allowMenuClose();
    closeAppMenu();
    return;
  }
  openAppMenuForSelectionKeybindAction();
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
  clearMenuHighlight(menu);
  btn.classList.add(MENU_KEY_ACTIVE_CLASS);
}

// A stand-in for the key event the menu's own key handlers are given.
const MOUSE_FAKE_KEY_EVENT = Object.freeze({ repeat: false, key: "" });

// Back one level: what the left key does, wherever the menu is.
function mouseMenuBack(menu) {
  if (handleAppMenuJumpKey(menu, "selectLeft", MOUSE_FAKE_KEY_EVENT)) return;
  if (handleAppMenuHistoryDayKey(menu, "leaveDir", MOUSE_FAKE_KEY_EVENT)) return;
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
    // A Controls row: the first click opens its key cells, the next one waits
    // for the new key (or clears, on the Clear cell).
    const id = btn.dataset.appMenuControl;
    if (APP_MENU_CONTROLS_EDIT_ID !== id) {
      startAppMenuControlsEdit(id);
    } else {
      const clearCell = target.closest(
        ".appMenuControlClear:not(.appMenuControlClearEmpty)",
      );
      APP_MENU_CONTROLS_EDIT_BTN = clearCell ? 1 : 0;
      renderAppMenuControlRow(id);
      handleAppMenuControlsKey(menu, "enterDir", MOUSE_FAKE_KEY_EVENT);
    }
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

    const settingsBtn = target.closest("#titleSettingsBtn");
    if (settingsBtn) {
      e.preventDefault();
      e.stopImmediatePropagation();
      openSettingsMenuFromButton(settingsBtn);
      return;
    }

    const cardBtn = target.closest(".lgCardMenuBtn");
    if (cardBtn) {
      e.preventDefault();
      e.stopImmediatePropagation();
      openSelectMenuForCard(previewCardForEventTarget(cardBtn));
      return;
    }

    const menu = appActionMenuEl;
    if (menu && menu.classList.contains("open") && menu.contains(target)) {
      if (mouseClickInAppMenu(menu, e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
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
