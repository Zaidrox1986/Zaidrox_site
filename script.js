// Année dynamique dans le footer
const yearEl = document.getElementById('year');
if (yearEl) {
  yearEl.textContent = new Date().getFullYear();
}

// Menu mobile
const menuToggle = document.getElementById('menuToggle');
const mobileMenu = document.getElementById('mobileMenu');
const mobileLinks = document.querySelectorAll('.mobile-link');

if (menuToggle && mobileMenu) {
  menuToggle.addEventListener('click', () => {
    const isOpen = mobileMenu.classList.toggle('is-open');
    menuToggle.setAttribute('aria-expanded', String(isOpen));
    mobileMenu.setAttribute('aria-hidden', String(!isOpen));
  });

  mobileLinks.forEach((link) => {
    link.addEventListener('click', () => {
      mobileMenu.classList.remove('is-open');
      menuToggle.setAttribute('aria-expanded', 'false');
      mobileMenu.setAttribute('aria-hidden', 'true');
    });
  });
}

// Retour en haut de page
document.querySelectorAll('a[href="#top"]').forEach((link) => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
});

// Animation d'apparition au scroll
const revealElements = document.querySelectorAll('.reveal');
const observer = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    });
  },
  { threshold: 0.12 }
);

revealElements.forEach((el) => observer.observe(el));

// Formulaire de contact
const contactForm = document.getElementById('contactForm');
const formFeedback = document.getElementById('formFeedback');

if (contactForm && formFeedback) {
  contactForm.addEventListener('submit', (e) => {
    e.preventDefault();
    formFeedback.textContent = 'Message envoyé ! Merci pour ton message.';
    contactForm.reset();
    setTimeout(() => {
      formFeedback.textContent = '';
    }, 4000);
  });
}

// Flux automatique des 3 derniers posts Bluesky
const isSafeUrl = (url) => typeof url === 'string' && /^https?:\/\//i.test(url);
const isSafeBlueskyImage = (url) => typeof url === 'string' && /^https:\/\/cdn\.bsky\.app\//i.test(url);
const getBlueskyImageUrl = (img) => {
  const candidates = [img && img.fullsize, img && img.thumb];
  return candidates.find((url) => isSafeBlueskyImage(url)) || null;
};
const bskyFeedEl = document.getElementById('blueskyFeed');
if (bskyFeedEl) {
  const actor = bskyFeedEl.dataset.actor || 'zaidrox.bsky.social';
  const apiUrl = `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(actor)}&limit=10`;

  fetch(apiUrl)
    .then((res) => {
      if (!res.ok) throw new Error('Erreur réseau');
      return res.json();
    })
    .then((data) => {
      const items = (data.feed || [])
        .filter((item) => !item.reason)
        .slice(0, 3);

      if (items.length === 0) {
        bskyFeedEl.innerHTML =
          '<div class="glass-card bsky-status">Aucun post Bluesky publié pour le moment.</div>';
        return;
      }

      bskyFeedEl.innerHTML = '';
      items.forEach((item) => {
        const post = item.post;
        const record = post.record || {};
        const text = record.text || '';
        const dateStr = record.createdAt
          ? new Date(record.createdAt).toLocaleDateString('fr-FR', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            })
          : '';
        const rkey = (post.uri || '').split('/').pop();
        const postUrl = `https://bsky.app/profile/${encodeURIComponent(actor)}/post/${encodeURIComponent(rkey)}`;
        const rawImages = post.embed?.images || post.embed?.media?.images || [];
        const images = (Array.isArray(rawImages) ? rawImages : [])
          .map((img, idx) => ({
            src: getBlueskyImageUrl(img),
            alt: img && img.alt ? String(img.alt) : `Image ${idx + 1} du post Bluesky`,
          }))
          .filter((img) => img.src);
        const external = post.embed?.external || post.embed?.media?.external || null;

        const card = document.createElement('article');
        card.className = 'glass-card bsky-post';

        const dateEl = document.createElement('span');
        dateEl.className = 'bsky-post__date';
        dateEl.textContent = dateStr;

        const textEl = document.createElement('p');
        textEl.className = 'bsky-post__text';
        const urlRegex = /(https?:\/\/[^\s]+)/g;
        text.split(urlRegex).forEach((part) => {
          if (part.match(/^https?:\/\//)) {
            const a = document.createElement('a');
            a.className = 'bsky-inline-link';
            a.href = part;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.textContent = part;
            textEl.appendChild(a);
          } else {
            textEl.appendChild(document.createTextNode(part));
          }
        });

        card.appendChild(dateEl);
        card.appendChild(textEl);

        if (images.length === 1) {
          const imgEl = document.createElement('img');
          imgEl.className = 'bsky-post__img';
          imgEl.src = images[0].src;
          imgEl.alt = images[0].alt;
          imgEl.loading = 'lazy';
          card.appendChild(imgEl);
        } else if (images.length > 1) {
          const carousel = document.createElement('div');
          carousel.className = 'bsky-carousel';

          const track = document.createElement('div');
          track.className = 'bsky-carousel__track';

          const dots = document.createElement('div');
          dots.className = 'bsky-carousel__dots';

          images.forEach((img, idx) => {
            const slide = document.createElement('img');
            slide.className = 'bsky-carousel__slide';
            slide.src = img.src;
            slide.alt = img.alt;
            slide.loading = 'lazy';
            track.appendChild(slide);

            const dot = document.createElement('span');
            dot.className = `bsky-carousel__dot${idx === 0 ? ' is-active' : ''}`;
            dots.appendChild(dot);
          });

          let currentIndex = 0;
          const updateCarousel = () => {
            track.style.transform = `translateX(-${currentIndex * 100}%)`;
            dots.querySelectorAll('.bsky-carousel__dot').forEach((d, i) => {
              d.classList.toggle('is-active', i === currentIndex);
            });
          };

          const prevBtn = document.createElement('button');
          prevBtn.type = 'button';
          prevBtn.className = 'bsky-carousel__btn bsky-carousel__btn--prev';
          prevBtn.setAttribute('aria-label', 'Image précédente');
          prevBtn.textContent = '‹';
          prevBtn.addEventListener('click', () => {
            currentIndex = (currentIndex - 1 + images.length) % images.length;
            updateCarousel();
          });

          const nextBtn = document.createElement('button');
          nextBtn.type = 'button';
          nextBtn.className = 'bsky-carousel__btn bsky-carousel__btn--next';
          nextBtn.setAttribute('aria-label', 'Image suivante');
          nextBtn.textContent = '›';
          nextBtn.addEventListener('click', () => {
            currentIndex = (currentIndex + 1) % images.length;
            updateCarousel();
          });

          carousel.appendChild(track);
          carousel.appendChild(prevBtn);
          carousel.appendChild(nextBtn);
          carousel.appendChild(dots);
          card.appendChild(carousel);
        }

        if (external && isSafeUrl(external.uri)) {
          const extCard = document.createElement('a');
          extCard.className = 'bsky-ext-card';
          extCard.href = external.uri;
          extCard.target = '_blank';
          extCard.rel = 'noopener noreferrer';

          const extTitle = document.createElement('span');
          extTitle.className = 'bsky-ext-card__title';
          extTitle.textContent = external.title || external.uri;

          const extUrl = document.createElement('span');
          extUrl.className = 'bsky-ext-card__url';
          extUrl.textContent = external.uri;

          extCard.appendChild(extTitle);
          extCard.appendChild(extUrl);
          card.appendChild(extCard);
        }

        const linkEl = document.createElement('a');
        linkEl.className = 'bsky-post__link';
        linkEl.href = postUrl;
        linkEl.target = '_blank';
        linkEl.rel = 'noopener noreferrer';
        linkEl.textContent = 'Voir sur Bluesky →';
        card.appendChild(linkEl);

        bskyFeedEl.appendChild(card);
      });
    })
    .catch(() => {
      bskyFeedEl.innerHTML =
        '<div class="glass-card bsky-status">Impossible de charger les posts Bluesky pour le moment.</div>';
    });
}

/* ---------- Lien actif dans la navbar (page & scroll-spy) ---------- */
(function () {
  const navLinks = Array.from(document.querySelectorAll('.nav-links a:not(.btn)'));
  if (!navLinks.length) return;

  const path = window.location.pathname.split('/').pop() || 'index.html';

  if (path === 'creations.html' || path === 'bluesky.html') {
    navLinks.forEach((link) => {
      const href = link.getAttribute('href') || '';
      link.classList.toggle('is-active', href.endsWith(path));
    });
    return;
  }

  const sectionIds = ['qui-je-suis', 'reseaux'];
  const sections = sectionIds
    .map((id) => document.getElementById(id))
    .filter(Boolean);

  if (!sections.length) return;

  function setActiveSection(id) {
    navLinks.forEach((link) => {
      const href = link.getAttribute('href') || '';
      link.classList.toggle('is-active', Boolean(id) && href === `#${id}`);
    });
  }

  const observer = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((e) => e.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio);

      if (visible.length) {
        setActiveSection(visible[0].target.id);
      } else if (window.scrollY < 200) {
        setActiveSection(null);
      }
    },
    { rootMargin: '-30% 0px -45% 0px', threshold: [0.1, 0.35, 0.6] }
  );

  sections.forEach((sec) => observer.observe(sec));
})();
