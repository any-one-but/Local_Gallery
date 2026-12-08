/* Thumbnail loading
   The thumbnail observer and queue, native thumbnails and recovering broken
   ones. */

/* === Passive-thumbnail loader =========================================
   Grid/folder thumbnails register here instead of assigning `src` at render
   time. An IntersectionObserver loads thumbnails on/near the viewport,
   nearest-to-center first, THUMB_MAX_IMG_CONCURRENT at a time, so visible
   rows fill in fast; thumbs scrolled far away are evicted and reload when
   they return. Active preview-pane media is NOT routed here. In the app a
   tile loads a small generated JPEG (or a transparent pixel while one is
   made -- see "Thumbnails not made yet"), never a big original, so the limit
   can be generous: it was 6, sized for full-size originals, and a screen of
   a hundred cards then filled six at a time.

   Slot accounting is derived from a live Set of in-flight elements (pruned of
   anything disconnected), rather than a running counter — so a thumbnail that
   gets removed mid-load (re-render / virtualization) can never permanently
   occupy a slot and stall future loads. */
const THUMB_MAX_IMG_CONCURRENT = 24;
const THUMB_MAX_VIDEO_CONCURRENT = 2;
const THUMB_WANTED = new Set();
const THUMB_LOADING = new Set();
let THUMB_REPRIORITIZE_RAF = 0;
const THUMB_OBSERVER =
  typeof IntersectionObserver === "function"
    ? new IntersectionObserver(onThumbIntersect, {
        root: null,
        rootMargin: "150% 0% 150% 0%",
      })
    : null;

function thumbElKind(el) {
  return el && el.tagName === "VIDEO" ? "video" : "img";
}

function registerThumbEl(el, src, opts = null) {
  if (!el || !src || !el.dataset) return false;
  const kind = (opts && opts.kind) || thumbElKind(el);
  el.dataset.thumbKind = kind;
  el.dataset.thumbSrc = src;
  el.dataset.thumbState = "idle";
  if (REVEALED_THUMB_SRCS.has(src)) {
    // This source already decoded once this session, so the browser still has
    // the bitmap cached. Start it opaque so rebuilds don't blink blank.
    el.classList.remove("thumbPending");
    el.classList.remove("thumbLoaded");
    el.classList.add("thumbLoadedInstant");
  } else {
    // Opaque dark pending tile (see .thumbPending CSS). Never opacity:0 — that
    // punched a hole under the frosted title strip until decode completed.
    el.classList.add("thumbPending");
    el.classList.remove("thumbLoaded");
    el.classList.remove("thumbLoadedInstant");
    try {
      el.alt = "";
    } catch {}
  }
  if (!el.__thumbBound) {
    el.__thumbBound = true;
    const settled = () => onThumbLoadSettled(el);
    el.addEventListener(kind === "video" ? "loadeddata" : "load", settled);
    el.addEventListener("error", settled);
  }
  if (!THUMB_OBSERVER) {
    assignThumbSrc(el);
    return true;
  }
  if (
    kind === "img" &&
    BROKEN_THUMB_REC_IDS.size &&
    el.classList.contains("folderThumb") &&
    BROKEN_THUMB_REC_IDS.has(String(el.dataset.dirPreviewId || ""))
  ) {
    // Known not to load: Blank as soon as its card is in the page (the
    // builder puts it there in this same task), before anything is painted.
    queueMicrotask(() => {
      if (el.isConnected) replaceBrokenThumbWithBlank(el);
    });
    return true;
  }
  // The picture this card wants is still held from the grid it replaces
  // ("Keeping pictures through a re-render"): take it now, so the card is
  // drawn with it. Left to the observer it would wait a frame or two for the
  // "is it on screen" answer, and a Set's grid of files -- whose cards get
  // their picture no other way -- blinked empty on every re-render.
  if (kind === "img" && THUMB_HOLD.size) {
    const ready = thumbSrcIfReady(el);
    if (ready && THUMB_HOLD.has(ready)) assignThumbSrc(el);
  }
  try {
    THUMB_OBSERVER.observe(el);
    THUMB_OBSERVED.add(el);
  } catch {}
  return true;
}

// The same, for cards already built when their pictures were set aside: a
// new grid is built first and the old one let go of after, so its cards
// found nothing held when they were made.
function assignHeldThumbsNow(container) {
  if (!THUMB_HOLD.size || !container || !container.querySelectorAll) return;
  const idle = container.querySelectorAll('img[data-thumb-state="idle"]');
  for (let i = 0; i < idle.length; i++) {
    const ready = thumbSrcIfReady(idle[i]);
    if (ready && THUMB_HOLD.has(ready)) assignThumbSrc(idle[i]);
  }
}

// The source assignThumbSrc would give `el` this moment, when that needs
// nothing made or asked for; "" otherwise. Mirrors nativeThumbForImgEl.
function thumbSrcIfReady(el) {
  if (!el || !el.dataset) return "";
  const own = String(el.dataset.thumbSrc || "");
  if (!nativeThumbnailsActive() || el.tagName !== "IMG") return own;
  const recId = String(el.dataset.dirPreviewId || el.dataset.fileId || "");
  const rec = recId ? WS.fileById.get(recId) : null;
  if (!rec || (rec.type !== "image" && rec.type !== "video")) return own;
  const key = nativeThumbKeyForRecord(rec);
  if (!key) return own;
  const cached = NATIVE_THUMB_INDEX.get(key);
  if (cached) return cached;
  const earlier = NATIVE_THUMB_LAST_BY_REC.get(recId);
  if (earlier) return earlier;
  if (rec.type === "video") return "";
  const bytes = Number(rec.size);
  return Number.isFinite(bytes) &&
    bytes > 0 &&
    bytes <= NATIVE_THUMB_ORIGINAL_FALLBACK_MAX_BYTES
    ? own
    : "";
}

// The generated thumbnail's place in NATIVE_THUMB_INDEX: the file, the size
// in use and, for a video, its chosen frame.
function nativeThumbKeyForRecord(rec) {
  const path = nativePathForRecord(rec);
  if (!path) return "";
  const frameTime =
    rec.type === "video" ? metaGetVideoThumbnailTimeForRecord(rec) : null;
  const ftKey = Number.isFinite(frameTime) ? Math.round(frameTime * 1000) : "d";
  const thumbEdge = fullResThumbnailsEnabled()
    ? FULL_QUALITY_THUMB_EDGE
    : NATIVE_THUMB_EDGE;
  return `${path}::${thumbEdge}::${ftKey}`;
}

// ---- Native downscaled thumbnails ----------------------------------------
// Route lazy <img> thumbnails through the app's thumbnail cache so
// grids load small JPEGs instead of full-resolution media. Bulletproof: if a
// cached thumb isn't ready we fall back to a placeholder (or, for small files, the
// original), then swap in the lighter thumbnail once generated. The full-size viewer
// bypasses assignThumbSrc, so it stays full-resolution.
const NATIVE_THUMB_INDEX = new Map(); // `${path}::${edge}` -> asset URL
// Same reasoning as REVEALED_THUMB_SRCS: a pure lookup cache, capped so a long
// session over a large library cannot grow it without limit. A dropped entry
// just means one more round-trip to the thumbnail cache on disk.
const NATIVE_THUMB_INDEX_LIMIT = 20000;
// url -> key, so a failed thumbnail can be forgotten without scanning the index.
const NATIVE_THUMB_KEY_BY_URL = new Map();
// File record id -> the last generated thumbnail made for it. When the
// one a card wants is still being made (a new video frame, the other size),
// the card shows this meanwhile instead of an empty tile, and the new one
// replaces it when it lands -- so stepping a video thumbnail's frame with a
// held Cmd+arrow never blanks the card between frames. The record id carries
// the file's size and modification time, so a changed file never gets its
// old picture.
const NATIVE_THUMB_LAST_BY_REC = new Map();
function rememberLastNativeThumb(recId, url) {
  if (!recId || !url) return;
  NATIVE_THUMB_LAST_BY_REC.delete(recId);
  NATIVE_THUMB_LAST_BY_REC.set(recId, url);
  while (NATIVE_THUMB_LAST_BY_REC.size > NATIVE_THUMB_INDEX_LIMIT) {
    const oldest = NATIVE_THUMB_LAST_BY_REC.keys().next();
    if (oldest.done) break;
    NATIVE_THUMB_LAST_BY_REC.delete(oldest.value);
  }
}
function rememberNativeThumb(key, url) {
  if (!key || !url) return;
  if (NATIVE_THUMB_INDEX.has(key)) {
    NATIVE_THUMB_KEY_BY_URL.delete(NATIVE_THUMB_INDEX.get(key));
    NATIVE_THUMB_INDEX.delete(key);
  }
  NATIVE_THUMB_INDEX.set(key, url);
  NATIVE_THUMB_KEY_BY_URL.set(url, key);
  while (NATIVE_THUMB_INDEX.size > NATIVE_THUMB_INDEX_LIMIT) {
    const oldest = NATIVE_THUMB_INDEX.entries().next();
    if (oldest.done) break;
    NATIVE_THUMB_INDEX.delete(oldest.value[0]);
    NATIVE_THUMB_KEY_BY_URL.delete(oldest.value[1]);
  }
}
const NATIVE_THUMB_EDGE = 512;
// Full-quality thumbnails are user-switchable (the app-menu Thumbnails submenu,
// "Full resolution"). When on, image and video tiles both paint a generated
// copy 2048px on its long side -- sharper than any tile can show -- and when
// off, a 512px one. The generator never enlarges, so an image already that
// small comes back at its own size. Default lives next to
// fullResThumbnailsEnabled (FULL_QUALITY_THUMBNAILS_DEFAULT).
//
// Image tiles used to paint the original itself in this mode. On Chromium (the
// Electron app) a grid of 26-megapixel photos then took up to seconds per key
// press: ~49 originals loaded at ~100MB decoded each overflow the decoded-image
// cache, so every frame -- including the one that moves the selection --
// re-decoded them. Measured on Madison Kate's sets: 170-600ms from key to
// screen with originals, against 32-56ms for a model with small photos.
// generate_thumbnail clamps its edge to 2048, so that is "full quality".
const FULL_QUALITY_THUMB_EDGE = 2048;
// Above this, a tile must NOT fall back to the original while its thumb generates.
// NATIVE_THUMB_INDEX is in-memory only, so every session starts cold and every tile
// takes the fallback path at least once — and the fallback used to be the full-res
// original. A 24MP photo decodes to ~100MB of bitmap; six of those in flight (see
// THUMB_MAX_IMG_CONCURRENT), replaced continuously as you scroll, pegs the decoder
// threads and cooks the machine for a picture that is about to be thrown away and
// replaced by a 512px JPEG anyway. Below the threshold the original is already
// thumbnail-sized, so decoding it is cheap and the progressive preview is free.
const NATIVE_THUMB_ORIGINAL_FALLBACK_MAX_BYTES = 1024 * 1024;
// 1x1 transparent gif — used for not-yet-generated thumbnails so an <img> never
// tries to load a video file (which it can't render) or a huge original.
const NATIVE_TRANSPARENT_PX =
  "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
function nativeThumbnailsActive() {
  return !!(
    typeof window !== "undefined" &&
    window.__lg &&
    typeof window.__lg.requestThumb === "function"
  );
}
function nativeThumbForImgEl(el) {
  if (!nativeThumbnailsActive()) return "";
  if (!el || el.tagName !== "IMG") return "";
  const recId = String(el.dataset.dirPreviewId || el.dataset.fileId || "");
  if (!recId) return "";
  const rec = WS.fileById.get(recId);
  if (!rec || (rec.type !== "image" && rec.type !== "video")) return "";
  const fullRes = fullResThumbnailsEnabled();
  const path = nativePathForRecord(rec);
  if (!path) return "";
  // Honor the user's chosen video thumbnail frame (backwards-compatible with the
  // Electron build); the key includes it so changing the frame regenerates.
  const frameTime =
    rec.type === "video" ? metaGetVideoThumbnailTimeForRecord(rec) : null;
  const thumbEdge = fullRes ? FULL_QUALITY_THUMB_EDGE : NATIVE_THUMB_EDGE;
  const key = nativeThumbKeyForRecord(rec);
  const cached = NATIVE_THUMB_INDEX.get(key);
  if (cached) {
    rememberLastNativeThumb(recId, cached);
    const colF = getCurrentColorFilterCssForTarget(rec);
    if (colF) {
      try { el.style.filter = colF; } catch {}
    } else {
      try { el.style.removeProperty("filter"); } catch {}
    }
    return cached;
  }
  wantNativeThumb(el, rec, recId, path, thumbEdge, frameTime, key);
  // Nothing cached yet; it is asked for above. Video: an <img> can't render
  // the video file, so hold a transparent pixel. Image: hold a transparent pixel too
  // unless the original is small enough to decode for free — see
  // NATIVE_THUMB_ORIGINAL_FALLBACK_MAX_BYTES. Returning "" here makes assignThumbSrc
  // fall back to dataset.thumbSrc, which is the full-resolution original.
  const colF = getCurrentColorFilterCssForTarget(rec);
  if (colF) {
    try { el.style.filter = colF; } catch {}
  } else {
    try { el.style.removeProperty("filter"); } catch {}
  }
  const earlier = NATIVE_THUMB_LAST_BY_REC.get(recId);
  if (earlier) return earlier;
  if (rec.type === "video") return NATIVE_TRANSPARENT_PX;
  const bytes = Number(rec.size);
  const cheapToDecode =
    Number.isFinite(bytes) &&
    bytes > 0 &&
    bytes <= NATIVE_THUMB_ORIGINAL_FALLBACK_MAX_BYTES;
  return cheapToDecode ? "" : NATIVE_TRANSPARENT_PX;
}

/* ---- Thumbnails not made yet: asked for in the order you look at them ----
   A card whose generated thumbnail is not in NATIVE_THUMB_INDEX becomes a
   job here. Every job is first looked up on disk, many in one trip
   (`lookupThumbs`), since most thumbnails of a library that has been browsed
   are already made. Only the ones that are not are made, at most
   THUMB_MAKE_MAX at a time, always the one nearest the middle of the screen
   next -- re-decided as each one finishes, so after a fast move the cards in
   view now are made before the ones scrolled past. (They used to be asked
   for all at once, in the order the grid was drawn: a big grid was made top
   to bottom whatever was on screen.) A job whose cards have all left the
   page is dropped.

   When nothing on screen is waiting, the rest of the grid is looked up and
   made in the background, THUMB_MAKE_BACKGROUND_MAX at a time, so a card
   scrolled to later is usually ready (queueBackgroundThumbs). Anything on
   screen goes ahead of it. */
const THUMB_JOBS = new Map(); // thumbnail key -> job
const THUMB_MAKE_MAX = 6;
const THUMB_MAKE_BACKGROUND_MAX = 2;
const THUMB_LOOKUP_BATCH = 400;
const THUMB_LOOKUP_FIRST_BATCH = 48;
const THUMB_BACKGROUND_DELAY_MS = 150;
let THUMB_MAKING = 0;
let THUMB_MAKING_BACKGROUND = 0;
let THUMB_LOOKUP_TIMER = 0;
let THUMB_BACKGROUND_TIMER = 0;

function wantNativeThumb(el, rec, recId, path, edge, frameTime, key) {
  let job = THUMB_JOBS.get(key);
  if (!job) {
    job = {
      key, rec, recId, path, edge, frameTime,
      els: new Set(),
      stage: "lookup",
      urgent: false,
      askedAt: performance.now(),
    };
    THUMB_JOBS.set(key, job);
    if (!THUMB_LOOKUP_TIMER)
      THUMB_LOOKUP_TIMER = setTimeout(flushThumbLookups, 0);
  }
  job.els.add(el);
  // A card already showing an earlier thumbnail of this file (a video frame
  // being stepped with Cmd+arrows) goes ahead of everything else.
  const current = String(el.currentSrc || el.src || "");
  if (current && !current.startsWith("data:") && NATIVE_THUMB_KEY_BY_URL.has(current))
    job.urgent = true;
}

// Where a job's cards are: gone (no card left in the page), in view or
// within a screen of it (foreground), or further away (background), and how
// far from the middle of the screen the nearest one is.
function thumbJobPlace(job) {
  const H = window.innerHeight || 0;
  let alive = false;
  let fg = false;
  let d = Infinity;
  for (const el of job.els) {
    if (!el.isConnected) {
      job.els.delete(el);
      continue;
    }
    alive = true;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    const dist =
      Math.abs(r.top + r.height / 2 - H / 2) +
      Math.abs(r.left + r.width / 2 - (window.innerWidth || 0) / 2) * 0.25;
    if (dist < d) d = dist;
    if (r.bottom > -H && r.top < 2 * H) fg = true;
  }
  return { alive, fg, d };
}

function flushThumbLookups() {
  THUMB_LOOKUP_TIMER = 0;
  if (!nativeThumbnailsActive() || typeof window.__lg.lookupThumbs !== "function") {
    for (const job of THUMB_JOBS.values()) if (job.stage === "lookup") job.stage = "make";
    pumpThumbMaking();
    return;
  }
  const batch = [];
  for (const job of THUMB_JOBS.values()) {
    if (job.stage !== "lookup") continue;
    const place = thumbJobPlace(job);
    if (!place.alive) {
      THUMB_JOBS.delete(job.key);
      continue;
    }
    job.stage = "looking";
    batch.push({ job, order: (job.urgent ? -1e9 : 0) + (place.fg ? 0 : 1e8) + place.d });
  }
  batch.sort((a, b) => a.order - b.order);
  // The nearest few go in a small trip of their own, so the screen does not
  // wait on a look-up of the whole grid.
  for (let i = 0; i < batch.length; ) {
    const size = i === 0 ? THUMB_LOOKUP_FIRST_BATCH : THUMB_LOOKUP_BATCH;
    const part = batch.slice(i, i + size).map((b) => b.job);
    i += size;
    window.__lg
      .lookupThumbs(part.map((j) => ({ path: j.path, edge: j.edge, frameTime: j.frameTime })))
      .then((urls) => {
        part.forEach((job, k) => {
          if (THUMB_JOBS.get(job.key) !== job) return;
          if (urls[k]) finishNativeThumbJob(job, urls[k]);
          else job.stage = "make";
        });
        pumpThumbMaking();
      });
  }
}

function pumpThumbMaking() {
  if (THUMB_MAKING >= THUMB_MAKE_MAX) return;
  const ready = [];
  let looking = false;
  for (const job of THUMB_JOBS.values()) {
    if (job.stage === "lookup" || job.stage === "looking") looking = true;
    if (job.stage !== "make") continue;
    const place = thumbJobPlace(job);
    if (!place.alive) {
      THUMB_JOBS.delete(job.key);
      continue;
    }
    ready.push({ job, fg: place.fg || job.urgent, order: (job.urgent ? -1e9 : 0) + place.d });
  }
  ready.sort((a, b) => (a.fg === b.fg ? a.order - b.order : a.fg ? -1 : 1));
  let anyForeground = false;
  for (const { job, fg } of ready) {
    if (THUMB_MAKING >= THUMB_MAKE_MAX) break;
    if (fg) anyForeground = true;
    else if (THUMB_MAKING_BACKGROUND >= THUMB_MAKE_BACKGROUND_MAX) break;
    startNativeThumbJob(job, !fg);
  }
  if (!anyForeground && !looking) scheduleBackgroundThumbs();
}

function startNativeThumbJob(job, background) {
  job.stage = "making";
  THUMB_MAKING++;
  if (background) THUMB_MAKING_BACKGROUND++;
  const done = (url) => {
    if (THUMB_JOBS.get(job.key) === job) finishNativeThumbJob(job, url);
  };
  window.__lg
    .requestThumb(job.path, job.edge, job.frameTime)
    .then(done, () => done(""))
    .finally(() => {
      THUMB_MAKING--;
      if (background) THUMB_MAKING_BACKGROUND--;
      pumpThumbMaking();
    });
}

function finishNativeThumbJob(job, url) {
  THUMB_JOBS.delete(job.key);
  if (!url) return;
  rememberNativeThumb(job.key, url);
  rememberLastNativeThumb(job.recId, url);
  for (const el of job.els) showArrivedNativeThumb(el, job, url);
}

function showArrivedNativeThumb(el, job, url) {
  if (!el.isConnected) return;
  if (String(el.dataset.dirPreviewId || el.dataset.fileId || "") !== job.recId) return;
  // Let go of while it was away: the loader puts it back from the index when
  // it returns.
  if (el.dataset.thumbSrc && el.dataset.thumbState === "idle") return;
  // The element may want another thumbnail by now (a video's frame stepped
  // on while this one was being made): ask for that one too, which shows
  // this one meanwhile.
  let next = url;
  if (nativeThumbKeyForRecord(job.rec) !== job.key) {
    const wanted = nativeThumbForImgEl(el);
    if (wanted && wanted !== NATIVE_TRANSPARENT_PX) next = wanted;
  }
  const current = String(el.currentSrc || el.src || "");
  const showingPicture =
    !!current && !current.startsWith("data:") && el.complete && el.naturalWidth > 1;
  try { el.src = next; } catch {}
  const colF = getCurrentColorFilterCssForTarget(job.rec);
  if (colF) {
    try { el.style.filter = colF; } catch {}
  } else {
    try { el.style.removeProperty("filter"); } catch {}
  }
  if (
    !showingPicture &&
    !REVEALED_THUMB_SRCS.has(next) &&
    performance.now() - job.askedAt > THUMB_ARRIVE_FADE_AFTER_MS
  )
    fadeInArrivedThumb(el);
}

// A picture that arrives a noticeable moment after its card was drawn (it
// had to be made) fades in instead of popping. One found at once, or one
// replacing another picture (a new video frame), is just there.
const THUMB_ARRIVE_FADE_MS = 180;
const THUMB_ARRIVE_FADE_AFTER_MS = 120;
function fadeInArrivedThumb(el) {
  try {
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
  } catch {}
  const settle = (e) => {
    el.removeEventListener("load", settle);
    el.removeEventListener("error", settle);
    if (e.type !== "load" || !el.isConnected) return;
    try {
      el.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: THUMB_ARRIVE_FADE_MS,
        easing: "ease-out",
      });
    } catch {}
  };
  el.addEventListener("load", settle);
  el.addEventListener("error", settle);
}

function scheduleBackgroundThumbs() {
  if (THUMB_BACKGROUND_TIMER) return;
  THUMB_BACKGROUND_TIMER = setTimeout(queueBackgroundThumbs, THUMB_BACKGROUND_DELAY_MS);
}

// Every card of the grid on screen that the loader has not asked for yet
// (it asks only near the view) becomes a background job. Each card is
// looked at once.
function queueBackgroundThumbs() {
  THUMB_BACKGROUND_TIMER = 0;
  if (!nativeThumbnailsActive()) return;
  const body = document.getElementById("previewBody");
  if (!body) return;
  for (const el of body.querySelectorAll("img[data-thumb-src]")) {
    if (el.__thumbBackgroundAsked) continue;
    el.__thumbBackgroundAsked = true;
    const recId = String(el.dataset.dirPreviewId || el.dataset.fileId || "");
    const rec = recId ? WS.fileById.get(recId) : null;
    if (!rec || (rec.type !== "image" && rec.type !== "video")) continue;
    const key = nativeThumbKeyForRecord(rec);
    if (!key || NATIVE_THUMB_INDEX.has(key)) continue;
    const path = nativePathForRecord(rec);
    if (!path) continue;
    wantNativeThumb(
      el, rec, recId, path,
      fullResThumbnailsEnabled() ? FULL_QUALITY_THUMB_EDGE : NATIVE_THUMB_EDGE,
      rec.type === "video" ? metaGetVideoThumbnailTimeForRecord(rec) : null,
      key,
    );
  }
}

// Post-render pass for inline folder/tag lead thumbnails (img.dirInlinePreview /
// img.folderThumb), which set their src in markup and bypass assignThumbSrc.
// Routes them through the same cached-thumbnail path (image + video).
function nativeThumbnailizeContainer(container) {
  if (!nativeThumbnailsActive() || !container || !container.querySelectorAll) return;
  const imgs = container.querySelectorAll(
    "img.dirInlinePreview[data-dir-preview-id], img.folderThumb[data-dir-preview-id]",
  );
  imgs.forEach((img) => {
    // A loader-registered picture (data-thumb-src) is the loader's to set.
    if (img.dataset.thumbSrc) return;
    const s = nativeThumbForImgEl(img);
    if (s) {
      try { img.src = s; } catch {}
    }
  });
}

function assignThumbSrc(el) {
  if (!el || !el.dataset) return;
  let src = el.dataset.thumbSrc || "";
  if (!src) return;
  if (el.dataset.thumbState === "loading" || el.dataset.thumbState === "loaded")
    return;
  const thumbSrc = nativeThumbForImgEl(el);
  if (thumbSrc) src = thumbSrc;
  el.dataset.thumbState = "loading";
  THUMB_LOADING.add(el);
  try { el.src = src; } catch {}
}

// Derive live in-flight counts, pruning anything that was removed from the DOM
// or already settled so leaked slots self-heal.
function thumbActiveCounts() {
  let img = 0;
  let video = 0;
  for (const el of THUMB_LOADING) {
    if (!el.isConnected || !el.dataset || el.dataset.thumbState !== "loading") {
      THUMB_LOADING.delete(el);
      continue;
    }
    if (thumbElKind(el) === "video") video++;
    else img++;
  }
  return { img, video };
}

// Sources (asset URLs) that have decoded at least once this session. A source
// in here has already had its first-appearance fade, so on any later reveal
// (pane rebuild, scroll-back) we snap it in with no animation — killing the
// per-rebuild flicker without changing when thumbnails actually load.
const REVEALED_THUMB_SRCS = new Set();
// Bounded: this is only an anti-flicker hint ("this source decoded once"), and
// on a six-figure library an unbounded set of asset URLs is real memory for no
// benefit. Oldest entries fall out; the worst that costs is one extra fade.
const REVEALED_THUMB_SRCS_LIMIT = 20000;
function rememberRevealedThumbSrc(src) {
  if (!src) return;
  if (REVEALED_THUMB_SRCS.has(src)) return;
  REVEALED_THUMB_SRCS.add(src);
  while (REVEALED_THUMB_SRCS.size > REVEALED_THUMB_SRCS_LIMIT) {
    const oldest = REVEALED_THUMB_SRCS.values().next();
    if (oldest.done) break;
    REVEALED_THUMB_SRCS.delete(oldest.value);
  }
}

function onThumbLoadSettled(el) {
  if (!el || !el.dataset) return;
  THUMB_LOADING.delete(el);
  el.dataset.thumbState = "loaded";
  // Fade in only if it actually decoded. On error (img with no natural size)
  // leave it transparent — a quiet empty slot, never a broken-image icon.
  const decoded =
    thumbElKind(el) === "video" ? true : (Number(el.naturalWidth) || 0) > 0;
  if (decoded) {
    const src = String(el.dataset.thumbSrc || "");
    if (src) rememberRevealedThumbSrc(src);
    // Always snap opaque — never re-run a 0→1 fade under the title strip.
    el.classList.add("thumbLoadedInstant");
    el.classList.remove("thumbLoaded");
    el.classList.remove("thumbPending");
  } else if (el.tagName === "IMG" && el.getAttribute("src")) {
    // A folder card's picture gets the same recovery as the inline ones
    // (another source, then the Blank look); a file tile stays a quiet slot.
    if (el.classList.contains("folderThumb")) {
      const failed = String(el.currentSrc || el.src || "");
      forgetThumbEl(el);
      recoverBrokenInlineThumb(el, failed);
    } else {
      forgetFailedThumbSrc(String(el.currentSrc || el.src || ""));
    }
  }
  pumpThumbQueue();
}

function evictThumbEl(el) {
  if (!el || !el.dataset) return;
  const state = el.dataset.thumbState;
  if (state !== "loading" && state !== "loaded") return;
  THUMB_LOADING.delete(el);
  if (thumbElKind(el) === "video") stopCachedMediaElement(el);
  else { try { el.removeAttribute("src"); } catch {} }
  el.dataset.thumbState = "idle";
  // Re-hide: a re-shown (scrolled-back) thumbnail reveals again instead of
  // briefly showing the now-src-less broken image. Clear the instant-reveal
  // class too, or the transparent-hold (thumbPending) would be overridden and
  // the src-less element could flash a broken image.
  el.classList.add("thumbPending");
  el.classList.remove("thumbLoaded");
  el.classList.remove("thumbLoadedInstant");
}

/* An IntersectionObserver holds a strong reference to every target it is given,
   so a tile that is re-rendered (which this app does constantly) stays alive,
   detached, for the rest of the session unless it is explicitly unobserved.
   Over hours of browsing that is tens of thousands of orphaned <img>/<video>
   nodes. Anything no longer in the document is dropped here and on the sweep
   below. */
function forgetThumbEl(el) {
  if (!el) return;
  THUMB_WANTED.delete(el);
  THUMB_LOADING.delete(el);
  evictThumbEl(el);
  if (THUMB_OBSERVER) {
    try {
      THUMB_OBSERVER.unobserve(el);
    } catch {}
  }
  try {
    delete el.dataset.thumbSrc;
  } catch {}
}

function onThumbIntersect(entries) {
  for (let i = 0; i < entries.length; i++) {
    const el = entries[i].target;
    // Held for a re-render (below); it is let go of, or handed back to the
    // loader, when that is over.
    if (el.__lgHeld) continue;
    if (!el.isConnected) {
      forgetThumbEl(el);
      continue;
    }
    if (entries[i].isIntersecting) {
      THUMB_WANTED.add(el);
    } else {
      THUMB_WANTED.delete(el);
      evictThumbEl(el);
    }
  }
  pumpThumbQueue();
}

/* Backstop for tiles that were removed without the observer ever reporting on
   them again (a whole pane replaced in one go is the common case). Cheap: it
   only walks the two live sets, which are bounded by what is on screen. */
const THUMB_OBSERVED = new Set();
function sweepDetachedThumbEls() {
  if (!THUMB_OBSERVED.size) return;
  for (const el of THUMB_OBSERVED) {
    if (el.isConnected) continue;
    THUMB_OBSERVED.delete(el);
    if (holdLeavingThumb(el)) continue;
    forgetThumbEl(el);
  }
}

/* ===== Keeping pictures through a re-render =====
   The preview grid is rebuilt from scratch by a great many things -- a crop
   or zoom edit (every press of a held Cmd+arrow), a video frame step, a
   score, a tag, a setting -- and each rebuild makes every card a new <img>.
   Media is served `Cache-Control: no-store` (electron/media.js), so a new
   <img> gets its picture at once only while another element still holds
   that same source: Chromium hands it over before anything is painted.
   Rebuilds used to strip the src from every outgoing <img> first (to free
   its memory), so each new one had to fetch its picture again, and the
   whole grid sat as empty dark tiles for up to a second: the strobe.

   So an outgoing picture that had loaded is held, src and all, out of the
   page for about a second -- one per source, so a held key that rebuilds
   the grid many times holds no more than one grid's worth, and only the
   cards that had their picture (the loader takes it from cards scrolled
   out of view) -- and only then let go of the way it used to be. That
   covers the rebuild itself and the Tag grids that draw their later cards
   over the next frames. A card that asks for a different picture, or one
   that never loaded (a missing file keeps its Blank fallback), gets
   nothing from this. */
const THUMB_HOLD = new Map(); // src -> { img, at }
const THUMB_HOLD_MS = 1200;
const THUMB_HOLD_LIMIT = 1000;
let THUMB_HOLD_TIMER = 0;

// True when `img`, leaving the page (or just left), is held for a re-render.
function holdLeavingThumb(img) {
  if (!img || img.tagName !== "IMG") return false;
  if (img.__lgHeld) return true;
  const src = String(img.getAttribute("src") || "");
  if (!src || src === NATIVE_TRANSPARENT_PX) return false;
  if (!img.complete || !((Number(img.naturalWidth) || 0) > 1)) return false;
  const prev = THUMB_HOLD.get(src);
  if (prev) {
    THUMB_HOLD.delete(src);
    letGoOfHeldThumb(prev.img);
  } else if (THUMB_HOLD.size >= THUMB_HOLD_LIMIT) {
    return false;
  }
  img.__lgHeld = true;
  // Out of the loader's hands while held, or it would see the element leave
  // and strip its src after all.
  THUMB_WANTED.delete(img);
  THUMB_LOADING.delete(img);
  THUMB_OBSERVED.delete(img);
  if (THUMB_OBSERVER) {
    try {
      THUMB_OBSERVER.unobserve(img);
    } catch {}
  }
  THUMB_HOLD.set(src, { img, at: performance.now() });
  if (!THUMB_HOLD_TIMER)
    THUMB_HOLD_TIMER = setTimeout(releaseHeldThumbs, THUMB_HOLD_MS);
  return true;
}

function letGoOfHeldThumb(img) {
  if (!img) return;
  img.__lgHeld = false;
  if (img.isConnected) {
    // Whoever took it out put it back: it is the loader's again.
    if (img.dataset && img.dataset.thumbSrc && THUMB_OBSERVER) {
      try {
        THUMB_OBSERVER.observe(img);
        THUMB_OBSERVED.add(img);
      } catch {}
    }
    return;
  }
  forgetThumbEl(img);
  try {
    img.removeAttribute("src");
  } catch {}
}

function releaseHeldThumbs() {
  THUMB_HOLD_TIMER = 0;
  const cutoff = performance.now() - THUMB_HOLD_MS;
  for (const [src, held] of THUMB_HOLD) {
    if (held.at > cutoff) continue;
    THUMB_HOLD.delete(src);
    letGoOfHeldThumb(held.img);
  }
  if (THUMB_HOLD.size)
    THUMB_HOLD_TIMER = setTimeout(releaseHeldThumbs, THUMB_HOLD_MS);
}

function thumbDistanceToViewportCenter(el) {
  const r = el.getBoundingClientRect();
  const cy = (window.innerHeight || 0) / 2;
  const cx = (window.innerWidth || 0) / 2;
  return Math.abs(r.top + r.height / 2 - cy) +
    Math.abs(r.left + r.width / 2 - cx) * 0.25;
}

function pumpThumbQueue() {
  if (nativeThumbnailsActive()) scheduleBackgroundThumbs();
  if (!THUMB_WANTED.size) return;
  const idle = [];
  for (const el of THUMB_WANTED) {
    if (!el.isConnected) { THUMB_WANTED.delete(el); continue; }
    if (el.dataset.thumbState === "idle") idle.push(el);
  }
  if (!idle.length) return;
  // Each element is measured once, not twice per comparison.
  const order = idle.map((el) => ({ el, d: thumbDistanceToViewportCenter(el) }));
  order.sort((a, b) => a.d - b.d);
  const counts = thumbActiveCounts();
  for (let i = 0; i < order.length; i++) {
    const el = order[i].el;
    if (thumbElKind(el) === "video") {
      if (counts.video >= THUMB_MAX_VIDEO_CONCURRENT) continue;
      assignThumbSrc(el);
      counts.video++;
    } else {
      if (counts.img >= THUMB_MAX_IMG_CONCURRENT) continue;
      assignThumbSrc(el);
      counts.img++;
    }
  }
}

function reprioritizeThumbs() {
  if (THUMB_REPRIORITIZE_RAF) return;
  THUMB_REPRIORITIZE_RAF = requestAnimationFrame(() => {
    THUMB_REPRIORITIZE_RAF = 0;
    pumpThumbQueue();
  });
}

// Force the IntersectionObserver to re-evaluate every pending thumbnail against
// the current layout. On initial root open, the observer's first callback can
// run before the panes have their final size (the busy overlay is still tearing
// down), so nothing gets marked visible and loading never starts until the user
// navigates — re-observing kicks it off without that nudge.
function primeThumbnailLoadingNow() {
  if (!THUMB_OBSERVER) {
    reprioritizeThumbs();
    return;
  }
  let nodes;
  try {
    nodes = document.querySelectorAll('[data-thumb-state="idle"]');
  } catch {
    reprioritizeThumbs();
    return;
  }
  for (let i = 0; i < nodes.length; i++) {
    try {
      THUMB_OBSERVER.unobserve(nodes[i]);
      THUMB_OBSERVER.observe(nodes[i]);
    } catch {}
  }
  reprioritizeThumbs();
}

// Run the prime a few times after a fresh root open: once layout settles and
// again shortly after, so thumbnails start loading immediately on startup.
function scheduleInitialThumbnailPrime() {
  requestAnimationFrame(() => {
    primeThumbnailLoadingNow();
    setTimeout(primeThumbnailLoadingNow, 250);
    setTimeout(primeThumbnailLoadingNow, 800);
  });
}

try {
  window.addEventListener("scroll", reprioritizeThumbs, true);
  window.addEventListener("resize", reprioritizeThumbs, true);
} catch {}
// No-op shim: navigation-corridor prewarm removed with the v1.6.43 loader.
function prewarmNavigationCorridor() {}


// The initial class for an inline thumbnail's <img>. A source that already
// decoded once this session is still in the browser cache, so emit it opaque
// (thumbLoadedInstant) rather than transparent (thumbPending): on a directories
// rebuild it paints straight from cache with no one-frame blank and no fade.
// First-time sources stay thumbPending so they never flash a broken image.
function inlineThumbInitClass(src) {
  return src && REVEALED_THUMB_SRCS.has(String(src))
    ? "thumbLoadedInstant"
    : "thumbPending";
}

// Inline thumbnails (.dirInlinePreview — custom folder/tag thumbs) set
// their src directly in markup and bypass the passive loader, so they have no
// per-element load hook. They render with class "thumbPending" (held invisible)
// and this single delegated, capture-phase listener fades them in once the
// image actually decodes — removing the placeholder->image flicker. load/error
// do not bubble, hence capture. A CSS safety keyframe reveals after 2s if an
// event is ever missed.
function revealInlineThumb(el) {
  if (!el || !el.classList || !el.classList.contains("thumbPending")) return;
  // Same anti-flicker rule as the passive grid loader (see onThumbLoadSettled):
  // the 150ms fade is a nice first-appearance touch, but replaying it every
  // time the directories pane is torn down and rebuilt is exactly the constant
  // flicker seen when toggling settings. Once a source has decoded once this
  // session, snap it back instantly on later rebuilds instead of re-fading.
  const src = String(el.currentSrc || el.src || "");
  const decoded = (Number(el.naturalWidth) || 0) > 0;
  if (src && decoded && REVEALED_THUMB_SRCS.has(src)) {
    el.classList.add("thumbLoadedInstant");
    el.classList.remove("thumbLoaded");
  } else {
    // Only record sources that actually decoded, so a broken thumb never gets
    // marked "revealed" (matches onThumbLoadSettled). A first decode still gets
    // the one-time fade; an error keeps the old reveal-anyway behavior.
    if (src && decoded) rememberRevealedThumbSrc(src);
    el.classList.add("thumbLoaded");
    el.classList.remove("thumbLoadedInstant");
  }
  el.classList.remove("thumbPending");
}
// A thumbnail source that failed to load must not be handed out again: drop
// it from the generated-thumbnail index and the "already decoded" hint, so the
// next render asks for a fresh one instead of repeating the failure.
function forgetFailedThumbSrc(src) {
  const failed = String(src || "");
  if (!failed) return;
  REVEALED_THUMB_SRCS.delete(failed);
  const key = NATIVE_THUMB_KEY_BY_URL.get(failed);
  if (key != null) {
    NATIVE_THUMB_KEY_BY_URL.delete(failed);
    if (NATIVE_THUMB_INDEX.get(key) === failed) NATIVE_THUMB_INDEX.delete(key);
  }
  for (const [recId, url] of NATIVE_THUMB_LAST_BY_REC) {
    if (url === failed) NATIVE_THUMB_LAST_BY_REC.delete(recId);
  }
  const held = THUMB_HOLD.get(failed);
  if (held) {
    THUMB_HOLD.delete(failed);
    letGoOfHeldThumb(held.img);
  }
}

// The card's own type icon (in the name pill, or its lone bubble), so a
// replaced thumbnail looks exactly like the Blank thumbnail setting for that
// kind of item.
function blankThumbIconHtmlForEl(el) {
  const card = el?.closest?.("[data-preview-item-key], .dirRow, .folderCard");
  const glyph = card?.querySelector?.(".thumbnailTypeIconGlyph");
  if (glyph) {
    const clone = glyph.cloneNode(true);
    clone.classList.remove("thumbnailTypeIconGlyph", "thumbnailTitleTypeIcon");
    return clone.outerHTML;
  }
  const key = String(card?.getAttribute?.("data-preview-item-key") || "");
  if (key.startsWith("tag:")) return appIconHtml("tag");
  if (key.startsWith("dir:")) return appIconHtml("folder");
  const rec = WS.fileById?.get(String(el?.dataset?.dirPreviewId || ""));
  return appIconHtml(rec ? iconKeyForRecordType(rec.type) : "folder");
}

// Files whose folder-card picture failed for good this session, by record id
// (which carries the file's size and date, so a repaired file is tried
// again). A rebuilt card for one goes straight to the Blank look instead of
// trying, failing and falling back again in front of you on every re-render.
const BROKEN_THUMB_REC_IDS = new Set();

function replaceBrokenThumbWithBlank(img) {
  if (!img || !img.isConnected) return false;
  if (img.classList.contains("folderThumb") && img.dataset.dirPreviewId) {
    if (BROKEN_THUMB_REC_IDS.size > 5000) BROKEN_THUMB_REC_IDS.clear();
    BROKEN_THUMB_REC_IDS.add(String(img.dataset.dirPreviewId));
  }
  const blank = document.createElement("div");
  const isFolderThumb = img.classList.contains("folderThumb");
  blank.className = isFolderThumb
    ? "folderThumb folderThumbFallback"
    : "dirSquareFallback";
  blank.setAttribute("aria-hidden", "true");
  blank.dataset.brokenThumb = "1";
  const inQuadCell = !!img.closest(".dirTagQuadCell");
  blank.innerHTML = inQuadCell ? "" : blankThumbIconHtmlForEl(img);
  try {
    img.replaceWith(blank);
    return true;
  } catch {
    return false;
  }
}

/* A thumbnail that fails to load used to be revealed anyway, which put the
   browser's broken-image glyph on the card. Instead: forget the failed source,
   try once more with something that can work (the original picture for an
   image, the file itself as a <video> for a video, since an <img> can never
   show one), and if that fails too, show the card as the Blank thumbnail
   setting would. */
function recoverBrokenInlineThumb(img, failedSrc = "") {
  if (!img || img.tagName !== "IMG" || !img.isConnected) return false;
  const failed = String(failedSrc || img.currentSrc || img.src || "");
  forgetFailedThumbSrc(failed);
  debugModeLog("thumb", "thumbnail failed to load", {
    id: img.dataset.dirPreviewId || "",
    src: failed.slice(0, 160),
  });
  const recId = String(img.dataset.dirPreviewId || "");
  const rec = recId ? WS.fileById.get(recId) || null : null;
  const attempts = Number(img.dataset.thumbRecoveries || 0);
  img.dataset.thumbRecoveries = String(attempts + 1);
  if (rec && attempts === 0 && !rec.isMissingPlaceholder && nativeThumbnailsActive()) {
    // The app: ask for the generated thumbnail once more (the failed one was
    // just forgotten, so this is a fresh request). Never fall back to the
    // original file or a <video> here -- a library with many failures would
    // decode full-size media for every one of them.
    // A transparent placeholder means the request is in flight: hold the empty
    // pixel (never the broken glyph) and let the request set the src when it
    // lands. An empty answer means a small image may use its original.
    const retry = nativeThumbForImgEl(img);
    if (retry && retry !== failed) {
      img.src = retry;
      return true;
    }
    if (!retry && rec.type === "image") {
      const bytes = Number(rec.size);
      const original = String(ensureMediaUrl(rec) || "");
      if (
        original &&
        original !== failed &&
        bytes > 0 &&
        bytes <= NATIVE_THUMB_ORIGINAL_FALLBACK_MAX_BYTES
      ) {
        img.src = original;
        return true;
      }
    }
  } else if (rec && attempts === 0 && !rec.isMissingPlaceholder) {
    if (rec.type === "image") {
      const original = String(ensureMediaUrl(rec) || "");
      if (original && original !== failed) {
        img.src = original;
        return true;
      }
    } else if (rec.type === "video") {
      const video = makePassivePreviewVideoElement(img, rec, recId);
      if (video) {
        video.addEventListener(
          "error",
          () => {
            const stub = document.createElement("img");
            stub.className = video.className;
            stub.dataset.dirPreviewId = recId;
            try { video.replaceWith(stub); } catch { return; }
            replaceBrokenThumbWithBlank(stub);
          },
          { once: true },
        );
        img.replaceWith(video);
        return true;
      }
    }
  }
  return replaceBrokenThumbWithBlank(img);
}

function onInlineThumbSettled(e) {
  const t = e && e.target;
  if (!t || t.tagName !== "IMG" || !t.classList) return;
  const inline = t.classList.contains("dirInlinePreview");
  // Passively loaded folder thumbs (data-thumb-src) settle through
  // onThumbLoadSettled; this covers the ones whose src is set in markup.
  const markupFolderThumb =
    t.classList.contains("folderThumb") &&
    t.hasAttribute("data-dir-preview-id") &&
    !t.dataset.thumbSrc;
  if (!inline && !markupFolderThumb) return;
  if (e.type === "error") {
    if (recoverBrokenInlineThumb(t)) return;
  }
  if (inline) revealInlineThumb(t);
}
try {
  document.addEventListener("load", onInlineThumbSettled, true);
  document.addEventListener("error", onInlineThumbSettled, true);
} catch {}

function getVideoPosterForRecord() { return BLACK_POSTER_URL; }
function remapThumbnailUrlRecordIds() {}
function invalidateAllThumbs() { resetThumbnailRuntimeStateV3(); }
function clearQueuedThumbnailWork() {
  try {
    WS.videoThumbPriorityQueue = [];
    WS.videoThumbQueue = [];
    WS.imageThumbPriorityQueue = [];
    WS.imageThumbQueue = [];
    if (WS.videoThumbQueuedIds instanceof Set) WS.videoThumbQueuedIds.clear();
    if (WS.imageThumbQueuedIds instanceof Set) WS.imageThumbQueuedIds.clear();
    if (WS.videoThumbInFlightIds instanceof Set) WS.videoThumbInFlightIds.clear();
    if (WS.imageThumbInFlightIds instanceof Set) WS.imageThumbInFlightIds.clear();
    if (WS.videoThumbInFlightBackgroundIds instanceof Set) WS.videoThumbInFlightBackgroundIds.clear();
    WS.videoThumbActive = 0;
    WS.imageThumbActive = 0;
  } catch {}
}
function trackThumbnailUrlForRecord() {}
function deferThumbnailDemandForSelection() {}
function scheduleThumbnailDemandRefresh() {
  clearQueuedThumbnailWork();
  try { sweepDetachedThumbEls(); } catch {}
  // Pump the thumbnail queue next frame so freshly-rendered rows start loading
  // immediately instead of waiting on the IntersectionObserver callback.
  reprioritizeThumbs();
  scheduleLoadedThumbnailMediaRelease();
}
function ensureThumbnailServiceHeartbeat() { resetThumbnailRuntimeStateV3(); }
async function ensureNavigationThumbReady() { return true; }
async function ensureNavigationThumbDisplayReady() { return true; }
function stopCachedMediaElement(el) {
  if (!el) return false;
  const tag = String(el.tagName || "").toLowerCase();
  try {
    if (tag === "video") {
      cancelResponsiveVideoSeek(el);
      el.pause();
    }
  } catch {}
  try {
    if (tag === "video" || tag === "img") {
      el.removeAttribute("src");
      if (tag === "video") el.load();
      return true;
    }
  } catch {}
  return false;
}

// Release any live thumbnail media (video WebMediaPlayers and img sources)
// inside a container before it is wiped (e.g. innerHTML = ""). Detaching a
// <video> from the DOM does not reliably fire the IntersectionObserver, so
// without this its WebMediaPlayer lingers until GC; with many video thumbnails
// that accumulation can exhaust Chromium's per-renderer WebMediaPlayer budget
// and make later videos fail to load ("Could not load video") until the app is
// restarted. Scoped to thumbnail classes so it never touches the main
// preview/viewer players.
function releaseContainerThumbMedia(container) {
  if (!container || typeof container.querySelectorAll !== "function") return;
  let nodes;
  try {
    nodes = container.querySelectorAll(
      "video.thumb, img.thumb, video.folderThumb, img.folderThumb, video.dirInlinePreview, img.dirInlinePreview",
    );
  } catch {
    return;
  }
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    // Every caller wipes the container next; a picture that loaded is held
    // for the re-render ("Keeping pictures through a re-render").
    if (holdLeavingThumb(node)) continue;
    try { evictThumbEl(node); } catch {}
    if (String(node.tagName || "").toLowerCase() === "video") {
      try { stopCachedMediaElement(node); } catch {}
    }
  }
}
