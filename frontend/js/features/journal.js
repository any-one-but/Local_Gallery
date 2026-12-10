/* Journal
   The daily journal editor. */

function closeScoreHistoryDayMenu() {
  const menu = document.getElementById("scoreHistoryDayMenu");
  if (menu) {
    menu.classList.remove("open", "fixed");
    menu.innerHTML = "";
    menu.style.left = "";
    menu.style.top = "";
  }
  SCORE_HISTORY_DAY_MENU_STATE = null;
}

function closeDailyJournalEditor() {
  const state = DAILY_JOURNAL_STATE;
  const overlay = document.getElementById("dailyJournalOverlay");
  if (overlay) overlay.remove();
  DAILY_JOURNAL_STATE = null;
  if (state && state.backToPanel && typeof openTopPanel === "function")
    setTimeout(() => openTopPanel(state.backToPanel), 0);
  if (state && state.dateKey) {
    flushPendingMetadataSaveNow([META_DOC_IDS.dailyJournals]).catch(() => {});
  }
  // Back to the menu page the journal was opened from, as it was, rebuilt so
  // the Journal list and the calendar's dots show what was just written.
  if (state && state.fromAppMenu && appActionMenuEl) {
    appActionMenuEl.classList.remove("appMenuUnderJournal");
    if (APP_MENU_STATE && appActionMenuEl.classList.contains("open")) {
      refreshAppMenuContents(captureNumberedMenuKeyState(appActionMenuEl));
    }
  }
}

// `fromAppMenu`: opened from History (Journal list or a calendar day). The
// menu is left open and only hidden, so a hunt through entries is open,
// Escape, next row, open -- without the menu closing each time.
function openDailyJournalEditor(dateKey, { fromAppMenu = false, panelSection = null } = {}) {
  const key = normalizeDailyJournalDateKey(dateKey);
  if (!key) return;
  // Opened from a mouse panel (History): Done goes back to it.
  const backToPanel =
    panelSection != null
      ? panelSection
      : typeof topPanelIsOpen === "function" && topPanelIsOpen() && TOP_PANEL.kind === "settings"
        ? TOP_PANEL.section
        : typeof TP_LAST_CLOSED !== "undefined" && performance.now() - TP_LAST_CLOSED.at < 100
          ? TP_LAST_CLOSED.section
          : "";
  closeScoreHistoryDayMenu();
  const keepMenu =
    !!fromAppMenu &&
    !!APP_MENU_STATE &&
    !!appActionMenuEl &&
    appActionMenuEl.classList.contains("open");
  if (keepMenu) appActionMenuEl.classList.add("appMenuUnderJournal");
  else {
    allowMenuClose();
    closeActionMenus();
  }
  const existing = document.getElementById("dailyJournalOverlay");
  if (existing) existing.remove();
  const overlay = document.createElement("div");
  overlay.id = "dailyJournalOverlay";
  overlay.className = "dailyJournalOverlay";
  const chev = (d) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  const isToday = scoreHistoryDayIsToday(key);
  overlay.innerHTML = `
    <section class="dailyJournalDialog" role="dialog" aria-modal="true" aria-label="${escapeHtml(scoreHistoryDateLabel(key))} journal">
      <div class="dailyJournalHeader">
        <div class="dailyJournalNav">
          <button type="button" class="dailyJournalBtn dailyJournalIconBtn" data-journal="prev" title="Day before" aria-label="Day before">${chev("m15 18-6-6 6-6")}</button>
          <button type="button" class="dailyJournalBtn dailyJournalIconBtn" data-journal="next" title="Day after" aria-label="Day after"${isToday ? " disabled" : ""}>${chev("m9 18 6-6-6-6")}</button>
        </div>
        <div class="dailyJournalHeading">
          <div class="dailyJournalKicker">Journal${isToday ? " · Today" : ""}</div>
          <div class="dailyJournalTitle">${escapeHtml(scoreHistoryDateLabel(key))}</div>
        </div>
        <div class="dailyJournalActions">
          ${isToday ? "" : `<button type="button" class="dailyJournalBtn" data-journal="today">Today</button>`}
          <button type="button" class="dailyJournalBtn dailyJournalDone" data-journal="done">Done</button>
        </div>
      </div>
      <textarea class="dailyJournalEditor" spellcheck="true" autocomplete="off" autocapitalize="sentences" placeholder="Write about this day..."></textarea>
      <div class="dailyJournalFooter"><span class="dailyJournalCount"></span><span>Saved as you type</span></div>
    </section>
  `;
  document.body.appendChild(overlay);
  const textarea = overlay.querySelector(".dailyJournalEditor");
  DAILY_JOURNAL_STATE = { dateKey: key, textarea, fromAppMenu: keepMenu, backToPanel };
  if (textarea) {
    textarea.value = metaGetDailyJournal(key);
    const count = overlay.querySelector(".dailyJournalCount");
    const showCount = () => {
      const words = (textarea.value.match(/\S+/g) || []).length;
      if (count) count.textContent = `${words} ${words === 1 ? "word" : "words"}`;
    };
    showCount();
    textarea.addEventListener("input", () => {
      metaSetDailyJournal(key, textarea.value || "");
      showCount();
    });
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    });
  }
  // Worked with the mouse too (Jo, 2026-12-09): the day before and after,
  // Today, Done, and a click outside the page closes it.
  overlay.addEventListener("click", (e) => {
    const btn = e.target.closest?.("[data-journal]");
    if (e.target === overlay || btn) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (e.target === overlay) {
      closeDailyJournalEditor();
      return;
    }
    if (!btn || btn.disabled) return;
    const what = btn.dataset.journal;
    if (what === "done") closeDailyJournalEditor();
    else if (what === "today") openDailyJournalEditor(dailyJournalTodayKey(), { fromAppMenu: keepMenu, panelSection: backToPanel });
    else openDailyJournalEditor(dailyJournalShiftKey(key, what === "prev" ? -1 : 1), { fromAppMenu: keepMenu, panelSection: backToPanel });
  });
}

document.addEventListener(
  "keydown",
  (e) => {
    if (!DAILY_JOURNAL_STATE) return;
    // Fully own the keyboard while the journal is open (stopImmediatePropagation,
    // not just stopPropagation) so the History calendar overlay's own capture
    // listener underneath doesn't double-handle the same Escape and close too.
    e.stopImmediatePropagation();
    if (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      closeDailyJournalEditor();
    }
  },
  true,
);

function dailyJournalTodayKey() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function dailyJournalShiftKey(key, days) {
  const [y, m, d] = String(key).split("-").map(Number);
  const date = new Date(y, m - 1, d + days);
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}
