/**
 * OASIS UBL 2.1 Invoice & CreditNote Static Linter
 * Supports XRechnung 3.0.2 UBL, Peppol BIS Billing 3.0 (including Belgium 2026 B2B mandate),
 * and EN 16931 UBL 2.1 with zero external dependencies and exact BigInt monetary closure.
 *
 * Covers:
 * - XML well-formedness & XXE blocking
 * - XRechnung BR-DE-1/2/3/4/8/9/15/16/17/18/21/23
 * - Peppol PEPPOL-EN16931-R001/R003/R004/R008/R010/R020/R051/R061/R101/R120 + CEF EAS EndpointID@schemeID
 * - EN 16931 BR-CO-10/13/14/15/16/25, BT-1..BT-151, EU VAT IDs (DE/BE/FR), ISO 13616 IBAN MOD-97
 */

import { parseXml, child, children, path, textOf, boundNamespace } from '../shared/xml-lite.mjs';
import { parseDecimal, roundToCents, formatDecimal, absDiff, CENT, ZERO } from '../shared/decimal.mjs';
import { validateIban, VALID_EAS_SCHEMES } from './rules-cii.mjs';

export { VALID_EAS_SCHEMES };

const UBL_INVOICE_NS = 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2';
const UBL_CREDITNOTE_NS = 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2';

const ALLOWED_XR_INVOICE_CODES = new Set(['326', '380', '384', '389', '875', '876', '877']);
const ALLOWED_XR_CREDITNOTE_CODES = new Set(['381']);
const ALLOWED_EN16931_INVOICE_CODES = new Set([
  '71', '80', '82', '84', '102', '218', '219', '326', '331', '380', '382', '383',
  '384', '386', '388', '389', '393', '395', '553', '575', '623', '780', '817',
  '870', '875', '876', '877', '751',
]);
const ALLOWED_EN16931_CREDITNOTE_CODES = new Set(['81', '83', '381', '396', '532']);
const CREDIT_TRANSFER_ACCOUNT_REQUIRED_CODES = new Set(['30', '31', '58']);
const IBAN_REQUIRED_PAYMENT_CODES = new Set(['58', '59']);
const DIRECT_DEBIT_MANDATE_CODES = new Set(['49', '59']);
const ALLOWED_VAT_CATEGORIES = new Set(['S', 'Z', 'E', 'AE', 'K', 'G', 'O', 'L', 'M']);
const ZERO_RATE_EXEMPT_CATEGORIES = new Set(['E', 'AE', 'K', 'G', 'O']);

const PEPPOL_BIS3_CUST_RE =
  /^urn:cen\.eu:en16931:2017#compliant#urn:fdc:peppol\.eu:2017:poacc:billing:3\.0(?:#(?:compliant|conformant)#[^\s#]+)*$/;
const XRECHNUNG_CUST_RE =
  /^urn:cen\.eu:en16931:2017#compliant#urn:(?:xeinkauf\.de|xoev-de):kosit:(?:standard:)?xrechnung_3\.0(?:\.\d+)?(?:#(?:compliant|conformant)#[^\s#]+)*$/;
const EN16931_CUST_RE =
  /^urn:cen\.eu:en16931:2017(?:#(?:compliant|conformant)#[^\s#]+)*$/;

/**
 * Validate YYYY-MM-DD calendar date (UBL ISO-8601 date format).
 * @param {string} str
 */
export function isValidIsoDate(str) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const y = Number(str.slice(0, 4));
  const m = Number(str.slice(5, 7));
  const d = Number(str.slice(8, 10));
  if (y < 1900 || y > 2199 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Detect UBL profile from CustomizationID (BT-24) and ProfileID (BT-23),
 * keeping profile detection decoupled from CustomizationID validity checks.
 */
function detectUblProfile(customizationId, profileId) {
  const c = (customizationId || '').trim();
  const cLow = c.toLowerCase();
  const pLow = (profileId || '').trim().toLowerCase();
  const validXRechnungCust = XRECHNUNG_CUST_RE.test(c);
  const validPeppolCust = PEPPOL_BIS3_CUST_RE.test(c);
  const validEn16931Cust = EN16931_CUST_RE.test(c);
  const profilePointsToPeppol = pLow.includes('peppol');

  if (validXRechnungCust || cLow.includes('xrechnung')) {
    return {
      kind: 'xrechnung-ubl',
      isGermanStrict: true,
      isPeppol: profilePointsToPeppol || cLow.includes('peppol'),
      validXRechnungCust,
      validPeppolCust,
      validEn16931Cust,
    };
  }
  if (validPeppolCust || cLow.includes('peppol') || profilePointsToPeppol) {
    return {
      kind: 'peppol-bis-3',
      isGermanStrict: false,
      isPeppol: true,
      validXRechnungCust,
      validPeppolCust,
      validEn16931Cust,
    };
  }
  if (validEn16931Cust) {
    return {
      kind: 'en16931-ubl',
      isGermanStrict: false,
      isPeppol: false,
      validXRechnungCust,
      validPeppolCust,
      validEn16931Cust,
    };
  }
  return {
    kind: 'unknown',
    isGermanStrict: false,
    isPeppol: false,
    validXRechnungCust: false,
    validPeppolCust: false,
    validEn16931Cust: false,
  };
}

/**
 * Extract normalized summary from a UBL 2.1 Invoice or CreditNote root node.
 * Matches extractCiiSummary shape so PDF anti-tampering can also cross-check UBL XML.
 * @param {object} root
 */
export function extractUblSummary(root) {
  const isCreditNote = root.name === 'CreditNote';
  const monetary = child(root, 'LegalMonetaryTotal');
  const taxTotals = children(root, 'TaxTotal');
  const mainTaxTotal = taxTotals[0] || null;
  const paymentMeansList = children(root, 'PaymentMeans');
  const ibans = [];
  for (const pm of paymentMeansList) {
    const accId = path(pm, ['PayeeFinancialAccount', 'ID']);
    const iban = textOf(accId);
    if (iban) ibans.push({ value: iban.replace(/\s+/g, '').toUpperCase(), line: accId.line });
  }

  return {
    documentType: isCreditNote ? 'CreditNote' : 'Invoice',
    specificationId: textOf(child(root, 'CustomizationID')),
    profileId: textOf(child(root, 'ProfileID')),
    invoiceNumber: textOf(child(root, 'ID')),
    typeCode: textOf(child(root, isCreditNote ? 'CreditNoteTypeCode' : 'InvoiceTypeCode')),
    issueDate: textOf(child(root, 'IssueDate')),
    currency: textOf(child(root, 'DocumentCurrencyCode')),
    buyerReference: textOf(child(root, 'BuyerReference')),
    sellerName:
      textOf(path(root, ['AccountingSupplierParty', 'Party', 'PartyLegalEntity', 'RegistrationName'])) ||
      textOf(path(root, ['AccountingSupplierParty', 'Party', 'PartyName', 'Name'])),
    buyerName:
      textOf(path(root, ['AccountingCustomerParty', 'Party', 'PartyLegalEntity', 'RegistrationName'])) ||
      textOf(path(root, ['AccountingCustomerParty', 'Party', 'PartyName', 'Name'])),
    lineTotal: textOf(child(monetary, 'LineExtensionAmount')),
    taxBasisTotal: textOf(child(monetary, 'TaxExclusiveAmount')),
    taxTotal: textOf(child(mainTaxTotal, 'TaxAmount')),
    grandTotal: textOf(child(monetary, 'TaxInclusiveAmount')),
    duePayable: textOf(child(monetary, 'PayableAmount')),
    ibans,
  };
}

/**
 * Validate OASIS UBL 2.1 Invoice or CreditNote XML string.
 * @param {string} xmlText
 * @param {{ strictGerman?: boolean, strictPeppol?: boolean }} [opts]
 * @returns {{ findings: Array<object>, meta: object }}
 */
export function lintUblXml(xmlText, opts = {}) {
  const findings = [];
  const add = (severity, ruleId, ruleName, message, line = 1, column = 1, hint = '') => {
    findings.push({
      severity,
      ruleId,
      ruleName,
      category: 'ubl-einvoice',
      line,
      column,
      message,
      hint,
    });
  };

  if (typeof xmlText !== 'string' || xmlText.trim().length === 0) {
    add('error', 'XML-001', 'Empty XML document', 'Input XML file is empty.', 1, 1, 'Provide a valid UBL 2.1 Invoice or CreditNote XML.');
    return { findings, meta: { profile: 'unknown' } };
  }

  const parsed = parseXml(xmlText);
  for (const err of parsed.errors) {
    add('error', 'XML-SYNTAX', 'XML well-formedness error', err.message, err.line, err.column, 'Fix XML syntax before business-rule validation.');
  }
  if (!parsed.root) {
    return { findings, meta: { profile: 'unknown' } };
  }

  const root = parsed.root;
  if (root.name !== 'Invoice' && root.name !== 'CreditNote') {
    add(
      'error',
      'UBL-ROOT-001',
      'Invalid UBL root element',
      `Expected UBL 2.1 root element <Invoice> or <CreditNote>, found <${root.rawName}>.`,
      root.line,
      root.column,
      'Ensure the XML uses OASIS UBL 2.1 Invoice-2 or CreditNote-2 schema.'
    );
    return { findings, meta: { profile: 'unknown', rootElement: root.rawName } };
  }

  const isCreditNote = root.name === 'CreditNote';
  const expectedNs = isCreditNote ? UBL_CREDITNOTE_NS : UBL_INVOICE_NS;
  const rootNs = boundNamespace(root);
  if (rootNs !== expectedNs) {
    add(
      'error',
      'UBL-NS-001',
      'Invalid OASIS UBL 2.1 root namespace',
      `Root <${root.rawName}> must be bound to OASIS UBL 2.1 namespace "${expectedNs}" (found "${rootNs || '<unbound>'}").`,
      root.line,
      root.column,
      `Bind <${root.rawName}> to "${expectedNs}" via xmlns or its namespace prefix.`
    );
  }

  const summary = extractUblSummary(root);

  // BT-24 CustomizationID & BT-23 ProfileID
  const custNode = child(root, 'CustomizationID');
  const custId = textOf(custNode);
  const profNode = child(root, 'ProfileID');
  const profId = textOf(profNode);
  const profile = detectUblProfile(custId, profId);
  const enforceGerman = Boolean(opts.strictGerman || profile.isGermanStrict);
  const enforcePeppol = Boolean(opts.strictPeppol || profile.isPeppol);

  // PEPPOL-EN16931-R008: Document MUST not contain empty leaf elements (no children, no text, no attributes)
  if (enforcePeppol) {
    const checkEmptyElements = (node) => {
      if (!node) return;
      if (
        node !== root &&
        node.children.length === 0 &&
        node.text.trim() === '' &&
        Object.keys(node.attrs || {}).length === 0
      ) {
        add(
          'error',
          'PEPPOL-EN16931-R008',
          'Empty XML element not allowed in Peppol',
          `Element <${node.rawName}> must not be empty (PEPPOL-EN16931-R008).`,
          node.line,
          node.column,
          `Remove empty <${node.rawName}> or provide a non-empty value.`
        );
      }
      for (const c of node.children) checkEmptyElements(c);
    };
    checkEmptyElements(root);
  }

  if (!custId) {
    add(
      'error',
      'BT-24',
      'Missing CustomizationID',
      'Missing mandatory <cbc:CustomizationID> (BT-24).',
      root.line,
      1,
      'Set CustomizationID to XRechnung 3.0 URN or Peppol BIS Billing 3.0 URN.'
    );
  } else {
    const isPeppolStrictFailure = Boolean(opts.strictPeppol && !profile.validPeppolCust);
    const isPeppolProfileBadCust =
      enforcePeppol && !profile.validPeppolCust && !(profile.kind === 'xrechnung-ubl' && profile.validXRechnungCust);
    if (isPeppolStrictFailure || isPeppolProfileBadCust) {
      add(
        'error',
        'PEPPOL-EN16931-R004',
        'Invalid Peppol BIS Billing 3.0 CustomizationID',
        `CustomizationID "${custId}" does not match the mandatory Peppol BIS Billing 3.0 specification identifier (urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0).`,
        custNode.line,
        custNode.column,
        'Set <cbc:CustomizationID> to urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0.'
      );
    } else if (enforceGerman && !profile.validXRechnungCust && !profile.validPeppolCust) {
      add(
        'error',
        'BR-DE-21',
        'Invalid XRechnung 3.0 CustomizationID URN',
        `CustomizationID "${custId}" does not match a valid XRechnung 3.0 specification identifier.`,
        custNode.line,
        custNode.column,
        'Set <cbc:CustomizationID> to urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0.'
      );
    } else if (!profile.validEn16931Cust) {
      add(
        'warning',
        'BR-DE-21',
        'Unrecognized UBL CustomizationID URN',
        `CustomizationID "${custId}" does not match standard XRechnung 3.0, Peppol BIS Billing 3.0, or EN 16931 URNs.`,
        custNode.line,
        custNode.column
      );
    }
  }

  if (!profId) {
    if (enforcePeppol) {
      add(
        'error',
        'PEPPOL-EN16931-R001',
        'Missing Peppol ProfileID (BT-23)',
        'Peppol BIS Billing 3.0 requires <cbc:ProfileID> (typically urn:fdc:peppol.eu:2017:poacc:billing:01:1.0).',
        root.line,
        1,
        'Add <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>.'
      );
    } else if (enforceGerman) {
      add(
        'error',
        'BT-23',
        'Missing XRechnung ProfileID (BT-23)',
        'XRechnung 3.0 requires <cbc:ProfileID> (BT-23, e.g., urn:fdc:peppol.eu:2017:poacc:billing:01:1.0).',
        root.line,
        1,
        'Add <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>.'
      );
    }
  }

  // BT-1 ID
  const idNode = child(root, 'ID');
  if (!textOf(idNode)) {
    add('error', 'BT-1', 'Missing Document ID', `${root.name} <cbc:ID> (BT-1) must not be empty.`, root.line, 1);
  }

  // BT-2 IssueDate
  const issueDateNode = child(root, 'IssueDate');
  const issueDate = textOf(issueDateNode);
  if (!issueDate) {
    add('error', 'BT-2', 'Missing IssueDate', 'Missing mandatory <cbc:IssueDate> (BT-2).', root.line, 1, 'Use YYYY-MM-DD format.');
  } else if (!isValidIsoDate(issueDate)) {
    add('error', 'BT-2', 'Invalid IssueDate calendar value', `IssueDate "${issueDate}" is not a valid YYYY-MM-DD calendar date.`, issueDateNode.line, issueDateNode.column);
  }

  // BT-9 DueDate (optional at root for Invoice, may be absent on CreditNote)
  const dueDateNode = child(root, 'DueDate');
  const dueDate = textOf(dueDateNode);
  if (dueDate) {
    if (!isValidIsoDate(dueDate)) {
      add('error', 'BT-9', 'Invalid DueDate calendar value', `DueDate "${dueDate}" is not a valid YYYY-MM-DD calendar date.`, dueDateNode.line, dueDateNode.column);
    } else if (isValidIsoDate(issueDate) && dueDate < issueDate) {
      add('warning', 'BT-9', 'DueDate precedes IssueDate', `DueDate (${dueDate}) is earlier than IssueDate (${issueDate}).`, dueDateNode.line, dueDateNode.column);
    }
  }

  // BT-3 InvoiceTypeCode / CreditNoteTypeCode
  const typeTag = isCreditNote ? 'CreditNoteTypeCode' : 'InvoiceTypeCode';
  const typeNode = child(root, typeTag);
  const typeCode = textOf(typeNode);
  if (!typeCode) {
    add('error', 'BT-3', `Missing ${typeTag}`, `Missing mandatory <cbc:${typeTag}> (BT-3).`, root.line, 1, isCreditNote ? 'Use 381 for CreditNote.' : 'Use 380 for Invoice.');
  } else {
    const allowedEn = isCreditNote ? ALLOWED_EN16931_CREDITNOTE_CODES : ALLOWED_EN16931_INVOICE_CODES;
    const allowedXr = isCreditNote ? ALLOWED_XR_CREDITNOTE_CODES : ALLOWED_XR_INVOICE_CODES;
    if (!allowedEn.has(typeCode)) {
      add('error', 'BT-3', `Invalid EN 16931 ${typeTag}`, `${typeTag} "${typeCode}" is not a valid UNCL1001 code for UBL <${root.name}>.`, typeNode.line, typeNode.column);
    } else if (enforceGerman && !allowedXr.has(typeCode)) {
      add(
        'warning',
        'BR-DE-17',
        `Non-recommended XRechnung ${typeTag}`,
        `${typeTag} "${typeCode}" is outside XRechnung BR-DE-17 recommended subset (${Array.from(allowedXr).join(', ')}; official KoSIT flag=warning).`,
        typeNode.line,
        typeNode.column
      );
    }
  }

  // BT-5 DocumentCurrencyCode
  const currencyNode = child(root, 'DocumentCurrencyCode');
  const currency = textOf(currencyNode);
  if (!currency || !/^[A-Z]{3}$/.test(currency)) {
    add('error', 'BT-5', 'Missing or invalid DocumentCurrencyCode', `DocumentCurrencyCode (BT-5) must be a 3-letter ISO-4217 code, found "${currency}".`, currencyNode?.line || root.line, 1);
  }

  // BT-10 BuyerReference / BT-13 OrderReference
  const buyerRef = textOf(child(root, 'BuyerReference'));
  const orderRef = textOf(path(root, ['OrderReference', 'ID']));
  if (!buyerRef) {
    if (enforceGerman) {
      add(
        'error',
        'BR-DE-15',
        'Missing BuyerReference (BT-10)',
        'XRechnung BR-DE-15 requires <cbc:BuyerReference> (BT-10 / Leitweg-ID or internal buyer reference).',
        root.line,
        1
      );
    } else if (enforcePeppol && !orderRef) {
      add(
        'error',
        'PEPPOL-EN16931-R003',
        'Missing BuyerReference (BT-10) or OrderReference/ID (BT-13)',
        'Peppol BIS Billing 3.0 requires either <cbc:BuyerReference> (BT-10) or <cac:OrderReference>/<cbc:ID> (BT-13).',
        root.line,
        1
      );
    }
  }

  // AccountingSupplierParty (BG-4)
  const supplierParty = path(root, ['AccountingSupplierParty', 'Party']);
  if (!supplierParty) {
    add('error', 'BG-4', 'Missing AccountingSupplierParty', 'Missing <cac:AccountingSupplierParty>/<cac:Party>.', root.line, 1);
  } else {
    const sellerName =
      textOf(path(supplierParty, ['PartyLegalEntity', 'RegistrationName'])) ||
      textOf(path(supplierParty, ['PartyName', 'Name']));
    if (!sellerName) {
      add('error', 'BT-27', 'Missing Seller Name', 'Seller PartyLegalEntity/RegistrationName (BT-27) is required.', supplierParty.line, 1);
    }

    // BT-34 Seller EndpointID + CEF EAS @schemeID
    const sellerEndpoint = child(supplierParty, 'EndpointID');
    const sellerEpVal = textOf(sellerEndpoint);
    const sellerEpScheme = sellerEndpoint?.attrs?.schemeID || '';
    if (!sellerEpVal) {
      if (enforcePeppol || enforceGerman) {
        add(
          'error',
          enforcePeppol ? 'PEPPOL-EN16931-R020' : 'BT-34',
          'Missing Seller Electronic Address (EndpointID)',
          'Seller <cbc:EndpointID schemeID="..."> (BT-34) is mandatory in Peppol BIS 3.0 and XRechnung 3.0.',
          supplierParty.line,
          1,
          'Add <cbc:EndpointID schemeID="EM">billing@example.eu</cbc:EndpointID> or schemeID="0208" (BE KBO) / "0204" (DE Leitweg-ID).'
        );
      }
    } else if (!sellerEpScheme) {
      add('error', 'PEPPOL-EN16931-R020', 'Missing schemeID on Seller EndpointID', 'Seller EndpointID must carry a valid CEF EAS schemeID attribute.', sellerEndpoint.line, sellerEndpoint.column);
    } else if (!VALID_EAS_SCHEMES.has(sellerEpScheme)) {
      add(
        'error',
        'PEPPOL-EN16931-R020',
        'Invalid CEF EAS schemeID on Seller EndpointID',
        `Seller EndpointID schemeID="${sellerEpScheme}" is not in the official CEF EAS code list.`,
        sellerEndpoint.line,
        sellerEndpoint.column,
        'Use a valid EAS code such as EM, 0204 (DE), 0208 (BE KBO), 9925 (BE VAT), 0009 (FR SIRET), or 0088 (GLN).'
      );
    }

    // PostalAddress
    const sellerAddr = child(supplierParty, 'PostalAddress');
    const sellerCountry = textOf(path(sellerAddr, ['Country', 'IdentificationCode']));
    if (!sellerCountry || !/^[A-Z]{2}$/.test(sellerCountry)) {
      add('error', 'BT-40', 'Missing or invalid Seller Country Code', 'Seller PostalAddress/Country/IdentificationCode (BT-40) must be ISO 3166-1 alpha-2.', sellerAddr?.line || supplierParty.line, 1);
    }
    if (enforceGerman) {
      if (!textOf(child(sellerAddr, 'CityName'))) {
        add('error', 'BR-DE-3', 'Missing Seller CityName', 'XRechnung BR-DE-3 requires Seller PostalAddress/CityName (BT-37).', sellerAddr?.line || supplierParty.line, 1);
      }
      if (!textOf(child(sellerAddr, 'PostalZone'))) {
        add('error', 'BR-DE-4', 'Missing Seller PostalZone', 'XRechnung BR-DE-4 requires Seller PostalAddress/PostalZone (BT-38).', sellerAddr?.line || supplierParty.line, 1);
      }
    }

    // Seller TaxScheme (BT-31 / BT-32 / BR-DE-16 + EU VAT syntax)
    const taxSchemes = children(supplierParty, 'PartyTaxScheme');
    let hasTaxId = false;
    for (const ts of taxSchemes) {
      const compNode = child(ts, 'CompanyID');
      const val = textOf(compNode);
      const schemeId = textOf(path(ts, ['TaxScheme', 'ID'])).toUpperCase();
      if (val) {
        hasTaxId = true;
        if (schemeId === 'VAT') {
          if (val.startsWith('DE') && !/^DE\d{9}$/.test(val)) {
            add('error', 'BT-31', 'Invalid German VAT ID format', `Seller German VAT ID "${val}" must match DE followed by 9 digits.`, compNode.line, compNode.column);
          } else if (val.startsWith('BE') && !/^BE[01]\d{9}$/.test(val)) {
            add('error', 'BT-31', 'Invalid Belgian VAT ID format', `Seller Belgian VAT ID "${val}" must match BE0/BE1 followed by 9 digits (10 digits total).`, compNode.line, compNode.column);
          } else if (val.startsWith('FR') && !/^FR[A-Z0-9]{2}\d{9}$/.test(val)) {
            add('error', 'BT-31', 'Invalid French VAT ID format', `Seller French VAT ID "${val}" must match FR + 2 alphanumerics + 9 digits.`, compNode.line, compNode.column);
          }
        }
      }
    }
    if (!hasTaxId) {
      add('error', 'BT-31', 'Missing Seller Tax/VAT Registration', 'AccountingSupplierParty must include PartyTaxScheme/CompanyID (BT-31 or BT-32).', supplierParty.line, 1);
    }

    // BR-DE-2 Seller Contact
    const contact = child(supplierParty, 'Contact');
    if (enforceGerman) {
      const cName = textOf(child(contact, 'Name'));
      const cPhone = textOf(child(contact, 'Telephone'));
      const cEmail = textOf(child(contact, 'ElectronicMail'));
      if (!contact || !cName || !cPhone || !cEmail) {
        const missing = [];
        if (!cName) missing.push('Name (BT-41)');
        if (!cPhone) missing.push('Telephone (BT-42)');
        if (!cEmail) missing.push('ElectronicMail (BT-43)');
        add('error', 'BR-DE-2', 'Incomplete Seller Contact Details', `XRechnung BR-DE-2 requires Seller Contact with Name, Telephone, and ElectronicMail. Missing: ${missing.join(', ')}.`, contact?.line || supplierParty.line, 1);
      } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cEmail)) {
        add('error', 'BR-DE-2', 'Invalid Seller Contact Email', `Seller Contact ElectronicMail "${cEmail}" is not a valid email address.`, contact.line, 1);
      }
    }
  }

  // AccountingCustomerParty (BG-7)
  const customerParty = path(root, ['AccountingCustomerParty', 'Party']);
  if (!customerParty) {
    add('error', 'BG-7', 'Missing AccountingCustomerParty', 'Missing <cac:AccountingCustomerParty>/<cac:Party>.', root.line, 1);
  } else {
    const buyerName =
      textOf(path(customerParty, ['PartyLegalEntity', 'RegistrationName'])) ||
      textOf(path(customerParty, ['PartyName', 'Name']));
    if (!buyerName) {
      add('error', 'BT-44', 'Missing Buyer Name', 'Buyer PartyLegalEntity/RegistrationName (BT-44) is required.', customerParty.line, 1);
    }

    // BT-49 Buyer EndpointID + CEF EAS @schemeID
    const buyerEndpoint = child(customerParty, 'EndpointID');
    const buyerEpVal = textOf(buyerEndpoint);
    const buyerEpScheme = buyerEndpoint?.attrs?.schemeID || '';
    if (!buyerEpVal) {
      if (enforcePeppol || enforceGerman) {
        add(
          'error',
          enforcePeppol ? 'PEPPOL-EN16931-R010' : 'BT-49',
          'Missing Buyer Electronic Address (EndpointID)',
          'Buyer <cbc:EndpointID schemeID="..."> (BT-49) is mandatory in Peppol BIS 3.0 and XRechnung 3.0.',
          customerParty.line,
          1,
          'Add <cbc:EndpointID schemeID="EM">ap@buyer.eu</cbc:EndpointID> or schemeID="0208" (BE KBO).'
        );
      }
    } else if (!buyerEpScheme) {
      add('error', 'PEPPOL-EN16931-R010', 'Missing schemeID on Buyer EndpointID', 'Buyer EndpointID must carry a valid CEF EAS schemeID attribute.', buyerEndpoint.line, buyerEndpoint.column);
    } else if (!VALID_EAS_SCHEMES.has(buyerEpScheme)) {
      add(
        'error',
        'PEPPOL-EN16931-R010',
        'Invalid CEF EAS schemeID on Buyer EndpointID',
        `Buyer EndpointID schemeID="${buyerEpScheme}" is not in the official CEF EAS code list.`,
        buyerEndpoint.line,
        buyerEndpoint.column
      );
    }

    const buyerAddr = child(customerParty, 'PostalAddress');
    const buyerCountry = textOf(path(buyerAddr, ['Country', 'IdentificationCode']));
    if (!buyerCountry || !/^[A-Z]{2}$/.test(buyerCountry)) {
      add('error', 'BT-55', 'Missing or invalid Buyer Country Code', 'Buyer PostalAddress/Country/IdentificationCode (BT-55) must be ISO 3166-1 alpha-2.', buyerAddr?.line || customerParty.line, 1);
    }
    if (enforceGerman) {
      if (!textOf(child(buyerAddr, 'CityName'))) {
        add('error', 'BR-DE-8', 'Missing Buyer CityName', 'XRechnung BR-DE-8 requires Buyer PostalAddress/CityName (BT-52).', buyerAddr?.line || customerParty.line, 1);
      }
      if (!textOf(child(buyerAddr, 'PostalZone'))) {
        add('error', 'BR-DE-9', 'Missing Buyer PostalZone', 'XRechnung BR-DE-9 requires Buyer PostalAddress/PostalZone (BT-53).', buyerAddr?.line || customerParty.line, 1);
      }
    }
  }

  // PaymentMeans (BG-16 / BR-DE-1 / BT-84 / PEPPOL-EN16931-R061)
  const paymentMeansList = children(root, 'PaymentMeans');
  if (paymentMeansList.length === 0) {
    if (enforceGerman) {
      add('error', 'BR-DE-1', 'Missing PaymentMeans (BG-16)', 'XRechnung BR-DE-1 requires at least one <cac:PaymentMeans> element.', root.line, 1);
    }
  } else {
    for (const pm of paymentMeansList) {
      const codeNode = child(pm, 'PaymentMeansCode');
      const pmCode = textOf(codeNode);
      if (!pmCode) {
        add('error', 'BT-81', 'Missing PaymentMeansCode', 'PaymentMeans/PaymentMeansCode (BT-81) is required.', pm.line, 1);
        continue;
      }
      const ibanNode = path(pm, ['PayeeFinancialAccount', 'ID']);
      const ibanRaw = textOf(ibanNode);
      const ibanNormalized = ibanRaw.replace(/\s+/g, '').toUpperCase();
      const looksLikeIban = /^[A-Z]{2}\d{2}/.test(ibanNormalized);

      if (CREDIT_TRANSFER_ACCOUNT_REQUIRED_CODES.has(pmCode) && !ibanRaw) {
        add(
          'error',
          'BT-84',
          'Missing Payee Account ID for Credit Transfer',
          `PaymentMeansCode="${pmCode}" requires PayeeFinancialAccount/ID (BT-84) per BR-DE-23.`,
          pm.line,
          1
        );
      } else if (ibanRaw && (IBAN_REQUIRED_PAYMENT_CODES.has(pmCode) || looksLikeIban)) {
        const check = validateIban(ibanRaw);
        if (!check.valid) {
          add('error', 'BT-84', 'Invalid Payee IBAN', `Payee IBAN "${ibanRaw}" failed validation: ${check.reason}.`, ibanNode.line, ibanNode.column);
        }
      }

      if (DIRECT_DEBIT_MANDATE_CODES.has(pmCode)) {
        const mandateId = textOf(path(pm, ['PaymentMandate', 'ID']));
        if (!mandateId) {
          add(
            'error',
            'PEPPOL-EN16931-R061',
            `Missing PaymentMandate/ID for Direct Debit (${pmCode})`,
            `Direct debit (PaymentMeansCode=${pmCode}) requires PaymentMandate/ID.`,
            pm.line,
            1
          );
        }
        const payerAcctNode = path(pm, ['PaymentMandate', 'PayerFinancialAccount', 'ID']);
        const payerAcctRaw = textOf(payerAcctNode);
        if (payerAcctRaw && (IBAN_REQUIRED_PAYMENT_CODES.has(pmCode) || /^[A-Z]{2}\d{2}/.test(payerAcctRaw.replace(/\s+/g, '').toUpperCase()))) {
          const check = validateIban(payerAcctRaw);
          if (!check.valid) {
            add('error', 'BT-91', 'Invalid Debited Account IBAN', `Debited account IBAN "${payerAcctRaw}" failed validation: ${check.reason}.`, payerAcctNode.line, payerAcctNode.column);
          }
        }
      }
    }
  }

  // Helper to verify @currencyID matches DocumentCurrencyCode (PEPPOL-EN16931-R051)
  const checkCurrencyAttr = (node, fieldLabel) => {
    if (!node || !currency) return;
    const ccy = node.attrs?.currencyID;
    if (!ccy) {
      add('error', 'PEPPOL-EN16931-R051', `Missing currencyID on ${fieldLabel}`, `<${node.rawName}> must specify currencyID="${currency}".`, node.line, node.column);
    } else if (ccy !== currency) {
      add('error', 'PEPPOL-EN16931-R051', `Currency mismatch on ${fieldLabel}`, `<${node.rawName}> currencyID="${ccy}" does not match DocumentCurrencyCode "${currency}".`, node.line, node.column);
    }
  };

  // Document-level AllowanceCharge (BG-20 / BG-21)
  const docAllowCharges = children(root, 'AllowanceCharge');
  let sumDocAllowances = ZERO;
  let sumDocCharges = ZERO;
  let docAcValid = true;
  for (const ac of docAllowCharges) {
    const ind = textOf(child(ac, 'ChargeIndicator')).toLowerCase();
    const amtNode = child(ac, 'Amount');
    checkCurrencyAttr(amtNode, 'AllowanceCharge/Amount');
    const amt = parseDecimal(textOf(amtNode));
    if (amt === null) {
      add(
        'error',
        ind === 'true' ? 'BT-99' : 'BT-92',
        'Missing or invalid document AllowanceCharge/Amount',
        `Document AllowanceCharge/Amount is missing or non-numeric ("${textOf(amtNode)}").`,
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

  // Line items: InvoiceLine / CreditNoteLine (BG-25)
  const lineTag = isCreditNote ? 'CreditNoteLine' : 'InvoiceLine';
  const qtyTag = isCreditNote ? 'CreditedQuantity' : 'InvoicedQuantity';
  const lines = children(root, lineTag);
  if (lines.length === 0) {
    add('error', 'BG-25', `Missing ${lineTag} items`, `UBL <${root.name}> must contain at least one <cac:${lineTag}>.`, root.line, 1);
  }

  let computedLineSum = ZERO;
  let lineSumValid = true;
  let negativeCreditLines = 0;
  let positiveCreditLines = 0;

  for (let idx = 0; idx < lines.length; idx++) {
    const li = lines[idx];
    const lineIdNode = child(li, 'ID');
    const lineIdRaw = textOf(lineIdNode);
    const lineId = lineIdRaw || `#${idx + 1}`;
    if (!lineIdRaw) {
      add(
        'error',
        'BR-21',
        `Missing ${lineTag}/ID (BT-126)`,
        `${lineTag} #${idx + 1}: mandatory line identifier <cbc:ID> (BT-126) is missing or empty.`,
        lineIdNode?.line || li.line,
        lineIdNode?.column || 1,
        'Provide a non-empty <cbc:ID> for every line.'
      );
    }

    // PEPPOL-EN16931-R101: Line-level DocumentReference must carry DocumentTypeCode='130'
    if (enforcePeppol) {
      for (const docRef of children(li, 'DocumentReference')) {
        const dtcNode = child(docRef, 'DocumentTypeCode');
        const dtcVal = textOf(dtcNode);
        if (dtcVal !== '130') {
          add(
            'error',
            'PEPPOL-EN16931-R101',
            'Invalid or missing DocumentTypeCode on line DocumentReference',
            `${lineTag} ${lineId}: line-level <cac:DocumentReference> must contain <cbc:DocumentTypeCode>130</cbc:DocumentTypeCode> (found "${dtcVal || '<missing>'}").`,
            dtcNode?.line || docRef.line,
            dtcNode?.column || 1,
            'Set <cbc:DocumentTypeCode>130</cbc:DocumentTypeCode> on line-level DocumentReference.'
          );
        }
      }
    }

    const qtyNode = child(li, qtyTag);
    const qty = parseDecimal(textOf(qtyNode));
    if (qty === null) {
      add('error', 'BT-129', `Missing or invalid ${qtyTag}`, `${lineTag} ${lineId}: missing or non-numeric ${qtyTag}.`, qtyNode?.line || li.line, 1);
    } else if (!qtyNode.attrs?.unitCode) {
      add('warning', 'BT-130', `Missing unitCode on ${qtyTag}`, `${lineTag} ${lineId}: ${qtyTag} should carry a UN/ECE Rec 20 unitCode attribute.`, qtyNode.line, qtyNode.column);
    }

    const extNode = child(li, 'LineExtensionAmount');
    checkCurrencyAttr(extNode, `${lineTag}[${lineId}]/LineExtensionAmount`);
    const extAmt = parseDecimal(textOf(extNode));
    if (extAmt === null) {
      add('error', 'BT-131', 'Missing or invalid LineExtensionAmount', `${lineTag} ${lineId}: missing or non-numeric LineExtensionAmount.`, extNode?.line || li.line, 1);
      lineSumValid = false;
    } else {
      computedLineSum += extAmt;
      if (isCreditNote) {
        if (extAmt < ZERO) negativeCreditLines++;
        else if (extAmt > ZERO) positiveCreditLines++;
      }
    }

    const itemName = textOf(path(li, ['Item', 'Name']));
    if (!itemName) {
      add('error', 'BT-153', 'Missing Item Name', `${lineTag} ${lineId}: Item/Name (BT-153) must not be empty.`, li.line, 1);
    }

    const priceNode = path(li, ['Price', 'PriceAmount']);
    checkCurrencyAttr(priceNode, `${lineTag}[${lineId}]/Price/PriceAmount`);
    const priceAmt = parseDecimal(textOf(priceNode));
    if (priceAmt === null) {
      add('error', 'BT-146', 'Missing or invalid PriceAmount', `${lineTag} ${lineId}: missing or non-numeric Price/PriceAmount (BT-146).`, priceNode?.line || li.line, 1);
    } else if (priceAmt < ZERO) {
      add('error', 'BT-146', 'Negative Item Net Price', `${lineTag} ${lineId}: Price/PriceAmount (BT-146) must not be negative (${textOf(priceNode)}).`, priceNode.line, priceNode.column);
    }

    // Line-level AllowanceCharge (BG-27 / BG-28) & Price/BaseQuantity (BT-149)
    const lineAllowCharges = children(li, 'AllowanceCharge');
    let sumLineAllowances = ZERO;
    let sumLineCharges = ZERO;
    let lineAcValid = true;
    for (const lac of lineAllowCharges) {
      const ind = textOf(child(lac, 'ChargeIndicator')).toLowerCase();
      const lacAmtNode = child(lac, 'Amount');
      checkCurrencyAttr(lacAmtNode, `${lineTag}[${lineId}]/AllowanceCharge/Amount`);
      const lacAmt = parseDecimal(textOf(lacAmtNode));
      if (lacAmt === null) {
        add(
          'error',
          ind === 'true' ? 'BT-141' : 'BT-136',
          'Missing or invalid line AllowanceCharge/Amount',
          `${lineTag} ${lineId}: line AllowanceCharge/Amount is missing or non-numeric ("${textOf(lacAmtNode)}").`,
          lacAmtNode?.line || lac.line,
          lacAmtNode?.column || 1
        );
        lineAcValid = false;
      } else if (ind === 'true') {
        sumLineCharges += lacAmt;
      } else if (ind === 'false') {
        sumLineAllowances += lacAmt;
      }
    }

    const baseQtyNode = path(li, ['Price', 'BaseQuantity']);
    let baseQty = 10000n;
    let baseQtyValid = true;
    if (baseQtyNode) {
      const parsedBaseQty = parseDecimal(textOf(baseQtyNode));
      if (parsedBaseQty === null || parsedBaseQty <= ZERO) {
        add(
          'error',
          'BT-149',
          'Invalid Price/BaseQuantity',
          `${lineTag} ${lineId}: Price/BaseQuantity must be a positive decimal (found "${textOf(baseQtyNode)}").`,
          baseQtyNode.line,
          baseQtyNode.column
        );
        baseQtyValid = false;
      } else {
        baseQty = parsedBaseQty;
      }
    }

    // PEPPOL-EN16931-R120: LineExtensionAmount = round((Qty * Price / BaseQty) + LineCharges - LineAllowances, 2)
    if (qty !== null && priceAmt !== null && extAmt !== null && lineAcValid && baseQtyValid) {
      const totalNum = qty * priceAmt + (sumLineCharges - sumLineAllowances) * baseQty;
      const denom = 100n * baseQty;
      const absNum = totalNum < 0n ? -totalNum : totalNum;
      const expectedLineCents = (totalNum < 0n ? -1n : 1n) * ((absNum + denom / 2n) / denom) * CENT;
      if (roundToCents(extAmt) !== expectedLineCents) {
        add(
          enforcePeppol ? 'error' : 'warning',
          'PEPPOL-EN16931-R120',
          'LineExtensionAmount does not match line calculation',
          `${lineTag} ${lineId}: LineExtensionAmount (${formatDecimal(extAmt)}) != (Quantity ${formatDecimal(qty)} * Price ${formatDecimal(priceAmt)} / BaseQuantity ${formatDecimal(baseQty)}) + Charges (${formatDecimal(sumLineCharges)}) - Allowances (${formatDecimal(sumLineAllowances)}) = ${formatDecimal(expectedLineCents)}.`,
          extNode.line,
          extNode.column
        );
      }
    }
  }

  // CreditNote line sign consistency warning/error
  if (isCreditNote && negativeCreditLines > 0 && positiveCreditLines === 0) {
    add(
      'warning',
      'UBL-CN-001',
      'Negative CreditNoteLine amounts in UBL CreditNote',
      'In OASIS UBL 2.1 CreditNote (TypeCode 381), credited line amounts and PayableAmount are normally positive (the document type itself denotes credit). Verify buyer ERP sign expectations.',
      root.line,
      1
    );
  }

  // TaxTotal & TaxSubtotal (BG-23 / BR-CO-14)
  const taxTotals = children(root, 'TaxTotal');
  let primaryTaxAmt = ZERO;
  let hasPrimaryTax = false;
  if (taxTotals.length === 0) {
    add('error', 'BG-23', 'Missing TaxTotal', 'UBL invoice must include at least one <cac:TaxTotal>.', root.line, 1);
  } else {
    // Primary TaxTotal matches DocumentCurrencyCode
    const mainTax = taxTotals.find((t) => child(t, 'TaxAmount')?.attrs?.currencyID === currency) || taxTotals[0];
    const taxAmtNode = child(mainTax, 'TaxAmount');
    checkCurrencyAttr(taxAmtNode, 'TaxTotal/TaxAmount');
    const parsedTax = parseDecimal(textOf(taxAmtNode));
    if (parsedTax === null) {
      add('error', 'BT-110', 'Missing or invalid TaxTotal/TaxAmount', 'TaxTotal/TaxAmount (BT-110) must be a valid decimal.', mainTax.line, 1);
    } else {
      primaryTaxAmt = parsedTax;
      hasPrimaryTax = true;
    }

    const subtotals = children(mainTax, 'TaxSubtotal');
    if (subtotals.length === 0) {
      add('error', 'BG-23', 'Missing TaxSubtotal breakdown', 'Primary TaxTotal must contain at least one <cac:TaxSubtotal> VAT breakdown.', mainTax.line, 1);
    } else {
      let sumSubTax = ZERO;
      let sumSubBasis = ZERO;
      let subComplete = true;
      let subTaxableComplete = true;
      for (const st of subtotals) {
        const taxableNode = child(st, 'TaxableAmount');
        const subTaxNode = child(st, 'TaxAmount');
        checkCurrencyAttr(taxableNode, 'TaxSubtotal/TaxableAmount');
        checkCurrencyAttr(subTaxNode, 'TaxSubtotal/TaxAmount');
        const taxable = parseDecimal(textOf(taxableNode));
        const subTax = parseDecimal(textOf(subTaxNode));
        if (taxable === null) {
          add(
            'error',
            'BR-45',
            'Missing or invalid TaxSubtotal/TaxableAmount',
            'Each VAT breakdown (TaxSubtotal) must specify a valid TaxableAmount (BT-116).',
            taxableNode?.line || st.line,
            taxableNode?.column || 1
          );
          subTaxableComplete = false;
        } else {
          sumSubBasis += taxable;
        }
        if (subTax === null) {
          add(
            'error',
            'BR-46',
            'Missing or invalid TaxSubtotal/TaxAmount',
            'Each VAT breakdown (TaxSubtotal) must specify a valid TaxAmount (BT-117).',
            subTaxNode?.line || st.line,
            subTaxNode?.column || 1
          );
          subComplete = false;
        } else {
          sumSubTax += subTax;
        }

        const cat = child(st, 'TaxCategory');
        const catIdNode = child(cat, 'ID');
        const catId = textOf(catIdNode);
        if (!catId || !ALLOWED_VAT_CATEGORIES.has(catId)) {
          add('error', 'BT-118', 'Invalid VAT Category Code', `TaxCategory/ID "${catId}" must be one of ${Array.from(ALLOWED_VAT_CATEGORIES).join(', ')}.`, catIdNode?.line || st.line, 1);
        }

        const pctNode = child(cat, 'Percent');
        const pct = parseDecimal(textOf(pctNode));
        if (taxable !== null && subTax !== null && pct !== null) {
          const rawSubTaxProd = taxable * pct;
          const absSubTaxProd = rawSubTaxProd < 0n ? -rawSubTaxProd : rawSubTaxProd;
          const expectedSubTax = (rawSubTaxProd < 0n ? -1n : 1n) * ((absSubTaxProd + 50000000n) / 100000000n) * CENT;
          if (roundToCents(subTax) !== expectedSubTax) {
            add(
              'error',
              'BR-S-09',
              'TaxSubtotal TaxAmount mismatch',
              `TaxSubtotal TaxAmount (${formatDecimal(subTax)}) deviates from TaxableAmount (${formatDecimal(taxable)}) * ${formatDecimal(pct)}% = ${formatDecimal(expectedSubTax)}.`,
              subTaxNode.line,
              subTaxNode.column
            );
          }
        }

        if (ZERO_RATE_EXEMPT_CATEGORIES.has(catId)) {
          const reason = textOf(child(cat, 'TaxExemptionReason'));
          const reasonCode = textOf(child(cat, 'TaxExemptionReasonCode'));
          if (!reason && !reasonCode) {
            add(
              'warning',
              'BT-120',
              'Missing VAT Exemption Reason',
              `TaxCategory "${catId}" should include TaxExemptionReason (BT-120) or TaxExemptionReasonCode (BT-121).`,
              cat?.line || st.line,
              1
            );
          }
        }
      }

      if (subComplete && hasPrimaryTax && roundToCents(primaryTaxAmt) !== roundToCents(sumSubTax)) {
        add(
          'error',
          'BR-CO-14',
          'TaxTotal/TaxAmount does not equal sum of TaxSubtotal/TaxAmount',
          `BT-110 TaxAmount (${formatDecimal(primaryTaxAmt)}) != sum of TaxSubtotal/TaxAmount (${formatDecimal(sumSubTax)}).`,
          taxAmtNode.line,
          taxAmtNode.column,
          `Set TaxTotal/TaxAmount to ${formatDecimal(sumSubTax)}.`
        );
      }

      // Cross-check TaxSubtotal basis sum against TaxExclusiveAmount below
      if (subTaxableComplete) {
        mainTax._sumSubBasis = sumSubBasis;
      }
    }
  }

  // LegalMonetaryTotal (BG-22 / BR-CO-10, 11, 12, 13, 15, 16)
  const monetary = child(root, 'LegalMonetaryTotal');
  let payableVal = null;

  if (!monetary) {
    add('error', 'BG-22', 'Missing LegalMonetaryTotal', 'Missing mandatory <cac:LegalMonetaryTotal> (BG-22).', root.line, 1);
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

    const lineExtNode = child(monetary, 'LineExtensionAmount');
    const taxExclNode = child(monetary, 'TaxExclusiveAmount');
    const taxInclNode = child(monetary, 'TaxInclusiveAmount');
    const allowNode = child(monetary, 'AllowanceTotalAmount');
    const chargeNode = child(monetary, 'ChargeTotalAmount');
    const prepaidNode = child(monetary, 'PrepaidAmount');
    const roundingNode = child(monetary, 'PayableRoundingAmount');
    const payableNode = child(monetary, 'PayableAmount');

    checkCurrencyAttr(lineExtNode, 'LegalMonetaryTotal/LineExtensionAmount');
    checkCurrencyAttr(taxExclNode, 'LegalMonetaryTotal/TaxExclusiveAmount');
    checkCurrencyAttr(taxInclNode, 'LegalMonetaryTotal/TaxInclusiveAmount');
    checkCurrencyAttr(allowNode, 'LegalMonetaryTotal/AllowanceTotalAmount');
    checkCurrencyAttr(chargeNode, 'LegalMonetaryTotal/ChargeTotalAmount');
    checkCurrencyAttr(prepaidNode, 'LegalMonetaryTotal/PrepaidAmount');
    checkCurrencyAttr(roundingNode, 'LegalMonetaryTotal/PayableRoundingAmount');
    checkCurrencyAttr(payableNode, 'LegalMonetaryTotal/PayableAmount');

    const lineExt = parseDecimal(textOf(lineExtNode));
    const taxExcl = parseDecimal(textOf(taxExclNode));
    const taxIncl = parseDecimal(textOf(taxInclNode));
    const allowParsed = parseOptionalAmount(allowNode, 'BT-107', 'LegalMonetaryTotal/AllowanceTotalAmount');
    const chargeParsed = parseOptionalAmount(chargeNode, 'BT-108', 'LegalMonetaryTotal/ChargeTotalAmount');
    const prepaidParsed = parseOptionalAmount(prepaidNode, 'BT-113', 'LegalMonetaryTotal/PrepaidAmount');
    const roundingParsed = parseOptionalAmount(roundingNode, 'BT-114', 'LegalMonetaryTotal/PayableRoundingAmount');
    payableVal = parseDecimal(textOf(payableNode));

    const allowTotal = allowParsed.value;
    const chargeTotal = chargeParsed.value;
    const prepaid = prepaidParsed.value;
    const rounding = roundingParsed.value;

    if (lineExt === null) {
      add('error', 'BT-106', 'Missing LineExtensionAmount', 'Missing or invalid LegalMonetaryTotal/LineExtensionAmount (BT-106).', monetary.line, 1);
    } else if (lineSumValid && lines.length > 0 && roundToCents(lineExt) !== roundToCents(computedLineSum)) {
      add(
        'error',
        'BR-CO-10',
        'LineExtensionAmount does not match sum of lines',
        `BT-106 LineExtensionAmount (${formatDecimal(lineExt)}) != sum of ${lineTag} amounts (${formatDecimal(computedLineSum)}), diff=${formatDecimal(absDiff(lineExt, computedLineSum))}.`,
        lineExtNode.line,
        lineExtNode.column,
        `Set LineExtensionAmount to ${formatDecimal(computedLineSum)}.`
      );
    }

    if (allowNode && allowParsed.valid && docAcValid && roundToCents(allowTotal) !== roundToCents(sumDocAllowances)) {
      add('error', 'BR-CO-11', 'AllowanceTotalAmount mismatch', `AllowanceTotalAmount (${formatDecimal(allowTotal)}) != sum of document allowances (${formatDecimal(sumDocAllowances)}).`, allowNode.line, allowNode.column);
    }
    if (chargeNode && chargeParsed.valid && docAcValid && roundToCents(chargeTotal) !== roundToCents(sumDocCharges)) {
      add('error', 'BR-CO-12', 'ChargeTotalAmount mismatch', `ChargeTotalAmount (${formatDecimal(chargeTotal)}) != sum of document charges (${formatDecimal(sumDocCharges)}).`, chargeNode.line, chargeNode.column);
    }

    if (taxExcl === null) {
      add('error', 'BT-109', 'Missing TaxExclusiveAmount', 'Missing or invalid LegalMonetaryTotal/TaxExclusiveAmount (BT-109).', monetary.line, 1);
    } else if (lineExt !== null && allowParsed.valid && chargeParsed.valid) {
      const expectedExcl = lineExt - allowTotal + chargeTotal;
      if (roundToCents(taxExcl) !== roundToCents(expectedExcl)) {
        add(
          'error',
          'BR-CO-13',
          'TaxExclusiveAmount math mismatch',
          `BT-109 TaxExclusiveAmount (${formatDecimal(taxExcl)}) != BT-106 (${formatDecimal(lineExt)}) - Allowances (${formatDecimal(allowTotal)}) + Charges (${formatDecimal(chargeTotal)}) = ${formatDecimal(expectedExcl)}.`,
          taxExclNode.line,
          taxExclNode.column
        );
      }
      const mainTax = taxTotals.find((t) => child(t, 'TaxAmount')?.attrs?.currencyID === currency) || taxTotals[0];
      if (mainTax && mainTax._sumSubBasis !== undefined && roundToCents(taxExcl) !== roundToCents(mainTax._sumSubBasis)) {
        add('error', 'BR-CO-13', 'TaxExclusiveAmount differs from TaxSubtotal TaxableAmount sum', `BT-109 TaxExclusiveAmount (${formatDecimal(taxExcl)}) != sum of TaxSubtotal/TaxableAmount (${formatDecimal(mainTax._sumSubBasis)}).`, taxExclNode.line, taxExclNode.column);
      }
    }

    if (taxIncl === null) {
      add('error', 'BT-112', 'Missing TaxInclusiveAmount', 'Missing or invalid LegalMonetaryTotal/TaxInclusiveAmount (BT-112).', monetary.line, 1);
    } else if (taxExcl !== null && hasPrimaryTax) {
      const expectedIncl = taxExcl + primaryTaxAmt;
      if (roundToCents(taxIncl) !== roundToCents(expectedIncl)) {
        add(
          'error',
          'BR-CO-15',
          'TaxInclusiveAmount does not equal TaxExclusive + TaxTotal',
          `BT-112 TaxInclusiveAmount (${formatDecimal(taxIncl)}) != BT-109 (${formatDecimal(taxExcl)}) + BT-110 (${formatDecimal(primaryTaxAmt)}) = ${formatDecimal(expectedIncl)}.`,
          taxInclNode.line,
          taxInclNode.column,
          `Set TaxInclusiveAmount to ${formatDecimal(expectedIncl)}.`
        );
      }
    }

    if (payableVal === null) {
      add('error', 'BT-115', 'Missing PayableAmount', 'Missing or invalid LegalMonetaryTotal/PayableAmount (BT-115).', monetary.line, 1);
    } else if (taxIncl !== null && prepaidParsed.valid && roundingParsed.valid) {
      const expectedPayable = taxIncl - prepaid + rounding;
      if (roundToCents(payableVal) !== roundToCents(expectedPayable)) {
        add(
          'error',
          'BR-CO-16',
          'PayableAmount math mismatch',
          `BT-115 PayableAmount (${formatDecimal(payableVal)}) != BT-112 (${formatDecimal(taxIncl)}) - Prepaid (${formatDecimal(prepaid)}) + Rounding (${formatDecimal(rounding)}) = ${formatDecimal(expectedPayable)}.`,
          payableNode.line,
          payableNode.column,
          `Set PayableAmount to ${formatDecimal(expectedPayable)}.`
        );
      }
    }

    // CreditNote sign mismatch between PayableAmount and lines
    if (isCreditNote && payableVal !== null && payableVal < ZERO && positiveCreditLines > 0 && negativeCreditLines === 0) {
      add('error', 'UBL-CN-002', 'CreditNote PayableAmount sign contradicts positive lines', `PayableAmount (${formatDecimal(payableVal)}) is negative while all CreditNoteLine amounts are positive.`, payableNode.line, payableNode.column);
    }
  }

  // PaymentTerms (BT-20 / BR-CO-25 / BR-DE-18)
  const paymentTerms = children(root, 'PaymentTerms');
  let hasPaymentTermsNote = false;
  for (const pt of paymentTerms) {
    const noteNode = child(pt, 'Note');
    const note = textOf(noteNode);
    if (note) {
      hasPaymentTermsNote = true;
      if (note.includes('#SKONTO#')) {
        const skontoLines = note.split(/\r?\n/).filter((l) => l.includes('#SKONTO#'));
        for (const sl of skontoLines) {
          if (!/^#SKONTO#TAGE=\d+#PROZENT=\d+\.\d{2}(?:#BASISBETRAG=-?\d+\.\d{2})?#$/.test(sl.trim())) {
            add(
              'error',
              'BR-DE-18',
              'Invalid XRechnung Skonto syntax in PaymentTerms/Note',
              `Skonto term "${sl.trim()}" violates BR-DE-18 (#SKONTO#TAGE=N#PROZENT=X.XX#).`,
              noteNode.line,
              noteNode.column
            );
          }
        }
      }
    }
  }

  if (!isCreditNote && payableVal !== null && payableVal > ZERO && !dueDate && !hasPaymentTermsNote) {
    add(
      'error',
      'BR-CO-25',
      'Missing DueDate (BT-9) or PaymentTerms/Note (BT-20)',
      'When PayableAmount (BT-115) > 0, either <cbc:DueDate> (BT-9) or <cac:PaymentTerms>/<cbc:Note> (BT-20) must be present.',
      root.line,
      1
    );
  }

  return {
    findings,
    meta: {
      documentType: root.name,
      profile: profile.kind,
      customizationId: custId,
      profileId: profId,
      germanStrict: enforceGerman,
      peppolStrict: enforcePeppol,
      summary,
    },
  };
}
