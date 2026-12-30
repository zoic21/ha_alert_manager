import { esc } from "../utils/escaping.js";
import { MDI_CLOSE } from "../utils/constants.js";
import { confirmDiscard } from "./confirmation-dialog.js";

function configurationHasChanges(panel, value, original) {
  const drawer = panel._configurationDrawer;
  const yamlDirty = drawer?.mode === "yaml" && drawer.yaml !== drawer.yamlOriginal;
  return yamlDirty || (original !== undefined && JSON.stringify(value) !== original);
}

export function confirmConfigurationDiscard(panel, value, original) {
  return !configurationHasChanges(panel, value, original)
    || confirmDiscard(panel, "settings.discard_confirm");
}

export function notificationProfileHasChanges(panel) {
  return Boolean(panel._notificationProfileDraft && (
    JSON.stringify(panel._notificationProfileDraft) !== panel._notificationProfileOriginal
    || (panel._notificationEditorMode === "yaml"
      && panel._notificationYaml !== panel._notificationYamlOriginal)
  ));
}

export function settingsDrawerValue(panel, id) {
  const draft = panel._settingsDraft;
  if (id === "general") return {
    history_limit: draft.history_limit === "" ? null : Number(draft.history_limit),
    pending_display_delay: Number(draft.pending_display_delay),
    excluded_labels: [...draft.excluded_labels],
  };
  if (id === "coherence") return {
    coherence_schedule: draft.coherence_schedule,
    coherence_alert_enabled: draft.coherence_alert_enabled,
    coherence_scan_esphome: draft.coherence_scan_esphome,
    coherence_report_disabled_entities: draft.coherence_report_disabled_entities,
    coherence_ignored_entity_references: [...draft.coherence_ignored_entity_references],
    pendingReference: panel._ignoredReferenceDraft,
  };
  if (id === "notifications") return { notification_batch_delay: Number(draft.notification_batch_delay) };
  return id === "entity_delays" ? panel._entityDelayDraft : draft[id];
}

function guardDrawerDismissal(panel) {
  if (panel._busy || panel._entityReplacement?.busy) return true;
  if (panel._drawerFocus?.element.classList.contains("rule-editor-drawer")) return panel._ruleDirty;
  const drawer = panel._configurationDrawer;
  if (drawer?.kind === "notification") {
    panel._captureNotificationProfileDraft();
    return notificationProfileHasChanges(panel);
  }
  if (drawer?.kind === "automatic") {
    panel._captureAutomaticConfigurationValues();
    return configurationHasChanges(panel, panel._automaticMapDraft[drawer.id], drawer.original);
  }
  if (drawer?.kind !== "settings") return false;
  panel._captureEntityDelayValues();
  const value = settingsDrawerValue(panel, drawer.id);
  return configurationHasChanges(panel, value, drawer.original);
}

function restoreDrawerFocus(panel, opener) {
  if (!opener || opener.tab !== panel._activeTab) return;
  const { button } = opener;
  if (button.isConnected) {
    button.focus({ preventScroll: true });
    return;
  }
  const replacement = [...panel.shadowRoot.querySelectorAll("[data-action]")].find((candidate) =>
    (candidate.id && candidate.id === button.id)
    || (button.dataset?.action && Object.entries(button.dataset)
      .every(([key, value]) => candidate.dataset[key] === value)));
  if (!replacement) return;
  // A freshly rendered HA button forwards focus to its inner control after Lit updates.
  void Promise.resolve(replacement.updateComplete).then(() => {
    if (!replacement.isConnected || panel._activeTab !== opener.tab
      || panel._drawerFocus || panel._dismissConfirmation
      || panel.shadowRoot.querySelector("ha-card.side-drawer, ha-dialog[open]")) return;
    replacement.focus({ preventScroll: true });
  });
}

export function syncSideDrawer() {
  const element = this.shadowRoot?.querySelector?.("ha-card.side-drawer");
  if (element === this._drawerFocus?.element) return;
  const previous = this._drawerFocus;
  if (!element) {
    this._drawerFocus = null;
    this._drawerOpener = null;
    restoreDrawerFocus(this, previous?.opener);
    return;
  }
  const active = this.shadowRoot.activeElement;
  let focused = active;
  while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
  const opener = previous?.opener ?? this._drawerOpener
    ?? (focused?.focus ? { button: focused, tab: this._activeTab } : null);
  this._drawerOpener = null;
  this._drawerFocus = { element, opener };
  if (previous && active?.isConnected && !previous.element.contains(active)) return;
  const close = element.querySelector('ha-icon-button[slot="navigationIcon"][data-action]');
  void Promise.resolve(element.closest(".side-drawer-bottom-sheet")?.updateComplete)
    .then(() => close?.updateComplete)
    .then(() => {
      if (this._drawerFocus?.element === element && close?.isConnected && !this._dismissConfirmation) close.focus();
    });
}

export function handleDrawerPointerDown(event) {
  const sheet = event.composedPath?.().find((node) => node?.localName === SNAP_BOTTOM_SHEET
    && node.classList.contains("side-drawer-bottom-sheet"));
  if (sheet) sheet.dismissable = !guardDrawerDismissal(this);
  this._startRuleEditorResize(event);
}

export function dismissDrawerOnEscape(event) {
  if (event.key !== "Escape" || event.defaultPrevented || this._dismissConfirmation) return false;
  const drawer = this._drawerFocus?.element;
  if (!drawer || !event.composedPath?.().includes(drawer)) return false;
  // Let an open picker or menu handle its own Escape first.
  if (event.composedPath().some((node) => node?.matches?.("ha-dropdown[open], ha-select[open], [role='combobox'][aria-expanded='true']"))) return false;
  event.preventDefault();
  event.stopPropagation();
  if (!guardDrawerDismissal(this)) drawer.querySelector('ha-icon-button[slot="navigationIcon"][data-action]')?.click();
  return true;
}

export function prepareDrawerClick(button) {
  if (!this._drawerFocus && button.focus && SIDE_DRAWER_OPEN_ACTIONS.has(button.dataset.action)) {
    this._drawerOpener = { button, tab: this._activeTab };
  }
  return !button.classList?.contains("side-drawer-backdrop") || !guardDrawerDismissal(this);
}

export function renderConfigurationRemove(label, action, attributes = {}) {
  const attrs = Object.entries(attributes).map(([key, value]) => `${key}="${esc(value)}"`).join(" ");
  return `<ha-icon-button class="configuration-remove" data-action="${esc(action)}" ${attrs} aria-label="${esc(label)}" title="${esc(label)}"><ha-icon icon="mdi:delete-outline"></ha-icon></ha-icon-button>`;
}

export const SIDE_DRAWER_OPEN_ACTIONS = new Set([
  "activity-details",
  "new-rule",
  "open-automatic-configuration",
  "open-deleted-entities",
  "open-coherence-report",
  "open-coherence-ignored",
  "review-coherence",
  "open-coherence-group",
  "open-entity-replacement",
  "open-entity-renames",
  "open-settings-configuration",
  "new-notification-profile",
  "edit-notification-profile",
]);

const SNAP_BOTTOM_SHEET = "ha-snap-bottom-sheet";
const LEGACY_BOTTOM_SHEET = "ha-resizable-bottom-sheet";

export const isCompanionApp = () => Boolean(
  window.externalAppV2
  || window.externalApp
  || window.webkit?.messageHandlers?.externalBus,
);

export function nativeBottomSheetTag() {
  if (!this._narrow) return undefined;
  if (customElements.get(SNAP_BOTTOM_SHEET)) return SNAP_BOTTOM_SHEET;
  if (customElements.get(LEGACY_BOTTOM_SHEET)) return LEGACY_BOTTOM_SHEET;
}

// Home Assistant registers this native component in its lazy automation editor
// bundle. Load that same route instead of maintaining a local bottom-sheet copy.
export async function loadNativeBottomSheet(force = false) {
  if (!force && (!this._narrow || this._nativeBottomSheetTag())) return true;
  if (this._nativeBottomSheetLoadPromise) return this._nativeBottomSheetLoadPromise;
  this._nativeBottomSheetLoadPromise = (async () => {
    if (!customElements.get("ha-panel-config")) {
      const homeAssistant = document.querySelector?.("home-assistant");
      const main = homeAssistant?.shadowRoot?.querySelector?.("home-assistant-main");
      const resolver = main?.shadowRoot?.querySelector?.("partial-panel-resolver");
      const configPath = Object.values(this._hass?.panels ?? {})
        .find((panel) => panel.component_name === "config")?.url_path;
      await resolver?.routerOptions?.routes?.[configPath]?.load?.();
    }
    if (!customElements.get("ha-panel-config")) return false;
    const configPanel = document.createElement("ha-panel-config");
    await configPanel.routerOptions?.routes?.automation?.load?.();
    return Boolean(customElements.get(SNAP_BOTTOM_SHEET) || customElements.get(LEGACY_BOTTOM_SHEET));
  })().catch(() => false).finally(() => {
    this._nativeBottomSheetLoadPromise = null;
  });
  return this._nativeBottomSheetLoadPromise;
}

export async function updateDrawerLayout(previousNarrow) {
  const hasDrawer = () => this._alertDetailsDialog || this._editingRule !== null || this._configurationDrawer || this._entityReplacement;
  if (
    Boolean(previousNarrow) === this._narrow
    || !this.isConnected
    || !hasDrawer()
  ) return;
  if (this._narrow && !this._nativeBottomSheetTag()) {
    await this._loadNativeBottomSheet();
    if (!this._nativeBottomSheetTag() || !this.isConnected || !hasDrawer()) return;
  }
  if (this._alertDetailsDialog) {
    const dialog = this._alertDetailsDialog;
    this._updateAlertDrawer(dialog, dialog.alertRow, true);
    syncSideDrawer.call(this);
    return;
  }
  if (this._editingRule !== null) this._captureRuleDraft();
  if (this._activeTab === "settings" || this._configurationDrawer?.kind === "automatic") this._captureAutomaticConfigurationValues();
  if (this._activeTab === "settings") {
    this._captureEntityDelayValues();
    this._captureNotificationProfileDraft();
  }
  this._render();
}

export async function handleBottomSheetClosed(panel, actionHandlers, event) {
  const action = event.target?.dataset?.closeAction;
  if (!action) return;
  const button = { dataset: { action } };
  for (const handler of actionHandlers) {
    if (await handler.call(panel, action, button, event)) {
      // A native swipe already closed the sheet; remount it if discard was refused.
      if ((action === "close-configuration-drawer" && panel._configurationDrawer)
        || (action === "close-entity-replacement" && panel._entityReplacement)
        || (action === "cancel-rule" && panel._editingRule !== null)) panel._render();
      return;
    }
  }
}

export function renderSideDrawer({
  drawer,
  backdropClass,
  closeAction,
  bottomSheetTag,
}) {
  if (bottomSheetTag === SNAP_BOTTOM_SHEET || bottomSheetTag === LEGACY_BOTTOM_SHEET) {
    return `<${bottomSheetTag} class="side-drawer-bottom-sheet" data-close-action="${esc(closeAction)}"${bottomSheetTag === SNAP_BOTTOM_SHEET ? " dismissable" : ""}>
      ${drawer}
    </${bottomSheetTag}>`;
  }
  return `<div class="side-drawer-backdrop ${esc(backdropClass)}" data-action="${esc(closeAction)}" aria-hidden="true"></div>
    ${drawer}`;
}

export function renderDrawerResizeHandle(label) {
  return `<div class="rule-editor-resize" role="separator" aria-orientation="vertical" aria-label="${esc(label)}" tabindex="0"><div class="resize-indicator"></div></div>`;
}

export function renderConfigurationDrawer({
  title,
  ariaLabel,
  resizeLabel,
  headerAction = "",
  banner = "",
  content,
  saveAction,
  saveLabel,
  saveInHeader = false,
  busy,
  bottomSheetTag,
}) {
  const save = saveAction ? `<ha-button ${saveInHeader ? `slot="actionItems" title="${esc(saveLabel)}" aria-label="${esc(saveLabel)}"` : ""} type="button" appearance="accent" variant="brand" data-action="${esc(saveAction)}" ${busy ? "disabled" : ""}>${esc(saveLabel)}</ha-button>` : "";
  const drawer = `<ha-card outlined class="side-drawer configuration-drawer" role="dialog" aria-modal="false" aria-label="${esc(title)}">
      ${renderDrawerResizeHandle(resizeLabel)}
      <ha-dialog-header show-border>
        <ha-icon-button slot="navigationIcon" path="${MDI_CLOSE}" data-action="close-configuration-drawer" aria-label="${esc(ariaLabel)}"></ha-icon-button>
        <span slot="title">${esc(title)}</span>
        ${headerAction}${saveInHeader ? save : ""}
      </ha-dialog-header>
      ${banner ? `<div class="configuration-drawer-banner">${banner}</div>` : ""}
      <div class="side-drawer-form">
        <section class="side-drawer-section"><div data-active-notice></div>${content}</section>
      </div>
      ${save && !saveInHeader ? `<div class="actions side-drawer-actions"><span class="action-spacer"></span>${save}</div>` : ""}
    </ha-card>`;
  return renderSideDrawer({
    drawer,
    backdropClass: "configuration-drawer-backdrop",
    closeAction: "close-configuration-drawer",
    bottomSheetTag,
  });
}

export function revealAddedRow(root, selector) {
  if (!selector) return;
  const row = root?.querySelector?.(selector);
  if (!row) return;
  const reveal = () => {
    if (row.isConnected !== false) row.scrollIntoView?.({ block: "nearest" });
  };
  if (typeof globalThis.requestAnimationFrame === "function") {
    globalThis.requestAnimationFrame(reveal);
  } else reveal();
}

function restoreDrawerScroll(scroller, scrollTop, revealSelector) {
  if (!scroller) return;
  scroller.scrollTop = scrollTop;
  if (typeof globalThis.requestAnimationFrame !== "function") {
    revealAddedRow(scroller, revealSelector);
    return;
  }
  globalThis.requestAnimationFrame(() => {
    scroller.scrollTop = scrollTop;
    globalThis.requestAnimationFrame(() => {
      scroller.scrollTop = scrollTop;
      revealAddedRow(scroller, revealSelector);
    });
  });
}

export function mountConfigurationDrawer(root) {
  // Drawers must sit outside hass-tabs-subpage's
  // scrolling content and stacking context, above its mobile navigation.
  const rules = root?.querySelector?.(".rules-layout");
  if (rules && rules.parentNode !== root) root.append(rules);
  const drawer = root?.querySelector?.(".configuration-drawer");
  if (!drawer) return;
  const sheet = drawer.closest?.(".side-drawer-bottom-sheet");
  const backdrop = root.querySelector?.(".configuration-drawer-backdrop");
  if (backdrop && backdrop.parentNode !== root) root.append(backdrop);
  const overlay = sheet ?? drawer;
  if (overlay.parentNode !== root) root.append(overlay);
}

export function replaceBottomSheetContent(sheet, markup, drawerSelector) {
  if (!sheet || !markup) return null;
  const template = document.createElement("template");
  template.innerHTML = markup.trim();
  const nextSheet = template.content.querySelector(".side-drawer-bottom-sheet");
  if (!nextSheet || nextSheet.localName !== sheet.localName) return null;
  const drawer = sheet.querySelector(drawerSelector);
  const nextDrawer = nextSheet.querySelector(drawerSelector);
  if (!drawer || !nextDrawer) return null;
  drawer.replaceWith(nextDrawer);
  return nextDrawer;
}

export function replaceConfigurationDrawer(root, markup, revealSelector) {
  const currentBottomSheet = root?.querySelector?.(".side-drawer-bottom-sheet");
  const currentDrawer = currentBottomSheet?.querySelector?.(".configuration-drawer")
    ?? root?.querySelector?.(".configuration-drawer");
  const scrollTop = currentDrawer?.querySelector?.(".side-drawer-form")?.scrollTop ?? 0;
  const nextDrawer = replaceBottomSheetContent(currentBottomSheet, markup, ".configuration-drawer");
  if (nextDrawer) {
    restoreDrawerScroll(nextDrawer.querySelector?.(".side-drawer-form"), scrollTop, revealSelector);
    return;
  }
  currentBottomSheet?.remove?.();
  root?.querySelector?.(".configuration-drawer-backdrop")?.remove?.();
  root?.querySelector?.(".configuration-drawer")?.remove?.();
  if (root && markup) {
    const template = document.createElement("template");
    template.innerHTML = markup;
    root.append(template.content);
    const nextScroller = root.querySelector?.(
      ".configuration-drawer .side-drawer-form",
    );
    restoreDrawerScroll(nextScroller, scrollTop, revealSelector);
  }
}

export function activeNoticeTarget() {
  return this._timedAcknowledgementDialog || this._alertDetailsDialog
    || this._backupRestoreCandidate || this._configurationDrawer;
}

export function refreshActiveNotice() {
  const target = this._noticeTarget();
  const root = this._timedAcknowledgementDialog || this._alertDetailsDialog
    || (this._backupRestoreCandidate
      ? this.shadowRoot?.querySelector?.("#config-backup-restore-dialog")
      : this.shadowRoot?.querySelector?.(".configuration-drawer"));
  const container = root?.querySelector?.("[data-active-notice]");
  if (container) {
    const notice = target?.notice;
    container.innerHTML = notice
      ? `<ha-alert class="alert-details-notice" data-alert-details-notice alert-type="${esc(notice.kind)}" role="${notice.kind === "error" ? "alert" : "status"}">${esc(notice.text)}</ha-alert>` : "";
  }
}

// The automation editor registers HA's sortable and bottom-sheet components.
export function hydrateConfigurationSorting(panel, { selector, handleSelector, count, move }) {
  const sortable = panel.shadowRoot?.querySelector(selector);
  if (!sortable) return;
  if (!customElements.get("ha-sortable")) void loadNativeBottomSheet.call(panel, true);
  sortable.disabled = Boolean(panel._busy);
  sortable.onkeydown = (event) => {
    const handle = event.target.closest?.(handleSelector);
    if (!handle || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const oldIndex = Number(handle.dataset.index);
    const newIndex = event.key === "Home" ? 0
      : event.key === "End" ? count - 1
      : oldIndex + (event.key === "ArrowUp" ? -1 : 1);
    move(oldIndex, newIndex);
  };
  // Property callbacks keep repeated hydration idempotent.
  sortable._configurationItemMoved = (event) => {
    event.stopPropagation();
    const { oldIndex, newIndex } = event.detail;
    // Let HA finish its drag-end rollback before replacing the drawer content.
    queueMicrotask(() => {
      if (sortable.isConnected) move(oldIndex, newIndex);
    });
  };
  if (!sortable._configurationSortingBound) {
    sortable.addEventListener("item-moved", (event) => sortable._configurationItemMoved(event));
    sortable._configurationSortingBound = true;
  }
}
