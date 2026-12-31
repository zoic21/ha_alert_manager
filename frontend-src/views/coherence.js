import { restoreListScroll } from "../utils/panel-scroll.js";
import { handleEntityReplacementAction, renderEntityReplacement, hydrateEntityReplacement } from "./entity-replacement.js";
import { MDI_CLOSE } from "../utils/constants.js";
import { esc } from "../utils/escaping.js";
import { renderDrawerResizeHandle, renderSideDrawer, replaceConfigurationDrawer } from "../components/configuration-drawer.js";
import { downloadTextPayload } from "../components/config-backups.js";
import { coherenceList, coherenceOverview, filterCoherenceGroups, groupCoherenceFindings } from "../components/coherence-findings.js";
import { COHERENCE_STALE_MS } from "../utils/table-preferences.js";

function coherenceWarnings() {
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
      ${result.files_skipped ? `<span class="warning">${esc(this._t("coherence.stats.skipped", { count: result.files_skipped }))}</span>` : ""}
      ${scanIsStale ? `<span class="coherence-scan-date stale">${esc(this._t("coherence.overview.stale"))}</span>` : ""}`.trim();
}

export function coherenceStatsMarkup() {
    const result = this._coherence;
    if (!result) return "";
    return `${coherenceWarnings.call(this)}
      ${result.scanned_at ? `<span class="coherence-scan-date">${esc(this._t("coherence.stats.scanned_at", { date: this._date(result.scanned_at) }))}</span>` : ""}
      <span>${esc(this._t("coherence.stats.missing", { count: result.missing_count ?? 0 }))}</span>
      <span>${esc(this._t("coherence.stats.files", { count: result.files_scanned ?? 0 }))}</span>
      <span>${esc(this._t("coherence.stats.references", { count: result.references_checked ?? 0 }))}</span>
      <span>${esc(this._t("coherence.stats.duration", { duration: result.duration_ms ?? 0 }))}</span>`;
}

export function coherenceFindings() {
    return (this._coherence?.results ?? []).map((result, index) => {
      const reference = result.reference ?? result.entity_id;
      const kind = result.reference_type ?? "entity_id";
      const entity = kind === "entity_id" && Boolean(result.entity_id);
      const message = kind === "zha_device_ieee" ? this._t("coherence.zha_missing")
        : kind === "entity_id" ? "" : this._t(`coherence.missing.${kind}`);
      const row = {
        kind,
        name: result.name,
        deletedAt: result.deleted_at,
        renamedAt: result.renamed_at,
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
        link: result.link ?? null,
      };
      row.search_index = [row.entity, row.message, row.target, row.type, row.source, row.file, row.line].join(" ");
      return row;
    });
}

export function openCoherenceLink(link) {
    if (link?.type === "custom_rule") {
      if (!this._readOnly) void this._openRuleEditor(link.path, { navigate: true });
    } else if (link?.type === "more_info") this._openMoreInfo(link.entity_id);
    else if (link?.type === "navigate") this._navigate(link.path, true);
}

function renderCoherenceHistoryDrawer({ kind, translationKey, content, bottomSheetTag, t, title = t(`${translationKey}.title`) }) {
    const drawer = `<ha-card outlined class="side-drawer ${kind}-drawer configuration-drawer" role="dialog" aria-modal="false" aria-label="${esc(title)}">
        ${renderDrawerResizeHandle(t("rules.aria_resize"))}
        <ha-dialog-header show-border>
          <ha-icon-button slot="navigationIcon" path="${MDI_CLOSE}" data-action="close-${kind}" aria-label="${esc(t("buttons.close"))}" title="${esc(t("buttons.close"))}"></ha-icon-button>
          <span slot="title">${esc(title)}</span>
        </ha-dialog-header>
        <div class="side-drawer-form"><section class="side-drawer-section"><div data-active-notice></div>${content}</section></div>
      </ha-card>`;
    return renderSideDrawer({
      drawer,
      backdropClass: `${kind}-drawer-backdrop configuration-drawer-backdrop co-backdrop`,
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

export function renderEntityExportDialog({ t }) {
    return `<ha-dialog id="entity-export-dialog" type="alert" width="small" header-title="${esc(t("coherence.export.title"))}" aria-describedby="entity-export-warning">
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

function coherenceDrawer(context) {
    const {
      drawerKind, statsMarkup, ignored = [],
      deletedEntities = null,
      deletedEntitiesLoading = false,
      deletedEntitiesError = null,
      deletedEntitiesOpen = false,
      entityRenames = null,
      entityRenamesLoading = false,
      entityRenamesError = null,
      entityRenamesOpen = false,
      entityReplacement = null,
      bottomSheetTag,
      formatDate = (value) => value,
      t,
    } = context;
    if (entityReplacement) return renderEntityReplacement({ state: entityReplacement, hass: context.hass, t, bottomSheetTag, formatDate });
    if (drawerKind === "coherence-report" || drawerKind === "coherence-ignored") {
      const report = drawerKind === "coherence-report";
      const content = report
        ? `<p>${esc(t("coherence.description"))}</p><div class="coherence-stats">${statsMarkup || esc(t("coherence.not_scanned"))}</div>`
        : ignored.length ? ignored.map((id) => `<div class="co-exclusion"><code>${esc(id)}</code>
          <ha-button appearance="plain" data-action="unignore-coherence-entity" data-entity-id="${esc(id)}">${esc(t("coherence.overview.restore"))}</ha-button></div>`).join("")
          : `<p>${esc(t("coherence.overview.none_ignored"))}</p>`;
      return renderCoherenceHistoryDrawer({ kind: drawerKind, bottomSheetTag, content, t,
        title: t(report ? "coherence.overview.report" : "coherence.overview.ignored") });
    }
    return deletedEntitiesOpen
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
}

export function renderCoherence(context) {
    const page = coherenceOverview({ search: "", rows: [], groups: [], formatDate: (value) => value, ...context });
    return `<section class="am-activity am-coherence" data-coherence-page>${page}</section>
      ${coherenceDrawer(context)}${context.entityExportOpen ? renderEntityExportDialog(context) : ""}`;
}

function coherenceContext(panel) {
    const t = (key, values) => panel._t(key, values);
    const rows = panel._coherenceFindings();
    return {
      t, rows, groups: groupCoherenceFindings(rows, panel._hass, t),
      search: panel._coherenceSearch || "", hass: panel._hass,
      result: panel._coherence, loading: panel._coherenceLoading,
      entityExportLoading: panel._entityExportLoading, entityExportOpen: panel._entityExportOpen,
      formatDate: (value) => panel._date(value),
      warnings: coherenceWarnings.call(panel),
    };
}

function drawerContext(panel) {
    return {
      drawerKind: panel._configurationDrawer?.kind,
      ignored: panel._config?.coherence_ignored_entity_references,
      statsMarkup: panel._coherenceStatsMarkup(),
      hass: panel._hass, entityReplacement: panel._entityReplacement,
      bottomSheetTag: panel._nativeBottomSheetTag(),
      formatDate: (value) => panel._date(value),
      t: (key, replacements) => panel._t(key, replacements),
      deletedEntities: panel._deletedEntitiesState.data,
      deletedEntitiesLoading: panel._deletedEntitiesState.loading,
      deletedEntitiesError: panel._deletedEntitiesState.error,
      deletedEntitiesOpen: panel._configurationDrawer?.kind === "deleted-entities",
      entityRenames: panel._entityRenamesState.data,
      entityRenamesLoading: panel._entityRenamesState.loading,
      entityRenamesError: panel._entityRenamesState.error,
      entityRenamesOpen: panel._configurationDrawer?.kind === "entity-renames",
    };
}

export function renderCoherencePanel() {
    return renderCoherence({ ...coherenceContext(this), ...drawerContext(this) });
}

export function refreshCoherenceDrawer() {
  if (this._activeTab !== "coherence") return;
  const page = this.shadowRoot?.querySelector?.("[data-coherence-page]");
  if (!page) return this._render();
  page.inert = Boolean(this._entityReplacement || this._configurationDrawer);
  replaceConfigurationDrawer(this.shadowRoot, coherenceDrawer(drawerContext(this)));
  hydrateEntityReplacement(this.shadowRoot, this);
  this._hydrateSelectors();
  this._refreshUiState();
}

export function refreshCoherenceData() {
  if (this._activeTab !== "coherence") return;
  const page = this.shadowRoot?.querySelector?.("[data-coherence-page]");
  if (!page) return this._render();
  if (!this._coherence?.results?.length) this._coherenceSearch = "";
  const context = coherenceContext(this);
  const search = page.querySelector("#coherence-search");
  const focused = search && this.shadowRoot.activeElement === search;
  const scroller = this._overviewContentScroller?.();
  const top = scroller?.scrollTop;
  page.innerHTML = coherenceOverview(context);
  this._hydrateCoherence(context);
  if (focused) page.querySelector("#coherence-search")?.focus({ preventScroll: true });
  restoreListScroll(scroller, top);
  if (this._configurationDrawer?.kind === "coherence-report") this._refreshCoherenceDrawer();
  this._refreshUiState();
}

export function hydrateCoherence(context) {
  hydrateEntityExport(this.shadowRoot, this);
  const page = this.shadowRoot?.querySelector?.("[data-coherence-page]");
  if (!page) return;
  page.inert = Boolean(this._entityReplacement || this._configurationDrawer);
  const menu = page.querySelector("#coherence-menu");
  if (menu && !this._configuredControls.has(menu)) {
    this._configuredControls.add(menu);
    menu.addEventListener("wa-select", async (event) => {
      event.stopPropagation();
      const action = event.detail?.item?.value;
      if (!["open-coherence-report", "open-coherence-ignored", "export-entities"].includes(action)) return;
      if (this._narrow && action !== "export-entities") await this._loadNativeBottomSheet();
      if (this._activeTab === "coherence") await handleCoherenceAction.call(this, action);
    });
  }
  const search = page.querySelector("#coherence-search");
  if (!search) return;
  search.accessibleLabel = this._t("coherence.overview.search");
  search.value = this._coherenceSearch || "";
  search.oninput = () => {
    context ??= coherenceContext(this);
    this._coherenceSearch = context.search = search.value;
    page.querySelector("[data-coherence-list]").innerHTML = coherenceList(context);
  };
  if (!this._configuredControls.has(search)) {
    this._configuredControls.add(search);
    search.addEventListener("wa-clear", () => { search.value = ""; search.oninput(); });
  }
}

function openFindings(panel, action, button) {
  if (panel._readOnly || panel._entityReplacement?.busy || !panel._coherence
      || button.dataset.scan !== panel._coherence.scanned_at) return true;
  const { groups, search } = coherenceContext(panel);
  const selected = action === "review-coherence"
    ? filterCoherenceGroups(groups, search).filter((group) => group.target)
    : groups.filter((group) => group.first.index === Number(button.dataset.rowIndex));
  if (!selected.length) return true;
  const group = selected[0];
  const findings = selected.flatMap((item) => item.rows);
  const coherenceCorrection = Boolean(group.target);
  panel._configurationDrawer = null;
  panel._entityReplacement = {
    findings, coherenceCorrection, scannedAt: panel._coherence.scanned_at,
    rowIndices: findings.filter((row) => row.selectable).map((row) => row.index),
    old_entity_id: group.first.entity, new_entity_id: "", selected: new Set(),
    detailOnly: !coherenceCorrection && !group.replaceable, busy: false,
  };
  if (coherenceCorrection) return handleEntityReplacementAction.call(panel, "preview-entity-replacement");
  panel._refreshCoherenceDrawer();
  return true;
}

export async function handleCoherenceAction(action, button) {
  if (this._entityReplacement?.busy && [
    "open-coherence-report", "open-coherence-ignored", "open-entity-renames", "open-deleted-entities", "export-entities",
  ].includes(action)) return true;
  if (action.endsWith("-entity-replacement")) return handleEntityReplacementAction.call(this, action, button);
  if (["open-coherence-group", "review-coherence"].includes(action)) return openFindings(this, action, button);
  if (action === "open-coherence-source") {
    const state = this._entityReplacement;
    const link = state?.findings?.find((row) => row.index === Number(button.dataset.rowIndex))?.link;
    if (link && !state.busy && !this._readOnly) {
      this._entityReplacement = null;
      this._refreshCoherenceDrawer();
      this._openCoherenceLink(link);
    }
    return true;
  }
  if (["open-coherence-report", "open-coherence-ignored"].includes(action)) {
    if (this._readOnly) return true;
    this._entityReplacement = null;
    this._configurationDrawer = { kind: action.slice(5) };
    this._refreshCoherenceDrawer();
    return true;
  }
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
  if (["close-deleted-entities", "close-entity-renames", "close-coherence-report", "close-coherence-ignored"].includes(action)) {
    if (this._configurationDrawer?.kind !== action.slice(6)) return false;
    this._configurationDrawer = null;
    this._refreshCoherenceDrawer();
    return true;
  }
  if (["open-deleted-entities", "open-entity-renames"].includes(action)) {
    if (this._readOnly) return true;
    const isRenames = action === "open-entity-renames";
    const state = isRenames ? this._entityRenamesState : this._deletedEntitiesState;
    if (state.loading) return true;
    this._entityReplacement = null;
    this._configurationDrawer = { kind: action.slice(5) };
    state.loading = true;
    state.error = null;
    this._refreshCoherenceDrawer();
    try {
      state.data = isRenames
        ? await this._api.entityRenames()
        : await this._api.deletedEntities();
    } catch (error) {
      state.error = this._errorText(error);
    } finally {
      state.loading = false;
      if (this._configurationDrawer?.kind === action.slice(5)) this._refreshCoherenceDrawer();
    }
    return true;
  }
  const ignoring = action === "ignore-coherence-entity";
  const restoring = action === "unignore-coherence-entity";
  if (!ignoring && !restoring && action !== "scan-coherence") return false;
  if (this._readOnly || this._coherenceLoading || this._entityReplacement?.busy) return true;
  const entityId = button?.dataset?.entityId;
  if (ignoring || restoring) {
    if (!entityId || !await this._confirmAction({
      title: this._t(restoring ? "coherence.overview.restore" : "coherence.overview.ignore"),
      message: this._t(restoring ? "coherence.overview.confirm_restore" : "coherence.overview.confirm_ignore", { entity_id: entityId }),
      action: this._t(restoring ? "coherence.overview.restore" : "coherence.overview.ignore"),
    })) return true;
    if (this._readOnly || this._coherenceLoading || this._entityReplacement?.busy) return true;
    this._entityReplacement = this._configurationDrawer = null;
    this._refreshCoherenceDrawer();
  }
  this._coherenceLoading = true;
  this._pageNotice = null;
  this._refreshCoherenceData();
  let changed = false;
  try {
    if (ignoring || restoring) {
      const { ignored_entity_references: references } = restoring
        ? await this._api.unignoreCoherenceEntity(entityId) : await this._api.ignoreCoherenceEntity(entityId);
      this._config = { ...this._config, coherence_ignored_entity_references: references };
      const draft = this._settingsDraft?.coherence_ignored_entity_references;
      if (draft && restoring) this._settingsDraft.coherence_ignored_entity_references = draft.filter((id) => id !== entityId);
      if (draft && ignoring && !draft.includes(entityId)) draft.push(entityId);
      changed = true;
      if (restoring) this._coherenceSearch = "";
    }
    this._coherence = await this._api.scanCoherence({ afterCurrent: changed });
    this._coherenceScannedAt = this._coherence?.scanned_at ?? this._coherenceScannedAt;
    if (changed) this._pageNotice = { kind: "success",
      text: this._t(ignoring ? "coherence.ignore.success" : "coherence.overview.restored", { entity_id: entityId }) };
  } catch (error) {
    this._pageNotice = { kind: "error", text: changed
      ? this._t(ignoring ? "coherence.ignore.scan_error" : "coherence.overview.restore_scan_error", { entity_id: entityId })
      : this._errorText(error) };
  } finally {
    this._coherenceLoading = false;
    this._refreshCoherenceData();
  }
  return true;
}
