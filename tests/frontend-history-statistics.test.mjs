import assert from "node:assert/strict";
import test from "node:test";
import { hydrateHistoryStatistics, handleHistoryAction, renderHistoryStatisticsLeaders, openHistoryStatisticsGroup, renderHistoryStatisticsSummary } from "../frontend-src/views/history.js";
import { canUsePanelAction } from "../frontend-src/utils/permissions.js";
import { activePeriodMatches, historyFacetOptions } from "../frontend-src/components/alert-table.js";
import { compactDurationText } from "../frontend-src/utils/formatting.js";
import { refreshHistory } from "../frontend-src/api/alert-manager-api.js";

function panel() {
  const table = { listeners: new Map(), addEventListener(name, callback) { this.listeners.set(name, callback); } };
  const controls = new Map();
  const summary = {};
  const leaders = {};
  const instance = {
    _activeTab: "history", _historyStatisticsOpen: true, isConnected: true,
    _hass: {}, _tabs: () => [], _t: (key, values) => key.startsWith("duration.") ? `${values.count}${({ days: "d", hours: "h", minutes: "m", seconds: "s" })[key.split(".")[1]]}` : key,
    _integrationLabel: (id) => id,
    _historyRuleName: (row) => row.rule_name || row.type,
    _historyDurationText: (value) => `${value}s`,
    _configureSelect: (id, options, value, changed) => { if (!controls.has(id)) controls.set(id, { options, value, changed }); },
    _refreshHistory: () => { instance.requests++; }, requests: 0,
    _refreshHistoryData() {}, _render() {},
    shadowRoot: { querySelector: (selector) => selector === "[data-history-statistics-page]" ? table : selector === "[data-history-statistics-summary]" ? summary : selector === "[data-history-statistics-leaders]" ? leaders : null },
    _history: { statistics: { days: 7, from: "2026-09-01T12:00:00Z", to: "2026-09-08T12:00:00Z", groups: {
      alert: [{ id: "a", name: "<unsafe>", rule_name: "Temperature", occurrences: 2, total_duration_seconds: 60, average_duration_seconds: 30 }],
      entity: [{ id: "sensor.a", name: "Probe", occurrences: 2, total_duration_seconds: 60, average_duration_seconds: 30 }],
    } } },
  };
  return { instance, controls, table, summary, leaders };
}

test("statistics refresh cards in place and reject stale periods", () => {
  const { instance, summary, leaders } = panel();
  hydrateHistoryStatistics(instance.shadowRoot, instance);
  const original = leaders.innerHTML;
  assert.match(original, /Probe/);
  hydrateHistoryStatistics(instance.shadowRoot, instance);
  assert.equal(leaders.innerHTML, original);
  handleHistoryAction.call(instance, "history-statistics-period", { dataset: { days: "30" } });
  assert.equal(instance.requests, 1);
  assert.doesNotMatch(leaders.innerHTML, /Probe/);
  assert.match(leaders.innerHTML, /loading/);
  assert.match(summary.innerHTML, /—/);
  handleHistoryAction.call(instance, "history-statistics-period", { dataset: { days: "30" } });
  handleHistoryAction.call(instance, "history-statistics-period", { dataset: { days: "365" } });
  assert.equal(instance.requests, 1);
  handleHistoryAction.call(instance, "history-statistics-period", { dataset: { days: "7" } });
  assert.equal(instance.requests, 2);
  assert.equal(leaders.innerHTML, original);
});

test("history requests ask for statistics only in the open History statistics view", async () => {
  for (const [tab, open, expected] of [["overview", true, false], ["history", false, false], ["history", true, true]]) {
    const { instance } = panel();
    instance._activeTab = tab;
    instance._historyStatisticsOpen = open;
    instance._historyStatisticsDays = 30;
    let request;
    instance._api = { call: async (message) => { request = message; return { events: [], retention_limit: 100 }; } };
    await refreshHistory.call(instance);
    assert.equal(request.statistics_days, expected ? 30 : undefined);
  }
});

test("new ranking cards use the matching native history facets", () => {
  const { instance } = panel();
  instance._tableState = { history: { filters: {} } };
  instance._selectedHistoryIds = new Set();
  instance._resetTableFilters = () => { instance._tableState.history.filters = {}; };
  for (const [kind, facet] of [["pack", "rule"], ["custom_rule", "rule"], ["profile", "profile"]]) {
    instance._history.statistics.groups[kind] = [{ id: "stable", name: "Name" }];
    openHistoryStatisticsGroup(instance, kind, "stable");
    assert.deepEqual(instance._tableState.history.filters[facet], ["id:stable"]);
  }
});

test("associated profiles have a single occurrence ranking and stable filter options", () => {
  const statistics = { occurrences: 3, groups: { profile: [
    { id: "p1", name: "<Profile>", occurrences: 3 }, { id: "p2", name: "Other", occurrences: 2 },
  ] } };
  const card = renderHistoryStatisticsLeaders({ statistics, kind: "profile", t: (key) => key });
  assert.match(card, /history.statistics.associated/);
  assert.match(card, /&lt;Profile&gt;/);
  assert.equal(card.match(/<ol>/g).length, 1);
  assert.doesNotMatch(card, /total_duration_seconds|history-share/);
  const rows = [{ source: { notifications: { alert: { profiles: { p1: "Same" } }, resolved: { profiles: { p1: "Same", p2: "Same" } } } } }];
  assert.deepEqual(historyFacetOptions(rows, "profile", (key) => key), [
    { value: "id:p1", label: "Same" }, { value: "id:p2", label: "Same" },
  ]);
});

test("mobile history actions share a row when their labels fit and wrap as whole buttons", async () => {
  const { responsiveStyles } = await import("../frontend-src/styles/responsive-styles.js");
  assert.match(responsiveStyles, /:host\(\[narrow\]\) \.history-panel \.history-page-actions \{\s*display: flex;\s*flex-wrap: wrap;/);
  assert.match(responsiveStyles, /\.history-panel \.history-page-actions ha-button[^{]*\{\s*flex: 1 1 auto;[^}]*width: auto;/);
  assert.match(responsiveStyles, /\.history-page-actions ha-button::part\(label\) \{\s*white-space: normal;/);
});

test("statistics toggle returns to occurrences and requests fresh data", async () => {
  const { instance } = panel();
  await handleHistoryAction.call(instance, "toggle-history-statistics");
  assert.equal(instance._historyStatisticsOpen, false);
  assert.equal(instance.requests, 1);
});

test("durations use two significant components without losing full precision elsewhere", () => {
  const { instance } = panel();
  assert.equal(compactDurationText.call(instance, 4 * 86400 + 4 * 3600 + 43 * 60 + 29), "4d 4h");
  assert.equal(compactDurationText.call(instance, 3601), "1h 1s");
  assert.equal(compactDurationText.call(instance, 0), "0s");
  assert.equal(compactDurationText.call(instance, -1), "0s");
  assert.equal(compactDurationText.call(instance, 59.8), "1m");
});

test("summary counts known devices once and shows missing data as pending", () => {
  const args = { t: (key) => key, duration: () => "4d 4h", exactDuration: () => "4d 4h 43m 29s" };
  const html = renderHistoryStatisticsSummary({ ...args, statistics: {
    occurrences: 14, total_duration_seconds: 1,
    groups: { device: [{ id: "d1" }, { id: "" }, { id: "d2" }], entity: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "" }] },
  } });
  assert.match(html, /<dd>14<\/dd>/);
  assert.match(html, /<dd>2<\/dd>/);
  assert.match(html, /<dd>3<\/dd>/);
  assert.match(html, /title="4d 4h 43m 29s">4d 4h/);
  assert.equal((renderHistoryStatisticsSummary({ ...args, statistics: null }).match(/—/g) ?? []).length, 4);
});

test("native active-period filter preserves backend overlap and supports one-sided ranges", () => {
  const from = "2026-09-01T12:00:00Z";
  const to = "2026-09-08T12:00:00Z";
  const earlier = "2026-08-29T12:00:00Z";
  const within = "2026-09-02T12:00:00Z";
  assert.equal(activePeriodMatches(earlier, within, from, to), true);
  assert.equal(activePeriodMatches(earlier, from, from, to), false);
  assert.equal(activePeriodMatches(from, from, from, to), true);
  assert.equal(activePeriodMatches(to, to, from, to), false);
  assert.equal(activePeriodMatches("invalid", within, from, to), false);
  assert.equal(activePeriodMatches(earlier, within, from, ""), true);
  assert.equal(activePeriodMatches(earlier, within, "", to), true);
  assert.equal(activePeriodMatches(earlier, earlier, "", ""), true);
});

test("clicking a ranking clears old filters and sets native facets and active period", () => {
  const { instance, table } = panel();
  instance._tableState = { history: { search: "old search", filters: {} } };
  instance._selectedHistoryIds = new Set(["old"]);
  let reset = false;
  instance._resetTableFilters = () => { reset = true; };
  hydrateHistoryStatistics(instance.shadowRoot, instance);
  handleHistoryAction.call(instance, "history-statistics-leader", { dataset: { kind: "entity", id: "sensor.a" } });
  assert.equal(reset, true);
  assert.equal(instance._tableState.history.search, "");
  assert.equal(instance._selectedHistoryIds.size, 0);
  assert.equal(instance._historyStatisticsOpen, false);
  assert.deepEqual(instance._tableState.history.filters, {
    entity: ["id:sensor.a"], activeFrom: "2026-09-01T12:00:00Z", activeTo: "2026-09-08T12:00:00Z",
  });
});

test("all ranking categories use native stable-identity facets, including missing metadata", () => {
  const { instance } = panel();
  instance._tableState = { history: { filters: {} } };
  instance._selectedHistoryIds = new Set();
  instance._resetTableFilters = () => { instance._tableState.history.filters = {}; };
  for (const [kind, field] of [["entity", "entity_id"], ["device", "device_id"], ["rule", "rule_id"], ["integration", "integration"]]) {
    for (const id of ["stable-id", ""]) {
      instance._history.statistics.groups[kind] = [{ id, name: "Same name" }];
      openHistoryStatisticsGroup(instance, kind, id);
      assert.deepEqual(instance._tableState.history.filters[kind], [`id:${id}`]);
      const options = historyFacetOptions([{ source: { [field]: id } }], kind, () => "Unknown");
      assert.equal(options[0].value, `id:${id}`);
    }
  }
});

test("top fives sort independently without mutating data and escape names", () => {
  const rows = Array.from({ length: 7 }, (_, i) => ({ id: `id${i}`, name: i === 0 ? "<Probe>" : `Probe${i}`, occurrences: i + 1, total_duration_seconds: (7 - i) * 100 }));
  const statistics = { groups: { entity: [{ id: "", occurrences: 999 }, ...rows], device: [], integration: [{ id: "mqtt", occurrences: 1, total_duration_seconds: 10 }] } };
  const before = JSON.stringify(statistics);
  const args = { t: (key) => key, integrationLabel: () => "MQTT", duration: (n) => `${n}s`, exactDuration: (n) => `${n} seconds` };
  const html = renderHistoryStatisticsLeaders({ ...args, statistics });
  assert.equal(JSON.stringify(statistics), before);
  assert.equal(html.match(/data-ranking=/g).length, 2);
  assert.doesNotMatch(html, /MQTT|history.statistics.empty/);
  const lists = [...html.matchAll(/<ol>(.*?)<\/ol>/gs)].map((match) => match[1]);
  assert.equal((lists[0].match(/<li>/g) ?? []).length, 5);
  assert.ok(lists[0].indexOf('data-id="id6"') < lists[0].indexOf('data-id="id5"'));
  assert.doesNotMatch(lists[0], /data-id="id0"/);
  assert.ok(lists[1].indexOf('data-id="id0"') < lists[1].indexOf('data-id="id1"'));
  assert.match(lists[1], /&lt;Probe&gt;/);
  assert.match(lists[1], /700 seconds/);
  assert.match(renderHistoryStatisticsLeaders({ ...args, statistics, kind: "integration" }), /MQTT/);
  assert.match(renderHistoryStatisticsLeaders({ ...args, statistics, kind: "device" }), /history.statistics.empty/);
  assert.doesNotMatch(html, /data-id=""/);
  assert.match(renderHistoryStatisticsLeaders({ ...args, statistics: null }), /loading/);
});

test("statistics cards have no internal scroller or native data table", async () => {
  const { responsiveStyles } = await import("../frontend-src/styles/responsive-styles.js");
  const { settingsStyles } = await import("../frontend-src/styles/settings-styles.js");
  const { renderHistory } = await import("../frontend-src/views/history.js");
  const html = renderHistory({ limit: 100, rows: [], pageMessages: "", statisticsOpen: true, t: (key) => key });
  assert.match(html, /data-history-statistics-page/);
  assert.doesNotMatch(html, /hass-tabs-subpage-data-table|top-header|history-statistics-group/);
  for (const css of [responsiveStyles, settingsStyles]) {
    for (const rule of css.matchAll(/[^{}]*history-statistics[^{}]*\{([^}]*)\}/g)) {
      assert.doesNotMatch(rule[1], /(?:^|[;\s])(?:overflow-y|max-height|height):/);
    }
  }
  assert.match(responsiveStyles, /@container \(max-width: 680px\)[\s\S]*?\[data-history-statistics-leaders\] \{ grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(settingsStyles, /\[data-ranking\] ha-button \{ display: block; width: 100%/);
});

test("desktop statistics center the dashboard and align ranking sections without fixed row heights", async () => {
  const { settingsStyles } = await import("../frontend-src/styles/settings-styles.js");
  const { activityStyles } = await import("../frontend-src/styles/activity-styles.js");
  const { renderHistory } = await import("../frontend-src/views/history.js");
  for (const limit of [100, 0]) {
    const html = renderHistory({ limit, statisticsOpen: true, t: (key) => key });
    assert.match(html, /<section class="am-activity"/);
  }
  assert.match(activityStyles, /\.am-activity\s*\{[^}]*max-width: 1080px;[^}]*margin-inline: auto/);
  assert.match(settingsStyles, /\[data-history-statistics-leaders\] \{\s*display: grid;\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(settingsStyles, /\[data-kind="profile"\] \[data-ranking\] \{ grid-column: 1 \/ -1/);
  assert.match(settingsStyles, /\[data-ranking\] ha-button::part\(base\) \{[^}]*height: auto;/);
  assert.match(settingsStyles, /\.history-statistics-ranking \.history-ranking-switch \{ display: none/);
  const { responsiveStyles } = await import("../frontend-src/styles/responsive-styles.js");
  assert.match(responsiveStyles, /:not\(\[data-kind="profile"\]\) \.history-ranking-switch \{\s*display: grid/);
  assert.match(responsiveStyles, /\[data-metric="occurrences"\] \[data-ranking="total_duration_seconds"\]/);
  assert.match(responsiveStyles, /\[data-metric="total_duration_seconds"\]:not\(\[data-kind="profile"\]\) \[data-ranking="occurrences"\] \{\s*display: none/);
});

test("statistics toolbar precedes the summary and a single selectable Top 5", async () => {
  const { renderHistory } = await import("../frontend-src/views/history.js");
  const html = renderHistory({ limit: 100, statisticsOpen: true, t: (key) => key });
  const toolbar = html.match(/<div class="history-statistics-toolbar">(.*?)<ha-card/s)?.[1];
  assert.match(toolbar, /history.statistics.title/);
  assert.match(toolbar, /history.statistics.back/);
  assert.match(toolbar, /history-statistics-period/);
  assert.ok(toolbar.indexOf("history.statistics.back") < toolbar.indexOf("history-statistics-period"));
  assert.equal(html.match(/data-history-statistics-summary/g).length, 1);
  assert.equal(html.match(/class="history-statistics-ranking"/g).length, 1);
  assert.equal(html.match(/<ha-dropdown-item/g).length, 6);
  assert.match(html, /data-kind="entity" data-metric="occurrences"/);
});

test("each ranking has one loading or empty explanation and contains long names", async () => {
  const { settingsStyles } = await import("../frontend-src/styles/settings-styles.js");
  const t = (key) => key;
  const empty = renderHistoryStatisticsLeaders({ statistics: { groups: {} }, t });
  const loading = renderHistoryStatisticsLeaders({ statistics: null, t });
  assert.equal(empty.match(/history\.statistics\.empty/g).length, 1);
  assert.equal(loading.match(/loading/g).length, 1);
  assert.doesNotMatch(loading, /history\.statistics\.empty/);
  const name = "Long".repeat(90);
  const groups = Object.fromEntries(["entity", "device", "integration", "pack", "custom_rule", "profile"]
    .map((kind) => [kind, [{ id: kind, name, occurrences: 234, total_duration_seconds: 90000 }]]));
  for (const kind of Object.keys(groups)) {
    const html = renderHistoryStatisticsLeaders({ statistics: { groups }, t, kind, integrationLabel: () => name,
      duration: () => "1d 1h", exactDuration: () => "25h" });
    assert.equal(html.split(name).length - 1, kind === "profile" ? 2 : 4);
    assert.equal(html.match(/>234</g).length, 1);
    assert.equal((html.match(/>1d 1h</g) ?? []).length, kind === "profile" ? 0 : 1);
  }
  assert.match(settingsStyles, /\.history-statistics-leader-name\s*\{[^}]*text-overflow: ellipsis/);
  assert.match(settingsStyles, /\.history-statistics-leader-value\s*\{[^}]*flex: none/);
});

test("statistics use the journal's segmented control and update only the pressed state", async () => {
  const { renderHistory } = await import("../frontend-src/views/history.js");
  const { ACTION_ICONS } = await import("../frontend-src/utils/constants.js");
  const { settingsStyles } = await import("../frontend-src/styles/settings-styles.js");
  const html = renderHistory({ limit: 100, statisticsOpen: true, t: (key) => key });
  assert.match(html, /class="am-range history-statistics-period" role="group" aria-label="history.statistics.period"/);
  assert.match(html, /data-action="toggle-history-statistics"[^>]*aria-label="history.statistics.back"/);
  assert.match(settingsStyles, /\.am-range\.history-statistics-period\s*\{[^}]*--am-period-count: 2;/);
  assert.equal(ACTION_ICONS["history-statistics-period"], undefined);
  const buttons = [...html.matchAll(/<ha-button size="s" appearance="plain" aria-pressed="(true|false)" data-action="history-statistics-period" data-days="(\d+)"/g)]
    .map(([, pressed, days]) => ({
      dataset: { days }, pressed,
      setAttribute(name, value) { assert.equal(name, "aria-pressed"); this.pressed = value; },
    }));
  assert.deepEqual(buttons.map((b) => [b.dataset.days, b.pressed]), [["7", "true"], ["30", "false"]]);
  const { instance } = panel();
  instance.shadowRoot.querySelectorAll = () => buttons;
  await handleHistoryAction.call(instance, "history-statistics-period", buttons[1]);
  assert.deepEqual(buttons.map((b) => b.pressed), ["false", "true"]);
});

test("category and metric switches update only local results and work in read-only mode", async () => {
  const { instance, controls, leaders } = panel();
  const buttons = ["occurrences", "total_duration_seconds"].map((metric) => ({
    dataset: { metric }, setAttribute(key, value) { assert.equal(key, "aria-pressed"); this.pressed = value; },
  }));
  const card = { dataset: { kind: "entity", metric: "occurrences" }, querySelectorAll: () => buttons };
  const trigger = {};
  const menu = { querySelector: () => trigger, querySelectorAll: () => [] };
  const original = instance.shadowRoot.querySelector;
  instance.shadowRoot.querySelector = (selector) => selector === ".history-statistics-ranking" ? card
    : selector === "#history-statistics-kind" ? menu : original(selector);
  instance._history.statistics.groups.profile = [{ id: "p", name: "Mobile", occurrences: 2 }];
  hydrateHistoryStatistics(instance.shadowRoot, instance);
  const control = controls.get("history-statistics-kind");
  assert.deepEqual(control.options.map(({ value }) => value), ["entity", "device", "integration", "pack", "custom_rule", "profile"]);
  assert.equal(control.value, "entity");
  assert.equal(canUsePanelAction(true, "history-statistics-metric"), true);
  await handleHistoryAction.call(instance, "history-statistics-metric", buttons[1]);
  assert.deepEqual(buttons.map((button) => button.pressed), ["false", "true"]);
  assert.equal(card.dataset.metric, "total_duration_seconds");
  control.changed("profile");
  assert.equal(card.dataset.kind, "profile");
  assert.equal(trigger.textContent, "history.statistics.category.profile");
  assert.match(leaders.innerHTML, /Mobile/);
  assert.doesNotMatch(leaders.innerHTML, /Probe|total_duration_seconds/);
  await handleHistoryAction.call(instance, "history-statistics-metric", buttons[0]);
  control.changed("unknown");
  assert.equal(instance._historyStatisticsKind, "profile");
  control.changed("entity");
  await handleHistoryAction.call(instance, "history-statistics-metric", { dataset: { metric: "invalid" } });
  assert.equal(instance._historyStatisticsMetric, "total_duration_seconds");
  assert.match(leaders.innerHTML, /Probe/);
  assert.equal(instance.requests, 0);
});

test("bars compare to the leader while each share compares its own top five to the period", () => {
  const entity = [7, 4, 3, 2, 2, 1].map((occurrences, i) => ({
    id: "e" + i, occurrences, total_duration_seconds: i * 10,
  }));
  const statistics = { occurrences: 54, total_duration_seconds: 300, groups: { entity } };
  const args = { statistics, duration: (n) => n + "s", exactDuration: (n) => n + "s",
    t: (key, p) => p ? [key, p.count ?? p.value, p.total].join(" ") : key };
  const html = renderHistoryStatisticsLeaders(args);
  assert.match(html, /width:100%/);
  assert.match(html, /width:57\.14/);
  assert.match(html, /history.statistics.percent 33/);
  assert.match(html, /history.statistics.count_share 18 54/);
  assert.match(html, /history.statistics.percent 50/);
  assert.match(html, /history.statistics.time_share 150s 300s/);
  statistics.total_duration_seconds = 50000;
  assert.match(renderHistoryStatisticsLeaders(args), /&lt; 1/);
  statistics.total_duration_seconds = 0;
  for (const row of entity) row.total_duration_seconds = 0;
  const zeroTime = renderHistoryStatisticsLeaders(args);
  assert.match(zeroTime, /width:0%/);
  assert.doesNotMatch(zeroTime, /NaN|Infinity|history.statistics.time_share/);
});

test("identical names use entity or device areas and fall back to IDs when still ambiguous", () => {
  const entity = ["sensor.a", "sensor.b"].map((id) => ({ id, name: "Vanne", occurrences: 1, total_duration_seconds: 0 }));
  const hass = {
    entities: { "sensor.a": { area_id: "office", device_id: "d", icon: "mdi:radiator" }, "sensor.b": { device_id: "d" } },
    devices: { d: { area_id: "other" } }, areas: { office: { name: "Bureau" }, other: { name: "<Salon>" } },
  };
  const args = { statistics: { groups: { entity } }, hass, t: (key) => key, duration: () => "0s", exactDuration: () => "0s" };
  const html = renderHistoryStatisticsLeaders(args);
  assert.match(html, /Vanne · Bureau/);
  assert.match(html, /Vanne · &lt;Salon&gt;/);
  assert.match(html, /icon="mdi:radiator"/);
  assert.doesNotMatch(html, /<Salon>|Vanne · sensor/);
  hass.devices.d.area_id = "office";
  const duplicate = renderHistoryStatisticsLeaders(args);
  assert.match(duplicate, /Vanne · sensor.a/);
  assert.match(duplicate, /Vanne · sensor.b/);
});
