/* Score chart
   The Calendar's second page: a pie of the root's score, one slice for every
   Model whose score is above 0. Drawn for both kinds of menu. */

// Only the root's own folders are slices. A Model's score already holds the
// scores of the Sets inside it, so a Set's slice would count it twice.
const SCORE_CHART_COLORED_SLICES = 8;

// Whether the Calendar submenu is showing the chart instead of the months.
let APP_MENU_CALENDAR_CHART_VIEW = false;
// Whether the cursor is on "Score chart", under the last week of the grid.
let APP_MENU_CALENDAR_CHART_FOCUS = false;

function resetAppMenuScoreChartState() {
  APP_MENU_CALENDAR_CHART_VIEW = false;
  APP_MENU_CALENDAR_CHART_FOCUS = false;
}

function scoreChartData() {
  const all = getVisibleRootFolderScoreRows().filter(
    (row) => !isInternalTrashDirNode(WS.dirByPath.get(String(row.path || ""))),
  );
  const rows = all
    .filter((row) => row.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        String(a.name).localeCompare(String(b.name), undefined, { numeric: true }),
    );
  const positive = rows.reduce((sum, row) => sum + row.score, 0);
  const total = all.reduce((sum, row) => sum + row.score, 0);
  rows.forEach((row, i) => {
    row.index = i;
    row.share = row.score / positive;
    // The largest eight have a colour each; the rest are two greys in turn, so
    // neighbours still part. Every slice is named by its row.
    row.color =
      i < SCORE_CHART_COLORED_SLICES
        ? `var(--score-chart-${i + 1})`
        : `var(--score-chart-rest-${(i % 2) + 1})`;
  });
  return { rows, positive, total, below: total - positive };
}

function formatScoreChartShare(share) {
  const pct = share * 100;
  if (pct < 0.1) return "<0.1%";
  return `${pct < 10 ? Math.round(pct * 10) / 10 : Math.round(pct)}%`;
}

function scoreChartSummaryText(data) {
  const n = data.rows.length;
  const parts = [`Total ${formatAppMenuStatsScore(data.total)}`];
  parts.push(`${n} folder${n === 1 ? "" : "s"} above 0`);
  // Scores below 0 have no slice, so say what the pie leaves out.
  if (data.below < 0)
    parts.push(
      `${formatAppMenuStatsScore(data.positive)} in the pie, ${data.below} below 0`,
    );
  return parts.join(" \u2022 ");
}

function buildScoreChartPieEl(data) {
  const R = 100;
  const at = (turn) => {
    const a = turn * 2 * Math.PI - Math.PI / 2;
    return `${(R * Math.cos(a)).toFixed(3)} ${(R * Math.sin(a)).toFixed(3)}`;
  };
  let from = 0;
  const slices = data.rows.map((row) => {
    const to = from + row.share;
    const d =
      data.rows.length === 1
        ? `M0 ${-R}A${R} ${R} 0 1 1 0 ${R}A${R} ${R} 0 1 1 0 ${-R}Z`
        : `M0 0L${at(from)}A${R} ${R} 0 ${row.share > 0.5 ? 1 : 0} 1 ${at(to)}Z`;
    from = to;
    // A thin slice keeps its colour: the gap narrows with it.
    const gap = data.rows.length === 1 ? 0 : Math.min(1.5, row.share * 2 * Math.PI * R * 0.25);
    return (
      `<path class="scoreChartSlice" data-score-chart-index="${row.index}" d="${d}" ` +
      `style="fill:${row.color};stroke-width:${gap.toFixed(3)}"></path>`
    );
  });
  const el = document.createElement("div");
  el.className = "scoreChartPie";
  el.innerHTML =
    `<svg viewBox="-106 -106 212 212" role="img" aria-label="${escapeHtml(scoreChartSummaryText(data))}">` +
    `${slices.join("")}</svg>`;
  return el;
}

function scoreChartRowHtml(row) {
  return (
    `<span class="scoreChartSwatch" style="background:${row.color}" aria-hidden="true"></span>` +
    `<span class="scoreChartName" title="${escapeHtml(row.path)}">${escapeHtml(row.name || row.path)}</span>` +
    `<span class="scoreChartScore">${escapeHtml(formatAppMenuStatsScore(row.score))}</span>` +
    `<span class="scoreChartShare">${escapeHtml(formatScoreChartShare(row.share))}</span>`
  );
}

// Lights one slice and dims the others; a negative index lights them all.
function lightScoreChartSlice(host, index) {
  const pie = host?.querySelector?.(".scoreChartPie");
  if (!pie) return;
  pie.classList.toggle("scoreChartPicked", index >= 0);
  pie.querySelectorAll(".scoreChartSlice").forEach((slice) => {
    slice.classList.toggle("on", Number(slice.dataset.scoreChartIndex) === index);
  });
}

/* ----- The keyboard menu ----- */

// "Score chart", under the months. Not a button: the grid's own key handler
// drives it, and a button would hand the panel to the option walker.
function buildAppMenuScoreChartLink() {
  const el = document.createElement("div");
  el.className = "appMenuCalendarChartLink";
  el.setAttribute("role", "button");
  el.classList.toggle("on", APP_MENU_CALENDAR_CHART_FOCUS);
  el.innerHTML = `${APP_ICON_SVGS.luChartPie}<span>Score chart</span>`;
  return el;
}

function setAppMenuScoreChartFocus(panel, on) {
  APP_MENU_CALENDAR_CHART_FOCUS = !!on;
  const link = panel.querySelector(":scope > .appMenuCalendarChartLink");
  link?.classList.toggle("on", !!on);
  panel
    .querySelector(":scope > .appMenuCalendar")
    ?.classList.toggle("appMenuCalendarCursorAway", !!on);
  if (on) link?.scrollIntoView({ block: "nearest" });
}

function openAppMenuScoreChart() {
  APP_MENU_CALENDAR_CHART_VIEW = true;
  refreshAppMenuAfterHistoryEdit();
  requestAnimationFrame(() => animateAppMenuLevel(appActionMenuEl, "in"));
}

function buildAppMenuScoreChartSubmenu() {
  const data = scoreChartData();
  const items = [];
  const summary = document.createElement("div");
  summary.className = "scoreChartSummary";
  if (data.rows.length) {
    summary.textContent = scoreChartSummaryText(data);
    items.push(buildScoreChartPieEl(data), summary);
  } else {
    summary.textContent = "No folder has a score above 0 yet.";
    items.push(summary);
  }
  data.rows.forEach((row) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "scoreChartRow";
    btn.dataset.scoreChartIndex = String(row.index);
    btn.dataset.menuStateKey = `score-chart:${row.path}`;
    btn.innerHTML = scoreChartRowHtml(row);
    // View-only, as a Stats row is.
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    items.push(btn);
  });
  const submenu = createDropdownMenuSubmenu("Calendar", items);
  submenu
    ?.querySelector?.(":scope > .dropdownMenuSubmenuPanel")
    ?.classList?.add("appMenuScoreChartPanel", "appMenuLongListPanel");
  return submenu;
}

// The cursor's row lights its slice. On the first row the pie comes back into
// view too, since the cursor never lands on it.
function syncAppMenuScoreChartCursor(btn) {
  const panel = btn?.closest?.(".appMenuScoreChartPanel");
  if (!panel) return;
  const index = Number(btn.dataset.scoreChartIndex);
  lightScoreChartSlice(panel, index);
  if (index === 0) panel.querySelector(".scoreChartPie")?.scrollIntoView({ block: "nearest" });
}

// The key that steps back from the chart to the months.
function handleAppMenuScoreChartKey(menu, action, e) {
  if (!APP_MENU_CALENDAR_CHART_VIEW) return false;
  if (!menu?.querySelector?.(".submenuOpen > .appMenuScoreChartPanel")) return false;
  if (action !== "selectLeft" && action !== "leaveDir") return false;
  if (e && e.repeat) return true;
  APP_MENU_CALENDAR_CHART_VIEW = false;
  returnToAppMenuCalendarGrid();
  return true;
}

/* ----- The mouse panel ----- */

function renderScoreChartInto(body) {
  const data = scoreChartData();
  if (!data.rows.length) {
    body.appendChild(tpEl("div", "tpEmpty", "No folder has a score above 0 yet."));
    return;
  }
  const wrap = tpEl("div", "scoreChartSplit");
  const list = tpCard("tpScroll scoreChartList");
  data.rows.forEach((row) => {
    const el = tpEl("div", "scoreChartRow");
    el.dataset.scoreChartIndex = String(row.index);
    el.innerHTML = scoreChartRowHtml(row);
    list.appendChild(el);
  });
  const pie = buildScoreChartPieEl(data);
  const readout = tpEl("div", "scoreChartReadout");
  const light = (index) => {
    lightScoreChartSlice(wrap, index);
    list.querySelectorAll(".scoreChartRow").forEach((el) => {
      el.classList.toggle("on", Number(el.dataset.scoreChartIndex) === index);
    });
    const row = data.rows[index];
    readout.textContent = "";
    readout.append(
      tpEl("div", "scoreChartReadoutName", row ? row.name : "Total score"),
      tpEl(
        "div",
        "scoreChartReadoutValue",
        row
          ? `${formatAppMenuStatsScore(row.score)} \u2022 ${formatScoreChartShare(row.share)}`
          : formatAppMenuStatsScore(data.total),
      ),
    );
  };
  const indexAt = (target) => {
    const el = target?.closest?.("[data-score-chart-index]");
    return el ? Number(el.dataset.scoreChartIndex) : -1;
  };
  wrap.addEventListener("pointerover", (e) => light(indexAt(e.target)));
  wrap.addEventListener("pointerleave", () => light(-1));
  // A slice pressed brings its row into view, for the long lists.
  pie.addEventListener("click", (e) => {
    const index = indexAt(e.target);
    if (index >= 0) list.children[index]?.scrollIntoView({ block: "nearest" });
  });
  const left = tpEl("div", "scoreChartLeft");
  left.append(pie, readout);
  wrap.append(left, list);
  body.append(wrap, tpEl("div", "tpFootnote", scoreChartSummaryText(data)));
  light(-1);
}
