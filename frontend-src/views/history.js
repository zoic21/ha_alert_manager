import { activityIcon, activityTool, refreshActivity, renderActivityPanel } from "./alert-activity.js";
import { handleSettingsAction } from "./settings.js";
import { compactDurationText, entityDisplayIcon } from "../utils/formatting.js";
import { esc } from "../utils/escaping.js";
import { liveSignature } from "../components/alert-signature.js";
import { alertAppearance } from "../utils/constants.js";

const HISTORY_RANKINGS = [
  { value: "entity", icon: "shape-outline" },
  { value: "device", icon: "devices" },
  { value: "integration", icon: "puzzle-outline" },
  { value: "pack", icon: "package-variant-closed" },
  { value: "custom_rule", icon: "format-list-checks" },
  { value: "profile", icon: "account-outline" },
];
const HISTORY_METRICS = [
  { value: "occurrences", label: "occurrences", icon: "chart-bar" },
  { value: "total_duration_seconds", label: "cumulative", icon: "clock-outline" },
];

function historyRankingMenu(kind, t) {
  const selected = HISTORY_RANKINGS.find((item) => item.value === kind);
  return `<ha-dropdown id="history-statistics-kind" placement="bottom-end">
    <ha-button slot="trigger" appearance="outlined" size="s" title="${esc(t("history.statistics.group"))}">
      ${activityIcon(selected.icon, "start")}<span>${esc(t(`history.statistics.category.${kind}`))}</span>${activityIcon("chevron-down", "end")}
    </ha-button>
    ${HISTORY_RANKINGS.map(({ value, icon }) => `<ha-dropdown-item value="${value}" aria-current="${value === kind}"${value === kind ? " selected" : ""}>
      ${activityIcon(icon, "icon")}${esc(t(`history.statistics.category.${value}`))}${activityIcon("check", "details")}
    </ha-dropdown-item>`).join("")}
  </ha-dropdown>`;
}

export function refreshHistoryData() {
    if (this._activeTab !== "history") return;
    if (this._historyStatisticsOpen && Number(this._historyConfig?.retention_limit ?? 100) !== 0
      && this.shadowRoot?.querySelector?.("[data-history-statistics-page]")) {
      hydrateHistoryStatistics(this.shadowRoot, this);
      this._refreshUiState();
      return;
    }
    if (!refreshActivity(this, true)) this._render();
}

export function renderHistory(context) {
    const { readOnly = false, limit, t, statisticsOpen = false, statisticsDays = 7 } = context;
    if (limit === 0) {
      return `<section class="am-activity"><ha-card outlined class="history-empty"><div class="empty"><h2>${esc(t("history.disabled_title"))}</h2>${readOnly ? "" : `<p>${esc(t("history.disabled_help"))}</p>`}${readOnly ? "" : `<ha-button appearance="accent" variant="brand" data-action="open-history-settings">${esc(t("history.open_settings"))}</ha-button>`}</div></ha-card></section>`;
    }
    if (!statisticsOpen) return context.renderJournal();
    const { statisticsKind = "entity", statisticsMetric = "occurrences" } = context;
    const title = esc(t("history.statistics.title"));
    return `<section class="am-activity" data-history-statistics-page aria-label="${title}">
      <div class="history-statistics-toolbar">
        <h2>${activityTool("toggle-history-statistics", t("history.statistics.back"), "arrow-left")}${title}</h2>
        <div class="am-range history-statistics-period" role="group" aria-label="${esc(t("history.statistics.period"))}">
          ${[7, 30].map((days) => `<ha-button size="s" appearance="plain" aria-pressed="${days === statisticsDays}" data-action="history-statistics-period" data-days="${days}">${esc(t("history.statistics.short_days", { days }))}</ha-button>`).join("")}
        </div>
      </div>
      <ha-card outlined class="history-statistics-banner" data-history-statistics-summary></ha-card>
      <ha-card outlined class="history-statistics-ranking" data-kind="${statisticsKind}" data-metric="${statisticsMetric}">
        <div class="history-ranking-heading">
          <h2>${esc(t("history.statistics.top"))}</h2>
          ${historyRankingMenu(statisticsKind, t)}
        </div>
        <div class="am-range history-ranking-switch" role="group" aria-label="${esc(t("history.statistics.metric"))}">
          ${HISTORY_METRICS.map(({ value, label, icon }) => `<ha-button size="s" appearance="plain" aria-pressed="${value === statisticsMetric}" data-action="history-statistics-metric" data-metric="${value}">${activityIcon(icon, "start")}${esc(t(`history.statistics.${label}`))}</ha-button>`).join("")}
        </div>
        <div data-history-statistics-leaders aria-live="polite"></div>
      </ha-card>
    </section>`;
}

export function renderHistoryPanel() {
    return renderHistory({
      readOnly: this._readOnly,
      statisticsOpen: this._historyStatisticsOpen,
      statisticsDays: this._historyStatisticsDays ?? 7,
      statisticsKind: this._historyStatisticsKind,
      statisticsMetric: this._historyStatisticsMetric,
      limit: Number(this._historyConfig?.retention_limit ?? this._history?.retention_limit ?? 100),
      renderJournal: () => renderActivityPanel(this, "history"),
      t: (key, replacements) => this._t(key, replacements),
    });
}

export function historyRuleName(event) {
    if (event.type === "coherence") return this._t("coherence.title");
    if (event.rule_name && event.rule_name !== event.type) return event.rule_name;
    const pack = this._packs.find((item) => item.id === event.type);
    return pack ? this._t(`packs.${pack.translation_key}.name`) : (event.rule_name || event.type);
}

export function historyConditionText(event) {
    if (event.condition_key) return this._conditionText(event);
    if (!event.source || !event.operator) return event.condition ?? "";
    const source = this._t(
      (event.source === "attribute" || (event.source === "value" && event.attribute))
        ? "conditions.sources.attribute"
        : (event.source === "attribute_variation" || (event.source === "value_variation" && event.attribute))
        ? "conditions.sources.attribute_variation"
        : ["value_variation", "state_variation", "variation"].includes(event.source)
        ? "conditions.sources.state_variation"
        : "conditions.sources.state",
      { attribute: event.attribute ?? "" },
    );
    const expected = Array.isArray(event.comparison_value)
      ? event.comparison_value.join(" / ")
      : event.comparison_value;
    return `${source} ${this._t(`operators.${event.operator}`)} ${expected ?? ""}${event.unit ? ` ${event.unit}` : ""}`;
}

export async function handleHistoryAction(action, button) {
  if (action === "history-statistics-period") {
    const days = Number(button?.dataset.days);
    if (![7, 30].includes(days) || days === (this._historyStatisticsDays ?? 7)) return true;
    this._historyStatisticsDays = days;
    hydrateHistoryStatistics(this.shadowRoot, this);
    void this._refreshHistory();
    return true;
  }
  if (action === "history-statistics-metric") {
    const metric = button?.dataset.metric;
    const card = this.shadowRoot.querySelector(".history-statistics-ranking");
    if (card && card.dataset.kind !== "profile" && HISTORY_METRICS.some((entry) => entry.value === metric)) {
      this._historyStatisticsMetric = metric;
      card.dataset.metric = metric;
      for (const control of card.querySelectorAll('[data-action="history-statistics-metric"]')) {
        control.setAttribute("aria-pressed", String(control.dataset.metric === metric));
      }
    }
    return true;
  }
  if (action === "history-statistics-leader") {
    openHistoryStatisticsGroup(this, button?.dataset.kind, button?.dataset.id);
    return true;
  }
  if (action === "toggle-history-statistics") {
    this._historyStatisticsOpen = !this._historyStatisticsOpen;
    if (!this._historyStatisticsOpen && !this._activityArchive && this._activityAlertsStale) void this._refreshAlerts();
    this._render();
    void this._refreshHistory();
    return true;
  }
  if (["clear-history", "delete-history", "delete-history-detail"].includes(action)) {
    if (this._busy) return true;
    const fromDetails = action === "delete-history-detail";
    const dialog = fromDetails ? this._alertDetailsDialog : null;
    if (fromDetails && dialog?.alertKind !== "history") return true;
    const deleting = action !== "clear-history";
    const eventIds = (this._history?.events ?? [])
      .filter((event) => fromDetails
        ? event.event_id === dialog.alertId
        : this._selectedHistoryIds.has(event.event_id))
      .map((event) => event.event_id);
    if (deleting && !eventIds.length) return true;
    if (!await this._confirmAction({
      title: this._t(deleting ? "confirmations.delete_title" : "confirmations.clear_history_title"),
      message: deleting
        ? `${this._t("history.delete_confirm", { count: eventIds.length })}\n${this._t("confirmations.delete_detail")}`
        : this._t("settings.history_clear_confirm"),
      action: this._t(deleting ? "buttons.delete" : "settings.history_clear"),
    })) return true;
    const result = await this._call(
      {
        type: deleting ? "alert_manager/history/delete" : "alert_manager/history/clear",
        confirmed: true,
        ...(deleting ? { event_ids: eventIds } : {}),
      },
      fromDetails ? "" : this._t(deleting ? "history.deleted" : "success.history_cleared"),
    );
    if (result) {
      this._history = result;
      if (fromDetails) {
        if (this._alertDetailsDialog === dialog) this._closeAlertDetailsDialog();
        this._pageNotice = { kind: "success", text: this._t("history.deleted") };
      }
      this._selectedHistoryIds.clear();
      this._refreshHistoryData();
      if (this._historyRefreshPromise || this._historyStatisticsOpen) await this._refreshHistory();
    }
    return true;
  }
  if (action === "open-history-settings") {
    this._activeTab = "settings";
    this._notice = null;
    window.history?.pushState?.(null, "", "/alert-manager/settings");
    if (this._narrow) await this._loadNativeBottomSheet();
    this._render();
    await handleSettingsAction.call(this, "open-settings-configuration", { dataset: { configurationId: "general" } });
    return true;
  }
  return false;
}

export function hydrateHistoryStatistics(root, context) {
  if (!root?.querySelector?.("[data-history-statistics-page]")) return;
  const days = context._historyStatisticsDays ?? 7;
  for (const button of root.querySelectorAll?.('[data-action="history-statistics-period"]') ?? []) {
    const selected = Number(button.dataset.days) === days;
    button.setAttribute("aria-pressed", String(selected));
  }
  const statistics = context._history?.statistics;
  const ready = statistics?.days === days;
  const summary = root.querySelector("[data-history-statistics-summary]");
  if (summary) summary.innerHTML = renderHistoryStatisticsSummary({
    statistics: ready ? statistics : null,
    t: (key) => context._t(key),
    duration: (seconds) => compactDurationText.call(context, seconds),
    exactDuration: (seconds) => context._historyDurationText(seconds),
  });
  const kind = context._historyStatisticsKind ?? "entity";
  context._configureSelect("history-statistics-kind", HISTORY_RANKINGS, kind, (value) => {
    const selected = HISTORY_RANKINGS.find((item) => item.value === value);
    if (!selected || value === context._historyStatisticsKind) return;
    context._historyStatisticsKind = value;
    const menu = root.querySelector("#history-statistics-kind");
    menu.querySelector('[slot="trigger"] span').textContent = context._t(`history.statistics.category.${value}`);
    menu.querySelector('[slot="start"]').icon = `mdi:${selected.icon}`;
    for (const item of menu.querySelectorAll("ha-dropdown-item")) {
      item.toggleAttribute("selected", item.value === value);
      item.setAttribute("aria-current", String(item.value === value));
    }
    root.querySelector(".history-statistics-ranking").dataset.kind = value;
    updateHistoryLeaders(root, context);
  });
  updateHistoryLeaders(root, context);
}

function updateHistoryLeaders(root, context) {
  const leaders = root.querySelector("[data-history-statistics-leaders]");
  if (!leaders) return;
  const statistics = context._history?.statistics;
  const markup = renderHistoryStatisticsLeaders({
    statistics: statistics?.days === (context._historyStatisticsDays ?? 7) ? statistics : null,
    kind: context._historyStatisticsKind,
    hass: context._hass,
    t: (key, values) => context._t(key, values),
    integrationLabel: (id) => context._integrationLabel(id),
    ruleLabel: (row) => context._historyRuleName({ ...row, rule_name: row.name }),
    duration: (seconds) => compactDurationText.call(context, seconds),
    exactDuration: (seconds) => context._historyDurationText(seconds),
  });
  // Keep the focused row and native icon instances across unchanged refreshes.
  if (leaders._rankingMarkup !== markup) {
    leaders.innerHTML = markup;
    leaders._rankingMarkup = markup;
  }
  for (const icon of leaders.querySelectorAll?.("ha-state-icon") ?? []) {
    if ("hass" in icon) icon.hass = context._hass;
    icon.stateObj = context._hass.states[icon.dataset.entity];
  }
}

export function renderHistoryStatisticsSummary({ statistics, t, duration, exactDuration }) {
  const devices = statistics?.groups.device?.filter((row) => row.id).length ?? 0;
  const items = [
    ["entities", statistics?.groups.entity?.filter((row) => row.id).length ?? 0],
    ["devices", devices],
    ["cumulative", statistics ? duration(statistics.total_duration_seconds) : "—"],
  ];
  return `<div class="history-total">
    <span class="am-symbol">${activityIcon("bell-ring-outline")}</span>
    <dl><dt>${esc(t("history.statistics.occurrences"))}</dt><dd>${statistics ? esc(statistics.occurrences) : "—"}</dd></dl>
    ${liveSignature(Boolean(statistics?.occurrences))}
  </div>
  <dl>${items.map(([key, value]) => `<div><dt>${esc(t(`history.statistics.${key}`))}</dt><dd${key === "cumulative" && statistics ? ` title="${esc(exactDuration(statistics.total_duration_seconds))}"` : ""}>${statistics ? esc(value) : "—"}</dd></div>`).join("")}</dl>`;
}

export function openHistoryStatisticsGroup(context, kind, id) {
  if (!["alert", "entity", "device", "integration", "rule", "pack", "custom_rule", "profile"].includes(kind)) return;
  const statistics = context._history?.statistics;
  if (statistics?.days !== (context._historyStatisticsDays ?? 7)) return;
  const row = statistics.groups[kind]?.find((item) => String(item.id) === String(id));
  if (!row) return;
  context._resetTableFilters("history");
  const state = context._tableState.history;
  state.search = "";
  const facet = ["pack", "custom_rule"].includes(kind) ? "rule" : kind;
  state.filters[facet] = [kind === "alert" ? row.id : `id:${row.id}`];
  state.filters.activeFrom = statistics.from;
  state.filters.activeTo = statistics.to;
  context._selectedHistoryIds.clear();
  context._historySelectionMode = false;
  context._historyStatisticsOpen = false;
  context._activityArchive = true;
  context._activityLimit = 50;
  context._filterPaneKind = "";
  context._render();
}

function historyLeaderIdentity(kind, row, { hass, integrationLabel, ruleLabel }) {
  const label = kind === "integration" ? integrationLabel?.(row.id)
    : kind === "pack" ? ruleLabel?.(row) : row.name;
  const name = String(label || row.name || row.id);
  const entity = kind === "entity" ? hass?.entities?.[row.id] : null;
  const device = hass?.devices?.[kind === "device" ? row.id : entity?.device_id];
  const areaId = entity?.area_id || device?.area_id || hass?.devices?.[device?.parent_device_id]?.area_id;
  const area = hass?.areas?.[areaId]?.name;
  return { name, area: area && !name.includes(area) ? area : "" };
}

function historyLeaderIcon(kind, row, hass) {
  if (kind === "entity" && hass?.states?.[row.id] && globalThis.customElements?.get("ha-state-icon")) {
    return `<ha-state-icon data-entity="${esc(row.id)}" aria-hidden="true"></ha-state-icon>`;
  }
  const icon = kind === "entity" ? entityDisplayIcon(hass, row.id)
    : kind === "pack" ? alertAppearance(row.type).icon : null;
  return icon ? `<ha-icon icon="${esc(icon)}" aria-hidden="true"></ha-icon>`
    : activityIcon(HISTORY_RANKINGS.find((item) => item.value === kind).icon);
}

function historyRankingShare(ranked, metric, { statistics, t, duration }) {
  const total = statistics[metric];
  if (!(total > 0)) return "";
  const sum = ranked.reduce((value, row) => value + row[metric], 0);
  const share = Math.min(100, 100 * sum / total);
  const percent = share > 0 && share < 1 ? "< 1" : Math.round(share);
  const label = metric === "occurrences"
    ? t(sum === 1 ? "history.statistics.one_share" : "history.statistics.count_share", { count: sum, total })
    : t("history.statistics.time_share", { value: duration(sum), total: duration(total) });
  return `<footer class="history-share">
    <span class="history-share-ring" style="--share:${share}%"><b>${esc(t("history.statistics.percent", { value: percent }))}</b></span>
    <div><strong>${esc(label)}</strong><small>${esc(t("history.statistics.share_detail"))}</small></div>
  </footer>`;
}

export function renderHistoryStatisticsLeaders(context) {
  const { statistics, t, kind = "entity", duration, exactDuration, hass } = context;
  const rows = (statistics?.groups[kind] ?? []).filter((row) => row.id);
  if (!rows.length) return `<p class="am-empty">${esc(t(statistics ? "history.statistics.empty" : "loading"))}</p>`;
  // A single occurrence can be associated with multiple notification profiles.
  const profile = kind === "profile";
  const metrics = profile ? [{ value: "occurrences", label: "associated", icon: "bell-outline" }] : HISTORY_METRICS;
  const rankings = metrics.map(({ value: metric, label, icon }) => {
    const ranked = [...rows].sort((a, b) => b[metric] - a[metric]
      || String(a.id).localeCompare(String(b.id))).slice(0, 5);
    const maximum = ranked[0][metric];
    const names = ranked.map((row) => historyLeaderIdentity(kind, row, context));
    return `<section data-ranking="${metric}">
      <h3>${activityIcon(icon)}${esc(t(`history.statistics.${label}`))}</h3>
      <ol>${ranked.map((row, index) => {
        const { name, area } = names[index];
        const duplicate = names.some((other, i) => i !== index && other.name === name && other.area === area);
        const detail = duplicate ? row.id : area;
        const value = metric === "occurrences" ? row.occurrences : duration(row.total_duration_seconds);
        const exact = metric === "occurrences" ? value : exactDuration(row.total_duration_seconds);
        const width = maximum > 0 ? 100 * row[metric] / maximum : 0;
        const title = `${name}${detail ? " · " + detail : ""} — ${exact}`;
        return `<li><ha-button appearance="plain" data-action="history-statistics-leader" data-kind="${kind}" data-id="${esc(row.id)}" title="${esc(title)}">
          <span class="am-symbol">${historyLeaderIcon(kind, row, hass)}</span>
          <span class="history-ranking-row">
            <span class="history-statistics-leader-name">${esc(name)}${detail ? `<span> · ${esc(detail)}</span>` : ""}</span>
            <span class="history-ranking-bar" aria-hidden="true"><span style="width:${width}%"></span></span>
          </span>
          <span class="history-statistics-leader-value">${esc(value)}</span>${activityIcon("chevron-right")}
        </ha-button></li>`;
      }).join("")}</ol>
      ${profile ? "" : historyRankingShare(ranked, metric, context)}
    </section>`;
  });
  return rankings.join("");
}
