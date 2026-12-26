/**
 * Bank statement CSV diagnostic linter.
 * Automatically detects common bank headers, validates encoding, RFC-4180 column alignment,
 * date formats & mixed conventions, debit/credit sign inversions, and exact BigInt running balances.
 */

import {
  parseLooseAmount,
  formatDecimal,
  ZERO,
} from '../shared/decimal.mjs';
import { scanRawBytes } from './ofx-parser.mjs';
import { isValidCalendarDate } from './rules-qbo.mjs';

const MONTH_NAMES = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const OUTFLOW_TYPE_RE = /^(?:DEBIT|DR|WITHDRAWAL|FEE|CHARGE|PAYMENT|PURCHASE|POS|ATM|CHECK|OUTFLOW|DEBITS|SALE)$/i;
const INFLOW_TYPE_RE = /^(?:CREDIT|CR|DEPOSIT|REFUND|INTEREST|DIVIDEND|DIRECT\s*DEP(?:OSIT)?|INFLOW|CREDITS)$/i;

/**
 * Parse a single CSV line respecting RFC-4180 double-quoted fields.
 * @param {string} line
 * @returns {{ fields: string[], unclosedQuote: boolean }}
 */
export function parseCsvLine(line) {
  const fields = [];
  let cur = '';
  let inQuotes = false;
  let i = 0;

  while (i < line.length) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          cur += '"';
          i += 2;
        } else {
          inQuotes = false;
          i++;
        }
      } else {
        cur += ch;
        i++;
      }
    } else if (ch === '"') {
      inQuotes = true;
      i++;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
      i++;
    } else {
      cur += ch;
      i++;
    }
  }
  fields.push(cur);
  return { fields, unclosedQuote: inQuotes };
}

/**
 * Map CSV header names to canonical bank statement column indices.
 * @param {string[]} headers
 */
export function detectBankCsvColumns(headers) {
  const norm = headers.map((h) => h.trim().toLowerCase().replace(/\s+/g, ' '));
  const findIdx = (patterns) => norm.findIndex((h) => patterns.some((re) => re.test(h)));

  const dateIdx = findIdx([
    /^(?:posting|posted|transaction|trans\.?|post|value|effective)?\s*date$/,
    /^date\b/,
  ]);
  const descIdx = findIdx([
    /^(?:description|memo|payee|merchant|details|narrative|name|transaction description)$/,
    /\b(?:description|memo|payee)\b/,
  ]);
  const typeIdx = findIdx([
    /^(?:type|transaction type|trans\.?\s*type|dr\/cr|cr\/dr|debit\/credit)$/,
  ]);
  const debitIdx = findIdx([
    /^(?:debit|debits|withdrawal|withdrawals|outflow|money out|paid out|debit amount|charge)$/,
  ]);
  const creditIdx = findIdx([
    /^(?:credit|credits|deposit|deposits|inflow|money in|paid in|credit amount)$/,
  ]);
  const amountIdx = findIdx([
    /^(?:amount|transaction amount|amt|net amount|value)$/,
  ]);
  const balanceIdx = findIdx([
    /^(?:running\s*)?balance$/,
    /^(?:ending|ledger|available|current)\s*balance$/,
    /^bal$/,
  ]);

  return {
    dateIdx,
    descIdx,
    typeIdx,
    debitIdx,
    creditIdx,
    amountIdx,
    balanceIdx,
    hasSplitDebitCredit: debitIdx !== -1 && creditIdx !== -1,
  };
}

/**
 * Parse a bank CSV date string and classify its format family.
 * For slash/dash `AA/BB/YYYY` dates, distinguishes unambiguous MDY (B>12),
 * unambiguous DMY (A>12), and ambiguous (both <=12).
 *
 * @param {string} raw
 * @returns {{
 *   valid: boolean,
 *   family: string,
 *   iso: string | null,
 *   ambiguousSlash?: { sep: string, a: number, b: number, year: number },
 * }}
 */
export function inspectCsvDate(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { valid: false, family: 'empty', iso: null };

  // ISO: YYYY-MM-DD or YYYY/MM/DD
  let m = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) {
    const year = Number(m[1]);
    const sep = m[2];
    const month = Number(m[3]);
    const day = Number(m[4]);
    if (!isValidCalendarDate(year, month, day)) {
      return { valid: false, family: sep === '-' ? 'ISO_DASH' : 'ISO_SLASH', iso: null };
    }
    return {
      valid: true,
      family: sep === '-' ? 'ISO_DASH' : 'ISO_SLASH',
      iso: formatIsoDate(year, month, day),
    };
  }

  // Compact: YYYYMMDD
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (!isValidCalendarDate(year, month, day)) {
      return { valid: false, family: 'COMPACT', iso: null };
    }
    return { valid: true, family: 'COMPACT', iso: formatIsoDate(year, month, day) };
  }

  // Slash or dash: AA/BB/YYYY or AA-BB-YYYY (2-digit or 4-digit year)
  m = /^(\d{1,2})([/-])(\d{1,2})\2(\d{2}|\d{4})$/.exec(s);
  if (m) {
    const a = Number(m[1]);
    const sep = m[2];
    const b = Number(m[3]);
    const year = m[4].length === 2 ? 2000 + Number(m[4]) : Number(m[4]);
    const prefix = sep === '/' ? 'SLASH' : 'DASH';

    const mdyOk = isValidCalendarDate(year, a, b);
    const dmyOk = isValidCalendarDate(year, b, a);

    if (!mdyOk && !dmyOk) {
      return { valid: false, family: `${prefix}_INVALID`, iso: null };
    }
    if (mdyOk && !dmyOk) {
      return { valid: true, family: `${prefix}_MDY`, iso: formatIsoDate(year, a, b) };
    }
    if (dmyOk && !mdyOk) {
      return { valid: true, family: `${prefix}_DMY`, iso: formatIsoDate(year, b, a) };
    }
    // Ambiguous (a <= 12 && b <= 12)
    return {
      valid: true,
      family: `${prefix}_AMBIG`,
      iso: formatIsoDate(year, a, b), // default US MDY until resolved by file-level preference
      ambiguousSlash: { sep, a, b, year },
    };
  }

  // Named month: "Jan 15, 2026" or "15 Jan 2026"
  m = /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  if (m && MONTH_NAMES[m[1].toLowerCase()]) {
    const month = MONTH_NAMES[m[1].toLowerCase()];
    const day = Number(m[2]);
    const year = Number(m[3]);
    if (!isValidCalendarDate(year, month, day)) return { valid: false, family: 'NAMED', iso: null };
    return { valid: true, family: 'NAMED', iso: formatIsoDate(year, month, day) };
  }
  m = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/.exec(s);
  if (m && MONTH_NAMES[m[2].toLowerCase()]) {
    const day = Number(m[1]);
    const month = MONTH_NAMES[m[2].toLowerCase()];
    const year = Number(m[3]);
    if (!isValidCalendarDate(year, month, day)) return { valid: false, family: 'NAMED', iso: null };
    return { valid: true, family: 'NAMED', iso: formatIsoDate(year, month, day) };
  }

  return { valid: false, family: 'UNKNOWN', iso: null };
}

function formatIsoDate(y, m, d) {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Lint a bank statement CSV raw Buffer.
 *
 * @param {Buffer|Uint8Array} buffer
 * @param {{ filePath?: string, opening?: string|bigint|null }} [options]
 */
export function lintBankCsvBuffer(buffer, options = {}) {
  if (!(buffer instanceof Uint8Array)) {
    throw new TypeError('lintBankCsvBuffer expects a Buffer or Uint8Array');
  }

  const findings = [];
  const byteScan = scanRawBytes(buffer);

  // 1. Byte-level encoding & control character checks
  for (const bad of byteScan.invalidUtf8) {
    const hintChar = bad.cp1252Char ? ` (Windows-1252 '${bad.cp1252Char}')` : '';
    findings.push({
      ruleId: 'CSV-UTF8-001',
      ruleName: 'Invalid UTF-8 byte in bank CSV',
      severity: 'error',
      category: 'encoding',
      line: bad.line,
      column: bad.column,
      message: `Invalid UTF-8 byte ${bad.hex} at offset ${bad.offset}${hintChar}.`,
      hint: 'Re-save or transcode the CSV to valid UTF-8 before importing into accounting software.',
    });
  }

  for (const ctrl of byteScan.controlChars) {
    findings.push({
      ruleId: 'CSV-CTRL-001',
      ruleName: 'Illegal control character in bank CSV',
      severity: 'error',
      category: 'encoding',
      line: ctrl.line,
      column: ctrl.column,
      message: `Illegal ${ctrl.kind} control character ${ctrl.hex} at offset ${ctrl.offset}.`,
      hint: `Strip control character ${ctrl.hex} from the CSV file.`,
    });
  }

  const rawLines = byteScan.text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  // Find first non-empty line as header
  let headerLineIdx = -1;
  for (let i = 0; i < rawLines.length; i++) {
    if (rawLines[i].trim() !== '') {
      headerLineIdx = i;
      break;
    }
  }

  if (headerLineIdx === -1) {
    findings.push({
      ruleId: 'CSV-STRUCT-001',
      ruleName: 'Empty CSV file',
      severity: 'error',
      category: 'structure',
      line: 1,
      column: 1,
      message: 'Bank CSV file is empty.',
      hint: 'Provide a CSV with a header row and transaction rows.',
    });
    return {
      detector: 'bank-csv',
      findings,
      meta: { rowCount: 0, columns: null },
      parsed: { headerLine: 1, headers: [], columns: null, rows: [], datePreference: 'ISO_DASH' },
      byteScan,
    };
  }

  const headerParsed = parseCsvLine(rawLines[headerLineIdx]);
  const headers = headerParsed.fields;
  const expectedCols = headers.length;
  const columns = detectBankCsvColumns(headers);

  if (columns.dateIdx === -1 || (!columns.hasSplitDebitCredit && columns.amountIdx === -1)) {
    findings.push({
      ruleId: 'CSV-STRUCT-001',
      ruleName: 'Unrecognized bank CSV header',
      severity: 'error',
      category: 'structure',
      line: headerLineIdx + 1,
      column: 1,
      message: `Could not identify required bank CSV columns (Date and Amount or Debit/Credit) in header: [${headers.join(', ')}].`,
      hint: 'Include standard columns such as Date, Description, Amount (or Debit/Credit), and optional Balance.',
    });
  }

  const rows = [];
  for (let i = headerLineIdx + 1; i < rawLines.length; i++) {
    const raw = rawLines[i];
    if (raw.trim() === '') continue;
    const lineNo = i + 1;
    const parsedLine = parseCsvLine(raw);

    if (parsedLine.unclosedQuote) {
      findings.push({
        ruleId: 'CSV-AMT-001',
        ruleName: 'Unclosed double quote in CSV row',
        severity: 'error',
        category: 'csv-structure',
        line: lineNo,
        column: 1,
        message: `Row at line ${lineNo} has an unclosed double quote.`,
        hint: 'Close or escape double quotes ("") according to RFC-4180.',
      });
    }

    if (parsedLine.fields.length !== expectedCols) {
      findings.push({
        ruleId: 'CSV-AMT-001',
        ruleName: 'CSV column count mismatch (possible unquoted comma)',
        severity: 'error',
        category: 'csv-structure',
        line: lineNo,
        column: 1,
        message: `Row at line ${lineNo} has ${parsedLine.fields.length} column(s), expected ${expectedCols} (likely an unquoted comma inside Description/Payee).`,
        hint: 'Wrap fields containing commas in double quotes, e.g. "Acme, Inc.".',
      });
      rows.push({ line: lineNo, raw, fields: parsedLine.fields, misaligned: true });
      continue;
    }

    rows.push({ line: lineNo, raw, fields: parsedLine.fields, misaligned: false });
  }

  const validRows = rows.filter((r) => !r.misaligned);

  // 2. Date validation & mixed-format detection
  const dateInfo = checkCsvDates(validRows, columns, findings);

  // 3. Amount parsing & sign inversion detection
  const amtInfo = checkCsvAmountsAndSigns(validRows, columns, findings);

  // 4. Running balance reconciliation (auto-detect ascending vs descending)
  const balInfo = checkCsvRunningBalances(validRows, columns, amtInfo, options.opening, findings);

  // If split Debit/Credit had negative debits, evaluate sign inversion severity
  if (columns.hasSplitDebitCredit) {
    finalizeSplitDebitSignChecks(columns, amtInfo, balInfo, findings);
  }

  return {
    detector: 'bank-csv',
    findings,
    meta: {
      rowCount: rows.length,
      validRowCount: validRows.length,
      columns: {
        date: columns.dateIdx >= 0 ? headers[columns.dateIdx].trim() : null,
        description: columns.descIdx >= 0 ? headers[columns.descIdx].trim() : null,
        amount: columns.amountIdx >= 0 ? headers[columns.amountIdx].trim() : null,
        debit: columns.debitIdx >= 0 ? headers[columns.debitIdx].trim() : null,
        credit: columns.creditIdx >= 0 ? headers[columns.creditIdx].trim() : null,
        balance: columns.balanceIdx >= 0 ? headers[columns.balanceIdx].trim() : null,
      },
      direction: balInfo.direction,
      netTransactions: formatDecimal(amtInfo.netTransactions),
      openingBalance: balInfo.openingBalanceStr,
      closingBalance: balInfo.closingBalanceStr,
      datePreference: dateInfo.dominantFamily,
    },
    parsed: {
      headerLine: headerLineIdx + 1,
      headers,
      columns,
      rows,
      datePreference: dateInfo.dominantFamily,
      hasMixedDates: dateInfo.hasMixedDates,
      signFlipLines: amtInfo.signFlipLines,
    },
    byteScan,
  };
}

function checkCsvDates(validRows, columns, findings) {
  if (columns.dateIdx === -1) {
    return { dominantFamily: null, hasMixedDates: false };
  }

  const styleCounts = new Map();
  let sawSlashMdy = false;
  let sawSlashDmy = false;
  let sawDashMdy = false;
  let sawDashDmy = false;
  const firstSeenByStyle = new Map();

  for (const row of validRows) {
    const rawDate = row.fields[columns.dateIdx] ?? '';
    const info = inspectCsvDate(rawDate);
    row.dateInfo = info;

    if (!info.valid) {
      findings.push({
        ruleId: 'CSV-DATE-001',
        ruleName: 'Invalid calendar date or format in CSV',
        severity: 'error',
        category: 'date',
        line: row.line,
        column: 1,
        message: `Invalid date "${rawDate.trim()}" at line ${row.line}.`,
        hint: 'Use a valid calendar date in a consistent format such as YYYY-MM-DD.',
      });
      continue;
    }

    if (info.family === 'SLASH_MDY') sawSlashMdy = true;
    if (info.family === 'SLASH_DMY') sawSlashDmy = true;
    if (info.family === 'DASH_MDY') sawDashMdy = true;
    if (info.family === 'DASH_DMY') sawDashDmy = true;

    // Group broad style bucket (ISO_DASH, ISO_SLASH, SLASH, DASH, COMPACT, NAMED)
    const bucket = info.family.startsWith('SLASH_')
      ? 'SLASH'
      : info.family.startsWith('DASH_')
        ? 'DASH'
        : info.family;
    styleCounts.set(bucket, (styleCounts.get(bucket) || 0) + 1);
    if (!firstSeenByStyle.has(bucket)) {
      firstSeenByStyle.set(bucket, { line: row.line, raw: rawDate.trim() });
    }
  }

  // Detect incompatible MM/DD/YYYY vs DD/MM/YYYY mixing in the same file
  let hasMixedDates = false;
  if (sawSlashMdy && sawSlashDmy) {
    hasMixedDates = true;
    const conflictRow = validRows.find((r) => r.dateInfo?.family === 'SLASH_DMY') || validRows[0];
    findings.push({
      ruleId: 'CSV-DATE-001',
      ruleName: 'Mixed MM/DD/YYYY and DD/MM/YYYY date formats',
      severity: 'error',
      category: 'date',
      line: conflictRow.line,
      column: 1,
      message: `Mixed date conventions in same CSV: both MM/DD/YYYY and DD/MM/YYYY appear (e.g. "${conflictRow.fields[columns.dateIdx].trim()}" at line ${conflictRow.line}).`,
      hint: 'Normalize every date in the file to unambiguous ISO YYYY-MM-DD.',
    });
  }
  if (sawDashMdy && sawDashDmy) {
    hasMixedDates = true;
    const conflictRow = validRows.find((r) => r.dateInfo?.family === 'DASH_DMY') || validRows[0];
    findings.push({
      ruleId: 'CSV-DATE-001',
      ruleName: 'Mixed MM-DD-YYYY and DD-MM-YYYY date formats',
      severity: 'error',
      category: 'date',
      line: conflictRow.line,
      column: 1,
      message: `Mixed date conventions in same CSV: both MM-DD-YYYY and DD-MM-YYYY appear (line ${conflictRow.line}).`,
      hint: 'Normalize every date in the file to unambiguous ISO YYYY-MM-DD.',
    });
  }

  // Detect mixing multiple distinct date styles (e.g. YYYY-MM-DD and MM/DD/YYYY)
  let dominantFamily = null;
  let maxCount = 0;
  for (const [bucket, cnt] of styleCounts.entries()) {
    if (cnt > maxCount) {
      maxCount = cnt;
      dominantFamily = bucket;
    }
  }

  if (styleCounts.size > 1) {
    hasMixedDates = true;
    for (const [bucket, sample] of firstSeenByStyle.entries()) {
      if (bucket === dominantFamily) continue;
      findings.push({
        ruleId: 'CSV-DATE-001',
        ruleName: 'Mixed date formats within same CSV file',
        severity: 'error',
        category: 'date',
        line: sample.line,
        column: 1,
        message: `Mixed date formats detected: "${sample.raw}" (${bucket}) conflicts with dominant format (${dominantFamily}).`,
        hint: 'Standardize all date values to YYYY-MM-DD.',
      });
    }
  }

  // Resolve ambiguous slash/dash dates using file-level preference (DMY if only DMY seen)
  const preferDmy = (sawSlashDmy && !sawSlashMdy) || (sawDashDmy && !sawDashMdy);
  for (const row of validRows) {
    if (row.dateInfo?.ambiguousSlash) {
      const { a, b, year } = row.dateInfo.ambiguousSlash;
      row.dateInfo.iso = preferDmy ? formatIsoDate(year, b, a) : formatIsoDate(year, a, b);
    }
  }

  return { dominantFamily: preferDmy ? 'DMY' : dominantFamily, hasMixedDates };
}

function checkCsvAmountsAndSigns(validRows, columns, findings) {
  let netTransactions = ZERO;
  const signFlipLines = new Map();
  let debitPositiveCount = 0;
  let debitNegativeCount = 0;
  let creditPositiveCount = 0;
  let creditNegativeCount = 0;
  const negativeDebitRows = [];

  for (const row of validRows) {
    row.netDelta = null;
    row.signedDebitDelta = null;
    row.balance = null;

    if (columns.balanceIdx !== -1) {
      const rawBal = (row.fields[columns.balanceIdx] ?? '').trim();
      if (rawBal !== '') {
        const parsedBal = parseLooseAmount(rawBal);
        if (parsedBal === null) {
          findings.push({
            ruleId: 'CSV-AMT-001',
            ruleName: 'Invalid balance amount',
            severity: 'error',
            category: 'amount',
            line: row.line,
            column: 1,
            message: `Invalid running balance "${rawBal}" at line ${row.line}.`,
            hint: 'Provide a valid numeric balance (e.g. 1250.45).',
          });
        } else {
          row.balance = parsedBal;
        }
      }
    }

    if (columns.hasSplitDebitCredit) {
      const rawDebit = (row.fields[columns.debitIdx] ?? '').trim();
      const rawCredit = (row.fields[columns.creditIdx] ?? '').trim();

      const debitVal = rawDebit === '' ? null : parseLooseAmount(rawDebit);
      const creditVal = rawCredit === '' ? null : parseLooseAmount(rawCredit);

      if (rawDebit !== '' && debitVal === null) {
        findings.push({
          ruleId: 'CSV-AMT-001',
          ruleName: 'Invalid Debit amount',
          severity: 'error',
          category: 'amount',
          line: row.line,
          column: 1,
          message: `Invalid Debit amount "${rawDebit}" at line ${row.line}.`,
          hint: 'Use a valid numeric value in the Debit column.',
        });
        continue;
      }
      if (rawCredit !== '' && creditVal === null) {
        findings.push({
          ruleId: 'CSV-AMT-001',
          ruleName: 'Invalid Credit amount',
          severity: 'error',
          category: 'amount',
          line: row.line,
          column: 1,
          message: `Invalid Credit amount "${rawCredit}" at line ${row.line}.`,
          hint: 'Use a valid numeric value in the Credit column.',
        });
        continue;
      }
      if (debitVal === null && creditVal === null) {
        findings.push({
          ruleId: 'CSV-AMT-001',
          ruleName: 'Missing both Debit and Credit amounts',
          severity: 'error',
          category: 'amount',
          line: row.line,
          column: 1,
          message: `Both Debit and Credit columns are empty at line ${row.line}.`,
          hint: 'Populate either Debit or Credit for every transaction row.',
        });
        continue;
      }

      if (debitVal !== null && debitVal > ZERO) debitPositiveCount++;
      if (debitVal !== null && debitVal < ZERO) {
        debitNegativeCount++;
        negativeDebitRows.push({ row, debitVal, rawDebit });
      }
      if (creditVal !== null && creditVal > ZERO) creditPositiveCount++;
      if (creditVal !== null && creditVal < ZERO) {
        creditNegativeCount++;
        signFlipLines.set(row.line, { colIdx: columns.creditIdx, before: rawCredit, after: formatDecimal(-creditVal), reason: 'Fix inverted Credit sign' });
        findings.push({
          ruleId: 'CSV-SIGN-001',
          ruleName: 'Negative value in Credit column',
          severity: 'error',
          category: 'sign',
          line: row.line,
          column: 1,
          message: `Sign inversion: Credit column contains negative amount "${rawCredit}" at line ${row.line}.`,
          hint: `Use positive amount ${formatDecimal(-creditVal)} in the Credit column (or move outflow to Debit).`,
        });
      }

      // Standard unsigned split convention: net = credit - |debit|
      // Keep raw-signed variant (credit + debit) so balance checker can test both conventions.
      const d = debitVal ?? ZERO;
      const c = creditVal ?? ZERO;
      row.debitVal = debitVal;
      row.creditVal = creditVal;
      const absD = d < ZERO ? -d : d;
      row.netDelta = c - absD;
      row.signedDebitDelta = c + d;
      netTransactions += row.netDelta;
    } else if (columns.amountIdx !== -1) {
      const rawAmt = (row.fields[columns.amountIdx] ?? '').trim();
      const amt = parseLooseAmount(rawAmt);
      if (amt === null) {
        findings.push({
          ruleId: 'CSV-AMT-001',
          ruleName: 'Invalid transaction amount',
          severity: 'error',
          category: 'amount',
          line: row.line,
          column: 1,
          message: `Invalid amount "${rawAmt}" at line ${row.line}.`,
          hint: 'Provide a numeric amount (e.g. -42.50 or 1500.00).',
        });
        continue;
      }

      row.netDelta = amt;
      netTransactions += amt;

      // Check single-column Amount against Type column or explicit Description tag
      const rawType = columns.typeIdx !== -1 ? (row.fields[columns.typeIdx] ?? '').trim() : '';
      const rawDesc = columns.descIdx !== -1 ? (row.fields[columns.descIdx] ?? '').trim() : '';

      if (rawType && OUTFLOW_TYPE_RE.test(rawType) && amt > ZERO) {
        signFlipLines.set(row.line, { colIdx: columns.amountIdx, before: rawAmt, after: formatDecimal(-amt), reason: `Flip ${rawType} sign to negative` });
        findings.push({
          ruleId: 'CSV-SIGN-001',
          ruleName: 'Inverted sign on outflow CSV transaction',
          severity: 'error',
          category: 'sign',
          line: row.line,
          column: 1,
          message: `Sign inversion: Type "${rawType}" has positive amount "${rawAmt}" at line ${row.line}.`,
          hint: `Change amount to ${formatDecimal(-amt)} for outflows.`,
        });
      } else if (rawType && INFLOW_TYPE_RE.test(rawType) && amt < ZERO) {
        signFlipLines.set(row.line, { colIdx: columns.amountIdx, before: rawAmt, after: formatDecimal(-amt), reason: `Flip ${rawType} sign to positive` });
        findings.push({
          ruleId: 'CSV-SIGN-001',
          ruleName: 'Inverted sign on inflow CSV transaction',
          severity: 'error',
          category: 'sign',
          line: row.line,
          column: 1,
          message: `Sign inversion: Type "${rawType}" has negative amount "${rawAmt}" at line ${row.line}.`,
          hint: `Change amount to ${formatDecimal(-amt)} for inflows.`,
        });
      } else if (!rawType && rawDesc) {
        if (/^(?:\[?(?:DEBIT|WITHDRAWAL)\]?)\b[:\s-]/i.test(rawDesc) && amt > ZERO) {
          signFlipLines.set(row.line, { colIdx: columns.amountIdx, before: rawAmt, after: formatDecimal(-amt), reason: 'Flip DEBIT/WITHDRAWAL sign to negative' });
          findings.push({
            ruleId: 'CSV-SIGN-001',
            ruleName: 'Possible inverted sign on DEBIT/WITHDRAWAL description',
            severity: 'warning',
            category: 'sign',
            line: row.line,
            column: 1,
            message: `Description "${rawDesc}" indicates an outflow, but amount "${rawAmt}" is positive at line ${row.line}.`,
            hint: `Verify whether amount should be negative (${formatDecimal(-amt)}).`,
          });
        } else if (/^(?:\[?(?:CREDIT|DEPOSIT)\]?)\b[:\s-]/i.test(rawDesc) && amt < ZERO) {
          signFlipLines.set(row.line, { colIdx: columns.amountIdx, before: rawAmt, after: formatDecimal(-amt), reason: 'Flip CREDIT/DEPOSIT sign to positive' });
          findings.push({
            ruleId: 'CSV-SIGN-001',
            ruleName: 'Possible inverted sign on CREDIT/DEPOSIT description',
            severity: 'warning',
            category: 'sign',
            line: row.line,
            column: 1,
            message: `Description "${rawDesc}" indicates an inflow, but amount "${rawAmt}" is negative at line ${row.line}.`,
            hint: `Verify whether amount should be positive (${formatDecimal(-amt)}).`,
          });
        }
      }
    }
  }

  return {
    netTransactions,
    signFlipLines,
    debitPositiveCount,
    debitNegativeCount,
    creditPositiveCount,
    creditNegativeCount,
    negativeDebitRows,
  };
}

function finalizeSplitDebitSignChecks(columns, amtInfo, balInfo, findings) {
  if (amtInfo.debitNegativeCount === 0) return;

  // Mixed positive and negative values inside Debit column, or negative Debit + negative Credit (same direction)
  const mixedDebitSigns = amtInfo.debitPositiveCount > 0 && amtInfo.debitNegativeCount > 0;
  const sameDirectionAsCredit = amtInfo.creditNegativeCount > 0;
  const severity = (mixedDebitSigns || sameDirectionAsCredit || !balInfo.confirmedSignedDebit) ? 'error' : 'warning';

  for (const { row, debitVal, rawDebit } of amtInfo.negativeDebitRows) {
    const fixed = formatDecimal(-debitVal);
    amtInfo.signFlipLines.set(row.line, {
      colIdx: columns.debitIdx,
      before: rawDebit,
      after: fixed,
      reason: 'Normalize Debit column sign to positive',
    });
    findings.push({
      ruleId: 'CSV-SIGN-001',
      ruleName: 'Sign inversion or mixed sign in Debit column',
      severity,
      category: 'sign',
      line: row.line,
      column: 1,
      message: mixedDebitSigns
        ? `Sign inversion: Debit column mixes negative ("${rawDebit}") and positive values at line ${row.line}.`
        : sameDirectionAsCredit
          ? `Sign inversion: Debit ("${rawDebit}") and Credit columns share the same negative sign direction at line ${row.line}.`
          : severity === 'warning'
            ? `Signed negative Debit ("${rawDebit}") at line ${row.line}: running balance reconciles, but accounting importers using (Credit - Debit) will invert it to a positive inflow.`
            : `Sign inversion: Debit column has negative amount "${rawDebit}" at line ${row.line}; split Debit/Credit columns expect unsigned positive values.`,
      hint: `Change Debit value from "${rawDebit}" to "${fixed}".`,
    });
  }
}

function checkCsvRunningBalances(validRows, columns, amtInfo, openingOption, findings) {
  const balRows = validRows.filter((r) => r.balance !== null && r.netDelta !== null);
  const openingBal =
    openingOption !== undefined && openingOption !== null && openingOption !== ''
      ? typeof openingOption === 'bigint'
        ? openingOption
        : parseLooseAmount(String(openingOption))
      : null;

  if (columns.balanceIdx === -1 || balRows.length === 0) {
    return {
      direction: null,
      openingBalanceStr: openingBal !== null ? formatDecimal(openingBal) : null,
      closingBalanceStr: null,
      confirmedSignedDebit: false,
    };
  }

  // Determine chronological direction (ascending vs descending)
  let ascMatches = 0;
  let descMatches = 0;
  for (let i = 1; i < balRows.length; i++) {
    const prev = balRows[i - 1];
    const curr = balRows[i];
    if (prev.balance + curr.netDelta === curr.balance) ascMatches++;
    if (curr.balance + prev.netDelta === prev.balance) descMatches++;
  }

  let direction = 'ascending';
  if (descMatches > ascMatches) {
    direction = 'descending';
  } else if (ascMatches === descMatches && balRows.length >= 2) {
    // Tie-breaker: inspect dates of first vs last row
    const firstIso = balRows[0].dateInfo?.iso;
    const lastIso = balRows[balRows.length - 1].dateInfo?.iso;
    if (firstIso && lastIso && firstIso > lastIso) {
      direction = 'descending';
    }
  }

  let mismatches = 0;
  if (direction === 'ascending') {
    if (openingBal !== null) {
      const expectedFirst = openingBal + balRows[0].netDelta;
      if (expectedFirst !== balRows[0].balance) {
        mismatches++;
        reportBalanceBreak(findings, balRows[0].line, openingBal, balRows[0].netDelta, expectedFirst, balRows[0].balance);
      }
    }
    for (let i = 1; i < balRows.length; i++) {
      const prev = balRows[i - 1];
      const curr = balRows[i];
      const expected = prev.balance + curr.netDelta;
      if (expected !== curr.balance) {
        mismatches++;
        reportBalanceBreak(findings, curr.line, prev.balance, curr.netDelta, expected, curr.balance);
      }
    }
  } else {
    // Descending (newest first, e.g. Chase / Amex): older row is i+1, newer row is i
    for (let i = 0; i < balRows.length - 1; i++) {
      const newer = balRows[i];
      const older = balRows[i + 1];
      const expected = older.balance + newer.netDelta;
      if (expected !== newer.balance) {
        mismatches++;
        reportBalanceBreak(findings, newer.line, older.balance, newer.netDelta, expected, newer.balance);
      }
    }
    if (openingBal !== null) {
      const oldest = balRows[balRows.length - 1];
      const expectedOldest = openingBal + oldest.netDelta;
      if (expectedOldest !== oldest.balance) {
        mismatches++;
        reportBalanceBreak(findings, oldest.line, openingBal, oldest.netDelta, expectedOldest, oldest.balance);
      }
    }
  }

  const oldestRow = direction === 'ascending' ? balRows[0] : balRows[balRows.length - 1];
  const newestRow = direction === 'ascending' ? balRows[balRows.length - 1] : balRows[0];
  const impliedOpening = oldestRow.balance - oldestRow.netDelta;

  // Did a split Debit/Credit file have exclusively negative debits and zero mismatches?
  const confirmedSignedDebit =
    columns.hasSplitDebitCredit &&
    mismatches === 0 &&
    amtInfo.debitPositiveCount === 0 &&
    amtInfo.creditNegativeCount === 0 &&
    amtInfo.debitNegativeCount > 0 &&
    balRows.length >= 2;

  return {
    direction,
    openingBalanceStr: formatDecimal(openingBal !== null ? openingBal : impliedOpening),
    closingBalanceStr: formatDecimal(newestRow.balance),
    confirmedSignedDebit,
  };
}

function reportBalanceBreak(findings, line, prevBal, delta, expected, actual) {
  const diff = actual - expected;
  const diffAbs = diff >= ZERO ? diff : -diff;
  findings.push({
    ruleId: 'CSV-BAL-001',
    ruleName: 'Running balance reconciliation mismatch',
    severity: 'error',
    category: 'balance',
    line,
    column: 1,
    message: `Running balance break at line ${line}: previous (${formatDecimal(prevBal)}) + txn (${formatDecimal(delta)}) = ${formatDecimal(expected)}, but Balance column shows ${formatDecimal(actual)} (diff ${diff > ZERO ? '+' : '-'}$${formatDecimal(diffAbs)}).`,
    hint: `Verify row ${line} amount, sign, or missing intermediate transaction ($${formatDecimal(diffAbs)} discrepancy).`,
  });
}
