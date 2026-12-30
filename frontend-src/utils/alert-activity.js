export function usesActivity(panel) {
  if (panel._activeTab === "overview") return true;
  return panel._activeTab === "history" && !panel._historyStatisticsOpen
    && Number(panel._historyConfig?.retention_limit ?? panel._history?.retention_limit ?? 100) !== 0;
}

export function usesLiveAlerts(panel) {
  return panel._activeTab === "overview" || (usesActivity(panel) && !panel._activityArchive);
}

// A revision can reach the history and live lists in either order. Prefer the
// final occurrence when both lists still contain the same activation.
export function activityIntervals(history, live, from, now, filter = "all") {
  const archived = new Set();
  const result = [];
  for (const row of [...history, ...live]) {
    if (row.status === "pending") continue;
    const start = Date.parse(row.activated);
    const resolved = row.status === "resolved";
    const end = resolved ? Date.parse(row.resolved) : Infinity;
    if (!Number.isFinite(start) || !(end >= start) || start > now) continue;
    const key = JSON.stringify([row.alertId, start]);
    if (resolved) archived.add(key);
    else if (row.alertId && archived.has(key)) continue;
    if (end <= from || (filter === "open" && resolved) || (filter === "resolved" && !resolved)) continue;
    result.push({ row, start, end });
  }
  return result.sort((a, b) => b.start - a.start);
}

// Sweep half-open intervals. Keep the actual time of each bucket's maximum
// so a brief incident is visible and clicking it returns the exact same count.
export function activityWave(intervals, from, now, size = 120) {
  const changes = new Map();
  for (const { start, end } of intervals) {
    const first = Math.max(start, from);
    changes.set(first, (changes.get(first) ?? 0) + 1);
    if (end <= now) changes.set(end, (changes.get(end) ?? 0) - 1);
  }
  const times = [...changes.keys()].sort((a, b) => a - b);
  let index = 0;
  let count = 0;
  let peak = { at: from, count: 0 };
  const bars = Array.from({ length: size }, (_, i) => {
    const left = from + Math.floor((now - from) * i / size);
    const right = from + Math.floor((now - from) * (i + 1) / size);
    while (times[index] <= left) count += changes.get(times[index++]);
    let bar = { at: left, count };
    while (times[index] < right || (i === size - 1 && times[index] === now)) {
      const at = times[index++];
      count += changes.get(at);
      if (count > bar.count) bar = { at, count };
    }
    if (bar.count > peak.count) peak = bar;
    return bar;
  });
  return { bars, peak };
}

export function activityGroups(intervals) {
  const groups = new Map();
  for (const entry of intervals) {
    const { row, start } = entry;
    const key = JSON.stringify([Math.floor(start / 1000), row.integration || row.id,
      row.alertType, row.ruleId || row.rule]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return [...groups.values()];
}

export function activityCardRows(rows, status, search, language) {
  const term = search?.trim().toLocaleLowerCase(language);
  return rows.filter((row) => (status ? row.status === status : row.status !== "acknowledged")
    && (!term || row.search.includes(term)));
}
