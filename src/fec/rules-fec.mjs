/**
 * French DGFiP Article A.47 A-1 FEC (Fichier des Écritures Comptables) compliance rules.
 * Zero-dependency, exact BigInt fixed-point arithmetic (no IEEE-754 floating-point drift).
 */

import { parseDecimal, formatDecimal, ZERO } from '../shared/decimal.mjs';

export const FEC_REQUIRED_COLUMNS = [
  'JournalCode',
  'JournalLib',
  'EcritureNum',
  'EcritureDate',
  'CompteNum',
  'CompteLib',
  'CompAuxNum',
  'CompAuxLib',
  'PieceRef',
  'PieceDate',
  'EcritureLib',
  'Debit',
  'Credit',
  'EcritureLet',
  'DateLet',
  'ValidDate',
  'Montantdevise',
  'Idevise',
];

export const FEC_REQUIRED_TEXT_FIELDS = [
  'JournalCode',
  'JournalLib',
  'EcritureNum',
  'EcritureDate',
  'CompteNum',
  'CompteLib',
  'PieceRef',
  'PieceDate',
  'EcritureLib',
];

const COL_INDEX = Object.fromEntries(
  FEC_REQUIRED_COLUMNS.map((name, idx) => [name, idx])
);

const WIN1252_EXTRA = {
  0x80: '\u20AC', 0x82: '\u201A', 0x83: '\u0192', 0x84: '\u201E',
  0x85: '\u2026', 0x86: '\u2020', 0x87: '\u2021', 0x88: '\u02C6',
  0x89: '\u2030', 0x8a: '\u0160', 0x8b: '\u2039', 0x8c: '\u0152',
  0x8e: '\u017D', 0x91: '\u2018', 0x92: '\u2019', 0x93: '\u201C',
  0x94: '\u201D', 0x95: '\u2022', 0x96: '\u2013', 0x97: '\u2014',
  0x98: '\u02DC', 0x99: '\u2122', 0x9a: '\u0161', 0x9b: '\u203A',
  0x9c: '\u0153', 0x9e: '\u017E', 0x9f: '\u0178',
};

const CATEGORY = 'DGFiP FEC';

function makeFinding(ruleId, ruleName, severity, line, message, hint, column) {
  const f = { ruleId, ruleName, category: CATEGORY, severity, line, message, hint };
  if (column !== undefined) f.column = column;
  return f;
}

/**
 * Check whether a byte/code-unit is a forbidden C0 control character
 * (anything in 0x01-0x1F except TAB 0x09, LF 0x0A, CR 0x0D).
 * @param {number} code
 */
function isForbiddenControl(code) {
  return code >= 0x01 && code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0d;
}

/**
 * Scan raw bytes for NUL (0x00) and forbidden C0 control bytes with line/column tracking.
 * @param {Uint8Array} bytes
 */
function scanControlBytes(bytes) {
  let line = 1;
  let col = 0;
  let nulCount = 0;
  let firstNul = null;
  let ctrlCount = 0;
  let firstCtrl = null;

  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0x0a) {
      line++;
      col = 0;
      continue;
    }
    col++;
    if (b === 0x00) {
      nulCount++;
      if (!firstNul) firstNul = { line, column: col };
    } else if (isForbiddenControl(b)) {
      ctrlCount++;
      if (!firstCtrl) firstCtrl = { line, column: col, byte: b };
    }
  }
  return { nulCount, firstNul, ctrlCount, firstCtrl };
}

/**
 * Decode a FEC input (Buffer, Uint8Array, or string) with strict DGFiP encoding checks.
 * Supports UTF-8 (with or without BOM) and ISO-8859-1 / Windows-1252.
 * Rejects UTF-16 BOM, NUL bytes, invalid UTF-8 after UTF-8 BOM, and forbidden C0 controls.
 *
 * @param {Buffer|Uint8Array|string} input
 */
export function decodeFecBuffer(input) {
  const findings = [];

  if (typeof input === 'string') {
    let encoding = 'utf-8';
    let text = input;
    if (text.startsWith('\uFEFF')) {
      encoding = 'utf-8-bom';
      text = text.slice(1);
    }
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      bytes[i] = code < 0x80 ? code : 0x7f;
    }
    const scan = scanControlBytes(bytes);
    if (scan.nulCount > 0) {
      findings.push(
        makeFinding(
          'FEC-ENC-001',
          'Invalid FEC encoding or binary control bytes',
          'error',
          scan.firstNul.line,
          `Detected ${scan.nulCount} NUL (0x00) byte(s) starting at line ${scan.firstNul.line}, column ${scan.firstNul.column}.`,
          'Export the FEC file as plain text in UTF-8 or ISO-8859-1 without NUL bytes.',
          scan.firstNul.column
        )
      );
      return { text: '', encoding: 'invalid', fatal: true, findings };
    }
    if (scan.ctrlCount > 0) {
      const hex = `0x${scan.firstCtrl.byte.toString(16).toUpperCase().padStart(2, '0')}`;
      findings.push(
        makeFinding(
          'FEC-ENC-001',
          'Invalid FEC encoding or binary control bytes',
          'error',
          scan.firstCtrl.line,
          `Detected ${scan.ctrlCount} forbidden C0 control character(s) (first: ${hex} at line ${scan.firstCtrl.line}, column ${scan.firstCtrl.column}).`,
          'Strip non-printable control characters (only TAB, CR, and LF are permitted).',
          scan.firstCtrl.column
        )
      );
    }
    return { text, encoding, fatal: false, findings };
  }

  if (!(input instanceof Uint8Array)) {
    throw new TypeError('decodeFecBuffer expects a string, Buffer, or Uint8Array');
  }

  // Reject UTF-16 LE (FF FE) and UTF-16 BE (FE FF) BOMs
  if (
    input.length >= 2 &&
    ((input[0] === 0xff && input[1] === 0xfe) || (input[0] === 0xfe && input[1] === 0xff))
  ) {
    const label = input[0] === 0xff ? 'UTF-16 LE (FF FE)' : 'UTF-16 BE (FE FF)';
    findings.push(
      makeFinding(
        'FEC-ENC-001',
        'Invalid FEC encoding or binary control bytes',
        'error',
        1,
        `Unsupported ${label} BOM detected. DGFiP Article A.47 A-1 requires UTF-8 or ISO-8859-1.`,
        'Re-encode the FEC file as UTF-8 (with or without BOM) or ISO-8859-1.',
        1
      )
    );
    return { text: '', encoding: 'invalid', fatal: true, findings };
  }

  const hasUtf8Bom =
    input.length >= 3 && input[0] === 0xef && input[1] === 0xbb && input[2] === 0xbf;
  const payload = hasUtf8Bom ? input.subarray(3) : input;

  const scan = scanControlBytes(payload);
  if (scan.nulCount > 0) {
    findings.push(
      makeFinding(
        'FEC-ENC-001',
        'Invalid FEC encoding or binary control bytes',
        'error',
        scan.firstNul.line,
        `Detected ${scan.nulCount} NUL (0x00) byte(s) starting at line ${scan.firstNul.line}, column ${scan.firstNul.column}.`,
        'Export the FEC file as plain text in UTF-8 or ISO-8859-1 without NUL bytes or UTF-16 encoding.',
        scan.firstNul.column
      )
    );
    return { text: '', encoding: 'invalid', fatal: true, findings };
  }

  if (scan.ctrlCount > 0) {
    const hex = `0x${scan.firstCtrl.byte.toString(16).toUpperCase().padStart(2, '0')}`;
    findings.push(
      makeFinding(
        'FEC-ENC-001',
        'Invalid FEC encoding or binary control bytes',
        'error',
        scan.firstCtrl.line,
        `Detected ${scan.ctrlCount} forbidden C0 control byte(s) (first: ${hex} at line ${scan.firstCtrl.line}, column ${scan.firstCtrl.column}).`,
        'Remove non-printable C0 control bytes (only TAB, CR, and LF are allowed in FEC files).',
        scan.firstCtrl.column
      )
    );
  }

  const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
  if (hasUtf8Bom) {
    try {
      const text = utf8Decoder.decode(payload);
      return { text, encoding: 'utf-8-bom', fatal: false, findings };
    } catch {
      findings.push(
        makeFinding(
          'FEC-ENC-001',
          'Invalid FEC encoding or binary control bytes',
          'error',
          1,
          'File begins with a UTF-8 BOM (EF BB BF) but contains invalid UTF-8 byte sequences.',
          'Re-save the file cleanly as valid UTF-8 or remove the BOM and export as ISO-8859-1.',
          1
        )
      );
      return { text: '', encoding: 'invalid', fatal: true, findings };
    }
  }

  try {
    const text = utf8Decoder.decode(payload);
    return { text, encoding: 'utf-8', fatal: false, findings };
  } catch {
    // Valid single-byte ISO-8859-1 / Windows-1252 fallback (also normalizes 0x80-0x9F across Node ICU builds)
    const latin1Decoder = new TextDecoder('iso-8859-1');
    const rawText = latin1Decoder.decode(payload);
    const text = rawText.replace(/[\u0080-\u009F]/g, (ch) => WIN1252_EXTRA[ch.charCodeAt(0)] ?? ch);
    return { text, encoding: 'iso-8859-1', fatal: false, findings };
  }
}

/**
 * Validate a strict 8-digit calendar date in YYYYMMDD format.
 * Rejects hyphenated dates, wrong lengths, and impossible dates like 20260230.
 * @param {string} raw
 * @returns {{ valid: boolean, year?: number, month?: number, day?: number }}
 */
export function parseFecDate(raw) {
  if (typeof raw !== 'string') return { valid: false };
  const s = raw.trim();
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (!match) return { valid: false };
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return { valid: false };
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return { valid: false };
  }
  return { valid: true, year, month, day };
}

/**
 * Check whether any scaled BigInt value (scale 10^4) has non-zero sub-cent digits.
 * @param {...bigint} values
 * @returns {boolean}
 */
function hasSubCent(...values) {
  for (const v of values) {
    const abs = v < ZERO ? -v : v;
    if (abs % 100n !== ZERO) return true;
  }
  return false;
}

/**
 * Format a scaled BigInt with 4 decimal places when sub-cent precision is present, else 2.
 * @param {bigint} value
 * @param {boolean} [subCent]
 * @returns {string}
 */
function formatFecAmount(value, subCent = hasSubCent(value)) {
  return formatDecimal(value, subCent ? 4 : 2);
}

/**
 * Parse a FEC Debit/Credit amount string using BigInt fixed-point arithmetic.
 * Empty string represents 0. Negative numbers, thousands separators, unsupported >4-decimal
 * non-zero digits, and non-numeric strings fail.
 * @param {string} raw
 */
function parseFecAmount(raw) {
  const s = String(raw ?? '').trim();
  if (s === '') {
    return { valid: true, value: ZERO, sep: null, negative: false, excessPrecision: false };
  }
  const negMatch = /^-(\d+)(?:([.,])(\d+))?$/.exec(s);
  if (negMatch) {
    return { valid: false, value: null, sep: negMatch[2] || null, negative: true, excessPrecision: false };
  }
  const posMatch = /^\+?(\d+)(?:([.,])(\d+))?$/.exec(s);
  if (!posMatch) {
    return { valid: false, value: null, sep: null, negative: false, excessPrecision: false };
  }
  const sep = posMatch[2] || null;
  const parsed = parseDecimal(s, { decimalSep: sep ?? '.' });
  if (parsed === null) {
    return { valid: false, value: null, sep, negative: false, excessPrecision: true };
  }
  return { valid: true, value: parsed, sep, negative: false, excessPrecision: false };
}

/**
 * Split raw FEC text into physical lines, stripping trailing empty lines caused by final newline.
 * @param {string} text
 * @returns {string[]}
 */
function splitPhysicalLines(text) {
  if (text.length === 0) return [];
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

/**
 * Detect DGFiP field separator from header line (only TAB or PIPE allowed).
 * @param {string} headerLine
 */
function detectDelimiter(headerLine) {
  const tabCount = headerLine.split('\t').length - 1;
  const pipeCount = headerLine.split('|').length - 1;

  if (tabCount > 0 && pipeCount === 0) return { delimiter: '\t', suspected: null };
  if (pipeCount > 0 && tabCount === 0) return { delimiter: '|', suspected: null };
  if (tabCount > 0 && pipeCount > 0) {
    if (tabCount === 17) return { delimiter: '\t', suspected: null };
    if (pipeCount === 17) return { delimiter: '|', suspected: null };
    return { delimiter: tabCount >= pipeCount ? '\t' : '|', suspected: null };
  }

  const semiCount = headerLine.split(';').length - 1;
  const commaCount = headerLine.split(',').length - 1;
  let suspected = null;
  if (semiCount > 0 && semiCount >= commaCount) suspected = ';';
  else if (commaCount > 0) suspected = ',';
  return { delimiter: null, suspected };
}

/**
 * Validate the 18 official DGFiP FEC header columns.
 * @param {string[]} headers
 * @param {Array<object>} findings
 */
function validateHeaderColumns(headers, findings) {
  const actualLowerSet = new Set(headers.map((h) => h.toLowerCase()));
  if (headers.length !== FEC_REQUIRED_COLUMNS.length) {
    const missing = FEC_REQUIRED_COLUMNS.filter((c) => !actualLowerSet.has(c.toLowerCase()));
    const missingNote = missing.length > 0 ? ` Missing required column(s): ${missing.join(', ')}.` : '';
    findings.push(
      makeFinding(
        'FEC-HDR-001',
        'Invalid FEC header column count',
        'error',
        1,
        `Header contains ${headers.length} column(s); DGFiP Article A.47 A-1 requires exactly 18 columns.${missingNote}`,
        'Provide all 18 mandatory DGFiP FEC columns in canonical order: JournalCode through Idevise.',
        1
      )
    );
    if (missing.length > 0) {
      findings.push(
        makeFinding(
          'FEC-HDR-002',
          'Missing or misaligned FEC header column',
          'error',
          1,
          `Missing official DGFiP column(s): ${missing.join(', ')}.`,
          'Ensure the header row contains all 18 official DGFiP column names in exact order.',
          1
        )
      );
    }
    return false;
  }

  for (let i = 0; i < FEC_REQUIRED_COLUMNS.length; i++) {
    const expected = FEC_REQUIRED_COLUMNS[i];
    const actual = headers[i];
    if (actual.toLowerCase() !== expected.toLowerCase()) {
      findings.push(
        makeFinding(
          'FEC-HDR-002',
          'Invalid or misaligned FEC header column name',
          'error',
          1,
          `Header column ${i + 1} mismatch: expected "${expected}", got "${actual}".`,
          `Rename or reorder column ${i + 1} to "${expected}" per DGFiP Article A.47 A-1.`,
          i + 1
        )
      );
    }
  }
  return true;
}

/**
 * Split an EcritureNum value into trailing integer and prefix.
 * e.g. "000001" -> { prefix: "", num: 1n, width: 6 }, "VT-001" -> { prefix: "VT-", num: 1n, width: 3 }.
 * @param {string} raw
 */
function splitSequenceToken(raw) {
  const match = /^(.*?)(\d+)$/.exec(raw);
  if (!match) return null;
  return {
    prefix: match[1],
    num: BigInt(match[2]),
    width: match[2].length,
  };
}

/**
 * Format a sequence number back with its prefix and zero-padding width.
 * @param {string} prefix
 * @param {bigint} num
 * @param {number} width
 */
function formatSeqLabel(prefix, num, width) {
  return `${prefix}${String(num).padStart(width, '0')}`;
}

/**
 * Check a sorted unique sequence list for numeric gaps (diff > 1).
 * @param {Array<{ num: bigint, line: number, width: number, raw: string }>} sorted
 * @param {string} prefix
 * @param {string} journalCode
 * @param {Array<object>} findings
 */
function reportSequenceGaps(sorted, prefix, journalCode, findings) {
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    const gap = curr.num - prev.num;
    if (gap <= 1n) continue;

    const width = Math.max(prev.width, curr.width);
    const missingCount = gap - 1n;
    let missingDesc;
    if (missingCount <= 5n) {
      const labels = [];
      for (let m = prev.num + 1n; m < curr.num; m++) {
        labels.push(formatSeqLabel(prefix, m, width));
      }
      missingDesc = labels.join(', ');
    } else {
      const firstMiss = formatSeqLabel(prefix, prev.num + 1n, width);
      const lastMiss = formatSeqLabel(prefix, curr.num - 1n, width);
      missingDesc = `${firstMiss}..${lastMiss} (${missingCount} missing)`;
    }

    findings.push(
      makeFinding(
        'FEC-SEQ-001',
        'EcritureNum sequence gap detected',
        'error',
        curr.line,
        `Journal "${journalCode}" has a numbering gap between "${prev.raw}" (line ${prev.line}) and "${curr.raw}" (line ${curr.line}): missing ${missingDesc}.`,
        'Ensure EcritureNum forms a continuous chronological sequence without skipped numbers (DGFiP Article A.47 A-1).',
        COL_INDEX.EcritureNum + 1
      )
    );
  }
}

/**
 * Validate EcritureNum continuity across the ledger.
 * Supports both global continuous integer sequences across journals and per-journal prefixed sequences.
 * @param {Array<{ journalCode: string, ecritureNum: string, line: number }>} seqRows
 * @param {Array<object>} findings
 */
function checkSequenceContinuity(seqRows, findings) {
  const distinctJournals = new Set();
  const byPrefixGlobal = new Map();
  const byJournalPrefix = new Map();

  for (const row of seqRows) {
    const token = splitSequenceToken(row.ecritureNum);
    if (!token) continue;
    distinctJournals.add(row.journalCode);

    if (!byPrefixGlobal.has(token.prefix)) {
      byPrefixGlobal.set(token.prefix, {
        nums: new Map(),
        journals: new Set(),
        hasCrossJournalOverlap: false,
      });
    }
    const gEntry = byPrefixGlobal.get(token.prefix);
    gEntry.journals.add(row.journalCode);
    const existing = gEntry.nums.get(token.num);
    if (!existing) {
      gEntry.nums.set(token.num, {
        num: token.num,
        line: row.line,
        width: token.width,
        raw: row.ecritureNum,
        journalCode: row.journalCode,
      });
    } else if (existing.journalCode !== row.journalCode) {
      gEntry.hasCrossJournalOverlap = true;
    }

    const jpKey = `${row.journalCode}\0${token.prefix}`;
    if (!byJournalPrefix.has(jpKey)) {
      byJournalPrefix.set(jpKey, {
        journalCode: row.journalCode,
        prefix: token.prefix,
        nums: new Map(),
      });
    }
    const jpEntry = byJournalPrefix.get(jpKey);
    if (!jpEntry.nums.has(token.num)) {
      jpEntry.nums.set(token.num, {
        num: token.num,
        line: row.line,
        width: token.width,
        raw: row.ecritureNum,
      });
    }
  }

  // Identify prefixes that form a strictly contiguous global sequence across multiple journals
  // without any EcritureNum colliding across different JournalCodes
  const contiguousGlobalPrefixes = new Set();
  if (distinctJournals.size > 1) {
    for (const [prefix, gEntry] of byPrefixGlobal.entries()) {
      if (gEntry.journals.size <= 1 || gEntry.hasCrossJournalOverlap) continue;
      const sorted = Array.from(gEntry.nums.values()).sort((a, b) =>
        a.num < b.num ? -1 : a.num > b.num ? 1 : 0
      );
      let strictlyContiguous = true;
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].num - sorted[i - 1].num !== 1n) {
          strictlyContiguous = false;
          break;
        }
      }
      if (strictlyContiguous) {
        contiguousGlobalPrefixes.add(prefix);
      }
    }
  }

  for (const group of byJournalPrefix.values()) {
    if (contiguousGlobalPrefixes.has(group.prefix)) continue;
    const sorted = Array.from(group.nums.values()).sort((a, b) =>
      a.num < b.num ? -1 : a.num > b.num ? 1 : 0
    );
    reportSequenceGaps(sorted, group.prefix, group.journalCode, findings);
  }
}

/**
 * Validate Caisse (53*) accounts for end-of-day credit (negative) balances.
 * French DGFiP practice allows intraday spend-before-receipt as long as the end-of-day balance >= 0.
 * @param {Map<string, Array<{ date: string, rowIndex: number, line: number, debit: bigint, credit: bigint }>>} caisseMap
 * @param {Array<object>} findings
 */
function checkCaisseBalances(caisseMap, findings) {
  for (const [compteNum, rows] of caisseMap.entries()) {
    rows.sort((a, b) => {
      if (a.date < b.date) return -1;
      if (a.date > b.date) return 1;
      return a.rowIndex - b.rowIndex;
    });

    let running = ZERO;
    let i = 0;
    while (i < rows.length) {
      const currentDate = rows[i].date;
      let lastLineOfDay = rows[i].line;
      while (i < rows.length && rows[i].date === currentDate) {
        running += rows[i].debit - rows[i].credit;
        lastLineOfDay = rows[i].line;
        i++;
      }
      if (running < ZERO) {
        findings.push(
          makeFinding(
            'FEC-CAISSE-001',
            'Caisse (53*) end-of-day credit balance',
            'error',
            lastLineOfDay,
            `Cash account ${compteNum} has a negative (credit) end-of-day balance of ${formatFecAmount(running)} on ${currentDate} (last entry at line ${lastLineOfDay}).`,
            'Reconcile cash receipts and disbursements for this date; physical cash (compte 53) cannot end a day below 0.00.',
            COL_INDEX.CompteNum + 1
          )
        );
      }
    }
  }
}

/**
 * Validate a single parsed 18-column data row and update running ledger accumulators.
 * @param {string[]} cols
 * @param {number} lineNo
 * @param {number} rowIndex
 * @param {object} state
 * @param {Array<object>} findings
 */
function processDataRow(cols, lineNo, rowIndex, state, findings) {
  const get = (name) => (cols[COL_INDEX[name]] ?? '').trim();

  for (const field of FEC_REQUIRED_TEXT_FIELDS) {
    if (get(field) === '') {
      findings.push(
        makeFinding(
          'FEC-ROW-002',
          'Missing required FEC field',
          'error',
          lineNo,
          `Line ${lineNo}: mandatory field "${field}" is empty.`,
          `Populate "${field}" for every accounting entry line as required by DGFiP Article A.47 A-1.`,
          COL_INDEX[field] + 1
        )
      );
    }
  }

  const ecritureDateRaw = get('EcritureDate');
  const pieceDateRaw = get('PieceDate');
  const validDateRaw = get('ValidDate');
  const dateLetRaw = get('DateLet');

  let ecritureDateValid = false;
  if (ecritureDateRaw !== '') {
    if (parseFecDate(ecritureDateRaw).valid) {
      ecritureDateValid = true;
    } else {
      findings.push(
        makeFinding(
          'FEC-DATE-001',
          'Invalid FEC date format or calendar date',
          'error',
          lineNo,
          `Line ${lineNo}: field "EcritureDate" has invalid date "${ecritureDateRaw}" (expected strict YYYYMMDD calendar date).`,
          'Format all FEC dates as valid 8-digit YYYYMMDD calendar dates without separators.',
          COL_INDEX.EcritureDate + 1
        )
      );
    }
  }

  if (pieceDateRaw !== '' && !parseFecDate(pieceDateRaw).valid) {
    findings.push(
      makeFinding(
        'FEC-DATE-001',
        'Invalid FEC date format or calendar date',
        'error',
        lineNo,
        `Line ${lineNo}: field "PieceDate" has invalid date "${pieceDateRaw}" (expected strict YYYYMMDD calendar date).`,
        'Format all FEC dates as valid 8-digit YYYYMMDD calendar dates without separators.',
        COL_INDEX.PieceDate + 1
      )
    );
  }

  if (validDateRaw === '') {
    findings.push(
      makeFinding(
        'FEC-DATE-002',
        'Empty ValidDate (unvalidated posting)',
        'warning',
        lineNo,
        `Line ${lineNo}: "ValidDate" is empty; entry appears unvalidated / provisional.`,
        'Validate accounting entries before final FEC export so ValidDate is populated in YYYYMMDD format.',
        COL_INDEX.ValidDate + 1
      )
    );
  } else if (!parseFecDate(validDateRaw).valid) {
    findings.push(
      makeFinding(
        'FEC-DATE-001',
        'Invalid FEC date format or calendar date',
        'error',
        lineNo,
        `Line ${lineNo}: field "ValidDate" has invalid date "${validDateRaw}" (expected strict YYYYMMDD calendar date).`,
        'Format ValidDate as a valid 8-digit YYYYMMDD calendar date.',
        COL_INDEX.ValidDate + 1
      )
    );
  }

  if (dateLetRaw !== '' && !parseFecDate(dateLetRaw).valid) {
    findings.push(
      makeFinding(
        'FEC-DATE-001',
        'Invalid FEC date format or calendar date',
        'error',
        lineNo,
        `Line ${lineNo}: field "DateLet" has invalid date "${dateLetRaw}" (expected strict YYYYMMDD calendar date).`,
        'Format DateLet as a valid 8-digit YYYYMMDD calendar date or leave empty when unreconciled.',
        COL_INDEX.DateLet + 1
      )
    );
  }

  const debitRaw = get('Debit');
  const creditRaw = get('Credit');
  const debitParsed = parseFecAmount(debitRaw);
  const creditParsed = parseFecAmount(creditRaw);

  const checkAmt = (parsed, raw, fieldName) => {
    if (!parsed.valid) {
      const reason = parsed.negative
        ? `negative value "${raw}" is forbidden in ${fieldName}`
        : parsed.excessPrecision
          ? `invalid numeric format "${raw}" in ${fieldName} (non-zero digits beyond 4 decimal places are not supported)`
          : `invalid numeric format "${raw}" in ${fieldName}`;
      findings.push(
        makeFinding(
          'FEC-AMT-001',
          'Invalid FEC monetary amount',
          'error',
          lineNo,
          `Line ${lineNo}: ${reason}.`,
          'Use non-negative decimal amounts with a consistent decimal separator ("," or ".") and no thousands separators.',
          COL_INDEX[fieldName] + 1
        )
      );
      return;
    }
    if (parsed.sep) {
      if (state.decimalSep === null) {
        state.decimalSep = parsed.sep;
        state.decimalSepFirstLine = lineNo;
      } else if (state.decimalSep !== parsed.sep) {
        state.decimalSepMixed = true;
        findings.push(
          makeFinding(
            'FEC-AMT-001',
            'Mixed decimal separators in FEC file',
            'error',
            lineNo,
            `Line ${lineNo}: field "${fieldName}" uses decimal separator "${parsed.sep}", conflicting with "${state.decimalSep}" first seen at line ${state.decimalSepFirstLine}.`,
            'Standardize all numeric amounts in the FEC file to use a single decimal separator (either "," or ".").',
            COL_INDEX[fieldName] + 1
          )
        );
      }
    }
  };

  checkAmt(debitParsed, debitRaw, 'Debit');
  checkAmt(creditParsed, creditRaw, 'Credit');

  if (!debitParsed.valid || !creditParsed.valid) {
    const journalCode = get('JournalCode');
    const ecritureNum = get('EcritureNum');
    if (journalCode && ecritureNum) {
      state.seqRows.push({ journalCode, ecritureNum, line: lineNo });
    }
    return;
  }

  const debit = debitParsed.value;
  const credit = creditParsed.value;

  if (debit > ZERO && credit > ZERO) {
    const subCent = hasSubCent(debit, credit);
    findings.push(
      makeFinding(
        'FEC-AMT-002',
        'Simultaneous positive Debit and Credit on same line',
        'error',
        lineNo,
        `Line ${lineNo}: both Debit (${formatFecAmount(debit, subCent)}) and Credit (${formatFecAmount(credit, subCent)}) are greater than zero on the same posting line.`,
        'Split into separate debit and credit lines so each line carries an amount on only one side.',
        COL_INDEX.Debit + 1
      )
    );
  }

  state.totalDebit += debit;
  state.totalCredit += credit;

  const journalCode = get('JournalCode');
  const ecritureNum = get('EcritureNum');
  const compteNum = get('CompteNum');

  if (journalCode && ecritureNum) {
    state.seqRows.push({ journalCode, ecritureNum, line: lineNo });
    const entryKey = `${journalCode}\0${ecritureNum}`;
    let entry = state.entries.get(entryKey);
    if (!entry) {
      entry = {
        journalCode,
        ecritureNum,
        firstLine: lineNo,
        lastLine: lineNo,
        debit: ZERO,
        credit: ZERO,
      };
      state.entries.set(entryKey, entry);
    }
    entry.debit += debit;
    entry.credit += credit;
    entry.lastLine = lineNo;
  }

  if (compteNum.startsWith('471')) {
    let acc471 = state.suspense471.get(compteNum);
    if (!acc471) {
      acc471 = { debit: ZERO, credit: ZERO, firstLine: lineNo, lastLine: lineNo };
      state.suspense471.set(compteNum, acc471);
    }
    acc471.debit += debit;
    acc471.credit += credit;
    acc471.lastLine = lineNo;
  }

  if (compteNum.startsWith('53') && ecritureDateValid) {
    let list = state.caisse53.get(compteNum);
    if (!list) {
      list = [];
      state.caisse53.set(compteNum, list);
    }
    list.push({ date: ecritureDateRaw, rowIndex, line: lineNo, debit, credit });
  }
}

/**
 * Validate a raw FEC Buffer, Uint8Array, or string against DGFiP Article A.47 A-1 rules.
 * @param {Buffer|Uint8Array|string} input
 */
export function lintFecBuffer(input) {
  const decoded = decodeFecBuffer(input);
  const findings = [...decoded.findings];
  const meta = {
    encoding: decoded.encoding,
    delimiter: null,
    rowCount: 0,
    entryCount: 0,
    totalDebit: '0.00',
    totalCredit: '0.00',
    decimalSeparator: null,
    headers: [],
  };

  if (decoded.fatal) {
    return { findings, meta };
  }

  const lines = splitPhysicalLines(decoded.text);
  if (lines.length === 0 || lines.every((l) => l.trim() === '')) {
    findings.push(
      makeFinding(
        'FEC-STRUCT-001',
        'Empty FEC file',
        'error',
        1,
        'FEC file is empty and contains neither a header row nor accounting entries.',
        'Export a non-empty FEC file starting with the 18-column DGFiP header row.',
        1
      )
    );
    return { findings, meta };
  }

  const headerLine = lines[0];
  const { delimiter, suspected } = detectDelimiter(headerLine);
  if (!delimiter) {
    const suspectedText = suspected ? ` (looks like "${suspected}")` : '';
    findings.push(
      makeFinding(
        'FEC-SEP-001',
        'Invalid FEC column delimiter',
        'error',
        1,
        `Header line does not use an allowed DGFiP delimiter${suspectedText}. Only TAB (\\t) or PIPE (|) is permitted.`,
        'Re-export the FEC file using TAB (\\t) or PIPE (|) as the column separator.',
        1
      )
    );
    return { findings, meta };
  }
  meta.delimiter = delimiter;

  const headers = headerLine.split(delimiter).map((h) => h.trim());
  meta.headers = headers;

  const headerCountOk = validateHeaderColumns(headers, findings);
  if (!headerCountOk) {
    return { findings, meta };
  }

  if (lines.length === 1) {
    findings.push(
      makeFinding(
        'FEC-STRUCT-001',
        'FEC file contains header only (0 data rows)',
        'warning',
        1,
        'FEC file contains a valid 18-column header but 0 accounting entry rows.',
        'Confirm whether an empty fiscal period was intended or re-export with accounting entries.',
        1
      )
    );
    return { findings, meta };
  }

  const state = {
    totalDebit: ZERO,
    totalCredit: ZERO,
    decimalSep: null,
    decimalSepFirstLine: null,
    decimalSepMixed: false,
    entries: new Map(),
    suspense471: new Map(),
    caisse53: new Map(),
    seqRows: [],
  };

  let rowCount = 0;
  for (let i = 1; i < lines.length; i++) {
    const lineNo = i + 1;
    const rawLine = lines[i];
    rowCount++;
    const cols = rawLine.split(delimiter);
    if (cols.length !== FEC_REQUIRED_COLUMNS.length) {
      findings.push(
        makeFinding(
          'FEC-ROW-001',
          'Invalid FEC data row column count',
          'error',
          lineNo,
          `Line ${lineNo} has ${cols.length} column(s); expected exactly 18 columns.`,
          'Ensure no unescaped delimiters or line breaks split fields across columns.',
          1
        )
      );
      continue;
    }
    processDataRow(cols, lineNo, i, state, findings);
  }

  // Per-entry balance check (FEC-BAL-001)
  for (const entry of state.entries.values()) {
    if (entry.debit !== entry.credit) {
      const diff = entry.debit - entry.credit;
      const subCent = hasSubCent(entry.debit, entry.credit, diff);
      const span =
        entry.firstLine === entry.lastLine
          ? `line ${entry.firstLine}`
          : `lines ${entry.firstLine}-${entry.lastLine}`;
      findings.push(
        makeFinding(
          'FEC-BAL-001',
          'Unbalanced accounting entry',
          'error',
          entry.firstLine,
          `Entry ${entry.journalCode}/${entry.ecritureNum} (${span}) is unbalanced: Debit=${formatFecAmount(entry.debit, subCent)}, Credit=${formatFecAmount(entry.credit, subCent)}, diff=${formatFecAmount(diff, subCent)}.`,
          'Verify all lines of this EcritureNum so that total Debit equals total Credit to the exact cent.',
          COL_INDEX.Debit + 1
        )
      );
    }
  }

  // Whole-file balance check (FEC-BAL-002)
  if (state.totalDebit !== state.totalCredit) {
    const diff = state.totalDebit - state.totalCredit;
    const subCent = hasSubCent(state.totalDebit, state.totalCredit, diff);
    findings.push(
      makeFinding(
        'FEC-BAL-002',
        'Unbalanced FEC file grand total',
        'error',
        1,
        `Grand total across file is unbalanced: total Debit=${formatFecAmount(state.totalDebit, subCent)}, total Credit=${formatFecAmount(state.totalCredit, subCent)}, diff=${formatFecAmount(diff, subCent)}.`,
        'Reconcile all unbalanced entries so total file Debit equals total file Credit.',
        COL_INDEX.Debit + 1
      )
    );
  }

  // Compte 471 suspense account non-zero check (FEC-471-001)
  for (const [compteNum, acc] of state.suspense471.entries()) {
    const net = acc.debit - acc.credit;
    if (net !== ZERO) {
      findings.push(
        makeFinding(
          'FEC-471-001',
          'Non-zero Compte 471 suspense balance',
          'error',
          acc.lastLine,
          `Suspense account ${compteNum} (Compte d'attente) has a non-zero closing balance of ${formatFecAmount(net)} (last movement at line ${acc.lastLine}).`,
          'Clear and reclassify all 471* suspense balances to definitive accounts before closing the fiscal year.',
          COL_INDEX.CompteNum + 1
        )
      );
    }
  }

  // Caisse 53* end-of-day credit balance check (FEC-CAISSE-001)
  checkCaisseBalances(state.caisse53, findings);

  // EcritureNum continuity check (FEC-SEQ-001)
  checkSequenceContinuity(state.seqRows, findings);

  const totalSubCent = hasSubCent(state.totalDebit, state.totalCredit);
  meta.rowCount = rowCount;
  meta.entryCount = state.entries.size;
  meta.totalDebit = formatFecAmount(state.totalDebit, totalSubCent);
  meta.totalCredit = formatFecAmount(state.totalCredit, totalSubCent);
  meta.decimalSeparator = state.decimalSepMixed ? 'mixed' : state.decimalSep;

  return { findings, meta };
}
