// Shared by the panel and the standalone dashboard bundle. Keep HA themes usable
// when the optional Signature properties are absent.
export const signatureCardStyles = `
    --ha-card-border-radius: var(--signature-card-border-radius, 22px);
    border-radius: var(--ha-card-border-radius);
    border: 1px solid var(--signature-card-border-color, color-mix(in srgb, var(--primary-text-color) 5%, transparent));
    box-shadow: var(--signature-card-box-shadow, var(--ha-card-box-shadow, 0 2px 10px #00000009));`;
