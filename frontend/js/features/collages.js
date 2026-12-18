/* Pictures for AI agents
   Set collages (contact sheets), Model overviews and video frame strips,
   drawn by the app when an agent asks through lg.py (outside-edits.js).
   Nothing here is ever shown in the app. */

/* =========================================================
       Collages
       ========================================================= */

// A collage is a contact sheet of one Set: every photo in file-name order,
// labelled p1, p2..., and each video as a row of frames labelled v1, v2...
// They are kept for AI assistants (see "Editing from outside the app" in
// CLAUDE.md) in <library>/.local-gallery/ai/models/<Model>/sheets/, with
// index.json beside them recording what the Set's files were when its
// collage was made. library-ai/lg.py (`sheets`, make_sheets) draws the same
// thing and reads the same index, so a collage made by either is current for
// both. **The layout, the file names, the photo order and the signature must
// stay in step with lg.py**: COLLAGE_LAYOUT is its SHEET_* constants,
// collageNaturalCompare its natural_key, collageSignature its set_media.
//
// Nothing here is shown in the app: there is no menu row or message for it
// (Jo, 2026-12-09). An agent asks with `lg sheets`, `lg overview` or `lg
// frames`, because the app draws a sheet in about a second from its own
// thumbnails and video tools, which costs an agent far less than drawing or
// looking through the files itself.

const COLLAGE_LAYOUT = Object.freeze({
  width: 1440,
  columns: 6,
  cellHeight: 360,
  labelHeight: 18,
  headerHeight: 32,
  rowsPerSheet: 4,
  videoFrames: 6,
  background: "rgb(24, 24, 24)",
  headInk: "rgb(250, 214, 60)",
  labelInk: "rgb(175, 175, 175)",
  videoInk: "rgb(125, 190, 255)",
  font: '-apple-system, "SF Pro Text", "Helvetica Neue", sans-serif',
  jpegQuality: 0.85,
});
const COLLAGE_IMAGE_RE = /\.(jpe?g|png|gif|webp|tiff?|bmp|avif|heic|jxl)$/i;
const COLLAGE_VIDEO_RE = /\.(mp4|m4v|mov|wmv|flv|avi|webm|mkv)$/i;
// Collages are background work, never a race: a Model of 900 one-video Sets
// once ran flat out (six ffmpeg at a time on every core, seven Sets a second)
// beside the gallery drawing that Model, and the Mac locked up. Now a picture
// is decoded straight to about the size it is drawn at, at most
// COLLAGE_DECODE_AT_ONCE at a time; video frames are queued in the main
// process (collageFfmpeg: two at a time, one thread each, at background
// priority); the sheet is drawn on the CPU (willReadFrequently), never the
// graphics chip; and between Sets the job rests (collageRestAfter).
const COLLAGE_DECODE_AT_ONCE = 2;
const COLLAGE_REST_MIN_MS = 250;
const COLLAGE_REST_SHARE = 0.75;

// The Model run in the background, or null. One at a time.
let COLLAGE_JOB = null;

function collageLibraryRoot() {
  if (typeof outsideEditsRememberPaths === "function") outsideEditsRememberPaths();
  return (typeof OUTSIDE_EDITS !== "undefined" && OUTSIDE_EDITS.libraryRoot) || "";
}

function collageModelDir(root, model) {
  return `${root}/.local-gallery/ai/models/${model}`;
}

// lg.py's natural_key: runs of digits compare as numbers, the rest as
// lower-cased text, a number before text at the same place.
function collageNaturalParts(name) {
  return String(name || "")
    .normalize("NFC")
    .toLowerCase()
    .split(/(\d+)/)
    .map((part) => (/^\d+$/.test(part) ? [0, Number(part)] : [1, part]));
}

function collageNaturalCompare(a, b) {
  const pa = collageNaturalParts(a);
  const pb = collageNaturalParts(b);
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    if (pa[i][0] !== pb[i][0]) return pa[i][0] - pb[i][0];
    if (pa[i][1] < pb[i][1]) return -1;
    if (pa[i][1] > pb[i][1]) return 1;
  }
  return pa.length - pb.length;
}

function collageAltBase(name) {
  const i = name.lastIndexOf(" -- ");
  if (i <= 0) return "";
  const base = name.slice(0, i);
  const label = name.slice(i + 4);
  return base.trim() && label.trim() ? base : "";
}

// The Sets of a Model as lg.py lists them: the folders on disk, ALTs folded
// into their Original, in name order.
async function collageModelSets(root, model) {
  const listing = await outsideEditsInvoke("scan_dir", { path: `${root}/${model}` });
  const names = ((listing && listing.dirs) || []).filter((n) => !String(n).startsWith("."));
  const have = new Set(names);
  return names
    .filter((n) => {
      const base = collageAltBase(n);
      return !(base && have.has(base));
    })
    .sort(collageNaturalCompare);
}

async function collageSignature(images, videos) {
  const text = images.concat(videos).map((f) => `${f.name.normalize("NFC")}|${f.size}\n`).join("");
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 16);
}

async function collageSetMedia(root, model, set) {
  const listing = await outsideEditsInvoke("scan_dir", { path: `${root}/${model}/${set}` });
  const files = ((listing && listing.files) || []).filter((f) => !String(f.name).startsWith("."));
  const byName = (a, b) => collageNaturalCompare(a.name, b.name);
  const images = files.filter((f) => COLLAGE_IMAGE_RE.test(f.name)).sort(byName);
  const videos = files.filter((f) => !COLLAGE_IMAGE_RE.test(f.name) && COLLAGE_VIDEO_RE.test(f.name)).sort(byName);
  return { images, videos, signature: await collageSignature(images, videos) };
}

async function collageReadIndex(root, model) {
  try {
    const raw = await outsideEditsInvoke("read_file_bytes", { path: `${collageModelDir(root, model)}/index.json` });
    const data = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw || [])));
    if (data && typeof data === "object" && data.sets && typeof data.sets === "object") return data;
  } catch {}
  return { schema: 1, model, sets: {} };
}

function collageLocalStamp() {
  const d = new Date();
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

// Read again right before writing, so a record lg.py wrote meanwhile (a
// description) is kept.
async function collageRecordInIndex(root, model, set, update) {
  const index = await collageReadIndex(root, model);
  index.model = model;
  index.sets[set] = Object.assign({}, index.sets[set] || {}, update);
  index.updatedAt = collageLocalStamp();
  await outsideEditsInvoke("write_file_bytes", {
    path: `${collageModelDir(root, model)}/index.json`,
    bytes: new TextEncoder().encode(JSON.stringify(index, null, 1)),
  });
}

// lg.py's sheet_names.
function collageSheetNames(set, count, ext) {
  let base = set;
  const bytes = (s) => new TextEncoder().encode(s).length;
  while (base && bytes(`${base} (sheet 99 of 99)${ext}`) > 250) base = base.slice(0, -1);
  if (count === 1) return [`${base}${ext}`];
  return Array.from({ length: count }, (_, k) => `${base} (sheet ${k + 1} of ${count})${ext}`);
}

async function collageBitmapFromBytes(raw) {
  const bytes = raw instanceof Uint8Array ? raw : Uint8Array.from(raw || []);
  return await createImageBitmap(new Blob([bytes]));
}

// A picture fitted into the cell, never enlarged (lg.py uses Pillow's
// thumbnail). Pictures Chromium cannot draw go through ffmpeg.
async function collageLoadPicture(path, boxW, boxH) {
  try {
    const res = await fetch(window.__lg.assetUrl(path));
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    // Decoded at twice the cell's width, not at full size: a 26-megapixel
    // photo would otherwise take ~100 MB just to be drawn 234 pixels wide.
    const bitmap = await createImageBitmap(blob, { resizeWidth: boxW * 2, resizeQuality: "high" });
    const scale = Math.min(1, boxW / bitmap.width, boxH / bitmap.height);
    return { bitmap, w: Math.max(1, Math.round(bitmap.width * scale)), h: Math.max(1, Math.round(bitmap.height * scale)) };
  } catch {}
  return await collageLoadFrame(path, 0, boxW, boxH);
}

async function collageLoadFrame(path, at, boxW, boxH) {
  try {
    const raw = await outsideEditsInvoke("collage_frame", { path, at, width: boxW, height: boxH });
    const bitmap = await collageBitmapFromBytes(raw);
    return { bitmap, w: bitmap.width, h: bitmap.height };
  } catch {
    return null;
  }
}

async function collageVideoDuration(path) {
  try {
    return Number(await outsideEditsInvoke("collage_duration", { path })) || 0;
  } catch {
    return 0;
  }
}

async function collageMapLimited(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// Rows in sheet order: rows of up to six photos, then a row per video.
function collageRows(media) {
  const rows = [];
  const photos = media.images.map((f, i) => ({ label: `p${i + 1}`, file: f }));
  for (let i = 0; i < photos.length; i += COLLAGE_LAYOUT.columns)
    rows.push({ kind: "photos", cells: photos.slice(i, i + COLLAGE_LAYOUT.columns) });
  media.videos.forEach((f, i) => rows.push({ kind: "video", label: `v${i + 1}`, file: f }));
  return rows;
}

// Draws the Set's collages and writes them; answers their file names.
async function drawCollagesForSet(root, model, set, media, sheetsDir, ext) {
  const L = COLLAGE_LAYOUT;
  const rows = collageRows(media);
  const count = Math.ceil(rows.length / L.rowsPerSheet);
  const per = Math.ceil(rows.length / count);
  const names = collageSheetNames(set, count, ext);
  const cellW = Math.floor(L.width / L.columns);
  const boxW = cellW - 6;
  const boxH = L.cellHeight - L.labelHeight - 6;
  const folder = `${root}/${model}/${set}`;
  for (let k = 0; k < count; k++) {
    const part = rows.slice(k * per, (k + 1) * per);
    const canvas = new OffscreenCanvas(L.width, L.headerHeight + L.cellHeight * part.length);
    // A CPU canvas: drawing and encoding hundreds of sheets on the graphics
    // chip competes with the screen itself.
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = L.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.textBaseline = "top";
    ctx.font = `20px ${L.font}`;
    ctx.fillStyle = L.headInk;
    ctx.fillText(
      `${set}  [${media.images.length} img, ${media.videos.length} vid]  sheet ${k + 1}/${count}`,
      8,
      6,
    );
    for (let r = 0; r < part.length; r++) {
      const row = part[r];
      const y = L.headerHeight + r * L.cellHeight;
      let cells;
      let ink;
      if (row.kind === "photos") {
        ink = L.labelInk;
        cells = await collageMapLimited(row.cells, COLLAGE_DECODE_AT_ONCE, async (c) => ({
          label: c.label,
          pic: await collageLoadPicture(`${folder}/${c.file.name}`, boxW, boxH),
        }));
      } else {
        ink = L.videoInk;
        const path = `${folder}/${row.file.name}`;
        const dur = await collageVideoDuration(path);
        const times = Array.from({ length: L.videoFrames }, (_, i) => (dur * (i + 0.5)) / L.videoFrames);
        cells = await collageMapLimited(times, COLLAGE_DECODE_AT_ONCE, async (at) => ({
          label: `${row.label} ${at.toFixed(1)}/${Math.round(dur)}s`,
          pic: await collageLoadFrame(path, at, boxW, boxH),
        }));
      }
      ctx.font = `13px ${L.font}`;
      cells.forEach((cell, c) => {
        const x = c * cellW;
        ctx.fillStyle = ink;
        ctx.fillText(cell.label, x + 4, y + 1);
        if (!cell.pic) {
          ctx.fillStyle = L.labelInk;
          ctx.fillText("(could not be read)", x + 10, y + Math.floor(L.cellHeight / 2));
          return;
        }
        const { bitmap, w, h } = cell.pic;
        try {
          const ox = x + Math.floor((cellW - w) / 2);
          const oy = y + L.labelHeight + Math.floor((L.cellHeight - L.labelHeight - h) / 2);
          ctx.drawImage(bitmap, ox, oy, w, h);
        } finally {
          bitmap.close();
        }
      });
    }
    const blob =
      ext === ".png"
        ? await canvas.convertToBlob({ type: "image/png" })
        : await canvas.convertToBlob({ type: "image/jpeg", quality: L.jpegQuality });
    // Let go of the sheet's pixels now rather than whenever the collector runs.
    canvas.width = 0;
    canvas.height = 0;
    await outsideEditsInvoke("write_file_bytes", {
      path: `${sheetsDir}/${names[k]}`,
      bytes: new Uint8Array(await blob.arrayBuffer()),
    });
  }
  return names;
}

// Makes one Set's collage, over whatever it had. Answers { ok, made, message }.
async function makeCollageForSet(root, model, set) {
  const kind = await outsideEditsInvoke("path_kind", { path: `${root}/${model}/${set}` });
  if (kind !== "dir")
    return { ok: false, message: `'${set}' is not on disk under its own name (an ALT only?), so it has no collage.` };
  const media = await collageSetMedia(root, model, set);
  if (!media.images.length && !media.videos.length)
    return { ok: false, message: `'${set}' has no photos or videos.` };
  const index = await collageReadIndex(root, model);
  const rec = index.sets[set] || {};
  const dir = collageModelDir(root, model);
  const oldSheets = (rec.sheets || []).map((rel) => `${dir}/${rel}`);
  const ext = oldSheets.length && /\.png$/i.test(oldSheets[0]) ? ".png" : ".jpg";
  const names = await drawCollagesForSet(root, model, set, media, `${dir}/sheets`, ext);
  for (const p of oldSheets) {
    const name = p.slice(p.lastIndexOf("/") + 1);
    if (!names.includes(name)) await outsideEditsInvoke("remove_path", { path: p, recursive: false }).catch(() => {});
  }
  await collageRecordInIndex(root, model, set, {
    sheets: names.map((n) => `sheets/${n}`),
    sheetsFor: media.signature,
    signature: media.signature,
    images: media.images.length,
    videos: media.videos.length,
  });
  return { ok: true, made: true, message: `Made ${names.length === 1 ? "a collage" : `${names.length} collages`} of ${media.images.length + media.videos.length} files.` };
}

// Makes the collages of `sets` (every Set of the Model when null) in the
// background, one job at a time, always drawing them afresh -- lg.py only
// asks for the Sets with none or whose files changed. Answers
// { made, total, failed: [messages], stopped }.
async function makeCollagesForSets(root, model, label, sets = null) {
  if (COLLAGE_JOB) throw new Error(`already making collages for ${COLLAGE_JOB.label}`);
  const job = { kind: "collages", model, label, root, done: 0, total: 0, made: 0, failed: [] };
  COLLAGE_JOB = job;
  try {
    const list = Array.isArray(sets) && sets.length ? sets : await collageModelSets(root, model);
    job.total = list.length;
    for (const set of list) {
      // Lock now, a refresh into another library: stop.
      if (!WS.root || collageLibraryRoot() !== root) break;
      const started = performance.now();
      try {
        const res = await makeCollageForSet(root, model, set);
        if (res.made) job.made++;
        else if (!res.ok && !/no photos or videos/.test(res.message)) job.failed.push(res.message);
      } catch (err) {
        job.failed.push(`'${set}': ${err}`);
        if (typeof debugModeLog === "function") debugModeLog("collage", `${model}/${set}: ${err}`);
      }
      job.done++;
      await collageRestAfter(performance.now() - started);
    }
    return { made: job.made, total: job.total, failed: job.failed, stopped: job.done < job.total };
  } finally {
    COLLAGE_JOB = null;
  }
}

// A rest after each Set, three quarters as long as the Set took (at least a
// quarter of a second), so the machine is never kept busy end to end.
function collageRestAfter(workedMs) {
  const ms = Math.max(COLLAGE_REST_MIN_MS, Math.round(workedMs * COLLAGE_REST_SHARE));
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function collageJobSummary(label, result) {
  return (
    (result.stopped
      ? `Stopped making collages for ${label} after ${result.made} of ${result.total} Sets.`
      : `Made collages for ${result.made} Set${result.made === 1 ? "" : "s"} of ${label}.`) +
    (result.failed.length ? ` ${result.failed.length} could not be made: ${result.failed[0]}` : "")
  );
}


/* --- Model overview ------------------------------------------------------- */

// One tile per Set of a Model: the picture the Set's own card shows (its
// pick, else its first file), taken from the thumbnails the grid already made
// (window.__lg.requestThumb, 512px), so nearly nothing is decoded afresh. The
// tiles are numbered s1, s2... in lg.py's Set order, and index.json records
// which Set each number is ("overview"), so `lg overview` can name them.
const OVERVIEW_LAYOUT = Object.freeze({
  width: 1600,
  columns: 8,
  cellHeight: 250,
  labelHeight: 30,
  headerHeight: 32,
  rowsPerSheet: 6,
});

function overviewTilePicturePath(model, set) {
  const node = WS.dirByPath.get(`${model}/${set}`);
  const rec = node ? stillThumbnailRecordForDir(node) : null;
  if (!rec || (rec.type !== "image" && rec.type !== "video")) return null;
  const path = nativePathForRecord(rec);
  if (!path) return null;
  const frameTime = rec.type === "video" ? metaGetVideoThumbnailTimeForRecord(rec) : null;
  return { path, frameTime };
}

async function overviewLoadTile(pick, boxW, boxH) {
  if (!pick) return null;
  try {
    const url = await window.__lg.requestThumb(pick.path, 512, pick.frameTime);
    if (!url) return null;
    const res = await fetch(url);
    if (!res.ok) return null;
    const bitmap = await createImageBitmap(await res.blob());
    const scale = Math.min(1, boxW / bitmap.width, boxH / bitmap.height);
    return { bitmap, w: Math.max(1, Math.round(bitmap.width * scale)), h: Math.max(1, Math.round(bitmap.height * scale)) };
  } catch {
    return null;
  }
}

// Cuts text to fit maxW, with an ellipsis.
function collageFitText(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t}…`;
}

async function makeOverviewForModel(root, model, label) {
  if (COLLAGE_JOB) throw new Error(`already busy with ${COLLAGE_JOB.label}`);
  const job = { kind: "overview", model, label, root, done: 0, total: 0 };
  COLLAGE_JOB = job;
  try {
    const L = OVERVIEW_LAYOUT;
    const sets = await collageModelSets(root, model);
    if (!sets.length) return { ok: false, message: `'${label}' has no Sets.` };
    job.total = sets.length;
    const perSheet = L.columns * L.rowsPerSheet;
    const count = Math.ceil(sets.length / perSheet);
    const names = collageSheetNames("overview", count, ".jpg");
    const dir = collageModelDir(root, model);
    const cellW = Math.floor(L.width / L.columns);
    const boxW = cellW - 6;
    const boxH = L.cellHeight - L.labelHeight - 6;
    for (let k = 0; k < count; k++) {
      const part = sets.slice(k * perSheet, (k + 1) * perSheet);
      const rows = Math.ceil(part.length / L.columns);
      const canvas = new OffscreenCanvas(L.width, L.headerHeight + L.cellHeight * rows);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = COLLAGE_LAYOUT.background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.textBaseline = "top";
      ctx.font = `20px ${COLLAGE_LAYOUT.font}`;
      ctx.fillStyle = COLLAGE_LAYOUT.headInk;
      ctx.fillText(`${model}  [${sets.length} Sets]  overview ${k + 1}/${count}`, 8, 6);
      const tiles = await collageMapLimited(part, COLLAGE_DECODE_AT_ONCE, async (set) =>
        overviewLoadTile(overviewTilePicturePath(model, set), boxW, boxH),
      );
      ctx.font = `12px ${COLLAGE_LAYOUT.font}`;
      tiles.forEach((pic, i) => {
        const n = k * perSheet + i + 1;
        const x = (i % L.columns) * cellW;
        const y = L.headerHeight + Math.floor(i / L.columns) * L.cellHeight;
        ctx.fillStyle = COLLAGE_LAYOUT.headInk;
        ctx.fillText(`s${n}`, x + 4, y + 1);
        ctx.fillStyle = COLLAGE_LAYOUT.labelInk;
        ctx.fillText(collageFitText(ctx, part[i], cellW - 8), x + 4, y + 15);
        if (!pic) {
          ctx.fillText("(no picture)", x + 10, y + Math.floor(L.cellHeight / 2));
          return;
        }
        try {
          const ox = x + Math.floor((cellW - pic.w) / 2);
          const oy = y + L.labelHeight + Math.floor((L.cellHeight - L.labelHeight - pic.h) / 2);
          ctx.drawImage(pic.bitmap, ox, oy, pic.w, pic.h);
        } finally {
          pic.bitmap.close();
        }
      });
      job.done += part.length;
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: COLLAGE_LAYOUT.jpegQuality });
      canvas.width = 0;
      canvas.height = 0;
      await outsideEditsInvoke("write_file_bytes", {
        path: `${dir}/${names[k]}`,
        bytes: new Uint8Array(await blob.arrayBuffer()),
      });
    }
    // Sheets left over from a bigger overview.
    const index = await collageReadIndex(root, model);
    for (const rel of (index.overview && index.overview.sheets) || []) {
      if (!names.includes(rel)) await outsideEditsInvoke("remove_path", { path: `${dir}/${rel}`, recursive: false }).catch(() => {});
    }
    index.model = model;
    index.overview = { sheets: names, sets, madeAt: collageLocalStamp() };
    index.updatedAt = collageLocalStamp();
    await outsideEditsInvoke("write_file_bytes", {
      path: `${dir}/index.json`,
      bytes: new TextEncoder().encode(JSON.stringify(index, null, 1)),
    });
    return {
      ok: true,
      message: `Made an overview of ${sets.length} Sets of ${label} (${names.length} sheet${names.length === 1 ? "" : "s"}).`,
      files: names.map((n) => `models/${model}/${n}`),
    };
  } finally {
    COLLAGE_JOB = null;
  }
}

/* --- Video frames --------------------------------------------------------- */

// A sheet of `count` frames from one video, evenly spread between `from` and
// `to` seconds (the whole video when not given), each labelled with its time:
// for a question the six frames of a Set's collage cannot settle. Written to
// ai/work/frames/, which belongs to the agent's job and is cleared with it.
const FRAMES_LAYOUT = Object.freeze({ width: 1600, columns: 4, cellHeight: 300, labelHeight: 18, headerHeight: 32 });
const FRAMES_MAX = 48;

async function makeFramesForVideo(root, relPath, opts) {
  if (COLLAGE_JOB) throw new Error(`already busy with ${COLLAGE_JOB.label}`);
  const rel = String(relPath || "").replace(/^\/+|\/+$/g, "");
  const parts = rel.split("/");
  if (parts.length !== 3 || parts.some((p) => !p || p === "." || p === ".."))
    return { ok: false, message: "A frames request needs a video as Model/Set/file." };
  if (!COLLAGE_VIDEO_RE.test(parts[2])) return { ok: false, message: `'${parts[2]}' is not a video.` };
  const path = `${root}/${rel}`;
  if ((await outsideEditsInvoke("path_kind", { path })) !== "file")
    return { ok: false, message: `There is no file '${rel}'.` };
  const job = { kind: "frames", model: parts[0], label: rel, root, done: 0, total: 0 };
  COLLAGE_JOB = job;
  try {
    const L = FRAMES_LAYOUT;
    const dur = await collageVideoDuration(path);
    const count = Math.max(1, Math.min(FRAMES_MAX, Math.round(Number(opts.count) || 12)));
    let from = Math.max(0, Number(opts.from) || 0);
    let to = Number(opts.to) > 0 ? Number(opts.to) : dur;
    if (dur > 0) to = Math.min(to, dur);
    if (!(to > from)) return { ok: false, message: `Nothing between ${from}s and ${to}s (the video is ${Math.round(dur)}s).` };
    job.total = count;
    const times = Array.from({ length: count }, (_, i) => from + ((to - from) * (i + 0.5)) / count);
    const cellW = Math.floor(L.width / L.columns);
    const boxW = cellW - 6;
    const boxH = L.cellHeight - L.labelHeight - 6;
    const pics = await collageMapLimited(times, COLLAGE_DECODE_AT_ONCE, async (at) => {
      const pic = await collageLoadFrame(path, at, boxW, boxH);
      job.done++;
      return pic;
    });
    const rows = Math.ceil(count / L.columns);
    const canvas = new OffscreenCanvas(L.width, L.headerHeight + L.cellHeight * rows);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = COLLAGE_LAYOUT.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.textBaseline = "top";
    ctx.font = `20px ${COLLAGE_LAYOUT.font}`;
    ctx.fillStyle = COLLAGE_LAYOUT.headInk;
    ctx.fillText(collageFitText(ctx, `${rel}  [${from.toFixed(1)}-${to.toFixed(1)}s of ${Math.round(dur)}s]`, L.width - 16), 8, 6);
    ctx.font = `13px ${COLLAGE_LAYOUT.font}`;
    pics.forEach((pic, i) => {
      const x = (i % L.columns) * cellW;
      const y = L.headerHeight + Math.floor(i / L.columns) * L.cellHeight;
      ctx.fillStyle = COLLAGE_LAYOUT.videoInk;
      ctx.fillText(`f${i + 1} ${times[i].toFixed(1)}s`, x + 4, y + 1);
      if (!pic) {
        ctx.fillStyle = COLLAGE_LAYOUT.labelInk;
        ctx.fillText("(could not be read)", x + 10, y + Math.floor(L.cellHeight / 2));
        return;
      }
      try {
        const ox = x + Math.floor((cellW - pic.w) / 2);
        const oy = y + L.labelHeight + Math.floor((L.cellHeight - L.labelHeight - pic.h) / 2);
        ctx.drawImage(pic.bitmap, ox, oy, pic.w, pic.h);
      } finally {
        pic.bitmap.close();
      }
    });
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: COLLAGE_LAYOUT.jpegQuality });
    canvas.width = 0;
    canvas.height = 0;
    const stem = parts[2].replace(/\.[^.]+$/, "");
    let name = `${parts[0]} - ${parts[1]} - ${stem} ${Math.round(from)}-${Math.round(to)}s.jpg`.replace(/[\/:]/g, "_");
    while (new TextEncoder().encode(name).length > 250) name = name.slice(0, -5) + ".jpg";
    const file = `work/frames/${name}`;
    await outsideEditsInvoke("write_file_bytes", {
      path: `${root}/.local-gallery/ai/${file}`,
      bytes: new Uint8Array(await blob.arrayBuffer()),
    });
    return { ok: true, message: `Made ${count} frames of '${rel}'.`, files: [file] };
  } finally {
    COLLAGE_JOB = null;
  }
}

/* --- Requests ------------------------------------------------------------- */

// One picture request op from lg.py (outside-edits.js): { kind: "collages",
// model, sets? } | { kind: "overview", model } | { kind: "frames", path,
// count?, from?, to? }. Waits for a job already running.
async function runPictureRequest(op) {
  const kind = String(op.kind || "");
  const root = collageLibraryRoot();
  const fail = (message) => ({ kind, ok: false, message });
  if (!root) return fail("The library is not open.");
  while (COLLAGE_JOB) await new Promise((r) => setTimeout(r, 1000));
  if (kind === "frames") return Object.assign({ kind }, await makeFramesForVideo(root, op.path, op));
  const model = normalizeDirPathValue(op.model);
  if (!model || model.includes("/")) return fail(`A ${kind} request needs a Model.`);
  if ((await outsideEditsInvoke("path_kind", { path: `${root}/${model}` })) !== "dir")
    return fail(`There is no Model '${model}'.`);
  const node = WS.dirByPath.get(model);
  const label = (node && dirDisplayName(node)) || model;
  if (kind === "overview") return Object.assign({ kind }, await makeOverviewForModel(root, model, label));
  const sets = Array.isArray(op.sets) ? op.sets.map((x) => String(x || "")).filter(Boolean) : null;
  const result = await makeCollagesForSets(root, model, label, sets);
  return {
    kind,
    ok: !(result.stopped || result.failed.length),
    message: collageJobSummary(label, result),
    made: result.made,
    total: result.total,
  };
}
