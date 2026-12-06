/* Library open error
   The screen shown when the library can't be opened at launch (or after Lock
   now): what happened, and the two ways on -- try again, or look at the
   folder in Finder. */

const LIBRARY_OPEN_ERROR = { open: false, busy: false, path: "" };

function libraryOpenErrorEl() {
  return document.getElementById("libraryOpenError");
}

function libraryOpenErrorIsOpen() {
  return LIBRARY_OPEN_ERROR.open;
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
  try {
    LIBRARY_OPEN_ERROR.path = String((await lgSessionInvoke("get_media_root")) || "");
  } catch {
    LIBRARY_OPEN_ERROR.path = "";
  }
  if (pathEl) pathEl.textContent = LIBRARY_OPEN_ERROR.path;
}

function hideLibraryOpenError() {
  const el = libraryOpenErrorEl();
  LIBRARY_OPEN_ERROR.open = false;
  LIBRARY_OPEN_ERROR.busy = false;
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
    else if (String(e.key || "").toLowerCase() === "f") showLibraryFolderInFinder();
  },
  true,
);
