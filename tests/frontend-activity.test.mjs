import assert from "node:assert/strict";
import test from "node:test";
import { activityCardRows, activityGroups, activityIntervals, activityWave, usesActivity } from "../frontend-src/utils/alert-activity.js";
import { handleActivityAction, renderActivityPanel } from "../frontend-src/views/alert-activity.js";
import { canUsePanelAction } from "../frontend-src/utils/permissions.js";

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

test("read-only users can explore the journal and tables but cannot acknowledge from a card", async () => {
  for (const action of ["activity-layout", "activity-status", "activity-details", "activity-search",
    "activity-period", "activity-group", "activity-point", "activity-more"]) {
    assert.equal(canUsePanelAction(true, action), true);
  }
  assert.equal(canUsePanelAction(true, "activity-ack"), false);
  const panel = { _activeTab: "history", _readOnly: true, _render() {} };
  await handleActivityAction.call(panel, "activity-ack", { dataset: { service: "acknowledge", id: "a" } });
  assert.equal(usesActivity(panel), true);
  await handleActivityAction.call(panel, "activity-layout", { dataset: {} });
  assert.equal(usesActivity(panel), false);
  assert.equal(usesActivity({ ...panel, _activeTab: "overview" }), true);
  assert.equal(usesActivity({ ...panel, _historyTable: false, _historyConfig: { retention_limit: 0 } }), false);
  assert.equal(usesActivity({ ...panel, _historyTable: false, _historyStatisticsOpen: true }), false);
});
