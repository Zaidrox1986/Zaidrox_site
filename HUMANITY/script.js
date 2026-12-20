/**
 * script.js - Main application script (V2)
 * -------------------------------------------------------------
 * Wires the 3D Earth (earth.js), the demographic data module (statistics.js)
 * and the bilingual interface (i18n.js):
 *   - world counters based on the UN WPP 2024 last estimate year (2023)
 *   - extrapolated "since this page was opened" counters (clearly labelled)
 *   - illustrative births/deaths dots built from real country statistics
 *   - country selection by clicking the globe or searching
 *   - sources, reference years and update date shown in the interface
 */

document.addEventListener('DOMContentLoaded', () => {
    /* ------------------------------------------------------------------ */
    /* Helpers                                                             */
    /* ------------------------------------------------------------------ */

    const $ = (id) => document.getElementById(id);

    const APP = {
        lang: 'fr',
        startTime: performance.now(),
        ready: false,
        selectedIso3: null,
        dots: null,
        lastBirthsText: '',
        lastDeathsText: '',
        lastTickAt: 0,
        dotsWanted: { births: true, deaths: true }
    };

    const formatterCache = new Map();
    const getNumberFormat = (options) => {
        const key = APP.lang + '|' + JSON.stringify(options);
        if (!formatterCache.has(key)) {
            formatterCache.set(key, new Intl.NumberFormat(APP.lang === 'fr' ? 'fr-FR' : 'en-US', options));
        }
        return formatterCache.get(key);
    };
    const getDateFormat = (options) => {
        const key = APP.lang + '|date|' + JSON.stringify(options);
        if (!formatterCache.has(key)) {
            formatterCache.set(key, new Intl.DateTimeFormat(APP.lang === 'fr' ? 'fr-FR' : 'en-US', options));
        }
        return formatterCache.get(key);
    };

    const t = (key, vars) => translate(APP.lang, key, vars);

    const escapeHtml = (value) => String(value === null || value === undefined ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    /** Formats an integer/decimal with locale separators, or "Not available". */
    const formatNumber = (value, options) => {
        if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) {
            return t('common.unavailable');
        }
        return getNumberFormat(options || {}).format(Number(value));
    };

    const formatSigned = (value) => {
        if (value === null || value === undefined || !Number.isFinite(Number(value))) return t('common.unavailable');
        const number = Number(value);
        const abs = formatNumber(Math.abs(number));
        if (number > 0) return '+' + abs;
        if (number < 0) return '−' + abs;
        return abs;
    };

    const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

    const toDate = (value) => {
        if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
        if (!value) return null;
        const date = DATE_ONLY.test(String(value)) ? new Date(value + 'T00:00:00Z') : new Date(value);
        return Number.isNaN(date.getTime()) ? null : date;
    };

    /** Localised date; dateOnly keeps the calendar day of the source. */
    const formatDate = (value, dateOnly = false) => {
        const date = toDate(value);
        if (!date) return t('common.unavailable');
        const pureDate = typeof value === 'string' && DATE_ONLY.test(value);
        const options = dateOnly
            ? Object.assign({ day: 'numeric', month: 'long', year: 'numeric' }, pureDate ? { timeZone: 'UTC' } : {})
            : { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' };
        return getDateFormat(options).format(date);
    };

    /* ------------------------------------------------------------------ */
    /* Instances                                                           */
    /* ------------------------------------------------------------------ */

    const earth = new Earth('earth-container');
    const statistics = new Statistics();

    /* ------------------------------------------------------------------ */
    /* Language                                                            */
    /* ------------------------------------------------------------------ */

    const detectLanguage = () => {
        try {
            const saved = localStorage.getItem('humanity.lang');
            if (saved && SUPPORTED_LANGS.includes(saved)) return saved;
        } catch (error) { /* storage may be blocked */ }
        const nav = String(navigator.language || 'en').toLowerCase();
        return nav.startsWith('fr') ? 'fr' : 'en';
    };

    const applyLanguage = () => {
        document.documentElement.lang = APP.lang;
        document.title = t('doc.title');

        document.querySelectorAll('[data-i18n]').forEach((el) => {
            el.textContent = t(el.getAttribute('data-i18n'));
        });
        document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
            el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder')));
        });
        document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
            el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria')));
        });
        document.querySelectorAll('[data-i18n-title]').forEach((el) => {
            el.setAttribute('title', t(el.getAttribute('data-i18n-title')));
        });

        document.querySelectorAll('.lang-btn').forEach((btn) => {
            const active = btn.dataset.lang === APP.lang;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });

        // Dynamic parts
        if (statistics.isReady) {
            renderWorldPanel();
            updateLegendTexts();
            updateSearchResults();
        } else {
            $('world-badge').textContent = '—';
            $('world-rate').textContent = '';
        }
        if (APP.selectedIso3 !== null) renderCountryPanel();
        if (!$('sources-modal').classList.contains('hidden')) renderSources();
        APP.lastBirthsText = '';
        APP.lastDeathsText = '';
    };

    /* ------------------------------------------------------------------ */
    /* World counters                                                      */
    /* ------------------------------------------------------------------ */

    const renderWorldPanel = () => {
        const estimate = statistics.world.estimate;
        const sources = statistics.meta.sources || {};

        $('world-badge').textContent = t('world.badge', { year: estimate.year });
        $('world-population').textContent = formatNumber(estimate.population);
        $('world-births').textContent = formatNumber(estimate.births);
        $('world-deaths').textContent = formatNumber(estimate.deaths);
        $('world-natural').textContent = formatSigned(estimate.naturalChange);

        const hero = $('world-hero');
        hero.title = t('world.tooltip', { year: estimate.year });
        if (sources.wpp) {
            $('world-badge').title = sources.wpp.citation || sources.wpp.name || '';
        }

        const birthsRate = formatNumber(statistics.rates.birthsPerSecond, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const deathsRate = formatNumber(statistics.rates.deathsPerSecond, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        $('world-rate').textContent = t('world.rate', { births: birthsRate, deaths: deathsRate });
        $('world-disclaimer').textContent = t('world.disclaimer', { year: estimate.year });

        const updatedEl = $('last-updated');
        updatedEl.textContent = formatDate(statistics.updateDate);
        updatedEl.setAttribute('datetime', statistics.meta.generatedAt || '');
        if (statistics.meta.generatedAt) updatedEl.title = statistics.meta.generatedAt;
    };

    const showWorldError = () => {
        $('world-badge').textContent = '—';
        ['world-population', 'world-births', 'world-deaths', 'world-natural'].forEach((id) => { $(id).textContent = '—'; });
        const rate = $('world-rate');
        rate.textContent = t('world.error');
        rate.classList.add('error-text');
        $('world-disclaimer').textContent = t('world.errorHint');
        $('last-updated').textContent = t('common.unavailable');
        $('legend-coverage').textContent = '';
    };

    /** Updates the two extrapolated counters (throttled to ~12 fps). */
    const tickCounters = (now) => {
        requestAnimationFrame(tickCounters);
        if (!statistics.isReady) return;
        if (now - APP.lastTickAt < 80) return;
        APP.lastTickAt = now;

        const elapsed = (now - APP.startTime) / 1000;
        const extra = statistics.getExtrapolated(elapsed);
        const birthsText = formatNumber(Math.floor(extra.births));
        const deathsText = formatNumber(Math.floor(extra.deaths));
        if (birthsText !== APP.lastBirthsText) {
            $('live-births').textContent = birthsText;
            APP.lastBirthsText = birthsText;
        }
        if (deathsText !== APP.lastDeathsText) {
            $('live-deaths').textContent = deathsText;
            APP.lastDeathsText = deathsText;
        }
    };

    /* ------------------------------------------------------------------ */
    /* Event dots (estimated births / deaths)                              */
    /* ------------------------------------------------------------------ */

    /** Small deterministic PRNG so the dots stay identical between visits. */
    const mulberry32 = (seed) => {
        let a = seed >>> 0;
        return () => {
            a = (a + 0x6D2B79F5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    };

    const gaussian = (rng) => {
        let u = 0;
        let v = 0;
        while (u === 0) u = rng();
        while (v === 0) v = rng();
        return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    };

    /**
     * Builds the dot layers:
     *   - each country receives a number of dots proportional to its share of
     *     world births (or deaths) for the UN estimate year (largest remainder);
     *   - every dot is dropped near a city of that country, picked with a
     *     probability proportional to the city population (Natural Earth).
     * This is an illustrative distribution of annual averages, NOT real events.
     */
    const computeWorldDots = (places) => {
        const estimate = statistics.world.estimate;
        const radius = earth.EARTH_RADIUS * earth.POINT_RADIUS + 0.002;
        const definitions = [
            { name: 'births', field: 'births', total: estimate.births, count: 1400, seed: 0x1f123bb5 },
            { name: 'deaths', field: 'deaths', total: estimate.deaths, count: 1000, seed: 0x7a2c9e11 }
        ];
        const result = {};

        definitions.forEach((def) => {
            const rng = mulberry32(def.seed);
            const eligible = statistics.countries.filter((country) => (
                country.estimate &&
                Number.isFinite(country.estimate[def.field]) &&
                country.estimate[def.field] > 0 &&
                country.iso2 &&
                Array.isArray(places[country.iso2]) &&
                places[country.iso2].length > 0
            ));
            const covered = eligible.reduce((sum, country) => sum + country.estimate[def.field], 0);
            if (!(covered > 0)) {
                result[def.name] = null;
                return;
            }

            // Largest remainder allocation: the dot counts sum exactly to def.count
            const quotas = eligible.map((country) => ({
                country,
                exact: (country.estimate[def.field] / covered) * def.count
            }));
            const counts = quotas.map((quota) => Math.floor(quota.exact));
            const remaining = def.count - counts.reduce((sum, value) => sum + value, 0);
            const byFraction = quotas
                .map((quota, index) => ({ index, frac: quota.exact - Math.floor(quota.exact), iso3: quota.country.iso3 }))
                .sort((a, b) => b.frac - a.frac || a.iso3.localeCompare(b.iso3));
            for (let k = 0; k < remaining; k++) counts[byFraction[k % byFraction.length].index] += 1;

            const positions = new Float32Array(def.count * 3);
            const sizes = new Float32Array(def.count);
            const phases = new Float32Array(def.count);
            const tints = new Float32Array(def.count);
            let cursor = 0;

            for (let q = 0; q < quotas.length; q++) {
                const dots = counts[q];
                if (dots <= 0) continue;
                const cities = places[quotas[q].country.iso2];
                const cumulative = new Float64Array(cities.length);
                let running = 0;
                for (let i = 0; i < cities.length; i++) {
                    running += Math.max(1, Number(cities[i][2]) || 1);
                    cumulative[i] = running;
                }

                for (let k = 0; k < dots; k++) {
                    // Pick a city proportionally to its population
                    const target = rng() * running;
                    let lo = 0;
                    let hi = cities.length - 1;
                    while (lo < hi) {
                        const mid = (lo + hi) >> 1;
                        if (cumulative[mid] < target) lo = mid + 1;
                        else hi = mid;
                    }
                    const city = cities[lo];

                    // Scatter around the city; a few dots drift further away
                    let lat = city[0] + gaussian(rng) * 0.42;
                    let lon = city[1] + (gaussian(rng) * 0.52) / Math.max(0.3, Math.cos((lat * Math.PI) / 180));
                    if (rng() < 0.18) {
                        lat += gaussian(rng) * 1.5;
                        lon += (gaussian(rng) * 2.0) / Math.max(0.3, Math.cos((lat * Math.PI) / 180));
                    }
                    lat = Math.max(-89.5, Math.min(89.5, lat));
                    lon = ((lon + 540) % 360) - 180;

                    const phi = (lat * Math.PI) / 180;
                    const lambda = (lon * Math.PI) / 180;
                    const cosPhi = Math.cos(phi);
                    positions[cursor * 3] = radius * cosPhi * Math.cos(lambda);
                    positions[cursor * 3 + 1] = radius * Math.sin(phi);
                    positions[cursor * 3 + 2] = -radius * cosPhi * Math.sin(lambda);

                    sizes[cursor] = 2.0 + rng() * 2.5;
                    phases[cursor] = rng();
                    tints[cursor] = rng();
                    cursor += 1;
                }
            }

            result[def.name] = {
                positions,
                sizes,
                phases,
                tints,
                count: def.count,
                perDot: covered / def.count,
                coverage: covered / def.total,
                countries: eligible.length
            };
        });

        return result;
    };

    const updateLegendTexts = () => {
        const dots = APP.dots;
        const coverageEl = $('legend-coverage');
        if (!dots || !dots.births || !dots.deaths) {
            $('legend-births-meta').textContent = '';
            $('legend-deaths-meta').textContent = '';
            coverageEl.textContent = '';
            return;
        }
        const compact = { maximumFractionDigits: 0 };
        $('legend-births-meta').textContent = t('legend.perDot', { n: formatNumber(dots.births.perDot, compact) });
        $('legend-deaths-meta').textContent = t('legend.perDot', { n: formatNumber(dots.deaths.perDot, compact) });
        coverageEl.textContent = t('legend.coverage', {
            pb: formatNumber(dots.births.coverage * 100, { maximumFractionDigits: 1 }),
            pd: formatNumber(dots.deaths.coverage * 100, { maximumFractionDigits: 1 }),
            year: statistics.estimateYear
        });
    };

    const loadPointsAndMap = async () => {
        // 1. Cities -> dots
        try {
            const places = await statistics.loadPlaces();
            const dots = computeWorldDots(places);
            APP.dots = dots;
            earth.setEventData(dots);
            earth.togglePointLayer('births', APP.dotsWanted.births);
            earth.togglePointLayer('deaths', APP.dotsWanted.deaths);
            updateLegendTexts();
        } catch (error) {
            console.warn('HUMANITY: populated places unavailable, dots disabled', error);
        }

        // 2. Country polygons -> map picking + highlight
        try {
            await statistics.loadCountryShapes();
            if (APP.selectedIso3 !== null) {
                applySelectedCountry({ focus: false });
                renderCountryPanel();
            }
        } catch (error) {
            console.warn('HUMANITY: country shapes unavailable, map picking disabled', error);
        }
    };

    /* ------------------------------------------------------------------ */
    /* Country panel                                                       */
    /* ------------------------------------------------------------------ */

    /** Picks a sensible focus point (centre of the largest polygon) for a feature. */
    const featureCenter = (feature) => {
        const geometry = feature && feature.geometry;
        if (!geometry) return null;
        const polygons = geometry.type === 'Polygon' ? [geometry.coordinates]
            : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
        let best = null;
        let bestArea = -1;
        for (const rings of polygons) {
            const ring = rings[0] || [];
            let minLon = 180, maxLon = -180, minLat = 90, maxLat = -90;
            for (const point of ring) {
                if (point[0] < minLon) minLon = point[0];
                if (point[0] > maxLon) maxLon = point[0];
                if (point[1] < minLat) minLat = point[1];
                if (point[1] > maxLat) maxLat = point[1];
            }
            const area = (maxLon - minLon) * (maxLat - minLat);
            if (area > bestArea) {
                bestArea = area;
                best = { lat: (minLat + maxLat) / 2, lon: (minLon + maxLon) / 2 };
            }
        }
        return best;
    };

    const statCell = (value, extraClass) => (
        `<span class="stat-num${extraClass ? ' ' + extraClass : ''}">${escapeHtml(value)}</span>`
    );

    const renderCountryPanel = () => {
        const iso3 = APP.selectedIso3;
        const country = statistics.isReady ? statistics.getCountry(iso3) : null;
        const feature = statistics.countryShapes ? statistics.getCountryFeature(iso3) : null;
        const nameEl = $('country-name');
        const codeEl = $('country-code');
        const body = $('country-body');

        if (!statistics.isReady) {
            body.innerHTML = `<p class="panel-empty">${escapeHtml(t('world.loading'))}</p>`;
            return;
        }

        if (!country) {
            const featureName = feature
                ? ((APP.lang === 'fr' && feature.properties.nameFr) ? feature.properties.nameFr : feature.properties.name)
                : iso3;
            nameEl.textContent = featureName;
            codeEl.textContent = iso3;
            body.innerHTML = `<p class="panel-empty">${escapeHtml(t('panel.noData', { rev: statistics.wppRevision || '' }))}</p>`;
            return;
        }

        nameEl.textContent = statistics.getCountryName(country, APP.lang);
        codeEl.textContent = country.iso3;

        const s = statistics.meta.sources || {};
        const wpp = s.wpp || {};
        const wb = country.worldBank;
        const estimate = country.estimate;
        const projection = country.projection;
        const estimateYear = estimate.year;
        const projectionYear = projection.year;
        const projectionStart = wpp.projectionsPeriod ? String(wpp.projectionsPeriod).split('-')[0] : projectionYear;
        const updatedText = formatDate(statistics.updateDate);

        const naturalClass = (record) => (record.naturalChange > 0 ? 'positive' : record.naturalChange < 0 ? 'negative' : '');

        // --- UN WPP table: 2023 estimate and 2025 projection side by side
        const rows = [
            [t('panel.population'), formatNumber(estimate.population), formatNumber(projection.population), '', ''],
            [t('panel.births'), formatNumber(estimate.births), formatNumber(projection.births), '', ''],
            [t('panel.deaths'), formatNumber(estimate.deaths), formatNumber(projection.deaths), '', ''],
            [t('panel.cbr'), formatNumber(estimate.cbr, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), formatNumber(projection.cbr, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), '', ''],
            [t('panel.cdr'), formatNumber(estimate.cdr, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), formatNumber(projection.cdr, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), '', ''],
            [t('panel.naturalChange'), formatSigned(estimate.naturalChange), formatSigned(projection.naturalChange), naturalClass(estimate), naturalClass(projection)]
        ];

        let tableHtml = `
            <div class="stat-table" role="table">
                <div class="stat-row stat-head" role="row">
                    <span class="stat-label"></span>
                    <span class="stat-col"><span class="badge badge-estimate">${escapeHtml(t('panel.estimate'))}</span><span class="col-year">${escapeHtml(estimateYear)}</span></span>
                    <span class="stat-col"><span class="badge badge-projection">${escapeHtml(t('panel.projection'))}</span><span class="col-year">${escapeHtml(projectionYear)}</span></span>
                </div>`;
        for (const [label, left, right, leftClass, rightClass] of rows) {
            tableHtml += `
                <div class="stat-row" role="row">
                    <span class="stat-label">${escapeHtml(label)}</span>
                    ${statCell(left, leftClass)}
                    ${statCell(right, rightClass)}
                </div>`;
        }
        tableHtml += '</div>';

        // --- World Bank cross-check
        let wbHtml = '';
        const wbDate = formatDate(s.worldBank && s.worldBank.sourceLastUpdated, true);
        const wbCells = [];
        if (wb) {
            wbCells.push([t('panel.wbPopulation'), wb.population]);
            wbCells.push([t('panel.wbBirthRate'), wb.birthRate]);
            wbCells.push([t('panel.wbDeathRate'), wb.deathRate]);
        }
        if (wb && wbCells.some((cell) => cell[1])) {
            wbHtml += '<div class="wb-grid">';
            for (const [label, entry] of wbCells) {
                const value = entry ? formatNumber(entry.value, label === t('panel.wbPopulation') ? {} : { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : t('common.unavailable');
                const year = entry && entry.year ? String(entry.year) : '';
                wbHtml += `
                    <div class="wb-item">
                        <span class="wb-label">${escapeHtml(label)}</span>
                        <span class="wb-value">${escapeHtml(value)}</span>
                        <span class="wb-year">${escapeHtml(year)}</span>
                    </div>`;
            }
            wbHtml += '</div>';
        } else {
            wbHtml += `<p class="wb-empty">${escapeHtml(t('panel.wbUnavailable'))}</p>`;
        }

        const outsideMap = statistics.countryShapes && !feature
            ? `<p class="panel-note panel-warn">${escapeHtml(t('panel.outsideMap'))}</p>` : '';

        body.innerHTML = `
            <p class="panel-section-title">${escapeHtml(t('panel.unTitle', { rev: wpp.revision || statistics.wppRevision || '' }))}</p>
            ${tableHtml}
            <div class="wb-block">
                <p class="panel-section-title">${escapeHtml(t('panel.wbTitle'))} <span class="wb-source-date">${escapeHtml(t('panel.wbSourceDate', { date: wbDate }))}</span></p>
                ${wbHtml}
                <p class="panel-note">${escapeHtml(t('panel.wbNote', { date: wbDate }))}</p>
            </div>
            ${outsideMap}
            <p class="panel-note">${escapeHtml(t('panel.note', { estimateYear, projectionStart }))}</p>
            <p class="panel-updated">${escapeHtml(t('panel.updated', { date: updatedText }))}</p>`;
    };

    /** Applies highlight + optional camera focus for the selected country. */
    const applySelectedCountry = ({ focus = false } = {}) => {
        const iso3 = APP.selectedIso3;
        if (!iso3 || !statistics.countryShapes) {
            earth.clearHighlight();
            return;
        }
        const feature = statistics.getCountryFeature(iso3);
        if (!feature) {
            earth.clearHighlight();
            return;
        }
        earth.highlightFeature(feature);
        if (focus) {
            const center = featureCenter(feature);
            if (center) earth.focusOn(center.lat, center.lon);
        }
    };

    const selectCountry = (iso3, { focus = true } = {}) => {
        if (!statistics.isReady) return;
        APP.selectedIso3 = String(iso3 || '').toUpperCase();
        applySelectedCountry({ focus });
        renderCountryPanel();
        $('info-panel').classList.remove('hidden');
        document.body.classList.add('country-open');
    };

    const closeCountryPanel = () => {
        APP.selectedIso3 = null;
        earth.clearHighlight();
        $('info-panel').classList.add('hidden');
        document.body.classList.remove('country-open');
    };

    /* ------------------------------------------------------------------ */
    /* Search                                                              */
    /* ------------------------------------------------------------------ */

    const searchState = { results: [], activeIndex: -1 };

    const closeSearchList = () => {
        $('search-results').classList.add('hidden');
        $('country-search').setAttribute('aria-expanded', 'false');
        searchState.activeIndex = -1;
    };

    const chooseSearchResult = (country) => {
        if (!country) return;
        $('country-search').value = statistics.getCountryName(country, APP.lang);
        $('clear-search').classList.remove('hidden');
        closeSearchList();
        selectCountry(country.iso3, { focus: true });
        $('country-search').blur();
    };

    const updateSearchResults = () => {
        const input = $('country-search');
        const list = $('search-results');
        const query = input.value.trim();
        $('clear-search').classList.toggle('hidden', query.length === 0);

        if (!query) {
            searchState.results = [];
            list.innerHTML = '';
            closeSearchList();
            $('search-hint').classList.remove('hidden');
            return;
        }
        if (!statistics.isReady) return;

        const results = statistics.search(query, 8);
        searchState.results = results;
        if (searchState.activeIndex >= results.length) searchState.activeIndex = -1;
        list.innerHTML = '';

        if (results.length === 0) {
            const empty = document.createElement('li');
            empty.className = 'search-empty';
            empty.textContent = t('search.noResults');
            list.appendChild(empty);
        } else {
            results.forEach((country, index) => {
                const item = document.createElement('li');
                item.className = 'search-item' + (index === searchState.activeIndex ? ' active' : '');
                item.id = 'search-option-' + index;
                item.setAttribute('role', 'option');
                item.setAttribute('aria-selected', index === searchState.activeIndex ? 'true' : 'false');

                const name = document.createElement('span');
                name.className = 'search-name';
                name.textContent = statistics.getCountryName(country, APP.lang);
                const code = document.createElement('span');
                code.className = 'search-code';
                code.textContent = country.iso3;

                item.appendChild(name);
                item.appendChild(code);
                item.addEventListener('mousedown', (event) => event.preventDefault());
                item.addEventListener('click', () => chooseSearchResult(country));
                list.appendChild(item);
            });
        }
        list.classList.remove('hidden');
        input.setAttribute('aria-expanded', 'true');
        $('search-hint').classList.add('hidden');
    };

    const initSearch = () => {
        const input = $('country-search');
        const clearBtn = $('clear-search');

        input.addEventListener('input', () => {
            searchState.activeIndex = -1;
            updateSearchResults();
        });
        input.addEventListener('focus', () => {
            if (input.value.trim()) updateSearchResults();
        });
        input.addEventListener('keydown', (event) => {
            const count = searchState.results.length;
            if (event.key === 'ArrowDown' && count > 0) {
                event.preventDefault();
                searchState.activeIndex = (searchState.activeIndex + 1) % count;
                updateSearchResults();
            } else if (event.key === 'ArrowUp' && count > 0) {
                event.preventDefault();
                searchState.activeIndex = (searchState.activeIndex - 1 + count) % count;
                updateSearchResults();
            } else if (event.key === 'Enter') {
                if (count > 0) {
                    event.preventDefault();
                    chooseSearchResult(searchState.results[Math.max(0, searchState.activeIndex)]);
                }
            } else if (event.key === 'Escape') {
                closeSearchList();
                input.blur();
            }
        });
        clearBtn.addEventListener('click', () => {
            input.value = '';
            input.focus();
            updateSearchResults();
        });
        document.addEventListener('click', (event) => {
            if (!$('search-wrap').contains(event.target)) closeSearchList();
        });
    };

    /* ------------------------------------------------------------------ */
    /* Sources & method modal                                              */
    /* ------------------------------------------------------------------ */

    const renderSources = () => {
        const meta = statistics.meta;
        const s = meta.sources || {};
        const wpp = s.wpp || {};
        const wb = s.worldBank || {};
        const places = s.places || {};
        const countries = s.countries || {};
        const estimateYear = meta.referenceYears ? meta.referenceYears.estimate : statistics.estimateYear;
        const projectionStart = wpp.projectionsPeriod ? String(wpp.projectionsPeriod).split('-')[0] : '';
        const body = $('sources-body');

        const wppItem = t('sources.wppItem', {
            rev: wpp.revision || statistics.wppRevision || '',
            estimateYear,
            projectionStart,
            fileDate: formatDate(wpp.fileLastModified, true),
            retrieved: formatDate(wpp.retrievedAt)
        });
        const wbItem = t('sources.wbItem', {
            lastUpdated: formatDate(wb.sourceLastUpdated, true),
            retrieved: formatDate(wb.retrievedAt)
        });
        const neItem = t('sources.neItem', { retrieved: formatDate(places.retrievedAt || countries.retrievedAt) });

        const link = (href, label) => `(<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>)`;

        body.innerHTML = `
            <h3>${escapeHtml(t('sources.dataTitle'))}</h3>
            <ul class="sources-list">
                <li>${wppItem} ${link(wpp.pageUrl || 'https://population.un.org/wpp/', 'population.un.org/wpp')}</li>
                <li>${wbItem} ${link(wb.pageUrl || 'https://data.worldbank.org/', 'data.worldbank.org')}</li>
                <li>${neItem} ${link('https://www.naturalearthdata.com/', 'naturalearthdata.com')}</li>
            </ul>
            <h3>${escapeHtml(t('sources.methodTitle'))}</h3>
            <p>${escapeHtml(t('sources.method1', { year: estimateYear }))}</p>
            <p>${escapeHtml(t('sources.method2'))}</p>
            <p>${escapeHtml(t('sources.method3'))}</p>
            <h3>${escapeHtml(t('sources.limitsTitle'))}</h3>
            <ul class="sources-list">
                <li>${escapeHtml(t('sources.limit1'))}</li>
                <li>${escapeHtml(t('sources.limit2'))}</li>
                <li>${escapeHtml(t('sources.limit3'))}</li>
                <li>${escapeHtml(t('sources.limit4'))}</li>
            </ul>
            <p class="sources-updated">${escapeHtml(t('sources.updated', { date: formatDate(statistics.updateDate) }))}</p>`;
    };

    const openSources = () => {
        if (statistics.isReady) renderSources();
        $('sources-modal').classList.remove('hidden');
        $('close-sources').focus();
    };

    const closeSources = () => {
        $('sources-modal').classList.add('hidden');
        $('open-sources').focus();
    };

    /* ------------------------------------------------------------------ */
    /* Wiring                                                              */
    /* ------------------------------------------------------------------ */

    const bindUi = () => {
        // Language switch
        document.querySelectorAll('.lang-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const lang = btn.dataset.lang;
                if (!SUPPORTED_LANGS.includes(lang) || lang === APP.lang) return;
                APP.lang = lang;
                try { localStorage.setItem('humanity.lang', lang); } catch (error) { /* ignore */ }
                applyLanguage();
            });
        });

        // Zoom / reset controls
        $('zoom-in').addEventListener('click', () => earth.zoomIn());
        $('zoom-out').addEventListener('click', () => earth.zoomOut());
        $('reset-view').addEventListener('click', () => earth.resetView());

        // Info panel
        $('close-panel').addEventListener('click', closeCountryPanel);

        // Dot layer toggles
        $('toggle-births').addEventListener('change', (event) => {
            APP.dotsWanted.births = event.target.checked;
            earth.togglePointLayer('births', event.target.checked);
        });
        $('toggle-deaths').addEventListener('change', (event) => {
            APP.dotsWanted.deaths = event.target.checked;
            earth.togglePointLayer('deaths', event.target.checked);
        });

        // Sources modal
        $('open-sources').addEventListener('click', openSources);
        $('close-sources').addEventListener('click', closeSources);
        $('sources-modal').addEventListener('click', (event) => {
            if (event.target === $('sources-modal')) closeSources();
        });

        // Keyboard shortcuts
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                if (!$('sources-modal').classList.contains('hidden')) closeSources();
                else if (APP.selectedIso3 !== null) closeCountryPanel();
            }
        });

        // Globe picking
        earth.onCountryPick = ({ lat, lon }) => {
            if (!statistics.isReady || !statistics.countryShapes) return;
            const iso3 = statistics.findCountryAt(lat, lon);
            if (iso3) selectCountry(iso3, { focus: false });
            else if (APP.selectedIso3 !== null) closeCountryPanel();
        };

        initSearch();
    };

    /* ------------------------------------------------------------------ */
    /* Start                                                               */
    /* ------------------------------------------------------------------ */

    APP.lang = detectLanguage();
    bindUi();
    applyLanguage();
    requestAnimationFrame(tickCounters);

    statistics.initialize('data/').then(() => {
        APP.ready = true;
        APP.startTime = performance.now();
        renderWorldPanel();
        loadPointsAndMap();
        console.log('HUMANITY V2 ready — UN WPP ' + (statistics.wppRevision || '') +
            ', estimate year ' + statistics.estimateYear + ', ' + statistics.countries.length + ' countries/areas');
    }).catch((error) => {
        console.error('HUMANITY: unable to load demographic data', error);
        showWorldError();
    });
});
