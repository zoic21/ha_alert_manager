import { automaticConfig, automaticPacks } from "./automatic-fixtures.mjs";
import { automaticPackToDraft } from "../frontend-src/components/configuration-yaml.js";
import assert from "node:assert/strict";
import test from "node:test";

import { handleAutomaticAction, hydrateAutomaticControls, renderAutomatic, renderAutomaticConfigurationDrawer } from "../frontend-src/views/automatic.js";
import {
  renderBackupRestoreDialog, renderConfigBackups,
} from "../frontend-src/components/config-backups.js";
import {
  mountConfigurationDrawer, renderConfigurationDrawer, renderConfigurationRemove,
  replaceConfigurationDrawer, revealAddedRow,
} from "../frontend-src/components/configuration-drawer.js";
import { MDI_CLOSE } from "../frontend-src/utils/constants.js";
import {
  groupEntityRenames, renderCoherence, renderDeletedEntitiesDrawer, renderEntityRenamesDrawer,
} from "../frontend-src/views/coherence.js";
import { renderHistory } from "../frontend-src/views/history.js";
import {
  renderOverview, startupBannerMarkup, startupStatusText,
} from "../frontend-src/views/overview.js";
import {
  handleSettingsAction,
  renderSettings,
  renderRuntimeStatistics,
  formatStatisticsTime,
  formatStorageSize,
  refreshNotificationProfileUsage,
} from "../frontend-src/views/settings.js";

const t = (key) => key;

test("entity exceptions use escaped native names instead of legacy friendly names", () => {
  const packs = automaticPacks();
  const config = { automatic: automaticConfig() };
  config.automatic.battery.entity_overrides = { "sensor.source": { threshold: 12 } };
  const draft = Object.fromEntries(packs.map((pack) => [pack.id, automaticPackToDraft(pack, config.automatic[pack.id])]));
  const markup = renderAutomatic({
    availablePacks: packs, config, draft, t,
    configurationDrawer: { kind: "automatic", id: "battery", expandedExceptions: new WeakSet() },
    hass: {
      states: { "sensor.source": { attributes: { friendly_name: "Legacy name" } } },
      formatEntityName: () => "Device <native> Battery",
    },
  });
  assert.match(markup, /header="Device &lt;native&gt; Battery"/);
  assert.doesNotMatch(markup, /Legacy name|header="Device <native>/);
});

test("overview rendering uses only its explicit view context", () => {
  let tableCall;
  const markup = renderOverview({
    alerts: {
      active_count: 2,
      pending_count: 1,
      acknowledge_count: 3,
      tracked_count: 20,
    },
    selectedStatuses: ["active"],
    pageMessages: "<ha-alert>notice</ha-alert>",
    rows: [{ id: "alert-1" }],
    renderAlertTable: (...args) => {
      tableCall = args;
      return `<table-view>${args[2]}</table-view>`;
    },
    t,
  });

  assert.equal(tableCall[0], "overview");
  assert.deepEqual(tableCall[1], [{ id: "alert-1" }]);
  assert.match(markup, /data-summary="active"[^>]*aria-pressed="true"/);
  assert.match(markup, /<strong class="danger">2<\/strong>/);
  assert.match(markup, /<strong>20<\/strong>/);
});

test("overview startup banner follows the transactional runtime phase", () => {
  const startup = {
    in_progress: true,
    stabilization_until: "2026-09-04T10:02:00+00:00",
  };
  const now = Date.parse("2026-09-04T10:00:01+00:00");
  const translate = (key, replacements = {}) => (
    `${key}:${replacements.duration ?? ""}`
  );

  assert.equal(
    startupStatusText(startup, translate, (seconds) => `${seconds} s`, now),
    "overview.startup_in_progress:119 s",
  );
  assert.match(
    startupBannerMarkup(startup, translate, (seconds) => `${seconds} s`, now),
    /<ha-alert[^>]*alert-type="info"[^>]*role="status"/,
  );
  assert.equal(
    startupStatusText(startup, translate, String, Date.parse(startup.stabilization_until)),
    "overview.startup_waiting:",
  );
  assert.equal(startupBannerMarkup({ in_progress: false }, translate, String, now), "");
});

test("overview hides the provisional tracked total during startup", () => {
  const markup = renderOverview({
    alerts: {
      active_count: 0,
      pending_count: 0,
      acknowledge_count: 0,
      tracked_count: 3,
      startup: { in_progress: true, stabilization_until: null },
    },
    selectedStatuses: [],
    pageMessages: "",
    durationText: String,
    rows: [],
    renderAlertTable: (_kind, _rows, header) => header,
    t,
  });

  assert.match(markup, /data-summary="tracked"[\s\S]*<strong class="summary-calculating" title="overview\.summary_tracked_calculating">overview\.summary_tracked_calculating<\/strong>/);
  assert.doesNotMatch(markup, /data-summary="tracked"[\s\S]*<strong>3<\/strong>/);
});

test("history rendering handles enabled and disabled states without panel state", () => {
  const disabled = renderHistory({
    limit: 0,
    events: [],
    pageMessages: "",
    rows: [],
    renderAlertTable() { throw new Error("table must not render"); },
    t,
  });
  assert.match(disabled, /history.disabled_title/);

  const enabled = renderHistory({
    limit: 100,
    events: [{ id: "event-1" }],
    pageMessages: "<messages></messages>",
    rows: [{ id: "row-1" }],
    renderAlertTable: (kind, rows, header) => `${kind}:${rows[0].id}:${header}`,
    t,
  });
  assert.match(enabled, /^history:row-1:<messages><\/messages>/);
  assert.match(enabled, /class="panel history-panel"/);
  assert.match(enabled, /history\.title/);
  assert.match(enabled, /data-action="clear-history"/);
});

test("coherence rendering receives scan state and statistics explicitly", () => {
  const empty = renderCoherence({
    result: null,
    loading: true,
    pageMessages: "",
    statsMarkup: "",
    t,
  });
  assert.match(empty, /data-action="scan-coherence" disabled/);
  assert.match(empty, /coherence.scanning/);
  assert.match(empty, /appearance="outlined" data-action="open-deleted-entities"/);

  const scanned = renderCoherence({
    result: { issue_count: 1 },
    loading: false,
    pageMessages: "<ha-alert>ok</ha-alert>",
    statsMarkup: "<strong>1</strong>",
    t,
  });
  assert.match(scanned, /data-coherence-table-page/);
  assert.match(scanned, /<strong>1<\/strong>/);
});

test("deleted entity drawer renders retained registry entries safely", () => {
  const markup = renderDeletedEntitiesDrawer({
    data: {
      entities: [{
        entity_id: "sensor.deleted_<unsafe>",
        name: "Old sensor",
        platform: "test",
        deleted_at: "2026-08-24T12:00:00+00:00",
      }],
    },
    loading: false,
    error: null,
    formatDate: () => "24/08/2026 12:00:00",
    t,
  });

  assert.match(markup, /class="side-drawer deleted-entities-drawer"/);
  assert.match(markup, /sensor\.deleted_&lt;unsafe&gt;/);
  assert.match(markup, /Old sensor/);
  assert.match(markup, /24\/08\/2026 12:00:00/);
  assert.doesNotMatch(markup, /sensor\.deleted_<unsafe>/);
});

test("rename history groups stable identities and keeps reused IDs and unknown identities separate", () => {
  const events = [
    { registry_entry_id: "first", old_entity_id: "sensor.middle", new_entity_id: "sensor.original", current_entity_id: null },
    { registry_entry_id: "second", old_entity_id: "sensor.original", new_entity_id: "sensor.other", current_entity_id: "sensor.other" },
    { registry_entry_id: "first", old_entity_id: "sensor.original", new_entity_id: "sensor.middle", current_entity_id: null },
    { registry_entry_id: null, old_entity_id: "sensor.unknown", new_entity_id: "sensor.original" },
    { registry_entry_id: null, old_entity_id: "sensor.original", new_entity_id: "sensor.unknown" },
  ];
  const snapshot = structuredClone(events);
  assert.deepEqual(groupEntityRenames(events), [
    [events[0], events[2]], [events[1]], [events[3]], [events[4]],
  ]);
  assert.deepEqual(events, snapshot);
});

test("rename history summarizes initial to final IDs and expands all steps chronologically", () => {
  const events = [
    { old_entity_id: "sensor.middle_2", new_entity_id: "sensor.final", renamed_at: "2026-10-03T12:03:00+00:00" },
    { old_entity_id: "sensor.middle_1", new_entity_id: "sensor.middle_2", renamed_at: "2026-10-03T12:02:00+00:00" },
    { old_entity_id: "sensor.initial", new_entity_id: "sensor.middle_1", renamed_at: "2026-10-03T12:01:00+00:00" },
  ].map((entry) => ({ ...entry, registry_entry_id: "same-entity", current_entity_id: "sensor.final" }));
  const markup = renderEntityRenamesDrawer({
    data: { renames: events }, formatDate: (value) => `date:${value}`,
    t: (key, values) => key === "coherence.entity_renames.changes" ? `Renames: ${values.count}` : key,
  });
  assert.equal((markup.match(/<ha-expansion-panel/g) ?? []).length, 1);
  assert.match(markup, /<ha-expansion-panel left-chevron>/);
  assert.doesNotMatch(markup, /<ha-expansion-panel[^>]*\bexpanded\b/);
  const summary = markup.slice(markup.indexOf('slot="header"'), markup.indexOf('<ol class="entity-rename-steps">'));
  assert.match(summary, /<code[^>]*>sensor.initial<\/code>/);
  assert.match(summary, /<code[^>]*>sensor.final<\/code>/);
  assert.match(summary, /Renames: 3/);
  assert.match(summary, /date:2026-10-03T12:03:00\+00:00/);
  assert.doesNotMatch(summary, /sensor.middle/);
  const steps = markup.match(/<ol class="entity-rename-steps">([\s\S]*?)<\/ol>/)[1];
  assert.equal((steps.match(/<li /g) ?? []).length, 3);
  assert.ok(steps.indexOf("12:01:00") < steps.indexOf("12:02:00"));
  assert.ok(steps.indexOf("12:02:00") < steps.indexOf("12:03:00"));
  assert.match(steps, /sensor.middle_1/);
  assert.match(steps, /sensor.middle_2/);
  assert.match(markup, /<\/ha-expansion-panel>\s*<ha-icon-button data-action="more-info" data-entity-id="sensor.final"/);
  assert.deepEqual(events.map((entry) => entry.new_entity_id), ["sensor.final", "sensor.middle_2", "sensor.middle_1"]);
});

test("rename history retains every step when an entity returns to its original ID", () => {
  const markup = renderEntityRenamesDrawer({
    data: { renames: [
      { old_entity_id: "sensor.temporary", new_entity_id: "sensor.original", registry_entry_id: "same-entity", renamed_at: "later" },
      { old_entity_id: "sensor.original", new_entity_id: "sensor.temporary", registry_entry_id: "same-entity", renamed_at: "earlier" },
    ] }, formatDate: (value) => value, t,
  });
  const summary = markup.slice(markup.indexOf('slot="header"'), markup.indexOf('<ol class="entity-rename-steps">'));
  assert.equal((summary.match(/>sensor.original<\/code>/g) ?? []).length, 2);
  assert.doesNotMatch(summary, /sensor.temporary/);
  assert.equal((markup.match(/<li class="entity-rename-step">/g) ?? []).length, 2);
});

test("rename history shows escaped IDs and a separate information icon outside the expandable row", () => {
  const markup = renderEntityRenamesDrawer({
    data: { renames: [{
      old_entity_id: "sensor.old_<unsafe>",
      new_entity_id: "sensor.intermediate",
      current_entity_id: "sensor.current",
      renamed_at: "2026-10-03T12:00:00+00:00",
    }, {
      old_entity_id: "sensor.deleted_old",
      new_entity_id: "sensor.deleted_new",
      current_entity_id: null,
      renamed_at: "2026-10-02T12:00:00+00:00",
    }] },
    formatDate: (value) => `date:${value}`,
    t,
  });
  assert.match(markup, /sensor\.old_&lt;unsafe&gt;/);
  assert.match(markup, /<code[^>]*>sensor\.intermediate<\/code>/);
  assert.match(markup, /<ha-icon-button data-action="more-info" data-entity-id="sensor.current"/);
  assert.match(markup, /<ha-icon icon="mdi:information-outline"><\/ha-icon><\/ha-icon-button>/);
  assert.match(markup, /data-entity-id="" disabled/);
  assert.equal((markup.match(/<ha-expansion-panel left-chevron>/g) ?? []).length, 2);
  assert.match(markup, /aria-label="coherence.entity_renames.more_info"/);
  assert.ok(markup.indexOf('data-action="more-info"') > markup.indexOf("</time>"));
  assert.match(markup, /date:2026-10-03T12:00:00\+00:00/);
  assert.doesNotMatch(markup, /sensor\.old_<unsafe>|<ha-button/);
});

test("rename history supports loading, errors, empty history and native mobile close", () => {
  const render = (values) => renderEntityRenamesDrawer({ formatDate: (value) => value, t, ...values });
  assert.match(render({ loading: true }), /coherence.entity_renames.loading/);
  assert.match(render({ error: "<offline>" }), /<ha-alert alert-type="error">&lt;offline&gt;<\/ha-alert>/);
  assert.match(render({ data: { renames: [] } }), /coherence.entity_renames.empty/);
  const mobile = render({ bottomSheetTag: "ha-resizable-bottom-sheet" });
  assert.match(mobile, /^<ha-resizable-bottom-sheet/);
  assert.match(mobile, /data-close-action="close-entity-renames"/);
  assert.doesNotMatch(mobile, /side-drawer-backdrop/);
});

test("mobile drawers use Home Assistant's snap bottom sheet with a leading close button", () => {
  const configuration = renderConfigurationDrawer({
    title: "Configuration",
    ariaLabel: "Fermer",
    content: "<div>Contenu</div>",
    saveAction: "save-settings",
    saveLabel: "Enregistrer",
    busy: false,
    bottomSheetTag: "ha-snap-bottom-sheet",
  });
  const deletedEntities = renderDeletedEntitiesDrawer({
    data: { entities: [] },
    loading: false,
    error: null,
    formatDate: (value) => value,
    bottomSheetTag: "ha-snap-bottom-sheet",
    t,
  });

  for (const markup of [configuration, deletedEntities]) {
    assert.match(markup, /^<ha-snap-bottom-sheet[^>]* dismissable>/);
    assert.match(markup, /class="side-drawer-bottom-sheet"/);
    assert.match(markup, /<ha-icon-button slot="navigationIcon"/);
    assert.doesNotMatch(markup, /side-drawer-backdrop/);
  }
  assert.match(configuration, /data-close-action="close-configuration-drawer"/);
  assert.match(deletedEntities, /data-close-action="close-deleted-entities"/);
});

test("updating a mobile configuration drawer preserves its native bottom sheet", () => {
  const revealed = [];
  const nextScroller = {
    scrollTop: 0,
    querySelector: (selector) => ({
      scrollIntoView: (options) => revealed.push({ selector, options }),
    }),
  };
  const nextDrawer = {
    querySelector: (selector) => (
      selector === ".side-drawer-form" ? nextScroller : null
    ),
  };
  const nextBottomSheet = {
    querySelector: (selector) => (
      selector === ".configuration-drawer" ? nextDrawer : null
    ),
  };
  const template = {
    content: {
      querySelector: (selector) => (
        selector === ".side-drawer-bottom-sheet" ? nextBottomSheet : null
      ),
    },
    set innerHTML(value) { this.markup = value; },
  };
  const originalDocument = globalThis.document;
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
  const animationFrames = [];
  globalThis.document = {
    createElement: (tagName) => {
      assert.equal(tagName, "template");
      return template;
    },
  };
  globalThis.requestAnimationFrame = (callback) => {
    animationFrames.push(callback);
  };
  let replacement;
  let bottomSheetRemoved = false;
  let fallbackInserted = false;
  const currentScroller = { scrollTop: 246 };
  const currentDrawer = {
    querySelector: (selector) => (
      selector === ".side-drawer-form" ? currentScroller : null
    ),
    replaceWith: (node) => { replacement = node; },
  };
  const currentBottomSheet = {
    querySelector: (selector) => (
      selector === ".configuration-drawer" ? currentDrawer : null
    ),
    remove: () => { bottomSheetRemoved = true; },
  };
  const root = {
    querySelector: (selector) => (
      selector === ".side-drawer-bottom-sheet" ? currentBottomSheet : null
    ),
    insertAdjacentHTML: () => { fallbackInserted = true; },
  };

  try {
    replaceConfigurationDrawer(
      root,
      '<ha-resizable-bottom-sheet class="side-drawer-bottom-sheet"><ha-card class="configuration-drawer"></ha-card></ha-resizable-bottom-sheet>',
    );
    nextScroller.scrollTop = 0;
    animationFrames.shift()();
    assert.equal(nextScroller.scrollTop, 246);
    nextScroller.scrollTop = 0;
    animationFrames.shift()();
    assert.deepEqual(revealed, []);
    replaceConfigurationDrawer(root, template.markup, '[data-notification-exception="1"]');
    assert.deepEqual(revealed, []);
    animationFrames.shift()();
    assert.deepEqual(revealed, []);
    animationFrames.shift()();
    assert.deepEqual(revealed, []);
    animationFrames.shift()();
    assert.deepEqual(revealed, [{
      selector: '[data-notification-exception="1"]', options: { block: "nearest" },
    }]);
  } finally {
    globalThis.document = originalDocument;
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
  }

  assert.equal(replacement, nextDrawer);
  assert.equal(bottomSheetRemoved, false);
  assert.equal(fallbackInserted, false);
  assert.equal(nextScroller.scrollTop, 246);
  assert.match(template.markup, /^<ha-resizable-bottom-sheet/);
});

test("automatic rendering is pure and places defaults with sparse exceptions", () => {
  const config = { automatic: automaticConfig() };
  config.automatic.battery.device_overrides = { "device-1": { threshold: 15 } };
  const packs = automaticPacks();
  const context = { availablePacks: packs, config, draft: Object.fromEntries(packs.map((pack) => [pack.id, automaticPackToDraft(pack, config.automatic[pack.id])])), configurationDrawer: { kind: "automatic", id: "battery" }, t };
  const before = structuredClone(context.draft);
  const markup = renderAutomatic(context);
  assert.deepEqual(context.draft, before);
  assert.match(markup, /^<ha-card id="settings-section-automatic" outlined/);
  assert.match(markup, /auto-battery-enabled[^>]*checked/);
  assert.match(markup, /<ha-icon-button data-action="open-automatic-configuration" data-pack-id="battery" aria-label="settings.configure_aria" title="buttons.configuration"><ha-icon icon="mdi:cog"><\/ha-icon><\/ha-icon-button><ha-switch id="auto-battery-enabled"/);
  assert.doesNotMatch(markup, /<ha-button[^>]*data-action="open-automatic-configuration"/);
  assert.match(markup, /auto-battery-delay/);
  assert.match(markup, /auto-battery-threshold/);
  assert.match(markup, /auto-battery-device_overrides-target-0/);
  assert.match(markup, /<\/section><\/div><div class="side-drawer-backdrop/);
  assert.match(markup, /data-action="remove-pack-map-row"/);
  assert.doesNotMatch(markup, /data-action="inherit-pack-row"/);
  assert.doesNotMatch(markup, /automatic.inherited_value/);
});

test("instability previews inherit pack defaults, then source and target settings without changing exceptions", () => {
  const packs = automaticPacks();
  const config = { automatic: automaticConfig() };
  const pack = config.automatic.flapping;
  pack.device_overrides = { dev: { window: 1200 } };
  pack.source_packs.unavailable = {
    occurrences: 4, device_overrides: { dev: { window: 600 } },
    entity_overrides: { "sensor.a": { recovery: 60 } },
  };
  const draft = { flapping: automaticPackToDraft(packs.find((p) => p.id === "flapping"), pack) };
  const before = structuredClone(draft);
  const markup = renderAutomaticConfigurationDrawer({
    availablePacks: packs, config, draft, configurationDrawer: { kind: "automatic", id: "flapping", sourceId: "unavailable" },
    hass: { entities: { "sensor.a": { device_id: "dev" } } },
    t: (key, args) => key.startsWith("duration.") ? `${args.count} ${key[9]}`
      : key === "automatic.instability_summary" ? `${args.count} times in ${args.window}, quiet for ${args.recovery}` : key,
  });
  assert.match(markup, /data-pack-summary>4 times in 1 h, quiet for 30 m/);
  assert.match(markup, /secondary="automatic.monitoring_enabled · 4 times in 10 m, quiet for 1 m"/);
  assert.deepEqual(draft, before);
});

test("flapping source contexts share one drawer without an ordinary delay", () => {
  const packs = automaticPacks(); const config = { automatic: automaticConfig() };
  config.automatic.flapping.source_packs.unavailable.entity_overrides = { "sensor.a": { recovery: 30 } };
  const draft = Object.fromEntries(packs.map((pack) => [pack.id, automaticPackToDraft(pack, config.automatic[pack.id])]));
  const markup = renderAutomatic({ availablePacks: packs, config, draft, configurationDrawer: { kind: "automatic", id: "flapping", sourceId: "unavailable" }, t });
  assert.equal((markup.match(/class="side-drawer configuration-drawer"/g) ?? []).length, 1);
  assert.match(markup, /auto-flapping-source-context/);
  assert.match(markup, /class="field full switch-field-row"><span[^>]*>[^<]*<\/span><ha-switch id="auto-flapping-source-enabled"/);
  assert.match(markup, /auto-flapping-entity_overrides-target-0/);
  assert.doesNotMatch(markup, /id="auto-flapping-delay"/);
});

test("settings rendering consumes prepared drafts without initializing them", () => {
  const automaticMarkup = "<section id=\"settings-section-automatic\">automatic</section>";
  const markup = renderSettings({
    config: { global_delay: 900, pending_display_delay: 10 },
    settingsDraft: {
      coherence_scan_esphome: true,
      coherence_alert_enabled: true,
      coherence_report_disabled_entities: true,
      coherence_ignored_entity_references: ["sensor.old"],
      excluded_labels: [],
      excluded_entities: [],
      excluded_devices: [],
    },
    historyConfig: { retention_limit: 100 },
    historyEvents: [{ id: "event-1" }],
    entityDelayDraft: [{ entity_id: "sensor.test", delay: 60 }],
    ignoredReferenceDraft: "sensor.new",
    configurationDrawer: { kind: "settings", id: "entity_delays" },
    configurationDirty: true,
    busy: false,
    automaticMarkup,
    renderNumberField: (id, label, value) => `<number id="${id}">${label}:${value}</number>`,
    t,
  });

  assert.doesNotMatch(markup, /id="global-delay"/);
  assert.match(markup, /class="panel settings-navigation"/);
  assert.equal(markup.match(/data-action="scroll-settings-section"/g)?.length, 6);
  assert.equal(markup.match(/appearance="outlined" data-action="scroll-settings-section"/g)?.length, 6);
  assert.equal(markup.match(/<ha-icon slot="start" icon="mdi:/g)?.length, 6);
  assert.match(markup, /data-section-id="general"/);
  assert.doesNotMatch(markup, /data-section-id="(?:alert-display|history|miscellaneous|exclusions)"/);
  const generalCard = markup.match(/<ha-card id="settings-section-general"[\s\S]*?<\/ha-card>/)[0];
  assert.match(generalCard, /class="settings-grid"/);
  assert.match(generalCard, /id="pending-display-delay"/);
  assert.match(generalCard, /id="history-limit"/);
  assert.match(markup, /data-section-id="automatic"><ha-icon slot="start" icon="mdi:radar"/);
  assert.match(markup, /data-section-id="transfer"><ha-icon slot="start" icon="mdi:file-swap-outline"/);
  assert.ok(markup.includes(automaticMarkup));
  assert.ok(markup.indexOf("settings-section-general") < markup.indexOf(automaticMarkup));
  assert.ok(markup.indexOf('data-section-id="general"') < markup.indexOf('data-section-id="automatic"'));
  assert.match(generalCard, /id="excluded-labels"/);
  assert.equal((markup.match(/id="excluded-labels"/g) ?? []).length, 1);
  assert.doesNotMatch(markup, /settings-section-(?:exclusions|miscellaneous)/);
  assert.match(markup, /id="settings-section-notifications"/);
  assert.match(markup, /coherence-scan-esphome[^>]*checked/);
  const coherenceCard = markup.match(/<ha-card id="settings-section-coherence"[\s\S]*?<\/ha-card>/)[0];
  assert.match(coherenceCard, /class="coherence-options"/);
  assert.match(coherenceCard, /id="coherence-alert-enabled"[^>]*checked/);
  assert.match(coherenceCard, /aria-describedby="coherence-alert-help"/);
  assert.match(coherenceCard, /id="coherence-report-disabled-entities"[^>]*checked/);
  assert.match(coherenceCard, /aria-describedby="coherence-report-disabled-entities-help"/);
  assert.match(markup, /data-ignored-reference="sensor.old"/);
  assert.match(markup, /value="sensor.new"/);
  assert.doesNotMatch(markup, /settings-entity_delays-configuration/);
  assert.match(markup, /class="side-drawer configuration-drawer"/);
  assert.match(markup, new RegExp(`ha-icon-button[^>]*path="${MDI_CLOSE}"`));
  assert.match(markup, /configuration-section-heading[\s\S]*data-action="add-entity-delay"[\s\S]*class="delay-list"/);
  assert.match(markup, /data-duration-value="60"[^>]*data-delay-index="0"/);
  assert.ok(markup.indexOf("</form>") < markup.indexOf('class="side-drawer configuration-drawer"'));
  assert.match(markup, /slot="fab" size="l" class="dirty"[^>]*data-action="save-configuration"/);
});

test("settings quick access scrolls smoothly to automatic monitoring", async () => {
  let scrollOptions;
  const section = {
    scrollIntoView: (options) => { scrollOptions = options; },
  };
  const panel = {
    shadowRoot: {
      querySelector: (selector) => (
        selector === "#settings-section-automatic" ? section : null
      ),
    },
  };

  const handled = await handleSettingsAction.call(
    panel,
    "scroll-settings-section",
    { dataset: { sectionId: "automatic" } },
  );

  assert.equal(handled, true);
  assert.deepEqual(scrollOptions, { behavior: "smooth", block: "start" });
});

test("automatic backups stay in settings without a recovery banner", () => {
  const backups = [
    { id: "one", created_at: "2026-08-30T03:00:00+00:00", rules: 18 },
    { id: "two", created_at: "2026-08-29T03:00:00+00:00", rules: 18 },
    { id: "three", created_at: "2026-08-28T03:00:00+00:00", rules: 17 },
  ];
  const backupsMarkup = renderConfigBackups({
    backups,
    busy: false,
    date: (value) => value,
    t,
  });
  const overview = renderOverview({
    alerts: {
      active_count: 0, pending_count: 0, acknowledge_count: 0, tracked_count: 0,
    },
    selectedStatuses: [],
    pageMessages: "",
    rows: [],
    renderAlertTable: (_kind, _rows, summary) => summary,
    t,
  });
  const settings = renderSettings({
    config: { global_delay: 900, pending_display_delay: 10 },
    settingsDraft: {
      coherence_scan_esphome: true,
      coherence_alert_enabled: true,
      coherence_ignored_entity_references: [],
    },
    historyConfig: { retention_limit: 100 },
    historyEvents: [],
    entityDelayDraft: [],
    ignoredReferenceDraft: "",
    busy: false,
    configBackupsMarkup: backupsMarkup,
    renderNumberField: () => "",
    t,
  });

  assert.equal((backupsMarkup.match(/data-backup-id=/g) ?? []).length, 9);
  assert.match(backupsMarkup, /download-config-backup/);
  assert.match(backupsMarkup, /restore-config-backup/);
  assert.ok(settings.includes(backupsMarkup));
  assert.doesNotMatch(overview, /data-config-recovery|download-failed-config/);
});

test("backup restoration uses a native confirmation dialog", () => {
  const markup = renderBackupRestoreDialog({
    backup: { id: "backup-1", created_at: "2026-08-30T03:00:00+00:00", rules: 18 },
    busy: false,
    date: (value) => value,
    t,
  });

  assert.match(markup, /^<ha-dialog[^>]+type="alert"[^>]+width="small"/);
  assert.match(markup, /header-title="recovery\.confirm_title"/);
  assert.match(markup, /aria-describedby="config-backup-confirmation"/);
  assert.doesNotMatch(markup, /<ha-dialog-header>/);
  assert.match(markup, /<ha-dialog-footer slot="footer">/);
  assert.match(markup, /slot="secondaryAction"[^>]+data-action="cancel-config-backup-restore"/);
  assert.match(markup, /slot="primaryAction"[^>]+data-action="confirm-config-backup-restore"/);
  assert.match(markup, /data-backup-id="backup-1"/);
});


test("all configuration drawers keep save actions outside their scroll area", () => {
  for (const bottomSheetTag of [undefined, "ha-resizable-bottom-sheet"]) {
    const markup = renderConfigurationDrawer({
      title: "Configuration", ariaLabel: "Configuration", resizeLabel: "Resize drawer", content: "Long content",
      saveAction: "save-settings", saveLabel: "Save", busy: false, bottomSheetTag,
    });
    assert.match(markup, /role="separator" aria-orientation="vertical" aria-label="Resize drawer" tabindex="0"/);
    assert.match(markup, /<section class="side-drawer-section"><div data-active-notice><\/div>Long content<\/section>\s*<\/div>\s*<div class="actions side-drawer-actions">/);
  }
});


test("configuration overlays mount outside the tabs page on mobile and desktop", () => {
  for (const mobile of [false, true]) {
    const page = {};
    const sheet = mobile ? { parentNode: page } : null;
    const backdrop = mobile ? null : { parentNode: page };
    const drawer = { parentNode: sheet ?? page, closest: () => sheet };
    const appended = [];
    const root = {
      querySelector: (selector) => selector === ".configuration-drawer" ? drawer : backdrop,
      append: (node) => { node.parentNode = root; appended.push(node); },
    };
    mountConfigurationDrawer(root);
    assert.deepEqual(appended, mobile ? [sheet] : [backdrop, drawer]);
    assert.equal((sheet ?? drawer).parentNode, root);
    mountConfigurationDrawer(root);
    assert.equal(appended.length, mobile ? 1 : 2);
  }
});


test("a newly opened configuration drawer can be inserted into the panel shadow root", () => {
  const originalDocument = globalThis.document;
  const fragment = {};
  const template = { content: fragment, innerHTML: "" };
  const appended = [];
  // ShadowRoot supports append, but has no insertAdjacentHTML method.
  const toggles = [];
  const root = {
    querySelector: (selector) => selector === ".settings-page"
      ? { classList: { toggle: (...args) => toggles.push(args) } } : null,
    append: (node) => appended.push(node),
  };
  globalThis.document = { createElement: () => template };
  try {
    replaceConfigurationDrawer(root, '<ha-card class="configuration-drawer"></ha-card>');
    assert.deepEqual(appended, [fragment]);
    assert.deepEqual(toggles, []);
    assert.match(template.innerHTML, /configuration-drawer/);
  } finally {
    globalThis.document = originalDocument;
  }
});


test("configuration row removal uses an accessible shared trash icon", () => {
  const markup = renderConfigurationRemove('Retirer "ceci"', "remove-entity-delay", { "data-index": 2 });
  assert.match(markup, /<ha-icon-button class="configuration-remove" data-action="remove-entity-delay" data-index="2"/);
  assert.match(markup, /aria-label="Retirer &quot;ceci&quot;" title="Retirer &quot;ceci&quot;"/);
  assert.match(markup, /<ha-icon icon="mdi:delete-outline"><\/ha-icon>/);
  assert.doesNotMatch(markup, /<ha-button/);
});


test("added rows reveal after rendering and ignore rows removed before the frame", () => {
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
  const frames = [];
  const calls = [];
  const row = { isConnected: true, scrollIntoView: options => calls.push(options) };
  const root = { querySelector: selector => selector === ".new-row" ? row : null };
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  try {
    revealAddedRow(root, ".new-row");
    assert.deepEqual(calls, []);
    frames.shift()();
    assert.deepEqual(calls, [{ block: "nearest" }]);
    revealAddedRow(root, ".new-row");
    row.isConnected = false;
    frames.shift()();
    assert.equal(calls.length, 1);
    revealAddedRow(root, ".missing");
    revealAddedRow(root);
    assert.equal(frames.length, 0);
  } finally {
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
  }
});


for (const [packId, fieldId, fieldType] of [
  ["battery", "device_overrides", "device_settings_map"],
  ["execution_errors", "entity_overrides", "entity_settings_map"],
  ["flapping", "entity_overrides", "entity_settings_map"],
]) {
  test(`${packId} adding a configuration reveals the newly appended row`, async () => {
    const rows = [{ target_id: "existing", value: 4 }];
    const calls = [];
    const addedRow = { scrollIntoView: options => calls.push(options) };
    const drawer = { querySelector: selector => {
      assert.equal(selector, `[data-pack-exception="${fieldId}"][data-pack-index="1"]`);
      assert.equal(rows.length, 2);
      return addedRow;
    } };
    const panel = {
      _configurationDrawer: { kind: "automatic", id: packId },
      _packs: [{ id: packId, config_fields: [{ id: fieldId, type: fieldType, fields: [] }] }],
      _automaticMapDraft: { [packId]: { [fieldId]: rows } },
      _ensureAutomaticDraft() {},
      _markConfigurationDirty() {},
      _render() {},
      shadowRoot: {
        querySelector: selector => selector === ".configuration-drawer" ? drawer : null,
        querySelectorAll: () => [],
      },
    };
    await handleAutomaticAction.call(panel, "add-pack-map-row", {
      dataset: { packId, fieldId },
    });
    assert.equal(rows[0].target_id, "existing");
    assert.equal(rows[1].target_id, "");
    assert.ok(panel._configurationDrawer.expandedExceptions.has(rows[1]));
    assert.ok(!panel._configurationDrawer.expandedExceptions.has(rows[0]));
    assert.deepEqual(calls, [{ block: "nearest" }]);
  });
}


test("closing a configuration drawer leaves the page layout untouched", () => {
  const toggles = [];
  const root = {
    querySelector: (selector) => selector === ".settings-page"
      ? { classList: { toggle: (...args) => toggles.push(args) } } : null,
  };
  replaceConfigurationDrawer(root, "");
  assert.deepEqual(toggles, []);
});


test("runtime diagnostics render scope, period and aggregates with escaped values", () => {
  const markup = renderRuntimeStatistics({
    statistics: {
      evaluation_count: 4, evaluation_average_ms: 0.5,
      evaluation_max_ms: 2, evaluation_total_ms: 2000,
      pending: 1, activations: 2, acknowledgments: 3, resolutions: 4,
      notifications: 5, periodic_recoveries: 7, observed_from: "<start>", observed_until: "<end>",
    },
    date: (value) => value,
    t: (key, values) => values ? `${key}: ${values.start} / ${values.end}` : key,
  });
  assert.equal(markup.match(/<dt>/g).length, 10);
  assert.match(markup, /statistics.periodic_recoveries<\/dt><dd>7<\/dd>/);
  assert.match(markup, /statistics.scope/);
  assert.match(markup, /statistics.window/);
  assert.match(markup, /&lt;start&gt; \/ &lt;end&gt;/);
  assert.match(markup, /500.00 µs/);
  assert.match(markup, /2.00 ms/);
  assert.match(markup, /2.00 s/);
  assert.equal(formatStatisticsTime(0), "0 ms");
  assert.equal(formatStatisticsTime(1000), "1.00 s");
});

test("disk diagnostics format units, escape the measurement date and distinguish unavailable from zero", () => {
  const diskT = (key, values) => key === "statistics.disk_measured_at"
    ? `Mesure du ${values.date}` : ({
      "statistics.disk_units.bytes": "o",
      "statistics.disk_units.kibibytes": "Kio",
      "statistics.disk_units.mebibytes": "Mio",
      "statistics.disk_units.gibibytes": "Gio",
      "statistics.disk_unavailable": "Indisponible",
    }[key] ?? key);
  for (const [bytes, expected] of [
    [0, "0 o"], [1023, "1023 o"], [1024, "1.00 Kio"],
    [1536, "1.50 Kio"], [1024 ** 2, "1.00 Mio"], [1024 ** 3, "1.00 Gio"],
    [null, "Indisponible"], [undefined, "Indisponible"], [-1, "Indisponible"],
  ]) assert.equal(formatStorageSize(bytes, diskT), expected);
  const render = (bytes) => renderRuntimeStatistics({
    statistics: { disk_usage: { bytes, measured_at: "<time>" } },
    date: (value) => value,
    t: diskT,
  });
  const markup = render(1536);
  assert.match(markup, /statistics.disk_usage<\/dt><dd>1.50 Kio<\/dd>/);
  assert.match(markup, /statistics.disk_help/);
  assert.match(markup, /Mesure du &lt;time&gt;/);
  assert.match(render(0), /<dd>0 o<\/dd>/);
  assert.match(render(null), /<dd>Indisponible<\/dd>/);
  assert.doesNotMatch(render(null), /Mesure du|<dd>0 o<\/dd>/);
});

test("statistics refresh replaces only the diagnostic content and profile counts", () => {
  const diagnostic = {};
  const profile = { dataset: { notificationProfileUsage: "phone" } };
  refreshNotificationProfileUsage.call({
    shadowRoot: {
      querySelector: (selector) => selector === "#settings-section-diagnostics" ? diagnostic : null,
      querySelectorAll: () => [profile],
    },
    _notificationStats: {
      last_24h: { phone: 1 },
      diagnostics: { evaluation_count: 42, observed_from: "start", observed_until: "end" },
    },
    _date: (value) => value,
    _t: t,
  });
  assert.match(diagnostic.innerHTML, /<dd>42<\/dd>/);
  assert.equal(profile.textContent, "notifications.usage_last_24h_one");
});

test("history statistics replace the table only when explicitly opened", () => {
  const context = { busy: false, limit: 100, rows: [], pageMessages: "", t, renderAlertTable: () => "history-table" };
  assert.equal(renderHistory(context), "history-table");
  const markup = renderHistory({ ...context, statisticsOpen: true });
  assert.match(markup, /data-history-statistics-page/);
  assert.match(markup, /history-statistics-period/);
  assert.match(markup, /data-history-statistics-leaders/);
  assert.match(markup, /data-history-statistics-summary/);
  assert.doesNotMatch(markup, /hass-tabs-subpage-data-table|slot="top-header"|history-statistics-group/);
  assert.doesNotMatch(markup, /history.statistics.help|history-statistics-help|history-statistics-note|history-statistics-drilldown/);
  assert.doesNotMatch(renderHistory({ ...context, statisticsOpen: true, limit: 0 }), /data-history-statistics-page/);
});

test("coherence report keeps settings out of its header before and after a scan", () => {
  for (const result of [null, { results: [] }]) {
    const markup = renderCoherence({
      result, loading: false, pageMessages: "", statsMarkup: "", t,
    });
    assert.doesNotMatch(markup, /coherence-alert-enabled|coherence.alert_help/);
    assert.match(markup, /data-action="scan-coherence"/);
  }
});

for (const id of ["unavailable", "connectivity", "unifi", "battery", "execution_errors", "flapping"]) {
  test(`compact ${id} configuration groups defaults and exception fields without a duplicate switch`, () => {
    const packs = automaticPacks();
    const config = { automatic: automaticConfig() };
    config.automatic[id].device_overrides = { device: {} };
    config.automatic[id].entity_overrides = { "sensor.example": {} };
    const draft = Object.fromEntries(packs.map((pack) => [pack.id, automaticPackToDraft(pack, config.automatic[pack.id])]));
    const markup = renderAutomatic({ availablePacks: packs, config, draft, configurationDrawer: { kind: "automatic", id }, t });
    assert.doesNotMatch(markup, /drawer-enabled/);
    assert.match(markup, new RegExp(`id="auto-${id}-enabled"`));
    assert.match(markup, /class="automatic-pack-settings"/);
    const row = markup.slice(markup.indexOf('data-pack-exception="entity_overrides"'));
    const monitoring = row.match(/<div slot="icons" class="automatic-exception-actions">[\s\S]*?<\/div>/)[0];
    assert.match(monitoring, new RegExp(`entity_overrides-0-enabled`));
    assert.doesNotMatch(monitoring, /<small>|field-label/);
    assert.ok(monitoring.indexOf("<ha-switch") < monitoring.indexOf("<ha-icon-button"));
    assert.doesNotMatch(row, /automatic.inherited_value/);
    assert.match(monitoring, /<ha-switch[^>]*aria-label="automatic.monitor_target"[^>]*checked/);
    if (id === "execution_errors") {
      assert.doesNotMatch(markup, /data-field-id="device_overrides"/);
      assert.match(markup, /auto-execution_errors-delay[\s\S]*auto-execution_errors-failure_threshold/);
    } else assert.match(markup, new RegExp(`auto-${id}-device_overrides-target-0`));
  });
}

test("flapping respects the selected source's exception targets without losing saved data", () => {
  const packs = automaticPacks();
  const config = { automatic: automaticConfig() };
  config.automatic.flapping.source_packs.execution_errors = {
    device_overrides: { old_device: { occurrences: 9 } },
    entity_overrides: { "automation.test": { occurrences: 3 } },
  };
  const draft = Object.fromEntries(packs.map((pack) => [pack.id, automaticPackToDraft(pack, config.automatic[pack.id])]));
  const before = structuredClone(draft);
  const markup = renderAutomatic({ availablePacks: packs, config, draft, configurationDrawer: { kind: "automatic", id: "flapping", sourceId: "execution_errors" }, t });
  assert.doesNotMatch(markup, /data-field-id="device_overrides"/);
  assert.match(markup, /auto-flapping-entity_overrides-target-0/);
  assert.deepEqual(draft, before);
});


test("disabled device blocks entity switches and retains hidden settings until reenabled", () => {
  const packs = automaticPacks();
  const config = { automatic: automaticConfig() };
  config.automatic.battery.device_overrides = { dev: { enabled: false } };
  config.automatic.battery.entity_overrides = { "sensor.a": { enabled: true, delay: 42, threshold: 12 } };
  const draft = Object.fromEntries(packs.map((pack) => [pack.id, automaticPackToDraft(pack, config.automatic[pack.id])]));
  const context = { availablePacks: packs, config, draft, configurationDrawer: { kind: "automatic", id: "battery" }, hass: { entities: { "sensor.a": { device_id: "dev" } }, devices: { dev: {} } }, t };
  let markup = renderAutomatic(context);
  assert.match(markup, /automatic.blocked_device/);
  assert.match(markup, /id="auto-battery-entity_overrides-0-enabled"[^>]*disabled=""[^>]*checked/);
  assert.match(markup, /id="auto-battery-entity_overrides-0-delay"[^>]*data-duration-value="42"[^>]*disabled=""/);
  draft.battery.device_overrides[0].enabled = true;
  markup = renderAutomatic(context);
  assert.doesNotMatch(markup, /automatic.blocked_device/);
  assert.doesNotMatch(markup.match(/id="auto-battery-entity_overrides-0-enabled"[^>]*>/)[0], /disabled/);
  draft.battery.entity_overrides[0].enabled = false;
  markup = renderAutomatic(context);
  assert.doesNotMatch(markup.match(/id="auto-battery-entity_overrides-0-enabled"[^>]*>/)[0], /checked|disabled/);
  assert.match(markup, /id="auto-battery-entity_overrides-0-delay"[^>]*data-duration-value="42"[^>]*disabled=""/);
  assert.equal(draft.battery.entity_overrides[0].threshold, 12);
});

test("child exceptions show blocks from a parent device override or label", () => {
  const packs = automaticPacks();
  const config = { automatic: automaticConfig(), excluded_labels: ["skip"] };
  config.automatic.battery.device_overrides = { parent: { enabled: false } };
  config.automatic.battery.entity_overrides = { "sensor.a": { enabled: true } };
  const draft = Object.fromEntries(packs.map((pack) => [pack.id, automaticPackToDraft(pack, config.automatic[pack.id])]));
  const hass = {
    entities: { "sensor.a": { device_id: "child" } },
    devices: { parent: { labels: ["skip"] }, child: { parent_device_id: "parent" } },
  };
  const context = { availablePacks: packs, config, draft, configurationDrawer: { kind: "automatic", id: "battery" }, hass, t };

  assert.match(renderAutomatic(context), /automatic.blocked_device/);
  draft.battery.device_overrides[0].enabled = true;
  assert.match(renderAutomatic(context), /automatic.blocked_label/);
  hass.devices.parent.labels = [];
  assert.doesNotMatch(renderAutomatic(context), /automatic.blocked_(device|label)/);
});


test("pack exceptions summarize escaped targets and explicit values, with compact hidden settings", () => {
  const packs = automaticPacks();
  const config = { automatic: automaticConfig() };
  config.automatic.battery.device_overrides = { dev: { delay: 300, threshold: 12 } };
  const draft = Object.fromEntries(packs.map((pack) => [pack.id, automaticPackToDraft(pack, config.automatic[pack.id])]));
  const row = draft.battery.device_overrides[0];
  const drawer = { kind: "automatic", id: "battery", expandedExceptions: new WeakSet() };
  const context = { availablePacks: packs, config, draft, configurationDrawer: drawer, hass: { devices: { dev: { name_by_user: 'NAS <test> "home"' } } }, t };
  let markup = renderAutomatic(context);
  const header = markup.match(/<ha-expansion-panel[^>]*data-pack-exception="device_overrides"[^>]*>/)[0];
  assert.doesNotMatch(header, /\bexpanded\b/);
  assert.match(header, /header="NAS &lt;test&gt; &quot;home&quot;"/);
  assert.match(markup, /slot="header" class="automatic-exception-header"><div>NAS &lt;test&gt; &quot;home&quot;<\/div><div class="automatic-exception-summary">/);
  assert.match(header, /secondary="automatic.monitoring_enabled · automatic.fields.trigger_delay.label: 5 automatic.minutes_short · automatic.battery_levels"/);
  assert.match(markup, /automatic.fields.device_overrides.label \(1\)/);
  assert.doesNotMatch(markup, /automatic-exceptions-help|automatic\.exceptions_help|automatic\.inheritance_help/);
  assert.match(markup, /<ha-expansion-panel[^>]*data-pack-exception="device_overrides"[^>]*>\s*<div slot="header" class="automatic-exception-header"><div>[^<]*<\/div><div class="automatic-exception-summary">[^<]*<\/div><\/div>\s*<div slot="icons" class="automatic-exception-actions">/);
  drawer.expandedExceptions.add(row);
  row.enabled = false;
  markup = renderAutomatic(context);
  assert.match(markup, /data-pack-exception="device_overrides"[^>]*secondary="automatic.monitoring_disabled" expanded/);
  assert.match(markup, /class="pack-settings-values" hidden/);
  assert.equal(row.delay, 300);
  assert.equal(row.threshold, 12);
  row.enabled = true;
  markup = renderAutomatic(context);
  assert.match(markup, /device_overrides-0-delay"[^>]*data-duration-value="300"/);
  assert.doesNotMatch(markup, /class="pack-settings-values" hidden/);
});

test("exception hydration preserves expansion and captures edits on collapse without stacking handlers", () => {
  const packs = automaticPacks().filter((pack) => pack.id === "battery");
  const row = { target_id: "dev", delay: 300 };
  const listeners = new Set();
  const remove = {};
  const monitoring = { disabled: false };
  const summary = {};
  const expansion = {
    expanded: true, hasAttribute: () => true,
    addEventListener(type, listener) { assert.equal(type, "expanded-changed"); listeners.add(listener); },
    removeEventListener(type, listener) { listeners.delete(listener); },
    querySelector: (selector) => selector === '[data-action="remove-pack-map-row"]' ? remove
      : selector === ".automatic-exception-summary" ? summary : monitoring,
  };
  const input = { dataset: { packSetting: "battery", packField: "device_overrides", packIndex: "0", settingId: "delay" }, value: 600 };
  const panel = {
    _packs: packs, _automaticMapDraft: { battery: { device_overrides: [row] } },
    _configurationDrawer: { kind: "automatic", id: "battery" },
    _ensureAutomaticDraft() {}, _configureSelector() {}, _t: t,
    shadowRoot: {
      querySelector: (selector) => selector === '[data-pack-exception="device_overrides"][data-pack-index="0"]' ? expansion : null,
      querySelectorAll: () => [input],
    },
  };
  hydrateAutomaticControls.call(panel);
  hydrateAutomaticControls.call(panel);
  assert.equal(listeners.size, 1);
  let prevented = false;
  remove.onclick({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true, "delete suppresses expansion without stopping delegated click");
  let stopped = false;
  remove.onkeydown({ stopPropagation() { stopped = true; } });
  assert.equal(stopped, true, "delete keyboard input does not toggle the summary");
  stopped = false;
  monitoring.onclick({ stopPropagation() { stopped = true; } });
  assert.equal(stopped, true, "monitoring click does not toggle the summary or prevent the switch default");
  const handler = [...listeners][0];
  assert.ok(panel._configurationDrawer.expandedExceptions.has(row));
  handler({ target: expansion, detail: { expanded: false } });
  assert.ok(!panel._configurationDrawer.expandedExceptions.has(row));
  assert.equal(row.delay, 600);
  assert.match(expansion.secondary, /10 automatic.minutes_short/);
  assert.equal(summary.textContent, expansion.secondary);
  handler({ target: expansion, detail: { expanded: true } });
  assert.ok(panel._configurationDrawer.expandedExceptions.has(row));
});

test("system health shows a switch, a separate app delay and filtered app exclusions", () => {
  const pack = { id: "system_health", uses_delay: false, state_based: false,
    target_filter: { domain: "binary_sensor", integration: "hassio", device_class: "running" },
    exception_targets: ["entity"], config_fields: [
      { id: "monitor_stopped_apps", type: "boolean", translation_key: "monitor_stopped_apps", default: false },
      { id: "app_stop_delay", type: "number", translation_key: "app_stop_delay", unit: "s", default: 900 },
      { id: "entity_overrides", type: "entity_settings_map", translation_key: "excluded_apps", fields: [{ id: "enabled", type: "boolean", options: [false] }] },
    ] };
  const config = { automatic: { system_health: { enabled: true, monitor_stopped_apps: true, app_stop_delay: 900, entity_overrides: {} } } };
  const draft = { system_health: automaticPackToDraft(pack, config.automatic.system_health) };
  const drawer = { kind: "automatic", id: pack.id };
  const markup = renderAutomatic({ availablePacks: [pack], config, draft, configurationDrawer: drawer, t });
  assert.match(markup, /<ha-switch id="auto-system_health-monitor_stopped_apps"[^>]*checked/);
  assert.match(markup, /auto-system_health-app_stop_delay/);
  assert.match(markup, /automatic\.fields\.excluded_apps\.help/);
  const help = markup.indexOf("automatic.system_health_help.title");
  assert.ok(help > markup.indexOf("automatic.fields.excluded_apps.help"));
  assert.ok(help < markup.indexOf('data-action="save-automatic"'));
  for (const topic of ["storage", "system", "apps"]) {
    assert.ok(markup.includes(`<li>automatic.system_health_help.${topic}</li>`));
  }
  assert.doesNotMatch(markup, /excluded_update_entities|add-pack-map-row|auto-system_health-delay/);
  let filter;
  hydrateAutomaticControls.call({
    _packs: [pack], _automaticMapDraft: draft, _configurationDrawer: drawer,
    _ensureAutomaticDraft() {}, _t: t, shadowRoot: { querySelector: () => null, querySelectorAll: () => [] },
    _configureSelector(id, schema) { if (id.endsWith("-exclusions")) filter = schema.entity.filter; },
  });
  assert.deepEqual(filter, pack.target_filter);
});

test("update pack shows only exclusions and saves disabled rows through the shared draft", () => {
  const pack = { id: "update_available", target_filter: { domain: "update" }, exception_targets: ["entity"], config_fields: [
    { id: "entity_overrides", type: "entity_settings_map", translation_key: "excluded_update_entities", sparse: false, fields: [{ id: "enabled", type: "boolean", default: false, options: [false] }] },
  ] };
  const config = { automatic: { [pack.id]: { enabled: true, delay: 0, label_ids: ["maintenance"], entity_overrides: { "update.core": { enabled: false } } } } };
  const draft = { [pack.id]: automaticPackToDraft(pack, config.automatic[pack.id]) };
  const drawer = { kind: "automatic", id: pack.id };
  const context = { availablePacks: [pack], config, draft, configurationDrawer: drawer, t };
  const markup = renderAutomatic(context);
  assert.match(markup, /auto-update_available-entity_overrides-exclusions/);
  assert.doesNotMatch(markup, /automatic\.system_health_help/);
  assert.match(markup, /auto-update_available-labels/);
  assert.match(markup, /auto-update_available-delay/);
  assert.doesNotMatch(markup, /data-pack-setting|device_overrides|inheritance_help|add-pack-map-row/);
  let selector;
  const panel = {
    _packs: [pack], _automaticMapDraft: draft, _configurationDrawer: drawer,
    _ensureAutomaticDraft() {}, _render() {}, _t: t,
    _multipleSelectorValue: (value) => value,
    shadowRoot: { querySelector: () => null, querySelectorAll: () => [] },
    _configureSelector(id, schema, value, callback) {
      if (id.endsWith("-exclusions")) selector = { schema, value, callback };
    },
  };
  hydrateAutomaticControls.call(panel);
  assert.deepEqual(selector.schema, { entity: { multiple: true, filter: { domain: "update" } } });
  assert.deepEqual(selector.value, ["update.core"]);
  selector.callback(["update.os", "update.addon"]);
  assert.deepEqual(draft[pack.id].entity_overrides, [
    { target_id: "update.os", enabled: false }, { target_id: "update.addon", enabled: false },
  ]);
  selector.callback([]);
  assert.deepEqual(draft[pack.id].entity_overrides, []);
});
