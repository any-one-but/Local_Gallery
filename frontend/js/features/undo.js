/* Undo and redo (⌘Z / ⇧⌘Z)
   Taking back changes to what the library knows: scores, favorites, Tags
   and everything about them, thumbnail picks and edits, filter presets. */

/* =========================================================
   Undo
   ========================================================= */

// How it works, and why this way. Nothing in the app reports "I am about to
// change X", and there are dozens of places that change these things, so
// undo does not ask them. It watches the metadata documents those changes
// are saved in instead:
//
// - `UNDO.baseline` is the documents as they were after the last change
//   settled (or when the library was opened).
// - Every change ends in `metaScheduleSave`, which calls
//   `undoNoteMetadataChange`. A short while after the last such call (so a
//   held score key is one step, not twenty) the documents are read again; if
//   they differ from the baseline, the baseline is pushed as one undo step and
//   the new state becomes the baseline. A change that touched only settings
//   (theme, sort, the menus) leaves these documents alone and is not a step.
// - Undo puts a step's documents back with the same readers that load them
//   from disk (`metaApplyDocLogById`), marks them to be saved, and redraws.
//
// Only what is described by these documents is covered. Anything that moves
// files or folders on disk -- rename, Trash, Put Back, merge, index, a
// refresh -- calls `undoBarrier()`, which forgets every step: a step from
// before would put metadata back under paths that no longer exist. A change
// made by an AI tool outside the app arrives the same way as one of the
// app's own and can be undone like one.
//
// Hiding is the one change here that also reloads the library (a hidden
// folder is left out of the scan). It is a step like any other: the reload
// runs inside `undoKeepingSteps`, which keeps the steps the reload's barrier
// would forget, since no folder moved. Undoing or redoing a step that changes
// which folders are hidden reloads the library the same way.
const UNDO_DOC_IDS = [
  META_DOC_IDS.scores,
  META_DOC_IDS.scoreHistory,
  META_DOC_IDS.tags,
  META_DOC_IDS.thumbnails,
  META_DOC_IDS.appearanceAssignments,
];
const UNDO_MAX_STEPS = 40;
const UNDO_SETTLE_MS = 700;
const UNDO_BARRIER_HOLD_MS = 2500;
const UNDO = {
  undo: [], // { label, text } -- text is the documents before the step
  redo: [],
  baseline: null, // documents as they are now (JSON text), or null: unknown
  timer: null,
  applying: false,
  label: "", // what the next step is called, set by whatever caused it
  blockedUntil: 0,
  rebuilding: false, // a reload after a Hidden change is running
};

function undoSnapshotText() {
  if (!WS.meta || typeof LIBRARY_SETTINGS_LOADED !== "undefined" && !LIBRARY_SETTINGS_LOADED)
    return null;
  const docs = {};
  for (const id of UNDO_DOC_IDS) {
    let doc = null;
    try {
      doc = metaDocObjectForId(id);
    } catch {
      doc = null;
    }
    if (!doc || typeof doc !== "object") continue;
    const copy = Object.assign({}, doc);
    delete copy.updatedAt; // changes on every write, means nothing here
    docs[id] = copy;
  }
  return JSON.stringify(docs);
}

// Before anything the user does: make sure there is a baseline to compare
// the change against.
function undoEnsureBaseline() {
  if (UNDO.baseline != null || UNDO.applying || UNDO.timer) return;
  if (Date.now() < UNDO.blockedUntil) return;
  UNDO.baseline = undoSnapshotText();
}

function undoNoteMetadataChange() {
  if (UNDO.applying) return;
  if (UNDO.timer) clearTimeout(UNDO.timer);
  UNDO.timer = setTimeout(undoSettle, UNDO_SETTLE_MS);
}

function undoSettle() {
  UNDO.timer = null;
  const now = undoSnapshotText();
  if (now == null) return;
  const before = UNDO.baseline;
  UNDO.baseline = now;
  const label = UNDO.label;
  UNDO.label = "";
  if (before == null || before === now) return;
  if (Date.now() < UNDO.blockedUntil) return;
  UNDO.undo.push({ label: label || "last change", text: before });
  if (UNDO.undo.length > UNDO_MAX_STEPS) UNDO.undo.shift();
  UNDO.redo = [];
}

// Take the change made so far as its own step now, rather than after the
// settle delay (hiding, which reloads the library straight after).
function undoSettleNow(label) {
  undoLabelNext(label);
  if (UNDO.timer) clearTimeout(UNDO.timer);
  undoSettle();
}

// Runs a library reload that moves no folder (a Hidden change), keeping the
// steps that its `undoBarrier` calls would forget.
async function undoKeepingSteps(fn) {
  const kept = { undo: UNDO.undo.slice(), redo: UNDO.redo.slice() };
  UNDO.rebuilding = true;
  try {
    return await fn();
  } finally {
    UNDO.rebuilding = false;
    UNDO.undo = kept.undo;
    UNDO.redo = kept.redo;
    // The reload's own saves are not a step; the barrier's hold covers them,
    // and the next key takes a fresh baseline.
    UNDO.baseline = null;
    UNDO.blockedUntil = Date.now() + UNDO_BARRIER_HOLD_MS;
  }
}

// The folders the documents mark Hidden, as text to compare.
function undoHiddenFoldersKey() {
  const out = new Set();
  for (const map of [WS.meta && WS.meta.dirTags, WS.meta && WS.meta.pendingTagsByPath]) {
    if (!map || typeof map.entries !== "function") continue;
    for (const path of map.keys()) {
      if (metaGetTags(path).includes(STORAGE_TAG)) out.add(normalizeDirPathValue(path));
    }
  }
  return Array.from(out).sort().join("\n");
}

// Something changed files or folders on disk (or the library is being
// rebuilt): every step is forgotten, and no new one is taken until the
// change has finished landing.
function undoBarrier() {
  if (UNDO.timer) clearTimeout(UNDO.timer);
  UNDO.timer = null;
  UNDO.undo = [];
  UNDO.redo = [];
  UNDO.baseline = null;
  UNDO.label = "";
  UNDO.blockedUntil = Date.now() + UNDO_BARRIER_HOLD_MS;
}

// What the step about to be taken is called ("Score", "Favorite", the menu
// row that was pressed). The first name given before a step settles wins.
function undoLabelNext(label) {
  const text = String(label || "")
    .replace(/^[●○✓]\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text && !UNDO.label) UNDO.label = text;
}

function undoApplyText(text) {
  let docs = null;
  try {
    docs = JSON.parse(text);
  } catch {
    return false;
  }
  if (!docs || typeof docs !== "object") return false;
  const hiddenBefore = undoHiddenFoldersKey();
  UNDO.applying = true;
  try {
    const historyBefore = undoScoreHistoryEntries();
    const ids = [];
    for (const id of UNDO_DOC_IDS) {
      if (!docs[id]) continue;
      metaApplyDocLogById(id, docs[id]);
      ids.push(id);
    }
    if (typeof metaPromotePendingFolderMetadata === "function") metaPromotePendingFolderMetadata();
    if (ids.length) metaMarkDirty(...ids);
    undoSyncJournalHeadings(historyBefore, undoScoreHistoryEntries());
  } finally {
    UNDO.applying = false;
  }
  if (UNDO.timer) clearTimeout(UNDO.timer);
  UNDO.timer = null;
  UNDO.label = "";
  UNDO.baseline = undoSnapshotText();
  try {
    bumpScoreFilterRevision();
  } catch {}
  try {
    invalidateHiddenVisibilityState();
  } catch {}
  try {
    clearTagEntryDerivedCaches();
  } catch {}
  try {
    invalidateDirMetricsCaches();
  } catch {}
  const hiddenAfter = undoHiddenFoldersKey();
  if (hiddenAfter !== hiddenBefore) {
    // Which folders are hidden changed: reload, as hiding does. A folder whose
    // Hidden changed is no longer checked out.
    const before = new Set(hiddenBefore ? hiddenBefore.split("\n") : []);
    const after = new Set(hiddenAfter ? hiddenAfter.split("\n") : []);
    for (const path of before) if (!after.has(path)) forgetHiddenFolderCheckOut(path);
    for (const path of after) if (!before.has(path)) forgetHiddenFolderCheckOut(path);
    rebuildAfterHiddenChange().catch(() => {
      showStatusMessage("Refresh the app (Tab menu, last row) to see the change.", "", { force: true });
    });
    return true;
  }
  refreshAfterTagMetadataChange();
  return true;
}

// The journal is not part of a step (it is typed into, and an undo must
// never take writing back). But a score change also writes a "## <Model>"
// heading into that day's journal, so the journal is kept in step with the
// score history by hand: a heading for a score change that was undone is
// taken out -- only when nothing is written under it and no other change that
// day still accounts for it -- and a redone change puts its heading back.
function undoScoreHistoryEntries() {
  const list = WS.meta && Array.isArray(WS.meta.scoreHistory) ? WS.meta.scoreHistory : [];
  return list.map((entry) => ({ entry, key: JSON.stringify(entry) }));
}

function undoSyncJournalHeadings(before, after) {
  try {
    const afterKeys = new Set(after.map((e) => e.key));
    const beforeKeys = new Set(before.map((e) => e.key));
    const removed = before.filter((e) => !afterKeys.has(e.key)).map((e) => e.entry);
    const added = after.filter((e) => !beforeKeys.has(e.key)).map((e) => e.entry);
    // Headings a removed change may have written, by day.
    const byDay = new Map();
    for (const entry of removed) {
      const normalized = normalizeScoreHistoryEntry(entry);
      if (!normalized) continue;
      const day = scoreHistoryDateKey(normalized.at);
      if (!day) continue;
      if (!byDay.has(day)) byDay.set(day, new Set());
      for (const row of getRootScoreHistoryLinesForEntry(normalized, true)) {
        byDay.get(day).add(markdownHeadingForRootScoreLine(row).trim().toLowerCase());
      }
    }
    for (const [day, candidates] of byDay) {
      const still = new Set(
        getRootScoreHistoryLinesForDateKey(day, true).map((row) =>
          markdownHeadingForRootScoreLine(row).trim().toLowerCase(),
        ),
      );
      const lines = metaGetDailyJournal(day).split(/\r?\n/);
      const out = [];
      for (let i = 0; i < lines.length; i++) {
        const text = String(lines[i] || "").trim().toLowerCase();
        if (candidates.has(text) && !still.has(text)) {
          // Empty under it: the next line with anything on it is another
          // heading, or there is none.
          let j = i + 1;
          while (j < lines.length && !String(lines[j] || "").trim()) j++;
          if (j >= lines.length || /^#{1,6}\s/.test(String(lines[j]).trim())) {
            while (out.length && !String(out[out.length - 1] || "").trim()) out.pop();
            continue;
          }
        }
        out.push(lines[i]);
      }
      const next = out.join("\n").replace(/^\s+/, "");
      metaSetDailyJournal(day, next.trim() ? `${next.replace(/\s*$/, "")}\n` : "");
    }
    for (const entry of added) appendDailyJournalRootHeadersForScoreEntry(entry);
  } catch {}
}

function undoStep(kind) {
  if (UNDO.rebuilding) {
    showStatusMessage("One moment: the library is reloading.", "", { force: true });
    return true;
  }
  const from = kind === "redo" ? UNDO.redo : UNDO.undo;
  const to = kind === "redo" ? UNDO.undo : UNDO.redo;
  // A change still settling is a step of its own: take it first.
  if (UNDO.timer) {
    clearTimeout(UNDO.timer);
    undoSettle();
  }
  const current = UNDO.baseline != null ? UNDO.baseline : undoSnapshotText();
  let step = from.pop();
  // Steps that would change nothing (the change was put back by hand) are
  // passed over rather than answered with "Undone" and no visible effect.
  while (step && step.text === current) step = from.pop();
  if (!step || current == null) {
    showStatusMessage(kind === "redo" ? "Nothing to redo." : "Nothing to undo.", "", { force: true });
    return true;
  }
  to.push({ label: step.label, text: current });
  if (!undoApplyText(step.text)) {
    showStatusMessage("Couldn't undo that.", "", { force: true });
    return true;
  }
  showStatusMessage(
    kind === "redo"
      ? `Redone: ${step.label}.`
      : `Undone: ${step.label}. ⇧⌘Z to redo.`,
    "",
    { force: true },
  );
  return true;
}

// Called by the main process for Edit -> Undo / Redo (⌘Z / ⇧⌘Z). Answers
// false to hand the key back to the text field being typed in, which then
// undoes typing as usual.
function undoRoute(kind) {
  const which = kind === "redo" ? "redo" : "undo";
  if (isTextInputTarget(document.activeElement)) return false;
  if (typeof variationsIsOpen === "function" && variationsIsOpen()) return false;
  if (typeof lockScreenIsOpen === "function" && lockScreenIsOpen()) return true;
  if (typeof DAILY_JOURNAL_STATE !== "undefined" && DAILY_JOURNAL_STATE) return false;
  if (!WS.root || !WS.meta) return true;
  if (appActionMenuEl && appActionMenuEl.classList.contains("open")) {
    showStatusMessage(`Close the menu first to ${which}.`, "", { force: true });
    return true;
  }
  return undoStep(which);
}
window.__lgUndoRoute = undoRoute;

// A baseline is taken (only when there is none) before any key or click
// reaches the app, and the row of a menu that is pressed names the step.
window.addEventListener("keydown", () => undoEnsureBaseline(), true);
document.addEventListener(
  "click",
  (e) => {
    undoEnsureBaseline();
    const btn = e.target && e.target.closest ? e.target.closest("#appActionMenu button") : null;
    if (btn) undoLabelNext(btn.textContent);
  },
  true,
);
