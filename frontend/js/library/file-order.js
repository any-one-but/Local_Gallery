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

function getOrderedFileIdsForDir(dirNode, includeChildren = false) {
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

