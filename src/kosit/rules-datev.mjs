/**
 * DATEV EXTF v700 / Formatversion 13 (Buchungsstapel) Strict Validator.
 * Validates raw Buffer encoding (Windows-1252 vs UTF-8 BOM), CRLF line endings,
 * exact 31-column EXTF header, mandatory booking row syntax, Belegdatum DDMM,
 * Belegfeld 1 character/length hygiene, and Col 118 Generalumkehr reversal rules.
 */

import { isValidYyyyMmDd } from './rules-cii.mjs';
import { parseDecimal } from '../shared/decimal.mjs';

const DATEV_HEADER_COLS = 31;
const ALLOWED_RECHNUNGSLEGUNG = new Set(['0', '30', '40', '50', '64']);
const UMSATZ_RE = /^(?!0{1,10},00)\d{1,10},\d{2}$/;
const KONTO_RE = /^(?!0{1,9}$)(\d{1,9})$/;
const BELEGFELD1_RE = /^[\w$&%*+\-/]{0,36}$/;

/**
 * Inspect raw file Buffer for UTF-8 BOM, bare UTF-8 umlauts (fatal in DATEV Desktop),
 * UTF-16 BOM, NUL bytes, and CRLF line endings.
 * @param {Buffer} buf
 */
export function inspectDatevEncoding(buf) {
  const issues = [];
  let encoding = 'windows-1252';
  let startOffset = 0;

  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) {
    issues.push({
      severity: 'error',
      ruleId: 'DATEV-ENC-002',
      ruleName: 'Unsupported UTF-16 encoding',
      line: 1,
      column: 1,
      message: 'DATEV EXTF files must be encoded in Windows-1252 (CP1252) or UTF-8 with BOM; UTF-16 is rejected.',
      hint: 'Re-encode the file as Windows-1252 (recommended) or UTF-8 with BOM (EF BB BF).',
    });
    return { encoding: 'utf-16', text: '', issues };
  }

  const hasUtf8Bom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  if (hasUtf8Bom) {
    encoding = 'utf-8-bom';
    startOffset = 3;
  }

  // Unified NUL (0x00) byte check across all encoding branches (including UTF-8 BOM)
  let nulLine = 1;
  for (let i = startOffset; i < buf.length; i++) {
    if (buf[i] === 0x0a) nulLine++;
    if (buf[i] === 0x00) {
      issues.push({
        severity: 'error',
        ruleId: 'DATEV-ENC-002',
        ruleName: 'NUL byte in EXTF stream',
        line: nulLine,
        column: 1,
        message: 'Unexpected NUL (0x00) byte found in EXTF file.',
        hint: 'Ensure clean single-byte CP1252 or UTF-8+BOM text export.',
      });
      break;
    }
  }

  if (!hasUtf8Bom) {
    // Detect UTF-8 multi-byte sequences (e.g. German umlauts 0xC3 0xA4/0xB6/0xBC/0x9F or € 0xE2 0x82 0xAC) WITHOUT BOM
    let utf8MultiByteCount = 0;
    let firstUtf8Line = 1;
    let currentLine = 1;
    for (let i = 0; i < buf.length; i++) {
      const b = buf[i];
      if (b === 0x0a) currentLine++;
      if ((b === 0xc3 || b === 0xc2) && i + 1 < buf.length && buf[i + 1] >= 0x80 && buf[i + 1] <= 0xbf) {
        if (utf8MultiByteCount === 0) firstUtf8Line = currentLine;
        utf8MultiByteCount++;
        i++;
      } else if (b === 0xe2 && i + 2 < buf.length && buf[i + 1] === 0x82 && buf[i + 2] === 0xac) {
        if (utf8MultiByteCount === 0) firstUtf8Line = currentLine;
        utf8MultiByteCount++;
        i += 2;
      }
    }
    if (utf8MultiByteCount > 0) {
      encoding = 'utf-8-no-bom';
      issues.push({
        severity: 'error',
        ruleId: 'DATEV-ENC-001',
        ruleName: 'UTF-8 without BOM corrupts umlauts in DATEV',
        line: firstUtf8Line,
        column: 1,
        message: `Detected ${utf8MultiByteCount} UTF-8 multi-byte character(s) without a UTF-8 BOM (EF BB BF). DATEV Rechnungswesen Desktop interprets BOM-less files as Windows-1252, corrupting Ä/Ö/Ü/ß.`,
        hint: 'Export as Windows-1252 (CP1252) or prepend UTF-8 BOM (0xEF 0xBB 0xBF).',
      });
    }
  }

  // Check CRLF line endings
  let bareLfLines = [];
  let lineNo = 1;
  for (let i = startOffset; i < buf.length; i++) {
    if (buf[i] === 0x0a) {
      if (i === startOffset || buf[i - 1] !== 0x0d) {
        bareLfLines.push(lineNo);
      }
      lineNo++;
    }
  }
  if (bareLfLines.length > 0) {
    issues.push({
      severity: 'error',
      ruleId: 'DATEV-EOL-001',
      ruleName: 'Non-CRLF line endings',
      line: bareLfLines[0],
      column: 1,
      message: `Found ${bareLfLines.length} line(s) terminated with bare LF (\\n) instead of mandatory CRLF (\\r\\n) (first at line ${bareLfLines[0]}).`,
      hint: 'Convert all line endings to CRLF (\\r\\n) before importing into DATEV.',
    });
  }

  const slice = buf.subarray(startOffset);
  let text;
  if (encoding === 'utf-8-bom' || encoding === 'utf-8-no-bom') {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(slice);
    } catch {
      issues.push({
        severity: 'error',
        ruleId: 'DATEV-ENC-002',
        ruleName: 'Invalid UTF-8 byte sequence in EXTF stream',
        line: 1,
        column: 1,
        message: 'EXTF file contains invalid UTF-8 byte sequence(s) (e.g., 0xFF or non-UTF-8 bytes in a UTF-8 stream).',
        hint: 'Re-encode the file strictly as valid UTF-8 with BOM or Windows-1252 (CP1252).',
      });
      text = new TextDecoder('utf-8', { fatal: false }).decode(slice);
    }
  } else {
    // Decode Windows-1252 losslessly using TextDecoder
    text = new TextDecoder('windows-1252').decode(slice);
  }
  return { encoding, text, issues };
}

/**
 * Parse a single semicolon-delimited DATEV CSV line, preserving raw token info (quoted vs unquoted).
 * @param {string} line
 * @returns {{ fields: Array<{ raw: string, value: string, quoted: boolean }>, error?: string }}
 */
export function parseDatevLine(line) {
  const fields = [];
  let i = 0;
  const len = line.length;

  while (i <= len) {
    if (i === len) {
      fields.push({ raw: '', value: '', quoted: false });
      break;
    }
    if (line[i] === '"') {
      const start = i;
      i++;
      let val = '';
      let closed = false;
      while (i < len) {
        if (line[i] === '"') {
          if (i + 1 < len && line[i + 1] === '"') {
            val += '"';
            i += 2;
          } else {
            closed = true;
            i++;
            break;
          }
        } else {
          val += line[i++];
        }
      }
      if (!closed) {
        return { fields, error: `Unterminated quoted string starting at column offset ${start + 1}` };
      }
      const raw = line.slice(start, i);
      fields.push({ raw, value: val, quoted: true });
      if (i < len) {
        if (line[i] !== ';') {
          return { fields, error: `Expected ';' delimiter after quoted field at offset ${i + 1}, found "${line[i]}"` };
        }
        i++;
        if (i === len) {
          fields.push({ raw: '', value: '', quoted: false });
          break;
        }
      } else {
        break;
      }
    } else {
      const semi = line.indexOf(';', i);
      if (semi === -1) {
        const raw = line.slice(i);
        fields.push({ raw, value: raw, quoted: false });
        break;
      } else {
        const raw = line.slice(i, semi);
        fields.push({ raw, value: raw, quoted: false });
        i = semi + 1;
        if (i === len) {
          fields.push({ raw: '', value: '', quoted: false });
          break;
        }
      }
    }
  }

  return { fields };
}

/**
 * Validate a 17-digit DATEV Header Col 6 timestamp (YYYYMMDDHHMMSSmmm).
 */
function isValidDatevTimestamp(val) {
  if (!/^\d{17}$/.test(val)) return false;
  if (!isValidYyyyMmDd(val.slice(0, 8))) return false;
  const hh = Number(val.slice(8, 10));
  const mm = Number(val.slice(10, 12));
  const ss = Number(val.slice(12, 14));
  return hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && ss >= 0 && ss <= 59;
}

/**
 * Validate a 4-digit DDMM Belegdatum against the fiscal year derived from WJ-Beginn.
 */
function isValidDdMm(ddmm, wjBeginn) {
  if (!/^\d{4}$/.test(ddmm)) return false;
  const dd = Number(ddmm.slice(0, 2));
  const mm = Number(ddmm.slice(2, 4));
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return false;
  let year = 2026;
  if (wjBeginn && isValidYyyyMmDd(wjBeginn)) {
    const startYear = Number(wjBeginn.slice(0, 4));
    const startMonth = Number(wjBeginn.slice(4, 6));
    year = mm < startMonth ? startYear + 1 : startYear;
  }
  const dt = new Date(Date.UTC(year, mm - 1, dd));
  return dt.getUTCMonth() === mm - 1 && dt.getUTCDate() === dd;
}

/**
 * Validate a DATEV EXTF v700/v13 Buchungsstapel Buffer (or UTF-8 string).
 * @param {Buffer|string} input
 * @returns {{ findings: Array<object>, meta: object }}
 */
export function lintDatevExtf(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  const findings = [];
  const add = (severity, ruleId, ruleName, message, line = 1, column = 1, hint = '') => {
    findings.push({
      severity,
      ruleId,
      ruleName,
      category: 'datev-extf',
      line,
      column,
      message,
      hint,
    });
  };

  if (buf.length === 0) {
    add('error', 'DATEV-STRUCT-001', 'Empty EXTF file', 'DATEV EXTF file is empty.', 1, 1);
    return { findings, meta: { encoding: 'unknown', rowCount: 0 } };
  }

  const enc = inspectDatevEncoding(buf);
  for (const iss of enc.issues) {
    findings.push({ ...iss, category: 'datev-extf' });
  }
  if (enc.encoding === 'utf-16') {
    return { findings, meta: { encoding: enc.encoding, rowCount: 0 } };
  }

  // Split lines while stripping trailing empty line after final CRLF
  const rawLines = enc.text.split(/\r\n|\n/);
  while (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }

  if (rawLines.length < 2) {
    add('error', 'DATEV-STRUCT-002', 'Incomplete EXTF structure', 'DATEV EXTF file must contain at least Line 1 (31-col header) and Line 2 (column titles).', 1, 1);
    return { findings, meta: { encoding: enc.encoding, rowCount: 0 } };
  }

  // --- LINE 1: 31-column EXTF Header ---
  const hParsed = parseDatevLine(rawLines[0]);
  if (hParsed.error) {
    add('error', 'DATEV-HDR-SYNTAX', 'Malformed EXTF Header CSV', hParsed.error, 1, 1);
    return { findings, meta: { encoding: enc.encoding, rowCount: 0 } };
  }

  const h = hParsed.fields;
  if (h.length !== DATEV_HEADER_COLS) {
    add(
      'error',
      'DATEV-HDR-001',
      'Invalid EXTF header column count',
      `Line 1 EXTF header must have exactly 31 semicolon-separated columns (30 semicolons), found ${h.length}.`,
      1,
      1,
      'Verify all 31 DATEV v700 header columns including reserved empty slots.'
    );
  }

  const getH = (col1) => h[col1 - 1] || { raw: '', value: '', quoted: false };

  // Col 1: "EXTF" or "DTVF"
  const c1 = getH(1);
  if (!c1.quoted || (c1.value !== 'EXTF' && c1.value !== 'DTVF')) {
    add('error', 'DATEV-HDR-002', 'Invalid DATEV-Format-KZ (Col 1)', `Header Col 1 must be quoted "EXTF" or "DTVF", got ${c1.raw || '<empty>'}.`, 1, 1);
  }
  // Col 2: 700 (unquoted)
  const c2 = getH(2);
  if (c2.quoted || c2.value !== '700') {
    add('error', 'DATEV-HDR-003', 'Invalid Versionsnummer (Col 2)', `Header Col 2 must be unquoted 700, got ${c2.raw || '<empty>'}.`, 1, 2);
  }
  // Col 3: 21 (Buchungsstapel)
  const c3 = getH(3);
  if (c3.quoted || c3.value !== '21') {
    add('error', 'DATEV-HDR-004', 'Invalid Datenkategorie (Col 3)', `Header Col 3 must be unquoted 21 (Buchungsstapel), got ${c3.raw || '<empty>'}.`, 1, 3);
  }
  // Col 4: "Buchungsstapel"
  const c4 = getH(4);
  if (!c4.quoted || c4.value !== 'Buchungsstapel') {
    add('error', 'DATEV-HDR-005', 'Invalid Formatname (Col 4)', `Header Col 4 must be "Buchungsstapel", got ${c4.raw || '<empty>'}.`, 1, 4);
  }
  // Col 5: Formatversion 13 (12 allowed with warning)
  const c5 = getH(5);
  if (c5.quoted || (c5.value !== '13' && c5.value !== '12')) {
    add('error', 'DATEV-HDR-006', 'Invalid Formatversion (Col 5)', `Header Col 5 must be unquoted 13 (or legacy 12), got ${c5.raw || '<empty>'}.`, 1, 5, 'Use Formatversion 13 for current DATEV v700 Buchungsstapel.');
  } else if (c5.value === '12') {
    add('warning', 'DATEV-HDR-006', 'Legacy Formatversion 12', 'Header Col 5 uses legacy Formatversion 12; Formatversion 13 is the current DATEV standard.', 1, 5);
  }
  // Col 6: Erzeugt am YYYYMMDDHHMMSSFFF (17 digits with valid calendar date & HH:MM:SS range)
  const c6 = getH(6);
  if (c6.quoted || !isValidDatevTimestamp(c6.value)) {
    add('error', 'DATEV-HDR-007', 'Invalid Erzeugt am timestamp (Col 6)', `Header Col 6 must be an unquoted 17-digit valid timestamp YYYYMMDDHHMMSSmmm (HH 00-23, MM 00-59, SS 00-59), got ${c6.raw || '<empty>'}.`, 1, 6);
  }
  // Col 11: Beraternummer (4-7 digits)
  const c11 = getH(11);
  if (c11.quoted || !/^\d{4,7}$/.test(c11.value)) {
    add('error', 'DATEV-HDR-008', 'Invalid Beraternummer (Col 11)', `Header Col 11 Beraternummer must be 4–7 unquoted digits, got ${c11.raw || '<empty>'}.`, 1, 11);
  }
  // Col 12: Mandantennummer (1-5 digits)
  const c12 = getH(12);
  if (c12.quoted || !/^\d{1,5}$/.test(c12.value)) {
    add('error', 'DATEV-HDR-009', 'Invalid Mandantennummer (Col 12)', `Header Col 12 Mandantennummer must be 1–5 unquoted digits, got ${c12.raw || '<empty>'}.`, 1, 12);
  }
  // Col 13: WJ-Beginn (YYYYMMDD)
  const c13 = getH(13);
  if (c13.quoted || !isValidYyyyMmDd(c13.value)) {
    add('error', 'DATEV-HDR-010', 'Invalid WJ-Beginn (Col 13)', `Header Col 13 WJ-Beginn (fiscal year start) must be a valid YYYYMMDD date, got ${c13.raw || '<empty>'}.`, 1, 13);
  }
  // Col 14: Sachkontenlänge (4-8)
  const c14 = getH(14);
  const sachkontenLen = /^[4-8]$/.test(c14.value) && !c14.quoted ? Number(c14.value) : null;
  if (sachkontenLen === null) {
    add('error', 'DATEV-HDR-011', 'Invalid Sachkontenlänge (Col 14)', `Header Col 14 Sachkontenlänge must be an integer between 4 and 8, got ${c14.raw || '<empty>'}.`, 1, 14);
  }
  // Col 15 & 16: Datum von / Datum bis
  const c15 = getH(15);
  const c16 = getH(16);
  if (c15.quoted || !isValidYyyyMmDd(c15.value)) {
    add('error', 'DATEV-HDR-012', 'Invalid Datum von (Col 15)', `Header Col 15 Datum von must be YYYYMMDD, got ${c15.raw || '<empty>'}.`, 1, 15);
  }
  if (c16.quoted || !isValidYyyyMmDd(c16.value)) {
    add('error', 'DATEV-HDR-012', 'Invalid Datum bis (Col 16)', `Header Col 16 Datum bis must be YYYYMMDD, got ${c16.raw || '<empty>'}.`, 1, 16);
  }
  if (isValidYyyyMmDd(c15.value) && isValidYyyyMmDd(c16.value) && c15.value > c16.value) {
    add('error', 'DATEV-HDR-012', 'Datum von > Datum bis', `Header Col 15 Datum von (${c15.value}) is after Col 16 Datum bis (${c16.value}).`, 1, 15);
  }
  // Col 17: Bezeichnung <= 30 chars
  const c17 = getH(17);
  if (c17.value.length > 30) {
    add('error', 'DATEV-HDR-013', 'Bezeichnung exceeds 30 chars (Col 17)', `Header Col 17 Bezeichnung length is ${c17.value.length} (max 30).`, 1, 17);
  }
  // Col 19: Buchungstyp 1 or 2
  const c19 = getH(19);
  if (c19.value && (c19.quoted || (c19.value !== '1' && c19.value !== '2'))) {
    add('error', 'DATEV-HDR-014', 'Invalid Buchungstyp (Col 19)', `Header Col 19 Buchungstyp must be 1 or 2, got ${c19.raw}.`, 1, 19);
  }
  // Col 20: Rechnungslegungszweck
  const c20 = getH(20);
  if (c20.value && (c20.quoted || !ALLOWED_RECHNUNGSLEGUNG.has(c20.value))) {
    add('error', 'DATEV-HDR-015', 'Invalid Rechnungslegungszweck (Col 20)', `Header Col 20 must be one of 0, 30, 40, 50, 64; got ${c20.raw}.`, 1, 20);
  }
  // Col 21: Festschreibung 0 or 1
  const c21 = getH(21);
  if (c21.quoted || (c21.value !== '0' && c21.value !== '1')) {
    add('error', 'DATEV-HDR-016', 'Invalid Festschreibung (Col 21)', `Header Col 21 Festschreibung must be unquoted 0 or 1, got ${c21.raw || '<empty>'}.`, 1, 21);
  } else if (c21.value === '1') {
    add('note', 'DATEV-HDR-016', 'Batch locked on import (Festschreibung=1)', 'Header Col 21 Festschreibung is 1; bookings will be permanently locked upon DATEV import (0 is recommended for tax advisor review).', 1, 21);
  }
  // Col 22: WKZ (ISO-4217 currency)
  const c22 = getH(22);
  if (!c22.quoted || !/^[A-Z]{3}$/.test(c22.value)) {
    add('error', 'DATEV-HDR-017', 'Invalid WKZ Currency (Col 22)', `Header Col 22 WKZ must be a quoted 3-letter ISO-4217 currency code (e.g., "EUR"), got ${c22.raw || '<empty>'}.`, 1, 22);
  }
  // Col 27: Sachkontenrahmen ("03", "04", etc.)
  const c27 = getH(27);
  if (c27.raw && (!c27.quoted || !/^(\d{2}){0,2}$/.test(c27.value))) {
    add('error', 'DATEV-HDR-018', 'Invalid Sachkontenrahmen (Col 27)', `Header Col 27 Sachkontenrahmen must be quoted 2 or 4 digits (e.g., "03" or "04"), got ${c27.raw}.`, 1, 27);
  }
  // Col 31: Anwendungsinformation <= 16 chars
  const c31 = getH(31);
  if (c31.value.length > 16) {
    add('error', 'DATEV-HDR-019', 'Anwendungsinformation exceeds 16 chars (Col 31)', `Header Col 31 length is ${c31.value.length} (max 16).`, 1, 31);
  }

  // --- LINE 2: Column Title Row ---
  const titleParsed = parseDatevLine(rawLines[1]);
  if (titleParsed.error || titleParsed.fields.length < 14) {
    add(
      'error',
      'DATEV-TITLE-001',
      'Invalid Line 2 column titles',
      titleParsed.error || `Line 2 must contain official DATEV column headers (found only ${titleParsed.fields.length} columns).`,
      2,
      1
    );
  } else {
    const firstCol = titleParsed.fields[0].value;
    if (!firstCol.toLowerCase().includes('umsatz')) {
      add('error', 'DATEV-TITLE-001', 'Unexpected Line 2 header row', `Line 2 Col 1 should be "Umsatz (ohne Soll/Haben-Kz)", got "${firstCol}".`, 2, 1);
    }
  }

  // --- LINE 3+: Data Rows ---
  const dataRowCount = rawLines.length - 2;
  const normalEntriesByKey = new Map(); // 5-field key -> Array<{ line, sh }>
  const stornoEntries = [];

  for (let idx = 2; idx < rawLines.length; idx++) {
    const lineNo = idx + 1;
    const parsed = parseDatevLine(rawLines[idx]);
    if (parsed.error) {
      add('error', 'DATEV-ROW-SYNTAX', 'Malformed CSV booking row', parsed.error, lineNo, 1);
      continue;
    }
    const cols = parsed.fields;
    if (cols.length < 14) {
      add('error', 'DATEV-ROW-000', 'Too few columns in booking row', `Booking row has only ${cols.length} columns (minimum 14 required through Buchungstext).`, lineNo, 1);
      continue;
    }

    const col = (n) => cols[n - 1] || { raw: '', value: '', quoted: false };

    // Col 1: Umsatz (positive, comma decimal, non-zero, no thousands dot, no quotes)
    const umsatz = col(1);
    if (umsatz.quoted || !UMSATZ_RE.test(umsatz.value)) {
      let detail = `Col 1 Umsatz "${umsatz.raw}" is invalid.`;
      if (umsatz.value.startsWith('-')) {
        detail = `Col 1 Umsatz "${umsatz.raw}" must NEVER be negative; use Col 2 "S"/"H" or Col 118 Generalumkehr="1" for reversals.`;
      } else if (umsatz.value === '0,00' || /^0+,00$/.test(umsatz.value)) {
        detail = `Col 1 Umsatz "${umsatz.raw}" must not be zero (0,00).`;
      } else if (umsatz.value.includes('.')) {
        detail = `Col 1 Umsatz "${umsatz.raw}" uses dot notation; DATEV requires comma decimals with no thousands separator (e.g., 1234,56).`;
      }
      add('error', 'DATEV-ROW-001', 'Invalid Umsatz amount (Col 1)', detail, lineNo, 1, 'Format Umsatz as positive unquoted decimal with comma separator (e.g., 119,00).');
    }

    // Col 2: Soll/Haben-Kennzeichen ("S" or "H")
    const sh = col(2);
    if (!sh.quoted || (sh.value !== 'S' && sh.value !== 'H')) {
      add('error', 'DATEV-ROW-002', 'Invalid Soll/Haben-Kennzeichen (Col 2)', `Col 2 must be quoted "S" or "H", got ${sh.raw || '<empty>'}.`, lineNo, 2);
    }

    // Col 7 Konto & Col 8 Gegenkonto
    for (const [colIdx, label] of [[7, 'Konto'], [8, 'Gegenkonto']]) {
      const acc = col(colIdx);
      if (acc.quoted || !KONTO_RE.test(acc.value)) {
        add('error', 'DATEV-ROW-003', `Invalid ${label} (Col ${colIdx})`, `Col ${colIdx} ${label} must be unquoted non-zero digits (1–9 chars), got ${acc.raw || '<empty>'}.`, lineNo, colIdx);
      } else if (sachkontenLen !== null) {
        const len = acc.value.length;
        if (len !== sachkontenLen && len !== sachkontenLen + 1) {
          add(
            'error',
            'DATEV-ROW-003',
            `${label} length mismatch with Sachkontenlänge`,
            `Col ${colIdx} ${label} "${acc.value}" has ${len} digits, expected ${sachkontenLen} (G/L account) or ${sachkontenLen + 1} (Personenkonto) per Header Col 14.`,
            lineNo,
            colIdx,
            `Use ${sachkontenLen}-digit G/L accounts or ${sachkontenLen + 1}-digit sub-ledger accounts (do not embed BU-Schlüssel into Konto).`
          );
        }
      }
    }

    // Col 9: BU-Schlüssel
    const bu = col(9);
    if (bu.raw && (!bu.quoted || !/^\d{0,4}$/.test(bu.value))) {
      add('error', 'DATEV-ROW-007', 'Invalid BU-Schlüssel (Col 9)', `Col 9 BU-Schlüssel must be quoted digits (0–4 chars), got ${bu.raw}.`, lineNo, 9);
    } else if (bu.value === '20') {
      add(
        'warning',
        'DATEV-STORNO-002',
        'Deprecated BU-Schlüssel "20" for Storno (#REW92185)',
        'Col 9 uses legacy BU-Schlüssel="20" for Generalumkehr, which triggers DATEV notice #REW92185 and occupies the tax key slot.',
        lineNo,
        9,
        'Use Col 118 Generalumkehr="1" with unchanged S/H and positive Umsatz instead.'
      );
    }

    // Col 10: Belegdatum (4-digit DDMM)
    const bdat = col(10);
    if (bdat.quoted || !isValidDdMm(bdat.value, c13.value)) {
      add(
        'error',
        'DATEV-ROW-004',
        'Invalid Belegdatum (Col 10)',
        `Col 10 Belegdatum must be an unquoted 4-digit valid DDMM date (e.g., 0105 for May 1), got ${bdat.raw || '<empty>'}.`,
        lineNo,
        10,
        'Format Belegdatum as 4 digits DDMM without year or separators (split cross-fiscal-year bookings into separate files).'
      );
    }

    // Col 11: Belegfeld 1 (<=36 chars, strict regex: no spaces, umlauts, dots, commas, colons)
    const bf1 = col(11);
    if (bf1.raw && !bf1.quoted) {
      add('error', 'DATEV-ROW-005', 'Unquoted Belegfeld 1 (Col 11)', `Col 11 Belegfeld 1 must be double-quoted, got ${bf1.raw}.`, lineNo, 11);
    } else if (bf1.value.length > 36) {
      add('error', 'DATEV-ROW-005', 'Belegfeld 1 exceeds 36 characters', `Col 11 Belegfeld 1 "${bf1.value}" is ${bf1.value.length} chars (max 36).`, lineNo, 11, 'Truncate or hash invoice/Stripe IDs to <=36 allowed characters.');
    } else if (!BELEGFELD1_RE.test(bf1.value)) {
      add(
        'error',
        'DATEV-ROW-005',
        'Illegal characters in Belegfeld 1 (Col 11)',
        `Col 11 Belegfeld 1 "${bf1.value}" contains forbidden characters (spaces, umlauts ä/ö/ü/ß, dots, commas, colons, or semicolons are prohibited).`,
        lineNo,
        11,
        'Sanitize Belegfeld 1 to ASCII [A-Za-z0-9_$&%*+-/] only.'
      );
    }

    // Col 14: Buchungstext <= 60 chars
    const btext = col(14);
    if (btext.raw && !btext.quoted) {
      add('error', 'DATEV-ROW-006', 'Unquoted Buchungstext (Col 14)', `Col 14 Buchungstext must be double-quoted, got ${btext.raw}.`, lineNo, 14);
    } else if (btext.value.length > 60) {
      add('error', 'DATEV-ROW-006', 'Buchungstext exceeds 60 characters', `Col 14 Buchungstext length is ${btext.value.length} (max 60).`, lineNo, 14, 'Trim Buchungstext to <=60 characters.');
    }

    // Col 118: Generalumkehr ("0", "1", or empty)
    const gu = cols.length >= 118 ? col(118) : { raw: '', value: '', quoted: false };
    if (gu.raw !== '') {
      if (!gu.quoted || (gu.value !== '0' && gu.value !== '1' && gu.value !== '')) {
        add('error', 'DATEV-STORNO-003', 'Invalid Generalumkehr flag (Col 118)', `Col 118 Generalumkehr must be "0", "1", or empty, got ${gu.raw}.`, lineNo, 118);
      }
    }

    const parsedUmsatz = parseDecimal(umsatz.value, { decimalSep: ',' });
    const normUmsatz = parsedUmsatz !== null ? parsedUmsatz.toString() : umsatz.value;
    const matchKey = `${normUmsatz}|${col(7).value}|${col(8).value}|${bdat.value}|${bf1.value}`;
    if (gu.value === '1') {
      stornoEntries.push({ lineNo, sh: sh.value, matchKey, bf1: bf1.value });
    } else {
      if (!normalEntriesByKey.has(matchKey)) normalEntriesByKey.set(matchKey, []);
      normalEntriesByKey.get(matchKey).push({ lineNo, sh: sh.value });
    }
  }

  // Cross-row Generalumkehr (Col 118="1") S/H consistency check
  for (const st of stornoEntries) {
    const originals = normalEntriesByKey.get(st.matchKey);
    if (originals && originals.length > 0) {
      const sameSide = originals.some((o) => o.sh === st.sh);
      if (!sameSide) {
        add(
          'error',
          'DATEV-STORNO-001',
          'Generalumkehr flipped S/H side against original booking',
          `Line ${st.lineNo} sets Generalumkehr="1" with S/H="${st.sh}" while matching original booking (line ${originals[0].lineNo}, Belegfeld 1="${st.bf1}") has S/H="${originals[0].sh}". Generalumkehr must keep the EXACT same S/H side as the original entry.`,
          st.lineNo,
          118,
          `Change Col 2 S/H on line ${st.lineNo} back to "${originals[0].sh}" (or clear Col 118 if using Gegenbuchung).`
        );
      }
    }
  }

  return {
    findings,
    meta: {
      encoding: enc.encoding,
      formatVersion: c5.value,
      sachkontenLaenge: sachkontenLen,
      currency: c22.value,
      rowCount: dataRowCount,
      stornoCount: stornoEntries.length,
    },
  };
}
