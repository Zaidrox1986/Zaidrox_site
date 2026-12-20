#!/usr/bin/env node
/**
 * HUMANITY - Demographic data pipeline (V2)
 * ------------------------------------------
 * Fetches official demographic data, validates it, and writes the static JSON
 * files consumed by the website (GitHub Pages compatible, no server needed).
 *
 * Sources
 *   - United Nations, World Population Prospects 2024 (Medium variant CSV)
 *   - World Bank Open Data API (SP.POP.TOTL, SP.DYN.CBRT.IN, SP.DYN.CDRT.IN)
 *   - Natural Earth (populated places, country polygons) - public domain
 *
 * Behaviour
 *   - Conditional requests (ETag / Last-Modified) avoid re-downloading unchanged files.
 *   - Each source is validated before anything is written; files are replaced atomically.
 *   - If nothing changed, no file is touched (the workflow then has nothing to commit).
 *   - If a source is unreachable, the previously published data is kept.
 *   - If freshly downloaded data is invalid, the run fails and existing files stay intact.
 *
 * Usage
 *   node scripts/build-data.mjs            # smart / incremental update
 *   node scripts/build-data.mjs --force    # ignore cached validators, re-download everything
 *
 * Requirements: Node.js 18+ (global fetch, web streams). No npm dependency.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');

const FORCE = process.argv.includes('--force') || process.env.FORCE_UPDATE === '1';
const USER_AGENT = 'HUMANITY-data-pipeline/2.0 (static demographic visualization; GitHub Actions)';
const CURRENT_YEAR = new Date().getUTCFullYear();

/* ------------------------------------------------------------------ */
/* Source configuration                                                */
/* ------------------------------------------------------------------ */

const WPP = {
  name: 'World Population Prospects',
  publisher: 'United Nations, Department of Economic and Social Affairs, Population Division',
  variant: 'Medium',
  pageUrl: 'https://population.un.org/wpp/',
  // Revision currently verified and published. A newer revision announced by the
  // UN Data Portal is adopted automatically once its CSV file is downloadable
  // and passes validation (see resolve latest revision logic in main()).
  pinnedRevision: 2024,
  // Lists every UN data source with its revision year (small JSON, no auth).
  sourcesUrl: 'https://population.un.org/dataportalapi/api/v1/sources',
  csvUrl(revision) {
    return (
      'https://population.un.org/wpp/assets/Excel%20Files/1_Indicator%20(Standard)/CSV_FILES/' +
      `WPP${revision}_Demographic_Indicators_Medium.csv.gz`
    );
  },
  // WPP 2022 and later publish annual estimates up to (revision - 1) and
  // projections from the revision year up to 2100. For the demo counters we
  // use the last estimate year and the first projection year after it.
  source(revision) {
    const estimateYear = revision - 1;
    const projectionYear = revision + 1;
    return {
      revision: String(revision),
      edition: `${revision} Revision`,
      fileUrl: WPP.csvUrl(revision),
      estimateYear,
      projectionYear,
      estimatesPeriod: `1950-${estimateYear}`,
      projectionsPeriod: `${revision}-2100`,
      citation:
        `United Nations, Department of Economic and Social Affairs, Population Division (${revision}). ` +
        `World Population Prospects ${revision}, Online Edition.`
    };
  }
};

const WB = {
  name: 'World Bank Open Data',
  pageUrl: 'https://data.worldbank.org/',
  apiUrl: 'https://api.worldbank.org/v2',
  // Note: the World Bank API has no annual births/deaths counts indicator;
  // volumes come from UN WPP, the World Bank is used for population and rates.
  indicators: {
    population: { code: 'SP.POP.TOTL', label: 'Population, total' },
    birthRate: { code: 'SP.DYN.CBRT.IN', label: 'Birth rate, crude (per 1,000 people)' },
    deathRate: { code: 'SP.DYN.CDRT.IN', label: 'Death rate, crude (per 1,000 people)' }
  }
};

const GEO = {
  places: {
    name: 'Natural Earth - Populated Places (simple, 1:10m)',
    dataset: 'ne_10m_populated_places_simple',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_populated_places_simple.geojson',
    outFile: 'places.json'
  },
  countries: {
    name: 'Natural Earth - Admin 0 Countries (1:50m)',
    dataset: 'ne_50m_admin_0_countries',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson',
    outFile: 'countries-50m.json'
  }
};

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

class SourceUnavailableError extends Error {}
class DataValidationError extends Error {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const round = (value, decimals = 0) => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

async function fetchWithRetry(url, options = {}, attempts = 3, timeoutMs = 60000) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, {
        ...options,
        headers: { 'User-Agent': USER_AGENT, ...(options.headers || {}) },
        signal: AbortSignal.timeout(timeoutMs)
      });
      // 5xx / 429 are transient: retry. Other statuses are returned to the caller.
      if (response.status >= 500 || response.status === 429) {
        lastError = new Error(`HTTP ${response.status} for ${url}`);
        if (attempt < attempts) { await sleep(1500 * attempt * attempt); continue; }
        throw new SourceUnavailableError(lastError.message);
      }
      return response;
    } catch (error) {
      lastError = error;
      if (error instanceof SourceUnavailableError) throw error;
      if (attempt < attempts) { await sleep(1500 * attempt * attempt); continue; }
      throw new SourceUnavailableError(`Network error for ${url}: ${error.message}`);
    }
  }
  throw new SourceUnavailableError(lastError ? lastError.message : `Unable to fetch ${url}`);
}

async function readJsonIfExists(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`Corrupted existing file ${path.basename(filePath)}: ${error.message}`);
  }
}

async function writeFileAtomic(filePath, content) {
  const tempPath = `${filePath}.tmp-${process.pid}`;
  await fs.writeFile(tempPath, content);
  await fs.rename(tempPath, filePath);
}

function stableStringify(value) {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

/* ------------------------------------------------------------------ */
/* CSV parsing (RFC 4180 style, quoted fields supported)               */
/* ------------------------------------------------------------------ */

function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { current += '"'; i++; } else { inQuotes = false; }
      } else current += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { fields.push(current); current = ''; }
    else current += ch;
  }
  fields.push(current);
  return fields;
}

/* ------------------------------------------------------------------ */
/* 1. UN World Population Prospects 2024                               */
/* ------------------------------------------------------------------ */

function validateWpp(data, wppConfig) {
  const errors = [];
  const world = data.world;
  if (!world || !world.estimate || !world.projection) {
    errors.push('World aggregate rows are missing');
  } else {
    for (const key of ['estimate', 'projection']) {
      const w = world[key];
      const expectedYear = key === 'estimate' ? wppConfig.estimateYear : wppConfig.projectionYear;
      if (!w) continue;
      if (w.year !== expectedYear) errors.push(`World ${key} year is ${w.year}, expected ${expectedYear}`);
      if (!(w.population > 7e9 && w.population < 1e10)) errors.push(`World ${key} population out of plausible range: ${w.population}`);
      if (!(w.births > 100e6 && w.births < 180e6)) errors.push(`World ${key} births out of plausible range: ${w.births}`);
      if (!(w.deaths > 40e6 && w.deaths < 110e6)) errors.push(`World ${key} deaths out of plausible range: ${w.deaths}`);
      if (w.naturalChange !== w.births - w.deaths) errors.push(`World ${key} natural change mismatch`);
      // Population must be coherent with births and deaths (net migration is small at world level)
      if (Math.abs(w.naturalChange) > 150e6) errors.push(`World ${key} natural change implausibly large`);
    }
  }

  const countries = data.countries;
  if (!Array.isArray(countries) || countries.length < 230) {
    errors.push(`Expected ~237 countries/areas, found ${countries ? countries.length : 0}`);
  } else {
    const seen = new Set();
    const worldPopulation = world?.estimate?.population || 0;
    let sumPopulation = 0;
    let sumBirths = 0;
    let sumDeaths = 0;
    for (const country of countries) {
      if (!/^[A-Z]{3}$/.test(country.iso3 || '')) { errors.push(`Invalid ISO3 code: ${country.iso3}`); continue; }
      if (seen.has(country.iso3)) errors.push(`Duplicate ISO3 code: ${country.iso3}`);
      seen.add(country.iso3);

      for (const key of ['estimate', 'projection']) {
        const record = country[key];
        const expectedYear = key === 'estimate' ? wppConfig.estimateYear : wppConfig.projectionYear;
        if (!record) { errors.push(`${country.iso3}: missing ${key}`); continue; }
        if (record.year !== expectedYear) errors.push(`${country.iso3}: ${key} year ${record.year} != ${expectedYear}`);
        if (!Number.isFinite(record.population) || record.population <= 0) errors.push(`${country.iso3} ${key}: invalid population`);
        if (!Number.isFinite(record.births) || record.births < 0) errors.push(`${country.iso3} ${key}: invalid births`);
        if (!Number.isFinite(record.deaths) || record.deaths < 0) errors.push(`${country.iso3} ${key}: invalid deaths`);
        if (record.births > record.population || record.deaths > record.population) errors.push(`${country.iso3} ${key}: events exceed population`);
        if (!(record.cbr > 0 && record.cbr < 80)) errors.push(`${country.iso3} ${key}: implausible birth rate ${record.cbr}`);
        if (!(record.cdr > 0 && record.cdr < 45)) errors.push(`${country.iso3} ${key}: implausible death rate ${record.cdr}`);
        if (record.naturalChange !== record.births - record.deaths) errors.push(`${country.iso3} ${key}: natural change mismatch`);
        // Crude rates must be roughly consistent with counts / population
        const impliedCbr = (record.births / record.population) * 1000;
        const impliedCdr = (record.deaths / record.population) * 1000;
        if (Math.abs(impliedCbr - record.cbr) > Math.max(0.75, record.cbr * 0.08)) {
          errors.push(`${country.iso3} ${key}: birth rate ${record.cbr} inconsistent with counts (${impliedCbr.toFixed(2)})`);
        }
        if (Math.abs(impliedCdr - record.cdr) > Math.max(0.75, record.cdr * 0.08)) {
          errors.push(`${country.iso3} ${key}: death rate ${record.cdr} inconsistent with counts (${impliedCdr.toFixed(2)})`);
        }
        if (key === 'estimate') {
          sumPopulation += record.population;
          sumBirths += record.births;
          sumDeaths += record.deaths;
        }
      }
    }

    // The sum of all countries must be close to the published World aggregate:
    // this catches column shifts, filtering errors or truncated files.
    if (worldPopulation > 0) {
      const popGap = Math.abs(sumPopulation - worldPopulation) / worldPopulation;
      const birthGap = Math.abs(sumBirths - world.estimate.births) / world.estimate.births;
      const deathGap = Math.abs(sumDeaths - world.estimate.deaths) / world.estimate.deaths;
      if (popGap > 0.02) errors.push(`Sum of countries population differs from World by ${(popGap * 100).toFixed(2)}%`);
      if (birthGap > 0.03) errors.push(`Sum of countries births differs from World by ${(birthGap * 100).toFixed(2)}%`);
      if (deathGap > 0.03) errors.push(`Sum of countries deaths differs from World by ${(deathGap * 100).toFixed(2)}%`);
    }
  }

  if (errors.length > 0) {
    throw new DataValidationError(`WPP validation failed (${errors.length} issue(s)):\n  - ` + errors.slice(0, 12).join('\n  - '));
  }
  return true;
}

function wppRecord(fields, idx, year) {
  const num = (column) => Number(fields[idx[column]]);
  const population = Math.round(num('TPopulation1July') * 1000);
  const births = Math.round(num('Births') * 1000);
  const deaths = Math.round(num('Deaths') * 1000);
  return {
    year,
    population,
    births,
    deaths,
    naturalChange: births - deaths,
    cbr: round(num('CBR'), 3),
    cdr: round(num('CDR'), 3)
  };
}

async function downloadAndParseWpp(wppConfig) {
  // The CSV is ~17 MB: allow a generous timeout (3 attempts).
  const response = await fetchWithRetry(wppConfig.fileUrl, {}, 3, 240000);
  if (!response.ok || !response.body) {
    throw new SourceUnavailableError(`WPP download failed: HTTP ${response.status}`);
  }
  const headers = {
    etag: response.headers.get('etag') || null,
    lastModified: response.headers.get('last-modified') || null,
    contentLength: Number(response.headers.get('content-length')) || null
  };

  const years = new Set([wppConfig.estimateYear, wppConfig.projectionYear]);
  const records = new Map(); // iso3 -> { iso3, iso2, name, [year]: {...} }
  let world = null;
  let header = null;
  const idx = {};
  let rowCount = 0;

  try {
    const stream = Readable.fromWeb(response.body).pipe(zlib.createGunzip());
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

    for await (const line of rl) {
      if (!header) {
        header = parseCsvLine(line.replace(/^\uFEFF/, ''));
        header.forEach((name, i) => { idx[name] = i; });
        const required = ['LocID', 'ISO3_code', 'ISO2_code', 'Location', 'LocTypeID', 'LocTypeName', 'Variant', 'Time',
          'TPopulation1July', 'Births', 'Deaths', 'CBR', 'CDR'];
        const missing = required.filter((column) => !(column in idx));
        if (missing.length > 0) {
          throw new DataValidationError(`WPP CSV header is missing column(s): ${missing.join(', ')}`);
        }
        continue;
      }
      // Only the requested years matter; quick pre-filter avoids parsing every row fully
      const fields = parseCsvLine(line);
      if (fields.length !== header.length) continue;
      const year = Number(fields[idx.Time]);
      if (!years.has(year)) continue;

      const locType = fields[idx.LocTypeID];
      if (locType === '1' && fields[idx.Location] === 'World') {
        if (!world) world = { name: 'World' };
        world[year === wppConfig.estimateYear ? 'estimate' : 'projection'] = wppRecord(fields, idx, year);
        rowCount++;
      } else if (locType === '4' && fields[idx.ISO3_code]) {
        const iso3 = fields[idx.ISO3_code];
        if (!records.has(iso3)) {
          records.set(iso3, { iso3, iso2: fields[idx.ISO2_code] || null, name: fields[idx.Location] });
        }
        const record = records.get(iso3);
        record[year === wppConfig.estimateYear ? 'estimate' : 'projection'] = wppRecord(fields, idx, year);
        rowCount++;
      }
    }
  } catch (error) {
    if (error instanceof DataValidationError) throw error;
    throw new DataValidationError(`WPP file could not be decoded (corrupted or not a gzip CSV): ${error.message}`);
  }

  if (!world || !world.estimate || !world.projection) {
    throw new DataValidationError('WPP file did not contain the World aggregate for the requested years');
  }
  if (rowCount < 400) {
    throw new DataValidationError(`WPP file looks truncated: only ${rowCount} relevant rows found`);
  }

  const data = {
    revision: wppConfig.revision,
    estimateYear: wppConfig.estimateYear,
    projectionYear: wppConfig.projectionYear,
    world: { estimate: world.estimate, projection: world.projection },
    countries: [...records.values()].sort((a, b) => a.iso3.localeCompare(b.iso3))
  };
  validateWpp(data, wppConfig);
  return { data, headers };
}

/** Checks whether the remote WPP file differs from the state we already applied. */
async function checkWppForUpdate(wppConfig, state) {
  const saved = state?.wpp;
  if (!saved || !saved.etag || String(saved.revision) !== wppConfig.revision) {
    return { updateAvailable: true, headers: null };
  }
  const response = await fetchWithRetry(wppConfig.fileUrl, {
    method: 'HEAD',
    headers: { 'If-None-Match': saved.etag }
  }, 3, 30000);
  if (response.status === 304) return { updateAvailable: false, headers: saved };
  if (!response.ok) throw new SourceUnavailableError(`WPP version check failed: HTTP ${response.status}`);
  const etag = response.headers.get('etag');
  const lastModified = response.headers.get('last-modified');
  const sameEtag = etag && etag === saved.etag;
  const sameDate = !etag && lastModified && lastModified === saved.lastModified;
  if (sameEtag || sameDate) return { updateAvailable: false, headers: saved };
  return {
    updateAvailable: true,
    headers: {
      etag,
      lastModified: lastModified || null,
      contentLength: Number(response.headers.get('content-length')) || null
    }
  };
}

/**
 * Returns the most recent World Population Prospects revision announced by the
 * UN Data Portal (for instance 2024, or a future 2026 revision once published).
 */
async function fetchLatestWppRevision() {
  const response = await fetchWithRetry(WPP.sourcesUrl, { headers: { Accept: 'application/json' } }, 2, 30000);
  if (!response.ok) throw new SourceUnavailableError(`UN Data Portal sources: HTTP ${response.status}`);
  let payload;
  try {
    payload = await response.json();
  } catch (error) {
    throw new DataValidationError(`UN Data Portal sources: invalid JSON (${error.message})`);
  }
  const rows = Array.isArray(payload) ? payload : payload.data;
  if (!Array.isArray(rows)) throw new DataValidationError('UN Data Portal sources: unexpected response');
  const years = rows
    .filter((row) => row && row.name === 'World Population Prospects' && Number.isFinite(Number(row.sourceYear)))
    .map((row) => Number(row.sourceYear));
  return years.length ? Math.max(...years) : null;
}

/* ------------------------------------------------------------------ */
/* 2. World Bank Open Data API                                         */
/* ------------------------------------------------------------------ */

async function fetchWbJson(url) {
  const response = await fetchWithRetry(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new SourceUnavailableError(`World Bank API HTTP ${response.status} for ${url}`);
  let payload;
  try {
    payload = await response.json();
  } catch (error) {
    throw new DataValidationError(`World Bank API returned invalid JSON for ${url}`);
  }
  if (!Array.isArray(payload)) {
    throw new DataValidationError(`Unexpected World Bank response structure for ${url}`);
  }
  return payload;
}

async function fetchWorldBank() {
  // 2a. Country metadata (region, capital, coordinates)
  const metaPayload = await fetchWbJson(`${WB.apiUrl}/country?format=json&per_page=400`);
  const rawCountries = metaPayload[1] || [];
  const economies = new Map(); // iso3 -> metadata
  for (const c of rawCountries) {
    if (!c || !c.id || !c.region || c.region.id === 'NA' || c.region.id === 'Aggregates') continue;
    const lat = Number(c.latitude);
    const lon = Number(c.longitude);
    economies.set(c.id, {
      iso3: c.id,
      iso2: c.iso2Code,
      name: c.name,
      region: c.region.value || null,
      incomeLevel: c.incomeLevel ? c.incomeLevel.value : null,
      capital: {
        city: c.capitalCity || null,
        lat: Number.isFinite(lat) ? round(lat, 4) : null,
        lon: Number.isFinite(lon) ? round(lon, 4) : null
      }
    });
  }

  // 2b. Indicators: latest non-null value per economy
  const countries = {};
  for (const [iso3, meta] of economies) {
    countries[iso3] = {
      population: null,
      birthRate: null,
      deathRate: null,
      capital: meta.capital
    };
  }

  const indicatorMeta = {};
  let sourceLastUpdated = null;

  for (const [key, indicator] of Object.entries(WB.indicators)) {
    let page = 1;
    let pages = 1;
    const latest = new Map(); // iso3 -> { year, value }

    do {
      const url =
        `${WB.apiUrl}/country/all/indicator/${indicator.code}?format=json&date=2021:${CURRENT_YEAR + 1}` +
        `&per_page=20000&page=${page}`;
      const payload = await fetchWbJson(url);
      const pageMeta = payload[0] || {};
      pages = Number(pageMeta.pages) || 1;
      if (pageMeta.lastupdated) sourceLastUpdated = pageMeta.lastupdated;

      for (const row of payload[1] || []) {
        if (!row || row.value === null || row.value === undefined) continue;
        const iso3 = row.countryiso3code;
        if (!iso3 || !countries[iso3]) continue;
        const value = Number(row.value);
        const year = Number(row.date);
        if (!Number.isFinite(value) || !Number.isFinite(year)) continue;
        const current = latest.get(iso3);
        if (!current || year > current.year) latest.set(iso3, { year, value });
      }
      page++;
    } while (page <= pages && page <= 10);

    for (const [iso3, entry] of latest) {
      countries[iso3][key] = { value: round(entry.value, key === 'population' ? 0 : 3), year: entry.year };
    }
    const years = [...latest.values()].map((e) => e.year);
    indicatorMeta[key] = {
      code: indicator.code,
      label: indicator.label,
      latestYear: years.length ? Math.max(...years) : null,
      countriesWithValue: latest.size
    };
  }

  const data = {
    sourceLastUpdated,
    indicators: indicatorMeta,
    countries
  };

  validateWorldBank(data);
  return { data, headers: { lastUpdated: sourceLastUpdated } };
}

function validateWorldBank(data) {
  const errors = [];
  const isoList = Object.keys(data.countries || {});
  if (isoList.length < 180) errors.push(`Expected ~217 economies, found ${isoList.length}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.sourceLastUpdated || '')) errors.push('Missing source lastupdated date');

  for (const [key, meta] of Object.entries(data.indicators || {})) {
    if (meta.countriesWithValue < 170) errors.push(`${key}: only ${meta.countriesWithValue} economies with a value`);
    if (!(meta.latestYear >= 2020 && meta.latestYear <= CURRENT_YEAR + 1)) errors.push(`${key}: implausible latest year ${meta.latestYear}`);
  }

  for (const iso3 of isoList) {
    const record = data.countries[iso3];
    if (record.population) {
      if (!(record.population.value > 0 && record.population.value < 2e9)) errors.push(`${iso3}: implausible population`);
      if (!(record.population.year >= 2020 && record.population.year <= CURRENT_YEAR + 1)) errors.push(`${iso3}: implausible population year`);
    }
    for (const key of ['birthRate', 'deathRate']) {
      if (record[key]) {
        if (!(record[key].value > 0 && record[key].value < 80)) errors.push(`${iso3}: implausible ${key} ${record[key].value}`);
        if (!(record[key].year >= 2020 && record[key].year <= CURRENT_YEAR + 1)) errors.push(`${iso3}: implausible ${key} year`);
      }
    }
  }

  if (errors.length > 0) {
    throw new DataValidationError(`World Bank validation failed (${errors.length} issue(s)):\n  - ` + errors.slice(0, 12).join('\n  - '));
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* 3. Natural Earth geographic data                                    */
/* ------------------------------------------------------------------ */

function validatePlaces(places) {
  const countries = Object.keys(places || {});
  const total = countries.reduce((sum, key) => sum + places[key].length, 0);
  if (total < 6000) throw new DataValidationError(`Places dataset too small (${total} places)`);
  if (countries.length < 200) throw new DataValidationError(`Places dataset covers only ${countries.length} territories`);
  for (const key of countries) {
    if (!/^[A-Z]{2}$/.test(key)) throw new DataValidationError(`Invalid ISO2 key in places: ${key}`);
    for (const place of places[key]) {
      const [lat, lon, pop] = place;
      if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)) throw new DataValidationError(`Invalid coordinates in places: ${key}`);
      if (!(pop > 0)) throw new DataValidationError(`Invalid population in places: ${key}`);
    }
  }
  return { countries: countries.length, places: total };
}

function transformPlaces(raw) {
  const map = {};
  for (const feature of raw.features || []) {
    const props = feature.properties || {};
    const iso2 = props.iso_a2;
    const pop = Number(props.pop_max);
    const lon = Number(feature.geometry?.coordinates?.[0]);
    const lat = Number(feature.geometry?.coordinates?.[1]);
    if (!/^[A-Z]{2}$/.test(iso2 || '')) continue;
    if (!(pop > 0)) continue;
    if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)) continue;
    if (!map[iso2]) map[iso2] = [];
    map[iso2].push([round(lat, 2), round(lon, 2), Math.round(pop)]);
  }
  for (const key of Object.keys(map)) map[key].sort((a, b) => b[2] - a[2]);
  return map;
}

function validateCountriesGeo(geo) {
  const features = geo.features || [];
  if (features.length < 200) throw new DataValidationError(`Countries dataset too small (${features.length} features)`);
  let withIso = 0;
  for (const feature of features) {
    const props = feature.properties || {};
    const geometry = feature.geometry;
    if (!geometry || !['Polygon', 'MultiPolygon'].includes(geometry.type)) throw new DataValidationError('Unsupported geometry type');
    if (/^[A-Z]{3}$/.test(props.iso3 || '')) withIso++;
    else throw new DataValidationError(`Country feature without valid ISO3: ${props.name}`);
  }
  if (withIso < 200) throw new DataValidationError('Countries dataset has too few ISO3-coded features');
  return { features: features.length, withIso };
}

function roundCoordinates(coords) {
  if (typeof coords[0] === 'number') return [round(coords[0], 2), round(coords[1], 2)];
  return coords.map(roundCoordinates);
}

function transformCountries(raw) {
  const features = [];
  for (const feature of raw.features || []) {
    const props = feature.properties || {};
    const geometry = feature.geometry;
    if (!geometry || !['Polygon', 'MultiPolygon'].includes(geometry.type)) continue;
    let iso3 = props.ISO_A3_EH && props.ISO_A3_EH !== '-99' ? props.ISO_A3_EH : props.ADM0_A3;
    if (iso3 === 'KOS') iso3 = 'XKX'; // WPP/ISO3 code for Kosovo
    if (!/^[A-Z]{3}$/.test(iso3 || '')) continue;
    features.push({
      type: 'Feature',
      properties: {
        iso3,
        name: props.NAME_EN || props.NAME || iso3,
        nameFr: props.NAME_FR || null
      },
      geometry: { type: geometry.type, coordinates: roundCoordinates(geometry.coordinates) }
    });
  }
  return { type: 'FeatureCollection', features };
}

async function updateGeoSource(sourceKey, cachedGeo, state) {
  const config = GEO[sourceKey];
  const saved = state?.[sourceKey];
  const hasCache = Boolean(cachedGeo && cachedGeo.content);
  const headers = {};
  if (!FORCE && saved?.etag && hasCache) headers['If-None-Match'] = saved.etag;

  const response = await fetchWithRetry(config.url, { headers });
  if (response.status === 304 && hasCache) {
    return { status: 'unchanged', content: cachedGeo.content, headers: saved, validator: cachedGeo.validator };
  }
  if (!response.ok) throw new SourceUnavailableError(`${config.name}: HTTP ${response.status}`);

  let raw;
  try {
    raw = await response.json();
  } catch (error) {
    throw new DataValidationError(`${config.name}: invalid JSON (${error.message})`);
  }
  if (!raw || raw.type !== 'FeatureCollection' || !Array.isArray(raw.features)) {
    throw new DataValidationError(`${config.name}: unexpected GeoJSON structure`);
  }

  const content = sourceKey === 'places' ? transformPlaces(raw) : transformCountries(raw);
  const validator = sourceKey === 'places' ? validatePlaces(content) : validateCountriesGeo(content);
  const newHeaders = {
    etag: response.headers.get('etag') || null,
    lastModified: response.headers.get('last-modified') || null
  };
  return { status: 'updated', content, headers: newHeaders, validator };
}

/* ------------------------------------------------------------------ */
/* 4. Merge + write                                                    */
/* ------------------------------------------------------------------ */

function mergeDemographics({ wpp, wb, geoCountries, places, meta }) {
  const nameFrByIso = new Map();
  for (const feature of geoCountries.features) {
    if (feature.properties.nameFr) nameFrByIso.set(feature.properties.iso3, feature.properties.nameFr);
  }

  const countries = wpp.countries.map((country) => {
    const bank = wb.countries[country.iso3] || null;
    return {
      iso3: country.iso3,
      iso2: country.iso2,
      name: country.name,
      nameFr: nameFrByIso.get(country.iso3) || null,
      estimate: country.estimate,
      projection: country.projection,
      worldBank: bank
        ? {
            population: bank.population,
            birthRate: bank.birthRate,
            deathRate: bank.deathRate,
            capital: bank.capital || null
          }
        : null
    };
  });

  const matched = countries.filter((c) => c.worldBank).length;
  const placesCountries = countries.filter((c) => c.iso2 && places[c.iso2]?.length > 0).length;

  return {
    meta: {
      ...meta,
      counts: {
        wppCountries: wpp.countries.length,
        worldBankCountries: Object.keys(wb.countries).length,
        matchedCountries: matched,
        placesCountries
      }
    },
    world: wpp.world,
    countries
  };
}

/* ------------------------------------------------------------------ */
/* Main                                                               */
/* ------------------------------------------------------------------ */

async function main() {
  const startedAt = new Date();
  await fs.mkdir(DATA_DIR, { recursive: true });

  const paths = {
    wpp: path.join(DATA_DIR, 'wpp.json'),
    wb: path.join(DATA_DIR, 'worldbank.json'),
    places: path.join(DATA_DIR, 'places.json'),
    countries: path.join(DATA_DIR, 'countries-50m.json'),
    demographics: path.join(DATA_DIR, 'demographics.json'),
    state: path.join(DATA_DIR, 'source-state.json')
  };

  const oldState = (await readJsonIfExists(paths.state)) || {};
  const report = [];
  const log = (msg) => console.log(msg);
  const warnings = [];

  const existing = {
    wpp: await readJsonIfExists(paths.wpp),
    wb: await readJsonIfExists(paths.wb),
    places: await readJsonIfExists(paths.places),
    countries: await readJsonIfExists(paths.countries),
    demographics: await readJsonIfExists(paths.demographics)
  };

  const nextState = {
    version: 2,
    wpp: oldState.wpp || null,
    worldbank: oldState.worldbank || null,
    places: oldState.places || null,
    countries: oldState.countries || null
  };

  /* ---------- 1. UN World Population Prospects ---------- */
  let wpp = existing.wpp;
  let wppChanged = false;
  const previousRevision = oldState.wpp?.revision ? Number(oldState.wpp.revision) : null;
  let wppConfig = WPP.source(previousRevision || WPP.pinnedRevision);
  let canReuse = Boolean(wpp && oldState.wpp && String(oldState.wpp.revision) === wppConfig.revision);

  // 1a. Look for a newer official revision (UN Data Portal lists every source revision).
  try {
    const latestRevision = await fetchLatestWppRevision();
    if (latestRevision && latestRevision > Number(wppConfig.revision)) {
      const candidate = WPP.source(latestRevision);
      const probe = await fetchWithRetry(candidate.fileUrl, { method: 'HEAD' }, 1, 30000);
      if (probe.ok) {
        log(`WPP: revision ${latestRevision} announced by the UN Data Portal and its CSV is available - switching from ${wppConfig.revision}`);
        report.push(['ONU - Data Portal (revisions)', 'Nouvelle revision detectee', `WPP ${latestRevision} (precedente : ${wppConfig.revision})`]);
        wppConfig = candidate;
        canReuse = false;
      } else {
        warnings.push(`WPP ${latestRevision} est annoncee mais son fichier CSV n'est pas encore disponible (HTTP ${probe.status}) - revision ${wppConfig.revision} conservee`);
        report.push(['ONU - Data Portal (revisions)', 'Nouvelle revision pas encore publiable', `WPP ${latestRevision} : HTTP ${probe.status}`]);
      }
    } else {
      report.push(['ONU - Data Portal (revisions)', 'Inchangee', `derniere revision WPP : ${latestRevision ?? 'inconnue'}`]);
    }
  } catch (error) {
    warnings.push(`UN Data Portal (revisions) : ${error.message} - revision ${wppConfig.revision} conservee`);
    report.push(['ONU - Data Portal (revisions)', 'Verification impossible', error.message]);
  }

  // 1b. Is a new file available for the selected revision? (HTTP 304 / same ETag = no download)
  const switchingRevision = !canReuse && previousRevision !== null && Number(wppConfig.revision) !== previousRevision;
  let needWppDownload = FORCE || !canReuse;
  let wppCheckFailed = false;

  if (needWppDownload) {
    log(`WPP: full download required (revision ${wppConfig.revision})`);
  } else {
    try {
      const check = await checkWppForUpdate(wppConfig, oldState);
      if (!check.updateAvailable) {
        log('WPP: no new version (ETag identical / HTTP 304) - keeping current extract');
        report.push([`UN WPP ${wppConfig.revision} (CSV)`, 'Inchangee', 'ETag identique (304)']);
      } else {
        needWppDownload = true;
        log('WPP: new file version detected (ETag changed), downloading...');
      }
    } catch (error) {
      wppCheckFailed = true;
      warnings.push(`WPP ${wppConfig.revision}: ${error.message} - donnees precedentes conservees`);
      report.push([`UN WPP ${wppConfig.revision} (CSV)`, 'Verification impossible - ancienne version conservee', error.message]);
      log(`WPP ${wppConfig.revision}: ${error.message} - keeping previously published data`);
    }
  }

  // 1c. Download, parse and validate. Old files are only replaced after validation.
  if (needWppDownload && !wppCheckFailed) {
    try {
      const started = Date.now();
      const { data, headers } = await downloadAndParseWpp(wppConfig);
      const sameAsExisting = Boolean(wpp) && stableStringify(wpp) === stableStringify(data);
      wpp = data;
      wppChanged = !sameAsExisting;
      nextState.wpp = {
        revision: wppConfig.revision,
        etag: headers.etag,
        lastModified: headers.lastModified,
        contentLength: headers.contentLength,
        // "retrievedAt" = when the published content last changed (not just re-checked)
        retrievedAt: sameAsExisting && oldState.wpp?.retrievedAt ? oldState.wpp.retrievedAt : startedAt.toISOString()
      };
      log(`WPP ${wppConfig.revision}: downloaded and validated in ${((Date.now() - started) / 1000).toFixed(1)}s ` +
        `(${data.countries.length} countries, world ${wppConfig.estimateYear} = ${data.world.estimate.population.toLocaleString('en-US')})`);
      report.push([
        `UN WPP ${wppConfig.revision} (CSV)`,
        wppChanged ? 'Mise a jour' : 'Inchangee',
        `${data.countries.length} pays, estimation ${wppConfig.estimateYear} / projection ${wppConfig.projectionYear}`
      ]);
    } catch (error) {
      if (error instanceof DataValidationError && !switchingRevision) {
        // The same revision now serves invalid content: never replace existing data, fail loudly.
        throw error;
      }
      if (!wpp) throw error;
      // Network failure or a new revision that is not usable yet: keep what was published.
      warnings.push(`WPP ${wppConfig.revision}: ${error.message} - version precedente conservee`);
      report.push([`UN WPP ${wppConfig.revision} (CSV)`, 'Echec - ancienne version conservee', error.message]);
      log(`WPP ${wppConfig.revision}: ${error.message} - keeping previously published data`);
      if (switchingRevision && previousRevision !== null) {
        wppConfig = WPP.source(previousRevision);
      }
    }
  }

  if (!wpp) throw new Error('No WPP data available (download failed and no previous data exists)');

  /* ---------- 2. World Bank ---------- */
  let wb = existing.wb;
  let wbChanged = false;
  try {
    const { data, headers } = await fetchWorldBank();
    const sameAsExisting = Boolean(wb) && stableStringify(wb) === stableStringify(data);
    wb = data;
    wbChanged = !sameAsExisting;
    if (sameAsExisting && oldState.worldbank) {
      nextState.worldbank = oldState.worldbank;
    } else {
      nextState.worldbank = {
        sourceLastUpdated: headers.lastUpdated,
        retrievedAt: startedAt.toISOString()
      };
    }
    log(`World Bank: ${Object.keys(data.countries).length} economies - source lastupdated ${data.sourceLastUpdated} ` +
      `(${wbChanged ? 'updated' : 'unchanged'})`);
    report.push(['Banque mondiale (API)', wbChanged ? 'Mise à jour' : 'Inchangée', `lastupdated ${data.sourceLastUpdated}`]);
  } catch (error) {
    if (!wb) {
      // No previous World Bank data: if the data is invalid this is fatal, otherwise also fatal (core source)
      throw new Error(`World Bank data unavailable and no previous data exists: ${error.message}`);
    }
    warnings.push(`World Bank: ${error.message} - données précédentes conservées`);
    report.push(['Banque mondiale (API)', 'Échec - ancienne version conservée', error.message]);
    log(`World Bank: ${error.message} - keeping previously published data`);
  }

  /* ---------- 3. Natural Earth ---------- */
  const geoResults = {};
  for (const key of ['places', 'countries']) {
    const cached = { content: existing[key], validator: null };
    try {
      const result = await updateGeoSource(key, cached, oldState);
      geoResults[key] = result;
      if (result.status === 'unchanged') {
        nextState[key] = oldState[key];
        log(`${key}: no new version (HTTP 304) - keeping current file`);
        report.push([GEO[key].name, 'Inchangée', 'ETag identique (304)']);
      } else {
        const digest = sha256(JSON.stringify(result.content));
        const sameAsExisting = Boolean(existing[key]) && oldState[key]?.sha256 === digest;
        nextState[key] = {
          etag: result.headers.etag,
          lastModified: result.headers.lastModified,
          sha256: digest,
          validator: result.validator,
          retrievedAt: sameAsExisting && oldState[key]?.retrievedAt ? oldState[key].retrievedAt : startedAt.toISOString()
        };
        log(`${key}: downloaded and validated (${JSON.stringify(result.validator)})`);
        report.push([GEO[key].name, sameAsExisting ? 'Inchangée' : 'Mise à jour', JSON.stringify(result.validator)]);
      }
    } catch (error) {
      if (error instanceof DataValidationError) throw error;
      if (!cached.content) throw new Error(`${GEO[key].name} unavailable and no previous file exists: ${error.message}`);
      geoResults[key] = { status: 'fallback', content: cached.content, validator: oldState[key]?.validator || null };
      nextState[key] = oldState[key] || null;
      warnings.push(`${GEO[key].name}: ${error.message} - fichier précédent conservé`);
      report.push([GEO[key].name, 'Échec réseau - ancien fichier conservé', error.message]);
      log(`${GEO[key].name}: ${error.message} - keeping previously published file`);
    }
  }

  const places = geoResults.places.content;
  const countriesGeo = geoResults.countries.content;
  if (!places || !countriesGeo) throw new Error('Geographic reference data is missing');

  const placesChanged = geoResults.places.status === 'updated' && nextState.places?.sha256 !== oldState.places?.sha256;
  const countriesChanged = geoResults.countries.status === 'updated' && nextState.countries?.sha256 !== oldState.countries?.sha256;

  /* ---------- 4. Nothing to do? ---------- */
  const anyChange = wppChanged || wbChanged || placesChanged || countriesChanged || !existing.demographics;
  if (!anyChange && existing.demographics && oldState.wpp && oldState.places && oldState.countries) {
    // Content is identical. Persist refreshed validators (ETag, sha256...) only when
    // they really changed, so that a routine re-check is a true no-op (nothing written,
    // nothing committed). lastRunAt / contentHash keep describing the last published update.
    const candidateState = {
      ...nextState,
      lastRunAt: oldState.lastRunAt || null,
      contentHash: oldState.contentHash || existing.demographics.meta?.contentHash || null
    };
    const validatorsChanged = stableStringify(candidateState) !== stableStringify(oldState);
    if (validatorsChanged) {
      await writeFileAtomic(paths.state, JSON.stringify(candidateState, null, 2) + '\n');
      log('No data changes detected - source validators refreshed, published data left untouched.');
    } else {
      log('No data changes detected - nothing written, nothing to publish.');
    }
    await writeSummary({ changed: false, report, warnings, generatedAt: existing.demographics.meta?.generatedAt });
    return;
  }

  /* ---------- 5. Merge, validate and write atomically ---------- */
  const metaBase = existing.demographics?.meta || {};
  const wppInfo = nextState.wpp || {};
  const wbInfo = nextState.worldbank || {};

  const meta = {
    schemaVersion: 2,
    generatedAt: startedAt.toISOString(),
    referenceYears: { estimate: wppConfig.estimateYear, projection: wppConfig.projectionYear },
    sources: {
      wpp: {
        name: `${WPP.name} ${wppConfig.revision}`,
        revision: wppConfig.revision,
        edition: wppConfig.edition,
        publisher: WPP.publisher,
        variant: WPP.variant,
        pageUrl: WPP.pageUrl,
        fileUrl: wppConfig.fileUrl,
        fileLastModified: wppInfo.lastModified || metaBase.sources?.wpp?.fileLastModified || null,
        fileEtag: wppInfo.etag || null,
        retrievedAt: wppInfo.retrievedAt || metaBase.sources?.wpp?.retrievedAt || null,
        estimatesPeriod: wppConfig.estimatesPeriod,
        projectionsPeriod: wppConfig.projectionsPeriod,
        estimatesNote: `${wppConfig.estimateYear} is the last year estimated by the UN (1950-${wppConfig.estimateYear}); later years are projections.`,
        citation: wppConfig.citation
      },
      worldBank: {
        name: WB.name,
        pageUrl: WB.pageUrl,
        apiUrl: WB.apiUrl,
        sourceLastUpdated: wb.sourceLastUpdated || wbInfo.sourceLastUpdated || null,
        retrievedAt: wbInfo.retrievedAt || metaBase.sources?.worldBank?.retrievedAt || null,
        indicators: Object.fromEntries(
          Object.entries(wb.indicators).map(([key, info]) => [key, { code: info.code, label: info.label, latestYear: info.latestYear }])
        )
      },
      places: {
        name: GEO.places.name,
        dataset: GEO.places.dataset,
        sourceUrl: GEO.places.url,
        retrievedAt: nextState.places?.retrievedAt || metaBase.sources?.places?.retrievedAt || null,
        license: 'Public domain (Natural Earth)',
        ...(nextState.places?.validator || {})
      },
      countries: {
        name: GEO.countries.name,
        dataset: GEO.countries.dataset,
        sourceUrl: GEO.countries.url,
        retrievedAt: nextState.countries?.retrievedAt || metaBase.sources?.countries?.retrievedAt || null,
        license: 'Public domain (Natural Earth)',
        ...(nextState.countries?.validator || {})
      }
    }
  };

  const demographics = mergeDemographics({ wpp, wb, geoCountries: countriesGeo, places, meta });

  // Final sanity check on the merged output before replacing anything
  if (demographics.countries.length < 230) throw new DataValidationError('Merged dataset has too few countries');
  if (!demographics.world?.estimate?.population) throw new DataValidationError('Merged dataset has no world estimate');
  if (demographics.meta.counts.matchedCountries < 180) throw new DataValidationError('Too few countries matched with World Bank data');

  const contentHash = sha256(stableStringify({
    world: demographics.world,
    countries: demographics.countries,
    sources: {
      wpp: demographics.meta.sources.wpp.fileEtag,
      wb: demographics.meta.sources.worldBank.sourceLastUpdated,
      places: nextState.places?.sha256,
      countries: nextState.countries?.sha256
    }
  }));
  demographics.meta.contentHash = contentHash;

  if (existing.demographics?.meta?.contentHash === contentHash) {
    // Same merged content (for instance a source was re-downloaded but did not change):
    // keep published data as is and only persist the validators if they changed.
    // lastRunAt / generatedAt are not touched: the published update date stays truthful.
    const candidateState = {
      ...nextState,
      lastRunAt: oldState.lastRunAt || null,
      contentHash
    };
    if (stableStringify(candidateState) !== stableStringify(oldState)) {
      await writeFileAtomic(paths.state, JSON.stringify(candidateState, null, 2) + '\n');
      log('Content hash unchanged - published data left untouched, source validators refreshed.');
    } else {
      log('Content hash unchanged - published data left untouched, nothing to publish.');
    }
    await writeSummary({ changed: false, report, warnings, generatedAt: existing.demographics.meta.generatedAt });
    return;
  }

  nextState.lastRunAt = startedAt.toISOString();
  nextState.contentHash = contentHash;

  // Only rewrite files whose content changed; write to temp files first, then rename.
  const writes = [];
  if (wppChanged) writes.push([paths.wpp, JSON.stringify(wpp)]);
  if (wbChanged) writes.push([paths.wb, JSON.stringify(wb)]);
  if (placesChanged) writes.push([paths.places, JSON.stringify(places)]);
  if (countriesChanged) writes.push([paths.countries, JSON.stringify(countriesGeo)]);
  writes.push([paths.demographics, JSON.stringify(demographics)]);
  writes.push([paths.state, JSON.stringify(nextState, null, 2) + '\n']);

  for (const [filePath, content] of writes) {
    await writeFileAtomic(filePath, content);
  }

  log(`Done in ${((Date.now() - startedAt.getTime()) / 1000).toFixed(1)}s - updated: ${writes.map(([p]) => path.basename(p)).join(', ')}`);
  for (const warning of warnings) log(`WARNING: ${warning}`);
  await writeSummary({ changed: true, report, warnings, generatedAt: meta.generatedAt, demographics });
}

async function writeSummary({ changed, report, warnings, generatedAt, demographics, error }) {
  const lines = [];
  lines.push('## HUMANITY - Mise à jour des données démographiques');
  lines.push('');
  if (error) {
    lines.push(`**Échec de la mise à jour** : ${error}`);
    lines.push('');
    lines.push('Les données précédemment publiées n\'ont pas été modifiées.');
  } else if (changed) {
    lines.push(`**Données mises à jour** - ${generatedAt}`);
    if (demographics?.meta?.counts) {
      const c = demographics.meta.counts;
      lines.push('');
      lines.push(`- Pays/territoires ONU : ${c.wppCountries}`);
      lines.push(`- Économies Banque mondiale : ${c.worldBankCountries} (${c.matchedCountries} pays appariés)`);
      lines.push(`- Territoires avec villes (Natural Earth) : ${c.placesCountries}`);
    }
  } else {
    lines.push(`**Aucune nouvelle donnée** - dernière mise à jour : ${generatedAt || 'n/a'}`);
  }
  lines.push('');
  lines.push('| Source | Statut | Détail |');
  lines.push('|---|---|---|');
  for (const [source, status, detail] of report || []) {
    lines.push(`| ${String(source).replace(/\|/g, '/')} | ${status} | ${String(detail || '').replace(/\|/g, '/').replace(/\n/g, ' ')} |`);
  }
  if (warnings && warnings.length) {
    lines.push('');
    lines.push('### Avertissements');
    for (const warning of warnings) lines.push(`- ${warning}`);
  }
  lines.push('');
  const text = lines.join('\n') + '\n';
  if (process.env.GITHUB_STEP_SUMMARY) {
    try { await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, text); } catch { /* non fatal */ }
  }
}

main().catch(async (error) => {
  console.error('\nBUILD FAILED:', error.message);
  console.error('Existing files in data/ were left untouched.');
  await writeSummary({ changed: false, report: [], warnings: [], error: error.message }).catch(() => {});
  process.exit(1);
});
