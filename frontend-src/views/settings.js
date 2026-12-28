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
import { downloadTextPayload } from "../components/config-backups.js";
import {
  confirmConfigurationDiscard,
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

const SETTINGS_SECTIONS = [
  ["general", "settings.general", "mdi:tune"],
  ["automatic", "tabs.automatic", "mdi:radar"],
  ["coherence", "settings.coherence_settings", "mdi:check-decagram-outline"],
  ["notifications", "notifications.title", "mdi:bell-outline"],
  ["transfer", "settings.transfer_title", "mdi:file-swap-outline"],
  ["diagnostics", "statistics.title", "mdi:speedometer"],
];

export function renderSettings(context) {
    const {
      config, settingsDraft, historyConfig, entityDelayDraft,
      ignoredReferenceDraft, configurationDrawer, notificationProfileDraft,
      notificationProfileValidationError, notificationEditorMode,
      notificationUsage = {}, statistics = null, date = (value) => value,
      busy, bottomSheetTag,
      recoveryActive = false, configBackupsMarkup = "",
      automaticMarkup = "",
      configurationDirty = false,
      renderNumberField, t,
    } = context;
    const ignoredReferences = settingsDraft.coherence_ignored_entity_references;
    return `<div class="stack settings-page">
      ${renderSettingsNavigation(t)}
      <small id="settings-save-scope">${esc(t("settings.save_scope"))}</small>
      <form id="settings-form" class="stack settings-form">
      <ha-card id="settings-section-general" outlined class="panel settings-card settings-scroll-section"><h2>${esc(t("settings.general"))}</h2><div class="settings-grid">
        ${renderNumberField("pending-display-delay", t("settings.pending_display_delay"), settingsDraft.pending_display_delay ?? config.pending_display_delay, t("units.seconds"), 0, MAX_DURATION_SECONDS, { help: t("settings.pending_display_delay_help") })}
        <div class="history-settings">
          <div class="history-settings-row">
            <span class="field-label history-limit-label">${esc(t("settings.history_limit"))}</span>
            <ha-input id="history-limit" type="number" min="0" max="1000" step="1" value="${esc(settingsDraft.history_limit ?? historyConfig.retention_limit)}" required aria-label="${esc(t("settings.history_limit"))}"><span slot="end">${esc(t("units.events"))}</span></ha-input>
          </div>
          <small class="history-limit-help">${esc(t("settings.history_limit_help"))}</small>
        </div>
        <div class="field settings-wide"><ha-selector id="excluded-labels" label="${esc(t("settings.exclusions"))}" helper="${esc(t("settings.labels_help"))}"></ha-selector></div>
      </div></ha-card>
      ${automaticMarkup}
      <ha-card id="settings-section-coherence" outlined class="panel settings-card settings-scroll-section"><h2>${esc(t("settings.coherence_settings"))}</h2><div class="settings-grid">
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
      </div></ha-card>

      ${renderNotificationProfiles({
        profiles: settingsDraft.notification_profiles ?? [],
        batchDelayField: renderNumberField("notification-batch-delay", t("notifications.batch_delay"), settingsDraft.notification_batch_delay ?? config.notification_batch_delay ?? 30, t("units.seconds"), 10, 300, { help: t("notifications.batch_delay_help") }),
        usage: notificationUsage,
        busy,
        t,
      })}

      <ha-card id="settings-section-transfer" outlined class="panel configuration-transfer settings-scroll-section"><div><h2>${esc(t("settings.transfer_title"))}</h2><small>${esc(t("settings.transfer_help"))}</small></div>
        <div class="actions transfer-actions"><ha-button type="button" appearance="plain" data-action="export-config" ${busy || recoveryActive ? "disabled" : ""}><ha-svg-icon slot="start" path="${MDI_DOWNLOAD}"></ha-svg-icon>${esc(t("settings.export"))}</ha-button><ha-button type="button" appearance="accent" variant="brand" data-action="choose-config-import" ${busy ? "disabled" : ""}><ha-svg-icon slot="start" path="${MDI_UPLOAD}"></ha-svg-icon>${esc(t("settings.import"))}</ha-button></div>
        <input id="config-import-file" data-import-file type="file" accept=".yaml,.yml,text/yaml,application/x-yaml" hidden>
        ${configBackupsMarkup}
      </ha-card>
      <ha-card id="settings-section-diagnostics" outlined class="panel settings-card settings-scroll-section">${renderRuntimeStatistics({ statistics, date, t })}</ha-card>
      </form>
      ${renderSettingsConfigurationDrawer({
        settingsDraft, entityDelayDraft, configurationDrawer,
        notificationProfileDraft, notificationProfileValidationError, notificationEditorMode,
        labels: context.labels, notificationExpandedExceptions: context.notificationExpandedExceptions,
        busy, bottomSheetTag, t,
      })}
      <div class="settings-fab-positioner"><ha-button type="button" slot="fab" size="l" class="${configurationDirty ? "dirty" : ""}" aria-describedby="settings-save-scope" appearance="accent" variant="brand" data-action="save-configuration" ${busy || recoveryActive ? "disabled" : ""}>${esc(t("settings.save"))}</ha-button></div>
    </div>`;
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

export function renderSettingsNavigation(t) {
  return `<ha-card outlined class="panel settings-navigation"><h2>${esc(t("settings.quick_access"))}</h2><div class="settings-navigation-actions">${SETTINGS_SECTIONS.map(([id, key, icon]) => `<ha-button type="button" appearance="outlined" data-action="scroll-settings-section" data-section-id="${id}"><ha-icon slot="start" icon="${icon}"></ha-icon>${esc(t(key))}</ha-button>`).join("")}</div></ha-card>`;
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
  let title;
  let content;
  if (id === "entity_delays") {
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
    headerAction: renderConfigurationYamlMenu(configurationDrawer, t),
    content: renderConfigurationYamlContent(configurationDrawer, content, t),
    saveAction: "save-settings",
    saveLabel: t("buttons.save"),
    busy,
    bottomSheetTag,
  });
}

export function renderSettingsPanel() {
    this._ensureSettingsDraft();
    return renderSettings({
      config: this._config,
      settingsDraft: this._settingsDraft,
      historyConfig: this._historyConfig,
      entityDelayDraft: this._entityDelayDraft,
      ignoredReferenceDraft: this._ignoredReferenceDraft,
      configurationDrawer: this._configurationDrawer,
      notificationProfileDraft: this._notificationProfileDraft,
      labels: this._labels,
      notificationExpandedExceptions: this._notificationExpandedExceptions,
      notificationProfileValidationError: this._notificationProfileValidationError,
      notificationEditorMode: this._notificationEditorMode,
      notificationUsage: this._notificationStats.last_24h,
      statistics: this._notificationStats.diagnostics,
      date: (value) => this._date(value),
      busy: this._busy,
      bottomSheetTag: this._nativeBottomSheetTag(),
      recoveryActive: this._configRecovery?.active === true,
      configurationDirty: this._automaticDirty || this._settingsDirty,
      automaticMarkup: this._renderAutomatic(),
      configBackupsMarkup: this._renderConfigBackups({
        backups: this._configRecovery?.backups ?? [],
        busy: this._busy,
        date: (value) => this._date(value),
        t: (key, replacements) => this._t(key, replacements),
      }),
      renderNumberField: (...args) => this._numberField(...args),
      t: (key, replacements) => this._t(key, replacements),
    });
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

export function updateConfigurationSaveButton() {
    const button = this.shadowRoot?.querySelector?.('[data-action="save-configuration"]');
    if (!button) return;
    button.classList.toggle("dirty", Boolean(this._automaticDirty || this._settingsDirty));
    button.disabled = Boolean(this._busy || this._configRecovery?.active);
}

export function markConfigurationDirty(kind) {
    if (kind === "automatic") this._automaticDirty = true;
    if (kind === "settings") this._settingsDirty = true;
    this._updateConfigurationSaveButton();
    keepSettingVisible(this, this.shadowRoot?.activeElement);
}

export function markConfigurationControlDirty(control) {
    // Drawer drafts have their own Save/discard lifecycle. Only page controls
    // should reveal the general configuration Save button.
    if (!control?.closest || control.closest(".configuration-drawer")) return;
    if (control.closest("#automatic-form")) {
      this._markConfigurationDirty("automatic");
    } else if (control.closest("#settings-form")) {
      this._markConfigurationDirty("settings");
    }
}

export async function saveConfiguration() {
    if (this._busy || (!this._automaticDirty && !this._settingsDirty)) return false;
    const settingsForm = this.shadowRoot.querySelector("#settings-form");
    if (!settingsForm || !this._reportFormValidity(settingsForm, { includeDrawer: false })) return false;
    // The page owns only pack activation. Defaults and exceptions belong to the
    // drawer Save action, including when its YAML or target rows are incomplete.
    const automatic = {};
    if (this._automaticDirty) {
      for (const { id } of this._packs) {
        const enabled = this.shadowRoot.querySelector(`#auto-${id}-enabled`)?.checked;
        if (typeof enabled === "boolean" && enabled !== this._config.automatic[id].enabled) {
          automatic[id] = { enabled };
        }
      }
    }
    const changed = Object.keys(automatic).length > 0;
    if (!changed && !this._settingsDirty) {
      this._automaticDirty = false;
      this._updateConfigurationSaveButton();
      return true;
    }
    return this._saveSettings(changed ? { automatic } : {}, { preserveDrawer: true });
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
      this._markConfigurationDirty("settings");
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
    this._markConfigurationDirty("settings");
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

export async function saveSettings(additionalChanges = {}, { preserveDrawer = false } = {}) {
    if (!preserveDrawer && !await validateConfigurationYaml(this)) return false;
    const noticeKey = preserveDrawer ? "_pageNotice" : "_notice";
    this._ensureSettingsDraft();
    const saveGeneral = !preserveDrawer || this._settingsDirty;
    if (saveGeneral && !this._commitIgnoredReferenceInput(noticeKey)) {
      this._refreshUiState();
      return false;
    }
    if (!preserveDrawer) this._captureEntityDelayValues();
    const historyLimit = Number(saveGeneral ? this.shadowRoot.querySelector("#history-limit").value : this._historyConfig.retention_limit);
    if (!Number.isInteger(historyLimit) || historyLimit < 0 || historyLimit > 1000) {
      this[noticeKey] = { kind: "error", text: this._t("settings.history_limit_validation") };
      this._refreshUiState();
      return false;
    }
    const changes = saveGeneral ? {
      ...additionalChanges,
      pending_display_delay: Number(durationFieldValue(this.shadowRoot.querySelector("#pending-display-delay"))),
      notification_batch_delay: Number(this._settingsDraft.notification_batch_delay ?? 30),
      coherence_schedule: this.shadowRoot.querySelector("#coherence-schedule").value,
      coherence_alert_enabled: Boolean(this._settingsDraft.coherence_alert_enabled),
      coherence_report_disabled_entities: Boolean(this._settingsDraft.coherence_report_disabled_entities),
      coherence_scan_esphome: Boolean(
        this.shadowRoot.querySelector("#coherence-scan-esphome").checked,
      ),
      coherence_ignored_entity_references: [
        ...this._settingsDraft.coherence_ignored_entity_references,
      ],
      excluded_labels: [...this._settingsDraft.excluded_labels],
    } : additionalChanges;
    const historyChanged = historyLimit !== Number(this._historyConfig.retention_limit);
    this._busy = true;
    this[noticeKey] = null;
    this._refreshUiState();
    let saved = false;
    try {
      const config = await this._api.call({
        type: "alert_manager/config/update",
        config: changes,
      });
      this._config = config;
      if (preserveDrawer) {
        for (const [id, pack] of Object.entries(config.automatic ?? {})) {
          const control = this.shadowRoot.querySelector(`#auto-${id}-enabled`);
          if (control) control.checked = pack.enabled;
          if (this._automaticMapDraft?.[id]) this._automaticMapDraft[id].enabled = pack.enabled;
        }
        this._automaticDirty = false;
        if (this._configurationDrawer?.kind === "automatic" && this._configurationDrawer.original) {
          const original = JSON.parse(this._configurationDrawer.original);
          original.enabled = config.automatic[this._configurationDrawer.id].enabled;
          this._configurationDrawer.original = JSON.stringify(original);
        }
      } else if (additionalChanges.automatic) this._resetAutomaticDraft();
      if (historyChanged) {
        this._historyConfig = await this._api.call({
          type: "alert_manager/history/config/update",
          retention_limit: historyLimit,
        });
        this._config = { ...this._config, history_limit: historyLimit };
        if (this._historyLoaded) await this._refreshHistory();
      }
      if (preserveDrawer) {
        this._settingsDirty = false;
      } else {
        this._resetSettingsDraft({ preserveNotification: true });
        this._configurationDrawer = null;
        replaceConfigurationDrawer(this.shadowRoot, "");
      }
      this[noticeKey] = { kind: "success", text: this._t("success.settings_saved") };
      saved = true;
    } catch (error) {
      this[noticeKey] = { kind: "error", text: this._errorText(error) };
    } finally {
      this._busy = false;
      this._refreshUiState();
    }
    return saved;
}

export function resetSettingsDraft({ preserveNotification = false } = {}) {
    this._settingsDirty = false;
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
    if (event.target?.closest?.("#automatic-form")
      || (event.target?.closest?.(".configuration-drawer") && this._configurationDrawer?.kind === "automatic")) {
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

function keepSettingVisible(panel, field) {
  if (!field?.getBoundingClientRect || (!panel._settingsDirty && !panel._automaticDirty)) return;
  const clearance = panel._narrow ? 156 : 88;
  if (field.getBoundingClientRect().bottom > window.innerHeight - clearance) {
    field.scrollIntoView({ block: "center" });
  }
}

export function hydrateSettingsControls() {
  const form = this.shadowRoot.querySelector("#settings-form");
  if (form && !this._configuredControls.has(form)) {
    form.addEventListener("focusin", (event) => keepSettingVisible(this, event.target));
    this._configuredControls.add(form);
  }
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
  const form = this.shadowRoot?.querySelector?.("#settings-form");
  if (!form) {
    this._render();
    revealAddedRow(this.shadowRoot?.querySelector?.(".configuration-drawer"), revealSelector);
    return;
  }
  replaceConfigurationDrawer(this.shadowRoot, renderSettingsConfigurationDrawer({
    settingsDraft: this._settingsDraft,
    entityDelayDraft: this._entityDelayDraft,
    configurationDrawer: this._configurationDrawer,
    notificationProfileDraft: this._notificationProfileDraft,
    labels: this._labels,
    notificationExpandedExceptions: this._notificationExpandedExceptions,
    notificationProfileValidationError: this._notificationProfileValidationError,
    notificationEditorMode: this._notificationEditorMode,
    busy: this._busy,
    bottomSheetTag: this._nativeBottomSheetTag(),
    t: (key, replacements) => this._t(key, replacements),
  }), revealSelector);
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
  if (action === "scroll-settings-section") {
    const sectionId = button.dataset.sectionId;
    if (SETTINGS_SECTIONS.some(([id]) => id === sectionId)) {
      this.shadowRoot.querySelector(`#settings-section-${sectionId}`)
        ?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    }
    return true;
  }
  if (action === "save-settings") {
    const form = this.shadowRoot.querySelector("#settings-form");
    if (form && this._reportFormValidity(form) && !this._busy) await this._saveSettings();
    return true;
  }
  if (action === "save-configuration") {
    await this._saveConfiguration();
    return true;
  }
  if (action === "open-settings-configuration") {
    this._ensureSettingsDraft();
    this._captureEntityDelayValues();
    this._configurationDrawer = {
      kind: "settings",
      id: button.dataset.configurationId,
      original: JSON.stringify(button.dataset.configurationId === "entity_delays"
        ? this._entityDelayDraft : this._settingsDraft[button.dataset.configurationId]),

    };
    refreshSettingsConfigurationDrawer.call(this);
    return true;
  }
  if (
    action === "close-configuration-drawer"
    && this._configurationDrawer?.kind === "settings"
  ) {
    if (this._busy) return true;
    const { id, original } = this._configurationDrawer;
    this._captureEntityDelayValues();
    const value = id === "entity_delays" ? this._entityDelayDraft : this._settingsDraft[id];
    if (!await confirmConfigurationDiscard(this, value, original)) return true;
    if (original !== undefined) {
      if (id === "entity_delays") this._entityDelayDraft = JSON.parse(original);
      else this._settingsDraft[id] = JSON.parse(original);
      this._updateConfigurationSaveButton();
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
