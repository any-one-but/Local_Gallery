/* Media filters
   Turning the filter options into an overlay config, resolving which preset
   applies where, and the canvas effects (scanlines, halation, VHS...). */

function addColorFilter(filters, filterText) {
  const text = String(filterText || "").trim();
  if (!text || text === "none") return;
  filters.push(text);
}

function optionalOverlayAmount(value, min, max) {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return clampNumber(parsed, min, max, 0);
}

function firstPresentOverlayValue(opt, ...keys) {
  if (!opt || typeof opt !== "object") return null;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (!Object.prototype.hasOwnProperty.call(opt, key)) continue;
    const value = opt[key];
    if (value == null || value === "") continue;
    return value;
  }
  return keys.length ? opt[keys[0]] : null;
}

// ===========================================================================
// Filters master switch.
//
// Set to true to bring the whole appearance/media-filter system back. While it
// is false:
//   * no overlay config is ever produced, so nothing (preview, viewer,
//     thumbnails, snapshots) can apply a colour filter, blur or film-corner
//     mask to media -- every resolver below returns null/false at the source;
//   * the "Filters" submenu is dropped from the app menu, along with
//     the per-folder / per-tag "Filters" preset overrides and the bulk ones;
//   * the per-preset "Toggle preset: ..." keybind actions disappear from the
//     Controls tab and are ignored at runtime.
//
// Stored data is deliberately left untouched -- saved presets, per-folder and
// per-tag assignments and the option values all stay on disk, so flipping this
// back to true restores exactly what was there.
const APPEARANCE_FILTERS_ENABLED = true;

function buildMediaOverlayConfigFromOptions(opt) {
  if (!APPEARANCE_FILTERS_ENABLED) return null;
  if (!opt) return null;
  const colorFilters = [];
  const brightnessAmount = optionalOverlayAmount(
    opt.brightnessOverlayIntensity,
    OVERLAY_SLIDER_LIMITS.brightness.min,
    OVERLAY_SLIDER_LIMITS.brightness.max,
  );
  if (brightnessAmount != null && Math.abs(brightnessAmount) > 0.0001) {
    const amount = brightnessAmount;
    addColorFilter(
      colorFilters,
      `brightness(${Math.max(0, 1 + amount).toFixed(3)})`,
    );
  }
  const brightness =
    brightnessAmount != null && Math.abs(brightnessAmount) > 0.0001
      ? brightnessAmount
      : 0;
  const contrastAmount = optionalOverlayAmount(
    opt.contrastOverlayIntensity,
    OVERLAY_SLIDER_LIMITS.contrast.min,
    OVERLAY_SLIDER_LIMITS.contrast.max,
  );
  if (contrastAmount != null && Math.abs(contrastAmount) > 0.0001) {
    const amount = contrastAmount;
    addColorFilter(
      colorFilters,
      `contrast(${Math.max(0, 1 + amount).toFixed(3)})`,
    );
  }
  const contrast =
    contrastAmount != null && Math.abs(contrastAmount) > 0.0001
      ? contrastAmount
      : 0;
  const saturationAmount = optionalOverlayAmount(
    opt.saturationOverlayIntensity,
    OVERLAY_SLIDER_LIMITS.saturation.min,
    OVERLAY_SLIDER_LIMITS.saturation.max,
  );
  if (saturationAmount != null && Math.abs(saturationAmount) > 0.0001) {
    const amount = saturationAmount;
    addColorFilter(
      colorFilters,
      `saturate(${Math.max(0, 1 + amount).toFixed(3)})`,
    );
  }
  const saturation =
    saturationAmount != null && Math.abs(saturationAmount) > 0.0001
      ? saturationAmount
      : 0;
  const temperatureAmount = optionalOverlayAmount(
    firstPresentOverlayValue(
      opt,
      "warmthOverlayIntensity",
      "temperatureOverlayIntensity",
    ),
    OVERLAY_SLIDER_LIMITS.warmth.min,
    OVERLAY_SLIDER_LIMITS.warmth.max,
  );
  const temperature =
    temperatureAmount != null && Math.abs(temperatureAmount) > 0.0001
      ? temperatureAmount
      : 0;
  const hueShiftAmount = optionalOverlayAmount(
    opt.hueShiftOverlayIntensity,
    OVERLAY_SLIDER_LIMITS.hueShift.min,
    OVERLAY_SLIDER_LIMITS.hueShift.max,
  );
  if (hueShiftAmount != null && Math.abs(hueShiftAmount) > 0.0001)
    addColorFilter(colorFilters, `hue-rotate(${hueShiftAmount.toFixed(1)}deg)`);
  const hueShift =
    hueShiftAmount != null && Math.abs(hueShiftAmount) > 0.0001
      ? hueShiftAmount
      : 0;

  const blackCrushAmount = optionalOverlayAmount(
    opt.blackCrushOverlayIntensity,
    OVERLAY_SLIDER_LIMITS.blackCrush.min,
    OVERLAY_SLIDER_LIMITS.blackCrush.max,
  );
  const blackCrush =
    blackCrushAmount != null && blackCrushAmount > 0.0001
      ? blackCrushAmount
      : 0;
  const whiteCrushAmount = optionalOverlayAmount(
    opt.whiteCrushOverlayIntensity,
    OVERLAY_SLIDER_LIMITS.whiteCrush.min,
    OVERLAY_SLIDER_LIMITS.whiteCrush.max,
  );
  const whiteCrush =
    whiteCrushAmount != null && whiteCrushAmount > 0.0001
      ? whiteCrushAmount
      : 0;
  const colorCrushAmount = optionalOverlayAmount(
    opt.colorCrushOverlayIntensity,
    OVERLAY_SLIDER_LIMITS.colorCrush.min,
    OVERLAY_SLIDER_LIMITS.colorCrush.max,
  );
  const colorCrush =
    colorCrushAmount != null && colorCrushAmount > 0.0001
      ? colorCrushAmount
      : 0;
  const pixelateAmount = optionalOverlayAmount(
    opt.pixelateOverlayIntensity,
    OVERLAY_SLIDER_LIMITS.pixelate.min,
    OVERLAY_SLIDER_LIMITS.pixelate.max,
  );
  const pixelate =
    pixelateAmount != null &&
    pixelateAmount > OVERLAY_SLIDER_LIMITS.pixelate.min + 0.0001
      ? pixelateAmount
      : 0;
  const blurAmount = optionalOverlayAmount(
    opt.blurOverlayIntensity,
    OVERLAY_SLIDER_LIMITS.blur.min,
    OVERLAY_SLIDER_LIMITS.blur.max,
  );
  const blur = blurAmount != null && blurAmount > 0.0001 ? blurAmount : 0;
  const upscale = 0;
  const upscaler = 0;
  const chromaAmount = optionalOverlayAmount(
    opt.chromaOverlayIntensity,
    OVERLAY_SLIDER_LIMITS.chroma.min,
    OVERLAY_SLIDER_LIMITS.chroma.max,
  );
  const chroma =
    chromaAmount != null && chromaAmount > 0.0001 ? chromaAmount : 0;
  const halation = 0;
  const ghosting = 0;
  const lineDamage = 0;
  const grainAmount = optionalOverlayAmount(
    opt.grainOverlayIntensity,
    OVERLAY_SLIDER_LIMITS.grain.min,
    OVERLAY_SLIDER_LIMITS.grain.max,
  );
  const grain = grainAmount != null && grainAmount > 0.0001 ? grainAmount : 0;
  const vignetteAmount = optionalOverlayAmount(
    opt.vignetteOverlayIntensity,
    OVERLAY_SLIDER_LIMITS.vignette.min,
    OVERLAY_SLIDER_LIMITS.vignette.max,
  );
  const vignette =
    vignetteAmount != null && vignetteAmount > 0.0001 ? vignetteAmount : 0;
  const cornerAmount = optionalOverlayAmount(
    opt.filmCornerOverlayIntensity,
    OVERLAY_SLIDER_LIMITS.filmCorner.min,
    OVERLAY_SLIDER_LIMITS.filmCorner.max,
  );
  const cornerRadius =
    cornerAmount != null && cornerAmount > 0.0001 ? cornerAmount : 0;

  if (
    !colorFilters.length &&
    !brightness &&
    !contrast &&
    !saturation &&
    !temperature &&
    !hueShift &&
    !colorCrush &&
    !blackCrush &&
    !whiteCrush &&
    !halation &&
    !ghosting &&
    !lineDamage &&
    !pixelate &&
    !blur &&
    !upscale &&
    !upscaler &&
    !chroma &&
    !grain &&
    !vignette &&
    !cornerRadius
  ) {
    return null;
  }
  return {
    colorFilters,
    brightness,
    contrast,
    saturation,
    temperature,
    hueShift,
    colorCrush,
    blackCrush,
    whiteCrush,
    halation,
    ghosting,
    lineDamage,
    pixelate,
    blur,
    upscale,
    upscaler,
    chroma,
    grain,
    vignette,
    cornerRadius,
  };
}



function resolveDirPathForAppearanceTarget(target) {
  if (typeof target === "string") return normalizeDirPathValue(target);
  if (target && typeof target === "object") {
    if (typeof target.dirPath === "string")
      return normalizeDirPathValue(target.dirPath);
    if (typeof target.path === "string")
      return normalizeDirPathValue(target.path);
  }
  return "";
}

// Favorites keeps its settings the way a Tag does, under its own key for the
// folder its card is in (tagThumbnailKeyForEntry).
function favoritesSettingsKey(originPath) {
  return tagThumbnailKeyForEntry({
    kind: "tag",
    special: "favorites",
    originPath: normalizeDirPathValue(originPath),
  });
}

function contextualAppearancePresetIdForTagContext(
  mode,
  tag,
  album,
  originPath,
) {
  const contextMode = String(mode || "");
  const contextTag = normalizeTag(tag || "");
  const contextAlbum = normalizeTagAlbumName(album || "");
  const scopePath = normalizeDirPathValue(originPath);
  if (contextMode === "favorites")
    return metaGetTagAppearancePresetIdByKey(favoritesSettingsKey(scopePath));
  if (contextMode === "gallery" && contextTag) {
    return metaGetTagAppearancePresetIdByKey(
      tagThumbnailKeyForGallery(contextTag),
    );
  }
  if (contextMode === "tag" && contextTag) {
    const tagPresetId = metaGetTagAppearancePresetIdByKey(
      tagThumbnailKeyForTag(contextTag, scopePath),
    );
    if (tagPresetId) return tagPresetId;
    if (contextAlbum) {
      const albumPresetId = metaGetTagAppearancePresetIdByKey(
        tagThumbnailKeyForAlbum(contextAlbum, scopePath),
      );
      if (albumPresetId) return albumPresetId;
    }
    return "";
  }
  if (contextMode === "album" && contextAlbum) {
    return metaGetTagAppearancePresetIdByKey(
      tagThumbnailKeyForAlbum(contextAlbum, scopePath),
    );
  }
  return "";
}

function contextualTagMediaFilterForTagContext(mode, tag, album, originPath) {
  const contextMode = String(mode || "");
  const contextTag = normalizeTag(tag || "");
  const contextAlbum = normalizeTagAlbumName(album || "");
  if (contextMode === "favorites")
    return metaGetTagMediaFilterByKey(favoritesSettingsKey(originPath));
  if (contextMode === "gallery" && contextTag) {
    return metaGetTagMediaFilterByKey(tagThumbnailKeyForGallery(contextTag));
  }
  const scopePath = normalizeDirPathValue(originPath);
  if (contextMode === "tag" && contextTag) {
    const values = [
      metaGetTagMediaFilterByKey(tagThumbnailKeyForTag(contextTag, scopePath)),
    ];
    if (contextAlbum) {
      values.push(
        metaGetTagMediaFilterByKey(
          tagThumbnailKeyForAlbum(contextAlbum, scopePath),
        ),
      );
    }
    return combineTagMediaFilterValues(...values);
  }
  if (contextMode === "album" && contextAlbum) {
    return metaGetTagMediaFilterByKey(
      tagThumbnailKeyForAlbum(contextAlbum, scopePath),
    );
  }
  return [];
}

function contextualTagMediaFilterForDirPath(dirPath) {
  const normalized = normalizeDirPathValue(dirPath);
  const collected = [nearestFolderMediaFilterForPath(normalized)];
  const activeMode = String((WS.view && WS.view.tagFolderActiveMode) || "");
  if (activeMode) {
    const originPath = String((WS.view && WS.view.tagFolderOriginPath) || "");
    const activeTag =
      activeMode === "tag" || activeMode === "gallery"
        ? String((WS.view && WS.view.tagFolderActiveTag) || "")
        : "";
    const activeAlbum = String((WS.view && WS.view.tagFolderActiveAlbum) || "");
    const portalRoots = getPortalRootPathsForTagContext(
      activeMode,
      activeTag,
      activeAlbum,
      originPath,
    );
    for (let i = 0; i < portalRoots.length; i++) {
      if (!isSameOrDescendantPath(normalized, portalRoots[i])) continue;
      collected.push(
        contextualTagMediaFilterForTagContext(
          activeMode,
          activeTag,
          activeAlbum,
          originPath,
        ),
      );
      break;
    }
  }
  const stack = Array.isArray(WS.view && WS.view.tagNavStack)
    ? WS.view.tagNavStack
    : [];
  for (let i = stack.length - 1; i >= 0; i--) {
    const frame = stack[i];
    if (!frame || frame.type !== "tag-view") continue;
    const rootPath = findMatchingVirtualPortalRootPath(frame, normalized);
    if (!rootPath) continue;
    collected.push(
      contextualTagMediaFilterForTagContext(
        frame.mode,
        frame.tag,
        frame.album,
        frame.originPath,
      ),
    );
  }
  return combineTagMediaFilterValues(...collected);
}

function currentContextualTagMediaFilterValue() {
  const context = currentActiveTagFolderContext();
  if (!context) return [];
  return contextualTagMediaFilterForTagContext(
    context.mode,
    context.tag,
    context.album,
    context.originPath,
  );
}

function currentActiveTagFolderContext() {
  if (!isViewingTagFolder()) return null;
  const mode = String((WS.view && WS.view.tagFolderActiveMode) || "");
  const originPath = String((WS.view && WS.view.tagFolderOriginPath) || "");
  if (mode === "tag") {
    const tag = normalizeTag((WS.view && WS.view.tagFolderActiveTag) || "");
    if (!tag) return null;
    return {
      mode,
      tag,
      album: normalizeTagAlbumName(
        (WS.view && WS.view.tagFolderActiveAlbum) || "",
      ),
      originPath,
    };
  }
  if (mode === "album") {
    const album = normalizeTagAlbumName(
      (WS.view && WS.view.tagFolderActiveAlbum) || "",
    );
    if (!album) return null;
    return { mode, tag: "", album, originPath };
  }
  if (mode === "favorites") return { mode, tag: "", album: "", originPath };
  if (mode === "gallery") {
    const gallery = normalizeGalleryName(
      (WS.view && WS.view.tagFolderActiveTag) || "",
    );
    if (!gallery) return null;
    return { mode, tag: gallery, album: "", gallery, originPath: "" };
  }
  return null;
}

function currentFolderMenuTagRemovalContext() {
  const context = currentActiveTagFolderContext();
  if (!context || context.mode !== "tag" || !context.tag) return null;
  return context;
}

function currentFolderMenuAlbumRemovalContext() {
  const context = currentActiveTagFolderContext();
  if (!context || context.mode !== "album" || !context.album) return null;
  return context;
}

function currentFolderMenuGalleryRemovalContext() {
  const context = currentActiveTagFolderContext();
  if (!context || context.mode !== "gallery" || !context.gallery) return null;
  return context;
}

function currentTagMenuAlbumRemovalContext() {
  const context = currentActiveTagFolderContext();
  if (!context || context.mode !== "album" || !context.album) return null;
  return context;
}

function currentTagMenuGalleryRemovalContext() {
  const context = currentActiveTagFolderContext();
  if (!context || context.mode !== "gallery" || !context.gallery) return null;
  return context;
}

function getPortalRootPathsForTagContext(mode, tag, album, originPath) {
  const contextMode = String(mode || "");
  const contextTag = normalizeTag(tag || "");
  const contextAlbum = normalizeTagAlbumName(album || "");
  if (contextMode === "gallery" && contextTag) {
    return getDirectDirsForGallery(contextTag)
      .map((node) => String(node?.path || ""))
      .filter(Boolean);
  }
  const scopePath = normalizeDirPathValue(originPath);
  const baseNode = WS.dirByPath.get(scopePath) || (!scopePath ? WS.root : null);
  if (!baseNode) return [];
  const showHidden =
    WS.view.hiddenMode ||
    showHiddenFolderEnabled() ||
    (isViewingTagFolder() && WS.view.tagFolderActiveMode === "hidden");
  const children = sortDirsForDisplay(baseNode.childrenDirs)
    .filter((child) => child && child.type === "dir")
    .filter((child) => (showHidden ? true : !isDirOrAncestorHidden(child)));
  if (contextMode === "favorites") {
    return children
      .filter((child) => metaHasFavorite(child.path || ""))
      .map((child) => String(child.path || ""))
      .filter(Boolean);
  }
  if (contextMode === "tag" && contextTag) {
    // A Tag's folders can sit anywhere in the library, not just below the
    // folder its card is in.
    return tagMemberDirNodes(contextTag)
      .filter((node) => (showHidden ? true : !isDirOrAncestorHidden(node)))
      .map((node) => String(node.path || ""))
      .filter(Boolean);
  }
  if (contextMode === "album" && contextAlbum) {
    return children
      .filter((child) => {
        if (metaGetAlbumForPath(child.path || "") === contextAlbum)
          return true;
        const tags = metaGetUserTags(child.path || "");
        for (let i = 0; i < tags.length; i++) {
          if (metaGetTagAlbumForTag(tags[i], scopePath) === contextAlbum)
            return true;
        }
        return false;
      })
      .map((child) => String(child.path || ""))
      .filter(Boolean);
  }
  return [];
}

function contextualAppearancePresetIdForDirPath(dirPath) {
  const normalized = normalizeDirPathValue(dirPath);
  if (!normalized) return "";
  const activeMode = String((WS.view && WS.view.tagFolderActiveMode) || "");
  if (activeMode === "favorites" && metaHasFavorite(normalized)) {
    const originPath = String((WS.view && WS.view.tagFolderOriginPath) || "");
    const presetId = contextualAppearancePresetIdForTagContext(
      activeMode,
      "",
      "",
      originPath,
    );
    if (presetId) return presetId;
  }
  if (activeMode === "tag") {
    const originPath = String((WS.view && WS.view.tagFolderOriginPath) || "");
    const node = WS.dirByPath.get(normalized) || null;
    if (node) {
      const activeTag = normalizeTag(
        (WS.view && WS.view.tagFolderActiveTag) || "",
      );
      if (activeTag) {
        const userTags = metaGetUserTags(normalized);
        if (userTags.includes(activeTag)) {
          const directPresetId = contextualAppearancePresetIdForTagContext(
            activeMode,
            activeTag,
            WS.view && WS.view.tagFolderActiveAlbum,
            originPath,
          );
          if (directPresetId) return directPresetId;
        }
      }
    }
  }
  const stack = Array.isArray(WS.view && WS.view.tagNavStack)
    ? WS.view.tagNavStack
    : [];
  for (let i = stack.length - 1; i >= 0; i--) {
    const frame = stack[i];
    if (!frame || frame.type !== "tag-view") continue;
    const rootPath = findMatchingVirtualPortalRootPath(frame, normalized);
    if (!rootPath) continue;
    const presetId = contextualAppearancePresetIdForTagContext(
      frame.mode,
      frame.tag,
      frame.album,
      frame.originPath,
    );
    if (presetId) return presetId;
  }
  return "";
}

function resolveAppearancePresetIdForTarget(target) {
  const dirPath = resolveDirPathForAppearanceTarget(target);
  const contextualPresetId = contextualAppearancePresetIdForDirPath(dirPath);
  if (contextualPresetId) return contextualPresetId;
  return nearestFolderAppearancePresetIdForPath(dirPath);
}

function resolveMediaOverlayConfigForTarget(target) {
  if (!APPEARANCE_FILTERS_ENABLED) return null;
  if (!mediaProcessingEnabledForTarget(target)) return null;
  const presetId = resolveAppearancePresetIdForTarget(target);
  if (presetId) {
    const preset = getAppearancePresetById(presetId);
    if (preset)
      return buildMediaOverlayConfigFromOptions(preset.values || null);
  }
  return (
    MEDIA_OVERLAY_STATE ||
    buildMediaOverlayConfigFromOptions(
      WS.meta && WS.meta.options ? WS.meta.options : null,
    )
  );
}

// resolveMediaOverlayConfigForTarget() allocates a fresh colorFilters array plus
// several template strings on every call. drawSurface() calls it once per
// rendered video frame (up to 60/sec for the preview pane), so during video
// playback this runs continuously — steady per-frame allocation is exactly the
// kind of pressure that leads to a GC pause showing up as a stuck frame (video
// keeps decoding underneath; only the canvas redraw stalls for that pause).
// A short TTL cache, keyed per WebGL surface, cuts the rebuild rate drastically
// while staying well under the threshold where a live filter tweak would look
// laggy (50ms is imperceptible against a ~16ms frame budget already gating on
// requestRender).
const OVERLAY_CONFIG_CACHE_TTL_MS = 50;
function resolveMediaOverlayConfigForSurface(surface) {
  if (!surface) return resolveMediaOverlayConfigForTarget(null);
  const now =
    typeof performance !== "undefined" && performance.now
      ? performance.now()
      : Date.now();
  if (
    surface._overlayCfgTarget === surface.target &&
    surface._overlayCfgAt != null &&
    now - surface._overlayCfgAt < OVERLAY_CONFIG_CACHE_TTL_MS
  ) {
    return surface._overlayCfgVal;
  }
  const cfg = resolveMediaOverlayConfigForTarget(surface.target);
  surface._overlayCfgTarget = surface.target;
  surface._overlayCfgAt = now;
  surface._overlayCfgVal = cfg;
  return cfg;
}

function mediaOverlayConfigHasVisualEffect(cfg) {
  if (!cfg) return false;
  if (Array.isArray(cfg.colorFilters) && cfg.colorFilters.length) return true;
  const keys = [
    "brightness",
    "contrast",
    "saturation",
    "temperature",
    "hueShift",
    "colorCrush",
    "blackCrush",
    "whiteCrush",
    "halation",
    "ghosting",
    "lineDamage",
    "pixelate",
    "blur",
    "chroma",
    "grain",
    "vignette",
    "cornerRadius",
  ];
  for (let i = 0; i < keys.length; i++) {
    if (Math.abs(Number(cfg[keys[i]]) || 0) > 0.0001) return true;
  }
  return false;
}

function mediaOverlayConfigRequiresProcessingPipeline(cfg) {
  if (!cfg) return false;
  const pipelineKeys = [
    "temperature",
    "colorCrush",
    "blackCrush",
    "whiteCrush",
    "halation",
    "ghosting",
    "lineDamage",
    "pixelate",
    "upscale",
    "upscaler",
    "chroma",
    "grain",
    "vignette",
  ];
  for (let i = 0; i < pipelineKeys.length; i++) {
    if (Math.abs(Number(cfg[pipelineKeys[i]]) || 0) > 0.0001) return true;
  }
  return false;
}

function mediaOverlayConfigColorFilterCss(cfg) {
  if (!cfg || !Array.isArray(cfg.colorFilters) || !cfg.colorFilters.length)
    return "";
  return cfg.colorFilters.join(" ");
}

function mediaOverlayConfigDirectFilterCss(cfg) {
  const parts = [];
  const colorFilter = mediaOverlayConfigColorFilterCss(cfg);
  if (colorFilter) parts.push(colorFilter);
  const blur = Number(cfg && cfg.blur);
  if (Number.isFinite(blur) && blur > 0.0001) {
    parts.push(`blur(${clampNumber(blur, 0, OVERLAY_SLIDER_LIMITS.blur.max, 0).toFixed(2)}px)`);
  }
  return parts.join(" ");
}

function targetRequiresMediaProcessingPipeline(target) {
  if (isGifRecord(target)) return false;
  return mediaOverlayConfigRequiresProcessingPipeline(
    resolveMediaOverlayConfigForTarget(target),
  );
}

function mediaOverlayLiveVideoProfile(overlayCfg) {
  if (!overlayCfg) {
    return {
      maxFps: 30,
      maxOutputPixels: 1600000,
      maxWorkPixels: 1000000,
    };
  }
  let cost = 0;
  if (Array.isArray(overlayCfg.colorFilters) && overlayCfg.colorFilters.length)
    cost += 1.4;
  if (
    Math.abs(Number(overlayCfg.temperature) || 0) > 0.0001 ||
    Number(overlayCfg.colorCrush || 0) > 0.0001 ||
    Number(overlayCfg.blackCrush || 0) > 0.0001 ||
    Number(overlayCfg.whiteCrush || 0) > 0.0001
  )
    cost += 3.0;
  if (Number(overlayCfg.chroma || 0) > 0.0001) cost += 2.2;
  if (Number(overlayCfg.blur || 0) > 0.0001)
    cost += Number(overlayCfg.blur || 0) > 2 ? 2.1 : 1.1;
  if (Number(overlayCfg.pixelate || 0) > 0.0001) cost += 0.4;
  if (Number(overlayCfg.grain || 0) > 0.0001) cost += 0.4;
  if (Number(overlayCfg.vignette || 0) > 0.0001) cost += 0.25;
  if (Number(overlayCfg.cornerRadius || 0) > 0.0001) cost += 0.25;

  if (cost >= 7) {
    return {
      maxFps: 16,
      maxOutputPixels: 700000,
      maxWorkPixels: 360000,
    };
  }
  if (cost >= 4) {
    return {
      maxFps: 20,
      maxOutputPixels: 900000,
      maxWorkPixels: 520000,
    };
  }
  return {
    maxFps: 24,
    maxOutputPixels: 1200000,
    maxWorkPixels: 780000,
  };
}

function capScaleForPixelBudget(width, height, maxPixels) {
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const max = Math.max(1, Number(maxPixels) || 1);
  const pixels = w * h;
  if (!(pixels > max)) return 1;
  return clampNumber(Math.sqrt(max / pixels), 0.1, 1, 1);
}


function anyMediaFilterEnabled() {
  if (!APPEARANCE_FILTERS_ENABLED) return false;
  if (
    MEDIA_OVERLAY_STATE ||
    buildMediaOverlayConfigFromOptions(
      WS.meta && WS.meta.options ? WS.meta.options : null,
    )
  )
    return true;
  if (WS.meta && WS.meta.dirAppearancePresetIds) {
    for (const presetId of WS.meta.dirAppearancePresetIds.values()) {
      const preset = getAppearancePresetById(presetId);
      if (preset && buildMediaOverlayConfigFromOptions(preset.values || null))
        return true;
    }
  }
  if (WS.meta && WS.meta.tagAppearancePresetIds) {
    for (const presetId of WS.meta.tagAppearancePresetIds.values()) {
      const preset = getAppearancePresetById(presetId);
      if (preset && buildMediaOverlayConfigFromOptions(preset.values || null))
        return true;
    }
  }
  return false;
}

function computeContainRect(srcW, srcH, dstW, dstH) {
  if (!srcW || !srcH || !dstW || !dstH) return { x: 0, y: 0, w: dstW, h: dstH };
  const srcRatio = srcW / srcH;
  const dstRatio = dstW / dstH;
  let w = dstW;
  let h = dstH;
  if (srcRatio > dstRatio) {
    h = dstW / srcRatio;
  } else {
    w = dstH * srcRatio;
  }
  const x = (dstW - w) * 0.5;
  const y = (dstH - h) * 0.5;
  return { x, y, w, h };
}

const PREVIEW_RENDER_MAX_PIXELS_IMAGE = 24000000;
const PREVIEW_RENDER_MAX_PIXELS_IMAGE_FILTERED = 10000000;
const PREVIEW_RENDER_MAX_PIXELS_VIDEO = 18000000;
const PREVIEW_RENDER_MAX_PIXELS_VIDEO_LIVE = 14000000;

function mediaOverlayStillImageProfile(overlayCfg) {
  if (!mediaOverlayConfigRequiresProcessingPipeline(overlayCfg)) {
    return { maxPixels: PREVIEW_RENDER_MAX_PIXELS_IMAGE };
  }
  let cost = 0;
  if (
    Math.abs(Number(overlayCfg.temperature) || 0) > 0.0001 ||
    Number(overlayCfg.colorCrush || 0) > 0.0001 ||
    Number(overlayCfg.blackCrush || 0) > 0.0001 ||
    Number(overlayCfg.whiteCrush || 0) > 0.0001
  )
    cost += 1.8;
  if (Number(overlayCfg.chroma || 0) > 0.0001) cost += 1.8;
  if (Number(overlayCfg.blur || 0) > 0.0001)
    cost += Number(overlayCfg.blur || 0) > 2 ? 2.2 : 1.2;
  if (Number(overlayCfg.pixelate || 0) > 0.0001) cost += 0.4;
  if (Number(overlayCfg.grain || 0) > 0.0001) cost += 0.7;
  if (Number(overlayCfg.vignette || 0) > 0.0001) cost += 0.25;
  if (Number(overlayCfg.cornerRadius || 0) > 0.0001) cost += 0.25;
  if (cost >= 4) return { maxPixels: 6000000 };
  if (cost >= 2) return { maxPixels: 8000000 };
  return { maxPixels: PREVIEW_RENDER_MAX_PIXELS_IMAGE_FILTERED };
}

function previewPaneUpscaleAmountForSurface(surface, overlayCfg) {
  if (!surface || String(surface.name || "") === "preview") return 0;
  if (!overlayCfg || !mediaOverlayConfigHasVisualEffect(overlayCfg)) return 0;
  return 1;
}

function previewPaneUpscaleRenderScaleForSurface(surface, overlayCfg, rect, isVideo = false) {
  const amount = previewPaneUpscaleAmountForSurface(surface, overlayCfg);
  if (!(amount > 0.0001)) return 1;
  const baseW = Math.max(1, Number(rect && rect.w) || 1);
  const baseH = Math.max(1, Number(rect && rect.h) || 1);
  const desiredScale = 1 + amount;
  const maxPixels = isVideo ? 6000000 : 12000000;
  const desiredPixels = baseW * baseH * desiredScale * desiredScale;
  if (desiredPixels <= maxPixels) return desiredScale;
  const cappedScale = Math.sqrt(maxPixels / Math.max(1, baseW * baseH));
  return clampNumber(cappedScale, 1, desiredScale, 1);
}

function previewRenderMaxPixels(surface, isVideo, isVideoPlaying, overlayCfg) {
  if (!surface || String(surface.name || "") !== "preview") {
    return isVideo ? 12000000 : 16000000;
  }
  if (isVideo && isVideoPlaying) {
    return mediaOverlayConfigHasVisualEffect(overlayCfg)
      ? PREVIEW_RENDER_MAX_PIXELS_VIDEO_LIVE
      : PREVIEW_RENDER_MAX_PIXELS_VIDEO;
  }
  if (isVideo) return PREVIEW_RENDER_MAX_PIXELS_VIDEO;
  return mediaOverlayStillImageProfile(overlayCfg).maxPixels;
}

function computePreviewRenderScale(
  surface,
  overlayCfg,
  rect,
  croppedSrcW,
  croppedSrcH,
  isVideo = false,
  pixelScale = 1,
) {
  const isPreview = !!(surface && String(surface.name || "") === "preview");
  const dpr = window.devicePixelRatio || 1;
  const destW = Math.max(1, Number(rect && rect.w) || 1) * dpr * Math.max(1, pixelScale);
  const destH = Math.max(1, Number(rect && rect.h) || 1) * dpr * Math.max(1, pixelScale);
  const srcW = Math.max(1, Number(croppedSrcW) || 1);
  const srcH = Math.max(1, Number(croppedSrcH) || 1);
  const sourceScale = Math.min(srcW / destW, srcH / destH);
  if (!isPreview) {
    if (mediaOverlayConfigHasVisualEffect(overlayCfg)) {
      return previewPaneUpscaleRenderScaleForSurface(surface, overlayCfg, rect, isVideo);
    }
    return 1;
  }
  const maxPixels = previewRenderMaxPixels(surface, isVideo, false, overlayCfg);
  const basePixels =
    Math.max(1, Number(rect && rect.w) || 1) *
    Math.max(1, Number(rect && rect.h) || 1) *
    dpr *
    dpr;
  const maxScale = Math.sqrt(maxPixels / basePixels);
  return clampNumber(sourceScale, 1, maxScale, 1);
}

function getMediaFilterForType(target = undefined) {
  const cfg = resolveMediaOverlayConfigForTarget(target);
  return cfg ? "custom" : "off";
}

function getMediaFilterIntensity() {
  return 1;
}

function parseFilterNumberWithUnit(raw) {
  const m = String(raw || "")
    .trim()
    .match(/^(-?\d*\.?\d+)([a-z%]*)$/i);
  if (!m) return null;
  const value = parseFloat(m[1]);
  if (!Number.isFinite(value)) return null;
  return { value, unit: String(m[2] || "") };
}

function scaleCssFilterString(filterText, intensity) {
  const t = Math.max(
    0,
    Number.isFinite(Number(intensity)) ? Number(intensity) : 1,
  );
  const src = String(filterText || "").trim();
  if (!src || src === "none") return "none";
  if (t <= 0) return "none";
  if (t >= 1) return src;
  const re = /([a-z-]+)\(([^)]+)\)/gi;
  const out = [];
  let matched = false;
  let m = null;
  while ((m = re.exec(src)) !== null) {
    matched = true;
    const fn = String(m[1] || "").toLowerCase();
    const argRaw = String(m[2] || "").trim();
    const parsed = parseFilterNumberWithUnit(argRaw);
    if (!parsed) {
      out.push(`${fn}(${argRaw})`);
      continue;
    }
    const unit = parsed.unit;
    const target = parsed.value;
    let ident = null;
    if (fn === "saturate" || fn === "contrast" || fn === "brightness")
      ident = unit === "%" ? 100 : 1;
    else if (fn === "hue-rotate") ident = 0;
    else if (fn === "grayscale" || fn === "sepia" || fn === "invert") ident = 0;
    if (ident === null) {
      out.push(`${fn}(${argRaw})`);
      continue;
    }
    const next = ident + (target - ident) * t;
    const shown =
      Math.abs(next) >= 100 || Number.isInteger(next)
        ? String(Math.round(next))
        : next.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
    out.push(`${fn}(${shown}${unit})`);
  }
  if (!matched) return src;
  return out.length ? out.join(" ") : "none";
}

function scaleBaseFilterConfig(baseCfg, intensity) {
  if (!baseCfg) return null;
  const t = clampNumber(intensity, 0, 1, 1);
  if (!(t > 0)) return null;
  const out = {};
  for (const key of Object.keys(baseCfg)) {
    const value = baseCfg[key];
    if (key === "color") {
      const scaled = scaleCssFilterString(value, t);
      if (scaled && scaled !== "none") out.color = scaled;
      continue;
    }
    if (key === "forceMonochrome") {
      out.forceMonochrome = !!value && t >= 0.999;
      continue;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      out[key] = value * t;
      continue;
    }
    out[key] = value;
  }
  return out;
}

function animatedMediaFiltersMode() {
  return normalizeAnimatedMediaFiltersValue(
    MEDIA_FILTER_STATE.animatedMode,
    "on",
  );
}

function animatedMediaFiltersEnabledForType(type) {
  const mode = animatedMediaFiltersMode();
  if (mode === "off") return false;
  if (mode === "videos") return type === "video";
  return true;
}

function isGifRecord(rec) {
  const ext = String(rec?.ext || "").toLowerCase();
  if (ext === ".gif") return true;
  const mime = String(rec?.file?.type || "").toLowerCase();
  return mime === "image/gif";
}

function mediaProcessingEnabledForTarget(target) {
  if (typeof target === "undefined" || target === null) return true;
  if (target && typeof target === "object") {
    if (isGifRecord(target)) return false;
  }
  return true;
}

function resizeCanvasBuffer(canvas, width, height) {
  if (!canvas) return;
  const w = Math.max(1, Math.round(width || 1));
  const h = Math.max(1, Math.round(height || 1));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
}

