const TABLE_PREFERENCES_KEY = "alert-manager-table-preferences-v1";

const RULES_TABLE_PREFERENCES_KEY = "alert-manager-rules-table-preferences-v1";

const COHERENCE_STALE_MS = 48 * 60 * 60 * 1000;

const RULES_COLUMNS = ["name", "entities", "condition", "duration", "enabled"];

export const RULE_GROUPINGS = ["name", "family", "area", "label", "condition"];

const REQUIRED_COLUMNS = new Set(["status", "entity"]);

const DEFAULT_TABLE_STATE = Object.freeze({
  overview: Object.freeze({
    columns: Object.freeze(["status", "entity", "device", "rule", "integration", "timeline"]),
    groupBy: "none",
    sortBy: "status",
    sortDirection: "asc",
  }),
  history: Object.freeze({
    columns: Object.freeze(["status", "entity", "device", "rule", "integration", "detected"]),
    groupBy: "none",
    sortBy: "detected",
    sortDirection: "desc",
  }),
});

const makeTableState = (kind, preferences = {}) => {
  const defaults = DEFAULT_TABLE_STATE[kind];
  const storedPreferences = preferences && typeof preferences === "object"
    ? preferences
    : {};
  const sortOptions = kind === "history"
    ? ["status", "device", "entityName", "rule", "integration", "value", "detected", "resolved"]
    : ["status", "device", "entityName", "rule", "integration", "value", "detected", "activated", "remaining"];
  const savedColumns = Array.isArray(storedPreferences.columns)
    ? storedPreferences.columns.filter((column, index, columns) => (
      typeof column === "string" && columns.indexOf(column) === index
    ))
    : [];
  const legacyDefaults = kind === "overview"
    ? [
      ["status", "device", "entity", "value", "condition", "detected", "timeline"],
      ["status", "entity", "device", "value", "condition", "detected", "timeline"],
    ]
    : [
      ["status", "device", "entity", "value", "condition", "detected", "resolved"],
      ["status", "entity", "device", "value", "condition", "detected", "resolved"],
    ];
  const isLegacyDefault = legacyDefaults.some((legacyDefault) => (
    savedColumns.length === legacyDefault.length
    && savedColumns.every((column, index) => column === legacyDefault[index])
  ));
  const usesPreviousOverviewDefaultSort = kind === "overview"
    && storedPreferences.sortBy === "detected"
    && storedPreferences.sortDirection === "desc";
  const columns = savedColumns.length && !isLegacyDefault ? [...savedColumns] : [...defaults.columns];
  for (const required of REQUIRED_COLUMNS) {
    if (!columns.includes(required)) columns.push(required);
  }
  return {
    search: "",
    filters: {
      status: kind === "overview" ? ["active"] : [],
      device: [],
      area: [],
      rule: [],
      integration: [],
      labels: [],
      domain: [],
      entity: [],
      detectedFrom: "",
      detectedTo: "",
      alert: [],
      profile: [],
      resolvedFrom: "",
      resolvedTo: "",
      activeFrom: "",
      activeTo: "",
    },
    columns,
    groupBy: ["none", "device", "area", "rule", "status"].includes(storedPreferences.groupBy)
      ? storedPreferences.groupBy
      : defaults.groupBy,
    sortBy: sortOptions.includes(storedPreferences.sortBy) && !usesPreviousOverviewDefaultSort
      ? storedPreferences.sortBy
      : defaults.sortBy,
    sortDirection: ["asc", "desc"].includes(storedPreferences.sortDirection)
      && !usesPreviousOverviewDefaultSort
      ? storedPreferences.sortDirection
      : defaults.sortDirection,
  };
};

export function loadTablePreferences() {
    let saved = {};
    try {
      saved = JSON.parse(window.localStorage?.getItem(TABLE_PREFERENCES_KEY) ?? "{}");
    } catch (_error) {
      saved = {};
    }
    return {
      overview: makeTableState("overview", saved?.overview),
      history: makeTableState("history", saved?.history),
    };
}

export function saveTablePreferences() {
    const preferences = Object.fromEntries(["overview", "history"].map((kind) => {
      const state = this._tableState[kind];
      return [kind, {
        columns: [...state.columns],
        groupBy: state.groupBy,
        sortBy: state.sortBy,
        sortDirection: state.sortDirection,
      }];
    }));
    try {
      window.localStorage?.setItem(TABLE_PREFERENCES_KEY, JSON.stringify(preferences));
    } catch (_error) {
      // Private browsing or a full storage quota must not make the panel unusable.
    }
}

function tablePreferencesObject(value) {
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function ensureRulesTableState() {
    if (this._tableState.rules) return this._tableState.rules;
    let stored = {};
    try {
      stored = tablePreferencesObject(JSON.parse(window.localStorage?.getItem(RULES_TABLE_PREFERENCES_KEY) ?? "{}"));
    } catch (_error) {
      stored = {};
    }
    this._tableState.rules = {
      search: "",
      filters: { enabled: [], labels: [], integration: [], device: [], domain: [], area: [] },
      groupBy: RULE_GROUPINGS.includes(stored.groupBy) ? stored.groupBy : "name",
      collapsed: new Set(Array.isArray(stored.collapsed)
        ? stored.collapsed.filter((key) => typeof key === "string").slice(-2000) : []),
      sortBy: RULES_COLUMNS.includes(stored.sortBy) ? stored.sortBy : "name",
      sortDirection: stored.sortDirection === "desc" ? "desc" : "asc",
    };
    return this._tableState.rules;
}

export function saveRulesTableState() {
    const state = this._ensureRulesTableState();
    try {
      window.localStorage?.setItem(RULES_TABLE_PREFERENCES_KEY, JSON.stringify({
        groupBy: state.groupBy,
        collapsed: [...state.collapsed].slice(-2000),
        sortBy: state.sortBy,
        sortDirection: state.sortDirection,
      }));
    } catch (_error) {
      // Private browsing or a full storage quota must not make the panel unusable.
    }
}

export { TABLE_PREFERENCES_KEY, RULES_TABLE_PREFERENCES_KEY, COHERENCE_STALE_MS, RULES_COLUMNS, REQUIRED_COLUMNS, DEFAULT_TABLE_STATE, makeTableState };
