export const coherenceStyles = `
  .am-coherence .co-banner {
    overflow: visible;
    padding: 8px 18px 4px;
    background-image: radial-gradient(ellipse 75% 180% at 24% 26%, color-mix(in srgb, var(--symbol) 11%, transparent), transparent);
    border-color: var(--signature-card-border-color, color-mix(in srgb, var(--symbol) 12%, var(--divider-color)));
  }
  .co-clear { --symbol: var(--success-color); --primary-color: var(--symbol); }
  .co-recent > ha-icon { color: var(--success-color); }
  .co-partial { --symbol: var(--warning-color); }
  .co-idle { --symbol: var(--secondary-text-color); }
  .co-busy, .co-proposal, .co-editor { --symbol: var(--primary-color); }
  .co-top { display: grid; grid-template-columns: minmax(0, 1.24fr) minmax(90px, .85fr) minmax(max-content, 1fr); align-items: center; gap: 12px; min-height: 84px; }
  .co-heading, .co-toolbar, .co-section, .co-recent, .co-exclusion, .co-use {
    display: flex; align-items: center; gap: 12px; min-width: 0;
  }
  .co-top .am-symbol { width: 46px; height: 46px; }
  .co-top .co-heading strong { font-size: var(--ha-font-size-xl, 20px); }
  .co-toolbar { justify-content: flex-end; gap: 4px; }
  .co-toolbar [role="button"] { text-align: end; padding: 8px; }
  .co-toolbar [data-action="scan-coherence"] { color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 10%, transparent); border-radius: 50%; }
  .co-toolbar ha-button[data-action] { background: transparent; }
  .co-links { border-top: 1px solid var(--divider-color); display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); padding: 4px 0; }
  .co-links ha-button { min-width: 0; position: relative; }
  .co-links ha-button + ha-button::before { content: ""; position: absolute; inset-inline-start: 0; top: 28%; height: 44%; border-inline-start: 1px solid var(--divider-color); }
  .co-links ha-button::part(base) { min-height: 42px; height: auto; padding: 4px; }
  .co-links ha-button::part(label) { white-space: normal; overflow-wrap: anywhere; }
  .am-coherence .am-search, .co-warning { display: block; margin-top: 16px; }
  .am-coherence .am-search ha-input-search { display: block; width: 100%; }
  .co-warning span { display: block; }
  .side-drawer-backdrop.co-backdrop { display: block; position: fixed; inset: 0; z-index: 5; background: rgba(0,0,0,.32); }
  .co-section { justify-content: space-between; margin: 20px 2px 10px; }
  .co-section h2 { display: flex; align-items: center; gap: 8px; }
  .co-section h2 span { font-size: var(--ha-font-size-s, 13px); padding: 2px 6px; border-radius: 7px; color: var(--secondary-text-color); background: var(--secondary-background-color); }
  .am-coherence .co-proposal {
    border-radius: var(--ha-border-radius-2xl, 20px);
    background-image: radial-gradient(ellipse 65% 240% at 0% 0%, color-mix(in srgb, var(--symbol) 5%, transparent), transparent);
  }
  .co-heading > ha-icon, .co-review > ha-icon { color: var(--secondary-text-color); }
  .co-pair { display: grid; gap: 8px; margin-top: 14px; padding-inline-start: 4px; }
  .co-pair code { position: relative; padding-inline-start: 24px; color: var(--secondary-text-color); }
  .co-pair code::before { content: ""; position: absolute; inset-inline-start: 0; top: .36em; width: 9px; height: 9px; border-radius: 50%; box-sizing: border-box; border: 2px solid currentColor; }
  .co-pair code:first-child::after { content: ""; position: absolute; inset-inline-start: 4px; top: calc(.36em + 9px); height: calc(100% - 1px); border-inline-start: 1px solid var(--divider-color); }
  .co-pair code + code, .co-link { color: var(--primary-color); }
  .co-pair code + code::before { background: currentColor; box-shadow: 0 0 0 4px color-mix(in srgb, currentColor 14%, transparent); }
  .co-pair code, .co-block code, .co-exclusion code { display: block; font-size: var(--ha-font-size-s, 13px); line-height: 1.45; overflow-wrap: anywhere; }
  .am-coherence .co-list { padding: 0; --symbol: var(--secondary-text-color); }
  .am-coherence .co-review { display: grid; grid-template-columns: auto minmax(0,1fr) minmax(auto, 40%) auto auto; align-items: center; gap: 12px; border-radius: 0; }
  .co-review, .co-recent { padding: 14px 16px; }
  .co-review + .co-review, .co-recent + .co-recent, .co-exclusion + .co-exclusion, .co-use { border-top: 1px solid var(--divider-color); }
  .co-review > small { overflow-wrap: anywhere; text-align: end; }
  .co-recent .co-pair { margin: 0; }
  .co-exclusion { justify-content: space-between; padding-block: 8px; }
  .co-editor .entity-replacement-content { align-content: start; grid-template-columns: minmax(0, 1fr); padding: 16px; gap: 16px; }
  .co-block { border-radius: var(--ha-border-radius-xl, 16px); background: color-mix(in srgb, var(--primary-text-color) 5%, transparent); padding: 14px; }
  .co-use { padding-block: 8px; }
  .co-use:last-child { padding-bottom: 0; }
  .co-block > strong { display: block; margin-bottom: 8px; }
  .co-block > .co-pair { margin-bottom: 12px; }
  .co-editor small { display: block; color: var(--secondary-text-color); font-size: var(--ha-font-size-s, 13px); line-height: 1.45; }
  .co-editor .entity-replacement-row { flex: 1; cursor: pointer; }
  .co-editor .entity-replacement-row strong { font-weight: var(--ha-font-weight-medium, 500); }
  .co-editor .entity-replacement-content > ha-button { justify-self: start; }
  .co-editor ha-dialog-header [slot="actionItems"]::part(base) { padding-inline: 12px; }
`;
