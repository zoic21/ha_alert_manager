import assert from "node:assert/strict";
import test from "node:test";
import { activityStyles } from "../frontend-src/styles/activity-styles.js";
import { coherenceStyles } from "../frontend-src/styles/coherence-styles.js";

globalThis.HTMLElement = class {
  constructor() {
    this.isConnected = true;
  }

  attachShadow() {
    this.shadowRoot = {
      addEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      innerHTML: "",
    };
    return this.shadowRoot;
  }

  dispatchEvent() {
    return true;
  }
};

globalThis.CustomEvent = class {
  constructor(type, options) {
    this.type = type;
    Object.assign(this, options);
  }
};

const fakeDomElement = (tagName) => ({
  tagName: tagName.toUpperCase(),
  attributes: {},
  children: [],
  dataset: {},
  style: { cssText: "" },
  textContent: "",
  setAttribute(name, value) { this.attributes[name] = String(value); },
  append(...children) { this.children.push(...children); },
  addEventListener(name, callback) { this.listeners ??= {}; this.listeners[name] = callback; },
});
globalThis.document = { createElement: fakeDomElement };
globalThis.customElements = {
  _items: new Map(),
  define(name, value) { this._items.set(name, value); },
  get(name) { return this._items.get(name); },
};

const storage = new Map();
globalThis.window = {
  localStorage: {
    getItem(key) { return storage.get(key) ?? null; },
    setItem(key, value) { storage.set(key, value); },
    clear() { storage.clear(); },
  },
};

await import("../frontend-src/alert-manager-panel.js");

const Panel = customElements.get("alert-manager-panel");

const { handleCoherenceAction, renderCoherence } = await import("../frontend-src/views/coherence.js");

test("before the first scan the page offers tools and the report without announcing a clean result", () => {
  const page = renderCoherence({ result: null, t: (key) => key });
  assert.match(page, /coherence.not_scanned/);
  assert.doesNotMatch(page, /coherence.overview.clear|ha-input-search/);
  assert.match(page, /open-coherence-report/);
  assert.match(page, /open-coherence-ignored/);
});

test("rename and deletion shortcuts stay alongside replacement after a scan", () => {
  for (const result of [null, { scanned_at: "today", results: [] }]) {
    const markup = renderCoherence({ result, t: (key) => key });
    assert.match(markup, /co-links[\s\S]*open-entity-renames[\s\S]*open-deleted-entities[\s\S]*open-entity-replacement/);
    assert.match(markup, /am-signature/);
    assert.equal((markup.match(/variant="neutral" appearance="plain"/g) ?? []).length, 3);
  }
});

test("rename drawer loads on demand once, closes while loading and refreshes on reopen", async () => {
  const { handleCoherenceAction } = await import("../frontend-src/views/coherence.js");
  const { AlertManagerApi } = await import("../frontend-src/api/transport.js");
  let resolveLoad;
  let calls = 0;
  const context = {
    _readOnly: false,
    _refreshCoherenceDrawer() {},
    _entityRenamesState: { data: null, loading: false, error: null },
    _render() {},
    _errorText: (error) => error.message,
    _api: new AlertManagerApi(() => ({ callWS(message) {
      assert.deepEqual(message, { type: "alert_manager/coherence/entity_renames/list" });
      calls += 1;
      return new Promise((resolve) => { resolveLoad = resolve; });
    } })),
  };
  const pending = handleCoherenceAction.call(context, "open-entity-renames");
  assert.deepEqual(context._configurationDrawer, { kind: "entity-renames" });
  assert.equal(context._entityRenamesState.loading, true);
  await handleCoherenceAction.call(context, "open-entity-renames");
  assert.equal(calls, 1);
  await handleCoherenceAction.call(context, "close-entity-renames");
  resolveLoad({ renames: [] });
  await pending;
  assert.equal(context._configurationDrawer, null);
  assert.equal(context._entityRenamesState.loading, false);
  const reopened = handleCoherenceAction.call(context, "open-entity-renames");
  assert.equal(calls, 2);
  resolveLoad({ renames: [{ new_entity_id: "sensor.new" }] });
  await reopened;
  assert.equal(context._entityRenamesState.data.renames.length, 1);
  context._api = { entityRenames: async () => { throw new Error("offline"); } };
  await handleCoherenceAction.call(context, "open-entity-renames");
  assert.equal(context._entityRenamesState.error, "offline");
  assert.equal(context._entityRenamesState.loading, false);
  context._readOnly = true;
  context._api = { entityRenames() { assert.fail("Read-only users cannot read coherence history"); } };
  await handleCoherenceAction.call(context, "open-entity-renames");
});

test("rename information icon uses the existing Home Assistant more-info action", async () => {
  const { handleAlertTableAction } = await import("../frontend-src/components/alert-table.js");
  const opened = [];
  const context = {
    _closeAlertDetailsDialog: (callback) => callback(),
    _openMoreInfo: (entityId) => opened.push(entityId),
  };
  const handled = await handleAlertTableAction.call(context, "more-info", {
    dataset: { entityId: "sensor.current" },
  }, { preventDefault() {}, stopPropagation() {} });
  assert.equal(handled, true);
  assert.deepEqual(opened, ["sensor.current"]);
});

test("entity export stays in the overflow menu with a busy guard", () => {
  for (const result of [null, { scanned_at: "today" }]) {
    const markup = renderCoherence({ result, t: (key) => key, entityExportLoading: true });
    assert.match(markup, /<ha-dropdown-item value="export-entities" disabled>/);
    assert.match(markup, /coherence.export.loading/);
  }
});

test("entity export downloads JSON once and releases busy state on success or failure", async () => {
  const { handleCoherenceAction } = await import("../frontend-src/views/coherence.js");
  const { AlertManagerApi } = await import("../frontend-src/api/transport.js");
  const originalDocument = globalThis.document;
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  let resolveExport;
  let calls = 0;
  let downloaded = 0;
  let blob;
  let revoked;
  const link = { click() { downloaded += 1; } };
  const context = {
    _readOnly: false,
    _render() {},
    _refreshCoherenceData() {},
    _t: (key) => key,
    _api: new AlertManagerApi(() => ({
      callWS(message) {
        assert.deepEqual(message, { type: "alert_manager/coherence/entities/export" });
        calls += 1;
        return new Promise((resolve) => { resolveExport = resolve; });
      },
    })),
  };
  try {
    globalThis.document = { createElement(tag) { assert.equal(tag, "a"); return link; } };
    URL.createObjectURL = (value) => { blob = value; return "blob:export"; };
    URL.revokeObjectURL = (value) => { revoked = value; };
    await handleCoherenceAction.call(context, "download-entities");
    assert.equal(calls, 0);
    await handleCoherenceAction.call(context, "export-entities");
    assert.equal(context._entityExportOpen, true);
    assert.equal(calls, 0);
    await handleCoherenceAction.call(context, "close-entity-export");
    assert.equal(context._entityExportOpen, false);
    assert.equal(calls, 0);
    await handleCoherenceAction.call(context, "export-entities");
    const pending = handleCoherenceAction.call(context, "download-entities");
    assert.equal(context._entityExportOpen, false);
    assert.equal(context._entityExportLoading, true);
    await handleCoherenceAction.call(context, "download-entities");
    assert.equal(calls, 1);
    const content = '{"attributes":{"friendly_name":"<salon>"}}';
    resolveExport({ content, filename: "entities.json", content_type: "application/json;charset=utf-8" });
    await pending;
    assert.equal(context._entityExportLoading, false);
    assert.equal(downloaded, 1);
    assert.equal(link.download, "entities.json");
    assert.equal(blob.type, "application/json;charset=utf-8");
    assert.equal(await blob.text(), content);
    assert.equal(revoked, "blob:export");
    const attribute = "sensor.test → sample";
    context._api = { exportEntities: async () => { throw { code: "entity_export_failed", message: attribute }; } };
    context._t = (key, params) => [key, params?.attribute].filter(Boolean).join(" ");
    await handleCoherenceAction.call(context, "export-entities");
    await handleCoherenceAction.call(context, "download-entities");
    assert.deepEqual(context._pageNotice, { kind: "error", text: `coherence.export.attribute_error ${attribute}` });
    context._api = { exportEntities: async () => { throw new Error("offline"); } };
    await handleCoherenceAction.call(context, "export-entities");
    await handleCoherenceAction.call(context, "download-entities");
    assert.equal(context._entityExportLoading, false);
    assert.deepEqual(context._pageNotice, { kind: "error", text: "coherence.export.error" });
    assert.equal(downloaded, 1);
    context._readOnly = true;
    context._api = { exportEntities() { assert.fail("Read-only users cannot export"); } };
    await handleCoherenceAction.call(context, "export-entities");
    assert.equal(context._entityExportOpen, false);
    context._entityExportOpen = true;
    await handleCoherenceAction.call(context, "download-entities");
  } finally {
    globalThis.document = originalDocument;
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
});

test("entity export warning is escaped and shown before download with or without a scan", async () => {
  const { renderCoherence, hydrateEntityExport } = await import("../frontend-src/views/coherence.js");
  for (const result of [null, { results: [] }]) {
    const markup = renderCoherence({
      result,
      entityExportOpen: true,
      t: (key) => key === "coherence.export.warning" ? "Review <private> data" : key,
    });
    assert.match(markup, /<ha-dialog id="entity-export-dialog"/);
    assert.match(markup, /aria-describedby="entity-export-warning"/);
    assert.match(markup, /alert-type="warning">Review &lt;private&gt; data/);
    assert.match(markup, /data-action="download-entities"/);
    assert.match(markup, /data-action="close-entity-export"/);
  }
  const dialog = fakeDomElement("ha-dialog");
  const context = { _entityExportOpen: true, _hass: {}, _render() {} };
  const root = { querySelector: () => dialog };
  hydrateEntityExport(root, context);
  assert.equal(dialog.open, true);
  assert.equal(dialog.hass, context._hass);
  assert.equal(dialog.escapeKeyAction, "close");
  const closed = dialog.listeners.closed;
  hydrateEntityExport(root, context);
  assert.equal(dialog.listeners.closed, closed);
  closed();
  assert.equal(context._entityExportOpen, false);
});

const coherenceResult = () => ({
  results: [{
    entity_id: "sensor.missing_entity",
    source_type: "automation",
    source_name: "Thermostat : bureau",
    file: "automations.yaml",
    line: 42,
    link: { type: "navigate", path: "/config/automation/edit/123" },
  }],
  missing_count: 1,
  files_scanned: 4,
  files_skipped: 0,
  references_checked: 12,
  duration_ms: 8,
  scanned_at: "2026-08-28T12:00:00+00:00",
});

function coherencePanel() {
  const panel = new Panel();
  panel._activeTab = "coherence";
  panel._hass = { user: { is_admin: true }, states: { "sensor.new": { attributes: { friendly_name: "New <name>" } } } };
  panel._t = (key, values) => key + (values?.count === undefined ? "" : " " + values.count);
  panel._coherence = coherenceResult();
  panel._coherence.scanned_at = "now";
  panel._refreshCoherenceDrawer = () => {};
  const old = panel._coherence.results[0];
  Object.assign(old, { correction_target: "sensor.new", replacement_available: true });
  panel._coherence.results.push(
    { ...old, file: "scripts.yaml", line: 12, source_name: "Heating" },
    { ...old, file: "notes.yaml", correction_target: null, replacement_available: false },
    { ...old, entity_id: "light.old", correction_target: "light.new" },
    { ...old, entity_id: "switch.old", correction_target: null, deleted_at: "yesterday", name: "Garage" },
    { reference: "sensor.missing_entity", reference_type: "service", file: "other.yaml", line: 3, source_type: "script", link: old.link },
  );
  return panel;
}

test("grouping separates kinds, folds all sources into one proposal and escapes display names", () => {
  const panel = coherencePanel();
  const page = panel._renderCoherence();
  assert.match(page, /coherence.overview.issues 4/);
  assert.equal((page.match(/class="co-proposal"/g) ?? []).length, 2);
  assert.match(page, /New &lt;name&gt;/);
  assert.match(page, /coherence.overview.uses 3 · coherence.overview.files 3/);
  assert.match(page, /coherence.overview.deleted/);
  assert.match(page, /coherence.missing.service/);
  assert.match(page, /coherence-search/);
  assert.doesNotMatch(page, /data-table/);
});

test("coherence review rows center the reason and usage count without the form hint margin", () => {
  assert.match(coherenceStyles, /\.am-coherence \.co-review\s*\{[^}]*align-items: center;/);
  assert.match(coherenceStyles, /\.co-review > small\s*\{[^}]*margin-top: 0;/);
});

test("search only refreshes the group list, and bulk preview only uses editable rows of matching groups", async () => {
  const panel = coherencePanel();
  const list = {};
  const search = { addEventListener(event, callback) { this[event] = callback; } };
  const page = { querySelector: (key) => key === "#coherence-search" ? search : key === "[data-coherence-list]" ? list : null };
  panel.shadowRoot.querySelector = (key) => key === "[data-coherence-page]" ? page : null;
  panel._render = () => assert.fail("Search must keep focus");
  panel._hydrateCoherence();
  search.value = "HEATING";
  search.oninput();
  assert.match(list.innerHTML, /sensor.new/);
  assert.doesNotMatch(list.innerHTML, /light.new/);
  let request;
  panel._api.previewCoherenceCorrections = async (stamp, ids) => {
    request = [stamp, ids];
    return { replacements: [{ id: "change", old_entity_id: "sensor.missing_entity", new_entity_id: "sensor.new" }] };
  };
  await handleCoherenceAction.call(panel, "review-coherence", { dataset: { scan: "stale" } });
  assert.equal(request, undefined);
  await handleCoherenceAction.call(panel, "review-coherence", { dataset: { scan: "now" } });
  assert.deepEqual(request, ["now", [0, 1]]);
  assert.equal(panel._entityReplacement.findings.length, 3);
  assert.match(panel._renderCoherence(), /coherence.overview.manual[\s\S]*notes.yaml/);
  search["wa-clear"]();
  assert.match(list.innerHTML, /light.new/);
});

test("manual choice pre-fills only the missing entity and respects a source-only detail", async () => {
  const panel = coherencePanel();
  const open = (rowIndex) => handleCoherenceAction.call(panel, "open-coherence-group", { dataset: { rowIndex, scan: "now" } });
  await open(4);
  assert.equal(panel._entityReplacement.old_entity_id, "switch.old");
  assert.match(panel._renderCoherence(), /data-replacement-field="new_entity_id"/);
  assert.match(panel._renderCoherence(), /ignore-coherence-entity/);
  await open(5);
  assert.equal(panel._entityReplacement.detailOnly, true);
  assert.doesNotMatch(panel._renderCoherence(), /data-replacement-field|ignore-coherence-entity/);
  let navigated;
  panel._navigate = (path) => { navigated = path; };
  await handleCoherenceAction.call(panel, "open-coherence-source", { dataset: { rowIndex: 5 } });
  assert.equal(navigated, "/config/automation/edit/123");
  assert.equal(panel._entityReplacement, null);
  panel._hass.user.is_admin = false;
  await open(0);
  assert.equal(panel._entityReplacement, null);
});

test("trigger IDs stay scoped to each automation even if their text is identical", () => {
  const panel = coherencePanel();
  panel._coherence.results = ["first", "second"].map((source_name) => ({
    source_name, source_type: "automation", reference_type: "trigger_id", reference: "missing", file: "automations.yaml", line: 4,
  }));
  assert.match(panel._renderCoherence(), /coherence.overview.issues 2/);
});

test("the coherence banner keeps the shared coral accent and identifies each scan state by icon and text", () => {
  const panel = coherencePanel();
  const clear = { scanned_at: new Date().toISOString(), results: [] };
  assert.match(activityStyles, /\.am-activity\s*\{[^}]*--symbol: var\(--coral\)/);
  assert.doesNotMatch(coherenceStyles, /\.co-banner\s*\{[^}]*--(?:symbol|primary-color):/);
  for (const [result, loading, icon, title] of [
    [null, false, "magnify", "coherence.title"],
    [clear, true, "refresh", "coherence.scanning"],
    [panel._coherence, false, "link-variant-off", "coherence.overview.issues"],
    [{ ...clear, files_skipped: 1 }, false, "alert-outline", "coherence.overview.partial"],
    [clear, false, "check-circle-outline", "coherence.overview.clear"],
  ]) {
    panel._coherence = result;
    panel._coherenceLoading = loading;
    const banner = panel._renderCoherence().split("</ha-card>")[0];
    assert.match(banner, /class="am-activity am-coherence"[^>]*><ha-card outlined class="co-banner">/);
    assert.ok(banner.includes(`class="am-symbol"><ha-icon icon="mdi:${icon}"`), title);
    assert.ok(banner.includes(`<strong>${title}`), title);
    assert.match(banner, /am-signature/);
  }
});

test("clean scans show only real recent changes, incomplete scans preserve warnings", () => {
  const panel = coherencePanel();
  panel._coherence = { scanned_at: new Date().toISOString(), results: [] };
  assert.match(panel._renderCoherence(), /coherence.overview.clear/);
  assert.doesNotMatch(panel._renderCoherence(), /coherence.overview.recent|ha-input-search/);
  panel._coherence.recent_corrections = [{ old_entity_id: "sensor.old", new_entity_id: "sensor.new", count: 2, applied_at: "today" }];
  assert.match(panel._renderCoherence(), /coherence.overview.recent[\s\S]*sensor.old[\s\S]*sensor.new/);
  panel._coherence.files_skipped = 1;
  assert.match(panel._renderCoherence(), /coherence.stats.skipped/);
  assert.doesNotMatch(panel._renderCoherence(), /coherence.overview.clear/);
});

test("ignoring an entity saves it before rescanning and preserves the exclusion if the scan fails", async () => {
  const panel = new Panel();
  panel._activeTab = "coherence";
  panel._coherence = coherenceResult();
  panel._config = { coherence_ignored_entity_references: ["sensor.existing"] };
  panel._ensureSettingsDraft();
  panel._settingsDraft.coherence_ignored_entity_references.push("sensor.draft");
  panel._refreshCoherenceData = () => {};
  panel._t = (key, { entity_id } = {}) => entity_id ? `${key}: ${entity_id}` : key;
  const entityId = panel._coherence.results[0].entity_id;
  const result = { results: [], scanned_at: "2026-08-28T12:01:00+00:00" };
  const calls = [];
  panel._hass = {
    user: { is_admin: true },
    async callWS(message) {
      calls.push(message);
      if (message.entity_id) return { ignored_entity_references: ["sensor.existing", entityId] };
      if (calls.length === 2) throw new Error("Scan failed");
      return result;
    },
  };
  panel._refreshCoherenceDrawer = () => {};
  const button = { dataset: { entityId } };
  panel._confirmAction = async () => false;
  await handleCoherenceAction.call(panel, "ignore-coherence-entity", button);
  assert.equal(calls.length, 0);
  panel._confirmAction = async () => true;
  await handleCoherenceAction.call(panel, "ignore-coherence-entity", button);
  assert.deepEqual(calls, [
    { type: "alert_manager/coherence/ignored_entities/add", entity_id: entityId },
    { type: "alert_manager/coherence/scan", after_current: true },
  ]);
  assert.deepEqual(panel._config.coherence_ignored_entity_references, ["sensor.existing", entityId]);
  assert.deepEqual(panel._settingsDraft.coherence_ignored_entity_references, ["sensor.existing", "sensor.draft", entityId]);
  assert.deepEqual(panel._notice, { kind: "error", text: `coherence.ignore.scan_error: ${entityId}` });
  assert.equal(panel._coherenceLoading, false);

  await handleCoherenceAction.call(panel, "ignore-coherence-entity", button);
  assert.equal(panel._coherence, result);
  assert.deepEqual(panel._notice, { kind: "success", text: `coherence.ignore.success: ${entityId}` });
});

test("restoring a reference retains other draft edits and queues a fresh scan", async () => {
  const panel = coherencePanel();
  panel._settingsDraft = { coherence_ignored_entity_references: ["light.old", "sensor.draft"] };
  panel._config = { coherence_ignored_entity_references: ["light.old"] };
  panel._refreshCoherenceData = () => {};
  panel._confirmAction = async () => true;
  const calls = [];
  panel._hass.callWS = async (message) => {
    calls.push(message);
    return message.entity_id ? { ignored_entity_references: [] } : coherenceResult();
  };
  await handleCoherenceAction.call(panel, "open-coherence-ignored");
  assert.match(panel._renderCoherence(), /unignore-coherence-entity/);
  await handleCoherenceAction.call(panel, "unignore-coherence-entity", { dataset: { entityId: "light.old" } });
  assert.deepEqual(calls, [{ type: "alert_manager/coherence/ignored_entities/remove", entity_id: "light.old" },
    { type: "alert_manager/coherence/scan", after_current: true }]);
  assert.deepEqual(panel._settingsDraft.coherence_ignored_entity_references, ["sensor.draft"]);
  assert.deepEqual(panel._config.coherence_ignored_entity_references, []);
});

test("coherence keeps legacy entity reports and renders IEEE references with their source link", async () => {
  const { coherenceFindings, coherenceStatsMarkup } = await import("../frontend-src/views/coherence.js");
  const context = {
    _coherence: {
      results: [
        { entity_id: "sensor.old", file: "a.yaml", line: 1, source_type: "automation" },
        { reference_type: "zha_device_ieee", reference: "5c:02:72:ff:fe:d9:be:ec", file: "a.yaml", line: 2,
          source_type: "automation", link: { type: "navigate", path: "/config/automation/edit/remote" } },
      ],
      checks: { zha_device_ieee: "not_loaded" },
    },
    _t: (key) => key,
  };
  const rows = coherenceFindings.call(context);
  assert.equal(rows[0].entity, "sensor.old");
  assert.equal(rows[0].message, "");
  assert.equal(rows[1].entity, "5c:02:72:ff:fe:d9:be:ec");
  assert.equal(rows[1].message, "coherence.zha_missing");
  assert.equal(rows[1].link.type, "navigate");
  assert.match(coherenceStatsMarkup.call(context), /coherence.zha_status.not_loaded/);
  delete context._coherence.checks;
  assert.doesNotMatch(coherenceStatsMarkup.call(context), /coherence.zha_status/);
});

test("coherence Open uses the rule editor and respects read-only access", () => {
  const panel = new Panel();
  panel._hass = { user: { is_admin: true } };
  const opened = [];
  panel._openRuleEditor = (...args) => opened.push(args);
  const row = { link: { type: "custom_rule", path: "rule-1" } };
  panel._openCoherenceLink(row.link);
  assert.deepEqual(opened, [["rule-1", { navigate: true }]]);
  panel._hass.user.is_admin = false;
  panel._openCoherenceLink(row.link);
  assert.equal(opened.length, 1);
});

test("short names follow width for shell and native tables without changing routes or reader tabs", async () => {
  const { observePanelTabs } = await import("../frontend-src/utils/permissions.js");
  const p = new Panel();
  p._hass = { user: { is_admin: true } };
  p._t = (key) => key;
  p._narrow = true;
  p.clientWidth = 820;
  const full = p._tabs();
  let callback;
  let disconnected = false;
  const pages = Array.from({ length: 4 }, () => ({}));
  p.shadowRoot.querySelectorAll = () => pages;
  const original = globalThis.ResizeObserver;
  try {
    globalThis.ResizeObserver = class {
      constructor(fn) { callback = fn; }
      observe(target) { assert.equal(target, p); }
      disconnect() { disconnected = true; }
    };
    observePanelTabs.call(p);
    for (const width of [320, 390, 820, 1280]) {
      p.clientWidth = width;
      callback();
      for (const page of pages) {
        assert.deepEqual(page.tabs.map(({ path, iconPath }) => [path, iconPath]), full.map(({ path, iconPath }) => [path, iconPath]));
        assert.deepEqual(page.tabs.map(({ name }) => name), full.map(({ name }) => width < 680 ? name.replace("tabs.", "tabs.short_") : name));
      }
    }
    p.clientWidth = 320;
    p._hass.user.is_admin = false;
    assert.deepEqual(p._tabs(), full.slice(0, 2));
    p._stopRuleEditorResize = () => {};
    p.disconnectedCallback();
    assert.equal(disconnected, true);
  } finally { globalThis.ResizeObserver = original; }
});
