/* Settings: keybinds (retired pane)
   The old Controls tab and the journal headings a score change adds. */

function isGridKeybindAction(actionId) {
  return GRID_KEYBIND_ACTIONS.some((action) => action.id === actionId);
}

function isLockedGridKeybindAction() {
  return false;
}

function isAnyLockedKeybindAction(actionId) {
  return isLockedKeybindAction(actionId) || isLockedGridKeybindAction(actionId);
}

function normalizeKeybindModifierTabId(tabId) {
  const raw = String(tabId || "").trim().toLowerCase();
  return KEYBIND_MODIFIER_TAB_SPECS.some((spec) => spec.id === raw)
    ? raw
    : "all";
}

function keybindModifierTabSpec(tabId = KEYBIND_MODIFIER_TAB_ID) {
  const normalized = normalizeKeybindModifierTabId(tabId);
  return (
    KEYBIND_MODIFIER_TAB_SPECS.find((spec) => spec.id === normalized) ||
    KEYBIND_MODIFIER_TAB_SPECS[0]
  );
}

function modifierMapForSingleModifier(modifier) {
  const out = { Cmd: false, Ctrl: false, Alt: false, Shift: false };
  const mod = String(modifier || "");
  if (Object.prototype.hasOwnProperty.call(out, mod)) out[mod] = true;
  return out;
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

function keybindValueForModifierTab(rawKeybind) {
  const spec = keybindModifierTabSpec();
  const modifier = String(spec.modifier || "");
  const normalized = normalizeKeyValue(rawKeybind || "");
  if (!modifier) return normalized;
  const parsed = parseKeybindValue(normalized);
  if (!parsed.key) return "";
  return buildKeybindValue(parsed.key, modifierMapForSingleModifier(modifier));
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

function renderKeybindsUi(scope = "pane") {
  // Its element is no longer in the page, so this does nothing.
  return;
}

document.addEventListener(
  "keydown",
  (e) => {
    if (busyOverlayActive()) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (!KEYBIND_CAPTURE_ACTION_ID) return;
    if (!MENU_OPEN || !isKeybindMenuTab(MENU_ACTIVE_TAB)) {
      KEYBIND_CAPTURE_ACTION_ID = "";
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    const isPlainEscape =
      e.key === "Escape" &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.shiftKey;
    if (isPlainEscape) {
      KEYBIND_CAPTURE_ACTION_ID = "";
      renderKeybindsUi("pane");
      setKeybindsStatus("Capture canceled.");
      return;
    }

    const key = keybindValueForModifierTab(keybindValueFromEvent(e));
    if (!key) return;

    const actionId = KEYBIND_CAPTURE_ACTION_ID;
    KEYBIND_CAPTURE_ACTION_ID = "";
    const result = assignKeybindForAction(actionId, key);
    renderKeybindsUi("pane");
    setKeybindsStatus(
      result.ok ? "Saved" : result.message || "Unable to update keybind.",
    );
  },
  true,
);

function resetKeybindsToDefaults() {
  WS.meta.keybinds = defaultKeybinds(WS.meta.appearancePresets);
  WS.meta.gridKeybinds = defaultGridKeybinds();
  rebuildKeybindIndex();
  metaMarkDirty(META_DOC_IDS.keybinds);
  KEYBIND_CAPTURE_ACTION_ID = "";
  renderKeybindsUi("pane");
  setKeybindsStatus("Reset");
}
