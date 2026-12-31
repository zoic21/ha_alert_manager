import { restoreListScroll } from "../utils/panel-scroll.js";
import { liveSignature } from "../components/alert-signature.js";
import { renderAlertMeter } from "../components/alert-measure.js";
import { hydrateAlertFilters } from "../components/alert-table.js";
import { esc } from "../utils/escaping.js";
import { alertAppearance, alertThemeColor } from "../utils/constants.js";
import { activityCardRows, activityGroups, activityIntervals, activityWave, usesActivity } from "../utils/alert-activity.js";

export function activityIcon(icon, slot = "") {
  return `<ha-icon icon="mdi:${esc(icon)}" aria-hidden="true"${slot ? ` slot="${slot}"` : ""}></ha-icon>`;
}

export function activityTool(action, label, icon, pressed) {
  return `<ha-icon-button data-action="${action}" title="${esc(label)}" aria-label="${esc(label)}"
    ${pressed == null ? "" : `aria-pressed="${pressed}"`}>${activityIcon(icon)}</ha-icon-button>`;
}

function activitySymbol(row) {
  const appearance = alertAppearance(row.alertType);
  return `<span class="am-symbol" style="--symbol:${esc(alertThemeColor(appearance.color))}"><ha-icon icon="${esc(appearance.icon)}" aria-hidden="true"></ha-icon></span>`;
}

function activityIdentity(row) {
  return `${activitySymbol(row)}<span class="am-identity"><strong>${esc(row.rule)}</strong>
    <small>${esc([...new Set([row.area, row.entityName, row.integrationLabel].filter(Boolean))].join(" · "))}</small></span>`;
}

function liveSummary({ alerts, status, t, number, monitoring }) {
  const active = Number(alerts.active_count ?? 0);
  const primary = active
    ? t(active === 1 ? "activity.one_active" : "activity.active", { count: number(active) })
    : t("activity.no_active");
  const tracked = alerts.startup?.in_progress ? t("overview.summary_tracked_calculating")
    : t("activity.tracked", { count: number(alerts.tracked_count ?? 0) });
  const quiet = !active && monitoring && !alerts.startup?.in_progress;
  const control = (key) => `role="button" tabindex="0" data-action="filter-summary-status" data-status="${key}" data-summary="${key}" aria-pressed="${key === status}"`;
  return `<ha-card outlined class="am-live ${active ? "" : quiet ? "am-quiet" : "am-idle"}">
    <div class="am-primary" ${control("active")}>
      <span class="am-symbol">${activityIcon(active ? "bell-ring-outline" : quiet ? "bell-check-outline" : "bell-outline")}</span>
      <span><strong>${esc(primary)}</strong><small data-summary="tracked" aria-label="${esc(t("overview.summary_tracked"))}" aria-description="${esc(t("overview.summary_tracked_help"))}" title="${esc(t("overview.summary_tracked_help"))}">${esc(tracked)}</small></span>
    </div>
    ${liveSignature(active)}
    <div class="am-count pending" ${control("pending")}>
      ${activityIcon("timer-sand")}<span><strong>${esc(number(alerts.pending_count ?? 0))}</strong><small>${esc(t("overview.status_pending"))}</small></span>
    </div>
    <div class="am-count acknowledged" ${control("acknowledged")}>
      ${activityIcon("check-all")}<span><strong>${esc(number(alerts.acknowledge_count ?? alerts.acknowledge?.length ?? 0))}</strong><small>${esc(t("activity.acknowledged"))}</small></span>
    </div>
  </ha-card>`;
}

function liveMeasure(row, context) {
  const meter = renderAlertMeter(row, context);
  if (meter) return meter;
  const description = row.message || row.condition;
  const value = row.sequenceProgress || (row.value !== "—" ? row.value : "");
  return `<div class="am-value am-text">${value ? `<strong>${esc(value)}</strong>` : ""}
    <small title="${esc(description)}">${esc(description)}</small></div>`;
}

function liveCard(row, context) {
  const { t, readOnly, busy, stamp, monitoring } = context;
  const pending = row.status === "pending";
  const service = row.acknowledged ? "unacknowledge" : "acknowledge";
  const due = pending && row.due && monitoring;
  const when = due ? row.due : row.activated || row.detected;
  const time = due ? t("activity.due", { time: stamp(when) })
    : t("activity.since", { time: stamp(when) });
  const select = context.selecting && !pending;
  const details = select ? `${activitySelection(row, context)} data-id="${esc(row.id)}"` : `data-action="activity-details" data-id="${esc(row.id)}" data-kind="overview"`;
  return `<ha-card outlined class="am-card">
    <div role="button" tabindex="0" ${details}>
      <div class="am-row">${activityIdentity(row)}
        <span class="am-badge ${row.status}">${activityIcon(pending ? "timer-sand" : row.acknowledged ? "check-all" : "waveform")}${esc(t(`overview.status_${row.status}`))}</span>
      </div>
      ${liveMeasure(row, context)}
    </div>
    <footer><small>${activityIcon("clock-outline")}${esc(time)}</small>
      ${select ? `<ha-button size="s" appearance="plain" variant="brand" ${details}>${activityIcon(context.selectedIds.has(row.id) ? "checkbox-marked" : "checkbox-blank-outline", "start")}${esc(t("table.selection.select"))}</ha-button>`
        : pending || readOnly
        ? `<ha-button size="s" appearance="plain" variant="brand" ${details}>${esc(t("activity.details"))}${activityIcon("chevron-right", "end")}</ha-button>`
        : `<ha-button size="s" appearance="plain" variant="brand" data-action="activity-ack" data-service="${service}" data-id="${esc(row.id)}" ${busy ? "disabled" : ""}>${activityIcon(row.acknowledged ? "undo" : "check-all", "start")}${esc(t(`overview.${service}`))}</ha-button>`}
    </footer>
  </ha-card>`;
}

function activityMore(length, limit, t) {
  return length > limit ? `<ha-button appearance="plain" data-action="activity-more">${esc(t("activity.more", { count: length - limit }))}</ha-button>` : "";
}

function liveList(context) {
  const { live, status, search, language, limit, t } = context;
  const rows = activityCardRows(live, status, search, language);
  const empty = { active: "overview.empty_active", pending: "overview.empty_upcoming", acknowledged: "overview.empty_acknowledged" };
  if (!rows.length) return `<div class="am-empty">${esc(t(search || context.filterCount ? "activity.no_match" : empty[status] || "activity.quiet"))}</div>`;
  return `<div class="am-cards">${rows.slice(0, limit).map((row) => liveCard(row, context)).join("")}</div>${activityMore(rows.length, limit, t)}`;
}

function activitySelection(row, context) {
  return `data-action="activity-check" aria-pressed="${context.selectedIds.has(row.id)}"`;
}

function activityToolbar(context, title) {
  const { t, search, kind, archive, readOnly, selecting, selectionActions, filters, filterCount, busy, historyCount } = context;
  const journal = kind === "history" && !archive;
  return `<div class="am-toolbar am-list-tools">
    <h2>${esc(title)}</h2>
    ${kind === "history" ? `<ha-button size="s" variant="brand" appearance="plain" data-action="toggle-history-statistics">${activityIcon("chart-box-outline", "start")}${esc(t("history.statistics.title"))}</ha-button>` : ""}
    <div class="am-search">
      <ha-input-search id="activity-search" appearance="outlined" type="search" value="${esc(search)}" placeholder="${esc(t("activity.search"))}" aria-label="${esc(t("table.search"))}"></ha-input-search>
      ${journal ? "" : activityTool("activity-filters", t("table.filters.title"), "tune", Boolean(filters || filterCount))}
      ${journal || readOnly ? "" : activityTool("activity-selection", t(selecting ? "table.selection.close" : "table.selection.open"), selecting ? "close" : "checkbox-multiple-marked-outline", selecting)}
      ${kind === "history" ? activityTool("activity-archive", t(archive ? "tabs.history" : "activity.archive"), archive ? "arrow-left" : "history") : ""}
    </div>
  </div>
  ${filterCount ? `<ha-button size="s" appearance="plain" data-action="activity-reset">${activityIcon("filter-remove-outline", "start")}${esc(t("table.filters.reset"))} (${filterCount})</ha-button>` : ""}
  ${filters ? `<ha-card outlined class="am-filters">${filters}</ha-card>` : ""}
  ${selecting ? `<div class="am-bulk">${selectionActions}
    ${archive ? `<ha-button appearance="plain" size="s" variant="danger" data-action="clear-history" ${busy || !historyCount ? "disabled" : ""}>${esc(t("settings.history_clear"))}</ha-button>` : ""}
  </div>` : ""}`;
}

function liveContent(context) {
  const { status, t } = context;
  return `<div data-startup-banner></div>${liveSummary(context)}
    ${activityToolbar(context, t(status ? `overview.summary_${status}` : "activity.now"))}
    <div data-activity-list>${liveList(context)}</div>`;
}

function journalRow(group, context) {
  const { t, time, stamp, duration, expanded, now } = context;
  const { row } = group[0];
  const end = Math.max(...group.map((entry) => entry.end));
  const first = group[group.length - 1].start;
  const open = end === Infinity;
  const multiple = group.length > 1;
  const isExpanded = multiple && expanded.has(row.id);
  const select = context.selecting && !multiple;
  const trigger = select ? activitySelection(row, context) : multiple
    ? `data-action="activity-group" aria-expanded="${isExpanded}"`
    : `data-action="activity-details" data-kind="${open ? "overview" : "history"}"`;
  const label = multiple ? t("activity.group", { count: group.length, rule: row.rule }) : "";
  const identity = multiple
    ? `${activitySymbol(row)}<span class="am-identity"><strong>${esc(label)}</strong><small>${esc(row.integrationLabel)}</small></span>`
    : activityIdentity(row);
  return `<div class="am-entry" role="button" tabindex="0" ${trigger} data-id="${esc(row.id)}">
      <small class="am-time" title="${esc(stamp(first))}${open ? "" : ` → ${esc(stamp(end))}`}">${esc(time(first))}${open ? "" : ` → ${esc(time(end))}`}</small>
      ${identity}
      <small class="am-duration">${activityIcon("timer-outline")}${esc(duration(((open ? now : end) - first) / 1000))}</small>
      <span class="am-badge ${open ? "active" : "resolved"}">${activityIcon(open ? "clock-outline" : "check-circle-outline")}${esc(t(open ? "activity.ongoing" : multiple ? "activity.resolved" : "history.resolved"))}</span>
      ${activityIcon(select ? context.selectedIds.has(row.id) ? "checkbox-marked" : "checkbox-blank-outline" : multiple ? isExpanded ? "chevron-up" : "chevron-down" : "chevron-right")}
    </div>
    ${isExpanded ? journalChildren(group, context) : ""}`;
}

function journalChildren(group, context) {
  return `<div class="am-children">${group.map((entry) => journalRow([entry], context)).join("")}</div>`;
}

function journalGroups(intervals, context) {
  const term = context.search.trim().toLocaleLowerCase(context.language);
  const matching = term ? intervals.filter(({ row }) => row.search.includes(term)) : intervals;
  return activityGroups(matching);
}

function activityJournal(intervals, context) {
  const { day, t, limit } = context;
  const groups = journalGroups(intervals, context);
  const days = new Map();
  for (const group of groups.slice(0, limit)) {
    const key = day(group[0].start);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(group);
  }
  if (!groups.length) return `<div class="am-empty">${esc(t(context.search.trim() || context.filterCount ? "activity.no_match" : context.archive ? "history.empty" : "activity.no_events"))}</div>`;
  return [...days].map(([label, entries]) => `<h2 class="am-date">${esc(label)}</h2>
    <ha-card outlined class="am-journal">${entries.map((group) => journalRow(group, context)).join("")}</ha-card>`).join("") + activityMore(groups.length, limit, t);
}

const ACTIVITY_FILTERS = [
  { value: "all", icon: "bell-outline" },
  { value: "open", icon: "clock-outline" },
  { value: "resolved", icon: "check-circle-outline" },
];

function activityFilterMenu(filter, t) {
  const items = ACTIVITY_FILTERS.map(({ value, icon }) => {
    const selected = value === filter;
    return `<ha-dropdown-item value="${value}" aria-current="${selected}"${selected ? " selected" : ""}>
      ${activityIcon(icon, "icon")}${esc(t(`activity.${value}`))}
      ${selected ? activityIcon("check", "details") : ""}
    </ha-dropdown-item>`;
  });
  return `<ha-dropdown id="activity-filter" placement="bottom-start">
    <ha-button slot="trigger" type="button" appearance="plain">${esc(t(`activity.${filter}`))}${activityIcon("chevron-down", "end")}</ha-button>
    ${items.join("")}
  </ha-dropdown>`;
}

function journalIntervals({ history, live, hours, now, archive, filter }) {
  if (archive) return activityIntervals(history, [], -Infinity, now);
  const from = now - hours * 3600000;
  return activityIntervals(history, live, from, now, filter);
}

function atActivityPoint(intervals, point) {
  return point == null ? intervals : intervals.filter(({ start, end }) => start <= point && point < end);
}

function analysisContent(context) {
  const { now, hours, filter, stamp, time, t, selected: point, truncated } = context;
  const from = now - hours * 3600000;
  const intervals = journalIntervals(context);
  if (context.archive) {
    return `${activityToolbar(context, t("history.title"))}
      <div data-activity-list>${activityJournal(intervals, context)}</div>`;
  }
  const open = intervals.filter((entry) => entry.end === Infinity).length;
  const { bars, peak } = activityWave(intervals, from, now);
  const visible = atActivityPoint(intervals, point);
  const sample = (at, count) => t("activity.sample", { time: stamp(at), count });
  const position = point == null ? 100 : (point - from) * 100 / (now - from);
  const marker = point == null ? bars.length - 1 : Math.min(bars.length - 1, Math.floor((point - from + 1) * bars.length / (now - from)));
  const period = t(intervals.length === 1 ? "activity.one_period" : "activity.period", { count: intervals.length });
  return `<div class="am-toolbar am-period">
      ${activityFilterMenu(filter, t)}
      <div class="am-range">${[6, 24, 48].map((h) => `<ha-button size="s" appearance="plain" data-action="activity-period" data-hours="${h}" aria-pressed="${hours === h}">${esc(t("duration.hours", { count: h }))}</ha-button>`).join("")}</div>
    </div>
    <ha-card outlined class="am-analysis">
      <div class="am-row">
        <span class="am-symbol">${activityIcon("history")}</span>
        <span class="am-identity"><strong>${esc(period)}</strong><small>${esc(t("activity.breakdown", { resolved: intervals.length - open, open }))}</small></span>
        ${peak.count ? `<ha-button size="s" appearance="plain" class="am-peak" data-action="activity-point" data-at="${peak.at}" title="${esc(stamp(peak.at))}">${activityIcon("trending-up", "start")}${esc(t("activity.peak", { count: peak.count, time: time(peak.at) }))}</ha-button>` : ""}
      </div>
      <div class="am-bars am-wave" data-snapshot="${now}" role="slider" tabindex="0" aria-label="${esc(t("activity.wave"))}" aria-valuemin="0" aria-valuemax="${bars.length - 1}" aria-valuenow="${marker}" aria-valuetext="${esc(sample(point ?? now, point == null ? open : visible.length))}">
        ${bars.map(({ count, at }, index) => {
          const height = count ? 12 + 65 * Math.sqrt(count / peak.count) : 4;
          const shift = count ? Math.sin(index / 7.5) * 9 + Math.cos(index / 3.8) * 3 : 0;
          return `<i data-at="${at}" data-label="${esc(sample(at, count))}" class="${count ? "" : "am-idle"}" style="height:${height}px;transform:translateY(${shift.toFixed(1)}px)"></i>`;
        }).join("")}
        <span class="am-cursor" style="left:${position}%;--origin:${-position}%"><b>${esc(time(point ?? now))}</b></span>
      </div>
      <div class="am-axis"><span>${esc(stamp(from))}</span><span>${esc(stamp((from + now) / 2))}</span><span>${esc(t("activity.present", { time: time(now) }))}</span></div>
    </ha-card>
    ${activityToolbar(context, t("activity.journal"))}
    ${truncated ? `<p class="am-limit">${esc(t("activity.limited"))}</p>` : ""}
    ${point == null ? "" : `<ha-button class="am-point" appearance="outlined" size="s" data-action="activity-point">${esc(sample(point, visible.length))}${activityIcon("close", "end")}</ha-button>`}
    <div data-activity-list>${activityJournal(visible, context)}</div>`;
}

function activityContext(panel, now = Date.now(), kind = panel._activeTab) {
  const language = panel._language;
  const format = (options) => new Intl.DateTimeFormat(language, { timeZone: panel._hass?.config?.time_zone, ...options }).format;
  const shortTime = { hour: "2-digit", minute: "2-digit" };
  const full = format({ day: "numeric", month: "short", ...shortTime });
  const hours = panel._activityHours ?? 48;
  const archive = kind === "history" && Boolean(panel._activityArchive);
  const state = panel._tableState?.[kind];
  const status = kind === "overview" ? state?.filters.status?.[0] : "";
  const events = kind === "history" ? panel._history?.events ?? [] : [];
  // Avoid formatting metadata for the entire archive on every interaction.
  const from = now - hours * 3600000;
  const recent = archive ? events : events.filter((event) => Date.parse(event.resolved_at) > from);
  const live = archive ? [] : panel._tableRows("overview");
  const history = recent.length ? panel._tableRows("history", recent) : [];
  const source = archive ? history : live;
  const tools = archive || kind === "overview";
  const selecting = tools && !panel._readOnly && (archive ? panel._historySelectionMode : panel._selectionMode);
  const filterCount = tools && state ? panel._filterCount(kind) - (status ? 1 : 0) : 0;
  const rows = filterCount ? panel._filteredTableRows(kind, source, false) : source;
  const selectedIds = archive ? panel._selectedHistoryIds : panel._selectedAlertIds;
  if (selecting && selectedIds.size) {
    const available = new Set((archive ? rows : activityCardRows(rows, status, state.search, language)).map((row) => row.id));
    for (const id of selectedIds) if (!available.has(id)) selectedIds.delete(id);
  }
  return {
    t: (key, values) => panel._t(key, values), language,
    stamp: (value) => Number.isFinite(new Date(value).getTime()) ? full(new Date(value)) : "—",
    time: format(shortTime), day: format({ weekday: "long", day: "numeric", month: "long" }),
    number: new Intl.NumberFormat(language).format,
    duration: (seconds) => panel._durationText(seconds, 2),
    remaining: (due) => panel._remaining(due),
    monitoring: panel._monitoringEnabled, readOnly: panel._readOnly, busy: panel._busy,
    alerts: panel._alerts, live: archive ? [] : rows, history: archive ? rows : history,
    kind, archive, selecting, filterCount, historyCount: events.length,
    filters: tools && panel._filterPaneKind === kind ? panel._renderFilterPane(kind, source, false) : "",
    selectedIds,
    selectionActions: selecting ? panel._renderSelectionActions(kind, source) : "",
    truncated: events.length >= (panel._historyConfig?.retention_limit ?? 100),
    search: state?.search ?? "", status, limit: panel._activityLimit ?? 50,
    hours, filter: panel._activityFilter ?? "all",
    selected: !archive && panel._activityPoint >= from && panel._activityPoint <= now ? panel._activityPoint : null,
    expanded: panel._activityExpanded ?? new Set(), now,
  };
}

export function renderActivityPanel(panel, kind = panel._activeTab) {
  const context = activityContext(panel, Date.now(), kind);
  const content = kind === "overview" ? liveContent(context) : analysisContent(context);
  return `<section class="am-activity" data-activity="${kind}">${content}</section>`;
}

function selectActivityPoint(panel, at) {
  panel._activityPoint = at === panel._activityPoint ? null : at;
  panel._activityLimit = 50;
  refreshActivity(panel);
}

function hydrateActivityWave(wave, panel) {
  const bars = [...wave.querySelectorAll("i[data-at]")];
  const cursor = wave.querySelector(".am-cursor");
  const original = [cursor.style.left, cursor.textContent];
  const indexAt = (event) => {
    const box = wave.getBoundingClientRect();
    return Math.max(0, Math.min(bars.length - 1, Math.floor((event.clientX - box.left) * bars.length / box.width)));
  };
  wave.onpointermove = (event) => {
    const i = indexAt(event);
    const x = (i + 0.5) / bars.length;
    cursor.style.left = `${100 * x}%`;
    cursor.style.setProperty("--align", `${-100 * x}%`);
    cursor.firstElementChild.textContent = bars[i].dataset.label;
  };
  wave.onpointerleave = () => {
    cursor.style.left = original[0];
    cursor.style.removeProperty("--align");
    cursor.firstElementChild.textContent = original[1];
  };
  wave.onclick = (event) => selectActivityPoint(panel, Number(bars[indexAt(event)].dataset.at));
  wave.onkeydown = (event) => {
    const current = Number(wave.getAttribute("aria-valuenow"));
    const target = { ArrowLeft: current - 1, ArrowDown: current - 1, ArrowRight: current + 1,
      ArrowUp: current + 1, Home: 0, End: bars.length - 1 }[event.key];
    if (event.key !== "Escape" && target == null) return;
    event.preventDefault();
    if (target < 0 || target >= bars.length) return;
    const at = event.key === "Escape" ? null : Number(bars[target].dataset.at);
    if (at !== panel._activityPoint) selectActivityPoint(panel, at);
  };
}

export function hydrateActivity(root, panel) {
  const page = root?.querySelector?.("[data-activity]");
  if (!page?.dataset?.activity) return;
  for (const button of page.querySelectorAll("ha-icon-button[aria-label]")) {
    button.label = button.getAttribute("aria-label");
  }
  const filters = page.querySelector(".am-filters");
  if (filters) hydrateAlertFilters(panel, filters, panel._activeTab);
  const search = page.querySelector("#activity-search");
  if (search) {
    const state = panel._tableState[panel._activeTab];
    search.accessibleLabel = panel._t("table.search");
    if (search.value !== state.search) search.value = state.search;
    if (!panel._configuredControls.has(search)) {
      search.addEventListener("wa-clear", () => {
        search.value = "";
        search.oninput();
      });
      panel._configuredControls.add(search);
    }
    // Index the rows once per refresh, not on every keystroke.
    let context;
    let entries;
    search.oninput = () => {
      if (state.search === search.value) return;
      state.search = search.value;
      const selectedIds = panel._activeTab === "history" ? panel._selectedHistoryIds : panel._selectedAlertIds;
      if (selectedIds?.size) {
        selectedIds.clear();
        // Clear bulk actions when their targets may be hidden by the new search.
        page.querySelector(".am-selection-actions")?.replaceChildren();
      }
      panel._activityLimit = 50;
      context ??= activityContext(panel, panel._activitySnapshot ?? Date.now());
      context.search = state.search;
      context.limit = 50;
      const list = page.querySelector("[data-activity-list]");
      if (panel._activeTab === "overview") {
        list.innerHTML = liveList(context);
        panel._updateCountdowns();
      } else {
        entries ??= atActivityPoint(journalIntervals(context), context.selected);
        list.innerHTML = activityJournal(entries, context);
      }
    };
  }
  const wave = page.querySelector(".am-wave");
  panel._activitySnapshot = wave ? Number(wave.dataset.snapshot) : null;
  if (!wave) return;
  hydrateActivityWave(wave, panel);
  panel._configureSelect("activity-filter", ACTIVITY_FILTERS, panel._activityFilter ?? "all", (value) => {
    panel._activityFilter = value;
    selectActivityPoint(panel, null);
  });
}

export function tickActivity(panel) {
  panel._updateCountdowns();
  if (panel._activeTab !== "history" || !usesActivity(panel) || !panel._activitySnapshot
    || Date.now() - panel._activitySnapshot < 60000 || document.hidden) return;
  refreshActivity(panel, true);
}

export function refreshActivity(panel, advance = false) {
  const root = panel.shadowRoot;
  const page = root?.querySelector?.("[data-activity]");
  if (!page?.dataset?.activity || page.dataset.activity !== panel._activeTab || !usesActivity(panel)) return false;
  const focus = root.activeElement?.closest?.("#activity-filter")?.querySelector('[slot="trigger"]') ?? root.activeElement;
  const controls = (node) => [...node.querySelectorAll('[tabindex], [data-action], ha-input-search, #activity-filter [slot="trigger"]')];
  const focused = focus && page.contains(focus);
  const context = activityContext(panel, advance ? Date.now() : panel._activitySnapshot ?? Date.now());
  const search = page.querySelector("#activity-search");
  const scroller = panel._overviewContentScroller?.();
  const top = scroller?.scrollTop;
  page.innerHTML = panel._activeTab === "overview" ? liveContent(context) : analysisContent(context);
  if (search) page.querySelector("#activity-search").replaceWith(search);
  hydrateActivity(root, panel);
  if (focused) controls(page).find((element) => element.className === focus.className
    && element.localName === focus.localName && element.id === focus.id
    && ["action", "id", "status", "hours"].every((key) => element.dataset[key] === focus.dataset[key]))?.focus({ preventScroll: true });
  panel._refreshUiState();
  panel._updateCountdowns();
  restoreListScroll(scroller, top);
  return true;
}

export async function handleActivityAction(action, button) {
  if (!action?.startsWith("activity-")) return false;
  const { id, kind, service, hours, at } = button.dataset;
  const tab = this._activeTab;
  if (action === "activity-archive" && tab === "history") {
    this._activityArchive = !this._activityArchive;
    this._historySelectionMode = false;
    this._selectedHistoryIds.clear();
    this._resetTableFilters(tab);
    this._filterPaneKind = "";
    this._activityPoint = null;
    this._activityLimit = 50;
    refreshActivity(this, true);
    if (!this._activityArchive && this._activityAlertsStale) void this._refreshAlerts();
    return true;
  }
  if (action === "activity-filters" || action === "activity-reset") {
    if (action === "activity-reset") {
      this._resetTableFilters(tab);
      if (tab === "overview") this._tableState.overview.filters.status = ["active"];
      this._activityLimit = 50;
    }
    this._filterPaneKind = action === "activity-filters" && this._filterPaneKind !== tab ? tab : "";
    refreshActivity(this);
    return true;
  }
  if (action === "activity-selection" || action === "activity-check") {
    if (this._readOnly || this._busy) return true;
    const history = tab === "history";
    const ids = history ? this._selectedHistoryIds : this._selectedAlertIds;
    const mode = history ? "_historySelectionMode" : "_selectionMode";
    if (action === "activity-selection") {
      this[mode] = !this[mode];
      ids.clear();
    } else if (this[mode] && !ids.delete(id)) ids.add(id);
    refreshActivity(this);
    return true;
  }
  if (action === "activity-details") {
    const events = kind === "history" ? this._history.events.filter((event) => event.event_id === id) : [];
    const row = this._tableRows(kind, events).find((item) => item.id === id);
    if (row) this._openAlertDetails(kind, row);
    return true;
  }
  if (action === "activity-ack") {
    if (!this._readOnly) await this._updateAlertAcknowledgement(service, id);
    return true;
  }
  if (action === "activity-point") {
    selectActivityPoint(this, at ? Number(at) : null);
    return true;
  }
  if (action === "activity-group") {
    const expanded = this._activityExpanded ??= new Set();
    // Keep the focused header, the wave and the scroll container mounted.
    const opening = button.getAttribute("aria-expanded") !== "true";
    if (opening) {
      const context = activityContext(this, this._activitySnapshot ?? Date.now());
      const entries = atActivityPoint(journalIntervals(context), context.selected);
      const group = journalGroups(entries, context).find(([first]) => first.row.id === id);
      if (!group || group.length < 2) return true;
      button.insertAdjacentHTML("afterend", journalChildren(group, context));
      expanded.add(id);
    } else {
      const children = button.nextElementSibling;
      if (children?.classList.contains("am-children")) children.remove();
      expanded.delete(id);
    }
    button.setAttribute("aria-expanded", String(opening));
    button.lastElementChild.setAttribute("icon", opening ? "mdi:chevron-up" : "mdi:chevron-down");
    return true;
  } else if (action === "activity-more") {
    this._activityLimit = (this._activityLimit ?? 50) + 50;
  } else {
    this._activityLimit = 50;
    if (action === "activity-period" && [6, 24, 48].includes(Number(hours))) {
      this._activityHours = Number(hours);
      this._activityPoint = null;
    } else return false;
  }
  refreshActivity(this);
  return true;
}
