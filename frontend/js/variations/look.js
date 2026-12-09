/* Variations: the Look menu
   A small mouse menu in the top bar for the app-wide Theme, Theme color and Accent color. */

// -- imports (generated) --
import { $, ROOT, el } from "./dom.js";
// -- end imports --

/* Variations is its own sub-app and is worked with the mouse, so this menu is
   clicked, not walked by keys. It changes the gallery's own settings (the
   same `appTheme`, `uiTint` and `uiHighlight` the Tab menu's Appearance rows
   change), through the gallery's own functions, read by name at call time.
   Variations is drawn against the gallery's tokens, so the change shows here
   at once. */

const hsl = (c) => `hsl(${c[0]}, ${c[1]}%, ${c[2]}%)`;

function currentOptions() {
  return (typeof WS !== "undefined" && WS.meta && WS.meta.options) || {};
}

function currentTheme() {
  return normalizeAppThemeValue(currentOptions().appTheme);
}

/* A swatch for each choice: the scheme's page with its accent as a dot, in
   the theme in force. Default is the stylesheet's graphite and system blue;
   High contrast is black and white. */
function schemeColors(value, theme) {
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

function labelFor(choice) {
  return choice.cycleLabel || choice.label;
}

function apply(key, value) {
  if (typeof setOptionValue !== "function" || !setOptionValue(key, value)) {
    if (typeof showStatusMessage === "function")
      showStatusMessage("Can't change the look right now: the library isn't open.", "", { force: true });
    return;
  }
  applyOptionsEverywhere(false);
  /* No message: the menu itself shows what is picked, and the gallery's
     bubble would sit over the menu's own button. */
  renderLookMenu();
}

function themeRow() {
  const theme = currentTheme();
  const seg = el("div", { class: "lookseg" });
  for (const choice of APP_THEME_CYCLE) {
    const btn = el("button", {
      class: "looksegbtn" + (choice.value === theme ? " on" : ""),
      type: "button",
      text: choice.label,
    });
    btn.addEventListener("click", () =>
      apply("appTheme", normalizeAppThemeValue(choice.value)));
    seg.appendChild(btn);
  }
  return seg;
}

function swatchGrid(key, choices, current, kind) {
  const theme = currentTheme();
  const grid = el("div", { class: "lookgrid" });
  const tintNow = normalizeUiTintValue(currentOptions().uiTint);
  for (const choice of choices) {
    const colors =
      choice.value === "match" ? schemeColors(tintNow, theme) : schemeColors(choice.value, theme);
    const sw = el("span", { class: "lookswatch" });
    if (colors) {
      sw.style.background = kind === "accent" ? colors.accent : colors.bg;
      if (kind === "tint") {
        const dot = el("span", { class: "lookdot" });
        dot.style.background = colors.accent;
        sw.appendChild(dot);
      }
    }
    const btn = el("button", {
      class: "lookchoice" + (choice.value === current ? " on" : ""),
      type: "button",
      title: choice.label,
    }, [sw, el("span", { class: "lookname", text: labelFor(choice) })]);
    btn.addEventListener("click", () => apply(key, choice.value));
    grid.appendChild(btn);
  }
  return grid;
}

export function renderLookMenu() {
  const menu = $("#vxLookMenu");
  if (!menu || menu.hidden) return;
  const opts = currentOptions();
  menu.textContent = "";
  menu.append(
    el("div", { class: "lookhead", text: "Theme" }),
    themeRow(),
    el("div", { class: "lookhead", text: "Theme color" }),
    swatchGrid("uiTint", uiTintPalettes(), normalizeUiTintValue(opts.uiTint), "tint"),
    el("div", { class: "lookhead", text: "Accent color" }),
    swatchGrid("uiHighlight", uiHighlightPalettes(), normalizeUiHighlightValue(opts.uiHighlight), "accent"),
  );
}

export const lookMenuOpen = () => {
  const menu = $("#vxLookMenu");
  return !!menu && !menu.hidden;
};

export function openLookMenu() {
  const menu = $("#vxLookMenu");
  const btn = $("[data-cmd='look']");
  if (!menu || !btn) return;
  menu.hidden = false;
  btn.classList.add("on");
  renderLookMenu();
  /* Under its button, kept inside the window. */
  const rootBox = ROOT.getBoundingClientRect();
  const b = btn.getBoundingClientRect();
  const w = menu.offsetWidth;
  const left = Math.max(12, Math.min(b.left - rootBox.left, rootBox.width - w - 12));
  menu.style.left = left + "px";
  menu.style.top = (b.bottom - rootBox.top + 6) + "px";
}

export function closeLookMenu() {
  const menu = $("#vxLookMenu");
  if (!menu || menu.hidden) return false;
  menu.hidden = true;
  const btn = $("[data-cmd='look']");
  if (btn) btn.classList.remove("on");
  return true;
}

export function toggleLookMenu() {
  if (lookMenuOpen()) closeLookMenu(); else openLookMenu();
}

/* A click anywhere outside the menu (and outside its button) closes it. */
ROOT.addEventListener("mousedown", (e) => {
  if (!lookMenuOpen()) return;
  if (e.target.closest("#vxLookMenu") || e.target.closest("[data-cmd='look']")) return;
  closeLookMenu();
});
