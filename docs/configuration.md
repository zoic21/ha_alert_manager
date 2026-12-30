# Configuration

[Documentation](user-guide.md) · [Custom rules](custom-rules.md) · [Coherence](coherence.md) · [Dashboard and history](dashboard-and-history.md)

**Configuration** brings together automatic monitoring, notification profiles, alert display/history settings, coherence scheduling, YAML and backups. Configuration changes require an administrator.

The banner shows whether monitoring is running, the number of enabled packs and the total number of custom rules. Open **General settings** there to pause monitoring or adjust pending alerts, history and exclusions. On a phone, use **Packs**, **Notifications** and **Maintenance** to switch sections.

<img src="assets/screenshots/configuration.png" alt="Configuration showing pack switches, notification profiles and maintenance tools">

## Automatic monitoring

Open **Configuration → Automatic monitoring** to enable and configure the packs relevant to your installation. Packs identify common problems without creating a custom rule for every entity. Each pack can be enabled independently and can carry Home Assistant labels for filtering and notification routing.

| Pack | Alert condition |
| --- | --- |
| Unavailable entities | An entity remains `unavailable`. |
| Connectivity | A `binary_sensor` with `device_class: connectivity` remains `off`. |
| Low battery | The battery level reaches or falls below the threshold (15% by default), or a low-battery binary sensor turns on. |
| Integration errors | An entry needs authentication, fails to load, migrate or unload, or keeps retrying setup. Disabled by default. |
| Home Assistant backups | An automatic backup fails, is incomplete or becomes overdue. Optionally checks for a remote destination. Disabled by default. |
| System health | Home Assistant or Supervisor reports a fault or a required restart. Optionally monitor stopped apps. Disabled by default. |
| UniFi | A UniFi network `device_tracker` remains away from `home`. |
| Available updates | An update remains available for 5 minutes by default. Existing delay settings are preserved. |
| Automation and script errors | Home Assistant rejects the configuration or an execution finishes with an error. |
| Instability | The same anomaly recurs within a detection window. |

### Unavailable entities

**Unavailable entities threshold per device** (`device_threshold`) sets one percentage for the whole pack, from 0 to 100. The default of 0% keeps individual monitoring. Entities without a device are always monitored individually.

At 50%, if 2 of 4 monitored entities on a device become `unavailable`, both start their own trigger delays when the second goes offline. Only monitored entities with a current Home Assistant state count. Disabled and excluded entities are ignored. An `unknown` state counts towards the total only.

If the percentage drops below the threshold, pending alerts on the device are cancelled. **Active and acknowledged alerts stay open** until their own entity leaves `unavailable`. Each entity keeps its own history and acknowledgement.

### Automation and script errors

A validation issue in **Settings → System → Repairs** can trigger an alert even before the first run. The same entity exclusions and delay apply. When Home Assistant also marks that entity unavailable, only the load error is shown if this check is enabled for the entity. Correct the configuration and reload it to clear the issue. The consecutive failure threshold applies only to actual executions. A successful run clears an execution error.

One alert follows each automation or script. Shared alerts, history, events and notifications show a generic message. Administrators can inspect validation details in Repairs or runtime errors in the original trace.

### Low batteries

The **Low batteries** pack monitors entities with `device_class: battery`. A monitored percentage sensor takes priority over a binary warning on the same Home Assistant device. The threshold applies only to percentages. For a binary sensor, `on` means low and `off` means normal.

Choose **Alert at or below** and **Recovery level**. With levels of 15% and 20%, a battery at 15% or below must still meet the trigger delay. A rise to 16% during that delay cancels the pending alert. Once active, the alert stays open and keeps any acknowledgement until the level reaches 20%. Set both levels to the same value to resolve as soon as the battery rises above the trigger.

Changing the trigger moves the recovery level by the same amount, up to 100%. The pack, devices and individual percentage sensors store the difference in percentage points (`hysteresis` in YAML). A sensor that inherits a 5-point margin and has a 25% trigger recovers at 30%. Clear an exception field to inherit its setting. New installations use 5 points. Existing configurations and older YAML exports without this setting keep 0. Binary warnings ignore these levels.

If no usable percentage is available, the pack uses the binary warning. An existing low percentage alert stays open while the level is `unknown` or `unavailable`, so a second warning does not appear. Sensors without a shared device cannot be paired.

Both exclusions are off by default. They affect only this pack.

- **Exclude rechargeable devices** recognises the Companion app, vacuums, lawn mowers and devices with a battery charging binary sensor.
- **Exclude home batteries** looks for a stored-energy sensor (`energy_storage`) or a battery power or energy meter on the same device, such as `sensor.inverter_battery_power`. A generic power reading alone does not qualify.

These checks use the device registry, including disabled charging and storage sensors. If an integration exposes only a battery level, use a device or entity exception to exclude it.

### Integration errors

Enable **Integration errors** under **Configuration → Automatic monitoring**. Each Home Assistant configuration entry has a single alert, even when several entries use the same integration. Administrators can open the integration from the alert details. The alert includes the entry title and failure category. Technical error details stay in Home Assistant.

| Failure | Default delay | YAML setting (seconds) |
| --- | --- | --- |
| Setup | 15 minutes | `setup_delay: 900` |
| Migration | 15 minutes | `migration_delay: 900` |
| Repeated setup attempts | 1 hour | `retry_delay: 3600` |
| Unload | 5 minutes | `unload_delay: 300` |
| Sign-in required | Immediate | Uses the Home Assistant reauthentication issue |

Use **Excluded integration entries** to silence one account or device while keeping other entries from the same integration monitored. YAML accepts a list of configuration entry IDs in `excluded_entries`. A request to sign in again takes precedence over a simultaneous setup error. The alert stays open until both problems are cleared.

A setup retry keeps the original detection time. If the error changes while pending, the new delay is measured from that time. A successful load clears a setup failure. Excluding, disabling or removing the entry ends monitoring without a recovery notification. Disabled and ignored entries and Alert Manager itself are skipped.

This pack supports notification labels. It monitors configuration entries directly, so device and entity exceptions and instability detection do not apply. In events, the source key `integration_errors:<entry_id>` identifies the entry. It does not create an entity in Home Assistant.

### Home Assistant backups

Enable **Home Assistant backups** to monitor automatic backups, including those started with automatic settings from an automation. Alert Manager’s own configuration exports are separate.

- One alert covers creation failures, missing folders or apps, failed transfers to a destination such as a NAS, and overdue backups. A failure reported in Repairs takes priority over age.
- **Maximum age** (`max_age` in seconds) defaults to `0` for automatic timing. The limit is 48 hours for a daily schedule and 8 days otherwise. Set a longer limit for less frequent backups. The age check needs a configured destination and a successful automatic backup timestamp from Home Assistant.
- **Alert me if no external backup is configured** (`check_offsite`, off by default) raises a separate alert when only the Home Assistant drive is selected. Adding a NAS or cloud destination prevents this alert. This check uses the configured destinations and cannot verify that a remote copy is readable. Transfer failures are reported separately.

The checks run at startup, on backup and destination events, and at the age deadline. If Home Assistant emits no event after editing only the backup schedule or destinations, the new settings take effect on the next evaluation. Administrators can open **Backups** from an alert.

### System health

Enable **System health** to follow low disk space, disk wear, corrupted storage, critical Recorder database errors, an unhealthy Supervisor, app startup failures and clock synchronization failures. Supervisor checks depend on the installation.

A request to restart Home Assistant or reboot the host must remain present for 24 hours by default. Adjust `restart_delay` in seconds, or use `0` for immediate alerts. On versions without native restart flags, the pack uses available repair issues. Dismissing a monitored issue stops its alert without a recovery notification.

**Monitor stopped apps** (`monitor_stopped_apps`) is off by default. On installations with Supervisor, enable the **Running** binary sensor for each app that should stay on. Alert Manager watches those sensors automatically. A continuous stop raises an alert after **15 minutes** (`app_stop_delay: 900` in seconds). An unknown or unavailable reading interrupts the delay and keeps an already active alert open.

An explicit startup failure still raises an immediate alert. If both signals refer to the same app, they share one alert until the app runs again and the startup failure clears. **Excluded apps** lets you select Running sensors to silence both checks for those apps. Exclude tools that you only start when needed.

If a custom rule already checks these sensors, verify the selected apps and delay, then disable that rule to avoid duplicate notifications. Custom rules remain independent.

The backups and system health packs support notification labels. They use internal source keys beginning with `backups:` and `system_health:`, create no Home Assistant entities and do not participate in instability detection.

### Delays, exclusions and overrides

Each pack has a **Configure** drawer for defaults, labels and supported exceptions. Delay and pack parameters inherit independently: **entity → device → pack**. Clearing a numeric override restores inheritance; an explicit zero delay is immediate. The **Monitor** switch is on by default.

A disabled pack or device blocks its entity exceptions. No exception bypasses the global monitoring switch, an exclusion label or the pack's eligibility checks. Battery thresholds and consecutive failed-cycle counts use the same exception hierarchy. Automation/script errors have no delay by default; consecutive failed cycles are different from a time delay.

In **Configuration → General settings**, global exclusions use Home Assistant labels on entities or devices and affect automatic monitoring only. Custom rules remain independent. An excluded label on a parent device also covers the entities of its child devices. Device exceptions cover newly added eligible entities and child devices. A child device can override inherited thresholds and delays. Disabling monitoring for the parent also disables it for its children.

Trigger delays belong to individual packs. The pending-alert display delay controls only when a pending alert is shown, not when it becomes active. Pack labels update current alerts when changed; history keeps the labels recorded at resolution.

The available-updates pack supports entity exclusions only. Remove an exclusion to monitor that entity again; it does not offer device exceptions or per-entity delays.

### Configure a pack or target

Exceptions collapse to summaries with monitoring and delete controls. Disabling an exception hides its parameters without clearing their values. The switch beside each pack takes effect immediately, as does the main monitoring switch in **General settings**. Use **Undo** in the notification to reverse a change. Open a pack by selecting its row or gear. **Save** applies the changes in that drawer only. The drawer stays open so you can continue editing.

The **Rule** shortcut in an automatic alert's details opens its monitoring settings with the target and instability source as an unsaved draft. Missing or no-longer-applicable targets remain available for correction or removal.

Disabling a target cancels its timers, queued notifications and reminders without a recovery notification; retained history indicates that monitoring was disabled. Changing a pending delay retains the original observation time. Compatible active and acknowledged alerts keep their identity.

### Instability

The **Instability** pack detects repeated short anomalies that clear before the normal trigger delay. It is disabled by default. Choose the number of occurrences, the window and the quiet period required for recovery. The summary updates as you edit. By default, five occurrences within one hour trigger an alert. It resolves after 30 minutes without another occurrence.

Unavailable entities and connectivity are the preselected sources. Enable their source packs to monitor them. You can override the defaults by source pack, device or entity. For a custom rule, enable **Detect instability** under **Message and options**. Leave individual fields empty to inherit the corresponding settings. The YAML keys `flapping` and `flapping_*` stay the same.

An instability alert is separate from its source alert. Its details retain the count/threshold and show occurrence times in the always-visible timeline, including in resolved history. Evidence follows the detector's bounded rolling window rather than providing an unlimited event log.

## Notification profiles

In **Configuration → Notifications**, create a named profile with one or more **`notify` entities**. Choose whether to send new-alert and recovery notifications and whether to repeat reminders. The minimum reminder interval is one minute. Each profile has an enable switch. Select a profile to edit its recipients and policies. The timer button next to **Notifications** controls the batching delay shared by all profiles.

Profiles are optional: lifecycle events remain available for your own notification automations. Profiles accept notification entities, not arbitrary actions or scripts; channels exposed only as actions can still be used through an automation.

The profile's three-dot menu offers **YAML mode**, **Duplicate** and **Test**. Duplication preserves settings, recipients and exception order, but creates the copy only on save and does not copy usage counters or runtime state. Test sends a **real notification** through the saved profile without creating an alert.

### Labels and exceptions

A profile can cover all alerts or match **any selected label (OR)**. Matching combines the labels of the entity, its device and the custom rule or automatic pack that produced the alert. **The profile filter is evaluated before exceptions**: an exception cannot bring an otherwise excluded alert into the profile. For example, a profile filtered to `important` with an exception for `information` requires the alert to carry both labels. Leave the profile filter empty, or include `information` among its selected labels, if informational events should also enter the profile independently.

An exception requires **all its selected labels (AND)**. The **first matching exception in list order** wins; inherited settings keep the profile defaults. Exceptions can independently override new-alert, recovery and reminder behavior. The visual editor uses explicit switches and a reminder interval; clearing the interval disables reminders. Sparse exceptions display effective profile values, and YAML can omit fields to inherit defaults. In YAML exceptions use `selector_ids`; legacy `selector_id` remains accepted.

Labels can be reused in different combinations within the same profile. For example, `important` + `information` can coexist with exceptions for `important` and `information` individually. Place the combined exception before the individual ones if it should take priority. Two exceptions with exactly the same set of labels are rejected, regardless of label order.

For example, a profile may notify every new alert, while its first exception disables reminders for alerts carrying both a maintenance label and a particular rule label. An alert matching only one of those labels does not match that exception.

### Informational (neutral) notifications

Enable **Informational notification** (**Notification informative** in French) in a label exception to announce an event such as “The washing machine has finished”. The switch sits with **New alert** and **Back to normal**, next to the reminder interval; the collapsed exception summary includes its effective presentation and delivery settings. Existing exceptions use the standard presentation unless explicitly changed.

Neutral notifications use a blue information icon and the title **Notification**. Custom activation/reminder messages are preserved, including when several events share a device. A recovery still uses recovery wording; a combined activation/recovery includes the original details followed by the return-to-normal text. This option changes presentation only: it does not introduce severity, change alert status, alter resolution, enable delivery switches or change timeline event types.

For a completed appliance cycle:

1. Add a Home Assistant label such as `information` to the custom rule and set its message to “The washing machine has finished”.
2. Make sure the notification profile accepts that label, or leave its label filter empty.
3. Add a label exception for `information`, enable **New alert** and **Informational notification**, disable **Back to normal**, and leave reminders empty.
4. For a short-lived sequence alert, select timed resolution, for example **1 second**. Automatic expiration is silent, and its queued activation notification is still delivered after the batching delay.

In the profile YAML editor, add this entry to the existing `exceptions` list, using the actual Home Assistant label ID:

```yaml
exceptions:
  - selector_type: label
    selector_ids: [information]
    notify_on_start: true
    notify_on_resolved: false
    reminder_interval: null
    presentation: neutral
```

`presentation` belongs to an exception, not to the rule or the profile's `default_policy`. Its values are `neutral` and `standard`; it may be the only override when the other settings should inherit. Only the first matching exception applies, so place it before another exception that could also match the same alert.

<img src="assets/screenshots/notification.png" width="572" alt="Notification profile showing standard and informational label exceptions">

### Batching and reminders

New alerts and recoveries are grouped separately per profile. Standard and neutral presentations are also sent separately, including reminders; each actual successful send counts once in profile usage. The batching delay is **30 seconds by default**, adjustable from **10 to 300 seconds**. Changing it affects new batches, not batches already waiting. When an alert clears before its queued activation is sent, activation-only profiles still receive the activation. Profiles requesting both activation and recovery receive one combined message with the original alert details at the original batch deadline. Automatic transition/sequence expiry retains activation-only delivery because it does not establish recovery. The combined delivery is recorded once in the timeline, including in persisted history.

Reminders are grouped per profile and stop on acknowledgement or resolution. After restart they wait for alert reconciliation. Only confirmed alerts resume reminders; overdue deadlines restart from the configured interval without replaying missed reminders.

### Mobile navigation and delivery details

For a new alert, the Companion app receives the same [icon and color by alert type](dashboard-and-history.md#alert-icons-and-colors) as the Alerts tab. If several new alerts share a type, the notification keeps that icon, even across devices. A mix of types uses one red alert icon. Informational exceptions are handled separately before choosing the icon.

Alert Manager sends `notification_icon`, `color` and a contrasting `notification_icon_color` for the iOS glyph. The phone controls the final rendering. A custom Home Assistant theme can change shades in the interface. Generic targets keep the event emoji in the title.

| Delivery | Icon | Color |
| --- | --- | --- |
| New alerts of one type | By alert type | By alert type |
| New alerts of mixed or unknown types | Alert circle | Red |
| Recovery | Check circle | Green |
| Reminder | Ringing bell | Orange |
| Combined activation and recovery | Check circle | Blue |
| Informational exception, for any enabled delivery | Information | Blue |

Tapping a supported Companion notification containing only available-update alerts opens Home Assistant Settings, including for reminders and recoveries. Other notifications open a single ongoing alert's details, Alerts for several ongoing alerts, or Analysis for recoveries. Generic targets receive no appended raw navigation URL.

Alert details separate activation and reminder deliveries; history also records recovery deliveries, matching profiles and last delivery times. A batch counts once per profile and alert when at least one target succeeds. Tests and complete failures are excluded. These details survive restarts, are hidden for pending alerts and do not count notifications sent by external automations.

Profile usage counters cover the current hour and previous 23 hours since startup. They are kept only in memory and reset on restart/reload; a grouped send counts once even with multiple targets.

## Display, history and coherence settings

Adjust pending-alert visibility separately from trigger delays. The history limit controls how many resolved occurrences are retained; deleted or discarded occurrences are no longer available to history statistics. See [Dashboard and history](dashboard-and-history.md) for acknowledgement, filtering and recurrence reports.

**Maintenance → Coherence analysis** controls scheduling, ESPHome scanning, optional reporting of references to disabled entities (off by default), reference exclusions and the optional persistent coherence alert. See the [Coherence guide](coherence.md) for supported references and incomplete-scan behavior.

## YAML editing

Each pack drawer offers **YAML mode** in its three-dot menu. Its `pack` mapping contains the complete configuration, including sparse `device_overrides`, `entity_overrides` and source-specific instability exceptions. Both editors use backend validation. Duplicate targets, unknown keys and invalid settings block saving. Notification profiles have their own YAML editor.

Switching preserves unsaved values and list order; closing a modified editor asks for confirmation. On desktop, side panels open over the page. Resizing the editor leaves the settings and custom rules list in place. Details and diagnostics remain read-only. Duration fields use Home Assistant's hours/minutes/seconds selector; YAML stores seconds.

## Configuration backups and recovery

Open **Configuration → Maintenance → Backups** to export or import YAML, create a backup of the saved settings, download one or restore it. Alert Manager keeps the **three latest valid backups** across manual and automatic saves. Creating a backup starts a new 24-hour interval before the next automatic backup. Unsaved edits, alerts and history are excluded.

At startup, unknown stored configuration fields are removed after supported migrations.
Valid notification profiles, rules and pack settings are preserved, and the cleaned
configuration is saved automatically. New API/YAML input still rejects unknown fields.

If a known field in the saved configuration has an invalid value at startup, the integration uses safe defaults, displays a persistent warning and lets an administrator choose a backup. It never restores one silently.

**Restoring a complete backup replaces the configuration and reevaluates current states while retaining compatible alert/rule IDs, acknowledgements, occurrence evidence and history.** Version-2 exports retain rule IDs. Review the replacement configuration before confirming. Configuration exports should not be confused with a full Home Assistant backup.

### Migration from earlier configurations

Older configurations, version-1 YAML and backups convert shared trigger delays into explicit pack defaults and per-entity delays into pack exceptions, including disabled packs. Battery thresholds, consecutive failed-cycle counts and source-priority instability values retain their behavior.

Direct entity/device exclusions become disabled exceptions in compatible packs while preserving applicable thresholds and delays. Unsupported target kinds and entity domains are removed, including from configurations already migrated to 2.4 and instability source-pack exceptions. Automation/script errors accept only `automation` and `script` entities, battery accepts `sensor` and `binary_sensor` entities, connectivity accepts `binary_sensor` entities, UniFi accepts `device_tracker` entities, and available updates accepts only `update` entities. Automation/script errors and available updates do not accept device exceptions. Integration errors, Home Assistant backups and system health do not accept device or entity exceptions. Device classes and integration ownership are not used for destructive cleanup because they may be unknown at startup or change later. Global label exclusions remain unchanged; no Home Assistant labels or registry entries are created or modified. Missing targets remain in exception maps so they stay excluded if they return. Invalid source data leaves the original configuration recoverable.

## Runtime diagnostics

Configuration shows custom-rule evaluation counts and average/maximum/total processing time, alert transitions and successful profile sends. Exactly **24 hourly aggregate buckets** are kept in memory, with no persistence. The observation period starts at integration startup or the oldest retained hour, whichever is later.

An evaluation is one rule/entity pair, including its condition and excluding asynchronous waiting. Tests, automatic packs and coherence scans are excluded from timing. This does **not** measure Home Assistant event-loop load. Activity counts actual transitions, not the current number of alerts; restored alerts are not counted as new activations.

**Data on disk** reports the combined file sizes for configuration/runtime alerts,
resolved history, valid-configuration backups, notification reminders, the coherence
report and entity rename history. Program files and Home Assistant’s recorder
database are excluded. Only metadata for these six known files is read, outside the
event loop, when Configuration opens. The result and measurement time are cached
for five minutes and are not refreshed automatically. Missing files count as zero;
an inaccessible file makes the measurement unavailable rather than showing a
partial total. The measurement does not write or flush pending data to disk.

### Periodic safety check

Every 10 minutes, while monitoring is running, Alert Manager checks the current
Home Assistant states of already tracked entities using its normal evaluator.
It never requests entity updates or reconstructs missed transitions or sequence
steps. Newly discovered conditions start at the check time, including inactivity
windows; existing pending deadlines remain unchanged. Known lifecycle and sequence
timers can be restored. Sequence progress is discarded if its last observed state
no longer matches, because a missed exit cannot prove a completed hold.

**Periodic check recoveries** in Configuration → Maintenance → Runtime diagnostics counts
entities whose alert lifecycle or sequence progress was corrected (once per entity
per pass). Message/metadata refreshes and timer restoration alone do not increment
it. Like the other diagnostics, it uses the current UTC hour and previous 23 hourly
buckets, lives only in memory and resets on reload/restart. An unchanged pass does
not save or publish alert state. Repeated recoveries indicate an event/timer bug to
investigate, not normal polling behavior.

## Home Assistant entities and events

| Entity | Purpose |
| --- | --- |
| `switch.alert_manager_main_monitoring` | Enable or pause monitoring. |
| `sensor.alert_manager_main_active` | Active, unacknowledged alert count. |
| `sensor.alert_manager_main_pending` | Pending alert count. |
| `sensor.alert_manager_main_acknowledge` | Acknowledged alert count. |
| `button.alert_manager_check_coherence` | [Run a coherence scan](coherence.md#run-a-scan) on demand. |
| `sensor.alert_manager_coherence_issue` | [Distinct missing references](coherence.md#read-the-results) in the latest scan. The `scanned_at` attribute gives the scan time. |

Lifecycle events are `alert_manager_alert_started`, `alert_manager_alert_resolved`, `alert_manager_alert_acknowledged` and `alert_manager_alert_unacknowledged`. Acknowledgement actions are `alert_manager.acknowledge` and `alert_manager.unacknowledge`.

These entities, events and actions remain available for your own dashboards and automations, whether or not you use built-in notification profiles.
