import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderRulePreview } from "../frontend-src/components/rule-preview.js";
import { ruleEditorStyles } from "../frontend-src/styles/rule-editor-styles.js";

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
  assert.match(resultContainer.innerHTML, /class="test-summary" role="status"/);
  assert.match(resultContainer.innerHTML, /<ha-expansion-panel class="test-section">/);
  assert.doesNotMatch(resultContainer.innerHTML, /class="test-entity"/);
  assert.match(resultContainer.innerHTML, /18\.2/);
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

  assert.equal((markup.match(/<ha-expansion-panel outlined class="test-entity">/g) ?? []).length, 3);
  assert.equal((markup.match(/<ha-expansion-panel class="test-section">/g) ?? []).length, 3);
  assert.match(markup, /class="test-summary" role="status"/);
  assert.match(markup, /rules\.test\.summary_matches 3 2/);
  assert.match(markup, /rules\.test\.disabled_notice/);
  assert.match(markup, /mdi:minus-circle-outline/);
  assert.doesNotMatch(markup, /mdi:close-circle/);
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
    assert.doesNotMatch(markup, />-<\/dd>/);
    assert.equal(markup.split(strings.notifications).length - 1, 1);
    assert.doesNotMatch(markup, /rules.test.notification_preview/);
    const summary = markup.slice(0, markup.indexOf('<div class="rule-test-entities">'));
    assert.ok(summary.includes(strings.summary_matches.replace("{matched}", "1").replace("{total}", "2")));
    assert.ok(summary.includes(strings.dry_run));
    assert.ok(summary.includes(strings.disabled_notice));
    assert.match(markup, /Phone &lt;test&gt;, Tablet &amp; family/);
    assert.match(markup, /Reminder &lt;phone&gt;/);
    assert.match(markup, /Resolved &amp; done/);
    assert.doesNotMatch(markup, /Phone <test>/);
    assert.match(markup, /600s/);
    assert.equal((markup.match(/<ha-expansion-panel outlined class="test-entity">/g) ?? []).length, 2);
    assert.equal((markup.match(/<ha-expansion-panel class="test-section">/g) ?? []).length, 3);
  });
}

const { AlertManagerApi } = await import("../frontend-src/api/transport.js");
const { normalizeRuleDraft, serializeRuleDraft, captureRuleDraftFromForm } =
  await import("../frontend-src/components/rule-editor.js");
const { hydrateAnalysis, analysisSummary, renderAnalysisResult, sortAnalysisEpisodes } = await import("../frontend-src/components/history-rule.js");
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
  panel._editingRule = normalizeRuleDraft(draft({
    source, analysis, ...(source === "anomaly" ? { operator: undefined, value: undefined } : {}),
  }));
  return panel;
}

for (const language of ["fr", "en"]) {
  const fr = language === "fr";
  function instant(item, draft = {}) {
    const panel = historyPanel(language, item.source);
    Object.assign(panel._editingRule, draft);
    const markup = panel._renderRuleTestResult({
      total: 1, enabled: true,
      results: [{ entity_id: "sensor.indoor", name: "Indoor <test>", duration: 300, ...item }],
    });
    assert.doesNotMatch(markup, /rules\.(test|source_|preview|sequence_)|conditions\.sources|undefined|NaN|Infinity|<test>/);
    assert.ok(markup.includes(panel._t("rules.test.dry_run")));
    assert.match(markup, /Indoor &lt;test&gt;/);
    assert.match(markup, /<ha-expansion-panel class="test-section">[^]*mdi:code-tags/);
    return markup;
  }

  test(`instant ranges place the reading and rule above the preview and collapsed diagnostics (${language})`, () => {
    const air = {
      source: "value", state: "100", raw_value: "100", operator: "between",
      comparison_value: ["20", "39"], comparison_result: false, final_result: false,
      status: "no_match", message: "IQA <test>", notification_profiles: [{ name: "Loïc" }],
    };
    const html = instant(air);
    const visible = html.split("mdi:code-tags")[0];
    assert.match(visible, fr ? /Aucune alerte ne se déclencherait/ : /No alert would be triggered/);
    assert.match(visible, /test-range between[^]*--analysis-position: 100%/);
    assert.match(visible, fr ? /entre 20 et 39.*5 min/ : /between 20 and 39.*5 min/);
    assert.match(visible, /Loïc[^]*class="test-section" expanded>[^]*IQA &lt;test&gt;/);
    assert.doesNotMatch(visible, /sensor\.indoor|mdi:close-circle|\[&quot;20|>-<\/dd>/);
    assert.match(html, /mdi:code-tags[^]*sensor\.indoor[^]*20 \/ 39/);
    assert.match(instant({ ...air, operator: "outside", raw_value: "0" }), /test-range outside[^]*--analysis-position: 15%/);
    assert.doesNotMatch(instant({ ...air, comparison_value: [20, 20] }), /test-range/);
    assert.doesNotMatch(instant({ ...air, raw_value: [10, 25] }), /test-range/);
    const text = instant({ ...air, operator: "equals", raw_value: "001", comparison_value: ["001", "<test>"] });
    assert.match(text, /001[^]*&lt;test&gt;/);
    assert.doesNotMatch(text, /test-range/);
  });

  test(`variation shows signed change, reference and current value or why it cannot be computed (${language})`, () => {
    const sample = {
      source: "value_variation", operator: "above", comparison_value: 4, unit: "°C",
      status: "match", baseline: 3, current_value: 9.5, variation: 6.5,
      comparison_result: true, jinja_result: true, final_result: true,
    };
    const markup = instant(sample, { condition_template: "{{ true }}" });
    assert.match(markup, fr ? /\+6,5 <span>°C/ : /\+6\.5 <span>°C/);
    assert.match(markup, /test-variation[^]*3 °C[^]*mdi:arrow-right[^]*9[,.]5 °C/);
    const missing = instant({ ...sample, baseline: null, variation: null, comparison_result: null,
      status: "indeterminate", reason: "baseline_unavailable" }, { condition_template: "{{ true }}" });
    assert.match(missing, fr ? /Référence manquante/ : /No reference value/);
    assert.doesNotMatch(missing, /mdi:arrow-right|\+6|0 °C/);
    const blocked = instant({ ...sample, attribute: "power", status: "no_match",
      jinja_result: false, final_result: false }, { condition_template: "{{ false }}" });
    assert.match(blocked, fr ? /Comparaison vérifiée[^]*Condition Jinja non remplie/ : /Comparison matched[^]*Jinja condition not met/);
    assert.doesNotMatch(blocked, /°C/);
  });

  test(`Jinja, message failures and unavailable readings keep distinct verdicts (${language})`, () => {
    const item = { source: "jinja", status: "match", raw_value: "off", jinja_result: true };
    const template = { condition_template: "{{ true }}" };
    const message = instant({ ...item, message_error: "<test>" }, template);
    assert.match(message, fr ? /Condition remplie/ : /Condition met/);
    assert.match(message, /ha-alert alert-type="error"[^]*&lt;test&gt;/);
    assert.doesNotMatch(message, /class="test-message"/);
    const error = instant({ ...item, status: "error", jinja_result: null, reason: "condition_template_error", error_detail: "<test>" }, template);
    assert.match(error, /mdi:alert-outline[^]*test-reason[^]*&lt;test&gt;/);
    for (const reason of ["state_unknown", "state_unavailable"]) {
      const unavailable = instant({ source: "value", operator: "below", comparison_value: 18, reason, status: "no_match" });
      assert.match(unavailable, fr ? /Donnée indisponible/ : /Reading unavailable/);
      assert.doesNotMatch(unavailable, /Aucune alerte ne se déclencherait|No alert would be triggered/);
    }
  });

  test(`unchanged, transition and sequence tests report only observed progress (${language})`, () => {
    for (const source of ["unchanged", "value"]) {
      const sample = { source, operator: source === "value" ? "unchanged" : null, status: "match", raw_value: "off" };
      const waiting = instant({ ...sample, duration_reached: false, unchanged_seconds: 120 });
      assert.match(waiting, fr ? /Durée non atteinte[^]*Aucun changement depuis 2 min/ : /Duration not reached[^]*No change for 2 min/);
      const unknown = instant({ ...sample, duration_reached: null, unchanged_seconds: null });
      assert.match(unknown, fr ? /Durée inconnue/ : /Duration unknown/);
      assert.match(instant({ ...sample, duration_reached: true, unchanged_seconds: 301 }), fr ? /Condition remplie/ : /Condition met/);
    }
    const edge = instant({ source: "value_transition", status: "indeterminate", reason: "transition_required", state: "on" },
      { from_value: "off", to_value: "on" });
    assert.match(edge, fr ? /Transition à observer[^]*off[^]*on/ : /Waiting for a transition[^]*off[^]*on/);
    const progress = instant({
      source: "value_sequence", status: "indeterminate", reason: "sequence_required", duration: 0,
      operator: "above", comparison_value: "30", raw_value: 42, unit: "W",
      sequence: { step: 2, total: 3, elapsed: 60, remaining: 120, matching: true, reason: "holding", completed: [{ step: 1, seconds: 12 }] },
    }, { steps: [{}, { operator: "above", value: 30, duration: 180 }, {}] });
    assert.match(progress, fr ? /Étape 2 sur 3[^]*30 W[^]*3 min[^]*2 min/ : /Step 2 of 3[^]*30 W[^]*3 min[^]*2 min/);
    assert.match(progress, /mdi:code-tags[^]*12 s/);
    assert.doesNotMatch(progress, /class="test-trigger"/);
  });
}

test("the editor distinguishes a condition baseline from the change over a window", () => {
  for (const [language, source, hint, metric, summary] of [
    ["fr", "Variation depuis une condition", "à partir du moment où une condition est remplie", "Écart entre début et fin", "l’écart entre début et fin"],
    ["en", "Change since a condition was met", "from the moment a condition is met", "Change from start to end", "the change from start to end"],
  ]) {
    const variation = historyPanel(language, "value_variation");
    const picker = variation._renderRuleEditor();
    assert.ok(picker.includes(`${source}<small>`));
    assert.ok(picker.includes(hint));
    for (const mode of ["period", "anomaly"]) {
      const panel = historyPanel(language, mode, { metric: "delta", window: 7200 });
      const controls = {};
      panel._configureSelect = (id, options) => { controls[id] = options; };
      hydrateAnalysis(panel);
      assert.equal(controls["rule-analysis-metric"].find(({ value }) => value === "delta").label, metric);
      assert.ok(panel._renderRuleEditor().includes(summary));
      assert.ok(analysisSummary(panel._editingRule, panel._t).startsWith(metric));
    }
  }
});

test("both historical modes use native fields, with appropriate comparison and confirmation controls", () => {
  for (const language of ["en", "fr"]) {
    const period = historyPanel(language, "period");
    const markup = period._renderRuleEditor();
    assert.match(markup, /ha-select id="rule-analysis-metric"/);
    assert.match(markup, /data-action="test-rule"[\s\S]*mdi:play[\s\S]*data-action="save-rule"/);
    assert.doesNotMatch(markup, /rule-analysis-days|analysis-simulation/);
    assert.match(markup, /rule-analysis-window.*rule-operator.*rule-analysis-confirmations.*data-rule-preview/s);
    assert.doesNotMatch(markup, /rule-advanced|rule-analysis-regular|rule-analysis-parts|data-interval-hint|analysis-confirmations-help/);
    assert.doesNotMatch(markup, /rule-analysis-step/);
    assert.match(markup, /rule-operator/);
    assert.doesNotMatch(markup, /rule-condition-template|data-field="duration"|rules\.analysis\./);
    const anomaly = historyPanel(language, "anomaly", { metric: "duration", sensitivity: "custom" });
    const adaptive = anomaly._renderRuleEditor();
    assert.match(adaptive, /ha-selector id="rule-analysis-target_state"/);
    assert.match(adaptive, /rule-analysis-reference_periods/);
    assert.doesNotMatch(adaptive, /rule-advanced|rule-analysis-(min_absolute|min_percent|deviations|threshold)/);
    assert.equal(anomaly._editingRule.analysis.sensitivity, "normal");
    assert.match(adaptive, language === "fr" ? /Simuler/ : /Simulate/);
    assert.doesNotMatch(adaptive, /rule-analysis-step|rule-analysis-regular|rule-analysis-parts|rule-operator|rules\.analysis\./);
  }
});

test("period settings survive form capture and YAML without the preview range", () => {
  const panel = historyPanel("en", "period");
  const rule = panel._editingRule;
  const form = formFor(rule);
  const fields = {
    "rule-analysis-window": "1200",
    "rule-analysis-confirmations": "3",
  };
  const lookup = form.querySelector;
  form.querySelector = (selector) => {
    const key = selector.match(/^\[data-field="([^"]+)"\]$/)?.[1];
    return key in fields ? { value: fields[key] } : lookup(selector);
  };
  const draft = captureRuleDraftFromForm(form, rule);
  assert.equal("_historyDays" in draft, false);
  const dto = serializeRuleDraft(draft);
  assert.equal(dto.evaluation_interval, undefined);
  assert.deepEqual(dto.analysis, { metric: "change", window: 1200, confirmations: 3 });
  assert.equal(dto.duration, 0);
  assert.equal(dto.condition_template, null);
  assert.equal("_historyDays" in dto, false);
  assert.match(ruleToYaml(dto), /"window": 1200.*"confirmations": 3/s);
  assert.doesNotMatch(ruleToYaml(dto), /parts|history_days|_historyDays/);
  assert.equal("analysis" in serializeRuleDraft({ ...draft, source: "value" }), false);
});

test("all period measurements compare each interval, preserve repetitions and show the total time", () => {
  for (const language of ["en", "fr"]) {
    const fr = language === "fr";
    for (const metric of ["change", "sum", "delta", "mean", "duration", "count"]) {
      const state = ["duration", "count"].includes(metric);
      const panel = historyPanel(language, "period", { metric, window: 1200, ...(state ? { target_state: "off" } : {}) });
      const rule = panel._editingRule;
      const controls = {};
      panel._captureRuleDraft = () => rule;
      panel._configureSelect = (key, options, value, change) => { controls[key] = { options, value, change }; };
      panel._refreshRuleConditionSection = () => hydrateAnalysis(panel);
      hydrateAnalysis(panel);
      assert.equal(controls["rule-analysis-window"].options.find(({ value }) => value === "1200").label, "20 min");
      const repetitions = controls["rule-analysis-confirmations"];
      assert.equal(repetitions.value, "1");
      assert.deepEqual(repetitions.options.map(({ value }) => value), Array.from({ length: 12 }, (_, i) => String(i + 1)));
      assert.equal(repetitions.options[0].label, fr ? "1 fois" : "Once");
      assert.equal(repetitions.options[5].label, fr ? "6 fois de suite" : "6 times in a row");
      const preview = () => renderRulePreview(rule, panel._t, "W", language);
      assert.match(preview(), fr ? /une tranche de 20 min/ : /one 20 min interval/);
      assert.doesNotMatch(preview(), /<small>/);
      repetitions.change("6");
      assert.match(preview(), fr ? /6 tranches consécutives de 20 min.*· 2 h/ : /6 consecutive 20 min intervals.*· 2 h/);
      assert.equal(panel._renderRuleEditor().includes("rule-analysis-target_state"), state);
      if (state) assert.match(preview(), /off/);
      assert.match(analysisSummary(rule, panel._t), /6 × 20 min/);
      for (const { value } of controls["rule-analysis-window"].options) {
        controls["rule-analysis-window"].change(value);
        assert.equal(serializeRuleDraft(rule).analysis.confirmations, 6);
        assert.ok(preview().includes(`· ${panel._durationText(Number(value) * 6)}`));
        assert.doesNotMatch(panel._renderRuleEditor(), /rule-advanced|rule-analysis-regular|data-timing-reset|rules\.(analysis|preview)\.|NaN|undefined/);
      }
      assert.match(preview(), /24 h/);
      controls["rule-analysis-confirmations"].change("12");
      assert.equal(serializeRuleDraft(rule).analysis.confirmations, 12);
    }
  }
});

test("period meter totals in litres round-trip in the native unit through capture, YAML and simulation", async () => {
  const panel = historyPanel("fr", "period", { metric: "change", window: 1200, confirmations: 6 });
  const rule = panel._editingRule;
  Object.assign(rule, { operator: "above", value: "0.0009" });
  panel._hass = { states: { "sensor.temperature": { attributes: { unit_of_measurement: "m³" } } } };
  const markup = panel._renderRuleEditor();
  assert.match(markup, /data-litres="true" value="0.9".*slot="end"[^>]*>L</);
  assert.match(markup, /le cumul dépasse 0,9 L sur chacune des 6 tranches consécutives de 20 min/);
  assert.match(analysisSummary(rule, panel._t, "m³", "fr"), /6 × 20 min.*0,9 L/);
  const form = formFor(rule);
  const lookup = form.querySelector;
  const inputs = { value: "0.9", "lower-bound": "0", "upper-bound": "1500" };
  form.querySelector = (selector) => {
    const name = selector.match(/^\[data-field="([^"]+)"\]$/)?.[1];
    if (name === "operator") return { value: panel._editingRule.operator };
    return name in inputs ? { value: inputs[name], dataset: { litres: "true" } } : lookup(selector);
  };
  const captured = captureRuleDraftFromForm(form, rule);
  assert.equal(captured.value, "0.0009");
  assert.match(ruleToYaml(serializeRuleDraft(captured)), /value: "?0\.0009/);
  let request;
  panel._api = new AlertManagerApi(() => ({
    callWS: async (message) => { request = message; return { history_days: 7, results: [] }; },
  }));
  inputs.value = "5.9";
  await panel._testRule(form);
  assert.equal(request.rule.value, "0.0059");
  assert.deepEqual(request.rule.analysis, { metric: "change", window: 1200, confirmations: 6 });
  const event = { start: 1767225900, end: null, value: 0.0061 };
  const item = { ...event, entity_id: "sensor.temperature", unit: "m³", end: 1767225600, count: 1, valid: 6, episodes: [event] };
  assert.match(panel._renderRuleTestResult({ history_days: 7, results: [item] }), /6,1 L.*6,1 L/s);
  inputs.value = "";
  assert.equal(captureRuleDraftFromForm(form, rule).value, "");
  const range = { ...rule, operator: "between", value: ["0", "1.5"] };
  panel._editingRule = range;
  assert.match(panel._renderRuleEditor(), /data-litres="true" value="0".*data-litres="true" value="1500".*entre 0 L et 1.500 L/s);
  assert.deepEqual(captureRuleDraftFromForm(form, range).value, ["0", "1.5"]);
  range.analysis.metric = "mean";
  assert.doesNotMatch(panel._renderRuleEditor(), /data-litres/);
});

test("period decreases display a magnitude and keep the signed threshold through capture and YAML", () => {
  const panel = historyPanel("fr", "period", { metric: "delta", window: 1200, confirmations: 2 });
  panel._hass = { states: { "sensor.temperature": { attributes: { unit_of_measurement: "°C" } } } };
  const rule = panel._editingRule;
  rule.value = "-2.5";
  const markup = panel._renderRuleEditor();
  assert.match(markup, /min="0" step="any" data-delta-direction="decrease" value="2.5"/);
  assert.match(markup, /diminue de plus de 2,5 °C sur chacune des 2 tranches/);
  assert.match(panel._ruleSummary(rule), /Diminue de plus de 2,5 °C/);
  const form = formFor(rule);
  const lookup = form.querySelector;
  const field = { value: "2.5", dataset: { deltaDirection: "decrease" } };
  form.querySelector = (selector) => selector === '[data-field="value"]' ? field : lookup(selector);
  const saved = serializeRuleDraft(captureRuleDraftFromForm(form, rule));
  assert.equal(saved.operator, "below");
  assert.equal(saved.value, "-2.5");
  assert.match(ruleToYaml(saved), /value: "-2.5"/);
  for (const raw of ["", "0"]) {
    field.value = raw;
    assert.equal(captureRuleDraftFromForm(form, rule).value, raw);
  }
  field.value = "-2";
  assert.equal(captureRuleDraftFromForm(form, rule).value, "");
  Object.assign(rule, { operator: "above", value: "3" });
  assert.match(panel._renderRuleEditor(), /augmente de plus de 3 °C/);
  Object.assign(rule, { operator: "between", value: ["-2", "3"] });
  assert.match(panel._renderRuleEditor(), /entre -2 °C et 3 °C/);
  assert.doesNotMatch(panel._renderRuleEditor(), /data-delta-direction/);
});

test("period time in state uses duration selectors, simulates in seconds and formats both bounds and results", async () => {
  const panel = historyPanel("fr", "period", { metric: "duration", target_state: "on", window: 1200 });
  const rule = panel._editingRule;
  Object.assign(rule, { operator: "above", value: "900" });
  const markup = panel._renderRuleEditor();
  assert.match(markup, /<ha-selector id="rule-analysis-value"\s+data-duration-value="900" data-duration-min="0" data-duration-max="1200"[^>]+data-field="value"/);
  assert.match(markup, /le temps passé dans l’état « on » dépasse 15 min sur une tranche de 20 min/);
  assert.match(panel._ruleSummary(rule), /15 min/);
  const form = formFor(rule);
  const lookup = form.querySelector;
  const field = { value: { minutes: 15, seconds: 5 }, dataset: { durationValue: "900" }, required: true };
  form.querySelector = (selector) => selector === '[data-field="value"]' ? field : lookup(selector);
  let request;
  panel._api = new AlertManagerApi(() => ({
    callWS: async (message) => { request = message; return { history_days: 7, results: [] }; },
  }));
  await panel._testRule(form);
  assert.equal(request.rule.value, "905");
  assert.equal(request.rule.analysis.target_state, "on");
  assert.equal(request.rule.duration, 0);
  const event = { start: 1767225900, end: null, value: 905 };
  const item = { ...event, entity_id: "sensor.temperature", unit: "s", count: 1, valid: 1, episodes: [event] };
  assert.match(panel._renderRuleTestResult({ history_days: 7, results: [item] }), /15 min 5 s.*15 min 5 s/s);
  field.value = undefined;
  assert.equal(captureRuleDraftFromForm(form, rule).value, "");
  const range = { ...rule, operator: "between", value: ["0", "900"] };
  panel._editingRule = range;
  assert.match(panel._renderRuleEditor(), /rule-analysis-lower-bound.*rule-analysis-upper-bound.*entre 0 s et 15 min/s);
  // The select changes before the previous two fields are replaced.
  form.querySelector = (selector) => selector === '[data-field="value"]' ? null : lookup(selector);
  assert.equal(captureRuleDraftFromForm(form, range).value, "0");
});

test("period entry counts keep raw states, use translated labels and require whole numbers for both bounds", () => {
  const panel = historyPanel("fr", "period", { metric: "count", window: 1200, target_state: "on" });
  const rule = panel._editingRule;
  const door = { entity_id: "binary_sensor.door", attributes: { device_class: "door" } };
  rule.entity_ids = [door.entity_id];
  panel._hass = {
    states: { [door.entity_id]: door, "switch.light": { attributes: {} } },
    formatEntityState: (entity, state) => state === "on" ? entity === door ? "Ouvert" : "Activé" : state,
  };
  Object.assign(rule, { operator: "above", value: "4" });
  const markup = panel._renderRuleEditor();
  assert.match(markup, /<ha-selector id="rule-analysis-target_state"[^>]*required/);
  assert.match(markup, /min="0" step="1"/);
  assert.match(markup, /le nombre de passages à l’état « Ouvert » dépasse 4/);
  assert.match(panel._ruleSummary(rule), /Ouvert/);
  assert.equal(serializeRuleDraft(rule).analysis.target_state, "on");
  rule.entity_ids.push("switch.light");
  assert.match(panel._ruleSummary(rule), / · on · /);
  Object.assign(rule, { operator: "outside", value: ["1", "5"] });
  assert.equal(panel._renderRuleEditor().match(/min="0" step="1"/g)?.length, 2);
  rule.analysis.target_state = "<custom>";
  assert.match(panel._renderRuleEditor(), /&lt;custom&gt;/);
  assert.doesNotMatch(panel._renderRuleEditor(), /<custom>/);
});

test("anomaly entry counts show the translated state and keep its raw value for evaluation", () => {
  const panel = historyPanel("fr", "anomaly", { metric: "count", window: 3600, target_state: "on" });
  const door = { entity_id: "binary_sensor.door", attributes: { device_class: "door" } };
  panel._editingRule.entity_ids = [door.entity_id];
  panel._hass = {
    states: { [door.entity_id]: door },
    formatEntityState: (_, state) => state === "on" ? "Ouvert" : state,
  };
  assert.match(panel._renderRuleEditor(), /nombre de passages à l’état « Ouvert »/);
  assert.match(panel._ruleSummary(panel._editingRule), / · Ouvert · /);
  const dto = serializeRuleDraft(panel._editingRule);
  assert.equal(dto.analysis.target_state, "on");
  assert.equal("operator" in dto, false);
  assert.equal("value" in dto, false);
});

test("clearing the native state picker clears the draft and allows custom states", () => {
  const panel = historyPanel("en", "period", { metric: "count", window: 1200, target_state: "off" });
  const picker = new EventTarget();
  panel.shadowRoot.querySelector = (selector) => selector === "#rule-analysis-target_state" ? picker : null;
  hydrateAnalysis(panel);
  assert.equal(picker.value, "off");
  for (const value of [undefined, "ventilating"]) {
    picker.dispatchEvent(new CustomEvent("value-changed", { detail: { value } }));
    assert.equal(picker.value, value ?? "");
    assert.equal(serializeRuleDraft(panel._editingRule).analysis.target_state, picker.value);
  }
});

test("changing windows removes incompatible steps and subdivisions and restricts new choices", () => {
  const panel = historyPanel("fr", "anomaly", { window: 7200, parts: 4 });
  panel._editingRule.evaluation_interval = 600;
  panel._captureRuleDraft = () => panel._editingRule;
  const controls = {};
  panel._configureSelect = (key, options, value, change) => { controls[key] = { options, value, change }; };
  panel._refreshRuleConditionSection = () => hydrateAnalysis(panel);
  hydrateAnalysis(panel);
  assert.equal(controls["rule-analysis-step"], undefined);
  delete controls["rule-analysis-parts"];
  controls["rule-analysis-window"].change("300");
  assert.equal(controls["rule-analysis-step"], undefined);
  assert.equal(controls["rule-analysis-parts"], undefined);
  assert.equal("parts" in panel._editingRule.analysis, false);
  const html = panel._renderRuleEditor();
  assert.doesNotMatch(html, /rule-analysis-step|rule-analysis-regular|rule-analysis-parts/);
  assert.match(html, /rule-analysis-confirmations/);
  assert.equal(serializeRuleDraft(panel._editingRule).evaluation_interval, undefined);
  assert.equal(controls["rule-analysis-days"], undefined);
});

test("all anomaly references use the same automatic interval in the form, preview and YAML", () => {
  const cases = [[300,300],[600,300],[900,300],[1800,300],[3600,600],[7200,1200],
    [10800,1800],[14400,2400],[21600,3600],[28800,4800],[43200,7200],[86400,14400]];
  for (const [window, interval] of cases) {
    for (const mode of ["previous", "time_slot", "day_type", "same_weekday"]) {
      const analysis = { window, confirmations: 2, metric: "mean" };
      if (mode !== "previous") analysis.reference_mode = mode;
      const panel = historyPanel("fr", "anomaly", analysis);
      const controls = {};
      panel._configureSelect = (key, options, value) => { controls[key] = { options, value }; };
      hydrateAnalysis(panel);
      const dto = serializeRuleDraft(panel._editingRule);
      assert.equal(dto.evaluation_interval, undefined);
      assert.equal(controls["rule-analysis-step"], undefined);
      assert.equal(controls["rule-analysis-confirmations"].options[1].label, "2 fois de suite");
      assert.doesNotMatch(ruleToYaml(dto), /evaluation_interval/);
      const markup = panel._renderRuleEditor();
      assert.ok(markup.includes(`${panel._durationText(interval)} après la première`));
      assert.ok(markup.includes(interval === 3600 ? "toutes les heures" : `toutes les ${panel._durationText(interval)}`));
      assert.doesNotMatch(markup, /rule-analysis-step|rules\.(analysis|preview)\.|NaN|undefined/);
    }
  }
});

test("the window alone controls the check interval across imports and edits", () => {
  const panel = historyPanel("fr", "period", { window: 3600 });
  for (const interval of [0, 3600, 600]) {
    const rule = normalizeRuleDraft({ ...panel._editingRule, evaluation_interval: interval });
    const dto = serializeRuleDraft(captureRuleDraftFromForm(formFor(rule), rule));
    assert.equal(dto.evaluation_interval, undefined);
    assert.doesNotMatch(ruleToYaml(dto), /evaluation_interval/);
  }
});

test("resizing preserves repetitions and resets only incompatible meter subdivisions", () => {
  const panel = historyPanel("fr", "anomaly", { window: 7200, parts: 4, confirmations: 1, direction: "up" });
  const controls = {}, rule = panel._editingRule;
  panel._captureRuleDraft = () => rule;
  panel._configureSelect = (key, options, value, change) => { controls[key] = { options, value, change }; };
  panel._refreshRuleConditionSection = () => hydrateAnalysis(panel);
  hydrateAnalysis(panel);
  controls["rule-analysis-confirmations"].change("3");
  controls["rule-analysis-window"].change("3600");
  assert.equal(rule.analysis.confirmations, 3);
  assert.equal(rule.analysis.parts, 2);
  assert.equal(controls["rule-analysis-confirmations"].options[2].label, "3 fois de suite");
  assert.match(panel._renderRuleEditor(), /3 détections consécutives, soit 20 min après la première.*toutes les 10 min/);
  controls["rule-analysis-window"].change("28800");
  assert.equal(rule.analysis.confirmations, 3);
  assert.equal("parts" in rule.analysis, false);
  assert.match(panel._renderRuleEditor(), /data-timing-reset.*3 détections consécutives, soit 2 h 40 min après la première.*toutes les 1 h 20 min/s);
  assert.ok(!("_timingReset" in serializeRuleDraft(rule)));
});

test("simulate normalizes legacy sensitivity and leaves the replay range to the backend", async () => {
  const panel = historyPanel("fr", "anomaly", { metric: "mean", sensitivity: "custom", min_absolute: 0.02 });
  panel._editingRule.id = "rule-1";
  let request;
  panel._api = new AlertManagerApi(() => ({
    callWS: async (message) => {
      request = message;
      return { history_days: 7, results: [] };
    },
  }));
  await panel._testRule(formFor(panel._editingRule));
  assert.equal(request.type, "alert_manager/rules/test");
  assert.equal(request.rule_id, "rule-1");
  assert.equal("history_days" in request, false);
  assert.equal(request.rule.analysis.confirmations, 2);
  assert.equal(request.rule.analysis.sensitivity, "normal");
  assert.doesNotMatch(ruleToYaml(request.rule), /min_absolute|min_percent|deviations|custom/);
  assert.equal(request.rule.evaluation_interval, undefined);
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
  assert.match(markup, /1 alerte simulée.*7 derniers jours/);
  assert.match(markup, /5 contrôles analysés sur 9/);
  assert.match(markup, /Au-dessus de la plage habituelle/);
  assert.match(markup, /30,5 <span>&lt;img&gt;<\/span>/);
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
  assert.match(missing, /sensor\.&lt;script&gt;/);
  assert.doesNotMatch(missing, /0 alerte|Aucune alerte|NaN|Invalid Date|analysis-track/);
});

test("the compact list separates the confirmation series from active time in both modes", () => {
  const start = Date.UTC(2026, 11, 26, 14, 25) / 1000;
  for (const language of ["fr", "en"]) {
    for (const source of ["period", "anomaly"]) {
      const period = source === "period";
      const panel = historyPanel(language, source, { metric: "change", window: period ? 1200 : 3600, confirmations: 3 });
      panel._hass = { config: { time_zone: "Europe/Paris" } };
      const event = { start, end: start + 1200, value: 0.02, confirmation_values: [0.002, 0.01, 0.02] };
      if (!period) event.band = [0.001, 0.0008, 0.0012];
      const item = { start, end: start + 3600, valid: 20, count: 1, unit: "m³", value: 0, episodes: [event] };
      const markup = panel._renderRuleTestResult({
        history_days: 7, confirmations: 3, evaluation_interval: period ? 1200 : 600, results: [item],
      });
      assert.match(markup, /class="analysis-episodes" expanded/);
      assert.match(markup, /data-sort="start".*data-sort="duration".*data-sort="value"/s);
      assert.match(markup, /data-duration="1200"/);
      assert.equal(markup.match(/<li><small>/g).length, 3);
      assert.doesNotMatch(markup, /NaN|undefined|rules\.analysis\.|table\.(sort|columns)\./);
      if (language === "en") {
        assert.match(markup, period ? /3 consecutive intervals of 20 min/ : /3 consecutive anomalies.*10 min/);
        assert.match(markup, /Active time.*At activation/s);
      } else {
        assert.match(markup, /Durée active.*Au déclenchement.*26 déc\..*15:25 – 15:45.*20 min/s);
        if (period) {
          assert.match(markup, /3 tranches consécutives de 20 min/);
          assert.match(markup, /14:45<\/small> 2 L.*15:05<\/small> 10 L.*15:25<\/small> 20 L/s);
        } else {
          assert.match(markup, /3 anomalies consécutives dans le même sens, à 10 min/);
          assert.match(markup, /15:05<\/small> 0,002 m³.*15:15<\/small> 0,01 m³.*15:25<\/small> 0,02 m³.*Médiane/s);
        }
      }
    }
  }
});

test("sorting a simulation uses numeric readings, leaves open durations last and retains row details", () => {
  const row = (start, duration, value) => ({ dataset: { start, duration, value } });
  const open = row("110", "", "2");
  const short = row("100", "300", "10");
  const long = row("90", "1200", "2");
  const list = { children: [open, short, long], append(...rows) { this.children = rows; } };
  const panel = { querySelector: () => list, querySelectorAll: () => controls };
  const controls = ["start", "duration", "value"].map((sort) => ({
    dataset: { sort, order: sort === "start" ? "desc" : "" }, closest: () => panel,
    setAttribute() {}, querySelector() { return this; },
  }));
  const sortBy = (index) => sortAnalysisEpisodes(controls[index], (key) => key);
  sortBy(1);
  assert.deepEqual(list.children, [long, short, open]);
  assert.equal(controls[1].textContent, "table.sort.desc");
  sortBy(1);
  assert.deepEqual(list.children, [short, long, open]);
  assert.equal(controls[1].textContent, "table.sort.asc");
  sortBy(2);
  assert.deepEqual(list.children, [short, open, long]);
  assert.equal(controls[1].hidden, true);
  sortBy(0);
  assert.deepEqual(list.children, [open, short, long]);
});

test("the simulation separates overall coverage from the latest reading and its reference days", () => {
  const panel = historyPanel("fr", "anomaly");
  panel._hass = { config: { time_zone: "Europe/Paris" } };
  const start = Date.parse("2026-12-28T13:30:00Z") / 1000;
  const item = { entity_id: "sensor.infra_vmc_energie", unit: "kWh", reference_mode: "time_slot",
    start, end: start + 3600, valid: 492, learning: 516, missing: 0, count: 0, episodes: [],
    reference_count: 10, value: 0.01143, match: false, band: [0.01147, 0.00918, 0.01376] };
  const markup = panel._renderRuleTestResult({ history_days: 7, results: [item] });
  assert.match(markup, /Aucune alerte simulée.*7 derniers jours/);
  assert.match(markup, /<ha-expansion-panel class="analysis-coverage">/);
  assert.match(markup, /492 contrôles analysés sur 1\s008/);
  assert.match(markup, /En apprentissage · 516/);
  assert.match(markup, /28 déc\. 2026 · 14:30 – 15:30/);
  assert.match(markup, /0,01143 <span>kWh/);
  assert.match(markup, /Dans la plage habituelle/);
  assert.match(markup, /--analysis-position: 49\.38\d+%/);
  assert.match(markup, /0,00918.*Borne basse.*0,01147.*Médiane.*0,01376.*Borne haute/);
  assert.match(markup, /10 jours de référence pour ce créneau/);
  assert.doesNotMatch(markup, /class="rule-test-entity"|analysis-episodes|rules\.analysis\./);
});

test("the gauge compares the reading, not the alert state, and handles flat or missing references", () => {
  const panel = historyPanel("en", "anomaly");
  const item = { entity_id: "sensor.temperature", start: 1767222000, end: 1767225600, unit: "°C",
    valid: 1, missing: 0, learning: 0, count: 0, episodes: [], band: [-3, -6, 0], match: false };
  const display = (value, changes = {}) => panel._renderRuleTestResult({
    history_days: 1, results: [{ ...item, value, ...changes }],
  });
  for (const [value, position] of [[-6, 15], [-3, 50], [0, 85]]) {
    const markup = display(value);
    assert.match(markup, /No simulated alerts.*Last 24 hours/);
    assert.match(markup, /Within the usual range/);
    assert.match(markup, /class="analysis-status in-range"/);
    assert.ok(markup.includes(`--analysis-position: ${position}%`));
    assert.doesNotMatch(markup, /analysis-coverage|rules\.analysis\./);
  }
  assert.match(display(-100), /Below the usual range[\s\S]*--analysis-position: 0%/);
  assert.match(display(100), /Above the usual range[\s\S]*--analysis-position: 100%/);
  for (const value of [-100, 100]) assert.doesNotMatch(display(value), /analysis-status in-range/);
  const flat = display(0, { band: [0, 0, 0] });
  assert.match(flat, /Within the usual range[\s\S]*Median · 0 °C/);
  assert.doesNotMatch(flat, /analysis-track|NaN|Infinity/);
  const skipped = display(-3, { match: null, missing: 1 });
  assert.match(skipped, /Check not evaluated/);
  assert.doesNotMatch(skipped, /analysis-track|Within the usual range/);
  assert.doesNotMatch(display(0, { band: null }), /analysis-track|analysis-status/);
});

test("the simulation marker follows the range status and normal readings use the theme text color", () => {
  const styles = ruleEditorStyles.replace(/\s+/g, " ");
  const normal = ".analysis-reading:has(.analysis-status.in-range)";
  assert.ok(styles.includes(normal + " { --range-color: var(--success-color); --reading-color: color-mix("));
  assert.ok(styles.includes(normal + " .analysis-value { color: var(--primary-text-color);"));
  assert.match(styles, /\.analysis-status \{[^}]*color: var\(--reading-color\)/);
  assert.match(styles, /\.analysis-track span \{[^}]*background: var\(--reading-color\)/);
  assert.match(styles, /\.analysis-track \{[^}]*var\(--range-color, var\(--secondary-text-color\)\)/);
});

test("multi-entity replay keeps each history, errors and limited episode list separate", () => {
  const panel = historyPanel("en", "anomaly");
  const event = { start: 1767225900, end: 1767229500, value: 30, band: [20, 16, 24] };
  const item = { entity_id: "sensor.first", unit: "°C", start: 1767222000, end: 1767225600,
    valid: 500, missing: 0, learning: 0, count: 101, episodes: Array(100).fill(event), value: 21, band: event.band };
  const markup = panel._renderRuleTestResult({ history_days: 30, results: [item,
    { ...item, entity_id: "sensor.second", valid: 0, learning: 500, match: null, count: 0, episodes: [] },
    { entity_id: "sensor.third", error: "recorder_history_truncated" },
  ] });
  assert.match(markup, /101 simulated alerts.*Last 30 days/);
  assert.equal(markup.match(/class="rule-test-entity"/g).length, 2);
  assert.equal(markup.match(/class="analysis-episode"/g).length, 100);
  assert.match(markup, /sensor\.first.*101 alerts/);
  assert.match(markup, /Only the last 100 episodes/);
  assert.match(markup, /sensor\.second.*Insufficient data/);
  assert.match(markup, /sensor\.third/);
  assert.doesNotMatch(markup, /undefined|NaN|rules\.analysis\./);
});

test("anomaly drafts compare with a baseline using only the three preset sensitivities", () => {
  for (const language of ["en", "fr"]) {
    const period = historyPanel(language, "period", { window: 7200, confirmations: 11 });
    const simple = period._renderRuleEditor();
    assert.match(simple, /rule-operator/);
    assert.doesNotMatch(simple, /rule-analysis-(reference_mode|reference_periods|sensitivity|threshold|direction)/);
    const panel = historyPanel(language, "anomaly", {
      window: 7200, parts: 4, confirmations: 11, reference_mode: "time_slot", direction: "up",
    });
    const rule = panel._editingRule;
    const original = serializeRuleDraft(rule);
    const controls = {};
    panel._captureRuleDraft = () => rule;
    panel._clearRuleEditorError = panel._clearRuleTestResult = () => {};
    panel._configureSelect = (key, options, value, change) => { controls[key] = { options, value, change }; };
    panel._refreshRuleConditionSection = () => hydrateAnalysis(panel);
    hydrateAnalysis(panel);
    const mode = "rule-analysis-reference_mode";
    assert.equal(controls[mode].value, "time_slot");
    assert.deepEqual(controls[mode].options.map((item) => item.value), ["previous", "time_slot", "day_type", "same_weekday"]);
    assert.equal(controls[mode].options[1].label, language === "fr" ? "Même créneau horaire" : "Same time of day");
    const markup = panel._renderRuleEditor();
    assert.match(markup, /rule-analysis-reference_mode.*rule-analysis-direction.*rule-analysis-sensitivity.*rule-analysis-confirmations.*data-rule-preview/s);
    assert.match(markup, language === "fr" ? /Jours de référence/ : /Reference days/);
    assert.doesNotMatch(markup, /rule-operator|rules\.analysis\./);
    assert.equal(original.analysis.reference_periods, 14);
    assert.equal(original.analysis.sensitivity, "normal");
    assert.doesNotMatch(markup, /rule-advanced|rule-analysis-(threshold|regular|parts|min_percent|min_absolute|deviations)/);
    assert.doesNotMatch(ruleToYaml(original), /operator:|value:/);
    const sensitivity = controls["rule-analysis-sensitivity"];
    assert.deepEqual(sensitivity.options.map((o) => o.value), ["high", "normal", "low"]);
    for (const preset of ["high", "normal", "low"]) {
      sensitivity.change(preset);
      const dto = serializeRuleDraft(normalizeRuleDraft(rule));
      assert.deepEqual(dto.analysis, { ...original.analysis, sensitivity: preset });
      assert.doesNotMatch(ruleToYaml(dto), /operator:|min_percent|min_absolute|deviations/);
    }
    controls[mode].change("previous");
    assert.equal(serializeRuleDraft(rule).evaluation_interval, undefined);
    assert.equal(rule.analysis.confirmations, 11);
    assert.doesNotMatch(panel._renderRuleEditor(), /rule-analysis-step/);
    assert.doesNotMatch(ruleToYaml(serializeRuleDraft(rule)), /reference_mode|evaluation_interval/);
  }
});

test("existing anomaly filters stay in the summary and YAML without hidden editor controls", () => {
  for (const parts of [1, 6]) {
    for (const comparison of [{}, { operator: "above", value: "0.0059" }, { operator: "between", value: ["0", "1"] }]) {
      const panel = historyPanel("fr", "anomaly", { window: 7200, confirmations: 10, metric: "change", parts });
      const rule = Object.assign(panel._editingRule, comparison);
      const html = panel._renderRuleEditor();
      assert.equal(html.includes("chaque tranche de 20 min"), parts === 6);
      assert.equal(html.includes("en mode YAML."), parts === 6 || Boolean(comparison.operator));
      assert.doesNotMatch(html, /rule-advanced|rule-operator|rule-analysis-(parts|regular|threshold)|data-interval-hint/);
      const form = formFor(rule, { name: "Updated" });
      const lookup = form.querySelector;
      form.querySelector = (q) => /data-field="(operator|value)"/.test(q) ? null : lookup(q);
      const saved = serializeRuleDraft(captureRuleDraftFromForm(form, rule));
      assert.equal(saved.name, "Updated");
      assert.equal(saved.operator, comparison.operator);
      assert.deepEqual(saved.value, comparison.value);
      assert.equal(saved.analysis.parts ?? 1, parts);
      assert.equal(ruleToYaml(saved).includes('"parts"'), parts === 6);
    }
  }
});

test("changing anomaly units removes incompatible legacy filters with a visible warning", () => {
  const panel = historyPanel("fr", "anomaly", { metric: "change", window: 7200, parts: 4 });
  const rule = panel._editingRule;
  Object.assign(rule, { operator: "below", value: "10" });
  const controls = {};
  panel._captureRuleDraft = () => rule;
  panel._configureSelect = (key, options, value, change) => { controls[key] = change; };
  panel._refreshRuleConditionSection = () => hydrateAnalysis(panel);
  hydrateAnalysis(panel);
  controls["rule-analysis-metric"]("count");
  const dto = serializeRuleDraft(rule);
  assert.equal("operator" in dto, false);
  assert.equal("value" in dto, false);
  assert.equal("parts" in dto.analysis, false);
  assert.equal("_thresholdReset" in dto, false);
  assert.match(panel._renderRuleEditor(), /Le seuil fixe a été retiré.*hausses régulières/s);
});

test("no analysis window offers meter subdivisions or a fixed threshold for new anomalies", () => {
  for (const window of [300,600,900,1800,3600,7200,10800,14400,21600,28800,43200,86400]) {
    const panel = historyPanel("fr", "anomaly", { window, metric: "change" });
    const controls = {};
    panel._configureSelect = (key, options) => { controls[key] = options; };
    hydrateAnalysis(panel);
    assert.equal(controls["rule-analysis-parts"], undefined);
    assert.doesNotMatch(panel._renderRuleEditor(), /rule-advanced|rule-analysis-(regular|parts|threshold)|data-interval-hint|rule-operator/);
    assert.doesNotMatch(ruleToYaml(serializeRuleDraft(panel._editingRule)), /"parts"|operator:|value:|min_percent|min_absolute|deviations/);
  }
});

test("anomaly comparison preserves sensitivity and keeps time slots for rolling 24-hour windows", () => {
  const panel = historyPanel("en", "anomaly", {
    metric: "mean", window: 3600, reference_periods: 21, direction: "down", sensitivity: "low",
  });
  const controls = {};
  panel._configureSelect = (key, options, value, change) => { controls[key] = { options, value, change }; };
  panel._captureRuleDraft = () => panel._editingRule;
  panel._refreshRuleConditionSection = () => hydrateAnalysis(panel);
  hydrateAnalysis(panel);
  const control = controls["rule-analysis-reference_mode"];
  assert.equal(control.value, "previous");
  control.change("time_slot");
  const dto = serializeRuleDraft(panel._editingRule);
  assert.equal(dto.analysis.reference_mode, "time_slot");
  assert.equal(dto.analysis.reference_periods, 21);
  assert.equal(dto.analysis.sensitivity, "low");
  assert.equal(dto.analysis.direction, "down");
  controls["rule-analysis-window"].change("86400");
  assert.deepEqual(controls["rule-analysis-reference_mode"].options.map((item) => item.value),
    ["time_slot", "day_type", "same_weekday"]);
  assert.equal(controls["rule-analysis-reference_mode"].value, "time_slot");
  assert.equal(serializeRuleDraft(panel._editingRule).analysis.reference_mode, "time_slot");
  assert.equal(serializeRuleDraft(panel._editingRule).analysis.reference_periods, 21);
});

test("weekday comparisons adapt the reference, summary and YAML to the selected window", () => {
  for (const language of ["en", "fr"]) {
    const panel = historyPanel(language, "anomaly", { window: 7200, reference_mode: "time_slot", metric: "change" });
    const rule = panel._editingRule;
    const controls = {};
    panel._configureSelect = (key, options, value, change) => { controls[key] = { options, value, change }; };
    panel._captureRuleDraft = () => rule;
    panel._refreshRuleConditionSection = () => hydrateAnalysis(panel);
    hydrateAnalysis(panel);
    const mode = "rule-analysis-reference_mode";
    const change = (value) => controls[mode].change(value);
    change("day_type");
    assert.equal(rule.analysis.reference_periods, 28);
    assert.equal(serializeRuleDraft(rule).evaluation_interval, undefined);
    assert.match(renderRulePreview(rule, panel._t), /28 .*week-?end/i);
    assert.match(analysisSummary(rule, panel._t), /week-?end/i);
    assert.match(ruleToYaml(serializeRuleDraft(rule)), /"reference_mode": "day_type"/);
    change("same_weekday");
    assert.equal(rule.analysis.reference_periods, 8);
    assert.equal(serializeRuleDraft(rule).evaluation_interval, undefined);
    assert.match(panel._renderRuleEditor(), /Semaines de référence|Reference weeks/);
    assert.match(renderRulePreview(rule, panel._t), /8 (semaines|weeks)/);
    assert.match(analysisSummary(rule, panel._t), /Même jour et même créneau|Same weekday and time/);
    rule.analysis.reference_periods = 12;
    controls["rule-analysis-window"].change("86400");
    assert.equal(serializeRuleDraft(rule).evaluation_interval, undefined);
    assert.equal(rule.analysis.reference_periods, 12);
    assert.equal(controls[mode].value, "same_weekday");
    assert.deepEqual(controls[mode].options.map((o) => o.label), language === "fr"
      ? ["Même heure les jours précédents", "Même heure · semaine/week-end", "Même jour et même heure"]
      : ["Same time on previous days", "Same time · weekday or weekend", "Same weekday and time"]);
    assert.doesNotMatch(panel._renderRuleEditor(), /rule-analysis-step|rules\.(analysis|preview)\./);
    assert.match(analysisSummary(rule, panel._t), /Même jour et même heure|Same weekday and time/);
    assert.match(renderRulePreview(rule, panel._t), /12 (semaines|weeks)/);
    const yaml = ruleToYaml(serializeRuleDraft(rule));
    assert.match(yaml, /"reference_mode": "same_weekday"/);
    assert.doesNotMatch(yaml, /evaluation_interval/);
    change("day_type");
    assert.equal(rule.analysis.reference_periods, 28);
    assert.match(renderRulePreview(rule, panel._t), /28 .*week-?end/i);
    change("time_slot");
    assert.equal(rule.analysis.reference_periods, 30);
    assert.match(ruleToYaml(serializeRuleDraft(rule)), /"reference_mode": "time_slot"/);
  }
});

test("24 h replay shows both local dates and shorter slots show the starting weekday", () => {
  const panel = historyPanel("fr", "anomaly");
  const start = Date.parse("2026-12-20T23:00:00Z") / 1000;
  const item = { entity_id: "sensor.meter", unit: "m³", reference_mode: "same_weekday",
    start, end: start + 86400, window: 86400, valid: 1, missing: 0, learning: 0, reference_count: 8,
    count: 1, episodes: [{ start: start + 86700, window_start: start, window_end: start + 86400, reference_count: 7 }] };
  const display = () => renderAnalysisResult({ history_days: 7, results: [item] },
    { t: panel._t, language: "fr", timeZone: "Europe/Paris" });
  assert.match(display(), /21\/12\/2026 00:00 – 22\/12\/2026 00:00[\s\S]*8 jours de référence pour ce créneau/);
  assert.match(display(), /Du 21\/12\/2026 00:00 au 22\/12\/2026 00:00 · 7 jours de référence/);
  assert.doesNotMatch(display(), /00:00 – 00:00|undefined|NaN|rules\.analysis\./);
  Object.assign(item, { reference_mode: "day_type", window: 7200, end: start + 7200, count: 0, episodes: [] });
  assert.match(display(), /lundi 21 déc\. 2026 · 00:00 – 02:00[\s\S]*8 jours de référence pour ce créneau/);
});

test("time slot simulations send the unsaved mode and show the actual local window and coverage", async () => {
  const panel = historyPanel("fr", "anomaly", { metric: "change", parts: 4, window: 7200 });
  Object.assign(panel._editingRule, { operator: "above", value: "0.0059" });
  panel._hass = { config: { time_zone: "Europe/Paris" } };
  const form = formFor(panel._editingRule);
  const lookup = form.querySelector;
  const fields = {
    "rule-analysis-reference_mode": "time_slot", "rule-analysis-reference_periods": "12",
    "rule-analysis-sensitivity": "normal",
  };
  form.querySelector = (selector) => {
    const key = selector.match(/^\[data-field="([^"]+)"\]$/)?.[1];
    return key in fields ? { value: fields[key] } : lookup(selector);
  };
  const start = Date.UTC(2026, 11, 19, 0, 20) / 1000;
  let request;
  panel._api.testRule = async (rule, id, days) => {
    request = { rule, days };
    return { history_days: 7, results: [{
      entity_id: "sensor.meter", unit: "m³", reference_mode: "time_slot",
      start: start + 3600, end: start + 10800, value: 0.001,
      valid: 20, missing: 0, learning: 3, reference_count: 9, band: [0, 0, 0],
      count: 1, episodes: [{
        start: start + 7500, end: null, value: 0.024, band: [0, 0, 0],
        window_start: start, window_end: start + 7200, reference_count: 8,
      }],
    }] };
  };
  await panel._testRule(form);
  assert.equal(request.days, undefined);
  assert.equal(request.rule.analysis.reference_mode, "time_slot");
  assert.equal(request.rule.analysis.reference_periods, 12);
  assert.equal(request.rule.analysis.parts, 4);
  assert.equal(request.rule.operator, "above");
  assert.equal(request.rule.value, "0.0059");
  assert.equal(request.rule.evaluation_interval, undefined);
  const markup = panel._renderRuleTestResult();
  assert.match(markup, /Créneau 01:20 – 03:20 · 8 jours de référence/);
  assert.match(markup, /19 déc\. 2026 · 02:20 – 04:20[\s\S]*9 jours de référence pour ce créneau/);
  assert.match(markup, /moins de sept jours de référence/);
  assert.doesNotMatch(markup, /undefined|NaN|rules\.analysis\./);
});

test("the historical editor puts Simulate beside Save with no range picker and shows results above the rule", () => {
  for (const language of ["fr", "en"]) {
    const panel = historyPanel(language, "anomaly", {
      metric: "change", window: 86400, direction: "up", confirmations: 2,
      sensitivity: "custom", min_percent: 35, min_absolute: 0, deviations: 3, reference_periods: 14,
    });
    panel._hass = { states: { "sensor.temperature": { attributes: { unit_of_measurement: "m³" } } } };
    panel._ruleTestLoading = true;
    const html = panel._renderRuleEditor();
    assert.equal(html.match(/data-action="test-rule"/g).length, 1);
    assert.equal(html.match(/data-rule-test-result/g).length, 1);
    assert.doesNotMatch(html, /rule-analysis-days|analysis-simulation/);
    assert.ok(html.indexOf("data-rule-test-result") < html.indexOf("rule-information"));
    const footer = html.split('class="actions side-drawer-actions rule-editor-actions"')[1];
    assert.match(footer, /data-action="test-rule" disabled loading[\s\S]+mdi:play[\s\S]+data-action="save-rule"/);
    assert.match(footer, language === "fr" ? /7 derniers jours sans envoyer de notification.*[\s\S]*Simuler/ : /last 7 days without sending notifications.*[\s\S]*Simulate/);
    assert.match(html, /ha-dropdown id="rule-source"/);
    assert.doesNotMatch(html, /rule-advanced|data-analysis-margins|rule-analysis-(min_absolute|min_percent|deviations)/);
    assert.match(html, /aria-controls="analysis-help"/);
    assert.match(html, /id="analysis-help" hidden/);
    assert.match(html, /rule-analysis-reference_periods"[^>]+inset-label/);
    assert.match(html, language === "fr"
      ? /2 détections consécutives, soit 4 h après la première[\s\S]*14 derniers jours\. Vérification automatique toutes les 4 h/
      : /2 consecutive matches, 4 h after the first detection[\s\S]*14 days\. Checked every 4 h/);
    assert.doesNotMatch(html, /rules\.(preview|analysis)\.|\{(count|duration|subject)\}/);
    assert.equal(panel._editingRule.analysis.sensitivity, "normal");
    assert.doesNotMatch(ruleToYaml(panel._editingRule), /min_percent|min_absolute|deviations|custom/);
  }
});

test("anomaly preview combines a rolling threshold with the direction and reference", () => {
  const panel = historyPanel("fr", "anomaly", {
    metric: "change", window: 7200, parts: 4, confirmations: 11, direction: "up",
    reference_mode: "time_slot", reference_periods: 14,
  });
  const dto = { ...panel._editingRule, operator: "above", value: "0.0059", evaluation_interval: 600 };
  const markup = renderRulePreview(dto, panel._t, "m³", "fr");
  assert.match(markup, /le cumul sur 2 h est au-dessus de la normale et dépasse 5,9 L.*11 détections consécutives, soit 3 h 20 min après la première/);
  assert.match(markup, /2 h.*Le compteur doit augmenter dans chaque tranche de 30 min.*14 derniers jours.*Vérification automatique toutes les 20 min/);
  assert.doesNotMatch(markup, /00 h 05|détections de suite|5 min de décalage/);
  assert.doesNotMatch(renderRulePreview({ ...dto, analysis: { ...dto.analysis, window: 86400, reference_mode: undefined } }, panel._t), /00 h 05|jours de suite/);
  assert.match(renderRulePreview({ ...dto, value: "" }, panel._t), /Complétez/);
  assert.equal(dto.value, "0.0059");
});

test("history labels describe the comparison and show the length of each meter interval", () => {
  for (const language of ["fr", "en"]) {
    const panel = historyPanel(language, "anomaly", { metric: "change", window: 7200, parts: 4, reference_mode: "day_type" });
    Object.assign(panel._editingRule, { operator: "above", value: "0.0059" });
    panel._hass = { states: { "sensor.temperature": { attributes: { unit_of_measurement: "m³" } } } };
    const controls = {};
    panel._configureSelect = (key, options) => { controls[key] = options; };
    hydrateAnalysis(panel);
    const labels = (key) => controls[`rule-analysis-${key}`].map((item) => item.label);
    assert.deepEqual(labels("direction"), language === "fr"
      ? ["Dans les deux sens", "Plus que d’habitude", "Moins que d’habitude"]
      : ["Either direction", "Higher than usual", "Lower than usual"]);
    assert.equal(labels("metric")[0], language === "fr" ? "Cumul" : "Meter total");
    assert.equal(controls["rule-analysis-parts"], undefined);
    const markup = panel._renderRuleEditor();
    assert.match(markup, language === "fr"
      ? /Période analysée.*Comparer avec.*Historique utilisé.*Alerter si.*Répétition.*chaque tranche de 30 min.*YAML/s
      : /Analysis period.*Compare with.*History used.*Alert when.*Repetition.*every 30 min.*YAML/s);
    assert.doesNotMatch(markup, /rule-operator|rule-analysis-(regular|threshold|parts)|value="0.0059"/);
    assert.match(markup, language === "fr" ? /5,9 L/ : /5\.9 L/);
    assert.doesNotMatch(markup, /rules\.(preview|analysis)\.|\{(count|duration|subject)\}/);
    assert.equal(serializeRuleDraft(panel._editingRule).value, "0.0059");
  }
});

test("only sub-cubic-metre totals use litres in the anomaly summary", () => {
  const panel = historyPanel("fr", "anomaly", { metric: "change", window: 7200 });
  const preview = (value, { unit = "m³", metric = "change", operator = "above" } = {}) =>
    renderRulePreview({ ...panel._editingRule, operator, value, analysis: { metric, window: 7200 } }, panel._t, unit, "fr");
  assert.match(preview("0.0041"), /dépasse 4,1 L\./);
  assert.match(preview("1"), /dépasse 1 m³\./);
  assert.match(preview("1.2"), /dépasse 1,2 m³\./);
  assert.match(preview("0.0059", { unit: "kWh" }), /0,0059 kWh/);
  assert.match(preview("0.0059", { metric: "mean" }), /0,0059 m³/);
  assert.match(preview("0.0059", { unit: "" }), /0,0059\.<\/div>/);
  assert.match(preview(["0.001", "0.05"], { operator: "between" }), /entre 1 L et 50 L/);
  assert.match(preview(["0.5", "1.5"], { operator: "outside" }), /0,5 m³.*1,5 m³/);
  assert.match(renderRulePreview(draft({ operator: "above", value: "0.0059" }), panel._t, "m³", "fr"), /0,0059 m³/);
});

test("the selector and live preview count the first detection in a one-hour window", () => {
  for (const language of ["fr", "en"]) {
    const fr = language === "fr";
    const panel = historyPanel(language, "anomaly", {
      metric: "change", window: 3600, reference_mode: "time_slot", direction: "both", confirmations: 1,
    });
    const html = panel._renderRuleEditor();
    assert.match(html, /id="rule-analysis-confirmations".*data-rule-preview/s);
    assert.doesNotMatch(html, /analysis-confirmations-help/);
    assert.match(html, fr
      ? /La période est glissante.*repart de zéro.*toutes les 10 min/s
      : /rolling window.*resets the count.*every 10 min/s);
    const preview = {}, controls = {};
    const section = { querySelector: (key) => key === "[data-rule-preview]" ? preview : null };
    panel.shadowRoot.querySelector = (key) => key === "[data-rule-condition-section]" ? section : null;
    panel._captureRuleDraft = () => panel._editingRule;
    panel._configureSelect = (key, options, value, change) => { controls[key] = { options, value, change }; };
    panel._refreshRuleConditionSection = () => assert.fail("changing repetitions must preserve focus");
    panel._hydrateRuleEditorControls();
    const timing = controls["rule-analysis-confirmations"];
    assert.equal(timing.options[2].label, fr ? "3 fois de suite" : "3 times in a row");
    timing.change("3");
    assert.match(preview.innerHTML, fr
      ? /cumul sur 1 h.*3 détections consécutives dans le même sens, soit 20 min après la première.*toutes les 10 min/
      : /over 1 h.*3 consecutive matches in the same direction, 20 min after the first detection.*every 10 min/);
    assert.equal(serializeRuleDraft(panel._editingRule).analysis.confirmations, 3);
    timing.change("1");
    assert.match(preview.innerHTML, fr ? /Alerte dès la première détection/ : /Alert on the first detection/);
    assert.doesNotMatch(preview.innerHTML, /20 min|30 min|undefined|NaN|\{\w+\}/);
  }
});

test("the main anomaly repetition selector preserves all 12 numeric confirmation counts", () => {
  for (const language of ["fr", "en"]) {
    const fr = language === "fr";
    const panel = historyPanel(language, "anomaly", {
      window: 7200, confirmations: 10, reference_mode: "time_slot",
    });
    const rule = panel._editingRule;
    const controls = {};
    panel._captureRuleDraft = () => rule;
    panel._configureSelect = (key, options, value, change) => { controls[key] = { options, value, change }; };
    const preview = () => renderRulePreview(rule, panel._t, "m³", language);
    const html = panel._renderRuleEditor();
    assert.match(html, /ha-select id="rule-analysis-confirmations"/);
    assert.doesNotMatch(html, /rule-advanced|rule-analysis-(step|regular|parts|threshold)/);
    panel.shadowRoot.querySelector = (key) => key === "#rule-analysis-confirmations" ? controls[key.slice(1)] : null;
    panel._refreshRuleConditionSection = () => assert.fail("changing frequency must keep the selector mounted");
    hydrateAnalysis(panel);
    const timing = controls["rule-analysis-confirmations"];
    assert.equal(timing.value, "10");
    assert.deepEqual(timing.options.map((o) => o.value), Array.from({ length: 12 }, (_, i) => String(i + 1)));
    assert.equal(timing.options[0].label, fr ? "1 fois" : "Once");
    assert.equal(timing.options[9].label, fr ? "10 fois de suite" : "10 times in a row");
    assert.match(preview(), fr ? /10 détections consécutives.*3 h après la première/ : /10 consecutive matches.*3 h after the first detection/);
    timing.change("1");
    assert.equal(serializeRuleDraft(rule).analysis.confirmations, 1);
    assert.match(preview(), fr ? /Alerte dès la première détection/ : /Alert on the first detection/);
    assert.doesNotMatch(preview(), /0 s|3 h|<strong>|consécutives|consecutive/);
    timing.change("12");
    assert.match(preview(), fr ? /12 détections consécutives.*3 h 40 min/ : /12 consecutive matches.*3 h 40 min/);
    assert.equal(serializeRuleDraft(rule).analysis.confirmations, 12);
    assert.match(ruleToYaml(serializeRuleDraft(rule)), /"confirmations": 12/);
  }
});

test("24 hour anomalies always use a rolling four-hour schedule", () => {
  const panel = historyPanel("fr", "anomaly", { window: 86400, confirmations: 3, direction: "up" });
  const controls = {};
  const rule = panel._editingRule;
  rule.evaluation_interval = 86400;
  panel._captureRuleDraft = () => rule;
  panel._configureSelect = (key, options, value, change) => { controls[key] = { options, value, change }; };
  panel.shadowRoot.querySelector = (key) => key === "#rule-analysis-confirmations" ? controls[key.slice(1)] : null;
  panel._refreshRuleConditionSection = () => assert.fail("changing frequency must keep the selector mounted");
  hydrateAnalysis(panel);
  const label = (n) => controls["rule-analysis-confirmations"].options[n - 1].label;
  assert.equal(label(1), "1 fois");
  assert.equal(label(3), "3 fois de suite");
  assert.match(renderRulePreview(rule, panel._t), /3 détections consécutives, soit 8 h après la première.*toutes les 4 h/);
  assert.equal(controls["rule-analysis-step"], undefined);
  assert.doesNotMatch(ruleToYaml(serializeRuleDraft(rule)), /evaluation_interval/);
  assert.equal(serializeRuleDraft(rule).analysis.confirmations, 3);
  assert.doesNotMatch(renderRulePreview(rule, panel._t), /48 h|détections de suite/);
});

test("the live sentence reflects the draft, escapes user values and never evaluates Jinja", () => {
  const t = historyPanel("fr", "anomaly")._t;
  const describe = (options) => renderRulePreview(draft(options), t, "°C", "fr");
  assert.match(describe({}), /l’état passe sous 19 °C.*10 min/);
  assert.match(describe({ source: "value", attribute: "x<y", operator: "contains", value: ["<script>", "on"] }), /x&lt;y.*&lt;script&gt;.* ou .*on/);
  assert.match(describe({ source: "value", operator: "between", value: ["0", "7"] }), /entre 0 °C et 7 °C/);
  assert.match(describe({ source: "value_variation", value: "0", condition_template: "{{ x }}" }), /variation de l’état.*0 °C.*Jinja/);
  assert.match(describe({ source: "value_transition", from_value: "off", to_value: "on" }), /off.*on.*garde cette valeur pendant 10 min/);
  assert.match(describe({ source: "value_sequence", sequence_timeout: 3600, steps: [{}, {enabled:false}, {}] }), /2 étapes actives.*1 h/);
  assert.match(describe({ source: "value_sequence", steps: [{enabled:false}] }), /Aucune alerte possible/);
  assert.match(describe({ source: "unchanged" }), /l’état et tous les attributs restent inchangés/);
  assert.match(describe({ operator: "unchanged" }), /l’état ne change pas/);
  const template = describe({ source: "jinja", condition_template: "{{ secret }}" });
  assert.match(template, /condition Jinja.*10 min/);
  assert.doesNotMatch(template, /secret/);
});

test("draft edits update the summary in place and preserve the original numeric inputs", () => {
  const panel = historyPanel("fr", "anomaly", { window: 86400, confirmations: 2, sensitivity: "custom" });
  const preview = {};
  const elements = { "[data-rule-preview]": preview };
  const section = { querySelector: (selector) => elements[selector] };
  panel.shadowRoot.querySelector = (selector) => selector === "[data-rule-condition-section]" ? section : null;
  panel._captureRuleDraft = () => { panel._editingRule.analysis.confirmations = 3; };
  panel._refreshRuleEditor = panel._refreshRuleConditionSection = () => assert.fail("input focus must survive edits");
  panel._handleRuleInput({ target: { closest: () => true } });
  assert.match(preview.innerHTML, /3 détections consécutives dans le même sens, soit 8 h après la première/);
  assert.equal(panel._editingRule.analysis.sensitivity, "normal");
  const markup = panel._renderRuleEditor();
  assert.match(markup, /ha-select id="rule-analysis-confirmations"[^>]+label="Répétition"/);
  assert.doesNotMatch(markup, /ha-input [^>]*id="rule-analysis-confirmations"/);
});

test("historical time and event metrics use seconds or counts instead of the sensor unit", () => {
  const panel = historyPanel("fr", "anomaly", { metric: "duration", window: 7200, target_state: "on", sensitivity: "custom", reference_mode: "time_slot" });
  Object.assign(panel._editingRule, { operator: "below", value: "19" });
  panel._hass = { states: { "sensor.temperature": { attributes: { unit_of_measurement: "°C" } } } };
  const duration = panel._renderRuleEditor();
  assert.match(duration, /temps passé.*on.*19 s/);
  assert.match(duration, /ha-selector id="rule-analysis-target_state"/);
  assert.doesNotMatch(duration, /°C|data-duration-value/);
  panel._editingRule.analysis.metric = "count";
  const count = panel._renderRuleEditor();
  assert.match(count, /nombre de passages.*on/);
  assert.doesNotMatch(count, /°C|19 s/);
});

test("simulation results scroll to the top of the editor and errors reopen collapsed inputs", () => {
  const panel = historyPanel("en", "anomaly");
  let scrolled;
  const form = {
    scrollTop: 210, scrollTo: ({ top }) => { scrolled = top; },
  };
  const result = {};
  panel.shadowRoot.querySelector = (selector) => ({ "#rule-form": form, "[data-rule-test-result]": result })[selector];
  panel._updateRuleTestDisplay({scroll:true});
  assert.equal(scrolled, 0);
  const advanced = {expanded:false};
  const field = { reportValidity: () => false, closest: (name) => name.split(", ").includes(".rule-advanced") ? advanced : null };
  form.querySelectorAll = (selector) => selector === "ha-input" ? [field] : [];
  assert.equal(panel._reportFormValidity(form), false);
  assert.equal(advanced.expanded, true);
});

test("the native source menu handles one selection once and ignores irrelevant events", () => {
  const panel = historyPanel("en", "anomaly");
  const calls = [];
  const menu = {
    localName: "ha-dropdown",
    addEventListener(type, cb) { assert.equal(type, "wa-select"); this.choose = cb; },
  };
  panel.shadowRoot.querySelector = (selector) => selector === "#rule-source" ? menu : null;
  panel._refreshRuleAttributeSelector = () => {};
  const setup = () => panel._configureSelect("rule-source", [{ value: "period" }, { value: "anomaly" }], "anomaly", (choice) => calls.push(choice));
  setup();
  const original = menu.choose;
  setup();
  assert.equal(original, menu.choose);
  for (const value of ["anomaly", "unsupported", "period"]) {
    menu.choose({ detail: { item: { value } }, stopPropagation() {} });
  }
  assert.deepEqual(calls, ["period"]);
});

test("history help toggles without touching the draft or stacking listeners", () => {
  const panel = historyPanel("fr", "period", { window: 7200 });
  const button = { setAttribute(key, value) { this[key] = value; } };
  const help = { hidden: true };
  const before = structuredClone(panel._editingRule);
  panel.shadowRoot.querySelector = (selector) => ({ "[data-analysis-help]": button, "#analysis-help": help })[selector];
  hydrateAnalysis(panel);
  hydrateAnalysis(panel);
  button.onclick();
  assert.equal(help.hidden, false);
  assert.equal(button["aria-expanded"], "true");
  button.onclick();
  assert.equal(help.hidden, true);
  assert.equal(button["aria-expanded"], "false");
  assert.deepEqual(panel._editingRule, before);
});

for (const mode of ["inactivity", "custom"]) {
  test(`an empty ${mode} attribute cannot become a state-only rule on save, test or YAML switch`, async () => {
    const panel = historyPanel("fr", "value");
    const rule = panel._editingRule;
    if (mode === "inactivity") Object.assign(rule, { operator: "unchanged", value: "", _inactivityAttribute: true });
    else rule._customAttribute = true;
    assert.equal(renderRulePreview(rule, panel._t), panel._t("rules.preview.incomplete"));
    panel._ruleEditorMode = "visual";
    panel._captureRuleDraft = () => rule;
    panel._refreshRuleEditor = panel._updateRuleTestDisplay = () => {};
    panel._call = panel._api.testRule = () => assert.fail("Incomplete rules must stay in the editor");
    const error = panel._t("rules.inactivity_attribute_required");
    await panel._saveRule();
    assert.equal(panel._ruleEditorError, error);
    await panel._testRule();
    assert.equal(panel._ruleTestResult.request_error, error);
    await panel._switchRuleEditor();
    assert.equal(panel._ruleEditorMode, "visual");
    assert.equal(panel._ruleEditorError, error);
    rule.attribute = "temperature";
    await panel._switchRuleEditor();
    assert.equal(panel._ruleEditorMode, "yaml");
    assert.match(panel._ruleYaml, /attribute: "temperature"/);
    assert.doesNotMatch(panel._ruleYaml, /_inactivity|_customAttribute/);
  });
}

for (const mobile of [false, true]) {
  test(`one monitored value remains outside the collapsed entity list (mobile=${mobile})`, (context) => {
    if (mobile) {
      customElements.define("ha-bottom-sheet", class {});
      customElements.define("ha-snap-bottom-sheet", class {});
      context.after(() => {
        customElements._items.delete("ha-bottom-sheet");
        customElements._items.delete("ha-snap-bottom-sheet");
      });
    }
    const panel = historyPanel(mobile ? "fr" : "en", "value");
    panel._narrow = mobile;
    panel._ruleEditorMode = "visual";
    panel._editingRule = {};
    const controls = {};
    panel._configureSelector = (id, selector, value, change) => { controls[id] = { selector, value, change }; };
    panel._hydrateRuleEditorControls();
    assert.equal(controls["rule-attribute"].value, "state");
    assert.equal(controls["rule-attribute"].selector.select.options[0].label, mobile ? "État de l’entité" : "Entity state");

    const entity_ids = Array.from({ length: 6 }, (_, index) => `cover.room_${index}`);
    panel._hass = { states: { [entity_ids[0]]: { attributes: { error: "timeout", state: 1, custom: 2 } } } };
    panel._editingRule = draft({ id: "shared", entity_ids, attribute: "error", operator: "equals", value: ["timeout"] });
    const markup = panel._renderRuleEditor();
    assert.match(markup, mobile ? /<ha-bottom-sheet id="rule-source-sheet"/ : /<ha-dropdown id="rule-source"/);
    assert.match(markup, /class="rule-information" data-rule-id="shared"\s*>[^]*?<\/ha-expansion-panel>\s*<div data-rule-condition-section>/);
    assert.equal(markup.match(/id="rule-attribute"/g)?.length, 1);
    assert.match(markup, mobile ? /label="Valeur surveillée"/ : /label="Monitored value"/);
    panel._hydrateRuleEditorControls();
    const picker = controls["rule-attribute"];
    assert.equal(picker.value, "attribute:error");
    assert.deepEqual(picker.selector.select.options.map(({ value }) => value), [
      "state", "attribute:custom", "attribute:error", "attribute:state", "custom",
    ]);
    assert.equal(picker.selector.select.options.at(-1).label, mobile ? "Autre attribut…" : "Other attribute…");
    for (const name of ["state", "custom", "error"]) {
      picker.change(`attribute:${name}`);
      assert.equal(serializeRuleDraft(panel._editingRule).attribute, name);
    }
    picker.change("state");
    assert.equal(serializeRuleDraft(panel._editingRule).attribute, null);
    assert.deepEqual(panel._editingRule.entity_ids, entity_ids);
  });
}

test("custom instability summaries combine rule, entity, device and pack values without filling blank overrides", () => {
  for (const language of ["fr", "en"]) {
    const panel = historyPanel(language, "value");
    const fr = language === "fr";
    const pack = {
      enabled: true, occurrences: 5, window: 3600, recovery: 1800,
      device_overrides: { dev: { recovery: 600 } },
      entity_overrides: { "sensor.temperature": { window: 900 } },
      source_packs: { unavailable: { occurrences: 42 } },
    };
    panel._hass = { entities: { "sensor.temperature": { device_id: "dev" } } };
    panel._config = { automatic: { flapping: pack } };
    const rule = panel._editingRule;
    rule.flapping_enabled = true;
    const html = panel._renderRuleEditor();
    assert.match(html, fr
      ? /Détecter les instabilités.*Alerter après 5 occurrences en 15 min\. Résoudre après 10 min sans nouvelle occurrence\./s
      : /Detect instability.*Alert after 5 occurrences within 15 min\. Resolve after 10 min with no new occurrence\./s);
    const preview = {}, summary = {};
    const section = { querySelector: (key) => ({ "[data-rule-preview]": preview, "[data-instability-summary]": summary })[key] };
    panel.shadowRoot.querySelector = (key) => key === "[data-rule-condition-section]" ? section : null;
    panel._captureRuleDraft = () => rule;
    const update = () => panel._handleRuleInput({ target: { closest: () => true } });
    rule.flapping_occurrences = 6;
    update();
    assert.match(summary.textContent, /6 occurrences.*15 min.*10 min/);
    const saved = serializeRuleDraft(rule);
    assert.equal(saved.flapping_window, null);
    assert.equal(saved.flapping_recovery, null);
    assert.match(ruleToYaml(saved), /flapping_occurrences: 6/);
    rule.entity_ids.push("sensor.other");
    update();
    assert.equal(summary.textContent, panel._t("rules.instability_per_entity"));
    Object.assign(rule, { flapping_window: 3600, flapping_recovery: 1800 });
    update();
    assert.match(summary.textContent, /6 occurrences.*1 h.*30 min/);
    rule.entity_ids.pop();
    pack.device_overrides.dev.enabled = false;
    update();
    assert.equal(summary.textContent, panel._t("automatic.monitoring_disabled"));
  }
});

test("all rule types separate advanced conditions from message options around one live summary", () => {
  for (const source of ["value", "unchanged", "jinja", "value_variation", "value_transition", "value_sequence", "period", "anomaly"]) {
    const panel = historyPanel("fr", source, { window: 7200 });
    panel._config = { automatic: { flapping: { enabled: true } } };
    const markup = panel._renderRuleEditor();
    assert.equal(markup.match(/data-rule-preview/g).length, 1);
    const [condition, options] = markup.split('<ha-expansion-panel class="rule-options"');
    const [main, advanced = ""] = condition.split('<ha-expansion-panel class="rule-advanced"');
    if (source === "period" || source === "anomaly") {
      assert.equal(advanced, "");
      assert.match(main, /rule-analysis-confirmations.*class="rule-preview".*data-rule-preview/s);
    } else if (source === "value_sequence") {
      assert.equal(advanced, "");
      assert.match(main, /sequence-editor.*class="rule-preview".*data-rule-preview/s);
    } else {
      assert.match(advanced, /Réglages avancés.*?<\/ha-expansion-panel>\s*<div class="rule-preview">.*data-rule-preview/s);
    }
    assert.doesNotMatch(main + advanced, /rule-message-template|rule-update-message-when-active|rule-flapping-enabled/);
    assert.match(options, /Message et options[\s\S]*rule-message-template[\s\S]*rule-update-message-when-active[\s\S]*rule-flapping-enabled/);
    assert.doesNotMatch(options, /rule-attribute|rule-condition-template|evaluation_interval|rule-analysis-/);
    if (source === "jinja" || source === "value_variation") {
      assert.match(main, /id="rule-condition-template"[^>]+required/);
      assert.doesNotMatch(advanced, /id="rule-condition-template"/);
    }
    assert.doesNotMatch(advanced, /rule-attribute/);
    if (source === "value") assert.match(advanced, /rule-condition-template[\s\S]*evaluation_interval/);
    const firstField = { value: "rule-operator", value_variation: "rule-operator", value_transition: "from_value", value_sequence: "sequence-editor" }[source];
    if (firstField) {
      assert.match(main, /class="fields rule-condition-fields">\s*<div class="field rule-attribute-field">\s*<ha-selector id="rule-attribute" label="Valeur surveillée"/);
      assert.ok(main.indexOf('id="rule-attribute"') < main.indexOf(firstField));
    } else {
      assert.doesNotMatch(main, /rule-attribute/);
    }
  }
});

test("rerendering the same rule keeps both panels independent without carrying them to another rule", () => {
  const panel = historyPanel("en", "value");
  panel._editingRule.id = "one";
  const elements = {
    ".rule-information": { dataset: { ruleId: "one" }, expanded: false },
    ".rule-advanced": { expanded: true },
    ".rule-options": { expanded: false },
  };
  panel.shadowRoot.querySelector = (selector) => elements[selector];
  const html = panel._renderRuleEditor();
  assert.match(html, /class="rule-advanced" expanded>/);
  assert.match(html, /class="rule-options" >/);
  elements[".rule-options"].expanded = true;
  assert.match(panel._renderRuleEditor(), /class="rule-options" expanded>/);
  panel._editingRule.id = "two";
  assert.doesNotMatch(panel._renderRuleEditor(), /class="rule-(advanced|options)" expanded>/);
});

test("the compact editor keeps history controls and all picker descriptions translated", () => {
  for (const language of ["fr", "en"]) {
    const panel = historyPanel(language, "period", {
      metric: "change", window: 1200, confirmations: 6,
    });
    panel._editingRule.evaluation_interval = 600;
    const before = serializeRuleDraft(panel._editingRule);
    const html = panel._renderRuleEditor();
    assert.doesNotMatch(html, /rules\.(picker|enabled|message_settings|source_)|undefined|NaN/);
    assert.match(html, /rule-analysis-metric.*rule-analysis-window.*rule-operator.*rule-analysis-confirmations.*data-rule-preview/s);
    assert.doesNotMatch(html, /rule-advanced|rule-analysis-(step|parts|regular)|analysis-confirmations-help/);
    assert.match(html, language === "fr"
      ? /Par tranche de.*Seuil par tranche.*Répétition.*6 tranches consécutives de 20 min.*Durée totale observée · 2 h/s
      : /Interval length.*Threshold per interval.*Repetition.*6 consecutive 20 min intervals.*Total observation time · 2 h/s);
    assert.deepEqual(serializeRuleDraft(panel._editingRule), before);
  }
});
