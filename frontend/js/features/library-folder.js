/* Library folder
   Which folder the app opens, picked from the app menu (Library folder) or
   from the "couldn't open your library" screen. The choice is kept in the
   app's own settings (electron/commands.js, library-folder.js in userData),
   never in a library, so a library can live on an external drive. */

// What the main process last said: { path, chosen, available }. Read when a
// library opens and after every change, so the menu can draw it at once.
let LIBRARY_FOLDER_INFO = null;

async function refreshLibraryFolderInfo() {
  if (!LG_HOST_IS_APP) return null;
  try {
    LIBRARY_FOLDER_INFO = (await lgInvoke("library_folder_info")) || null;
  } catch {
    LIBRARY_FOLDER_INFO = null;
  }
  return LIBRARY_FOLDER_INFO;
}

// "/Volumes/Photos/Gallery" reads "Gallery on Photos"; a folder in the home
// folder drops it ("~/Documents/Local Gallery").
function libraryFolderLabel(p) {
  const s = String(p || "");
  const vol = /^\/Volumes\/([^/]+)(\/.*)?$/.exec(s);
  if (vol) {
    const rest = String(vol[2] || "").replace(/\/+$/, "");
    const name = rest ? rest.slice(rest.lastIndexOf("/") + 1) : vol[1];
    return rest ? `${name} on ${vol[1]}` : vol[1];
  }
  const home = /^\/Users\/[^/]+(\/.*)?$/.exec(s);
  if (home) return `~${home[1] || ""}`;
  return s;
}

/* Close the open library and open whichever folder is now set. Like Hide
   gallery folder: pending saves are written first and the workspace torn
   down, so nothing is written into the wrong library. The lock is asked
   again, since the new library may have one of its own. */
async function reopenLibraryAfterFolderChange() {
  try {
    await flushPendingMetadataSaveNow();
  } catch {}
  try {
    resetWorkspace();
  } catch {}
  try {
    musicStop();
  } catch {}
  LOCK_STATE.unlocked = false;
  LOCK_STATE.record = null;
  markSessionUnlocked(false);
  await refreshLibraryFolderInfo();
  return openFixedAppMediaFolder();
}

async function chooseLibraryFolderFromApp() {
  if (!LG_HOST_IS_APP) return false;
  let picked = "";
  try {
    picked = String((await lgInvoke("choose_library_folder")) || "");
  } catch (err) {
    showStatusMessage(`Couldn't choose a folder: ${err}`);
    return false;
  }
  if (!picked) return false;
  hideLibraryOpenError();
  const opened = await reopenLibraryAfterFolderChange();
  if (opened) showStatusMessage(`Library folder is now ${libraryFolderLabel(picked)}.`);
  return opened;
}

async function useDefaultLibraryFolderFromApp() {
  if (!LG_HOST_IS_APP) return false;
  try {
    await lgInvoke("use_default_library_folder");
  } catch (err) {
    showStatusMessage(`Couldn't change the library folder: ${err}`);
    return false;
  }
  hideLibraryOpenError();
  const opened = await reopenLibraryAfterFolderChange();
  if (opened) showStatusMessage("Library folder is back to Documents › Local Gallery.");
  return opened;
}

function buildAppMenuLibraryFolderSubmenu() {
  if (!LG_HOST_IS_APP) return null;
  const info = LIBRARY_FOLDER_INFO;
  const items = [];
  if (info && info.path) {
    const where = document.createElement("div");
    where.className = "dropdownMenuTitle appMenuLibraryFolderPath";
    where.setAttribute("aria-hidden", "true");
    where.textContent = libraryFolderLabel(info.path);
    where.title = info.path;
    items.push(where);
  }
  items.push(appMenuChoiceButton("Choose folder...", () => chooseLibraryFolderFromApp(), null, true));
  if (info && info.chosen) {
    items.push(appMenuChoiceButton("Use default folder", () => useDefaultLibraryFolderFromApp(), null, true));
  }
  if (info && info.path) {
    items.push(
      appMenuChoiceButton("Show in Finder", () => {
        lgInvoke("reveal_path", { path: info.path }).catch(() => {});
      }, null, true),
    );
  }
  return createDropdownMenuSubmenu("Library folder", items);
}
