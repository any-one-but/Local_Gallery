/* Menu key hints
   A menu row that also has a key of its own shows that key in grey at its
   right end, the way a Mac menu does, so the menu teaches the keys. */

// Which control a row runs, by the submenu it sits in and its name (the part
// before a cycler's ": Value"). The settings menu's top level is "". Only
// rows that do exactly what the control does are listed.
const APP_MENU_ROW_KEY_ACTIONS = Object.freeze({
  "": Object.freeze({ "Refresh app": "refreshWorkspace" }),
  General: Object.freeze({
    Sort: "cycleFolderSort",
    "Media filter": "cycleFilter",
    "Quick navigation": "toggleQuickNavigation",
    "Reveal hidden items": "toggleShowHiddenFolder",
    "Utility containers": "toggleUtilityContainers",
    Untagged: "toggleUntaggedContainer",
    "Float tags": "toggleFloatTags",
    Slideshow: "slideshow",
    "Video sound": "muteToggle",
    "Video speed": "cycleVideoSpeed",
    "Disable messages": "toggleMuteMessages",
  }),
  Filters: Object.freeze({
    Preset: "cycleAppearancePresets",
    "Filters on": "cycleAppearancePresets",
    "Animated filters": "toggleAnimatedFilters",
  }),
  Appearance: Object.freeze({
    Theme: "cycleAppTheme",
  }),
  Thumbnails: Object.freeze({
    "Thumbnail size": "cycleThumbnailSize",
    "Trim file names before ` - `": "toggleHideBeforeLastDash",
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
// (right-aligned), the key, and at the very end one column shared by the
// checkmark and the chevron (a row is a toggle or opens a list, never both). A column takes room only in a level where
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
    let anyEnd = false;
    rows.forEach((row) => {
      const key = row.querySelector(":scope > .dropdownMenuSubmenuLabelWithIcon > .menuRowKey");
      if (key) keyWidth = Math.max(keyWidth, menuColumnTextWidth(key.getAttribute("data-key"), font));
      if (
        row.classList.contains("menuToggleOn") ||
        row.classList.contains("menuToggleOff") ||
        row.classList.contains("dropdownMenuSubmenuTrigger")
      )
        anyEnd = true;
    });
    panel.style.setProperty("--menu-col-key", keyWidth ? `${Math.ceil(keyWidth) + 1}px` : "0px");
    panel.classList.toggle("menuColKeys", keyWidth > 0);
    panel.classList.toggle("menuColEnd", anyEnd);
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

/* A label may hold `code` in backticks (Trim file names before ` - `): drawn
   as a small code chip, the way markdown shows it. Run after the key hints,
   which read the label as written. */
function decorateMenuCodeSpans(root) {
  if (!root || !root.querySelectorAll) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      /`[^`]+`/.test(n.nodeValue || "") && !n.parentElement?.closest?.("input, textarea, code")
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT,
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach((node) => {
    const frag = document.createDocumentFragment();
    String(node.nodeValue).split(/(`[^`]+`)/).forEach((part) => {
      if (/^`[^`]+`$/.test(part)) {
        const code = document.createElement("code");
        code.className = "lgCode";
        code.textContent = part.slice(1, -1);
        frag.appendChild(code);
      } else if (part) frag.appendChild(document.createTextNode(part));
    });
    node.parentNode.replaceChild(frag, node);
  });
}
