import { esc } from "../utils/escaping.js";

export function liveSignature(active) {
  const heights = [4,5,7,9,13,17,21,20,18,16,15,17,21,26,31,34,32,28,21,16,12,10,9,10,8,6,4];
  return `<span class="am-bars am-signature" aria-hidden="true">${heights.map((height, i) =>
    `<i style="height:${active ? height : 4}px;transform:translateY(${active ? Math.sin(i / 2.7) * 3 : 0}px)"></i>`).join("")}</span>`;
}

export function renderAlertMeter(row, { t, number, monitoring, remaining, duration, archived }, value = row.rawValue) {
  const start = Date.parse(row.detected);
  const end = Date.parse(row.due);
  if (!archived && row.status === "pending" && !row.sequenceProgress && Number.isFinite(end)) {
    const timed = end > start;
    const clock = monitoring ? ` data-due="${esc(row.due)}"${timed ? ` data-start="${start}"` : ""}` : "";
    const label = timed ? t("activity.delay", { duration: duration((end - start) / 1000) }) : t("overview.remaining");
    return `<div class="am-value"><strong${clock}>${esc(monitoring ? remaining(row.due) : t("activity.paused"))}</strong>
      <small>${esc(label)}</small></div>
      ${timed ? '<div aria-hidden="true" class="am-meter am-delay"></div>' : ""}`;
  }
  if (row.alertType !== "battery" || row.source?.condition_key !== "automatic.battery") return "";
  const threshold = Number(String(row.source.condition_params?.threshold ?? "").trim() || NaN);
  const level = Number(String(value ?? "").trim() || NaN);
  if (level >= 0 && level <= 100 && threshold >= 0 && threshold <= 100) {
    return `${archived ? `<small class="alert-details-recorded">${esc(t("alert_details.trigger_value"))}</small>` : ""}<div class="am-value"><strong>${esc(number(level))}<small> %</small></strong><small>${esc(t("activity.threshold", { value: number(threshold) }))}</small></div>
      <div class="am-meter am-battery" aria-hidden="true" style="--filled:${level}%;--threshold:${threshold}%"></div>`;
  }
  return "";
}

// A resolved entry must never borrow today's reading, threshold or version.
export function detailMeasure(row, items, context) {
  const { archived, t, state, number } = context;
  const item = (key) => items.find((entry) => entry.key === key);
  const trigger = item("trigger-value");
  const current = item("current-value");
  const params = row.source?.condition_params ?? {};
  const measured = (value, label) => value == null || value === "" || value === "—" ? {}
    : { markup: `<div class="am-value"><strong>${esc(value)}</strong>${label ? `<small>${esc(label)}</small>` : ""}</div>` };
  if (!archived && row.sequenceProgress) return measured(row.sequenceProgress, "");
  const remaining = !archived && item("remaining");
  if (remaining && !remaining.due) return measured(remaining.value, remaining.label);
  const reading = archived || !state ? row.rawValue : state.state;
  const meter = renderAlertMeter(row, context, reading);
  if (meter) return { markup: meter, replacesCondition: !remaining };
  if (row.alertType === "update_available") {
    const latest = params.latest_version;
    const installed = params.installed_version;
    if (!latest) return {};
    return {
      ...measured(installed ? `${installed} → ${latest}` : latest, t("alert_details.version")),
      replacesCondition: row.source?.condition_key?.startsWith("automatic.update_available_version"),
    };
  }
  if (["unavailable", "connectivity", "unifi"].includes(row.alertType)) {
    if (archived) return { ...measured(item("duration")?.value, t("table.columns.duration")), replacesDuration: true };
    if (Number.isFinite(Date.parse(row.detected))) {
      return { markup: `<div class="am-value"><strong data-timestamp="${esc(row.detected)}" data-timestamp-mode="relative"></strong><small>${esc(t("alert_details.detection"))}</small></div>` };
    }
  }
  if (row.alertType === "flapping") return measured(trigger?.value, trigger?.label);
  if (["period", "anomaly"].includes(row.source?.source) && Number.isFinite(params.value)) {
    const format = (n) => [number(n), params.unit].filter(Boolean).join(" ");
    return measured(format(params.value), Number.isFinite(params.reference)
      ? t("alert_details.reference", { value: format(params.reference) }) : t("alert_details.period_value"));
  }
  if (["execution_errors", "integration_errors", "system_health", "backups"].includes(row.alertType)
    || row.source?.condition_key === "automatic.battery_low") return {};
  const main = archived || !current || current.value === "—" ? trigger : current;
  return measured(main?.value, main?.label);
}
