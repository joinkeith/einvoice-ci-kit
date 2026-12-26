/**
 * Swiss SIX Swiss Payment Standards (SPS v2.4 / v2.3) QR-bill Static Linter.
 * Zero-dependency offline/CI validator for SPC 0200 plain-text payloads and structured JSON.
 *
 * Covers:
 * - SPC 0200 31-34 line structure & header/trailer rules (QRB-STRUCT-001, QRB-HDR-001..003, QRB-TRL-001)
 * - SIX SPS v2.4 Latin character set validation (QRB-CHAR-001)
 * - CH / LI IBAN ISO 13616 MOD-97 & QR-IBAN (IID 30000-31999) classification (QRB-IBAN-001..003)
 * - Mandatory Structured Address Type "S" & Type "K" deprecation cutover (QRB-ADDR-001..005)
 * - Amount & Currency CHF/EUR rules (QRB-AMT-001, QRB-CCY-001)
 * - Reference cross-validation: 27-digit Mod-10 Recursive QRR & ISO 11649 RF SCOR (QRB-REF-001..005)
 * - Additional information & alternative procedures length limits (QRB-ADD-001..002)
 */

import { validateIban } from '../kosit/rules-cii.mjs';

const MOD10_TABLE = [0, 9, 4, 6, 8, 2, 7, 1, 3, 5];
const ALLOWED_CURRENCIES = new Set(['CHF', 'EUR']);
const ALLOWED_REF_TYPES = new Set(['QRR', 'SCOR', 'NON']);
const SWISS_IBAN_COUNTRIES = new Set(['CH', 'LI']);
const AMOUNT_RE = /^(?:0|[1-9]\d{0,8})\.\d{2}$/;
const ISO_COUNTRY_RE = /^[A-Z]{2}$/;
const QR_IID_MIN = 30000;
const QR_IID_MAX = 31999;

/**
 * Compute the Swiss Mod-10 Recursive check digit for a 26-digit QRR payload.
 * @param {string} digits26
 * @returns {string} Single ASCII digit ('0'-'9')
 */
export function computeQrrCheckDigit(digits26) {
  const normalized = String(digits26 ?? '').replace(/\s+/g, '');
  if (!/^\d{26}$/.test(normalized)) {
    throw new RangeError('computeQrrCheckDigit expects exactly 26 ASCII digits');
  }
  let carry = 0;
  for (let i = 0; i < 26; i++) {
    carry = MOD10_TABLE[(carry + (normalized.charCodeAt(i) - 48)) % 10];
  }
  return String((10 - carry) % 10);
}

/**
 * Validate a 27-digit Swiss QR Reference (QRR) using the official Mod-10 Recursive algorithm.
 * @param {string} ref
 * @returns {{ valid: boolean, normalized: string, expectedCheckDigit?: string, actualCheckDigit?: string, reason?: string }}
 */
export function validateQrrMod10(ref) {
  const raw = typeof ref === 'string' ? ref : String(ref ?? '');
  if (!/^\d{27}$/.test(raw)) {
    return {
      valid: false,
      normalized: raw,
      reason: `QRR reference must be strictly 27 numeric digits without spaces (got length ${raw.length})`,
    };
  }
  const expected = computeQrrCheckDigit(raw.slice(0, 26));
  const actual = raw[26];
  if (actual !== expected) {
    return {
      valid: false,
      normalized: raw,
      expectedCheckDigit: expected,
      actualCheckDigit: actual,
      reason: `QRR Mod-10 Recursive checksum failed (expected check digit ${expected}, got ${actual})`,
    };
  }
  return {
    valid: true,
    normalized: raw,
    expectedCheckDigit: expected,
    actualCheckDigit: actual,
  };
}

/**
 * Expand ASCII letters A-Z to 10-35 for ISO 7064 MOD-97-10 calculation.
 * @param {string} str
 * @returns {string}
 */
function expandAlphanumericForMod97(str) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    out += code >= 65 && code <= 90 ? String(code - 55) : str[i];
  }
  return out;
}

/**
 * Compute ISO 11649 Creditor Reference ("RF") 2-digit check digits for a 1-21 char alphanumeric body.
 * @param {string} body
 * @returns {string} Zero-padded 2-digit check string ('02'-'98')
 */
export function computeRfCheckDigits(body) {
  const normalized = String(body ?? '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z0-9]{1,21}$/.test(normalized)) {
    throw new RangeError('computeRfCheckDigits expects 1 to 21 ASCII alphanumeric characters');
  }
  const expanded = expandAlphanumericForMod97(`${normalized}RF00`);
  const remainder = BigInt(expanded) % 97n;
  const check = 98n - remainder;
  return String(check).padStart(2, '0');
}

/**
 * Validate an ISO 11649 Creditor Reference (SCOR / RF reference) using BigInt MOD-97.
 * @param {string} ref
 * @returns {{ valid: boolean, normalized: string, reason?: string }}
 */
export function validateIso11649Rf(ref) {
  const normalized = String(ref ?? '').replace(/\s+/g, '').toUpperCase();
  if (!/^RF\d{2}[A-Z0-9]{1,21}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: 'ISO 11649 SCOR reference must match ^RF\\d{2}[A-Z0-9]{1,21}$ (5 to 25 characters)',
    };
  }
  const checkDigits = Number(normalized.slice(2, 4));
  if (checkDigits < 2 || checkDigits > 98) {
    return {
      valid: false,
      normalized,
      reason: `ISO 11649 RF check digits must be between 02 and 98 (got ${normalized.slice(2, 4)})`,
    };
  }
  const rearranged = normalized.slice(4) + normalized.slice(0, 4);
  const expanded = expandAlphanumericForMod97(rearranged);
  const remainder = BigInt(expanded) % 97n;
  if (remainder !== 1n) {
    return {
      valid: false,
      normalized,
      reason: `ISO 11649 MOD-97 checksum failed (remainder=${remainder}, expected 1)`,
    };
  }
  return { valid: true, normalized };
}

/**
 * Validate and classify a Swiss / Liechtenstein IBAN vs QR-IBAN (IID 30000-31999).
 * @param {string} rawIban
 * @returns {{
 *   valid: boolean,
 *   normalized: string,
 *   country: string,
 *   iid: number|null,
 *   isQrIban: boolean,
 *   ruleId?: string,
 *   reason?: string
 * }}
 */
export function classifySwissIban(rawIban) {
  const normalized = String(rawIban ?? '').replace(/\s+/g, '').toUpperCase();
  if (!normalized) {
    return {
      valid: false,
      normalized,
      country: '',
      iid: null,
      isQrIban: false,
      ruleId: 'QRB-IBAN-001',
      reason: 'Creditor Account (IBAN / QR-IBAN) is missing',
    };
  }

  const country = normalized.slice(0, 2);
  if (!SWISS_IBAN_COUNTRIES.has(country)) {
    return {
      valid: false,
      normalized,
      country,
      iid: null,
      isQrIban: false,
      ruleId: 'QRB-IBAN-001',
      reason: `Swiss QR-bill requires a CH or LI IBAN (found country "${country || normalized}")`,
    };
  }

  if (normalized.length !== 21) {
    return {
      valid: false,
      normalized,
      country,
      iid: null,
      isQrIban: false,
      ruleId: 'QRB-IBAN-002',
      reason: `${country} IBAN must be exactly 21 characters (got ${normalized.length})`,
    };
  }

  const ibanCheck = validateIban(normalized);
  if (!ibanCheck.valid) {
    return {
      valid: false,
      normalized,
      country,
      iid: null,
      isQrIban: false,
      ruleId: 'QRB-IBAN-002',
      reason: ibanCheck.reason || 'IBAN ISO 13616 MOD-97 checksum failed',
    };
  }

  const iidSlice = normalized.slice(4, 9);
  if (!/^\d{5}$/.test(iidSlice)) {
    return {
      valid: false,
      normalized,
      country,
      iid: null,
      isQrIban: false,
      ruleId: 'QRB-IBAN-003',
      reason: `CH/LI IBAN institution ID (positions 5-9) must be 5 numeric digits (got "${iidSlice}")`,
    };
  }

  const iid = Number(iidSlice);
  const isQrIban = iid >= QR_IID_MIN && iid <= QR_IID_MAX;
  return {
    valid: true,
    normalized,
    country,
    iid,
    isQrIban,
  };
}

/**
 * Check whether a Unicode code point is permitted under SIX SPS v2.4 Latin character set.
 * Allows Basic Latin printable, Latin-1 Supplement printable, Latin Extended-A,
 * Romanian comma-below letters (U+0218-U+021B), and Euro sign (U+20AC).
 * Rejects C0/C1 controls, emojis, and non-Latin scripts.
 * @param {number} cp
 * @returns {boolean}
 */
function isAllowedSixCharCodePoint(cp) {
  if (cp >= 0x0020 && cp <= 0x007e) return true;
  if (cp >= 0x00a0 && cp <= 0x00ff) return true;
  if (cp >= 0x0100 && cp <= 0x017f) return true;
  if (cp >= 0x0218 && cp <= 0x021b) return true;
  if (cp === 0x20ac) return true;
  return false;
}

/**
 * Find the first character outside the SIX SPS v2.4 allowed character set.
 * @param {string} value
 * @returns {{ char: string, codePoint: number, column: number } | null}
 */
function findDisallowedSixChar(value) {
  let col = 1;
  for (const ch of value) {
    const cp = ch.codePointAt(0);
    if (!isAllowedSixCharCodePoint(cp)) {
      return { char: ch, codePoint: cp, column: col };
    }
    col++;
  }
  return null;
}

/**
 * Create a finding helper bound to a target findings array and optional record prefix.
 */
function makeFindingAdder(findings, prefix = '') {
  return (severity, ruleId, ruleName, message, line = 1, column = 1, hint = '') => {
    findings.push({
      severity,
      ruleId,
      ruleName,
      category: 'swiss-qrbill',
      line: Math.max(1, Number(line) || 1),
      column: Math.max(1, Number(column) || 1),
      message: prefix ? `${prefix}${message}` : message,
      hint,
    });
  };
}

/**
 * Validate a Creditor or Debtor address block under SIX SPS v2.4 (mandatory Type "S").
 */
function validateAddressBlock(addr, role, lineMap, add) {
  const type = addr.addressType;
  const isTypeK = type === 'K';

  if (isTypeK) {
    add(
      'error',
      'QRB-ADDR-001',
      'Deprecated Combined Address Type "K"',
      `${role}: Combined address Type "K" is deprecated and rejected under SIX SPS v2.3/v2.4 (mandatory cutover 2025-11-21); migrate to Structured Address Type "S".`,
      lineMap.addressType,
      1,
      'Convert address to Type "S" with separate Street, BuildingNumber, PostalCode, and Town fields.'
    );
  } else if (type !== 'S') {
    add(
      'error',
      'QRB-ADDR-002',
      'Invalid Address Type',
      `${role}: Address type must be "S" (Structured Address); found "${type}".`,
      lineMap.addressType,
      1,
      'Set address type to "S" per SIX SPS v2.4.'
    );
  }

  if (!addr.name.trim()) {
    add('error', 'QRB-ADDR-003', 'Missing Address Name', `${role}: Name is mandatory.`, lineMap.name, 1);
  } else if (addr.name.length > 70) {
    add(
      'error',
      'QRB-ADDR-004',
      'Address Name Exceeds Max Length',
      `${role}: Name must be 1-70 characters (got ${addr.name.length}).`,
      lineMap.name,
      1
    );
  }

  if (addr.street.length > 70) {
    add(
      'error',
      'QRB-ADDR-004',
      'Address Street Exceeds Max Length',
      `${role}: Street must be at most 70 characters (got ${addr.street.length}).`,
      lineMap.street,
      1
    );
  }

  if (!isTypeK && addr.buildingNumber.length > 16) {
    add(
      'error',
      'QRB-ADDR-004',
      'Building Number Exceeds Max Length',
      `${role}: Building number must be at most 16 characters (got ${addr.buildingNumber.length}).`,
      lineMap.buildingNumber,
      1
    );
  }

  if (type === 'S') {
    if (!addr.postalCode.trim()) {
      add(
        'error',
        'QRB-ADDR-003',
        'Missing Postal Code for Type "S" Address',
        `${role}: Postal code is mandatory for Structured Address Type "S".`,
        lineMap.postalCode,
        1,
        'Populate the postal code (1-16 characters).'
      );
    } else if (addr.postalCode.length > 16) {
      add(
        'error',
        'QRB-ADDR-004',
        'Postal Code Exceeds Max Length',
        `${role}: Postal code must be 1-16 characters (got ${addr.postalCode.length}).`,
        lineMap.postalCode,
        1
      );
    }

    if (!addr.town.trim()) {
      add(
        'error',
        'QRB-ADDR-003',
        'Missing Town for Type "S" Address',
        `${role}: Town is mandatory for Structured Address Type "S".`,
        lineMap.town,
        1,
        'Populate the town/city name (1-35 characters).'
      );
    } else if (addr.town.length > 35) {
      add(
        'error',
        'QRB-ADDR-004',
        'Town Exceeds Max Length',
        `${role}: Town must be 1-35 characters (got ${addr.town.length}).`,
        lineMap.town,
        1
      );
    }
  } else {
    if (addr.postalCode.length > 16) {
      add(
        'error',
        'QRB-ADDR-004',
        'Postal Code Exceeds Max Length',
        `${role}: Postal code must be at most 16 characters (got ${addr.postalCode.length}).`,
        lineMap.postalCode,
        1
      );
    }
    if (addr.town.length > 35) {
      add(
        'error',
        'QRB-ADDR-004',
        'Town Exceeds Max Length',
        `${role}: Town must be at most 35 characters (got ${addr.town.length}).`,
        lineMap.town,
        1
      );
    }
  }

  if (!addr.country.trim()) {
    add(
      'error',
      'QRB-ADDR-003',
      'Missing Country Code',
      `${role}: Country code is mandatory (ISO 3166-1 alpha-2).`,
      lineMap.country,
      1,
      'Provide a 2-letter uppercase ISO 3166-1 country code such as CH or LI.'
    );
  } else if (!ISO_COUNTRY_RE.test(addr.country)) {
    add(
      'error',
      'QRB-ADDR-004',
      'Invalid Country Code Format',
      `${role}: Country code "${addr.country}" must be a 2-letter uppercase ISO 3166-1 alpha-2 code.`,
      lineMap.country,
      1,
      'Use an uppercase 2-letter country code (e.g., CH, LI, DE, FR).'
    );
  }
}

/**
 * Check if any field of a 7-field address object is non-empty.
 */
function hasAnyAddressValue(addr) {
  return Boolean(
    addr.addressType ||
    addr.name ||
    addr.street ||
    addr.buildingNumber ||
    addr.postalCode ||
    addr.town ||
    addr.country
  );
}

/**
 * Validate a canonical normalized QR-bill record against SIX SPS v2.4 rules.
 */
function validateQrBillRecord(record, lineMap, findings, prefix = '') {
  const add = makeFindingAdder(findings, prefix);

  // Character set check across all field values (for JSON; SPC runs per-line check before calling or via entries)
  if (record._fieldEntries) {
    for (const entry of record._fieldEntries) {
      const bad = findDisallowedSixChar(entry.value);
      if (bad) {
        const hex = `U+${bad.codePoint.toString(16).toUpperCase().padStart(4, '0')}`;
        add(
          'error',
          'QRB-CHAR-001',
          'Disallowed Character Outside SIX SPS v2.4 Latin Set',
          `Field "${entry.label}" contains disallowed character ${hex} outside the SIX SPS v2.4 allowed Latin character set.`,
          entry.line,
          bad.column,
          'Remove control characters, emojis, and unsupported symbols; use SIX SPS Latin characters only.'
        );
      }
    }
  }

  // Header L1-L3
  if (record.qrType !== 'SPC') {
    add(
      'error',
      'QRB-HDR-001',
      'Invalid QRType Header',
      `Header QRType must be "SPC" (found "${record.qrType}").`,
      lineMap.qrType,
      1,
      'Set line 1 (QRType) to "SPC".'
    );
  }

  if (record.version !== '0200') {
    add(
      'error',
      'QRB-HDR-002',
      'Invalid QR-bill Version',
      `Header Version must be "0200" (found "${record.version}").`,
      lineMap.version,
      1,
      'Set line 2 (Version) to "0200".'
    );
  }

  if (record.coding !== '1') {
    add(
      'error',
      'QRB-HDR-003',
      'Invalid Character Set Coding',
      `Header Coding must be "1" (UTF-8) (found "${record.coding}").`,
      lineMap.coding,
      1,
      'Set line 3 (Coding) to "1".'
    );
  }

  // Account IBAN / QR-IBAN (L4)
  const ibanInfo = classifySwissIban(record.account);
  if (!ibanInfo.valid) {
    add(
      'error',
      ibanInfo.ruleId || 'QRB-IBAN-002',
      'Invalid Creditor IBAN / QR-IBAN',
      `${ibanInfo.reason}.`,
      lineMap.account,
      1,
      'Provide a valid 21-character CH or LI IBAN / QR-IBAN passing ISO 13616 MOD-97.'
    );
  }

  // Creditor (L5-L11) - mandatory (skip cascading empty-field noise if JSON creditor had invalid type)
  if (!record._invalidCreditorType) {
    validateAddressBlock(record.creditor, 'Creditor', lineMap.creditor, add);
  }

  // Ultimate Creditor (L12-L18) - reserved, must all be empty
  if (hasAnyAddressValue(record.ultimateCreditor)) {
    const firstLine = firstNonEmptyAddressLine(record.ultimateCreditor, lineMap.ultimateCreditor);
    add(
      'error',
      'QRB-ADDR-005',
      'Reserved Ultimate Creditor Fields Populated',
      'Ultimate Creditor fields (lines 12-18) are reserved for future use under SIX SPS and must all be empty.',
      firstLine,
      1,
      'Clear all 7 Ultimate Creditor fields (lines 12-18).'
    );
  }

  // Amount (L19) - optional
  if (record.amount !== '') {
    if (!AMOUNT_RE.test(record.amount) || record.amount === '0.00') {
      add(
        'error',
        'QRB-AMT-001',
        'Invalid QR-bill Amount Format',
        `Amount "${record.amount}" must be between 0.01 and 999999999.99 with dot decimal, exactly 2 decimal places, and no leading zeros or thousands separators.`,
        lineMap.amount,
        1,
        'Format amount as e.g. "1949.75" or leave blank for an open-amount QR-bill.'
      );
    }
  }

  // Currency (L20) - CHF or EUR
  if (!ALLOWED_CURRENCIES.has(record.currency)) {
    add(
      'error',
      'QRB-CCY-001',
      'Invalid QR-bill Currency',
      `Currency must be "CHF" or "EUR" (found "${record.currency}").`,
      lineMap.currency,
      1,
      'Set currency to "CHF" or "EUR".'
    );
  }

  // Ultimate Debtor (L21-L27) - optional; if any non-empty, validate full Type S
  if (hasAnyAddressValue(record.debtor)) {
    validateAddressBlock(record.debtor, 'Debtor', lineMap.debtor, add);
  }

  // Reference Type & Reference (L28-L29)
  const refType = record.referenceType;
  const ref = record.reference;

  if (!ALLOWED_REF_TYPES.has(refType)) {
    add(
      'error',
      'QRB-REF-001',
      'Invalid Reference Type',
      `Reference type must be "QRR", "SCOR", or "NON" (found "${refType}").`,
      lineMap.referenceType,
      1,
      'Use "QRR" with a QR-IBAN, or "SCOR"/"NON" with a regular CH/LI IBAN.'
    );
  } else {
    if (ibanInfo.valid) {
      if (ibanInfo.isQrIban && refType !== 'QRR') {
        add(
          'error',
          'QRB-REF-001',
          'QR-IBAN Requires QRR Reference Type',
          `Account "${ibanInfo.normalized}" is a QR-IBAN (IID ${ibanInfo.iid} in 30000-31999) and MUST use Reference Type "QRR" (found "${refType}").`,
          lineMap.referenceType,
          1,
          'Change Reference Type to "QRR" with a valid 27-digit Mod-10 reference, or switch to a standard CH/LI IBAN.'
        );
      } else if (!ibanInfo.isQrIban && refType === 'QRR') {
        add(
          'error',
          'QRB-REF-002',
          'Standard IBAN Cannot Use QRR Reference Type',
          `Account "${ibanInfo.normalized}" is a standard IBAN (IID ${ibanInfo.iid} outside 30000-31999) and cannot use Reference Type "QRR".`,
          lineMap.referenceType,
          1,
          'Use Reference Type "SCOR" (ISO 11649 RF) or "NON" with a standard IBAN, or switch to a QR-IBAN.'
        );
      }
    }

    if (refType === 'QRR') {
      const qrrCheck = validateQrrMod10(ref);
      if (!qrrCheck.valid) {
        add(
          'error',
          'QRB-REF-003',
          'Invalid QRR Reference',
          `${qrrCheck.reason}.`,
          lineMap.reference,
          1,
          'Provide a 27-digit numeric QRR passing the Swiss Mod-10 Recursive check.'
        );
      }
    } else if (refType === 'SCOR') {
      const rfCheck = validateIso11649Rf(ref);
      if (!rfCheck.valid) {
        add(
          'error',
          'QRB-REF-004',
          'Invalid ISO 11649 SCOR Reference',
          `${rfCheck.reason}.`,
          lineMap.reference,
          1,
          'Provide a valid ISO 11649 Creditor Reference starting with "RF" (e.g. RF18539007547034).'
        );
      }
    } else if (refType === 'NON' && ref !== '') {
      add(
        'error',
        'QRB-REF-005',
        'Non-Empty Reference for NON Reference Type',
        `Reference must be empty when Reference Type is "NON" (found "${ref}").`,
        lineMap.reference,
        1,
        'Clear the reference field or switch Reference Type to "SCOR"/"QRR".'
      );
    }
  }

  // Unstructured Message (L30)
  if (record.message.length > 140) {
    add(
      'error',
      'QRB-ADD-001',
      'Unstructured Message Exceeds 140 Characters',
      `Unstructured message must be at most 140 characters (got ${record.message.length}).`,
      lineMap.message,
      1,
      'Shorten the unstructured message to 140 characters or fewer.'
    );
  }

  // Trailer (L31)
  if (record.trailer !== 'EPD') {
    add(
      'error',
      'QRB-TRL-001',
      'Invalid QR-bill Trailer',
      `Trailer must be "EPD" (End Payment Data); found "${record.trailer}".`,
      lineMap.trailer,
      1,
      'Set line 31 (Trailer) to "EPD".'
    );
  }

  // Billing Information (L32)
  if (record.billingInfo !== '') {
    if (!record.billingInfo.startsWith('//')) {
      add(
        'error',
        'QRB-ADD-001',
        'Invalid Billing Information Prefix',
        `Billing information must start with "//" (found "${record.billingInfo.slice(0, 12)}").`,
        lineMap.billingInfo,
        1,
        'Prefix structured billing information with "//" (e.g., "//S1/10/...").'
      );
    }
    if (record.billingInfo.length > 140) {
      add(
        'error',
        'QRB-ADD-001',
        'Billing Information Exceeds 140 Characters',
        `Billing information must be at most 140 characters (got ${record.billingInfo.length}).`,
        lineMap.billingInfo,
        1
      );
    }
    if (record.message.length + record.billingInfo.length > 140) {
      add(
        'error',
        'QRB-ADD-001',
        'Combined Additional Information Exceeds 140 Characters',
        `Combined length of Unstructured Message (${record.message.length}) and Billing Information (${record.billingInfo.length}) is ${record.message.length + record.billingInfo.length}, exceeding the SIX SPS limit of 140 characters.`,
        lineMap.billingInfo,
        1,
        'Reduce Unstructured Message and/or Billing Information so their combined length is <= 140 characters.'
      );
    }
  }

  // Alternative Procedures (L33-L34)
  if (record.alternativeProcedures.length > 2) {
    add(
      'error',
      'QRB-STRUCT-001',
      'Too Many Alternative Procedures',
      `At most 2 alternative procedure lines are permitted (got ${record.alternativeProcedures.length}).`,
      lineMap.alternativeProcedures[2] || 35,
      1
    );
  }
  const avCheckCount = Math.min(2, record.alternativeProcedures.length);
  for (let i = 0; i < avCheckCount; i++) {
    const av = record.alternativeProcedures[i];
    if (av.length > 100) {
      add(
        'error',
        'QRB-ADD-002',
        'Alternative Procedure Exceeds 100 Characters',
        `Alternative procedure #${i + 1} must be at most 100 characters (got ${av.length}).`,
        lineMap.alternativeProcedures[i] || 33 + i,
        1
      );
    }
  }

  return {
    account: ibanInfo.normalized,
    ibanValid: ibanInfo.valid,
    isQrIban: ibanInfo.isQrIban,
    iid: ibanInfo.iid,
    currency: record.currency,
    amount: record.amount,
    referenceType: refType,
    creditorAddressType: record.creditor.addressType,
    debtorAddressType: record.debtor.addressType || null,
  };
}

function firstNonEmptyAddressLine(addr, lines) {
  if (addr.addressType) return lines.addressType;
  if (addr.name) return lines.name;
  if (addr.street) return lines.street;
  if (addr.buildingNumber) return lines.buildingNumber;
  if (addr.postalCode) return lines.postalCode;
  if (addr.town) return lines.town;
  if (addr.country) return lines.country;
  return lines.addressType;
}

/**
 * Parse and validate an SPC 0200 plain-text QR-bill payload.
 * @param {string} rawText
 * @returns {{ findings: Array<object>, meta: object }}
 */
export function lintSpcPayload(rawText) {
  const findings = [];
  const add = makeFindingAdder(findings);

  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    add('error', 'QRB-STRUCT-001', 'Empty QR-bill Payload', 'Input SPC QR-bill payload is empty.', 1, 1);
    return { findings, meta: { format: 'spc', lineCount: 0 } };
  }

  const withoutBom = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const withoutFinalNewline = withoutBom.replace(/\r?\n$/, '');
  const lines = withoutFinalNewline.split(/\r?\n/);

  // Tolerate trailing blank lines after the mandatory 31st line (Trailer EPD)
  while (lines.length > 31 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  if (lines.length < 31 || lines.length > 34) {
    add(
      'error',
      'QRB-STRUCT-001',
      'Invalid SPC 0200 Line Count',
      `SPC 0200 payload must contain 31 to 34 lines (found ${lines.length}).`,
      lines.length > 34 ? 35 : Math.max(1, lines.length),
      1,
      'Ensure the SPC 0200 payload has all 31 mandatory lines (L1-L31) and at most 3 optional lines (L32-L34).'
    );
    if (lines.length < 31) {
      return { findings, meta: { format: 'spc', lineCount: lines.length } };
    }
  }

  // Per-line SIX SPS v2.4 character set validation with exact 1-based line & column
  const checkCount = Math.min(lines.length, 34);
  for (let i = 0; i < checkCount; i++) {
    const bad = findDisallowedSixChar(lines[i]);
    if (bad) {
      const hex = `U+${bad.codePoint.toString(16).toUpperCase().padStart(4, '0')}`;
      add(
        'error',
        'QRB-CHAR-001',
        'Disallowed Character Outside SIX SPS v2.4 Latin Set',
        `Line ${i + 1} contains disallowed character ${hex} outside the SIX SPS v2.4 allowed Latin character set.`,
        i + 1,
        bad.column,
        'Remove control characters, emojis, and unsupported symbols; use SIX SPS Latin characters only.'
      );
    }
  }

  const record = {
    qrType: lines[0],
    version: lines[1],
    coding: lines[2],
    account: lines[3],
    creditor: {
      addressType: lines[4],
      name: lines[5],
      street: lines[6],
      buildingNumber: lines[7],
      postalCode: lines[8],
      town: lines[9],
      country: lines[10],
    },
    ultimateCreditor: {
      addressType: lines[11],
      name: lines[12],
      street: lines[13],
      buildingNumber: lines[14],
      postalCode: lines[15],
      town: lines[16],
      country: lines[17],
    },
    amount: lines[18],
    currency: lines[19],
    debtor: {
      addressType: lines[20],
      name: lines[21],
      street: lines[22],
      buildingNumber: lines[23],
      postalCode: lines[24],
      town: lines[25],
      country: lines[26],
    },
    referenceType: lines[27],
    reference: lines[28],
    message: lines[29],
    trailer: lines[30],
    billingInfo: lines.length >= 32 ? lines[31] : '',
    alternativeProcedures: lines.slice(32, 34),
  };

  const lineMap = {
    qrType: 1,
    version: 2,
    coding: 3,
    account: 4,
    creditor: { addressType: 5, name: 6, street: 7, buildingNumber: 8, postalCode: 9, town: 10, country: 11 },
    ultimateCreditor: { addressType: 12, name: 13, street: 14, buildingNumber: 15, postalCode: 16, town: 17, country: 18 },
    amount: 19,
    currency: 20,
    debtor: { addressType: 21, name: 22, street: 23, buildingNumber: 24, postalCode: 25, town: 26, country: 27 },
    referenceType: 28,
    reference: 29,
    message: 30,
    trailer: 31,
    billingInfo: 32,
    alternativeProcedures: [33, 34],
  };

  const summary = validateQrBillRecord(record, lineMap, findings);

  return {
    findings,
    meta: {
      format: 'spc',
      lineCount: lines.length,
      summary,
    },
  };
}

/**
 * Coerce a JSON field to string cleanly without throwing on null/undefined.
 */
function strField(val) {
  if (val === null || val === undefined) return '';
  return String(val);
}

/**
 * Normalize a JSON amount value (string or finite number) to string for validation.
 */
function normalizeJsonAmount(val) {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return String(val);
    if (val < 0.01 || val > 999999999.99) return String(val);
    const asStr = String(val);
    if (!/^\d+(?:\.\d{1,2})?$/.test(asStr)) return asStr;
    return val.toFixed(2);
  }
  return String(val);
}

function isPlainJsonObject(val) {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function describeJsonType(val) {
  if (Array.isArray(val)) return 'array';
  return typeof val;
}

/**
 * Normalize a JSON address object into the 7 canonical SIX address fields.
 * Rejects non-object values explicitly so callers cannot silently drop invalid types.
 */
function normalizeJsonAddress(obj) {
  if (obj === null || obj === undefined) {
    return {
      addressType: '',
      name: '',
      street: '',
      buildingNumber: '',
      postalCode: '',
      town: '',
      country: '',
    };
  }
  if (!isPlainJsonObject(obj)) {
    throw new TypeError(`Expected JSON address object, got ${describeJsonType(obj)}`);
  }
  return {
    addressType: strField(obj.addressType ?? obj.type),
    name: strField(obj.name),
    street: strField(obj.street ?? obj.streetOrAddressLine1 ?? obj.addressLine1),
    buildingNumber: strField(obj.buildingNumber ?? obj.building ?? obj.buildingNumberOrAddressLine2 ?? obj.addressLine2),
    postalCode: strField(obj.postalCode ?? obj.postcode ?? obj.zip),
    town: strField(obj.town ?? obj.city),
    country: strField(obj.country),
  };
}

/**
 * Build best-effort 1-based line numbers for JSON keys within a slice of lines.
 */
function findJsonKeyLine(rawLines, keyNames, startIdx, endIdx, fallbackLine) {
  for (let i = startIdx; i < endIdx; i++) {
    const line = rawLines[i];
    for (const key of keyNames) {
      if (line.includes(`"${key}"`)) {
        return i + 1;
      }
    }
  }
  return fallbackLine;
}

/**
 * Parse and validate a structured JSON QR-bill file (single object or array of objects).
 * @param {string} rawText
 * @returns {{ findings: Array<object>, meta: object }}
 */
export function lintJsonQrBill(rawText) {
  const findings = [];
  const add = makeFindingAdder(findings);

  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    add('error', 'QRB-STRUCT-001', 'Empty JSON QR-bill Input', 'Input JSON QR-bill file is empty.', 1, 1);
    return { findings, meta: { format: 'json', recordCount: 0 } };
  }

  let parsed;
  try {
    const withoutBom = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
    parsed = JSON.parse(withoutBom);
  } catch (err) {
    add(
      'error',
      'QRB-STRUCT-001',
      'Invalid JSON Syntax',
      `Failed to parse JSON QR-bill input: ${err.message}.`,
      1,
      1,
      'Fix JSON syntax before running SIX SPS v2.4 validation.'
    );
    return { findings, meta: { format: 'json', recordCount: 0 } };
  }

  const isArray = Array.isArray(parsed);
  if (!isArray && (typeof parsed !== 'object' || parsed === null)) {
    add(
      'error',
      'QRB-STRUCT-001',
      'Invalid JSON Root Structure',
      'JSON QR-bill input must be a QR-bill object or a non-empty array of QR-bill objects.',
      1,
      1
    );
    return { findings, meta: { format: 'json', recordCount: 0 } };
  }

  const items = isArray ? parsed : [parsed];
  if (items.length === 0) {
    add('error', 'QRB-STRUCT-001', 'Empty JSON QR-bill Array', 'JSON QR-bill array must contain at least one record.', 1, 1);
    return { findings, meta: { format: 'json', recordCount: 0 } };
  }

  const rawLines = rawText.split(/\r?\n/);
  const summaries = [];

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const prefix = isArray ? `[record #${idx + 1}] ` : '';
    const baseLine = isArray ? findRecordStartLine(rawLines, idx) : 1;

    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      add(
        'error',
        'QRB-STRUCT-001',
        'Invalid JSON Record Entry',
        `${prefix}Each entry must be a JSON object.`,
        baseLine,
        1
      );
      continue;
    }

    const searchStart = Math.max(0, baseLine - 1);
    const searchEnd = isArray && idx + 1 < items.length
      ? Math.max(searchStart + 1, findRecordStartLine(rawLines, idx + 1) - 1)
      : rawLines.length;

    const loc = (keys, fallback = baseLine) => findJsonKeyLine(rawLines, keys, searchStart, searchEnd, fallback);
    const creditorStart = loc(['creditor'], baseLine);
    const ultCredStart = loc(['ultimateCreditor'], baseLine);
    const debtorStart = loc(['debtor', 'ultimateDebtor'], baseLine);

    const buildAddrLineMap = (sectionLine, nextBoundary) => {
      const s = Math.max(0, sectionLine - 1);
      const e = Math.min(searchEnd, nextBoundary);
      return {
        addressType: findJsonKeyLine(rawLines, ['addressType', 'type'], s, e, sectionLine),
        name: findJsonKeyLine(rawLines, ['name'], s, e, sectionLine),
        street: findJsonKeyLine(rawLines, ['street', 'streetOrAddressLine1', 'addressLine1'], s, e, sectionLine),
        buildingNumber: findJsonKeyLine(rawLines, ['buildingNumber', 'building', 'buildingNumberOrAddressLine2', 'addressLine2'], s, e, sectionLine),
        postalCode: findJsonKeyLine(rawLines, ['postalCode', 'postcode', 'zip'], s, e, sectionLine),
        town: findJsonKeyLine(rawLines, ['town', 'city'], s, e, sectionLine),
        country: findJsonKeyLine(rawLines, ['country'], s, e, sectionLine),
      };
    };

    const validateJsonAddressFieldType = (rawVal, fieldName, line, isUltimateCreditor = false) => {
      if (rawVal === undefined || rawVal === null) return true;
      if (isPlainJsonObject(rawVal)) return true;
      const gotType = describeJsonType(rawVal);
      add(
        'error',
        'QRB-STRUCT-001',
        'Invalid JSON Address Field Type',
        `${prefix}Field "${fieldName}" must be a JSON object (got ${gotType}).`,
        line,
        1,
        isUltimateCreditor
          ? 'Omit "ultimateCreditor" or leave all Ultimate Creditor fields empty (reserved under SIX SPS).'
          : `Provide "${fieldName}" as a JSON object with Structured Address Type "S" fields.`
      );
      if (isUltimateCreditor && rawVal !== '' && !(Array.isArray(rawVal) && rawVal.length === 0)) {
        add(
          'error',
          'QRB-ADDR-005',
          'Reserved Ultimate Creditor Fields Populated',
          `${prefix}Ultimate Creditor ("ultimateCreditor") is reserved for future use under SIX SPS and must be empty or omitted.`,
          line,
          1,
          'Remove or clear "ultimateCreditor".'
        );
      }
      return false;
    };

    const creditorValidType = validateJsonAddressFieldType(item.creditor, 'creditor', creditorStart, false);
    const ultCredValidType = validateJsonAddressFieldType(item.ultimateCreditor, 'ultimateCreditor', ultCredStart, true);
    const debtorRaw = item.debtor ?? item.ultimateDebtor;
    const debtorFieldName = item.debtor !== undefined && item.debtor !== null ? 'debtor' : 'ultimateDebtor';
    const debtorValidType = validateJsonAddressFieldType(debtorRaw, debtorFieldName, debtorStart, false);
    if (
      item.debtor !== undefined &&
      item.debtor !== null &&
      item.ultimateDebtor !== undefined &&
      item.ultimateDebtor !== null
    ) {
      validateJsonAddressFieldType(
        item.ultimateDebtor,
        'ultimateDebtor',
        loc(['ultimateDebtor'], baseLine),
        false
      );
    }

    const creditor = creditorValidType ? normalizeJsonAddress(item.creditor) : normalizeJsonAddress(null);
    const ultimateCreditor = ultCredValidType ? normalizeJsonAddress(item.ultimateCreditor) : normalizeJsonAddress(null);
    const debtor = debtorValidType ? normalizeJsonAddress(debtorRaw) : normalizeJsonAddress(null);

    const altProcsRaw = Array.isArray(item.alternativeProcedures)
      ? item.alternativeProcedures.map((v) => strField(v))
      : [item.av1, item.av2].filter((v) => v !== undefined && v !== null).map((v) => strField(v));

    const lineMap = {
      qrType: loc(['qrType'], baseLine),
      version: loc(['version'], baseLine),
      coding: loc(['coding'], baseLine),
      account: loc(['account', 'iban'], baseLine),
      creditor: buildAddrLineMap(creditorStart, searchEnd),
      ultimateCreditor: buildAddrLineMap(ultCredStart, searchEnd),
      amount: loc(['amount'], baseLine),
      currency: loc(['currency'], baseLine),
      debtor: buildAddrLineMap(debtorStart, searchEnd),
      referenceType: loc(['referenceType'], baseLine),
      reference: loc(['reference'], baseLine),
      message: loc(['message', 'unstructuredMessage'], baseLine),
      trailer: loc(['trailer'], baseLine),
      billingInfo: loc(['billingInfo', 'billingInformation'], baseLine),
      alternativeProcedures: [
        loc(['alternativeProcedures', 'av1'], baseLine),
        loc(['alternativeProcedures', 'av2'], baseLine),
        loc(['alternativeProcedures'], baseLine),
      ],
    };

    const record = {
      qrType: item.qrType !== undefined ? strField(item.qrType) : 'SPC',
      version: item.version !== undefined ? strField(item.version) : '0200',
      coding: item.coding !== undefined ? strField(item.coding) : '1',
      account: strField(item.account ?? item.iban),
      creditor,
      ultimateCreditor,
      amount: normalizeJsonAmount(item.amount),
      currency: strField(item.currency),
      debtor,
      referenceType: strField(item.referenceType),
      reference: strField(item.reference),
      message: strField(item.message ?? item.unstructuredMessage),
      trailer: item.trailer !== undefined ? strField(item.trailer) : 'EPD',
      billingInfo: strField(item.billingInfo ?? item.billingInformation),
      alternativeProcedures: altProcsRaw,
      _invalidCreditorType: !creditorValidType,
    };

    record._fieldEntries = collectFieldEntries(record, lineMap);
    summaries.push(validateQrBillRecord(record, lineMap, findings, prefix));
  }

  return {
    findings,
    meta: {
      format: 'json',
      recordCount: items.length,
      summaries,
      summary: summaries[0] || null,
    },
  };
}

function collectFieldEntries(record, lineMap) {
  const entries = [
    { label: 'qrType', value: record.qrType, line: lineMap.qrType },
    { label: 'version', value: record.version, line: lineMap.version },
    { label: 'coding', value: record.coding, line: lineMap.coding },
    { label: 'account', value: record.account, line: lineMap.account },
    { label: 'amount', value: record.amount, line: lineMap.amount },
    { label: 'currency', value: record.currency, line: lineMap.currency },
    { label: 'referenceType', value: record.referenceType, line: lineMap.referenceType },
    { label: 'reference', value: record.reference, line: lineMap.reference },
    { label: 'message', value: record.message, line: lineMap.message },
    { label: 'trailer', value: record.trailer, line: lineMap.trailer },
    { label: 'billingInfo', value: record.billingInfo, line: lineMap.billingInfo },
  ];

  const pushAddr = (prefix, addr, lines) => {
    for (const key of ['addressType', 'name', 'street', 'buildingNumber', 'postalCode', 'town', 'country']) {
      entries.push({ label: `${prefix}.${key}`, value: addr[key], line: lines[key] });
    }
  };
  pushAddr('creditor', record.creditor, lineMap.creditor);
  pushAddr('ultimateCreditor', record.ultimateCreditor, lineMap.ultimateCreditor);
  pushAddr('debtor', record.debtor, lineMap.debtor);

  for (let i = 0; i < record.alternativeProcedures.length; i++) {
    entries.push({
      label: `alternativeProcedures[${i}]`,
      value: record.alternativeProcedures[i],
      line: lineMap.alternativeProcedures[i] || lineMap.alternativeProcedures[0],
    });
  }
  return entries;
}

/**
 * Find best-effort 1-based start line of the Nth top-level object inside a JSON array.
 */
function findRecordStartLine(rawLines, targetIndex) {
  let depth = 0;
  let seen = 0;
  let inString = false;
  let escaped = false;

  for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx++) {
    const line = rawLines[lineIdx];
    for (let c = 0; c < line.length; c++) {
      const ch = line[c];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '[' || ch === '{') {
        if (ch === '{' && depth === 1) {
          if (seen === targetIndex) return lineIdx + 1;
          seen++;
        }
        depth++;
      } else if (ch === ']' || ch === '}') {
        depth = Math.max(0, depth - 1);
      }
    }
  }
  return 1;
}

/**
 * Auto-detect format (SPC 0200 plain text vs structured JSON) and validate Swiss QR-bill payload.
 * @param {string} rawText
 * @param {{ filePath?: string }} [options]
 * @returns {{ findings: Array<object>, meta: object }}
 */
export function lintQrBill(rawText, options = {}) {
  const filePath = String(options.filePath || '').toLowerCase();
  const trimmed = typeof rawText === 'string' ? rawText.replace(/^\uFEFF/, '').trimStart() : '';
  const isJson = filePath.endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[');
  return isJson ? lintJsonQrBill(rawText) : lintSpcPayload(rawText);
}

export { validateIban };
