export const settingsStyles = `
  .statistics-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 12px 24px;
    margin: 12px 0;
  }
  .statistics-grid dt {
    color: var(--secondary-text-color);
    font-size: 12px;
  }
  .statistics-grid dd {
    margin: 4px 0 0;
    font-size: 16px;
    font-weight: 500;
  }
  #settings-section-diagnostics small {
    display: block;
    overflow-wrap: anywhere;
  }

  /* History and settings */
  .history-empty {
    margin-bottom: 20px;
  }
  .history-empty .empty h2 {
    margin-bottom: 8px;
  }
  .history-empty .empty ha-button {
    margin-top: 16px;
  }
  /* Configuration uses the same coral signature as the active alert view. */
  .settings-page [data-settings-status] { display: contents; }
  .settings-page .settings-banner ha-button::part(base),
  .settings-page .settings-tabs ha-button[aria-pressed="true"]::part(base) {
    background: color-mix(in srgb, var(--coral) 12%, transparent);
    color: var(--coral);
  }
  .settings-page .settings-banner ha-button::part(base) { border-radius: 22px; }
  @container (min-width: 741px) {
    .settings-page .settings-banner ha-button::part(base) { padding-inline: 14px; gap: 6px; }
  }
  .configuration-drawer ha-dialog-header { container: settings-header / inline-size; }
  .configuration-drawer ha-button[slot="actionItems"] { margin-inline-end: 8px; }
  .configuration-drawer ha-button[slot="actionItems"]::part(base) {
    border-radius: 20px;
    padding-inline: 12px;
    gap: 6px;
  }
  .settings-page .am-primary > div { min-width: 0; overflow-wrap: anywhere; }
  .settings-tabs { display: none; }
  .settings-columns, .settings-secondary {
    display: grid;
    gap: 20px;
    align-items: start;
  }
  .settings-columns {
    margin-top: 16px;
    grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
  }
  .settings-secondary { grid-template-columns: minmax(0, 1fr); }
  .settings-heading, .settings-item, .automatic-pack-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .settings-heading { min-height: 42px; margin-inline: 3px; }
  .settings-heading ha-icon-button { margin-inline-start: auto; color: var(--secondary-text-color); }
  .settings-count {
    color: var(--secondary-text-color);
    font-size: var(--ha-font-size-s, 12px);
    border-radius: 8px;
    background: color-mix(in srgb, var(--primary-text-color) 8%, transparent);
    padding: 2px 7px;
  }
  .am-activity.settings-page .settings-list { padding: 0 14px; }
  .settings-item {
    min-width: 0;
    min-height: 68px;
    padding: 10px 4px;
    flex: 1;
    gap: 12px;
  }
  .settings-item strong { font-weight: var(--ha-font-weight-medium, 500); }
  .am-activity.settings-page .settings-item { border-radius: 0; }
  .settings-page .settings-item:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  @media (hover: hover) and (pointer: fine) {
    .am-activity.settings-page .settings-item:hover { background: color-mix(in srgb, var(--coral) 7%, transparent); }
  }
  .settings-item > ha-icon, .settings-page [data-enabled="false"] { color: var(--secondary-text-color); }
  .settings-page [data-enabled="false"], .settings-page .maintenance-list { --symbol: var(--secondary-text-color); }
  .settings-page .am-symbol { width: 38px; height: 38px; }
  .automatic-pack-row + .automatic-pack-row,
  .settings-list > .settings-item + .settings-item,
  .notification-profiles-card > ha-button { border-top: 1px solid var(--divider-color); }
  .automatic-pack-row ha-switch { flex: none; }
  .notification-profile-row .am-symbol { border-radius: 50%; font-weight: 600; }
  .notification-profile-meta {
    margin-top: 4px;
    color: var(--secondary-text-color);
    font-size: var(--ha-font-size-s, 13px);
    line-height: 1.4;
  }
  .notification-profiles-card > ha-button { width: 100%; padding: 6px 0; }
  .settings-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; }
  .configuration-transfer .actions { flex-wrap: wrap; justify-content: flex-start; }
  .configuration-transfer .config-backup-row { grid-template-columns: minmax(0, 1fr); padding: 12px 0; }
  #settings-section-diagnostics h2 { display: none; }
  .automatic-configuration-fields [data-pack-summary] {
    background: color-mix(in srgb, var(--error-color) 8%, transparent);
    overflow-wrap: anywhere;
    padding: 12px 14px;
    border-radius: 12px;
    line-height: 1.5;
  }
  .automatic-configuration-fields [data-pack-summary]:empty { display: none; }
  .configuration-entry {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .configuration-entry ha-button {
    flex: none;
  }
  .settings-configuration-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 12px;
  }
  .settings-configuration-entry {
    min-height: 40px;
    justify-content: flex-start;
  }
  .automatic-configuration-entry {
    min-height: 40px;
    margin-top: 18px;
    padding-top: 12px;
    flex-wrap: wrap;
    justify-content: flex-end;
    border-top: 1px solid var(--divider-color, #ddd);
  }
  .automatic-configuration-entry.has-multiple-configurations {
    justify-content: space-between;
  }
  .fields.configuration-drawer-fields {
    grid-template-columns: 1fr;
    width: 100%;
    margin: 0;
  }
  .fields.configuration-drawer-fields .full {
    grid-column: auto;
  }
  .configuration-section-heading {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
  }
  .configuration-section-heading > div {
    min-width: 0;
    flex: 1;
  }
  .configuration-section-heading small {
    margin-top: 0;
  }
  .configuration-section-heading ha-button {
    flex: none;
  }
  [data-ignored-reference-list]:empty,
  #ignored-reference-error:empty {
    display: none;
  }
  #ignored-reference-error {
    color: var(--error-color);
  }
  .ignored-reference-chips ha-input-chip {
    min-width: 0;
    max-width: 100%;
  }
  .ignored-reference-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    max-width: 100%;
    padding: 10px 12px;
    border-radius: var(--ha-border-radius-m, 8px);
    background: var(--secondary-background-color, #f5f5f5);
  }
  .ignored-reference-add {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }
  .ignored-reference-add ha-input {
    flex: 0 1 420px;
  }
  .ignored-reference-add ha-button {
    flex: none;
  }
  .ignored-reference-add ha-button::part(base) {
    min-height: 56px;
  }
  .history-settings {
    display: grid;
    gap: 8px;
    max-width: 720px;
  }
  .history-settings-row {
    display: grid;
    max-width: 420px;
    align-items: center;
    gap: 6px;
  }
  .history-limit-help {
    margin-top: 0;
    max-width: 620px;
  }
  .notification-exception-heading,
  .notification-exceptions-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .notification-exceptions-header > div {
    min-width: 0;
  }
  .notification-exception-reorder {
    flex: none;
    cursor: grab;
    touch-action: none;
  }
  .notification-exception-reorder:active {
    cursor: grabbing;
  }
  .notification-exception-list {
    display: grid;
    gap: 8px;
  }
  .notification-profile-fields,
  .notification-exception-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
  }
  .fields.configuration-drawer-fields.notification-profile-fields {
    grid-template-columns: 1fr;
    gap: 14px;
  }
  .fields.notification-profile-fields .full {
    grid-column: 1 / -1;
    margin-top: 0;
  }
  .notification-profile-header-toggle {
    display: flex;
    align-items: center;
    gap: 10px;
    padding-inline-end: 8px;
    color: var(--primary-text-color);
    font-size: var(--ha-font-size-m, 14px);
    white-space: nowrap;
  }
  .notification-profile-section {
    container: notification-section / inline-size;
    margin-top: 20px;
  }
  .notification-profile-section > h3 {
    margin: 0 0 8px;
  }
  .notification-policy-card {
    display: grid;
    grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr);
    align-items: stretch;
    gap: 16px;
    padding: 12px;
  }
  .notification-policy-switches {
    display: grid;
    align-content: center;
    gap: 4px;
    padding-inline-end: 16px;
    border-inline-end: 1px solid var(--divider-color, #ddd);
  }
  .notification-policy-switches .field {
    justify-content: center;
  }
  .notification-policy-reminder {
    justify-content: center;
  }
  .configuration-drawer-banner {
    flex: none;
    padding: 12px 16px;
    background: var(--card-background-color, #fff);
    border-bottom: 1px solid var(--divider-color, #ddd);
  }
  .notification-profile-error {
    display: block;
  }
  .notification-exceptions-header {
    align-items: flex-start;
  }
  .notification-exception,
  .pack-map-row,
  .delay-row,
  .rule-value-row,
  .ignored-reference-chips > :last-child {
    scroll-margin-block: 12px;
  }
  .notification-exception { overflow: hidden; }
  .notification-exception > ha-expansion-panel { --ha-card-border-radius: 8px; }
  .notification-exception > ha-expansion-panel::part(summary) {
    min-width: 0;
    background: var(--card-background-color);
    border-radius: inherit;
  }
  .notification-exception-heading {
    flex: none;
    justify-content: flex-end;
    gap: 0;
    margin-inline-start: 8px;
  }
  .notification-exception-heading .configuration-remove { margin: 0; }
  .automatic-exception-header,
  .notification-exception-header { min-width: 0; flex: 1; padding-block: 8px; }
  [data-pack-exception][expanded] > .automatic-exception-header,
  [data-notification-expansion][expanded] > .notification-exception-header {
    padding-block: 0;
  }
  [data-pack-exception][expanded] > .automatic-exception-header > *,
  [data-notification-expansion][expanded] > .notification-exception-header > * {
    display: none;
  }
  .notification-exception-labels > span { flex-wrap: wrap; }
  .notification-exception-labels ha-label { max-width: 100%; }
  .automatic-exception-summary,
  .notification-exception-summary {
    color: var(--secondary-text-color);
    font-size: 12px;
    font-weight: 400;
    line-height: 1.4;
    margin-top: 4px;
    overflow-wrap: anywhere;
  }
  .notification-exception-grid {
    padding: 0 12px 12px;
    gap: 8px;
  }
  .notification-exception-grid > .full { margin-top: 0; }
  .notification-exception-grid > .notification-policy-card { padding: 0; }
  .notification-exception-grid .notification-policy-switches { align-content: start; }
  .notification-exception-grid .notification-policy-reminder { justify-content: flex-start; }
  .notification-switch-help {
    display: block;
    margin-top: 2px;
  }
  .notification-exception-grid > .field {
    justify-content: flex-end;
  }
  .notification-exception h3,
  .notification-exceptions-header h3,
  .side-drawer-section > h3 {
    margin: 0;
  }
  .config-backups {
    display: grid;
    gap: 12px;
  }
  .config-backups h3 {
    margin: 0;
    font-size: var(--ha-font-size-l, 16px);
    font-weight: var(--ha-font-weight-medium, 500);
  }
  .config-backups small {
    margin-top: 4px;
  }
  .config-backup-list {
    display: grid;
  }
  .config-backup-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    border-top: 1px solid var(--divider-color, #ddd);
  }
  .config-backup-details {
    display: flex;
    min-width: 0;
    flex-wrap: wrap;
    gap: 4px 12px;
  }
  .config-backup-details span {
    color: var(--secondary-text-color, #727272);
  }
  .config-backup-actions {
    flex-wrap: wrap;
  }
  .config-backup-confirmation {
    white-space: pre-line;
  }

  /* History */
  .history-panel {
    padding: 20px;
  }
  .history-statistics-toolbar, .history-ranking-heading, .history-total,
  .history-statistics-toolbar h2, .history-statistics-ranking h3, .history-share {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .history-statistics-toolbar, .history-ranking-heading {
    justify-content: space-between;
    flex-wrap: wrap;
  }
  .history-statistics-toolbar { margin-bottom: 12px; }
  .history-statistics-toolbar h2 { font-size: 19px; gap: 4px; }
  .history-statistics-toolbar ha-icon-button { color: var(--coral); margin-inline-start: -8px; }
  .am-range.history-statistics-period {
    --am-period-count: 2;
    --am-period-width: 78px;
  }
  .am-activity .history-statistics-banner {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    align-items: center;
    padding: 18px 22px;
    background-image: radial-gradient(ellipse 52% 180% at 20% 30%, var(--am-soft), transparent);
  }
  .history-statistics-banner dl { margin: 0; display: flex; flex-direction: column-reverse; }
  .history-statistics-banner dt { font-size: 13px; color: var(--secondary-text-color); }
  .history-statistics-banner dd { margin: 0; font-size: 22px; font-weight: 600; line-height: 1.2; }
  .history-total dd { font-size: 30px; }
  .history-total .am-symbol { width: 44px; height: 44px; }
  .history-total ha-icon { --mdc-icon-size: 24px; }
  .history-total .am-signature { flex: 1; min-width: 0; max-width: 155px; margin-inline: auto 8%; }
  .history-statistics-banner > dl {
    display: grid;
    grid-template-columns: 1fr 1fr 1.25fr;
    align-items: center;
    text-align: center;
  }
  .history-statistics-banner > dl > div {
    display: flex;
    flex-direction: column-reverse;
    border-inline-start: 1px solid var(--am-line);
  }

  .am-activity .history-statistics-ranking { margin-top: 16px; padding: 16px 22px; }
  .history-ranking-heading h2 { font-size: 18px; }
  #history-statistics-kind { max-width: 100%; }
  #history-statistics-kind ha-button::part(base) {
    padding: 6px 10px;
    border-color: var(--am-line);
    color: var(--primary-text-color);
    border-radius: 12px;
    font-size: 14px;
  }
  #history-statistics-kind [slot="start"] { color: var(--coral); }
  #history-statistics-kind ha-dropdown-item { padding: 10px 16px; }
  #history-statistics-kind [aria-current="false"] [slot="details"] { display: none; }
  .history-statistics-ranking .history-ranking-switch { display: none; }
  [data-history-statistics-leaders] {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 40px;
  }
  [data-history-statistics-leaders] > p,
  .history-statistics-ranking[data-kind="profile"] [data-ranking] { grid-column: 1 / -1; }
  .history-statistics-ranking h3 {
    font-size: 14px;
    font-weight: 500;
    color: var(--secondary-text-color);
    margin: 16px 0 4px;
    gap: 6px;
  }
  .history-statistics-ranking h3 ha-icon { color: var(--coral); }
  .history-statistics-ranking ol { list-style: none; padding: 0; margin: 0; }
  [data-ranking], .history-ranking-row { min-width: 0; }
  [data-ranking] ha-button { display: block; width: 100%; }
  [data-ranking] ha-button::part(base) {
    box-sizing: border-box;
    min-width: 0;
    width: 100%;
    height: auto;
    padding: 7px 0;
    border: 0;
  }
  [data-ranking] ha-button::part(label) {
    display: flex;
    width: 100%;
    min-width: 0;
    align-items: center;
    gap: 10px;
    text-align: start;
    color: var(--primary-text-color);
    font-size: 14px;
  }
  [data-ranking] .am-symbol { width: 36px; height: 36px; }
  [data-ranking] ha-state-icon { --mdc-icon-size: 20px; }
  [data-ranking] ha-button > ha-icon:last-child {
    color: var(--secondary-text-color);
    margin-inline: -7px -4px;
    opacity: .7;
  }
  .history-ranking-row { flex: 1; }
  .history-statistics-leader-name {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    line-height: 1.4;
    font-weight: 500;
  }
  .history-statistics-leader-name span { color: var(--secondary-text-color); font-weight: 400; }
  .history-ranking-bar, .history-ranking-bar span {
    display: block;
    height: 4px;
    border-radius: 4px;
    background: var(--coral);
  }
  .history-ranking-bar {
    margin-top: 6px;
    background: color-mix(in srgb, var(--primary-text-color) 7%, transparent);
  }
  .history-statistics-leader-value {
    flex: none;
    min-width: 3ch;
    font-size: 16px;
    font-weight: 600;
    text-align: end;
    font-variant-numeric: tabular-nums;
  }
  [data-ranking="total_duration_seconds"] .history-statistics-leader-value {
    min-width: 10ch;
    font-size: 14px;
  }
  .history-share {
    border-top: 1px solid var(--am-line);
    margin-top: 6px;
    padding-top: 12px;
    font-size: 14px;
  }
  .history-share-ring, .history-share-ring b {
    display: grid;
    place-items: center;
    border-radius: 50%;
    aspect-ratio: 1;
  }
  .history-share-ring {
    flex: none;
    width: 42px;
    font-size: 11px;
    color: var(--coral);
    background: conic-gradient(var(--coral) var(--share), var(--am-soft) 0);
  }
  .history-share-ring b {
    width: 36px;
    background: var(--ha-card-background, var(--card-background-color));
  }
  .history-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 20px;
    padding: 0;
  }
  .history-header > div {
    min-width: 0;
  }
  .history-header ha-button {
    flex: none;
  }
  .history-page-actions {
    display: grid;
    flex: none;
    gap: 8px;
  }
  .entity-replacement-content {
    display: grid;
    gap: 12px;
    padding: 20px 24px;
    min-width: 0;
  }
  .entity-replacement-content p { margin: 0; }
  .entity-replacement-fields { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
  .entity-replacement-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    padding: 4px 0;
  }
  .entity-replacement-row > span { min-width: 0; overflow-wrap: anywhere; }
  .entity-replacement-row strong, .entity-replacement-row small { display: block; }
  .entity-replacement-row small { color: var(--secondary-text-color); }
  .coherence-stats {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 20px;
    margin-top: 12px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--secondary-text-color, #727272);
    font-size: var(--ha-font-size-s, 12px);
  }
  .coherence-stats .warning {
    color: var(--warning-color, #9a6b00);
  }
  .coherence-scan-date.stale {
    color: var(--error-color, #db4437);
    font-weight: var(--ha-font-weight-medium, 500);
  }
  .deleted-entities-description {
    margin: 0 0 16px;
    color: var(--secondary-text-color, #727272);
  }
  .deleted-entities-list {
    display: grid;
  }
  .deleted-entity-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    padding: 8px 0;
    border-top: 1px solid var(--divider-color, #ddd);
  }
  .deleted-entity-primary, .deleted-entity-metadata {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 3px;
  }
  .deleted-entity-primary code {
    overflow: hidden;
    color: var(--primary-text-color, #212121);
    font-weight: var(--ha-font-weight-medium, 500);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .deleted-entity-primary span, .deleted-entity-metadata {
    color: var(--secondary-text-color, #727272);
    font-size: var(--ha-font-size-s, 12px);
  }
  .deleted-entity-metadata {
    align-items: flex-end;
    text-align: end;
  }
  .entity-rename-ids {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 4px;
  }
  .entity-rename-group {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: 4px;
    padding: 8px 0;
    border-top: 1px solid var(--divider-color);
  }
  .entity-rename-group > ha-expansion-panel {
    min-width: 0;
    --expansion-panel-summary-padding: 8px 0;
    --expansion-panel-content-padding: 0 0 0 32px;
  }
  .entity-rename-group > ha-icon-button {
    margin-top: 8px;
  }
  .entity-rename-summary {
    min-width: 0;
  }
  .entity-rename-summary code {
    font-size: var(--ha-font-size-m, 14px);
  }
  .entity-rename-metadata {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    margin-top: 6px;
    color: var(--secondary-text-color);
    font-size: var(--ha-font-size-s, 12px);
    font-weight: normal;
  }
  .entity-rename-steps {
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
  }
  .entity-rename-step {
    padding: 12px 0;
    border-top: 1px solid var(--divider-color);
  }
  .entity-rename-ids code {
    overflow-wrap: anywhere;
    color: var(--secondary-text-color);
  }
  .entity-rename-new {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }
  .entity-rename-new ha-icon {
    flex: none;
    --mdc-icon-size: 18px;
    color: var(--secondary-text-color);
  }
  .entity-rename-new code {
    color: var(--primary-text-color);
  }

  /* Code */
  code {
    font-family: var(--ha-font-family-code, ui-monospace, SFMono-Regular, monospace);
    font-size: 12px;
    word-break: break-all;
  }

  /* Automatic rules and form controls */
  .stack {
    display: grid;
    gap: 16px;
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
    margin-top: 18px;
  }
  .full {
    grid-column: 1/-1;
    margin-top: 16px;
  }
  .field {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 6px;
  }
  .coherence-options {
    display: grid;
    align-content: start;
    gap: 16px;
  }
  .switch-field-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 16px;
    min-height: 48px;
  }
  .field-label {
    font-size: var(--ha-font-size-m, 14px);
    font-weight: var(--ha-font-weight-normal, 400);
  }
  [data-duration-value] {
    min-width: 0;
  }
  ha-input, ha-select, ha-selector {
    display: block;
    width: 100%;
    font-weight: var(--ha-font-weight-normal, 400);
  }
  ha-input {
    --ha-input-padding-bottom: 0;
  }
  ha-input > [slot="end"] {
    padding-inline-start: var(--ha-space-2, 8px);
    color: var(--secondary-text-color, #727272);
    white-space: nowrap;
  }
  small {
    display: block;
    margin-top: 8px;
    color: var(--secondary-text-color, #727272);
    font-weight: var(--ha-font-weight-normal, 400);
  }
  .pack-map-list {
    display: grid;
    gap: 10px;
    width: 100%;
    margin-top: 16px;
  }
  .pack-map-heading {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    width: 100%;
    padding: 4px 0 16px;
    border-bottom: 1px solid var(--divider-color, #ddd);
  }
  .pack-map-heading .field-label {
    display: block;
    font-size: var(--ha-font-size-l, 16px);
    font-weight: var(--ha-font-weight-medium, 500);
  }
  .pack-map-heading small {
    max-width: none;
    line-height: 1.45;
  }
  .pack-map-empty {
    padding-block: 32px;
  }
  .pack-map-row {
    display: grid;
    grid-template-columns: minmax(180px, 1fr) minmax(120px, 180px) auto;
    gap: 10px;
    width: 100%;
    align-items: start;
  }
  .pack-map-row > ha-button {
    margin-top: 8px;
  }
  .battery-threshold-row {
    grid-template-columns: minmax(0, 1fr) 100px auto;
    align-items: start;
  }
  .pack-number-row > ha-selector,
  .pack-number-row > ha-input {
    min-width: 0;
  }
  .pack-number-row {
    grid-template-columns: minmax(0, 1fr) 100px auto;
    align-items: start;
  }
  .pack-number-row ha-input::part(wa-hint),
  .pack-settings-row ha-input::part(wa-hint) {
    min-height: 0;
  }
  .configuration-remove {
    --ha-icon-button-size: 48px;
    color: var(--error-color);
  }
  .pack-number-row > .configuration-remove {
    align-self: start;
    margin: 4px 0 0;
  }
  .delay-row > .configuration-remove {
    align-self: end;
    margin-bottom: 4px;
    color: var(--error-color);
  }
  .pack-settings-row {
    grid-template-columns: minmax(0, 1fr) auto auto;
    container-type: inline-size;
    padding: 12px;
    box-sizing: border-box;
    border: 1px solid var(--divider-color, #ddd);
    border-radius: var(--ha-border-radius-lg, 12px);
  }
  .pack-settings-row > .pack-target-field {
    grid-column: 1;
    grid-row: 1;
  }
  .pack-setting-toggle {
    grid-column: 2;
    grid-row: 1;
    align-self: end;
    margin-bottom: 14px;
  }
  .pack-settings-values {
    display: grid;
    grid-column: 1;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
    gap: 10px;
  }
  .pack-settings-row > .configuration-remove {
    grid-column: 3;
    grid-row: 1;
    align-self: end;
    margin-bottom: 4px;
  }
  .pack-settings-row > .pack-settings-values {
    grid-column: 1 / -1;
    grid-template-columns: minmax(0, 1fr);
  }
  @container (min-width: 420px) {
    .pack-settings-row > .pack-settings-values {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .pack-settings-row .pack-setting-field > .field-label {
      min-height: 2.6em;
    }
  }
  .pack-configuration[hidden],
  .pack-settings-values[hidden] {
    display: none;
  }
  .pack-target-field,
  .pack-setting-field {
    display: grid;
    gap: 6px;
    min-width: 0;
  }
  .pack-setting-field {
    display: flex;
    flex-direction: column;
    align-items: stretch;
  }
  .pack-setting-field .field-label {
    line-height: 1.3;
  }
  .pack-settings-row .pack-setting-field > ha-input {
    width: 188px;
    max-width: 100%;
  }
  .pack-source-list {
    display: grid;
    gap: 12px;
    width: 100%;
    margin-top: 16px;
  }
  .pack-source-row {
    display: grid;
    gap: 12px;
    padding: 12px;
    border: 1px solid var(--divider-color, #ddd);
    border-radius: 12px;
  }
  .fields.automatic-configuration-fields {
    gap: 16px;
  }
  .automatic-configuration-fields .full {
    margin-top: 0;
  }
  .automatic-pack-help {
    border-top: 1px solid var(--divider-color);
    padding-top: 12px;
  }
  .automatic-pack-help h3 {
    margin: 0;
  }
  .automatic-pack-help ul {
    margin: 6px 0 0;
    padding-inline-start: 18px;
    color: var(--secondary-text-color);
    font-size: var(--ha-font-size-s, 12px);
    line-height: 1.5;
  }
  .automatic-pack-settings,
  .automatic-exception .pack-settings-values {
    display: grid;
    width: 100%;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
    gap: 12px 16px;
    align-items: start;
  }
  .automatic-exception .pack-settings-values {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: center;
  }
  .automatic-pack-settings > .pack-setting-field:has([data-setting-id="delay"]),
  .automatic-pack-settings > .pack-setting-field:only-of-type,
  .automatic-pack-settings > ha-switch {
    grid-column: 1 / -1;
  }
  .automatic-pack-settings > .pack-setting-field:has([data-setting-id="delay"]) > .field-label {
    min-height: 0;
  }
  .automatic-pack-settings > ha-switch::part(base) {
    width: 100%;
    height: auto;
    min-height: 48px;
    flex-direction: row-reverse;
    gap: 16px;
  }
  .automatic-pack-settings > ha-switch::part(label) {
    color: var(--primary-text-color);
    flex: 1;
    min-width: 0;
    margin: 0;
  }
  .automatic-pack-settings > ha-switch .field {
    line-height: 1.4;
    gap: 4px;
  }
  .automatic-pack-settings > ha-switch small {
    margin-top: 0;
  }
  .pack-setting-field:has([disabled]) {
    opacity: .6;
  }
  .automatic-pack-settings > .pack-setting-field:not(:only-of-type) > .field-label,
  .automatic-exception .pack-setting-field > .field-label {
    min-height: 2.6em;
    display: flex;
    align-items: end;
  }
  .pack-map-field > .configuration-section-heading { align-items: center; }
  .pack-map-row.automatic-exception {
    display: block;
    padding: 0;
    width: 100%;
    border: 1px solid var(--divider-color);
    border-radius: 8px;
    box-sizing: border-box;
  }
  .automatic-exception > ha-expansion-panel {
    --ha-card-border-radius: 8px;
  }
  .automatic-exception > ha-expansion-panel::part(summary) {
    min-width: 0;
    background: var(--card-background-color);
    border-radius: inherit;
  }
  .automatic-exception-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    margin-inline-start: 8px;
  }
  .automatic-exception-actions .configuration-remove { margin: 0; }
  .automatic-exception-content {
    display: grid;
    gap: 8px;
    padding: 0 12px 12px;
  }
  .automatic-exception .pack-settings-values[hidden] { display: none; }
  .automatic-exception .pack-setting-field > .field-label { min-height: 0; }
  .automatic-exception-target {
    display: flex;
    width: 100%;
    align-items: center;
    gap: 8px;
  }
  .automatic-exception-target ha-selector { flex: 1; min-width: 0; }
  .automatic-exception .pack-setting-field { min-width: 0; }
`;
