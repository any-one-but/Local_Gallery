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

function catalogAspectFilteredCount(counts, aspect) {
  if (!counts || typeof counts !== "object") return 0;
  const wanted = Math.max(0, Number(counts[aspect]) || 0);
  const unknown = Math.max(0, Number(counts.unknown) || 0);
  // Record-level filtering deliberately keeps unknown aspect-ratio files visible
  // until they are measured. Folder/catalog summaries must obey the same rule,
  // otherwise folders can falsely collapse to "empty" under an aspect filter.
  return wanted + unknown;
}

function catalogSummaryFileCountForFilter(summary, filterMode = "all", aspectMode = "all") {
  if (!summary) return -1;
  const mode = String(filterMode || "all");
  const aspect = normalizeAspectRatioFilterMode(aspectMode);
  if (aspect !== "all") {
    if (mode === "images" || mode === "videos" || mode === "text") {
      const mediaAspect =
        summary.recursiveMediaAspectCounts &&
        typeof summary.recursiveMediaAspectCounts === "object"
          ? summary.recursiveMediaAspectCounts[mode]
          : null;
      return catalogAspectFilteredCount(mediaAspect, aspect);
    }
    const aspectCounts =
      summary.recursiveAspectCounts && typeof summary.recursiveAspectCounts === "object"
        ? summary.recursiveAspectCounts
        : null;
    return catalogAspectFilteredCount(aspectCounts, aspect);
  }
  if (mode === "images")
    return catalogSummaryMediaBucketCountForTagFilter(summary, "images");
  if (mode === "videos")
    return catalogSummaryMediaBucketCountForTagFilter(summary, "videos");
  if (mode === "text")
    return catalogSummaryMediaBucketCountForTagFilter(summary, "text");
  return Math.max(0, Number(summary.recursiveFileCount) || 0);
}

function catalogSummaryFileCountForCurrentFilters(summary) {
  if (!summary) return -1;
  return catalogSummaryFileCountForFilter(
    summary,
    WS.view && WS.view.filterMode,
    WS.view && WS.view.aspectRatioFilterMode,
  );
}

function catalogAspectCountsTotal(counts) {
  if (!counts || typeof counts !== "object") return 0;
  return ["portrait", "square", "landscape", "unknown"].reduce(
    (total, key) => total + Math.max(0, Number(counts[key]) || 0),
    0,
  );
}

function catalogSummaryMediaBucketCountForTagFilter(summary, mediaBucket, allowedAspects = null) {
  if (!summary) return 0;
  const bucket = normalizeMediaTypeStorageType(mediaBucket);
  if (!bucket) return 0;
  if (
    bucket === "text" &&
    Object.prototype.hasOwnProperty.call(summary, "recursiveTextCount") &&
    !(Array.isArray(allowedAspects) && allowedAspects.length)
  ) {
    return Math.max(0, Number(summary.recursiveTextCount) || 0);
  }
  if (
    bucket === "text" &&
    !Object.prototype.hasOwnProperty.call(summary, "recursiveTextCount")
  ) {
    // Catalog schema 1 counted Markdown inside recursiveImageCount, but its
    // media-aspect buckets still separated real images and videos. Derive the
    // missing text total so existing catalogs gain Text filtering without a
    // costly full workspace reindex.
    const mediaCounts = summary.recursiveMediaAspectCounts || {};
    const imageCount = catalogAspectCountsTotal(mediaCounts.images);
    const videoCount = catalogAspectCountsTotal(mediaCounts.videos);
    return Math.max(
      0,
      Math.max(0, Number(summary.recursiveFileCount) || 0) -
        imageCount -
        videoCount,
    );
  }
  const mediaAspectCounts =
    summary.recursiveMediaAspectCounts &&
    typeof summary.recursiveMediaAspectCounts === "object"
      ? summary.recursiveMediaAspectCounts[bucket]
      : null;
  if (mediaAspectCounts && typeof mediaAspectCounts === "object") {
    const allowed = Array.isArray(allowedAspects) && allowedAspects.length
      ? allowedAspects
      : ["portrait", "square", "landscape"];
    let count = Math.max(0, Number(mediaAspectCounts.unknown) || 0);
    for (let i = 0; i < allowed.length; i++) {
      count += Math.max(0, Number(mediaAspectCounts[allowed[i]]) || 0);
    }
    return count;
  }
  if (bucket === "videos") return Math.max(0, Number(summary.recursiveVideoCount) || 0);
  if (bucket === "text") return Math.max(0, Number(summary.recursiveTextCount) || 0);
  return Math.max(0, Number(summary.recursiveImageCount) || 0);
}

function catalogSummaryMediaBucketsForGlobalFilterMode(filterMode) {
  const mode = String(filterMode || "all");
  if (mode === "videos") return ["videos"];
  if (mode === "images") return ["images"];
  if (mode === "text") return ["text"];
  return ["images", "videos", "text"];
}

function catalogSummaryFileCountForCurrentAndTagMediaFilters(summary, filterValue) {
  if (!summary) return -1;
  const hidden = normalizeTagMediaFilterValue(filterValue);
  if (!hidden.length) return catalogSummaryFileCountForCurrentFilters(summary);
  const buckets = catalogSummaryMediaBucketsForGlobalFilterMode(
    WS.view && WS.view.filterMode,
  ).filter((bucket) => !hidden.includes(bucket));
  if (!buckets.length) return 0;
  const aspectMode = WS.view && WS.view.aspectRatioFilterMode;
  let total = 0;
  for (let i = 0; i < buckets.length; i++) {
    const count = catalogSummaryFileCountForFilter(
      summary,
      buckets[i],
      aspectMode,
    );
    if (count < 0) return -1;
    total += count;
  }
  return total;
}

function catalogSummaryHasVisibleRecordForTagEntry(summary, entry, dirNode = null) {
  if (!summary) return null;
  return (
    catalogSummaryFileCountForCurrentAndTagMediaFilters(
      summary,
      combineTagMediaFilterValues(
        nearestFolderMediaFilterForPath(String(dirNode?.path || "")),
        effectiveTagMediaFilterForEntry(entry),
      ),
    ) > 0
  );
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

function dirItemCount(node) {
  if (!node) return 0;
  const filterKey = effectiveFilterCacheKey();
  const contextualFilter = contextualTagMediaFilterForDirPath(
    String(node.path || ""),
  );
  // Files held by an Exclusive Tag with an override depend on where you are
  // looking from, which neither the catalog summary nor the cache can know.
  const claimed = dirPathHasExclusiveFileClaims(String(node.path || ""));
  const summary = claimed ? null : getCatalogSummaryForNode(node);
  const summaryCount = contextualFilter.length
    ? catalogSummaryFileCountForCurrentAndTagMediaFilters(
        summary,
        contextualFilter,
      )
    : catalogSummaryFileCountForCurrentFilters(summary);
  if (summaryCount >= 0) return summaryCount;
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

function dirCanAppearUnderCurrentContentFilters(dirNode) {
  if (!dirNode || dirNode.type !== "dir") return false;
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
  return !!(isStorageStubDirNode(dirNode) && !getCatalogSummaryForNode(dirNode));
}
