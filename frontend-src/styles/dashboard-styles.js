import { alertMeterStyles, signatureCardStyles } from "./signature-styles.js";
import { ALERT_MANAGER_CORAL, ALERT_APPEARANCE, alertThemeColor } from "../utils/constants.js";
import { OVERFLOW_WIDTH, STACK_WIDTH, TILE_GAP } from "../dashboard/layout.js";

export const DASHBOARD_MOBILE_QUERY = "(max-width: 600px)";

export const dashboardStyles = `
  :host { display: block; min-width: 0; }
  :host([hidden]), .tiles[hidden] { display: none !important; }
  .dashboard {
    --coral: ${ALERT_MANAGER_CORAL};
    --glow: color-mix(in srgb, var(--coral) 10%, transparent);
    container: dashboard / inline-size;
    color: var(--primary-text-color);
    font-variant-numeric: tabular-nums;
    text-align: start;
  }
  .tiles { display: flex; gap: ${TILE_GAP}px; }
  [data-alignment="center"] .tiles { justify-content: center; }
  [data-alignment="right"] .tiles { justify-content: flex-end; }
  .tile-tail { display: contents; }
  ha-card { display: block; overflow: hidden; box-sizing: border-box; min-width: 0; }
  .alert-tile, .band {${signatureCardStyles}
  }
  .alert-tile {
    container: tile / inline-size;
    flex: 1 1 0;
    max-width: 340px;
    background-image: radial-gradient(ellipse 66% 110% at 92% 102%, var(--glow), transparent);
  }
  a {
    display: flex;
    align-items: center;
    box-sizing: border-box;
    position: relative;
    color: var(--primary-text-color);
    text-decoration: none;
    --ha-ripple-color: var(--alert-icon-color);
    --ha-ripple-hover-opacity: .04;
    --ha-ripple-pressed-opacity: .12;
  }
  .tile:focus-visible, .more:focus-visible {
    outline: 2px solid ${ALERT_MANAGER_CORAL};
    outline-offset: -3px;
    border-radius: var(--ha-card-border-radius, 12px);
  }
  /* Legacy alert_styles can fix both the card and the link to one row.
     Keep the layout intrinsic so the label and wave cannot be clipped. */
  .tiles .alert-tile { height: auto; }
  .tiles a { height: 100%; }
  .alert-tile .tile { display: grid; padding-block: var(--am-tile-padding-block, 14px); }
  .tile {
    grid-template-columns: auto minmax(0, 1fr) 18px;
    grid-template-rows: 1fr auto;
    gap: 14px 10px;
    padding-inline: 16px;
    min-height: 124px;
  }
  .content { flex: 1; min-width: 0; }
  .name, .message, .age, .alert-reading { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .name { font-size: var(--signature-name-font-size, 15px); font-weight: 600; line-height: 1.3; }
  .message { color: var(--secondary-text-color); font-size: 13px; line-height: 1.4; margin-top: 2px; }
  [data-grouped="true"] .message { font-size: 12px; }
  .message-text, .age { display: block; overflow: hidden; text-overflow: ellipsis; }
  .alert-reading {
    color: var(--primary-text-color);
    font-size: 28px; font-weight: 600; line-height: 1.2;
    min-width: 0; max-width: calc(60cqi - 40px); grid-area: 2 / 1 / 3 / 3;
  }
  .alert-reading small { font-size: 15px; font-weight: 500; }
  .tile-chevron { grid-area: 1 / 3; color: var(--secondary-text-color); --mdc-icon-size: 18px; }
  .alert-icons {
    display: flex; align-items: center; justify-content: center; flex: none;
    position: relative; width: 40px; min-height: 40px;
    border-radius: var(--signature-icon-border-radius, 11px); background: color-mix(in srgb, var(--alert-icon-color) 12%, transparent);
  }
  .alert-count { display: none; }
  .alert-icon { color: var(--alert-icon-color); --mdc-icon-size: 22px; }
  .types { flex-wrap: wrap; }
  .types:has(.alert-icon + .alert-icon) .alert-icon { --mdc-icon-size: 18px; }
  .types:has(ha-icon:nth-of-type(2):last-of-type) .alert-icon:first-child { align-self: flex-start; margin-top: 3px; }
  .types ha-icon:nth-of-type(2):last-of-type { align-self: flex-end; margin-bottom: 3px; }
  ${Object.entries(ALERT_APPEARANCE).map(([type, { color }]) => (
    `:where([data-automatic-colors]) [data-alert-type="${type}"] { --alert-icon-color: ${alertThemeColor(color)}; }`
  )).join("\n  ")}

  .am-signature { display: flex; align-items: center; justify-content: space-between; direction: ltr; }
  .am-signature i {
    width: 2.4%; border-radius: 8px;
    background: linear-gradient(color-mix(in srgb, var(--coral) 74%, var(--primary-text-color)), var(--coral));
    box-shadow: 0 0 8px color-mix(in srgb, var(--coral) 34%, transparent);
  }
  .tile .am-signature { grid-area: 2 / 2 / 3 / 4; width: min(104px, 58%); justify-self: end; transform: scaleY(.8); }
  .tile:has(.alert-reading) .am-signature { max-width: 40cqi; }
  .tile:not(:has(.alert-reading)) .am-signature { grid-column: 1 / -1; width: 70%; justify-self: center; }
  @container tile (max-width: 268px) {
    .tile { grid-template-columns: auto minmax(0, 1fr); gap: 12px 9px; --am-tile-padding-block: 12px; padding-inline: 12px; }
    .tile .am-signature { grid-column: 2; width: 53%; }
    .tile-chevron { display: none; }
    .alert-reading { font-size: 24px; }
    .name { font-size: var(--signature-name-font-size, 14px); }
    .message { font-size: 12px; }
  }

  .band-toggle { display: block; width: 100%; --primary-color: var(--coral); }
  .band-toggle::part(base) {
    width: 100%; height: auto; min-height: 48px; padding: 7px 14px; border: 0; border-radius: 0;
    color: var(--primary-text-color);
    background: radial-gradient(ellipse 66% 190% at 45% 28%, var(--glow), transparent 90%);
  }
  .band-toggle::part(label) { flex: 1; min-width: 0; width: 100%; }
  .band-toggle::part(base):focus-visible { outline: 2px solid var(--coral); outline-offset: -3px; }
  .band-heading { display: flex; align-items: center; gap: 10px; font-size: 16px; }
  .band-heading strong { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .short-total { display: none; }
  .band-heading ha-icon { color: var(--coral); --mdc-icon-size: 19px; }
  .band-heading small, .band-heading ha-icon:last-child { color: var(--secondary-text-color); }
  .band-toggle[aria-expanded="true"] ha-icon:last-child { transform: rotate(180deg); }
  .band-wave { flex: 1; display: flex; gap: .45%; min-width: 0; }
  .band-wave .am-signature { flex: 1; transform: scaleY(.8); }
  .band-wave .am-signature:first-child, .band-wave .am-signature:last-child { transform: scaleY(.42); }
  .band-wave .am-signature:first-child { mask-image: linear-gradient(to right, #0003, black); }
  .band-wave .am-signature:last-child { mask-image: linear-gradient(to left, #0003, black); }
  .band .tiles { gap: 0; border-top: 1px solid var(--divider-color); }
  .band .alert-tile { max-width: none; background: none; border: none; border-radius: 0; box-shadow: none; }
  .band .tile { display: flex; min-height: 74px; gap: 10px; padding: 12px 14px; }
  .band .alert-reading { font-size: 21px; max-width: 40%; }
  .band .alert-reading small { font-size: 13px; }
  .band .tiles > :not(:first-child) .tile::before, .band .more::before {
    content: ""; position: absolute; inset: 18% auto 18% 0; width: 1px; background: var(--divider-color);
  }
  @container tile (max-width: 294px) {
    /* Only reserve a second row if a visible item needs room for a reading. */
    .band :where(.tiles:has(.alert-reading)) .tile {
      display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 6px; padding: 12px;
    }
    .band .content { grid-area: 2 / 1 / 3 / 3; }
    .band .alert-reading { grid-area: 1 / 2; max-width: 100%; text-align: end; }
  }
  .tile-tail > .overflow {
    flex: 0 0 ${OVERFLOW_WIDTH}px; align-self: stretch;
    background: transparent; border: none; box-shadow: none;
  }
  .more {
    justify-content: center; min-height: 44px; gap: 3px; color: var(--secondary-text-color);
    --ha-ripple-color: var(--secondary-text-color); font-size: 15px; font-weight: 500; --mdc-icon-size: 18px;
  }
  .status { padding: 12px; color: var(--secondary-text-color); font-size: 14px; }
  @container dashboard (max-width: ${STACK_WIDTH}px) {
    .band-heading { gap: 8px; font-size: 14px; }
    .band-wave .am-signature:not(:nth-child(2)) { display: none; }
    .band .tiles { flex-direction: column; }
    .band .alert-tile, .band .tile-tail > .overflow { flex: auto; }
    .band .tile { display: flex; min-height: 66px; padding: 10px 12px; gap: 9px; }
    .band .alert-reading { max-width: 35%; font-size: 19px; }
    .band .tiles > :not(:first-child) .tile::before, .band .more::before {
      inset: 0 14px auto 61px; width: auto; height: 1px;
    }
    .band .more::before { inset-inline: 0; }
  }
  @container dashboard (max-width: 451px) {
    .alert-tile { max-width: 390px; }
    .tile {
      min-height: 80px; grid-template-columns: auto minmax(0, 1fr) auto; grid-template-rows: auto auto;
      --am-tile-padding-block: 10px; padding-inline: 12px; gap: 2px 9px;
    }
    .tile-chevron { display: none; }
    .alert-icons, .content { grid-row: 1 / 3; }
    .alert-reading { grid-area: 1 / 3; font-size: 20px; text-align: end; max-width: 30cqi; }
    .tile .am-signature, .tile:not(:has(.alert-reading)) .am-signature { grid-area: 2 / 3; height: 22px; width: min(76px, 25cqi); transform: scaleY(.6); }
    .tile:not(:has(.alert-reading)) .am-signature { grid-row: 1 / 3; }
    .name { font-size: var(--signature-name-font-size, 14px); }
    .message { font-size: 12px; }
  }
  @container dashboard (max-width: 409px) {
    .total { display: none; }
    .short-total { display: block; }
  }
  @container dashboard (max-width: 319px) {
    .band-heading small { display: none; }
  }
  @container tile (max-width: 198px) {
    .tile { --am-tile-padding-block: 8px; padding-inline: 8px; grid-template-columns: auto minmax(0, 1fr); }
    .content, .alert-icons { grid-row: 1; }
    .alert-reading { grid-area: 2 / 1 / 3 / 3; text-align: start; max-width: 50%; }
    .tile .am-signature, .tile:not(:has(.alert-reading)) .am-signature { grid-area: 2 / 2; width: min(64px, 38cqi); }
  }

  ${alertMeterStyles}
  .tile:has(.battery-gauge) .name {
    white-space: normal; overflow-wrap: anywhere;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  }
  .battery-gauge { min-width: 0; color: var(--secondary-text-color); font-size: 12px; }
  .battery-summary {
    display: grid; grid-area: 2 / 1 / 3 / -1; align-items: center;
    grid-template-columns: auto minmax(0, 1fr) auto; gap: 6px 12px;
  }
  .tile:has(.battery-summary) { row-gap: 8px; grid-template-rows: 1fr auto; }
  .tile:has(.battery-summary) .alert-icons, .tile:has(.battery-summary) .content { grid-row: 1; }
  .tile:has(.battery-summary) .content { grid-column: 2 / -2; }
  .battery-summary .alert-reading {
    grid-area: 1 / 1; max-width: none; font-size: clamp(26px, 10cqi, 32px); font-weight: 700; line-height: 1.05;
  }
  .battery-summary .alert-reading small { font-size: .6em; }
  .tile .battery-summary .am-signature {
    grid-area: 1 / 2; justify-self: center; width: min(100%, 74px); height: 24px;
    transform: scaleY(.48); opacity: .6;
  }
  .battery-summary .battery-gauge { display: contents; }
  .battery-summary .battery-gauge span { grid-area: 1 / 3; text-align: end; }
  .battery-summary .am-meter { grid-area: 2 / 1 / 3 / -1; }
  .band .battery-gauge { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
  .band .am-meter { flex: 1; min-width: 0; }
  .band .tile:has(.battery-gauge) .alert-reading { font-size: 25px; font-weight: 700; }
  @container tile (max-width: 268px) {
    .tile:has(.battery-summary) .content { grid-column: 2 / -1; }
    .battery-summary { column-gap: 6px; }
  }
  @container tile (max-width: 200px) {
    .tile .battery-summary .am-signature { display: none; }
    .battery-summary { grid-template-columns: auto minmax(0, 1fr); }
    .battery-summary .battery-gauge span { grid-column: 2; }
  }
`;
