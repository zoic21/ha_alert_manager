import { handleEntityReplacementAction, renderEntityReplacement } from "./entity-replacement.js";
import { MDI_CLOSE } from "../utils/constants.js";
import { esc } from "../utils/escaping.js";
import { renderSideDrawer } from "../components/configuration-drawer.js";
import { downloadTextPayload } from "../components/config-backups.js";
import { restoreNativeTableSelection } from "../components/alert-table.js";
import { COHERENCE_COLUMNS, COHERENCE_SECONDARY_COLUMNS, COHERENCE_STALE_MS, DEFAULT_COHERENCE_TABLE_STATE } from "../utils/table-preferences.js";

export function coherenceStatsMarkup() {
    const result = this._coherence;
    if (!result) return "";
    const scannedAt = result.scanned_at ? new Date(result.scanned_at).getTime() : NaN;
    const scanIsStale = Number.isFinite(scannedAt)
      && Date.now() - scannedAt > COHERENCE_STALE_MS;
    const zhaStatus = result.checks?.zha_device_ieee;
    const zhaSkipped = ["not_loaded", "metadata_error"].includes(zhaStatus);
    const metadataMissing = Object.entries(result.checks ?? {}).some(
      ([kind, status]) => kind !== "zha_device_ieee" && status === "metadata_error",
    );
    return `${metadataMissing ? `<span class="warning">${esc(this._t("coherence.metadata_error"))}</span>` : ""}
      ${result.checks?.trigger_id === "partial" ? `<span class="warning">${esc(this._t("coherence.triggers_partial"))}</span>` : ""}
      ${result.checks?.service === "partial" ? `<span class="warning">${esc(this._t("coherence.actions_partial"))}</span>` : ""}
      ${zhaSkipped ? `<span class="warning">${esc(this._t(`coherence.zha_status.${zhaStatus}`))}</span>` : ""}
      ${result.scanned_at ? `<span class="coherence-scan-date${scanIsStale ? " stale" : ""}">${esc(this._t("coherence.stats.scanned_at", { date: this._date(result.scanned_at) }))}</span>` : ""}
      <span>${esc(this._t("coherence.stats.missing", { count: result.missing_count ?? 0 }))}</span>
      <span>${esc(this._t("coherence.stats.files", { count: result.files_scanned ?? 0 }))}</span>
      <span>${esc(this._t("coherence.stats.references", { count: result.references_checked ?? 0 }))}</span>
      <span>${esc(this._t("coherence.stats.duration", { duration: result.duration_ms ?? 0 }))}</span>
      ${result.files_skipped ? `<span class="warning">${esc(this._t("coherence.stats.skipped", { count: result.files_skipped }))}</span>` : ""}`;
}

export function coherenceTableRows() {
    return (this._coherence?.results ?? []).map((result, index) => {
      const reference = result.reference ?? result.entity_id;
      const kind = result.reference_type ?? "entity_id";
      const entity = kind === "entity_id" && Boolean(result.entity_id);
      const message = kind === "zha_device_ieee" ? this._t("coherence.zha_missing")
        : kind === "entity_id" ? "" : this._t(`coherence.missing.${kind}`);
      const row = {
        id: `${reference}:${result.file}:${result.line}:${index}`,
        index,
        entity: reference,
        ignorable: entity,
        target: entity ? result.correction_target ?? "" : "",
        replaceable: entity && Boolean(result.replacement_available) && !this._readOnly,
        selectable: entity && Boolean(result.correction_target) && !this._readOnly,
        message,
        type: this._t(`coherence.types.${result.source_type}`),
        source: result.source_name || "—",
        file: result.file,
        line: String(result.line),
        lineSort: Number(result.line),
        link: result.link ?? null,
      };
      row.search_index = [row.entity, row.message, row.target, row.type, row.source, row.file, row.line].join(" ");
      return row;
    });
}

export function refreshCoherenceData() {
    if (this._activeTab !== "coherence") return;
    const exportButton = this.shadowRoot?.querySelector?.('[data-action="export-entities"]');
    if (exportButton) {
      exportButton.disabled = Boolean(this._entityExportLoading);
      const label = exportButton.querySelector?.("[data-action-label]");
      if (label) label.textContent = this._t(
        this._entityExportLoading ? "coherence.export.loading" : "coherence.export.button",
      );
    }
    const tablePage = this.shadowRoot?.querySelector?.("[data-coherence-table-page]");
    if (!tablePage || !this._coherence) {
      this._render();
      return;
    }
    const stats = tablePage.querySelector?.("[data-coherence-stats]");
    if (stats) stats.innerHTML = this._coherenceStatsMarkup();
    const button = tablePage.querySelector?.('[data-action="scan-coherence"]');
    if (button) {
      button.disabled = this._coherenceLoading;
      const label = button.querySelector?.("[data-action-label]");
      if (label) label.textContent = this._t(
        this._coherenceLoading ? "coherence.scanning" : "coherence.scan",
      );
    }
    const data = this._coherenceTableRows();
    tablePage.hass = this._hass;
    tablePage.data = data;
    tablePage._alertManagerRows = data;
    tablePage.noDataText = this._t("coherence.empty");
    updateCoherenceSelection.call(this, tablePage);
    this._refreshUiState();
}

export function hydrateCoherenceTable() {
    hydrateEntityExport(this.shadowRoot, this);
    const tablePage = this.shadowRoot?.querySelector?.("[data-coherence-table-page]");
    if (!tablePage || !this._coherence) return;
    const state = this._ensureCoherenceTableState();
    tablePage.hass = this._hass;
    tablePage.narrow = Boolean(this._narrow);
    tablePage.tabs = this._tabs();
    tablePage.route = { prefix: "", path: "/alert-manager/coherence" };
    tablePage.mainPage = true;
    tablePage.backPath = undefined;
    tablePage.backCallback = undefined;
    tablePage.id = "id";
    tablePage.clickable = false;
    tablePage.searchLabel = this._t("table.search");
    tablePage.filter = state.search;
    tablePage.columns = {
      entity: {
        title: this._t("coherence.columns.entity"),
        label: this._t("coherence.columns.entity"),
        main: true,
        sortable: true,
        groupable: true,
        hideable: false,
        minWidth: "190px",
        flex: 1.2,
        template: (row) => this._nativeCoherenceEntityCell(row, Boolean(this._narrow)),
      },
      target: {
        title: this._t("coherence.columns.target"),
        sortable: true,
        minWidth: "190px",
        flex: 1.2,
      },
      type: {
        title: this._t("coherence.columns.type"),
        sortable: true,
        minWidth: "130px",
        flex: 0.8,
      },
      source: {
        title: this._t("coherence.columns.source"),
        sortable: true,
        minWidth: "180px",
        flex: 1.1,
      },
      file: {
        title: this._t("coherence.columns.file"),
        sortable: true,
        minWidth: "220px",
        flex: 1.4,
      },
      line: {
        title: this._t("coherence.columns.line"),
        sortable: true,
        valueColumn: "lineSort",
        type: "numeric",
        minWidth: "72px",
        flex: 0.4,
      },
      action: {
        title: "",
        label: this._t("coherence.columns.action"),
        // Cell padding (32px), two icon buttons (80px) and Replace (56px + label).
        minWidth: "calc(168px + 72px * var(--ha-font-size-scale, 1))",
        flex: 0.8,
        template: (row) => this._nativeCoherenceActionCell(row),
      },
      search_index: {
        title: "",
        hidden: true,
        filterable: true,
      },
    };
    const data = this._coherenceTableRows();
    tablePage.columnOrder = [...state.columnOrder];
    tablePage.hiddenColumns = [...state.hiddenColumns];
    tablePage.initialSorting = { column: state.sortBy, direction: state.sortDirection };
    tablePage.initialGroupColumn = state.groupBy || undefined;
    tablePage.data = data;
    tablePage._alertManagerRows = data;
    tablePage.noDataText = this._t("coherence.empty");
    tablePage.selectable = !this._readOnly;
    tablePage._selectMode = !this._readOnly && this._selectedCoherenceIds.size > 0;
    updateCoherenceSelection.call(this, tablePage);
    restoreNativeTableSelection(tablePage, this._selectedCoherenceIds);
    if (tablePage._alertManagerCoherenceHydrated) return;
    tablePage._alertManagerCoherenceHydrated = true;
    tablePage.addEventListener("selection-changed", (event) => {
      const available = new Set(tablePage._alertManagerRows.filter((row) => row.selectable).map((row) => row.id));
      this._selectedCoherenceIds = new Set((event.detail?.value ?? []).map(String).filter((id) => available.has(id)));
      updateCoherenceSelection.call(this, tablePage);
    });
    tablePage.addEventListener("search-changed", (event) => {
      state.search = String(event.detail?.value ?? "");
    });
    tablePage.addEventListener("sorting-changed", (event) => {
      const column = event.detail?.column;
      const direction = event.detail?.direction;
      if (!COHERENCE_COLUMNS.includes(column) || column === "action") return;
      if (!["asc", "desc"].includes(direction)) return;
      state.sortBy = column;
      state.sortDirection = direction;
      this._saveCoherenceTableState();
    });
    tablePage.addEventListener("grouping-changed", (event) => {
      state.groupBy = event.detail?.value === "entity" ? "entity" : "";
      this._saveCoherenceTableState();
    });
    tablePage.addEventListener("columns-changed", (event) => {
      const order = Array.isArray(event.detail?.columnOrder)
        ? event.detail.columnOrder.filter((column) => COHERENCE_COLUMNS.includes(column))
        : [...DEFAULT_COHERENCE_TABLE_STATE.columnOrder];
      state.columnOrder = [
        ...order,
        ...COHERENCE_COLUMNS.filter((column) => !order.includes(column)),
      ];
      state.hiddenColumns = (event.detail?.hiddenColumns ?? [])
        .filter((column) => COHERENCE_COLUMNS.includes(column) && column !== "entity");
      this._saveCoherenceTableState();
    });
}

function updateCoherenceSelection(tablePage) {
    const available = new Set(tablePage._alertManagerRows.filter((row) => row.selectable).map((row) => row.id));
    for (const id of this._selectedCoherenceIds) {
      if (!available.has(id)) this._selectedCoherenceIds.delete(id);
    }
    const count = this._selectedCoherenceIds.size;
    tablePage.selected = count;
    const button = tablePage.querySelector?.('[data-action="correct-selected-coherence"]');
    if (button) {
      const label = button.querySelector?.("[data-action-label]") ?? button;
      label.textContent = this._t("coherence.correction.selected", { count });
      button.disabled = !count || Boolean(this._entityReplacement?.busy);
    }
}

export function nativeCoherenceEntityCell(row, narrow = false) {
    if (!globalThis.document?.createElement) return row.entity;
    if (!narrow && !row.message) {
      const content = document.createElement("span");
      content.textContent = row.entity;
      return content;
    }
    const state = narrow ? this._ensureCoherenceTableState() : null;
    const hiddenColumns = new Set(state?.hiddenColumns);
    const secondaryColumns = (state?.columnOrder ?? []).filter((column) => (
      COHERENCE_SECONDARY_COLUMNS.has(column) && !hiddenColumns.has(column)
    ));
    const content = document.createElement("span");
    content.style.cssText = "display:flex;min-width:0;flex-direction:column;line-height:1.35";
    const primary = document.createElement("span");
    primary.textContent = row.entity;
    if (row.message) content.title = `${row.entity} · ${row.message}`;
    primary.style.cssText = "overflow:hidden;color:var(--primary-text-color,#212121);font-weight:var(--ha-font-weight-medium,500);text-overflow:ellipsis;white-space:nowrap";
    content.append(primary);
    if (row.message) {
      const message = document.createElement("span");
      message.textContent = row.message;
      message.style.cssText = "color:var(--secondary-text-color);font-size:var(--ha-font-size-s,12px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
      content.append(message);
    }
    if (secondaryColumns.length) {
      const secondary = document.createElement("span");
      secondary.textContent = secondaryColumns
        .map((column) => row[column])
        .filter((value) => value !== undefined && value !== null && value !== "")
        .join(" · ");
      secondary.style.cssText = "display:block;min-width:0;overflow:hidden;color:var(--secondary-text-color,#727272);font-weight:var(--ha-font-weight-normal,400);text-overflow:ellipsis;white-space:nowrap";
      content.append(secondary);
    }
    return content;
}

export function openCoherenceLink(link) {
    if (link?.type === "custom_rule") {
      if (!this._readOnly) void this._openRuleEditor(link.path, { navigate: true });
    } else if (link?.type === "more_info") this._openMoreInfo(link.entity_id);
    else if (link?.type === "navigate") this._navigate(link.path, true);
}

export function nativeCoherenceActionCell(row) {
    if (!globalThis.document?.createElement) return "";
    const content = document.createElement("span");
    content.style.cssText = "display:flex;align-items:center;justify-content:flex-end;--ha-icon-button-size:40px;white-space:nowrap";
    if ((row.target || row.replaceable) && !this._readOnly) {
      const correct = document.createElement("ha-button");
      correct.style.flex = "none";
      correct.setAttribute("appearance", "plain");
      correct.textContent = this._t(row.target ? "coherence.correction.button" : "coherence.replacement.apply");
      const icon = document.createElement("ha-icon");
      icon.setAttribute("slot", "start");
      icon.setAttribute("icon", row.target ? "mdi:check" : "mdi:swap-horizontal");
      icon.setAttribute("aria-hidden", "true");
      correct.append(icon);
      correct.disabled = Boolean(this._entityReplacement?.busy);
      correct.addEventListener("click", (event) => {
        event.stopPropagation();
        void handleEntityReplacementAction.call(this, row.target ? "correct-coherence" : "open-entity-replacement", { dataset: { rowIndex: row.index, entityId: row.entity } });
      });
      content.append(correct);
    }
    if (row.ignorable && !this._readOnly) {
      const ignore = document.createElement("ha-icon-button");
      const label = this._t("coherence.ignore.button", { entity_id: row.entity });
      ignore.setAttribute("aria-label", label);
      ignore.setAttribute("title", label);
      ignore.style.flex = "none";
      ignore.disabled = this._coherenceLoading;
      const icon = document.createElement("ha-icon");
      icon.setAttribute("icon", "mdi:eye-off-outline");
      icon.setAttribute("aria-hidden", "true");
      ignore.append(icon);
      ignore.addEventListener("click", (event) => {
        event.stopPropagation();
        void handleCoherenceAction.call(this, "ignore-coherence-entity", { dataset: { entityId: row.entity } });
      });
      content.append(ignore);
    }
    if (row.link) {
      const open = document.createElement("ha-icon-button");
      open.setAttribute("aria-label", this._t("coherence.open"));
      open.setAttribute("title", this._t("coherence.open"));
      open.style.cssText = "flex:none;color:var(--primary-color)";
      const icon = document.createElement("ha-icon");
      icon.setAttribute("icon", "mdi:open-in-new");
      icon.setAttribute("aria-hidden", "true");
      open.append(icon);
      open.addEventListener("click", (event) => {
        event.stopPropagation();
        this._openCoherenceLink(row.link);
      });
      content.append(open);
    }
    return content;
}

function renderCoherenceHistoryDrawer({ kind, translationKey, content, bottomSheetTag, t }) {
    const drawer = `<ha-card outlined class="side-drawer ${kind}-drawer" role="dialog" aria-modal="false" aria-label="${esc(t(`${translationKey}.title`))}">
        <ha-dialog-header show-border>
          <ha-icon-button slot="navigationIcon" path="${MDI_CLOSE}" data-action="close-${kind}" aria-label="${esc(t(`${translationKey}.close`))}"></ha-icon-button>
          <span slot="title">${esc(t(`${translationKey}.title`))}</span>
        </ha-dialog-header>
        <div class="side-drawer-form"><section class="side-drawer-section">${content}</section></div>
      </ha-card>`;
    return renderSideDrawer({
      drawer,
      backdropClass: `${kind}-drawer-backdrop`,
      closeAction: `close-${kind}`,
      bottomSheetTag,
    });
}

export function renderDeletedEntitiesDrawer({
  data, loading, error, formatDate, bottomSheetTag, t,
}) {
    const entities = data?.entities ?? [];
    const content = loading
      ? `<div class="loading compact">${esc(t("coherence.deleted_entities.loading"))}</div>`
      : error
        ? `<ha-alert alert-type="error">${esc(error)}</ha-alert>`
        : `<p class="deleted-entities-description">${esc(t("coherence.deleted_entities.description"))}</p>
          ${entities.length
            ? `<div class="deleted-entities-list" role="list">${entities.map((entry) => `
              <div class="deleted-entity-row" role="listitem">
                <div class="deleted-entity-primary">
                  <code>${esc(entry.entity_id)}</code>
                  ${entry.name ? `<span>${esc(entry.name)}</span>` : ""}
                </div>
                <div class="deleted-entity-metadata">
                  <span>${esc(entry.platform)}</span>
                  <time datetime="${esc(entry.deleted_at)}">${esc(formatDate(entry.deleted_at))}</time>
                </div>
              </div>`).join("")}</div>`
            : `<div class="empty compact">${esc(t("coherence.deleted_entities.empty"))}</div>`}`;
    return renderCoherenceHistoryDrawer({
      kind: "deleted-entities",
      translationKey: "coherence.deleted_entities",
      content,
      bottomSheetTag,
      t,
    });
}

export function groupEntityRenames(renames) {
    const groups = new Map();
    for (const entry of renames) {
      // Names can be reused by another entity; only registry identity joins events.
      const key = entry.registry_entry_id || entry;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    }
    return [...groups.values()];
}

function entityRenameIds(oldId, newId, oldLabel, newLabel) {
    return `<div class="entity-rename-ids">
      <code title="${esc(oldLabel)}">${esc(oldId)}</code>
      <div class="entity-rename-new">
        <ha-icon icon="mdi:arrow-right" aria-hidden="true"></ha-icon>
        <code title="${esc(newLabel)}">${esc(newId)}</code>
      </div>
    </div>`;
}

export function renderEntityRenamesDrawer({
  data, loading, error, formatDate, bottomSheetTag, t,
}) {
    const groups = groupEntityRenames(data?.renames ?? []);
    const content = loading
      ? `<div class="loading compact">${esc(t("coherence.entity_renames.loading"))}</div>`
      : error
        ? `<ha-alert alert-type="error">${esc(error)}</ha-alert>`
        : `<p class="deleted-entities-description">${esc(t("coherence.entity_renames.description"))}</p>
          ${groups.length
            ? `<div class="deleted-entities-list" role="list">${groups.map((entries) => {
              const latest = entries[0];
              const first = entries[entries.length - 1];
              return `<div class="entity-rename-group" role="listitem">
                <ha-expansion-panel left-chevron>
                  <div slot="header" class="entity-rename-summary">
                    ${entityRenameIds(first.old_entity_id, latest.new_entity_id, t("coherence.entity_renames.initial"), t("coherence.entity_renames.final"))}
                    <div class="entity-rename-metadata">
                      <span>${esc(t("coherence.entity_renames.changes", { count: entries.length }))}</span>
                      <time datetime="${esc(latest.renamed_at)}">${esc(formatDate(latest.renamed_at))}</time>
                    </div>
                  </div>
                  <ol class="entity-rename-steps">${[...entries].reverse().map((entry) => `
                    <li class="entity-rename-step">
                      ${entityRenameIds(entry.old_entity_id, entry.new_entity_id, t("coherence.entity_renames.old"), t("coherence.entity_renames.new"))}
                      <time class="entity-rename-metadata" datetime="${esc(entry.renamed_at)}">${esc(formatDate(entry.renamed_at))}</time>
                    </li>`).join("")}
                  </ol>
                </ha-expansion-panel>
                <ha-icon-button data-action="more-info" data-entity-id="${esc(latest.current_entity_id ?? "")}" ${latest.current_entity_id ? "" : "disabled"} aria-label="${esc(t("coherence.entity_renames.more_info"))}" title="${esc(t("coherence.entity_renames.more_info"))}"><ha-icon icon="mdi:information-outline"></ha-icon></ha-icon-button>
              </div>`;
            }).join("")}</div>`
            : `<div class="empty compact">${esc(t("coherence.entity_renames.empty"))}</div>`}`;
    return renderCoherenceHistoryDrawer({
      kind: "entity-renames",
      translationKey: "coherence.entity_renames",
      content,
      bottomSheetTag,
      t,
    });
}

function coherenceActionsMarkup({ loading, deletedEntitiesLoading, entityExportLoading, t }) {
    return `<div class="coherence-actions">
      <div class="coherence-action-column">
      <ha-button appearance="accent" variant="brand" data-action="scan-coherence" ${loading ? "disabled" : ""}><span data-action-label>${esc(t(loading ? "coherence.scanning" : "coherence.scan"))}</span></ha-button>
      <ha-button appearance="outlined" data-action="open-deleted-entities" ${deletedEntitiesLoading ? "disabled" : ""}>${esc(t("coherence.deleted_entities.button"))}</ha-button>
      <ha-button appearance="outlined" data-action="export-entities" ${entityExportLoading ? "disabled" : ""}>
        <span class="coherence-export-label">
          <span aria-hidden="true">${esc(t("coherence.export.button"))}</span>
          <span aria-hidden="true">${esc(t("coherence.export.loading"))}</span>
          <span data-action-label>${esc(t(entityExportLoading ? "coherence.export.loading" : "coherence.export.button"))}</span>
        </span>
      </ha-button>
      </div>
      <div class="coherence-action-column">
        <ha-button appearance="outlined" data-action="open-entity-renames">${esc(t("coherence.entity_renames.button"))}</ha-button>
        <ha-button appearance="outlined" data-action="open-entity-replacement">${esc(t("coherence.replacement.button"))}</ha-button>
      </div>
    </div>`;
}

function coherenceIntroduction(t) {
    const description = esc(t("coherence.description"));
    return `<div><h2>${esc(t("coherence.title"))}</h2>
      <p class="coherence-description-desktop">${description}</p>
      <ha-expansion-panel class="coherence-description-mobile">
        <span slot="header">${esc(t("coherence.about"))}</span>
        <p>${description}</p>
      </ha-expansion-panel>
    </div>`;
}

export function renderEntityExportDialog({ t }) {
    return `<ha-dialog id="entity-export-dialog" type="alert" width="small" header-title="${esc(t("coherence.export.button"))}" aria-describedby="entity-export-warning">
      <ha-alert id="entity-export-warning" alert-type="warning">${esc(t("coherence.export.warning"))}</ha-alert>
      <ha-dialog-footer slot="footer">
        <ha-button slot="secondaryAction" appearance="plain" data-action="close-entity-export">${esc(t("buttons.cancel"))}</ha-button>
        <ha-button slot="primaryAction" appearance="accent" data-action="download-entities">${esc(t("coherence.export.download"))}</ha-button>
      </ha-dialog-footer>
    </ha-dialog>`;
}

export function hydrateEntityExport(root, context) {
    if (!context._entityExportOpen) return;
    const dialog = root?.querySelector?.("#entity-export-dialog");
    if (!dialog || dialog.dataset.configured) return;
    dialog.dataset.configured = "true";
    dialog.hass = context._hass;
    dialog.scrimClickAction = "close";
    dialog.escapeKeyAction = "close";
    dialog.addEventListener("closed", () => {
      if (!context._entityExportOpen) return;
      context._entityExportOpen = false;
      context._render();
    });
    dialog.open = true;
}

export function renderCoherence(context) {
    const {
      result,
      loading,
      pageMessages,
      statsMarkup,
      deletedEntities = null,
      deletedEntitiesLoading = false,
      deletedEntitiesError = null,
      deletedEntitiesOpen = false,
      entityRenames = null,
      entityRenamesLoading = false,
      entityRenamesError = null,
      entityRenamesOpen = false,
      entityExportLoading = false,
      entityExportOpen = false,
      entityReplacement = null,
      bottomSheetTag,
      formatDate = (value) => value,
      t,
    } = context;
    const actions = coherenceActionsMarkup({ loading, deletedEntitiesLoading, entityExportLoading, t });
    const drawer = deletedEntitiesOpen
      ? renderDeletedEntitiesDrawer({
          data: deletedEntities,
          loading: deletedEntitiesLoading,
          error: deletedEntitiesError,
          formatDate,
          bottomSheetTag,
          t,
        })
      : entityRenamesOpen
        ? renderEntityRenamesDrawer({
            data: entityRenames,
            loading: entityRenamesLoading,
            error: entityRenamesError,
            formatDate,
            bottomSheetTag,
            t,
          })
        : "";
    const replacementDialog = renderEntityReplacement({ state: entityReplacement, t });
    const exportDialog = entityExportOpen ? renderEntityExportDialog({ t }) : "";
    if (!result) {
      return `<ha-card outlined class="panel coherence-panel">
        <div class="coherence-header">
          ${coherenceIntroduction(t)}
          ${actions}
        </div>
        <div class="empty compact">${esc(t("coherence.not_scanned"))}</div>
      </ha-card>${drawer}${replacementDialog}${exportDialog}`;
    }
    return `<hass-tabs-subpage-data-table
      id="panel-shell"
      data-coherence-table-page
      main-page
    >
      <div slot="selection-bar" class="selection-actions">
        <ha-button appearance="plain" variant="brand" data-action="correct-selected-coherence" title="${esc(t("coherence.correction.button"))}" disabled><span data-action-label>${esc(t("coherence.correction.selected", { count: 0 }))}</span></ha-button>
      </div>
      <div slot="top-header" class="table-page-top">
        ${pageMessages}
        <ha-card outlined class="panel coherence-panel">
          <div class="coherence-header">
            ${coherenceIntroduction(t)}
            ${actions}
          </div>
          <div class="coherence-stats" data-coherence-stats>${statsMarkup}</div>
        </ha-card>
      </div>
    </hass-tabs-subpage-data-table>${drawer}${replacementDialog}${exportDialog}`;
}

export function renderCoherencePanel() {
    return renderCoherence({
      result: this._coherence,
      loading: this._coherenceLoading,
      pageMessages: this._coherence ? this._renderPageMessages() : "",
      statsMarkup: this._coherence ? this._coherenceStatsMarkup() : "",
      deletedEntities: this._deletedEntitiesState.data,
      deletedEntitiesLoading: this._deletedEntitiesState.loading,
      deletedEntitiesError: this._deletedEntitiesState.error,
      deletedEntitiesOpen: this._configurationDrawer?.kind === "deleted-entities",
      entityRenames: this._entityRenamesState.data,
      entityRenamesLoading: this._entityRenamesState.loading,
      entityRenamesError: this._entityRenamesState.error,
      entityRenamesOpen: this._configurationDrawer?.kind === "entity-renames",
      entityExportLoading: this._entityExportLoading,
      entityExportOpen: this._entityExportOpen,
      entityReplacement: this._entityReplacement,
      bottomSheetTag: this._nativeBottomSheetTag(),
      formatDate: (value) => this._date(value),
      t: (key, replacements) => this._t(key, replacements),
    });
}

export async function handleCoherenceAction(action, button) {
  if (action.endsWith("-entity-replacement") || ["correct-coherence", "correct-selected-coherence"].includes(action)) return handleEntityReplacementAction.call(this, action, button);
  if (action === "export-entities") {
    if (this._readOnly || this._entityExportLoading) return true;
    this._entityExportOpen = true;
    this._render();
    return true;
  }
  if (action === "close-entity-export") {
    this._entityExportOpen = false;
    this._render();
    return true;
  }
  if (action === "download-entities") {
    if (this._readOnly || this._entityExportLoading || !this._entityExportOpen) return true;
    this._entityExportOpen = false;
    this._entityExportLoading = true;
    this._pageNotice = null;
    this._render();
    try {
      const payload = await this._api.exportEntities();
      if (!downloadTextPayload(payload)) throw new Error("entity_export_failed");
    } catch (error) {
      const detail = error?.code === "entity_export_failed" ? error.message : null;
      const text = detail && detail !== "entity_export_failed"
        ? this._t("coherence.export.attribute_error", { attribute: detail })
        : this._t("coherence.export.error");
      this._pageNotice = { kind: "error", text };
    } finally {
      this._entityExportLoading = false;
      this._refreshCoherenceData();
    }
    return true;
  }
  if (["close-deleted-entities", "close-entity-renames"].includes(action)) {
    if (this._configurationDrawer?.kind !== action.slice(6)) return false;
    this._configurationDrawer = null;
    this._render();
    return true;
  }
  if (["open-deleted-entities", "open-entity-renames"].includes(action)) {
    if (this._readOnly) return true;
    const isRenames = action === "open-entity-renames";
    const state = isRenames ? this._entityRenamesState : this._deletedEntitiesState;
    if (state.loading) return true;
    this._configurationDrawer = { kind: action.slice(5) };
    state.loading = true;
    state.error = null;
    this._render();
    try {
      state.data = isRenames
        ? await this._api.entityRenames()
        : await this._api.call({ type: "alert_manager/coherence/deleted_entities/list" });
    } catch (error) {
      state.error = this._errorText(error);
    } finally {
      state.loading = false;
      this._render();
    }
    return true;
  }
  const ignoring = action === "ignore-coherence-entity";
  if (!ignoring && action !== "scan-coherence") return false;
  if (this._coherenceLoading) return true;
  const entityId = button?.dataset?.entityId;
  if (ignoring && (!entityId || this._readOnly || this._entityReplacement?.busy)) return true;
  this._coherenceLoading = true;
  this._notice = null;
  this._refreshCoherenceData();
  let ignored = false;
  try {
    if (ignoring) {
      const { ignored_entity_references: references } = await this._api.ignoreCoherenceEntity(entityId);
      this._config = { ...this._config, coherence_ignored_entity_references: references };
      const draftReferences = this._settingsDraft?.coherence_ignored_entity_references;
      if (draftReferences && !draftReferences.includes(entityId)) draftReferences.push(entityId);
      ignored = true;
    }
    this._coherence = await this._api.scanCoherence({ afterCurrent: ignoring });
    this._coherenceScannedAt = this._coherence?.scanned_at ?? this._coherenceScannedAt;
    if (ignoring) {
      this._notice = { kind: "success", text: this._t("coherence.ignore.success", { entity_id: entityId }) };
    }
  } catch (error) {
    this._notice = {
      kind: "error",
      text: ignored ? this._t("coherence.ignore.scan_error", { entity_id: entityId }) : this._errorText(error),
    };
  } finally {
    this._coherenceLoading = false;
    this._refreshCoherenceData();
  }
  return true;
}
