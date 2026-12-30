import assert from "node:assert/strict";
import test from "node:test";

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

const rules = () => [
  {
    id: "active-rule",
    name: "Temperature",
    entity_ids: ["sensor.temperature"],
    enabled: true,
    source: "value",
    operator: "above",
    value: 25,
    duration: 900,
  },
  {
    id: "inactive-rule",
    name: "Humidity",
    entity_ids: ["sensor.humidity"],
    enabled: false,
    source: "value",
    operator: "above",
    value: 70,
    duration: 300,
  },
];

const { groupRules, ruleFilterData, handleRulesAction } = await import("../frontend-src/views/rules.js");

const rulePage = () => ({
  listeners: {},
  addEventListener(name, callback) { this.listeners[name] = callback; },
  querySelector() { return null; },
  querySelectorAll() { return []; },
});

const visibleIds = (panel) => ruleFilterData(panel._ruleRows(), panel._ensureRulesTableState().filters)
  .visibleRows.map((row) => row.id);

test("numeric rule conditions show the shared entity unit for thresholds and bounds", () => {
  const panel = new Panel();
  panel._translations = {
    "component.alert_manager.config_panel.conditions.sources.state": "État",
    "component.alert_manager.config_panel.conditions.sources.state_variation": "Variation de l’état",
    "component.alert_manager.config_panel.operators.above": "supérieur à",
    "component.alert_manager.config_panel.operators.below": "inférieur à",
    "component.alert_manager.config_panel.operators.between": "est entre",
    "component.alert_manager.config_panel.operators.outside": "est en dehors",
  };
  panel._hass = { states: {
    "sensor.voltage_a": { attributes: { unit_of_measurement: "V" } },
    "sensor.voltage_b": { attributes: { unit_of_measurement: "V" } },
  } };
  for (const entity_ids of [["sensor.voltage_a"], ["sensor.voltage_a", "sensor.voltage_b"]]) {
    for (const [operator, value, expected] of [
      ["below", ["200"], "État inférieur à 200 V"],
      ["above", 200, "État supérieur à 200 V"],
      ["between", [200, 250], "État est entre 200 V / 250 V"],
      ["outside", [200, 250], "État est en dehors 200 V / 250 V"],
    ]) {
      panel._config = { rules: [{ ...rules()[0], entity_ids, operator, value }] };
      const row = panel._ruleRows()[0];
      assert.equal(row.condition, expected);
      assert.ok(row.search_index.includes(expected));
    }
  }
  assert.equal(panel._ruleSummary({ ...rules()[0], entity_ids: ["sensor.voltage_a"],
    source: "value_variation", operator: "below", value: -10 }), "Variation de l’état inférieur à -10 V");
});

test("rule conditions omit units for mixed or missing units, attributes and text comparisons", () => {
  const panel = new Panel();
  panel._hass = { states: {
    "sensor.voltage": { attributes: { unit_of_measurement: "V" } },
    "sensor.power": { attributes: { unit_of_measurement: "W" } },
    "sensor.unitless": { attributes: {} },
  } };
  const rule = { ...rules()[0], entity_ids: ["sensor.voltage"], operator: "below", value: 200 };
  for (const entity_ids of [[], ["sensor.missing"], ["sensor.unitless"],
    ["sensor.voltage", "sensor.power"], ["sensor.voltage", "sensor.unitless"],
    ["sensor.voltage", "sensor.missing"]]) {
    assert.ok(panel._ruleSummary({ ...rule, entity_ids }).endsWith(" 200"));
  }
  for (const source of ["value", "value_variation", "attribute", "attribute_variation"]) {
    assert.ok(panel._ruleSummary({ ...rule, source, attribute: "temperature" }).endsWith(" 200"));
  }
  for (const operator of ["equals", "not_equals", "contains", "not_contains"]) {
    assert.ok(panel._ruleSummary({ ...rule, operator }).endsWith(" 200"));
  }
  panel._hass = undefined;
  assert.ok(panel._ruleSummary(rule).endsWith(" 200"));
});

test("custom rules expose the shared signature, search, five groupings and per-rule actions", () => {
  const panel = new Panel();
  panel._config = { rules: rules() };
  const rendered = panel._renderRules();
  assert.match(rendered, /am-signature/);
  assert.match(rendered, /<ha-input-search/);
  assert.match(rendered, /data-action="rule-filters"/);
  for (const key of ["name", "family", "area", "label", "condition"]) {
    assert.ok(rendered.includes(`<ha-dropdown-item value="${key}"`));
  }
  for (const action of ["edit-rule", "duplicate-rule", "test-rule"]) {
    assert.ok(rendered.includes(`<ha-dropdown-item value="${action}"`));
  }
  assert.ok(rendered.indexOf("Humidity") < rendered.indexOf("Temperature"));
  assert.match(rendered, /role="button" tabindex="0" data-action="edit-rule"/);
  assert.match(rendered, /ha-switch data-action="toggle-rule"/);
  assert.doesNotMatch(rendered, /hass-tabs-subpage-data-table/);
});

test("custom rules render without a second tabs subpage wrapper", () => {
  const panel = new Panel();
  panel._translations["component.alert_manager.config_panel.loading"] = "Loading Alert Manager…";
  panel._hass = { user: { is_admin: true } };
  panel._config = { rules: rules() };
  panel._loading = false;
  panel._activeTab = "rules";
  panel._render();

  assert.equal(panel.shadowRoot.innerHTML.match(/<hass-tabs-subpage id="panel-shell"/g).length, 1);
  assert.doesNotMatch(panel.shadowRoot.innerHTML, /<hass-tabs-subpage-data-table/);
});

test("families never derive from names, merge spelling variants and stay collapsed after searching", async () => {
  storage.clear();
  const panel = new Panel();
  panel._config = { rules: [
    { ...rules()[0], name: "Garage · Temperature" },
    { ...rules()[1], family: "  Bath  " },
    { ...rules()[0], id: "another", name: "Rain", family: "bath" },
    { ...rules()[1], id: "escaped", family: "<Hall>" },
  ] };
  const state = panel._ensureRulesTableState();
  assert.equal(state.groupBy, "name");
  panel._refreshRulesData = () => {};
  await panel._handleSelected({ target: { id: "rule-grouping" }, detail: { item: { value: "family" } } });
  assert.equal(state.groupBy, "family");
  const groups = () => groupRules(panel._ruleRows(), state, { t: (key) => key });
  assert.equal(groups().length, 3);
  assert.equal(groups().at(-1).title, "rules.no_family");
  assert.equal(groups().at(-1).rows[0].name, "Garage · Temperature");
  assert.equal(groups().find((group) => group.key === "family:bath").rows.length, 2);
  assert.match(panel._renderRules(), /&lt;Hall&gt;/);
  assert.doesNotMatch(panel._renderRules(), /<Hall>/);
  await handleRulesAction.call(panel, "rule-group", { dataset: { group: "family:bath" } });
  assert.doesNotMatch(panel._renderRules(), /data-rule-item="inactive-rule"/);
  state.search = "BATH";
  assert.deepEqual(groups().map((g) => [g.key, g.folded]), [["family:bath", false]]);
  assert.match(panel._renderRules(), /data-rule-item="inactive-rule"/);
  state.search = "";
  assert.doesNotMatch(panel._renderRules(), /data-rule-item="inactive-rule"/);
  const restored = new Panel()._ensureRulesTableState();
  assert.equal(restored.groupBy, "family");
  assert.deepEqual([...restored.collapsed], ["family:bath"]);
  assert.equal(restored.search, "");
  storage.clear();
});

test("fold all toggles only displayed sections, keeping each grouping independent", async () => {
  const panel = new Panel();
  const state = panel._ensureRulesTableState();
  state.collapsed.add("label:one");
  panel._refreshRulesData = () => {};
  state.groupBy = "family";
  panel._config = { rules: [{ ...rules()[0], family: "one" }, { ...rules()[1], family: "two" }] };
  await handleRulesAction.call(panel, "rule-fold-all", { dataset: {} });
  assert.deepEqual([...state.collapsed], ["label:one", "family:one", "family:two"]);
  await handleRulesAction.call(panel, "rule-fold-all", { dataset: {} });
  assert.deepEqual([...state.collapsed], ["label:one"]);
  storage.clear();
});

test("area and label memberships are distinct, condition groups follow the editor", () => {
  const panel = new Panel();
  panel._hass = ruleRegistryHass();
  panel._hass.entities["sensor.extra"] = { area_id: "office" };
  panel._config = { rules: [
    { ...rules()[0], entity_ids: ["sensor.temperature", "sensor.extra", "binary_sensor.door"], label_ids: ["cold", "home"] },
    { ...rules()[1], source: "value", operator: "unchanged" },
    { ...rules()[0], id: "other", source: "attribute", attribute: "power" },
  ] };
  const state = panel._ensureRulesTableState();
  const groups = (groupBy) => groupRules(panel._ruleRows(), { ...state, groupBy },
    { t: (key) => key, areas: panel._hass.areas }).map(({ key, rows }) => [key, rows.length]);
  assert.deepEqual(groups("area"), [["area:hall", 1], ["area:office", 2], ["area:", 1]]);
  assert.deepEqual(groups("label"), [["label:cold", 1], ["label:home", 1], ["label:", 2]]);
  assert.deepEqual(groups("condition"), [["condition:unchanged", 1], ["condition:value", 2]]);
  assert.deepEqual(groups("name"), [["name:name", 3]]);
});

test("opening, resizing and closing the overlay updates every occurrence without rebuilding the list", async () => {
  const panel = new Panel();
  const layout = { querySelectorAll: () => [], insertAdjacentHTML() {} };
  panel._activeTab = "rules";
  panel.shadowRoot.querySelector = (selector) => selector === ".rules-layout" ? layout : null;
  const rows = ["active-rule", "inactive-rule", "active-rule"].map((ruleItem) => ({
    dataset: { ruleItem }, classList: { toggle(key, value) { this[key] = value; } },
  }));
  panel.shadowRoot.querySelectorAll = (selector) => selector === "[data-rule-item]" ? rows : [];
  panel._renderRuleEditor = () => "<ha-card></ha-card>";
  panel._hydrateSelectors = panel._hydrateYamlEditor = () => {};
  panel._render = () => assert.fail("Should preserve the list");
  for (const narrow of [false, true]) {
    panel._narrow = narrow;
    panel._editingRule = rules()[0];
    panel._refreshRuleEditor();
    assert.deepEqual(rows.map((row) => row.classList["is-editing"]), [true, false, true]);
    panel._setRuleEditorWidth(700);
    await panel._cancelRuleEditor();
    assert.ok(rows.every((row) => !row.classList["is-editing"]));
  }
});

test("rule rows render native label badges and index names and ids", () => {
  const panel = new Panel();
  panel._config = { rules: [{ ...rules()[0], label_ids: ["cold", "deleted"] }] };
  panel._labels = [{ label_id: "cold", name: "Freezer", color: "blue", description: "Food", icon: "mdi:snowflake" }];
  assert.match(panel._ruleRows()[0].search_index, /cold Freezer deleted deleted/);
  const markup = panel._renderRules();
  assert.match(markup, /<ha-label dense title="Food" color="blue">/);
  assert.match(markup, /<ha-icon slot="icon" icon="mdi:snowflake"><\/ha-icon>Freezer/);
  assert.match(markup, /deleted<\/ha-label>/);
});

test("native labels load once through HA's entities route and retain pending badges", async () => {
  const { loadNativeLabels, nativeLabelBadges } = await import("../frontend-src/components/alert-table.js");
  const originalDocument = globalThis.document;
  let configLoads = 0;
  let entityLoads = 0;
  const hass = { panels: { config: { component_name: "config", url_path: "config" } } };
  const resolver = { routerOptions: { routes: { config: { load: async () => {
    configLoads += 1;
    customElements.define("ha-panel-config", class {});
  } } } } };
  const main = { shadowRoot: { querySelector: () => resolver } };
  const homeAssistant = { shadowRoot: { querySelector: () => main } };
  customElements._items.delete("ha-label");
  globalThis.document = {
    querySelector: () => homeAssistant,
    createElement: (tag) => tag === "ha-panel-config"
      ? { routerOptions: { routes: { entities: { load: async () => {
        entityLoads += 1;
        customElements.define("ha-label", class {});
      } } } } }
      : fakeDomElement(tag),
  };
  try {
    const badges = nativeLabelBadges([{ name: "Cold", color: "blue", icon: "mdi:snowflake" }], hass);
    await Promise.all([loadNativeLabels(hass), loadNativeLabels(hass)]);
    assert.equal(configLoads, 1);
    assert.equal(entityLoads, 1);
    assert.equal(badges.children[0].tagName, "HA-LABEL");
    assert.equal(badges.children[0].attributes.color, "blue");
    await loadNativeLabels(hass);
    assert.equal(entityLoads, 1);
  } finally {
    globalThis.document = originalDocument;
    customElements._items.delete("ha-label");
    customElements._items.delete("ha-panel-config");
  }
});

test("opening custom rules does not request rule discovery or maintenance", async () => {
  const { refreshTabData } = await import("../frontend-src/api/alert-manager-api.js");
  const panel = {
    _hass: {}, _config: { rules: rules() },
    _api: { call() { assert.fail("opening rules must use the loaded configuration"); } },
  };
  refreshTabData.call(panel, "rules");
  await new Promise((resolve) => setTimeout(resolve, 0));
});

test("period rows display and sort by the full observation time", async () => {
  const { buildRuleRows } = await import("../frontend-src/views/rules.js");
  const rows = buildRuleRows([
    { id: "water", source: "period", analysis: { window: 1200, confirmations: 6 } },
    { id: "power", source: "anomaly", analysis: { window: 3600, confirmations: 3 } },
  ], { t: (key) => key, summarizeRule: () => "", formatDuration: (value) => `${value} s` });
  assert.deepEqual(rows.map(({ duration, durationSort }) => [duration, durationSort]), [["7200 s", 7200], ["3600 s", 3600]]);
});

test("sequence rows omit duration while simple rules retain zero delay", async () => {
  const { buildRuleRows } = await import("../frontend-src/views/rules.js");
  const rows = buildRuleRows([
    { id: "sequence", source: "value_sequence", duration: 0 },
    { id: "simple", source: "value", duration: 0 },
  ], { t: (key) => key, summarizeRule: () => "", formatDuration: (value) => `${value} s` });
  assert.equal(rows[0].duration, "");
  assert.equal(rows[0].durationSort, null);
  assert.equal(rows[1].duration, "0 s");
});

test("rule label filters combine with status and survive targeted data refreshes", async () => {
  const panel = new Panel();
  const table = rulePage();
  panel._activeTab = "rules";
  panel._config = { rules: [
    { ...rules()[0], label_ids: ["cold", "shared"] },
    { ...rules()[1], label_ids: ["wet", "shared"] },
    { ...rules()[0], id: "unlabelled" },
  ] };
  panel._labels = [{ label_id: "cold", name: "Freezer" }];
  panel.shadowRoot.querySelector = (selector) => (
    selector === "[data-rule-page]" ? table : null
  );
  panel._refreshUiState = () => {};
  const state = panel._ensureRulesTableState();
  assert.deepEqual(state.filters.labels, []);
  state.filters.labels = ["cold", "wet"];
  assert.deepEqual(visibleIds(panel), ["active-rule", "inactive-rule"]);
  state.filters.enabled = ["inactive"];
  panel._refreshRulesData();
  assert.deepEqual(visibleIds(panel), ["inactive-rule"]);
  assert.doesNotMatch(table.innerHTML, /data-rule-item="active-rule"/);
  state.filters.labels = ["cold"];
  panel._refreshRulesData();
  assert.deepEqual(visibleIds(panel), []);
  panel._config.rules[1].label_ids.push("cold");
  panel._refreshRulesData();
  assert.match(table.innerHTML, /data-rule-item="inactive-rule"/);
  await handleRulesAction.call(panel, "rule-reset", { dataset: {} });
  assert.deepEqual(state.filters, { integration: [], device: [], domain: [], area: [], enabled: [], labels: [] });
  assert.equal(visibleIds(panel).length, 3);
});

test("rule label facets use rule labels and checkbox events update only their own filter", () => {
  const panel = new Panel();
  panel._config = { rules: [
    { ...rules()[0], label_ids: ["cold", "missing"] },
    { ...rules()[1], label_ids: ["cold"] },
  ] };
  panel._labels = [
    { label_id: "cold", name: "Freezer <1>" },
    { label_id: "unused", name: "Unused" },
  ];
  panel._filterPaneKind = "rules";
  const rendered = panel._renderRules();
  assert.match(rendered, /Freezer &lt;1&gt;/);
  assert.equal((rendered.match(/data-table-filter-option="labels"/g) ?? []).length, 2);
  assert.doesNotMatch(rendered, /Unused/);
  const checkbox = fakeDomElement("ha-checkbox");
  checkbox.dataset = { tableFilterOption: "labels", filterValue: "cold" };
  const table = rulePage();
  table.querySelector = (selector) => selector === ".am-filters" ? filters : null;
  const filters = { querySelectorAll: (selector) => selector.startsWith("ha-checkbox") ? [checkbox] : [] };
  panel.shadowRoot.querySelector = () => table;
  panel._render = () => {};
  const state = panel._ensureRulesTableState();
  state.filters.enabled = ["active"];
  panel._hydrateRulesPanel();
  assert.equal(checkbox.checked, false);
  checkbox.checked = true;
  checkbox.listeners.change({ stopPropagation() {} });
  assert.deepEqual(state.filters, { integration: [], device: [], domain: [], area: [], enabled: ["active"], labels: ["cold"] });
  panel._hydrateRulesPanel();
  assert.equal(checkbox.checked, true);
  checkbox.checked = false;
  checkbox.listeners.change({ stopPropagation() {} });
  assert.deepEqual(state.filters, { integration: [], device: [], domain: [], area: [], enabled: ["active"], labels: [] });
});

const ruleRegistryHass = () => ({
  entities: {
    "sensor.temperature": { platform: "mqtt", device_id: "device-a", area_id: "office" },
    "binary_sensor.door": { platform: "zha", device_id: "device-b" },
    "light.ignored": { platform: "hue", device_id: "ignored-device" },
  },
  devices: {
    "device-a": { name: "Factory name", name_by_user: "Same name", area_id: "kitchen" },
    "device-b": { name: "Same name", area_id: "hall" },
    "ignored-device": { name: "Ignored device", area_id: "garden" },
  },
  areas: { office: { name: "Office" }, kitchen: { name: "Kitchen" }, hall: { name: "Hall" } },
  localize: (key) => key === "component.mqtt.title" ? "MQTT" : "",
});

test("rule target metadata uses only configured entities with entity area overriding device area", () => {
  const panel = new Panel();
  panel._hass = ruleRegistryHass();
  panel._config = { rules: [{ ...rules()[0],
    entity_ids: ["sensor.temperature", "binary_sensor.door", "sensor.deleted"],
    condition_template: "{{ is_state('light.ignored', 'on') }}",
    message: "{{ states('light.ignored') }}",
  }] };
  const [row] = panel._ruleRows();
  assert.deepEqual(row.targets, [
    { integration: "mqtt", device: "device-a", domain: "sensor", area: "office" },
    { integration: "zha", device: "device-b", domain: "binary_sensor", area: "hall" },
    { integration: "", device: "", domain: "sensor", area: "" },
  ]);
  panel._filterPaneKind = "rules";
  const markup = panel._renderRules();
  for (const value of ["mqtt", "zha", "device-a", "device-b", "sensor", "binary_sensor", "office", "hall"]) {
    assert.ok(markup.includes(`data-filter-value="${value}"`), value);
  }
  assert.match(markup, />MQTT<\/span>/);
  assert.match(markup, />Same name<\/span>/);
  assert.match(markup, />Office<\/span>/);
  for (const value of ["hue", "ignored-device", "light", "garden", "kitchen"]) {
    assert.ok(!markup.includes(`data-filter-value="${value}"`), value);
  }
});

test("rule area filters inherit child device areas with explicit overrides", () => {
  const panel = new Panel();
  panel._hass = {
    entities: { "sensor.child": { device_id: "child" } },
    devices: { parent: { area_id: "garage" }, child: { parent_device_id: "parent" } },
  };
  panel._config = { rules: [{ ...rules()[0], entity_ids: ["sensor.child"] }] };
  assert.equal(panel._ruleRows()[0].targets[0].area, "garage");
  panel._hass.devices.child.area_id = "garden";
  assert.equal(panel._ruleRows()[0].targets[0].area, "garden");
  panel._hass.entities["sensor.child"].area_id = "office";
  assert.equal(panel._ruleRows()[0].targets[0].area, "office");
});

test("entity facets match any configured target and combine with status and rule labels", () => {
  const panel = new Panel();
  panel._activeTab = "rules";
  panel._hass = ruleRegistryHass();
  panel._config = { rules: [
    { ...rules()[0], id: "multi", entity_ids: ["sensor.temperature", "binary_sensor.door"], label_ids: ["cold"] },
    { ...rules()[1], id: "door", entity_ids: ["binary_sensor.door"] },
    { ...rules()[0], id: "missing", entity_ids: ["sensor.deleted"] },
    { ...rules()[0], id: "template-only", entity_ids: [], source: "template", condition_template: "{{ states('sensor.temperature') }}" },
  ] };
  const table = rulePage();
  panel.shadowRoot.querySelector = (selector) => selector === "[data-rule-page]" ? table : null;
  panel._refreshUiState = () => {};
  const state = panel._ensureRulesTableState();
  const check = (filters, ids, count) => {
    state.filters = { enabled: [], labels: [], integration: [], device: [], domain: [], area: [], ...filters };
    assert.deepEqual(visibleIds(panel), ids);
    assert.equal(Object.values(state.filters).filter((values) => values.length).length, count);
    panel._refreshRulesData();
    assert.deepEqual([...table.innerHTML.matchAll(/data-rule-item="([^"]+)"/g)].map((match) => match[1]).sort(), [...ids].sort());
  };
  check({ integration: ["mqtt"] }, ["multi"], 1);
  check({ device: ["device-b"] }, ["multi", "door"], 1);
  check({ domain: ["sensor"] }, ["multi", "missing"], 1);
  check({ area: ["office", "hall"] }, ["multi", "door"], 1);
  check({ integration: ["mqtt", "zha"], device: ["device-b"], domain: ["binary_sensor"], area: ["hall"], enabled: ["active"], labels: ["cold"] }, ["multi"], 6);
  check({ area: ["kitchen"] }, [], 1);
  check({ area: ["hall"], enabled: ["inactive"] }, ["door"], 2);
  panel._render = () => {};
  state.filters = {};
  assert.equal(visibleIds(panel).length, 4);
});

test("targeted refresh updates facet options and checkbox bindings after a rule edit", () => {
  const panel = new Panel();
  panel._activeTab = panel._filterPaneKind = "rules";
  panel._hass = ruleRegistryHass();
  panel._config = { rules: [{ ...rules()[0] }] };
  const page = rulePage();
  const checkbox = fakeDomElement("ha-checkbox");
  checkbox.dataset = { tableFilterOption: "device", filterValue: "device-b" };
  page.querySelector = (selector) => selector === ".am-filters" ? {
    querySelectorAll: (query) => query.startsWith("ha-checkbox") ? [checkbox] : [],
  } : null;
  panel.shadowRoot.querySelector = (selector) => selector === "[data-rule-page]" ? page : null;
  panel._refreshUiState = panel._render = () => {};
  panel._refreshRulesData();
  assert.match(page.innerHTML, /data-filter-value="device-a"/);
  panel._config.rules[0].entity_ids = ["binary_sensor.door"];
  panel._refreshRulesData();
  assert.match(page.innerHTML, /data-filter-value="device-b"/);
  assert.doesNotMatch(page.innerHTML, /data-filter-value="device-a"/);
  checkbox.checked = true;
  checkbox.listeners.change({ stopPropagation() {} });
  assert.deepEqual(panel._tableState.rules.filters.device, ["device-b"]);
});

test("rules refresh on registry changes without refreshing on ordinary state updates", () => {
  const panel = new Panel();
  panel._config = { rules: rules() };
  panel._activeTab = "rules";
  panel._hass = { ...ruleRegistryHass(), user: { is_admin: true }, locale: { language: "en" } };
  panel._language = "en";
  panel._syncSensor = () => false;
  panel._updateHassReferences = () => {};
  let refreshes = 0;
  panel._refreshRulesData = () => { refreshes += 1; };
  panel.hass = { ...panel._hass, states: { "sensor.temperature": { state: "20" } } };
  assert.equal(refreshes, 0);
  for (const key of ["entities", "devices", "areas"]) {
    panel.hass = { ...panel._hass, [key]: { ...panel._hass[key] } };
  }
  assert.equal(refreshes, 3);
  panel._activeTab = "overview";
  panel.hass = { ...panel._hass, areas: {} };
  assert.equal(refreshes, 3);
});

test("invalid or inaccessible preferences restore name defaults during panel initialization", () => {
  const storage = window.localStorage;
  try {
    for (const raw of ["null", "[]", "false", "{", "denied"]) {
      window.localStorage = { getItem() { if (raw === "denied") throw new Error("blocked"); return raw; } };
      const Panel = customElements.get("alert-manager-panel");
      const panel = new Panel();
      assert.ok(panel._tableState.overview && panel._tableState.history);
      const state = panel._ensureRulesTableState();
      assert.equal(state.sortBy, "name");
      assert.equal(state.groupBy, "name");
      assert.equal(state.collapsed.size, 0);
    }
  } finally { window.localStorage = storage; }
});

test("long lists mount a bounded number of controls and search includes later groups", async () => {
  const panel = new Panel();
  const state = panel._ensureRulesTableState();
  state.groupBy = "family";
  panel._config = { rules: Array.from({ length: 60 }, (_, i) => ({
    ...rules()[0], id: String(i), family: i < 50 ? "First" : "Last",
  })) };
  const page = rulePage();
  panel._activeTab = "rules";
  panel.shadowRoot.querySelector = (selector) => selector === "[data-rule-page]" ? page : null;
  panel._refreshUiState = () => {};
  panel._refreshRulesData();
  assert.equal(page.innerHTML.match(/data-rule-item=/g).length, 50);
  assert.match(page.innerHTML, /data-action="rule-more"/);
  await handleRulesAction.call(panel, "rule-fold-all", { dataset: {} });
  assert.equal(state.collapsed.size, 2);
  assert.doesNotMatch(page.innerHTML, /data-rule-item=/);
  state.search = "Last";
  assert.equal(panel._renderRules().match(/data-rule-item=/g).length, 10);
  state.search = "";
  await handleRulesAction.call(panel, "rule-fold-all", { dataset: {} });
  await handleRulesAction.call(panel, "rule-more", { dataset: {} });
  assert.equal(page.innerHTML.match(/data-rule-item=/g).length, 60);
  assert.doesNotMatch(page.innerHTML, /data-action="rule-more"/);
  storage.clear();
});

test("per-rule menus use the saved rule id, open the editor and respect canceled navigation", async () => {
  const panel = new Panel();
  const calls = [];
  panel._openRuleEditor = async (id) => { calls.push(id); return id === "rule1"; };
  panel._duplicateRuleDraft = async () => calls.push("duplicate");
  panel._testRule = async () => calls.push("test");
  panel._reportFormValidity = () => true;
  panel.shadowRoot.querySelector = (selector) => selector === "#rule-form" ? {} : null;
  for (const [ruleMenu, value] of [["rule1", "duplicate-rule"], ["rule1", "test-rule"], ["rule2", "test-rule"]]) {
    await panel._handleSelected({ target: { dataset: { ruleMenu } }, detail: { item: { value } } });
  }
  assert.deepEqual(calls, ["rule1", "duplicate", "rule1", "test", "rule2"]);
});

test("a failed switch update restores the saved value in all matching groups", async () => {
  const panel = new Panel();
  panel._activeTab = "rules";
  panel._config = { rules: [{ ...rules()[0], label_ids: ["a", "b"] }] };
  panel._ensureRulesTableState().groupBy = "label";
  const page = rulePage();
  panel.shadowRoot.querySelector = (selector) => selector === "[data-rule-page]" ? page : null;
  panel._refreshUiState = () => {};
  panel._call = async () => null;
  await panel._toggleRule("active-rule");
  assert.equal(page.innerHTML.match(/<ha-switch [^>]+ checked/g).length, 2);
  panel._call = async () => ({ ...panel._config.rules[0], enabled: false });
  await panel._toggleRule("active-rule");
  assert.equal(page.innerHTML.match(/<ha-switch /g).length, 2);
  assert.doesNotMatch(page.innerHTML, /<ha-switch [^>]+ checked/);
});
