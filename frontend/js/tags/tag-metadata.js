/* Tag metadata
   Tag names and lists, Favorites and Hidden. */

function normalizeTag(t) {
  const s = String(t || "")
    .trim()
    .toLowerCase();
  return s;
}

function normalizeTagList(list) {
  const out = [];
  const seen = new Set();
  const arr = Array.isArray(list) ? list : [];
  for (let i = 0; i < arr.length; i++) {
    const t = normalizeTag(arr[i]);
    if (!t) continue;
    if (seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

function isReservedFolderTag(tag) {
  const t = String(tag || "");
  return t === FAVORITE_TAG || t === STORAGE_TAG;
}

function normalizeTagsFromText(text) {
  const raw = String(text || "");
  if (!raw.trim()) return [];
  const parts = raw.split(",").map((s) => normalizeTag(s));
  return normalizeTagList(parts);
}

function arraysEqual(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function metaSetTagsForPath(path, tags) {
  const p = normalizeDirPathValue(path);
  if (!WS.meta) return false;
  const next = normalizeTagList(tags).filter(
    (t) => !isInternalTagName(t),
  );
  const current = metaGetTags(p);
  if (arraysEqual(current, next)) return false;
  const loaded = !!(WS.dirByPath && WS.dirByPath.has(p));
  if (loaded || p === "") {
    if (next.length) WS.meta.dirTags.set(p, next);
    else WS.meta.dirTags.delete(p);
    if (WS.meta.pendingTagsByPath) WS.meta.pendingTagsByPath.delete(p);
  } else {
    if (next.length) WS.meta.pendingTagsByPath.set(p, next);
    else WS.meta.pendingTagsByPath.delete(p);
    if (WS.meta.dirTags) WS.meta.dirTags.delete(p);
  }
  metaTrackDirtyDocIds([META_DOC_IDS.tags]);
  invalidateDirMetricsCaches();
  return true;
}

function metaWriteUserTags(path, userTags) {
  const p = String(path || "");
  const existing = metaGetTags(p);
  const preserved = existing.filter((t) => isReservedFolderTag(t));
  const refused = new Set();
  const normalized = filterLockedTagsForPath(
    p,
    normalizeTagList(userTags).filter((t) => !isReservedFolderTag(t)),
    refused,
  );
  announceTagLockRefusals(refused);
  const merged = preserved.slice();
  for (const tag of normalized) {
    if (!tag) continue;
    if (merged.includes(tag)) continue;
    merged.push(tag);
  }
  return metaSetTagsForPath(p, merged);
}

function metaGetTags(path) {
  const p = String(path || "");
  const direct = WS.meta.dirTags.get(p);
  if (Array.isArray(direct)) return direct.slice();
  const pending =
    WS.meta && WS.meta.pendingTagsByPath
      ? WS.meta.pendingTagsByPath.get(p)
      : null;
  return Array.isArray(pending) ? pending.slice() : [];
}

function metaGetUserTags(path) {
  const tags = metaGetTags(path);
  return tags.filter((t) => !isReservedFolderTag(t));
}

// Hidden, the way a folder is put away now: it keeps its place, is left out of
// every scan and cannot be opened. STORAGE_TAG is its mark (the name is from
// when this was called Storage).
function metaHasStorage(path) {
  const tags = metaGetTags(path);
  return tags.includes(STORAGE_TAG);
}

function metaHasFavorite(path) {
  const tags = metaGetTags(path);
  return tags.includes(FAVORITE_TAG);
}

function pathIsFavoriteFolder(path) {
  const normalized = normalizeDirPathValue(path);
  return metaHasFavorite(normalized);
}

function hiddenTagScopePathForDirPath(path) {
  const normalized = normalizeDirPathValue(path);
  if (!normalized) return "";
  const node = WS.dirByPath ? WS.dirByPath.get(normalized) : null;
  if (node && node.parent) return String(node.parent.path || "");
  const slashIndex = normalized.lastIndexOf("/");
  return slashIndex >= 0 ? normalized.slice(0, slashIndex) : "";
}

function hiddenTagKeyForTag(tagName, scopePath = null) {
  return tagThumbnailKeyForTag(tagName, scopePath);
}

function hiddenContentVisibleInCurrentView() {
  return !!(
    WS.view.hiddenMode ||
    showHiddenFolderEnabled() ||
    (isViewingTagFolder() && WS.view.tagFolderActiveMode === "hidden")
  );
}

// A Tag is hidden when it is, or when any Tag holding it is.
function tagIsEffectivelyHidden(tagName, scopePath = null, ancestry = null) {
  const tag = normalizeTag(tagName);
  if (!tag) return false;
  if (metaHasHiddenTagByKey(hiddenTagKeyForTag(tag))) return true;
  const visited = ancestry instanceof Set ? ancestry : new Set();
  if (visited.has(tag)) return false;
  visited.add(tag);
  const parents =
    WS.meta && WS.meta.tagParents instanceof Map ? WS.meta.tagParents.get(tag) : null;
  for (const parent of parents || []) {
    if (tagIsEffectivelyHidden(parent, null, visited)) return true;
  }
  return false;
}

function hiddenTagKeyForEntry(entry) {
  if (!entry || entry.kind !== "tag" || entry.special || entry.placeholder)
    return "";
  const tag = normalizeTag(entry.tag || "");
  return tag ? hiddenTagKeyForTag(tag, String(entry.originPath || "")) : "";
}

// A folder is hidden when it carries its own Hidden mark, or any of its Tags
// is hidden -- directly or through a Tag that holds it.
function metaHasHidden(path) {
  const normalizedPath = normalizeDirPathValue(path);
  if (metaHasStorage(normalizedPath)) return true;
  if (!normalizedPath || !TAGS_CAN_BE_HIDDEN) return false;
  if (!(WS.meta && WS.meta.hiddenTagKeys && WS.meta.hiddenTagKeys.size)) return false;
  const userTags = metaGetUserTags(normalizedPath);
  for (let i = 0; i < userTags.length; i++) {
    if (tagIsEffectivelyHidden(userTags[i])) return true;
  }
  return false;
}
