// The native commands the page calls through lgInvoke (frontend/js/native.js).
//
// The command names and their argument and result shapes date from the
// app's Tauri (Rust) version, whose originals live in git history
// (src-tauri/src/*.rs); a function below names the one it mirrors where the
// behaviour is worth comparing.

"use strict";

const { app, shell, dialog, BrowserWindow } = require("electron");
const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");

const { devMode } = require("./dev");
const libraryAi = require("./library-ai");
const { scanTree, scanTreeText } = require("./library-scan");
const media = require("./media");
const session = require("./session");
const storedZip = require("./stored-zip");
const systemAuth = require("./system-auth");

// --- helpers ---------------------------------------------------------------

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

// ffmpeg exits non-zero for `-i file` with no output; the probe wants its
// stderr either way.
function runAllowingFailure(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ stdout: stdout || "", stderr: stderr || "", failed: !!err });
    });
  });
}

// Contact sheets are background work that may run for a whole library: it
// must never be able to take the machine over. Making the first collages of a
// Model of 900 one-video Sets ran six ffmpeg processes at a time, each using
// every core, about forty a second, beside the gallery drawing that Model's
// thumbnails -- fans flat out, and once the whole Mac locked up. So every
// collage ffmpeg here runs one decoding thread, at macOS's utility priority
// (taskpolicy -c utility: full speed on an idle Mac, yielding to anything the
// user is doing -- the background tier, -b, measured five times slower even
// when idle), at most COLLAGE_FFMPEG_AT_ONCE at a time however many are asked
// for, and is killed after COLLAGE_FFMPEG_TIMEOUT_MS if a broken file hangs it.
const COLLAGE_FFMPEG_AT_ONCE = 2;
const COLLAGE_FFMPEG_TIMEOUT_MS = 30000;
const TASKPOLICY = "/usr/sbin/taskpolicy";
let collageFfmpegRunning = 0;
const collageFfmpegWaiting = [];

async function collageFfmpeg(args, opts = {}, allowFailure = false) {
  const ff = findFfmpeg();
  if (!ff) throw "ffmpeg unavailable";
  if (collageFfmpegRunning >= COLLAGE_FFMPEG_AT_ONCE) {
    await new Promise((resolve) => collageFfmpegWaiting.push(resolve));
  }
  collageFfmpegRunning++;
  try {
    const background = process.platform === "darwin" && exists(TASKPOLICY);
    const cmd = background ? TASKPOLICY : ff;
    const argv = background ? ["-c", "utility", ff, ...args] : args;
    const options = { ...opts, timeout: COLLAGE_FFMPEG_TIMEOUT_MS, killSignal: "SIGKILL" };
    if (allowFailure) {
      return await new Promise((resolve) => {
        execFile(cmd, argv, { maxBuffer: 16 * 1024 * 1024, ...options }, (err, stdout, stderr) =>
          resolve({ stdout: stdout || "", stderr: stderr || "", failed: !!err }),
        );
      });
    }
    return await run(cmd, argv, options);
  } finally {
    collageFfmpegRunning--;
    const next = collageFfmpegWaiting.shift();
    if (next) next();
  }
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function exists(p) {
  try {
    fs.statSync(p);
    return true;
  } catch {
    return false;
  }
}

const REMEMBERED_LOOK_FILE = "look.json";

function configFile(name) {
  const dir = app.getPath("userData");
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
}

// Mirrors sanitize_download_name / sanitize_archive_name.
function sanitizeName(name, fallback) {
  const base = String(name || "").trim() || fallback;
  let cleaned = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
  cleaned = cleaned.trim().replace(/\.+$/, "").trim();
  return cleaned || fallback;
}

// "name (1).ext", like Finder. Mirrors unique_download_path / unique_archive_path.
function uniquePath(dir, name) {
  const first = path.join(dir, name);
  if (!exists(first)) return first;
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let n = 1; n < 10000; n++) {
    const candidate = path.join(dir, `${stem} (${n})${ext}`);
    if (!exists(candidate)) return candidate;
  }
  return path.join(dir, `${stem}-${Date.now()}${ext}`);
}

// --- ffmpeg ----------------------------------------------------------------

let FFMPEG = undefined;

// The copy packaged with the app, else ffmpeg-static in development, else a
// system install. A GUI app's PATH is minimal, so the usual places are named.
function findFfmpeg() {
  if (FFMPEG !== undefined) return FFMPEG;
  const candidates = [];
  if (app.isPackaged) candidates.push(path.join(process.resourcesPath, "ffmpeg"));
  try {
    candidates.push(require("ffmpeg-static"));
  } catch {}
  candidates.push(
    "/opt/homebrew/bin/ffmpeg",
    "/usr/local/bin/ffmpeg",
    "/usr/bin/ffmpeg",
    "/opt/local/bin/ffmpeg",
  );
  FFMPEG = candidates.find((p) => p && exists(p)) || null;
  if (devMode()) console.error(`[lg] ffmpeg: ${FFMPEG}`);
  return FFMPEG;
}

// Mirrors parse_ffmpeg_video_timing.
function parseVideoTiming(stderr) {
  let duration = 0;
  let frameRate = 0;
  for (const line of String(stderr || "").split("\n")) {
    if (duration <= 0) {
      const m = line.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
      if (m) duration = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    }
    if (frameRate <= 0 && line.includes("Video:")) {
      const m = line.match(/([\d.]+)\s+fps/);
      if (m) frameRate = Number(m[1]) || 0;
    }
  }
  return {
    duration: Number.isFinite(duration) ? Math.max(0, duration) : 0,
    frame_rate:
      Number.isFinite(frameRate) && frameRate > 0 ? Math.min(480, Math.max(1, frameRate)) : 0,
  };
}

// --- thumbnails ------------------------------------------------------------

const IMAGE_EXTS = new Set(["jpg", "jpeg", "png", "gif", "bmp", "tif", "tiff", "webp", "ico", "avif", "heic", "jxl"]);

// Bounds concurrent thumbnail work so a big folder does not start one ffmpeg
// per tile at once. Sized to the machine, clamped to [2, 6], as in lib.rs.
const THUMB_LIMIT = Math.min(6, Math.max(2, os.cpus().length));
let thumbActive = 0;
const thumbQueue = [];

function withThumbSlot(fn) {
  return new Promise((resolve, reject) => {
    const start = () => {
      thumbActive += 1;
      Promise.resolve()
        .then(fn)
        .then(resolve, reject)
        .finally(() => {
          thumbActive -= 1;
          const next = thumbQueue.shift();
          if (next) next();
        });
    };
    if (thumbActive < THUMB_LIMIT) start();
    else thumbQueue.push(start);
  });
}

async function nonEmpty(p) {
  try {
    return (await fsp.stat(p)).size > 0;
  } catch {
    return false;
  }
}

async function ffmpegThumb(ff, src, out, seek, edge) {
  const scale = `scale='min(${edge},iw)':'min(${edge},ih)':force_original_aspect_ratio=decrease`;
  const attempt = async (s) => {
    await runAllowingFailure(ff, [
      "-v", "error", "-ss", String(s), "-i", src,
      "-frames:v", "1", "-vf", scale, "-q:v", "4", "-y", out,
    ]);
    return nonEmpty(out);
  };
  if (seek > 0 && (await attempt(seek))) return true;
  return attempt(0);
}

async function quicklookThumb(src, out, edge) {
  const tmp = path.join(path.dirname(out), `.ql-tmp-${process.pid}-${Math.random().toString(36).slice(2)}`);
  await fsp.mkdir(tmp, { recursive: true });
  try {
    await runAllowingFailure("qlmanage", ["-t", "-s", String(edge), "-o", tmp, src]);
    const produced = path.join(tmp, `${path.basename(src)}.png`);
    if (!exists(produced)) throw new Error("quicklook produced no thumbnail");
    await fsp.rename(produced, out);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
}

// Mirrors thumbnail_to_cache: the cache key is path + size + mtime + edge +
// frame, so repeat calls short-circuit and edits or a new frame regenerate.
// How many thumbnails were asked for since the app started, and how many of
// those had to be made (sips / ffmpeg / QuickLook are the expensive part).
// Shown in the debug report.
const THUMB_STATS = { asked: 0, cached: 0, made: 0, madeMs: 0, byEdge: {} };

async function generateThumbnail(args) {
  THUMB_STATS.asked++;
  const startedAt = Date.now();
  const result = await generateThumbnailInner(args);
  if (result.cached) THUMB_STATS.cached++;
  else {
    THUMB_STATS.made++;
    THUMB_STATS.madeMs += Date.now() - startedAt;
    const edge = String(Math.min(2048, Math.max(16, Number(args && args.maxEdge) || 512)));
    THUMB_STATS.byEdge[edge] = (THUMB_STATS.byEdge[edge] || 0) + 1;
  }
  return result.path;
}

// Each process's share of the processor since the last call, and the
// thumbnail counts: what debug mode samples to show where heat comes from.
function appMetrics() {
  return {
    at: Date.now(),
    processes: app.getAppMetrics().map((m) => ({
      type: m.type,
      name: m.name || m.serviceName || "",
      cpu: Math.round((m.cpu && m.cpu.percentCPUUsage) || 0),
      memoryMB: Math.round(((m.memory && m.memory.workingSetSize) || 0) / 1024),
    })),
    thumbnails: { ...THUMB_STATS, byEdge: { ...THUMB_STATS.byEdge } },
  };
}

// Where a thumbnail of this file at this size and frame lives in the cache,
// made or not.
// A file of a Model in Storage (stored-zip.js) is cached under the path it
// had in the root, with the same size and date, so the thumbnails made before
// it was stored are found again, and are still there once it comes back.
async function thumbCachePlace({ path: src, maxEdge, outDir, frameTime }) {
  let st = await fsp.stat(src).catch(() => null);
  let keyPath = src;
  let stored = false;
  if (!st) {
    const hit = storedZip.resolveStoredPath(src);
    if (hit) {
      st = { size: hit.entry.size, mtimeMs: hit.entry.mtimeMs, isFile: () => true };
      keyPath = hit.originalPath;
      stored = true;
    }
  }
  if (!st || !st.isFile()) throw `not a file: ${src}`;
  const edge = Math.min(2048, Math.max(16, Number(maxEdge) || 512));
  const ft = Number.isFinite(frameTime) && frameTime >= 0 ? frameTime : 0.1;
  const dir = outDir ? String(outDir) : path.join(os.tmpdir(), "local-gallery-thumbs");
  const hash = crypto.createHash("sha1").update(keyPath).digest("hex").slice(0, 16);
  const base = `e${hash}-${st.size}-${Math.floor(st.mtimeMs)}-${edge}-${Math.floor(ft * 1000)}`;
  return { src, stored, edge, ft, dir, jpg: path.join(dir, `${base}.jpg`), png: path.join(dir, `${base}.png`) };
}

// A stored file copied out of its archive for the length of `fn(tempPath)`.
async function withStoredFileCopy(src, fn) {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "lg-stored-"));
  const tmp = path.join(tmpDir, path.basename(src));
  try {
    await storedZip.extractStoredFile(src, tmp);
    return await fn(tmp);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function existingThumb(place) {
  if (await nonEmpty(place.jpg)) return place.jpg;
  if (await nonEmpty(place.png)) return place.png;
  return "";
}

// The thumbnails already made for many files at once, "" for each one that
// is not: what a grid asks first, in one trip, before anything is made.
async function lookupThumbnails({ items, outDir }) {
  const list = Array.isArray(items) ? items : [];
  return Promise.all(
    list.map(async (it) => {
      try {
        const found = await existingThumb(
          await thumbCachePlace({ path: String(it.path), maxEdge: it.maxEdge, outDir, frameTime: it.frameTime }),
        );
        if (found) {
          THUMB_STATS.asked++;
          THUMB_STATS.cached++;
        }
        return found;
      } catch {
        return "";
      }
    }),
  );
}

async function generateThumbnailInner(args) {
  const place = await thumbCachePlace(args);
  const { edge, ft, dir, jpg, png } = place;
  const found = await existingThumb(place);
  if (found) return { path: found, cached: true };
  await fsp.mkdir(dir, { recursive: true });
  const made = await withThumbSlot(() =>
    place.stored
      ? withStoredFileCopy(place.src, (copy) => makeThumbnail(copy, edge, ft, jpg, png))
      : makeThumbnail(place.src, edge, ft, jpg, png),
  );
  return { path: made, cached: false };
}

async function makeThumbnail(src, edge, ft, jpg, png) {
  const ext = path.extname(src).slice(1).toLowerCase();
  if (IMAGE_EXTS.has(ext)) {
    // sips is macOS's own image tool (ImageIO), so it reads everything the
    // system does, AVIF and HEIC included. It is only asked to shrink: an
    // image already inside the edge is re-encoded at its own size.
    const dims = await runAllowingFailure("sips", ["-g", "pixelWidth", "-g", "pixelHeight", src]);
    const w = Number((/pixelWidth:\s*(\d+)/.exec(dims.stdout) || [])[1]) || 0;
    const h = Number((/pixelHeight:\s*(\d+)/.exec(dims.stdout) || [])[1]) || 0;
    const resize = !(w > 0 && h > 0 && Math.max(w, h) <= edge) ? ["-Z", String(edge)] : [];
    await runAllowingFailure("sips", [
      ...resize, "-s", "format", "jpeg", "-s", "formatOptions", "90", src, "--out", jpg,
    ]);
    if (await nonEmpty(jpg)) return jpg;
  } else {
    const ff = findFfmpeg();
    if (ff && (await ffmpegThumb(ff, src, jpg, ft, edge))) return jpg;
  }
  await quicklookThumb(src, png, edge);
  return png;
}

// --- the managed library ---------------------------------------------------

const MEDIA_FOLDER_NAME = "Local Gallery";
const MEDIA_FOLDER_HIDDEN_NAME = ".Local Gallery";

function mediaRootBase() {
  try {
    return app.getPath("documents");
  } catch {
    return app.getPath("pictures");
  }
}

// The library folder Jo picked (Library folder in the app menu), kept in the
// app's own settings (userData/library-folder.json), never in the library, so
// the library can live on an external drive. No file, or no path in it, means
// the default: Documents/Local Gallery (or ".Local Gallery").
const LIBRARY_FOLDER_FILE = "library-folder.json";

function chosenLibraryFolder() {
  try {
    const raw = JSON.parse(fs.readFileSync(configFile(LIBRARY_FOLDER_FILE), "utf8"));
    const p = raw && typeof raw.path === "string" ? raw.path.trim() : "";
    return p && path.isAbsolute(p) ? p : "";
  } catch {
    return "";
  }
}

function saveChosenLibraryFolder(p) {
  fs.writeFileSync(configFile(LIBRARY_FOLDER_FILE), JSON.stringify({ path: p || "" }));
}

// The chosen folder, or the one it was renamed to by Hide gallery folder
// ("X" <-> ".X" beside it), so either name is followed like the default's.
function chosenLibraryFolderOnDisk(p) {
  if (isDir(p)) return p;
  const dir = path.dirname(p);
  const base = path.basename(p);
  const other = path.join(dir, base.startsWith(".") ? base.slice(1) : `.${base}`);
  return base.length > 1 && isDir(other) ? other : "";
}

// Mirrors get_media_root: a hidden library wins over a visible one.
// A chosen folder that is not there (a drive not plugged in) is never made:
// it is an error the page shows with a way to wait or pick again.
function getMediaRoot() {
  if (devMode() && process.env.LG_DEV_MEDIA_ROOT) {
    fs.mkdirSync(process.env.LG_DEV_MEDIA_ROOT, { recursive: true });
    return process.env.LG_DEV_MEDIA_ROOT;
  }
  const chosen = chosenLibraryFolder();
  if (chosen) {
    const found = chosenLibraryFolderOnDisk(chosen);
    if (!found) throw `library folder missing: ${chosen}`;
    return found;
  }
  const base = mediaRootBase();
  const hidden = path.join(base, MEDIA_FOLDER_HIDDEN_NAME);
  if (isDir(hidden)) return hidden;
  const dir = path.join(base, MEDIA_FOLDER_NAME);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// Never throws: what the Library folder row and the error screen show.
function libraryFolderInfo() {
  const chosen = chosenLibraryFolder();
  if (devMode() && process.env.LG_DEV_MEDIA_ROOT) {
    return { path: process.env.LG_DEV_MEDIA_ROOT, chosen: false, available: true };
  }
  if (chosen) {
    const found = chosenLibraryFolderOnDisk(chosen);
    return { path: found || chosen, chosen: true, available: !!found };
  }
  const base = mediaRootBase();
  const hidden = path.join(base, MEDIA_FOLDER_HIDDEN_NAME);
  return { path: isDir(hidden) ? hidden : path.join(base, MEDIA_FOLDER_NAME), chosen: false, available: true };
}

function getMetadataRoot() {
  const dir = path.join(getMediaRoot(), ".local-gallery");
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, "thumbs"), { recursive: true });
  return dir;
}

function mediaFolderIsHidden() {
  const chosen = chosenLibraryFolder();
  if (chosen) {
    const found = chosenLibraryFolderOnDisk(chosen);
    return !!found && path.basename(found).startsWith(".");
  }
  return isDir(path.join(mediaRootBase(), MEDIA_FOLDER_HIDDEN_NAME));
}

// Mirrors set_media_folder_hidden_at: refuses when both names exist.
function setMediaFolderHidden(hidden) {
  const chosen = chosenLibraryFolder();
  if (chosen) {
    const found = chosenLibraryFolderOnDisk(chosen);
    if (!found) throw `library folder missing: ${chosen}`;
    const dir = path.dirname(found);
    if (dir === "/Volumes" || dir === "/") throw "a whole drive can't be hidden; put the library in a folder on it";
    const plain = path.basename(found).replace(/^\.+/, "");
    if (!plain) throw "this folder's name can't be hidden";
    const to = path.join(dir, hidden ? `.${plain}` : plain);
    if (to === found) return to;
    if (isDir(to)) throw `both "${plain}" and ".${plain}" exist; combine them by hand first`;
    fs.renameSync(found, to);
    saveChosenLibraryFolder(to);
    return to;
  }
  const base = mediaRootBase();
  const visible = path.join(base, MEDIA_FOLDER_NAME);
  const dotted = path.join(base, MEDIA_FOLDER_HIDDEN_NAME);
  const [from, to] = hidden ? [visible, dotted] : [dotted, visible];
  if (isDir(from) && isDir(to)) {
    throw `both "${MEDIA_FOLDER_NAME}" and "${MEDIA_FOLDER_HIDDEN_NAME}" exist; combine them by hand first`;
  }
  if (isDir(from)) fs.renameSync(from, to);
  else if (!isDir(to)) fs.mkdirSync(to, { recursive: true });
  return to;
}

// macOS's folder picker. Answers the picked folder (now saved) or "" when
// cancelled. Nothing is opened or moved here; the page reopens the library.
async function chooseLibraryFolder(event) {
  const win = (event && BrowserWindow.fromWebContents(event.sender)) || BrowserWindow.getFocusedWindow();
  const current = libraryFolderInfo();
  const opts = {
    title: "Choose the library folder",
    buttonLabel: "Use This Folder",
    message: "Choose the folder Local Gallery opens. Its Models are the folders directly inside it.",
    properties: ["openDirectory", "createDirectory", "showHiddenFiles"],
    defaultPath: current.available ? current.path : path.dirname(current.path),
  };
  const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (res.canceled || !res.filePaths || !res.filePaths[0]) return "";
  const picked = res.filePaths[0];
  // The default folder picked by hand is the same as no choice at all.
  const base = mediaRootBase();
  const isDefault = picked === path.join(base, MEDIA_FOLDER_NAME) || picked === path.join(base, MEDIA_FOLDER_HIDDEN_NAME);
  saveChosenLibraryFolder(isDefault ? "" : picked);
  return picked;
}

// --- the command table ------------------------------------------------------

const COMMANDS = {
  app_version: () => app.getVersion(),

  // The look (theme, UI tint and highlight, and the custom properties they
  // paint) of the library last open, saved for the next launch. media.js hands
  // it to the page before anything runs (window.__LG_REMEMBERED_LOOK), so the
  // boot splash and the passcode screen are in it. A synchronous file write,
  // because localStorage can lose its last write when the app quits.
  remember_look: ({ look }) => {
    if (!look || typeof look !== "object") return false;
    fs.writeFileSync(configFile(REMEMBERED_LOOK_FILE), JSON.stringify(look));
    return true;
  },

  dev_report: ({ msg }) => {
    console.error(`[lg-dev] ${msg}`);
  },

  // Development only: a real (trusted) key press, sent the way the OS would,
  // so a test script can measure input-to-screen latency.
  dev_send_key: async ({ keyCode, modifiers }, event) => {
    if (!devMode()) throw "dev only";
    const mods = Array.isArray(modifiers) ? modifiers : [];
    event.sender.sendInputEvent({ type: "rawKeyDown", keyCode, modifiers: mods });
    event.sender.sendInputEvent({ type: "keyUp", keyCode, modifiers: mods });
  },

  // Development only: real (trusted) mouse input -- a move, a click (with a
  // click count for double-clicks) or a wheel turn -- for testing the mouse
  // controls the way the OS would send them.
  dev_send_mouse: async ({ type, x, y, button, clickCount, modifiers, deltaX, deltaY }, event) => {
    if (!devMode()) throw "dev only";
    const mods = Array.isArray(modifiers) ? modifiers : [];
    const base = { x: Math.round(x), y: Math.round(y), modifiers: mods };
    const btn = button || "left";
    if (type === "move") {
      event.sender.sendInputEvent({ ...base, type: "mouseEnter" });
      event.sender.sendInputEvent({ ...base, type: "mouseMove" });
    } else if (type === "wheel") {
      event.sender.sendInputEvent({ ...base, type: "mouseWheel", deltaX: -Number(deltaX || 0), deltaY: -Number(deltaY || 0), wheelTicksX: -Number(deltaX || 0) / 100, wheelTicksY: -Number(deltaY || 0) / 100, canScroll: true });
    } else {
      const count = Number(clickCount) || 1;
      event.sender.sendInputEvent({ ...base, type: "mouseDown", button: btn, clickCount: count });
      event.sender.sendInputEvent({ ...base, type: "mouseUp", button: btn, clickCount: count });
    }
  },

  // Development only: save what the page shows as a PNG, so a test script can
  // look at a screen without the window taking over the display.
  dev_capture: async ({ path: out }, event) => {
    if (!devMode()) throw "dev only";
    const image = await event.sender.capturePage(undefined, { stayHidden: true });
    fs.writeFileSync(String(out), image.toPNG());
    return image.getSize();
  },

  generate_thumbnail: (args) => generateThumbnail(args),
  lookup_thumbnails: (args) => lookupThumbnails(args),

  probe_video_timing: async ({ path: p }) => {
    const ff = findFfmpeg();
    if (!ff) throw "ffmpeg unavailable";
    const stored = !exists(p) && !!storedZip.resolveStoredPath(p);
    if (!exists(p) && !stored) throw `not a file: ${p}`;
    const { stderr } = stored
      ? await withStoredFileCopy(p, (copy) => runAllowingFailure(ff, ["-hide_banner", "-i", copy]))
      : await runAllowingFailure(ff, ["-hide_banner", "-i", p]);
    const timing = parseVideoTiming(stderr);
    if (timing.duration <= 0 && timing.frame_rate <= 0) throw "video timing unavailable";
    return timing;
  },

  // One frame of a video (at `at` seconds) or a picture Chromium cannot draw
  // (HEIC...), scaled to fit width x height, as JPEG bytes; and a video's
  // length. For contact sheets (features/collages.js), which are background
  // work: see collageFfmpeg.
  collage_frame: async ({ path: p, at, width, height }) => {
    if (!exists(p)) throw `not a file: ${p}`;
    const w = Math.max(16, Math.round(Number(width) || 240));
    const h = Math.max(16, Math.round(Number(height) || 360));
    const args = ["-v", "error", "-nostdin", "-threads", "1"];
    if (Number(at) > 0) args.push("-ss", Number(at).toFixed(2));
    args.push(
      "-i", p, "-frames:v", "1",
      "-vf", `scale=${w}:${h}:force_original_aspect_ratio=decrease`,
      "-threads", "1", "-f", "image2pipe", "-vcodec", "mjpeg", "-q:v", "3", "-",
    );
    const { stdout } = await collageFfmpeg(args, { encoding: "buffer" });
    if (!stdout || !stdout.length) throw `no frame: ${p}`;
    return stdout;
  },
  collage_duration: async ({ path: p }) => {
    if (!exists(p)) throw `not a file: ${p}`;
    const { stderr } = await collageFfmpeg(["-hide_banner", "-nostdin", "-i", p], {}, true);
    return parseVideoTiming(String(stderr || "")).duration || 0;
  },

  write_download_file: async ({ fileName, bytes }) => {
    const dir = app.getPath("downloads");
    await fsp.mkdir(dir, { recursive: true });
    const target = uniquePath(dir, sanitizeName(fileName, "local-gallery-export.gif"));
    await fsp.writeFile(target, Buffer.from(bytes || []));
    return target;
  },

  // fs.rs
  scan_dir: async ({ path: dir }) => {
    let names;
    try {
      names = await fsp.readdir(dir);
    } catch (err) {
      throw `read_dir ${dir}: ${err.message}`;
    }
    const dirs = [];
    const files = [];
    // stat follows symlinks, so linked folders and files classify correctly.
    const stats = await Promise.all(names.map((n) => fsp.stat(path.join(dir, n)).catch(() => null)));
    names.forEach((name, i) => {
      const st = stats[i];
      if (!st) return;
      if (st.isDirectory()) dirs.push(name);
      else if (st.isFile()) files.push({ name, size: st.size, mtime_ms: Math.floor(st.mtimeMs) });
    });
    return { dirs, files };
  },

  app_metrics: () => appMetrics(),

  // The whole library in one answer; see library-scan.js.
  scan_tree: (args) => (args && args.asText ? scanTreeText(args) : scanTree(args)),

  path_kind: ({ path: p }) => {
    try {
      const st = fs.statSync(p);
      if (st.isDirectory()) return "dir";
      if (st.isFile()) return "file";
    } catch {}
    return "none";
  },

  read_file_bytes: async ({ path: p }) => {
    try {
      return await fsp.readFile(p);
    } catch (err) {
      // A file of a Model in Storage, read out of its archive.
      const range = (() => {
        try {
          return storedZip.storedFileRange(p);
        } catch {
          return null;
        }
      })();
      if (range) {
        const fh = await fsp.open(range.zipAbs, "r");
        try {
          const buf = Buffer.alloc(range.size);
          await fh.read(buf, 0, range.size, range.start);
          return buf;
        } finally {
          await fh.close();
        }
      }
      throw `read ${p}: ${err.message}`;
    }
  },

  // Storage (stored-zip.js): a Model in the root becomes one uncompressed ZIP
  // in the Storage folder, and back. The page passes absolute paths.
  // `folders` / `names`: a Model and its ALT folders, moved together.
  store_model: ({ root, folder, folders }) =>
    storedZip.storeModels({ rootAbs: root, folders: folders || [folder] }),
  unstore_model: ({ root, name, names }) =>
    storedZip.unstoreModels({ rootAbs: root, names: names || [name] }),

  // Atomic: temp file, then rename over the target.
  write_file_bytes: async ({ path: p, bytes }) => {
    await fsp.mkdir(path.dirname(p), { recursive: true });
    const tmp = `${p}.lgtmp`;
    await fsp.writeFile(tmp, Buffer.from(bytes || []));
    await fsp.rename(tmp, p);
  },

  stat_path: async ({ path: p }) => {
    try {
      const st = await fsp.stat(p);
      return { size: st.size, mtime_ms: st.mtimeMs, is_dir: st.isDirectory() };
    } catch {
      return null;
    }
  },

  // Writes the AI instructions and tool into the open library (library-ai.js).
  library_ai_install: (args) => libraryAi.install(args),

  make_dir: async ({ path: p }) => {
    await fsp.mkdir(p, { recursive: true });
  },

  touch_file: async ({ path: p }) => {
    if (exists(p)) return;
    await fsp.mkdir(path.dirname(p), { recursive: true });
    await (await fsp.open(p, "a")).close();
  },

  remove_path: async ({ path: p, recursive }) => {
    let st;
    try {
      st = await fsp.lstat(p);
    } catch {
      return; // already gone
    }
    try {
      if (st.isDirectory()) {
        if (recursive) await fsp.rm(p, { recursive: true, force: true });
        else await fsp.rmdir(p);
      } else {
        await fsp.unlink(p);
      }
    } catch (err) {
      throw `remove ${p}: ${err.message}`;
    }
  },

  // Refuses to overwrite, like rename_path.
  rename_path: async ({ from, to }) => {
    if (exists(to)) throw `target already exists: ${to}`;
    await fsp.mkdir(path.dirname(to), { recursive: true });
    try {
      await fsp.rename(from, to);
    } catch (err) {
      throw `rename ${from} -> ${to}: ${err.message}`;
    }
  },

  allow_media_scope: ({ path: p }) => {
    media.allowDirectory(p);
  },

  get_media_root: () => getMediaRoot(),
  get_metadata_root: () => getMetadataRoot(),
  media_folder_is_hidden: () => mediaFolderIsHidden(),
  library_folder_info: () => libraryFolderInfo(),
  choose_library_folder: (_args, event) => chooseLibraryFolder(event),
  use_default_library_folder: () => {
    saveChosenLibraryFolder("");
    return libraryFolderInfo();
  },
  set_media_folder_hidden: ({ hidden }) => setMediaFolderHidden(!!hidden),

  reveal_path: async ({ path: p }) => {
    const err = await shell.openPath(String(p || ""));
    if (err) throw `open failed: ${err}`;
  },


  // The lock: Touch ID or the Mac's password (system-auth.js).
  system_auth_status: () => systemAuth.status(),
  system_auth_touchid: ({ reason, rect }, event) => systemAuth.touchId({ reason, rect }, event),
  system_auth_touchid_move: ({ rect }, event) => systemAuth.moveTouchId({ rect }, event),
  system_auth_cancel: () => systemAuth.cancelTouchId(),
  system_auth_password: ({ password }) => systemAuth.checkPassword({ password }),

  // session.rs
  session_status: () => session.status(),
  session_set_unlocked: ({ unlocked }) => session.setUnlocked(!!unlocked),
  session_save_view: ({ view }) => session.saveView(String(view || "")),
  session_heartbeat: () => session.heartbeat(),
};

// Grok / Claude / Variations register theirs from embedded.js.
function registerCommands(extra) {
  Object.assign(COMMANDS, extra);
}

// Errors travel back as plain strings, the way Tauri rejects, because the page
// shows them as `${err}`.
async function dispatch(cmd, args, event) {
  const fn = Object.prototype.hasOwnProperty.call(COMMANDS, cmd) ? COMMANDS[cmd] : null;
  if (!fn) return { ok: false, error: `unknown command: ${cmd}` };
  try {
    const value = await fn(args || {}, event);
    return { ok: true, value: value === undefined ? null : value };
  } catch (err) {
    const error = typeof err === "string" ? err : (err && err.message) || String(err);
    return { ok: false, error };
  }
}

module.exports = { dispatch, registerCommands, parseVideoTiming, findFfmpeg };
