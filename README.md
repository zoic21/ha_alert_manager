<p align="center">
  <img src="docs/assets/alert-manager-logo.svg" width="380" alt="Alert Manager">
</p>

# Alert Manager for Home Assistant

**What needs attention at home?** A sensor has gone offline, an automation failed,
or a battery is running low. Open an alert to see how long the problem has lasted
and which notifications went out.

[Installation](#installation) · [Monitoring packs](#automatic-monitoring-packs) · [Guides](docs/user-guide.md) · [Questions and ideas](https://github.com/zoic21/ha_alert_manager/issues)

![Active alerts](docs/assets/screenshots/alerts-en.webp)

## Installation

**Home Assistant 2026.8 or later** · English and French interface on mobile and desktop.

1. Find and install **Alert Manager** in **HACS**.
2. Restart Home Assistant.
3. Go to **Settings → Devices & services → Add integration** and select **Alert Manager**.

Open **Alert Manager** in the sidebar, then **Configuration → Automatic monitoring**.
Check which packs are enabled and adjust their delays. To get alerts on your phone,
[create a notification profile](docs/configuration.md#notification-profiles).

<details>
<summary>Manual installation and updates</summary>

Copy `custom_components/alert_manager` to `/config/custom_components/alert_manager`,
then follow steps 2 and 3. Each Home Assistant installation supports one instance.

After an update, restart Home Assistant and refresh your browser or reopen the
Companion app. To refresh the report, open **Coherence → Run scan**.

</details>

## Automatic monitoring packs

[Enable a pack](docs/configuration.md#automatic-monitoring) to monitor all matching
entities or services without creating individual rules.

| Pack | When you get an alert |
| --- | --- |
| Unavailable entities | An entity stays unavailable. You can set a percentage threshold per device. |
| Connectivity | A connectivity sensor reports a lost connection. |
| UniFi devices | A device tracked by UniFi stays away from home. |
| Low batteries | A battery reaches the low threshold or a device sends a low-battery warning. |
| Automation and script errors | An automation or script fails to load or run. |
| Instability | The same problem keeps coming back, even if it clears before the usual alert delay. |
| Available updates | An update stays available beyond the configured delay. |
| Integration errors | An integration fails to load, keeps retrying or asks you to sign in again. |
| Home Assistant backups | An automatic backup fails, is incomplete or is overdue. |
| System health | Home Assistant reports a storage, database or Supervisor issue, or a restart is overdue. |

## Three examples to try

- **Battery bouncing between 15% and 16%?** In the [Low batteries pack](docs/configuration.md#low-batteries),
  set the alert threshold to 15% and recovery to 20%. Once triggered, the alert
  stays open at 16%, so each dip won’t trigger another notification.
- **Has water been running for two hours?** Create a [custom rule](docs/custom-rules.md#period-analysis-and-unusual-behavior)
  that checks whether the meter rose by more than 0.9 L in each of the last six
  20-minute intervals. Simulate it over the last seven days to fine-tune the threshold.
- **Replaced a sensor?** Use [Coherence](docs/coherence.md#replace-an-entity-reference)
  to find references to the old entity and preview replacements. The scan also
  covers compatible versions of Climate Manager and Wine Manager.

## From dashboard to history

Add the [Alert Manager card](docs/dashboard-and-history.md#add-the-dashboard-card)
from the card picker. It groups alerts by device and collapses into a banner
when space is tight.

![Dashboard card](docs/assets/screenshots/card-en.webp)

<details>
<summary><strong>See 5 more screenshots, including mobile</strong></summary>

**Alerts on mobile**

<img src="docs/assets/screenshots/mobile-en.webp" width="330" alt="Alerts on mobile">

**Upcoming alert with countdown**

![Upcoming alert with countdown](docs/assets/screenshots/pending-en.webp)

**Custom rules and thresholds**

![Custom rules and thresholds](docs/assets/screenshots/rules-en.webp)

**Missing entity references**

![Missing entity references](docs/assets/screenshots/coherence-en.webp)

**Automatic monitoring and configuration**

![Automatic monitoring and configuration](docs/assets/screenshots/settings-en.webp)

</details>

**Alerts** shows active alerts by default. Select **Upcoming** or **Acknowledged**
to switch views. Acknowledging an alert marks it as seen. It stays visible until
the problem is resolved.

In **[History](docs/dashboard-and-history.md#history)**, select a peak to see which
alerts overlapped in the last 6, 24 or 48 hours. Open **Full history** to look up
an older resolved alert.

**Which sensor goes offline most often?** In [History → Statistics](docs/dashboard-and-history.md#recurrence-statistics), compare incident counts and total duration over 7 or 30 days.

Signed-in users can view the card, alerts and history. Only administrators can
configure the integration or take actions such as acknowledging an alert.

[Examples and YAML](docs/custom-rules.md#examples) · [Reminders and grouping](docs/configuration.md#batching-and-reminders) · [Backups](docs/configuration.md#configuration-backups-and-recovery)

Alert Manager is an unofficial community integration, not affiliated with Home Assistant.
This code was written partly with the help of AI.
