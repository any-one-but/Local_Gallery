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
    Hidden: "toggleShowHiddenFolder",
    Stored: "toggleShowStoredFolders",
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
  Thumbnails: Object.freeze({ "Thumbnail size": "cycleThumbnailSize" }),
  "Display names": Object.freeze({
    "Show file names": "toggleShowFileNames",
    "Position number prefixes": "toggleShowPositionNumbers",
    "Trim before last dash": "toggleHideBeforeLastDash",
    "Hide file extensions": "toggleHideFileExtensions",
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
  Hidden: "hiddenSelection",
});
const SELECT_MENU_ROW_KEY_SECTIONS = new Set(["", "Folder options", "Tag options"]);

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
