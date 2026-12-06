/* Settings: options (retired pane)
   renderOptionsUi and its widgets. The pane is gone, so this returns at once;
   the definitions stay together here. */

function renderOptionsUi(sectionTab = MENU_ACTIVE_TAB) {
  // Its element is no longer in the page, so this does nothing.
  return;
}

if (keybindsResetBtn)
  keybindsResetBtn.addEventListener("click", () => resetKeybindsToDefaults());

if (optionsDoneBtn) optionsDoneBtn.addEventListener("click", () => closeMenu());
if (calendarDeleteAllBtn) {
  calendarDeleteAllBtn.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const count = Array.isArray(WS.meta.scoreHistory)
      ? WS.meta.scoreHistory.length
      : 0;
    if (!count) {
      setCalendarStatus("No logs");
      return;
    }
    const ok = await showConfirmDialog(
      `Delete all ${count} score log event${count === 1 ? "" : "s"}?`,
      { okLabel: "Delete", danger: true },
    );
    if (!ok) return;
    WS.meta.scoreHistory = [];
    metaMarkDirty(META_DOC_IDS.scoreHistory);
    renderCalendarUi();
    setCalendarStatus("Saved");
    showStatusMessage("Score history cleared.");
  });
}
if (calendarBodyEl) {
  calendarBodyEl.addEventListener("click", async (e) => {
    const lineBtn =
      e.target && e.target.closest
        ? e.target.closest(
            "button[data-score-history-delete-line-event][data-score-history-delete-line-root]",
          )
        : null;
    if (lineBtn) {
      e.preventDefault();
      e.stopPropagation();
      const id = String(
        lineBtn.getAttribute("data-score-history-delete-line-event") || "",
      );
      const rootPath = String(
        lineBtn.getAttribute("data-score-history-delete-line-root") || "",
      );
      const removed = removeScoreHistoryLineByEventAndRoot(id, rootPath);
      if (removed > 0) {
        metaMarkDirty(META_DOC_IDS.scoreHistory);
        renderCalendarUi();
        setCalendarStatus("Saved");
        showStatusMessage("Score log line deleted.");
      } else {
        setCalendarStatus("No changes");
      }
      return;
    }
    const dayRootBtn =
      e.target && e.target.closest
        ? e.target.closest(
            "button[data-score-history-delete-day-root][data-score-history-delete-day]",
          )
        : null;
    if (dayRootBtn) {
      e.preventDefault();
      e.stopPropagation();
      const dayKey = String(
        dayRootBtn.getAttribute("data-score-history-delete-day") || "",
      );
      const rootPath = String(
        dayRootBtn.getAttribute("data-score-history-delete-day-root") || "",
      );
      const removed = removeScoreHistoryLinesByDateAndRoot(dayKey, rootPath);
      if (removed > 0) {
        metaMarkDirty(META_DOC_IDS.scoreHistory);
        closeScoreHistoryDayMenu();
        renderCalendarUi();
        setCalendarStatus("Saved");
        showStatusMessage("Score log line deleted.");
      } else {
        setCalendarStatus("No changes");
      }
      return;
    }
    const dayCell =
      e.target && e.target.closest
        ? e.target.closest("[data-score-history-day]")
        : null;
    if (dayCell) {
      e.preventDefault();
      e.stopPropagation();
      openScoreHistoryDayMenu(
        String(dayCell.getAttribute("data-score-history-day") || ""),
        dayCell,
      );
      return;
    }
    const eventBtn =
      e.target && e.target.closest
        ? e.target.closest("button[data-score-history-delete-event]")
        : null;
    if (eventBtn) {
      e.preventDefault();
      e.stopPropagation();
      const id = String(
        eventBtn.getAttribute("data-score-history-delete-event") || "",
      );
      const removed = removeScoreHistoryEntryById(id);
      if (removed > 0) {
        metaMarkDirty(META_DOC_IDS.scoreHistory);
        renderCalendarUi();
        setCalendarStatus("Saved");
        showStatusMessage("Score log entry deleted.");
      } else {
        setCalendarStatus("No changes");
      }
      return;
    }
    const dayBtn =
      e.target && e.target.closest
        ? e.target.closest("button[data-score-history-delete-day]")
        : null;
    if (dayBtn) {
      e.preventDefault();
      e.stopPropagation();
      const dayKey = String(
        dayBtn.getAttribute("data-score-history-delete-day") || "",
      );
      if (!dayKey) return;
      const ok = await showConfirmDialog(
        `Delete all score log events on ${scoreHistoryDateLabel(dayKey)}?`,
        { okLabel: "Delete", danger: true },
      );
      if (!ok) return;
      const removed = removeScoreHistoryEntriesByDateKey(dayKey);
      if (removed > 0) {
        metaMarkDirty(META_DOC_IDS.scoreHistory);
        renderCalendarUi();
        setCalendarStatus("Saved");
        showStatusMessage(
          `Deleted ${removed} score log event${removed === 1 ? "" : "s"}.`,
        );
      } else {
        setCalendarStatus("No changes");
      }
    }
  });
}
