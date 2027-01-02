# Dashboard and history

[Documentation](user-guide.md) · [Custom rules](custom-rules.md) · [Configuration](configuration.md) · [Coherence](coherence.md)

Use **Alerts** to see what needs attention now, the dashboard card for a compact view elsewhere in Home Assistant, and **History** to understand overlapping and recurring problems.

**Alerts** shows only active alerts by default. Select the upcoming or
acknowledged count to see those alerts. Select the active count to return to
active alerts. Selecting the same count twice shows active and upcoming alerts
together. Open a card for details or use its acknowledgement action.
Selecting an alert here or in the log opens the same resizable panel over the
right side of the page. On mobile, it opens from the bottom. Close it to return
to the list with your search and scroll position intact.
The small wave indicates activity. The time scale appears in **History**.
Both tabs keep the search field visible. Type to filter the cards or log entries
and use the clear button to restore the list. Each tab remembers its own search.
The chart continues to show the selected period and alert state.

Cards use two columns on wide screens, even with one result. On mobile, they
share a single column and scroll with the summary.

## Overview and alert states

An ongoing alert is **Upcoming**, **Active** or **Acknowledged**. Upcoming means a trigger hold or an ordered sequence is in progress; Active means the condition has been confirmed. Acknowledging an alert records that the problem is known, but leaves it available under the acknowledged count. Acknowledged alerts do not contribute to the active count.

When a condition clears, the alert is resolved and can be retained in History. A pending condition that disappears before activation does not enter history. Transitions and sequences have their own [automatic expiration behavior](custom-rules.md#transitions-and-automatic-resolution).

![Four active alerts, one upcoming and one acknowledged](assets/screenshots/alerts-en.webp)

Select **Upcoming** to check how long a condition still needs to hold.

![Water flow alert with a ten-minute delay](assets/screenshots/pending-en.webp)

Use the filter button next to the search field to refine the list. Administrators can use the selection button for bulk actions. Open an alert to see its triggering and current values, contextual access to the entity, notification deliveries and previous occurrences. Numeric display follows Home Assistant's entity precision and the user's number format without changing stored values.

Alerts and the history journal open the same drawer over the page. The header shows the rule and status. Its menu contains the available actions, including acknowledgement, reevaluation or deletion of a history entry. The summary shows the relevant reading, such as a battery level and threshold, available update or remaining delay. Resolved alerts use their recorded readings.

Administrators can use **Entity** for Home Assistant's more-info dialog, **Device** for the device page and **Rule** for the custom rule or automatic monitoring settings. Only applicable links appear. Alerts about backups, repairs, apps, integrations or consistency checks link to their corresponding pages. Expand **Technical details** to copy the entity or alert ID.

Alert details show Home Assistant labels below the summary, including labels from the
rule or automatic pack, entity and device. Active, pending and acknowledged alerts
use current labels. On resolution, their IDs, names, colors and icons are saved in
history and retained across restarts, even if a label is later edited or deleted.
Older history entries retain only the label information originally recorded.

A clickable previous-occurrence count opens the full history filtered to the same stable alert ID. The filter can be changed or cleared. Instability alerts also show their count/threshold and retained occurrence times in the timeline.

### Alert icons and colors

The dashboard card, Alerts, alert details and new [Companion notifications](configuration.md#mobile-navigation-and-delivery-details) use the same icon and color for each active alert type.

| Active alert | Icon | Color |
| --- | --- | --- |
| Unavailable entity | `mdi:help-network-outline` | Red |
| Connectivity loss | `mdi:lan-disconnect` | Orange |
| Missing UniFi device | `mdi:router-wireless` | Teal |
| Low battery | `mdi:battery-low` | Amber |
| Integration error | `mdi:puzzle-remove-outline` | Red |
| Automation or script error | `mdi:script-text-outline` | Purple |
| Instability | `mdi:pulse` | Pink |
| Available update | `mdi:update` | Blue |
| Custom rule | `mdi:format-list-checks` | Red |
| Coherence | `mdi:check-network-outline` | Red |

Upcoming alerts show an orange clock. Acknowledged alerts show a blue check mark. History shows a green check mark for resolved alerts and keeps the previous acknowledgement in the status label.

### Read the timeline

Alert details always show a chronological timeline in pending, active and historical views. Colored markers distinguish detection, activation, resolution, sequence steps, acknowledgement and notification deliveries. Values appear with their recorded units; transitions show departure → arrival, and completed sequences retain observed step values, times and durations. Older occurrences without recorded sequence evidence show that it is unavailable.

The summary shows the pending countdown. Resolved entries show their duration in the summary or the timeline heading. Expiration and temporary-acknowledgement deadlines appear beside their lifecycle events. Today's events display the time only; older events retain their date. The dialog uses a single scroll area rather than a collapsed timeline or a second scrollbar.

Activation and recovery deliveries show send times and profile names. A combined activation/recovery is identified as one delivery; reminders are summarized by count and profiles. The ten latest acknowledgement/unacknowledgement actions, including automatic expiry, retain their timestamps and known actors across resolution and restarts. Older actions drop off this bounded list. Known users use their Home Assistant badge; automation/script origins are identified when available, without guessing unknown actors.

<img src="assets/screenshots/alert.png" width="596" alt="Resolved appliance sequence with step values, activation, expiration and notification delivery">

Pending sequences show progress from the first step's hold, including the remaining hold or exit limit. Abandoned or expired progress disappears without a historical occurrence or recovery notification. See [Ordered sequences](custom-rules.md#ordered-sequences) for restart and timeout behavior.

### Reevaluate an alert

**Reevaluate** in an ongoing alert's details menu checks its entity's current state again, including its other alerts. It preserves normal delays and protections and uses the ordinary resolution/history/notification flow. Monitoring must be enabled and startup complete.

### Acknowledge temporarily

The details menu offers **Acknowledge temporarily…** for 15 min, 30 min, 1 h, 24 h or a custom duration up to one year. Details show the remaining time; clicking it reveals the exact deadline. Regular acknowledgement has no time limit.

At expiry, an ongoing alert becomes active again with the same identity and start time. Profiles allowing new-alert notifications can notify again even without reminders configured. Resolution or manual unacknowledgement cancels the deadline.

Deadlines survive restarts and are handled after startup reconciliation. Pausing monitoring does not shift them; expiry handling waits until monitoring resumes.

## Add the dashboard card

Choose **Alert Manager** in the dashboard card picker. The integration registers the card: no additional HACS frontend installation or manual Lovelace resource is required. Refresh the browser after installation or an update.

![Dashboard tiles for the four active alerts](assets/screenshots/card-en.webp)

```yaml
type: custom:alert-manager-card
max_tiles: 5
alignment: left
# icon_color: red
# max_tiles_mobile: 2
# labels: [home, outdoors]
# exclude_labels: [maintenance]
# exclude_packs: [update_available]
# sort: oldest
# show_age: true
# group_by_device: false
```

| Option | Behavior |
| --- | --- |
| `max_tiles` | Maximum tile count, from 1 to 100; default 5. |
| `max_tiles_mobile` | Optional mobile limit, from 1 to 100; when absent or cleared, uses `max_tiles`. |
| `sort` | `newest` (default), `oldest` or `alphabetical`, by the displayed name. |
| `labels` | Include alerts matching any selected label ID; an empty list includes all labels. |
| `exclude_labels` | Exclude alerts matching any selected label ID; exclusion takes precedence. |
| `exclude_packs` | Hide alerts from the selected automatic rules before grouping. Use **Automatic rules to hide** in the visual editor. The YAML values are `unavailable`, `connectivity`, `unifi`, `battery`, `execution_errors`, `integration_errors`, `backups`, `system_health`, `flapping` and `update_available`. |
| `show_age` | Show localized relative activation time below the message; default `false`. |
| `group_by_device` | Group matching alerts by device; default `true`. Without a device, each alert remains separate. |
| `alignment` | `left`, `center` or `right`; default `left`. |
| `alert_styles` | Optional CSS string applied after the default styles, inside this card only. Available as **Custom CSS** in the editor; see the selectors and Bubble example below. |
| `icon_color` | Omit this setting or use `state` to follow the alert type. An explicit color overrides all types on this card only. Available in custom CSS as `var(--alert-icon-color)`. |
| `label` | Legacy single label ID, normalized to `labels` when read. An explicit `labels` list takes precedence. |

<img src="assets/screenshots/card%20configuration.png" alt="Native visual editor for card tile limits, sorting, labels and grouping">

These settings belong to each card and are also available in the native visual editor. They do not change monitoring, notifications, global counters or History. Label and automatic rule filters run before grouping. A filtered-out alert never contributes to a group, its count, age or sorting.

Backup alerts use a blue backup icon. System health alerts use a red heart with a pulse. Administrators can open the corresponding Home Assistant page from the alert details.

Each alert tile is **56 px high**, including its border. The same height
applies to grouped alerts and items in the shared strip. The card measures
the available width after filtering and grouping. Individual tiles share a
row when each has at least 220 px with 12 px gaps. A lone tile also fits
in a narrower column.

The device name appears above the message. Enabling `show_age` adds a
compact third line within the same height. A grouped tile shows its alert
count over the icons.

A battery percentage or a custom rule’s numeric value appears on the right,
over a faint coral wave. Hover over the battery percentage for the recorded
threshold, or open the details for the gauge. Alerts without a numeric
reading show the wave on its own. On narrow tiles, the wave shrinks or
disappears to leave room for the text.

Custom rules use the monitored entity’s Home Assistant icon. The generic
rule icon is used when no icon is available or when rules for several
different entities share a device tile. Automatic alerts keep their own icons.

When the row no longer fits, the card collapses into a single header.
The header counts all matching active alerts.
It also shows the device count when all alerts are grouped by device and space
allows. Expanded items keep numeric readings on the right and share the
wave in the header.
Select the header to show all matching tiles, regardless of the configured
limit. Select it again to collapse the list. Refreshes preserve this choice.
The card returns to
tiles automatically as alerts clear or the dashboard column grows.

Sorting runs before the tile limit. Grouped cards use the newest or oldest retained activation time for date sorting; equal values are ordered by stable identifiers. Updating an alert message does not change its activation date. Alphabetical sorting follows the Home Assistant language and the displayed name.

When enabled, age uses the oldest active, unacknowledged alert retained in the tile, regardless of sort order. Invalid or missing dates do not produce an age. Home Assistant's native relative-time component updates the display without backend polling.

A single-alert tile opens its details; a grouped tile opens the device-filtered list. The **+N** bubble counts remaining **tiles** after filtering and grouping: devices in grouped mode (with separate tiles for alerts without a device), or alerts in individual mode. Group and overflow links preserve label filters and automatic rule exclusions. These filters can be cleared in **Alerts**.

Tile limits apply only to the single row. The mobile limit applies at a
**viewport width of 600 px or less**. The expanded list stacks items vertically
in columns up to 520 px wide and uses a multi-row grid in wider columns.

### Signature theme

The panel and dashboard card use the same optional theme settings as Climate
Manager and Wine Manager. Set `signature-card-border-radius`,
`signature-card-border-color`, `signature-card-box-shadow`,
`signature-icon-border-radius` and `signature-name-font-size` in your
Home Assistant theme. No card configuration is required. The automatic
battery badge mixes amber with the theme’s primary text color for contrast.
When you customize the icon color, the percentage uses the primary text color.

### Custom CSS

Use **Custom CSS** in the visual editor, or `alert_styles: |` in YAML, to change
alert tile backgrounds, borders, icons, text and spacing. Leave it empty to restore
the default appearance. Each card has its own isolated stylesheet, applied after
the default rules; it does not affect other cards or the Alert Manager panel.

Keep the 56 px height and adjust horizontal spacing with `padding-inline`
and `gap` on `.alert-tile .alert-link`. The built-in layout takes precedence
over single-class rules that set the tile height or link layout.

CSS specificity still applies. These selectors are the supported styling interface:

| Selector / variable | Target |
| --- | --- |
| `.alert-tile` | Alert tile surface (`ha-card`): background, border, rounding. |
| `.alert-tile[data-grouped="true"]` | A tile containing more than one matching alert. |
| `.alert-link` | Clickable tile content. |
| `.alert-icons` | Icon container; its tooltip lists the alert types. |
| `.alert-icon` | Each alert type icon; use `.alert-icons .alert-icon` to override grouped icon sizing. |
| `.alert-count` | Visible count of matching alerts on the grouped icon. |
| `.battery-badge` | Icon container for a battery with a numeric percentage. |
| `.alert-content` | Text container. |
| `.tile-meta` | Message and optional age. |
| `.alert-title` | Device or alert name. |
| `.alert-message` | Secondary text, including optional age. |
| `.alert-age` | Relative time, when `show_age: true`. |
| `.tile-signal` | Numeric reading over the wave on a standalone tile. |
| `.alert-reading` | Numeric value and unit, or the localized group count for screen readers. |
| `.band`, `.band-toggle`, `.band-wave` | Shared strip, header button and shared wave. |
| `.dashboard`, `.tile-tail` | Card style scope and the last tile/overflow pair. |
| `.overflow`, `.more`, `.overflow-chevron` | Overflow surface, link and chevron; also used with the startup hourglass. |
| `--alert-icon-color` | Selected `icon_color`, resolved from the Home Assistant theme. |

For example:

```yaml
type: custom:alert-manager-card
alert_styles: |
  .alert-tile {
    border-radius: 18px;
  }
  .alert-title {
    font-size: 14px;
    font-weight: 600;
  }
```

Only CSS is supported: no JavaScript, Jinja or HTML. CSS changes presentation,
not filtering, navigation or alert state. The card only displays active,
unacknowledged alerts, so there are no upcoming or acknowledged tile selectors.
Home Assistant components have their own shadow roots: style their exposed host
or CSS variables rather than internal elements. Keep visible keyboard focus and
readable contrast when customizing.

The old **Style** selector and built-in Bubble preset have been removed.
Legacy `style: classic` / `style: bubble` values are ignored and removed when the
visual editor next saves the card. Existing cards remain valid and use the default
appearance until custom CSS is supplied. Other settings are preserved.

#### Bubble example

This complete example creates rounded pastel capsules with a circular icon and a
count badge for grouped alerts. Change `icon_color` in YAML or the visual editor to
change the accent, background and badge together. Theme variables keep the example
usable with light and dark themes. No Bubble Card or card-mod installation is needed.

```yaml
type: custom:alert-manager-card
max_tiles: 5
icon_color: red
alert_styles: |
  .dashboard {
    --bubble-base-color: var(--ha-card-background, var(--card-background-color));
  }
  .alert-tile {
    --ha-card-border-radius: 34px;
    background: color-mix(in srgb, var(--alert-icon-color) 14%, var(--bubble-base-color));
    border: none;
    box-shadow: none;
  }
  .alert-tile .alert-link {
    padding: 0 8px;
    gap: 10px;
    border-radius: inherit;
  }
  .alert-icons:not(.battery-badge) {
    position: relative;
    display: grid;
    place-items: center;
    flex: 0 0 44px;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--alert-icon-color) 6%, var(--bubble-base-color));
  }
  .alert-icons:not(.battery-badge) .alert-icon {
    --mdc-icon-size: 24px;
    padding: 0;
    background: none;
  }
  .alert-icon ~ .alert-icon {
    display: none;
  }
  .alert-count {
    position: absolute;
    top: -3px;
    right: -2px;
    display: grid;
    place-items: center;
    box-sizing: border-box;
    min-width: 18px;
    height: 18px;
    padding: 0 4px;
    border-radius: 10px;
    font-size: 11px;
    line-height: 18px;
    font-weight: 500;
    color: var(--primary-text-color);
    background: color-mix(in srgb, var(--alert-icon-color) 28%, var(--bubble-base-color));
  }
  .alert-message {
    font-size: 12px;
    line-height: 18px;
  }
  .tile-tail > .overflow {
    background: color-mix(in srgb, var(--secondary-text-color) 10%, var(--bubble-base-color));
  }
  .more {
    min-width: 44px;
    padding: 0 10px;
    font-size: 14px;
  }
  .overflow-chevron {
    display: none;
  }
```

The example preserves tile limits, mobile wrapping, filtering, sorting, age,
visibility, focus and navigation. Screen readers announce the group count once.
The icon container's tooltip lists all retained types.

### Visibility, startup and mobile layout

With no matching alerts, the card and its wrapper hide in standard Sections and Masonry views; custom layouts may behave differently.

During startup, known active alerts remain visible with an **hourglass** while they are reevaluated. The hourglass shares the overflow bubble and opens the filtered **Alerts** view. In a stacked strip, the bubble appears below the last visible alert. Startup with no matching alerts displays nothing.

Loading, disabled monitoring and unavailability remain visible. Example alerts are displayed only in the editor, outside startup.

## History

In **History**, choose the last **6, 24 or 48 hours**. The wave combines
retained resolved occurrences with active and acknowledged alerts. Each bar
shows the highest simultaneous count for that interval. Pending time is excluded.
Choose **Peak** or a bar to see the alerts open at that instant. Use the arrow
keys to move through the wave and Escape to clear the selection.

The log groups alerts by activation day. Alerts triggered in the same second
by the same rule and integration share an expandable row. Its duration spans
the first activation through the last resolution or the current time. Expand
it to see individual durations. Select **Full history** beside the search field to see all retained resolved alerts, including entries outside the current wave. The back arrow returns to the chart.

History keeps resolved occurrences up to the configured retention limit. It shows what happened previously rather than only the current alert state.

Filter **Full history** by the relevant entity, device, rule or period, or open it directly from an alert's occurrence count. Details retain the values and available occurrence evidence, as well as notification-delivery information. Activation, reminders and recovery deliveries are shown separately where available; external notification automations are not counted.

Use the selection button in **Full history**, or use **Delete** in a history entry's details menu, to delete individual occurrences after confirmation. This does not affect current alerts. Removed entries no longer contribute to recurrence statistics.

### Recurrence statistics

Open **Statistics** in **History** and choose **7 or 30 days**. The summary shows the number of occurrences, affected entities and devices, and cumulative duration.

Choose entities, devices, integrations, packs, custom rules or associated profiles in the **Top 5** menu. On mobile, switch between occurrences and cumulative duration. Wider screens show both rankings side by side. Each list has its own order. Select a row to open the corresponding history for that period. The current Home Assistant area helps distinguish items with the same name.

Bars compare each item with the first item in its list. The percentage below the list compares the sum of the displayed items with the entire period, including alerts outside the selected category. Associated profiles show counts only. An occurrence can match multiple profiles, so adding their counts would double-count some alerts.

Calculations run on demand from **retained resolved history**, independently of the current journal filters. Ongoing alerts and deleted/expired occurrences are excluded. Durations are clipped to the selected period and include acknowledged time.

Concurrent alerts contribute separately, so these totals are **not device downtime**. A short retention limit also limits the evidence available for a 7- or 30-day report; the report does not reconstruct discarded history.

## Monitoring pauses and access

Disabling monitoring pauses detection and pending timers and exposes zero alert counts. Resuming reevaluates current conditions without manufacturing duplicate alerts. Temporary-acknowledgement expiry waits for monitoring to resume; its original deadline is retained.

All authenticated users can read the card, Alerts, History, alert details and history statistics. Other tabs and every action, including acknowledgement, reevaluation and deletion, require an administrator. Non-administrators do not load integration configuration.

For monitoring entities and lifecycle events to use in your own automations, see [Configuration](configuration.md#home-assistant-entities-and-events).
