import { refreshActivity, renderActivityPanel } from "./alert-activity.js";
import { esc } from "../utils/escaping.js";
import { integrationEntityId } from "../utils/integration-entities.js";

export function startupStatusText(startup, t, durationText, now = Date.now()) {
    if (!startup?.in_progress) return null;
    const finishesAt = Date.parse(startup.stabilization_until);
    if (!Number.isFinite(finishesAt)) return t("overview.startup_waiting");
    const seconds = Math.max(0, Math.ceil((finishesAt - now) / 1000));
    if (seconds === 0) return t("overview.startup_waiting");
    return t("overview.startup_in_progress", { duration: durationText(seconds) });
}

export function startupBannerMarkup(startup, t, durationText, now = Date.now()) {
    const text = startupStatusText(startup, t, durationText, now);
    return text
      ? `<ha-alert class="page-alert startup-alert" alert-type="info" role="status"><span data-startup-countdown>${esc(text)}</span></ha-alert>`
      : "";
}

export function refreshStartupBanner() {
    const container = this.shadowRoot?.querySelector?.("[data-startup-banner]");
    if (!container) return;
    const text = startupStatusText(
      this._alerts.startup,
      (key, replacements) => this._t(key, replacements),
      (seconds) => this._durationText(seconds),
    );
    const countdown = container.querySelector?.("[data-startup-countdown]");
    if (countdown && text) {
      countdown.textContent = text;
      return;
    }
    container.innerHTML = text
      ? startupBannerMarkup(
        this._alerts.startup,
        (key, replacements) => this._t(key, replacements),
        (seconds) => this._durationText(seconds),
      )
      : "";
}

export function refreshOverviewData() {
    const detailsDialog = this._alertDetailsDialog;
    if (detailsDialog?.alertKind === "overview" && !detailsDialog.reevaluating) {
      const updatedRow = this._tableRows("overview").find(
        (row) => row.id === detailsDialog.alertId,
      );
      if (!updatedRow) {
        this._closeAlertDetailsDialog();
      } else {
        this._updateAlertDrawer(detailsDialog, updatedRow);
      }
    }
    if (!refreshActivity(this, true) && this._activeTab === "overview") this._render();
}

export function renderOverviewPanel() {
    return renderActivityPanel(this, "overview");
}

export async function bulkAlertAction(service) {
    if (this._busy) return;
    const compatibleStatus = service === "acknowledge" ? "active" : "acknowledged";
    const rows = this._tableRows("overview").filter((row) => (
      this._selectedAlertIds.has(row.id) && row.status === compatibleStatus
    ));
    if (!rows.length) return;
    this._busy = true;
    this._notice = null;
    this._refreshUiState();
    try {
      await this._api.call({
        type: "alert_manager/alerts/acknowledgement/update",
        alert_ids: rows.map((row) => row.id),
        acknowledged: service === "acknowledge",
      });
      for (const row of rows) {
        this._applyOptimisticAcknowledgement(row.id, service === "acknowledge");
        this._selectedAlertIds.delete(row.id);
      }
      this._notice = {
        kind: "success",
        text: this._t(
          service === "acknowledge" ? "table.selection.acknowledged_result" : "table.selection.unacknowledged_result",
          { count: rows.length },
        ),
      };
    } catch (error) {
      this._notice = { kind: "error", text: this._errorText(error) };
    } finally {
      this._busy = false;
      this._refreshOverviewData();
      this._refreshUiState();
    }
}

export function applyOptimisticAcknowledgement(alertId, acknowledged) {
    const fromKey = acknowledged ? "alerts" : "acknowledge";
    const toKey = acknowledged ? "acknowledge" : "alerts";
    const index = (this._alerts[fromKey] ?? []).findIndex((alert) => alert.id === alertId);
    if (index < 0) return;
    const [alert] = this._alerts[fromKey].splice(index, 1);
    const updated = acknowledged
      ? {
        ...alert,
        acknowledged: true,
        acknowledged_at: new Date().toISOString(),
        acknowledged_by: this._hass?.user?.name || null,
      }
      : {
        ...alert,
        acknowledged: false,
        acknowledged_at: null,
        acknowledged_by: null,
        acknowledged_until: null,
      };
    this._alerts[toKey] = [...(this._alerts[toKey] ?? []), updated];
    this._alerts.active_count = this._alerts.alerts.length;
    this._alerts.acknowledge_count = this._alerts.acknowledge.length;
}

export async function updateAlertAcknowledgement(service, alertId, duration = null) {
    if (this._busy || !["acknowledge", "unacknowledge"].includes(service)) return false;
    const expectedStatus = service === "acknowledge" ? "active" : "acknowledged";
    const row = this._tableRows("overview").find((item) => item.id === alertId);
    if (!row || row.status !== expectedStatus) return false;
    this._busy = true;
    this._notice = null;
    this._refreshUiState();
    try {
      if (duration !== null) {
        await this._api.acknowledgeFor(alertId, duration);
        await this._refreshAlerts();
      } else {
        await this._hass.callService("alert_manager", service, { alert_id: alertId });
        this._applyOptimisticAcknowledgement(alertId, service === "acknowledge");
      }
      this._notice = {
        kind: "success",
        text: this._t(service === "acknowledge"
          ? "success.alert_acknowledged"
          : "success.alert_unacknowledged"),
      };
      return true;
    } catch (error) {
      this._notice = { kind: "error", text: this._errorText(error) };
      return false;
    } finally {
      this._busy = false;
      this._refreshOverviewData();
      this._refreshUiState();
    }
}

export async function handleOverviewAction(action, button) {
  if (action === "bulk-acknowledge" || action === "bulk-unacknowledge") {
    await this._bulkAlertAction(action === "bulk-acknowledge" ? "acknowledge" : "unacknowledge");
    return true;
  }
  if (action === "filter-summary-status") {
    const status = button.dataset.status;
    if (!["active", "pending", "acknowledged"].includes(status)) return true;
    const selectedStatuses = this._filterValues(this._tableState.overview.filters.status);
    this._tableState.overview.filters.status = selectedStatuses.length === 1
      && selectedStatuses[0] === status
      ? []
      : [status];
    this._activityLimit = 50;
    this._selectedAlertIds.clear();
    refreshActivity(this);
    return true;
  }
  if (action === "enable-monitoring") {
    if (this._busy) return true;
    this._busy = true;
    this._refreshUiState();
    try {
      await this._hass.callService("switch", "turn_on", {
        entity_id: integrationEntityId(this._alerts, "switch.alert_manager_main_monitoring"),
      });
      this._monitoringEnabled = true;
      if (this._config) this._config.monitoring_enabled = true;
    } catch (error) {
      this._notice = { kind: "error", text: this._errorText(error) };
    } finally {
      this._busy = false;
      this._refreshUiState();
    }
    return true;
  }
  return false;
}
