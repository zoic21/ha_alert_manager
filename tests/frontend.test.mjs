import { settingsDrawerValue } from "../frontend-src/components/configuration-drawer.js";
import { changeMonitoring } from "../frontend-src/views/settings.js";
import { automaticConfig, automaticPacks } from "./automatic-fixtures.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { handleNotificationProfileMenuSelection } from "../frontend-src/components/notification-profiles.js";

import { handleAlertTableAction } from "../frontend-src/components/alert-table.js";
import { canUsePanelAction } from "../frontend-src/utils/permissions.js";

import { ACTION_ICONS } from "../frontend-src/utils/constants.js";
import { entityDisplayName } from "../frontend-src/utils/formatting.js";

import { compactCss } from "./frontend-test-helpers.mjs";

const flattenTranslations = (value, prefix = "") => Object.entries(value).reduce(
  (result, [key, item]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (item && typeof item === "object") {
      Object.assign(result, flattenTranslations(item, path));
    } else {
      result[`component.alert_manager.config_panel.${path}`] = item;
    }
    return result;
  },
  {},
);
const translationFile = (language) => JSON.parse(readFileSync(
  new URL(`../custom_components/alert_manager/translations/${language}.json`, import.meta.url),
  "utf8",
));
const TRANSLATIONS = Object.fromEntries(["en", "fr"].map((language) => [
  language,
  flattenTranslations(translationFile(language).config_panel),
]));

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

  dispatchEvent(event) {
    this.dispatchedEvent = event;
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
  define(name, value) {
    this._items.set(name, class extends value {
      get _hass() { return this._testHass; }
      // Existing UI scenarios run as an administrator unless a role is specified.
      set _hass(hass) { if (hass) hass.user ??= { is_admin: true }; this._testHass = hass; }
      constructor() {
        super();
        this._hass ??= { user: { is_admin: true } };
        this._confirmAction = async () => true;
        this._language = "fr";
        this._translations = TRANSLATIONS.fr;
        this._englishTranslations = TRANSLATIONS.en;
      }
    });
  },
  get(name) { return this._items.get(name); },
};
globalThis.window = {
  localStorage: {
    values: new Map(),
    getItem(key) { return this.values.get(key) ?? null; },
    setItem(key, value) { this.values.set(key, value); },
    clear() { this.values.clear(); },
  },
};

test("native confirmation starts on Cancel, escapes its description and accepts an explicit choice", async () => {
  const { confirmPanelAction } = await import("../frontend-src/components/confirmation-dialog.js");
  let dialog;
  let focusRestores = 0;
  const panel = {
    _t: () => "Annuler",
    shadowRoot: {
      activeElement: { isConnected: true, focus() { focusRestores += 1; } },
      append(element) {
        dialog = element;
        dialog.remove = () => { dialog.removed = true; };
      },
    },
  };
  const open = () => confirmPanelAction.call(panel, {
    title: "Supprimer la règle ?",
    message: "<test>\nCe choix est définitif.",
    action: "Supprimer",
  });
  const choice = (confirmChoice) => dialog.listeners.click({
    target: { closest: () => ({ dataset: { confirmChoice } }) },
  });

  const canceled = open();
  assert.equal(dialog.tagName, "HA-DIALOG");
  assert.equal(dialog.open, true);
  assert.equal(dialog.preventScrimClose, true);
  assert.equal(dialog.headerTitle, "Supprimer la règle ?");
  assert.equal(dialog.attributes["aria-describedby"], "action-confirmation-description");
  assert.match(dialog.innerHTML, /data-confirm-choice="cancel" autofocus/);
  assert.match(dialog.innerHTML, /data-confirm-choice="confirm">Supprimer/);
  assert.match(dialog.innerHTML, /&lt;test&gt;/);
  assert.equal(await open(), false, "only one confirmation can be open");
  choice("cancel");
  assert.equal(await canceled, false);
  assert.equal(focusRestores, 1);
  assert.equal(dialog.removed, true);

  const confirmed = open();
  choice("confirm");
  assert.equal(await confirmed, true);
  const interrupted = open();
  panel._dismissConfirmation();
  assert.equal(await interrupted, false, "rerendering never confirms an action");
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: {
    clipboard: {
      async writeText(value) {
        globalThis.navigator.clipboard.lastValue = value;
      },
    },
  },
});

const { makeTableState, lines, newRuleDefaults } = await import(
  "../frontend-src/alert-manager-panel.js"
);
const { timedAcknowledgementSeconds } = await import("../frontend-src/components/alert-table.js");

test("timed acknowledgement validates presets and custom durations", () => {
  for (const seconds of [900, 1800, 3600, 86400]) {
    assert.equal(timedAcknowledgementSeconds(String(seconds)), seconds);
  }
  assert.equal(timedAcknowledgementSeconds("custom", "2", "86400"), 172800);
  for (const value of ["", "0", "-1", "Infinity", "bad", "999999999"]) {
    assert.equal(timedAcknowledgementSeconds("custom", value, "60"), null);
  }
});

test("timed acknowledgement dialog stays above details without replacing them", async () => {
  const panel = tablePanel();
  const details = { open: true, innerHTML: "unchanged details" };
  panel._alertDetailsDialog = details;
  const previousCreate = document.createElement;
  const controls = new Map();
  const control = (selector) => {
    if (!controls.has(selector)) controls.set(selector, fakeDomElement("control"));
    return controls.get(selector);
  };
  const dialog = fakeDomElement("ha-adaptive-dialog");
  dialog.querySelector = control;
  dialog.remove = () => { dialog.removed = true; };
  const appended = [];
  panel.shadowRoot.append = (element) => appended.push(element);
  panel.shadowRoot.querySelector = control;
  const durationInput = control("#acknowledgement-duration");
  durationInput.dataset = { durationValue: "1800", durationRequired: "true", durationMin: "1", durationMax: "31536000" };
  dialog.querySelectorAll = (selector) => selector === "[data-duration-value]" ? [durationInput] : [];
  const calls = [];
  let success = false;
  panel._updateAlertAcknowledgement = async (...args) => {
    calls.push(args);
    return success;
  };
  try {
    document.createElement = () => dialog;
    const selection = {
      composedPath: () => [{ dataset: { alertDetailsMenu: "", alertId: "test" } }],
      detail: { value: "acknowledge-temporarily" },
    };
    await panel._handleAlertDetailsSelection(selection);
    await panel._handleAlertDetailsSelection(selection);
    assert.deepEqual(appended, [dialog]);
    assert.equal(dialog.open, true);
    assert.equal(dialog.width, "small");
    assert.equal(panel._alertDetailsDialog, details);
    assert.equal(details.open, true);
    assert.equal(details.innerHTML, "unchanged details");
    const preset = control("#acknowledgement-preset");
    assert.deepEqual(preset.options.map((option) => option.value), ["900", "1800", "3600", "86400", "custom"]);
    preset.listeners.selected({ detail: { value: "custom" } });
    assert.equal(control(".timed-acknowledgement-custom").hidden, false);
    const confirm = control('[data-timed-ack="confirm"]');
    durationInput.listeners["value-changed"]({ detail: { value: { minutes: 0 } }, stopPropagation() {} });
    assert.equal(confirm.disabled, true);
    durationInput.listeners["value-changed"]({ detail: { value: { minutes: 45 } }, stopPropagation() {} });
    assert.equal(confirm.disabled, false);
    await confirm.listeners.click();
    assert.deepEqual(calls[0], ["acknowledge", "test", 2700]);
    assert.equal(control("ha-alert").hidden, false);
    assert.equal(dialog.open, true);
    success = true;
    await confirm.listeners.click();
    assert.equal(dialog.open, false);
    let stopped = false;
    dialog.listeners.closed({ target: dialog, stopPropagation: () => { stopped = true; } });
    assert.equal(stopped, true);
    assert.equal(dialog.removed, true);
    assert.equal(panel._alertDetailsDialog, details);
    assert.equal(details.open, true);
  } finally {
    document.createElement = previousCreate;
  }
});

test("timed acknowledgement deadline is a caption and unlimited acknowledgement has none", () => {
  const panel = tablePanel();
  const alert = panel._alerts.acknowledge[0];
  alert.acknowledged_until = "2026-09-05T18:00:00+00:00";
  const row = panel._tableRows("overview").find((item) => item.status === "acknowledged");
  assert.ok(panel._renderAlertDetails("overview", row).includes(`Jusqu’à ${panel._date(row.acknowledgedUntil)}`));
  row.acknowledgedUntil = "";
  assert.doesNotMatch(panel._renderAlertDetails("overview", row), /Sans limite de durée|Jusqu’à/);
  assert.doesNotMatch(panel._renderAlertDetails("history", row), /data-detail-key="acknowledged-until"/);
});

test("human duration formatter", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  assert.equal(panel._durationText(45), "45 s");
  assert.equal(panel._durationText(900), "15 min");
  assert.equal(panel._durationText(7200), "2 h");
  for (const [seconds, expected] of [
    [120.000719, "2 min"], [0.49, "0 s"], [0.5, "1 s"],
    [59.6, "1 min"], [3599.6, "1 h"], [86399.6, "1 j"],
    [0, "0 s"], [59, "59 s"], [60, "1 min"], [3599, "59 min 59 s"],
    [3600, "1 h"], [3661, "1 h 1 min 1 s"], [86399, "23 h 59 min 59 s"],
    [86400, "1 j"], [90061, "1 j 1 h 1 min 1 s"],
  ]) assert.equal(panel._durationText(seconds), expected);
});

test("pending countdown rolls from days to hours and minutes", (t) => {
  const panel = tablePanel();
  const now = Date.parse("2026-09-05T12:00:00Z");
  t.mock.method(Date, "now", () => now);
  for (const [seconds, expected] of [[86400, "1 j"], [86399, "23 h 59 min 59 s"], [3600, "1 h"], [3599, "59 min 59 s"]]) {
    const due = new Date(now + seconds * 1000).toISOString();
    const detail = { dataset: { due }, textContent: "" };
    const card = { dataset: { due }, textContent: "" };
    panel.shadowRoot.querySelectorAll = (selector) => selector === "[data-due]" ? [detail, card] : [];
    panel._updateCountdowns();
    assert.equal(detail.textContent, expected);
    assert.equal(card.textContent, expected);
  }
});

test("textarea list parser", () => {
  assert.deepEqual(lines("sensor.one\nsensor.two, sensor.three"), [
    "sensor.one",
    "sensor.two",
    "sensor.three",
  ]);
});

test("panel is registered", () => {
  assert.ok(customElements.get("alert-manager-panel"));
});

test("coherence tab is available without starting a scan", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  const tab = panel._tabs().find((item) => item.path === "/alert-manager/coherence");
  assert.equal(tab.name, "Cohérence");
  assert.equal(panel._coherence, null);
});

test("coherence scan runs only from its explicit action", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._render = () => {};
  const response = {
    results: [],
    missing_count: 0,
    files_scanned: 4,
    files_skipped: 0,
    references_checked: 12,
    duration_ms: 8,
    scanned_at: "2026-08-24T12:00:00+00:00",
  };
  const calls = [];
  panel._hass = {
    async callWS(message) {
      calls.push(message);
      return response;
    },
  };
  await panel._handleClick({
    target: {
      closest() {
        return { dataset: { action: "scan-coherence" } };
      },
    },
  });
  assert.deepEqual(calls, [{ type: "alert_manager/coherence/scan" }]);
  assert.equal(panel._coherence, response);
  assert.equal(panel._coherenceLoading, false);
});

test("deleted entities are loaded only when their drawer opens", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._activeTab = "coherence";
  let renders = 0;
  panel._render = () => { renders += 1; };
  const response = {
    entities: [{
      entity_id: "sensor.deleted",
      name: null,
      platform: "test",
      deleted_at: "2026-08-24T12:00:00+00:00",
    }],
  };
  const calls = [];
  panel._hass = {
    async callWS(message) {
      calls.push(message);
      return response;
    },
  };

  assert.deepEqual(calls, []);
  await panel._handleClick({
    target: {
      closest() {
        return { dataset: { action: "open-deleted-entities" } };
      },
    },
  });

  assert.deepEqual(calls, [{
    type: "alert_manager/coherence/deleted_entities/list",
  }]);
  assert.deepEqual(panel._deletedEntitiesState.data, response);
  assert.deepEqual(panel._configurationDrawer, { kind: "deleted-entities" });
  assert.equal(panel._deletedEntitiesState.loading, false);
  assert.equal(renders, 2);

  await panel._handleClick({
    target: {
      closest() {
        return { dataset: { action: "close-deleted-entities" } };
      },
    },
  });
  assert.equal(panel._configurationDrawer, null);
  assert.equal(renders, 3);
});

test("coherence scan date is red only when older than 48 hours", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._coherence = {
    results: [],
    missing_count: 0,
    files_scanned: 4,
    references_checked: 12,
    duration_ms: 8,
    scanned_at: "2026-08-25T11:59:59+00:00",
  };
  const originalNow = Date.now;
  Date.now = () => Date.parse("2026-08-27T12:00:00+00:00");
  try {
    const stale = panel._renderCoherence();
    assert.match(stale, /coherence-scan-date stale/);
    assert.match(stale, /Dernière analyse/);

    panel._coherence.scanned_at = "2026-08-25T12:00:01+00:00";
    const fresh = panel._renderCoherence();
    assert.match(fresh, /Dernière analyse/);
    assert.doesNotMatch(fresh, /coherence-scan-date stale/);
  } finally {
    Date.now = originalNow;
  }
});

test("external coherence scans refresh the open panel even when the count is unchanged", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._activeTab = "coherence";
  panel._coherenceLoaded = true;
  panel._coherenceScannedAt = "2026-08-24T12:00:00+00:00";
  panel._coherence = {
    missing_entity_count: 2,
    scanned_at: panel._coherenceScannedAt,
    results: [{ entity_id: "sensor.old" }],
  };
  const refreshed = {
    missing_entity_count: 2,
    scanned_at: "2026-08-24T13:00:00+00:00",
    results: [{ entity_id: "sensor.new" }],
  };
  const calls = [];
  panel._render = () => {};

  panel.hass = {
    locale: { language: "fr" },
    states: {
      "sensor.alert_manager_coherence_issue": {
        state: "2",
        attributes: { scanned_at: refreshed.scanned_at },
      },
    },
    callWS: async (message) => {
      calls.push(message);
      return refreshed;
    },
  };
  await panel._coherenceLoadPromise;

  assert.deepEqual(calls, [{ type: "alert_manager/coherence/get" }]);
  assert.equal(panel._coherence, refreshed);
});

test("coherence result actions open their exact Home Assistant target", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  let navigatedTo = null;
  let moreInfo = null;
  panel._navigate = (path) => { navigatedTo = path; };
  panel._openMoreInfo = (entityId) => { moreInfo = entityId; };

  panel._openCoherenceLink({ type: "navigate", path: "/config/automation/edit/123" });
  assert.equal(navigatedTo, "/config/automation/edit/123");

  panel._openCoherenceLink({ type: "more_info", entity_id: "sensor.template_result" });
  assert.equal(moreInfo, "sensor.template_result");
});

const checkMobileScrollRestore = (tab) => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  const scroller = { scrollTop: 96 };
  const listeners = new Map();
  const eventTarget = {
    addEventListener(name, listener) { listeners.set(name, listener); },
    removeEventListener(name, listener) {
      if (listeners.get(name) === listener) listeners.delete(name);
    },
  };
  panel._hass = { states: { "sensor.mobile": {} } };
  panel._narrow = true;
  panel._activeTab = tab;
  panel._overviewContentScroller = () => scroller;
  panel._dialogEventTarget = () => eventTarget;
  const previousAnimationFrame = globalThis.requestAnimationFrame;
  const animationFrames = [];
  globalThis.requestAnimationFrame = (callback) => {
    animationFrames.push(callback);
    return animationFrames.length;
  };
  try {
    panel._openMoreInfo("sensor.mobile");
    assert.equal(panel.dispatchedEvent.detail.entityId, "sensor.mobile");
    listeners.get("dialog-closed")({ detail: { dialog: "another-dialog" } });
    assert.equal(listeners.has("dialog-closed"), true);
    scroller.scrollTop = 0;
    listeners.get("dialog-closed")({ detail: { dialog: "ha-more-info-dialog" } });
    assert.equal(scroller.scrollTop, 96);
    scroller.scrollTop = 24;
    animationFrames.shift()();
    scroller.scrollTop = 12;
    animationFrames.shift()();
  } finally {
    globalThis.requestAnimationFrame = previousAnimationFrame;
  }
  assert.equal(scroller.scrollTop, 96);
  assert.equal(listeners.has("dialog-closed"), false);
};

for (const tab of ["overview", "history"]) {
  test("closing more info restores the mobile " + tab + " scroll position", () => checkMobileScrollRestore(tab));
}

test("more info scroll restoration is limited to mobile activity lists", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  const eventTarget = {
    calls: 0,
    addEventListener() { this.calls += 1; },
    removeEventListener() {},
  };
  panel._hass = { states: { "sensor.desktop": {} } };
  panel._narrow = false;
  panel._dialogEventTarget = () => eventTarget;
  panel._overviewContentScroller = () => ({ scrollTop: 42 });
  panel._openMoreInfo("sensor.desktop");
  assert.equal(eventTarget.calls, 0);

  panel._narrow = true;
  panel._activeTab = "coherence";
  panel._openMoreInfo("sensor.desktop");
  assert.equal(eventTarget.calls, 0);
});

test("reconnecting during initial load does not duplicate WebSocket requests", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._hass = {};
  panel._render = () => {};
  panel._loadPromise = Promise.resolve();
  let loads = 0;
  let intervals = 0;
  panel._load = () => { loads += 1; };
  const previousSetInterval = window.setInterval;
  window.setInterval = () => { intervals += 1; return intervals; };
  try {
    panel.connectedCallback();
    panel.connectedCallback();
  } finally {
    window.setInterval = previousSetInterval;
  }
  assert.equal(loads, 0);
  assert.equal(intervals, 1);
});

test("a directly loaded panel replays pre-upgrade Home Assistant properties", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  const hass = { locale: { language: "fr" }, states: {} };
  const route = { prefix: "/alert-manager", path: "/settings" };
  const panelConfig = { title: "Alert Manager" };
  Object.defineProperties(panel, {
    hass: { configurable: true, writable: true, value: hass },
    route: { configurable: true, writable: true, value: route },
    panel: { configurable: true, writable: true, value: panelConfig },
    narrow: { configurable: true, writable: true, value: true },
  });
  panel._render = () => {};
  let loads = 0;
  panel._load = () => {
    loads += 1;
    panel._loadPromise = Promise.resolve();
  };
  const previousSetInterval = window.setInterval;
  window.setInterval = () => 1;
  try {
    panel.connectedCallback();
  } finally {
    window.setInterval = previousSetInterval;
  }

  assert.equal(Object.hasOwn(panel, "hass"), false);
  assert.equal(Object.hasOwn(panel, "route"), false);
  assert.equal(Object.hasOwn(panel, "panel"), false);
  assert.equal(Object.hasOwn(panel, "narrow"), false);
  assert.equal(panel._hass, hass);
  assert.equal(panel._route, route);
  assert.equal(panel._panel, panelConfig);
  assert.equal(panel._narrow, true);
  assert.equal(panel._activeTab, "settings");
  assert.equal(loads, 1);
});

test("loads Home Assistant's current bottom sheet on demand and keeps older versions working", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  const currentTag = "ha-snap-bottom-sheet";
  const legacyTag = "ha-resizable-bottom-sheet";
  const previousDocument = globalThis.document;
  const items = customElements._items;
  let configLoads = 0;
  let automationLoads = 0;
  const resolver = { routerOptions: { routes: { config: { load: async () => {
    configLoads += 1;
    items.set("ha-panel-config", class {});
  } } } } };
  const main = { shadowRoot: { querySelector: () => resolver } };
  const homeAssistant = { shadowRoot: { querySelector: () => main } };
  globalThis.document = {
    querySelector: () => homeAssistant,
    createElement: () => ({ routerOptions: { routes: { automation: { load: async () => {
      automationLoads += 1;
      if (automationLoads === 1) throw new Error("temporary chunk load failure");
      items.set(currentTag, class {});
    } } } } }),
  };
  panel._hass.panels = { config: { component_name: "config", url_path: "config" } };
  panel._narrow = true;
  try {
    assert.equal(panel._nativeBottomSheetTag(), undefined);
    assert.equal(await panel._loadNativeBottomSheet(), false);
    assert.deepEqual(await Promise.all([
      panel._loadNativeBottomSheet(), panel._loadNativeBottomSheet(),
    ]), [true, true]);
    assert.equal(configLoads, 1);
    assert.equal(automationLoads, 2);
    items.set(legacyTag, class {});
    assert.equal(panel._nativeBottomSheetTag(), currentTag);
    items.delete(currentTag);
    assert.equal(panel._nativeBottomSheetTag(), legacyTag);
    panel._narrow = false;
    assert.equal(panel._nativeBottomSheetTag(), undefined);
  } finally {
    globalThis.document = previousDocument;
    for (const tag of [currentTag, legacyTag, "ha-panel-config"]) items.delete(tag);
  }
});

test("an open side drawer follows Home Assistant narrow resize changes", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._activeTab = "settings";
  panel._configurationDrawer = { kind: "settings", id: "entity_delays" };
  let captures = 0;
  let renders = 0;
  panel._captureEntityDelayValues = () => { captures += 1; };
  let loaded = false;
  panel._nativeBottomSheetTag = () => panel._narrow && loaded ? "ha-snap-bottom-sheet" : undefined;
  panel._loadNativeBottomSheet = async () => { loaded = true; return true; };
  panel._render = () => { renders += 1; };

  panel.narrow = true;
  await Promise.resolve();
  assert.equal(captures, 1);
  assert.equal(renders, 1);

  panel.narrow = false;
  assert.equal(captures, 2);
  assert.equal(renders, 2);
  panel.narrow = false;
  assert.equal(renders, 2);
});

test("new rules start enabled with safe defaults", () => {
  assert.deepEqual(newRuleDefaults(), {
    name: "",
    family: "",
    entity_ids: [],
    label_ids: [],
    enabled: true,
    source: "value",
    attribute: "",
    operator: "equals",
    value: [""],
    duration: 900,
    auto_resolve: 1,
    evaluation_interval: 0,
    message: "",
    update_message_when_active: false,
    condition_template: "",
    flapping_enabled: false,
    flapping_occurrences: null,
    flapping_window: null,
    flapping_recovery: null,
  });
});

test("valid YAML switches back to the visual rule editor", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._render = () => {};
  panel._editingRule = { ...ruleValues(), id: "stable" };
  panel._ruleEditorMode = "yaml";
  panel._ruleYaml = "name: Liste vide\n";
  panel._call = async () => ({
    name: "Liste YAML",
    enabled: true,
    entity_ids: ["todo.liste_d_achats"],
    source: "value",
    operator: "equals",
    value: ["0"],
    duration: 900,
    message: null,
  });
  await panel._switchRuleEditor();
  assert.equal(panel._ruleEditorMode, "visual");
  assert.equal(panel._editingRule.name, "Liste YAML");
  assert.equal(panel._editingRule.id, "stable");
});

test("invalid YAML stays in the YAML editor", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._render = () => {};
  panel._editingRule = { ...ruleValues() };
  panel._ruleEditorMode = "yaml";
  panel._ruleYaml = "name: [broken";
  panel._notice = { kind: "error", text: "Invalid YAML" };
  panel._call = async () => null;
  await panel._switchRuleEditor();
  assert.equal(panel._ruleEditorMode, "yaml");
  assert.equal(panel._ruleYamlError, "Invalid YAML");
});

test("unrelated Home Assistant updates do not rerender the overview", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = { rules: [] };
  let renders = 0;
  panel._render = () => { renders += 1; };
  const active = {
    state: "0",
    attributes: { alerts: [] },
  };
  const pending = { state: "0", attributes: { alerts: [] } };
  const acknowledge = { state: "0", attributes: { alerts: [] } };
  const monitoring = { state: "on", attributes: {} };
  const states = {
    "sensor.alert_manager_main_active": active,
    "sensor.alert_manager_main_pending": pending,
    "sensor.alert_manager_main_acknowledge": acknowledge,
    "switch.alert_manager_main_monitoring": monitoring,
  };
  panel.hass = { states };
  panel.hass = {
    states: { ...states, "sensor.other": { state: "1" } },
  };
  assert.equal(renders, 1);
});

function openSettingsDrawer(panel, id) {
  panel._ensureSettingsDraft();
  panel._configurationDrawer = { kind: "settings", id, original: JSON.stringify(settingsDrawerValue(panel, id)) };
}

function settingsView(panel, id) {
  openSettingsDrawer(panel, id);
  return panel._renderSettings();
}
const completeConfig = () => ({
  monitoring_enabled: true,
  history_limit: 100,
  coherence_schedule: "none",
  coherence_scan_esphome: true,
  coherence_ignored_entity_references: [],
  automatic: automaticConfig(),
  rules: [],
  global_delay: 900,
  pending_display_delay: 10,
  excluded_labels: [],
  excluded_entities: [],
  excluded_devices: [],
  entity_delays: {},
});

test("partitioned entities update counts without replacing full websocket rows", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel.hass = {
    states: {
      "sensor.alert_manager_main_active": {
        state: "1",
        attributes: {
          alerts: [{ id: "active" }],
          runtime: {
            tracked_count: 47,
            startup: {
              in_progress: true,
              stabilization_until: "2026-09-04T10:02:00+00:00",
            },
          },
        },
      },
      "sensor.alert_manager_main_pending": {
        state: "2",
        attributes: { alerts: [{ id: "pending-1" }, { id: "pending-2" }] },
      },
      "sensor.alert_manager_main_acknowledge": {
        state: "1",
        attributes: { alerts: [{ id: "acknowledged" }] },
      },
      "switch.alert_manager_main_monitoring": { state: "on", attributes: {} },
    },
  };
  assert.equal(panel._alerts.active_count, 1);
  assert.equal(panel._alerts.pending_count, 2);
  assert.equal(panel._alerts.acknowledge_count, 1);
  assert.equal(panel._alerts.tracked_count, 47);
  assert.deepEqual(panel._alerts.startup, {
    in_progress: true,
    stabilization_until: "2026-09-04T10:02:00+00:00",
  });
  assert.deepEqual(panel._alerts.alerts, []);
  assert.deepEqual(panel._alerts.pending, []);
  assert.deepEqual(panel._alerts.acknowledge, []);
});

test("complete alert rows are refreshed through the websocket API", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  const snapshot = {
    active_count: 1,
    pending_count: 1,
    acknowledge_count: 0,
    tracked_count: 2,
    alerts: [{ id: "active", entity_id: "sensor.active", device_name: "Rack" }],
    pending: [{ id: "pending", entity_id: "sensor.pending", condition: "Hot" }],
    acknowledge: [],
  };
  const calls = [];
  panel._hass = {
    callWS: async (message) => {
      calls.push(message);
      return snapshot;
    },
  };

  await panel._refreshAlerts();

  assert.deepEqual(calls, [{ type: "alert_manager/alerts/list" }]);
  assert.deepEqual(panel._alerts, snapshot);
});

function mountActivityPage(panel, kind) {
  const page = { dataset: { activity: kind }, innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  panel.shadowRoot.querySelector = (selector) => selector === "[data-activity]" ? page : null;
  return page;
}

test("overview row changes update cards without rebuilding the page", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._alerts = {
    active_count: 1,
    acknowledge_count: 0,
    pending_count: 0,
    tracked_count: 1,
    alerts: [{
      id: "unavailable:sensor.test",
      type: "unavailable",
      entity_id: "sensor.test",
      name: "Test",
      condition: "Unavailable",
      detected_at: "2026-08-27T10:00:00Z",
      active_since: "2026-08-27T10:00:10Z",
    }],
    pending: [],
    acknowledge: [],
  };
  panel._hass = { entities: {}, states: {} };
  const page = mountActivityPage(panel, "overview");
  panel._render = () => assert.fail("must not rebuild the page");
  panel._refreshOverviewData();
  assert.match(page.innerHTML, /1 alerte active/);
  panel._alerts.startup = { in_progress: true };
  panel._refreshOverviewData();
  assert.ok(page.innerHTML.includes(panel._t("overview.summary_tracked_calculating")));
  panel._alerts.startup.in_progress = false;
  panel._refreshOverviewData();
  assert.ok(!page.innerHTML.includes(panel._t("overview.summary_tracked_calculating")));
  assert.match(page.innerHTML, /data-summary="tracked"[^>]*>1 surveillances/);
  assert.match(page.innerHTML, /data-id="unavailable:sensor.test"/);
});

test("overview refresh closes details for an alert removed by the backend", () => {
  const panel = tablePanel();
  const dialog = {
    alertKind: "overview",
    alertId: "rule:temperature:sensor.rack",
    remove() { this.removed = true; },
  };
  panel._alertDetailsDialog = dialog;
  panel._alerts.alerts = [];
  panel._alerts.active_count = 0;
  mountActivityPage(panel, "overview");
  panel._updateCountdowns = () => {};

  panel._refreshOverviewData();

  assert.equal(panel._alertDetailsDialog, null);
  assert.equal(dialog.removed, true);
});

test("overview refresh updates details while the same alert remains", () => {
  const panel = tablePanel();
  const row = panel._tableRows("overview")[0];
  const dialog = {
    alertKind: "overview",
    alertId: row.id,
    headerTitle: "",
    heading: "",
    innerHTML: "stale",
  };
  panel._alertDetailsDialog = dialog;
  panel._alerts.alerts[0] = {
    ...panel._alerts.alerts[0],
    message: "Valeur mise à jour",
  };
  mountActivityPage(panel, "overview");
  panel._updateCountdowns = () => {};
  let hydratedDialog;
  panel._hydrateAlertDetailTimestamps = (target) => { hydratedDialog = target; };

  panel._refreshOverviewData();

  assert.equal(panel._alertDetailsDialog, dialog);
  assert.equal(dialog.headerTitle, "Température baie");
  assert.match(dialog.innerHTML, /Température rack/);
  assert.match(dialog.innerHTML, /Valeur mise à jour/);
  assert.equal(hydratedDialog, dialog);
});

test("history data refresh updates the journal without rebuilding the page", () => {
  const panel = tablePanel();
  panel._activeTab = "history";
  panel._activityArchive = true;
  panel._history = { events: [], count: 0, retention_limit: 100, enabled: true };
  const page = mountActivityPage(panel, "history");
  panel._render = () => assert.fail("must not rebuild the page");
  panel._refreshHistoryData();
  assert.match(page.innerHTML, /Aucune alerte dans l’historique/);
  panel._history.events = [historyEvent()];
  panel._refreshHistoryData();
  assert.match(page.innerHTML, /class="am-entry"/);
});

test("coherence data refresh updates stats and rows without rebuilding the page", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._activeTab = "coherence";
  panel._coherence = {
    results: [{
      entity_id: "sensor.missing",
      source_type: "automation",
      source_name: "Test",
      file: "automations.yaml",
      line: 12,
    }],
    missing_count: 1,
    files_scanned: 2,
    references_checked: 3,
    duration_ms: 4,
  };
  const page = { querySelector: () => null };
  panel.shadowRoot.querySelector = (selector) => selector === "[data-coherence-page]" ? page : null;
  panel._render = () => assert.fail("Must preserve the mounted page and drawer");
  panel._refreshCoherenceData();
  assert.match(page.innerHTML, /sensor.missing/);
  assert.match(page.innerHTML, /coherence-search/);
  panel._coherence.results = [];
  panel._refreshCoherenceData();
  assert.doesNotMatch(page.innerHTML, /sensor.missing|coherence-search/);
});

test("rules data refresh updates filtered rows without rebuilding the page", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._activeTab = "rules";
  panel._config = {
    ...completeConfig(),
    rules: [{ ...ruleValues({ id: "rule-1", enabled: true }), entity_ids: ["sensor.one"] }],
  };
  const tablePage = { querySelector() { return null; }, querySelectorAll: () => [], addEventListener() {} };
  const messages = { innerHTML: "" };
  panel.shadowRoot.querySelector = (selector) => {
    if (selector === "[data-rule-page]") return tablePage;
    if (selector === "[data-page-messages]") return messages;
    return null;
  };
  let renders = 0;
  panel._render = () => { renders += 1; };

  panel._refreshRulesData();

  assert.equal(renders, 0);
  assert.match(tablePage.innerHTML, /data-rule-item="rule-1"/);
});

test("websocket actions update busy state and messages without rebuilding the page", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._hass = { callWS: async () => ({ ok: true }) };
  const messages = { innerHTML: "" };
  panel.shadowRoot.querySelector = (selector) => (
    selector === "[data-page-messages]" ? messages : null
  );
  let renders = 0;
  panel._render = () => { renders += 1; };

  const result = await panel._call({ type: "alert_manager/test" }, "Saved");

  assert.deepEqual(result, { ok: true });
  assert.equal(renders, 0);
  assert.equal(panel._busy, false);
  assert.match(messages.innerHTML, /Saved/);
});

test("disabled monitoring warning can turn the switch back on", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = { ...completeConfig(), monitoring_enabled: false };
  panel._loading = false;
  panel._monitoringEnabled = false;
  const calls = [];
  panel._hass = {
    states: {},
    callService: async (...args) => { calls.push(args); },
  };
  panel._render();
  assert.match(panel.shadowRoot.innerHTML, /<ha-alert class="page-alert" alert-type="warning"/);
  assert.match(panel.shadowRoot.innerHTML, /<ha-button slot="action"/);
  assert.match(panel.shadowRoot.innerHTML, /La surveillance Alert Manager est désactivée/);

  await panel._handleClick(actionEvent("enable-monitoring"));
  assert.deepEqual(calls, [[
    "switch",
    "turn_on",
    { entity_id: "switch.alert_manager_main_monitoring" },
  ]]);
  assert.equal(panel._monitoringEnabled, true);
  assert.doesNotMatch(panel._pageMessagesContent(), /alert-type="warning"/);
});

test("panel counts, runtime and monitoring action use registry identities", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = { ...completeConfig(), monitoring_enabled: false };
  panel._alerts = { ...panel._alerts, entity_ids: {
    "sensor.alert_manager_main_active": "sensor.renamed_count",
    "switch.alert_manager_main_monitoring": "switch.renamed_monitoring",
  } };
  const calls = [];
  panel._hass = {
    states: {
      "sensor.renamed_count": { state: "4", attributes: { alerts_revision: 2, runtime: { tracked_count: 42 } } },
      "switch.renamed_monitoring": { state: "on", attributes: {} },
    },
    callService: async (...args) => { calls.push(args); },
  };
  assert.equal(panel._syncSensor(), true);
  assert.equal(panel._alerts.active_count, 4);
  assert.equal(panel._alerts.tracked_count, 42);
  assert.equal(panel._syncSensor(), false);
  panel._hass.states["switch.renamed_monitoring"] = { state: "off", attributes: {} };
  panel._syncSensor();
  assert.equal(panel._monitoringEnabled, false);
  await panel._handleClick(actionEvent("enable-monitoring"));
  assert.deepEqual(calls, [["switch", "turn_on", { entity_id: "switch.renamed_monitoring" }]]);
});

const completePacks = () => automaticPacks().filter((pack) => pack.id !== "flapping");

const form = (values) => ({
  elements: {
    namedItem(name) {
      if (!(name in values)) return null;
      return ["enabled", "update_message_when_active"].includes(name)
        ? { checked: values[name] }
        : { value: values[name] };
    },
  },
  reportValidity: () => true,
});

const ruleValues = (changes = {}) => ({
  id: "",
  name: "Liste vide",
  entity_ids: ["todo.liste_d_achats"],
  enabled: true,
  source: "value",
  attribute: "",
  operator: "equals",
  value: "0",
  duration: "900",
  message: "",
  update_message_when_active: false,
  ...changes,
});

const actionEvent = (action, id, dataset = {}) => ({
  target: {
    closest() {
      return { dataset: { action, ...(id ? { id } : {}), ...dataset } };
    },
  },
});

test("initial load defers history and coherence data until their tabs open", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._render = () => {};
  const calls = [];
  const statisticsRequests = [];
  const responses = {
    "alert_manager/config/get": completeConfig(),
    "alert_manager/alerts/list": {
      active_count: 0,
      pending_count: 0,
      tracked_count: 0,
      alerts: [],
      pending: [],
    },
    "alert_manager/packs/list": completePacks(),
    "alert_manager/history/config/get": { retention_limit: 100, enabled: true },
    "alert_manager/config/recovery/get": {
      active: false, backups: [],
    },
    "alert_manager/notifications/stats/get": { last_24h: {} },
    "config/label_registry/list": [],
  };
  panel._hass = {
    states: {},
    callWS: async (message) => {
      calls.push(message.type);
      if (message.type === "alert_manager/notifications/stats/get") statisticsRequests.push(message);
      if (message.type === "frontend/get_translations") {
        return { resources: TRANSLATIONS[message.language] };
      }
      return responses[message.type];
    },
  };

  await panel._load();

  assert.deepEqual(calls, [
    "alert_manager/config/get",
    "alert_manager/alerts/list",
    "alert_manager/packs/list",
    "alert_manager/history/config/get",
    "alert_manager/config/recovery/get",
    "alert_manager/notifications/stats/get",
    "config/label_registry/list",
    "frontend/get_translations",
    "frontend/get_translations",
  ]);
  assert.deepEqual(panel._packs, completePacks());
  assert.equal(panel._historyLoaded, false);
  assert.equal(panel._coherenceLoaded, false);
  assert.equal(statisticsRequests[0].include_disk_usage, undefined);

  panel._activeTab = "settings";
  await panel._load();
  assert.equal(statisticsRequests[1].include_disk_usage, true);
  await panel._refreshNotificationStats();
  assert.equal(statisticsRequests[2].include_disk_usage, true);
});

test("opening Configuration during bootstrap still requests disk diagnostics after loading", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._render = () => {};
  const statisticsRequests = [];
  let completeBootstrap;
  const bootstrap = new Promise((resolve) => { completeBootstrap = resolve; });
  panel._hass = {
    states: {},
    callWS: async (message) => {
      if (message.type === "alert_manager/notifications/stats/get") {
        statisticsRequests.push(message);
        return { last_24h: {}, diagnostics: message.include_disk_usage
          ? { disk_usage: { bytes: 1024, measured_at: "2026-10-03T12:00:00Z" } } : {} };
      }
      if (message.type === "alert_manager/config/get") {
        await bootstrap;
        return completeConfig();
      }
      if (message.type === "alert_manager/packs/list") return completePacks();
      if (message.type === "alert_manager/alerts/list") return { alerts: [], pending: [] };
      if (message.type === "config/label_registry/list") return [];
      if (message.type === "frontend/get_translations") return { resources: TRANSLATIONS[message.language] };
      return {};
    },
  };
  const loading = panel._load();
  panel._activeTab = "settings";
  panel._refreshTabData("settings");
  assert.equal(statisticsRequests.length, 1);
  assert.equal(statisticsRequests[0].include_disk_usage, undefined);
  completeBootstrap();
  await loading;
  await panel._notificationStatsLoadPromise;
  assert.equal(statisticsRequests.length, 2);
  assert.equal(statisticsRequests[1].include_disk_usage, true);
  assert.equal(panel._notificationStats.diagnostics.disk_usage.bytes, 1024);
});

test("history and coherence data load when their tabs open", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._loading = false;
  panel._render = () => {};
  const calls = [];
  panel._hass = {
    callWS: async (message) => {
      calls.push(message.type);
      if (message.type === "alert_manager/history/list") {
        return { events: [], count: 0, retention_limit: 100, enabled: true };
      }
      return {
        results: [], missing_count: 0, scanned_at: "2026-08-24T12:00:00+00:00",
      };
    },
  };

  await panel._handleClick(actionEvent("tab", null, { tab: "history" }));
  await panel._historyRefreshPromise;
  await panel._handleClick(actionEvent("tab", null, { tab: "coherence" }));

  assert.deepEqual(calls, [
    "alert_manager/history/list",
    "alert_manager/coherence/get",
  ]);
});

test("a recreated panel renders cached state while it refreshes", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const connection = {};
  let translationRequests = 0;
  const responses = {
    "alert_manager/config/get": completeConfig(),
    "alert_manager/alerts/list": {
      active_count: 0,
      pending_count: 0,
      tracked_count: 0,
      alerts: [],
      pending: [],
    },
    "alert_manager/packs/list": completePacks(),
    "alert_manager/history/config/get": { retention_limit: 100, enabled: true },
    "alert_manager/config/recovery/get": { active: false, backups: [] },
    "alert_manager/notifications/stats/get": { last_24h: {} },
    "config/label_registry/list": [],
  };
  const hass = {
    connection,
    states: {},
    callWS: async (message) => {
      if (message.type === "frontend/get_translations") {
        translationRequests += 1;
        return { resources: TRANSLATIONS[message.language] };
      }
      return responses[message.type];
    },
  };
  const previousPanel = new Panel();
  previousPanel._hass = hass;
  previousPanel._config = completeConfig();
  previousPanel._loading = false;
  previousPanel._rememberPanelState();

  const recreatedPanel = new Panel();
  recreatedPanel._hass = hass;
  recreatedPanel._translations = {};
  recreatedPanel._englishTranslations = {};
  assert.equal(recreatedPanel._restorePanelState(), true);
  assert.equal(recreatedPanel._translationsLanguage, "fr");
  assert.equal(recreatedPanel._t("tabs.overview"), previousPanel._t("tabs.overview"));
  assert.deepEqual(recreatedPanel._config, completeConfig());
  assert.equal(recreatedPanel._loading, false);
  const loadingStates = [];
  recreatedPanel._render = () => loadingStates.push(recreatedPanel._loading);

  await recreatedPanel._load();

  assert.ok(loadingStates.length > 0);
  assert.equal(loadingStates.includes(true), false);
  assert.equal(translationRequests, 0);
});

test("an alert deep link waits for a refreshed row before being consumed", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._alerts = { alerts: [], pending: [], acknowledge: [] };
  panel._activeTab = "overview";
  panel._render = () => {};
  const previousLocation = window.location;
  window.location = { search: "?alert=unavailable%3Asensor.test" };
  const opened = [];
  panel._openAlertDetails = (_kind, row) => opened.push(row.id);
  panel._hass = {
    callWS: async () => ({
      active_count: 1,
      pending_count: 0,
      acknowledge_count: 0,
      tracked_count: 1,
      alerts: [{
        id: "unavailable:sensor.test",
        entity_id: "sensor.test",
        name: "Test",
        status: "active",
      }],
      pending: [],
      acknowledge: [],
    }),
  };

  try {
    panel._openAlertDeepLink();
    assert.equal(panel._handledAlertDeepLink, null);

    await panel._refreshAlerts();
    panel._openAlertDeepLink();

    assert.deepEqual(opened, ["unavailable:sensor.test"]);
    assert.equal(panel._handledAlertDeepLink, "unavailable:sensor.test");
  } finally {
    window.location = previousLocation;
  }
});

test("backup restore is sent only after the native confirmation action", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  const backup = {
    id: "backup-1", created_at: "2026-08-30T03:00:00+00:00", rules: 18,
  };
  panel._configRecovery = {
    active: true, backups: [backup],
  };
  panel._render = () => {};
  panel._refreshUiState = () => {};
  const calls = [];
  panel._hass = {
    states: {},
    callWS: async (message) => {
      calls.push(message);
      return { config: completeConfig(), summary: {} };
    },
  };
  panel._applyCompleteConfiguration = async () => true;

  await panel._handleClick(actionEvent(
    "restore-config-backup", null, { backupId: backup.id },
  ));
  assert.deepEqual(panel._backupRestoreCandidate, backup);
  assert.notEqual(panel._backupRestoreCandidate, backup, "dialog notices must not mutate the backup list");
  assert.deepEqual(calls, []);

  await panel._handleClick(actionEvent(
    "confirm-config-backup-restore", null, { backupId: backup.id },
  ));
  assert.deepEqual(calls, [{
    type: "alert_manager/config/backups/restore",
    backup_id: backup.id,
    confirmed: true,
  }]);
});

test("saving a new rule keeps the form open and subsequent saves update the same rule", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._editingRule = { entity_ids: ["todo.liste_d_achats"] };
  panel._ruleDirty = true;
  let refreshes = 0;
  panel._refreshRuleEditor = () => { refreshes++; };
  const calls = [];
  panel._hass = {
    callWS: async (message) => {
      calls.push(message);
      return { ...message.rule, id: "created-id", version: 2 };
    },
  };
  const ruleForm = form(ruleValues());
  panel.shadowRoot.querySelector = (selector) => {
    if (selector === "#rule-form") return ruleForm;
    if (selector === "#rule-condition-template") return { value: "{{ true }}" };
    if (selector === "#rule-message-template") {
      return { value: "État :\n{{ states('todo.liste_d_achats') }}" };
    }
    return null;
  };
  panel._render = () => {};

  await panel._handleClick(actionEvent("save-rule"));

  assert.deepEqual(calls, [
    {
      type: "alert_manager/rules/create",
      rule: {
        name: "Liste vide",
        family: null,
        label_ids: [],
        entity_ids: ["todo.liste_d_achats"],
        enabled: true,
        source: "value",
        attribute: null,
        operator: "equals",
        value: ["0"],
        duration: 900,
        evaluation_interval: 0,
        message: "État :\n{{ states('todo.liste_d_achats') }}",
        update_message_when_active: false,
        condition_template: "{{ true }}",
        flapping_enabled: false,
        flapping_occurrences: null,
        flapping_window: null,
        flapping_recovery: null,
      },
    },
  ]);
  assert.equal(panel._config.rules[0].id, "created-id");
  assert.equal(panel._editingRule.id, "created-id");
  assert.equal(panel._ruleDirty, false);
  assert.equal(panel.dispatchedEvent.type, "hass-notification");
  assert.equal(panel.dispatchedEvent.detail.message, "Règle créée");
  assert.match(panel._renderRuleEditor(), /value="duplicate-rule"/);
  assert.match(panel._renderRuleEditor(), /value="delete-rule"/);

  const edited = form(ruleValues({ name: "Liste modifiée" }));
  panel._ruleDirty = true;
  await panel._handleSubmit({ target: { ...edited, id: "rule-form" }, preventDefault() {} });
  assert.equal(calls[1].type, "alert_manager/rules/update");
  assert.equal(calls[1].rule_id, "created-id");
  assert.equal(panel._config.rules.length, 1);
  assert.equal(panel._config.rules[0].name, "Liste modifiée");
  assert.equal(panel._editingRule.name, "Liste modifiée");
  assert.equal(panel._ruleDirty, false);
  assert.equal(panel.dispatchedEvent.detail.message, "Règle modifiée");
  assert.equal(refreshes, 0);
  panel._confirmAction = () => assert.fail("No changes to discard");
  await panel._cancelRuleEditor();
  assert.equal(panel._editingRule, null);
  assert.equal(refreshes, 1);
});

test("YAML saves preserve the editor, comments and rule id after correcting an error", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._editingRule = {};
  panel._ruleEditorMode = "yaml";
  panel._ruleDirty = true;
  panel._ruleYaml = "name: [";
  panel._render = () => {};
  const calls = [];
  panel._hass = { callWS: async (message) => {
    calls.push(message);
    if (calls.length === 1) throw new Error("Invalid YAML");
    return { ...ruleValues(), id: "yaml-id" };
  } };
  await panel._saveRuleYaml();
  assert.ok(panel._ruleYamlError);
  assert.equal(panel._ruleDirty, true);
  assert.equal(panel._ruleYaml, "name: [");

  const yaml = "# Commentaire\nname: Liste vide\n";
  panel._ruleYaml = yaml;
  panel._refreshRuleEditor = () => assert.fail("Keep the YAML editor mounted");
  await panel._saveRuleYaml();
  assert.equal(panel._ruleYamlError, null);
  assert.equal(panel._ruleEditorMode, "yaml");
  assert.equal(panel._ruleYaml, yaml);
  assert.equal(panel._editingRule.id, "yaml-id");
  assert.equal(panel._ruleDirty, false);
  await panel._saveRuleYaml();
  assert.deepEqual(calls.slice(1), [
    { type: "alert_manager/rules/yaml/create", yaml },
    { type: "alert_manager/rules/yaml/update", rule_id: "yaml-id", yaml },
  ]);
  assert.equal(panel._config.rules.length, 1);
  assert.equal(panel._ruleEditorMode, "yaml");
  assert.equal(panel._ruleYaml, yaml);
});

test("typing during a save keeps later changes unsaved on the newly created rule", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._editingRule = { entity_ids: ["todo.liste_d_achats"] };
  panel._hass = { callWS: async ({ rule }) => ({ ...rule, id: "created-id" }) };
  const saving = panel._saveRule(form(ruleValues()));
  panel._captureRuleDraft(form(ruleValues({ name: "Suite" })));
  panel._ruleDirty = true;
  await saving;
  assert.equal(panel._config.rules[0].name, "Liste vide");
  assert.equal(panel._editingRule.name, "Suite");
  assert.equal(panel._editingRule.id, "created-id");
  assert.equal(panel._ruleDirty, true);
});

test("rule create errors remain visible without clearing the draft", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._hass = { callWS: async () => { throw new Error("Règle refusée"); } };
  panel._editingRule = { entity_ids: ["todo.liste_d_achats"] };
  panel._render = () => {};

  await panel._saveRule(form(ruleValues()));

  assert.equal(panel._notice, null);
  assert.equal(panel._ruleEditorError, "Une erreur inattendue s’est produite.");
  assert.deepEqual(panel._editingRule.entity_ids, ["todo.liste_d_achats"]);
  assert.deepEqual(panel._editingRule.value, ["0"]);
});

test("stale test actions explain how to verify notification recipients", () => {
  const panel = tablePanel();
  assert.equal(
    panel._errorText({ code: "invalid_format", message: "Notification profile changed" }),
    "Test annulé. Rechargez le profil et vérifiez ses destinataires.",
  );
});

test("backend rule validation errors are localized without leaking English", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  const validationError = (message) => ({ code: "invalid_format", message });

  assert.equal(
    panel._errorText(validationError("Range lower bound must not exceed upper bound")),
    "La borne inférieure doit être inférieure ou égale à la borne supérieure.",
  );
  assert.equal(
    panel._errorText(validationError("Range operators require two finite numeric bounds")),
    "Les deux bornes doivent être des nombres valides.",
  );
  assert.equal(
    panel._errorText(validationError("Text operator values must be unique")),
    "Les valeurs de comparaison doivent être uniques.",
  );
  assert.equal(
    panel._errorText(validationError("Rule entity_ids must contain at most 50 items")),
    "Une règle ne peut pas surveiller plus de 50 entités.",
  );
  assert.equal(
    panel._errorText(validationError("rules must contain at most 500 items")),
    "La configuration ne peut pas contenir plus de 500 règles.",
  );
  assert.equal(
    panel._errorText(validationError("Rule condition_template must be non-empty text of at most 65536 characters")),
    "La condition Jinja ne doit pas dépasser 65 536 caractères.",
  );
  assert.equal(
    panel._errorText(validationError("Invalid rule condition_template: parser details")),
    "Le code Jinja de la règle est invalide.",
  );
  assert.equal(
    panel._errorText(validationError("Invalid YAML: parser details")),
    "Le YAML est invalide. Vérifiez sa syntaxe.",
  );
  assert.equal(
    panel._errorText(validationError("A future backend validation message")),
    "Les données sont invalides. Vérifiez les champs et réessayez.",
  );
});

test("text rules serialize several trimmed comparison values", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._editingRule = { entity_ids: ["sensor.ups"] };
  const calls = [];
  panel._hass = {
    callWS: async (message) => {
      calls.push(message);
      return { ...message.rule, id: "contains-id", version: 2 };
    },
  };
  const ruleForm = form(ruleValues({
    name: "UPS",
    entity_ids: ["sensor.ups"],
    operator: "contains",
    value: "unused fallback",
  }));
  ruleForm.querySelectorAll = (selector) => selector === "[data-rule-value-index]"
    ? [{ value: " CHRG " }, { value: "ERROR" }]
    : [];
  panel._render = () => {};

  await panel._saveRule(ruleForm);

  assert.deepEqual(calls[0].rule.value, ["CHRG", "ERROR"]);
  assert.equal(calls[0].rule.operator, "contains");
});

const currentAlert = (changes = {}) => ({
  id: "rule:temperature:sensor.rack",
  type: "rule",
  rule_id: "temperature",
  rule_name: "Température baie",
  entity_id: "sensor.rack",
  name: "Température rack",
  device_id: "device-rack",
  device_name: "Sonde rack",
  area: "Bureau",
  message: "Refroidir la baie",
  value: 34.5,
  unit: "°C",
  condition: "État supérieur à 33 °C pendant 30 s",
  detected_at: "2026-08-26T12:00:00Z",
  due_at: "2026-08-26T12:00:30Z",
  active_since: "2026-08-26T12:00:30Z",
  ...changes,
});

const tablePanel = () => {
  window.localStorage.clear();
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._packs = completePacks();
  panel._labels = [{
    label_id: "critical",
    name: "Critique",
    color: "purple",
    description: "Alerte importante",
  }];
  panel._hass = {
    states: {
      "sensor.rack": { state: "35" },
      "sensor.pending": { state: "10" },
      "sensor.acknowledged": { state: "unavailable" },
    },
    entities: {
      "sensor.rack": { platform: "mqtt", labels: ["critical"] },
      "sensor.pending": { platform: "mqtt", labels: [] },
      "sensor.acknowledged": { platform: "hassio", labels: [] },
    },
    localize: (key) => ({
      "component.mqtt.title": "MQTT",
      "component.hassio.title": "Home Assistant Supervisor",
    })[key],
  };
  panel._alerts = {
    active_count: 1,
    pending_count: 1,
    acknowledge_count: 1,
    tracked_count: 3,
    alerts: [currentAlert()],
    pending: [currentAlert({
      id: "battery:sensor.pending",
      type: "battery",
      rule_name: null,
      entity_id: "sensor.pending",
      name: "Batterie UPS",
      device_id: null,
      device_name: null,
      area: "Garage",
      message: null,
      value: 10,
      unit: "%",
      condition: "Batterie inférieure ou égale à 15%",
      condition_key: "automatic.battery",
      condition_params: { threshold: "15" },
      detected_at: "2026-08-26T12:05:00Z",
      due_at: "2099-08-26T12:15:00Z",
      active_since: null,
    })],
    acknowledge: [currentAlert({
      id: "unavailable:sensor.acknowledged",
      type: "unavailable",
      rule_name: null,
      entity_id: "sensor.acknowledged",
      name: "NAS",
      device_id: "device-nas",
      device_name: "NAS",
      value: "unavailable",
      unit: null,
      detected_at: "2026-08-26T11:00:00Z",
      active_since: "2026-08-26T11:15:00Z",
      acknowledged: true,
      acknowledged_at: "2026-08-26T11:20:00Z",
      acknowledged_by: "Loïc",
    })],
  };
  return panel;
};

test("live entity names use native formatting while history keeps its recorded name", () => {
  const panel = tablePanel();
  const state = panel._hass.states["sensor.rack"];
  state.attributes = { friendly_name: "Legacy temperature" };
  panel._alerts.alerts.push(currentAlert({
    id: "coherence", type: "coherence", entity_id: "sensor.alert_manager_coherence_issue",
    name: "Configuration coherence",
  }));
  panel._hass.states["sensor.alert_manager_coherence_issue"] = { state: "2" };
  let calls = 0;
  panel._hass.formatEntityName = (value) => {
    calls += 1;
    assert.ok(Object.values(panel._hass.states).includes(value));
    return value === state ? "Rack Temperature" : "Native entity";
  };
  const rows = panel._tableRows("overview");
  assert.equal(rows.find((row) => row.entityId === "sensor.rack").entityName, "Rack Temperature");
  assert.equal(rows.find((row) => row.id === "coherence").entityName, "Configuration coherence");
  calls = 0;
  const history = panel._tableRows("history", [{
    ...currentAlert(), event_id: "resolved", entity_name: "Recorded temperature",
    resolved_at: "2026-08-26T13:00:00Z",
  }]);
  assert.equal(history[0].entityName, "Recorded temperature");
  assert.equal(calls, 0);
  delete panel._hass.formatEntityName;
  assert.equal(entityDisplayName(panel._hass, "sensor.rack"), "Legacy temperature");
  assert.equal(entityDisplayName(panel._hass, "sensor.deleted", "Recorded name"), "Recorded name");
  assert.equal(entityDisplayName({}, "sensor.deleted"), "sensor.deleted");
});

test("alert table cells leave every click to the row details action", () => {
  const panel = tablePanel();
  panel._config.rules = [{ id: "temperature", name: "Température baie" }];
  const row = panel._tableRows("overview")[0];
  const entity = panel._nativeEntityCell(row).children[0];

  assert.equal(entity.tagName, "SPAN");
  assert.equal(entity.listeners, undefined);
  assert.equal(panel._nativeEntityIdCell(row), "sensor.rack");
  assert.equal(panel._nativeDeviceCell(row), "Sonde rack");
  assert.equal(panel._nativeRuleCell(row), "Température baie");

  const narrowDevice = panel._nativeEntityCell(row, true, "overview")
    .children[1].children[0];
  assert.equal(narrowDevice.textContent, "Sonde rack");
  assert.equal(narrowDevice.listeners, undefined);
});

test("clicking an alert row opens its detail dialog instead of entity more info", () => {
  const panel = tablePanel();
  const listeners = {};
  const table = {
    addEventListener(name, listener) { listeners[name] = listener; },
    querySelectorAll() { return []; },
    dataset: { alertTablePage: "overview" },
  };
  panel.shadowRoot.querySelector = (selector) => (
    selector === '[data-alert-table-page="overview"]' ? table : null
  );
  const opened = [];
  panel._openAlertDetails = (kind, row) => opened.push([kind, row.id]);
  panel._openMoreInfo = () => assert.fail("row click must not open more info");

  panel._hydrateDataTables();
  listeners["row-click"]({ detail: { id: "rule:temperature:sensor.rack" } });

  assert.deepEqual(opened, [["overview", "rule:temperature:sensor.rack"]]);
});

for (const kind of ["overview", "history"]) {
  test(`${kind} row clicks retain full sequence evidence on initial load and refresh`, () => {
    const panel = tablePanel();
    const listeners = {};
    const table = {
      addEventListener(name, listener) { listeners[name] = listener; },
      querySelectorAll() { return []; },
      querySelector() { return null; },
    };
    panel.shadowRoot.querySelector = (selector) => (
      selector === `[data-alert-table-page="${kind}"]` ? table : null
    );
    const sequence = {
      source: "value_sequence", condition_key: "rule.sequence",
      condition_params: {
        steps: [{ operator: "equals", value: "1" }, { operator: "equals", value: "2" }],
        evidence: [{ step: 1, started_at: "2026-09-15T10:00:00Z", started_value: "1", seconds: 0 }],
      },
    };
    const source = kind === "history" ? historyEvent(sequence) : currentAlert(sequence);
    if (kind === "history") panel._history = { events: [source] };
    else panel._alerts = { ...panel._alerts, alerts: [source], pending: [], acknowledge: [] };
    let opened;
    panel._openAlertDetails = (openedKind, row) => {
      assert.equal(openedKind, kind);
      opened = row;
    };
    panel._hydrateDataTables();
    const id = kind === "history" ? source.event_id : source.id;
    const click = () => {
      listeners["row-click"]({ detail: { id } });
      assert.equal(table.data[0].source, undefined, "keep nested payloads out of native table search");
      assert.equal(opened.source, source);
      const html = panel._renderAlertDetails(kind, opened);
      assert.match(html, /data-alert-timeline/);
      assert.match(html, /data-timestamp="2026-09-15T10:00:00Z"/);
      return html;
    };
    click();
    source.condition_params = { ...source.condition_params, evidence: [
      ...source.condition_params.evidence,
      { step: 2, started_at: "2026-09-15T10:01:00Z", started_value: "2", seconds: 0 },
    ] };
    panel._refreshAlertTableData(kind, table);
    assert.match(click(), /data-timestamp="2026-09-15T10:01:00Z"/);
  });
}

test("late history response cannot restore pending sequence details after activation", async () => {
  const { refreshHistoryOccurrenceDetails } = await import("../frontend-src/components/alert-table.js");
  const panel = tablePanel();
  const first = { step: 1, started_at: "2026-09-15T10:00:00Z", started_value: "1", seconds: 0 };
  const second = { step: 2, started_at: "2026-09-15T10:01:00Z", started_value: "2", seconds: 0 };
  const source = currentAlert({ source: "value_sequence", condition_key: "rule.sequence_pending",
    condition_params: { count: 1, total: 2, next: 2,
      steps: [{ operator: "equals", value: "1" }, { operator: "equals", value: "2" }], evidence: [first] } });
  panel._alerts = { ...panel._alerts, alerts: [], pending: [source], acknowledge: [] };
  const pending = panel._tableRows("overview")[0];
  const dialog = { alertKind: "overview", alertId: pending.id, alertRow: pending,
    querySelector: (selector) => selector === "[data-alert-timeline]" ? { expanded: true } : null };
  panel._alertDetailsDialog = dialog;
  panel._hydrateAlertDetailTimestamps = panel._updateCountdowns = () => {};
  mountActivityPage(panel, "overview");
  panel._alerts.pending = [];
  panel._alerts.alerts = [{ ...source, condition_key: "rule.sequence",
    condition_params: { ...source.condition_params, count: 2, evidence: [first, second] } }];
  panel._refreshOverviewData();
  assert.match(dialog.innerHTML, /data-timestamp="2026-09-15T10:01:00Z"/);
  panel._history = { events: [historyEvent({ id: source.id })] };
  refreshHistoryOccurrenceDetails.call(panel);
  assert.equal(dialog.alertRow.status, "active");
  assert.match(dialog.innerHTML, /alert-details-status-active/);
  assert.match(dialog.innerHTML, /data-timestamp="2026-09-15T10:01:00Z"/);
  assert.match(dialog.innerHTML, /<ha-card[^>]*data-alert-timeline>/);
});

test("backup and system alerts expose the correct HA page only to admins", async () => {
  for (const [type, condition, path] of [
    ["backups", "backup_overdue", "/config/backup"],
    ["system_health", "system_restart", "/config/repairs"],
    ["system_health", "system_app_start", "/config/repairs"],
    ["system_health", "system_app_stopped", "/config/apps"],
  ]) {
    const panel = tablePanel();
    panel._packs.push({ id: type, translation_key: type, state_based: false, exception_targets: [] });
    const key = type + ":source";
    panel._alerts = { alerts: [{ id: key, type, entity_id: key, name: "Home Assistant",
      condition_key: "automatic." + condition, value: "raw_value", detected_at: "2026-08-26T12:00:00Z", active_since: "2026-08-26T12:15:00Z",
    }], pending: [], acknowledge: [] };
    const row = panel._tableRows("overview")[0];
    assert.equal(row.entityId, "");
    const html = panel._renderAlertDetails("overview", row);
    assert.ok(html.includes('data-action="open-alert-health" data-pack-id="' + type + '"'));
    assert.doesNotMatch(html, /more-info|configure-alert-monitoring|data-detail-key="current-value"|raw_value/);
    const links = [];
    panel._navigate = (path) => links.push(path);
    panel._closeAlertDetailsDialog = (afterClose) => afterClose();
    const apps = html.match(/data-action="open-alert-health"[^>]*data-apps="(true)"/)?.[1];
    const open = (packId) => handleAlertTableAction.call(panel, "open-alert-health", { dataset: { packId, apps } }, {});
    await open(type);
    await open("constructor");
    panel._hass.user = { is_admin: false };
    assert.doesNotMatch(panel._renderAlertDetails("overview", row), /open-alert-health/);
    await open(type);
    assert.deepEqual(links, [path]);
  }
});

test("integration alerts link to HA without treating an entry as an entity", async () => {
  const panel = tablePanel();
  panel._packs.push({ id: "integration_errors", translation_key: "integration_errors", state_based: false, exception_targets: [] });
  const key = "integration_errors:01ABC";
  panel._alerts = { alerts: [{
    id: key, type: "integration_errors", entity_id: key, name: "Garage",
    integration: "mqtt", condition_key: "automatic.integration_setup_error",
    value: "setup_error", detected_at: "2026-08-26T12:00:00Z", active_since: "2026-08-26T12:15:00Z",
  }], pending: [], acknowledge: [] };
  const row = panel._tableRows("overview")[0];
  assert.equal(row.entityId, "");
  assert.equal(row.entityName, "Garage");
  assert.equal(row.rule, "Intégrations en erreur");
  const html = panel._renderAlertDetails("overview", row);
  assert.match(html, /Échec du chargement de l’intégration/);
  assert.match(html, /data-action="open-alert-integration" data-integration="mqtt"/);
  assert.doesNotMatch(html, /more-info|configure-alert-monitoring|data-detail-key="current-value"|setup_error/);
  const links = [];
  panel._navigate = (path) => links.push(path);
  panel._closeAlertDetailsDialog = (afterClose) => afterClose();
  const open = () => handleAlertTableAction.call(panel, "open-alert-integration", { dataset: { integration: "mqtt" } }, {});
  await open();
  panel._hass.user = { is_admin: false };
  assert.doesNotMatch(panel._renderAlertDetails("overview", row), /open-alert-integration/);
  await open();
  assert.deepEqual(links, ["/config/integrations/integration/mqtt"]);
});

test("alert details expose translated fields and contextual links", () => {
  const panel = tablePanel();
  panel._config.rules = [{ id: "temperature", name: "Température baie" }];
  const row = panel._tableRows("overview")[0];
  const html = panel._renderAlertDetails("overview", row);

  assert.match(html, /alert-details-summary alert-details-status-active/);
  assert.match(html, /data-detail-status[^>]*aria-label="Alerte active"/);
  assert.match(html, /alert-details-status-label">Active/);
  assert.doesNotMatch(html, /alert-details-entity/);
  assert.doesNotMatch(html, /alert-details-highlight/);
  assert.match(html, /data-detail-key="message"[\s\S]*Message[\s\S]*Refroidir la baie/);
  assert.match(html, /data-detail-key="condition"[\s\S]*Condition[\s\S]*État supérieur/);
  assert.match(html, /data-action="more-info" data-entity-id="sensor\.rack"/);
  assert.match(html, /data-action="open-alert-device" data-device-id="device-rack"/);
  assert.match(html, /data-action="open-alert-rule" data-rule-id="temperature"/);
  assert.match(html, /data-detail-key="current-value"[\s\S]*Valeur actuelle[\s\S]*35 °C/);
  assert.match(html, /data-event-type="detected"[\s\S]*alert-details-sequence-caption[\s\S]*34\.5 °C/);
  assert.match(html, /data-event-type="detected"[\s\S]*data-action="toggle-alert-timestamp"/);
  assert.match(html, /data-event-type="activated"[\s\S]*data-timestamp-mode="absolute"/);
  assert.match(html, /ID de l’alerte/);
  assert.match(html, /<ha-card outlined class="alert-details-card"[^>]*data-alert-timeline>/);
  assert.match(html, /slot="actionItems"[\s\S]*data-alert-id="rule:temperature:sensor\.rack"/);
  assert.match(html, /ha-dropdown-item value="acknowledge"[\s\S]*Acquitter/);
  assert.doesNotMatch(html, /mdi:chevron-right/);
  assert.doesNotMatch(html, /data-action="close-alert-details"/);
});

test("pending alert details keep their remaining time live", () => {
  const panel = tablePanel();
  const row = panel._tableRows("overview").find((item) => item.status === "pending");
  const html = panel._renderAlertDetails("overview", row);

  assert.match(html, /alert-details-summary[\s\S]*<strong data-due="2099-08-26T12:15:00Z" data-start=/);
  assert.equal((html.match(/data-due=/g) || []).length, 1);
  assert.match(html, /am-meter am-delay/);
  assert.doesNotMatch(html, /data-detail-key="remaining"/);
  panel._monitoringEnabled = false;
  const paused = panel._renderAlertDetails("overview", row);
  assert.doesNotMatch(paused, /data-due=/);
  assert.ok(paused.includes(panel._t("table.monitoring_suspended")));
});

test("alert detail timestamps reuse Home Assistant absolute and relative time", async () => {
  const panel = tablePanel();
  const target = {
    dataset: {
      action: "toggle-alert-timestamp",
      timestamp: "2026-08-26T12:00:00Z",
      timestampMode: "absolute",
    },
    matches: () => true,
    querySelectorAll: () => [],
    replaceChildren(component) { this.component = component; },
  };
  panel._hydrateAlertDetailTimestamps(target);
  assert.equal(target.component.tagName, "HA-ABSOLUTE-TIME");
  assert.equal(target.component.datetime, "2026-08-26T12:00:00Z");
  assert.equal(target.component.hass, panel._hass);
  assert.equal(target.component.textContent, panel._date(target.dataset.timestamp));

  await panel._handleClick({
    target: { closest: () => target },
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(target.dataset.timestampMode, "relative");
  assert.equal(target.component.tagName, "HA-RELATIVE-TIME");
  assert.equal(target.component.hass, panel._hass);
  assert.equal(target.component.datetime, target.dataset.timestamp);
  assert.equal(target.component.textContent, panel._date(target.dataset.timestamp));
});

test("alert details read the current value from a configured attribute path", () => {
  const panel = tablePanel();
  panel._hass.states["sensor.rack"].attributes = {
    metrics: { temperature: 9.2 },
    unit_of_measurement: "°C",
  };
  panel._alerts.alerts = [currentAlert({
    value: 11,
    source: "value",
    attribute: "metrics.temperature",
  })];

  const row = panel._tableRows("overview")[0];
  const html = panel._renderAlertDetails("overview", row);

  assert.match(html, /data-detail-key="current-value"[\s\S]*9\.2 °C/);
  assert.match(html, /data-event-type="detected"[\s\S]*alert-details-sequence-caption[\s\S]*11 °C/);
});

test("history details show the stored trigger value under detection", () => {
  const panel = tablePanel();
  const event = {
    ...currentAlert(),
    event_id: "history-1",
    trigger_value: 34.5,
    active_at: "2026-08-26T12:00:30Z",
    resolved_at: "2026-08-26T12:15:30Z",
    total_duration_seconds: 930,
  };
  const row = panel._tableRows("history", [event])[0];
  const html = panel._renderAlertDetails("history", row);

  assert.doesNotMatch(html, /data-detail-key="current-value"/);
  assert.match(html, /data-event-type="detected"[\s\S]*alert-details-sequence-caption[\s\S]*34\.5 °C/);
});

test("an alert message identical to its condition is not displayed twice", () => {
  const panel = tablePanel();
  const condition = "État supérieur à 33 °C pendant 30 s";
  panel._alerts.alerts = [currentAlert({ message: `  ${condition}\n` })];

  const row = panel._tableRows("overview")[0];
  const html = panel._renderAlertDetails("overview", row);

  assert.equal(row.message, "");
  assert.doesNotMatch(html, /data-detail-key="message"/);
  assert.match(html, /data-detail-key="condition"/);
});

test("history details use the loaded journal without rebuilding the list behind the drawer", () => {
  const panel = tablePanel();
  panel._activeTab = "history";
  panel._historyLoaded = true;
  const event = historyEvent();
  panel._history = { events: [event, { ...event, event_id: "second" }, historyEvent({ id: "other", event_id: "third" })] };
  const row = panel._tableRows("history", [event])[0];
  let requests = 0;
  panel._refreshHistory = () => { requests++; };
  panel.shadowRoot.append = () => {};
  panel._openAlertDetails("history", row);
  assert.equal(requests, 0);
  assert.equal(panel._alertDetailsDialog.historyOccurrenceCount, 2);
  panel._historyLoaded = false;
  panel._openAlertDetails("history", row);
  assert.equal(requests, 1);
});

test("alert details header uses the rule name and reverses its acknowledgement action", () => {
  const panel = tablePanel();
  const content = { scrollTop: 140 };
  const overlay = fakeDomElement("div");
  overlay.querySelector = (selector) => selector === ".alert-details-body" ? content : null;
  const create = document.createElement;
  document.createElement = (tag) => tag === "div" ? overlay : create(tag);
  panel.shadowRoot.append = (node) => assert.equal(node, overlay);
  panel._refreshHistory = () => {};
  const activeRow = panel._tableRows("overview").find((row) => row.status === "active");
  try {
    panel._openAlertDetails("overview", activeRow);
  } finally {
    document.createElement = create;
  }
  assert.equal(panel._alertDetailsDialog, overlay);
  assert.match(overlay.innerHTML, /class="side-drawer alert-details-drawer"/);
  assert.match(overlay.innerHTML, /slot="navigationIcon"[^>]*data-action="close-alert-details"/);
  assert.match(overlay.innerHTML, /slot="title">Température baie/);
  assert.match(content.innerHTML, /Température rack/);
  assert.match(overlay.innerHTML, /class="rule-editor-resize"/);
  assert.match(content.innerHTML, /data-alert-details-menu/);
  assert.equal(content.scrollTop, 140);
  assert.equal(panel._alertDetailsDialog.alertKind, "overview");
  assert.equal(panel._alertDetailsDialog.alertId, activeRow.id);
  assert.equal(panel._alertDetailsDialog.headerTitle, "Température baie");

  const acknowledgedRow = panel._tableRows("overview")
    .find((row) => row.status === "acknowledged");
  const acknowledgedHtml = panel._renderAlertDetails("overview", acknowledgedRow);
  assert.match(acknowledgedHtml, /ha-dropdown-item value="unacknowledge"/);
  assert.match(acknowledgedHtml, /Désacquitter/);
});

test("alert details acknowledgement menu reuses the alert service and refreshes the dialog", async () => {
  const panel = tablePanel();
  const calls = [];
  panel._hass.callService = async (...args) => calls.push(args);
  panel._refreshUiState = () => {};
  mountActivityPage(panel, "overview");
  panel._alertDetailsDialog = { alertKind: "overview", alertId: "rule:temperature:sensor.rack", innerHTML: "" };

  await panel._handleMenuSelected({
    composedPath: () => [{ dataset: {
      alertDetailsMenu: "",
      alertId: "rule:temperature:sensor.rack",
    } }],
    detail: { value: "acknowledge" },
  });

  assert.deepEqual(calls, [[
    "alert_manager",
    "acknowledge",
    { alert_id: "rule:temperature:sensor.rack" },
  ]]);
  assert.match(panel._alertDetailsDialog.innerHTML, /value="unacknowledge"/);
  assert.match(panel._alertDetailsDialog.innerHTML, /alert-details-status-acknowledged/);
});

test("alert details use compact rows without forcing internal dialog width", () => {
  const panel = tablePanel();
  const styles = compactCss(panel._styles());

  assert.match(styles, /\.alert-details-list\{width:100%;min-width:0;margin:0\}/);
  assert.match(styles, /\.alert-details-item\{display:grid;min-width:0;grid-template-columns:[^}]+border-bottom:/);
  assert.match(styles, /\.alert-details-card\{display:block;overflow:hidden;/);
  assert.match(styles, /\.alert-details-card\{[^}]*flex-shrink:0;/);
  assert.match(styles, /\.alert-details-summary\{[^}]*flex-shrink:0;/);
  assert.match(styles, /\.alert-details-notice\{display:block;flex:none;margin-bottom:var\(--ha-space-2,8px\)\}/);
  assert.doesNotMatch(styles, /min-width:min\(620px/);
  assert.doesNotMatch(styles, /mdi:chevron-right/);
  assert.doesNotMatch(styles, /\.alert-details-item\{[^}]*background:/);
  assert.match(styles, /\.alert-details-overlay\{display:contents\}/);
  assert.match(styles, /ha-card\.side-drawer\{position:fixed;[^}]*inset-inline-end:/);
  assert.doesNotMatch(styles, /ha-adaptive-dialog\.alert-details-dialog/);
});

test("more info opens only after the alert details dialog is fully closed", async () => {
  const panel = tablePanel();
  const dialog = { remove() { this.removed = true; } };
  panel._alertDetailsDialog = dialog;
  let openedEntity = null;
  panel._openMoreInfo = (entityId) => {
    assert.equal(dialog.removed, true);
    assert.equal(panel._alertDetailsDialog, null);
    openedEntity = entityId;
  };
  const click = {
    prevented: false,
    stopped: false,
    preventDefault() { this.prevented = true; },
    stopPropagation() { this.stopped = true; },
    target: {
      closest() {
        return { dataset: { action: "more-info", entityId: "sensor.rack" } };
      },
    },
  };

  await panel._handleClick(click);

  assert.equal(click.prevented, true);
  assert.equal(click.stopped, true);
  assert.equal(dialog.removed, true);
  assert.equal(openedEntity, "sensor.rack");
});

test("opening a custom rule from an alert navigates and opens its mobile editor", async () => {
  const panel = tablePanel();
  const configuredRule = {
    id: "temperature",
    name: "Température baie",
    entity_ids: ["sensor.rack"],
  };
  panel._config.rules = [configuredRule];
  const navigations = [];
  const renders = [];
  let sheetLoaded = false;
  panel._narrow = true;
  panel._nativeBottomSheetTag = () => sheetLoaded ? "ha-snap-bottom-sheet" : undefined;
  panel._loadNativeBottomSheet = async () => { sheetLoaded = true; return true; };
  panel._navigate = (path) => navigations.push(path);
  panel._render = () => { renders.push(panel._renderRuleEditor()); };

  assert.equal(await panel._openRuleEditor("temperature", { navigate: true }), true);
  assert.deepEqual(navigations, ["/alert-manager/rules"]);
  assert.equal(panel._activeTab, "rules");
  assert.deepEqual(panel._editingRule, configuredRule);
  assert.notEqual(panel._editingRule, configuredRule);
  assert.equal(renders.length, 1);
  assert.match(renders[0], /^<ha-snap-bottom-sheet/);
});

test("the overview counters still open pending and acknowledged cards and reset to active", async () => {
  const panel = tablePanel();
  const select = (status) => panel._handleClick(actionEvent("filter-summary-status", undefined, { status }));
  await select("pending");
  assert.match(panel._renderOverview(), /data-id="battery:sensor.pending"/);
  assert.doesNotMatch(panel._renderOverview(), /data-id="rule:temperature:sensor.rack"/);
  await select("acknowledged");
  assert.match(panel._renderOverview(), /data-id="unavailable:sensor.acknowledged"/);
  await select("acknowledged");
  assert.match(panel._renderOverview(), /data-id="battery:sensor.pending"/);
  assert.match(panel._renderOverview(), /data-id="rule:temperature:sensor.rack"/);
  await panel._handleClick(actionEvent("activity-reset"));
  assert.deepEqual(panel._tableState.overview.filters.status, ["active"]);
  assert.doesNotMatch(panel._renderOverview(), /data-id="battery:sensor.pending"/);
});

test("overview defaults to active cards only and keeps all row metadata", () => {
  const panel = tablePanel();
  const html = panel._renderOverview();
  assert.deepEqual(panel._tableState.overview.columns, [
    "status", "entity", "device", "rule", "integration", "timeline",
  ]);
  assert.equal(panel._tableState.overview.sortBy, "status");
  assert.equal(panel._tableState.overview.sortDirection, "asc");
  assert.deepEqual(panel._tableState.overview.filters.status, ["active"]);
  assert.deepEqual(panel._tableState.history.filters.status, []);
  assert.match(html, /class="am-cards"/);
  assert.match(html, /data-id="rule:temperature:sensor.rack"/);
  assert.doesNotMatch(html, /data-id="battery:sensor.pending"|data-action="activity-reset"/);
  assert.match(html, /<ha-input-search/);
  assert.doesNotMatch(html, /unavailable:sensor.acknowledged|data-alert-table-page|activity-layout/);
  assert.equal(panel._filterCount("overview"), 1);
  assert.deepEqual(
    panel._filteredTableRows("overview", panel._tableRows("overview")).map((row) => row.status),
    ["active"],
  );
  const rows = panel._nativeTableData("overview", panel._tableRows("overview"));
  assert.equal(rows.length, 3);
  assert.deepEqual(new Set(rows.map((row) => row.statusLabel)), new Set([
    "Alerte active", "Alerte à venir", "Alerte acquittée",
  ]));
  const active = rows.find((row) => row.status === "active");
  const pending = rows.find((row) => row.status === "pending");
  assert.equal(active.value, "34.5 °C");
  assert.equal(active.condition, "État supérieur à 33 °C pendant 30 s");
  assert.equal(pending.message, "");
  assert.equal(pending.condition, "Batterie inférieure ou égale à 15 %");
  assert.equal(panel._nativeTableCell("overview", active, "integration"), "MQTT");
  const status = panel._nativeStatusCell(active, "overview");
  assert.equal(status.attributes["aria-label"], "Alerte active");
  assert.equal(status.children[0].tagName, "HA-ICON");
  assert.equal(status.children[0].attributes.icon, "mdi:format-list-checks");
  assert.match(status.style.cssText, /align-items:center;justify-content:center/);
  assert.match(status.children[0].style.cssText, /margin:0/);
  assert.match(status.children[0].style.cssText, /translate\(-50%,-50%\)/);
});

test("native Home Assistant data table receives columns, rows, sort and visibility", () => {
  const panel = tablePanel();
  panel._tableState.overview.filters.status = ["active"];
  panel._tableState.overview.search = "garage";
  const table = { addEventListener() {}, querySelectorAll() { return []; }, dataset: {} };
  panel.shadowRoot.querySelector = (selector) => (
    selector === '[data-alert-table-page="overview"]' ? table : null
  );

  panel._hydrateDataTables();

  assert.equal(table.columns.status.title, "");
  assert.equal(table.columns.status.label, "Statut");
  assert.equal(table.columns.status.showNarrow, true);
  assert.equal(table.columns.entity.main, true);
  assert.equal(table.columns.entity.sortable, true);
  assert.equal(table.columns.integration.title, "Intégration");
  assert.equal(table.columns.integration.sortable, true);
  assert.equal(table.columns.integration.defaultHidden, false);
  assert.equal(table.columns.timeline.defaultHidden, false);
  assert.equal(table.columns.value.defaultHidden, true);
  assert.equal(table.columns.condition.defaultHidden, true);
  assert.equal(table.columns.entity.minWidth, "180px");
  assert.equal(table.columns.entity.maxWidth, undefined);
  assert.equal(table.columns.entity.flex, 1.4);
  assert.equal(table.columns.timeline.maxWidth, undefined);
  assert.equal(table.columns.timeline.flex, 1.2);
  assert.equal(table.columns.condition.showNarrow, false);
  assert.equal(table.data.length, 1);
  assert.equal(table.data[0].status, "active");
  assert.equal(table.filters, 1);
  assert.equal(table.filter, "garage");
  assert.equal(table.id, "id");
  assert.deepEqual(table.initialSorting, { column: "status", direction: "asc" });
  assert.equal(table.selectable, true);
  assert.equal(table.clickable, true);
  assert.deepEqual(
    table.columnOrder.slice(0, panel._tableState.overview.columns.length),
    panel._tableState.overview.columns,
  );
  assert.ok(table.hiddenColumns.includes("entity_id"));
  assert.equal(table.columns.device_group.groupable, true);
  assert.equal(table.columns.search_index.filterable, true);
  const historyColumns = panel._nativeTableColumns("history");
  assert.equal(historyColumns.detected.defaultHidden, false);
  assert.equal(historyColumns.resolved.defaultHidden, true);
  assert.equal(historyColumns.detected.maxWidth, undefined);
});

test("pending countdown is dynamic only while monitoring is enabled", () => {
  const panel = tablePanel();
  const pending = panel._tableRows("overview").find((row) => row.status === "pending");
  const enabled = panel._nativeTimelineCell(pending);
  assert.equal(enabled.children[1].dataset.due, "2099-08-26T12:15:00Z");
  panel._monitoringEnabled = false;
  const suspended = panel._nativeTimelineCell(pending);
  assert.equal(suspended.children[1].dataset.due, undefined);
  assert.equal(suspended.children[1].textContent, "Délai suspendu — surveillance désactivée");

  const node = { dataset: { due: "2099-08-26T12:15:00Z" }, textContent: "stable" };
  panel.shadowRoot.querySelectorAll = () => [node];
  panel._updateCountdowns();
  assert.equal(node.textContent, "stable");

  const drawerNode = { dataset: { due: "2099-08-26T12:15:00Z" }, textContent: "stable" };
  panel._monitoringEnabled = true;
  panel._remaining = (due) => `updated:${due}`;
  panel.shadowRoot.querySelectorAll = (selector) => selector === "[data-due]" ? [node, drawerNode] : [];
  panel._updateCountdowns();
  assert.equal(node.textContent, "updated:2099-08-26T12:15:00Z");
  assert.equal(drawerNode.textContent, node.textContent);

  panel._render = () => {};
  panel.hass = {
    states: {
      "sensor.alert_manager_main_active": { state: "0", attributes: { alerts: [] } },
      "sensor.alert_manager_main_pending": { state: "0", attributes: { alerts: [] } },
      "sensor.alert_manager_main_acknowledge": { state: "0", attributes: { alerts: [] } },
      "switch.alert_manager_main_monitoring": { state: "off", attributes: {} },
    },
  };
  assert.equal(panel._alerts.pending.length, 1);
});

test("search covers alert fields and Home Assistant entity metadata", () => {
  const panel = tablePanel();
  const rows = panel._tableRows("overview");
  for (const query of [
    "Température baie", "sensor.rack", "Sonde rack", "Bureau", "Refroidir",
    "supérieur à 33", "34.5", "Alerte active", "mqtt", "Critique", "sensor",
  ]) {
    panel._tableState.overview.search = query;
    assert.ok(panel._filteredTableRows("overview", rows).some((row) => (
      row.id === "rule:temperature:sensor.rack"
    )));
  }
});

test("filters combine and can be reset without changing table data", () => {
  const panel = tablePanel();
  const rows = panel._tableRows("overview");
  panel._tableState.overview.filters.status = ["pending"];
  panel._tableState.overview.filters.area = ["Garage"];
  assert.deepEqual(panel._filteredTableRows("overview", rows).map((row) => row.id), [
    "battery:sensor.pending",
  ]);
  assert.equal(panel._filterCount("overview"), 2);
  panel._resetTableFilters("overview");
  assert.equal(panel._filterCount("overview"), 0);
  assert.equal(panel._filteredTableRows("overview", rows).length, 3);
});

test("individual facet and date filters target their exact fields", () => {
  const panel = tablePanel();
  const rows = panel._tableRows("overview");
  const cases = [
    ["device", "Sonde rack", ["rule:temperature:sensor.rack"]],
    ["area", "Garage", ["battery:sensor.pending"]],
    ["rule", "Température baie", ["rule:temperature:sensor.rack"]],
    ["integration", "mqtt", ["battery:sensor.pending", "rule:temperature:sensor.rack"]],
    ["labels", "critical", ["rule:temperature:sensor.rack"]],
    ["domain", "sensor", ["battery:sensor.pending", "rule:temperature:sensor.rack", "unavailable:sensor.acknowledged"]],
    ["entity", "sensor.acknowledged", ["unavailable:sensor.acknowledged"]],
  ];
  for (const [key, value, expected] of cases) {
    Object.keys(panel._tableState.overview.filters).forEach((filter) => {
      panel._tableState.overview.filters[filter] = ["detectedFrom", "detectedTo", "resolvedFrom", "resolvedTo"].includes(filter) ? "" : [];
    });
    panel._tableState.overview.filters[key] = [value];
    const matches = panel._filteredTableRows("overview", rows).map((row) => row.id);
    assert.deepEqual(matches.sort(), expected.sort());
  }
  panel._resetTableFilters("overview");
  panel._tableState.overview.filters.detectedFrom = "2026-08-26T08:00:00.000Z";
  panel._tableState.overview.filters.detectedTo = "2026-08-26T23:00:00.000Z";
  assert.equal(panel._filterCount("overview"), 1);
  assert.equal(panel._filteredTableRows("overview", rows).length, 3);
});

test("date range filtering preserves the selected start and end times", () => {
  const panel = tablePanel();
  assert.equal(panel._dateMatches(
    "2026-08-27T10:30:00.000Z",
    "2026-08-27T10:00:00.000Z",
    "2026-08-27T11:00:00.000Z",
  ), true);
  assert.equal(panel._dateMatches(
    "2026-08-27T11:30:00.000Z",
    "2026-08-27T10:00:00.000Z",
    "2026-08-27T11:00:00.000Z",
  ), false);
});

test("native grouping works for device, area, rule and status and remembers collapsed groups", () => {
  const panel = tablePanel();
  panel._resetTableFilters("overview");
  const rows = panel._filteredTableRows("overview", panel._tableRows("overview"));
  const data = panel._nativeTableData("overview", rows);
  assert.ok(new Set(data.map((row) => row.device_group)).size >= 2);
  assert.ok(new Set(data.map((row) => row.area_group)).size >= 2);
  assert.ok(new Set(data.map((row) => row.rule_group)).size >= 2);
  assert.ok(new Set(data.map((row) => row.status_group)).size >= 2);
  assert.equal(panel._nativeGroupColumn("device"), "device_group");
  assert.equal(panel._tableStateGroupColumn("status_group"), "status");
  panel._tableState.overview.groupBy = "device";
  const listeners = {};
  const table = {
    addEventListener(name, callback) { listeners[name] = callback; },
    querySelectorAll() { return []; },
    dataset: {},
  };
  panel.shadowRoot.querySelector = (selector) => (
    selector === '[data-alert-table-page="overview"]' ? table : null
  );
  panel._hydrateDataTables();
  const group = table.data[0].device_group;
  listeners["collapsed-changed"]({ detail: { value: [group] } });
  assert.equal(panel._collapsedTableGroups.has(`overview:${group}`), true);
  listeners["grouping-changed"]({ detail: { value: "area_group" } });
  assert.equal(panel._tableState.overview.groupBy, "area");
});

test("sorting handles dates, numeric values and text in both directions", () => {
  const panel = tablePanel();
  panel._resetTableFilters("overview");
  const rows = panel._tableRows("overview");
  assert.deepEqual(
    panel._filteredTableRows("overview", rows).map((row) => row.status),
    ["active", "pending", "acknowledged"],
  );
  panel._tableState.overview.sortBy = "value";
  panel._tableState.overview.sortDirection = "asc";
  assert.equal(panel._filteredTableRows("overview", rows)[0].rawValue, 10);
  panel._tableState.overview.sortDirection = "desc";
  assert.equal(panel._filteredTableRows("overview", rows)[0].rawValue, "unavailable");
  panel._tableState.overview.sortBy = "detected";
  assert.equal(panel._filteredTableRows("overview", rows)[0].entityId, "sensor.pending");
  panel._tableState.overview.sortBy = "entityName";
  panel._tableState.overview.sortDirection = "asc";
  assert.deepEqual(panel._filteredTableRows("overview", rows).map((row) => row.entityName), [
    "Batterie UPS", "NAS", "Température rack",
  ]);
});

test("column visibility, order and table preferences persist locally", () => {
  const panel = tablePanel();
  panel._tableState.overview.columns = ["status", "entity", "area", "value"];
  panel._tableState.overview.groupBy = "device";
  panel._tableState.overview.sortBy = "value";
  panel._tableState.overview.sortDirection = "asc";
  panel._saveTablePreferences();

  const Panel = customElements.get("alert-manager-panel");
  const restored = new Panel();
  assert.deepEqual(restored._tableState.overview.columns, ["status", "entity", "area", "value"]);
  assert.equal(restored._tableState.overview.groupBy, "device");
  assert.equal(restored._tableState.overview.sortBy, "value");
  assert.equal(restored._tableState.overview.sortDirection, "asc");

  const invalid = makeTableState("overview", { columns: ["value"] });
  assert.ok(invalid.columns.includes("status"));
  assert.ok(invalid.columns.includes("entity"));
  const migrated = makeTableState("overview", {
    columns: ["status", "device", "entity", "value", "condition", "detected", "timeline"],
  });
  assert.deepEqual(migrated.columns, [
    "status", "entity", "device", "rule", "integration", "timeline",
  ]);
  const migratedDev7 = makeTableState("overview", {
    columns: ["status", "entity", "device", "value", "condition", "detected", "timeline"],
  });
  assert.deepEqual(migratedDev7.columns, migrated.columns);
  const migratedPreviousSort = makeTableState("overview", {
    sortBy: "detected",
    sortDirection: "desc",
  });
  assert.equal(migratedPreviousSort.sortBy, "status");
  assert.equal(migratedPreviousSort.sortDirection, "asc");
});

test("malformed table preferences fall back without breaking panel startup", () => {
  assert.deepEqual(
    makeTableState("overview", null).columns,
    ["status", "entity", "device", "rule", "integration", "timeline"],
  );
  assert.deepEqual(
    makeTableState("history", "invalid").columns,
    ["status", "entity", "device", "rule", "integration", "detected"],
  );
});

test("native settings dialog events hide, reorder and restore optional columns", () => {
  const panel = tablePanel();
  const listeners = {};
  const historyListeners = {};
  const table = {
    addEventListener(name, callback) { listeners[name] = callback; },
    querySelectorAll() { return []; },
    dataset: {},
  };
  const historyTable = {
    addEventListener(name, callback) { historyListeners[name] = callback; },
    querySelectorAll() { return []; },
    dataset: {},
  };
  panel.shadowRoot.querySelector = (selector) => {
    if (selector === '[data-alert-table-page="overview"]') return table;
    if (selector === '[data-alert-table-page="history"]') return historyTable;
    return null;
  };
  panel._hydrateDataTables();
  const order = ["status", "entity", "value", "area", "device", "condition", "detected", "timeline"];
  listeners["columns-changed"]({ detail: { columnOrder: order, hiddenColumns: ["device"] } });
  assert.equal(panel._tableState.overview.columns.includes("device"), false);
  assert.deepEqual(panel._tableState.overview.columns.slice(0, 4), ["status", "entity", "value", "area"]);
  listeners["columns-changed"]({ detail: { columnOrder: undefined, hiddenColumns: undefined } });
  assert.deepEqual(panel._tableState.overview.columns, [
    "status", "entity", "device", "rule", "integration", "timeline",
  ]);
  panel._tableState.history.columns = ["status", "entity", "resolved"];
  historyListeners["columns-changed"]({ detail: { columnOrder: undefined, hiddenColumns: undefined } });
  assert.deepEqual(panel._tableState.history.columns, [
    "status", "entity", "device", "rule", "integration", "detected",
  ]);
});

test("selection actions are available from the cards and preserve the selected IDs", async () => {
  const panel = tablePanel();
  panel._selectionMode = true;
  panel._selectedAlertIds = new Set(["rule:temperature:sensor.rack"]);
  const listeners = {};
  let restoredSelection = [];
  const table = {
    addEventListener(name, callback) { listeners[name] = callback; },
    querySelectorAll() { return []; },
    dataset: {},
    updateComplete: Promise.resolve(),
    shadowRoot: {
      querySelector() {
        return { requestUpdate() { restoredSelection = this._checkedRows; } };
      },
    },
  };
  panel.shadowRoot.querySelector = (selector) => (
    selector === '[data-alert-table-page="overview"]' ? table : null
  );
  panel._hydrateDataTables();
  await new Promise((resolve) => setTimeout(resolve, 1));
  assert.equal(table.selectable, true);
  assert.match(panel._renderOverview(), /class="am-selection-actions"/);
  assert.deepEqual(restoredSelection, ["rule:temperature:sensor.rack"]);
  listeners["selection-changed"]({ detail: { value: ["rule:temperature:sensor.rack"] } });
  assert.equal(panel._selectedAlertIds.has("rule:temperature:sensor.rack"), true);
  assert.equal(table.selected, 1);
});

test("selection mode selects visible rows and mixed bulk actions affect compatible alerts only", async () => {
  const panel = tablePanel();
  panel._selectionMode = true;
  panel._selectedAlertIds = new Set(panel._tableRows("overview").map((row) => row.id));
  const toolbar = panel._renderSelectionActions(
    "overview",
    panel._tableRows("overview"),
  );
  assert.match(toolbar, /Acquitter \(1\)/);
  assert.match(toolbar, /Désacquitter \(1\)/);

  const calls = [];
  panel._api.call = async (message) => { calls.push(message); };
  panel._render = () => {};
  await panel._bulkAlertAction("acknowledge");
  assert.deepEqual(calls, [{
    type: "alert_manager/alerts/acknowledgement/update",
    alert_ids: ["rule:temperature:sensor.rack"],
    acknowledged: true,
  }]);
  assert.equal(panel._alerts.active_count, 0);
  assert.equal(panel._alerts.acknowledge_count, 2);
  assert.match(panel._notice.text, /1 alerte/);

  await panel._bulkAlertAction("unacknowledge");
  assert.deepEqual(calls[1], {
    type: "alert_manager/alerts/acknowledgement/update",
    alert_ids: ["unavailable:sensor.acknowledged"],
    acknowledged: false,
  });
  assert.equal(panel._selectedAlertIds.has("battery:sensor.pending"), true);
});

test("full history offers deletion selection in the journal and no runtime actions", () => {
  const panel = tablePanel();
  panel._historyConfig = { retention_limit: 100, enabled: true };
  panel._history = {
    events: [historyEvent()],
  };
  panel._activityArchive = true;
  panel._historySelectionMode = true;
  const html = panel._renderHistory();
  assert.deepEqual(panel._tableState.history.columns, [
    "status", "entity", "device", "rule", "integration", "detected",
  ]);
  const rows = panel._nativeTableData("history", panel._tableRows("history", panel._history.events));
  assert.equal(rows[0].statusLabel, "Résolue après acquittement");
  assert.equal(rows[0].integration, "mqtt");
  assert.equal(rows[0].integrationLabel, "MQTT");
  assert.equal(rows[0].value, "34.5 °C");
  assert.match(html, /data-activity="history"/);
  assert.match(html, /data-action="activity-selection"/);
  assert.match(html, /class="am-selection-actions"/);
  assert.doesNotMatch(html, /hass-tabs-subpage-data-table/);
  assert.match(html, /data-action="delete-history"/);
  assert.doesNotMatch(html, /bulk-acknowledge|bulk-unacknowledge|data-due=/);
  assert.doesNotMatch(html, /data-table-filter-option="status"/);
  assert.doesNotMatch(html, /data-table-filter-option="acknowledged"/);
  assert.doesNotMatch(html, /<button|<select|type="radio"|type="checkbox"/);
});

test("filter pane uses native Home Assistant filters with reset controls in headers", () => {
  const panel = tablePanel();
  panel._tableState.overview.filters.status = ["active"];
  panel._tableState.overview.filters.detectedFrom = "2026-08-26";
  const html = panel._renderFilterPane("overview", panel._tableRows("overview"));
  assert.match(html, /data-table-filter-option="status"/);
  assert.match(html, /data-table-filter-option="device"/);
  assert.match(html, /data-table-filter-option="rule"/);
  assert.match(html, /data-table-filter-option="integration"/);
  assert.match(html, /data-table-filter-option="labels"/);
  assert.match(html, /data-table-filter-option="domain"/);
  assert.match(html, /data-table-filter-option="area"/);
  assert.doesNotMatch(html, /data-table-filter-option="acknowledged"/);
  assert.match(html, /filter-badge">1<\/span><ha-icon-button data-action="clear-filter-section"/);
  assert.match(html, /<div class="date-filter-fields"[\s\S]*data-table-date-range="detected"/);
  assert.doesNotMatch(html, /<ha-date-range-picker/); // Created with dates before connection.
  assert.doesNotMatch(html, /data-table-date-filter|<ha-selector/);
  assert.doesNotMatch(html, /<ha-input type="date"/);
  assert.doesNotMatch(html, /native-filter-actions|data-action="reset-filters"|class="table-toolbar"/);
});

test("native facet filters support multiple values and global clearing", () => {
  const panel = tablePanel();
  panel._tableState.overview.filters.status = ["active"];
  panel._render = () => {};
  const pageListeners = {};
  const checkboxListeners = {};
  const checkbox = {
    dataset: {
      tableFilterOption: "status",
      filterValue: "pending",
    },
    checked: false,
    addEventListener(name, callback) { checkboxListeners[name] = callback; },
  };
  const table = {
    dataset: {},
    addEventListener(name, callback) { pageListeners[name] = callback; },
    querySelectorAll(selector) {
      return selector === "ha-checkbox[data-table-filter-option]" ? [checkbox] : [];
    },
  };
  panel.shadowRoot.querySelector = (selector) => (
    selector === '[data-alert-table-page="overview"]' ? table : null
  );
  panel._hydrateDataTables();
  assert.equal(checkbox.checked, false);
  checkbox.checked = true;
  checkboxListeners.change({ stopPropagation() {} });
  assert.deepEqual(panel._tableState.overview.filters.status, ["active", "pending"]);
  pageListeners["clear-filter"]();
  assert.equal(panel._filterCount("overview"), 0);
});

test("date filters use the native Home Assistant date range picker", () => {
  const panel = tablePanel();
  panel._tableState.overview.filters.detectedFrom = "2026-08-26T08:00:00.000Z";
  panel._tableState.overview.filters.detectedTo = "2026-08-27T11:00:00.000Z";
  panel._render = () => {};
  const listeners = {};
  const datePicker = { addEventListener(name, callback) { listeners[name] = callback; } };
  const previousCreate = document.createElement;
  document.createElement = (tag) => {
    assert.equal(tag, "ha-date-range-picker");
    return datePicker;
  };
  let connected = false;
  const container = {
    querySelector() { return connected ? datePicker : null; },
    replaceChildren(picker) {
      assert.equal(picker, datePicker);
      assert.ok(Number.isFinite(picker.startDate.getTime()));
      assert.ok(Number.isFinite(picker.endDate.getTime()));
      connected = true;
    },
    dataset: {
      tableDateRange: "detected",
      tableRangeStart: "2026-08-26T08:00:00.000Z",
      tableRangeEnd: "2026-08-27T11:00:00.000Z",
    },
    isConnected: true,
    addEventListener(name, callback) { listeners[name] = callback; },
  };
  const table = {
    dataset: {},
    addEventListener() {},
    querySelectorAll(selector) {
      if (selector === "[data-table-date-range]") return [container];
      return [];
    },
  };
  panel.shadowRoot.querySelector = (selector) => (
    selector === '[data-alert-table-page="overview"]' ? table : null
  );

  try {
    panel._hydrateDataTables();
    panel._hydrateDataTables();
  } finally {
    document.createElement = previousCreate;
  }

  assert.equal(datePicker.startDate.toISOString(), "2026-08-26T08:00:00.000Z");
  assert.equal(datePicker.endDate.toISOString(), "2026-08-27T11:00:00.000Z");
  assert.equal(datePicker.extendedPresets, true);
  assert.equal(datePicker.timePicker, true);
  assert.equal(datePicker.backdrop, true);
  listeners["value-changed"]({ detail: { value: {
    startDate: new Date("2026-08-27T09:00:00.000Z"),
    endDate: new Date("2026-08-27T12:30:00.000Z"),
  } } });
  assert.equal(panel._tableState.overview.filters.detectedFrom, "2026-08-27T09:00:00.000Z");
  assert.equal(panel._tableState.overview.filters.detectedTo, "2026-08-27T12:30:00.000Z");
  listeners["value-changed"]({ detail: { value: {
    startDate: new Date("invalid"),
    endDate: new Date("2026-08-28T12:30:00.000Z"),
  } } });
  assert.equal(panel._tableState.overview.filters.detectedFrom, "2026-08-27T09:00:00.000Z");
  assert.equal(panel._tableState.overview.filters.detectedTo, "2026-08-27T12:30:00.000Z");
});

test("native wrapper events update search grouping sorting and columns", () => {
  const panel = tablePanel();
  const listeners = {};
  const table = {
    addEventListener(name, callback) { listeners[name] = callback; },
    querySelectorAll() { return []; },
    dataset: {},
  };
  panel.shadowRoot.querySelector = (selector) => (
    selector === '[data-alert-table-page="overview"]' ? table : null
  );
  panel._hydrateDataTables();
  listeners["search-changed"]({ detail: { value: "garage" } });
  assert.equal(panel._tableState.overview.search, "garage");
  listeners["grouping-changed"]({ detail: { value: "device_group" } });
  assert.equal(panel._tableState.overview.groupBy, "device");
  listeners["sorting-changed"]({ detail: { column: "value", direction: "asc" } });
  assert.equal(panel._tableState.overview.sortBy, "value");
  assert.equal(panel._tableState.overview.sortDirection, "asc");
  let editorSwitches = 0;
  panel._switchRuleEditor = () => { editorSwitches += 1; };
  panel._handleSelected({
    detail: { item: { value: "switch-editor" } },
    target: {},
    composedPath: () => [{ dataset: { ruleEditorMenu: "" } }],
  });
  assert.equal(editorSwitches, 1);
});

test("compact selection actions keep native icons, tooltips and accessible counts", async () => {
  const { mobileTablePageStyles } = await import("../frontend-src/styles/responsive-styles.js");
  const panel = tablePanel();
  panel._narrow = true;
  panel._coherence = { results: [] };
  panel._selectedAlertIds = new Set(["rule:temperature:sensor.rack", "unavailable:sensor.acknowledged"]);
  panel._selectionMode = true;
  panel._historySelectionMode = true;
  panel._activityArchive = true;
  const overview = panel._renderOverview();
  for (const [markup, action, title] of [
    [overview, "bulk-acknowledge", "Acquitter"],
    [overview, "bulk-unacknowledge", "Désacquitter"],
    [panel._renderHistory(), "delete-history", "Supprimer"],
  ]) {
    assert.ok(ACTION_ICONS[action]);
    assert.match(markup, new RegExp(
      `data-action="${action}" title="${title}"[^>]*><span data-action-label>[^<]+\\(\\d+\\)`,
    ));
  }
  assert.match(mobileTablePageStyles, /\.selection-bar\s*\{\s*container-type: inline-size/);
  assert.match(mobileTablePageStyles, /\.selection-controls > ha-icon-button\s*\{\s*grid-row: span 2/);
  const css = compactCss(panel._styles());
  assert.match(css, /@container\(max-width:48em\)\{\.selection-actions\{/);
  assert.match(css, /\.selection-actions ha-button::part\(label\)\{[^}]*clip-path:inset\(50%\)/);
  assert.doesNotMatch(css, /\.selection-actions\{[^}]*overflow-x:/);
});

test("native Home Assistant table uses full width and all visible columns in compact mobile rows", () => {
  const panel = tablePanel();
  panel._narrow = true;
  const styles = compactCss(panel._styles());
  const columns = panel._nativeTableColumns("overview");
  const active = panel._nativeTableData("overview", panel._tableRows("overview"))[0];
  const entity = panel._nativeEntityCell(active, true);
  assert.match(styles, /main\{width:100%;max-width:none;margin:0;padding:24px\}/);
  assert.match(styles, /hass-tabs-subpage-data-table\{display:block;width:100%;height:100%;--data-table-row-height:60px\}/);
  assert.match(styles, /--data-table-row-height:72px/);
  assert.equal(columns.status.title, "");
  assert.equal(columns.status.showNarrow, true);
  assert.equal(columns.entity.main, true);
  assert.equal(entity.children[0].textContent, active.entityName);
  assert.deepEqual(entity.children[1].children.map((child) => (
    typeof child === "string" ? child : child.textContent
  )), [
    active.device,
    " · ",
    active.rule,
    " · ",
    active.integrationLabel,
    " · ",
    panel._date(active.activated),
  ]);
  assert.equal(entity.children.length, 2);

  panel._tableState.overview.columns = [
    "status", "entity", "value", "area", "condition", "detected",
  ];
  const customized = panel._nativeEntityCell(active, true, "overview");
  assert.deepEqual(customized.children[1].children.map((child) => (
    typeof child === "string" ? child : child.textContent
  )), [
    active.value,
    " · ",
    active.area,
    " · ",
    active.condition,
    " · ",
    panel._date(active.detected),
  ]);
});

test("alerts delegate navigation to the standard Home Assistant tabs", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._packs = completePacks();
  panel._loading = false;
  panel._hass = { states: {} };
  const shell = {};
  panel.shadowRoot.querySelector = (selector) => selector === "#panel-shell" ? shell : null;

  panel._render();

  const content = panel.shadowRoot.innerHTML.split("</style>")[1];
  assert.match(content, /<hass-tabs-subpage id="panel-shell" main-page><main>/);
  assert.match(content, /data-activity="overview"/);
  assert.doesNotMatch(content, /hass-tabs-subpage-data-table|ha-icon-button-arrow-prev/);
  assert.doesNotMatch(panel.shadowRoot.innerHTML, /back-path=/);
  assert.doesNotMatch(panel.shadowRoot.innerHTML, /ha-tab-group|ha-tab-group-tab|<ha-tab/);
  assert.equal(shell.hass, panel._hass);
  assert.equal(shell.mainPage, true);
  assert.equal(shell.backPath, undefined);
  assert.equal(shell.backCallback, undefined);
  assert.deepEqual(shell.route, { prefix: "", path: "/alert-manager/overview" });
  assert.deepEqual(shell.tabs.map(({ path, name }) => ({ path, name })), [
    { path: "/alert-manager/overview", name: "Alertes" },
    { path: "/alert-manager/history", name: "Historique" },
    { path: "/alert-manager/coherence", name: "Cohérence" },
    { path: "/alert-manager/rules", name: "Règles personnalisées" },
    { path: "/alert-manager/settings", name: "Configuration" },
  ]);
  assert.ok(shell.tabs.every((tab) => typeof tab.iconPath === "string" && tab.iconPath.startsWith("M")));
  assert.doesNotMatch(panel.shadowRoot.innerHTML, /<h1>Alertes<|class="header-count"|Détection centralisée des anomalies/);
  assert.doesNotMatch(compactCss(panel._styles()), /paper-font|font-family:var\(--ha-font-family-body/);
  assert.doesNotMatch(compactCss(panel._styles()), /ha-top-app-bar-fixed|ha-tab-group|\.native-tabs|\.tab-label/);
});

test("admin pages keep the Home Assistant menu without back navigation", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._packs = completePacks();
  panel._loading = false;
  panel._hass = { states: {} };
  const shell = {};
  panel.shadowRoot.querySelector = (selector) => selector === "#panel-shell" ? shell : null;

  panel._render();
  assert.equal(shell.mainPage, true);
  assert.equal(shell.backPath, undefined);
  assert.equal(shell.backCallback, undefined);

  panel._activeTab = "settings";
  panel._render();
  assert.match(panel.shadowRoot.innerHTML, /<hass-tabs-subpage id="panel-shell" main-page>/);
  assert.doesNotMatch(panel.shadowRoot.innerHTML, /back-path=/);
});

test("read-only pages delegate back navigation to Home Assistant", () => {
  const panel = tablePanel();
  panel._hass.user = { is_admin: false };
  panel._loading = false;
  for (const [tab, statistics] of [["overview", false], ["history", false], ["history", true]]) {
    panel._activeTab = tab;
    panel._historyStatisticsOpen = statistics;
    const shell = { addEventListener() {}, querySelectorAll: () => [], querySelector: () => null };
    panel.shadowRoot.querySelector = (selector) => (
      selector === "#panel-shell" || (!statistics && selector === `[data-alert-table-page="${tab}"]`) ? shell : null
    );
    panel._render();
    assert.doesNotMatch(panel.shadowRoot.innerHTML, /<hass-tabs-subpage[^>]*(main-page|back-path=)/);
    assert.equal(shell.mainPage, false);
    assert.equal(shell.backPath, undefined);
    assert.equal(shell.backCallback, undefined);
    assert.deepEqual(shell.tabs.map(({ path }) => path), ["/alert-manager/overview", "/alert-manager/history"]);
  }
});

test("native panel routes select the matching tab", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._loading = false;
  panel._render = () => {};
  panel._refreshTabData = () => {};

  panel.route = { prefix: "/alert-manager", path: "/rules" };
  assert.equal(panel._activeTab, "rules");
  panel.route = { prefix: "", path: "/alert-manager/settings" };
  assert.equal(panel._activeTab, "settings");
  panel.route = { prefix: "", path: "/alert-manager" };
  assert.equal(panel._activeTab, "overview");
});

test("forms use native Home Assistant inputs, switches and buttons", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._config.coherence_ignored_entity_references = ["toto.plop"];
  panel._packs = completePacks();
  panel._configurationDrawer = { kind: "automatic", id: "unavailable" };
  const automatic = panel._renderAutomatic();
  panel._configurationDrawer = null;
  panel._ensureSettingsDraft();
  const settings = settingsView(panel, "general") + settingsView(panel, "coherence");
  const styles = compactCss(panel._styles());

  assert.match(automatic, /<ha-selector[^>]+id="auto-unavailable-delay"[^>]*data-duration-value=/);
  assert.match(automatic, /<ha-switch id="auto-unavailable-enabled"/);
  assert.match(automatic, /data-action="save-automatic"/);
  assert.match(automatic, /^<ha-card id="settings-section-automatic" outlined/);
  assert.match(automatic, /<section class="automatic-pack-row" data-pack-row="unavailable"/);
  assert.match(automatic, /<div id="automatic-form" class="automatic-grid">/);
  assert.match(automatic, /data-action="open-automatic-configuration"/);
  assert.doesNotMatch(automatic, /low_battery_level/);
  assert.doesNotMatch(settings, /id="global-delay"/);
  assert.match(settings, /id="settings-section-automatic"/);
  assert.match(settings, /<h2>Surveillance automatique<\/h2>/);
  assert.match(settings, /<ha-select id="coherence-schedule"/);
  assert.match(settings, /<ha-switch id="coherence-scan-esphome"[^>]+checked/);
  assert.doesNotMatch(settings, /<form|settings-form/);
  assert.match(settings, /class="settings-columns"/);
  assert.match(settings, /slot="title">Réglages généraux/);
  assert.match(settings, /slot="title">Analyse de cohérence/);
  assert.match(settings, /<ha-selector id="excluded-labels" label="Exclusions de la surveillance automatique"/);
  assert.doesNotMatch(settings, /<h2>Historique<\/h2>|<h2>Affichage des alertes<\/h2>/);
  assert.match(settings, /<ha-chip-set class="ignored-reference-chips">[\s\S]*<ha-input-chip[^>]+data-ignored-reference="toto\.plop"/);
  assert.match(settings, /<ha-input id="ignored-reference-input"[^>]+placeholder="Exemple : sensor\.temperature_salon"/);
  assert.match(settings, /data-action="add-ignored-reference"/);
  assert.doesNotMatch(settings, /coherence-ignored-entity-references[^>]*><\/ha-selector>/);
  assert.match(settings, /Références ignorées par l’analyse de cohérence/);
  assert.match(settings, /class="history-settings-row">[\s\S]*id="history-limit"/);
  assert.doesNotMatch(settings, /data-action="clear-history"/);
  assert.doesNotMatch(settings, /<section class="panel history-settings"/);
  assert.doesNotMatch(settings, /data-action="save-history-settings"|<h3>Historique<\/h3>|Les alertes actives résolues sont conservées séparément/);
  assert.match(settings, /<ha-selector id="excluded-labels"/);
  assert.match(settings, /<div class="field settings-wide"><ha-selector id="excluded-labels"/);
  assert.doesNotMatch(settings, /id="excluded-entities"|id="excluded-devices"|data-action="add-entity-delay"/);
  assert.equal(settings.match(/data-action="save-settings"/g).length, 2);
  assert.doesNotMatch(settings, /slot="fab"|save-configuration/);
  assert.doesNotMatch(settings, /class="actions settings-save-actions"/);
  assert.ok(settings.indexOf('class="history-settings"') < settings.indexOf('id="excluded-labels"'));
  assert.doesNotMatch(automatic + settings, /class="input-suffix"|class="switch"/);
  assert.match(styles, /ha-input\{--ha-input-padding-bottom:0\}/);
  assert.match(styles, /\.settings-columns\{[^}]*grid-template-columns:minmax\(0,1\.55fr\) minmax\(0,1fr\)/);
  assert.match(styles, /\.automatic-pack-row\{[^}]*display:flex;align-items:center/);
  assert.match(styles, /\.switch-field-row\{[^}]*grid-template-columns:minmax\(0,1fr\) auto/);
  assert.match(styles, /\.am-activity\{[^}]*max-width:1080px[^}]*margin-inline:auto/);
  assert.match(styles, /\.settings-grid\{[^}]*grid-template-columns:minmax\(0,1fr\)/);
  assert.match(styles, /\.settings-configuration-actions\{display:flex;align-items:center;flex-wrap:wrap;gap:8px 12px\}/);
  assert.match(styles, /\.fields\.configuration-drawer-fields\{grid-template-columns:1fr;width:100%;margin:0\}/);
  assert.match(styles, /\.pack-map-heading\{[^}]*display:grid[^}]*grid-template-columns:minmax\(0,1fr\)[^}]*width:100%/);
  assert.match(styles, /\.ignored-reference-chips\{[^}]*flex-wrap:wrap/);
  assert.match(styles, /\.ignored-reference-add\{display:flex;align-items:flex-start;gap:8px\}/);
  assert.match(styles, /\.ignored-reference-add ha-input\{flex:0 1 420px\}/);
  assert.match(styles, /\.delay-add-action\{justify-content:flex-start;margin-top:16px\}/);
  assert.match(styles, /\.history-settings-row\{[^}]*max-width:420px[^}]*align-items:center/);
  assert.match(styles, /\.history-page-actions\{display:grid;flex:none/);
  assert.match(styles, /\.am-activity\{[^}]*--symbol:var\(--coral\)/);
  assert.match(styles, /\.settings-page \.settings-banner ha-button::part\(base\)[^{]*\{[^}]*color:var\(--coral\)/);
  assert.doesNotMatch(styles, /settings-fab-positioner/);
  assert.match(styles, /\.field-label\{[^}]*font-weight:var\(--ha-font-weight-normal/);
  assert.doesNotMatch(styles, /input:not\(\[type="checkbox"\]\)|\.input-suffix\{/);
});

test("rule edit, toggle and delete actions call their dedicated APIs", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  const existing = {
    ...ruleValues({ id: "rule-id", duration: 900 }),
    version: 1,
  };
  panel._config = { ...completeConfig(), rules: [existing] };
  panel._editingRule = { ...existing };
  panel._render = () => {};
  const calls = [];
  panel._hass = {
    callWS: async (message) => {
      calls.push(message);
      if (message.type === "alert_manager/rules/delete") return { deleted: true };
      return { ...existing, ...message.rule };
    },
  };

  await panel._saveRule(form(ruleValues({ id: "rule-id", name: "Modifiée" })));
  await panel._handleClick(actionEvent("toggle-rule", "rule-id"));
  panel._editingRule = { ...existing };
  await panel._handleClick(actionEvent("delete-rule", "rule-id"));

  assert.equal(calls[0].type, "alert_manager/rules/update");
  assert.equal(calls[0].rule_id, "rule-id");
  assert.equal(calls[0].rule.name, "Modifiée");
  assert.deepEqual(calls[1], {
    type: "alert_manager/rules/update",
    rule_id: "rule-id",
    rule: { enabled: false },
  });
  assert.deepEqual(calls[2], {
    type: "alert_manager/rules/delete",
    rule_id: "rule-id",
  });
  assert.deepEqual(panel._config.rules, []);
  assert.equal(panel._editingRule, null);
});

test("table toggle updates an open editor for the same rule", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  const existing = {
    ...ruleValues({ id: "rule-id", enabled: true, duration: 900 }),
    version: 2,
  };
  panel._config = { ...completeConfig(), rules: [existing] };
  panel._editingRule = { ...existing };
  panel._render = () => {};
  panel._hass = {
    callWS: async (message) => ({ ...existing, ...message.rule }),
  };

  await panel._handleClick(actionEvent("toggle-rule", "rule-id"));

  assert.equal(panel._config.rules[0].enabled, false);
  assert.equal(panel._editingRule.enabled, false);
});

test("saving the editor preserves the activation controlled by the table", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._editingRule = {
    ...ruleValues({ id: "disabled-rule", enabled: false }),
  };
  let savedRule;
  panel._hass = {
    callWS: async (message) => {
      savedRule = message.rule;
      return { ...message.rule, id: "disabled-rule", version: 2 };
    },
  };
  panel._render = () => {};

  await panel._saveRule(form(ruleValues({ enabled: true })));

  assert.equal(savedRule.enabled, false);
});

test("rule rows and editor use native Home Assistant components", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = {
    ...completeConfig(),
    rules: [
      { ...ruleValues({ id: "enabled", enabled: true }), entity_ids: ["sensor.one"] },
      { ...ruleValues({ id: "disabled", enabled: false }), entity_ids: ["sensor.two"] },
    ],
  };

  const rules = panel._renderRules();
  panel._hass = { states: {} };
  panel._editingRule = { ...panel._config.rules[0] };
  const editor = panel._renderRuleEditor();
  panel._ensureSettingsDraft();
  panel._entityDelayDraft = [{ entity_id: "sensor.one", delay: 30 }];
  panel._configurationDrawer = { kind: "settings", id: "entity_delays" };
  const settings = panel._renderSettings();

  assert.match(rules, /<ha-input-search id="rule-search"/);
  assert.doesNotMatch(rules, /<table|<thead|<tbody|<tr|<td|<th|hass-tabs-subpage-data-table/);
  assert.match(rules, /<ha-switch data-action="toggle-rule" data-id="enabled"[^>]* checked/);
  assert.doesNotMatch(rules, /<ha-switch data-action="toggle-rule" data-id="disabled"[^>]* checked/);
  assert.match(rules, /data-rule-item="disabled"/);
  assert.match(rules, /sensor.one/);
  assert.doesNotMatch(rules, /data-action="delete-rule"/);
  assert.match(rules, /<ha-button [^>]*data-action="new-rule"/);
  assert.match(editor, /id="rule-family" label="Famille"/);
  assert.match(editor, /<ha-card outlined class="side-drawer rule-editor-drawer"[\s\S]*<ha-dialog-header show-border>[\s\S]*<ha-icon-button id="rule-editor-close"/);
  assert.match(editor, /<ha-dropdown slot="actionItems" data-rule-editor-menu/);
  assert.match(editor, /<ha-icon-button slot="trigger"/);
  assert.match(editor, /<ha-dropdown-item value="switch-editor">[\s\S]*Modifier en YAML/);
  assert.doesNotMatch(editor, /slot="subtitle"/);
  assert.match(editor, /class="rule-editor-resize" role="separator"/);
  assert.match(editor, /class="field full"[\s\S]*data-field="name"/);
  assert.match(editor, /class="field full rule-message-field"[\s\S]*<ha-selector id="rule-message-template" label="[^"\n]+" helper="[^"\n]+"><\/ha-selector>/);
  assert.match(editor, /Condition Jinja supplémentaire/);
  assert.match(editor, /Jinja Home Assistant ; variables : entity_id, state, value/);
  assert.match(editor, /le message reste figé à l’activation/);
  assert.match(editor, /id="rule-update-message-when-active"/);
  assert.doesNotMatch(editor, /component\.alert_manager\.config_panel\.rules\.condition_template/);
  assert.match(editor, /class="field rule-attribute-field">\s*<ha-selector id="rule-attribute" label="Valeur surveillée"/);
  assert.match(editor, /<ha-switch slot="actionItems" id="rule-enabled" aria-label="Règle activée"/);
  assert.doesNotMatch(editor.split('<form id="rule-form"')[1], /id="rule-enabled"|Activer la règle/);
  assert.match(editor, /<section class="rule-editor-section">[\s\S]*<h3>Condition<\/h3>/);
  assert.match(editor, /data-action="add-rule-value"/);
  assert.match(editor, /<ha-dropdown-item value="delete-rule" variant="danger">[\s\S]*Supprimer<\/ha-dropdown-item>/);
  assert.match(editor, /<ha-button appearance="accent" variant="brand" data-action="save-rule"[^>]*><ha-icon slot="start" icon="mdi:content-save"><\/ha-icon>Enregistrer<\/ha-button>/);
  assert.doesNotMatch(editor, /<ha-button[^>]*data-action="cancel-rule"[^>]*>Annuler<\/ha-button>/);
  assert.doesNotMatch(editor, /<aside|<input/);
  assert.match(settings, /class="configuration-remove" data-action="remove-entity-delay"/);
  const styles = compactCss(panel._styles());
  assert.match(styles, /\.delay-row\{[^}]*align-items:start/);
  assert.match(styles, /\.delay-row>ha-button\{margin-top:8px\}/);
  assert.match(styles, /\.pack-settings-values\{[^}]*align-items:start/);
  assert.match(styles, /\.pack-setting-field\{[^}]*display:flex;flex-direction:column/);
  assert.doesNotMatch(
    styles,
    /#rules-table\{[^}]*--data-table-row-height/,
  );
  assert.match(styles, /ha-card\.side-drawer\{position:fixed/);
  assert.doesNotMatch(styles, /main\.rules-page/);
  assert.match(styles, /main\{width:100%;max-width:none/);
  assert.doesNotMatch(styles, /--alert-manager-rule-table-width|\.rules-layout\.has-editor/);
  assert.match(styles, /ha-card\.side-drawer\{[^}]*inset-inline-end:24px/);
  assert.match(styles, /\.side-drawer-form\{[^}]*overflow:auto/);
  assert.match(styles, /\.rule-editor-resize\{[^}]*cursor:ew-resize/);
  let fullRenders = 0;
  let editorRefreshes = 0;
  panel._render = () => { fullRenders += 1; };
  panel._refreshRuleEditor = () => { editorRefreshes += 1; };
  panel._hass.user = { is_admin: true };
  await panel._handleClick(actionEvent("edit-rule", "enabled"));
  assert.equal(editorRefreshes, 1);
  assert.equal(fullRenders, 0);
});

test("attribute input follows the selected rule source without rerendering", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._editingRule = { ...ruleValues(), source: "value" };
  panel._hass = { states: {} };
  const source = {
    addEventListener(type, listener) { if (type === "selected") this.listener = listener; },
  };
  const operator = { addEventListener() {} };
  const entity = { addEventListener() {} };
  let refreshes = 0;
  panel._refreshRuleEditor = () => { refreshes++; };
  panel.shadowRoot.querySelector = (query) => ({
    "#rule-source": source,
    "#rule-operator": operator,
    "#rule-entity-ids": entity,
  })[query] ?? null;

  panel._hydrateSelectors();
  source.listener({ detail: { value: "value" } });
  assert.equal(panel._editingRule.source, "value");
  assert.match(panel._renderRuleEditor(), /class="field rule-attribute-field">/);
  assert.equal(refreshes, 0);
  source.listener({ detail: { value: "unchanged" } });
  assert.doesNotMatch(panel._renderRuleEditor(), /id="rule-attribute"/);
  assert.equal(panel._editingRule.attribute, "");
});

test("rule editor width is adjustable and clamped", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  window.innerWidth = 1200;

  panel._setRuleEditorWidth(100);
  assert.equal(panel._ruleEditorWidth, 360);
  panel._setRuleEditorWidth(2000);
  assert.equal(panel._ruleEditorWidth, 800);
});

test("overview status summaries filter the cards directly", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._alerts = {
    active_count: 2,
    acknowledge_count: 4,
    pending_count: 3,
    tracked_count: 47,
    alerts: [],
    pending: [],
    acknowledge: [],
  };

  const html = panel._renderOverview();
  assert.match(html, /<strong>2 alertes actives<\/strong>/);
  assert.match(html, /47 surveillances/);
  assert.match(html, /<strong>3<\/strong><small>À venir/);
  assert.match(html, /<strong>4<\/strong><small>Acquittées/);
  assert.ok(html.indexOf("À venir") < html.indexOf("Acquittées"));
  assert.match(html, /data-action="filter-summary-status" data-status="active"[^>]*aria-pressed="true"/);
  assert.match(html, /data-action="filter-summary-status" data-status="pending"/);
  panel._render = () => {};
  await panel._handleClick(actionEvent("filter-summary-status", undefined, { status: "pending" }));
  assert.deepEqual(panel._tableState.overview.filters.status, ["pending"]);
  panel._alerts.pending = [currentAlert({ id: "pending:test", entity_id: "sensor.pending" })];
  assert.deepEqual(panel._filteredTableRows("overview", panel._tableRows("overview")).map((row) => row.status), ["pending"]);
  const styles = compactCss(panel._styles());
  assert.ok(styles.includes(".pending{color:color-mix(in srgb,var(--warning-color) 67%,var(--primary-text-color))}"));
  assert.match(styles, /\.acknowledged\{color:var\(--ha-color-on-primary-normal/);
  assert.match(styles, /\.summary\{display:grid;grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(styles, /@media\(max-width:1000px\)\{\.summary\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});

test("rule editor navigation actions open, edit and cancel predictably", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  const existing = {
    ...ruleValues({ id: "rule-id", duration: 900 }),
    version: 1,
  };
  panel._config = { ...completeConfig(), rules: [existing] };
  panel._render = () => {};

  await panel._handleClick({
    target: {
      closest: () => ({ dataset: { action: "tab", tab: "rules" } }),
    },
  });
  assert.equal(panel._activeTab, "rules");
  await panel._handleClick(actionEvent("new-rule"));
  assert.deepEqual(panel._editingRule, {});

  await panel._handleClick(actionEvent("edit-rule", "rule-id"));
  assert.deepEqual(panel._editingRule, existing);
  assert.notEqual(panel._editingRule, existing);

  await panel._handleClick(actionEvent("cancel-rule"));
  assert.equal(panel._editingRule, null);
});

test("tab and route navigation preserve a dirty rule draft", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._activeTab = "rules";
  panel._editingRule = { id: "rule-id", name: "Unsaved" };
  panel._ruleDirty = true;
  panel._render = () => {};

  await panel._handleClick({
    target: { closest: () => ({ dataset: { action: "tab", tab: "settings" } }) },
  });
  assert.deepEqual(panel._editingRule, { id: "rule-id", name: "Unsaved" });

  panel.route = { path: "/alert-manager/overview" };
  assert.deepEqual(panel._editingRule, { id: "rule-id", name: "Unsaved" });
});

test("automatic monitoring action serializes all category controls", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._config.automatic.connectivity.enabled = false;
  panel._packs = completePacks();
  panel._render = () => {};
  const controls = {
    "#auto-unavailable-delay": { value: "60" },
    "#auto-connectivity-delay": { value: "120" },
    "#auto-unifi-delay": { value: "180" },
    "#auto-battery-delay": { value: "240" },
    "#auto-battery-threshold": { value: "12" },
    "#auto-execution_errors-delay": { value: "0" },
  };
  panel.shadowRoot.querySelector = (selector) => controls[selector];
  let call;
  panel._hass = { callWS: async (message) => { call = message; return panel._config; } };

  await panel._saveAutomatic();

  const expected = automaticConfig(); delete expected.flapping;
  for (const [id, delay] of [["unavailable", 60], ["connectivity", 120], ["unifi", 180], ["battery", 240]]) expected[id].delay = delay;
  expected.connectivity.enabled = false; expected.battery.threshold = 12;
  assert.deepEqual(call.config.automatic, expected);
});

test("execution failure thresholds select automations and scripts", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._packs = completePacks();
  panel._render = () => {};
  panel._automaticMapDraft = {
    execution_errors: { entity_overrides: [] },
  };

  await panel._handleClick(actionEvent("add-pack-map-row", null, {
    packId: "execution_errors",
    fieldId: "entity_overrides",
  }));
  assert.deepEqual(panel._automaticMapDraft.execution_errors.entity_overrides, [
    { target_id: "" },
  ]);

  let selector;
  panel._configureSelector = (...args) => { if (args[0].includes("-target-")) selector = args; };
  for (const pack of panel._packs) panel._automaticMapDraft[pack.id] ??= { label_ids: [] };
  panel._configurationDrawer = { kind: "automatic", id: "execution_errors" };
  panel._hydrateAutomaticControls();
  assert.equal(
    selector[0],
    "auto-execution_errors-entity_overrides-target-0",
  );
  assert.deepEqual(selector[1], {
    entity: { filter: { domain: ["automation", "script"] } },
  });
});

test("battery thresholds use the native battery sensor device filter", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._packs = completePacks().filter((pack) => pack.id === "battery");
  panel._automaticMapDraft = { battery: { device_overrides: [{ target_id: "", value: 15 }] } };
  panel.shadowRoot.querySelector = () => null;
  panel.shadowRoot.querySelectorAll = () => [];
  let selector;
  panel._configureSelector = (...args) => { if (args[0].includes("-target-")) selector = args; };

  panel._configurationDrawer = { kind: "automatic", id: "battery" };
  panel._hydrateAutomaticControls();

  assert.equal(selector[0], "auto-battery-device_overrides-target-0");
  assert.deepEqual(selector[1], {
    device: { entity: { domain: "sensor", device_class: "battery" } },
  });
  selector[3]("battery-device");
  assert.equal(panel._automaticMapDraft.battery.device_overrides[0].target_id, "battery-device");
});

test("flapping entity overrides hydrate an entity selector", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = { automatic: { flapping: {
    enabled: true,
    entity_overrides: {},
  } } };
  panel._packs = [{
    id: "flapping",
    available: true,
    config_fields: [{
      id: "entity_overrides",
      type: "entity_settings_map",
      fields: [{ id: "occurrences", type: "number", default: 5 }],
    }],
  }];
  panel._automaticMapDraft = { flapping: { entity_overrides: [{
    target_id: "", occurrences: 5,
  }] } };
  panel.shadowRoot.querySelector = () => null;
  panel.shadowRoot.querySelectorAll = () => [];
  let selector;
  panel._configureSelector = (...args) => { if (args[0].includes("-target-")) selector = args; };

  panel._configurationDrawer = { kind: "automatic", id: "flapping" };
  panel._hydrateAutomaticControls();

  assert.equal(selector[0], "auto-flapping-entity_overrides-target-0");
  assert.deepEqual(selector[1], { entity: {} });
  selector[3]("sensor.test");
  assert.equal(
    panel._automaticMapDraft.flapping.entity_overrides[0].target_id,
    "sensor.test",
  );
});

test("flapping saves global and per-entity values without a pack delay", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  const fields = [
    { id: "occurrences", type: "number", default: 5 },
    { id: "window", type: "number", default: 3600 },
    { id: "recovery", type: "number", default: 1800 },
  ];
  const sourceFields = fields.map((field) => ({ ...field, default: undefined }));
  panel._config = {
    automatic: {
      flapping: {
        enabled: true,
        occurrences: 5,
        window: 3600,
        recovery: 1800,
        source_packs: {
          unavailable: { occurrences: null, window: null, recovery: null },
          connectivity: { occurrences: null, window: null, recovery: null },
        },
        entity_overrides: {},
      },
    },
  };
  panel._packs = [{
    id: "flapping",
    available: true,
    uses_delay: false,
    config_fields: [
      ...fields,
      {
        id: "source_packs",
        type: "pack_settings_map",
        fields: sourceFields,
      },
      {
        id: "entity_overrides",
        type: "entity_settings_map",
        fields: [
          { id: "enabled", type: "boolean", default: true },
          ...fields,
        ],
      },
    ],
  }];
  panel._automaticMapDraft = {
    flapping: {
      enabled: true,
      label_ids: [],
      occurrences: 4,
      window: 900,
      recovery: 300,
      source_packs: {
        unavailable: { occurrences: null, window: 120, recovery: null },
        battery: { occurrences: 3, window: 600, recovery: 90 },
      },
      entity_overrides: [{
        target_id: "sensor.test", enabled: true,
        occurrences: 2, window: 60, recovery: 30,
      }],
    },
  };
  panel._render = () => {};
  const controls = {
    "#auto-flapping-enabled": { checked: true },
    "#auto-flapping-entity_overrides-0-enabled": { checked: false },
    "#auto-flapping-occurrences": { value: "4" },
    "#auto-flapping-window": { value: "900" },
    "#auto-flapping-recovery": { value: "300" },
  };
  panel.shadowRoot.querySelector = (selector) => controls[selector];
  panel.shadowRoot.querySelectorAll = () => [];
  panel._configurationDrawer = { kind: "automatic", id: "flapping" };
  panel._configureSelector = () => {};
  panel._hydrateAutomaticControls();
  controls["#auto-flapping-entity_overrides-0-enabled"].onchange();
  let call;
  panel._hass = { callWS: async (message) => { call = message; return panel._config; } };

  await panel._saveAutomatic();

  assert.deepEqual(call.config.automatic.flapping, {
    enabled: true,
    label_ids: [],
    occurrences: 4,
    window: 900,
    recovery: 300,
    source_packs: {
      unavailable: { occurrences: null, window: 120, recovery: null },
      battery: { occurrences: 3, window: 600, recovery: 90 },
    },
    entity_overrides: {
      "sensor.test": { enabled: false, occurrences: 2, window: 60, recovery: 30 },
    },
  });
  assert.equal(Object.hasOwn(call.config.automatic.flapping, "delay"), false);
});

test("custom rule flapping options appear only with the pack and serialize overrides", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  delete panel._config.automatic.flapping;
  panel._editingRule = { ...newRuleDefaults(), entity_ids: ["sensor.test"] };
  const editorWithoutFlapping = panel._renderRuleEditor();
  assert.doesNotMatch(editorWithoutFlapping, /rule-flapping-enabled/);
  assert.match(editorWithoutFlapping, /id="rule-condition-template"/);
  assert.match(editorWithoutFlapping, /id="rule-message-template"/);

  panel._config.automatic.flapping = { enabled: true };
  panel._editingRule = {
    ...panel._editingRule,
    flapping_enabled: true,
    flapping_occurrences: null,
    flapping_window: null,
    flapping_recovery: null,
  };
  const editor = panel._renderRuleEditor();
  assert.match(editor, /rule-flapping-enabled[^>]*checked/);
  assert.match(editor, /data-field="flapping_occurrences"/);
  assert.match(editor, /data-field="flapping_window"/);
  assert.match(editor, /data-field="flapping_recovery"/);

  const ruleForm = form(ruleValues({
    flapping_occurrences: "4",
    flapping_window: "7200",
    flapping_recovery: "1800",
  }));
  const calls = [];
  panel._hass = {
    callWS: async (message) => {
      calls.push(message);
      return { ...message.rule, id: "flapping-rule", version: 2 };
    },
  };
  panel._render = () => {};
  await panel._saveRule(ruleForm);
  assert.deepEqual(
    {
      enabled: calls[0].rule.flapping_enabled,
      occurrences: calls[0].rule.flapping_occurrences,
      window: calls[0].rule.flapping_window,
      recovery: calls[0].rule.flapping_recovery,
    },
    { enabled: true, occurrences: 4, window: 7200, recovery: 1800 },
  );
});

test("custom rule flapping toggle keeps the drawer position", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = { ...completeConfig(), automatic: {
    ...completeConfig().automatic,
    flapping: { enabled: true },
  } };
  panel._editingRule = {
    ...newRuleDefaults(),
    entity_ids: ["sensor.test"],
  };
  panel._hass = { states: {} };
  const toggle = {};
  const settings = { hidden: true };
  panel.shadowRoot.querySelector = (selector) => ({
    "#rule-flapping-enabled": toggle,
    ".rule-flapping-settings": settings,
  })[selector] ?? null;
  panel._configureSelect = () => {};
  panel._configureSelector = () => {};
  panel._captureRuleDraft = () => {};
  let refreshes = 0;
  panel._refreshRuleEditor = () => { refreshes += 1; };

  panel._hydrateRuleEditorControls();
  toggle.onchange({ target: { checked: true } });
  assert.equal(settings.hidden, false);
  assert.equal(panel._editingRule.flapping_enabled, true);
  toggle.onchange({ target: { checked: false } });
  assert.equal(settings.hidden, true);
  assert.equal(panel._editingRule.flapping_enabled, false);
  assert.equal(refreshes, 0);
});

test("automatic packs are rendered only from available backend metadata", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._packs = completePacks().map((pack) => (
    pack.id === "unifi" ? { ...pack, available: false } : pack
  ));

  const html = panel._renderAutomatic();

  assert.match(html, /auto-unavailable-enabled/);
  assert.match(html, /auto-connectivity-enabled/);
  assert.match(html, /auto-battery-enabled/);
  assert.match(html, /auto-unifi-enabled/);
  assert.doesNotMatch(html, /CATEGORIES|État unavailable sur toutes les entités/);
});

test("disabled packs remain configurable and switches preserve their exceptions", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel(); panel._config = completeConfig(); panel._packs = completePacks();
  panel._config.automatic.battery.enabled = false;
  panel._configurationDrawer = { kind: "automatic", id: "battery" };
  assert.match(panel._renderAutomatic(), /auto-battery-threshold/);
  panel._activeTab = "settings";
  const control = { checked: false, dataset: { monitorSwitch: "battery" } };
  panel.shadowRoot.querySelectorAll = (selector) => selector === "[data-monitor-switch]" ? [control] : [];
  panel._api.call = async (message) => {
    const next = structuredClone(panel._config);
    Object.assign(next.automatic.battery, message.config.automatic.battery);
    return next;
  };
  panel.dispatchEvent = () => {};
  panel._hydrateSettingsControls();
  control.checked = true;
  await control.onchange();
  assert.equal(panel._automaticMapDraft.battery.enabled, true);
  control.checked = false;
  await control.onchange();
  assert.equal(panel._automaticMapDraft.battery.enabled, false);
  assert.equal(panel._automaticMapDraft.battery.threshold, 15);
});

test("each configuration icon exposes its pack exception count and global settings expose labels", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel(); panel._config = completeConfig(); panel._packs = completePacks();
  const automatic = panel._renderAutomatic();
  assert.equal((automatic.match(/data-action="open-automatic-configuration"/g) ?? []).length, 5);
  assert.match(automatic, /data-pack-id="battery"[^>]*title="Configuration \(0\)"/);
  assert.match(automatic, /data-pack-id="execution_errors"[^>]*title="Configuration \(1\)"/);
  const settings = settingsView(panel, "general");
  assert.match(settings, /id="excluded-labels"/);
  assert.doesNotMatch(settings, /id="global-delay"|settings-entity_delays-configuration|settings-excluded_entities-configuration|settings-excluded_devices-configuration/);
});

test("execution defaults and entity exceptions share one side drawer", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel(); panel._config = completeConfig(); panel._packs = completePacks();
  panel._configurationDrawer = { kind: "automatic", id: "execution_errors" };
  const html = panel._renderAutomatic();
  assert.equal((html.match(/class="side-drawer configuration-drawer"/g) ?? []).length, 1);
  assert.match(html, /auto-execution_errors-failure_threshold/);
  assert.match(html, /auto-execution_errors-entity_overrides-target-0/);
  assert.doesNotMatch(html, /data-field-id="device_overrides"/);
  assert.match(html, /data-configuration-yaml-menu/);
});

test("an explicit zero pack delay is saved without a global fallback", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel(); panel._config = completeConfig(); panel._packs = completePacks().filter((pack) => pack.id === "unavailable"); panel._render = () => {};
  panel.shadowRoot.querySelector = (id) => id === "#auto-unavailable-delay" ? { value: "0" } : null;
  let call; panel._hass = { callWS: async (message) => { call = message; return panel._config; } };
  await panel._saveAutomatic();
  assert.equal(call.config.automatic.unavailable.delay, 0);
  assert.equal(call.config.global_delay, undefined);
});

test("submit keeps the form identity across an asynchronous rerender", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  let target = { id: "automatic-form" };
  let automaticSaves = 0;
  let settingsSaves = 0;
  panel._saveAutomatic = async () => {
    automaticSaves += 1;
    target = null;
  };
  panel._saveSettings = async () => {
    settingsSaves += 1;
  };

  await panel._handleSubmit({
    preventDefault() {},
    get target() { return target; },
  });

  assert.equal(automaticSaves, 1);
  assert.equal(settingsSaves, 0);
});

test("keyboard form submission respects native Home Assistant validation", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  let saves = 0;
  panel._saveAutomatic = async () => { saves += 1; };
  const invalidForm = {
    id: "automatic-form",
    reportValidity: () => false,
    querySelectorAll: () => [],
  };

  await panel._handleSubmit({ preventDefault() {}, target: invalidForm });

  assert.equal(saves, 0);
});

test("each settings drawer sends only its changes and excludes legacy entity delays", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._render = () => {};
  openSettingsDrawer(panel, "general");
  Object.assign(panel._settingsDraft, {
    history_limit: "250", pending_display_delay: "15",
    excluded_labels: ["sans_alerte"],
    excluded_entities: ["sensor.skip", "light.skip"],
    excluded_devices: ["a".repeat(32), "b".repeat(32)],
  });
  panel._entityDelayDraft = [
    { entity_id: "sensor.one", delay: 30 },
    { entity_id: "light.two", delay: 60 },
  ];
  const controls = {
    "#ignored-reference-input": { value: " Another.Ref " },
  };
  panel.shadowRoot.querySelector = (selector) => controls[selector];
  panel.shadowRoot.querySelectorAll = () => [];
  const calls = [];
  panel._refreshHistory = async () => panel._history;
  panel._hass = { callWS: async (message) => {
    calls.push(message);
    if (message.type === "alert_manager/history/config/update") {
      return { retention_limit: 250, enabled: true };
    }
    return { ...panel._config, ...message.config };
  } };
  assert.equal(await panel._saveSettings(), true);
  openSettingsDrawer(panel, "notifications");
  panel._settingsDraft.notification_batch_delay = "42";
  assert.equal(await panel._saveSettings(), true);
  openSettingsDrawer(panel, "coherence");
  Object.assign(panel._settingsDraft, {
    coherence_alert_enabled: true, coherence_report_disabled_entities: true,
    coherence_scan_esphome: false, coherence_schedule: "weekly",
    coherence_ignored_entity_references: ["toto.plop"],
  });
  assert.equal(await panel._saveSettings(), true);
  assert.equal(await panel._saveSettings(), true, "unchanged save is a no-op");
  assert.deepEqual(calls, [
    { type: "alert_manager/config/update", config: { pending_display_delay: 15, excluded_labels: ["sans_alerte"] } },
    { type: "alert_manager/history/config/update", retention_limit: 250 },
    { type: "alert_manager/config/update", config: { notification_batch_delay: 42 } },
    { type: "alert_manager/config/update", config: {
      coherence_schedule: "weekly",
      coherence_alert_enabled: true,
      coherence_report_disabled_entities: true,
      coherence_scan_esphome: false,
      coherence_ignored_entity_references: ["toto.plop", "another.ref"],
    } },
  ]);
  assert.deepEqual(panel._historyConfig, { retention_limit: 250, enabled: true });
});

for (const mode of ["visual", "yaml"]) {
  test(`saving a ${mode} profile offers an explicit test of the saved identity`, async () => {
    const panel = tablePanel();
    panel._activeTab = "settings";
    panel._ensureSettingsDraft();
    panel._render = () => {};
    panel._configurationDrawer = { kind: "notification" };
    const draft = {
      id: "phone", name: "Phone", enabled: true, targets: ["notify.phone"],
      label_ids: [], exceptions: [],
      default_policy: { notify_on_start: true, notify_on_resolved: true, reminder_interval: null },
    };
    panel._notificationProfileDraft = draft;
    panel._notificationEditorMode = mode;
    const calls = [];
    panel._hass.callWS = async (message) => {
      calls.push(message);
      if (message.type === "alert_manager/notifications/yaml/validate") return draft;
      if (message.type === "alert_manager/notifications/test") return { success: true };
      return { ...panel._config, notification_profiles: [{ ...draft, name: "Phone <saved>" }] };
    };
    await panel._handleClick(actionEvent("save-notification-profile"));
    assert.deepEqual(calls.map((message) => message.type), [
      ...(mode === "yaml" ? ["alert_manager/notifications/yaml/validate"] : []),
      "alert_manager/config/update",
    ]);
    assert.equal(panel._configurationDrawer.kind, "notification");
    assert.equal(panel._notificationProfileDraft.name, "Phone <saved>");
    assert.equal(panel.dispatchedEvent.type, "hass-notification");
    const { message, action } = panel.dispatchedEvent.detail;
    assert.match(message, /Phone <saved>/);
    assert.equal(action.text, panel._t("notifications.send_test"));
    const saved = panel._settingsDraft.notification_profiles;
    panel._settingsDraft.notification_profiles = [{ ...saved[0], targets: ["notify.someone_else"] }];
    await action.action();
    panel._settingsDraft.notification_profiles = saved;
    panel._hass.user.is_admin = false;
    await action.action();
    panel._hass.user.is_admin = true;
    assert.equal(calls.at(-1).type, "alert_manager/config/update");
    await Promise.all([action.action(), action.action()]);
    assert.deepEqual(calls.filter((message) => message.type.endsWith("/test")), [
      { type: "alert_manager/notifications/test", profile_id: "phone", expected_targets: ["notify.phone"] },
    ]);
    assert.equal(panel._notice.text, panel._t("notifications.test_success"));
    assert.equal(panel.dispatchedEvent.detail.message, panel._notice.text);
    assert.equal(panel.dispatchedEvent.detail.action, undefined);
  });
}

test("deleting a notification profile saves only profiles", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  const profile = {
    id: "phone",
    name: "Phone",
    enabled: true,
    targets: ["notify.phone"],
    label_ids: [],
    default_policy: {
      notify_on_start: true,
      notify_on_resolved: true,
      reminder_interval: null,
    },
    exceptions: [],
  };
  const otherProfile = { ...profile, id: "tablet", name: "Tablet" };
  panel._config = {
    ...completeConfig(),
    notification_profiles: [otherProfile, profile],
  };
  panel._historyConfig = { retention_limit: 100, enabled: true };
  panel._ensureSettingsDraft();
  panel._settingsDraft.global_delay = "321";
  panel._render = () => {};
  const requests = [];
  panel._hass = {
    callWS: async (message) => {
      requests.push(message);
      return { ...panel._config, ...message.config };
    },
  };

  await panel._handleClick(
    actionEvent("delete-notification-profile", null, { profileId: "phone" }),
  );

  assert.deepEqual(requests, [{
    type: "alert_manager/config/update",
    config: { notification_profiles: [otherProfile] },
  }]);
  assert.equal(panel._settingsDraft.global_delay, "321");
  assert.deepEqual(panel._settingsDraft.notification_profiles, [otherProfile]);
  assert.equal(panel.dispatchedEvent?.detail.action, undefined);
});

test("native Home Assistant selectors are configured for multiple values", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._activeTab = "settings";
  panel._hass = { states: {} };
  const selectors = Object.fromEntries(
    [
      "#excluded-labels",
      "#excluded-entities",
      "#excluded-devices",
    ].map((id) => [
      id,
      { addEventListener() {} },
    ]),
  );
  selectors["#coherence-schedule"] = { addEventListener() {} };
  panel.shadowRoot.querySelector = (selector) => selectors[selector] ?? null;

  panel._hydrateSelectors();

  assert.deepEqual(selectors["#excluded-labels"].selector, { label: { multiple: true } });
  assert.equal(selectors["#coherence-schedule"].value, "none");
  assert.deepEqual(
    selectors["#coherence-schedule"].options.map((option) => option.value),
    ["none", "daily", "weekly", "monthly"],
  );
  assert.deepEqual(selectors["#excluded-entities"].selector, {
    entity: {
      multiple: true,
      exclude_entities: [
        "button.alert_manager_check_coherence",
        "sensor.alert_manager_coherence_issue",
        "sensor.alert_manager_main_active",
        "sensor.alert_manager_main_pending",
        "sensor.alert_manager_main_acknowledge",
        "switch.alert_manager_main_monitoring",
      ],
    },
  });
  assert.deepEqual(selectors["#excluded-devices"].selector, { device: { multiple: true } });
});

test("ESPHome scan switch keeps its draft value before saving", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();

  panel._handleChange({ target: { id: "coherence-scan-esphome", checked: false } });

  assert.equal(panel._settingsDraft.coherence_scan_esphome, false);
  const settings = settingsView(panel, "coherence");
  assert.match(settings, /id="coherence-scan-esphome"/);
  assert.doesNotMatch(settings, /id="coherence-scan-esphome"[^>]+checked/);
});

test("settings scalar drafts survive a structural rerender", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._historyConfig = { retention_limit: 100, enabled: true };

  panel._handleInput({ target: { id: "global-delay", value: "321" } });
  panel._handleInput({ target: { id: "pending-display-delay", value: "12" } });
  panel._handleInput({ target: { id: "history-limit", value: "42" } });
  panel._settingsDraft.coherence_schedule = "weekly";

  const settings = settingsView(panel, "general");
  assert.doesNotMatch(settings, /id="global-delay"/);
  assert.match(settings, /id="pending-display-delay"[^>]+value="12"/);
  assert.match(settings, /id="history-limit"[^>]+value="42"/);
  const select = { addEventListener() {} };
  panel.shadowRoot.querySelector = (selector) => (
    selector === "#coherence-schedule" ? select : null
  );
  panel._hydrateSettingsControls();
  assert.equal(select.value, "weekly");
});

test("ignored coherence references use compact chips with safe add and remove behavior", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._ensureSettingsDraft();
  let renders = 0;
  const input = {
    value: " Toto.Plop ",
  };
  panel.shadowRoot.querySelector = (selector) =>
    selector === "#ignored-reference-input" ? input : null;
  panel._render = () => { renders += 1; };

  await panel._handleClick(actionEvent("add-ignored-reference"));
  assert.deepEqual(panel._settingsDraft.coherence_ignored_entity_references, ["toto.plop"]);
  assert.equal(input.value, "");
  assert.equal(renders, 0);
  assert.deepEqual(panel._config.coherence_ignored_entity_references, []);

  input.value = "toto.plop";
  await panel._handleClick(actionEvent("add-ignored-reference"));
  assert.deepEqual(panel._settingsDraft.coherence_ignored_entity_references, ["toto.plop"]);

  input.value = "not a reference";
  assert.equal(panel._commitIgnoredReferenceInput(), false);
  assert.equal(panel._notice.kind, "error");
  assert.equal(panel._ignoredReferenceDraft, "not a reference");

  panel._removeIgnoredReference("toto.plop");
  assert.deepEqual(panel._settingsDraft.coherence_ignored_entity_references, []);
});

test("native ignored-reference chip removal updates the settings draft", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = {
    ...completeConfig(),
    coherence_ignored_entity_references: ["toto.plop"],
  };
  panel._activeTab = "settings";
  panel._hass = { states: {} };
  panel._ensureSettingsDraft();
  const chip = {
    dataset: { ignoredReference: "toto.plop" },
    addEventListener(name, callback) {
      if (name === "remove") this.removeListener = callback;
    },
  };
  panel.shadowRoot.querySelector = () => null;
  panel.shadowRoot.querySelectorAll = (selector) =>
    selector === "ha-input-chip[data-ignored-reference]" ? [chip] : [];
  panel._render = () => {};

  panel._hydrateSelectors();
  assert.equal(chip.label, "toto.plop");
  assert.equal(chip.selected, true);
  let stopped = false;
  chip.removeListener({ stopPropagation() { stopped = true; } });

  assert.equal(stopped, true);
  assert.deepEqual(panel._settingsDraft.coherence_ignored_entity_references, []);
});

test("entity delay selector refuses a duplicate entity", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._entityDelayDraft = [
    { entity_id: "sensor.one", delay: 30 },
    { entity_id: "", delay: 60 },
  ];
  panel._render = () => {};

  panel._setEntityDelayEntity(1, "sensor.one");

  assert.equal(panel._entityDelayDraft[1].entity_id, "");
  assert.equal(panel._notice.kind, "error");
  assert.match(panel._notice.text, /possède déjà un délai/);
});

test("custom rule sources use the native multiple entity selector", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._activeTab = "rules";
  panel._editingRule = { entity_ids: ["sensor.one", "sensor.two"] };
  panel._hass = { states: {} };
  const selector = { addEventListener() {} };
  panel.shadowRoot.querySelector = (query) =>
    query === "#rule-entity-ids" ? selector : null;

  panel._hydrateSelectors();

  assert.deepEqual(selector.selector, {
    entity: {
      multiple: true,
      exclude_entities: [
        "button.alert_manager_check_coherence",
        "sensor.alert_manager_main_active",
        "sensor.alert_manager_main_pending",
        "sensor.alert_manager_main_acknowledge",
        "switch.alert_manager_main_monitoring",
      ],
    },
  });
  assert.deepEqual(selector.value, ["sensor.one", "sensor.two"]);
});

test("custom rule entity selector keeps single and multiple selections", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._activeTab = "rules";
  panel._editingRule = { entity_ids: ["sensor.previous"] };
  panel._hass = { states: {} };
  const selector = {
    addEventListener(type, listener) {
      if (type === "value-changed") this.listener = listener;
    },
  };
  panel.shadowRoot.querySelector = (query) =>
    query === "#rule-entity-ids" ? selector : null;

  panel._hydrateSelectors();
  selector.listener({ detail: { value: "binary_sensor.filtration_piscine" } });

  assert.deepEqual(panel._editingRule.entity_ids, ["binary_sensor.filtration_piscine"]);
  assert.equal(panel._ruleDirty, true);

  selector.listener({
    detail: {
      value: ["binary_sensor.filtration_piscine", "sensor.temperature_piscine"],
    },
  });
  assert.deepEqual(panel._editingRule.entity_ids, [
    "binary_sensor.filtration_piscine",
    "sensor.temperature_piscine",
  ]);
});

test("custom rule entity selector reads the control value when event detail omits it", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._activeTab = "rules";
  panel._editingRule = { entity_ids: ["sensor.previous"] };
  panel._hass = { states: {} };
  const selector = {
    addEventListener(type, listener) {
      if (type === "value-changed") this.listener = listener;
    },
  };
  panel.shadowRoot.querySelector = (query) =>
    query === "#rule-entity-ids" ? selector : null;

  panel._hydrateSelectors();
  selector.value = "binary_sensor.filtration_piscine";
  selector.listener({ detail: {} });

  assert.deepEqual(panel._editingRule.entity_ids, ["binary_sensor.filtration_piscine"]);
});

test("configured selectors do not receive every Home Assistant state refresh", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._activeTab = "rules";
  panel._editingRule = { entity_ids: ["binary_sensor.filtration_piscine"] };
  panel._hass = { states: {} };
  let hassAssignments = 0;
  const selector = {
    set hass(value) {
      this._hass = value;
      hassAssignments += 1;
    },
    addEventListener() {},
  };
  panel.shadowRoot.querySelector = (query) =>
    query === "#rule-entity-ids" ? selector : null;

  panel._hydrateSelectors();
  panel._hass = { states: { "sensor.unrelated": { state: "changed" } } };
  panel._hydrateSelectors();

  assert.equal(hassAssignments, 1);
  assert.deepEqual(selector.value, ["binary_sensor.filtration_piscine"]);
});

test("condition and message use multiline Home Assistant template selectors", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._activeTab = "rules";
  panel._editingRule = {
    ...ruleValues(),
    condition_template: "{{ true }}",
    message: "Ligne 1\n{{ value }}",
  };
  panel._hass = { states: {} };
  const condition = {
    addEventListener(type, listener) {
      if (type === "value-changed") this.listener = listener;
    },
  };
  const message = {
    addEventListener(type, listener) {
      if (type === "value-changed") this.listener = listener;
    },
  };
  panel.shadowRoot.querySelector = (query) => ({
    "#rule-condition-template": condition,
    "#rule-message-template": message,
  })[query] ?? null;

  panel._hydrateSelectors();

  assert.deepEqual(condition.selector, { template: {} });
  assert.equal(condition.value, "{{ true }}");
  assert.deepEqual(message.selector, { template: {} });
  assert.equal(message.value, "Ligne 1\n{{ value }}");

  message.listener({ detail: { value: "Nouvelle ligne 1\nNouvelle ligne 2" } });
  assert.equal(panel._editingRule.message, "Nouvelle ligne 1\nNouvelle ligne 2");
  assert.equal(panel._ruleDirty, true);
});

test("custom rule choices use native Home Assistant selects", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._activeTab = "rules";
  panel._editingRule = {
    entity_ids: ["sensor.one"],
    source: "value",
    operator: "above",
  };
  panel._hass = { states: {} };
  const source = { addEventListener() {} };
  const operator = { addEventListener() {} };
  const entity = { addEventListener() {} };
  panel.shadowRoot.querySelector = (query) => ({
    "#rule-source": source,
    "#rule-operator": operator,
    "#rule-entity-ids": entity,
  })[query] ?? null;

  panel._hydrateSelectors();

  assert.equal(source.value, "value");
  assert.deepEqual(source.options, [
    { value: "value", label: "Valeur actuelle" },
    { value: "unchanged", label: "Sans changement" },
    { value: "jinja", label: "Jinja" },
    { value: "value_variation", label: "Variation depuis une condition" },
    { value: "value_transition", label: "Transition" },
    { value: "value_sequence", label: "Séquence" },
    { value: "period", label: "Sur une période" },
    { value: "anomaly", label: "Anomalie" },
  ]);
  assert.equal(operator.value, "above");
  assert.deepEqual(operator.options.map((option) => option.value), [
    "equals",
    "not_equals",
    "contains",
    "not_contains",
    "above",
    "below",
    "between",
    "outside",
  ]);
});

test("range operators render two numeric bounds and save both values", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._editingRule = {
    ...newRuleDefaults(),
    entity_ids: ["sensor.temperature"],
    operator: "between",
    value: ["10", "20"],
  };

  const editor = panel._renderRuleEditor();
  assert.match(editor, /data-field="lower-bound"[^>]*type="number"[^>]*value="10"/);
  assert.match(editor, /data-field="upper-bound"[^>]*type="number"[^>]*value="20"/);
  assert.doesNotMatch(editor, /data-rule-value-index/);

  const values = {
    name: "Temperature range",
    source: "value",
    operator: "between",
    "lower-bound": "10",
    "upper-bound": "20",
    duration: "60",
  };
  const ruleForm = {
    querySelector(selector) {
      const name = selector.match(/data-field="([^"]+)"/)?.[1];
      return name && name in values ? { value: values[name] } : null;
    },
    querySelectorAll() { return []; },
    elements: { namedItem() { return null; } },
  };
  const calls = [];
  panel._hass = {
    callWS: async (message) => {
      calls.push(message);
      return { ...message.rule, id: "range-rule", version: 2 };
    },
  };
  panel._render = () => {};

  await panel._saveRule(ruleForm);

  assert.deepEqual(calls[0].rule.value, ["10", "20"]);
});

test("selected no-change operator hides comparison values and stays source-specific", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._editingRule = {
    ...newRuleDefaults(),
    entity_ids: ["sensor.pool"],
    source: "value",
    attribute: "data.*.key",
    operator: "unchanged",
    value: "",
  };

  const editor = panel._renderRuleEditor();
  assert.match(editor, /data\.\*\.key/);
  assert.doesNotMatch(editor, /data-rule-value-index|data-field="value"|data-field="lower-bound"/);
  assert.match(editor, /valeur ou de l’attribut sélectionné/);

  const calls = [];
  panel._hass = {
    callWS: async (message) => {
      calls.push(message);
      return { ...message.rule, id: "stable-rule", version: 2 };
    },
  };
  panel._render = () => {};
  await panel._saveRule(form(ruleValues({
    source: "value",
    attribute: "data.*.key",
    operator: "unchanged",
  })));

  assert.equal(calls[0].rule.source, "value");
  assert.equal(calls[0].rule.attribute, "data.*.key");
  assert.equal(calls[0].rule.operator, "unchanged");
  assert.equal(calls[0].rule.value, "");
});

test("Jinja-only rule editor hides comparison fields and requires its template", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._editingRule = {
    ...newRuleDefaults(),
    entity_ids: ["sensor.one"],
    source: "jinja",
    condition_template: "{{ value == 'ready' }}",
    update_message_when_active: true,
  };

  const editor = panel._renderRuleEditor();
  assert.doesNotMatch(editor, /id="rule-operator"/);
  assert.doesNotMatch(editor, /data-rule-value-index|data-field="value"/);
  assert.match(editor, /<ha-selector id="rule-condition-template" label="Condition Jinja" required aria-required="true" helper=/);
  assert.match(editor, /Obligatoire : true déclenche l’alerte/);
  assert.match(editor, /id="rule-update-message-when-active"[^>]+checked/);

  const calls = [];
  panel._hass = { callWS: async (message) => { calls.push(message); return message.rule; } };
  panel._render = () => {};
  panel._editingRule.condition_template = "";
  await panel._saveRule(form(ruleValues({ source: "jinja" })));
  assert.equal(calls.length, 0);
  assert.equal(panel._notice, null);
  assert.equal(
    panel._ruleEditorError,
    "La condition Jinja est obligatoire lorsque la source est « Jinja ».",
  );
});

test("normal comparison rules still save without a Jinja condition", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._editingRule = { entity_ids: ["sensor.one"], condition_template: "" };
  const calls = [];
  panel._hass = {
    callWS: async (message) => {
      calls.push(message);
      return { ...message.rule, id: "normal-rule", version: 2 };
    },
  };
  panel._render = () => {};

  await panel._saveRule(form(ruleValues({ entity_ids: ["sensor.one"] })));

  assert.equal(calls.length, 1);
  assert.equal(calls[0].rule.source, "value");
  assert.equal(calls[0].rule.condition_template, null);
});

test("variation with an optional attribute requires its starting Jinja condition", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._editingRule = {
    ...newRuleDefaults(),
    entity_ids: ["sensor.one"],
    source: "value_variation",
    attribute: "metrics.power",
    operator: "above",
    value: "5",
    condition_template: "",
  };

  const editor = panel._renderRuleEditor();
  assert.match(editor, /Condition Jinja de début/);
  assert.match(editor, /rule-condition-template"[^>]* required aria-required="true"/);
  assert.match(editor, /La valeur de départ est enregistrée quand la condition devient vraie et effacée quand elle redevient fausse/);
  assert.match(editor, /<ha-selector id="rule-attribute" label="Valeur surveillée"><\/ha-selector>/);
  assert.doesNotMatch(editor, /sans joker/);
  panel._editingRule._customAttribute = true;
  assert.match(panel._renderRuleEditor(), /data-field="attribute"[^>]*value="metrics.power"[^]*sans joker/);

  const calls = [];
  panel._hass = { callWS: async (message) => { calls.push(message); return message.rule; } };
  panel._render = () => {};
  await panel._saveRule(form(ruleValues({
    source: "value_variation",
    attribute: "metrics.power",
    operator: "above",
    value: "5",
  })));

  assert.equal(calls.length, 0);
  assert.equal(panel._notice, null);
  assert.equal(
    panel._ruleEditorError,
    "Indiquez la condition Jinja qui démarre le suivi de la variation.",
  );

  panel._editingRule.condition_template = "{{ true }}";
  await panel._saveRule(form(ruleValues({
    source: "value_variation",
    attribute: "metrics.power",
    operator: "above",
    value: "5",
  })));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].rule.source, "value_variation");
  assert.equal(calls[0].rule.attribute, "metrics.power");
});

test("rule editor saves the opt-in active message update option", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._editingRule = {
    ...newRuleDefaults(),
    entity_ids: ["sensor.one"],
    message: "Live {{ value }}",
    update_message_when_active: true,
  };
  const calls = [];
  panel._hass = {
    callWS: async (message) => {
      calls.push(message);
      return { ...message.rule, id: "live-message-rule", version: 2 };
    },
  };
  panel._render = () => {};

  await panel._saveRule(form(ruleValues({
    entity_ids: ["sensor.one"],
    update_message_when_active: true,
  })));

  assert.equal(calls.length, 1);
  assert.equal(calls[0].rule.update_message_when_active, true);
});

test("unchanged rule hides comparison fields and keeps Jinja optional", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._editingRule = {
    ...newRuleDefaults(),
    entity_ids: ["sensor.one"],
    source: "unchanged",
    condition_template: "",
  };

  const editor = panel._renderRuleEditor();
  assert.doesNotMatch(editor, /id="rule-operator"/);
  assert.doesNotMatch(editor, /data-rule-value-index|data-field="value"/);
  assert.match(editor, /Condition Jinja supplémentaire/);
  assert.match(editor, /absence de changement d’état et d’attributs/);
  assert.doesNotMatch(editor, /rule-condition-template"[^>]* required/);

  const calls = [];
  panel._hass = {
    callWS: async (message) => {
      calls.push(message);
      return { ...message.rule, id: "unchanged-rule", version: 2 };
    },
  };
  panel._render = () => {};
  await panel._saveRule(form(ruleValues({ source: "unchanged" })));

  assert.equal(calls.length, 1);
  assert.equal(calls[0].rule.source, "unchanged");
  assert.equal(calls[0].rule.operator, "equals");
  assert.equal(calls[0].rule.value, "");
  assert.equal(calls[0].rule.condition_template, null);
});

test("rule editor renders multiple native value inputs with compact actions", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._editingRule = {
    ...ruleValues(),
    operator: "not_contains",
    value: ["ERROR", "WARN"],
  };

  const editor = panel._renderRuleEditor();

  assert.match(editor, /data-rule-value-index="0"[^>]*value="ERROR"/);
  assert.match(editor, /data-rule-value-index="1"[^>]*value="WARN"/);
  assert.equal((editor.match(/data-action="remove-rule-value"/g) ?? []).length, 2);
  assert.match(editor, /seulement lorsqu’aucune valeur ne correspond/);
});

test("native save buttons call their matching form action", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  const formElement = {};
  panel.shadowRoot.querySelector = (selector) =>
    selector === "#automatic-form" ? formElement : null;
  panel._reportFormValidity = () => true;
  let saves = 0;
  panel._saveAutomatic = async () => { saves += 1; };

  await panel._handleClick(actionEvent("save-automatic"));

  assert.equal(saves, 1);
});

test("switch changes roll back on failure, offer undo and reject stale actions", async () => {
  const panel = tablePanel();
  panel._activeTab = "settings";
  panel._config = completeConfig();
  panel._packs = completePacks();
  panel._ensureAutomaticDraft();
  let toast;
  panel.dispatchEvent = (event) => { toast = event.detail; };
  const control = { checked: false, dataset: { monitorSwitch: "battery" } };
  panel.shadowRoot.querySelectorAll = (selector) => selector === "[data-monitor-switch]" ? [control] : [];
  panel._api.call = async () => { throw new Error("offline"); };
  assert.equal(await changeMonitoring(panel, "battery", false), false);
  assert.equal(control.checked, true);
  assert.equal(panel._pageNotice.kind, "error");
  assert.equal(control.disabled, false);
  const changes = [];
  panel._api.call = async (message) => {
    changes.push(message.config);
    assert.equal(control.disabled, true);
    const next = structuredClone(panel._config);
    Object.assign(next.automatic.battery, message.config.automatic.battery);
    return next;
  };
  const saving = changeMonitoring(panel, "battery", false);
  assert.equal(await changeMonitoring(panel, "battery", false), false);
  assert.equal(await saving, true);
  assert.equal(control.checked, false);
  const undo = toast.action.action;
  await undo();
  assert.equal(control.checked, true);
  assert.equal(toast.action, undefined);
  await undo();
  panel._configRecovery = { active: true };
  assert.equal(await changeMonitoring(panel, "battery", false), false);
  assert.deepEqual(changes, [{ automatic: { battery: { enabled: false } } }, { automatic: { battery: { enabled: true } } }]);
});

test("save validates only the visible settings drawer", async () => {
  const panel = tablePanel();
  const drawer = {};
  panel.shadowRoot.querySelector = (selector) => selector === ".configuration-drawer" ? drawer : null;
  let valid = false;
  panel._reportFormValidity = (element) => { assert.equal(element, drawer); return valid; };
  let saves = 0;
  panel._saveSettings = async () => { saves++; };
  await panel._handleClick(actionEvent("save-settings"));
  assert.equal(saves, 0);
  valid = true;
  await panel._handleClick(actionEvent("save-settings"));
  assert.equal(saves, 1);
});

test("clicking an existing alert source opens native more info", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._hass = { states: { "sensor.test": { state: "on" } } };
  await panel._handleClick({
    target: {
      closest: () => ({
        dataset: { action: "more-info", entityId: "sensor.test" },
      }),
    },
  });
  assert.equal(panel.dispatchedEvent.type, "hass-more-info");
  assert.deepEqual(panel.dispatchedEvent.detail, { entityId: "sensor.test" });
  assert.equal(panel.dispatchedEvent.bubbles, true);
  assert.equal(panel.dispatchedEvent.composed, true);
});

test("panel renders French and English from backend translation resources", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._packs = completePacks();
  panel._alerts = {
    active_count: 1,
    pending_count: 0,
    tracked_count: 1,
    alerts: [],
    pending: [],
  };

  panel._language = "fr";
  panel._translations = TRANSLATIONS.fr;
  assert.match(panel._renderOverview(), /1 alerte active/);
  assert.equal(panel._t("overview.status_pending"), "À venir");
  assert.match(panel._renderAutomatic(), /Entités indisponibles/);

  panel._language = "en";
  panel._translations = TRANSLATIONS.en;
  assert.match(panel._renderOverview(), /1 active alert/);
  assert.equal(panel._t("overview.status_pending"), "Upcoming");
  assert.match(panel._renderAutomatic(), /Unavailable entities/);
  assert.deepEqual(panel._tabs().map((tab) => tab.name), [
    "Alerts",
    "History",
    "Coherence",
    "Custom rules",
    "Configuration",
  ]);
});

test("legacy automatic monitoring route opens configuration", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();

  assert.equal(
    panel._tabFromRoute({ prefix: "", path: "/alert-manager/automatic" }),
    "settings",
  );
});

const historyEvent = (changes = {}) => ({
  event_id: "event-1",
  id: "rule:stable:sensor.rack_temperature",
  type: "rule",
  rule_id: "stable",
  rule_name: "Température baie élevée",
  entity_id: "sensor.rack_temperature",
  entity_name: "Température baie",
  device_id: "device-1",
  device_name: "Sonde baie",
  area: "Bureau",
  integration: "mqtt",
  message: "Refroidir la baie",
  trigger_value: 34.5,
  source: "value",
  operator: "above",
  comparison_value: 33,
  attribute: null,
  condition: "État supérieur à 33 °C",
  condition_key: "rule.generated",
  condition_params: {
    source: "value", operator: "above", expected: "33", unit: "°C", duration: 0,
  },
  unit: "°C",
  detected_at: "2026-08-26T12:00:00+00:00",
  active_at: "2026-08-26T12:00:00+00:00",
  resolved_at: "2026-08-26T12:01:15+00:00",
  pending_duration_seconds: 0,
  active_duration_seconds: 75,
  total_duration_seconds: 75,
  final_status: "resolved",
  acknowledged: true,
  acknowledged_at: "2026-08-26T12:00:30+00:00",
  acknowledged_by: "Loïc",
  ...changes,
});

test("live and archived drawers link directly to the entity, device and correct monitoring pack", () => {
  const panel = tablePanel();
  panel._hass.devices = { "device-rack": {} };
  const battery = {
    id: "battery:sensor.rack", type: "battery", entity_id: "sensor.rack", device_id: "device-rack",
    rule_name: "battery", condition_key: "automatic.battery", condition_params: { threshold: "15" },
    unit: "%", value: 9, trigger_value: 9,
  };
  panel._alerts.alerts = [currentAlert({ ...battery, rule_id: null })];
  const [live] = panel._tableRows("overview");
  const [archived] = panel._tableRows("history", [historyEvent({ ...battery, rule_id: "battery" })]);
  for (const [kind, row] of [["overview", live], ["history", archived]]) {
    const html = panel._renderAlertDetails(kind, row);
    const summary = html.match(/<section class="alert-details-summary[\s\S]*?<\/section>/)[0];
    assert.match(summary, /am-bars am-signature/);
    assert.match(summary, /alert-details-shortcuts[\s\S]*data-action="more-info" data-entity-id="sensor.rack"/);
    assert.match(summary, /data-action="open-alert-device" data-device-id="device-rack"/);
    assert.match(summary, /data-action="configure-alert-monitoring" data-pack-id="battery"[^>]*data-entity-id="sensor.rack"[\s\S]*Règle/);
    assert.doesNotMatch(html, /open-alert-rule|data-detail-key="condition"/);
    assert.match(summary, kind === "overview" ? /--filled:35%;--threshold:15%/ : /--filled:9%;--threshold:15%/);
    if (kind === "history") {
      assert.match(summary, /Valeur de déclenchement/);
      assert.doesNotMatch(html, /Valeur actuelle|35 %/);
    }
    assert.match(html, /data-action="copy-alert-id" data-alert-id="sensor.rack"/);
    assert.match(html, /data-event-type="detected"[\s\S]*9 %/);
    panel._hass.user.is_admin = false;
    assert.doesNotMatch(panel._renderAlertDetails(kind, row), /alert-details-shortcuts|data-alert-details-menu/);
    panel._hass.user.is_admin = true;
  }
  panel._hass.states = {};
  panel._hass.entities = {};
  panel._hass.devices = {};
  const missing = panel._renderAlertDetails("history", archived);
  assert.doesNotMatch(missing, /alert-details-shortcuts|data-action="more-info"|open-alert-device|configure-alert-monitoring/);
  assert.match(missing, /--filled:9%;--threshold:15%/);
});

test("rule shortcuts follow the origin of instability and disappear for deleted rules", () => {
  const panel = tablePanel();
  panel._packs = automaticPacks();
  panel._config.rules = [{ id: "temperature" }];
  for (const kind of ["overview", "history"]) {
    const source = { type: "flapping", source: "rule:temperature:sensor.rack", rule_id: "temperature", entity_id: "sensor.rack" };
    panel._alerts.alerts = [currentAlert(source)];
    const [row] = panel._tableRows(kind, [historyEvent(source)]);
    const html = panel._renderAlertDetails(kind, row);
    assert.match(html, /data-action="open-alert-rule" data-rule-id="temperature"/);
    assert.doesNotMatch(html, /configure-alert-monitoring/);
    panel._config.rules = [];
    assert.doesNotMatch(panel._renderAlertDetails(kind, row), /open-alert-rule|configure-alert-monitoring/);
    panel._config.rules = [{ id: "temperature" }];
    row.source = { ...row.source, source: "battery:sensor.rack", rule_id: kind === "history" ? "flapping" : null };
    assert.match(panel._renderAlertDetails(kind, row), /data-pack-id="flapping" data-source-id="battery"/);
  }
});

test("drawer readings use the relevant measure and never substitute a current reading in history", () => {
  const panel = tablePanel();
  const base = panel._tableRows("overview")[0];
  const summary = (kind, alertType, source) => panel._renderAlertDetails(kind, {
    ...base, alertType, source: { ...base.source, ...source }, duration: 180, rawValue: 0,
  }).match(/<section class="alert-details-summary[\s\S]*?<\/section>/)[0];
  for (const kind of ["overview", "history"]) {
    const update = summary(kind, "update_available", {
      condition_key: "automatic.update_available_version_installed",
      condition_params: { installed_version: "1.1", latest_version: "1.2<test>" },
    });
    assert.match(update, /1.1 → 1.2&lt;test&gt;/);
    assert.doesNotMatch(update, /data-detail-key="condition"|<test>/);
    assert.match(summary(kind, "rule", { source: "anomaly", condition_params: { value: 0, reference: 10, unit: "W" } }),
      /<strong>0 W<\/strong><small>Médiane · 10 W/);
    assert.match(summary(kind, "rule", { source: "period", condition_params: { value: 12, unit: "kWh" } }),
      /<strong>12 kWh<\/strong><small>Mesure sur la période/);
    for (const type of ["unavailable", "connectivity", "unifi"]) {
      const reading = summary(kind, type, {});
      assert.match(reading, kind === "history" ? /<strong>3 min<\/strong>/ : /data-timestamp-mode="relative"/);
    }
    assert.doesNotMatch(summary(kind, "battery", { condition_key: "automatic.battery_low" }), /am-battery|am-value/);
  }
  assert.match(summary("overview", "rule", {}), /<strong>35 °C<\/strong><small>Valeur actuelle/);
  assert.match(summary("history", "rule", {}), /<strong>34.5 °C<\/strong><small>Valeur de déclenchement/);
  assert.match(panel._renderAlertDetails("overview", base), /30 s après la détection/);
});

test("only relevant entity updates refresh an open drawer while history retains its reading", () => {
  const panel = tablePanel();
  const row = panel._tableRows("overview")[0];
  const dialog = panel._alertDetailsDialog = { alertKind: "overview", alertRow: row };
  let refreshes = 0;
  panel._updateAlertDrawer = (target, item) => {
    assert.equal(target, dialog);
    assert.equal(item, row);
    refreshes++;
  };
  const update = (id, value) => {
    panel.hass = { ...panel._hass, locale: { language: "fr" }, states: { ...panel._hass.states, [id]: value } };
  };
  update("sensor.other", { state: "12" });
  update("sensor.rack", { state: "35", attributes: { icon: "mdi:thermometer" } });
  assert.equal(refreshes, 0);
  update("sensor.rack", { state: "36" });
  assert.equal(refreshes, 1);
  dialog.alertKind = "history";
  update("sensor.rack", { state: "37" });
  assert.equal(refreshes, 1);
  update("sensor.rack", undefined);
  assert.equal(refreshes, 2);
});

test("history empty and disabled states are explicit and translated", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._history = { events: [], count: 0, retention_limit: 100, enabled: true };
  panel._historyConfig = { retention_limit: 100, enabled: true };
  panel._activityArchive = true;
  panel._historySelectionMode = true;
  const empty = panel._renderHistory();
  assert.match(empty, /data-activity="history"/);
  assert.match(empty, /Aucune alerte dans l’historique./);
  assert.match(empty, /Historique des alertes/);
  assert.match(empty, /data-action="clear-history" disabled/);
  const table = { addEventListener() {}, querySelectorAll() { return []; }, dataset: {} };
  panel.shadowRoot.querySelector = (selector) => (
    selector === '[data-alert-table-page="history"]' ? table : null
  );
  panel._hydrateDataTables();
  assert.equal(table.noDataText, "Aucune alerte dans l’historique.");
  panel._history = {
    events: [historyEvent()], count: 1, retention_limit: 100, enabled: true,
  };
  assert.doesNotMatch(panel._renderHistory(), /data-action="clear-history" disabled/);
  panel._historyConfig = { retention_limit: 0, enabled: false };
  const disabled = panel._renderHistory();
  assert.match(disabled, /L’historique est désactivé/);
  assert.match(disabled, /open-history-settings/);
});

test("clearing history requires confirmation and sends the explicit marker", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._history = { events: [historyEvent()], count: 1, retention_limit: 100, enabled: true };
  panel._render = () => {};
  const calls = [];
  panel._call = async (message) => {
    calls.push(message);
    return { events: [], count: 0, retention_limit: 100, enabled: true };
  };
  const previousConfirm = panel._confirmAction;
  panel._confirmAction = () => false;
  await panel._handleClick(actionEvent("clear-history"));
  assert.deepEqual(calls, []);
  panel._confirmAction = ({ title, message, action }) => {
    assert.equal(title, "Effacer l’historique ?");
    assert.match(message, /définitivement/);
    assert.equal(action, "Effacer l’historique");
    return true;
  };
  try {
    await panel._handleClick(actionEvent("clear-history"));
  } finally {
    panel._confirmAction = previousConfirm;
  }
  assert.deepEqual(calls, [{ type: "alert_manager/history/clear", confirmed: true }]);
  assert.deepEqual(panel._history.events, []);
});

test("common settings save accepts a zero history retention limit", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._history = { events: [], count: 0, retention_limit: 100, enabled: true };
  panel._historyConfig = { retention_limit: 100, enabled: true };
  openSettingsDrawer(panel, "general");
  panel._settingsDraft.history_limit = "0";
  const requests = [];
  panel._hass = { callWS: async (message) => {
    requests.push(message);
    return message.type === "alert_manager/history/config/update"
      ? { retention_limit: 0, enabled: false }
      : panel._config;
  } };
  panel._refreshHistory = async () => panel._history;
  await panel._saveSettings();
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0], {
    type: "alert_manager/history/config/update",
    retention_limit: 0,
  });
  assert.deepEqual(panel._historyConfig, { retention_limit: 0, enabled: false });
});

test("runtime sensor changes do not reload history without a history marker change", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._activeTab = "history";
  panel._render = () => {};
  let refreshes = 0;
  panel._refreshHistory = () => { refreshes += 1; };
  panel.hass = {
    locale: { language: "fr" },
    states: {
      "sensor.alert_manager_main_active": { state: "0", attributes: { alerts: [] } },
      "sensor.alert_manager_main_pending": { state: "0", attributes: { alerts: [] } },
      "sensor.alert_manager_main_acknowledge": { state: "0", attributes: { alerts: [] } },
      "switch.alert_manager_main_monitoring": { state: "on", attributes: {} },
    },
  };
  assert.equal(refreshes, 0);
  panel.hass = { ...panel._hass, states: {
    ...panel._hass.states,
    "sensor.alert_manager_main_active": { state: "0", attributes: { history_revision: 1 } },
  } };
  assert.equal(refreshes, 1);
});

test("missing localized keys fall back to English backend resources", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._translations = {};
  panel._englishTranslations = TRANSLATIONS.en;
  assert.equal(panel._t("overview.summary_tracked"), "Monitored checks");
});

test("bootstrap waits for translations without rendering resource identifiers or tabs", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._translations = {};
  panel._englishTranslations = {};
  const pendingTranslations = new Map();
  panel._hass = {
    states: {},
    localize: (key) => key === "ui.common.loading" ? "Chargement" : "",
    callWS: (message) => {
      if (message.type === "frontend/get_translations") {
        return new Promise((resolve) => pendingTranslations.set(message.language, resolve));
      }
      const responses = {
        "alert_manager/config/get": completeConfig(),
        "alert_manager/packs/list": completePacks(),
        "alert_manager/alerts/list": { alerts: [], pending: [], acknowledge: [] },
        "config/label_registry/list": [],
      };
      return Promise.resolve(responses[message.type] ?? {});
    },
  };
  panel._render();
  const loading = panel._load();
  assert.match(panel.shadowRoot.innerHTML, /ha-circular-progress indeterminate/);
  assert.match(panel.shadowRoot.innerHTML, /aria-label="Chargement"/);
  const initialMarkup = panel.shadowRoot.innerHTML.replace(/<style>[\s\S]*?<\/style>/g, "");
  assert.doesNotMatch(initialMarkup, /component\.alert_manager|panel-shell|data-summary/);
  pendingTranslations.get("fr")({ resources: TRANSLATIONS.fr });
  pendingTranslations.get("en")({ resources: TRANSLATIONS.en });
  await loading;
  assert.match(panel.shadowRoot.innerHTML, /data-summary="active"/);
  assert.doesNotMatch(panel.shadowRoot.innerHTML, /component\.alert_manager|ha-circular-progress/);
});

test("translation failure shows a native localized error and a working public retry", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._translations = {};
  panel._englishTranslations = {};
  let fail = true;
  panel._hass = {
    user: { is_admin: false }, states: {},
    localize: (key) => ({ "ui.common.unknown_error": "Erreur inconnue", "ui.common.retry": "Réessayer" })[key] ?? "",
    callWS: async (message) => {
      if (message.type === "frontend/get_translations") {
        if (fail) throw new Error("offline");
        return { resources: TRANSLATIONS[message.language] };
      }
      return message.type === "config/label_registry/list" ? [] : { alerts: [], pending: [] };
    },
  };
  await panel._load();
  assert.match(panel.shadowRoot.innerHTML, /Erreur inconnue/);
  assert.match(panel.shadowRoot.innerHTML, /data-action="retry-panel-load">Réessayer/);
  assert.doesNotMatch(panel.shadowRoot.innerHTML, /component\.alert_manager|ha-circular-progress/);
  fail = false;
  await panel._handleClick(actionEvent("retry-panel-load"));
  assert.match(panel.shadowRoot.innerHTML, /data-summary="active"/);
  assert.doesNotMatch(panel.shadowRoot.innerHTML, /component\.alert_manager|retry-panel-load/);
});

test("empty translation responses preserve the last usable language and remain retryable", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._translationsLanguage = "fr";
  panel._language = "en";
  panel._hass = { callWS: async () => ({ resources: {} }) };
  await assert.rejects(panel._fetchTranslations("en"), /Missing Alert Manager translations/);
  assert.equal(panel._translationsLanguage, "fr");
  assert.equal(panel._translations, TRANSLATIONS.fr);
  panel._hass.callWS = async () => ({ resources: TRANSLATIONS.en });
  await panel._fetchTranslations("en");
  assert.equal(panel._translationsLanguage, "en");
  assert.equal(panel._t("tabs.overview"), "Alerts");
});

test("changing the Home Assistant locale reloads backend translations", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._loading = false;
  panel._render = () => {};
  const calls = [];
  panel.hass = {
    locale: { language: "en" },
    states: {},
    callWS: async (message) => {
      calls.push(message);
      return { resources: TRANSLATIONS[message.language] };
    },
  };
  await panel._translationPromise;

  assert.equal(panel._language, "en");
  assert.equal(panel._t("tabs.overview"), "Alerts");
  assert.deepEqual(calls, [{
    type: "frontend/get_translations",
    language: "en",
    category: "config_panel",
    integration: "alert_manager",
  }]);
});

test("a locale change is not lost while translations are loading", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._loading = false;
  panel._render = () => {};
  const calls = [];
  let releaseFirstRequests;
  const firstRequests = new Promise((resolve) => { releaseFirstRequests = resolve; });
  panel._hass = {
    callWS: async (message) => {
      calls.push(message.language);
      if (calls.length <= 2) await firstRequests;
      return { resources: TRANSLATIONS[message.language] };
    },
  };
  panel._language = "fr";
  const firstReload = panel._reloadTranslations();
  panel._language = "en";
  releaseFirstRequests();
  await firstReload;
  while (panel._translationPromise) await panel._translationPromise;

  assert.deepEqual(calls, ["fr", "en", "en"]);
  assert.equal(panel._t("tabs.overview"), "Alerts");
});

test("structured automatic and generated rule conditions are localized", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._language = "en";
  panel._translations = TRANSLATIONS.en;

  assert.equal(panel._conditionText({
    condition: "Batterie inférieure ou égale à 15 %",
    condition_key: "automatic.battery",
    condition_params: { threshold: "15" },
  }), "Battery less than or equal to 15%");
  assert.equal(panel._conditionText({
    condition: "État supérieur à 9 pendant 900 s",
    condition_key: "rule.generated",
    condition_params: {
      source: "value",
      attribute: null,
      operator: "above",
      expected: "9",
      unit: "°C",
      duration: 900,
    },
  }), "State greater than 9 °C for 15 min");
  assert.equal(panel._conditionText({
    condition: "État et attributs inchangés pendant 900 s",
    condition_key: "rule.unchanged",
    condition_params: { duration: 900 },
  }), "State and attributes unchanged for 15 min");
  assert.equal(panel._conditionText({ condition: "User text" }), "User text");

  const table = tablePanel();
  table._language = "en";
  table._translations = TRANSLATIONS.en;
  const automatic = table._tableRows("overview").find((row) => row.source.type === "battery");
  assert.equal(automatic.condition, "Battery less than or equal to 15%");
  assert.equal(automatic.message, "");
});


test("new rule preserves Jinja condition from selector draft when selector value is unavailable", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._editingRule = {
    ...newRuleDefaults(),
    ...ruleValues(),
    condition_template: "{{ states('sensor.example') == 'on' }}",
  };
  const ruleForm = form(ruleValues());
  panel.shadowRoot.querySelector = (selector) => {
    if (selector === "#rule-condition-template") return { value: undefined };
    if (selector === "#rule-message-template") return { value: "" };
    return null;
  };
  panel._render = () => {};
  const calls = [];
  panel._hass = {
    callWS: async (message) => {
      calls.push(message);
      return { ...message.rule, id: "created-rule" };
    },
  };

  await panel._saveRule(ruleForm);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].type, "alert_manager/rules/create");
  assert.equal(
    calls[0].rule.condition_template,
    "{{ states('sensor.example') == 'on' }}",
  );
});


test("controlled selectors mirror emitted values back to their host", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._hass = {};
  const selector = {
    value: "",
    addEventListener(type, listener) {
      if (type === "value-changed") this.listener = listener;
    },
  };
  panel.shadowRoot.querySelector = (query) => query === "#template-test" ? selector : null;
  let changed;

  panel._configureSelector(
    "template-test",
    { template: {} },
    "",
    (value) => { changed = value; },
  );
  selector.listener({ detail: { value: "{{ true }}" } });

  assert.equal(selector.value, "{{ true }}");
  assert.equal(changed, "{{ true }}");
});

test("new rule saves message and condition drafts when selector hosts still expose empty initial values", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._editingRule = {
    ...newRuleDefaults(),
    ...ruleValues(),
    message: "Alerte {{ states('sensor.example') }}",
    condition_template: "{{ is_state('binary_sensor.example', 'on') }}",
  };
  const ruleForm = form(ruleValues());
  panel.shadowRoot.querySelector = (selector) => {
    if (selector === "#rule-message-template") return { value: "" };
    if (selector === "#rule-condition-template") return { value: "" };
    return null;
  };
  panel._render = () => {};
  const calls = [];
  panel._hass = {
    callWS: async (message) => {
      calls.push(message);
      return { ...message.rule, id: "created-rule", version: 2 };
    },
  };

  await panel._saveRule(ruleForm);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].rule.message, "Alerte {{ states('sensor.example') }}");
  assert.equal(
    calls[0].rule.condition_template,
    "{{ is_state('binary_sensor.example', 'on') }}",
  );
});

test("rule editor keeps Test and Save in the visual footer", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();

  panel._editingRule = {};
  const createHtml = panel._renderRuleEditor();
  const createFooter = createHtml.match(/<div class="actions side-drawer-actions rule-editor-actions">([\s\S]*?)<\/div>/)?.[1] ?? "";
  assert.match(createFooter, /data-action="test-rule"/);
  assert.match(createFooter, /data-action="save-rule"/);
  assert.doesNotMatch(createFooter, /data-action="cancel-rule"/);
  assert.doesNotMatch(createFooter, /data-action="delete-rule"/);
  assert.doesNotMatch(createHtml, /<ha-dropdown-item value="delete-rule">/);

  panel._editingRule = { ...newRuleDefaults(), id: "rule-1", name: "Test" };
  const editHtml = panel._renderRuleEditor();
  const editFooter = editHtml.match(/<div class="actions side-drawer-actions rule-editor-actions">([\s\S]*?)<\/div>/)?.[1] ?? "";
  assert.match(editFooter, /data-action="save-rule"/);
  assert.doesNotMatch(editFooter, /data-action="cancel-rule"/);
  assert.doesNotMatch(editFooter, /data-action="delete-rule"/);
  assert.match(editHtml, /<ha-dropdown-item value="delete-rule" variant="danger">[\s\S]*Supprimer<\/ha-dropdown-item>/);
});

test("rule editor delete menu uses the existing delete flow", async () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = { rules: [{ id: "rule-1", name: "Test", enabled: true }] };
  panel._editingRule = { id: "rule-1", name: "Modified draft" };
  panel._render = () => {};
  const calls = [];
  panel._call = async (message) => {
    calls.push(message);
    return {};
  };

  await panel._handleSelected({
    composedPath: () => [{ dataset: { ruleEditorMenu: "" } }],
    detail: { value: "delete-rule" },
  });

  assert.deepEqual(calls, [{ type: "alert_manager/rules/delete", rule_id: "rule-1" }]);
  assert.deepEqual(panel._config.rules, []);
  assert.equal(panel._editingRule, null);
});

test("partial failure preserves the open draft and retries only outstanding changes", async () => {
  const panel = tablePanel();
  panel._config = completeConfig();
  panel._historyConfig = { retention_limit: 100, enabled: true };
  openSettingsDrawer(panel, "general");
  panel._settingsDraft.pending_display_delay = 15;
  panel._settingsDraft.history_limit = 250;
  const calls = [];
  panel._api.call = async (message) => {
    calls.push(message);
    if (calls.length === 1) throw new Error("offline");
    if (message.type === "alert_manager/history/config/update") {
      if (calls.length === 3) throw new Error("retention failed");
      return { retention_limit: 250, enabled: true };
    }
    const automatic = structuredClone(panel._config.automatic);
    automatic.battery.threshold = 25;
    automatic.battery.entity_overrides = { "sensor.b": { threshold: 30 } };
    return { ...panel._config, ...message.config, automatic };
  };
  assert.equal(await panel._saveSettings(), false);
  assert.equal(panel._config.pending_display_delay, 10);
  assert.equal(panel._settingsDraft.pending_display_delay, 15);
  assert.equal(await panel._saveSettings(), false);
  assert.equal(panel._config.pending_display_delay, 15);
  assert.equal(panel._historyConfig.retention_limit, 100);
  assert.equal(panel._settingsDraft.history_limit, 250);
  assert.equal(panel._configurationDrawer.notice.kind, "error");
  assert.equal(await panel._saveSettings(), true);
  assert.equal(panel._configurationDrawer.notice.kind, "success");
  assert.deepEqual(calls.slice(0, 2), Array(2).fill({ type: "alert_manager/config/update", config: { pending_display_delay: 15 } }));
  assert.deepEqual(calls.slice(2), Array(2).fill({ type: "alert_manager/history/config/update", retention_limit: 250 }));
  assert.equal(panel._config.automatic.battery.threshold, 25);
  assert.deepEqual(panel._config.automatic.battery.entity_overrides, { "sensor.b": { threshold: 30 } });
  assert.deepEqual(panel._historyConfig, { retention_limit: 250, enabled: true });
});

const refreshTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

function refreshTestPanel(tab = "overview") {
  const panel = new (customElements.get("alert-manager-panel"))();
  panel._config = completeConfig();
  panel._activeTab = tab;
  panel._language = "fr";
  panel._refreshOverviewData = () => {};
  panel._refreshHistoryData = () => {};
  panel._hydrateSelectors = () => { throw new Error("Unexpected form hydration"); };
  return panel;
}

test("unrelated states and timestamp-only sensor changes make no requests and update hass references", async () => {
  const panel = refreshTestPanel("settings");
  const selector = { value: "unsaved", listeners: 1 };
  panel.shadowRoot.querySelectorAll = () => [selector];
  const calls = [];
  const hass = { locale: { language: "fr" }, states: {}, callWS: async (msg) => { calls.push(msg); } };
  panel.hass = hass;
  panel.hass = { ...hass, states: { "sensor.other": { state: "12" } } };
  assert.equal(selector.hass, panel._hass);
  assert.equal(selector.value, "unsaved");
  assert.equal(selector.listeners, 1);
  panel._activeTab = "overview";
  panel._entityStates = { "sensor.alert_manager_main_active": { state: "0", attributes: {} } };
  panel.hass = { ...hass, states: { "sensor.alert_manager_main_active": { state: "0", attributes: {}, last_updated: "later" } } };
  await refreshTurn();
  assert.deepEqual(calls, []);
});

test("a burst of lifecycle sensor partitions shares one alerts request", async () => {
  const panel = refreshTestPanel();
  const calls = [];
  const hass = { locale: { language: "fr" }, states: {}, callWS: async (msg) => { calls.push(msg.type); return panel._alerts; } };
  panel.hass = hass;
  for (const partition of ["active", "pending", "acknowledge"]) {
    panel.hass = { ...hass, states: { ...panel._hass.states,
      [`sensor.alert_manager_main_${partition}`]: { state: "1", attributes: {} },
    } };
  }
  await panel._alertsRefreshPromise;
  assert.deepEqual(calls, ["alert_manager/alerts/list"]);
});

for (const kind of ["history", "alerts"]) {
  test(`${kind} updates during a request share one awaited trailing refresh`, async () => {
    const panel = refreshTestPanel(kind === "alerts" ? "overview" : "history");
    const responses = [];
    panel._hass = { callWS: () => new Promise((resolve) => responses.push(resolve)) };
    const refresh = () => kind === "alerts" ? panel._refreshAlerts() : panel._refreshHistory();
    const first = refresh();
    await refreshTurn();
    const trailing = refresh();
    void refresh();
    void refresh();
    assert.equal(responses.length, 1);
    responses[0]({ events: [], alerts: [], count: 0 });
    await refreshTurn();
    await refreshTurn();
    assert.equal(responses.length, 2);
    const latest = { events: [{ id: "resolved" }], alerts: [], count: 1 };
    responses[1](latest);
    assert.equal(await first, latest);
    assert.equal(await trailing, latest);
    assert.equal(responses.length, 2);
  });
}

test("analysis refreshes live data once per revision burst and catches up after statistics", async () => {
  const panel = refreshTestPanel("history");
  panel._historyRevision = 0;
  panel._historyLoaded = true;
  const calls = [];
  const hass = {
    locale: { language: "fr" },
    callWS: async ({ type }) => {
      calls.push(type);
      return type === "alert_manager/history/list"
        ? { events: [], retention_limit: 100 } : { alerts: [], pending: [], acknowledge: [] };
    },
  };
  const publish = (state, history_revision = 0) => {
    panel.hass = { ...hass, states: {
      "sensor.alert_manager_main_active": { state, attributes: { history_revision } },
    } };
  };
  publish("1");
  publish("2");
  await panel._alertsRefreshPromise;
  assert.deepEqual(calls, ["alert_manager/alerts/list"]);
  publish("2", 1);
  await panel._historyRefreshPromise;
  assert.deepEqual(calls, ["alert_manager/alerts/list", "alert_manager/history/list"]);
  panel._historyStatisticsOpen = true;
  publish("3", 1);
  await refreshTurn();
  assert.equal(calls.length, 2);
  panel._render = () => {};
  await panel._handleClick(actionEvent("toggle-history-statistics"));
  await Promise.all([panel._alertsRefreshPromise, panel._historyRefreshPromise]);
  assert.equal(panel._activityAlertsStale, false);
  assert.deepEqual(calls.slice(2).sort(), ["alert_manager/alerts/list", "alert_manager/history/list"]);
});

test("only history revisions refresh the full journal", async () => {
  const panel = refreshTestPanel("history");
  panel._activityArchive = true;
  panel._historyRevision = 0;
  const calls = [];
  const hass = { locale: { language: "fr" }, callWS: async (msg) => { calls.push(msg.type); return { events: [], count: 0 }; } };
  for (const count of [1, 2, 0]) {
    panel.hass = { ...hass, states: {
      "sensor.alert_manager_main_active": { state: String(count), attributes: { history_revision: 0 } },
      "switch.alert_manager_main_monitoring": { state: count ? "on" : "off" },
    } };
  }
  await refreshTurn();
  assert.deepEqual(calls, []);
  panel.hass = { ...hass, states: {
    "sensor.alert_manager_main_active": { state: "0", attributes: { history_revision: 1 } },
  } };
  await panel._historyRefreshPromise;
  assert.deepEqual(calls, ["alert_manager/history/list"]);
});

test("clearing history waits for an older request and its trailing refresh", async () => {
  const panel = refreshTestPanel("history");
  const responses = [];
  panel._hass = { callWS: () => new Promise((resolve) => responses.push(resolve)) };
  panel._call = async () => ({ events: [], count: 0 });
  const previousConfirm = panel._confirmAction;
  panel._confirmAction = () => true;
  try {
    const loading = panel._refreshHistory();
    await refreshTurn();
    const clearing = panel._handleClick(actionEvent("clear-history"));
    await refreshTurn();
    assert.equal(panel._historyRefreshRequested, true);
    responses[0]({ events: [{ id: "old" }], count: 1 });
    await refreshTurn();
    await refreshTurn();
    assert.equal(responses.length, 2);
    responses[1]({ events: [], count: 0 });
    await clearing;
    await loading;
    assert.deepEqual(panel._history.events, []);
  } finally {
    panel._confirmAction = previousConfirm;
  }
});

test("notification details stay compact, escape profiles and exclude pending", () => {
  const panel = tablePanel();
  const row = panel._tableRows("overview")[0];
  row.notifications = {
    alert: { count: 3, profiles: { a: "Sans rappel", b: "<script>" }, last_sent: "2026-09-05T10:00:00+00:00" },
    resolved: { count: 2, profiles: { a: "Succès" }, last_sent: "2026-09-05T11:00:00+00:00" },
  };
  const live = panel._renderAlertDetails("overview", row);
  assert.match(live, /3 envoyée\(s\)/);
  assert.match(live, /Sans rappel, &lt;script&gt;/);
  assert.match(live, /data-event-type="notification-alert"[\s\S]*data-action="toggle-alert-timestamp"/);
  assert.doesNotMatch(live, /data-event-type="notification-resolved"/);
  const history = panel._renderAlertDetails("history", row);
  assert.match(history, /data-event-type="notification-resolved"/);
  assert.match(history, /2 envoyée\(s\)/);
  assert.doesNotMatch(panel._renderAlertDetails("overview", { ...row, status: "pending" }), /data-event-type="notification-/);
  assert.doesNotMatch(panel._renderAlertDetails("overview", { ...row, notifications: null }), /data-event-type="notification-/);
});


test("history deletion confirms exact occurrences and retains selection on failure", async () => {
  const panel = tablePanel();
  const first = historyEvent();
  const second = { ...first, event_id: "second-occurrence" };
  panel._history = { events: [first, second], count: 2 };
  panel._selectedHistoryIds = new Set([first.event_id, "expired"]);
  panel._selectedAlertIds = new Set(["live-alert"]);
  panel._render = () => {};
  const calls = [];
  let result = null;
  panel._call = async (message) => { calls.push(message); return result; };
  const previousConfirm = panel._confirmAction;
  try {
    panel._confirmAction = () => false;
    await panel._handleClick(actionEvent("delete-history"));
    assert.equal(calls.length, 0);
    panel._confirmAction = () => true;
    panel._busy = true;
    await panel._handleClick(actionEvent("delete-history"));
    assert.equal(calls.length, 0);
    panel._busy = false;
    await panel._handleClick(actionEvent("delete-history"));
    assert.deepEqual(calls[0], {
      type: "alert_manager/history/delete", confirmed: true, event_ids: [first.event_id],
    });
    assert.equal(panel._selectedHistoryIds.has(first.event_id), true);
    assert.equal(panel._history.events.length, 2);
    result = { events: [second], count: 1 };
    await panel._handleClick(actionEvent("delete-history"));
    assert.deepEqual(panel._history.events, [second]);
    assert.equal(panel._selectedHistoryIds.size, 0);
    assert.deepEqual([...panel._selectedAlertIds], ["live-alert"]);
  } finally {
    panel._confirmAction = previousConfirm;
  }
});

test("journal selection is isolated and prunes deleted occurrences on refresh", async () => {
  const panel = tablePanel();
  panel._activeTab = "history";
  panel._activityArchive = true;
  const event = historyEvent();
  panel._history = { events: [event] };
  panel._selectedAlertIds = new Set(["live-alert"]);
  const page = mountActivityPage(panel, "history");
  await panel._handleClick(actionEvent("activity-selection"));
  assert.match(page.innerHTML, /data-action="activity-check"/);
  await panel._handleClick(actionEvent("activity-check", undefined, { id: event.event_id }));
  assert.match(page.innerHTML, /Supprimer \(1\)/);
  assert.deepEqual([...panel._selectedHistoryIds], [event.event_id]);
  assert.deepEqual([...panel._selectedAlertIds], ["live-alert"]);
  panel._history.events = [];
  panel._refreshHistoryData();
  assert.equal(panel._selectedHistoryIds.size, 0);
  assert.match(page.innerHTML, /data-action="delete-history"[^>]*hidden/);
});

test("reevaluation is available for ongoing alerts only", () => {
  const panel = tablePanel();
  for (const row of panel._tableRows("overview")) {
    assert.match(panel._renderAlertDetails("overview", row), /value="reevaluate"[\s\S]*Réévaluer/);
    assert.doesNotMatch(panel._renderAlertDetails("history", row), /value="reevaluate"/);
  }
});

for (const present of [true, false]) {
  test(`reevaluation refreshes current alerts and handles presence=${present}`, async () => {
    const panel = tablePanel();
    const row = panel._tableRows("overview")[0];
    const calls = [];
    panel._hass.callWS = async (message) => {
      calls.push(message);
      return { present };
    };
    panel._refreshUiState = () => {};
    panel._refreshOverviewData = () => {};
    panel._refreshAlerts = async () => {
      if (!present) panel._alerts.alerts = [];
    };
    panel._alertDetailsDialog = { alertKind: "overview", alertId: row.id, innerHTML: "" };
    panel._closeAlertDetailsDialog = () => { panel._alertDetailsDialog = null; };
    await panel._handleMenuSelected({
      composedPath: () => [{ dataset: { alertDetailsMenu: "", alertId: row.id } }],
      detail: { item: { value: "reevaluate" } },
    });
    assert.deepEqual(calls, [{ type: "alert_manager/alerts/reevaluate", alert_id: row.id }]);
    assert.equal(panel._busy, false);
    assert.equal(panel._notice.kind, "success");
    if (present) assert.match(panel._alertDetailsDialog.innerHTML, /value="reevaluate"/);
    else {
      assert.equal(panel._alertDetailsDialog.alertKind, "result");
      assert.doesNotMatch(panel._alertDetailsDialog.innerHTML, /value="reevaluate"/);
    }
    assert.match(panel._alertDetailsDialog.innerHTML, /data-alert-details-notice[^>]*alert-type="success"/);
    assert.match(panel._alertDetailsDialog.innerHTML, /Réévaluation effectuée/);
  });
}

test("failed reevaluation keeps the dialog and releases busy state", async () => {
  const panel = tablePanel();
  const row = panel._tableRows("overview")[0];
  panel._hass.callWS = async () => {
    throw { code: "invalid_format", message: "Alert reevaluation requires running monitoring" };
  };
  panel._refreshUiState = () => {};
  panel._refreshOverviewData = () => {};
  panel._refreshAlerts = () => assert.fail("failed mutation must not refresh");
  const dialog = { alertKind: "overview", alertId: row.id };
  panel._alertDetailsDialog = dialog;
  await panel._handleMenuSelected({
    composedPath: () => [{ dataset: { alertDetailsMenu: "", alertId: row.id } }],
    detail: { item: { value: "reevaluate" } },
  });
  assert.equal(panel._busy, false);
  assert.equal(panel._notice.kind, "error");
  assert.equal(panel._notice.text, "La réévaluation nécessite une surveillance démarrée et activée.");
  assert.equal(panel._alertDetailsDialog, dialog);
  assert.match(dialog.innerHTML, /data-alert-details-notice[^>]*alert-type="error"/);
  assert.doesNotMatch(panel._pageMessagesContent(), /La réévaluation nécessite/);
  panel._alertDetailsDialog = null;
  assert.equal(panel._notice, null);
  assert.doesNotMatch(panel._pageMessagesContent(), /La réévaluation nécessite/);
});

for (const partition of ["active", "pending", "acknowledge"]) {
  test(`${partition} revision refreshes full alerts with unchanged compact data`, async () => {
    const panel = refreshTestPanel();
    const entityId = `sensor.alert_manager_main_${partition}`;
    const attributes = { alerts: [{ id: "visible" }], alerts_omitted: 99, alerts_revision: 1 };
    panel._entityStates = { [entityId]: { state: "100", attributes } };
    const calls = [];
    const latest = { ...panel._alerts, alerts: [{ id: "replacement", notifications: { alert: { count: 1 } } }] };
    const hass = { locale: { language: "fr" }, states: {
      [entityId]: { state: "100", attributes: { ...attributes, alerts_revision: 2 } },
    }, callWS: async (msg) => { calls.push(msg.type); return latest; } };
    panel.hass = hass;
    await panel._alertsRefreshPromise;
    assert.deepEqual(calls, ["alert_manager/alerts/list"]);
    assert.equal(panel._alerts, latest);
    panel.hass = { ...hass, states: { [entityId]: { ...hass.states[entityId], last_updated: "later" } } };
    await refreshTurn();
    assert.equal(calls.length, 1);
  });
}


test("acknowledged alert menu uses a valid undo icon", () => {
  const panel = tablePanel();
  const row = { ...panel._tableRows("overview")[0], status: "acknowledged" };
  assert.match(panel._renderAlertDetails("overview", row), /value="unacknowledge"><ha-icon slot="icon" icon="mdi:undo-variant"/);
});

test("overview refresh leaves a reevaluating dialog open when its alert disappears", async () => {
  const { refreshOverviewData } = await import("../frontend-src/views/overview.js");
  const panel = tablePanel();
  const dialog = { alertKind: "overview", alertId: "gone", reevaluating: true };
  panel._alertDetailsDialog = dialog;
  panel._alerts.alerts = [];
  panel._render = () => {};
  panel._closeAlertDetailsDialog = () => assert.fail("result is still being fetched");
  refreshOverviewData.call(panel);
  assert.equal(panel._alertDetailsDialog, dialog);
});

test("reevaluation does not overwrite another dialog opened while awaiting the result", async () => {
  const panel = tablePanel();
  const row = panel._tableRows("overview")[0];
  let finish;
  panel._hass.callWS = () => new Promise((resolve) => { finish = resolve; });
  panel._refreshUiState = panel._refreshOverviewData = () => {};
  panel._refreshAlerts = async () => {};
  const original = { alertId: row.id, innerHTML: "original" };
  panel._alertDetailsDialog = original;
  const pending = panel._handleMenuSelected({
    composedPath: () => [{ dataset: { alertDetailsMenu: "", alertId: row.id } }],
    detail: { item: { value: "reevaluate" } },
  });
  const replacement = { alertId: "another-alert", innerHTML: "another dialog" };
  panel._alertDetailsDialog = replacement;
  finish({ present: true });
  await pending;
  assert.equal(panel._alertDetailsDialog, replacement);
  assert.equal(replacement.innerHTML, "another dialog");
  assert.equal(original.reevaluating, false);
  assert.equal(replacement.notice, undefined);
  assert.equal(panel._notice, null);
});

test("clear history stays disabled after returning to an empty history tab", () => {
  const panel = tablePanel();
  const button = { dataset: { action: "clear-history" }, disabled: true };
  mountActivityPage(panel, "history");
  panel.shadowRoot.querySelectorAll = () => [button];
  panel._updateConfigurationSaveButton = panel._decorateActionIcons = () => {};
  panel._history.events = [];
  panel._busy = false;
  panel._activeTab = "settings";
  panel._refreshUiState();
  panel._activeTab = "history";
  panel._refreshHistoryData();
  assert.equal(button.disabled, true);
  panel._refreshUiState();
  assert.equal(button.disabled, true);
  panel._history.events = [{ event_id: "one" }];
  panel._refreshHistoryData();
  assert.equal(button.disabled, false);
  panel._busy = true;
  panel._refreshHistoryData();
  assert.equal(button.disabled, true);
  panel._busy = false;
  panel._history.events = [];
  panel._refreshHistoryData();
  assert.equal(button.disabled, true);
});


test("configuration rows stay grouped and responsive on mobile", () => {
  const Panel = customElements.get("alert-manager-panel");
  const styles = compactCss(new Panel()._styles());
  const mobile = styles.slice(styles.indexOf("@media(max-width:700px)"));
  assert.match(mobile, /\.pack-map-row\.pack-number-row\{grid-template-columns:minmax\(0,1fr\) auto/);
  assert.match(mobile, /\.pack-settings-row>\.pack-settings-values\{grid-row:2/);
  assert.match(mobile, /\.pack-settings-row>\.pack-settings-values:not\(\[hidden\]\)\{display:flex;flex-wrap:wrap;gap:10px 4px/);
  assert.match(mobile, /\.pack-settings-row \.pack-setting-field\{flex:0 0 auto;width:max-content/);
  assert.match(mobile, /\.pack-settings-row \.pack-setting-field:not\(\.pack-duration-setting\)>\.field-label\{white-space:nowrap/);
  assert.match(mobile, /\.pack-settings-row \.pack-setting-field>ha-input\{width:0;min-width:100%/);
  assert.match(mobile, /\.pack-settings-row \.pack-duration-setting\{width:188px/);
  assert.match(mobile, /\.pack-settings-row\{padding-inline:8px/);
  assert.match(styles, /\.notification-exception,\.pack-map-row,\.delay-row,\.rule-value-row,\.ignored-reference-chips>:last-child\{scroll-margin-block:12px/);
  assert.match(mobile, /\.pack-settings-row>\.configuration-remove\{grid-column:3;grid-row:1;align-self:end;margin:0 0 4px/);
  assert.match(styles, /@container\(min-width:420px\)/);
  assert.doesNotMatch(mobile, /\.notification-exception-grid[^{}]*\{[^}]*grid-template-columns:1fr/);
  assert.match(styles, /\.notification-profile-fields,\.notification-exception-grid\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(mobile, /\.pack-settings-row>\.pack-target-field\{grid-column:1;?\}/);

  assert.match(mobile, /\.pack-number-row\{[^}]*border:1px solid var\(--divider-color\)/);
  assert.match(styles, /\.pack-number-row ha-input::part\(wa-hint\),\.pack-settings-row ha-input::part\(wa-hint\)\{min-height:0;?\}/);
  assert.doesNotMatch(mobile, /ha-input::part\(wa-hint\)[^{]*\{[^}]*(?:display:none|[;{]height:0;)/);

  assert.match(styles, /\.pack-map-row\{[^}]*grid-template-columns:minmax\(180px,1fr\) minmax\(120px,180px\) auto/);
  assert.match(styles, /\.delay-row\{[^}]*border:1px solid var\(--divider-color,#ddd\)/);
  assert.match(styles, /\.battery-threshold-row\{[^}]*grid-template-columns:minmax\(0,1fr\) 100px auto/);
  assert.match(styles, /\.pack-number-row\{grid-template-columns:minmax\(0,1fr\) 100px auto/);
  assert.doesNotMatch(styles, /\.pack-settings-row \.pack-setting-field:not\(\.pack-duration-setting\)\{grid-column:/);
  assert.match(styles, /\.pack-settings-row \.pack-setting-field>\.field-label\{min-height:2.6em/);
  assert.match(styles, /\.pack-settings-row \.pack-setting-field>ha-input\{width:188px;max-width:100%/);
});


for (const kind of ["automatic", "settings", "notification"]) {
  test(`${kind} drawer displays errors locally and discards them on close`, () => {
    const panel = tablePanel();
    const container = { innerHTML: "" };
    panel._configurationDrawer = { kind };
    panel.shadowRoot.querySelector = (selector) => selector === ".configuration-drawer"
      ? { querySelector: () => container } : null;
    panel._notice = { kind: "error", text: "Invalid <value>" };
    panel._refreshUiState();
    assert.match(container.innerHTML, /alert-type="error"/);
    assert.match(container.innerHTML, /Invalid &lt;value&gt;/);
    assert.doesNotMatch(panel._pageMessagesContent(), /Invalid/);
    panel._configurationDrawer = null;
    assert.equal(panel._notice, null);
    assert.doesNotMatch(panel._pageMessagesContent(), /Invalid/);
  });
}

for (const temporary of [false, true]) {
  test(`acknowledgement errors stay in the active dialog (temporary=${temporary})`, async () => {
    const panel = tablePanel();
    const row = panel._tableRows("overview")[0];
    const details = { innerHTML: "", alertId: row.id, querySelector: () => container };
    const container = { innerHTML: "" };
    panel._alertDetailsDialog = details;
    if (temporary) panel._timedAcknowledgementDialog = {};
    panel._hass.callService = panel._hass.callWS = async () => { throw new Error("Ack failed"); };
    panel._refreshOverviewData = () => {};
    assert.equal(await panel._updateAlertAcknowledgement("acknowledge", row.id, temporary ? 900 : null), false);
    assert.equal(panel._notice.kind, "error");
    assert.doesNotMatch(panel._pageMessagesContent(), /Une erreur inattendue/);
    if (temporary) {
      assert.equal(details.notice, undefined);
      assert.equal(container.innerHTML, "");
      panel._timedAcknowledgementDialog = null;
    } else assert.match(container.innerHTML, /Une erreur inattendue/);
    panel._alertDetailsDialog = null;
    assert.equal(panel._notice, null);
  });
}

test("backup restoration failure keeps the confirmation open with its error", async () => {
  const panel = tablePanel();
  const container = { innerHTML: "" };
  panel._backupRestoreCandidate = { id: "backup-1" };
  panel.shadowRoot.querySelector = (selector) => selector === "#config-backup-restore-dialog"
    ? { querySelector: () => container } : null;
  panel._hass.callWS = async () => { throw new Error("Restore failed"); };
  await panel._handleClick(actionEvent("confirm-config-backup-restore", null, { backupId: "backup-1" }));
  assert.equal(panel._backupRestoreCandidate.id, "backup-1");
  assert.match(container.innerHTML, /Une erreur inattendue/);
  assert.doesNotMatch(panel._pageMessagesContent(), /Une erreur inattendue/);
  panel._backupRestoreCandidate = null;
  assert.equal(panel._notice, null);
});

for (const mode of ["visual", "yaml"]) {
  test(`rule deletion failure stays in the ${mode} editor`, async () => {
    const panel = tablePanel();
    const rule = { id: "rule-1", name: "Rule" };
    panel._config.rules = [rule];
    panel._editingRule = rule;
    panel._ruleEditorMode = mode;
    panel._refreshRuleEditor = () => {};
    panel._hass.callWS = async () => { throw new Error("Delete failed"); };
    const previousConfirm = panel._confirmAction;
    panel._confirmAction = () => true;
    try { await panel._deleteRule(rule.id); }
    finally { panel._confirmAction = previousConfirm; }
    assert.equal(panel._editingRule, rule);
    assert.equal(mode === "yaml" ? panel._ruleYamlError : panel._ruleEditorError, panel._t("errors.unknown"));
    assert.equal(panel._notice, null);
    assert.doesNotMatch(panel._pageMessagesContent(), /Une erreur inattendue/);
  });
}


test("invalid rule duration is reported in the editor without a page error", () => {
  const panel = tablePanel();
  panel._editingRule = { id: "rule-1" };
  panel._captureRuleDraft = () => {};
  panel._refreshRuleEditor = () => {};
  const field = {
    value: { seconds: -1 }, required: true,
    dataset: { durationMin: "0", durationMax: "60" },
  };
  const form = { id: "rule-form", querySelectorAll: (selector) => selector === "[data-duration-value]" ? [field] : [] };
  assert.equal(panel._reportFormValidity(form), false);
  assert.equal(panel._ruleEditorError, panel._t("errors.duration_field_range"));
  assert.equal(panel._notice, null);
});

for (const outcome of ["success", "partial-failure", "request-failure"]) {
  test(`notification test feedback stays in the profile drawer: ${outcome}`, async () => {
    const panel = tablePanel();
    const container = { innerHTML: "" };
    panel._configurationDrawer = { kind: "notification", id: "profile-1" };
    panel.shadowRoot.querySelector = (selector) => selector === ".configuration-drawer"
      ? { querySelector: () => container } : null;
    const calls = [];
    panel._hass.callWS = async (message) => {
      calls.push(message);
      if (outcome === "request-failure") throw new Error("Test failed");
      return { success: outcome === "success", failed_targets: [{ entity_id: "notify.phone" }] };
    };
    panel._notificationProfileId = "profile-1";
    panel._settingsDraft = { notification_profiles: [{ id: "profile-1", enabled: true, targets: ["notify.phone"] }] };
    await handleNotificationProfileMenuSelection(panel, {
      detail: { item: { value: "test-notification-profile" } },
    });
    assert.deepEqual(calls, [{ type: "alert_manager/notifications/test", profile_id: "profile-1", expected_targets: ["notify.phone"] }]);
    const notice = panel._notice;
    assert.equal(notice.kind, outcome === "success" ? "success" : "error");
    assert.match(container.innerHTML, new RegExp(`alert-type="${notice.kind}"`));
    assert.ok(container.innerHTML.includes(notice.text));
    assert.ok(!panel._pageMessagesContent().includes(notice.text));
    panel._configurationDrawer = null;
    assert.equal(panel._notice, null);
    assert.ok(!panel._pageMessagesContent().includes(notice.text));
    panel._configurationDrawer = { kind: "notification", id: "profile-2" };
    panel._refreshUiState();
    assert.equal(container.innerHTML, "");
  });
}


test("history details delete only their occurrence and close only on success", async () => {
  const panel = tablePanel();
  const first = historyEvent();
  const second = { ...first, event_id: "another-occurrence" };
  panel._activeTab = "history";
  panel._history = { events: [first, second] };
  panel._selectedHistoryIds = new Set([second.event_id]);
  panel._render = () => {};
  const dialog = { alertKind: "history", alertId: first.event_id };
  panel._alertDetailsDialog = dialog;
  const markup = panel._renderAlertDetails("history", panel._tableRows("history", panel._history.events)[0]);
  assert.match(markup, /value="delete-history-detail" variant="danger"/);
  assert.doesNotMatch(markup, /value="(?:acknowledge|unacknowledge|reevaluate)"/);
  let closed = 0;
  panel._closeAlertDetailsDialog = () => {
    closed += 1;
    panel._alertDetailsDialog = null;
  };
  const event = {
    composedPath: () => [{ dataset: { alertDetailsMenu: "", alertId: first.event_id } }],
    detail: { value: "delete-history-detail" },
  };
  const calls = [];
  let result = null;
  panel._call = async (message, successText) => {
    calls.push(message);
    assert.equal(successText, "");
    return result;
  };
  const previousConfirm = panel._confirmAction;
  try {
    panel._confirmAction = () => false;
    await panel._handleAlertDetailsSelection(event);
    assert.equal(calls.length, 0);
    panel._confirmAction = () => true;
    await panel._handleAlertDetailsSelection(event);
    assert.equal(closed, 0);
    assert.equal(panel._alertDetailsDialog, dialog);
    assert.deepEqual(calls[0], {
      type: "alert_manager/history/delete", confirmed: true, event_ids: [first.event_id],
    });
    result = { events: [second] };
    await panel._handleAlertDetailsSelection(event);
    assert.equal(closed, 1);
    assert.equal(panel._alertDetailsDialog, null);
    assert.deepEqual(panel._history.events, [second]);
    assert.equal(panel._pageNotice.kind, "success");
    assert.match(panel._renderPageMessages(), /alert-type="success"/);
  } finally {
    panel._confirmAction = previousConfirm;
  }
});


for (const precision of [0, 1, 3]) {
  test(`numeric alert values use HA entity formatting with precision ${precision}`, () => {
    const panel = tablePanel();
    const state = panel._hass.states["sensor.rack"];
    state.entity_id = "sensor.rack";
    state.state = "35.67891";
    state.attributes = { unit_of_measurement: "°C" };
    panel._hass.entities["sensor.rack"].display_precision = precision;
    const calls = [];
    panel._hass.formatEntityState = (entity, value) => {
      assert.equal(entity, state);
      calls.push(value);
      return `${Number(value).toFixed(panel._hass.entities[entity.entity_id].display_precision).replace(".", ",")} °C`;
    };
    const alert = currentAlert({ value: 34.56789 });
    panel._alerts.alerts = [alert];
    const row = panel._tableRows("overview")[0];
    const expectedTrigger = `${(34.56789).toFixed(precision).replace(".", ",")} °C`;
    const expectedCurrent = `${(35.67891).toFixed(precision).replace(".", ",")} °C`;
    assert.equal(row.value, expectedTrigger);
    const details = panel._alertDetailsItems("overview", row);
    assert.equal(details.find(item => item.key === "trigger-value").value, expectedTrigger);
    assert.equal(details.find(item => item.key === "current-value").value, expectedCurrent);
    const event = historyEvent({ entity_id: "sensor.rack", trigger_value: 34.56789 });
    const historyRow = panel._tableRows("history", [event])[0];
    assert.equal(historyRow.value, expectedTrigger);
    assert.equal(panel._alertDetailsItems("history", historyRow)
      .find(item => item.key === "trigger-value").value, expectedTrigger);
    assert.deepEqual(calls, ["34.56789", "35.67891", "34.56789"]);
    assert.equal(row.rawValue, 34.56789);
    assert.equal(event.trigger_value, 34.56789);
    assert.equal(state.state, "35.67891");
    // A current unavailable state must not hide a historical numeric value.
    state.state = "unavailable";
    assert.equal(panel._tableRows("history", [event])[0].value, expectedTrigger);
  });
}

test("value formatting preserves historical units, missing entities and non-numeric values", () => {
  const panel = tablePanel();
  panel._hass.states["sensor.rack"].attributes = { unit_of_measurement: "°F" };
  panel._hass.formatEntityState = () => assert.fail("incompatible values must keep their original representation");
  assert.equal(panel._displayValue(34.56789, "°C", "sensor.rack"), "34.56789 °C");
  assert.equal(panel._displayValue(34.56789, "°C", "sensor.deleted"), "34.56789 °C");
  for (const [value, expected] of [[false, "false"], ["unavailable", "unavailable"], [null, "—"], ["", "—"], [[1, 2], "[1,2]"]]) {
    assert.equal(panel._displayValue(value, undefined, "sensor.rack"), expected);
  }
});


test("configuration drawers share pointer, keyboard and reset sizing with rules", () => {
  const panel = new (customElements.get("alert-manager-panel"))();
  const properties = new Map();
  panel.style = { setProperty: (key, value) => properties.set(key, value) };
  const handle = {
    closest: () => ({ getBoundingClientRect: () => ({ width: 600 }) }),
    classList: { add() {}, remove() {} },
  };
  const target = { closest: () => handle };
  const previousWidth = window.innerWidth;
  const previousAdd = document.addEventListener;
  const previousRemove = document.removeEventListener;
  const listeners = new Map();
  document.addEventListener = (name, callback) => listeners.set(name, callback);
  document.removeEventListener = (name) => listeners.delete(name);
  window.innerWidth = 1400;
  try {
    panel._startRuleEditorResize({ target, clientX: 800, preventDefault() {} });
    panel._resizeRuleEditor({ clientX: 700 });
    assert.equal(panel._ruleEditorWidth, 700);
    assert.equal(properties.get("--side-drawer-width"), "700px");
    panel._handleKeydown({ target, key: "ArrowLeft", preventDefault() {} });
    assert.equal(panel._ruleEditorWidth, 716);
    panel._handleKeydown({ target, key: "ArrowRight", preventDefault() {} });
    assert.equal(panel._ruleEditorWidth, 700);
    panel._resetRuleEditorWidth({ target, preventDefault() {} });
    assert.equal(properties.get("--side-drawer-width"), "560px");
    panel._setRuleEditorWidth(2000);
    assert.equal(properties.get("--side-drawer-width"), "800px");
    panel._stopRuleEditorResize();
    assert.equal(listeners.size, 0);
    assert.equal(panel._ruleEditorResize, null);
    window.innerWidth = 390;
    panel._startRuleEditorResize({ target, preventDefault() { assert.fail("mobile resize"); } });
    assert.equal(panel._ruleEditorResize, null);
  } finally {
    window.innerWidth = previousWidth;
    document.addEventListener = previousAdd;
    document.removeEventListener = previousRemove;
  }
});


test("configuration drawers overlay the same centered page at every desktop width", () => {
  const panel = new (customElements.get("alert-manager-panel"))();
  const styles = compactCss(panel._styles());
  assert.match(styles, /\.am-activity\{[^}]*max-width:1080px/);
  assert.match(styles, /ha-card\.side-drawer\{position:fixed;[^}]*width:var\(--side-drawer-width,560px\)/);
  assert.doesNotMatch(styles, /\.settings-page\.has-editor|--settings-page-left-offset|100cqi - 384px/);
  assert.match(styles, /\.settings-tabs\{display:grid/);
  assert.match(styles, /\.settings-tabs ha-button::part\(base\)\{[^}]*min-height:42px/);
});


test("all side drawers resize immediately while preserving the handle animation", () => {
  const panel = new (customElements.get("alert-manager-panel"))();
  const styles = compactCss(panel._styles());
  assert.match(styles, /ha-card\.side-drawer\{[^}]*transition:none/);
  assert.match(styles, /\.resize-indicator\{[^}]*transition:opacity 180ms ease-in-out,transform 180ms ease-in-out/);
});

for (const kind of ["active", "pending", "acknowledged", "history"]) {
  test(`history occurrence count and navigation from ${kind} details use stable identity`, async () => {
    const { refreshHistoryOccurrenceDetails, handleAlertTableAction } = await import("../frontend-src/components/alert-table.js");
    const panel = tablePanel();
    const first = historyEvent({ entity_id: "", id: "rule:template:" });
    panel._history = { events: [first,
      historyEvent({ event_id: "second", entity_id: "", id: first.id }),
      historyEvent({ event_id: "other-rule", entity_id: "", id: "rule:other:" }),
      historyEvent({ event_id: "other-pack", entity_id: "", id: "flapping:template:" }),
      historyEvent({ event_id: "other-entity", id: "rule:template:sensor.other" }),
    ] };
    const row = panel._nativeTableData("history", panel._tableRows("history", [first]))[0];
    assert.equal(row.source, undefined);
    assert.equal(row.alertId, first.id);
    row.status = kind === "history" ? "resolved" : kind;
    const dialog = { alertId: row.id, alertKind: kind === "history" ? kind : "overview", alertRow: row };
    panel._alertDetailsDialog = dialog;
    panel._hydrateAlertDetailTimestamps = () => {};
    refreshHistoryOccurrenceDetails.call(panel);
    assert.equal(dialog.historyOccurrenceCount, 2);
    assert.match(dialog.innerHTML, /data-action="open-alert-history"[^>]*>2<\/a>/);
    panel._tableState.history.search = "unrelated search";
    panel._tableState.history.filters.rule = ["unrelated name"];
    let closed = false;
    panel._closeAlertDetailsDialog = (callback) => { closed = true; panel._alertDetailsDialog = null; callback(); };
    panel._navigate = (path) => assert.equal(path, "/alert-manager/history");
    panel._render = () => {};
    panel._refreshHistory = async () => {};
    panel._historyStatisticsOpen = true;
    await handleAlertTableAction.call(panel, "open-alert-history", { dataset: { alertId: first.id } }, {});
    assert.equal(closed, true);
    assert.equal(panel._historyStatisticsOpen, false);
    assert.equal(panel._activeTab, "history");
    assert.equal(panel._filterPaneKind, "");
    assert.equal(panel._activityArchive, true);
    assert.equal(panel._filterCount("history"), 1);
    const rows = panel._tableRows("history", panel._history.events);
    assert.equal(panel._filteredTableRows("history", rows).length, 2);
    assert.match(panel._renderFilterPane("history", rows), /data-filter-value="rule:template:"/);
    panel._history.events = [];
    assert.deepEqual(panel._filteredTableRows("history", []), []);
    panel._alertDetailsDialog = dialog;
    refreshHistoryOccurrenceDetails.call(panel);
    assert.equal(dialog.historyOccurrenceCount, 0);
    assert.doesNotMatch(dialog.innerHTML, /history-occurrences|open-alert-history/);
  });
}

test("associated notification profile filters use history facts, including unmatched delivery counts", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._tableState.history.filters.profile = ["id:p1"];
  const rows = panel._tableRows("history", [
    historyEvent({ event_id: "matched", notifications: { alert: { count: 0, profiles: { p1: "Same" } } } }),
    historyEvent({ event_id: "resolved", notifications: { resolved: { count: 1, profiles: { p1: "Same" } } } }),
    historyEvent({ event_id: "other", notifications: { alert: { count: 2, profiles: { p2: "Same" } } } }),
    historyEvent({ event_id: "reminder", notifications: { reminder: { count: 1, profiles: { p1: "Same", p3: "Reminder only" } } } }),
    historyEvent({ event_id: "legacy" }),
  ]);
  assert.deepEqual(new Set(panel._filteredTableRows("history", rows).map((row) => row.id)), new Set(["matched", "resolved", "reminder"]));
  assert.equal(panel._filterCount("history"), 1);
  assert.match(panel._renderFilterPane("history", rows), /data-filter-value="id:p1"/);
  assert.match(panel._renderFilterPane("history", rows), /data-filter-value="id:p3"/);
  panel._resetTableFilters("history");
  assert.equal(panel._filteredTableRows("history", rows).length, 5);
});

test("statistics drilldown integrates with native history filtering and reset", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._tableState.history.filters.device = ["id:device-a"];
  panel._tableState.history.filters.activeFrom = "2026-09-01T12:00:00Z";
  panel._tableState.history.filters.activeTo = "2026-09-08T12:00:00Z";
  const rows = panel._tableRows("history", [
    historyEvent({ event_id: "included", device_id: "device-a", device_name: "Identical name", active_at: "2026-08-30T12:00:00Z", resolved_at: "2026-09-02T12:00:00Z" }),
    historyEvent({ event_id: "other-device", device_id: "device-b", device_name: "Identical name", active_at: "2026-08-30T12:00:00Z", resolved_at: "2026-09-02T12:00:00Z" }),
    historyEvent({ event_id: "outside", device_id: "device-a", active_at: "2026-08-30T12:00:00Z", resolved_at: "2026-08-31T12:00:00Z" }),
  ]);
  assert.deepEqual(panel._filteredTableRows("history", rows).map((row) => row.id), ["included"]);
  assert.equal(panel._filterCount("history"), 2);
  const pane = panel._renderFilterPane("history", rows);
  assert.match(pane, /data-filter-value="id:device-a"/);
  assert.match(pane, /data-table-date-range="active"/);
  assert.match(pane, /data-table-range-start="2026-09-01T12:00:00Z"/);
  panel._tableState.history.filters.activeFrom = "";
  panel._tableState.history.filters.activeTo = "";
  assert.equal(panel._filterCount("history"), 1);
  assert.equal(panel._filteredTableRows("history", rows).length, 2);
  panel._resetTableFilters("history");
  assert.equal(panel._tableState.history.filters.activeFrom, "");
  assert.equal(panel._filterCount("history"), 0);
  assert.equal(panel._filteredTableRows("history", rows).length, 3);
});

test("statistics, recent events and full history share the scrolling page", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._config = completeConfig();
  panel._packs = completePacks();
  panel._loading = false;
  panel._hass = { states: {} };
  panel._activeTab = "history";
  panel._historyLoaded = true;
  panel._historyStatisticsOpen = true;
  panel._render();
  const content = panel.shadowRoot.innerHTML.split("</style>")[1];
  assert.match(content, /<hass-tabs-subpage id="panel-shell" main-page><main>/);
  assert.match(content, /data-history-statistics-page/);
  assert.doesNotMatch(content, /hass-tabs-subpage-data-table|top-header/);
  panel._historyStatisticsOpen = false;
  panel._render();
  assert.match(panel.shadowRoot.innerHTML.split("</style>")[1], /data-activity="history"/);
  panel._activityArchive = true;
  panel._render();
  const archive = panel.shadowRoot.innerHTML.split("</style>")[1];
  assert.match(archive, /data-activity="history"/);
  assert.match(archive, /<ha-input-search/);
  assert.doesNotMatch(archive, /hass-tabs-subpage-data-table|am-wave/);
});

for (const [key, id] of [
  ["coherence_alert_enabled", "coherence-alert-enabled"],
  ["coherence_report_disabled_entities", "coherence-report-disabled-entities"],
]) {
  test(`${key} preserves its draft across renders and reloads saved state`, () => {
    const panel = new (customElements.get("alert-manager-panel"))();
    panel._config = completeConfig();
    panel._ensureSettingsDraft();
    assert.equal(panel._settingsDraft[key], false);
    for (const checked of [true, false]) {
      panel._handleChange({ target: { id, checked } });
      panel._ensureSettingsDraft();
      assert.equal(panel._settingsDraft[key], checked);
      assert.equal(Boolean(panel._config[key]), false);
      const control = settingsView(panel, "coherence").match(new RegExp(`<ha-switch id="${id}"[^>]*>`))[0];
      assert.equal(/ checked/.test(control), checked);
    }
    panel._config[key] = true;
    panel._resetSettingsDraft();
    panel._ensureSettingsDraft();
    assert.equal(panel._settingsDraft[key], true);
  });
}


test("returning from a dashboard can reopen the same alert or device deep link", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  panel._handledAlertDeepLink = "battery:sensor.test";
  panel._handledDashboardDeepLink = "?device=test";
  panel._stopRuleEditorResize = () => {};
  panel._cancelMoreInfoScrollRestore = () => {};
  panel._closeAlertDetailsDialog = () => {};
  panel.disconnectedCallback();
  assert.equal(panel._handledAlertDeepLink, null);
  assert.equal(panel._handledDashboardDeepLink, null);
});

test("non-admin panel has only read-only tabs and no alert or history mutation controls", async () => {
  const panel = tablePanel();
  panel._hass.user = { is_admin: false };
  panel._monitoringEnabled = false;
  assert.deepEqual(panel._tabs().map((tab) => tab.path), ["/alert-manager/overview", "/alert-manager/history"]);
  for (const path of ["settings", "rules", "coherence", "automatic"]) {
    assert.equal(panel._tabFromRoute({ prefix: "/alert-manager", path: `/${path}` }), "overview");
  }
  assert.equal(panel._tabFromRoute({ prefix: "/alert-manager", path: "/history" }), "history");
  const overview = panel._renderOverview();
  assert.doesNotMatch(overview, /\bselectable\b|bulk-acknowledge|bulk-unacknowledge|enable-monitoring/);
  assert.match(overview, /filter-summary-status/);
  const row = panel._tableRows("overview")[0];
  const details = panel._renderAlertDetails("overview", row);
  assert.doesNotMatch(details, /data-alert-details-menu|open-alert-rule|open-alert-device|data-action="more-info"/);
  assert.match(details, /data-detail-key="condition"/);
  assert.doesNotMatch(panel._renderHistory(), /clear-history|delete-history|\bselectable\b/);
  panel._historyConfig = { retention_limit: 0 };
  assert.doesNotMatch(panel._renderHistory(), /open-history-settings/);
  let calls = 0;
  panel._api.call = async () => { calls += 1; };
  for (const action of ["bulk-acknowledge", "bulk-unacknowledge", "clear-history", "enable-monitoring", "open-alert-coherence", "open-alert-rule"]) {
    const button = { dataset: { action }, closest() { return this; } };
    await panel._handleClick({ target: button });
  }
  await panel._handleMenuSelected({ detail: { value: "reevaluate" } });
  await panel._handleSubmit({ preventDefault() {}, target: { id: "settings-form" } });
  assert.equal(calls, 0);
});

test("non-admin bootstrap loads only public alerts, labels and translations, then history on demand", async () => {
  const panel = tablePanel();
  const alerts = panel._alerts;
  panel._config = null;
  panel._render = () => {};
  const calls = [];
  panel._hass = {
    user: { is_admin: false }, states: { "switch.alert_manager_main_monitoring": { state: "off" } },
    callWS: async (message) => {
      calls.push(message.type);
      if (message.type === "alert_manager/alerts/list") return alerts;
      if (message.type === "alert_manager/history/list") return { events: [], retention_limit: 0, enabled: false };
      if (message.type === "frontend/get_translations") return { resources: TRANSLATIONS[message.language] };
      if (message.type === "config/label_registry/list") return [];
      throw new Error(`Unexpected request: ${message.type}`);
    },
  };
  await panel._load();
  assert.equal(panel._notice, null);
  assert.deepEqual(panel._config, {});
  assert.equal(panel._monitoringEnabled, false);
  assert.equal(panel._configRecovery, null);
  assert.ok(panel._packs.some((pack) => pack.id === "battery"));
  assert.deepEqual(calls.filter((type) => type.startsWith("alert_manager/")), ["alert_manager/alerts/list"]);
  panel._activeTab = "history";
  await panel._refreshHistory();
  assert.equal(panel._historyConfig.retention_limit, 0);
  await panel._refreshCoherence();
  await panel._refreshNotificationStats();
  assert.deepEqual(calls.filter((type) => type.startsWith("alert_manager/")), ["alert_manager/alerts/list", "alert_manager/history/list"]);
});

test("non-admin sessions cannot restore an administrator cache or follow a private tab action", async () => {
  const admin = tablePanel();
  const connection = {};
  admin._hass.connection = connection;
  admin._rememberPanelState();
  const reader = tablePanel();
  reader._config = null;
  reader._hass = { connection, user: { is_admin: false } };
  assert.equal(reader._restorePanelState(), false);
  reader._activeTab = "overview";
  const button = { dataset: { action: "tab", tab: "settings" }, closest() { return this; } };
  await reader._handleClick({ target: button });
  assert.equal(reader._activeTab, "overview");
});


test("alert details group timeline and delivery facts without hiding data in any state", () => {
  const panel = tablePanel();
  const base = panel._tableRows("overview")[0];
  for (const status of ["active", "pending", "acknowledged", "resolved"]) {
    const kind = status === "resolved" ? "history" : "overview";
    const row = { ...base, status, notifications: { alert: { count: 0, profiles: {} }, resolved: { count: 1, profiles: { a: "Loïc" } } } };
    const markup = panel._renderAlertDetails(kind, row);
    assert.match(markup, /class="alert-details-timeline-heading">Chronologie/);
    assert.match(markup, /alert-details-identifier" data-detail-key="alert-id"/);
    assert.match(markup, /data-action="copy-alert-id"/);
    const timeline = markup.match(/<ha-card[^>]*data-alert-timeline>([\s\S]*?)<\/ha-card>/)[1];
    const technical = markup.match(/<ha-expansion-panel class="alert-details-technical"[^>]*>([\s\S]*?)<\/ha-expansion-panel>/)[1];
    assert.match(markup, /alert-details-introduction[\s\S]*data-detail-key="condition"[\s\S]*<ha-card/);
    assert.ok(markup.indexOf("</ha-card>") < markup.indexOf("<ha-expansion-panel"));
    assert.doesNotMatch(technical, /data-detail-key="condition"|data-event-type="detected"/);
    assert.match(technical, /class="alert-details-grid"[\s\S]*data-detail-key="entity-id"/);
    assert.match(technical, /data-detail-key="alert-id"/);
    assert.match(timeline, /data-event-type="detected"/);
    assert.doesNotMatch(timeline, /data-detail-key="(entity-id|alert-id)"/);
    assert.equal((markup.match(/data-alert-timeline/g) || []).length, 1);
    assert.doesNotMatch(markup, /alert-details-notification/);
    if (kind === "history") {
      assert.match(timeline, /Activation/);
      assert.match(timeline, /Notification de résolution/);
      assert.match(timeline, /Loïc/);
    }

  }
});

test("copying an alert ID is read-only and reports clipboard success or failure", async () => {
  const panel = tablePanel();
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const status = { textContent: "" };
  const button = { dataset: { alertId: "alert-id" }, parentElement: { querySelector: () => status } };
  assert.equal(canUsePanelAction(true, "copy-alert-id", "overview"), true);
  try {
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async (value) => assert.equal(value, "alert-id") } } });
    assert.equal(await handleAlertTableAction.call(panel, "copy-alert-id", button, {}), true);
    assert.equal(status.textContent, "Copié");
    navigator.clipboard.writeText = async () => { throw new Error("denied"); };
    await handleAlertTableAction.call(panel, "copy-alert-id", button, {});
    assert.match(status.textContent, /Copie impossible/);
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete globalThis.navigator;
  }
});


test("alert identifier toggles in place and history belongs to entity details", async () => {
  const panel = tablePanel();
  const row = panel._tableRows("overview")[0];
  panel._alertDetailsDialog = { alertId: row.id, historyOccurrenceCount: 4 };
  const markup = panel._renderAlertDetails("overview", row);
  assert.match(markup, /data-action="toggle-alert-id" role="button" tabindex="0" aria-expanded="false"/);
  assert.match(markup, /alert-details-technical[\s\S]*data-detail-key="history-occurrences"[\s\S]*data-action="open-alert-history"/);
  assert.equal(canUsePanelAction(true, "toggle-alert-id", "overview"), true);
  let expanded = "false";
  const control = { getAttribute: () => expanded, setAttribute: (name, value) => { assert.equal(name, "aria-expanded"); expanded = value; } };
  await handleAlertTableAction.call(panel, "toggle-alert-id", control, {});
  assert.equal(expanded, "true");
  await handleAlertTableAction.call(panel, "toggle-alert-id", control, {});
  assert.equal(expanded, "false");
});


test("notification details separate reminders and retain legacy activation totals", () => {
  const panel = tablePanel();
  const row = panel._tableRows("overview")[0];
  row.notifications = { alert: { count: 7, profiles: { a: "Initial" }, last_sent: "2026-09-10T10:00:00+00:00" } };
  let items = panel._alertDetailsItems("history", row);
  assert.equal(items.find((item) => item.key === "notifications-alert").value, "7 envoyée(s)");
  assert.equal(items.find((item) => item.key === "notifications-reminder").value, "0 envoyée(s)");
  assert.equal(items.find((item) => item.key === "notification-profiles-reminder").value, "—");
  assert.equal(items.find((item) => item.key === "notification-last-reminder").value, "—");
  row.notifications.reminder = { count: 2, profiles: { b: "Reminder only" }, last_sent: "2026-09-10T11:00:00+00:00" };
  items = panel._alertDetailsItems("history", row);
  assert.equal(items.find((item) => item.key === "notification-profiles-alert").value, "Initial");
  assert.equal(items.find((item) => item.key === "notification-profiles-reminder").value, "Reminder only");
  assert.equal(items.find((item) => item.key === "notifications-reminder").value, "2 envoyée(s)");
  const markup = panel._renderAlertDetails("history", row);
  assert.equal((markup.match(/data-alert-timeline/g) || []).length, 1);
  assert.match(markup, /data-event-type="reminder"[\s\S]*2 envoyée\(s\) · Reminder only/);
  assert.doesNotMatch(markup, /Activation et rappels/);
});


test("flapping details expose bounded evidence in live and historical alerts", () => {
  const panel = tablePanel();
  const base = panel._tableRows("overview")[0];
  const timestamps = [1789049252, 1789049915, 1789050694];
  for (const kind of ["overview", "history"]) {
    const row = { ...base, value: "3", source: { type: "flapping", condition_params: {
      count: 3, threshold: 5, occurrences: timestamps,
    } } };
    const items = panel._alertDetailsItems(kind, row);
    assert.equal(items.find((item) => item.key === "trigger-value").label, "Occurrences");
    assert.equal(items.find((item) => item.key === "trigger-value").value, "3 / 5");
    const markup = panel._renderAlertDetails(kind, row);
    assert.match(markup, /data-event-type="flapping"/);
    for (const timestamp of timestamps) {
      assert.ok(markup.includes(`data-timestamp="${new Date(timestamp * 1000).toISOString()}"`));
    }
    row.source.condition_params = {};
    const legacy = panel._renderAlertDetails(kind, row);
    assert.match(legacy, /Horaires non disponibles/);
    assert.doesNotMatch(legacy, /class="alert-details-occurrences"/);
    assert.equal(panel._alertDetailsItems(kind, row).find((item) => item.key === "trigger-value").value, "3");
    row.source.type = "unavailable";
    assert.equal(panel._alertDetailsItems(kind, row).find((item) => item.key === "trigger-value").label, "Valeur de déclenchement");
    assert.doesNotMatch(panel._renderAlertDetails(kind, row), /Horaires non disponibles/);
  }
});

test("flapping evidence shares the always-visible timeline and is retained on refresh", () => {
  const panel = tablePanel();
  const base = panel._tableRows("overview")[0];
  const dates = [new Date(2026, 8, 10, 23, 58, 32), new Date(2026, 8, 10, 23, 59, 35),
    ...Array.from({ length: 10 }, (_, index) => new Date(2026, 8, 11, 0, index + 1, 36))];
  const row = { ...base, source: { type: "flapping", condition_params: {
    count: 3, threshold: 3, occurrences: dates.map(date => date.getTime() / 1000),
  } } };
  for (const kind of ["overview", "history"]) {
    const item = panel._alertDetailsItems(kind, row).find(item => item.key === "flapping-occurrences");
    assert.deepEqual(item.groups.map(group => group.timestamps.length), [2, 10]);
    assert.equal(item.groups[0].timestamps[0].value, "23:58:32");
    const markup = panel._renderAlertDetails(kind, row);
    assert.match(markup, /Occurrence d’instabilité/);
    assert.match(markup, /data-alert-timeline[\s\S]*<\/ha-card>\s*<ha-expansion-panel class="alert-details-technical"/);
    assert.equal((markup.match(/<ha-expansion-panel/g) || []).length, 1);
    assert.equal((markup.match(/data-event-type="flapping"/g) || []).length, dates.length);
    assert.ok(markup.indexOf("data-alert-timeline") < markup.indexOf('class="alert-details-timeline-heading">Chronologie'));
  }
  panel._alertDetailsDialog = { alertId: row.id, querySelector: () => ({ expanded: true }) };
  assert.match(panel._renderAlertDetails("overview", row), /<ha-card[^>]*data-alert-timeline>/);
  panel._alertDetailsDialog.alertId = "another-alert";
  assert.match(panel._renderAlertDetails("overview", row), /<ha-card[^>]*data-alert-timeline>/);
});


test("page save feedback remains on the page while a configuration drawer has its own notice", () => {
  const panel = tablePanel();
  panel._configurationDrawer = { kind: "automatic", notice: { kind: "error", text: "Drawer error" } };
  panel._pageNotice = { kind: "success", text: "Page saved" };
  assert.match(panel._pageMessagesContent(), /Page saved/);
  assert.doesNotMatch(panel._pageMessagesContent(), /Drawer error/);
  assert.equal(panel._notice.text, "Drawer error");
});


test("pack exception headers retain the card background and use native centered deletion", () => {
  const styles = compactCss(readFileSync(new URL("../frontend-src/styles/settings-styles.js", import.meta.url), "utf8"));
  assert.match(styles, /\.automatic-exception>ha-expansion-panel::part\(summary\)\{[^}]*background:var\(--card-background-color\)/);
  assert.match(styles, /\.automatic-exception-actions\{[^}]*align-items:center/);
  assert.doesNotMatch(styles, /\.automatic-exception>\.configuration-remove\{/);
});

test("alert states retain their native presentation in the table and details", () => {
  const panel = tablePanel();
  for (const [status, changes, expected] of [
    ["active", {}, "Alerte active"],
    ["pending", { active_since: null }, "Alerte à venir"],
    ["acknowledged", { acknowledged: true }, "Alerte acquittée"],
  ]) {
    panel._alerts.alerts = [];
    panel._alerts.pending = [];
    panel._alerts.acknowledge = [];
    panel._alerts[status === "active" ? "alerts" : status === "pending" ? "pending" : "acknowledge"] = [currentAlert(changes)];
    const row = panel._tableRows("overview")[0];
    assert.equal(row.status, status);
    assert.equal(row.statusLabel, expected);
    assert.match(panel._renderAlertDetails("overview", row), new RegExp(`alert-details-status-${status}`));
    const cell = panel._nativeStatusCell(row, "overview");
    assert.equal(cell.attributes["aria-label"], expected);
    assert.equal(cell.style.cssText.includes("--error-color"), status === "active");
  }
});

test("native table rows and the details header show the same type and status icons", () => {
  const panel = tablePanel();
  const check = (kind, row, icon, color) => {
    const [native] = panel._nativeTableData(kind, [row]);
    assert.equal(native.source, undefined);
    const cell = panel._nativeTableCell(kind, native, "status");
    assert.equal(cell.children[0].attributes.icon, `mdi:${icon}`);
    assert.ok(cell.style.cssText.includes(`color:var(--${color}-color`));
    const details = panel._renderAlertDetails(kind, row);
    assert.ok(details.includes(`--alert-icon-color:var(--${color}-color`));
    assert.match(details, new RegExp(`data-detail-status[^>]*>\\s*<ha-icon icon="mdi:${icon}"`));
  };
  for (const [type, icon, color] of [
    ["update_available", "update", "blue"], ["battery", "battery-low", "amber"],
    ["coherence", "check-network-outline", "red"], ["rule", "format-list-checks", "red"],
    ["constructor", "alert-circle", "red"],
  ]) {
    panel._alerts.alerts = [currentAlert({ type })];
    check("overview", panel._tableRows("overview")[0], icon, color);
  }
  const [, pending, acknowledged] = panel._tableRows("overview");
  check("overview", pending, "clock-outline", "orange");
  check("overview", acknowledged, "check-circle-outline", "blue");
  for (const acknowledged of [false, true]) {
    const [row] = panel._tableRows("history", [historyEvent({ type: "battery", acknowledged })]);
    check("history", row, "check-circle", "green");
  }
});

test("alert details show labels below status and history keeps frozen metadata", () => {
  const panel = tablePanel();
  panel._labels = [{ label_id: "saved", name: "Renamed", color: "blue" }];
  const source = { ...panel._alerts.alerts[0], labels: ["saved"] };
  panel._alerts.alerts = [source];
  const live = panel._tableRows("overview")[0];
  const markup = panel._renderAlertDetails("overview", live);
  assert.match(markup, /alert-details-status-label[\s\S]*alert-details-labels[\s\S]*Renamed/);
  const historical = { ...source, resolved_at: "2026-09-14T12:00:00Z",
    label_metadata: [{ id: "saved", name: "Original <name>", color: "red", icon: "mdi:home" }],
  };
  const metadata = panel._entityMetadata(historical, new Map());
  assert.deepEqual(metadata.labels, historical.label_metadata);
  const historyMarkup = panel._renderAlertDetails("history", { ...live, labels: metadata.labels });
  assert.match(historyMarkup, /Original &lt;name&gt;/);
  assert.match(historyMarkup, /color="red"/);
  assert.doesNotMatch(historyMarkup, /Renamed/);
});


test("historical label IDs never include present-day entity labels", async () => {
  const { alertLabelIds } = await import("../frontend-src/utils/alert-labels.js");
  const hass = { entities: { "sensor.test": { labels: ["today"] } } };
  const source = { entity_id: "sensor.test", labels: ["saved"], resolved_at: "2026-09-14" };
  assert.deepEqual(alertLabelIds(source, hass), ["saved"]);
  assert.deepEqual(alertLabelIds({ ...source, labels: [] }, hass), []);
  const panel = tablePanel();
  const row = panel._tableRows("overview")[0];
  assert.doesNotMatch(panel._renderAlertDetails("overview", { ...row, labels: [] }), /alert-details-labels/);
});

test("action decoration preserves authored icons and stays idempotent across refreshes", () => {
  const Panel = customElements.get("alert-manager-panel");
  const panel = new Panel();
  const buttons = Object.keys(ACTION_ICONS).flatMap((action) =>
    [null, "ha-icon", "ha-svg-icon"].map((tag) => {
      const button = fakeDomElement("ha-button");
      button.dataset.action = action;
      button.prepend = (icon) => button.children.unshift(icon);
      button.querySelector = (selector) => button.children.find((child) =>
        (selector.includes('[slot="start"]') && child.attributes.slot === "start") ||
        (selector.includes("[data-alert-manager-action-icon]") && "data-alert-manager-action-icon" in child.attributes));
      if (tag) {
        const icon = fakeDomElement(tag);
        icon.setAttribute("slot", "start");
        button.children.push(icon);
      }
      return button;
    }));
  panel.shadowRoot.querySelectorAll = (selector) => buttons.filter((button) =>
    selector === "ha-button[data-action]");
  for (let refresh = 0; refresh < 3; refresh++) panel._decorateActionIcons();
  for (const button of buttons) assert.equal(button.children.length, 1, button.dataset.action);
});

test("sequence headers keep their card background and expanded summaries stay hidden", () => {
  const styles = compactCss(readFileSync(new URL("../frontend-src/styles/rule-editor-styles.js", import.meta.url), "utf8"));
  assert.match(styles, /\.sequence-step::part\(summary\)\{background:var\(--card-background-color\)/);
  assert.match(styles, /\.sequence-step-summary\[hidden\]\{display:none/);
});

test("sequence details show recorded values and timestamps in an always-visible timeline", () => {
  const panel = tablePanel();
  const base = panel._tableRows("overview")[0];
  const row = { ...base, source: { source: "value_sequence", condition_params: {
    steps: [{ operator: "above", value: 100 }, { operator: "below", value: 10 }],
    evidence: [
      { step: 1, started_at: "2026-09-15T10:00:00+00:00", completed_at: "2026-09-15T10:00:30+00:00", seconds: 30, started_value: 120, completed_value: 150 },
      { step: 2, started_at: "2026-09-15T10:00:40+00:00", completed_at: "2026-09-15T10:01:00+00:00", seconds: 20, started_value: 0, completed_value: false },
    ],
  } } };
  for (const kind of ["overview", "history"]) {
    const markup = panel._renderAlertDetails(kind, row);
    assert.match(markup, /class="alert-details-timeline-heading">Chronologie/);
    assert.match(markup, /data-alert-timeline[\s\S]*<\/ha-card>\s*<ha-expansion-panel class="alert-details-technical"/);
    assert.equal((markup.match(/<ha-expansion-panel/g) || []).length, 1);
    for (const evidence of row.source.condition_params.evidence) {
      assert.ok(markup.includes(`data-timestamp="${evidence.started_at}"`));
      assert.ok(markup.includes(`class="alert-details-sequence-caption"><span>Valeur : ${evidence.started_value}</span>`));
      assert.ok(!markup.includes(`data-timestamp="${evidence.completed_at}"`));
    }
  }
  panel._alertDetailsDialog = { alertId: row.id, querySelector: () => ({ expanded: true }) };
  assert.match(panel._renderAlertDetails("overview", row), /<ha-card[^>]*data-alert-timeline>/);
  panel._alertDetailsDialog.alertId = "another";
  assert.match(panel._renderAlertDetails("overview", row), /<ha-card[^>]*data-alert-timeline>/);
  delete row.source.condition_params.evidence[0].started_value;
  row.source.condition_params.evidence[1].started_value = '<script>bad</script>';
  assert.match(panel._renderAlertDetails("history", row), /Valeur non disponible/);
  assert.doesNotMatch(panel._renderAlertDetails("history", row), /<script>/);
  row.source.condition_params.evidence = [];
  const legacy = panel._renderAlertDetails("history", row);
  assert.match(legacy, /data-alert-timeline/);
  assert.match(legacy, /Les étapes n’ont pas été enregistrées/);
});

test("pending sequences show progress and evidence without an activation countdown", () => {
  const panel = tablePanel();
  const source = { ...panel._tableRows("overview")[0].source,
    source: "value_sequence", due_at: null, condition_key: "rule.sequence_pending",
    condition_params: { count: 1, total: 2, next: 2,
      steps: [{ operator: "above", value: 100 }, { operator: "below", value: 10 }],
      evidence: [{ step: 1, started_at: "2026-09-15T10:00:00+00:00", completed_at: "2026-09-15T10:00:30+00:00", seconds: 30, started_value: 120, completed_value: 150 }],
    },
  };
  panel._alerts = { alerts: [], acknowledge: [], pending: [source] };
  const row = panel._tableRows("overview")[0];
  assert.equal(row.sequenceProgress, "1/2 étapes validées");
  assert.match(row.condition, /en attente de l’étape 2/);
  const markup = panel._renderAlertDetails("overview", row);
  assert.doesNotMatch(markup, /Progression de la séquence|data-detail-key="remaining"|data-event-type="detected"/);
  assert.match(markup, /data-alert-timeline/);
  assert.doesNotMatch(markup, /data-due=/);
  const timeline = panel._nativeTimelineCell(row);
  assert.equal(timeline.children[1].textContent, "1/2 étapes validées");
  assert.equal(timeline.children[1].dataset.due, undefined);
});

test("unified timeline orders lifecycle and profile sends and summarizes reminders without times", () => {
  const panel = tablePanel();
  const base = panel._tableRows("overview")[0];
  const row = { ...base, detected: "2026-09-15T10:00:00Z", activated: "2026-09-15T10:01:00Z",
    resolved: "2026-09-15T10:10:00Z", notifications: {
      alert: { count: 2, profiles: { a: "Renamed", b: "Mobile" }, last_sent: "2026-09-15T10:03:00Z", events: [
        { sent_at: "2026-09-15T10:03:00Z", profile_name: "Mobile" },
        { sent_at: "2026-09-15T10:02:00Z", profile_name: "Original <name>" },
      ] },
      reminder: { count: 12, profiles: { a: "Maison", b: "Mobile" }, last_sent: "2026-09-15T10:09:00Z" },
      resolved: { count: 1, profiles: { a: "Maison" }, last_sent: "2026-09-15T10:11:00Z", events: [
        { sent_at: "2026-09-15T10:11:00Z", profile_name: "Maison" },
      ] },
    } };
  const markup = panel._renderAlertDetails("history", row);
  assert.equal((markup.match(/data-alert-timeline/g) || []).length, 1);
  const entries = [...markup.matchAll(/<li class="alert-details-sequence-step"[\s\S]*?<\/li>/g)].map(match => match[0]);
  assert.deepEqual(entries.map(entry => entry.match(/data-event-type="([^"]+)"/)[1]),
    ["detected", "activated", "notification-alert", "notification-alert", "resolved", "notification-resolved", "reminder"]);
  assert.match(entries[2], /Original &lt;name&gt;/);
  assert.doesNotMatch(markup, /Renamed/);
  assert.match(entries.at(-1), /12 envoyée\(s\) · Maison, Mobile/);
  assert.doesNotMatch(entries.at(-1), /data-timestamp|10:09/);
  assert.match(panel._renderAlertDetails("overview", { ...row, activated: row.detected }), /data-event-type="detected"/);
});

test("sequence timeline shows steps before activation without redundant detection", () => {
  const panel = tablePanel();
  const base = panel._tableRows("overview")[0];
  const at = "2026-09-15T12:31:15Z";
  const row = { ...base, value: "3", detected: at, activated: at, lastOccurrence: at, resolved: "2026-09-15T12:32:15Z",
    source: { source: "value_sequence", condition_params: {
      steps: [{ operator: "equals", value: 3 }],
      evidence: [{ step: 1, started_at: at, started_value: 0, seconds: 0 }],
    } } };
  panel._alertDetailsDialog = { alertId: row.id, historyOccurrenceCount: 2 };
  for (const kind of ["overview", "history"]) {
    const html = panel._renderAlertDetails(kind, row);
    const [visible, technical] = html.split('<ha-expansion-panel class="alert-details-technical"');
    assert.match(technical, /data-detail-key="history-occurrences"[\s\S]*data-action="open-alert-history"/);
    assert.doesNotMatch(technical, /trigger-value|Valeur de déclenchement/);
    assert.doesNotMatch(visible, /Dernière transition|history-occurrences/);
    const events = [...visible.matchAll(/<li class="alert-details-sequence-step"[\s\S]*?<\/li>/g)].map(match => match[0]);
    assert.match(events[0], /data-event-type="step"/);
    assert.match(events[0], /alert-details-sequence-value">Étape 1 terminée · égal à 3 · 0 s/);
    assert.match(events[0], /alert-details-sequence-caption"><span>Valeur : 0<\/span>/);
    assert.doesNotMatch(html, /data-event-type="detected"/);
    assert.match(events[1], /data-event-type="activated"/);
    assert.match(events[1], /alert-details-sequence-value">Activation</);
  }
  const transition = panel._renderAlertDetails("overview", { ...row, source: { source: "value_transition" } });
  assert.doesNotMatch(transition, /last_occurrence|Dernière transition/);
});


test("timeline places resolution reason and duration inline and shows recorded transition values", () => {
  const panel = tablePanel();
  const base = panel._tableRows("overview")[0];
  for (const source of ["value_transition", "attribute_transition", "transition"]) {
    const row = { ...base, value: "2", duration: 60, automaticResolution: true,
      resolved: "2026-09-15T12:32:15Z", lastOccurrence: "2026-09-15T12:31:15Z",
      source: { source, condition_params: { from_value: 0, to_value: 2 } } };
    const html = panel._renderAlertDetails("history", row);
    assert.match(html, /class="alert-details-timeline-heading">Chronologie · 1 min<\/h3>/);
    assert.match(html, /Valeur : 0 → 2/);
    assert.match(html, /data-event-type="resolved"[\s\S]*?sequence-value">Résolution<\/span>[\s\S]*?sequence-caption"><span>Expiration automatique<\/span>/);
    assert.doesNotMatch(html, /data-detail-key="(?:duration|resolution_reason|last_occurrence)"|Dernière transition/);
    const active = panel._renderAlertDetails("overview", row);
    assert.match(active, /class="alert-details-timeline-heading">Chronologie<\/h3>/);
    const legacy = panel._renderAlertDetails("history", { ...row, source: { source } });
    assert.match(legacy, /Valeur : 2<\/span>/);
    assert.doesNotMatch(legacy, /undefined|null/);
  }
});


test("timeline values retain recorded units for transitions and sequence steps", () => {
  const panel = tablePanel();
  const base = panel._tableRows("overview")[0];
  for (const kind of ["overview", "history"]) {
    for (const unit of ["°C", undefined]) {
      const suffix = unit ? ` ${unit}` : "";
      const row = { ...base, source: { source: "value_transition", unit,
        condition_params: { from_value: 0, to_value: 2 } } };
      const transition = panel._renderAlertDetails(kind, row);
      assert.ok(transition.includes(`Valeur : 0${suffix} → 2${suffix}`));
      const sequence = panel._renderAlertDetails(kind, { ...row, source: {
        source: "value_sequence", unit, condition_params: {
          evidence: [{ step: 1, started_value: 0 }, { step: 2, started_value: null }],
        },
      } });
      assert.ok(sequence.includes(`Valeur : 0${suffix}</span>`));
      assert.doesNotMatch(sequence, /undefined|null/);
    }
  }
  const styles = panel._styles().replace(/\s+/g, "");
  assert.match(styles, /\.alert-details-timeline-heading\{margin:0;padding:4px08px/);
  const timelineStyle = styles.match(/\.alert-details-sequence-timeline\{([^}]+)\}/)[1];
  assert.doesNotMatch(timelineStyle, /max-height|overflow-y:auto|overflow:auto/);
});


test("timeline deadlines belong to lifecycle captions and unlimited acknowledgement stays silent", () => {
  const panel = tablePanel();
  const base = panel._tableRows("overview")[0];
  const row = { ...base, status: "acknowledged", acknowledged: true,
    acknowledgedAt: "2026-09-15T12:30:00Z", acknowledgedBy: "Loïc",
    acknowledgedUntil: "2026-09-15T13:30:00Z", expiresAt: "2026-09-15T14:30:00Z" };
  const markup = panel._renderAlertDetails("overview", row);
  const entries = [...markup.matchAll(/<li class="alert-details-sequence-step"[\s\S]*?<\/li>/g)].map(match => match[0]);
  assert.match(entries.find(entry => entry.includes('data-event-type="activated"')), /Résolution automatique prévue à/);
  const acknowledged = entries.find(entry => entry.includes('data-event-type="acknowledged"'));
  assert.match(acknowledged, /Jusqu’à/);
  assert.match(acknowledged, /Loïc/);
  assert.doesNotMatch(markup, /alert-details-list|data-detail-key="expires"|data-detail-key="acknowledged-until"/);
  assert.doesNotMatch(panel._renderAlertDetails("overview", { ...row, acknowledgedUntil: null }), /Jusqu’à|illimitée/);
  assert.doesNotMatch(panel._renderAlertDetails("history", row), /Résolution automatique prévue à|Jusqu’à/);
});


test("pending step countdown distinguishes holds, exit limits and between windows", async () => {
  const { sequenceCountdown, updateCountdowns } = await import("../frontend-src/utils/formatting.js");
  const panel = tablePanel();
  const originalNow = Date.now;
  const start = "2026-09-15T10:00:00Z";
  try {
    Date.now = () => Date.parse(start) + 36000;
    assert.equal(sequenceCountdown.call(panel, start, "at_least", 120, 0), "Maintien restant : 1 min 24 s");
    assert.equal(sequenceCountdown.call(panel, start, "less_than", 120, 0), "Limite dans : 1 min 24 s");
    assert.equal(sequenceCountdown.call(panel, start, "between", 60, 120), "Durée minimale dans : 24 s");
    Date.now = () => Date.parse(start) + 72000;
    assert.equal(sequenceCountdown.call(panel, start, "between", 60, 120), "Limite dans : 48 s");
    Date.now = () => Date.parse(start) + 120000;
    assert.equal(sequenceCountdown.call(panel, start, "less_than", 120, 0), "Limite dépassée");
    assert.equal(sequenceCountdown.call(panel, start, "between", 60, 120), "Limite dans : 0 s");
    const node = { dataset: { startedAt: start, mode: "between", minimum: "60", maximum: "120" }, textContent: "" };
    const context = { _monitoringEnabled: true, _refreshStartupBanner() {},
      _t: panel._t.bind(panel), _durationText: panel._durationText.bind(panel),
      shadowRoot: { querySelectorAll: selector => selector === "[data-sequence-countdown]" ? [node] : [] } };
    Date.now = () => Date.parse(start) + 121000;
    updateCountdowns.call(context);
    assert.equal(node.textContent, "Limite dépassée");
    context._monitoringEnabled = false;
    node.textContent = "paused";
    updateCountdowns.call(context);
    assert.equal(node.textContent, "paused");
    const row = { ...panel._tableRows("overview")[0], status: "pending", sequenceProgress: "0/2", source: {
      source: "value_sequence", unit: "W", condition_params: { steps: [{ operator: "equals", value: 0, duration: 120, duration_mode: "less_than" }], evidence: [],
        current_step: { step: 1, started_at: start, started_value: 0 } },
    } };
    const html = panel._renderAlertDetails("overview", row);
    assert.match(html, /data-event-type="step-pending"/);
    assert.match(html, /Étape 1 en cours/);
    assert.match(html, /Valeur : 0 W/);
    assert.match(html, /Valeur : 0 W<\/span> · <span data-sequence-countdown[^>]*>Limite dépassée<\/span><\/div>/);
    assert.doesNotMatch(html, /data-due=|data-event-type="detected"/);
    assert.doesNotMatch(panel._renderAlertDetails("history", row), /step-pending|data-sequence-countdown/);
  } finally { Date.now = originalNow; }
});

test("acknowledgement history shows retained actions in live and resolved timelines", () => {
  const panel = tablePanel();
  const base = panel._tableRows("overview")[0];
  const row = { ...base, acknowledged: false, acknowledgementHistory: [
    { action: "acknowledged", at: "2026-09-15T12:01:00Z", by: "Loïc <admin>" },
    { action: "unacknowledged", at: "2026-09-15T12:02:00Z", by: "Loïc" },
    { action: "acknowledged", at: "2026-09-15T12:03:00Z", by: "Loïc" },
    { action: "unacknowledged", at: "2026-09-15T12:04:00Z", expired: true },
  ] };
  for (const kind of ["overview", "history"]) {
    const markup = panel._renderAlertDetails(kind, row);
    assert.equal((markup.match(/data-event-type="acknowledged"/g) || []).length, 2);
    assert.equal((markup.match(/data-event-type="unacknowledged"/g) || []).length, 2);
    assert.match(markup, /<span class="alert-details-sequence-value">Désacquitté<\/span>/);
    assert.match(markup, /Désacquitté automatiquement/);
    assert.match(markup, /Loïc &lt;admin&gt;/);
    assert.doesNotMatch(markup, /data-detail-key="unacknowledged"/);
  }
  const active = panel._renderAlertDetails("overview", { ...row, acknowledged: true,
    acknowledgementHistory: row.acknowledgementHistory.slice(0, 3),
    acknowledgedAt: "2026-09-15T12:03:00Z", acknowledgedUntil: "2026-09-15T13:03:00Z" });
  assert.equal((active.match(/data-event-type="acknowledged"/g) || []).length, 2);
  assert.equal((active.match(/Jusqu’à/g) || []).length, 1);
});

test("acknowledgement author is a native badge beside the timestamp with only the deadline below", () => {
  const panel = tablePanel();
  const base = panel._tableRows("overview")[0];
  for (const recorded of [false, true]) {
    const row = { ...base, status: "acknowledged", acknowledged: true,
      acknowledgedAt: "2026-09-15T12:30:00Z", acknowledgedBy: "Loïc <admin>",
      acknowledgedUntil: "2026-09-15T13:30:00Z",
      acknowledgementHistory: recorded ? [
        { action: "acknowledged", at: "2026-09-15T12:30:00Z", by: "Loïc <admin>" },
      ] : undefined,
    };
    const entry = (kind, data) => panel._renderAlertDetails(kind, data)
      .match(/<li class="alert-details-sequence-step" data-event-type="acknowledged">[\s\S]*?<\/li>/)[0];
    const timed = entry("overview", row);
    assert.match(timed, /<span class="alert-details-sequence-value">Acquitté<\/span>/);
    assert.equal((timed.match(/class="alert-details-sequence-caption"/g) || []).length, 1);
    assert.match(timed, /<div class="alert-details-sequence-caption">Jusqu’à [^<]+<\/div>/);
    assert.match(timed, /data-timestamp="2026-09-15T12:30:00Z"/);
    assert.match(timed, /class="alert-details-event-meta"><ha-user-badge[^>]+data-actor-name="Loïc &lt;admin&gt;"[^>]*>[\s\S]*?<\/ha-user-badge><span class="alert-details-timestamp"/);
    assert.doesNotMatch(timed, /\(Loïc/);
    for (const markup of [entry("overview", { ...row, acknowledgedUntil: null }), entry("history", row)]) {
      assert.match(markup, /Acquitté/);
      assert.doesNotMatch(markup, /alert-details-sequence-caption|Jusqu’à/);
    }
  }
});

test("unknown acknowledgement sources omit the actor and empty parentheses", () => {
  const panel = tablePanel();
  const base = panel._tableRows("overview")[0];
  for (const author of [undefined, null, "", "   "]) {
    for (const recorded of [false, true]) {
      const row = { ...base, acknowledged: true, acknowledgedAt: "2026-09-15T12:30:00Z", acknowledgedBy: author,
        acknowledgementHistory: recorded ? [
          { action: "acknowledged", at: "2026-09-15T12:30:00Z", by: author },
          { action: "unacknowledged", at: "2026-09-15T12:31:00Z", by: author },
        ] : undefined };
      const markup = panel._renderAlertDetails("overview", row);
      const entries = [...markup.matchAll(/<li class="alert-details-sequence-step" data-event-type="(?:acknowledged|unacknowledged)">[\s\S]*?<\/li>/g)].map(match => match[0]);
      assert.equal(entries.length, recorded ? 2 : 1);
      for (const entry of entries) {
        assert.match(entry, /<span class="alert-details-sequence-value">(?:Acquitté|Désacquitté)<\/span>/);
        assert.doesNotMatch(entry, /\(\)|Automatisation ou système|alert-details-sequence-caption/);
      }
    }
  }
});


test("identified automations and scripts use their own timestamp icon", () => {
  const panel = tablePanel();
  const base = panel._tableRows("overview")[0];
  for (const [actor_type, icon, label] of [["automation", "mdi:robot", "Automatisation"], ["script", "mdi:script-text-outline", "Script"]]) {
    for (const kind of ["overview", "history"]) {
      const markup = panel._renderAlertDetails(kind, { ...base, acknowledgementHistory: [
        { action: "acknowledged", at: "2026-09-15T12:00:00Z", actor_type },
        { action: "unacknowledged", at: "2026-09-15T12:01:00Z", actor_type },
      ] });
      assert.equal(markup.split(`icon="${icon}" title="${label}"`).length - 1, 2);
      assert.doesNotMatch(markup, /icon="mdi:account"/);
    }
  }
});

test("shared dates show time alone today and full dates on other local days", async () => {
  const { date } = await import("../frontend-src/utils/formatting.js");
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 34, 56);
  for (const language of ["fr", "en"]) {
    const context = { _language: language };
    assert.equal(date.call(context, today.toISOString()), new Intl.DateTimeFormat(language, { timeStyle: "medium" }).format(today));
    for (const offset of [-1, 1, -365]) {
      const other = new Date(today);
      other.setDate(other.getDate() + offset);
      assert.equal(date.call(context, other.toISOString()), new Intl.DateTimeFormat(language, { dateStyle: "short", timeStyle: "medium" }).format(other));
    }
    assert.equal(date.call(context, null), "—");
    assert.equal(date.call(context, "invalid"), "invalid");
  }
});


test("timeline user badges retain authenticated ids without guessing legacy identities", () => {
  const panel = tablePanel();
  const base = panel._tableRows("overview")[0];
  for (const kind of ["overview", "history"]) {
    const markup = panel._renderAlertDetails(kind, { ...base, acknowledgementHistory: [
      { action: "acknowledged", at: "2026-09-15T12:00:00Z", by: "Loïc <admin>", actor_user_id: "user-1" },
      { action: "unacknowledged", at: "2026-09-15T12:01:00Z", by: "Loïc <admin>" },
    ] });
    assert.equal((markup.match(/<ha-user-badge /g) || []).length, 2);
    assert.match(markup, /data-actor-user-id="user-1"/);
    assert.match(markup, /data-actor-user-id=""/);
    assert.match(markup, /title="Loïc &lt;admin&gt;" aria-label="Loïc &lt;admin&gt;"/);
    assert.doesNotMatch(markup, /<admin>|\(Loïc/);
  }
});

test("native badge hydration sets user identity and preserves timestamp mode toggles", () => {
  const panel = tablePanel();
  const badge = { dataset: { actorUserId: "user-1", actorName: "Loïc" } };
  const timestamp = {
    dataset: { timestamp: "2026-09-15T12:00:00Z", timestampMode: "absolute" },
    replaceChildren(node) { this.child = node; },
  };
  const root = { querySelector() { return null; }, querySelectorAll(selector) {
    if (selector === "ha-user-badge[data-timeline-user]") return [badge];
    if (selector === "[data-timestamp]") return [timestamp];
    return [];
  } };
  panel._hydrateAlertDetailTimestamps(root);
  assert.equal(badge.hass, panel._hass);
  assert.equal(badge.user.id, "user-1");
  assert.equal(badge.user.name, "Loïc");
  assert.equal(timestamp.child.tagName, "HA-ABSOLUTE-TIME");
  timestamp.dataset.timestampMode = "relative";
  panel._hydrateAlertDetailTimestamps(root);
  assert.equal(timestamp.child.tagName, "HA-RELATIVE-TIME");
  assert.equal(badge.user.id, "user-1");
  badge.dataset.actorUserId = "";
  panel._hydrateAlertDetailTimestamps(root);
  assert.equal(badge.user.id, "");
  assert.equal(badge.user.name, "Loïc");
});


test("combined delivery renders one explicit activation and recovery timeline entry", () => {
  const panel = tablePanel();
  const row = panel._tableRows("overview")[0];
  row.notifications = { alert: { count: 1, profiles: { a: "Mobile" }, last_sent: "2026-09-19T10:00:30+00:00",
    events: [{ sent_at: "2026-09-19T10:00:30+00:00", profile_name: "Mobile", profile_id: "a", kind: "started_resolved" }] } };
  const markup = panel._renderAlertDetails("history", row);
  assert.equal((markup.match(/Notification d’activation et de résolution envoyée/g) || []).length, 1);
  assert.equal((markup.match(/data-event-type="notification-resolved"/g) || []).length, 1);
  assert.doesNotMatch(markup, /data-event-type="notification-alert"/);
  assert.match(markup, /Mobile/);
});

for (const changes of [0, 1, 3]) {
  test(`overview catches up once after ${changes} revisions during initial load`, async () => {
    const panel = refreshTestPanel();
    panel._config = null;
    panel._render = () => {};
    let finishTranslations;
    panel._fetchTranslations = () => new Promise((resolve) => { finishTranslations = resolve; });
    let requests = 0;
    let revision = 0;
    const callWS = async ({ type }) => {
      if (type === "alert_manager/config/get") return completeConfig();
      if (type === "alert_manager/packs/list") return completePacks();
      if (type === "alert_manager/alerts/list") {
        requests++;
        return { active_count: revision, alerts: Array.from({ length: revision }, (_, id) => ({ id })) };
      }
      return [];
    };
    const update = () => {
      panel.hass = { locale: { language: "fr" }, callWS, states: {
        "sensor.alert_manager_main_active": { state: String(revision), attributes: { alerts_revision: revision } },
      } };
    };
    update();
    await refreshTurn();
    while (revision < changes) {
      revision++;
      update();
    }
    assert.equal(requests, 1);
    finishTranslations();
    await panel._loadPromise;
    await panel._alertsRefreshPromise;
    assert.equal(panel._notice, null);
    assert.equal(requests, changes ? 2 : 1);
    assert.equal(panel._alerts.alerts.length, changes);
  });
}

test("invalid or inaccessible preferences restore rule defaults during panel initialization", () => {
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

test("direct and keyboard additions keep removable chips and validation in the current settings page", async () => {
  const panel = new (customElements.get("alert-manager-panel"))();
  panel._config = completeConfig();
  openSettingsDrawer(panel, "coherence");
  const input = {
    id: "ignored-reference-input", value: "invalid reference", focus() { this.focused = true; },
    setAttribute(name, value) { this[name] = value; }, removeAttribute(name) { delete this[name]; },
  };
  const error = {};
  let chips = [];
  const list = {
    set innerHTML(markup) {
      chips = [...markup.matchAll(/data-ignored-reference="([^"]+)"/g)].map(([, reference]) => ({
        dataset: { ignoredReference: reference },
        addEventListener(type, callback) { this[type] = callback; },
      }));
    },
  };
  const controls = {
    "#ignored-reference-input": input, "#ignored-reference-error": error,
    "[data-ignored-reference-list]": list, "#settings-form": {},
    "#coherence-schedule": { value: "none" }, "#coherence-scan-esphome": { checked: true },
    "#pending-display-delay": { value: 15 }, "#history-limit": { value: 100 },
  };
  panel.shadowRoot.querySelector = (selector) => controls[selector] ?? null;
  panel.shadowRoot.querySelectorAll = (selector) => selector === "ha-input-chip[data-ignored-reference]" ? chips : [];
  panel._render = () => assert.fail("must not replace drawers");
  panel._reportFormValidity = () => true;
  let offline = true;
  panel._api.call = async (message) => {
    assert.equal(Object.hasOwn(message.config, "automatic"), false);
    if (offline) throw new Error("offline");
    return { ...panel._config, ...message.config };
  };
  assert.equal(await panel._saveSettings(), false);
  assert.equal(input.value, "invalid reference");
  assert.equal(input["aria-invalid"], "true");
  assert.equal(input.focused, true);
  assert.equal(error.textContent, panel._t("settings.coherence_ignored_entity_reference_validation"));
  const prefix = "sensor." + "a".repeat(160);
  const first = prefix + "1";
  const second = prefix + "2";
  input.value = first;
  assert.equal(await panel._saveSettings(), false);
  assert.equal(error.textContent, "");
  assert.equal(input.value, "");
  assert.equal(chips[0].title, first);
  assert.equal(panel._configurationDrawer.notice.kind, "error");
  offline = false;
  assert.equal(await panel._saveSettings(), true);
  assert.deepEqual(panel._config.coherence_ignored_entity_references, [first]);
  for (const key of ["Enter", ","]) {
    input.value = second;
    let prevented = false;
    panel._handleKeydown({ target: input, key, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.deepEqual(chips.map((chip) => chip.label), [first, second]);
  }
  chips[0].remove({ stopPropagation() {} });
  assert.deepEqual(chips.map((chip) => chip.label), [second]);
  assert.deepEqual(panel._settingsDraft.coherence_ignored_entity_references, [second]);
  assert.deepEqual(panel._config.coherence_ignored_entity_references, [first]);
});

test("mobile summaries omit missing values without hiding zero or pending countdowns", () => {
  const panel = new (customElements.get("alert-manager-panel"))();
  panel._config = completeConfig();
  panel._tableState.overview.columns = ["entity", "device", "value", "area", "rule", "timeline"];
  panel._nativeTableCell = (_kind, _row, column) => ({ device: "—", area: "", value: 0, rule: "Probe" })[column];
  panel._remaining = () => "1m";
  const row = { entityName: "Meter", status: "pending", due: "2026-01-01T10:00:00Z" };
  const [, secondary] = panel._nativeEntityCell(row, true, "overview").children;
  assert.deepEqual(secondary.children.map((node) => node.textContent ?? node), ["0", " · ", "Probe", " · ", "1m"]);
  assert.equal(secondary.children.at(-1).dataset.due, row.due);
  panel._tableState.overview.columns = ["entity", "device", "area"];
  assert.equal(panel._nativeEntityCell(row, true, "overview").children.length, 1);
  assert.equal(panel._nativeEntityCell(row, false, "overview").children.length, 1);
});

for (const language of ["fr", "en"]) {
  test(`translated monitoring explanations and save scopes are accessible in ${language}`, () => {
    const panel = new (customElements.get("alert-manager-panel"))();
    panel._language = language;
    panel._translations = TRANSLATIONS[language];
    panel._config = completeConfig();
    panel._ensureSettingsDraft();
    panel._ensureAutomaticDraft();
    const settings = settingsView(panel, "coherence");
    assert.doesNotMatch(settings, /save-configuration/);
    assert.ok(settings.includes(`data-action="save-settings" >${panel._t("buttons.save")}`));
    assert.match(settings, /aria-describedby="ignored-reference-error ignored-reference-help"/);
    assert.match(settings, /sensor\.temperature_salon/);
    assert.match(settings, /5c:02:72:ff:fe:d9:be:ec/);
    assert.doesNotMatch(settings, /toto\.plop/);
    const overview = panel._renderOverview();
    assert.ok(overview.includes(`aria-description="${panel._t("overview.summary_tracked_help")}"`));
    assert.match(overview, language === "fr" ? /Surveillances/ : /Monitored checks/);
    panel.clientWidth = 320;
    assert.deepEqual(panel._tabs().map(({ name }) => name), language === "fr"
      ? ["Alertes", "Historique", "Contrôle", "Règles", "Config."]
      : ["Alerts", "History", "Checks", "Rules", "Settings"]);
  });
}

test("long rule and profile names remain in destructive confirmation descriptions", async () => {
  const { handleNotificationProfileAction } = await import("../frontend-src/components/notification-profiles.js");
  const panel = new (customElements.get("alert-manager-panel"))();
  const name = "Long".repeat(55) + "<end>";
  panel._config = { ...completeConfig(), rules: [{ id: "one", name }] };
  panel._ensureSettingsDraft();
  panel._settingsDraft.notification_profiles = [{ id: "one", name }];
  const prompts = [];
  panel._confirmAction = async (prompt) => { prompts.push(prompt); return false; };
  panel._call = () => assert.fail("canceling must not delete");
  await panel._deleteRule("one");
  await handleNotificationProfileAction.call(panel, "delete-notification-profile", { dataset: { profileId: "one" } });
  assert.equal(prompts.length, 2);
  for (const prompt of prompts) {
    assert.equal(prompt.title, "Supprimer ?");
    assert.ok(prompt.message.includes(name));
    assert.match(prompt.message, /irréversible/);
  }
  assert.match(prompts[0].message, /règle/);
  assert.match(prompts[1].message, /profil/);
});

test("detail timelines keep their order and action permissions for live and historical rows", () => {
  const panel = new (customElements.get("alert-manager-panel"))();
  panel._config = { ...completeConfig(), rules: [{ id: "probe" }] };
  const at = "2026-01-01T10:00:00Z";
  const row = {
    id: "probe", rule: "Probe", customRule: true, ruleId: "probe", entityId: "sensor.probe", value: 0,
    detected: at, activated: at, resolved: at, duration: 60, status: "acknowledged", acknowledged: true,
    acknowledgedAt: at, acknowledgedUntil: at, notifications: {},
    source: { type: "rule", source: "value_sequence", condition_params: { evidence: [] } },
  };
  for (const kind of ["overview", "history"]) {
    let keys;
    for (const admin of [true, false]) {
      panel._hass = { user: { is_admin: admin }, states: { "sensor.probe": { state: "0" } } };
      const items = panel._alertDetailsItems(kind, row);
      const current = items.map((item) => item.key);
      if (keys) assert.deepEqual(current, keys);
      keys = current;
      assert.equal(Boolean(items.find((item) => item.key === "rule").action), admin);
      assert.equal(Boolean(items.find((item) => item.key === "entity-id").action), admin);
      assert.ok(keys.indexOf("acknowledged") < keys.indexOf("notifications-alert"));
      assert.ok(keys.indexOf("notifications-reminder") < keys.indexOf("sequence-steps"));
      assert.equal(keys.includes("notifications-resolved"), kind === "history");
      assert.equal(keys.includes("acknowledged-until"), kind === "overview");
      assert.equal(keys.at(-1), "alert-id");
    }
  }
});

test("main monitoring uses its registry identity and undo does not submit general settings", async () => {
  const panel = tablePanel();
  panel._activeTab = "settings";
  openSettingsDrawer(panel, "general");
  panel._settingsDraft.history_limit = "213";
  panel._alerts.entity_ids = { "switch.alert_manager_main_monitoring": "switch.renamed_monitoring" };
  const services = [];
  let toast;
  panel._api.call = () => assert.fail("not a settings save");
  panel._hass.callService = async (...args) => { services.push(args); };
  panel.dispatchEvent = (event) => { toast = event.detail; };
  assert.equal(await changeMonitoring(panel, "", false), true);
  assert.equal(panel._monitoringEnabled, false);
  assert.equal(toast.duration, 8000);
  assert.equal(await toast.action.action(), true);
  assert.equal(panel._monitoringEnabled, true);
  assert.equal(panel._settingsDraft.history_limit, "213");
  assert.deepEqual(services, ["turn_off", "turn_on"].map((service) =>
    ["switch", service, { entity_id: "switch.renamed_monitoring" }]));
  panel._hass.user.is_admin = false;
  assert.equal(await changeMonitoring(panel, "", false), false);
  assert.equal(services.length, 2);
});

test("returning to settings preserves a general draft and opening another drawer asks before discard", async () => {
  const panel = tablePanel();
  panel._render = panel._refreshTabData = () => {};
  panel._activeTab = "settings";
  openSettingsDrawer(panel, "general");
  const original = panel._configurationDrawer;
  panel._settingsDraft.pending_display_delay = 19;
  panel.route = { path: "/alert-manager/history" };
  assert.equal(panel._configurationDrawer, null);
  panel.route = { path: "/alert-manager/settings" };
  assert.equal(panel._configurationDrawer, original);
  let prompts = 0;
  panel._confirmAction = () => ++prompts === 2;
  const next = actionEvent("open-settings-configuration", null, { configurationId: "coherence" });
  await panel._handleClick(next);
  assert.equal(panel._configurationDrawer, original);
  assert.equal(panel._settingsDraft.pending_display_delay, 19);
  await panel._handleClick(next);
  assert.equal(prompts, 2);
  assert.equal(panel._configurationDrawer.id, "coherence");
  assert.equal(panel._settingsDraft.pending_display_delay, 10);
});

test("creating a manual backup refreshes only the list and is blocked during recovery", async () => {
  const panel = tablePanel();
  panel._activeTab = "settings";
  openSettingsDrawer(panel, "transfer");
  let calls = 0;
  let refreshes = 0;
  panel._refreshSettingsConfigurationDrawer = () => { refreshes++; };
  panel._call = async (request) => {
    calls++;
    assert.deepEqual(request, { type: "alert_manager/config/backups/create" });
    return { active: false, backups: [{ id: "created" }] };
  };
  await panel._handleClick(actionEvent("create-config-backup"));
  assert.equal(panel._configRecovery.backups[0].id, "created");
  assert.equal(panel._configurationDrawer.id, "transfer");
  panel._configRecovery.active = true;
  await panel._handleClick(actionEvent("create-config-backup"));
  assert.equal(calls, 1);
  assert.equal(refreshes, 1);
});
