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

// The initial matching check counts. Calendar days stay in local days, including DST.
export function confirmationDelay(count, step, duration) {
  return duration((count - 1) * step);
}

function intervalHint(settings, t) {
  return t("rules.analysis.parts_help", {
    count: settings.parts, duration: durationText.call({ _t: t }, settings.window / settings.parts),
  });
}

function analysisControls(rule, settings) {
  const controls = { metric: historyMetrics, window: historyWindows, confirmations: historyConfirmations };
  if (supportsEvaluationInterval(rule.source, settings)) {
    // A stored interval equal to the window also means "end of period".
    const aligned = rule.evaluation_interval === settings.window ? settings.window : 0;
    controls.step = [aligned, ...historyWindows.filter((s) => s < settings.window && settings.window % s === 0)];
  }
  if (settings.metric === "change") {
    // Shortest intervals first. One part means the switch is off.
    controls.parts = Array.from({ length: 11 }, (_, i) => 12 - i).filter((n) => settings.window % (300 * n) === 0);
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
  const choices = analysisControls(rule, settings);
  const step = rule.evaluation_interval || settings.window;
  const duration = (seconds) => panel._durationText(seconds);
  const t = (id, args) => panel._t(`rules.analysis.${id}`, args);
  const delays = (interval) => historyConfirmations.map((count) => ({
    value: String(count),
    label: count === 1 ? t("none") : confirmationDelay(count, interval, duration),
  }));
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
    const current = name === "step" ? rule.evaluation_interval ?? 0 : settings[name] ?? values[0];
    const options = name === "confirmations" ? delays(step) : values.map((value) => ({
      value: String(value),
      label: name === "window" && value === 86400 ? t("one_day")
        : name === "step" && (!value || value === settings.window) ? t("aligned")
        : name === "window" || name === "step" ? panel._durationText(value)
        : name === "reference_mode" ? t(referenceLabel(value, settings.window === 86400))
        : name === "parts" ? duration(settings.window / value)
        : t(value),
    }));
    panel._configureSelect(`rule-analysis-${name}`, options, String(current), (value) => {
      panel._captureRuleDraft();
      const draft = panel._editingRule;
      if (name === "step") {
        draft.evaluation_interval = Number(value);
        const timing = panel.shadowRoot?.querySelector?.("#rule-analysis-confirmations");
        if (timing) timing.options = delays(draft.evaluation_interval || settings.window);
      } else draft.analysis[name] = typeof values[0] === "number" ? Number(value) : value;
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
      if (name === "parts") {
        const hint = panel.shadowRoot?.querySelector?.("[data-interval-hint]");
        if (hint) hint.textContent = intervalHint(draft.analysis, (key, vars) => panel._t(key, vars));
      }
      if (["window", "metric", "reference_mode", "sensitivity"].includes(name)) {
        draft.analysis = historySettings(draft);
        panel._refreshRuleConditionSection({ openAdvanced: name === "sensitivity" && value === "custom" });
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
    label("confirmations_help"), label("recorder_help"), label("simulate_help"),
  ].filter(Boolean).join(" ");
  const referencePeriods = config.sensitivity
    ? numeric("reference_periods", limits.min, limits.max, label(`${unitName}_unit`), "reference", `reference_${unitName}s`)
    : "";
  const custom = config.sensitivity === "custom";
  const toggle = (name, title, enabled) => `<div class="switch-field-row">
    <span class="field-label">${esc(label(title))}</span>
    <ha-switch id="rule-analysis-${name}" aria-label="${esc(label(title))}" ${enabled ? "checked" : ""}></ha-switch>
  </div>`;
  const regular = config.parts > 1;
  const advanced = `
    <ha-expansion-panel class="analysis-advanced" ${expanded ? "expanded" : ""}>
      <div slot="header" class="analysis-advanced-title">
        <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
        <span>${esc(label("advanced"))}</span>
        ${custom ? `<small data-analysis-margins>${esc(analysisMargins(config, unit, t))}</small>` : ""}
      </div>
      <div class="analysis-grid analysis-settings">
        ${select("step")}${select("confirmations")}
      </div>
      ${choices.parts?.length ? toggle("regular", "require_regular", regular) : ""}
      ${regular ? `<div class="analysis-grid analysis-regular">
        ${select("parts")}
        <small data-interval-hint>${esc(intervalHint(config, t))}</small>
      </div>` : ""}
      ${period ? "" : toggle("threshold", "require_threshold", Boolean(comparison))}
      ${!period && comparison ? `<div class="analysis-grid analysis-threshold">${comparison}</div>` : ""}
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
