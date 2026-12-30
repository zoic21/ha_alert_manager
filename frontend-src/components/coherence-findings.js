import { esc } from "../utils/escaping.js";
import { entityDisplayName } from "../utils/formatting.js";
import { liveSignature } from "./alert-measure.js";
import { MDI_DOTS_VERTICAL } from "../utils/constants.js";

function coherenceCount(t, key, count) {
  return t(`coherence.overview.${key}${count === 1 ? "_one" : ""}`, { count });
}

function referenceIdentity(hass, id, name) {
  const state = hass?.states?.[id];
  const icon = state?.attributes?.icon || hass?.entities?.[id]?.icon
    || (state?.attributes?.device_class === "temperature" ? "mdi:thermometer"
      : state?.attributes?.device_class === "power" ? "mdi:flash-outline"
        : ({ light: "mdi:lightbulb-outline", script: "mdi:script-text-outline", automation: "mdi:robot-outline" })[id.split(".")[0]]);
  return { name: entityDisplayName(hass, id, name), icon: icon || "mdi:link-variant" };
}

export function groupCoherenceFindings(rows, hass, t) {
  const groups = new Map();
  for (const row of rows) {
    // Trigger identifiers are local to an automation.
    const key = JSON.stringify([row.kind, row.entity, ...(row.kind === "trigger_id" ? [row.file, row.source] : [])]);
    if (!groups.has(key)) groups.set(key, { first: row, rows: [], files: new Set() });
    const group = groups.get(key);
    group.rows.push(row);
    group.files.add(row.file);
    if (row.selectable) group.target = row.target;
    if (row.replaceable) group.replaceable = true;
  }
  for (const group of groups.values()) {
    const { first, rows: entries, target } = group;
    const id = target || first.entity;
    const identity = first.ignorable ? referenceIdentity(hass, id, first.name) : { name: first.entity, icon: "mdi:link-variant-off" };
    group.name = identity.name;
    group.icon = identity.icon;
    group.reason = target ? t("coherence.overview.renamed") : first.message || t(first.deletedAt ? "coherence.overview.deleted" : "coherence.overview.unknown");
    group.search = [group.name, group.reason, ...entries.map((row) => row.search_index)].join(" ").toLowerCase();
  }
  return [...groups.values()];
}

export function filterCoherenceGroups(groups, search) {
  const words = search.toLowerCase().trim().split(/\s+/);
  return groups.filter((group) => words.every((word) => group.search.includes(word)));
}

export function correctionPair(oldId, newId) {
  return `<div class="co-pair"><code>${esc(oldId)}</code><code>${esc(newId)}</code></div>`;
}

export function correctionIdentity(hass, newId, subtitle, t) {
  const { name, icon } = referenceIdentity(hass, newId);
  const info = esc(t("coherence.entity_renames.more_info"));
  return `<div class="co-heading"><span class="am-symbol"><ha-icon icon="${esc(icon)}"></ha-icon></span>
    <div class="am-identity"><strong>${esc(name)}</strong><small>${esc(subtitle)}</small></div>
    ${hass?.states?.[newId] ? `<ha-icon-button data-action="more-info" data-entity-id="${esc(newId)}" aria-label="${info}" title="${info}"><ha-icon icon="mdi:information-outline"></ha-icon></ha-icon-button>` : ""}</div>`;
}

function findingMarkup(group, context) {
  const { t, result } = context;
  const { first, target, rows, name, icon } = group;
  const uses = coherenceCount(t, "uses", rows.length);
  const props = `role="button" tabindex="0" data-action="open-coherence-group" data-row-index="${first.index}" data-scan="${esc(result.scanned_at)}"`;
  const chevron = `<ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon>`;
  const symbol = `<span class="am-symbol"><ha-icon icon="${esc(icon)}"></ha-icon></span>`;
  if (target) {
    return `<ha-card outlined class="co-proposal" ${props}>
      <div class="co-heading">${symbol}<div class="am-identity"><strong>${esc(name)}</strong>
        <small>${esc(uses)} · ${esc(coherenceCount(t, "files", group.files.size))}</small></div>${chevron}</div>
      ${correctionPair(first.entity, target)}
    </ha-card>`;
  }
  return `<div class="co-review" ${props}>${symbol}<div class="am-identity"><strong>${esc(name)}</strong>
    ${name !== first.entity ? `<small>${esc(first.entity)}</small>` : ""}</div>
    <small>${esc(group.reason)} · ${esc(uses)}</small>
    <span class="co-link">${esc(t(group.replaceable ? "coherence.overview.choose" : "coherence.open"))}</span>${chevron}</div>`;
}

export function coherenceList(context) {
  const { groups, search, result, t } = context;
  if (!groups.length) {
    const recent = result?.recent_corrections;
    if (!result || !Array.isArray(recent) || !recent.length) return "";
    return `<div class="co-section"><h2>${esc(t("coherence.overview.recent"))}</h2></div>
      <ha-card outlined class="co-list">${recent.slice(0, 4).map((change) => `
        <div class="co-recent"><ha-icon icon="mdi:check-circle-outline"></ha-icon>
          <div class="am-identity">${correctionPair(change.old_entity_id, change.new_entity_id)}</div>
          <small>${esc(coherenceCount(t, "uses", change.count))} · ${esc(context.formatDate(change.applied_at))}</small>
        </div>`).join("")}</ha-card>`;
  }
  const visible = filterCoherenceGroups(groups, search);
  const proposals = visible.filter((group) => group.target);
  const review = visible.filter((group) => !group.target);
  if (!visible.length) return `<div class="empty compact">${esc(t("coherence.overview.no_match"))}</div>`;
  const heading = (key, count) => `<h2>${esc(t(`coherence.overview.${key}`))}<span>${count}</span></h2>`;
  return `${proposals.length ? `<div class="co-section">${heading("proposed", proposals.length)}
      <ha-button appearance="accent" variant="brand" data-action="review-coherence" data-scan="${esc(result.scanned_at)}">${esc(coherenceCount(t, "review", proposals.length))}</ha-button></div>
    <div class="am-cards">${proposals.map((group) => findingMarkup(group, context)).join("")}</div>` : ""}
    ${review.length ? `<div class="co-section">${heading("examine", review.length)}</div>
      <ha-card outlined class="co-list">${review.map((group) => findingMarkup(group, context)).join("")}</ha-card>` : ""}`;
}

export function coherenceOverview(context) {
  const { t, groups, rows, result, loading, search, warnings, formatDate, entityExportLoading } = context;
  const scan = result?.scanned_at;
  const status = loading ? "busy" : !scan ? "idle" : groups.length ? "issues" : warnings ? "partial" : "clear";
  const title = loading ? t("coherence.scanning") : !scan ? t("coherence.title")
    : groups.length ? coherenceCount(t, "issues", groups.length)
      : t(warnings ? "coherence.overview.partial" : "coherence.overview.clear");
  const checked = coherenceCount(t, "checked", result?.references_checked ?? 0);
  const summary = groups.length
    ? [coherenceCount(t, "uses", rows.length), coherenceCount(t, "files", new Set(rows.map((row) => row.file)).size), checked]
    : scan ? [checked, coherenceCount(t, "files", result.files_scanned ?? 0)] : [t("coherence.not_scanned")];
  const icon = ({ busy: "refresh", idle: "magnify", issues: "link-variant-off", partial: "alert-outline", clear: "check-circle-outline" })[status];
  const scanLabel = esc(t(loading ? "coherence.scanning" : "coherence.scan"));
  const menu = esc(t("coherence.overview.options"));
  const report = esc(t("coherence.overview.report"));
  const shortcut = (action, label, icon) => `<ha-button appearance="plain" data-action="${action}"><ha-icon slot="start" icon="mdi:${icon}"></ha-icon>${esc(t(`coherence.overview.${label}`))}</ha-button>`;
  return `<ha-card outlined class="co-banner co-${status}">
    <div class="co-top">
      <div class="co-heading" role="status"><span class="am-symbol"><ha-icon icon="mdi:${icon}"></ha-icon></span>
        <div class="am-identity"><strong>${esc(title)}</strong><small>${esc(summary.join(" · "))}</small></div>
      </div>
      ${liveSignature(Boolean(scan || loading))}
      <div class="co-toolbar">
        ${scan ? `<div role="button" tabindex="0" data-action="open-coherence-report" title="${report}">
          <small>${esc(t("coherence.overview.last"))}</small><strong>${esc(formatDate(scan))}</strong></div>
          <ha-icon-button data-action="scan-coherence" aria-label="${scanLabel}" title="${scanLabel}" ${loading ? "disabled" : ""}><ha-icon icon="mdi:refresh"></ha-icon></ha-icon-button>`
          : `<ha-button appearance="accent" data-action="scan-coherence" ${loading ? "disabled loading" : ""}>${scanLabel}</ha-button>`}
        <ha-dropdown id="coherence-menu" placement="bottom-end">
          <ha-icon-button slot="trigger" path="${MDI_DOTS_VERTICAL}" aria-label="${menu}" title="${menu}"></ha-icon-button>
          <ha-dropdown-item value="open-coherence-report"><ha-icon slot="icon" icon="mdi:file-chart-outline"></ha-icon>${report}</ha-dropdown-item>
          <ha-dropdown-item value="open-coherence-ignored"><ha-icon slot="icon" icon="mdi:eye-off-outline"></ha-icon>${esc(t("coherence.overview.ignored"))}</ha-dropdown-item>
          <ha-dropdown-item value="export-entities" ${entityExportLoading ? "disabled" : ""}><ha-icon slot="icon" icon="mdi:download"></ha-icon>${esc(t(entityExportLoading ? "coherence.export.loading" : "coherence.export.button"))}</ha-dropdown-item>
        </ha-dropdown>
      </div>
    </div>
    <div class="co-links">${shortcut("open-entity-renames", "renames", "rename-box-outline")}
      ${shortcut("open-deleted-entities", "deletions", "delete-clock-outline")}
      ${shortcut("open-entity-replacement", "replace", "swap-horizontal")}</div>
  </ha-card>
  ${warnings ? `<ha-alert alert-type="warning" class="co-warning">${warnings}</ha-alert>` : ""}
  ${groups.length ? `<div class="am-search"><ha-input-search id="coherence-search" appearance="outlined" type="search" value="${esc(search)}" placeholder="${esc(t("coherence.overview.search"))}" aria-label="${esc(t("coherence.overview.search"))}"></ha-input-search></div>` : ""}
  <div data-coherence-list aria-live="polite">${coherenceList(context)}</div>`;
}
