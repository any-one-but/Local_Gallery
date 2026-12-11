/* Video overlay
   The mouse's controls for an open video: scrub bar, play, skip, mute,
   volume, speed and what happens at the end. Shown by a real mouse move,
   gone after a few still seconds. */

/* =========================================================
       Video overlay (Jo, 2026-12-11)
       =========================================================

   A bar along the bottom of the window while a video is open, for the mouse.
   Like everything in "Mouse controls" it is laid on top of the keys: every
   control calls what a key already calls, or sets the same option.

   - Shown by a real move: the overlay follows the cursor's own rules
     (resetGlobalCursorHideTimer), so it appears exactly when the cursor
     comes back and never for a hand resting on the trackpad.
   - Gone after VIDEO_OVERLAY_HIDE_MS without a move, and at once on a key
     or a scroll over the media. It stays while the pointer is over it, a
     slider is being dragged or one of its lists is open.
   - While it is up the cursor stays (hideGlobalCursor asks
     videoOverlayKeepsCursor), and they go together.
   - It is outside #previewPane, so the click router, the right-click "up"
     and the media wheel leave it alone (mediaWheelTargetIsMedia names it).
   - No control takes focus: a press never leaves a button focused, so the
     keys carry on reaching the gallery.

   What each control is:
   - Scrub bar: drag (or click) to seek. The video is paused for the drag,
     seeked quickly while it moves, landed exactly on release, and plays on
     if it was playing. Hovering shows the time under the pointer.
   - Play / pause: the play/pause key (toggleViewerVideoPlayPause).
   - Back / forward: the skip step (videoSkipStepSeconds, the "Video skip
     step" control), as seekViewerVideo jumps when no key is held.
   - Sound: the Video sound setting (videoAudio), as the mute key.
   - Volume: the app's one volume (appVolume), as Option+Up / Option+Down and
     the Music panel's slider. Dragging it up from a muted video unmutes.
     The wheel over it steps it by APP_VOLUME_STEP.
   - Speed: this session only (VIDEO_PLAYBACK_SPEED, applied by
     normalizeVideoPlaybackRate to every video that opens), not stored.
   - At the end: Video end (videoEndBehavior), as cycleVideoEndBehavior, and
     put on the open video at once. */

const VIDEO_OVERLAY_HIDE_MS = 2500;
const VIDEO_OVERLAY_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const VIDEO_OVERLAY = {
  el: null,
  visible: false,
  hideTimer: 0,
  raf: 0,
  hover: false,
  drag: null, // { kind: "scrub" | "volume", pointerId, wasPlaying, video }
  popup: null,
  lastMoveAt: 0,
};

const VO_ICONS = {
  play: APP_ICON_SVGS.luPlay,
  pause: APP_ICON_SVGS.luPause,
  back: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>',
  forward: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>',
  loop: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>',
  next: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 17 5-5-5-5"/><path d="m13 17 5-5-5-5"/></svg>',
  stop: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 12H3"/><path d="M21 5v14"/><path d="m11 18 6-6-6-6"/></svg>',
};

const VO_END_LABELS = { loop: "Loop", next: "Play next", stop: "Stop at end" };

function videoOverlayVideo() {
  const vids = getActiveMediaVideos();
  return vids.length ? vids[0] : null;
}

// Whether the overlay may be up at all: a video open, nothing over it.
function videoOverlayAllowed() {
  if (BANIC_ACTIVE) return false;
  if (typeof lockScreenIsOpen === "function" && lockScreenIsOpen()) return false;
  if (!cursorMediaIsOpen()) return false;
  const rec = WS.fileById?.get?.(String(WS.preview?.fileId || ""));
  if (!rec || rec.type !== "video") return false;
  return !!videoOverlayVideo();
}

function videoOverlayKeepsCursor() {
  return VIDEO_OVERLAY.visible;
}

function voFormatTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

function voSpeedLabel(rate) {
  return `${Number(rate)}×`;
}

function voButton(cls, label, html) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `voBtn ${cls}`;
  b.setAttribute("aria-label", label);
  b.title = label;
  b.tabIndex = -1;
  b.innerHTML = html;
  return b;
}

function ensureVideoOverlay() {
  if (VIDEO_OVERLAY.el) return VIDEO_OVERLAY.el;
  const el = document.createElement("div");
  el.id = "lgVideoOverlay";
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = `
    <div class="voScrubRow">
      <span class="voTime voTimeNow">0:00</span>
      <div class="voTrack voScrub" data-vo-slider="scrub">
        <div class="voRail"><div class="voBuffered"></div><div class="voFill"></div></div>
        <div class="voKnob"></div>
        <div class="voHoverTime"></div>
      </div>
      <span class="voTime voTimeEnd">0:00</span>
    </div>
    <div class="voControlsRow">
      <div class="voGroup voLeft">
        <span class="voMuteSlot"></span>
        <div class="voTrack voVolume" data-vo-slider="volume">
          <div class="voRail"><div class="voFill"></div></div>
          <div class="voKnob"></div>
        </div>
      </div>
      <div class="voGroup voCenter"></div>
      <div class="voGroup voRight"></div>
    </div>`;
  const mute = voButton("voMute", "Sound", tpVolumeIcon(100));
  el.querySelector(".voMuteSlot").replaceWith(mute);
  const back = voButton("voBack", "Back", VO_ICONS.back);
  const play = voButton("voPlay", "Play", VO_ICONS.play);
  const fwd = voButton("voForward", "Forward", VO_ICONS.forward);
  back.insertAdjacentHTML("beforeend", '<span class="voStep"></span>');
  fwd.insertAdjacentHTML("beforeend", '<span class="voStep"></span>');
  el.querySelector(".voCenter").append(back, play, fwd);
  const speed = voButton("voSpeed voText", "Speed", "1×");
  const end = voButton("voEnd voText", "At the end", "");
  el.querySelector(".voRight").append(speed, end);

  // Nothing in it takes focus or starts a text selection or a drag.
  el.addEventListener("mousedown", (e) => e.preventDefault());
  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  el.addEventListener("pointerenter", () => {
    VIDEO_OVERLAY.hover = true;
  });
  el.addEventListener("pointerleave", () => {
    VIDEO_OVERLAY.hover = false;
    voHideScrubHover();
    voArmHide();
  });
  el.addEventListener("click", voOnClick);
  el.addEventListener("pointerdown", voOnPointerDown);
  el.addEventListener("pointermove", voOnPointerMove);
  el.addEventListener("pointerup", voOnPointerUp);
  el.addEventListener("pointercancel", voOnPointerUp);
  el.addEventListener("lostpointercapture", voOnPointerUp);
  el.addEventListener("wheel", voOnWheel, { passive: false });
  document.body.appendChild(el);
  VIDEO_OVERLAY.el = el;
  return el;
}

/* ----- Showing and hiding ----- */

function showVideoOverlay() {
  if (!videoOverlayAllowed()) return;
  const el = ensureVideoOverlay();
  if (!VIDEO_OVERLAY.visible) {
    VIDEO_OVERLAY.visible = true;
    el.classList.add("voVisible");
    renderVideoOverlay();
    voStartLoop();
  }
  voArmHide();
}

function hideVideoOverlay(opts = null) {
  if (VIDEO_OVERLAY.hideTimer) clearTimeout(VIDEO_OVERLAY.hideTimer);
  VIDEO_OVERLAY.hideTimer = 0;
  if (VIDEO_OVERLAY.drag) voEndDrag(true);
  voClosePopup();
  if (!VIDEO_OVERLAY.visible) return;
  VIDEO_OVERLAY.visible = false;
  VIDEO_OVERLAY.hover = false;
  VIDEO_OVERLAY.el?.classList.remove("voVisible");
  voHideScrubHover();
  if (VIDEO_OVERLAY.raf) cancelAnimationFrame(VIDEO_OVERLAY.raf);
  VIDEO_OVERLAY.raf = 0;
  // The cursor was kept for the overlay; it goes with it.
  if (opts?.withCursor !== false && cursorMediaIsOpen()) hideGlobalCursor();
}

function voArmHide() {
  if (VIDEO_OVERLAY.hideTimer) clearTimeout(VIDEO_OVERLAY.hideTimer);
  VIDEO_OVERLAY.hideTimer = setTimeout(voHideTick, VIDEO_OVERLAY_HIDE_MS);
}

function voHideTick() {
  VIDEO_OVERLAY.hideTimer = 0;
  if (!VIDEO_OVERLAY.visible) return;
  if (VIDEO_OVERLAY.hover || VIDEO_OVERLAY.drag || VIDEO_OVERLAY.popup) {
    voArmHide();
    return;
  }
  hideVideoOverlay();
}

// Registered after the cursor's own listener (stepping-and-slideshow.js), so
// the cursor has already decided whether this move counts: a cursor still
// hidden means it did not.
document.addEventListener(
  "mousemove",
  () => {
    if (!videoOverlayAllowed()) {
      if (VIDEO_OVERLAY.visible) hideVideoOverlay({ withCursor: false });
      return;
    }
    if (document.body.classList.contains("cursor-hidden")) return;
    showVideoOverlay();
  },
  { passive: true },
);

// A key hands back to the keyboard: the overlay goes at once, as the cursor
// does. A scroll does too, unless it is over the overlay itself.
window.addEventListener(
  "keydown",
  (e) => {
    if (!VIDEO_OVERLAY.visible) return;
    if (e.key === "Escape" && VIDEO_OVERLAY.popup) {
      e.preventDefault();
      e.stopImmediatePropagation();
      voClosePopup();
      return;
    }
    if (MOUSE_MODIFIER_KEYS.has(e.key)) return;
    hideVideoOverlay();
  },
  true,
);
window.addEventListener(
  "wheel",
  (e) => {
    if (!VIDEO_OVERLAY.visible) return;
    if (VIDEO_OVERLAY.el && VIDEO_OVERLAY.el.contains(e.target)) return;
    hideVideoOverlay();
  },
  { capture: true, passive: true },
);
window.addEventListener("blur", () => {
  if (VIDEO_OVERLAY.drag) voEndDrag(false);
});

/* ----- Drawing ----- */

function voStartLoop() {
  if (VIDEO_OVERLAY.raf) return;
  const tick = () => {
    VIDEO_OVERLAY.raf = 0;
    if (!VIDEO_OVERLAY.visible) return;
    if (!videoOverlayAllowed()) {
      hideVideoOverlay({ withCursor: false });
      return;
    }
    renderVideoOverlay();
    VIDEO_OVERLAY.raf = requestAnimationFrame(tick);
  };
  VIDEO_OVERLAY.raf = requestAnimationFrame(tick);
}

function voSetText(node, text) {
  if (node && node.textContent !== text) node.textContent = text;
}

function voSetHtml(node, key, html) {
  if (node && node.dataset.voIcon !== key) {
    node.dataset.voIcon = key;
    const extra = node.querySelector(".voStep");
    node.innerHTML = html;
    if (extra) node.append(extra);
  }
}

function renderVideoOverlay() {
  const el = VIDEO_OVERLAY.el;
  const vid = videoOverlayVideo();
  if (!el || !vid) return;
  const d = Number(vid.duration);
  const known = Number.isFinite(d) && d > 0;
  const drag = VIDEO_OVERLAY.drag;
  const t =
    drag && drag.kind === "scrub" ? drag.time : responsiveVideoSeekBaseTime(vid);
  const frac = known ? Math.max(0, Math.min(1, t / d)) : 0;
  const scrub = el.querySelector(".voScrub");
  scrub.style.setProperty("--vo-frac", String(frac));
  let buffered = 0;
  try {
    const b = vid.buffered;
    for (let i = 0; i < b.length; i++) {
      if (b.start(i) <= t + 0.5 && b.end(i) >= t) buffered = b.end(i);
    }
  } catch {}
  scrub.style.setProperty("--vo-buffered", String(known ? Math.min(1, buffered / d) : 0));
  scrub.classList.toggle("voDisabled", !known);
  voSetText(el.querySelector(".voTimeNow"), voFormatTime(t));
  voSetText(el.querySelector(".voTimeEnd"), known ? voFormatTime(d) : "--:--");

  const playing = drag && drag.kind === "scrub" ? drag.wasPlaying : !vid.paused && !vid.ended;
  const play = el.querySelector(".voPlay");
  voSetHtml(play, playing ? "pause" : "play", playing ? VO_ICONS.pause : VO_ICONS.play);
  play.title = playing ? "Pause" : "Play";

  const step = `${videoSkipStepSeconds()}`;
  el.querySelectorAll(".voStep").forEach((s) => voSetText(s, step));
  el.querySelector(".voBack").title = `Back ${step} s`;
  el.querySelector(".voForward").title = `Forward ${step} s`;

  const muted = previewVideoMode() === "muted";
  const vol = appVolumePercent();
  const mute = el.querySelector(".voMute");
  const shown = muted ? 0 : vol;
  voSetHtml(mute, `vol${shown <= 0 ? 0 : shown < 50 ? 1 : 2}`, tpVolumeIcon(shown));
  mute.title = muted ? "Sound off" : "Sound on";
  mute.classList.toggle("voOff", muted);
  const volume = el.querySelector(".voVolume");
  volume.style.setProperty("--vo-frac", String(vol / 100));
  volume.classList.toggle("voMutedTrack", muted);
  volume.title = `Volume ${vol}%`;

  voSetText(el.querySelector(".voSpeed"), voSpeedLabel(VIDEO_PLAYBACK_SPEED));
  const endKey = videoEndBehavior();
  const end = el.querySelector(".voEnd");
  voSetHtml(
    end,
    `end-${endKey}`,
    `${VO_ICONS[endKey] || VO_ICONS.loop}<span>${VO_END_LABELS[endKey] || "Loop"}</span>`,
  );
}

/* ----- Buttons ----- */

function voOnClick(e) {
  e.stopPropagation();
  const target = e.target;
  const item = target.closest(".voPopupItem");
  if (item) {
    voPickPopupItem(item);
    return;
  }
  const btn = target.closest(".voBtn");
  if (!btn) {
    if (!target.closest(".voPopup")) voClosePopup();
    return;
  }
  const vid = videoOverlayVideo();
  if (btn.classList.contains("voSpeed") || btn.classList.contains("voEnd")) {
    const kind = btn.classList.contains("voSpeed") ? "speed" : "end";
    if (VIDEO_OVERLAY.popup?.kind === kind) voClosePopup();
    else voOpenPopup(kind, btn);
    return;
  }
  voClosePopup();
  if (!vid) return;
  if (btn.classList.contains("voPlay")) toggleViewerVideoPlayPause();
  else if (btn.classList.contains("voBack")) voSkip(-1);
  else if (btn.classList.contains("voForward")) voSkip(1);
  else if (btn.classList.contains("voMute")) voToggleMute();
  renderVideoOverlay();
}

function voSkip(dir) {
  const vid = videoOverlayVideo();
  if (!vid) return;
  const d = Number(vid.duration);
  let t = responsiveVideoSeekBaseTime(vid) + dir * videoSkipStepSeconds();
  t = Math.max(0, Number.isFinite(d) ? Math.min(d, t) : t);
  requestResponsiveVideoSeek(vid, t, { fast: true, direct: true });
}

function voToggleMute() {
  const muted = previewVideoMode() === "muted";
  // Sound back on at a volume of 0 would still be silent.
  if (muted && appVolumePercent() <= 0) voSetVolume(50);
  setDefaultVideoAudioMode(muted ? "unmuted" : "muted", { quiet: true });
}

function voSetVolume(percent) {
  const v = normalizeAppVolumeValue(Math.round(Number(percent) || 0));
  if (v !== appVolumePercent()) setOptionValue("appVolume", v);
  applyAppVolumeEverywhere();
  if (v > 0 && previewVideoMode() === "muted")
    setDefaultVideoAudioMode("unmuted", { quiet: true });
  return v;
}

function voOnWheel(e) {
  const volume = e.target.closest?.(".voVolume, .voMute");
  e.preventDefault();
  e.stopPropagation();
  if (!volume) return;
  const dy = Number(e.deltaY) || -(Number(e.deltaX) || 0);
  if (!dy) return;
  VIDEO_OVERLAY.wheelAcc = (VIDEO_OVERLAY.wheelAcc || 0) + dy;
  if (Math.abs(VIDEO_OVERLAY.wheelAcc) < 30) return;
  const dir = VIDEO_OVERLAY.wheelAcc < 0 ? 1 : -1;
  VIDEO_OVERLAY.wheelAcc = 0;
  voSetVolume(appVolumePercent() + dir * APP_VOLUME_STEP);
  metaScheduleSave();
  renderVideoOverlay();
}

/* ----- Lists: speed and what happens at the end ----- */

function voOpenPopup(kind, anchor) {
  voClosePopup();
  const el = VIDEO_OVERLAY.el;
  const pop = document.createElement("div");
  pop.className = "voPopup";
  const items =
    kind === "speed"
      ? VIDEO_OVERLAY_SPEEDS.map((r) => ({
          value: String(r),
          label: r === 1 ? "Normal" : voSpeedLabel(r),
          on: r === VIDEO_PLAYBACK_SPEED,
        }))
      : VIDEO_END_BEHAVIOR_CYCLE.map((c) => ({
          value: c.value,
          label: VO_END_LABELS[c.value] || c.label,
          icon: VO_ICONS[c.value],
          on: c.value === videoEndBehavior(),
        }));
  const title = document.createElement("div");
  title.className = "voPopupTitle";
  title.textContent = kind === "speed" ? "Speed" : "At the end";
  pop.append(title);
  for (const it of items) {
    const b = document.createElement("button");
    b.type = "button";
    b.tabIndex = -1;
    b.className = "voPopupItem" + (it.on ? " voOn" : "");
    b.dataset.kind = kind;
    b.dataset.value = it.value;
    b.innerHTML = `<span class="voPopupIcon">${it.icon || ""}</span><span>${it.label}</span><span class="voPopupCheck"></span>`;
    pop.append(b);
  }
  el.append(pop);
  // Over its button, kept inside the bar's width.
  const a = anchor.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  const w = pop.offsetWidth;
  let left = a.left + a.width / 2 - box.left - w / 2;
  left = Math.max(0, Math.min(box.width - w, left));
  pop.style.left = `${left}px`;
  anchor.classList.add("voPressed");
  VIDEO_OVERLAY.popup = { kind, el: pop, anchor };
}

function voClosePopup() {
  const p = VIDEO_OVERLAY.popup;
  if (!p) return;
  p.el.remove();
  p.anchor.classList.remove("voPressed");
  VIDEO_OVERLAY.popup = null;
}

function voPickPopupItem(item) {
  const kind = item.dataset.kind;
  const value = item.dataset.value;
  if (kind === "speed") setVideoPlaybackSpeed(Number(value));
  else setVideoEndBehaviorNow(value);
  voClosePopup();
  renderVideoOverlay();
}

function setVideoPlaybackSpeed(rate) {
  const r = VIDEO_OVERLAY_SPEEDS.includes(rate) ? rate : 1;
  VIDEO_PLAYBACK_SPEED = r;
  for (const vid of getActiveMediaVideos()) {
    if (videoScrubIsHolding(vid)) continue;
    normalizeVideoPlaybackRate(vid);
  }
}

// The same option as cycleVideoEndBehavior, put on the open video at once
// (otherwise it waits for the next file), as the preview's render does.
function setVideoEndBehaviorNow(value) {
  if (!VIDEO_END_BEHAVIOR_CYCLE.some((c) => c.value === value)) return;
  setOptionValue("videoEndBehavior", value);
  metaScheduleSave();
  if (WS.view.slideshowActive) return;
  const vid = previewVideoEl;
  if (!vid) return;
  vid.loop = value === "loop";
  vid.onended =
    value === "next"
      ? () => {
          if (!WS.view.slideshowActive) viewerStep(1);
        }
      : null;
}

/* ----- Sliders: the scrub bar and the volume ----- */

function voFracForEvent(track, e) {
  const r = track.getBoundingClientRect();
  if (r.width <= 0) return 0;
  return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
}

function voOnPointerDown(e) {
  if (e.button !== 0) return;
  const track = e.target.closest?.("[data-vo-slider]");
  if (!track) return;
  e.preventDefault();
  e.stopPropagation();
  voClosePopup();
  const kind = track.dataset.voSlider;
  const vid = videoOverlayVideo();
  if (kind === "scrub") {
    const d = Number(vid?.duration);
    if (!vid || !Number.isFinite(d) || d <= 0) return;
    const wasPlaying = !vid.paused && !vid.ended;
    // Paused for the drag, and held paused: the preview restarts a video on
    // every canplay (each seek) unless the user paused it.
    setPreviewVideoUserPauseLock(WS.preview?.fileId || "", true);
    try {
      vid.pause();
    } catch {}
    VIDEO_OVERLAY.drag = {
      kind,
      track,
      pointerId: e.pointerId,
      wasPlaying,
      video: vid,
      time: responsiveVideoSeekBaseTime(vid),
    };
  } else {
    VIDEO_OVERLAY.drag = { kind, track, pointerId: e.pointerId };
  }
  track.classList.add("voDragging");
  try {
    track.setPointerCapture(e.pointerId);
  } catch {}
  voDragTo(e);
}

function voDragTo(e) {
  const drag = VIDEO_OVERLAY.drag;
  if (!drag) return;
  const frac = voFracForEvent(drag.track, e);
  if (drag.kind === "scrub") {
    const vid = drag.video;
    const d = Number(vid.duration);
    if (!vid.isConnected || !Number.isFinite(d) || d <= 0) return;
    drag.time = frac * d;
    requestResponsiveVideoSeek(vid, drag.time, { fast: true, direct: true, resume: false });
    voShowScrubHover(drag.track, frac, drag.time);
  } else {
    voSetVolume(frac * 100);
  }
  renderVideoOverlay();
}

function voOnPointerMove(e) {
  const drag = VIDEO_OVERLAY.drag;
  if (drag && e.pointerId === drag.pointerId) {
    voDragTo(e);
    return;
  }
  const scrub = e.target.closest?.(".voScrub");
  if (!scrub) {
    voHideScrubHover();
    return;
  }
  const vid = videoOverlayVideo();
  const d = Number(vid?.duration);
  if (!Number.isFinite(d) || d <= 0) return;
  const frac = voFracForEvent(scrub, e);
  voShowScrubHover(scrub, frac, frac * d);
}

function voOnPointerUp(e) {
  const drag = VIDEO_OVERLAY.drag;
  if (!drag || (e.pointerId != null && e.pointerId !== drag.pointerId)) return;
  voEndDrag(false);
}

function voEndDrag(cancelled) {
  const drag = VIDEO_OVERLAY.drag;
  if (!drag) return;
  VIDEO_OVERLAY.drag = null;
  drag.track.classList.remove("voDragging");
  try {
    drag.track.releasePointerCapture(drag.pointerId);
  } catch {}
  if (drag.kind === "scrub") {
    const vid = drag.video;
    setPreviewVideoUserPauseLock(WS.preview?.fileId || "", !drag.wasPlaying);
    if (vid.isConnected) {
      // One exact landing, then on as it was.
      requestResponsiveVideoSeek(vid, drag.time, {
        fast: false,
        direct: true,
        resume: drag.wasPlaying,
      });
      if (drag.wasPlaying) {
        try {
          const p = vid.play();
          if (p && typeof p.catch === "function") p.catch(() => {});
        } catch {}
      }
    }
    if (!VIDEO_OVERLAY.hover || cancelled) voHideScrubHover();
  } else {
    metaScheduleSave();
  }
  if (VIDEO_OVERLAY.visible) {
    renderVideoOverlay();
    voArmHide();
  }
}

function voShowScrubHover(track, frac, time) {
  const tip = track.querySelector(".voHoverTime");
  if (!tip) return;
  voSetText(tip, voFormatTime(time));
  tip.style.left = `${frac * 100}%`;
  track.classList.add("voHovering");
}

function voHideScrubHover() {
  const el = VIDEO_OVERLAY.el;
  if (!el) return;
  if (VIDEO_OVERLAY.drag?.kind === "scrub") return;
  el.querySelector(".voScrub")?.classList.remove("voHovering");
}
