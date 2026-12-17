/* Editing Tags
   Bulk tagging, Tag rename, Add/Remove tag, favourite/hidden toggles and
   Storage state changes. */

function refreshAfterProcessingMetadataChange() {
  TAG_EDIT_PATH = null;
  clearBulkTagPlaceholder();
  syncFavoritesUi();
  syncHiddenUi();
  syncTagUiForCurrentDir();
  rebuildDirectoriesEntries();
  WS.nav.selectedIndex = findNearestSelectableIndex(WS.nav.selectedIndex, 1);
  preserveActivePreviewTargetDuringDirectoriesRefresh();
  invalidateAllThumbs();
  renderDirectoriesPane(true);
  renderPreviewPane(false, true);
  syncButtons();
  kickVideoThumbsForPreview();
  kickImageThumbsForPreview();
  applyMediaFilterFromOptions();
}

function metaSetUserTags(path, userTags) {
  const changed = metaWriteUserTags(path, userTags);
  if (!changed) return;
  metaScheduleSave();
  TAG_EDIT_PATH = null;
  syncFavoritesUi();
  syncHiddenUi();
  syncTagUiForCurrentDir();
  rebuildDirectoriesEntries();
  WS.nav.selectedIndex = findNearestSelectableIndex(WS.nav.selectedIndex, 1);
  preserveActivePreviewTargetDuringDirectoriesRefresh();
  renderDirectoriesPane(true);
  renderPreviewPane(false, true);
  syncButtons();
  kickVideoThumbsForPreview();
  kickImageThumbsForPreview();
}

function refreshAfterTagMetadataChange() {
  TAG_EDIT_PATH = null;
  clearBulkTagPlaceholder();
  syncFavoritesUi();
  syncHiddenUi();
  syncTagUiForCurrentDir();
  rebuildDirectoriesEntries();
  WS.nav.selectedIndex = findNearestSelectableIndex(WS.nav.selectedIndex, 1);
  preserveActivePreviewTargetDuringDirectoriesRefresh();
  renderDirectoriesPane(true);
  renderPreviewPane(false, true);
  syncButtons();
  kickVideoThumbsForPreview();
  kickImageThumbsForPreview();
}

function clearBulkTagPlaceholder() {
  if (!BULK_TAG_PLACEHOLDER) return false;
  BULK_TAG_PLACEHOLDER = null;
  TAG_ENTRY_RENAME_STATE = null;
  return true;
}

function canUseBulkTagPlaceholderUi() {
  if (!WS.root) return false;
  return true;
}

// Names a Tag (new or existing) to put the given Tags in.
function startBulkTagInTag(tags, preferPane = "") {
  if (!canUseBulkTagPlaceholderUi()) return false;
  return setBulkTagPlaceholder(tags, "New tag", "tagInTag", "", preferPane);
}

function setBulkTagPlaceholder(
  items,
  label = "New tag",
  placeholderType = "tag",
  originPath = "",
  preferPane = "",
  extra = null,
) {
  clearBulkTagPlaceholder();
  // The name input this launches must not be left covered by the app menu it
  // was invoked from; drop the suppression window and close the menu first.
  allowMenuClose();
  closeActionMenus();
  const type = String(placeholderType || "") === "tagInTag" ? "tagInTag" : "tag";
  const unique =
    type === "tagInTag"
      ? normalizeTagList(items).filter((tag) => !isReservedFolderTag(tag))
      : Array.from(new Set((items || []).map((p) => String(p || "")))).filter(
          (p) => p,
        );
  if (!unique.length) return false;
  const prefersPreview = String(preferPane || "").toLowerCase() === "preview";
  // The new-tag card's field starts at "New tag" and carries the settings
  // chosen under Create new (applyPendingContainerOverrides).
  const createNew =
    extra &&
    extra.createNew &&
    typeof extra.createNew === "object"
      ? extra.createNew
      : null;
  const effectiveLabel = label;
  BULK_TAG_PLACEHOLDER = {
    type,
    label: effectiveLabel,
    count: unique.length,
    preferPane: prefersPreview ? "preview" : "directories",
  };
  TAG_ENTRY_RENAME_STATE = {
    tag: "",
    label: effectiveLabel,
    paths: type === "tag" ? unique.slice() : [],
    tags: type === "tagInTag" ? unique.slice() : [],
    placeholder: true,
    placeholderType: type,
    createSingleContainer: !!createNew,
    pendingContainerOverrides: createNew ? { ...createNew } : undefined,
  };
  rebuildDirectoriesEntries();
  // When tagging from the preview pane, keep the file pane's current selection
  // (and therefore the folder shown in the preview) intact, so the placeholder
  // appears in the preview grid alongside the folders being tagged. Only the
  // file-pane flow jumps the selection onto its own placeholder card.
  if (!prefersPreview) WS.nav.selectedIndex = findNearestSelectableIndex(0, 1);
  renderDirectoriesPane(true);
  renderPreviewPane(false, true);
  syncButtons();
  setTimeout(() => {
    focusTagEntryRenameInput(preferPane, { retractIfMissing: true });
  }, 0);
  return true;
}

/* Unlike the other three, this is a *re-focus* helper as well as a starter's
   focus call: the tail of every `renderDirectoriesPane` calls it again while a
   tag rename is open, to put the caret back after the row was rebuilt. So the
   retraction is opt-in and only the starter passes it. A blanket retraction
   here would let any later render that happens to run while the row is not
   drawn cancel a rename the user is in the middle of typing. */
function focusTagEntryRenameInput(preferPane = "", opts = null) {
  const prefer = String(preferPane || WS.view?.activePane || "").toLowerCase();
  const retract = !!(opts && opts.retractIfMissing);
  queueInlineInputFocus(
    () => {
      if (prefer === "preview") {
        return (
          (previewBodyEl &&
            previewBodyEl.querySelector(".tagEntryRenameInput")) ||
          (directoriesListEl &&
            directoriesListEl.querySelector(".tagEntryRenameInput"))
        );
      }
      return (
        (directoriesListEl &&
          directoriesListEl.querySelector(".tagEntryRenameInput")) ||
        (previewBodyEl && previewBodyEl.querySelector(".tagEntryRenameInput"))
      );
    },
    retract ? () => clearPendingInlineEdit() : null,
  );
}

function beginTagEntryRename(renameState, preferPane = "") {
  const state =
    renameState && typeof renameState === "object" ? renameState : null;
  if (!state) return false;
  TAG_ENTRY_RENAME_STATE = state;
  renderDirectoriesPane(true);
  renderPreviewPane(false, true);
  syncButtons();
  focusTagEntryRenameInput(preferPane);
  return true;
}

function tagEntryRenameValueFromState(state) {
  if (!state) return "";
  if (state.placeholder) return String(state.label || "");
  return String(state.tag || state.label || "");
}

function finishTagEntryRenameRender() {
  TAG_ENTRY_RENAME_STATE = null;
  renderDirectoriesPane(true);
  renderPreviewPane(false, true);
  syncButtons();
}

function cancelTagEntryRename() {
  const state = TAG_ENTRY_RENAME_STATE;
  if (!state) return;
  if (state.placeholder) {
    clearBulkTagPlaceholder();
    renderDirectoriesPane(true);
    renderPreviewPane(false, true);
    syncButtons();
    return;
  }
  finishTagEntryRenameRender();
}

function pendingContainerOverrideKey(state, containerName) {
  const pending = state?.pendingContainerOverrides;
  const kind = String(pending?.containerType || "");
  if (!kind) return "";
  let scopePath = String(state?.originPath || "");
  if (!scopePath && Array.isArray(state?.paths) && state.paths.length)
    scopePath = hiddenTagScopePathForDirPath(state.paths[0]);
  return tagThumbnailKeyForTag(containerName, normalizeDirPathValue(scopePath));
}

function applyPendingContainerOverrides(state, containerName) {
  const pending = state?.pendingContainerOverrides;
  const key = pendingContainerOverrideKey(state, containerName);
  if (!pending || !key) return false;
  let changed = false;
  if (
    pending.sortModeTouched &&
    metaSetTagContainerSortMode(key, pending.sortMode || "")
  )
    changed = true;
  if (
    pending.appearancePresetTouched &&
    metaSetTagAppearancePresetIdByKey(
      key,
      pending.appearancePresetId || "",
    )
  )
    changed = true;
  if (pending.mediaTypeTouched) {
    const mediaFilter = setTagMediaFilterAxis(
      [],
      TAG_MEDIA_FILTER_MEDIA_TYPES,
      pending.mediaType || null,
    );
    if (metaSetTagMediaFilterByKey(key, mediaFilter)) changed = true;
  }
  if (
    pending.exclusiveTouched &&
    pending.containerType === "tag" &&
    metaSetTagExclusive(containerName, !!pending.exclusive)
  )
    changed = true;
  if (changed) {
    metaScheduleSave();
    // The membership was drawn before these settings existed.
    refreshAfterTagMetadataChange();
  }
  return changed;
}

function commitTagEntryRename(inputEl) {
  if (!TAG_ENTRY_RENAME_STATE || !inputEl) return;
  const state = TAG_ENTRY_RENAME_STATE;
  // The new-tag card takes a list: "A, B" puts the selection in both, a name
  // that exists gets it, and a name that does not is made -- with the settings
  // chosen under Create new, which go to the new names only. Commas only ever
  // separate names; ", " is read the same as ",".
  if (
    state.placeholder &&
    (state.placeholderType === "tag" || state.placeholderType === "tagInTag")
  ) {
    TAG_ENTRY_RENAME_STATE = null;
    clearBulkTagPlaceholder();
    const names = normalizeTagsFromText(inputEl.value || "").filter(
      (name) => !isInternalTagName(name) && !isReservedFolderTag(name),
    );
    if (!names.length) {
      showStatusMessage("Tag name cannot be empty.");
      renderDirectoriesPane(true);
      renderPreviewPane(false, true);
      syncButtons();
      return;
    }
    const isNew = new Set(names.filter((name) => !tagNameExists(name)));
    const into = [];
    if (state.placeholderType === "tagInTag") {
      const children = normalizeTagList(state.tags);
      for (const name of names) {
        let placed = false;
        for (const child of children) {
          if (metaAddTagParent(child, name)) placed = true;
        }
        if (placed) into.push(name);
      }
      if (!into.length) {
        // A held Tag's refusal has already said why.
        if (!names.some((name) => children.some((c) => tagLockRefusesTag(name, c))))
          showStatusMessage("A tag can't go inside itself or a tag it holds.");
        renderDirectoriesPane(true);
        renderPreviewPane(false, true);
        syncButtons();
        return;
      }
      metaScheduleSave();
      refreshAfterTagMetadataChange();
    } else {
      const paths = Array.isArray(state.paths) ? state.paths : [];
      metaAddUserTagsBulk(paths, names);
      for (const name of names)
        if (paths.some((path) => metaGetUserTags(path).includes(name))) into.push(name);
    }
    for (const name of into) if (isNew.has(name)) applyPendingContainerOverrides(state, name);
    // A refusal for any name has already said why; leave it on screen.
    if (into.length === names.length) {
      const count =
        state.placeholderType === "tagInTag"
          ? normalizeTagList(state.tags).length
          : (state.paths || []).length;
      const noun = state.placeholderType === "tagInTag" ? "tag" : "item";
      showStatusMessage(
        `Added ${count} ${noun}${count === 1 ? "" : "s"} to ${into
          .map((name) => `'${tagDisplayName(name)}'`)
          .join(", ")}.`,
      );
    }
    finalizeBulkSelectionAction();
    return;
  }
  const desired = normalizeTag(inputEl.value || "");
  if (!desired) {
    showStatusMessage("Tag name cannot be empty.");
    renderDirectoriesPane(true);
    renderPreviewPane(false, true);
    syncButtons();
    return;
  }
  if (isInternalTagName(desired)) {
    showStatusMessage(`'${desired}' is a name Local Gallery uses itself.`);
    renderDirectoriesPane(true);
    renderPreviewPane(false, true);
    syncButtons();
    return;
  }
  TAG_ENTRY_RENAME_STATE = null;
  if (desired === normalizeTag(tagEntryRenameValueFromState(state))) {
    showStatusMessage("Tag name unchanged.");
    renderDirectoriesPane(true);
    renderPreviewPane(false, true);
    syncButtons();
    return;
  }
  const result = renameTagEverywhere(state.tag, desired);
  if (!result.ok) {
    showStatusMessage(
      result.reason === "exists"
        ? `A tag named '${desired}' already exists.`
        : result.reason === "reserved"
          ? `'${desired}' is a name Local Gallery uses itself.`
          : result.reason === "comma"
            ? "A tag name can't have a comma in it: commas separate tags."
            : "Tag name unchanged.",
    );
    finishTagEntryRenameRender();
    return;
  }
  metaScheduleSave();
  refreshAfterTagMetadataChange();
}

function metaToggleFavorite(path) {
  const p = String(path || "");
  const tags = metaGetTags(p);
  const has = tags.includes(FAVORITE_TAG);
  const next = has
    ? tags.filter((t) => t !== FAVORITE_TAG)
    : [FAVORITE_TAG].concat(tags.filter((t) => t !== FAVORITE_TAG));
  const layout = capturePreviewGridLayout();
  WS.meta.dirTags.set(p, normalizeTagList(next));
  metaMarkDirty(META_DOC_IDS.tags);
  invalidateDirMetricsCaches();
  syncFavoritesUi();
  rebuildDirectoriesEntries();
  WS.nav.selectedIndex = findNearestSelectableIndex(WS.nav.selectedIndex, 1);
  preserveActivePreviewTargetDuringDirectoriesRefresh();
  renderDirectoriesPane(true);
  renderPreviewPane(false, true);
  settlePreviewGridLayout(layout);
  syncButtons();
  kickVideoThumbsForPreview();
  kickImageThumbsForPreview();
  if (has) announceFavoritesRemoved([p]);
  else announceFavoritesAdded([p]);
}

function metaAddUserTagsBulk(paths, tagsToAdd) {
  const add = normalizeTagList(tagsToAdd).filter(
    (t) => !isReservedFolderTag(t) && !isInternalTagName(t),
  );
  if (!add.length) return;

  const list = Array.isArray(paths) ? paths : Array.from(paths || []);
  if (!list.length) return;

  const refused = new Set();
  for (let i = 0; i < list.length; i++) {
    const p = String(list[i] || "");
    if (!p) continue;
    const existing = metaGetTags(p);
    const reserved = existing.filter((t) => isReservedFolderTag(t));
    const curUser = existing.filter((t) => !isReservedFolderTag(t));
    const mergedUser = normalizeTagList(
      curUser.concat(filterLockedTagsForPath(p, add, refused)),
    );
    const merged = reserved.concat(mergedUser);
    WS.meta.dirTags.set(p, normalizeTagList(merged));
  }

  metaMarkDirty(META_DOC_IDS.tags);
  invalidateDirMetricsCaches();
  TAG_EDIT_PATH = null;
  syncFavoritesUi();
  syncHiddenUi();
  syncTagUiForCurrentDir();
  rebuildDirectoriesEntries();
  WS.nav.selectedIndex = findNearestSelectableIndex(WS.nav.selectedIndex, 1);
  preserveActivePreviewTargetDuringDirectoriesRefresh();
  renderDirectoriesPane(true);
  renderPreviewPane(false, true);
  syncButtons();
  kickVideoThumbsForPreview();
  kickImageThumbsForPreview();
  announceTagLockRefusals(refused);
}

function labelTargetForTagEntry(entry) {
  if (!entry || entry.kind !== "tag" || entry.special || entry.placeholder)
    return null;
  const tag = normalizeTag(entry.tag || "");
  return tag
    ? { kind: "tag", tag, originPath: normalizeDirPathValue(entry.originPath || "") }
    : null;
}

function labelTargetsForSelectionTarget(selectionTarget) {
  const target =
    selectionTarget && typeof selectionTarget === "object"
      ? selectionTarget
      : null;
  if (!target) return [];
  if (target.kind === "dir") {
    const path = normalizeDirPathValue(target.node?.path || "");
    return path ? [{ kind: "dir", path }] : [];
  }
  if (target.kind === "tag") {
    const item = labelTargetForTagEntry(target.entry);
    return item ? [item] : [];
  }
  if (target.kind !== "bulk") return [];

  const out = [];
  const paths = Array.isArray(target.paths) ? target.paths : [];
  for (let i = 0; i < paths.length; i++) {
    const path = normalizeDirPathValue(paths[i]);
    if (path) out.push({ kind: "dir", path });
  }
  const entries = Array.isArray(target.entries) ? target.entries : [];
  for (let i = 0; i < entries.length; i++) {
    const item = labelTargetForTagEntry(entries[i]);
    // A special container has no label membership of its own. If one appears
    // in a mixed selection, no membership can be common to every selected item.
    if (!item) return [];
    out.push(item);
  }
  return out;
}

// Apply a tag delta to many folders at once: strip `removeTags`, add `addTags`,
// leaving each folder's reserved tags and its own unique user tags intact.
function metaApplyBulkUserTagDiff(paths, removeTags, addTags) {
  const remove = new Set(normalizeTagList(removeTags));
  const add = normalizeTagList(addTags).filter((t) => !isReservedFolderTag(t));
  const list = Array.from(
    new Set((paths || []).map((p) => String(p || "")).filter(Boolean)),
  );
  if (!list.length || (!remove.size && !add.length)) return false;

  let changed = false;
  const refused = new Set();
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const existing = metaGetTags(p);
    const reserved = existing.filter((t) => isReservedFolderTag(t));
    const curUser = existing.filter((t) => !isReservedFolderTag(t));
    const nextUser = normalizeTagList(
      curUser
        .filter((t) => !remove.has(t))
        .concat(filterLockedTagsForPath(p, add, refused)),
    );
    const merged = normalizeTagList(reserved.concat(nextUser));
    const before = normalizeTagList(WS.meta.dirTags.get(p) || existing);
    if (before.length === merged.length && before.every((t, idx) => t === merged[idx]))
      continue;
    WS.meta.dirTags.set(p, merged);
    changed = true;
  }
  announceTagLockRefusals(refused);
  if (!changed) return false;

  metaMarkDirty(META_DOC_IDS.tags);
  invalidateDirMetricsCaches();
  TAG_EDIT_PATH = null;
  syncFavoritesUi();
  syncHiddenUi();
  syncTagUiForCurrentDir();
  rebuildDirectoriesEntries();
  WS.nav.selectedIndex = findNearestSelectableIndex(WS.nav.selectedIndex, 1);
  preserveActivePreviewTargetDuringDirectoriesRefresh();
  renderDirectoriesPane(true);
  renderPreviewPane(false, true);
  syncButtons();
  kickVideoThumbsForPreview();
  kickImageThumbsForPreview();
  metaScheduleSave();
  return true;
}

// "Name added to Favorites in Parent", or "N items added to Favorites in
// Parent" for several. Favorites is per folder, so the folder named is the one
// whose Favorites the items now appear in.
function announceFavoritesChange(paths, verb) {
  const list = (Array.isArray(paths) ? paths : [])
    .map((path) => String(path || ""))
    .filter(Boolean);
  if (!list.length) return;
  const first = WS.dirByPath.get(list[0]) || null;
  const parent = first?.parent || WS.root || null;
  const parentName = parent ? dirDisplayName(parent) : "";
  const subject =
    list.length === 1
      ? first
        ? dirDisplayName(first)
        : list[0].split("/").pop()
      : `${list.length} items`;
  showStatusMessage(`${subject} ${verb} Favorites in ${parentName}`);
}

function announceFavoritesAdded(paths) {
  announceFavoritesChange(paths, "added to");
}

// The mirror of announceFavoritesAdded: "Name removed from Favorites in Parent".
function announceFavoritesRemoved(paths) {
  announceFavoritesChange(paths, "removed from");
}

function metaSetFavoriteBulk(paths, enable) {
  const list = Array.isArray(paths) ? paths : Array.from(paths || []);
  if (!list.length) return false;
  const target = !!enable;
  let changed = false;
  const added = [];
  const removed = [];
  for (let i = 0; i < list.length; i++) {
    const p = String(list[i] || "");
    if (!p) continue;
    const tags = metaGetTags(p);
    const has = tags.includes(FAVORITE_TAG);
    if (target === has) continue;
    const next = target
      ? [FAVORITE_TAG].concat(tags.filter((t) => t !== FAVORITE_TAG))
      : tags.filter((t) => t !== FAVORITE_TAG);
    WS.meta.dirTags.set(p, normalizeTagList(next));
    changed = true;
    if (target) added.push(p);
    else removed.push(p);
  }
  if (!changed) return false;
  const layout = capturePreviewGridLayout();
  metaMarkDirty(META_DOC_IDS.tags);
  invalidateDirMetricsCaches();
  syncFavoritesUi();
  rebuildDirectoriesEntries();
  WS.nav.selectedIndex = findNearestSelectableIndex(WS.nav.selectedIndex, 1);
  preserveActivePreviewTargetDuringDirectoriesRefresh();
  renderDirectoriesPane(true);
  renderPreviewPane(false, true);
  settlePreviewGridLayout(layout);
  syncButtons();
  kickVideoThumbsForPreview();
  kickImageThumbsForPreview();
  announceFavoritesAdded(added);
  announceFavoritesRemoved(removed);
  return true;
}

// Hiding a folder puts it away: it keeps its place, stops loading, and cannot
// be opened until it is unhidden (library/storage.js).
function metaToggleHidden(path) {
  const p = normalizeDirPathValue(path);
  if (!p) return;
  return setStorageStateForFolderPaths([p], !folderPathHasOwnHiddenMark(p));
}

function metaSetHiddenBulk(paths, enable) {
  const list = Array.isArray(paths) ? paths : Array.from(paths || []);
  if (!list.length) return;
  return setStorageStateForFolderPaths(list, !!enable);
}

// The folder's own Hidden mark.
function folderPathHasOwnHiddenMark(path) {
  return metaGetTags(normalizeDirPathValue(path)).includes(STORAGE_TAG);
}

// Hidden folders are left out of the scan, so a change to which folders are
// hidden rebuilds the library, from the last reading of it: only a folder
// being unhidden is read from disk. Undo's steps survive it: no folder moved.
async function rebuildAfterHiddenChange() {
  if (HIDDEN_FOLDERS_ARE_LOADED) {
    // Everything is loaded already: a change of mark is a redraw.
    try {
      invalidateHiddenVisibilityState();
    } catch {}
    refreshAfterTagMetadataChange();
    if (navigateOutOfStorageIfHidden()) {
      renderDirectoriesPane(true);
      renderPreviewPane(true, true);
      syncButtons();
    } else if (!hiddenContentVisibleInCurrentView()) {
      // The folder you are in went out of view: step up to the nearest folder
      // still in view, as leaving a folder would.
      let node = WS.nav.dirNode;
      while (node && node !== WS.root && isDirOrAncestorHidden(node)) node = node.parent;
      if (node && node !== WS.nav.dirNode) await navigateToDirectory(node);
    }
    return true;
  }
  await persistDirtyMetadataNow();
  const rebuild = () => rebuildWorkspaceAfterStorageStateChange();
  const rebuilt =
    typeof undoKeepingSteps === "function" ? await undoKeepingSteps(rebuild) : await rebuild();
  if (!rebuilt) return false;
  if (navigateOutOfStorageIfHidden()) {
    renderDirectoriesPane(true);
    renderPreviewPane(true, true);
    syncButtons();
    kickVideoThumbsForPreview();
    kickImageThumbsForPreview();
  }
  return true;
}

async function rebuildWorkspaceAfterStorageStateChange() {
  if (WS.meta.storageMode === "fs" && WS.meta.fsRootHandle) {
    await buildWorkspaceFromDirectoryHandle(WS.meta.fsRootHandle, {
      reuseLastReading: true,
    });
    return true;
  }
  showStatusMessage("Refresh the app (Tab menu, last row) to see the change.");
  return false;
}

async function setStorageStateForFolderPaths(paths, enable) {
  const list = collapseNestedFolderPaths(paths).filter(Boolean);
  if (!list.length) {
    showStatusMessage("No folders selected.");
    return false;
  }
  if (enable && list.some((path) => isPathInsideInternalTrash(path))) {
    showStatusMessage(
      "Put items back from the Trash before hiding them.",
    );
    return false;
  }
  // The views redraw next (or, with HIDDEN_FOLDERS_ARE_LOADED off, the
  // library reloads); the menu that asked for this must not sit there rebuilt
  // around the now-hidden selection.
  try {
    allowMenuClose();
    closeActionMenus();
  } catch {}
  let changedCount = 0;
  for (let i = 0; i < list.length; i++) {
    const path = normalizeDirPathValue(list[i]);
    if (!path) continue;
    const tags = metaGetTags(path);
    const has = folderPathHasOwnHiddenMark(path);
    if (!!enable === has) continue;
    const rest = tags.filter((t) => t !== STORAGE_TAG);
    const next = enable ? [STORAGE_TAG].concat(rest) : rest;
    if (enable) rememberStoredFolderThumb(path);
    else WS.meta.storedThumbByPath.delete(path);
    forgetHiddenFolderCheckOut(path);
    if (metaSetTagsForPath(path, next)) changedCount++;
  }
  if (!changedCount) {
    showStatusMessage(
      enable ? "Already hidden." : "Not hidden.",
    );
    return true;
  }
  // One undo step (features/undo.js): taken now, before the rebuild, which
  // keeps the steps it would otherwise forget.
  if (typeof undoSettleNow === "function") undoSettleNow(enable ? "Hide" : "Unhide");
  if (!(await rebuildAfterHiddenChange())) return false;
  showStatusMessage(
    `${enable ? "Hid" : "Unhid"} ${changedCount} folder${changedCount === 1 ? "" : "s"}.`,
  );
  return true;
}
