/**
 * US IRS IRIS 1099-NEC / 1099-MISC / 1099-K CSV & SSA EFW2 512-char fixed-width W-2
 * compliance rules (TY2026 OBBBA thresholds & exact BigInt cent arithmetic).
 * Zero external dependencies.
 */

import { parseDecimal, formatDecimal } from '../shared/decimal.mjs';

export const VALID_FORM_TYPES = new Set(['1099-NEC', '1099-MISC', '1099-K']);

export const INVALID_EIN_PREFIXES = new Set([
  '00', '07', '08', '09', '17', '18', '19', '28', '29',
  '49', '69', '70', '78', '79', '89', '96', '97',
]);

export const KNOWN_FAKE_SSNS = new Set(['123456789', '987654321', '078051120']);

export const US_STATE_CODES = new Set([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL',
  'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME',
  'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH',
  'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI',
  'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI',
  'WY', 'AS', 'FM', 'GU', 'MH', 'MP', 'PR', 'PW', 'VI', 'AA',
  'AE', 'AP',
]);

export const OBBBA_1099_THRESHOLD_CENTS = 200000n; // $2,000.00
export const OBBBA_1099K_AMOUNT_CENTS = 2000000n; // $20,000.00
export const OBBBA_1099K_TXN_THRESHOLD = 200;
export const OASDI_2026_LIMIT_CENTS = 18450000n; // $184,500.00
export const EFW2_RECORD_LENGTH = 512;

const MONTH_KEYS = [
  'jan', 'feb', 'mar', 'apr', 'may', 'jun',
  'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
];

const MONTH_ALIASES = new Map([
  ['jan', 'jan'], ['january', 'jan'],
  ['feb', 'feb'], ['february', 'feb'],
  ['mar', 'mar'], ['march', 'mar'],
  ['apr', 'apr'], ['april', 'apr'],
  ['may', 'may'],
  ['jun', 'jun'], ['june', 'jun'],
  ['jul', 'jul'], ['july', 'jul'],
  ['aug', 'aug'], ['august', 'aug'],
  ['sep', 'sep'], ['sept', 'sep'], ['september', 'sep'],
  ['oct', 'oct'], ['october', 'oct'],
  ['nov', 'nov'], ['november', 'nov'],
  ['dec', 'dec'], ['december', 'dec'],
]);

const HEADER_ALIASES = new Map([
  ['form_type', 'form_type'],
  ['formtype', 'form_type'],
  ['form', 'form_type'],
  ['tax_year', 'tax_year'],
  ['taxyear', 'tax_year'],
  ['year', 'tax_year'],
  ['payer_tin', 'payer_tin'],
  ['payertin', 'payer_tin'],
  ['payer_ein', 'payer_tin'],
  ['payer_name', 'payer_name'],
  ['payername', 'payer_name'],
  ['recipient_tin', 'recipient_tin'],
  ['recipienttin', 'recipient_tin'],
  ['payee_tin', 'recipient_tin'],
  ['recipient_tin_type', 'recipient_tin_type'],
  ['recipienttintype', 'recipient_tin_type'],
  ['tin_type', 'recipient_tin_type'],
  ['recipient_name', 'recipient_name'],
  ['recipientname', 'recipient_name'],
  ['payee_name', 'recipient_name'],
  ['recipient_state', 'recipient_state'],
  ['recipientstate', 'recipient_state'],
  ['state', 'recipient_state'],
  ['recipient_zip', 'recipient_zip'],
  ['recipientzip', 'recipient_zip'],
  ['recipient_zip_code', 'recipient_zip'],
  ['zip', 'recipient_zip'],
  ['zip_code', 'recipient_zip'],
  ['amount', 'amount'],
  ['box_1', 'amount'],
  ['box1', 'amount'],
  ['nonemployee_compensation', 'amount'],
  ['gross_amount', 'amount'],
  ['federal_tax_withheld', 'federal_tax_withheld'],
  ['federaltaxwithheld', 'federal_tax_withheld'],
  ['fed_tax_withheld', 'federal_tax_withheld'],
  ['box_4', 'federal_tax_withheld'],
  ['box4', 'federal_tax_withheld'],
  ['num_transactions', 'num_transactions'],
  ['number_of_transactions', 'num_transactions'],
  ['transaction_count', 'num_transactions'],
  ['transactions', 'num_transactions'],
  ['payment_type', 'payment_type'],
  ['paymenttype', 'payment_type'],
  ['payment_channel', 'payment_type'],
  ['transaction_type', 'transaction_type'],
  ['transactiontype', 'transaction_type'],
  ['filer_type', 'filer_type'],
  ['filertype', 'filer_type'],
  ['pse_type', 'filer_type'],
]);

const VALID_TIN_TYPES = new Set(['SSN', 'EIN', 'ITIN']);
const PAYMENT_CARD_VALUES = new Set([
  'payment_card',
  'paymentcard',
  'card',
  'pse_card',
  'psecard',
  'credit_card',
  'debit_card',
  'payment_card_transaction',
  'payment_card_transactions',
]);

function isAllSameDigit(digits) {
  return /^(\d)\1{8}$/.test(digits);
}

function isValidItinGroup(groupNum) {
  return (
    (groupNum >= 50 && groupNum <= 65) ||
    (groupNum >= 70 && groupNum <= 88) ||
    (groupNum >= 90 && groupNum <= 92) ||
    (groupNum >= 94 && groupNum <= 99)
  );
}

function checkSsnDigits(digits, allowItin) {
  if (isAllSameDigit(digits)) {
    return 'All-identical digits are invalid for SSN/ITIN';
  }
  if (KNOWN_FAKE_SSNS.has(digits)) {
    return `Known test/placeholder SSN "${digits}" is prohibited`;
  }
  const area = Number(digits.slice(0, 3));
  const group = Number(digits.slice(3, 5));
  const serial = digits.slice(5, 9);

  if (allowItin) {
    if (area < 900 || area > 999) {
      return `ITIN must begin with 900-999 (got "${digits.slice(0, 3)}")`;
    }
    if (!isValidItinGroup(group)) {
      return `ITIN digits 4-5 ("${digits.slice(3, 5)}") are outside valid IRS ITIN ranges (50-65, 70-88, 90-92, 94-99)`;
    }
    if (serial === '0000') {
      return 'ITIN serial number (last 4 digits) cannot be 0000';
    }
    return null;
  }

  if (area === 0 || area === 666 || area >= 900) {
    return `SSN area number "${digits.slice(0, 3)}" is invalid (000, 666, and 900-999 are prohibited)`;
  }
  if (group === 0) {
    return 'SSN group number (digits 4-5) cannot be 00';
  }
  if (serial === '0000') {
    return 'SSN serial number (last 4 digits) cannot be 0000';
  }
  return null;
}

function checkEinDigits(digits) {
  if (isAllSameDigit(digits)) {
    return 'All-identical digits are invalid for EIN';
  }
  if (digits === '123456789') {
    return 'Known placeholder EIN "123456789" is prohibited';
  }
  const prefix = digits.slice(0, 2);
  if (INVALID_EIN_PREFIXES.has(prefix)) {
    return `EIN prefix "${prefix}" is not an IRS-issued campus prefix`;
  }
  return null;
}

/**
 * Validate a US Taxpayer Identification Number (SSN, EIN, or ITIN).
 * @param {string|null|undefined} raw
 * @param {'SSN'|'EIN'|'ITIN'|string|null|undefined} [type]
 * @returns {{ valid: boolean, digits: string, inferredType: string, ruleId: string|null, reason: string|null }}
 */
export function validateTin(raw, type) {
  const str = raw === null || raw === undefined ? '' : String(raw).trim();
  const digits = str.replace(/[-\s]/g, '');
  const explicitRaw = type === null || type === undefined ? '' : String(type).trim();
  const explicit = explicitRaw.toUpperCase();

  if (explicit && !VALID_TIN_TYPES.has(explicit)) {
    return {
      valid: false,
      digits,
      inferredType: explicit,
      ruleId: 'IRIS-TIN-003',
      reason: `Invalid recipient_tin_type "${explicitRaw}". Expected SSN, EIN, or ITIN`,
    };
  }

  if (!/^\d{9}$/.test(digits)) {
    return {
      valid: false,
      digits,
      inferredType: explicit || 'UNKNOWN',
      ruleId: 'IRIS-TIN-001',
      reason: `TIN "${str}" must contain exactly 9 numeric digits after stripping hyphens and spaces`,
    };
  }

  let resolvedType = explicit;
  if (!resolvedType) {
    if (/^\d{2}-\d{7}$/.test(str)) {
      resolvedType = 'EIN';
    } else if (/^\d{3}-\d{2}-\d{4}$/.test(str)) {
      resolvedType = 'SSN';
    } else {
      resolvedType = 'ANY';
    }
  }

  if (resolvedType === 'SSN') {
    const err = checkSsnDigits(digits, false);
    return err
      ? { valid: false, digits, inferredType: 'SSN', ruleId: 'IRIS-TIN-002', reason: err }
      : { valid: true, digits, inferredType: 'SSN', ruleId: null, reason: null };
  }

  if (resolvedType === 'ITIN') {
    const err = checkSsnDigits(digits, true);
    return err
      ? { valid: false, digits, inferredType: 'ITIN', ruleId: 'IRIS-TIN-002', reason: err }
      : { valid: true, digits, inferredType: 'ITIN', ruleId: null, reason: null };
  }

  if (resolvedType === 'EIN') {
    const err = checkEinDigits(digits);
    return err
      ? { valid: false, digits, inferredType: 'EIN', ruleId: 'IRIS-TIN-002', reason: err }
      : { valid: true, digits, inferredType: 'EIN', ruleId: null, reason: null };
  }

  // Unformatted 9-digit TIN without explicit type: reject common fake TINs and require valid EIN or SSN
  if (isAllSameDigit(digits) || KNOWN_FAKE_SSNS.has(digits)) {
    return {
      valid: false,
      digits,
      inferredType: 'ANY',
      ruleId: 'IRIS-TIN-002',
      reason: `TIN "${digits}" matches a known fake/placeholder pattern`,
    };
  }

  const ssnErr = checkSsnDigits(digits, false);
  const einErr = checkEinDigits(digits);
  if (!ssnErr || !einErr) {
    return {
      valid: true,
      digits,
      inferredType: !ssnErr ? 'SSN' : 'EIN',
      ruleId: null,
      reason: null,
    };
  }

  return {
    valid: false,
    digits,
    inferredType: 'ANY',
    ruleId: 'IRIS-TIN-002',
    reason: `TIN "${digits}" is neither a valid SSN (${ssnErr}) nor a valid EIN (${einErr})`,
  };
}

/**
 * Format exact integer cents (BigInt) as USD string (e.g., 200000n -> "$2000.00").
 * @param {bigint} cents
 */
export function formatUsdCents(cents) {
  return `$${formatDecimal(cents * 100n, 2)}`;
}

/**
 * Parse a non-negative USD amount string with at most 2 decimal places into exact BigInt cents.
 * @param {string|null|undefined} raw
 * @param {{ allowEmpty?: boolean }} [opts]
 * @returns {{ ok: boolean, cents: bigint|null, empty?: boolean, reason?: string }}
 */
export function parseUsdCents(raw, opts = {}) {
  const { allowEmpty = false } = opts;
  const trimmed = raw === null || raw === undefined ? '' : String(raw).trim();
  if (!trimmed) {
    return allowEmpty
      ? { ok: true, cents: 0n, empty: true }
      : { ok: false, cents: null, reason: 'Amount is empty' };
  }

  // Reject negative signs or accounting parentheses immediately
  if (trimmed.startsWith('-') || (trimmed.startsWith('(') && trimmed.endsWith(')'))) {
    return { ok: false, cents: null, reason: `Negative amount "${trimmed}" is not permitted` };
  }

  const cleaned = trimmed.replace(/^\$/, '').trim();
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/.test(cleaned)) {
    return {
      ok: false,
      cents: null,
      reason: `Invalid monetary amount "${trimmed}" (must be non-negative with at most 2 decimal places)`,
    };
  }

  const normalized = cleaned.replace(/,/g, '');
  const scaled4 = parseDecimal(normalized, { decimalSep: '.' });
  if (scaled4 === null || scaled4 < 0n || scaled4 % 100n !== 0n) {
    return { ok: false, cents: null, reason: `Invalid monetary amount "${trimmed}"` };
  }
  return { ok: true, cents: scaled4 / 100n, empty: false };
}

/**
 * RFC-4180 CSV parser with UTF-8 BOM stripping and exact 1-based line tracking per record.
 * @param {string} rawText
 * @returns {{ rows: Array<{ line: number, fields: string[] }>, errors: Array<{ line: number, message: string }> }}
 */
export function parseCsvRfc4180(rawText) {
  const text = rawText.startsWith('\uFEFF') ? rawText.slice(1) : rawText;
  const rows = [];
  const errors = [];
  let fields = [];
  let field = '';
  let inQuotes = false;
  let justClosedQuote = false;
  let quoteErrorReported = false;
  let fieldStart = true;
  let line = 1;
  let rowStartLine = 1;
  let sawAnyCharInRow = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          justClosedQuote = true;
          quoteErrorReported = false;
        }
      } else {
        if (ch === '\r') {
          if (text[i + 1] === '\n') i++;
          line++;
          field += '\n';
        } else if (ch === '\n') {
          line++;
          field += '\n';
        } else {
          field += ch;
        }
      }
      continue;
    }

    if (justClosedQuote) {
      if (ch === ',') {
        fields.push(field);
        field = '';
        fieldStart = true;
        justClosedQuote = false;
        quoteErrorReported = false;
        sawAnyCharInRow = true;
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        fields.push(field);
        rows.push({ line: rowStartLine, fields });
        fields = [];
        field = '';
        fieldStart = true;
        justClosedQuote = false;
        quoteErrorReported = false;
        sawAnyCharInRow = false;
        line++;
        rowStartLine = line;
        continue;
      }
      if (!quoteErrorReported) {
        errors.push({
          line: rowStartLine,
          message: `Unexpected character "${ch}" after closing quote in CSV field`,
        });
        quoteErrorReported = true;
      }
      field += ch;
      sawAnyCharInRow = true;
      continue;
    }

    if (fieldStart && ch === '"') {
      inQuotes = true;
      fieldStart = false;
      sawAnyCharInRow = true;
      continue;
    }

    if (!fieldStart && ch === '"') {
      if (!quoteErrorReported) {
        errors.push({
          line: rowStartLine,
          message: 'Unexpected quote character inside unquoted CSV field',
        });
        quoteErrorReported = true;
      }
      field += ch;
      sawAnyCharInRow = true;
      continue;
    }

    if (ch === ',') {
      fields.push(field);
      field = '';
      fieldStart = true;
      quoteErrorReported = false;
      sawAnyCharInRow = true;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (sawAnyCharInRow || fields.length > 0 || field.length > 0) {
        fields.push(field);
        rows.push({ line: rowStartLine, fields });
      }
      fields = [];
      field = '';
      fieldStart = true;
      quoteErrorReported = false;
      sawAnyCharInRow = false;
      line++;
      rowStartLine = line;
      continue;
    }

    field += ch;
    fieldStart = false;
    sawAnyCharInRow = true;
  }

  if (inQuotes) {
    errors.push({ line: rowStartLine, message: 'Unterminated quoted CSV field' });
  }

  if (sawAnyCharInRow || fields.length > 0 || field.length > 0) {
    fields.push(field);
    rows.push({ line: rowStartLine, fields });
  }

  return { rows, errors };
}

function normalizeHeaderName(rawHeader) {
  const key = String(rawHeader || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (HEADER_ALIASES.has(key)) return HEADER_ALIASES.get(key);
  if (MONTH_ALIASES.has(key)) return MONTH_ALIASES.get(key);
  return key;
}

function pushFinding(findings, { ruleId, ruleName, severity, line, column, message, hint, category }) {
  findings.push({
    ruleId,
    ruleName,
    severity,
    line: line || 1,
    column: column || 1,
    message,
    hint,
    category,
  });
}

function validateIrisRow(rowObj, headerMap, line, findings) {
  const get = (canonical) => {
    const idx = headerMap.get(canonical);
    return idx === undefined ? '' : (rowObj[idx] ?? '').trim();
  };
  const hasCol = (canonical) => headerMap.has(canonical);

  // 1. form_type
  const rawForm = get('form_type').toUpperCase();
  const formValid = VALID_FORM_TYPES.has(rawForm);
  if (!formValid) {
    pushFinding(findings, {
      ruleId: 'IRIS-FORM-001',
      ruleName: 'Valid IRS 1099 Form Type',
      severity: 'error',
      line,
      message: `Invalid or missing form_type "${rawForm || '(empty)'}". Expected one of: 1099-NEC, 1099-MISC, 1099-K.`,
      hint: 'Set form_type to 1099-NEC, 1099-MISC, or 1099-K.',
      category: 'IRS-IRIS-1099',
    });
  }

  // 2. tax_year
  const rawYear = get('tax_year');
  let taxYear = null;
  if (!/^\d{4}$/.test(rawYear) || Number(rawYear) < 1990 || Number(rawYear) > 2099) {
    pushFinding(findings, {
      ruleId: 'IRIS-FORM-002',
      ruleName: 'Valid 4-Digit Tax Year',
      severity: 'error',
      line,
      message: `Invalid or missing tax_year "${rawYear || '(empty)'}". Expected a 4-digit tax year (e.g., 2026).`,
      hint: 'Provide a valid 4-digit tax year in tax_year.',
      category: 'IRS-IRIS-1099',
    });
  } else {
    taxYear = Number(rawYear);
  }

  // 3. payer_tin (always EIN)
  const payerTinRes = validateTin(get('payer_tin'), 'EIN');
  if (!payerTinRes.valid) {
    pushFinding(findings, {
      ruleId: payerTinRes.ruleId,
      ruleName: 'Valid Payer EIN',
      severity: 'error',
      line,
      message: `Invalid payer_tin: ${payerTinRes.reason}.`,
      hint: 'Provide a valid 9-digit IRS-issued Payer EIN (XX-XXXXXXX).',
      category: 'IRS-IRIS-1099',
    });
  }

  // Optional payer_name non-empty check when column is present
  if (hasCol('payer_name') && !get('payer_name')) {
    pushFinding(findings, {
      ruleId: 'IRIS-FORM-003',
      ruleName: 'Non-Empty Payer Name',
      severity: 'error',
      line,
      message: 'payer_name is empty.',
      hint: 'Provide the legal payer business or individual name.',
      category: 'IRS-IRIS-1099',
    });
  }

  // 4. recipient_tin (SSN / EIN / ITIN)
  const recipientTinType = get('recipient_tin_type');
  const recipientTinRes = validateTin(get('recipient_tin'), recipientTinType || undefined);
  if (!recipientTinRes.valid) {
    pushFinding(findings, {
      ruleId: recipientTinRes.ruleId,
      ruleName: 'Valid Recipient TIN',
      severity: 'error',
      line,
      message: `Invalid recipient_tin: ${recipientTinRes.reason}.`,
      hint: 'Verify recipient W-9 SSN, EIN, or ITIN (set recipient_tin_type=ITIN for 9xx ITINs).',
      category: 'IRS-IRIS-1099',
    });
  }

  // 5. recipient_name
  if (!get('recipient_name')) {
    pushFinding(findings, {
      ruleId: 'IRIS-FORM-004',
      ruleName: 'Non-Empty Recipient Name',
      severity: 'error',
      line,
      message: 'recipient_name is required and cannot be empty.',
      hint: 'Provide the legal recipient name matching IRS TIN records.',
      category: 'IRS-IRIS-1099',
    });
  }

  // 6. recipient_state
  const state = get('recipient_state').toUpperCase();
  if (!US_STATE_CODES.has(state)) {
    pushFinding(findings, {
      ruleId: 'IRIS-ADDR-001',
      ruleName: 'Valid US State or Territory Code',
      severity: 'error',
      line,
      message: `Invalid or missing recipient_state "${state || '(empty)'}".`,
      hint: 'Use a valid 2-letter USPS/IRS state, DC, or US territory abbreviation (e.g., CA, NY, TX).',
      category: 'IRS-IRIS-1099',
    });
  }

  // 7. recipient_zip
  const zip = get('recipient_zip');
  if (!/^\d{5}(?:-\d{4})?$/.test(zip)) {
    pushFinding(findings, {
      ruleId: 'IRIS-ADDR-002',
      ruleName: 'Valid US ZIP Code',
      severity: 'error',
      line,
      message: `Invalid or missing recipient_zip "${zip || '(empty)'}". Expected 5-digit or ZIP+4 (XXXXX or XXXXX-XXXX).`,
      hint: 'Format recipient_zip as 5 digits (e.g., 94105) or ZIP+4 (e.g., 94105-1234).',
      category: 'IRS-IRIS-1099',
    });
  }

  // 8. Monetary amounts (exact BigInt cents)
  const amountRes = parseUsdCents(get('amount'), { allowEmpty: false });
  if (!amountRes.ok) {
    pushFinding(findings, {
      ruleId: 'IRIS-AMT-001',
      ruleName: 'Valid Non-Negative Monetary Amount',
      severity: 'error',
      line,
      message: `Invalid primary amount: ${amountRes.reason}.`,
      hint: 'Provide a non-negative amount with up to 2 decimal places (e.g., 2500.00).',
      category: 'IRS-IRIS-1099',
    });
  }

  const withheldRes = parseUsdCents(get('federal_tax_withheld'), { allowEmpty: true });
  if (!withheldRes.ok) {
    pushFinding(findings, {
      ruleId: 'IRIS-AMT-001',
      ruleName: 'Valid Non-Negative Monetary Amount',
      severity: 'error',
      line,
      message: `Invalid federal_tax_withheld: ${withheldRes.reason}.`,
      hint: 'Provide a non-negative federal tax withheld amount with up to 2 decimal places.',
      category: 'IRS-IRIS-1099',
    });
  }

  if (amountRes.ok && withheldRes.ok && withheldRes.cents > amountRes.cents) {
    pushFinding(findings, {
      ruleId: 'IRIS-AMT-002',
      ruleName: 'Federal Tax Withheld Cannot Exceed Gross Amount',
      severity: 'error',
      line,
      message: `federal_tax_withheld (${formatUsdCents(withheldRes.cents)}) exceeds reported amount (${formatUsdCents(amountRes.cents)}).`,
      hint: 'Verify backup withholding (Box 4) does not exceed the reported payment amount.',
      category: 'IRS-IRIS-1099',
    });
  }

  // 9. Form-specific TY2026 OBBBA & 1099-K rules
  if (formValid && (rawForm === '1099-NEC' || rawForm === '1099-MISC')) {
    if (
      taxYear !== null &&
      taxYear >= 2026 &&
      amountRes.ok &&
      withheldRes.ok &&
      amountRes.cents > 0n &&
      amountRes.cents < OBBBA_1099_THRESHOLD_CENTS &&
      withheldRes.cents === 0n
    ) {
      pushFinding(findings, {
        ruleId: 'IRIS-OBBBA-001',
        ruleName: 'TY2026 OBBBA $2,000 Filing Threshold',
        severity: 'warning',
        line,
        message: `${rawForm} TY${taxYear} amount ${formatUsdCents(amountRes.cents)} is below the OBBBA $2,000.00 federal filing threshold with $0.00 federal tax withheld.`,
        hint: 'Under TY2026 OBBBA, 1099-NEC/MISC federal reporting starts at $2,000.00 unless federal backup withholding applies.',
        category: 'IRS-IRIS-1099',
      });
    }
  }

  if (formValid && rawForm === '1099-K') {
    let numTxns = null;
    const rawTxns = get('num_transactions');
    if (rawTxns !== '') {
      if (!/^\d+$/.test(rawTxns)) {
        pushFinding(findings, {
          ruleId: 'IRIS-1099K-002',
          ruleName: 'Valid 1099-K Transaction Count',
          severity: 'error',
          line,
          message: `Invalid num_transactions "${rawTxns}". Must be a non-negative integer.`,
          hint: 'Provide a non-negative whole number for Box 3 payment transactions.',
          category: 'IRS-IRIS-1099',
        });
      } else {
        numTxns = Number(rawTxns);
      }
    }

    // Monthly columns jan..dec exact BigInt sum check when any month column is provided
    const presentMonths = MONTH_KEYS.filter((m) => hasCol(m));
    const hasAnyMonthValue = presentMonths.some((m) => get(m) !== '');
    if (presentMonths.length > 0 && hasAnyMonthValue) {
      let monthSum = 0n;
      let allMonthsValid = true;
      for (const m of presentMonths) {
        const res = parseUsdCents(get(m), { allowEmpty: true });
        if (!res.ok) {
          allMonthsValid = false;
          pushFinding(findings, {
            ruleId: 'IRIS-AMT-001',
            ruleName: 'Valid Non-Negative Monthly Amount',
            severity: 'error',
            line,
            message: `Invalid 1099-K monthly column "${m}": ${res.reason}.`,
            hint: `Fix the "${m}" amount to a valid non-negative USD value with up to 2 decimal places.`,
            category: 'IRS-IRIS-1099',
          });
        } else {
          monthSum += res.cents;
        }
      }

      if (allMonthsValid && amountRes.ok && monthSum !== amountRes.cents) {
        pushFinding(findings, {
          ruleId: 'IRIS-1099K-001',
          ruleName: '1099-K Monthly Breakdown Must Equal Gross Amount',
          severity: 'error',
          line,
          message: `1099-K monthly sum (${formatUsdCents(monthSum)}) does not equal gross_amount (${formatUsdCents(amountRes.cents)}).`,
          hint: 'Reconcile jan..dec (Boxes 5a-5l) so their exact sum matches Box 1a gross_amount to the cent.',
          category: 'IRS-IRIS-1099',
        });
      }
    }

    const normChannel = (v) => v.trim().toLowerCase().replace(/[\s-]+/g, '_');
    const isPaymentCard = ['payment_type', 'transaction_type', 'filer_type'].some((col) => {
      const val = get(col);
      return val !== '' && PAYMENT_CARD_VALUES.has(normChannel(val));
    });

    if (!isPaymentCard && taxYear !== null && taxYear >= 2026 && amountRes.ok && withheldRes.ok && withheldRes.cents === 0n) {
      // IRC §6050W(e) TPSO dual threshold: strictly > $20,000.00 AND strictly > 200 transactions
      const belowAmount = amountRes.cents <= OBBBA_1099K_AMOUNT_CENTS;
      const belowTxns = numTxns !== null && numTxns <= OBBBA_1099K_TXN_THRESHOLD;
      if (belowAmount || belowTxns) {
        pushFinding(findings, {
          ruleId: 'IRIS-OBBBA-002',
          ruleName: 'TY2026 OBBBA 1099-K Dual Threshold (>$20,000 AND >200 Transactions)',
          severity: 'warning',
          line,
          message: `1099-K TY${taxYear} (${formatUsdCents(amountRes.cents)}, ${numTxns === null ? 'unspecified' : numTxns} transactions) does not exceed the OBBBA federal TPSO dual threshold (>$20,000.00 AND >200 transactions) with $0.00 withheld.`,
          hint: 'Under TY2026 OBBBA, federal TPSO 1099-K reporting requires BOTH > $20,000.00 AND > 200 transactions (payment card transactions have no federal threshold; set payment_type=payment_card if applicable).',
          category: 'IRS-IRIS-1099',
        });
      }
    }
  }
}

/**
 * Lint an IRS IRIS 1099-NEC / 1099-MISC / 1099-K CSV document.
 * @param {string} rawText
 */
export function lintIris1099Csv(rawText) {
  const findings = [];
  const { rows, errors } = parseCsvRfc4180(rawText);

  for (const err of errors) {
    pushFinding(findings, {
      ruleId: 'IRIS-CSV-002',
      ruleName: 'RFC-4180 CSV Syntax',
      severity: 'error',
      line: err.line,
      message: err.message,
      hint: 'Close all quoted fields and escape embedded quotes as "".',
      category: 'IRS-IRIS-1099',
    });
  }

  if (rows.length === 0) {
    pushFinding(findings, {
      ruleId: 'IRIS-CSV-001',
      ruleName: 'Non-Empty CSV Input',
      severity: 'error',
      line: 1,
      message: 'CSV file is empty.',
      hint: 'Provide a header row and at least one 1099 filing row.',
      category: 'IRS-IRIS-1099',
    });
    return { findings, meta: { mode: '1099', rowCount: 0 } };
  }

  const headerRow = rows[0];
  const headerMap = new Map();
  for (let i = 0; i < headerRow.fields.length; i++) {
    const rawHeader = headerRow.fields[i];
    const canonical = normalizeHeaderName(rawHeader);
    if (!canonical) continue;
    if (headerMap.has(canonical)) {
      pushFinding(findings, {
        ruleId: 'IRIS-CSV-004',
        ruleName: 'No Duplicate CSV Column Headers',
        severity: 'error',
        line: headerRow.line,
        column: i + 1,
        message: `Duplicate normalized CSV column header "${canonical}" (raw "${rawHeader.trim()}" at column ${i + 1}).`,
        hint: 'Remove or rename duplicate columns (including aliases that map to the same canonical field).',
        category: 'IRS-IRIS-1099',
      });
    } else {
      headerMap.set(canonical, i);
    }
  }

  const dataRows = rows.slice(1);
  if (dataRows.length === 0) {
    pushFinding(findings, {
      ruleId: 'IRIS-CSV-001',
      ruleName: 'At Least One 1099 Data Row',
      severity: 'error',
      line: headerRow.line,
      message: 'CSV contains a header row but no 1099 filing records.',
      hint: 'Add at least one 1099 data row below the header.',
      category: 'IRS-IRIS-1099',
    });
    return { findings, meta: { mode: '1099', rowCount: 0 } };
  }

  for (const row of dataRows) {
    if (row.fields.length !== headerRow.fields.length) {
      pushFinding(findings, {
        ruleId: 'IRIS-CSV-003',
        ruleName: 'Consistent CSV Column Count',
        severity: 'error',
        line: row.line,
        message: `Row has ${row.fields.length} column(s) but header defines ${headerRow.fields.length}.`,
        hint: 'Ensure fields containing commas are wrapped in double quotes.',
        category: 'IRS-IRIS-1099',
      });
    }
    validateIrisRow(row.fields, headerMap, row.line, findings);
  }

  return {
    findings,
    meta: {
      mode: '1099',
      rowCount: dataRows.length,
    },
  };
}

/**
 * Split raw EFW2 text into logical fixed-width records (supports CRLF, LF, CR, and continuous 512-byte streams).
 * @param {string} rawText
 * @returns {Array<{ line: number, text: string }>}
 */
export function splitEfw2Records(rawText) {
  const text = rawText.startsWith('\uFEFF') ? rawText.slice(1) : rawText;
  if (!text) return [];

  const hasLineBreaks = /[\r\n]/.test(text);
  if (!hasLineBreaks && text.length > EFW2_RECORD_LENGTH) {
    const records = [];
    let recIndex = 1;
    for (let offset = 0; offset < text.length; offset += EFW2_RECORD_LENGTH) {
      records.push({
        line: recIndex++,
        text: text.slice(offset, offset + EFW2_RECORD_LENGTH),
      });
    }
    return records;
  }

  const lines = text.split(/\r\n|\n|\r/);
  const records = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].length === 0) continue;
    records.push({ line: i + 1, text: lines[i] });
  }
  return records;
}

function parseEfw2AmountField(raw, width) {
  if (/^ *$/.test(raw)) {
    return { ok: true, value: 0n, blank: true };
  }
  const pattern = new RegExp(`^\\d{${width}}$`);
  if (!pattern.test(raw)) {
    return { ok: false, value: 0n, blank: false };
  }
  return { ok: true, value: BigInt(raw), blank: false };
}

function validateRwRecord(rec, employerBlock, findings) {
  const { line, text } = rec;

  // SSN: pos 3-11
  const ssnRaw = text.slice(2, 11);
  const ssnRes = validateTin(ssnRaw, 'SSN');
  if (!ssnRes.valid) {
    pushFinding(findings, {
      ruleId: ssnRes.ruleId,
      ruleName: 'Valid Employee SSN in EFW2 RW Record',
      severity: 'error',
      line,
      column: 3,
      message: `RW Employee SSN (pos 3-11) invalid: ${ssnRes.reason}.`,
      hint: 'Verify employee W-4 SSN; placeholder or prohibited SSNs cause SSA EFW2 rejection.',
      category: 'SSA-EFW2',
    });
  }

  // First Name (pos 12-26) & Last Name (pos 42-61)
  const firstName = text.slice(11, 26).trim();
  const lastName = text.slice(41, 61).trim();
  if (!firstName || !lastName) {
    pushFinding(findings, {
      ruleId: 'EFW2-RW-001',
      ruleName: 'Required Employee First and Last Name',
      severity: 'error',
      line,
      column: !firstName ? 12 : 42,
      message: `RW record missing required employee ${!firstName && !lastName ? 'first name (pos 12-26) and last name (pos 42-61)' : !firstName ? 'first name (pos 12-26)' : 'last name (pos 42-61)'}.`,
      hint: 'Populate left-justified employee first name (pos 12-26) and last name (pos 42-61).',
      category: 'SSA-EFW2',
    });
  }

  // 11-digit cent fields (1-based pos 188-264)
  const amountSpecs = [
    { key: 'box1', label: 'Box 1 (Wages, Tips, Other Comp)', start: 188, slice: text.slice(187, 198) },
    { key: 'box2', label: 'Box 2 (Federal Income Tax Withheld)', start: 199, slice: text.slice(198, 209) },
    { key: 'box3', label: 'Box 3 (Social Security Wages)', start: 210, slice: text.slice(209, 220) },
    { key: 'box4', label: 'Box 4 (Social Security Tax Withheld)', start: 221, slice: text.slice(220, 231) },
    { key: 'box5', label: 'Box 5 (Medicare Wages & Tips)', start: 232, slice: text.slice(231, 242) },
    { key: 'box6', label: 'Box 6 (Medicare Tax Withheld)', start: 243, slice: text.slice(242, 253) },
    { key: 'box7', label: 'Box 7 (Social Security Tips)', start: 254, slice: text.slice(253, 264) },
  ];

  const values = {};
  const validFlags = {};
  for (const spec of amountSpecs) {
    const parsed = parseEfw2AmountField(spec.slice, 11);
    values[spec.key] = parsed.value;
    validFlags[spec.key] = parsed.ok;
    if (!parsed.ok) {
      pushFinding(findings, {
        ruleId: 'EFW2-RW-002',
        ruleName: 'Valid 11-Digit EFW2 Cent Amount Field',
        severity: 'error',
        line,
        column: spec.start,
        message: `RW ${spec.label} (pos ${spec.start}-${spec.start + 10}) has invalid value "${spec.slice}". Expected 11 numeric digits (cents) or 11 spaces.`,
        hint: 'Right-justify zero-filled cents across 11 digits with no decimal point or sign.',
        category: 'SSA-EFW2',
      });
    }
  }

  // Box 2 > Box 1
  if (validFlags.box1 && validFlags.box2 && values.box2 > values.box1) {
    pushFinding(findings, {
      ruleId: 'EFW2-RW-003',
      ruleName: 'Federal Income Tax Withheld Cannot Exceed Box 1 Wages',
      severity: 'error',
      line,
      column: 199,
      message: `RW Box 2 Federal Tax Withheld (${formatUsdCents(values.box2)}) exceeds Box 1 Wages (${formatUsdCents(values.box1)}).`,
      hint: 'Verify Box 2 withholding does not exceed Box 1 taxable wages.',
      category: 'SSA-EFW2',
    });
  }

  // Social Security tax base = Box 3 (SS Wages) + Box 7 (SS Tips) per IRS W-2 instructions
  if (validFlags.box3 && validFlags.box7 && validFlags.box4) {
    const ssBase = values.box3 + values.box7;
    if (ssBase === 0n && values.box4 > 0n) {
      pushFinding(findings, {
        ruleId: 'EFW2-RW-004',
        ruleName: 'Social Security Tax Withheld (6.2%) Consistency',
        severity: 'error',
        line,
        column: 221,
        message: `RW Box 4 Social Security Tax (${formatUsdCents(values.box4)}) is non-zero while Box 3 + Box 7 Social Security base is $0.00.`,
        hint: 'Ensure Box 3 Social Security Wages and/or Box 7 Social Security Tips are populated whenever Box 4 tax is withheld.',
        category: 'SSA-EFW2',
      });
    } else if (ssBase > 0n) {
      const expectedBox4 = (ssBase * 62n + 500n) / 1000n;
      const diff = values.box4 >= expectedBox4 ? values.box4 - expectedBox4 : expectedBox4 - values.box4;
      if (diff > 100n) {
        pushFinding(findings, {
          ruleId: 'EFW2-RW-004',
          ruleName: 'Social Security Tax Withheld (6.2%) Consistency',
          severity: 'warning',
          line,
          column: 221,
          message: `RW Box 4 Social Security Tax (${formatUsdCents(values.box4)}) differs from 6.2% of Box 3 + Box 7 (${formatUsdCents(ssBase)} -> ${formatUsdCents(expectedBox4)}) by ${formatUsdCents(diff)} (> $1.00).`,
          hint: 'Verify employee OASDI withholding matches 6.2% of combined Box 3 Social Security Wages + Box 7 Social Security Tips.',
          category: 'SSA-EFW2',
        });
      }
    }
  }

  // TY >= 2026 OASDI wage base limit ($184,500.00) on combined Box 3 + Box 7
  if (
    employerBlock &&
    employerBlock.taxYear !== null &&
    employerBlock.taxYear >= 2026 &&
    validFlags.box3 &&
    validFlags.box7 &&
    values.box3 + values.box7 > OASDI_2026_LIMIT_CENTS
  ) {
    const ssBase = values.box3 + values.box7;
    pushFinding(findings, {
      ruleId: 'EFW2-RW-005',
      ruleName: 'TY2026 Social Security (OASDI) Wage Base Cap',
      severity: 'warning',
      line,
      column: 210,
      message: `RW combined Box 3 + Box 7 Social Security Wages & Tips (${formatUsdCents(ssBase)}) exceeds the TY${employerBlock.taxYear} OASDI wage base cap (${formatUsdCents(OASDI_2026_LIMIT_CENTS)}).`,
      hint: 'Cap combined Box 3 + Box 7 Social Security wages and tips at $184,500.00 for TY2026.',
      category: 'SSA-EFW2',
    });
  }

  if (employerBlock) {
    employerBlock.rwCount += 1;
    employerBlock.totals.box1 += values.box1;
    employerBlock.totals.box2 += values.box2;
    employerBlock.totals.box3 += values.box3;
    employerBlock.totals.box4 += values.box4;
    employerBlock.totals.box5 += values.box5;
    employerBlock.totals.box6 += values.box6;
    employerBlock.totals.box7 += values.box7;
  }
}

function validateRtRecord(rec, employerBlock, findings) {
  const { line, text } = rec;

  // pos 3-9: Number of RW records (7 digits)
  const rawCount = text.slice(2, 9);
  if (!/^\d{7}$/.test(rawCount) || Number(rawCount) !== employerBlock.rwCount) {
    pushFinding(findings, {
      ruleId: 'EFW2-RT-001',
      ruleName: 'RT Record Count Must Match Employer RW Count',
      severity: 'error',
      line,
      column: 3,
      message: `RT RW record count (pos 3-9) is "${rawCount}" but employer block contains ${employerBlock.rwCount} RW record(s).`,
      hint: `Set RT pos 3-9 to ${String(employerBlock.rwCount).padStart(7, '0')}.`,
      category: 'SSA-EFW2',
    });
  }

  const totalSpecs = [
    { key: 'box1', label: 'Box 1 Wages Total', start: 10, slice: text.slice(9, 24) },
    { key: 'box2', label: 'Box 2 Federal Tax Total', start: 25, slice: text.slice(24, 39) },
    { key: 'box3', label: 'Box 3 Social Security Wages Total', start: 40, slice: text.slice(39, 54) },
    { key: 'box4', label: 'Box 4 Social Security Tax Total', start: 55, slice: text.slice(54, 69) },
    { key: 'box5', label: 'Box 5 Medicare Wages Total', start: 70, slice: text.slice(69, 84) },
    { key: 'box6', label: 'Box 6 Medicare Tax Total', start: 85, slice: text.slice(84, 99) },
    { key: 'box7', label: 'Box 7 Social Security Tips Total', start: 100, slice: text.slice(99, 114) },
  ];

  for (const spec of totalSpecs) {
    const parsed = parseEfw2AmountField(spec.slice, 15);
    const expected = employerBlock.totals[spec.key];
    if (!parsed.ok) {
      pushFinding(findings, {
        ruleId: 'EFW2-RT-002',
        ruleName: 'RT 15-Digit Total Reconciliation',
        severity: 'error',
        line,
        column: spec.start,
        message: `RT ${spec.label} (pos ${spec.start}-${spec.start + 14}) has invalid format "${spec.slice}". Expected 15 numeric digits.`,
        hint: `Set RT pos ${spec.start}-${spec.start + 14} to ${expected.toString().padStart(15, '0')}.`,
        category: 'SSA-EFW2',
      });
    } else if (parsed.value !== expected) {
      pushFinding(findings, {
        ruleId: 'EFW2-RT-002',
        ruleName: 'RT 15-Digit Total Reconciliation',
        severity: 'error',
        line,
        column: spec.start,
        message: `RT ${spec.label} (${formatUsdCents(parsed.value)}) does not match exact sum of RW records (${formatUsdCents(expected)}).`,
        hint: `Update RT pos ${spec.start}-${spec.start + 14} to ${expected.toString().padStart(15, '0')}.`,
        category: 'SSA-EFW2',
      });
    }
  }
}

/**
 * Lint an SSA EFW2 512-character fixed-width W-2 submission file.
 * @param {string} rawText
 */
export function lintEfw2(rawText) {
  const findings = [];
  const records = splitEfw2Records(rawText);

  if (records.length === 0) {
    pushFinding(findings, {
      ruleId: 'EFW2-CHAIN-001',
      ruleName: 'Required RA Submitter and RF Final Records',
      severity: 'error',
      line: 1,
      message: 'EFW2 file is empty; expected RA submitter record, RE/RW/RT employer blocks, and RF final record.',
      hint: 'Generate a complete SSA EFW2 file starting with RA and ending with RF.',
      category: 'SSA-EFW2',
    });
    return { findings, meta: { mode: 'efw2', recordCount: 0, employerCount: 0, rwCount: 0 } };
  }

  // Step 1: Strict 512-char printable ASCII check on every non-empty record
  for (const rec of records) {
    const isAsciiPrintable = /^[\x20-\x7E]*$/.test(rec.text);
    if (rec.text.length !== EFW2_RECORD_LENGTH || !isAsciiPrintable) {
      pushFinding(findings, {
        ruleId: 'EFW2-LEN-001',
        ruleName: 'Strict 512-Character Printable ASCII Fixed-Width Record',
        severity: 'error',
        line: rec.line,
        column: 1,
        message:
          rec.text.length !== EFW2_RECORD_LENGTH
            ? `Record length is ${rec.text.length} character(s); SSA EFW2 requires exactly 512 characters.`
            : 'Record contains non-printable or non-ASCII characters (allowed range: 0x20-0x7E).',
        hint: 'Pad or trim every EFW2 record to exactly 512 printable ASCII characters.',
        category: 'SSA-EFW2',
      });
    }
  }

  // Step 2: Check RA first and RF last
  const firstRec = records[0];
  const lastRec = records[records.length - 1];
  if (firstRec.text.slice(0, 2) !== 'RA') {
    pushFinding(findings, {
      ruleId: 'EFW2-CHAIN-001',
      ruleName: 'File Must Start With RA Submitter Record',
      severity: 'error',
      line: firstRec.line,
      message: `EFW2 file must begin with an "RA" Submitter Record (found "${firstRec.text.slice(0, 2)}").`,
      hint: 'Place the 512-char RA Submitter Record as the first record of the file.',
      category: 'SSA-EFW2',
    });
  }
  if (lastRec.text.slice(0, 2) !== 'RF') {
    pushFinding(findings, {
      ruleId: 'EFW2-CHAIN-001',
      ruleName: 'File Must End With RF Final Record',
      severity: 'error',
      line: lastRec.line,
      message: `EFW2 file must end with an "RF" Final Record (found "${lastRec.text.slice(0, 2)}").`,
      hint: 'Append a 512-char RF Final Record with total RW count at pos 8-16.',
      category: 'SSA-EFW2',
    });
  }

  // Step 3: Walk record chain
  let employerCount = 0;
  let totalRwCount = 0;
  let currentEmployer = null; // { line, taxYear, rwCount, closedByRt, totals }

  for (let idx = 0; idx < records.length; idx++) {
    const rec = records[idx];
    const code = rec.text.slice(0, 2);

    if (code === 'RA') {
      if (idx !== 0) {
        pushFinding(findings, {
          ruleId: 'EFW2-CHAIN-001',
          ruleName: 'Single Leading RA Record',
          severity: 'error',
          line: rec.line,
          message: 'Duplicate or misplaced RA record; only one RA record is allowed at line 1.',
          hint: 'Remove extra RA records.',
          category: 'SSA-EFW2',
        });
      }
      const subEin = validateTin(rec.text.slice(2, 11), 'EIN');
      if (!subEin.valid) {
        pushFinding(findings, {
          ruleId: subEin.ruleId,
          ruleName: 'Valid Submitter EIN in RA Record',
          severity: 'error',
          line: rec.line,
          column: 3,
          message: `RA Submitter EIN (pos 3-11) invalid: ${subEin.reason}.`,
          hint: 'Provide a valid 9-digit IRS-issued Submitter EIN at RA pos 3-11.',
          category: 'SSA-EFW2',
        });
      }
      continue;
    }

    if (code === 'RE') {
      if (currentEmployer && !currentEmployer.closedByRt) {
        pushFinding(findings, {
          ruleId: 'EFW2-CHAIN-003',
          ruleName: 'RE Block Must Close With RT Record',
          severity: 'error',
          line: currentEmployer.line,
          message: `Employer block starting at line ${currentEmployer.line} was not closed by an RT Total Record before next RE at line ${rec.line}.`,
          hint: 'Add an RT Total Record after each RE block of RW records.',
          category: 'SSA-EFW2',
        });
      }

      employerCount++;
      const rawYear = rec.text.slice(2, 6);
      let taxYear = null;
      if (!/^\d{4}$/.test(rawYear) || Number(rawYear) < 1990 || Number(rawYear) > 2099) {
        pushFinding(findings, {
          ruleId: 'EFW2-CHAIN-002',
          ruleName: 'Valid RE Employer Tax Year',
          severity: 'error',
          line: rec.line,
          column: 3,
          message: `RE Tax Year (pos 3-6) "${rawYear}" is not a valid 4-digit year.`,
          hint: 'Set RE pos 3-6 to the 4-digit tax year (e.g., 2026).',
          category: 'SSA-EFW2',
        });
      } else {
        taxYear = Number(rawYear);
      }

      const empEin = validateTin(rec.text.slice(7, 16), 'EIN');
      if (!empEin.valid) {
        pushFinding(findings, {
          ruleId: empEin.ruleId,
          ruleName: 'Valid Employer EIN in RE Record',
          severity: 'error',
          line: rec.line,
          column: 8,
          message: `RE Employer EIN (pos 8-16) invalid: ${empEin.reason}.`,
          hint: 'Provide a valid 9-digit IRS-issued Employer EIN at RE pos 8-16.',
          category: 'SSA-EFW2',
        });
      }

      const empName = rec.text.slice(39, 96).trim();
      if (!empName) {
        pushFinding(findings, {
          ruleId: 'EFW2-CHAIN-002',
          ruleName: 'Non-Empty Employer Name in RE Record',
          severity: 'error',
          line: rec.line,
          column: 40,
          message: 'RE Employer Name (pos 40-96) is empty.',
          hint: 'Populate the legal employer name at RE pos 40-96.',
          category: 'SSA-EFW2',
        });
      }

      currentEmployer = {
        line: rec.line,
        taxYear,
        rwCount: 0,
        closedByRt: false,
        totals: { box1: 0n, box2: 0n, box3: 0n, box4: 0n, box5: 0n, box6: 0n, box7: 0n },
      };
      continue;
    }

    if (code === 'RW') {
      if (!currentEmployer || currentEmployer.closedByRt) {
        pushFinding(findings, {
          ruleId: 'EFW2-CHAIN-003',
          ruleName: 'RW Record Must Appear Inside an Open RE Block',
          severity: 'error',
          line: rec.line,
          message: 'RW record appears outside an open RE employer block.',
          hint: 'Place RW records after an RE record and before its closing RT record.',
          category: 'SSA-EFW2',
        });
      }
      totalRwCount++;
      validateRwRecord(rec, currentEmployer && !currentEmployer.closedByRt ? currentEmployer : null, findings);
      continue;
    }

    if (code === 'RO' || code === 'RS') {
      if (!currentEmployer || currentEmployer.closedByRt || currentEmployer.rwCount === 0) {
        pushFinding(findings, {
          ruleId: 'EFW2-CHAIN-003',
          ruleName: 'RO/RS Record Must Follow an RW Record',
          severity: 'error',
          line: rec.line,
          message: `${code} record must follow an RW Employee Wage Record inside an open RE block.`,
          hint: `Place ${code} immediately after its corresponding RW record before RT.`,
          category: 'SSA-EFW2',
        });
      }
      continue;
    }

    if (code === 'RT') {
      if (!currentEmployer || currentEmployer.closedByRt) {
        pushFinding(findings, {
          ruleId: 'EFW2-CHAIN-003',
          ruleName: 'RT Record Must Close an Open RE Block',
          severity: 'error',
          line: rec.line,
          message: 'Unexpected RT Total Record with no open RE employer block.',
          hint: 'Each RE block must be closed by exactly one RT record.',
          category: 'SSA-EFW2',
        });
        continue;
      }
      if (currentEmployer.rwCount === 0) {
        pushFinding(findings, {
          ruleId: 'EFW2-CHAIN-003',
          ruleName: 'RE Block Must Contain At Least One RW Record',
          severity: 'error',
          line: rec.line,
          message: `RE block starting at line ${currentEmployer.line} closed by RT with 0 RW records.`,
          hint: 'Include at least one RW Employee Wage Record between RE and RT.',
          category: 'SSA-EFW2',
        });
      }
      validateRtRecord(rec, currentEmployer, findings);
      currentEmployer.closedByRt = true;
      continue;
    }

    if (code === 'RU' || code === 'RV') {
      if (!currentEmployer || !currentEmployer.closedByRt) {
        pushFinding(findings, {
          ruleId: 'EFW2-CHAIN-003',
          ruleName: 'RU/RV Record Placement',
          severity: 'error',
          line: rec.line,
          message: `${code} total record must follow an RT record.`,
          hint: `Place ${code} after RT and before the next RE or RF record.`,
          category: 'SSA-EFW2',
        });
      }
      continue;
    }

    if (code === 'RF') {
      if (idx !== records.length - 1) {
        pushFinding(findings, {
          ruleId: 'EFW2-CHAIN-001',
          ruleName: 'Single Trailing RF Record',
          severity: 'error',
          line: rec.line,
          message: 'RF Final Record must be the last record in the file.',
          hint: 'Remove any records appearing after RF.',
          category: 'SSA-EFW2',
        });
      }
      if (currentEmployer && !currentEmployer.closedByRt) {
        pushFinding(findings, {
          ruleId: 'EFW2-CHAIN-003',
          ruleName: 'RE Block Must Close With RT Record',
          severity: 'error',
          line: currentEmployer.line,
          message: `Employer block starting at line ${currentEmployer.line} was not closed by an RT Total Record before RF.`,
          hint: 'Add an RT Total Record before the RF Final Record.',
          category: 'SSA-EFW2',
        });
      }
      const rawTotalRw = rec.text.slice(7, 16);
      if (!/^\d{9}$/.test(rawTotalRw) || Number(rawTotalRw) !== totalRwCount) {
        pushFinding(findings, {
          ruleId: 'EFW2-RF-001',
          ruleName: 'RF Total RW Count Must Match File Total',
          severity: 'error',
          line: rec.line,
          column: 8,
          message: `RF total RW count (pos 8-16) is "${rawTotalRw}" but file contains ${totalRwCount} RW record(s).`,
          hint: `Set RF pos 8-16 to ${String(totalRwCount).padStart(9, '0')}.`,
          category: 'SSA-EFW2',
        });
      }
      continue;
    }

    pushFinding(findings, {
      ruleId: 'EFW2-CHAIN-003',
      ruleName: 'Recognized EFW2 Record Identifier',
      severity: 'error',
      line: rec.line,
      column: 1,
      message: `Unrecognized EFW2 record identifier "${code}".`,
      hint: 'Valid SSA EFW2 record codes are RA, RE, RW, RO, RS, RT, RU, RV, and RF.',
      category: 'SSA-EFW2',
    });
  }

  if (employerCount === 0) {
    pushFinding(findings, {
      ruleId: 'EFW2-CHAIN-002',
      ruleName: 'At Least One RE Employer Record Required',
      severity: 'error',
      line: 1,
      message: 'EFW2 file contains no RE Employer Record.',
      hint: 'Include at least one RE/RW/RT employer block between RA and RF.',
      category: 'SSA-EFW2',
    });
  } else if (currentEmployer && !currentEmployer.closedByRt && lastRec.text.slice(0, 2) !== 'RF') {
    pushFinding(findings, {
      ruleId: 'EFW2-CHAIN-003',
      ruleName: 'RE Block Must Close With RT Record',
      severity: 'error',
      line: currentEmployer.line,
      message: `Employer block starting at line ${currentEmployer.line} was never closed by an RT Total Record.`,
      hint: 'Add an RT Total Record and RF Final Record.',
      category: 'SSA-EFW2',
    });
  }

  return {
    findings,
    meta: {
      mode: 'efw2',
      recordCount: records.length,
      employerCount,
      rwCount: totalRwCount,
    },
  };
}
