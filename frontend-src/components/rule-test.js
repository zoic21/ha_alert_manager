import { RANGE_RULE_OPERATORS, TEXT_RULE_OPERATORS, TRANSITION_RULE_SOURCES, VARIATION_RULE_SOURCES } from "../utils/constants.js";
import { esc } from "../utils/escaping.js";
import { renderRangeTrack } from "./history-rule.js";
import { renderRulePreview } from "./rule-preview.js";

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

function renderSequenceDiagnostics(progress, t, formatDuration) {
  return ruleTestDetail(t("rules.sequence_progress"), t("rules.sequence_position", { step: progress.step, total: progress.total }))
    + ruleTestDetail(t("rules.sequence_status"), t(`rules.sequence_status_${progress.reason}`))
    + ruleTestDetail(t("rules.test.comparison_result"), ruleTestBoolean(progress.matching, t))
    + ruleTestDetail(t("rules.sequence_elapsed"), formatDuration(progress.elapsed))
    + ruleTestDetail(t("rules.sequence_remaining"), progress.remaining === null ? null : formatDuration(progress.remaining))
    + (progress.completed ?? []).map((step) => ruleTestDetail(t("rules.sequence_completed", { step: step.step }), formatDuration(step.seconds))).join("");
}

// The backend evaluates the draft. A match does not imply that a hold has elapsed.
function ruleTestStatus(item) {
  if (item.status === "error") return "error";
  if (item.reason === "state_unavailable" || item.reason === "state_unknown") return "unavailable";
  if (item.sequence) return "sequence";
  if (item.reason === "transition_required") return "transition";
  if (item.reason === "baseline_unavailable") return "baseline";
  if (item.status !== "match") return item.status;
  if (item.duration_reached === false) return "waiting";
  if (item.duration_reached === null && item.duration > 0) return "unknown_duration";
  return "match";
}

function renderTestSection(icon, label, content, summary = "", expanded = false) {
  return `<ha-expansion-panel class="test-section"${expanded ? " expanded" : ""}>
    <div slot="header" class="test-heading">
      <ha-icon icon="mdi:${icon}" aria-hidden="true"></ha-icon>
      <span>${esc(label)}</span>${summary ? `<small>${esc(summary)}</small>` : ""}
    </div>
    ${content}
  </ha-expansion-panel>`;
}

function renderTestNotifications(item, t) {
  const keys = ["notification_profiles", "notification_reminder_profiles", "notification_resolved_profiles"];
  const names = (key) => (item[key] ?? []).map((profile) => profile.name).join(", ");
  const rows = keys.map((key) => ruleTestDetail(t(`rules.test.${key}`), names(key))).join("");
  if (!rows) return "";
  return renderTestSection("bell-outline", t("rules.test.notifications"),
    `<dl class="alert-details-list">${rows}</dl>`, names("notification_profiles"));
}

function renderTestDiagnostics(item, unit, { t, formatDuration }) {
  const detail = (key, value) => ruleTestDetail(t(`rules.test.${key}`), value);
  const expected = Array.isArray(item.comparison_value)
    ? item.comparison_value.join(" / ") : item.comparison_value;
  const rows = [
    detail("entity", item.entity_id),
    detail("source", item.source && t(`rules.source_${item.source}`)),
    detail("attribute", item.attribute),
    detail("current_state", ruleTestValue(item.state, item.unit)),
    VARIATION_RULE_SOURCES.has(item.source) ? "" : detail("extracted_value", ruleTestValue(item.raw_value ?? item.value, unit)),
    detail("condition", item.operator && [t(`operators.${item.operator}`), expected].join(" ").trim()),
    detail("comparison_result", ruleTestBoolean(item.comparison_result, t)),
    detail("jinja_result", ruleTestBoolean(item.jinja_result, t)),
    detail("baseline", ruleTestValue(item.baseline, unit)),
    detail("current_value", ruleTestValue(item.current_value, unit)),
    detail("variation", ruleTestValue(item.variation, unit)),
    detail("unchanged", item.unchanged_seconds == null ? null : formatDuration(item.unchanged_seconds)),
    detail("duration_reached", ruleTestBoolean(item.duration_reached, t)),
    detail("final_result", ruleTestBoolean(item.final_result, t)),
    detail("delay", formatDuration(item.duration)),
    item.sequence ? renderSequenceDiagnostics(item.sequence, t, formatDuration) : "",
  ];
  return renderTestSection("code-tags", t("rules.test.details"), `<dl class="alert-details-list">${rows.join("")}</dl>`);
}

function renderTestRange(item, value, number) {
  if (!RANGE_RULE_OPERATORS.has(item.operator) || !Array.isArray(item.comparison_value)
      || item.comparison_result == null || value == null || typeof value === "object" || value === "") return "";
  const [low, high] = item.comparison_value.map(Number);
  // Fit outliers on the scale without crowding the two labels on a phone.
  const current = Number(value);
  const extent = Math.max(high, current) - Math.min(low, current);
  const width = Math.max(26, 70 * (high - low) / extent);
  const start = current < low ? 85 - width : 15;
  const end = start + width;
  const track = renderRangeTrack(current, low, high, start, end);
  if (!track) return "";
  return `<div class="test-range ${item.operator === "outside" ? "outside" : "between"}" aria-hidden="true"
    style="--start: ${start}%; --end: ${end}%">
    ${track}
    <div class="analysis-ticks"><small>${esc(number.format(low))}</small><small>${esc(number.format(high))}</small></div>
  </div>`;
}

function renderTestComparison(item, { t, formatDuration, rule, language, sequenceStepSummary }, unit, format) {
  const lines = [];
  if (item.sequence) {
    const { step, total, reason, remaining } = item.sequence;
    const position = reason === "disabled" ? "" : t("rules.sequence_position", { step, total });
    lines.push(`<strong>${esc([position, t(`rules.sequence_status_${reason}`)].filter(Boolean).join(" · "))}</strong>`);
    const current = rule?.steps?.[step - 1];
    if (current && item.operator && reason !== "disabled" && reason !== "completed") {
      lines.push(`<div>${esc(sequenceStepSummary(current, t, unit))}</div>`);
    }
    if (remaining != null) {
      lines.push(`<small>${esc(t("rules.sequence_remaining"))} ${esc(formatDuration(remaining))}</small>`);
    }
  }
  if (item.unchanged_seconds != null) {
    lines.push(`<strong>${esc(t("rules.test.unchanged_elapsed", { duration: formatDuration(item.unchanged_seconds) }))}</strong>`);
  }
  if (VARIATION_RULE_SOURCES.has(item.source) && item.current_value != null) {
    const measure = (key, value) => `<div><small>${esc(t(`rules.test.${key}`))}</small>${esc(ruleTestValue(format(value), unit))}</div>`;
    lines.push(`<div class="test-variation">
      ${item.baseline == null ? "" : `${measure("baseline", item.baseline)}<ha-icon icon="mdi:arrow-right" aria-hidden="true"></ha-icon>`}
      ${measure("current_value", item.current_value)}
    </div>`);
  }
  if (item.source !== "jinja" && item.jinja_result != null && item.status === "no_match") {
    const check = (key, ok) => `<div class="test-check">
      <ha-icon icon="mdi:${ok ? "check-circle-outline" : "minus-circle-outline"}" aria-hidden="true"></ha-icon>
      ${esc(t(`rules.test.${key}_${ok ? "met" : "unmet"}`))}
    </div>`;
    if (item.comparison_result != null) lines.push(check("comparison", item.comparison_result));
    lines.push(check("extra", item.jinja_result));
  }
  if (item.reason) lines.push(`<div class="test-reason">${esc(ruleTestReason(item, t))}</div>`);
  // A single sequence step cannot trigger the whole rule.
  if (item.source && item.source !== "value_sequence") {
    const tested = {
      ...rule, source: item.source, attribute: item.attribute,
      operator: item.operator, value: item.comparison_value, duration: item.duration,
    };
    const preview = renderRulePreview(tested, t, unit, language, undefined, { compact: true });
    lines.push(`<div class="test-trigger">
      <ha-icon icon="mdi:${item.duration ? "timer-outline" : "bell-outline"}" aria-hidden="true"></ha-icon>
      <div>${preview}</div>
    </div>`);
  }
  return lines.join("");
}

function renderTestEntity(item, context, multiple, number) {
  const { t } = context;
  const status = ruleTestStatus(item);
  const variation = VARIATION_RULE_SOURCES.has(item.source);
  const numeric = (value) => typeof value === "number" || (typeof value === "string" && value.trim() && Number.isFinite(Number(value)));
  const format = (value) => numeric(value) && !TEXT_RULE_OPERATORS.has(item.operator)
    ? number.format(Number(value)) : ruleTestValue(value);
  // The entity's unit belongs to its state, not to an arbitrary attribute or a Jinja result.
  const unit = item.attribute || item.source === "jinja" ? "" : item.unit;
  const value = variation ? item.variation : item.source === "jinja" ? ruleTestBoolean(item.jinja_result, t)
    : item.raw_value ?? item.value ?? (TRANSITION_RULE_SOURCES.has(item.source) && !item.attribute ? item.state : null);
  const label = item.name || item.entity_id;
  const source = variation ? t("rules.test.variation") : item.attribute ? t("conditions.sources.attribute", { attribute: item.attribute })
    : item.source && t(`rules.source_${item.source}`);
  const display = Array.isArray(value) ? value.map(format).join(" · ") : format(value);
  const reading = display == null || display === "" ? "" : `<strong class="analysis-value${String(display).length > 12 ? " test-text" : ""}">
    ${variation && value > 0 ? "+" : ""}${esc(display)}${unit ? ` <span>${esc(unit)}</span>` : ""}
  </strong>`;
  const header = multiple ? "" : `<div class="test-heading">
    <div><strong>${esc(label)}</strong><small>${esc(source)}</small></div>${reading}
  </div>`;
  const content = `<div class="test-body">
    <div class="analysis-reading">
      ${header}
      ${renderTestRange(item, value, number)}
      ${renderTestComparison(item, context, unit, format)}
    </div>
    ${renderTestNotifications(item, t)}
    ${item.message ? renderTestSection("message-text-outline", t("rules.test.generated_message"),
      `<div class="test-message">${esc(item.message)}</div>`, "", true) : ""}
    ${item.message_error ? `<ha-alert alert-type="error">${esc(t("rules.test.message_error", { error: item.message_error }))}</ha-alert>` : ""}
    ${renderTestDiagnostics(item, unit, context)}
  </div>`;
  if (!multiple) return content;
  const icon = status === "match" ? "check-circle" : status === "no_match" ? "minus-circle-outline"
    : status === "error" || status === "unavailable" ? "alert-outline" : "clock-outline";
  return `<ha-expansion-panel outlined class="test-entity">
    <div slot="header" class="test-heading">
      <ha-icon icon="mdi:${icon}" aria-hidden="true"></ha-icon>
      <div><strong>${esc(label)}</strong><small>${esc(t(`rules.test.status_${status}`))}</small></div>
      ${reading}
    </div>
    ${content}
  </ha-expansion-panel>`;
}

export function renderInstantRuleTest(result, context) {
  const { t, language } = context;
  const items = result.results ?? [];
  if (!items.length) return `<ha-alert alert-type="warning" role="status">${esc(t("rules.test.title_error"))}</ha-alert>`;
  const multiple = items.length > 1;
  const number = new Intl.NumberFormat(language || undefined, { maximumSignificantDigits: 16 });
  const status = multiple ? "summary" : ruleTestStatus(items[0]);
  const matched = items.filter((item) => ruleTestStatus(item) === "match").length;
  const summary = multiple ? t(matched ? "rules.test.summary_matches" : "rules.test.summary", { total: items.length, matched })
    : t(status === "no_match" ? "rules.test.conclusion_no_match" : `rules.test.status_${status}`);
  const icon = status === "unavailable" || status === "error" ? "alert-outline" : "flask-outline";
  return `<div class="test-summary" role="status">
    <ha-icon icon="mdi:${icon}" aria-hidden="true"></ha-icon>
    <div><strong>${esc(summary)}</strong><small>${esc(t("rules.test.dry_run"))}</small></div>
  </div>
  ${result.enabled === false ? `<small class="test-disabled">${esc(t("rules.test.disabled_notice"))}</small>` : ""}
  <div class="rule-test-entities">${items.map((item) => renderTestEntity(item, context, multiple, number)).join("")}</div>`;
}
