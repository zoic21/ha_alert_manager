import assert from "node:assert/strict";
import test from "node:test";
import { activityCardRows, activityGroups, activityIntervals, activityWave, usesActivity } from "../frontend-src/utils/alert-activity.js";
import { handleActivityAction, hydrateActivity, renderActivityPanel } from "../frontend-src/views/alert-activity.js";
import { canUsePanelAction } from "../frontend-src/utils/permissions.js";
import { panelStyles } from "../frontend-src/styles/panel-styles.js";
import { dashboardStyles } from "../frontend-src/styles/dashboard-styles.js";
import { activityStyles } from "../frontend-src/styles/activity-styles.js";
import { responsiveStyles } from "../frontend-src/styles/responsive-styles.js";
import { restoreListScroll } from "../frontend-src/utils/panel-scroll.js";

test("expanded history entries use an inset guide without a shaded background", () => {
  assert.match(activityStyles, /\.am-children\s*\{[^}]*border-inline-start:/);
  assert.doesNotMatch(activityStyles, /\.am-children\s*\{[^}]*background/);
});

test("list refresh retries only a clamped scroll position after cards finish rendering", () => {
  const frame = globalThis.requestAnimationFrame;
  const pending = [];
  globalThis.requestAnimationFrame = (callback) => pending.push(callback);
  try {
    let max = 0;
    const scroller = {
      isConnected: true,
      get scrollTop() { return this.y; },
      set scrollTop(value) { this.y = Math.min(value, max); },
    };
    restoreListScroll(scroller, 2244);
    assert.equal(scroller.scrollTop, 0);
    max = 4000;
    pending.shift()();
    assert.equal(scroller.scrollTop, 2244);
    restoreListScroll(scroller, 1100);
    assert.equal(scroller.scrollTop, 1100);
    assert.equal(pending.length, 0);
    max = 0;
    restoreListScroll(scroller, 1100);
    max = 4000;
    scroller.scrollTop = 90;
    pending.shift()();
    assert.equal(scroller.scrollTop, 90);
  } finally {
    if (frame) globalThis.requestAnimationFrame = frame;
    else delete globalThis.requestAnimationFrame;
  }
});

test("live alerts reserve both desktop columns even when a filter leaves a single card", () => {
  assert.match(activityStyles, /\.am-cards\s*\{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(responsiveStyles, /@container \(max-width: 720px\)\s*\{\s*\.am-cards\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
});

test("keyboard focus frames the card or wave and leaves space around journal content", () => {
  assert.doesNotMatch(activityStyles, /\.am-activity\s+:focus-visible/);
  for (const selector of [
    '.am-card:has(> [role="button"]:focus-visible)', ".am-analysis:has(> .am-wave:focus-visible)", ".am-entry:focus-visible",
  ]) {
    const rule = activityStyles.split("}").find((block) => block.includes(selector));
    assert.match(rule, /outline: 2px solid var\(--primary-color\)/, selector);
  }
  assert.match(activityStyles, /\.am-entry\s*\{[^}]*padding: 10px 8px/);
});

test("analysis uses a plain dropdown trigger with the selected scope and retains all three choices", () => {
  for (const filter of ["all", "open", "resolved"]) {
    const markup = renderActivityPanel({
      _activeTab: "history", _activityFilter: filter, _tableRows: () => [], _t: (key) => key,
    });
    assert.doesNotMatch(markup, /<ha-select/);
    assert.match(markup, /<ha-dropdown id="activity-filter" placement="bottom-start">/);
    assert.ok(markup.includes(`slot="trigger" type="button" appearance="plain">activity.${filter}<ha-icon icon="mdi:chevron-down"`));
    assert.deepEqual([...markup.matchAll(/<ha-dropdown-item value="([^"]+)"/g)].map((item) => item[1]), ["all", "open", "resolved"]);
    assert.ok(markup.includes(`value="${filter}" aria-current="true" selected`));
    assert.equal(markup.match(/aria-current="true"/g).length, 1);
  }
});

const instant = (ms) => new Date(ms).toISOString();
const occurrence = (id, start, end, extra = {}) => ({
  id, alertId: id, activated: instant(start), resolved: end == null ? "" : instant(end),
  status: end == null ? "active" : "resolved", integration: "homekit", ruleId: "v",
  alertType: "unavailable", entityName: "Valve", search: "valve", source: {}, ...extra,
});

test("period overlap includes ongoing acknowledged alerts, ignores pending, and deduplicates a delayed live revision", () => {
  const history = [occurrence("outside", 20, 100), occurrence("repeat", 60, 140), occurrence("bad", 200, 190)];
  const live = [
    occurrence("repeat", 60), occurrence("repeat", 150), occurrence("ack", 5, null, { status: "acknowledged" }),
    occurrence("upcoming", 101, null, { status: "pending" }), occurrence("future", 220),
  ];
  const entries = (filter) => activityIntervals(history, live, 100, 200, filter).map(({ start }) => start);
  assert.deepEqual(entries(), [150, 60, 5]);
  assert.deepEqual(entries("open"), [150, 5]);
  assert.deepEqual(entries("resolved"), [60]);
});

test("the wave preserves short spikes and never double-counts a simultaneous close and start", () => {
  const entries = [{ start: 5, end: 104 }, { start: 104, end: 106 }, { start: 105, end: 106 },
    { start: 106, end: Infinity }, { start: 106, end: 106 }];
  const { bars, peak } = activityWave(entries, 100, 2000, 5);
  assert.deepEqual(peak, { at: 105, count: 2 });
  for (const { count, at } of bars) {
    assert.equal(count, entries.filter(({ start, end }) => start <= at && at < end).length);
  }
  assert.equal(activityWave([], 100, 200).peak.count, 0);
  assert.equal(activityWave([{ start: 100, end: 110 }, { start: 110, end: 120 }], 100, 120, 2).peak.count, 1);
  assert.equal(activityWave([{ start: 200, end: Infinity }], 100, 200).peak.at, 200);
});

test("journal combines only occurrences with the same second, integration and rule", () => {
  const events = [occurrence("one", 2000, 7000), occurrence("two", 2100, 5000),
    occurrence("three", 2000, 6000, { integration: "mqtt" }), occurrence("four", 1000, 6000),
    occurrence("five", 2000, 4000, { ruleId: "other" })];
  const groups = activityGroups(activityIntervals(events, [], 0, 8000));
  assert.deepEqual(groups.map((group) => group.map((item) => item.row.id)), [["two", "one"], ["three"], ["five"], ["four"]]);
});

test("live view combines active and pending, keeps acknowledgements accessible and applies search", () => {
  const rows = [occurrence("a", 0), occurrence("b", 0, null, { status: "pending", search: "dimmeur" }),
    occurrence("c", 0, null, { status: "acknowledged" })];
  const visible = (status, term) => activityCardRows(rows, status, term, "fr").map((row) => row.id);
  assert.deepEqual(visible(), ["a", "b"]);
  assert.deepEqual(visible(null, " DIMMEUR "), ["b"]);
  assert.deepEqual(visible("acknowledged"), ["c"]);
  assert.deepEqual(visible("active", "Dimmeur"), []);
});

test("cards escape metadata, show the measured battery threshold and pause pending timers", () => {
  const rows = [occurrence("a", 0, null, {
    rule: "<script>", alertType: "battery", rawValue: 12, source: { condition_key: "automatic.battery", condition_params: { threshold: "15" } },
  }), occurrence("b", 0, null, { status: "pending", detected: instant(0), due: instant(20000) })];
  const panel = {
    _activeTab: "overview", _alerts: { active_count: 1, pending_count: 1 },
    _tableRows: () => rows, _t: (key) => key, _durationText: String, _readOnly: true,
  };
  const markup = renderActivityPanel(panel);
  assert.match(markup, /&lt;script&gt;/);
  assert.match(markup, /--filled:12%;--threshold:15%/);
  assert.match(markup, /activity.paused/);
  assert.doesNotMatch(markup, /activity-ack|<script>|am-wave/);
  assert.match(renderActivityPanel({ ...panel, _readOnly: false }), /data-action="activity-ack"/);
});

test("read-only users can explore both journals but cannot select or acknowledge", async () => {
  for (const action of ["activity-archive", "activity-filters", "activity-details", "activity-reset",
    "activity-period", "activity-group", "activity-point", "activity-more"]) {
    assert.equal(canUsePanelAction(true, action), true, action);
  }
  for (const action of ["activity-selection", "activity-check", "activity-ack"]) {
    assert.equal(canUsePanelAction(true, action), false, action);
  }
  const panel = { _activeTab: "history", _readOnly: true, _selectedHistoryIds: new Set(), _resetTableFilters() {} };
  await handleActivityAction.call(panel, "activity-ack", { dataset: { service: "acknowledge", id: "a" } });
  assert.equal(usesActivity(panel), true);
  await handleActivityAction.call(panel, "activity-archive", { dataset: {} });
  assert.equal(panel._activityArchive, true);
  assert.equal(usesActivity(panel), true);
  assert.equal(usesActivity({ ...panel, _activeTab: "overview" }), true);
  assert.equal(usesActivity({ ...panel, _historyConfig: { retention_limit: 0 } }), false);
  assert.equal(usesActivity({ ...panel, _historyStatisticsOpen: true }), false);
});

for (const kind of ["overview", "history"]) {
  test(`${kind} keeps native search visible and clears without rebuilding the panel`, () => {
    const now = Date.now();
    const rows = [occurrence("valve", now - 9000, now - 8000),
      occurrence("other", now - 5000, now - 3000, { search: "hue", entityName: "Hue" })];
    const state = { search: "hue", filters: {} };
    const panel = {
      _activeTab: kind, _history: { events: rows }, _activityArchive: kind === "history",
      _tableState: { [kind]: state }, _configuredControls: new WeakSet(),
      _alerts: {}, _durationText: String, _filterCount: () => 0, _t: (key) => key,
      _tableRows: () => rows, _updateCountdowns() {}, _readOnly: true,
    };
    const markup = renderActivityPanel(panel);
    assert.match(markup, /<ha-input-search[^>]+appearance="outlined"[^>]+value="hue"/);
    assert.doesNotMatch(markup, /activity-layout|data-action="activity-search"|hass-tabs-subpage-data-table/);
    const search = new EventTarget();
    const list = {};
    const page = {
      dataset: { activity: kind }, querySelectorAll: () => [],
      querySelector: (key) => ({ "#activity-search": search, "[data-activity-list]": list })[key],
    };
    hydrateActivity({ querySelector: () => page }, panel);
    assert.equal(search.value, "hue");
    assert.equal(search.accessibleLabel, "table.search");
    search.value = " VALVE ";
    search.oninput();
    assert.match(list.innerHTML, /data-id="valve"/);
    assert.doesNotMatch(list.innerHTML, /data-id="other"/);
    assert.equal(state.search, " VALVE ");
    search.dispatchEvent(new Event("wa-clear"));
    assert.equal(state.search, "");
    assert.match(list.innerHTML, /data-id="valve"/);
    assert.match(list.innerHTML, /data-id="other"/);
  });
}

test("old occurrences stay searchable when switching from the wave to full history", () => {
  const events = [occurrence("old", 100, 500)];
  const panel = {
    _activeTab: "history", _history: { events }, _tableRows: (kind, rows) => rows ?? [],
    _durationText: String, _t: (key) => key,
  };
  assert.doesNotMatch(renderActivityPanel(panel), /data-id="old"/);
  panel._activityArchive = true;
  const archive = renderActivityPanel(panel);
  assert.match(archive, /data-id="old"/);
  assert.doesNotMatch(archive, /am-wave|hass-tabs-subpage-data-table/);
});

test("journal toggles only the children of the focused group, including in the archive", async () => {
  for (const archive of [false, true]) {
    const events = [1000, 1100].map((start) => ({
      ...occurrence(String(start), start, 5000), resolved_at: instant(5000),
    }));
    const panel = {
      _activeTab: "history", _activityArchive: archive, _activitySnapshot: 8000,
      _history: { events }, _tableRows: (kind, rows) => rows ?? [],
      _durationText: String, _t: (key) => key,
      shadowRoot: { querySelector: () => assert.fail("unexpected full refresh") },
    };
    let html = "";
    const button = {
      dataset: { id: "1100" }, "aria-expanded": "false",
      getAttribute(key) { return this[key]; },
      setAttribute(key, value) { this[key] = value; },
      lastElementChild: { setAttribute(key, value) { this[key] = value; } },
      insertAdjacentHTML(where, value) { assert.equal(where, "afterend"); html = value; },
      nextElementSibling: { classList: { contains: (name) => name === "am-children" }, remove() { html = ""; } },
    };
    await handleActivityAction.call(panel, "activity-group", button);
    assert.equal(button["aria-expanded"], "true");
    assert.equal(button.lastElementChild.icon, "mdi:chevron-up");
    assert.match(html, /data-id="1000"/);
    assert.match(html, /data-id="1100"/);
    await handleActivityAction.call(panel, "activity-group", button);
    assert.equal(button["aria-expanded"], "false");
    assert.equal(button.lastElementChild.icon, "mdi:chevron-down");
    assert.equal(panel._activityExpanded.size, 0);
    assert.equal(html, "");
  }
});

test("the panel and card share coral accents without replacing label and status colors", () => {
  const styles = panelStyles();
  const coral = "color-mix(in srgb, var(--error-color) 76%, var(--primary-text-color))";
  assert.ok(styles.includes(`--coral: ${coral};`));
  assert.ok(dashboardStyles.includes(`outline: 2px solid ${coral};`));
  assert.match(styles, /:host > \*\s*\{[^}]*--primary-color: var\(--coral\)/);
  assert.match(styles, /ha-label \{ --primary-color: var\(--am-theme-primary\)/);
  assert.match(styles, /\.rule-item:not\(\.is-disabled\) > ha-switch[^{}]*::part\(thumb\) \{[^}]*background-color: var\(--coral\)/);
  assert.match(styles, /\.am-badge\.resolved \{ --symbol: var\(--success-color\)/);
  assert.match(styles, /\.am-badge\.acknowledged \{ --symbol: var\(--info-color\)/);
});

test("inline panel labels are centered without the top margin used by form hints", () => {
  const rules = panelStyles().split("}");
  for (const selector of [
    ".am-card footer > small", ".am-entry > small", ".rule-main small.rule-delay",
    ".co-recent > small", '.co-toolbar [role="button"] > small', ".test-heading > small",
  ]) {
    assert.ok(rules.some((rule) => rule.includes(selector) && rule.includes("margin-top: 0;")), selector);
  }
});

test("counter labels lose their top margin only when displayed beside the number", () => {
  const compact = responsiveStyles.split("@container (max-width: 720px)")[1].split("@container")[0];
  assert.match(compact, /\.am-count span\s*\{[^}]*display: flex;/);
  assert.match(compact, /\.am-count span > small\s*\{[^}]*margin-top: 0;/);
  assert.doesNotMatch(activityStyles, /\.am-count span > small\s*\{[^}]*margin-top: 0;/);
});

test("the shared search row can shrink beside all archive tools and mobile captions stay readable", () => {
  assert.match(activityStyles, /\.am-search\s*\{[^}]*min-width: 0;/);
  assert.match(activityStyles, /\.am-search ha-input-search\s*\{[^}]*min-width: 0;/);
  for (const selector of [".am-activity small", ".am-badge"]) {
    const declaration = activityStyles.split(selector + " {")[1].split("}")[0];
    assert.match(declaration, /font-size: var\(--ha-font-size-s,/);
    assert.ok(!responsiveStyles.split("}").some((rule) =>
      rule.includes(selector) && rule.includes("--ha-font-size-xs,")));
  }
});

test("the panel and both dashboard layouts honor the same optional Signature theme", () => {
  for (const styles of [activityStyles, dashboardStyles]) {
    for (const key of ["card-border-radius", "icon-border-radius", "card-border-color", "card-box-shadow", "name-font-size"]) {
      assert.ok(styles.includes(`var(--signature-${key},`), key);
    }
  }
  assert.match(activityStyles, /\.am-activity ha-card\s*\{[^}]*--signature-card-border-radius/);
  assert.match(dashboardStyles, /\.alert-tile, \.band\s*\{[^}]*--signature-card-border-radius/);
  assert.match(dashboardStyles, /\.band \.alert-tile\s*\{[^}]*border: none;[^}]*box-shadow: none;/);
});

test("battery measurements use the theme text while icons keep their alert color", () => {
  assert.match(dashboardStyles, /\.alert-reading\s*\{[^}]*color: var\(--primary-text-color\)/);
  assert.doesNotMatch(dashboardStyles, /\[data-alert-type="battery"\] \.alert-reading/);
  assert.match(dashboardStyles, /\.alert-icon\s*\{[^}]*color: var\(--alert-icon-color\)/);
});

test("HA and Web Awesome use local coral hover fills and all desktop drawers share a border", () => {
  const styles = panelStyles();
  const palette = styles.split(":host > * {")[1].split("}")[0];
  assert.match(palette, /--am-soft: color-mix\(in srgb, var\(--coral\) 10%,/);
  assert.match(palette, /--wa-color-brand-fill-quiet: var\(--am-soft\)/);
  assert.match(palette, /--ha-color-fill-primary-quiet-hover: var\(--am-hover\)/);
  assert.match(palette, /--ha-color-fill-primary-quiet-active: var\(--am-soft\)/);
  assert.match(styles, /ha-card\.side-drawer\s*\{[^}]*border-color: var\(--primary-color/);
  assert.doesNotMatch(styles, /\.side-drawer\.configuration-drawer\s*\{[^}]*border-color:/);
});
