// ==UserScript==
// @name         PersonalAdBlocker
// @version      3.3.0
// @description  Blocks ads, hides YouTube comments, and keeps Reddit's home on Following
// @author       normal person
// @match        *://simpcity.cr/*
// @match        *://coomer.st/*
// @match        *://kemono.cr/*
// @include      /^https?:\/\/([^\/]+\.)?bunkr\.[a-z0-9-]+(\/|$)/
// @match        *://melkormancin.com/
// @match        *://www.youtube.com/*
// @match        *://www.reddit.com/*
// @match        *://reddit.com/*
// @run-at       document-start
// @grant        GM_addStyle
// @connect      *
// ==/UserScript==

/* ───────── CSS ───────── */
/* .— { display: none !important; }  |.  `// @match        *://melkormancin.com/`     --> */

GM_addStyle(`
.ad-container,
.blockitsowereplaceit,
.prm-wrapper,
.p-footer,
.p-header,
.shareButtons-buttons,
.p-breadcrumbs.p-breadcrumbs--bottom,
.blockMessage.blockMessage--none,
.p-description,
.p-navEl-link.nav-bonga,
.p-navEl-link.nav-dfake,
.p-navEl-link.nav-faze,
.p-navEl-link.nav-tpd,
.ts-outstream-video__video,
#announcement-banner,
.ts-im-container,
#footer,
#footer-about,
.ad-container,
.allow-same-origin.allow-popups.allow-forms.allow-scripts.allow-popups-to-escape-sandbox,
.ts-outstream-video__video,
.ts-outstream-video__video_vertical,
#ad-banner,
.leadimage,
.shortcode-home-header,
[id^="__clb-spot"]

{
    display: none !important;
}
`);

/* ───────── YouTube: hide the comments section ───────── */

(function () {
    'use strict';

    if (!/(^|\.)youtube\.com$/.test(location.hostname)) return;

    const COMMENT_SELECTORS = [
        'ytd-comments',
        '#comments',
    ];

    function hideComments() {
        for (const selector of COMMENT_SELECTORS) {
            document.querySelectorAll(selector).forEach(el => {
                el.style.display = 'none';
            });
        }
    }

    // Run on initial load and whenever the DOM changes (YouTube is an SPA)
    function start() {
        const observer = new MutationObserver(hideComments);
        observer.observe(document.body, { childList: true, subtree: true });
        hideComments();
    }

    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start, { once: true });
})();

/* ───────── Reddit: Home is the Following feed only ─────────
   Reddit's home page has a "For You" / "Following" switch, and the URL is the
   same for both. On the home page this picks Following, then removes the
   switch, so For You can't be reached. The feed stays hidden until Following
   is picked, so For You posts never flash on screen. */

(function () {
    'use strict';

    if (!/(^|\.)reddit\.com$/.test(location.hostname)) return;
    if (/^old\./.test(location.hostname)) return;

    const PENDING = 'pab-reddit-following-pending';
    const GIVE_UP_MS = 5000;

    GM_addStyle(`
        html.${PENDING} main,
        html.${PENDING} shreddit-feed { visibility: hidden !important; }
        [data-pab-hidden-switch] { display: none !important; }
    `);

    const isHome = () => location.pathname === '/' || /^\/(home|best)\/?$/i.test(location.pathname);
    const label = el => (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();

    // Walk the page, including open shadow roots (Reddit uses web components).
    function* walk(root) {
        const stack = [root];
        while (stack.length) {
            const node = stack.pop();
            const kids = node.children || [];
            for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
            if (node.shadowRoot) stack.push(node.shadowRoot);
            if (node.nodeType === 1) yield node;
        }
    }

    const CLICKABLE = 'a,button,[role="tab"],[role="button"],[role="radio"],[role="option"],faceplate-tab,faceplate-tracker';

    function findSwitch() {
        const following = [], forYou = [];
        for (const el of walk(document.documentElement)) {
            if (!el.matches(CLICKABLE)) continue;
            const t = label(el);
            if (t === 'following') following.push(el);
            else if (t === 'for you') forYou.push(el);
        }
        // Pair a Following control with a For You control that shares a close parent.
        for (const f of following) {
            for (const y of forYou) {
                let box = f.parentElement || f.getRootNode().host;
                for (let depth = 0; box && depth < 6; depth++) {
                    if (box.contains(y)) return { following: f, forYou: y, box };
                    box = box.parentElement || (box.getRootNode && box.getRootNode().host);
                }
            }
        }
        return null;
    }

    function isSelected(el) {
        for (const node of [el, el.parentElement]) {
            if (!node) continue;
            for (const a of ['aria-selected', 'aria-current', 'aria-pressed', 'aria-checked']) {
                const v = node.getAttribute(a);
                if (v && v !== 'false') return true;
            }
            if (node.hasAttribute('selected') || node.getAttribute('data-state') === 'active') return true;
        }
        return false;
    }

    let clickedAt = 0;
    let giveUpTimer = 0;

    function done() {
        document.documentElement.classList.remove(PENDING);
        clearTimeout(giveUpTimer);
    }

    function tick() {
        if (!isHome()) { done(); return; }
        const sw = findSwitch();
        if (!sw) return;
        if (!isSelected(sw.following) && Date.now() - clickedAt > 1500) {
            clickedAt = Date.now();
            sw.following.click();
            setTimeout(tick, 300);
            return;
        }
        if (isSelected(sw.following) || clickedAt) {
            sw.box.setAttribute('data-pab-hidden-switch', '');
            done();
        }
    }

    function onNavigate() {
        clickedAt = 0;
        if (isHome()) {
            document.documentElement.classList.add(PENDING);
            clearTimeout(giveUpTimer);
            giveUpTimer = setTimeout(done, GIVE_UP_MS);
        } else {
            done();
        }
        tick();
    }

    // Reddit is a single-page app: notice its in-page navigation too.
    let lastPath = location.pathname;
    for (const m of ['pushState', 'replaceState']) {
        const orig = history[m];
        history[m] = function () {
            const r = orig.apply(this, arguments);
            if (location.pathname !== lastPath) { lastPath = location.pathname; onNavigate(); }
            return r;
        };
    }
    window.addEventListener('popstate', () => { lastPath = location.pathname; onNavigate(); });

    let queued = false;
    new MutationObserver(() => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => { queued = false; tick(); });
    }).observe(document.documentElement, { childList: true, subtree: true });

    onNavigate();
})();
