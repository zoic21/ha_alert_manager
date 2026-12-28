import { newSequenceStep } from "../components/rule-editor.js";
import { revealAddedRow } from "../components/configuration-drawer.js";
import { confirmDiscard } from "../components/confirmation-dialog.js";
import { filterValues, labelMetadata, nativeLabelBadges } from "../components/alert-table.js";
import { MDI_PLUS } from "../utils/constants.js";
import { esc } from "../utils/escaping.js";
import { DEFAULT_RULES_TABLE_STATE, RULES_COLUMNS, RULES_SECONDARY_COLUMNS } from "../utils/table-preferences.js";

const RULE_ENTITY_FILTERS = {
  integration: "table.filters.integration",
  device: "table.columns.device",
  domain: "table.filters.domain",
  area: "table.columns.area",
};

const RULES_TABLE_CONTEXT = Symbol("alert-manager-rules-table-context");
const RULES_TABLE_HYDRATED = Symbol("alert-manager-rules-table-hydrated");
const RULES_FILTER_HYDRATED = Symbol("alert-manager-rules-filter-hydrated");
const RULES_TABLE_EDITING_RULE = Symbol("alert-manager-rules-table-editing-rule");

async function applyRuleTableEditorState(tablePage, editingRuleId, closing = false) {
    const selectedId = editingRuleId ? String(editingRuleId) : null;
    tablePage[RULES_TABLE_EDITING_RULE] = selectedId;
    if (tablePage.updateComplete) await tablePage.updateComplete;
    if (tablePage[RULES_TABLE_EDITING_RULE] !== selectedId) return;
    const table = tablePage.shadowRoot?.querySelector?.("ha-data-table");
    table?.style?.setProperty(
      "width",
      "var(--alert-manager-rule-table-width, 100%)",
    );
    // HA caches overflowing row widths in pixels until the next table update.
    if (closing && !tablePage.narrow) table?.requestUpdate?.();
    if (table?.updateComplete) await table.updateComplete;
    if (tablePage[RULES_TABLE_EDITING_RULE] !== selectedId) return;
    table?.select?.(selectedId ? [selectedId] : [], true);
}

function ruleTableFilterData(sourceRows, filters) {
    const selectedFilters = {
      enabled: filterValues(filters.enabled),
      labels: filterValues(filters.labels),
      ...Object.fromEntries(Object.keys(RULE_ENTITY_FILTERS)
        .map((key) => [key, filterValues(filters[key])])),
    };
    const enabled = new Set(selectedFilters.enabled);
    const labels = new Set(selectedFilters.labels);
    const entityFilters = Object.keys(RULE_ENTITY_FILTERS)
      .map((key) => [key, new Set(selectedFilters[key])])
      .filter(([, values]) => values.size);
    return {
      selectedFilters,
      visibleRows: sourceRows.filter((row) => (
        (!enabled.size || enabled.has(row.enabledKey))
        && (!labels.size || row.labels.some((label) => labels.has(label.id)))
        && entityFilters.every(([key, values]) => row.targets.some((target) => values.has(target[key])))
      )),
    };
}

export function refreshRulesData() {
    if (this._activeTab !== "rules") return;
    const tablePage = this.shadowRoot?.querySelector?.("[data-rules-table-page]");
    if (!tablePage || !this._config) {
      this._render();
      return;
    }
    const state = this._ensureRulesTableState();
    const sourceRows = this._ruleTableRows();
    const { selectedFilters, visibleRows } = ruleTableFilterData(sourceRows, state.filters);
    tablePage.hass = this._hass;
    tablePage.data = visibleRows;
    tablePage._alertManagerRows = visibleRows;
    tablePage.filters = Object.values(selectedFilters).filter((values) => values.length).length;
    tablePage.noDataText = sourceRows.length
      ? this._t("rules.empty_filtered")
      : this._t("rules.empty");
    const filterPane = tablePage.querySelector?.("[data-rules-filters]");
    if (filterPane) {
      filterPane.innerHTML = renderRuleFilters(ruleFilterContext(this, sourceRows));
      hydrateRuleFilters(tablePage, { ...tablePage[RULES_TABLE_CONTEXT], selectedFilters });
    }
    void applyRuleTableEditorState(tablePage, this._editingRule?.id);
    this._refreshUiState();
}

export function syncRuleTableEditingHighlight(closing) {
    const tablePage = this.shadowRoot?.querySelector?.("[data-rules-table-page]");
    if (tablePage) void applyRuleTableEditorState(tablePage, this._editingRule?.id, closing);
}

export function ruleTableColumns(context) {
    const { t, narrow, renderNameCell, renderEntitiesCell, renderToggleCell } = context;
    return {
      name: {
        title: t("rules.name"),
        label: t("rules.name"),
        main: true,
        sortable: true,
        hideable: false,
        moveable: false,
        minWidth: "180px",
        flex: 1.2,
        template: (row) => renderNameCell(row, narrow),
      },
      entities: {
        title: t("rules.entities"),
        sortable: true,
        minWidth: "220px",
        flex: 1.4,
        template: (row) => renderEntitiesCell(row),
      },
      condition: {
        title: t("rules.condition"),
        minWidth: "260px",
        flex: 1.7,
      },
      duration: {
        title: t("rules.duration"),
        sortable: true,
        valueColumn: "durationSort",
        type: "numeric",
        minWidth: "120px",
        flex: 0.7,
      },
      enabled: {
        title: t("rules.status"),
        label: t("rules.status"),
        sortable: true,
        valueColumn: "enabledSort",
        type: "icon",
        showNarrow: true,
        hideable: false,
        moveable: false,
        minWidth: "88px",
        flex: 0.5,
        template: (row) => renderToggleCell(row),
      },
      search_index: {
        title: "",
        hidden: true,
        filterable: true,
      },
    };
}

export function hydrateRules(root, context) {
    const tablePage = root?.querySelector?.("[data-rules-table-page]");
    if (!tablePage) return;
    tablePage[RULES_TABLE_CONTEXT] = context;
    const { state, sourceRows, visibleRows, selectedFilters } = context;
    tablePage.hass = context.hass;
    tablePage.narrow = context.narrow;
    tablePage.tabs = context.tabs;
    tablePage.route = { prefix: "", path: "/alert-manager/rules" };
    tablePage.mainPage = true;
    tablePage.backPath = undefined;
    tablePage.backCallback = undefined;
    tablePage.id = "id";
    tablePage.clickable = true;
    tablePage.searchLabel = context.t("rules.search");
    tablePage.filter = state.search;
    tablePage.filters = Object.values(selectedFilters).filter((values) => values.length).length;
    tablePage.showFilters = context.filterPaneOpen;
    tablePage.columns = ruleTableColumns(context);
    tablePage.columnOrder = [...state.columnOrder];
    tablePage.hiddenColumns = [...state.hiddenColumns];
    tablePage.initialSorting = { column: state.sortBy, direction: state.sortDirection };
    tablePage.data = visibleRows;
    tablePage._alertManagerRows = visibleRows;
    tablePage.noDataText = sourceRows.length
      ? context.t("rules.empty_filtered")
      : context.t("rules.empty");
    if (!tablePage[RULES_TABLE_HYDRATED]) {
      tablePage.addEventListener("search-changed", (event) => {
        tablePage[RULES_TABLE_CONTEXT].onSearch(String(event.detail?.value ?? ""));
      });
      tablePage.addEventListener("clear-filter", () => {
        tablePage[RULES_TABLE_CONTEXT].onClearFilter();
      });
      tablePage.addEventListener("sorting-changed", (event) => {
        tablePage[RULES_TABLE_CONTEXT].onSortingChanged(event.detail ?? {});
      });
      tablePage.addEventListener("columns-changed", (event) => {
        tablePage[RULES_TABLE_CONTEXT].onColumnsChanged(event.detail ?? {});
      });
      tablePage.addEventListener("row-click", (event) => {
        tablePage[RULES_TABLE_CONTEXT].onRowClick(event.detail?.id);
      });
      tablePage[RULES_TABLE_HYDRATED] = true;
    }
    hydrateRuleFilters(tablePage, context);
    void applyRuleTableEditorState(tablePage, context.editingRuleId);
}

function hydrateRuleFilters(tablePage, context) {
    const { selectedFilters } = context;
    tablePage.querySelectorAll?.("ha-checkbox[data-table-filter-option]").forEach((checkbox) => {
      const key = checkbox.dataset.tableFilterOption;
      const value = checkbox.dataset.filterValue;
      checkbox.checked = selectedFilters[key].includes(value);
      checkbox[RULES_TABLE_CONTEXT] = context;
      if (checkbox[RULES_FILTER_HYDRATED]) return;
      checkbox.addEventListener("change", (event) => {
        event.stopPropagation();
        checkbox[RULES_TABLE_CONTEXT].onFilterChanged(key, value, checkbox.checked);
      });
      checkbox[RULES_FILTER_HYDRATED] = true;
    });
}

export function hydrateRuleTable() {
    if (!this._config) return;
    const state = this._ensureRulesTableState();
    const sourceRows = this._ruleTableRows();
    const { selectedFilters, visibleRows } = ruleTableFilterData(sourceRows, state.filters);
    hydrateRules(this.shadowRoot, {
      hass: this._hass,
      narrow: Boolean(this._narrow),
      tabs: this._tabs(),
      state,
      sourceRows,
      visibleRows,
      selectedFilters,
      editingRuleId: this._editingRule?.id,
      filterPaneOpen: this._filterPaneKind === "rules",
      t: (key, replacements) => this._t(key, replacements),
      renderNameCell: (row, narrow) => this._nativeRuleNameCell(row, narrow),
      renderEntitiesCell: (row) => this._nativeRuleEntitiesCell(row),
      renderToggleCell: (row) => this._nativeRuleToggleCell(row),
      onSearch: (search) => { state.search = search; },
      onClearFilter: () => {
        for (const key of Object.keys(selectedFilters)) state.filters[key] = [];
        this._filterPaneKind = "rules";
        this._render();
      },
      onSortingChanged: ({ column, direction }) => {
        if (!RULES_COLUMNS.includes(column) || !["asc", "desc"].includes(direction)) return;
        state.sortBy = column;
        state.sortDirection = direction;
        this._saveRulesTableState();
      },
      onColumnsChanged: ({ columnOrder, hiddenColumns }) => {
        const order = Array.isArray(columnOrder)
          ? columnOrder.filter((column) => RULES_SECONDARY_COLUMNS.has(column))
          : DEFAULT_RULES_TABLE_STATE.columnOrder.filter(
            (column) => RULES_SECONDARY_COLUMNS.has(column),
          );
        state.columnOrder = [
          "name",
          ...order,
          ...RULES_COLUMNS.filter((column) => (
            RULES_SECONDARY_COLUMNS.has(column) && !order.includes(column)
          )),
          "enabled",
        ];
        state.hiddenColumns = (hiddenColumns ?? [])
          .filter((column) => RULES_SECONDARY_COLUMNS.has(column));
        this._saveRulesTableState();
      },
      onRowClick: (ruleId) => void this._openRuleEditor(ruleId),
      onFilterChanged: (key, value, checked) => {
        const selected = new Set(this._filterValues(state.filters[key]));
        if (checked) selected.add(value);
        else selected.delete(value);
        state.filters[key] = [...selected];
        this._filterPaneKind = "rules";
        this._render();
      },
    });
}

export function nativeRuleEntitiesCell(row) {
    if (!globalThis.document?.createElement) return row.entityIds.join(", ");
    const entities = document.createElement("span");
    entities.className = "rule-entities";
    for (const entityId of row.entityIds) {
      const entity = document.createElement("code");
      entity.textContent = entityId;
      entities.append(entity);
    }
    return entities;
}

export function nativeRuleToggleCell(row) {
    if (!globalThis.document?.createElement) return row.enabled;
    const toggle = document.createElement("ha-switch");
    toggle.checked = row.enabled;
    toggle.disabled = this._busy;
    toggle.haptic = true;
    toggle.setAttribute(
      "aria-label",
      this._t(row.enabled ? "rules.aria_disable" : "rules.aria_enable", { name: row.name }),
    );
    toggle.addEventListener("click", (event) => {
      event.stopPropagation();
      if (!this._busy) void this._toggleRule(row.id);
    });
    return toggle;
}

function renderRuleFilters({ t, renderFacetFilter, labels = [], entityFilters = {} }) {
    return renderFacetFilter("rules", "enabled", t("rules.status"), [
      { value: "active", label: t("rules.status_active") },
      { value: "inactive", label: t("rules.status_inactive") },
    ]) + renderFacetFilter("rules", "labels", t("rules.filter_labels"), labels)
      + Object.entries(RULE_ENTITY_FILTERS).map(([key, translation]) => (
        renderFacetFilter("rules", key, t(translation), entityFilters[key] ?? [])
      )).join("");
}

function ruleFilterContext(panel, rows) {
    const sortOptions = (options) => options.sort((left, right) => (
      left.label.localeCompare(right.label, panel._language, { numeric: true })
    ));
    const hass = panel._hass;
    const targets = rows.flatMap((row) => row.targets);
    const entityFilters = Object.fromEntries(Object.keys(RULE_ENTITY_FILTERS).map((key) => {
      const values = [...new Set(targets.map((target) => target[key]).filter(Boolean))];
      return [key, sortOptions(values.map((value) => {
        const device = key === "device" ? hass?.devices?.[value] : null;
        const label = key === "integration" ? panel._integrationLabel(value)
          : key === "device" ? device?.name_by_user || device?.name || value
          : key === "area" ? hass?.areas?.[value]?.name || value
          : value;
        return { value, label };
      }))];
    }));
    return {
      t: (key, replacements) => panel._t(key, replacements),
      renderFacetFilter: (...args) => panel._renderFacetFilter(...args),
      labels: sortOptions([...new Map(rows.flatMap((row) => row.labels)
        .map((label) => [label.id, { value: label.id, label: label.name }])).values()]),
      entityFilters,
    };
}

export function renderRules(context) {
    const { editorOpen, editor, editorWidth, pageMessages, t } = context;
    return `<div class="rules-layout ${editorOpen ? "has-editor" : ""}" style="--rule-editor-width:${editorWidth}px">
      <hass-tabs-subpage-data-table
        id="panel-shell"
        data-rules-table-page
        has-filters
        clickable
        main-page
      >
        <div slot="top-header" class="table-page-top">
          ${pageMessages}
          <ha-card outlined class="panel rules-list-panel">
            <div class="rules-header">
              <div><h2>${esc(t("rules.title"))}</h2><p>${esc(t("rules.description"))}</p></div>
              <div class="rules-header-actions">
                <ha-button appearance="accent" variant="brand" data-action="new-rule"><ha-svg-icon slot="start" path="${MDI_PLUS}"></ha-svg-icon>${esc(t("rules.new"))}</ha-button>
              </div>
            </div>
          </ha-card>
        </div>
        <div slot="filter-pane" class="filter-pane-content" data-rules-filters>
          ${renderRuleFilters(context)}
        </div>
      </hass-tabs-subpage-data-table>
      ${editor}
    </div>`;
}

export function renderRulesPanel() {
    this._ensureRulesTableState();
    const editorOpen = this._editingRule !== null;
    return renderRules({
      editorOpen,
      ...ruleFilterContext(this, this._ruleTableRows()),
      editor: editorOpen ? this._renderRuleEditor() : "",
      editorWidth: this._ruleEditorWidth,
      pageMessages: this._renderPageMessages(),
    });
}

export function buildRuleTableRows(rules, context) {
    const { t, summarizeRule, formatDuration, labels = [], hass } = context;
    const labelRegistry = new Map(labels.map((label) => [label.label_id, label]));
    return rules.map((rule) => {
      const enabled = rule.enabled !== false;
      const repetitions = rule.source === "period" ? rule.analysis?.confirmations ?? 1 : 1;
      const duration = rule.analysis ? rule.analysis.window * repetitions
        : rule.source === "value_sequence" ? null : Number(rule.duration);
      const row = {
        id: rule.id,
        name: rule.name,
        labels: labelMetadata(rule.label_ids ?? [], labelRegistry),
        entityIds: [...(rule.entity_ids ?? [])],
        targets: (rule.entity_ids ?? []).map((entityId) => {
          const entity = hass?.entities?.[entityId];
          const device = hass?.devices?.[entity?.device_id];
          const parent = hass?.devices?.[device?.parent_device_id];
          return {
            integration: entity?.platform || "",
            device: entity?.device_id || "",
            domain: entityId.split(".", 1)[0],
            area: entity?.area_id || device?.area_id || parent?.area_id || "",
          };
        }),
        entities: (rule.entity_ids ?? []).join(", "),
        condition: summarizeRule(rule),
        duration: duration === null ? "" : formatDuration(duration),
        durationSort: duration,
        enabled,
        enabledSort: enabled ? 1 : 0,
        enabledKey: enabled ? "active" : "inactive",
        enabledLabel: t(enabled ? "rules.status_active" : "rules.status_inactive"),
      };
      row.search_index = [
        row.name,
        row.entities,
        row.condition,
        row.duration,
        row.enabledLabel,
        ...row.labels.flatMap((label) => [label.id, label.name]),
      ].join(" ");
      return row;
    });
}

export function ruleTableRows() {
    return buildRuleTableRows(this._config?.rules ?? [], {
      t: (key, replacements) => this._t(key, replacements),
      summarizeRule: (rule) => this._ruleSummary(rule),
      formatDuration: (duration) => this._durationText(duration),
      labels: this._labels ?? [],
      hass: this._hass,
    });
}

export function nativeRuleNameCell(row, narrow = false) {
    if (!globalThis.document?.createElement) return row.name;
    const state = this._ensureRulesTableState();
    const hiddenColumns = new Set(state.hiddenColumns);
    const secondaryColumns = state.columnOrder.filter((column) => (
      RULES_SECONDARY_COLUMNS.has(column) && !hiddenColumns.has(column)
    ));
    const content = document.createElement("span");
    content.style.cssText = "display:flex;min-width:0;flex-direction:column;line-height:1.35";
    const primary = document.createElement("span");
    primary.textContent = row.name;
    primary.style.cssText = "min-width:0;overflow:hidden;color:var(--primary-text-color,#212121);font-weight:var(--ha-font-weight-medium,500);text-overflow:ellipsis;white-space:nowrap";
    content.append(primary);
    if (row.labels?.length) content.append(nativeLabelBadges(row.labels, this._hass));
    if (narrow && secondaryColumns.length) {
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

export async function openRuleEditor(ruleId, { navigate = false } = {}) {
    if (this._narrow && !this._nativeBottomSheetTag()) await this._loadNativeBottomSheet();
    const rule = (this._config?.rules ?? []).find(
      (item) => String(item.id) === String(ruleId),
    );
    if (!rule) return false;
    if (this._ruleDirty && !await confirmDiscard(this, "rules.discard_confirm")) return false;
    if (navigate) {
      this._navigate("/alert-manager/rules");
      this._activeTab = "rules";
    }
    this._configurationDrawer = null;
    this._editingRule = { ...rule };
    this._ruleEditorMode = "visual";
    this._ruleYaml = "";
    this._ruleYamlError = null;
    this._ruleEditorError = null;
    this._clearRuleTestResult();
    this._ruleDirty = false;
    if (navigate) this._render();
    else this._refreshRuleEditor();
    return true;
}

export async function handleSelected(event) {
    const path = event.composedPath?.() ?? [event.target];
    const ruleMenu = path.find((node) => node?.dataset?.ruleEditorMenu !== undefined);
    const ruleValue = event.detail?.item?.value ?? event.detail?.value;
    if (!ruleMenu) return;
    if (ruleValue === "switch-editor") {
      await this._switchRuleEditor();
      return;
    }
    if (ruleValue === "duplicate-rule") {
      await this._duplicateRuleDraft();
      return;
    }
    if (ruleValue === "delete-rule" && this._editingRule?.id) {
      await this._deleteRule(this._editingRule.id);
    }
}

export async function deleteRule(ruleId) {
    const rule = (this._config?.rules ?? []).find((item) => item.id === ruleId);
    if (!rule) return;
    if (!await this._confirmAction({
      title: this._t("rules.delete_confirm", { name: rule.name }),
      message: this._t("confirmations.delete_detail"),
      action: this._t("buttons.delete"),
    })) return;
    const result = await this._call(
      { type: "alert_manager/rules/delete", rule_id: rule.id },
      this._t("success.rule_deleted"),
    );
    if (result !== null) {
      this._config.rules = this._config.rules.filter((item) => item.id !== rule.id);
      if (this._editingRule?.id === rule.id) this._editingRule = null;
      this._refreshRulesData();
      this._refreshRuleEditor();
    } else if (this._editingRule?.id === ruleId) {
      const message = this._notice?.text || this._t("errors.unknown");
      this._notice = null;
      if (this._ruleEditorMode === "yaml") this._ruleYamlError = message;
      else this._ruleEditorError = message;
      this._refreshRuleEditor();
    }
}

export async function toggleRule(ruleId) {
    const rule = (this._config?.rules ?? []).find((item) => item.id === ruleId);
    if (!rule || this._busy) return;
    const updated = await this._call(
      { type: "alert_manager/rules/update", rule_id: rule.id, rule: { enabled: !rule.enabled } },
      this._t(rule.enabled ? "success.rule_disabled" : "success.rule_enabled"),
    );
    if (updated) this._replaceRule(updated);
}

export function replaceRule(rule) {
    const index = this._config.rules.findIndex((item) => item.id === rule.id);
    if (index === -1) this._config.rules.push(rule);
    else this._config.rules[index] = rule;
    if (this._editingRule?.id === rule.id) {
      this._editingRule = { ...this._editingRule, enabled: rule.enabled };
      const toggle = this.shadowRoot?.querySelector?.("#rule-enabled");
      if (toggle) toggle.checked = rule.enabled;
      this._clearRuleTestResult();
    }
    this._refreshRulesData();
    if (this._editingRule === null) this._refreshRuleEditor();
}

export async function handleRulesAction(action, button) {
  if (action === "new-rule") {
    if (this._ruleDirty && !await confirmDiscard(this, "rules.discard_confirm")) return true;
    this._clearRuleTestResult();
    this._configurationDrawer = null;
    this._editingRule = {};
    this._ruleEditorMode = "visual";
    this._ruleYaml = "";
    this._ruleYamlError = null;
    this._ruleDirty = false;
    this._refreshRuleEditor();
    return true;
  }
  if (action === "cancel-rule") {
    await this._cancelRuleEditor();
    return true;
  }
  if (action === "switch-rule-editor") {
    await this._switchRuleEditor();
    return true;
  }
  if (["add-sequence-step", "remove-sequence-step"].includes(action)) {
    this._captureRuleDraft();
    const steps = this._editingRule.steps;
    const index = Number(button.dataset.index);
    let focusIndex = index;
    if (action === "add-sequence-step" && steps.length < 20) {
      steps.push(newSequenceStep());
      focusIndex = steps.length - 1;
    } else if (action === "remove-sequence-step" && steps.length > 2) {
      steps.splice(index, 1);
      focusIndex = Math.min(index, steps.length - 1);
    }
    this._clearRuleTestResult();
    this._ruleDirty = true;
    this._refreshRuleConditionSection();
    revealAddedRow(this.shadowRoot, `[data-sequence-step="${focusIndex}"]`);
    this.shadowRoot.querySelector(`#sequence-${focusIndex}-operator`)?.focus?.();
    return true;
  }
  if (["add-rule-value", "remove-rule-value"].includes(action) && button.closest?.("[data-resolution-condition]")) {
    this._captureRuleDraft();
    const condition = this._editingRule.resolve_condition;
    const values = this._ruleValueList(condition.value);
    if (action === "add-rule-value") values.push("");
    else values.splice(Number(button.dataset.index), 1);
    condition.value = values.length ? values : [""];
    this._clearRuleTestResult();
    this._ruleDirty = true;
    this._refreshRuleConditionSection();
    if (action === "add-rule-value") revealAddedRow(this.shadowRoot, "[data-resolution-condition] .rule-value-row:last-child");
    return true;
  }
  if (["add-rule-value", "remove-rule-value"].includes(action) && button.closest?.("[data-sequence-step]")) {
    this._captureRuleDraft();
    const index = Number(button.closest("[data-sequence-step]").dataset.sequenceStep);
    const step = this._editingRule.steps[index];
    const values = this._ruleValueList(step.value);
    if (action === "add-rule-value") values.push("");
    else values.splice(Number(button.dataset.index), 1);
    step.value = values.length ? values : [""];
    this._clearRuleTestResult();
    this._ruleDirty = true;
    this._refreshRuleConditionSection();
    if (action === "add-rule-value") revealAddedRow(this.shadowRoot, `[data-sequence-step="${index}"] .rule-value-row:last-child`);
    return true;
  }
  if (action === "add-rule-value") {
    this._captureRuleDraft();
    this._editingRule.value = [...this._ruleValueList(this._editingRule.value), ""];
    this._clearRuleTestResult();
    this._ruleDirty = true;
    this._refreshRuleConditionSection();
    revealAddedRow(this.shadowRoot, ".rule-value-row:last-child");
    return true;
  }
  if (action === "remove-rule-value") {
    this._captureRuleDraft();
    const values = this._ruleValueList(this._editingRule.value);
    values.splice(Number(button.dataset.index), 1);
    this._editingRule.value = values.length ? values : [""];
    this._clearRuleTestResult();
    this._ruleDirty = true;
    this._refreshRuleConditionSection();
    return true;
  }
  if (action === "save-rule") {
    const form = this.shadowRoot.querySelector("#rule-form");
    if (form && !this._busy) {
      if (this._ruleEditorMode === "yaml") await this._saveRuleYaml();
      else if (this._reportFormValidity(form)) await this._saveRule(form);
    }
    return true;
  }
  if (action === "test-rule") {
    const form = this.shadowRoot.querySelector("#rule-form");
    if (form && !this._ruleTestLoading && this._reportFormValidity(form)) {
      await this._testRule(form);
    }
    return true;
  }
  if (!["edit-rule", "toggle-rule", "delete-rule"].includes(action)) return false;
  const rule = (this._config.rules || []).find((item) => item.id === button.dataset.id);
  if (!rule) return true;
  if (action === "edit-rule") {
    await this._openRuleEditor(rule.id);
  } else if (action === "toggle-rule") {
    await this._toggleRule(rule.id);
  } else {
    await this._deleteRule(rule.id);
  }
  return true;
}
