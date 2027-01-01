/* Top bar panels
   The mouse menus: the settings panels opened from the top bar, the select
   panel opened on a card, and their confirm popup. */

/* Every menu comes in two kinds (Jo, 2026-12-09). The keyboard menus are the
   ones the app always had (#appActionMenu). These are the mouse ones, laid
   out for a pointer: everything in a section on one page in grouped cards,
   switches, segmented controls, pop-up lists, colour swatches and sliders,
   search fields, nothing to step into but the few long lists. Which kind is
   up follows the input in use: moving the mouse while a keyboard menu is open
   puts its mouse panel up on the same section or item, and a key pressed
   while a mouse panel is open puts the keyboard menu up there instead.

   The two always offer the same settings and do the same thing: the panels
   read the rows the keyboard menu's own builders make (buildAppMenuBasicsSubmenu
   and the rest; buildAppMenuItems in select mode) and every control here
   presses the builder's own row. So a row added to a keyboard menu appears in
   its mouse panel by itself, drawn by its kind. Only the layout is the
   panel's own. Jump to..., Music, History and Controls are laid out by hand.

   One panel element serves all of it, since only one is open at a time. */

const TOP_PANEL = {
  el: null,
  kind: "", // "settings" | "select"
  section: "",
  anchor: null, // the top bar button it hangs from
  card: null, // the select panel's card
  expanded: new Set(), // disclosed rows, by name
};
let TP_LAST_SECTION = "General";
let TP_RUNNING = false;
let TP_CLOSE_REQUESTED = false;
let TP_CAPTURE_CONTROL = "";
let TP_CONTROLS_QUERY = "";
let TP_JUMP_STACK = null;
let TP_JUMP_QUERY = "";
let TP_HISTORY_TAB = "Stats";

const TP_SECTIONS = [
  { label: "Jump to...", special: "jump" },
  { label: "General", build: () => buildAppMenuBasicsSubmenu() },
  { label: "Filters", build: () => buildAppMenuAppearanceSubmenu() },
  { label: "Appearance", build: () => buildAppMenuAppearanceSettingsSubmenu() },
  { label: "Thumbnails", build: () => buildAppMenuThumbnailsSubmenu() },
  { label: "Music", special: "music" },
  { label: "History", special: "history", build: () => buildAppMenuHistorySubmenu() },
  { label: "Shortcuts", special: "controls", build: () => buildAppMenuControlsSubmenu() },
  { label: "Lock", build: () => buildAppMenuLockSubmenu() },
  { label: "Experimental", build: () => buildAppMenuExperimentalSubmenu() },
  { label: "Library folder", build: () => buildAppMenuLibraryFolderSubmenu() },
  {
    label: "Refresh app",
    action: () => handleExtrasKeybindAction("refreshWorkspace"),
  },
];

function tpSection(label) {
  return TP_SECTIONS.find((s) => s.label === label) || null;
}

/* ----- The top bar: the gear, path and counts on the left, the section
   icons centred, the search on the right ----- */

function installTopBarPanelButtons() {
  const top = document.getElementById("titlePaneTop");
  if (!top || document.getElementById("titleMouseBtns")) return;
  const left = document.createElement("div");
  left.id = "titleLeft";
  const right = document.createElement("div");
  right.id = "titleRight";
  const group = document.createElement("div");
  group.id = "titleMouseBtns";
  ["titleNavBtns", "titleMain", "titleBtns"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) left.appendChild(el);
  });
  ["directoriesSearchRow", "titleKeyHint"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) right.appendChild(el);
  });
  TP_SECTIONS.forEach((sec) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "titleMouseBtn";
    btn.dataset.topPanel = sec.label;
    btn.title = sec.label.replace(/\.\.\.$/, "");
    btn.setAttribute("aria-label", btn.title);
    btn.innerHTML = APP_ICON_SVGS[APP_MENU_SECTION_ICON_KEYS[sec.label]] || "";
    group.appendChild(btn);
  });
  top.classList.add("lgTopBarCentered");
  top.append(left, group, right);
  const panel = document.createElement("div");
  panel.id = "lgTopPanel";
  panel.hidden = true;
  document.body.appendChild(panel);
  TOP_PANEL.el = panel;
}
installTopBarPanelButtons();

function topPanelIsOpen() {
  return !!(TOP_PANEL.el && !TOP_PANEL.el.hidden);
}

function tpCloseKeyboardMenu() {
  if (appActionMenuEl?.classList?.contains("open")) {
    allowMenuClose();
    closeAppMenu();
  }
}

function tpResetState() {
  TOP_PANEL.expanded = new Set();
  TP_CAPTURE_CONTROL = "";
  TP_CONTROLS_QUERY = "";
  TP_JUMP_STACK = null;
  TP_JUMP_QUERY = "";
  APP_MENU_CALENDAR_DAY_VIEW = "";
  resetAppMenuScoreChartState();
  APP_MENU_HISTORY_DAY_DELETE_CONFIRM = "";
  resetAddToTagCreateDraft();
  tpClosePopup();
}

function tpShowPanel(kind) {
  const panel = TOP_PANEL.el;
  panel.hidden = false;
  panel.dataset.kind = kind;
  panel.classList.remove("tpIn");
  void panel.offsetWidth;
  panel.classList.add("tpIn");
}

function openTopPanel(label, anchorBtn = null) {
  const sec = tpSection(label);
  const panel = TOP_PANEL.el;
  if (!sec || !panel || !WS.root) return;
  if (sec.action) {
    closeTopPanel();
    sec.action();
    return;
  }
  const switching = topPanelIsOpen() && TOP_PANEL.kind === "settings";
  tpCloseKeyboardMenu();
  tpResetState();
  TOP_PANEL.kind = "settings";
  TOP_PANEL.section = label;
  TOP_PANEL.anchor = anchorBtn || null;
  TOP_PANEL.card = null;
  TP_LAST_SECTION = label;
  if (!switching) tpShowPanel("settings");
  tpMarkSectionButton();
  if (label === "Music" && !MUSIC.listed && !MUSIC.loading) {
    musicLoadTracks().then(() => renderTopPanel());
  }
  renderTopPanel();
  if (switching) TOP_PANEL.el.querySelector(".tpPanelBody")?.scrollTo(0, 0);
}

function tpMarkSectionButton() {
  document.querySelectorAll("#titleMouseBtns .titleMouseBtn").forEach((b) => {
    b.classList.toggle(
      "on",
      TOP_PANEL.kind === "settings" && b.dataset.topPanel === TOP_PANEL.section,
    );
  });
}

// The settings window sits in the middle, under the top bar, one height for
// every tab so switching tabs never makes it jump.
function tpPlaceSettingsWindow() {
  const panel = TOP_PANEL.el;
  const bar = document.getElementById("titlePaneTop");
  const top = Math.round((bar ? bar.getBoundingClientRect().bottom : 48) + 8);
  const w = panel.offsetWidth;
  panel.style.left = `${Math.max(8, Math.round((window.innerWidth - w) / 2))}px`;
  panel.style.top = `${top}px`;
  panel.style.maxHeight = "";
  panel.style.height = `${Math.max(320, Math.min(680, window.innerHeight - top - 16))}px`;
}

// What closed last and when: a row that closes the panel and opens
// something over the window (the journal) can come back to it.
const TP_LAST_CLOSED = { section: "", at: 0 };

function closeTopPanel() {
  if (!topPanelIsOpen()) return false;
  if (TOP_PANEL.kind === "settings") {
    TP_LAST_CLOSED.section = TOP_PANEL.section;
    TP_LAST_CLOSED.at = performance.now();
  }
  tpClosePopup();
  TOP_PANEL.el.hidden = true;
  TOP_PANEL.kind = "";
  TOP_PANEL.section = "";
  TOP_PANEL.card = null;
  TOP_PANEL.anchor = null;
  TP_CAPTURE_CONTROL = "";
  tpMarkSectionButton();
  return true;
}

// A top bar icon: opens the settings window on its tab, moves an open
// window to it, or closes the window when that tab is already showing.
function toggleTopPanel(label) {
  if (topPanelIsOpen() && TOP_PANEL.kind === "settings" && TOP_PANEL.section === label)
    closeTopPanel();
  else openTopPanel(label);
}

/* ----- The select panel ----- */

function openMouseSelectPanel(card) {
  const panel = TOP_PANEL.el;
  if (!panel || !card || !WS.root) return false;
  tpCloseKeyboardMenu();
  tpResetState();
  TOP_PANEL.kind = "select";
  TOP_PANEL.section = "";
  TOP_PANEL.anchor = null;
  TOP_PANEL.card = card;
  TOP_PANEL.el.style.height = "";
  tpShowPanel("select");
  tpMarkSectionButton();
  renderTopPanel();
  return true;
}

function tpPlaceBesideCard() {
  const panel = TOP_PANEL.el;
  const card = TOP_PANEL.card;
  if (!panel || !card || !card.isConnected) return;
  const r = card.getBoundingClientRect();
  const w = panel.offsetWidth;
  const top0 = 56;
  panel.style.maxHeight = `${window.innerHeight - top0 - 12}px`;
  const h = panel.offsetHeight;
  let left = r.right + 10;
  if (left + w > window.innerWidth - 8) left = r.left - w - 10;
  if (left < 8) left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
  const top = Math.max(top0, Math.min(r.top, window.innerHeight - h - 12));
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
}

function tpSelectMenuOpenOn(card) {
  return topPanelIsOpen() && TOP_PANEL.kind === "select" && TOP_PANEL.card === card;
}

/* ----- Reading what the keyboard menu's builders make ----- */

function tpBuildNodes(sectionLabel = TOP_PANEL.section) {
  const prev = BUILDING_NAVIGATION_ONLY_ACTION_MENU;
  BUILDING_NAVIGATION_ONLY_ACTION_MENU = true;
  try {
    if (TOP_PANEL.kind === "select") {
      const prevMode = APP_MENU_MODE;
      APP_MENU_MODE = "select";
      try {
        return buildAppMenuItems();
      } finally {
        APP_MENU_MODE = prevMode;
      }
    }
    const sec = tpSection(sectionLabel);
    if (!sec || !sec.build) return [];
    let el = sec.build();
    if (!el) return [];
    el = withAppMenuNestedIcons(withAppMenuSectionIcon(el));
    const panel = el.querySelector(":scope > .dropdownMenuSubmenuPanel");
    return panel ? Array.from(panel.children) : [];
  } finally {
    BUILDING_NAVIGATION_ONLY_ACTION_MENU = prev;
  }
}

function tpName(el) {
  if (!el) return "";
  const clone = el.cloneNode(true);
  clone
    .querySelectorAll(
      ".appIcon, .menuRowValue, .menuRowKey, .dropdownMenuSubmenuCaret, .menuRowChevronSlot, .lgFilterStep, .menuRowCheck",
    )
    .forEach((n) => n.remove());
  return String(clone.textContent || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[●○]\s*/, "");
}

function tpToggleState(btn) {
  if (btn.classList.contains("menuToggleOn")) return true;
  if (btn.classList.contains("menuToggleOff")) return false;
  const text = String(btn.textContent || "").trim();
  if (text.startsWith("●")) return true;
  if (text.startsWith("○")) return false;
  return null;
}

function tpIconOf(el) {
  const icon = el?.querySelector?.(".appIcon");
  return icon ? icon.outerHTML : "";
}

function tpIsDestructive(node) {
  return (
    node.classList.contains("destructiveAction") ||
    /^(move-to-trash|delete)$/.test(String(node.dataset.action || ""))
  );
}

// One row of a keyboard menu, read as what it is.
function tpEntry(node) {
  if (!node || node.nodeType !== 1) return null;
  if (node.classList.contains("dropdownMenuItemInfo") || node.classList.contains("dropdownMenuItemInfoHeader")) {
    const rows = Array.from(node.querySelectorAll(".dropdownMenuItemInfoRow")).map((r) => [
      tpName(r.querySelector(".dropdownMenuItemInfoLabel")),
      tpName(r.querySelector(".dropdownMenuItemInfoValue")),
    ]);
    return { kind: "info", rows };
  }
  if (node.classList.contains("dropdownMenuSubmenu")) {
    const trigger = node.querySelector(":scope > .dropdownMenuSubmenuTrigger");
    const panel = node.querySelector(":scope > .dropdownMenuSubmenuPanel");
    const children = Array.from(panel?.children || []);
    const stateKey = String(trigger?.dataset?.menuStateKey || "");
    if (node.classList.contains("menuCycleSubmenu")) {
      const raw = tpName(trigger);
      return {
        kind: "cycle",
        name: stateKey.startsWith("cycle:") ? stateKey.slice(6) : raw.split(": ")[0],
        icon: tpIconOf(trigger),
        choices: children
          .filter((b) => b.tagName === "BUTTON")
          .map((b) => ({ label: tpName(b), on: tpToggleState(b) === true, el: b })),
      };
    }
    return {
      kind: "submenu",
      name: tpName(trigger),
      icon: tpIconOf(trigger),
      trigger,
      hybrid: trigger?.dataset?.appMenuHybrid === "true",
      entries: tpEntries(children),
      nodes: children,
    };
  }
  if (node.tagName === "BUTTON") {
    if (node.disabled) return null;
    if (node.dataset.appMenuFilterControl)
      return {
        kind: "filter",
        key: node.dataset.appMenuFilterControl,
        icon: tpIconOf(node),
      };
    if (node.classList.contains("appMenuControlRow"))
      return { kind: "control", id: node.dataset.appMenuControl };
    if (node.classList.contains("appMenuHistoryDayRow"))
      return { kind: "historyDay", root: node.dataset.appMenuHistoryRoot, el: node };
    if (node.classList.contains("appMenuStatsRow")) return { kind: "static", el: node };
    if (node.classList.contains("appMenuJournalRow"))
      return {
        kind: "action",
        name: tpName(node.querySelector(".appMenuJournalDate")),
        sub: tpName(node.querySelector(".appMenuJournalHeadings")),
        el: node,
        leaves: true,
      };
    const on = tpToggleState(node);
    return {
      kind: on == null ? "action" : "toggle",
      name: tpName(node),
      icon: tpIconOf(node),
      on,
      el: node,
      destructive: tpIsDestructive(node),
      stateKey: String(node.dataset.menuStateKey || ""),
    };
  }
  if (node.classList.contains("appMenuCalendar")) return { kind: "calendar", el: node };
  if (node.classList.contains("dropdownMenuTitle")) return { kind: "title", text: tpName(node) };
  if (node.classList.contains("dropdownMenuHint")) return { kind: "hint", text: tpName(node) };
  if (node.classList.contains("appMenuHistoryDayRule")) return null;
  // Words written for the keys ("Step right onto Delete...") are left out.
  if (/step right|press /i.test(String(node.textContent || ""))) return null;
  if (!String(node.textContent || "").trim()) return null;
  return { kind: "static", el: node };
}

function tpEntries(nodes) {
  return nodes.map(tpEntry).filter(Boolean);
}

/* ----- Running a row ----- */

// Presses the builder's own row. If the row closed the keyboard menu (it
// went somewhere, or opened a naming field), the panel closes too.
function tpRun(fn) {
  TP_RUNNING = true;
  TP_CLOSE_REQUESTED = false;
  try {
    fn();
  } finally {
    TP_RUNNING = false;
  }
  if (TP_CLOSE_REQUESTED) {
    // A confirm the row asked for stays over the panel until answered.
    if (TP_CONFIRM) TP_CONFIRM.closePanel = true;
    else closeTopPanel();
    return;
  }
  renderTopPanel();
  // Some changes land a moment later (a refresh, a save).
  setTimeout(() => {
    if (topPanelIsOpen() && !TP_CAPTURE_CONTROL && !tpPopupIsOpen()) renderTopPanel();
  }, 300);
}

(function wrapCloseAppMenu() {
  const original = window.closeAppMenu;
  if (typeof original !== "function") return;
  window.closeAppMenu = function (...args) {
    if (TP_RUNNING && !menuAutoCloseSuppressed()) TP_CLOSE_REQUESTED = true;
    return original.apply(this, args);
  };
})();

/* ----- Small builders ----- */

function tpEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

function tpButton(cls, text, onClick, title = "") {
  const btn = tpEl("button", cls, text);
  btn.type = "button";
  if (title) {
    btn.title = title;
    btn.setAttribute("aria-label", title);
  }
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick(e);
    renderTopPanel();
  });
  return btn;
}

function tpHead(text) {
  return tpEl("div", "tpHead", text);
}

function tpLabel(icon, name, sub = "") {
  const label = tpEl("span", "tpLabel");
  if (icon) {
    const wrap = tpEl("span", "tpIcon");
    wrap.innerHTML = icon;
    label.appendChild(wrap);
  }
  const text = tpEl("span", "tpText");
  const main = tpEl("span", "tpTextMain", name);
  decorateMenuCodeSpans(main);
  text.appendChild(main);
  if (sub) text.appendChild(tpEl("span", "tpTextSub", sub));
  label.appendChild(text);
  return label;
}

function tpIcon(key) {
  return APP_ICON_SVGS[key] || "";
}

function tpCard(extra = "") {
  return tpEl("div", "tpCard" + (extra ? " " + extra : ""));
}

function tpSearchField(value, placeholder, onInput) {
  const wrap = tpEl("label", "tpSearch");
  wrap.innerHTML = tpIcon("luSearch") || "";
  const input = document.createElement("input");
  input.type = "search";
  input.placeholder = placeholder;
  input.value = value;
  input.spellcheck = false;
  input.addEventListener("input", () => onInput(input.value));
  input.addEventListener("click", (e) => e.stopPropagation());
  wrap.appendChild(input);
  return wrap;
}

/* ----- Drawing ----- */

function renderTopPanel(onlySection = "") {
  if (!topPanelIsOpen()) return;
  if (onlySection && onlySection !== TOP_PANEL.section) return;
  const panel = TOP_PANEL.el;
  const scrolls = Array.from(panel.querySelectorAll(".tpScroll")).map((n) => n.scrollTop);
  const bodyScroll = panel.querySelector(".tpPanelBody")?.scrollTop || 0;
  const focused = document.activeElement;
  const focusedSearch = focused && panel.contains(focused) && focused.matches("input[type=search]");
  const caret = focusedSearch ? focused.selectionStart : 0;
  panel.textContent = "";
  const body = tpEl("div", "tpPanelBody");
  if (TOP_PANEL.kind === "select") {
    renderSelectPanel(body);
    panel.appendChild(body);
  } else {
    const sec = tpSection(TOP_PANEL.section);
    body.appendChild(tpPanelTitle(sec.label));
    if (sec.special === "music") renderMusicPanel(body);
    else if (sec.special === "jump") renderJumpPanel(body);
    else if (sec.special === "history") renderHistoryPanel(body);
    else if (sec.special === "controls") renderControlsPanel(body);
    else tpRenderEntriesInto(body, tpEntries(tpBuildNodes()), 0);
    panel.append(tpSettingsTabs(), body);
  }
  body.scrollTop = bodyScroll;
  panel.querySelectorAll(".tpScroll").forEach((n, i) => {
    if (scrolls[i] != null) n.scrollTop = scrolls[i];
  });
  if (focusedSearch) {
    const input = panel.querySelector("input[type=search]");
    if (input) {
      input.focus();
      try {
        input.setSelectionRange(caret, caret);
      } catch {}
    }
  }
  if (TOP_PANEL.kind === "select") tpPlaceBesideCard();
  else tpPlaceSettingsWindow();
}

// The settings window's tabs: every section down the left, as System
// Settings has them; Refresh app last, set apart, since it runs at once.
function tpSettingsTabs() {
  const nav = tpEl("nav", "tpTabs");
  TP_SECTIONS.forEach((sec) => {
    const btn = tpEl(
      "button",
      "tpTab" + (sec.label === TOP_PANEL.section ? " on" : "") + (sec.action ? " tpTabAction" : ""),
    );
    btn.type = "button";
    btn.innerHTML =
      tpIcon(APP_MENU_SECTION_ICON_KEYS[sec.label]) +
      `<span>${escapeHtml(sec.label.replace(/\.\.\.$/, ""))}</span>`;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (sec.label !== TOP_PANEL.section) openTopPanel(sec.label);
    });
    nav.appendChild(btn);
  });
  return nav;
}

function tpPanelTitle(label) {
  const head = tpEl("div", "tpPanelTitle");
  head.innerHTML =
    tpIcon(APP_MENU_SECTION_ICON_KEYS[label]) +
    `<span>${escapeHtml(label.replace(/\.\.\.$/, ""))}</span>`;
  return head;
}

// What kind of control a row is drawn as decides which card it shares: rows
// of one kind sit together, and a change of kind starts a new card.
function tpEntryGroup(entry, depth = 0) {
  if (TOP_PANEL.kind === "select" || depth > 0) {
    if (entry.kind === "action" && entry.destructive) return "danger";
    if (entry.kind === "cycle" && TP_SCHEME_SWATCH_CYCLERS[entry.name]) return "swatch:" + entry.name;
    return "row";
  }
  if (entry.kind === "toggle") return "switch";
  if (entry.kind === "cycle") return TP_SCHEME_SWATCH_CYCLERS[entry.name] ? "swatch:" + entry.name : "choice";
  if (entry.kind === "filter")
    return FILTER_MENU_EFFECT_CONTROLS.some((c) => c.key === entry.key) ? "slider:Effects" : "slider:Color";
  if (entry.kind === "action" && entry.destructive) return "danger";
  return "row";
}

function tpRenderEntriesInto(container, entries, depth) {
  let card = null;
  let group = "";
  const flush = () => {
    if (card && card.childNodes.length) container.appendChild(card);
    card = null;
    group = "";
  };
  entries.forEach((entry) => {
    if (entry.kind === "submenu" && !entry.hybrid) {
      flush();
      tpRenderSubmenuSection(container, entry, depth);
      return;
    }
    if (entry.kind === "title") {
      flush();
      container.appendChild(tpEl("div", "tpSectionHead", entry.text));
      return;
    }
    if (entry.kind === "info") {
      flush();
      container.appendChild(tpInfoCard(entry));
      return;
    }
    if (entry.kind === "hint") {
      if (card) card.appendChild(tpEl("div", "tpHint", entry.text));
      else container.appendChild(tpEl("div", "tpHint", entry.text));
      return;
    }
    if (entry.kind === "static") {
      flush();
      container.appendChild(tpStatic(entry.el));
      return;
    }
    const g = tpEntryGroup(entry, depth);
    if (!card || g !== group) {
      flush();
      // The filters fall in two kinds, each under its name.
      if (g.startsWith("slider:")) container.appendChild(tpEl("div", "tpSectionHead", g.slice(7)));
      card = tpCard(g === "danger" ? "tpDangerCard" : "");
      group = g;
    }
    const el = tpRenderRow(entry);
    if (el) card.appendChild(el);
  });
  flush();
}

// A submenu is drawn in place, under its own heading: nothing to step into.
// A long one (every Tag, every song) scrolls inside its card.
function tpRenderSubmenuSection(container, entry, depth) {
  if (!entry.entries.length) return;
  const head = tpEl("div", depth ? "tpSubHead" : "tpSectionHead");
  head.innerHTML = (depth ? "" : entry.icon) + `<span>${escapeHtml(entry.name)}</span>`;
  container.appendChild(head);
  const inner = tpEl("div", "tpSection");
  tpRenderEntriesInto(inner, entry.entries, depth + 1);
  if (entry.entries.length > 12) inner.classList.add("tpScroll", "tpLong");
  container.appendChild(inner);
}

function tpRenderRow(entry) {
  switch (entry.kind) {
    case "toggle":
      return tpSwitchRow(entry);
    case "action":
      return tpActionRow(entry);
    case "cycle":
      return tpCycleRow(entry);
    case "submenu":
      return tpHybridRow(entry);
    case "filter":
      return tpFilterRow(entry);
    case "control":
      return tpControlRow(entry);
    case "historyDay":
      return tpHistoryDayRow(entry);
    default:
      return null;
  }
}

function tpStatic(el) {
  const wrap = tpEl("div", "tpStatic");
  const clone = el.cloneNode(true);
  clone.removeAttribute("aria-hidden");
  wrap.appendChild(clone);
  return wrap;
}

function tpInfoCard(entry) {
  const card = tpCard("tpInfo");
  entry.rows.forEach(([k, v]) => {
    const row = tpEl("div", "tpInfoRow");
    row.append(tpEl("span", "tpInfoKey", k), tpEl("span", "tpInfoValue", v));
    card.appendChild(row);
  });
  return card;
}

function tpSwitch(on) {
  const sw = tpEl("span", "tpSwitch" + (on ? " on" : ""));
  sw.innerHTML = '<span class="tpKnob"></span>';
  return sw;
}

// A setting that is on or off: the name, and a switch; the whole row flips it.
function tpSwitchRow(entry) {
  const row = tpEl("button", "tpRow");
  row.type = "button";
  row.setAttribute("role", "switch");
  row.setAttribute("aria-checked", entry.on ? "true" : "false");
  row.append(tpLabel(entry.icon, entry.name), tpSwitch(entry.on));
  row.addEventListener("click", (e) => {
    e.stopPropagation();
    tpRun(() => entry.el.click());
  });
  return row;
}

function tpActionRow(entry) {
  const row = tpEl("button", "tpRow tpActionRow" + (entry.destructive ? " tpDanger" : ""));
  row.type = "button";
  row.append(tpLabel(entry.icon, entry.name, entry.sub || ""));
  row.addEventListener("click", (e) => {
    e.stopPropagation();
    if (entry.leaves) {
      closeTopPanel();
      entry.el.click();
      return;
    }
    tpRun(() => entry.el.click());
  });
  return row;
}

// A row that does something when pressed and holds more besides (Create new
// tag and its settings): pressed, it acts; its disclosure shows the rest.
function tpHybridRow(entry) {
  const wrap = tpEl("div", "tpHybrid");
  const row = tpEl("div", "tpRow tpSplitRow");
  const main = tpEl("button", "tpSplitMain");
  main.type = "button";
  main.append(tpLabel(entry.icon, entry.name));
  main.addEventListener("click", (e) => {
    e.stopPropagation();
    tpRun(() => entry.trigger.click());
  });
  const open = TOP_PANEL.expanded.has(entry.name);
  const more = tpEl("button", "tpDisclose" + (open ? " open" : ""));
  more.type = "button";
  more.title = open ? "Show less" : "More options";
  more.innerHTML = SUBMENU_CHEVRON_SVG;
  more.addEventListener("click", (e) => {
    e.stopPropagation();
    if (open) TOP_PANEL.expanded.delete(entry.name);
    else TOP_PANEL.expanded.add(entry.name);
    renderTopPanel();
  });
  row.append(main, more);
  wrap.appendChild(row);
  if (open) {
    const inner = tpEl("div", "tpDisclosed");
    tpRenderEntriesInto(inner, entry.entries, 2);
    wrap.appendChild(inner);
  }
  return wrap;
}

/* ----- A setting with several values ----- */

const TP_SCHEME_SWATCH_CYCLERS = { "Theme color": "tint", "Accent color": "accent" };

// Two or three short values: a segmented control. More: a pop-up button
// showing the value, with the list a click away. The scheme colours: swatches.
function tpCycleRow(entry) {
  const swatchKind = TP_SCHEME_SWATCH_CYCLERS[entry.name];
  if (swatchKind) {
    const block = tpEl("div", "tpRow tpStacked");
    block.append(tpLabel(entry.icon, entry.name), tpSwatchGrid(entry, swatchKind));
    return block;
  }
  const short =
    entry.choices.length <= 4 &&
    entry.choices.every((c) => c.label.length <= 9) &&
    entry.choices.reduce((n, c) => n + c.label.length, 0) <= 30;
  // Four values do not fit beside a name: they go under it, full width.
  const row = tpEl("div", "tpRow" + (short && entry.choices.length > 3 ? " tpStacked" : ""));
  row.appendChild(tpLabel(entry.icon, entry.name));
  if (short) {
    const seg = tpEl("div", "tpSeg");
    entry.choices.forEach((c) => {
      const btn = tpEl("button", "tpSegBtn" + (c.on ? " on" : ""), c.label);
      btn.type = "button";
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!c.on) tpRun(() => c.el.click());
      });
      seg.appendChild(btn);
    });
    row.appendChild(seg);
    return row;
  }
  const current = entry.choices.find((c) => c.on);
  const pop = tpEl("button", "tpPopButton");
  pop.type = "button";
  pop.innerHTML =
    `<span>${escapeHtml(current ? current.label : "Choose")}</span>` +
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/></svg>`;
  pop.addEventListener("click", (e) => {
    e.stopPropagation();
    tpOpenPopup(pop, entry.choices);
  });
  row.appendChild(pop);
  return row;
}

/* The pop-up list: the values, a check on the current one, over the panel
   right where the button is. */
let TP_POPUP = null;
function tpPopupIsOpen() {
  return !!TP_POPUP;
}
function tpClosePopup() {
  if (!TP_POPUP) return;
  const el = TP_POPUP;
  TP_POPUP = null;
  el.classList.add("tpOut");
  setTimeout(() => el.remove(), 120);
}
function tpOpenPopup(button, choices) {
  tpClosePopup();
  const list = tpEl("div", "tpPopup");
  choices.forEach((c) => {
    const item = tpEl("button", "tpPopItem" + (c.on ? " on" : ""));
    item.type = "button";
    const check = tpEl("span", "tpPopCheck");
    if (c.on) check.innerHTML = tpIcon("luCheck") || "✓";
    item.append(check, tpEl("span", "", c.label));
    item.addEventListener("click", (e) => {
      e.stopPropagation();
      tpClosePopup();
      if (!c.on) tpRun(() => c.el.click());
    });
    list.appendChild(item);
  });
  document.body.appendChild(list);
  TP_POPUP = list;
  const b = button.getBoundingClientRect();
  const w = Math.max(list.offsetWidth, b.width);
  list.style.minWidth = `${b.width}px`;
  const onIndex = Math.max(0, choices.findIndex((c) => c.on));
  const itemH = list.firstChild ? list.firstChild.offsetHeight : 28;
  let top = b.top - 4 - onIndex * itemH;
  top = Math.max(8, Math.min(top, window.innerHeight - list.offsetHeight - 8));
  list.style.top = `${top}px`;
  list.style.left = `${Math.max(8, Math.min(b.right - w, window.innerWidth - w - 8))}px`;
}

function tpSchemeColors(value, theme) {
  const hsl = (c) => `hsl(${c[0]}, ${c[1]}%, ${c[2]}%)`;
  if (value === "default") {
    return theme === "light"
      ? { bg: "hsl(211, 60%, 88%)", accent: "hsl(211, 100%, 52%)" }
      : { bg: "hsl(220, 6%, 11%)", accent: "hsl(210, 100%, 52%)" };
  }
  if (value === "pure") {
    return theme === "light"
      ? { bg: "hsl(0, 0%, 100%)", accent: "hsl(0, 0%, 0%)" }
      : { bg: "hsl(0, 0%, 0%)", accent: "hsl(0, 0%, 100%)" };
  }
  const scheme = uiColorSchemes().find((s) => s.value === value);
  if (!scheme) return null;
  const side = scheme[theme === "light" ? "light" : "dark"];
  if (theme !== "light") return { bg: hsl(side.bg), accent: hsl(side.accent) };
  // In light the schemes' own page colours are all near white and their
  // accents deep, so the dots read as grey and dark. They are drawn as what
  // the colour is instead: a pale wash of its hue, and the accent at the
  // brightness macOS gives its own accent dots.
  const [h, sat] = side.accent;
  return {
    bg: `hsl(${h}, ${Math.min(60, sat)}%, 88%)`,
    accent: `hsl(${h}, ${Math.min(90, sat)}%, 54%)`,
  };
}

function tpSwatchGrid(entry, kind) {
  const opts = WS.meta?.options || {};
  const theme = normalizeAppThemeValue(opts.appTheme);
  const tintNow = normalizeUiTintValue(opts.uiTint);
  const palettes = kind === "tint" ? uiTintPalettes() : uiHighlightPalettes();
  const grid = tpEl("div", "tpSwatches");
  entry.choices.forEach((choice) => {
    const pal = palettes.find((p) => p.label === choice.label) || null;
    const value = pal ? pal.value : "";
    const colors =
      value === "match" ? tpSchemeColors(tintNow, theme) : tpSchemeColors(value, theme);
    const btn = tpEl("button", "tpSwatch" + (choice.on ? " on" : ""));
    btn.type = "button";
    btn.title = pal?.cycleLabel || choice.label;
    btn.setAttribute("aria-label", btn.title);
    if (colors) {
      btn.style.setProperty("--sw-bg", kind === "accent" ? colors.accent : colors.bg);
      btn.style.setProperty("--sw-dot", colors.accent);
    }
    if (kind === "tint") btn.appendChild(tpEl("span", "tpSwatchDot"));
    if (value === "match") btn.classList.add("tpSwatchMatch");
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!choice.on) tpRun(() => choice.el.click());
    });
    grid.appendChild(btn);
  });
  const picked = entry.choices.find((c) => c.on);
  const caption = tpEl("div", "tpSwatchCaption");
  const pal = palettes.find((p) => p.label === picked?.label);
  caption.textContent = pal?.cycleLabel || picked?.label || "";
  const wrap = tpEl("div", "tpSwatchWrap");
  wrap.append(grid, caption);
  return wrap;
}

/* ----- Filters: a slider each ----- */

function tpFilterControl(key) {
  return FILTER_MENU_COLOR_CONTROLS.concat(FILTER_MENU_EFFECT_CONTROLS).find(
    (c) => c.key === key,
  );
}

function tpFilterRow(entry) {
  const control = tpFilterControl(entry.key);
  if (!control) return null;
  const row = tpEl("div", "tpRow tpStacked tpFilter");
  const head = tpEl("div", "tpFilterHead");
  const value = tpEl("button", "tpFilterValue");
  value.type = "button";
  value.title = "Back to none";
  head.append(tpLabel(entry.icon, control.label), value);
  const slider = document.createElement("input");
  slider.type = "range";
  slider.className = "tpSlider";
  const neutral = Number(control.neutral);
  const min = neutral > Number(control.limits?.min) ? -100 : 0;
  slider.min = String(min);
  slider.max = "100";
  slider.step = "5";
  const percentNow = () => {
    const v = WS.meta?.options?.[control.key];
    return v == null || v === ""
      ? 0
      : Math.round(filterMenuControlPercent(control, v) / 5) * 5;
  };
  const show = (p) => {
    value.textContent = p === 0 ? "None" : `${p > 0 && min < 0 ? "+" : ""}${p}%`;
    value.classList.toggle("zero", p === 0);
    const zero = ((0 - min) / (100 - min)) * 100;
    const at = ((p - min) / (100 - min)) * 100;
    slider.style.setProperty("--tp-from", `${Math.min(zero, at)}%`);
    slider.style.setProperty("--tp-to", `${Math.max(zero, at)}%`);
  };
  const p = percentNow();
  slider.value = String(p);
  show(p);
  slider.addEventListener("input", () => {
    const next = Number(slider.value);
    setFilterMenuControlPercent(control, next);
    show(next);
  });
  slider.addEventListener("click", (e) => e.stopPropagation());
  value.addEventListener("click", (e) => {
    e.stopPropagation();
    setFilterMenuControlPercent(control, 0);
    slider.value = "0";
    show(0);
  });
  // Double-click the name: back to none, as the value button does.
  head.firstChild.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    e.preventDefault();
    setFilterMenuControlPercent(control, 0);
    slider.value = "0";
    show(0);
  });
  row.append(head, slider);
  return row;
}

/* ----- The confirm popup ----- */

/* One confirm for every mouse menu: a card over the panel that settles in,
   Cancel and the action. The keyboard menus keep their own confirm page; a
   confirm asked while a mouse panel is up comes here instead
   (showConfirmDialog is wrapped below). */
let TP_CONFIRM = null;
const TP_CONFIRM_CLOSES_PANEL = (layer) => !!layer._tpConfirm?.closePanel;
function tpConfirmIsOpen() {
  return !!TP_CONFIRM;
}
// The confirm button says what it does ("Move", "Delete"), as a Mac sheet's
// does, when the question starts with the doing word.
function tpConfirmVerb(message) {
  const m = /^(Move|Delete|Remove|Empty|Send|Turn|Hide|Clear|Discard|Replace|Reset)\b/.exec(
    String(message || ""),
  );
  return m ? m[1] : "OK";
}

function tpConfirm(message, opts = {}) {
  return new Promise((resolve) => {
    if (TP_CONFIRM) TP_CONFIRM.settle(false);
    tpClosePopup();
    const layer = tpEl("div", "tpConfirmLayer");
    const box = tpEl("div", "tpConfirm");
    box.setAttribute("role", "alertdialog");
    if (opts.title) box.appendChild(tpEl("div", "tpConfirmTitle", opts.title));
    box.appendChild(tpEl("div", "tpConfirmMessage", String(message || "")));
    const buttons = tpEl("div", "tpConfirmButtons");
    const cancel = tpEl("button", "tpConfirmBtn", opts.cancelLabel || "Cancel");
    cancel.type = "button";
    const ok = tpEl(
      "button",
      "tpConfirmBtn tpConfirmOk" + (opts.danger ? " danger" : ""),
      opts.okLabel || tpConfirmVerb(message),
    );
    ok.type = "button";
    if (opts.mode === "alert") cancel.hidden = true;
    buttons.append(cancel, ok);
    box.appendChild(buttons);
    layer.appendChild(box);
    const panel = TOP_PANEL.el;
    const r = topPanelIsOpen() ? panel.getBoundingClientRect() : null;
    document.body.appendChild(layer);
    if (r) {
      box.style.left = `${r.left + r.width / 2}px`;
      box.style.top = `${Math.min(r.top + Math.min(r.height, 360) / 2, window.innerHeight - 120)}px`;
    }
    requestAnimationFrame(() => layer.classList.add("in"));
    const settle = (value) => {
      if (!TP_CONFIRM || TP_CONFIRM.layer !== layer) return;
      TP_CONFIRM = null;
      layer.classList.remove("in");
      layer.classList.add("out");
      setTimeout(() => layer.remove(), 160);
      // Cancelled, the panel stays as it was; done, a row that went
      // somewhere takes the panel with it.
      if (value && TP_CONFIRM_CLOSES_PANEL(layer)) closeTopPanel();
      resolve(value);
    };
    TP_CONFIRM = { layer, settle, alert: opts.mode === "alert", closePanel: false };
    layer._tpConfirm = TP_CONFIRM;
    cancel.addEventListener("click", (e) => {
      e.stopPropagation();
      settle(false);
    });
    ok.addEventListener("click", (e) => {
      e.stopPropagation();
      settle(true);
    });
    layer.addEventListener("pointerdown", (e) => {
      if (!box.contains(e.target)) settle(opts.mode === "alert");
    });
  });
}

(function wrapConfirmDialog() {
  const original = window.showConfirmDialog;
  if (typeof original !== "function") return;
  window.showConfirmDialog = function (message, opts = {}) {
    if (topPanelIsOpen() || TP_RUNNING || mouseIsInUse())
      return tpConfirm(message, opts || {});
    return original.call(this, message, opts);
  };
})();

/* ----- The select panel: the item first, then what can be done to it ----- */

const TP_SELECT_TAG_SUBMENU = "Edit tags";

function renderSelectPanel(body) {
  const entries = tpEntries(tpBuildNodes());
  const title = entries.find((e) => e.kind === "title");
  const info = entries.find((e) => e.kind === "info");
  body.appendChild(tpSelectHeader(title?.text || "", info));
  const rest = entries.filter((e) => e !== title && e !== info);
  const tags = rest.find((e) => e.kind === "submenu" && e.name === TP_SELECT_TAG_SUBMENU);
  if (tags) body.appendChild(tpTagsSection(tags));
  const danger = rest.filter((e) => e.kind === "action" && e.destructive);
  const middle = rest.filter((e) => e !== tags && !danger.includes(e));
  tpRenderEntriesInto(body, middle, 0);
  if (info && info.rows.length) {
    body.appendChild(tpEl("div", "tpSectionHead", "Info"));
    body.appendChild(tpInfoCard(info));
  }
  if (danger.length) {
    const card = tpCard("tpDangerCard");
    danger.forEach((e) => card.appendChild(tpActionRow(e)));
    body.appendChild(card);
  }
}

// The picture the card shows, its name, and what it is.
function tpSelectHeader(name, info) {
  const head = tpEl("div", "tpSelectHead");
  const pic = tpEl("div", "tpSelectPic");
  const img = TOP_PANEL.card?.querySelector?.("img");
  const src = img && (img.currentSrc || img.src);
  if (src && !/^data:image\/gif/.test(src)) {
    const copy = document.createElement("img");
    copy.src = src;
    copy.alt = "";
    pic.appendChild(copy);
  } else {
    pic.innerHTML = tpIcon("luImage");
    pic.classList.add("empty");
  }
  const rows = new Map(info?.rows || []);
  const bits = [];
  if (rows.get("Type")) bits.push(rows.get("Type"));
  if (rows.get("Folders") && rows.get("Folders") !== "0") bits.push(`${rows.get("Folders")} folders`);
  if (rows.get("Files")) bits.push(`${rows.get("Files")} files`);
  if (rows.get("Size")) bits.push(rows.get("Size"));
  const text = tpEl("div", "tpSelectText");
  text.append(
    tpEl("div", "tpSelectName", name || "Selection"),
    tpEl("div", "tpSelectSub", bits.join(" · ")),
  );
  if (!TOP_PANEL.card?.querySelector?.("img")) pic.hidden = !src;
  head.append(pic, text);
  return head;
}

// Edit tags as chips: every Tag, filled when the selection is in it; a click
// puts it in or takes it out. New tag opens the naming card on the grid.
function tpTagsSection(entry) {
  const wrap = tpEl("div", "tpTagsWrap");
  const head = tpEl("div", "tpSectionHead");
  head.innerHTML = entry.icon + "<span>Tags</span>";
  wrap.appendChild(head);
  const chips = tpEl("div", "tpTagChips");
  const create = entry.entries.find((e) => e.kind === "submenu" && e.hybrid);
  if (create) {
    const add = tpEl("button", "tpTagChip tpTagNew");
    add.type = "button";
    add.innerHTML = (tpIcon("luPlus") || "+") + "<span>New tag</span>";
    add.addEventListener("click", (e) => {
      e.stopPropagation();
      tpRun(() => create.trigger.click());
    });
    chips.appendChild(add);
  }
  entry.entries
    .filter((e) => e.kind === "toggle")
    .forEach((t) => {
      const chip = tpEl("button", "tpTagChip" + (t.on ? " on" : ""));
      chip.type = "button";
      chip.innerHTML =
        (t.on ? tpIcon("luCheck") || "" : "") + `<span>${escapeHtml(t.name)}</span>`;
      chip.addEventListener("click", (e) => {
        e.stopPropagation();
        tpRun(() => t.el.click());
      });
      chips.appendChild(chip);
    });
  if (chips.childNodes.length > 24) chips.classList.add("tpScroll");
  wrap.appendChild(chips);
  return wrap;
}

/* ----- History: Stats, the calendar, the journal, side by side as tabs ----- */

function renderHistoryPanel(body) {
  const entries = tpEntries(tpBuildNodes("History"));
  const tabs = entries.filter((e) => e.kind === "submenu");
  if (!tabs.find((t) => t.name === TP_HISTORY_TAB)) TP_HISTORY_TAB = tabs[0]?.name || "";
  const seg = tpEl("div", "tpSeg tpHistTabs");
  tabs.forEach((t) => {
    const b = tpEl("button", "tpSegBtn" + (t.name === TP_HISTORY_TAB ? " on" : ""), t.name);
    b.type = "button";
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      TP_HISTORY_TAB = t.name;
      APP_MENU_CALENDAR_DAY_VIEW = "";
      resetAppMenuScoreChartState();
      renderTopPanel();
    });
    seg.appendChild(b);
  });
  body.appendChild(seg);
  const tab = tabs.find((t) => t.name === TP_HISTORY_TAB);
  if (!tab) {
    body.appendChild(tpEl("div", "tpEmpty", "Nothing recorded yet."));
    return;
  }
  if (tab.name === "Calendar") return renderCalendarTab(body, tab);
  const card = tpCard("tpScroll tpLong");
  tab.entries.forEach((e) => {
    if (e.kind === "static") card.appendChild(tpStatic(e.el));
    else if (e.kind === "action") card.appendChild(tpActionRow(e));
  });
  body.appendChild(card);
}

function renderCalendarTab(body, tab) {
  const day = APP_MENU_CALENDAR_DAY_VIEW;
  // The Calendar's own two tabs: the months, and the root's score as a pie.
  if (!day) {
    const seg = tpEl("div", "tpSeg tpCalendarTabs");
    [
      ["Days", false],
      ["Score chart", true],
    ].forEach(([label, chart]) => {
      const on = APP_MENU_CALENDAR_CHART_VIEW === chart;
      const b = tpEl("button", "tpSegBtn" + (on ? " on" : ""), label);
      b.type = "button";
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        APP_MENU_CALENDAR_CHART_VIEW = chart;
        renderTopPanel();
      });
      seg.appendChild(b);
    });
    body.appendChild(seg);
    if (APP_MENU_CALENDAR_CHART_VIEW) return renderScoreChartInto(body);
    const cal = tab.entries.find((e) => e.kind === "calendar");
    if (!cal) return;
    const clone = cal.el.cloneNode(true);
    clone.classList.add("tpScroll");
    clone.querySelectorAll(".appMenuCalendarDaySelected").forEach((c) =>
      c.classList.remove("appMenuCalendarDaySelected"),
    );
    clone.querySelectorAll("[data-score-history-day]").forEach((cell) => {
      cell.classList.add("tpDay");
      cell.addEventListener("click", (e) => {
        e.stopPropagation();
        const key = String(cell.getAttribute("data-score-history-day") || "");
        if (!key) return;
        APP_MENU_CALENDAR_SELECTED_DAY = key;
        APP_MENU_CALENDAR_DAY_VIEW = key;
        renderTopPanel();
      });
    });
    body.appendChild(clone);
    requestAnimationFrame(() => {
      if (!clone.dataset.tpScrolled) clone.scrollTop = clone.scrollHeight;
      clone.dataset.tpScrolled = "1";
    });
    return;
  }
  // A day's page: back to the month, the folders whose scores moved, the
  // journal, and deleting the day.
  const back = tpEl("button", "tpBackLink");
  back.type = "button";
  back.innerHTML = SUBMENU_CHEVRON_SVG + "<span>Calendar</span>";
  back.addEventListener("click", (e) => {
    e.stopPropagation();
    APP_MENU_CALENDAR_DAY_VIEW = "";
    renderTopPanel();
  });
  body.appendChild(back);
  const title = tab.entries.find((e) => e.kind === "title");
  if (title) body.appendChild(tpEl("div", "tpDayTitle", title.text));
  const rows = tab.entries.filter((e) => e.kind === "historyDay");
  if (rows.length) {
    const card = tpCard("tpScroll");
    rows.forEach((r) => card.appendChild(tpHistoryDayRow(r)));
    body.appendChild(card);
  } else {
    tab.entries
      .filter((e) => e.kind === "static")
      .forEach((e) => body.appendChild(tpStatic(e.el)));
  }
  const actions = tpCard();
  tab.entries
    .filter((e) => e.kind === "action")
    .forEach((e) => {
      if (e.stateKey === "history-day-delete") {
        const row = tpEl("button", "tpRow tpActionRow tpDanger");
        row.type = "button";
        row.append(tpLabel(tpIcon("selectTrash"), "Delete this day"));
        row.addEventListener("click", async (ev) => {
          ev.stopPropagation();
          const ok = await tpConfirm(
            `Delete every score change logged on ${title?.text || "this day"}?`,
            { title: "Delete this day?", okLabel: "Delete", danger: true },
          );
          if (!ok) return;
          // The keyboard menu deletes on its second press; that is what the
          // confirm stands for here.
          APP_MENU_HISTORY_DAY_DELETE_CONFIRM = day;
          const again = tpEntries(tpBuildNodes("History"))
            .find((t) => t.kind === "submenu" && t.name === "Calendar")
            ?.entries.find((t) => t.stateKey === "history-day-delete");
          tpRun(() => again?.el.click());
        });
        actions.appendChild(row);
      } else {
        actions.appendChild(tpActionRow({ ...e, icon: tpIcon("menuJournal"), leaves: true }));
      }
    });
  if (actions.childNodes.length) body.appendChild(actions);
}

function tpHistoryDayRow(entry) {
  const row = tpEl("div", "tpRow");
  const name = tpName(entry.el.querySelector(".appMenuHistoryDayName")) || entry.root;
  const delta = tpName(entry.el.querySelector(".appMenuHistoryDayDelta"));
  const del = tpEl("button", "tpMiniBtn", "Delete");
  del.type = "button";
  del.addEventListener("click", async (e) => {
    e.stopPropagation();
    const ok = await tpConfirm(`Delete ${name}'s score changes on this day?`, {
      title: "Delete changes?",
      okLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    deleteAppMenuHistoryDayRoot(APP_MENU_CALENDAR_DAY_VIEW, entry.root);
    renderTopPanel();
  });
  const right = tpEl("span", "tpRowEnd");
  right.append(tpEl("span", "tpDelta", delta), del);
  row.append(tpLabel("", name), right);
  return row;
}

/* ----- Controls: search, click a key to change it ----- */

function renderControlsPanel(body) {
  const entries = tpEntries(tpBuildNodes("Shortcuts")).filter((e) => e.kind === "control");
  body.appendChild(
    tpSearchField(TP_CONTROLS_QUERY, "Find a control", (v) => {
      TP_CONTROLS_QUERY = v;
      renderTopPanel();
    }),
  );
  const q = TP_CONTROLS_QUERY.trim().toLowerCase();
  const card = tpCard("tpScroll tpLong");
  entries.forEach((entry) => {
    const binding = appMenuControlBindingById(entry.id);
    if (!binding) return;
    const label = String(binding.label || binding.id);
    if (q && !label.toLowerCase().includes(q) && !keyLabel(binding.key || "").toLowerCase().includes(q))
      return;
    card.appendChild(tpControlRow(entry, binding));
  });
  if (!card.childNodes.length) card.appendChild(tpEl("div", "tpEmpty", "No control by that name."));
  body.appendChild(card);
  body.appendChild(
    tpEl("div", "tpFootnote", "Click a key, then press the new one. Esc cancels."),
  );
}

function tpControlRow(entry, binding = appMenuControlBindingById(entry.id)) {
  if (!binding) return null;
  const row = tpEl("div", "tpRow tpControl");
  const capturing = TP_CAPTURE_CONTROL === entry.id;
  const keyBtn = tpEl(
    "button",
    "tpKeyChip" + (capturing ? " capturing" : binding.key ? "" : " empty"),
    capturing ? "Press a key…" : binding.key ? keyLabel(binding.key) : "Not set",
  );
  keyBtn.type = "button";
  keyBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    TP_CAPTURE_CONTROL = capturing ? "" : entry.id;
    renderTopPanel();
  });
  const clear = tpEl("button", "tpClearX");
  clear.type = "button";
  clear.title = "Clear";
  clear.setAttribute("aria-label", "Clear");
  clear.innerHTML = tpIcon("luX") || "×";
  clear.hidden = !binding.key || capturing;
  clear.addEventListener("click", (e) => {
    e.stopPropagation();
    assignKeybindForAction(entry.id, "");
    TP_CAPTURE_CONTROL = "";
    renderTopPanel();
  });
  const end = tpEl("span", "tpRowEnd");
  end.append(keyBtn, clear);
  row.append(tpLabel("", binding.label || binding.id), end);
  return row;
}

// The key pressed while a Controls key is waiting becomes its binding.
function tpCaptureKey(e) {
  const id = TP_CAPTURE_CONTROL;
  if (!id) return false;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.key === "Escape") {
    TP_CAPTURE_CONTROL = "";
    renderTopPanel();
    return true;
  }
  const key = keybindValueFromEvent(e);
  if (!key) return true; // a modifier on its own: keep waiting
  TP_CAPTURE_CONTROL = "";
  if (appMenuControlKeyReserved(key, id)) {
    showStatusMessage("That key is reserved.");
  } else {
    const result = assignKeybindForAction(id, key);
    if (result && !result.ok) showStatusMessage(result.message || "Unable to update keybind.");
  }
  renderTopPanel();
  return true;
}

/* ----- Jump to...: search the library, or browse it ----- */

function tpJumpAll() {
  const out = [];
  const models = appMenuJumpChildTargets({ kind: "dir", node: WS.root }).filter(
    (t) => t.kind === "dir",
  );
  models.forEach((m) => {
    out.push({ target: m, sub: "" });
    (m.node.childrenDirs || []).forEach((set) => {
      const t = { kind: "dir", node: set };
      if (!appMenuJumpTargetIsExcluded(t))
        out.push({ target: t, sub: dirDisplayName(m.node) });
    });
  });
  return out;
}

function tpJumpRow(target, sub = "", browsable = false) {
  const row = tpEl("div", "tpRow tpSplitRow");
  const main = tpEl("button", "tpSplitMain");
  main.type = "button";
  main.append(
    tpLabel(appIconHtml(appMenuJumpTargetIconKey(target)), appMenuJumpTargetLabel(target), sub),
  );
  main.addEventListener("click", (e) => {
    e.stopPropagation();
    closeTopPanel();
    jumpToLocationTarget(target);
  });
  row.appendChild(main);
  if (browsable && appMenuJumpChildTargets(target).length) {
    const more = tpEl("button", "tpDisclose");
    more.type = "button";
    more.title = `Look inside ${appMenuJumpTargetLabel(target)}`;
    more.innerHTML = SUBMENU_CHEVRON_SVG;
    more.addEventListener("click", (e) => {
      e.stopPropagation();
      TP_JUMP_STACK = TP_JUMP_STACK.concat(target);
      renderTopPanel();
      TOP_PANEL.el.querySelector(".tpScroll")?.scrollTo(0, 0);
    });
    row.appendChild(more);
  }
  return row;
}

function renderJumpPanel(body) {
  if (!Array.isArray(TP_JUMP_STACK) || TP_JUMP_STACK[0]?.node !== WS.root) {
    TP_JUMP_STACK = [{ kind: "dir", node: WS.root }];
  }
  body.appendChild(
    tpSearchField(TP_JUMP_QUERY, "Find a Model or Set", (v) => {
      TP_JUMP_QUERY = v;
      renderTopPanel();
    }),
  );
  const q = TP_JUMP_QUERY.trim().toLowerCase();
  const card = tpCard("tpScroll tpLong");
  if (q) {
    const hits = tpJumpAll().filter(({ target }) =>
      appMenuJumpTargetLabel(target).toLowerCase().includes(q),
    );
    hits.slice(0, 200).forEach(({ target, sub }) => card.appendChild(tpJumpRow(target, sub)));
    if (!hits.length) card.appendChild(tpEl("div", "tpEmpty", "Nothing by that name."));
    body.appendChild(card);
    return;
  }
  // Where you are in the browse, each step a link back.
  const crumbs = tpEl("div", "tpCrumbs");
  TP_JUMP_STACK.forEach((t, i) => {
    if (i) crumbs.appendChild(tpEl("span", "tpCrumbSep", "›"));
    const c = tpEl(
      "button",
      "tpCrumb" + (i === TP_JUMP_STACK.length - 1 ? " on" : ""),
      i ? appMenuJumpTargetLabel(t) : "Library",
    );
    c.type = "button";
    c.addEventListener("click", (e) => {
      e.stopPropagation();
      TP_JUMP_STACK = TP_JUMP_STACK.slice(0, i + 1);
      renderTopPanel();
    });
    crumbs.appendChild(c);
  });
  body.appendChild(crumbs);
  const here = TP_JUMP_STACK[TP_JUMP_STACK.length - 1];
  const go = tpEl("button", "tpRow tpActionRow tpGo");
  go.type = "button";
  go.append(
    tpLabel(
      tpIcon("luCornerDownRight") || tpIcon("luHouse"),
      TP_JUMP_STACK.length > 1 ? `Go to ${appMenuJumpTargetLabel(here)}` : "Go to the library",
    ),
  );
  go.addEventListener("click", (e) => {
    e.stopPropagation();
    closeTopPanel();
    jumpToLocationTarget(here);
  });
  const goCard = tpCard();
  goCard.appendChild(go);
  body.appendChild(goCard);
  appMenuJumpChildTargets(here).forEach((t) => card.appendChild(tpJumpRow(t, "", true)));
  body.appendChild(card);
}

/* ----- Music ----- */

function renderMusicPanel(panel) {
  const now = tpEl("div", "tpNow");
  now.append(
    tpEl("div", "tpNowTitle", musicNowText() || " "),
  );
  const bar = tpEl("div", "tpBar");
  bar.appendChild(tpEl("div", "tpFill"));
  // A click on the line jumps there in the song.
  bar.addEventListener("click", (e) => {
    e.stopPropagation();
    const audio = MUSIC.audio;
    const d = audio ? Number(audio.duration) : 0;
    if (!audio || !(d > 0) || !Number.isFinite(d)) return;
    const r = bar.getBoundingClientRect();
    audio.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * d;
    renderTopPanelMusicProgress();
  });
  const times = tpEl("div", "tpTimes");
  times.append(tpEl("span", "tpTimeNow"), tpEl("span", "tpTimeEnd"));
  now.append(bar, times);

  const playing = musicIsPlaying();
  const transport = tpEl("div", "tpTransport");
  const iconBtn = (cls, icon, title, run) => {
    const b = tpButton(cls, null, run, title);
    b.innerHTML = APP_ICON_SVGS[icon] || "";
    return b;
  };
  transport.append(
    iconBtn("tpIconBtn tpSmall" + (musicShuffleEnabled() ? " on" : ""), "luShuffle", "Shuffle", () =>
      musicToggleOption("musicShuffle", "Shuffle"),
    ),
    iconBtn("tpIconBtn", "luSkipBack", "Previous song", () => musicPrevious()),
    iconBtn("tpIconBtn tpPlay", playing ? "luPause" : "luPlay", playing ? "Pause" : "Play", () =>
      musicTogglePlay(),
    ),
    iconBtn("tpIconBtn", "luSkipForward", "Next song", () => musicNext()),
    iconBtn("tpIconBtn tpSmall" + (musicRepeatEnabled() ? " on" : ""), "luRepeat1", "Repeat song", () =>
      musicToggleOption("musicRepeat", "Repeat song"),
    ),
  );
  panel.append(now, transport, tpVolumeRow());

  if (MUSIC.tracks.length) {
    panel.append(tpHead("Songs"));
    const list = tpEl("div", "tpSongs");
    MUSIC.tracks.forEach((track) => {
      const current = track.name === MUSIC.current;
      const row = tpButton("tpSong" + (current ? " on" : ""), null, () => musicPlayTrack(track));
      row.append(tpEl("span", "tpSongName", track.title));
      if (current) {
        const mark = tpEl("span", "tpSongMark");
        mark.innerHTML = APP_ICON_SVGS[playing ? "luPlay" : "luPause"] || "";
        row.appendChild(mark);
      }
      list.appendChild(row);
    });
    panel.append(list);
  }
  renderTopPanelMusicProgress();
}

const TP_VOLUME_SPEAKER =
  '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/>';
function tpVolumeIcon(percent) {
  const waves =
    percent <= 0
      ? '<line x1="22" x2="16" y1="9" y2="15"/><line x1="16" x2="22" y1="9" y2="15"/>'
      : percent < 50
        ? '<path d="M16 9a5 5 0 0 1 0 6"/>'
        : '<path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.364 18.364a9 9 0 0 0 0-12.728"/>';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${TP_VOLUME_SPEAKER}${waves}</svg>`;
}

/* The app's one volume (App volume, Option+Up / Option+Down), as a slider.
   Dragging changes it live; the panel is not redrawn under the drag. */
function tpVolumeRow() {
  const row = tpEl("div", "tpVolume");
  const icon = tpEl("span", "tpVolumeIcon");
  const slider = document.createElement("input");
  slider.type = "range";
  slider.className = "tpSlider";
  slider.min = "0";
  slider.max = "100";
  slider.step = "5";
  slider.setAttribute("aria-label", "Volume");
  const label = tpEl("span", "tpVolumeValue");
  const show = (v) => {
    icon.innerHTML = tpVolumeIcon(v);
    label.textContent = `${v}%`;
    slider.style.setProperty("--tp-fill", `${v}%`);
  };
  const now = appVolumePercent();
  slider.value = String(now);
  show(now);
  slider.addEventListener("input", () => {
    const v = normalizeAppVolumeValue(Number(slider.value));
    setOptionValue("appVolume", v);
    applyAppVolumeEverywhere();
    show(v);
  });
  slider.addEventListener("change", () => metaScheduleSave());
  slider.addEventListener("click", (e) => e.stopPropagation());
  row.append(icon, slider, label);
  return row;
}

function renderTopPanelMusicProgress() {
  if (!topPanelIsOpen() || TOP_PANEL.section !== "Music") return;
  const panel = TOP_PANEL.el;
  const audio = MUSIC.audio;
  const d = audio ? Number(audio.duration) : 0;
  const t = audio ? Number(audio.currentTime) : 0;
  const known = d > 0 && Number.isFinite(d) && !!MUSIC.current;
  const fill = panel.querySelector(".tpFill");
  if (fill) fill.style.width = known ? `${Math.min(100, (t / d) * 100)}%` : "0%";
  const a = panel.querySelector(".tpTimeNow");
  const b = panel.querySelector(".tpTimeEnd");
  if (a) a.textContent = known ? musicTimeLabel(t) : "";
  if (b) b.textContent = known ? musicTimeLabel(d) : "";
}

/* ----- Opening and closing, and switching with the input in use ----- */

window.addEventListener(
  "click",
  (e) => {
    if (!e.isTrusted || e.button !== 0) return;
    const btn = e.target?.closest?.("#titleMouseBtns .titleMouseBtn");
    if (!btn) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    toggleTopPanel(btn.dataset.topPanel);
  },
  true,
);

// A press outside the panel closes it (a press outside a pop-up list closes
// just the list).
window.addEventListener(
  "pointerdown",
  (e) => {
    const t = e.target;
    if (TP_CONFIRM) return;
    if (TP_POPUP) {
      if (TP_POPUP.contains(t)) return;
      tpClosePopup();
      if (TOP_PANEL.el?.contains(t)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }
    if (!topPanelIsOpen()) return;
    if (TOP_PANEL.el.contains(t)) return;
    // The top bar's own buttons open, switch and close it themselves.
    if (t?.closest?.("#titleMouseBtns, #titleNavBtns")) return;
    if (TOP_PANEL.kind === "select" && TOP_PANEL.card && TOP_PANEL.card.contains(t)) return;
    closeTopPanel();
  },
  true,
);

// The keyboard menu at the same place: the select menu on the same item, or
// the settings menu stepped into the same section.
function tpOpenKeyboardVersion(kind, section) {
  if (kind === "select") {
    openAppMenuForSelectionKeybindAction();
    return;
  }
  if (!toggleAppMenuFromReservedKey()) return;
  const menu = appActionMenuEl;
  const trigger = numberedMenuOptionsForPanel(menu).find(
    (btn) => tpName(btn) === section,
  );
  if (!trigger) return;
  if (trigger.classList.contains("dropdownMenuSubmenuTrigger")) {
    applyNumberedMenuKeyState(menu, { path: [menuOptionStateKey(trigger)], activeIndex: 0 });
  } else {
    setMenuHighlight(menu, trigger);
  }
}

window.addEventListener(
  "keydown",
  (e) => {
    if (TP_CONFIRM) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape") TP_CONFIRM.settle(TP_CONFIRM.alert);
      else if (e.key === "Enter") TP_CONFIRM.settle(true);
      return;
    }
    if (TP_POPUP && e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      tpClosePopup();
      return;
    }
    if (!topPanelIsOpen()) return;
    if (tpCaptureKey(e)) return;
    if (MOUSE_MODIFIER_KEYS.has(e.key)) return;
    // Typing in the panel's own search field stays there.
    const field = e.target?.closest?.("#lgTopPanel input");
    if (field && e.key !== "Escape" && e.key !== "Tab") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const kind = TOP_PANEL.kind;
    const section = TOP_PANEL.section;
    closeTopPanel();
    if (e.key === "Escape") return;
    tpOpenKeyboardVersion(kind, section);
  },
  true,
);

// Moving the mouse while a keyboard menu is open puts its mouse panel up in
// its place: the same item, or the section the keyboard menu is in.
let TP_LAST_POINTER = null;
window.addEventListener(
  "pointermove",
  (e) => {
    const pos = `${e.clientX},${e.clientY}`;
    const moved = TP_LAST_POINTER !== null && TP_LAST_POINTER !== pos;
    TP_LAST_POINTER = pos;
    if (!moved || mouseIsInUse() || topPanelIsOpen()) return;
    const menu = appActionMenuEl;
    if (!menu?.classList?.contains("open")) return;
    if (APP_MENU_CONFIRM || appMenuFindIsOpen()) return;
    if (appMenuModeIsSelect()) {
      const anchor = APP_MENU_STATE?.anchor;
      const card =
        (anchor && anchor.isConnected && previewCardForEventTarget(anchor)) ||
        findSelectedPreviewCard();
      if (card) openMouseSelectPanel(card);
      return;
    }
    const openTrigger = menu.querySelector(
      ":scope > .dropdownMenuSubmenu.submenuOpen > .dropdownMenuSubmenuTrigger",
    );
    const highlighted = menu.querySelector(":scope > .menuKeyActive");
    const name = tpName(openTrigger || highlighted);
    const sec = tpSection(name);
    openTopPanel(sec && !sec.action ? name : TP_LAST_SECTION);
  },
  true,
);

window.addEventListener("resize", () => {
  tpClosePopup();
  if (!topPanelIsOpen()) return;
  if (TOP_PANEL.kind === "select") tpPlaceBesideCard();
  else tpPlaceSettingsWindow();
});

// The select panel follows its card when the grid scrolls.
document.addEventListener(
  "scroll",
  (e) => {
    if (!topPanelIsOpen() || TOP_PANEL.kind !== "select") return;
    if (TOP_PANEL.el.contains(e.target)) return;
    tpClosePopup();
    if (TOP_PANEL.card?.isConnected) tpPlaceBesideCard();
    else closeTopPanel();
  },
  true,
);

// The panel takes the pointer, so its right-click is its own (none).
document.addEventListener(
  "contextmenu",
  (e) => {
    if (
      (TOP_PANEL.el && TOP_PANEL.el.contains(e.target)) ||
      (TP_POPUP && TP_POPUP.contains(e.target))
    )
      e.preventDefault();
  },
  true,
);
