# Alert Manager documentation

[Back to the project](../README.md)

The detailed documentation is maintained in English. Start with the page that matches what you want to configure or understand.

| Guide | Contents |
| --- | --- |
| [Custom rules](custom-rules.md) | States and attributes, comparisons, Jinja, inactivity, variations, transitions, sequences, rule testing and YAML examples. |
| [Configuration](configuration.md) | Automatic monitoring packs, delays and exclusions, notification profiles, labels, YAML, configuration backups and diagnostics. |
| [Configuration coherence](coherence.md) | Missing entities, actions, targets, integration entries, trigger IDs and ZHA devices, exclusions, scheduling and the optional coherence alert. |
| [Dashboard and history](dashboard-and-history.md) | Alert states, dashboard card, filters, acknowledgement, history and recurrence statistics. |

## Getting started

Install and add the integration using the [installation instructions](../README.md#installation), then review **Configuration → Automatic monitoring**. Adjust the packs to your installation before adding custom rules. Built-in notification profiles are optional.

The [dashboard and history guide](dashboard-and-history.md) explains how to review and acknowledge the resulting alerts. The [custom rules guide](custom-rules.md#examples) includes examples to adapt to your own entity IDs.

## Common tasks

- [Find the source of a missing action or target](coherence.md#read-the-results) after replacing a device.
- [Check why a coherence alert is still active](coherence.md#why-an-alert-can-remain-after-an-empty-scan) when the latest report is empty.
- Announce an appliance cycle without an alarm-style message: [informational notifications](configuration.md#informational-neutral-notifications) and [ordered sequences](custom-rules.md#ordered-sequences).
- Find rules by labels or their configured entities: [rule filters](custom-rules.md#find-and-organize-rules).
- Understand step progress, notification sends and acknowledgements: [the alert timeline](dashboard-and-history.md#read-the-timeline).
- Configure the compact dashboard view: [card options](dashboard-and-history.md#add-the-dashboard-card).
- [Simulate a rule](custom-rules.md#period-analysis-and-unusual-behavior) over the past seven days before saving it.
- [Preview an entity replacement](coherence.md#replace-an-entity-reference) after changing a sensor.
- [Compare incident counts and durations](dashboard-and-history.md#recurrence-statistics) over 7 or 30 days.
- Check whether event handling needed a catch-up: [periodic safety check diagnostics](configuration.md#periodic-safety-check).

The [visual asset inventory](assets/README.md) lists the illustrated examples and older screenshots. Layouts and labels in those screenshots may differ from your version.

## Access and documentation scope

Authenticated users can view the dashboard card, Alerts, History and their details. Configuration, other tabs and all actions require an administrator.

Documentation follows the branch you are reading. Use the matching release branch or tag when looking up an installed version; development-branch options may not exist in a stable release.
