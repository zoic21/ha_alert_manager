import { esc } from "../utils/escaping.js";

export function confirmPanelAction({ title, message = "", action }) {
  if (this._dismissConfirmation) return Promise.resolve(false);
  const dialog = document.createElement("ha-dialog");
  const opener = this.shadowRoot.activeElement;
  dialog.hass = this._hass;
  dialog.type = "alert";
  dialog.width = "small";
  dialog.headerTitle = title;
  dialog.preventScrimClose = true;
  dialog.scrimClickAction = "";
  dialog.escapeKeyAction = "";
  if (message) dialog.setAttribute("aria-describedby", "action-confirmation-description");
  dialog.innerHTML = `
    <span slot="headerNavigationIcon"></span>
    ${message ? `<div id="action-confirmation-description" class="action-confirmation-description">${esc(message)}</div>` : ""}
    <ha-dialog-footer slot="footer">
      <ha-button type="button" slot="secondaryAction" appearance="plain" data-confirm-choice="cancel" autofocus>${esc(this._t("buttons.cancel"))}</ha-button>
      <ha-button type="button" slot="primaryAction" appearance="accent" variant="danger" data-confirm-choice="confirm">${esc(action)}</ha-button>
    </ha-dialog-footer>`;
  return new Promise((resolve) => {
    const finish = (confirmed, restoreFocus = true) => {
      if (this._dismissConfirmation !== dismiss) return;
      this._dismissConfirmation = null;
      dialog.open = false;
      dialog.remove();
      if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
      resolve(confirmed);
    };
    const dismiss = () => finish(false, false);
    this._dismissConfirmation = dismiss;
    dialog.addEventListener("click", (event) => {
      const choice = event.target.closest?.("[data-confirm-choice]")?.dataset.confirmChoice;
      if (choice) finish(choice === "confirm");
    });
    dialog.addEventListener("closed", (event) => {
      if (event.target === dialog) finish(false);
    });
    this.shadowRoot.append(dialog);
    dialog.open = true;
  });
}

export function confirmDiscard(panel, key) {
  return panel._confirmAction({
    title: panel._t("confirmations.discard_title"),
    message: `${panel._t(key)}\n${panel._t("confirmations.discard_detail")}`,
    action: panel._t("buttons.discard"),
  });
}
