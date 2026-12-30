import { RANGE_RULE_OPERATORS, TEXT_RULE_OPERATORS, TRANSITION_RULE_SOURCES, VARIATION_RULE_SOURCES } from "../utils/constants.js";
import { comparisonFreeRule, durationText, isAnalysisSource } from "../utils/formatting.js";
import { esc } from "../utils/escaping.js";
import { historySettings, anomalyInterval, analysisUnit, deltaDirection, periodInLitres, referenceLimits, scaleVolume } from "./history-rule.js";

// Describe the draft only. The rule tester remains the sole source of evaluation results.
function previewComparison(rule, subject, unit, tr, format) {
  const values = [rule.value].flat().map((item) => String(item ?? "").trim());
  const range = RANGE_RULE_OPERATORS.has(rule.operator);
  if (!values.length || values.some((v) => !v) || (range && values.length !== 2)) return "";
  const delta = deltaDirection(rule);
  if (delta) return tr(delta, { value: [format(Math.abs(Number(values[0]))), unit].filter(Boolean).join(" ") });
  const text = TEXT_RULE_OPERATORS.has(rule.operator);
  // Keep both bounds of a range in the same unit.
  const litres = periodInLitres(rule, unit) || (rule.source === "anomaly" && rule.analysis?.metric === "change"
    && unit === "m³" && values.every((value) => Math.abs(Number(value)) < 1));
  const items = values.map((value) => {
    if (text) return tr("quoted", { value });
    if (litres) return `${format(scaleVolume(value, 1000))} L`;
    return [format(value), unit].filter(Boolean).join(" ");
  });
  const negative = items.length > 1 && ["not_equals", "not_contains"].includes(rule.operator);
  const value = items.join(` ${tr(negative ? "nor" : "or")} `);
  const key = negative ? (rule.operator === "not_equals" ? "neither" : "contains_none") : rule.operator;
  return tr(key, {
    subject, value, low: items[0], high: items[1],
  });
}

function historyPreview(rule, unit, tr, duration, format, stateLabel) {
  const config = historySettings(rule);
  const state = String(config.target_state ?? "").trim();
  if (config.target_state !== undefined && !state) return [];
  const count = config.confirmations;
  if (!Number.isInteger(count) || count < 1 || count > 12) return [];
  const metric = tr(config.metric, { state: stateLabel || state });
  if (rule.source === "period") {
    const condition = config.metric === "duration"
      ? previewComparison(rule, metric, "", tr, duration)
      : previewComparison(rule, metric, analysisUnit(config, unit), tr, format);
    if (!condition) return [];
    const interval = config.window === 86400 ? tr("interval_24h") : duration(config.window);
    const summary = tr(count === 1 ? "one_interval" : "intervals", { condition, duration: interval, count });
    return [summary, "", count === 1 ? [] : [tr("observed_duration", { duration: duration(config.window * count) })]];
  }
  const step = anomalyInterval(config.window);
  const mode = config.reference_mode;
  const limits = referenceLimits(mode, config.window);
  const subject = tr(config.window === 86400 ? "hours_24" : "window", {
    subject: metric, duration: duration(config.window),
  });
  const hasThreshold = !comparisonFreeRule(rule.source, rule.operator);
  const condition = !hasThreshold
    ? tr(config.direction, { subject })
    : previewComparison(rule, config.direction ? tr(`also_${config.direction}`, { subject }) : subject,
      analysisUnit(config, unit), tr, format);
  const lookback = config.reference_periods;
  if (!condition || !Number.isInteger(lookback) || lookback < limits.min || lookback > limits.max) return [];
  const details = [];
  if (config.parts > 1) {
    details.push(tr("parts", { duration: duration(config.window / config.parts) }));
  }
  if (count === 1) {
    details.push(tr("first_detection"));
  } else {
    const key = config.direction === "both" ? "confirmation_same_side" : "confirmation_delay";
    details.push({ emphasis: tr(key, { count, delay: duration((count - 1) * step) }) });
  }
  const schedule = [];
  if (lookback) schedule.push(tr(mode || "periods", { count: lookback }));
  schedule.push(tr(step === 3600 ? "hourly" : "rolling", { duration: duration(step) }));
  details.push(schedule.join(" "));
  if (hasThreshold || config.parts > 1) details.push(tr("yaml_condition"));
  return [condition, "", details];
}

export function missingRequiredAttribute(rule) {
  return (rule?._inactivityAttribute || rule?._customAttribute) && !rule.attribute?.trim();
}

function standardPreview(rule, unit, tr, duration, format) {
  if (missingRequiredAttribute(rule)) return [];
  const { source, attribute, operator } = rule;
  const hasTemplate = Boolean(String(rule.condition_template ?? "").trim());
  const variation = VARIATION_RULE_SOURCES.has(source);
  const subject = attribute ? tr("attribute", { attribute }) : tr("state");
  const details = [];
  let condition;
  if (source === "value_sequence") {
    const count = rule.steps?.filter((step) => step.enabled !== false).length ?? 0;
    if (!count) return [tr("disabled_sequence"), "", []];
    if (rule.sequence_timeout) details.push(tr("timeout", { duration: duration(rule.sequence_timeout) }));
    return [tr(count === 1 ? "one_step" : "sequence", { count, subject }), "", details];
  }
  if (source === "jinja") {
    condition = hasTemplate ? tr("jinja") : "";
  } else if (source === "unchanged") {
    condition = tr("unchanged");
  } else if (TRANSITION_RULE_SOURCES.has(source)) {
    if (!String(rule.from_value ?? "").trim() || !String(rule.to_value ?? "").trim()) return [];
    condition = tr("transition", { subject, from: rule.from_value, to: rule.to_value });
  } else if (operator === "unchanged") {
    condition = tr("stable", { subject });
  } else {
    const target = variation ? tr(attribute ? "attribute_change" : "state_change", { attribute }) : subject;
    condition = previewComparison(rule, target, unit, tr, format);
  }
  if (variation) details.push(tr(hasTemplate ? "baseline" : "needs_template"));
  else if (hasTemplate && source !== "jinja") details.push(tr("filtered"));
  if (rule.evaluation_interval && !TRANSITION_RULE_SOURCES.has(source)) {
    details.push(tr("interval", { duration: duration(rule.evaluation_interval) }));
  }
  const hold = rule.duration > 0
    ? tr(TRANSITION_RULE_SOURCES.has(source) ? "maintained" : "hold", { duration: duration(rule.duration) }) : "";
  return [condition, hold, details.length ? [details.join(" · ")] : []];
}

export function renderRulePreview(rule, t, unit = "", language, stateLabel, { compact = false } = {}) {
  const format = (value) => Number.isFinite(Number(value))
    ? Number(value).toLocaleString(language || undefined, { maximumSignificantDigits: 16 }) : value;
  const tr = (key, vars) => t(`rules.preview.${key}`, vars);
  const duration = (value) => durationText.call({ _t: t }, value);
  const [condition, timing, details] = isAnalysisSource(rule.source)
    ? historyPreview(rule, unit, tr, duration, format, stateLabel) : standardPreview(rule, unit, tr, duration, format);
  if (!condition) return esc(tr("incomplete"));
  const lines = compact ? "" : details.map((detail) => {
    const content = typeof detail === "string" ? esc(detail) : `<strong>${esc(detail.emphasis)}</strong>`;
    return `<small>${content}</small>`;
  }).join("");
  return `<div>${esc(condition)}${timing ? ` <strong>${esc(timing)}</strong>` : ""}.</div>${lines}`;
}
