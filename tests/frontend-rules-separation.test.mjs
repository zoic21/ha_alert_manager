import assert from "node:assert/strict";
import test from "node:test";
import { ruleToYaml } from "../frontend-src/utils/formatting.js";

import {
  captureRuleDraftFromForm,
  hydrateRuleEditor,
  hydrateRuleEditorControls,
  normalizeRuleDraft,
  moveSequenceStep,
  refreshRuleConditionSection,
  renderRuleEditor,
  renderRuleConditionSection,
  ruleValueList,
  ruleFamilyOptions,
  ruleUpdatePayload,
  serializeRuleDraft,
  validateRuleDraft,
} from "../frontend-src/components/rule-editor.js";
import {
  buildRuleRows,
  hydrateRules,
  renderRules,
} from "../frontend-src/views/rules.js";

const t = (key, replacements = {}) => `${key}${replacements.index ? `:${replacements.index}` : ""}`;

const rule = (changes = {}) => ({
  id: "rule-1",
  name: "Temperature",
  entity_ids: ["sensor.temperature"],
  enabled: true,
  source: "value",
  attribute: "",
  operator: "above",
  value: "25",
  duration: 900,
  message: "",
  update_message_when_active: false,
  condition_template: "",
  ...changes,
});

test("rule draft normalization is pure and handles legacy sources", () => {
  const source = rule({ source: "variation", operator: "equals", value: ["2", "3"] });
  const before = structuredClone(source);
  const normalized = normalizeRuleDraft(source);

  assert.deepEqual(source, before);
  assert.notEqual(normalized, source);
  assert.notEqual(normalized.entity_ids, source.entity_ids);
  assert.equal(normalized.source, "value_variation");
  assert.equal(normalized.operator, "above");
  assert.equal(normalized.value, "2");
});

test("rules rendering consumes an explicit context without a panel instance", () => {
  const markup = renderRules({
    editor: "<aside>editor</aside>",
    state: { groupBy: "name", sortBy: "name", filters: {}, search: "", collapsed: new Set() },
    filterPaneOpen: true, sourceRows: [], visibleRows: [],
    t: (key) => key === "rules.count_many" ? "<Rules>" : key,
    renderFacetFilter: (_kind, _facet, label, statuses) => (
      `<filters label="${label}">${statuses.map((item) => item.value).join(",")}</filters>`
    ),
  });

  assert.match(markup, /class="rules-layout">/);
  assert.doesNotMatch(markup, /has-editor|--rule-editor-width/);
  assert.match(markup, /&lt;Rules&gt;/);
  assert.match(markup, /<filters label="rules.status">active,inactive<\/filters>/);
  assert.match(markup, /<filters label="rules.filter_labels">/);
  assert.match(markup, /<aside>editor<\/aside>/);
});

test("rule table rows are built without DOM or panel state", () => {
  const rows = buildRuleRows([
    rule(),
    rule({ id: "rule-2", name: "Humidity", enabled: false, duration: 60 }),
  ], {
    t: (key) => key,
    summarizeRule: (item) => `${item.operator}:${item.value}`,
    formatDuration: (duration) => `${duration}s`,
  });

  assert.deepEqual(rows.map((row) => row.enabledKey), ["active", "inactive"]);
  assert.equal(rows[0].condition, "above:25");
  assert.equal(rows[1].duration, "60s");
  assert.match(rows[1].search_index, /rules.status_inactive/);
});

const tablePage = () => ({
  listeners: {},
  listenerCounts: {},
  shadowRoot: { querySelector() { return null; } },
  addEventListener(name, callback) {
    this.listeners[name] = callback;
    this.listenerCounts[name] = (this.listenerCounts[name] ?? 0) + 1;
  },
  querySelectorAll() { return []; },
});

test("rules search hydration is idempotent and uses the latest context", () => {
  const search = tablePage();
  const root = { querySelector: () => search };
  const searches = [];
  const state = { search: "" };
  const configured = new WeakSet();
  hydrateRules(root, { state, t, configured, onSearch: () => searches.push("old") });
  hydrateRules(root, { state, t, configured, onSearch: () => searches.push(state.search) });
  search.value = "humidity";
  search.oninput();
  search.listeners["wa-clear"]();
  assert.equal(search.listenerCounts["wa-clear"], 1);
  assert.deepEqual(searches, ["humidity", ""]);
});

test("families are explicit, suggested across saved rules and cleared in visual or YAML drafts", () => {
  const original = normalizeRuleDraft(rule({ name: "Garage · Temperature" }));
  assert.equal(original.family, "");
  const draft = { ...original, family: "  Cave  " };
  assert.deepEqual(ruleFamilyOptions([original, draft, { family: "CAVE" },
    { family: "Air", enabled: false }, { family: " " }], "fr"), ["Air", "Cave"]);
  assert.equal(serializeRuleDraft(draft).family, "Cave");
  assert.match(ruleToYaml(draft), /family: "Cave"/);
  draft.family = "";
  assert.equal(serializeRuleDraft(draft).family, null);
  assert.doesNotMatch(ruleToYaml(draft), /family:/);
  assert.equal(draft.name, "Garage · Temperature");
});

test("rule editor rendering is pure and receives all dependencies explicitly", () => {
  const draft = normalizeRuleDraft(rule({ operator: "between", value: ["10", "20"] }));
  const before = structuredClone(draft);
  const markup = renderRuleEditor({
    rule: draft,
    mode: "visual",
    busy: false,
    editorError: null,
    yamlError: null,
    t,
    duplicateLabel: "Duplicate",
    renderTextField: (_name, label, value) => `<field label="${label}">${value}</field>`,
    renderNumberField: (_name, label, value) => `<number label="${label}">${value}</number>`,
  });

  assert.deepEqual(draft, before);
  assert.match(markup, /<ha-selector id="rule-entity-ids" label="rules\.entities" helper="rules\.entities_help">/);
  assert.match(markup, /data-field="lower-bound"/);
  assert.match(markup, /data-field="upper-bound"/);
  assert.match(markup, /Duplicate/);
});

test("condition updates replace only their section and preserve the editor scroller", () => {
  const form = { scrollTop: 428 };
  const section = {
    outerHTML: "",
    querySelector: (selector) => ({ expanded: selector === ".rule-options" }),
  };
  let editorRefreshes = 0;
  let hydrations = 0;
  const panel = {
    _editingRule: rule({ source: "value_variation", operator: "between" }),
    _numberField: (key) => `<ha-selector data-field="${key}"></ha-selector>`,
    _t: t,
    _refreshRuleEditor() { editorRefreshes += 1; },
    _hydrateRuleEditorControls() { hydrations += 1; },
    shadowRoot: {
      querySelector(selector) {
        if (selector === "#rule-form") return form;
        if (selector === "[data-rule-condition-section]") return section;
        return null;
      },
    },
  };

  refreshRuleConditionSection.call(panel);

  assert.equal(editorRefreshes, 0);
  assert.equal(hydrations, 1);
  assert.equal(form.scrollTop, 428);
  assert.match(section.outerHTML, /data-rule-condition-section/);
  assert.match(section.outerHTML, /data-field="lower-bound"/);
  assert.match(section.outerHTML, /class="rule-advanced" >/);
  assert.match(section.outerHTML, /class="rule-options" expanded>/);
});

test("structural source and operator changes refresh only the condition section", () => {
  let onSourceChanged;
  let onOperatorChanged;
  let conditionRefreshes = 0;
  let editorRefreshes = 0;
  const panel = {
    _editingRule: rule(),
    _ruleEditorMode: "visual",
    _t: t,
    _ruleAttributeOptions: () => [],
    _configureSelect(id, _options, _value, onChange) {
      if (id === "rule-source") onSourceChanged = onChange;
      if (id === "rule-operator") onOperatorChanged = onChange;
    },
    _configureSelector() {},
    _handleSelected() {},
    _captureRuleDraft() { return this._editingRule; },
    _ruleValueList: (value) => Array.isArray(value) ? value : [value ?? ""],
    _refreshRuleConditionSection() { conditionRefreshes += 1; },
    _refreshRuleEditor() { editorRefreshes += 1; },
    shadowRoot: { querySelector() { return null; } },
  };

  hydrateRuleEditorControls.call(panel);
  onSourceChanged("value_variation");
  onOperatorChanged("between");

  assert.equal(conditionRefreshes, 2);
  assert.equal(editorRefreshes, 0);
});

test("rule editor uses the native resizable bottom sheet on mobile", () => {
  const markup = renderRuleEditor({
    rule: normalizeRuleDraft(rule()),
    mode: "visual",
    busy: false,
    editorError: null,
    yamlError: null,
    t,
    duplicateLabel: "Duplicate",
    bottomSheetTag: "ha-resizable-bottom-sheet",
    renderTextField: () => "<ha-input></ha-input>",
    renderNumberField: () => "<ha-input></ha-input>",
  });

  assert.match(markup, /^<ha-resizable-bottom-sheet/);
  assert.match(markup, /data-close-action="cancel-rule"/);
  assert.doesNotMatch(markup, /side-drawer-backdrop/);
});

test("rule draft capture, serialization and validation are independently testable", () => {
  const fields = new Map([
    ["name", { value: "  Presence  " }],
    ["source", { value: "value" }],
    ["operator", { value: "contains" }],
    ["duration", { value: "30" }],
  ]);
  const form = {
    elements: { namedItem() { return null; } },
    querySelector(selector) {
      const fieldMatch = selector.match(/^\[data-field="([^"]+)"\]$/);
      if (fieldMatch) return fields.get(fieldMatch[1]) ?? null;
      return null;
    },
    querySelectorAll(selector) {
      return selector === "[data-rule-value-index]"
        ? [{ value: " on " }, { value: " home " }]
        : [];
    },
  };
  const draft = captureRuleDraftFromForm(form, rule({
    entity_ids: ["binary_sensor.presence"],
    message: "  Present  ",
  }));
  const serialized = serializeRuleDraft(draft);

  assert.deepEqual(serialized.value, ["on", "home"]);
  assert.equal(serialized.name, "Presence");
  assert.equal(serialized.message, "Present");
  assert.deepEqual(validateRuleDraft(serialized), { valid: true, errorKey: null });
  assert.deepEqual(validateRuleDraft({ source: "jinja", condition_template: "" }), {
    valid: false,
    errorKey: "rules.condition_template_required",
  });
});

test("rule editor hydration configures Home Assistant controls through callbacks", () => {
  const calls = [];
  const closeButton = {};
  hydrateRuleEditor({ querySelector: () => closeButton }, {
    mode: "visual",
    draft: rule(),
    closeLabel: "Close",
    sourceOptions: [{ value: "state", label: "State" }],
    operatorOptions: [{ value: "above", label: "Above" }],
    attributeControl: { select: { options: ["temperature"] }, value: "temperature" },
    configureSelect: (...args) => calls.push(["select", ...args.slice(0, 3)]),
    configureSelector: (...args) => calls.push(["selector", ...args.slice(0, 3)]),
    onSourceChanged() {},
    onOperatorChanged() {},
    onEntitiesChanged() {},
    onAttributeChanged() {},
    onConditionTemplateChanged() {},
    onMessageChanged() {},
  });

  assert.equal(closeButton.label, "Close");
  assert.deepEqual(calls.map((call) => call[1]), [
    "rule-source",
    "rule-operator",
    "rule-entity-ids",
    "rule-family",
    "rule-label-ids",
    "rule-attribute",
    "rule-condition-template",
    "rule-message-template",
  ]);
});

test("rule labels survive drafts, duplication, serialization and YAML", () => {
  const original = { ...rule(), label_ids: ["cold", "kitchen"] };
  const draft = normalizeRuleDraft(original);
  draft.label_ids.push("garage");
  assert.deepEqual(original.label_ids, ["cold", "kitchen"]);
  const captured = captureRuleDraftFromForm({ querySelector: () => null }, draft);
  const serialized = serializeRuleDraft(captured);
  assert.deepEqual(serialized.label_ids, ["cold", "kitchen", "garage"]);
  assert.match(ruleToYaml(serialized), /label_ids: \["cold","kitchen","garage"\]/);
  const calls = [];
  let changed;
  hydrateRuleEditor({ querySelector: () => null }, {
    mode: "visual", draft,
    configureSelect() {},
    configureSelector: (...args) => calls.push(args),
    onLabelsChanged: (value) => { changed = value; },
  });
  const selector = calls.find(([id]) => id === "rule-label-ids");
  assert.deepEqual(selector[1], { label: { multiple: true } });
  assert.deepEqual(selector[2], serialized.label_ids);
  selector[3]([]);
  assert.deepEqual(changed, []);
});

test("unified drafts migrate legacy state targets without retaining stale attributes", () => {
  for (const [legacy, source] of [["state", "value"], ["variation", "value_variation"], ["state_variation", "value_variation"], ["transition", "value_transition"]]) {
    const migrated = normalizeRuleDraft(rule({ source: legacy, attribute: "stale" }));
    assert.equal(migrated.source, source);
    assert.equal(migrated.attribute, null);
    assert.deepEqual(normalizeRuleDraft(migrated), migrated);
  }
  for (const [legacy, source] of [["attribute", "value"], ["attribute_variation", "value_variation"], ["attribute_transition", "value_transition"]]) {
    const migrated = normalizeRuleDraft(rule({ source: legacy, attribute: "metrics.power" }));
    assert.equal(migrated.source, source);
    assert.equal(migrated.attribute, "metrics.power");
    assert.equal(normalizeRuleDraft(rule({ source: legacy, attribute: "" })).source, legacy);
  }
});

test("optional attributes serialize consistently for every unified operation", () => {
  for (const source of ["value", "value_variation", "value_transition"]) {
    for (const attribute of [undefined, "", "  ", "metrics.power"]) {
      const draft = normalizeRuleDraft(rule({ source, attribute }));
      const serialized = serializeRuleDraft(draft);
      assert.equal(serialized.source, source);
      assert.equal(serialized.attribute, attribute?.trim() || null);
    }
  }
});

test("transition resolution mode survives form capture, payload and YAML", () => {
  const current = normalizeRuleDraft({ ...rule(), source: "value_transition", from_value: "A", to_value: "B", auto_resolve: 120 });
  const form = { querySelector: (selector) => selector === '[data-field="resolve_mode"]' ? { value: "state" } : null };
  const draft = captureRuleDraftFromForm(form, current);
  assert.equal(draft.resolve_mode, "state");
  assert.equal(draft.auto_resolve, 120);
  assert.equal(serializeRuleDraft(draft).resolve_mode, "state");
  assert.match(ruleToYaml(draft), /resolve_mode: "state"/);
  assert.equal(serializeRuleDraft(current).resolve_mode, "duration");
  assert.equal("resolve_mode" in serializeRuleDraft({ ...draft, source: "value" }), false);
});

test("transition resolution selector refreshes its duration control and keeps the draft", () => {
  let changeMode;
  let refreshes = 0;
  const panel = {
    _editingRule: { ...rule(), source: "value_transition", resolve_mode: "duration", auto_resolve: 120 },
    _ruleEditorMode: "visual", _t: t, _ruleAttributeOptions: () => [],
    _configureSelect(id, options, value, callback) {
      if (id === "rule-resolve-mode") {
        assert.deepEqual(options.map((option) => option.value), ["duration", "state", "condition"]);
        assert.equal(value, "duration");
        changeMode = callback;
      }
    },
    _configureSelector() {}, _handleSelected() {},
    _captureRuleDraft() {},
    _refreshRuleConditionSection() { refreshes += 1; },
    shadowRoot: { querySelector() { return null; } },
  };
  hydrateRuleEditorControls.call(panel);
  changeMode("state");
  assert.equal(panel._editingRule.resolve_mode, "state");
  assert.equal(panel._editingRule.auto_resolve, 120);
  assert.equal(panel._ruleDirty, true);
  assert.equal(refreshes, 1);
});

test("state resolution hides only the expiration duration", () => {
  const context = {
    rule: { ...rule(), source: "value_transition", from_value: "A", to_value: "B" }, t,
    renderTextField: (name) => `<ha-textfield name="${name}"></ha-textfield>`,
    renderNumberField: (name) => `<ha-selector data-field="${name}"></ha-selector>`,
  };
  const timed = renderRuleConditionSection(context);
  const maintained = renderRuleConditionSection({ ...context, rule: { ...context.rule, resolve_mode: "state" } });
  assert.match(timed, /data-field="auto_resolve"/);
  assert.doesNotMatch(maintained, /data-field="auto_resolve"/);
  assert.match(maintained, /id="rule-resolve-mode"/);
  assert.match(maintained, /name="to_value"/);
});

test("sequence drafts preserve typed values and YAML structure without mutating their source", () => {
  const original = rule({ source: "value_sequence", attribute: "metrics.power", steps: [
    { operator: "above", value: 100, duration_mode: "at_least", duration: 300 },
    { operator: "between", value: [0, 10], duration_mode: "between", duration: 120, duration_max: 300 },
  ], sequence_timeout: 21600, auto_resolve: 600 });
  const before = structuredClone(original);
  const draft = normalizeRuleDraft(original);
  const serialized = serializeRuleDraft(draft);
  assert.deepEqual(serialized.steps, original.steps);
  assert.equal(serialized.duration, 0);
  assert.equal(serialized.attribute, "metrics.power");
  assert.equal(serialized.condition_template, null);
  const yaml = ruleToYaml(serialized);
  assert.match(yaml, /steps:\n  - operator: "above"\n    value: 100/);
  assert.match(yaml, /value: \[0,10\]/);
  assert.match(yaml, /duration_max: 300/);
  assert.match(yaml, /sequence_timeout: 21600/);
  assert.doesNotMatch(yaml, /from_value:|to_value:/);
  draft.steps[1].value[0] = 5;
  assert.deepEqual(original, before);
  assert.equal("steps" in serializeRuleDraft({ ...draft, source: "value" }), false);
});

test("sequence modes rebuild only the condition section and retain neighboring step values", () => {
  const changes = new Map();
  let refreshes = 0;
  const panel = {
    _editingRule: normalizeRuleDraft(rule({ source: "value_sequence", steps: [
      { operator: "above", value: 100, duration: 300 },
      { operator: "below", value: 10, duration: 120 },
    ] })),
    _ruleEditorMode: "visual", _t: t, _ruleAttributeOptions: () => [],
    _configureSelect(id, options, value, callback) { changes.set(id, callback); },
    _configureSelector() {}, _handleSelected() {}, _clearRuleTestResult() {},
    _captureRuleDraft() {}, _refreshRuleConditionSection() { refreshes++; },
    shadowRoot: { querySelector() { return null; } },
  };
  hydrateRuleEditorControls.call(panel);
  changes.get("sequence-1-mode")("between");
  assert.equal(panel._editingRule.steps[1].duration_mode, "between");
  assert.equal(panel._editingRule.steps[1].duration, 120);
  assert.equal(panel._editingRule.steps[0].value, 100);
  const context = {
    rule: panel._editingRule, t, renderTextField: () => "",
    renderNumberField: (name) => `<ha-selector data-field="${name}"></ha-selector>`,
  };
  assert.match(renderRuleConditionSection(context), /sequence-1-duration_max/);
  changes.get("sequence-1-mode")("at_least");
  const html = renderRuleConditionSection(context);
  assert.doesNotMatch(html, /sequence-1-duration_max/);
  assert.match(html, /sequence-1-duration/);
  assert.doesNotMatch(html, /id="rule-condition-template"|name="from_value"/);
  assert.equal(refreshes, 2);
});

test("sequence form capture scopes comparison and duration inputs to their own step", () => {
  const original = normalizeRuleDraft(rule({ source: "value_sequence", steps: [
    { operator: "above", value: 100, duration: 300, duration_mode: "at_least" },
    { operator: "between", value: [0, 10], duration_mode: "between", duration: 120, duration_max: 300 },
  ] }));
  function row(index, fields) {
    return {
      dataset: { sequenceStep: String(index) },
      querySelector(selector) {
        const key = /data-field="([^"]+)"/.exec(selector)?.[1];
        return fields[key] ?? null;
      },
      querySelectorAll: () => [],
    };
  }
  const duration = (minutes) => ({ dataset: { durationValue: "0" }, value: { hours: 0, minutes, seconds: 0 } });
  const rows = [
    row(0, { operator: { value: "above" }, value: { value: "100" }, "sequence-0-duration": duration(5) }),
    row(1, { operator: { value: "between" }, "lower-bound": { value: "0" }, "upper-bound": { value: "10" }, "sequence-1-duration": duration(2), "sequence-1-duration_max": duration(6) }),
  ];
  const form = { querySelector: () => null, querySelectorAll: (selector) => selector === "[data-sequence-step]" ? rows : [] };
  const captured = captureRuleDraftFromForm(form, original);
  assert.equal(captured.steps[0].value, 100);
  assert.equal(captured.steps[0].duration, 300);
  assert.deepEqual(captured.steps[1].value, [0, 10]);
  assert.equal(captured.steps[1].duration_max, 360);
  assert.equal(original.steps[1].duration_max, 300);
});

test("sequence reordering and removal retain the entire step including durations", async () => {
  const { handleRulesAction } = await import("../frontend-src/views/rules.js");
  const steps = [
    { operator: "above", value: 100, duration: 300 },
    { operator: "below", value: 10, duration_mode: "between", duration: 120, duration_max: 300 },
    { operator: "equals", value: ["idle", "off"], duration: 0 },
  ];
  const panel = {
    _editingRule: { steps: structuredClone(steps) },
    _captureRuleDraft() {}, _clearRuleTestResult() {}, _refreshRuleConditionSection() {},
    shadowRoot: { querySelector: () => null },
  };
  moveSequenceStep(panel, 1, 0);
  assert.deepEqual(panel._editingRule.steps, [steps[1], steps[0], steps[2]]);
  await handleRulesAction.call(panel, "remove-sequence-step", { dataset: { index: "1" } });
  assert.deepEqual(panel._editingRule.steps, [steps[1], steps[2]]);
  await handleRulesAction.call(panel, "remove-sequence-step", { dataset: { index: "0" } });
  assert.equal(panel._editingRule.steps.length, 2);
  await handleRulesAction.call(panel, "add-sequence-step", { dataset: {} });
  assert.equal(panel._editingRule.steps.length, 3);
  assert.equal(panel._ruleDirty, true);
});

test("choosing Sequence in a new ordinary rule immediately creates two editable steps", () => {
  let chooseSource;
  const panel = {
    _editingRule: rule(), _ruleEditorMode: "visual", _t: t,
    _ruleAttributeOptions: () => [], _configureSelector() {},
    _configureSelect(id, options, value, callback) { if (id === "rule-source") chooseSource = callback; },
    _captureRuleDraft() { this._editingRule = captureRuleDraftFromForm({ querySelector: () => null, querySelectorAll: () => [] }, this._editingRule); },
    _refreshRuleConditionSection() {}, shadowRoot: { querySelector: () => null },
  };
  hydrateRuleEditorControls.call(panel);
  chooseSource("value_sequence");
  assert.equal(panel._editingRule.steps.length, 2);
  assert.notEqual(panel._editingRule.steps[0], panel._editingRule.steps[1]);
});

test("sequence and transition resolution fields survive mode changes and YAML", () => {
  for (const source of ["value_sequence", "value_transition"]) {
    const current = normalizeRuleDraft(rule({ source, resolve_mode: "condition", auto_resolve: 240, resolve_condition: { operator: "between", value: [10, 20] } }));
    const row = { querySelector: (selector) => ({ '[data-field="operator"]': { value: "between" }, '[data-field="lower-bound"]': { value: "12" }, '[data-field="upper-bound"]': { value: "30" } })[selector] ?? null, querySelectorAll: () => [] };
    const form = { querySelector: (selector) => selector === "[data-resolution-condition]" ? row : null, querySelectorAll: () => [] };
    let captured = captureRuleDraftFromForm(form, current);
    assert.deepEqual(captured.resolve_condition, { operator: "between", value: ["12", "30"] });
    const context = { t, renderTextField: () => "", renderNumberField: (name) => `<ha-selector data-field="${name}"></ha-selector>` };
    for (const mode of ["state", "duration", "condition"]) {
      captured = captureRuleDraftFromForm({ querySelector: () => null, querySelectorAll: () => [] }, { ...captured, resolve_mode: mode });
      const html = renderRuleConditionSection({ ...context, rule: captured });
      assert.equal(html.includes('data-field="auto_resolve"'), mode === "duration");
      assert.equal(html.includes("data-resolution-condition"), mode === "condition");
      assert.equal((html.match(/id="rule-resolve-mode"/g) ?? []).length, 1);
      assert.equal(captured.auto_resolve, 240);
      const payload = serializeRuleDraft(captured);
      assert.equal(payload.resolve_mode, mode);
      assert.equal("resolve_condition" in payload, mode === "condition");
      if (mode === "condition") {
        assert.deepEqual(payload.resolve_condition, { operator: "between", value: ["12", "30"] });
        assert.match(ruleToYaml(payload), /resolve_condition: \{"operator":"between","value":\["12","30"\]\}/);
      }
    }
    assert.equal("resolve_condition" in serializeRuleDraft({ ...captured, source: "value" }), false);
  }
});

test("sequence expansion captures edits, keeps its state and never serializes it", () => {
  const listeners = new Map();
  const summary = { textContent: "" };
  const expansion = {
    querySelectorAll: () => [], querySelector: () => summary,
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: (name) => listeners.delete(name),
  };
  const panel = {
    _editingRule: normalizeRuleDraft(rule({ source: "value_sequence", steps: [{ operator: "above", value: 100, duration: 300 }, { operator: "below", value: 10, duration: 120 }] })),
    _ruleEditorMode: "visual", _t: t, _ruleAttributeOptions: () => [],
    _configureSelect() {}, _configureSelector() {}, _handleSelected() {},
    _captureRuleDraft() { this._editingRule.steps[0].value = 200; },
    shadowRoot: { querySelector: (selector) => selector === '[data-sequence-step="0"]' ? expansion : null },
  };
  hydrateRuleEditorControls.call(panel);
  hydrateRuleEditorControls.call(panel);
  assert.equal(listeners.size, 1);
  listeners.get("expanded-changed")({ target: expansion, detail: { expanded: true } });
  assert.equal(panel._editingRule.steps[0]._expanded, true);
  assert.equal(summary.hidden, true);
  assert.equal(expansion.secondary, "");
  const expandedHtml = renderRuleConditionSection({ rule: panel._editingRule, t, renderTextField: () => "", renderNumberField: () => "" });
  assert.match(expandedHtml, /class="sequence-step-summary" hidden/);
  listeners.get("expanded-changed")({ target: expansion, detail: { expanded: false } });
  assert.equal(panel._editingRule.steps[0]._expanded, false);
  assert.equal(summary.hidden, false);
  assert.match(summary.textContent, /200/);
  assert.match(summary.textContent, /duration.minutes/);
  const html = renderRuleConditionSection({ rule: panel._editingRule, t, renderTextField: () => "", renderNumberField: () => "" });
  assert.match(html, /<ha-expansion-panel[^>]*data-sequence-step="0"/);
  assert.doesNotMatch(html, /data-sequence-step="0"[^>]* expanded/);
  assert.match(html, /slot="icons" class="sequence-step-actions"/);
  assert.equal("_expanded" in serializeRuleDraft(panel._editingRule).steps[0], false);
  assert.doesNotMatch(ruleToYaml(panel._editingRule), /_expanded/);
});

test("resolution comparison value actions do not change sequence steps", async () => {
  const { handleRulesAction } = await import("../frontend-src/views/rules.js");
  const panel = {
    _editingRule: { resolve_condition: { operator: "equals", value: ["done"] }, steps: [{ value: 100 }] },
    _captureRuleDraft() {}, _clearRuleTestResult() {}, _refreshRuleConditionSection() {},
    _ruleValueList: (value) => [...value], shadowRoot: { querySelector: () => null },
  };
  const button = { closest: (selector) => selector === "[data-resolution-condition]" ? {} : null, dataset: { index: "0" } };
  await handleRulesAction.call(panel, "add-rule-value", button);
  assert.deepEqual(panel._editingRule.resolve_condition.value, ["done", ""]);
  await handleRulesAction.call(panel, "remove-rule-value", button);
  assert.deepEqual(panel._editingRule.resolve_condition.value, [""]);
  assert.deepEqual(panel._editingRule.steps, [{ value: 100 }]);
});


test("sequence step toggle is saved in visual and YAML drafts without losing its fields", () => {
  const draft = normalizeRuleDraft(rule({ source: "value_sequence", steps: [
    { operator: "above", value: 100, duration: 30, enabled: false },
    { operator: "below", value: 10, duration: 20 },
  ] }));
  const captured = captureRuleDraftFromForm({ querySelector: () => null, querySelectorAll: () => [] }, draft);
  assert.equal(serializeRuleDraft(captured).steps[0].enabled, false);
  assert.match(ruleToYaml(captured), /enabled: false/);
  const html = renderRuleConditionSection({ rule: captured, t, renderTextField: () => "", renderNumberField: () => "" });
  assert.match(html, /<ha-sortable[^>]*handle-selector=".sequence-step-reorder"/);
  assert.match(html, /class="sequence-step sequence-step-disabled"/);
  assert.match(html, /sequence_disabled/);
  assert.match(html, /data-sequence-enabled/);
  assert.doesNotMatch(html, /move-sequence-step|mdi:chevron-up|mdi:chevron-down/);
});

test("native sequence sorting captures edits, supports nonadjacent moves and binds once", async () => {
  const { hydrateConfigurationSorting } = await import("../frontend-src/components/configuration-drawer.js");
  const previous = globalThis.customElements;
  globalThis.customElements = { get: () => true };
  try {
    const listeners = [];
    const sortable = { isConnected: true, addEventListener: (name, cb) => listeners.push(cb) };
    const panel = {
      _editingRule: { steps: [{ value: 1 }, { value: 2, enabled: false }, { value: 3, duration: 30 }] },
      _captureRuleDraft() { this._editingRule.steps = this._editingRule.steps.map(step => ({ ...step })); },
      _clearRuleTestResult() {}, _refreshRuleConditionSection() {},
      shadowRoot: { querySelector: selector => selector === "#sort" ? sortable : null },
    };
    const hydrate = () => hydrateConfigurationSorting(panel, { selector: "#sort", handleSelector: ".handle", count: 3, move: (a, b) => moveSequenceStep(panel, a, b) });
    hydrate(); hydrate();
    assert.equal(listeners.length, 1);
    listeners[0]({ stopPropagation() {}, detail: { oldIndex: 2, newIndex: 0 } });
    await new Promise(resolve => queueMicrotask(resolve));
    assert.deepEqual(panel._editingRule.steps.map(s => s.value), [3, 1, 2]);
    assert.equal(panel._editingRule.steps[0].duration, 30);
    sortable.onkeydown({ key: "Home", target: { closest: () => ({ dataset: { index: "2" } }) }, preventDefault() {}, stopPropagation() {} });
    assert.equal(panel._editingRule.steps[0].enabled, false);
    panel._busy = true;
    moveSequenceStep(panel, 0, 2);
    assert.equal(panel._editingRule.steps[0].enabled, false);
  } finally { globalThis.customElements = previous; }
});

test("sequence switches update only their step and preserve collapsed state", () => {
  const toggle = { checked: true };
  const expansion = { querySelector: selector => selector === "[data-sequence-enabled]" ? toggle : null };
  const panel = {
    _editingRule: normalizeRuleDraft(rule({ source: "value_sequence", steps: [
      { operator: "above", value: 100, duration: 30, _expanded: false },
      { operator: "below", value: 10, duration: 20 },
    ] })),
    _ruleEditorMode: "visual", _t: t, _ruleAttributeOptions: () => [],
    _configureSelect() {}, _configureSelector() {}, _handleSelected() {},
    _captureRuleDraft() {}, _clearRuleTestResult() {}, _refreshRuleConditionSection() {},
    shadowRoot: { querySelector: selector => selector === '[data-sequence-step="0"]' ? expansion : null },
  };
  hydrateRuleEditorControls.call(panel);
  toggle.checked = false;
  toggle.onchange({ stopPropagation() {} });
  assert.equal(panel._editingRule.steps[0].enabled, false);
  assert.equal(panel._editingRule.steps[0]._expanded, false);
  assert.equal(panel._editingRule.steps[0].duration, 30);
  assert.notEqual(panel._editingRule.steps[1].enabled, false);
  assert.equal(panel._ruleDirty, true);
  toggle.checked = true;
  toggle.onchange({ stopPropagation() {} });
  assert.equal(panel._editingRule.steps[0].enabled, true);
});

function conditionEditor(draft, stateClass) {
  const controls = {};
  const panel = {
    _editingRule: normalizeRuleDraft(draft), _ruleEditorMode: "visual", _t: t, _durationText: String,
    _hass: { states: { "sensor.temperature": { attributes: { state_class: stateClass } } } },
    _ruleAttributeOptions: () => [], _ruleValueList: ruleValueList,
    _configureSelector(id, selector, value, change) { controls[id] = { selector, value, change }; },
    _configureSelect(id, options, value, change) { controls[id] = { options, value, change }; },
    _captureRuleDraft() { return this._editingRule; },
    _refreshRuleEditor() { hydrateRuleEditorControls.call(this); },
    _refreshRuleConditionSection() { hydrateRuleEditorControls.call(this); },
    shadowRoot: { querySelector: () => null },
  };
  hydrateRuleEditorControls.call(panel);
  return { controls, draft: panel._editingRule };
}

test("custom paths survive captures and compatible source changes without leaking selector values", () => {
  const { controls, draft } = conditionEditor(rule());
  controls["rule-attribute"].change("custom");
  assert.equal(controls["rule-attribute"].value, "custom");
  const render = () => renderRuleConditionSection({
    rule: draft, t, renderTextField: () => "", renderNumberField: () => "",
  });
  assert.match(render(), /data-field="attribute"[^>]+required[^]*rules.attribute_path_help/);
  const form = { querySelector: (key) => key === '[data-field="attribute"]' ? { value: "data.*.key" } : null };
  Object.assign(draft, captureRuleDraftFromForm(form, draft));
  assert.equal(serializeRuleDraft(draft).attribute, "data.*.key");
  assert.match(ruleToYaml(draft), /attribute: "data\.\*\.key"/);
  draft.attribute = "metrics.power";
  controls["rule-source"].change("value_transition");
  assert.equal(controls["rule-attribute"].value, "custom");
  assert.match(render(), /value="metrics.power"[^]*rules.attribute_variation_path_help/);
  assert.equal(serializeRuleDraft(draft).attribute, "metrics.power");
  controls["rule-attribute"].change("state");
  assert.equal(serializeRuleDraft(draft).attribute, null);
  assert.doesNotMatch(render(), /data-field="attribute"|path_help/);
  controls["rule-attribute"].change("custom");
  controls["rule-source"].change("jinja");
  controls["rule-source"].change("value");
  assert.equal(controls["rule-attribute"].value, "state");
  assert.equal(validateRuleDraft(draft).valid, true);
});

test("No change groups both saved forms without changing their target, delay or template", () => {
  for (const attribute of ["", "temperature"]) {
    const saved = rule({ operator: "unchanged", attribute, value: "", condition_template: "{{ true }}" });
    const { controls, draft } = conditionEditor(saved);
    assert.equal(controls["rule-source"].value, "unchanged");
    const scope = attribute ? "attribute" : "value";
    assert.equal(controls["rule-inactivity"].value, scope);
    assert.deepEqual(controls["rule-inactivity"].options.map(({ value }) => value), ["value", "entity", "attribute"]);
    assert.ok(controls["rule-operator"].options.every(({ value }) => value !== "unchanged"));
    for (const mobile of [true, false]) {
      const html = renderRuleConditionSection({
        rule: draft, mobile, t, renderTextField: () => "", renderNumberField: () => "",
      });
      assert.match(html, /"unchanged" aria-current="true"/);
      assert.match(html, /id="rule-inactivity"/);
      assert.equal(html.includes('id="rule-attribute"'), Boolean(attribute));
      assert.doesNotMatch(html, /id="rule-operator"/);
    }
    controls["rule-inactivity"].change(scope);
    assert.deepEqual(serializeRuleDraft(draft), serializeRuleDraft(saved));
    controls["rule-inactivity"].change("entity");
    assert.equal(controls["rule-inactivity"].value, "entity");
    assert.equal(serializeRuleDraft(draft).source, "unchanged");
    assert.equal(serializeRuleDraft(draft).attribute, null);
    controls["rule-inactivity"].change("value");
    assert.equal(draft.source, "value");
    assert.equal(draft.operator, "unchanged");
    assert.equal(draft.duration, saved.duration);
    assert.equal(draft.condition_template, saved.condition_template);
    controls["rule-source"].change("value");
    assert.equal(draft.operator, "equals");
    assert.equal(controls["rule-source"].value, "value");
  }
});

test("No change requires an explicit attribute only while monitoring a specific attribute", () => {
  const { controls, draft } = conditionEditor(rule({ source: "unchanged" }));
  controls["rule-inactivity"].change("attribute");
  assert.equal(controls["rule-inactivity"].value, "attribute");
  assert.deepEqual(validateRuleDraft(draft), { valid: false, errorKey: "rules.inactivity_attribute_required" });
  draft.attribute = "temperature";
  assert.equal(validateRuleDraft(draft).valid, true);
  const saved = serializeRuleDraft(draft);
  assert.equal(saved.attribute, "temperature");
  assert.equal(saved.source, "value");
  assert.equal(saved.operator, "unchanged");
  assert.equal("_inactivityAttribute" in saved, false);
  controls["rule-inactivity"].change("value");
  assert.equal(validateRuleDraft(draft).valid, true);
  assert.equal(serializeRuleDraft(draft).attribute, null);
});

test("history defaults follow sensor classes only on entry and compatible settings survive a mode change", () => {
  for (const [stateClass, metric] of [["measurement", "mean"], ["total_increasing", "change"], [undefined, "change"]]) {
    const { controls, draft } = conditionEditor(rule(), stateClass);
    controls["rule-source"].change("period");
    assert.equal(draft.analysis.confirmations, 1);
    const fresh = conditionEditor(rule(), stateClass);
    fresh.controls["rule-source"].change("anomaly");
    assert.equal(serializeRuleDraft(fresh.draft).analysis.confirmations, 1);
    assert.equal(draft.analysis.metric, metric);
    Object.assign(draft.analysis, { metric: "duration", target_state: "off", window: 3600, confirmations: 3 });
    draft.evaluation_interval = 600;
    controls["rule-source"].change("anomaly");
    assert.equal(draft.analysis.metric, "duration");
    assert.equal(draft.analysis.target_state, "off");
    assert.equal(draft.analysis.window, 3600);
    assert.equal(draft.analysis.confirmations, 3);
    assert.equal(serializeRuleDraft(draft).evaluation_interval, undefined);
    assert.equal(draft.analysis.reference_mode, undefined);
    assert.equal(draft.analysis.direction, "both");
    assert.equal("operator" in serializeRuleDraft(draft), false);
    assert.equal("parts" in draft.analysis, false);
    controls["rule-source"].change("period");
    assert.equal(serializeRuleDraft(draft).evaluation_interval, undefined);
    assert.equal("reference_mode" in draft.analysis, false);
    assert.equal("direction" in draft.analysis, false);
  }
  const saved = rule({ source: "period", analysis: { metric: "max", window: 600 } });
  assert.equal(conditionEditor(saved, "measurement").draft.analysis.metric, "max");
});

test("period and anomaly changes retain compatible controls only", () => {
  const { controls, draft } = conditionEditor(rule({
    source: "anomaly", analysis: { metric: "change", window: 7200, parts: 4, confirmations: 6 },
  }));
  controls["rule-source"].change("period");
  assert.deepEqual(draft.analysis, { metric: "change", window: 7200, confirmations: 6 });
  controls["rule-analysis-window"].change("1200");
  assert.equal(draft.analysis.window, 1200);
  controls["rule-source"].change("anomaly");
  assert.equal(draft.analysis.window, 900);
  assert.equal("parts" in draft.analysis, false);
  assert.ok(!controls["rule-analysis-window"].options.some(({ value }) => value === "1200"));
});

test("minimum, maximum and sum are offered only for anomalies and switch to average for period analysis", () => {
  const allowed = ["change", "delta", "mean", "duration", "count"];
  const { controls, draft } = conditionEditor(rule(), "measurement");
  const metrics = () => controls["rule-analysis-metric"].options.map(({ value }) => value);
  controls["rule-source"].change("period");
  assert.deepEqual(metrics(), allowed);
  Object.assign(draft.analysis, { window: 3600, confirmations: 3 });
  for (const metric of ["min", "max", "sum"]) {
    draft.operator = "below";
    draft.value = "0";
    controls["rule-source"].change("anomaly");
    assert.equal(draft.analysis.direction, "down");
    assert.equal("operator" in serializeRuleDraft(draft), false);
    assert.equal("value" in serializeRuleDraft(draft), false);
    assert.deepEqual(metrics(), ["change", "delta", "sum", "mean", "min", "max", "duration", "count"]);
    controls["rule-analysis-metric"].change(metric);
    assert.equal(serializeRuleDraft(draft).analysis.metric, metric);
    controls["rule-source"].change("period");
    assert.deepEqual(metrics(), allowed);
    assert.equal(controls["rule-analysis-metric"].value, "mean");
    const saved = serializeRuleDraft(draft);
    assert.deepEqual(saved.analysis, { metric: "mean", window: 3600, confirmations: 3 });
    assert.equal(saved.operator, "above");
    assert.equal(saved.value, "");
  }
});

test("editing an existing period minimum, maximum or sum preserves it until the measurement changes", () => {
  for (const metric of ["min", "max", "sum"]) {
    const analysis = { metric, window: 7200, confirmations: 2 };
    const { controls, draft } = conditionEditor(rule({ source: "period", analysis }), "measurement");
    const picker = controls["rule-analysis-metric"];
    assert.equal(picker.value, metric);
    assert.deepEqual(picker.options.filter((item) => item.disabled), [
      { value: metric, label: `rules.analysis.${metric}`, disabled: true },
    ]);
    draft.message = "Updated message";
    assert.deepEqual(serializeRuleDraft(draft).analysis, analysis);
    picker.change("mean");
    assert.equal(serializeRuleDraft(draft).analysis.metric, "mean");
    assert.ok(controls["rule-analysis-metric"].options.every(({ value }) => !["min", "max", "sum"].includes(value)));
  }
});

test("period changes use positive amounts for both directions and preserve saved signed comparisons", () => {
  const { controls, draft } = conditionEditor(rule({
    source: "period", analysis: { metric: "mean", window: 1200 }, operator: "below", value: "2.5",
  }));
  const label = (op) => controls["rule-operator"].options.find(({ value }) => value === op).label;
  controls["rule-analysis-metric"].change("delta");
  assert.equal(label("above"), "rules.analysis.increase");
  assert.equal(label("below"), "rules.analysis.decrease");
  assert.equal(draft.value, "-2.5");
  assert.match(ruleToYaml(serializeRuleDraft(draft)), /operator: "below".*value: "-2\.5"/s);
  controls["rule-operator"].change("above");
  assert.equal(draft.value, "2.5");
  controls["rule-operator"].change("below");
  assert.equal(draft.value, "-2.5");
  controls["rule-operator"].change("between");
  assert.deepEqual(draft.value, ["-2.5", ""]);
  for (const [operator, value] of [["below", "2"], ["above", "-2"]]) {
    const saved = conditionEditor(rule({ source: "period", analysis: { metric: "delta" }, operator, value }));
    assert.equal(saved.controls["rule-operator"].options.find((o) => o.value === operator).label, `operators.${operator}`);
    assert.equal(serializeRuleDraft(saved.draft).value, value);
  }
});

test("period state measurements retain the raw state and clear thresholds with incompatible units", () => {
  const { controls, draft } = conditionEditor(rule({
    source: "period", analysis: { metric: "mean", window: 1200, confirmations: 3 },
  }));
  controls["rule-analysis-metric"].change("duration");
  assert.equal(draft.value, "");
  const target = controls["rule-analysis-target_state"];
  assert.deepEqual(target.selector.state.entity_id, draft.entity_ids);
  assert.deepEqual(target.selector.state.hide_states, ["unknown", "unavailable"]);
  assert.equal(target.value, "");
  assert.equal(validateRuleDraft(draft).errorKey, "rules.analysis.state_required");
  target.change("on");
  draft.value = "900";
  controls["rule-analysis-metric"].change("count");
  assert.equal(draft.value, "");
  assert.equal(controls["rule-analysis-target_state"].value, "on");
  assert.deepEqual(draft.analysis, { metric: "count", window: 1200, confirmations: 3, target_state: "on" });
  for (const value of ["", "2.5", "-1", ["0", "1.5"], ["-1", "3"]]) {
    assert.equal(validateRuleDraft({ ...draft, value }).errorKey, "rules.analysis.count_invalid");
  }
  assert.equal(validateRuleDraft({ ...draft, value: "0" }).valid, true);
  controls["rule-operator"].change("between");
  draft.value = ["0", "3"];
  assert.equal(validateRuleDraft(draft).valid, true);
  controls["rule-analysis-metric"].change("mean");
  assert.deepEqual(draft.value, ["", ""]);
  assert.equal("target_state" in draft.analysis, false);
});

test("switching to anomaly keeps the direction without applying a hidden threshold or time slot", () => {
  const { controls, draft } = conditionEditor(rule({
    source: "period", operator: "below", value: 0, analysis: { metric: "min", window: 3600 },
    evaluation_interval: 3600,
  }));
  controls["rule-source"].change("anomaly");
  assert.equal(draft.operator, "equals");
  assert.equal(draft.value, "");
  assert.doesNotMatch(ruleToYaml(serializeRuleDraft(draft)), /operator:|value:/);
  assert.equal(draft.analysis.direction, "down");
  assert.equal(draft.analysis.reference_mode, undefined);
  assert.equal(draft.evaluation_interval, 0);
});

test("the native condition menu and sheet expose the same eight choices in four groups", () => {
  const sources = ["value", "unchanged", "jinja", "value_variation", "value_transition", "value_sequence", "period", "anomaly"];
  for (const mobile of [false, true]) {
    const markup = renderRuleConditionSection({
      rule: rule({ source: "value_transition" }), t, mobile,
      renderTextField: () => "", renderNumberField: () => "",
    });
    const picker = markup.split(mobile ? '<ha-bottom-sheet id="rule-source-sheet"' : '<ha-dropdown id="rule-source"')[1]
      .split(mobile ? "</ha-bottom-sheet>" : "</ha-dropdown>")[0];
    const choices = mobile ? /data-rule-source="([^"]+)"/g : /<ha-dropdown-item value="([^"]+)"/g;
    assert.deepEqual([...picker.matchAll(choices)].map((match) => match[1]), sources);
    assert.equal(picker.match(/class="rule-source-group"/g).length, 4);
    assert.equal(picker.match(/class="rule-source-label"/g).length, 8);
    assert.equal(picker.match(/aria-current="true"/g).length, 1);
    assert.equal(picker.match(/icon="mdi:check"/g).length, 1);
    assert.match(picker, /"value_transition" aria-current="true"/);
    for (const source of sources) assert.ok(picker.includes(`<small>rules.picker.${source}</small>`));
    assert.doesNotMatch(picker, /slot="submenu"/);
  }
});

test("dismissing the source sheet or picking the current type preserves the draft and focus", (testContext) => {
  const previous = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => callback();
  testContext.after(() => {
    if (previous) globalThis.requestAnimationFrame = previous;
    else delete globalThis.requestAnimationFrame;
  });
  const changes = [];
  let focused = 0;
  let opens = 0;
  const trigger = {
    isConnected: true, focus() { focused += 1; },
    getAttribute(key) { return this[key]; },
    setAttribute(key, value) { this[key] = value; },
  };
  const sheet = {
    localName: "ha-bottom-sheet",
    getAttribute: () => "Condition type",
    addEventListener(type, handler, options) {
      assert.equal(type, "closed");
      assert.equal(options.once, true);
      opens += 1;
      this.close = handler;
    },
  };
  const root = { querySelector: (id) => ({ "#rule-source": trigger, "#rule-source-sheet": sheet })[id] };
  const context = {
    mode: "visual", draft: rule(), sourceOptions: [{ value: "value" }, { value: "period" }],
    configureSelect() {}, configureSelector() {}, onSourceChanged: (value) => changes.push(value),
  };
  hydrateRuleEditor(root, context);
  hydrateRuleEditor(root, context);
  const pick = (ruleSource) => sheet.onclick({ target: { closest: () => ({ dataset: { ruleSource } }) } });
  for (const value of ["unsupported", "value", "period"]) {
    trigger.onclick();
    trigger.onclick();
    assert.equal(sheet.open, true);
    pick(value);
    assert.deepEqual(changes, []);
    assert.equal(sheet.open, value === "unsupported");
    sheet.open = false;
    sheet.close();
    assert.equal(trigger["aria-expanded"], "false");
  }
  assert.equal(opens, 3);
  assert.equal(focused, 3);
  assert.deepEqual(changes, ["period"]);
});

test("a rule switch only updates the draft, including the YAML and save payloads", () => {
  const enabled = {};
  const original = rule();
  const panel = {
    _ruleEditorMode: "visual", _editingRule: normalizeRuleDraft(original), _t: t,
    _ruleAttributeOptions: () => [], _configureSelector() {}, _configureSelect() {},
    _clearRuleTestResult() { this.cleared = true; },
    shadowRoot: { querySelector: (id) => id === "#rule-enabled" ? enabled : null },
  };
  hydrateRuleEditorControls.call(panel);
  enabled.onchange({ target: { checked: false } });
  assert.equal(panel._ruleDirty, true);
  assert.equal(panel.cleared, true);
  assert.equal(original.enabled, true);
  assert.equal(serializeRuleDraft(panel._editingRule).enabled, false);
  assert.match(ruleToYaml(panel._editingRule), /enabled: false/);
  const markup = renderRuleEditor({
    rule: panel._editingRule, mode: "visual", t,
    renderTextField: () => "", renderNumberField: (key) => `<ha-selector data-field="${key}"></ha-selector>`,
  });
  assert.doesNotMatch(markup, /id="rule-enabled"[^>]+checked/);
  assert.match(markup, /class="rule-information" data-rule-id="rule-1" >[\s\S]*data-rule-name>Temperature</);
  assert.match(markup, /data-field="duration"[\s\S]*class="rule-advanced"[\s\S]*data-field="evaluation_interval"[\s\S]*<\/ha-expansion-panel>\s*<div class="rule-preview">[\s\S]*data-rule-preview/);
});


test("assigning or clearing a family alone never serializes a typed threshold back to the server", () => {
  const saved = rule({ name: "Garage · Temperature", value: 25 });
  const draft = normalizeRuleDraft({ ...saved, family: "Probes" });
  assert.deepEqual(ruleUpdatePayload(saved, serializeRuleDraft(draft)), { family: "Probes" });
  draft.family = "";
  assert.deepEqual(ruleUpdatePayload({ ...saved, family: "Probes" }, serializeRuleDraft(draft)), { family: null });
  draft.family = "Heating";
  draft.value = "19";
  assert.deepEqual(ruleUpdatePayload(saved, serializeRuleDraft(draft)), serializeRuleDraft(draft));
});
