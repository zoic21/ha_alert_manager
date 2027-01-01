# Configuration coherence

[Documentation](user-guide.md) · [Custom rules](custom-rules.md) · [Configuration](configuration.md) · [Dashboard and history](dashboard-and-history.md)

**Coherence** finds references that no longer exist in Home Assistant. For example, it can find a notification sent to an old phone or a condition that still uses a renamed trigger. The scan checks configuration even when a device is offline.

## Run a scan

As an administrator, open **Coherence**. Choose **Run scan** the first time, or
use the refresh icon alongside **Last scan**. The Home Assistant button
`button.alert_manager_check_coherence` runs the same scan.

The latest report survives restarts. Open **Scan report** from the menu for the
date, coverage and duration. Any incomplete checks and reports older than 48
hours are flagged on the page. After an update, run a new scan to include the
latest checks.

## Read the results

The overview groups uses of each missing reference by identifier and type.
Trigger IDs are scoped to their automation. Search for a source, filename,
identifier, suggested target or message such as **Action not found**. Matching
groups include all their uses. Open a group to review its sources in the side
panel or mobile sheet. Use the link next to a source to open it in Home
Assistant when available. Run another scan after editing a source yourself.

| Finding | What to check |
| --- | --- |
| Action not found | If `notify.mobile_app_old_phone` refers to a phone you replaced, select the new phone’s notification action in the automation or script. |
| Device, area, floor or label not found | Review the target in the source. For a label attached to an Alert Manager rule, **Open** takes you to the rule editor. |
| Integration entry not found | If you removed and added an integration again, select its current entry in the action. |
| Unknown trigger ID in this automation | Compare the condition’s ID with the triggers in that automation. Check spelling and capitalization. |

**Invalid references** counts rows in the report. The **Missing entities**
sensor (`sensor.alert_manager_coherence_issue`) counts distinct references
of all types, including actions. If three automations call the same missing
action, the report shows three rows and the sensor counts one missing action.
Before the first scan the sensor is unknown. Its `scanned_at` attribute
records the last scan time.

### Correct missing entities

**Suggested fixes** shows editable references with a known rename. The current
target comes from the same registry entry, including after several renames.
Open a card to check a single reference or choose **Review all** to preview
all suggested fixes matching the current search. A scan can report a single
line that contains several occurrences. The preview lists each occurrence
separately, with its source, file, line and column. Clear the checkboxes for
any uses you want to keep. Read-only sources remain visible for manual review.

**Apply** writes the checked occurrences and runs a new scan. Follow the reload
or ESPHome installation instructions in the result. When there are no findings,
**Recent fixes** shows up to four successful identifier changes made through
Alert Manager, with the occurrence count and time. Only changes recorded since
this feature was installed are available. The next successful scan saves this
summary with the report.

**Needs review** includes references without a known correction. When the source
is editable, **Choose target** opens the missing identifier already filled in.
Choose the new entity and preview all matching references across the supported
configuration, not just the file or line you clicked. All occurrences are selected
by default; uncheck any you want to keep.

## What is checked

| Source | Coverage |
| --- | --- |
| Automations and scripts | Static entity references, action names, device steps, targets and integration entries. Automations also check trigger IDs in conditions. |
| Dashboards | Entity references, named actions and their targets in tap, hold and double-tap actions. |
| Templates | Static entity references in supported expressions. |
| ESPHome | References in the scanned configuration when ESPHome scanning is enabled. |
| Climate Manager (1.4.0-dev.1 and later) | Room thermostats, temperature and humidity sensors, opening contacts, outdoor sensor, holiday return, conditions in schedules, local and shared rules, and holidays. The internal schedule is excluded. |
| Wine Manager (1.5.0-dev.1 and later) | Cellar temperature and humidity sensors, sommelier agent, label and profile AI tasks. |
| Custom rules | Selected entities, attached Home Assistant labels and static references in Jinja conditions or messages, including disabled rules. |
| ZHA event triggers | Static `device_ieee` references in `zha_event` triggers and script/automation `wait_for_trigger` steps. |

Compatible integrations register automatically while loaded. After updating, restart
Home Assistant and run a new scan. Open a finding to see the room, rule or setting.
You can install either integration independently. Their inventory, logs, learned data
and backups are outside the scan. Older Wine Manager options remain read-only.

Custom rules are checked from an in-memory snapshot and do not increase the scanned-file count. Dynamic references and plain message text are skipped: the scanner does not try to execute a template to guess every entity it might use.

An entity is known if it has a state or a current entry in the entity registry.
Reloading an integration can temporarily remove its states. Deleted registry entries
do not count. The option to report disabled entities still takes precedence.

A literal `scene_id` created by a `scene.create` step in an automation or script
counts even before the first run, including when another file uses it. Disabled
steps, template-generated names and unresolved inputs do not declare a scene.

In notification text and action filenames, a name such as `camera.jpg` is plain
text. The scanner and replacement preview still recognize references inside
templates such as `{{ states('sensor.room') }}` and `{{ states.sensor.room.state }}`.
A Jinja variable lookup such as `{{ event.address }}` is distinct from the literal
entity ID `event.address` in a target.

This is a reference check, **not a full configuration validator**. A report without findings does not prove that every automation works or that every dynamically constructed reference is valid.

### Actions, targets and trigger conditions

- **Actions** are checked against the actions currently registered with Home Assistant. Both `action` and the older `service` syntax are supported. If an integration has no loaded entry, a missing action from that integration is left unconfirmed.
- **Devices, areas, labels and floors** in explicit targets are checked against their registries. A device can be known without any entities. Child devices and old IDs that still work after a device split are recognized.
- **Integration entries** are checked for explicit `config_entry_id` references and the `entry_id` argument of `homeassistant.reload_config_entry`. A script's custom arguments and arbitrary event data are excluded.
- **Trigger conditions** use only the IDs declared in the same automation. Names are case sensitive. Triggers without an ID take their position starting at zero, including grouped triggers. Disabled triggers keep their position. Conditions using a list of IDs are checked individually.

These checks skip disabled steps, dynamically generated names and unresolved
blueprint inputs. The scan checks explicit `condition: trigger` IDs without
evaluating templates that compare `trigger.id`. **Replace**, **Correct** and
**Ignore entity** apply only to entity findings.

### ZHA device checks

When ZHA is fully loaded, static IEEE addresses are compared against Home Assistant's **ZHA device registry**. Modern and legacy trigger syntax are supported.

This checks registered devices, **not current availability or radio-network membership**. Disabled devices, remotes without entities and stale registered devices still count as present. Devices registered only with another Zigbee integration do not satisfy a ZHA reference.

Templates, blueprint inputs and malformed IEEE values are skipped; blueprints are not expanded. If ZHA is absent, its check is not applicable. Incomplete setup or unavailable metadata produces a skipped check, not a list of missing devices.

## Scheduling and exclusions

Scans are manual by default. In **Configuration → Maintenance → Coherence analysis**, you can
schedule a scan at **03:05 local time** every day, every Monday or on the first
day of each month. ESPHome scanning can be disabled independently.

**Report references to disabled entities** also flags references to entities disabled in Home Assistant. It is off by default, so disabled entities continue to count as present unless you enable it. The setting applies to the next manual or scheduled scan, including references in custom rules, and respects reference exclusions. It is available as `coherence_report_disabled_entities` in configuration YAML.

ESPHome's generated `.esphome` directories are excluded from scans and reference replacements. Device YAML files and other hidden configuration directories remain eligible for scanning.

The `bubble_card` directory and its subdirectories are excluded from file scanning to avoid false positives from module code and example entity references. Dashboard configurations outside that directory are still checked.

Open one entity and confirm **Ignore this entity** to exclude its ID and refresh
the report. To undo an exclusion, open **Ignored references** from the scan
menu and confirm **Include again**. Both actions trigger a fresh scan. The exclusion survives restarts. If you ignore the entity
`script.evening`, the scan still checks calls to the action `script.evening`.

In **Configuration → Maintenance → Coherence analysis**, **References ignored by the coherence
scan** accepts exact entity IDs and ZHA IEEE addresses. To include a reference
again, remove it from the list, save and run a new scan. These exclusions are
independent of automatic monitoring.

## Keep an alert while findings remain

Enable **Create an alert for coherence issues** in **Configuration → Maintenance → Coherence analysis** to maintain one immediate alert while findings remain. The option is off by default and is available as `coherence_alert_enabled` in configuration YAML.

The alert uses the ordinary acknowledgement, history and notification profiles. Continuing findings update the same alert instead of creating one alert per missing reference.

Enabling the option uses the latest report without starting a scan. Disabling
it removes the alert and reminders without sending a recovery notification.

### Why an alert can remain after an empty scan

An empty report can mean that the scan could not recheck an earlier finding.
For example, if an integration is still loading, its missing action may disappear
from the list while the alert stays active. Check the warnings above the results.

- If Home Assistant data is unavailable, wait for the integration to load and
  run the scan again.
- If the scanner cannot determine an automation’s trigger list, review its
  trigger definitions and any included files.
- If a file was skipped, check its syntax and readability. If the previous
  finding was in ESPHome, include that folder in the next scan.

The alert clears when a complete scan confirms that no findings remain.

## Deleted entities

The page provides the latest **50 deleted entities** still retained by Home Assistant, including deletion date and integration. This comes directly from Home Assistant's entity registry; Alert Manager does not maintain a separate deletion history. It can help explain a missing reference, but is not an unlimited record of everything ever deleted.

<img src="assets/screenshots/coherence.png" alt="Coherence page with the retained deleted-entity list">

## Entity rename history

**Renames** opens the latest **500 entity ID
changes**, grouped by entity with the most recently renamed entity first. Each row
shows the first and last recorded IDs, the number of changes and the latest change's
date in your Home Assistant locale. Expand a row to see every retained step in
chronological order, including changes back to a previously used ID. Groups use
Home Assistant's stable registry identity, so reusing an ID for another entity does
not merge their histories. The information icon at the end of the row opens Home
Assistant's more-info window for the current entity. The icon is disabled if the
entity has been deleted.

Recording starts when this feature is installed and continues even when alert
monitoring is disabled. Earlier changes cannot be recovered. Changes to display
names alone are not recorded; this history tracks identifiers such as
`sensor.old_name` → `sensor.new_name`.

The history survives restarts in the separate
`.storage/alert_manager.entity_renames` file. Writes are grouped until **5 seconds
after the last rename**, with a final save on unload or shutdown. JSON encoding
and disk writes use Home Assistant's executor. No scan or polling is needed, and
the oldest entry is dropped automatically when the limit is reached. Access is
restricted to administrators, as with the rest of Coherence.

## Export all Home Assistant entities

In the scan menu, **Export entities (JSON)** downloads a private,
versioned JSON snapshot. It is available to administrators, even before the first
coherence scan. It does not run a scan or change any entity, alert or configuration.

The export combines the entity registry and current HA states, including entities
outside dashboards, disabled/hidden entities and entities without a unique ID.
Registered devices contain their entities; `entities_without_device` contains the
rest. Devices without entities and child devices are included. Deleted registry
entries are excluded.

The root contains `schema_version`, `exported_at`, Home Assistant and Alert Manager
versions, counts, `devices` and `entities_without_device`. Each entity includes its
ID, name, integration platform, config-entry ID, unique ID, category, labels, explicit
and effective area, state, full attributes, and change/update/report timestamps.
Device metadata includes name, manufacturer, model, software/hardware versions,
area, effective area, parent-device ID, labels and integrations. Hardware metadata
belongs to the parent, so child-device hardware fields are `null`. Names follow
Home Assistant's current native naming. Devices, entities and labels are sorted by
ID for repeatable comparisons; attribute arrays retain their original order.

| Field | Meaning |
| --- | --- |
| `disabled` / `disabled_by` | Registry disable flag and reason (`user`, `integration`, `device`, `config_entry`, etc.). Available for both devices and registered entities. |
| `hidden` / `hidden_by` | Registry hiding flag and reason for entities. HA has no device-level hiding flag, so both are `null` for devices. |
| `registered` | Whether the entity exists in the entity registry. For state-only entities, registry flags and integration are `null` when unknown. |
| `state` / `attributes` | Raw HA state string and all published attributes, preserving JSON types. Both are `null` when HA has no state; actual `unknown` and `unavailable` strings are preserved. |
| `area` / `effective_area` | The explicit area and the effective area, including inheritance from an entity's device or a child device's parent. |
| `parent_device_id` | The parent of a child device; `null` for main devices. |

Disabled, hidden, unavailable and an ordinary `off` state are different concepts.
A device's disable flag is exported separately from each entity's own registry flag;
visibility is never guessed from whether its entities appear on a dashboard.

The snapshot reflects the **last values known to HA**, not a forced refresh of the
equipment. Capture happens before yielding to a worker; grouping and JSON encoding
run off the event loop. Nothing is polled or saved on the server. The filename and
export timestamp use UTC (`Z` or `+00:00`). No historical values, integration
credentials/configuration or import/restore mechanism are included. Published state
attributes themselves can contain locations, URLs or tokens: keep the file private.
Non-finite numbers (`NaN` and positive or negative infinity) appear as `null`.
If an attribute still cannot be encoded, the download stops. The panel and the
Home Assistant log identify the entity and attribute without including its value.

## Replace an entity reference

Before applying replacements, make sure you have a recent Home Assistant backup
that includes your configuration.

**Replace an entity** is available to administrators before or after a coherence
scan. Select or type the previous and new entity IDs, then choose **Preview**.
The new ID must exist in Home Assistant's states or entity registry;
the previous ID may belong to a deleted entity. This replaces references and does
not rename an entity or change its history.

The preview counts every physical occurrence, including multiple references on one
line. It shows automation, script, scene, template and dashboard/view names, with
the file, line and column underneath. Blueprint instances retain their automation
or script name. Uncheck any occurrence to leave it unchanged, then choose **Apply**.

| Source | Save and activation |
| --- | --- |
| Automations, scripts and scenes in the native editor files without YAML tags | The panel uses Home Assistant's authenticated configuration REST APIs. HA validates the objects and schedules their reload, as when saving in its editors. No restart is needed. |
| Climate Manager | The room editor validates and saves the selected fields together. Reassigning a thermostat starts the room in Auto and can send a setpoint immediately. |
| Wine Manager | The integration checks the new sensor class or AI capabilities, updates its Home Assistant options and reloads. The stock and history remain unchanged. |
| Dashboards managed in the UI | The integration reads the live dashboard configuration and uses its native save API, which updates storage and notifies the frontend. No direct `.storage` edit or restart. |
| YAML files containing tags, and other YAML including packages, external automation/script files and YAML dashboards | Selected text is replaced while preserving the remaining formatting, comments and HA tags. Secrets and includes are not resolved or sent to the browser. Reload the affected configuration; restart only for integrations without a reload action. |
| ESPHome | The existing ESPHome scan setting applies. Validate and install the updated configuration on the device through ESPHome. Editing YAML does not flash firmware. |

Home Assistant may stop running automation/script actions when reloading. Its own
editors also control the formatting of the YAML they save.

Replacement uses the coherence scanner's file exclusions and static-reference
traversal. Definition IDs/names, comments, documentation branches, dynamically constructed IDs and
blueprint definitions are skipped. Tagged scalars such as `!secret`, `!input` and
`!include` are not entity references and are left unchanged. Other HA storage files
and Alert Manager custom rules are outside this replacement workflow. Unreadable or invalid files are
reported as skipped in the preview.

Before saving, the backend rechecks that the target entity exists, selected files
still match the preview, and each candidate is valid YAML. A replacement that would
merge two entity mapping keys is rejected. After the native editor API calls, the
backend verifies the YAML they saved before committing other sources. External YAML
is also parsed after writing. If an operation fails, the workflow attempts to restore
every written YAML/dashboard source and attempted native-editor change, even if one
restoration fails. An incomplete restoration is reported separately from a successful
rollback. The backend finishes admitted writes or restorations even if the requesting
connection disconnects.

Keep the panel open until the operation completes: the native REST APIs do not
provide a transaction spanning several objects. If the backend's final reply is lost,
the panel reports an unconfirmed result and does not undo native objects that may
belong to a successfully committed batch. Check the affected sources and generate a
new preview before retrying after an incomplete or unconfirmed operation.

After a successful replacement, the panel automatically runs a complete coherence
scan and updates the findings, counts and coherence alert. Unchecked occurrences
remain in the report if they still refer to missing entities. Any required YAML
reload or ESPHome installation still needs to be performed as described above.

## Working through findings

Open the affected automation, script, dashboard or custom rule and check whether the reference should be replaced or removed. Exclude it only when it is intentional. Run the scan again to validate the correction; an unresolved or incomplete check must not be mistaken for a confirmed recovery.

## Optional integration API

Single-entry integrations can register a provider under their domain in
`hass.data.setdefault("alert_manager.entity_references.v1", {})` after setup.
Remove it on successful unload. The provider needs no Alert Manager import.

- Expose `name`, `panel` (sidebar path without the leading slash) and an immutable
  `revision` that changes when settings change. Optional `option_keys` lists the
  config entry options handled live, avoiding duplicate or stale disk references.
  Optional `ignored` lists internal IDs that only have meaning in this integration.
  Set `controls_devices = True` if saving may issue commands. These providers run
  after passive settings because a physical command cannot be undone.
- `snapshot()` runs on the HA loop and returns an ordered dict mapping tuple paths
  to pairs of display label and text. Include only explicit IDs and template fields.
  Matching runs in the executor. Paths and original templates stay on the server.
- `prepare(revision, changes)` validates the selected paths and resulting strings
  without writing. Return an async function that checks the revision again,
  saves all edits together and returns an async undo function. Guard undo against
  intervening edits. On failure restore any partial write before raising, or raise
  `ValueError("replacement_rollback_failed")` if restoration cannot be confirmed.
  A stale revision raises `ValueError("replacement_preview_stale")`.
