export const ALERT_MANAGER_CORAL = "color-mix(in srgb, var(--error-color) 76%, var(--primary-text-color))";

const TABS = [
  {
    id: "overview",
    path: "/alert-manager/overview",
    translationKey: "tabs.overview",
    shortTranslationKey: "tabs.short_overview",
    iconPath: "M12 22A2 2 0 0 0 14 20H10A2 2 0 0 0 12 22M20 17L18 15V10C18 6.93 16.37 4.36 13.5 3.68V3A1.5 1.5 0 0 0 10.5 3V3.68C7.63 4.36 6 6.93 6 10V15L4 17V19H20V17M6.8 17L8 15.8V10C8 7.5 9.5 5.5 12 5.5S16 7.5 16 10V15.8L17.2 17Z",
  },
  {
    id: "history",
    path: "/alert-manager/history",
    translationKey: "tabs.history",
    shortTranslationKey: "tabs.short_history",
    iconPath: "M3 3H5V19H22V21H3ZM7 16L11 10L15 13L20 6L21.6 7.2L15.4 15.8L11.5 12.9L8.7 17.1Z",
  },
  {
    id: "coherence",
    path: "/alert-manager/coherence",
    translationKey: "tabs.coherence",
    shortTranslationKey: "tabs.short_coherence",
    iconPath: "M9.8,17.7L4.1,12L5.5,10.6L9.8,14.9L18.5,6.2L19.9,7.6L9.8,17.7M12,2C6.5,2 2,6.5 2,12C2,17.5 6.5,22 12,22C17.5,22 22,17.5 22,12C22,6.5 17.5,2 12,2Z",
  },
  {
    id: "rules",
    path: "/alert-manager/rules",
    translationKey: "tabs.rules",
    shortTranslationKey: "tabs.short_rules",
    iconPath: "M3,5H9V11H3V5M5,7V9H7V7H5M11,7H21V9H11V7M11,15H21V17H11V15M5,20L1.5,16.5L2.91,15.09L5,17.17L9.59,12.59L11,14L5,20Z",
  },
  {
    id: "settings",
    path: "/alert-manager/settings",
    translationKey: "tabs.settings",
    shortTranslationKey: "tabs.short_settings",
    iconPath: "M8 13C6.14 13 4.59 14.28 4.14 16H2V18H4.14C4.59 19.72 6.14 21 8 21S11.41 19.72 11.86 18H22V16H11.86C11.41 14.28 9.86 13 8 13M8 19C6.9 19 6 18.1 6 17C6 15.9 6.9 15 8 15S10 15.9 10 17C10 18.1 9.1 19 8 19M19.86 6C19.41 4.28 17.86 3 16 3S12.59 4.28 12.14 6H2V8H12.14C12.59 9.72 14.14 11 16 11S19.41 9.72 19.86 8H22V6H19.86M16 9C14.9 9 14 8.1 14 7C14 5.9 14.9 5 16 5S18 5.9 18 7C18 8.1 17.1 9 16 9Z",
  },
];

const MDI_CLOSE = "M19,6.41L17.59,5L12,10.59L6.41,5L5,6.41L10.59,12L5,17.59L6.41,19L12,13.41L17.59,19L19,17.59L13.41,12L19,6.41Z";

const MDI_PLUS = "M19,13H13V19H11V13H5V11H11V5H13V11H19V13Z";

const MDI_DOTS_VERTICAL = "M12,8C13.1,8 14,7.1 14,6C14,4.9 13.1,4 12,4C10.9,4 10,4.9 10,6C10,7.1 10.9,8 12,8M12,10C10.9,10 10,10.9 10,12C10,13.1 10.9,14 12,14C13.1,14 14,13.1 14,12C14,10.9 13.1,10 12,10M12,16C10.9,16 10,16.9 10,18C10,19.1 10.9,20 12,20C13.1,20 14,19.1 14,18C14,16.9 13.1,16 12,16Z";

const MDI_DOWNLOAD = "M5,20H19V18H5M19,9H15V3H9V9H5L12,16L19,9Z";

const MDI_UPLOAD = "M5,17H19V19H5M12,3L5,10H9V14H15V10H19L12,3Z";

const MDI_FILTER_VARIANT_REMOVE = "M3.27,5L2,3.73L3.27,2.46L4.54,3.73L5.81,2.46L7.08,3.73L5.81,5L7.08,6.27L5.81,7.54L4.54,6.27L3.27,7.54L2,6.27L3.27,5M21,5V7H11V5H21M11,19H21V21H11V19M13,12H21V14H13V12Z";

const MAX_DURATION_SECONDS = 31536000;

const MIN_NOTIFICATION_REMINDER_SECONDS = 60;

const DEFAULT_NOTIFICATION_REMINDER_SECONDS = 300;

const TEXT_RULE_OPERATORS = new Set(["equals", "not_equals", "contains", "not_contains"]);

const RANGE_RULE_OPERATORS = new Set(["between", "outside"]);

const ATTRIBUTE_RULE_SOURCES = new Set(["value", "value_variation", "value_transition", "value_sequence"]);

const TRANSITION_RULE_SOURCES = new Set(["value_transition", "transition", "attribute_transition"]);
const VARIATION_RULE_SOURCES = new Set(["value_variation"]);

const VARIATION_RULE_OPERATORS = new Set(["above", "below", "between", "outside"]);

const ALERT_MANAGER_ENTITY_IDS = [
  "button.alert_manager_check_coherence",
  "sensor.alert_manager_coherence_issue",
  "sensor.alert_manager_main_active",
  "sensor.alert_manager_main_pending",
  "sensor.alert_manager_main_acknowledge",
  "switch.alert_manager_main_monitoring",
];

const CUSTOM_RULE_EXCLUDED_ENTITY_IDS = ALERT_MANAGER_ENTITY_IDS.filter(
  (entityId) => entityId !== "sensor.alert_manager_coherence_issue",
);

export const AUTOMATIC_ALERT_APPEARANCE = Object.freeze({
  unavailable: { icon: "mdi:help-network-outline", color: "red" },
  connectivity: { icon: "mdi:lan-disconnect", color: "orange" },
  unifi: { icon: "mdi:router-wireless", color: "teal" },
  battery: { icon: "mdi:battery-low", color: "amber" },
  integration_errors: { icon: "mdi:puzzle-remove-outline", color: "red" },
  backups: { icon: "mdi:backup-restore", color: "blue" },
  system_health: { icon: "mdi:heart-pulse", color: "red" },
  execution_errors: { icon: "mdi:script-text-outline", color: "purple" },
  flapping: { icon: "mdi:pulse", color: "pink" },
  update_available: { icon: "mdi:update", color: "blue" },
});

// Shared by the two bundles and the generated Companion notification palette.
export const ALERT_APPEARANCE = Object.freeze({
  ...AUTOMATIC_ALERT_APPEARANCE,
  coherence: { icon: "mdi:check-network-outline", color: "red" },
  rule: { icon: "mdi:format-list-checks", color: "red" },
  alert: { icon: "mdi:alert-circle", color: "red" },
});

const ALERT_STATE_APPEARANCE = Object.freeze({
  pending: { icon: "mdi:clock-outline", color: "orange" },
  acknowledged: { icon: "mdi:check-circle-outline", color: "blue" },
  resolved: { icon: "mdi:check-circle", color: "green" },
});

export const NOTIFICATION_APPEARANCE = Object.freeze({
  started: ALERT_APPEARANCE.alert,
  reminder: { icon: "mdi:bell-ring", color: "orange" },
  resolved: ALERT_STATE_APPEARANCE.resolved,
  started_resolved: { icon: "mdi:check-circle", color: "blue" },
  neutral: { icon: "mdi:information", color: "blue" },
  test: { icon: "mdi:bell-check", color: "blue" },
});

export const ALERT_COLORS = Object.freeze({
  red: "#F44336", orange: "#FF9800", teal: "#009688", amber: "#FFC107",
  purple: "#9C27B0", pink: "#E91E63", blue: "#2196F3", green: "#4CAF50",
});

export function alertAppearance(type, status = "active") {
  if (Object.hasOwn(ALERT_STATE_APPEARANCE, status)) return ALERT_STATE_APPEARANCE[status];
  return Object.hasOwn(ALERT_APPEARANCE, type) ? ALERT_APPEARANCE[type] : ALERT_APPEARANCE.alert;
}

export function alertThemeColor(color) {
  const fallback = color === "red" ? `var(--error-color, ${ALERT_COLORS.red})` : ALERT_COLORS[color];
  return `var(--${color}-color, ${fallback})`;
}

const ACTION_ICONS = Object.freeze({
  "save-automatic": "mdi:content-save",
  "save-rule": "mdi:content-save",
  "save-settings": "mdi:content-save",
  "create-config-backup": "mdi:database-plus-outline",
  "save-notification-profile": "mdi:content-save",
  "enable-monitoring": "mdi:play",
  "open-history-settings": "mdi:cog",
  "history-statistics-period": "mdi:calendar-range",
  "clear-history": "mdi:delete-sweep-outline",
  "delete-history": "mdi:delete-outline",
  "bulk-acknowledge": "mdi:check-all",
  "bulk-unacknowledge": "mdi:undo-variant",
  "open-settings-configuration": "mdi:cog",
  "edit-notification-profile": "mdi:pencil",
  "restore-config-backup": "mdi:backup-restore",
  "cancel-config-backup-restore": "mdi:close",
  "confirm-config-backup-restore": "mdi:backup-restore",
  "scan-coherence": "mdi:refresh",
  "open-deleted-entities": "mdi:delete-clock-outline",
  "open-entity-renames": "mdi:rename-box",
  "open-entity-replacement": "mdi:swap-horizontal",
  "export-entities": "mdi:download",
  "close-entity-export": "mdi:close",
  "download-entities": "mdi:download",
});

export { TRANSITION_RULE_SOURCES, TABS, MDI_CLOSE, MDI_PLUS, MDI_DOTS_VERTICAL, MDI_DOWNLOAD, MDI_UPLOAD, MDI_FILTER_VARIANT_REMOVE, MAX_DURATION_SECONDS, MIN_NOTIFICATION_REMINDER_SECONDS, DEFAULT_NOTIFICATION_REMINDER_SECONDS, TEXT_RULE_OPERATORS, RANGE_RULE_OPERATORS, ATTRIBUTE_RULE_SOURCES, VARIATION_RULE_SOURCES, VARIATION_RULE_OPERATORS, ALERT_MANAGER_ENTITY_IDS, CUSTOM_RULE_EXCLUDED_ENTITY_IDS, ACTION_ICONS };
