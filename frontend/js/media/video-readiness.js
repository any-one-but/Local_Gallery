/* Video readiness
   Preview file ids and waiting for a video to be ready. */

/* =========================================================
       Video thumbnails (lazy, low quality) for Preview Pane
       ========================================================= */

function getPreviewFileIdsForDir(dirNode, includeChildren = false) {
  dirNode = canonicalDirNodeForActiveState(dirNode) || dirNode;
  if (!dirNode) return [];
  if (
    !includeChildren &&
    previewUsesCurrentViewEntries(dirNode, { useCurrentViewEntries: true })
  ) {
    return getPreviewFolderAndFileEntries(dirNode, {
      includeFiles: true,
      useCurrentViewEntries: true,
    }).fileIds;
  }
  applySessionFileOrderForDir(dirNode);
  let ids = dirNode.childrenFiles.slice();
  if (!dirNode.preserveOrder)
    ids.sort((a, b) =>
      compareIndexedNames(
        WS.fileById.get(a)?.name || "",
        WS.fileById.get(b)?.name || "",
      ),
    );
  ids = randomOrderFileIds(dirNode, ids);
  const contextualTagFilter = contextualTagMediaFilterForDirPath(
    String(dirNode.path || ""),
  );
  const out = ids.filter((id) => {
    const rec = WS.fileById.get(id);
    if (!passesFilter(rec)) return false;
    return (
      !contextualTagFilter.length ||
      recordPassesTagMediaFilter(rec, contextualTagFilter)
    );
  });

  if (!includeChildren) return out;

  for (const child of getChildDirsForNode(dirNode)) {
    const childIds = getPreviewFileIdsForDir(child, false);
    for (const id of childIds) out.push(id);
  }

  return out;
}

