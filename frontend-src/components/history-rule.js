import { esc } from "../utils/escaping.js";
import { comparisonFreeRule, durationText, supportsEvaluationInterval } from "../utils/formatting.js";

const historyWindows = [300,600,900,1800,3600,7200,10800,14400,21600,28800,43200,86400];
const historyMetrics = ["change","delta","sum","mean","min","max","duration","count"];

const historyConfirmations = Array.from({ length: 12 }, (_, i) => i + 1);
const referenceModes = ["previous", "time_slot", "day_type", "same_weekday"];

function referenceLabel(mode, daily) {
  return daily ? `${mode}_daily` : mode;
}

export function referenceLimits(mode) {
  if (mode === "same_weekday") return { initial: 8, min: 7, max: 12, unit: "week" };
  if (mode === "day_type") return { initial: 28, min: 28, max: 90, unit: "day" };
  return { initial: mode === "time_slot" ? 14 : 30, min: 7, max: 90, unit: mode === "time_slot" ? "day" : "period" };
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
    if (mode !== "previous" && referenceModes.includes(mode) && (mode !== "time_slot" || config.window < 86400)) {
      config.reference_mode = mode;
    }
    const direction = rule.operator === "above" ? "up" : rule.operator === "below" ? "down" : "both";
    config.direction = get("direction", direction);
    config.sensitivity = get("sensitivity", "normal");
    config.reference_periods = Number(get("reference_periods", referenceLimits(config.reference_mode).initial));
    if (config.sensitivity === "custom") {
      config.min_percent = Number(get("min_percent", 20));
      config.min_absolute = Number(get("min_absolute", 0));
      config.deviations = Number(get("deviations", 3));
    }
  }
  if (metric === "change") {
    config.parts = Number(get("parts", 1));
  }
  return config;
}

export function isDailyAnalysis(settings, interval) {
  return settings.window === 86400 && (!interval || interval === settings.window);
}

function confirmationLabel(count, daily) {
  if (daily) return count === 1 ? "first_day" : "after_days";
  return count === 1 ? "first_detection" : "after_detections";
}

function analysisControls(rule, settings) {
  const controls = { metric: historyMetrics, window: historyWindows, confirmations: historyConfirmations };
  if (supportsEvaluationInterval(rule.source, settings)) {
    // A stored interval equal to the window also means "end of period".
    const aligned = rule.evaluation_interval === settings.window ? settings.window : 0;
    controls.step = [aligned, ...historyWindows.filter((s) => s < settings.window && settings.window % s === 0)];
  }
  if (settings.metric === "change") {
    controls.parts = Array.from({ length: 12 }, (_, i) => i + 1).filter((n) => settings.window % (300 * n) === 0);
  }
  if (rule.source === "anomaly") {
    controls.reference_mode = referenceModes.filter((mode) => mode !== "time_slot" || settings.window < 86400);
    controls.direction = ["both","up","down"];
    controls.sensitivity = ["high","normal","low","custom"];
  }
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
  const daily = isDailyAnalysis(settings, rule.evaluation_interval);
  const t = (id, args) => panel._t(`rules.analysis.${id}`, args);
  const threshold = panel.shadowRoot?.querySelector?.("#rule-analysis-threshold");
  if (threshold) {
    threshold.checked = !comparisonFreeRule(rule.source, rule.operator);
    threshold.onchange = async () => {
      panel._captureRuleDraft();
      const draft = panel._editingRule;
      draft.operator = threshold.checked ? (draft.analysis.direction === "down" ? "below" : "above") : "equals";
      draft.value = "";
      panel._ruleDirty = true;
      panel._clearRuleEditorError();
      panel._clearRuleTestResult();
      panel._refreshRuleConditionSection({ openAdvanced: true });
      const next = panel.shadowRoot.querySelector("#rule-analysis-threshold");
      await next?.updateComplete;
      if (next?.isConnected) next.focus({ preventScroll: true });
    };
  }
  for (const [name, values] of Object.entries(analysisControls(rule, settings))) {
    const current = name === "step" ? rule.evaluation_interval ?? 0 : settings[name] ?? values[0];
    const options = values.map((value) => ({
      value: String(value),
      label: name === "window" && value === 86400 ? t("one_day")
        : name === "step" && (!value || value === settings.window) ? t("aligned")
        : name === "window" || name === "step" ? panel._durationText(value)
        : name === "reference_mode" ? t(referenceLabel(value, settings.window === 86400))
        : name === "confirmations" ? t(confirmationLabel(value, daily), { count: value })
        : name === "parts" ? value === 1 ? t("none") : t("part_count", { count: value, duration: panel._durationText(settings.window / value) })
        : t(value),
    }));
    panel._configureSelect(`rule-analysis-${name}`, options, String(current), (value) => {
      panel._captureRuleDraft();
      const draft = panel._editingRule;
      if (name === "step") draft.evaluation_interval = Number(value);
      else draft.analysis[name] = typeof values[0] === "number" ? Number(value) : value;
      if (name === "reference_mode") {
        if (value === "previous") draft.evaluation_interval = 0;
        const before = referenceLimits(settings.reference_mode);
        const next = referenceLimits(value);
        // Keep custom lookbacks when compatible. Never reinterpret days as weeks.
        const count = draft.analysis.reference_periods;
        if (before.unit === "week" || next.unit === "week" || count === before.initial || count < next.min) {
          draft.analysis.reference_periods = next.initial;
        }
      }
      if (name === "window") {
        draft.evaluation_interval = 0;
        delete draft.analysis.parts;
      }
      panel._ruleDirty = true;
      const dailyChanged = name === "step" && daily !== isDailyAnalysis(settings, draft.evaluation_interval);
      if (dailyChanged || ["window", "metric", "reference_mode", "sensitivity"].includes(name)) {
        draft.analysis = historySettings(draft);
        panel._refreshRuleConditionSection({ openAdvanced: dailyChanged || (name === "sensitivity" && value === "custom") });
      } else onPreviewChange?.();
    });
  }
}

export function analysisUnit(settings, unit) {
  return settings.metric === "duration" ? "s" : settings.metric === "count" ? "" : unit;
}

export function analysisMargins(config, unit, t) {
  return t("rules.analysis.advanced_values", {
    percent: config.min_percent,
    absolute: [config.min_absolute, analysisUnit(config, unit)].filter((v) => v !== "").join(" "),
    factor: config.deviations,
  });
}

function analysisSelect(name, t) {
  return `<div class="field analysis-${name}"><ha-select id="rule-analysis-${name}" data-field="rule-analysis-${name}" label="${esc(t(`rules.analysis.${name}`))}"></ha-select></div>`;
}

export function renderAnalysisFields({ rule, t, renderTextField, renderNumberField, comparison, unit, expanded }) {
  const config = historySettings(rule);
  const label = (name) => t(`rules.analysis.${name}`);
  const choices = analysisControls(rule, config);
  const select = (name) => choices[name]?.length > 1 ? analysisSelect(name, t) : "";
  const period = rule.source === "period";
  const limits = referenceLimits(config.reference_mode);
  const daily = config.window === 86400;
  const numeric = (name, min, max, suffix, title = name, accessible = title) => renderNumberField(
    `rule-analysis-${name}`, label(title), config[name], suffix, min, max,
    { nameMode: "name", step: min === 0 ? "any" : "1", inset: true, accessible: label(accessible) },
  );
  const unitName = daily && !config.reference_mode ? "day" : limits.unit;
  const info = [
    label(`help_${config.metric}`), period && label("period_help"),
    !period && label(config.reference_mode ? `${config.reference_mode}_help` : "anomaly_help"),
    config.reference_mode && !daily && label("slot_help"),
    !period && label("threshold_help"),
    label("confirmations_help"), label("simulate_help"),
  ].filter(Boolean).join(" ");
  const referencePeriods = config.sensitivity
    ? numeric("reference_periods", limits.min, limits.max, label(`${unitName}_unit`), "reference", `reference_${unitName}s`)
    : "";
  const custom = config.sensitivity === "custom";
  const advanced = `
    <ha-expansion-panel class="analysis-advanced" ${expanded ? "expanded" : ""}>
      <div slot="header" class="analysis-advanced-title">
        <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
        <span>${esc(label("advanced"))}</span>
        ${custom ? `<small data-analysis-margins>${esc(analysisMargins(config, unit, t))}</small>` : ""}
      </div>
      <div class="analysis-grid analysis-settings">
        ${select("step")}${select("confirmations")}${select("parts")}
      </div>
      ${period ? "" : `<div class="switch-field-row">
        <span class="field-label">${esc(label("require_threshold"))}</span>
        <ha-switch id="rule-analysis-threshold" aria-label="${esc(label("require_threshold"))}" ${comparison ? "checked" : ""}></ha-switch>
      </div>
      ${comparison ? `<div class="analysis-grid analysis-threshold">${comparison}</div>` : ""}`}
      ${custom ? `<div class="analysis-grid analysis-three">
        ${numeric("min_percent", 0, 10000, "%")}
        ${numeric("min_absolute", 0, 1e12, analysisUnit(config, unit))}
        ${numeric("deviations", 0, 20, "")}
      </div>
      <small>${esc(label("advanced_help"))}</small>` : ""}
    </ha-expansion-panel>`;
  const help = `<ha-icon-button data-analysis-help aria-label="${esc(label("help"))}" title="${esc(label("help"))}" aria-expanded="false" aria-controls="analysis-help">
    <ha-icon icon="mdi:help-circle-outline"></ha-icon>
  </ha-icon-button>`;
  const fields = `<small id="analysis-help" hidden>${esc(info)}</small>
    <div class="analysis-grid analysis-measure">
      ${select("metric")}${select("window")}
      ${config.target_state !== undefined ? renderTextField("rule-analysis-target_state", label("target_state"), config.target_state, true, "name", "analysis-target", true) : ""}
    </div>
    <div class="analysis-grid analysis-detection">
      ${period ? comparison : select("reference_mode") + select("direction") + select("sensitivity") + referencePeriods}
    </div>`;
  return { fields, advanced, help };
}

export function analysisSummary(rule, t) {
  const settings = historySettings(rule);
  const mode = settings.reference_mode ? ` · ${t(`rules.analysis.${referenceLabel(settings.reference_mode, settings.window === 86400)}`)}` : "";
  const base = `${t(`rules.analysis.${settings.metric}`)} · ${durationText.call({ _t: t }, settings.window)}${mode}`;
  const direction = rule.source === "anomaly" ? ` · ${t(`rules.analysis.${settings.direction}`)}` : "";
  const threshold = comparisonFreeRule(rule.source, rule.operator)
    ? "" : ` · ${t(`operators.${rule.operator}`)} ${[rule.value].flat().join(" / ")}`;
  return base + direction + threshold;
}

export function renderAnalysisResult(result, { t, language, timeZone }) {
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
    const fmt = (v) => v == null ? "—" : esc(`${num.format(v)} ${item.unit}`);
    const bounds = (band) => band ? `<div>${tr("median")} ${fmt(band[0])} · ${tr("range")} ${fmt(band[1])} – ${fmt(band[2])}</div>` : "";
    const slot = (entry) => {
      if (!item.reference_mode) return "";
      const start = (entry.window_start ?? entry.start) * 1000;
      const daily = item.window === 86400;
      const key = daily ? "daily_details" : item.reference_mode === "time_slot" ? "slot_details" : "weekday_details";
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
