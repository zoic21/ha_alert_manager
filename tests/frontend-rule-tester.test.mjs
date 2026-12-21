import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

globalThis.HTMLElement = class {
  constructor() { this.isConnected = true; }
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
  localStorage: { getItem() { return null; }, setItem() {} },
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
const { renderRuleTestResult } = await import(
  "../frontend-src/components/rule-editor.js"
);

const draft = (changes = {}) => ({
  name: "Unsaved temperature",
  entity_ids: ["sensor.temperature"],
  enabled: true,
  source: "value",
  attribute: "",
  operator: "below",
  value: "19",
  duration: 600,
  message: "Temperature {{ value }}",
  condition_template: "",
  ...changes,
});

function formFor(rule, changes = {}) {
  const current = { ...rule, ...changes };
  const fields = new Map([
    ["name", { value: current.name }],
    ["source", { value: current.source }],
    ["operator", { value: current.operator }],
    ["value", { value: current.value }],
    ["duration", { value: String(current.duration) }],
  ]);
  return {
    elements: { namedItem() { return null; } },
    querySelector(selector) {
      const match = selector.match(/^\[data-field="([^"]+)"\]$/);
      if (match) return fields.get(match[1]) ?? null;
      if (selector === "#rule-update-message-when-active") return { checked: false };
      if (selector === "#rule-flapping-enabled") return { checked: false };
      return null;
    },
    querySelectorAll() { return []; },
    reportValidity() { return true; },
  };
}

test("visual editor places the native Test action opposite Save and result above Name", () => {
  const panel = new AlertManagerPanel();
  panel._editingRule = draft();

  const markup = panel._renderRuleEditor();
  const resultPosition = markup.indexOf("data-rule-test-result");
  const namePosition = markup.indexOf('data-field="name"');
  const testPosition = markup.indexOf('data-action="test-rule"');
  const spacerPosition = markup.indexOf('class="action-spacer"');
  const savePosition = markup.indexOf('data-action="save-rule"');

  assert.ok(resultPosition >= 0 && resultPosition < namePosition);
  assert.ok(testPosition < spacerPosition && spacerPosition < savePosition);
  assert.match(markup, /<ha-button type="button" appearance="plain" data-action="test-rule"/);
  assert.doesNotMatch(markup, /<button/);

  panel._ruleEditorMode = "yaml";
  assert.doesNotMatch(panel._renderRuleEditor(), /data-action="test-rule"/);
});

test("the tester remains inside Home Assistant's native mobile bottom sheet", () => {
  customElements._items.set("ha-resizable-bottom-sheet", class {});
  const panel = new AlertManagerPanel();
  panel._narrow = true;
  panel._editingRule = draft();

  const markup = panel._renderRuleEditor();

  assert.match(markup, /^<ha-resizable-bottom-sheet/);
  assert.match(markup, /data-rule-test-result/);
  assert.match(markup, /data-action="test-rule"/);
  customElements._items.delete("ha-resizable-bottom-sheet");
});

test("test action sends the current unsaved draft and scrolls only the editor form", async () => {
  const panel = new AlertManagerPanel();
  panel._editingRule = draft({
    id: "rule-1",
    value: "19",
    condition_template: "{{ false }}",
    message: "Saved {{ value }}",
  });
  const form = formFor(panel._editingRule, { value: "18.5" });
  const resultContainer = { innerHTML: "" };
  const button = {
    disabled: false,
    loading: false,
    toggleAttribute() {},
  };
  let scrollOptions = null;
  form.scrollTo = (options) => { scrollOptions = options; };
  panel.shadowRoot.querySelector = (selector) => {
    if (selector === "#rule-entity-ids") return { value: ["sensor.draft"] };
    if (selector === "#rule-condition-template") return { value: "{{ true }}" };
    if (selector === "#rule-message-template") return { value: "Draft {{ value }}" };
    if (selector === "[data-rule-test-result]") return resultContainer;
    if (selector === '[data-action="test-rule"]') return button;
    if (selector === "#rule-form") return form;
    return null;
  };
  let request = null;
  panel._api.testRule = async (rule, ruleId) => {
    request = { rule, ruleId };
    return {
      enabled: true,
      duration: 600,
      total: 1,
      matched_count: 1,
      not_matched_count: 0,
      indeterminate_count: 0,
      error_count: 0,
      results: [{
        entity_id: "sensor.temperature",
        name: "Temperature",
        state: "18.2",
        source: "value",
        operator: "below",
        comparison_value: "18.5",
        duration: 600,
        status: "match",
        value: "18.2",
        comparison_result: true,
        jinja_result: true,
        final_result: true,
      }],
    };
  };

  await panel._testRule(form);

  assert.equal(request.ruleId, "rule-1");
  assert.deepEqual(request.rule.entity_ids, ["sensor.draft"]);
  assert.equal(request.rule.value, "18.5");
  assert.equal(request.rule.condition_template, "{{ true }}");
  assert.equal(request.rule.message, "Draft {{ value }}");
  assert.deepEqual(scrollOptions, { top: 0, behavior: "smooth" });
  assert.match(resultContainer.innerHTML, /<ha-alert/);
  assert.match(resultContainer.innerHTML, /<ha-expansion-panel outlined/);
  assert.equal(panel._editingRule.value, "18.5");
});

test("multi-entity results stay compact and use Home Assistant components", () => {
  const markup = renderRuleTestResult({
    enabled: false,
    total: 3,
    matched_count: 2,
    not_matched_count: 1,
    indeterminate_count: 0,
    error_count: 0,
    results: [
      { entity_id: "sensor.one", status: "match", duration: 0, final_result: true },
      { entity_id: "sensor.two", status: "no_match", duration: 0, final_result: false },
      { entity_id: "sensor.three", status: "match", duration: 60, final_result: true },
    ],
  }, {
    t(key, values = {}) {
      return `${key} ${Object.values(values).join(" ")}`.trim();
    },
    formatDuration(value) { return `${value}s`; },
  });

  assert.equal((markup.match(/<ha-expansion-panel/g) ?? []).length, 3);
  assert.match(markup, /<ha-alert class="rule-test-summary"/);
  assert.match(markup, /<ha-icon icon="mdi:check-circle"/);
  assert.match(markup, /<dl class="alert-details-list">/);
  assert.doesNotMatch(markup, /<ha-card/);
});

test("editing any functional field invalidates the previous result", () => {
  const panel = new AlertManagerPanel();
  panel._editingRule = draft();
  panel._ruleTestResult = { matched_count: 1 };
  const resultContainer = { innerHTML: "old" };
  panel.shadowRoot.querySelector = (selector) => (
    selector === "[data-rule-test-result]" ? resultContainer : null
  );

  panel._handleRuleInput({
    target: {
      closest(selector) { return selector === "#rule-form" ? {} : null; },
    },
  });

  assert.equal(panel._ruleTestResult, null);
  assert.equal(resultContainer.innerHTML, "");
});

for (const language of ["en", "fr"]) {
  test(`notification preview lists all profiles safely and keeps delivery conditional (${language})`, () => {
    const translations = JSON.parse(readFileSync(new URL(
      `../custom_components/alert_manager/translations/${language}.json`, import.meta.url,
    ), "utf8"));
    const strings = translations.config_panel.rules.test;
    const markup = renderRuleTestResult({
      enabled: false,
      total: 2,
      matched_count: 1,
      not_matched_count: 1,
      error_count: 0,
      indeterminate_count: 0,
      results: [
        {
          entity_id: "sensor.one", status: "match", duration: 600,
          notification_reminder_profiles: [{ id: "reminder", name: "Reminder <phone>" }],
          notification_resolved_profiles: [{ id: "resolved", name: "Resolved & done" }],
          notification_profiles: [{ id: "one", name: "Phone <test>" }, { id: "two", name: "Tablet & family" }],
        },
        {
          entity_id: "sensor.two", status: "no_match", duration: 600,
          notification_profiles: [],
        },
      ],
    }, {
      t(key, replacements = {}) {
        let value = key.split(".").reduce((obj, part) => obj?.[part], translations.config_panel) ?? key;
        for (const [name, replacement] of Object.entries(replacements)) {
          value = value.replaceAll(`{${name}}`, replacement);
        }
        return value;
      },
      formatDuration(value) { return `${value}s`; },
    });
    assert.ok(markup.includes(strings.notification_profiles));
    assert.ok(markup.includes(strings.notification_reminder_profiles));
    assert.ok(markup.includes(strings.notification_resolved_profiles));
    assert.match(markup, />-<\/dd>/);
    assert.doesNotMatch(markup, /rules.test.notification_preview/);
    const summary = markup.slice(0, markup.indexOf('<div class="rule-test-entities">'));
    assert.equal(summary, `<ha-alert class="rule-test-summary" alert-type="success" role="status">${strings.summary.replace("{matched}", "1").replace("{total}", "2")}</ha-alert>`);
    assert.match(markup, /Phone &lt;test&gt;, Tablet &amp; family/);
    assert.match(markup, /Reminder &lt;phone&gt;/);
    assert.match(markup, /Resolved &amp; done/);
    assert.doesNotMatch(markup, /Phone <test>/);
    assert.match(markup, /600s/);
    assert.equal((markup.match(/<ha-expansion-panel/g) ?? []).length, 2);
  });
}

const { AlertManagerApi } = await import("../frontend-src/api/transport.js");
const { normalizeRuleDraft, serializeRuleDraft, captureRuleDraftFromForm } =
  await import("../frontend-src/components/rule-editor.js");
const { hydrateAnalysis } = await import("../frontend-src/components/history-rule.js");
const { ruleToYaml } = await import("../frontend-src/utils/formatting.js");

function historyPanel(language, source, analysis = {}) {
  const panel = new AlertManagerPanel();
  panel._language = language;
  const { config_panel: strings } = JSON.parse(readFileSync(new URL(
    `../custom_components/alert_manager/translations/${language}.json`, import.meta.url,
  )));
  panel._t = (key, vars = {}) => {
    const template = key.split(".").reduce((o, k) => o?.[k], strings) ?? key;
    return template.replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ""));
  };
  panel._editingRule = normalizeRuleDraft(draft({ source, analysis }));
  return panel;
}

test("both historical modes use native fields, with appropriate comparison and confirmation controls", () => {
  for (const language of ["en", "fr"]) {
    const period = historyPanel(language, "period");
    const markup = period._renderRuleEditor();
    assert.match(markup, /ha-select id="rule-analysis-metric"/);
    assert.match(markup, /rule-analysis-parts/);
    assert.match(markup, /rule-analysis-step/);
    assert.match(markup, /rule-operator/);
    assert.doesNotMatch(markup, /rule-condition-template|data-field="duration"|rules\.analysis\./);
    const anomaly = historyPanel(language, "anomaly", { metric: "duration", sensitivity: "custom" });
    const adaptive = anomaly._renderRuleEditor();
    assert.match(adaptive, /data-field="rule-analysis-target_state"/);
    assert.match(adaptive, /rule-analysis-reference_periods/);
    assert.match(adaptive, /rule-analysis-min_absolute/);
    assert.match(adaptive, /rule-analysis-deviations/);
    assert.match(adaptive, language === "fr" ? /Simuler/ : /Simulate/);
    assert.doesNotMatch(adaptive, /rule-analysis-step|rule-analysis-parts|rule-operator|rules\.analysis\./);
  }
});

test("period settings survive form capture and YAML without the preview range", () => {
  const panel = historyPanel("en", "period");
  const rule = panel._editingRule;
  const form = formFor(rule);
  const fields = {
    "rule-analysis-step": "600", "rule-analysis-window": "7200",
    "rule-analysis-parts": "4", "rule-analysis-days": "30",
    "rule-analysis-confirmations": "3",
  };
  const lookup = form.querySelector;
  form.querySelector = (selector) => {
    const key = selector.match(/^\[data-field="([^"]+)"\]$/)?.[1];
    return key in fields ? { value: fields[key] } : lookup(selector);
  };
  const draft = captureRuleDraftFromForm(form, rule);
  assert.equal(draft._historyDays, 30);
  const dto = serializeRuleDraft(draft);
  assert.equal(dto.evaluation_interval, 600);
  assert.deepEqual(dto.analysis, { metric: "change", window: 7200, parts: 4, confirmations: 3 });
  assert.equal(dto.duration, 0);
  assert.equal(dto.condition_template, null);
  assert.equal("_historyDays" in dto, false);
  assert.match(ruleToYaml(dto), /"parts": 4/);
  assert.doesNotMatch(ruleToYaml(dto), /history_days|_historyDays/);
  assert.equal("analysis" in serializeRuleDraft({ ...draft, source: "value" }), false);
});

test("changing windows removes incompatible steps and subdivisions and restricts new choices", () => {
  const panel = historyPanel("fr", "period", { window: 7200, parts: 4 });
  panel._editingRule.evaluation_interval = 600;
  panel._captureRuleDraft = () => panel._editingRule;
  const controls = {};
  panel._configureSelect = (key, options, value, change) => { controls[key] = { options, value, change }; };
  panel._refreshRuleConditionSection = () => hydrateAnalysis(panel);
  hydrateAnalysis(panel);
  assert.equal(controls["rule-analysis-step"].value, "600");
  controls["rule-analysis-window"].change("300");
  assert.deepEqual(controls["rule-analysis-step"].options.map((x) => x.value), ["0"]);
  assert.deepEqual(controls["rule-analysis-parts"].options.map((x) => x.value), ["1"]);
  assert.equal(panel._editingRule.evaluation_interval, 0);
  controls["rule-analysis-days"].change("30");
  assert.equal(panel._editingRule._historyDays, 30);
});

test("simulate passes unsaved custom sensitivity through the admin tester separately from history_days", async () => {
  const panel = historyPanel("fr", "anomaly", { metric: "mean", sensitivity: "custom", min_absolute: 0.02 });
  panel._editingRule._historyDays = 30;
  panel._editingRule.id = "rule-1";
  let request;
  panel._api = new AlertManagerApi(() => ({
    callWS: async (message) => {
      request = message;
      return { history_days: 30, results: [] };
    },
  }));
  await panel._testRule(formFor(panel._editingRule));
  assert.equal(request.type, "alert_manager/rules/test");
  assert.equal(request.rule_id, "rule-1");
  assert.equal(request.history_days, 30);
  assert.equal(request.rule.analysis.confirmations, 2);
  assert.equal(request.rule.analysis.min_absolute, 0.02);
  assert.equal(request.rule.evaluation_interval, 0);
  assert.doesNotMatch(ruleToYaml(request.rule), /operator:|evaluation_interval:|_historyDays/);
  await panel._api.testRule(draft());
  assert.equal("history_days" in request, false);
});

test("historical results localize dates, warn about gaps and escape dynamic data", () => {
  const panel = historyPanel("fr", "anomaly");
  panel._hass = { config: { time_zone: "Europe/Paris" } };
  const event = { start: 1767225900, end: null, value: 30.5, band: [20, 16, 24] };
  const item = { ...event, end: 1767225600, entity_id: "sensor.<script>", unit: "<img>",
    count: 1, missing: 1, learning: 3, valid: 5, episodes: [event] };
  const markup = panel._renderRuleTestResult({ history_days: 7, results: [item] });
  assert.match(markup, /1 alerte.*7 j/);
  assert.match(markup, /01:05/);
  assert.match(markup, /En cours en fin de simulation/);
  assert.match(markup, /30,5/);
  assert.match(markup, /Médiane/);
  assert.match(markup, /Historique partiel/);
  assert.doesNotMatch(markup, /<img>|<script>|NaN|undefined|rules\.analysis\./);
  const missing = panel._renderRuleTestResult({ history_days: 1, results: [
    { ...item, valid: 0, count: 0, value: null, episodes: [] },
    { entity_id: "sensor.x", error: "recorder_history_truncated" },
  ] });
  assert.match(missing, /Données insuffisantes/);
  assert.match(missing, /Trop de changements/);
  assert.doesNotMatch(missing, /0 alerte|NaN|Invalid Date/);
});
