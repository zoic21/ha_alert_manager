import { MDI_CLOSE } from "../utils/constants.js";
import { esc } from "../utils/escaping.js";
import { entityDisplayName } from "../utils/formatting.js";

import { renderDrawerResizeHandle, renderSideDrawer } from "../components/configuration-drawer.js";
import { correctionIdentity, correctionPair } from "../components/coherence-findings.js";

function entityReplacementTitle(state, t) {
  if (state.detailOnly) return t("coherence.overview.details");
  if (state.result) return t("coherence.overview.completed");
  if (state.coherenceCorrection && state.findings.some((row) => row.entity !== state.findings[0].entity)) return t("coherence.overview.verify");
  return t(state.preview || state.coherenceCorrection ? "coherence.overview.verify_single" : "coherence.overview.replace");
}

export function renderEntityReplacement(context) {
  const { state, t, bottomSheetTag } = context;
  if (!state) return "";
  const drawer = `<ha-card outlined id="entity-replacement-dialog" class="side-drawer configuration-drawer co-editor" role="dialog" aria-modal="false" aria-labelledby="co-editor-title">
    ${renderEntityReplacementBody(context)}</ha-card>`;
  return renderSideDrawer({ drawer, bottomSheetTag, backdropClass: "configuration-drawer-backdrop co-backdrop", closeAction: "close-entity-replacement" });
}

function sourceAction(row, t) {
  if (!row?.link) return "";
  const label = esc(`${t("coherence.open")} · ${row.source}`);
  return `<ha-icon-button data-action="open-coherence-source" data-row-index="${row.index}" aria-label="${label}" title="${label}"><ha-icon icon="mdi:open-in-new"></ha-icon></ha-icon-button>`;
}

function sourceList(state, t) {
  const rows = state.findings?.filter((row) => !state.preview || !row.replaceable && !row.selectable);
  if (!rows?.length) return "";
  return `<section class="co-block"><strong>${esc(t(state.preview ? "coherence.overview.manual" : "coherence.overview.sources"))}</strong>
    ${rows.map((row) => `<div class="co-use"><div class="am-identity">
      <strong>${esc(row.source)}</strong><small>${esc(row.type)}${row.file?.startsWith("integration/") ? "" : ` · ${esc(row.file)}:${esc(row.line)}`}</small>
      ${state.preview ? `<code>${esc(row.entity)}</code>` : ""}
      ${row.replaceable || row.selectable ? "" : `<small>${esc(t("coherence.overview.read_only"))}</small>`}
    </div>${sourceAction(row, t)}</div>`).join("")}</section>`;
}

function previewGroups({ state, t, hass, formatDate = (value) => value }) {
  const { preview, coherenceCorrection } = state;
  const groups = new Map();
  const sources = new Map();
  for (const row of state.findings ?? []) sources.set(JSON.stringify([row.entity, row.file, row.line]), row);
  for (const row of preview.replacements) {
    const oldId = row.old_entity_id || preview.old_entity_id;
    const source = sources.get(JSON.stringify([oldId, row.file, String(row.line)]));
    if (!groups.has(oldId)) groups.set(oldId, { newId: row.new_entity_id || preview.new_entity_id, source, uses: [] });
    const live = row.source_type === "integration";
    const label = live ? row.source_name : `${row.source_name} · ${row.file}:${row.line}:${row.column}`;
    const detail = live ? ""
      : `${t(`coherence.types.${row.source_type}`)} · ${row.file} · ${t("coherence.replacement.location", row)}`;
    groups.get(oldId).uses.push(`<div class="co-use">
      <label class="entity-replacement-row">
        <ha-checkbox data-replacement-id="${esc(row.id)}" ${state.selected.has(row.id) ? "checked" : ""} ${state.busy ? "disabled" : ""} aria-label="${esc(label)}"></ha-checkbox>
        <span><strong>${esc(row.source_name)}</strong>${detail ? `<small>${esc(detail)}</small>` : ""}</span>
      </label>${sourceAction(source, t)}
    </div>`);
  }
  return [...groups].map(([oldId, { newId, source, uses }]) => {
    const subtitle = coherenceCorrection ? t("coherence.overview.renamed")
      + (source?.renamedAt ? ` · ${formatDate(source.renamedAt)}` : "") : t("coherence.replacement.new");
    return `<section class="co-block">${correctionIdentity(hass, newId, subtitle, t)}
      ${correctionPair(oldId, newId)}${uses.join("")}</section>`;
  }).join("");
}

function selectionSummary(state, t) {
  const files = new Set();
  for (const row of state.preview.replacements) {
    if (state.selected.has(row.id)) files.add(row.file);
  }
  const count = state.selected.size;
  if (!count) return t("coherence.overview.none_selected");
  const selected = t(count === 1 ? "coherence.overview.selected_one" : "coherence.overview.selected", { count });
  const locations = t(files.size === 1 ? "coherence.overview.files_one" : "coherence.overview.files", { count: files.size });
  return `${selected} · ${locations}`;
}

function canPreviewReplacement(state) {
  const from = state.old_entity_id?.trim();
  const to = state.new_entity_id?.trim();
  return Boolean(from && to && from !== to);
}

function renderEntityReplacementBody(context) {
  const { state, t } = context;
  const { preview, result, findings, detailOnly, coherenceCorrection: correction } = state;
  const selected = state.selected?.size ?? 0;
  const integrationOnly = preview?.replacements.length && preview.replacements.every((row) => row.source_type === "integration");
  const first = findings?.[0];
  const single = first && findings.every((row) => row.entity === first.entity);
  const close = esc(t("buttons.close"));
  const canEdit = !result && !detailOnly && (!correction || preview);
  const content = result
    ? `<ha-alert alert-type="success">${esc(t("coherence.replacement.success", result))}</ha-alert>
       <p>${esc(t(result.yaml_changed ? "coherence.replacement.reload" : "coherence.replacement.dashboard_saved"))}</p>`
    : preview
      ? `<small role="status" data-replacement-count>${esc(selectionSummary(state, t))}</small>
         ${preview.files_skipped ? `<ha-alert alert-type="warning">${esc(t("coherence.stats.skipped", { count: preview.files_skipped }))}</ha-alert>` : ""}
         ${preview.replacements.some((row) => row.source_type === "integration" && row.old_entity_id?.startsWith("climate.")) ? `<ha-alert alert-type="warning">${esc(t("coherence.replacement.thermostat"))}</ha-alert>` : ""}
         ${preview.replacement_count ? previewGroups(context) : `<p>${esc(t("coherence.replacement.empty"))}</p>`}
         ${sourceList(state, t)}
         <small>${esc(t(integrationOnly ? "coherence.replacement.integration" : "coherence.replacement.api_help"))}</small>`
      : correction ? state.busy ? `<p role="status">${esc(t("coherence.replacement.busy"))}</p>` : sourceList(state, t)
      : `${first ? `<div class="co-block"><strong>${esc(first.message || t(first.deletedAt ? "coherence.overview.deleted" : "coherence.overview.unknown"))}</strong>
           ${first.name ? `<strong>${esc(first.name)}</strong>` : ""}
           <code>${esc(first.entity)}</code>
           ${first.deletedAt ? `<small>${esc(context.formatDate(first.deletedAt))}</small>` : ""}</div>` : ""}
         ${detailOnly ? "" : `<p>${esc(t("coherence.replacement.help"))}</p>
         <div class="entity-replacement-fields">
           ${first ? "" : `<ha-selector data-replacement-field="old_entity_id" aria-label="${esc(t("coherence.replacement.old"))}"></ha-selector>`}
           <ha-selector data-replacement-field="new_entity_id" aria-label="${esc(t("coherence.replacement.new"))}"></ha-selector>
         </div>`}
         ${sourceList(state, t)}`;
  return `${renderDrawerResizeHandle(t("rules.aria_resize"))}
    <ha-dialog-header show-border>
      <ha-icon-button slot="navigationIcon" path="${MDI_CLOSE}" data-action="close-entity-replacement" aria-label="${close}" title="${close}" ${state.busy ? "disabled" : ""}></ha-icon-button>
      <span slot="title" id="co-editor-title">${esc(entityReplacementTitle(state, t))}</span>
      ${canEdit ? `<ha-button slot="actionItems" appearance="accent" variant="brand" data-action="${preview ? "apply" : "preview"}-entity-replacement" ${state.busy ? "disabled loading" : (preview ? !selected : !canPreviewReplacement(state)) ? "disabled" : ""}>${esc(preview ? t("coherence.overview.apply", { count: selected }) : t("coherence.replacement.preview"))}</ha-button>` : ""}
    </ha-dialog-header>
    <div class="side-drawer-form" aria-busy="${Boolean(state.busy)}"><section class="entity-replacement-content">
      ${state.error ? `<ha-alert alert-type="error" role="alert">${esc(state.error)}</ha-alert>` : ""}
      ${preview && !result && !correction ? `<ha-button appearance="plain" data-action="back-entity-replacement" ${state.busy ? "disabled" : ""}><ha-icon slot="start" icon="mdi:pencil"></ha-icon>${esc(t("coherence.replacement.back"))}</ha-button>` : ""}
      ${content}
      ${single && first.ignorable && !result && !state.busy ? `<ha-button appearance="plain" data-action="ignore-coherence-entity" data-entity-id="${esc(first.entity)}"><ha-icon slot="start" icon="mdi:eye-off-outline"></ha-icon>${esc(t("coherence.overview.ignore"))}</ha-button>` : ""}
    </section></div>`;
}

function refreshEntityReplacement(context) {
  const state = context._entityReplacement;
  const dialog = context.shadowRoot?.querySelector?.("#entity-replacement-dialog");
  if (!dialog || !state) return context._refreshCoherenceDrawer();
  const t = (key, values) => context._t(key, values);
  const scroll = dialog.querySelector?.(".side-drawer-form")?.scrollTop ?? 0;
  dialog.innerHTML = renderEntityReplacementBody({ state, t, hass: context._hass, formatDate: (value) => context._date(value) });
  const scroller = dialog.querySelector?.(".side-drawer-form");
  if (scroller && state.busy) scroller.scrollTop = scroll;
  hydrateEntityReplacement(context.shadowRoot, context);
  if (!state.busy) dialog.querySelector?.('[slot="navigationIcon"]')?.focus?.({ preventScroll: true });
}

export function hydrateEntityReplacement(root, context) {
  const dialog = root?.querySelector?.("#entity-replacement-dialog");
  const state = context._entityReplacement;
  if (!dialog || !state) return;
  const sheet = dialog.closest?.(".side-drawer-bottom-sheet");
  if (sheet) sheet.dismissable = !state.busy;
  const fields = dialog.querySelectorAll("[data-replacement-field]");
  if (fields.length && !globalThis.customElements?.get("ha-selector")) {
    // Direct navigation may precede registration of HA's editor controls.
    void context._loadNativeBottomSheet?.(true);
  }
  const entityIds = new Set(fields.length ? [
    ...Object.keys(context._hass?.states ?? {}),
    ...Object.keys(context._hass?.entities ?? {}),
  ] : []);
  const options = [...entityIds].sort().map((value) => {
    const name = entityDisplayName(context._hass, value);
    return { value, label: name && name !== value ? `${name} (${value})` : value };
  });
  fields.forEach((control) => {
    const field = control.dataset.replacementField;
    control.hass = context._hass;
    control.label = context._t(`coherence.replacement.${field === "old_entity_id" ? "old" : "new"}`);
    control.selector = { select: { options, custom_value: true, mode: "dropdown" } };
    control.value = state[field];
    control.disabled = state.busy;
    if (control.dataset.configured) return;
    control.dataset.configured = "true";
    control.addEventListener("value-changed", (event) => {
      if (state.busy || state !== context._entityReplacement || (dialog.contains && !dialog.contains(control))) return;
      state[field] = String(event.detail?.value ?? "");
      control.value = state[field];
      const preview = dialog.querySelector?.('[data-action="preview-entity-replacement"]');
      if (preview) preview.disabled = !canPreviewReplacement(state);
    });
  });
  dialog.querySelectorAll("[data-replacement-id]").forEach((checkbox) => {
    if (checkbox.dataset.configured) return;
    checkbox.dataset.configured = "true";
    checkbox.addEventListener("change", () => {
      if (state.busy || state !== context._entityReplacement || (dialog.contains && !dialog.contains(checkbox))) return;
      const id = checkbox.dataset.replacementId;
      if (checkbox.checked) state.selected.add(id);
      else state.selected.delete(id);
      dialog.querySelector("[data-replacement-count]").textContent = selectionSummary(state, context._t.bind(context));
      const apply = dialog.querySelector('[data-action="apply-entity-replacement"]');
      apply.disabled = !state.selected.size;
      apply.textContent = context._t("coherence.overview.apply", { count: state.selected.size });
    });
  });
}

export async function handleEntityReplacementAction(action, button) {
  if (!["open", "close", "back", "preview", "apply"].some((prefix) => action === `${prefix}-entity-replacement`)) return false;
  if (this._readOnly || this._entityReplacement?.busy) return true;
  if (action === "open-entity-replacement") {
    this._configurationDrawer = null;
    this._entityReplacement = { old_entity_id: button?.dataset?.entityId ?? "", new_entity_id: "", preview: null, selected: new Set(), busy: false, error: null, result: null };
  } else if (action === "close-entity-replacement") {
    this._entityReplacement = null;
  } else if (action === "back-entity-replacement") {
    if (!this._entityReplacement?.preview || this._entityReplacement.result || this._entityReplacement.coherenceCorrection) return true;
    this._entityReplacement.preview = null;
    this._entityReplacement.error = null;
  } else {
    const state = this._entityReplacement;
    if (!state || state.detailOnly || state.result) return true;
    state.error = null;
    state.busy = true;
    refreshEntityReplacement(this);
    try {
      if (action === "preview-entity-replacement") {
        const preview = state.coherenceCorrection
          ? await this._api.previewCoherenceCorrections(state.scannedAt, state.rowIndices)
          : await this._api.previewEntityReplacement(state.old_entity_id.trim(), state.new_entity_id.trim());
        if (state.coherenceCorrection) {
          const targets = new Map(state.findings.filter((row) => row.selectable).map((row) => [row.entity, row.target]));
          if (preview.replacements.some((row) => targets.get(row.old_entity_id) !== row.new_entity_id)) {
            throw Object.assign(new Error(), { code: "replacement_preview_stale" });
          }
        }
        state.preview = preview;
        state.selected = new Set(preview.replacements.map((row) => row.id));
      } else {
        if (!state.preview || !state.selected.size) return true;
        state.result = await this._api.applyEntityReplacement(state.preview.preview_id, [...state.selected]);
        this._coherenceSearch = "";
        try {
          this._coherence = await this._api.scanCoherence({ afterCurrent: true });
          this._coherenceScannedAt = this._coherence.scanned_at;
        } catch (error) {
          state.error = this._errorText(error);
          this._notice = { kind: "error", text: state.error };
        }
      }
    } catch (error) {
      const code = error?.code ?? error?.body?.code;
      state.error = ["replacement_entity_invalid", "replacement_entity_missing", "replacement_integration_invalid", "replacement_selection_invalid", "replacement_yaml_invalid", "replacement_preview_stale", "replacement_failed", "replacement_rollback_failed", "replacement_incomplete"].includes(code)
        ? this._t(`coherence.replacement.errors.${code}`) : this._errorText(error);
    } finally {
      state.busy = false;
      if (state === this._entityReplacement) refreshEntityReplacement(this);
      if (state.result) this._refreshCoherenceData();
    }
    return true;
  }
  if (action === "back-entity-replacement") refreshEntityReplacement(this);
  else this._refreshCoherenceDrawer();
  return true;
}
