import { changeMonitoring } from "../frontend-src/views/settings.js";
import { automaticPacks } from "./automatic-fixtures.mjs";
import assert from "node:assert/strict";
import test from "node:test";

// Native EventTargets exercise the panel's registered input/change listeners.
class Root extends EventTarget {
  controls = new Map();
  querySelector(selector) { return this.controls.get(selector) ?? null; }
  querySelectorAll(selector) { return this.controls.get(selector) ?? []; }
}
globalThis.HTMLElement = class {
  isConnected = true;
  attachShadow() { return this.shadowRoot = new Root(); }
};
globalThis.customElements = { define() {}, get() { return true; } };
globalThis.window = { localStorage: { getItem() { return null; } } };
globalThis.document = { createElement: () => ({ style: {}, setAttribute() {}, append() {} }) };
const { AlertManagerPanel } = await import("../frontend-src/alert-manager-panel.js");
const { updateDrawerLayout } = await import("../frontend-src/components/configuration-drawer.js");
const { handleNotificationProfileAction } = await import("../frontend-src/components/notification-profiles.js");
const { handleRulesAction } = await import("../frontend-src/views/rules.js");

function panel() {
  const p = new AlertManagerPanel();
  p._confirmAction = async () => false;
  p._hass = { user: { is_admin: true } };
  p._config = { automatic: { battery: { enabled: true, delay: 60, threshold: 15, device_overrides: { dev: { threshold: 20 } }, entity_overrides: {}, label_ids: [] } }, entity_delays: { "sensor.a": 60 } };
  p._packs = automaticPacks().filter((pack) => pack.id === "battery");
  p._clearRuleEditorError = p._clearRuleTestResult = () => {};
  p._refreshTabData = p._hydrateSelectors = p._refreshUiState = () => {};
  p.dispatchEvent = () => {};
  p._api.call = async (message) => {
    const next = structuredClone(p._config);
    for (const [id, patch] of Object.entries(message.config.automatic)) Object.assign(next.automatic[id], patch);
    return next;
  };
  p._refreshSettingsConfigurationDrawer = () => {};
  p._render = () => { p.shadowRoot.controls.clear(); };
  p._activeTab = "settings";
  return p;
}
function control(p, selector, props, form = ".configuration-drawer") {
  const c = Object.assign(new EventTarget(), { id: selector.slice(1), dataset: {}, closest: (s) => s === form ? {} : null }, props);
  for (const type of ["input", "change"]) c.addEventListener(type, (event) => {
    const delegated = new Event(type);
    Object.defineProperty(delegated, "target", { value: event.target });
    p.shadowRoot.dispatchEvent(delegated);
  });
  p.shadowRoot.controls.set(selector, c);
  return c;
}

for (const narrow of [false, true]) {
  test(`automatic inputs survive navigation and resize, then save the draft (narrow=${narrow})`, async () => {
    const p = panel();
    p._ensureAutomaticDraft();
    await changeMonitoring(p, "battery", false);
    p._configurationDrawer = { kind: "automatic", id: "battery", fieldId: "pack" };
    control(p, "#auto-battery-delay", { value: "0" }).dispatchEvent(new Event("input"));
    control(p, "#auto-battery-threshold", { value: "27" }).dispatchEvent(new Event("input"));
    const level = control(p, "#auto-battery-hysteresis", { value: "27", dataset: { packDefault: "battery", settingId: "hysteresis", batteryLevel: "32" } });
    const map = control(p, "#override", { value: "31", dataset: { packSetting: "battery", packField: "device_overrides", packIndex: "0", settingId: "threshold" } });
    p.shadowRoot.controls.set("[data-pack-setting], [data-pack-default]", [map, level]);
    map.dispatchEvent(new Event("input"));
    p.route = { path: "/alert-manager/rules" };
    p.route = { path: "/alert-manager/settings" };
    p._configurationDrawer = { kind: "automatic", id: "battery", fieldId: "pack" };
    p._narrow = narrow;
    p._loadNativeBottomSheet = async () => true;
    updateDrawerLayout.call(p, !narrow);
    await Promise.resolve();
    const markup = p._renderAutomatic();
    assert.doesNotMatch(markup, /auto-battery-enabled[^>]*checked/);
    assert.match(markup, /auto-battery-threshold[^>]*value="27"/);
    assert.match(markup, /auto-battery-hysteresis[^>]*value="27"/);
    assert.match(markup, /value="31"[^>]*data-pack-setting/);
    let sent;
    p._call = async (message) => { sent = message.config.automatic; return null; };
    await p._saveAutomatic();
    assert.deepEqual(sent.battery, { label_ids: [], enabled: false, delay: 0, threshold: 27, hysteresis: 0, device_overrides: { dev: { threshold: 31 } }, entity_overrides: {} });
  });
}

test("rule input/change events retain text, numbers and switches across navigation", async () => {
  const p = panel();
  p._editingRule = { name: "Old", source: "value", operator: "above", value: "10", duration: 60 };
  const form = new Root();
  p.shadowRoot.controls.set("#rule-form", form);
  for (const [name, value] of [["name", "New"], ["duration", "123"], ["value", "42"]]) {
    const c = control(p, `#rule-${name}`, { value }, "#rule-form");
    form.controls.set(`[data-field="${name}"]`, c);
    c.dispatchEvent(new Event("input"));
  }
  const toggle = control(p, "#rule-update-message-when-active", { checked: true }, "#rule-form");
  form.controls.set("#rule-update-message-when-active", toggle);
  toggle.dispatchEvent(new Event("change"));
  p.route = { path: "/alert-manager/overview" };
  p.route = { path: "/alert-manager/rules" };
  assert.equal(p._editingRule.name, "New");
  assert.equal(p._editingRule.duration, 123);
  assert.equal(p._editingRule.value, "42");
  assert.equal(p._editingRule.update_message_when_active, true);
  assert.match(p._renderRuleEditor(), /value="New"/);
  await handleRulesAction.call(p, "new-rule", {});
  p._cancelRuleEditor();
  assert.equal(p._editingRule.name, "New", "declining discard keeps the rule");
});

test("entity delay input survives leaving the drawer", () => {
  const p = panel();
  p._ensureSettingsDraft();
  const c = control(p, "#delay", { value: "456", dataset: { delayIndex: "0" } }, "#settings-form");
  p.shadowRoot.controls.set("[data-delay-index]", [c]);
  c.dispatchEvent(new Event("input"));
  p.route = { path: "/alert-manager/overview" };
  assert.equal(p._entityDelayDraft[0].delay, 456);
});

test("notification edits survive navigation and decline discard on close or replacement", async () => {
  const p = panel();
  await handleNotificationProfileAction.call(p, "new-notification-profile", {});
  control(p, "#notification-profile-name", { value: "Edited" }, "#settings-form").dispatchEvent(new Event("input"));
  control(p, "#notification-profile-enabled", { checked: true }, "#settings-form").dispatchEvent(new Event("change"));
  control(p, "#notification-reminder", { value: "900" }, "#settings-form").dispatchEvent(new Event("input"));
  p.route = { path: "/alert-manager/overview" };
  p.route = { path: "/alert-manager/settings" };
  p._captureNotificationProfileDraft();
  await handleNotificationProfileAction.call(p, "new-notification-profile", {});
  assert.equal(p._notificationProfileDraft.name, "Edited");
  assert.equal(p._notificationProfileDraft.enabled, true);
  assert.equal(p._notificationProfileDraft.default_policy.reminder_interval, 900);
  await handleNotificationProfileAction.call(p, "close-configuration-drawer", {});
  assert.equal(p._configurationDrawer.kind, "notification");
  p._settingsDraft.notification_profiles = [{ id: "other", name: "Other" }];
  await handleNotificationProfileAction.call(p, "edit-notification-profile", { dataset: { profileId: "other" } });
  assert.equal(p._notificationProfileDraft.name, "Edited");
});

test("native selector events retain source, operator, entities and cleared Jinja fields", async () => {
  const p = panel();
  p._editingRule = { name: "Rule", source: "value", operator: "above", value: "10", duration: 60, condition_template: "old", message: "old" };
  p._ruleAttributeOptions = () => [];
  p._refreshRuleAttributeSelector = p._refreshRuleConditionSection = () => {};
  for (const id of ["source", "operator", "entity-ids", "attribute", "condition-template", "message-template"]) {
    control(p, `#rule-${id}`, {}, "#rule-form");
  }
  p._hydrateRuleEditorControls();
  for (const [id, type, value] of [
    ["source", "selected", "value"],
    ["operator", "selected", "below"],
    ["entity-ids", "value-changed", ["sensor.changed"]],
    ["attribute", "value-changed", "attribute:battery"],
    ["condition-template", "value-changed", "{{ true }}"],
    ["message-template", "value-changed", "New message"],
    ["message-template", "value-changed", ""],
  ]) {
    p.shadowRoot.querySelector(`#rule-${id}`).dispatchEvent(new CustomEvent(type, { detail: { value } }));
  }
  p.route = { path: "/alert-manager/overview" };
  p.route = { path: "/alert-manager/rules" };
  let sent;
  p._call = async (message) => { sent = message; return null; };
  await p._saveRule(new Root());
  assert.equal(sent.rule.source, "value");
  assert.equal(sent.rule.operator, "below");
  assert.equal(sent.rule.attribute, "battery");
  assert.deepEqual(sent.rule.entity_ids, ["sensor.changed"]);
  assert.equal(sent.rule.condition_template, "{{ true }}");
  assert.equal(sent.rule.message, null);
});

test("saving general settings retains a notification draft left in another drawer", async () => {
  const p = panel();
  await handleNotificationProfileAction.call(p, "new-notification-profile", {});
  control(p, "#notification-profile-name", { value: "Unsaved" }, "#settings-form").dispatchEvent(new Event("input"));
  p._resetSettingsDraft({ preserveNotification: true });
  assert.equal(p._notificationProfileDraft.name, "Unsaved");
});


test("pack labels use a native multi-selector and retain an independent draft", () => {
  const p = panel();
  p._config.automatic.battery.label_ids = ["old"];
  p._ensureAutomaticDraft();
  let updateLabels;
  p._configureSelector = (id, selector, value, onChange) => {
    if (id !== "auto-battery-labels") return;
    assert.deepEqual(selector, { label: { multiple: true } });
    assert.deepEqual(value, ["old"]);
    updateLabels = onChange;
  };
  p._configurationDrawer = { kind: "automatic", id: "battery" };
  p._hydrateAutomaticControls();
  updateLabels(["cold", "technical"]);
  assert.deepEqual(p._configurationDrawer, { kind: "automatic", id: "battery" });
  assert.deepEqual(p._config.automatic.battery.label_ids, ["old"]);
  assert.deepEqual(p._automaticMapDraft.battery.label_ids, ["cold", "technical"]);
  assert.match(p._renderAutomatic(), /<ha-selector id="auto-battery-labels"/);
  updateLabels([]);
  assert.deepEqual(p._automaticMapDraft.battery.label_ids, []);
});

test("notification batch delay input survives navigation", () => {
  const p = panel();
  p._ensureSettingsDraft();
  assert.equal(p._settingsDraft.notification_batch_delay, 30);
  control(p, "#notification-batch-delay", { value: "120" }, "#settings-form").dispatchEvent(new Event("input"));
  p.route = { path: "/alert-manager/rules" };
  p.route = { path: "/alert-manager/settings" };
  assert.equal(p._settingsDraft.notification_batch_delay, "120");
});


test("detached configuration drawer inputs capture their draft without dirtying the page", () => {
  for (const kind of ["automatic", "settings"]) {
    const p = panel();
    p._configurationDrawer = { kind };
    let captures = 0;
    p._captureAutomaticConfigurationValues = () => { captures += 1; };
    const c = control(p, "#drawer-field", {}, ".configuration-drawer");
    c.dispatchEvent(new Event("input"));
    assert.equal(p._configurationDrawer.kind, kind);
    assert.equal(captures, kind === "automatic" ? 1 : 0);
  }
});

test("form validation includes the detached configuration drawer", () => {
  const p = panel();
  p._configurationDrawer = { kind: "settings" };
  const drawer = { querySelectorAll: () => [], reportValidity: () => false };
  p.shadowRoot.controls.set(".configuration-drawer", drawer);
  assert.equal(p._reportFormValidity({ id: "settings-form", querySelectorAll: () => [] }), false);
  assert.equal(p._reportFormValidity({ id: "automatic-form", querySelectorAll: () => [] }), true);
});

const { handleAutomaticAction } = await import("../frontend-src/views/automatic.js");
const { handleSettingsAction } = await import("../frontend-src/views/settings.js");
const { handleBottomSheetClosed } = await import("../frontend-src/components/configuration-drawer.js");
const { dismissDrawerOnEscape, handleDrawerPointerDown, prepareDrawerClick, syncSideDrawer } = await import("../frontend-src/components/configuration-drawer.js");

test("a drawer focuses its close button, protects edits and restores focus when closed", async () => {
  let openedFocus = 0;
  let returnedFocus = 0;
  let closeCount = 0;
  const close = { isConnected: true, focus() { openedFocus += 1; }, click() { closeCount += 1; } };
  const opener = { dataset: { action: "new-rule" }, isConnected: true, focus() { returnedFocus += 1; } };
  const sheet = { localName: "ha-snap-bottom-sheet", classList: { contains: () => true } };
  const drawer = { classList: { contains: () => true }, querySelector: () => close, closest: () => sheet };
  let visible = drawer;
  const p = {
    _activeTab: "rules",
    _ruleDirty: true,
    _startRuleEditorResize() {},
    shadowRoot: { querySelector: () => visible },
  };
  const escape = {
    key: "Escape",
    composedPath: () => [close, drawer],
    preventDefault() {},
    stopPropagation() {},
  };
  const swipe = { composedPath: () => [drawer, sheet] };
  const backdrop = { dataset: { action: "cancel-rule" }, classList: { contains: () => true } };

  prepareDrawerClick.call(p, opener);
  syncSideDrawer.call(p);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(openedFocus, 1);
  assert.equal(dismissDrawerOnEscape.call(p, escape), true);
  assert.equal(closeCount, 0);
  assert.equal(prepareDrawerClick.call(p, backdrop), false);
  handleDrawerPointerDown.call(p, swipe);
  assert.equal(sheet.dismissable, false, "dragging cannot close a dirty editor");
  p._ruleDirty = false;
  handleDrawerPointerDown.call(p, swipe);
  assert.equal(sheet.dismissable, true, "dragging may close an unchanged editor");
  assert.equal(dismissDrawerOnEscape.call(p, escape), true);
  assert.equal(closeCount, 1);
  visible = null;
  syncSideDrawer.call(p);
  assert.equal(returnedFocus, 1);
});

for (const kind of ["automatic", "entity_delays", "excluded_entities"]) {
  test(`${kind} drawer confirms changes and discards only its own edits`, async () => {
    const p = panel();
    p._ensureAutomaticDraft();
    p._ensureSettingsDraft();
    p._settingsDraft.excluded_entities = ["sensor.keep"];
    const handler = kind === "automatic" ? handleAutomaticAction : handleSettingsAction;
    const open = () => handler.call(p, kind === "automatic" ? "open-automatic-configuration" : "open-settings-configuration", {
      dataset: { packId: "battery", fieldId: "pack", configurationId: kind },
    });
    const value = () => kind === "automatic" ? p._automaticMapDraft.battery.device_overrides
      : kind === "entity_delays" ? p._entityDelayDraft : p._settingsDraft.excluded_entities;
    let prompts = 0;
    p._confirmAction = () => { prompts++; return false; };
    try {
      await open();
      await handler.call(p, "close-configuration-drawer", {});
      assert.equal(prompts, 0, "unchanged drawers close silently");
      assert.equal(p._configurationDrawer, null);
      await open();
      const original = JSON.stringify(value());
      value().push(kind === "automatic" ? { target_id: "new", threshold: 7 }
        : kind === "entity_delays" ? { entity_id: "sensor.new", delay: 7 } : "sensor.new");
      await handler.call(p, "close-configuration-drawer", {});
      assert.equal(prompts, 1);
      assert.ok(p._configurationDrawer, "declining preserves the drawer");
      assert.notEqual(JSON.stringify(value()), original);
      p._confirmAction = () => true;
      await handler.call(p, "close-configuration-drawer", {});
      assert.equal(p._configurationDrawer, null);
      assert.equal(JSON.stringify(value()), original);
      assert.equal(p._automaticMapDraft.battery.threshold, 15);
      assert.equal(p._config.automatic.battery.enabled, true);
    } finally { p._confirmAction = () => false; }
  });
}

test("declining a native swipe close remounts the configuration drawer", async () => {
  const p = panel();
  await handleAutomaticAction.call(p, "open-automatic-configuration", { dataset: { packId: "battery", fieldId: "pack" } });
  p._automaticMapDraft.battery.device_overrides[0].threshold = 99;
  let renders = 0;
  p._render = () => { renders++; };
  await handleBottomSheetClosed(p, [handleAutomaticAction], { target: { dataset: { closeAction: "close-configuration-drawer" } } });
  assert.ok(p._configurationDrawer);
  assert.equal(p._automaticMapDraft.battery.device_overrides[0].threshold, 99);
  assert.equal(renders, 1);
});

test("declining a native swipe close remounts a rule with its draft", async () => {
  const p = panel();
  const draft = { name: "Unsaved rule" };
  p._editingRule = draft;
  p._ruleDirty = true;
  let renders = 0;
  p._render = () => { renders++; };
  await handleBottomSheetClosed(p, [handleRulesAction], { target: { dataset: { closeAction: "cancel-rule" } } });
  assert.equal(p._editingRule, draft);
  assert.equal(renders, 1);
});

const { inheritedPackSetting } = await import("../frontend-src/utils/pack-settings.js");
const { alertDetailsItems } = await import("../frontend-src/components/alert-table.js");

test("sparse inherited values show device origins and source overrides without freezing parents", () => {
  const draft = { delay: 900, threshold: 15, device_overrides: [{ target_id: "dev", delay: 1800 }], entity_overrides: [{ target_id: "sensor.a", threshold: 10 }], source_packs: { unavailable: { delay: 60, device_overrides: [{ target_id: "dev", threshold: 20 }], entity_overrides: [] } } };
  const entities = { "sensor.a": { device_id: "dev" } };
  assert.deepEqual(inheritedPackSetting(draft, "delay", "sensor.a", "entity_overrides", "", entities), { value: 1800, origin: "device" });
  assert.deepEqual(inheritedPackSetting(draft, "threshold", "sensor.a", "entity_overrides", "unavailable", entities), { value: 10, origin: "entity" });
  assert.deepEqual(draft.entity_overrides, [{ target_id: "sensor.a", threshold: 10 }]);
});

test("opening a contextual exception never saves", async () => {
  const p = panel(); let saves = 0; p._call = async () => { saves++; };
  await handleAutomaticAction.call(p, "open-automatic-configuration", { dataset: { packId: "battery", entityId: "sensor.new" } });
  assert.equal(saves, 0);
  assert.deepEqual(p._config.automatic.battery.entity_overrides, {});
  assert.deepEqual(p._automaticMapDraft.battery.entity_overrides, [{ target_id: "sensor.new" }]);

});

test("contextual monitoring configuration requires an admin and a current applicable source", () => {
  const context = { _packs: automaticPacks(), _hass: { states: { "sensor.a": { attributes: { device_class: "battery" } } } }, _readOnly: false, _t: (key) => key, _date: (value) => value, _historyDurationText: (value) => value };
  const row = { id: "battery:sensor.a", entityId: "sensor.a", source: { type: "battery" } };
  const action = () => alertDetailsItems.call(context, "history", row).find((item) => item.action === "configure-alert-monitoring");
  assert.deepEqual(action().data, { packId: "battery", sourceId: "", entityId: "sensor.a" });
  context._readOnly = true; assert.equal(action(), undefined);
  context._readOnly = false; row.source.rule_id = "custom"; assert.equal(action(), undefined);
  delete row.source.rule_id; row.source.type = "obsolete"; assert.equal(action(), undefined);
  row.source.type = "battery"; context._hass.states = {}; assert.equal(action(), undefined);
});

test("pack-declared boolean, text and choice fields survive drafts and sparse overrides", async () => {
  const { renderAutomaticConfigurationDrawer, hydrateAutomaticControls, captureAutomaticConfigurationValues, collectAutomaticChanges } = await import("../frontend-src/views/automatic.js");
  const p = panel();
  const settings = [
    { id: "strict", type: "boolean", translation_key: "strict", default: true },
    { id: "message", type: "text", translation_key: "message", default: "check" },
    { id: "mode", type: "select", translation_key: "mode", default: "fast", options: ["fast", "slow"] },
  ];
  const pack = { id: "sample", translation_key: "sample", available: true, config_fields: [
    ...settings,
    { id: "device_overrides", type: "device_settings_map", default: {}, fields: settings, sparse: true },
    { id: "entity_overrides", type: "entity_settings_map", default: {}, fields: settings, sparse: true },
  ] };
  p._packs = [pack];
  p._config.automatic = { sample: { enabled: true, delay: 42, strict: true, message: "check", mode: "fast", device_overrides: {}, entity_overrides: { "sensor.a": { strict: false } } } };
  p._ensureAutomaticDraft();
  p._configurationDrawer = { kind: "automatic", id: "sample" };
  const html = renderAutomaticConfigurationDrawer({ availablePacks: p._packs, draft: p._automaticMapDraft, configurationDrawer: p._configurationDrawer, config: p._config, hass: p._hass, t: (key) => key });
  for (const id of ["strict", "message", "mode"]) {
    assert.match(html, new RegExp(`id="auto-sample-${id}"`));
    assert.match(html, new RegExp(`id="auto-sample-entity_overrides-0-${id}"`));
  }
  assert.match(html, /type="text" value="check"/);
  assert.match(html, /<ha-switch id="auto-sample-strict"[^>]*checked/);
  assert.ok(html.indexOf('id="auto-sample-mode"') < html.indexOf('id="auto-sample-strict"'));
  const strict = control(p, "#auto-sample-strict", { checked: true }, ".configuration-drawer");
  const selectors = new Map();
  p._configureSelector = (id, selector, value, changed) => selectors.set(id, { selector, value, changed });
  hydrateAutomaticControls.call(p);
  assert.equal(selectors.has("auto-sample-strict"), false);
  assert.deepEqual(selectors.get("auto-sample-entity_overrides-0-strict").selector.select.options.map((o) => o.value), ["inherit", "enabled", "disabled"]);
  assert.equal(selectors.get("auto-sample-entity_overrides-0-mode").value, "inherit");
  assert.equal(selectors.get("auto-sample-entity_overrides-0-mode").selector.select.mode, "dropdown");
  strict.checked = false;
  strict.onchange();
  selectors.get("auto-sample-mode").changed(JSON.stringify("slow"));
  selectors.get("auto-sample-entity_overrides-0-strict").changed("inherit");
  selectors.get("auto-sample-entity_overrides-0-mode").changed(JSON.stringify("slow"));
  const input = control(p, "#auto-sample-message", { type: "text", value: "door open" });
  input.dataset = { packDefault: "sample", settingId: "message" };
  const override = control(p, "#custom-text", { type: "text", value: "check device", dataset: { packSetting: "sample", packField: "entity_overrides", packIndex: "0", settingId: "message" } });
  p.shadowRoot.controls.set("[data-pack-setting], [data-pack-default]", [input, override]);
  captureAutomaticConfigurationValues.call(p);
  const changes = collectAutomaticChanges.call(p).automatic.sample;
  assert.equal(changes.strict, false);
  assert.equal(changes.mode, "slow");
  assert.equal(changes.message, "door open");
  assert.deepEqual(changes.entity_overrides["sensor.a"], { mode: "slow", message: "check device" });
});

test("backup switch explains local storage and keeps a boolean through save", async () => {
  const p = panel();
  p._packs = [{ id: "backups", uses_delay: false, exception_targets: [], config_fields: [
    { id: "check_offsite", type: "boolean", translation_key: "backup_check_offsite", default: false },
  ] }];
  p._config.automatic = { backups: { enabled: true, label_ids: [], check_offsite: false } };
  p._configurationDrawer = { kind: "automatic", id: "backups" };
  p._t = (key) => key;
  const html = p._renderAutomatic();
  const contents = html.match(/<ha-switch id="auto-backups-check_offsite"[^>]*>(.*?)<\/ha-switch>/s)?.[1];
  assert.match(contents, /automatic\.fields\.backup_check_offsite\.label/);
  assert.match(contents, /<small>automatic\.fields\.backup_check_offsite\.help<\/small>/);
  assert.doesNotMatch(html, /<ha-selector id="auto-backups-check_offsite"|id="auto-backups-check_offsite"[^>]*checked/);
  const toggle = control(p, "#auto-backups-check_offsite", { tagName: "HA-SWITCH", checked: false }, ".configuration-drawer");
  p._hydrateAutomaticControls();
  toggle.checked = true;
  toggle.onchange();
  assert.match(p._renderAutomatic(), /id="auto-backups-check_offsite"[^>]*checked/);
  assert.equal(p._automaticMapDraft.backups.check_offsite, true);
  assert.equal(p._config.automatic.backups.check_offsite, false);
  let saved;
  p._call = async (message) => { saved = message.config.automatic.backups; return null; };
  await p._saveAutomatic();
  assert.deepEqual(saved, { enabled: true, label_ids: [], check_offsite: true });
  toggle.checked = false;
  toggle.onchange();
  await p._saveAutomatic();
  assert.equal(saved.check_offsite, false);
});


test("pack drawer actions and monitoring switch do not reveal the general Save button", async () => {
  const p = panel();
  p._render = () => {};
  p._ensureAutomaticDraft();
  p._configurationDrawer = { kind: "automatic", id: "battery" };
  const row = p._automaticMapDraft.battery.device_overrides[0];
  const toggle = control(p, "#auto-battery-device_overrides-0-enabled", { checked: true }, ".configuration-drawer");
  p._hydrateAutomaticControls();
  toggle.checked = false;
  toggle.onchange();
  assert.equal(row.enabled, false);
  await handleAutomaticAction.call(p, "add-pack-map-row", { dataset: { packId: "battery", fieldId: "device_overrides" } });
  assert.equal(p._automaticMapDraft.battery.device_overrides.length, 2);
  await handleAutomaticAction.call(p, "remove-pack-map-row", { dataset: { packId: "battery", fieldId: "device_overrides", index: "1" } });
  assert.equal(p._automaticMapDraft.battery.device_overrides.length, 1);
  assert.doesNotMatch(p._renderSettings(), /data-action="save-configuration"/);
});

for (const drawerEdited of [false, true]) {
  test(`closing a pack drawer preserves page edits made after opening (drawer edited=${drawerEdited})`, async () => {
    const p = panel();
    p._render = () => {};
    await handleAutomaticAction.call(p, "open-automatic-configuration", { dataset: { packId: "battery" } });
    await changeMonitoring(p, "battery", false);
    control(p, "#history-limit", { value: "123" }, "#settings-form").dispatchEvent(new Event("input"));
    if (drawerEdited) p._automaticMapDraft.battery.device_overrides[0].threshold = 99;
    let prompts = 0;
    p._confirmAction = () => { prompts++; return true; };
    try {
      await handleAutomaticAction.call(p, "close-configuration-drawer", {});
      assert.equal(prompts, drawerEdited ? 1 : 0);
      assert.equal(p._config.automatic.battery.enabled, false);
      assert.equal(p._settingsDraft.history_limit, "123");
      assert.equal(p._automaticMapDraft.battery.enabled, false);
      assert.equal(p._automaticMapDraft.battery.device_overrides[0].threshold, 20);
    } finally { p._confirmAction = () => false; }
  });
}

test("integration settings have four duration controls and no entity exceptions", async () => {
  const { renderAutomaticConfigurationDrawer } = await import("../frontend-src/views/automatic.js");
  const fields = ["setup_delay", "migration_delay", "retry_delay", "unload_delay"];
  const pack = { id: "integration_errors", exception_targets: [], uses_delay: false,
    config_fields: fields.map((id) => ({ id, type: "number", unit: "s", translation_key: id })) };
  const html = renderAutomaticConfigurationDrawer({
    availablePacks: [pack], draft: { [pack.id]: Object.fromEntries(fields.map((id) => [id, 900])) },
    configurationDrawer: { kind: "automatic", id: pack.id }, t: (key) => key,
  });
  for (const id of fields) assert.ok(html.includes(`id="auto-integration_errors-${id}"`));
  assert.doesNotMatch(html, /automatic-exceptions-help|auto-integration_errors-delay|add-pack-map-row/);
});

test("entry selector keeps missing IDs removable and saves only unique entry IDs", async () => {
  const { renderAutomaticConfigurationDrawer, hydrateAutomaticControls, collectAutomaticChanges } = await import("../frontend-src/views/automatic.js");
  const p = panel();
  const pack = { id: "integration_errors", translation_key: "integration_errors", available: true, uses_delay: false, exception_targets: [],
    config_fields: [{ id: "excluded_entries", translation_key: "excluded_entries", type: "config_entries", options: [{ value: "01ABC", label: "Main (mqtt)" }] }] };
  p._packs = [pack];
  p._config.automatic = { integration_errors: { enabled: true, excluded_entries: ["missing"], label_ids: [] } };
  p._ensureAutomaticDraft();
  p._configurationDrawer = { kind: "automatic", id: pack.id };
  const html = renderAutomaticConfigurationDrawer({ availablePacks: p._packs, draft: p._automaticMapDraft, configurationDrawer: p._configurationDrawer, config: p._config, hass: p._hass, t: (key) => key });
  assert.match(html, /ha-selector id="auto-integration_errors-excluded_entries"/);
  const selectors = new Map();
  p._configureSelector = (id, selector, value, changed) => selectors.set(id, { selector, value, changed });
  hydrateAutomaticControls.call(p);
  const { selector, value, changed } = selectors.get("auto-integration_errors-excluded_entries");
  assert.deepEqual(value, ["missing"]);
  assert.equal(selector.select.multiple, true);
  assert.deepEqual(selector.select.options.map((o) => o.value), ["01ABC", "missing"]);
  changed(["01ABC", "01ABC"]);
  assert.deepEqual(collectAutomaticChanges.call(p).automatic.integration_errors.excluded_entries, ["01ABC"]);
  changed([]);
  assert.deepEqual(collectAutomaticChanges.call(p).automatic.integration_errors.excluded_entries, []);
  assert.deepEqual(p._config.automatic.integration_errors.excluded_entries, ["missing"]);
});

test("battery trigger and recovery levels apply only to percentage sensors", async () => {
  const { renderAutomaticConfigurationDrawer } = await import("../frontend-src/views/automatic.js");
  const pack = automaticPacks().find((item) => item.id === "battery");
  const draft = { battery: { enabled: true, delay: 0, threshold: 15, hysteresis: 5,
    device_overrides: [{ target_id: "dev", hysteresis: 3 }],
    entity_overrides: [{ target_id: "binary_sensor.door" }, { target_id: "sensor.window", hysteresis: 0 }] } };
  const html = renderAutomaticConfigurationDrawer({
    availablePacks: [pack], draft, configurationDrawer: { kind: "automatic", id: pack.id }, t: (key) => key,
  });
  assert.match(html, /auto-battery-entity_overrides-0-delay/);
  assert.doesNotMatch(html, /auto-battery-entity_overrides-0-threshold/);
  assert.match(html, /auto-battery-entity_overrides-1-threshold/);
  assert.match(html, /auto-battery-hysteresis"[^>]*value="20" min="15" max="100"/);
  assert.match(html, /data-pack-summary>automatic.battery_levels/);
  assert.match(html, /data-battery-level="20"/);
  assert.match(html, /auto-battery-device_overrides-0-hysteresis"[^>]*value="18"/);
  assert.doesNotMatch(html, /auto-battery-entity_overrides-0-hysteresis/);
  assert.match(html, /auto-battery-entity_overrides-1-hysteresis"[^>]*value="15"/);
});

test("battery levels round-trip capped and fractional margins without materializing inherited fields", async () => {
  const p = panel();
  p._hass.entities = { "sensor.a": { device_id: "dev" } };
  p._hass.devices = { dev: { parent_device_id: "parent" } };
  const saved = p._config.automatic.battery;
  Object.assign(saved, {
    threshold: 95, hysteresis: 20,
    device_overrides: { parent: { threshold: 14.9 }, dev: { hysteresis: 0.3 } },
    entity_overrides: { "sensor.a": { delay: 30 } },
  });
  p._configurationDrawer = { kind: "automatic", id: "battery" };
  p._ensureAutomaticDraft();
  const draft = p._automaticMapDraft.battery;
  const level = { value: "100", min: 95, dataset: { packDefault: "battery", settingId: "hysteresis", batteryLevel: "100" } };
  const trigger = { value: "95", dataset: { packDefault: "battery", settingId: "threshold" } };
  const sensor = { value: "", min: 14.9, dataset: { packSetting: "battery", settingId: "hysteresis", packField: "entity_overrides", packIndex: "0", batteryLevel: "" } };
  const summary = {};
  p._t = (key, vars = {}) => `${key} ${vars.threshold} ${vars.recovery}`;
  p.shadowRoot.controls.set("[data-pack-summary]", summary);
  p.shadowRoot.controls.set("[data-pack-setting], [data-pack-default]", [sensor, level, trigger]);
  p._captureAutomaticConfigurationValues();
  assert.equal(draft.hysteresis, 20, "a displayed 100% must not reduce the saved margin");
  assert.equal(sensor.placeholder, "15.2");
  assert.deepEqual(draft.entity_overrides, [{ target_id: "sensor.a", delay: 30 }]);
  assert.match(summary.textContent, /automatic\.after.*automatic\.battery_levels 95 100/);
  trigger.value = "15";
  p._captureAutomaticConfigurationValues();
  assert.equal(level.value, "35");
  assert.equal(Number(level.min), 15);
  level.value = "15";
  sensor.value = "15.5";
  p._captureAutomaticConfigurationValues();
  assert.match(summary.textContent, /automatic\.after.*automatic\.battery_above 15 15/);
  assert.equal(draft.entity_overrides[0].hysteresis, 0.6);
  sensor.value = "";
  p._captureAutomaticConfigurationValues();
  assert.equal(sensor.placeholder, "15.2");
  assert.equal(draft.hysteresis, 0);
  assert.deepEqual(draft.entity_overrides[0], { target_id: "sensor.a", delay: 30 });
  level.value = "23";
  let sent;
  p._call = async (message) => { sent = message.config.automatic.battery; return null; };
  await p._saveAutomatic();
  assert.deepEqual(sent, { ...saved, threshold: 15, hysteresis: 8 });
});

test("battery exceptions follow changes to pack and device thresholds and keep their own margin", () => {
  const p = panel();
  p._hass.entities = { "sensor.a": { device_id: "dev" } };
  p._configurationDrawer = { kind: "automatic", id: "battery" };
  p._config.automatic.battery.hysteresis = 5;
  p._config.automatic.battery.entity_overrides = { "sensor.a": { hysteresis: 2 } };
  p._ensureAutomaticDraft();
  const trigger = { value: "25", dataset: { packSetting: "battery", settingId: "threshold", packField: "device_overrides", packIndex: "0" } };
  const level = { value: "22", min: 20, dataset: { packSetting: "battery", settingId: "hysteresis", packField: "entity_overrides", packIndex: "0", batteryLevel: "22" } };
  const parent = { value: "24", min: 15, dataset: { packDefault: "battery", settingId: "hysteresis", batteryLevel: "20" } };
  p.shadowRoot.controls.set("[data-pack-setting], [data-pack-default]", [level, trigger, parent]);
  p._captureAutomaticConfigurationValues();
  assert.equal(level.value, "27");
  assert.equal(Number(level.min), 25);
  assert.deepEqual(p._automaticMapDraft.battery.entity_overrides[0], { target_id: "sensor.a", hysteresis: 2 });
  trigger.value = "";
  level.value = "";
  p._captureAutomaticConfigurationValues();
  assert.equal(level.placeholder, "24");
  assert.equal(Number(level.min), 15);
  assert.deepEqual(p._automaticMapDraft.battery.entity_overrides[0], { target_id: "sensor.a" });
});

test("the unavailable device percentage is a pack setting only", async () => {
  const { renderAutomaticConfigurationDrawer } = await import("../frontend-src/views/automatic.js");
  const pack = automaticPacks().find((item) => item.id === "unavailable");
  const draft = { unavailable: { enabled: true, delay: 60, device_threshold: 50,
    device_overrides: [{ target_id: "dev" }], entity_overrides: [{ target_id: "sensor.room" }] } };
  const html = renderAutomaticConfigurationDrawer({
    availablePacks: [pack], draft, configurationDrawer: { kind: "automatic", id: pack.id }, t: (key) => key,
  });
  assert.match(html, /auto-unavailable-device_threshold"[^>]*value="50" min="0" max="100" step="1"/);
  assert.match(html, /automatic\.fields\.device_threshold\.help/);
  assert.doesNotMatch(html, /overrides-0-device_threshold/);
});

for (const interruption of ["none", "tab", "drawer", "dialog", "disconnected"]) {
  test(`recreated coherence opener waits for its own render, interruption: ${interruption}`, async () => {
    const p = panel();
    p._activeTab = "coherence";
    const button = { isConnected: false, dataset: { action: "open-entity-renames" } };
    let ready;
    let focuses = 0;
    const replacement = {
      isConnected: true, dataset: button.dataset,
      updateComplete: new Promise((resolve) => { ready = resolve; }),
      focus() { focuses++; },
    };
    p._drawerFocus = { element: {}, opener: { button, tab: p._activeTab } };
    p.shadowRoot.controls.set("[data-action]", [replacement]);
    syncSideDrawer.call(p);
    assert.equal(focuses, 0);
    if (interruption === "tab") p._activeTab = "history";
    if (interruption === "drawer") p._drawerFocus = { element: {} };
    if (interruption === "dialog") p._dismissConfirmation = () => {};
    if (interruption === "disconnected") replacement.isConnected = false;
    ready();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(focuses, interruption === "none" ? 1 : 0);
  });
}

test("page switches send only changed flags while preserving remote settings and open drafts", async () => {
  const p = panel();
  p._config.automatic.other = { enabled: true };
  p._config.automatic.third = { enabled: false };
  p._packs.push({ id: "other", config_fields: [] }, { id: "third", config_fields: [] });
  p._ensureSettingsDraft();
  p._ensureAutomaticDraft();
  p._automaticMapDraft.battery.delay = 45;
  p._configurationDrawer = { kind: "automatic", id: "battery", original: JSON.stringify(p._automaticMapDraft.battery) };
  p.dispatchEvent = () => {};
  const remote = structuredClone(p._config);
  remote.automatic.battery.delay = 900;
  remote.automatic.other.enabled = false;
  remote.excluded_labels = ["remote"];
  remote.coherence_ignored_entity_references = ["sensor.remote"];
  const calls = [];
  p._api.call = async (message) => {
    calls.push(message);
    for (const [id, changes] of Object.entries(message.config.automatic)) {
      Object.assign(remote.automatic[id], changes);
    }
    return structuredClone(remote);
  };
  assert.equal(await changeMonitoring(p, "battery", false), true);
  assert.equal(await changeMonitoring(p, "third", true), true);
  assert.deepEqual(calls, [
    { type: "alert_manager/config/update", config: { automatic: { battery: { enabled: false } } } },
    { type: "alert_manager/config/update", config: { automatic: { third: { enabled: true } } } },
  ]);
  assert.equal(p._config.automatic.battery.delay, 900);
  assert.deepEqual(p._config.excluded_labels, ["remote"]);
  assert.deepEqual(p._config.coherence_ignored_entity_references, ["sensor.remote"]);
  assert.equal(p._automaticMapDraft.battery.delay, 45);
  assert.equal(p._automaticMapDraft.other.enabled, false);
  assert.equal(p._automaticMapDraft.third.enabled, true);
  assert.equal(await changeMonitoring(p, "third", true), false);
  assert.equal(calls.length, 2);
});

test("pack save keeps the drawer open and tracks only edits after the submitted snapshot", async () => {
  const p = panel();
  await handleAutomaticAction.call(p, "open-automatic-configuration", { dataset: { packId: "battery" } });
  const drawer = p._configurationDrawer;
  p._automaticMapDraft.battery.threshold = 12;
  p._call = async (message) => {
    p._automaticMapDraft.battery.threshold = 11;
    return message.config;
  };
  assert.equal(await p._saveAutomatic(), true);
  assert.equal(p._configurationDrawer, drawer);
  assert.equal(JSON.parse(drawer.original).threshold, 12);
  assert.equal(p._config.automatic.battery.threshold, 12);
  assert.equal(p._automaticMapDraft.battery.threshold, 11);
  await handleAutomaticAction.call(p, "close-configuration-drawer", {});
  assert.equal(p._configurationDrawer, drawer);
  p._confirmAction = () => true;
  await handleAutomaticAction.call(p, "close-configuration-drawer", {});
  assert.equal(p._automaticMapDraft.battery.threshold, 12);
});
