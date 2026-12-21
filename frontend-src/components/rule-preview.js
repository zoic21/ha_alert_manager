import { RANGE_RULE_OPERATORS, TEXT_RULE_OPERATORS, TRANSITION_RULE_SOURCES, VARIATION_RULE_SOURCES } from "../utils/constants.js";
import { comparisonFreeRule, durationText, isAnalysisSource } from "../utils/formatting.js";
import { esc } from "../utils/escaping.js";
import { historySettings, analysisUnit, isDailyAnalysis, referenceLimits } from "./history-rule.js";

// Describe the draft only. The rule tester remains the sole source of evaluation results.
function previewComparison(rule, subject, unit, tr, format) {
  const values = [rule.value].flat().map((item) => String(item ?? "").trim());
  const range = RANGE_RULE_OPERATORS.has(rule.operator);
  if (!values.length || values.some((v) => !v) || (range && values.length !== 2)) return "";
  const text = TEXT_RULE_OPERATORS.has(rule.operator);
  // Only the summary changes units. Keep both bounds of a range in the same unit.
  const litres = isAnalysisSource(rule.source) && rule.analysis?.metric === "change"
    && unit === "m³" && values.every((value) => Math.abs(Number(value)) < 1);
  const items = values.map((value) => {
    if (text) return tr("quoted", { value });
    if (litres) return `${format((Number(value) * 1000).toPrecision(15))} L`;
    return [format(value), unit].filter(Boolean).join(" ");
  });
  const negative = items.length > 1 && ["not_equals", "not_contains"].includes(rule.operator);
  const value = items.join(` ${tr(negative ? "nor" : "or")} `);
  const key = negative ? (rule.operator === "not_equals" ? "neither" : "contains_none") : rule.operator;
  return tr(key, {
    subject, value, low: items[0], high: items[1],
  });
}

function historyPreview(rule, unit, tr, duration, format) {
  const config = historySettings(rule);
  const step = rule.evaluation_interval || config.window;
  const daily = isDailyAnalysis(config, step);
  const mode = config.reference_mode;
  const limits = referenceLimits(mode);
  const state = String(config.target_state ?? "").trim();
  if (config.target_state !== undefined && !state) return [];
  const subject = tr(daily ? "daily" : "window", {
    subject: tr(config.metric, { state }), duration: duration(config.window),
  });
  const hasThreshold = !comparisonFreeRule(rule.source, rule.operator);
  const condition = !hasThreshold
    ? tr(config.direction, { subject })
    : previewComparison(rule, subject, analysisUnit(config, unit), tr, format);
  const count = config.confirmations;
  const lookback = config.reference_periods;
  if (!condition || !Number.isInteger(count) || count < 1 || count > 12
    || (config.sensitivity && (!Number.isInteger(lookback) || lookback < limits.min || lookback > limits.max))) return [];
  const details = [];
  if (config.parts > 1) {
    details.push(tr("parts", { count: config.parts, duration: duration(config.window / config.parts) }));
  }
  // The first detection already counts. Calendar days can span 23 or 25 hours.
  const confirmation = daily ? tr(count === 1 ? "first_day" : "consecutive_days", { count })
    : count === 1 ? tr("once") : tr("checks", { count, delay: duration((count - 1) * step) });
  const schedule = [];
  if (lookback) {
    const key = mode ? (daily ? `${mode}_daily` : mode) : daily ? "days" : "periods";
    schedule.push(tr(key, { count: lookback }));
  }
  schedule.push(daily ? tr("midnight") : step < config.window
    ? tr("rolling", { duration: duration(step) }) : tr("settle"));
  return [
    config.direction && hasThreshold
      ? tr(`also_${config.direction}`, { condition }) : condition,
    "",
    [...details, { emphasis: confirmation }, schedule.join(" ")],
  ];
}

function standardPreview(rule, unit, tr, duration, format) {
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

export function renderRulePreview(rule, t, unit = "", language) {
  const format = (value) => Number.isFinite(Number(value))
    ? Number(value).toLocaleString(language || undefined, { maximumSignificantDigits: 16 }) : value;
  const tr = (key, vars) => t(`rules.preview.${key}`, vars);
  const duration = (value) => durationText.call({ _t: t }, value);
  const [condition, timing, details] = isAnalysisSource(rule.source)
    ? historyPreview(rule, unit, tr, duration, format) : standardPreview(rule, unit, tr, duration, format);
  if (!condition) return esc(tr("incomplete"));
  const lines = details.map((detail) => {
    const content = typeof detail === "string" ? esc(detail) : `<strong>${esc(detail.emphasis)}</strong>`;
    return `<small>${content}</small>`;
  }).join("");
  return `<div>${esc(condition)}${timing ? ` <strong>${esc(timing)}</strong>` : ""}.</div>${lines}`;
}
