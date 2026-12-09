/* Top bar panels
   Basics, Look and Music: small panels for the mouse, opened from buttons in the top bar. */

/* These are mouse-first copies of settings the keys already reach (Basics,
   Appearance's Theme / Theme color / Accent color, and Music in the settings
   menu). Every control calls the same function the menu row does, so the two
   can never disagree, and nothing here is reachable only by mouse. One panel
   element serves all three, since only one is open at a time. It is clicked,
   not walked by keys: Escape closes it, and any other key closes it and goes
   on to the gallery. */

const TOP_PANEL = { kind: "", el: null };

const TOP_PANEL_BUTTONS = [
  { kind: "basics", icon: "luListChecks", title: "Basics" },
  { kind: "look", icon: "luPalette", title: "Theme and colors" },
  { kind: "music", icon: "luMusic", title: "Music" },
];

function installTopBarPanelButtons() {
  const top = document.getElementById("titlePaneTop");
  if (!top || document.getElementById("titleMouseBtns")) return;
  const group = document.createElement("div");
  group.id = "titleMouseBtns";
  const gear = document.getElementById("titleSettingsBtn");
  if (gear) group.appendChild(gear);
  TOP_PANEL_BUTTONS.forEach((b) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "titleMouseBtn";
    btn.dataset.topPanel = b.kind;
    btn.title = b.title;
    btn.setAttribute("aria-label", b.title);
    btn.innerHTML = APP_ICON_SVGS[b.icon] || "";
    group.appendChild(btn);
  });
  top.appendChild(group);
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

function openTopPanel(kind) {
  const panel = TOP_PANEL.el;
  const btn = document.querySelector(`#titleMouseBtns [data-top-panel="${kind}"]`);
  if (!panel || !btn) return;
  if (appActionMenuEl?.classList?.contains("open")) {
    allowMenuClose();
    closeAppMenu();
  }
  TOP_PANEL.kind = kind;
  panel.hidden = false;
  panel.dataset.kind = kind;
  document
    .querySelectorAll("#titleMouseBtns .titleMouseBtn")
    .forEach((b) => b.classList.toggle("on", b === btn));
  if (kind === "music" && WS.root && !MUSIC.listed && !MUSIC.loading) {
    musicLoadTracks().then(() => renderTopPanel("music"));
  }
  renderTopPanel();
  const b = btn.getBoundingClientRect();
  const w = panel.offsetWidth;
  panel.style.left = `${Math.max(8, Math.min(b.left, window.innerWidth - w - 8))}px`;
  panel.style.top = `${b.bottom + 6}px`;
}

function closeTopPanel() {
  if (!topPanelIsOpen()) return false;
  TOP_PANEL.el.hidden = true;
  TOP_PANEL.kind = "";
  document
    .querySelectorAll("#titleMouseBtns .titleMouseBtn.on")
    .forEach((b) => b.classList.remove("on"));
  return true;
}

function toggleTopPanel(kind) {
  if (topPanelIsOpen() && TOP_PANEL.kind === kind) closeTopPanel();
  else openTopPanel(kind);
}

// Redraw the open panel (only when it is the kind asked about, if one is
// named). Called after each change here and by the music player.
function renderTopPanel(onlyKind = "") {
  if (!topPanelIsOpen()) return;
  if (onlyKind && onlyKind !== TOP_PANEL.kind) return;
  const panel = TOP_PANEL.el;
  const list = panel.querySelector(".tpSongs");
  const scroll = list ? list.scrollTop : 0;
  panel.textContent = "";
  if (TOP_PANEL.kind === "basics") renderBasicsPanel(panel);
  else if (TOP_PANEL.kind === "look") renderLookPanel(panel);
  else if (TOP_PANEL.kind === "music") renderMusicPanel(panel);
  const newList = panel.querySelector(".tpSongs");
  if (newList) newList.scrollTop = scroll;
}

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

// A row: icon and name on the left, a control on the right.
function tpRow(iconKey, label, control) {
  const row = tpEl("div", "tpRow");
  const name = tpEl("span", "tpName");
  name.innerHTML = appIconHtml(iconKey, "tpIcon") + `<span>${escapeHtml(label)}</span>`;
  row.append(name, control);
  return row;
}

// A Mac switch for an on/off setting; the whole row toggles it.
function tpSwitchRow(iconKey, label, on, onToggle) {
  const sw = tpEl("span", "tpSwitch" + (on ? " on" : ""));
  sw.innerHTML = '<span class="tpKnob"></span>';
  const row = tpRow(iconKey, label, sw);
  row.classList.add("tpClickable");
  row.setAttribute("role", "switch");
  row.setAttribute("aria-checked", on ? "true" : "false");
  row.addEventListener("click", (e) => {
    e.stopPropagation();
    onToggle();
    renderTopPanel();
  });
  return row;
}

// Every value of a setting as a chip; the current one is filled.
function tpChips(choices, current, onPick) {
  const wrap = tpEl("div", "tpChips");
  choices.forEach((c) => {
    wrap.appendChild(
      tpButton(
        "tpChip" + (String(c.value) === String(current) ? " on" : ""),
        c.cycleLabel || c.label,
        () => onPick(c.value),
      ),
    );
  });
  return wrap;
}

function tpChipsRow(iconKey, label, choices, current, onPick) {
  const block = tpEl("div", "tpBlock");
  const name = tpEl("div", "tpName");
  name.innerHTML = appIconHtml(iconKey, "tpIcon") + `<span>${escapeHtml(label)}</span>`;
  block.append(name, tpChips(choices, current, onPick));
  return block;
}

/* ----- Basics ----- */

function renderBasicsPanel(panel) {
  const icon = (name) => APP_MENU_BASICS_ICON_KEYS[name] || "";
  panel.append(
    tpChipsRow(
      icon("Sort"),
      "Sort",
      dirSortModeOptions(scoreInterfaceEnabled()),
      normalizeDirSortMode(WS.meta?.dirSortMode),
      (mode) => setAppMenuFolderSortMode(mode),
    ),
    tpChipsRow(
      icon("Media filter"),
      "Media filter",
      [
        { value: "all", label: "All" },
        { value: "images", label: "Images" },
        { value: "videos", label: "Videos" },
        { value: "text", label: "Text" },
      ],
      normalizeMediaFilterMode(WS.view?.filterMode),
      (value) => setAppMenuMediaFilterMode(value),
    ),
    tpSwitchRow(icon("Quick navigation"), "Quick navigation", quickNavigationEnabled(), () =>
      handleExtrasKeybindAction("toggleQuickNavigation"),
    ),
    tpSwitchRow(icon("Reveal hidden items"), "Reveal hidden items", showHiddenFolderEnabled(), () =>
      handleExtrasKeybindAction("toggleShowHiddenFolder"),
    ),
    tpSwitchRow(icon("Utility containers"), "Utility containers", showUtilityContainersEnabled(), () =>
      handleExtrasKeybindAction("toggleUtilityContainers"),
    ),
    tpSwitchRow(icon("Untagged"), "Untagged", showUntaggedFolderEnabled(), () =>
      handleExtrasKeybindAction("toggleUntaggedContainer"),
    ),
  );
  const running = WS.view.slideshowActive ? WS.view.slideshowSeconds : 0;
  if (slideshowCycleMode()) {
    panel.append(
      tpChipsRow(icon("Slideshow"), "Slideshow", SLIDESHOW_MODE_CYCLE, String(running), (v) =>
        setSlideshowSeconds(v),
      ),
    );
  } else {
    panel.append(
      tpSwitchRow(icon("Slideshow"), "Slideshow", !!WS.view.slideshowActive, () =>
        handleExtrasKeybindAction("slideshow"),
      ),
    );
  }
  panel.append(
    tpChipsRow(
      icon("Slideshow duration"),
      "Slideshow duration",
      SLIDESHOW_DURATION_CYCLE,
      slideshowDurationSetting(),
      (v) => setSlideshowDuration(v),
    ),
  );
}

/* ----- Look: Theme, Theme color, Accent color ----- */
/* The same panel Variations has (variations/look.js), for the gallery. */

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

function tpApplyLook(key, value) {
  if (!setOptionValue(key, value)) {
    showStatusMessage("Can't change the look right now: the library isn't open.");
    return;
  }
  applyOptionsEverywhere(false);
}

function tpSwatchGrid(key, choices, current, kind) {
  const opts = WS.meta?.options || {};
  const theme = normalizeAppThemeValue(opts.appTheme);
  const tintNow = normalizeUiTintValue(opts.uiTint);
  const grid = tpEl("div", "tpGrid");
  choices.forEach((choice) => {
    const colors =
      choice.value === "match"
        ? tpSchemeColors(tintNow, theme)
        : tpSchemeColors(choice.value, theme);
    const sw = tpEl("span", "tpSwatch");
    if (colors) {
      sw.style.background = kind === "accent" ? colors.accent : colors.bg;
      if (kind === "tint") {
        const dot = tpEl("span", "tpDot");
        dot.style.background = colors.accent;
        sw.appendChild(dot);
      }
    }
    const btn = tpButton(
      "tpSwatchChoice" + (choice.value === current ? " on" : ""),
      null,
      () => tpApplyLook(key, choice.value),
      choice.label,
    );
    btn.append(sw, tpEl("span", "tpSwatchName", choice.cycleLabel || choice.label));
    grid.appendChild(btn);
  });
  return grid;
}

function renderLookPanel(panel) {
  const opts = WS.meta?.options || {};
  const theme = normalizeAppThemeValue(opts.appTheme);
  const seg = tpEl("div", "tpSeg");
  APP_THEME_CYCLE.forEach((choice) => {
    seg.appendChild(
      tpButton("tpSegBtn" + (choice.value === theme ? " on" : ""), choice.label, () =>
        tpApplyLook("appTheme", normalizeAppThemeValue(choice.value)),
      ),
    );
  });
  panel.append(
    tpHead("Theme"),
    seg,
    tpHead("Theme color"),
    tpSwatchGrid("uiTint", uiTintPalettes(), normalizeUiTintValue(opts.uiTint), "tint"),
    tpHead("Accent color"),
    tpSwatchGrid(
      "uiHighlight",
      uiHighlightPalettes(),
      normalizeUiHighlightValue(opts.uiHighlight),
      "accent",
    ),
  );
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
  panel.append(
    tpSwitchRow("luFilm", "Video sound", previewVideoMode() !== "muted", () =>
      toggleDefaultVideoAudioMode(),
    ),
  );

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
  if (!topPanelIsOpen() || TOP_PANEL.kind !== "music") return;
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

/* ----- Opening, closing ----- */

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

// Pressing anywhere outside the panel (and its own button) closes it. On
// pointerdown, so it happens whatever the click then does.
window.addEventListener(
  "pointerdown",
  (e) => {
    if (!topPanelIsOpen()) return;
    const t = e.target;
    if (TOP_PANEL.el.contains(t)) return;
    if (t?.closest?.(`#titleMouseBtns [data-top-panel="${TOP_PANEL.kind}"]`)) return;
    closeTopPanel();
  },
  true,
);

window.addEventListener(
  "keydown",
  (e) => {
    if (!topPanelIsOpen()) return;
    if (["Meta", "Shift", "Control", "Alt", "CapsLock"].includes(e.key)) return;
    closeTopPanel();
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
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
