# Changelog

This changelog intentionally tracks only significant release-level changes in Alert Manager.
Development, beta and release-candidate entries summarize user-facing changes. Intermediate
implementation details, cosmetic adjustments, temporary experiments and changes reverted
before a stable release are intentionally omitted.

## 2.19.0 — January 2, 2027

### English

**Before updating from 2.18, save a copy of any custom sensitivity settings.** Loading or importing an anomaly rule replaces Custom with Normal and removes the three custom values. High and Low stay unchanged.

**Review your period rules.** Each repetition now checks a separate, complete interval. Six 20-minute checks cover two hours. Adjust the threshold for each interval and remove `analysis.parts` from YAML imports.

- **Alerts and history** now have separate views. Open an alert to reach its entity, device or rule without losing your place. History includes redesigned statistics on mobile and desktop.
- **Dashboard** tiles adapt to the available space. Expand the compact view to see every alert.
- **Custom rules** can be grouped by family, area, label or condition. Simulations show the usual range and consecutive checks. The editor stays open after saving.
- **Unavailable entities** can wait until a percentage of the monitored entities on a device are unavailable before raising an alert.
- **Coherence** lets you review each use before replacing an entity, including in compatible versions of Climate Manager and Wine Manager. Changing a room’s thermostat may immediately send a setpoint.

### Français

**Avant de quitter la 2.18, sauvegardez vos réglages de sensibilité personnalisée.** Au chargement ou à l’import d’une règle d’anomalie, Alert Manager remplace « Personnalisée » par « Normale » et supprime les trois valeurs personnalisées. Les niveaux « Élevée » et « Faible » restent inchangés.

**Vérifiez vos règles « Sur une période ».** Chaque répétition porte désormais sur une tranche complète et distincte. Six tranches de 20 minutes couvrent deux heures. Adaptez le seuil à chaque tranche et retirez `analysis.parts` de vos imports YAML.

- **Alertes et Historique** ont chacun leur onglet. Ouvrez une alerte pour accéder à son entité, son appareil ou sa règle sans perdre votre place. Les statistiques de l’historique ont été revues sur mobile et ordinateur.
- **Tableau de bord** — Les tuiles s’adaptent à la place disponible. Dépliez le bandeau compact pour voir toutes les alertes.
- **Règles personnalisées** — Regroupez vos règles par famille, pièce, étiquette ou condition. Les simulations montrent la plage habituelle et les vérifications consécutives. L’éditeur reste ouvert après enregistrement.
- **Entités indisponibles** — Vous pouvez attendre qu’un pourcentage des entités surveillées d’un appareil soit indisponible avant de déclencher une alerte.
- **Cohérence** — Vérifiez chaque utilisation avant de remplacer une entité, y compris dans les versions compatibles de Climate Manager et Wine Manager. Changer le thermostat d’une pièce peut envoyer immédiatement une consigne.

## 2.19.0-dev.15 — January 1, 2027

### English

Development prerelease.

- **Coherence** now checks Climate Manager rooms, schedules, rules and holidays, along with Wine Manager sensors and AI settings. Install Climate Manager 1.4.0-dev.1 and Wine Manager 1.5.0-dev.1 or later for the integrations you use.
- Review individual uses before replacing an entity. Each integration validates and saves its own settings. Changing a room’s thermostat may send a setpoint immediately.
- On narrow screens the Preview and Apply buttons keep their labels. The reason and usage count now line up in the review list.

### Français

Préversion de développement.

- **Cohérence** vérifie aussi les pièces, plannings, règles et vacances de Climate Manager, ainsi que les sondes et réglages IA de Wine Manager. Pour les intégrations que vous utilisez, installez Climate Manager 1.4.0-dev.1 et Wine Manager 1.5.0-dev.1 ou une version ultérieure.
- Vérifiez chaque utilisation avant de remplacer une entité. Chaque intégration valide et enregistre ses réglages. Changer le thermostat d’une pièce peut envoyer une consigne immédiatement.
- Sur mobile, les boutons **Prévisualiser** et **Appliquer** gardent leur libellé. Dans la liste **À examiner**, le motif et le nombre d’utilisations sont alignés.

## 2.19.0-dev.14 — January 1, 2027

### English

Development prerelease.

- **History → Statistics** now brings the key figures and a selectable Top 5
  together. Switch between occurrences and total duration on mobile, or
  compare them side by side on larger screens.
- Compare items with horizontal bars and see how much of the period’s total
  the top five represent. Associated profiles show counts only.
- Entity icons and room names make similar entries easier to distinguish.
  Select a row to see its history over the chosen 7 or 30 days.

### Français

Préversion de développement.

- Dans **Historique → Statistiques**, retrouvez les chiffres clés et choisissez
  votre Top 5. Sur mobile, passez des occurrences à la durée cumulée.
  Sur grand écran, comparez les deux classements côte à côte.
- Les barres facilitent la comparaison. Le pourcentage sous chaque liste indique
  la part du Top 5 dans le total de la période. Les profils associés affichent
  uniquement le nombre d’alertes.
- Les icônes des entités et les noms des pièces aident à distinguer les éléments
  similaires. Touchez une ligne pour voir son historique sur 7 ou 30 jours.

## 2.19.0-dev.13 — January 1, 2027

### English

Development prerelease.

- Dashboard tiles keep their 56 px height. Battery percentages and numeric
  rule values appear on the right over a faint coral wave. Other alerts
  show the wave on its own.
- Custom rules use the monitored entity’s Home Assistant icon when available.
- When tiles no longer fit on one row, the card starts collapsed. Tap the
  header to see every matching tile, even beyond the configured limit.
  The list stays open as alerts change.

### Français

Préversion de développement.

- Les tuiles du tableau de bord gardent leur hauteur de 56 px. Les niveaux de
  batterie et les valeurs numériques des règles s’affichent à droite sur une
  onde corail discrète. Sans valeur, l’onde apparaît seule.
- Les règles personnalisées reprennent l’icône de l’entité surveillée dans
  Home Assistant lorsqu’elle est disponible.
- Si les tuiles ne tiennent plus sur une ligne, la carte se replie. Touchez
  le bandeau pour afficher toutes les tuiles, même au-delà de la limite
  configurée. La liste reste ouverte quand les alertes évoluent.

## 2.19.0-dev.12 — December 31, 2026

### English

Development prerelease.

- The **Coherence** header keeps Alert Manager’s coral red throughout the
  scan and for every result. The icon and text show the scan status.
- **Dashboard** tiles are now 56 px high, including alerts in the shared
  strip. Battery percentages sit beside the icon. Open the alert to see
  the gauge and threshold when available.
- In **rule simulations**, the marker and status now share the same color
  so it’s easier to see whether a reading is within its usual range.

### Français

Préversion de développement.

- Le bandeau de **Cohérence** garde le rouge corail d’Alert Manager pendant
  l’analyse et quel que soit le résultat. L’icône et le texte indiquent
  l’état du contrôle.
- Sur le **tableau de bord**, toutes les tuiles font désormais 56 px de
  haut, y compris dans le bandeau. Le pourcentage de batterie apparaît à
  côté de l’icône. Ouvrez l’alerte pour voir la jauge et le seuil si celui-ci
  est connu.
- Dans les **simulations de règles**, le repère et le statut ont la même
  couleur pour mieux distinguer les valeurs dans la plage habituelle de
  celles qui en sortent.

## 2.19.0-dev.11 — December 31, 2026

### English

Development prerelease.

- **Dashboard** battery alerts show a larger percentage and an orange gauge
  with a marker for the alert threshold when available. The smaller wave
  leaves more room for device names. Labels remain visible in the strip
  even with older custom styles that set a fixed height.
- **Alerts** opens with active alerts only. Use the counters to see upcoming
  or acknowledged alerts.
- **History** keeps your scroll position when you open an alert or the list
  refreshes. Expanded groups and successful checks use more consistent
  colors. The bottom navigation has more space on mobile.

### Français

Préversion de développement.

- Sur le **tableau de bord**, le pourcentage de batterie s’affiche en grand.
  Une jauge orange indique le niveau et un repère montre le seuil d’alerte
  quand il est connu. L’onde plus discrète laisse de la place au nom de
  l’appareil. Les libellés du bandeau restent visibles même avec les anciens
  styles qui imposaient une hauteur fixe.
- L’onglet **Alertes** affiche uniquement les alertes actives à l’ouverture.
  Les compteurs donnent accès aux alertes à venir et acquittées.
- Dans **Historique**, la liste garde sa position à l’ouverture d’une alerte
  et lors des actualisations. Les couleurs des groupes dépliés et des
  contrôles réussis sont plus homogènes. Sur mobile, la barre de navigation
  laisse plus de place aux icônes et aux libellés.

## 2.19.0-dev.10 — December 31, 2026

### English

Development prerelease.

- **Dashboard** shows individual tiles when they fit on one row and a
  collapsible strip when space runs out. Battery levels are easier to read
  in light mode.
- **Alerts and History** keep the search field and actions visible on small
  screens. Expanding a group keeps your scroll position. Statistics now
  shares the journal’s width and period selector style.
- **Appearance** uses coral highlights on buttons and drawers. The panel and
  dashboard follow the optional Signature theme settings for cards, icons
  and names. Status and custom icon colors are preserved.

### Français

Préversion de développement.

- **Dashboard**. Les tuiles restent individuelles tant qu’elles tiennent sur
  une ligne. Sinon, elles se regroupent dans un bandeau dépliable. Le niveau
  des piles est plus lisible en thème clair.
- **Alertes et Historique**. La recherche et les actions restent accessibles
  sur les petits écrans. Déplier un groupe conserve la position de lecture.
  Les statistiques reprennent la largeur et le style du sélecteur de période
  du journal.
- **Apparence**. Les boutons et les volets reprennent le rouge corail.
  Le panneau et la carte suivent les réglages du thème Signature pour les
  cartes, les icônes et les noms. Les états et les icônes personnalisées
  conservent leurs couleurs.

## 2.19.0-dev.9 — December 30, 2026

### English

Development prerelease.

- **Alerts and Analysis** keep search visible. Cards and the activity log
  replace the tables. Open an alert without shifting the page and go
  straight to its entity, device or rule from the details panel.
- **Coherence** groups issues by reference. Review the affected locations,
  choose which ones to fix and check the results of the automatic rescan.
- **Custom rules** can be grouped by family, area, label or condition.
  Enter a family or pick a suggestion. Existing rules stay unassigned
  until you choose a family.
- **Configuration** brings packs, notification profiles and maintenance
  tools together. Monitoring switches take effect immediately and offer
  an undo action. You can keep editing after saving a pack or profile.
- **Backups** lets you save the current configuration on demand. Manual
  and automatic backups share the same three slots.

If you are upgrading from 2.18, review the consecutive intervals in your
period rules. Save a copy of any custom sensitivity settings before updating.
Since 2.19.0-dev.2, loading a rule replaces custom sensitivity with Normal.

### Français

Préversion de développement.

- **Alertes et Analyse** gardent la recherche visible. Les cartes et le
  journal remplacent les tableaux. Ouvrez une alerte sans décaler la page
  et accédez directement à son entité, à son appareil ou à sa règle.
- **Cohérence** regroupe les problèmes par référence. Choisissez les
  utilisations à corriger, puis vérifiez le résultat de la nouvelle
  analyse lancée automatiquement.
- **Règles personnalisées** permet de regrouper les règles par famille,
  pièce, étiquette ou condition. Saisissez une famille ou choisissez une
  suggestion. Les règles existantes restent sans famille tant que vous
  ne leur en attribuez pas.
- **Configuration** réunit les packs, les profils de notification et les
  outils de maintenance. Les interrupteurs de surveillance agissent
  immédiatement et vous pouvez annuler le changement. Le volet reste
  ouvert après l’enregistrement d’un pack ou d’un profil.
- **Sauvegardes** permet de créer une copie de la configuration à la
  demande. Les trois dernières sauvegardes sont conservées, qu’elles
  soient manuelles ou automatiques.

Si vous venez de la version 2.18, vérifiez les tranches consécutives de vos
règles « Sur une période ». Conservez une copie de vos réglages de sensibilité
personnalisée avant la mise à jour. Depuis la 2.19.0-dev.2, le chargement
d’une règle remplace cette sensibilité par « Normale ».

## 2.19.0-dev.8 — December 30, 2026

### English

Development prerelease.

- **Alerts** puts active and upcoming alerts together on cards. Check a
  battery threshold or remaining delay, acknowledge an alert, or select the
  acknowledged count to find it again.
- **Analysis** shows how many alerts overlapped over 6, 24 or 48 hours.
  Select a peak to see which alerts were open. Expand grouped entries in
  the daily log to inspect each occurrence.
- The table icon opens advanced filters and bulk actions. Recurrence
  statistics remain available for 7 and 30 days.

If you are upgrading from 2.18, review the consecutive intervals in your
period rules. Save a copy of any custom sensitivity settings before updating.
Since 2.19.0-dev.2, loading a rule replaces custom sensitivity with Normal.

### Français

Préversion de développement.

- **Alertes** réunit les alertes actives et à venir sur des cartes.
  Consultez le seuil d’une batterie ou le délai restant, acquittez une
  alerte et retrouvez-la en sélectionnant le compteur des alertes acquittées.
- **Analyse** montre les alertes simultanées sur 6, 24 ou 48 h.
  Sélectionnez un pic pour identifier les alertes en cours à cet instant.
  Dépliez les groupes du journal pour examiner chaque événement.
- L’icône de tableau donne accès aux filtres avancés et aux actions groupées.
  Les statistiques de récurrence restent disponibles sur 7 et 30 jours.

Si vous venez de la version 2.18, vérifiez les tranches consécutives de vos
règles « Sur une période ». Conservez une copie de vos réglages de sensibilité
personnalisée avant la mise à jour. Depuis la 2.19.0-dev.2, le chargement
d’une règle remplace cette sensibilité par « Normale ».

## 2.19.0-dev.7 — December 30, 2026

### English

Development prerelease.

- **See what the rule monitors.** The **Monitored value** field stays at the
  top of **Condition** when the entity list is collapsed. Choose the entity
  state or one attribute for all selected entities.
- **Enter a custom attribute.** Choose **Other attribute…** to type a name or
  nested path. Existing rules keep their monitored value.

If you are upgrading from 2.18, review the consecutive intervals in your
period rules. Save a copy of any custom sensitivity settings before updating.
Since 2.19.0-dev.2, loading a rule replaces custom sensitivity with Normal.

### Français

Préversion de développement.

- **Voyez ce que la règle surveille.** Le champ **Valeur surveillée** reste
  visible en haut de **Condition**, même quand la liste des entités est
  repliée. Choisissez l’état ou un attribut commun à toutes les entités.
- **Saisissez un attribut personnalisé.** Choisissez **Autre attribut…**
  pour saisir un nom ou un chemin imbriqué. Les règles existantes conservent
  la valeur surveillée.

Si vous venez de la version 2.18, vérifiez les tranches consécutives de vos
règles « Sur une période ». Conservez une copie de vos réglages de sensibilité
personnalisée avant la mise à jour. Depuis la 2.19.0-dev.2, le chargement
d’une règle remplace cette sensibilité par « Normale ».

## 2.19.0-dev.6 — December 29, 2026

### English

Development prerelease.

- **Test an active notification profile after saving it.** The test sends a real
  notification only when you choose to run it.
- **Make room for YAML on a phone.** Expand the help beside the editor
  when you need the technical details.
- **More reliable recovery.** An unsuccessful edit preserves deferred
  template updates. A cancelled sequence stays stopped during shutdown.
  Recorder checks discard results from a rule that has changed.
- **Protect history and concurrent edits.** Failed writes preserve pending
  history entries and changes made during an entity replacement.

If you are upgrading from 2.18, review the consecutive intervals in your
period rules. Save a copy of any custom sensitivity settings before updating.
Since 2.19.0-dev.2, loading a rule replaces custom sensitivity with Normal.

### Français

Préversion de développement.

- **Testez un profil de notification actif dès son enregistrement.** Le test
  envoie une vraie notification uniquement lorsque vous le demandez.
- **Gagnez de la place dans l’éditeur YAML sur téléphone.** Dépliez l’aide
  près du champ pour retrouver les détails techniques.
- **Reprise après erreur.** Si un enregistrement échoue, les mises à jour
  différées des modèles restent programmées. Les séquences annulées restent
  arrêtées pendant la fermeture. Une règle modifiée pendant la lecture de
  l’historique ignore désormais les résultats devenus obsolètes.
- **Protection des données.** En cas d’échec d’écriture, les événements
  en attente d’archivage et les modifications effectuées en parallèle d’un
  remplacement d’entité sont préservés.

Si vous venez de la version 2.18, vérifiez les tranches consécutives de vos
règles « Sur une période ». Conservez une copie de vos réglages de sensibilité
personnalisée avant la mise à jour. Depuis la 2.19.0-dev.2, le chargement
d’une règle remplace cette sensibilité par « Normale ».

## 2.19.0-dev.5 — December 28, 2026

### English

Development prerelease.

- **Read rule tests at a glance on desktop and mobile.** See the result,
  the reading and the trigger condition together. A gauge shows numeric
  ranges. For changes, compare the reference and current values.
- **See what prevented a match.** Check the additional condition, the time
  observed or the current sequence step. Unavailable readings are identified
  separately. Expand each entity to check its message and notification profiles.
- **Keep editing after saving.** The visual and YAML editors stay open.

If you are upgrading from 2.18, review the consecutive intervals in your
period rules. Save a copy of any custom sensitivity settings before updating.
Since 2.19.0-dev.2, loading a rule replaces custom sensitivity with Normal.

### Français

Préversion de développement.

- **Lisez le résultat des tests d’un coup d’œil sur ordinateur et mobile.**
  La mesure et la condition de déclenchement apparaissent ensemble.
  Une jauge situe la valeur par rapport aux seuils. Pour une variation,
  comparez la référence et la valeur actuelle.
- **Repérez ce qui bloque le déclenchement.** Vérifiez la condition
  supplémentaire, la durée observée ou l’étape en cours. Les données
  indisponibles sont signalées à part. Dépliez chaque entité pour voir
  le message et les profils de notification.
- **Continuez à modifier la règle après l’enregistrement.** Le panneau
  reste ouvert en mode visuel et en YAML.

Si vous venez de la version 2.18, vérifiez les tranches consécutives de vos
règles « Sur une période ». Conservez une copie de vos réglages de sensibilité
personnalisée avant la mise à jour. Depuis la 2.19.0-dev.2, le chargement
d’une règle remplace cette sensibilité par « Normale ».

## 2.19.0-dev.4 — December 28, 2026

### English

Development prerelease.

- **Compare simulated alerts on desktop and mobile.** Sort the compact list
  by date, active time or measurement at activation.
- **See which checks triggered the alert.** For period and anomaly rules
  that require consecutive matches, expand an alert to see the time and
  reading of each check. Active time starts when the last required check
  confirms the alert.

If you are upgrading from 2.18, review the consecutive intervals in your
period rules. Save a copy of any custom sensitivity settings before updating.
Since 2.19.0-dev.2, loading a rule replaces custom sensitivity with Normal.

### Français

Préversion de développement.

- **Comparez les alertes simulées sur ordinateur et mobile.** Triez la liste
  compacte par date, durée active ou mesure au déclenchement.
- **Vérifiez les répétitions.** Pour les règles « Sur une période » et
  « Anomalie » qui exigent plusieurs contrôles consécutifs, dépliez une alerte
  pour voir l’heure et la mesure de chaque contrôle. La durée active commence
  quand le dernier contrôle requis confirme l’alerte.

Si vous venez de la version 2.18, vérifiez les tranches consécutives de vos
règles « Sur une période ». Conservez une copie de vos réglages de sensibilité
personnalisée avant la mise à jour. Depuis la 2.19.0-dev.2, le chargement
d’une règle remplace cette sensibilité par « Normale ».

## 2.19.0-dev.3 — December 28, 2026

### English

Development prerelease.

- **Clearer simulations on desktop and mobile.** See how many alerts the rule
  would have triggered. For unusual behavior, a gauge shows the latest reading
  against the usual range and median.
- **See how much history was usable.** Expand **Partial history** to see how
  many checks were skipped during learning or because data was missing.

If you are upgrading from 2.18, review the consecutive intervals in your
period rules. Save any custom sensitivity settings before updating. Since
2.19.0-dev.2, loading a rule replaces custom sensitivity with Normal.

### Français

Préversion de développement.

- **Simulation plus lisible sur ordinateur et mobile.** Le nombre d’alertes
  que la règle aurait déclenchées apparaît en premier. Pour les anomalies,
  une jauge situe la dernière mesure par rapport à la plage habituelle et à
  la médiane.
- **Historique partiel.** Dépliez le bandeau pour voir combien de contrôles
  ont été écartés pendant l’apprentissage ou faute de données.

Si vous venez de la version 2.18, vérifiez les tranches consécutives de vos
règles « Sur une période ». Conservez une copie de vos réglages de sensibilité
personnalisée avant la mise à jour. Depuis la 2.19.0-dev.2, le chargement
d’une règle remplace cette sensibilité par « Normale ».

## 2.19.0-dev.2 — December 28, 2026

### English

Development prerelease.

**If you use custom sensitivity, save a copy of your settings before updating.**
When Alert Manager loads or imports an **Unusual behavior** rule, it replaces
**Custom** with **Normal** and removes the three custom values. **High** and
**Low** stay unchanged. Use **Simulate** to check how often the rule would alert.

- **Simpler anomaly rules.** Choose High, Normal or Low. Existing fixed
  thresholds and regular increases still apply. The summary shows them
  and you can edit them in YAML.
- **Side panels open over the page.** Opening, resizing or closing a panel
  leaves the settings and the custom rules table in place.
- **Shorter pack settings.** The explanation above the exceptions is gone.
  You can still add and edit exceptions.

If you are upgrading from 2.18, also review your **Period analysis** rules.
Each repetition now checks a separate interval. Six 20-minute intervals
cover two hours.

### Français

Préversion de développement.

**Si vous utilisez une sensibilité personnalisée, conservez une copie de vos
réglages avant la mise à jour.** Au chargement ou à l’import d’une règle
« Anomalie », Alert Manager remplace « Personnalisée » par « Normale » et
supprime les trois valeurs personnalisées. Les niveaux « Élevée » et « Faible »
restent inchangés. Utilisez « Simuler » pour vérifier la fréquence des alertes.

- **Règles d’anomalie simplifiées.** Choisissez une sensibilité élevée,
  normale ou faible. Les seuils fixes et les hausses régulières déjà configurés
  restent actifs. Ils apparaissent dans le résumé et se modifient en YAML.
- **Volets en superposition.** Les réglages et le tableau des règles
  personnalisées restent en place à l’ouverture, au redimensionnement et
  à la fermeture d’un volet.
- **Configuration des packs allégée.** Le texte d’aide au-dessus des exceptions
  disparaît. Vous pouvez toujours ajouter et modifier des exceptions.

Si vous venez de la version 2.18, vérifiez aussi vos règles « Sur une période ».
Chaque répétition porte désormais sur une tranche distincte. Six tranches
de 20 min couvrent deux heures.

## 2.19.0-dev.1 — December 28, 2026

### English

Development prerelease.

**Review your existing Period analysis rules after updating.** Each repetition
now checks a separate, complete interval. Six 2-hour intervals cover 12 hours.
To watch for sustained water use over 2 hours, choose 20 minutes, set the
amount that must be exceeded in each interval and select 6 times in a row.
If you import period rules from YAML, remove `analysis.parts`.

- **Simpler thresholds.** Enter meter totals in litres for meters in m³.
  For a drop of more than 2 °C, select the decrease and enter 2. Pick a
  state, then set a duration or a whole number of entries. Existing sums
  still work. New period rules no longer offer **Sum of values**.
- **Fewer unwanted alerts.** In **Unavailable entities**, you can require a
  percentage of monitored entities on a device to be unavailable before
  starting alerts. Each active alert still clears when its own entity recovers.
- **Clearer settings.** Set the battery recovery level directly. See how many
  detections an unusual behavior rule needs, what restarts a no-change timer
  and which instability settings apply.
- **Navigation and layout.** The rules table fills the space again when the
  editor closes. Non-admin users get the Home Assistant back button.

**To try this version**, select `2.19.0-dev.1` in HACS, restart Home Assistant
and refresh your browser or reopen the Companion app.

### Français

Préversion de développement.

**Vérifiez vos règles « Sur une période » après la mise à jour.** Chaque
répétition vérifie désormais une tranche complète et distincte. Six tranches
de 2 h couvrent donc 12 h. Pour détecter une consommation d’eau répétée
sur 2 h, choisissez 20 min, indiquez le volume à dépasser dans chaque tranche
et sélectionnez « 6 fois de suite ». Si vous importez ces règles en YAML,
retirez `analysis.parts`.

- **Des seuils plus simples.** Pour un compteur en m³, saisissez le cumul en
  litres. Pour une baisse de plus de 2 °C, choisissez « Diminue de plus de »
  et saisissez 2. Sélectionnez un état, puis indiquez une durée ou un nombre
  entier de passages. « Somme des valeurs » disparaît des choix pour les
  nouvelles règles sur une période. Celles qui utilisent déjà cette mesure
  la conservent.
- **Moins d’alertes inutiles.** Dans « Entités indisponibles », vous pouvez
  fixer le pourcentage d’entités surveillées qui doivent être indisponibles
  sur un appareil avant de déclencher les alertes. Chaque alerte active se
  résout dès que son entité redevient disponible.
- **Des réglages plus lisibles.** Réglez directement le niveau de batterie
  qui met fin à l’alerte. L’éditeur précise le nombre de détections nécessaires
  pour une anomalie, ce qui relance le délai en cas d’absence de changement
  et les réglages d’instabilité appliqués.
- **Affichage et navigation.** Le tableau des règles reprend toute la largeur
  à la fermeture du volet. Les utilisateurs sans droits d’administration
  disposent de la flèche de retour de Home Assistant.

**Pour tester**, sélectionnez `2.19.0-dev.1` dans HACS, redémarrez
Home Assistant, puis actualisez le navigateur ou rouvrez l’application
Companion.

## 2.18.0 — December 23, 2026

### English

- **Avoid repeated low battery alerts.** In **Low batteries**, set
  **Recovery hysteresis** to 5 points. With a 15% threshold, the same alert
  stays open until the battery reaches 20%, even if it fluctuates around 15%.
  Any acknowledgement stays in place. You can adjust the margin for each
  device or percentage sensor.
- **See when an alert will trigger.** Period and unusual behavior rules now
  show the delay after the first detection and the number of consecutive
  checks required. For example, three checks 10 minutes apart mean a
  20-minute wait. Existing rules keep their timing.

**To update**, install 2.18.0 in HACS, restart Home Assistant and refresh
your browser or reopen the Companion app. The battery margin stays at 0
after an update. New installations start at 5 points.

### Français

- **Évitez les alertes répétées de batterie faible.** Dans le pack
  **Batteries faibles**, réglez **Hystérésis de résolution** sur 5 points.
  Avec un seuil de 15 %, la même alerte reste ouverte jusqu’à 20 %, même
  si le niveau oscille autour de 15 %. L’acquittement est conservé.
  Vous pouvez ajuster la marge pour chaque appareil ou chaque capteur
  qui indique un niveau en pourcentage.
- **Un délai de déclenchement plus clair.** Pour les règles « Sur une
  période » et « Anomalie », le délai après la première détection s’affiche
  avec le nombre de vérifications consécutives nécessaires. Par exemple,
  trois vérifications espacées de 10 minutes donnent 20 minutes d’attente.
  Les délais de vos règles restent inchangés.

**Pour mettre à jour**, installez la version 2.18.0 dans HACS, redémarrez
Home Assistant, puis actualisez le navigateur ou rouvrez l’application
Companion. La marge de batterie reste à 0 après la mise à jour. Elle est
réglée sur 5 points pour les nouvelles installations.

## 2.17.1 — December 22, 2026

### English

- **Find the same controls in every rule.** Advanced settings now appear
  above the summary, with Message and options below. Opening either section
  no longer leaves a gray background.
- **Choose when to start measuring.** Use **Change since a condition was met**
  to track a rise in temperature since the heating started. Use **Change from
  start to end** to compare the two ends of a period, such as the last two hours.
- **Fewer choices in Period analysis.** The editor now offers minimum and
  maximum values only under Unusual behavior. Existing rules keep their
  original calculation.

**To update**, install 2.17.1 in HACS, restart Home Assistant and refresh
your browser or reopen the Companion app.

### Français

- **Retrouvez les mêmes réglages dans chaque règle.** Le résumé se trouve
  toujours entre « Réglages avancés » et « Message et options ». Le fond
  gris ne reste plus affiché après un clic.
- **Choisissez le point de départ de la mesure.** « Variation depuis une
  condition » permet par exemple de suivre la hausse de température depuis
  le démarrage du chauffage. « Écart entre début et fin » compare les deux
  extrémités d’une période, par exemple les deux dernières heures.
- **Moins de choix dans « Sur une période ».** L’éditeur propose désormais
  les valeurs minimale et maximale uniquement dans « Anomalie ». Les règles
  existantes conservent leur calcul.

**Pour mettre à jour**, installez la version 2.17.1 dans HACS, redémarrez
Home Assistant, puis actualisez le navigateur ou rouvrez l’application Companion.

## 2.17.0 — December 22, 2026

### English

- **Set up a rule more easily.** The editor groups conditions by purpose.
  A live summary shows what will trigger the alert and when.
- **Compare similar times.** Detect unusual activity at the same time
  on previous days, separate weekdays from weekends or compare only
  the same weekday. Add a fixed threshold to ignore small differences.
- **Choose the window and Alert Manager sets the frequency.** A two-hour
  window is checked every 20 minutes. The last 24 hours are checked every
  four hours.
- **Spot a possible leak.** Require the meter to increase regularly to
  distinguish repeated use from a single large draw. The confirmation
  delay is shown as a duration.
- **Try it before saving.** Simulate the last seven days without sending
  notifications. The results show when alerts would have started and ended.

**Before updating**, review existing period and anomaly rules. They also
use the automatic frequency. A 24-hour window now moves forward every
four hours. Two matching checks are four hours apart. Review confirmation
delays and messages that refer to full days. Install 2.17.0 in HACS,
restart Home Assistant and refresh the browser or reopen the Companion App.

### Français

- **Créez vos règles plus facilement.** Les conditions sont regroupées
  par usage. Le résumé indique ce qui déclenchera l’alerte et à quel moment.
- **Comparez les mêmes créneaux horaires.** Vous pouvez distinguer la
  semaine du week-end ou comparer uniquement les mêmes jours de la semaine.
  Ajoutez un seuil fixe pour ignorer les petits écarts.
- **Choisissez la période, la fréquence est automatique.** Pour une période
  de 2 h, la vérification a lieu toutes les 20 min. Sur les dernières 24 h,
  elle a lieu toutes les 4 h.
- **Repérez une éventuelle fuite d’eau.** Exigez des hausses régulières du
  compteur pour distinguer des puisages répétés d’un seul gros puisage.
  Le délai de confirmation s’affiche en minutes ou en heures.
- **Essayez la règle avant de l’enregistrer.** La simulation sur les sept
  derniers jours indique quand les alertes auraient commencé et pris fin,
  sans envoyer de notification.

**Avant la mise à jour**, vérifiez les règles existantes « Sur une période »
et « Anomalie ». La fréquence automatique s’applique aussi à ces règles.
Sur 24 h, deux vérifications positives sont désormais espacées de 4 h.
Revoyez les délais de confirmation et les messages qui parlent de journées
complètes. Installez la version 2.17.0 dans HACS, redémarrez Home Assistant
puis actualisez le navigateur ou rouvrez l’application Companion.

## 2.16.0 — December 21, 2026

### English

- **Spot unusual behavior.** Custom rules can now check measurements over a
  period or compare them with past readings. For example, you can detect
  continuous water use or a fridge that uses more energy than usual.
- **Try a rule before saving it.** For these two new rule types, select
  **Simulate** to see which alerts would have appeared over the last 1, 7
  or 30 days. The simulation uses Home Assistant history and sends no
  notifications.
- **Monitor stopped apps.** In **System health**, you can now get an alert
  when an app stays stopped for 15 minutes. You can change the delay and
  exclude apps you only run occasionally. This option is off by default.
- **Choose how often to check a rule.** For sensors that update frequently,
  you can set a minimum interval between checks. Leave it at zero if every
  change matters.
- **Available updates.** The default delay is now 5 minutes. Your existing
  settings are preserved, including a delay of zero.
- **Clearer controls.** Pack settings now use switches for yes/no options.
  The pending alert count is amber to distinguish it from active alerts.

**To update**, install 2.16.0 in HACS, restart Home Assistant and refresh
your browser or reopen the Companion App. To monitor stopped apps, enable
the **Running** sensor for each app and turn on **Monitor stopped apps**
in **System health**. If a custom rule already monitors the same apps,
check the pack settings before disabling that rule to avoid duplicate alerts.

### Français

- **Repérez les comportements inhabituels.** Les règles personnalisées
  peuvent analyser une mesure sur une période ou la comparer à l’historique.
  Vous pouvez par exemple repérer un écoulement d’eau continu ou un
  réfrigérateur qui consomme plus que d’habitude.
- **Essayez une règle avant de l’enregistrer.** Pour ces deux nouveaux types
  de règles, cliquez sur **Simuler** pour voir les alertes qui se seraient
  déclenchées sur 1, 7 ou 30 jours d’historique Home Assistant. La simulation
  n’envoie aucune notification.
- **Surveillez les applications arrêtées.** Dans **Santé du système**, vous
  pouvez recevoir une alerte si une application reste arrêtée pendant
  15 minutes. Le délai est réglable et vous pouvez exclure les applications
  utilisées ponctuellement. Cette option est désactivée par défaut.
- **Espacez les vérifications.** Pour les capteurs qui changent souvent,
  vous pouvez définir un intervalle minimal entre deux vérifications d’une
  règle. Gardez la valeur zéro si chaque changement compte.
- **Mises à jour disponibles.** Le délai par défaut passe à 5 minutes.
  Vos réglages existants sont conservés, même si le délai est à zéro.
- **Interface plus claire.** Les réglages oui/non des packs utilisent des
  interrupteurs. Le compteur des alertes à venir passe à l’orange ambré pour
  mieux le distinguer de celui des alertes actives.

**Pour mettre à jour**, installez la version 2.16.0 dans HACS, redémarrez
Home Assistant et actualisez le navigateur ou rouvrez l’application Companion.
Pour surveiller les applications arrêtées, activez le capteur **En cours
d’exécution** de chaque application puis l’option **Surveiller les applications
arrêtées** dans **Santé du système**. Si une règle personnalisée surveille
déjà ces applications, vérifiez les réglages du pack puis désactivez la
règle pour éviter les doublons.

## 2.15.0 — December 21, 2026

### English

- **Home Assistant backups.** Get an alert if an automatic backup fails, is
  incomplete, cannot reach a destination or gets too old. You can also ask
  for a warning if all copies stay on the same machine.
- **System health.** Get notified when Home Assistant reports low disk space,
  a database problem or an app that failed to start. A required restart
  triggers an alert after 24 hours by default. You can change this delay.
- **Integration errors.** See when you need to sign in again. You can exclude
  one account and keep monitoring the others.
- **Automations and scripts.** Find out when Home Assistant cannot load one,
  even before its first run. The same problem no longer appears twice as
  a load error and an unavailable entity.

**To update**, install 2.15.0 in HACS, restart Home Assistant and refresh your
browser or reopen the Companion App. The new **Home Assistant backups** and
**System health** packs are off by default. You can enable them under
**Configuration → Automatic monitoring**.

### Français

- **Sauvegardes Home Assistant.** Recevez une alerte si une sauvegarde
  automatique échoue, reste incomplète, ne parvient pas à destination ou
  devient trop ancienne. Vous pouvez aussi être averti si toutes les copies
  restent sur la même machine.
- **Santé du système.** Soyez prévenu si Home Assistant signale un manque
  d’espace disque, un problème de base de données ou une application qui
  ne démarre pas. Si un redémarrage reste nécessaire après 24 h, vous
  recevez une alerte. Ce délai est réglable.
- **Intégrations en erreur.** Repérez les comptes à reconnecter. Vous pouvez
  en exclure un tout en continuant à surveiller les autres.
- **Automatisations et scripts.** Repérez une erreur de chargement avant même
  la première exécution. Une seule alerte s’affiche si ce même problème rend
  aussi l’entité indisponible.

**Pour mettre à jour**, installez la version 2.15.0 dans HACS, redémarrez
Home Assistant et actualisez le navigateur ou rouvrez l’application Companion.
Les nouveaux packs **Sauvegardes Home Assistant** et **Santé du système**
sont désactivés par défaut. Vous pouvez les activer dans
**Configuration → Surveillance automatique**.

## 2.14.0 — December 21, 2026

### English

- **Catch low batteries on more devices.** Alert Manager now understands a
  simple low battery warning. If the same device also reports a usable
  percentage, that reading takes priority to avoid duplicate alerts.
- **Choose which batteries to monitor.** You can now exclude rechargeable
  devices and home batteries separately. Both options are off by default.
- **Spot integration failures.** The new **Integration errors** pack sends
  one alert per affected entry. You can set how long to wait before an alert.
  Repeated setup attempts keep the original timer running.

**To update**, install 2.14.0 in HACS, restart Home Assistant and refresh
your browser or reopen the Companion App. The new pack is off by default.
Enable it under **Configuration → Automatic monitoring → Integration errors**.

### Français

- **Repérez davantage de batteries faibles.** Alert Manager prend désormais
  en charge les appareils qui signalent simplement une batterie faible.
  Si le même appareil fournit aussi un pourcentage exploitable, cette mesure
  est prioritaire pour éviter les doublons.
- **Choisissez les batteries à surveiller.** Vous pouvez exclure séparément
  les appareils rechargeables et les batteries domestiques. Ces deux options
  sont désactivées par défaut.
- **Détectez les intégrations en erreur.** Le nouveau pack signale une seule
  alerte par entrée concernée. Vous pouvez régler le délai avant l’alerte.
  Les tentatives de chargement répétées ne remettent pas le compteur à zéro.

**Pour mettre à jour**, installez la version 2.14.0 dans HACS, redémarrez
Home Assistant et actualisez le navigateur ou rouvrez l’application Companion.
Le nouveau pack est désactivé par défaut. Pour l’activer, ouvrez
**Configuration → Surveillance automatique → Intégrations en erreur**.

## 2.14.0-beta.1 — December 20, 2026

### English · First beta of Alert Manager 2.14

- **Low batteries.** Devices that only report a low battery warning are now
  supported. If the same device also reports a usable percentage, Alert Manager
  uses it to avoid duplicate alerts. You can also exclude rechargeable devices
  and home batteries. Both exclusions are off by default.
- **Integration errors.** Get one alert per integration entry if a problem
  persists. The default delays are 15 minutes for setup or migration failures,
  1 hour for repeated setup attempts and 5 minutes for unload failures.
  You can adjust each delay. Retries keep the original timer running.

**To try this beta**, select `2.14.0-beta.1` in HACS, restart Home Assistant
and refresh your browser or reopen the Companion App. To try the new pack,
enable **Integration errors** under **Configuration → Automatic monitoring**.

### Français · Première bêta d’Alert Manager 2.14

- **Batteries faibles.** Les appareils qui signalent une batterie faible sans
  donner de pourcentage sont désormais pris en charge. Si le même appareil
  fournit aussi un pourcentage exploitable, celui-ci est prioritaire pour éviter
  les doublons. Vous pouvez exclure les appareils rechargeables et les batteries
  domestiques. Ces deux exclusions sont désactivées par défaut.
- **Intégrations en erreur.** Une seule alerte par entrée d’intégration si le
  problème persiste. Les délais par défaut sont de 15 minutes pour un échec de
  chargement ou de migration, 1 heure pour les tentatives répétées et 5 minutes
  pour un échec de déchargement. Chaque délai est réglable. Les nouvelles
  tentatives ne remettent pas le compteur à zéro.

**Pour tester cette bêta**, sélectionnez `2.14.0-beta.1` dans HACS, redémarrez
Home Assistant et actualisez le navigateur ou rouvrez l’application Companion.
Pour essayer le nouveau pack, activez **Intégrations en erreur** dans
**Configuration → Surveillance automatique**.

## 2.12.0 — December 20, 2026

- **Find broken actions and targets.** Coherence now spots missing actions,
  devices, areas, floors, labels and integration entries. For example, it can
  flag an automation that still sends notifications to your old phone.
- **Catch outdated trigger conditions.** If you rename or remove a trigger,
  Coherence points out conditions that still use its old ID.
- **See fewer false alarms.** Coherence recognizes entities while integrations
  reload and scenes created by automations. It also handles filenames and
  notification text more accurately.
- **Less work when sensors update frequently.** Alert Manager skips checks
  unrelated to the entity that changed.

**To update**, install Alert Manager 2.12.0 in the Home Assistant Marketplace
or HACS, restart Home Assistant, then refresh your browser or reopen the
Companion App. Open **Coherence** and run a scan to try the new checks.

## 2.12.0-beta.1 — December 20, 2026

First beta of Alert Manager 2.12.

- **Find actions that no longer exist.** Coherence can spot an automation
  that still sends notifications to your old phone.
- **Find broken targets.** Check devices, areas, floors, labels and integration
  entries. This includes labels attached to your Alert Manager rules.
- **Catch conditions that can never match.** Coherence flags trigger IDs
  that no longer exist in the same automation.
- **See fewer false alarms.** The scan recognizes registered entities while
  integrations reload and scenes created by automations. It also handles
  filenames and notification text more accurately.
- **Less work on frequent sensor updates.** Alert Manager skips unrelated
  checks when an entity changes.

**To try this beta**, select `2.12.0-beta.1` in HACS, restart Home Assistant,
then refresh your browser or reopen the Companion App. Open **Coherence**
and run a scan to see the new checks.

## 2.11.0 — December 17, 2026

- **Recognize the same alert everywhere.** The dashboard card, Overview,
  alert details and new Companion app notifications now use the same icons
  and colors. Look for a blue update icon for available updates and an
  amber battery for low batteries.
- **See what’s in a grouped notification.** If several batteries run low
  at once, you’ll see the battery icon. A mix of different alerts uses
  the red alert icon.
- **Choose your card colors.** The default setting now follows the alert
  type. If you picked a specific color for your card, it stays in place.

**To update**, install Alert Manager 2.11.0 in the Home Assistant Marketplace
or HACS, restart Home Assistant, then refresh your browser or reopen the
Companion App.

## 2.10.0 — December 14, 2026

- **Open the source of a missing reference.** In Coherence, the link at the
  end of each row stays fully visible alongside Replace and Ignore.
- **Use bulk actions on your phone.** When space is tight, Overview, History
  and Coherence show compact icons. You can see how many items you selected
  and reach each action without scrolling sideways.
- **Read the full button labels.** In History and the entity replacement
  preview, buttons move to a new line when they need more room.
- **Keep shortcuts in view.** In Configuration, quick access buttons adjust
  to the space available when you open or resize the editor.

**To update**, install Alert Manager 2.10.0 in the Home Assistant Marketplace
or HACS, restart Home Assistant, then refresh your browser or reopen the
Companion App.

## 2.9.0 — December 12, 2026

- **Choose what appears on each dashboard card.** In the card editor, open
  **Automatic rules to hide** and select **Available updates** or any other
  category. This only changes that card. Monitoring and notifications stay
  the same.
- **Spot alerts at a glance.** Automatic alerts have distinct icons and colors.
  Available updates now appear in blue. Alert lists have better contrast,
  and dialogs are easier to use with a keyboard or screen reader.
- **Fewer false alerts.** If a sensor briefly returns to normal, the waiting
  period starts over. Temporary acknowledgements now expire on time after
  you resume monitoring or import settings.
- **A more responsive Home Assistant.** Alert Manager does less work when
  sensors update frequently, and large alert histories open faster.
- **More reliable saves.** If Home Assistant can’t save a settings change,
  Alert Manager reports the problem and keeps your previous settings.
- **Private error details.** Shared alerts and notifications still tell you
  which automation or script failed. Administrators can find the full error
  in its Home Assistant trace.

**To update**, install Alert Manager 2.9.0 in the Home Assistant Marketplace or
HACS, restart Home Assistant, then refresh your browser or reopen the Companion App.

## 2.9.0-beta.2 — December 11, 2026

Second beta of Alert Manager 2.9.

- **Choose which automatic alerts appear on each dashboard card.** Open the
  card editor and use **Automatic rules to hide** to hide available updates or
  other categories. Monitoring and notifications continue as usual.
- **Recognize automatic alerts at a glance.** Each category has its own icon
  and default color. Available updates have a blue update icon and a lightly
  tinted tile. The card's optional icon color still takes precedence.

**To try this beta**, select `2.9.0-beta.2` in HACS, restart Home Assistant,
then refresh your browser or reopen the Companion App.

## 2.9.0-beta.1 — December 4, 2026

First beta of Alert Manager 2.9.

- **Easier to read.** Active, upcoming and acknowledged alerts have higher
  contrast.
- **Clearer confirmations.** Home Assistant dialogs show what will happen
  before you delete items, discard changes or import settings.
- **Better keyboard and screen reader support.** Selectors announce their
  labels, and closing an editor returns focus to the control that opened it.
  Escape, clicks outside the editor and swipes protect unsaved changes.

**To try this beta**, select `2.9.0-beta.1` in HACS, restart Home Assistant,
then refresh your browser or reopen the Companion App.

## 2.8.2 — December 4, 2026

- **More reliable entity exports.** The JSON download on the Coherence page now
  handles more types of entity attributes. Missing numeric results such as
  `NaN` and infinite values appear as `null` in the file.
- If an attribute still prevents the download, the error message and the Home
  Assistant log show which entity and attribute caused it. Its value stays private.

**To update**, install Alert Manager 2.8.2 in the Home Assistant Marketplace or
HACS, restart Home Assistant, then refresh your browser or reopen the Companion App.

## 2.8.1 — November 29, 2026

- **More room on your phone.** Rules, settings and entity history now open
  across the full width of the screen. Drag the handle at the top to change
  the height, or tap the × in the top left to close.
- **Device exclusions carry over in Home Assistant 2026.12.** When Home Assistant
  lists parts of a device separately, Alert Manager keeps your monitoring
  settings for those parts.
  For example, excluding a power strip also excludes its individual outlets.
- Alert Manager is now listed under monitoring in the Home Assistant Marketplace.

**To update**, install the update in the Home Assistant Marketplace or HACS,
restart Home Assistant, then refresh your browser or reopen the Companion App.

## 2.8.0 — November 23, 2026

- **Ignore an entity directly from a Coherence report.** Use the crossed-out eye
  next to an entity to hide warnings for it and refresh the report. This is
  handy for equipment you switch off for the season. To check the entity again,
  remove it from the ignored list in **Configuration → Coherence analysis**,
  save, and run a new scan.
- **Fewer false warnings.** Coherence no longer flags the target field in event
  templates as a missing entity.

**To update**, install Alert Manager 2.8.0 from HACS, restart Home Assistant,
then refresh your browser or reopen the Companion App.

## 2.7.1-dev.1 — November 20, 2026

Development prerelease.

- **Ignore seasonal entities in Coherence.** Use the crossed-out eye icon to
  ignore an entity and refresh the report. When you want to include it again,
  remove it from the ignored references in **Configuration → Coherence analysis**,
  save, and run a new scan.
- **Fewer false warnings in event templates.** Coherence skips the template
  field `event.target`.

**Update in HACS** by selecting `2.7.1-dev.1`. Restart Home Assistant after
updating, then refresh your browser or reopen the Companion App.

## 2.7.0 — November 6, 2026

- **Easier to use on mobile.** Scroll the whole page in Overview, History,
  Coherence and Custom rules. Compact headers leave more room for results.
- **Cleaner panel loading.** Alert Manager waits for translated labels before
  showing the panel, so you no longer see translation codes flash on screen.
- **A more reliable dashboard card.** The card recovers more smoothly after
  switching pages or a brief connection drop, even when there are no alerts.
- **Better support for Home Assistant 2026.11.** Alert Manager uses current
  entity names and respects your panel theme. The entity export includes child
  devices and the areas they inherit from their parent devices.
- **Fewer false warnings in Coherence.** Common template fields for dates and
  times no longer trigger missing-entity warnings.

**To update**, install Alert Manager 2.7.0 from HACS, restart Home Assistant,
then refresh your browser or reopen the Companion App.

## 2.7.0-dev.1 — November 4, 2026

First development prerelease of the 2.7 series.

- Scroll the entire page on mobile in Overview, History, Coherence and Custom
  rules. More compact headers leave additional room for results, and Coherence's
  detailed explanation can be expanded when needed.
- Open Alert Manager without briefly seeing translation identifiers. Previously
  loaded translations are reused when returning to the page.
- Improve dashboard card recovery after navigation and connection interruptions,
  reducing misleading loading or connection-lost messages.
- Improve compatibility with Home Assistant 2026.11, including current entity
  names, inherited device areas, entity exports and panel theme colors.
- Avoid false coherence warnings for template date fields such as `date.tm_hour`.

**To update:** select `2.7.0-dev.1` in HACS, update Alert Manager, restart Home
Assistant and refresh your browser or Companion App.

## 2.6.1 — October 28, 2026

- Fix saving notification exceptions that reuse labels in different combinations,
  such as `important` + `information`.

## 2.6.0 — October 28, 2026

This release makes it easier to keep your Home Assistant configuration working
when you rename or replace entities.

### Find and fix broken entity references

- **See what was renamed.** Coherence now keeps the latest 500 entity ID changes,
  grouped by entity. Expand a row to follow each rename and open the current
  entity directly. Recording starts with this feature; earlier renames cannot
  be recovered.
- **Preview replacements before saving.** Choose the old and new entities, review
  the matching references in supported automations, scripts, scenes, dashboards
  and YAML files, then select which occurrences to replace.
- **Correct known renames in fewer steps.** When a finding matches a recorded
  rename, use **Correct** for one finding or select several and confirm them
  together. **Replace** lets you choose another target where supported.
- **See the updated result.** After a successful replacement, Coherence runs a new
  scan automatically. The result explains any configuration reload or ESPHome
  installation still needed.

### Clearer checks and everyday controls

- Optionally report references to disabled entities. This setting is **off by
  default**.
- Get fewer false warnings for calendar and event templates, with faster checks
  that skip generated ESPHome cache files.
- See units such as V or °C in numeric rule summaries and check Alert Manager's
  storage usage in configuration diagnostics.
- Open Home Assistant settings directly from update notifications, with more
  consistent controls in Coherence, History and monitoring settings.

### More reliable monitoring

- Keep repeated-change detection working for custom transition and sequence rules
  even when their entities are excluded from automatic monitoring by label.
- Preserve repeated-change counters through entity renames and Home Assistant
  restarts, and improve startup and configuration replacement reliability.

Your existing rules, notification profiles and alert history are preserved.

**To update:** update Alert Manager through HACS, restart Home Assistant and refresh
your browser. Before using entity reference replacement, make a Home Assistant
backup that includes your configuration.

## 2.6.0-rc.1 — October 22, 2026

First release-candidate prerelease of the 2.6 series, including all changes from
the previous betas.

- Align History action buttons with Coherence and the other pages, including
  statistics, period selection, navigation, and history settings.

**To update:** select this release candidate in HACS, update Alert Manager,
restart Home Assistant and refresh your browser.

## 2.6.0-beta.4 — October 22, 2026

Fourth beta prerelease of the 2.6 series.

- Keep flapping detection working for custom transition and repeated sequence
  rules when their entities have labels excluded from automatic detection.
- Preserve flapping counters across entity renames, including successive renames
  and Home Assistant restarts.
- Tolerate malformed entries in stored entity rename history at startup.
- Sync replacement YAML files to disk before applying the atomic replacement,
  and recommend a Home Assistant backup before replacing entity references.

**To update:** select this beta in HACS, update Alert Manager, restart Home Assistant
and refresh your browser.

## 2.6.0-beta.3 — October 21, 2026

Third beta prerelease of the 2.6 series.

- Align the **Correct** and **Replace** buttons and source-link icons consistently
  across all Coherence rows, including rows that only have a source link.

**To update:** select this beta in HACS, update Alert Manager, restart Home Assistant
and refresh your browser.

## 2.6.0-beta.2 — October 21, 2026

Second beta prerelease of the 2.6 series.

- Group entity rename history by entity, showing its first and last recorded
  identifiers. Expand a row to see every intermediate rename and its date.
- Automatically refresh coherence findings and counts after every successful
  entity reference replacement.
- Keep source links compact and readable beside the **Replace** button.

**To update:** select this beta in HACS, update Alert Manager, restart Home Assistant
and refresh your browser.

## 2.6.0-beta.1 — October 21, 2026

First beta prerelease of the 2.6 series.

- Review the latest 500 entity renames from Coherence and open the current entity
  directly from its history.
- Preview and correct references after an entity rename. When no automatic
  correction is available, use **Replace** to choose a new entity and review
  matching references across your configuration.
- Keep the replacement dialog open while processing and display the result in
  the same window. Return to the entity fields without losing the entered IDs.
- Optionally include disabled entities in coherence checks. This option remains
  off by default. Reduce false warnings and improve scan and replacement reliability.
- Open Home Assistant settings from application update notifications.
- Show entity units in numeric rule summaries and configuration storage usage in
  diagnostics. Keep grouped dashboard alert counts in the icon badge only.
- Access pack settings from the cog beside each switch and find consistent icons
  on action buttons throughout the interface.

Existing rules, notification profiles and alert history are preserved.

**To update:** select this beta in HACS, update Alert Manager, restart Home Assistant
and refresh your browser.

## 2.6.0-dev.2 — October 21, 2026

Development prerelease of the 2.6 series.

- Optionally report coherence issues for disabled entities. This option is off by
  default and can be enabled in configuration.
- Open Home Assistant settings when tapping an application update notification.
- Keep grouped dashboard alert counts in the icon badge only, removing the
  duplicate count below the device name.
- Avoid false coherence warnings for calendar and event template references.
- Improve icon visibility on light and dark backgrounds and simplify the English
  and French READMEs, including installation and update instructions.

**To update:** select this prerelease in HACS, update Alert Manager, restart
Home Assistant and refresh your browser.

## 2.6.0-dev.1 — October 7, 2026

Development prerelease of the 2.6 series.

- Review the latest 500 entity renames from Coherence, including the old and new
  identifiers and a shortcut to the current entity.
- Preview entity reference replacements and correct supported coherence findings,
  individually or in a selection, after an entity rename.
- Show the shared entity unit in numeric rule conditions, such as **State below
  200 V**, when all selected entities use the same unit.
- View Alert Manager's data usage on disk from configuration diagnostics.
- Improve coherence scan performance and skip generated ESPHome cache files.
- Preserve Home Assistant YAML tags when replacing references, improve export
  protection and reliability, and keep the entity export button width stable.
- Update compatibility with Home Assistant 2026.10 and improve frontend cache
  refreshes and runtime reliability.

Existing rules, notification profiles and alert history are preserved.

## 2.5.2 — October 19, 2026

- Refreshed the icon and README logo for better visibility on light and dark backgrounds.
- Simplified the English and French READMEs, with clearer installation and update instructions.

**To update:** update Alert Manager through HACS, restart Home Assistant and refresh your browser.

## 2.5.1 — October 19, 2026

- Fixed missing images and broken documentation links on the HACS page.
- Updated installation instructions: find Alert Manager directly in HACS.

**To update:** update Alert Manager through HACS, then restart Home Assistant.

## 2.5.0 — September 30, 2026

### Customize your dashboard alerts

Personalize the appearance of your alert tiles, including colors, rounded corners,
icons and text. A ready-to-use Bubble-style example is included in the documentation,
with no additional card installation required.

### Export your Home Assistant entities

The Coherence page now includes an **Export entities (JSON)** button.

Download a snapshot of all your entities, grouped by device, including their
integrations, latest known values and attributes. Disabled and hidden entities are
included and clearly identified, even when they are absent from your dashboards.

### More accurate coherence checks

Bubble Card module files are now excluded from coherence scans, preventing false
warnings caused by example entity references. Your dashboards remain checked.

Your existing rules, notification profiles and alert history are preserved.

## 2.4.0 — September 22, 2026

Stable release of the 2.4 series, including sequence rules, enhanced alert timelines,
informational notifications, pack exceptions and rule filters.
The English/French documentation and screenshots reflect the 2.4 features.

### Rule editor and notifications

- Filter custom rules by status, rule labels, integration, device, domain and area.
  Entity filters use only the configured target entities, excluding Jinja and message
  references. Entity areas take precedence over device areas. Multiple selections
  within a filter match any selected value; different filters combine.

- Add an informational notification switch to label-based notification exceptions,
  including their collapsed summaries and YAML. Neutral notifications use a blue
  information icon and a neutral title while preserving custom event messages.
  Keep standard and neutral batches separate, including reminders, without
  changing delivery policies or timeline event types.

- Use notification icon backgrounds matching the event: red for activation, green
  for resolution, orange for reminders, and blue for combined activation/resolution.
- Show entity units in sequence step summaries and leave the rule table's global
  duration empty for sequences.
- Default new transition and sequence rules to one-second timed resolution while
  preserving existing configured delays.
- Identify the invalid duration field and sequence step in validation errors.

### Reliability fixes

- Filter migrated pack exclusions and legacy delay exceptions by supported target
  kind and entity domain, including flapping source-pack exceptions. Clean already
  migrated configurations on load and retain potentially valid absent targets.

- Preserve notifications for alerts that resolve before batch delivery. Activation-only
  profiles retain the original message; profiles requesting activation and recovery
  receive one combined message at the original deadline, recorded once in the timeline
  and persisted history. Automatic transition/sequence expiry remains activation-only.

- Avoid rebuilding unchanged public alert snapshots while preserving pending
  visibility deadlines and explicit invalidation on alert changes.
- Clean template dependencies when alert and rule lifecycles end, avoiding
  unnecessary reevaluations.
- Simplify entity evaluation by extracting record updates and removals while
  preserving persistence, notification and history behavior.

- Finish shared coherence scans against the current integration instance after
  a reload, including shutdown while reconciliation waits for its mutation lock.
- Publish Home Assistant lifecycle events only after configuration commits;
  failed transactions no longer trigger automations for rolled-back alerts.
- Track the allowed coherence sensor as a Jinja dependency so conditions and
  live messages react without waiting for their own source entity to change.
- Compare elapsed instants across daylight-saving changes for Jinja throttling,
  notification accounting, acknowledgement expiry and rename collision selection.
- Serialize history clearing and retention changes with late notification writes
  so removed occurrences cannot reappear after reload.
- Apply explicit message edits consistently through individual rule updates and
  full YAML imports, including messages normally frozen at activation.
- Persist long-lived pending alerts after five elapsed minutes across daylight-saving
  changes, avoiding premature writes in spring and repeated overdue callbacks in autumn.
- Recognize the coherence sensor by its immutable registry identity so custom rules
  and Jinja references remain valid after a rename and survive integration reloads.
- Reconcile incompatible rule runtime state consistently after edits and full YAML
  imports: discard obsolete transition deadlines, removed or disabled instances,
  and variation references whose attribute or template changed.
- Measure temporary acknowledgements and resumed pending deadlines in elapsed time
  across daylight-saving changes, including subsequent delay edits.
- Resolve Alert Manager's entity IDs through the Home Assistant registry so renamed
  sensors and switches keep the dashboard, panel and monitoring action working.
- Count execution errors confirmed by delayed trace rechecks toward flapping.
- Allow testing sequences with every step disabled and reevaluating a pending
  sequence during its first hold.
- Enrich restored rule metadata with one indexed lookup per record.
- Gate release publication on CI for the exact tagged commit and require committed
  frontend bundles to be reproducible; CI no longer pushes a separate build commit.

- Deliver recovery notifications for transitions and sequences resolved by state
  or condition; automatic expiration remains silent.
- Preserve pending countdowns when YAML imports pause or resume monitoring,
  using the same runtime cleanup and rollback behavior as the monitoring switch.
- Measure transition and sequence durations in elapsed time across daylight-saving
  changes, including an outgoing state event arriving before a hold timer.
- Preserve variation baselines and alert continuity when an entity is renamed.
- Index restored alerts by entity during startup reconciliation to avoid repeated
  full scans that block the Home Assistant event loop on large installations.
- Apply label edits immediately to in-progress sequences without resetting their
  completed steps or hold timers.

- Reuse the observation completing a sequence to start the next cycle when it
  also matches the first step, keeping the previous occurrence evidence separate
  and starting new hold timers from that observation.

- Discard a pending sequence as soon as a bounded step exceeds its allowed hold,
  using a deadline timer even when its value never changes. Clear all completed
  steps silently and preserve the inclusive upper bound for between durations.

- Initialize sequence observations from the current value after startup reconciliation,
  including entities first discovered later, without counting downtime or replaying
  restored active alerts. Show step countdowns inline after the observed value.

- Always show the complete timeline in pending, active and historical alert details,
  without expanding a panel or limiting the displayed events; use the dialog scroll.

- Use Home Assistant’s native user badge beside timeline timestamps: person photo
  when linked, initials otherwise, with the name accessible as a tooltip. Retain
  authenticated user ids for future events; never guess identities in older history.

- Replace timeline actor names with accessible icons beside timestamps; identify
  automation/script service origins when Home Assistant provides them and retain
  them through restarts and resolution. Unknown origins remain unlabelled.
- Show only the time for today throughout the interface, including timeline
  occurrences, tables, backups and coherence; retain full dates on other days.

- Show in-progress sequence holds from the first step, with mode-aware countdowns
  for minimum, maximum and bounded durations and an indication when a limit is exceeded.

- Round displayed durations to whole seconds, including sequence evidence,
  avoiding fractional-second artifacts and handling minute/hour boundaries.

- Clarify alert details: move the history link into the entity information card,
  show trigger values below detection and sequence values below step headings,
  show transition departure/arrival values, resolution reasons and the total
  duration in the timeline heading; hide redundant transition markers and order
  simultaneous events. Keep recorded units beside timeline values and use only
  the dialog scroll, with a neutral timeline heading.
  Place pending countdowns in the heading and future expiration/acknowledgement
  deadlines beneath their lifecycle events, without a separate footer or redundant
  sequence detection/progress entries.

- Show sequence evidence immediately when opening active or historical alerts,
  and prevent delayed history responses from restoring stale pending details.

- Keep sequence details visible for active and historical alerts, with an explicit
  message when an older alert has no recorded steps. Present recorded starting
  values and timestamps as a compact timeline; hide expanded editor summaries
  and keep step headers on the normal card background.

- Restore the editable expiration duration when switching transition resolution
  modes, retaining its value across repeated changes.

- Remove unknown stored configuration fields during startup while preserving valid
  notification profiles, rules and pack settings; pack saves remain available.
- Prevent duplicate action icons when opening rule editors from alert details or
  refreshing other configuration surfaces.

### Major changes

- Retain the ten latest acknowledgement and unacknowledgement actions in each
  alert timeline, including automatic expiry. Preserve timestamps and actors across
  restarts and resolution, discard the oldest event at the limit, and roll back
  the timeline when persistence fails.

- All alert details share one always-visible chronological timeline with colored event
  markers, lifecycle dates, sequence steps and instability occurrences. Start and
  resolution notifications retain send times and profile names; reminders display
  a total and profiles without timestamps. The timeline remains visible during refreshes.

- Custom transition rules support ordered multi-step sequences with continuous hold
  durations, independent progress per entity, an optional overall timeout, and a
  compact step editor with collapsible summaries, per-step activation, drag-and-drop
  ordering, YAML and rule-tester support. Disabled steps are skipped, including for
  final-step resolution. Alert details retain step timestamps and observed values
  in an expandable section, including resolved history. Sequences appear in pending
  alerts after the first completed step, with progress instead of an activation
  countdown; abandoned or expired progress disappears without history or resolution
  notifications.
- Transitions and sequences can resolve after a duration, when the arrival value or
  final step no longer matches, or using a separate numeric/text comparison on the
  same entity and attribute. Unknown/unavailable values preserve active alerts.

- Custom transition rules can resolve after a duration or remain active until a known
  value leaves the arrival state, for both state and attribute transitions.

- Dashboard cards support separate mobile limits, deterministic sorting, multiple label
  inclusions/exclusions, optional alert age and optional device grouping.

- Reworked automatic monitoring around autonomous packs with explicit defaults,
  compact visual/YAML configuration and per-device/per-entity exceptions. Global label
  exclusions remain available, while previous direct exclusions are represented as disabled
  pack exceptions without changing existing monitoring behavior.
- Simplified Configuration with shared General settings, contextual access from automatic
  alerts, inherited pack/device values and independent page/drawer saves so incomplete drafts
  do not interfere with unrelated configuration changes.
- Simplified notification exceptions while preserving routing precedence and existing values,
  and added native Companion notification icons for new alerts, reminders and recoveries.
- Alert details display current Home Assistant labels; resolved history preserves labels,
  names, colors and icons as they were at resolution.
- Deleting a custom rule resolves its active alerts without sending recovery notifications,
  including already queued batches.
- Improved configuration and runtime compatibility: alert identities, acknowledgements,
  history and occurrence evidence are preserved across compatible edits/imports; disabling
  monitoring cancels affected timers and notifications without false recoveries; configuration
  exports now retain rule IDs using format version 2.

## 2.3.0 — September 14, 2026

### Major changes

- Added a native Alert Manager dashboard card with compact device grouping, label filtering
  and direct navigation to alert details or the filtered Overview. The card preserves known
  alerts while refreshing, handles startup with a compact status indicator and uses a
  responsive one-alert-per-row layout on narrow mobile screens.
- Added transition alerts for short-lived state or attribute changes, with optional automatic
  resolution and no pending phase.
- Added History insights for 7- and 30-day periods, including recurrence, affected entities and
  devices, cumulative alert duration, packs, custom rules and associated notification profiles.
- Added lightweight in-memory 24-hour runtime statistics for Alert Manager activity and
  performance diagnostics.
- Added YAML editing for notification profiles and configuration sections while preserving the
  visual editors.
- Extended coherence analysis to Alert Manager custom rules and static ZHA device references,
  with an optional persistent alert while coherence issues remain.
- Added read-only access for non-administrators to the dashboard card, Overview, History and
  alert details. Configuration and all actions remain administrator-only.
- Redesigned alert details for a more compact desktop/mobile presentation, clearer timeline,
  retained flapping occurrences, direct History access and separate activation, reminder and
  resolution notification information.
- Simplified custom-rule operations by using the optional Attribute field to determine whether
  an operation targets the entity state or an attribute. Existing rules and active alerts are
  migrated automatically.

### Compatibility

- Removed the obsolete `sensor.alert_manager_device_main_active` sensor and
  `alert_manager_device_alert_started` event. Automations using them must migrate to built-in
  notification profiles or per-alert events.

## 2.2.0 — September 8, 2026

### Major changes

- Added notification profiles with multiple notify targets, batching, reminders and separate
  handling for new alerts and resolutions.
- Added configurable notification routing and exceptions using packs, custom rules and Home
  Assistant labels, with notification delivery information available in alert details.
- Added flapping / instability detection with configurable occurrence windows and recovery
  delay.
- Added a dry-run tester for custom rules and Home Assistant labels on custom rules.
- Added temporary alert acknowledgement, manual alert re-evaluation and bulk deletion from
  History.
- Consolidated automatic monitoring into Configuration and aligned duration controls and major
  configuration interactions with native Home Assistant components.
- Improved startup reconciliation, concurrent history archival and Jinja evaluation recovery.
- Reduced storage writes, unnecessary full evaluations and frontend refreshes, and moved YAML
  backup work off the Home Assistant event loop.

## 2.1.x — September 2026

### Major changes

- Added monitoring of automation and script execution failures using Home Assistant execution
  information rather than polling.
- Expanded custom-rule capabilities with additional value, variation, transition and time-based
  conditions while preserving existing rules and alert identifiers.
- Added configuration safety with automatic valid backups, manual restore support and user
  notification when configuration cannot be loaded safely.
- Added stronger startup stabilization and restoration handling so pending and restored alerts
  are reconciled after Home Assistant startup without creating unnecessary false alerts.
- Added runtime guardrails and indexing to keep rule evaluation bounded as configurations grow.
- Improved coherence analysis and configuration validation while keeping scans explicit and
  avoiding continuous global polling.

## 1.8.0 — August 28, 2026

### Major changes

- Hardened permissions and input validation following a security review.
- Optimized the state-change and snapshot hot paths to reduce work performed for each Home
  Assistant event.
- Serialized concurrent configuration mutations and strengthened runtime consistency.
- Simplified the internal runtime architecture without changing the alert lifecycle or existing
  configuration behavior.

## 1.7.x — August 26–27, 2026

### Major changes

- Reworked Overview and History around native Home Assistant data tables with search, filters,
  sorting, grouping, configurable columns and bulk selection.
- Added a responsive compact mobile presentation while keeping the desktop interface close to
  Home Assistant's native design.
- Expanded custom rules with optional Jinja conditions and Jinja messages using Home Assistant's
  template environment.
- Added per-device battery thresholds and richer automatic-pack configuration.
- Improved rule editing with native Home Assistant selectors and preserved user table
  preferences.
- Reduced unnecessary frontend rerenders and kept pending countdown updates targeted instead of
  refreshing complete tables.

## 1.6.x — August 26, 2026

### Major changes

- Added persistent alert History with resolved-alert metadata and configurable retention.
- Added the History page with filtering, alert details and maintenance actions.
- Preserved resolved alert information across Home Assistant restarts.

## 1.5.x — August 25–26, 2026

### Major changes

- Added the custom-rule foundation with persistent rules, runtime evaluation and WebSocket
  management.
- Added visual and YAML editing for custom rules.
- Added the dedicated Alert Manager service device and separated monitoring control from
  read-only alert diagnostics.
- Improved pause/resume behavior so pending alert timers remain consistent when monitoring is
  disabled or Home Assistant restarts.
- Added stricter validation preventing Alert Manager's own entities from being used as custom
  rule sources.
