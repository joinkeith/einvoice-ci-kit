/**
 * QuickBooks QBO / OFX 1.x & 2.x linter rules.
 * Covers OL-222 poison bytes/entities, INTU.BID whitelist checks, OFX dates,
 * debit/credit sign inversions, duplicate/missing FITID, and exact BigInt balance checks.
 */

import path from 'node:path';
import {
  parseDecimal,
  parseLooseAmount,
  formatDecimal,
  ZERO,
} from '../shared/decimal.mjs';
import { scanRawBytes, parseOfxDocument } from './ofx-parser.mjs';

/**
 * Built-in catalog of well-known QuickBooks Intuit Bank IDs (INTU.BID).
 * Any valid numeric non-placeholder BID is accepted; known IDs enrich metadata & hints.
 */
export const KNOWN_INTU_BIDS = Object.freeze({
  '2430': 'JPMorgan Chase',
  '3000': 'Wells Fargo / Bank of America (Legacy)',
  '6812': 'Bank of America',
  '10898': 'Wells Fargo',
  '24909': 'Citibank',
  '15550': 'Capital One',
  '3101': 'American Express',
  '53057': 'Mercury',
  '12582': 'U.S. Bank',
  '12232': 'PNC Bank',
  '13898': 'TD Bank',
  '7776': 'Fidelity Investments',
  '5104': 'Charles Schwab',
  '14461': 'First Citizens / SVB',
  '11819': 'Discover Bank',
  '3021': 'USAA',
  '2810': 'Navy Federal Credit Union',
  '4866': 'HSBC Bank USA',
  '3201': 'BMO Harris Bank',
  '10275': 'Regions Bank',
  '2011': 'Fifth Third Bank',
});

/**
 * Common bogus / placeholder INTU.BID values that cause QuickBooks OL-222 / OL-226 rejection.
 */
const PLACEHOLDER_BIDS = new Set([
  '9999',
  '99999',
  '999999',
  '1234',
  '12345',
  '123456',
  '54321',
  '11111',
  '1111',
  '22222',
  '88888',
]);

/**
 * Standard ISO-4217 currency codes commonly used in OFX/QBO statements.
 */
export const ISO_4217_CURRENCIES = new Set([
  'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'CHF', 'JPY', 'CNY', 'HKD',
  'SGD', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'RON', 'BGN', 'HRK',
  'TRY', 'ZAR', 'BRL', 'MXN', 'INR', 'KRW', 'TWD', 'THB', 'MYR', 'IDR',
  'PHP', 'VND', 'AED', 'SAR', 'ILS', 'CLP', 'COP', 'PEN', 'ARS', 'ISK',
  'RUB', 'UAH', 'NGN', 'KES', 'EGP', 'PKR', 'BDT', 'LKR', 'QAR', 'KWD',
  'BHD', 'OMR', 'JOD', 'TND', 'MAD',
]);

const OUTFLOW_TRNTYPES = new Set([
  'DEBIT', 'FEE', 'SRVCHG', 'ATM', 'POS', 'CHECK', 'PAYMENT', 'CASH', 'REPEATPMT',
]);

const INFLOW_TRNTYPES = new Set([
  'CREDIT', 'DEP', 'INT', 'DIV', 'DIRECTDEP',
]);

const TEXT_ENTITY_TAGS = new Set([
  'NAME', 'MEMO', 'PAYEE', 'PAYEEID', 'ORG', 'ADDR1', 'ADDR2', 'ADDR3', 'CITY', 'STATE', 'FITID', 'REFNUM',
]);

const BARE_AMP_RE = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g;
const OFX_DATE_RE = /^(\d{4})(\d{2})(\d{2})(?:\d{6}(?:\.\d{1,3})?)?(?:\[[+-]?\d+(?:\.\d+)?(?::[A-Za-z0-9_-]+)?\])?$/;

/**
 * Check if (year, month, day) is a real Gregorian calendar date.
 */
export function isValidCalendarDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1) return false;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= maxDay;
}

/**
 * Validate an OFX date string (YYYYMMDD[HHMMSS[.XXX][TZ]]) and return YYYYMMDD integer key or null.
 * @param {string} raw
 * @returns {{ ymd: string, year: number, month: number, day: number } | null}
 */
export function parseOfxDateYmd(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  const m = OFX_DATE_RE.exec(s);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!isValidCalendarDate(year, month, day)) return null;
  return { ymd: `${m[1]}${m[2]}${m[3]}`, year, month, day };
}

/**
 * Lint a QBO / OFX raw Buffer with full byte-level and semantic rule coverage.
 *
 * @param {Buffer|Uint8Array} buffer
 * @param {{ filePath?: string, opening?: string|bigint|null }} [options]
 */
export function lintQboBuffer(buffer, options = {}) {
  if (!(buffer instanceof Uint8Array)) {
    throw new TypeError('lintQboBuffer expects a Buffer or Uint8Array');
  }

  const filePath = options.filePath || '';
  const ext = path.extname(filePath).toLowerCase();
  const findings = [];

  // 1. Byte-level OL-222 poison scan (UTF-8 & C0/C1 controls)
  const byteScan = scanRawBytes(buffer);
  for (const bad of byteScan.invalidUtf8) {
    const hintChar = bad.cp1252Char ? ` (looks like Windows-1252 '${bad.cp1252Char}')` : '';
    findings.push({
      ruleId: 'QBO-OL222-UTF8',
      ruleName: 'Invalid UTF-8 byte sequence (QuickBooks OL-222)',
      severity: 'error',
      category: 'encoding',
      line: bad.line,
      column: bad.column,
      message: `Invalid UTF-8 byte ${bad.hex} at byte offset ${bad.offset}${hintChar}; triggers QuickBooks OL-222 import crash.`,
      hint: bad.cp1252Char
        ? `Re-encode Windows-1252 byte ${bad.hex} to valid UTF-8 ('${bad.cp1252Char}') or ASCII equivalent.`
        : `Remove or re-encode invalid byte ${bad.hex} as valid UTF-8.`,
    });
  }

  for (const ctrl of byteScan.controlChars) {
    findings.push({
      ruleId: 'QBO-OL222-CTRL',
      ruleName: 'Illegal C0/C1 control character (QuickBooks OL-222)',
      severity: 'error',
      category: 'encoding',
      line: ctrl.line,
      column: ctrl.column,
      message: `Illegal ${ctrl.kind} control character ${ctrl.hex} at byte offset ${ctrl.offset}; QuickBooks rejects control bytes with OL-222.`,
      hint: `Strip control character ${ctrl.hex} from the statement file.`,
    });
  }

  // 2. Parse OFX 1.x / 2.x structure
  const parsed = parseOfxDocument(byteScan.text);
  const detector = parsed.format === 'ofx-xml' ? 'ofx-xml' : 'qbo-sgml';

  // 3. Structural baseline checks
  checkStructure(parsed, findings);
  checkCurrency(parsed, findings);

  // 4. OL-222 bare ampersands, unescaped angle brackets, field length limits
  checkEntitiesAndChars(parsed, findings);

  // 5. INTU.BID checks
  const bankName = checkIntuBid(parsed, ext, findings);

  // 6. Date format & range checks
  checkDates(parsed, findings);

  // 7. Transaction-level checks (FITID, TRNAMT, Debit/Credit sign inversion)
  const trnStats = checkTransactions(parsed, findings);

  // 8. Balance reconciliation (Opening + Net === Closing)
  const balMeta = checkBalances(parsed, trnStats, options.opening, findings);

  const meta = {
    ofxVersion: parsed.version,
    format: detector,
    bankName: bankName || null,
    intuBid: parsed.intuBids[0]?.value || null,
    currency: parsed.currencies[0]?.value || null,
    transactionCount: parsed.transactions.length,
    netTransactions: formatDecimal(trnStats.netTransactions),
    ledgerBalance: balMeta.ledgerBalanceStr,
    availBalance: balMeta.availBalanceStr,
    openingBalance: balMeta.openingBalanceStr,
    impliedOpeningBalance: balMeta.impliedOpeningBalanceStr,
    balanceDelta: balMeta.deltaStr,
  };

  return {
    detector,
    findings,
    meta,
    parsed,
    byteScan,
  };
}

function checkStructure(parsed, findings) {
  if (!parsed.hasOfxRoot) {
    findings.push({
      ruleId: 'QBO-STRUCT-001',
      ruleName: 'Missing <OFX> root element',
      severity: 'error',
      category: 'structure',
      line: 1,
      column: 1,
      message: 'Missing <OFX> root element; file is not a valid QBO/OFX statement.',
      hint: 'Ensure the file starts with an OFXHEADER block (1.x) or <?xml?>/<?OFX?> declaration (2.x) followed by <OFX>.',
    });
    return;
  }

  if (!parsed.hasSgmlHeader && !parsed.hasXmlDecl && !parsed.hasOfxPi) {
    findings.push({
      ruleId: 'QBO-STRUCT-001',
      ruleName: 'Missing OFX header declaration',
      severity: 'error',
      category: 'structure',
      line: 1,
      column: 1,
      message: 'Missing OFXHEADER (OFX 1.x SGML) or <?xml?>/<?OFX?> header (OFX 2.x XML) before <OFX>.',
      hint: 'Add standard OFXHEADER:100 / VERSION:102 headers for QBO 1.x or <?OFX OFXHEADER="200" VERSION="220"?> for OFX 2.x.',
    });
  }

  if (!parsed.hasMessageSet) {
    findings.push({
      ruleId: 'QBO-STRUCT-001',
      ruleName: 'Missing bank or credit card message set',
      severity: 'error',
      category: 'structure',
      line: 1,
      column: 1,
      message: 'Missing <BANKMSGSRSV1>, <CREDITCARDMSGSRSV1>, or <INVSTMTMSGSRSV1> message set inside <OFX>.',
      hint: 'Wrap statement data in <BANKMSGSRSV1> (checking/savings) or <CREDITCARDMSGSRSV1> (credit card).',
    });
  }
}

function checkCurrency(parsed, findings) {
  if (parsed.currencies.length === 0) {
    if (parsed.hasMessageSet) {
      findings.push({
        ruleId: 'QBO-CUR-001',
        ruleName: 'Missing ISO-4217 currency code',
        severity: 'warning',
        category: 'structure',
        line: 1,
        column: 1,
        message: 'Missing <CURDEF> currency code in statement response.',
        hint: 'Add <CURDEF>USD (or the valid 3-letter ISO-4217 currency code).',
      });
    }
    return;
  }

  for (const cur of parsed.currencies) {
    const code = cur.value.toUpperCase();
    if (!/^[A-Z]{3}$/.test(code) || !ISO_4217_CURRENCIES.has(code)) {
      findings.push({
        ruleId: 'QBO-CUR-001',
        ruleName: 'Invalid ISO-4217 currency code',
        severity: 'error',
        category: 'structure',
        line: cur.line,
        column: cur.column,
        message: `Invalid <CURDEF> value "${cur.value}"; expected a valid 3-letter ISO-4217 currency code (e.g. USD, EUR, GBP).`,
        hint: 'Replace <CURDEF> with a valid ISO-4217 currency code such as USD.',
      });
    }
  }
}

function checkEntitiesAndChars(parsed, findings) {
  for (const field of parsed.leafFields) {
    const val = field.value;
    if (!val) continue;

    // 1. Bare ampersands in text fields (top root cause of QuickBooks OL-222)
    if (TEXT_ENTITY_TAGS.has(field.tag) || val.includes('&')) {
      BARE_AMP_RE.lastIndex = 0;
      let m;
      while ((m = BARE_AMP_RE.exec(val)) !== null) {
        findings.push({
          ruleId: 'QBO-OL222-AMP',
          ruleName: 'Unescaped ampersand in OFX/QBO field (QuickBooks OL-222)',
          severity: 'error',
          category: 'ol-222',
          line: field.line,
          column: field.column + m.index,
          message: `Unescaped '&' in <${field.tag}> ("${truncateSnippet(val)}"); causes QuickBooks Desktop OL-222 import error.`,
          hint: `Escape '&' as '&amp;' inside <${field.tag}>.`,
        });
      }
    }

    // 2. Unescaped '<' or '>' inside field values
    const ltIdx = val.indexOf('<');
    const gtIdx = val.indexOf('>');
    if (ltIdx !== -1 || gtIdx !== -1) {
      const idx = ltIdx !== -1 && (gtIdx === -1 || ltIdx < gtIdx) ? ltIdx : gtIdx;
      const ch = val[idx];
      findings.push({
        ruleId: 'QBO-OL222-CHAR',
        ruleName: 'Unescaped angle bracket in field value',
        severity: 'error',
        category: 'ol-222',
        line: field.line,
        column: field.column + idx,
        message: `Unescaped '${ch}' character inside <${field.tag}> ("${truncateSnippet(val)}"); corrupts SGML/XML parsing and triggers OL-222.`,
        hint: `Replace '${ch}' with '${ch === '<' ? '&lt;' : '&gt;'}' inside <${field.tag}>.`,
      });
    }

    // 3. QuickBooks field length limits (<NAME> > 32, <MEMO> > 255)
    if (field.tag === 'NAME' && val.length > 32) {
      findings.push({
        ruleId: 'QBO-OL222-CHAR',
        ruleName: 'QBO <NAME> exceeds 32-character limit',
        severity: 'warning',
        category: 'ol-222',
        line: field.line,
        column: field.column,
        message: `<NAME> length is ${val.length} characters (exceeds QuickBooks 32-character limit; value will be truncated).`,
        hint: 'Shorten <NAME> to <= 32 characters and move extra details into <MEMO>.',
      });
    }
    if (field.tag === 'MEMO' && val.length > 255) {
      findings.push({
        ruleId: 'QBO-OL222-CHAR',
        ruleName: 'QBO <MEMO> exceeds 255-character limit',
        severity: 'warning',
        category: 'ol-222',
        line: field.line,
        column: field.column,
        message: `<MEMO> length is ${val.length} characters (exceeds QuickBooks 255-character limit; value will be truncated).`,
        hint: 'Trim <MEMO> to <= 255 characters.',
      });
    }
  }
}

function checkIntuBid(parsed, ext, findings) {
  if (!parsed.hasOfxRoot) return null;

  if (parsed.intuBids.length === 0) {
    // Explicit .ofx XML 2.x files without INTU.BID receive a warning (valid OFX, needs BID for QBO import).
    // .qbo files or unnamed buffers require INTU.BID as an error.
    const isPureOfxXml = ext === '.ofx' && parsed.version === '2.x';
    findings.push({
      ruleId: 'QBO-BID-001',
      ruleName: 'Missing <INTU.BID> Intuit Bank ID',
      severity: isPureOfxXml ? 'warning' : 'error',
      category: 'intu-bid',
      line: 1,
      column: 1,
      message: isPureOfxXml
        ? 'Missing <INTU.BID>; valid generic OFX 2.x, but QuickBooks Desktop requires a whitelisted <INTU.BID> for .qbo import.'
        : 'Missing <INTU.BID> tag; QuickBooks rejects .qbo imports without a whitelisted financial institution ID.',
      hint: 'Add <INTU.BID> inside <SONRS> (e.g. 2430 Chase, 6812 Bank of America, 10898 Wells Fargo, 3101 Amex, 53057 Mercury).',
    });
    return null;
  }

  let bankName = null;
  for (const bidField of parsed.intuBids) {
    const raw = bidField.value;
    const isDigits = /^\d+$/.test(raw);
    const isAllZeros = /^0+$/.test(raw);
    const isPlaceholder = PLACEHOLDER_BIDS.has(raw);

    if (!raw || !isDigits || isAllZeros || isPlaceholder) {
      findings.push({
        ruleId: 'QBO-BID-002',
        ruleName: 'Invalid or placeholder <INTU.BID>',
        severity: 'error',
        category: 'intu-bid',
        line: bidField.line,
        column: bidField.column,
        message: `Invalid <INTU.BID> value "${raw}"; must be a non-zero numeric Intuit Bank ID and not a placeholder.`,
        hint: 'Use a valid Intuit Bank ID such as 2430 (Chase), 6812 (BofA), 10898 (Wells Fargo), 24909 (Citi), 15550 (Capital One), 3101 (Amex), or 53057 (Mercury).',
      });
    } else if (!bankName && KNOWN_INTU_BIDS[raw]) {
      bankName = KNOWN_INTU_BIDS[raw];
    }
  }
  return bankName;
}

function checkDates(parsed, findings) {
  const headerDateFields = [
    parsed.statementDates.dtServer,
    parsed.statementDates.dtStart,
    parsed.statementDates.dtEnd,
    parsed.ledgerBal.dtAsOf,
    parsed.availBal.dtAsOf,
  ].filter(Boolean);

  for (const df of headerDateFields) {
    if (!parseOfxDateYmd(df.value)) {
      findings.push({
        ruleId: 'QBO-DATE-001',
        ruleName: 'Invalid OFX date format or calendar date',
        severity: 'error',
        category: 'date',
        line: df.line,
        column: df.column,
        message: `Invalid OFX date "${df.value}" in <${df.tag}>; expected YYYYMMDD[HHMMSS[.XXX][TZ]] with a real calendar date.`,
        hint: `Rewrite <${df.tag}> using OFX format YYYYMMDD (for example 20261231).`,
      });
    }
  }

  const parsedStart = parsed.statementDates.dtStart ? parseOfxDateYmd(parsed.statementDates.dtStart.value) : null;
  const parsedEnd = parsed.statementDates.dtEnd ? parseOfxDateYmd(parsed.statementDates.dtEnd.value) : null;

  if (parsedStart && parsedEnd && parsedStart.ymd > parsedEnd.ymd) {
    findings.push({
      ruleId: 'QBO-DATE-001',
      ruleName: 'Statement <DTSTART> is after <DTEND>',
      severity: 'error',
      category: 'date',
      line: parsed.statementDates.dtEnd.line,
      column: parsed.statementDates.dtEnd.column,
      message: `Statement range is inverted: <DTSTART> (${parsedStart.ymd}) is later than <DTEND> (${parsedEnd.ymd}).`,
      hint: 'Ensure <DTSTART> is on or before <DTEND>.',
    });
  }

  for (const trn of parsed.transactions) {
    const dtPosted = trn.fields.DTPOSTED;
    if (!dtPosted || !dtPosted.value) {
      findings.push({
        ruleId: 'QBO-DATE-001',
        ruleName: 'Missing <DTPOSTED> on transaction',
        severity: 'error',
        category: 'date',
        line: trn.startLine,
        column: 1,
        message: `Transaction #${trn.index + 1} is missing <DTPOSTED>.`,
        hint: 'Provide <DTPOSTED> in YYYYMMDD format for every <STMTTRN>.',
      });
      continue;
    }

    const parsedPosted = parseOfxDateYmd(dtPosted.value);
    if (!parsedPosted) {
      findings.push({
        ruleId: 'QBO-DATE-001',
        ruleName: 'Invalid transaction <DTPOSTED>',
        severity: 'error',
        category: 'date',
        line: dtPosted.line,
        column: dtPosted.column,
        message: `Invalid <DTPOSTED> "${dtPosted.value}" in transaction #${trn.index + 1}; expected YYYYMMDD[HHMMSS[.XXX][TZ]].`,
        hint: 'Convert date to strict OFX YYYYMMDD format (e.g. 20261215).',
      });
    } else if (parsedStart && parsedEnd && parsedStart.ymd <= parsedEnd.ymd) {
      if (parsedPosted.ymd < parsedStart.ymd || parsedPosted.ymd > parsedEnd.ymd) {
        findings.push({
          ruleId: 'QBO-DATE-002',
          ruleName: 'Transaction <DTPOSTED> outside statement range',
          severity: 'warning',
          category: 'date',
          line: dtPosted.line,
          column: dtPosted.column,
          message: `Transaction #${trn.index + 1} date ${parsedPosted.ymd} is outside statement window <DTSTART>..DTEND (${parsedStart.ymd}..${parsedEnd.ymd}).`,
          hint: 'Adjust <DTSTART>/<DTEND> to cover all posted transactions or verify the transaction date.',
        });
      }
    }

    if (trn.fields.DTUSER && trn.fields.DTUSER.value && !parseOfxDateYmd(trn.fields.DTUSER.value)) {
      findings.push({
        ruleId: 'QBO-DATE-001',
        ruleName: 'Invalid transaction <DTUSER>',
        severity: 'error',
        category: 'date',
        line: trn.fields.DTUSER.line,
        column: trn.fields.DTUSER.column,
        message: `Invalid <DTUSER> "${trn.fields.DTUSER.value}" in transaction #${trn.index + 1}.`,
        hint: 'Convert <DTUSER> to strict OFX YYYYMMDD format.',
      });
    }
  }
}

function checkTransactions(parsed, findings) {
  const seenFitIds = new Map();
  let netTransactions = ZERO;
  let validAmountCount = 0;
  let positiveCount = 0;
  let negativeCount = 0;
  const signFlips = [];

  for (const trn of parsed.transactions) {
    // 1. FITID presence & uniqueness
    const fitidField = trn.fields.FITID;
    if (!fitidField || !fitidField.value) {
      findings.push({
        ruleId: 'QBO-FITID-001',
        ruleName: 'Missing <FITID> transaction ID',
        severity: 'error',
        category: 'fitid',
        line: trn.startLine,
        column: 1,
        message: `Transaction #${trn.index + 1} is missing <FITID>; QuickBooks requires a unique FITID per transaction.`,
        hint: 'Assign a stable, unique <FITID> (e.g. YYYYMMDD + sequence/hash) to each <STMTTRN>.',
      });
    } else {
      const id = fitidField.value;
      if (seenFitIds.has(id)) {
        const firstLine = seenFitIds.get(id);
        findings.push({
          ruleId: 'QBO-FITID-001',
          ruleName: 'Duplicate <FITID> in statement',
          severity: 'error',
          category: 'fitid',
          line: fitidField.line,
          column: fitidField.column,
          message: `Duplicate <FITID> "${id}" (first seen at line ${firstLine}); QuickBooks silently drops duplicate FITIDs, causing missing ledger entries.`,
          hint: 'Make every <FITID> unique across the file (e.g. append a deterministic suffix).',
        });
      } else {
        seenFitIds.set(id, fitidField.line);
      }
    }

    // 2. TRNAMT numeric check
    const amtField = trn.fields.TRNAMT;
    if (!amtField || !amtField.value) {
      findings.push({
        ruleId: 'QBO-AMT-001',
        ruleName: 'Missing <TRNAMT>',
        severity: 'error',
        category: 'amount',
        line: trn.startLine,
        column: 1,
        message: `Transaction #${trn.index + 1} is missing <TRNAMT>.`,
        hint: 'Provide a numeric <TRNAMT> (dot decimal, signed for debit/credit).',
      });
      continue;
    }

    const amt = parseDecimal(amtField.value, { decimalSep: '.' });
    if (amt === null) {
      findings.push({
        ruleId: 'QBO-AMT-001',
        ruleName: 'Malformed <TRNAMT>',
        severity: 'error',
        category: 'amount',
        line: amtField.line,
        column: amtField.column,
        message: `Invalid <TRNAMT> "${amtField.value}"; OFX requires plain signed dot-decimal numbers without currency symbols or commas.`,
        hint: 'Format <TRNAMT> as a plain decimal such as -45.99 or 1250.00.',
      });
      continue;
    }

    validAmountCount++;
    netTransactions += amt;
    if (amt > ZERO) positiveCount++;
    else if (amt < ZERO) negativeCount++;

    // 3. Debit / Credit sign inversion detection
    const trnType = (trn.fields.TRNTYPE?.value || '').toUpperCase();
    if (OUTFLOW_TRNTYPES.has(trnType) && amt > ZERO) {
      const suggested = formatDecimal(-amt);
      signFlips.push({ line: amtField.line, current: amtField.value, suggested, trnType });
      findings.push({
        ruleId: 'QBO-SIGN-001',
        ruleName: 'Inverted sign on outflow transaction',
        severity: 'error',
        category: 'sign',
        line: amtField.line,
        column: amtField.column,
        message: `Sign inversion: <TRNTYPE>${trnType} has positive <TRNAMT>${amtField.value}; outflows must be negative in OFX/QBO.`,
        hint: `Change <TRNAMT> from ${amtField.value} to ${suggested} (or verify <TRNTYPE>).`,
      });
    } else if (INFLOW_TRNTYPES.has(trnType) && amt < ZERO) {
      const suggested = formatDecimal(-amt);
      signFlips.push({ line: amtField.line, current: amtField.value, suggested, trnType });
      findings.push({
        ruleId: 'QBO-SIGN-001',
        ruleName: 'Inverted sign on inflow transaction',
        severity: 'error',
        category: 'sign',
        line: amtField.line,
        column: amtField.column,
        message: `Sign inversion: <TRNTYPE>${trnType} has negative <TRNAMT>${amtField.value}; inflows must be positive in OFX/QBO.`,
        hint: `Change <TRNAMT> from ${amtField.value} to ${suggested} (or verify <TRNTYPE>).`,
      });
    } else if (trnType === 'XFER' && amt > ZERO) {
      const desc = `${trn.fields.NAME?.value || ''} ${trn.fields.MEMO?.value || ''}`;
      if (/\b(?:OUTGOING|TRANSFER\s+TO|WITHDRAWAL|WIRE\s+OUT|SENT\s+TO)\b/i.test(desc)) {
        findings.push({
          ruleId: 'QBO-SIGN-001',
          ruleName: 'Possible inverted sign on outgoing transfer',
          severity: 'warning',
          category: 'sign',
          line: amtField.line,
          column: amtField.column,
          message: `Outgoing transfer <TRNTYPE>XFER ("${truncateSnippet(desc.trim())}") has positive <TRNAMT>${amtField.value}.`,
          hint: `Verify whether <TRNAMT> should be negative (${formatDecimal(-amt)}).`,
        });
      }
    }
  }

  return {
    netTransactions,
    validAmountCount,
    positiveCount,
    negativeCount,
    signFlips,
  };
}

function checkBalances(parsed, trnStats, openingOption, findings) {
  let ledgerBal = null;
  let availBal = null;

  if (parsed.ledgerBal.balAmt) {
    ledgerBal = parseDecimal(parsed.ledgerBal.balAmt.value, { decimalSep: '.' });
    if (ledgerBal === null) {
      findings.push({
        ruleId: 'QBO-BAL-002',
        ruleName: 'Malformed <LEDGERBAL><BALAMT>',
        severity: 'error',
        category: 'balance',
        line: parsed.ledgerBal.balAmt.line,
        column: parsed.ledgerBal.balAmt.column,
        message: `Malformed <LEDGERBAL><BALAMT> value "${parsed.ledgerBal.balAmt.value}"; expected a signed decimal number.`,
        hint: 'Fix <LEDGERBAL><BALAMT> to a valid decimal amount such as 1542.80.',
      });
    }
  }

  if (parsed.availBal.balAmt) {
    availBal = parseDecimal(parsed.availBal.balAmt.value, { decimalSep: '.' });
    if (availBal === null) {
      findings.push({
        ruleId: 'QBO-BAL-002',
        ruleName: 'Malformed <AVAILBAL><BALAMT>',
        severity: 'error',
        category: 'balance',
        line: parsed.availBal.balAmt.line,
        column: parsed.availBal.balAmt.column,
        message: `Malformed <AVAILBAL><BALAMT> value "${parsed.availBal.balAmt.value}"; expected a signed decimal number.`,
        hint: 'Fix <AVAILBAL><BALAMT> to a valid decimal amount.',
      });
    }
  }

  // Resolve opening balance: CLI --opening overrides file-embedded opening balance
  let openingBal = null;
  if (openingOption !== undefined && openingOption !== null && openingOption !== '') {
    openingBal = typeof openingOption === 'bigint' ? openingOption : parseLooseAmount(String(openingOption));
  } else if (parsed.declaredOpeningBalance) {
    openingBal = parseLooseAmount(parsed.declaredOpeningBalance.raw);
  }

  const impliedOpening = ledgerBal !== null ? ledgerBal - trnStats.netTransactions : null;
  let delta = null;

  if (openingBal !== null && ledgerBal !== null) {
    const expectedClosing = openingBal + trnStats.netTransactions;
    delta = ledgerBal - expectedClosing;
    if (delta !== ZERO) {
      const diffAbs = delta >= ZERO ? delta : -delta;
      const line = parsed.ledgerBal.balAmt?.line || parsed.ledgerBal.line || 1;
      findings.push({
        ruleId: 'QBO-BAL-001',
        ruleName: 'Opening + Net transactions does not match Closing balance',
        severity: 'error',
        category: 'balance',
        line,
        column: parsed.ledgerBal.balAmt?.column || 1,
        message: `Balance mismatch: Opening (${formatDecimal(openingBal)}) + Net (${formatDecimal(trnStats.netTransactions)}) = ${formatDecimal(expectedClosing)}, but <LEDGERBAL> is ${formatDecimal(ledgerBal)} (diff ${delta > ZERO ? '+' : '-'}$${formatDecimal(diffAbs)}).`,
        hint: `Check for missing, duplicated, or sign-inverted transactions totaling $${formatDecimal(diffAbs)}.`,
      });
    }
  }

  // Suspicious all-same-sign diagnostic when there are >=6 transactions with no explicit opening balance
  // and net sum alone has opposite sign or huge discrepancy against ledger balance.
  if (
    openingBal === null &&
    trnStats.validAmountCount >= 6 &&
    trnStats.signFlips.length === 0 &&
    (trnStats.positiveCount === trnStats.validAmountCount || trnStats.negativeCount === trnStats.validAmountCount)
  ) {
    const allPos = trnStats.positiveCount === trnStats.validAmountCount;
    const hasMixedTypes = new Set(parsed.transactions.map((t) => (t.fields.TRNTYPE?.value || '').toUpperCase())).size > 1;
    if (hasMixedTypes) {
      findings.push({
        ruleId: 'QBO-BAL-002',
        ruleName: 'All transactions share the same sign across mixed transaction types',
        severity: 'warning',
        category: 'balance',
        line: parsed.transactions[0]?.startLine || 1,
        column: 1,
        message: `All ${trnStats.validAmountCount} transactions are ${allPos ? 'positive' : 'negative'} across multiple <TRNTYPE> values; verify whether debit/credit signs were flattened.`,
        hint: 'Pass --opening <amount> to reconcile against <LEDGERBAL> and verify transaction signs.',
      });
    }
  }

  return {
    ledgerBalanceStr: ledgerBal !== null ? formatDecimal(ledgerBal) : null,
    availBalanceStr: availBal !== null ? formatDecimal(availBal) : null,
    openingBalanceStr: openingBal !== null ? formatDecimal(openingBal) : null,
    impliedOpeningBalanceStr: impliedOpening !== null ? formatDecimal(impliedOpening) : null,
    deltaStr: delta !== null ? formatDecimal(delta) : null,
  };
}

function truncateSnippet(s, max = 48) {
  if (s.length <= max) return s;
  return `${s.slice(0, max - 3)}...`;
}
