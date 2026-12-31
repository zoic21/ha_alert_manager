export const baseStyles = `
  /* Host */
  :host {
    display: block;
    height: 100%;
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
