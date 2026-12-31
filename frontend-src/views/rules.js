import { restoreListScroll } from "../utils/panel-scroll.js";
import { newSequenceStep, ruleConditionType, ruleFamilyKey, ruleSourceIcon } from "../components/rule-editor.js";
import { sortAnalysisEpisodes } from "../components/history-rule.js";
import { revealAddedRow } from "../components/configuration-drawer.js";
import { confirmDiscard } from "../components/confirmation-dialog.js";
import { filterValues, hydrateAlertFilters, labelMetadata, loadNativeLabels } from "../components/alert-table.js";
import { liveSignature } from "../components/alert-signature.js";
import { entityDisplayIcon, entityDisplayName, normalizeRuleTarget } from "../utils/formatting.js";
import { activityIcon, activityTool } from "./alert-activity.js";
import { esc } from "../utils/escaping.js";
import { RULE_GROUPINGS, RULES_COLUMNS } from "../utils/table-preferences.js";

const RULE_ENTITY_FILTERS = {
  integration: "table.filters.integration",
  device: "table.columns.device",
  domain: "table.filters.domain",
  area: "table.columns.area",
};

export function ruleFilterData(sourceRows, filters) {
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
      renderFacetFilter: (...args) => panel._renderFacetFilter(...args),
      labels: sortOptions([...new Map(rows.flatMap((row) => row.labels)
        .map((label) => [label.id, { value: label.id, label: label.name }])).values()]),
      entityFilters,
    };
}

export function buildRuleRows(rules, context) {
    const { t, summarizeRule, formatDuration, labels = [], hass } = context;
    const labelRegistry = new Map(labels.map((label) => [label.label_id, label]));
    return rules.map((rule) => {
      const enabled = rule.enabled !== false;
      const repetitions = rule.source === "period" ? rule.analysis?.confirmations ?? 1 : 1;
      const duration = rule.analysis ? rule.analysis.window * repetitions
        : rule.source === "value_sequence" ? null : Number(rule.duration);
      const source = ruleConditionType(normalizeRuleTarget(rule));
      const names = (rule.entity_ids ?? []).map((id) => entityDisplayName(hass, id));
      const row = {
        source,
        sourceLabel: t(`rules.source_${source}`),
        family: rule.family?.trim() || "",
        names,
        icon: rule.entity_ids?.length === 1 ? entityDisplayIcon(hass, rule.entity_ids[0]) : null,
        attribute: rule.attribute || "",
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
        row.family,
        row.sourceLabel,
        row.attribute,
        ...row.names,
        ...row.targets.map(({ area }) => hass?.areas?.[area]?.name || area),
        row.entities,
        row.condition,
        row.duration,
        row.enabledLabel,
        ...row.labels.flatMap((label) => [label.id, label.name]),
      ].join(" ");
      return row;
    });
}

export function ruleRows() {
    return buildRuleRows(this._config?.rules ?? [], {
      t: (key, replacements) => this._t(key, replacements),
      summarizeRule: (rule) => this._ruleSummary(rule),
      formatDuration: (duration) => this._durationText(duration),
      labels: this._labels ?? [],
      hass: this._hass,
    });
}

function memberships(row, groupBy, areas) {
  switch (groupBy) {
    case "family": return row.family ? [[ruleFamilyKey(row.family), row.family]] : [];
    case "condition": return [[row.source, row.sourceLabel]];
    case "area": return row.targets.filter(({ area }) => area)
      .map(({ area }) => [area, areas?.[area]?.name || area]);
    case "label": return row.labels.map(({ id, name }) => [id, name]);
    default: return [["name", ""]];
  }
}

export function groupRules(rows, state, { t, areas, language }) {
  const { groupBy, sortBy, sortDirection, collapsed } = state;
  const term = state.search.trim().toLocaleLowerCase(language);
  const collator = new Intl.Collator(language, { numeric: true, sensitivity: "base" });
  const direction = sortDirection === "desc" ? -1 : 1;
  const groups = new Map();
  const matches = rows.filter((row) => !term || row.search_index.toLocaleLowerCase(language).includes(term));
  matches.sort((a, b) => {
    const order = sortBy === "duration" ? (a.durationSort ?? -1) - (b.durationSort ?? -1)
      : sortBy === "enabled" ? a.enabledSort - b.enabledSort
      : collator.compare(a[sortBy], b[sortBy]);
    return order * direction || collator.compare(a.name, b.name);
  });
  for (const row of matches) {
    const entries = new Map(memberships(row, groupBy, areas));
    if (!entries.size) entries.set("", t(`rules.no_${groupBy}`));
    for (const [id, title] of entries) {
      const key = `${groupBy}:${id}`;
      if (!groups.has(key)) groups.set(key, {
        key, title, rows: [], missing: !id,
        folded: Boolean(title && !term && collapsed.has(key)),
      });
      groups.get(key).rows.push(row);
    }
  }
  return [...groups.values()].sort((a, b) => Number(a.missing) - Number(b.missing)
    || collator.compare(a.title, b.title));
}

function ruleLabelTag(label) {
  return `<ha-label dense title="${esc(label.description || label.name)}"${label.color ? ` color="${esc(label.color)}"` : ""}>
    ${label.icon ? `<ha-icon slot="icon" icon="${esc(label.icon)}"></ha-icon>` : ""}${esc(label.name)}</ha-label>`;
}

function ruleListItem(row, { t, state, editingRuleId, duplicateLabel, busy }, groupKey) {
  const label = esc(t("rules.row_menu", { name: row.name }));
  const toggle = esc(t(row.enabled ? "rules.aria_disable" : "rules.aria_enable", { name: row.name }));
  const id = esc(row.id);
  const representative = state.groupBy === "area"
    ? row.targets.findIndex(({ area }) => `area:${area}` === groupKey) : 0;
  const first = row.names[representative] || row.names[0] || "";
  const family = row.family && state.groupBy !== "family" ? `${esc(row.family)} · ` : "";
  const attribute = row.attribute && !row.condition.includes(row.attribute) ? ` · ${esc(row.attribute)}` : "";
  const immediate = row.durationSort === 0;
  const icon = row.icon || `mdi:${ruleSourceIcon(row.source)}`;
  return `<div class="rule-item${row.enabled ? "" : " is-disabled"}${editingRuleId === row.id ? " is-editing" : ""}" data-rule-item="${id}">
    <div role="button" tabindex="0" data-action="edit-rule" data-id="${id}" class="rule-main">
      <span class="am-symbol"><ha-icon icon="${esc(icon)}" aria-hidden="true"></ha-icon></span>
      <div class="am-identity">
        <strong>${esc(row.name)}</strong>
        <small title="${esc(row.entities)}">${family}${esc(first)}${row.names.length > 1 ? ` +${row.names.length - 1}` : ""}${attribute}</small>
        ${row.labels.length ? `<div class="rule-tags">${row.labels.map(ruleLabelTag).join("")}</div>` : ""}
      </div>
      <span class="rule-comparison">${esc(row.condition)}</span>
      ${row.durationSort === null ? "" : `<small class="rule-delay">${activityIcon(immediate ? "flash-outline" : "clock-outline")}${esc(immediate ? t("rules.immediate") : row.duration)}</small>`}
    </div>
    <ha-switch data-action="toggle-rule" data-id="${id}" aria-label="${toggle}"${row.enabled ? " checked" : ""}${busy ? " disabled" : ""}></ha-switch>
    <ha-dropdown data-rule-menu="${id}" placement="bottom-end">
      <ha-icon-button slot="trigger" title="${label}" aria-label="${label}">${activityIcon("dots-vertical")}</ha-icon-button>
      <ha-dropdown-item value="edit-rule">${activityIcon("pencil-outline", "icon")}${esc(t("rules.modify"))}</ha-dropdown-item>
      <ha-dropdown-item value="test-rule">${activityIcon("play-outline", "icon")}${esc(t("buttons.test"))}</ha-dropdown-item>
      <ha-dropdown-item value="duplicate-rule">${activityIcon("content-copy", "icon")}${esc(duplicateLabel)}</ha-dropdown-item>
    </ha-dropdown>
  </div>`;
}

function ruleListContent(context, groups) {
  const { t, sourceRows, state } = context;
  if (!groups.length) return `<ha-card outlined role="status">${esc(t(sourceRows.length ? "rules.empty_filtered" : "rules.empty"))}</ha-card>`;
  // Native switches and menus are relatively expensive. Bound the initial
  // render even when one rule is listed in many areas or labels.
  let remaining = state.limit ?? 50;
  let more = 0;
  const sections = groups.map(({ key, title, folded, rows }) => {
    const visible = folded ? [] : rows.slice(0, remaining);
    if (!folded) more += rows.length - visible.length;
    if (!folded && !visible.length) return "";
    remaining -= visible.length;
    const heading = title ? `<h2 class="rule-group-heading">
      <span${state.search.trim() ? "" : ` role="button" tabindex="0" data-action="rule-group" data-group="${esc(key)}" aria-expanded="${!folded}"`}>
        ${state.search.trim() ? "" : activityIcon(folded ? "chevron-right" : "chevron-down")}
        ${esc(title)} <span class="rule-count">${rows.length}</span>
      </span></h2>` : "";
    return heading + (folded ? "" : `<ha-card outlined class="rule-items">${visible.map((row) => ruleListItem(row, context, key)).join("")}</ha-card>`);
  }).join("");
  return sections + (more ? `<ha-button appearance="plain" data-action="rule-more">${esc(t("activity.more", { count: more }))}</ha-button>` : "");
}

function ruleMenu(id, options, selected, title) {
  const items = options.map(({ value, label, icon }) =>
    `<ha-dropdown-item value="${esc(value)}"${value === selected ? " selected" : ""}>${icon ? activityIcon(icon, "icon") : ""}${esc(label)}${value === selected ? activityIcon("check", "details") : ""}</ha-dropdown-item>`);
  return `<ha-dropdown id="${id}" placement="bottom-end">
    <ha-button slot="trigger" type="button" appearance="plain">${esc(title)}${activityIcon("chevron-down", "end")}</ha-button>
    ${items.join("")}
  </ha-dropdown>`;
}

function ruleSortControls({ state, t }) {
  const options = RULES_COLUMNS.map((value) => ({ value, label: t(`rules.${value === "enabled" ? "status" : value}`) }));
  const title = `${t("table.sort.title")} · ${options.find(({ value }) => value === state.sortBy).label}`;
  return `<div class="rule-sort">${ruleMenu("rule-sort", options, state.sortBy, title)}
    ${activityTool("rule-order", t(`table.sort.${state.sortDirection === "asc" ? "desc" : "asc"}`), `sort-${state.sortDirection === "asc" ? "ascending" : "descending"}`)}</div>`;
}

function foldTool(groups, state, t) {
  if (state.groupBy === "name" || !groups.length || state.search.trim()) return "";
  const folded = groups.every((group) => group.folded);
  return activityTool("rule-fold-all", t(folded ? "rules.expand_all" : "rules.collapse_all"),
    folded ? "unfold-more-horizontal" : "unfold-less-horizontal");
}

function rulePage(context) {
  const { state, sourceRows, visibleRows, t, filterPaneOpen } = context;
  const groups = groupRules(visibleRows, state, context);
  const active = sourceRows.filter((row) => row.enabled).length;
  const inactive = sourceRows.length - active;
  const count = sourceRows.length;
  const filterCount = Object.values(state.filters).filter((values) => values.length).length;
  const icons = { name: "sort-alphabetical-ascending", family: "folder-outline", area: "floor-plan", label: "tag-outline", condition: "function-variant" };
  const options = RULE_GROUPINGS.map((value) => ({ value, icon: icons[value], label: t(`rules.by_${value}`) }));
  const add = esc(t("rules.new"));
  return `<ha-card outlined class="am-banner">
    <div class="am-primary"><span class="am-symbol">${activityIcon("format-list-checks")}</span>
      <div><strong>${esc(t(count === 1 ? "rules.count_one" : "rules.count_many", { count }))}</strong>
      <small>${esc(t(active === 1 ? "rules.enabled_one" : "rules.enabled_many", { count: active }))} · ${esc(t(inactive === 1 ? "rules.disabled_one" : "rules.disabled_many", { count: inactive }))}</small></div>
    </div>
    ${liveSignature(true)}
    <ha-button variant="brand" appearance="accent" data-action="new-rule" title="${add}" aria-label="${add}">${activityIcon("plus", "start")}<span>${add}</span></ha-button>
  </ha-card>
  <div class="am-list-tools">
    <div class="am-search">
      <ha-input-search id="rule-search" appearance="outlined" type="search" value="${esc(state.search)}" placeholder="${esc(t("rules.search"))}" aria-label="${esc(t("rules.search"))}"></ha-input-search>
      ${activityTool("rule-filters", t("table.filters.title"), "tune", Boolean(filterPaneOpen || filterCount))}
    </div>
    <div class="rule-organize">${ruleMenu("rule-grouping", options, state.groupBy, t(`rules.by_${state.groupBy}`))}
      <span data-rule-fold>${foldTool(groups, state, t)}</span>
    </div>
  </div>
  ${filterCount ? `<ha-button size="s" appearance="plain" data-action="rule-reset">${activityIcon("filter-remove-outline", "start")}${esc(t("table.filters.reset"))} (${filterCount})</ha-button>` : ""}
  ${filterPaneOpen ? `<ha-card outlined class="am-filters">${ruleSortControls(context)}${renderRuleFilters(context)}</ha-card>` : ""}
  <div data-rule-list>${ruleListContent(context, groups)}</div>`;
}

export function renderRules(context) {
  return `<div class="am-activity am-rules" data-rule-page>${rulePage(context)}</div><div class="rules-layout">${context.editor || ""}</div>`;
}

function rulesContext(panel, state) {
  const sourceRows = panel._ruleRows();
  const filterPaneOpen = panel._filterPaneKind === "rules";
  return {
    ...(filterPaneOpen ? ruleFilterContext(panel, sourceRows) : {}),
    t: (key, vars) => panel._t(key, vars),
    language: panel._language,
    areas: panel._hass?.areas,
    state, sourceRows, filterPaneOpen,
    visibleRows: ruleFilterData(sourceRows, state.filters).visibleRows,
    editingRuleId: panel._editingRule?.id,
    duplicateLabel: panel._duplicateRuleLabel(),
    busy: panel._busy,
  };
}

export function renderRulesPanel() {
  return renderRules({
    ...rulesContext(this, this._ensureRulesTableState()),
    editor: this._editingRule ? this._renderRuleEditor() : "",
  });
}

export function syncRuleEditingHighlight() {
  for (const row of this.shadowRoot?.querySelectorAll?.("[data-rule-item]") ?? []) {
    row.classList.toggle("is-editing", row.dataset.ruleItem === this._editingRule?.id);
  }
}

function hydrateRuleItems(page, hass) {
  if (page.querySelector("ha-label")) void loadNativeLabels(hass);
  for (const button of page.querySelectorAll("ha-icon-button[aria-label]")) {
    button.label = button.getAttribute("aria-label");
  }
}

export function hydrateRules(root, context) {
  const search = root?.querySelector?.("#rule-search");
  if (!search) return;
  search.accessibleLabel = context.t("rules.search");
  if (search.value !== context.state.search) search.value = context.state.search;
  search.oninput = () => {
    if (context.state.search === search.value) return;
    context.state.search = search.value;
    context.state.limit = 50;
    context.onSearch();
  };
  if (!context.configured.has(search)) {
    search.addEventListener("wa-clear", () => {
      search.value = "";
      search.oninput();
    });
    context.configured.add(search);
  }
}

export function hydrateRulesPanel() {
  const page = this.shadowRoot?.querySelector?.("[data-rule-page]");
  if (!page) return;
  if (globalThis.customElements && (!customElements.get("ha-switch") || !customElements.get("ha-selector"))) {
    void this._loadNativeBottomSheet(true);
  }
  const state = this._ensureRulesTableState();
  if (!this._configuredControls.has(page)) {
    // Read the native dropdown's event path before the async global menu handler.
    page.addEventListener("wa-select", (event) => {
      event.stopPropagation();
      if (!this._readOnly) void this._handleSelected(event);
    }, true);
    this._configuredControls.add(page);
  }
  const filters = page.querySelector(".am-filters");
  if (filters && !this._configuredControls.has(filters)) {
    hydrateAlertFilters(this, filters, "rules");
    this._configuredControls.add(filters);
  }
  hydrateRuleItems(page, this._hass);
  let index;
  hydrateRules(page, {
    state, configured: this._configuredControls, t: (key) => this._t(key),
    onSearch: () => {
      index ??= rulesContext(this, state);
      const groups = groupRules(index.visibleRows, state, index);
      page.querySelector("[data-rule-list]").innerHTML = ruleListContent(index, groups);
      page.querySelector("[data-rule-fold]").innerHTML = foldTool(groups, state, index.t);
      hydrateRuleItems(page, this._hass);
    },
  });
}

export function refreshRulesData() {
  if (this._activeTab !== "rules") return;
  const page = this.shadowRoot?.querySelector?.("[data-rule-page]");
  if (!page || !this._config) {
    this._render();
    return;
  }
  const scroller = this._overviewContentScroller?.();
  const top = scroller?.scrollTop;
  const filtersTop = page.querySelector(".am-filters")?.scrollTop;
  page.innerHTML = rulePage(rulesContext(this, this._ensureRulesTableState()));
  this._hydrateRulesPanel();
  const filters = page.querySelector(".am-filters");
  if (filters && filtersTop) filters.scrollTop = filtersTop;
  restoreListScroll(scroller, top);
  this._refreshUiState();
}

export async function openRuleEditor(ruleId, { navigate = false } = {}) {
    if (this._busy) return false;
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
    if (this._busy) return;
    const menu = path.find((node) => node?.id === "rule-grouping" || node?.id === "rule-sort");
    if (menu) {
      const state = this._ensureRulesTableState();
      if (menu.id === "rule-grouping" && RULE_GROUPINGS.includes(ruleValue)) {
        state.groupBy = ruleValue;
        state.limit = 50;
        // Switching to the flat list restores its alphabetical order.
        if (ruleValue === "name") {
          state.sortBy = "name";
          state.sortDirection = "asc";
        }
      } else if (menu.id === "rule-sort" && RULES_COLUMNS.includes(ruleValue)) {
        state.sortBy = ruleValue;
      } else return;
      this._saveRulesTableState();
      this._refreshRulesData();
      const trigger = this.shadowRoot.querySelector(`#${menu.id} [slot="trigger"]`);
      await trigger?.updateComplete;
      trigger?.focus?.({ preventScroll: true });
      return;
    }
    const rowMenu = path.find((node) => node?.dataset?.ruleMenu);
    if (rowMenu) {
      if (!["edit-rule", "duplicate-rule", "test-rule"].includes(ruleValue)) return;
      if (!await this._openRuleEditor(rowMenu.dataset.ruleMenu)) return;
      if (ruleValue === "duplicate-rule") await this._duplicateRuleDraft();
      if (ruleValue === "test-rule") await handleRulesAction.call(this, "test-rule");
      return;
    }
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
      title: this._t("confirmations.delete_title"),
      message: `${this._t("rules.delete_confirm", { name: rule.name })}\n${this._t("confirmations.delete_detail")}`,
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
    const enabled = rule.enabled !== false;
    const updated = await this._call(
      { type: "alert_manager/rules/update", rule_id: rule.id, rule: { enabled: !enabled } },
      this._t(enabled ? "success.rule_disabled" : "success.rule_enabled"),
    );
    if (!updated) {
      // Restore all copies of the switch on failed updates.
      this._refreshRulesData();
      return;
    }
    if (this._editingRule?.id === updated.id) {
      this._editingRule.enabled = updated.enabled;
      const toggle = this.shadowRoot?.querySelector?.("#rule-enabled");
      if (toggle) toggle.checked = updated.enabled;
      this._clearRuleTestResult();
    }
    this._replaceRule(updated);
}

export function replaceRule(rule) {
    const index = this._config.rules.findIndex((item) => item.id === rule.id);
    if (index === -1) this._config.rules.push(rule);
    else this._config.rules[index] = rule;
    this._refreshRulesData();
}

export async function handleRulesAction(action, button) {
  if (["rule-filters", "rule-reset", "rule-order", "rule-fold-all", "rule-group", "rule-more"].includes(action)) {
    const state = this._ensureRulesTableState();
    if (action === "rule-more") {
      state.limit = (state.limit ?? 50) + 50;
    } else if (action === "rule-filters") {
      this._filterPaneKind = this._filterPaneKind === "rules" ? "" : "rules";
    } else if (action === "rule-reset") {
      for (const key of Object.keys(state.filters)) state.filters[key] = [];
    } else if (action === "rule-order") {
      state.sortDirection = state.sortDirection === "asc" ? "desc" : "asc";
      this._saveRulesTableState();
    } else {
      if (state.search.trim()) return true;
      let keys = [button.dataset.group];
      if (action === "rule-fold-all") {
        const context = rulesContext(this, state);
        keys = groupRules(context.visibleRows, state, context).map(({ key }) => key);
      }
      const expand = keys.every((key) => state.collapsed.has(key));
      for (const key of keys) {
        if (expand) state.collapsed.delete(key);
        else state.collapsed.add(key);
      }
      this._saveRulesTableState();
    }
    this._refreshRulesData();
    const controls = this.shadowRoot.querySelectorAll(`[data-action="${action}"]`);
    const next = [...controls].find((node) => node.dataset.group === button.dataset.group);
    await next?.updateComplete;
    next?.focus?.({ preventScroll: true });
    return true;
  }
  if (action === "sort-analysis-episodes") {
    sortAnalysisEpisodes(button, (key) => this._t(key));
    return true;
  }
  if (action === "new-rule") {
    if (this._busy) return true;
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
    if (!this._busy) await this._switchRuleEditor();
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
