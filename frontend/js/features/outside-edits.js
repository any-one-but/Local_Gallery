/* Editing from outside the app
   Noticing the tags file changed by an AI tool (library-ai/lg.py), doing the
   requests only the app can do, and the status file the tool reads. */

/* =========================================================
       Outside edits
       ========================================================= */

// An AI agent works on a library from outside the app by running
// <library>/.local-gallery/ai/lg.py, as .local-gallery/AI-INSTRUCTIONS.md
// tells it to. The tool rewrites tags.log.json (atomically, after checking
// every change) and leaves the few things only the app can do -- a Tag rename
// or delete, Trash, Hidden, following a folder moved on disk, and pictures
// (collages, Model overviews, video frames: features/collages.js) -- as JSON
// files in ai/requests. This file is the app's half, and **nothing of it is
// ever shown**: no menu row, no message, no dialog (Jo, 2026-12-09):
//
// - Every OUTSIDE_EDITS_POLL_MS the tags file is stat'ed. When it changed and
//   holds something other than what the app last read or wrote, it is loaded
//   in place (metaApplyTagsDocLog) and the screen redrawn where it stands.
// - Requests are run one file per tick with the app's own functions, quietly
//   (outsideEditsIsQuiet stops showStatusMessage), and the answer is written
//   to ai/results. Picture requests run in the background.
// - ai/app-status.json says the app is open, whether a library is loaded and
//   which tags file it holds (a SHA-256), so the tool can wait for the app to
//   confirm a change. It also says what Variations holds (loaded, on screen,
//   the SHA-256 of variations.json as it last read or wrote it), for vx.py,
//   the Variations tool; Variations watches its own file (variations/main.js).
//
// There is no guard against the user and an agent changing Tags in the same
// moment (Jo's call: keep it simple); whichever writes last wins. Nothing runs
// while the user is in the middle of something (a menu, an inline edit, a
// text field, the lock screen, Variations, the journal): the change waits for
// the next tick after.

const OUTSIDE_EDITS_POLL_MS = 1500;
const OUTSIDE_EDITS_STATUS_MS = 10000;
const OUTSIDE_EDITS_RESULTS_KEPT = 200;
// Requests for pictures (features/collages.js), run in the background.
const OUTSIDE_EDITS_PICTURE_KINDS = new Set(["collages", "overview", "frames"]);

const OUTSIDE_EDITS = {
  started: false,
  ticking: false,
  // The tags document the app holds, as JSON.stringify writes it.
  knownCanon: null,
  // The file's size:mtime once it was seen to hold knownCanon; "" = not yet.
  knownSig: "",
  // A file that did not parse, left alone until it changes again.
  badSig: "",
  sha256: "",
  loadedAt: 0,
  lastReload: null,
  lastStatusAt: 0,
  // Above 0 while the app does what an agent asked: nothing is announced.
  quiet: 0,
  installedFor: "",
  // Request files being carried out in the background (collages).
  running: new Set(),
  aiDir: "",
  libraryRoot: "",
};

function outsideEditsInvoke(cmd, args) {
  return lgInvoke(cmd, args || {});
}

function outsideEditsIsQuiet() {
  return OUTSIDE_EDITS.quiet > 0;
}

async function outsideEditsQuietly(fn) {
  OUTSIDE_EDITS.quiet++;
  try {
    return await fn();
  } finally {
    OUTSIDE_EDITS.quiet--;
  }
}

function outsideEditsTagsPath() {
  const fh =
    WS.meta && WS.meta.storageMode === "fs"
      ? metaFsHandleForDocId(META_DOC_IDS.tags)
      : null;
  return fh && fh._path ? String(fh._path) : "";
}

// Remembered past a reset, so the status file can still say "no library".
function outsideEditsRememberPaths() {
  const tagsPath = outsideEditsTagsPath();
  if (!tagsPath) return;
  const metaDir = tagsPath.replace(/\/[^/]+$/, "");
  OUTSIDE_EDITS.aiDir = `${metaDir}/ai`;
  OUTSIDE_EDITS.libraryRoot = metaDir.replace(/\/[^/]+$/, "");
}

function outsideEditsLibraryReady() {
  return (
    !!WS.root &&
    !!LIBRARY_SETTINGS_LOADED &&
    !!outsideEditsTagsPath() &&
    !(typeof lockScreenIsOpen === "function" && lockScreenIsOpen())
  );
}

// Why a change has to wait, or "" when the app can take it now.
function outsideEditsWaitReason() {
  if (APP_MENU_STATE) return "a menu is open";
  if (
    RENAME_EDIT_PATH ||
    RENAME_EDIT_FILE_ID ||
    TAG_EDIT_PATH ||
    TAG_ENTRY_RENAME_STATE ||
    BULK_TAG_PLACEHOLDER
  )
    return "a name is being edited";
  if (typeof DAILY_JOURNAL_STATE !== "undefined" && DAILY_JOURNAL_STATE)
    return "the journal is open";
  if (typeof variationsIsOpen === "function" && variationsIsOpen())
    return "Variations is open";
  if (typeof WORKSPACE_REFRESH_IN_FLIGHT !== "undefined" && WORKSPACE_REFRESH_IN_FLIGHT)
    return "the library is refreshing";
  if (document.getElementById("dailyJournalOverlay")) return "the journal is open";
  const active = document.activeElement;
  const tag = String((active && active.tagName) || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA") return "a text field is in use";
  return "";
}

/* --- What the app holds ---------------------------------------------------- */

// Where the app reads the tags file from disk.
function outsideEditsNoteTagsDocRead(log) {
  try {
    // "" for a file that is empty (a new library before its first save), so
    // a first write from outside is still seen as a change.
    OUTSIDE_EDITS.knownCanon = log && typeof log === "object" ? JSON.stringify(log) : "";
  } catch {
    OUTSIDE_EDITS.knownCanon = "";
  }
  OUTSIDE_EDITS.knownSig = "";
  OUTSIDE_EDITS.loadedAt = Date.now();
}

// Where the app writes it.
function outsideEditsNoteTagsDocWritten(text) {
  OUTSIDE_EDITS.knownCanon = String(text || "") || null;
  OUTSIDE_EDITS.knownSig = "";
}

function outsideEditsSig(stat) {
  return stat ? `${stat.size}:${stat.mtime_ms}` : "";
}

async function outsideEditsReadFile(path) {
  const raw = await outsideEditsInvoke("read_file_bytes", { path });
  const bytes = raw instanceof Uint8Array ? raw : Uint8Array.from(raw || []);
  const text = new TextDecoder().decode(bytes);
  let log = null;
  try {
    log = JSON.parse(text);
  } catch {}
  const canon = log && typeof log === "object" ? JSON.stringify(log) : null;
  return { bytes, log, canon };
}

async function outsideEditsSha256(bytes) {
  try {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return "";
  }
}

function outsideEditsStamp() {
  const d = new Date();
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
}

function outsideEditsLog(message) {
  if (typeof debugModeLog === "function") debugModeLog("outside-edit", message);
}

/* --- The tags file -------------------------------------------------------- */

async function outsideEditsCheckTagsFile() {
  const path = outsideEditsTagsPath();
  if (!path) return;
  const sig = outsideEditsSig(await outsideEditsInvoke("stat_path", { path }));
  if (!sig || sig === OUTSIDE_EDITS.knownSig || sig === OUTSIDE_EDITS.badSig) return;
  const disk = await outsideEditsReadFile(path);
  if (!disk.canon) {
    // Half-written by hand, or broken: leave it, and the app's own copy, alone.
    OUTSIDE_EDITS.badSig = sig;
    outsideEditsLog(`tags.log.json does not parse; not loading it (${sig})`);
    return;
  }
  OUTSIDE_EDITS.badSig = "";
  if (OUTSIDE_EDITS.knownCanon == null || disk.canon === OUTSIDE_EDITS.knownCanon) {
    OUTSIDE_EDITS.knownCanon = disk.canon;
    OUTSIDE_EDITS.knownSig = sig;
    const sha = await outsideEditsSha256(disk.bytes);
    if (sha !== OUTSIDE_EDITS.sha256) {
      OUTSIDE_EDITS.sha256 = sha;
      await outsideEditsWriteStatus();
    }
    return;
  }
  // Written by someone else: loaded once the user is not in the middle of
  // something.
  if (outsideEditsWaitReason()) return;
  outsideEditsApplyTagsDoc(disk.log);
  OUTSIDE_EDITS.knownCanon = disk.canon;
  OUTSIDE_EDITS.knownSig = sig;
  OUTSIDE_EDITS.sha256 = await outsideEditsSha256(disk.bytes);
  OUTSIDE_EDITS.loadedAt = Date.now();
  OUTSIDE_EDITS.lastReload = { at: Date.now(), sha256: OUTSIDE_EDITS.sha256 };
  outsideEditsLog("loaded tags.log.json changed outside the app");
  await outsideEditsWriteStatus();
}

function outsideEditsApplyTagsDoc(log) {
  // One undo step, named for where it came from (features/undo.js).
  if (typeof undoLabelNext === "function") {
    undoLabelNext("Tag changes made outside the app");
    undoNoteMetadataChange();
  }
  metaApplyTagsDocLog(log);
  if (metaPromotePendingFolderMetadata()) {
    metaMarkDirty(
      META_DOC_IDS.scores,
      META_DOC_IDS.tags,
      META_DOC_IDS.thumbnails,
      META_DOC_IDS.appearanceAssignments,
    );
  }
  invalidateHiddenVisibilityState();
  outsideEditsQuietly(() => refreshAfterTagMetadataChange());
}

/* --- Requests ------------------------------------------------------------- */

async function outsideEditsRunRequests() {
  const dir = `${OUTSIDE_EDITS.aiDir}/requests`;
  let listing = null;
  try {
    listing = await outsideEditsInvoke("scan_dir", { path: dir });
  } catch {
    return; // no requests folder yet
  }
  const names = ((listing && listing.files) || [])
    .map((f) => String(f.name || ""))
    .filter((n) => n.endsWith(".json") && !n.startsWith("."))
    .sort();
  const name = names.find((n) => !OUTSIDE_EDITS.running.has(n));
  if (!name) return;
  let req = null;
  try {
    req = (await outsideEditsReadFile(`${dir}/${name}`)).log;
  } catch {}
  // Pictures are drawn in the background and touch nothing on screen, so they
  // neither wait for the user nor hold up the requests and tag changes after
  // them.
  if (
    req &&
    Array.isArray(req.ops) &&
    req.ops.length &&
    req.ops.every((op) => op && OUTSIDE_EDITS_PICTURE_KINDS.has(op.kind))
  ) {
    OUTSIDE_EDITS.running.add(name);
    (async () => {
      const results = [];
      for (const op of req.ops) {
        try {
          results.push(await outsideEditsRunRequestOp(op, {}));
        } catch (err) {
          results.push({ kind: op && op.kind, ok: false, message: String(err) });
        }
      }
      try {
        await outsideEditsFinishRequest(dir, name, req, results);
      } finally {
        OUTSIDE_EDITS.running.delete(name);
      }
    })();
    return;
  }
  if (outsideEditsWaitReason()) return;
  const results = [];
  const ctx = { refreshed: false, rerender: false };
  await outsideEditsQuietly(async () => {
    if (!req || !Array.isArray(req.ops)) {
      results.push({ ok: false, message: "The request file could not be read." });
    } else {
      for (const op of req.ops) {
        try {
          results.push(await outsideEditsRunRequestOp(op || {}, ctx));
        } catch (err) {
          results.push({ kind: op && op.kind, ok: false, message: String(err) });
        }
      }
    }
    if (ctx.rerender) refreshAfterTagMetadataChange();
    await flushPendingMetadataSaveNow();
  });
  await outsideEditsFinishRequest(dir, name, req, results);
}

// Writes the answer to ai/results and takes the request away.
async function outsideEditsFinishRequest(dir, name, req, results) {
  const done = Object.assign({}, req || { id: name.replace(/\.json$/, "") }, {
    results,
    doneAt: Date.now(),
  });
  await outsideEditsInvoke("write_file_bytes", {
    path: `${OUTSIDE_EDITS.aiDir}/results/${name}`,
    bytes: Array.from(new TextEncoder().encode(JSON.stringify(done, null, 1))),
  });
  await outsideEditsInvoke("remove_path", { path: `${dir}/${name}`, recursive: false });
  await outsideEditsTrimResults();
  const failed = results.filter((r) => !r.ok).length;
  outsideEditsLog(`ran request ${name}: ${results.length - failed} ok, ${failed} failed`);
  await outsideEditsWriteStatus();
}

async function outsideEditsTrimResults() {
  const dir = `${OUTSIDE_EDITS.aiDir}/results`;
  try {
    const listing = await outsideEditsInvoke("scan_dir", { path: dir });
    const names = ((listing && listing.files) || [])
      .map((f) => String(f.name || ""))
      .filter((n) => n.endsWith(".json"))
      .sort();
    for (const n of names.slice(0, Math.max(0, names.length - OUTSIDE_EDITS_RESULTS_KEPT)))
      await outsideEditsInvoke("remove_path", { path: `${dir}/${n}`, recursive: false });
  } catch {}
}

function outsideEditsNodeExists(path) {
  return WS.dirByPath.has(path) || !!resolveDirNodeForPathOrStorageStub(path);
}

// A folder moved on disk while the app was open is not in the tree it holds:
// one refresh per request brings the tree up to date.
async function outsideEditsEnsureFresh(ctx, paths, stalePaths = []) {
  const missing = paths.some((p) => !outsideEditsNodeExists(p));
  const stale = stalePaths.some((p) => WS.dirByPath.has(p));
  if ((missing || stale) && !ctx.refreshed) {
    ctx.refreshed = true;
    await refreshWorkspaceFromRootHandle();
  }
}

async function outsideEditsRunRequestOp(op, ctx) {
  const kind = String(op.kind || "");
  const ok = (message) => ({ kind, ok: true, message });
  const fail = (message) => ({ kind, ok: false, message });
  const paths = Array.isArray(op.paths)
    ? op.paths.map((p) => normalizeDirPathValue(p)).filter(Boolean)
    : [];
  if (kind === "folder-moved") {
    const from = normalizeDirPathValue(op.from);
    const to = normalizeDirPathValue(op.to);
    if (!from || !to || from === to) return fail("A move needs two different paths.");
    await outsideEditsEnsureFresh(ctx, [to], [from]);
    if (WS.dirByPath.has(from)) return fail(`'${from}' is still in the library, so nothing moved.`);
    if (!outsideEditsNodeExists(to)) return fail(`'${to}' is not in the library.`);
    updateMetaPathsForRename(from, to);
    metaPromotePendingFolderMetadata();
    metaMarkDirty(
      META_DOC_IDS.scores,
      META_DOC_IDS.scoreHistory,
      META_DOC_IDS.tags,
      META_DOC_IDS.thumbnails,
      META_DOC_IDS.appearanceAssignments,
      META_DOC_IDS.prefGeneral,
    );
    invalidateDirMetricsCaches();
    ctx.rerender = true;
    return ok(`Everything known about '${from}' now belongs to '${to}'.`);
  }
  if (kind === "rename-tag") {
    const result = renameTagEverywhere(op.from, op.to);
    if (!result.ok)
      return fail(
        result.reason === "exists"
          ? `A Tag named '${normalizeTag(op.to)}' already exists.`
          : result.reason === "reserved"
            ? `'${normalizeTag(op.to)}' is a name Local Gallery uses itself.`
            : "The Tag name did not change.",
      );
    metaMarkDirty(META_DOC_IDS.tags);
    ctx.rerender = true;
    return ok(`Renamed Tag '${normalizeTag(op.from)}' to '${normalizeTag(op.to)}'.`);
  }
  if (kind === "delete-tag") {
    const tag = normalizeTag(op.tag);
    if (!tagNameExists(tag)) return fail(`There is no Tag '${tag}'.`);
    if (!deleteTagEverywhere(tag)) return fail(`The Tag '${tag}' could not be deleted.`);
    metaMarkDirty(META_DOC_IDS.tags);
    ctx.rerender = true;
    return ok(`Deleted Tag '${tag}'.`);
  }
  if (kind === "trash") {
    if (!paths.length) return fail("No folders to move to the Trash.");
    await outsideEditsEnsureFresh(ctx, paths);
    const gone = paths.filter((p) => !WS.dirByPath.has(p));
    if (gone.length) return fail(`Not in the library: ${gone.join(", ")}.`);
    if (!(await moveFolderPathsToTrash(paths)))
      return fail("The folders could not be moved to the Trash.");
    return ok(`Moved ${paths.length} folder${paths.length === 1 ? "" : "s"} to the Trash.`);
  }
  if (kind === "storage") {
    if (!paths.length) return fail("No folders to hide or unhide.");
    await outsideEditsEnsureFresh(ctx, paths);
    const gone = paths.filter((p) => !outsideEditsNodeExists(p));
    if (gone.length) return fail(`Not in the library: ${gone.join(", ")}.`);
    if (!(await setStorageStateForFolderPaths(paths, !!op.on)))
      return fail("Hidden could not be changed.");
    return ok(
      `${op.on ? "Hid" : "Unhid"} ${paths.length} folder${paths.length === 1 ? "" : "s"}.`,
    );
  }
  if (OUTSIDE_EDITS_PICTURE_KINDS.has(kind)) return await runPictureRequest(op);
  return fail(`Unknown request '${kind}'.`);
}

/* --- Status, the guide, the poll ------------------------------------------ */

async function outsideEditsWriteStatus() {
  if (!OUTSIDE_EDITS.aiDir) return;
  OUTSIDE_EDITS.lastStatusAt = Date.now();
  const ready = outsideEditsLibraryReady();
  const status = {
    app: "Local Gallery",
    version: (typeof DEBUG_MODE !== "undefined" && DEBUG_MODE.version) || "",
    open: true,
    libraryOpen: ready,
    library: OUTSIDE_EDITS.libraryRoot,
    updatedAt: Date.now(),
    waitingBecause: ready ? outsideEditsWaitReason() : "the library is not open (locked or loading)",
    tagsDoc: { sha256: OUTSIDE_EDITS.sha256, loadedAt: OUTSIDE_EDITS.loadedAt },
    lastOutsideReload: OUTSIDE_EDITS.lastReload,
    // What Variations holds (variations/main.js), for vx.py.
    variations:
      window.LGVariations && typeof window.LGVariations.outsideStatus === "function"
        ? window.LGVariations.outsideStatus()
        : { loaded: false, open: false },
    pictures:
      typeof COLLAGE_JOB !== "undefined" && COLLAGE_JOB
        ? { kind: COLLAGE_JOB.kind, model: COLLAGE_JOB.model, done: COLLAGE_JOB.done, total: COLLAGE_JOB.total }
        : null,
  };
  try {
    await outsideEditsInvoke("write_file_bytes", {
      path: `${OUTSIDE_EDITS.aiDir}/app-status.json`,
      bytes: Array.from(new TextEncoder().encode(JSON.stringify(status, null, 1))),
    });
  } catch {}
}

async function outsideEditsInstallGuide() {
  const root = OUTSIDE_EDITS.libraryRoot;
  if (!root || OUTSIDE_EDITS.installedFor === root) return;
  OUTSIDE_EDITS.installedFor = root;
  try {
    const written = await outsideEditsInvoke("library_ai_install", { root });
    if (written && written.length) outsideEditsLog(`AI instructions: ${written.join(", ")}`);
  } catch (err) {
    outsideEditsLog(`could not write the AI instructions: ${err}`);
  }
}

async function outsideEditsTick() {
  if (OUTSIDE_EDITS.ticking) return;
  OUTSIDE_EDITS.ticking = true;
  try {
    outsideEditsRememberPaths();
    if (outsideEditsLibraryReady()) {
      await outsideEditsInstallGuide();
      await outsideEditsCheckTagsFile();
      await outsideEditsRunRequests();
    }
    if (Date.now() - OUTSIDE_EDITS.lastStatusAt >= OUTSIDE_EDITS_STATUS_MS)
      await outsideEditsWriteStatus();
  } catch (err) {
    outsideEditsLog(String(err));
  } finally {
    OUTSIDE_EDITS.ticking = false;
    window.setTimeout(outsideEditsTick, OUTSIDE_EDITS_POLL_MS);
  }
}

// Started from boot.js, once everything it reaches has loaded.
function startOutsideEditsWatcher() {
  if (OUTSIDE_EDITS.started || !LG_HOST_IS_APP) return;
  OUTSIDE_EDITS.started = true;
  window.setTimeout(outsideEditsTick, OUTSIDE_EDITS_POLL_MS);
}
