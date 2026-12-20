/**
 * i18n.js - Bilingual FR/EN dictionary and tiny translation helper.
 * All user-facing strings of the V2 interface live here.
 */

const I18N = {
  fr: {
    'doc.title': 'HUMANITY — Le pouls de la vie humaine',
    'slogan': 'LE POULS DE LA VIE HUMAINE',
    'lang.aria': 'Choisir la langue',
    'music.toggle': 'Activer ou désactiver la musique d\'ambiance',

    'world.title': 'Le pouls du monde',
    'world.badge': 'Estimation ONU {year}',
    'world.population': 'Population mondiale',
    'world.birthsYear': 'Naissances / an',
    'world.deathsYear': 'Décès / an',
    'world.naturalChange': 'Solde naturel / an',
    'world.sinceOpen': "Depuis l'ouverture de cette page",
    'world.birthsSince': 'Naissances estimées',
    'world.deathsSince': 'Décès estimés',
    'world.rate': 'Rythme extrapolé : {births} naissances/s · {deaths} décès/s',
    'world.disclaimer': "Estimations extrapolées à partir des moyennes annuelles {year} de l'ONU — pas des événements enregistrés en direct.",
    'world.tooltip': 'Population au 1er juillet {year}. Solde naturel = naissances − décès (hors migrations). Varie selon la variante de projection.',
    'world.loading': 'Chargement des données…',
    'world.error': 'Données démographiques indisponibles.',
    'world.errorHint': 'Les fichiers de données n\'ont pas pu être chargés. Réessayez plus tard.',

    'legend.title': 'Points lumineux',
    'legend.births': 'Naissances estimées',
    'legend.deaths': 'Décès estimés',
    'legend.perDot': '≈ {n} / an',
    'legend.note': 'Chaque point représente une part des naissances (ou décès) annuelles du pays, répartie autour de ses villes (Natural Earth). Répartition illustrative : aucun événement réel n\'est localisé.',
    'legend.coverage': 'Couvre {pb} % des naissances et {pd} % des décès mondiaux estimés pour {year}.',
    'legend.hideBirths': 'Afficher ou masquer les points de naissances',
    'legend.hideDeaths': 'Afficher ou masquer les points de décès',

    'search.placeholder': 'Rechercher un pays…',
    'search.aria': 'Rechercher un pays',
    'search.noResults': 'Aucun pays trouvé',
    'search.hint': 'Cliquez sur un pays du globe ou recherchez-le.',
    'search.clear': 'Effacer la recherche',
    'search.results': 'Résultats de recherche',

    'panel.close': 'Fermer le panneau',
    'panel.unTitle': 'Nations unies — World Population Prospects {rev}',
    'panel.estimate': 'Estimation',
    'panel.projection': 'Projection',
    'panel.population': 'Population',
    'panel.births': 'Naissances / an',
    'panel.deaths': 'Décès / an',
    'panel.cbr': 'Taux de natalité (‰)',
    'panel.cdr': 'Taux de mortalité (‰)',
    'panel.naturalChange': 'Solde naturel / an',
    'panel.wbTitle': 'Contrôle croisé — Banque mondiale',
    'panel.wbPopulation': 'Population',
    'panel.wbBirthRate': 'Taux de natalité (‰)',
    'panel.wbDeathRate': 'Taux de mortalité (‰)',
    'panel.wbUnavailable': 'Aucune donnée Banque mondiale pour ce territoire.',
    'panel.wbNote': 'Données Banque mondiale (source mise à jour le {date}). Années variables selon les indicateurs ; la Banque mondiale ne publie pas de nombres annuels de naissances ou de décès.',
    'panel.note': 'Estimations ONU jusqu\'en {estimateYear} incluse ; projections (variante médiane) à partir de {projectionStart}. Solde naturel = naissances − décès, hors migrations.',
    'panel.updated': 'Données mises à jour le {date}.',
    'panel.noData': 'Aucune donnée démographique disponible pour ce territoire dans WPP {rev}.',
    'panel.outsideMap': 'Ce territoire n\'est pas couvert par le fond de carte : sélectionnez-le par la recherche.',
    'panel.wbSourceDate': 'source : {date}',

    'common.unavailable': 'Non disponible',
    'common.loading': 'Chargement…',
    'common.peopleUnit': 'hab.',

    'footer.motto': 'Every birth. Every death. One planet.',
    'footer.updated': 'Dernière mise à jour des données :',
    'footer.sources': 'Sources & méthode',

    'sources.title': 'Sources & méthode',
    'sources.close': 'Fermer',
    'sources.dataTitle': 'Données',
    'sources.methodTitle': 'Comment les chiffres sont produits',
    'sources.limitsTitle': 'Limites',
    'sources.updated': 'Dernière mise à jour des données : {date}.',
    'sources.wppItem': '<strong>ONU — World Population Prospects {rev}</strong> (variante médiane). Estimations 1950–{estimateYear}, projections {projectionStart}–2100. Fichier CSV officiel daté du {fileDate} ; récupéré le {retrieved}.',
    'sources.wbItem': '<strong>Banque mondiale — API Open Data</strong> : population totale (SP.POP.TOTL), taux de natalité (SP.DYN.CBRT.IN) et taux de mortalité (SP.DYN.CDRT.IN). Source mise à jour le {lastUpdated} ; récupérée le {retrieved}.',
    'sources.neItem': '<strong>Natural Earth</strong> (domaine public) : villes peuplées 1:10m et limites des pays 1:50m ; récupérées le {retrieved}.',
    'sources.method1': 'Les compteurs du monde utilisent l\'année {year}, dernière année d\'estimation de l\'ONU. La population, les naissances et les décès annuels sont des valeurs publiées ; le solde naturel est calculé comme naissances − décès.',
    'sources.method2': 'Les compteurs qui défilent sont une extrapolation linéaire de ces moyennes annuelles (valeur annuelle ÷ 31 557 600 secondes). Ce ne sont pas des événements enregistrés en direct.',
    'sources.method3': 'Chaque point bleu (naissance) ou orange (décès) représente une fraction des naissances ou décès annuels d\'un pays, placée au hasard autour des villes de ce pays proportionnellement à leur population. C\'est une répartition illustrative : aucun événement réel n\'est localisé.',
    'sources.limit1': 'Les données ONU sont des estimations et projections modélisées à partir de recensements, registres et enquêtes ; ce ne sont pas des comptages exhaustifs. La variante médiane est un scénario parmi d\'autres.',
    'sources.limit2': 'La Banque mondiale ne fournit pas de nombres annuels de naissances ou de décès et n\'a pas de données pour certains territoires (Taïwan, petites îles). Elle sert de contrôle croisé, avec ses propres années de référence.',
    'sources.limit3': 'Les populations des villes Natural Earth sont approximatives et datées ; la répartition des points sur-représente donc les zones urbaines connues. Quelques micro-territoires n\'ont pas de ville référencée et ne reçoivent aucun point.',
    'sources.limit4': 'Une fois la page chargée, aucune requête n\'est envoyée à l\'ONU ni à la Banque mondiale : le site lit des fichiers JSON statiques régénérés par un workflow GitHub Actions planifié. En cas d\'échec de mise à jour, les dernières données valides restent publiées.'
  },

  en: {
    'doc.title': 'HUMANITY — The pulse of human life',
    'slogan': 'THE PULSE OF HUMAN LIFE',
    'lang.aria': 'Choose language',
    'music.toggle': 'Turn ambient music on or off',

    'world.title': 'The pulse of the world',
    'world.badge': 'UN estimate {year}',
    'world.population': 'World population',
    'world.birthsYear': 'Births / year',
    'world.deathsYear': 'Deaths / year',
    'world.naturalChange': 'Natural change / year',
    'world.sinceOpen': 'Since this page was opened',
    'world.birthsSince': 'Estimated births',
    'world.deathsSince': 'Estimated deaths',
    'world.rate': 'Extrapolated pace: {births} births/s · {deaths} deaths/s',
    'world.disclaimer': 'Estimates extrapolated from UN annual averages for {year} — not live-recorded events.',
    'world.tooltip': 'Population as of 1 July {year}. Natural change = births − deaths (excluding migration). Varies with the projection variant.',
    'world.loading': 'Loading data…',
    'world.error': 'Demographic data unavailable.',
    'world.errorHint': 'The data files could not be loaded. Please try again later.',

    'legend.title': 'Glowing dots',
    'legend.births': 'Estimated births',
    'legend.deaths': 'Estimated deaths',
    'legend.perDot': '≈ {n} / year',
    'legend.note': 'Each dot represents a share of a country\'s annual births (or deaths), scattered around its cities (Natural Earth). Illustrative distribution: no real event is located.',
    'legend.coverage': 'Covers {pb}% of world births and {pd}% of world deaths estimated for {year}.',
    'legend.hideBirths': 'Show or hide birth dots',
    'legend.hideDeaths': 'Show or hide death dots',

    'search.placeholder': 'Search a country…',
    'search.aria': 'Search a country',
    'search.noResults': 'No country found',
    'search.hint': 'Click a country on the globe or search for it.',
    'search.clear': 'Clear search',
    'search.results': 'Search results',

    'panel.close': 'Close panel',
    'panel.unTitle': 'United Nations — World Population Prospects {rev}',
    'panel.estimate': 'Estimate',
    'panel.projection': 'Projection',
    'panel.population': 'Population',
    'panel.births': 'Births / year',
    'panel.deaths': 'Deaths / year',
    'panel.cbr': 'Birth rate (per 1,000)',
    'panel.cdr': 'Death rate (per 1,000)',
    'panel.naturalChange': 'Natural change / year',
    'panel.wbTitle': 'Cross-check — World Bank',
    'panel.wbPopulation': 'Population',
    'panel.wbBirthRate': 'Birth rate (per 1,000)',
    'panel.wbDeathRate': 'Death rate (per 1,000)',
    'panel.wbUnavailable': 'No World Bank data for this territory.',
    'panel.wbNote': 'World Bank data (source last updated on {date}). Years vary by indicator; the World Bank does not publish annual counts of births or deaths.',
    'panel.note': 'UN estimates up to and including {estimateYear}; projections (medium variant) from {projectionStart}. Natural change = births − deaths, excluding migration.',
    'panel.updated': 'Data last updated on {date}.',
    'panel.noData': 'No demographic data available for this territory in WPP {rev}.',
    'panel.outsideMap': 'This territory is not covered by the base map: pick it through the search.',
    'panel.wbSourceDate': 'source: {date}',

    'common.unavailable': 'Not available',
    'common.loading': 'Loading…',
    'common.peopleUnit': 'people',

    'footer.motto': 'Every birth. Every death. One planet.',
    'footer.updated': 'Data last updated:',
    'footer.sources': 'Sources & method',

    'sources.title': 'Sources & method',
    'sources.close': 'Close',
    'sources.dataTitle': 'Data',
    'sources.methodTitle': 'How the figures are produced',
    'sources.limitsTitle': 'Limitations',
    'sources.updated': 'Data last updated on {date}.',
    'sources.wppItem': '<strong>UN — World Population Prospects {rev}</strong> (medium variant). Estimates 1950–{estimateYear}, projections {projectionStart}–2100. Official CSV file dated {fileDate}; retrieved on {retrieved}.',
    'sources.wbItem': '<strong>World Bank — Open Data API</strong>: total population (SP.POP.TOTL), crude birth rate (SP.DYN.CBRT.IN) and crude death rate (SP.DYN.CDRT.IN). Source last updated on {lastUpdated}; retrieved on {retrieved}.',
    'sources.neItem': '<strong>Natural Earth</strong> (public domain): populated places 1:10m and country boundaries 1:50m; retrieved on {retrieved}.',
    'sources.method1': 'The world counters use {year}, the latest UN estimate year. Population, births and deaths are published values; natural change is computed as births − deaths.',
    'sources.method2': 'The ticking counters are a linear extrapolation of those annual averages (annual value ÷ 31,557,600 seconds). They are not live-recorded events.',
    'sources.method3': 'Each blue (birth) or orange (death) dot represents a fraction of a country\'s annual births or deaths, placed randomly around that country\'s cities in proportion to their population. This is an illustrative distribution: no real event is located.',
    'sources.limit1': 'UN data are modelled estimates and projections built from censuses, registers and surveys; they are not exhaustive counts. The medium variant is one scenario among several.',
    'sources.limit2': 'The World Bank does not provide annual counts of births or deaths and has no data for some territories (Taiwan, small islands). It is used as a cross-check, with its own reference years.',
    'sources.limit3': 'Natural Earth city populations are approximate and dated, so the dot distribution over-represents known urban areas. A few tiny territories have no listed city and receive no dots.',
    'sources.limit4': 'Once the page is loaded, no request is sent to the UN or the World Bank: the site reads static JSON files rebuilt by a scheduled GitHub Actions workflow. If an update fails, the last valid data stays published.'
  }
};

const SUPPORTED_LANGS = ['fr', 'en'];

/**
 * Translates a key and interpolates {placeholders}.
 */
function translate(lang, key, vars) {
  const dict = I18N[lang] || I18N.en;
  let text = dict[key];
  if (text === undefined) text = I18N.en[key];
  if (text === undefined) text = key;
  if (vars) {
    text = text.replace(/\{(\w+)\}/g, (match, name) => (
      vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match
    ));
  }
  return text;
}
