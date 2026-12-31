export function batteryPercent(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const percent = Number(value);
  return percent >= 0 && percent <= 100 ? percent : null;
}
