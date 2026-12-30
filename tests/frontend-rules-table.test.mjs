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

const tablePage = () => ({
  listeners: {},
  shadowRoot: {
    nativeTable: {
      style: {
        values: {},
        setProperty(name, value) { this.values[name] = value; },
      },
    },
    querySelector(selector) { return selector === "ha-data-table" ? this.nativeTable : null; },
  },
  addEventListener(name, callback) { this.listeners[name] = callback; },
  querySelectorAll() { return []; },
});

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
      const row = panel._ruleTableRows()[0];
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

test("custom rules use the native Home Assistant table toolbar without grouping", () => {
  const panel = new Panel();
  panel._config = { rules: rules() };
  const rendered = panel._renderRules();

  assert.match(rendered, /hass-tabs-subpage-data-table/);
  assert.match(rendered, /data-rules-table-page/);
  assert.match(rendered, /has-filters/);
  assert.match(rendered, /slot="filter-pane"/);
  assert.doesNotMatch(rendered, /grouping-changed/);
});

test("custom rules render without a second tabs subpage wrapper", () => {
  const panel = new Panel();
  panel._translations["component.alert_manager.config_panel.loading"] = "Loading Alert Manager…";
  panel._hass = { user: { is_admin: true } };
  panel._config = { rules: rules() };
  panel._loading = false;
  panel._activeTab = "rules";
  panel._render();

  assert.match(panel.shadowRoot.innerHTML, /<hass-tabs-subpage-data-table/);
  assert.doesNotMatch(panel.shadowRoot.innerHTML, /<hass-tabs-subpage id="panel-shell"/);
});

test("rules table keeps name and activation visible and wires native controls", () => {
  const panel = new Panel();
  const table = tablePage();
  panel.shadowRoot.querySelector = (selector) => (
    selector === "[data-rules-table-page]" ? table : null
  );
  panel._hass = {};
  panel._config = { rules: rules() };
  panel._narrow = true;
  panel._hydrateRuleTable();

  assert.equal(table.narrow, true);
  assert.equal(table.clickable, true);
  assert.equal(table.columns.name.main, true);
  assert.equal(table.columns.name.hideable, false);
  assert.equal(table.columns.name.moveable, false);
  assert.equal(table.columns.enabled.showNarrow, true);
  assert.equal(table.columns.enabled.hideable, false);
  assert.equal(table.columns.enabled.moveable, false);
  assert.equal(table.columns.enabled.valueColumn, "enabledSort");
  assert.equal(table.columns.search_index.filterable, true);
  assert.equal(
    Object.values(table.columns).some((column) => column.groupable === true),
    false,
  );
  assert.deepEqual(table.columnOrder, ["name", "entities", "condition", "duration", "enabled"]);
  assert.deepEqual(table.data.map((row) => row.enabledSort), [1, 0]);
  assert.equal(typeof table.listeners["search-changed"], "function");
  assert.equal(typeof table.listeners["clear-filter"], "function");
  assert.equal(typeof table.listeners["sorting-changed"], "function");
  assert.equal(typeof table.listeners["columns-changed"], "function");
  assert.equal(typeof table.listeners["row-click"], "function");
  assert.equal(table.shadowRoot.nativeTable.style.values.width, undefined);

  table.listeners["search-changed"]({ detail: { value: "humidity" } });
  assert.equal(panel._tableState.rules.search, "humidity");

  table.listeners["sorting-changed"]({
    detail: { column: "enabled", direction: "desc" },
  });
  assert.equal(panel._tableState.rules.sortBy, "enabled");
  assert.equal(panel._tableState.rules.sortDirection, "desc");

  table.listeners["columns-changed"]({
    detail: {
      columnOrder: ["enabled", "name", "duration", "entities", "condition"],
      hiddenColumns: ["entities", "name", "enabled"],
    },
  });
  assert.deepEqual(
    panel._tableState.rules.columnOrder,
    ["name", "duration", "entities", "condition", "enabled"],
  );
  assert.deepEqual(panel._tableState.rules.hiddenColumns, ["entities"]);

  panel._refreshRuleEditor = () => {};
  panel._nativeBottomSheetTag = () => "ha-snap-bottom-sheet";
  table.listeners["row-click"]({ detail: { id: "inactive-rule" } });
  assert.equal(panel._editingRule.id, "inactive-rule");
});

test("rule selection waits for the native table and leaves its width to Home Assistant", async () => {
  const panel = new Panel();
  const table = tablePage();
  const selected = [];
  table.shadowRoot.nativeTable.select = (ids) => selected.push(ids);
  panel._editingRule = rules()[0];
  let finishNativeRender;
  table.updateComplete = new Promise((resolve) => { finishNativeRender = resolve; });
  panel.shadowRoot.querySelector = (selector) => (
    selector === "[data-rules-table-page]" ? table : null
  );
  panel._hass = {};
  panel._config = { rules: rules() };

  panel._hydrateRuleTable();

  assert.equal(table.shadowRoot.nativeTable.style.values.width, undefined);
  assert.deepEqual(selected, []);
  finishNativeRender();
  await table.updateComplete;
  await Promise.resolve();
  assert.equal(table.shadowRoot.nativeTable.style.values.width, undefined);
  assert.deepEqual(selected, [[rules()[0].id]]);
});

test("opening, resizing and closing a rule overlay only changes the drawer and row selection", async () => {
  const panel = new Panel();
  const page = tablePage();
  const layout = {
    querySelectorAll: () => [],
    insertAdjacentHTML() {},
  };
  panel._activeTab = "rules";
  panel.shadowRoot.querySelector = (selector) => ({
    ".rules-layout": layout,
    "[data-rules-table-page]": page,
  })[selector];
  panel._renderRuleEditor = () => "<ha-card></ha-card>";
  panel._hydrateSelectors = panel._hydrateYamlEditor = () => {};
  const table = page.shadowRoot.nativeTable;
  table.style.values.width = "100%";
  table.requestUpdate = () => assert.fail("A drawer should not force a native table update");
  const selections = [];
  table.select = (ids) => selections.push(ids);
  for (const narrow of [false, true]) {
    page.narrow = narrow;
    for (const draft of [rules()[0], {}]) {
      panel._editingRule = draft;
      panel._refreshRuleEditor();
      assert.deepEqual(selections.at(-1), draft.id ? [draft.id] : []);
      panel._setRuleEditorWidth(700);
      assert.equal(table.style.values.width, "100%");
      await panel._cancelRuleEditor();
      assert.deepEqual(selections.at(-1), []);
      assert.equal(table.style.values.width, "100%");
    }
  }
});

test("active filter and mobile secondary details follow the saved column choices", () => {
  const panel = new Panel();
  panel._hass = {};
  panel._config = { rules: rules() };
  panel._tableState.rules = {
    search: "",
    filters: { enabled: ["inactive"] },
    columnOrder: ["name", "duration", "condition", "entities", "enabled"],
    hiddenColumns: ["condition"],
    sortBy: "name",
    sortDirection: "asc",
  };
  const table = tablePage();
  panel.shadowRoot.querySelector = (selector) => (
    selector === "[data-rules-table-page]" ? table : null
  );
  panel._hydrateRuleTable();

  assert.equal(table.filters, 1);
  assert.deepEqual(table.data.map((row) => row.id), ["inactive-rule"]);

  const cell = panel._nativeRuleNameCell({
    name: "Humidity",
    entities: "sensor.humidity",
    condition: "State above 70",
    duration: "5 min",
  }, true);
  assert.equal(cell.children[0].textContent, "Humidity");
  assert.equal(cell.children[1].textContent, "5 min · sensor.humidity");
});

test("rule table renders native label badges on desktop and mobile and indexes their names", () => {
  const panel = new Panel();
  panel._config = { rules: [{ ...rules()[0], label_ids: ["cold", "deleted"] }] };
  panel._labels = [{ label_id: "cold", name: "Freezer", color: "blue", description: "Food", icon: "mdi:snowflake" }];
  customElements._items.delete("ha-label");
  const row = panel._ruleTableRows()[0];
  assert.match(row.search_index, /cold Freezer deleted deleted/);
  for (const narrow of [false, true]) {
    const cell = panel._nativeRuleNameCell(row, narrow);
    const badges = cell.children[1].children;
    assert.equal(badges[0].tagName, "HA-LABEL");
    assert.equal(badges[0].textContent, "Freezer");
    assert.equal(badges[0].attributes.color, "blue");
    assert.equal(badges[0].attributes.description, "Food");
    assert.equal(badges[0].children[0].tagName, "HA-ICON");
    assert.equal(badges[0].children[0].attributes.slot, "icon");
    assert.equal(badges[0].children[0].attributes.icon, "mdi:snowflake");
    assert.equal(badges[1].textContent, "deleted");
  }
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

test("rules display their title without a status icon on desktop and mobile", () => {
  const panel = new Panel();
  for (const narrow of [false, true]) {
    const cell = panel._nativeRuleNameCell({ name: "Updates" }, narrow);
    assert.equal(cell.children[0].textContent, "Updates");
    assert.equal(cell.children[0].tagName, "SPAN");
    assert.equal(cell.children[0].children.length, 0);
    assert.ok(cell.children.every((child) => child.tagName !== "HA-ICON"));
  }
});

test("period rows display and sort by the full observation time", async () => {
  const { buildRuleTableRows } = await import("../frontend-src/views/rules.js");
  const rows = buildRuleTableRows([
    { id: "water", source: "period", analysis: { window: 1200, confirmations: 6 } },
    { id: "power", source: "anomaly", analysis: { window: 3600, confirmations: 3 } },
  ], { t: (key) => key, summarizeRule: () => "", formatDuration: (value) => `${value} s` });
  assert.deepEqual(rows.map(({ duration, durationSort }) => [duration, durationSort]), [["7200 s", 7200], ["3600 s", 3600]]);
});

test("sequence rows omit duration while simple rules retain zero delay", async () => {
  const { buildRuleTableRows } = await import("../frontend-src/views/rules.js");
  const rows = buildRuleTableRows([
    { id: "sequence", source: "value_sequence", duration: 0 },
    { id: "simple", source: "value", duration: 0 },
  ], { t: (key) => key, summarizeRule: () => "", formatDuration: (value) => `${value} s` });
  assert.equal(rows[0].duration, "");
  assert.equal(rows[0].durationSort, null);
  assert.equal(rows[1].duration, "0 s");
});

test("rule label filters combine with status and survive targeted data refreshes", () => {
  const panel = new Panel();
  const table = tablePage();
  panel._activeTab = "rules";
  panel._config = { rules: [
    { ...rules()[0], label_ids: ["cold", "shared"] },
    { ...rules()[1], label_ids: ["wet", "shared"] },
    { ...rules()[0], id: "unlabelled" },
  ] };
  panel._labels = [{ label_id: "cold", name: "Freezer" }];
  panel.shadowRoot.querySelector = (selector) => (
    selector === "[data-rules-table-page]" ? table : null
  );
  panel._refreshUiState = () => {};
  const state = panel._ensureRulesTableState();
  assert.deepEqual(state.filters.labels, []);
  state.filters.labels = ["cold", "wet"];
  panel._hydrateRuleTable();
  assert.deepEqual(table.data.map((row) => row.id), ["active-rule", "inactive-rule"]);
  assert.equal(table.filters, 1);
  state.filters.enabled = ["inactive"];
  panel._refreshRulesData();
  assert.deepEqual(table.data.map((row) => row.id), ["inactive-rule"]);
  assert.equal(table.filters, 2);
  state.filters.labels = ["cold"];
  panel._refreshRulesData();
  assert.deepEqual(table.data, []);
  panel._config.rules[1].label_ids.push("cold");
  panel._refreshRulesData();
  assert.deepEqual(table.data.map((row) => row.id), ["inactive-rule"]);
  panel._render = () => {};
  table.listeners["clear-filter"]();
  assert.deepEqual(state.filters, { integration: [], device: [], domain: [], area: [], enabled: [], labels: [] });
  panel._hydrateRuleTable();
  assert.equal(table.data.length, 3);
  assert.equal(table.filters, 0);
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
  const rendered = panel._renderRules();
  assert.match(rendered, /Freezer &lt;1&gt;/);
  assert.equal((rendered.match(/data-table-filter-option="labels"/g) ?? []).length, 2);
  assert.doesNotMatch(rendered, /Unused/);
  const checkbox = fakeDomElement("ha-checkbox");
  checkbox.dataset = { tableFilterOption: "labels", filterValue: "cold" };
  const table = tablePage();
  table.querySelectorAll = () => [checkbox];
  panel.shadowRoot.querySelector = () => table;
  panel._render = () => {};
  const state = panel._ensureRulesTableState();
  state.filters.enabled = ["active"];
  panel._hydrateRuleTable();
  assert.equal(checkbox.checked, false);
  checkbox.checked = true;
  checkbox.listeners.change({ stopPropagation() {} });
  assert.deepEqual(state.filters, { integration: [], device: [], domain: [], area: [], enabled: ["active"], labels: ["cold"] });
  panel._hydrateRuleTable();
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
  const [row] = panel._ruleTableRows();
  assert.deepEqual(row.targets, [
    { integration: "mqtt", device: "device-a", domain: "sensor", area: "office" },
    { integration: "zha", device: "device-b", domain: "binary_sensor", area: "hall" },
    { integration: "", device: "", domain: "sensor", area: "" },
  ]);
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
  assert.equal(panel._ruleTableRows()[0].targets[0].area, "garage");
  panel._hass.devices.child.area_id = "garden";
  assert.equal(panel._ruleTableRows()[0].targets[0].area, "garden");
  panel._hass.entities["sensor.child"].area_id = "office";
  assert.equal(panel._ruleTableRows()[0].targets[0].area, "office");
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
  const table = tablePage();
  panel.shadowRoot.querySelector = (selector) => selector === "[data-rules-table-page]" ? table : null;
  panel._refreshUiState = () => {};
  const state = panel._ensureRulesTableState();
  const check = (filters, ids, count) => {
    state.filters = { enabled: [], labels: [], integration: [], device: [], domain: [], area: [], ...filters };
    panel._hydrateRuleTable();
    assert.deepEqual(table.data.map((row) => row.id), ids);
    assert.equal(table.filters, count);
    panel._refreshRulesData();
    assert.deepEqual(table.data.map((row) => row.id), ids);
  };
  check({ integration: ["mqtt"] }, ["multi"], 1);
  check({ device: ["device-b"] }, ["multi", "door"], 1);
  check({ domain: ["sensor"] }, ["multi", "missing"], 1);
  check({ area: ["office", "hall"] }, ["multi", "door"], 1);
  check({ integration: ["mqtt", "zha"], device: ["device-b"], domain: ["binary_sensor"], area: ["hall"], enabled: ["active"], labels: ["cold"] }, ["multi"], 6);
  check({ area: ["kitchen"] }, [], 1);
  check({ area: ["hall"], enabled: ["inactive"] }, ["door"], 2);
  panel._render = () => {};
  table.listeners["clear-filter"]();
  assert.ok(Object.values(state.filters).every((values) => values.length === 0));
  panel._hydrateRuleTable();
  assert.equal(table.data.length, 4);
});

test("targeted refresh updates facet options and checkbox bindings after a rule edit", () => {
  const panel = new Panel();
  panel._activeTab = "rules";
  panel._hass = ruleRegistryHass();
  panel._config = { rules: [{ ...rules()[0] }] };
  const table = tablePage();
  const pane = { innerHTML: "" };
  table.querySelector = (selector) => selector === "[data-rules-filters]" ? pane : null;
  panel.shadowRoot.querySelector = (selector) => selector === "[data-rules-table-page]" ? table : null;
  panel._refreshUiState = () => {};
  panel._render = () => {};
  panel._hydrateRuleTable();
  panel._config.rules[0].entity_ids = ["binary_sensor.door"];
  const checkbox = fakeDomElement("ha-checkbox");
  checkbox.dataset = { tableFilterOption: "device", filterValue: "device-b" };
  table.querySelectorAll = () => [checkbox];
  panel._refreshRulesData();
  assert.match(pane.innerHTML, /data-filter-value="device-b"/);
  assert.doesNotMatch(pane.innerHTML, /data-filter-value="device-a"/);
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
      assert.deepEqual(state.columnOrder, ["name", "entities", "condition", "duration", "enabled"]);
      assert.deepEqual(state.hiddenColumns, []);
    }
  } finally { window.localStorage = storage; }
});
