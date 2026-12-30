import { automaticPackToDraft, automaticDraftToPack, hydrateConfigurationYaml, renderConfigurationYamlMenu, renderConfigurationYamlContent, validateConfigurationYaml } from "../components/configuration-yaml.js";
import { durationFieldValue, renderDurationControl } from "../components/duration-field.js";
import { alertAppearance, MAX_DURATION_SECONDS, MDI_PLUS } from "../utils/constants.js";
import { esc } from "../utils/escaping.js";
import { inheritedPackSetting, instabilitySummary } from "../utils/pack-settings.js";
import { durationText, entityDisplayName } from "../utils/formatting.js";
import { confirmConfigurationDiscard, renderConfigurationDrawer, renderConfigurationRemove, replaceConfigurationDrawer, revealAddedRow } from "../components/configuration-drawer.js";

const EXCEPTION_FIELDS = ["device_overrides", "entity_overrides"];
const exclusionField = (field) => field.id === "entity_overrides" && field.fields?.length === 1
  && field.fields[0].id === "enabled" && field.fields[0].options?.length === 1 && field.fields[0].options[0] === false;
const exclusionOnly = (pack) => (pack.config_fields ?? []).some(exclusionField);
const settingFields = (pack) => (pack.config_fields ?? []).filter((field) => ["number", "boolean", "text", "select", "config_entries"].includes(field.type));
// Sparse overrides also need the third choice, "inherit".
const usesPackSwitch = (field, sparse) => field.type === "boolean" && (!sparse || field.id === "enabled");
const sourceField = (pack) => (pack.config_fields ?? []).find((field) => field.id === "source_packs");
const exceptionCount = (settings) => EXCEPTION_FIELDS.reduce((count, key) => count + (settings?.[key]?.length ?? 0), 0);
const totalExceptions = (settings) => exceptionCount(settings) + Object.values(settings?.source_packs ?? {}).reduce((count, source) => count + exceptionCount(source), 0);
const scopeFor = (draft, sourceId) => sourceId ? draft.source_packs?.[sourceId] : draft;

// Target support is owned by the pack, including a selected flapping source.
function exceptionFields(pack, packs, sourceId = "") {
  const targetPack = packs.find((item) => item.id === sourceId) ?? pack;
  const targets = targetPack.exception_targets ?? ["device", "entity"];
  return (pack.config_fields ?? []).filter((field) => EXCEPTION_FIELDS.includes(field.id)
    && targets.includes(field.id.replace("_overrides", "")));
}

function automaticContext(panel) {
  return {
    availablePacks: panel._packs, config: panel._config, draft: panel._automaticMapDraft,
    configurationDrawer: panel._configurationDrawer, busy: panel._busy, recoveryActive: panel._configRecovery?.active,
    bottomSheetTag: panel._nativeBottomSheetTag(), hass: panel._hass,
    t: (key, replacements) => panel._t(key, replacements),
  };
}

function formatSetting(value, field, t) {
  if (field.type === "config_entries") return String(value?.length ?? 0);
  if (field.type === "boolean") return t(field.id === "enabled" ? value ? "automatic.monitoring_enabled" : "automatic.monitoring_disabled" : value ? "automatic.boolean_true" : "automatic.boolean_false");
  if (field.unit === "s") {
    if (value && value % 3600 === 0) return `${value / 3600} ${t("automatic.hours_short")}`;
    if (value && value % 60 === 0) return `${value / 60} ${t("automatic.minutes_short")}`;
  }
  return `${value ?? ""}${field.unit ? ` ${field.unit}` : ""}`;
}

// Keep storage and YAML in percentage points. Bind the input to the actual
// recovery level, using the inherited trigger threshold for sparse exceptions.
function batteryLevels(pack, row, kind, hass) {
  const read = (key) => row[key] ?? inheritedPackSetting(pack, key, row.target_id, kind, "", hass?.entities, hass?.devices).value;
  const threshold = read("threshold");
  const margin = read("hysteresis") ?? 0;
  // Avoid exposing floating-point noise for levels such as 14.9% + 0.3 points.
  const recovery = Math.min(100, Number((threshold + margin).toFixed(12)));
  return { threshold, recovery };
}

function batterySummary(levels, t) {
  if (!Number.isFinite(levels.threshold) || !(levels.recovery >= levels.threshold)) return "";
  return t(levels.recovery === levels.threshold ? "automatic.battery_above" : "automatic.battery_levels", levels);
}

function packSummary(id, pack, row, fields, t, { kind, sourceId, hass } = {}) {
  if (id === "flapping") return instabilitySummary(pack, row, t, { kind, sourceId, hass, targetId: row.target_id });
  const result = [];
  for (const field of fields) {
    if (field.id === "enabled" || (kind && row[field.id] == null)) continue;
    if (id === "battery" && ["threshold", "hysteresis"].includes(field.id)) {
      if (field.id === "threshold" || row.threshold == null) result.push(batterySummary(batteryLevels(pack, row, kind, hass), t));
      continue;
    }
    result.push(`${t(`automatic.fields.${field.translation_key}.label`)}: ${formatSetting(row[field.id], field, t)}`);
  }
  return result.join(" · ");
}

function automaticSummary(pack, settings, t, sourceId = "") {
  const duration = (value) => durationText.call({ _t: t }, value);
  const scope = scopeFor(settings, sourceId);
  if (!scope) return "";
  if (pack.id === "flapping") return instabilitySummary(settings, scope, t, { sourceId });
  const parts = [];
  if (pack.id === "battery") parts.push(batterySummary(batteryLevels(settings, settings), t));
  if (pack.id === "unavailable") parts.push(settings.device_threshold
    ? t("automatic.device_minimum", { percent: settings.device_threshold }) : t("automatic.per_entity"));
  if (pack.id === "execution_errors") parts.push(t(settings.failure_threshold === 1
    ? "automatic.first_failure" : "automatic.failures", { count: settings.failure_threshold }));
  if (pack.uses_delay !== false && Number.isFinite(settings.delay)) {
    if (settings.delay || !parts.length) parts.unshift(settings.delay
      ? t("automatic.after", { duration: duration(settings.delay) }) : t("automatic.immediate"));
  }
  if (pack.id === "integration_errors") parts.push(t("automatic.excluded_count", { count: settings.excluded_entries?.length ?? 0 }));
  if (pack.id === "backups") parts.push(settings.max_age
    ? t("automatic.backup_age", { duration: duration(settings.max_age) }) : t("automatic.auto_age"));
  if (pack.id === "system_health") parts.push(t("automatic.restart_after", { duration: duration(settings.restart_delay) }));
  return parts.filter(Boolean).join(" · ") || packSummary(pack.id, settings, settings, settingFields(pack), t);
}

function automaticRowText(pack, settings, t) {
  if (pack.available === false) return t("automatic.unavailable_pack");
  if (!settings.enabled) return t("automatic.monitoring_disabled");
  if (pack.id === "battery") {
    const levels = batteryLevels(settings, settings);
    return t(levels.threshold === levels.recovery ? "automatic.short_above" : "automatic.short_levels", levels);
  }
  if (pack.id === "flapping") return t("automatic.short_instability", {
    count: settings.occurrences, window: durationText.call({ _t: t }, settings.window),
  });
  return automaticSummary(pack, settings, t);
}

export function renderAutomatic(context) {
  const { availablePacks, draft, t, config, busy, recoveryActive } = context;
  return `<ha-card id="settings-section-automatic" outlined class="settings-list">
    <div id="automatic-form" class="automatic-grid">
    ${availablePacks.map((pack) => {
      const settings = config?.automatic?.[pack.id] ?? draft[pack.id];
      const name = t(`packs.${pack.translation_key || pack.id}.name`);
      const id = esc(pack.id);
      return `<section class="automatic-pack-row" data-pack-row="${id}" data-enabled="${Boolean(settings.enabled)}">
        <div class="settings-item" data-action="open-automatic-configuration" data-pack-id="${id}" role="button" tabindex="0" aria-label="${esc(t("settings.configure_aria", { name }))}" aria-describedby="summary-${id}" title="${esc(t("buttons.configuration", { count: totalExceptions(draft[pack.id]) }))}">
          <span class="am-symbol"><ha-icon aria-hidden="true" icon="${esc(alertAppearance(pack.id).icon)}"></ha-icon></span>
          <span class="am-identity"><strong>${esc(name)}</strong><small id="summary-${id}">${esc(automaticRowText(pack, settings, t))}</small></span>
          <ha-icon aria-hidden="true" icon="mdi:cog"></ha-icon>
        </div><ha-switch id="auto-${id}-enabled" data-monitor-switch="${id}" aria-label="${esc(t("automatic.aria_enable", { name }))}" ${settings.enabled ? "checked" : ""} ${busy || recoveryActive ? "disabled" : ""}></ha-switch>
      </section>`;
    }).join("")}</div></ha-card>${renderAutomaticConfigurationDrawer(context)}`;
}

export function refreshPackRow(panel, pack) {
  const row = panel.shadowRoot.querySelector(`[data-pack-row="${pack.id}"]`);
  if (!row) return;
  const settings = panel._config.automatic[pack.id];
  const t = (key, vars) => panel._t(key, vars);
  row.dataset.enabled = String(settings.enabled);
  row.querySelector("ha-switch").checked = settings.enabled;
  row.querySelector("small").textContent = automaticRowText(pack, settings, t);
  row.querySelector("[data-action]").title = t("buttons.configuration", { count: totalExceptions(panel._automaticMapDraft[pack.id]) });
}

export function renderAutomaticPanel() {
  this._ensureAutomaticDraft();
  return renderAutomatic(automaticContext(this));
}

// Resolve inheritance against the current draft once per render or input event.
// Index the rows by target without copying their values or filling sparse fields.
function indexedPack(draft, sourceId) {
  const index = (scope) => {
    const settings = { ...scope };
    for (const key of EXCEPTION_FIELDS) {
      settings[key] = Object.fromEntries((scope[key] ?? []).map((row) => [row.target_id, row]));
    }
    return settings;
  };
  const pack = index(draft);
  const source = draft.source_packs?.[sourceId];
  if (source) pack.source_packs = { [sourceId]: index(source) };
  return pack;
}

function targetWarning(pack, row, kind, config, hass, sourceId) {
  const entity = hass?.entities?.[row.target_id];
  const state = hass?.states?.[row.target_id];
  const device = hass?.devices?.[kind === "device_overrides" ? row.target_id : entity?.device_id];
  const parent = hass?.devices?.[device?.parent_device_id];
  if (!row.target_id) return null;
  if (kind === "device_overrides" ? !device : !entity && !state) return "automatic.orphan_target";
  const excluded = config?.excluded_labels ?? [];
  if ([...(entity?.labels ?? []), ...(device?.labels ?? []), ...(parent?.labels ?? [])].some((id) => excluded.includes(id))) return "automatic.blocked_label";
  if (config?.monitoring_enabled === false) return "automatic.blocked_global";
  if (config?.automatic?.[pack.id]?.enabled === false) return "automatic.blocked_source";
  if (pack.available === false || (sourceId && config?.automatic?.[sourceId]?.enabled === false)) return "automatic.blocked_source";
  const filter = pack.target_filter ?? {};
  if (kind === "entity_overrides" && filter.domain && ![].concat(filter.domain).includes(row.target_id.split(".")[0])) return "automatic.inapplicable_target";
  if (kind === "entity_overrides" && filter.device_class && state?.attributes?.device_class && ![].concat(filter.device_class).includes(state.attributes.device_class)) return "automatic.inapplicable_target";
  return null;
}

function renderSetting(field, value, id, attributes, t, sparse = false, disabled = false, levels) {
  if (levels && field.id === "hysteresis") {
    value = value == null ? "" : levels.recovery;
    field = { ...field, unit: "%", minimum: levels.threshold };
    attributes["data-battery-level"] = value;
    if (sparse) attributes.placeholder = levels.recovery;
  }
  if (levels && sparse && field.id === "threshold") attributes.placeholder = levels.threshold;
  if (disabled) attributes = { ...attributes, disabled: "" };
  const label = t(`automatic.fields.${field.translation_key}.label`);
  const help = !sparse && ["backup_check_offsite", "monitor_stopped_apps", "device_threshold"].includes(field.translation_key)
    ? `<small>${esc(t(`automatic.fields.${field.translation_key}.help`))}</small>` : "";
  const attrs = Object.entries(attributes).map(([key, value]) => `${key}="${esc(value)}"`).join(" ");
  if (usesPackSwitch(field, sparse)) {
    if (field.id === "enabled" && attributes["data-pack-setting"]) {
      const target = esc(t("automatic.monitor_target"));
      return `<ha-switch id="${id}" ${attrs} aria-label="${target}" title="${target}" ${value !== false ? "checked" : ""}></ha-switch>`;
    }
    return `<ha-switch id="${id}" ${attrs} ${(value ?? field.default) ? "checked" : ""}>
      <span class="field"><span class="field-label">${esc(label)}</span>${help}</span>
    </ha-switch>`;
  }
  const control = ["boolean", "select", "config_entries"].includes(field.type)
    ? `<ha-selector id="${id}" ${attrs} aria-label="${esc(label)}"></ha-selector>`
    : field.type === "text"
      ? `<ha-input id="${id}" type="text" value="${esc(value ?? "")}" ${attrs} aria-label="${esc(label)}"></ha-input>`
    : field.unit === "s"
      ? renderDurationControl(id, label, value ?? "", field.minimum ?? 0, field.maximum ?? MAX_DURATION_SECONDS, { attributes, required: !sparse })
      : `<ha-input id="${id}" type="number" value="${esc(value ?? "")}" min="${field.minimum ?? -1000000000}" max="${field.maximum ?? 1000000000}" step="${field.step ?? "any"}" ${attrs} ${!sparse ? "required" : ""} aria-label="${esc(label)}">${field.unit ? `<span slot="end">${esc(field.unit)}</span>` : ""}</ha-input>`;
  return `<div class="field pack-setting-field"><span class="field-label">${esc(label)}</span>${control}${help}</div>`;
}

function exceptionSettings(field, row) {
  return field.fields.filter((setting) => !setting.entity_domains || field.id !== "entity_overrides"
    || !row.target_id || setting.entity_domains.includes(row.target_id.split(".")[0]));
}

function exceptionSummary(packId, pack, row, field, blocked, t, sourceId, hass) {
  if (row.enabled === false || blocked) return t("automatic.monitoring_disabled");
  const summary = packSummary(packId, pack, row, exceptionSettings(field, row), t, { kind: field.id, sourceId, hass });
  return [t("automatic.monitoring_enabled"), summary].filter(Boolean).join(" · ");
}

export function renderPackField(pack, field, config, context) {
  const { draft, configurationDrawer, hass, t } = context;
  const sourceId = configurationDrawer?.sourceId ?? "";
  const scope = scopeFor(draft[pack.id], sourceId);
  if (!EXCEPTION_FIELDS.includes(field.id)) return "";
  const rows = scope?.[field.id] ?? [];
  if (exclusionField(field)) return `<section class="field full"><span class="field-label">${esc(t(`automatic.fields.${field.translation_key}.label`))} (${rows.length})</span><ha-selector id="auto-${pack.id}-${field.id}-exclusions" aria-label="${esc(t(`automatic.fields.${field.translation_key}.label`))}"></ha-selector><small>${esc(t(`automatic.fields.${field.translation_key}.help`))}</small></section>`;
  return `<section class="field full pack-map-field"><div class="configuration-section-heading"><span class="field-label">${esc(t(`automatic.fields.${field.translation_key}.label`))} (${rows.length})</span><ha-button appearance="plain" data-action="add-pack-map-row" data-pack-id="${pack.id}" data-field-id="${field.id}"><ha-svg-icon slot="start" path="${MDI_PLUS}"></ha-svg-icon>${esc(t("buttons.add"))}</ha-button></div>
    ${rows.length ? rows.map((row, index) => {
      const parent = inheritedPackSetting(config, "enabled", row.target_id, field.id, sourceId, hass?.entities, hass?.devices);
      const parentBlocked = parent.value === false;
      const warning = (parentBlocked ? parent.origin.includes("device") ? "automatic.blocked_device" : "automatic.blocked_source" : null) ?? targetWarning(sourceId ? context.availablePacks.find((item) => item.id === sourceId) ?? pack : pack, row, field.id, { ...context.config, automatic: draft }, hass, sourceId);
      const blocked = parentBlocked || ["automatic.blocked_source", "automatic.blocked_global", "automatic.blocked_label"].includes(warning);
      const device = hass?.devices?.[row.target_id];
      const name = field.id === "device_overrides" ? device?.name_by_user || device?.name
        : entityDisplayName(hass, row.target_id);
      const title = name || row.target_id || t("automatic.new_exception");
      const expanded = configurationDrawer?.expandedExceptions?.has(row) ?? !row.target_id;
      const settings = exceptionSettings(field, row);
      const levels = pack.id === "battery" ? batteryLevels(config, row, field.id, hass) : undefined;
      const summary = exceptionSummary(pack.id, config, row, field, blocked, t, sourceId, hass);
      const renderField = (setting) => renderSetting(setting, row[setting.id], `auto-${pack.id}-${field.id}-${index}-${setting.id}`, { "data-pack-setting": pack.id, "data-pack-field": field.id, "data-pack-index": index, "data-setting-id": setting.id }, t, true, blocked || (setting.id !== "enabled" && row.enabled === false), levels);
      return `<div class="pack-map-row automatic-exception" data-exception-index="${index}">
        <ha-expansion-panel left-chevron data-pack-exception="${field.id}" data-pack-index="${index}" header="${esc(title)}" secondary="${esc(summary)}" ${expanded ? "expanded" : ""}>
          <div slot="header" class="automatic-exception-header"><div>${esc(title)}</div><div class="automatic-exception-summary">${esc(summary)}</div></div>
          <div slot="icons" class="automatic-exception-actions">
            ${settings.filter((setting) => setting.id === "enabled").map(renderField).join("")}
            ${renderConfigurationRemove(t("buttons.remove"), "remove-pack-map-row", { "data-pack-id": pack.id, "data-field-id": field.id, "data-index": index })}
          </div>
          <div class="automatic-exception-content">
            <div class="automatic-exception-target"><ha-selector id="auto-${pack.id}-${field.id}-target-${index}"></ha-selector></div>
            ${warning ? `<ha-alert alert-type="info">${esc(t(warning))}</ha-alert>` : ""}
            <div class="pack-settings-values" ${row.enabled === false || blocked ? "hidden" : ""}>${settings.filter((setting) => setting.id !== "enabled").map(renderField).join("")}</div>
          </div>
        </ha-expansion-panel>
      </div>`;
    }).join("") : `<small>${esc(t("automatic.no_exceptions"))}</small>`}</section>`;
}

export function renderAutomaticConfigurationDrawer(context) {
  const { availablePacks, draft, configurationDrawer: drawer, busy, bottomSheetTag, t } = context;
  if (drawer?.kind !== "automatic") return "";
  const pack = availablePacks.find((pack) => pack.id === drawer.id);
  if (!pack) return "";
  const settings = draft[pack.id];
  const sourceId = drawer.sourceId ?? "";
  const scope = scopeFor(settings, sourceId);
  const exceptions = exceptionFields(pack, availablePacks, sourceId);
  const fields = [...(pack.uses_delay === false ? [] : [{ id: "delay", type: "number", translation_key: "trigger_delay", unit: "s", minimum: 0 }]), ...settingFields(pack)];
  // Keep the side-by-side inputs together before the full-width switches.
  if (!sourceId) fields.sort((a, b) => Number(a.type === "boolean") - Number(b.type === "boolean"));
  const title = t(`packs.${pack.translation_key || pack.id}.name`);
  const levels = pack.id === "battery" ? batteryLevels(settings, settings) : undefined;
  const summary = automaticSummary(pack, settings, t, sourceId);
  const config = indexedPack(settings, sourceId);
  const renderDefault = (field) => renderSetting(field, scope[field.id], `auto-${pack.id}-${field.id}`, { "data-pack-default": pack.id, "data-setting-id": field.id }, t, Boolean(sourceId), false, levels);
  const content = `<div class="fields configuration-drawer-fields automatic-configuration-fields">
    <div class="full" role="status" data-pack-summary>${esc(summary)}</div>
    ${sourceField(pack) ? `<div class="field full"><span class="field-label">${esc(t("automatic.source_context"))}</span><ha-selector id="auto-${pack.id}-source-context"></ha-selector></div>` : ""}
    ${sourceId ? `<div class="field full switch-field-row"><span class="field-label">${esc(t("automatic.source_enabled"))}</span><ha-switch id="auto-${pack.id}-source-enabled" aria-label="${esc(t("automatic.source_enabled"))}" ${scope && scope.enabled !== false ? "checked" : ""}></ha-switch></div>` : `<div class="field full"><span class="field-label">${esc(t("automatic.labels"))}</span><ha-selector id="auto-${pack.id}-labels"></ha-selector></div>`}
    ${scope ? `<div class="automatic-pack-settings">${fields.map(renderDefault).join("")}</div>`
      + exceptions.map((field) => renderPackField(pack, field, config, context)).join("") : ""}
    ${pack.id === "system_health" ? `<section class="full automatic-pack-help">
      <h3 class="field-label">${esc(t("automatic.system_health_help.title"))}</h3>
      <ul>
        <li>${esc(t("automatic.system_health_help.storage"))}</li>
        <li>${esc(t("automatic.system_health_help.system"))}</li>
        <li>${esc(t("automatic.system_health_help.apps"))}</li>
      </ul>
    </section>` : ""}
  </div>`;
  return renderConfigurationDrawer({ resizeLabel: t("rules.aria_resize"), title, ariaLabel: t("automatic.close_configuration_aria", { name: title }), headerAction: renderConfigurationYamlMenu(drawer, t), content: renderConfigurationYamlContent(drawer, content, t), saveAction: "save-automatic", saveInHeader: true, saveLabel: t("buttons.save"), busy, bottomSheetTag });
}

export function ensureAutomaticDraft() {
  if (this._automaticMapDraft || !this._config) return;
  this._automaticMapDraft = Object.fromEntries(this._packs.map((pack) => [pack.id, automaticPackToDraft(pack, this._config.automatic[pack.id])]));
}
export function resetAutomaticDraft() { this._automaticMapDraft = null; this._ensureAutomaticDraft(); }

function captureBatteryLevel(input, row, pack, hass) {
  const kind = input.dataset.packField;
  const { threshold, recovery } = batteryLevels(pack, row, kind, hass);
  if (!Number.isFinite(threshold)) return;
  const raw = String(input.value ?? "");
  // An unchanged field may represent a capped margin, or an inherited setting.
  // Never replace either with an explicit override when editing another field.
  if (raw !== input.dataset.batteryLevel) {
    if (raw !== "") row.hysteresis = Number((Number(raw) - threshold).toFixed(12));
    else if (kind) delete row.hysteresis;
    else row.hysteresis = null;
  } else if (raw && Number(input.min) !== threshold) {
    input.value = String(recovery);
  }
  input.min = threshold;
  if (kind && row.threshold == null) {
    const trigger = input.closest?.(".pack-settings-values")?.querySelector?.('[data-setting-id="threshold"]');
    if (trigger) trigger.placeholder = String(threshold);
  }
  if (kind && !raw) {
    input.placeholder = String(input.dataset.batteryLevel ? batteryLevels(pack, row, kind, hass).recovery : recovery);
  }
  input.dataset.batteryLevel = String(input.value ?? "");
}

export function captureAutomaticMapValues() {
  if (!this._automaticMapDraft || this._configurationDrawer?.mode === "yaml") return;
  const sourceId = this._configurationDrawer?.sourceId ?? "";
  let defaultRecovery;
  const recoveryFields = [];
  this.shadowRoot.querySelectorAll("[data-pack-setting], [data-pack-default]").forEach((input) => {
    if (input.disabled || input.hasAttribute?.("disabled")) return;
    if (input.tagName?.toLowerCase() === "ha-switch") return;
    if (input.tagName?.toLowerCase() === "ha-selector" && input.dataset.durationValue === undefined) return;
    const scope = scopeFor(this._automaticMapDraft[input.dataset.packSetting ?? input.dataset.packDefault], sourceId);
    const row = input.dataset.packField ? scope?.[input.dataset.packField]?.[Number(input.dataset.packIndex)] : scope;
    if (!row) return;
    if (input.dataset.batteryLevel !== undefined) {
      if (input.dataset.packField) recoveryFields.push({ input, row });
      else defaultRecovery = input;
      return;
    }
    const value = durationFieldValue(input);
    if (value === "" && input.dataset.packDefault && !sourceId) row[input.dataset.settingId] = null;
    else if (value === "") delete row[input.dataset.settingId];
    else row[input.dataset.settingId] = input.type === "text" ? value : Number(value);
  });
  // Read every trigger threshold before converting recovery levels back to margins.
  const id = this._configurationDrawer?.id ?? defaultRecovery?.dataset.packDefault;
  const draft = this._automaticMapDraft[id];
  if (!draft) return;
  if (defaultRecovery) captureBatteryLevel(defaultRecovery, draft, draft, this._hass);
  const pack = id === "battery" || id === "flapping" ? indexedPack(draft, sourceId) : null;
  for (const { input, row } of recoveryFields) captureBatteryLevel(input, row, pack, this._hass);
  const summary = this.shadowRoot.querySelector?.("[data-pack-summary]");
  if (!summary) return;
  const t = (key, vars) => this._t(key, vars);
  const metadata = this._packs?.find((item) => item.id === id) ?? { id };
  const text = automaticSummary(metadata, draft, t, sourceId);
  if (summary.textContent !== text) summary.textContent = text;
  if (!pack) return;
  // Parent edits can also change the effective settings of collapsed exceptions.
  for (const expansion of this.shadowRoot.querySelectorAll("[data-pack-exception]")) {
    expansion._refreshSummary?.(pack);
  }
}
export function captureAutomaticConfigurationValues() {
  this._ensureAutomaticDraft();
  if (this._configurationDrawer?.mode === "yaml") return;
  captureAutomaticMapValues.call(this);
  for (const pack of this._packs) {
    const draft = this._automaticMapDraft[pack.id];
    const scope = scopeFor(draft, this._configurationDrawer?.id === pack.id ? this._configurationDrawer.sourceId : "");
    for (const field of [{ id: "delay", type: "number" }, ...settingFields(pack)]) {
      if (!["number", "text"].includes(field.type)) continue;
      const input = this.shadowRoot.querySelector(`#auto-${pack.id}-${field.id}`);
      if (!input || !scope || input.dataset?.batteryLevel !== undefined) continue;
      const value = durationFieldValue(input);
      if (value === "" && this._configurationDrawer?.sourceId) delete scope[field.id];
      else scope[field.id] = field.type === "text" ? value : value === "" ? null : Number(value);
    }
  }
}

export function collectAutomaticChanges(allPacks = false) {
  captureAutomaticConfigurationValues.call(this);
  try {
    const activePack = !allPacks && this._configurationDrawer?.kind === "automatic" ? this._configurationDrawer.id : null;
    return { automatic: Object.fromEntries(this._packs.filter((pack) => !activePack || pack.id === activePack).map((pack) => [pack.id, automaticDraftToPack(pack, this._automaticMapDraft[pack.id])])) };
  } catch (_error) {
    this._notice = { kind: "error", text: this._t("settings.yaml_rows_invalid") };
    this._refreshUiState();
    return false;
  }
}

export async function saveAutomatic() {
  if (!await validateConfigurationYaml(this)) return false;
  const changes = collectAutomaticChanges.call(this);
  if (!changes) return false;
  const drawer = this._configurationDrawer;
  const pack = this._packs.find((item) => item.id === drawer?.id);
  const original = pack && JSON.stringify(this._automaticMapDraft[pack.id]);
  const yaml = drawer?.yaml;
  const config = await this._call({ type: "alert_manager/config/update", config: changes }, this._t("success.automatic_saved"));
  if (!config || this._readOnly) return false;
  this._config = config;
  if (pack) {
    // Keep the editor, focus and expanded exceptions intact. Edits made while
    // the request was in flight must still count as unsaved.
    drawer.original = original;
    if (drawer.mode === "yaml") drawer.yamlOriginal = yaml;
    refreshPackRow(this, pack);
    this._refreshUiState();
  } else {
    this._resetAutomaticDraft();
    this._render();
  }
  this._rememberPanelState();
  return true;
}

export function refreshAutomaticConfigurationDrawer(revealSelector) {
  if (!this.shadowRoot?.querySelector?.("#automatic-form")) { this._render(); return; }
  replaceConfigurationDrawer(this.shadowRoot, renderAutomaticConfigurationDrawer(automaticContext(this)), revealSelector);
  this._hydrateSelectors(); this._decorateActionIcons(); this._refreshUiState();
}
export function updateAutomaticConfigurationCount() { /* Counts refresh with the saved page. */ }

function hydratePackChoice(panel, id, field, values, sparse) {
  if (field.type === "config_entries") {
    const current = values[field.id] ?? [];
    const options = [...(field.options ?? [])];
    const available = new Set(options.map((option) => option.value));
    // Keep an excluded entry removable after it was disabled or deleted.
    for (const value of current) if (!available.has(value)) options.push({ value, label: value });
    panel._configureSelector(id, { select: { mode: "dropdown", multiple: true, options } }, current, (selected) => {
      captureAutomaticMapValues.call(panel);
      values[field.id] = [...new Set(panel._multipleSelectorValue(selected, values[field.id] ?? []))];
      captureAutomaticMapValues.call(panel);
    });
    return;
  }
  if (usesPackSwitch(field, sparse)) {
    const control = panel.shadowRoot.querySelector(`#${id}`);
    if (control) control.onchange = () => {
      if (control.disabled || control.hasAttribute?.("disabled")) return;
      captureAutomaticMapValues.call(panel);
      values[field.id] = control.checked;
      if (field.id === "enabled") refreshAutomaticConfigurationDrawer.call(panel);
    };
    return;
  }
  const boolean = field.type === "boolean";
  const options = boolean
    ? [{ value: "enabled", label: panel._t("automatic.boolean_true") }, { value: "disabled", label: panel._t("automatic.boolean_false") }]
    : (field.options ?? []).map((value) => ({ value: JSON.stringify(value), label: value }));
  if (sparse) options.unshift({ value: "inherit", label: panel._t("automatic.inherit") });
  const value = values[field.id] == null ? sparse ? "inherit" : "" : boolean ? values[field.id] ? "enabled" : "disabled" : JSON.stringify(values[field.id]);
  panel._configureSelector(id, { select: { mode: "dropdown", options } }, value, (selected) => {
    captureAutomaticMapValues.call(panel);
    if (selected == null || (sparse && ["", "inherit"].includes(selected))) delete values[field.id];
    else values[field.id] = boolean ? selected === "enabled" : JSON.parse(selected);
  });
}

export function hydrateAutomaticControls() {
  hydrateConfigurationYaml(this);
  this._ensureAutomaticDraft();
  const drawer = this._configurationDrawer;
  for (const pack of this._packs) {
    const draft = this._automaticMapDraft[pack.id];
    if (drawer?.kind !== "automatic" || drawer.id !== pack.id || drawer.mode === "yaml") continue;
    const scope = scopeFor(draft, drawer.sourceId);
    this._configureSelector(`auto-${pack.id}-labels`, { label: { multiple: true } }, draft.label_ids, (value) => { draft.label_ids = this._multipleSelectorValue(value, draft.label_ids); });
    this._configureSelector(`auto-${pack.id}-source-context`, { select: { mode: "dropdown", options: [{ value: "all_sources", label: this._t("automatic.all_sources") }, ...this._packs.filter((source) => source.id !== pack.id && source.state_based !== false).map((source) => ({ value: source.id, label: this._t(`packs.${source.translation_key || source.id}.name`) }))] } }, drawer.sourceId || "all_sources", (value) => { captureAutomaticMapValues.call(this); drawer.sourceId = value === "all_sources" ? "" : value; refreshAutomaticConfigurationDrawer.call(this); });
    const sourceEnabled = this.shadowRoot.querySelector(`#auto-${pack.id}-source-enabled`);
    if (sourceEnabled) sourceEnabled.onchange = () => {
      captureAutomaticMapValues.call(this);
      draft.source_packs[drawer.sourceId] ??= { device_overrides: [], entity_overrides: [] };
      draft.source_packs[drawer.sourceId].enabled = sourceEnabled.checked;
      refreshAutomaticConfigurationDrawer.call(this);
    };
    if (scope) {
      for (const setting of settingFields(pack).filter((setting) => ["boolean", "select", "config_entries"].includes(setting.type))) {
        hydratePackChoice(this, `auto-${pack.id}-${setting.id}`, setting, scope, Boolean(drawer.sourceId));
      }
    }
    for (const field of exceptionFields(pack, this._packs, drawer.sourceId)) {
      if (exclusionField(field)) {
        this._configureSelector(`auto-${pack.id}-${field.id}-exclusions`, { entity: { multiple: true, filter: pack.target_filter ?? {} } }, (scope?.[field.id] ?? []).map((row) => row.target_id), (value) => {
          captureAutomaticMapValues.call(this);
          scope[field.id] = this._multipleSelectorValue(value, (scope[field.id] ?? []).map((row) => row.target_id)).map((target_id) => ({ target_id, enabled: false }));
          refreshAutomaticConfigurationDrawer.call(this);
        });
        continue;
      }
      (scope?.[field.id] ?? []).forEach((row, index) => {
        const expansion = this.shadowRoot.querySelector(`[data-pack-exception="${field.id}"][data-pack-index="${index}"]`);
        if (expansion) {
          const remove = expansion.querySelector('[data-action="remove-pack-map-row"]');
          if (remove) {
            // Keep the delegated delete action, but do not toggle the summary.
            remove.onclick = (event) => event.preventDefault();
            remove.onkeydown = (event) => event.stopPropagation();
          }
          const monitoring = expansion.querySelector("ha-switch[data-pack-setting]");
          if (monitoring) {
            monitoring.onclick = (event) => event.stopPropagation();
            monitoring.onkeydown = (event) => event.stopPropagation();
          }
          drawer.expandedExceptions ??= new WeakSet();
          if (expansion.expanded || expansion.hasAttribute("expanded")) drawer.expandedExceptions.add(row);
          if (expansion._automaticExpansionHandler) expansion.removeEventListener("expanded-changed", expansion._automaticExpansionHandler);
          expansion._refreshSummary = (settings) => {
            const text = exceptionSummary(pack.id, settings, row, field, monitoring?.disabled, (key, vars) => this._t(key, vars), drawer.sourceId, this._hass);
            if (expansion.secondary === text) return;
            expansion.secondary = text;
            const summary = expansion.querySelector(".automatic-exception-summary");
            if (summary) summary.textContent = text;
          };
          expansion._automaticExpansionHandler = (event) => {
            if (event.target !== expansion) return;
            if (event.detail.expanded) drawer.expandedExceptions.add(row);
            else {
              drawer.expandedExceptions.delete(row);
              captureAutomaticMapValues.call(this);
              expansion._refreshSummary(draft);
            }
          };
          expansion.addEventListener("expanded-changed", expansion._automaticExpansionHandler);
        }
        const filterPack = this._packs.find((source) => source.id === drawer.sourceId) ?? pack;
        const filter = filterPack.target_filter ?? {};
        this._configureSelector(`auto-${pack.id}-${field.id}-target-${index}`, field.id === "entity_overrides" ? { entity: Object.keys(filter).length ? { filter } : {} } : { device: Object.keys(filter).length ? { entity: filter } : {} }, row.target_id, (value) => { captureAutomaticMapValues.call(this); row.target_id = typeof value === "string" ? value : ""; refreshAutomaticConfigurationDrawer.call(this); });
        for (const setting of field.fields.filter((setting) => ["boolean", "select"].includes(setting.type))) {
          hydratePackChoice(this, `auto-${pack.id}-${field.id}-${index}-${setting.id}`, setting, row, true);
        }
      });
    }
  }
}

export async function handleAutomaticAction(action, button) {
  if (this._readOnly) return false;
  if (action === "save-automatic") {
    if (this._configRecovery?.active) return true;
    const form = this.shadowRoot.querySelector("#automatic-form");
    if (form && this._reportFormValidity(form) && !this._busy) await this._saveAutomatic();
    return true;
  }
  if (action === "open-automatic-configuration") {
    if (this._busy) return true;
    this._ensureAutomaticDraft(); captureAutomaticConfigurationValues.call(this);
    const id = button.dataset.packId;
    if (!this._packs.some((pack) => pack.id === id)) return true;
    this._configurationDrawer = { kind: "automatic", id, fieldId: "pack", sourceId: button.dataset.sourceId ?? "", original: JSON.stringify(this._automaticMapDraft[id]) };
    // A contextual target is a draft only; opening never calls the save API.
    if (button.dataset.entityId && !exclusionOnly(this._packs.find((pack) => pack.id === id))) {
      const draft = this._automaticMapDraft[id];
      const sourceId = this._configurationDrawer.sourceId;
      if (sourceId) draft.source_packs[sourceId] ??= { device_overrides: [], entity_overrides: [] };
      const scope = scopeFor(draft, sourceId);
      scope.entity_overrides ??= [];
      let row = scope.entity_overrides.find((row) => row.target_id === button.dataset.entityId);
      if (!row) { row = { target_id: button.dataset.entityId }; scope.entity_overrides.push(row); }
      this._configurationDrawer.expandedExceptions = new WeakSet([row]);
    }
    refreshAutomaticConfigurationDrawer.call(this); return true;
  }
  if (action === "close-configuration-drawer" && this._configurationDrawer?.kind === "automatic") {
    if (this._busy) return true;
    const { id, original } = this._configurationDrawer;
    captureAutomaticConfigurationValues.call(this);
    if (!await confirmConfigurationDiscard(this, this._automaticMapDraft[id], original)) return true;
    this._automaticMapDraft[id] = JSON.parse(original);
    this._configurationDrawer = null; this._render(); return true;
  }
  if (!["add-pack-map-row", "remove-pack-map-row"].includes(action)) return false;
  captureAutomaticConfigurationValues.call(this);
  const scope = scopeFor(this._automaticMapDraft[button.dataset.packId], this._configurationDrawer?.sourceId);
  if (!scope || !EXCEPTION_FIELDS.includes(button.dataset.fieldId)) return true;
  const rows = scope[button.dataset.fieldId] ??= [];
  const index = Number(button.dataset.index);
  if (action === "add-pack-map-row") {
    const row = { target_id: "" };
    rows.push(row);
    if (this._configurationDrawer) {
      this._configurationDrawer.expandedExceptions ??= new WeakSet();
      this._configurationDrawer.expandedExceptions.add(row);
    }
  } else if (action === "remove-pack-map-row") rows.splice(index, 1);
  refreshAutomaticConfigurationDrawer.call(this);
  if (action === "add-pack-map-row") revealAddedRow(this.shadowRoot.querySelector(".configuration-drawer"), `[data-pack-exception="${button.dataset.fieldId}"][data-pack-index="${rows.length - 1}"]`);
  return true;
}
