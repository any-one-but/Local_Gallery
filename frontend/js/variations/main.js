/* Variations: opening, closing and wiring
   The entry module: the one door the gallery uses (window.LGVariations), clicks, the clock. */

// -- imports (generated) --
import { copyText, exportJson, importJson, newProject, saveTake } from "./actions.js";
import { $, ROOT, closeDialog, dialogOpen } from "./dom.js";
import { cancelChipDrag, cancelDrag, dragState } from "./drag.js";
import { showHelp } from "./help.js";
import { clearSearch, focusSearch, handleKey } from "./keys.js";
import { closeLookMenu, toggleLookMenu } from "./look.js";
import { renderAll } from "./output.js";
import { assemble } from "./prompt.js";
import { newBank } from "./rail.js";
import { growEditors, setSearchQuery } from "./stack.js";
import { FILE, HOST, ensureState, flushSave, isApp, load, outsideChange, replaceState, save, savePending, state, ui } from "./store.js";
// -- end imports --

/* ============================================================
   11. Opening and closing
   ------------------------------------------------------------
   Variations is part of the gallery page: #variations in
   index.html, drawn over the whole window while it is open. The
   gallery reaches it through window.LGVariations, which its
   toggleVariationsWindow action (Cmd+U by default) calls, and the
   main process calls when the key is pressed from inside Grok or
   Claude, or when the Window menu's Close item is used.

   The document is read the first time it is opened, not at app
   start, so a gallery session that never opens Variations never
   touches its file.
   ============================================================ */

export let open = false;
export let loaded = null;          // the first load, once started
export let returnFocus = null;     // what had the gallery's focus before opening
export let clockTimer = null;

export const isOpen = () => open;

export async function openVariations() {
  if (open) return true;
  open = true;
  returnFocus = document.activeElement && document.activeElement !== document.body
    ? document.activeElement : null;
  if (returnFocus && typeof returnFocus.blur === "function") returnFocus.blur();
  document.documentElement.classList.add("lgVariationsOpen");
  /* Variations is worked with the mouse: the cursor stays (see
     hideGlobalCursor), and comes back now if the gallery had hidden it. */
  if (typeof showGlobalCursor === "function") showGlobalCursor();
  ROOT.classList.add("open");
  ROOT.setAttribute("aria-hidden", "false");
  if (!loaded) {
    loaded = load().catch((e) => {
      console.error("Variations failed to load:", e);
    });
  }
  await loaded;
  ensureState();
  startOutsideWatch();
  if (!open) return false;  // closed again while the file was being read
  applyHostChrome();
  $("#vxSearchInput").value = ui.searchQuery || "";
  renderAll();
  tickClock();
  clearInterval(clockTimer);
  clockTimer = setInterval(tickClock, 20000);
  /* Keys land inside Variations rather than on whatever the gallery had. */
  ROOT.focus({ preventScroll: true });
  return true;
}

export function closeVariations() {
  if (!open) return false;
  open = false;
  cancelDrag();
  cancelChipDrag();
  closeDialog();
  closeLookMenu();
  flushSave();
  clearInterval(clockTimer);
  clockTimer = null;
  ROOT.classList.remove("open");
  ROOT.setAttribute("aria-hidden", "true");
  document.documentElement.classList.remove("lgVariationsOpen");
  const back = returnFocus;
  returnFocus = null;
  if (back && back.isConnected && typeof back.focus === "function") {
    try { back.focus({ preventScroll: true }); } catch (e) { /* gone */ }
  } else if (document.activeElement && ROOT.contains(document.activeElement)) {
    document.activeElement.blur();
  }
  return true;
}

export function toggleVariations() {
  if (open) { closeVariations(); return false; }
  openVariations();
  return true;
}

/* ============================================================
   Edits from outside the app (vx.py; see store.js, FILE)
   ------------------------------------------------------------
   Once the document is loaded, the file is looked at every
   1.5 s. A change written from outside is taken in place --
   re-drawn where it stands if Variations is open -- unless the
   user is in the middle of something here (typing in a field, a
   dialog, a drag, an edit not yet saved); then it waits, and if
   the user's next save lands first, the user's edit wins and
   vx.py says so. Never anything on screen about it.
   ============================================================ */

export const OUTSIDE_POLL_MS = 1500;
export let outsideTimer = null;
export let outsideTicking = false;

export function startOutsideWatch() {
  if (outsideTimer || !isApp()) return;
  outsideTimer = setInterval(outsideTick, OUTSIDE_POLL_MS);
}

export function outsideWaitReason() {
  if (!open) return "";
  if (dialogOpen()) return "a Variations dialog is open";
  if (dragState || ROOT.classList.contains("dragging")) return "something is being dragged in Variations";
  const a = document.activeElement;
  if (a && ROOT.contains(a) && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable))
    return "the user is typing in Variations";
  if (savePending()) return "an edit in Variations is being saved";
  return "";
}

export async function outsideTick() {
  if (outsideTicking) return;
  outsideTicking = true;
  const before = FILE.sha256 + "|" + FILE.waiting;
  try {
    const change = await outsideChange();
    if (change) {
      FILE.waiting = outsideWaitReason();
      if (!FILE.waiting) {
        await replaceState(change.doc.state, change.canon, change.bytes);
        if (open) renderAll();
      }
    } else {
      FILE.waiting = "";
    }
  } catch (e) {
    console.warn("Variations: could not check the file:", e);
  } finally {
    outsideTicking = false;
  }
  /* The status file is how vx.py hears that its change was taken (or lost). */
  if (FILE.sha256 + "|" + FILE.waiting !== before && typeof outsideEditsWriteStatus === "function") {
    outsideEditsWriteStatus();
  }
}

export function outsideStatus() {
  return {
    loaded: !!loaded && !!state && isApp(),
    open,
    sha256: FILE.sha256,
    source: FILE.source,
    at: FILE.at,
    waitingBecause: FILE.waiting,
  };
}

window.LGVariations = Object.freeze({
  open: openVariations,
  close: closeVariations,
  toggle: toggleVariations,
  isOpen,
  outsideStatus,
  /* For the console and test scripts. */
  get state() { return state; },
  get host() { return HOST; },
  assemble,
});

/* ============================================================
   12. Wiring
   ============================================================ */

window.addEventListener("keydown", handleKey, true);

ROOT.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-cmd]");
  if (!btn) return;
  const cmd = btn.getAttribute("data-cmd");
  if (cmd === "new-project") newProject();
  else if (cmd === "toggle-rail") { ui.railOpen = !ui.railOpen; save(); renderAll(); }
  else if (cmd === "toggle-output") { ui.outputOpen = !ui.outputOpen; save(); renderAll(); }
  else if (cmd === "import") $("#vxFileInput").click();
  else if (cmd === "export") exportJson();
  else if (cmd === "help") showHelp();
  else if (cmd === "copy") copyText(assemble(), "Prompt copied");
  else if (cmd === "save-take") saveTake();
  else if (cmd === "new-bank") newBank();
  else if (cmd === "look") toggleLookMenu();
  else if (cmd === "close-window") closeVariations();
});

/* A click on the frosted surround, not the panel, dismisses a dialog. */
$("#vxScrim").addEventListener("mousedown", (e) => { if (e.target.id === "vxScrim") closeDialog(); });

$("#vxSearchInput").addEventListener("input", (e) => setSearchQuery(e.target.value));
$("#vxSearchClear").addEventListener("click", () => { clearSearch(true); focusSearch(); });

$("#vxFileInput").addEventListener("change", (e) => {
  const f = e.target.files && e.target.files[0];
  if (f) importJson(f);
  e.target.value = "";
});

/* A click on empty space would otherwise hand focus back to the gallery's
   body, and the next key would go nowhere useful. */
ROOT.addEventListener("mousedown", (e) => {
  if (e.target === ROOT || e.target.classList.contains("shell")) {
    setTimeout(() => { if (open && document.activeElement === document.body) ROOT.focus({ preventScroll: true }); }, 0);
  }
});

export function tickClock() {
  const d = new Date();
  let h = d.getHours(); const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  $("#vxClock").textContent = h + ":" + String(d.getMinutes()).padStart(2, "0") + " " + ampm;
}

window.addEventListener("resize", () => {
  if (open) growEditors($("#vxStackBody"));
});

/* The top bar says where the document is going when it is not the library's
   own file -- silently saving somewhere else would be worse. */
export function applyHostChrome() {
  const note = $("#vxHostNote");
  note.textContent = HOST.note || "";
  note.title = HOST.note || "";
  note.hidden = !HOST.note;
}
