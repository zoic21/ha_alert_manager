import { ALERT_MANAGER_CORAL } from "../utils/constants.js";

export const baseStyles = `
  /* Host */
  :host {
    display: block;
    height: 100dvh;
    max-height: 100%;
    --coral: ${ALERT_MANAGER_CORAL};
    --am-theme-primary: var(--primary-color);
  }

  /* Keep the native navigation and overlays local to this panel. */
  :host > * {
    --primary-color: var(--coral);
    /* HA and Web Awesome resolve their aliases before inheriting the panel accent. */
    --am-soft: color-mix(in srgb, var(--coral) 10%, var(--card-background-color));
    --am-hover: color-mix(in srgb, var(--coral) 16%, var(--card-background-color));
    --mdc-theme-primary: var(--coral);
    --mdc-theme-on-primary: var(--card-background-color);
    --ha-color-text-link: var(--coral);
    --ha-color-on-primary-loud: var(--card-background-color);
    --ha-color-on-primary-normal: var(--coral);
    --ha-color-on-primary-quiet: var(--coral);
    --ha-color-border-primary-loud: var(--coral);
    --ha-color-border-primary-normal: var(--coral);
    --ha-color-border-primary-quiet: var(--am-soft);
    --ha-color-fill-primary-loud-resting: var(--coral);
    --ha-color-fill-primary-loud-hover: color-mix(in srgb, var(--coral) 85%, var(--primary-text-color));
    --ha-color-fill-primary-loud-active: var(--coral);
    --ha-color-fill-primary-normal-resting: var(--am-soft);
    --ha-color-fill-primary-normal-hover: var(--am-hover);
    --ha-color-fill-primary-normal-active: var(--am-soft);
    --ha-color-fill-primary-quiet-resting: var(--am-soft);
    --ha-color-fill-primary-quiet-hover: var(--am-hover);
    --ha-color-fill-primary-quiet-active: var(--am-soft);
    --wa-color-brand-on-loud: var(--card-background-color);
    --wa-color-brand-on-normal: var(--coral);
    --wa-color-brand-on-quiet: var(--coral);
    --wa-color-brand-border-loud: var(--coral);
    --wa-color-brand-border-normal: var(--coral);
    --wa-color-brand-border-quiet: var(--am-soft);
    --wa-color-brand-fill-loud: var(--coral);
    --wa-color-brand-fill-normal: var(--am-soft);
    --wa-color-brand-fill-quiet: var(--am-soft);
    accent-color: var(--coral);
  }
  ha-label { --primary-color: var(--am-theme-primary); }

  /* Native controls also use their own brand palette. */
  ha-button:where(:not([variant]), [variant="brand"])[appearance="accent"]:not([disabled])::part(base) {
    background-color: var(--coral);
    border-color: var(--coral);
    color: var(--card-background-color);
  }
  ha-button:where(:not([variant]), [variant="brand"])[appearance="plain"]:where(:not([disabled]))::part(base) {
    color: var(--coral);
  }
  ha-button:where(:not([variant]), [variant="brand"])[appearance="outlined"]:not([disabled])::part(base) {
    border-color: var(--coral);
    color: var(--coral);
  }
  ha-switch {
    --ha-color-fill-primary-normal-resting: var(--coral);
    --ha-color-border-primary-normal: var(--coral);
  }
  :is(.automatic-pack-row[data-enabled="true"] > ha-switch,
      .rule-item:not(.is-disabled) > ha-switch,
      ha-switch:state(checked)):not([disabled])::part(control) {
    background-color: color-mix(in srgb, var(--coral) 20%, var(--card-background-color));
    border-color: var(--coral);
  }
  :is(.automatic-pack-row[data-enabled="true"] > ha-switch,
      .rule-item:not(.is-disabled) > ha-switch,
      ha-switch:state(checked)):not([disabled])::part(thumb) {
    background-color: var(--coral);
    border-color: var(--coral);
  }

  /* Base elements */
  * {
    box-sizing: border-box;
  }
  main {
    width: 100%;
    max-width: none;
    margin: 0;
    padding: 24px;
  }
  h2 {
    font-size: var(--ha-font-size-xl, 20px);
    font-weight: var(--ha-font-weight-normal, 400);
    line-height: var(--ha-line-height-condensed, 1.4);
    margin: 0 0 6px;
  }
  p {
    margin: 0;
    color: var(--secondary-text-color, #727272);
  }

  /* Summary */
  .summary {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 16px;
    margin-bottom: 20px;
  }
  .summary ha-card, .panel {
    padding: 20px;
  }
  .summary ha-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .summary ha-card[data-action="filter-summary-status"] {
    cursor: pointer;
  }
  @media (hover: hover) and (pointer: fine) {
    .summary ha-card[data-action="filter-summary-status"]:hover {
      background: var(--ha-color-fill-neutral-quiet-hover, var(--secondary-background-color, #f5f5f5));
    }
  }
  .summary ha-card[data-action="filter-summary-status"]:focus-visible {
    outline: var(--wa-focus-ring, 2px solid var(--primary-color, #03a9f4));
    outline-offset: 2px;
  }
  .summary ha-card[data-action="filter-summary-status"][aria-pressed="true"] {
    box-shadow: inset 0 0 0 2px var(--primary-color, #03a9f4);
  }
  .summary strong {
    font-size: 30px;
  }
  .summary ha-card[data-summary="tracked"] {
    gap: 8px;
  }
  .summary ha-card[data-summary="tracked"] > span {
    flex-shrink: 0;
  }
  .summary strong.summary-calculating {
    min-width: 0;
    font-size: 14px;
    font-weight: 400;
    color: var(--secondary-text-color);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .danger {
    color: var(--ha-color-on-danger-normal, var(--primary-text-color));
  }
  .acknowledged {
    color: var(--ha-color-on-primary-normal, var(--primary-text-color));
  }
  .pending {
    /* Keep the amber count legible on both the card and its darker hover background. */
    color: color-mix(in srgb, var(--warning-color) 67%, var(--primary-text-color));
  }
  ha-dialog[type="alert"],
  .configuration-drawer ha-dialog-header {
    --ha-dialog-header-white-space: normal;
    --ha-dialog-header-title-height: auto;
  }
  .configuration-drawer ha-dialog-header [slot="title"],
  .action-confirmation-description {
    overflow-wrap: anywhere;
  }
  .action-confirmation-description {
    white-space: pre-line;
  }
`;
