/* Tag actions
   Tag menu actions: assignments, renames and deletes. */

function createTagMenuButton(label, onClick, disabled = false, className = "") {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = label;
  btn.disabled = !!disabled;
  if (className) btn.className = String(className);
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (btn.disabled) return;
    onClick();
  });
  return btn;
}

function removeUserTagFromPathsBulk(paths, tagName) {
  const tag = normalizeTag(tagName || "");
  if (!tag) return { changed: false, changedCount: 0, tag: "" };
  const uniquePaths = Array.from(
    new Set((paths || []).map((p) => String(p || "")).filter(Boolean)),
  );
  let changed = false;
  let changedCount = 0;
  for (let i = 0; i < uniquePaths.length; i++) {
    const path = uniquePaths[i];
    const userTags = metaGetUserTags(path);
    if (!userTags.includes(tag)) continue;
    if (metaWriteUserTags(path, userTags.filter((item) => item !== tag))) {
      changed = true;
      changedCount++;
    }
  }
  return { changed, changedCount, tag };
}

function beginTagRenameForEntry(entry, preferPane = "directories") {
  if (!entry || entry.kind !== "tag" || entry.special || entry.placeholder)
    return false;
  const tag = String(entry.tag || "").trim();
  if (!tag) return false;
  const label = String(entry.label || entry.tag || tag);
  const paths = gatherTagPathsForDirs(getDirsForTagEntry(entry));
  if (!paths.length) {
    showStatusMessage("No items contain that tag.");
    return false;
  }
  return beginTagEntryRename(
    {
      tag,
      label,
      paths,
      originPath: String(entry.originPath || ""),
    },
    preferPane,
  );
}

function tagMediaFilterAxisCycleOptions(axis, allLabel = "All") {
  return [
    { value: "", label: String(allLabel || "All") },
    ...(Array.isArray(axis) ? axis : []).map((type) => {
      const rawLabel = tagMediaFilterTypeLabel(type);
      return {
        value: type,
        label: rawLabel
          ? `${rawLabel.charAt(0).toUpperCase()}${rawLabel.slice(1)}`
          : String(type || ""),
      };
    }),
  ];
}

function createTagMediaFilterAxisCycleButton(opts) {
  const cfg = opts || {};
  const axis = Array.isArray(cfg.axis) ? cfg.axis : [];
  const currentValue = normalizeTagMediaFilterValue(cfg.currentValue);
  const onApply = typeof cfg.onApply === "function" ? cfg.onApply : null;
  if (!axis.length || !onApply) return null;
  const selected = tagMediaFilterAxisSelection(currentValue, axis);
  return createCyclingItemMenuButton(
    String(cfg.label || "Media type"),
    tagMediaFilterAxisCycleOptions(axis, cfg.allLabel),
    selected,
    (onlyType) =>
      onApply(
        setTagMediaFilterAxis(currentValue, axis, onlyType || null),
        onlyType || "",
      ),
    !!cfg.mixed,
  );
}

function buildTagMediaFilterChoiceMenu(menu, opts = {}) {
  if (!menu) return;
  const currentValue = normalizeTagMediaFilterValue(opts.currentValue);
  const onChoose = typeof opts.onChoose === "function" ? opts.onChoose : null;
  const onBack = typeof opts.onBack === "function" ? opts.onBack : null;
  const appendFilterSectionLabel = (text) => {
    const label = document.createElement("div");
    label.className = "label";
    label.textContent = String(text || "");
    menu.appendChild(label);
  };
  const appendFilterToggle = (type) => {
    const enabled = currentValue.includes(type);
    const marker = enabled ? "[x]" : "[ ]";
    menu.appendChild(
      createTagMenuButton(
        `${marker} Hide ${tagMediaFilterTypeLabel(type)}`,
        () => {
          if (!onChoose) return;
          onChoose(toggleTagMediaFilterType(currentValue, type));
        },
      ),
    );
  };
  menu.innerHTML = "";
  appendFilterSectionLabel("Media types");
  TAG_MEDIA_FILTER_MEDIA_TYPES.forEach(appendFilterToggle);
  menu.appendChild(
    createTagMenuButton("Clear content filter", () => {
      if (!onChoose) return;
      onChoose([]);
    }),
  );
  if (onBack) {
    menu.appendChild(
      createTagMenuButton("Back", () => {
        onBack();
      }),
    );
  }
  if (typeof opts.onRendered === "function") opts.onRendered();
}

async function handleTagMenuAction(action) {
  const ctx = TAG_CONTEXT_MENU_STATE;
  if (!ctx) return;
  closeTagContextMenu();
  const tag = ctx.tag || "";
  const tagKey = String(ctx.tagKey || "");
  const label = ctx.label || tag;
  const paths = ctx.paths || [];
  if (action === "rename") {
    if (!ctx.canRename) return;
    if (!tagNameExists(tag)) {
      showStatusMessage("No items contain that tag.");
      return;
    }
    beginTagEntryRename(
      {
        tag,
        label,
        paths,
        originPath: String(ctx.originPath || ""),
      },
      ctx.anchor && ctx.anchor.closest && ctx.anchor.closest("#previewBody")
        ? "preview"
        : "directories",
    );
    return;
  }
  if (action === "delete") {
    if (!ctx.canDelete) return;
    if (ctx.special === "favorites") {
      const confirmed = await showAppMenuConfirm(
        "Remove all folders from Favorites?",
        { danger: true },
      );
      if (!confirmed) return;
      const changed = metaSetFavoriteBulk(paths, false);
      if (!changed) {
        refreshAfterTagMetadataChange();
        showStatusMessage("Favorites is already empty.");
        return;
      }
      metaScheduleSave();
      showStatusMessage("Cleared Favorites.");
      return;
    }
    if (!tagNameExists(tag)) {
      showStatusMessage("No items contain that tag.");
      return;
    }
    const confirmed = await showAppMenuConfirm(
      `Delete tag '${label}'? Nothing inside is deleted. Its folders and tags just stop being in it.`,
      { danger: true },
    );
    if (!confirmed) return;
    if (!deleteTagEverywhere(tag)) {
      showStatusMessage("No folders updated.");
      return;
    }
    metaScheduleSave();
    refreshAfterTagMetadataChange();
    showStatusMessage(`Deleted tag '${label}'.`);
    return;
  }
  if (action === "toggle-exclusive") {
    if (!tag || ctx.special) return;
    const next = !tagIsExclusive(tag);
    if (!metaSetTagExclusive(tag, next)) return;
    metaScheduleSave();
    refreshAfterTagMetadataChange();
    showStatusMessage(
      next
        ? `Tag '${label}' is exclusive: its content now lives only in it.`
        : `Tag '${label}' is no longer exclusive.`,
    );
    return;
  }
  if (action === "toggle-use-anywhere") {
    if (!tag || ctx.special || !tagCanBeHeld(tag)) return;
    const next = !tagUsesAnywhere(tag);
    const changed = metaSetTagUseAnywhere(tag, next);
    if (!changed) return;
    metaScheduleSave();
    refreshAfterTagMetadataChange();
    // The Tags it holds follow it.
    const held = changed - 1;
    const withHeld = held ? `, with ${held} tag${held === 1 ? "" : "s"} inside it,` : "";
    const lockers = tagLockers(tag);
    showStatusMessage(
      next
        ? `Tag '${label}'${withHeld} can now be used anywhere.`
        : lockers.length
          ? `Tag '${label}'${withHeld} now only takes ${tagLockTakesText(lockers[0])}.`
          : `Tag '${label}'${withHeld} is held to where its content is again.`,
    );
    return;
  }
  if (action === "create-inverse") {
    if (!ctx.canCreateInverse) return;
    createInverseTagForEntry(
      ctx.entry && ctx.entry.kind === "tag"
        ? ctx.entry
        : {
            kind: "tag",
            tag: String(ctx.tag || ""),
            special: String(ctx.special || ""),
            label: String(ctx.label || ctx.tag || "Tag"),
            originPath: String(ctx.originPath || WS.nav?.dirNode?.path || ""),
            placeholder: false,
          },
    );
    return;
  }
  if (action === "hidden") {
    if (!ctx.canHide || !tagKey) return;
    if (!metaSetHiddenTagByKey(tagKey, !ctx.isHidden)) return;
    metaScheduleSave();
    refreshAfterTagMetadataChange();
    showStatusMessage(
      `${ctx.isHidden ? "Unhid" : "Hid"} tag '${label}'.`,
    );
    return;
  }
  if (action === "appearance-preset-clear") {
    if (!ctx.canAppearancePreset || !tagKey) return;
    if (!metaClearTagAppearancePresetByKey(tagKey)) return;
    refreshAfterProcessingMetadataChange();
    showStatusMessage(
      `Tag media preset reset.`,
    );
    return;
  }
  if (action === "media-filter-clear") {
    if (!ctx.canMediaFilter || !tagKey) return;
    if (!metaClearTagMediaFilterByKey(tagKey)) return;
    metaScheduleSave();
    refreshAfterTagMetadataChange();
    showStatusMessage(
      `Tag content filter cleared.`,
    );
    return;
  }
  if (action === "thumbnail-default") {
    if (!tagKey) return;
    if (resetTagThumbnailToDefaultByKey(tagKey)) {
      refreshThumbnailUiAfterMetadataChange();
      showStatusMessage(
        `Tag thumbnail reset to default.`,
      );
    }
    return;
  }
  if (action === "thumbnail-none") {
    if (!tagKey) return;
    if (metaSetTagThumbnailModeByKey(tagKey, "none")) {
      refreshThumbnailUiAfterMetadataChange();
      showStatusMessage(
        `Tag thumbnail blanked.`,
      );
    }
    return;
  }
  if (action === "thumbnail-rotate") {
    if (!tagKey) return;
    if (metaSetTagThumbnailRotateByKey(tagKey)) {
      refreshThumbnailUiAfterMetadataChange();
      showStatusMessage(
        `Tag thumbnail set to shuffle.`,
      );
    }
    return;
  }
  if (action === "thumbnail-random") {
    setRandomTagThumbnailForEntry(ctx.entry);
    return;
  }
  applyContainerThumbnailToTarget(
    action,
    currentThumbnailRecordForTagEntry(ctx.entry),
  );
}
