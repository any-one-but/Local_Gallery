/* Menu key hints
   A menu row that also has a key of its own shows that key in grey at its
   right end, the way a Mac menu does, so the menu teaches the keys. */

// Which control a row runs, by the submenu it sits in and its name (the part
// before a cycler's ": Value"). The settings menu's top level is "". Only
// rows that do exactly what the control does are listed.
const APP_MENU_ROW_KEY_ACTIONS = Object.freeze({
  "": Object.freeze({ "Refresh app": "refreshWorkspace" }),
  Basics: Object.freeze({
    Sort: "cycleFolderSort",
    "Media filter": "cycleFilter",
    "Quick navigation": "toggleQuickNavigation",
    "Reveal hidden items": "toggleShowHiddenFolder",
    "Utility containers": "toggleUtilityContainers",
    Untagged: "toggleUntaggedContainer",
    Slideshow: "slideshow",
    "Disable messages": "toggleMuteMessages",
  }),
  Filters: Object.freeze({
    Preset: "cycleAppearancePresets",
    "Animated filters": "toggleAnimatedFilters",
  }),
  Appearance: Object.freeze({
    Theme: "cycleAppTheme",
    "Bubble diffusion": "cycleGlassDiffusion",
    "Float tags": "toggleFloatTags",
    "Float utility containers": "toggleFloatSpecialContainers",
  }),
  Thumbnails: Object.freeze({
    "Thumbnail size": "cycleThumbnailSize",
    "Trim before last dash": "toggleHideBeforeLastDash",
  }),
  Music: Object.freeze({
    Play: "musicPlayPause",
    Pause: "musicPlayPause",
    "Next song": "musicNext",
    "Previous song": "musicPrevious",
    Shuffle: "musicToggleShuffle",
    "Repeat song": "musicToggleRepeat",
  }),
});

// The select menu's rows that act on the selection the way its keys do. Only
// its first page and Folder / Tag options are looked at: deeper lists name
// Tags and places, which could share a name with a row here.
const SELECT_MENU_ROW_KEY_ACTIONS = Object.freeze({
  "Edit tags": "tagSelection",
  Rename: "renameSelection",
  Favorite: "favoriteSelection",
  Hide: "hiddenSelection",
  Unhide: "hiddenSelection",
});
const SELECT_MENU_ROW_KEY_SECTIONS = new Set([
  "",
  "Folder options",
  "Tag options",
  "Favorite options",
  "Hidden options",
]);

// A row's own name: its label's text without the icon, a cycler's value, or a
// toggle's ●/○.
function menuRowKeyHintName(row) {
  const label = row.querySelector(":scope > .dropdownMenuSubmenuLabelWithIcon");
  const nameEl = label
    ? Array.from(label.children).find(
        (el) =>
          el.tagName === "SPAN" &&
          !el.classList.contains("appIcon") &&
          !el.classList.contains("menuRowValue") &&
          !el.classList.contains("menuRowKey"),
      )
    : null;
  const text = String((nameEl || row).textContent || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[●○]\s*/, "");
  const colon = text.indexOf(": ");
  return colon > 0 ? text.slice(0, colon) : text;
}

// The name of the submenu a row sits in, "" at the top level.
function menuRowKeyHintSection(row, menu) {
  const panel = row.closest(".dropdownMenuSubmenuPanel");
  if (!panel || !menu.contains(panel)) return "";
  const trigger = panel.parentElement?.querySelector(
    ":scope > .dropdownMenuSubmenuTrigger",
  );
  return trigger ? menuRowKeyHintName(trigger) : "";
}

// Every row of the open menu that runs a bound control gets that control's
// key. The key is drawn from a data attribute (::before), so the row's text --
// what a rebuild finds the cursor by, and what Find a setting searches -- is
// left as it was.
function decorateMenuRowKeyHints(menu) {
  if (!menu || !menu.querySelectorAll) return;
  const selectMode = menu.classList.contains("appMenuSelectMode");
  let keys = null;
  const keyFor = (id) => {
    if (!keys) {
      keys = new Map();
      appMenuControlBindings().forEach((b) => {
        if (b && b.id) keys.set(b.id, normalizeKeyValue(b.key || ""));
      });
    }
    if (appItemMenuActionKeybindIsDisabled(id)) return "";
    return keys.get(id) || "";
  };
  menu.querySelectorAll("button").forEach((row) => {
    if (row.querySelector(":scope .menuRowKey")) return;
    const label = row.querySelector(":scope > .dropdownMenuSubmenuLabelWithIcon");
    if (!label) return;
    // A cycler's own list rows are its values, never a control.
    if (row.closest(".menuCycleSubmenu > .dropdownMenuSubmenuPanel")) return;
    const name = menuRowKeyHintName(row);
    const section = menuRowKeyHintSection(row, menu);
    const actionId = selectMode
      ? SELECT_MENU_ROW_KEY_SECTIONS.has(section)
        ? SELECT_MENU_ROW_KEY_ACTIONS[name]
        : ""
      : APP_MENU_ROW_KEY_ACTIONS[section]?.[name];
    if (!actionId) return;
    const key = keyFor(actionId);
    if (!key) return;
    const hint = document.createElement("span");
    hint.className = "menuRowKey";
    hint.setAttribute("data-key", keyLabel(key));
    hint.setAttribute("aria-hidden", "true");
    label.appendChild(hint);
    label.classList.add("menuRowHasKey");
  });
}

// Every row of a menu level is laid out in the same columns, so nothing
// shifts from row to row: icon and name on the left, then the current value
// (right-aligned), the key, the checkmark and the chevron, each in a column of
// its own width at the right end. A column takes room only in a level where
// some row uses it. Rows drawn their own way (Controls, Filters, Jump to...,
// a day page) are left alone: they have no icon-and-name label.
function menuColumnRows(panel) {
  const rows = [];
  Array.from(panel.children).forEach((child) => {
    const row =
      child.tagName === "BUTTON"
        ? child
        : child.classList?.contains("dropdownMenuSubmenu")
          ? child.querySelector(":scope > .dropdownMenuSubmenuTrigger")
          : null;
    if (row && row.querySelector(":scope > .dropdownMenuSubmenuLabelWithIcon")) rows.push(row);
  });
  return rows;
}

let MENU_COLUMN_MEASURE_CTX = null;
function menuColumnTextWidth(text, font) {
  if (!MENU_COLUMN_MEASURE_CTX) {
    MENU_COLUMN_MEASURE_CTX = document.createElement("canvas").getContext("2d");
  }
  MENU_COLUMN_MEASURE_CTX.font = font;
  return MENU_COLUMN_MEASURE_CTX.measureText(String(text || "")).width;
}

function alignMenuColumns(menu) {
  if (!menu || !menu.querySelectorAll) return;
  const style = getComputedStyle(menu);
  const font = `400 ${style.fontSize} ${style.fontFamily}`;
  const panels = [menu].concat(
    Array.from(menu.querySelectorAll(".dropdownMenuSubmenuPanel")),
  );
  panels.forEach((panel) => {
    const rows = menuColumnRows(panel);
    if (!rows.length) return;
    let keyWidth = 0;
    let anyCheck = false;
    let anyChevron = false;
    rows.forEach((row) => {
      const key = row.querySelector(":scope > .dropdownMenuSubmenuLabelWithIcon > .menuRowKey");
      if (key) keyWidth = Math.max(keyWidth, menuColumnTextWidth(key.getAttribute("data-key"), font));
      if (row.classList.contains("menuToggleOn") || row.classList.contains("menuToggleOff"))
        anyCheck = true;
      if (row.classList.contains("dropdownMenuSubmenuTrigger")) anyChevron = true;
    });
    panel.style.setProperty("--menu-col-key", keyWidth ? `${Math.ceil(keyWidth) + 1}px` : "0px");
    panel.classList.toggle("menuColKeys", keyWidth > 0);
    panel.classList.toggle("menuColChecks", anyCheck);
    panel.classList.toggle("menuColChevrons", anyChevron);
    rows.forEach((row) => {
      row.classList.add("menuAligned");
      const label = row.querySelector(":scope > .dropdownMenuSubmenuLabelWithIcon");
      label.classList.add("menuAlignedLabel");
      if (!label.querySelector(":scope > .menuRowKey")) {
        const empty = document.createElement("span");
        empty.className = "menuRowKey menuRowKeyEmpty";
        empty.setAttribute("aria-hidden", "true");
        label.appendChild(empty);
      }
      if (!row.querySelector(":scope > .menuRowCheck")) {
        const check = document.createElement("span");
        check.className = "menuRowCheck";
        check.setAttribute("aria-hidden", "true");
        const caret = row.querySelector(":scope > .dropdownMenuSubmenuCaret");
        row.insertBefore(check, caret || null);
      }
      if (
        !row.classList.contains("dropdownMenuSubmenuTrigger") &&
        !row.querySelector(":scope > .menuRowChevronSlot")
      ) {
        const slot = document.createElement("span");
        slot.className = "menuRowChevronSlot";
        slot.setAttribute("aria-hidden", "true");
        row.appendChild(slot);
      }
    });
  });
}
