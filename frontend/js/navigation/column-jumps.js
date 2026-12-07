/* Column jumps
   The folder keys in a grid: to the top or bottom of the selected card's
   column. */

function jumpPreviewTargetToDirectoryFile(dirNode, mode = "first") {
  if (!dirNode || dirNode._skipTagFilters) return false;
  const fileIds = getPreviewFileIdsForDir(dirNode, false);
  if (!fileIds.length) return false;
  let fileId = "";
  if (mode === "last") {
    fileId = fileIds[fileIds.length - 1] || "";
  } else if (mode === "random") {
    fileId = fileIds[Math.floor(Math.random() * fileIds.length)] || "";
  } else {
    fileId = fileIds[0] || "";
  }
  if (!fileId) return false;
  applyPreviewState({ kind: "dir", dirNode, fileId: null });
  WS.view.pendingPreviewSelectionKey = `file:${String(fileId || "")}`;
  renderPreviewPane(true, true);
  activatePreviewPaneSelection();
  syncButtons();
  kickVideoThumbsForPreview();
  kickImageThumbsForPreview();
  return true;
}

// Prev/next folder double as column-edge jumps when the current location is a
// folder grid (contains folders / is not a media-only folder) and no media is
// open — so large parent folders can be scanned without walking every card.
// A Tag's grid (or a special view's: Favorites, Untagged, All Sets...) is
// always a grid of folders and Tags, so it jumps the same way. Media folders
// and open-file views keep the sibling-folder jump.
function currentLocationSupportsFolderColumnEdgeJump(dirNode = null) {
  if (VIEWER_MODE) return false;
  if (WS.preview?.kind === "file" && WS.preview.fileId) return false;
  const node = dirNode || getPreviewTargetDir();
  if (!node) return false;
  if (!node._skipTagFilters && dirNodeIsMediaOnlyForQuickNavigation(node))
    return false;
  if (!previewThumbnailSelectionEnabled()) return false;
  // Need a live grid with at least one selectable card to jump within.
  return getPreviewSelectableCards().length > 0;
}

function movePreviewSelectionToColumnEdge(edge) {
  if (edge !== "top" && edge !== "bottom") return false;
  if (!ensurePreviewSelectionForCurrentTarget(false)) return false;
  const metrics = getPreviewSelectableCardMetrics();
  if (!metrics.length) return false;
  const selectedCard = findSelectedPreviewCard();
  const activeKey = String((WS.view && WS.view.previewSelectedKey) || "");
  const selected =
    metrics.find((m) => m.card === selectedCard) ||
    metrics.find((m) => m.key === activeKey) ||
    metrics[0];
  if (!selected) return false;

  // Column match uses the same “near enough center-x” idea as lateral grid
  // movement: half a card width, with a small floor so thin cards still group.
  const selectedRect = getPreviewCardRelativeRect(selected.card);
  const colTol = Math.max(8, (selectedRect?.width || 40) * 0.45);
  const sameCol = [];
  for (let i = 0; i < metrics.length; i++) {
    const m = metrics[i];
    if (!m) continue;
    if (Math.abs(m.cx - selected.cx) > colTol) continue;
    // Keep expanded headers out of the column-edge target set — they are
    // section chrome, not grid cells in the same sense as folder/file cards.
    if (isExpandedPreviewHeaderCard(m.card)) continue;
    sameCol.push(m);
  }
  if (!sameCol.length) return false;

  let best = sameCol[0];
  for (let i = 1; i < sameCol.length; i++) {
    const m = sameCol[i];
    if (edge === "top" ? m.cy < best.cy : m.cy > best.cy) best = m;
  }
  if (!best?.card) return false;
  if (best.card === selected.card) {
    // Already at the edge — still consume the key so it doesn't fall through
    // to a sibling-folder jump the user didn't intend.
    revealPreviewCard(best.card);
    return true;
  }
  return setPreviewSelectionCard(best.card, { activate: true });
}

function tryFolderJumpColumnEdgeInCurrentLocation(edge) {
  if (!currentLocationSupportsFolderColumnEdgeJump()) return false;
  return movePreviewSelectionToColumnEdge(edge);
}

function previewPaneFolderJump(action) {
  const sourceDir = getPreviewTargetDir();
  if (!sourceDir) return false;
  if (sourceDir._skipTagFilters) {
    // A Tag's grid has no sibling folders to step to; it only jumps within
    // itself. Consume the key either way, so it cannot fall through to a jump
    // among the folder the Tag hangs off.
    if (action === "prevFolder") tryFolderJumpColumnEdgeInCurrentLocation("top");
    else if (action === "nextFolder") tryFolderJumpColumnEdgeInCurrentLocation("bottom");
    return action === "prevFolder" || action === "nextFolder";
  }
  if (action === "prevFolder") {
    if (tryFolderJumpColumnEdgeInCurrentLocation("top")) return true;
    const dir = getPrevSiblingDirWithFiles(sourceDir);
    return !!dir && jumpPreviewTargetToDirectoryFile(dir, "first");
  }
  if (action === "nextFolder") {
    if (tryFolderJumpColumnEdgeInCurrentLocation("bottom")) return true;
    const dir = getNextSiblingDirWithFiles(sourceDir);
    return !!dir && jumpPreviewTargetToDirectoryFile(dir, "first");
  }
  return false;
}
