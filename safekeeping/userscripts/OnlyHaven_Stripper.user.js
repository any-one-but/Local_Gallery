// ==UserScript==
// @name         OnlyHaven Stripper
// @namespace    https://github.com/any-one-but/Local_Gallery
// @version      00.05.03
// @description  OnlyHaven (cum.st) creator downloader. Drop a creator link to download her posts, one zip per post, named by creator and date. Filter by file type, post number and date.
// @author       normal person
// @updateURL    https://raw.githubusercontent.com/any-one-but/Local_Gallery/main/safekeeping/userscripts/OnlyHaven_Stripper.user.js
// @downloadURL  https://raw.githubusercontent.com/any-one-but/Local_Gallery/main/safekeeping/userscripts/OnlyHaven_Stripper.user.js
// @match        *://cum.st/*
// @match        *://www.cum.st/*
// @require      https://cdnjs.cloudflare.com/ajax/libs/jszip/3.1.5/jszip.min.js
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// @connect      cum.st
// @connect      *.cum.st
// @run-at       document-start
// ==/UserScript==

// ===========================================================================
// WHAT THIS IS
// ===========================================================================
// The Playboy Plus Stripper, rebuilt for OnlyHaven (cum.st), an archive of
// OnlyFans and Fansly creators. Same panel, same queue, same job: drop a
// creator and take her whole library in one go. What changes is that the unit
// is a post rather than a gallery, so the files are named the way every other
// post Stripper names them (Reddit, Twitter, Pawchive):
//
//   OnlyHaven/<Creator>/<YYMMDD>-<Creator>-<000001> - <title>.zip
//     holding  <same name>/<same name>_000001.jpg, _000002.mp4, ...
//
// The file number is the file's place in the post, so a post taken as images
// only and later as videos only gives files that never share a name.
//
// Media files only: no caption text file goes in the zip.
//
// The six-digit number is the post's place in her history, oldest first, so
// post 1 is her first post and the numbers mean the same thing every run. The
// title is the post's own title, or the first line of its caption, or
// `post_<id>` when there is neither.
//
// The site is easy to read. Its pages arrive empty and fill themselves in from
// a plain public API, and this script asks the same API:
//
//   /api/v1/<service>/user/<id>/profile             who she is
//   /api/v1/<service>/user/<id>/posts?o=&n=50&sort  her posts, 50 at a time
//
// Each post lists its attachments with a storage key, and the full-size file
// is https://cdn.cum.st/media/<key>/<variant> — the same link behind the
// site's own Download button. (It was e1.cum.st until December 2026; that host
// stopped answering, which is what broke every download. Its name no longer
// resolves at all, so it is not tried.) Locked attachments (paid content the archive never got)
// carry no key and are left out. Posts with nothing downloadable in them are
// not posts here: no zip, no number. DMs are not taken; they have no dates and
// are mostly the same promo clip sent again and again.
//
// ---------------------------------------------------------------------------
// THE PANEL
// ---------------------------------------------------------------------------
// Drop a creator link, or a post link (it resolves to whoever posted it). A row
// appears with her name, counts down five seconds and adds itself to the
// queue. Press Download to go now, × to drop it. Drop into a collapsed panel
// and it goes straight in. While a run is going the other rows say Add to
// queue and start one after another.
//
// Nothing remembers what has been downloaded: a run takes whatever the
// filters let through, every time. The three filters sit under the drop area
// and are read when a run starts:
//
//   Type    Both, Images or Videos. A post with none of that type is skipped.
//   Posts   post numbers, as a list of numbers and ranges: 1,2,3-5,74. An
//           open end runs to her first or last post: 1100- or -20.
//   Dates   dates as YYMMDD, or a whole month as YYMM (or a year as YY), in
//           the same list shape: 2601-260704, 261005-, 2512. A month at the
//           start of a range means its first day, at the end its last day.
//
// Empty means no limit. A field it cannot read says so under itself and the
// run does not start until it is fixed.
//
// ---------------------------------------------------------------------------
// FAILURES
// ---------------------------------------------------------------------------
// A file whose original will not come is taken from its next-best copy
// (720p for a video) when the site has one. A post where some files still
// will not come is saved with the rest, and each
// missing file is named in the report. A post where none come fails, and is
// kept in a list, with the reason for each file in
// it, until a later run saves it. So is a creator whose post list could not
// be read. The list is shared by every cum.st tab and survives a reload. When
// it holds anything, the foot of the panel says how many failed and why
// (grouped by reason), with three buttons:
//
//   Retry failed   queues every creator with failures, taking only the posts
//                  that failed (by post id, so new posts do not shift them)
//                  with the file type they were taken with.
//   Copy report    copies a plain-text report: the reasons with counts, then
//                  every failed post with its files, sizes, links and the
//                  exact error, then notes that are not failures (files gone
//                  from the site, saves that fell back to a plain download).
//   Clear          forgets the list.
//
// ---------------------------------------------------------------------------
// NUMBERS ON THE SITE
// ---------------------------------------------------------------------------
// On a creator's page every post card gets a small label with its number in
// the top-left corner, the same number the zip is named with, so the Posts
// filter can be read straight off the grid. The numbers need her whole post
// list, which is read once (a few seconds for a big creator) and kept; later
// visits only ask the site whether anything changed.
// ===========================================================================

(function () {
  'use strict';

  if (!/^(?:www\.)?cum\.st$/i.test(location.hostname)) return;
  if (window.__onlyHavenStripperLoaded) return;
  window.__onlyHavenStripperLoaded = true;

  // ===========================================================================
  // CONFIG
  // ===========================================================================

  const ORIGIN = location.origin;
  // Where the files live, tried in this order. The site's own Download button
  // points at cdn. e1 was the host until it stopped answering; trying it
  // anyway cost every failing file three more retries and hid cdn's own
  // answer behind e1's "network error", so it is gone from the list.
  const FILE_HOSTS = ['https://cdn.cum.st'];

  // The API answers 50 posts at a time whatever is asked for.
  const PAGE_SIZE = 50;
  const MAX_PAGES = 1000;

  // Unhurried on purpose: a bulk run is meant to be left alone, not raced.
  const PAGE_DELAY_MS = 400;     // between listing pages
  const POST_DELAY_MS = 300;     // between posts in a run
  const FILE_DELAY_MS = 120;     // between files within one lane
  const IMAGE_CONCURRENCY = 3;

  const MAX_RETRIES = 3;
  const PAGE_TIMEOUT_MS = 45000;
  const BLOB_TIMEOUT_MS = 180000;
  const VIDEO_TIMEOUT_MS = 3600000;
  // A save gets 20 seconds plus one more for every 10 MB of zip, up to ten
  // minutes: a flat 20 seconds timed out on big zips while the browser was
  // still writing them, and the fallbacks then saved the same zip twice.
  const SAVE_TIMEOUT_MS = 20000;
  const SAVE_TIMEOUT_MAX_MS = 600000;
  const VIDEO_SIZE_WARN_BYTES = 900 * 1024 * 1024;

  // Everything lands under one folder in your downloads directory.
  const ROOT_FOLDER = 'OnlyHaven';
  const NAME_CHARS = 40;

  // How long a dropped creator sits in the list before it adds itself.
  const AUTO_START_MS = 5000;
  // How long the collapsed panel's header says what it just took.
  const COLLAPSED_CUE_MS = 2200;

  const IMAGE_EXTS = new Set(['avif', 'bmp', 'gif', 'heic', 'jpeg', 'jpg', 'png', 'tif', 'tiff', 'webp']);
  const VIDEO_EXTS = new Set(['avi', 'flv', 'm4v', 'mkv', 'mov', 'mp4', 'webm', 'wmv']);
  // The only two answers that mean a file will never be there again. Anything
  // else is a bad afternoon and is tried again next run.
  // A file that would not come is asked for again after the rest of its post,
  // once after each of these waits. The file host sometimes refuses a file
  // for a while and then serves it (seen: the same video failing in one run
  // and coming at once a few minutes later).
  const LATE_RETRY_WAITS_MS = [8000, 30000];
  const MEDIA_GONE_STATUSES = new Set([404, 410]);

  // The site accent: OnlyHaven's blue (#028cd4), warmed a step so it sits on the
  // dark panel rather than glowing off it.
  const ACCENT = '#5fa8d6';
  const ACCENT_DEEP = '#3d86b4';
  const ACCENT_RGB = '95, 168, 214';
  const acc = alpha => `rgba(${ACCENT_RGB}, ${alpha})`;

  // Each creator's numbered post list, kept so the labels on her cards come
  // back at once. The two old keys are the retired download record; whatever
  // they still hold is deleted at start.
  const LIST_KEY_PREFIX = 'oh:list:';
  const FAILURES_KEY = 'oh:failures';
  const FAILURE_NOTES_MAX = 300;
  const SCRIPT_VERSION = '00.05.03';
  const RETIRED_KEY_PREFIXES = ['oh:dl:', 'oh:creators'];
  const PANEL_POS_KEY = 'OnlyHavenStripper.panelpos.v1';
  const FILTERS_KEY = 'OnlyHavenStripper.filters.v1';
  const PANEL_ID = 'onlyHavenStripperPanel';

  // ===========================================================================

  const state = {
    busy: false,
    cancel: false,
    aborters: new Set(),
    transport: '',
    queue: [],
    currentJobKey: ''
  };

  const ui = {};
  const styleEls = [];
  let COLLAPSED_CUE_TIMER = 0;

  // @require lands in the sandbox scope in some managers and on window in others.
  function resolveJSZip() {
    try { if (typeof JSZip === 'function') return JSZip; } catch {}
    try { if (typeof window.JSZip === 'function') return window.JSZip; } catch {}
    return null;
  }

  // --- storage --------------------------------------------------------------
  //
  // The extension's own storage, so the record survives the site's data being
  // cleared and is shared by every cum.st tab. localStorage stands in where a
  // manager does not provide it.

  function gmGet(key, fallback) {
    try {
      if (typeof GM_getValue === 'function') {
        const v = GM_getValue(key, null);
        if (v == null) return fallback;
        return typeof v === 'string' ? JSON.parse(v) : v;
      }
    } catch {}
    try {
      const v = localStorage.getItem(key);
      return v == null ? fallback : JSON.parse(v);
    } catch { return fallback; }
  }

  function gmSet(key, value) {
    const text = JSON.stringify(value);
    try { if (typeof GM_setValue === 'function') { GM_setValue(key, text); return; } } catch {}
    try { localStorage.setItem(key, text); } catch {}
  }

  function gmDelete(key) {
    try { if (typeof GM_deleteValue === 'function') { GM_deleteValue(key); return; } } catch {}
    try { localStorage.removeItem(key); } catch {}
  }

  function gmKeys(prefix) {
    try {
      if (typeof GM_listValues === 'function') return GM_listValues().filter(k => String(k).startsWith(prefix));
    } catch {}
    try { return Object.keys(localStorage).filter(k => k.startsWith(prefix)); } catch { return []; }
  }

  function clearRetiredRecord() {
    RETIRED_KEY_PREFIXES.forEach(prefix => gmKeys(prefix).forEach(gmDelete));
  }

  function creatorKey(service, id) {
    return `${String(service || '').toLowerCase()}:${String(id || '')}`;
  }

  // --- failures -------------------------------------------------------------
  //
  // What failed, kept until a run saves it. Read afresh before every write, so
  // two tabs downloading at once add to one list rather than overwrite it.
  //
  //   { posts: { "<creator key>|<post id>": post failure },
  //     creators: { "<creator key>": creator failure },
  //     notes: [ { at, who, what } ] }
  //
  // A post failure: { key, service, id, name, postId, number, date, base,
  //   type, code, reason, files: [{ kind, bytes, url, code, reason }], at, tries }
  // A creator failure: { key, service, id, name, filters, code, reason, at, tries }

  let failuresCache = null;

  function readFailures() {
    const v = gmGet(FAILURES_KEY, null);
    const out = v && typeof v === 'object' ? v : {};
    if (!out.posts || typeof out.posts !== 'object') out.posts = {};
    if (!out.creators || typeof out.creators !== 'object') out.creators = {};
    if (!Array.isArray(out.notes)) out.notes = [];
    return out;
  }

  function failures() {
    if (!failuresCache) failuresCache = readFailures();
    return failuresCache;
  }

  function changeFailures(change) {
    const f = readFailures();
    change(f);
    if (f.notes.length > FAILURE_NOTES_MAX) f.notes = f.notes.slice(-FAILURE_NOTES_MAX);
    if (Object.keys(f.posts).length || Object.keys(f.creators).length || f.notes.length) gmSet(FAILURES_KEY, f);
    else gmDelete(FAILURES_KEY);
    failuresCache = f;
    renderFailures();
  }

  function recordPostFailure(creator, post, type, err) {
    const why = reasonOf(err);
    const files = Array.isArray(err && err.fileFailures) ? err.fileFailures : [];
    changeFailures(f => {
      const id = `${creator.key}|${post.id}`;
      const before = f.posts[id];
      f.posts[id] = {
        key: creator.key, service: creator.service, id: creator.id, name: creator.name,
        postId: post.id, number: post.number, date: post.dateSec, base: post.base, type,
        code: why.code, reason: why.text, files,
        at: Date.now(), tries: (before && before.tries || 0) + 1
      };
    });
  }

  function clearPostFailure(creatorKey, postId) {
    if (!failures().posts[`${creatorKey}|${postId}`]) return;
    changeFailures(f => { delete f.posts[`${creatorKey}|${postId}`]; });
  }

  function recordCreatorFailure(job, err) {
    const why = reasonOf(err);
    const filters = job.filters || {};
    changeFailures(f => {
      const before = f.creators[job.key];
      f.creators[job.key] = {
        key: job.key, service: job.service, id: job.id, name: job.name,
        filters: { type: filters.type || 'both', postsText: filters.postsText || '', datesText: filters.datesText || '' },
        code: why.code, reason: why.text, at: Date.now(), tries: (before && before.tries || 0) + 1
      };
    });
  }

  function clearCreatorFailure(creatorKey) {
    if (!failures().creators[creatorKey]) return;
    changeFailures(f => { delete f.creators[creatorKey]; });
  }

  function noteForReport(who, what, kind) {
    changeFailures(f => { f.notes.push({ at: Date.now(), who: String(who || ''), what: String(what || ''), kind: kind || '' }); });
  }

  // Each error is sorted into a kind, so the panel can say "12 server busy"
  // rather than list twelve lines. The text keeps the exact message.
  const REASON_LABELS = {
    timeout: 'timed out',
    network: 'could not connect',
    html: 'got a web page, not the file',
    empty: 'empty answer',
    memory: 'ran out of memory',
    save: 'could not save',
    zip: 'could not build the zip',
    jszip: 'zip library missing',
    other: 'other'
  };

  function httpMeaning(status) {
    if (status === 401 || status === 403) return 'blocked';
    if (status === 404 || status === 410) return 'not found';
    if (status === 429) return 'too many requests';
    if (status === 500) return 'server error';
    if (status === 502 || status === 503 || status === 504) return 'server busy';
    if (status >= 520 && status <= 527) return 'shield error';
    return status >= 500 ? 'server error' : 'refused';
  }

  function reasonOf(err) {
    const text = errorMessage(err);
    const status = err && err.httpStatus;
    if (status) return { code: `http-${status}`, text };
    const code = err && err.reasonCode
      || (/timed out|timeout/i.test(text) ? 'timeout'
        : /network|failed to fetch|load failed|connection|ERR_/i.test(text) ? 'network'
          : /instead of (?:a file|data)/i.test(text) ? 'html'
            : /empty response/i.test(text) ? 'empty'
              : /allocation|out of memory|RangeError|too large/i.test(text) ? 'memory'
                : 'other');
    return { code, text };
  }

  function reasonLabel(code) {
    const m = String(code || '').match(/^http-(\d+)$/);
    if (m) return `${httpMeaning(Number(m[1]))} (${m[1]})`;
    return REASON_LABELS[code] || REASON_LABELS.other;
  }

  // A post's kind is the kind most of its failed files share, or its own.
  function failureCounts() {
    const f = failures();
    const counts = new Map();
    const add = code => counts.set(code, (counts.get(code) || 0) + 1);
    Object.values(f.posts).forEach(entry => add(entry.code));
    Object.values(f.creators).forEach(entry => add(entry.code));
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }

  function renderFailures() {
    if (!ui.fails) return;
    const f = failures();
    const posts = Object.values(f.posts);
    const creators = Object.values(f.creators);
    const who = new Set(posts.map(p => p.key).concat(creators.map(c => c.key)));
    const any = posts.length || creators.length;
    ui.fails.hidden = !any && !f.notes.length;
    if (ui.fails.hidden) return;
    const parts = [];
    if (posts.length) parts.push(`${posts.length} post${posts.length === 1 ? '' : 's'} failed`);
    if (creators.length) parts.push(`${creators.length} creator${creators.length === 1 ? '' : 's'} could not be read`);
    const partial = new Set(f.notes.filter(n => n.kind === 'partial').map(n => n.post)).size;
    if (partial) parts.push(`${partial} saved with files missing`);
    ui.failsTitle.textContent = parts.length
      ? `${parts.join(', ')}${who.size > 1 ? ` · ${who.size} creators` : ''}`
      : 'Nothing failed';
    ui.failsWhy.textContent = failureCounts().map(([code, n]) => `${n} ${reasonLabel(code)}`).join(' · ');
    ui.failsWhy.hidden = !any;
    ui.failsRetry.disabled = !any;
  }

  // One job per creator: the posts that failed, each with the file type it
  // was taken with; or, for a creator that could not be read, the filters it
  // was asked for.
  function retryFailures() {
    const f = failures();
    const jobs = new Map();
    const jobFor = entry => {
      if (!jobs.has(entry.key)) {
        jobs.set(entry.key, { key: entry.key, service: entry.service, id: entry.id, name: entry.name || `${entry.service} ${entry.id}`, retryPosts: new Map() });
      }
      return jobs.get(entry.key);
    };
    Object.values(f.posts).forEach(entry => { jobFor(entry).retryPosts.set(String(entry.postId), entry.type || 'both'); });
    Object.values(f.creators).forEach(entry => {
      const saved = entry.filters || {};
      const posts = parseNumberList(saved.postsText);
      const dates = parseDateList(saved.datesText);
      jobFor(entry).filters = {
        type: saved.type || 'both', posts: posts.ranges, dates: dates.ranges,
        postsText: saved.postsText || '', datesText: saved.datesText || '', ok: true
      };
    });
    if (!jobs.size) return;
    jobs.forEach(job => requestDownload(job));
    showSummary(`Retrying ${jobs.size === 1 ? 'one creator' : `${jobs.size} creators`}.`);
  }

  function clearFailures() {
    if (!window.confirm('Forget every failed download in the list? Nothing on disk is touched.')) return;
    changeFailures(f => { f.posts = {}; f.creators = {}; f.notes = []; });
  }

  function localTime(ms) {
    const d = new Date(ms);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function failureReport() {
    const f = failures();
    const posts = Object.values(f.posts).sort((a, b) => String(a.name).localeCompare(String(b.name)) || (a.number - b.number));
    const creators = Object.values(f.creators);
    const lines = [];
    lines.push(`OnlyHaven Stripper ${SCRIPT_VERSION} failure report, ${localTime(Date.now())}`);
    lines.push(`Browser: ${navigator.userAgent}`);
    lines.push(`Failed posts: ${posts.length}. Creators not read: ${creators.length}. Notes: ${f.notes.length}.`);
    lines.push('');
    lines.push('By reason:');
    failureCounts().forEach(([code, n]) => {
      const sample = posts.find(p => p.code === code) || creators.find(c => c.code === code);
      lines.push(`  ${String(n).padStart(4)}  ${reasonLabel(code)}  e.g. "${sample ? sample.reason : ''}"`);
    });
    if (creators.length) {
      lines.push('');
      lines.push('Creators that could not be read:');
      creators.forEach(c => {
        const fl = c.filters || {};
        lines.push(`  ${c.name} (${c.service} ${c.id}) · ${c.reason} · tried ${c.tries}x, last ${localTime(c.at)}`
          + ` · filters: type ${fl.type || 'both'}${fl.postsText ? `, posts ${fl.postsText}` : ''}${fl.datesText ? `, dates ${fl.datesText}` : ''}`);
      });
    }
    if (posts.length) {
      lines.push('');
      lines.push('Failed posts:');
      posts.forEach(p => {
        lines.push(`  ${p.name} (${p.service} ${p.id}) post ${p.number}, ${p.date}, id ${p.postId}, type ${p.type}`
          + ` · ${p.reason} · tried ${p.tries}x, last ${localTime(p.at)}`);
        lines.push(`    ${ORIGIN}/creators/${p.service}/${p.id}/post/${p.postId}`);
        (p.files || []).forEach(file => {
          lines.push(`    ${file.kind} ${file.bytes ? formatBytes(file.bytes) : '?'} · ${file.reason} · ${file.url}`);
        });
      });
    }
    if (f.notes.length) {
      lines.push('');
      lines.push('Notes (not failures; "saved without" means that post is saved, missing that file):');
      f.notes.forEach(n => lines.push(`  ${localTime(n.at)} · ${n.who} · ${n.what}`));
    }
    return lines.join('\n');
  }

  async function copyFailureReport() {
    const text = failureReport();
    let copied = false;
    try { await navigator.clipboard.writeText(text); copied = true; } catch {}
    if (!copied) {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.documentElement.appendChild(area);
      area.select();
      try { copied = document.execCommand('copy'); } catch {}
      area.remove();
    }
    const button = ui.failsCopy;
    button.textContent = copied ? 'Copied' : 'Copy failed';
    setTimeout(() => { button.textContent = 'Copy report'; }, 1600);
  }

  // --- her numbered posts ---------------------------------------------------
  //
  // Per creator: the ids of her posts with anything in them, in numbered order
  // (`ids[0]` is post 000001), and how the site's list looked when it was read
  // (its total and newest post), which is how a later visit tells whether it
  // is still right with one small request.
  //
  //   { ids: [], total, newestId, readAt }

  const listCache = new Map();
  const listLoads = new Map();
  // Creators whose numbers were checked since the address last changed.
  const checkedThisVisit = new Set();

  function storedList(key) {
    if (!listCache.has(key)) {
      const v = gmGet(LIST_KEY_PREFIX + key, null);
      if (v && Array.isArray(v.ids)) {
        v.numberById = new Map(v.ids.map((id, i) => [String(id), i + 1]));
        listCache.set(key, v);
      } else {
        listCache.set(key, null);
      }
    }
    return listCache.get(key);
  }

  function rememberList(key, posts, total, newestId) {
    const rec = { ids: posts.map(p => p.id), total: Number(total) || 0, newestId: String(newestId || ''), readAt: Date.now() };
    gmSet(LIST_KEY_PREFIX + key, rec);
    rec.numberById = new Map(rec.ids.map((id, i) => [String(id), i + 1]));
    listCache.set(key, rec);
    scheduleCardRefresh();
  }

  function postNumberFor(key, postId) {
    const rec = storedList(key);
    return rec ? rec.numberById.get(String(postId)) || 0 : 0;
  }

  // Asks the site for her newest post. If the total and the newest post are
  // what was kept, the kept numbers stand; otherwise she is read again.
  function ensureList(target) {
    if (listLoads.has(target.key)) return listLoads.get(target.key);
    const run = (async () => {
      const head = await httpJson(apiUrl(`${encodeURIComponent(target.service)}/user/${encodeURIComponent(target.id)}/posts?o=0&n=${PAGE_SIZE}&sort=newest`));
      const total = Number(head && head.total) || 0;
      const newest = Array.isArray(head && head.posts) && head.posts[0] ? String(head.posts[0].id) : '';
      const kept = storedList(target.key);
      if (kept && kept.total === total && kept.newestId === newest) return kept;
      const raw = await fetchAllPosts(target.service, target.id, true);
      rememberList(target.key, planPosts(raw), total, newest);
      return storedList(target.key);
    })();
    listLoads.set(target.key, run);
    run.catch(() => {}).finally(() => listLoads.delete(target.key));
    return run;
  }

  // --- the site's addresses -------------------------------------------------
  //
  // Creators live at /creators/<service>/<id>, posts at
  // /creators/<service>/<id>/post/<postId>.

  function targetFromUrl(raw, baseUrl) {
    const value = String(raw || '').trim().replace(/&amp;/g, '&');
    if (!value) return null;
    let url;
    try { url = new URL(value, baseUrl || ORIGIN); } catch { return null; }
    if (!/^(?:www\.)?cum\.st$/i.test(url.hostname)) return null;
    const m = url.pathname.match(/^\/creators\/([a-z0-9_-]+)\/([^/?#]+)(?:\/post\/([^/?#]+))?\/?$/i);
    if (!m) return null;
    const service = m[1].toLowerCase();
    const id = decodeURIComponent(m[2]);
    const target = { kind: m[3] ? 'post' : 'creator', service, id, key: creatorKey(service, id) };
    if (m[3]) target.postId = decodeURIComponent(m[3]);
    return target;
  }

  function targetsFromText(text) {
    const seen = new Set();
    const targets = [];
    // `#`-prefixed lines are uri-list comments, not URLs.
    String(text || '').split(/[\s"'<>]+/).forEach(token => {
      if (!token || token.charAt(0) === '#') return;
      const target = targetFromUrl(token, ORIGIN);
      if (!target) return;
      const k = `${target.key}:${target.postId || ''}`;
      if (seen.has(k)) return;
      seen.add(k);
      targets.push(target);
    });
    return targets;
  }

  function targetsFromTransfer(transfer) {
    if (!transfer) return [];
    const chunks = [];
    ['text/uri-list', 'text/plain', 'text/html', 'URL', 'Text'].forEach(type => {
      try {
        const value = transfer.getData(type);
        if (value) chunks.push(value);
      } catch {}
    });
    return targetsFromText(chunks.join('\n'));
  }

  function locationCreatorKey() {
    const t = targetFromUrl(location.href, ORIGIN);
    return t ? t.key : '';
  }

  // --- numbers on her cards ------------------------------------------------
  //
  // A post card is the link to the post itself. Each gets a small label in its
  // top-left corner, styled like the site's own duration pill in the other
  // corner. The site redraws its grid as it pages, so labels are put back
  // whenever cards appear.

  const CARD_SKIP_WITHIN = `#${PANEL_ID}, header, footer, nav, [data-sidebar], [data-slot="sidebar"]`;
  const LABEL_CLASS = 'oh-postNo';

  function linkTarget(anchor) {
    try { if (anchor.closest(CARD_SKIP_WITHIN)) return null; } catch {}
    return targetFromUrl(anchor.getAttribute('href'), location.href);
  }

  function refreshCardLabels() {
    if (!document.body) return;
    // Her page reads her numbers (or checks the kept ones) once per visit.
    // Cards of other creators are labelled only if their numbers are kept.
    const here = targetFromUrl(location.href, ORIGIN);
    if (here && here.kind === 'creator' && !checkedThisVisit.has(here.key)) {
      checkedThisVisit.add(here.key);
      ensureList(here).catch(() => {});
    }
    Array.from(document.querySelectorAll('a[href*="/post/"]')).forEach(anchor => {
      const target = linkTarget(anchor);
      let label = anchor.querySelector(`:scope > .${LABEL_CLASS}`);
      const number = target && target.kind === 'post' ? postNumberFor(target.key, target.postId) : 0;
      if (!number) { if (label) label.remove(); return; }
      if (!label) {
        label = document.createElement('span');
        label.className = LABEL_CLASS;
        anchor.appendChild(label);
      }
      const text = String(number);
      if (label.textContent !== text) label.textContent = text;
      label.title = `Post ${number}`;
    });
  }


  let cardRefreshTimer = 0;
  function scheduleCardRefresh() {
    clearTimeout(cardRefreshTimer);
    cardRefreshTimer = setTimeout(refreshCardLabels, 120);
  }

  function installPageObserver() {
    new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType === 1 && !(ui.panel && ui.panel.contains(node)) && !node.classList.contains(LABEL_CLASS)) {
            scheduleCardRefresh();
            return;
          }
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  // --- styles ---------------------------------------------------------------
  //
  // The site has moved between pages by swapping the document's head and body
  // in place, which throws away anything put in either. So the panel and its
  // stylesheets hang off the <html> element itself, and are put back if
  // anything ever removes them.

  function addStyleEl(id, css) {
    const style = document.createElement('style');
    style.id = id;
    style.textContent = css;
    document.documentElement.appendChild(style);
    styleEls.push(style);
    return style;
  }

  function keepAttached() {
    styleEls.forEach(el => { if (!el.isConnected) document.documentElement.appendChild(el); });
    if (ui.panel && !ui.panel.isConnected) document.documentElement.appendChild(ui.panel);
  }

  // The card label copies the site's own pill (the video length in the other
  // corner): black at 70%, 10px, rounded, number figures.
  function applyCardLabelStyle() {
    addStyleEl('onlyHavenStripperCardRules', `
      .${LABEL_CLASS}{position:absolute;top:6px;left:6px;z-index:2;pointer-events:none;
        padding:2px 6px;border-radius:4px;background:rgba(0,0,0,.7);color:#fff;
        font:500 10px/1.4 ui-sans-serif,system-ui,sans-serif;font-variant-numeric:tabular-nums;
        box-shadow:0 1px 2px rgba(0,0,0,.25)}
    `);
  }

  function injectStyle() {
    const P = `#${PANEL_ID}`;
    addStyleEl('onlyHavenStripperStyle', `
      ${P}{position:fixed;right:16px;top:16px;z-index:2147483646;width:360px;max-height:92vh;
        display:flex;flex-direction:column;border:1px solid ${acc(0.4)};border-radius:10px;box-sizing:border-box;
        background:#141210;color:#f2ece1;box-shadow:0 18px 60px rgba(0,0,0,.6);font:700 12px/1.35 Arial,sans-serif;
        overflow:hidden;text-align:left;letter-spacing:normal;text-transform:none}
      ${P} *{box-sizing:border-box;font-family:Arial,sans-serif}
      ${P} [hidden]{display:none!important}
      ${P}.oh-collapsed{height:auto;max-height:none}
      ${P}.oh-collapsed .oh-body{display:none}
      ${P}.oh-tookIt .oh-head{background:linear-gradient(90deg,#24384a,#1a1613)}
      ${P}.oh-tookIt .oh-title{color:#d9eefb}
      ${P} .oh-head{height:38px;flex:0 0 38px;display:flex;align-items:center;gap:6px;padding:0 10px;
        touch-action:none;user-select:none;
        border-bottom:1px solid rgba(255,255,255,.1);background:linear-gradient(90deg,#33261a,#1a1613);cursor:grab}
      ${P}.oh-dragging-panel .oh-head{cursor:grabbing}
      ${P} .oh-title{font-weight:900;font-size:12px;color:${ACCENT};flex:1 1 auto;min-width:0;
        overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      ${P} .oh-iconBtn{flex:0 0 auto;width:28px;height:28px;min-height:28px;padding:0;border-radius:7px;font-size:13px}
      ${P} .oh-body{flex:1 1 auto;display:flex;flex-direction:column;gap:12px;padding:10px;min-height:0;overflow:hidden}
      ${P} button{appearance:none;width:100%;min-height:32px;margin:0;padding:0 10px;border:1px solid rgba(255,255,255,.14);
        border-radius:8px;background:rgba(255,255,255,.08);color:#f2ece1;font:700 12px/1 Arial,sans-serif;cursor:pointer;
        text-transform:none;letter-spacing:normal;box-shadow:none}
      ${P} button:hover:not(:disabled){background:${acc(0.2)};border-color:${acc(0.55)}}
      ${P} button:disabled{opacity:.42;cursor:default}

      ${P} .oh-drop{flex:0 0 auto;display:flex;align-items:center;justify-content:center;min-height:52px;padding:8px 10px;
        border:1px dashed ${acc(0.45)};border-radius:8px;background:${acc(0.06)};
        color:#b3a58c;font-weight:700;text-align:center}
      ${P}.oh-dragging .oh-drop{border-color:${ACCENT};border-style:solid;background:${acc(0.22)};color:#fff}

      ${P} .oh-resultsWrap{flex:1 1 auto;display:flex;flex-direction:column;gap:8px;min-height:0;overflow:hidden}
      ${P} .oh-summary{flex:0 0 auto;min-height:18px;color:#bdb1a0;font-weight:700;line-height:1.4}
      ${P} .oh-results{flex:1 1 auto;display:flex;flex-direction:column;gap:8px;min-height:0;overflow:auto;padding-right:2px}
      ${P} .oh-results:empty{display:none}
      ${P} .oh-result{flex:0 0 auto;position:relative;overflow:hidden;
        display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:8px;align-items:center;
        padding:7px 8px;border-radius:8px;background:rgba(255,255,255,.05)}
      ${P} .oh-rowName{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
        color:#f2ece1;font-weight:900;font-size:12px}
      ${P} .oh-result button{width:auto;min-height:24px;padding:0 9px;border-radius:6px;font-size:10px}
      ${P} .oh-rowX{width:24px!important;min-width:24px;padding:0!important;font-size:13px!important;line-height:1;color:#c0b09a}
      ${P} .oh-rowX:hover:not(:disabled){background:rgba(224,138,138,.22);border-color:rgba(224,138,138,.5);color:#ffd9d9}
      ${P} .oh-rowTimer{position:absolute;left:0;right:0;bottom:0;height:2px;pointer-events:none}
      ${P} .oh-rowTimer i{display:block;height:2px;width:100%;background:${ACCENT};transform:scaleX(0);transform-origin:left center}

      ${P} .oh-progress{display:block;flex:0 0 10px;height:10px;min-height:10px;
        border-radius:999px;background:rgba(255,255,255,.13);overflow:hidden}
      ${P} .oh-fill{display:block;height:10px;min-height:10px;width:0;
        background:linear-gradient(90deg,${ACCENT_DEEP},${ACCENT});transition:width 120ms ease}
      ${P} .oh-live{flex:0 0 auto;display:flex;flex-direction:column;gap:5px}
      ${P} .oh-line{display:grid;grid-template-columns:56px minmax(0,1fr);gap:8px;align-items:baseline}
      ${P} .oh-line span{color:#857a68;font-weight:900;text-transform:uppercase;font-size:10px}
      ${P} .oh-line strong{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#eee5d5;font-size:12px;font-weight:900}
      ${P} .oh-stop{flex:0 0 auto;background:#4a3323!important;color:#ffeccf!important;border-color:${acc(0.6)}!important}
      ${P} .oh-log{flex:0 0 auto;max-height:72px;overflow:auto;color:#a99b87;font:700 11px/1.35 Arial,sans-serif;
        white-space:pre-wrap;word-break:break-word}
      ${P} .oh-log:empty{display:none}


      ${P} .oh-filters{flex:0 0 auto;display:flex;flex-direction:column;gap:6px}
      ${P} .oh-field{display:grid;grid-template-columns:56px minmax(0,1fr);gap:8px;align-items:center;margin:0}
      ${P} .oh-field span{color:#857a68;font-weight:900;text-transform:uppercase;font-size:10px}
      ${P} .oh-field input,${P} .oh-field select{width:100%;height:28px;margin:0;padding:0 8px;
        border:1px solid rgba(255,255,255,.14);border-radius:7px;background:rgba(255,255,255,.06);
        color:#f2ece1;font:700 12px/1 Arial,sans-serif;color-scheme:dark;outline:none;box-shadow:none}
      ${P} .oh-field input::placeholder{color:#6f6556;font-weight:700}
      ${P} .oh-field input:hover,${P} .oh-field select:hover{border-color:${acc(0.4)}}
      ${P} .oh-field input:focus,${P} .oh-field select:focus{border-color:${ACCENT};background:${acc(0.1)}}
      ${P} .oh-field select option{background:#141210;color:#f2ece1}
      ${P} .oh-field.oh-bad input{border-color:rgba(224,138,138,.7);background:rgba(224,138,138,.1)}
      ${P} .oh-fieldNote{margin-left:64px;color:#e8a3a3;font-weight:700;font-size:11px;line-height:1.35}
      ${P} .oh-fieldNote:empty{display:none}

      ${P} .oh-fails{flex:0 0 auto;display:flex;flex-direction:column;gap:7px;padding:9px;border-radius:8px;
        background:rgba(224,138,138,.08);border:1px solid rgba(224,138,138,.22)}
      ${P} .oh-failsTitle{color:#f0c4c4;font-weight:900;font-size:12px}
      ${P} .oh-failsWhy{color:#bdb1a0;font-weight:700;font-size:11px;line-height:1.4}
      ${P} .oh-failsBtns{display:grid;grid-template-columns:1fr 1fr auto;gap:6px}
      ${P} .oh-failsBtns button{min-height:26px;padding:0 9px;border-radius:6px;font-size:11px}
      ${P} .oh-failsRetry{background:${acc(0.22)}!important;border-color:${acc(0.55)}!important;color:#e6f3fb!important}

      @media (max-width:700px){
        ${P}{width:calc(100vw - 16px);right:8px;left:auto}
      }
    `);
  }

  // --- panel ----------------------------------------------------------------

  function init() {
    injectStyle();
    const panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.innerHTML = `
      <div class="oh-head">
        <span class="oh-title">OnlyHaven Stripper</span>
        <button class="oh-iconBtn" data-ui="collapse" type="button" title="Collapse">&#9652;</button>
      </div>
      <div class="oh-body">
        <div class="oh-drop" data-ui="drop" title="Drop a creator, or a post. A post resolves to whoever posted it.">Drop a creator or post link here</div>

        <div class="oh-filters">
          <label class="oh-field"><span>Type</span>
            <select data-ui="fType" title="Which files to take from each post">
              <option value="both">Images and videos</option>
              <option value="images">Images</option>
              <option value="videos">Videos</option>
            </select>
          </label>
          <label class="oh-field" data-ui="fPostsField"><span>Posts</span>
            <input data-ui="fPosts" type="text" spellcheck="false" autocomplete="off" placeholder="All, or like 1,2,3-5,74"
              title="Post numbers (the labels on her cards). Ranges and lists: 1,2,3-5,74. Open ends: 1100- or -20.">
          </label>
          <div class="oh-fieldNote" data-ui="fPostsNote"></div>
          <label class="oh-field" data-ui="fDatesField"><span>Dates</span>
            <input data-ui="fDates" type="text" spellcheck="false" autocomplete="off" placeholder="All, or like 2601-260704"
              title="Days as YYMMDD, months as YYMM, years as YY. Ranges and lists: 2601-260704, 261005-, 2512. A month starting a range means its first day, ending one its last day.">
          </label>
          <div class="oh-fieldNote" data-ui="fDatesNote"></div>
        </div>

        <div class="oh-resultsWrap">
          <div class="oh-summary" data-ui="summary" hidden></div>
          <div class="oh-results" data-ui="results"></div>
        </div>

        <div class="oh-progress" data-ui="progress" hidden><div class="oh-fill" data-ui="fill"></div></div>
        <div class="oh-live" data-ui="live" aria-live="polite" hidden>
          <div class="oh-line"><span>Creator</span><strong data-ui="creator">None</strong></div>
          <div class="oh-line"><span>Posts</span><strong data-ui="posts">0/0</strong></div>
          <div class="oh-line"><span>Current</span><strong data-ui="current">None</strong></div>
          <div class="oh-line"><span>Files</span><strong data-ui="files">0/0</strong></div>
        </div>
        <button class="oh-stop" data-ui="stop" type="button" hidden>Stop</button>
        <div class="oh-log" data-ui="log" aria-live="polite"></div>

        <div class="oh-fails" data-ui="fails" hidden>
          <div class="oh-failsTitle" data-ui="failsTitle"></div>
          <div class="oh-failsWhy" data-ui="failsWhy"></div>
          <div class="oh-failsBtns">
            <button class="oh-failsRetry" data-ui="failsRetry" type="button" title="Try every failed post again, and every creator that could not be read">Retry failed</button>
            <button data-ui="failsCopy" type="button" title="Copy a report of what failed and why, to paste into a message">Copy report</button>
            <button data-ui="failsClear" type="button" title="Forget the list">Clear</button>
          </div>
        </div>

      </div>
    `;
    document.documentElement.appendChild(panel);
    ui.panel = panel;
    panel.querySelectorAll('[data-ui]').forEach(node => { ui[node.dataset.ui] = node; });

    ui.stop.addEventListener('click', requestStop);
    ui.results.addEventListener('click', handleRowAction);
    installFilterFields();
    ui.failsRetry.addEventListener('click', retryFailures);
    ui.failsCopy.addEventListener('click', copyFailureReport);
    ui.failsClear.addEventListener('click', clearFailures);
    // Another tab may have added to the list meanwhile.
    window.addEventListener('focus', () => { failuresCache = null; renderFailures(); });
    renderFailures();
    ui.collapse.addEventListener('click', () => {
      panel.classList.toggle('oh-collapsed');
      ui.collapse.innerHTML = panel.classList.contains('oh-collapsed') ? '&#9662;' : '&#9652;';
    });
    makePanelDraggable(panel, panel.querySelector('.oh-head'));
    installDropTarget(panel);

    installRouteWatch();
    window.addEventListener('beforeunload', event => {
      if (!state.busy) return;
      event.preventDefault();
      event.returnValue = '';
      return '';
    });
    syncContext();
    refreshCardLabels();
  }

  // The site rewrites itself in place rather than loading a new page, so this
  // watches the address and the documentElement's children instead.
  function installRouteWatch() {
    let last = location.href;
    const onRoute = () => {
      keepAttached();
      if (location.href === last) return;
      last = location.href;
      checkedThisVisit.clear();
      if (!state.busy) syncContext();
      scheduleCardRefresh();
    };
    setInterval(onRoute, 700);
  }

  function syncContext() {
    if (ui.drop) {
      ui.drop.textContent = targetFromUrl(location.href, ORIGIN)
        ? 'Drop another creator or post link here'
        : 'Drop a creator or post link here';
    }
    if (state.busy) return;
    setDisplay(ui.creator, 'None');
    setDisplay(ui.posts, '0/0');
    setDisplay(ui.current, 'None');
    setDisplay(ui.files, '0/0');
  }

  // --- moving the panel -----------------------------------------------------
  //
  // Dragged by its title bar, never off the screen, and where you put it is
  // remembered for the tab.

  const PANEL_MIN_VISIBLE_PX = 60;

  function clampPanelPosition(panel, x, y) {
    const width = panel.offsetWidth || 300;
    const maxX = Math.max(0, window.innerWidth - PANEL_MIN_VISIBLE_PX);
    const maxY = Math.max(0, window.innerHeight - 30);
    return {
      x: Math.min(Math.max(x, PANEL_MIN_VISIBLE_PX - width), maxX),
      y: Math.min(Math.max(y, 0), maxY)
    };
  }

  function placePanelAt(panel, x, y) {
    const at = clampPanelPosition(panel, x, y);
    panel.style.left = `${at.x}px`;
    panel.style.top = `${at.y}px`;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    panel.classList.add('oh-dragged');
    return at;
  }

  function savePanelPosition(at) {
    try { sessionStorage.setItem(PANEL_POS_KEY, JSON.stringify({ x: Math.round(at.x), y: Math.round(at.y) })); } catch {}
  }

  function restorePanelPosition(panel) {
    try {
      const at = JSON.parse(sessionStorage.getItem(PANEL_POS_KEY) || 'null');
      if (at && Number.isFinite(Number(at.x)) && Number.isFinite(Number(at.y))) placePanelAt(panel, Number(at.x), Number(at.y));
    } catch {}
  }

  function makePanelDraggable(panel, handle) {
    restorePanelPosition(panel);
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let originX = 0;
    let originY = 0;
    let last = null;

    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      try { if (event.target.closest('button, input, a')) return; } catch {}
      const rect = panel.getBoundingClientRect();
      originX = rect.left;
      originY = rect.top;
      startX = event.clientX;
      startY = event.clientY;
      dragging = true;
      last = placePanelAt(panel, originX, originY);
      panel.classList.add('oh-dragging-panel');
      try { handle.setPointerCapture(event.pointerId); } catch {}
      event.preventDefault();
    });
    handle.addEventListener('pointermove', event => {
      if (!dragging) return;
      last = placePanelAt(panel, originX + (event.clientX - startX), originY + (event.clientY - startY));
    });
    const end = event => {
      if (!dragging) return;
      dragging = false;
      panel.classList.remove('oh-dragging-panel');
      try { handle.releasePointerCapture(event.pointerId); } catch {}
      if (last) savePanelPosition(last);
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    window.addEventListener('resize', () => {
      if (!panel.classList.contains('oh-dragged')) return;
      const rect = panel.getBoundingClientRect();
      last = placePanelAt(panel, rect.left, rect.top);
      savePanelPosition(last);
    });
  }

  function installDropTarget(panel) {
    let depth = 0;
    const setDragging = on => panel.classList.toggle('oh-dragging', on);
    panel.addEventListener('dragenter', event => {
      event.preventDefault();
      depth++;
      setDragging(true);
    });
    panel.addEventListener('dragover', event => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    });
    panel.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    });
    panel.addEventListener('drop', event => {
      event.preventDefault();
      event.stopPropagation();
      depth = 0;
      setDragging(false);
      const targets = targetsFromTransfer(event.dataTransfer);
      if (!targets.length) { showSummary('Nothing creator- or post-shaped in that drop.'); return; }
      addDroppedTargets(targets).catch(err => showSummary(`Could not read that link: ${errorMessage(err)}`));
    });
  }

  // --- the list, which is the queue -----------------------------------------
  //
  // It only ever grows: a drop adds to the bottom and nothing but the × takes a
  // row away. Panel open, a new row counts down and then adds itself; panel
  // collapsed, it goes straight in and the title bar says what it took.

  async function addDroppedTargets(targets) {
    const listed = listedRowKeys();
    const keys = [];
    targets.forEach(t => { if (!keys.some(k => k.key === t.key)) keys.push(t); });
    const fresh = keys.filter(t => !listed.has(t.key));
    if (!fresh.length) { showSummary('Already on the list.'); return; }
    showSummary(`Reading ${fresh.length === 1 ? 'one creator' : `${fresh.length} creators`}…`);

    const rows = [];
    let unknown = 0;
    for (const t of fresh) {
      let name = '';
      try {
        name = profileName(await fetchProfile(t.service, t.id)) || `${t.service} ${t.id}`;
      } catch (err) {
        if (err && err.httpStatus === 404) { unknown++; continue; }
        name = `${t.service} ${t.id}`;
      }
      rows.push(rowNode({ key: t.key, service: t.service, id: t.id, name }));
    }
    if (!rows.length) {
      showSummary(unknown ? 'The site does not know that creator.' : 'Nothing to add.');
      return;
    }
    const fragment = document.createDocumentFragment();
    rows.forEach(row => fragment.appendChild(row));
    ui.results.appendChild(fragment);
    requestAnimationFrame(() => { try { ui.results.scrollTop = ui.results.scrollHeight; } catch {} });

    if (panelIsCollapsed()) {
      rows.forEach(row => requestDownload(jobFromRow(row)));
      flashCollapsedCue(rows.map(row => row.dataset.name));
    } else {
      rows.forEach(beginRowCountdown);
    }
    const skipped = keys.length - fresh.length;
    showSummary(`Added ${rows.length}${skipped ? `, ${skipped} already listed` : ''}${unknown ? `, ${unknown} not on the site` : ''}.`);
  }

  function showSummary(text) {
    if (!ui.summary) return;
    ui.summary.textContent = String(text || '');
    ui.summary.title = ui.summary.textContent;
    ui.summary.hidden = !ui.summary.textContent;
  }

  function listedRowKeys() {
    return new Set(Array.from(ui.results.querySelectorAll('[data-key]')).map(row => row.dataset.key));
  }

  function jobFromRow(row) {
    return { key: row.dataset.key, service: row.dataset.service, id: row.dataset.id, name: row.dataset.name };
  }

  function panelIsCollapsed() {
    return !!(ui.panel && ui.panel.classList.contains('oh-collapsed'));
  }

  // One line per creator: name, the button that takes her, and the ×. The timer bar across the foot only moves while counting down.
  function rowNode(item) {
    const row = document.createElement('div');
    row.className = 'oh-result';
    row.dataset.key = item.key;
    row.dataset.service = item.service;
    row.dataset.id = item.id;
    row.dataset.name = item.name;

    const name = document.createElement('div');
    name.className = 'oh-rowName';
    name.textContent = item.name;
    name.title = `${item.name} (${item.service})`;

    const go = document.createElement('button');
    go.type = 'button';
    go.dataset.action = 'download';

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.dataset.action = 'remove';
    remove.className = 'oh-rowX';
    remove.textContent = '×';
    remove.title = 'Take this off the list';

    const timer = document.createElement('div');
    timer.className = 'oh-rowTimer';
    timer.appendChild(document.createElement('i'));

    row.append(name, go, remove, timer);
    applyRowState(row);
    return row;
  }

  function applyRowState(row) {
    const go = row.querySelector('button[data-action="download"]');
    if (go) {
      const next = downloadButtonState(row.dataset.key);
      go.textContent = next.label;
      go.disabled = next.disabled;
    }
  }

  function refreshResultRows() {
    if (!ui.results) return;
    Array.from(ui.results.querySelectorAll('[data-key]')).forEach(applyRowState);
  }

  function downloadButtonState(key) {
    if (state.currentJobKey === key) return { label: 'Downloading', disabled: true };
    if (state.queue.some(job => job.key === key)) return { label: 'In queue', disabled: true };
    if (state.busy) return { label: 'Add to queue', disabled: false };
    return { label: 'Download', disabled: false };
  }

  function handleRowAction(event) {
    const button = event.target && event.target.closest && event.target.closest('button[data-action]');
    if (!button) return;
    const row = button.closest('.oh-result');
    if (!row) return;
    event.preventDefault();
    event.stopPropagation();
    if (button.dataset.action === 'remove') { removeRow(row); return; }
    cancelRowCountdown(row);
    requestDownload(jobFromRow(row));
  }

  function beginRowCountdown(row) {
    if (!row || row.__ohTimer) return;
    const bar = row.querySelector('.oh-rowTimer i');
    if (bar) {
      bar.style.transition = 'none';
      bar.style.transform = 'scaleX(1)';
      requestAnimationFrame(() => {
        bar.style.transition = `transform ${AUTO_START_MS}ms linear`;
        bar.style.transform = 'scaleX(0)';
      });
    }
    row.__ohTimer = setTimeout(() => {
      cancelRowCountdown(row);
      if (row.isConnected) requestDownload(jobFromRow(row));
    }, AUTO_START_MS);
  }

  function cancelRowCountdown(row) {
    if (!row) return;
    if (row.__ohTimer) { clearTimeout(row.__ohTimer); row.__ohTimer = null; }
    const bar = row.querySelector('.oh-rowTimer i');
    if (bar) { bar.style.transition = 'none'; bar.style.transform = 'scaleX(0)'; }
  }

  // The × takes her out of the waiting queue too. A run already going is left
  // alone: stopping that is what Stop is for.
  function removeRow(row) {
    cancelRowCountdown(row);
    const key = row.dataset.key;
    const before = state.queue.length;
    state.queue = state.queue.filter(job => job.key !== key);
    row.remove();
    if (state.queue.length !== before) {
      logLine(`Took ${row.dataset.name} out of the queue.`);
      refreshResultRows();
    }
    if (!ui.results.children.length) showSummary('');
  }

  function flashCollapsedCue(names) {
    const title = ui.panel && ui.panel.querySelector('.oh-title');
    if (!title || !names.length) return;
    clearTimeout(COLLAPSED_CUE_TIMER);
    title.textContent = names.length === 1 ? `↓ ${names[0]}` : `↓ ${names.length} creators`;
    ui.panel.classList.add('oh-tookIt');
    COLLAPSED_CUE_TIMER = setTimeout(() => {
      title.textContent = 'OnlyHaven Stripper';
      ui.panel.classList.remove('oh-tookIt');
    }, COLLAPSED_CUE_MS);
  }

  // The filters are taken as they stand at this moment, so a queued creator
  // runs with what was set when she was added, whatever is typed later.
  function requestDownload(job) {
    if (!job || !job.key) return;
    if (state.currentJobKey === job.key || state.queue.some(entry => entry.key === job.key)) return;
    // A retry brings its own: the failed posts, or the filters a creator that
    // could not be read was asked for.
    if (!job.filters && !job.retryPosts) {
      const filters = readFilters();
      if (!filters.ok) {
        showSummary(`Fix the filters first, then press Download for ${job.name}.`);
        return;
      }
      job.filters = filters;
    }
    if (state.busy) {
      state.queue.push(job);
      const said = jobSay(job);
      logLine(`Queued ${job.name}${said ? ` (${said})` : ''}.`);
      refreshResultRows();
      return;
    }
    downloadCreator(job);
  }

  function pumpQueue() {
    if (state.busy || state.cancel) { refreshResultRows(); return; }
    const job = state.queue.shift();
    refreshResultRows();
    if (job) Promise.resolve().then(() => downloadCreator(job));
  }

  // --- the filters ----------------------------------------------------------
  //
  // Type, Posts and Dates, under the drop area. Kept for the tab, so a reload
  // keeps them and a new tab starts clean. They are read when a run starts.

  function installFilterFields() {
    let saved = {};
    try { saved = JSON.parse(sessionStorage.getItem(FILTERS_KEY) || '{}') || {}; } catch {}
    if (['both', 'images', 'videos'].includes(saved.type)) ui.fType.value = saved.type;
    ui.fPosts.value = String(saved.posts || '');
    ui.fDates.value = String(saved.dates || '');
    const onChange = () => {
      try {
        sessionStorage.setItem(FILTERS_KEY, JSON.stringify({ type: ui.fType.value, posts: ui.fPosts.value, dates: ui.fDates.value }));
      } catch {}
      readFilters();
    };
    [ui.fType, ui.fPosts, ui.fDates].forEach(el => {
      el.addEventListener('input', onChange);
      el.addEventListener('change', onChange);
      // The site has keyboard shortcuts of its own; typing here is not for it.
      el.addEventListener('keydown', event => event.stopPropagation());
    });
    readFilters();
  }

  // What the three fields say now, with each field's problem shown under it.
  function readFilters() {
    const posts = parseNumberList(ui.fPosts.value);
    const dates = parseDateList(ui.fDates.value);
    showFieldProblem(ui.fPostsField, ui.fPostsNote, posts.error);
    showFieldProblem(ui.fDatesField, ui.fDatesNote, dates.error);
    return {
      type: ui.fType.value || 'both',
      posts: posts.ranges,
      dates: dates.ranges,
      postsText: ui.fPosts.value.trim(),
      datesText: ui.fDates.value.trim(),
      ok: !posts.error && !dates.error
    };
  }

  function showFieldProblem(field, note, problem) {
    field.classList.toggle('oh-bad', !!problem);
    note.textContent = problem || '';
  }

  function filtersSay(filters) {
    const parts = [];
    if (filters.type !== 'both') parts.push(filters.type);
    if (filters.posts) parts.push(`posts ${filters.postsText}`);
    if (filters.dates) parts.push(`dates ${filters.datesText}`);
    return parts.join(', ');
  }

  // Lists like "1,2,3-5,74". Spaces are allowed anywhere; an open end ("1100-",
  // "-20") runs to the last or the first. Empty means no limit (null).
  function listTokens(text) {
    return String(text || '')
      .replace(/[–—]/g, '-')
      .replace(/\s*-\s*/g, '-')
      .split(/[,;\s]+/)
      .filter(Boolean);
  }

  function parseNumberList(text) {
    const tokens = listTokens(text);
    if (!tokens.length) return { ranges: null };
    const ranges = [];
    for (const token of tokens) {
      const m = token.match(/^(\d*)(-?)(\d*)$/);
      if (!m || (!m[1] && !m[3]) || (!m[2] && !m[1])) return { ranges: null, error: `Can't read "${token}". Use numbers and ranges, like 1,2,3-5,74.` };
      const lo = m[1] ? Number(m[1]) : 1;
      const hi = m[2] ? (m[3] ? Number(m[3]) : Infinity) : lo;
      if (lo > hi) return { ranges: null, error: `"${token}" runs backwards. Put the smaller number first.` };
      ranges.push([lo, hi]);
    }
    return { ranges };
  }

  // Dates are compared as YYMMDD numbers, the same day the zip is named with.
  // A part is a day (YYMMDD), a month (YYMM) or a year (YY): at the start of a
  // range it means its first day, at the end its last, and alone all of it.
  function dateBound(part, end) {
    if (!/^(\d{2}|\d{4}|\d{6})$/.test(part)) return { error: 'length' };
    const yy = Number(part.slice(0, 2));
    if (part.length === 2) return { value: yy * 10000 + (end ? 1231 : 101) };
    const mm = Number(part.slice(2, 4));
    if (mm < 1 || mm > 12) return { error: 'month' };
    if (part.length === 4) {
      const last = new Date(Date.UTC(2000 + yy, mm, 0)).getUTCDate();
      return { value: yy * 10000 + mm * 100 + (end ? last : 1) };
    }
    const dd = Number(part.slice(4, 6));
    const last = new Date(Date.UTC(2000 + yy, mm, 0)).getUTCDate();
    if (dd < 1 || dd > last) return { error: 'day' };
    return { value: yy * 10000 + mm * 100 + dd };
  }

  function parseDateList(text) {
    const tokens = listTokens(text);
    if (!tokens.length) return { ranges: null };
    const ranges = [];
    for (const token of tokens) {
      const m = token.match(/^(\d*)(-?)(\d*)$/);
      if (!m || (!m[1] && !m[3]) || (!m[2] && !m[1])) return { ranges: null, error: `Can't read "${token}". Use YYMMDD or YYMM, like 2601-260704.` };
      const from = m[1] ? dateBound(m[1], false) : { value: 0 };
      const to = m[2] ? (m[3] ? dateBound(m[3], true) : { value: 999999 }) : dateBound(m[1], true);
      const bad = from.error || to.error;
      if (bad === 'length') return { ranges: null, error: `"${token}": a date is YYMMDD (261005), a month YYMM (2610) or a year YY (26).` };
      if (bad === 'month') return { ranges: null, error: `"${token}" has a month that doesn't exist.` };
      if (bad === 'day') return { ranges: null, error: `"${token}" has a day that doesn't exist.` };
      if (from.value > to.value) return { ranges: null, error: `"${token}" runs backwards. Put the earlier date first.` };
      ranges.push([from.value, to.value]);
    }
    return { ranges };
  }

  function inRanges(ranges, value) {
    return !ranges || ranges.some(([lo, hi]) => value >= lo && value <= hi);
  }

  function fileWanted(type, file) {
    if (type === 'images') return file.kind === 'image';
    if (type === 'videos') return file.kind === 'video';
    return true;
  }

  function jobSay(job) {
    const parts = [];
    if (job.retryPosts && job.retryPosts.size) parts.push(`retrying ${job.retryPosts.size} failed post${job.retryPosts.size === 1 ? '' : 's'}`);
    const said = job.filters ? filtersSay(job.filters) : '';
    if (said) parts.push(said);
    return parts.join(', ');
  }

  // What a job takes: what its filters match, and the posts it retries (by
  // post id, each with the file type it failed under).
  function selectPosts(all, job) {
    const chosen = new Map();
    if (job.filters) applyFilters(all, job.filters).forEach(post => chosen.set(String(post.id), post));
    if (job.retryPosts) {
      all.forEach(post => {
        const type = job.retryPosts.get(String(post.id));
        if (!type || chosen.has(String(post.id))) return;
        const files = post.files.filter(file => fileWanted(type, file));
        if (files.length) chosen.set(String(post.id), Object.assign({}, post, { files, retryType: type }));
      });
    }
    return all.map(post => chosen.get(String(post.id))).filter(Boolean);
  }

  // The posts a run takes, each with only the files the Type filter lets
  // through. A post left with no files is not taken.
  function applyFilters(posts, filters) {
    return posts
      .filter(post => inRanges(filters.posts, post.number) && inRanges(filters.dates, Number(post.dateSec)))
      .map(post => Object.assign({}, post, { files: post.files.filter(file => fileWanted(filters.type, file)) }))
      .filter(post => post.files.length);
  }

  // --- reading a creator ------------------------------------------------------

  function apiUrl(path) {
    return `${ORIGIN}/api/v1/${path}`;
  }

  function fetchProfile(service, id) {
    return httpJson(apiUrl(`${encodeURIComponent(service)}/user/${encodeURIComponent(id)}/profile`));
  }

  function profileName(profile) {
    return String(profile && (profile.displayName || profile.name) || '').trim();
  }

  // Oldest first, so the pages arrive in the order the posts will be numbered.
  // Quiet when it is only reading her numbers for the card labels, so a run
  // going at the same time keeps its own progress line.
  async function fetchAllPosts(service, id, quiet) {
    const out = [];
    const seen = new Set();
    let total = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      if (state.cancel) throw cancelledError();
      const offset = page * PAGE_SIZE;
      const data = await httpJson(apiUrl(`${encodeURIComponent(service)}/user/${encodeURIComponent(id)}/posts?o=${offset}&n=${PAGE_SIZE}&sort=oldest`));
      const posts = Array.isArray(data && data.posts) ? data.posts : [];
      if (Number.isFinite(Number(data && data.total))) total = Number(data.total);
      let added = 0;
      posts.forEach(post => {
        const pid = String(post && post.id || '');
        if (!pid || seen.has(pid)) return;
        seen.add(pid);
        out.push(post);
        added++;
      });
      const pages = total != null ? Math.max(1, Math.ceil(total / PAGE_SIZE)) : '?';
      if (!quiet) setDisplay(ui.posts, `Reading page ${page + 1}/${pages}`);
      if (posts.length < PAGE_SIZE || !added || (total != null && out.length >= total)) break;
      await delay(PAGE_DELAY_MS);
    }
    out.total = total != null ? total : out.length;
    return out;
  }

  function extOf(name) {
    const leaf = String(name || '').split(/[?#]/)[0].split('/').pop() || '';
    const dot = leaf.lastIndexOf('.');
    if (dot <= 0 || dot === leaf.length - 1) return '';
    return leaf.slice(dot + 1).toLowerCase();
  }

  function canonicalExt(ext) {
    const e = String(ext || '').toLowerCase();
    if (e === 'jpeg' || e === 'jpe') return 'jpg';
    if (e === 'tif') return 'tiff';
    return e;
  }

  // The original encode when there is one; otherwise the largest. Videos can
  // also carry 720p and 240p copies, which are never what you want to keep.
  function pickVariant(variants) {
    const list = (Array.isArray(variants) ? variants : []).filter(v => v && v.name);
    if (!list.length) return null;
    return list.find(v => /^original\./i.test(v.name))
      || list.slice().sort((a, b) => (Number(b.bytes) || 0) - (Number(a.bytes) || 0))[0];
  }

  function filesForPost(raw) {
    const out = [];
    const seen = new Set();
    const attachments = (Array.isArray(raw && raw.attachments) ? raw.attachments : [])
      .slice()
      .sort((a, b) => (Number(a && a.position) || 0) - (Number(b && b.position) || 0));
    attachments.forEach(att => {
      if (!att || att.locked || !att.storageKey) return;
      if (seen.has(att.storageKey)) return;
      const variant = pickVariant(att.variants);
      if (!variant) return;
      seen.add(att.storageKey);
      const ext = canonicalExt(extOf(variant.name) || extOf(att.originalFilename)) || 'bin';
      // A "gif" here is an mp4, so the file decides, not the label.
      const kind = VIDEO_EXTS.has(ext) ? 'video' : IMAGE_EXTS.has(ext) ? 'image' : 'other';
      out.push({
        kind,
        ext,
        bytes: Number(variant.bytes) || Number(att.bytes) || 0,
        originalName: String(att.originalFilename || variant.name),
        // The chosen copy first, then the others, biggest first: the site
        // has lost some originals (the same 503 every time, blank in its own
        // viewer) whose 720p copy is still there.
        urls: [variant].concat((att.variants || [])
          .filter(v => v && v.name && v.name !== variant.name)
          .sort((a, b) => (Number(b.bytes) || 0) - (Number(a.bytes) || 0)))
          .flatMap(v => FILE_HOSTS.map(host => `${host}/media/${encodeURIComponent(att.storageKey)}/${encodeURIComponent(v.name)}`))
      });
    });
    return out;
  }

  // Her posts with anything in them, numbered oldest first. A post with nothing
  // downloadable takes no number, so the numbers count posts you can have.
  // Each file keeps its place in the post, which names it inside the zip.
  function planPosts(rawPosts) {
    const posts = rawPosts
      .map(raw => ({
        id: String(raw.id),
        published: Number(raw.published) || Number(raw.added) || 0,
        title: String(raw.title || '').trim(),
        captionHtml: String(raw.captionHtml || raw.caption || ''),
        captionText: String(raw.captionText || ''),
        files: filesForPost(raw)
      }))
      .filter(post => post.files.length)
      .sort((a, b) => (a.published - b.published) || a.id.localeCompare(b.id, undefined, { numeric: true }));
    posts.forEach((post, i) => {
      post.number = i + 1;
      post.dateSec = dateKey(post.published);
      post.files.forEach((file, j) => { file.place = j + 1; });
    });
    return posts;
  }

  function nameCreatorPosts(creator, posts) {
    posts.forEach(post => {
      post.caption = post.captionText.trim() || htmlToText(post.captionHtml);
      post.base = postBaseName(post, creator);
    });
  }

  // --- naming ---------------------------------------------------------------
  //
  // OnlyHaven/<Creator>/<YYMMDD>-<Creator>-<000001> - <title>.zip, the post
  // Strippers' shape. The creator folder is her display name, as the Playboy
  // Stripper files a model under hers.

  function creatorFolderName(creator) {
    return sanitizeNamePart(creator.name) || sanitizeNamePart(creator.handle) || `${creator.service}_${creator.id}`;
  }

  function creatorNameSection(creator) {
    return creatorFolderName(creator).slice(0, NAME_CHARS).trim();
  }

  function postTitleSection(post) {
    const firstLine = String(post.caption || '').split('\n').map(line => line.trim()).find(Boolean) || '';
    const title = clipAtWord(sanitizeNamePart(post.title || firstLine), NAME_CHARS);
    return title || `post_${post.id}`;
  }

  // Cut at the last whole word that fits, so a title does not end in half a
  // word — unless that would throw away more than half of it.
  function clipAtWord(text, max) {
    const s = String(text || '').trim();
    if (s.length <= max) return s;
    const cut = s.slice(0, max + 1);
    const space = cut.lastIndexOf(' ');
    return (space >= max / 2 ? cut.slice(0, space) : s.slice(0, max)).replace(/[\s,.;:!-]+$/, '').trim();
  }

  function postBaseName(post, creator) {
    return `${post.dateSec}-${creatorNameSection(creator)}-${String(post.number).padStart(6, '0')} - ${postTitleSection(post)}`;
  }

  // The site's times are Unix seconds. UTC, so a late post is named for the day
  // the site says it went up wherever you are.
  function dateKey(unixSeconds) {
    const n = Number(unixSeconds);
    if (!Number.isFinite(n) || n <= 0) return '000000';
    const d = new Date(n * 1000);
    return String(d.getUTCFullYear() % 100).padStart(2, '0')
      + String(d.getUTCMonth() + 1).padStart(2, '0')
      + String(d.getUTCDate()).padStart(2, '0');
  }

  // Emoji go (they are most of a caption's first line here), and so does every
  // mark a file system refuses. " - " is squeezed to "-" so the one real " - "
  // in a name is the one before the title.
  function sanitizeNamePart(s) {
    let out = String(s || '').normalize('NFC');
    out = out.replace(/�/g, '').replace(/[\uD800-\uDFFF]/g, '').replace(/[☀-➿️‍]/g, '');
    out = out.replace(/\s+/g, ' ').replace(/ - /g, '-');
    out = out.replace(/[\\/:*?"<>|~]+/g, '').replace(/[\x00-\x1F\x7F]/g, '');
    return out.replace(/ +/g, ' ').trim().replace(/^[.\s]+|[.\s]+$/g, '');
  }

  // Strict keeps only plain letters, digits and simple punctuation — the
  // fallback when a browser refuses a name.
  function sanitizeSavePath(rawPath, strict) {
    const parts = String(rawPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
    if (!parts.length) return 'download.zip';
    return parts.map((seg, idx) => {
      let s = String(seg).normalize('NFC').replace(/[\uD800-\uDFFF�]/g, '').replace(/[\x00-\x1F\x7F]/g, '');
      s = strict ? s.replace(/[^A-Za-z0-9._ -]+/g, '') : s.replace(/[\\/:*?"<>|~]+/g, '');
      s = s.replace(/^[\s.]+|[\s.]+$/g, '').replace(/ +/g, ' ');
      return s || (idx === parts.length - 1 ? 'download.zip' : 'folder');
    }).join('/');
  }

  function htmlToText(html) {
    const source = String(html || '');
    if (!source.trim()) return '';
    let doc;
    try { doc = new DOMParser().parseFromString(`<div id="root">${source}</div>`, 'text/html'); } catch { return source; }
    const root = doc.getElementById('root');
    if (!root) return '';
    root.querySelectorAll('script, style').forEach(el => el.remove());
    root.querySelectorAll('br').forEach(el => el.replaceWith('\n'));
    root.querySelectorAll('a[href]').forEach(el => {
      const href = el.getAttribute('href') || '';
      const text = (el.textContent || '').trim();
      if (!/^https?:/i.test(href)) return;
      el.replaceWith(text && text !== href ? `[${text}](${href})` : href);
    });
    root.querySelectorAll('p, div, li, h1, h2, h3, h4, h5, h6, blockquote, pre, tr').forEach(el => el.append('\n\n'));
    return (root.textContent || '')
      .replace(/ /g, ' ')
      .split('\n')
      .map(line => line.replace(/[ \t]+$/g, ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // --- the run --------------------------------------------------------------

  async function downloadCreator(job) {
    if (state.busy) { requestDownload(job); return; }
    state.cancel = false;
    state.transport = '';
    state.currentJobKey = job.key;
    setBusy(true);
    resetLog();
    const label = job.name || `${job.service} ${job.id}`;
    setDisplay(ui.creator, label);
    setDisplay(ui.posts, 'Reading');
    setDisplay(ui.current, 'None');
    setDisplay(ui.files, '0/0');

    try {
      logLine(`Reading ${label}.`);
      const profile = await fetchProfile(job.service, job.id);
      const creator = {
        key: job.key,
        service: job.service,
        id: String(profile.id || job.id),
        handle: String(profile.name || ''),
        name: profileName(profile) || label
      };
      setDisplay(ui.creator, creator.name, `${creator.name} (@${creator.handle}, ${creator.service})`);

      const raw = await fetchAllPosts(creator.service, creator.id);
      const all = planPosts(raw);
      const newest = raw.length ? String(raw[raw.length - 1].id) : '';
      rememberList(creator.key, all, raw.total, newest);
      clearCreatorFailure(creator.key);
      const posts = selectPosts(all, job);
      nameCreatorPosts(creator, posts);
      const said = jobSay(job);
      logLine(`${creator.name}: ${all.length} post${all.length === 1 ? '' : 's'} with something in ${all.length === 1 ? 'it' : 'them'}`
        + `${said ? `, ${posts.length} taken (${said})` : ''}.`);
      if (job.retryPosts) {
        // A failed post that is no longer on the site has nothing left to retry.
        const present = new Set(all.map(post => String(post.id)));
        job.retryPosts.forEach((type, postId) => {
          if (present.has(postId)) return;
          clearPostFailure(creator.key, postId);
          noteForReport(creator.name, `post ${postId} is no longer on the site; dropped from the failures`);
        });
      }
      if (!posts.length) { logLine('Nothing to download.'); return; }
      const postType = post => post.retryType || (job.filters && job.filters.type) || 'both';

      let saved = 0;
      let failed = 0;
      const progress = () => setDisplay(ui.posts, `${saved}/${posts.length} done${failed ? `, ${failed} failed` : ''}`);
      progress();

      for (let i = 0; i < posts.length; i++) {
        if (state.cancel) throw cancelledError();
        const post = posts[i];
        setDisplay(ui.current, post.base, `${post.base} (${post.id})`);
        try {
          await savePost(creator, post, i, posts.length);
          saved++;
          clearPostFailure(creator.key, post.id);
        } catch (err) {
          if (isCancelledError(err)) throw err;
          failed++;
          recordPostFailure(creator, post, postType(post), err);
          logLine(`Post ${post.number} failed: ${errorMessage(err)}`);
        }
        progress();
        await delay(POST_DELAY_MS);
      }
      setProgress(100);
      logLine(`Finished ${creator.name}: ${saved} saved${failed ? `, ${failed} failed` : ''}.`);
      if (failed) logLine('They are kept in the failures list below. Press Retry failed to try them again.');
    } catch (err) {
      setProgress(0);
      if (isCancelledError(err)) logLine('Cancelled.');
      else {
        recordCreatorFailure(job, err);
        logLine(`${label} failed: ${errorMessage(err)}. Kept in the failures list.`);
      }
    } finally {
      setBusy(false);
      refreshResultRows();
    }
  }

  // One zip per post, holding one folder of loose media files named for the
  // post and their place in it, and nothing else. A file the site has lost for
  // good is left out. A file that will not come after every retry is left out
  // too, and named in the failures report; a post fails only when none of its
  // files came.
  async function savePost(creator, post, index, count) {
    const Zip = resolveJSZip();
    if (!Zip) throw new Error('JSZip is missing (the @require did not load)');
    const files = post.files;
    const base = post.base;
    const total = files.length;
    let done = 0;
    let gone = 0;
    const failures = [];
    const fileReport = (file, err) => {
      const why = reasonOf(err);
      return { kind: file.kind, bytes: file.bytes || 0, url: file.urls[0] || '', code: why.code, reason: why.text };
    };
    const step = () => {
      setDisplay(ui.files, `${done}/${total}${gone ? `, ${gone} gone` : ''}`);
      setProgress(((index + (done / Math.max(1, total)) * 0.9) / count) * 100);
    };
    step();

    let failedFiles = [];
    const fetchOne = async (file, again) => {
      try {
        if (file.kind === 'video' && file.bytes > VIDEO_SIZE_WARN_BYTES) {
          logLine(`A ${formatBytes(file.bytes)} video. It has to sit in memory to go in the zip.`);
        }
        const got = await fetchFromHosts(file.urls, file.kind === 'video' ? VIDEO_TIMEOUT_MS : BLOB_TIMEOUT_MS);
        file.data = got.data;
        if (got.url !== file.urls[0]) {
          const copy = decodeURIComponent(got.url.split('/').pop() || '');
          const ext = canonicalExt(extOf(copy));
          if (ext) file.ext = ext;
          noteForReport(creator.name, `post ${post.number} (${post.dateSec}): the original ${file.kind} would not come, so its ${copy} copy was saved instead · ${file.urls[0]}`);
          logLine(`Post ${post.number}: an original would not come; saved its ${copy} copy instead.`);
        }
      } catch (err) {
        if (isCancelledError(err)) throw err;
        if (err && MEDIA_GONE_STATUSES.has(err.httpStatus)) {
          file.gone = errorMessage(err);
          gone++;
          noteForReport(creator.name, `post ${post.number} (${post.dateSec}): a ${file.kind} is gone from the site (${file.gone}) ${file.urls[0] || ''}`);
        } else { failures.push(fileReport(file, err)); failedFiles.push(file); }
      }
      if (!again) done++;
      step();
    };

    // Photos several at a time; videos one at a time, because each is the
    // whole post's weight in a single file.
    await runPool(files.filter(f => f.kind !== 'video'), IMAGE_CONCURRENCY, fetchOne);
    for (const file of files.filter(f => f.kind === 'video')) {
      if (state.cancel) throw cancelledError();
      await fetchOne(file);
    }
    for (const wait of LATE_RETRY_WAITS_MS) {
      if (!failedFiles.length || state.cancel) break;
      const retrying = failedFiles;
      failedFiles = [];
      failures.length = 0;
      setDisplay(ui.files, `${done}/${total}, waiting to retry ${retrying.length}`);
      await delay(wait);
      for (const file of retrying) {
        if (state.cancel) throw cancelledError();
        await fetchOne(file, true);
      }
      const back = retrying.length - failedFiles.length;
      if (back) logLine(`Post ${post.number}: ${back} file${back === 1 ? '' : 's'} came on a later try.`);
    }
    if (state.cancel) throw cancelledError();
    // Some files would not come, others did: the post is saved with what came,
    // and each missing file goes in the report. A file the site cannot serve
    // after every retry (seen: the same 503 every time, the site's own viewer
    // blank too) is not coming back by retrying the whole post.
    if (failures.length && files.some(file => file.data)) {
      failures.forEach(miss => {
        changeFailures(f => {
          f.notes.push({
            at: Date.now(), who: creator.name, kind: 'partial', post: `${creator.key}|${post.id}`,
            what: `post ${post.number} (${post.dateSec}, ${ORIGIN}/creators/${creator.service}/${creator.id}/post/${post.id}) saved without a ${miss.kind} ${miss.bytes ? formatBytes(miss.bytes) : ''}: ${miss.reason} · ${miss.url}`
          });
        });
      });
      logLine(`Post ${post.number}: ${failures.length} of ${total} file${total === 1 ? '' : 's'} would not come (${failures[0].reason}); saving the rest.`);
    } else if (failures.length) {
      files.forEach(f => { f.data = null; });
      const err = new Error(`${failures.length} of ${total} file${total === 1 ? '' : 's'} could not be fetched (${failures[0].reason})`);
      err.fileFailures = failures;
      // The post is filed under the reason most of its files failed for.
      const tally = new Map();
      failures.forEach(f => tally.set(f.code, (tally.get(f.code) || 0) + 1));
      err.reasonCode = Array.from(tally.entries()).sort((a, b) => b[1] - a[1])[0][0];
      throw err;
    }

    const kept = files.filter(file => file.data);
    if (!kept.length) {
      // Everything in it is gone from the site: nothing to save.
      logLine(`Post ${post.number}: every file is gone from the site; nothing to save.`);
      return;
    }
    const zip = new Zip();
    kept.forEach(file => {
      zip.file(`${base}/${base}_${String(file.place).padStart(6, '0')}.${file.ext}`, file.data);
    });
    let blob;
    try {
      blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' }, () => {
        if (state.cancel) throw cancelledError();
      });
    } catch (err) {
      if (isCancelledError(err) || state.cancel) throw cancelledError();
      files.forEach(f => { f.data = null; });
      const why = reasonOf(err);
      const wrapped = new Error(`building the zip failed: ${why.text}`);
      wrapped.reasonCode = why.code === 'memory' ? 'memory' : 'zip';
      throw wrapped;
    }
    files.forEach(f => { f.data = null; });
    if (state.cancel) throw cancelledError();

    const name = `${ROOT_FOLDER}/${creatorFolderName(creator)}/${base}.zip`;
    try {
      await saveBlob(blob, name, `${creator.name} post ${post.number}`);
    } catch (err) {
      if (isCancelledError(err) || state.cancel) throw cancelledError();
      const wrapped = new Error(`saving the zip failed: ${errorMessage(err)}`);
      wrapped.reasonCode = 'save';
      throw wrapped;
    }
    logLine(`Saved ${base}.zip (${kept.length} file${kept.length === 1 ? '' : 's'}, ${formatBytes(blob.size)})${gone ? ` — ${gone} gone from the site` : ''}${failures.length ? ` — ${failures.length} missing` : ''}.`);
  }

  async function runPool(items, limit, worker) {
    const pending = items.slice();
    const lanes = new Array(Math.max(1, Math.min(limit, pending.length))).fill(0).map(async () => {
      while (pending.length) {
        if (state.cancel) return;
        await worker(pending.shift());
        await delay(FILE_DELAY_MS);
      }
    });
    await Promise.all(lanes);
  }

  // The first host that has the file wins. A host that cannot be reached at
  // all, or says the file is not there, hands over to the next. The first
  // host's answer is the one reported: it is the one that matters.
  async function fetchFromHosts(urls, timeoutMs) {
    let firstErr = null;
    for (const url of urls) {
      try {
        return { url, data: await withRetry(() => httpBinary(url, timeoutMs), 'file download') };
      } catch (err) {
        if (isCancelledError(err) || state.cancel) throw cancelledError();
        if (!firstErr) firstErr = err;
      }
    }
    throw firstErr || new Error('no file host answered');
  }

  function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
    if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
    return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  // A real answer is final, except the two that mean "slow down" or "not now":
  // the site sits behind a DDoS shield that says 429 and 503 when pushed.
  async function withRetry(run, label) {
    let lastErr = null;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      if (state.cancel) throw cancelledError();
      try {
        return await run();
      } catch (err) {
        if (isCancelledError(err) || state.cancel) throw cancelledError();
        lastErr = err;
        const status = err && err.httpStatus;
        if (status && status !== 429 && status < 500) break;
        if (attempt >= MAX_RETRIES) break;
        await delay((status === 429 ? 4000 : 800) * Math.pow(2, attempt));
      }
    }
    throw lastErr || new Error(`${label} failed`);
  }

  // --- transport ------------------------------------------------------------
  //
  // The API is this site's own, so plain fetch reaches it with the site's
  // cookies (the DDoS shield wants them). The file host answers any site
  // (`Access-Control-Allow-Origin: *`), so fetch reaches that too; the
  // extension's own request function is the fallback for both.

  function withDeadline(label, ms, run) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let abort = null;
      let cancel = null;
      const finish = (err, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (cancel) state.aborters.delete(cancel);
        if (err) reject(err);
        else resolve(value);
      };
      const timer = setTimeout(() => {
        try { if (typeof abort === 'function') abort(); } catch {}
        finish(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`));
      }, ms);
      try {
        abort = run(value => finish(null, value), err => finish(err || new Error(`${label} failed`)));
        cancel = () => {
          try { if (typeof abort === 'function') abort(); } catch {}
          finish(cancelledError());
        };
        state.aborters.add(cancel);
        if (state.cancel) cancel();
      } catch (err) {
        finish(err);
      }
    });
  }

  function httpStatusError(status) {
    const err = new Error(`HTTP ${status}`);
    err.httpStatus = status;
    return err;
  }

  function nativeFetch(url, init, ms, label) {
    return withDeadline(label, ms, (ok, fail) => {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const options = Object.assign({ redirect: 'follow' }, init);
      if (controller) options.signal = controller.signal;
      fetch(url, options).then(ok, fail);
      return controller ? () => controller.abort() : null;
    });
  }

  // Said in the log once per run, not while the card labels read in the
  // background with nothing else going on.
  function noteTransport(name) {
    if (!state.busy || state.transport === name) return;
    state.transport = name;
    logLine(`Transport: ${name}.`);
  }

  function hasGmRequest() {
    try { return typeof GM_xmlhttpRequest === 'function'; } catch { return false; }
  }

  function gmRequest(url, kind, ms) {
    return withDeadline(kind === 'json' ? 'api request' : 'file request', ms, (ok, fail) => {
      const handle = GM_xmlhttpRequest({
        method: 'GET',
        url,
        anonymous: false,
        responseType: kind === 'json' ? undefined : 'arraybuffer',
        headers: kind === 'json' ? { Accept: 'application/json' } : { Referer: `${ORIGIN}/` },
        timeout: ms,
        onload: res => {
          if (res.status < 200 || res.status >= 300) { fail(httpStatusError(res.status)); return; }
          if (kind === 'json') { ok(String(res.responseText || '')); return; }
          const body = res.response;
          if (body && typeof body.byteLength === 'number' && body.byteLength) ok(body);
          else if (body && typeof body.arrayBuffer === 'function') body.arrayBuffer().then(ok, fail);
          else fail(new Error('empty response'));
        },
        onerror: () => fail(new Error('network error')),
        ontimeout: () => fail(new Error('request timeout'))
      });
      return handle && typeof handle.abort === 'function' ? () => handle.abort() : null;
    });
  }

  async function httpJsonOnce(url) {
    let text = '';
    try {
      const res = await nativeFetch(url, { credentials: 'include', headers: { Accept: 'application/json' } }, PAGE_TIMEOUT_MS, 'api fetch');
      if (!res.ok) {
        // The site's own "not found" is JSON with a 404; keep the status.
        throw httpStatusError(res.status);
      }
      text = await withDeadline('api read', PAGE_TIMEOUT_MS, (ok, fail) => { res.text().then(ok, fail); });
      noteTransport('fetch');
    } catch (err) {
      if (isCancelledError(err) || state.cancel) throw cancelledError();
      if (err && err.httpStatus) throw err;
      if (!hasGmRequest()) throw err;
      noteTransport('GM_xmlhttpRequest');
      text = await gmRequest(url, 'json', PAGE_TIMEOUT_MS);
    }
    try {
      return JSON.parse(text);
    } catch {
      // The DDoS shield answers with a page, not JSON, when it wants a check.
      throw new Error('the site answered with a page instead of data. Open any page on cum.st in this tab, let it load, and try again');
    }
  }

  function httpJson(url) {
    return withRetry(() => httpJsonOnce(url), 'api request');
  }

  async function httpBinary(url, timeoutMs) {
    const ms = timeoutMs || BLOB_TIMEOUT_MS;
    let fetchErr = null;
    try {
      const res = await nativeFetch(url, { credentials: 'omit' }, ms, 'file fetch');
      if (!res.ok) throw httpStatusError(res.status);
      const type = String(res.headers.get('content-type') || '').toLowerCase();
      if (/^(?:text\/html|application\/(?:json|xml|xhtml))/.test(type)) {
        throw new Error(`server returned ${type.split(';')[0]} instead of a file`);
      }
      const buffer = await withDeadline('file read', ms, (ok, fail) => { res.arrayBuffer().then(ok, fail); });
      if (!buffer || !buffer.byteLength) throw new Error('empty response');
      return buffer;
    } catch (err) {
      if (isCancelledError(err) || state.cancel) throw cancelledError();
      if (err && err.httpStatus) throw err;
      if (!hasGmRequest()) throw err;
      fetchErr = err;
    }
    // Both answers are kept: the browser's own often says more.
    try {
      return await gmRequest(url, 'arraybuffer', ms);
    } catch (err) {
      if (isCancelledError(err) || state.cancel) throw cancelledError();
      if (err && err.httpStatus) throw err;
      const both = new Error(`${errorMessage(fetchErr)}; then through Tampermonkey: ${errorMessage(err)}`);
      both.reasonCode = reasonOf(fetchErr).code === 'timeout' || reasonOf(err).code === 'timeout' ? 'timeout' : reasonOf(err).code;
      throw both;
    }
  }

  // GM_download keeps the folders in the name; a browser download flattens
  // them. A name GM_download refuses is retried in plain letters first.
  function saveTimeoutFor(bytes) {
    return Math.min(SAVE_TIMEOUT_MAX_MS, SAVE_TIMEOUT_MS + Math.ceil((bytes || 0) / (10 * 1024 * 1024)) * 1000);
  }

  async function saveBlob(blob, rawName, who) {
    const url = URL.createObjectURL(blob);
    const names = [sanitizeSavePath(rawName, false), sanitizeSavePath(rawName, true)]
      .filter((name, i, all) => all.indexOf(name) === i);
    try {
      if (typeof GM_download === 'function') {
        for (const name of names) {
          try {
            await withDeadline('save', saveTimeoutFor(blob.size), (ok, fail) => {
              GM_download({
                url,
                name,
                saveAs: false,
                onload: () => ok(),
                onerror: err => fail(new Error(err && err.error ? err.error : 'save failed')),
                ontimeout: () => fail(new Error('save timeout'))
              });
              return null;
            });
            if (name !== names[0]) noteForReport(who, `saved under plain letters as ${name}`);
            return;
          } catch (err) {
            if (isCancelledError(err) || state.cancel) throw cancelledError();
            logLine(`Saving as "${name}" did not work (${errorMessage(err)}).`);
            noteForReport(who, `saving as "${name}" (${formatBytes(blob.size)}) did not work: ${errorMessage(err)}`);
          }
        }
        logLine('Saving through the browser instead; the zip lands loose in Downloads.');
        noteForReport(who, `saved through the browser instead: the zip is loose in Downloads, possibly twice`);
      }
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = names[0].split('/').pop() || 'onlyhaven_post.zip';
      anchor.rel = 'noopener';
      anchor.style.display = 'none';
      document.documentElement.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  }

  // --- panel plumbing -------------------------------------------------------

  function setBusy(busy) {
    state.busy = busy;
    if (!busy) {
      state.cancel = false;
      state.currentJobKey = '';
    }
    ui.progress.hidden = !busy;
    ui.live.hidden = !busy;
    ui.stop.hidden = !busy;
    ui.stop.disabled = !busy;
    refreshResultRows();
    if (!busy) { syncContext(); pumpQueue(); }
  }

  function requestStop() {
    if (!state.busy && !state.queue.length) return;
    state.queue.length = 0;
    refreshResultRows();
    if (!state.busy) return;
    state.cancel = true;
    Array.from(state.aborters).forEach(abort => { try { abort(); } catch {} });
    setProgress(0);
    logLine('Stopped.');
  }

  function setProgress(percent) {
    const value = Math.max(0, Math.min(100, Math.round(percent || 0)));
    if (ui.fill) ui.fill.style.width = `${value}%`;
  }

  function resetLog() {
    setProgress(0);
    if (ui.log) ui.log.textContent = '';
  }

  function logLine(text) {
    if (!ui.log) return;
    const line = document.createElement('div');
    line.textContent = text;
    ui.log.appendChild(line);
    ui.log.scrollTop = ui.log.scrollHeight;
    while (ui.log.childElementCount > 300) ui.log.removeChild(ui.log.firstElementChild);
  }

  function setDisplay(node, text, title) {
    if (!node) return;
    node.textContent = String(text || '');
    node.title = String(title || text || '');
  }

  function cancelledError() {
    return new Error('cancelled');
  }

  function isCancelledError(err) {
    return errorMessage(err) === 'cancelled';
  }

  function delay(ms) {
    if (state.cancel) return Promise.reject(cancelledError());
    return new Promise((resolve, reject) => {
      let settled = false;
      let cancel = null;
      const finish = err => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (cancel) state.aborters.delete(cancel);
        if (err) reject(err);
        else resolve();
      };
      const timer = setTimeout(() => finish(), ms);
      cancel = () => finish(cancelledError());
      state.aborters.add(cancel);
    });
  }

  function errorMessage(err) {
    if (!err) return 'unknown error';
    return String(err.message || err);
  }

  // The site carries an ExoClick pop-under that turns the first real click on
  // the page into a redirect to an ad site — a click on this panel included,
  // which throws away whatever download was running. The ad shows once per
  // twelve hours, and remembers that it has in a `zone-cap-<zone>` cookie
  // holding "<count>;<unix time>". Writing that cookie before the ad's own
  // script runs, and keeping it fresh, means the ad always believes it has
  // just been shown. The zone is read off the page too, in case it changes.
  const POPUNDER_ZONES = new Set(['4680']);

  function holdOffPopunder() {
    const stamp = () => {
      try {
        document.querySelectorAll('script:not([src])').forEach(script => {
          const m = String(script.text || '').match(/"idzone"\s*:\s*"?(\d+)/);
          if (m) POPUNDER_ZONES.add(m[1]);
        });
      } catch {}
      const expires = new Date(Date.now() + 12 * 60 * 60 * 1000).toUTCString();
      const value = encodeURIComponent(`1;${Math.floor(Date.now() / 1000)}`);
      POPUNDER_ZONES.forEach(zone => {
        try { document.cookie = `zone-cap-${zone}=${value}; expires=${expires}; path=/`; } catch {}
      });
    };
    stamp();
    document.addEventListener('DOMContentLoaded', stamp, { once: true });
    setInterval(stamp, 5 * 60 * 1000);
  }

  // The label sheet goes in before the page draws anything; the panel waits
  // for the page to exist.
  holdOffPopunder();
  clearRetiredRecord();
  applyCardLabelStyle();
  installPageObserver();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
