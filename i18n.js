/* ============================================================
   ZAIDROX — Internationalisation (FR / EN)
   ============================================================ */

(function () {
  const STORAGE_KEY = 'zaidrox_lang';

  const TRANSLATIONS = {
    fr: {
      // Navigation & Mobile menu
      'nav.about': 'Qui je suis',
      'nav.creations': 'Créations',
      'nav.bluesky': 'Actus',
      'nav.socials': 'Réseaux',
      'nav.contact': 'Contact',
      'nav.menuOpen': 'Ouvrir le menu',

      // Footer
      'footer.rights': 'Tous droits réservés.',
      'footer.top': 'Haut de page ↑',

      // Index — Hero
      'hero.badge': 'Gaming • Tech • Création',
      'hero.title': '<span class="gradient-text">ZAIDROX</span> — Gaming, Tech &amp; Création',
      'hero.subtitle':
        'Un univers où se rencontrent ma passion du gaming, ma curiosité pour la technologie et mon envie de créer. Ici, je partage mes découvertes, mes projets et mes expériences.',
      'hero.ctaFollow': 'Me suivre',
      'hero.ctaAbout': 'Qui je suis',

      // Index — About
      'about.eyebrow': '01 / Qui je suis',
      'about.title': 'Qui se cache derrière <span class="gradient-text">ZAIDROX</span> ?',
      'about.p1':
        'Derrière <strong>ZAIDROX</strong>, il y a un passionné de jeux vidéo, de technologie et de création numérique.',
      'about.p2':
        "J'aime jouer, découvrir de nouveaux univers, explorer différents styles de jeux et partager mes découvertes.",
      'about.p3':
        "Je m'intéresse également au développement et à la création de projets personnels. J'aime expérimenter, apprendre de nouvelles choses et donner vie à des idées, simplement par curiosité et par envie de créer.",
      'about.p4':
        'Ce site est un espace personnel où je rassemble tout cela, à mon rythme, sans thème imposé.',
      'about.welcome': '<strong>Bienvenue dans mon univers !</strong>',
      'about.quote':
        '« Toujours curieux de découvrir, apprendre et essayer quelque chose de nouveau. »',
      'about.stat1Value': 'Gaming',
      'about.stat1Label': 'Jeux &amp; découvertes',
      'about.stat2Value': 'Tech',
      'about.stat2Label': 'Technologie &amp; numérique',
      'about.stat3Value': 'Création',
      'about.stat3Label': 'Projets &amp; expériences',

      // Index — Socials
      'socials.eyebrow': '02 / Communauté',
      'socials.title': 'Rejoins <span class="gradient-text">ZAIDROX</span>',
      'socials.ytHandle': 'Chaîne officielle',

      // Index — Contact
      'contact.title': 'Un projet, une collab ?',
      'contact.subtitle': 'Envoie-moi un message directement via le formulaire ci-dessous.',
      'contact.nameLabel': 'Pseudo / Nom',
      'contact.namePlaceholder': 'Ton pseudo ou nom',
      'contact.emailLabel': 'Email',
      'contact.emailPlaceholder': 'ton@email.com',
      'contact.msgLabel': 'Message',
      'contact.msgPlaceholder': 'Ton message...',
      'contact.submit': 'Envoyer le message',

      // Creations page
      'creations.eyebrow': 'Portfolio &amp; Projets',
      'creations.title': 'Mes <span class="gradient-text">Créations</span>',
      'creations.subtitle': 'Un espace dédié à mes projets, jeux et créations numériques.',
      'creations.puckBeta': 'Bêta 0.9.0',
      'creations.puckTags': 'Arcade • Néon • IA',
      'creations.puckDesc':
        "Un jeu d'arcade rapide et nerveux dans une ambiance néon. Affronte l'IA ou enchaîne les réflexes sur la glace digitale !",
      'creations.puckPlay': 'Jouer à Puck Rush →',
      'creations.orbitAlpha': 'Alpha 0.9',
      'creations.orbitTags': 'Roblox Studio • Survie • Sci-Fi',
      'creations.orbitIntro':
        "🌌 LA TERRE EST EN DANGER. LE TEMPS PRESSE. Un astéroïde gigantesque fonce droit sur la Terre. Échoué sur un astéroïde après le crash de ta navette spatiale, tu représentes le dernier espoir de l'humanité. Ta mission : survivre et sauver la planète !",
      'creations.orbitTask1': "⚡ Répare les panneaux solaires et rétablis l'électricité.",
      'creations.orbitTask2': '⛏️ Maintiens la foreuse en fonctionnement.',
      'creations.orbitTask3': "💣 Transporte les caisses explosives jusqu'au site de forage.",
      'creations.orbitTask4': "☄️ Survis aux catastrophes et aux dangers de l'astéroïde.",
      'creations.orbitTask5': '🧬 Explore les ressources extraterrestres et découvre leurs secrets.',
      'creations.orbitOutro':
        "⏳ <strong>30 MINUTES POUR SAUVER LA TERRE.</strong> 💥 À la fin, une décision s'impose : déclencher la détonation… ou tout perdre ? <strong>SURVIVE. PREPARE. DETONATE.</strong>",
      'creations.orbitMaturity': 'Maturité : Minimum • Âges + de 16',
      'creations.orbitPlay': 'Jouer sur Roblox →',
      'creations.orbitStore': 'Boutique',
      'creations.orbitServers': 'Serveurs',
      'creations.humanityBadge': 'Globe 3D',
      'creations.humanityTags': '3D • Data • ONU',
      'creations.humanityDesc':
        "Le pouls de la vie humaine : un globe 3D interactif pour explorer la population mondiale, les naissances et les décès à partir des données officielles de l'ONU et de la Banque mondiale.",
      'creations.humanityPlay': 'Découvrir HUMANITY →',

      // Bluesky page
      'bluesky.eyebrow': 'Flux en direct • @zaidrox.bsky.social',
      'bluesky.title': 'Derniers posts <span class="gradient-text">Bluesky</span>',
      'bluesky.subtitle':
        'Les 3 dernières publications de mon compte Bluesky, mises à jour automatiquement.',
      'bluesky.loading': 'Chargement des derniers posts...',

      // TikTok section
      'tiktok.eyebrow': 'Vidéos • @zaidrox_tiktok',
      'tiktok.title': 'Dernières vidéos <span class="gradient-text">TikTok</span>',
      'tiktok.subtitle': 'Retrouve mes dernières vidéos TikTok directement ci-dessous.',
      'tiktok.cta': 'Voir toutes mes vidéos sur TikTok →',

      // YouTube section
      'youtube.eyebrow': 'Vidéo • Chaîne YouTube',
      'youtube.title': 'Dernière vidéo <span class="gradient-text">YouTube</span>',
      'youtube.subtitle': 'Ma dernière vidéo publiée sur YouTube, mise à jour automatiquement.',
      'youtube.cta': 'Voir la chaîne YouTube →'
    },

    en: {
      // Navigation & Mobile menu
      'nav.about': 'About',
      'nav.creations': 'Creations',
      'nav.bluesky': 'Feed',
      'nav.socials': 'Socials',
      'nav.contact': 'Contact',
      'nav.menuOpen': 'Open menu',

      // Footer
      'footer.rights': 'All rights reserved.',
      'footer.top': 'Back to top ↑',

      // Index — Hero
      'hero.badge': 'Gaming • Tech • Creation',
      'hero.title': '<span class="gradient-text">ZAIDROX</span> — Gaming, Tech &amp; Creation',
      'hero.subtitle':
        'A universe where my passion for gaming, my curiosity for technology, and my drive to create come together. Here, I share my discoveries, projects, and experiments.',
      'hero.ctaFollow': 'Follow me',
      'hero.ctaAbout': 'About me',

      // Index — About
      'about.eyebrow': '01 / About me',
      'about.title': 'Who is behind <span class="gradient-text">ZAIDROX</span>?',
      'about.p1':
        'Behind <strong>ZAIDROX</strong> is someone passionate about video games, technology, and digital creation.',
      'about.p2':
        'I love playing, discovering new worlds, exploring different game genres, and sharing my finds.',
      'about.p3':
        'I am also interested in development and building personal projects. I enjoy experimenting, learning new things, and bringing ideas to life out of pure curiosity and a desire to create.',
      'about.p4':
        'This site is a personal space where I bring all of that together, at my own pace, with no fixed theme.',
      'about.welcome': '<strong>Welcome to my universe!</strong>',
      'about.quote':
        '“Always curious to discover, learn, and try something new.”',
      'about.stat1Value': 'Gaming',
      'about.stat1Label': 'Games &amp; discoveries',
      'about.stat2Value': 'Tech',
      'about.stat2Label': 'Technology &amp; digital',
      'about.stat3Value': 'Creation',
      'about.stat3Label': 'Projects &amp; experiments',

      // Index — Socials
      'socials.eyebrow': '02 / Community',
      'socials.title': 'Join <span class="gradient-text">ZAIDROX</span>',
      'socials.ytHandle': 'Official channel',

      // Index — Contact
      'contact.title': 'A project or collab?',
      'contact.subtitle': 'Send me a message directly using the form below.',
      'contact.nameLabel': 'Username / Name',
      'contact.namePlaceholder': 'Your username or name',
      'contact.emailLabel': 'Email',
      'contact.emailPlaceholder': 'your@email.com',
      'contact.msgLabel': 'Message',
      'contact.msgPlaceholder': 'Your message...',
      'contact.submit': 'Send message',

      // Creations page
      'creations.eyebrow': 'Portfolio &amp; Projects',
      'creations.title': 'My <span class="gradient-text">Creations</span>',
      'creations.subtitle': 'A space dedicated to my projects, games, and digital creations.',
      'creations.puckBeta': 'Beta 0.9.0',
      'creations.puckTags': 'Arcade • Neon • AI',
      'creations.puckDesc':
        'A fast-paced arcade game in a neon atmosphere. Challenge the AI or test your reflexes on the digital ice!',
      'creations.puckPlay': 'Play Puck Rush →',
      'creations.orbitAlpha': 'Alpha 0.9',
      'creations.orbitTags': 'Roblox Studio • Survival • Sci-Fi',
      'creations.orbitIntro':
        '🌌 EARTH IS IN DANGER. TIME IS RUNNING OUT. A massive asteroid is hurtling straight toward Earth. Stranded on an asteroid after your space shuttle crashed, you are humanity’s last hope. Your mission: survive and save the planet!',
      'creations.orbitTask1': '⚡ Repair the solar panels and restore power.',
      'creations.orbitTask2': '⛏️ Keep the drill running.',
      'creations.orbitTask3': '💣 Carry explosive crates to the drilling site.',
      'creations.orbitTask4': '☄️ Survive disasters and asteroid hazards.',
      'creations.orbitTask5': '🧬 Explore alien resources and uncover their secrets.',
      'creations.orbitOutro':
        '⏳ <strong>30 MINUTES TO SAVE EARTH.</strong> 💥 In the end, one choice remains: trigger the detonation… or lose everything? <strong>SURVIVE. PREPARE. DETONATE.</strong>',
      'creations.orbitMaturity': 'Maturity: Minimal • Ages 16+',
      'creations.orbitPlay': 'Play on Roblox →',
      'creations.orbitStore': 'Store',
      'creations.orbitServers': 'Servers',
      'creations.humanityBadge': '3D Globe',
      'creations.humanityTags': '3D • Data • UN',
      'creations.humanityDesc':
        'The pulse of human life: an interactive 3D globe to explore world population, births, and deaths using official UN and World Bank data.',
      'creations.humanityPlay': 'Explore HUMANITY →',

      // Bluesky page
      'bluesky.eyebrow': 'Live feed • @zaidrox.bsky.social',
      'bluesky.title': 'Latest <span class="gradient-text">Bluesky</span> posts',
      'bluesky.subtitle':
        'The 3 latest posts from my Bluesky account, updated automatically.',
      'bluesky.loading': 'Loading latest posts...',

      // TikTok section
      'tiktok.eyebrow': 'Videos • @zaidrox_tiktok',
      'tiktok.title': 'Latest <span class="gradient-text">TikTok</span> videos',
      'tiktok.subtitle': 'Watch my latest TikTok videos directly below.',
      'tiktok.cta': 'Watch all my videos on TikTok →',

      // YouTube section
      'youtube.eyebrow': 'Video • YouTube Channel',
      'youtube.title': 'Latest <span class="gradient-text">YouTube</span> video',
      'youtube.subtitle': 'My latest published YouTube video, updated automatically.',
      'youtube.cta': 'Visit YouTube channel →'
    }
  };

  function getLang() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'fr' || saved === 'en') return saved;
    } catch (_) {}
    return 'fr';
  }

  function t(key, lang) {
    const active = lang || getLang();
    return (TRANSLATIONS[active] && TRANSLATIONS[active][key]) || (TRANSLATIONS.fr && TRANSLATIONS.fr[key]) || key;
  }

  function applyTranslations(lang) {
    document.documentElement.lang = lang;

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key, lang);
    });

    document.querySelectorAll('[data-i18n-html]').forEach((el) => {
      const key = el.getAttribute('data-i18n-html');
      if (key) el.innerHTML = t(key, lang);
    });

    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key) el.setAttribute('placeholder', t(key, lang));
    });

    document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
      const key = el.getAttribute('data-i18n-aria');
      if (key) el.setAttribute('aria-label', t(key, lang));
    });

    document.querySelectorAll('[data-lang-btn]').forEach((btn) => {
      const btnLang = btn.getAttribute('data-lang-btn');
      const isActive = btnLang === lang;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
  }

  function setLang(lang) {
    if (lang !== 'fr' && lang !== 'en') return;
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch (_) {}
    applyTranslations(lang);
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-lang-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setLang(btn.getAttribute('data-lang-btn'));
      });
    });

    applyTranslations(getLang());
  });

  window.ZaidroxI18n = { getLang, setLang, t };
})();
