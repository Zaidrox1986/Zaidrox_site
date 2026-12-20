# HUMANITY — Le pouls de la vie humaine

Application web statique (Three.js) qui visualise la démographie mondiale à partir de
données officielles : **ONU — World Population Prospects 2024** (source principale),
**Banque mondiale** (contrôle croisé) et **Natural Earth** (villes et limites des pays,
domaine public).

Aucune donnée n'est inventée : une valeur manquante reste `null` et s'affiche
« Non disponible ». Les compteurs qui défilent et les points lumineux sur le globe sont
des **estimations extrapolées / illustratives**, explicitement étiquetées comme telles
dans l'interface.

---

## 1. Contenu du projet

| Fichier / dossier | Rôle |
|---|---|
| `index.html` | Page unique (interface bilingue FR/EN) |
| `style.css` | Styles (panneaux vitrés, responsive desktop/mobile) |
| `earth.js` | Scène Three.js : Terre, nuages, atmosphère, points naissances/décès, sélection pays |
| `statistics.js` | Chargement des JSON, recherche pays, picking géographique, extrapolation |
| `i18n.js` | Dictionnaire français / anglais |
| `script.js` | Orchestration de l'interface (compteurs, panneaux, recherche, modale Sources) |
| `scripts/build-data.mjs` | Pipeline de données (Node.js 18+, zéro dépendance npm) |
| `data/*.json` | Données publiées, générées automatiquement (ne pas éditer à la main) |
| `textures/` | Textures de la Terre (jour, nuit, nuages, spéculaire) |
| `.github/workflows/update-data.yml` | Workflow GitHub Actions de mise à jour automatique |

### Années de référence

- **2023** : dernière année d'**estimation** de l'ONU (WPP 2024, variante médiane). C'est
  l'année utilisée pour les compteurs mondiaux, les points sur le globe et la première
  colonne du panneau pays.
- **2025** : **projection** ONU (deuxième colonne du panneau pays, clairement badgée
  « Projection »).
- Les données Banque mondiale ont leurs propres années de référence, affichées à côté de
  chaque valeur (population généralement 2025, taux 2024).

### Calculs affichés

- **Solde naturel** = naissances − décès (hors migrations).
- **Compteurs « depuis l'ouverture de cette page »** : extrapolation linéaire des
  moyennes annuelles 2023 de l'ONU (valeur annuelle ÷ 31 557 600 secondes). Ce ne sont
  **pas** des événements enregistrés en direct.
- **Points bleus (naissances) / orange (décès)** : chaque point représente une fraction
  des naissances (ou décès) annuelles d'un pays, répartie de façon déterministe autour
  de ses villes Natural Earth, proportionnellement à leur population. Répartition
  **illustrative** : aucun événement réel n'est localisé.

---

## 2. Utilisation locale

Prérequis : Node.js 18 ou plus (testé avec Node 22/26), aucun `npm install` nécessaire.

```powershell
# Régénérer les données (mise à jour incrémentale : ne télécharge que si nouveau contenu)
node scripts/build-data.mjs

# Forcer un retéléchargement complet de toutes les sources
node scripts/build-data.mjs --force

# Servir le site localement (les fichiers data/ doivent être servis en HTTP)
python -m http.server 8000
# puis ouvrir http://localhost:8000/
```

> Le site ne fait aucun appel à l'ONU ni à la Banque mondiale dans le navigateur : il lit
> uniquement les fichiers statiques de `data/`. C'est ce qui le rend compatible avec
> GitHub Pages (pas de serveur payant, pas de clé d'API).

### Options du script

| Option | Effet |
|---|---|
| `--force` (ou variable `FORCE_UPDATE=1`) | Ignore les ETag en cache et retélécharge toutes les sources. Les fichiers ne sont réécrits que si le contenu a changé. |
| `GITHUB_STEP_SUMMARY` | Si la variable est définie (cas GitHub Actions), le script y ajoute un rapport lisible (tableau des sources, avertissements). |

### Comportement en cas d'incident

| Situation | Résultat |
|---|---|
| Rien n'a changé (ETag identique / HTTP 304 / contenu identique) | Aucun fichier n'est écrit ; le script affiche « nothing written, nothing to publish » et se termine avec le code 0. |
| Une source est injoignable (réseau, HTTP 5xx, timeout) | Les données précédemment publiées sont conservées ; un avertissement figure dans le journal et dans le résumé du run ; code 0. |
| Données téléchargées invalides pour la révision WPP en cours | Erreur fatale, code de sortie 1, **aucun fichier existant n'est modifié** ; le workflow échoue sans rien publier. |
| Nouvelle révision WPP annoncée mais CSV pas encore disponible ou invalide | L'ancienne révision reste publiée, avec un avertissement. La nouvelle révision est adoptée automatiquement dès que son CSV est téléchargeable et valide. |
| Nouvelle version valide détectée | Les fichiers concernés sont d'abord écrits dans des fichiers temporaires puis renommés (remplacement atomique), `generatedAt` et `contentHash` sont mis à jour. |

### Détection des nouvelles versions

- **ONU WPP** : `https://population.un.org/dataportalapi/api/v1/sources` (liste des
  révisions, sans authentification) pour repérer une révision plus récente que 2024 ;
  puis requête conditionnelle `If-None-Match` (ETag) sur le CSV officiel.
- **Banque mondiale** : interrogation de l'API Open Data à chaque passage, puis
  comparaison du contenu stable (`stableStringify`) avec `data/worldbank.json`.
- **Natural Earth** : requête conditionnelle `If-None-Match` sur les GeoJSON, puis
  comparaison SHA-256 après transformation.
- `data/source-state.json` mémorise les ETag, dates et empreintes de la dernière version
  publiée. `data/demographics.json` contient `meta.contentHash`, utilisé par le site pour
  éviter les problèmes de cache (`?v=…`).

---

## 3. Automatisation GitHub Actions

Le workflow `.github/workflows/update-data.yml` enchaîne automatiquement :

1. **Vérification** des sources officielles (ONU, Banque mondiale, Natural Earth).
2. **Téléchargement uniquement si une nouvelle version existe** (ETag / 304 / contenu).
3. **Génération** des JSON dans `data/` par `scripts/build-data.mjs`.
4. **Validation** de chaque source et vérification finale des fichiers générés.
5. **Conservation des anciennes données** si une source échoue ou renvoie un contenu
   invalide (voir tableau ci-dessus).
6. **Publication automatique** : commit et push sur la branche par défaut, uniquement si
   `data/` a réellement changé.
7. **Affichage de la date de dernière mise à jour** : `generatedAt` n'est modifié que
   lorsqu'une nouvelle version est publiée ; le pied de page de HUMANITY affiche cette
   date (« Dernière mise à jour des données ») ainsi que la modale « Sources & méthode ».

### 3.1 Activer le système (première mise en place)

Le dossier local n'est pas encore un dépôt Git. Étapes à faire une seule fois :

```powershell
# Depuis le dossier HUMANITY
git init -b main
git add .
git commit -m "HUMANITY V2 - données ONU, Banque mondiale, Natural Earth"
git remote add origin https://github.com/<votre-compte>/<votre-depot>.git
git push -u origin main
```

1. **Créer le dépôt** sur GitHub (public ou privé) sans README initial, puis pousser le
   code ci-dessus.
2. **Autoriser le workflow à écrire** : `Settings` → `Actions` → `General` →
   `Workflow permissions` → sélectionner **Read and write permissions** → `Save`.
   (Le workflow déclare déjà `permissions: contents: write` ; ce réglage du dépôt est
   nécessaire s'il est restreint par défaut. Sans lui, l'étape de push échoue avec une
   erreur 403.)
3. **Vérifier que les Actions sont activées** : onglet `Actions`, cliquer sur
   « I understand my workflows, go ahead and enable them » si GitHub le propose.
4. **Activer GitHub Pages** : `Settings` → `Pages` → `Build and deployment` →
   Source : **Deploy from a branch** → Branch : `main`, dossier `/ (root)` → `Save`.
   Le site est publié sous `https://<votre-compte>.github.io/<votre-depot>/` après une
   ou deux minutes.
5. **Tester manuellement** : onglet `Actions` → workflow
   **« Update demographic data »** → `Run workflow` → branche `main` → `Run workflow`.
   Sans cocher l'option, le run vérifie les sources de façon incrémentale ; en cochant
   **« Force a full re-download of every source »**, il retélécharge tout.

### 3.2 Utilisation courante

- **Automatique** : le workflow se lance chaque **lundi à 05:17 UTC** (cron
  `17 5 * * 1`). GitHub peut retarder légèrement les tâches planifiées aux heures de
  pointe ; l'heure exacte n'est pas garantie.
- **Manuel** : `Actions` → « Update demographic data » → `Run workflow`. Utile pour
  vérifier tout de suite après une publication de l'ONU ou de la Banque mondiale.
- **Suivi** : chaque run affiche un résumé (statut par source, pays, avertissements)
  directement dans l'onglet `Actions`, onglet *Summary* du run.
- **Publication** : si une nouvelle version a été validée, le bot
  `github-actions[bot]` crée un commit `data: update demographic data (AAAA-MM-JJ)` et le
  pousse sur la branche par défaut. GitHub Pages republie alors le site, et la date de
  dernière mise à jour change dans le pied de page de HUMANITY.
- **Rien de nouveau** : le run se termine en vert avec « No data change detected -
  nothing to commit, nothing to publish », aucun commit n'est créé.
- **Échec** : le run apparaît en rouge, aucun commit n'est créé, les dernières données
  valides restent en ligne. Le résumé du run indique la cause.

### 3.3 Points d'attention

- **Workflows planifiés désactivés après 60 jours d'inactivité** : GitHub suspend
  automatiquement les workflows `schedule` d'un dépôt sans aucun commit pendant
  60 jours (un e-mail est envoyé). Pour réactiver : `Actions` → sélectionner le workflow
  → `…` → `Enable workflow` (ou faire un commit / un lancement manuel). Les données
  ONU n'étant publiées qu'environ une fois par an, un lancement manuel de temps en temps
  suffit à entretenir le dépôt.
- **Aucune clé secrète ni configuration supplémentaire** : le `GITHUB_TOKEN` fourni
  automatiquement par Actions suffit (`permissions: contents: write`).
- **Branches protégées** : si la branche par défaut interdit les push directs, le bot ne
  pourra pas publier ; autoriser `github-actions[bot]` (ou désactiver la protection pour
  ce dépôt).
- **Coût** : uniquement des minutes GitHub Actions standard (quelques dizaines de
  secondes à vide, environ une minute lors d'un téléchargement complet) ; GitHub Pages
  est gratuit pour les dépôts publics.
- **Sécurité / fiabilité** : le workflow ne s'exécute que sur la branche par défaut, une
  seule instance à la fois (`concurrency`), et ne publie qu'après validation complète.

---

## 4. Sources et licences

- **ONU — World Population Prospects 2024**, variante médiane, Division de la population
  du Département des affaires économiques et sociales.
  Page : <https://population.un.org/wpp/> — fichier CSV officiel
  `WPP2024_Demographic_Indicators_Medium.csv.gz`.
- **Banque mondiale — Open Data API** : `SP.POP.TOTL` (population totale),
  `SP.DYN.CBRT.IN` (taux brut de natalité), `SP.DYN.CDRT.IN` (taux brut de mortalité).
  <https://data.worldbank.org/> — la Banque mondiale ne publie pas de nombres annuels de
  naissances ni de décès ; elle sert de contrôle croisé avec ses propres années.
- **Natural Earth** (domaine public) : `ne_10m_populated_places_simple` (villes) et
  `ne_50m_admin_0_countries` (limites des pays). <https://www.naturalearthdata.com/>
- **Three.js r128** chargé depuis cdnjs.

Les données ONU sont des estimations et projections modélisées à partir de recensements,
registres et enquêtes : ce ne sont pas des comptages exhaustifs, et la variante médiane
est un scénario parmi d'autres. Les populations des villes Natural Earth sont
approximatives et datées ; la répartition des points sur-représente donc les zones
urbaines connues. Quelques micro-territoires sans ville référencée ne reçoivent aucun
point et quelques entités sans polygone 1:50m sont accessibles uniquement par la
recherche.
