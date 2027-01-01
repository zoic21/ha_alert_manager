import "./frontend-ready.js";
import { navigate } from "../utils/navigation.js";
import { connectDashboard } from "../api/dashboard.js";
import { batteryPercent } from "../components/battery-meter.js";
import { liveSignature } from "../components/alert-signature.js";
import { ALERT_APPEARANCE, AUTOMATIC_ALERT_APPEARANCE } from "../utils/constants.js";
import { esc } from "../utils/escaping.js";
import { conditionText, date, displayValue, durationText, entityDisplayIcon, entityDisplayName } from "../utils/formatting.js";
import { DASHBOARD_MOBILE_QUERY, dashboardStyles } from "../styles/dashboard-styles.js";
import { dashboardText } from "./translations.js";
import { dashboardGroups, dashboardName, dashboardTarget } from "./groups.js";
import { dashboardLayout, TILE_HEIGHT } from "./layout.js";
import { AlertManagerCardEditor, dashboardIconColor, validateDashboardConfig } from "./editor.js";

const dashboardSignature = liveSignature(true);

export class AlertManagerCard extends HTMLElement {
  // HA must keep the hidden card connected so a new alert can make it visible.
  connectedWhileHidden = true;
  _value = { status: "loading" };
  _config = { max_tiles: 5 };
  _preview = false;
  _width = 0;
  _collapsed = false;
  _ruleIcons = [];
  _t = (key, params) => dashboardText(this._hass?.locale?.language, key, params);
  _durationText = durationText;
  _date = date;

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._alertStyles = document.createElement("style");
    this.shadowRoot.addEventListener("click", (event) => {
      const toggle = event.composedPath().find((node) => node?.dataset?.key === "summary");
      if (toggle) {
        this._collapsed = !this._collapsed;
        this._render();
        return;
      }
      if (event.composedPath().some((node) => node?.dataset?.retry !== undefined)) {
        this._subscription?.retry();
        return;
      }
      const link = event.composedPath().find((node) => node?.tagName === "A");
      if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (this._sample) return;
      navigate(link.getAttribute("href"));
    });
  }
  static getStubConfig() { return { type: "custom:alert-manager-card", max_tiles: 5 }; }
  static async getConfigElement() {
    // Use the native tile editor to load HA's form/selectors through its loader.
    if (!customElements.get("ha-form") && window.loadCardHelpers) {
      const helpers = await window.loadCardHelpers();
      const native = helpers.createCardElement({ type: "tile", entity: "sensor.alert_manager_main_active" });
      await native.constructor.getConfigElement?.();
    }
    return document.createElement("alert-manager-card-editor");
  }
  setConfig(config) {
    this._config = validateDashboardConfig(config, this._hass?.locale?.language);
    this._render();
  }
  set hass(hass) {
    const changed = hass?.locale?.language !== this._hass?.locale?.language
      || hass?.locale?.number_format !== this._hass?.locale?.number_format
      || ["entities", "devices", "areas"].some((key) => hass?.[key] !== this._hass?.[key]);
    this._hass = hass;
    this._language = hass?.locale?.language ?? "en";
    this._connect();
    if (changed) this._render();
    else this._syncRuleIcons();
  }
  set preview(value) { this._preview = Boolean(value); this._render(); }
  get preview() { return this._preview; }
  set editMode(value) { this.preview = value; }
  getCardSize() {
    return this.hidden ? 0 : Math.max(1, Math.ceil((this.getBoundingClientRect?.().height || TILE_HEIGHT) / 50));
  }
  getGridOptions() { return { columns: 12, min_columns: 3 }; }
  connectedCallback() {
    if (!this._resizeObserver && globalThis.ResizeObserver) {
      this._resizeObserver = new ResizeObserver(([entry]) => {
        const width = entry.contentRect.width;
        if (!width || width === this._width) return;
        this._width = width;
        // Height changes (including collapsing the band) and resizes inside
        // the same layout need neither a new snapshot nor a new DOM.
        const { band, visible } = this._layout();
        if (band !== this._band || visible !== this._tileCount) this._render();
      });
      this._resizeObserver.observe(this);
    }
    if (!this._mobileQuery && globalThis.matchMedia) {
      this._mobileQuery = globalThis.matchMedia(DASHBOARD_MOBILE_QUERY);
      this._onWidthChange = () => this._render();
      this._mobileQuery.addEventListener("change", this._onWidthChange);
    }
    this._connect();
    this._render();
  }
  disconnectedCallback() {
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    this._mobileQuery?.removeEventListener("change", this._onWidthChange);
    this._mobileQuery = null;
    this._subscription?.disconnect();
    this._subscription = null;
    this._connection = null;
  }
  _layout() {
    const mobile = this._mobileQuery?.matches ?? globalThis.matchMedia?.(DASHBOARD_MOBILE_QUERY).matches;
    const limit = mobile ? this._config.max_tiles_mobile ?? this._config.max_tiles : this._config.max_tiles;
    return dashboardLayout(this._width, this._groupCount ?? 0, limit, this._value.snapshot?.startup?.in_progress);
  }
  _connect() {
    if (!this.isConnected || !this._hass?.connection) return;
    if (this._connection !== this._hass.connection) {
      this._subscription?.disconnect();
      this._connection = this._hass.connection;
      this._subscription = connectDashboard(this._hass, (value) => {
        this._value = value;
        this._render();
      });
    } else {
      this._subscription?.update(this._hass);
    }
  }
  _typeName(type) {
    return this._t(type === "rule" ? "dashboard.custom_rules"
      : type === "coherence" ? "coherence.title"
        : Object.hasOwn(AUTOMATIC_ALERT_APPEARANCE, type) ? `packs.${type}.name` : "dashboard.alert");
  }
  _icon(type, alerts) {
    const name = esc(this._typeName(type));
    const alertType = Object.hasOwn(ALERT_APPEARANCE, type) ? type : "alert";
    const attributes = `data-alert-type="${alertType}" role="img" aria-label="${name}" title="${name}"`;
    if (type === "rule") {
      const id = alerts.find((item) => item.type === type)?.entity_id;
      // One icon per type. Different entities in the same group have no shared icon.
      if (id && alerts.every((item) => item.type !== type || item.entity_id === id)) {
        const entity = `data-rule-entity="${esc(id)}"`;
        if (customElements.get("ha-state-icon")) {
          return `<ha-state-icon class="alert-icon" ${entity} ${attributes}></ha-state-icon>`;
        }
        const icon = entityDisplayIcon(this._hass, id) || ALERT_APPEARANCE.rule.icon;
        return `<ha-icon class="alert-icon" icon="${esc(icon)}" ${attributes} ${entity}></ha-icon>`;
      }
    }
    return `<ha-icon class="alert-icon" icon="${ALERT_APPEARANCE[alertType].icon}" ${attributes}></ha-icon>`;
  }
  _syncRuleIcons(force = false) {
    // Only touch rendered rules. State-only updates should never rebuild the card.
    for (const icon of this._ruleIcons) {
      const id = icon.dataset.ruleEntity;
      const state = this._hass?.states?.[id];
      if (icon.localName === "ha-state-icon") {
        if (!force && icon.stateObj === state) continue;
        if ("hass" in icon) icon.hass = this._hass;
        icon.stateObj = state;
        icon.icon = state ? undefined : this._hass?.entities?.[id]?.icon || ALERT_APPEARANCE.rule.icon;
      } else {
        const fallback = entityDisplayIcon(this._hass, id) || ALERT_APPEARANCE.rule.icon;
        if (icon.icon !== fallback) icon.icon = fallback;
      }
    }
  }
  _reading(group, percentage) {
    if (group.alerts.length > 1) {
      const count = group.alerts.length;
      return `<span class="alert-reading">${count}<small> ${esc(this._t("dashboard.alerts"))}</small></span>`;
    }
    const [alert] = group.alerts;
    const params = alert.condition_params ?? {};
    const analysis = ["period", "anomaly"].includes(alert.source) && Number.isFinite(params.value);
    const value = percentage ? batteryPercent(alert.value) : analysis ? params.value : alert.value;
    if (!["battery", "rule"].includes(alert.type) || alert.condition_key === "automatic.battery_low"
      || !["number", "string"].includes(typeof value)
      || !String(value).trim() || !Number.isFinite(Number(value))) return "";
    const unit = analysis ? params.unit : alert.unit || (alert.type === "battery" ? "%" : "");
    const text = displayValue.call(this, value, unit, alert.entity_id);
    const number = unit && text.endsWith(unit) ? text.slice(0, -unit.length).trimEnd() : text;
    const threshold = percentage ? batteryPercent(params.threshold) : null;
    const title = threshold === null ? text : text + " · " + this._t("dashboard.battery_threshold", {
      value: threshold.toLocaleString(this._language),
    });
    return `<span class="alert-reading" title="${esc(title)}">${esc(number)}${number !== text ? `<small> ${esc(unit)}</small>` : ""}</span>`;
  }
  _summary(groups) {
    const count = groups.reduce((sum, group) => sum + group.alerts.length, 0);
    const devices = this._config.group_by_device !== false && groups.every((group) => group.alerts[0].device_id);
    return `<ha-button class="band-toggle" appearance="plain" data-key="summary" aria-controls="dashboard-items" aria-expanded="${!this._collapsed}">
      <span class="band-heading"><ha-icon icon="mdi:bell-ring-outline" aria-hidden="true"></ha-icon>
        <strong class="total">${esc(this._t("dashboard.active_count", { count }))}</strong>
        <strong class="short-total">${esc(this._t("dashboard.count", { count }))}</strong>
        <span class="band-wave" aria-hidden="true">${dashboardSignature.repeat(3)}</span>
        ${devices ? `<small>${esc(this._t("dashboard.devices", { count: groups.length }))}</small>` : ""}
        <ha-icon icon="mdi:chevron-down" aria-hidden="true"></ha-icon>
      </span>
    </ha-button>`;
  }
  _tile(group, band = false) {
    const alert = group.alerts[0];
    const multiple = group.alerts.length > 1;
    const coherence = !multiple && alert.type === "coherence";
    const name = dashboardName(alert, this._t, this._hass);
    const fullName = multiple ? name : coherence ? alert.name || name
      : entityDisplayName(this._hass, alert.entity_id, alert.name || alert.device_name || alert.rule_name || alert.entity_id || this._t("dashboard.alert"));
    const count = alert.condition_params?.count ?? alert.value;
    const fullMessage = (alert.type === "rule" && alert.message) || conditionText.call(this, alert) || alert.message || this._typeName(alert.type);
    const percentage = !multiple && alert.type === "battery" && (!alert.unit || alert.unit === "%");
    const reading = this._reading(group, percentage);
    const signal = !band && !multiple && reading
      ? `<span class="tile-signal">${dashboardSignature}${reading}</span>`
      : `${band ? "" : dashboardSignature}${reading}`;
    let message = fullMessage;
    if (multiple) {
      message = group.types.map((type) => type === "battery" ? this._t("dashboard.low_battery")
        : type === "unavailable" ? this._t("dashboard.offline") : this._typeName(type)).join(" · ");
    } else if (alert.type === "battery" && reading) {
      message = this._t("dashboard.low_battery");
    } else if (coherence && Number.isInteger(count) && count >= 0) {
      message = this._t(count === 1 ? "dashboard.coherence_one" : "dashboard.coherence_count", { count });
    }
    const age = this._config.show_age && group.oldest !== null && Number.isFinite(group.oldest)
      ? `<span class="age alert-age"><ha-relative-time data-age="${esc(new Date(group.oldest).toISOString())}"></ha-relative-time></span>` : "";
    const icon = `<div class="alert-icons${multiple ? " types" : percentage && reading ? " battery-badge" : ""}" title="${esc(group.types.map((type) => this._typeName(type)).join(" · "))}">
      ${group.types.map((type) => this._icon(type, group.alerts)).join("")}
      ${multiple ? `<span class="alert-count" aria-hidden="true">${group.alerts.length}</span>` : ""}</div>`;
    const type = group.types[0];
    const tileType = group.types.length === 1 && Object.hasOwn(ALERT_APPEARANCE, type)
      ? ` data-alert-type="${type}"` : "";
    return `<ha-card class="alert-tile" data-grouped="${multiple}"${tileType}><a class="tile alert-link" data-key="${esc(group.key)}" href="${esc(this._sample ? "/alert-manager/overview" : dashboardTarget(group, this._config))}">
      <ha-ripple></ha-ripple>
      ${icon}
      <div class="content alert-content"><div class="name alert-title" title="${esc(fullName)}">${esc(name)}</div>
        <div class="tile-meta">
          ${message || age ? `<div class="message alert-message${age ? " with-age" : ""}" title="${esc(multiple ? message : fullMessage)}">${age ? `${message ? `<span class="message-text">${esc(message)}</span>` : ""}${age}` : esc(message)}</div>` : ""}
        </div>
      </div>
      ${signal}
      ${band ? "" : `<ha-icon class="tile-chevron" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>`}
    </a></ha-card>`;
  }
  _render() {
    if (!this.shadowRoot) return;
    const { status, snapshot } = this._value;
    const startup = status === "ready" && snapshot.startup?.in_progress;
    let groups = status === "ready"
      ? dashboardGroups(snapshot.alerts, this._config, this._hass, this._t) : [];
    this._sample = this._preview && !startup && !groups.length;
    if (this._sample) {
      groups = dashboardGroups([{
        id: "preview", type: "battery", name: this._t("dashboard.preview_device"),
        condition: this._t("dashboard.preview_message"),
        condition_params: { threshold: 15 }, value: 10, unit: "%", active_since: "2026-01-01T00:00:00Z",
      }]);
    }
    const hidden = status === "ready" && !groups.length && (startup || !this._preview);
    if (this.hidden !== hidden) {
      this.hidden = hidden;
      this.dispatchEvent(new CustomEvent("card-visibility-changed", {
        detail: { value: !hidden }, bubbles: true, composed: true,
      }));
    }
    this._groupCount = groups.length;
    const { band, visible } = this._layout();
    if (band !== this._band) this._collapsed = band;
    this._band = band;
    this._tileCount = visible;
    const visibleTiles = this._collapsed ? [] : groups.slice(0, visible).map((group) => this._tile(group, band));
    if (!this._collapsed && groups.length && (startup || groups.length > visible)) {
      const count = groups.length - visible;
      const label = esc([
        startup ? this._t("dashboard.startup_detail") : "",
        count ? this._t(this._config.group_by_device === false ? "dashboard.more_count" : "dashboard.more_devices", { count }) : "",
      ].filter(Boolean).join(" · "));
      const target = dashboardTarget(null, this._config);
      const bubble = `<ha-card class="overflow"><a class="more" data-key="overflow" href="${esc(target)}" aria-label="${label}" title="${label}">
        <ha-ripple></ha-ripple>${startup ? '<ha-icon icon="mdi:timer-sand" aria-hidden="true"></ha-icon>' : ""}
        ${count ? `<span aria-hidden="true">+${count}</span>` : ""}${startup ? "" : '<ha-icon class="overflow-chevron" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>'}
      </a></ha-card>`;
      // Preserve the last tile/overflow pair for existing custom styles.
      visibleTiles.push(`<div class="tile-tail">${visibleTiles.pop()}${bubble}</div>`);
    }
    const tiles = visibleTiles.join("");
    let content = groups.length ? `<div class="tiles" id="dashboard-items"${this._collapsed ? " hidden" : ""}>${tiles}</div>` : "";
    if (band) content = `<ha-card class="band">${this._summary(groups)}${content}</ha-card>`;
    if (this._sample) content += `<div class="status">${esc(this._t("dashboard.preview"))}</div>`;
    else if (status !== "ready") content += `<ha-card><div class="status" role="status">${esc(this._t(`dashboard.${status}`))}
      ${status === "unavailable" ? `<ha-button appearance="plain" data-retry><ha-icon slot="start" icon="mdi:refresh" aria-hidden="true"></ha-icon>${esc(this._t("dashboard.retry"))}</ha-button>` : ""}</div></ha-card>`;
    const alignment = this._config.alignment ?? "left";
    const color = dashboardIconColor(this._config.icon_color);
    const automaticColors = this._config.icon_color === undefined || this._config.icon_color === "state"
      ? " data-automatic-colors" : "";
    const markup = `<style>${dashboardStyles}</style><div class="dashboard" data-alignment="${alignment}" style="--alert-icon-color: ${esc(color)}"${automaticColors}>${content}</div>`;
    const alertStyles = this._config.alert_styles ?? "";
    if (markup === this._markup && alertStyles === this._alertStyles.textContent) {
      // Locale settings can change without changing the surrounding markup.
      this._syncRuleIcons(true);
      this._hydrateAge();
      return;
    }
    const focused = this.shadowRoot.activeElement?.dataset?.key;
    this._markup = markup;
    this.shadowRoot.innerHTML = markup;
    // Keep CSS out of the HTML parser, even if it contains a closing style tag.
    // The shadow root isolates each card; later rules override the default style.
    this._alertStyles.textContent = alertStyles;
    this.shadowRoot.append(this._alertStyles);
    this._ruleIcons = this.shadowRoot.querySelectorAll("[data-rule-entity]");
    this._syncRuleIcons(true);
    this._hydrateAge();
    if (focused) {
      const controls = [...this.shadowRoot.querySelectorAll("[data-key]")];
      const target = controls.find((node) => node.dataset.key === focused)
        ?? controls.find((node) => node.dataset.key === "overflow") ?? controls[0];
      // The links become focusable once the native ha-card slots are rendered.
      if (target) requestAnimationFrame(() => {
        if (target.isConnected && !this.shadowRoot.activeElement) target.focus({ preventScroll: true });
      });
    }
    this.dispatchEvent(new CustomEvent("card-updated", { bubbles: true, composed: true }));
  }
  _hydrateAge() {
    for (const relative of this.shadowRoot.querySelectorAll("ha-relative-time[data-age]")) {
      relative.hass = this._hass;
      if (relative.datetime !== relative.dataset.age) {
        relative.datetime = relative.dataset.age;
        relative.textContent = this._date(relative.dataset.age);
      }
    }
  }
}

if (!customElements.get("alert-manager-card-editor")) customElements.define("alert-manager-card-editor", AlertManagerCardEditor);
if (!customElements.get("alert-manager-card")) customElements.define("alert-manager-card", AlertManagerCard);
window.customCards ??= [];
if (!window.customCards.some((card) => card.type === "alert-manager-card")) {
  window.customCards.push({ type: "alert-manager-card", name: "Alert Manager", preview: true,
    description: dashboardText(navigator.language, "dashboard.description") });
}
