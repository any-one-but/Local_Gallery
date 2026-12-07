/* Video controls
   Audio modes, the control pane and responsive seeking. */

function normalizeVideoAudioModeValue(value) {
  const raw = String(value || "")
    .trim()
    .toLowerCase();
  return raw === "muted" ? "muted" : "unmuted";
}

function previewVideoMode() {
  const opt = WS.meta && WS.meta.options ? WS.meta.options : null;
  return opt ? normalizeVideoAudioModeValue(opt.videoAudio) : "unmuted";
}

function applyDefaultVideoAudioModeToActiveVideos(mode = previewVideoMode()) {
  const muted = normalizeVideoAudioModeValue(mode) === "muted";
  if (previewVideoEl && previewVideoEl.style.display !== "none") {
    previewVideoEl.muted = muted || BANIC_ACTIVE;
  }
}

function setDefaultVideoAudioMode(mode, options = {}) {
  if (!WS.meta) return false;
  const next = normalizeVideoAudioModeValue(mode);
  if (previewVideoMode() !== next) setOptionValue("videoAudio", next);
  applyDefaultVideoAudioModeToActiveVideos(next);
  if (!options.quiet) {
    showStatusMessage(
      `Video audio: ${next === "muted" ? "Muted" : "Unmuted"}`,
      "playback",
    );
  }
  return true;
}

function toggleDefaultVideoAudioMode() {
  return setDefaultVideoAudioMode(
    previewVideoMode() === "muted" ? "unmuted" : "muted",
  );
}

function normalizePreviewVideoPauseLockId(fileId) {
  const id = String(fileId || "");
  return id || null;
}

function setPreviewVideoUserPauseLock(fileId, locked) {
  PREVIEW_VIDEO_USER_PAUSE_FILE_ID = locked
    ? normalizePreviewVideoPauseLockId(fileId)
    : null;
}

function previewVideoUserPausedFor(fileId) {
  const id = normalizePreviewVideoPauseLockId(fileId);
  return !!id && PREVIEW_VIDEO_USER_PAUSE_FILE_ID === id;
}

function syncPreviewVideoUserPauseLockToItem(fileId) {
  const id = normalizePreviewVideoPauseLockId(fileId);
  if (PREVIEW_VIDEO_USER_PAUSE_FILE_ID && PREVIEW_VIDEO_USER_PAUSE_FILE_ID !== id)
    PREVIEW_VIDEO_USER_PAUSE_FILE_ID = null;
}

function videoSkipStepSeconds() {
  const opt = WS.meta && WS.meta.options ? WS.meta.options : null;
  const raw = opt ? String(opt.videoSkipStep || "10") : "10";
  const v = parseInt(raw, 10);
  return Number.isFinite(v) ? v : 10;
}

function videoEndBehavior() {
  const opt = WS.meta && WS.meta.options ? WS.meta.options : null;
  return opt ? String(opt.videoEndBehavior || "loop") : "loop";
}

function clearResponsiveVideoSeekWatchdog(state) {
  if (!state || !state.watchdog) return;
  clearTimeout(state.watchdog);
  state.watchdog = 0;
}

function playAfterResponsiveVideoSeek(video, state) {
  if (!video || !state || !state.resumeAfterSeek || video.ended) return;
  try {
    const promise = video.play();
    if (promise && typeof promise.catch === "function") promise.catch(() => {});
  } catch {}
}

function settleResponsiveVideoSeek(video, state) {
  if (!video || !state || !state.inFlight) return;
  clearResponsiveVideoSeekWatchdog(state);
  state.inFlight = false;
  state.activeTarget = null;
  state.activeFast = null;
  try { MediaFilterEngine.requestRender(); } catch {}
  if (state.pending) {
    applyPendingResponsiveVideoSeek(video, state);
    return;
  }
  playAfterResponsiveVideoSeek(video, state);
  state.resumeAfterSeek = false;
}

function getResponsiveVideoSeekState(video) {
  if (!video) return null;
  let state = RESPONSIVE_VIDEO_SEEK_STATES.get(video);
  if (state) return state;
  state = {
    pending: null,
    inFlight: false,
    activeTarget: null,
    activeFast: null,
    resumeAfterSeek: false,
    watchdog: 0,
    token: 0,
    preparedSeek: null,
  };
  RESPONSIVE_VIDEO_SEEK_STATES.set(video, state);
  video.addEventListener("seeked", () => {
    settleResponsiveVideoSeek(video, state);
  });
  video.addEventListener("emptied", () => {
    cancelResponsiveVideoSeek(video);
  });
  return state;
}

function cancelResponsiveVideoSeek(video) {
  const state = video ? RESPONSIVE_VIDEO_SEEK_STATES.get(video) : null;
  if (!state) return;
  disposePreparedVideoSeek(state);
  clearResponsiveVideoSeekWatchdog(state);
  state.pending = null;
  state.inFlight = false;
  state.activeTarget = null;
  state.activeFast = null;
  state.resumeAfterSeek = false;
  state.token++;
}

function videoTimeIsBuffered(video, time, margin = 0.2) {
  const ranges = video?.buffered;
  if (!ranges) return false;
  const target = Number(time);
  if (!Number.isFinite(target)) return false;
  for (let i = 0; i < ranges.length; i++) {
    try {
      if (target >= ranges.start(i) - margin && target <= ranges.end(i) + margin)
        return true;
    } catch {}
  }
  return false;
}

function disposePreparedVideoSeek(state, preserveElement = false) {
  const job = state?.preparedSeek || null;
  if (!job) return;
  state.preparedSeek = null;
  if (job.commitTimer) clearTimeout(job.commitTimer);
  job.commitTimer = 0;
  const el = job.el;
  if (!el) return;
  el.onloadedmetadata = null;
  el.onseeked = null;
  el.onerror = null;
  if (preserveElement) return;
  try { el.pause(); } catch {}
  try {
    el.removeAttribute("src");
    el.load();
  } catch {}
  try { el.remove(); } catch {}
}

function preparedVideoSeekSurface(video) {
  if (video && video === previewVideoEl) return "preview";
  return "";
}

function preparedVideoSeekFileId(video, surface) {
  if (surface === "preview")
    return String(video?.dataset?.previewFileId || WS.preview?.fileId || "");
  return "";
}

function preparedVideoSeekIsCurrent(video, job) {
  if (!video || !job) return false;
  if (job.surface === "preview") {
    return (
      video === previewVideoEl &&
      String(WS.preview?.fileId || "") === job.fileId &&
      String(video.dataset.previewFileId || "") === job.fileId
    );
  }
  return false;
}

function commitPreparedVideoSeek(video, state, job, requestToken) {
  if (
    !state ||
    state.preparedSeek !== job ||
    job.requestToken !== requestToken ||
    !preparedVideoSeekIsCurrent(video, job)
  )
    return false;

  const prepared = job.el;
  const outgoing = video;
  const src = String(job.src || "");
  const resume = !!job.resume;
  const target = Number(job.target) || 0;
  if (!prepared || prepared.readyState < 2) return false;

  // The active and prepared elements use the same resource. Avoid allowing an
  // older cached copy to replace the newly-decoded frame during the rerender.
  const cached = PRELOAD_CACHE instanceof Map ? PRELOAD_CACHE.get(src) : null;
  if (cached && cached !== prepared && cached !== outgoing) {
    PRELOAD_CACHE.delete(src);
    stopCachedMediaElement(cached);
  } else if (PRELOAD_CACHE instanceof Map) {
    PRELOAD_CACHE.delete(src);
  }

  prepared.onloadedmetadata = null;
  prepared.onseeked = null;
  prepared.onerror = null;
  if (job.commitTimer) clearTimeout(job.commitTimer);
  job.commitTimer = 0;
  prepared.className = outgoing.className;
  prepared.style.cssText = outgoing.style.cssText;
  prepared.controls = outgoing.controls;
  prepared.autoplay = outgoing.autoplay;
  prepared.loop = outgoing.loop;
  prepared.muted = outgoing.muted;
  prepared.volume = outgoing.volume;
  prepared.playbackRate = outgoing.playbackRate;
  prepared.defaultPlaybackRate = outgoing.defaultPlaybackRate;
  prepared.poster = outgoing.poster || BLACK_POSTER_URL;
  prepared.onloadeddata = outgoing.onloadeddata;
  prepared.oncanplay = outgoing.oncanplay;
  prepared.onplaying = outgoing.onplaying;
  prepared.onended = outgoing.onended;
  prepared.onerror = outgoing.onerror;
  prepared.__lgPreviewFrameToken = outgoing.__lgPreviewFrameToken;
  prepared.setAttribute(
    "data-dir-path",
    outgoing.getAttribute("data-dir-path") || "",
  );
  if (job.surface === "preview")
    prepared.dataset.previewFileId = job.fileId;

  state.preparedSeek = null;
  if (outgoing.parentElement) outgoing.parentElement.replaceChild(prepared, outgoing);
  else if (previewViewportBox) previewViewportBox.appendChild(prepared);

  previewVideoEl = wirePreviewVideoElement(prepared);
  resetPreviewVideoTransientHandlers(outgoing);
  cancelResponsiveVideoSeek(outgoing);
  stopCachedMediaElement(outgoing);

  // Reconnect the active filter surface without rerendering the viewer. The
  // prepared element already has the decoded target and the outgoing element's
  // item handlers, so the DOM replacement remains a single visual operation.
  const rec = WS.fileById.get(job.fileId) || null;
  if (rec) {
    syncMediaFilterSurface(
      "preview",
      previewVideoEl,
      previewViewportBox,
      "video",
      rec,
    );
  }
  const active = previewVideoEl;
  if (active) {
    try {
      if (Math.abs((Number(active.currentTime) || 0) - target) > 0.04)
        active.currentTime = target;
    } catch {}
    if (resume) {
      try {
        const promise = active.play();
        if (promise && typeof promise.catch === "function")
          promise.catch(() => {});
      } catch {}
    } else {
      try { active.pause(); } catch {}
    }
  }
  try { MediaFilterEngine.requestRender(); } catch {}
  return true;
}

function requestPreparedVideoSeek(video, state, target, resume) {
  const surface = preparedVideoSeekSurface(video);
  if (!surface || !state) return false;
  const src = String(video.currentSrc || video.getAttribute("src") || "");
  const fileId = preparedVideoSeekFileId(video, surface);
  if (!src || !fileId) return false;

  let job = state.preparedSeek;
  if (!job || job.src !== src || job.fileId !== fileId) {
    disposePreparedVideoSeek(state);
    const el = document.createElement("video");
    prepareMediaElementForCanvas(el);
    el.preload = "auto";
    el.playsInline = true;
    el.controls = false;
    el.autoplay = false;
    el.muted = true;
    el.poster = video.poster || BLACK_POSTER_URL;
    el.style.position = "fixed";
    el.style.left = "-2px";
    el.style.top = "-2px";
    el.style.width = "1px";
    el.style.height = "1px";
    el.style.opacity = "0";
    el.style.pointerEvents = "none";
    el.style.zIndex = "-1";
    job = {
      el,
      src,
      fileId,
      surface,
      target,
      resume: !!resume,
      requestToken: 0,
      commitTimer: 0,
    };
    state.preparedSeek = job;
    document.body.appendChild(el);
    el.src = src;
    try { el.load(); } catch {}
  }

  job.target = target;
  job.resume = job.resume || !!resume;
  if (job.commitTimer) {
    clearTimeout(job.commitTimer);
    job.commitTimer = 0;
  }
  const requestToken = ++job.requestToken;
  const commit = () => {
    if (
      state.preparedSeek !== job ||
      job.requestToken !== requestToken ||
      Math.abs((Number(job.el.currentTime) || 0) - job.target) > 0.12
    )
      return;
    if (typeof job.el.requestVideoFrameCallback === "function") {
      try {
        job.el.requestVideoFrameCallback(() =>
          commitPreparedVideoSeek(video, state, job, requestToken),
        );
        if (job.commitTimer) clearTimeout(job.commitTimer);
        job.commitTimer = setTimeout(
          () => commitPreparedVideoSeek(video, state, job, requestToken),
          140,
        );
        return;
      } catch {}
    }
    commitPreparedVideoSeek(video, state, job, requestToken);
  };
  const seekPrepared = () => {
    if (state.preparedSeek !== job || job.requestToken !== requestToken) return;
    try {
      job.el.currentTime = job.target;
    } catch {
      return;
    }
    if (!job.el.seeking && job.el.readyState >= 2)
      requestAnimationFrame(commit);
  };
  job.el.onloadedmetadata = seekPrepared;
  job.el.onseeked = commit;
  job.el.onerror = () => {
    if (state.preparedSeek !== job) return;
    disposePreparedVideoSeek(state);
    state.pending = { time: target, fast: true, resume: !!resume };
    if (!state.inFlight) applyPendingResponsiveVideoSeek(video, state);
  };
  if (job.el.readyState >= 1) seekPrepared();
  return true;
}

function applyPendingResponsiveVideoSeek(video, state) {
  if (!video || !state || state.inFlight || !state.pending) return false;
  const request = state.pending;
  state.pending = null;
  state.inFlight = true;
  state.activeTarget = request.time;
  state.activeFast = request.fast;
  state.resumeAfterSeek = state.resumeAfterSeek || request.resume;
  const token = ++state.token;
  try {
    if (
      request.fast &&
      !videoTimeIsBuffered(video, request.time) &&
      typeof video.fastSeek === "function"
    )
      video.fastSeek(request.time);
    else
      video.currentTime = request.time;
  } catch {
    try {
      video.currentTime = request.time;
    } catch {
      state.inFlight = false;
      state.activeTarget = null;
      state.activeFast = null;
      state.resumeAfterSeek = false;
      return false;
    }
  }

  // WebKit can report the player as paused while it locates a distant
  // keyframe. Reassert the pre-seek play state immediately and once settled.
  playAfterResponsiveVideoSeek(video, state);
  clearResponsiveVideoSeekWatchdog(state);
  // A seek WebKit never answers leaves the picture frozen for good. Ask again
  // (twice), then fall back to a keyframe seek, before giving up on it.
  let retries = 0;
  const watch = () => {
    if (state.token !== token) return;
    if (video.seeking && retries < 3) {
      retries++;
      try {
        if (retries === 3 && typeof video.fastSeek === "function")
          video.fastSeek(request.time);
        else video.currentTime = request.time;
      } catch {}
      state.watchdog = setTimeout(watch, 1500);
      return;
    }
    settleResponsiveVideoSeek(video, state);
  };
  state.watchdog = setTimeout(watch, 1500);
  requestAnimationFrame(() => {
    if (state.token !== token || !state.inFlight) return;
    if (!video.seeking) settleResponsiveVideoSeek(video, state);
  });
  return true;
}

function requestResponsiveVideoSeek(video, targetTime, options = null) {
  if (!video) return false;
  const duration = Number(video.duration);
  if (!Number.isFinite(duration) || duration <= 0) return false;
  const target = Math.max(0, Math.min(duration, Number(targetTime) || 0));
  const opts = options && typeof options === "object" ? options : {};
  const state = getResponsiveVideoSeekState(video);
  if (!state) return false;
  const resume =
    typeof opts.resume === "boolean"
      ? opts.resume
      : state.resumeAfterSeek || (!video.paused && !video.ended);
  const fast = opts.fast !== false;
  // The prepared-seek path keeps the live video playing while an offscreen clone
  // reloads the source and seeks to the (unbuffered) target, then swaps it in.
  // That's smooth for scrubbing, but for a skip it defers the jump until the
  // clone catches up — the "pauses and lags instead of jumping" behavior. Skip
  // callers pass { direct: true } to force an immediate native seek instead.
  if (
    !opts.direct &&
    !videoTimeIsBuffered(video, target) &&
    preparedVideoSeekSurface(video)
  ) {
    state.resumeAfterSeek = state.resumeAfterSeek || resume;
    state.pending = null;
    return requestPreparedVideoSeek(video, state, target, resume);
  }
  // A fresh direct request supersedes any in-flight prepared seek.
  if (opts.direct && state.preparedSeek) disposePreparedVideoSeek(state);
  if (state.preparedSeek) disposePreparedVideoSeek(state);
  if (
    state.pending &&
    Math.abs(Number(state.pending.time) - target) < 0.005 &&
    state.pending.fast === fast
  ) {
    state.pending.resume = state.pending.resume || resume;
    state.resumeAfterSeek = state.resumeAfterSeek || resume;
    return true;
  }
  if (
    state.inFlight &&
    !state.pending &&
    state.activeTarget !== null &&
    Math.abs(Number(state.activeTarget) - target) < 0.005 &&
    state.activeFast === fast
  ) {
    state.resumeAfterSeek = state.resumeAfterSeek || resume;
    return true;
  }
  state.pending = {
    time: target,
    fast,
    resume,
  };
  state.resumeAfterSeek = state.resumeAfterSeek || resume;
  if (!state.inFlight) return applyPendingResponsiveVideoSeek(video, state);
  return true;
}

function responsiveVideoSeekBaseTime(video) {
  const state = video ? RESPONSIVE_VIDEO_SEEK_STATES.get(video) : null;
  if (
    state?.preparedSeek &&
    Number.isFinite(Number(state.preparedSeek.target))
  )
    return Number(state.preparedSeek.target);
  if (state?.pending && Number.isFinite(Number(state.pending.time)))
    return Number(state.pending.time);
  if (
    state &&
    state.activeTarget !== null &&
    Number.isFinite(Number(state.activeTarget))
  )
    return Number(state.activeTarget);
  return Math.max(0, Number(video?.currentTime) || 0);
}

