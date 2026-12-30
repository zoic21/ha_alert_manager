import { esc } from "../utils/escaping.js";
import { alertAppearance, alertThemeColor } from "../utils/constants.js";
import { activityCardRows, activityGroups, activityIntervals, activityWave, usesActivity } from "../utils/alert-activity.js";

function activityIcon(icon, slot = "") {
  return `<ha-icon icon="mdi:${esc(icon)}" aria-hidden="true"${slot ? ` slot="${slot}"` : ""}></ha-icon>`;
}

function activityTool(action, label, icon, pressed) {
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

function liveSignature(active) {
  const heights = [4,5,7,9,13,17,21,20,18,16,15,17,21,26,31,34,32,28,21,16,12,10,9,10,8,6,4];
  return `<span class="am-bars am-signature" aria-hidden="true">${heights.map((height, i) =>
    `<i style="height:${active ? height : 4}px;transform:translateY(${active ? Math.sin(i / 2.7) * 3 : 0}px)"></i>`).join("")}</span>`;
}

function liveSummary({ alerts, status, t, number, monitoring }) {
  const active = Number(alerts.active_count ?? 0);
  const primary = active
    ? t(active === 1 ? "activity.one_active" : "activity.active", { count: number(active) })
    : t("activity.no_active");
  const tracked = alerts.startup?.in_progress ? t("overview.summary_tracked_calculating")
    : t("activity.tracked", { count: number(alerts.tracked_count ?? 0) });
  const quiet = !active && monitoring && !alerts.startup?.in_progress;
  const control = (key) => `role="button" tabindex="0" data-action="activity-status" data-status="${key}" data-summary="${key}" aria-pressed="${key === status}"`;
  return `<ha-card outlined class="am-live ${active ? "" : quiet ? "am-quiet" : "am-idle"}">
    <div class="am-primary" ${control("active")}>
      <span class="am-symbol">${activityIcon(active ? "bell-ring-outline" : quiet ? "bell-check-outline" : "bell-outline")}</span>
      <span><strong>${esc(primary)}</strong><small title="${esc(t("overview.summary_tracked_help"))}">${esc(tracked)}</small></span>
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

function liveMeasure(row, { t, number, monitoring, remaining, duration }) {
  const start = Date.parse(row.detected);
  const end = Date.parse(row.due);
  if (row.status === "pending" && end > start) {
    return `<div class="am-value"><strong data-due="${esc(row.due)}" data-start="${start}">${esc(monitoring ? remaining(row.due) : t("activity.paused"))}</strong>
      <small>${esc(t("activity.delay", { duration: duration((end - start) / 1000) }))}</small></div>
      <div aria-hidden="true" class="am-meter am-delay"></div>`;
  }
  const threshold = Number(row.source.condition_params?.threshold);
  const level = Number(row.rawValue);
  if (row.alertType === "battery" && row.source.condition_key === "automatic.battery"
      && row.rawValue != null && level >= 0 && level <= 100 && threshold >= 0 && threshold <= 100) {
    return `<div class="am-value"><strong>${esc(number(level))}<small> %</small></strong><small>${esc(t("activity.threshold", { value: number(threshold) }))}</small></div>
      <div class="am-meter am-battery" aria-hidden="true" style="--filled:${level}%;--threshold:${threshold}%"></div>`;
  }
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
  const details = `data-action="activity-details" data-id="${esc(row.id)}" data-kind="overview"`;
  return `<ha-card outlined class="am-card">
    <div role="button" tabindex="0" ${details}>
      <div class="am-row">${activityIdentity(row)}
        <span class="am-badge ${row.status}">${activityIcon(pending ? "timer-sand" : row.acknowledged ? "check-all" : "waveform")}${esc(t(`overview.status_${row.status}`))}</span>
      </div>
      ${liveMeasure(row, context)}
    </div>
    <footer><small>${activityIcon("clock-outline")}${esc(time)}</small>
      ${pending || readOnly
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
  if (!rows.length) return `<div class="am-empty">${esc(t(search ? "activity.no_match" : empty[status] || "activity.quiet"))}</div>`;
  return `<div class="am-cards">${rows.slice(0, limit).map((row) => liveCard(row, context)).join("")}</div>${activityMore(rows.length, limit, t)}`;
}

function liveContent(context) {
  const { status, search, searchOpen, t } = context;
  return `<div data-startup-banner></div>${liveSummary(context)}
    <div class="am-toolbar">
      <h2>${esc(t(status ? `overview.summary_${status}` : "activity.now"))}</h2>
      ${status ? activityTool("activity-status", t("activity.now"), "close") : ""}
      <span class="am-spacer"></span>
      ${activityTool("activity-search", t("table.search"), "magnify", searchOpen)}
      ${activityTool("activity-layout", t("activity.table"), "table-large")}
    </div>
    ${searchOpen ? `<ha-input id="activity-search" type="search" value="${esc(search)}" placeholder="${esc(t("table.search"))}" aria-label="${esc(t("table.search"))}"></ha-input>` : ""}
    <div data-live-list>${liveList(context)}</div>`;
}

function journalRow(group, context) {
  const { t, time, stamp, duration, expanded, now } = context;
  const { row } = group[0];
  const end = Math.max(...group.map((entry) => entry.end));
  const first = group[group.length - 1].start;
  const open = end === Infinity;
  const multiple = group.length > 1;
  const isExpanded = multiple && expanded.has(row.id);
  const trigger = multiple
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
      ${activityIcon(multiple ? isExpanded ? "chevron-up" : "chevron-down" : "chevron-right")}
    </div>
    ${isExpanded ? `<div class="am-children">${group.map((entry) => journalRow([entry], context)).join("")}</div>` : ""}`;
}

function activityJournal(intervals, context) {
  const { day, t, limit } = context;
  const groups = activityGroups(intervals);
  const days = new Map();
  for (const group of groups.slice(0, limit)) {
    const key = day(group[0].start);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(group);
  }
  if (!groups.length) return `<div class="am-empty">${esc(t("activity.no_events"))}</div>`;
  return [...days].map(([label, entries]) => `<h2 class="am-date">${esc(label)}</h2>
    <ha-card outlined class="am-journal">${entries.map((group) => journalRow(group, context)).join("")}</ha-card>`).join("") + activityMore(groups.length, limit, t);
}

function analysisContent(context) {
  const { now, hours, history, live, filter, stamp, time, t, selected, truncated } = context;
  const from = now - hours * 3600000;
  const intervals = activityIntervals(history, live, from, now, filter);
  const open = intervals.filter((entry) => entry.end === Infinity).length;
  const { bars, peak } = activityWave(intervals, from, now);
  const point = selected >= from && selected <= now ? selected : null;
  const visible = point == null ? intervals : intervals.filter(({ start, end }) => start <= point && point < end);
  const sample = (at, count) => t("activity.sample", { time: stamp(at), count });
  const position = point == null ? 100 : (point - from) * 100 / (now - from);
  const marker = point == null ? bars.length - 1 : Math.min(bars.length - 1, Math.floor((point - from + 1) * bars.length / (now - from)));
  const period = t(intervals.length === 1 ? "activity.one_period" : "activity.period", { count: intervals.length });
  return `<div class="am-toolbar am-period">
      <ha-select id="activity-filter" aria-label="${esc(t("activity.all"))}"></ha-select>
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
    <div class="am-toolbar am-journal-tools">
      <h2>${esc(t("activity.journal"))}</h2>
      <span class="am-spacer"></span>
      <ha-button size="s" variant="brand" appearance="plain" data-action="toggle-history-statistics">${activityIcon("chart-box-outline", "start")}${esc(t("history.statistics.title"))}</ha-button>
      ${activityTool("activity-layout", t("activity.archive"), "table-large")}
    </div>
    ${truncated ? `<p class="am-limit">${esc(t("activity.limited"))}</p>` : ""}
    ${point == null ? "" : `<ha-button class="am-point" appearance="outlined" size="s" data-action="activity-point">${esc(sample(point, visible.length))}${activityIcon("close", "end")}</ha-button>`}
    ${activityJournal(visible, context)}`;
}

function activityContext(panel, now = Date.now()) {
  const language = panel._language;
  const format = (options) => new Intl.DateTimeFormat(language, { timeZone: panel._hass?.config?.time_zone, ...options }).format;
  const shortTime = { hour: "2-digit", minute: "2-digit" };
  const full = format({ day: "numeric", month: "short", ...shortTime });
  const hours = panel._activityHours ?? 48;
  const events = panel._activeTab === "history" ? panel._history?.events ?? [] : [];
  // Avoid formatting metadata for the entire archive on every interaction.
  const from = now - hours * 3600000;
  const recent = events.filter((event) => Date.parse(event.resolved_at) > from);
  return {
    t: (key, values) => panel._t(key, values), language,
    stamp: (value) => Number.isFinite(new Date(value).getTime()) ? full(new Date(value)) : "—",
    time: format(shortTime), day: format({ weekday: "long", day: "numeric", month: "long" }),
    number: new Intl.NumberFormat(language).format,
    duration: (seconds) => panel._durationText(seconds, 2),
    remaining: (due) => panel._remaining(due),
    monitoring: panel._monitoringEnabled, readOnly: panel._readOnly, busy: panel._busy,
    alerts: panel._alerts, live: panel._tableRows("overview"),
    history: recent.length ? panel._tableRows("history", recent) : [],
    truncated: events.length >= (panel._historyConfig?.retention_limit ?? 100),
    search: panel._activitySearch ?? "", searchOpen: Boolean(panel._activitySearchOpen),
    status: panel._activityStatus, limit: panel._activityLimit ?? 50,
    hours, filter: panel._activityFilter ?? "all",
    selected: panel._activityPoint, expanded: panel._activityExpanded ?? new Set(), now,
  };
}

export function renderActivityPanel(panel) {
  const context = activityContext(panel);
  const content = panel._activeTab === "overview" ? liveContent(context) : analysisContent(context);
  return `<section class="am-activity" data-activity="${panel._activeTab}">${content}</section>`;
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
  const search = page.querySelector("#activity-search");
  if (search) search.oninput = () => {
    panel._activitySearch = search.value;
    panel._activityLimit = 50;
    page.querySelector("[data-live-list]").innerHTML = liveList(activityContext(panel));
    panel._updateCountdowns();
  };
  const wave = page.querySelector(".am-wave");
  if (!wave) return;
  panel._activitySnapshot = Number(wave.dataset.snapshot);
  hydrateActivityWave(wave, panel);
  panel._configureSelect("activity-filter", ["all", "open", "resolved"].map((value) => ({
    value, label: panel._t(`activity.${value}`),
  })), panel._activityFilter ?? "all", (value) => {
    if (!["all", "open", "resolved"].includes(value) || value === (panel._activityFilter ?? "all")) return;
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
  const focus = root.activeElement;
  const controls = (node) => [...node.querySelectorAll("[tabindex], [data-action], ha-input, ha-select")];
  const focused = focus && page.contains(focus);
  const context = activityContext(panel, advance || panel._activeTab !== "history" ? Date.now() : panel._activitySnapshot);
  const search = page.querySelector("#activity-search");
  page.innerHTML = panel._activeTab === "overview" ? liveContent(context) : analysisContent(context);
  if (search && context.searchOpen) page.querySelector("#activity-search").replaceWith(search);
  hydrateActivity(root, panel);
  if (focused) controls(page).find((element) => element.className === focus.className
    && element.localName === focus.localName && element.id === focus.id
    && ["action", "id", "status", "hours"].every((key) => element.dataset[key] === focus.dataset[key]))?.focus({ preventScroll: true });
  panel._refreshUiState();
  panel._updateCountdowns();
  return true;
}

export async function handleActivityAction(action, button) {
  if (!action?.startsWith("activity-")) return false;
  const { id, kind, status, service, hours, at } = button.dataset;
  if (action === "activity-layout") {
    const history = this._activeTab === "history";
    if (history) this._historyTable = !this._historyTable;
    else this._overviewTable = !this._overviewTable;
    this._render();
    if (history && !this._historyTable && this._activityAlertsStale) void this._refreshAlerts();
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
    if (!expanded.delete(id)) expanded.add(id);
  } else if (action === "activity-more") {
    this._activityLimit = (this._activityLimit ?? 50) + 50;
  } else {
    this._activityLimit = 50;
    if (action === "activity-period" && [6, 24, 48].includes(Number(hours))) {
      this._activityHours = Number(hours);
      this._activityPoint = null;
    } else if (action === "activity-status") {
      this._activityStatus = this._activityStatus === status ? "" : status;
    } else if (action === "activity-search") {
      this._activitySearchOpen = !this._activitySearchOpen;
      this._activitySearch = "";
    } else return false;
  }
  refreshActivity(this);
  if (action === "activity-search") this.shadowRoot.querySelector("#activity-search")?.focus();
  return true;
}
