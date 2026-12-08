/* Filters
   Sorting for display and passesFilter. */

function recordPassesTagMediaFilter(rec, filterValue) {
  if (!rec) return false;
  const hiddenTypes = normalizeTagMediaFilterValue(filterValue);
  if (!hiddenTypes.length) return true;
  const recordType = recordMediaFilterType(rec);
  if (recordType && hiddenTypes.includes(recordType)) return false;
  return true;
}

function effectiveFilterCacheKey() {
  const aspectMode = normalizeAspectRatioFilterMode(
    WS.view && WS.view.aspectRatioFilterMode,
  );
  return `global:${String(WS?.view?.filterMode || "all")}|aspect:${aspectMode}`;
}

function sortDirsByMode(dirs, requestedMode) {
  const out = Array.isArray(dirs) ? dirs.slice() : [];
  const sortMode = normalizeDirSortMode(requestedMode);
  if (sortMode === "score") {
    out.sort((a, b) => {
      const sa = metaGetScore(a?.path || "");
      const sb = metaGetScore(b?.path || "");
      if (sa !== sb) return sb - sa;
      return byName(a, b);
    });
    return out;
  }

  if (
    sortMode === "efficiency" ||
    sortMode === "size-desc" ||
    sortMode === "count-recursive"
  ) {
    const metrics = buildDirSortMetrics();
    out.sort((a, b) => {
      const pathA = String(a?.path || "");
      const pathB = String(b?.path || "");

      let va = 0;
      let vb = 0;
      if (sortMode === "efficiency") {
        va = metrics.efficiencyByPath.get(pathA) || 0;
        vb = metrics.efficiencyByPath.get(pathB) || 0;
      } else if (sortMode === "size-desc") {
        va = metrics.sizeByPath.get(pathA) || 0;
        vb = metrics.sizeByPath.get(pathB) || 0;
      } else {
        va = metrics.recursiveCountByPath.get(pathA) || 0;
        vb = metrics.recursiveCountByPath.get(pathB) || 0;
      }

      if (va !== vb) return vb - va;
      if (sortMode === "efficiency") {
        const sizeA = metrics.sizeByPath.get(pathA) || 0;
        const sizeB = metrics.sizeByPath.get(pathB) || 0;
        if (sizeA !== sizeB) return sizeA - sizeB;
      }
      return byName(a, b);
    });
    return out;
  }

  out.sort(byName);
  return out;
}

function sortDirsForDisplay(dirs) {
  const out = Array.isArray(dirs) ? dirs.slice() : [];
  const parentNode = out.length ? out[0]?.parent || null : null;
  const containerSortMode = effectiveContainerSortModeForDir(parentNode);
  return sortDirsByMode(
    out,
    containerSortMode || normalizeDirSortMode(WS.meta.dirSortMode),
  );
}

function sortDirCollectionForDisplay(dirs, key = "collection") {
  const out = Array.isArray(dirs) ? dirs.slice() : [];
  return sortDirsByMode(out, normalizeDirSortMode(WS.meta.dirSortMode));
}

// Scores changed: anything keyed on them (Certified fresh) looks again.
// `var`: read from functions that can run before this line.
var SCORE_REVISION = 0;
function bumpScoreRevision() {
  SCORE_REVISION++;
  refreshCertifiedFreshAfterScoreChange();
}

function passesFilter(rec, allowTags = null) {
  if (!rec) return false;
  if (fileRecordIsInactiveAltSource(rec)) return false;
  const m = WS.view && WS.view.filterMode;
  let mediaPass = true;
  if (m === "images") mediaPass = rec.type === "image";
  else if (m === "videos") mediaPass = rec.type === "video";
  else if (m === "text") mediaPass = rec.type === "markdown";
  if (!mediaPass) return false;
  if (!recordPassesAspectRatioFilter(rec)) return false;
  return !recordIsHeldByExclusiveFileTag(rec, allowTags);
}

function tagEntryVisibilityNeedsExactAspectScan(entry) {
  return false;
}

function loadedDirHasVisibleRecordForTagEntry(dirNode, entry) {
  if (!dirNode || !entry || entry.kind !== "tag") return null;
  if (dirNode.loadState !== "loaded") return null;
  const fileIds = Array.isArray(dirNode.childrenFiles)
    ? dirNode.childrenFiles
    : [];
  for (let i = 0; i < fileIds.length; i++) {
    const rec = WS.fileById.get(String(fileIds[i] || ""));
    if (rec && recordPassesTagEntryFilter(rec, entry)) return true;
  }
  const children = getVisibleChildDirsForTagEvaluation(dirNode);
  for (let i = 0; i < children.length; i++) {
    const childResult = loadedDirHasVisibleRecordForTagEntry(children[i], entry);
    if (childResult === true) return true;
    if (childResult == null) return null;
  }
  return false;
}

/* One drawing pass asks for the same folder counts many times over (a card
   counts its folder, its parent's card counts it again, the Tag around them
   counts it a third time). Counts that depend on where you are looking from
   cannot go in DIR_ITEM_COUNT_CACHE, so they are kept here for the rest of the
   current task only, keyed by where you are looking from. Any change to the
   library's metadata clears it (invalidateDirMetricsCaches). */
const DIR_ITEM_COUNT_PASS_CACHE = new Map();
let DIR_ITEM_COUNT_PASS_ARMED = false;

function clearDirItemCountPassCache() {
  DIR_ITEM_COUNT_PASS_CACHE.clear();
}

function dirItemCountViewKey() {
  const view = WS.view || {};
  const stack = Array.isArray(view.tagNavStack) ? view.tagNavStack : [];
  let key = `${WS.nav?.dirNode?.path || ""}|${view.tagFolderActiveMode || ""}|${
    view.tagFolderActiveTag || ""
  }|${view.tagFolderOriginPath || ""}|${hiddenContentVisibleInCurrentView() ? 1 : 0}`;
  for (let i = 0; i < stack.length; i++) {
    const f = stack[i];
    if (f) key += `|${f.type || ""}:${f.mode || ""}:${f.tag || ""}:${f.originPath || ""}:${f.baseDirPath || ""}`;
  }
  return key;
}

function dirItemCountPassCache() {
  if (!DIR_ITEM_COUNT_PASS_ARMED) {
    DIR_ITEM_COUNT_PASS_ARMED = true;
    queueMicrotask(() => {
      DIR_ITEM_COUNT_PASS_ARMED = false;
      DIR_ITEM_COUNT_PASS_CACHE.clear();
    });
  }
  return DIR_ITEM_COUNT_PASS_CACHE;
}

function dirItemCount(node) {
  if (!node) return 0;
  const pass = dirItemCountPassCache();
  const passKey = `${effectiveFilterCacheKey()}@@${dirItemCountViewKey()}@@${String(node.path || "")}`;
  if (pass.has(passKey)) return pass.get(passKey);
  const count = dirItemCountUncached(node);
  pass.set(passKey, count);
  return count;
}

function dirItemCountUncached(node) {
  const filterKey = effectiveFilterCacheKey();
  const contextualFilter = contextualTagMediaFilterForDirPath(
    String(node.path || ""),
  );
  // Files held by an Exclusive Tag with an override depend on where you are
  // looking from, which the cache cannot know.
  const claimed = dirPathHasExclusiveFileClaims(String(node.path || ""));
  if (
    !claimed &&
    filterKey === "global:all" &&
    ensureDirectoryDerivedIndex() &&
    Number.isFinite(Number(node.recursiveFileCount))
  ) {
    return Math.max(0, Number(node.recursiveFileCount) || 0);
  }
  if (DIR_ITEM_COUNT_CACHE_FILTER_MODE !== filterKey) {
    DIR_ITEM_COUNT_CACHE_FILTER_MODE = filterKey;
    DIR_ITEM_COUNT_CACHE.clear();
  }
  const pathKey = String(node.path || "");
  // The item-count cache is keyed only by the global filter, so it cannot hold a
  // contextual tag-filtered count without going stale when the tag filter
  // changes. Skip the cache entirely while a contextual filter is active.
  if (
    !contextualFilter.length &&
    !claimed &&
    DIR_ITEM_COUNT_CACHE.has(pathKey)
  )
    return DIR_ITEM_COUNT_CACHE.get(pathKey) || 0;
  let c = 0;
  for (const id of node.childrenFiles) {
    const rec = WS.fileById.get(id);
    if (!passesFilter(rec)) continue;
    if (
      contextualFilter.length &&
      !recordPassesTagMediaFilter(rec, contextualFilter)
    )
      continue;
    c++;
  }
  for (const d of node.childrenDirs) c += dirItemCount(d);
  if (!contextualFilter.length && !claimed)
    DIR_ITEM_COUNT_CACHE.set(pathKey, c);
  return c;
}

// Asked of each folder once per Tag holding it (the root's Tags ask ~90,000
// times after any Tag change), so the answer is kept per folder for the rest
// of the current piece of work, under the same filter and view as its count.
function dirCanAppearUnderCurrentContentFilters(dirNode) {
  if (!dirNode || dirNode.type !== "dir") return false;
  const pass = dirItemCountPassCache();
  const memoKey = `canAppear@@${effectiveFilterCacheKey()}@@${dirItemCountViewKey()}`;
  let memo = pass.get(memoKey);
  if (!memo) {
    memo = new Map();
    pass.set(memoKey, memo);
  }
  let out = memo.get(dirNode);
  if (out === undefined) {
    out = dirCanAppearUnderCurrentContentFiltersUncached(dirNode);
    memo.set(dirNode, out);
  }
  return out;
}

function dirCanAppearUnderCurrentContentFiltersUncached(dirNode) {
  // A hidden folder is not loaded, so nothing about its media is known.
  if (isStorageStubDirNode(dirNode)) return true;
  if (dirNode.isMissingPlaceholder) return true;
  if (dirNode.altVariants) return true;
  const hasMissingChild =
    (Array.isArray(dirNode.childrenDirs) &&
      dirNode.childrenDirs.some((child) => child && child.isMissingPlaceholder)) ||
    (Array.isArray(dirNode.childrenFiles) &&
      dirNode.childrenFiles.some((id) => {
        const rec = WS.fileById.get(id);
        return !!(rec && rec.isMissingPlaceholder);
      }));
  if (hasMissingChild) return true;
  if (metaHasFolderMediaFilter(dirNode.path || "")) return true;
  if (dirItemCount(dirNode) > 0) return true;
  if (dirNode.fsHandle && dirNode.loadState !== "loaded") return true;
  return false;
}
