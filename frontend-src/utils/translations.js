import { esc } from "./escaping.js";

const PANEL_TRANSLATION_LOADING_KEY = "component.alert_manager.config_panel.loading";

const VALIDATION_ERROR_KEYS = new Map([
  ["Notification profile changed", "notification_profile_changed"],
  ["Invalid history settings", "invalid_history_settings"],
  ["History requires complete periods", "history_requires_complete_periods"],
  ["Invalid history metric", "invalid_history_metric"],
  ["Invalid history reference mode", "invalid_history_reference_mode"],
  ["Invalid history window", "invalid_history_window"],
  ["Invalid history target state", "invalid_history_target_state"],
  ["Invalid history confirmations", "invalid_history_confirmations"],
  ["Invalid history comparison", "invalid_history_comparison"],
  ["Invalid history parts", "invalid_history_parts"],
  ["Invalid anomaly settings", "invalid_anomaly_settings"],
  ["Invalid history range", "invalid_history_range"],
  ["Recorder history unavailable", "recorder_history_unavailable"],
  ["Recorder history truncated", "recorder_history_truncated"],
  ["Invalid resolution condition", "resolution_condition"],
  ["Sequence requires zero delay and no template", "sequence_options"],
  ["Sequence fields require a sequence source", "sequence_source"],
  ["Sequence requires between 2 and 20 steps", "sequence_steps"],
  ["Invalid sequence duration bounds", "sequence_bounds"],
  ["Invalid sequence duration mode", "sequence_mode"],
  ["Invalid sequence duration", "sequence_duration"],
  ["Invalid sequence step", "sequence_step"],

  ["Unsupported transition resolution mode", "transition_resolution_mode"],
  ["Automatic resolution must be between 1 and 31536000 seconds", "transition_expiration"],
  ["Transition departure and arrival must differ", "transition_distinct"],
  ["Transition values cannot be unknown or unavailable", "transition_unavailable"],
  ["Transition values must be finite", "transition_finite"],
  ["Transition values must be non-empty scalars", "transition_values"],
  ["notification_batch_delay must be an integer between 10 and 300 seconds", "notification_batch_delay"],
  ["Invalid rule family", "rule_family_invalid"],
  ["Rule name is required", "rule_name_required"],
  ["Rule name is too long", "rule_name_too_long"],
  ["Rule entity_ids must be a non-empty list", "rule_entities_required"],
  ["Rule entity_ids must contain at most 50 items", "rule_entities_too_many"],
  ["An entity cannot be repeated in the same rule", "rule_entity_duplicate"],
  ["Alert Manager entities cannot be monitored", "rule_entity_forbidden"],
  ["Attribute is required for attribute rules", "attribute_required"],
  ["Attribute wildcard paths must use complete .* segments", "attribute_path_invalid"],
  ["Attribute variation does not support wildcard paths", "attribute_variation_wildcard"],
  ["Variation rules require a numeric operator", "variation_operator_required"],
  ["Rule message must not exceed 1024 characters", "message_too_long"],
  ["Rule condition_template must be non-empty text of at most 65536 characters", "condition_template_too_long"],
  ["rules must contain at most 500 items", "rules_too_many"],
  ["Rule condition_template is required for Jinja-only rules", "jinja_required"],
  ["Rule condition_template is required for Variation rules", "variation_condition_required"],
  ["Duration must be an integer", "duration_integer"],
  ["Invalid rule evaluation interval", "evaluation_interval_invalid"],
  ["Transitions and sequences require event-driven evaluation", "evaluation_interval_event"],
  ["Duration must be between 0 and 31536000 seconds", "duration_range"],
  ["Numeric operators require one finite numeric value", "numeric_value_required"],
  ["Range operators require exactly two numeric bounds", "range_bounds_required"],
  ["Range operators require two finite numeric bounds", "range_bounds_invalid"],
  ["Range lower bound must not exceed upper bound", "range_bounds_order"],
  ["Text operators require at least one value", "text_value_required"],
  ["Text operator values must be scalar", "text_value_scalar"],
  ["Text operator values must not be empty", "text_value_empty"],
  ["Text operator values must be unique", "text_value_duplicate"],
]);

const VALIDATION_ERROR_PREFIX_KEYS = [
  ["Unknown or resolved alert id:", "alert_not_found"],
  ["Alert reevaluation requires running monitoring", "reevaluation_unavailable"],
  ["Missing rule field:", "rule_field_missing"],
  ["Unsupported value source:", "source_unsupported"],
  ["Unsupported operator:", "operator_unsupported"],
  ["Invalid rule condition_template:", "jinja_invalid"],
  ["Invalid rule message template:", "jinja_invalid"],
  ["Jinja templates cannot reference Alert Manager entities", "jinja_self_reference"],
  ["Invalid YAML:", "yaml_invalid"],
];

export function showTranslationBootstrap() {
    if (this._translations[PANEL_TRANSLATION_LOADING_KEY] || this._englishTranslations[PANEL_TRANSLATION_LOADING_KEY]) return false;
    const nativeText = (key) => esc(this._hass?.localize?.(`ui.common.${key}`) ?? "");
    const failed = !this._loading && this._notice?.kind === "error";
    this.shadowRoot.innerHTML = `<style>${this._styles()}</style><div class="loading" role="status">
      ${failed
        ? `<ha-alert alert-type="error">${nativeText("unknown_error")}</ha-alert>
          <ha-button data-action="retry-panel-load">${nativeText("retry")}</ha-button>`
        : `<ha-circular-progress indeterminate aria-label="${nativeText("loading")}"></ha-circular-progress>`}
    </div>`;
    return true;
}

export async function handleTranslationAction(action) {
    if (action !== "retry-panel-load") return false;
    if (this._loadPromise || this._translationPromise || !this._hass) return true;
    if (this._config) await this._reloadTranslations();
    else await this._load();
    return true;
}

export async function fetchTranslations(language) {
    if (this._translationsLanguage === language) return;
    const request = (requestedLanguage) => this._api.call({
      type: "frontend/get_translations",
      language: requestedLanguage,
      category: "config_panel",
      integration: "alert_manager",
    });
    const [localized, english] = await Promise.all([
      request(language),
      language === "en" ? Promise.resolve(null) : request("en"),
    ]);
    if (language !== this._language) return;
    const resources = localized?.resources ?? {};
    const englishResources = english?.resources ?? resources;
    if (!resources[PANEL_TRANSLATION_LOADING_KEY] && !englishResources[PANEL_TRANSLATION_LOADING_KEY]) {
      throw new Error("Missing Alert Manager translations");
    }
    this._translations = resources;
    this._englishTranslations = englishResources;
    this._translationsLanguage = language;
}

export async function reloadTranslations() {
    this._loading = true;
    this._render();
    const language = this._language;
    this._translationPromise = this._fetchTranslations(language);
    try {
      await this._translationPromise;
      this._notice = null;
    } catch (error) {
      this._notice = { kind: "error", text: this._errorText(error) };
    } finally {
      this._translationPromise = null;
      this._loading = false;
      if (language !== this._language) {
        void this._reloadTranslations();
        return;
      }
      this._render();
    }
}

export function t(key, params = {}) {
    const resourceKey = `component.alert_manager.config_panel.${key}`;
    const template = this._translations[resourceKey]
      ?? this._englishTranslations[resourceKey]
      ?? resourceKey;
    return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) => (
      Object.hasOwn(params, name) ? String(params[name] ?? "") : match
    ));
}

export function errorText(error) {
    const code = error?.code ?? error?.body?.code;
    const message = error?.message ?? error?.body?.message;
    if (code === "invalid_format" && typeof message === "string" && message) {
      const contextual = message.match(/^(steps\[(\d+)\]\.(value|duration|duration_max|duration_mode)|auto_resolve|sequence_timeout|resolve_condition): (.+)$/);
      if (contextual) {
        const labels = {
          value: "rules.values", duration: "rules.sequence_duration",
          duration_max: "rules.sequence_maximum", duration_mode: "rules.sequence_timing",
          auto_resolve: "rules.auto_resolve", sequence_timeout: "rules.sequence_timeout",
          resolve_condition: "rules.resolve_mode_condition",
        };
        const field = this._t(labels[contextual[3] ?? contextual[1]]);
        const detail = errorText.call(this, { code, message: contextual[4] });
        return this._t(contextual[2] === undefined ? "errors.field_context" : "errors.sequence_field_context", {
          field, step: Number(contextual[2]) + 1, detail,
        });
      }
      const exactKey = VALIDATION_ERROR_KEYS.get(message);
      if (exactKey) return this._t(`errors.${exactKey}`);
      const prefix = VALIDATION_ERROR_PREFIX_KEYS.find(([value]) => message.startsWith(value));
      if (prefix) return this._t(`errors.${prefix[1]}`);
    }
    return this._t(`errors.${["invalid_format", "not_loaded"].includes(code) ? code : "unknown"}`);
}
