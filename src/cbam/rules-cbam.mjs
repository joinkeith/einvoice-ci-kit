/**
 * EU CBAM (Regulation (EU) 2023/956, Omnibus (EU) 2025/2083, and Implementing
 * Regulation (EU) 2025/2621) import ledger validation rules.
 *
 * Pure zero-dependency Node.js ESM using exact BigInt arithmetic (scale = 10^4).
 */

import { parseDecimal, formatDecimal, ZERO } from '../shared/decimal.mjs';

export const EU27_COUNTRIES = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI',
  'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU',
  'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
]);

export const EFTA_ETS_EXEMPT_COUNTRIES = new Set(['IS', 'LI', 'NO', 'CH']);

export const CBAM_EXEMPT_COUNTRIES = new Set([
  ...EU27_COUNTRIES,
  ...EFTA_ETS_EXEMPT_COUNTRIES,
]);

// EU customs EORI country prefixes (EU27 + EL for Greece + XI for Northern Ireland)
const EU_EORI_PREFIXES = new Set([...EU27_COUNTRIES, 'EL', 'XI']);

export const MASS_SECTORS = new Set([
  'iron_steel',
  'aluminium',
  'cement',
  'fertilizers',
]);

export const NON_EXEMPT_SECTORS = new Set(['electricity', 'hydrogen']);

// 50.0000 tonnes and 40.0000 tonnes (80% warning) at BigInt scale 10^4 (exported API)
export const DE_MINIMIS_THRESHOLD = 500000n;
export const DE_MINIMIS_WARNING = 400000n;

// High-precision internal mass unit: 10^-7 tonnes (= 10^-4 kg = 0.1 g)
const MASS_SCALE_TONNES = 7;
const MASS_SCALE_KG = 4;
const MASS_TONNE_FACTOR = 10_000_000n;
const DE_MINIMIS_THRESHOLD_SCALED7 = 500_000_000n; // 50,000.0000 kg (50.0000000 t)
const DE_MINIMIS_WARNING_SCALED7 = 400_000_000n;   // 40,000.0000 kg (40.0000000 t)
const ANONYMOUS_IMPORTER_KEY = '__anonymous__';

const EXCLUDED_FERRO_ALLOY_PREFIXES = new Set([
  '72022', // Ferro-silicon
  '72023', // Ferro-silico-manganese
  '72025', // Ferro-silico-chromium
  '72027', // Ferro-molybdenum
  '72028', // Ferro-tungsten and ferro-silico-tungsten
  '72029', // Other ferro-alloys
]);

const CEMENT_CN_CODES = new Set([
  '25070080',
  '25231000',
  '25232100',
  '25232900',
  '25233000',
  '25239000',
]);

const FERTILIZER_EXACT_CN_CODES = new Set([
  '28080000',
  '28141000',
  '28142000',
  '28342100',
]);

const HEADER_ALIASES = {
  cn_code: [
    'cn_code', 'cncode', 'cn', 'cn8', 'cn_8', 'commodity_code', 'tariff_code',
  ],
  import_date: [
    'import_date', 'importdate', 'date', 'customs_date', 'release_date',
  ],
  year: [
    'year', 'import_year', 'reporting_year', 'period_year',
  ],
  net_mass_tonnes: [
    'net_mass_tonnes', 'netmasstonnes', 'mass_t', 'mass_tonnes',
    'quantity_tonnes', 'net_mass_t', 'tonnes', 'weight_tonnes', 'net_mass',
  ],
  net_mass_kg: [
    'net_mass_kg', 'netmasskg', 'mass_kg', 'quantity_kg', 'weight_kg', 'kg',
  ],
  quantity_mwh: [
    'quantity_mwh', 'quantitymwh', 'mwh', 'electricity_mwh', 'energy_mwh',
  ],
  origin_country: [
    'origin_country', 'origincountry', 'country', 'country_of_origin', 'origin',
  ],
  emissions_basis: [
    'emissions_basis', 'emissionsbasis', 'basis', 'emission_basis',
    'emissions_method', 'see_basis',
  ],
  actual_see: [
    'actual_see', 'actualsee', 'see_tco2e_per_t', 'see_t_co2e_per_t', 'see',
    'specific_embedded_emissions', 'embedded_emissions',
  ],
  verifier_accreditation: [
    'verifier_accreditation', 'verifieraccreditation', 'verifier_id',
    'verifier', 'accreditation_number', 'accreditation_id',
  ],
  declarant_eori: [
    'declarant_eori', 'declaranteori', 'eori', 'importer_eori',
    'cbam_declarant_eori',
  ],
  cbam_account: [
    'cbam_account', 'cbamaccount', 'cbam_account_number', 'account_number',
  ],
};

const ALIAS_TO_CANONICAL = new Map();
for (const [canonical, aliases] of Object.entries(HEADER_ALIASES)) {
  for (const alias of aliases) {
    ALIAS_TO_CANONICAL.set(alias, canonical);
  }
}

/**
 * Normalize a raw CN code by stripping spaces and dots.
 * @param {string|number|null|undefined} raw
 * @returns {string}
 */
export function normalizeCnCode(raw) {
  if (raw === null || raw === undefined) return '';
  return String(raw).trim().replace(/[\s.]/g, '');
}

/**
 * Classify an 8-digit CN code into its official EU CBAM Annex I sector, or null if out of scope.
 * @param {string|number|null|undefined} cn8
 * @returns {'iron_steel'|'aluminium'|'cement'|'fertilizers'|'electricity'|'hydrogen'|null}
 */
export function classifyCbamCn(cn8) {
  const cn = normalizeCnCode(cn8);
  if (!/^\d{8}$/.test(cn)) return null;

  if (cn === '27160000') return 'electricity';
  if (cn === '28041000') return 'hydrogen';
  if (CEMENT_CN_CODES.has(cn)) return 'cement';

  if (FERTILIZER_EXACT_CN_CODES.has(cn)) return 'fertilizers';
  const heading = Number(cn.slice(0, 4));
  if (heading === 3102) return 'fertilizers';
  if (heading === 3105 && cn !== '31056000') return 'fertilizers';

  if (cn === '26011200') return 'iron_steel';
  if (heading >= 7201 && heading <= 7229) {
    // Annex I excludes ferrous waste and scrap (CN heading 7204)
    if (heading === 7204) {
      return null;
    }
    if (EXCLUDED_FERRO_ALLOY_PREFIXES.has(cn.slice(0, 5))) {
      return null;
    }
    return 'iron_steel';
  }
  if ((heading >= 7301 && heading <= 7311) || heading === 7318 || heading === 7326) {
    return 'iron_steel';
  }

  if (heading === 7601 || (heading >= 7603 && heading <= 7614) || heading === 7616) {
    return 'aluminium';
  }

  return null;
}

/**
 * Validate an EU Authorized CBAM Declarant EORI number (EU 2-letter prefix + 1..15 alphanumerics).
 * @param {string|null|undefined} raw
 * @returns {boolean}
 */
export function isValidEuEori(raw) {
  if (raw === null || raw === undefined) return false;
  const s = String(raw).trim().toUpperCase();
  if (!/^[A-Z]{2}[A-Z0-9]{1,15}$/.test(s)) return false;
  return EU_EORI_PREFIXES.has(s.slice(0, 2));
}

/**
 * Determine the (EU) 2025/2621 default-value markup percentage for a given year and sector.
 * Returns null if before 2026 or sector is invalid.
 * @param {number} year
 * @param {string} sector
 * @returns {number|null}
 */
export function getDefaultMarkupPercent(year, sector) {
  if (!Number.isInteger(year) || year < 2026 || !sector) return null;
  if (sector === 'fertilizers') return 1;
  if (year === 2026) return 10;
  if (year === 2027) return 20;
  return 30;
}

function canonicalizeKey(rawKey) {
  const trimmed = String(rawKey ?? '').replace(/^\uFEFF/, '').trim();
  const separated = /[\s_\-/]/.test(trimmed)
    ? trimmed
    : trimmed.replace(/([a-z0-9])([A-Z])/g, '$1_$2');
  const s = separated
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  return ALIAS_TO_CANONICAL.get(s) || s;
}

function isRealCalendarDate(year, month, day) {
  if (year < 2023 || year > 2099) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function parseImportYear(dateRaw, yearRaw) {
  const dateStr = dateRaw === null || dateRaw === undefined ? '' : String(dateRaw).trim();
  const yearStr = yearRaw === null || yearRaw === undefined ? '' : String(yearRaw).trim();

  if (dateStr) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
    if (!m) {
      return { valid: false, year: null, reason: `Invalid import_date "${dateStr}" (expected YYYY-MM-DD)` };
    }
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (!isRealCalendarDate(y, mo, d)) {
      return { valid: false, year: null, reason: `Invalid calendar import_date "${dateStr}" (year must be 2023-2099)` };
    }
    if (yearStr) {
      if (!/^\d{4}$/.test(yearStr) || Number(yearStr) !== y) {
        return { valid: false, year: null, reason: `Year "${yearStr}" does not match import_date "${dateStr}"` };
      }
    }
    return { valid: true, year: y, reason: null };
  }

  if (yearStr) {
    if (!/^\d{4}$/.test(yearStr)) {
      return { valid: false, year: null, reason: `Invalid year "${yearStr}" (expected 4-digit year 2023-2099)` };
    }
    const y = Number(yearStr);
    if (y < 2023 || y > 2099) {
      return { valid: false, year: null, reason: `Year "${yearStr}" is outside valid CBAM range 2023-2099` };
    }
    return { valid: true, year: y, reason: null };
  }

  return { valid: false, year: null, reason: 'Missing required import_date or year' };
}

/**
 * Parse a strict decimal string into exact BigInt at 10^scale without rounding loss.
 */
function parseExactScaled(raw, scale) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  if (typeof raw === 'number' && !Number.isFinite(raw)) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const sign = m[1] === '-' ? -1n : 1n;
  const intPart = BigInt(m[2]);
  const fracRaw = m[3] ?? '';
  if (fracRaw.length > scale && /[1-9]/.test(fracRaw.slice(scale))) {
    return null;
  }
  const fracPart = BigInt(fracRaw.slice(0, scale).padEnd(scale, '0'));
  const factor = 10n ** BigInt(scale);
  return sign * (intPart * factor + fracPart);
}

/**
 * Format high-precision 10^-7 tonnes BigInt as a decimal tonnes string.
 * Preserves 4 decimal places when exact (e.g. "50.0000", "50.0001") and keeps
 * up to 7 significant fractional digits when sub-0.1kg precision is present.
 */
function formatMassTonnes(scaled7) {
  const neg = scaled7 < ZERO;
  const abs = neg ? -scaled7 : scaled7;
  const whole = abs / MASS_TONNE_FACTOR;
  const frac7 = String(abs % MASS_TONNE_FACTOR).padStart(MASS_SCALE_TONNES, '0');
  const frac = frac7.slice(4) === '000'
    ? frac7.slice(0, 4)
    : frac7.replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

/**
 * Parse a strict positive mass (net_mass_tonnes or net_mass_kg) into exact
 * high-precision 10^-7 tonnes (= 10^-4 kg = 0.1g) BigInt without per-row rounding.
 */
function parsePositiveMass(tonnesRaw, kgRaw) {
  const hasTonnes = tonnesRaw !== null && tonnesRaw !== undefined &&
    (typeof tonnesRaw !== 'string' || tonnesRaw.trim() !== '');
  const hasKg = kgRaw !== null && kgRaw !== undefined &&
    (typeof kgRaw !== 'string' || kgRaw.trim() !== '');

  if (hasTonnes) {
    const scaled = parseExactScaled(tonnesRaw, MASS_SCALE_TONNES);
    if (scaled === null) {
      return { valid: false, scaledMass7: null, reason: `Invalid numeric net_mass_tonnes "${String(tonnesRaw).trim()}"` };
    }
    if (scaled <= ZERO) {
      return { valid: false, scaledMass7: null, reason: `net_mass_tonnes must be > 0 (got "${String(tonnesRaw).trim()}")` };
    }
    return { valid: true, scaledMass7: scaled, reason: null };
  }

  if (hasKg) {
    const scaledKg4 = parseExactScaled(kgRaw, MASS_SCALE_KG);
    if (scaledKg4 === null) {
      return { valid: false, scaledMass7: null, reason: `Invalid numeric net_mass_kg "${String(kgRaw).trim()}"` };
    }
    if (scaledKg4 <= ZERO) {
      return { valid: false, scaledMass7: null, reason: `net_mass_kg must be > 0 (got "${String(kgRaw).trim()}")` };
    }
    // 10^-4 kg === 10^-7 tonnes exactly (no division, no truncation)
    return { valid: true, scaledMass7: scaledKg4, reason: null };
  }

  return { valid: false, scaledMass7: null, reason: 'Missing required net_mass_tonnes or net_mass_kg' };
}

function parsePositiveMwh(mwhRaw) {
  const s = mwhRaw === null || mwhRaw === undefined ? '' : String(mwhRaw).trim();
  if (!s) {
    return { valid: false, scaledMwh: null, reason: 'Missing required quantity_mwh for electricity import' };
  }
  const scaled = parseDecimal(s, { decimalSep: '.' });
  if (scaled === null) {
    return { valid: false, scaledMwh: null, reason: `Invalid numeric quantity_mwh "${s}"` };
  }
  if (scaled <= ZERO) {
    return { valid: false, scaledMwh: null, reason: `quantity_mwh must be > 0 (got "${s}")` };
  }
  return { valid: true, scaledMwh: scaled, reason: null };
}

function detectCsvDelimiter(headerLine) {
  let inQuotes = false;
  let commas = 0;
  let semis = 0;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine[i];
    if (ch === '"') {
      if (inQuotes && headerLine[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes) {
      if (ch === ',') commas++;
      else if (ch === ';') semis++;
    }
  }
  return semis > commas ? ';' : ',';
}

/**
 * RFC-4180 CSV parser preserving physical 1-based starting line numbers.
 */
function parseCsvRecords(text) {
  const firstBreak = text.search(/\r?\n/);
  const firstLine = firstBreak === -1 ? text : text.slice(0, firstBreak);
  const delimiter = detectCsvDelimiter(firstLine);

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let rowStartLine = 1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') line++;
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i++;
      }
      row.push(field);
      rows.push({ line: rowStartLine, fields: row });
      row = [];
      field = '';
      line++;
      rowStartLine = line;
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    return { error: `Unterminated quoted field in CSV starting at line ${rowStartLine}`, delimiter, headers: [], records: [] };
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push({ line: rowStartLine, fields: row });
  }

  const nonEmptyRows = rows.filter((r) => r.fields.some((f) => f.trim() !== ''));
  if (nonEmptyRows.length === 0) {
    return { error: 'CSV ledger is empty', delimiter, headers: [], records: [] };
  }

  const headerRow = nonEmptyRows[0];
  const canonicalHeaders = headerRow.fields.map((h) => canonicalizeKey(h));
  const headerSet = new Set(canonicalHeaders);

  const missingCols = [];
  if (!headerSet.has('cn_code')) missingCols.push('cn_code');
  if (!headerSet.has('origin_country')) missingCols.push('origin_country');
  if (!headerSet.has('import_date') && !headerSet.has('year')) missingCols.push('import_date/year');
  if (
    !headerSet.has('net_mass_tonnes') &&
    !headerSet.has('net_mass_kg') &&
    !headerSet.has('quantity_mwh')
  ) {
    missingCols.push('net_mass_tonnes/net_mass_kg');
  }

  if (missingCols.length > 0) {
    return {
      error: `Missing required CSV column(s): ${missingCols.join(', ')}`,
      delimiter,
      headers: canonicalHeaders,
      records: [],
    };
  }

  if (nonEmptyRows.length < 2) {
    return {
      error: 'CSV ledger has header row but no import data rows',
      delimiter,
      headers: canonicalHeaders,
      records: [],
    };
  }

  const records = [];
  const rowErrors = [];
  const expectedCols = headerRow.fields.length;
  for (let r = 1; r < nonEmptyRows.length; r++) {
    const entry = nonEmptyRows[r];
    if (entry.fields.length !== expectedCols) {
      rowErrors.push({
        line: entry.line,
        message: `CSV row at line ${entry.line} has ${entry.fields.length} column(s), expected ${expectedCols} matching the header row.`,
      });
      continue;
    }
    const obj = {};
    for (let c = 0; c < canonicalHeaders.length; c++) {
      const key = canonicalHeaders[c];
      if (!key) continue;
      const val = entry.fields[c] !== undefined ? entry.fields[c].trim() : '';
      if (!(key in obj) || obj[key] === '') {
        obj[key] = val;
      }
    }
    records.push({ line: entry.line, data: obj });
  }

  return { error: null, rowErrors, delimiter, headers: canonicalHeaders, records };
}

function normalizeJsonRecord(rawObj) {
  const out = {};
  for (const [k, v] of Object.entries(rawObj)) {
    const canonical = canonicalizeKey(k);
    if (!(canonical in out) || out[canonical] === '' || out[canonical] === null || out[canonical] === undefined) {
      out[canonical] = v;
    }
  }
  return out;
}

/**
 * Locate 1-based physical starting line numbers for each element of either
 * a top-level JSON array or the top-level `"imports"` array in a JSON object.
 * Returns null if physical positions cannot be reliably determined.
 */
function locateJsonImportLines(text, isArrayRoot) {
  const len = text.length;
  let i = 0;
  let line = 1;

  const advance = () => {
    const ch = text[i++];
    if (ch === '\r') {
      if (text[i] === '\n') i++;
      line++;
    } else if (ch === '\n') {
      line++;
    }
    return ch;
  };

  const skipWs = () => {
    while (i < len) {
      const ch = text[i];
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        advance();
      } else {
        break;
      }
    }
  };

  const readString = () => {
    const start = i;
    advance(); // opening '"'
    while (i < len) {
      const ch = advance();
      if (ch === '\\') {
        if (i < len) advance();
      } else if (ch === '"') {
        try {
          return JSON.parse(text.slice(start, i));
        } catch {
          return null;
        }
      }
    }
    return null;
  };

  const skipValue = () => {
    skipWs();
    if (i >= len) return;
    const ch = text[i];
    if (ch === '"') {
      readString();
      return;
    }
    if (ch === '{') {
      advance();
      skipWs();
      if (text[i] === '}') {
        advance();
        return;
      }
      while (i < len) {
        skipWs();
        if (text[i] !== '"') return;
        readString();
        skipWs();
        if (text[i] !== ':') return;
        advance();
        skipValue();
        skipWs();
        if (text[i] === ',') {
          advance();
          continue;
        }
        if (text[i] === '}') {
          advance();
          return;
        }
        return;
      }
      return;
    }
    if (ch === '[') {
      advance();
      skipWs();
      if (text[i] === ']') {
        advance();
        return;
      }
      while (i < len) {
        skipValue();
        skipWs();
        if (text[i] === ',') {
          advance();
          continue;
        }
        if (text[i] === ']') {
          advance();
          return;
        }
        return;
      }
      return;
    }
    while (i < len && !/[\s,\]\}]/.test(text[i])) {
      advance();
    }
  };

  const readArrayElementLines = () => {
    skipWs();
    if (text[i] !== '[') return null;
    advance();
    const lines = [];
    skipWs();
    if (text[i] === ']') {
      advance();
      return lines;
    }
    while (i < len) {
      skipWs();
      if (i >= len) return null;
      lines.push(line);
      skipValue();
      skipWs();
      if (text[i] === ',') {
        advance();
        continue;
      }
      if (text[i] === ']') {
        advance();
        return lines;
      }
      return null;
    }
    return null;
  };

  skipWs();
  if (isArrayRoot) {
    return readArrayElementLines();
  }

  if (text[i] !== '{') return null;
  advance();
  skipWs();
  if (text[i] === '}') return null;

  let matchedLines = null;
  while (i < len) {
    skipWs();
    if (text[i] !== '"') return null;
    const key = readString();
    skipWs();
    if (text[i] !== ':') return null;
    advance();
    skipWs();
    if (key === 'imports' && text[i] === '[') {
      matchedLines = readArrayElementLines();
    } else {
      skipValue();
    }
    skipWs();
    if (text[i] === ',') {
      advance();
      continue;
    }
    if (text[i] === '}') {
      advance();
      return matchedLines;
    }
    return null;
  }
  return matchedLines;
}

function parseJsonLedger(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return {
      error: `Malformed JSON ledger: ${err.message}`,
      topLevelEori: null,
      topLevelAccount: null,
      records: [],
    };
  }

  let rawImports;
  let topLevelEori = null;
  let topLevelAccount = null;
  const isArrayRoot = Array.isArray(parsed);

  if (isArrayRoot) {
    rawImports = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const normRoot = normalizeJsonRecord(parsed);
    topLevelEori = normRoot.declarant_eori ?? null;
    topLevelAccount = normRoot.cbam_account ?? null;
    if (Array.isArray(parsed.imports)) {
      rawImports = parsed.imports;
    } else {
      return {
        error: 'JSON ledger object must contain an "imports" array',
        topLevelEori,
        topLevelAccount,
        records: [],
      };
    }
  } else {
    return {
      error: 'JSON ledger must be an array of import records or an object with an "imports" array',
      topLevelEori: null,
      topLevelAccount: null,
      records: [],
    };
  }

  if (rawImports.length === 0) {
    return {
      error: 'JSON ledger contains no import records',
      topLevelEori,
      topLevelAccount,
      records: [],
    };
  }

  const locatedLines = locateJsonImportLines(text, isArrayRoot);
  const hasExactLines = Array.isArray(locatedLines) && locatedLines.length === rawImports.length;

  const records = [];
  for (let i = 0; i < rawImports.length; i++) {
    const item = rawImports[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return {
        error: `JSON import entry at index ${i} must be an object`,
        topLevelEori,
        topLevelAccount,
        records: [],
      };
    }
    records.push({
      line: hasExactLines ? locatedLines[i] : null,
      data: normalizeJsonRecord(item),
    });
  }

  return { error: null, topLevelEori, topLevelAccount, records };
}

function pushFinding(findings, { ruleId, ruleName, severity, line, message, hint }) {
  findings.push({
    ruleId,
    ruleName,
    category: 'EU-CBAM',
    severity,
    line: line === undefined ? 1 : line,
    column: 1,
    message,
    hint,
  });
}

/**
 * Lint a CBAM import ledger buffer or string (CSV or JSON).
 * @param {Buffer|Uint8Array|string} input
 * @param {{ filePath?: string }} [options]
 * @returns {{ findings: Array<object>, meta: object }}
 */
export function lintCbamBuffer(input, options = {}) {
  const rawText = typeof input === 'string'
    ? input
    : Buffer.from(input).toString('utf8');
  const text = rawText.replace(/^\uFEFF/, '');
  const findings = [];
  const filePath = options.filePath || '';

  if (!text.trim()) {
    pushFinding(findings, {
      ruleId: 'CBAM-STRUCT-001',
      ruleName: 'CBAM Ledger Structure',
      severity: 'error',
      line: 1,
      message: 'CBAM import ledger is empty.',
      hint: 'Provide a non-empty CSV or JSON ledger with CBAM import records.',
    });
    return {
      findings,
      meta: { format: 'unknown', recordCount: 0, annualSummary: {} },
    };
  }

  const trimmed = text.trimStart();
  const isJson =
    filePath.toLowerCase().endsWith('.json') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[');

  let format = isJson ? 'json' : 'csv';
  let records = [];
  let topLevelEori = null;
  let delimiter = null;

  if (isJson) {
    const parsed = parseJsonLedger(text);
    if (parsed.error) {
      pushFinding(findings, {
        ruleId: 'CBAM-STRUCT-001',
        ruleName: 'CBAM Ledger Structure',
        severity: 'error',
        line: 1,
        message: parsed.error,
        hint: 'Ensure valid JSON formatted as an array of import records or { declarant_eori?, imports: [...] }.',
      });
      return {
        findings,
        meta: { format, recordCount: 0, annualSummary: {} },
      };
    }
    records = parsed.records;
    topLevelEori = parsed.topLevelEori;
  } else {
    const parsed = parseCsvRecords(text);
    delimiter = parsed.delimiter;
    if (parsed.error) {
      pushFinding(findings, {
        ruleId: 'CBAM-STRUCT-001',
        ruleName: 'CBAM Ledger Structure',
        severity: 'error',
        line: 1,
        message: parsed.error,
        hint: 'Include required columns: cn_code, import_date (or year), origin_country, and net_mass_tonnes (or net_mass_kg).',
      });
      return {
        findings,
        meta: { format, delimiter, recordCount: 0, annualSummary: {} },
      };
    }
    if (parsed.rowErrors && parsed.rowErrors.length > 0) {
      for (const rowErr of parsed.rowErrors) {
        pushFinding(findings, {
          ruleId: 'CBAM-STRUCT-001',
          ruleName: 'CBAM Ledger Structure',
          severity: 'error',
          line: rowErr.line,
          message: rowErr.message,
          hint: 'Quote fields containing delimiters (e.g. "1,000") and ensure every CSV row matches the header column count.',
        });
      }
    }
    records = parsed.records;
  }

  let ledgerValidEori = null;
  if (topLevelEori !== null && topLevelEori !== undefined && (typeof topLevelEori !== 'string' || topLevelEori.trim() !== '')) {
    const cleanTopEori = typeof topLevelEori === 'string' ? topLevelEori.trim().toUpperCase() : '';
    if (cleanTopEori && isValidEuEori(cleanTopEori)) {
      ledgerValidEori = cleanTopEori;
    } else {
      pushFinding(findings, {
        ruleId: 'CBAM-EORI-001',
        ruleName: 'Declarant EORI Syntax',
        severity: 'error',
        line: 1,
        message: `Invalid top-level declarant_eori "${topLevelEori}".`,
        hint: 'Provide a valid EU EORI: 2-letter EU Member State code followed by 1 to 15 alphanumeric characters (e.g. DE123456789012345).',
      });
    }
  }

  const parsedEntries = [];

  for (const rec of records) {
    const { line, data } = rec;

    // 1. EORI validation on row (if provided) — never inherited across rows
    let rowValidEori = null;
    const rawEori = data.declarant_eori;
    const hasRowEori = rawEori !== undefined && rawEori !== null && (typeof rawEori !== 'string' || rawEori.trim() !== '');
    if (hasRowEori) {
      const cleanEori = typeof rawEori === 'string' ? rawEori.trim().toUpperCase() : '';
      if (cleanEori && isValidEuEori(cleanEori)) {
        rowValidEori = cleanEori;
      } else {
        pushFinding(findings, {
          ruleId: 'CBAM-EORI-001',
          ruleName: 'Declarant EORI Syntax',
          severity: 'error',
          line,
          message: `Invalid declarant_eori "${rawEori}".`,
          hint: 'Use a valid EU EORI (2-letter EU Member State code + 1–15 alphanumeric characters).',
        });
      }
    }

    // 2. CN code validation & Annex I classification
    const cn8 = normalizeCnCode(data.cn_code);
    let sector = null;
    if (!/^\d{8}$/.test(cn8)) {
      pushFinding(findings, {
        ruleId: 'CBAM-CN-001',
        ruleName: 'CN 8-Digit Code Format',
        severity: 'error',
        line,
        message: `Invalid 8-digit CN code "${data.cn_code ?? ''}".`,
        hint: 'Provide a strict 8-digit EU Combined Nomenclature code (e.g. 72081000 or 7208.10.00).',
      });
    } else {
      sector = classifyCbamCn(cn8);
      if (sector === null) {
        pushFinding(findings, {
          ruleId: 'CBAM-CN-002',
          ruleName: 'Non-Annex I CN Code',
          severity: 'note',
          line,
          message: `CN code ${cn8} is outside EU CBAM Annex I scope and excluded from the 50-tonne threshold.`,
          hint: 'Verify whether this tariff line is intentionally outside CBAM Annex I.',
        });
      }
    }

    // 3. Origin country validation & EU/EFTA exemption
    const rawOrigin = data.origin_country;
    const origin = rawOrigin === undefined || rawOrigin === null ? '' : String(rawOrigin).trim().toUpperCase();
    let isExemptOrigin = false;
    if (!/^[A-Z]{2}$/.test(origin)) {
      pushFinding(findings, {
        ruleId: 'CBAM-ORIG-002',
        ruleName: 'Origin Country ISO Code',
        severity: 'error',
        line,
        message: `Invalid origin_country "${rawOrigin ?? ''}". Expected 2-letter uppercase ISO 3166-1 alpha-2 code.`,
        hint: 'Use a valid 2-letter country code such as CN, TR, IN, US, or DE.',
      });
    } else if (CBAM_EXEMPT_COUNTRIES.has(origin)) {
      isExemptOrigin = true;
      pushFinding(findings, {
        ruleId: 'CBAM-ORIG-001',
        ruleName: 'CBAM-Exempt Origin Territory',
        severity: 'note',
        line,
        message: `Origin country ${origin} is an EU/EFTA ETS-linked territory exempt from CBAM and excluded from the 50-tonne threshold.`,
        hint: 'Retain proof of non-preferential origin for customs audit.',
      });
    }

    // 4. Import date / year validation
    const dateCheck = parseImportYear(data.import_date, data.year);
    if (!dateCheck.valid) {
      pushFinding(findings, {
        ruleId: 'CBAM-DATE-001',
        ruleName: 'Import Date / Year Validation',
        severity: 'error',
        line,
        message: dateCheck.reason,
        hint: 'Provide a real calendar date (YYYY-MM-DD) or 4-digit year within 2023–2099.',
      });
    }

    // 5. Net mass (or MWh for electricity) exact high-precision BigInt validation
    let scaledMass7 = null;
    if (sector === 'electricity') {
      const hasMwh = data.quantity_mwh !== undefined && data.quantity_mwh !== null && String(data.quantity_mwh).trim() !== '';
      if (hasMwh) {
        const mwhCheck = parsePositiveMwh(data.quantity_mwh);
        if (!mwhCheck.valid) {
          pushFinding(findings, {
            ruleId: 'CBAM-MASS-001',
            ruleName: 'Net Mass / Quantity Validation',
            severity: 'error',
            line,
            message: mwhCheck.reason,
            hint: 'Specify electricity import quantity_mwh as a positive decimal number.',
          });
        }
      } else {
        const massCheck = parsePositiveMass(data.net_mass_tonnes, data.net_mass_kg);
        if (!massCheck.valid) {
          pushFinding(findings, {
            ruleId: 'CBAM-MASS-001',
            ruleName: 'Net Mass / Quantity Validation',
            severity: 'error',
            line,
            message: 'Electricity import (CN 27160000) requires positive quantity_mwh (or net_mass_tonnes/net_mass_kg).',
            hint: 'Provide quantity_mwh > 0 for electricity imports.',
          });
        } else {
          scaledMass7 = massCheck.scaledMass7;
        }
      }
    } else {
      const massCheck = parsePositiveMass(data.net_mass_tonnes, data.net_mass_kg);
      if (!massCheck.valid) {
        pushFinding(findings, {
          ruleId: 'CBAM-MASS-001',
          ruleName: 'Net Mass / Quantity Validation',
          severity: 'error',
          line,
          message: massCheck.reason,
          hint: 'Provide net_mass_tonnes > 0 or net_mass_kg > 0 as a plain decimal number.',
        });
      } else {
        scaledMass7 = massCheck.scaledMass7;
      }
    }

    // 6. Emissions basis & (EU) 2025/2621 default-value markup check (in-scope non-exempt only)
    if (sector !== null && !isExemptOrigin) {
      const basisProvided = data.emissions_basis !== undefined && data.emissions_basis !== null &&
        (typeof data.emissions_basis !== 'string' || data.emissions_basis.trim() !== '');
      const basisIsString = typeof data.emissions_basis === 'string';
      const basisRaw = basisProvided && basisIsString
        ? data.emissions_basis.trim().toLowerCase()
        : '';

      const seeVal = data.actual_see;
      const seeProvided = seeVal !== undefined && seeVal !== null &&
        (typeof seeVal !== 'string' || seeVal.trim() !== '');

      const verifierVal = data.verifier_accreditation;
      const verifierValid = typeof verifierVal === 'string' && verifierVal.trim() !== '';

      if (basisProvided && (!basisIsString || (basisRaw !== 'default' && basisRaw !== 'actual'))) {
        pushFinding(findings, {
          ruleId: 'CBAM-EMI-001',
          ruleName: 'Actual Emissions Verification Data',
          severity: 'error',
          line,
          message: `Invalid emissions_basis "${String(data.emissions_basis)}". Expected "default" or "actual".`,
          hint: 'Set emissions_basis to "actual" (with actual_see and verifier_accreditation) or "default".',
        });
      } else if (basisRaw === 'actual' || (!basisProvided && seeProvided)) {
        const problems = [];
        // Check actual_see sign/negativity BEFORE any decimal parsing or rounding
        if (!seeProvided) {
          problems.push('missing or invalid actual_see "" (must be numeric >= 0)');
        } else if (typeof seeVal === 'number') {
          if (!Number.isFinite(seeVal) || seeVal < 0) {
            problems.push(`missing or invalid actual_see "${seeVal}" (must be numeric >= 0)`);
          }
        } else if (typeof seeVal === 'string') {
          const seeTrim = seeVal.trim();
          if (seeTrim.startsWith('-') || !/^\+?\d+(?:\.\d+)?$/.test(seeTrim)) {
            problems.push(`missing or invalid actual_see "${seeTrim}" (must be numeric >= 0)`);
          }
        } else {
          problems.push(`invalid actual_see type "${typeof seeVal}" (must be numeric >= 0)`);
        }

        if (!verifierValid) {
          if (verifierVal === undefined || verifierVal === null || (typeof verifierVal === 'string' && verifierVal.trim() === '')) {
            problems.push('missing verifier_accreditation');
          } else {
            problems.push(`invalid verifier_accreditation (must be a non-empty string, got ${Array.isArray(verifierVal) ? 'array' : typeof verifierVal})`);
          }
        }
        if (problems.length > 0) {
          pushFinding(findings, {
            ruleId: 'CBAM-EMI-001',
            ruleName: 'Actual Emissions Verification Data',
            severity: 'error',
            line,
            message: `Actual emissions declaration incomplete: ${problems.join('; ')}.`,
            hint: 'Provide verified actual_see (>= 0 tCO2e/t) and accredited verifier_accreditation, or switch emissions_basis to "default".',
          });
        }
      } else if (dateCheck.valid && dateCheck.year >= 2026) {
        const markup = getDefaultMarkupPercent(dateCheck.year, sector);
        const fertNote = sector === 'fertilizers'
          ? ' (fertilizers phased 1% markup under (EU) 2025/2621)'
          : '';
        pushFinding(findings, {
          ruleId: 'CBAM-DEF-001',
          ruleName: '(EU) 2025/2621 Default-Value Markup',
          severity: 'warning',
          line,
          message: `Year ${dateCheck.year} ${sector} import (CN ${cn8}) uses default emissions values subject to +${markup}% markup under (EU) 2025/2621${fertNote}.`,
          hint: 'Collect installation-level verified actual_see with verifier_accreditation to avoid default-value markups.',
        });
      }
    }

    // Effective EORI for this row: own valid EORI, or top-level JSON declarant_eori ONLY if row omitted EORI
    const effectiveEori = hasRowEori ? rowValidEori : ledgerValidEori;
    const importerKey = effectiveEori || ANONYMOUS_IMPORTER_KEY;

    parsedEntries.push({
      line,
      cn8,
      sector,
      origin,
      isExemptOrigin,
      year: dateCheck.valid ? dateCheck.year : null,
      scaledMass7,
      effectiveEori,
      importerKey,
    });
  }

  // 7. Per-(importerKey, year) aggregation for (EU) 2025/2083 50t de minimis & non-exempt electricity/hydrogen
  const byImporterYear = new Map();
  const ensureImporterYear = (year, importerKey, effectiveEori) => {
    const compositeKey = `${year}::${importerKey}`;
    if (!byImporterYear.has(compositeKey)) {
      byImporterYear.set(compositeKey, {
        year,
        importerKey,
        effectiveEori,
        totalMassScaled7: ZERO,
        sectorsScaled7: new Map(),
        hasNonExemptSector: false,
        firstLine: undefined,
      });
    }
    return byImporterYear.get(compositeKey);
  };

  for (const entry of parsedEntries) {
    if (entry.sector === null || entry.isExemptOrigin) continue;

    if (NON_EXEMPT_SECTORS.has(entry.sector)) {
      const severity = entry.effectiveEori ? 'warning' : 'error';
      pushFinding(findings, {
        ruleId: 'CBAM-THR-002',
        ruleName: 'Non-Exempt CBAM Sector (Electricity / Hydrogen)',
        severity,
        line: entry.line,
        message: `${entry.sector} import (CN ${entry.cn8}) is NOT eligible for the (EU) 2025/2083 50-tonne de minimis exemption and requires Authorized CBAM Declarant reporting regardless of volume${entry.effectiveEori ? ` (EORI ${entry.effectiveEori} recorded)` : ' (missing valid declarant_eori)'}.`,
        hint: entry.effectiveEori
          ? 'Include this import in the annual CBAM declaration and certificate surrender regardless of mass.'
          : 'Obtain and provide an Authorized CBAM Declarant EORI (declarant_eori) before importing electricity or hydrogen.',
      });
    }

    if (entry.year === null) continue;
    const agg = ensureImporterYear(entry.year, entry.importerKey, entry.effectiveEori);
    if (agg.firstLine === undefined) agg.firstLine = entry.line;

    if (NON_EXEMPT_SECTORS.has(entry.sector)) {
      agg.hasNonExemptSector = true;
      if (!agg.sectorsScaled7.has(entry.sector)) {
        agg.sectorsScaled7.set(entry.sector, ZERO);
      }
      if (entry.scaledMass7 !== null) {
        agg.sectorsScaled7.set(
          entry.sector,
          agg.sectorsScaled7.get(entry.sector) + entry.scaledMass7
        );
      }
    } else if (MASS_SECTORS.has(entry.sector) && entry.scaledMass7 !== null) {
      agg.totalMassScaled7 += entry.scaledMass7;
      agg.sectorsScaled7.set(
        entry.sector,
        (agg.sectorsScaled7.get(entry.sector) || ZERO) + entry.scaledMass7
      );
    }
  }

  const STATUS_RANK = {
    exempt: 0,
    transitional: 0,
    non_exempt_sector: 1,
    approaching: 2,
    exceeded: 3,
  };

  const groupsByYear = new Map();
  for (const agg of byImporterYear.values()) {
    if (!groupsByYear.has(agg.year)) {
      groupsByYear.set(agg.year, []);
    }
    groupsByYear.get(agg.year).push(agg);
  }

  const annualSummary = {};
  const sortedYears = Array.from(groupsByYear.keys()).sort((a, b) => a - b);

  for (const year of sortedYears) {
    const importerGroups = groupsByYear
      .get(year)
      .sort((a, b) => a.importerKey.localeCompare(b.importerKey));

    let yearTotalMassScaled7 = ZERO;
    const yearSectorsScaled7 = new Map();
    let yearHasNonExemptSector = false;
    let worstStatus = year < 2026 ? 'transitional' : 'exempt';
    const importersSummary = {};

    for (const agg of importerGroups) {
      const totalMassTonnes = formatMassTonnes(agg.totalMassScaled7);
      const effectiveEori = agg.effectiveEori;
      const importerLabel = effectiveEori ? `importer ${effectiveEori} ` : '';
      const findingLine = agg.firstLine === undefined ? null : agg.firstLine;
      const sectors = {};
      for (const [sec, mass] of agg.sectorsScaled7.entries()) {
        sectors[sec] = formatMassTonnes(mass);
        yearSectorsScaled7.set(sec, (yearSectorsScaled7.get(sec) || ZERO) + mass);
      }

      yearTotalMassScaled7 += agg.totalMassScaled7;
      if (agg.hasNonExemptSector) yearHasNonExemptSector = true;

      let thresholdStatus;
      // (EU) 2025/2083 Art. 2a 50-tonne de minimis threshold applies strictly > 50t and only from 2026+
      if (year < 2026) {
        thresholdStatus = 'transitional';
      } else if (agg.totalMassScaled7 > DE_MINIMIS_THRESHOLD_SCALED7) {
        thresholdStatus = 'exceeded';
        if (!effectiveEori) {
          pushFinding(findings, {
            ruleId: 'CBAM-THR-001',
            ruleName: '(EU) 2025/2083 50-Tonne De Minimis Threshold',
            severity: 'error',
            line: findingLine,
            message: `Year ${year} ${importerLabel}cumulative CBAM mass (${totalMassTonnes} t) exceeds the 50.0000 t (EU) 2025/2083 annual de minimis threshold without a valid Authorized CBAM Declarant EORI.`,
            hint: 'Register as an Authorized CBAM Declarant, populate declarant_eori, and execute annual CBAM declaration and certificate surrender.',
          });
        } else {
          pushFinding(findings, {
            ruleId: 'CBAM-THR-001',
            ruleName: '(EU) 2025/2083 50-Tonne De Minimis Threshold',
            severity: 'note',
            line: findingLine,
            message: `Year ${year} ${importerLabel}cumulative CBAM mass (${totalMassTonnes} t) exceeds the 50.0000 t (EU) 2025/2083 threshold; Authorized CBAM Declarant EORI ${effectiveEori} is present.`,
            hint: 'Proceed with annual CBAM declaration and certificate surrender for this reporting year.',
          });
        }
      } else if (agg.totalMassScaled7 >= DE_MINIMIS_WARNING_SCALED7) {
        thresholdStatus = 'approaching';
        pushFinding(findings, {
          ruleId: 'CBAM-THR-003',
          ruleName: 'Approaching 50-Tonne De Minimis Threshold',
          severity: 'warning',
          line: findingLine,
          message: `Year ${year} ${importerLabel}cumulative CBAM mass (${totalMassTonnes} t) has reached >=80% of the 50.0000 t (EU) 2025/2083 annual de minimis threshold (strictly >50.0000 t triggers authorization).`,
          hint: 'Monitor remaining annual shipments and initiate Authorized CBAM Declarant EORI onboarding before exceeding 50.0000 t.',
        });
      } else {
        thresholdStatus = agg.hasNonExemptSector ? 'non_exempt_sector' : 'exempt';
      }

      if (STATUS_RANK[thresholdStatus] > STATUS_RANK[worstStatus]) {
        worstStatus = thresholdStatus;
      }

      importersSummary[agg.importerKey] = {
        totalMassTonnes,
        thresholdStatus,
        hasNonExemptSector: agg.hasNonExemptSector,
        sectors,
      };
    }

    const yearSectors = {};
    for (const [sec, mass] of yearSectorsScaled7.entries()) {
      yearSectors[sec] = formatMassTonnes(mass);
    }

    annualSummary[String(year)] = {
      totalMassTonnes: formatMassTonnes(yearTotalMassScaled7),
      thresholdStatus: worstStatus,
      hasNonExemptSector: yearHasNonExemptSector,
      sectors: yearSectors,
      importers: importersSummary,
    };
  }

  return {
    findings,
    meta: {
      format,
      ...(delimiter ? { delimiter } : {}),
      recordCount: records.length,
      annualSummary,
    },
  };
}
