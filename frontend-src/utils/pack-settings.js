import { durationText } from "./formatting.js";

// Presentation-only counterpart of the backend field resolver; values are always
// validated and evaluated on the server. Missing fields remain missing in drafts.
export function inheritedPackSetting(draft, fieldId, targetId, kind, sourceId, entities = {}, devices = {}) {
  let value = draft[fieldId];
  let origin = "pack";
  const source = sourceId ? draft.source_packs?.[sourceId] : null;
  if (source?.[fieldId] != null && !(fieldId === "enabled" && value === false)) { value = source[fieldId]; origin = "source"; }
  const entity = kind === "entity_overrides" || kind === "rule";
  const deviceId = entity ? entities[targetId]?.device_id : targetId;
  const parentId = devices[deviceId]?.parent_device_id;
  const targets = [["device_overrides", parentId], ["device_overrides", deviceId]];
  if (entity) targets.push(["entity_overrides", targetId]);
  for (const [key, id] of targets) {
    if (!id) continue;
    for (const [scope, prefix] of [[draft, ""], [source, "source_"]]) {
      // Exclude the field currently edited: its inherited value is its parent.
      if (key === kind && id === targetId && scope === (sourceId ? source : draft)) continue;
      // The pack editor uses draft rows. Custom rules read saved maps directly.
      const rows = scope?.[key];
      const row = Array.isArray(rows) ? rows.find((item) => item.target_id === id) : rows?.[id];
      if (row && Object.hasOwn(row, fieldId) && !(fieldId === "enabled" && value === false)) { value = row[fieldId]; origin = `${prefix}${key === "device_overrides" ? "device" : "entity"}`; }
    }
  }
  return { value, origin };
}

export function instabilitySummary(pack, values, t, { kind, targetId, sourceId, hass } = {}) {
  const read = (key) => values[key] ?? inheritedPackSetting(
    pack, key, targetId, kind, sourceId, hass?.entities, hass?.devices,
  ).value;
  if (kind === "rule" && read("enabled") === false) return t("automatic.monitoring_disabled");
  const count = read("occurrences");
  const window = read("window");
  const recovery = read("recovery");
  if (!(count >= 2 && window > 0 && recovery > 0)) return "";
  return t("automatic.instability_summary", {
    count, window: durationText.call({ _t: t }, window), recovery: durationText.call({ _t: t }, recovery),
  });
}

export function ruleInstabilitySummary(rule, pack, hass, t) {
  if (!rule?.flapping_enabled || !pack?.enabled) return "";
  const values = {
    occurrences: rule.flapping_occurrences, window: rule.flapping_window, recovery: rule.flapping_recovery,
  };
  let summary;
  for (const targetId of rule.entity_ids?.length ? rule.entity_ids : [null]) {
    const current = instabilitySummary(pack, values, t, { kind: "rule", targetId, hass });
    if (summary !== undefined && current !== summary) return t("rules.instability_per_entity");
    summary = current;
  }
  return summary;
}
