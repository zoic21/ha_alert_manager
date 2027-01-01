import { signatureCardStyles } from "./signature-styles.js";
import { ALERT_MANAGER_CORAL, ALERT_APPEARANCE, alertThemeColor } from "../utils/constants.js";
import { OVERFLOW_WIDTH, STACK_WIDTH, TILE_GAP, TILE_HEIGHT } from "../dashboard/layout.js";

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
  /* Size the surface including its border. The same row also fits legacy
     alert_styles with a 54px link and a 1px card border. */
  .tiles .alert-tile, .tile-tail > .overflow { height: ${TILE_HEIGHT}px; }
  .tiles a { height: 100%; min-height: 0; }
  .alert-tile .tile {
    display: grid; grid-auto-flow: column; grid-template-columns: auto minmax(0, 1fr);
    gap: 8px; padding: 0 9px;
  }
  .content { min-width: 0; }
  .tile .name, .message, .age, .alert-reading, .message-text {
    display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .name {
    font-size: var(--signature-name-font-size, 14px); font-weight: var(--signature-font-weight-semibold, 600);
    letter-spacing: -.2px; line-height: 1.3;
  }
  .tile-meta { display: flex; align-items: center; gap: 10px; margin-top: 1px; }
  .message { color: var(--secondary-text-color); font-size: var(--signature-secondary-font-size, 13px); line-height: 1.25; }
  .tile .with-age { font-size: 12px; line-height: 15px; }
  .age { font-size: var(--signature-caption-font-size, 12px); }
  .alert-reading {
    color: var(--primary-text-color);
    font-size: 17px; font-weight: 600; line-height: 1.2;
    max-width: 33cqi;
  }
  .alert-reading small { font-size: 12px; font-weight: 500; }
  .tile-chevron { color: var(--secondary-text-color); --mdc-icon-size: 16px; }
  .alert-icons {
    display: flex; align-items: center; justify-content: center;
    position: relative; width: 36px; height: 36px;
    border-radius: var(--signature-icon-border-radius, 12px); background: color-mix(in srgb, var(--alert-icon-color) 14%, transparent);
  }
  .alert-icon { color: var(--alert-icon-color); --mdc-icon-size: 22px; }
  .tile .battery-badge {
    display: flex; width: auto; gap: 2px; padding: 0 9px 0 6px; box-sizing: border-box;
    background: color-mix(in srgb, var(--alert-icon-color) 16%, transparent);
  }
  .battery-badge .alert-icon { --mdc-icon-size: 18px; }
  .battery-badge .alert-reading { font-size: 21px; font-weight: 700; letter-spacing: -.4px; }
  [data-automatic-colors] .battery-badge :is(.alert-icon, .alert-reading) {
    color: color-mix(in srgb, var(--alert-icon-color) 38%, var(--primary-text-color));
  }
  .types { flex-wrap: wrap; }
  .types:has(.alert-icon + .alert-icon) .alert-icon { --mdc-icon-size: 16px; }
  .types .alert-icon:nth-of-type(n+5) { display: none; }
  .alert-count {
    position: absolute; top: -4px; inset-inline-end: -4px;
    padding: 0 4px; min-width: 17px; box-sizing: border-box; border-radius: 10px;
    font-size: 11px; font-weight: 600; line-height: 17px; text-align: center;
    color: var(--card-background-color); background: var(--primary-text-color);
  }
  /* The badge shows the count. Keep the localized count for assistive technology. */
  [data-grouped="true"] .alert-reading {
    position: absolute; width: 1px; height: 1px; clip-path: inset(50%);
  }
  ${Object.entries(ALERT_APPEARANCE).map(([type, { color }]) => (
    `:where([data-automatic-colors]) [data-alert-type="${type}"] { --alert-icon-color: ${alertThemeColor(color)}; }`
  )).join("\n  ")}

  .am-signature { display: flex; align-items: center; justify-content: space-between; direction: ltr; }
  .am-signature i {
    width: 2.4%; border-radius: 8px;
    background: linear-gradient(color-mix(in srgb, var(--coral) 74%, var(--primary-text-color)), var(--coral));
    box-shadow: 0 0 8px color-mix(in srgb, var(--coral) 34%, transparent);
  }
  .tile .am-signature {
    flex: 1 0 34px; max-width: 76px; height: 16px; transform: scaleY(.46); opacity: .72;
  }
  @container tile (max-width: 300px) {
    .tile-chevron { display: none; }
    .alert-tile .tile { gap: 6px; padding-inline: 8px; }
    .tile .name { font-size: var(--signature-name-font-size, 13px); }
    .tile .message { font-size: 12px; }
    .tile-meta { gap: 6px; }
  }
  @container tile (max-width: 240px) {
    .tile .battery-badge { padding-inline: 4px 6px; }
    .battery-badge .alert-reading { font-size: 18px; }
    .tile > .alert-reading { font-size: 14px; }
    .tile .am-signature { flex-basis: 26px; max-width: 40%; }
  }
  @container tile (max-width: 198px) {
    .tile .am-signature { display: none; }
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
  .band .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(183px, 1fr)); gap: 0; border-top: 1px solid var(--divider-color); }
  .band .alert-tile { max-width: none; background: none; border: none; border-radius: 0; box-shadow: none; }
  .band .tiles > :not(:first-child) .tile::before, .band .more::before {
    content: ""; position: absolute; inset: 18% auto 18% 0; width: 1px; background: var(--divider-color);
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
    .band .tiles { grid-template-columns: minmax(0, 1fr); }
    .band .tiles > :not(:first-child) .tile::before, .band .more::before {
      inset: 0 14px auto 61px; width: auto; height: 1px;
    }
    .band .more::before { inset-inline: 0; }
  }
  @container dashboard (max-width: 451px) {
    .alert-tile { max-width: 390px; }
  }
  @container dashboard (max-width: 409px) {
    .total { display: none; }
    .short-total { display: block; }
  }
  @container dashboard (max-width: 319px) {
    .band-heading small { display: none; }
  }
`;
