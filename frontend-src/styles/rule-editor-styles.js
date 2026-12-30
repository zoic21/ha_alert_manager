export const ruleEditorStyles = `

  [data-rule-condition-section] { container-type: inline-size; }
  .sequence-editor {
    display: grid;
    gap: 12px;
    min-width: 0;
    container-type: inline-size;
  }
  .sequence-help { margin: 0; color: var(--secondary-text-color); }
  .sequence-step {
    min-width: 0;
    --expansion-panel-content-padding: 0;
    border: 1px solid var(--divider-color);
    border-radius: var(--ha-border-radius-m, 8px);
  }
  .sequence-step::part(summary) { background: var(--card-background-color); }
  .sequence-step-summary[hidden] { display: none; }
  .sequence-step-content { padding: 12px; }
  .sequence-step-list { display: grid; gap: 12px; min-width: 0; }
  .sequence-step-header { display: flex; align-items: center; min-width: 0; padding-block: 8px; }
  .sequence-step-heading-text { min-width: 0; }
  .sequence-step-disabled .sequence-step-heading-text { color: var(--secondary-text-color); }
  .sequence-step-reorder { flex: none; cursor: grab; touch-action: none; --mdc-icon-button-size: 32px; }
  .sequence-step-reorder:active { cursor: grabbing; }
  .sequence-step-summary { display: block; color: var(--secondary-text-color); overflow-wrap: anywhere; }
  .sequence-step-heading, .sequence-step-actions {
    display: flex;
    align-items: center;
  }
  .sequence-step-heading { justify-content: space-between; gap: 8px; margin-bottom: 12px; }
  .sequence-step-heading h4 { margin: 0; font-size: 14px; font-weight: 500; }
  .sequence-step-actions { flex-shrink: 0; gap: 8px; }
  .sequence-step-actions ha-icon-button { --mdc-icon-button-size: 36px; }
  .sequence-comparison, .sequence-timing, .sequence-duration-bounds {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 12px;
    align-items: start;
  }
  .sequence-values { margin: 0; min-width: 0; }
  .sequence-values .field { min-width: 0; }
  .sequence-timing, .sequence-duration-bounds { margin-top: 12px; }
  .sequence-timing-help { display: block; margin-top: 8px; color: var(--secondary-text-color); }
  .sequence-step .field-label { min-height: 20px; }
  .sequence-step .rule-value-footer { flex-wrap: wrap; gap: 4px; }
  .sequence-step .rule-value-footer small { flex: 1 1 120px; }

  /* Rule editor */
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
  }
  /* Custom rules */
  .am-activity.am-rules { --symbol: var(--primary-color); }
  .am-rules .rules-banner {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(90px, .75fr) minmax(max-content, 1fr);
    gap: 12px;
    align-items: center;
    padding: 14px 20px;
    background-image: radial-gradient(ellipse 75% 180% at 24% 26%, color-mix(in srgb, var(--symbol) 11%, transparent), transparent);
  }
  .rules-banner .am-primary { padding: 0; gap: 12px; }
  .rules-banner .am-symbol { width: 46px; height: 46px; }
  .rules-banner ha-button { justify-self: end; }
  .rule-organize, .rule-sort, .rule-group-heading > span, .rule-item, .rule-tags {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .rule-organize { margin-inline-start: auto; }
  #rule-grouping ha-button::part(base) { font-weight: 600; color: var(--primary-text-color); font-size: var(--ha-font-size-l, 16px); }
  .am-rules .rule-group-heading { margin: 8px 0 4px; }
  .rule-group-heading > span { width: fit-content; overflow-wrap: anywhere; min-height: 40px; padding: 4px 8px 4px 2px; }
  .rule-count {
    color: var(--secondary-text-color);
    font-size: var(--ha-font-size-s, 13px);
    border-radius: 8px;
    background: color-mix(in srgb, var(--primary-text-color) 8%, transparent);
    padding: 2px 7px;
  }
  .am-rules .rule-items { padding: 0; }
  .rule-item { padding-inline-end: 8px; }
  .rule-item + .rule-item { border-top: 1px solid var(--divider-color); }
  .rule-item.is-editing { background: color-mix(in srgb, var(--primary-color) 10%, transparent); }
  .am-rules .rule-main {
    display: grid;
    align-items: center;
    flex: 1;
    grid-template-columns: auto minmax(0, 1.3fr) minmax(0, 1fr) minmax(92px, .35fr);
    gap: 12px;
    min-width: 0;
    min-height: 70px;
    padding: 10px 16px;
    border-radius: 0;
    overflow-wrap: anywhere;
  }
  .am-rules [role="button"]:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .rule-main .am-identity small { margin-top: 2px; }
  .rule-main .am-symbol { width: 36px; height: 36px; border-radius: 12px; }
  .rule-item.is-disabled { --symbol: var(--secondary-text-color); color: var(--secondary-text-color); }
  .rule-main small.rule-delay { display: flex; align-items: center; gap: 5px; }
  .rule-delay ha-icon { --mdc-icon-size: 16px; }
  .rule-tags { margin-top: 4px; gap: 4px; flex-wrap: wrap; }
  .rule-tags ha-label { max-width: 100%; }
  .rule-tags ha-label:not(:defined) { font-size: var(--ha-font-size-xs, 12px); color: var(--secondary-text-color); }

  ha-card.side-drawer {
    position: fixed;
    /* Override ha-card's 300ms transition so resizing follows the pointer. */
    transition: none;
    z-index: 6;
    inset-block-start: calc(var(--header-height, 56px) + 16px);
    inset-block-end: 16px;
    inset-inline-end: 24px;
    width: var(--side-drawer-width, 560px);
    max-width: calc(100vw - 64px);
    display: flex;
    flex-direction: column;
    overflow: visible;
    overscroll-behavior: contain;
    border-color: var(--primary-color, #03a9f4);
    border-width: 2px;
    --ha-card-border-radius: var(--ha-dialog-border-radius, var(--ha-border-radius-2xl, 14px));
    border-radius: var(--ha-card-border-radius);
  }
  .side-drawer ha-dialog-header {
    flex: none;
    background: var(--ha-dialog-surface-background, var(--card-background-color, #fff));
    border-radius: var(--ha-card-border-radius);
    border-end-start-radius: 0;
    border-end-end-radius: 0;
  }
  .side-drawer-form {
    flex: 1;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    margin: 0;
    padding: 0;
    background: var(--primary-background-color, #fafafa);
    border-end-start-radius: var(--ha-card-border-radius);
    border-end-end-radius: var(--ha-card-border-radius);
  }
  .rule-editor-section, .side-drawer-section {
    padding: 20px;
    background: var(--card-background-color, #fff);
    border-bottom: 1px solid var(--divider-color, #ddd);
  }
  .rule-section-heading {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 16px;
  }
  .rule-section-heading h3 {
    font-size: var(--ha-font-size-l, 16px);
    font-weight: var(--ha-font-weight-medium, 500);
    line-height: 1.4;
    margin: 0;
  }
  .rule-section-heading small {
    display: block;
    margin-top: 2px;
  }
  .rule-editor-form .full {
    margin-top: 0;
  }
  .rule-flapping-settings[hidden] {
    display: none;
  }
  .rule-flapping-settings,
  .rule-flapping-settings > .field:first-child {
    grid-column: 1 / -1;
  }
  .rule-values-field {
    gap: 10px;
  }
  .rule-value-list {
    display: grid;
    gap: 10px;
  }
  .rule-value-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
    align-items: center;
  }
  .rule-value-row ha-input::part(wa-hint) {
    min-height: 0;
  }
  .rule-value-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .rule-value-footer small {
    margin: 0;
  }
  .yaml-rule-section {
    min-height: 0;
    display: flex;
    flex: 1;
    flex-direction: column;
  }
  .yaml-help {
    flex: none;
    min-width: 0;
    margin-bottom: 8px;
    overflow-wrap: anywhere;
  }
  .yaml-help small {
    display: block;
    padding: 0 12px 12px;
    line-height: 1.5;
  }
  .yaml-rule-section ha-code-editor {
    display: block;
    flex: 1;
    min-height: 360px;
    border: 1px solid var(--divider-color, #ddd);
    border-radius: var(--ha-border-radius-m, 8px);
    overflow: hidden;
  }
  .yaml-error {
    margin-top: 12px;
    padding: 10px 12px;
    border-radius: var(--ha-border-radius-m, 8px);
    background: color-mix(in srgb, var(--error-color, #db4437) 14%, transparent);
    color: var(--error-color, #db4437);
    overflow-wrap: anywhere;
  }
  .side-drawer-actions {
    flex: none;
    z-index: 1;
    align-items: center;
    justify-content: flex-start;
    flex-wrap: wrap;
    padding: 12px 20px max(12px, var(--safe-area-inset-bottom, 0px));
    background: var(--card-background-color, #fff);
    border-top: 1px solid var(--divider-color, #ddd);
    box-shadow: 0 -2px 8px rgba(0, 0, 0, .08);
    border-end-start-radius: var(--ha-card-border-radius);
    border-end-end-radius: var(--ha-card-border-radius);
  }
  .rule-editor-error {
    flex: 1 0 100%;
    width: 100%;
    margin: 0 0 4px;
  }
  .rule-editor-form { background-color: var(--card-background-color); }
  .rule-editor-form .rule-editor-section {
    padding-block: 12px;
    --rule-field-fill: var(--input-fill-color);
  }
  .rule-information, .rule-advanced, .rule-options {
    display: block;
    --expansion-panel-content-padding: 0;
  }
  .rule-information {
    padding: 4px 20px;
    border-bottom: 1px solid var(--divider-color);
  }
  .rule-information::part(summary) {
    padding-inline: 0;
    background: var(--card-background-color);
  }
  /* HA uses the input fill behind focused headers. Keep it only for the fields. */
  .rule-advanced, .rule-options {
    margin-top: 8px;
    --input-fill-color: transparent;
  }
  :is(.rule-advanced, .rule-options) > :not([slot]) {
    --input-fill-color: var(--rule-field-fill);
  }
  .rule-advanced::part(summary), .rule-options::part(summary) {
    padding-inline: 0;
    background: transparent;
    -webkit-tap-highlight-color: transparent;
  }
  .rule-identity, .rule-options-title {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
    padding-block: 10px;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
  .rule-identity strong {
    font-size: var(--ha-font-size-l, 16px);
    font-weight: var(--ha-font-weight-medium, 500);
  }
  .rule-identity ha-icon, .analysis-summary > ha-icon {
    flex: none;
    color: var(--primary-color);
    border-radius: 50%;
    padding: 9px;
    background: var(--ha-color-fill-primary-quiet-resting, var(--secondary-background-color));
    --mdc-icon-size: 22px;
  }
  .rule-identity small {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    margin: 2px 0 0;
    font-weight: var(--ha-font-weight-normal, 400);
  }
  .rule-information .fields, .rule-advanced .fields, .rule-options .fields {
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    margin: 8px 0 16px;
  }
  .rule-options-title { color: var(--secondary-text-color); }
  .rule-options-title ha-icon { --mdc-icon-size: 20px; }
  .rule-flapping-section { border-top: 1px solid var(--divider-color); padding-top: 16px; }
  #rule-enabled { align-self: center; margin-inline-end: 8px; }
  #rule-source { max-width: 100%; margin-inline-start: auto; }
  #rule-source-sheet { position: absolute; }
  #rule-source::part(menu) { width: min(374px, calc(100vw - 32px)); }
  .rule-condition-heading .rule-source-group {
    margin: 0;
    padding: 12px 12px 4px;
    color: var(--secondary-text-color);
    font-size: var(--ha-font-size-s, 12px);
    line-height: 1.45;
    font-weight: var(--ha-font-weight-medium, 500);
  }
  ha-dropdown-item + .rule-source-group, .rule-source-list ha-button + .rule-source-group {
    margin-block-start: 4px;
    border-top: 1px solid var(--divider-color);
  }
  #rule-source ha-dropdown-item { padding-block: 6px; }
  #rule-source ha-dropdown-item::part(label) { white-space: normal; }
  .rule-source-label {
    display: block;
    line-height: 1.35;
    text-align: start;
    white-space: normal;
    font-weight: var(--ha-font-weight-medium, 500);
    overflow-wrap: anywhere;
  }
  .rule-source-label small {
    display: block;
    margin: 2px 0 0;
    color: var(--secondary-text-color);
    font-weight: var(--ha-font-weight-normal, 400);
    font-size: var(--ha-font-size-s, 12px);
    line-height: 1.35;
  }
  #rule-source ha-icon, .rule-source-list ha-icon { --mdc-icon-size: 20px; }
  .rule-source-list { padding: 0 12px 12px; }
  .rule-source-list ha-button { display: block; width: 100%; }
  .rule-source-list ha-button:not([aria-current="true"])::part(base) { color: var(--primary-text-color); }
  .rule-source-list ha-button::part(base) {
    width: 100%;
    height: auto;
    min-height: 50px;
    padding: 5px 12px;
    justify-content: flex-start;
    border-radius: var(--ha-border-radius-lg, 12px);
  }
  .rule-source-list ha-button::part(label) { flex: 1; min-width: 0; }
  .rule-source-list ha-button[aria-current="true"]::part(base) {
    background: var(--ha-color-fill-primary-quiet-resting, var(--secondary-background-color));
    color: var(--primary-color);
  }
  .rule-section-heading.rule-condition-heading {
    align-items: center;
    flex-flow: row wrap;
    gap: 8px;
    margin-bottom: 12px;
  }
  .rule-condition-heading ha-button::part(label) { white-space: normal; }
  .rule-preview {
    margin-top: 14px;
    display: flex;
    align-items: flex-start;
    gap: 12px;
  }
  .rule-preview, [data-pack-summary]:not(:empty), [data-instability-summary]:not(:empty) {
    padding: 12px 14px;
    border-radius: var(--ha-border-radius-lg, 12px);
    background-color: var(--ha-color-fill-primary-quiet-resting, color-mix(in srgb, var(--primary-color) 10%, transparent));
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .rule-preview ha-icon, .rule-advanced-title ha-icon {
    flex: none;
    color: var(--primary-color);
    --mdc-icon-size: 20px;
  }
  .rule-preview small { display: block; margin-top: 4px; }
  .rule-preview strong { font-weight: var(--ha-font-weight-bold, 700); }
  .rule-preview > div { min-width: 0; }
  .fields.rule-condition-fields { margin-top: 0; gap: 12px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rule-condition-fields > .duration-field, .rule-condition-fields > .rule-attribute-field { grid-column: 1 / -1; }
  .rule-condition-fields > .field:has(+ .rule-values-field) {
    grid-column: 1 / -1;
  }
  .rule-editor-form ha-input[inset-label]::part(wa-hint) { min-height: 0; }
  .rule-editor-form ha-input[inset-label] > [slot="end"] {
    padding-top: 14px;
    font-size: var(--ha-font-size-s, 12px);
  }
  .rule-condition-title { display: flex; align-items: center; gap: 4px; }
  .rule-condition-title ha-icon-button {
    color: var(--secondary-text-color);
    --mdc-icon-size: 19px;
  }
  #analysis-help { margin: 0 0 12px; }
  #analysis-help[hidden] { display: none; }
  .analysis-grid {
    display: grid;
    gap: 12px;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
  }
  .analysis-settings > .analysis-confirmations:only-child,
  .analysis-measure > .analysis-target, .analysis-grid > .full { grid-column: 1 / -1; }
  .analysis-detection:has(> .duration-field) { align-items: end; }
  .analysis-detection, .analysis-settings { margin-top: 12px; }
  .rule-advanced-title {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-block: 8px;
    min-width: 0;
  }
  .rule-test-result:has(.analysis-summary, .test-summary) {
    container-type: inline-size;
    --reading-color: color-mix(in srgb, var(--primary-color) 75%, var(--primary-text-color));
    color: var(--primary-text-color);
    --input-fill-color: transparent;
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
  }
  .analysis-summary, .analysis-summary > div, .analysis-summary span,
  .analysis-line, .analysis-status, .analysis-reference, .analysis-coverage-heading,
  .analysis-coverage-heading > div, .analysis-legend, .analysis-legend span {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .analysis-summary, .analysis-coverage-heading { gap: 10px; }
  .analysis-summary > div, .analysis-coverage-heading > div, .analysis-line, .analysis-legend {
    flex: 1;
    min-width: 0;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 4px 10px;
  }
  .analysis-summary strong {
    font-size: var(--ha-font-size-l, 16px);
    font-weight: var(--ha-font-weight-medium, 500);
  }
  .analysis-summary span, .analysis-results small, .analysis-repetition {
    margin: 0;
    color: var(--secondary-text-color);
    font-size: var(--ha-font-size-s, 13px);
    font-weight: var(--ha-font-weight-normal, 400);
    line-height: 1.45;
  }
  .analysis-results {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    line-height: 1.4;
  }
  .rule-test-entity > .analysis-results { margin: 0 4px 12px; }
  .analysis-coverage {
    --expansion-panel-content-padding: 0;
    --expansion-panel-summary-padding: 0 12px;
    --ha-card-border-radius: var(--ha-border-radius-m, 10px);
    border-radius: var(--ha-card-border-radius);
    background: color-mix(in srgb, var(--warning-color) 11%, var(--card-background-color));
  }
  .analysis-coverage-heading {
    padding-block: 7px;
    color: color-mix(in srgb, var(--warning-color) 36%, var(--primary-text-color));
  }
  .analysis-coverage-heading ha-icon {
    --mdc-icon-size: 20px;
    flex: none;
    color: color-mix(in srgb, var(--warning-color) 72%, var(--primary-text-color));
  }
  .analysis-coverage-heading span, .analysis-legend {
    font-size: var(--ha-font-size-s, 13px);
    font-weight: var(--ha-font-weight-normal, 400);
  }
  .analysis-coverage-details {
    display: grid;
    gap: 8px;
    padding: 2px 12px 12px;
    --learning-fill: repeating-linear-gradient(120deg, var(--warning-color) 0 4px,
      color-mix(in srgb, var(--warning-color) 55%, var(--card-background-color)) 4px 7px);
  }
  .analysis-breakdown { display: flex; height: 10px; border-radius: 6px; overflow: hidden; }
  .analysis-legend span::before {
    content: "";
    width: 10px;
    height: 10px;
    flex: none;
    border-radius: 3px;
  }
  .analysis-breakdown span:first-child, .analysis-legend span:first-child::before { background: var(--primary-color); }
  .analysis-breakdown span:nth-child(2), .analysis-legend span:nth-child(2)::before { background: var(--learning-fill); }
  .analysis-breakdown span:last-child, .analysis-legend span:last-child::before { background: var(--secondary-text-color); }
  .analysis-reading {
    display: grid;
    gap: 9px;
    padding: 14px 16px;
    border: 1px solid var(--divider-color);
    border-radius: var(--ha-border-radius-xl, 16px);
  }
  .analysis-reading strong, .analysis-coverage-heading strong { font-weight: var(--ha-font-weight-medium, 500); }
  .analysis-reading:has(> .analysis-value) {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
  }
  .analysis-reading:has(> .analysis-value) .analysis-line {
    display: grid;
    flex: 1 1 160px;
    gap: 2px;
  }
  .analysis-value {
    color: var(--reading-color);
    font-size: var(--ha-font-size-2xl, 26px);
    line-height: 1.2;
  }
  .analysis-value span { font-size: var(--ha-font-size-m, 14px); }
  .analysis-summary span, .analysis-status, .analysis-reference { --mdc-icon-size: 16px; }
  .analysis-status {
    font-size: var(--ha-font-size-s, 13px);
    font-weight: var(--ha-font-weight-medium, 500);
  }
  .analysis-status.in-range { color: color-mix(in srgb, var(--success-color) 74%, var(--primary-text-color)); }
  .analysis-track {
    position: relative;
    margin: 10px 0;
    height: 9px;
    border-radius: 6px;
    background: linear-gradient(to right, var(--divider-color) 15%,
      color-mix(in srgb, var(--success-color) 48%, var(--card-background-color)) 15% 85%,
      var(--divider-color) 85%);
  }
  .analysis-track span {
    position: absolute;
    top: 50%;
    left: clamp(9px, var(--analysis-position), 100% - 9px);
    transform: translate(-50%, -50%);
    width: 18px;
    height: 18px;
    border: 2px solid var(--card-background-color);
    border-radius: 50%;
    background: var(--reading-color);
  }
  .analysis-ticks {
    display: grid;
    grid-template-columns: 30% 40% 30%;
    text-align: center;
    direction: ltr;
  }
  .analysis-ticks small { display: block; }
  .analysis-reference {
    justify-content: center;
    border-top: 1px solid var(--divider-color);
    padding-top: 10px;
    margin-top: 4px;
  }
  .analysis-episodes {
    --expansion-panel-content-padding: 0;
    --expansion-panel-summary-padding: 0;
    container-type: inline-size;
  }
  .analysis-episode-line {
    display: grid;
    grid-template-columns: .95fr 1.3fr 1.05fr 1.5fr;
    align-items: center;
    gap: 4px 8px;
    padding: 5px 8px;
    box-sizing: border-box;
    min-width: 0;
    min-height: 40px;
    font-weight: var(--ha-font-weight-normal, 400);
  }
  .analysis-episode-line strong {
    font-weight: var(--ha-font-weight-medium, 500);
    color: var(--reading-color);
    text-align: end;
  }
  .analysis-columns, .analysis-episode-details {
    color: var(--secondary-text-color);
    font-size: var(--ha-font-size-s, 13px);
    background: color-mix(in srgb, var(--secondary-text-color) 7%, var(--card-background-color));
    border-radius: var(--ha-border-radius-m, 10px);
  }
  .analysis-episodes:has(.analysis-episode ha-expansion-panel) .analysis-columns {
    padding-inline-end: 40px;
  }
  .analysis-columns { padding-block: 0; }
  .analysis-columns ha-button {
    min-width: 0;
    --ha-button-height: 40px;
  }
  .analysis-columns ha-button::part(base) {
    justify-content: flex-start;
    padding-inline: 0;
    min-height: var(--ha-button-height);
    height: auto;
    color: var(--secondary-text-color);
    font-size: inherit;
  }
  .analysis-columns ha-button[aria-pressed="true"]::part(base) { color: var(--reading-color); }
  .analysis-columns ha-button::part(label) {
    display: flex;
    align-items: center;
    gap: 3px;
    line-height: 1.2;
    white-space: normal;
    text-align: start;
  }
  .analysis-columns ha-button:last-child::part(base) { justify-content: flex-end; }
  .analysis-columns ha-button:last-child::part(label) { text-align: end; }
  .analysis-columns ha-icon { --mdc-icon-size: 15px; flex: none; }
  .analysis-columns ha-icon[hidden] { display: none; }
  .analysis-order { position: absolute; clip-path: inset(50%); }
  .analysis-episode + .analysis-episode { border-top: 1px solid var(--divider-color); }
  .analysis-episode ha-expansion-panel::part(summary) { min-height: 44px; }
  .analysis-episode-details {
    display: grid;
    gap: 4px;
    margin-bottom: 8px;
    padding: 8px;
  }
  .analysis-checks {
    list-style: none;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(126px, 100%), 1fr));
    gap: 4px 12px;
    color: var(--primary-text-color);
    margin: 0;
    padding: 0;
  }
  .analysis-checks li {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .rule-test-result:empty {
    display: none;
  }
  .rule-test-result:not(:empty) {
    padding: 16px 20px;
    background: var(--card-background-color, #fff);
    border-bottom: 1px solid var(--divider-color, #ddd);
  }
  .rule-test-summary {
    display: block;
  }
  .rule-test-summary strong {
    display: block;
    margin-bottom: 4px;
  }
  .rule-test-entities {
    display: grid;
    gap: 8px;
    margin-top: 12px;
  }
  .rule-test-entity-header {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .rule-test-entity-header code {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .analysis-summary + .rule-test-entities .rule-test-entity-header code {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .test-summary, .test-heading, .test-trigger, .test-check, .test-variation {
    display: flex;
    align-items: center;
    min-width: 0;
    gap: 10px;
    line-height: 1.4;
  }
  .test-summary > ha-icon, .test-entity > .test-heading > ha-icon {
    flex: none;
    padding: 10px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--primary-color) 10%, var(--card-background-color));
    color: var(--reading-color);
    --mdc-icon-size: 20px;
  }
  .test-summary strong, .test-heading strong {
    font-weight: var(--ha-font-weight-medium, 500);
  }
  .test-summary strong { font-size: var(--ha-font-size-l, 16px); }
  .test-summary small, .test-disabled, .test-body small, .test-heading small {
    display: block;
    margin: 2px 0 0;
    font-size: var(--ha-font-size-s, 13px);
    font-weight: var(--ha-font-weight-normal, 400);
    color: var(--secondary-text-color);
    line-height: 1.4;
  }
  .test-disabled { margin-top: 8px; }
  .test-heading > div, .test-heading > span { flex: 1; min-width: 0; }
  .test-heading > .analysis-value { max-width: 48%; text-align: end; }
  .test-heading > .test-text { font-size: var(--ha-font-size-m, 14px); }
  .test-heading > small { max-width: 55%; text-align: end; }
  .test-range {
    --band: color-mix(in srgb, var(--primary-color) 55%, var(--card-background-color));
    --middle: var(--band);
    --sides: var(--divider-color);
  }
  .test-range.outside { --middle: var(--divider-color); --sides: var(--band); }
  .test-range .analysis-track {
    background: linear-gradient(to right, var(--sides) var(--start),
      var(--middle) var(--start) var(--end), var(--sides) var(--end));
  }
  .test-range .analysis-ticks { grid-template-columns: 1fr; }
  .test-range .analysis-ticks small {
    grid-area: 1 / 1;
    width: 26%;
    margin-left: calc(var(--start) - 13%);
  }
  .test-range .analysis-ticks small:last-child { margin-left: calc(var(--end) - 13%); }
  .test-trigger, .test-check, .test-reason {
    font-size: var(--ha-font-size-m, 14px);
  }
  .test-trigger { align-items: flex-start; }
  .test-trigger:not(:first-child) {
    border-top: 1px solid var(--divider-color);
    padding-top: 10px;
    margin-top: 2px;
  }
  :is(.test-trigger, .test-section, .test-check, .test-variation) ha-icon {
    --mdc-icon-size: 18px;
    flex: none;
    color: var(--secondary-text-color);
  }
  .test-check ha-icon[icon="mdi:check-circle-outline"],
  .test-heading ha-icon[icon="mdi:check-circle"] {
    color: color-mix(in srgb, var(--success-color) 74%, var(--primary-text-color));
  }
  :is(.test-summary, .test-heading) ha-icon[icon="mdi:alert-outline"] {
    color: color-mix(in srgb, var(--warning-color) 65%, var(--primary-text-color));
    background: color-mix(in srgb, var(--warning-color) 12%, var(--card-background-color));
  }
  .test-variation > div, .test-message {
    background: color-mix(in srgb, var(--secondary-text-color) 7%, var(--card-background-color));
    border-radius: var(--ha-border-radius-m, 10px);
    padding: 10px 12px;
  }
  .test-variation > div { flex: 1; min-width: 0; }
  .test-variation small { margin: 0 0 3px; }
  .test-message { margin: 0 0 10px 28px; white-space: pre-wrap; line-height: 1.5; }
  .test-entity, .test-section {
    --expansion-panel-content-padding: 0;
    --expansion-panel-summary-padding: 0 12px;
    min-width: 0;
  }
  .test-entity > .test-heading { padding-block: 9px; }
  .test-entity > .test-heading > ha-icon { padding: 6px; }
  .test-entity .test-body { margin-inline: 12px; }
  .test-entity .analysis-value { font-size: var(--ha-font-size-m, 14px); }
  .test-body .analysis-reading { margin-bottom: 6px; min-width: 0; }
  .test-entity .analysis-reading { border: 0; padding: 4px 0 0; }
  .test-section { --expansion-panel-summary-padding: 0; }
  .test-section::part(summary), .test-entity::part(summary) { background: transparent; }
  .test-section + .test-section { border-top: 1px solid var(--divider-color); }
  .test-section > .test-heading { min-height: 44px; padding-block: 3px; }
  .test-section .alert-details-item { padding-inline: 0; }
  .action-spacer {
    flex: 1;
  }
  .rule-editor-resize {
    position: absolute;
    inset-block: var(--ha-card-border-radius) var(--ha-card-border-radius);
    inset-inline-start: -12px;
    width: 24px;
    z-index: 7;
    cursor: ew-resize;
    display: flex;
    align-items: center;
    justify-content: center;
    touch-action: none;
  }
  .resize-indicator {
    height: 100%;
    width: 4px;
    border-radius: var(--ha-border-radius-pill, 999px);
    background: var(--primary-color, #03a9f4);
    opacity: 0;
    transform: scaleX(0);
    transition: opacity 180ms ease-in-out, transform 180ms ease-in-out;
  }
  .rule-editor-resize:hover .resize-indicator, .rule-editor-resize:focus-visible .resize-indicator, .rule-editor-resize.is-resizing .resize-indicator {
    opacity: 1;
    transform: scaleX(1);
  }
  .rule-editor-resize:focus-visible {
    outline: none;
  }
  .side-drawer-backdrop {
    display: none;
  }
  .delay-list {
    display: grid;
    gap: 10px;
    margin-top: 16px;
  }
  .delay-add-action {
    justify-content: flex-start;
    margin-top: 16px;
  }
  .delay-row {
    display: grid;
    grid-template-columns: minmax(210px, 1fr) auto;
    gap: 10px;
    align-items: start;
    padding: 12px;
    box-sizing: border-box;
    border: 1px solid var(--divider-color, #ddd);
    border-radius: var(--ha-border-radius-lg, 12px);
  }
  .delay-row > ha-selector:not([data-duration-value]) {
    grid-column: 1 / -1;
  }
  .delay-row [data-duration-value] {
    min-width: 0;
  }
  .delay-row > ha-button {
    margin-top: 8px;
  }
  .configuration-transfer {
    display: grid;
    gap: 16px;
  }
  .transfer-actions {
    justify-content: flex-start;
  }

`;
