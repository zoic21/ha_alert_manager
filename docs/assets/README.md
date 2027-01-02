# Alert Manager visual assets

- `alert-manager-mark.svg`: maintainable square vector source for avatars and small sizes.
- `alert-manager-logo.svg`: adaptable horizontal wordmark for documentation.
- `../../../custom_components/alert_manager/brand/icon.png`: 256 × 256 integration
  icon generated from the square vector source.
- `../../../custom_components/alert_manager/brand/icon@2x.png`: 512 × 512 version
  for high-density displays.

The turquoise outline and coral alert use the same artwork on light and dark
backgrounds; no separate dark icon is needed.

The artwork is original to Alert Manager, uses a transparent background and does
not reuse the Home Assistant logo. The sidebar deliberately keeps the native
`mdi:alert-circle-outline` identifier because Home Assistant panels only accept an
MDI icon there.

## Screenshots

Captured in a local Home Assistant 2026.12.3 instance with Alert Manager 2.19.0-dev.15,
fictional entities and example rules. The mobile view uses a 390 × 844 viewport.

| View | English | Français |
| --- | --- | --- |
| Active alerts | [Open](screenshots/alerts-en.webp) | [Alertes actives](screenshots/alerts-fr.webp) |
| Dashboard card | [Open](screenshots/card-en.webp) | [Carte du tableau de bord](screenshots/card-fr.webp) |
| Alerts on mobile | [Open](screenshots/mobile-en.webp) | [Alertes sur mobile](screenshots/mobile-fr.webp) |
| Upcoming alert with countdown | [Open](screenshots/pending-en.webp) | [Alerte à venir avec compte à rebours](screenshots/pending-fr.webp) |
| Custom rules and thresholds | [Open](screenshots/rules-en.webp) | [Règles personnalisées et seuils](screenshots/rules-fr.webp) |
| Missing entity references | [Open](screenshots/coherence-en.webp) | [Références à des entités manquantes](screenshots/coherence-fr.webp) |
| Automatic monitoring and configuration | [Open](screenshots/settings-en.webp) | [Surveillance automatique et configuration](screenshots/settings-fr.webp) |

## Earlier screenshots

These French screenshots show earlier versions of the interface. Some remain
in the detailed guides for reference. Keep the original filenames and URL-encode spaces and
accented characters in Markdown/HTML links. When replacing or deleting an image,
update every reference and this inventory together.

| File | Content | Detailed guide |
| --- | --- | --- |
| [dashboard.png](screenshots/dashboard.png) | Overview counters, filters and alert table. | [Dashboard and history](../dashboard-and-history.md) |
| [incomming.png](screenshots/incomming.png) | Upcoming alerts and pending alert details. | [Dashboard and history](../dashboard-and-history.md#read-the-timeline) |
| [alert.png](screenshots/alert.png) | Resolved sequence, recorded steps and notification timeline. | [Dashboard and history](../dashboard-and-history.md#read-the-timeline) |
| [card.png](screenshots/card.png) | Compact dashboard card. | [Dashboard card](../dashboard-and-history.md#add-the-dashboard-card) |
| [card configuration.png](screenshots/card%20configuration.png) | Native visual card editor. | [Dashboard card](../dashboard-and-history.md#add-the-dashboard-card) |
| [regle personalisée.png](screenshots/regle%20personalis%C3%A9e.png) | Custom rules table and rule editor. | [Custom rules](../custom-rules.md#find-and-organize-rules) |
| [sequence.png](screenshots/sequence.png) | Sequence steps, timeout and resolution settings. | [Ordered sequences](../custom-rules.md#ordered-sequences) |
| [notification.png](screenshots/notification.png) | Notification profile with standard and informational exceptions. | [Informational notifications](../configuration.md#informational-neutral-notifications) |
| [configuration.png](screenshots/configuration.png) | Monitoring status, pack switches, notification profiles and maintenance tools. | [Configuration](../configuration.md) |
| [coherence.png](screenshots/coherence.png) | Coherence page and deleted-entity list. | [Deleted entities](../coherence.md#deleted-entities) |
