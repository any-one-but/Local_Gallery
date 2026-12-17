// ==UserScript==
// @name         E-Hentai Stripper
// @namespace    https://github.com/any-one-but/Local_Gallery
// @version      00.03.00
// @description  E-Hentai gallery downloader. Open a gallery and press Download Gallery to save every page of it, named by artist and date.
// @author       normal person
// @updateURL    https://raw.githubusercontent.com/any-one-but/Local_Gallery/main/safekeeping/userscripts/EHentai_Stripper.user.js
// @downloadURL  https://raw.githubusercontent.com/any-one-but/Local_Gallery/main/safekeeping/userscripts/EHentai_Stripper.user.js
// @match        *://e-hentai.org/*
// @match        *://*.e-hentai.org/*
// @match        *://exhentai.org/*
// @match        *://*.exhentai.org/*
// @require      https://cdnjs.cloudflare.com/ajax/libs/jszip/3.1.5/jszip.min.js
// @grant        GM_addStyle
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @connect      self
// @connect      e-hentai.org
// @connect      *.e-hentai.org
// @connect      exhentai.org
// @connect      *.exhentai.org
// @connect      hath.network
// @connect      *.hath.network
// @connect      ehgt.org
// @connect      *.ehgt.org
// @connect      *
// @run-at       document-idle
// ==/UserScript==

// ===========================================================================
// WHAT THIS IS
// ===========================================================================
// One button: download the gallery that is open. Built from the ImageFap
// Stripper's transport and archive code, with the panel drawn to the Stripper
// UI style guide.
//
// How E-Hentai lays a gallery out:
//   /g/<gid>/<token>/?p=N   thumbnail pages, 20 or 40 thumbs each (a site
//                           setting), every thumb linking to a viewer page.
//   /s/<ptoken>/<gid>-<n>   one viewer page per image. #img is the image as
//                           shown (resampled to 1280 for big files); the
//                           "Download original" link under it, present when
//                           signed in and the original is larger, goes to
//                           /fullimg/... and redirects to the real file.
//                           #loadfail carries nl('<key>'); asking the viewer
//                           page again with ?nl=<key> hands out a different
//                           image server, which is the site's own retry.
//
// The image servers (*.hath.network, odd ports) send no CORS headers, so
// images always come through GM_xmlhttpRequest. Pages are same-origin fetch.
//
// Output: <artist>/<YYMMDD> - <title>.zip holding
//         <YYMMDD> - <title>/<YYMMDD> - <title>_001.<ext>, ...
// Numbering runs backwards: the gallery's last image is _001 and its first
// image carries the highest number.
// Large galleries are split into several zips ("(part 2)") so the browser
// never holds more than PART_LIMIT_BYTES of images at once.

(function () {
  'use strict';

  if (!/(?:^|\.)(?:e-hentai|exhentai)\.org$/i.test(location.hostname)) return;
  if (window.__ehentaiStripperLoaded) return;
  window.__ehentaiStripperLoaded = true;

  const ORIGIN = location.origin;
  const VIEWER_DELAY_MS = 350;
  const PAGE_DELAY_MS = 450;
  const CONCURRENCY = 3;
  const WINDOW_SIZE = 24;
  const PART_LIMIT_BYTES = 450 * 1024 * 1024;
  const MAX_THUMB_PAGES = 1000;
  const MAX_RETRIES = 2;
  const PAGE_TIMEOUT_MS = 45000;
  const BLOB_TIMEOUT_MS = 180000;
  const SAVE_TIMEOUT_MS = 30000;
  const MIN_INDEX_PAD = 3;
  const TITLE_LIMIT = 80;
  const PREFS_KEY = 'EHentaiStripper.prefs.v1';

  const state = {
    busy: false,
    cancel: false,
    limitHit: false,
    originalsFailedNoted: false,
    transport: '',
    prefs: { originals: true }
  };

  const ui = {};

  function resolveJSZip() {
    if (typeof JSZip === 'function') return JSZip;
    if (typeof window !== 'undefined' && typeof window.JSZip === 'function') return window.JSZip;
    if (typeof unsafeWindow !== 'undefined' && typeof unsafeWindow.JSZip === 'function') return unsafeWindow.JSZip;
    return null;
  }

  // --- panel ---------------------------------------------------------------

  function init() {
    loadPrefs();
    injectStyle();
    const panel = document.createElement('div');
    panel.id = 'ehentaiStripperPanel';
    panel.innerHTML = `
      <div class="ehs-head">
        <span class="ehs-title">E-Hentai Stripper</span>
        <button id="ehsCollapse" class="ehs-iconBtn" type="button" title="Collapse">&#9652;</button>
      </div>
      <div class="ehs-body">
        <button id="ehsGo" class="ehs-primary" type="button">Download Gallery</button>
        <label class="ehs-option"><input id="ehsOriginals" type="checkbox"><span>Original files when offered</span></label>
        <div id="ehsRun" class="ehs-run" hidden>
          <div class="ehs-progress"><div id="ehsFill"></div></div>
          <button id="ehsStop" class="ehs-stop" type="button">Stop</button>
        </div>
        <div class="ehs-live">
          <span class="ehs-rail">Gallery</span><span id="ehsGallery">No gallery</span>
          <span class="ehs-rail">Artist</span><span id="ehsArtist">-</span>
          <span class="ehs-rail">Images</span><span id="ehsCount">-</span>
        </div>
        <div id="ehsLog" class="ehs-log" aria-live="polite"></div>
      </div>
    `;
    document.body.appendChild(panel);

    ui.panel = panel;
    ui.go = panel.querySelector('#ehsGo');
    ui.originals = panel.querySelector('#ehsOriginals');
    ui.run = panel.querySelector('#ehsRun');
    ui.fill = panel.querySelector('#ehsFill');
    ui.stop = panel.querySelector('#ehsStop');
    ui.gallery = panel.querySelector('#ehsGallery');
    ui.artist = panel.querySelector('#ehsArtist');
    ui.count = panel.querySelector('#ehsCount');
    ui.log = panel.querySelector('#ehsLog');

    ui.originals.checked = !!state.prefs.originals;
    ui.originals.addEventListener('change', () => {
      state.prefs.originals = ui.originals.checked;
      savePrefs();
    });
    ui.go.addEventListener('click', downloadCurrentGallery);
    ui.stop.addEventListener('click', requestStop);
    panel.querySelector('#ehsCollapse').addEventListener('click', () => {
      panel.classList.toggle('ehs-collapsed');
      panel.querySelector('#ehsCollapse').innerHTML = panel.classList.contains('ehs-collapsed') ? '&#9662;' : '&#9652;';
    });

    syncContext();
  }

  function addStyle(css) {
    try {
      if (typeof GM_addStyle === 'function') { GM_addStyle(css); return; }
    } catch {}
    const style = document.createElement('style');
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  // Accent: E-Hentai's maroon (#5c0d12), warmed and lifted so it reads on the
  // dark panel. Everything else is the shared Stripper chrome.
  function injectStyle() {
    const A = '217,115,107';
    addStyle(`
      #ehentaiStripperPanel{position:fixed;right:16px;top:16px;z-index:2147483646;width:300px;max-height:88vh;
        display:flex;flex-direction:column;box-sizing:border-box;border:1px solid rgba(${A},.4);border-radius:10px;
        background:#141210;color:#f2ece1;box-shadow:0 18px 60px rgba(0,0,0,.6);font:700 12px/1.35 Arial,sans-serif;
        overflow:hidden;text-align:left;letter-spacing:normal}
      #ehentaiStripperPanel *{box-sizing:border-box;font-family:Arial,sans-serif}
      #ehentaiStripperPanel [hidden]{display:none !important}
      #ehentaiStripperPanel.ehs-collapsed .ehs-body{display:none}
      #ehentaiStripperPanel .ehs-head{flex:0 0 38px;height:38px;display:flex;align-items:center;gap:6px;padding:0 6px 0 10px;
        border-bottom:1px solid rgba(255,255,255,.1);background:linear-gradient(90deg,#33261a,#1a1613)}
      #ehentaiStripperPanel .ehs-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
        font:900 12px/1 Arial,sans-serif;color:rgb(${A})}
      #ehentaiStripperPanel .ehs-body{display:flex;flex-direction:column;gap:8px;padding:10px;min-height:0;overflow:auto}
      #ehentaiStripperPanel button{appearance:none;width:100%;min-height:32px;margin:0;padding:0 10px;
        border:1px solid rgba(255,255,255,.14);border-radius:8px;background:rgba(255,255,255,.08);color:#f2ece1;
        font:700 12px/1 Arial,sans-serif;text-align:center;cursor:pointer}
      #ehentaiStripperPanel button:hover:not(:disabled){background:rgba(${A},.18);border-color:rgba(${A},.55)}
      #ehentaiStripperPanel button:disabled{opacity:.42;cursor:default}
      #ehentaiStripperPanel .ehs-iconBtn{flex:0 0 28px;width:28px;height:28px;min-height:28px;padding:0;border-radius:7px;
        background:transparent;color:#cfc2ae}
      #ehentaiStripperPanel .ehs-primary{background:rgb(${A});border-color:rgb(${A});color:#141210;font-weight:900}
      #ehentaiStripperPanel .ehs-primary:hover:not(:disabled){background:#e8978f;border-color:#e8978f}
      #ehentaiStripperPanel .ehs-stop{background:#4a3323;color:#f2ece1;border-color:rgba(${A},.55)}
      #ehentaiStripperPanel .ehs-stop:hover:not(:disabled){background:#5a3e2b;border-color:rgba(${A},.7)}
      #ehentaiStripperPanel .ehs-option{display:flex;align-items:center;gap:10px;min-height:32px;margin:0;padding:0 10px;
        border:1px solid rgba(255,255,255,.14);border-radius:8px;background:rgba(255,255,255,.03);color:#cfc2ae;cursor:pointer}
      #ehentaiStripperPanel .ehs-option input{flex:0 0 15px;width:15px;height:15px;margin:0;accent-color:rgb(${A})}
      #ehentaiStripperPanel .ehs-run{display:flex;flex-direction:column;gap:8px}
      #ehentaiStripperPanel .ehs-progress{flex:0 0 10px;height:10px;border-radius:999px;background:rgba(255,255,255,.08);overflow:hidden}
      #ehentaiStripperPanel #ehsFill{height:10px;width:0;border-radius:999px;
        background:linear-gradient(90deg,rgb(${A}),#e8b48f);transition:width 120ms ease}
      #ehentaiStripperPanel .ehs-live{display:grid;grid-template-columns:56px 1fr;gap:4px 8px;align-items:baseline}
      #ehentaiStripperPanel .ehs-live span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#f2ece1}
      #ehentaiStripperPanel .ehs-live .ehs-rail{font:900 10px/1.35 Arial,sans-serif;text-transform:uppercase;
        letter-spacing:.08em;color:#857a68}
      #ehentaiStripperPanel .ehs-log{min-height:88px;max-height:220px;overflow:auto;padding:12px;
        border:1px solid rgba(${A},.14);border-radius:10px;background:rgba(0,0,0,.22);color:#bdb1a0;white-space:pre-wrap}
      #ehentaiStripperPanel .ehs-log div{margin:0 0 4px}
    `);
  }

  function loadPrefs() {
    try {
      const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
      if (saved && typeof saved.originals === 'boolean') state.prefs.originals = saved.originals;
    } catch {}
  }

  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs)); } catch {}
  }

  // --- context -------------------------------------------------------------

  function galleryFromLocation() {
    const match = location.pathname.match(/^\/g\/(\d+)\/([0-9a-f]+)/i);
    return match ? { gid: match[1], token: match[2] } : null;
  }

  function syncContext() {
    const target = galleryFromLocation();
    ui.go.disabled = !target;
    if (!target) {
      logLine('Open a gallery to download it.');
      return;
    }
    const meta = galleryMetaFrom(document, target);
    ui.gallery.textContent = meta.title;
    ui.gallery.title = meta.title;
    ui.artist.textContent = meta.folder;
    ui.count.textContent = meta.total ? `${meta.total}` : '-';
    logLine(`Ready. ${meta.total || 'Unknown number of'} image${meta.total === 1 ? '' : 's'}.`);
  }

  // --- run -----------------------------------------------------------------

  async function downloadCurrentGallery() {
    const target = galleryFromLocation();
    if (!target || state.busy) return;
    state.cancel = false;
    state.limitHit = false;
    state.originalsFailedNoted = false;
    setBusy(true);
    resetLog();
    try {
      await processGallery(target);
    } catch (err) {
      logLine(errorMessage(err) === 'cancelled' ? 'Stopped.' : `Failed: ${errorMessage(err)}`);
    } finally {
      setBusy(false);
    }
  }

  async function processGallery(target) {
    setProgress(0);
    // The open page is page 0 of the thumbnails, but it may be some other ?p=,
    // so the gallery is always read from its first page.
    const firstUrl = galleryPageUrl(target, 0);
    const firstDoc = galleryFromLocation() && !new URLSearchParams(location.search).get('p')
      ? document
      : parseDoc(await fetchTextWithRetry(firstUrl));
    const meta = galleryMetaFrom(firstDoc, target);
    ui.gallery.textContent = meta.title;
    ui.gallery.title = meta.title;
    ui.artist.textContent = meta.folder;
    logLine(`${meta.title}`);
    logLine(`Posted ${meta.posted || 'on an unknown date'}, ${meta.total || '?'} images.`);

    const items = await collectViewerLinks(target, firstDoc, meta.total);
    if (state.cancel) throw new Error('cancelled');
    if (!items.length) throw new Error('no images found in this gallery');
    ui.count.textContent = `0/${items.length}`;

    const base = archiveBaseName(meta);
    const pad = Math.max(MIN_INDEX_PAD, String(items.length).length);
    const archive = { meta, base, pad, total: Math.max(items.length, items[items.length - 1].n), part: 0, pending: [], pendingBytes: 0, saved: 0, failed: 0 };

    let tried = 0;
    let got = 0;
    for (let start = 0; start < items.length; start += WINDOW_SIZE) {
      if (state.cancel || state.limitHit) break;
      const window_ = items.slice(start, start + WINDOW_SIZE);
      await runPool(window_, CONCURRENCY, async item => {
        if (state.limitHit) return;
        await fetchItem(item);
        tried++;
        if (item.data) got++;
        ui.count.textContent = `${got}/${items.length}`;
        setProgress(5 + Math.round((tried / items.length) * 90));
      });
      window_.forEach(item => {
        if (item.data) {
          archive.pending.push(item);
          archive.pendingBytes += item.data.byteLength;
        } else if (!state.cancel) {
          archive.failed++;
        }
      });
      if (archive.pendingBytes >= PART_LIMIT_BYTES && start + WINDOW_SIZE < items.length) {
        await flushArchive(archive, true);
      }
    }

    if (archive.pending.length) await flushArchive(archive, archive.part > 0);
    if (!archive.saved) throw new Error(state.cancel ? 'cancelled' : 'no images could be downloaded');

    setProgress(100);
    const missing = items.length - archive.saved;
    if (state.limitHit) {
      logLine(`E-Hentai's image limit was reached after ${archive.saved} of ${items.length}. Saved those; try the rest later.`);
    } else if (state.cancel) {
      logLine(`Stopped. Saved ${archive.saved} of ${items.length}.`);
    } else if (missing) {
      logLine(`Done with ${missing} missing. Saved ${archive.saved} of ${items.length}.`);
    } else {
      logLine(`Done. Saved all ${archive.saved}.`);
    }
  }

  function galleryPageUrl(target, page) {
    const base = `${ORIGIN}/g/${target.gid}/${target.token}/`;
    return page ? `${base}?p=${page}` : base;
  }

  // Walk ?p=0,1,2... until the declared count is reached or a page adds nothing.
  async function collectViewerLinks(target, firstDoc, total) {
    const items = [];
    const seen = new Set();
    const take = doc => {
      let fresh = 0;
      viewerLinksFrom(doc, target.gid).forEach(link => {
        if (seen.has(link.n)) return;
        seen.add(link.n);
        items.push(link);
        fresh++;
      });
      return fresh;
    };
    take(firstDoc);
    logLine(`Thumbnail page 1: ${items.length} found.`);
    for (let page = 1; page < MAX_THUMB_PAGES; page++) {
      if (state.cancel) break;
      if (total && items.length >= total) break;
      await delay(PAGE_DELAY_MS);
      const doc = parseDoc(await fetchTextWithRetry(galleryPageUrl(target, page)));
      const fresh = take(doc);
      if (page % 5 === 0 || !fresh) logLine(`Thumbnail page ${page + 1}: ${items.length} found.`);
      setProgress(Math.min(5, Math.round((items.length / Math.max(1, total || items.length)) * 5)));
      if (!fresh) break;
    }
    items.sort((a, b) => a.n - b.n);
    if (total && items.length < total) logLine(`Found ${items.length} of ${total} viewer pages.`);
    else logLine(`Found all ${items.length} viewer pages.`);
    return items;
  }

  function viewerLinksFrom(doc, gid) {
    const out = [];
    const re = new RegExp(`/s/([0-9a-f]+)/${gid}-(\\d+)`, 'i');
    Array.from(doc.querySelectorAll('#gdt a[href]')).forEach(anchor => {
      const match = String(anchor.getAttribute('href') || '').match(re);
      if (!match) return;
      out.push({ n: Number(match[2]), url: `${ORIGIN}/s/${match[1]}/${gid}-${match[2]}`, data: null, ext: '' });
    });
    return out;
  }

  // One image: read its viewer page, try the original if wanted, else the shown
  // image; when the shown image will not come, ask for another server once.
  async function fetchItem(item) {
    try {
      await delay(VIEWER_DELAY_MS);
      let viewer = viewerInfoFrom(parseDoc(await fetchTextWithRetry(item.url)));
      if (isLimitImage(viewer.shown)) { noteLimit(); return; }

      if (state.prefs.originals && viewer.original) {
        try {
          item.data = await fetchImage(viewer.original);
        } catch (err) {
          if (!state.originalsFailedNoted) {
            state.originalsFailedNoted = true;
            logLine(`Original files are not coming (${errorMessage(err)}); using the shown images instead.`);
          }
        }
      }
      if (!item.data && viewer.shown) {
        try {
          item.data = await fetchImage(viewer.shown);
        } catch (err) {
          if (!viewer.nl || state.cancel) throw err;
          viewer = viewerInfoFrom(parseDoc(await fetchTextWithRetry(`${item.url}?nl=${encodeURIComponent(viewer.nl)}`)));
          if (isLimitImage(viewer.shown)) { noteLimit(); return; }
          item.data = await fetchImage(viewer.shown);
        }
      }
      if (!item.data) throw new Error('no image on its page');
      item.ext = sniffExt(item.data) || inferExt(viewer.name) || inferExt(viewer.shown);
    } catch (err) {
      item.data = null;
      if (errorMessage(err) !== 'cancelled') logLine(`Image ${item.n} failed: ${errorMessage(err)}`);
    }
  }

  function noteLimit() {
    if (state.limitHit) return;
    state.limitHit = true;
    logLine('E-Hentai says the image limit is reached. Stopping here.');
  }

  function isLimitImage(url) {
    return /\/509s?\.gif(?:$|\?)/i.test(String(url || ''));
  }

  async function fetchImage(url) {
    const data = await fetchBinaryWithRetry(url);
    if (data.byteLength < 2048 && looksLikeText(data)) throw new Error('server sent a message, not an image');
    return data;
  }

  async function flushArchive(archive, numbered) {
    if (numbered) archive.part++;
    const suffix = numbered ? ` (part ${archive.part})` : '';
    const Zip = resolveJSZip();
    if (!Zip) throw new Error('JSZip is missing (the @require did not load)');
    const zip = new Zip();
    archive.pending.forEach(item => {
      const index = archive.total - item.n + 1;
      const leaf = `${archive.base}_${String(index).padStart(archive.pad, '0')}.${item.ext || 'jpg'}`;
      zip.file(`${archive.base}/${leaf}`, item.data);
    });
    const count = archive.pending.length;
    logLine(`Zipping ${count} image${count === 1 ? '' : 's'}${suffix}.`);
    const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
    archive.pending.forEach(item => { item.data = null; });
    archive.pending = [];
    archive.pendingBytes = 0;
    const name = sanitizeDownloadPathForSave(`${archive.meta.folder}/${archive.base}${suffix}.zip`);
    await saveBlob(blob, name);
    archive.saved += count;
    logLine(`Saved ${name} (${formatBytes(blob.size)}).`);
  }

  // --- parsing -------------------------------------------------------------

  function parseDoc(html) {
    return new DOMParser().parseFromString(String(html || ''), 'text/html');
  }

  function textOf(doc, selector) {
    const node = doc.querySelector(selector);
    return node ? String(node.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }

  function galleryMetaFrom(doc, target) {
    const title = textOf(doc, '#gn') || textOf(doc, '#gj') || `gallery ${target.gid}`;
    const uploader = textOf(doc, '#gdn');
    let posted = '';
    let total = 0;
    Array.from(doc.querySelectorAll('#gdd tr')).forEach(row => {
      const label = String((row.querySelector('.gdt1') || {}).textContent || '').trim().toLowerCase();
      const value = String((row.querySelector('.gdt2') || {}).textContent || '').trim();
      if (label.startsWith('posted')) posted = value;
      if (label.startsWith('length')) total = Number((value.match(/(\d+)/) || [])[1]) || 0;
    });
    if (!total) total = Number((textOf(doc, '.gpc').match(/of\s+([\d,]+)/) || [])[1]?.replace(/,/g, '')) || 0;
    const artists = tagValues(doc, 'artist');
    const groups = tagValues(doc, 'group');
    const bracket = (title.match(/^\s*(?:\([^)]*\)\s*)?\[([^\]]+)\]/) || [])[1] || '';
    const folder = sanitizeFolder(artists[0] || groups[0] || bracket || uploader || 'e-hentai');
    return { title, posted, total, uploader, folder };
  }

  // Tag links carry ids like ta_artist:some_name.
  function tagValues(doc, namespace) {
    const prefix = `ta_${namespace}:`;
    return Array.from(doc.querySelectorAll('#taglist a[id]'))
      .map(anchor => String(anchor.id || ''))
      .filter(id => id.toLowerCase().startsWith(prefix))
      .map(id => id.slice(prefix.length).replace(/_/g, ' ').trim())
      .filter(Boolean);
  }

  function viewerInfoFrom(doc) {
    const img = doc.querySelector('#img');
    const shown = img ? normalizeUrl(img.getAttribute('src') || '') : '';
    const originalLink = Array.from(doc.querySelectorAll('#i6 a[href], #i7 a[href]'))
      .find(anchor => /\/fullimg/i.test(anchor.getAttribute('href') || ''));
    const original = originalLink ? normalizeUrl(originalLink.getAttribute('href')) : '';
    const nlMatch = String((doc.querySelector('#loadfail') || { getAttribute: () => '' }).getAttribute('onclick') || '')
      .match(/nl\('([^']+)'\)/);
    const name = (textOf(doc, '#i4 div').split('::')[0] || '').trim();
    return { shown, original, nl: nlMatch ? nlMatch[1] : '', name };
  }

  // --- naming --------------------------------------------------------------

  // <YYMMDD> - <title>, the same shape every Stripper writes.
  function archiveBaseName(meta) {
    const title = sanitizeNamePart(meta.title)
      .slice(0, TITLE_LIMIT)
      .replace(/^[\s-]+/, '')
      .replace(/[\s-]+$/, '') || 'gallery';
    return `${dateKey(meta.posted)} - ${title}`;
  }

  function dateKey(raw) {
    const match = String(raw || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return '000000';
    return `${match[1].slice(2)}${match[2]}${match[3]}`;
  }

  function sanitizeFolder(raw) {
    return sanitizeNamePart(raw).replace(/\s+/g, '_') || 'e-hentai';
  }

  function sanitizeNamePart(raw) {
    let s = String(raw || '').normalize('NFC');
    s = s.replace(/\uFFFD/g, '').replace(/[\uD800-\uDFFF]/g, '');
    s = s.replace(/[\\/:*?"<>|]+/g, '').replace(/[\x00-\x1F\x7F]/g, '');
    s = s.replace(/\s+/g, ' ').trim();
    return s;
  }

  function sanitizeFileNameStrict(raw, fallback) {
    const s = sanitizeNamePart(raw).replace(/[^A-Za-z0-9._ ()\[\]&,'!+-]+/g, '').replace(/\s+/g, ' ').trim();
    return s || fallback || 'download';
  }

  function sanitizeDownloadPathForSave(rawPath) {
    const parts = String(rawPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
    return (parts.length ? parts : ['ehentai_archive.zip'])
      .map((part, idx) => sanitizeFileNameStrict(part, idx === parts.length - 1 ? 'archive.zip' : 'folder'))
      .join('/');
  }

  function normalizeUrl(raw) {
    if (!raw) return '';
    const value = String(raw).trim().replace(/&amp;/g, '&');
    try { return new URL(value, ORIGIN).href; } catch {}
    return value;
  }

  function inferExt(raw) {
    const match = String(raw || '').split(/[?#]/)[0].match(/\.([A-Za-z0-9]{2,5})$/);
    const ext = match ? match[1].toLowerCase() : '';
    if (ext === 'jpeg') return 'jpg';
    return /^(?:avif|bmp|gif|jpg|png|webp|jxl)$/.test(ext) ? ext : '';
  }

  // The shown copy of a PNG can be a WebP, so the bytes decide the extension.
  function sniffExt(buffer) {
    const b = new Uint8Array(buffer, 0, Math.min(16, buffer.byteLength));
    if (b[0] === 0xFF && b[1] === 0xD8) return 'jpg';
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'png';
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return 'webp';
    if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
      const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
      if (/avi[fs]/.test(brand)) return 'avif';
      return 'mp4';
    }
    if (b[0] === 0xFF && b[1] === 0x0A) return 'jxl';
    if (b[0] === 0x42 && b[1] === 0x4D) return 'bmp';
    return '';
  }

  function looksLikeText(buffer) {
    const b = new Uint8Array(buffer, 0, Math.min(64, buffer.byteLength));
    for (let i = 0; i < b.length; i++) {
      const c = b[i];
      if (c < 9 || (c > 13 && c < 32)) return false;
    }
    return true;
  }

  function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
    return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  }

  // --- transport -----------------------------------------------------------

  async function runPool(items, limit, worker) {
    const queue = items.slice();
    const lanes = new Array(Math.max(1, Math.min(limit, queue.length))).fill(0).map(async () => {
      while (queue.length) {
        if (state.cancel) return;
        await worker(queue.shift());
      }
    });
    await Promise.all(lanes);
  }

  function fetchBinaryWithRetry(url) {
    return withRetry(() => gmRequest(url, 'arraybuffer', BLOB_TIMEOUT_MS), 'image download');
  }

  function fetchTextWithRetry(url) {
    return withRetry(() => httpText(url), 'page load');
  }

  async function withRetry(run, label) {
    let lastErr = null;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      if (state.cancel) throw new Error('cancelled');
      try {
        return await run();
      } catch (err) {
        lastErr = err;
        if (err && err.httpStatus && err.httpStatus !== 429 && err.httpStatus < 500) break;
        if (attempt >= MAX_RETRIES) break;
        await delay(900 * Math.pow(2, attempt));
      }
    }
    throw lastErr || new Error(`${label} failed`);
  }

  function withDeadline(label, ms, run) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let abort = null;
      const finish = (err, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(value);
      };
      const timer = setTimeout(() => {
        try { if (typeof abort === 'function') abort(); } catch {}
        finish(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`));
      }, ms);
      try {
        abort = run(value => finish(null, value), err => finish(err || new Error(`${label} failed`)));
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

  function noteTransport(name) {
    if (state.transport === name) return;
    state.transport = name;
    logLine(`Pages via ${name}.`);
  }

  async function httpText(url) {
    if (typeof fetch === 'function') {
      try {
        const res = await withDeadline('page fetch', PAGE_TIMEOUT_MS, (ok, fail) => {
          const controller = typeof AbortController === 'function' ? new AbortController() : null;
          fetch(url, { credentials: 'same-origin', redirect: 'follow', signal: controller ? controller.signal : undefined }).then(ok, fail);
          return controller ? () => controller.abort() : null;
        });
        if (!res.ok) throw httpStatusError(res.status);
        const text = await withDeadline('page read', PAGE_TIMEOUT_MS, (ok, fail) => { res.text().then(ok, fail); });
        noteTransport('fetch');
        return text;
      } catch (err) {
        if (err && err.httpStatus) throw err;
        if (!hasGmRequest()) throw err;
      }
    }
    noteTransport('GM_xmlhttpRequest');
    return gmRequest(url, 'text', PAGE_TIMEOUT_MS);
  }

  function hasGmRequest() {
    try { return typeof GM_xmlhttpRequest === 'function'; } catch { return false; }
  }

  // Cookies stay on (anonymous: false) so /fullimg sees the signed-in account.
  function gmRequest(url, kind, ms) {
    if (!hasGmRequest()) return Promise.reject(new Error('GM_xmlhttpRequest is not available'));
    return withDeadline(kind === 'text' ? 'page request' : 'image request', ms, (ok, fail) => {
      const handle = GM_xmlhttpRequest({
        method: 'GET',
        url,
        anonymous: false,
        responseType: kind === 'text' ? undefined : 'arraybuffer',
        headers: kind === 'text' ? { Accept: 'text/html,application/xhtml+xml,*/*' } : { Referer: `${ORIGIN}/` },
        timeout: ms,
        onload: res => {
          if (res.status < 200 || res.status >= 300) {
            fail(httpStatusError(res.status));
            return;
          }
          if (kind === 'text') {
            ok(String(res.responseText || ''));
            return;
          }
          const type = String(res.responseHeaders || '').match(/^content-type:\s*([^\r\n;]+)/im);
          if (type && /^(?:text\/|application\/(?:json|xml|xhtml))/i.test(type[1])) {
            fail(new Error(`server returned ${type[1]}`));
            return;
          }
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

  // GM_download is absent or a silent no-op in several Safari managers, so it
  // gets a deadline and the anchor path picks up whatever it drops.
  async function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    try {
      if (typeof GM_download === 'function') {
        try {
          await withDeadline('save', SAVE_TIMEOUT_MS, (ok, fail) => {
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
          return;
        } catch (err) {
          logLine(`GM_download did not complete (${errorMessage(err)}); saving via the browser instead.`);
        }
      }
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = name.split('/').pop() || 'ehentai_archive.zip';
      anchor.rel = 'noopener';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 120000);
    }
  }

  // --- panel plumbing ------------------------------------------------------

  function setBusy(busy) {
    state.busy = busy;
    ui.go.hidden = busy;
    ui.run.hidden = !busy;
    ui.originals.disabled = busy;
    ui.go.disabled = !galleryFromLocation();
    if (!busy) state.cancel = false;
  }

  function requestStop() {
    if (!state.busy) return;
    state.cancel = true;
    logLine('Stopping; whatever has come so far will be saved.');
  }

  function setProgress(percent) {
    const value = Math.max(0, Math.min(100, Math.round(percent || 0)));
    ui.fill.style.width = `${value}%`;
  }

  function resetLog() {
    ui.log.textContent = '';
  }

  function logLine(text) {
    const line = document.createElement('div');
    line.textContent = text;
    ui.log.appendChild(line);
    ui.log.scrollTop = ui.log.scrollHeight;
    while (ui.log.childElementCount > 200) ui.log.removeChild(ui.log.firstElementChild);
  }

  function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function errorMessage(err) {
    if (!err) return 'unknown error';
    return String(err.message || err);
  }

  if (document.body) init();
  else document.addEventListener('DOMContentLoaded', init, { once: true });
})();
