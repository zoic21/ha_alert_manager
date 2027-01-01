import { signatureCardStyles } from "./signature-styles.js";

export const activityStyles = `
  .am-activity {
    --symbol: var(--coral);
    --am-line: var(--divider-color);
    --am-gap: 16px;
    container-type: inline-size;
    max-width: 1080px;
    margin-inline: auto;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
  }
  .am-activity ha-card {${signatureCardStyles}
    display: block;
    overflow: hidden;
    background-color: var(--ha-card-background, var(--card-background-color));
    padding: var(--am-gap);
  }
  .am-activity h2 { font-size: var(--ha-font-size-l, 16px); font-weight: 600; margin: 0; }
  .am-activity small { display: block; font-size: var(--ha-font-size-s, 13px); color: var(--secondary-text-color); line-height: 1.4; }
  .am-activity [role="button"] { cursor: pointer; border-radius: 12px; -webkit-tap-highlight-color: transparent; }
  /* Keep the keyboard ring clear of the meter and wave. HA controls draw their own. */
  .am-live [role="button"]:focus-visible,
  .am-entry:focus-visible,
  .am-card:has(> [role="button"]:focus-visible),
  .am-analysis:has(> .am-wave:focus-visible) {
    outline: 2px solid var(--primary-color);
    outline-offset: -2px;
  }
  @supports selector(:has(*)) {
    .am-card > [role="button"]:focus-visible, .am-wave:focus-visible { outline: none; }
  }
  .am-activity [role="button"][aria-pressed="true"]:not(.am-primary) {
    background: color-mix(in srgb, var(--primary-color) 9%, transparent);
  }
  @media (hover: hover) and (pointer: fine) {
    .am-activity [role="button"]:hover:where(:not(.rule-main)) {
      background-color: color-mix(in srgb, var(--primary-color) 9%, transparent);
    }
    .am-rules .rule-item:not(.is-editing):has(.rule-main:hover) {
      background-color: color-mix(in srgb, var(--primary-color) 9%, transparent);
    }
  }
  .am-activity ha-icon { --mdc-icon-size: 19px; flex: none; }
  .am-activity ha-icon-button { --ha-icon-button-size: 40px; }
  .am-toolbar, .am-row, .am-primary, .am-count, .am-card footer, .am-value, .am-axis {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .am-toolbar { margin: 16px 0 8px; gap: 4px; }
  .am-identity { flex: 1; min-width: 0; }
  .am-identity > strong { font-size: var(--signature-name-font-size, inherit); }
  .am-identity, .am-value { overflow-wrap: anywhere; }
  .am-identity small, .am-primary small { margin-top: 4px; }
  .am-symbol, .am-count ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    flex: none;
    border-radius: var(--signature-icon-border-radius, 11px);
    color: var(--symbol);
    background: color-mix(in srgb, currentColor 12%, transparent);
  }
  .am-activity .am-live {
    display: grid;
    grid-template-columns: auto minmax(96px, 1fr) repeat(2, minmax(136px, auto));
    align-items: center;
    padding: 10px;
    background-image: radial-gradient(ellipse 66% 230% at 24% 40%, color-mix(in srgb, var(--symbol) 10%, transparent), transparent);
  }
  .am-live.am-idle { --symbol: var(--secondary-text-color); }
  .am-live.am-quiet, .am-badge.resolved { --symbol: var(--success-color); }
  .am-primary, .am-count { padding: 12px; min-height: 72px; }
  .am-count { text-align: center; justify-content: center; position: relative; }
  .am-count::before {
    content: ""; position: absolute; inset-inline-start: 0; height: 60%; border-inline-start: 1px solid var(--am-line);
  }
  .am-count strong, .am-primary strong, .am-analysis strong { font-size: var(--ha-font-size-xl, 20px); color: var(--primary-text-color); }
  .am-count.pending, .am-badge.pending { --symbol: var(--warning-color); }
  .am-count.acknowledged, .am-badge.acknowledged { --symbol: var(--info-color); }
  .am-bars { display: flex; align-items: center; justify-content: space-between; direction: ltr; }
  .am-bars i {
    width: min(4px, .57%);
    background: linear-gradient(color-mix(in srgb, var(--symbol) 74%, var(--primary-text-color)), var(--symbol));
    box-shadow: 0 0 10px color-mix(in srgb, var(--symbol) 34%, transparent);
    border-radius: 8px;
    pointer-events: none;
  }
  .am-signature { width: min(85%, 185px); margin-inline: auto; }
  .am-signature i { width: min(4px, 2.4%); }
  .am-activity .am-banner {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(90px, .75fr) minmax(max-content, 1fr);
    gap: 12px;
    align-items: center;
    padding: 14px 20px;
    background-image: radial-gradient(ellipse 75% 180% at 24% 26%, color-mix(in srgb, var(--symbol) 11%, transparent), transparent);
  }
  .am-banner .am-primary { padding: 0; gap: 12px; }
  .am-banner .am-symbol { width: 46px; height: 46px; }
  .am-banner ha-button { justify-self: end; }
  .am-cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
  .am-activity .am-card { display: flex; flex-direction: column; padding-bottom: 8px; }
  .am-card > [role="button"] { flex: 1; margin: -8px -8px 0; padding: 8px 8px 14px; }
  .am-card .am-identity > strong { font-size: var(--signature-name-font-size, var(--ha-font-size-l, 16px)); }
  .am-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 5px 9px;
    border-radius: 18px;
    font-size: var(--ha-font-size-s, 12px);
    color: var(--symbol);
    background: color-mix(in srgb, currentColor 10%, transparent);
  }
  .am-row .am-badge { align-self: flex-start; }
  .am-badge ha-icon, .am-duration ha-icon, .am-card footer ha-icon { --mdc-icon-size: 15px; }
  .am-value, .am-card footer, .am-axis, .am-period { justify-content: space-between; }
  .am-value { margin: 14px 0 8px; align-items: baseline; }
  .am-value strong { font-size: var(--ha-font-size-2xl, 26px); line-height: 1.3; }
  .am-value strong small { display: inline; font-size: .65em; font-weight: normal; }
  .am-value > small { text-align: end; }
  .am-text { flex-wrap: wrap; }
  .am-text strong, .am-text small { text-align: start; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .am-text strong { font-size: var(--ha-font-size-xl, 20px); }
  .am-meter { background: var(--am-line, var(--divider-color)); height: 7px; border-radius: 5px; position: relative; }
  .am-meter::before { content: ""; display: block; width: var(--filled, 0%); height: 100%; background: var(--warning-color); border-radius: inherit; }
  .am-battery::after { content: ""; position: absolute; left: min(var(--threshold), calc(100% - 2px)); height: 13px; top: -3px; border-left: 2px solid var(--primary-text-color); }
  .am-delay { mask-image: repeating-linear-gradient(to right, black 0 calc(6.6667% - 3px), transparent calc(6.6667% - 3px) 6.6667%); }
  .am-card footer { padding-top: 6px; border-top: 1px solid var(--am-line); flex-wrap: wrap; gap: 2px; }
  .am-card footer > small, .am-entry > small { margin-top: 0; }
  .am-card footer small, .am-activity .am-duration { display: flex; align-items: center; gap: 5px; }
  .am-card footer ha-button { margin-inline-start: auto; }
  .am-empty { padding-block: 36px; text-align: center; color: var(--secondary-text-color); }
  .am-list-tools, .am-search, .am-bulk, .am-selection-actions {
    display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  }
  .am-list-tools { margin: 16px 0; justify-content: space-between; }
  .am-search { min-width: 0; flex: 1 1 290px; flex-wrap: nowrap; --toolbar-height: 44px; }
  .am-search ha-input-search {
    min-width: 0; flex: 1; --ha-input-search-height: var(--toolbar-height); --ha-input-search-border-radius: 12px;
  }
  .am-search ha-icon-button {
    flex: none; --ha-icon-button-size: calc(var(--toolbar-height) - 2px); --ha-icon-button-border-radius: 12px;
    background: var(--card-background-color); border: 1px solid var(--divider-color);
  }
  .am-search ha-icon-button[aria-pressed="true"] { border-color: currentColor; color: var(--primary-color); }
  .am-bulk, .am-activity .am-filters { margin-bottom: 12px; }
  .am-activity .am-filters { max-height: 50vh; overflow-y: auto; }
  .am-bulk { justify-content: space-between; }

  .am-period { margin: 0; padding: 0 2px 9px; }
  #activity-filter, #activity-filter ha-button { display: block; min-width: 0; max-width: 100%; }
  #activity-filter ha-button::part(base) {
    font-size: 20px; font-weight: 600; letter-spacing: -.4px; color: var(--primary-text-color);
    height: auto; min-height: 44px; padding: 8px 0; gap: 4px;
  }
  #activity-filter ha-button::part(label) { min-width: 0; white-space: normal; line-height: 1.3; overflow-wrap: anywhere; }
  #activity-filter ha-button::part(end) { flex: none; }
  #activity-filter ha-dropdown-item { padding: 10px 16px; }
  .am-range {
    flex: none; display: grid; grid-template-columns: repeat(var(--am-period-count, 3), var(--am-period-width, 60px)); gap: 2px; padding: 3px; border-radius: 14px;
    background: color-mix(in srgb, var(--primary-text-color) 9%, var(--card-background-color));
  }
  .am-range ha-button { min-width: 0; }
  .am-range ha-button::part(base) {
    width: 100%; padding: 6px 3px; min-height: 36px; border-radius: 11px;
    color: var(--secondary-text-color); font-size: 14px;
  }
  .am-range ha-button[aria-pressed="true"]::part(base) {
    color: var(--primary-color); background: var(--card-background-color);
    font-weight: 600; box-shadow: 0 1px 5px #0001;
  }
  .am-activity .am-analysis {
    padding: 18px 22px;
    background-image: radial-gradient(ellipse 70% 150% at 82% 30%, color-mix(in srgb, var(--coral) 10%, transparent), transparent);
  }
  .am-peak { color: var(--coral); background: color-mix(in srgb, currentColor 8%, transparent); border-radius: 18px; }
  .am-wave { height: 114px; position: relative; cursor: crosshair; margin: 30px 4px 4px; touch-action: pan-y; }
  .am-wave .am-idle { background: var(--disabled-text-color); opacity: .6; box-shadow: none; }
  .am-cursor {
    position: absolute; top: 0; bottom: 0; width: 1px; background: var(--secondary-text-color);
    pointer-events: none;
  }
  .am-cursor::before {
    content: ""; position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
    width: 10px; height: 10px; background: var(--coral); border-radius: 50%; border: 3px solid var(--card-background-color);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--coral) 32%, transparent);
  }
  .am-cursor b {
    position: absolute; top: -23px; transform: translateX(var(--align, var(--origin))); white-space: nowrap;
    font-size: var(--ha-font-size-xs, 12px); padding: 4px 8px;
    background: var(--primary-text-color); color: var(--card-background-color); border-radius: 8px;
  }
  .am-axis { color: var(--secondary-text-color); font-size: var(--ha-font-size-xs, 12px); direction: ltr; }
  .am-activity .am-date { margin: 14px 2px 8px; font-size: var(--ha-font-size-m, 14px); }
  .am-date::first-letter { text-transform: uppercase; }
  .am-limit { font-size: var(--ha-font-size-s, 13px); margin-bottom: 8px; }
  .am-activity .am-journal { padding-block: 0; }
  .am-entry {
    display: grid;
    grid-template-columns: 108px auto 1fr 96px 95px 20px;
    align-items: center;
    gap: 10px;
    min-height: 68px;
    margin-inline: -8px;
    padding: 10px 8px;
  }
  .am-journal .am-entry + .am-entry, .am-children { border-top: 1px solid var(--am-line); border-radius: 0; }
  .am-children {
    margin-inline-start: 8px;
    padding-inline-start: var(--am-gap);
    border-inline-start: 2px solid color-mix(in srgb, var(--coral) 28%, transparent);
  }
  .am-children .am-entry { margin-inline: 0; padding-inline: 0; }
  .am-entry .am-badge { justify-self: start; }
  .am-entry .am-symbol { width: 36px; height: 36px; }
  .am-entry > ha-icon { color: var(--secondary-text-color); }
`;
