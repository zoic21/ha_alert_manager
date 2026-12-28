import { ruleInstabilitySummary } from "../utils/pack-settings.js";
import { renderRulePreview } from "./rule-preview.js";
import { alignDeltaThreshold, analysisSummary, analysisUnit, deltaDirection, historySettings, hydrateAnalysis, periodInLitres, periodMetrics, historyStateLabel, renderAnalysisFields, renderAnalysisResult, scaleVolume } from "./history-rule.js";
import { durationFieldValue, hydrateDurationFields, renderDurationField } from "./duration-field.js";
import { TRANSITION_RULE_SOURCES, ATTRIBUTE_RULE_SOURCES, CUSTOM_RULE_EXCLUDED_ENTITY_IDS, MAX_DURATION_SECONDS, MDI_CLOSE, MDI_DOTS_VERTICAL, MDI_PLUS, RANGE_RULE_OPERATORS, TEXT_RULE_OPERATORS, VARIATION_RULE_OPERATORS, VARIATION_RULE_SOURCES } from "../utils/constants.js";
import { integrationEntityId } from "../utils/integration-entities.js";
import { esc } from "../utils/escaping.js";
import { comparisonFreeRule, durationText, isAnalysisSource, newRuleDefaults, normalizeRuleTarget, ruleToYaml, supportsEvaluationInterval } from "../utils/formatting.js";
import { hydrateConfigurationSorting, renderSideDrawer, renderConfigurationRemove, renderDrawerResizeHandle, replaceBottomSheetContent } from "./configuration-drawer.js";
import { confirmDiscard } from "./confirmation-dialog.js";

function consumeRuleEditorNotice(panel, fallback) {
    const message = panel._notice?.text ?? fallback;
    panel._notice = null;
    panel._refreshUiState();
    return message;
}

export function newSequenceStep() {
    return { enabled: true, operator: "above", value: "", duration_mode: "at_least", duration: 0, _expanded: true };
}

export function normalizeRuleDraft(rule = {}) {
    const defaults = newRuleDefaults();
    const normalized = {
      ...defaults,
      ...normalizeRuleTarget(rule),
      entity_ids: [...(rule.entity_ids ?? defaults.entity_ids)],
      label_ids: [...(rule.label_ids ?? defaults.label_ids)],
      steps: (rule.steps ?? [newSequenceStep(), newSequenceStep()]).map((step) => ({ ...step, value: Array.isArray(step.value) ? [...step.value] : step.value })),
    };
    if (isAnalysisSource(normalized.source)) {
      normalized.analysis = historySettings(rule);
      normalized.evaluation_interval = 0;
      normalized.duration = 0;
    }
    if ((normalized.source === "period" || VARIATION_RULE_SOURCES.has(normalized.source))
      && !VARIATION_RULE_OPERATORS.has(normalized.operator)) {
      normalized.operator = "above";
    }
    if (TEXT_RULE_OPERATORS.has(normalized.operator)) {
      normalized.value = ruleValueList(normalized.value);
    } else if (RANGE_RULE_OPERATORS.has(normalized.operator)) {
      const bounds = ruleValueList(normalized.value);
      normalized.value = [bounds[0] ?? "", bounds[1] ?? ""];
    } else {
      normalized.value = normalized.operator === "unchanged"
        ? ""
        : ruleValueList(normalized.value)[0] ?? "";
    }
    return normalized;
}

function formField(form, name) {
    return form.querySelector?.(`[data-field="${name}"]`)
      ?? form.elements?.namedItem?.(name)
      ?? form.querySelector?.(`[name="${name}"]`);
}

export function captureRuleDraftFromForm(form, currentRule = {}, selectorValues = {}) {
    const value = (name) => {
      const field = formField(form, name);
      const raw = durationFieldValue(field);
      if (field?.dataset?.deltaDirection && raw !== "") {
        if (!Number.isFinite(Number(raw)) || Number(raw) < 0) return "";
        if (field.dataset.deltaDirection === "decrease") return -Number(raw);
      }
      if (field?.dataset?.durationValue !== undefined && Number.isNaN(raw) && currentRule.source === "period") return "";
      return field?.dataset?.litres ? scaleVolume(raw, 0.001) : raw;
    };
    const optionalNumber = (name) => {
      const raw = value(name);
      return raw === undefined
        ? currentRule[name] ?? null
        : raw === "" ? null : Number(raw);
    };
    const source = value("source") ?? currentRule.source ?? "value";
    const comparisonFree = comparisonFreeRule(source, currentRule.operator);
    const selectedOperator = value("operator") ?? currentRule.operator ?? "equals";
    const operator = comparisonFree ? "equals" : selectedOperator;
    const valueInputs = Array.from(form.querySelectorAll?.("[data-rule-value-index]") ?? []);
    let ruleValue;
    if (comparisonFree || operator === "unchanged") {
      ruleValue = "";
    } else if (valueInputs.length) {
      ruleValue = valueInputs.map((input) => String(input.value));
    } else if (RANGE_RULE_OPERATORS.has(operator)) {
      const currentBounds = ruleValueList(currentRule.value);
      ruleValue = [
        String(value("lower-bound") ?? currentBounds[0] ?? ""),
        String(value("upper-bound") ?? currentBounds[1] ?? ""),
      ];
    } else if (TEXT_RULE_OPERATORS.has(operator)) {
      ruleValue = ruleValueList(value("value") ?? currentRule.value)
        .map((item) => String(item));
    } else {
      // During a switch from a range the old fields are still mounted.
      const previous = Array.isArray(currentRule.value) ? currentRule.value[0] : currentRule.value;
      ruleValue = String(value("value") ?? previous ?? "");
    }
    const selectorEntityIds = selectorValues.entityIds;
    const entityIds = Array.isArray(selectorEntityIds)
      && selectorEntityIds.length === 0
      && currentRule.entity_ids?.length
      ? currentRule.entity_ids
      : selectorEntityIds ?? currentRule.entity_ids ?? [];
    return {
      ...currentRule,
      ...(isAnalysisSource(source) ? { analysis: historySettings({ ...currentRule, source }, value) } : {}),
      name: String(value("name") ?? currentRule.name ?? ""),
      entity_ids: Array.isArray(entityIds) ? [...entityIds] : [String(entityIds)],
      enabled: Boolean(currentRule.enabled ?? true),
      source,
      attribute: String(value("attribute") ?? currentRule.attribute ?? ""),
      operator,
      value: ruleValue,
      steps: captureSequenceSteps(form, currentRule.steps),
      sequence_timeout: Number(value("sequence_timeout") ?? currentRule.sequence_timeout ?? 0),
      from_value: String(value("from_value") ?? currentRule.from_value ?? ""),
      to_value: String(value("to_value") ?? currentRule.to_value ?? ""),
      auto_resolve: Number(value("auto_resolve") ?? currentRule.auto_resolve ?? 1),
      resolve_mode: value("resolve_mode") ?? currentRule.resolve_mode ?? "duration",
      resolve_condition: captureResolutionCondition(form, currentRule.resolve_condition),
      duration: Number(value("duration") ?? currentRule.duration ?? 900),
      evaluation_interval: Number(value("evaluation_interval") ?? currentRule.evaluation_interval ?? 0),
      message: String(selectorValues.message || currentRule.message || ""),
      update_message_when_active: Boolean(
        form.querySelector?.("#rule-update-message-when-active")?.checked
          ?? form.elements?.namedItem?.("update_message_when_active")?.checked
          ?? currentRule.update_message_when_active
          ?? false
      ),
      condition_template: String(
        selectorValues.conditionTemplate || currentRule.condition_template || "",
      ),
      flapping_enabled: Boolean(
        form.querySelector?.("#rule-flapping-enabled")?.checked
          ?? currentRule.flapping_enabled
          ?? false
      ),
      flapping_occurrences: optionalNumber("flapping_occurrences"),
      flapping_window: optionalNumber("flapping_window"),
      flapping_recovery: optionalNumber("flapping_recovery"),
    };
}

export function captureResolutionCondition(form, condition = { operator: "below", value: "" }) {
    condition ??= { operator: "below", value: "" };
    const row = form.querySelector?.("[data-resolution-condition]");
    if (!row) return { ...condition };
    const captured = captureRuleDraftFromForm(row, condition);
    return { operator: captured.operator, value: preserveSequenceValue(condition.value, captured.value) };
}

export function captureSequenceSteps(form, steps = []) {
    const rows = Array.from(form.querySelectorAll?.("[data-sequence-step]") ?? []);
    if (!rows.length) return steps.map((step) => ({ ...step, value: Array.isArray(step.value) ? [...step.value] : step.value }));
    return rows.map((row, index) => {
      const step = steps[index] ?? newSequenceStep();
      const captured = captureRuleDraftFromForm(row, { ...step, steps: [] });
      const read = (key) => durationFieldValue(formField(row, `sequence-${index}-${key}`));
      const mode = read("mode") ?? step.duration_mode ?? "at_least";
      return {
        _expanded: step._expanded ?? false,
        enabled: row.querySelector?.("[data-sequence-enabled]")?.checked ?? step.enabled ?? true,
        operator: captured.operator,
        value: preserveSequenceValue(step.value, captured.value),
        duration_mode: mode,
        duration: Number(read("duration") ?? step.duration ?? 0),
        ...(mode === "between" ? { duration_max: Number(read("duration_max") ?? step.duration_max ?? 0) } : {}),
      };
    });
}

function preserveSequenceValue(previous, captured) {
    if (Array.isArray(previous) && Array.isArray(captured)) {
      return captured.map((value, index) => String(previous[index]) === String(value) ? previous[index] : value);
    }
    if (!Array.isArray(previous) && Array.isArray(captured) && captured.length === 1 && String(previous) === String(captured[0])) return previous;
    return String(previous) === String(captured) ? previous : captured;
}

export function serializeRuleDraft(draft) {
    const source = draft.source;
    const comparisonFree = comparisonFreeRule(source, draft.operator);
    const operator = comparisonFree ? "equals" : draft.operator;
    const comparisonValue = comparisonFree || operator === "unchanged"
      ? ""
      : RANGE_RULE_OPERATORS.has(operator)
      ? ruleValueList(draft.value).slice(0, 2).map((item) => String(item))
      : TEXT_RULE_OPERATORS.has(operator)
      ? ruleValueList(draft.value).map((item) => item.trim())
      : String(draft.value ?? "");
    return {
      name: String(draft.name ?? "").trim(),
      entity_ids: [...(draft.entity_ids ?? [])],
      label_ids: [...(draft.label_ids ?? [])],
      enabled: Boolean(draft.enabled ?? true),
      source,
      attribute: ATTRIBUTE_RULE_SOURCES.has(source)
        ? String(draft.attribute ?? "").trim() || null
        : null,
      ...(source === "anomaly" && comparisonFree ? {} : { operator, value: comparisonValue }),
      ...(TRANSITION_RULE_SOURCES.has(source) ? { from_value: draft.from_value, to_value: draft.to_value, auto_resolve: Number(draft.auto_resolve ?? 1), resolve_mode: draft.resolve_mode ?? "duration" } : {}),
      ...(source === "value_sequence" ? {
        steps: (draft.steps ?? []).map(({ _expanded, ...step }) => ({ ...step, value: Array.isArray(step.value) ? [...step.value] : step.value })),
        sequence_timeout: Number(draft.sequence_timeout ?? 0),
        auto_resolve: Number(draft.auto_resolve ?? 1),
        resolve_mode: draft.resolve_mode ?? "duration",
      } : {}),
      ...((TRANSITION_RULE_SOURCES.has(source) || source === "value_sequence") && draft.resolve_mode === "condition"
        ? { resolve_condition: { ...draft.resolve_condition } } : {}),
      ...(isAnalysisSource(source) ? { analysis: historySettings(draft) } : {}),
      duration: source === "value_sequence" || isAnalysisSource(source) ? 0 : Number(draft.duration),
      ...(!isAnalysisSource(source) ? { evaluation_interval: supportsEvaluationInterval(source) ? Number(draft.evaluation_interval ?? 0) : 0 } : {}),
      message: String(draft.message ?? "").trim() || null,
      update_message_when_active: Boolean(draft.update_message_when_active),
      condition_template: source === "value_sequence" || isAnalysisSource(source) ? null : String(draft.condition_template ?? "").trim() || null,
      flapping_enabled: Boolean(draft.flapping_enabled),
      flapping_occurrences: draft.flapping_occurrences ?? null,
      flapping_window: draft.flapping_window ?? null,
      flapping_recovery: draft.flapping_recovery ?? null,
    };
}

function missingInactivityAttribute(rule) {
  return rule?._inactivityAttribute && !rule.attribute?.trim();
}

export function validateRuleDraft(draft) {
    if (missingInactivityAttribute(draft)) {
      return { valid: false, errorKey: "rules.inactivity_attribute_required" };
    }
    if (isAnalysisSource(draft.source) && ["duration", "count"].includes(draft.analysis?.metric)) {
      if (!draft.analysis.target_state?.trim()) return { valid: false, errorKey: "rules.analysis.state_required" };
      if (draft.source === "period" && draft.analysis.metric === "count" && [draft.value].flat().some((v) =>
        !String(v ?? "").trim() || !Number.isSafeInteger(Number(v)) || Number(v) < 0)) {
        return { valid: false, errorKey: "rules.analysis.count_invalid" };
      }
    }
    const conditionTemplate = String(draft.condition_template ?? "").trim();
    if (conditionTemplate || (draft.source !== "jinja"
      && !VARIATION_RULE_SOURCES.has(draft.source))) {
      return { valid: true, errorKey: null };
    }
    return {
      valid: false,
      errorKey: VARIATION_RULE_SOURCES.has(draft.source)
        ? "rules.condition_template_variation_required"
        : "rules.condition_template_required",
    };
}

export function refreshRuleEditor() {
    const layout = this.shadowRoot?.querySelector(".rules-layout");
    if (!layout || this._activeTab !== "rules") {
      this._render();
      return;
    }
    const markup = this._editingRule ? this._renderRuleEditor() : "";
    const sheet = layout.querySelector?.(".side-drawer-bottom-sheet");
    if (!replaceBottomSheetContent(sheet, markup, ".rule-editor-drawer")) {
      layout.querySelectorAll(".rule-editor-backdrop,.rule-editor-drawer,.side-drawer-bottom-sheet").forEach((node) => node.remove());
      if (markup) layout.insertAdjacentHTML("beforeend", markup);
    }
    this._hydrateSelectors();
    this._hydrateYamlEditor();
    this._syncRuleTableEditingHighlight();
}

export function refreshRuleConditionSection() {
    const section = this.shadowRoot?.querySelector?.("[data-rule-condition-section]");
    if (!section) {
      this._refreshRuleEditor();
      return;
    }
    section.outerHTML = renderRuleConditionSection({
      advancedOpen: section.querySelector?.(".rule-advanced")?.expanded,
      optionsOpen: section.querySelector?.(".rule-options")?.expanded,
      mobile: useRuleSourceSheet(this),
      ...ruleInstabilityOptions(this),
      rule: normalizeRuleDraft(this._editingRule ?? {}),
      sequenceUnit: sequenceRuleUnit(this._editingRule, this._hass?.states),
      stateLabel: historyStateLabel(this._editingRule, this._hass),
      language: this._language,
      renderTextField: (...args) => this._textField(...args),
      renderNumberField: (...args) => this._numberField(...args),
      t: (key, replacements) => this._t(key, replacements),
    });
    hydrateDurationFields(this.shadowRoot.querySelector("[data-rule-condition-section]"), this);
    this._hydrateRuleEditorControls();
}

export function clearRuleEditorError() {
    this._ruleEditorError = null;
    this.shadowRoot?.querySelector?.(".rule-editor-error")?.remove?.();
}

function ruleTestValue(value, unit = null) {
    if (value === null || value === undefined) return null;
    const rendered = typeof value === "object" ? JSON.stringify(value) : String(value);
    return unit ? `${rendered} ${unit}` : rendered;
}

function ruleTestBoolean(value, t) {
    if (value === null || value === undefined) return null;
    return t(value ? "rules.test.true" : "rules.test.false");
}

function ruleTestDetail(label, value) {
    if (value === null || value === undefined || value === "") return "";
    return `<div class="alert-details-item"><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
}

function ruleTestReason(result, t) {
    if (!result.reason) return "";
    const detail = result.error_detail ? ` (${result.error_detail})` : "";
    return `${t(`rules.test.reasons.${result.reason}`)}${detail}`;
}

function ruleTestCondition(result, t) {
    if (!result.operator) return null;
    const expected = ruleTestValue(result.comparison_value);
    return expected === null
      ? t(`operators.${result.operator}`)
      : `${t(`operators.${result.operator}`)} ${expected}`;
}

function ruleTestConclusion(result, t, formatDuration) {
    if (result.status === "error") return t("rules.test.conclusion_error");
    if (result.status === "indeterminate") {
      return t("rules.test.conclusion_indeterminate");
    }
    if (result.status === "no_match") return t("rules.test.conclusion_no_match");
    return Number(result.duration) === 0
      ? t("rules.test.conclusion_immediate")
      : t("rules.test.conclusion_pending", {
        duration: formatDuration(result.duration),
      });
}

export function renderRuleTestResult(result, context) {
    if (!result) return "";
    const { t, formatDuration } = context;
    if (result.request_error) {
      return `<ha-alert class="rule-test-summary" alert-type="error" role="alert"><strong>${esc(t("rules.test.title_error"))}</strong><div>${esc(result.request_error)}</div></ha-alert>`;
    }
    if (result.history_days) return renderAnalysisResult(result, context);
    const alertType = result.error_count === result.total
      ? "error"
      : result.indeterminate_count > 0 || result.error_count > 0
      ? "warning"
      : result.matched_count > 0 ? "success" : "info";
    const summary = t("rules.test.summary", {
      matched: result.matched_count,
      total: result.total,
    });
    const items = (result.results ?? []).map((item) => {
      const variation = VARIATION_RULE_SOURCES.has(item.source);
      const statusIcon = item.status === "match"
        ? "mdi:check-circle"
        : item.status === "no_match"
        ? "mdi:close-circle-outline"
        : item.status === "indeterminate"
        ? "mdi:help-circle-outline"
        : "mdi:alert-circle";
      const statusLabel = t(`rules.test.status_${item.status}`);
      const reason = ruleTestReason(item, t);
      const unchanged = item.unchanged_seconds === null
        || item.unchanged_seconds === undefined
        ? null
        : t("rules.test.unchanged_elapsed", {
          duration: formatDuration(item.unchanged_seconds),
        });
      const messageError = item.message_error
        ? t("rules.test.message_error", { error: item.message_error })
        : null;
      return `<ha-expansion-panel outlined class="rule-test-entity">
        <div slot="header" class="rule-test-entity-header"><ha-icon icon="${statusIcon}"></ha-icon><code>${esc(item.entity_id)}</code><span>${esc(statusLabel)}</span></div>
        <div class="rule-test-details">
          <dl class="alert-details-list">
          ${ruleTestDetail(t("rules.test.entity"), item.name)}
          ${ruleTestDetail(t("rules.test.source"), t(`rules.source_${item.source}`))}
          ${ruleTestDetail(t("rules.test.attribute"), item.attribute)}
          ${ruleTestDetail(t("rules.test.current_state"), ruleTestValue(item.state, item.source === "value" && !item.attribute ? item.unit : null))}
          ${variation ? "" : ruleTestDetail(t("rules.test.extracted_value"), ruleTestValue(item.raw_value ?? item.value, item.source !== "jinja" ? item.unit : null))}
          ${ruleTestDetail(t("rules.test.condition"), ruleTestCondition(item, t))}
          ${ruleTestDetail(t("rules.test.comparison_result"), ruleTestBoolean(item.comparison_result, t))}
          ${ruleTestDetail(t("rules.test.jinja_result"), ruleTestBoolean(item.jinja_result, t))}
          ${ruleTestDetail(t("rules.test.baseline"), ruleTestValue(item.baseline, item.unit))}
          ${ruleTestDetail(t("rules.test.current_value"), ruleTestValue(item.current_value, item.unit))}
          ${ruleTestDetail(t("rules.test.variation"), ruleTestValue(item.variation, item.unit))}
          ${ruleTestDetail(t("rules.test.unchanged"), unchanged)}
          ${ruleTestDetail(t("rules.test.duration_reached"), ruleTestBoolean(item.duration_reached, t))}
          ${ruleTestDetail(t("rules.test.final_result"), ruleTestBoolean(item.final_result, t))}
          ${ruleTestDetail(t("rules.test.delay"), formatDuration(item.duration))}
          ${ruleTestDetail(t("rules.test.reason"), reason)}
          ${item.sequence ? renderSequenceDiagnostics(item.sequence, t, formatDuration) : ""}
          ${["notification_profiles", "notification_reminder_profiles", "notification_resolved_profiles"].map((key) => ruleTestDetail(
            t(`rules.test.${key}`),
            item[key]?.length ? item[key].map((profile) => profile.name).join(", ") : "-",
          )).join("")}
          </dl>
          ${item.message ? `<ha-alert class="rule-test-message" alert-type="info"><strong>${esc(t("rules.test.generated_message"))}</strong><div>${esc(item.message)}</div></ha-alert>` : ""}
          ${messageError ? `<ha-alert class="rule-test-message" alert-type="error">${esc(messageError)}</ha-alert>` : ""}
          <p class="rule-test-conclusion">${esc(ruleTestConclusion(item, t, formatDuration))}</p>
        </div>
      </ha-expansion-panel>`;
    }).join("");
    return `<ha-alert class="rule-test-summary" alert-type="${alertType}" role="status">${esc(summary)}</ha-alert><div class="rule-test-entities">${items}</div>`;
}

export function renderRuleTestResultPanel(result = this._ruleTestResult) {
    return renderRuleTestResult(result, {
      rule: this._editingRule,
      language: this._language, timeZone: this._hass?.config?.time_zone,
      t: (key, replacements) => this._t(key, replacements),
      formatDuration: (value) => this._durationText(value),
    });
}

export function updateRuleTestDisplay({ scroll = false } = {}) {
    const result = this.shadowRoot?.querySelector?.("[data-rule-test-result]");
    if (result) result.innerHTML = this._renderRuleTestResult();
    const button = this.shadowRoot?.querySelector?.('[data-action="test-rule"]');
    if (button) {
      button.disabled = Boolean(this._ruleTestLoading);
      button.loading = Boolean(this._ruleTestLoading);
      button.toggleAttribute?.("loading", Boolean(this._ruleTestLoading));
    }
    if (!scroll) return;
    const form = this.shadowRoot?.querySelector?.("#rule-form");
    if (typeof form?.scrollTo === "function") {
      form.scrollTo({ top: 0, behavior: "smooth" });
    } else if (form) form.scrollTop = 0;
}

export function clearRuleTestResult() {
    if (!this._ruleTestLoading && this._ruleTestResult === null) return;
    this._ruleTestSequence += 1;
    this._ruleTestLoading = false;
    this._ruleTestResult = null;
    this._updateRuleTestDisplay();
}

export function ruleAttributeOptions() {
    const attributes = new Set();
    for (const entityId of this._editingRule?.entity_ids ?? []) {
      const stateAttributes = this._hass?.states?.[entityId]?.attributes;
      if (!stateAttributes || typeof stateAttributes !== "object") continue;
      for (const attribute of Object.keys(stateAttributes)) attributes.add(attribute);
    }
    return [...attributes].sort();
}

export function refreshRuleAttributeSelector() {
    const element = this.shadowRoot?.querySelector?.("#rule-attribute");
    if (!element) return;
    element.hass = this._hass;
    element.selector = {
      select: {
        options: this._ruleAttributeOptions(),
        custom_value: true,
        mode: "dropdown",
      },
    };
    element.value = this._editingRule?.attribute ?? "";
}

function renderSavedRuleActions(t, duplicateLabel) {
  return `<ha-dropdown-item value="duplicate-rule"><ha-icon slot="icon" icon="mdi:plus-circle-multiple-outline"></ha-icon>${esc(duplicateLabel)}</ha-dropdown-item>
    <ha-dropdown-item value="delete-rule" variant="danger"><ha-icon slot="icon" icon="mdi:delete"></ha-icon>${esc(t("buttons.delete"))}</ha-dropdown-item>`;
}

function markRuleCreated(panel, id) {
  const drawer = panel.shadowRoot.querySelector(".rule-editor-drawer");
  if (!drawer) return;
  drawer.setAttribute("aria-label", panel._t("rules.aria_edit_dialog"));
  drawer.querySelector('ha-dialog-header [slot="title"]').textContent = panel._t("rules.modify");
  drawer.querySelector("[data-rule-editor-menu]").insertAdjacentHTML(
    "beforeend", renderSavedRuleActions((key) => panel._t(key), panel._duplicateRuleLabel()),
  );
  const information = drawer.querySelector(".rule-information");
  if (information) information.dataset.ruleId = id;
}

export function renderRuleEditor(context) {
    const {
      rule,
      mode,
      busy,
      editorError,
      yamlError,
      testResult,
      testLoading,
      t,
      duplicateLabel,
      bottomSheetTag,
      renderTextField,
      renderNumberField,
      flappingAvailable = false,
    } = context;
    const yamlMode = mode === "yaml";
    const historical = isAnalysisSource(rule.source);
    const simulationHelp = historical ? esc(t("rules.analysis.simulate_help")) : "";
    const editorAlert = mode === "visual" && editorError ? `<ha-alert class="rule-editor-error" alert-type="error" role="alert">${esc(editorError)}</ha-alert>` : "";
    const testButton = mode === "visual" ? `<ha-button type="button" appearance="plain" data-action="test-rule" ${testLoading ? "disabled loading" : ""}
      ${historical ? `title="${simulationHelp}" aria-description="${simulationHelp}"` : ""}>
      <ha-icon slot="start" icon="mdi:${historical ? "play" : "flask-outline"}"></ha-icon>${esc(t(historical ? "rules.analysis.simulate" : "buttons.test"))}
    </ha-button>` : "";
    const editorContent = yamlMode
      ? renderRuleYamlEditor({ yamlError, t })
      : renderRuleVisualEditor({
        rule, t, renderTextField, renderNumberField, flappingAvailable, flappingSummary: context.flappingSummary,
        testResult,
        renderTestResult: context.renderTestResult,
        sequenceUnit: context.sequenceUnit, language: context.language, stateLabel: context.stateLabel,
        mobile: context.mobile, informationOpen: context.informationOpen,
        advancedOpen: context.advancedOpen || editorError,
        optionsOpen: context.optionsOpen || editorError,
      });
    const drawer = `<ha-card outlined class="side-drawer rule-editor-drawer" role="dialog" aria-modal="false" aria-label="${esc(t(rule.id ? "rules.aria_edit_dialog" : "rules.aria_create_dialog"))}">
      ${renderDrawerResizeHandle(t("rules.aria_resize"))}
      <ha-dialog-header show-border>
        <ha-icon-button id="rule-editor-close" slot="navigationIcon" data-action="cancel-rule"></ha-icon-button>
        <span slot="title">${esc(t(rule.id ? "rules.modify" : "rules.create"))}</span>
        ${yamlMode ? "" : `<ha-switch slot="actionItems" id="rule-enabled" aria-label="${esc(t("rules.enabled"))}" title="${esc(t("rules.enabled"))}" ${rule.enabled !== false ? "checked" : ""}></ha-switch>`}
        <ha-dropdown slot="actionItems" data-rule-editor-menu size="m" placement="bottom-end"><ha-icon-button slot="trigger" aria-label="${esc(t("rules.aria_menu"))}" title="${esc(t("rules.aria_menu"))}"><ha-svg-icon path="${MDI_DOTS_VERTICAL}"></ha-svg-icon></ha-icon-button><ha-dropdown-item value="switch-editor"><ha-icon slot="icon" icon="mdi:playlist-edit"></ha-icon>${esc(t(yamlMode ? "rules.edit_visually" : "rules.edit_yaml"))}</ha-dropdown-item>${rule.id ? renderSavedRuleActions(t, duplicateLabel) : ""}</ha-dropdown>
      </ha-dialog-header>
      <form id="rule-form" class="side-drawer-form rule-editor-form">
        ${editorContent}
      </form>
        <div class="actions side-drawer-actions rule-editor-actions">${editorAlert}
          ${testButton}<span class="action-spacer"></span>
          <ha-button appearance="accent" variant="brand" data-action="save-rule" ${busy ? "disabled" : ""}><ha-icon slot="start" icon="mdi:content-save"></ha-icon>${esc(t("buttons.save"))}</ha-button>
        </div>
    </ha-card>`;
    return renderSideDrawer({
      drawer,
      backdropClass: "rule-editor-backdrop",
      closeAction: "cancel-rule",
      bottomSheetTag,
    });
}

function useRuleSourceSheet(panel) {
  return panel._narrow && Boolean(globalThis.customElements?.get("ha-bottom-sheet"));
}

export function renderRuleEditorPanel() {
    const information = this.shadowRoot?.querySelector?.(".rule-information");
    const sameRule = information?.dataset?.ruleId === String(this._editingRule?.id ?? "");
    return renderRuleEditor({
      rule: normalizeRuleDraft(this._editingRule ?? {}),
      sequenceUnit: sequenceRuleUnit(this._editingRule, this._hass?.states),
      stateLabel: historyStateLabel(this._editingRule, this._hass),
      language: this._language,
      mode: this._ruleEditorMode,
      busy: this._busy,
      editorError: this._ruleEditorError,
      yamlError: this._ruleYamlError,
      testResult: this._ruleTestResult,
      testLoading: this._ruleTestLoading,
      t: (key, replacements) => this._t(key, replacements),
      duplicateLabel: this._duplicateRuleLabel(),
      bottomSheetTag: this._nativeBottomSheetTag(),
      mobile: useRuleSourceSheet(this),
      informationOpen: sameRule ? information.expanded : undefined,
      advancedOpen: sameRule && this.shadowRoot.querySelector(".rule-advanced")?.expanded,
      optionsOpen: sameRule && this.shadowRoot.querySelector(".rule-options")?.expanded,
      renderTextField: (...args) => this._textField(...args),
      renderNumberField: (...args) => this._numberField(...args),
      renderTestResult: (result) => this._renderRuleTestResult(result),
      ...ruleInstabilityOptions(this),
    });
}

function ruleIdentity(rule, t) {
  return {
    name: rule.name || t("rules.editor_information"),
    entities: rule.entity_ids?.length ? rule.entity_ids.join(", ") : t("rules.editor_information_help"),
  };
}

export function renderRuleVisualEditor(context) {
    const { rule, t, renderTextField, testResult, renderTestResult = () => "" } = context;
    const identity = ruleIdentity(rule, t);
    const expanded = !rule.name || !rule.entity_ids?.length || (context.informationOpen ?? !rule.id);
    return `
        <div class="rule-test-result" data-rule-test-result>${renderTestResult(testResult)}</div>
        <ha-expansion-panel class="rule-information" data-rule-id="${esc(rule.id ?? "")}" ${expanded ? "expanded" : ""}>
          <div slot="header" class="rule-identity">
            <ha-icon icon="mdi:bell-outline" aria-hidden="true"></ha-icon>
            <div><strong data-rule-name>${esc(identity.name)}</strong><small data-rule-entities>${esc(identity.entities)}</small></div>
          </div>
          <div class="fields">
            ${renderTextField("name", t("rules.name"), rule.name, true, "name", "full")}
            <div class="field full"><ha-selector id="rule-entity-ids" label="${esc(t("rules.entities"))}" helper="${esc(t("rules.entities_help"))}"></ha-selector></div>
            <div class="field full"><ha-selector id="rule-label-ids" label="${esc(t("rules.labels"))}" helper="${esc(t("rules.labels_help"))}"></ha-selector></div>
          </div>
        </ha-expansion-panel>
        ${renderRuleConditionSection(context)}`;
}

// Two stored forms track different clocks. Group them only in the visual editor.
function ruleConditionType(rule) {
  const source = rule.source ?? "value";
  return source === "value" && rule.operator === "unchanged" ? "unchanged" : source;
}

function inactivityScope(rule) {
  if (rule.source === "unchanged") return "entity";
  return rule.attribute || rule._inactivityAttribute ? "attribute" : "value";
}

function renderRuleAttribute(rule, t) {
  if (ruleConditionType(rule) === "unchanged") {
    if (inactivityScope(rule) !== "attribute") return "";
    return `<div class="field rule-attribute-field"><ha-selector id="rule-attribute" data-field="attribute" label="${esc(t("rules.attribute"))}" required></ha-selector></div>`;
  }
  const help = rule.source === "value" ? "rules.attribute_path_help" : "rules.attribute_variation_path_help";
  return `<div class="field rule-attribute-field" ${ATTRIBUTE_RULE_SOURCES.has(rule.source) ? "" : "hidden"}><ha-selector id="rule-attribute" data-field="attribute" label="${esc(t("rules.attribute_name"))}" helper="${esc(t(help))}"></ha-selector></div>`;
}

function renderRuleAdvancedFields({ rule, t, renderNumberField }, optionalTemplate) {
    const interval = supportsEvaluationInterval(rule.source)
      ? renderNumberField("evaluation_interval", t("rules.evaluation_interval"), rule.evaluation_interval ?? 0, t("units.seconds"), 0, MAX_DURATION_SECONDS, { nameMode: "name", help: t("rules.evaluation_interval_help") })
      : "";
    return `<div class="fields">
      ${ruleConditionType(rule) === "unchanged" ? "" : renderRuleAttribute(rule, t)}
      ${optionalTemplate}
      ${interval}
    </div>`;
}

function ruleInstabilityOptions(panel) {
  const pack = panel._config?.automatic?.flapping;
  return {
    flappingAvailable: Boolean(pack?.enabled),
    flappingSummary: ruleInstabilitySummary(panel._editingRule, pack, panel._hass, (key, vars) => panel._t(key, vars)),
  };
}

function renderRuleOptions({ rule, t, renderNumberField, flappingAvailable, flappingSummary = "", optionsOpen }) {
    return `<ha-expansion-panel class="rule-options" ${optionsOpen ? "expanded" : ""}>
        <div slot="header" class="rule-options-title"><ha-icon icon="mdi:message-text-outline" aria-hidden="true"></ha-icon>${esc(t("rules.message_settings"))}</div>
        <div class="fields">
          <div class="field full rule-message-field"><ha-selector id="rule-message-template" label="${esc(t("rules.message_optional"))}" helper="${esc(t("rules.message_help"))}"></ha-selector></div>
          <div class="field full"><div class="switch-field-row"><span class="field-label">${esc(t("rules.update_message_when_active"))}</span><ha-switch id="rule-update-message-when-active" name="update_message_when_active" aria-label="${esc(t("rules.update_message_when_active"))}" ${rule.update_message_when_active ? "checked" : ""}></ha-switch></div><small>${esc(t(isAnalysisSource(rule.source) ? "rules.analysis.message_help" : "rules.update_message_when_active_help"))}</small></div>
        </div>
        ${flappingAvailable ? `<section class="rule-flapping-section">
          <div class="switch-field-row"><span class="field-label">${esc(t("rules.flapping_enabled"))}</span><ha-switch id="rule-flapping-enabled" aria-label="${esc(t("rules.flapping_enabled"))}" ${rule.flapping_enabled ? "checked" : ""}></ha-switch></div>
          <div class="fields rule-flapping-settings" ${rule.flapping_enabled ? "" : "hidden"}>
            ${renderNumberField("flapping_occurrences", t("automatic.fields.flapping_occurrences.label"), rule.flapping_occurrences, "", 2, 1000, { required: false, nameMode: "name" })}
            ${renderNumberField("flapping_window", t("automatic.fields.flapping_window.label"), rule.flapping_window, t("units.seconds"), 1, MAX_DURATION_SECONDS, { required: false, nameMode: "name" })}
            ${renderNumberField("flapping_recovery", t("automatic.fields.flapping_recovery.label"), rule.flapping_recovery, t("units.seconds"), 1, MAX_DURATION_SECONDS, { required: false, nameMode: "name" })}
            <small class="full">${esc(t("rules.flapping_help"))}</small>
            <div class="full" data-instability-summary role="status">${esc(flappingSummary)}</div>
          </div>
        </section>` : ""}
      </ha-expansion-panel>`;
}

const RULE_SOURCE_GROUPS = [
  ["monitor", [["value", "gauge"], ["unchanged", "timer-sand"], ["jinja", "code-braces"]]],
  ["change", [["value_variation", "delta"], ["value_transition", "swap-horizontal"], ["value_sequence", "format-list-numbered"]]],
  ["period", [["period", "chart-bar"]]],
  ["anomaly", [["anomaly", "chart-bell-curve"]]],
];

function ruleSourceOptions(t) {
  return RULE_SOURCE_GROUPS.flatMap(([, items]) =>
    items.map(([value]) => ({ value, label: t(`rules.source_${value}`) })));
}

function renderRuleSource(rule, t, mobile) {
  const title = esc(t("rules.picker.title"));
  const source = ruleConditionType(rule);
  const known = RULE_SOURCE_GROUPS.some(([, items]) => items.some(([value]) => value === source));
  const label = esc(t(known ? `rules.source_${source}` : "rules.source"));
  const attributes = mobile
    ? 'id="rule-source" aria-expanded="false" aria-haspopup="dialog" aria-controls="rule-source-sheet"'
    : 'slot="trigger"';
  const trigger = `<ha-button type="button" ${attributes} appearance="plain" variant="brand" with-caret aria-label="${title} · ${label}">${label}</ha-button>`;
  const items = RULE_SOURCE_GROUPS.map(([group, entries]) => {
    const heading = `<h4 class="rule-source-group">${esc(t(`rules.picker.group_${group}`))}</h4>`;
    return heading + entries.map(([value, icon]) => {
      const current = source === value;
      const name = esc(t(`rules.source_${value}`));
      const hint = esc(t(`rules.picker.${value}`));
      const content = `<ha-icon slot="${mobile ? "start" : "icon"}" icon="mdi:${icon}" aria-hidden="true"></ha-icon>
        <span class="rule-source-label">${name}<small>${hint}</small></span>
        ${current ? `<ha-icon slot="${mobile ? "end" : "details"}" icon="mdi:check" aria-hidden="true"></ha-icon>` : ""}`;
      return mobile
        ? `<ha-button type="button" appearance="plain" variant="neutral" data-rule-source="${value}" aria-current="${current}">${content}</ha-button>`
        : `<ha-dropdown-item value="${value}" aria-current="${current}" ${current ? "selected" : ""}>${content}</ha-dropdown-item>`;
    }).join("");
  }).join("");
  if (!mobile) return `<ha-dropdown id="rule-source" placement="bottom-end">${trigger}${items}</ha-dropdown>`;
  return `${trigger}<ha-bottom-sheet id="rule-source-sheet" aria-label="${title}">
    <ha-dialog-header slot="header">
      <ha-icon-button slot="navigationIcon" data-dialog="close" aria-label="${esc(t("rules.aria_close"))}" title="${esc(t("rules.aria_close"))}"><ha-icon icon="mdi:close"></ha-icon></ha-icon-button>
      <span slot="title">${title}</span>
    </ha-dialog-header>
    <div class="rule-source-list">${items}</div>
  </ha-bottom-sheet>`;
}

function hydrateRuleSource(root, context) {
  const sheet = root?.querySelector?.("#rule-source-sheet");
  const source = ruleConditionType(context.draft);
  const choose = (value) => {
    context.onSourceChanged(value);
    const trigger = root?.querySelector?.("#rule-source");
    const button = trigger?.querySelector?.('[slot="trigger"]') ?? trigger;
    // A structural refresh also focuses the drawer close button during hydration.
    if (button?.isConnected) requestAnimationFrame(() => {
      if (button.isConnected) button.focus({ preventScroll: true });
    });
  };
  if (sheet?.localName !== "ha-bottom-sheet") {
    context.configureSelect("rule-source", context.sourceOptions, source, choose);
    return;
  }
  const trigger = root.querySelector("#rule-source");
  sheet.accessibleLabel = sheet.getAttribute("aria-label");
  trigger.onclick = () => {
    if (trigger.getAttribute("aria-expanded") === "true") return;
    trigger.setAttribute("aria-expanded", "true");
    let selected;
    sheet.onclick = (event) => {
      const value = event.target.closest?.("[data-rule-source]")?.dataset.ruleSource;
      if (!sheet.open || !context.sourceOptions.some((item) => item.value === value)) return;
      selected = value;
      sheet.open = false;
    };
    sheet.addEventListener("closed", () => {
      if (!trigger.isConnected) return;
      trigger.setAttribute("aria-expanded", "false");
      if (selected && selected !== source) {
        context.onSourcePicked?.();
        choose(selected);
      } else trigger.focus({ preventScroll: true });
    }, { once: true });
    sheet.open = true;
  };
}

function updateRuleIdentity(panel) {
  const header = panel.shadowRoot?.querySelector?.(".rule-information");
  if (!header) return;
  const identity = ruleIdentity(panel._editingRule, (key) => panel._t(key));
  header.querySelector("[data-rule-name]").textContent = identity.name;
  header.querySelector("[data-rule-entities]").textContent = identity.entities;
}

function updateRulePreview(panel) {
  const section = panel.shadowRoot?.querySelector?.("[data-rule-condition-section]");
  const preview = section?.querySelector?.("[data-rule-preview]");
  if (!preview) return;
  const rule = panel._editingRule;
  const t = (key, vars) => panel._t(key, vars);
  const unit = sequenceRuleUnit(rule, panel._hass?.states);
  for (const label of section.querySelectorAll?.("[data-comparison-unit]") ?? []) label.textContent = unit;
  const markup = renderRulePreview(rule, t, unit, panel._language, historyStateLabel(rule, panel._hass));
  if (preview.innerHTML !== markup) preview.innerHTML = markup;
  const instability = section.querySelector?.("[data-instability-summary]");
  if (instability) {
    const text = ruleInstabilitySummary(rule, panel._config?.automatic?.flapping, panel._hass, t);
    if (instability.textContent !== text) instability.textContent = text;
  }
}

export function renderRuleConditionSection(context) {
    const { rule, t, renderTextField, renderNumberField, sequenceUnit = "", advancedOpen, language } = context;
    const jinjaOnly = rule.source === "jinja";
    const variation = VARIATION_RULE_SOURCES.has(rule.source);
    const unchanged = ruleConditionType(rule) === "unchanged";
    const transition = TRANSITION_RULE_SOURCES.has(rule.source);
    const sequence = rule.source === "value_sequence";
    const comparisonFree = unchanged || transition || sequence || comparisonFreeRule(rule.source, rule.operator);
    const historical = isAnalysisSource(rule.source);
    const requiredTemplate = jinjaOnly || variation;
    const templateKey = jinjaOnly ? "rules.condition_template_only" : variation ? "rules.condition_template_variation" : "rules.condition_template";
    const templateHelp = rule.source === "unchanged" ? "rules.condition_template_unchanged_help"
      : !requiredTemplate && rule.operator === "unchanged" ? "rules.condition_template_selected_unchanged_help"
      : `${templateKey}_help`;
    const template = historical || sequence ? "" : `<div class="field full rule-template-field"><ha-selector id="rule-condition-template" label="${esc(t(templateKey))}" ${requiredTemplate ? 'required aria-required="true"' : ""} helper="${esc(t(templateHelp))}"></ha-selector></div>`;
    const delay = historical || sequence ? "" : renderNumberField("duration", t("rules.duration"), rule.duration, t("units.seconds"), 0, MAX_DURATION_SECONDS, { nameMode: "name" });
    const unit = historical ? analysisUnit(historySettings(rule), sequenceUnit) : sequenceUnit;
    const comparison = comparisonFree || rule.source === "anomaly" ? "" : `<div class="field${RANGE_RULE_OPERATORS.has(rule.operator) ? " full" : ""}"><ha-select id="rule-operator" data-field="operator" label="${esc(t(historical ? "rules.condition" : "rules.operator"))}"></ha-select></div>${renderRuleValues({ rule, t, unit, inset: true })}`;
    const analysis = historical ? renderAnalysisFields({ rule, t, renderNumberField, comparison }) : null;
    const advanced = historical ? "" : renderRuleAdvancedFields(context, requiredTemplate ? "" : template);
    return `<div data-rule-condition-section><section class="rule-editor-section">
        <div class="rule-section-heading rule-condition-heading">
          <div class="rule-condition-title"><h3>${esc(t("rules.condition"))}</h3>${analysis?.help ?? ""}</div>
          ${renderRuleSource(rule, t, context.mobile)}
        </div>
        ${analysis?.fields ?? `
        <div class="fields rule-condition-fields">
          ${transition ? `${renderTextField("from_value", t("rules.from_value"), rule.from_value ?? "", true, "name", "", true)}${renderTextField("to_value", t("rules.to_value"), rule.to_value ?? "", true, "name", "", true)}${renderResolutionEditor({ rule, t, renderNumberField })}<small class="full">${esc(t("rules.transition_help"))}</small>` : ""}
          ${sequence ? renderSequenceEditor({ rule, t, renderNumberField, unit: sequenceUnit }) + renderResolutionEditor({ rule, t, renderNumberField }) : ""}
          ${unchanged ? `<div class="field full"><ha-select id="rule-inactivity" label="${esc(t("rules.inactivity_scope"))}"></ha-select></div>
          ${renderRuleAttribute(rule, t)}` : comparison}
          ${requiredTemplate ? template : ""}
          ${delay}
        </div>`}
        ${advanced ? `<ha-expansion-panel class="rule-advanced" ${advancedOpen ? "expanded" : ""}>
          <div slot="header" class="rule-advanced-title">
            <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
            <span>${esc(t("rules.analysis.advanced"))}</span>
          </div>
          ${advanced}
        </ha-expansion-panel>` : ""}
        <div class="rule-preview"><ha-icon icon="mdi:bell-ring-outline" aria-hidden="true"></ha-icon><div role="status" aria-atomic="true" data-rule-preview>${renderRulePreview(rule, t, sequenceUnit, language, context.stateLabel)}</div></div>
        ${renderRuleOptions(context)}
      </section></div>`;
}

export function renderRuleYamlEditor({ yamlError, t }) {
    return `<section class="rule-editor-section yaml-rule-section">
      <div class="rule-section-heading"><div><h3>${esc(t("rules.yaml_title"))}</h3><small>${esc(t("rules.yaml_help"))}</small></div></div>
      <ha-code-editor id="rule-yaml-editor" mode="yaml" aria-label="${esc(t("rules.yaml_title"))}"></ha-code-editor>
      ${yamlError ? `<div class="yaml-error" role="alert">${esc(yamlError)}</div>` : ""}
    </section>`;
}

export function renderRuleValues({ rule, t, unit = "", inset = false }) {
    if (rule.operator === "unchanged") return "";
    if (!TEXT_RULE_OPERATORS.has(rule.operator)) {
      const range = RANGE_RULE_OPERATORS.has(rule.operator);
      const values = ruleValueList(rule.value);
      const litres = periodInLitres(rule, unit);
      const periodMetric = rule.source === "period" ? rule.analysis?.metric : null;
      const delta = deltaDirection(rule);
      return (range ? ["lower-bound", "upper-bound"] : ["value"]).map((name, index) => {
        const raw = values[index] ?? "";
        const title = t(rule.source === "period" && !range ? "rules.analysis.slice_threshold" : `rules.${name.replace("-", "_")}`);
        if (periodMetric === "duration") {
          return renderDurationField(`rule-analysis-${name}`, title, raw, 0, rule.analysis.window, { attributes: { "data-field": name } });
        }
        const value = litres ? scaleVolume(raw, 1000) : delta === "decrease" && raw !== "" ? -Number(raw) : raw;
        const label = esc(title);
        const conversion = litres ? 'data-litres="true"' : delta ? `data-delta-direction="${delta}"` : "";
        const limits = periodMetric === "count" ? 'min="0" step="1"' : delta ? 'min="0" step="any"' : 'step="any"';
        return `<div class="field${!range && !inset ? " full" : ""}">
          ${inset ? "" : `<span class="field-label">${label}</span>`}
          <ha-input data-field="${name}" ${range ? "" : 'name="value"'} type="number" ${limits} ${conversion} value="${esc(value)}" required aria-label="${label}" ${inset ? `inset-label label="${label}" without-spin-buttons` : ""}>${inset ? `<span slot="end" ${isAnalysisSource(rule.source) ? "" : "data-comparison-unit"}>${esc(litres ? "L" : unit)}</span>` : ""}</ha-input>
        </div>`;
      }).join("");
    }
    const values = ruleValueList(rule.value);
    const multipleHint = rule.operator === "equals" || rule.operator === "contains"
      ? t("rules.multiple_any")
      : t("rules.multiple_none");
    return `<div class="field full rule-values-field"><span class="field-label">${esc(t("rules.values"))}</span><div class="rule-value-list">
      ${values.map((value, index) => `<div class="rule-value-row"><ha-input data-rule-value-index="${index}" type="text" value="${esc(value)}" required aria-label="${esc(t("rules.aria_value", { index: index + 1 }))}"></ha-input>${values.length > 1 ? renderConfigurationRemove(t("rules.aria_remove_value", { index: index + 1 }), "remove-rule-value", { "data-index": index }) : ""}</div>`).join("")}
    </div><div class="rule-value-footer"><small>${esc(multipleHint)}</small><ha-button appearance="plain" data-action="add-rule-value"><ha-svg-icon slot="start" path="${MDI_PLUS}"></ha-svg-icon>${esc(t("buttons.add"))}</ha-button></div></div>`;
}

export function ruleValueList(value) {
    return (Array.isArray(value) ? value : [value ?? ""]).map((item) => String(item));
}

export function ruleSummary(rule) {
    if (isAnalysisSource(rule.source)) return analysisSummary(rule, (key, vars) => this._t(key, vars), sequenceRuleUnit(rule, this._hass?.states), this._language, historyStateLabel(rule, this._hass));
    if (rule.source === "value_sequence") return this._t("rules.sequence_summary", { count: rule.steps?.length ?? 0 });
    if (TRANSITION_RULE_SOURCES.has(rule.source)) return this._t("conditions.rule.transition", { from_value: rule.from_value, to_value: rule.to_value });
    if (rule.source === "jinja") return this._t("conditions.rule.jinja", { duration: "" });
    if (rule.source === "unchanged") {
      return this._t("conditions.rule.unchanged", { duration: "" });
    }
    const source = (rule.source === "attribute" || (rule.source === "value" && rule.attribute))
      ? this._t("conditions.sources.attribute", { attribute: rule.attribute })
      : (rule.source === "attribute_variation" || (rule.source === "value_variation" && rule.attribute))
      ? this._t("conditions.sources.attribute_variation", { attribute: rule.attribute })
      : ["value_variation", "state_variation", "variation"].includes(rule.source)
      ? this._t("conditions.sources.state_variation")
      : this._t("conditions.sources.state");
    if (rule.operator === "unchanged") {
      return this._t("conditions.rule.selected_unchanged", { source, duration: "" });
    }
    const unit = VARIATION_RULE_OPERATORS.has(rule.operator)
      ? sequenceRuleUnit(rule, this._hass?.states) : "";
    const expected = this._ruleValueList(rule.value)
      .map((value) => unit ? `${value} ${unit}` : value).join(" / ");
    return `${source} ${this._t(`operators.${rule.operator}`)} ${expected}`;
}

export function duplicateRuleLabel() {
    return this._hass?.localize?.("ui.panel.config.automation.editor.duplicate")
      || (String(this._language).toLowerCase().startsWith("fr") ? "Dupliquer" : "Duplicate");
}

export async function duplicateRuleDraft() {
    if (!this._editingRule?.id) return;
    if (this._ruleEditorMode === "yaml") {
      await this._switchRuleEditor();
      if (this._ruleEditorMode !== "visual" || !this._editingRule?.id) return;
    } else {
      this._captureRuleDraft();
    }
    const source = this._editingRule;
    const duplicate = {
      ...source,
      name: "",
      entity_ids: [...(source.entity_ids ?? [])],
      label_ids: [...(source.label_ids ?? [])],
      value: Array.isArray(source.value) ? [...source.value] : source.value,
    };
    delete duplicate.id;
    this._editingRule = duplicate;
    this._ruleEditorMode = "visual";
    this._ruleYaml = "";
    this._ruleYamlError = null;
    this._ruleEditorError = null;
    this._clearRuleTestResult();
    this._ruleDirty = true;
    this._refreshRuleEditor();
}

export function handleRuleInput(event) {
    if (this._editingRule === null) return;
    const target = event.target;
    if (target?.closest?.("#rule-form")) {
      this._captureRuleDraft();
      if (target.dataset?.field === "name") updateRuleIdentity(this);
      updateRulePreview(this);
      this._clearRuleEditorError();
      this._clearRuleTestResult();
      this._ruleDirty = true;
    }
    if (target?.id === "rule-yaml-editor") {
      this._ruleYaml = String(target.value ?? this._ruleYaml);
      this._ruleYamlError = null;
    }
}

export async function cancelRuleEditor() {
    if (this._busy || (this._ruleDirty && !await confirmDiscard(this, "rules.discard_confirm"))) return;
    this._editingRule = null;
    this._ruleEditorMode = "visual";
    this._ruleYaml = "";
    this._ruleYamlError = null;
    this._ruleDirty = false;
    this._clearRuleTestResult();
    this._clearRuleEditorError();
    this._refreshRuleEditor();
}

export async function switchRuleEditor() {
    this._clearRuleEditorError();
    this._clearRuleTestResult();
    if (this._ruleEditorMode === "visual") {
      this._captureRuleDraft();
      if (missingInactivityAttribute(this._editingRule)) {
        this._ruleEditorError = this._t("rules.inactivity_attribute_required");
        this._refreshRuleEditor();
        return;
      }
      this._ruleYaml = ruleToYaml(this._editingRule ?? newRuleDefaults());
      this._ruleYamlError = null;
      this._ruleEditorMode = "yaml";
      this._refreshRuleEditor();
      return;
    }
    const ruleId = this._editingRule?.id;
    const validated = await this._call(
      {
        type: "alert_manager/rules/yaml/validate",
        yaml: this._ruleYaml,
        ...(ruleId ? { rule_id: ruleId } : {}),
      },
      "",
    );
    if (!validated) {
      this._ruleYamlError = consumeRuleEditorNotice(this, this._t("rules.yaml_invalid"));
      this._refreshRuleEditor();
      return;
    }
    this._editingRule = { ...validated, ...(ruleId ? { id: ruleId } : {}) };
    this._ruleYamlError = null;
    this._ruleEditorMode = "visual";
    this._refreshRuleEditor();
}

export async function saveRuleYaml() {
    const id = String(this._editingRule?.id ?? "");
    const message = id
      ? { type: "alert_manager/rules/yaml/update", rule_id: id, yaml: this._ruleYaml }
      : { type: "alert_manager/rules/yaml/create", yaml: this._ruleYaml };
    await persistRuleDraft(this, message);
}

async function persistRuleDraft(panel, message) {
    // Inputs remain editable while saving. Only later edits should stay dirty.
    const wasDirty = panel._ruleDirty;
    panel._ruleDirty = false;
    const updated = await panel._call(message, "");
    if (!panel._editingRule) return;
    if (!updated) {
      panel._ruleDirty ||= wasDirty;
      if (panel._ruleEditorMode === "yaml") {
        panel._ruleYamlError = consumeRuleEditorNotice(panel, panel._t("rules.yaml_invalid"));
      } else if (panel._notice?.kind === "error") {
        panel._ruleEditorError = consumeRuleEditorNotice(panel, panel._t("errors.unknown"));
      } else return;
      panel._refreshRuleEditor();
      return;
    }

    if (panel._ruleEditorMode === "yaml") {
      panel._editingRule = { ...updated };
      panel._ruleYamlError = null;
      panel.shadowRoot.querySelector(".yaml-rule-section .yaml-error")?.remove();
    } else {
      panel._editingRule.id = updated.id;
    }
    if (!message.rule_id) markRuleCreated(panel, updated.id);
    panel._replaceRule(updated);
    panel.dispatchEvent(new CustomEvent("hass-notification", {
      bubbles: true, composed: true,
      detail: { message: panel._t(message.rule_id ? "success.rule_updated" : "success.rule_created") },
    }));
}

export function startRuleEditorResize(event) {
    const handle = event.target.closest?.(".rule-editor-resize");
    if (!handle || window.innerWidth <= 700) return;
    event.preventDefault();
    const drawer = handle.closest(".side-drawer");
    this._ruleEditorResize = {
      startX: event.clientX,
      startWidth: drawer?.getBoundingClientRect?.().width ?? this._ruleEditorWidth,
    };
    handle.classList?.add("is-resizing");
    document.addEventListener("pointermove", this._ruleEditorResizeMove);
    document.addEventListener("pointerup", this._ruleEditorResizeEnd);
    document.addEventListener("pointercancel", this._ruleEditorResizeEnd);
    document.body?.style.setProperty("cursor", "ew-resize");
    document.body?.style.setProperty("user-select", "none");
}

export function resizeRuleEditor(event) {
    if (!this._ruleEditorResize) return;
    const delta = this._ruleEditorResize.startX - event.clientX;
    this._setRuleEditorWidth(this._ruleEditorResize.startWidth + delta);
}

export function setRuleEditorWidth(width) {
    const viewportWidth = Number(window.innerWidth) || 1400;
    const maximum = Math.max(360, Math.min(800, viewportWidth - 64));
    this._ruleEditorWidth = Math.round(Math.min(maximum, Math.max(360, width)));
    this.style?.setProperty("--side-drawer-width", `${this._ruleEditorWidth}px`);
}

export function stopRuleEditorResize() {
    document.removeEventListener("pointermove", this._ruleEditorResizeMove);
    document.removeEventListener("pointerup", this._ruleEditorResizeEnd);
    document.removeEventListener("pointercancel", this._ruleEditorResizeEnd);
    document.body?.style.removeProperty("cursor");
    document.body?.style.removeProperty("user-select");
    this.shadowRoot?.querySelector(".rule-editor-resize")?.classList.remove("is-resizing");
    this._ruleEditorResize = null;
}

export function resetRuleEditorWidth(event) {
    if (!event.target.closest?.(".rule-editor-resize")) return;
    event.preventDefault();
    this._setRuleEditorWidth(560);
}

export async function saveRule(form) {
    this._clearRuleEditorError();
    const draft = this._captureRuleDraft(form);
    if (!draft) return;
    const rule = serializeRuleDraft(draft);
    const id = String(this._editingRule?.id ?? "");
    const validation = validateRuleDraft(draft);
    if (!validation.valid) {
      this._ruleEditorError = this._t(validation.errorKey);
      this._refreshRuleEditor();
      return;
    }
    const message = id
      ? { type: "alert_manager/rules/update", rule_id: id, rule }
      : { type: "alert_manager/rules/create", rule };
    await persistRuleDraft(this, message);
}

export async function testRule(form) {
    this._clearRuleEditorError();
    const draft = this._captureRuleDraft(form);
    if (!draft) return;
    const rule = serializeRuleDraft(draft);
    const id = String(this._editingRule?.id ?? "");
    const validation = validateRuleDraft(draft);
    if (!validation.valid) {
      this._ruleTestResult = { request_error: this._t(validation.errorKey) };
      this._updateRuleTestDisplay({ scroll: true });
      return;
    }

    const sequence = ++this._ruleTestSequence;
    this._ruleTestResult = null;
    this._ruleTestLoading = true;
    this._updateRuleTestDisplay();
    try {
      const result = await this._api.testRule(rule, id);
      if (sequence !== this._ruleTestSequence) return;
      this._ruleTestResult = result;
    } catch (error) {
      if (sequence !== this._ruleTestSequence) return;
      this._ruleTestResult = { request_error: this._errorText(error) };
    } finally {
      if (sequence === this._ruleTestSequence) {
        this._ruleTestLoading = false;
        this._updateRuleTestDisplay({ scroll: true });
      }
    }
}

export function captureRuleDraft(
  form = this.shadowRoot.querySelector?.("#rule-form"),
) {
    if (!form || this._editingRule === null) return null;
    this._editingRule = captureRuleDraftFromForm(form, this._editingRule, {
      entityIds: this.shadowRoot.querySelector("#rule-entity-ids")?.value,
      conditionTemplate: this.shadowRoot.querySelector("#rule-condition-template")?.value,
      message: this.shadowRoot.querySelector("#rule-message-template")?.value,
    });
    return this._editingRule;
}

export function hydrateRuleEditor(root, context) {
  hydrateRuleEditorMenu(root, context.onMenuSelected);
  const closeButton = root?.querySelector?.("#rule-editor-close");
  if (closeButton) {
    closeButton.label = context.closeLabel;
    closeButton.path = MDI_CLOSE;
  }
  if (context.mode !== "visual") return;
  if (TRANSITION_RULE_SOURCES.has(context.draft.source) || context.draft.source === "value_sequence") {
    context.configureSelect(
      "rule-resolve-mode",
      context.resolveModeOptions,
      context.draft.resolve_mode ?? "duration",
      context.onResolveModeChanged,
    );
  }
  hydrateRuleSource(root, context);
  const enabled = root?.querySelector?.("#rule-enabled");
  if (enabled) enabled.onchange = context.onEnabledChanged;
  context.configureSelect(
    "rule-operator",
    context.operatorOptions,
    context.draft.operator ?? "equals",
    context.onOperatorChanged,
  );
  context.configureSelector(
    "rule-entity-ids",
    { entity: { multiple: true, exclude_entities: context.excludedEntityIds ?? CUSTOM_RULE_EXCLUDED_ENTITY_IDS } },
    context.draft.entity_ids ?? [],
    context.onEntitiesChanged,
  );
  context.configureSelector(
    "rule-label-ids",
    { label: { multiple: true } },
    context.draft.label_ids ?? [],
    context.onLabelsChanged,
  );
  context.configureSelector(
    "rule-attribute",
    { select: { options: context.attributeOptions, custom_value: true, mode: "dropdown" } },
    context.draft.attribute ?? "",
    context.onAttributeChanged,
  );
  context.configureSelector(
    "rule-condition-template",
    { template: {} },
    context.draft.condition_template ?? "",
    context.onConditionTemplateChanged,
  );
  context.configureSelector(
    "rule-message-template",
    { template: {} },
    context.draft.message ?? "",
    context.onMessageChanged,
  );
  const flappingToggle = root?.querySelector?.("#rule-flapping-enabled");
  if (flappingToggle) flappingToggle.onchange = context.onFlappingChanged;
}

export function hydrateRuleEditorMenu(root, onSelected) {
  const menu = root?.querySelector?.("[data-rule-editor-menu]");
  if (!menu?.addEventListener) return;
  menu._alertManagerOnSelected = onSelected;
  if (menu._alertManagerMenuConfigured) return;
  menu.addEventListener("wa-select", (event) => {
    event.stopPropagation();
    void menu._alertManagerOnSelected?.(event);
  });
  menu._alertManagerMenuConfigured = true;
}

export function hydrateRuleEditorControls() {
  if (this._ruleEditorMode === "visual" && isAnalysisSource(this._editingRule.source)) hydrateAnalysis(this, () => updateRulePreview(this));
  hydrateSequenceEditor.call(this);
  hydrateResolutionEditor.call(this);
  const variation = VARIATION_RULE_SOURCES.has(this._editingRule.source);
  if (this._ruleEditorMode === "visual" && ruleConditionType(this._editingRule) === "unchanged") {
    this._configureSelect("rule-inactivity", [
      { value: "value", label: this._t("rules.inactivity_value") },
      { value: "entity", label: this._t("rules.inactivity_entity") },
      { value: "attribute", label: this._t("rules.inactivity_attribute") },
    ], inactivityScope(this._editingRule), (scope) => {
      if (scope === inactivityScope(this._editingRule)) return;
      const whole = scope === "entity";
      this._captureRuleDraft();
      Object.assign(this._editingRule, {
        source: whole ? "unchanged" : "value",
        operator: whole ? "equals" : "unchanged",
        value: "", attribute: "", _inactivityAttribute: scope === "attribute",
      });
      this._ruleDirty = true;
      this._refreshRuleConditionSection();
    });
  }
  hydrateRuleEditor(this.shadowRoot, {
    excludedEntityIds: CUSTOM_RULE_EXCLUDED_ENTITY_IDS.map((id) => integrationEntityId(this._alerts, id)),
    mode: this._ruleEditorMode,
    draft: this._editingRule,
    closeLabel: this._t("rules.aria_close"),
    sourceOptions: ruleSourceOptions((key) => this._t(key)),
    operatorOptions: [
      ...(variation || isAnalysisSource(this._editingRule.source) ? [] : TEXT_RULE_OPERATORS),
      ...VARIATION_RULE_OPERATORS,
    ].map((value) => {
      const delta = deltaDirection(this._editingRule, value);
      return { value, label: this._t(delta ? `rules.analysis.${delta}` : `operators.${value}`) };
    }),
    attributeOptions: this._ruleAttributeOptions(),
    resolveModeOptions: [
      { value: "duration", label: this._t("rules.resolve_mode_duration") },
      { value: "state", label: this._t(this._editingRule.source === "value_sequence" ? "rules.resolve_mode_last_step" : "rules.resolve_mode_state") },
      { value: "condition", label: this._t("rules.resolve_mode_condition") },
    ],
    onResolveModeChanged: (value) => {
      this._captureRuleDraft();
      this._editingRule.resolve_mode = value;
      this._ruleDirty = true;
      this._refreshRuleConditionSection();
    },
    configureSelect: (...args) => this._configureSelect(...args),
    configureSelector: (id, ...args) => {
      const field = this.shadowRoot?.querySelector?.(`#${id}`);
      // HA selectors default to required, including optional templates and attributes.
      if (field) field.required = id === "rule-entity-ids"
        || (id === "rule-attribute" && ruleConditionType(this._editingRule) === "unchanged")
        || (id === "rule-condition-template" && (variation || this._editingRule.source === "jinja"));
      this._configureSelector(id, ...args);
    },
    onMenuSelected: (event) => this._handleSelected(event),
    onSourcePicked: () => {
      this._clearRuleEditorError();
      this._clearRuleTestResult();
    },
    onEnabledChanged: (event) => {
      this._editingRule.enabled = event.target.checked;
      this._ruleDirty = true;
      this._clearRuleTestResult();
    },
    onSourceChanged: (value) => {
      const previousSource = ruleConditionType(this._editingRule);
      if (previousSource === value) return;
      this._captureRuleDraft();
      this._editingRule.source = value;
      if (previousSource === "unchanged") {
        delete this._editingRule._inactivityAttribute;
        this._editingRule.operator = "equals";
        this._editingRule.value = "";
      }
      const wasHistorical = isAnalysisSource(previousSource);
      const historical = isAnalysisSource(value);
      if (wasHistorical && !historical) this._editingRule.evaluation_interval = 0;
      if (historical) {
        const rule = this._editingRule;
        if (!wasHistorical) {
          const ids = rule.entity_ids;
          const measurements = ids?.length && ids.every((id) =>
            this._hass?.states?.[id]?.attributes?.state_class === "measurement");
          rule.analysis = { metric: measurements ? "mean" : "change", confirmations: 1 };
        } else if (value === "period" && !periodMetrics.includes(rule.analysis.metric)) {
          rule.analysis.metric = "mean";
        } else if (value === "anomaly" && rule.analysis.window === 1200) {
          rule.analysis.window = 900;
        }
        delete rule._timingReset;
        delete rule._thresholdReset;
        rule.evaluation_interval = 0;
        const hasThreshold = wasHistorical && VARIATION_RULE_OPERATORS.has(rule.operator)
          && [rule.value].flat().some((item) => String(item ?? "").trim());
        if (!hasThreshold) {
          rule.operator = value === "period" ? "above" : "equals";
          rule.value = "";
        }
        // Infer the anomaly direction before dropping the period threshold.
        rule.analysis = historySettings(rule);
        if (value === "anomaly" && hasThreshold) {
          rule.operator = "equals";
          rule.value = "";
        }
        rule.duration = 0;
        rule.condition_template = "";
      }
      if (value === "value_sequence" && (this._editingRule.steps?.length ?? 0) < 2) {
        this._editingRule.steps = [newSequenceStep(), newSequenceStep()];
      }
      if (TRANSITION_RULE_SOURCES.has(value) && !TRANSITION_RULE_SOURCES.has(previousSource)) {
        this._editingRule.duration = 0;
        this._editingRule.operator = "equals";
      }
      if (!ATTRIBUTE_RULE_SOURCES.has(value)) this._editingRule.attribute = "";
      if (VARIATION_RULE_SOURCES.has(value) && !VARIATION_RULE_OPERATORS.has(this._editingRule.operator)) {
        this._editingRule.operator = "above";
        this._editingRule.value = this._ruleValueList(this._editingRule.value)[0] ?? "";
      }
      this._ruleDirty = true;
      // Only entering or leaving history changes the tester outside this section.
      if (historical !== wasHistorical) this._refreshRuleEditor();
      else this._refreshRuleConditionSection();
    },
    onOperatorChanged: (value) => {
      const previous = this._editingRule.operator;
      this._captureRuleDraft();
      this._editingRule.operator = value;
      this._ruleDirty = true;
      if (TEXT_RULE_OPERATORS.has(value)) {
        this._editingRule.value = this._ruleValueList(this._editingRule.value);
      } else if (RANGE_RULE_OPERATORS.has(value)) {
        const bounds = this._ruleValueList(this._editingRule.value);
        this._editingRule.value = [bounds[0] ?? "", bounds[1] ?? ""];
      } else {
        this._editingRule.value = this._ruleValueList(this._editingRule.value)[0] ?? "";
        if (value !== previous) alignDeltaThreshold(this._editingRule);
      }
      this._refreshRuleConditionSection();
    },
    onEntitiesChanged: (value) => {
      this._captureRuleDraft();
      this._editingRule.entity_ids = this._multipleSelectorValue(
        value,
        this._editingRule.entity_ids,
      );
      this._ruleDirty = true;
      updateRuleIdentity(this);
      if (this._editingRule.source === "value_sequence" || isAnalysisSource(this._editingRule.source)) this._refreshRuleConditionSection();
      else updateRulePreview(this);
    },
    onLabelsChanged: (value) => {
      this._editingRule.label_ids = this._multipleSelectorValue(value, this._editingRule.label_ids);
      this._ruleDirty = true;
    },
    onAttributeChanged: (value) => {
      this._captureRuleDraft();
      if (ruleConditionType(this._editingRule) === "unchanged") this._editingRule._inactivityAttribute = true;
      this._editingRule.attribute = String(value ?? "");
      this._ruleDirty = true;
      if (this._editingRule.source === "value_sequence") this._refreshRuleConditionSection();
      else updateRulePreview(this);
    },
    onConditionTemplateChanged: (value) => {
      this._editingRule.condition_template = String(value ?? "");
      updateRulePreview(this);
      this._ruleDirty = true;
    },
    onMessageChanged: (value) => {
      this._editingRule.message = String(value ?? "");
      this._ruleDirty = true;
    },
    onFlappingChanged: (event) => {
      this._captureRuleDraft();
      this._editingRule.flapping_enabled = Boolean(event.target.checked);
      this._ruleDirty = true;
      const settings = this.shadowRoot.querySelector(".rule-flapping-settings");
      if (settings) settings.hidden = !this._editingRule.flapping_enabled;
      updateRulePreview(this);
    },
  });
}

export function renderSequenceEditor({ rule, t, renderNumberField, unit = "" }) {
  const steps = rule.steps ?? [newSequenceStep(), newSequenceStep()];
  const duration = (index, key, label, value, minimum = 0) => renderNumberField(
    `sequence-${index}-${key}`, label, value, t("units.seconds"), minimum, MAX_DURATION_SECONDS, { nameMode: "name" },
  );
  return `<div class="sequence-editor full"><p class="sequence-help">${esc(t("rules.sequence_help"))}</p>
    <ha-sortable id="sequence-step-sortable" handle-selector=".sequence-step-reorder" draggable-selector=".sequence-step"><div class="sequence-step-list">${steps.map((step, index) => {
      const mode = step.duration_mode ?? "at_least";

      const title = t(index === 0 ? "rules.sequence_first" : "rules.sequence_then", { index: index + 1 });
      const summary = sequenceStepSummary(step, t, unit);
      return `<ha-expansion-panel left-chevron class="sequence-step${step.enabled === false ? " sequence-step-disabled" : ""}" data-sequence-step="${index}" header="${esc(title)}" secondary="${step._expanded ? "" : esc(summary)}" ${step._expanded ? "expanded" : ""}>
        <div slot="header" class="sequence-step-header"><ha-icon-button class="sequence-step-reorder" data-index="${index}" aria-label="${esc(t("rules.sequence_reorder", { index: index + 1 }))}" title="${esc(t("rules.sequence_reorder_help"))}"><ha-icon icon="mdi:reorder-horizontal"></ha-icon></ha-icon-button><div class="sequence-step-heading-text"><div>${esc(title)}</div><small class="sequence-step-summary" ${step._expanded ? "hidden" : ""}>${esc(summary)}</small></div></div>
        <div slot="icons" class="sequence-step-actions"><ha-switch data-sequence-enabled aria-label="${esc(t("rules.sequence_enabled", { index: index + 1 }))}" title="${esc(t("rules.sequence_enabled", { index: index + 1 }))}" ${step.enabled !== false ? "checked" : ""}></ha-switch>${steps.length > 2 ? renderConfigurationRemove(t("rules.sequence_remove", { index: index + 1 }), "remove-sequence-step", { "data-index": index }) : ""}</div><div class="sequence-step-content">
        <div class="sequence-comparison"><div class="field"><span class="field-label">${esc(t("rules.operator"))}</span><ha-select id="sequence-${index}-operator" data-field="operator"></ha-select></div><div class="fields sequence-values">${renderRuleValues({ rule: step, t })}</div></div>
        <div class="sequence-timing"><div class="field"><span class="field-label">${esc(t("rules.sequence_timing"))}</span><ha-select id="sequence-${index}-mode" data-field="sequence-${index}-mode"></ha-select></div>${mode === "between" ? "" : duration(index, "duration", t("rules.sequence_duration"), step.duration ?? 0, mode === "less_than" ? 1 : 0)}</div>
        ${mode === "between" ? `<div class="sequence-duration-bounds">${duration(index, "duration", t("rules.sequence_minimum"), step.duration ?? 0)}${duration(index, "duration_max", t("rules.sequence_maximum"), step.duration_max ?? 0, 1)}</div>` : ""}
        <small class="sequence-timing-help">${esc(t(mode === "at_least" ? "rules.sequence_hold_help" : "rules.sequence_exit_help"))}</small>
      </div></ha-expansion-panel>`;
    }).join("")}</div></ha-sortable>
    <ha-button appearance="plain" data-action="add-sequence-step" ${steps.length >= 20 ? "disabled" : ""}><ha-svg-icon slot="start" path="${MDI_PLUS}"></ha-svg-icon>${esc(t("rules.sequence_add"))}</ha-button>
    ${renderNumberField("sequence_timeout", t("rules.sequence_timeout"), rule.sequence_timeout ?? 0, t("units.seconds"), 0, MAX_DURATION_SECONDS, { nameMode: "name", help: t("rules.sequence_timeout_help") })}
  </div>`;
}

export function moveSequenceStep(panel, oldIndex, newIndex) {
  const steps = panel._editingRule?.steps;
  if (panel._busy || !steps || !Number.isInteger(oldIndex) || !Number.isInteger(newIndex)
    || oldIndex < 0 || newIndex < 0 || oldIndex >= steps.length || newIndex >= steps.length
    || oldIndex === newIndex) return;
  panel._captureRuleDraft();
  const captured = panel._editingRule.steps;
  captured.splice(newIndex, 0, captured.splice(oldIndex, 1)[0]);
  panel._clearRuleTestResult();
  panel._ruleDirty = true;
  panel._refreshRuleConditionSection();
  panel.shadowRoot.querySelector(`.sequence-step-reorder[data-index="${newIndex}"]`)?.focus?.();
}

function hydrateSequenceEditor() {
  if (this._ruleEditorMode !== "visual" || this._editingRule?.source !== "value_sequence") return;
  const steps = this._editingRule.steps ?? [newSequenceStep(), newSequenceStep()];
  hydrateConfigurationSorting(this, {
    selector: "#sequence-step-sortable",
    handleSelector: ".sequence-step-reorder",
    count: steps.length,
    move: (oldIndex, newIndex) => moveSequenceStep(this, oldIndex, newIndex),
  });
  steps.forEach((step, index) => {
    const expansion = this.shadowRoot.querySelector(`[data-sequence-step="${index}"]`);
    if (expansion?.addEventListener) {
      for (const action of expansion.querySelectorAll(".sequence-step-actions [data-action]")) {
        action.onclick = (event) => event.preventDefault();
        action.onkeydown = (event) => event.stopPropagation();
      }
      if (expansion._sequenceExpansionHandler) expansion.removeEventListener("expanded-changed", expansion._sequenceExpansionHandler);
      expansion._sequenceExpansionHandler = (event) => {
        if (event.target !== expansion) return;
        this._captureRuleDraft();
        const current = this._editingRule.steps[index];
        current._expanded = event.detail.expanded;
        const text = sequenceStepSummary(current, (key, values) => this._t(key, values), sequenceRuleUnit(this._editingRule, this._hass?.states));
        expansion.secondary = current._expanded ? "" : text;
        const summary = expansion.querySelector(".sequence-step-summary");
        if (summary) {
          summary.textContent = text;
          summary.hidden = current._expanded;
        }
      };
      expansion.addEventListener("expanded-changed", expansion._sequenceExpansionHandler);
    }
    const change = (key, value) => {
      this._captureRuleDraft();
      const target = this._editingRule.steps[index];
      target[key] = value;
      if (key === "operator") {
        const values = ruleValueList(target.value);
        target.value = RANGE_RULE_OPERATORS.has(value) ? [values[0] ?? "", values[1] ?? ""]
          : TEXT_RULE_OPERATORS.has(value) ? values : values[0] ?? "";
      }
      if (key === "duration_mode" && value !== "between") delete target.duration_max;
      this._clearRuleTestResult();
      this._ruleDirty = true;
      this._refreshRuleConditionSection();
    };
    const toggle = expansion?.querySelector?.("[data-sequence-enabled]");
    if (toggle) {
      toggle.checked = step.enabled !== false;
      toggle.onclick = (event) => event.stopPropagation();
      toggle.onkeydown = (event) => event.stopPropagation();
      toggle.onchange = (event) => {
        event.stopPropagation();
        change("enabled", toggle.checked);
      };
    }
    const handle = expansion?.querySelector?.(".sequence-step-reorder");
    if (handle) handle.onclick = (event) => event.stopPropagation();
    this._configureSelect(`sequence-${index}-operator`, ruleComparisonOptions((key) => this._t(key)), step.operator, (value) => change("operator", value));
    this._configureSelect(`sequence-${index}-mode`, ["at_least", "less_than", "between"].map((value) => ({ value, label: this._t(`rules.sequence_${value}`) })), step.duration_mode ?? "at_least", (value) => change("duration_mode", value));
  });
}

function renderSequenceDiagnostics(progress, t, formatDuration) {
  return ruleTestDetail(t("rules.sequence_progress"), t("rules.sequence_position", { step: progress.step, total: progress.total }))
    + ruleTestDetail(t("rules.sequence_status"), t(`rules.sequence_status_${progress.reason}`))
    + ruleTestDetail(t("rules.test.comparison_result"), ruleTestBoolean(progress.matching, t))
    + ruleTestDetail(t("rules.sequence_elapsed"), formatDuration(progress.elapsed))
    + ruleTestDetail(t("rules.sequence_remaining"), progress.remaining === null ? null : formatDuration(progress.remaining))
    + (progress.completed ?? []).map((step) => ruleTestDetail(t("rules.sequence_completed", { step: step.step }), formatDuration(step.seconds))).join("");
}

function ruleComparisonOptions(t) {
  return ["above", "below", "equals", "not_equals", "contains", "not_contains", "between", "outside"].map((value) => ({ value, label: t(`operators.${value}`) }));
}

export function sequenceRuleUnit(rule, states = {}) {
  if (rule?.attribute || !rule?.entity_ids?.length) return "";
  const units = rule.entity_ids.map((id) => states[id]?.attributes?.unit_of_measurement ?? "");
  return units.every((unit) => unit === units[0]) ? units[0] : "";
}

export function sequenceStepSummary(step, t, unit = "") {
  const comparison = `${t(`operators.${step.operator}`)} ${ruleValueList(step.value).map((value) => unit ? `${value} ${unit}` : value).join(" / ")}`;
  const duration = (seconds) => durationText.call({ _t: t }, seconds ?? 0);
  const timing = `${t(`rules.sequence_${step.duration_mode ?? "at_least"}`)} ${duration(step.duration)}${step.duration_mode === "between" ? ` – ${duration(step.duration_max)}` : ""}`;
  return `${step.enabled === false ? `${t("rules.sequence_disabled")} · ` : ""}${comparison} · ${timing}`;
}

export function renderResolutionEditor({ rule, t, renderNumberField }) {
  const mode = rule.resolve_mode ?? "duration";
  const condition = rule.resolve_condition ?? { operator: "below", value: "" };
  return `<div class="field full"><span class="field-label">${esc(t("rules.resolve_mode"))}</span><ha-select id="rule-resolve-mode" data-field="resolve_mode"></ha-select></div>
    ${mode === "duration" ? renderNumberField("auto_resolve", t("rules.auto_resolve"), rule.auto_resolve ?? 1, t("units.seconds"), 1, MAX_DURATION_SECONDS, { nameMode: "name" }) : ""}
    ${mode === "condition" ? `<div class="sequence-comparison full" data-resolution-condition><div class="field"><span class="field-label">${esc(t("rules.operator"))}</span><ha-select id="rule-resolution-operator" data-field="operator"></ha-select></div><div class="fields sequence-values">${renderRuleValues({ rule: condition, t })}</div></div><small class="full">${esc(t("rules.resolve_condition_help"))}</small>` : ""}
    ${mode === "state" && rule.source === "value_sequence" ? `<small class="full">${esc(t("rules.resolve_last_step_help"))}</small>` : ""}`;
}

function hydrateResolutionEditor() {
  if (this._ruleEditorMode !== "visual" || this._editingRule.resolve_mode !== "condition") return;
  const condition = this._editingRule.resolve_condition ?? { operator: "below", value: "" };
  this._configureSelect("rule-resolution-operator", ruleComparisonOptions((key) => this._t(key)), condition.operator, (value) => {
    this._captureRuleDraft();
    const target = this._editingRule.resolve_condition;
    const values = ruleValueList(target.value);
    target.operator = value;
    target.value = RANGE_RULE_OPERATORS.has(value) ? [values[0] ?? "", values[1] ?? ""] : TEXT_RULE_OPERATORS.has(value) ? values : values[0] ?? "";
    this._clearRuleTestResult();
    this._ruleDirty = true;
    this._refreshRuleConditionSection();
  });
}
