/* Settings: keybinds
   Assigning keys, and the journal headings a score change adds. */

function isGridKeybindAction(actionId) {
  return GRID_KEYBIND_ACTIONS.some((action) => action.id === actionId);
}

function isLockedGridKeybindAction() {
  return false;
}

function isAnyLockedKeybindAction(actionId) {
  return isLockedKeybindAction(actionId) || isLockedGridKeybindAction(actionId);
}

function markdownHeadingForRootScoreLine(line) {
  const label = String(
    (line && (line.rootLabel || line.rootPath)) || "root",
  ).trim();
  return `## ${label || "root"}`;
}

function journalContainsHeading(markdown, heading) {
  const target = String(heading || "").trim().toLowerCase();
  if (!target) return true;
  const lines = String(markdown || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (String(lines[i] || "").trim().toLowerCase() === target) return true;
  }
  return false;
}

function appendDailyJournalRootHeadersForScoreEntry(entry) {
  const normalized = normalizeScoreHistoryEntry(entry);
  if (!normalized) return false;
  const dateKey = scoreHistoryDateKey(normalized.at);
  const rows = getRootScoreHistoryLinesForEntry(normalized, true);
  if (!dateKey || !rows.length) return false;
  let markdown = metaGetDailyJournal(dateKey);
  const additions = [];
  for (let i = 0; i < rows.length; i++) {
    const heading = markdownHeadingForRootScoreLine(rows[i]);
    if (journalContainsHeading(markdown, heading)) continue;
    markdown = markdown.trim()
      ? `${markdown.replace(/\s*$/g, "")}\n\n${heading}\n`
      : `${heading}\n`;
    additions.push(heading);
  }
  if (!additions.length) return false;
  return metaSetDailyJournal(dateKey, markdown);
}

function assignKeybindForAction(actionId, rawKeybind) {
  if (!actionId || !WS.meta)
    return { ok: false, message: "Keybinds unavailable." };
  const isGrid = isGridKeybindAction(actionId);
  const bindingList = isGrid
    ? Array.isArray(WS.meta.gridKeybinds)
      ? WS.meta.gridKeybinds
      : defaultGridKeybinds()
    : syncPaneKeybindBindingsWithCurrentActions(false);
  const locked = isGrid
    ? isLockedGridKeybindAction(actionId)
    : isLockedKeybindAction(actionId);
  const lockedIds = isGrid ? null : KEYBIND_LOCKED_IDS;
  if (locked) return { ok: false, message: "This action is locked." };
  const binding = bindingList.find((b) => b.id === actionId);
  if (!binding) return { ok: false, message: "Action not found." };

  const nextKey = normalizeKeyValue(rawKeybind || "");
  if (nextKey && !isSafeKeybindValue(nextKey))
    return { ok: false, message: "That key is not allowed." };
  if (!isGrid && isKeyReservedForLockedAction(nextKey, actionId))
    return { ok: false, message: "That key is reserved." };

  const prevKey = normalizeKeyValue(binding.key || "");
  if (nextKey === prevKey) return { ok: true, unchanged: true };

  const conflict = nextKey
    ? bindingList.find(
        (b) =>
          b.id !== binding.id &&
          normalizeKeyValue(b.key || "") === nextKey &&
          !(isGrid
            ? isLockedGridKeybindAction(b.id)
            : isLockedKeybindAction(b.id)),
      )
    : null;

  binding.key = nextKey;
  if (conflict) conflict.key = prevKey;
  if (!isGrid) applyFixedKeybinds(bindingList);
  enforceUniqueKeybinds(bindingList, lockedIds);
  if (isGrid) WS.meta.gridKeybinds = bindingList;
  else WS.meta.keybinds = bindingList;
  rebuildKeybindIndex();
  metaMarkDirty(META_DOC_IDS.keybinds);
  metaScheduleSave();
  return { ok: true, swapped: !!conflict };
}

document.addEventListener(
  "keydown",
  (e) => {
    if (busyOverlayActive()) {
      e.preventDefault();
      e.stopPropagation();
    }
  },
  true,
);

