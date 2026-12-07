/* Tag context menu
   The (inert) Tag context menus and importing into a folder. */

function openTagContextMenu(context) {
  allowMenuClose();
  if (!context || !tagActionMenuEl) return;
  const tag = String(context.tag || "").trim();
  const tagKey = String(context.tagKey || "").trim();
  const paths = Array.isArray(context.paths) ? context.paths : [];
  const anchor = context.anchor;
  if (!tagKey || !anchor) return;
  const canRename = !context.special && !!tag;
  const canDelete =
    context.special === "favorites" || (!context.special && !!tag);
  const canHide = TAGS_CAN_BE_HIDDEN && !context.special && !!tag;
  const isFavorites = context.special === "favorites";
  // The Hidden container's menu is Hidden options -> Create inverse, and
  // nothing else.
  const isHiddenContainer = context.special === "storage";
  const canCreateInverse =
    isFavorites || isHiddenContainer || (!!tag && !context.special);
  const preferPane =
    anchor && anchor.closest && anchor.closest("#previewBody")
      ? "preview"
      : "directories";
  const thumbMode = metaGetTagThumbnailModeByKey(tagKey);
  const tagEntryForThumb =
    context.entry && context.entry.kind === "tag"
      ? context.entry
      : {
          kind: "tag",
          tag: String(context.tag || ""),
          special: String(context.special || ""),
          label: String(context.label || context.tag || "Tag"),
          originPath: String(
            context.originPath || WS.nav?.dirNode?.path || "",
          ),
          placeholder: false,
        };
  const canAppearancePreset =
    !!tagKey &&
    (isFavorites || (!context.special && !!tag));
  const canMediaFilter = canAppearancePreset;
  const isHidden = canHide && metaHasHiddenTagByKey(tagKey);
  const assignedAppearancePresetId = canAppearancePreset
    ? metaGetTagAppearancePresetIdByKey(tagKey)
    : "";
  const assignedMediaFilterValue = canMediaFilter
    ? metaGetTagMediaFilterByKey(tagKey)
    : [];
  const canSetRandomThumbnail = !!firstRecursiveThumbnailCandidateForTagEntry(
    tagEntryForThumb,
  );
  const tagThumbIsRotating = tagThumbnailUsesRotationByKey(tagKey);
  // When a container is supplied the entries are being hosted somewhere else
  // (the app menu's "Selected Item" section), so the standalone tag menu is
  // neither cleared nor opened -- only TAG_CONTEXT_MENU_STATE is set, which is
  // what handleTagMenuAction reads.
  const hostContainer = context.container || null;
  if (!hostContainer) {
    closeTagContextMenu();
    closeActionMenus();
  }
  const menu = hostContainer || tagActionMenuEl;
  const infoDropdown = isHiddenContainer
    ? null
    : createItemInfoDropdown({
        kind: "tag",
        entry: tagEntryForThumb,
      });
  if (infoDropdown) menu.appendChild(infoDropdown);
  const sortEntry = isHiddenContainer
    ? null
    : createContainerSortCycleButton({
        kind: "tag",
        entry: tagEntryForThumb,
      });
  if (tag && !context.special) {
    const addToTagRow = createSelectMenuAddToTagRow(
      createTagMenuButton("Tag", () => {
        closeTagContextMenu();
        startBulkTagInTag([tag], preferPane);
      }),
      { kind: "tag", entry: tagEntryForThumb },
    );
    if (addToTagRow) menu.appendChild(addToTagRow);
  }
  // A real Tag gathers its own settings under "Tag options": Rename first,
  // then its switches; its Overrides are added once they are built below.
  // Favorites does the same under "Favorite options", and the Hidden
  // container under "Hidden options". Anything else keeps
  // Rename at the top level.
  const useTagOptions =
    !!(tag && !context.special) || isFavorites || isHiddenContainer;
  const tagOptionsItems = [];
  if (canRename) {
    // The naming field takes the keyboard, so the menu closes first rather
    // than sit over it.
    const renameButton = createTagMenuButton("Rename", () => {
      allowMenuClose();
      closeAppMenu();
      handleTagMenuAction("rename");
    });
    if (useTagOptions) tagOptionsItems.push(renameButton);
    else menu.appendChild(renameButton);
  }
  if (tag && !context.special) {
    const exclusiveButton = createTagMenuButton(
      `${tagIsExclusive(tag) ? "●" : "○"} Exclusive`,
      () => handleTagMenuAction("toggle-exclusive"),
    );
    exclusiveButton.setAttribute("data-action", "toggle-exclusive");
    tagOptionsItems.push(exclusiveButton);
    // Off, the Tag is held to the place its content is in (its Model's Sets,
    // or Models); on, it takes anything from anywhere.
    if (tagCanBeHeld(tag)) {
      tagOptionsItems.push(
        createSelectMenuToggleButton("Use anywhere", tagUsesAnywhere(tag), () =>
          handleTagMenuAction("toggle-use-anywhere"),
        ),
      );
    }
  }
  if (canHide) {
    tagOptionsItems.push(
      createSelectMenuHideButton(isHidden, () =>
        handleTagMenuAction("hidden"),
      ),
    );
  }
  if (canCreateInverse) {
    const inverseButton = createTagMenuButton("Create inverse", () =>
      handleTagMenuAction("create-inverse"),
    );
    inverseButton.setAttribute("data-action", "create-inverse");
    tagOptionsItems.push(inverseButton);
  }
  const tagOptionsSlot = document.createElement("div");
  if (useTagOptions) menu.appendChild(tagOptionsSlot);
  let filtersEntry = null;
  if (canAppearancePreset) {
    const scopeLabel = isFavorites ? "Favorites" : "Tag";
    filtersEntry = createAppearancePresetCycleButton({
      currentPresetId: assignedAppearancePresetId,
      hasOverride: !!assignedAppearancePresetId,
      onChoosePreset: (presetId) => {
        if (!metaSetTagAppearancePresetIdByKey(tagKey, presetId)) return;
        refreshAfterProcessingMetadataChange();
        showStatusMessage(
          `${scopeLabel} media preset: ${appearancePresetDisplayName(presetId)}.`,
        );
      },
      onClear: () => {
        if (!metaClearTagAppearancePresetByKey(tagKey)) return;
        refreshAfterProcessingMetadataChange();
        showStatusMessage(`${scopeLabel} media preset reset.`);
      },
    });
  }
  let mediaTypeEntry = null;
  if (canMediaFilter) {
    const scopeLabel = isFavorites ? "Favorites" : "Tag";
    const applyTagMediaFilter = (axisLabel, nextValue, onlyType) => {
      const changed = metaSetTagMediaFilterByKey(tagKey, nextValue);
      if (changed) {
        metaScheduleSave();
        refreshAfterTagMetadataChange();
        const onlyText = onlyType
          ? `${tagMediaFilterTypeLabel(onlyType)} only`
          : "all";
        showStatusMessage(`${scopeLabel} ${axisLabel} filter: ${onlyText}.`);
      }
    };
    mediaTypeEntry = createTagMediaFilterAxisCycleButton({
      label: "Media type",
      axis: TAG_MEDIA_FILTER_MEDIA_TYPES,
      allLabel: "All",
      currentValue: assignedMediaFilterValue,
      onApply: (nextValue, onlyType) =>
        applyTagMediaFilter("media type", nextValue, onlyType),
    });
  }
  const overridesSubmenu = createDropdownMenuSubmenu(
    "Overrides",
    [sortEntry, filtersEntry, mediaTypeEntry].filter(Boolean),
  );
  if (useTagOptions) {
    const tagOptionsSubmenu = createDropdownMenuSubmenu(
      isFavorites
        ? "Favorite options"
        : isHiddenContainer
          ? "Hidden options"
          : "Tag options",
      tagOptionsItems.concat(overridesSubmenu ? [overridesSubmenu] : []),
    );
    if (tagOptionsSubmenu) tagOptionsSlot.replaceWith(tagOptionsSubmenu);
    else tagOptionsSlot.remove();
  } else if (overridesSubmenu) {
    menu.appendChild(overridesSubmenu);
  }
  if (tagKey && !isHiddenContainer) {
    const tagThumbnailButtons = [];
    const hasTagThumbPreset = metaHasTagThumbnailPresetByKey(tagKey);
    const tagThumbDefault = defaultRotatingThumbnailMode();
    if (hasTagThumbPreset || thumbMode !== tagThumbDefault) {
      tagThumbnailButtons.push(
        createTagMenuButton("Default", () =>
          handleTagMenuAction("thumbnail-default"),
        ),
      );
    }
    if (canSetRandomThumbnail) {
      tagThumbnailButtons.push(
        createTagMenuButton("Random", () =>
          handleTagMenuAction("thumbnail-random"),
        ),
      );
    }
    if (!tagThumbIsRotating) {
      tagThumbnailButtons.push(
        createTagMenuButton("Shuffle", () =>
          handleTagMenuAction("thumbnail-rotate"),
        ),
      );
    }
    if (thumbMode !== "none") {
      tagThumbnailButtons.push(
        createTagMenuButton("Blank", () =>
          handleTagMenuAction("thumbnail-none"),
        ),
      );
    }
    // Same shape as a folder's: every place above it, each taking the picture
    // the Tag is showing, then the Tag's own settings under one tab at the
    // bottom.
    const aboveTargets = currentThumbnailRecordForTagEntry(tagEntryForThumb)
      ? thumbnailMenuTargetsForTagEntry(tagEntryForThumb, tagKey)
      : [];
    const aboveButtons = thumbnailMenuTargetItems(aboveTargets, (label, action) => {
      const btn = createTagMenuButton(label, () => handleTagMenuAction(action));
      btn.setAttribute("data-action", action);
      return btn;
    });
    const tagThumbnailSubmenu = createDropdownMenuSubmenu("Thumbnail", [
      ...aboveButtons,
      createDropdownMenuSubmenu(
        isFavorites ? "Favorites" : context.special ? "This folder" : "This tag",
        tagThumbnailButtons,
      ),
    ]);
    if (tagThumbnailSubmenu) menu.appendChild(tagThumbnailSubmenu);
  }
  // Bespoke red "Delete" as the last action. It confirms through the app-menu
  // "Are You Sure?" page (see handleTagMenuAction's "delete" case).
  if (canDelete) {
    menu.appendChild(
      createTagMenuButton(
        "Delete",
        () => handleTagMenuAction("delete"),
        false,
        "destructiveAction",
      ),
    );
  }
  TAG_CONTEXT_MENU_STATE = {
    tag,
    special: String(context.special || ""),
    entry: tagEntryForThumb,
    tagKey,
    anchor,
    label: context.label || tag,
    paths: paths.slice(),
    originPath: String(context.originPath || ""),
    canRename,
    canDelete,
    canHide,
    canCreateInverse,
    isHidden,
    canAppearancePreset,
    canMediaFilter,
  };
  if (hostContainer) return;
  requestAnimationFrame(() => {
    menu.classList.add("open");
    positionDropdownMenu(anchor, menu);
  });
}

// The standalone background context menu was folded into the app menu.
// Right-click opens nothing now -- the app menu is reached only through its
// bindable key.

