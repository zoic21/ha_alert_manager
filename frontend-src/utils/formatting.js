import { TRANSITION_RULE_SOURCES, ATTRIBUTE_RULE_SOURCES, VARIATION_RULE_OPERATORS } from "./constants.js";

export function entityDisplayName(hass, entityId, fallback = "") {
  const state = hass?.states?.[entityId];
  const entry = hass?.entities?.[entityId];
  return (state && hass?.formatEntityName?.(state))
    || state?.attributes?.friendly_name || fallback
    || entry?.name || entry?.original_name || entityId;
}

export function displayValue(value, unit, entityId) {
    if (value === undefined || value === null || value === "") return "—";
    const state = this._hass?.states?.[entityId];
    const numeric = (typeof value === "number" || typeof value === "string")
      && String(value).trim() !== "" && Number.isFinite(Number(value));
    // Use HA's registry precision and locale without relabelling historical units.
    if (numeric && state && typeof this._hass.formatEntityState === "function"
      && (unit ?? "") === (state.attributes?.unit_of_measurement ?? "")) {
      return this._hass.formatEntityState(state, String(value));
    }
    const rendered = typeof value === "object" ? JSON.stringify(value) : String(value);
    return unit ? `${rendered} ${unit}` : rendered;
}

export function entityDisplayIcon(hass, id) {
  const state = hass?.states?.[id];
  return state?.attributes?.icon || hass?.entities?.[id]?.icon
    || (state?.attributes?.device_class === "temperature" ? "mdi:thermometer"
      : state?.attributes?.device_class === "power" ? "mdi:flash-outline"
        : ({ light: "mdi:lightbulb-outline", script: "mdi:script-text-outline", automation: "mdi:robot-outline" })[String(id).split(".")[0]]);
}

const lines = (value) =>
  String(value ?? "")
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean);

const newRuleDefaults = () => ({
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
  evaluation_interval: 0,
  auto_resolve: 1,
  message: "",
  update_message_when_active: false,
  condition_template: "",
  flapping_enabled: false,
  flapping_occurrences: null,
  flapping_window: null,
  flapping_recovery: null,
});

const yamlValue = (value) => {
  if (value === null || value === undefined || value === "") return "null";
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  return JSON.stringify(String(value));
};

export function normalizeRuleTarget(rule) {
  const source = rule.source ?? "state";
  const legacy = {
    state: "value", attribute: "value",
    variation: "value_variation", state_variation: "value_variation",
    attribute_variation: "value_variation", transition: "value_transition",
    attribute_transition: "value_transition", none: "jinja",
  };
  // Invalid legacy attribute rules must still reach backend validation as legacy.
  if (source.startsWith("attribute") && (typeof rule.attribute !== "string" || !rule.attribute.trim())) {
    return { ...rule };
  }
  const attribute = Object.hasOwn(legacy, source) && !source.startsWith("attribute")
    ? null : rule.attribute;
  return { ...rule, source: legacy[source] ?? source, attribute };
}

export function isAnalysisSource(source) {
  return source === "period" || source === "anomaly";
}

export function comparisonFreeRule(source, operator) {
  return source === "jinja" || source === "unchanged"
    || (source === "anomaly" && !VARIATION_RULE_OPERATORS.has(operator));
}

export function supportsEvaluationInterval(source) {
  return !isAnalysisSource(source) && !TRANSITION_RULE_SOURCES.has(source) && source !== "value_sequence";
}

const ruleToYaml = (rule) => {
  rule = normalizeRuleTarget(rule);
  const source = rule.source;
  const lines = [
    `name: ${yamlValue(rule.name)}`,
    ...(rule.family?.trim() ? [`family: ${yamlValue(rule.family.trim())}`] : []),
    `enabled: ${yamlValue(rule.enabled ?? true)}`,
    "entity_ids:",
    ...(rule.entity_ids ?? []).map((entityId) => `  - ${yamlValue(entityId)}`),
    `label_ids: ${JSON.stringify(rule.label_ids ?? [])}`,
    `source: ${yamlValue(source)}`,
  ];
  if (ATTRIBUTE_RULE_SOURCES.has(source)) {
    lines.push(`attribute: ${yamlValue(rule.attribute)}`);
  }
  if (!comparisonFreeRule(source, rule.operator) && !TRANSITION_RULE_SOURCES.has(source) && source !== "value_sequence") {
    lines.push(`operator: ${yamlValue(rule.operator)}`);
    if (rule.operator !== "unchanged") {
      lines.push(Array.isArray(rule.value)
        ? "value:\n" + rule.value.map((value) => `  - ${yamlValue(value)}`).join("\n")
        : `value: ${yamlValue(rule.value)}`);
    }
  }
  if (isAnalysisSource(source)) {
    lines.push("analysis:");
    for (const [key, value] of Object.entries(rule.analysis ?? {})) {
      lines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
    }
  }
  if (source === "value_sequence") {
    lines.push("steps:");
    for (const step of rule.steps ?? []) {
      lines.push(`  - operator: ${yamlValue(step.operator)}`);
      lines.push(`    value: ${JSON.stringify(step.value)}`);
      if (step.enabled === false) lines.push("    enabled: false");
      lines.push(`    duration_mode: ${yamlValue(step.duration_mode ?? "at_least")}`);
      lines.push(`    duration: ${yamlValue(step.duration ?? 0)}`);
      if (step.duration_mode === "between") lines.push(`    duration_max: ${yamlValue(step.duration_max)}`);
    }
    lines.push(`sequence_timeout: ${yamlValue(rule.sequence_timeout ?? 0)}`);
    lines.push(`auto_resolve: ${yamlValue(rule.auto_resolve ?? 600)}`);
    lines.push(`resolve_mode: ${yamlValue(rule.resolve_mode ?? "duration")}`);
  }
  if (TRANSITION_RULE_SOURCES.has(source)) {
    for (const key of ["from_value", "to_value", "auto_resolve"]) lines.push(`${key}: ${yamlValue(rule[key] ?? (key === "auto_resolve" ? 600 : ""))}`);
    lines.push(`resolve_mode: ${yamlValue(rule.resolve_mode ?? "duration")}`);
  }
  if ((TRANSITION_RULE_SOURCES.has(source) || source === "value_sequence") && rule.resolve_mode === "condition") {
    lines.push(`resolve_condition: ${JSON.stringify(rule.resolve_condition)}`);
  }
  lines.push(
    `duration: ${yamlValue(source === "value_sequence" || isAnalysisSource(source) ? 0 : rule.duration)}`,
    ...(supportsEvaluationInterval(source) ? [`evaluation_interval: ${yamlValue(rule.evaluation_interval ?? 0)}`] : []),
    `message: ${yamlValue(rule.message)}`,
    `update_message_when_active: ${yamlValue(rule.update_message_when_active ?? false)}`,
    `condition_template: ${yamlValue(source === "value_sequence" || isAnalysisSource(source) ? null : rule.condition_template)}`,
    `flapping_enabled: ${yamlValue(rule.flapping_enabled ?? false)}`,
    `flapping_occurrences: ${yamlValue(rule.flapping_occurrences)}`,
    `flapping_window: ${yamlValue(rule.flapping_window)}`,
    `flapping_recovery: ${yamlValue(rule.flapping_recovery)}`,
  );
  return `${lines.join("\n")}\n`;
};

export function date(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat(this._language, {
      ...(date.toDateString() === new Date().toDateString() ? {} : { dateStyle: "short" }),
      timeStyle: "medium",
    }).format(date);
}

export function remaining(value) {
    const due = new Date(value).getTime();
    if (!Number.isFinite(due)) return "—";
    const seconds = Math.max(0, Math.ceil((due - Date.now()) / 1000));
    return seconds === 0 ? this._t("duration.activation") : this._durationText(seconds);
}

export function durationText(seconds, maxParts = Infinity) {
    const value = Math.max(0, Math.round(Number(seconds) || 0));
    const parts = [
      [86400, "days"],
      [3600, "hours"],
      [60, "minutes"],
      [1, "seconds"],
    ];
    let rest = value;
    const result = [];
    for (const [unit, key] of parts) {
      const count = unit === 1 ? rest : Math.floor(rest / unit);
      if (count) result.push(this._t(`duration.${key}`, { count }));
      rest %= unit;
      if (result.length >= maxParts) break;
    }
    return result.join(" ") || this._t("duration.seconds", { count: 0 });
}

export function compactDurationText(seconds) {
    return durationText.call(this, Math.max(0, Math.round(Number(seconds) || 0)), 2);
}

export function historyDurationText(seconds) {
    return this._durationText(Math.max(0, Math.round(Number(seconds) || 0)));
}

export function conditionText(alert) {
    if (!alert?.condition_key) return alert?.condition ?? "";
    const params = { ...(alert.condition_params ?? {}) };
    if (alert.condition_key === "rule.generated") {
      const sourceKey = (params.source === "attribute" || (params.source === "value" && params.attribute))
        ? "conditions.sources.attribute"
        : (params.source === "attribute_variation" || (params.source === "value_variation" && params.attribute))
        ? "conditions.sources.attribute_variation"
        : ["value_variation", "state_variation", "variation"].includes(params.source)
        ? "conditions.sources.state_variation"
        : "conditions.sources.state";
      params.source = this._t(sourceKey, { attribute: params.attribute ?? "" });
      params.operator = this._t(`operators.${params.operator}`);
      params.unit = params.unit ? ` ${params.unit}` : "";
      params.duration = Number(params.duration)
        ? ` ${this._t("conditions.fragments.duration", {
          duration: this._durationText(params.duration),
        })}`
        : "";
    } else if (alert.condition_key === "automatic.flapping") {
      params.duration = this._durationText(params.duration_seconds ?? params.duration);
      params.last_occurrence = this._date(params.last_occurrence);
    } else if (alert.condition_key === "rule.selected_unchanged") {
      const sourceKey = (params.source === "attribute" || (params.source === "value" && params.attribute))
        ? "conditions.sources.attribute"
        : "conditions.sources.state";
      params.source = this._t(sourceKey, { attribute: params.attribute ?? "" });
      params.duration = Number(params.duration)
        ? ` ${this._t("conditions.fragments.duration", {
          duration: this._durationText(params.duration),
        })}`
        : "";
    } else if (["rule.jinja", "rule.unchanged"].includes(alert.condition_key)) {
      params.duration = Number(params.duration)
        ? ` ${this._t("conditions.fragments.duration", {
          duration: this._durationText(params.duration),
        })}`
        : "";
    }
    return this._t(`conditions.${alert.condition_key}`, params);
}

export function sequenceCountdown(startedAt, mode, minimum, maximum) {
    const elapsed = (Date.now() - Date.parse(startedAt)) / 1000;
    if (!Number.isFinite(elapsed)) return "";
    const limit = mode === "less_than" ? minimum : maximum;
    let key = "sequence_hold_remaining";
    let remaining = minimum - elapsed;
    if (mode !== "at_least") {
      if (elapsed > limit || (mode === "less_than" && elapsed >= limit)) {
        return this._t("alert_details.sequence_limit_exceeded");
      }
      if (mode === "between" && elapsed < minimum) key = "sequence_minimum_remaining";
      else {
        key = "sequence_limit_remaining";
        remaining = limit - elapsed;
      }
    }
    return this._t(`alert_details.${key}`, { duration: this._durationText(Math.max(0, Math.ceil(remaining))) });
}

export function updateCountdowns() {
    this._refreshStartupBanner();
    if (!this._monitoringEnabled) return;
    // Cards and the open drawer share the panel's light DOM inside its shadow root.
    this.shadowRoot?.querySelectorAll("[data-sequence-countdown]").forEach((node) => {
      node.textContent = sequenceCountdown.call(this, node.dataset.startedAt, node.dataset.mode,
        Number(node.dataset.minimum), Number(node.dataset.maximum));
    });
    this.shadowRoot?.querySelectorAll("[data-due]").forEach((node) => {
      node.textContent = this._remaining(node.dataset.due);
      if (node.dataset.start) {
        const start = Number(node.dataset.start);
        const elapsed = (Date.now() - start) / (Date.parse(node.dataset.due) - start);
        node.closest(".am-card, .alert-details-summary")?.querySelector(".am-delay")?.style.setProperty("--filled", `${100 * Math.max(0, Math.min(1, elapsed))}%`);
      }
    });
}

export function syncRuntimeMetadata(states) {
    const runtime = states["sensor.alert_manager_main_active"]?.attributes?.runtime;
    if (!runtime || typeof runtime !== "object") return;
    if (runtime.startup && typeof runtime.startup === "object") {
      this._alerts.startup = runtime.startup;
    }
    if (Number.isFinite(Number(runtime.tracked_count))) {
      this._alerts.tracked_count = Number(runtime.tracked_count);
    }
}

export { lines, newRuleDefaults, ruleToYaml };
