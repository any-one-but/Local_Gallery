/* Global UI sync
   Fullscreen helpers, overlay buttons and syncButtons. */

/* =========================================================
       Fullscreen helpers
       ========================================================= */

function exitFullscreenIfNeeded() {
  if (!document.fullscreenElement) return;
  try {
    document.exitFullscreen();
  } catch {}
}

/* =========================================================
       Global UI sync helpers
       ========================================================= */

function syncButtons() {
  const hasWS =
    !!WS.root &&
    (!!WS.nav.dirNode || WS.view.favoritesMode || WS.view.hiddenMode);
  if (favoritesBtn) favoritesBtn.disabled = !hasWS;
  if (hiddenBtn) hiddenBtn.disabled = !hasWS;
  if (refreshBtn) refreshBtn.disabled = !WS.meta.fsRootHandle;

  if (directoriesSearchInput) {
    directoriesSearchInput.disabled = !hasWS || !topBarEnabled();
    const v = String(WS.view.dirSearchQuery || "");
    if (directoriesSearchInput.value !== v) directoriesSearchInput.value = v;
    const placeholderName = (function () {
      if (!hasWS) return "folder";
      const node = isCompactTitleLayout()
        ? getPreviewTargetDir() || WS.nav.dirNode || WS.root
        : WS.nav.dirNode;
      if (!node) return "folder";
      if (WS.view.favoritesMode) return "Favorites";
      if (WS.view.hiddenMode) return "Hidden";
      if (node && node.name) {
        const nm = dirDisplayName(node);
        if (nm) return nm;
      }
      const p = String(node?.path || "");
      if (p) {
        const parts = p.split(/[/\\\\]+/).filter(Boolean);
        if (parts.length) return parts[parts.length - 1];
      }
      return "folder";
    })();
    directoriesSearchInput.placeholder = `Search ${placeholderName}`;
  }
  if (directoriesSearchClearBtn) {
    const enabled =
      hasWS &&
      (WS.view.dirSearchPinned || String(WS.view.dirSearchQuery || "").trim());
    directoriesSearchClearBtn.disabled = !enabled;
  }

  if (dirBackBtn) dirBackBtn.disabled = !(WS.view.dirHistoryIndex > 0);
  if (dirForwardBtn)
    dirForwardBtn.disabled = !(
      WS.view.dirHistoryIndex >= 0 &&
      WS.view.dirHistoryIndex < WS.view.dirHistory.length - 1
    );
  if (dirUpBtn) {
    const canExitRoot =
      WS.nav.dirNode === WS.root &&
      !WS.view.aboveRootView &&
      showRootViewEnabled();
    const canGoUp =
      !!WS.nav.dirNode && (!!WS.nav.dirNode.parent || canExitRoot);
    dirUpBtn.disabled =
      !canGoUp ||
      searchResultsVisibleInDirectoriesPane() ||
      WS.view.favoritesMode ||
      WS.view.hiddenMode;
  }

  syncMetaButtons();
  updateModePill();
  updateTitleLabel();
  syncControlPaneState();
}

function applyFolderSortModeEverywhere(animate = false) {
  applyViewModesEverywhere(animate);
}

function applyViewModesEverywhere(animate = false) {
  if (
    !WS.root ||
    (!WS.nav.dirNode && !WS.view.favoritesMode && !WS.view.hiddenMode)
  ) {
    renderDirectoriesPane();
    renderPreviewPane(true);
    syncButtons();
    return;
  }

  rebuildDirectoriesEntries();
  WS.nav.selectedIndex = findNearestSelectableIndex(WS.nav.selectedIndex, 1);
  preserveActivePreviewTargetDuringDirectoriesRefresh();

  renderDirectoriesPane(true);
  renderPreviewPane(animate, true);
  syncButtons();
  kickVideoThumbsForPreview();
  kickImageThumbsForPreview();
}

