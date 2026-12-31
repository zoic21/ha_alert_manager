function batteryPercent(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const percent = Number(value);
  return percent >= 0 && percent <= 100 ? percent : null;
}

// A saved alert may have a level but no recorded threshold.
export function batteryMeter(value, limit) {
  const level = batteryPercent(value);
  if (level === null) return null;
  const threshold = batteryPercent(limit);
  const marker = threshold === null ? "" : `;--threshold:${threshold}%`;
  return {
    level, threshold,
    markup: `<div class="am-meter am-battery${marker ? " has-threshold" : ""}" aria-hidden="true" style="--filled:${level}%${marker}"></div>`,
  };
}
