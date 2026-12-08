/* Library open error
   The screen shown when the library can't be opened at launch (or after Lock
   now): what happened, and the ways on -- try again, look at the folder in
   Finder, choose another folder, or go back to the default one. A library
   folder that is missing (an external drive not plugged in) is watched, and
   opens by itself once it is back. */

const LIBRARY_OPEN_ERROR = { open: false, busy: false, path: "", watchTimer: 0 };

const LIBRARY_OPEN_ERROR_HELP =
  "Check that the folder is there and that no other app is moving it, then try again.";
const LIBRARY_MISSING_HELP =
  "If it's on an external drive, plug the drive in: the library opens by itself once it's back. Or choose another folder.";

// The page's words for why the library could not be found.
function libraryMissingReason(error) {
  const e = String(error || "");
  if (/library folder missing/i.test(e)) return "The library folder isn't there.";
  return e ? `The app couldn't find the library folder (${e}).` : "The app couldn't find the library folder.";
}

function libraryOpenErrorEl() {
  return document.getElementById("libraryOpenError");
}

async function showLibraryOpenError(detail) {
  const el = libraryOpenErrorEl();
  if (!el) return;
  LIBRARY_OPEN_ERROR.open = true;
  LIBRARY_OPEN_ERROR.busy = false;
  const detailEl = document.getElementById("libraryOpenErrorDetail");
  const pathEl = document.getElementById("libraryOpenErrorPath");
  if (detailEl) detailEl.textContent = String(detail || "");
  el.classList.remove("libraryOpenErrorBusy");
  el.classList.add("libraryOpenErrorOpen");
  let info = null;
  try {
    info = await lgSessionInvoke("library_folder_info");
  } catch {}
  LIBRARY_OPEN_ERROR.path = String((info && info.path) || "");
  if (pathEl) pathEl.textContent = LIBRARY_OPEN_ERROR.path;
  const missing = !!(info && info.chosen && !info.available);
  const helpEl = document.getElementById("libraryOpenErrorHelp");
  if (helpEl) helpEl.textContent = missing ? LIBRARY_MISSING_HELP : LIBRARY_OPEN_ERROR_HELP;
  const defaultKey = document.getElementById("libraryOpenErrorDefaultKey");
  if (defaultKey) defaultKey.hidden = !(info && info.chosen);
  LIBRARY_OPEN_ERROR.chosen = !!(info && info.chosen);
  if (missing) watchForMissingLibraryFolder();
}

// Every two seconds while the screen is up for a missing folder: when the
// folder is there again (the drive plugged in), open it.
function watchForMissingLibraryFolder() {
  if (LIBRARY_OPEN_ERROR.watchTimer) return;
  LIBRARY_OPEN_ERROR.watchTimer = window.setInterval(async () => {
    if (!LIBRARY_OPEN_ERROR.open) {
      stopWatchingForMissingLibraryFolder();
      return;
    }
    if (LIBRARY_OPEN_ERROR.busy) return;
    let info = null;
    try {
      info = await lgSessionInvoke("library_folder_info");
    } catch {}
    if (info && info.available && LIBRARY_OPEN_ERROR.open && !LIBRARY_OPEN_ERROR.busy) {
      stopWatchingForMissingLibraryFolder();
      retryLibraryOpen();
    }
  }, 2000);
}

function stopWatchingForMissingLibraryFolder() {
  if (LIBRARY_OPEN_ERROR.watchTimer) window.clearInterval(LIBRARY_OPEN_ERROR.watchTimer);
  LIBRARY_OPEN_ERROR.watchTimer = 0;
}

function hideLibraryOpenError() {
  const el = libraryOpenErrorEl();
  LIBRARY_OPEN_ERROR.open = false;
  LIBRARY_OPEN_ERROR.busy = false;
  stopWatchingForMissingLibraryFolder();
  if (el) el.classList.remove("libraryOpenErrorOpen", "libraryOpenErrorBusy");
}

async function retryLibraryOpen() {
  if (LIBRARY_OPEN_ERROR.busy) return;
  LIBRARY_OPEN_ERROR.busy = true;
  libraryOpenErrorEl()?.classList.add("libraryOpenErrorBusy");
  // The screen stays up (keys dimmed) while it tries; a failed try shows it
  // again with the new reason, and the keyboard listener below stands aside
  // so the lock screen, if the gate asks, gets its keys.
  let opened = false;
  try {
    opened = await openFixedAppMediaFolder();
  } catch {}
  if (opened) hideLibraryOpenError();
  else if (LIBRARY_OPEN_ERROR.busy) {
    LIBRARY_OPEN_ERROR.busy = false;
    libraryOpenErrorEl()?.classList.remove("libraryOpenErrorBusy");
  }
}

// The folder itself when it is there, else the folder it should be in.
async function showLibraryFolderInFinder() {
  const p = LIBRARY_OPEN_ERROR.path;
  if (!p) return;
  try {
    await lgSessionInvoke("reveal_path", { path: p });
  } catch {
    const parent = p.replace(/\/[^/]+\/?$/, "");
    try {
      if (parent) await lgSessionInvoke("reveal_path", { path: parent });
    } catch {}
  }
}

// The picker and the reopen run with the screen's keys dimmed; cancelling
// the picker leaves the screen as it was.
async function chooseLibraryFolderFromScreen(fn) {
  if (LIBRARY_OPEN_ERROR.busy) return;
  LIBRARY_OPEN_ERROR.busy = true;
  libraryOpenErrorEl()?.classList.add("libraryOpenErrorBusy");
  try {
    await fn();
  } catch {}
  if (LIBRARY_OPEN_ERROR.open && LIBRARY_OPEN_ERROR.busy) {
    LIBRARY_OPEN_ERROR.busy = false;
    libraryOpenErrorEl()?.classList.remove("libraryOpenErrorBusy");
  }
}

// While it is up it owns the keyboard, as the lock screen does. Command
// chords are left alone so Cmd+Q still quits.
window.addEventListener(
  "keydown",
  (e) => {
    if (!LIBRARY_OPEN_ERROR.open || LIBRARY_OPEN_ERROR.busy) return;
    if (e.metaKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    if (e.key === "Enter") retryLibraryOpen();
    else {
      const k = String(e.key || "").toLowerCase();
      if (k === "f") showLibraryFolderInFinder();
      else if (k === "c") chooseLibraryFolderFromScreen(chooseLibraryFolderFromApp);
      else if (k === "d" && LIBRARY_OPEN_ERROR.chosen) chooseLibraryFolderFromScreen(useDefaultLibraryFolderFromApp);
    }
  },
  true,
);
