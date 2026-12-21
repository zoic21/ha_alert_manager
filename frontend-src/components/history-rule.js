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
  if (anomaly) {
    config.direction = get("direction", "both");
    config.sensitivity = get("sensitivity", "normal");
    config.reference_periods = Number(get("reference_periods", 30));
    if (config.sensitivity === "custom") {
      config.min_percent = Number(get("min_percent", 20));
      config.min_absolute = Number(get("min_absolute", 0));
      config.deviations = Number(get("deviations", 3));
    }
  } else if (metric === "change") {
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
    controls.sensitivity = ["high","normal","low","custom"];
  }
  controls.days = [1,7,30];
  return controls;
}

export function hydrateAnalysis(panel) {
  const rule = panel._editingRule;
  const settings = historySettings(rule);
  const t = (id, args) => panel._t(`rules.analysis.${id}`, args);
  for (const [name, values] of Object.entries(analysisControls(rule))) {
    const current = name === "days" ? rule._historyDays ?? 7 : name === "step" ? rule.evaluation_interval ?? 0 : settings[name];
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
      if (["window", "metric", "sensitivity"].includes(name)) panel._refreshRuleConditionSection();
    });
  }
}

export function renderAnalysisFields({ rule, t, renderTextField, renderNumberField }) {
  const config = historySettings(rule);
  const label = (name) => t(`rules.analysis.${name}`);
  const select = (name) => `<div class="field"><ha-select id="rule-analysis-${name}" data-field="rule-analysis-${name}" label="${esc(label(name))}"></ha-select></div>`;
  const numeric = (name, min, max, step = 1) => renderNumberField(`rule-analysis-${name}`, label(name), config[name], "", min, max, { nameMode: "name", step: String(step) });
  return `${select("metric")}${select("window")}
    ${config.target_state !== undefined ? renderTextField("rule-analysis-target_state", label("target_state"), config.target_state, true, "name") : ""}
    ${rule.source === "period" ? select("step") + (config.parts !== undefined ? select("parts") : "") : `
      ${numeric("reference_periods", 7, 90)}${select("direction")}${select("sensitivity")}
      ${config.sensitivity === "custom" ? numeric("min_percent",0,10000,"any") + numeric("min_absolute",0,1e12,"any") + numeric("deviations",0,20,"any") : ""}
    `}
    ${numeric("confirmations",1,12)}
    <small class="full">${esc(label(`help_${config.metric}`))} ${esc(label(rule.source === "period" ? "period_help" : "anomaly_help"))}</small>
    ${select("days")}<small class="field">${esc(label("dry_run"))}</small>`;
}

export function analysisSummary(rule, t) {
  const settings = historySettings(rule);
  const base = `${t(`rules.analysis.${settings.metric}`)} · ${durationText.call({ _t: t }, settings.window)}`;
  if (rule.source === "anomaly") return `${base} · ${t(`rules.analysis.${settings.direction}`)}`;
  return `${base} · ${t(`operators.${rule.operator}`)} ${[rule.value].flat().join(" / ")}`;
}

export function renderAnalysisResult(result, { t, language, timeZone }) {
  const tr = (key, vars) => esc(t(`rules.analysis.${key}`, vars));
  const date = new Intl.DateTimeFormat(language || undefined, { timeZone: timeZone || undefined, dateStyle: "short", timeStyle: "short" });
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
    const status = !item.valid ? "mdi:help-circle-outline" : item.count ? "mdi:alert-outline" : "mdi:check-circle-outline";
    return `<ha-expansion-panel outlined class="rule-test-entity" ${result.results.length === 1 ? "expanded" : ""}>
      <div slot="header" class="rule-test-entity-header"><ha-icon icon="${status}"></ha-icon><code>${esc(item.entity_id)}</code><span>${item.valid ? label("alerts", item) : tr("insufficient")}</span></div>
      <div class="analysis-results">
        <div>${tr(item.missing || item.learning ? "coverage" : "complete", item)}</div>
        <div>${tr("latest")} · ${showDate(item.end)} · <strong>${fmt(item.value)}</strong>${bounds(item.band)}</div>
        ${item.learning ? `<small>${tr("learning", item)}</small>` : ""}
        ${item.missing ? `<small>${tr("missing", item)}</small>` : ""}
        ${item.count > item.episodes.length ? `<small>${tr("limited")}</small>` : ""}
        ${item.episodes.map((event) => `<div class="analysis-episode"><strong>${showDate(event.start)} → ${event.end ? showDate(event.end) : tr("open")}</strong><div>${tr("observed")} ${fmt(event.value)}</div>${bounds(event.band)}</div>`).join("")}
      </div>
    </ha-expansion-panel>`;
  }).join("");
  return `<ha-alert role="status" alert-type="${incomplete ? "warning" : "info"}"><strong>${result.results.some((item) => item.valid) ? label("summary", { count, days: result.history_days }) : tr("insufficient")}</strong><div>${tr(incomplete ? "incomplete" : "dry_run")}</div></ha-alert><div class="rule-test-entities">${cards}</div>`;
}
