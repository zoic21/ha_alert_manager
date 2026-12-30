import { liveSignature, detailMeasure } from "./alert-measure.js";
import { entityDisplayName, sequenceCountdown } from "../utils/formatting.js";
import { navigate } from "../utils/navigation.js";
export { navigate };
import { renderDrawerResizeHandle, renderSideDrawer, syncSideDrawer } from "./configuration-drawer.js";
import { alertLabelIds } from "../utils/alert-labels.js";
import { handleAutomaticAction } from "../views/automatic.js";
import { handleHistoryAction } from "../views/history.js";
import { AUTOMATIC_ALERT_APPEARANCE, MAX_DURATION_SECONDS, alertAppearance, alertThemeColor, MDI_CLOSE, MDI_DOTS_VERTICAL, MDI_FILTER_VARIANT_REMOVE, TABS, TRANSITION_RULE_SOURCES } from "../utils/constants.js";
import { durationFieldValue, hydrateDurationFields, renderDurationControl } from "./duration-field.js";
import { esc } from "../utils/escaping.js";
import { DEFAULT_TABLE_STATE, REQUIRED_COLUMNS } from "../utils/table-preferences.js";
import { mobileTablePageStyles, mobileDataTableStyles } from "../styles/responsive-styles.js";

const healthPage = { backups: "/config/backup", system_health: "/config/repairs" };
const withoutEntity = (type) => type === "integration_errors" || Object.hasOwn(healthPage, type);

export function disconnectMobileTableLayout() {
    this._mobileTableLayoutObserver?.disconnect();
    this._mobileTableLayoutObserver = null;
    this._mobileTableLayoutToken = null;
}

export async function syncMobileTableLayout() {
    disconnectMobileTableLayout.call(this);
    const tablePage = this.shadowRoot?.querySelector?.("hass-tabs-subpage-data-table");
    if (!tablePage) return;
    const token = this._mobileTableLayoutToken = {};
    await tablePage.updateComplete;
    if (this._mobileTableLayoutToken !== token) return;
    const nativeTable = tablePage.shadowRoot?.querySelector?.("ha-data-table");
    if (!nativeTable) return;
    nativeTable.autoHeight = Boolean(this._narrow);
    await nativeTable.updateComplete;
    if (this._mobileTableLayoutToken !== token || !nativeTable.shadowRoot) return;
    for (const [root, css] of [
      [tablePage.shadowRoot, mobileTablePageStyles],
      [nativeTable.shadowRoot, mobileDataTableStyles],
    ]) {
      if (!root || root.querySelector("[data-mobile-table-layout-style]")) continue;
      const style = document.createElement("style");
      style.setAttribute("data-mobile-table-layout-style", "");
      style.textContent = css;
      root.append(style);
    }
    if (!this._narrow) return;
    const updateHeight = () => {
      const virtualizer = nativeTable.shadowRoot.querySelector("lit-virtualizer");
      // HA includes an empty trailing row. Count group headers and collapsed
      // groups from the native rows, rather than the unfiltered source data.
      const rows = Math.max(1, (virtualizer?.items?.length ?? 1) - 1);
      const value = String(rows);
      if (nativeTable.style.getPropertyValue("--alert-manager-table-rows") !== value) {
        nativeTable.style.setProperty("--alert-manager-table-rows", value);
      }
    };
    updateHeight();
    this._mobileTableLayoutObserver = new MutationObserver(updateHeight);
    this._mobileTableLayoutObserver.observe(nativeTable.shadowRoot, {
      childList: true, subtree: true, attributes: true, attributeFilter: ["style"],
    });
}

export function refreshAlertTableData(kind, tablePage) {
    const sourceRows = kind === "overview"
      ? this._tableRows("overview")
      : this._tableRows("history", this._history?.events ?? []);
    const visibleRows = this._filteredTableRows(kind, sourceRows, false);
    tablePage.hass = this._hass;
    tablePage.data = this._nativeTableData(kind, visibleRows);
    tablePage._alertManagerRows = visibleRows;
    const selectedIds = kind === "overview" ? this._selectedAlertIds : this._selectedHistoryIds;
    const availableIds = new Set(sourceRows.map((row) => row.id));
    for (const id of selectedIds) {
      if (!availableIds.has(id)) selectedIds.delete(id);
    }
    tablePage.selected = selectedIds.size;
    tablePage.noDataText = sourceRows.length
      ? this._t("table.empty_filtered")
      : this._t(kind === "history" ? "history.empty" : "table.empty_current");
}

export function loadNativeDateRangePicker() {
    if (customElements.get("ha-date-range-picker")) return Promise.resolve();
    if (this._dateRangePickerPromise) return this._dateRangePickerPromise;
    const homeAssistant = document.querySelector?.("home-assistant");
    const main = homeAssistant?.shadowRoot?.querySelector?.("home-assistant-main");
    const resolver = main?.shadowRoot?.querySelector?.("partial-panel-resolver");
    const historyPath = Object.values(this._hass?.panels ?? {})
      .find((panel) => panel.component_name === "history")?.url_path;
    const loadHistory = historyPath
      ? resolver?.routerOptions?.routes?.[historyPath]?.load
      : undefined;
    this._dateRangePickerPromise = typeof loadHistory === "function"
      ? Promise.resolve(loadHistory()).catch(() => undefined)
      : Promise.resolve();
    return this._dateRangePickerPromise;
}

export function configureDateRangePicker(kind, container) {
    if (container.querySelector("ha-date-range-picker")) return;
    const prefix = container.dataset.tableDateRange;
    if (!prefix) return;
    const fromKey = `${prefix}From`;
    const toKey = `${prefix}To`;
    // Set required dates before connecting the native element: lazy upgrades
    // can render immediately, before a promise callback hydrates their properties.
    const picker = document.createElement("ha-date-range-picker");
    picker.startDate = new Date(container.dataset.tableRangeStart);
    picker.endDate = new Date(container.dataset.tableRangeEnd);
    picker.extendedPresets = true;
    picker.timePicker = true;
    picker.backdrop = true;
    picker.addEventListener("value-changed", (event) => {
      const startDate = event.detail?.value?.startDate;
      const endDate = event.detail?.value?.endDate;
      if (!(startDate instanceof Date) || !Number.isFinite(startDate.getTime())
        || !(endDate instanceof Date) || !Number.isFinite(endDate.getTime())) return;
      this._tableState[kind].filters[fromKey] = startDate.toISOString();
      this._tableState[kind].filters[toKey] = endDate.toISOString();
      this._filterPaneKind = kind;
      this._render();
    });
    container.replaceChildren(picker);
}

export function restoreNativeTableSelection(tablePage, selectedIds) {
    if (!selectedIds.size) return;
    Promise.resolve(tablePage.updateComplete).then(() => {
      const nativeTable = tablePage.shadowRoot?.querySelector?.("ha-data-table");
      if (!nativeTable) return;
      // HA exposes clear/select-all, but no public setter for a retained selection.
      nativeTable._checkedRows = [...selectedIds];
      nativeTable.requestUpdate?.();
    });
}

export function hydrateDataTables() {
    for (const kind of ["overview", "history"]) {
      const tablePage = this.shadowRoot.querySelector(`[data-alert-table-page="${kind}"]`);
      if (!tablePage) continue;
      const sourceRows = kind === "overview"
        ? this._tableRows("overview")
        : this._tableRows("history", this._history?.events ?? []);
      const visibleRows = this._filteredTableRows(kind, sourceRows, false);
      const allowedColumns = Object.keys(this._tableColumns(kind));
      const hiddenColumns = allowedColumns.filter((column) => !this._tableState[kind].columns.includes(column));
      const orderedColumns = [...this._tableState[kind].columns, ...hiddenColumns];
      const data = this._nativeTableData(kind, visibleRows);
      tablePage.hass = this._hass;
      tablePage.narrow = Boolean(this._narrow);
      tablePage.tabs = this._tabs();
      tablePage.route = { prefix: "", path: TABS.find((tab) => tab.id === kind)?.path ?? TABS[0].path };
      tablePage.mainPage = !this._readOnly;
      tablePage.backPath = undefined;
      tablePage.backCallback = undefined;
      tablePage.id = "id";
      tablePage.columns = this._nativeTableColumns(kind);
      tablePage.columnOrder = orderedColumns;
      tablePage.hiddenColumns = hiddenColumns;
      tablePage.data = data;
      // Native table rows omit nested source data to keep search lightweight.
      // Detail dialogs need the complete row, including recorded evidence.
      tablePage._alertManagerRows = visibleRows;
      tablePage.filter = this._tableState[kind].search;
      tablePage.searchLabel = this._t("table.search");
      tablePage.filters = this._filterCount(kind);
      const selectionKey = kind === "overview" ? "_selectedAlertIds" : "_selectedHistoryIds";
      const selectionMode = kind === "overview" ? this._selectionMode : this._historySelectionMode;
      tablePage.selected = this[selectionKey].size;
      tablePage.initialGroupColumn = this._nativeGroupColumn(this._tableState[kind].groupBy);
      tablePage.initialSorting = {
        column: this._nativeSortColumn(this._tableState[kind].sortBy),
        direction: this._tableState[kind].sortDirection,
      };
      tablePage.initialCollapsedGroups = [...this._collapsedTableGroups]
        .filter((key) => key.startsWith(`${kind}:`))
        .map((key) => key.slice(kind.length + 1));
      tablePage.selectable = !this._readOnly;
      tablePage.clickable = true;
      tablePage.showFilters = this._filterPaneKind === kind;
      tablePage._selectMode = !this._readOnly && Boolean(selectionMode);
      tablePage.noDataText = sourceRows.length
        ? this._t("table.empty_filtered")
        : this._t(kind === "history" ? "history.empty" : "table.empty_current");
      tablePage.addEventListener("search-changed", (event) => {
        this._tableState[kind].search = String(event.detail?.value ?? "");
      });
      tablePage.addEventListener("clear-filter", () => {
        this._resetTableFilters(kind);
        this._filterPaneKind = kind;
        this._render();
      });
      tablePage.addEventListener("collapsed-changed", (event) => {
        for (const key of [...this._collapsedTableGroups]) {
          if (key.startsWith(`${kind}:`)) this._collapsedTableGroups.delete(key);
        }
        for (const group of event.detail?.value ?? []) this._collapsedTableGroups.add(`${kind}:${group}`);
      });
      tablePage.addEventListener("sorting-changed", (event) => {
        const column = this._tableSortStateColumn(event.detail?.column);
        if (!column || !event.detail?.direction) return;
        this._tableState[kind].sortBy = column;
        this._tableState[kind].sortDirection = event.detail.direction;
        this._saveTablePreferences();
      });
      tablePage.addEventListener("grouping-changed", (event) => {
        this._tableState[kind].groupBy = this._tableStateGroupColumn(event.detail?.value);
        this._saveTablePreferences();
      });
      tablePage.addEventListener("columns-changed", (event) => {
        const order = event.detail?.columnOrder;
        const hidden = new Set(event.detail?.hiddenColumns ?? []);
        if (!Array.isArray(order)) {
          this._tableState[kind].columns = [...DEFAULT_TABLE_STATE[kind].columns];
        } else {
          this._tableState[kind].columns = order.filter((column) => (
            allowedColumns.includes(column) && !hidden.has(column)
          ));
          for (const required of REQUIRED_COLUMNS) {
            if (!this._tableState[kind].columns.includes(required)) {
              this._tableState[kind].columns.push(required);
            }
          }
        }
        this._saveTablePreferences();
      });
      tablePage.addEventListener("row-click", (event) => {
        const row = tablePage._alertManagerRows?.find(
          (item) => String(item.id) === String(event.detail?.id),
        );
        if (row) this._openAlertDetails(kind, row);
      });
      tablePage.addEventListener("selection-changed", (event) => {
        const selected = new Set((event.detail?.value ?? []).map(String));
        if (selected.size === this[selectionKey].size
          && [...selected].every((id) => this[selectionKey].has(id))) return;
        this[selectionKey] = selected;
        this._updateSelectionToolbar();
      });
      if (selectionMode && this[selectionKey].size && tablePage.shadowRoot) {
        restoreNativeTableSelection(tablePage, this[selectionKey]);
      }
      hydrateAlertFilters(this, tablePage, kind);
    }
}

export function hydrateAlertFilters(panel, tablePage, kind) {
  tablePage.querySelectorAll("ha-checkbox[data-table-filter-option]").forEach((checkbox) => {
    const key = checkbox.dataset.tableFilterOption;
    const value = checkbox.dataset.filterValue;
    checkbox.checked = panel._filterValues(panel._tableState[kind].filters[key]).includes(value);
    checkbox.addEventListener("change", (event) => {
      event.stopPropagation();
      const selected = new Set(panel._filterValues(panel._tableState[kind].filters[key]));
      if (checkbox.checked) selected.add(value);
      else selected.delete(value);
      panel._tableState[kind].filters[key] = [...selected];
      panel._filterPaneKind = kind;
      panel._render();
    });
  });
  tablePage.querySelectorAll("[data-table-date-range]").forEach((picker) => {
    if (customElements.get("ha-date-range-picker") || typeof customElements.whenDefined !== "function") {
      panel._configureDateRangePicker(kind, picker);
      return;
    }
    panel._loadNativeDateRangePicker().then(() => {
      if (picker.isConnected && customElements.get("ha-date-range-picker")) {
        panel._configureDateRangePicker(kind, picker);
      }
    });
  });
}

export function updateSelectionToolbar() {
    const historyPage = this.shadowRoot.querySelector('[data-alert-table-page="history"]');
    if (historyPage) {
      const count = (this._history?.events ?? [])
        .filter((event) => this._selectedHistoryIds.has(event.event_id)).length;
      const button = historyPage.querySelector('[data-action="delete-history"]');
      if (button) {
        button.hidden = count === 0;
        const label = button.querySelector?.("[data-action-label]") ?? button;
        label.textContent = this._t("history.delete_selected", { count });
      }
      historyPage.selected = count;
      return;
    }
    const selectedRows = this._tableRows("overview").filter((row) => this._selectedAlertIds.has(row.id));
    const acknowledgeCount = selectedRows.filter((row) => row.status === "active").length;
    const unacknowledgeCount = selectedRows.filter((row) => row.status === "acknowledged").length;
    const count = this.shadowRoot.querySelector("[data-selection-count]");
    if (count) count.textContent = this._t("table.selection.count", { count: selectedRows.length });
    const acknowledge = this.shadowRoot.querySelector('[data-selection-action="acknowledge"]');
    if (acknowledge) {
      acknowledge.hidden = acknowledgeCount === 0;
      const label = acknowledge.querySelector?.("[data-action-label]") ?? acknowledge;
      label.textContent = this._t("table.selection.acknowledge", { count: acknowledgeCount });
    }
    const unacknowledge = this.shadowRoot.querySelector('[data-selection-action="unacknowledge"]');
    if (unacknowledge) {
      unacknowledge.hidden = unacknowledgeCount === 0;
      const label = unacknowledge.querySelector?.("[data-action-label]") ?? unacknowledge;
      label.textContent = this._t("table.selection.unacknowledge", { count: unacknowledgeCount });
    }
    const tablePage = this.shadowRoot.querySelector('[data-alert-table-page="overview"]');
    if (tablePage) tablePage.selected = selectedRows.length;
}

export function tableColumns(kind) {
    const all = {
      status: { label: this._t("table.columns.status") },
      device: { label: this._t("table.columns.device") },
      entity: { label: this._t("table.columns.entity") },
      entity_id: { label: this._t("table.columns.entity_id") },
      value: { label: this._t("table.columns.value") },
      condition: { label: this._t("table.columns.condition") },
      detected: { label: this._t("table.columns.detected") },
      area: { label: this._t("table.columns.area") },
      rule: { label: this._t("table.columns.rule") },
      integration: { label: this._t("table.columns.integration") },
      message: { label: this._t("table.columns.message") },
      timeline: { label: this._t("table.columns.timeline") },
      resolved: { label: this._t("table.columns.resolved") },
      duration: { label: this._t("table.columns.duration") },
    };
    const allowed = kind === "overview"
      ? ["status", "entity", "device", "rule", "integration", "timeline", "entity_id", "value", "condition", "detected", "area", "message"]
      : ["status", "entity", "device", "rule", "integration", "detected", "entity_id", "value", "condition", "resolved", "duration", "area", "message"];
    return Object.fromEntries(allowed.map((column) => [column, all[column]]));
}

export function alertRuleName(alert) {
    if (alert.type === "coherence") return this._t("coherence.title");
    if (alert.rule_name && alert.rule_name !== alert.type) return alert.rule_name;
    const pack = this._packs.find((item) => item.id === alert.type);
    return pack ? this._t(`packs.${pack.translation_key}.name`) : (alert.rule_name || alert.type || "—");
}

export function displayValue(value, unit, entityId) {
    if (value === undefined || value === null || value === "") return "—";
    const state = this._hass?.states?.[entityId];
    const numeric = (typeof value === "number" || typeof value === "string")
      && String(value).trim() !== "" && Number.isFinite(Number(value));
    // Use HA's registry precision and locale without relabelling historical units.
    if (numeric && state && typeof this._hass.formatEntityState === "function"
      && (unit ?? "") === (state.attributes?.unit_of_measurement ?? "")) {
      return this._hass.formatEntityState(state, String(value));
    }
    const rendered = typeof value === "object" ? JSON.stringify(value) : String(value);
    return unit ? `${rendered} ${unit}` : rendered;
}

function attributeValue(attributes, path) {
    if (!attributes || !path) return [false, null];
    if (Object.hasOwn(attributes, path)) return [true, attributes[path]];
    if (!path.includes(".")) return [false, null];

    let values = [attributes];
    let usedWildcard = false;
    for (const segment of path.split(".")) {
      const nextValues = [];
      if (segment === "*") {
        usedWildcard = true;
        for (const value of values) {
          if (Array.isArray(value)) nextValues.push(...value);
        }
      } else {
        for (const value of values) {
          if (value && typeof value === "object" && Object.hasOwn(value, segment)) {
            nextValues.push(value[segment]);
          }
        }
      }
      if (!nextValues.length) return [false, null];
      values = nextValues;
    }
    return [true, usedWildcard ? values : values[0]];
}

function alertCurrentValue(row) {
    const state = this._hass?.states?.[row.entityId];
    if (!state) return "—";
    let value = state.state;
    const source = row.source?.source;
    if (["attribute", "attribute_variation", "attribute_transition"].includes(source)
      || (["value", "value_variation", "value_transition", "value_sequence"].includes(source) && row.source?.attribute)) {
      const [found, attribute] = attributeValue(
        state.attributes,
        row.source?.attribute,
      );
      if (!found) return "—";
      value = attribute;
    }
    const unit = state.attributes?.unit_of_measurement ?? row.source?.unit;
    return this._displayValue(value, unit, row.entityId);
}

export function entityMetadata(source, labelRegistry) {
    const entityId = source.entity_id || "";
    const entity = this._hass?.entities?.[entityId];
    const domain = entityId.includes(".") ? entityId.split(".", 1)[0] : "";
    const integration = source.integration || entity?.platform || "";
    const labelIds = alertLabelIds(source, this._hass);
    const labels = source.resolved_at && Array.isArray(source.label_metadata)
      ? source.label_metadata : labelMetadata(labelIds, labelRegistry);
    return { domain, integration, labels };
}

export function integrationLabel(integration) {
    if (!integration) return "";
    return this._hass?.localize?.(`component.${integration}.title`)
      || String(integration).replaceAll("_", " ");
}

export function tableRows(kind, historyEvents = []) {
    const labelRegistry = new Map(
      (Array.isArray(this._labels) ? this._labels : []).map((label) => (
        [String(label.label_id), label]
      )),
    );
    const create = (source, status, history = false) => {
      const metadata = this._entityMetadata(source, labelRegistry);
      const entityName = history ? (source.entity_name || source.entity_id)
        : source.type === "coherence" ? source.name || source.entity_id
          : entityDisplayName(this._hass, source.entity_id, source.name);
      const value = history ? source.trigger_value : source.value;
      const condition = history ? this._historyConditionText(source) : this._conditionText(source);
      const rule = history ? this._historyRuleName(source) : this._alertRuleName(source);
      const renderedMessage = source.type === "rule"
        ? (source.message || "")
        : (source.condition_key ? condition : (source.message || ""));
      const message = String(renderedMessage).trim() === String(condition).trim()
        ? ""
        : renderedMessage;
      const finalLabel = history
        ? this._t(source.acknowledged ? "history.resolved_acknowledged" : "history.resolved")
        : this._t(`table.status.${status}`);
      const row = {
        id: history ? source.event_id : source.id,
        alertId: source.id,
        alertType: source.type,
        source,
        status,
        statusGroupLabel: finalLabel,
        statusLabel: finalLabel,
        entityId: withoutEntity(source.type) ? "" : source.entity_id || "",
        entityName: entityName || source.entity_id || "—",
        deviceId: source.device_id || "",
        device: source.device_name || "",
        area: source.area || "",
        ruleId: source.rule_id || "",
        customRule: source.type === "rule",
        rule,
        integration: metadata.integration,
        integrationLabel: this._integrationLabel(metadata.integration),
        domain: metadata.domain,
        labels: metadata.labels,
        labelIds: metadata.labels.map((label) => label.id),
        message,
        value: withoutEntity(source.type) ? "" : this._displayValue(value, source.unit, source.entity_id),
        rawValue: value,
        condition,
        sequenceProgress: !history && source.condition_key === "rule.sequence_pending"
          ? this._t("alert_details.sequence_progress", source.condition_params ?? {}) : "",
        detected: source.detected_at || "",
        activated: history ? source.active_at : source.active_since,
        expiresAt: source.expires_at,
        lastOccurrence: source.condition_params?.last_occurrence,
        automaticResolution: source.condition_params?.resolution_reason === "automatic",
        resolved: history ? source.resolved_at : "",
        due: history ? "" : source.due_at,
        duration: history ? Number(source.total_duration_seconds ?? 0) : 0,
        acknowledged: history ? source.acknowledged === true : status === "acknowledged",
        notifications: source.notifications,
        acknowledgementHistory: source.acknowledgement_history,
        acknowledgedAt: source.acknowledged_at || "",
        acknowledgedBy: source.acknowledged_by || "",
        acknowledgedUntil: source.acknowledged_until || "",
      };
      row.search = [
        row.rule, row.entityName, row.entityId, row.device, row.area, row.message,
        row.condition, row.value, row.statusLabel, row.integration, row.integrationLabel,
        row.domain, ...row.labels.flatMap((label) => [label.id, label.name]),
      ].join(" ").toLocaleLowerCase(this._language);
      return row;
    };
    if (kind === "history") {
      return historyEvents.map((event) => create(event, "resolved", true));
    }
    return [
      ...(this._alerts.alerts ?? []).map((alert) => create(alert, "active")),
      ...(this._alerts.pending ?? []).map((alert) => create(alert, "pending")),
      ...(this._alerts.acknowledge ?? []).map((alert) => create(alert, "acknowledged")),
    ];
}

const alertTableFacets = [
  "status", "device", "area", "rule", "integration", "labels", "exclude_labels", "exclude_packs",
  "domain", "entity", "alert", "profile",
];

export function filterCount(kind) {
    const filters = this._tableState[kind].filters;
    const facets = alertTableFacets
      .filter((key) => this._filterValues(filters[key]).length > 0).length;
    const detected = filters.detectedFrom || filters.detectedTo ? 1 : 0;
    const resolved = kind === "history" && (filters.resolvedFrom || filters.resolvedTo) ? 1 : 0;
    const active = kind === "history" && (filters.activeFrom || filters.activeTo) ? 1 : 0;
    return facets + detected + resolved + active;
}

export function filterValues(value) {
    if (Array.isArray(value)) return value.map(String).filter(Boolean);
    return value === undefined || value === null || value === "" ? [] : [String(value)];
}

export function resetTableFilters(kind) {
    Object.keys(this._tableState[kind].filters).forEach((key) => {
      this._tableState[kind].filters[key] = ["detectedFrom", "detectedTo", "resolvedFrom", "resolvedTo", "activeFrom", "activeTo"].includes(key)
        ? ""
        : [];
    });
}

export function filteredTableRows(kind, rows, includeSearch = true) {
    const state = this._tableState[kind];
    const query = includeSearch ? state.search.trim().toLocaleLowerCase(this._language) : "";
    const filters = state.filters;
    const selected = Object.fromEntries(
      alertTableFacets.map((key) => [key, new Set(this._filterValues(filters[key]))]),
    );
    const filtered = rows.filter((row) => {
      if (kind === "history" && !activePeriodMatches(row.activated, row.resolved, filters.activeFrom, filters.activeTo)) return false;
      if (query && !row.search.includes(query)) return false;
      if (selected.alert.size && !selected.alert.has(row.alertId)) return false;
      if (kind === "history" && selected.profile.size
        && !Object.keys(historyAssociatedProfiles(row)).some((id) => selected.profile.has(`id:${id}`))) return false;
      if (selected.status.size && !selected.status.has(row.status)) return false;
      if (selected.device.size && !selected.device.has(row.device)
        && !selected.device.has(historyFacetValue(row, "device"))) return false;
      if (selected.area.size && !selected.area.has(row.area)) return false;
      if (selected.rule.size && !selected.rule.has(row.rule)
        && !(kind === "history" && selected.rule.has(historyFacetValue(row, "rule")))) return false;
      if (selected.integration.size && !selected.integration.has(row.integration)
        && !(kind === "history" && selected.integration.has(historyFacetValue(row, "integration")))) return false;
      if (selected.labels.size && !row.labelIds.some((label) => selected.labels.has(label))) return false;
      if (selected.exclude_labels.size && row.labelIds.some((label) => selected.exclude_labels.has(label))) return false;
      if (selected.exclude_packs.has(row.source?.type)) return false;
      if (selected.domain.size && !selected.domain.has(row.domain)) return false;
      if (selected.entity.size && !selected.entity.has(row.entityId)
        && !(kind === "history" && selected.entity.has(historyFacetValue(row, "entity")))) return false;
      if (!this._dateMatches(row.detected, filters.detectedFrom, filters.detectedTo)) return false;
      if (kind === "history" && !this._dateMatches(row.resolved, filters.resolvedFrom, filters.resolvedTo)) return false;
      return true;
    });
    const direction = state.sortDirection === "asc" ? 1 : -1;
    return filtered.sort((left, right) => direction * this._compareTableRows(left, right, state.sortBy));
}

function dateFilterBoundary(date, endOfDay) {
    if (!date) return undefined;
    const value = /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? `${date}T${endOfDay ? "23:59:59.999" : "00:00:00"}` : date;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : undefined;
}

export function activePeriodMatches(activeAt, resolvedAt, from, to) {
    if (!from && !to) return true;
    const active = Date.parse(activeAt);
    const resolved = Date.parse(resolvedAt);
    if (!Number.isFinite(active) || !Number.isFinite(resolved)) return false;
    const start = dateFilterBoundary(from, false);
    const end = dateFilterBoundary(to, true);
    // Same half-open active overlap as the history statistics calculation.
    if (start !== undefined && (resolved < start || (resolved === start && active < start))) return false;
    return end === undefined || active < end;
}

function historyFacetValue(row, key) {
    const field = { device: "device_id", rule: "rule_id", entity: "entity_id", integration: "integration" }[key];
    return `id:${row.source[field] || ""}`;
}

function historyAssociatedProfiles(row) {
    const notifications = row.source?.notifications;
    return { ...notifications?.alert?.profiles, ...notifications?.reminder?.profiles, ...notifications?.resolved?.profiles };
}

export function historyFacetOptions(rows, key, t) {
    if (key === "profile") return [...new Map(rows.flatMap((row) =>
      Object.entries(historyAssociatedProfiles(row)).filter(([id]) => id).map(([id, name]) =>
        [id, { value: `id:${id}`, label: name || id }]))).values()];
    const labelKey = { device: "device", rule: "rule", entity: "entityName", integration: "integrationLabel" }[key];
    return [...new Map(rows.map((row) => {
      const value = historyFacetValue(row, key);
      return [value, { value, label: value === "id:" ? t("history.statistics.unknown") : row[labelKey] || value.slice(3) }];
    })).values()];
}

export function dateMatches(value, from, to) {
    if (!from && !to) return true;
    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp)) return false;
    const start = dateFilterBoundary(from, false);
    const end = dateFilterBoundary(to, true);
    if (start !== undefined && timestamp < start) return false;
    if (end !== undefined && timestamp > end) return false;
    return true;
}

export function compareTableRows(left, right, key) {
    if (key === "status") {
      const rank = { active: 0, pending: 1, acknowledged: 2, resolved: 3 };
      return (rank[left.status] ?? 99) - (rank[right.status] ?? 99);
    }
    if (["detected", "activated", "resolved", "due"].includes(key)) {
      return (Date.parse(left[key]) || 0) - (Date.parse(right[key]) || 0);
    }
    if (key === "remaining") return (Date.parse(left.due) || 0) - (Date.parse(right.due) || 0);
    if (key === "value") {
      const leftNumber = typeof left.rawValue === "number" ? left.rawValue : Number(left.rawValue);
      const rightNumber = typeof right.rawValue === "number" ? right.rawValue : Number(right.rawValue);
      if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) return leftNumber - rightNumber;
    }
    return String(left[key] ?? "").localeCompare(String(right[key] ?? ""), this._language, {
      numeric: true,
      sensitivity: "base",
    });
}

export function renderSelectionActions(kind, sourceRows) {
    const selectedRows = kind === "overview"
      ? sourceRows.filter((row) => this._selectedAlertIds.has(row.id))
      : [];
    const acknowledgeCount = selectedRows.filter((row) => row.status === "active").length;
    const unacknowledgeCount = selectedRows.filter((row) => row.status === "acknowledged").length;
    if (this._readOnly) return "";
    return kind === "overview" ? `<div class="am-selection-actions">
        <ha-button appearance="plain" variant="brand" data-action="bulk-acknowledge" title="${esc(this._t("overview.acknowledge"))}" data-selection-action="acknowledge" ${acknowledgeCount ? "" : "hidden"} ${this._busy ? "disabled" : ""}><span data-action-label>${esc(this._t("table.selection.acknowledge", { count: acknowledgeCount }))}</span></ha-button>
        <ha-button appearance="plain" variant="danger" data-action="bulk-unacknowledge" title="${esc(this._t("overview.unacknowledge"))}" data-selection-action="unacknowledge" ${unacknowledgeCount ? "" : "hidden"} ${this._busy ? "disabled" : ""}><span data-action-label>${esc(this._t("table.selection.unacknowledge", { count: unacknowledgeCount }))}</span></ha-button>
      </div>` : `<div class="am-selection-actions">
        <ha-button appearance="plain" variant="danger" data-action="delete-history" title="${esc(this._t("buttons.delete"))}" ${this._selectedHistoryIds.size ? "" : "hidden"} ${this._busy ? "disabled" : ""}><span data-action-label>${esc(this._t("history.delete_selected", { count: this._selectedHistoryIds.size }))}</span></ha-button>
      </div>`;
}

export function facetOptions(rows, key) {
    return [...new Set(rows.map((row) => row[key]).filter(Boolean))]
      .sort((left, right) => String(left).localeCompare(String(right), this._language, { numeric: true }));
}

export function renderFacetFilter(kind, key, label, options) {
    const normalized = options.map((option) => ({
      value: String(option.value ?? option),
      label: String(option.label ?? option),
    }));
    const selected = new Set(this._filterValues(this._tableState[kind].filters[key]));
    return `<ha-expansion-panel left-chevron ${selected.size ? "expanded" : ""}>
      <div slot="header" class="filter-section-header">
        <span>${esc(label)}</span>
        ${selected.size ? `<span class="filter-badge">${selected.size}</span><ha-icon-button data-action="clear-filter-section" data-table-kind="${kind}" data-filter-keys="${key}" aria-label="${esc(this._t("table.filters.reset"))}"><ha-svg-icon path="${MDI_FILTER_VARIANT_REMOVE}"></ha-svg-icon></ha-icon-button>` : ""}
      </div>
      <div class="facet-filter-options" role="group" aria-label="${esc(label)}">
        ${normalized.length ? normalized.map((option) => `<div class="filter-option" data-action="toggle-filter-option" data-table-kind="${kind}" data-filter-key="${key}" data-filter-value="${esc(option.value)}"><ha-checkbox data-table-filter-option="${key}" data-filter-value="${esc(option.value)}" ${selected.has(option.value) ? "checked" : ""} aria-label="${esc(option.label)}"></ha-checkbox><span>${esc(option.label)}</span></div>`).join("") : `<span class="filter-empty">${esc(this._t("table.filters.no_options"))}</span>`}
      </div>
    </ha-expansion-panel>`;
}

export function dateRangeDefaults(rows, prefix) {
    const property = prefix === "resolved" ? "resolved" : "detected";
    const timestamps = rows
      .flatMap((row) => prefix === "active" ? [Date.parse(row.activated), Date.parse(row.resolved)] : [Date.parse(row[property])])
      .filter(Number.isFinite);
    if (timestamps.length) {
      return {
        start: new Date(Math.min(...timestamps)).toISOString(),
        end: new Date(Math.max(...timestamps)).toISOString(),
      };
    }
    const end = new Date();
    const start = new Date(end);
    start.setHours(0, 0, 0, 0);
    return { start: start.toISOString(), end: end.toISOString() };
}

export function renderDateFilter(kind, prefix, label, rows) {
    const filters = this._tableState[kind].filters;
    const fromKey = `${prefix}From`;
    const toKey = `${prefix}To`;
    const active = filters[fromKey] || filters[toKey] ? 1 : 0;
    const defaults = this._dateRangeDefaults(rows, prefix);
    return `<ha-expansion-panel left-chevron ${active ? "expanded" : ""}>
      <div slot="header" class="filter-section-header">
        <span>${esc(label)}</span>
        ${active ? `<span class="filter-badge">${active}</span><ha-icon-button data-action="clear-filter-section" data-table-kind="${kind}" data-filter-keys="${fromKey},${toKey}" aria-label="${esc(this._t("table.filters.reset"))}"><ha-svg-icon path="${MDI_FILTER_VARIANT_REMOVE}"></ha-svg-icon></ha-icon-button>` : ""}
      </div>
      <div class="date-filter-fields"
        data-table-date-range="${prefix}"
        data-table-range-start="${esc(filters[fromKey] || defaults.start)}"
        data-table-range-end="${esc(filters[toKey] || defaults.end)}"
        data-table-kind="${kind}"
      ></div>
    </ha-expansion-panel>`;
}

export function renderFilterPane(kind, rows, includeStatus = true) {
    const statuses = ["active", "pending", "acknowledged"]
      .map((value) => ({ value, label: this._t(`overview.status_${value}`) }));
    const selectedDevices = new Set(this._filterValues(this._tableState[kind].filters.device));
    const devices = historyFacetOptions(rows, "device", (key) => this._t(key))
      .map((option) => kind === "overview" && selectedDevices.has(option.label)
        ? { ...option, value: option.label } : option);
    return `${includeStatus && kind === "overview" ? this._renderFacetFilter(kind, "status", this._t("table.columns.status"), statuses) : ""}
      ${kind === "history" ? this._renderFacetFilter(kind, "alert", this._t("alert_details.alert_id"), [...new Set([...rows.map((row) => row.alertId).filter(Boolean), ...this._filterValues(this._tableState[kind].filters.alert)])]) : ""}
      ${kind === "history" ? this._renderFacetFilter(kind, "profile", this._t("history.statistics.profiles"), historyFacetOptions(rows, "profile", (key) => this._t(key))) : ""}
      ${this._renderFacetFilter(kind, "device", this._t("table.columns.device"), devices)}
      ${this._renderFacetFilter(kind, "rule", this._t("table.columns.rule"), kind === "history" ? historyFacetOptions(rows, "rule", (key) => this._t(key)) : this._facetOptions(rows, "rule"))}
      ${this._renderFacetFilter(kind, "integration", this._t("table.filters.integration"), kind === "history" ? historyFacetOptions(rows, "integration", (key) => this._t(key)) : this._facetOptions(rows, "integration").map((integration) => ({ value: integration, label: rows.find((row) => row.integration === integration)?.integrationLabel || integration })))}
      ${this._renderFacetFilter(kind, "labels", this._t("table.filters.labels"), [...new Map(rows.flatMap((row) => row.labels).map((label) => [label.id, { value: label.id, label: label.name }])).values()])}
      ${kind === "overview" && this._filterValues(this._tableState[kind].filters.exclude_labels).length
        ? this._renderFacetFilter(kind, "exclude_labels", this._t("dashboard.exclude_labels"), [...new Map(rows.flatMap((row) => row.labels).map((label) => [label.id, { value: label.id, label: label.name }])).values()]) : ""}
      ${kind === "overview" && this._filterValues(this._tableState[kind].filters.exclude_packs).length
        ? this._renderFacetFilter(kind, "exclude_packs", this._t("dashboard.exclude_packs"), Object.keys(AUTOMATIC_ALERT_APPEARANCE).map((value) => ({ value, label: this._t(`packs.${value}.name`) }))) : ""}
      ${this._renderFacetFilter(kind, "domain", this._t("table.filters.domain"), this._facetOptions(rows, "domain"))}
      ${this._renderFacetFilter(kind, "area", this._t("table.columns.area"), this._facetOptions(rows, "area"))}
      ${this._renderFacetFilter(kind, "entity", this._t("table.columns.entity"), kind === "history" ? historyFacetOptions(rows, "entity", (key) => this._t(key)) : this._facetOptions(rows, "entityId").map((entityId) => ({ value: entityId, label: rows.find((row) => row.entityId === entityId)?.entityName || entityId })))}
      ${kind === "history" ? this._renderDateFilter(kind, "active", this._t("history.statistics.active_period"), rows) : ""}
      ${this._renderDateFilter(kind, "detected", this._t("table.columns.detected"), rows)}
      ${kind === "history" ? this._renderDateFilter(kind, "resolved", this._t("table.columns.resolved"), rows) : ""}`;
}

export function nativeTableColumns(kind) {
    const widths = {
      status: ["48px", 1],
      device: ["150px", 1],
      entity: ["180px", 1.4],
      entity_id: ["190px", 1],
      value: ["110px", 1],
      condition: ["260px", 2],
      detected: ["170px", 1],
      timeline: ["210px", 1.2],
      resolved: ["170px", 1],
      duration: ["120px", 1],
      area: ["130px", 1],
      rule: ["160px", 1],
      integration: ["150px", 1],
      message: ["220px", 1.5],
    };
    const sortable = new Set(["status", "device", "entity", "value", "detected", "resolved", "rule", "integration"]);
    const valueColumns = {
      status: "statusSort",
      entity: "entityName",
      value: "valueSort",
      detected: "detectedSort",
      resolved: "resolvedSort",
      integration: "integrationLabel",
    };
    const columns = Object.fromEntries(Object.entries(this._tableColumns(kind)).map(([column, definition]) => {
      const [minWidth, flex] = widths[column] ?? ["120px", 1];
      return [column, {
        title: column === "status" ? "" : definition.label,
        label: definition.label,
        main: column === "entity",
        type: column === "status" ? "icon" : undefined,
        showNarrow: column === "status",
        moveable: column === "status" ? false : undefined,
        hideable: REQUIRED_COLUMNS.has(column) ? false : undefined,
        defaultHidden: !DEFAULT_TABLE_STATE[kind].columns.includes(column),
        minWidth,
        flex,
        sortable: sortable.has(column),
        valueColumn: valueColumns[column],
        template: (row) => this._nativeTableCell(kind, row, column),
      }];
    }));
    columns.activated = { title: this._t("table.sort.activated"), hidden: true, sortable: true, valueColumn: "activatedSort" };
    columns.remaining = { title: this._t("table.sort.remaining"), hidden: true, sortable: true, valueColumn: "remainingSort" };
    columns.device_group = { title: this._t("table.columns.device"), hidden: true, groupable: true };
    columns.area_group = { title: this._t("table.columns.area"), hidden: true, groupable: true };
    columns.rule_group = { title: this._t("table.columns.rule"), hidden: true, groupable: true };
    columns.status_group = { title: this._t("table.columns.status"), hidden: true, groupable: true };
    columns.search_index = { title: "", hidden: true, filterable: true };
    return columns;
}

export function nativeTableData(kind, visibleRows) {
    const statusRank = { active: 0, pending: 1, acknowledged: 2, resolved: 3 };
    return visibleRows.map(({ source: _source, ...row }) => ({
      ...row,
      statusSort: statusRank[row.status] ?? 99,
      valueSort: String(row.rawValue ?? ""),
      detectedSort: Date.parse(row.detected) || 0,
      activatedSort: Date.parse(row.activated) || 0,
      resolvedSort: Date.parse(row.resolved) || 0,
      remainingSort: Date.parse(row.due) || 0,
      device_group: row.device || this._t("table.groups.without_device"),
      area_group: row.area || this._t("table.groups.without_area"),
      rule_group: row.rule || "—",
      status_group: row.statusGroupLabel ?? row.statusLabel,
      search_index: row.search,
    }));
}

export function nativeGroupColumn(groupBy) {
    return groupBy === "none" ? undefined : `${groupBy}_group`;
}

export function tableStateGroupColumn(column) {
    const match = String(column ?? "").match(/^(device|area|rule|status)_group$/);
    return match?.[1] ?? "none";
}

export function nativeSortColumn(column) {
    return column === "entityName" ? "entity" : column;
}

export function tableSortStateColumn(column) {
    return column === "entity" ? "entityName" : column;
}

export function nativeTableCell(kind, row, column) {
    if (column === "status") return this._nativeStatusCell(row);
    if (column === "entity") return this._nativeEntityCell(row, Boolean(this._narrow), kind);
    if (column === "entity_id") return this._nativeEntityIdCell(row);
    if (column === "device") return this._nativeDeviceCell(row);
    if (column === "area") return row.area || "—";
    if (column === "rule") return this._nativeRuleCell(row);
    if (column === "integration") return row.integrationLabel || row.integration || "—";
    if (column === "message") return row.message || "—";
    if (column === "value") return row.value;
    if (column === "condition") return row.condition || "—";
    if (column === "detected") return this._date(row.detected);
    if (column === "resolved") return this._date(row.resolved);
    if (column === "duration") return this._historyDurationText(row.duration);
    if (column === "timeline") return this._nativeTimelineCell(row);
    return "—";
}

export function nativeStatusCell(row) {
    if (!globalThis.document?.createElement) return row.statusLabel;
    const appearance = alertAppearance(row.alertType, row.status);
    const color = alertThemeColor(appearance.color);
    const background = "color-mix(in srgb,currentColor 12%,transparent)";
    const status = document.createElement("span");
    status.setAttribute("role", "img");
    status.setAttribute("aria-label", row.statusLabel);
    status.title = row.statusLabel;
    status.style.cssText = `position:relative;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;width:32px;height:32px;min-width:32px;min-height:32px;border-radius:50%;line-height:0;vertical-align:middle;color:${color};background:${background}`;
    const icon = document.createElement("ha-icon");
    icon.setAttribute("icon", appearance.icon);
    icon.style.cssText = "--mdc-icon-size:20px;position:absolute;inset:50% auto auto 50%;display:block;width:20px;height:20px;min-width:20px;min-height:20px;margin:0;padding:0;line-height:0;transform:translate(-50%,-50%)";
    status.append(icon);
    return status;
}

export function nativeEntityCell(row, narrow = false, kind = this._activeTab) {
    if (!globalThis.document?.createElement) return row.entityName;
    const content = document.createElement("span");
    content.style.cssText = "display:flex;min-width:0;flex-direction:column;line-height:1.35";
    const name = document.createElement("span");
    name.textContent = row.entityName;
    name.style.cssText = "overflow:hidden;font-weight:var(--ha-font-weight-medium,500);text-overflow:ellipsis;white-space:nowrap";
    if (row.entityId) name.title = row.entityId;
    content.append(name);
    if (!narrow && row.labels?.length) {
      content.append(nativeLabelBadges(row.labels, this._hass));
    }
    if (narrow) {
      const secondaryColumns = (this._tableState[kind]?.columns ?? [])
        .filter((column) => !REQUIRED_COLUMNS.has(column));
      if (secondaryColumns.length) {
        const secondary = document.createElement("span");
        secondary.style.cssText = "display:block;min-width:0;overflow:hidden;color:var(--secondary-text-color,#727272);font-weight:var(--ha-font-weight-normal,400);text-overflow:ellipsis;white-space:nowrap";
        let visible = 0;
        secondaryColumns.forEach((column) => {
          let item;
          if (column === "timeline" && row.status === "pending" && this._monitoringEnabled) {
            item = document.createElement("span");
            if (!row.sequenceProgress) item.dataset.due = row.due;
            item.textContent = row.sequenceProgress || this._remaining(row.due);
          } else if (column === "timeline") {
            item = document.createElement("span");
            item.textContent = row.status === "pending"
              ? this._t("table.monitoring_suspended")
              : this._date(row.activated);
          } else {
            const rendered = this._nativeTableCell(kind, row, column);
            if (rendered == null) return;
            item = typeof rendered === "object" && rendered !== null
              ? rendered
              : document.createElement("span");
            if (typeof rendered !== "object" || rendered === null) {
              item.textContent = String(rendered);
            }
          }
          if (item.textContent === "—" || item.textContent === "") return;
          if (visible++) secondary.append(" · ");
          secondary.append(item);
        });
        if (visible) content.append(secondary);
      }
    }
    return content;
}

export function nativeEntityIdCell(row) {
    return row.entityId || "—";
}

export function nativeDeviceCell(row) {
    return row.device || row.deviceId || "—";
}

export function nativeRuleCell(row) {
    return row.rule || "—";
}

function flappingDetails(params) {
  const items = [];
  const occurrenceDates = (Array.isArray(params.occurrences) ? params.occurrences : [])
    .filter((value) => typeof value === "number" && Number.isFinite(value)
      && Number.isFinite(new Date(value * 1000).getTime()))
    .map((value) => new Date(value * 1000).toISOString());
  const dateFormat = new Intl.DateTimeFormat(this._language, { dateStyle: "long" });
  const timeFormat = new Intl.DateTimeFormat(this._language, { timeStyle: "medium" });
  const groups = new Map();
  for (const datetime of occurrenceDates) {
    const date = new Date(datetime);
    const day = dateFormat.format(date);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push({ datetime, value: timeFormat.format(date), date: this._date(datetime) });
  }
  items.push({
    key: "flapping-occurrences",
    entryLabel: this._t("alert_details.timeline_flapping"),
    label: this._t("alert_details.flapping_show_times", { count: occurrenceDates.length }),
    value: this._t("alert_details.flapping_occurrences_unavailable"),
    groups: [...groups].map(([date, timestamps]) => ({ date, timestamps })),
  });
  return items;
}

function acknowledgementDetails(kind, row) {
  const items = [];
  const acknowledgementHistory = Array.isArray(row.acknowledgementHistory) ? row.acknowledgementHistory.slice(-10) : [];
  for (const [index, event] of acknowledgementHistory.entries()) {
    if (!["acknowledged", "unacknowledged"].includes(event.action) || !Number.isFinite(Date.parse(event.at))) continue;
    const author = (typeof event.by === "string" ? event.by.trim() : "")
      || (event.actor_user_id ? this._t("alert_details.actor_user") : "");
    items.push({
      key: event.action,
      label: this._t(event.action === "acknowledged" ? "alert_details.acknowledged" : event.expired ? "alert_details.acknowledgement_expired" : "alert_details.unacknowledged"),
      value: this._date(event.at), datetime: event.at,
      actorIcon: event.actor_type === "automation" ? "mdi:robot" : event.actor_type === "script" ? "mdi:script-text-outline" : author ? "mdi:account" : "",
      actorLabel: ["automation", "script"].includes(event.actor_type) ? this._t(`alert_details.actor_${event.actor_type}`) : author,
      actorUserId: typeof event.actor_user_id === "string" ? event.actor_user_id : "",
      pastAcknowledgement: index !== acknowledgementHistory.length - 1 || !row.acknowledged,
    });
  }
  if (row.acknowledged && !acknowledgementHistory.length) {
    const author = typeof row.acknowledgedBy === "string" ? row.acknowledgedBy.trim() : "";
    items.push({
      key: "acknowledged",
      label: this._t("alert_details.acknowledged"),
      value: row.acknowledgedAt
        ? this._date(row.acknowledgedAt)
        : this._t("overview.acknowledged"),
      datetime: row.acknowledgedAt,
      actorIcon: author ? "mdi:account" : "",
      actorLabel: author,
    });
  }
  if (kind === "overview" && row.acknowledged && row.acknowledgedUntil) {
    items.push({
      key: "acknowledged-until",
      label: this._t("alert_details.acknowledged_until", { date: this._date(row.acknowledgedUntil) }),
      value: row.acknowledgedUntil,
      datetime: row.acknowledgedUntil,
      relative: true,
    });
  }
  return items;
}

function notificationDetails(kind, row) {
  const items = [];
  if (row.status !== "pending" && row.notifications) {
    for (const notificationKind of kind === "history" ? ["alert", "reminder", "resolved"] : ["alert", "reminder"]) {
      const stats = row.notifications[notificationKind] ?? { count: 0 };
      items.push({
        key: `notifications-${notificationKind}`,
        label: this._t(`alert_details.notifications_${notificationKind}`),
        timelineLabel: this._t(`alert_details.timeline_notification_${notificationKind}`),
        value: this._t("alert_details.notifications_count", { count: stats.count }),
        count: stats.count,
        events: (stats.events ?? []).map((event) => ({
          datetime: event.sent_at, date: this._date(event.sent_at), value: event.profile_name,
          combined: event.kind === "started_resolved",
          combinedLabel: event.kind === "started_resolved" ? this._t("alert_details.timeline_notification_started_resolved") : "",
        })),
      }, {
        key: `notification-profiles-${notificationKind}`,
        label: this._t("alert_details.notification_profiles"),
        value: Object.values(stats.profiles || {}).join(", ") || "—",
      });
      items.push({
        key: `notification-last-${notificationKind}`,
        label: this._t("alert_details.notification_last"),
        value: stats.last_sent ? this._date(stats.last_sent) : "—",
        datetime: stats.last_sent,
      });
    }
  }
  return items;
}

function sequenceDetails(kind, row) {
  const items = [];
  if (row.source?.source === "value_sequence" || row.source?.condition_key === "rule.sequence") {
    const sequence = row.source.condition_params ?? {};
    const steps = (Array.isArray(sequence.evidence) ? sequence.evidence : []).slice(0, 20)
      .filter((evidence) => evidence && Number.isInteger(evidence.step) && evidence.step > 0)
      .map((evidence) => {
        const step = sequence.steps?.[evidence.step - 1];
        return {
          label: this._t("rules.sequence_completed", { step: evidence.step }),
          condition: step ? `${this._t(`operators.${step.operator}`)} ${Array.isArray(step.value) ? step.value.join(" / ") : step.value} · ${this._durationText(evidence.seconds)}` : "",
          datetime: evidence.started_at,
          date: evidence.started_at ? this._date(evidence.started_at) : "—",
          value: evidence.started_value == null
            ? this._t("alert_details.sequence_value_unavailable")
            : this._displayValue(evidence.started_value, row.source?.unit, row.entityId),
        };
      });
    const current = kind !== "history" && row.status === "pending" ? sequence.current_step : null;
    const currentStep = current && sequence.steps?.[current.step - 1];
    if (currentStep && current.started_at) {
      const mode = currentStep.duration_mode ?? "at_least";
      const minimum = Number(currentStep.duration ?? 0);
      const maximum = Number(currentStep.duration_max ?? 0);
      const timing = `${this._t(`rules.sequence_${mode}`)} ${this._durationText(minimum)}${mode === "between" ? ` – ${this._durationText(maximum)}` : ""}`;
      steps.push({
        label: this._t("alert_details.sequence_in_progress", { step: current.step }),
        condition: `${this._t(`operators.${currentStep.operator}`)} ${Array.isArray(currentStep.value) ? currentStep.value.join(" / ") : currentStep.value} · ${timing}`,
        datetime: current.started_at, date: this._date(current.started_at),
        value: this._displayValue(current.started_value, row.source?.unit, row.entityId),
        inProgress: true,
        countdown: { startedAt: current.started_at, mode, minimum, maximum,
          text: sequenceCountdown.call(this, current.started_at, mode, minimum, maximum) },
      });
    }
    items.push({
      key: "sequence-steps",
      label: steps.length ? this._t("alert_details.sequence_steps", { count: steps.length }) : this._t("alert_details.sequence_timeline"),
      value: String(steps.length),
      unavailable: this._t("alert_details.sequence_unavailable"),
      steps,
    });
  }
  return items;
}

export function alertDetailsItems(kind, row) {
    const linked = (key, label, value, action, data = {}) => ({
      key,
      label,
      value,
      action,
      data,
    });
    const transition = TRANSITION_RULE_SOURCES.has(row.source?.source)
      || row.source?.condition_key === "rule.transition";
    const transitionParams = row.source?.condition_params ?? {};
    const transitionValue = transition && transitionParams.from_value != null && transitionParams.to_value != null
      ? `${this._displayValue(transitionParams.from_value, row.source?.unit, row.entityId)} → ${this._displayValue(transitionParams.to_value, row.source?.unit, row.entityId)}` : row.value;
    const flapping = row.source?.type === "flapping";
    const params = flapping ? row.source.condition_params ?? {} : {};
    const integrationError = row.source?.type === "integration_errors";
    const stoppedApp = row.source?.condition_key === "automatic.system_app_stopped";
    // History uses the pack id as rule_id when there is no custom rule.
    const automatic = !row.source?.rule_id || (kind === "history" && row.source.rule_id === row.source.type);
    const monitoringPack = automatic && (this._packs ?? []).find((pack) => pack.id === row.source?.type);
    const monitoringSource = flapping ? (row.source?.source ?? row.source?.id?.replace(/^flapping:/, "") ?? "").split(":")[0] : "";
    const customRule = row.customRule || (flapping && monitoringSource === "rule");
    const targetPack = flapping ? (this._packs ?? []).find((pack) => pack.id === monitoringSource) : monitoringPack;
    const targetState = this._hass?.states?.[row.entityId];
    const targetEntry = this._hass?.entities?.[row.entityId];
    const targetFilter = targetPack?.target_filter ?? {};
    const targetExists = Boolean(targetState || targetEntry);
    const targetMatches = (!targetFilter.domain || [].concat(targetFilter.domain).includes(row.entityId?.split(".")[0]))
      && (!targetFilter.device_class || !targetState?.attributes?.device_class || [].concat(targetFilter.device_class).includes(targetState.attributes.device_class));
    const canConfigureMonitoring = targetExists && targetMatches && !this._readOnly
      && monitoringPack && monitoringPack.available !== false && targetPack && targetPack.available !== false;
    const items = [
      ...(!this._readOnly && Object.hasOwn(healthPage, row.source?.type)
        ? [linked("health", this._t("table.columns.rule"), this._t(stoppedApp ? "alert_details.open_apps" : row.source.type === "backups" ? "alert_details.open_backup" : "alert_details.open_repairs"), "open-alert-health", { packId: row.source.type, ...(stoppedApp ? { apps: "true" } : {}) })] : []),
      ...(canConfigureMonitoring ? [linked("monitoring", this._t("tabs.automatic"), this._t("automatic.configure_monitoring"), "configure-alert-monitoring", { packId: monitoringPack.id, sourceId: monitoringSource, entityId: row.entityId })] : []),
      ...(row.source?.condition_params?.resolution_reason === "monitoring_disabled" ? [{ key: "resolution_reason", label: this._t("rules.resolution_reason"), value: this._t("automatic.administrative_resolution") }] : []),
      ...(!this._readOnly && row.source?.type === "coherence" ? [linked("coherence", this._t("coherence.title"), this._t("coherence.open"), "open-alert-coherence")] : []),
      { key: "message", label: this._t("table.columns.message"), value: row.message },
      ...(kind !== "history" && row.status !== "pending" && row.expiresAt ? [{ key: "expires", label: this._t("alert_details.resolution_scheduled", { date: this._date(row.expiresAt) }), value: row.expiresAt }] : []),
      ...(row.automaticResolution ? [{ key: "resolution_reason", label: this._t("rules.resolution_reason"), value: this._t("rules.automatic_resolution") }] : []),
      { key: "condition", label: this._t("table.columns.condition"), value: row.condition },
      this._readOnly || !targetState ? { key: "entity-id", label: this._t("table.columns.entity_id"), value: row.entityId } : linked("entity-id", this._t("table.columns.entity_id"), row.entityId, "more-info", {
        entityId: row.entityId,
      }),
      !this._readOnly && row.deviceId && (!this._hass?.devices || this._hass.devices[row.deviceId])
        ? linked("device", this._t("table.columns.device"), row.device || row.deviceId, "open-alert-device", {
          deviceId: row.deviceId,
        })
        : { key: "device", label: this._t("table.columns.device"), value: row.device },
      { key: "area", label: this._t("table.columns.area"), value: row.area },
      !this._readOnly && customRule && row.ruleId && (this._config?.rules ?? []).some(
        (rule) => String(rule.id) === String(row.ruleId),
      )
        ? linked("rule", this._t("table.columns.rule"), row.rule, "open-alert-rule", {
          ruleId: row.ruleId,
        })
        : { key: "rule", label: this._t("table.columns.rule"), value: row.rule },
      integrationError && !this._readOnly && row.integration
        ? linked("integration", this._t("table.columns.integration"), row.integrationLabel || row.integration, "open-alert-integration", { integration: row.integration })
        : { key: "integration", label: this._t("table.columns.integration"), value: row.integrationLabel || row.integration },
      ...(kind === "history" || withoutEntity(row.source?.type) ? [] : [{
        key: "current-value",
        label: this._t("alert_details.current_value"),
        value: alertCurrentValue.call(this, row),
      }]),
      {
        key: "trigger-value",
        label: this._t(flapping ? "alert_details.flapping_occurrences" : "alert_details.trigger_value"),
        value: flapping && Number.isInteger(params.threshold) && params.threshold >= 2
          ? `${params.count ?? row.value} / ${params.threshold}`
          : transitionValue,
      },
      {
        key: "detected",
        label: this._t("alert_details.detection"),
        value: this._date(row.detected),
        datetime: row.detected,
      },
    ];
    if (flapping) items.push(...flappingDetails.call(this, params));
    if (kind === "history") {
      items.push(
        {
          key: "activated",
          label: this._t("alert_details.activation"),
          value: this._date(row.activated),
          datetime: row.activated,
        },
        {
          key: "resolved",
          label: this._t("alert_details.resolution"),
          value: this._date(row.resolved),
          datetime: row.resolved,
        },
        {
          key: "duration",
          label: this._t("table.columns.duration"),
          value: this._historyDurationText(row.duration),
        },
      );
    } else if (row.status === "pending") {
      if (!row.sequenceProgress) items.push({
        key: "remaining",
        label: this._t("overview.remaining"),
        value: this._monitoringEnabled
          ? this._remaining(row.due)
          : this._t("table.monitoring_suspended"),
        due: this._monitoringEnabled ? row.due : null,
      });
    } else {
      items.push({
        key: "activated",
        label: this._t("alert_details.activation"),
        value: this._date(row.activated),
        datetime: row.activated,
      });
    }
    items.push(...acknowledgementDetails.call(this, kind, row));
    items.push(...notificationDetails.call(this, kind, row));
    items.push(...sequenceDetails.call(this, kind, row));
    const dialog = this._alertDetailsDialog;
    if (dialog?.alertId === row.id && dialog.historyOccurrenceCount > 0) {
      items.push({
        key: "history-occurrences",
        label: this._t("alert_details.history_occurrences"),
        value: String(dialog.historyOccurrenceCount),
        action: "open-alert-history",
        ariaLabel: `${this._t("alert_details.history_occurrences")}: ${dialog.historyOccurrenceCount}`,
        data: { alertId: row.alertId },
      });
    }
    items.push({
      key: "alert-id",
      label: this._t("alert_details.alert_id"),
      value: row.id,
    });
    return items.filter((item) => item.value !== undefined && item.value !== null && item.value !== "");
}

function renderAlertDetailsNotice(notice) {
    if (!notice) return `<div data-active-notice></div>`;
    return `<div data-active-notice><ha-alert class="alert-details-notice" data-alert-details-notice alert-type="${esc(notice.kind)}" role="${notice.kind === "error" ? "alert" : "status"}">${esc(notice.text)}</ha-alert></div>`;
}

function renderTimelineActor(event) {
    if (!event.actorIcon) return "";
    const label = esc(event.actorLabel);
    if (event.actorIcon === "mdi:account") {
      return `<ha-user-badge class="alert-details-actor alert-details-user" data-timeline-user data-actor-user-id="${esc(event.actorUserId || "")}" data-actor-name="${label}" title="${label}" aria-label="${label}" role="img"><ha-icon icon="mdi:account" aria-hidden="true"></ha-icon></ha-user-badge>`;
    }
    return `<ha-icon class="alert-details-actor" icon="${esc(event.actorIcon)}" title="${label}" aria-label="${label}" role="img"></ha-icon>`;
}

export function renderAlertDetails(context) {
    const { items, summary, notice } = context;
    const attributes = (data) => Object.entries(data).map(([key, value]) => (
      ` data-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}="${esc(value)}"`
    )).join("");
    const renderItems = (entries) => `${entries.map((item) => `<div class="alert-details-item${item.key === "entity-id" || String(item.value).length > 48 ? " alert-details-item-wide" : ""}" data-detail-key="${esc(item.key)}">
          <dt>${esc(item.label)}</dt>
          <dd>${item.key === "entity-id"
            ? `<div class="alert-details-copy"><span>${esc(item.value)}</span><ha-icon-button data-action="copy-alert-id" data-alert-id="${esc(item.value)}" aria-label="${esc(summary.copyEntityLabel)}" title="${esc(summary.copyEntityLabel)}"><ha-icon icon="mdi:content-copy"></ha-icon></ha-icon-button><span role="status"></span></div>`
            : item.action
            ? `<a class="alert-details-action table-cell-link" href="#" data-action="${esc(item.action)}"${attributes(item.data)}${item.ariaLabel ? ` aria-label="${esc(item.ariaLabel)}"` : ""}>${esc(item.value)}</a>`
            : esc(item.value)}</dd>
        </div>`).join("")}`;
    const timelineKeys = new Set(["detected", "activated", "resolved", "duration", "remaining", "acknowledged", "unacknowledged", "acknowledged-until", "expires", "last_occurrence", "resolution_reason"]);
    const notifications = items.filter((item) => /^(notifications-|notification-)/.test(item.key));
    const identifier = items.find((item) => item.key === "alert-id");
    const timeline = items.filter((item) => timelineKeys.has(item.key));
    const introduction = items.filter((item) => item.key === "message"
      || (item.key === "condition" && !summary.measure.replacesCondition));
    const occurrences = items.find((item) => item.key === "flapping-occurrences");
    const sequence = items.find((item) => item.key === "sequence-steps");
    const triggerValue = items.find((item) => item.key === "trigger-value");
    const valueCaption = (value) => value === undefined || value === null || value === "" ? "" : `${summary.valueLabel} ${value}`;
    const resolutionReason = timeline.find((item) => item.key === "resolution_reason");
    const duration = timeline.find((item) => item.key === "duration");
    const eventKeys = new Set(["detected", "activated", "resolved", "acknowledged", "unacknowledged"]);
    const events = timeline.filter((item) => eventKeys.has(item.key) && !(sequence && item.key === "detected"))
      .map((item) => ({ ...item, date: item.value, value: item.label, label: item.key === "detected" ? valueCaption(triggerValue?.value) : item.key === "resolved" ? resolutionReason?.value || "" : item.suffix || "", type: item.key }));
    for (const event of events) {
      const deadlineKey = event.key === "activated" ? "expires" : event.key === "acknowledged" && !event.pastAcknowledgement ? "acknowledged-until" : null;
      event.deadline = deadlineKey ? timeline.find((item) => item.key === deadlineKey)?.label : null;
    }
    for (const step of sequence?.steps ?? []) events.push({
      ...step, type: step.inProgress ? "step-pending" : "step", value: [step.label, step.condition].filter(Boolean).join(" · "),
      label: valueCaption(step.value), condition: "",
    });
    for (const group of occurrences?.groups ?? []) {
      for (const timestamp of group.timestamps) events.push({
        type: "flapping", datetime: timestamp.datetime, date: timestamp.date ?? `${group.date} · ${timestamp.value}`,
        value: occurrences.entryLabel, label: "",
      });
    }
    const reminders = [];
    for (const kind of ["alert", "reminder", "resolved"]) {
      const stats = notifications.find((item) => item.key === `notifications-${kind}`);
      if (!stats?.count) continue;
      const profiles = notifications.find((item) => item.key === `notification-profiles-${kind}`)?.value ?? "";
      if (kind === "reminder") {
        reminders.push({ type: "reminder", value: stats.timelineLabel, label: `${stats.value} · ${profiles}` });
        continue;
      }
      if (stats.events?.length) {
        for (const event of stats.events) events.push({ ...event,
          type: event.combined ? "notification-resolved" : `notification-${kind}`,
          label: event.combined ? event.combinedLabel : stats.timelineLabel });
      } else {
        const last = notifications.find((item) => item.key === `notification-last-${kind}`);
        events.push({ type: `notification-${kind}`, datetime: last?.datetime, date: last?.value,
          value: stats.timelineLabel, label: `${stats.value} · ${profiles}` });
      }
    }
    const eventOrder = { step: 0, flapping: 0, detected: 2, activated: 3, acknowledged: 4, unacknowledged: 4, resolved: 5 };
    events.sort((left, right) => (Date.parse(left.datetime) || 0) - (Date.parse(right.datetime) || 0)
      || (eventOrder[left.type] ?? 6) - (eventOrder[right.type] ?? 6));
    events.push(...reminders);
    const detailOrder = ["entity-id", "device", "rule", "integration", "area", "current-value", "history-occurrences"];
    const shortcuts = ["entity-id", "device", "rule", "monitoring", "coherence", "health", "integration"]
      .map((key) => items.find((item) => item.key === key && item.action))
      .filter(Boolean).map((item) => {
        const [icon, label] = {
          "entity-id": ["information-outline", summary.entityLabel],
          device: ["devices", item.label],
          rule: ["format-list-checks", item.label],
          monitoring: ["format-list-checks", summary.ruleLabel],
          coherence: ["check-network-outline", item.value],
          health: ["open-in-new", item.value],
          integration: ["puzzle-outline", item.label],
        }[item.key];
        const description = `${label} · ${item.value}`;
        return `<a href="#" class="table-cell-link" data-action="${esc(item.action)}"${attributes(item.data)} aria-label="${esc(description)}" title="${esc(description)}"><ha-icon icon="mdi:${icon}" aria-hidden="true"></ha-icon>${esc(label)}</a>`;
      }).join("");
    const details = detailOrder.map((key) => items.find((item) => item.key === key)).filter(Boolean)
      .map((item) => item.key === "history-occurrences" ? item : { ...item, action: null });
    const eventIcons = {
      detected: summary.typeIcon, activated: "mdi:bell-ring-outline", resolved: "mdi:check-circle-outline",
      acknowledged: "mdi:check-all", unacknowledged: "mdi:undo-variant", flapping: "mdi:pulse",
      step: "mdi:check", "step-pending": "mdi:timer-sand", reminder: "mdi:bell-outline",
    };
    const detected = timeline.find((item) => item.key === "detected")?.datetime;
    const activated = timeline.find((item) => item.key === "activated")?.datetime;
    for (const event of events) {
      const start = event.type === "activated" ? detected : event.type === "notification-alert" ? activated : null;
      const elapsed = (Date.parse(event.datetime) - Date.parse(start)) / 1000;
      if (elapsed >= 1 && !sequence) event.delay = summary.elapsed(elapsed, event.type);
    }
    return `${summary.menuAction || summary.reevaluateLabel ? `<ha-dropdown slot="actionItems" data-alert-details-menu data-alert-id="${esc(summary.alertId)}" size="m" placement="bottom-end">
      <ha-icon-button slot="trigger" aria-label="${esc(summary.menuAriaLabel)}" title="${esc(summary.menuAriaLabel)}"><ha-svg-icon path="${MDI_DOTS_VERTICAL}"></ha-svg-icon></ha-icon-button>
      ${summary.menuAction ? `<ha-dropdown-item value="${esc(summary.menuAction)}"${summary.menuAction === "delete-history-detail" ? ' variant="danger"' : ""}><ha-icon slot="icon" icon="${esc(summary.menuIcon)}"></ha-icon>${esc(summary.menuLabel)}</ha-dropdown-item>` : ""}
      ${summary.timedAcknowledgeLabel ? `<ha-dropdown-item value="acknowledge-temporarily"><ha-icon slot="icon" icon="mdi:clock-check-outline"></ha-icon>${esc(summary.timedAcknowledgeLabel)}</ha-dropdown-item>` : ""}
      ${summary.reevaluateLabel ? `<ha-dropdown-item value="reevaluate"><ha-icon slot="icon" icon="mdi:refresh"></ha-icon>${esc(summary.reevaluateLabel)}</ha-dropdown-item>` : ""}
    </ha-dropdown>` : ""}
    ${renderAlertDetailsNotice(notice)}
    <span class="am-badge ${esc(summary.status)}" data-detail-status style="--alert-icon-color:${esc(summary.iconColor)}" title="${esc(summary.statusLabel)}" aria-label="${esc(summary.statusLabel)}">
      <ha-icon icon="${esc(summary.icon)}" aria-hidden="true"></ha-icon><span class="alert-details-status-label">${esc(summary.shortStatus)}</span>
    </span>
    <section class="alert-details-summary alert-details-status-${esc(summary.status)}" style="--symbol:${esc(summary.typeColor)}">
      <div class="am-row">
        <span class="am-symbol" aria-hidden="true"><ha-icon icon="${esc(summary.typeIcon)}"></ha-icon></span>
        <span class="am-identity"><strong>${esc(summary.name)}</strong>${summary.subtitle ? `<small>${esc(summary.subtitle)}</small>` : ""}</span>
        ${liveSignature(true)}
      </div>
      ${summary.measure.markup || ""}
      ${introduction.length ? `<dl class="alert-details-introduction">${renderItems(introduction)}</dl>` : ""}
      ${shortcuts ? `<div class="alert-details-shortcuts">${shortcuts}</div>` : ""}
    </section>
    ${summary.labels?.length ? `<div class="alert-details-labels">${summary.labels.map((label) => `<ha-label dense${label.color ? ` color="${esc(label.color)}"` : ""} title="${esc(label.description || label.name)}">${esc(label.name)}${label.icon ? `<ha-icon slot="icon" icon="${esc(label.icon)}"></ha-icon>` : ""}</ha-label>`).join("")}</div>` : ""}
    <ha-card outlined class="alert-details-card" style="--alert-type-color:${esc(summary.typeColor)}" data-alert-timeline>
      <h3 class="alert-details-timeline-heading">${esc(summary.timelineLabel)}${duration && !summary.measure.replacesDuration ? ` · ${esc(duration.value)}` : ""}</h3>
      <ol class="alert-details-sequence-timeline">${events.map((event) => `<li class="alert-details-sequence-step" data-event-type="${esc(event.type)}">
        <span class="alert-details-event-icon" aria-hidden="true"><ha-icon icon="${esc(eventIcons[event.type] || "mdi:send-outline")}"></ha-icon></span>
        <div class="alert-details-sequence-entry"><span class="alert-details-sequence-value">${esc(event.value)}</span>
          ${event.datetime || event.actorIcon ? `<span class="alert-details-event-meta">${renderTimelineActor(event)}${event.datetime ? `<span class="alert-details-timestamp" data-action="toggle-alert-timestamp" data-timestamp="${esc(event.datetime)}" data-timestamp-mode="absolute" role="button" tabindex="0">${esc(event.date)}</span>` : ""}</span>` : ""}
        </div>
        ${(event.label !== "" && event.label !== undefined && event.label !== null) || event.condition || event.delay ? `<div class="alert-details-sequence-caption"><span>${esc([event.label, event.delay].filter(Boolean).join(" · "))}</span>${event.condition ? `<span> · ${esc(event.condition)}</span>` : ""}${event.countdown ? ` · <span data-sequence-countdown data-started-at="${esc(event.countdown.startedAt)}" data-mode="${esc(event.countdown.mode)}" data-minimum="${esc(event.countdown.minimum)}" data-maximum="${esc(event.countdown.maximum)}">${esc(event.countdown.text)}</span>` : ""}</div>` : ""}
        ${event.deadline ? `<div class="alert-details-sequence-caption">${esc(event.deadline)}</div>` : ""}
      </li>`).join("")}</ol>
      ${sequence && !sequence.steps.length ? `<p class="alert-details-occurrence-unavailable">${esc(sequence.unavailable)}</p>` : ""}
      ${occurrences && !occurrences.groups.length ? `<p class="alert-details-occurrence-unavailable">${esc(occurrences.value)}</p>` : ""}
    </ha-card>
    <ha-expansion-panel class="alert-details-technical" header="${esc(summary.technicalLabel)}">
      <ha-icon slot="leading-icon" icon="mdi:code-braces" aria-hidden="true"></ha-icon>
      <dl class="alert-details-grid">${renderItems(details)}</dl>
      ${identifier ? `<div class="alert-details-identifier" data-detail-key="alert-id"><span>${esc(identifier.label)}</span><span class="alert-details-identifier-value" data-action="toggle-alert-id" role="button" tabindex="0" aria-expanded="false" aria-label="${esc(summary.expandIdLabel)}" title="${esc(identifier.value)}">${esc(identifier.value)}</span><ha-icon-button data-action="copy-alert-id" data-alert-id="${esc(identifier.value)}" aria-label="${esc(summary.copyLabel)}" title="${esc(summary.copyLabel)}"><ha-icon icon="mdi:content-copy"></ha-icon></ha-icon-button><span class="alert-details-copy-status" role="status"></span></div>` : ""}
    </ha-expansion-panel>`;
}

export function hydrateAlertDetailTimestamps(root = this._alertDetailsDialog) {
    if (!globalThis.document?.createElement || !root) return;
    for (const badge of root.querySelectorAll?.("ha-user-badge[data-timeline-user]") ?? []) {
      // The native badge resolves the user's person photo, falling back to initials.
      // Legacy events deliberately have no guessed user id when only a name was saved.
      badge.hass = this._hass;
      badge.user = { id: badge.dataset.actorUserId || "", name: badge.dataset.actorName };
    }
    if (root.querySelector?.(".alert-details-labels")) void loadNativeLabels(this._hass);
    const targets = [
      ...(root.matches?.("[data-timestamp]") ? [root] : []),
      ...(root.querySelectorAll?.("[data-timestamp]") ?? []),
    ];
    for (const target of targets) {
      const datetime = target.dataset?.timestamp;
      if (!datetime) continue;
      const component = document.createElement(
        target.dataset.timestampMode === "relative"
          ? "ha-relative-time"
          : "ha-absolute-time",
      );
      component.hass = this._hass;
      component.datetime = datetime;
      // Keep a readable date until the native component loads and renders.
      component.textContent = this._date(datetime);
      target.replaceChildren?.(component);
    }
}

export function renderAlertDetailsPanel(kind, row) {
    const appearance = alertAppearance(row.alertType, row.status);
    const type = alertAppearance(row.alertType);
    const items = this._alertDetailsItems(kind, row);
    const history = kind === "history";
    const name = (row.entityName !== "—" && row.entityName) || row.device || row.entityId || row.rule;
    const subtitle = [...new Set([row.area, row.integrationLabel].filter((part) => part && part !== name))].join(" · ");
    const measure = detailMeasure(row, items, {
      archived: history, state: history ? null : this._hass?.states?.[row.entityId],
      t: (key, values) => this._t(key, values), monitoring: this._monitoringEnabled,
      remaining: (due) => this._remaining(due), duration: (seconds) => this._durationText(seconds, 2),
      number: new Intl.NumberFormat(this._language, { maximumFractionDigits: 5 }).format,
    });
    const menuAction = this._readOnly ? "" : kind === "overview" && row.status === "active"
      ? "acknowledge"
      : kind === "overview" && row.status === "acknowledged"
        ? "unacknowledge"
        : kind === "history" ? "delete-history-detail" : "";
    return renderAlertDetails({
      notice: this._alertDetailsDialog?.alertId === row.id
        ? this._alertDetailsDialog.notice : null,
      items,
      summary: {
        name, subtitle, measure,
        typeIcon: type.icon,
        typeColor: alertThemeColor(type.color),
        shortStatus: history ? row.statusLabel : this._t(`overview.status_${row.status}`),
        entityLabel: this._t("table.columns.entity"),
        ruleLabel: this._t("table.columns.rule"),
        technicalLabel: this._t("rules.test.details"),
        elapsed: (seconds, event) => this._t(event === "activated" ? "alert_details.after_detection" : "alert_details.after_activation", { duration: this._durationText(seconds, 2) }),
        alertId: row.id,
        timelineLabel: this._t("alert_details.timeline"),
        valueLabel: this._t("alert_details.value_prefix"),
        copyEntityLabel: this._t("alert_details.copy_entity_id"),
        copyLabel: this._t("alert_details.copy_id"),
        expandIdLabel: this._t("alert_details.expand_id"),
        icon: appearance.icon,
        iconColor: alertThemeColor(appearance.color),
        menuAction,
        timedAcknowledgeLabel: menuAction === "acknowledge" ? this._t("timed_acknowledgement.title") : "",
        reevaluateLabel: !this._readOnly && kind === "overview" ? this._t("overview.reevaluate") : "",
        menuAriaLabel: this._t("alert_details.aria_menu"),
        menuIcon: kind === "history" ? "mdi:delete" : menuAction === "acknowledge"
          ? "mdi:check-circle-outline"
          : "mdi:undo-variant",
        menuLabel: kind === "history" ? this._t("buttons.delete") : menuAction
          ? this._t(`overview.${menuAction}`)
          : "",
        status: row.status,
        statusLabel: row.statusLabel,
        labels: row.labels,
      },
    });
}

// Keep the sheet, resize handle and close button mounted across live revisions.
export function updateAlertDrawer(dialog, row, mount = false) {
    dialog.alertRow = row;
    const title = row?.rule || row?.entityName || row?.entityId || dialog.headerTitle;
    const expanded = dialog.querySelector?.(".alert-details-technical")?.expanded;
    dialog.headerTitle = title;
    if (mount) {
      const drawer = `<ha-card outlined class="side-drawer alert-details-drawer" role="dialog" aria-modal="false" aria-label="${esc(title)}">
        ${renderDrawerResizeHandle(this._t("rules.aria_resize"))}
        <ha-dialog-header show-border>
          <ha-icon-button slot="navigationIcon" path="${MDI_CLOSE}" data-action="close-alert-details" aria-label="${esc(this._t("buttons.close"))}"></ha-icon-button>
          <span slot="title">${esc(title)}</span>
        </ha-dialog-header>
        <div class="side-drawer-form alert-details-body"></div>
      </ha-card>`;
      dialog.innerHTML = renderSideDrawer({
        drawer, backdropClass: "alert-details-backdrop", closeAction: "close-alert-details",
        bottomSheetTag: this._nativeBottomSheetTag(),
      });
    }
    const header = dialog.querySelector?.("ha-dialog-header");
    const content = dialog.querySelector?.(".alert-details-body") ?? dialog;
    const scrollTop = content.scrollTop;
    content.innerHTML = row
      ? this._renderAlertDetails(dialog.alertKind, row)
      : renderAlertDetailsNotice(dialog.notice);
    if (header) {
      const heading = header.querySelector('[slot="title"]');
      heading.textContent = title;
      const badge = content.querySelector("[data-detail-status]");
      if (badge) heading.append(badge);
      header.parentElement.setAttribute("aria-label", title);
      const oldMenu = header.querySelector("[data-alert-details-menu]");
      const menu = content.querySelector("[data-alert-details-menu]");
      if (oldMenu && menu && oldMenu.innerHTML === menu.innerHTML) menu.remove();
      else {
        oldMenu?.remove();
        if (menu) header.append(menu);
      }
    }
    const technical = content.querySelector?.(".alert-details-technical");
    if (expanded && technical) technical.expanded = true;
    this._hydrateAlertDetailTimestamps(dialog);
    content.scrollTop = scrollTop;
}

export function openAlertDetails(kind, row) {
    if (!globalThis.document?.createElement || !this.shadowRoot?.append) return;
    this._closeAlertDetailsDialog();
    const dialog = document.createElement("div");
    dialog.className = "alert-details-overlay";
    dialog.alertKind = kind;
    dialog.alertId = row.id;
    this._alertDetailsDialog = dialog;
    this._updateAlertDrawer(dialog, row, true);
    // Outside hass-tabs-subpage, so neither its layout nor its scroll offset changes.
    this.shadowRoot.append(dialog);
    if (row.status === "pending") this._updateCountdowns();
    syncSideDrawer.call(this);
    void this._refreshHistory();
}

export function refreshHistoryOccurrenceDetails() {
    const dialog = this._alertDetailsDialog;
    if (!dialog?.alertRow || dialog.reevaluating || dialog.alertKind === "result") return;
    const id = dialog.alertRow.alertId;
    const count = id
      ? (this._history?.events ?? []).reduce((total, entry) => total + Number(entry.id === id), 0) : 0;
    if (dialog.historyOccurrenceCount === count) return;
    dialog.historyOccurrenceCount = count;
    this._updateAlertDrawer(dialog, dialog.alertRow);
}

export function openAlertDeepLink() {
    const search = globalThis.window?.location?.search ?? "";
    const params = new URLSearchParams(search);
    const deviceId = params.get("device");
    const dashboard = params.get("dashboard") === "1";
    if ((deviceId || dashboard) && this._handledDashboardDeepLink !== search) {
      this._handledDashboardDeepLink = search;
      this._activityLimit = 50;
      this._selectionMode = false;
      this._selectedAlertIds?.clear();
      this._resetTableFilters("overview");
      this._tableState.overview.search = "";
      this._tableState.overview.filters.device = deviceId ? [`id:${deviceId}`] : [];
      this._tableState.overview.filters.status = ["active"];
      this._tableState.overview.filters.labels = params.getAll("label").filter(Boolean);
      this._tableState.overview.filters.exclude_labels = params.getAll("exclude_label").filter(Boolean);
      this._tableState.overview.filters.exclude_packs = [...new Set(params.getAll("exclude_pack")
        .filter((pack) => Object.hasOwn(AUTOMATIC_ALERT_APPEARANCE, pack)))];
      this._activeTab = "overview";
      this._render();
    }
    if (!deviceId && !dashboard) this._handledDashboardDeepLink = null;
    const alertId = params.get("alert");
    if (!alertId) this._handledAlertDeepLink = null;
    if (!alertId || this._handledAlertDeepLink === alertId) return;
    const row = this._tableRows("overview").find(
      (candidate) => candidate.id === alertId && candidate.status !== "pending",
    );
    if (!row) return;
    this._handledAlertDeepLink = alertId;
    this._activeTab = "overview";
    this._openAlertDetails("overview", row);
}

export async function handleAlertDetailsSelection(event) {
    if (this._readOnly) return true;
    const path = event.composedPath?.() ?? [event.target];
    const menu = path.find((node) => node?.dataset?.alertDetailsMenu !== undefined);
    if (!menu) return false;
    const service = event.detail?.item?.value ?? event.detail?.value;
    if (service === "delete-history-detail") {
      await handleHistoryAction.call(this, service);
      return true;
    }
    if (service === "acknowledge-temporarily") {
      if (!this._busy) openTimedAcknowledgement.call(this, menu.dataset.alertId);
      return true;
    }
    if (service === "reevaluate") {
      if (this._busy) return true;
      const dialog = this._alertDetailsDialog;
      const alertId = menu.dataset.alertId;
      const previousRow = this._tableRows("overview").find((item) => item.id === alertId);
      if (dialog) dialog.reevaluating = true;
      this._busy = true;
      this._notice = null;
      this._refreshUiState();
      try {
        const result = await this._api.reevaluateAlert(alertId);
        await this._refreshAlerts();
        const row = this._tableRows("overview").find((item) => item.id === alertId);
        const notice = {
          kind: "success",
          text: this._t(result.present ? "success.alert_reevaluated_present" : "success.alert_reevaluated_cleared"),
        };
        if (dialog && this._alertDetailsDialog === dialog) {
          dialog.notice = notice;
          if (!row) dialog.alertKind = "result";
          this._updateAlertDrawer(dialog, row ?? null);
        }
      } catch (error) {
        const notice = { kind: "error", text: this._errorText(error) };
        if (dialog && this._alertDetailsDialog === dialog) {
          dialog.notice = notice;
          this._updateAlertDrawer(dialog, previousRow ?? null);
        }
      } finally {
        if (dialog) dialog.reevaluating = false;
        this._busy = false;
        this._refreshOverviewData();
        this._refreshUiState();
        if (dialog && this._alertDetailsDialog === dialog) {
          dialog.querySelector?.("[data-alert-details-notice]")?.scrollIntoView?.({ block: "start" });
        }
      }
      return true;
    }
    if (!["acknowledge", "unacknowledge"].includes(service)) return true;
    await this._updateAlertAcknowledgement(service, menu.dataset.alertId);
    return true;
}

export function timedAcknowledgementSeconds(preset, value, unit) {
    const seconds = preset === "custom" ? Number(value) * Number(unit) : Number(preset);
    return Number.isSafeInteger(seconds) && seconds > 0 && seconds <= MAX_DURATION_SECONDS
      ? seconds : null;
}

function closeTimedAcknowledgement() {
    const dialog = this._timedAcknowledgementDialog;
    this._timedAcknowledgementDialog = null;
    if (dialog) {
      dialog.open = false;
      dialog.remove();
    }
}

export function openTimedAcknowledgement(alertId) {
    if (this._timedAcknowledgementDialog || !this._alertDetailsDialog) return;
    const dialog = document.createElement("ha-adaptive-dialog");
    dialog.className = "timed-acknowledgement-dialog";
    dialog.headerTitle = this._t("timed_acknowledgement.title");
    dialog.hass = this._hass;
    dialog.width = "small";
    dialog.innerHTML = `
      <div class="timed-acknowledgement-fields">
        <ha-select id="acknowledgement-preset" label="${esc(this._t("timed_acknowledgement.duration"))}" autofocus></ha-select>
        <div class="timed-acknowledgement-custom" hidden>
          ${renderDurationControl("acknowledgement-duration", this._t("timed_acknowledgement.duration"), 1800, 1, MAX_DURATION_SECONDS)}
        </div>
        <ha-alert alert-type="error" hidden></ha-alert>
      </div>
      <div slot="footer" class="timed-acknowledgement-footer">
        <ha-button appearance="plain" data-timed-ack="cancel"><ha-icon slot="start" icon="mdi:close" aria-hidden="true"></ha-icon>${esc(this._t("buttons.cancel"))}</ha-button>
        <ha-button data-timed-ack="confirm"><ha-icon slot="start" icon="mdi:check" aria-hidden="true"></ha-icon>${esc(this._t("overview.acknowledge"))}</ha-button>
      </div>`;
    // Sibling native dialogs share HA's modal stack. Never replace or close the details.
    this._timedAcknowledgementDialog = dialog;
    this.shadowRoot.append(dialog);
    const preset = dialog.querySelector("#acknowledgement-preset");
    const input = dialog.querySelector("#acknowledgement-duration");
    const custom = dialog.querySelector(".timed-acknowledgement-custom");
    const confirm = dialog.querySelector('[data-timed-ack="confirm"]');
    const error = dialog.querySelector("ha-alert");
    let saving = false;
    const duration = () => timedAcknowledgementSeconds(preset.value, durationFieldValue(input), 1);
    const validate = () => {
      confirm.disabled = saving || duration() === null;
    };
    this._configureSelect("acknowledgement-preset", [
      ...[900, 1800, 3600, 86400].map((seconds) => ({
        value: String(seconds), label: this._durationText(seconds),
      })),
      { value: "custom", label: this._t("timed_acknowledgement.custom") },
    ], "1800", () => {
      custom.hidden = preset.value !== "custom";
      validate();
    });
    hydrateDurationFields(dialog, this, validate);
    dialog.querySelector('[data-timed-ack="cancel"]').addEventListener("click", () => { dialog.open = false; });
    confirm.addEventListener("click", async () => {
      const seconds = duration();
      if (saving || seconds === null) return;
      saving = true;
      validate();
      error.hidden = true;
      const success = await this._updateAlertAcknowledgement("acknowledge", alertId, seconds);
      saving = false;
      if (success) {
        dialog.open = false;
      } else {
        error.textContent = this._notice?.text || this._t("timed_acknowledgement.failed");
        error.hidden = false;
        validate();
      }
    });
    dialog.addEventListener("closed", (event) => {
      if (event.target !== dialog) return;
      event.stopPropagation();
      if (this._timedAcknowledgementDialog === dialog) this._timedAcknowledgementDialog = null;
      dialog.remove();
    });
    validate();
    dialog.open = true;
}

export function closeAlertDetailsDialog(afterClosed) {
    closeTimedAcknowledgement.call(this);
    const dialog = this._alertDetailsDialog;
    if (dialog) {
      this._alertDetailsDialog = null;
      dialog.remove?.();
      syncSideDrawer.call(this);
    }
    if (typeof afterClosed === "function") afterClosed();
}

export function nativeTimelineCell(row) {
    if (!globalThis.document?.createElement) {
      if (row.status === "pending") {
        return this._monitoringEnabled ? (row.sequenceProgress || this._remaining(row.due)) : this._t("table.monitoring_suspended");
      }
      return this._date(row.activated);
    }
    const timeline = document.createElement("span");
    timeline.style.cssText = "display:flex;flex-direction:column;line-height:1.35;white-space:nowrap";
    const label = document.createElement("small");
    label.style.cssText = "display:block;margin:0;color:var(--secondary-text-color,#727272)";
    if (row.status === "pending") {
      label.textContent = this._t(row.sequenceProgress ? "alert_details.sequence_progress_label" : "overview.remaining");
      timeline.append(label);
      const value = document.createElement("span");
      if (!this._monitoringEnabled) {
        timeline.style.color = "var(--warning-color,#9a6b00)";
        value.textContent = this._t("table.monitoring_suspended");
      } else {
        if (!row.sequenceProgress) value.dataset.due = row.due;
        value.textContent = row.sequenceProgress || this._remaining(row.due);
      }
      timeline.append(value);
      return timeline;
    }
    label.textContent = this._t("overview.active_since");
    timeline.append(label, this._date(row.activated));
    return timeline;
}

export function openMoreInfo(entityId) {
    if (!this._hass?.states?.[entityId]) return;
    this._preserveOverviewScrollAfterMoreInfo();
    this.dispatchEvent(new CustomEvent("hass-more-info", {
      bubbles: true,
      composed: true,
      detail: { entityId },
    }));
}

export function overviewContentScroller() {
    const subpage = this.shadowRoot?.querySelector?.("#panel-shell");
    return subpage?.shadowRoot?.querySelector?.(".content") ?? null;
}

export function dialogEventTarget() {
    return globalThis.document;
}

export function cancelMoreInfoScrollRestore() {
    const pending = this._moreInfoScrollRestore;
    if (!pending) return;
    pending.target?.removeEventListener?.("dialog-closed", pending.listener, true);
    this._moreInfoScrollRestore = null;
}

export function preserveOverviewScrollAfterMoreInfo() {
    this._cancelMoreInfoScrollRestore();
    if (!this._narrow || this._activeTab !== "overview") return;
    const scroller = this._overviewContentScroller();
    const target = this._dialogEventTarget();
    if (!scroller || typeof target?.addEventListener !== "function") return;
    const scrollTop = scroller.scrollTop;
    const listener = (event) => {
      if (event.detail?.dialog !== "ha-more-info-dialog") return;
      this._cancelMoreInfoScrollRestore();
      const restore = () => {
        if (!this.isConnected) return;
        const currentScroller = this._overviewContentScroller();
        if (currentScroller) currentScroller.scrollTop = scrollTop;
      };
      restore();
      const schedule = globalThis.requestAnimationFrame
        ?? globalThis.window?.requestAnimationFrame;
      if (typeof schedule === "function") {
        schedule(() => schedule(restore));
      } else {
        globalThis.setTimeout?.(restore, 0);
      }
    };
    this._moreInfoScrollRestore = { target, listener };
    target.addEventListener("dialog-closed", listener, true);
}

export function syncNarrowTableHeaderBackgrounds() {
    if (!globalThis.document?.createElement) return;
    const styleId = "alert-manager-narrow-table-header-style";
    for (const selector of [
      "[data-rules-table-page]",
      "[data-coherence-table-page]",
    ]) {
      const root = this.shadowRoot?.querySelector?.(selector)?.shadowRoot;
      if (!root || root.querySelector?.(`#${styleId}`)) continue;
      const style = document.createElement("style");
      style.id = styleId;
      style.textContent = `
        :host([narrow]) .narrow-header-row {
          background: var(--ha-panel-toolbar-background, var(--primary-background-color));
          border-bottom: 1px solid var(--divider-color);
          box-sizing: border-box;
        }
      `;
      root.append(style);
    }
}

export async function handleAlertTableAction(action, button, event) {
  if (action === "toggle-alert-id") {
    event.preventDefault?.();
    event.stopPropagation?.();
    button.setAttribute("aria-expanded", button.getAttribute("aria-expanded") === "true" ? "false" : "true");
    return true;
  }
  if (action === "copy-alert-id") {
    event.preventDefault?.();
    event.stopPropagation?.();
    const status = button.parentElement?.querySelector("[role=status]");
    try {
      await navigator.clipboard.writeText(button.dataset.alertId);
      if (status) status.textContent = this._t("alert_details.copied");
    } catch {
      if (status) status.textContent = this._t("alert_details.copy_failed");
    }
    return true;
  }
  if (action === "open-alert-history") {
    event.preventDefault?.();
    event.stopPropagation?.();
    const alertId = button.dataset.alertId;
    this._closeAlertDetailsDialog(() => {
      this._resetTableFilters("history");
      this._tableState.history.filters.alert = [alertId];
      this._activityArchive = true;
      this._activityLimit = 50;
      this._tableState.history.search = "";
      this._selectedHistoryIds.clear();
      this._historySelectionMode = false;
      this._filterPaneKind = "";
      this._activeTab = "history";
      this._historyStatisticsOpen = false;
      this._notice = null;
      this._navigate("/alert-manager/history");
      this._render();
      void this._refreshHistory();
    });
    return true;
  }
  if (action === "toggle-alert-timestamp") {
    event.preventDefault?.();
    event.stopPropagation?.();
    button.dataset.timestampMode = button.dataset.timestampMode === "relative"
      ? "absolute"
      : "relative";
    this._hydrateAlertDetailTimestamps(button);
    return true;
  }
  if (action === "clear-filter-section") {
    event.preventDefault?.();
    event.stopPropagation?.();
    const kind = button.dataset.tableKind;
    for (const key of String(button.dataset.filterKeys ?? "").split(",").filter(Boolean)) {
      this._tableState[kind].filters[key] = Array.isArray(this._tableState[kind].filters[key]) ? [] : "";
    }
    this._filterPaneKind = kind;
    this._render();
    return true;
  }
  if (action === "toggle-filter-option") {
    if (event.target?.closest?.("ha-checkbox")) return true;
    const kind = button.dataset.tableKind;
    const key = button.dataset.filterKey;
    const value = button.dataset.filterValue;
    const selected = new Set(this._filterValues(this._tableState[kind].filters[key]));
    if (selected.has(value)) selected.delete(value);
    else selected.add(value);
    this._tableState[kind].filters[key] = [...selected];
    this._filterPaneKind = kind;
    this._render();
    return true;
  }
  if (action === "more-info") {
    event.preventDefault?.();
    event.stopPropagation?.();
    const entityId = button.dataset.entityId;
    this._closeAlertDetailsDialog(() => this._openMoreInfo(entityId));
    return true;
  }
  if (action === "open-alert-coherence") {
    event.preventDefault?.();
    event.stopPropagation?.();
    this._closeAlertDetailsDialog(() => this._navigate("/alert-manager/coherence"));
    return true;
  }
  if (action === "open-alert-health") {
    event.preventDefault?.();
    event.stopPropagation?.();
    const packId = button.dataset.packId;
    if (this._readOnly || !Object.hasOwn(healthPage, packId)) return true;
    const path = packId === "system_health" && button.dataset.apps === "true" ? "/config/apps" : healthPage[packId];
    this._closeAlertDetailsDialog(() => this._navigate(path));
    return true;
  }
  if (action === "open-alert-integration") {
    event.preventDefault?.();
    event.stopPropagation?.();
    if (this._readOnly || !button.dataset.integration) return true;
    const path = `/config/integrations/integration/${encodeURIComponent(button.dataset.integration)}`;
    this._closeAlertDetailsDialog(() => this._navigate(path));
    return true;
  }
  if (action === "open-alert-device") {
    event.preventDefault?.();
    event.stopPropagation?.();
    const path = `/config/devices/device/${encodeURIComponent(button.dataset.deviceId)}`;
    this._closeAlertDetailsDialog(() => this._navigate(path));
    return true;
  }
  if (action === "configure-alert-monitoring") {
    event.preventDefault?.(); event.stopPropagation?.();
    if (this._readOnly) return true;
    if (this._narrow) await this._loadNativeBottomSheet();
    this._closeAlertDetailsDialog(() => {
      this._activeTab = "settings";
      this._navigate("/alert-manager/settings");
      this._render();
      void handleAutomaticAction.call(this, "open-automatic-configuration", button);
    });
    return true;
  }
  if (action === "open-alert-rule") {
    event.preventDefault?.();
    event.stopPropagation?.();
    const ruleId = button.dataset.ruleId;
    this._closeAlertDetailsDialog(() => this._openRuleEditor(ruleId, { navigate: true }));
    return true;
  }
  if (action === "close-alert-details") {
    event.preventDefault?.();
    event.stopPropagation?.();
    this._closeAlertDetailsDialog();
    return true;
  }
  return false;
}

export function labelMetadata(labelIds, labelRegistry) {
    return labelIds.map((labelId) => {
      const entry = labelRegistry.get(labelId);
      return {
        id: labelId,
        name: entry?.name || labelId,
        color: entry?.color || "",
        description: entry?.description || "",
        icon: entry?.icon || "",
      };
    });
}

let nativeLabelsLoadPromise;

export function loadNativeLabels(hass) {
    if (customElements.get("ha-label")) return Promise.resolve();
    if (nativeLabelsLoadPromise) return nativeLabelsLoadPromise;
    const homeAssistant = document.querySelector?.("home-assistant");
    const main = homeAssistant?.shadowRoot?.querySelector?.("home-assistant-main");
    const resolver = main?.shadowRoot?.querySelector?.("partial-panel-resolver");
    const configPath = Object.values(hass?.panels ?? {})
      .find((panel) => panel.component_name === "config")?.url_path;
    const loadConfig = resolver?.routerOptions?.routes?.[configPath]?.load;
    if (typeof loadConfig !== "function") return Promise.resolve();
    // Reuse HA's lazy entities table, which registers ha-label and its icons.
    nativeLabelsLoadPromise = Promise.resolve().then(async () => {
      await loadConfig();
      if (!customElements.get("ha-panel-config")) return;
      const configPanel = document.createElement("ha-panel-config");
      await configPanel.routerOptions?.routes?.entities?.load?.();
    }).catch(() => undefined).finally(() => { nativeLabelsLoadPromise = undefined; });
    return nativeLabelsLoadPromise;
}

export function nativeLabelBadges(metadataList, hass) {
    if (metadataList.length) void loadNativeLabels(hass);
    const labels = document.createElement("span");
    labels.style.cssText = "display:flex;min-width:0;gap:4px;overflow:hidden;align-items:center";
    for (const metadata of metadataList) {
      // Keep the native tag so an initially unloaded component can upgrade.
      const label = document.createElement("ha-label");
      label.textContent = metadata.name;
      label.title = metadata.description || metadata.name;
      label.setAttribute("dense", "");
      if (metadata.color) label.setAttribute("color", metadata.color);
      if (metadata.description) label.setAttribute("description", metadata.description);
      label.className = "text-ellipsis";
      if (metadata.icon) {
        const icon = document.createElement("ha-icon");
        icon.setAttribute("slot", "icon");
        icon.setAttribute("icon", metadata.icon);
        label.append(icon);
      }
      labels.append(label);
    }
    return labels;
}
