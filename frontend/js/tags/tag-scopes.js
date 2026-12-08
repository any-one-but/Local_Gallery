/* Tag scopes
   What a Tag view lists. */

function getUntaggedDirsForNode(dirNode) {
  if (!dirNode) return [];
  return getFastTagScopeModel(dirNode).untagged.slice();
}

function isViewingTagFolder() {
  return !!WS.view.tagFolderActiveMode;
}

function tagPerformanceModeValue(mode) {
  const value = String(mode || "").trim().toLowerCase();
  return value === "tag";
}

function isViewingPerformanceSensitiveTagFolder() {
  return !!(
    isViewingTagFolder() &&
    tagPerformanceModeValue(WS.view && WS.view.tagFolderActiveMode)
  );
}

function getVisibleChildDirsForTagEvaluation(dirNode) {
  if (!dirNode) return [];
  const base = sortDirsForDisplay(
    Array.isArray(dirNode.childrenDirs) ? dirNode.childrenDirs : [],
  )
    .filter((child) => child && child.type === "dir")
    .filter((child) => !isInternalTrashDirNode(child));
  if (isPathInsideInternalTrash(dirNode.path || "")) return base;
  const showHidden =
    WS.view.hiddenMode ||
    showHiddenFolderEnabled() ||
    (isViewingTagFolder() && WS.view.tagFolderActiveMode === "hidden");
  return showHidden
    ? base
    : base.filter((child) => !isDirOrAncestorHidden(child));
}

function dirHasVisibleRecordForTagEntry(dirNode, entry) {
  if (!dirNode || !entry || entry.kind !== "tag") return false;
  if (isStorageStubDirNode(dirNode)) return true;
  const dirPath = String(dirNode.path || "");
  const claimed = dirPathHasExclusiveFileClaims(dirPath);
  // With no Exclusive Tag holding files in or around the folder, which Tag
  // asks changes nothing but its media filter, so every Tag holding the same
  // folder shares one answer: after any Tag change the root's ~190 Tags each
  // walked their folders again, the same folders over and over.
  const entryKey = claimed
    ? tagEntryDerivedCacheKey(entry)
    : `any-tag@@${tagVisibleChildContextKey()}`;
  const folderMediaFilterKey = nearestFolderMediaFilterForPath(dirPath).join(",");
  const cacheKey = `${entryKey}@@${dirPath}@@${effectiveFilterCacheKey()}@@${String(
    effectiveTagMediaFilterForEntry(entry).join(","),
  )}@@folder:${folderMediaFilterKey}`;
  if (cacheKey && TAG_ENTRY_VISIBLE_RECORD_DIR_CACHE.has(cacheKey)) {
    return !!TAG_ENTRY_VISIBLE_RECORD_DIR_CACHE.get(cacheKey);
  }
  let visible = false;
  if (
    tagEntryVisibilityNeedsExactAspectScan(entry) ||
    claimed
  ) {
    const exactVisible = loadedDirHasVisibleRecordForTagEntry(dirNode, entry);
    if (exactVisible != null) {
      visible = !!exactVisible;
      if (cacheKey) TAG_ENTRY_VISIBLE_RECORD_DIR_CACHE.set(cacheKey, visible);
      return visible;
    }
  }
  const fileIds = Array.isArray(dirNode.childrenFiles)
    ? dirNode.childrenFiles
    : [];
  for (let i = 0; i < fileIds.length; i++) {
    const rec = WS.fileById.get(String(fileIds[i] || ""));
    if (rec && recordPassesTagEntryFilter(rec, entry)) {
      visible = true;
      break;
    }
  }
  if (!visible) {
    const childDirs = getVisibleChildDirsForTagEvaluation(dirNode);
    for (let i = 0; i < childDirs.length; i++) {
      if (dirHasVisibleRecordForTagEntry(childDirs[i], entry)) {
        visible = true;
        break;
      }
    }
  }
  if (cacheKey) TAG_ENTRY_VISIBLE_RECORD_DIR_CACHE.set(cacheKey, visible);
  return visible;
}

function filterTagEntryDirsByVisibleRecords(nodes, entry) {
  const list = Array.isArray(nodes) ? nodes : [];
  if (!list.length) return [];
  const out = [];
  const seen = new Set();
  for (let i = 0; i < list.length; i++) {
    const node = list[i];
    const path = String(node?.path || "");
    if (!path || seen.has(path)) continue;
    if (!hiddenContentVisibleInCurrentView() && isDirOrAncestorHidden(node))
      continue;
    const realTag = !!(entry && entry.kind === "tag" && !entry.special);
    // Whether a folder with files held by an Exclusive Tag has anything to show
    // depends on the Tag asking, so only the Tag's own test can answer it (the
    // plain test reads the current location and is cached per Tag here).
    const claimed = realTag && dirPathHasExclusiveFileClaims(path);
    if (!claimed && !dirCanAppearUnderCurrentContentFilters(node))
      continue;
    if (
      realTag &&
      (claimed || !metaHasFolderMediaFilter(path)) &&
      !dirHasVisibleRecordForTagEntry(node, entry)
    )
      continue;
    seen.add(path);
    out.push(node);
  }
  const containerMode = tagContainerSortModeForEntry(entry);
  return containerMode ? sortDirsByMode(out, containerMode) : out;
}

function tagContainerSortModeForEntry(entry) {
  return metaGetTagContainerSortMode(tagThumbnailKeyForEntry(entry)) || "";
}

function sortDirsForTagEntryContainer(dirs, entry) {
  const mode = tagContainerSortModeForEntry(entry);
  return mode ? sortDirsByMode(dirs, mode) : dirs;
}

function fastTagScopeSortKey() {
  const mode = normalizeDirSortMode(WS.meta && WS.meta.dirSortMode);
  return ["fast-tag-scope", mode].join(":");
}

function fastDirSummaryForTagScope(node) {
  const path = String(node?.path || "");
  const recursiveFileCount = Math.max(0, Number(node?.recursiveFileCount) || Number(node?.recursiveItemCount) || 0);
  const recursiveSizeBytes = Math.max(0, Number(node?.recursiveSizeBytes) || 0);
  const score = Number(metaGetScore(path)) || 0;
  return {
    recursiveFileCount,
    recursiveSizeBytes,
    score,
    efficiency: score / Math.max(1, recursiveFileCount),
  };
}

function fastSortDirsForTagScope(dirs, key = "tag-scope") {
  const out = Array.isArray(dirs) ? dirs.slice() : [];
  if (out.length <= 1) return out;
  const mode = normalizeDirSortMode(WS.meta && WS.meta.dirSortMode);
  if (mode === "score" || mode === "efficiency" || mode === "size-desc" || mode === "count-recursive") {
    const summaryMemo = new Map();
    const getSummary = (node) => {
      const path = String(node?.path || "");
      if (!summaryMemo.has(path)) summaryMemo.set(path, fastDirSummaryForTagScope(node));
      return summaryMemo.get(path) || { recursiveFileCount: 0, recursiveSizeBytes: 0, score: 0, efficiency: 0 };
    };
    out.sort((a, b) => {
      const sa = getSummary(a);
      const sb = getSummary(b);
      let va = 0;
      let vb = 0;
      if (mode === "score") {
        va = sa.score;
        vb = sb.score;
      } else if (mode === "efficiency") {
        va = sa.efficiency;
        vb = sb.efficiency;
      } else if (mode === "size-desc") {
        va = sa.recursiveSizeBytes;
        vb = sb.recursiveSizeBytes;
      } else {
        va = sa.recursiveFileCount;
        vb = sb.recursiveFileCount;
      }
      if (va !== vb) return vb - va;
      if (mode === "efficiency") {
        const sizeDiff = (sa.recursiveSizeBytes || 0) - (sb.recursiveSizeBytes || 0);
        if (sizeDiff) return sizeDiff;
      }
      return byName(a, b);
    });
    return out;
  }
  out.sort(byName);
  return out;
}

function getFastTagScopeChildren(dirNode) {
  if (!dirNode) return [];
  const rawChildren = Array.isArray(dirNode.childrenDirs) ? dirNode.childrenDirs : [];
  const showHidden =
    WS.view.hiddenMode ||
    showHiddenFolderEnabled() ||
    (isViewingTagFolder() && WS.view.tagFolderActiveMode === "hidden");
  const children = [];
  for (let i = 0; i < rawChildren.length; i++) {
    const child = rawChildren[i];
    if (!child || child.type !== "dir") continue;
    if (isInternalTrashDirNode(child)) continue;
    if (dirNodeIsHiddenAlt(child)) continue;
    if (!showHidden && isDirOrAncestorHidden(child)) continue;
    children.push(child);
  }
  return fastSortDirsForTagScope(children, String(dirNode.path || "__root__"));
}

// Container mutation must use membership, not the currently rendered result.
// Media overrides can legitimately make a non-empty container look empty, and
// hidden members still need to be removable when the container itself is
// deleted. Keep this resolver free of media and hidden-visibility filtering.
function getRawTagScopeChildren(dirNode) {
  if (!dirNode) return [];
  return (Array.isArray(dirNode.childrenDirs) ? dirNode.childrenDirs : []).filter(
    (child) =>
      child &&
      child.type === "dir" &&
      !isInternalTrashDirNode(child) &&
      !dirNodeIsHiddenAlt(child),
  );
}

function getUnfilteredMembershipDirsForTagEntry(entry) {
  if (!entry || entry.kind !== "tag") return [];
  if (!entry.special) {
    const tag = normalizeTag(entry.tag || "");
    return tag ? tagMemberDirNodes(tag) : [];
  }
  if (entry.special === "storage")
    return getAllStorageDirNodes(normalizeDirPathValue(entry.originPath || ""));
  const originPath = normalizeDirPathValue(entry.originPath || "");
  const baseNode = WS.dirByPath.get(originPath) || WS.root;
  if (!baseNode) return [];
  const children = getRawTagScopeChildren(baseNode);
  if (entry.special === "favorites")
    return children.filter((child) => metaHasFavorite(child.path || ""));
  if (entry.special === "untagged")
    return children.filter((child) => !metaGetUserTags(child.path || "").length);
  if (entry.special === "hidden")
    return children.filter((child) => metaHasHidden(child.path || ""));
  return [];
}

function dirHasUnfilteredIndexedMedia(dirNode, visited = null) {
  if (!dirNode) return false;
  // A hidden folder is not loaded; it counts as holding something.
  if (isStorageStubDirNode(dirNode)) return true;
  const path = String(dirNode.path || "");
  const seen = visited instanceof Set ? visited : new Set();
  if (path && seen.has(path)) return false;
  if (path) seen.add(path);
  if (
    Array.isArray(dirNode.childrenFiles) &&
    dirNode.childrenFiles.length > 0
  )
    return true;
  if (Math.max(0, Number(dirNode.recursiveFileCount) || 0) > 0) return true;
  const children = Array.isArray(dirNode.childrenDirs)
    ? dirNode.childrenDirs
    : [];
  for (let i = 0; i < children.length; i++) {
    if (dirHasUnfilteredIndexedMedia(children[i], seen)) return true;
  }
  return false;
}

function tagHasUnfilteredContent(tagName, scopePath = "", ancestry = null) {
  const tag = normalizeTag(tagName);
  if (!tag) return false;
  const visited = ancestry instanceof Set ? ancestry : new Set();
  if (visited.has(tag)) return false;
  const nextVisited = new Set(visited);
  nextVisited.add(tag);
  const showHidden = hiddenContentVisibleInCurrentView();
  if (
    tagMemberDirNodes(tag).some(
      (node) =>
        (showHidden || !isDirOrAncestorHidden(node)) &&
        dirHasUnfilteredIndexedMedia(node),
    )
  )
    return true;
  for (const child of tagChildNames(tag)) {
    if (!showHidden && tagIsEffectivelyHidden(child)) continue;
    if (tagHasUnfilteredContent(child, "", nextVisited)) return true;
  }
  return false;
}

function getFastTagScopeModel(dirNode) {
  const path = String(dirNode?.path || "__root__");
  const cacheKey = [
    path,
    tagVisibleChildContextKey(),
    tagFolderEntryOptionContextKey(),
    fastTagScopeSortKey(),
  ].join("@@");
  if (TAG_SCOPE_MODEL_CACHE.has(cacheKey)) {
    return TAG_SCOPE_MODEL_CACHE.get(cacheKey) || {
      children: [],
      groups: new Map(),
      favorites: [],
      untagged: [],
      hidden: [],
      groupScores: new Map(),
      favoritesScore: 0,
      untaggedScore: 0,
      hiddenScore: 0,
    };
  }

  const children = getFastTagScopeChildren(dirNode);
  const groups = new Map();
  const favorites = [];
  const untagged = [];
  const hidden = [];
  // Aggregate scores accumulated in this same pass so tag rows can show a
  // score equal to the sum of their content's scores without a second sweep.
  const groupScores = new Map();
  let favoritesScore = 0;
  let untaggedScore = 0;
  let hiddenScore = 0;

  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    const childPath = String(child?.path || "");
    if (!childPath) continue;
    const childScore = Number(metaGetScore(childPath)) || 0;
    if (metaHasFavorite(childPath)) {
      favorites.push(child);
      favoritesScore += childScore;
    }
    if (metaHasHidden(childPath)) {
      hidden.push(child);
      hiddenScore += childScore;
    }
    const tags = metaGetUserTags(childPath);
    if (!tags.length) {
      untagged.push(child);
      untaggedScore += childScore;
    }
    const seenTags = new Set();
    for (let t = 0; t < tags.length; t++) {
      const tag = String(tags[t] || "");
      if (!tag || seenTags.has(tag)) continue;
      seenTags.add(tag);
      let list = groups.get(tag);
      if (!list) {
        list = [];
        groups.set(tag, list);
      }
      list.push(child);
      groupScores.set(tag, (groupScores.get(tag) || 0) + childScore);
    }
  }

  const model = {
    children,
    groups,
    favorites,
    untagged,
    hidden,
    groupScores,
    favoritesScore,
    untaggedScore,
    hiddenScore,
  };
  TAG_SCOPE_MODEL_CACHE.set(cacheKey, model);
  return model;
}


function buildBulkTagPlaceholderEntry() {
  if (!BULK_TAG_PLACEHOLDER) return null;
  const type =
    String(BULK_TAG_PLACEHOLDER.type || "") === "tagInTag" ? "tagInTag" : "tag";
  return {
    kind: "tag",
    label: BULK_TAG_PLACEHOLDER.label || "New tag",
    tag: "",
    count: BULK_TAG_PLACEHOLDER.count || 0,
    placeholder: true,
    placeholderType: type,
  };
}

/* ---------------------------------------------------------------------------
   The Tag model
   ---------------------------------------------------------------------------
   A folder carries Tag names (dirTags); a Tag can also hold other Tags
   (WS.meta.tagParents: child -> parents). A Tag's card sits in the deepest
   folder that is still at or above everything it holds: the parent folder of
   each member folder, and the folder where each member Tag sits. A Tag holding
   nothing that exists has no place and is not drawn anywhere -- its metadata is
   kept all the same.

   Exclusive (WS.meta.exclusiveTags) moves content rather than copying it: the
   Tag's folders leave their real parent's listing and its member Tags leave the
   folder they would otherwise sit in -- unless the Tag also has a media type
   override, in which case only the files passing it move (fileClaimsByFolder).
   Placement ignores Exclusive, so switching
   it never moves the Tag itself. Neither hidden state nor the content filters
   affect placement either; they decide what is drawn, not where. */

function tagModelParentPath(path) {
  const p = normalizeDirPathValue(path);
  const i = p.lastIndexOf("/");
  return i >= 0 ? p.slice(0, i) : "";
}

function tagModelCommonPath(a, b) {
  if (a === b) return a;
  const as = a ? a.split("/") : [];
  const bs = b ? b.split("/") : [];
  const out = [];
  for (let i = 0; i < as.length && i < bs.length; i++) {
    if (as[i] !== bs[i]) break;
    out.push(as[i]);
  }
  return out.join("/");
}

// A member folder counts toward placement only while it is really there.
function tagModelFolderExists(path) {
  const p = normalizeDirPathValue(path);
  if (!p || isPathInsideInternalTrash(p)) return false;
  const node = WS.dirByPath ? WS.dirByPath.get(p) : null;
  if (node) return !node.isMissingPlaceholder && !dirNodeIsHiddenAlt(node);
  // A hidden folder the last scan found on disk (and left unloaded).
  return hiddenFolderIsOnDisk(p);
}
