import { integrationEntityId } from "../utils/integration-entities.js";

export class AlertManagerApi {
  constructor(getHass) {
    this._getHass = getHass;
  }

  call(message) {
    return this._getHass().callWS(message);
  }

  setMonitoring(alerts, enabled) {
    return this._getHass().callService("switch", enabled ? "turn_on" : "turn_off", {
      entity_id: integrationEntityId(alerts, "switch.alert_manager_main_monitoring"),
    });
  }

  acknowledgeFor(alertId, duration) {
    return this.call({
      type: "alert_manager/alerts/acknowledgement/update",
      alert_ids: [alertId], acknowledged: true, duration,
    });
  }

  reevaluateAlert(alertId) {
    return this.call({ type: "alert_manager/alerts/reevaluate", alert_id: alertId });
  }

  exportEntities() {
    return this.call({ type: "alert_manager/coherence/entities/export" });
  }

  deletedEntities() {
    return this.call({ type: "alert_manager/coherence/deleted_entities/list" });
  }

  entityRenames() {
    return this.call({ type: "alert_manager/coherence/entity_renames/list" });
  }

  previewEntityReplacement(oldEntityId, newEntityId) {
    return this.call({
      type: "alert_manager/coherence/entity_replacement/preview",
      old_entity_id: oldEntityId, new_entity_id: newEntityId,
    });
  }

  previewCoherenceCorrections(scannedAt, rowIndices) {
    return this.call({
      type: "alert_manager/coherence/corrections/preview",
      scanned_at: scannedAt, row_indices: rowIndices,
    });
  }

  ignoreCoherenceEntity(entityId) {
    return this.call({
      type: "alert_manager/coherence/ignored_entities/add",
      entity_id: entityId,
    });
  }

  unignoreCoherenceEntity(entityId) {
    return this.call({
      type: "alert_manager/coherence/ignored_entities/remove",
      entity_id: entityId,
    });
  }

  scanCoherence({ afterCurrent = false } = {}) {
    return this.call({
      type: "alert_manager/coherence/scan",
      ...(afterCurrent ? { after_current: true } : {}),
    });
  }

  async applyEntityReplacement(previewId, occurrenceIds) {
    const message = { preview_id: previewId, occurrence_ids: occurrenceIds };
    const plan = await this.call({ type: "alert_manager/coherence/entity_replacement/prepare", ...message });
    const written = [];
    let applying = false;
    try {
      for (const update of plan.native_updates) {
        const path = `config/${update.domain}/config/${encodeURIComponent(update.key)}`;
        const current = await this._getHass().callApi("GET", path);
        if (!sameReplacementConfiguration(current, update.before)) {
          throw Object.assign(new Error("replacement_preview_stale"), { code: "replacement_preview_stale" });
        }
        written.push({ path, before: update.before, after: update.after });
        await this._getHass().callApi("POST", path, update.after);
      }
      applying = true;
      return await this.call({ type: "alert_manager/coherence/entity_replacement/apply", ...message });
    } catch (error) {
      const code = error?.code ?? error?.body?.code;
      if (applying && !String(code ?? "").startsWith("replacement_")) {
        // A lost reply may follow a committed backend batch. Keep native changes
        // aligned with it instead of rolling back only part of a successful apply.
        throw Object.assign(new Error("replacement_incomplete", { cause: error }), { code: "replacement_incomplete" });
      }
      const rollbackErrors = [];
      for (const update of written.reverse()) {
        try {
          const current = await this._getHass().callApi("GET", update.path);
          if (sameReplacementConfiguration(current, update.before)) continue;
          if (!sameReplacementConfiguration(current, update.after)) {
            throw new Error("replacement_preview_stale");
          }
          await this._getHass().callApi("POST", update.path, update.before);
        } catch (rollbackError) {
          rollbackErrors.push({ path: update.path, error: rollbackError });
        }
      }
      if (rollbackErrors.length) {
        throw Object.assign(new Error("replacement_rollback_failed", { cause: error }), {
          code: "replacement_rollback_failed", rollbackErrors,
        });
      }
      throw error;
    }
  }

  testRule(rule, ruleId = "") {
    return this.call({
      type: "alert_manager/rules/test",
      rule,
      ...(ruleId ? { rule_id: ruleId } : {}),
    });
  }
}

function sameReplacementConfiguration(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length
    && keys.every((key) => Object.hasOwn(right, key) && sameReplacementConfiguration(left[key], right[key]));
}
