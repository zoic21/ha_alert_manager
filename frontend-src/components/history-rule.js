import { esc } from "../utils/escaping.js";
import { comparisonFreeRule, durationText } from "../utils/formatting.js";

const periodWindows = [300,600,900,1200,1800,3600,7200,10800,14400,21600,28800,43200,86400];
const anomalyWindows = periodWindows.filter((seconds) => seconds !== 1200);
const anomalyMetrics = ["change","delta","sum","mean","min","max","duration","count"];
export const periodMetrics = anomalyMetrics.filter((metric) => metric !== "min" && metric !== "max");

const historyConfirmations = Array.from({ length: 12 }, (_, i) => i + 1);
const referenceModes = ["previous", "time_slot", "day_type", "same_weekday"];

export function anomalyInterval(window) {
  return Math.max(300, window / 6);
}

function referenceLabel(mode, settings) {
  return settings.window === 86400 ? mode + "_24h" : mode;
}

export function referenceLimits(mode, window) {
  if (mode === "same_weekday") return { initial: 8, min: 7, max: 12, unit: "week" };
  if (mode === "day_type") return { initial: 28, min: 28, max: 90, unit: "day" };
  if (mode === "time_slot") return { initial: window === 86400 ? 30 : 14, min: 7, max: 90, unit: "day" };
  return { initial: 30, min: 7, max: 90, unit: "period" };
}

export function historySettings(rule, read = () => undefined) {
  const anomaly = rule.source === "anomaly";
  const get = (name, fallback) => read(`rule-analysis-${name}`) ?? rule.analysis?.[name] ?? fallback;
  const metric = get("metric", "change");
  const config = {
    metric, window: Number(get("window", anomaly ? 86400 : 7200)),
    confirmations: Number(get("confirmations", anomaly ? 2 : 1)),
  };
  if (["count", "duration"].includes(metric)) config.target_state = get("target_state", "on");
  if (anomaly) {
    const mode = get("reference_mode");
    if (mode !== "previous" && referenceModes.includes(mode)) config.reference_mode = mode;
    else if (config.window === 86400) config.reference_mode = "time_slot";
    const direction = rule.operator === "above" ? "up" : rule.operator === "below" ? "down" : "both";
    config.direction = get("direction", direction);
    config.sensitivity = get("sensitivity", "normal");
    config.reference_periods = Number(get("reference_periods", referenceLimits(config.reference_mode, config.window).initial));
    if (config.sensitivity === "custom") {
      config.min_percent = Number(get("min_percent", 20));
      config.min_absolute = Number(get("min_absolute", 0));
      config.deviations = Number(get("deviations", 3));
    }
    if (metric === "change") config.parts = Number(get("parts", 1));
  }
  return config;
}

// The first check starts the confirmation delay.
export function confirmationTiming(count, step, duration) {
  return { count, delay: duration((count - 1) * step) };
}

function resizeAnomalyWindow(draft, before) {
  const config = draft.analysis;
  const step = anomalyInterval(config.window);
  const delay = (config.confirmations - 1) * anomalyInterval(before.window);
  const keepDelay = delay % step === 0 && delay / step < historyConfirmations.length;
  config.confirmations = keepDelay ? 1 + delay / step : 1;
  const parts = config.window * (config.parts ?? 1) / before.window;
  const regular = config.parts > 1;
  const keepParts = regular && Number.isInteger(parts) && parts >= 2 && parts <= 12;
  if (config.metric === "change") config.parts = keepParts ? parts : 1;
  draft._timingReset = !keepDelay || (regular && !keepParts);
}

function analysisControls(rule, settings) {
  if (rule.source === "period") {
    return { metric: periodMetrics, window: periodWindows, confirmations: historyConfirmations };
  }
  const controls = { metric: anomalyMetrics, window: anomalyWindows, confirmations: historyConfirmations };
  if (settings.metric === "change") {
    // Shortest intervals first. One part means the switch is off.
    controls.parts = Array.from({ length: 11 }, (_, i) => 12 - i).filter((n) => settings.window % (300 * n) === 0);
  }
  controls.reference_mode = settings.window === 86400 ? referenceModes.slice(1) : referenceModes;
  controls.direction = ["both","up","down"];
  controls.sensitivity = ["high","normal","low","custom"];
  return controls;
}

export function hydrateAnalysis(panel, onPreviewChange) {
  const help = panel.shadowRoot?.querySelector?.("[data-analysis-help]");
  const description = panel.shadowRoot?.querySelector?.("#analysis-help");
  if (help && description) help.onclick = () => {
    description.hidden = !description.hidden;
    help.setAttribute("aria-expanded", String(!description.hidden));
  };
  const rule = panel._editingRule;
  const settings = historySettings(rule);
  const choices = analysisControls(rule, settings);
  const period = rule.source === "period";
  const duration = (seconds) => panel._durationText(seconds);
  const t = (id, args) => panel._t(`rules.analysis.${id}`, args);
  const repetitions = (count) => {
    if (period) return count === 1 ? t("once") : t("repeat_option", { count });
    return count === 1 ? t("none") : t("confirmation_option", confirmationTiming(count, anomalyInterval(settings.window), duration));
  };
  const bindSwitch = (name, checked, apply) => {
    const selector = `#rule-analysis-${name}`;
    const toggle = panel.shadowRoot?.querySelector?.(selector);
    if (!toggle) return;
    toggle.checked = checked;
    toggle.onchange = async () => {
      panel._captureRuleDraft();
      apply(panel._editingRule, toggle.checked);
      panel._ruleDirty = true;
      panel._clearRuleEditorError();
      panel._clearRuleTestResult();
      panel._refreshRuleConditionSection({ openAdvanced: true });
      const next = panel.shadowRoot.querySelector(selector);
      await next?.updateComplete;
      if (next?.isConnected) next.focus({ preventScroll: true });
    };
  };
  bindSwitch("regular", settings.parts > 1, (draft, enabled) => {
    draft.analysis.parts = enabled ? (choices.parts.includes(4) ? 4 : choices.parts.at(-1)) : 1;
  });
  bindSwitch("threshold", !comparisonFreeRule(rule.source, rule.operator), (draft, enabled) => {
    draft.operator = enabled ? (draft.analysis.direction === "down" ? "below" : "above") : "equals";
    draft.value = "";
  });
  for (const [name, values] of Object.entries(choices)) {
    if (name === "parts" && settings.parts === 1) continue;
    const current = settings[name] ?? values[0];
    const options = values.map((value) => ({
      value: String(value),
      label: name === "confirmations" ? repetitions(value)
        : name === "window" && value === 86400 ? t("hours_24")
        : name === "window" ? duration(value)
        : name === "reference_mode" ? t(referenceLabel(value, settings))
        : name === "parts" ? duration(settings.window / value)
        : t(value),
    }));
    // Keep an existing period minimum or maximum readable without offering it as a new choice.
    if (name === "metric" && !values.includes(current)) {
      options.unshift({ value: current, label: t(current), disabled: true });
    }
    panel._configureSelect(`rule-analysis-${name}`, options, String(current), (value) => {
      panel._captureRuleDraft();
      const draft = panel._editingRule;
      draft.analysis[name] = typeof values[0] === "number" ? Number(value) : value;
      if (name === "reference_mode") {
        const before = referenceLimits(settings.reference_mode, settings.window);
        const next = referenceLimits(value, settings.window);
        // Keep custom lookbacks when compatible. Never reinterpret days as weeks.
        const count = draft.analysis.reference_periods;
        if (before.unit === "week" || next.unit === "week" || count === before.initial || count < next.min) {
          draft.analysis.reference_periods = next.initial;
        }
      }
      if (!period && name === "window") resizeAnomalyWindow(draft, settings);
      panel._ruleDirty = true;
      if (name === "confirmations" || name === "parts") {
        delete draft._timingReset;
        const notice = panel.shadowRoot?.querySelector?.("[data-timing-reset]");
        if (notice) notice.hidden = true;
      }
      if (["window", "metric", "reference_mode", "sensitivity"].includes(name)) {
        draft.analysis = historySettings(draft);
        panel._refreshRuleConditionSection({ openAdvanced: draft._timingReset || (name === "sensitivity" && value === "custom") });
      } else onPreviewChange?.();
    });
  }
}

export function analysisUnit(settings, unit) {
  return settings.metric === "duration" ? "s" : settings.metric === "count" ? "" : unit;
}

// Only the visual editor changes units. Drafts, templates and YAML use the meter unit.
export function periodInLitres(rule, unit) {
  return rule?.source === "period" && rule.analysis?.metric === "change" && unit === "m³";
}

export function scaleVolume(value, factor) {
  if (value == null || value === "" || !Number.isFinite(Number(value))) return value;
  return Number((Number(value) * factor).toPrecision(15));
}

export function analysisMargins(config, unit, t) {
  return t("rules.analysis.advanced_values", {
    percent: config.min_percent,
    absolute: [config.min_absolute, analysisUnit(config, unit)].filter((v) => v !== "").join(" "),
    factor: config.deviations,
  });
}

function analysisSelect(name, t, label = name) {
  const description = label === "confirmations" ? ' aria-describedby="analysis-confirmations-help"' : "";
  return `<div class="field analysis-${name}"><ha-select id="rule-analysis-${name}" data-field="rule-analysis-${name}" label="${esc(t(`rules.analysis.${label}`))}"${description}></ha-select></div>`;
}

export function renderAnalysisFields({ rule, t, renderTextField, renderNumberField, comparison, unit }) {
  const config = historySettings(rule);
  const label = (name) => t(`rules.analysis.${name}`);
  const choices = analysisControls(rule, config);
  const select = (name, title) => choices[name]?.length > 1 ? analysisSelect(name, t, title) : "";
  const period = rule.source === "period";
  const info = [
    label(`help_${config.metric}`),
    period ? label("period_help") : label(config.reference_mode ? `${config.reference_mode}_help` : "anomaly_help"),
    config.reference_mode && label("slot_help"),
    !period && label("threshold_help"),
    !period && label("recorder_help"), label("simulate_help"),
  ].filter(Boolean).join(" ");
  const help = `<ha-icon-button data-analysis-help aria-label="${esc(label("help"))}" title="${esc(label("help"))}" aria-expanded="false" aria-controls="analysis-help">
    <ha-icon icon="mdi:help-circle-outline"></ha-icon>
  </ha-icon-button>`;
  const measure = `<small id="analysis-help" hidden>${esc(info)}</small>
    <div class="analysis-grid analysis-measure">
      ${select("metric")}${select("window", period ? "slice" : "window")}
      ${config.target_state !== undefined ? renderTextField("rule-analysis-target_state", label("target_state"), config.target_state, true, "name", "analysis-target", true) : ""}
    </div>`;
  if (period) {
    const fields = `${measure}
      <div class="analysis-grid analysis-detection">${comparison}</div>
      <div class="analysis-grid analysis-settings">${select("confirmations", "repeat")}</div>`;
    return { fields, help, advanced: "" };
  }
  const limits = referenceLimits(config.reference_mode, config.window);
  const numeric = (name, min, max, suffix, title = name, accessible = title) => renderNumberField(
    `rule-analysis-${name}`, label(title), config[name], suffix, min, max,
    { nameMode: "name", step: min === 0 ? "any" : "1", inset: true, accessible: label(accessible) },
  );
  const referencePeriods = numeric("reference_periods", limits.min, limits.max, label(`${limits.unit}_unit`), "reference", `reference_${limits.unit}s`);
  const custom = config.sensitivity === "custom";
  const toggle = (name, title, enabled) => `<div class="switch-field-row">
    <span class="field-label">${esc(label(title))}</span>
    <ha-switch id="rule-analysis-${name}" aria-label="${esc(label(title))}" ${enabled ? "checked" : ""}></ha-switch>
  </div>`;
  const regular = config.parts > 1;
  const margins = custom ? `<small data-analysis-margins>${esc(analysisMargins(config, unit, t))}</small>` : "";
  const confirmationHelp = t("rules.analysis.confirmations_help", {
    interval: durationText.call({ _t: t }, anomalyInterval(config.window)),
  });
  const advanced = `
      <div class="analysis-grid analysis-settings">
        ${select("confirmations")}
      </div>
      <small id="analysis-confirmations-help">${esc(confirmationHelp)}</small>
      ${rule._timingReset ? `<small data-timing-reset role="status">${esc(label("timing_reset"))}</small>` : ""}
      ${choices.parts?.length ? toggle("regular", "require_regular", regular) : ""}
      ${regular ? `<div class="analysis-grid analysis-regular">
        ${select("parts")}
        <small data-interval-hint>${esc(label(choices.parts.length === 1 ? "parts_five" : "parts_help"))}</small>
      </div>` : ""}
      ${toggle("threshold", "require_threshold", Boolean(comparison))}
      ${comparison ? `<div class="analysis-grid analysis-threshold">${comparison}</div>` : ""}
      ${custom ? `<div class="analysis-grid analysis-three">
        ${numeric("min_percent", 0, 10000, "%")}
        ${numeric("min_absolute", 0, 1e12, analysisUnit(config, unit))}
        ${numeric("deviations", 0, 20, "")}
      </div>
      <small>${esc(label("advanced_help"))}</small>` : ""}`;
  const fields = `${measure}
    <div class="analysis-grid analysis-detection">
      ${select("reference_mode")}${select("direction")}${select("sensitivity")}${referencePeriods}
    </div>`;
  return { fields, advanced, margins, help };
}

export function analysisSummary(rule, t, unit, language) {
  const settings = historySettings(rule);
  const mode = settings.reference_mode ? ` · ${t(`rules.analysis.${referenceLabel(settings.reference_mode, settings)}`)}` : "";
  const window = settings.window === 86400
    ? t("rules.analysis.hours_24") : durationText.call({ _t: t }, settings.window);
  const interval = rule.source === "period" && settings.confirmations > 1 ? `${settings.confirmations} × ${window}` : window;
  const base = `${t(`rules.analysis.${settings.metric}`)} · ${interval}${mode}`;
  const direction = rule.source === "anomaly" ? ` · ${t(`rules.analysis.${settings.direction}`)}` : "";
  if (comparisonFreeRule(rule.source, rule.operator)) return base + direction;
  const litres = periodInLitres(rule, unit);
  const values = [rule.value].flat().map((value) => litres
    ? `${scaleVolume(value, 1000).toLocaleString(language || undefined, { maximumSignificantDigits: 16 })} L` : value);
  return `${base}${direction} · ${t(`operators.${rule.operator}`)} ${values.join(" / ")}`;
}

export function renderAnalysisResult(result, { t, language, timeZone, rule }) {
  const tr = (key, vars) => esc(t(`rules.analysis.${key}`, vars));
  const date = new Intl.DateTimeFormat(language || undefined, { timeZone: timeZone || undefined, dateStyle: "short", timeStyle: "short" });
  const clock = new Intl.DateTimeFormat(language || undefined, { timeZone: timeZone || undefined, timeStyle: "short" });
  const weekday = new Intl.DateTimeFormat(language || undefined, { timeZone: timeZone || undefined, weekday: "long" });
  const num = new Intl.NumberFormat(language || undefined, { maximumFractionDigits: 5 });
  const showDate = (time) => esc(date.format(time * 1000));
  const plural = new Intl.PluralRules(language || undefined);
  const label = (key, vars) => tr(plural.select(vars.count) === "one" ? `${key}_one` : key, vars);
  const count = result.results.reduce((sum, item) => sum + (item.count ?? 0), 0);
  const incomplete = result.results.some((item) => item.error || item.missing || item.learning);
  const cards = result.results.map((item) => {
    if (item.error) return `<ha-alert alert-type="warning"><code>${esc(item.entity_id)}</code> · ${esc(t(`errors.${item.error}`))}</ha-alert>`;
    const litres = periodInLitres(rule, item.unit);
    const fmt = (v) => v == null ? "—" : esc(litres ? `${num.format(v * 1000)} L` : `${num.format(v)} ${item.unit}`);
    const bounds = (band) => band ? `<div>${tr("median")} ${fmt(band[0])} · ${tr("range")} ${fmt(band[1])} – ${fmt(band[2])}</div>` : "";
    const slot = (entry) => {
      if (!item.reference_mode) return "";
      const start = (entry.window_start ?? entry.start) * 1000;
      if (item.window === 86400) {
        return `<div>${tr("rolling_details", {
          start: showDate(start / 1000), end: showDate(entry.window_end ?? entry.end), count: entry.reference_count,
        })}</div>`;
      }
      const key = item.reference_mode === "time_slot" ? "slot_details" : "weekday_details";
      return `<div>${tr(key, {
        day: weekday.format(start), start: clock.format(start),
        end: clock.format((entry.window_end ?? entry.end) * 1000), count: entry.reference_count,
      })}</div>`;
    };
    const status = !item.valid ? "mdi:help-circle-outline" : item.count ? "mdi:alert-outline" : "mdi:check-circle-outline";
    return `<ha-expansion-panel outlined class="rule-test-entity" ${result.results.length === 1 ? "expanded" : ""}>
      <div slot="header" class="rule-test-entity-header"><ha-icon icon="${status}"></ha-icon><code>${esc(item.entity_id)}</code><span>${item.valid ? label("alerts", item) : tr("insufficient")}</span></div>
      <div class="analysis-results">
        <div>${tr(item.missing || item.learning ? "coverage" : "complete", item)}</div>
        <div>${tr("latest")} · ${showDate(item.end)} · <strong>${fmt(item.value)}</strong>${slot(item)}${bounds(item.band)}</div>
        ${item.learning ? `<small>${tr(item.reference_mode ? "slot_learning" : "learning", item)}</small>` : ""}
        ${item.missing ? `<small>${tr("missing", item)}</small>` : ""}
        ${item.count > item.episodes.length ? `<small>${tr("limited")}</small>` : ""}
        ${item.episodes.map((event) => `<div class="analysis-episode"><strong>${showDate(event.start)} → ${event.end ? showDate(event.end) : tr("open")}</strong><div>${tr("observed")} ${fmt(event.value)}</div>${slot(event)}${bounds(event.band)}</div>`).join("")}
      </div>
    </ha-expansion-panel>`;
  }).join("");
  return `<ha-alert role="status" alert-type="${incomplete ? "warning" : "info"}"><strong>${result.results.some((item) => item.valid) ? label("summary", { count, days: result.history_days }) : tr("insufficient")}</strong><div>${tr(incomplete ? "incomplete" : "dry_run")}</div></ha-alert><div class="rule-test-entities">${cards}</div>`;
}
