# Custom rules

[Documentation](user-guide.md) · [Configuration](configuration.md) · [Coherence](coherence.md) · [Dashboard and history](dashboard-and-history.md)

Custom rules monitor situations specific to your installation: a fridge drawing too much power, heating that does not warm a room, a stale sensor, an error message or a completed appliance cycle. Create them from **Custom rules** using the visual editor or YAML.

## Create and test a rule

Choose a name, select the entities, choose an operation and configure its comparison or condition. Set a trigger delay when brief anomalies should be ignored. An optional Jinja message explains the problem when the alert activates.

Select the rule type next to **Condition**. The eight choices are grouped by purpose in a desktop menu or a bottom sheet on mobile. The check mark shows the current choice. The rule summary stays visible when you collapse optional settings. It updates as you edit the draft without querying Home Assistant or evaluating templates.

For example, **Current value** can alert when a fridge stays above 9.5 °C for 40 uninterrupted minutes. **Period analysis** can alert when its average exceeds 9.5 °C over an hour, even if it cooled down briefly. **Unusual behavior** compares a measurement with its history.

Expand the rule name to edit its name, family, entities or labels. For current values, changes, transitions and sequences, **Monitored value** stays visible at the top of **Condition** even when the entity list is collapsed. Choose **Entity state** (the default), a suggested attribute or **Other attribute…** to enter a name or nested path. The choice applies to every entity in the rule. For example, select `error` to compare each device’s error message.

Where available, **Advanced settings** contains the additional Jinja condition or minimum evaluation interval. For every rule type, expand **Message and options** below the summary to edit the alert message, control when it updates or configure instability detection if available. Changes to the switch in the editor take effect when you save.

For **Period analysis**, choose a threshold for each interval and the number of consecutive matches. For **Unusual behavior**, choose a measurement and window, select the history to compare with, then choose the direction, sensitivity and number of consecutive detections. For either mode, select **Simulate** next to **Save** to replay the rule before saving it.

**Save** keeps the visual or YAML editor open. After creating a rule, you can continue editing it and save again to update the same rule. Use the close button when you’re done.

Each selected entity is evaluated independently and has its own alert. A configuration supports up to **500 rules**, with **50 entities per rule**. Rules can be enabled, disabled, duplicated and edited without writing an automation.

**Test** evaluates the unsaved draft against current values. On desktop and mobile, the result opens above the rule. For several entities, expand a row to see its result. The preview does not save the rule, change alerts or timers, or send notifications.

- Check the reading against the rule. A gauge shows numeric ranges, and a change shows the reference and current values when available. A missing reference or an unavailable reading is identified separately.
- A condition can be met before the trigger delay has elapsed. For inactivity, check the observed duration. Transitions require an actual change and sequences show the observed step.
- If an additional Jinja condition prevents a match, the result shows which check failed. **Message preview** shows the text even when the rule would not trigger. Expand **Notifications** to check the selected profiles and **Technical details** for the entity ID, raw state and individual checks.

Home Assistant labels can be attached to a rule. They help organize rules and participate in [notification selection](configuration.md#labels-and-exceptions), alongside entity and device labels. They do **not** dynamically select the entities monitored by the rule.

If you delete a label in Home Assistant, [run a coherence scan](coherence.md#run-a-scan)
to find rules that still use it, including disabled rules. Select **Open** on
each finding to remove or replace the label in the rule editor.

## Limit repeated evaluations

Use **Minimum evaluation interval** under **Advanced settings** for expensive conditions
or frequently updated sensors. Zero (the default) keeps the usual event-driven
behavior. In YAML, both settings are in whole seconds.

```yaml
evaluation_interval: 600
duration: 2700
```

With these settings each entity is checked immediately on setup. Changes during
the next ten minutes are combined into one check of the latest state at the end
of that window. Further changes do not push the deadline back. Outside the window
the next change is evaluated immediately. No extra polling loop is created.

The 45-minute trigger delay starts when an evaluation detects the anomaly.
Alert Manager checks the condition again at the activation deadline even if the
interval has not elapsed. **Test** and manual reevaluation also run immediately.

A short anomaly or recovery between checks can be missed. Leave the interval at
zero when every change matters. Transitions and sequences always observe events
and do not offer this setting. Historical rules calculate their own check frequency as described below.

## Find and organize rules

Choose **By name** for an alphabetical list or group rules by **family**, **area**, **label** or **condition**. A rule covering several areas or labels appears once in each relevant group. The header counts each rule once. Grouping and collapsed sections are remembered in this browser. Searching temporarily opens matching sections. Clear the search to restore the previous layout.

To assign a **Family**, expand the rule name, pick a suggestion or enter a new name, then save. Suggestions include families used by disabled rules. Clear the field to remove the assignment. In YAML, use the optional `family` field, for example `family: Ventilation`. Rules without a family appear under **No family** regardless of their name. Families only organize this view. They have no effect on notification routing or rule evaluation.

Select a rule to edit it in the side panel. Its menu also offers testing and duplication. Use the switch to enable or disable monitoring for that rule. **Filters** contains sorting options and filters for status, labels, integration, device, domain and area. Status indicates whether the rule is enabled.

- **Labels** matches only labels attached directly to the rule. Entity/device labels participate in notification routing and alert filtering, but are not inherited by this rules-list filter.
- **Integration, device, domain and area** use only the target entities selected at the top of the rule. References inside Jinja conditions or messages are ignored. An entity's own area takes precedence over its device's area.
- Multiple selections within a filter match any selected value; different filters combine. For a multi-entity rule, each entity filter may be satisfied by a different target of that rule.

Sequences have a separate hold for each step, so their rows omit the overall delay.

Numeric conditions in the list include the unit when every selected entity
uses the same unit, for example **State below 200 V**. This applies to state values
and variations, including both bounds of a range. Mixed or missing units and
attribute comparisons omit the unit.

<img src="assets/screenshots/regle%20personalis%C3%A9e.png" alt="Custom rules and visual rule editor">

## Operations and comparisons

| Operation | YAML source | Use it to |
| --- | --- | --- |
| Current value | `value` | Compare the state or an attribute with an expected value, threshold or range. |
| Period analysis | `period` | Compare each complete interval with a threshold or range for one or more intervals in a row. |
| Unusual behavior | `anomaly` | Compare with previous periods or the same hours on earlier days. Optionally require a threshold too. |
| Change since a condition was met | `value_variation` | Measure a numeric change from a baseline recorded when a Jinja condition becomes true. |
| Sequence | `value_sequence` | Recognize 2–20 ordered conditions on the same state or attribute before creating an alert. |
| Transition | `value_transition` | Observe a specific `from_value` → `to_value` change and resolve the resulting alert after a duration, when the arrival value is left, or when a value condition matches. |
| No change | `unchanged` or `value` with `operator: unchanged` | Detect inactivity for the configured duration on the whole entity, its state or one attribute. |
| Jinja | `jinja` | Use a template as the complete rule condition. |

Value comparisons include equality, inequality, contains/not contains, above/below and between/outside a range. Text comparisons can use several values.

Under **No change**, choose what restarts the timer.

- **State only** ignores attribute updates.
- **State and all attributes** restarts the timer whenever the state or any attribute changes (`source: unchanged`).
- **One specific attribute** shows a required selector. Only changes to the chosen attribute restart the timer.

The first and third choices use `source: value` with `operator: unchanged`. For example, a fridge sensor reporting a new battery level restarts the whole-entity timer, while a timer tracking its temperature state keeps running.

For **Current value**, **Change since a condition was met**, **Transition** and **Sequence**, an omitted or empty `attribute` targets the state; a populated `attribute` targets that attribute. Missing attributes never fall back to the state. Nested paths are supported; wildcard paths such as `data.*.key` are limited to regular comparisons.

### Delays, conditions and messages

Use `duration` to require a condition to persist before activation. Duration fields use Home Assistant's hours/minutes/seconds selector; YAML stores seconds. If an ordinary pending condition disappears before the deadline, it creates no resolved-history entry.

A Jinja condition can complement a comparison or supply the complete rule logic. A message can include the entity and measured value. Messages are frozen at activation by default; enable `update_message_when_active` to keep the message current while the alert is active.

A Jinja rendering error is indeterminate, **not a recovery**: it preserves existing alerts, pending deadlines and the last valid message. Relevant dependency changes retry evaluation. For variations, an error neither creates nor resets the baseline; only an explicitly false condition ends the baseline window. Errors appear in the tester and logs.

### Period analysis and unusual behavior

Select an entity, choose **Period analysis** or **Unusual behavior**, then choose the measurement and window. The editor suggests the mean when all selected sensors have `state_class: measurement`. Otherwise it starts with **Meter total**. Each entity has its own history. No extra helper or automation is required. The optional message can use `{{ value }}` for the computed measurement. These operations use recorded states or statistics, so they omit attribute selection and Jinja conditions.

The editor offers **Minimum value**, **Maximum value** and **Sum of values** only in **Unusual behavior**. Switching to **Period analysis** keeps the window and uses **Average** for these three measurements. Other measurements stay the same. Switching a 20-minute period to **Unusual behavior** selects its nearest available window of 15 minutes. Existing period rules and YAML using `min`, `max` or `sum` keep their original calculation until you choose a different measurement. To alert when a value stays above or below a fixed threshold, use **Current value** with a trigger delay.

| Measurement | Data required from Home Assistant Recorder |
| --- | --- |
| Meter total (`change`) | Change in a cumulative statistic with a sum, in the meter's unit. Uses Recorder's handling of meter resets. A previous bucket is required to avoid attributing a gap to a single reading. |
| Average (`mean`) | Measurement statistics covering the whole window, averaged over equal-length statistic buckets. |
| Minimum and maximum (`min`, `max`) in **Unusual behavior** | Lowest or highest recorded measurement over the whole window. |
| Change from start to end (`delta`) | Last numeric state minus the state at the start, including any reset. |
| Sum of values (`sum`) in **Unusual behavior** | Sum of new numeric states. Repeated identical reports cannot be counted separately. |
| Time spent in a state, number of entries into a state (`duration`, `count`) | Raw history and a `target_state`, such as `on`. Time is in seconds. An ongoing state contributes time, without an extra entry at the start. |

Both modes use complete intervals aligned to UTC clock boundaries. Checks run five minutes after the end of each interval to allow Recorder to save the data. Whole-hour windows use hourly statistics when the check interval and subdivisions allow it. Finer checks require five-minute statistics, which may have shorter retention. Raw metrics need the `recorder.get_history` action. Statistic metrics need `recorder.get_statistics`. Alert Manager derives the check interval, so omit `evaluation_interval` from historical rule YAML.

#### Period analysis

Choose **Interval length**, the comparison and its **Threshold per interval**, then **Repetition**. The rule checks each interval once. Every measurement uses this same timing. Available lengths are 5, 10, 15, 20 or 30 minutes and 1, 2, 3, 4, 6, 8, 12 or 24 hours.

- For **Change from start to end**, choose **Increases by more than** or **Decreases by more than** and enter a positive amount. A drop of more than 2 °C uses `2` in the editor and `operator: below` with `value: -2` in YAML. Ranges and existing comparisons such as `below` a positive change retain their signed values.
- For **Time spent in a state** and **Number of entries into a state**, pick a state that Home Assistant suggests or type a custom state. The same picker is available in **Unusual behavior**. The editor displays the translated name where available. YAML keeps the original `target_state`, such as `"on"`.
- Enter a duration in hours, minutes and seconds, up to the interval length. For example, 15 minutes within a 20-minute interval gives a threshold of `900` seconds. Enter a whole number for entries. An open door contributes time to the next interval and counts as a new entry only when it opens again.

**Once** is the default. For repeated checks, the condition must hold separately in each of 1–12 consecutive intervals (`analysis.confirmations`). A failed check resets the series. A missing measurement blocks a new alert until the full series is available. An open alert ends on the first complete interval that fails the condition. Changing the interval keeps the repetition count. The summary and the **Duration** column show the total time covered.

For example, select **Meter total**, **20 min**, **above**, **0.9 L** and **6 times in a row**. If each interval from 08:00 to 10:00 exceeds 0.9 L, the alert triggers at 10:05. A single large draw cannot compensate for a quiet interval. For meters in m³, the visual editor and simulation display totals in litres. YAML and `{{ value }}` use the original unit of the meter.

```yaml
name: Sustained water use
entity_ids: [sensor.water_meter]
source: period
operator: above
value: 0.0009
analysis:
  metric: change
  window: 1200
  confirmations: 6
```

**Updating existing period rules.** Check the interval, threshold, repetitions and any message mentioning a duration. Stored rules keep their values under the new timing. For example, six repetitions of a two-hour window now cover 12 hours. The old meter subdivision (`analysis.parts`) is discarded on load. Remove it from period YAML.

#### Unusual behavior

Checks use a rolling window. The time between checks is one sixth of the window length, with a minimum of five minutes.

| Analysis window | Time between checks |
| --- | --- |
| 5, 10, 15 or 30 minutes | 5 minutes |
| 1, 2, 3 or 4 hours | 10, 20, 30 or 40 minutes respectively |
| 6, 8, 12 or 24 hours | 1 hour, 1 hour 20 minutes, 2 hours or 4 hours respectively |

A two-hour check at 10:05 covers 08:00–10:00. The next check at 10:25 covers 08:20–10:20. A 24-hour window is checked every four hours.

Set **Repetition** to the number of consecutive matching checks needed to open an alert. **Once** is the default. The preview shows the check frequency and how long it takes to confirm a match. Checks use overlapping windows.

For example, a one-hour window means a check every 10 minutes. With **3 times in a row** (`analysis.confirmations: 3`), a first match at 10:05 must still match at 10:15 and 10:25. The alert triggers at 10:25. A non-matching check resets the count. All matches must be on the same side of the usual range.

Changing the analysis window keeps the repetition count (1–12, including the first match) and recalculates the frequency.

Choose **Higher than usual**, **Lower than usual** or **Either direction**. Start with **Normal** sensitivity. Choose **High** to detect smaller deviations or **Low** to ignore more variation. The summary shows when the rule can trigger.

**Upgrading existing rules.** Rules with custom sensitivity switch to **Normal** when loaded or imported. The old minimum percentage, absolute minimum and spread multiplier are removed. Rules using **High**, **Normal** or **Low** keep their sensitivity. Check the simulation if you used a custom setting, especially for measurements close to zero.

For windows shorter than 24 hours, **Unusual behavior** defaults to the previous 7–90 complete periods (default 30). For a two-hour window, the references are consecutive two-hour periods even though the rule checks every 20 minutes. At least seven complete values are needed. The reference excludes the current window and the entire confirmation sequence.

The normal range is centred on the median. Its half-width is the larger of two values, a percentage of the absolute median and a multiplier times 1.4826 times the median absolute deviation. High, normal and low sensitivity use 10% and 2, 20% and 3, or 35% and 4 respectively. All confirmations must fall outside the range on the same permitted side. Previous-period comparisons keep the original range throughout an open alert. Time-based comparisons use each slot’s own range and exclude the open incident.

```yaml
name: Unusual fridge consumption
entity_ids: [sensor.fridge_energy]
source: anomaly
analysis:
  metric: change
  window: 86400
  reference_periods: 30
  direction: up
  sensitivity: normal
  confirmations: 2
```

If an existing **Unusual behavior** rule has a fixed threshold, its summary shows meter total thresholds below 1 m³ in litres. For example, a threshold of `0.0059` m³ appears as **5.9 L**. Both bounds of a range use the same unit. YAML, simulation and evaluation keep the meter’s original unit.

**Simulate** replays the last seven days using the unsaved settings. This covers a full week independently of the measurement window and reference period. A rule comparing the same hours over 14 days still uses 14 earlier days for each check. It starts with no open alert, uses earlier measurements for reference and confirmation, and only looks backwards at each step. An incident already under way can appear at the first qualifying check. The preview leaves live alerts, timers, storage and notifications untouched. Its range is never saved with the rule.

The summary counts all simulated alerts. If the rule monitors several entities, expand one to see its results.

- **Partial history** shows how many checks could be analyzed. Expand it to see which checks were skipped because data was missing or the rule was still learning.
- **Latest time slot** shows the last measurement and the number of comparable days. For an anomaly with a learned range, the marker shows where the reading falls relative to the lower bound, median and upper bound. An out-of-range reading alone may not trigger the rule. Direction, thresholds and consecutive detections still apply.
- **Simulated alert details** lists up to 100 recent alerts. Sort by date, duration or measurement at activation. Expand a row to see the consecutive checks that triggered the alert and, for anomalies, the expected range at activation.

The duration starts when the last required check confirms the alert. For example, six consecutive 20-minute intervals from 08:00 to 10:00 trigger an alert at 10:05. If the next check clears it at 10:25, the list shows 20 minutes of active time. The measurement at activation is the value of the sixth interval.

Missing or incomplete windows cannot open or clear an alert. Check the entity's Recorder inclusion, statistics support and retention if the preview shows gaps. Very busy raw histories are split into bounded reads. If Recorder still truncates a response, use a statistical measurement or a shorter reference history. Monitoring checks the most recent closed window on startup or resume. It does not send missed historical notifications.

#### Existing rules with additional conditions

The visual editor no longer offers a fixed threshold or regular increases for **Unusual behavior**. Existing conditions remain active and appear in the summary. Edit these conditions in YAML. For a simple fixed threshold over consecutive intervals, use **Period analysis**.

- A fixed threshold requires every confirmation to match both the unusual direction and the comparison. Remove `operator` and `value` together to clear the comparison. If you switch between counts, durations and sensor readings, the editor removes the incompatible threshold and shows a warning before you save. When `analysis.direction` is omitted, `above` implies `up`, `below` implies `down` and other cases imply `both`.
- For a meter, `analysis.parts: 4` in a two-hour window requires positive consumption in each half-hour. Omit `parts` to remove this condition. Changing the window keeps the interval length when possible. The editor warns you when the new window cannot use it.

#### Compare similar days and times

Under **Unusual behavior → Compare with**, choose which past measurements are comparable. For example, a check on Monday from 08:00 to 10:00 can use any of these references.

| Comparison | Reference for Monday 08:00–10:00 | YAML `analysis.reference_mode` | `analysis.reference_periods` |
| --- | --- | --- | --- |
| Previous periods | Adjacent two-hour periods | Omit | 7–90 periods, default 30 |
| Same time of day | 08:00–10:00 on all previous days | `time_slot` | 7–90 days, default 14 |
| Same time · weekday or weekend | 08:00–10:00 on Mondays through Fridays | `day_type` | 28–90 days, default 28 |
| Same weekday and time | 08:00–10:00 on Mondays only | `same_weekday` | 7–12 weeks, default 8 |

- **Weekday or weekend** groups Monday through Friday together and Saturday and Sunday together. Holidays follow their regular day of the week. A 28-day reference contains up to 20 weekdays or 8 weekend days.
- For **24 hours**, each check covers the last 24 elapsed hours, including across daylight saving changes. Choose the same time on previous days (default 30 days), the same time on weekdays or weekends, or the same weekday and time. Two confirmations are four hours apart.
- A slot spanning midnight belongs to the day it starts in Home Assistant's time zone. A repeated hour counts at most once per date. Missing hours and shorter slots crossing a clock change are skipped.
- Each check needs **seven complete matching observations**. A short history keeps the rule in learning mode. Other days or hours never fill the gaps. The confirmation sequence and any open incident are excluded from learning, including after a restart.

This example requires a consumption above 5.9 litres over two hours on a meter in m³, a positive change in each half-hour, and an unusually high reading. The confirmation delay is 1 hour 40 minutes with checks every 20 minutes (`confirmations: 6`).

```yaml
name: Unusual sustained water use
entity_ids: [sensor.water_meter]
source: anomaly
operator: above
value: 0.0059
analysis:
  metric: change
  window: 7200
  parts: 4
  confirmations: 6
  reference_mode: time_slot
  direction: up
  reference_periods: 14
  sensitivity: normal
```

For this example, change `reference_mode` to `day_type` and `reference_periods` to `28` to separate weekdays and weekends. For the same day and time each week, use `same_weekday` and `8`. With `source: period`, omit all reference, direction and sensitivity fields.

**Simulate** replays seven days and shows the number of comparable observations and learned range for each activation. The reference history must also be available *before* the replay. For example, an eight-week reference plus a seven-day simulation can use nine weeks of data, plus any confirmation and measurement lookback. Check Recorder retention if results show learning or missing data, particularly for raw history and five-minute statistics.

### Change since a condition was met

Choose **Change since a condition was met** to track a change from a specific moment. For example, to check how much a room has warmed since the heating started, use the heating state as the Jinja condition. Alert Manager records the temperature when the condition becomes true and subtracts it from each current reading. It clears the starting value when the condition becomes false.

For fixed intervals, choose **Period analysis** and **Change from start to end**. With a two-hour interval, each check compares the temperature at the end of that interval with the temperature at its start, regardless of when the heating started.

### Transitions and automatic resolution

A transition requires an observed edge. Initial discovery, reloads and startup do not infer one; unknown/unavailable states and missing attributes cannot start a hold.

With `duration` greater than zero, the arrival value must remain unchanged for the entire delay. Leaving it cancels the hold and requires a new matching edge; unrelated attribute changes do not restart it.

Choose a resolution mode after activation:

- **After a duration** (`resolve_mode: duration`, the default): the alert expires after `auto_resolve` seconds (minimum **1 second**, maximum one year). Leaving the arrival value does not resolve it. Another confirmed transition extends the same alert's deadline and preserves its acknowledgement.
- **While the arrival value is maintained** (`resolve_mode: state`): the alert has no expiration deadline. A known value different from `to_value` resolves it through the normal lifecycle, including recovery notifications when enabled. Unknown/unavailable states and missing attributes preserve the active alert until a known value is observed. Unrelated attribute updates do not resolve it. This applies to both entity states and selected attributes.
- **When a value condition is true** (`resolve_mode: condition`): `resolve_condition` uses the same comparison operators as sequence steps (`above`, `below`, `between`, `outside`, `equals`, `not_equals`, `contains`, `not_contains`) on the same entity and attribute. For example, `resolve_condition: {operator: below, value: 10}` resolves below 10. There is no hold delay or expiration timer. Unknown/unavailable or invalid numeric values cannot resolve the alert. This test is independent of the trigger's Jinja condition.


New rules created in the visual editor start with **1 second** of timed resolution. YAML that omits `auto_resolve` retains the backend compatibility default of **600 seconds**; specify it explicitly when the duration matters. Existing configured durations and resolution modes are preserved. Active alerts retain their acknowledgement across restarts; the state mode rechecks the current value on restart or monitoring resume. Changing the resolution mode keeps the current episode and removes its deadline or starts the configured expiration duration from the change.

Automatic expiration is recorded in history but sends **no recovery notification**. New-alert notifications and reminders still apply. Unconfirmed holds do not survive a restart or monitoring pause; active/acknowledged expiration deadlines survive restarts. After a pause, a new activation requires a fresh edge.

### Ordered sequences

Choose **Sequence** to detect an ordered scenario, such as the end of an appliance cycle. Add or remove steps, enable or disable them individually, and reorder them by dragging their handle or using the keyboard (arrow keys, Home and End). Disabled steps are skipped; if every step is disabled, the sequence cannot trigger. Final-step resolution follows the last enabled step. The editor uses native HA selectors and stacks fields when the drawer is narrow.

<img src="assets/screenshots/sequence.png" width="574" alt="Sequence editor with enabled steps, hold summaries, timeout and resolution mode">

Each of the **2–20 steps** compares the same selected scalar state or nested attribute, using the ordinary numeric/text operators. Wildcards and per-step entities or attributes are not supported. Each entity has independent progress; only one sequence per rule/entity can be in progress.

| Duration mode | When the step completes |
| --- | --- |
| `at_least` (default) | When the condition has remained continuously true for `duration` seconds. `0` completes immediately. Matching value changes do not restart the hold. |
| `less_than` | Only when a known value stops matching, and the completed hold is strictly shorter than `duration`. |
| `between` | Only when a known value stops matching, and the completed hold is between `duration` and `duration_max`, including both bounds. |

From the first step’s hold, the sequence appears in pending alerts with its progress and a countdown for the current hold or exit limit.

Completed steps remain completed while the engine waits for the next condition. Interrupting a minimum hold resets only that hold. Time before an earlier step completed is never reused. Unknown/unavailable states, missing attributes and invalid numeric values cancel the current hold without validating an exit.

`sequence_timeout` is optional (`0` = no limit). It starts when the first step begins progressing, even if that first hold is interrupted. Reaching this total deadline discards the progression; a later event can start a new sequence. The sequence must finish **before** the deadline. Minimum holds, bounded-hold limits and the total deadline use timers; there is no polling. Reaching a `less_than` limit or exceeding an inclusive `between` upper bound discards the entire progression and removes the pending alert immediately, without history or a recovery notification. A later attempt must complete the full sequence again.

A complete sequence creates a normal alert immediately (`duration: 0`) with normal labels, notifications, acknowledgement and history. Resolution has three modes: `duration` uses `auto_resolve` and the existing transition expiration behavior (no recovery notification for automatic expiration); `state` resolves when the last step comparison is false; `condition` uses the independent `resolve_condition` comparison described above. State/condition resolution uses the normal recovery lifecycle. A last-step exit resolves immediately if that exit also completed the sequence; the hold duration is not applied again. Unknown/unavailable or invalid numeric values preserve the alert. Remaining in the final condition cannot generate repeated occurrences: it must be left before a new complete sequence can rearm. The observation completing a sequence by leaving its final condition can also start the next cycle if it matches the first enabled step. New holds start at that observation, without reusing time from the previous cycle. A second completion during the same active episode refreshes its expiration and preserves acknowledgement.

Progress is transient: restart, reload, monitoring pause, rule disable/removal or incompatible edits discard unfinished steps. After startup reconciliation, the current value starts a fresh observation of the first enabled step, without reconstructing earlier steps or counting time while Home Assistant was stopped. Entities becoming available later can also start the first step. Restored active alerts are not retriggered by this initial observation. Active and acknowledged alerts continue to use normal persistence.

The **Test** result distinguishes the current comparison from observed progression. It shows the current step, completed holds, interrupted/invalid holds and the next deadline. It is a read-only snapshot; click **Test** again to refresh. Alert details and history retain a bounded summary of the steps and observed durations of the completed occurrence. Message templates are supported; sequence condition templates, branches, loops, exact-duration timing and actions between steps are deliberately excluded.

```yaml
name: Washing machine finished
entity_ids:
  - sensor.washing_machine_power
source: value_sequence
steps:
  - operator: above
    value: 100
    duration_mode: at_least
    duration: 300
  - operator: below
    value: 10
    duration_mode: at_least
    duration: 120
sequence_timeout: 21600
duration: 0
auto_resolve: 1
resolve_mode: duration
label_ids: [information]
message: "The washing machine has finished."
```

Adapt these power thresholds and holds to the appliance, and replace `information` with an existing Home Assistant label ID. The 1-second expiration keeps the completed event in history while allowing an activation-only [informational notification](configuration.md#informational-neutral-notifications) to be sent even after expiration. It does not send a recovery notification.

Steps use native collapsible panels: a collapsed step shows its comparison, available entity unit and hold duration. Expanding, reordering or collapsing a step preserves its fields; newly added steps open for editing.

Existing rules keep their resolution mode and require no migration.

## YAML editing and compatibility

Switch between the visual editor and YAML from the rule editor's menu. Unsaved changes are preserved when switching; invalid content must be corrected before saving. Closing a modified editor asks for confirmation. Desktop editors can be resized and adapt to mobile screens.

Use the canonical sources in the table above for new YAML. Imports migrate earlier source names: `state`/`attribute` to `value`, variation names to `value_variation`, transition names to `value_transition`, and `none` to `jinja`.

Rules can also opt into [instability detection](configuration.md#instability) when repeated short anomalies matter even though they do not last long enough to become ordinary alerts.

## Examples

Replace the entity IDs with your own and paste an example into a rule's YAML editor. Use **Test** before saving to check the selected entities and template output.

### High power consumption for two hours

This rule alerts when a fridge's power consumption stays above 200 W for two hours. Select a sensor whose unit is watts.

```yaml
name: "Fridge power consumption"
enabled: true
entity_ids:
  - sensor.fridge_power
source: value
operator: above
value: "200"
duration: 7200
```

### Heating without warming the room

The baseline starts when the thermostat reports `hvac_action: heating`. The rule alerts after two hours if the temperature has risen by less than 0.2 °C. In the message, `value` is the measured variation. The selected climate entity must expose these attributes.

```yaml
name: "Heating performance"
enabled: true
entity_ids:
  - climate.living_room
source: value_variation
attribute: current_temperature
operator: below
value: "0.2"
duration: 7200
condition_template: "{{ state_attr(entity_id, 'hvac_action') == 'heating' }}"
message: "Heating has been active for 2 h, but the temperature has risen by only {{ value | float(0) | round(1) }} °C."
update_message_when_active: false
```

### Bayrol messages with expected states filtered out

The comparison examines the keys in the `data` array; the Jinja condition also requires flow to be present. Adapt the allowed keys to your equipment.

```yaml
name: "Bayrol alert"
enabled: true
entity_ids:
  - sensor.bayrol_messages
source: value
attribute: data.*.key
operator: not_contains
value:
  - al_no_flow_bnc
  - al_start_delay
  - enjoy
duration: 5400
condition_template: "{{ is_state('binary_sensor.bayrol_flow_contact', 'on') }}"
message: >-
  {% for item in state_attr(entity_id, 'data') or [] %}
    {% if item.key not in ['al_no_flow_bnc', 'enjoy', 'al_start_delay'] %}
      {{ item.message | replace('\n', ' ') }}
    {% endif %}
  {% endfor %}
update_message_when_active: false
```

### A completed cycle visible for ten minutes

A real change from `running` to `finished` activates this alert immediately and keeps it visible for ten minutes. Adapt both values to the actual states reported by the appliance.

```yaml
name: "Washing cycle completed"
enabled: true
entity_ids:
  - sensor.washing_machine_state
source: value_transition
from_value: running
to_value: finished
duration: 0
auto_resolve: 600
```
