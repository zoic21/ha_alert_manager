import { refreshHistoryOccurrenceDetails } from "../components/alert-table.js";
import { usesActivity, usesLiveAlerts } from "../utils/alert-activity.js";
import { syncRuntimeMetadata } from "../utils/formatting.js";
import { integrationEntityId, integrationStates } from "../utils/integration-entities.js";

import { AlertManagerApi } from "./transport.js";
export { AlertManagerApi };

const PANEL_STATE_CACHE = new WeakMap();

function panelStateCacheKey(hass) {
  const key = hass?.connection ?? hass;
  return key && (typeof key === "object" || typeof key === "function") ? key : null;
}

export function rememberPanelState() {
    const key = panelStateCacheKey(this._hass);
    if (!key || !this._config) return;
    PANEL_STATE_CACHE.set(key, {
      language: this._language,
      readOnly: this._readOnly,
      translations: this._translations,
      englishTranslations: this._englishTranslations,
      config: this._config,
      alerts: this._alerts,
      packs: this._packs,
      historyConfig: this._historyConfig,
      configRecovery: this._configRecovery,
      notificationStats: this._notificationStats,
      labels: this._labels,
      monitoringEnabled: this._monitoringEnabled,
    });
}

export function restorePanelState() {
    const key = panelStateCacheKey(this._hass);
    const cached = key ? PANEL_STATE_CACHE.get(key) : null;
    if (!cached || cached.language !== this._language || cached.readOnly !== this._readOnly) return false;
    this._translations = cached.translations;
    this._englishTranslations = cached.englishTranslations;
    this._translationsLanguage = cached.language;
    this._config = cached.config;
    this._alerts = cached.alerts;
    this._packs = cached.packs;
    this._historyConfig = cached.historyConfig;
    this._configRecovery = cached.configRecovery;
    this._notificationStats = cached.notificationStats ?? { last_24h: {} };
    this._labels = cached.labels;
    this._monitoringEnabled = cached.monitoringEnabled;
    this._loading = false;
    this._cachedStateNeedsRefresh = true;
    return true;
}

// An entity can change without changing the alert revision. Archived entries
// only need a refresh when their available navigation targets change.
function drawerTargetChanged(drawer, before, after) {
    const row = drawer?.alertRow;
    if (!row || drawer.reevaluating) return false;
    const previous = before?.states?.[row.entityId];
    const current = after?.states?.[row.entityId];
    if (Boolean(previous) !== Boolean(current)
      || before?.entities?.[row.entityId] !== after?.entities?.[row.entityId]
      || before?.devices?.[row.deviceId] !== after?.devices?.[row.deviceId]
      || previous?.attributes?.device_class !== current?.attributes?.device_class) return true;
    return drawer.alertKind === "overview" && previous !== current && (
      previous?.state !== current?.state || Boolean(row.source?.attribute)
      || previous?.attributes?.unit_of_measurement !== current?.attributes?.unit_of_measurement
    );
}

export function setHass(value) {
    const language = value?.locale?.language || "en";
    const languageChanged = language !== this._language;
    const states = integrationStates(value, this._alerts);
    const identitiesChanged = Object.keys(this._entityStates ?? {}).some((defaultId) =>
      this._entityStates[defaultId] && !states[defaultId]);
    const scannedAt = states["sensor.alert_manager_coherence_issue"]
      ?.attributes?.scanned_at ?? null;
    const coherenceChanged = Boolean(
      scannedAt && scannedAt !== this._coherenceScannedAt,
    );
    this._coherenceScannedAt = scannedAt;
    const ruleRegistriesChanged = ["entities", "devices", "areas"].some(
      (key) => value?.[key] !== this._hass?.[key],
    );
    const drawer = this._alertDetailsDialog;
    const targetChanged = drawerTargetChanged(drawer, this._hass, value);
    const wasReadOnly = this._readOnly;
    this._hass = value;
    if (wasReadOnly !== this._readOnly) {
      this._config = null;
      this._configRecovery = null;
      this._backupRestoreCandidate = null;
      this._coherenceLoaded = false;
      this._configurationDrawer = null;
      this._suspendedConfigurationDrawer = null;
      this._editingRule = null;
      this._selectedAlertIds?.clear();
      this._selectedHistoryIds?.clear();
      this._coherenceSearch = "";
      this._entityReplacement = null;
      this._selectionMode = this._historySelectionMode = false;
    }
    if (this._readOnly && !["overview", "history"].includes(this._activeTab)) this._activeTab = "overview";
    this._language = language;
    if (!this._config) this._restorePanelState();
    const monitoring = this._monitoringEnabled;
    const alertsChanged = this._syncSensor();
    if (this.isConnected && this._activeTab === "settings" && monitoring !== this._monitoringEnabled) this._refreshUiState();
    const refreshAlerts = identitiesChanged || (usesLiveAlerts(this) && alertsChanged);
    // The journal needs current incidents, while the archive and rankings only
    // need history. Catch up once when returning from a non-live view.
    if (alertsChanged && !refreshAlerts) this._activityAlertsStale = true;
    // The initial list can already be stale while other load requests are pending.
    if (this._loadPromise && refreshAlerts) this._refreshAlertsAfterLoad = true;
    const historyRevision = states["sensor.alert_manager_main_active"]
      ?.attributes?.history_revision;
    const historyChanged = historyRevision !== this._historyRevision;
    this._historyRevision = historyRevision;
    this._updateHassReferences();
    if (this.isConnected && this._config && targetChanged
      && !(refreshAlerts && this._activeTab === "overview" && drawer.alertKind === "overview")) {
      this._updateAlertDrawer(drawer, drawer.alertRow);
    }
    if (this.isConnected && this._config && this._activeTab === "rules" && ruleRegistriesChanged) {
      this._refreshRulesData();
    }
    if (this.isConnected && this._config && (this._activeTab === "history" || this._alertDetailsDialog) && historyChanged) {
      void this._refreshHistory();
    }
    if (this.isConnected && this._config && this._coherenceLoaded && coherenceChanged) {
      void this._refreshCoherence();
    }
    if (
      this.isConnected
      && (!this._config || this._cachedStateNeedsRefresh)
      && !this._loadPromise
    ) {
      this._load();
    } else if (this.isConnected && languageChanged && !this._translationPromise) {
      this._reloadTranslations();
    } else if (this.isConnected && !this._loadPromise && refreshAlerts) {
      if (this._activeTab === "overview") this._refreshOverviewData();
      void this._refreshAlerts();
    }
}

export function refreshTabData(tab) {
    if (!this._hass || !this._config || (this._readOnly && !["overview", "history"].includes(tab))) return;
    if (tab === "history") {
      if (!this._loadPromise && usesLiveAlerts(this) && this._activityAlertsStale) void this._refreshAlerts();
      void this._refreshHistory();
    } else if (tab === "coherence") {
      void this._refreshCoherence();
    } else if (tab === "settings" && !this._loadPromise) {
      void this._refreshNotificationStats();
    } else if (tab === "overview" && !this._loadPromise) {
      void this._refreshAlerts();
    }
}

export async function load() {
    const initialLoad = !this._config;
    this._cachedStateNeedsRefresh = false;
    const readOnly = this._readOnly;
    const includeDiskUsage = !readOnly && this._activeTab === "settings";
    this._activityAlertsStale = false;
    this._loadPromise = Promise.all([
      readOnly ? Promise.resolve({}) : this._api.call({ type: "alert_manager/config/get" }),
      this._api.call({ type: "alert_manager/alerts/list" }),
      readOnly ? Promise.resolve([]) : this._api.call({ type: "alert_manager/packs/list" }),
      readOnly ? Promise.resolve({}) : this._api.call({ type: "alert_manager/history/config/get" }),
      readOnly ? Promise.resolve(null) : this._api.call({ type: "alert_manager/config/recovery/get" }),
      readOnly ? Promise.resolve({ last_24h: {} }) : this._api.call({
        type: "alert_manager/notifications/stats/get",
        ...(includeDiskUsage ? { include_disk_usage: true } : {}),
      }),
      this._api.call({ type: "config/label_registry/list" }).catch(() => []),
      this._fetchTranslations(this._language),
    ]);
    if (initialLoad) {
      this._loading = true;
      this._render();
    }
    try {
      [
        this._config,
        this._alerts,
        this._packs,
        this._historyConfig,
        this._configRecovery,
        this._notificationStats,
        this._labels,
      ] = await this._loadPromise;
      if (readOnly !== this._readOnly) {
        this._config = null;
        this._configRecovery = null;
        this._cachedStateNeedsRefresh = true;
        return;
      }
      if (readOnly) {
        this._packs = Object.keys(this._englishTranslations).flatMap((key) => {
          const match = key.match(/^component\.alert_manager\.config_panel\.packs\.([^.]+)\.name$/);
          return match ? [{ id: match[1], translation_key: match[1] }] : [];
        });
      }
      this._notificationStats ??= { last_24h: {} };
      this._monitoringEnabled = readOnly
        ? this._hass.states?.[integrationEntityId(this._alerts, "switch.alert_manager_main_monitoring")]?.state !== "off"
        : this._config.monitoring_enabled !== false;
      if (!readOnly) {
        this._resetSettingsDraft();
        this._resetAutomaticDraft();
      }
      this._syncSensor();
      this._notice = null;
      this._rememberPanelState();
      if (["history", "coherence", "rules"].includes(this._activeTab)) {
        this._refreshTabData(this._activeTab);
      }
    } catch (error) {
      this._notice = { kind: "error", text: this._errorText(error) };
    } finally {
      this._loading = false;
      this._loadPromise = null;
      if (initialLoad) {
        this._render();
      } else if (this._activeTab === "overview") {
        this._refreshOverviewData();
      } else if (this._activeTab === "rules") {
        this._refreshRulesData();
      } else {
        this._refreshUiState();
        if (this._activeTab === "settings") this._refreshNotificationProfileUsage();
        this._hydrateSelectors();
      }
      this._openAlertDeepLink();
      if (!readOnly && this._config && this._activeTab === "settings" && !includeDiskUsage) {
        void this._refreshNotificationStats();
      }
      const refreshAlerts = this._refreshAlertsAfterLoad;
      this._refreshAlertsAfterLoad = false;
      if (this._cachedStateNeedsRefresh && this.isConnected) void this._load();
      else if (refreshAlerts && this.isConnected && this._config) void this._refreshAlerts();
    }
}

// Defer one event-loop turn to combine sensor partitions from a single transition.
// Requests arriving during the fetch share exactly one pending trailing refresh.
async function refreshPanelData(panel, kind) {
    const promiseKey = `_${kind}RefreshPromise`;
    const requestedKey = `_${kind}RefreshRequested`;
    if (panel[promiseKey]) {
      if (panel[`_${kind}Fetching`]) panel[requestedKey] = true;
      return panel[promiseKey];
    }
    panel[promiseKey] = (async () => {
      do {
        panel[requestedKey] = false;
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (!panel.isConnected) break;
        panel[`_${kind}Fetching`] = true;
        try {
          if (kind === "alerts") panel._activityAlertsStale = false;
          panel[`_${kind}`] = await panel._api.call({
            type: `alert_manager/${kind}/list`,
            ...(kind === "history" && panel._activeTab === "history" && panel._historyStatisticsOpen
              ? { statistics_days: panel._historyStatisticsDays ?? 7 } : {}),
          });
          if (kind === "history") {
            panel._historyLoaded = true;
            refreshHistoryOccurrenceDetails.call(panel);
            panel._historyConfig = {
              retention_limit: panel._history.retention_limit, enabled: panel._history.enabled,
            };
            if (panel.isConnected && panel._activeTab === "history") panel._refreshHistoryData();
          } else {
            panel._syncSensor?.();
            panel._rememberPanelState();
            panel._openAlertDeepLink();
            if (panel.isConnected && (panel._activeTab === "overview" || (usesLiveAlerts(panel) && panel._historyLoaded))) {
              panel._refreshOverviewData();
            }
          }
        } catch (error) {
          if (kind === "alerts") panel._activityAlertsStale = true;
          panel._notice = { kind: "error", text: panel._errorText(error) };
          if (kind === "alerts" && panel.isConnected && usesActivity(panel)) panel._refreshUiState();
          if (kind === "history" && panel.isConnected && panel._activeTab === "history") {
            panel._historyLoaded = true;
            panel._refreshHistoryData();
          }
        } finally {
          panel[`_${kind}Fetching`] = false;
        }
      } while (panel[requestedKey] && panel.isConnected);
      return panel[`_${kind}`];
    })();
    try {
      return await panel[promiseKey];
    } finally {
      panel[promiseKey] = null;
    }
}

export function refreshHistory() {
    if (!this._hass) return this._history;
    return refreshPanelData(this, "history");
}

export async function refreshCoherence() {
    if (this._readOnly || !this._hass || this._coherenceLoadPromise) return this._coherenceLoadPromise;
    this._coherenceLoadPromise = this._api.call({
      type: "alert_manager/coherence/get",
    });
    try {
      this._coherence = await this._coherenceLoadPromise;
      this._coherenceLoaded = true;
      this._coherenceScannedAt = this._coherence?.scanned_at ?? this._coherenceScannedAt;
    } catch (error) {
      this._coherenceLoaded = true;
      this._notice = { kind: "error", text: this._errorText(error) };
    } finally {
      this._coherenceLoadPromise = null;
      if (this.isConnected && this._activeTab === "coherence") this._refreshCoherenceData();
    }
    return this._coherence;
}

export async function refreshNotificationStats() {
    if (this._readOnly || !this._hass || this._notificationStatsLoadPromise) {
      return this._notificationStatsLoadPromise;
    }
    this._notificationStatsLoadPromise = this._api.call({
      type: "alert_manager/notifications/stats/get",
      include_disk_usage: true,
    });
    try {
      this._notificationStats = await this._notificationStatsLoadPromise
        ?? { last_24h: {} };
      this._rememberPanelState();
    } catch (error) {
      this._notice = { kind: "error", text: this._errorText(error) };
    } finally {
      this._notificationStatsLoadPromise = null;
      if (this.isConnected && this._activeTab === "settings") {
        this._refreshNotificationProfileUsage();
      }
    }
    return this._notificationStats;
}

export function refreshAlerts() {
    if (!this._hass || !this._config) return this._alerts;
    return refreshPanelData(this, "alerts");
}

export async function call(message, successText) {
    this._busy = true;
    this._notice = null;
    this._refreshUiState();
    try {
      const result = await this._api.call(message);
      this._notice = successText ? { kind: "success", text: successText } : null;
      return result;
    } catch (error) {
      this._notice = { kind: "error", text: this._errorText(error) };
      return null;
    } finally {
      this._busy = false;
      this._refreshUiState();
    }
}

export function syncSensor() {
    const states = integrationStates(this._hass, this._alerts);
    const entityIds = [
      "sensor.alert_manager_main_active",
      "sensor.alert_manager_main_pending",
      "sensor.alert_manager_main_acknowledge",
      "switch.alert_manager_main_monitoring",
      "sensor.alert_manager_coherence_issue",
    ];
    if (entityIds.every((entityId) => states[entityId] === this._entityStates[entityId])) {
      return false;
    }
    const alertsChanged = entityIds.some((entityId) => {
      const previous = this._entityStates[entityId];
      const current = states[entityId];
      if (previous === current) return false;
      const { history_revision: _previousRevision, ...previousAttributes } = previous?.attributes ?? {};
      const { history_revision: _currentRevision, ...currentAttributes } = current?.attributes ?? {};
      return previous?.state !== current?.state
        || JSON.stringify(previousAttributes) !== JSON.stringify(currentAttributes);
    });
    this._entityStates = Object.fromEntries(
      entityIds.map((entityId) => [entityId, states[entityId]]),
    );
    const monitoringState = states["switch.alert_manager_main_monitoring"]?.state;
    if (monitoringState === "on" || monitoringState === "off") {
      this._monitoringEnabled = monitoringState === "on";
    }
    syncRuntimeMetadata.call(this, states);
    // Sensor attributes are intentionally compact and can be truncated to stay
    // below Recorder's limit. Counts remain immediate; complete rows come from
    // the coalesced WebSocket refresh triggered by this state change.
    if (this._monitoringEnabled) {
      const partitions = [
        ["sensor.alert_manager_main_active", "active_count"],
        ["sensor.alert_manager_main_pending", "pending_count"],
        ["sensor.alert_manager_main_acknowledge", "acknowledge_count"],
      ];
      for (const [entityId, countKey] of partitions) {
        const state = states[entityId];
        if (!state) continue;
        this._alerts[countKey] = Number(state.state ?? 0);
      }
    }
    return alertsChanged;
}
