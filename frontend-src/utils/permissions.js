import { TABS } from "./constants.js";

const readOnlyTabs = new Set(["overview", "history"]);
const readOnlyActions = new Set([
  "retry-panel-load",
  "activity-layout", "activity-status", "activity-details", "activity-search", "activity-period",
  "activity-more", "activity-point", "activity-group",
  "tab", "filter-summary-status", "clear-filter-section", "toggle-filter-option",
  "open-alert-history", "toggle-alert-timestamp", "copy-alert-id", "toggle-alert-id", "close-alert-details",
  "toggle-history-statistics", "history-statistics-period", "history-statistics-leader",
]);

export function canViewTab(readOnly, tab) {
  return !readOnly || readOnlyTabs.has(tab);
}

export function canUsePanelAction(readOnly, action, tab) {
  return !readOnly || (readOnlyActions.has(action) && (action !== "tab" || readOnlyTabs.has(tab)));
}

function compactTabNames(width) {
  // Five native tabs need room for the longest translated label plus padding.
  return width > 0 && width < 680;
}

export function observePanelTabs() {
  this._tabObserver?.disconnect();
  if (!globalThis.ResizeObserver) return;
  let compact = compactTabNames(this.clientWidth);
  this._tabObserver = new ResizeObserver(() => {
    const next = compactTabNames(this.clientWidth);
    if (!this.isConnected || next === compact) return;
    compact = next;
    const tabs = this._tabs();
    this.shadowRoot.querySelectorAll(
      "#panel-shell, [data-alert-table-page], [data-coherence-table-page], [data-rules-table-page]",
    ).forEach((page) => { page.tabs = tabs; });
  });
  this._tabObserver.observe(this);
}

export function panelTabs() {
  const tabs = TABS.filter((tab) => canViewTab(this._readOnly, tab.id));
  const compact = tabs.length > 2 && compactTabNames(this.clientWidth);
  return tabs.map(({ path, translationKey, shortTranslationKey, iconPath }) => ({
    path, name: this._t(compact ? shortTranslationKey : translationKey), iconPath,
  }));
}
