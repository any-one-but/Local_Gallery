/* File order
   The order files show in a folder: name order, or the folder's container
   sort when one is set. */

function escapeHtml(s) {
  return String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;",
      })[c],
  );
}

// A folder's own files in display order, filtered as they are shown here. One
// drawing pass asks for the same folders many times (a card's picture, its
// parent's, the Tag around them), so a folder's list is kept for the rest of
// the current task, beside the counts (DIR_ITEM_COUNT_PASS_CACHE: keyed by the
// filter and where you are looking from, cleared by any metadata change and
// by the few places that change a folder's files in memory).
function getOrderedFileIdsForDir(dirNode, includeChildren = false) {
  const node = canonicalDirNodeForActiveState(dirNode) || dirNode;
  if (!node) return [];
  if (includeChildren) return orderedFileIdsForDirUncached(node, true);
  const pass = dirItemCountPassCache();
  const key = `files@@${effectiveFilterCacheKey()}@@${dirItemCountViewKey()}@@${String(node.path || "")}`;
  let ids = pass.get(key);
  if (!ids) {
    ids = orderedFileIdsForDirUncached(node, false);
    pass.set(key, ids);
  }
  return ids.slice();
}

function orderedFileIdsForDirUncached(dirNode, includeChildren = false) {
  dirNode = canonicalDirNodeForActiveState(dirNode) || dirNode;
  if (!dirNode) return [];
  let ids = [];
  const containerSortMode = effectiveContainerSortModeForDir(dirNode);

  if (containerSortMode) {
    ids = dirNode.childrenFiles.slice();
    ids.sort((a, b) => {
      const recordA = WS.fileById.get(a);
      const recordB = WS.fileById.get(b);
      if (containerSortMode === "size-desc") {
        const sizeA = Math.max(0, Number(recordA?.size) || 0);
        const sizeB = Math.max(0, Number(recordB?.size) || 0);
        if (sizeA !== sizeB) return sizeB - sizeA;
      }
      return compareIndexedNames(recordA?.name || "", recordB?.name || "");
    });
  } else {
    ids = dirNode.childrenFiles.slice();
    ids.sort((a, b) =>
      compareIndexedNames(
        WS.fileById.get(a)?.name || "",
        WS.fileById.get(b)?.name || "",
      ),
    );
  }

  const contextualTagFilter = contextualTagMediaFilterForDirPath(
    String(dirNode.path || ""),
  );
  ids = ids.filter((id) => {
    const rec = WS.fileById.get(id);
    if (!passesFilter(rec)) return false;
    return (
      !contextualTagFilter.length ||
      recordPassesTagMediaFilter(rec, contextualTagFilter)
    );
  });

  if (!includeChildren) return ids;

  for (const child of getChildDirsForNode(dirNode)) {
    const childIds = getOrderedFileIdsForDir(child, false);
    for (const id of childIds) ids.push(id);
  }

  return ids;
}

function isDirWithin(rootNode, childNode) {
  if (!rootNode || !childNode) return false;
  const rootPath = String(rootNode.path || "");
  let cur = childNode;
  while (cur) {
    if (cur === rootNode) return true;
    if (rootPath && String(cur.path || "") === rootPath) return true;
    cur = cur.parent;
  }
  return false;
}

