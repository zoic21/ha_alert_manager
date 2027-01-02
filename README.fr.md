<p align="center">
  <img src="docs/assets/alert-manager-logo.svg" width="380" alt="Alert Manager">
</p>

🇬🇧 [English](README.md) · 🇫🇷 **Français**

# Alert Manager pour Home Assistant

**Qu’est-ce qui demande votre attention à la maison ?** Une sonde ne répond plus,
une automatisation a échoué ou une pile faiblit. Ouvrez une alerte pour voir
depuis quand le problème dure et quelles notifications ont été envoyées.

[Installation](#installation) · [Guides en anglais](docs/user-guide.md) · [Questions et suggestions](https://github.com/zoic21/ha_alert_manager/issues)

![Alertes actives](docs/assets/screenshots/alerts-fr.webp)

## Installation

**Home Assistant 2026.8 ou plus récent** · Interface en français et en anglais, sur mobile et ordinateur.

1. Dans **HACS**, recherchez et installez **Alert Manager**.
2. Redémarrez Home Assistant.
3. Dans **Paramètres → Appareils et services → Ajouter une intégration**, sélectionnez **Alert Manager**.

Ouvrez **Alert Manager** dans la barre latérale, puis **Configuration → Surveillance automatique**.
Vérifiez les packs actifs et leurs délais. Pour recevoir les alertes sur votre téléphone,
[créez un profil de notification](docs/configuration.md#notification-profiles).

<details>
<summary>Installation manuelle et mise à jour</summary>

Copiez `custom_components/alert_manager` dans `/config/custom_components/alert_manager`,
puis suivez les étapes 2 et 3. Une seule instance est prise en charge par installation.

Après une mise à jour, redémarrez Home Assistant et actualisez le navigateur ou rouvrez
l’application Companion. Pour actualiser le rapport, ouvrez **Cohérence → Lancer l’analyse**.

</details>

## Trois exemples à essayer

- **Une pile oscille entre 15 et 16 % ?** Dans le [pack Batteries faibles](docs/configuration.md#low-batteries),
  réglez le seuil d’alerte à 15 % et le retour à la normale à 20 %. Une fois déclenchée,
  l’alerte reste ouverte à 16 %, ce qui évite les notifications à répétition.
- **L’eau coule depuis deux heures ?** Créez une [règle personnalisée](docs/custom-rules.md#period-analysis-and-unusual-behavior)
  qui vérifie que le compteur a progressé de plus de 0,9 L sur chacune des six dernières
  périodes de 20 minutes. Simulez la règle sur les sept derniers jours pour ajuster le seuil.
- **Vous avez remplacé une sonde ?** Dans [Cohérence](docs/coherence.md#replace-an-entity-reference),
  repérez les références à l’ancienne entité et prévisualisez les remplacements.
  L’analyse couvre aussi les versions compatibles de Climate Manager et Wine Manager.

## Du tableau de bord à l’historique

Ajoutez la [carte Alert Manager](docs/dashboard-and-history.md#add-the-dashboard-card)
depuis le sélecteur de cartes. Elle regroupe les alertes par appareil et se replie
en bandeau si la place manque.

![Carte du tableau de bord](docs/assets/screenshots/card-fr.webp)

<details>
<summary><strong>Voir 5 autres captures, dont la vue mobile</strong></summary>

**Alertes sur mobile**

<img src="docs/assets/screenshots/mobile-fr.webp" width="330" alt="Alertes sur mobile">

**Alerte à venir avec compte à rebours**

![Alerte à venir avec compte à rebours](docs/assets/screenshots/pending-fr.webp)

**Règles personnalisées et seuils**

![Règles personnalisées et seuils](docs/assets/screenshots/rules-fr.webp)

**Références à des entités manquantes**

![Références à des entités manquantes](docs/assets/screenshots/coherence-fr.webp)

**Surveillance automatique et configuration**

![Surveillance automatique et configuration](docs/assets/screenshots/settings-fr.webp)

</details>

**Alertes** affiche les alertes actives. Touchez **À venir** ou **Acquittées** pour
changer de vue. Acquitter une alerte indique que vous en avez pris connaissance.
Elle reste visible jusqu’à la résolution du problème.

Dans **[Historique](docs/dashboard-and-history.md#history)**, sélectionnez un pic
pour retrouver les alertes simultanées sur 6, 24 ou 48 h. Ouvrez **Tout l’historique**
pour rechercher une alerte résolue plus ancienne.

**Quelle sonde tombe le plus souvent en panne ?** Dans [Historique → Statistiques](docs/dashboard-and-history.md#recurrence-statistics), comparez le nombre d’incidents et leur durée cumulée sur 7 ou 30 jours.

Les utilisateurs connectés peuvent consulter la carte, les alertes et l’historique.
Seuls les administrateurs peuvent configurer l’intégration et agir sur les alertes, notamment les acquitter.

[Exemples de règles et YAML](docs/custom-rules.md#examples) · [Rappels et regroupement](docs/configuration.md#batching-and-reminders) · [Sauvegardes](docs/configuration.md#configuration-backups-and-recovery)

Alert Manager est une intégration communautaire indépendante de Home Assistant.
Une partie du code a été écrite avec l’aide de l’IA.
