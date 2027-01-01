export const responsiveStyles = `
  @container (min-width: 496px) {
    .analysis-measure { grid-template-columns: minmax(282px, 1fr) minmax(0, 1fr); }
  }
  @container (max-width: 495px) {
    .test-summary, .test-heading, .test-variation { gap: 8px; }
    .test-summary > ha-icon { padding: 8px; }
    .test-summary strong { font-size: var(--ha-font-size-m, 14px); }
    .test-message { margin-inline-start: 0; }
    .test-variation > div { padding: 8px; }
    .test-entity { --expansion-panel-summary-padding: 0 8px; }
    .test-section .alert-details-item {
      grid-template-columns: minmax(0, 1fr);
      gap: 2px;
    }
    .test-section .alert-details-item dd { text-align: start; }
    .analysis-summary > div, .analysis-coverage-heading > div {
      flex-direction: column;
      align-items: flex-start;
      gap: 2px;
    }
    .analysis-summary span ha-icon { display: none; }
    .analysis-legend { justify-content: flex-start; }
    .analysis-summary + .rule-test-entities .rule-test-entity-header {
      grid-template-columns: auto minmax(0, 1fr);
      gap: 2px 8px;
      padding-block: 6px;
    }
    .analysis-summary + .rule-test-entities .rule-test-entity-header ha-icon { grid-row: span 2; }
    .analysis-reading { padding: 12px; }
    .analysis-value { font-size: 23px; }
    .analysis-episode-line {
      grid-template-columns: minmax(0, 1.22fr) minmax(0, .8fr) minmax(100px, 1.32fr);
      gap: 0 5px;
      min-height: 48px;
      font-size: var(--ha-font-size-s, 13px);
    }
    .analysis-columns { min-height: 44px; }
    .analysis-columns ha-button { --ha-button-height: 44px; }
    /* Fit the sort arrow in the space reserved for the row chevrons. */
    .analysis-episodes:has(.analysis-episode ha-expansion-panel) .analysis-columns ha-button:last-child[aria-pressed="true"] {
      margin-inline-end: -18px;
    }
    .analysis-columns > span { display: none; }
    .analysis-episode-line > small {
      grid-column: 1;
      grid-row: 2;
      font-size: var(--ha-font-size-xs, 12px);
    }
    .analysis-episode-line > span:nth-child(3), .analysis-episode-line > strong { grid-row: 1 / 3; }
    .analysis-episode-line > span:nth-child(3) { grid-column: 2; }
    .analysis-episode-line > strong { grid-column: 3; }
    .analysis-grid { gap: 10px; }
    .analysis-measure > .analysis-metric,
    .analysis-detection:has([data-delta-direction]) > .field { grid-column: 1 / -1; }
    .analysis-measure > .analysis-window:last-child { grid-column: 1 / -1; }
    .analysis-measure > .analysis-target:last-child { grid-column: auto; }
    .rule-editor-form .rule-editor-section, .rule-information { padding-inline: 16px; }
    .fields.rule-condition-fields { gap: 10px; }
    .rule-preview { padding: 11px 12px; gap: 10px; }
    .rule-condition-heading ha-button { max-width: 100%; }
  }
  @container (max-width: 350px) {
    .analysis-episode-line { padding-inline: 4px; font-size: 12px; }
    .analysis-episodes:has(.analysis-episode ha-expansion-panel) .analysis-columns { padding-inline-end: 36px; }
    .analysis-ticks { font-size: 13px; }
    .analysis-ticks small { font-size: 12px; }
    .fields.rule-condition-fields, .analysis-grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  @container (max-width: 440px) {
    .analysis-detection:has(.analysis-reference_mode) > .field,
    .analysis-detection:has(> .duration-field) > .field {
      grid-column: 1 / -1;
    }
    .sequence-comparison, .sequence-timing, .sequence-duration-bounds {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  :host([narrow]) .table-page-top {
    padding: 12px 12px 0;
  }
  :host([narrow]) .table-page-top .summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    margin-bottom: 8px;
  }
  :host([narrow]) .summary ha-card {
    padding: 12px;
  }
  :host([narrow]) .summary strong {
    font-size: 24px;
  }
  :host([narrow]) .history-panel { padding: 12px; }
  :host([narrow]) .history-header h2 {
    font-size: var(--ha-font-size-l, 18px);
    margin-bottom: 0;
  }

  :host([narrow]) .history-panel .history-header {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }

  :host([narrow]) .coherence-stats {
    gap: 4px 12px;
    margin-top: 8px;
  }
  :host([narrow]) .history-panel .history-page-actions {
    display: flex;
    flex-wrap: wrap;
    width: 100%;
    gap: 8px;
  }
  :host([narrow]) .history-panel .history-page-actions ha-button {
    flex: 1 1 auto;
    min-width: 0;
    width: auto;
  }
  :host([narrow]) .history-panel .history-page-actions ha-button::part(base) {
    padding-inline: 8px;
    height: auto;
    min-height: 40px;
  }
  :host([narrow]) .history-panel .history-page-actions ha-button::part(label) {
    white-space: normal;
  }

  /* Anchor HA's fixed mobile shell to the viewport, regardless of any
   * toolbar offset in the parent. HA owns the tab height and safe area. */
  #panel-shell[narrow] { inset-block-end: 0; }

  /* The native bottom sheet is selected from Home Assistant's narrow state,
   * which becomes active before this panel's small-screen media query. Keep
   * these overrides tied to the component so the desktop drawer cannot remain
   * visible inside it at intermediate widths. */
  .side-drawer-bottom-sheet {
    position: fixed;
    z-index: 6;
    inset: 0;
    width: 100%;
    height: 100%;
    --side-drawer-mobile-border-radius: var(
      --ha-dialog-border-radius,
      var(--ha-border-radius-2xl, 14px)
    );
    --ha-bottom-sheet-border-radius: var(--side-drawer-mobile-border-radius);
    --ha-bottom-sheet-surface-background: var(--card-background-color);
  }
  ha-resizable-bottom-sheet.side-drawer-bottom-sheet {
    --ha-bottom-sheet-border-width: 2px;
    --ha-bottom-sheet-border-style: solid;
    --ha-bottom-sheet-border-color: var(--primary-color);
  }
  ha-snap-bottom-sheet.side-drawer-bottom-sheet {
    --ha-bottom-sheet-handle-padding: 0px;
  }
  ha-snap-bottom-sheet.side-drawer-bottom-sheet ha-card.side-drawer {
    box-sizing: border-box;
    padding-block-start: 20px;
  }
  .side-drawer-bottom-sheet ha-card.side-drawer {
    position: static;
    width: 100%;
    height: 100%;
    max-width: none;
    border-width: 0;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    --ha-card-border-radius: var(--side-drawer-mobile-border-radius);
    border-start-start-radius: var(--side-drawer-mobile-border-radius);
    border-start-end-radius: var(--side-drawer-mobile-border-radius);
    border-end-start-radius: 0;
    border-end-end-radius: 0;
  }
  .side-drawer-bottom-sheet .side-drawer-form {
    min-height: 0;
  }
  .side-drawer-bottom-sheet .side-drawer-section:has(.automatic-pack-settings > ha-switch) {
    padding-block: 8px;
  }
  .side-drawer-bottom-sheet .automatic-configuration-fields:has(.automatic-pack-settings > ha-switch),
  .side-drawer-bottom-sheet .automatic-pack-settings:has(> ha-switch) {
    row-gap: 8px;
  }
  :host([narrow]) .rule-editor-drawer ha-dialog-header,
  :host([narrow]) .configuration-drawer ha-dialog-header {
    --ha-dialog-header-white-space: normal;
    --ha-dialog-header-title-height: auto;
  }
  .side-drawer-bottom-sheet .rule-editor-resize {
    display: none;
  }
  .side-drawer-bottom-sheet .side-drawer-actions {
    flex-wrap: wrap;
  }
  .side-drawer-bottom-sheet .side-drawer-actions .action-spacer {
    display: none;
  }
  /* Keep the drawer usable if Home Assistant's lazy component cannot load. */
  :host([narrow]) .side-drawer-backdrop + ha-card.side-drawer {
    inset: auto 0 0;
    width: 100%;
    max-width: none;
    height: 70vh;
    height: 70dvh;
    border-width: 0;
    border-end-start-radius: 0;
    border-end-end-radius: 0;
  }
  :host([narrow]) .rule-editor-resize {
    display: none;
  }

  @container (max-width: 48em) {
    .selection-actions {
      gap: var(--ha-space-1, 4px);
    }
    .selection-actions ha-button::part(start),
    .selection-actions ha-button > [slot="start"] { margin: 0; padding: 0; display: inline-flex; align-items: center; justify-content: center; }
    .selection-actions ha-button::part(base) {
      width: 40px;
      padding: 0;
      gap: 0;
      justify-content: center;
    }
    .selection-actions ha-icon {
      margin-inline-end: 0;
    }
    /* Keep the translated action and its count available to screen readers. */
    .selection-actions ha-button::part(label) {
      position: absolute;
      clip-path: inset(50%);
      width: 1px;
      height: 1px;
      overflow: hidden;
    }
  }

  @container (max-width: 375px) {
    .alert-details-summary { padding-inline: 12px; }
    .alert-details-summary .am-row { gap: 8px; }
    .alert-details-summary .am-symbol { width: 36px; height: 36px; }
    .alert-details-summary .am-signature { width: 19%; }
    .alert-details-shortcuts a { flex-direction: column; gap: 4px; min-height: 52px; font-size: var(--ha-font-size-s, 13px); }
    .alert-details-technical .alert-details-grid { grid-template-columns: minmax(0, 1fr); }
    .alert-details-sequence-step { padding-inline-start: 42px; }
  }

  /* Medium screens */
  @media (max-width: 1000px) {
    .summary {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .side-drawer-backdrop {
      display: block;
      position: fixed;
      z-index: 5;
      inset: var(--header-height, 56px) 0 0;
      background: rgba(0, 0, 0, .32);
    }
  }

  @container notification-section (max-width: 500px) {
    .notification-exceptions-header {
      align-items: stretch;
      flex-direction: column;
    }
    .notification-policy-card {
      grid-template-columns: minmax(0, 1fr);
    }
    .notification-policy-switches {
      padding-inline-end: 0;
      padding-block-end: 8px;
      border-inline-end: 0;
      border-block-end: 1px solid var(--divider-color, #ddd);
    }
  }

  @container settings-header (max-width: 355px) {
    .co-editor ha-dialog-header [slot="title"] { font-size: var(--ha-font-size-m, 16px); }
  }
  @container settings-header (max-width: 440px) {
    .configuration-drawer ha-button[slot="actionItems"]::part(start),
    .configuration-drawer ha-button[slot="actionItems"] > [slot="start"] { margin: 0; padding: 0; display: inline-flex; align-items: center; justify-content: center; }
    .configuration-drawer ha-button[slot="actionItems"]:has(> [slot="start"])::part(base) {
      width: 40px;
      height: 40px;
      padding: 0;
      gap: 0;
      justify-content: center;
    }
    .configuration-drawer ha-button[slot="actionItems"]:has(> [slot="start"])::part(label) { display: none; }
  }

  @container (max-width: 740px) {
    .settings-columns, .settings-secondary { display: block; margin-top: 10px; }
    .settings-page[data-section="automatic"] .settings-secondary,
    .settings-page:not([data-section="automatic"]) [data-settings-section="automatic"],
    .settings-page:not([data-section="notifications"]) [data-settings-section="notifications"],
    .settings-page:not([data-section="maintenance"]) [data-settings-section="maintenance"],
    .settings-page .settings-heading:not(:has(ha-icon-button)) { display: none; }
    .settings-tabs {
      display: grid;
      grid-template-columns: .8fr 1.2fr 1.1fr;
      background: var(--card-background-color);
      margin-top: 12px;
      padding: 3px;
      border-radius: 16px;
    }
    .settings-tabs ha-button { min-width: 0; }
    .settings-tabs ha-button::part(base) {
      border-radius: 13px;
      padding-inline: 2px;
      min-height: 42px;
      color: var(--secondary-text-color);
      font-size: var(--ha-font-size-s, 12px);
      white-space: normal;
    }
    .am-activity.settings-page .settings-list { padding-inline: 9px; }
    .settings-page .am-symbol { width: 32px; height: 32px; }
    .settings-page .am-primary strong { font-size: var(--ha-font-size-l, 16px); }
    .settings-item, .automatic-pack-row { gap: 7px; }
    .settings-page .settings-item { padding-inline: 1px; }
    .am-activity .am-banner { grid-template-columns: minmax(0, 1fr) auto; gap: 4px; padding: 12px; }
    .am-banner .am-signature { grid-column: 1/-1; grid-row: 2; height: 22px; transform: scale(.8,.62); }
    .am-banner .am-primary { min-height: 52px; gap: 8px; }
    .am-banner ha-button { grid-column: 2; grid-row: 1; }
    .am-banner ha-button::part(start),
    .am-banner ha-button > [slot="start"] { margin: 0; padding: 0; display: inline-flex; align-items: center; justify-content: center; }
    .am-banner ha-button::part(base) { width: 42px; height: 42px; padding: 0; gap: 0; justify-content: center; }
    .am-banner ha-button::part(label) { display: none; }
    .am-rules .rule-main { grid-template-columns: auto minmax(0, 1fr); gap: 4px 10px; padding: 12px; }
    .rule-main .am-symbol { align-self: start; }
    .rule-comparison, .rule-delay { grid-column: 2; font-size: var(--ha-font-size-s, 13px); }
    .rule-item { gap: 2px; padding-inline-end: 2px; }
    .am-rules .am-list-tools { margin: 12px 0 4px; gap: 4px; }
    .am-rules .rule-group-heading { margin-top: 4px; }
    .co-top { grid-template-columns: minmax(0, 1fr) auto; gap: 4px; padding-block: 10px; }
    .co-top .am-signature { grid-column: 1/-1; grid-row: 2; height: 22px; transform: scale(.8,.62); }
    .am-coherence .co-review { grid-template-columns: auto minmax(0,1fr) auto auto; gap: 3px 10px; }
    .co-review .am-symbol, .co-review .co-link, .co-review > ha-icon { grid-row: 1/3; }
    .co-review .co-link { grid-column: 3; }
    .co-review > ha-icon { grid-column: 4; }
    .co-review > small { grid-column: 2; text-align: start; }
  }
  @container (max-width: 560px) {
    .am-coherence .co-banner { padding-inline: 10px; }
    .co-top .co-heading { gap: 9px; }
    .co-top .co-heading strong { font-size: var(--ha-font-size-l, 16px); }
    .co-top .am-symbol { width: 34px; height: 34px; }
    .co-toolbar [role="button"], .co-review .co-link, .co-links ha-icon { display: none; }
    .co-links ha-button::part(base) { font-size: var(--ha-font-size-s, 13px); padding-inline: 2px; }
    .co-top:has(ha-button) { grid-template-columns: 1fr; }
    .co-top:has(ha-button) .co-toolbar { justify-content: center; }
    .co-section { gap: 8px; flex-wrap: wrap; }
    .am-coherence .am-cards { grid-template-columns: 1fr; }
    .am-coherence .co-review { grid-template-columns: auto minmax(0, 1fr) auto; }
    .co-review > ha-icon { grid-column: 3; }
    .co-recent { flex-wrap: wrap; }
    .co-recent small { width: 100%; padding-inline-start: 32px; }
  }

  @container (max-width: 720px) {
    .am-cards { grid-template-columns: minmax(0, 1fr); }
    .am-activity .am-live { grid-template-columns: repeat(2, minmax(0, 1fr)); padding: 0; }
    .am-primary { grid-row: 1; grid-column: 1 / -1; padding-inline-end: 30%; }
    .am-live .am-signature { grid-row: 1; grid-column: 2; justify-self: end; width: min(53%, 156px); margin-inline-end: 12px; pointer-events: none; }
    .am-activity .am-count { border-radius: 0; border-top: 1px solid var(--am-line); min-height: 46px; gap: 5px; padding: 5px; }
    .am-count.pending::before { display: none; }
    .am-count span { display: flex; align-items: center; gap: 6px; }
    .am-count span > small { margin-top: 0; }
    .am-count ha-icon { background: none; width: auto; height: auto; }
    .am-activity .am-count strong { font-size: var(--ha-font-size-m, 14px); }
    .am-activity .am-entry { grid-template-columns: auto 1fr auto auto; gap: 5px 8px; padding-block: 12px; }
    .am-entry .am-symbol { grid-area: 1 / 1 / 3 / 2; }
    .am-entry .am-identity { grid-area: 1 / 2 / 2 / 4; }
    .am-entry > ha-icon { grid-area: 1 / 4; }
    .am-entry .am-time { grid-area: 2 / 2; }
    .am-entry .am-duration { grid-area: 2 / 3 / 3 / 5; justify-self: end; }
    .am-entry .am-badge { grid-area: 3 / 2 / 4 / 5; background: none; padding: 0; }
    .am-activity .am-analysis { padding: 12px; }
    .am-analysis .am-row { flex-wrap: wrap; }
    .am-analysis .am-identity { min-width: 120px; }
  }
  @container (max-width: 675px) {
    .am-period { padding: 0 0 5px; }
    .am-list-tools { margin: 10px 0; }
    .am-search { flex-basis: 100%; gap: 5px; --toolbar-height: 42px; }
    #activity-filter ha-button::part(base) { font-size: 16px; gap: 1px; }
    .am-range { --am-period-width: 44px; gap: 0; }
    .am-range ha-button::part(base) { min-height: 33px; font-size: 12px; }
  }
  @container (max-width: 680px) {
    .history-statistics-toolbar { margin-bottom: 8px; gap: 4px; }
    .am-range.history-statistics-period { --am-period-width: 72px; }
    .am-activity .history-statistics-banner {
      grid-template-columns: minmax(0, 1fr);
      padding: 0 15px;
      background-image: radial-gradient(ellipse 70% 85% at 82% 18%, var(--am-soft), transparent);
    }
    .history-total { padding-block: 10px; }
    .history-total .am-signature { margin-inline-end: 4px; }
    .history-statistics-banner > dl { border-top: 1px solid var(--am-line); padding-block: 10px 12px; }
    .history-statistics-banner > dl > div:first-child { border: 0; }
    .history-statistics-banner > dl dd { font-size: 20px; }
    .history-statistics-banner > dl dt { font-size: 12px; }
    .am-activity .history-statistics-ranking { margin-top: 13px; padding: 12px 15px; }
    [data-history-statistics-leaders] { grid-template-columns: minmax(0, 1fr); gap: 0; }
    .history-statistics-ranking:not([data-kind="profile"]) .history-ranking-switch {
      display: grid;
      --am-period-count: 2;
      --am-period-width: minmax(0, 1fr);
      margin: 12px 0 5px;
    }
    .history-ranking-switch ha-button::part(base), .history-statistics-period ha-button::part(base) {
      min-height: 33px;
      font-size: 13px;
      gap: 4px;
    }
    .history-ranking-switch ha-icon { --mdc-icon-size: 17px; }
    [data-ranking] ha-button::part(base) { padding-block: 4px; }
    .history-statistics-ranking:not([data-kind="profile"]) h3,
    .history-statistics-ranking[data-metric="occurrences"] [data-ranking="total_duration_seconds"],
    .history-statistics-ranking[data-metric="total_duration_seconds"]:not([data-kind="profile"]) [data-ranking="occurrences"] {
      display: none;
    }
  }
  @container (max-width: 346px) {
    .history-statistics-toolbar h2 { font-size: 16px; gap: 0; }
    .am-range.history-statistics-period { --am-period-width: 62px; }
    .am-activity .history-statistics-ranking { padding-inline: 10px; }
    .history-ranking-switch ha-icon { display: none; }
    .history-ranking-switch ha-button::part(base), .history-statistics-period ha-button::part(base) { font-size: 12px; }
    [data-ranking] ha-button::part(label) { gap: 7px; font-size: 13px; }
    #history-statistics-kind ha-button::part(base) { padding-inline: 6px; font-size: 13px; }
  }
  @container (max-width: 445px) {
    .am-activity .am-card, .am-activity .am-journal { padding-inline: 12px; }
    .am-activity .am-card { padding-top: 12px; }
    .am-activity .am-row { gap: 7px; }
    .am-activity .am-primary strong, .am-activity .am-analysis strong { font-size: var(--ha-font-size-l, 16px); }
    .am-activity .am-card .am-identity strong { font-size: var(--signature-name-font-size, var(--ha-font-size-m, 14px)); }
    .am-activity .am-symbol { width: 35px; height: 35px; }
    .am-card .am-badge { padding: 4px 6px; }
    .am-value strong { font-size: var(--ha-font-size-xl, 20px); }
    .am-activity .am-cards { gap: 10px; }
    .am-activity .am-wave { height: 104px; }
    .am-activity .am-axis span:nth-child(2) { display: none; }
    .am-activity .am-peak { margin-inline-start: auto; }
    .am-activity .am-peak::part(base) { min-height: 36px; }
  }
  @container (max-width: 350px) {
    #activity-filter ha-button::part(base) { font-size: 14px; }
  }
  /* Small screens */
  @media (max-width: 700px) {
    .rule-test-result:has(.analysis-summary, .test-summary) { padding: 12px; }
    main {
      padding: 12px;
    }
    .summary ha-card {
      padding: 12px;
    }
    .summary strong {
      font-size: 24px;
    }
    .fields, .settings-grid {
      grid-template-columns: 1fr;
    }
    .settings-wide {
      grid-column: auto;
    }
    .panel {
      padding: 15px;
    }
    .history-panel {
      padding: 15px;
    }
    .history-header {
      align-items: stretch;
      flex-direction: column;
    }
    .history-header ha-button {
      width: 100%;
    }
    .deleted-entity-row {
      grid-template-columns: 1fr;
    }
    .deleted-entity-metadata {
      align-items: flex-start;
      text-align: start;
    }
    .actions ha-button {
      width: 100%;
    }
    .rule-editor-actions ha-button {
      width: auto;
      flex: 1;
    }
    .ignored-reference-add {
      align-items: stretch;
      flex-direction: column;
    }
    .ignored-reference-add ha-input {
      flex: none;
      max-width: none;
      width: 100%;
    }
    .ignored-reference-add ha-button {
      width: 100%;
    }
    .ignored-reference-add ha-button::part(base) {
      min-height: 40px;
    }
    .config-backup-row {
      grid-template-columns: 1fr;
      padding: 12px 0;
    }
    .config-backup-actions {
      justify-content: flex-start;
    }
    .config-backup-actions ha-button {
      width: auto;
    }
    .configuration-drawer .pack-map-heading .field-label {
      display: none;
    }
    .pack-number-row {
      padding: 12px;
      box-sizing: border-box;
      border: 1px solid var(--divider-color);
      border-radius: var(--ha-border-radius-lg, 12px);
    }
    .pack-map-row.pack-number-row {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .pack-number-row > ha-selector {
      grid-column: 1 / -1;
    }
    .delay-row {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .automatic-exception .pack-settings-values,
    .pack-settings-values {
      grid-template-columns: minmax(0, 1fr);
    }
    .pack-settings-row {
      padding-inline: 8px;
    }
    .pack-settings-row > .pack-target-field {
      grid-column: 1;
    }
    .pack-settings-row > .pack-setting-toggle {
      grid-column: 2;
      grid-row: 1;
      align-self: end;
      margin: 0 0 14px;
    }
    .pack-settings-row > .configuration-remove {
      grid-column: 3;
      grid-row: 1;
      align-self: end;
      margin: 0 0 4px;
    }
    .pack-settings-row > .pack-settings-values {
      grid-row: 2;
    }
    .pack-settings-row > .pack-settings-values:not([hidden]) {
      display: flex;
      flex-wrap: wrap;
      gap: 10px 4px;
    }
    .pack-settings-row .pack-setting-field {
      flex: 0 0 auto;
      width: max-content;
    }
    .pack-settings-row .pack-setting-field > .field-label {
      min-height: 0;
    }
    .pack-settings-row .pack-setting-field:not(.pack-duration-setting) > .field-label {
      white-space: nowrap;
    }
    .pack-settings-row .pack-setting-field > ha-input {
      /* Size the column from its label, then stretch the input to fit. */
      width: 0;
      min-width: 100%;
    }
    .pack-settings-row .pack-duration-setting {
      width: 188px;
    }
    .table-page-top {
      padding: 12px 12px 0;
    }
    hass-tabs-subpage-data-table {
      --data-table-row-height: 72px;
    }
    .alert-details-occurrences {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .alert-details-list {
      width: 100%;
      min-width: 0;
    }
    .alert-details-item {
      grid-template-columns: minmax(90px, .7fr) minmax(0, 1.3fr);
      gap: var(--ha-space-3, 12px);
      padding: 7px var(--ha-space-3, 12px);
    }
    .alert-details-section-title {
      padding-inline: 12px;
    }
    .alert-details-grid {
      gap: 12px 16px;
      padding: 12px;
    }
    .alert-details-notification {
      display: block;
      padding: 8px 12px 12px;
    }
    .alert-details-notification .alert-details-item {
      display: grid;
      grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr);
      gap: 12px;
      margin-top: 6px;
    }
    .alert-details-notification .alert-details-item:first-child {
      grid-template-columns: minmax(0, 1fr) auto;
      margin-top: 0;
    }
    .alert-details-notification dd {
      text-align: end;
    }
    .rule-editor-resize {
      display: none;
    }
    .rule-section-heading, .rule-value-footer {
      align-items: stretch;
      flex-direction: column;
    }
    .configuration-section-heading {
      align-items: center;
    }
    .rule-value-row {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .side-drawer-actions {
      flex-wrap: wrap;
    }
    .side-drawer-actions .action-spacer {
      display: none;
    }
  }

`;

// Applied inside the native components' shadow roots by the shared table layout.
export const mobileTablePageStyles = `
  .selection-bar {
    container-type: inline-size;
  }
  @media (max-width: 520px) {
    :host([narrow]) .selection-bar {
      padding: 0 4px;
    }
    :host([narrow]) .selection-controls {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 0;
      align-items: center;
    }
    :host([narrow]) .selection-controls > ha-icon-button {
      grid-row: span 2;
    }
    :host([narrow]) .selection-controls p {
      margin: 0;
      text-align: center;
      font-size: var(--ha-font-size-s, 12px);
      line-height: 1;
    }
  }
  :host([narrow]) ha-data-table {
    height: auto;
    --data-table-row-height: 72px;
  }
`;

export const mobileDataTableStyles = `
  :host([narrow]) .mdc-data-table {
    height: auto;
    overflow: visible;
  }
  :host([narrow]) .mdc-data-table__table.auto-height {
    height: calc(var(--alert-manager-table-rows, 1) * var(--data-table-row-height, 72px) + 56px) !important;
  }
  :host([narrow]) .scroller {
    overflow: visible !important;
    overscroll-behavior: auto;
  }
`;
