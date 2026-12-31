import { hydrateConfigurationYaml, renderConfigurationYamlMenu, renderConfigurationYamlContent, validateConfigurationYaml } from "../components/configuration-yaml.js";
import { durationFieldValue, renderDurationControl } from "../components/duration-field.js";
import {
  ALERT_MANAGER_ENTITY_IDS,
  MAX_DURATION_SECONDS,
  MDI_DOWNLOAD,
  MDI_PLUS,
  MDI_UPLOAD,
} from "../utils/constants.js";
import { esc } from "../utils/escaping.js";
import { integrationEntityId } from "../utils/integration-entities.js";
import { liveSignature } from "../components/alert-signature.js";
import { activityIcon } from "./alert-activity.js";
import { refreshPackRow } from "./automatic.js";
import { downloadTextPayload, renderConfigBackups } from "../components/config-backups.js";
import {
  confirmConfigurationDiscard,
  settingsDrawerValue,
  renderConfigurationDrawer,
  renderConfigurationRemove,
  replaceConfigurationDrawer,
  revealAddedRow,
} from "../components/configuration-drawer.js";
import {
  cloneNotificationProfile,
  hydrateNotificationProfileControls,
  renderNotificationProfileDrawer,
  renderNotificationProfiles,
  updateNotificationProfileUsage,
} from "../components/notification-profiles.js";

const SETTINGS_TITLES = {
  general: "settings.preferences", coherence: "settings.coherence_settings",
  notifications: "notifications.batch_delay", transfer: "settings.backups", diagnostics: "statistics.title",
};

function monitoringStatus(config, monitoring, recoveryActive) {
  return {
    monitoring: Boolean(monitoring), recoveryActive: Boolean(recoveryActive),
    count: Object.values(config.automatic ?? {}).filter((pack) => pack.enabled).length,
    rules: config.rules?.length ?? 0,
  };
}

function settingsBanner({ count, rules, monitoring, recoveryActive }, t) {
  const enabled = monitoring && !recoveryActive;
  return `<div class="am-primary"><span class="am-symbol">${activityIcon(enabled ? "radar" : "pause-circle-outline")}</span>
    <div><strong>${esc(t(recoveryActive ? "settings.recovery" : enabled ? "settings.monitoring_on" : "settings.monitoring_off"))}</strong>
      <small>${esc(t(count === 1 ? "settings.pack_one" : "settings.packs", { count }))} · ${esc(t(rules === 1 ? "rules.count_one" : "rules.count_many", { count: rules }))}</small>
    </div></div>${liveSignature(enabled)}`;
}

function maintenanceItems({ config, t }) {
  const count = config.coherence_ignored_entity_references?.length ?? 0;
  const schedule = t(`settings.coherence_schedules.${config.coherence_schedule ?? "none"}`);
  const summary = count ? `${schedule} · ${t(count === 1 ? "settings.ignored_one" : "settings.ignored", { count })}` : schedule;
  return [
    ["coherence", "check-decagram-outline", summary],
    ["transfer", "database-outline", t("settings.transfer_summary")],
    ["diagnostics", "speedometer", t("settings.diagnostics_summary")],
  ].map(([id, icon, description]) => `<div class="settings-item" role="button" tabindex="0" data-action="open-settings-configuration" data-configuration-id="${id}">
    <span class="am-symbol">${activityIcon(icon)}</span>
    <span class="am-identity"><strong>${esc(t(SETTINGS_TITLES[id]))}</strong><small>${esc(description)}</small></span>
    ${activityIcon("chevron-right")}</div>`).join("");
}

const SETTINGS_GROUPS = { automatic: "settings.short_packs", notifications: "notifications.title", maintenance: "settings.maintenance" };

export function renderSettings(context) {
  const { config, settingsDraft, notificationUsage, labels, automaticMarkup = "", busy, t, section = "automatic" } = context;
  const profiles = settingsDraft.notification_profiles ?? [];
  const status = monitoringStatus(config, context.monitoring, context.recoveryActive);
  const general = esc(t(SETTINGS_TITLES.general));
  const batch = esc(t(SETTINGS_TITLES.notifications));
  const count = (value) => `<span class="settings-count">${value}</span>`;
  return `<div class="am-activity settings-page" data-section="${esc(section)}">
    <ha-card outlined class="am-banner settings-banner">
      <div data-settings-status="${esc(JSON.stringify(status))}">${settingsBanner(status, t)}</div>
      <ha-button type="button" appearance="plain" data-action="open-settings-configuration" data-configuration-id="general" title="${general}" aria-label="${general}">${activityIcon("tune", "start")}<span>${general}</span></ha-button>
    </ha-card>
    <div class="settings-tabs" role="group" aria-label="${esc(t("tabs.settings"))}">
      ${Object.entries(SETTINGS_GROUPS).map(([id, key]) => `<ha-button type="button" appearance="plain" data-action="settings-section" data-section-id="${id}" aria-pressed="${section === id}">${esc(t(key))}</ha-button>`).join("")}
    </div>
    <div class="settings-columns">
      <section data-settings-section="automatic">
        <div class="settings-heading"><h2>${esc(t("tabs.automatic"))}</h2>${count(Object.keys(config.automatic ?? {}).length)}</div>
        ${automaticMarkup}
      </section>
      <div class="settings-secondary">
        <section data-settings-section="notifications">
          <div class="settings-heading"><h2>${esc(t("notifications.title"))}</h2>${count(profiles.length)}
            <ha-icon-button data-action="open-settings-configuration" data-configuration-id="notifications" title="${batch}" aria-label="${batch}">${activityIcon("timer-outline")}</ha-icon-button>
          </div>
          ${renderNotificationProfiles({ profiles, usage: notificationUsage, labels, busy, t })}
        </section>
        <section data-settings-section="maintenance">
          <div class="settings-heading"><h2>${esc(t("settings.maintenance"))}</h2></div>
          <ha-card outlined class="settings-list maintenance-list">${maintenanceItems(context)}</ha-card>
        </section>
      </div>
    </div>
  </div>${renderSettingsConfigurationDrawer(context)}`;
}

export function formatStatisticsTime(milliseconds) {
  if (milliseconds === 0) return "0 ms";
  if (milliseconds < 1) return `${(milliseconds * 1000).toFixed(2)} µs`;
  if (milliseconds < 1000) return `${milliseconds.toFixed(2)} ms`;
  return `${(milliseconds / 1000).toFixed(2)} s`;
}

export function formatStorageSize(bytes, t) {
  if (!Number.isFinite(bytes) || bytes < 0) return t("statistics.disk_unavailable");
  const units = ["bytes", "kibibytes", "mebibytes", "gibibytes"];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(unit === 0 ? 0 : 2)} ${t(`statistics.disk_units.${units[unit]}`)}`;
}

export function renderRuntimeStatistics({ statistics, date, t }) {
  const title = `<h2>${esc(t("statistics.title"))}</h2>`;
  if (!statistics) return title;
  const metrics = [
    "evaluation_count", "evaluation_average_ms", "evaluation_max_ms", "evaluation_total_ms",
    "pending", "activations", "acknowledgments", "resolutions", "notifications",
    "periodic_recoveries",
  ];
  return `${title}<small>${esc(t("statistics.scope"))}</small>
    <dl class="statistics-grid">${metrics.map((key) => {
      const value = statistics[key] ?? 0;
      return `<div><dt>${esc(t(`statistics.${key}`))}</dt><dd>${esc(key.endsWith("_ms") ? formatStatisticsTime(value) : value)}</dd></div>`;
    }).join("")}</dl>
    <small>${esc(t("statistics.period", { start: date(statistics.observed_from), end: date(statistics.observed_until) }))}</small>
    <small>${esc(t("statistics.window"))}</small>
    ${statistics.disk_usage ? `<dl class="statistics-grid"><div><dt>${esc(t("statistics.disk_usage"))}</dt><dd>${esc(formatStorageSize(statistics.disk_usage.bytes, t))}</dd></div></dl>
      <small>${esc(t("statistics.disk_help"))}</small>
      ${statistics.disk_usage.bytes != null ? `<small>${esc(t("statistics.disk_measured_at", { date: date(statistics.disk_usage.measured_at) }))}</small>` : ""}` : ""}`;
}

export function renderSettingsConfigurationEntry(id, label, count, t) {
  return `<div class="configuration-entry settings-configuration-entry"><ha-button type="button" id="settings-${id}-configuration" appearance="plain" data-action="open-settings-configuration" data-configuration-id="${esc(id)}" data-configuration-label="${esc(label)}" aria-label="${esc(t("settings.configure_aria", { name: label }))}"><span data-action-label>${esc(t("buttons.configuration_named", { name: label, count }))}</span></ha-button></div>`;
}

export function renderSettingsConfigurationDrawer(context) {
  const {
    settingsDraft, entityDelayDraft, configurationDrawer,
    notificationProfileDraft, busy, bottomSheetTag, t,
  } = context;
  if (configurationDrawer?.kind === "notification") {
    return renderNotificationProfileDrawer({
      draft: notificationProfileDraft,
      labels: context.labels,
      expandedExceptions: context.notificationExpandedExceptions,
      busy,
      bottomSheetTag,
      validationError: context.notificationProfileValidationError,
      mode: context.notificationEditorMode,
      savedProfile: settingsDraft?.notification_profiles?.find(
        (profile) => profile.id === notificationProfileDraft?.id,
      ),
      t,
    });
  }
  if (configurationDrawer?.kind !== "settings") return "";
  const id = configurationDrawer.id;
  const { config, monitoring, recoveryActive, historyConfig, ignoredReferenceDraft, renderNumberField } = context;
  const section = Object.hasOwn(SETTINGS_TITLES, id);
  const editable = !["transfer", "diagnostics"].includes(id);
  let title = section ? t(SETTINGS_TITLES[id]) : "";
  let content;
  if (id === "general") {
    content = `<div id="settings-section-general" class="settings-grid">
        <div class="switch-field-row"><div class="field"><span class="field-label">${esc(t("settings.monitoring"))}</span><small>${esc(t("settings.monitoring_help"))}</small></div>
          <ha-switch data-monitor-switch="" aria-label="${esc(t("settings.monitoring"))}" ${monitoring ? "checked" : ""} ${busy || recoveryActive ? "disabled" : ""}></ha-switch></div>
        ${renderNumberField("pending-display-delay", t("settings.pending_display_delay"), settingsDraft.pending_display_delay ?? config.pending_display_delay, t("units.seconds"), 0, MAX_DURATION_SECONDS, { help: t("settings.pending_display_delay_help") })}
        <div class="history-settings">
          <div class="history-settings-row">
            <span class="field-label history-limit-label">${esc(t("settings.history_limit"))}</span>
            <ha-input id="history-limit" type="number" min="0" max="1000" step="1" value="${esc(settingsDraft.history_limit ?? historyConfig.retention_limit)}" required aria-label="${esc(t("settings.history_limit"))}"><span slot="end">${esc(t("units.events"))}</span></ha-input>
          </div>
          <small class="history-limit-help">${esc(t("settings.history_limit_help"))}</small>
        </div>
        <div class="field settings-wide"><ha-selector id="excluded-labels" label="${esc(t("settings.exclusions"))}" helper="${esc(t("settings.labels_help"))}"></ha-selector></div>
      </div>`;
  } else if (id === "coherence") {
    const ignoredReferences = settingsDraft.coherence_ignored_entity_references;
    content = `<div id="settings-section-coherence" class="settings-grid">
        <div class="field"><ha-select id="coherence-schedule" label="${esc(t("settings.coherence_schedule"))}"></ha-select><small>${esc(t("settings.coherence_schedule_help"))}</small></div>
        <div class="coherence-options">
          <div class="switch-field-row"><div class="field"><span class="field-label">${esc(t("settings.coherence_scan_esphome"))}</span><small>${esc(t("settings.coherence_scan_esphome_help"))}</small></div><ha-switch id="coherence-scan-esphome" aria-label="${esc(t("settings.coherence_scan_esphome"))}" ${settingsDraft.coherence_scan_esphome ? "checked" : ""}></ha-switch></div>
          <div class="switch-field-row"><div class="field"><span class="field-label">${esc(t("settings.coherence_report_disabled_entities"))}</span><small id="coherence-report-disabled-entities-help">${esc(t("settings.coherence_report_disabled_entities_help"))}</small></div><ha-switch id="coherence-report-disabled-entities" aria-label="${esc(t("settings.coherence_report_disabled_entities"))}" aria-describedby="coherence-report-disabled-entities-help" ${settingsDraft.coherence_report_disabled_entities ? "checked" : ""}></ha-switch></div>
          <div class="switch-field-row"><div class="field"><span class="field-label">${esc(t("coherence.alert_enabled"))}</span><small id="coherence-alert-help">${esc(t("coherence.alert_help"))}</small></div><ha-switch id="coherence-alert-enabled" aria-label="${esc(t("coherence.alert_enabled"))}" aria-describedby="coherence-alert-help" ${settingsDraft.coherence_alert_enabled ? "checked" : ""}></ha-switch></div>
        </div>
        <div class="field settings-wide ignored-references-field"><span class="field-label">${esc(t("settings.coherence_ignored_entity_references"))}</span>
          <div data-ignored-reference-list>${ignoredReferenceChips(ignoredReferences)}</div>
          <div class="ignored-reference-add"><ha-input id="ignored-reference-input" type="text" aria-describedby="ignored-reference-error ignored-reference-help" value="${esc(ignoredReferenceDraft)}" placeholder="${esc(t("settings.coherence_ignored_entity_reference_placeholder"))}" aria-label="${esc(t("settings.coherence_ignored_entity_references"))}"></ha-input><ha-button type="button" appearance="plain" data-action="add-ignored-reference"><ha-svg-icon slot="start" path="${MDI_PLUS}"></ha-svg-icon>${esc(t("buttons.add"))}</ha-button></div>
          <small id="ignored-reference-error" role="alert"></small>
          <small id="ignored-reference-help">${esc(t("settings.coherence_ignored_entity_references_help"))}</small>
        </div>
      </div>`;
  } else if (id === "notifications") {
    content = renderNumberField("notification-batch-delay", t("notifications.batch_delay"), settingsDraft.notification_batch_delay ?? config.notification_batch_delay ?? 30, t("units.seconds"), 10, 300, { help: t("notifications.batch_delay_help") });
  } else if (id === "transfer") {
    content = `<div id="settings-section-transfer" class="stack configuration-transfer"><div><h2>${esc(t("settings.transfer_title"))}</h2><small>${esc(t("settings.transfer_help"))}</small></div>
        <div class="actions transfer-actions"><ha-button type="button" appearance="plain" data-action="export-config" ${busy || recoveryActive ? "disabled" : ""}><ha-svg-icon slot="start" path="${MDI_DOWNLOAD}"></ha-svg-icon>${esc(t("settings.export"))}</ha-button><ha-button type="button" appearance="accent" variant="brand" data-action="choose-config-import" ${busy ? "disabled" : ""}><ha-svg-icon slot="start" path="${MDI_UPLOAD}"></ha-svg-icon>${esc(t("settings.import"))}</ha-button></div>
        <input id="config-import-file" data-import-file type="file" accept=".yaml,.yml,text/yaml,application/x-yaml" hidden>
        ${context.configBackupsMarkup ?? renderConfigBackups({ backups: context.backups ?? [], busy, recoveryActive, date: context.date, t })}
      </div>`;
  } else if (id === "diagnostics") {
    content = `<div id="settings-section-diagnostics">${renderRuntimeStatistics(context)}</div>`;
  } else if (id === "entity_delays") {
    title = t("settings.entity_delay");
    content = `<div class="configuration-section-heading">
        <small>${esc(t("settings.delay_help"))}</small>
        <ha-button type="button" appearance="plain" data-action="add-entity-delay"><ha-svg-icon slot="start" path="${MDI_PLUS}"></ha-svg-icon>${esc(t("buttons.add"))}</ha-button>
      </div>
      <div class="delay-list">${entityDelayDraft.length ? entityDelayDraft.map((row, index) => `<div class="delay-row">
        <ha-selector id="delay-entity-${index}"></ha-selector>
        ${renderDurationControl(`entity-delay-${index}`, t("settings.aria_delay"), row.delay, 0, MAX_DURATION_SECONDS, { attributes: { "data-delay-index": index } })}
        ${renderConfigurationRemove(t("settings.aria_remove_delay"), "remove-entity-delay", { "data-index": index })}
      </div>`).join("") : `<div class="empty compact">${esc(t("settings.no_delay"))}</div>`}</div>`;
  } else if (id === "excluded_entities") {
    title = t("settings.entity_exclusions");
    content = `<div class="field"><span class="field-label">${esc(title)}</span><ha-selector id="excluded-entities"></ha-selector></div>`;
  } else if (id === "excluded_devices") {
    title = t("settings.device_exclusions");
    content = `<div class="field"><span class="field-label">${esc(title)}</span><ha-selector id="excluded-devices"></ha-selector></div>`;
  } else {
    return "";
  }
  return renderConfigurationDrawer({
    resizeLabel: t("rules.aria_resize"),
    title,
    ariaLabel: t("settings.close_configuration_aria", { name: title }),
    headerAction: section ? "" : renderConfigurationYamlMenu(configurationDrawer, t),
    content: renderConfigurationYamlContent(configurationDrawer, content, t),
    saveAction: editable ? "save-settings" : "",
    saveInHeader: section,
    saveLabel: t("buttons.save"),
    busy,
    bottomSheetTag,
  });
}

// Only the open section owns these fields. A switch must never submit a draft.
function settingsContext(panel) {
  return {
    config: panel._config, settingsDraft: panel._settingsDraft, historyConfig: panel._historyConfig,
    monitoring: panel._monitoringEnabled, recoveryActive: Boolean(panel._configRecovery?.active),
    entityDelayDraft: panel._entityDelayDraft, ignoredReferenceDraft: panel._ignoredReferenceDraft,
    configurationDrawer: panel._configurationDrawer, section: panel._settingsSection,
    notificationProfileDraft: panel._notificationProfileDraft, labels: panel._labels,
    notificationExpandedExceptions: panel._notificationExpandedExceptions,
    notificationProfileValidationError: panel._notificationProfileValidationError,
    notificationEditorMode: panel._notificationEditorMode,
    notificationUsage: panel._notificationStats.last_24h, statistics: panel._notificationStats.diagnostics,
    busy: panel._busy, bottomSheetTag: panel._nativeBottomSheetTag(),
    backups: panel._configRecovery?.backups ?? [], date: (value) => panel._date(value),
    renderNumberField: (...args) => panel._numberField(...args),
    t: (key, vars) => panel._t(key, vars),
  };
}

export function renderSettingsPanel() {
  this._ensureSettingsDraft();
  return renderSettings({ ...settingsContext(this), automaticMarkup: this._renderAutomatic() });
}

export function syncSettingsControls() {
  if (this._activeTab !== "settings" || !this._config || this._readOnly) return;
  const status = this.shadowRoot.querySelector("[data-settings-status]");
  if (status) {
    const current = monitoringStatus(this._config, this._monitoringEnabled, this._configRecovery?.active);
    const key = JSON.stringify(current);
    if (status.dataset.settingsStatus !== key) {
      status.dataset.settingsStatus = key;
      status.innerHTML = settingsBanner(current, (key, vars) => this._t(key, vars));
    }
  }
  for (const control of this.shadowRoot.querySelectorAll("[data-monitor-switch]")) {
    const id = control.dataset.monitorSwitch;
    control.disabled = Boolean(this._busy || this._configRecovery?.active);
    if (!this._busy) control.checked = id ? this._config.automatic[id].enabled : this._monitoringEnabled;
  }
}

// Reuse the HA switch for global monitoring and a minimal config patch per pack.
export async function changeMonitoring(panel, id, enabled, offerUndo = true) {
  if (!panel._config || panel._readOnly || panel._busy || panel._configRecovery?.active) return false;
  const pack = id ? panel._packs.find((item) => item.id === id) : null;
  const previous = id ? panel._config.automatic[id]?.enabled : panel._monitoringEnabled;
  if ((id && !pack) || previous === enabled || typeof previous !== "boolean") return false;
  panel._busy = true;
  const notice = id ? "_pageNotice" : "_notice";
  panel[notice] = null;
  panel._refreshUiState();
  try {
    if (pack) {
      const config = await panel._api.call({
        type: "alert_manager/config/update", config: { automatic: { [id]: { enabled } } },
      });
      if (panel._readOnly) return false;
      panel._config = config;
      const drawer = panel._configurationDrawer ?? panel._suspendedConfigurationDrawer;
      for (const item of panel._packs) {
        const draft = panel._automaticMapDraft[item.id];
        const state = config.automatic[item.id]?.enabled;
        if (!draft || state === undefined || draft.enabled === state) continue;
        draft.enabled = state;
        if (drawer?.kind === "automatic" && drawer.id === item.id && drawer.original) {
          drawer.original = JSON.stringify({ ...JSON.parse(drawer.original), enabled: state });
        }
        refreshPackRow(panel, item);
      }
    } else {
      await panel._api.setMonitoring(panel._alerts, enabled);
      if (panel._readOnly) return false;
      panel._monitoringEnabled = enabled;
      panel._config.monitoring_enabled = enabled;
    }
  } catch (error) {
    panel[notice] = { kind: "error", text: panel._errorText(error) };
    return false;
  } finally {
    panel._busy = false;
    panel._refreshUiState();
  }
  panel._rememberPanelState?.();
  const name = pack ? panel._t(`packs.${pack.translation_key || id}.name`) : panel._t("settings.monitoring");
  const message = panel._t(enabled ? "settings.enabled_notice" : "settings.disabled_notice", { name });
  const detail = { message, duration: 8000 };
  const saved = panel._config;
  if (offerUndo) detail.action = {
    text: panel._t("settings.undo"),
    action: () => {
      if (!panel.isConnected || saved !== panel._config || (!id && panel._monitoringEnabled !== enabled)) return;
      return changeMonitoring(panel, id, previous, false);
    },
  };
  panel.dispatchEvent(new CustomEvent("hass-notification", { bubbles: true, composed: true, detail }));
  return true;
}

export function refreshNotificationProfileUsage() {
  const diagnostics = this.shadowRoot?.querySelector?.("#settings-section-diagnostics");
  if (diagnostics) diagnostics.innerHTML = renderRuntimeStatistics({
    statistics: this._notificationStats.diagnostics,
    date: (value) => this._date(value),
    t: (key, replacements) => this._t(key, replacements),
  });
  updateNotificationProfileUsage(
    this.shadowRoot,
    this._notificationStats.last_24h,
    (key, replacements) => this._t(key, replacements),
  );
}

function ignoredReferenceChips(ignoredReferences) {
  return ignoredReferences.length ? `<ha-chip-set class="ignored-reference-chips">${ignoredReferences.map((reference) => `<ha-input-chip selected label="${esc(reference)}" data-ignored-reference="${esc(reference)}">${esc(reference)}</ha-input-chip>`).join("")}</ha-chip-set>` : "";
}

function hydrateIgnoredReferenceChips() {
  this.shadowRoot.querySelectorAll("ha-input-chip[data-ignored-reference]").forEach((chip) => {
    if (this._configuredControls.has(chip)) return;
    chip.label = chip.dataset.ignoredReference;
    chip.title = chip.label;
    chip.selected = true;
    chip.addEventListener("remove", (event) => {
      event.stopPropagation();
      this._removeIgnoredReference(chip.dataset.ignoredReference);
    });
    this._configuredControls.add(chip);
  });
}

function updateIgnoredReferenceChips(panel) {
  const list = panel.shadowRoot.querySelector("[data-ignored-reference-list]");
  if (!list) return;
  list.innerHTML = ignoredReferenceChips(panel._settingsDraft.coherence_ignored_entity_references);
  hydrateIgnoredReferenceChips.call(panel);
}

function showIgnoredReferenceError(panel, input, message) {
  const error = panel.shadowRoot.querySelector("#ignored-reference-error");
  if (error) error.textContent = message;
  if (message) {
    input?.setAttribute?.("aria-invalid", "true");
    input?.scrollIntoView?.({ block: "center" });
    input?.focus?.();
  } else input?.removeAttribute?.("aria-invalid");
}

export function commitIgnoredReferenceInput(noticeKey = "_notice") {
    const input = this.shadowRoot.querySelector("#ignored-reference-input");
    const rawReference = String(input?.value ?? this._ignoredReferenceDraft);
    this._ignoredReferenceDraft = rawReference;
    const reference = rawReference.trim().toLowerCase();
    showIgnoredReferenceError(this, input, "");
    if (!reference) return true;
    if (!/^[a-z_][a-z0-9_]*\.[a-z0-9_]+$/.test(reference)
      && !/^(?:[0-9a-f]{2}:){7}[0-9a-f]{2}$/.test(reference)) {
      this[noticeKey] = {
        kind: "error",
        text: this._t("settings.coherence_ignored_entity_reference_validation"),
      };
      showIgnoredReferenceError(this, input, this[noticeKey].text);
      return false;
    }
    this._ensureSettingsDraft();
    if (!this._settingsDraft.coherence_ignored_entity_references.includes(reference)) {
      this._settingsDraft.coherence_ignored_entity_references.push(reference);
      updateIgnoredReferenceChips(this);
    }
    this._ignoredReferenceDraft = "";
    if (input) input.value = "";
    return true;
}

export function removeIgnoredReference(reference) {
    this._ensureSettingsDraft();
    this._settingsDraft.coherence_ignored_entity_references =
      this._settingsDraft.coherence_ignored_entity_references.filter(
        (item) => item !== reference,
      );
    this._notice = null;
    updateIgnoredReferenceChips(this);
    this.shadowRoot.querySelector("#ignored-reference-input")?.focus?.();
    this._refreshUiState();
}

export async function exportConfiguration() {
    const result = await this._call(
      { type: "alert_manager/config/export" },
      this._t("success.config_exported"),
    );
    if (!result?.yaml) return;
    downloadTextPayload({
      content: result.yaml,
      content_type: "application/yaml;charset=utf-8",
      filename: "alert-manager-config.yaml",
    });
}

export async function handleImportSelection(event) {
    const input = event.target;
    if (!input?.matches?.("[data-import-file]") || this._busy) return;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    let rawYaml;
    try {
      rawYaml = await file.text();
    } catch (_error) {
      this._notice = { kind: "error", text: this._t("settings.import_read_error") };
      this._render();
      return;
    }
    const summary = await this._call(
      { type: "alert_manager/config/import/validate", yaml: rawYaml },
      "",
    );
    if (!summary) return;
    const prompt = this._t("settings.import_confirm", {
      rules: summary.rules,
      packs: summary.enabled_packs,
      exceptions: summary.pack_exceptions,
    });
    if (!await this._confirmAction({
      title: this._t("confirmations.import_title"),
      message: prompt,
      action: this._t("settings.import"),
    })) return;
    const result = await this._call(
      { type: "alert_manager/config/import", yaml: rawYaml, confirmed: true },
      this._t("success.config_imported"),
    );
    if (result?.config) await this._applyCompleteConfiguration(result);
}

export async function saveSettings() {
  const drawer = this._configurationDrawer;
  if (this._busy || this._readOnly || this._configRecovery?.active || drawer?.kind !== "settings") return false;
  if (!await validateConfigurationYaml(this)) return false;
  if (drawer.id === "coherence" && !this._commitIgnoredReferenceInput()) {
    this._refreshUiState();
    return false;
  }
  const fields = settingsDrawerValue(this, drawer.id);
  if (!Object.hasOwn(SETTINGS_TITLES, drawer.id) || !fields) return false;
  const { history_limit: limit, pendingReference, ...values } = fields;
  if (drawer.id === "general" && (!Number.isInteger(limit) || limit < 0 || limit > 1000)) {
    this._notice = { kind: "error", text: this._t("settings.history_limit_validation") };
    this._refreshUiState();
    return false;
  }
  const original = JSON.parse(drawer.original);
  const changes = Object.fromEntries(Object.entries(values)
    .filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(original[key])));
  this._busy = true;
  this._notice = null;
  this._refreshUiState();
  try {
    if (Object.keys(changes).length) {
      this._config = await this._api.call({ type: "alert_manager/config/update", config: changes });
      drawer.original = JSON.stringify({ ...original, ...changes });
    }
    if (drawer.id === "general" && limit !== this._historyConfig.retention_limit) {
      this._historyConfig = await this._api.call({
        type: "alert_manager/history/config/update", retention_limit: limit,
      });
      this._config = { ...this._config, history_limit: limit };
      if (this._historyLoaded) await this._refreshHistory();
    }
    drawer.original = JSON.stringify(fields);
    drawer.notice = { kind: "success", text: this._t("success.settings_saved") };
    this._rememberPanelState();
    const list = this.shadowRoot.querySelector(".maintenance-list");
    if (list && drawer.id === "coherence") list.innerHTML = maintenanceItems(settingsContext(this));
    return true;
  } catch (error) {
    drawer.notice = { kind: "error", text: this._errorText(error) };
    return false;
  } finally {
    this._busy = false;
    this._refreshUiState();
  }
}

export function resetSettingsDraft({ preserveNotification = false } = {}) {
    this._settingsDraft = null;
    this._entityDelayDraft = null;
    this._ignoredReferenceDraft = "";
    if (!preserveNotification) {
      this._notificationProfileDraft = null;
      this._notificationProfileId = null;
      this._notificationProfileOriginal = null;
      this._notificationProfileValidationError = null;
    }
}

export function ensureSettingsDraft() {
    if (this._settingsDraft && this._entityDelayDraft) return;
    this._settingsDraft = {
      global_delay: this._config.global_delay,
      pending_display_delay: this._config.pending_display_delay,
      notification_batch_delay: this._config.notification_batch_delay ?? 30,
      coherence_alert_enabled: Boolean(this._config.coherence_alert_enabled),
      coherence_report_disabled_entities: Boolean(this._config.coherence_report_disabled_entities),
      coherence_schedule: this._config.coherence_schedule ?? "none",
      coherence_scan_esphome: this._config.coherence_scan_esphome !== false,
      history_limit: this._historyConfig.retention_limit,
      coherence_ignored_entity_references: [
        ...(this._config.coherence_ignored_entity_references ?? []),
      ],
      excluded_labels: [...(this._config.excluded_labels ?? [])],
      excluded_entities: [...(this._config.excluded_entities ?? [])],
      excluded_devices: [...(this._config.excluded_devices ?? [])],
      notification_profiles: (this._config.notification_profiles ?? []).map(
        cloneNotificationProfile,
      ),
    };
    this._entityDelayDraft = Object.entries(this._config.entity_delays ?? {}).map(
      ([entity_id, delay]) => ({ entity_id, delay }),
    );
}

export function handleSettingsInput(event) {
    if (event.target?.id === "ignored-reference-input") {
      this._ignoredReferenceDraft = String(event.target.value ?? "");
      showIgnoredReferenceError(this, event.target, "");
    }
    if (event.target?.id === "coherence-alert-enabled") {
      this._ensureSettingsDraft();
      this._settingsDraft.coherence_alert_enabled = Boolean(event.target.checked);
    }
    if (event.target?.id === "coherence-report-disabled-entities") {
      this._ensureSettingsDraft();
      this._settingsDraft.coherence_report_disabled_entities = Boolean(event.target.checked);
    }
    if (event.target?.closest?.(".configuration-drawer") && this._configurationDrawer?.kind === "automatic") {
      this._captureAutomaticConfigurationValues();
    }
    if (event.target?.dataset?.delayIndex !== undefined) this._captureEntityDelayValues();
    if (this._configurationDrawer?.kind === "notification") this._captureNotificationProfileDraft();

    const fields = {
      "global-delay": "global_delay",
      "pending-display-delay": "pending_display_delay",
      "notification-batch-delay": "notification_batch_delay",
      "history-limit": "history_limit",
    };
    const field = fields[event.target?.id];
    if (!field) return;
    this._ensureSettingsDraft();
    this._settingsDraft[field] = String(durationFieldValue(event.target) ?? "");
}

export function captureEntityDelayValues() {
    if (!this._entityDelayDraft) return;
    this.shadowRoot.querySelectorAll("[data-delay-index]").forEach((input) => {
      const row = this._entityDelayDraft[Number(input.dataset.delayIndex)];
      if (row) row.delay = Number(durationFieldValue(input));
    });
}

export function setEntityDelayEntity(index, value) {
    if (!this._entityDelayDraft) return;
    const entityId = typeof value === "string" ? value : "";
    if (
      entityId
      && this._entityDelayDraft.some(
        (row, rowIndex) => rowIndex !== index && row.entity_id === entityId,
      )
    ) {
      this._notice = {
        kind: "error",
        text: this._t("settings.duplicate_delay", { entity_id: entityId }),
      };
      this._render();
      return;
    }
    this._entityDelayDraft[index].entity_id = entityId;
}

export function hydrateSettingsControls() {
  for (const control of this.shadowRoot.querySelectorAll("[data-monitor-switch]")) {
    control.onchange = () => changeMonitoring(this, control.dataset.monitorSwitch, control.checked);
  }
  syncSettingsControls.call(this);
  hydrateConfigurationYaml(this);
  this._ensureSettingsDraft();
  this._configureSelect(
    "coherence-schedule",
    ["none", "daily", "weekly", "monthly"].map((value) => ({
      value,
      label: this._t(`settings.coherence_schedules.${value}`),
    })),
    this._settingsDraft.coherence_schedule,
    (value) => {
      this._settingsDraft.coherence_schedule = value;
    },
  );
  hydrateIgnoredReferenceChips.call(this);
  this._configureSelector(
    "excluded-labels",
    { label: { multiple: true } },
    this._settingsDraft.excluded_labels,
    (value) => {
      this._settingsDraft.excluded_labels = this._multipleSelectorValue(
        value,
        this._settingsDraft.excluded_labels,
      );
    },
  );
  this._configureSelector(
    "excluded-entities",
    { entity: { multiple: true, exclude_entities: ALERT_MANAGER_ENTITY_IDS.map((id) => integrationEntityId(this._alerts, id)) } },
    this._settingsDraft.excluded_entities,
    (value) => {
      this._settingsDraft.excluded_entities = this._multipleSelectorValue(
        value,
        this._settingsDraft.excluded_entities,
      );
      updateSettingsConfigurationCount.call(this, "excluded_entities");
    },
  );
  this._configureSelector(
    "excluded-devices",
    { device: { multiple: true } },
    this._settingsDraft.excluded_devices,
    (value) => {
      this._settingsDraft.excluded_devices = this._multipleSelectorValue(
        value,
        this._settingsDraft.excluded_devices,
      );
      updateSettingsConfigurationCount.call(this, "excluded_devices");
    },
  );
  this._entityDelayDraft.forEach((row, index) => {
    this._configureSelector(
      `delay-entity-${index}`,
      { entity: { exclude_entities: ALERT_MANAGER_ENTITY_IDS.map((id) => integrationEntityId(this._alerts, id)) } },
      row.entity_id || "",
      (value) => this._setEntityDelayEntity(index, value),
    );
  });
  hydrateNotificationProfileControls(this);
}

export function refreshSettingsConfigurationDrawer(revealSelector) {
  if (!this.shadowRoot?.querySelector?.(".settings-page")) {
    this._render();
    revealAddedRow(this.shadowRoot?.querySelector?.(".configuration-drawer"), revealSelector);
    return;
  }
  replaceConfigurationDrawer(this.shadowRoot, renderSettingsConfigurationDrawer(settingsContext(this)), revealSelector);
  this._hydrateSelectors();
  if (this._configurationDrawer?.kind === "settings") {
    updateSettingsConfigurationCount.call(this, this._configurationDrawer.id);
  }
  this._refreshUiState();
}

export function updateSettingsConfigurationCount(id) {
  const button = this.shadowRoot?.querySelector?.(`#settings-${id}-configuration`);
  if (!button) return;
  const count = id === "entity_delays"
    ? this._entityDelayDraft.length
    : this._settingsDraft[id].length;
  const label = button.querySelector?.("[data-action-label]") ?? button;
  label.textContent = this._t("buttons.configuration_named", {
    name: button.dataset.configurationLabel,
    count,
  });
}

export async function handleSettingsAction(action, button) {
  if (action === "settings-section") {
    const section = button.dataset.sectionId;
    if (!Object.hasOwn(SETTINGS_GROUPS, section)) return true;
    this._settingsSection = section;
    const page = this.shadowRoot.querySelector(".settings-page");
    page.dataset.section = section;
    page.querySelectorAll("[data-section-id]").forEach((tab) => {
      tab.setAttribute("aria-pressed", String(tab.dataset.sectionId === section));
    });
    return true;
  }
  if (action === "save-settings") {
    const drawer = this.shadowRoot.querySelector(".configuration-drawer");
    if (drawer && !this._busy && this._reportFormValidity(drawer)) await this._saveSettings();
    return true;
  }
  if (action === "open-settings-configuration") {
    if (this._busy || this._readOnly) return true;
    this._ensureSettingsDraft();
    this._captureEntityDelayValues();
    const id = button.dataset.configurationId;
    this._configurationDrawer = { kind: "settings", id, original: JSON.stringify(settingsDrawerValue(this, id)) };
    refreshSettingsConfigurationDrawer.call(this);
    return true;
  }
  if (action === "close-configuration-drawer" && this._configurationDrawer?.kind === "settings") {
    if (this._busy) return true;
    const { id, original } = this._configurationDrawer;
    this._captureEntityDelayValues();
    if (!await confirmConfigurationDiscard(this, settingsDrawerValue(this, id), original)) return true;
    if (Object.hasOwn(SETTINGS_TITLES, id)) {
      this._resetSettingsDraft();
      this._ensureSettingsDraft();
    } else if (original !== undefined) {
      if (id === "entity_delays") this._entityDelayDraft = JSON.parse(original);
      else this._settingsDraft[id] = JSON.parse(original);
    }
    this._configurationDrawer = null;
    refreshSettingsConfigurationDrawer.call(this);
    updateSettingsConfigurationCount.call(this, id);
    return true;
  }
  if (action === "add-ignored-reference") {
    const previousCount = this._settingsDraft?.coherence_ignored_entity_references?.length ?? 0;
    if (this._commitIgnoredReferenceInput()) this._notice = null;
    this._refreshUiState();
    if ((this._settingsDraft?.coherence_ignored_entity_references?.length ?? 0) > previousCount) {
      revealAddedRow(this.shadowRoot, ".ignored-reference-chips > :last-child");
    }
    return true;
  }
  if (action === "export-config") {
    await this._exportConfiguration();
    return true;
  }
  if (action === "choose-config-import") {
    this.shadowRoot.querySelector("#config-import-file")?.click();
    return true;
  }
  if (action === "add-entity-delay") {
    this._ensureSettingsDraft();
    this._captureEntityDelayValues();
    this._entityDelayDraft.push({ entity_id: "", delay: 900 });
    refreshSettingsConfigurationDrawer.call(this, ".delay-row:last-child");
    updateSettingsConfigurationCount.call(this, "entity_delays");
    return true;
  }
  if (action === "remove-entity-delay") {
    this._captureEntityDelayValues();
    this._entityDelayDraft.splice(Number(button.dataset.index), 1);
    refreshSettingsConfigurationDrawer.call(this);
    updateSettingsConfigurationCount.call(this, "entity_delays");
    return true;
  }
  return false;
}
