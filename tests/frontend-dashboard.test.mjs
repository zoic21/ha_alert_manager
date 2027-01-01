import assert from "node:assert/strict";
import test from "node:test";
import { connectDashboard } from "../frontend-src/api/dashboard.js";
import { ALERT_APPEARANCE } from "../frontend-src/utils/constants.js";
import { dashboardLayout } from "../frontend-src/dashboard/layout.js";
import { dashboardGroups, dashboardTarget } from "../frontend-src/dashboard/groups.js";
import { openAlertDeepLink, filteredTableRows, filterCount, filterValues, historyFacetOptions, renderFilterPane, renderFacetFilter } from "../frontend-src/components/alert-table.js";

const alert = (id, extra = {}) => ({ id, entity_id: `sensor.${id}`, type: "battery",
  name: id, active_since: "2026-09-01T12:00:00Z", acknowledged: false, ...extra });
const tick = () => new Promise((resolve) => setImmediate(resolve));
function fixture() {
  const connection = new EventTarget();
  connection.connected = true;
  const requests = [];
  const hass = { connection, user: { is_admin: true }, locale: { language: "fr" },
    states: {
      "sensor.alert_manager_main_active": { state: "1", attributes: { alerts_revision: 1 } },
      "switch.alert_manager_main_monitoring": { state: "on", attributes: {} },
    },
    callWS: (message) => new Promise((resolve, reject) => requests.push({ message, resolve, reject })),
  };
  const revise = (revision) => { hass.states["sensor.alert_manager_main_active"] = {
    state: "1", attributes: { alerts_revision: revision },
  }; };
  return { hass, connection, requests, revise };
}

test("filter before device grouping, deduplicate types and keep independent device-less alerts", () => {
  const alerts = [alert("a", { device_id: "d", labels: ["home"] }),
    alert("b", { device_id: "d", type: "rule", labels: ["home"] }),
    alert("c", { device_id: "d", type: "rule", labels: ["home"] }),
    alert("excluded", { device_id: "d", type: "unavailable" }),
    alert("ack", { acknowledged: true, labels: ["home"] }),
    alert("pending", { active_since: null, labels: ["home"] }),
    alert("no-device", { labels: ["home"] }), alert("entity-label")];
  const groups = dashboardGroups(alerts, "home", { entities: { "sensor.entity-label": { labels: ["home"] } } });
  assert.equal(groups.length, 3);
  const group = groups.find((value) => value.key === "device:d");
  assert.deepEqual(group.types, ["battery", "rule"]);
  assert.equal(group.alerts.length, 3);
  assert.match(dashboardTarget(group, "home"), /device=d&label=home/);
  assert.match(dashboardTarget(groups[0]), /alert=/);
  assert.deepEqual(dashboardGroups(alerts.reverse(), "home", { entities: { "sensor.entity-label": { labels: ["home"] } } }), groups);
});

test("groups sort by newest activation with stable identity ties and encode deep links", () => {
  const groups = dashboardGroups([alert("old"), alert("z", { device_id: "new", active_since: "2026-09-02T00:00:00Z" }), alert("a&b")]);
  assert.equal(groups[0].key, "device:new");
  assert.equal(groups[1].key, "alert:a&b");
  assert.match(dashboardTarget(groups[1]), /alert=a%26b/);
});

test("device-less dashboard groups sort by current native entity names", () => {
  const items = [alert("one", { name: "Alpha legacy" }), alert("two", { name: "Zulu legacy" })];
  const hass = {
    states: { "sensor.one": { entity_id: "sensor.one" }, "sensor.two": { entity_id: "sensor.two" } },
    formatEntityName: (state) => state.entity_id === "sensor.one" ? "Zulu native" : "Alpha native",
  };
  const groups = dashboardGroups(items, { sort: "alphabetical" }, hass);
  assert.deepEqual(groups.map((group) => group.name), ["Alpha native", "Zulu native"]);
  assert.deepEqual(groups.map((group) => group.key), ["alert:two", "alert:one"]);
  assert.equal(items[0].name, "Alpha legacy");
});

test("multiple cards share complete snapshots and ignore unrelated entity/history changes", async () => {
  const { hass, requests, revise } = fixture();
  const first = [], second = [];
  const a = connectDashboard(hass, (value) => first.push(value));
  const b = connectDashboard(hass, (value) => second.push(value));
  assert.equal(requests.length, 1);
  requests[0].resolve({ alerts: [alert("one")] });
  await tick();
  assert.equal(first.at(-1).snapshot, second.at(-1).snapshot);
  hass.states["sensor.unrelated"] = { state: "on" };
  hass.states["sensor.alert_manager_main_active"].attributes.history_revision = 4;
  a.update(hass); b.update(hass);
  assert.equal(requests.length, 1);
  revise(2); a.update(hass); b.update(hass);
  assert.equal(requests.length, 2);
  a.disconnect();
  requests[1].resolve({ alerts: [] });
  await tick();
  assert.equal(first.at(-1).snapshot.alerts.length, 1);
  assert.equal(second.at(-1).snapshot.alerts.length, 0);
  b.disconnect();
});

test("a change during fetching discards stale data and performs one trailing refresh", async () => {
  const { hass, requests, revise } = fixture();
  const values = [];
  const subscription = connectDashboard(hass, (value) => values.push(value));
  revise(2); subscription.update(hass);
  revise(3); subscription.update(hass);
  requests[0].resolve({ alerts: [alert("stale")] });
  await tick();
  assert.equal(values.some((value) => value.status === "ready"), false);
  assert.equal(requests.length, 2);
  requests[1].resolve({ alerts: [alert("fresh")] });
  await tick();
  assert.equal(values.at(-1).snapshot.alerts[0].id, "fresh");
  subscription.disconnect();
});

test("disconnect, reload, persistent failure and disabled monitoring never imply no alerts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { hass, connection, requests } = fixture();
  const values = [];
  const subscription = connectDashboard(hass, (value) => values.push(value));
  connection.connected = false;
  connection.dispatchEvent(new Event("disconnected"));
  requests[0].resolve({ alerts: [] });
  await tick();
  assert.equal(values.at(-1).status, "loading");
  t.mock.timers.tick(5000);
  assert.equal(values.at(-1).status, "unavailable");
  connection.connected = true;
  connection.dispatchEvent(new Event("ready"));
  requests[1].reject({ code: "not_loaded" });
  await tick();
  assert.equal(values.at(-1).status, "loading");
  t.mock.timers.tick(1000);
  requests[2].reject({ code: "not_loaded" });
  await tick();
  t.mock.timers.tick(3000);
  requests[3].reject({ code: "not_loaded" });
  await tick();
  assert.equal(values.at(-1).status, "unavailable");
  subscription.retry();
  requests[4].resolve({ alerts: [] });
  await tick();
  assert.equal(values.at(-1).status, "ready");
  hass.states["switch.alert_manager_main_monitoring"].state = "off";
  subscription.update(hass);
  assert.equal(values.at(-1).status, "paused");
  subscription.disconnect();
  connection.dispatchEvent(new Event("ready"));
  assert.equal(requests.length, 5);
});

test("a transient failure retries once for all cards without an alert revision change", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { hass, requests } = fixture();
  const first = [], second = [];
  const a = connectDashboard(hass, (value) => first.push(value));
  const b = connectDashboard(hass, (value) => second.push(value));
  t.after(() => { a.disconnect(); b.disconnect(); });
  requests[0].reject({ code: "connection_lost" });
  await tick();
  for (let i = 0; i < 10; i += 1) { a.update(hass); b.update(hass); }
  assert.equal(requests.length, 1);
  assert.equal(first.at(-1).status, "loading");
  t.mock.timers.tick(1000);
  assert.equal(requests.length, 2);
  requests[1].resolve({ alerts: [] });
  await tick();
  assert.equal(first.at(-1).status, "ready");
  assert.equal(first.at(-1).snapshot, second.at(-1).snapshot);
  t.mock.timers.tick(30000);
  assert.equal(requests.length, 2);
});

test("pending retries are cancelled by a new revision, paused monitoring or the last disconnect", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { hass, requests, revise } = fixture();
  const values = [];
  const subscription = connectDashboard(hass, (value) => values.push(value));
  t.after(() => subscription.disconnect());
  requests[0].reject({ code: "not_loaded" });
  await tick();
  revise(2); subscription.update(hass);
  requests[1].resolve({ alerts: [] });
  await tick();
  t.mock.timers.tick(30000);
  assert.equal(requests.length, 2);
  revise(3); subscription.update(hass);
  requests[2].reject({ code: "not_loaded" });
  await tick();
  hass.states["switch.alert_manager_main_monitoring"].state = "off";
  subscription.update(hass);
  t.mock.timers.tick(30000);
  assert.equal(values.at(-1).status, "paused");
  assert.equal(requests.length, 3);
  hass.states["switch.alert_manager_main_monitoring"].state = "on";
  subscription.update(hass);
  requests[3].reject({ code: "not_loaded" });
  await tick();
  subscription.disconnect();
  const count = values.length;
  t.mock.timers.tick(30000);
  assert.equal(requests.length, 4);
  assert.equal(values.length, count);
});

test("authorization failures immediately replace cached data and do not retry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { hass, requests } = fixture();
  const values = [];
  const subscription = connectDashboard(hass, (value) => values.push(value));
  t.after(() => subscription.disconnect());
  requests[0].resolve({ alerts: [alert("private")] });
  await tick();
  subscription.retry();
  requests[1].reject({ code: "unauthorized" });
  await tick();
  assert.deepEqual(values.at(-1), { status: "admin" });
  t.mock.timers.tick(30000);
  assert.equal(requests.length, 2);
});

test("returning to a visible dashboard recovers after exhausted retries and removes its listener", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const previousDocument = globalThis.document;
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  globalThis.document = page;
  t.after(() => { globalThis.document = previousDocument; });
  const { hass, requests } = fixture();
  const values = [];
  const a = connectDashboard(hass, (value) => values.push(value));
  const b = connectDashboard(hass, () => {});
  t.after(() => { a.disconnect(); b.disconnect(); });
  requests[0].reject({ code: "not_loaded" });
  await tick();
  t.mock.timers.tick(1000);
  requests[1].reject({ code: "not_loaded" });
  await tick();
  t.mock.timers.tick(3000);
  requests[2].reject({ code: "not_loaded" });
  await tick();
  assert.equal(values.at(-1).status, "unavailable");
  t.mock.timers.tick(30000);
  page.visibilityState = "hidden";
  page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(requests.length, 3);
  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(requests.length, 4);
  requests[3].resolve({ alerts: [] });
  await tick();
  assert.equal(values.at(-1).status, "ready");
  a.disconnect(); b.disconnect();
  page.dispatchEvent(new Event("visibilitychange"));
  t.mock.timers.tick(30000);
  assert.equal(requests.length, 4);
});

test("background suspension retains the empty card until visible recovery completes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const previousDocument = globalThis.document;
  const page = Object.assign(new EventTarget(), {
    visibilityState: "visible", createElement: previousDocument.createElement,
  });
  globalThis.document = page;
  t.after(() => { globalThis.document = previousDocument; });
  const { hass, connection, requests } = fixture();
  const card = new AlertManagerCard();
  t.after(() => card.disconnectedCallback());
  card.isConnected = true;
  card.hass = hass;
  requests[0].resolve({ alerts: [] });
  await tick();
  const markup = card.shadowRoot.innerHTML;
  connection.connected = false;
  connection.dispatchEvent(new Event("disconnected"));
  page.visibilityState = "hidden";
  page.dispatchEvent(new Event("visibilitychange"));
  t.mock.timers.tick(60000);
  assert.equal(card.shadowRoot.innerHTML, markup);
  connection.connected = true;
  connection.dispatchEvent(new Event("ready"));
  requests[1].reject({ code: "connection_lost" });
  await tick();
  t.mock.timers.tick(60000);
  assert.equal(requests.length, 2);
  assert.equal(card.hidden, true);
  page.visibilityState = "visible";
  page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(card.shadowRoot.innerHTML, markup);
  requests[2].resolve({ alerts: [alert("new")] });
  await tick();
  assert.equal(card.hidden, false);
  assert.match(card.shadowRoot.innerHTML, /alert=new/);
});

test("non-admin cards fetch alerts and closed subscriptions never receive stale responses", async () => {
  const { hass, requests } = fixture();
  hass.user.is_admin = false;
  const values = [];
  const subscription = connectDashboard(hass, (value) => values.push(value));
  assert.equal(values.at(-1).status, "loading");
  assert.equal(requests.length, 1);
  const length = values.length;
  subscription.disconnect();
  requests[0].resolve({ alerts: [] });
  await tick();
  assert.equal(values.length, length);
});

test("renamed integration entities are discovered and continue driving card refreshes", async () => {
  const { hass, requests } = fixture();
  const values = [];
  const active = "sensor.alert_manager_main_active", monitoring = "switch.alert_manager_main_monitoring";
  hass.states["sensor.renamed_count"] = hass.states[active];
  hass.states["switch.renamed_monitoring"] = hass.states[monitoring];
  delete hass.states[active]; delete hass.states[monitoring];
  const mapping = { [active]: "sensor.renamed_count", [monitoring]: "switch.renamed_monitoring" };
  const subscription = connectDashboard(hass, (value) => values.push(value));
  assert.equal(requests.length, 1);
  requests[0].resolve({ alerts: [alert("one")], entity_ids: mapping });
  await tick();
  assert.equal(values.at(-1).status, "ready");
  subscription.update(hass);
  assert.equal(requests.length, 1);
  hass.states["sensor.renamed_count"] = { state: "2", attributes: { alerts_revision: 2 } };
  subscription.update(hass);
  assert.equal(requests.length, 2);
  requests[1].resolve({ alerts: [alert("two")], entity_ids: mapping });
  await tick();
  assert.equal(values.at(-1).snapshot.alerts[0].id, "two");
  hass.states["sensor.renamed_again"] = hass.states["sensor.renamed_count"];
  delete hass.states["sensor.renamed_count"];
  subscription.update(hass);
  assert.equal(requests.length, 3);
  requests[2].resolve({ alerts: [], entity_ids: { ...mapping, [active]: "sensor.renamed_again" } });
  await tick();
  assert.equal(values.at(-1).status, "ready");
  hass.states["switch.renamed_monitoring"] = { state: "off", attributes: {} };
  subscription.update(hass);
  assert.equal(values.at(-1).status, "paused");
  assert.equal(requests.length, 3);
  subscription.disconnect();
});

// A minimal DOM double tests the card contract; actual HA components are not
// replaced in production. The browser fixture covers layout independently.
class TestElement extends EventTarget {
  isConnected = false;
  hidden = false;
  attachShadow() {
    this.shadowRoot = new EventTarget();
    this.shadowRoot.innerHTML = "";
    this.shadowRoot.querySelectorAll = () => [];
    this.shadowRoot.append = (node) => { this.shadowRoot.lastAppended = node; };
    return this.shadowRoot;
  }
}
globalThis.HTMLElement = TestElement;
globalThis.window = { customCards: [] };
globalThis.customElements = { definitions: new Map(), whenDefined() { return Promise.resolve(); }, get(name) { return this.definitions.get(name); },
  define(name, value) { this.definitions.set(name, value); } };
globalThis.document = { createElement: () => new EventTarget() };
const { AlertManagerCard } = await import("../frontend-src/dashboard/card.js");
const { AlertManagerCardEditor, validateDashboardConfig } = await import("../frontend-src/dashboard/editor.js");

test("empty card hides and reappears via native visibility events, with no preview data in live mode", async () => {
  const { hass, requests, revise } = fixture();
  const card = new AlertManagerCard();
  const visible = [];
  card.addEventListener("card-visibility-changed", (event) => visible.push(event.detail.value));
  card.isConnected = true;
  card.hass = hass;
  requests[0].resolve({ alerts: [] });
  await tick();
  assert.equal(card.hidden, true);
  assert.equal(card.connectedWhileHidden, true);
  assert.equal(card.getCardSize(), 0);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /Capteur du salon/);
  card.preview = true;
  assert.equal(card.hidden, false);
  assert.match(card.shadowRoot.innerHTML, /Capteur du salon/);
  card.preview = false;
  revise(2); card.hass = hass;
  requests[1].resolve({ alerts: [alert("real")] });
  await tick();
  assert.equal(card.hidden, false);
  assert.deepEqual(visible, [false, true, false, true]);
  assert.match(card.shadowRoot.innerHTML, /alert=real/);
  card.disconnectedCallback();
});

test("card enforces group limit, escapes names, translates conditions and shows startup", () => {
  const card = new AlertManagerCard();
  card.hass = { locale: { language: "fr" } };
  card.setConfig({ max_tiles: 1 });
  card._value = { status: "ready", snapshot: { alerts: [
    alert("a", { name: '<img src=x onerror="bad">', device_id: "d", active_since: "2026-09-03T00:00:00Z", condition_key: "automatic.unavailable" }),
    alert("b", { device_id: "d", type: "rule" }), alert("c"),
  ] } };
  card._render();
  assert.equal((card.shadowRoot.innerHTML.match(/class="tile alert-link"/g) ?? []).length, 1);
  assert.match(card.shadowRoot.innerHTML, /Voir plus d’appareils/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /<img/);
  assert.match(card.shadowRoot.innerHTML, /&lt;img/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /2 alertes/);
  assert.match(card.shadowRoot.innerHTML, /class="alert-count"[^>]*>2<\/span>/);
  assert.match(card.shadowRoot.innerHTML, /class="alert-icons types"/);
  assert.equal((card.shadowRoot.innerHTML.match(/class="alert-icon"/g) ?? []).length, 2);
  card._value = { status: "ready", snapshot: { alerts: [], startup: { in_progress: true } } };
  card._render();
  assert.equal(card.hidden, true);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /mdi:timer-sand/);
  card._value = { status: "unavailable" };
  card._render();
  assert.match(card.shadowRoot.innerHTML, /indisponible/);
});

test("editor validates YAML and emits native config-changed events", () => {
  for (const max_tiles of [0, 101, 1.5, "5"]) assert.throws(() => validateDashboardConfig({ max_tiles }, "fr"));
  assert.equal(validateDashboardConfig({}, "en").max_tiles, 5);
  const editor = new AlertManagerCardEditor();
  editor.setConfig({ type: "custom:alert-manager-card", max_tiles: 5 });
  let config;
  editor.addEventListener("config-changed", (event) => { config = event.detail.config; });
  editor._form.dispatchEvent(new CustomEvent("value-changed", { detail: { value: { max_tiles: 3, label: "home" } } }));
  assert.deepEqual(config, { type: "custom:alert-manager-card", max_tiles: 3, labels: ["home"] });
});

test("device deep links replace stale filters, retain the label and allow another visit", () => {
  const panel = { _tableState: { overview: { search: "stale", filters: {} } },
    _resetTableFilters() { this._tableState.overview.filters = { status: ["active"] }; },
    _render() {}, _tableRows: () => [],
  };
  window.location = { search: "?device=one&label=home" };
  openAlertDeepLink.call(panel);
  assert.deepEqual(panel._tableState.overview.filters, { status: ["active"], device: ["id:one"], labels: ["home"], exclude_labels: [], exclude_packs: [] });
  assert.equal(panel._tableState.overview.search, "");
  window.location.search = "";
  openAlertDeepLink.call(panel);
  window.location.search = "?device=two";
  openAlertDeepLink.call(panel);
  assert.deepEqual(panel._tableState.overview.filters.device, ["id:two"]);
  window.location.search = "?dashboard=1&label=home";
  openAlertDeepLink.call(panel);
  assert.deepEqual(panel._tableState.overview.filters.device, []);
  assert.deepEqual(panel._tableState.overview.filters.labels, ["home"]);
});

test("appearance settings reject invalid YAML and preserve existing configurations", () => {
  for (const alignment of [null, "top", '<img src=x>']) {
    assert.throws(() => validateDashboardConfig({ alignment }, "fr"), /alignement/);
  }
  for (const icon_color of ["red; display:none", [], [0, 1], [0, 1, 256], [-1, 0, 0], [0.5, 0, 0], ["0", 0, 0]]) {
    assert.throws(() => validateDashboardConfig({ icon_color }, "en"), /color/);
  }
  assert.deepEqual(validateDashboardConfig({ max_tiles: 3, label: "home" }), { max_tiles: 3, labels: ["home"] });
  const card = new AlertManagerCard();
  card.preview = true;
  for (const alignment of ["left", "center", "right"]) {
    card.setConfig({ alignment, icon_color: [255, 152, 0] });
    assert.match(card.shadowRoot.innerHTML, new RegExp(`data-alignment="${alignment}" style=`));
    assert.match(card.shadowRoot.innerHTML, /--alert-icon-color: #ff9800/);
  }
  card.setConfig({});
  assert.match(card.shadowRoot.innerHTML, /data-alignment="left" style="--alert-icon-color: var\(--state-icon-color\)/);
});

test("editor translates appearance controls and allows clearing the custom color", () => {
  const editor = new AlertManagerCardEditor();
  editor.hass = { locale: { language: "fr" } };
  editor.setConfig({ max_tiles: 5, label: "home", alignment: "center", icon_color: [0, 128, 255] });
  assert.deepEqual(editor._form.schema.find((field) => field.name === "alignment").selector.select.options,
    [{ value: "left", label: "Gauche" }, { value: "center", label: "Centre" }, { value: "right", label: "Droite" }]);
  assert.match(editor._form.computeHelper({ name: "icon_color" }), /type d’alerte/);
  let config;
  editor.addEventListener("config-changed", (event) => { config = event.detail.config; });
  editor._form.dispatchEvent(new CustomEvent("value-changed", { detail: { value: { icon_color: undefined, alignment: "right" } } }));
  assert.deepEqual(config, { max_tiles: 5, labels: ["home"], alignment: "right" });
});

test("native palette colors resolve through the theme and previous RGB colors remain editable", () => {
  const card = new AlertManagerCard();
  for (const color of ["primary", "accent", "red", "deep-purple", "light-grey"]) {
    card.setConfig({ icon_color: color });
    assert.match(card.shadowRoot.innerHTML, new RegExp(`--alert-icon-color: var\\(--${color}-color\\)`));
  }
  card.setConfig({ icon_color: "state" });
  assert.match(card.shadowRoot.innerHTML, /--alert-icon-color: var\(--state-icon-color\)/);
  const editor = new AlertManagerCardEditor();
  editor.setConfig({ icon_color: [0, 128, 255] });
  assert.equal(editor._form.data.icon_color, "#0080ff");
  assert.deepEqual(editor._form.schema.find((field) => field.name === "icon_color").selector,
    { ui_color: { include_state: true, default_color: "state" } });
  for (const icon_color of ['red" onmouseover="bad', "</style><script>bad</script>", "var(--red);display:none"]) {
    assert.throws(() => card.setConfig({ icon_color }));
  }
});

test("custom CSS validates, uses the native editor and can be cleared without losing settings", () => {
  for (const alert_styles of [null, 1, false, [], {}]) {
    assert.throws(() => validateDashboardConfig({ alert_styles }, "fr"), /CSS personnalisé/);
    assert.throws(() => validateDashboardConfig({ alert_styles }, "en"), /Custom CSS/);
  }
  const editor = new AlertManagerCardEditor();
  editor.hass = { locale: { language: "fr" } };
  const initial = { max_tiles: 3, icon_color: "blue", labels: ["home"], exclude_labels: ["maintenance"] };
  editor.setConfig({ ...initial, style: "bubble" });
  assert.deepEqual(editor._config, initial);
  assert.equal(editor._form.schema.some((field) => field.name === "style"), false);
  assert.deepEqual(editor._form.schema.find((field) => field.name === "alert_styles").selector,
    { text: { multiline: true } });
  assert.equal(editor._form.computeLabel({ name: "alert_styles" }), "CSS personnalisé (facultatif)");
  assert.match(editor._form.computeHelper({ name: "alert_styles" }), /\.alert-tile/);
  let config;
  editor.addEventListener("config-changed", (event) => { config = event.detail.config; });
  const css = ".alert-title {\n  font-size: 16px;\n}";
  editor._form.dispatchEvent(new CustomEvent("value-changed", { detail: { value: { alert_styles: css } } }));
  assert.deepEqual(config, { ...initial, alert_styles: css });
  editor.setConfig(config);
  assert.equal(editor._form.data.alert_styles, css);
  editor.hass = { locale: { language: "en" } };
  assert.equal(editor._form.computeLabel({ name: "alert_styles" }), "Custom CSS (optional)");
  for (const cleared of ["", undefined, null]) {
    editor.setConfig({ ...initial, alert_styles: css });
    editor._form.dispatchEvent(new CustomEvent("value-changed", { detail: { value: { alert_styles: cleared } } }));
    assert.deepEqual(config, initial);
  }
  for (const style of ["classic", "bubble"]) {
    const legacy = { ...initial, style, alert_styles: css };
    assert.deepEqual(validateDashboardConfig(legacy), { ...initial, alert_styles: css });
    assert.equal(legacy.style, style);
  }
});

test("custom CSS is text in a card-local stylesheet and updates, survives renders and clears", () => {
  const card = new AlertManagerCard();
  const other = new AlertManagerCard();
  const css = '.alert-title::after { content: "<>&"; }\n/* </style><img src=x onerror="bad"> */';
  card.preview = true;
  card.setConfig({ alert_styles: css });
  assert.equal(card.shadowRoot.lastAppended.textContent, css);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /<img|onerror/);
  assert.notEqual(card._alertStyles, other._alertStyles);
  other.setConfig({});
  assert.equal(other.shadowRoot.lastAppended.textContent, "");
  card.hass = { locale: { language: "fr" } };
  assert.equal(card.shadowRoot.lastAppended.textContent, css);
  card.setConfig({ alert_styles: ".alert-title { font-size: 18px; }" });
  assert.equal(card.shadowRoot.lastAppended.textContent, ".alert-title { font-size: 18px; }");
  card.setConfig({});
  assert.equal(card.shadowRoot.lastAppended.textContent, "");
  assert.match(card.shadowRoot.innerHTML, /class="alert-tile"/);
});

test("legacy single-row styles cannot clip strip text or squeeze tile names behind the wave", () => {
  const card = new AlertManagerCard();
  const css = ".alert-tile { height: 56px; } .alert-link { height: 54px; display: flex; padding: 0 9px; }";
  const alerts = Array.from({ length: 10 }, (_, index) =>
    alert("valve" + index, { device_name: "Valve " + index, type: "flapping", condition: "Unstable" }));
  card._width = 1040;
  card._value = { status: "ready", snapshot: { alerts } };
  card.setConfig({ alert_styles: css });
  toggleBand(card);
  const [styles, band] = card.shadowRoot.innerHTML.split("</style>");
  assert.match(styles, /\.tiles \.alert-tile, \.tile-tail > \.overflow\s*\{[^}]*height: 56px;/);
  assert.match(styles, /\.tiles a\s*\{[^}]*height: 100%;/);
  assert.match(styles, /\.alert-tile \.tile\s*\{[^}]*grid-template-columns: auto minmax\(0, 1fr\);/);
  assert.match(band, /class="band"/);
  assert.equal((band.match(/class="name alert-title"/g) ?? []).length, 10);
  assert.equal((band.match(/class="message alert-message"/g) ?? []).length, 10);
  assert.doesNotMatch(band, /data-key="overflow"/);
  assert.doesNotMatch(band, /class="alert-reading"/);

  card._value.snapshot.alerts = [alerts[0], alert("switch", { value: 5, unit: "%" })];
  card._render();
  const [tileStyles, tiles] = card.shadowRoot.innerHTML.split("</style>");
  assert.match(tileStyles, /\.alert-tile \.tile\s*\{[^}]*display: grid;/);
  assert.match(tileStyles, /\.tile-meta\s*\{[^}]*display: flex;/);
  assert.match(tileStyles, /\.tile > \.am-signature\s*\{[^}]*width: min\(18cqi, 68px\)/);
  assert.match(tileStyles, /\.tile-signal \.am-signature\s*\{[^}]*position: absolute/);
  assert.match(tileStyles, /\.tile \.name,[^{]*\{[^}]*white-space: nowrap;/);
  assert.doesNotMatch(tiles, /class="band"/);
  assert.match(tiles, />Valve 0<\/div>/);
  assert.match(tiles, /class="alert-reading"[^>]*>5<small> %<\/small>/);
  assert.equal(card.shadowRoot.lastAppended.textContent, css);
});

test("custom styling keeps grouping, navigation, age, limits and startup with stable selectors", () => {
  const card = new AlertManagerCard();
  card.hass = { locale: { language: "fr" } };
  const config = { max_tiles: 1, labels: ["home"], exclude_labels: ["maintenance"], show_age: true, icon_color: "red" };
  const items = [
    alert("a", { device_id: "d", type: "unavailable", labels: ["home"], active_since: "2026-09-03T00:00:00Z" }),
    alert("b", { device_id: "d", labels: ["home"] }),
    alert("excluded", { device_id: "d", labels: ["home", "maintenance"] }),
    alert("ack", { device_id: "d", labels: ["home"], acknowledged: true }),
    alert("other", { labels: ["home"] }),
  ];
  card._value = { status: "ready", snapshot: { alerts: items } };
  card.setConfig(config);
  const markup = () => card.shadowRoot.innerHTML.split("</style>")[1];
  const links = () => [...markup().matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  const initialLinks = links();
  assert.match(markup(), /class="alert-icons types"/);
  card.setConfig({ ...config, alert_styles: ".alert-tile { border-radius: 34px; }" });
  assert.deepEqual(links(), initialLinks);
  assert.equal(card._tileCount, 1);
  assert.match(markup(), /--alert-icon-color: var\(--red-color\)/);
  assert.match(markup(), /class="alert-count" aria-hidden="true">2<\/span>/);
  assert.match(markup(), /data-grouped="true"/);
  for (const selector of ["alert-link", "alert-icon", "alert-content", "alert-title", "alert-message", "alert-age"]) {
    assert.ok(markup().includes(selector));
  }
  assert.match(markup(), /data-age="2026-09-01T12:00:00.000Z"/);
  assert.match(markup(), /\+1<\/span>/);
  for (const type of ["battery", "unavailable"]) assert.ok(markup().includes(card._typeName(type)));
  card._value.snapshot.startup = { in_progress: true };
  card._render();
  assert.match(markup(), /mdi:timer-sand/);
  assert.match(markup(), /\+1<\/span>/);
  assert.deepEqual(links(), initialLinks);
  assert.equal(card.shadowRoot.lastAppended.textContent, ".alert-tile { border-radius: 34px; }");
  card.setConfig({ ...config, group_by_device: false });
  assert.doesNotMatch(markup(), /class="alert-count"/);
  assert.match(markup(), /data-grouped="false"/);
  assert.match(markup(), /overview\?alert=a/);
  card._value = { status: "ready", snapshot: { alerts: [] } };
  card._render();
  assert.equal(card.hidden, true);
});

test("overflow stays inside the tile row and counts hidden tiles after filtering and grouping", () => {
  const card = new AlertManagerCard();
  card.hass = { locale: { language: "fr" } };
  card.setConfig({ max_tiles: 1, label: "a&b", alignment: "center" });
  card._value = { status: "ready", snapshot: { alerts: [
    alert("first", { labels: ["a&b"], active_since: "2026-09-03T00:00:00Z" }),
    alert("second", { labels: ["a&b"], device_id: "d" }),
    alert("third", { labels: ["a&b"], device_id: "d" }),
    alert("excluded"),
  ] } };
  card._render();
  assert.match(card.shadowRoot.innerHTML, /<ha-card class="overflow">/);
  assert.match(card.shadowRoot.innerHTML, /aria-label="Voir plus d’appareils : 1 supplémentaires"/);
  assert.match(card.shadowRoot.innerHTML, /dashboard=1&amp;label=a%26b/);
  assert.match(card.shadowRoot.innerHTML, /\+1<\/span>/);
  assert.match(card.shadowRoot.innerHTML, /<\/a><\/ha-card><\/div><\/div><\/div>$/);
  card.setConfig({ max_tiles: 2, label: "a&b" });
  assert.doesNotMatch(card.shadowRoot.innerHTML, /class="overflow"/);
});

test("compact coherence text keeps full details and custom rule messages intact", () => {
  const card = new AlertManagerCard();
  card.hass = { locale: { language: "fr" } };
  const coherence = alert("coherence", { type: "coherence", name: "Cohérence de la configuration",
    condition: "3 problèmes de cohérence de configuration", condition_params: { count: 3 } });
  const tile = card._tile(dashboardGroups([coherence])[0]);
  assert.match(tile, /title="Cohérence de la configuration">Cohérence<\/div>/);
  assert.match(tile, /title="3 problèmes de cohérence de configuration">3 problèmes détectés<\/div>/);
  coherence.condition_params.count = 1;
  assert.match(card._tile(dashboardGroups([coherence])[0]), />1 problème détecté<\/div>/);
  const rule = alert("custom", { type: "rule", message: 'Mon message <personnalisé>', condition: "Status on" });
  const customTile = card._tile(dashboardGroups([rule])[0]);
  assert.match(customTile, /title="Mon message &lt;personnalisé&gt;">Mon message &lt;personnalisé&gt;<\/div>/);
  assert.doesNotMatch(customTile, /Status on/);
});

test("startup retains restored alerts and combines the hourglass with overflow", () => {
  const card = new AlertManagerCard();
  card.hass = { locale: { language: "fr" } };
  card.setConfig({ max_tiles: 1, alignment: "right", label: "home" });
  const snapshot = { alerts: [alert("restored-a", { labels: ["home"] }),
    alert("restored-b", { labels: ["home"] })], startup: { in_progress: true } };
  card._value = { status: "ready", snapshot };
  for (const preview of [false, true]) {
    card.preview = preview;
    assert.equal(card.hidden, false);
    assert.match(card.shadowRoot.innerHTML, /class="tile-tail"><ha-card class="alert-tile"/);
    assert.match(card.shadowRoot.innerHTML, /data-alignment="right"/);
    assert.match(card.shadowRoot.innerHTML, /alert=restored-a/);
    assert.match(card.shadowRoot.innerHTML, /mdi:timer-sand/);
    assert.match(card.shadowRoot.innerHTML, /Démarrage en cours : les alertes connues/);
    assert.match(card.shadowRoot.innerHTML, /\+1<\/span>/);
    assert.equal((card.shadowRoot.innerHTML.match(/class="overflow"/g) ?? []).length, 1);
    assert.match(card.shadowRoot.innerHTML, /href="\/alert-manager\/overview\?dashboard=1&amp;label=home"/);
    assert.doesNotMatch(card.shadowRoot.innerHTML, /Capteur du salon/);
  }
  card.preview = false;
  snapshot.startup.in_progress = false;
  card._render();
  assert.match(card.shadowRoot.innerHTML, /restored-a/);
  assert.match(card.shadowRoot.innerHTML, /<ha-ripple><\/ha-ripple>/);
  assert.match(card.shadowRoot.innerHTML, /class="overflow"/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /mdi:timer-sand/);
  snapshot.alerts = [];
  card._render();
  assert.equal(card.hidden, true);
});

test("startup hourglass without overflow disappears when reevaluation completes", () => {
  const card = new AlertManagerCard();
  const snapshot = { alerts: [alert("known")], startup: { in_progress: true } };
  card._value = { status: "ready", snapshot };
  card._render();
  assert.match(card.shadowRoot.innerHTML, /alert=known/);
  assert.match(card.shadowRoot.innerHTML, /mdi:timer-sand/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /\+0<\/span>/);
  assert.match(card.shadowRoot.innerHTML, /Starting up: known alerts are being reevaluated/);
  snapshot.startup.in_progress = false;
  card._render();
  assert.match(card.shadowRoot.innerHTML, /alert=known/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /class="overflow"|class="tile-tail"|mdi:timer-sand/);
});

test("startup without matching active alerts uses no space, including in preview", () => {
  const card = new AlertManagerCard();
  card.setConfig({ label: "home" });
  for (const alerts of [[], [alert("excluded"), alert("pending", { active_since: null, labels: ["home"] }),
    alert("ack", { acknowledged: true, labels: ["home"] })]]) {
    card._value = { status: "ready", snapshot: { alerts, startup: { in_progress: true } } };
    for (const preview of [false, true]) {
      card.preview = preview;
      assert.equal(card.hidden, true);
      assert.equal(card.getCardSize(), 0);
      assert.doesNotMatch(card.shadowRoot.innerHTML, /<ha-card>|mdi:timer-sand|class="overflow"/);
    }
  }
});

for (const alerts of [[], [alert("retained")]]) {
  test(`reattaching retains ${alerts.length ? "tiles" : "an empty card"} until refresh completes`, async () => {
    const { hass, requests } = fixture();
    const card = new AlertManagerCard();
    card.isConnected = true;
    card.hass = hass;
    requests[0].resolve({ alerts });
    await tick();
    const markup = card.shadowRoot.innerHTML;
    const hidden = card.hidden;
    card.isConnected = false;
    card.disconnectedCallback();
    card.isConnected = true;
    card.connectedCallback();
    assert.equal(requests.length, 2);
    assert.equal(card.shadowRoot.innerHTML, markup);
    assert.equal(card.hidden, hidden);
    requests[1].resolve({ alerts: [alert("updated")] });
    await tick();
    assert.match(card.shadowRoot.innerHTML, /alert=updated/);
    assert.doesNotMatch(card.shadowRoot.innerHTML, /alert=retained/);
    card.disconnectedCallback();
  });

  test(`a recreated card retains ${alerts.length ? "tiles" : "an empty card"} through reconnect and a transient error`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { hass, connection, requests } = fixture();
    const first = new AlertManagerCard();
    first.isConnected = true;
    first.hass = hass;
    requests[0].resolve({ alerts });
    await tick();
    const markup = first.shadowRoot.innerHTML;
    const hidden = first.hidden;
    first.isConnected = false;
    first.disconnectedCallback();
    connection.connected = false;
    const card = new AlertManagerCard();
    t.after(() => card.disconnectedCallback());
    card.isConnected = true;
    card.hass = hass;
    assert.equal(card.shadowRoot.innerHTML, markup);
    assert.equal(card.hidden, hidden);
    assert.equal(requests.length, 1);
    t.mock.timers.tick(4000);
    assert.equal(card.shadowRoot.innerHTML, markup);
    connection.connected = true;
    connection.dispatchEvent(new Event("ready"));
    requests[1].reject({ code: "connection_lost" });
    await tick();
    assert.equal(card.shadowRoot.innerHTML, markup);
    t.mock.timers.tick(1000);
    assert.equal(card.shadowRoot.innerHTML, markup);
    requests[2].resolve({ alerts: [alert("updated")] });
    await tick();
    assert.equal(card.hidden, false);
    assert.match(card.shadowRoot.innerHTML, /alert=updated/);
    t.mock.timers.tick(30000);
    assert.equal(requests.length, 3);
    assert.doesNotMatch(card.shadowRoot.innerHTML, /indisponible/);
  });

  test(`a persistent disconnection exposes an error after retaining ${alerts.length ? "tiles" : "an empty card"}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { hass, connection, requests } = fixture();
    const card = new AlertManagerCard();
    t.after(() => card.disconnectedCallback());
    card.isConnected = true;
    card.hass = hass;
    requests[0].resolve({ alerts });
    await tick();
    const markup = card.shadowRoot.innerHTML;
    connection.connected = false;
    connection.dispatchEvent(new Event("disconnected"));
    t.mock.timers.tick(2500);
    card.hass = hass;
    assert.equal(card.shadowRoot.innerHTML, markup);
    t.mock.timers.tick(2500);
    assert.equal(card.hidden, false);
    assert.match(card.shadowRoot.innerHTML, /indisponible/);
    assert.equal(requests.length, 1);
    // HA state delivery can resume before its ready event is handled.
    connection.connected = true;
    card.hass = hass;
    assert.equal(requests.length, 2);
    requests[1].resolve({ alerts: [] });
    await tick();
    assert.equal(card.hidden, true);
  });
}

test("WebSocket reconnect keeps tiles, discards in-flight data and exposes persistent refresh errors", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { hass, connection, requests, revise } = fixture();
  const card = new AlertManagerCard();
  card.isConnected = true;
  card.hass = hass;
  requests[0].resolve({ alerts: [alert("retained")] });
  await tick();
  const markup = card.shadowRoot.innerHTML;
  revise(2); card.hass = hass;
  connection.connected = false;
  connection.dispatchEvent(new Event("disconnected"));
  card.hass = hass;
  requests[1].resolve({ alerts: [] });
  await tick();
  assert.equal(card.shadowRoot.innerHTML, markup);
  connection.connected = true;
  connection.dispatchEvent(new Event("ready"));
  assert.equal(card.shadowRoot.innerHTML, markup);
  requests[2].reject({ code: "not_loaded" });
  await tick();
  assert.equal(card.shadowRoot.innerHTML, markup);
  t.mock.timers.tick(1000);
  requests[3].reject({ code: "not_loaded" });
  await tick();
  t.mock.timers.tick(3000);
  requests[4].reject({ code: "not_loaded" });
  await tick();
  assert.match(card.shadowRoot.innerHTML, /indisponible/);
  card._subscription.retry();
  requests[5].resolve({ alerts: [] });
  await tick();
  assert.equal(card.hidden, true);
  card.disconnectedCallback();
});

test("a different HA connection does not reuse the previous snapshot", async () => {
  const first = fixture(), second = fixture();
  const card = new AlertManagerCard();
  card.isConnected = true;
  card.hass = first.hass;
  first.requests[0].resolve({ alerts: [alert("private")] });
  await tick();
  card.hass = second.hass;
  assert.doesNotMatch(card.shadowRoot.innerHTML, /alert=private/);
  second.requests[0].resolve({ alerts: [] });
  await tick();
  assert.equal(card.hidden, true);
  card.disconnectedCallback();
});


test("group link selects device IDs with matching facet and preserves label filtering", () => {
  const items = [alert("a", { device_id: "one", device_name: "Cloudflared" }),
    alert("b", { device_id: "one", device_name: "Cloudflared" })];
  window.location = { search: dashboardTarget(dashboardGroups(items)[0], "home").split("?")[1] };
  const panel = { _tableState: { overview: { search: "stale", filters: {} } },
    _resetTableFilters() { this._tableState.overview.filters = {}; },
    _render() {}, _filterValues: filterValues, _dateMatches: () => true,
    _compareTableRows: () => 0,
  };
  openAlertDeepLink.call(panel);
  const rows = [
    ...items.map((source) => ({ id: source.id, source, status: "active", device: source.device_name, labelIds: ["home"] })),
    { id: "same-name", source: { device_id: "two" }, device: "Cloudflared", labelIds: ["home"] },
    { id: "other-label", source: { device_id: "one" }, device: "Cloudflared", labelIds: [] },
  ];
  assert.deepEqual(filteredTableRows.call(panel, "overview", rows).map((row) => row.id), ["a", "b"]);
  const options = historyFacetOptions(rows, "device", (key) => key);
  assert.ok(options.some((option) => option.value === panel._tableState.overview.filters.device[0] && option.label === "Cloudflared"));
  Object.assign(panel, { _t: (key) => key, _facetOptions: () => [],
    _renderDateFilter: () => "", _renderFacetFilter: renderFacetFilter });
  rows.forEach((row) => { row.labels = []; });
  assert.match(renderFilterPane.call(panel, "overview", rows), /<ha-checkbox[^>]*data-filter-value="id:one" checked/);
  panel._tableState.overview.filters = { device: ["Cloudflared"] };
  assert.equal(filteredTableRows.call(panel, "overview", rows).length, 4);
  assert.match(renderFilterPane.call(panel, "overview", rows), /<ha-checkbox[^>]*data-filter-value="Cloudflared" checked/);
});

test("card options normalize legacy labels and reject malformed YAML", () => {
  assert.deepEqual(validateDashboardConfig({ label: "home" }).labels, ["home"]);
  assert.deepEqual(validateDashboardConfig({ label: "home", labels: [] }).labels, []);
  assert.deepEqual(validateDashboardConfig({ labels: ["home", "home"] }).labels, ["home"]);
  for (const max_tiles_mobile of [0, 101, 2.5, "2", false]) {
    assert.throws(() => validateDashboardConfig({ max_tiles_mobile }));
  }
  for (const max_tiles_mobile of [undefined, null, ""]) {
    assert.equal(validateDashboardConfig({ max_tiles_mobile }).max_tiles_mobile, undefined);
  }
  for (const config of [{ labels: "home" }, { labels: [2] }, { exclude_labels: [""] },
    { exclude_labels: null }, { show_age: "true" }, { group_by_device: 0 }, { sort: "priority" }]) {
    assert.throws(() => validateDashboardConfig(config));
  }
  const editor = new AlertManagerCardEditor();
  editor.setConfig({ type: "custom:alert-manager-card", label: "home", max_tiles_mobile: 2 });
  assert.deepEqual(editor._form.data.labels, ["home"]);
  for (const name of ["labels", "exclude_labels"]) {
    assert.deepEqual(editor._form.schema.find((field) => field.name === name).selector, { label: { multiple: true } });
  }
  let emitted;
  editor.addEventListener("config-changed", (event) => { emitted = event.detail.config; });
  const edited = { ...editor._form.data, labels: [], exclude_labels: ["maintenance"],
    max_tiles_mobile: null, sort: "oldest", show_age: true, group_by_device: false };
  editor._form.dispatchEvent(new CustomEvent("value-changed", { detail: { value: edited } }));
  assert.equal(emitted.label, undefined);
  assert.equal(emitted.max_tiles_mobile, undefined);
  assert.deepEqual(emitted.labels, []);
  editor.setConfig(JSON.parse(JSON.stringify(emitted)));
  for (const key of ["labels", "exclude_labels", "sort", "show_age", "group_by_device"]) {
    assert.deepEqual(editor._form.data[key], edited[key]);
  }
});

test("multi-label inclusion is OR and exclusions precede grouping and age", () => {
  const items = [
    alert("a", { device_id: "d", labels: ["home"], active_since: "2026-09-02T00:00:00Z" }),
    alert("b", { device_id: "d", labels: ["outside"], active_since: "2026-09-03T00:00:00Z" }),
    alert("excluded-old", { device_id: "d", labels: ["home", "maintenance"], active_since: "2020-01-01T00:00:00Z" }),
    alert("excluded-group", { device_id: "gone", labels: ["outside", "maintenance"] }),
    alert("ack", { labels: ["home"], acknowledged: true }),
    alert("pending", { labels: ["home"], active_since: null }),
    alert("resolved", { labels: ["home"], resolved_at: "2026-09-03T00:00:00Z" }),
    alert("entity-label"), alert("other"),
  ];
  const config = { labels: ["home", "outside"], exclude_labels: ["maintenance"] };
  const hass = { entities: { "sensor.entity-label": { labels: ["outside"] } } };
  const groups = dashboardGroups(items, config, hass);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].alerts.map((item) => item.id), ["a", "b"]);
  assert.equal(groups[0].oldest, Date.parse("2026-09-02T00:00:00Z"));
  assert.deepEqual(dashboardGroups(items, { ...config, group_by_device: false }, hass)
    .map((group) => group.alerts[0].id), ["b", "a", "entity-label"]);
  assert.equal(dashboardGroups(items, { exclude_labels: ["home", "outside"] }, hass).length, 1);
});

test("the native editor saves and clears automatic rule exclusions", () => {
  const editor = new AlertManagerCardEditor();
  editor.hass = { locale: { language: "fr" } };
  editor.setConfig({ exclude_packs: ["update_available", "update_available"] });
  assert.deepEqual(editor._form.data.exclude_packs, ["update_available"]);
  const field = editor._form.schema.find(({ name }) => name === "exclude_packs");
  assert.equal(editor._form.computeLabel(field), "Règles automatiques à masquer");
  assert.equal(field.selector.select.multiple, true);
  assert.deepEqual(field.selector.select.options.find(({ value }) => value === "update_available"),
    { value: "update_available", label: "Mises à jour disponibles" });
  let emitted;
  editor.addEventListener("config-changed", (event) => { emitted = event.detail.config; });
  editor._form.dispatchEvent(new CustomEvent("value-changed", { detail: { value: { exclude_packs: [] } } }));
  assert.deepEqual(emitted.exclude_packs, []);
  for (const exclude_packs of ["battery", null, ["rule"], ["coherence"], ["constructor"], [17]]) {
    assert.throws(() => validateDashboardConfig({ exclude_packs }));
  }
});

test("automatic rule exclusions affect groups, age, overflow and card visibility", () => {
  const updates = [alert("update-shared", { type: "update_available", device_id: "device", active_since: "2026-08-01T00:00:00Z" }),
    alert("update-other", { type: "update_available", device_id: "other" })];
  const custom = alert("custom", { type: "rule", device_id: "device", rule_name: "Mises à jour disponibles" });
  const card = new AlertManagerCard();
  card._value = { status: "ready", snapshot: { alerts: [...updates, custom] } };
  card.setConfig({ max_tiles: 1, show_age: true, exclude_packs: ["update_available"] });
  assert.match(card.shadowRoot.innerHTML, /data-grouped="false".*href="\/alert-manager\/overview\?alert=custom"/);
  assert.match(card.shadowRoot.innerHTML, /data-age="2026-09-01T12:00:00.000Z"/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /mdi:update|data-key="overflow"|class="alert-count"/);
  card._value.snapshot.alerts = updates;
  card._render();
  assert.equal(card.hidden, true);
  card.setConfig({ exclude_packs: [] });
  assert.equal(card.hidden, false);
});

test("automatic types use theme colors and individual icons in single and mixed tiles", () => {
  const card = new AlertManagerCard();
  card.hass = { locale: { language: "fr" } };
  card._value = { status: "ready", snapshot: { alerts: [
    alert("update-single", { type: "update_available" }),
    alert("update-grouped", { type: "update_available", device_id: "shared" }),
    alert("battery", { device_id: "shared" }),
  ] } };
  card.setConfig({});
  const markup = card.shadowRoot.innerHTML;
  assert.match(markup, /data-automatic-colors>/);
  assert.match(markup, /\[data-alert-type="update_available"\] \{ --alert-icon-color: var\(--blue-color/);
  assert.match(markup, /\[data-alert-type="battery"\] \{ --alert-icon-color: var\(--amber-color/);
  assert.match(markup, /data-grouped="false" data-alert-type="update_available"/);
  assert.match(markup, /data-grouped="true"><a[^>]+data-key="device:shared"/);
  assert.equal((markup.match(/icon="mdi:update" data-alert-type="update_available" role="img" aria-label="Mises à jour disponibles"/g) ?? []).length, 2);
  assert.match(markup, /icon="mdi:battery-low" data-alert-type="battery"/);
  card.setConfig({ icon_color: "green" });
  assert.match(card.shadowRoot.innerHTML, /style="--alert-icon-color: var\(--green-color\)">/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /data-automatic-colors>/);
});

test("the native state color restores automatic colors, including custom rules and coherence", () => {
  const card = new AlertManagerCard();
  card._value = { status: "ready", snapshot: { alerts: [
    alert("rule", { type: "rule" }), alert("coherence", { type: "coherence" }),
    alert("battery"), alert("other", { type: "constructor" }),
  ] } };
  card.setConfig({});
  const automatic = card.shadowRoot.innerHTML;
  card.setConfig({ icon_color: "state" });
  assert.equal(card.shadowRoot.innerHTML, automatic);
  assert.match(automatic, /data-automatic-colors>/);
  assert.match(automatic, /icon="mdi:format-list-checks" data-alert-type="rule"/);
  assert.match(automatic, /icon="mdi:check-network-outline" data-alert-type="coherence"/);
  assert.match(automatic, /icon="mdi:alert-circle" data-alert-type="alert"/);
  for (const type of ["rule", "coherence", "alert"]) {
    assert.ok(automatic.includes(`[data-alert-type="${type}"] { --alert-icon-color: var(--red-color`));
  }
  card.setConfig({ icon_color: "#112233" });
  assert.doesNotMatch(card.shadowRoot.innerHTML, /data-automatic-colors>/);
  assert.match(card.shadowRoot.innerHTML, /--alert-icon-color: #112233/);
  assert.match(card.shadowRoot.innerHTML, /icon="mdi:battery-low"/);
});

test("custom rule icons use the HA state without rebuilding the tile on state updates", (t) => {
  customElements.define("ha-state-icon", class {});
  t.after(() => customElements.definitions.delete("ha-state-icon"));
  const card = new AlertManagerCard();
  const id = "sensor.fan";
  const icon = { localName: "ha-state-icon", dataset: { ruleEntity: id } };
  const state = { entity_id: id, attributes: { icon: "mdi:fan" }, state: "on" };
  const hass = { states: { [id]: state }, entities: {} };
  card.hass = hass;
  card.shadowRoot.querySelectorAll = (selector) => selector === "[data-rule-entity]" ? [icon] : [];
  card._value = { status: "ready", snapshot: { alerts: [alert("fan", { type: "rule" })] } };
  card.setConfig({});
  assert.match(card.shadowRoot.innerHTML, /<ha-state-icon class="alert-icon" data-rule-entity="sensor.fan" data-alert-type="rule"/);
  assert.equal(icon.stateObj, state);
  assert.equal(icon.icon, undefined);
  const render = t.mock.method(card, "_render");
  const next = { ...state, state: "off", attributes: { icon: "mdi:fan-off" } };
  card.hass = { ...hass, states: { [id]: next } };
  assert.equal(icon.stateObj, next);
  card.hass = { ...hass, states: {} };
  assert.equal(icon.stateObj, undefined);
  assert.equal(icon.icon, ALERT_APPEARANCE.rule.icon);
  assert.equal(render.mock.callCount(), 0);
  card.hass = { states: {}, entities: { [id]: { icon: "mdi:fan" } } };
  assert.equal(icon.icon, "mdi:fan");
  card.hass = hass;
  assert.equal(icon.stateObj, state);
  assert.equal(icon.icon, undefined);
});

test("rule icons fall back safely and mixed device groups only use unambiguous entity icons", () => {
  const card = new AlertManagerCard();
  card.hass = { entities: { "sensor.fan": { icon: "mdi:fan" } }, states: {
    "sensor.bad": { attributes: { icon: 'mdi:test"><img src=x>' } },
    "sensor.temp": { attributes: { device_class: "temperature" } },
  } };
  const rule = (id, entity_id) => alert(id, { type: "rule", device_id: "one", entity_id });
  const render = (...alerts) => {
    card._value = { status: "ready", snapshot: { alerts } };
    card.setConfig({});
    return card.shadowRoot.innerHTML.split("</style>")[1];
  };
  const battery = alert("a", { device_id: "one", entity_id: "sensor.temp" });
  const fan = rule("b", "sensor.fan");
  assert.match(render(rule("c", "sensor.temp")), /icon="mdi:thermometer"/);
  assert.doesNotMatch(render(rule("c", "sensor.bad")), /<img/);
  assert.match(render(rule("c", null)), /icon="mdi:format-list-checks"/);
  const mixed = render(battery, fan, rule("d", "sensor.fan"));
  assert.match(mixed, /icon="mdi:fan" data-alert-type="rule"/);
  assert.match(mixed, /icon="mdi:battery-low" data-alert-type="battery"/);
  assert.equal(mixed.match(/class="alert-icon"/g).length, 2);
  assert.match(render(fan, rule("e", "sensor.temp")), /icon="mdi:format-list-checks"/);
});

test("all sort orders use retained activations or displayed names with stable ties", () => {
  const items = [alert("a", { device_id: "d", device_name: "Zulu", active_since: "2026-09-01T00:00:00Z" }),
    alert("b", { device_id: "d", device_name: "Zulu", active_since: "2026-09-05T00:00:00Z" }),
    alert("c", { name: "Alpha", active_since: "2026-09-03T00:00:00Z" }),
    alert("z", { name: "Alpha", active_since: "2026-09-03T00:00:00Z" }),
    alert("invalid", { name: "Other", active_since: "invalid" })];
  const keys = (config) => dashboardGroups(items, config).map((group) => group.key);
  assert.deepEqual(keys({ sort: "newest" }), ["device:d", "alert:c", "alert:z", "alert:invalid"]);
  assert.deepEqual(keys({ sort: "oldest" }), ["device:d", "alert:c", "alert:z", "alert:invalid"]);
  assert.deepEqual(keys({ sort: "alphabetical" }), ["alert:c", "alert:z", "alert:invalid", "device:d"]);
  assert.deepEqual(keys({ sort: "oldest", group_by_device: false }), ["alert:a", "alert:c", "alert:z", "alert:b", "alert:invalid"]);
  assert.deepEqual(keys({ sort: "newest", group_by_device: false }), ["alert:b", "alert:c", "alert:z", "alert:a", "alert:invalid"]);
  for (const sort of ["newest", "oldest", "alphabetical"]) {
    const before = dashboardGroups(items, { sort });
    items.reverse();
    assert.deepEqual(dashboardGroups(items, { sort }), before);
  }
  const before = keys({});
  items[0].message = "updated";
  items[0].updated_at = "2030-01-01T00:00:00Z";
  assert.deepEqual(keys({}), before);
});

test("mobile limits follow the layout breakpoint and release listeners on disconnect", () => {
  const queries = [];
  globalThis.matchMedia = (query) => {
    assert.equal(query, "(max-width: 600px)");
    const media = new EventTarget();
    media.matches = false;
    queries.push(media);
    return media;
  };
  try {
    const card = new AlertManagerCard();
    card.connectedCallback();
    card.setConfig({ max_tiles: 5, max_tiles_mobile: 2 });
    card._value = { status: "ready", snapshot: { alerts: ["a", "b", "c", "d", "e", "f"].map((id) => alert(id)) } };
    card._render();
    assert.equal(card._tileCount, 5);
    const media = queries[0];
    media.matches = true;
    media.dispatchEvent(new Event("change"));
    assert.equal(card._tileCount, 2);
    assert.match(card.shadowRoot.innerHTML, /\+4<\/span>/);
    assert.match(card.shadowRoot.innerHTML, /class="tile-tail"><ha-card class="alert-tile"/);
    const other = new AlertManagerCard();
    other.connectedCallback();
    other.setConfig({ max_tiles: 3 });
    other._value = card._value;
    queries[1].matches = true;
    other._render();
    assert.equal(other._tileCount, 3);
    card.setConfig({ max_tiles: 5 });
    assert.equal(card._tileCount, 5);
    card.setConfig({ max_tiles: 5, max_tiles_mobile: 2 });
    media.matches = false;
    media.dispatchEvent(new Event("change"));
    assert.equal(card._tileCount, 5);
    card.disconnectedCallback();
    media.matches = true;
    media.dispatchEvent(new Event("change"));
    assert.equal(card._tileCount, 5);
    card.connectedCallback();
    assert.equal(queries.length, 3);
    card.disconnectedCallback();
    other.disconnectedCallback();
  } finally { delete globalThis.matchMedia; }
});

test("age uses native relative time with the oldest eligible activation, independently of sort", () => {
  const card = new AlertManagerCard();
  const items = [alert("a", { device_id: "d", active_since: "2026-09-03T00:00:00Z" }),
    alert("b", { device_id: "d", active_since: "2026-09-01T00:00:00Z" }),
    alert("bad", { active_since: "not-a-date" })];
  card._value = { status: "ready", snapshot: { alerts: items } };
  card.setConfig({});
  assert.doesNotMatch(card.shadowRoot.innerHTML, /<ha-relative-time/);
  const native = { dataset: { age: "2026-09-01T00:00:00.000Z" } };
  card.shadowRoot.querySelectorAll = (query) => query === "ha-relative-time[data-age]" ? [native] : [];
  for (const sort of ["newest", "oldest", "alphabetical"]) {
    card.setConfig({ sort, show_age: true });
    assert.equal((card.shadowRoot.innerHTML.match(/<ha-relative-time /g) ?? []).length, 1);
    assert.match(card.shadowRoot.innerHTML, /data-age="2026-09-01T00:00:00.000Z"/);
    assert.doesNotMatch(card.shadowRoot.innerHTML, /message-text">2 alerts|alert-age">·/);
    assert.match(card.shadowRoot.innerHTML, /class="alert-count"[^>]*>2<\/span>/);
    assert.equal(native.datetime, native.dataset.age);
  }
  card.setConfig({ group_by_device: false, show_age: true, max_tiles: 1 });
  assert.match(card.shadowRoot.innerHTML, /href="\/alert-manager\/overview\?alert=a"/);
  assert.match(card.shadowRoot.innerHTML, /data-age="2026-09-03T00:00:00.000Z"/);
  assert.match(card.shadowRoot.innerHTML, /View more alerts: 2/);
});

test("group and overflow links preserve label and automatic rule filters in Overview", () => {
  const items = [alert("a", { device_id: "d", labels: ["home"] }),
    alert("b", { device_id: "d", labels: ["outside"] })];
  const config = { labels: ["home", "outside"], exclude_labels: ["maintenance&test"], exclude_packs: ["update_available"] };
  const group = dashboardGroups(items, config)[0];
  const panel = { _tableState: { overview: { search: "stale", filters: {} } },
    _resetTableFilters() { this._tableState.overview.filters = {}; }, _render() {},
    _filterValues: filterValues, _dateMatches: () => true, _compareTableRows: () => 0 };
  const rows = [...items, alert("excluded", { device_id: "d", labels: ["home", "maintenance&test"] }),
    alert("update", { device_id: "d", type: "update_available", labels: ["home"] }),
    alert("other", { device_id: "another", labels: ["home"] }), alert("unrelated", { device_id: "d" }),
    alert("ack", { device_id: "d", labels: ["home"], acknowledged: true })]
    .map((source) => ({ id: source.id, source, status: source.acknowledged ? "acknowledged" : "active",
      labelIds: source.labels ?? [] }));
  window.location = { search: dashboardTarget(group, config).split("?")[1] };
  openAlertDeepLink.call(panel);
  assert.deepEqual(filteredTableRows.call(panel, "overview", rows).map((row) => row.id), ["a", "b"]);
  window.location.search = dashboardTarget(null, config).split("?")[1];
  openAlertDeepLink.call(panel);
  assert.deepEqual(filteredTableRows.call(panel, "overview", rows).map((row) => row.id), ["a", "b", "other"]);
  assert.deepEqual(panel._tableState.overview.filters.exclude_labels, ["maintenance&test"]);
  assert.deepEqual(panel._tableState.overview.filters.exclude_packs, ["update_available"]);
  assert.equal(filterCount.call(panel, "overview"), 4);
  window.location.search = "?dashboard=1&exclude_pack=rule";
  openAlertDeepLink.call(panel);
  assert.deepEqual(panel._tableState.overview.filters.exclude_packs, []);
  assert.ok(filteredTableRows.call(panel, "overview", rows).some((row) => row.id === "update"));
});


test("grouped tiles show a single readable count and retain the CSS badge hook", () => {
  const card = new AlertManagerCard();
  card._value = { status: "ready", snapshot: { alerts: Array.from({ length: 5 }, (_, i) =>
    alert(String(i), { device_id: "d", device_name: "Device" })) } };
  card.setConfig({});
  assert.match(card.shadowRoot.innerHTML, /class="alert-count" aria-hidden="true">5<\/span>/);
  assert.match(card.shadowRoot.innerHTML, /class="alert-reading">5<small> alerts<\/small>/);
  assert.match(card.shadowRoot.innerHTML, /class="message alert-message"[^>]*>Low battery<\/div>/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /class="message alert-message"[^>]*>5 alerts/);
});

test("the dashboard uses one row up to the exact tile, gap and startup boundaries", () => {
  assert.deepEqual(dashboardLayout(0, 4, 3), { band: false, visible: 3 });
  assert.deepEqual(dashboardLayout(180, 1, 5), { band: false, visible: 1 });
  for (const [width, count] of [[452, 2], [684, 3], [916, 4]]) {
    assert.deepEqual(dashboardLayout(width, count, 5), { band: false, visible: count });
    assert.deepEqual(dashboardLayout(width - 1, count, 5), { band: true, visible: count });
    assert.equal(dashboardLayout(width, count, 5, true).band, true);
    assert.equal(dashboardLayout(width + 76, count, 5, true).band, false);
  }
  assert.deepEqual(dashboardLayout(840, 4, 5), { band: true, visible: 4 });
  assert.deepEqual(dashboardLayout(840, 6, 5), { band: true, visible: 6 });
  assert.deepEqual(dashboardLayout(390, 6, 5), { band: true, visible: 6 });
  assert.deepEqual(dashboardLayout(390, 6, 2), { band: true, visible: 6 });
  assert.deepEqual(dashboardLayout(840, 4, 1), { band: true, visible: 4 });
  assert.deepEqual(dashboardLayout(732, 4, 5, true), { band: true, visible: 4 });
  assert.deepEqual(dashboardLayout(732, 4, 5), { band: true, visible: 4 });
});

function toggleBand(card) {
  const click = new Event("click");
  click.composedPath = () => [{ dataset: { key: "summary" } }];
  card.shadowRoot.dispatchEvent(click);
}

test("card width and filtered groups drive the shared wave without subscribing again", async (t) => {
  const { hass, requests, revise } = fixture();
  const card = new AlertManagerCard();
  const original = globalThis.ResizeObserver;
  t.after(() => {
    if (original) globalThis.ResizeObserver = original;
    else delete globalThis.ResizeObserver;
  });
  let resize, disconnected = false;
  globalThis.ResizeObserver = class {
    constructor(callback) { resize = (width) => callback([{ contentRect: { width } }]); }
    observe(element) { assert.equal(element, card); }
    disconnect() { disconnected = true; }
  };
  card.setConfig({ exclude_packs: ["update_available"] });
  card.isConnected = true;
  card.hass = hass;
  card.connectedCallback();
  resize(840);
  const items = [
    alert("a", { device_id: "one", value: 5 }),
    alert("b", { device_id: "two" }),
    alert("c", { device_id: "three" }),
    alert("d", { device_id: "three", type: "unavailable" }),
    alert("ignored", { type: "update_available" }), alert("ack", { acknowledged: true }),
  ];
  requests[0].resolve({ alerts: items });
  await tick();
  const markup = () => card.shadowRoot.innerHTML.split("</style>")[1];
  assert.equal((markup().match(/class="am-bars am-signature"/g) ?? []).length, 3);
  assert.doesNotMatch(markup(), /class="band"/);
  resize(683);
  assert.match(markup(), /class="band-wave"/);
  assert.match(markup(), /4 alertes actives/);
  assert.match(markup(), /3 appareils/);
  assert.match(markup(), /aria-expanded="false"/);
  toggleBand(card);
  assert.doesNotMatch(markup().split('id="dashboard-items"')[1], /am-signature/);
  assert.match(markup(), /device=three&amp;exclude_pack=update_available/);
  resize(840);
  assert.doesNotMatch(markup(), /class="band"/);
  revise(2);
  card.hass = hass;
  requests[1].resolve({ alerts: [...items, alert("e", { device_id: "four" })] });
  await tick();
  assert.match(markup(), /5 alertes actives/);
  assert.equal(card._tileCount, 4);
  const previous = card._render.bind(card);
  let renders = 0;
  card._render = () => { renders++; previous(); };
  resize(841);
  resize(841);
  resize(0);
  assert.equal(renders, 0);
  resize(390);
  assert.equal(renders, 0);
  assert.match(markup(), /aria-expanded="false"/);
  toggleBand(card);
  assert.equal(markup().match(/class="alert-tile"/g).length, 4);
  assert.doesNotMatch(markup(), /data-key="overflow"/);
  assert.equal(requests.length, 2);
  card.setConfig({ group_by_device: false, exclude_packs: ["update_available"] });
  assert.doesNotMatch(markup(), /appareils|device=three/);
  assert.equal(markup().match(/class="alert-tile"/g).length, 5);
  card.disconnectedCallback();
  assert.equal(disconnected, true);
});

test("the band disclosure keeps its state on refresh and resets when tiles fit", () => {
  const card = new AlertManagerCard();
  card._width = 345;
  card._value = { status: "ready", snapshot: { alerts: [alert("a"), alert("b")] } };
  card.setConfig({ max_tiles: 1 });
  const markup = () => card.shadowRoot.innerHTML.split("</style>")[1];
  assert.match(markup(), /aria-expanded="false"/);
  assert.match(markup(), /id="dashboard-items" hidden/);
  assert.doesNotMatch(markup(), /class="alert-tile"/);
  toggleBand(card);
  assert.match(markup(), /aria-expanded="true"/);
  assert.equal(markup().match(/class="alert-tile"/g).length, 2);
  card._value.snapshot.alerts.push(alert("c"));
  card._render();
  assert.equal(markup().match(/class="alert-tile"/g).length, 3);
  assert.doesNotMatch(markup(), /data-key="overflow"/);
  toggleBand(card);
  assert.match(markup(), /id="dashboard-items" hidden/);
  toggleBand(card);
  card._value.snapshot.alerts.pop();
  card._value.snapshot.alerts.pop();
  card._render();
  assert.doesNotMatch(card.shadowRoot.innerHTML, /class="band"|id="dashboard-items" hidden/);
  card._value.snapshot.alerts.push(alert("b"));
  card._render();
  assert.match(markup(), /aria-expanded="false"/);
});

test("dashboard readings use HA formatting, escape units and skip binary and unknown values", () => {
  const card = new AlertManagerCard();
  card.hass = { locale: { language: "fr" }, states: {
    "sensor.temp": { attributes: { unit_of_measurement: "°C" } },
  }, formatEntityState: (_, value) => value.replace(".", ",") + " °C" };
  card._value = { status: "ready", snapshot: { alerts: [
    alert("temp", { type: "rule", value: "34.2", unit: "°C" }),
    alert("battery", { value: 0 }), alert("unknown", { value: "unknown" }),
    alert("binary", { condition_key: "automatic.battery_low", value: 1 }),
    alert("period", { type: "rule", source: "period", value: 42, condition_params: { value: 25, unit: "<W>" } }),
  ] } };
  card.setConfig({});
  const markup = card.shadowRoot.innerHTML.split("</style>")[1];
  assert.equal((markup.match(/class="alert-reading"/g) ?? []).length, 3);
  assert.match(markup, /34,2<small> °C<\/small>/);
  assert.match(markup, /0<small> %<\/small>/);
  assert.match(markup, /25<small> &lt;W&gt;<\/small>/);
  assert.doesNotMatch(markup, /<W>|42<small>/);
});

test("every alert type keeps the age with the message and the wave in a separate column", () => {
  const card = new AlertManagerCard();
  card._width = 340;
  for (const type of Object.keys(ALERT_APPEARANCE)) {
    const item = alert(type, { type, value: 5, condition: "Device needs attention" });
    card._value = { status: "ready", snapshot: { alerts: [item] } };
    card.setConfig({ show_age: true });
    const markup = card.shadowRoot.innerHTML.split("</style>")[1];
    assert.match(markup, /class="alert-tile"[^>]*><a class="tile alert-link"/, type);
    assert.match(markup, /class="name alert-title"[^>]*>[^<]+<\/div>\s*<div class="tile-meta">/, type);
    assert.match(markup, /class="message alert-message with-age"[^>]*>.*<ha-relative-time .*<\/div>\s*<\/div>\s*<\/div>\s*(?:<span class="tile-signal">)?<span class="am-bars am-signature"/, type);
    assert.equal(markup.includes('class="tile-signal"'), ["rule", "battery"].includes(type), type);
    assert.equal(markup.match(/class="am-bars am-signature"/g)?.length, 1, type);
    assert.ok(markup.indexOf('class="tile-chevron"') > markup.indexOf('class="am-bars am-signature"'), type);
  }
});

test("battery tiles show the level over the wave, keeping the threshold and a single shared strip wave", () => {
  const card = new AlertManagerCard();
  card.hass = { locale: { language: "fr" } };
  const cell = alert("switch", { device_name: "Chambre Hue dimmer switch 2", value: 5, unit: "%",
    condition_key: "automatic.battery", condition_params: { threshold: "5" } });
  card._value = { status: "ready", snapshot: { alerts: [cell, alert("rule", { type: "rule", value: 12 })] } };
  card._width = 1040;
  card.setConfig({});
  const markup = () => card.shadowRoot.innerHTML.split("</style>")[1];
  function checkLevel() {
    assert.match(markup(), />Chambre Hue dimmer switch 2<\/div>/);
    assert.equal(markup().match(/class="alert-icons battery-badge"/g)?.length, 1);
    assert.match(markup(), /class="alert-icons battery-badge"[^>]*>\s*<ha-icon [^>]+><\/ha-icon>\s*<\/div>/);
    assert.match(markup(), /class="alert-reading" title="5 % · Seuil ≤ 5 %">5<small> %<\/small>/);
    assert.ok(markup().indexOf("Batterie faible</div>") < markup().indexOf('title="5 % · Seuil'));
    assert.match(markup(), />Batterie faible<\/div>/);
    assert.doesNotMatch(markup(), /am-meter|battery-summary|battery-gauge/);
  }
  checkLevel();
  assert.equal(markup().match(/class="tile-signal"><span class="am-bars am-signature"[^>]*>.*?<\/span><span class="alert-reading"/g)?.length, 2);
  assert.equal(markup().match(/class="am-bars am-signature"/g)?.length, 2);
  card._width = 390;
  card._render();
  toggleBand(card);
  checkLevel();
  assert.match(markup(), /class="band-wave"/);
  assert.doesNotMatch(markup().split('id="dashboard-items"')[1], /am-signature/);
});

test("battery badges require a single valid percentage and never invent a threshold", () => {
  const card = new AlertManagerCard();
  card.hass = { locale: { language: "en" } };
  const render = (value, threshold, extra = {}, others = []) => {
    const cell = alert("cell", { device_id: "one", value, condition_key: "automatic.battery",
      condition_params: { threshold }, ...extra });
    card._value = { status: "ready", snapshot: { alerts: [cell, ...others] } };
    card.setConfig({});
    return card.shadowRoot.innerHTML.split("</style>")[1];
  };
  assert.match(render("0", 0), /title="0 % · Threshold ≤ 0%">0<small> %<\/small>/);
  assert.match(render(100, 100), /title="100 % · Threshold ≤ 100%">100<small> %<\/small>/);
  assert.match(render(3.2, "12.5"), /Threshold ≤ 12\.5%/);
  for (const invalid of [undefined, null, "", " ", false, -1, 101, "5%;color:red"]) {
    const missing = render(5, invalid);
    assert.match(missing, /class="alert-icons battery-badge"/);
    assert.match(missing, /title="5 %">5<small> %<\/small>/);
    assert.doesNotMatch(missing, /has-threshold|--threshold:|Threshold ≤/);
    assert.doesNotMatch(render(invalid, 15), /battery-badge|class="alert-reading"/);
  }
  assert.doesNotMatch(render(1, 15, { condition_key: "automatic.battery_low" }), /battery-badge|class="alert-reading"/);
  const voltage = render(3, 5, { unit: "V" });
  assert.doesNotMatch(voltage, /battery-badge|Threshold ≤/);
  assert.match(voltage, />3<small> V<\/small>/);
  const grouped = render(5, 15, {}, [alert("other", { device_id: "one", value: 12 })]);
  assert.match(grouped, />2<small> alerts<\/small>/);
  assert.doesNotMatch(grouped, /battery-badge|Threshold ≤|tile-signal/);
  assert.match(grouped, /class="am-bars am-signature"/);
});

test("keyboard focus moves to the summary when tiles collapse", (t) => {
  const card = new AlertManagerCard();
  card._value = { status: "ready", snapshot: { alerts: ["a", "b", "c", "d"].map((id) => alert(id)) } };
  card._width = 916;
  card.setConfig({});
  let focus, frame;
  const original = globalThis.requestAnimationFrame;
  t.after(() => {
    if (original) globalThis.requestAnimationFrame = original;
    else delete globalThis.requestAnimationFrame;
  });
  globalThis.requestAnimationFrame = (callback) => { frame = callback; };
  card.shadowRoot.activeElement = { dataset: { key: "alert:d" } };
  const controls = ["summary"].map((key) => ({
    dataset: { key }, isConnected: true, focus(options) { focus = { key, options }; },
  }));
  card.shadowRoot.querySelectorAll = (selector) => selector === "[data-key]" ? controls : [];
  card._width = 390;
  card._render();
  assert.equal(focus, undefined);
  card.shadowRoot.activeElement = null;
  frame();
  assert.deepEqual(focus, { key: "summary", options: { preventScroll: true } });
});
