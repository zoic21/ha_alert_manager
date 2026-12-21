import { esc } from "../utils/escaping.js";
import { durationText } from "../utils/formatting.js";

const historyWindows = [300,600,900,1800,3600,7200,10800,14400,21600,28800,43200,86400];
const historyMetrics = ["change","delta","sum","mean","min","max","duration","count"];

export function historySettings(rule, read = () => undefined) {
  const anomaly = rule.source === "anomaly";
  const get = (name, fallback) => read(`rule-analysis-${name}`) ?? rule.analysis?.[name] ?? fallback;
  const metric = get("metric", "change");
  const config = {
    metric, window: Number(get("window", anomaly ? 86400 : 7200)),
    confirmations: Number(get("confirmations", anomaly ? 2 : 1)),
  };
  if (["count", "duration"].includes(metric)) config.target_state = get("target_state", "on");
  if (config.window < 86400 && get("reference_mode") === "time_slot") config.reference_mode = "time_slot";
  if (anomaly) config.direction = get("direction", "both");
  if (anomaly || config.reference_mode) {
    config.sensitivity = get("sensitivity", "normal");
    config.reference_periods = Number(get("reference_periods", config.reference_mode ? 14 : 30));
    if (config.sensitivity === "custom") {
      config.min_percent = Number(get("min_percent", 20));
      config.min_absolute = Number(get("min_absolute", 0));
      config.deviations = Number(get("deviations", 3));
    }
  }
  if (!anomaly && metric === "change") {
    config.parts = Number(get("parts", 1));
  }
  return config;
}

function analysisControls(rule) {
  const settings = historySettings(rule);
  const controls = { metric: historyMetrics, window: historyWindows };
  if (rule.source === "period") {
    controls.step = [0, ...historyWindows.filter((s) => s < settings.window && settings.window % s === 0)];
    if (settings.metric === "change") {
      controls.parts = Array.from({ length: 12 }, (_, i) => i + 1).filter((n) => settings.window % (300 * n) === 0);
    }
  } else {
    controls.direction = ["both","up","down"];
  }
  if (settings.window < 86400) {
    controls.reference_mode = [rule.source === "period" ? "threshold_only" : "previous", "time_slot"];
  }
  if (settings.sensitivity) controls.sensitivity = ["high","normal","low","custom"];
  controls.days = [1,7,30];
  return controls;
}

export function hydrateAnalysis(panel) {
  const rule = panel._editingRule;
  const settings = historySettings(rule);
  const t = (id, args) => panel._t(`rules.analysis.${id}`, args);
  for (const [name, values] of Object.entries(analysisControls(rule))) {
    const current = name === "days" ? rule._historyDays ?? 7 : name === "step" ? rule.evaluation_interval ?? 0 : settings[name] ?? values[0];
    const options = values.map((value) => ({
      value: String(value),
      label: name === "window" || name === "step" ? value ? panel._durationText(value) : t("aligned")
        : name === "days" ? t("day_count", { count: value })
        : name === "parts" ? value === 1 ? t("none") : t("part_count", { count: value })
        : t(value),
    }));
    panel._configureSelect(`rule-analysis-${name}`, options, String(current), (value) => {
      panel._captureRuleDraft();
      const draft = panel._editingRule;
      if (name === "days") {
        draft._historyDays = Number(value);
        return;
      }
      if (name === "step") draft.evaluation_interval = Number(value);
      else draft.analysis[name] = typeof values[0] === "number" ? Number(value) : value;
      if (name === "window") {
        draft.evaluation_interval = 0;
        delete draft.analysis.parts;
      }
      panel._ruleDirty = true;
      if (["window", "metric", "reference_mode", "sensitivity"].includes(name)) {
        draft.analysis = historySettings(draft);
        panel._refreshRuleConditionSection();
      }
    });
  }
}

export function renderAnalysisFields({ rule, t, renderTextField, renderNumberField }) {
  const config = historySettings(rule);
  const label = (name) => t(`rules.analysis.${name}`);
  const select = (name) => `<div class="field"><ha-select id="rule-analysis-${name}" data-field="rule-analysis-${name}" label="${esc(label(name))}"></ha-select></div>`;
  const slotted = config.reference_mode === "time_slot";
  const numeric = (name, min, max, step = 1) => renderNumberField(`rule-analysis-${name}`, label(slotted && name === "reference_periods" ? "reference_days" : name), config[name], "", min, max, { nameMode: "name", step: String(step) });
  return `${select("metric")}${select("window")}
    ${config.target_state !== undefined ? renderTextField("rule-analysis-target_state", label("target_state"), config.target_state, true, "name") : ""}
    ${rule.source === "period" ? select("step") + (config.parts !== undefined ? select("parts") : "") : select("direction")}
    ${config.window < 86400 ? select("reference_mode") : ""}
    ${config.sensitivity ? `
      ${numeric("reference_periods", 7, 90)}${select("sensitivity")}
      ${config.sensitivity === "custom" ? numeric("min_percent",0,10000,"any") + numeric("min_absolute",0,1e12,"any") + numeric("deviations",0,20,"any") : ""}
    ` : ""}
    ${numeric("confirmations",1,12)}
    <small class="full">${esc(label(`help_${config.metric}`))} ${rule.source === "period" ? esc(label("period_help")) : slotted ? "" : esc(label("anomaly_help"))}</small>
    ${slotted ? `<small class="full">${esc(label("slot_help"))} ${rule.source === "period" ? esc(label("slot_threshold")) : ""}</small>` : ""}
    ${config.window === 86400 ? `<small class="full">${esc(label("slot_daily"))}</small>` : ""}
    ${select("days")}<small class="field">${esc(label("dry_run"))}</small>`;
}

export function analysisSummary(rule, t) {
  const settings = historySettings(rule);
  const mode = settings.reference_mode ? ` · ${t("rules.analysis.time_slot")}` : "";
  const base = `${t(`rules.analysis.${settings.metric}`)} · ${durationText.call({ _t: t }, settings.window)}${mode}`;
  if (rule.source === "anomaly") return `${base} · ${t(`rules.analysis.${settings.direction}`)}`;
  return `${base} · ${t(`operators.${rule.operator}`)} ${[rule.value].flat().join(" / ")}`;
}

export function renderAnalysisResult(result, { t, language, timeZone }) {
  const tr = (key, vars) => esc(t(`rules.analysis.${key}`, vars));
  const date = new Intl.DateTimeFormat(language || undefined, { timeZone: timeZone || undefined, dateStyle: "short", timeStyle: "short" });
  const clock = new Intl.DateTimeFormat(language || undefined, { timeZone: timeZone || undefined, timeStyle: "short" });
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
    const slot = (entry) => item.reference_mode === "time_slot" ? `<div>${tr("slot_details", {
      start: clock.format((entry.window_start ?? entry.start) * 1000),
      end: clock.format((entry.window_end ?? entry.end) * 1000),
      count: entry.reference_count,
    })}</div>` : "";
    const status = !item.valid ? "mdi:help-circle-outline" : item.count ? "mdi:alert-outline" : "mdi:check-circle-outline";
    return `<ha-expansion-panel outlined class="rule-test-entity" ${result.results.length === 1 ? "expanded" : ""}>
      <div slot="header" class="rule-test-entity-header"><ha-icon icon="${status}"></ha-icon><code>${esc(item.entity_id)}</code><span>${item.valid ? label("alerts", item) : tr("insufficient")}</span></div>
      <div class="analysis-results">
        <div>${tr(item.missing || item.learning ? "coverage" : "complete", item)}</div>
        <div>${tr("latest")} · ${showDate(item.end)} · <strong>${fmt(item.value)}</strong>${slot(item)}${bounds(item.band)}</div>
        ${item.learning ? `<small>${tr(item.reference_mode === "time_slot" ? "slot_learning" : "learning", item)}</small>` : ""}
        ${item.missing ? `<small>${tr("missing", item)}</small>` : ""}
        ${item.count > item.episodes.length ? `<small>${tr("limited")}</small>` : ""}
        ${item.episodes.map((event) => `<div class="analysis-episode"><strong>${showDate(event.start)} → ${event.end ? showDate(event.end) : tr("open")}</strong><div>${tr("observed")} ${fmt(event.value)}</div>${slot(event)}${bounds(event.band)}</div>`).join("")}
      </div>
    </ha-expansion-panel>`;
  }).join("");
  return `<ha-alert role="status" alert-type="${incomplete ? "warning" : "info"}"><strong>${result.results.some((item) => item.valid) ? label("summary", { count, days: result.history_days }) : tr("insufficient")}</strong><div>${tr(incomplete ? "incomplete" : "dry_run")}</div></ha-alert><div class="rule-test-entities">${cards}</div>`;
}
