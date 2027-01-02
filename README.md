<p align="center">
  <img src="docs/assets/alert-manager-logo.svg" width="380" alt="Alert Manager">
</p>

🇬🇧 **English** · 🇫🇷 [Français](README.fr.md)

# Alert Manager for Home Assistant

**What needs attention at home?** A sensor has gone offline, an automation failed,
or a battery is running low. Open an alert to see how long the problem has lasted
and which notifications went out.

[Installation](#installation) · [Guides](docs/user-guide.md) · [Questions and ideas](https://github.com/zoic21/ha_alert_manager/issues)

![Active alerts](docs/assets/screenshots/alerts-en.webp)

## Installation

**Home Assistant 2026.8 or later** · Available in English and French on mobile and desktop.

1. Find and install **Alert Manager** in **HACS**.
2. Restart Home Assistant.
3. Go to **Settings → Devices & services → Add integration** and select **Alert Manager**.

Open **Alert Manager** in the sidebar, then **Configuration → Automatic monitoring**.
Review the enabled packs and their delays. To get alerts on your phone,
[create a notification profile](docs/configuration.md#notification-profiles).

<details>
<summary>Manual installation and updates</summary>

Copy `custom_components/alert_manager` to `/config/custom_components/alert_manager`,
then follow steps 2 and 3. Each Home Assistant installation supports one instance.

After an update, restart Home Assistant and refresh your browser or reopen the
Companion app. To refresh the report, open **Coherence → Run scan**.

</details>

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
