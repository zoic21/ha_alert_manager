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

const rule = () => ({
  id: "rule-1",
  name: "Range rule",
  entity_ids: ["sensor.temperature"],
  enabled: true,
  source: "value",
  attribute: "",
  operator: "between",
  value: ["30", "20"],
  duration: 60,
  message: "",
  condition_template: "",
});

const rangeForm = () => {
  const fields = new Map([
    ["name", { value: "Range rule" }],
    ["source", { value: "value" }],
    ["operator", { value: "between" }],
    ["lower-bound", { value: "30" }],
    ["upper-bound", { value: "20" }],
    ["duration", { value: "60" }],
  ]);
  return {
    elements: { namedItem() { return null; } },
    querySelector(selector) {
      const match = selector.match(/^\[data-field="([^"]+)"\]$/);
      return match ? fields.get(match[1]) ?? null : null;
    },
    querySelectorAll() { return []; },
  };
};

test("rule validation errors are rendered inside the fixed editor actions", () => {
  const panel = new AlertManagerPanel();
  panel._editingRule = rule();
  panel._ruleEditorError = "La borne inférieure doit être inférieure ou égale à la borne supérieure.";

  const markup = panel._renderRuleEditor();
  const styles = compactCss(panel._styles());

  assert.match(
    markup,
    /<div class="actions side-drawer-actions rule-editor-actions"><ha-alert class="rule-editor-error" alert-type="error" role="alert">La borne inférieure/,
  );
  assert.match(styles, /\.side-drawer-actions\{flex-wrap:wrap\}/);
  assert.match(styles, /\.rule-editor-error\{flex:1 0 100%;width:100%;margin:0 0 4px\}/);
  assert.match(styles, /\.side-drawer-actions\{flex:none;/);
  assert.match(markup, /<\/form>\s*<div class="actions side-drawer-actions rule-editor-actions">/);
});

test("advanced and message headers stay neutral without removing the theme fill from inputs", () => {
  const styles = compactCss(new AlertManagerPanel()._styles());
  assert.match(styles, /\.rule-editor-form \.rule-editor-section\{[^}]*--rule-field-fill:var\(--input-fill-color\)/);
  assert.match(styles, /\.rule-advanced,\.rule-options\{[^}]*--input-fill-color:transparent/);
  assert.match(styles, /:is\(\.rule-advanced,\.rule-options\)>:not\(\[slot\]\)\{--input-fill-color:var\(--rule-field-fill\)/);
  assert.match(styles, /\.rule-advanced::part\(summary\),\.rule-options::part\(summary\)\{[^}]*background:transparent;[^}]*-webkit-tap-highlight-color:transparent/);
});

test("the shared drawer floats over the rule list without reserving any table space", () => {
  const styles = compactCss(new AlertManagerPanel()._styles());
  assert.match(styles, /ha-card\.side-drawer\{position:fixed;[^}]*inset-inline-end:24px;[^}]*width:var\(--side-drawer-width,560px\)/);
  assert.doesNotMatch(styles, /\.rules-layout\.has-editor|--rule-editor-content-gap|--alert-manager-rule-table-width/);
});

test("the rule drawer clips its contents into complete rounded bottom corners", () => {
  const panel = new AlertManagerPanel();
  const styles = compactCss(panel._styles());

  assert.match(
    styles,
    /ha-card\.side-drawer\{[^}]*border-radius:var\(--ha-card-border-radius\)/,
  );
  assert.match(
    styles,
    /\.side-drawer-form\{[^}]*border-end-start-radius:var\(--ha-card-border-radius\);border-end-end-radius:var\(--ha-card-border-radius\)/,
  );
});

test("a rejected visual rule save moves the translated error from the page notice into the drawer", async () => {
  const panel = new AlertManagerPanel();
  panel._editingRule = rule();
  panel._translations[
    "component.alert_manager.config_panel.errors.range_bounds_order"
  ] = "La borne inférieure doit être inférieure ou égale à la borne supérieure.";
  panel._hass = {
    async callWS() {
      throw {
        code: "invalid_format",
        message: "Range lower bound must not exceed upper bound",
      };
    },
  };
  panel._render = () => {};
  let refreshCount = 0;
  const pageMessages = { innerHTML: "" };
  panel.shadowRoot.querySelector = (selector) => (
    selector === "[data-page-messages]"
      ? pageMessages
      : null
  );
  panel.shadowRoot.querySelectorAll = () => [];
  panel._refreshRuleEditor = () => { refreshCount += 1; };

  await panel._saveRule(rangeForm());

  assert.equal(
    panel._ruleEditorError,
    "La borne inférieure doit être inférieure ou égale à la borne supérieure.",
  );
  assert.equal(panel._notice, null);
  assert.equal(pageMessages.innerHTML.trim(), "");
  assert.equal(refreshCount, 1);
  assert.equal(panel._editingRule.value[0], "30");
  assert.equal(panel._editingRule.value[1], "20");
});

test("editing the visual rule clears a stale inline validation error", () => {
  const panel = new AlertManagerPanel();
  let removed = 0;
  panel._editingRule = rule();
  panel._ruleEditorError = "Old validation error";
  panel.shadowRoot.querySelector = (selector) => (
    selector === ".rule-editor-error"
      ? { remove() { removed += 1; } }
      : null
  );

  panel._handleRuleInput({
    target: {
      closest(selector) {
        return selector === "#rule-form" ? {} : null;
      },
    },
  });

  assert.equal(panel._ruleEditorError, null);
  assert.equal(removed, 1);
  assert.equal(panel._ruleDirty, true);
});

test("sequence validation names the field and step in both languages", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const language of ["fr", "en"]) {
    const catalog = JSON.parse(await readFile(new URL(`../custom_components/alert_manager/translations/${language}.json`, import.meta.url)));
    const panel = new AlertManagerPanel();
    for (const [key, value] of Object.entries(catalog.config_panel.errors)) {
      panel._translations[`component.alert_manager.config_panel.errors.${key}`] = value;
    }
    for (const [key, value] of Object.entries(catalog.config_panel.rules)) {
      panel._translations[`component.alert_manager.config_panel.rules.${key}`] = value;
    }
    for (const [message, label] of [
      ["auto_resolve: Invalid sequence duration", "auto_resolve"],
      ["sequence_timeout: Invalid sequence duration", "sequence_timeout"],
      ["steps[1].duration: Invalid sequence duration", "sequence_duration"],
      ["steps[1].duration_max: Invalid sequence duration bounds", "sequence_maximum"],
      ["steps[1].value: Range lower bound must not exceed upper bound", "values"],
    ]) {
      const text = panel._errorText({ code: "invalid_format", message });
      assert.ok(text.includes(catalog.config_panel.rules[label]), text);
      assert.doesNotMatch(text, /component\.alert_manager|\{detail\}/);
      if (message.startsWith("steps")) assert.match(text, language === "fr" ? /Étape 2/ : /Step 2/);
    }
  }
});

test("sequence summaries display common entity units through the full editor", async () => {
  const { sequenceRuleUnit, sequenceStepSummary, normalizeRuleDraft } = await import("../frontend-src/components/rule-editor.js");
  const panel = new AlertManagerPanel();
  panel._editingRule = normalizeRuleDraft({ source: "value_sequence", entity_ids: ["sensor.power"], steps: [
    { operator: "above", value: 100, duration: 60 },
    { operator: "between", value: [1, 5], duration: 120 },
  ] });
  panel._hass = { states: { "sensor.power": { attributes: { unit_of_measurement: "W" } } } };
  assert.match(panel._renderRuleEditor(), /100 W/);
  assert.match(panel._renderRuleEditor(), /1 W \/ 5 W/);
  assert.equal(sequenceRuleUnit({ ...panel._editingRule, attribute: "other" }, panel._hass.states), "");
  assert.equal(sequenceRuleUnit({ entity_ids: ["sensor.power", "sensor.missing"] }, panel._hass.states), "");
  assert.doesNotMatch(sequenceStepSummary({ operator: "above", value: 100 }, (key) => key), /100 W/);
  assert.equal(panel._editingRule.auto_resolve, 1);
  assert.equal(normalizeRuleDraft({ auto_resolve: 600 }).auto_resolve, 600);
});

for (const action of ["test-rule", "save-rule"]) {
  for (const expanded of [true, false]) {
    test(`${action} reveals only the first invalid input in an ${expanded ? "open" : "initially closed"} section`, async () => {
      const { handleRulesAction } = await import("../frontend-src/views/rules.js");
      const panel = new AlertManagerPanel();
      panel._hass = { user: { is_admin: true } };
      panel._editingRule = rule();
      const section = { expanded, updateComplete: Promise.resolve() };
      const events = [];
      const field = {
        reportValidity: () => false, closest: () => section,
        focus() { events.push("focus"); },
        scrollIntoView(options) { events.push(options.block); },
      };
      const later = { reportValidity: () => false, focus() { assert.fail("later field stole focus"); } };
      const form = { querySelectorAll: (selector) => selector === "ha-input" ? [field, later] : [] };
      panel.shadowRoot.querySelector = () => form;
      panel._saveRule = panel._testRule = () => assert.fail("invalid forms must not be sent");
      await handleRulesAction.call(panel, action, {});
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(section.expanded, true);
      assert.deepEqual(events, ["center", "focus"]);
      assert.deepEqual(panel._editingRule, rule());
    });
  }
}
