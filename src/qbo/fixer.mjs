/**
 * Strictly read-only fix preview generator for QBO/OFX and Bank CSV files.
 * Never mutates files on disk. Emits up to the first 15 changed lines plus totalFixableLines.
 */

import { byteToCp1252Char, isIllegalC0Byte } from './ofx-parser.mjs';
import { parseOfxDateYmd, isValidCalendarDate } from './rules-qbo.mjs';
import { parseCsvLine, inspectCsvDate } from './rules-bank-csv.mjs';
import { parseDecimal, formatDecimal } from '../shared/decimal.mjs';

export const MAX_FIX_PREVIEW_LINES = 15;

const BARE_AMP_RE = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g;
const OFX_DATE_TAG_RE = /<(DTPOSTED|DTSTART|DTEND|DTASOF|DTSERVER|DTUSER)>([^<\r\n]*)/g;
const OFX_TRNAMT_TAG_RE = /(<TRNAMT>)([^<\r\n]*)/;

/**
 * Split a raw Buffer into line slices (preserving byte content before LF / CRLF)
 * so we can detect per-line UTF-8/CP1252 and C0/C1 fixes accurately.
 * @param {Uint8Array} buf
 * @returns {Uint8Array[]}
 */
function splitBufferLines(buf) {
  const lines = [];
  let start = 0;
  // Skip UTF-8 BOM on line 1
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) {
    start = 3;
  }
  for (let i = start; i < buf.length; i++) {
    if (buf[i] === 0x0A) {
      const end = i > start && buf[i - 1] === 0x0D ? i - 1 : i;
      lines.push(buf.subarray(start, end));
      start = i + 1;
    }
  }
  if (start <= buf.length) {
    const end = buf.length > start && buf[buf.length - 1] === 0x0D ? buf.length - 1 : buf.length;
    lines.push(buf.subarray(start, end));
  }
  return lines;
}

/**
 * Inspect one raw byte line: produce a displayable "before" representation (showing
 * invalid bytes / control chars visibly) and a cleaned UTF-8 "after" string.
 *
 * @param {Uint8Array} lineBytes
 * @returns {{ before: string, cleaned: string, hadInvalidUtf8: boolean, hadCtrl: boolean }}
 */
function sanitizeLineBytes(lineBytes) {
  let before = '';
  let cleaned = '';
  let hadInvalidUtf8 = false;
  let hadCtrl = false;
  let i = 0;

  while (i < lineBytes.length) {
    const b0 = lineBytes[i];
    if (b0 < 0x80) {
      if (isIllegalC0Byte(b0)) {
        hadCtrl = true;
        before += `\\x${b0.toString(16).toUpperCase().padStart(2, '0')}`;
      } else {
        const ch = String.fromCharCode(b0);
        before += ch;
        cleaned += ch;
      }
      i++;
      continue;
    }

    const seq = decodeValidUtf8Sequence(lineBytes, i);
    if (seq) {
      const ch = String.fromCodePoint(seq.codePoint);
      if (seq.codePoint >= 0x80 && seq.codePoint <= 0x9F) {
        hadCtrl = true;
        before += `\\u${seq.codePoint.toString(16).toUpperCase().padStart(4, '0')}`;
      } else {
        before += ch;
        cleaned += ch;
      }
      i += seq.length;
      continue;
    }

    hadInvalidUtf8 = true;
    before += `\\x${b0.toString(16).toUpperCase().padStart(2, '0')}`;
    cleaned += byteToCp1252Char(b0);
    i++;
  }

  return { before, cleaned, hadInvalidUtf8, hadCtrl };
}

function decodeValidUtf8Sequence(buf, i) {
  const b0 = buf[i];
  const len = buf.length;
  if (b0 >= 0xC2 && b0 <= 0xDF && i + 1 < len) {
    const b1 = buf[i + 1];
    if ((b1 & 0xC0) === 0x80) {
      return { codePoint: ((b0 & 0x1F) << 6) | (b1 & 0x3F), length: 2 };
    }
  } else if (b0 >= 0xE0 && b0 <= 0xEF && i + 2 < len) {
    const b1 = buf[i + 1];
    const b2 = buf[i + 2];
    if ((b1 & 0xC0) === 0x80 && (b2 & 0xC0) === 0x80) {
      if (!(b0 === 0xE0 && b1 < 0xA0) && !(b0 === 0xED && b1 >= 0xA0)) {
        return {
          codePoint: ((b0 & 0x0F) << 12) | ((b1 & 0x3F) << 6) | (b2 & 0x3F),
          length: 3,
        };
      }
    }
  } else if (b0 >= 0xF0 && b0 <= 0xF4 && i + 3 < len) {
    const b1 = buf[i + 1];
    const b2 = buf[i + 2];
    const b3 = buf[i + 3];
    if ((b1 & 0xC0) === 0x80 && (b2 & 0xC0) === 0x80 && (b3 & 0xC0) === 0x80) {
      if (!(b0 === 0xF0 && b1 < 0x90) && !(b0 === 0xF4 && b1 > 0x8F)) {
        return {
          codePoint:
            ((b0 & 0x07) << 18) |
            ((b1 & 0x3F) << 12) |
            ((b2 & 0x3F) << 6) |
            (b3 & 0x3F),
          length: 4,
        };
      }
    }
  }
  return null;
}

/**
 * Try converting common malformed date strings (YYYY-MM-DD, MM/DD/YYYY, YYYY/MM/DD)
 * into OFX YYYYMMDD format.
 * @param {string} raw
 * @returns {string|null}
 */
function normalizeToOfxDate(raw) {
  const s = raw.trim();
  if (!s || parseOfxDateYmd(s)) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (isValidCalendarDate(y, mo, d)) {
      return `${String(y).padStart(4, '0')}${String(mo).padStart(2, '0')}${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  // MM/DD/YYYY or MM-DD-YYYY
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = Number(m[3]);
    if (isValidCalendarDate(y, a, b)) {
      return `${String(y).padStart(4, '0')}${String(a).padStart(2, '0')}${String(b).padStart(2, '0')}`;
    }
    if (isValidCalendarDate(y, b, a)) {
      return `${String(y).padStart(4, '0')}${String(b).padStart(2, '0')}${String(a).padStart(2, '0')}`;
    }
  }

  return null;
}

/**
 * Generate a read-only fix preview for a QBO/OFX buffer.
 *
 * @param {Buffer|Uint8Array} buffer
 * @param {{ findings: Array<object>, parsed: object }} lintResult
 * @returns {{ fixPreview: Array<{ line: number, before: string, after: string, reason: string }>, totalFixableLines: number }}
 */
export function buildQboFixPreview(buffer, lintResult) {
  const rawLines = splitBufferLines(buffer);
  const allDiffs = [];

  // Map sign-flipped TRNAMT line numbers from findings
  const signFlipLines = new Set(
    lintResult.findings
      .filter((f) => f.ruleId === 'QBO-SIGN-001' && f.severity === 'error')
      .map((f) => f.line)
  );

  // Check if INTU.BID is missing and find insertion line (before </SONRS> or after </FI>)
  const missingBid = lintResult.findings.some((f) => f.ruleId === 'QBO-BID-001');
  let bidInsertLine = -1;
  if (missingBid) {
    for (let i = 0; i < rawLines.length; i++) {
      const txt = sanitizeLineBytes(rawLines[i]).cleaned;
      if (/<\/SONRS>/i.test(txt)) {
        bidInsertLine = i + 1;
        break;
      }
      if (/<\/FI>/i.test(txt)) {
        bidInsertLine = i + 1;
      }
    }
    if (bidInsertLine === -1) {
      for (let i = 0; i < rawLines.length; i++) {
        const txt = sanitizeLineBytes(rawLines[i]).cleaned;
        if (/<SONRS>/i.test(txt)) {
          bidInsertLine = i + 1;
          break;
        }
      }
    }
  }

  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = i + 1;
    const { before, cleaned, hadInvalidUtf8, hadCtrl } = sanitizeLineBytes(rawLines[i]);
    let after = cleaned;
    const reasons = [];

    if (hadInvalidUtf8) reasons.push('Convert invalid UTF-8/CP1252 bytes to UTF-8');
    if (hadCtrl) reasons.push('Strip illegal control characters');

    // Escape bare '&' inside OFX values (avoid mutating header lines without tags)
    if (after.includes('<') && BARE_AMP_RE.test(after)) {
      BARE_AMP_RE.lastIndex = 0;
      const escaped = after.replace(BARE_AMP_RE, '&amp;');
      if (escaped !== after) {
        after = escaped;
        reasons.push("Escape bare '&' as '&amp;'");
      }
    }

    // Standardize non-OFX dates in date tags
    OFX_DATE_TAG_RE.lastIndex = 0;
    const dateFixed = after.replace(OFX_DATE_TAG_RE, (full, tag, val) => {
      const norm = normalizeToOfxDate(val);
      if (!norm) return full;
      return `<${tag}>${norm}`;
    });
    if (dateFixed !== after) {
      after = dateFixed;
      reasons.push('Normalize date to OFX YYYYMMDD');
    }

    // Fix known DEBIT/CREDIT sign flip on this line
    if (signFlipLines.has(lineNo)) {
      const m = OFX_TRNAMT_TAG_RE.exec(after);
      if (m) {
        const dec = parseDecimal(m[2].trim(), { decimalSep: '.' });
        if (dec !== null) {
          const flipped = formatDecimal(-dec);
          const replaced = after.replace(OFX_TRNAMT_TAG_RE, `$1${flipped}`);
          if (replaced !== after) {
            after = replaced;
            reasons.push('Flip inverted DEBIT/CREDIT sign');
          }
        }
      }
    }

    if (reasons.length > 0 && after !== before) {
      allDiffs.push({
        line: lineNo,
        before,
        after,
        reason: reasons.join('; '),
      });
    }

    // Insert INTU.BID preview right before </SONRS> (or after </FI>)
    if (missingBid && lineNo === bidInsertLine) {
      const isClosingSonrs = /<\/SONRS>/i.test(cleaned);
      allDiffs.push({
        line: lineNo,
        before: isClosingSonrs ? cleaned : '(missing <INTU.BID>)',
        after: isClosingSonrs
          ? `<INTU.BID>2430 <!-- Replace 2430 (Chase) with your bank INTU.BID -->\n${cleaned}`
          : '<INTU.BID>2430 <!-- Replace 2430 (Chase) with your bank INTU.BID -->',
        reason: 'Insert missing <INTU.BID> (replace 2430 with your bank ID)',
      });
    }
  }

  return {
    fixPreview: allDiffs.slice(0, MAX_FIX_PREVIEW_LINES),
    totalFixableLines: allDiffs.length,
  };
}

/**
 * Generate a read-only fix preview for a Bank CSV buffer.
 *
 * @param {Buffer|Uint8Array} buffer
 * @param {{ findings: Array<object>, parsed: object }} lintResult
 * @returns {{ fixPreview: Array<{ line: number, before: string, after: string, reason: string }>, totalFixableLines: number }}
 */
export function buildCsvFixPreview(buffer, lintResult) {
  const rawLines = splitBufferLines(buffer);
  const allDiffs = [];
  const parsed = lintResult.parsed || {};
  const columns = parsed.columns;
  const headerLine = parsed.headerLine || 1;
  const normalizeDates = Boolean(parsed.hasMixedDates) || lintResult.findings.some((f) => f.ruleId === 'CSV-DATE-001');
  const signFlipLines = parsed.signFlipLines || new Map();

  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = i + 1;
    const { before, cleaned, hadInvalidUtf8, hadCtrl } = sanitizeLineBytes(rawLines[i]);
    let after = cleaned;
    const reasons = [];

    if (hadInvalidUtf8) reasons.push('Convert invalid UTF-8/CP1252 bytes to UTF-8');
    if (hadCtrl) reasons.push('Strip illegal control characters');

    if (columns && lineNo > headerLine && after.trim() !== '') {
      const parsedLine = parseCsvLine(after);
      const fields = [...parsedLine.fields];
      let mutated = false;

      // Normalize non-ISO dates when mixed/malformed dates were detected
      if (normalizeDates && columns.dateIdx >= 0 && columns.dateIdx < fields.length) {
        const rawDate = fields[columns.dateIdx].trim();
        const dInfo = inspectCsvDate(rawDate);
        if (dInfo.valid && dInfo.iso && rawDate !== dInfo.iso) {
          fields[columns.dateIdx] = dInfo.iso;
          mutated = true;
          reasons.push(`Normalize date "${rawDate}" to ISO ${dInfo.iso}`);
        }
      }

      // Apply known sign flip
      const flip = signFlipLines.get(lineNo);
      if (flip && flip.colIdx >= 0 && flip.colIdx < fields.length) {
        fields[flip.colIdx] = flip.after;
        mutated = true;
        reasons.push(flip.reason || 'Fix inverted debit/credit sign');
      }

      if (mutated) {
        after = serializeCsvLine(fields);
      }
    }

    if (reasons.length > 0 && after !== before) {
      allDiffs.push({
        line: lineNo,
        before,
        after,
        reason: reasons.join('; '),
      });
    }
  }

  return {
    fixPreview: allDiffs.slice(0, MAX_FIX_PREVIEW_LINES),
    totalFixableLines: allDiffs.length,
  };
}

function serializeCsvLine(fields) {
  return fields
    .map((f) => {
      const s = String(f);
      if (s.includes(',') || s.includes('"') || s.includes('\n')) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    })
    .join(',');
}
