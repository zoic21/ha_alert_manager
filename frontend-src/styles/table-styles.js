export const tableStyles = `
  /* Tables and filters */
  hass-tabs-subpage-data-table {
    display: block;
    width: 100%;
    height: 100%;
    --data-table-row-height: 60px;
  }
  .table-page-top {
    display: flow-root;
  }
  .table-page-top {
    box-sizing: border-box;
    width: 100%;
    padding: 24px 24px 0;
  }
  .table-page-top .summary {
    margin-bottom: 20px;
  }
  .filter-pane-content {
    display: flex;
    min-height: 0;
    flex-direction: column;
  }
  .filter-pane-content > ha-expansion-panel {
    display: block;
    border-bottom: 1px solid var(--divider-color, #ddd);
  }
  .filter-section-header {
    display: flex;
    min-width: 0;
    align-items: center;
    width: 100%;
  }
  .filter-section-header > span:first-child {
    min-width: 0;
  }
  .filter-section-header ha-icon-button {
    margin-inline-start: auto;
    margin-inline-end: 8px;
  }
  .filter-badge {
    display: inline-block;
    margin-inline-start: 8px;
    min-width: 16px;
    box-sizing: border-box;
    border-radius: var(--ha-border-radius-circle, 50%);
    font-size: var(--ha-font-size-xs, 11px);
    background: var(--primary-color, #03a9f4);
    line-height: var(--ha-line-height-normal, 1.4);
    text-align: center;
    padding: 0 2px;
    color: var(--text-primary-color, #fff);
  }
  .facet-filter-options {
    display: flex;
    max-height: 280px;
    flex-direction: column;
    overflow: auto;
    padding: 4px 0 8px;
  }
  .filter-option {
    display: flex;
    min-height: 48px;
    align-items: center;
    gap: 16px;
    padding: 0 16px;
    cursor: pointer;
    color: var(--primary-text-color, #212121);
  }
  .filter-option:hover {
    background: var(--ha-color-fill-neutral-quiet-hover, var(--secondary-background-color, #f5f5f5));
  }
  .filter-option ha-checkbox {
    flex: none;
  }
  .filter-empty {
    padding: 12px 16px;
    color: var(--secondary-text-color, #727272);
  }
  .date-filter-fields {
    display: grid;
    gap: 12px;
    padding: 4px 16px 16px;
  }
  .date-filter-fields ha-date-range-picker {
    display: block;
    width: 100%;
  }
  .selection-actions {
    display: flex;
    align-items: center;
    gap: var(--ha-space-2, 8px);
  }
  .selection-actions ha-button[variant="danger"] {
    color: var(--error-color, #db4437);
  }
  .table-cell-link {
    color: var(--primary-color, #03a9f4);
    cursor: pointer;
    text-decoration: none;
  }
  .table-cell-link:hover, .table-cell-link:focus-visible {
    text-decoration: underline;
  }
  .table-cell-link:focus-visible {
    border-radius: var(--ha-border-radius-sm, 4px);
    outline: 2px solid var(--primary-color, #03a9f4);
    outline-offset: 2px;
  }
  .alert-details-overlay { display: contents; }
  .alert-details-drawer ha-dialog-header {
    --ha-dialog-header-white-space: normal;
    --ha-dialog-header-title-height: auto;
  }
  .alert-details-drawer [slot="title"] {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    min-width: 0;
    gap: 6px;
    overflow-wrap: anywhere;
  }
  .alert-details-drawer [data-detail-status].active {
    --symbol: color-mix(in srgb, var(--error-color) 76%, var(--primary-text-color));
  }
  .alert-details-drawer [data-detail-status] {
    --symbol: var(--alert-icon-color);
    line-height: 1.3;
    font-weight: var(--ha-font-weight-medium, 500);
  }
  .alert-details-drawer .alert-details-body {
    container-type: inline-size;
    --am-line: var(--divider-color);
    padding: var(--ha-space-4, 16px);
    background: var(--card-background-color);
    font-variant-numeric: tabular-nums;
  }
  .timed-acknowledgement-dialog {
    --ha-dialog-width-sm: 420px;
    --ha-bottom-sheet-height: auto;
    --ha-bottom-sheet-max-height: calc(100dvh - 48px);
  }
  .timed-acknowledgement-fields {
    display: grid;
    gap: var(--ha-space-4, 16px);
  }
  .timed-acknowledgement-custom {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--ha-space-4, 16px);
    align-items: start;
  }
  .timed-acknowledgement-fields [hidden] {
    display: none;
  }
  .timed-acknowledgement-fields ha-select,
  .timed-acknowledgement-fields ha-selector {
    min-width: 0;
    width: 100%;
  }
  .entity-replacement-actions {
    flex-wrap: wrap;
  }
  .timed-acknowledgement-footer, .entity-replacement-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--ha-space-2, 8px);
  }
  .alert-details-notice {
    display: block;
    flex: none;
    margin-bottom: var(--ha-space-2, 8px);
  }
  .alert-details-labels {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: var(--ha-space-4, 16px);
  }
  .alert-details-summary {
    flex-shrink: 0;
    padding: var(--ha-space-4, 16px);
    margin-bottom: var(--ha-space-4, 16px);
    border-radius: var(--ha-border-radius-xl, 16px);
    background: radial-gradient(ellipse at top right, color-mix(in srgb, var(--symbol) 10%, transparent), transparent 76%),
      color-mix(in srgb, var(--primary-text-color) 4%, var(--card-background-color));
    color: var(--primary-text-color);
  }
  .alert-details-summary .am-identity strong { font-size: var(--ha-font-size-l, 16px); }
  .alert-details-summary .am-identity small, .alert-details-summary .am-value > small {
    display: block;
    font-size: var(--ha-font-size-s, 13px);
    color: var(--secondary-text-color);
  }
  .alert-details-summary .am-signature { width: min(22%, 112px); margin: 0; flex: none; }
  .alert-details-recorded {
    display: block;
    margin: 14px 0 -12px;
    color: var(--secondary-text-color);
  }
  .alert-details-summary .am-value { flex-wrap: wrap; gap: 4px 12px; }
  .alert-details-summary .am-value strong { min-width: 0; }
  .alert-details-summary .am-value:has(+ .am-meter) strong { font-size: 32px; }
  .alert-details-summary .am-battery::before { background: var(--symbol); }
  .alert-details-shortcuts {
    display: flex;
    border-top: 1px solid var(--divider-color);
    padding-top: 4px;
    margin: 16px 0 -12px;
  }
  .alert-details-shortcuts a {
    flex: 1;
    display: flex;
    min-width: 0;
    min-height: 44px;
    align-items: center;
    justify-content: center;
    gap: 6px;
    position: relative;
    text-align: center;
    overflow-wrap: anywhere;
    font-size: var(--ha-font-size-m, 14px);
    font-weight: var(--ha-font-weight-medium, 500);
  }
  .alert-details-shortcuts ha-icon { --mdc-icon-size: 18px; }
  .alert-details-shortcuts a + a::before {
    content: "";
    position: absolute;
    inset-inline-start: 0;
    height: 18px;
    border-inline-start: 1px solid var(--divider-color);
  }
  .alert-details-technical {
    display: block;
    margin-top: 12px;
    --expansion-panel-summary-padding: 0 12px;
  }
  .alert-details-technical .alert-details-identifier {
    margin: 0 16px 8px;
    border-top: 1px solid var(--divider-color);
  }
  .alert-details-copy { display: flex; align-items: center; gap: 4px; }
  .alert-details-copy span { min-width: 0; overflow-wrap: anywhere; }
  .alert-details-copy ha-icon-button { flex: none; margin-inline-start: auto; }
  .alert-details-card {
    display: block;
    overflow: hidden;
    flex-shrink: 0;
    --ha-card-border-width: 0;
    --ha-card-box-shadow: none;
    border: 0;
    box-shadow: none;
  }
  .alert-details-item dt {
    color: var(--secondary-text-color, #727272);
    font-size: var(--ha-font-size-m, 14px);
    font-weight: var(--ha-font-weight-normal, 400);
  }
  .alert-details-timeline-heading {
    margin: 0;
    padding: 4px 0 8px;
    font-size: var(--ha-font-size-l, 16px);
    font-weight: var(--ha-font-weight-bold, 600);
  }
  .alert-details-sequence-timeline {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .alert-details-sequence-step {
    position: relative;
    padding: 11px 0;
    padding-inline-start: 46px;
    min-height: 34px;
  }
  .alert-details-sequence-step:not(:last-child)::before {
    content: "";
    position: absolute;
    inset-inline-start: 16px;
    top: 28px;
    bottom: -28px;
    border-inline-start: 2px solid var(--divider-color);
  }
  .alert-details-event-icon {
    position: absolute;
    inset-inline-start: 0;
    top: 11px;
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    --mdc-icon-size: 17px;
    color: var(--timeline-event-color, var(--primary-color));
    background: color-mix(in srgb, currentColor 12%, var(--card-background-color));
  }
  [data-event-type="detected"] { --timeline-event-color: var(--alert-type-color); }
  [data-event-type="step-pending"] { --timeline-event-color: var(--warning-color); }
  [data-event-type="activated"] { --timeline-event-color: var(--error-color); }
  [data-event-type="resolved"] { --timeline-event-color: var(--success-color); }
  [data-event-type="acknowledged"] { --timeline-event-color: var(--info-color); }
  [data-event-type="flapping"], [data-event-type="last_occurrence"] { --timeline-event-color: var(--orange-color); }
  [data-event-type="notification-alert"] { --timeline-event-color: var(--purple-color); }
  [data-event-type="notification-resolved"] { --timeline-event-color: var(--teal-color); }
  [data-event-type="reminder"] { --timeline-event-color: var(--secondary-text-color); }
  .alert-details-sequence-entry {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 4px 10px;
    font-variant-numeric: tabular-nums;
  }
  .alert-details-event-meta {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    color: var(--secondary-text-color);
  }
  .alert-details-actor { --mdc-icon-size: 16px; }
  ha-user-badge.alert-details-user {
    width: 22px;
    height: 22px;
    flex: none;
    font-size: var(--ha-font-size-s, 12px);
  }
  .alert-details-sequence-value { overflow-wrap: anywhere; min-width: 0; font-weight: 600; }
  .alert-details-sequence-entry .alert-details-timestamp {
    color: var(--secondary-text-color);
    font-size: var(--ha-font-size-s, 12px);
  }
  .alert-details-sequence-caption {
    margin-top: 4px;
    overflow-wrap: anywhere;
    color: var(--secondary-text-color);
    font-size: var(--ha-font-size-s, 12px);
  }
  .alert-details-occurrence-date {
    margin: 8px 0;
    color: var(--secondary-text-color);
    font-size: var(--ha-font-size-m, 14px);
    font-weight: var(--ha-font-weight-normal, 400);
  }
  .alert-details-occurrences {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px 12px;
    margin: 0;
    padding: 0;
    list-style: none;
    font-variant-numeric: tabular-nums;
  }
  .alert-details-occurrence-unavailable {
    margin: 0;
    padding: 0 16px 16px;
    color: var(--secondary-text-color);
  }
  .alert-details-list {
    width: 100%;
    min-width: 0;
    margin: 0;
  }
  .alert-details-item {
    display: grid;
    min-width: 0;
    grid-template-columns: minmax(120px, .7fr) minmax(0, 1.3fr);
    align-items: start;
    gap: var(--ha-space-4, 16px);
    padding: 7px var(--ha-space-4, 16px);
    border-bottom: 1px solid var(--divider-color, #e0e0e0);
    line-height: var(--ha-line-height-normal, 1.4);
  }
  .alert-details-item:last-child {
    border-bottom: 0;
  }
  .alert-details-item dd {
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
    color: var(--primary-text-color, #212121);
    font-size: var(--ha-font-size-m, 14px);
    text-align: end;
    white-space: pre-wrap;
  }
  .alert-details-introduction {
    flex-shrink: 0;
    margin: 12px 0 0;
    padding: 0;
  }
  .alert-details-introduction .alert-details-item {
    display: block;
    padding: 0;
    border: 0;
  }
  .alert-details-introduction dt {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .alert-details-introduction dd {
    text-align: start;
  }
  .alert-details-introduction [data-detail-key="message"] dd {
    font-weight: var(--ha-font-weight-medium, 500);
    margin-bottom: 4px;
  }
  .alert-details-introduction [data-detail-key="condition"] dd {
    color: var(--secondary-text-color);
  }
  .alert-details-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px 24px;
    margin: 0;
    padding: 16px;
  }
  .alert-details-grid .alert-details-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 0;
    border: 0;
  }
  .alert-details-grid dd {
    text-align: start;
    max-width: 100%;
  }
  .alert-details-grid [data-detail-key="current-value"] {
    grid-column-start: 1;
  }
  .alert-details-grid .alert-details-item-wide {
    grid-column: 1 / -1;
  }
  .alert-details-section-title {
    margin: 0;
    padding: 10px 16px 6px;
    font-size: var(--ha-font-size-m, 14px);
    font-weight: var(--ha-font-weight-medium, 500);
  }
  .alert-details-notification {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.3fr);
    gap: 12px;
    margin: 0;
    padding: 8px 16px 12px;
  }
  .alert-details-notification + .alert-details-notification {
    border-top: 1px solid var(--divider-color);
  }
  .alert-details-notification .alert-details-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 0;
    border: 0;
  }
  .alert-details-notification dd {
    text-align: start;
    max-width: 100%;
  }
  .alert-details-identifier {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    flex-shrink: 0;
    gap: 4px 8px;
    margin-top: 8px;
    color: var(--secondary-text-color);
    font-size: var(--ha-font-size-s, 12px);
  }
  .alert-details-identifier-value {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
    user-select: text;
  }
  .alert-details-identifier-value[aria-expanded="true"] {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .alert-details-identifier-value:focus-visible {
    outline: 2px solid var(--primary-color);
    outline-offset: 2px;
  }
  .alert-details-copy-status:not(:empty) {
    flex-basis: 100%;
  }
  .alert-details-action {
    font-weight: var(--ha-font-weight-medium, 500);
  }
  .alert-details-timestamp {
    cursor: pointer;
    user-select: none;
    -webkit-tap-highlight-color: rgba(0, 0, 0, 0);
  }
  .alert-details-timestamp:focus-visible {
    border-radius: var(--ha-border-radius-sm, 4px);
    outline: 2px solid var(--primary-color, #03a9f4);
    outline-offset: 2px;
  }
`;
