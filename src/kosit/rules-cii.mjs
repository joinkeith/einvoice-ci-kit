/**
 * XRechnung 3.0.2 / ZUGFeRD 2.3 (Factur-X / EN 16931) CII XML Static Linter.
 * Zero-dependency offline/CI validator covering high-frequency German & EU KoSIT rules:
 * BR-DE-1, BR-DE-2, BR-DE-3, BR-DE-4, BR-DE-8, BR-DE-9, BR-DE-15, BR-DE-16, BR-DE-17, BR-DE-18, BR-DE-21, BR-DE-23,
 * BR-CO-10, BR-CO-13, BR-CO-14, BR-CO-15, BR-CO-16, BR-CO-25,
 * BT-1, BT-2, BT-3, BT-5, BT-9, BT-10, BT-20, BT-24, BT-27, BT-31, BT-34, BT-44, BT-49, BT-81, BT-84, BT-106, BT-109, BT-110, BT-112, BT-115.
 */

import { parseXml, child, children, path, textOf } from '../shared/xml-lite.mjs';
import { parseDecimal, roundToCents, formatDecimal, absDiff, CENT, ZERO } from '../shared/decimal.mjs';

// Official CEF Electronic Address Scheme (EAS) code list used by Peppol BIS Billing 3.0 & XRechnung 3.0
export const VALID_EAS_SCHEMES = new Set([
  '0002', '0007', '0009', '0037', '0060', '0088', '0096', '0097', '0106', '0130',
  '0135', '0142', '0151', '0183', '0184', '0188', '0190', '0191', '0192', '0193',
  '0195', '0196', '0198', '0199', '0200', '0201', '0202', '0204', '0208', '0209',
  '0210', '0211', '0212', '0213', '0215', '0216', '0218', '0221', '0230',
  '9901', '9910', '9913', '9914', '9915', '9918', '9919', '9920', '9922', '9923',
  '9924', '9925', '9926', '9927', '9928', '9929', '9930', '9931', '9932', '9933',
  '9934', '9935', '9936', '9937', '9938', '9939', '9940', '9941', '9942', '9943',
  '9944', '9945', '9946', '9947', '9948', '9949', '9950', '9951', '9952', '9953',
  '9955', '9957', '9959', 'AN', 'AQ', 'AS', 'AU', 'EM',
]);

const ALLOWED_XRECHNUNG_TYPE_CODES = new Set(['326', '380', '384', '389', '381', '875', '876', '877']);
const ALLOWED_EN16931_TYPE_CODES = new Set([
  '71', '80', '82', '84', '102', '218', '219', '326', '331', '380', '382', '383',
  '384', '386', '388', '389', '393', '395', '553', '575', '623', '780', '817',
  '870', '875', '876', '877', '381', '396', '81', '83', '532',
]);
const SEPA_CREDIT_TRANSFER_CODES = new Set(['30', '58']);

// ISO 13616 IBAN lengths by country code (EU/EEA + CH/GB)
const IBAN_LENGTHS = {
  AD: 24, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18,
  EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GR: 27, HR: 21, HU: 28, IE: 22,
  IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MT: 31, NL: 18,
  NO: 15, PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24, SM: 27,
};

/**
 * Validate IBAN syntax, country length, and ISO 13616 MOD-97 checksum.
 * @param {string} rawIban
 * @returns {{ valid: boolean, normalized: string, reason?: string }}
 */
export function validateIban(rawIban) {
  const normalized = String(rawIban || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(normalized)) {
    return { valid: false, normalized, reason: 'IBAN format must match [A-Z]{2}\\d{2}[A-Z0-9]{11,30}' };
  }
  const country = normalized.slice(0, 2);
  if (IBAN_LENGTHS[country] && normalized.length !== IBAN_LENGTHS[country]) {
    return {
      valid: false,
      normalized,
      reason: `IBAN length for ${country} must be ${IBAN_LENGTHS[country]} characters (got ${normalized.length})`,
    };
  }
  const rearranged = normalized.slice(4) + normalized.slice(0, 4);
  let remainder = 0;
  for (let i = 0; i < rearranged.length; i++) {
    const ch = rearranged.charCodeAt(i);
    if (ch >= 48 && ch <= 57) {
      remainder = (remainder * 10 + (ch - 48)) % 97;
    } else {
      const val = ch - 55; // A=10..Z=35
      remainder = (remainder * 100 + val) % 97;
    }
  }
  if (remainder !== 1) {
    return { valid: false, normalized, reason: `IBAN MOD-97 checksum failed (remainder=${remainder}, expected 1)` };
  }
  return { valid: true, normalized };
}

/**
 * Validate YYYYMMDD calendar date.
 * @param {string} str
 */
export function isValidYyyyMmDd(str) {
  if (!/^\d{8}$/.test(str)) return false;
  const y = Number(str.slice(0, 4));
  const m = Number(str.slice(4, 6));
  const d = Number(str.slice(6, 8));
  if (y < 1900 || y > 2199 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Detect whether the profile is XRechnung, ZUGFeRD/Factur-X, or generic EN 16931.
 * @param {string} specId
 */
function detectProfile(specId) {
  const s = (specId || '').toLowerCase();
  if (s.includes('xrechnung')) {
    return { kind: 'xrechnung', isGermanStrict: true, label: specId };
  }
  if (s.includes('factur-x') || s.includes('zugferd')) {
    return { kind: 'zugferd', isGermanStrict: false, label: specId };
  }
  if (s.includes('en16931')) {
    return { kind: 'en16931', isGermanStrict: false, label: specId };
  }
  return { kind: 'unknown', isGermanStrict: false, label: specId };
}

/**
 * Extract structured invoice summary from parsed CII XML DOM (also reused by PDF tamper checker).
 * @param {object} root
 */
export function extractCiiSummary(root) {
  const docContext = path(root, ['ExchangedDocumentContext', 'GuidelineSpecifiedDocumentContextParameter', 'ID']);
  const doc = child(root, 'ExchangedDocument');
  const tx = child(root, 'SupplyChainTradeTransaction');
  const agreement = child(tx, 'ApplicableHeaderTradeAgreement');
  const settlement = child(tx, 'ApplicableHeaderTradeSettlement');
  const monetary = child(settlement, 'SpecifiedTradeSettlementHeaderMonetarySummation');

  const paymentMeansList = children(settlement, 'SpecifiedTradeSettlementPaymentMeans');
  const ibans = [];
  for (const pm of paymentMeansList) {
    const ibanNode = path(pm, ['PayeePartyCreditorFinancialAccount', 'IBANID']);
    const iban = textOf(ibanNode);
    if (iban) ibans.push({ value: iban.replace(/\s+/g, '').toUpperCase(), line: ibanNode.line });
  }

  return {
    specificationId: textOf(docContext),
    invoiceNumber: textOf(child(doc, 'ID')),
    typeCode: textOf(child(doc, 'TypeCode')),
    issueDate: textOf(path(doc, ['IssueDateTime', 'DateTimeString'])),
    currency: textOf(child(settlement, 'InvoiceCurrencyCode')),
    buyerReference: textOf(child(agreement, 'BuyerReference')),
    sellerName: textOf(path(agreement, ['SellerTradeParty', 'Name'])),
    buyerName: textOf(path(agreement, ['BuyerTradeParty', 'Name'])),
    lineTotal: textOf(child(monetary, 'LineTotalAmount')),
    taxBasisTotal: textOf(child(monetary, 'TaxBasisTotalAmount')),
    taxTotal: textOf(child(monetary, 'TaxTotalAmount')),
    grandTotal: textOf(child(monetary, 'GrandTotalAmount')),
    duePayable: textOf(child(monetary, 'DuePayableAmount')),
    ibans,
  };
}

/**
 * Validate XRechnung 3.0.2 / ZUGFeRD 2.3 CII XML string.
 * @param {string} xmlText
 * @param {{ strictGerman?: boolean }} [opts]
 * @returns {{ findings: Array<object>, meta: object }}
 */
export function lintCiiXml(xmlText, opts = {}) {
  const findings = [];
  const add = (severity, ruleId, ruleName, message, line = 1, column = 1, hint = '') => {
    findings.push({
      severity,
      ruleId,
      ruleName,
      category: 'cii-einvoice',
      line,
      column,
      message,
      hint,
    });
  };

  if (typeof xmlText !== 'string' || xmlText.trim().length === 0) {
    add('error', 'XML-001', 'Empty XML document', 'Input XML file is empty.', 1, 1, 'Provide a valid UN/CEFACT CII XML invoice.');
    return { findings, meta: { profile: 'unknown' } };
  }

  const parsed = parseXml(xmlText);
  for (const err of parsed.errors) {
    add('error', 'XML-SYNTAX', 'XML well-formedness error', err.message, err.line, err.column, 'Fix XML syntax before schema/Schematron validation.');
  }

  if (!parsed.root) {
    return { findings, meta: { profile: 'unknown' } };
  }

  const root = parsed.root;
  if (root.name !== 'CrossIndustryInvoice') {
    add(
      'error',
      'CII-ROOT-001',
      'Invalid CII root element',
      `Expected root element <rsm:CrossIndustryInvoice>, found <${root.rawName}>.`,
      root.line,
      root.column,
      'Ensure the XML uses UN/CEFACT CrossIndustryInvoice (CII D16B) syntax for XRechnung/ZUGFeRD.'
    );
    return { findings, meta: { profile: 'unknown', rootElement: root.rawName } };
  }

  const summary = extractCiiSummary(root);

  // BT-24: Specification identifier (GuidelineSpecifiedDocumentContextParameter/ID)
  const docCtxNode = path(root, ['ExchangedDocumentContext', 'GuidelineSpecifiedDocumentContextParameter', 'ID']);
  const specId = textOf(docCtxNode);
  const profile = detectProfile(specId);
  const enforceGerman = Boolean(opts.strictGerman || profile.isGermanStrict);

  if (!specId) {
    add(
      'error',
      'BT-24',
      'Missing Specification Identifier',
      'Missing GuidelineSpecifiedDocumentContextParameter/ID (BT-24).',
      root.line,
      1,
      'Set BT-24 to urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0 or a ZUGFeRD 2.3 profile URN.'
    );
  } else if (profile.kind === 'unknown') {
    add(
      'warning',
      'BR-DE-21',
      'Unrecognized EN 16931 / XRechnung / ZUGFeRD profile URN',
      `Specification identifier "${specId}" does not match standard XRechnung 3.0.x, ZUGFeRD 2.3/Factur-X, or EN 16931 URNs.`,
      docCtxNode.line,
      docCtxNode.column,
      'Use urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0 for XRechnung 3.0.2.'
    );
  }

  // BT-23: Business process identifier (mandatory in XRechnung 3.0.2 / strictGerman)
  const bpCtxNode = path(root, ['ExchangedDocumentContext', 'BusinessProcessSpecifiedDocumentContextParameter', 'ID']);
  const businessProcessId = textOf(bpCtxNode);
  if (enforceGerman && !businessProcessId) {
    add(
      'error',
      'BT-23',
      'Missing Business Process Identifier (BT-23)',
      'XRechnung 3.0 requires ExchangedDocumentContext/BusinessProcessSpecifiedDocumentContextParameter/ID (BT-23).',
      docCtxNode?.line || root.line,
      1,
      'Add <ram:BusinessProcessSpecifiedDocumentContextParameter><ram:ID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</ram:ID></ram:BusinessProcessSpecifiedDocumentContextParameter>.'
    );
  }

  // ExchangedDocument: BT-1, BT-2, BT-3
  const doc = child(root, 'ExchangedDocument');
  if (!doc) {
    add('error', 'CII-STRUCT-001', 'Missing ExchangedDocument', 'Missing mandatory <rsm:ExchangedDocument> element.', root.line, 1);
    return { findings, meta: { profile: profile.kind, summary } };
  }

  const idNode = child(doc, 'ID');
  if (!textOf(idNode)) {
    add('error', 'BT-1', 'Missing Invoice Number', 'Invoice number (ExchangedDocument/ID, BT-1) must not be empty.', doc.line, 1, 'Provide a unique invoice number.');
  }

  const typeCodeNode = child(doc, 'TypeCode');
  const typeCode = textOf(typeCodeNode);
  if (!typeCode) {
    add('error', 'BT-3', 'Missing Invoice Type Code', 'Invoice type code (ExchangedDocument/TypeCode, BT-3) is required.', doc.line, 1, 'Use 380 (Commercial Invoice) or 381 (Credit Note).');
  } else if (!ALLOWED_EN16931_TYPE_CODES.has(typeCode)) {
    add('error', 'BT-3', 'Invalid UNCL1001 Type Code', `TypeCode "${typeCode}" is not a valid EN 16931 UNCL1001 code.`, typeCodeNode.line, typeCodeNode.column);
  } else if (enforceGerman && !ALLOWED_XRECHNUNG_TYPE_CODES.has(typeCode)) {
    add(
      'warning',
      'BR-DE-17',
      'Non-recommended XRechnung Invoice Type Code',
      `TypeCode "${typeCode}" is outside XRechnung BR-DE-17 recommended subset (326, 380, 381, 384, 389, 875, 876, 877; official KoSIT flag=warning).`,
      typeCodeNode.line,
      typeCodeNode.column,
      'Use 380 for standard invoices or 381 for credit notes.'
    );
  }

  const issueDateNode = path(doc, ['IssueDateTime', 'DateTimeString']);
  const issueDate = textOf(issueDateNode);
  if (!issueDate) {
    add('error', 'BT-2', 'Missing Issue Date', 'Invoice issue date (IssueDateTime/DateTimeString, BT-2) is required.', doc.line, 1, 'Provide YYYYMMDD with format="102".');
  } else {
    const fmt = issueDateNode.attrs?.format;
    if (fmt && fmt !== '102') {
      add('error', 'BT-2', 'Invalid Issue Date format attribute', `IssueDateTime format="${fmt}" must be "102" (YYYYMMDD).`, issueDateNode.line, issueDateNode.column);
    }
    if (!isValidYyyyMmDd(issueDate)) {
      add('error', 'BT-2', 'Invalid Issue Date calendar value', `Issue date "${issueDate}" is not a valid YYYYMMDD calendar date.`, issueDateNode.line, issueDateNode.column);
    }
  }

  const tx = child(root, 'SupplyChainTradeTransaction');
  if (!tx) {
    add('error', 'CII-STRUCT-002', 'Missing SupplyChainTradeTransaction', 'Missing mandatory <rsm:SupplyChainTradeTransaction> element.', root.line, 1);
    return { findings, meta: { profile: profile.kind, summary } };
  }

  const agreement = child(tx, 'ApplicableHeaderTradeAgreement');
  const settlement = child(tx, 'ApplicableHeaderTradeSettlement');

  // BT-10 / BR-DE-15: Buyer Reference
  const buyerRefNode = child(agreement, 'BuyerReference');
  const buyerRef = textOf(buyerRefNode);
  if (!buyerRef) {
    if (enforceGerman) {
      add(
        'error',
        'BR-DE-15',
        'Missing Buyer Reference (BT-10)',
        'XRechnung requires <ram:BuyerReference> (BT-10 / Leitweg-ID or internal buyer reference).',
        agreement?.line || tx.line,
        1,
        'Populate <ram:BuyerReference> with the Leitweg-ID (B2G) or buyer reference/cost center (B2B).'
      );
    } else {
      add(
        'warning',
        'BT-10',
        'Missing Buyer Reference',
        'BuyerReference (BT-10) is absent; mandatory if submitting as XRechnung.',
        agreement?.line || tx.line,
        1,
        'Add <ram:BuyerReference> for German B2B/B2G interoperability.'
      );
    }
  } else if (/^\d{2,12}-[A-Za-z0-9]{1,30}-\d{2}$/.test(buyerRef)) {
    // Check basic Leitweg-ID check digits length (last segment 2 digits)
    const parts = buyerRef.split('-');
    if (parts[0].length < 2 || parts[2].length !== 2) {
      add('warning', 'BT-10', 'Suspicious Leitweg-ID structure', `BuyerReference "${buyerRef}" looks like a malformed Leitweg-ID.`, buyerRefNode.line, buyerRefNode.column);
    }
  }

  // SellerTradeParty checks: BT-27, BG-5, BR-DE-2, BT-31/BT-32, BT-34
  const seller = child(agreement, 'SellerTradeParty');
  if (!seller) {
    add('error', 'BG-4', 'Missing SellerTradeParty', 'Missing <ram:SellerTradeParty> (BG-4).', agreement?.line || tx.line, 1);
  } else {
    if (!textOf(child(seller, 'Name'))) {
      add('error', 'BT-27', 'Missing Seller Name', 'Seller name (SellerTradeParty/Name, BT-27) is required.', seller.line, 1);
    }
    const sellerAddr = child(seller, 'PostalTradeAddress');
    const sellerCountry = textOf(child(sellerAddr, 'CountryID'));
    if (!sellerCountry || !/^[A-Z]{2}$/.test(sellerCountry)) {
      add('error', 'BT-40', 'Missing or invalid Seller Country Code', 'Seller PostalTradeAddress/CountryID (BT-40) must be a 2-letter ISO 3166-1 alpha-2 code.', sellerAddr?.line || seller.line, 1);
    }
    if (enforceGerman) {
      if (!textOf(child(sellerAddr, 'CityName'))) {
        add('error', 'BR-DE-3', 'Missing Seller City', 'XRechnung BR-DE-3 requires Seller PostalTradeAddress/CityName (BT-37).', sellerAddr?.line || seller.line, 1);
      }
      if (!textOf(child(sellerAddr, 'PostcodeCode'))) {
        add('error', 'BR-DE-4', 'Missing Seller Postcode', 'XRechnung BR-DE-4 requires Seller PostalTradeAddress/PostcodeCode (BT-38).', sellerAddr?.line || seller.line, 1);
      }
    }

    // BR-DE-2: Seller contact (Name, Phone, Email)
    const contact = child(seller, 'DefinedTradeContact');
    const contactName = textOf(child(contact, 'PersonName')) || textOf(child(contact, 'DepartmentName'));
    const contactPhone = textOf(path(contact, ['TelephoneUniversalCommunication', 'CompleteNumber']));
    const contactEmail = textOf(path(contact, ['EmailURIUniversalCommunication', 'URIID']));
    if (enforceGerman) {
      if (!contact || !contactName || !contactPhone || !contactEmail) {
        const missingFields = [];
        if (!contactName) missingFields.push('PersonName/DepartmentName (BT-41)');
        if (!contactPhone) missingFields.push('Telephone (BT-42)');
        if (!contactEmail) missingFields.push('Email (BT-43)');
        add(
          'error',
          'BR-DE-2',
          'Incomplete Seller Contact Details',
          `XRechnung BR-DE-2 requires Seller DefinedTradeContact with name, phone, and email. Missing: ${missingFields.join(', ')}.`,
          contact?.line || seller.line,
          1,
          'Populate <ram:DefinedTradeContact> with PersonName, TelephoneUniversalCommunication/CompleteNumber, and EmailURIUniversalCommunication/URIID.'
        );
      } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
        add('error', 'BR-DE-2', 'Invalid Seller Contact Email', `Seller contact email "${contactEmail}" is not a valid email address.`, contact.line, 1);
      }
    }

    // BT-31 / BT-32 / BR-DE-16: Seller VAT ID or Tax Registration
    const taxRegs = children(seller, 'SpecifiedTaxRegistration');
    let hasVa = false;
    let hasFc = false;
    for (const tr of taxRegs) {
      const trIdNode = child(tr, 'ID');
      const scheme = trIdNode?.attrs?.schemeID;
      const val = textOf(trIdNode);
      if (scheme === 'VA' && val) {
        hasVa = true;
        if (val.startsWith('DE') && !/^DE\d{9}$/.test(val)) {
          add(
            'error',
            'BT-31',
            'Invalid German VAT ID format',
            `Seller German VAT ID "${val}" must match DE followed by exactly 9 digits (e.g., DE123456789).`,
            trIdNode.line,
            trIdNode.column,
            'Verify the USt-IdNr format (DE + 9 digits, no spaces).'
          );
        } else if (!/^[A-Z]{2}[A-Z0-9+*]{2,14}$/.test(val)) {
          add('warning', 'BT-31', 'Suspicious EU VAT ID format', `Seller VAT ID "${val}" does not match standard EU VAT syntax.`, trIdNode.line, trIdNode.column);
        }
      } else if (scheme === 'FC' && val) {
        hasFc = true;
      }
    }
    if (!hasVa && !hasFc) {
      add(
        'error',
        'BT-31',
        'Missing Seller VAT or Tax Registration ID',
        'SellerTradeParty must provide either VAT identifier (BT-31, schemeID="VA") or tax registration (BT-32, schemeID="FC") per BR-DE-16.',
        seller.line,
        1,
        'Add <ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">DE123456789</ram:ID></ram:SpecifiedTaxRegistration>.'
      );
    }

    // BT-34 / BR-62 Seller Electronic Address (XRechnung 3.0 mandatory; @schemeID mandatory whenever present)
    const sellerUri = path(seller, ['URIUniversalCommunication', 'URIID']);
    const sellerUriVal = textOf(sellerUri);
    const sellerUriScheme = (sellerUri?.attrs?.schemeID || '').trim();
    if (!sellerUriVal) {
      if (enforceGerman) {
        add(
          'error',
          'BT-34',
          'Missing Seller Electronic Address',
          'XRechnung 3.0 requires Seller URIUniversalCommunication/URIID (BT-34) with schemeID (e.g., EM).',
          sellerUri?.line || seller.line,
          1,
          'Add <ram:URIUniversalCommunication><ram:URIID schemeID="EM">billing@example.de</ram:URIID></ram:URIUniversalCommunication>.'
        );
      }
    } else if (!sellerUriScheme) {
      add(
        'error',
        'BR-62',
        'Missing schemeID on Seller Electronic Address (BT-34)',
        'Seller URIUniversalCommunication/URIID (BT-34) must specify a non-empty EAS schemeID attribute (BR-62).',
        sellerUri.line,
        sellerUri.column,
        'Add schemeID="EM" (or another valid CEF EAS code) to Seller <ram:URIID>.'
      );
    } else if (!VALID_EAS_SCHEMES.has(sellerUriScheme)) {
      add(
        'error',
        'BR-62',
        'Invalid EAS schemeID on Seller Electronic Address (BT-34)',
        `Seller URIUniversalCommunication/URIID schemeID="${sellerUriScheme}" is not in the official CEF EAS code list (BR-62).`,
        sellerUri.line,
        sellerUri.column,
        'Use a valid CEF EAS schemeID such as EM, 0204, 0208, 9925, or 0088.'
      );
    }
  }

  // BuyerTradeParty checks: BT-44, BR-DE-8, BR-DE-9, BT-49, BR-63
  const buyer = child(agreement, 'BuyerTradeParty');
  if (!buyer) {
    add('error', 'BG-7', 'Missing BuyerTradeParty', 'Missing <ram:BuyerTradeParty> (BG-7).', agreement?.line || tx.line, 1);
  } else {
    if (!textOf(child(buyer, 'Name'))) {
      add('error', 'BT-44', 'Missing Buyer Name', 'Buyer name (BuyerTradeParty/Name, BT-44) is required.', buyer.line, 1);
    }
    const buyerAddr = child(buyer, 'PostalTradeAddress');
    const buyerCountry = textOf(child(buyerAddr, 'CountryID'));
    if (!buyerCountry || !/^[A-Z]{2}$/.test(buyerCountry)) {
      add('error', 'BT-55', 'Missing or invalid Buyer Country Code', 'Buyer PostalTradeAddress/CountryID (BT-55) must be a 2-letter ISO 3166-1 alpha-2 code.', buyerAddr?.line || buyer.line, 1);
    }
    if (enforceGerman) {
      if (!textOf(child(buyerAddr, 'CityName'))) {
        add('error', 'BR-DE-8', 'Missing Buyer City', 'XRechnung BR-DE-8 requires Buyer PostalTradeAddress/CityName (BT-52).', buyerAddr?.line || buyer.line, 1);
      }
      if (!textOf(child(buyerAddr, 'PostcodeCode'))) {
        add('error', 'BR-DE-9', 'Missing Buyer Postcode', 'XRechnung BR-DE-9 requires Buyer PostalTradeAddress/PostcodeCode (BT-53).', buyerAddr?.line || buyer.line, 1);
      }
    }
    const buyerUri = path(buyer, ['URIUniversalCommunication', 'URIID']);
    const buyerUriVal = textOf(buyerUri);
    const buyerUriScheme = (buyerUri?.attrs?.schemeID || '').trim();
    if (!buyerUriVal) {
      if (enforceGerman) {
        add(
          'error',
          'BT-49',
          'Missing Buyer Electronic Address',
          'XRechnung 3.0 requires Buyer URIUniversalCommunication/URIID (BT-49) with schemeID (e.g., EM).',
          buyerUri?.line || buyer.line,
          1,
          'Add <ram:URIUniversalCommunication><ram:URIID schemeID="EM">ap@buyer.de</ram:URIID></ram:URIUniversalCommunication>.'
        );
      }
    } else if (!buyerUriScheme) {
      add(
        'error',
        'BR-63',
        'Missing schemeID on Buyer Electronic Address (BT-49)',
        'Buyer URIUniversalCommunication/URIID (BT-49) must specify a non-empty EAS schemeID attribute (BR-63).',
        buyerUri.line,
        buyerUri.column,
        'Add schemeID="EM" (or another valid CEF EAS code) to Buyer <ram:URIID>.'
      );
    } else if (!VALID_EAS_SCHEMES.has(buyerUriScheme)) {
      add(
        'error',
        'BR-63',
        'Invalid EAS schemeID on Buyer Electronic Address (BT-49)',
        `Buyer URIUniversalCommunication/URIID schemeID="${buyerUriScheme}" is not in the official CEF EAS code list (BR-63).`,
        buyerUri.line,
        buyerUri.column,
        'Use a valid CEF EAS schemeID such as EM, 0204, 0208, 9925, or 0088.'
      );
    }
  }

  // Settlement checks: BT-5, BR-DE-1, BT-81/BT-84, BT-20/BT-9, BR-DE-18, Monetary Summation
  if (!settlement) {
    add('error', 'CII-STRUCT-003', 'Missing ApplicableHeaderTradeSettlement', 'Missing <ram:ApplicableHeaderTradeSettlement>.', tx.line, 1);
    return { findings, meta: { profile: profile.kind, summary } };
  }

  const currencyNode = child(settlement, 'InvoiceCurrencyCode');
  const currency = textOf(currencyNode);
  if (!currency || !/^[A-Z]{3}$/.test(currency)) {
    add('error', 'BT-5', 'Missing or invalid Currency Code', `InvoiceCurrencyCode (BT-5) must be a 3-letter ISO-4217 code (found "${currency}").`, currencyNode?.line || settlement.line, 1, 'Use e.g. EUR.');
  }

  // BR-DE-1 & BT-81/BT-84 Payment Means + IBAN MOD-97
  const paymentMeansList = children(settlement, 'SpecifiedTradeSettlementPaymentMeans');
  if (paymentMeansList.length === 0) {
    if (enforceGerman) {
      add(
        'error',
        'BR-DE-1',
        'Missing Payment Instructions (BG-16)',
        'XRechnung BR-DE-1 requires at least one <ram:SpecifiedTradeSettlementPaymentMeans> element.',
        settlement.line,
        1,
        'Add SpecifiedTradeSettlementPaymentMeans with TypeCode 58 (SEPA Credit Transfer) and PayeePartyCreditorFinancialAccount/IBANID.'
      );
    } else {
      add('warning', 'BG-16', 'Missing Payment Instructions', 'No SpecifiedTradeSettlementPaymentMeans provided.', settlement.line, 1);
    }
  } else {
    for (const pm of paymentMeansList) {
      const pmCodeNode = child(pm, 'TypeCode');
      const pmCode = textOf(pmCodeNode);
      if (!pmCode) {
        add('error', 'BT-81', 'Missing Payment Means TypeCode', 'SpecifiedTradeSettlementPaymentMeans/TypeCode (BT-81) is required.', pm.line, 1);
        continue;
      }
      const ibanNode = path(pm, ['PayeePartyCreditorFinancialAccount', 'IBANID']);
      const ibanRaw = textOf(ibanNode);
      if (SEPA_CREDIT_TRANSFER_CODES.has(pmCode)) {
        if (!ibanRaw) {
          add(
            'error',
            'BT-84',
            'Missing Payee IBAN for Credit Transfer',
            `Payment means TypeCode="${pmCode}" (Credit Transfer / SEPA) requires PayeePartyCreditorFinancialAccount/IBANID (BT-84) per BR-DE-23.`,
            pm.line,
            1,
            'Provide a valid Payee IBAN inside <ram:PayeePartyCreditorFinancialAccount><ram:IBANID>.'
          );
        } else {
          const check = validateIban(ibanRaw);
          if (!check.valid) {
            add(
              'error',
              'BT-84',
              'Invalid Payee IBAN',
              `Payee IBAN "${ibanRaw}" failed validation: ${check.reason}.`,
              ibanNode.line,
              ibanNode.column,
              'Verify the IBAN check digits (ISO 13616 MOD-97) and country length.'
            );
          }
        }
      } else if (ibanRaw) {
        const check = validateIban(ibanRaw);
        if (!check.valid) {
          add('error', 'BT-84', 'Invalid Payee IBAN', `Payee IBAN "${ibanRaw}" failed validation: ${check.reason}.`, ibanNode.line, ibanNode.column);
        }
      }
    }
  }

  // Monetary summation & line items math
  const lineItems = children(tx, 'IncludedSupplyChainTradeLineItem');
  if (lineItems.length === 0) {
    add('error', 'BG-25', 'Missing Invoice Line Items', 'An invoice must contain at least one <ram:IncludedSupplyChainTradeLineItem> (BG-25).', tx.line, 1);
  }

  let computedLineSum = ZERO;
  let lineSumValid = true;
  for (let idx = 0; idx < lineItems.length; idx++) {
    const li = lineItems[idx];
    const lineId = textOf(path(li, ['AssociatedDocumentLineDocument', 'LineID'])) || `#${idx + 1}`;
    const lineNetNode = path(li, ['SpecifiedLineTradeSettlement', 'SpecifiedTradeSettlementLineMonetarySummation', 'LineTotalAmount']);
    const lineNet = parseDecimal(textOf(lineNetNode));
    if (lineNet === null) {
      add('error', 'BT-131', 'Missing or invalid Line Net Amount', `Line ${lineId}: missing or non-numeric LineTotalAmount (BT-131).`, lineNetNode?.line || li.line, 1);
      lineSumValid = false;
    } else {
      computedLineSum += lineNet;
    }
    const qtyNode = path(li, ['SpecifiedLineTradeDelivery', 'BilledQuantity']);
    const qty = parseDecimal(textOf(qtyNode));
    if (qty === null) {
      add('error', 'BT-129', 'Missing or invalid Billed Quantity', `Line ${lineId}: missing or non-numeric BilledQuantity (BT-129).`, qtyNode?.line || li.line, 1);
    }
    const netPriceNode = path(li, ['SpecifiedLineTradeAgreement', 'NetPriceProductTradePrice', 'ChargeAmount']);
    const netPrice = parseDecimal(textOf(netPriceNode));
    if (netPrice === null) {
      add('error', 'BT-146', 'Missing or invalid Item Net Price', `Line ${lineId}: missing or non-numeric NetPriceProductTradePrice/ChargeAmount (BT-146).`, netPriceNode?.line || li.line, 1);
    } else if (netPrice < ZERO) {
      add('error', 'BT-146', 'Negative Item Net Price', `Line ${lineId}: Item Net Price (BT-146) must not be negative (${textOf(netPriceNode)}).`, netPriceNode.line, netPriceNode.column);
    }
  }

  // Document-level Allowances & Charges (BG-20 / BG-21)
  const docAllowCharges = children(settlement, 'SpecifiedTradeAllowanceCharge');
  let sumDocAllowances = ZERO;
  let sumDocCharges = ZERO;
  let docAcValid = true;
  for (const ac of docAllowCharges) {
    const ind = textOf(path(ac, ['ChargeIndicator', 'Indicator'])).toLowerCase();
    const amtNode = child(ac, 'ActualAmount');
    const amt = parseDecimal(textOf(amtNode));
    if (amt === null) {
      add(
        'error',
        ind === 'true' ? 'BT-99' : 'BT-92',
        'Invalid document AllowanceCharge ActualAmount',
        `SpecifiedTradeAllowanceCharge/ActualAmount is missing or non-numeric ("${textOf(amtNode)}").`,
        amtNode?.line || ac.line,
        amtNode?.column || 1
      );
      docAcValid = false;
    } else if (ind === 'true') {
      sumDocCharges += amt;
    } else if (ind === 'false') {
      sumDocAllowances += amt;
    }
  }

  const monetary = child(settlement, 'SpecifiedTradeSettlementHeaderMonetarySummation');
  let duePayableVal = null;

  if (!monetary) {
    add('error', 'BG-22', 'Missing Monetary Summation', 'Missing <ram:SpecifiedTradeSettlementHeaderMonetarySummation> (BG-22).', settlement.line, 1);
  } else {
    const parseOptionalAmount = (node, ruleId, fieldName) => {
      if (!node) return { value: ZERO, valid: true };
      const val = parseDecimal(textOf(node));
      if (val === null) {
        add(
          'error',
          ruleId,
          `Invalid ${fieldName}`,
          `${fieldName} (${ruleId}) is present but has an invalid decimal value "${textOf(node)}".`,
          node.line,
          node.column,
          `Provide a valid decimal amount for ${fieldName} or omit the element if not applicable.`
        );
        return { value: ZERO, valid: false };
      }
      return { value: val, valid: true };
    };

    const lineTotalNode = child(monetary, 'LineTotalAmount');
    const chargeTotalNode = child(monetary, 'ChargeTotalAmount');
    const allowanceTotalNode = child(monetary, 'AllowanceTotalAmount');
    const taxBasisNode = child(monetary, 'TaxBasisTotalAmount');
    const taxTotalNode = child(monetary, 'TaxTotalAmount');
    const grandTotalNode = child(monetary, 'GrandTotalAmount');
    const prepaidNode = child(monetary, 'TotalPrepaidAmount');
    const roundingNode = child(monetary, 'RoundingAmount');
    const duePayableNode = child(monetary, 'DuePayableAmount');

    const lineTotal = parseDecimal(textOf(lineTotalNode));
    const chargeParsed = parseOptionalAmount(chargeTotalNode, 'BT-108', 'ChargeTotalAmount');
    const allowanceParsed = parseOptionalAmount(allowanceTotalNode, 'BT-107', 'AllowanceTotalAmount');
    const taxBasis = parseDecimal(textOf(taxBasisNode));
    const taxTotalParsed = parseOptionalAmount(taxTotalNode, 'BT-110', 'TaxTotalAmount');
    const grandTotal = parseDecimal(textOf(grandTotalNode));
    const prepaidParsed = parseOptionalAmount(prepaidNode, 'BT-113', 'TotalPrepaidAmount');
    const roundingParsed = parseOptionalAmount(roundingNode, 'BT-114', 'RoundingAmount');
    duePayableVal = parseDecimal(textOf(duePayableNode));

    const chargeTotal = chargeParsed.value;
    const allowanceTotal = allowanceParsed.value;
    const taxTotal = taxTotalParsed.value;
    const prepaid = prepaidParsed.value;
    const rounding = roundingParsed.value;

    if (lineTotal === null) {
      add('error', 'BT-106', 'Missing LineTotalAmount', 'Missing or invalid LineTotalAmount (BT-106).', monetary.line, 1);
    } else if (lineSumValid && lineItems.length > 0 && roundToCents(lineTotal) !== roundToCents(computedLineSum)) {
      add(
        'error',
        'BR-CO-10',
        'LineTotalAmount does not match sum of line net amounts',
        `BT-106 LineTotalAmount (${formatDecimal(lineTotal)}) != sum of line BT-131 amounts (${formatDecimal(computedLineSum)}), diff=${formatDecimal(absDiff(lineTotal, computedLineSum))}.`,
        lineTotalNode.line,
        lineTotalNode.column,
        `Set LineTotalAmount to ${formatDecimal(computedLineSum)}.`
      );
    }

    if (allowanceTotalNode && allowanceParsed.valid && docAcValid && roundToCents(allowanceTotal) !== roundToCents(sumDocAllowances)) {
      add(
        'error',
        'BR-CO-11',
        'AllowanceTotalAmount mismatch',
        `BT-107 AllowanceTotalAmount (${formatDecimal(allowanceTotal)}) != sum of document allowances (${formatDecimal(sumDocAllowances)}).`,
        allowanceTotalNode.line,
        allowanceTotalNode.column
      );
    }

    if (chargeTotalNode && chargeParsed.valid && docAcValid && roundToCents(chargeTotal) !== roundToCents(sumDocCharges)) {
      add(
        'error',
        'BR-CO-12',
        'ChargeTotalAmount mismatch',
        `BT-108 ChargeTotalAmount (${formatDecimal(chargeTotal)}) != sum of document charges (${formatDecimal(sumDocCharges)}).`,
        chargeTotalNode.line,
        chargeTotalNode.column
      );
    }

    if (taxBasis === null) {
      add('error', 'BT-109', 'Missing TaxBasisTotalAmount', 'Missing or invalid TaxBasisTotalAmount (BT-109).', monetary.line, 1);
    } else if (lineTotal !== null && allowanceParsed.valid && chargeParsed.valid) {
      const expectedBasis = lineTotal - allowanceTotal + chargeTotal;
      if (roundToCents(taxBasis) !== roundToCents(expectedBasis)) {
        add(
          'error',
          'BR-CO-13',
          'TaxBasisTotalAmount math mismatch',
          `BT-109 TaxBasisTotalAmount (${formatDecimal(taxBasis)}) != BT-106 (${formatDecimal(lineTotal)}) - Allowances (${formatDecimal(allowanceTotal)}) + Charges (${formatDecimal(chargeTotal)}) = ${formatDecimal(expectedBasis)}.`,
          taxBasisNode.line,
          taxBasisNode.column,
          `Update TaxBasisTotalAmount to ${formatDecimal(expectedBasis)}.`
        );
      }
    }

    // VAT Breakdown check (BR-45, BR-46, BR-S-09, BR-CO-14)
    const taxGroups = children(settlement, 'ApplicableTradeTax');
    if (taxGroups.length > 0) {
      let sumCalcTax = ZERO;
      let sumBasisTax = ZERO;
      let taxGroupsComplete = true;
      let taxBasisComplete = true;
      for (const tg of taxGroups) {
        const calcNode = child(tg, 'CalculatedAmount');
        const basisNode = child(tg, 'BasisAmount');
        const rateNode = child(tg, 'RateApplicablePercent');
        const calcAmt = parseDecimal(textOf(calcNode));
        const basisAmt = parseDecimal(textOf(basisNode));
        const ratePct = parseDecimal(textOf(rateNode));
        if (basisAmt === null) {
          add(
            'error',
            'BR-45',
            'Missing or invalid ApplicableTradeTax/BasisAmount',
            'Each VAT breakdown (ApplicableTradeTax) must specify a valid BasisAmount (BT-116).',
            basisNode?.line || tg.line,
            basisNode?.column || 1
          );
          taxBasisComplete = false;
        } else {
          sumBasisTax += basisAmt;
        }
        if (calcAmt === null) {
          add(
            'error',
            'BR-46',
            'Missing or invalid ApplicableTradeTax/CalculatedAmount',
            'Each VAT breakdown (ApplicableTradeTax) must specify a valid CalculatedAmount (BT-117).',
            calcNode?.line || tg.line,
            calcNode?.column || 1
          );
          taxGroupsComplete = false;
          continue;
        }
        sumCalcTax += calcAmt;
        if (basisAmt !== null && ratePct !== null) {
          // ratePct (10^4) * basisAmt (10^4) = value in 10^-10; round half-away-from-zero to exact cents (10^8)
          const rawTaxProd = basisAmt * ratePct;
          const absTaxProd = rawTaxProd < 0n ? -rawTaxProd : rawTaxProd;
          const expectedCalc = (rawTaxProd < 0n ? -1n : 1n) * ((absTaxProd + 50000000n) / 100000000n) * CENT;
          if (roundToCents(calcAmt) !== expectedCalc) {
            add(
              'warning',
              'BR-S-09',
              'VAT category calculated tax mismatch',
              `ApplicableTradeTax CalculatedAmount (${formatDecimal(calcAmt)}) deviates from BasisAmount (${formatDecimal(basisAmt)}) * ${formatDecimal(ratePct)}% = ${formatDecimal(expectedCalc)}.`,
              calcNode.line,
              calcNode.column
            );
          }
        }
      }
      if (taxGroupsComplete && taxTotalNode && taxTotalParsed.valid && roundToCents(taxTotal) !== roundToCents(sumCalcTax)) {
        add(
          'error',
          'BR-CO-14',
          'TaxTotalAmount does not match sum of VAT breakdown',
          `BT-110 TaxTotalAmount (${formatDecimal(taxTotal)}) != sum of ApplicableTradeTax/CalculatedAmount (${formatDecimal(sumCalcTax)}).`,
          taxTotalNode.line,
          taxTotalNode.column,
          `Set TaxTotalAmount to ${formatDecimal(sumCalcTax)}.`
        );
      }
      if (taxBasisComplete && taxBasis !== null && sumBasisTax !== ZERO && roundToCents(taxBasis) !== roundToCents(sumBasisTax)) {
        add(
          'warning',
          'BT-109',
          'TaxBasisTotalAmount differs from VAT breakdown basis sum',
          `BT-109 TaxBasisTotalAmount (${formatDecimal(taxBasis)}) != sum of ApplicableTradeTax/BasisAmount (${formatDecimal(sumBasisTax)}).`,
          taxBasisNode.line,
          taxBasisNode.column
        );
      }
    }

    if (grandTotal === null) {
      add('error', 'BT-112', 'Missing GrandTotalAmount', 'Missing or invalid GrandTotalAmount (BT-112).', monetary.line, 1);
    } else if (taxBasis !== null && taxTotalParsed.valid) {
      const expectedGrand = taxBasis + taxTotal;
      if (roundToCents(grandTotal) !== roundToCents(expectedGrand)) {
        add(
          'error',
          'BR-CO-15',
          'GrandTotalAmount does not equal Net + Tax',
          `BT-112 GrandTotalAmount (${formatDecimal(grandTotal)}) != BT-109 (${formatDecimal(taxBasis)}) + BT-110 (${formatDecimal(taxTotal)}) = ${formatDecimal(expectedGrand)}.`,
          grandTotalNode.line,
          grandTotalNode.column,
          `Set GrandTotalAmount to ${formatDecimal(expectedGrand)}.`
        );
      }
    }

    if (duePayableVal === null) {
      add('error', 'BT-115', 'Missing DuePayableAmount', 'Missing or invalid DuePayableAmount (BT-115).', monetary.line, 1);
    } else if (grandTotal !== null && prepaidParsed.valid && roundingParsed.valid) {
      const expectedDue = grandTotal - prepaid + rounding;
      if (roundToCents(duePayableVal) !== roundToCents(expectedDue)) {
        add(
          'error',
          'BR-CO-16',
          'DuePayableAmount math mismatch',
          `BT-115 DuePayableAmount (${formatDecimal(duePayableVal)}) != BT-112 (${formatDecimal(grandTotal)}) - Prepaid (${formatDecimal(prepaid)}) + Rounding (${formatDecimal(rounding)}) = ${formatDecimal(expectedDue)}.`,
          duePayableNode.line,
          duePayableNode.column,
          `Set DuePayableAmount to ${formatDecimal(expectedDue)}.`
        );
      }
    }
  }

  // BT-20 / BT-9 / BR-CO-25 / BR-DE-18 Payment Terms & Due Date
  const paymentTerms = children(settlement, 'SpecifiedTradePaymentTerms');
  let hasTermDesc = false;
  let hasDueDate = false;
  for (const pt of paymentTerms) {
    const descNode = child(pt, 'Description');
    const desc = textOf(descNode);
    if (desc) {
      hasTermDesc = true;
      // BR-DE-18 Skonto syntax validation if #SKONTO# is present
      if (desc.includes('#SKONTO#')) {
        const skontoLines = desc.split(/\r?\n/).filter((l) => l.includes('#SKONTO#'));
        for (const sl of skontoLines) {
          if (!/^#SKONTO#TAGE=\d+#PROZENT=\d+\.\d{2}(?:#BASISBETRAG=-?\d+\.\d{2})?#$/.test(sl.trim())) {
            add(
              'error',
              'BR-DE-18',
              'Invalid XRechnung Skonto syntax in BT-20',
              `Skonto term "${sl.trim()}" does not match XRechnung BR-DE-18 grammar (#SKONTO#TAGE=N#PROZENT=X.XX#).`,
              descNode.line,
              descNode.column,
              'Format Skonto strictly as #SKONTO#TAGE=14#PROZENT=2.00# (dot decimal, trailing #).'
            );
          }
        }
      }
    }
    const dueNode = path(pt, ['DueDateDateTime', 'DateTimeString']);
    const dueStr = textOf(dueNode);
    if (dueStr) {
      hasDueDate = true;
      if (!isValidYyyyMmDd(dueStr)) {
        add('error', 'BT-9', 'Invalid Payment Due Date', `DueDateDateTime "${dueStr}" is not a valid YYYYMMDD calendar date.`, dueNode.line, dueNode.column);
      } else if (isValidYyyyMmDd(issueDate) && dueStr < issueDate) {
        add('warning', 'BT-9', 'Due Date precedes Issue Date', `Payment due date (${dueStr}) is earlier than invoice issue date (${issueDate}).`, dueNode.line, dueNode.column);
      }
    }
  }

  if (duePayableVal !== null && duePayableVal > ZERO && !hasTermDesc && !hasDueDate) {
    add(
      'error',
      'BR-CO-25',
      'Missing Payment Due Date (BT-9) or Payment Terms (BT-20)',
      'When DuePayableAmount (BT-115) > 0, either Payment Due Date (BT-9) or Payment Terms Description (BT-20) must be present.',
      settlement.line,
      1,
      'Add <ram:SpecifiedTradePaymentTerms> with <ram:Description> or <ram:DueDateDateTime>.'
    );
  }

  return {
    findings,
    meta: {
      profile: profile.kind,
      specificationId: specId,
      germanStrict: enforceGerman,
      summary,
    },
  };
}
