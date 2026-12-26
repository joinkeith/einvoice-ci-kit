/**
 * US NACHA ACH 94-character fixed-width file validation engine.
 * Covers record framing/charset, ABA Mod-10 routing checksums, 1/5/6/7/8/9 chain integrity,
 * Entry Hash (mod 10^10) & BigInt debit/credit reconciliation, Blocking Factor 10 padding,
 * and 2026 March/June NACHA Fraud Monitoring & Standardized Company Entry Description rules.
 */

export const NACHA_RECORD_LENGTH = 94;
export const NACHA_BLOCKING_FACTOR = 10;
export const FILL_RECORD = '9'.repeat(NACHA_RECORD_LENGTH);

export const SERVICE_CLASS_CODES = new Set(['200', '220', '225', '280']);
export const SEC_CODES = new Set([
  'PPD', 'CCD', 'WEB', 'TEL', 'CTX', 'IAT', 'COR',
  'POS', 'ARC', 'BOC', 'POP', 'RCK', 'CIE', 'SHR', 'XCK',
]);

export const CREDIT_TX_CODES = new Set([
  '21', '22', '23', '24',
  '31', '32', '33', '34',
  '41', '42', '43', '44',
  '51', '52', '53', '54',
]);

export const DEBIT_TX_CODES = new Set([
  '26', '27', '28', '29',
  '36', '37', '38', '39',
  '46', '47', '48', '49',
  '55', '56',
]);

const ENTRY_HASH_MOD = 10_000_000_000n;
const NACHA_2026_DESC_EFFECTIVE_DATE = 20260320;
const PAYROLL_HINT_RE = /SALAR|WAGE|COMP|PAY\s*RUN|PAYCH/i;
const ECOMMERCE_PURCHASE_HINT_RE = /(?:ECOM|E-COM|WEB\s*PAY|WEBPAY|ONLINE|SHOP|STORE|RETAIL|ORDER|ORD\b|CART|CHECKOUT|MERCH|GOODS|BUY|SALE|POS|MARKET|PURCH)/i;
const NON_ECOMMERCE_WEB_RE = /(?:RENT|LEASE|HOA|UTILIT|ELECTR|WATER|GAS|SEWER|TELECOM|PHONE|CABLE|LOAN|MORTGAG|INSUR|TAX|TUITION|DONAT|CHARIT|CREDIT\s*CRD|CC\s*PMT|BILL\s*PAY|TRANSFER|P2P|DEPOSIT|SAVING|INVEST)/i;

function nachaDateToYyyymmdd(parsed) {
  if (!parsed) return null;
  return parsed.year * 10000 + parsed.month * 100 + parsed.day;
}

/**
 * Compute the 9th-digit ABA Routing Number Mod-10 check digit from an 8-digit prefix.
 * Formula: (3*(d0+d3+d6) + 7*(d1+d4+d7) + (d2+d5+d8)) % 10 === 0
 * @param {string} routing8
 * @returns {string|null} Single digit '0'-'9', or null if input is not 8 ASCII digits
 */
export function computeAbaCheckDigit(routing8) {
  if (typeof routing8 !== 'string' || !/^\d{8}$/.test(routing8)) {
    return null;
  }
  const d = Array.from(routing8, (ch) => ch.charCodeAt(0) - 48);
  const sum = 3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5]);
  const check = (10 - (sum % 10)) % 10;
  return String(check);
}

/**
 * Validate a 9-digit US ABA Routing Transit Number using the Mod-10 checksum.
 * @param {string} routing9
 * @returns {boolean}
 */
export function validateAbaRouting(routing9) {
  if (typeof routing9 !== 'string' || !/^\d{9}$/.test(routing9)) {
    return false;
  }
  const d = Array.from(routing9, (ch) => ch.charCodeAt(0) - 48);
  const sum =
    3 * (d[0] + d[3] + d[6]) +
    7 * (d[1] + d[4] + d[7]) +
    (d[2] + d[5] + d[8]);
  return sum % 10 === 0;
}

/**
 * Validate a NACHA YYMMDD calendar date string.
 * @param {string} yymmdd
 * @returns {{ year: number, month: number, day: number } | null}
 */
export function parseNachaDate(yymmdd) {
  if (typeof yymmdd !== 'string' || !/^\d{6}$/.test(yymmdd)) {
    return null;
  }
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  const dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) {
    return null;
  }
  const year = 2000 + yy;
  const dt = new Date(Date.UTC(year, mm - 1, dd));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== mm - 1 ||
    dt.getUTCDate() !== dd
  ) {
    return null;
  }
  return { year, month: mm, day: dd };
}

function makeFinding({
  ruleId,
  ruleName,
  severity = 'error',
  category = 'NACHA-ACH',
  line = 1,
  column = 1,
  message,
  hint,
}) {
  return {
    ruleId,
    ruleName,
    severity,
    category,
    line,
    column,
    message,
    hint,
  };
}

/**
 * Decode raw Buffer/Uint8Array/string into a raw text string preserving byte positions.
 * Using latin1 for binary buffers guarantees 1 byte = 1 code unit so non-ASCII bytes
 * never collapse or shift fixed-width column offsets.
 */
function decodeRawInput(input) {
  if (typeof input === 'string') return input;
  if (Buffer.isBuffer(input)) return input.toString('latin1');
  if (input instanceof Uint8Array) {
    return Buffer.from(input.buffer, input.byteOffset, input.byteLength).toString('latin1');
  }
  throw new TypeError('lintNachaBuffer expects a string, Buffer, or Uint8Array');
}

/**
 * Split raw NACHA payload into records, handling CRLF, LF, or continuous 94-char streams.
 */
function splitNachaRecords(raw) {
  if (raw.length === 0) {
    return { records: [], delimiter: 'empty', streamLengthError: false };
  }

  const hasCrlf = raw.includes('\r\n');
  const hasLf = raw.includes('\n');

  if (hasCrlf || hasLf) {
    const lines = raw.split(/\r\n|\n/);
    if (lines.length > 0 && lines[lines.length - 1] === '') {
      lines.pop();
    }
    return {
      records: lines,
      delimiter: hasCrlf ? 'crlf' : 'lf',
      streamLengthError: false,
    };
  }

  // No newline delimiters: continuous 94-character stream mode
  if (raw.length > NACHA_RECORD_LENGTH) {
    if (raw.length % NACHA_RECORD_LENGTH === 0) {
      const records = [];
      for (let i = 0; i < raw.length; i += NACHA_RECORD_LENGTH) {
        records.push(raw.slice(i, i + NACHA_RECORD_LENGTH));
      }
      return { records, delimiter: 'none', streamLengthError: false };
    }
    return { records: [raw], delimiter: 'none', streamLengthError: true };
  }

  return { records: [raw], delimiter: 'none', streamLengthError: false };
}

/**
 * Verify every character in a record is printable ASCII (0x20-0x7E).
 */
function checkRecordCharset(line, lineNo, findings) {
  let badCount = 0;
  let firstCol = -1;
  let firstCode = -1;
  for (let i = 0; i < line.length; i++) {
    const code = line.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) {
      if (badCount === 0) {
        firstCol = i + 1;
        firstCode = code;
      }
      badCount++;
    }
  }
  if (badCount > 0) {
    const hex = '0x' + firstCode.toString(16).toUpperCase().padStart(2, '0');
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAR-001',
        ruleName: 'Printable ASCII Character Set',
        severity: 'error',
        category: 'Encoding',
        line: lineNo,
        column: firstCol,
        message: `Record contains ${badCount} non-printable or non-ASCII character(s); first invalid code ${hex} at column ${firstCol}.`,
        hint: 'NACHA ACH files allow only printable 7-bit ASCII characters (0x20-0x7E). Remove UTF-8 accents, BOMs, or control characters.',
      })
    );
  }
}

function validateFileHeader(line, lineNo, findings) {
  const priorityCode = line.slice(1, 3);
  if (priorityCode !== '01') {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-001',
        ruleName: 'File Header Structure',
        severity: 'error',
        category: 'FileHeader',
        line: lineNo,
        column: 2,
        message: `Type 1 Priority Code must be "01", found "${priorityCode}".`,
        hint: 'Set positions 2-3 of the Type 1 File Header to "01".',
      })
    );
  }

  // Immediate Destination (pos 4-13): leading space + 9-digit ABA routing number
  const immDest = line.slice(3, 13);
  if (!/^ \d{9}$/.test(immDest) || !validateAbaRouting(immDest.slice(1))) {
    const hintSuffix =
      /^ \d{9}$/.test(immDest)
        ? ` Expected check digit "${computeAbaCheckDigit(immDest.slice(1, 9))}" for prefix "${immDest.slice(1, 9)}".`
        : ' Format must be a leading space followed by a valid 9-digit ABA routing number.';
    findings.push(
      makeFinding({
        ruleId: 'NACHA-ABA-001',
        ruleName: 'ABA Routing Number Mod-10 Checksum',
        severity: 'error',
        category: 'Routing',
        line: lineNo,
        column: 4,
        message: `Type 1 Immediate Destination "${immDest}" is not a valid space-prefixed 9-digit ABA routing number.`,
        hint: `Verify the destination bank ABA routing number.${hintSuffix}`,
      })
    );
  }

  // Immediate Origin (pos 14-23): validate ABA only when formatted as leading space + 9 digits;
  // 10-digit EIN/IRS company identifiers are valid and must not trigger false positives.
  const immOrigin = line.slice(13, 23);
  if (/^\s\d{9}$/.test(immOrigin)) {
    const originAba = immOrigin.slice(1);
    if (!validateAbaRouting(originAba)) {
      findings.push(
        makeFinding({
          ruleId: 'NACHA-ABA-001',
          ruleName: 'ABA Routing Number Mod-10 Checksum',
          severity: 'error',
          category: 'Routing',
          line: lineNo,
          column: 14,
          message: `Type 1 Immediate Origin ABA routing number "${originAba}" failed Mod-10 checksum.`,
          hint: `Expected check digit "${computeAbaCheckDigit(originAba.slice(0, 8))}" for routing prefix "${originAba.slice(0, 8)}".`,
        })
      );
    }
  } else if (immOrigin.trim() === '') {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-001',
        ruleName: 'File Header Structure',
        severity: 'error',
        category: 'FileHeader',
        line: lineNo,
        column: 14,
        message: 'Type 1 Immediate Origin (positions 14-23) is blank.',
        hint: 'Populate positions 14-23 with a space-prefixed 9-digit ABA or a 10-character EIN/company origin ID.',
      })
    );
  }

  const creationDate = line.slice(23, 29);
  if (!parseNachaDate(creationDate)) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-001',
        ruleName: 'File Header Structure',
        severity: 'error',
        category: 'FileHeader',
        line: lineNo,
        column: 24,
        message: `Type 1 File Creation Date "${creationDate}" is not a valid YYMMDD calendar date.`,
        hint: 'Use a valid YYMMDD date in positions 24-29.',
      })
    );
  }

  const recordSize = line.slice(34, 37);
  if (recordSize !== '094') {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-001',
        ruleName: 'File Header Structure',
        severity: 'error',
        category: 'FileHeader',
        line: lineNo,
        column: 35,
        message: `Type 1 Record Size must be "094", found "${recordSize}".`,
        hint: 'Set positions 35-37 of the Type 1 File Header to "094".',
      })
    );
  }

  const blockingFactor = line.slice(37, 39);
  if (blockingFactor !== '10') {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-001',
        ruleName: 'File Header Structure',
        severity: 'error',
        category: 'FileHeader',
        line: lineNo,
        column: 38,
        message: `Type 1 Blocking Factor must be "10", found "${blockingFactor}".`,
        hint: 'Set positions 38-39 of the Type 1 File Header to "10".',
      })
    );
  }

  const formatCode = line.slice(39, 40);
  if (formatCode !== '1') {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-001',
        ruleName: 'File Header Structure',
        severity: 'error',
        category: 'FileHeader',
        line: lineNo,
        column: 40,
        message: `Type 1 Format Code must be "1", found "${formatCode}".`,
        hint: 'Set position 40 of the Type 1 File Header to "1".',
      })
    );
  }
}

function validateBatchHeader(line, lineNo, findings) {
  const serviceClassCode = line.slice(1, 4);
  const secCode = line.slice(50, 53);
  const entryDescription = line.slice(53, 63);
  const effectiveDate = line.slice(69, 75);
  const batchNumber = line.slice(87, 94);

  if (!SERVICE_CLASS_CODES.has(serviceClassCode)) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-002',
        ruleName: 'Batch Header Structure',
        severity: 'error',
        category: 'BatchHeader',
        line: lineNo,
        column: 2,
        message: `Type 5 Service Class Code "${serviceClassCode}" is invalid; expected one of 200, 220, 225, 280.`,
        hint: 'Use 200 (Mixed), 220 (Credits Only), 225 (Debits Only), or 280 (Automated Accounting Advices).',
      })
    );
  }

  if (!SEC_CODES.has(secCode)) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-002',
        ruleName: 'Batch Header Structure',
        severity: 'error',
        category: 'BatchHeader',
        line: lineNo,
        column: 51,
        message: `Type 5 Standard Entry Class (SEC) Code "${secCode}" is not a supported NACHA SEC code.`,
        hint: 'Use a standard 3-letter SEC code such as PPD, CCD, WEB, TEL, CTX, IAT, or COR.',
      })
    );
  }

  if (entryDescription.trim() === '') {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-2026-001',
        ruleName: '2026 Standardized Company Entry Description',
        severity: 'error',
        category: 'Compliance2026',
        line: lineNo,
        column: 54,
        message: 'Type 5 Company Entry Description (positions 54-63) cannot be blank.',
        hint: 'Provide a descriptive Company Entry Description (e.g., "PURCHASE" for WEB debits or "PAYROLL" for PPD payroll credits).',
      })
    );
  }

  const parsedEffectiveDate = parseNachaDate(effectiveDate);
  if (!parsedEffectiveDate) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-002',
        ruleName: 'Batch Header Structure',
        severity: 'error',
        category: 'BatchHeader',
        line: lineNo,
        column: 70,
        message: `Type 5 Effective Entry Date "${effectiveDate}" is not a valid YYMMDD calendar date.`,
        hint: 'Set positions 70-75 to a valid YYMMDD effective settlement date.',
      })
    );
  }

  if (!/^\d{7}$/.test(batchNumber)) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-002',
        ruleName: 'Batch Header Structure',
        severity: 'error',
        category: 'BatchHeader',
        line: lineNo,
        column: 88,
        message: `Type 5 Batch Number "${batchNumber}" must be 7 numeric digits.`,
        hint: 'Zero-pad the batch number in positions 88-94 (e.g., "0000001").',
      })
    );
  }

  return {
    headerLine: lineNo,
    serviceClassCode,
    secCode,
    entryDescription,
    effectiveDateNum: nachaDateToYyyymmdd(parsedEffectiveDate),
    batchNumber,
    entryAddendaCount: 0,
    entryCount: 0,
    addendaCount: 0,
    hashSum: 0n,
    debitCents: 0n,
    creditCents: 0n,
    hasDebitTx: false,
    hasCreditTx: false,
  };
}

function finalizeBatch2026Checks(batch, fileCreationDateNum, findings) {
  const desc = batch.entryDescription;
  if (desc.trim() === '') return;

  // 2026 standardized description rules apply only on or after 2026-03-20
  const is2026RuleActive =
    (batch.effectiveDateNum !== null && batch.effectiveDateNum >= NACHA_2026_DESC_EFFECTIVE_DATE) ||
    (fileCreationDateNum !== null && fileCreationDateNum >= NACHA_2026_DESC_EFFECTIVE_DATE);
  if (!is2026RuleActive) return;

  const descTrimRight = desc.trimEnd();

  if (
    batch.secCode === 'WEB' &&
    batch.hasDebitTx &&
    descTrimRight !== 'PURCHASE' &&
    ECOMMERCE_PURCHASE_HINT_RE.test(descTrimRight) &&
    !NON_ECOMMERCE_WEB_RE.test(descTrimRight)
  ) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-2026-001',
        ruleName: '2026 Standardized Company Entry Description (WEB)',
        severity: 'warning',
        category: 'Compliance2026',
        line: batch.headerLine,
        column: 54,
        message: `WEB debit batch uses Company Entry Description "${descTrimRight}" instead of standardized "PURCHASE" (effective 2026-03-20).`,
        hint: 'Under the 2026-03-20 NACHA Standardized Company Entry Description rule, set positions 54-63 to "PURCHASE  " for e-commerce WEB debit batches.',
      })
    );
  }

  if (
    batch.secCode === 'PPD' &&
    batch.hasCreditTx &&
    PAYROLL_HINT_RE.test(desc) &&
    descTrimRight !== 'PAYROLL'
  ) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-2026-002',
        ruleName: '2026 Standardized Payroll Entry Description (PPD)',
        severity: 'warning',
        category: 'Compliance2026',
        line: batch.headerLine,
        column: 54,
        message: `PPD credit batch description "${descTrimRight}" appears payroll-related but is not standardized as "PAYROLL" (2026-03-20 / 2026-06-19 Fraud Monitoring).`,
        hint: 'Standardize payroll PPD credit Company Entry Description (positions 54-63) to "PAYROLL   ".',
      })
    );
  }
}

function validateEntryDetail(line, lineNo, batch, findings) {
  const txCode = line.slice(1, 3);
  const rdfi8 = line.slice(3, 11);
  const checkDigit = line.slice(11, 12);
  const routing9 = rdfi8 + checkDigit;
  const amountStr = line.slice(29, 39);
  const individualName = line.slice(54, 76);
  const addendaIndicator = line.slice(78, 79);
  const traceNumber = line.slice(79, 94);

  const isCredit = CREDIT_TX_CODES.has(txCode);
  const isDebit = DEBIT_TX_CODES.has(txCode);

  if (!isCredit && !isDebit) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-003',
        ruleName: 'Entry Detail Structure',
        severity: 'error',
        category: 'EntryDetail',
        line: lineNo,
        column: 2,
        message: `Type 6 Transaction Code "${txCode}" is not a valid NACHA credit or debit transaction code.`,
        hint: 'Use a valid NACHA transaction code (e.g., 22/32 for credits, 27/37 for debits).',
      })
    );
  } else if (batch) {
    if (batch.serviceClassCode === '220' && isDebit) {
      findings.push(
        makeFinding({
          ruleId: 'NACHA-CHAIN-003',
          ruleName: 'Entry Detail Service Class Direction',
          severity: 'error',
          category: 'EntryDetail',
          line: lineNo,
          column: 2,
          message: `Type 6 debit Transaction Code "${txCode}" is prohibited in a Service Class Code "220" (Credits Only) batch.`,
          hint: 'Use a credit transaction code (e.g. 22/32) or change batch Service Class Code to 200 (Mixed) or 225 (Debits Only).',
        })
      );
    } else if (batch.serviceClassCode === '225' && isCredit) {
      findings.push(
        makeFinding({
          ruleId: 'NACHA-CHAIN-003',
          ruleName: 'Entry Detail Service Class Direction',
          severity: 'error',
          category: 'EntryDetail',
          line: lineNo,
          column: 2,
          message: `Type 6 credit Transaction Code "${txCode}" is prohibited in a Service Class Code "225" (Debits Only) batch.`,
          hint: 'Use a debit transaction code (e.g. 27/37) or change batch Service Class Code to 200 (Mixed) or 220 (Credits Only).',
        })
      );
    }
  }

  if (!validateAbaRouting(routing9)) {
    const expectedCheck = computeAbaCheckDigit(rdfi8);
    const hint = expectedCheck !== null
      ? `Receiving DFI "${rdfi8}" requires check digit "${expectedCheck}" at position 12 (found "${checkDigit}").`
      : 'Positions 4-12 must be a valid 9-digit numeric ABA routing number passing Mod-10.';
    findings.push(
      makeFinding({
        ruleId: 'NACHA-ABA-001',
        ruleName: 'ABA Routing Number Mod-10 Checksum',
        severity: 'error',
        category: 'Routing',
        line: lineNo,
        column: 4,
        message: `Type 6 Receiving DFI routing number "${routing9}" failed ABA Mod-10 checksum.`,
        hint,
      })
    );
  }

  let amountCents = 0n;
  if (!/^\d{10}$/.test(amountStr)) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-003',
        ruleName: 'Entry Detail Structure',
        severity: 'error',
        category: 'EntryDetail',
        line: lineNo,
        column: 30,
        message: `Type 6 Amount "${amountStr}" must be 10 numeric digits (in cents).`,
        hint: 'Zero-pad the unsigned amount in cents across positions 30-39.',
      })
    );
  } else {
    amountCents = BigInt(amountStr);
  }

  if (addendaIndicator !== '0' && addendaIndicator !== '1') {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-003',
        ruleName: 'Entry Detail Structure',
        severity: 'error',
        category: 'EntryDetail',
        line: lineNo,
        column: 79,
        message: `Type 6 Addenda Record Indicator "${addendaIndicator}" must be "0" or "1".`,
        hint: 'Set position 79 to "0" (no addenda) or "1" (one or more Type 7 addenda follow).',
      })
    );
  }

  if (!/^\d{15}$/.test(traceNumber)) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-003',
        ruleName: 'Entry Detail Structure',
        severity: 'error',
        category: 'EntryDetail',
        line: lineNo,
        column: 80,
        message: `Type 6 Trace Number "${traceNumber}" must be 15 numeric digits.`,
        hint: 'Format positions 80-94 as 8-digit ODFI routing prefix + 7-digit sequence number.',
      })
    );
  }

  if (individualName.trim() === '') {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-2026-003',
        ruleName: '2026 Phase 2 Receiver/Payee Name Fraud Check',
        severity: 'warning',
        category: 'Compliance2026',
        line: lineNo,
        column: 55,
        message: 'Type 6 Individual/Receiver Name (positions 55-76) is blank (2026-06-19 Phase 2 Fraud Monitoring risk).',
        hint: 'Populate positions 55-76 with the receiver/payee name to satisfy 2026 NACHA fraud monitoring checks.',
      })
    );
  }

  let rdfiVal = 0n;
  if (/^\d{8}$/.test(rdfi8)) {
    rdfiVal = BigInt(rdfi8);
  }

  if (batch) {
    batch.entryCount++;
    batch.entryAddendaCount++;
    batch.hashSum += rdfiVal;
    if (isDebit) {
      batch.hasDebitTx = true;
      batch.debitCents += amountCents;
    } else if (isCredit) {
      batch.hasCreditTx = true;
      batch.creditCents += amountCents;
    }
  }

  return {
    lineNo,
    addendaIndicator,
    addendaSeen: 0,
    rdfiVal,
    debitCents: isDebit ? amountCents : 0n,
    creditCents: isCredit ? amountCents : 0n,
  };
}

function validateBatchControl(line, lineNo, batch, findings) {
  const serviceClassCode = line.slice(1, 4);
  const countStr = line.slice(4, 10);
  const hashStr = line.slice(10, 20);
  const debitStr = line.slice(20, 32);
  const creditStr = line.slice(32, 44);
  const batchNumber = line.slice(87, 94);

  if (serviceClassCode !== batch.serviceClassCode) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-005',
        ruleName: 'Batch & File Control Chain Integrity',
        severity: 'error',
        category: 'BatchControl',
        line: lineNo,
        column: 2,
        message: `Type 8 Service Class Code "${serviceClassCode}" does not match Type 5 "${batch.serviceClassCode}".`,
        hint: `Set positions 2-4 of Type 8 to "${batch.serviceClassCode}".`,
      })
    );
  }

  if (batchNumber !== batch.batchNumber) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-005',
        ruleName: 'Batch & File Control Chain Integrity',
        severity: 'error',
        category: 'BatchControl',
        line: lineNo,
        column: 88,
        message: `Type 8 Batch Number "${batchNumber}" does not match Type 5 "${batch.batchNumber}".`,
        hint: `Set positions 88-94 of Type 8 to "${batch.batchNumber}".`,
      })
    );
  }

  if (!/^\d{6}$/.test(countStr) || Number(countStr) !== batch.entryAddendaCount) {
    const expected = String(batch.entryAddendaCount).padStart(6, '0');
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CNT-001',
        ruleName: 'Batch Entry/Addenda Count',
        severity: 'error',
        category: 'BatchControl',
        line: lineNo,
        column: 5,
        message: `Type 8 Entry/Addenda Count "${countStr}" does not match actual count ${batch.entryAddendaCount} (expected "${expected}").`,
        hint: `Update positions 5-10 of Type 8 to "${expected}".`,
      })
    );
  }

  const expectedHash = (batch.hashSum % ENTRY_HASH_MOD).toString().padStart(10, '0');
  if (hashStr !== expectedHash) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-HASH-001',
        ruleName: 'Batch Entry Hash Reconciliation',
        severity: 'error',
        category: 'Reconciliation',
        line: lineNo,
        column: 11,
        message: `Type 8 Entry Hash "${hashStr}" does not match recalculated last 10 digits "${expectedHash}".`,
        hint: `Update positions 11-20 of Type 8 to "${expectedHash}" (sum of 8-digit Receiving DFI IDs mod 10^10).`,
      })
    );
  }

  const expectedDebit = batch.debitCents.toString().padStart(12, '0');
  if (!/^\d{12}$/.test(debitStr) || BigInt(debitStr) !== batch.debitCents) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-AMT-001',
        ruleName: 'Batch Debit/Credit Amount Reconciliation',
        severity: 'error',
        category: 'Reconciliation',
        line: lineNo,
        column: 21,
        message: `Type 8 Total Debit "${debitStr}" does not match batch debit sum "${expectedDebit}" cents.`,
        hint: `Update positions 21-32 of Type 8 to "${expectedDebit}".`,
      })
    );
  }

  const expectedCredit = batch.creditCents.toString().padStart(12, '0');
  if (!/^\d{12}$/.test(creditStr) || BigInt(creditStr) !== batch.creditCents) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-AMT-001',
        ruleName: 'Batch Debit/Credit Amount Reconciliation',
        severity: 'error',
        category: 'Reconciliation',
        line: lineNo,
        column: 33,
        message: `Type 8 Total Credit "${creditStr}" does not match batch credit sum "${expectedCredit}" cents.`,
        hint: `Update positions 33-44 of Type 8 to "${expectedCredit}".`,
      })
    );
  }
}

function validateFileControl(line, lineNo, totals, totalRecords, findings) {
  const batchCountStr = line.slice(1, 7);
  const blockCountStr = line.slice(7, 13);
  const entryAddendaStr = line.slice(13, 21);
  const hashStr = line.slice(21, 31);
  const debitStr = line.slice(31, 43);
  const creditStr = line.slice(43, 55);

  if (!/^\d{6}$/.test(batchCountStr) || Number(batchCountStr) !== totals.batchCount) {
    const expected = String(totals.batchCount).padStart(6, '0');
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CNT-002',
        ruleName: 'File Control Counts',
        severity: 'error',
        category: 'FileControl',
        line: lineNo,
        column: 2,
        message: `Type 9 Batch Count "${batchCountStr}" does not match actual batch count ${totals.batchCount} (expected "${expected}").`,
        hint: `Update positions 2-7 of Type 9 to "${expected}".`,
      })
    );
  }

  const expectedBlocks = Math.ceil(totalRecords / NACHA_BLOCKING_FACTOR);
  const expectedBlockStr = String(expectedBlocks).padStart(6, '0');
  if (
    !/^\d{6}$/.test(blockCountStr) ||
    (totalRecords % NACHA_BLOCKING_FACTOR === 0
      ? Number(blockCountStr) !== totalRecords / NACHA_BLOCKING_FACTOR
      : Number(blockCountStr) !== expectedBlocks)
  ) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-BLK-001',
        ruleName: 'Blocking Factor 10 Alignment',
        severity: 'error',
        category: 'Blocking',
        line: lineNo,
        column: 8,
        message: `Type 9 Block Count "${blockCountStr}" does not match ${expectedBlocks} block(s) for ${totalRecords} total record(s).`,
        hint: `Update positions 8-13 of Type 9 to "${expectedBlockStr}" and pad records with 94-"9" lines to a multiple of 10.`,
      })
    );
  }

  const totalEntryAddenda = totals.entryCount + totals.addendaCount;
  if (!/^\d{8}$/.test(entryAddendaStr) || Number(entryAddendaStr) !== totalEntryAddenda) {
    const expected = String(totalEntryAddenda).padStart(8, '0');
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CNT-002',
        ruleName: 'File Control Counts',
        severity: 'error',
        category: 'FileControl',
        line: lineNo,
        column: 14,
        message: `Type 9 Entry/Addenda Count "${entryAddendaStr}" does not match actual file total ${totalEntryAddenda} (expected "${expected}").`,
        hint: `Update positions 14-21 of Type 9 to "${expected}".`,
      })
    );
  }

  const expectedFileHash = (totals.hashSum % ENTRY_HASH_MOD).toString().padStart(10, '0');
  if (hashStr !== expectedFileHash) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-HASH-002',
        ruleName: 'File Entry Hash Reconciliation',
        severity: 'error',
        category: 'Reconciliation',
        line: lineNo,
        column: 22,
        message: `Type 9 File Entry Hash "${hashStr}" does not match recalculated last 10 digits "${expectedFileHash}".`,
        hint: `Update positions 22-31 of Type 9 to "${expectedFileHash}".`,
      })
    );
  }

  const expectedDebit = totals.debitCents.toString().padStart(12, '0');
  if (!/^\d{12}$/.test(debitStr) || BigInt(debitStr) !== totals.debitCents) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-AMT-002',
        ruleName: 'File Debit/Credit Amount Reconciliation',
        severity: 'error',
        category: 'Reconciliation',
        line: lineNo,
        column: 32,
        message: `Type 9 Total Debit "${debitStr}" does not match file debit sum "${expectedDebit}" cents.`,
        hint: `Update positions 32-43 of Type 9 to "${expectedDebit}".`,
      })
    );
  }

  const expectedCredit = totals.creditCents.toString().padStart(12, '0');
  if (!/^\d{12}$/.test(creditStr) || BigInt(creditStr) !== totals.creditCents) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-AMT-002',
        ruleName: 'File Debit/Credit Amount Reconciliation',
        severity: 'error',
        category: 'Reconciliation',
        line: lineNo,
        column: 44,
        message: `Type 9 Total Credit "${creditStr}" does not match file credit sum "${expectedCredit}" cents.`,
        hint: `Update positions 44-55 of Type 9 to "${expectedCredit}".`,
      })
    );
  }
}

function checkPendingEntryAddenda(lastEntry, findings) {
  if (lastEntry && lastEntry.addendaIndicator === '1' && lastEntry.addendaSeen === 0) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-004',
        ruleName: 'Addenda Chain Integrity',
        severity: 'error',
        category: 'Addenda',
        line: lastEntry.lineNo,
        column: 79,
        message: `Type 6 record at line ${lastEntry.lineNo} has Addenda Record Indicator "1" but is not followed by any Type 7 Addenda record.`,
        hint: 'Add at least one Type 7 Addenda record immediately after this Type 6 entry, or set position 79 to "0".',
      })
    );
  }
}

/**
 * Lint a raw NACHA ACH Buffer, Uint8Array, or string.
 * @param {Buffer|Uint8Array|string} input
 * @returns {{ findings: Array<object>, meta: object }}
 */
export function lintNachaBuffer(input) {
  const raw = decodeRawInput(input);
  const findings = [];
  const { records, delimiter, streamLengthError } = splitNachaRecords(raw);

  if (records.length === 0) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-001',
        ruleName: 'File Header Structure',
        severity: 'error',
        category: 'FileHeader',
        line: 1,
        column: 1,
        message: 'Empty NACHA file: missing Type 1 File Header and required record chain.',
        hint: 'Provide a valid 94-character fixed-width NACHA ACH file starting with a Type 1 record.',
      })
    );
    return {
      findings,
      meta: {
        delimiter,
        totalRecords: 0,
        batches: 0,
        entries: 0,
        addenda: 0,
        paddingRecords: 0,
        totalDebitCents: '0',
        totalCreditCents: '0',
        entryHash: '0000000000',
      },
    };
  }

  if (streamLengthError) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-LEN-001',
        ruleName: '94-Character Fixed Record Length',
        severity: 'error',
        category: 'Framing',
        line: 1,
        column: 1,
        message: `Continuous NACHA stream has length ${raw.length}, which is not a multiple of ${NACHA_RECORD_LENGTH} characters.`,
        hint: 'Ensure every NACHA record is strictly 94 ASCII characters (either newline-delimited or an exact multiple of 94 bytes).',
      })
    );
    checkRecordCharset(raw, 1, findings);
    return {
      findings,
      meta: {
        delimiter,
        totalRecords: 0,
        batches: 0,
        entries: 0,
        addenda: 0,
        paddingRecords: 0,
        totalDebitCents: '0',
        totalCreditCents: '0',
        entryHash: '0000000000',
      },
    };
  }

  let fileHeaderSeen = false;
  let fileCreationDateNum = null;
  let fileControlLine = null;
  let fileControlRecord = null;
  let currentBatch = null;
  let lastEntry = null;
  let prevRecordType = null;
  let paddingRecords = 0;

  const totals = {
    batchCount: 0,
    entryCount: 0,
    addendaCount: 0,
    hashSum: 0n,
    debitCents: 0n,
    creditCents: 0n,
  };

  for (let i = 0; i < records.length; i++) {
    const line = records[i];
    const lineNo = i + 1;
    const isExactLen = line.length === NACHA_RECORD_LENGTH;

    if (!isExactLen) {
      findings.push(
        makeFinding({
          ruleId: 'NACHA-LEN-001',
          ruleName: '94-Character Fixed Record Length',
          severity: 'error',
          category: 'Framing',
          line: lineNo,
          column: Math.min(line.length + 1, NACHA_RECORD_LENGTH + 1),
          message: `Record length is ${line.length} character(s); NACHA requires strictly ${NACHA_RECORD_LENGTH} characters.`,
          hint: 'Pad or trim this record so it is exactly 94 ASCII characters wide.',
        })
      );
    }

    checkRecordCharset(line, lineNo, findings);

    const recType = line[0] || '';

    // Records following Type 9 File Control must strictly be 94-"9" blocking-factor fill lines
    if (fileControlLine !== null) {
      paddingRecords++;
      if (line !== FILL_RECORD) {
        findings.push(
          makeFinding({
            ruleId: 'NACHA-BLK-002',
            ruleName: 'Blocking Factor 9-Fill Padding Integrity',
            severity: 'error',
            category: 'Blocking',
            line: lineNo,
            column: 1,
            message: `Invalid padding record after Type 9 File Control: expected 94 "9" characters.`,
            hint: 'Every blocking-factor fill line after Type 9 must consist strictly of 94 "9" digits.',
          })
        );
      }
      prevRecordType = '9-fill';
      continue;
    }

    if (lineNo === 1 && recType !== '1') {
      findings.push(
        makeFinding({
          ruleId: 'NACHA-CHAIN-001',
          ruleName: 'File Header Structure',
          severity: 'error',
          category: 'FileHeader',
          line: 1,
          column: 1,
          message: `First record must be Type 1 File Header, found record type "${recType || '<empty>'}".`,
          hint: 'Start the NACHA file with a valid 94-character Type 1 File Header record.',
        })
      );
    }

    if (recType === '1') {
      if (fileHeaderSeen) {
        findings.push(
          makeFinding({
            ruleId: 'NACHA-CHAIN-001',
            ruleName: 'File Header Structure',
            severity: 'error',
            category: 'FileHeader',
            line: lineNo,
            column: 1,
            message: 'Duplicate Type 1 File Header record; only one Type 1 record is allowed per file.',
            hint: 'Remove duplicate Type 1 File Header records.',
          })
        );
      } else {
        fileHeaderSeen = true;
        if (lineNo !== 1) {
          findings.push(
            makeFinding({
              ruleId: 'NACHA-CHAIN-001',
              ruleName: 'File Header Structure',
              severity: 'error',
              category: 'FileHeader',
              line: lineNo,
              column: 1,
              message: `Type 1 File Header must appear on line 1, found on line ${lineNo}.`,
              hint: 'Move the Type 1 File Header to line 1.',
            })
          );
        }
      }
      if (isExactLen) {
        validateFileHeader(line, lineNo, findings);
      }
      if (fileCreationDateNum === null && line.length >= 29) {
        fileCreationDateNum = nachaDateToYyyymmdd(parseNachaDate(line.slice(23, 29)));
      }
      prevRecordType = '1';
      continue;
    }

    if (recType === '5') {
      checkPendingEntryAddenda(lastEntry, findings);
      lastEntry = null;

      if (!fileHeaderSeen) {
        findings.push(
          makeFinding({
            ruleId: 'NACHA-CHAIN-002',
            ruleName: 'Batch Header Structure',
            severity: 'error',
            category: 'BatchHeader',
            line: lineNo,
            column: 1,
            message: 'Type 5 Batch Header appears before any Type 1 File Header.',
            hint: 'Place a Type 1 File Header on line 1 before Type 5 Batch Header records.',
          })
        );
      }
      if (currentBatch !== null) {
        findings.push(
          makeFinding({
            ruleId: 'NACHA-CHAIN-002',
            ruleName: 'Batch Header Structure',
            severity: 'error',
            category: 'BatchHeader',
            line: lineNo,
            column: 1,
            message: `Type 5 Batch Header opened while previous batch (line ${currentBatch.headerLine}) was not closed by a Type 8 Batch Control.`,
            hint: 'Close each Type 5 batch with a matching Type 8 Batch Control record before starting a new batch.',
          })
        );
        finalizeBatch2026Checks(currentBatch, fileCreationDateNum, findings);
      }

      totals.batchCount++;
      currentBatch = isExactLen
        ? validateBatchHeader(line, lineNo, findings)
        : {
            headerLine: lineNo,
            serviceClassCode: line.slice(1, 4),
            secCode: line.slice(50, 53),
            entryDescription: line.slice(53, 63),
            effectiveDateNum: nachaDateToYyyymmdd(parseNachaDate(line.slice(69, 75))),
            batchNumber: line.slice(87, 94),
            entryAddendaCount: 0,
            entryCount: 0,
            addendaCount: 0,
            hashSum: 0n,
            debitCents: 0n,
            creditCents: 0n,
            hasDebitTx: false,
            hasCreditTx: false,
          };
      prevRecordType = '5';
      continue;
    }

    if (recType === '6') {
      checkPendingEntryAddenda(lastEntry, findings);
      lastEntry = null;

      if (currentBatch === null) {
        findings.push(
          makeFinding({
            ruleId: 'NACHA-CHAIN-003',
            ruleName: 'Entry Detail Structure',
            severity: 'error',
            category: 'EntryDetail',
            line: lineNo,
            column: 1,
            message: 'Type 6 Entry Detail appears outside an open Type 5 Batch Header.',
            hint: 'Place Type 6 Entry Detail records between Type 5 Batch Header and Type 8 Batch Control.',
          })
        );
      }

      totals.entryCount++;
      if (isExactLen) {
        const entryInfo = validateEntryDetail(line, lineNo, currentBatch, findings);
        totals.hashSum += entryInfo.rdfiVal;
        totals.debitCents += entryInfo.debitCents;
        totals.creditCents += entryInfo.creditCents;
        lastEntry = entryInfo;
      } else if (currentBatch) {
        currentBatch.entryCount++;
        currentBatch.entryAddendaCount++;
      }
      prevRecordType = '6';
      continue;
    }

    if (recType === '7') {
      if (
        currentBatch === null ||
        lastEntry === null ||
        (prevRecordType !== '6' && prevRecordType !== '7')
      ) {
        findings.push(
          makeFinding({
            ruleId: 'NACHA-CHAIN-004',
            ruleName: 'Addenda Chain Integrity',
            severity: 'error',
            category: 'Addenda',
            line: lineNo,
            column: 1,
            message: 'Orphan Type 7 Addenda record: must immediately follow a Type 6 Entry Detail or preceding Type 7 Addenda.',
            hint: 'Attach Type 7 Addenda records directly after a Type 6 record whose Addenda Indicator (pos 79) is "1".',
          })
        );
      } else if (lastEntry.addendaIndicator !== '1') {
        findings.push(
          makeFinding({
            ruleId: 'NACHA-CHAIN-004',
            ruleName: 'Addenda Chain Integrity',
            severity: 'error',
            category: 'Addenda',
            line: lineNo,
            column: 1,
            message: `Type 7 Addenda follows Type 6 (line ${lastEntry.lineNo}) whose Addenda Record Indicator is "${lastEntry.addendaIndicator}" instead of "1".`,
            hint: `Set position 79 of Type 6 (line ${lastEntry.lineNo}) to "1" or remove the stray Type 7 record.`,
          })
        );
      } else {
        lastEntry.addendaSeen++;
      }

      totals.addendaCount++;
      if (currentBatch) {
        currentBatch.addendaCount++;
        currentBatch.entryAddendaCount++;
      }
      prevRecordType = '7';
      continue;
    }

    if (recType === '8') {
      checkPendingEntryAddenda(lastEntry, findings);
      lastEntry = null;

      if (currentBatch === null) {
        findings.push(
          makeFinding({
            ruleId: 'NACHA-CHAIN-005',
            ruleName: 'Batch & File Control Chain Integrity',
            severity: 'error',
            category: 'BatchControl',
            line: lineNo,
            column: 1,
            message: 'Orphan Type 8 Batch Control record without an open Type 5 Batch Header.',
            hint: 'Ensure each Type 8 Batch Control closes a preceding Type 5 Batch Header.',
          })
        );
      } else {
        if (currentBatch.entryCount === 0) {
          findings.push(
            makeFinding({
              ruleId: 'NACHA-CHAIN-005',
              ruleName: 'Non-Empty Batch Requirement',
              severity: 'error',
              category: 'BatchControl',
              line: lineNo,
              column: 1,
              message: `Batch "${currentBatch.batchNumber}" (opened on line ${currentBatch.headerLine}) closed by Type 8 with 0 Type 6 Entry Detail records.`,
              hint: 'NACHA batches must contain at least one Type 6 Entry Detail record; remove empty batches.',
            })
          );
        }
        if (isExactLen) {
          validateBatchControl(line, lineNo, currentBatch, findings);
        }
        finalizeBatch2026Checks(currentBatch, fileCreationDateNum, findings);
        currentBatch = null;
      }
      prevRecordType = '8';
      continue;
    }

    if (recType === '9') {
      checkPendingEntryAddenda(lastEntry, findings);
      lastEntry = null;

      if (line === FILL_RECORD) {
        findings.push(
          makeFinding({
            ruleId: 'NACHA-CHAIN-005',
            ruleName: 'Batch & File Control Chain Integrity',
            severity: 'error',
            category: 'FileControl',
            line: lineNo,
            column: 1,
            message: 'Blocking-factor 9-fill padding record encountered before a Type 9 File Control record.',
            hint: 'Insert a valid Type 9 File Control record before 9-fill padding lines.',
          })
        );
        paddingRecords++;
        prevRecordType = '9-fill';
        continue;
      }

      if (currentBatch !== null) {
        findings.push(
          makeFinding({
            ruleId: 'NACHA-CHAIN-005',
            ruleName: 'Batch & File Control Chain Integrity',
            severity: 'error',
            category: 'FileControl',
            line: lineNo,
            column: 1,
            message: `Type 9 File Control encountered while batch opened on line ${currentBatch.headerLine} has no closing Type 8 Batch Control.`,
            hint: 'Insert a Type 8 Batch Control record before Type 9 File Control.',
          })
        );
        finalizeBatch2026Checks(currentBatch, fileCreationDateNum, findings);
        currentBatch = null;
      }

      fileControlLine = lineNo;
      fileControlRecord = isExactLen ? line : null;
      prevRecordType = '9';
      continue;
    }

    // Unrecognized record type code
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-005',
        ruleName: 'Batch & File Control Chain Integrity',
        severity: 'error',
        category: 'Framing',
        line: lineNo,
        column: 1,
        message: `Unrecognized NACHA Record Type Code "${recType || '<empty>'}" at column 1; expected 1, 5, 6, 7, 8, or 9.`,
        hint: 'Ensure each NACHA record starts with a valid Record Type Code (1, 5, 6, 7, 8, or 9).',
      })
    );
    prevRecordType = recType;
  }

  // End-of-file chain closure checks
  checkPendingEntryAddenda(lastEntry, findings);

  if (currentBatch !== null) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-005',
        ruleName: 'Batch & File Control Chain Integrity',
        severity: 'error',
        category: 'BatchControl',
        line: records.length,
        column: 1,
        message: `Unclosed Type 5 batch (opened on line ${currentBatch.headerLine}): missing Type 8 Batch Control record.`,
        hint: 'Add a Type 8 Batch Control record to close the batch.',
      })
    );
    finalizeBatch2026Checks(currentBatch, fileCreationDateNum, findings);
  }

  if (totals.batchCount === 0) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-002',
        ruleName: 'Batch Header Structure',
        severity: 'error',
        category: 'BatchHeader',
        line: records.length,
        column: 1,
        message: 'NACHA file contains no Type 5 Batch Header records.',
        hint: 'Include at least one Type 5 / Type 6 / Type 8 batch in the file.',
      })
    );
  }

  if (fileControlLine === null) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-CHAIN-005',
        ruleName: 'Batch & File Control Chain Integrity',
        severity: 'error',
        category: 'FileControl',
        line: records.length,
        column: 1,
        message: 'Missing Type 9 File Control record at end of file.',
        hint: 'Append a Type 9 File Control record (and 0-9 lines of 94 "9" characters to reach a multiple of 10 records).',
      })
    );
  } else if (fileControlRecord !== null) {
    validateFileControl(fileControlRecord, fileControlLine, totals, records.length, findings);
  }

  // Blocking Factor 10 alignment checks
  if (records.length % NACHA_BLOCKING_FACTOR !== 0) {
    const needed = NACHA_BLOCKING_FACTOR - (records.length % NACHA_BLOCKING_FACTOR);
    findings.push(
      makeFinding({
        ruleId: 'NACHA-BLK-001',
        ruleName: 'Blocking Factor 10 Alignment',
        severity: 'error',
        category: 'Blocking',
        line: records.length,
        column: 1,
        message: `Total record count (${records.length}) is not a multiple of Blocking Factor 10.`,
        hint: `Append ${needed} padding record(s) of 94 "9" characters after Type 9 File Control.`,
      })
    );
  }

  if (paddingRecords >= NACHA_BLOCKING_FACTOR) {
    findings.push(
      makeFinding({
        ruleId: 'NACHA-BLK-001',
        ruleName: 'Blocking Factor 10 Alignment',
        severity: 'error',
        category: 'Blocking',
        line: records.length,
        column: 1,
        message: `Too many blocking-factor padding records (${paddingRecords}); at most 9 fill lines are allowed after Type 9.`,
        hint: 'Remove redundant full-block 9-fill lines so only 0-9 padding lines follow Type 9.',
      })
    );
  }

  return {
    findings,
    meta: {
      delimiter,
      totalRecords: records.length,
      batches: totals.batchCount,
      entries: totals.entryCount,
      addenda: totals.addendaCount,
      paddingRecords,
      totalDebitCents: totals.debitCents.toString(),
      totalCreditCents: totals.creditCents.toString(),
      entryHash: (totals.hashSum % ENTRY_HASH_MOD).toString().padStart(10, '0'),
    },
  };
}
