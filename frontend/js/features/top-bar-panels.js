/* Top bar panels
   The mouse versions of the settings menu's sections, and of the select menu. */

/* Every section of the settings menu has an icon in the middle of the top bar
   that opens a panel for the mouse: switches, chips, swatches and sliders in
   place of rows to walk. The panels are not a second copy of the menus: each
   is drawn from the very elements the keyboard menu's own builders make
   (buildAppMenuBasicsSubmenu and the rest, buildAppMenuItems for the select
   menu), read as toggles, cyclers, submenus and actions, and every control
   clicks the builder's own row. So a row added to a menu appears here by
   itself, and both always do the same thing (Jo, 2026-12-09: total parity).
   Only a few kinds are drawn their own way: Jump to... (a folder browser),
   Music (a player), Controls, the filter sliders, the calendar and a day's
   page. One panel element serves everything, since one is open at a time.

   The select menu switches between its two forms with the input in use: a
   right-click or a card's ⋯ opens this panel beside the card, a key pressed
   while it is open swaps it for the keyboard menu, and moving the mouse while
   the keyboard select menu is open swaps that for this panel. */

const TOP_PANEL = {
  el: null,
  kind: "", // "settings" | "select"
  section: "", // the settings section's name
  path: [], // the submenus stepped into, by name
  card: null, // the select panel's card
  confirmKey: "", // a destructive row waiting for its second click
};
let TP_RUNNING = false;
let TP_CLOSE_REQUESTED = false;
let TP_CAPTURE_CONTROL = "";
let TP_JUMP_STACK = null;

const TP_SECTIONS = [
  { label: "Jump to...", special: "jump" },
  { label: "Basics", build: () => buildAppMenuBasicsSubmenu() },
  { label: "Filters", build: () => buildAppMenuAppearanceSubmenu() },
  { label: "Appearance", build: () => buildAppMenuAppearanceSettingsSubmenu() },
  { label: "Thumbnails", build: () => buildAppMenuThumbnailsSubmenu() },
  { label: "Music", special: "music" },
  { label: "History", build: () => buildAppMenuHistorySubmenu() },
  { label: "Controls", build: () => buildAppMenuControlsSubmenu() },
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

/* ----- The top bar: left (gear, path, counts), the section icons in the
   middle, the search on the right ----- */

function installTopBarPanelButtons() {
  const top = document.getElementById("titlePaneTop");
  if (!top || document.getElementById("titleMouseBtns")) return;
  const left = document.createElement("div");
  left.id = "titleLeft";
  const right = document.createElement("div");
  right.id = "titleRight";
  const group = document.createElement("div");
  group.id = "titleMouseBtns";
  ["titleSettingsBtn", "titleMain", "titleBtns"].forEach((id) => {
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

function tpResetMenuState() {
  TOP_PANEL.path = [];
  TOP_PANEL.confirmKey = "";
  TP_CAPTURE_CONTROL = "";
  TP_JUMP_STACK = null;
  APP_MENU_CALENDAR_DAY_VIEW = "";
  APP_MENU_HISTORY_DAY_DELETE_CONFIRM = "";
  resetAddToTagCreateDraft();
}

function openTopPanel(label) {
  const sec = tpSection(label);
  const panel = TOP_PANEL.el;
  if (!sec || !panel || !WS.root) return;
  if (sec.action) {
    closeTopPanel();
    sec.action();
    return;
  }
  const btn = document.querySelector(
    `#titleMouseBtns [data-top-panel="${CSS.escape(label)}"]`,
  );
  tpCloseKeyboardMenu();
  tpResetMenuState();
  TOP_PANEL.kind = "settings";
  TOP_PANEL.section = label;
  TOP_PANEL.card = null;
  panel.hidden = false;
  panel.dataset.kind = "settings";
  document
    .querySelectorAll("#titleMouseBtns .titleMouseBtn")
    .forEach((b) => b.classList.toggle("on", b === btn));
  if (label === "Music" && WS.root && !MUSIC.listed && !MUSIC.loading) {
    musicLoadTracks().then(() => renderTopPanel());
  }
  renderTopPanel();
  if (btn) {
    const b = btn.getBoundingClientRect();
    const w = panel.offsetWidth;
    const left = b.left + b.width / 2 - w / 2;
    panel.style.left = `${Math.max(8, Math.min(left, window.innerWidth - w - 8))}px`;
    panel.style.top = `${b.bottom + 6}px`;
  }
}

function closeTopPanel() {
  if (!topPanelIsOpen()) return false;
  TOP_PANEL.el.hidden = true;
  TOP_PANEL.kind = "";
  TOP_PANEL.section = "";
  TOP_PANEL.card = null;
  TP_CAPTURE_CONTROL = "";
  document
    .querySelectorAll("#titleMouseBtns .titleMouseBtn.on")
    .forEach((b) => b.classList.remove("on"));
  return true;
}

function toggleTopPanel(label) {
  if (topPanelIsOpen() && TOP_PANEL.kind === "settings" && TOP_PANEL.section === label)
    closeTopPanel();
  else openTopPanel(label);
}

/* ----- The select menu as a panel ----- */

function openMouseSelectPanel(card) {
  const panel = TOP_PANEL.el;
  if (!panel || !card || !WS.root) return false;
  tpCloseKeyboardMenu();
  tpResetMenuState();
  TOP_PANEL.kind = "select";
  TOP_PANEL.section = "";
  TOP_PANEL.card = card;
  panel.hidden = false;
  panel.dataset.kind = "select";
  document
    .querySelectorAll("#titleMouseBtns .titleMouseBtn.on")
    .forEach((b) => b.classList.remove("on"));
  renderTopPanel();
  tpPlaceBesideCard();
  return true;
}

function tpPlaceBesideCard() {
  const panel = TOP_PANEL.el;
  const card = TOP_PANEL.card;
  if (!panel || !card || !card.isConnected) return;
  const r = card.getBoundingClientRect();
  const w = panel.offsetWidth;
  const h = panel.offsetHeight;
  let left = r.right + 8;
  if (left + w > window.innerWidth - 8) left = r.left - w - 8;
  if (left < 8) left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
  const top = Math.max(56, Math.min(r.top, window.innerHeight - h - 8));
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
}

function tpSelectMenuOpenOn(card) {
  return topPanelIsOpen() && TOP_PANEL.kind === "select" && TOP_PANEL.card === card;
}

/* ----- Reading what the keyboard menu's builders made ----- */

function tpBuildItems() {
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
    const sec = tpSection(TOP_PANEL.section);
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
      ".appIcon, .menuRowValue, .menuRowKey, .dropdownMenuSubmenuCaret, .menuRowChevronSlot, .lgFilterStep",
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

function tpEntry(node) {
  if (!node || node.nodeType !== 1) return null;
  if (node.classList.contains("dropdownMenuSubmenu")) {
    const trigger = node.querySelector(":scope > .dropdownMenuSubmenuTrigger");
    const panel = node.querySelector(":scope > .dropdownMenuSubmenuPanel");
    const children = Array.from(panel?.children || []);
    const stateKey = String(trigger?.dataset?.menuStateKey || "");
    if (node.classList.contains("menuCycleSubmenu")) {
      const raw = tpName(trigger);
      const name = stateKey.startsWith("cycle:")
        ? stateKey.slice(6)
        : raw.split(": ")[0];
      return {
        kind: "cycle",
        name,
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
      children,
    };
  }
  if (node.tagName === "BUTTON") {
    if (node.dataset.appMenuFilterControl)
      return { kind: "filter", key: node.dataset.appMenuFilterControl, icon: tpIconOf(node), name: tpName(node.querySelector(".appMenuFilterLabel")) };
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
        closes: true,
      };
    const on = tpToggleState(node);
    return {
      kind: on == null ? "action" : "toggle",
      name: tpName(node),
      icon: tpIconOf(node),
      on,
      el: node,
      destructive:
        node.classList.contains("destructiveAction") ||
        /^(move-to-trash|delete)$/.test(String(node.dataset.action || "")),
    };
  }
  if (node.classList.contains("appMenuCalendar")) return { kind: "calendar", el: node };
  if (node.classList.contains("dropdownMenuTitle"))
    return { kind: "title", text: tpName(node) };
  // Words written for the keys ("Step right onto Delete...") are left out.
  if (/step right|press /i.test(String(node.textContent || ""))) return null;
  return { kind: "static", el: node };
}

function tpEntries(nodes) {
  return nodes.map(tpEntry).filter(Boolean);
}

// The entries of the level the panel is on, following TOP_PANEL.path; a name
// that is no longer there ends the path where it is.
function tpCurrentLevel() {
  let entries = tpEntries(tpBuildItems());
  const walked = [];
  for (const name of TOP_PANEL.path) {
    const sub = entries.find((e) => e.kind === "submenu" && e.name === name);
    if (!sub) break;
    walked.push(name);
    entries = tpEntries(sub.children);
  }
  TOP_PANEL.path = walked;
  return entries;
}

/* ----- Running a row ----- */

// Clicks the builder's own row. If the row closed the keyboard menu (it goes
// somewhere, or opens a field), the panel closes too.
function tpRun(fn) {
  TP_RUNNING = true;
  TP_CLOSE_REQUESTED = false;
  try {
    fn();
  } finally {
    TP_RUNNING = false;
  }
  if (TP_CLOSE_REQUESTED) {
    closeTopPanel();
    return;
  }
  renderTopPanel();
  // Some changes land a moment later (a refresh, a save).
  setTimeout(() => {
    if (topPanelIsOpen() && !TP_CAPTURE_CONTROL) renderTopPanel();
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
    onClick();
    renderTopPanel();
  });
  return btn;
}

function tpHead(text) {
  return tpEl("div", "tpHead", text);
}

function tpLabel(icon, name) {
  const label = tpEl("span", "tpName");
  label.innerHTML = (icon || "") + `<span>${escapeHtml(name)}</span>`;
  label.querySelector(".appIcon")?.classList.add("tpIcon");
  return label;
}

/* ----- Drawing a level ----- */

function renderTopPanel(onlySection = "") {
  if (!topPanelIsOpen()) return;
  if (onlySection && onlySection !== TOP_PANEL.section) return;
  const panel = TOP_PANEL.el;
  const scrollers = Array.from(panel.querySelectorAll(".tpScroll")).map((n) => n.scrollTop);
  const panelScroll = panel.scrollTop;
  panel.textContent = "";
  const section = tpSection(TOP_PANEL.section);
  if (TOP_PANEL.kind === "settings" && section?.special === "music") {
    panel.append(tpTopHeader(section.label));
    renderMusicPanel(panel);
  } else if (TOP_PANEL.kind === "settings" && section?.special === "jump") {
    renderJumpPanel(panel);
  } else {
    renderMenuLevel(panel);
  }
  panel.scrollTop = panelScroll;
  panel.querySelectorAll(".tpScroll").forEach((n, i) => {
    if (scrollers[i] != null) n.scrollTop = scrollers[i];
  });
}

function tpTopHeader(label) {
  const head = tpEl("div", "tpTitle");
  head.innerHTML =
    (APP_ICON_SVGS[APP_MENU_SECTION_ICON_KEYS[label]] || "") +
    `<span>${escapeHtml(label.replace(/\.\.\.$/, ""))}</span>`;
  return head;
}

function tpBackHeader(name, onBack) {
  const head = tpEl("button", "tpTitle tpBack");
  head.type = "button";
  head.innerHTML = SUBMENU_CHEVRON_SVG + `<span>${escapeHtml(name)}</span>`;
  head.addEventListener("click", (e) => {
    e.stopPropagation();
    onBack();
    renderTopPanel();
  });
  return head;
}

function renderMenuLevel(panel) {
  const entries = tpCurrentLevel();
  const depth = TOP_PANEL.path.length;
  if (depth) {
    const name = TOP_PANEL.path[depth - 1];
    panel.append(
      tpBackHeader(name, () => {
        // A day's page steps back to the month first.
        if (name === "Calendar" && APP_MENU_CALENDAR_DAY_VIEW) {
          APP_MENU_CALENDAR_DAY_VIEW = "";
          APP_MENU_HISTORY_DAY_DELETE_CONFIRM = "";
          return;
        }
        TOP_PANEL.path = TOP_PANEL.path.slice(0, -1);
      }),
    );
  } else if (TOP_PANEL.kind === "settings") {
    panel.append(tpTopHeader(TOP_PANEL.section));
  }
  const body = tpEl("div", "tpBody");
  // Long lists (Controls, Stats, every Tag) scroll inside the panel.
  if (entries.length > 14) body.classList.add("tpScroll");
  entries.forEach((entry) => {
    const el = tpRenderEntry(entry);
    if (el) body.appendChild(el);
  });
  if (!body.childNodes.length)
    body.appendChild(tpEl("div", "tpEmpty", "Nothing here."));
  panel.append(body);
}

function tpRenderEntry(entry) {
  switch (entry.kind) {
    case "title":
      return tpEl("div", "tpItemTitle", entry.text);
    case "static":
      return tpStatic(entry.el);
    case "toggle":
      return tpSwitchRow(entry);
    case "action":
      return tpActionRow(entry);
    case "cycle":
      return tpCycleBlock(entry);
    case "submenu":
      return tpSubmenuRow(entry);
    case "filter":
      return tpFilterRow(entry);
    case "control":
      return tpControlRow(entry);
    case "historyDay":
      return tpHistoryDayRow(entry);
    case "calendar":
      return tpCalendar(entry);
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

// A Mac switch for an on/off row; the whole row toggles it.
function tpSwitchRow(entry) {
  const row = tpEl("button", "tpRow tpClickable");
  row.type = "button";
  row.setAttribute("role", "switch");
  row.setAttribute("aria-checked", entry.on ? "true" : "false");
  const sw = tpEl("span", "tpSwitch" + (entry.on ? " on" : ""));
  sw.innerHTML = '<span class="tpKnob"></span>';
  row.append(tpLabel(entry.icon, entry.name), sw);
  row.addEventListener("click", (e) => {
    e.stopPropagation();
    tpRun(() => entry.el.click());
  });
  return row;
}

// A plain row. A destructive one (Move to Trash, Delete) asks for a second
// click, the way the keyboard menu's confirm page does.
function tpActionRow(entry) {
  const key = `action:${entry.name}`;
  const confirming = entry.destructive && TOP_PANEL.confirmKey === key;
  const row = tpEl("button", "tpRow tpClickable tpAction" + (confirming ? " tpConfirming" : ""));
  row.type = "button";
  const label = tpLabel(entry.icon, confirming ? `Click again to ${entry.name.toLowerCase()}` : entry.name);
  if (entry.sub) {
    label.classList.add("tpTwoLine");
    label.appendChild(tpEl("span", "tpSub", entry.sub));
  }
  row.append(label);
  row.addEventListener("click", (e) => {
    e.stopPropagation();
    if (entry.destructive && !confirming) {
      TOP_PANEL.confirmKey = key;
      renderTopPanel();
      return;
    }
    TOP_PANEL.confirmKey = "";
    if (entry.closes) {
      closeTopPanel();
      entry.el.click();
      return;
    }
    tpRun(() => entry.el.click());
  });
  return row;
}

function tpSubmenuRow(entry) {
  const row = tpEl("div", "tpRow tpSubRow");
  const open = () => {
    TOP_PANEL.path = TOP_PANEL.path.concat(entry.name);
    TOP_PANEL.confirmKey = "";
    renderTopPanel();
    TOP_PANEL.el.scrollTop = 0;
  };
  const main = tpEl("button", "tpSubMain tpClickable");
  main.type = "button";
  main.append(tpLabel(entry.icon, entry.name));
  const chev = tpEl("button", "tpChevron tpClickable");
  chev.type = "button";
  chev.innerHTML = SUBMENU_CHEVRON_SVG;
  chev.title = `Open ${entry.name}`;
  if (entry.hybrid) {
    // A hybrid row does something when pressed and lists more when opened.
    main.addEventListener("click", (e) => {
      e.stopPropagation();
      tpRun(() => entry.trigger.click());
    });
  } else {
    main.addEventListener("click", (e) => {
      e.stopPropagation();
      open();
    });
  }
  chev.addEventListener("click", (e) => {
    e.stopPropagation();
    open();
  });
  row.append(main, chev);
  return row;
}

/* ----- Cyclers: chips, a segmented switch, or colour swatches ----- */

const TP_SCHEME_SWATCH_CYCLERS = { "Theme color": "tint", "Accent color": "accent" };

function tpCycleBlock(entry) {
  const block = tpEl("div", "tpBlock");
  block.appendChild(tpLabel(entry.icon, entry.name));
  const swatchKind = TP_SCHEME_SWATCH_CYCLERS[entry.name];
  if (swatchKind) {
    block.appendChild(tpSwatchGrid(entry, swatchKind));
    return block;
  }
  const short = entry.choices.length <= 3 && entry.choices.every((c) => c.label.length <= 10);
  const wrap = tpEl("div", short ? "tpSeg" : "tpChips tpScrollChips");
  entry.choices.forEach((c) => {
    const btn = tpEl("button", (short ? "tpSegBtn" : "tpChip") + (c.on ? " on" : ""), c.label);
    btn.type = "button";
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      tpRun(() => c.el.click());
    });
    wrap.appendChild(btn);
  });
  block.appendChild(wrap);
  return block;
}

function tpSchemeColors(value, theme) {
  const hsl = (c) => `hsl(${c[0]}, ${c[1]}%, ${c[2]}%)`;
  if (value === "default") {
    return theme === "light"
      ? { bg: "hsl(220, 12%, 95%)", accent: "hsl(211, 100%, 50%)" }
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
  return { bg: hsl(side.bg), accent: hsl(side.accent) };
}

// The colour cyclers as swatches; each still clicks its own menu row.
function tpSwatchGrid(entry, kind) {
  const opts = WS.meta?.options || {};
  const theme = normalizeAppThemeValue(opts.appTheme);
  const tintNow = normalizeUiTintValue(opts.uiTint);
  const palettes = kind === "tint" ? uiTintPalettes() : uiHighlightPalettes();
  const grid = tpEl("div", "tpGrid");
  entry.choices.forEach((choice) => {
    const pal = palettes.find((p) => p.label === choice.label) || null;
    const value = pal ? pal.value : "";
    const colors =
      value === "match" ? tpSchemeColors(tintNow, theme) : tpSchemeColors(value, theme);
    const sw = tpEl("span", "tpSwatch");
    if (colors) {
      sw.style.background = kind === "accent" ? colors.accent : colors.bg;
      if (kind === "tint") {
        const dot = tpEl("span", "tpDot");
        dot.style.background = colors.accent;
        sw.appendChild(dot);
      }
    }
    const btn = tpEl("button", "tpSwatchChoice" + (choice.on ? " on" : ""));
    btn.type = "button";
    btn.title = choice.label;
    btn.append(sw, tpEl("span", "tpSwatchName", pal?.cycleLabel || choice.label));
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      tpRun(() => choice.el.click());
    });
    grid.appendChild(btn);
  });
  return grid;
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
  const row = tpEl("div", "tpBlock tpFilter");
  const head = tpEl("div", "tpFilterHead");
  const value = tpEl("span", "tpFilterValue");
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
    value.textContent = `${p > 0 ? "+" : ""}${p}%`;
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
  // A double-click puts it back to none.
  slider.addEventListener("dblclick", () => {
    setFilterMenuControlPercent(control, 0);
    slider.value = "0";
    show(0);
  });
  row.append(head, slider);
  return row;
}

/* ----- Controls: click a key to change it ----- */

function tpControlRow(entry) {
  const binding = appMenuControlBindingById(entry.id);
  if (!binding) return null;
  const row = tpEl("div", "tpRow tpControl");
  const name = tpEl("span", "tpControlName", binding.label || binding.id);
  const capturing = TP_CAPTURE_CONTROL === entry.id;
  const keyText = capturing
    ? "Press a key…"
    : binding.key
      ? keyLabel(binding.key)
      : "Set key";
  const keyBtn = tpEl(
    "button",
    "tpKeyChip" + (capturing ? " capturing" : binding.key ? "" : " empty"),
    keyText,
  );
  keyBtn.type = "button";
  keyBtn.title = "Click, then press the new key";
  keyBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    TP_CAPTURE_CONTROL = capturing ? "" : entry.id;
    renderTopPanel();
  });
  row.append(name, keyBtn);
  const clear = tpEl("button", "tpClear", "Clear");
  clear.type = "button";
  clear.disabled = !binding.key;
  clear.addEventListener("click", (e) => {
    e.stopPropagation();
    assignKeybindForAction(entry.id, "");
    TP_CAPTURE_CONTROL = "";
    renderTopPanel();
  });
  row.append(clear);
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
  if (!key) return true; // a bare modifier: keep waiting
  TP_CAPTURE_CONTROL = "";
  if (appMenuControlKeyReserved(key, id)) {
    showStatusMessage("That key is reserved.");
  } else {
    const result = assignKeybindForAction(id, key);
    if (!result.ok) showStatusMessage(result.message || "Unable to update keybind.");
  }
  renderTopPanel();
  return true;
}

/* ----- History: the calendar and a day's page ----- */

function tpCalendar(entry) {
  const wrap = tpEl("div", "tpCalendar");
  const cal = entry.el.cloneNode(true);
  cal.classList.add("tpScroll");
  cal.querySelectorAll("[data-score-history-day]").forEach((cell) => {
    cell.classList.add("tpClickable");
    cell.addEventListener("click", (e) => {
      e.stopPropagation();
      const key = String(cell.getAttribute("data-score-history-day") || "");
      if (!key) return;
      APP_MENU_CALENDAR_SELECTED_DAY = key;
      APP_MENU_CALENDAR_DAY_VIEW = key;
      renderTopPanel();
    });
  });
  wrap.appendChild(cal);
  // Open on the latest month, as the keyboard calendar does.
  requestAnimationFrame(() => {
    cal.scrollTop = cal.scrollHeight;
  });
  return wrap;
}

function tpHistoryDayRow(entry) {
  const row = tpEl("div", "tpRow tpHistoryDay");
  const name = tpName(entry.el.querySelector(".appMenuHistoryDayName"));
  const delta = entry.el.querySelector(".appMenuHistoryDayDelta");
  const key = `day-root:${entry.root}`;
  const confirming = TOP_PANEL.confirmKey === key;
  const del = tpEl("button", "tpClear" + (confirming ? " tpConfirming" : ""), confirming ? "Confirm" : "Delete");
  del.type = "button";
  del.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!confirming) {
      TOP_PANEL.confirmKey = key;
      renderTopPanel();
      return;
    }
    TOP_PANEL.confirmKey = "";
    deleteAppMenuHistoryDayRoot(APP_MENU_CALENDAR_DAY_VIEW, entry.root);
    renderTopPanel();
  });
  row.append(
    tpEl("span", "tpControlName", name),
    tpEl("span", "tpDelta " + (delta?.parentElement?.className.match(/appMenuStatsRow-(\w+)/)?.[1] || ""), delta?.textContent || ""),
    del,
  );
  return row;
}

/* ----- Jump to...: browse the library, click to go ----- */

function renderJumpPanel(panel) {
  if (!Array.isArray(TP_JUMP_STACK) || TP_JUMP_STACK[0]?.node !== WS.root) {
    TP_JUMP_STACK = [{ kind: "dir", node: WS.root }];
  }
  const here = TP_JUMP_STACK[TP_JUMP_STACK.length - 1];
  if (TP_JUMP_STACK.length > 1) {
    panel.append(
      tpBackHeader(appMenuJumpTargetLabel(here), () => {
        TP_JUMP_STACK = TP_JUMP_STACK.slice(0, -1);
      }),
    );
  } else {
    panel.append(tpTopHeader("Jump to..."));
  }
  const go = tpEl("button", "tpRow tpClickable tpGo");
  go.type = "button";
  go.append(
    tpLabel(
      appIconHtml(here.node === WS.root ? "luHouse" : appMenuJumpTargetIconKey(here)),
      here.node === WS.root ? "Go to the library" : `Go to ${appMenuJumpTargetLabel(here)}`,
    ),
  );
  go.addEventListener("click", (e) => {
    e.stopPropagation();
    closeTopPanel();
    jumpToLocationTarget(here);
  });
  panel.append(go);
  const body = tpEl("div", "tpBody tpScroll");
  appMenuJumpChildTargets(here).forEach((target) => {
    const row = tpEl("div", "tpRow tpSubRow");
    const main = tpEl("button", "tpSubMain tpClickable");
    main.type = "button";
    main.title = `Go to ${appMenuJumpTargetLabel(target)}`;
    main.append(tpLabel(appIconHtml(appMenuJumpTargetIconKey(target)), appMenuJumpTargetLabel(target)));
    main.addEventListener("click", (e) => {
      e.stopPropagation();
      closeTopPanel();
      jumpToLocationTarget(target);
    });
    row.append(main);
    if (appMenuJumpChildTargets(target).length) {
      const chev = tpEl("button", "tpChevron tpClickable");
      chev.type = "button";
      chev.innerHTML = SUBMENU_CHEVRON_SVG;
      chev.title = `Look inside ${appMenuJumpTargetLabel(target)}`;
      chev.addEventListener("click", (e) => {
        e.stopPropagation();
        TP_JUMP_STACK = TP_JUMP_STACK.concat(target);
        renderTopPanel();
        TOP_PANEL.el.querySelector(".tpScroll")?.scrollTo(0, 0);
      });
      row.append(chev);
    }
    body.appendChild(row);
  });
  panel.append(body);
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

/* ----- Opening, closing, switching with the input ----- */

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

// Pressing anywhere outside the panel (and its own button) closes it.
window.addEventListener(
  "pointerdown",
  (e) => {
    if (!topPanelIsOpen()) return;
    const t = e.target;
    if (TOP_PANEL.el.contains(t)) return;
    if (
      TOP_PANEL.kind === "settings" &&
      t?.closest?.(`#titleMouseBtns [data-top-panel="${CSS.escape(TOP_PANEL.section)}"]`)
    )
      return;
    if (TOP_PANEL.kind === "select" && TOP_PANEL.card && TOP_PANEL.card.contains(t)) return;
    closeTopPanel();
  },
  true,
);

/* A key: a waiting Controls key takes it; Escape closes; any other key closes
   the panel -- and, for the select menu, hands over to the keyboard version
   of it, on the same item, swallowing that first key. */
window.addEventListener(
  "keydown",
  (e) => {
    if (!topPanelIsOpen()) return;
    if (tpCaptureKey(e)) return;
    if (["Meta", "Shift", "Control", "Alt", "CapsLock"].includes(e.key)) return;
    const wasSelect = TOP_PANEL.kind === "select";
    closeTopPanel();
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (wasSelect) {
      e.preventDefault();
      e.stopImmediatePropagation();
      openAppMenuForSelectionKeybindAction();
    }
  },
  true,
);

// The mouse moving while the keyboard select menu is open hands over to the
// mouse version, on the same item.
let TP_LAST_POINTER = null;
window.addEventListener(
  "pointermove",
  (e) => {
    const pos = `${e.screenX},${e.screenY}`;
    const moved = TP_LAST_POINTER !== null && TP_LAST_POINTER !== pos;
    TP_LAST_POINTER = pos;
    if (!moved || topPanelIsOpen()) return;
    if (!appActionMenuEl?.classList?.contains("open") || !appMenuModeIsSelect()) return;
    if (APP_MENU_CONFIRM) return;
    const card = findSelectedPreviewCard();
    if (!card) return;
    openMouseSelectPanel(card);
  },
  true,
);

window.addEventListener("resize", () => closeTopPanel());

// The panel takes the pointer, so its right-click is its own (none).
document.addEventListener(
  "contextmenu",
  (e) => {
    if (TOP_PANEL.el && TOP_PANEL.el.contains(e.target)) e.preventDefault();
  },
  true,
);
