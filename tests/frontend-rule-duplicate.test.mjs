import assert from "node:assert/strict";
import test from "node:test";

import { compactCss } from "./frontend-test-helpers.mjs";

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

  toggleAttribute(name, force) {
    this._attributes ??= new Set();
    if (force) this._attributes.add(name);
    else this._attributes.delete(name);
  }

  hasAttribute(name) {
    return this._attributes?.has(name) ?? false;
  }
};

globalThis.customElements = {
  _items: new Map(),
  define(name, value) { this._items.set(name, value); },
  get(name) { return this._items.get(name); },
};

globalThis.window = {
  localStorage: {
    getItem() { return null; },
    setItem() {},
  },
};

globalThis.document = {
  createElement(tagName) {
    return {
      tagName: tagName.toUpperCase(),
      style: {},
      setAttribute() {},
      append() {},
    };
  },
};

const { AlertManagerPanel } = await import("../frontend-src/alert-manager-panel.js");
const { hydrateRuleEditorMenu } = await import(
  "../frontend-src/components/rule-editor.js"
);

const rule = () => ({
  id: "rule-1",
  name: "Original",
  entity_ids: ["sensor.one"],
  enabled: true,
  source: "value",
  attribute: "",
  operator: "equals",
  value: ["on"],
  duration: 60,
  message: "Original message",
  condition_template: "",
});

test("overview keeps summary spacing inside the gray header at every width", () => {
  const panel = new AlertManagerPanel();
  const styles = compactCss(panel._styles());

  assert.match(styles, /\.table-page-top\{display:flow-root\}/);
  assert.match(styles, /\.table-page-top \.summary\{margin-bottom:20px\}/);
  assert.doesNotMatch(styles, /margin-bottom:28px/);
  assert.doesNotMatch(
    styles,
    /@media\(max-width:700px\)\{\.table-page-top\{display:flow-root\}\}/,
  );
});

test("the panel keeps the native mobile tabs docked without offsetting the toolbar", () => {
  const panel = new AlertManagerPanel();
  const styles = compactCss(panel._styles());

  assert.match(styles, /:host\{[^}]*height:100dvh;max-height:100%/);
  assert.match(styles, /#panel-shell\[narrow\]\{inset-block-end:0\}/);
  assert.doesNotMatch(styles, /#panel-shell[^{}]*\{[^}]*margin-block-start/);
  assert.doesNotMatch(styles, /@media\(max-width:870px\),\(max-height:500px\)/);
  assert.match(styles, /--ha-bottom-sheet-border-color:var\(--primary-color\)/);
  assert.match(
    styles,
    /--ha-bottom-sheet-border-radius:var\(--side-drawer-mobile-border-radius\)/,
  );
  assert.match(
    styles,
    /\.side-drawer-bottom-sheet ha-card\.side-drawer\{[^}]*--ha-card-border-radius:var\(--side-drawer-mobile-border-radius\)[^}]*border-start-start-radius:var\(--side-drawer-mobile-border-radius\)[^}]*border-start-end-radius:var\(--side-drawer-mobile-border-radius\)/,
  );
  assert.doesNotMatch(
    styles,
    /\.side-drawer-bottom-sheet ha-card\.side-drawer\{[^}]*--ha-card-border-radius:var\(--ha-border-radius-square,0\)/,
  );

  panel.narrow = true;
  assert.equal(panel.hasAttribute("narrow"), true);
  panel.narrow = false;
  assert.equal(panel.hasAttribute("narrow"), false);
});

test("the native bottom sheet never keeps the desktop drawer nested inside", () => {
  const panel = new AlertManagerPanel();
  const styles = compactCss(panel._styles());
  const smallScreenMedia = styles.indexOf("@media(max-width:700px)");
  const nativeSheet = styles.indexOf(
    ".side-drawer-bottom-sheet{position:fixed;",
  );

  assert.ok(nativeSheet >= 0);
  assert.match(styles, /\.side-drawer-form\{[^}]*overscroll-behavior:contain/);
  assert.match(styles, /\.side-drawer-bottom-sheet ha-card\.side-drawer\{[^}]*flex:1;min-height:0/);
  assert.ok(nativeSheet < smallScreenMedia);
  assert.match(
    styles,
    /\.side-drawer-bottom-sheet ha-card\.side-drawer\{position:static;width:100%;height:100%;max-width:none;border-width:0/,
  );
  assert.match(
    styles,
    /\.side-drawer-bottom-sheet \.rule-editor-resize\{display:none\}/,
  );
  assert.match(
    styles,
    /\.side-drawer-bottom-sheet \.side-drawer-actions \.action-spacer\{display:none\}/,
  );
  assert.match(styles, /ha-snap-bottom-sheet\.side-drawer-bottom-sheet\{--ha-bottom-sheet-handle-padding:0px\}/);
  assert.match(styles, /:host\(\[narrow\]\) \.side-drawer-backdrop \+ ha-card\.side-drawer\{inset:auto 0 0;width:100%;max-width:none/);
});

test("the rules overlay mounts outside the scrollable page", async () => {
  const { mountConfigurationDrawer } = await import("../frontend-src/components/configuration-drawer.js");
  const layout = { parentNode: {} };
  const root = {
    querySelector: (selector) => selector === ".rules-layout" ? layout : null,
    append: (node) => { node.parentNode = root; },
  };
  mountConfigurationDrawer(root);
  assert.equal(layout.parentNode, root);
});

test("runtime does not force focus before opening more info", () => {
  const panel = new AlertManagerPanel();
  assert.equal(panel._focusOverviewContentScroller, undefined);
});

test("rule editor menu follows Home Assistant actions styling", () => {
  const panel = new AlertManagerPanel();
  panel._hass = {
    localize(key) {
      return key === "ui.panel.config.automation.editor.duplicate" ? "Dupliquer" : undefined;
    },
  };
  panel._language = "fr";
  panel._editingRule = rule();

  const markup = panel._renderRuleEditor();

  assert.match(markup, /value="switch-editor"><ha-icon slot="icon" icon="mdi:playlist-edit"/);
  assert.match(markup, /value="duplicate-rule"><ha-icon slot="icon" icon="mdi:plus-circle-multiple-outline"><\/ha-icon>Dupliquer/);
  assert.match(markup, /value="delete-rule" variant="danger"><ha-icon slot="icon" icon="mdi:delete"/);
});

test("rule editor menu handles selections on the dropdown itself", async () => {
  const listeners = new Map();
  const menu = {
    dataset: {},
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
  };
  const root = {
    querySelector(selector) {
      return selector === "[data-rule-editor-menu]" ? menu : null;
    },
  };
  const selections = [];
  hydrateRuleEditorMenu(root, (event) => selections.push(event.detail.value));
  hydrateRuleEditorMenu(root, (event) => selections.push(`updated:${event.detail.value}`));

  let propagationStopped = false;
  listeners.get("wa-select")({
    detail: { value: "duplicate-rule" },
    stopPropagation() { propagationStopped = true; },
  });
  await Promise.resolve();

  assert.equal(listeners.size, 1);
  assert.equal(propagationStopped, true);
  assert.deepEqual(selections, ["updated:duplicate-rule"]);
});

test("attribute mode uses a Home Assistant selector instead of a plain text input", () => {
  const panel = new AlertManagerPanel();
  panel._editingRule = {
    ...rule(),
    source: "value",
    attribute: "unit_of_measurement",
  };

  const markup = panel._renderRuleEditor();

  assert.match(markup, /<ha-selector id="rule-attribute" label="[^"\n]+"><\/ha-selector>/);
  assert.doesNotMatch(markup, /<ha-input [^>]*(?:name|data-field)="attribute"/);
});

test("attribute suggestions merge first-level attributes across selected entities without duplicates", () => {
  const panel = new AlertManagerPanel();
  panel._editingRule = {
    ...rule(),
    source: "value",
    attribute: "unit_of_measurement",
    entity_ids: ["sensor.one", "sensor.two", "sensor.missing"],
  };
  panel._hass = {
    states: {
      "sensor.one": {
        attributes: {
          friendly_name: "One",
          unit_of_measurement: "W",
          nested: { child: true },
        },
      },
      "sensor.two": {
        attributes: {
          device_class: "power",
          friendly_name: "Two",
          precision: 1,
        },
      },
    },
  };

  const selectorElement = {};
  panel.shadowRoot.querySelector = (query) => query === "#rule-attribute" ? selectorElement : null;

  assert.deepEqual(panel._ruleAttributeOptions(), [
    "device_class",
    "friendly_name",
    "nested",
    "precision",
    "unit_of_measurement",
  ]);
  assert.equal(panel._ruleAttributeOptions().includes("child"), false);

  panel._refreshRuleAttributeSelector();

  assert.equal(selectorElement.hass, panel._hass);
  assert.equal(selectorElement.value, "attribute:unit_of_measurement");
  assert.deepEqual(selectorElement.selector, {
    select: {
      options: [
        { value: "state", label: panel._t("rules.entity_state") },
        { value: "attribute:device_class", label: "device_class" },
        { value: "attribute:friendly_name", label: "friendly_name" },
        { value: "attribute:nested", label: "nested" },
        { value: "attribute:precision", label: "precision" },
        { value: "attribute:unit_of_measurement", label: "unit_of_measurement" },
        { value: "custom", label: panel._t("rules.other_attribute") },
      ],
      mode: "dropdown",
    },
  });
  panel._editingRule.entity_ids = ["sensor.missing"];
  panel._refreshRuleAttributeSelector();
  assert.equal(selectorElement.value, "attribute:unit_of_measurement");
  assert.deepEqual(selectorElement.selector.select.options.map(({ value }) => value), [
    "state", "attribute:unit_of_measurement", "custom",
  ]);
});

test("changing selected entities refreshes attribute suggestions immediately", () => {
  const panel = new AlertManagerPanel();
  const listeners = new Map();
  const entitySelector = {
    addEventListener(name, callback) {
      listeners.set(name, callback);
    },
  };
  panel.shadowRoot.querySelector = (query) => query === "#rule-entity-ids" ? entitySelector : null;

  let receivedValue = null;
  let refreshCount = 0;
  panel._refreshRuleAttributeSelector = () => { refreshCount += 1; };

  panel._configureSelector(
    "rule-entity-ids",
    { entity: { multiple: true } },
    [],
    (value) => { receivedValue = value; },
  );

  listeners.get("value-changed")({ detail: { value: ["sensor.one", "sensor.two"] } });

  assert.deepEqual(receivedValue, ["sensor.one", "sensor.two"]);
  assert.equal(refreshCount, 1);
});

test("duplicating a rule creates an unsaved copy without reusing its id or name", async () => {
  const panel = new AlertManagerPanel();
  const original = rule();
  original.family = "Basement";
  const originalEntities = original.entity_ids;
  const originalValues = original.value;
  panel._editingRule = original;
  panel._ruleEditorMode = "visual";
  panel._captureRuleDraft = () => {
    panel._editingRule.message = "Unsaved draft change";
  };
  panel._refreshRuleEditor = () => {};

  await panel._duplicateRuleDraft();

  assert.equal("id" in panel._editingRule, false);
  assert.equal(panel._editingRule.name, "");
  assert.equal(panel._editingRule.message, "Unsaved draft change");
  assert.equal(panel._editingRule.family, "Basement");
  assert.deepEqual(panel._editingRule.entity_ids, ["sensor.one"]);
  assert.deepEqual(panel._editingRule.value, ["on"]);
  assert.notEqual(panel._editingRule.entity_ids, originalEntities);
  assert.notEqual(panel._editingRule.value, originalValues);
  assert.equal(panel._ruleDirty, true);
});

test("family picker suggests saved families, accepts a new one and handles HA clearing with undefined", () => {
  const panel = new AlertManagerPanel();
  panel._hass = { states: {} };
  panel._config = { rules: [rule(), { ...rule(), id: "two", enabled: false, family: "Basement" }] };
  panel._editingRule = rule();
  const listeners = new Map();
  const field = { addEventListener(name, callback) { listeners.set(name, callback); } };
  panel.shadowRoot.querySelector = (selector) => selector === "#rule-family" ? field : null;
  panel._hydrateRuleEditorControls();
  assert.deepEqual(field.selector.select, { options: ["Basement"], mode: "dropdown", custom_value: true });
  assert.equal(field.required, false);
  listeners.get("value-changed")({ detail: { value: "Garage" } });
  assert.equal(panel._editingRule.family, "Garage");
  assert.equal(panel._ruleDirty, true);
  listeners.get("value-changed")({ detail: { value: undefined } });
  assert.equal(field.value, "");
  assert.equal(panel._editingRule.family, "");
});
