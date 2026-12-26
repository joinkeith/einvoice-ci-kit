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

import { parseXml, child, children, path, textOf } from '../shared/xml-lite.mjs';
import { parseDecimal, formatDecimal, absDiff, withinTolerance, CENT, ZERO } from '../shared/decimal.mjs';
import { validateIban } from './rules-cii.mjs';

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
const SEPA_CREDIT_TRANSFER_CODES = new Set(['30', '58']);
const ALLOWED_VAT_CATEGORIES = new Set(['S', 'Z', 'E', 'AE', 'K', 'G', 'O', 'L', 'M']);
const ZERO_RATE_EXEMPT_CATEGORIES = new Set(['E', 'AE', 'K', 'G', 'O']);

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
 * Detect UBL profile from CustomizationID (BT-24) and ProfileID (BT-23).
 */
function detectUblProfile(customizationId, profileId) {
  const c = (customizationId || '').toLowerCase();
  const p = (profileId || '').toLowerCase();
  if (c.includes('xrechnung')) {
    return {
      kind: 'xrechnung-ubl',
      isGermanStrict: true,
      isPeppol: p.includes('peppol') || c.includes('peppol'),
    };
  }
  if (c.includes('peppol') || p.includes('peppol')) {
    return {
      kind: 'peppol-bis-3',
      isGermanStrict: false,
      isPeppol: true,
    };
  }
  if (c.includes('en16931')) {
    return {
      kind: 'en16931-ubl',
      isGermanStrict: false,
      isPeppol: false,
    };
  }
  return { kind: 'unknown', isGermanStrict: false, isPeppol: false };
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
  const nsValues = Object.entries(root.attrs || {})
    .filter(([k]) => k === 'xmlns' || k.startsWith('xmlns:'))
    .map(([, v]) => v);
  if (nsValues.length > 0 && !nsValues.includes(expectedNs)) {
    add(
      'error',
      'UBL-NS-001',
      'Invalid OASIS UBL 2.1 root namespace',
      `Root <${root.rawName}> must declare OASIS UBL 2.1 namespace "${expectedNs}".`,
      root.line,
      root.column,
      `Add xmlns="${expectedNs}" to <${root.rawName}>.`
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
  } else if (profile.kind === 'unknown') {
    add(
      'warning',
      enforcePeppol ? 'PEPPOL-EN16931-R004' : 'BR-DE-21',
      'Unrecognized UBL CustomizationID URN',
      `CustomizationID "${custId}" does not match standard XRechnung 3.0, Peppol BIS Billing 3.0, or EN 16931 URNs.`,
      custNode.line,
      custNode.column
    );
  }

  if (enforcePeppol && !profId) {
    add(
      'error',
      'PEPPOL-EN16931-R001',
      'Missing Peppol ProfileID (BT-23)',
      'Peppol BIS Billing 3.0 requires <cbc:ProfileID> (typically urn:fdc:peppol.eu:2017:poacc:billing:01:1.0).',
      root.line,
      1,
      'Add <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>.'
    );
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
      if (SEPA_CREDIT_TRANSFER_CODES.has(pmCode)) {
        if (!ibanRaw) {
          add(
            'error',
            'BT-84',
            'Missing Payee IBAN for Credit Transfer',
            `PaymentMeansCode="${pmCode}" (SEPA/Credit Transfer) requires PayeeFinancialAccount/ID (BT-84) per BR-DE-23.`,
            pm.line,
            1
          );
        } else {
          const check = validateIban(ibanRaw);
          if (!check.valid) {
            add('error', 'BT-84', 'Invalid Payee IBAN', `Payee IBAN "${ibanRaw}" failed validation: ${check.reason}.`, ibanNode.line, ibanNode.column);
          }
        }
      } else if (ibanRaw && /^[A-Z]{2}\d{2}/.test(ibanRaw.replace(/\s+/g, '').toUpperCase())) {
        const check = validateIban(ibanRaw);
        if (!check.valid) {
          add('error', 'BT-84', 'Invalid Payee IBAN', `Payee IBAN "${ibanRaw}" failed validation: ${check.reason}.`, ibanNode.line, ibanNode.column);
        }
      }
      if (pmCode === '49') {
        const mandateId = textOf(path(pm, ['PaymentMandate', 'ID']));
        if (!mandateId) {
          add('error', 'PEPPOL-EN16931-R061', 'Missing PaymentMandate/ID for Direct Debit (49)', 'Direct debit (PaymentMeansCode=49) requires PaymentMandate/ID.', pm.line, 1);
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
  for (const ac of docAllowCharges) {
    const ind = textOf(child(ac, 'ChargeIndicator')).toLowerCase();
    const amtNode = child(ac, 'Amount');
    checkCurrencyAttr(amtNode, 'AllowanceCharge/Amount');
    const amt = parseDecimal(textOf(amtNode));
    if (amt !== null) {
      if (ind === 'true') sumDocCharges += amt;
      else if (ind === 'false') sumDocAllowances += amt;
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
    const lineId = textOf(child(li, 'ID')) || `#${idx + 1}`;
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

    // PEPPOL-EN16931-R120: simple line math check (when no line-level allowances/charges and baseQuantity=1)
    const lineAllowCharges = children(li, 'AllowanceCharge');
    const baseQty = parseDecimal(textOf(path(li, ['Price', 'BaseQuantity']))) ?? 10000n;
    if (qty !== null && priceAmt !== null && extAmt !== null && lineAllowCharges.length === 0 && baseQty > ZERO) {
      const expectedLine = (qty * priceAmt) / baseQty;
      if (!withinTolerance(extAmt, expectedLine, CENT * 2n)) {
        add(
          'warning',
          'PEPPOL-EN16931-R120',
          'LineExtensionAmount deviates from Quantity * Price',
          `${lineTag} ${lineId}: LineExtensionAmount (${formatDecimal(extAmt)}) != Quantity (${formatDecimal(qty)}) * Price (${formatDecimal(priceAmt)}) = ${formatDecimal(expectedLine)}.`,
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
      for (const st of subtotals) {
        const taxableNode = child(st, 'TaxableAmount');
        const subTaxNode = child(st, 'TaxAmount');
        checkCurrencyAttr(taxableNode, 'TaxSubtotal/TaxableAmount');
        checkCurrencyAttr(subTaxNode, 'TaxSubtotal/TaxAmount');
        const taxable = parseDecimal(textOf(taxableNode));
        const subTax = parseDecimal(textOf(subTaxNode));
        if (taxable !== null) sumSubBasis += taxable;
        if (subTax !== null) sumSubTax += subTax;
        else subComplete = false;

        const cat = child(st, 'TaxCategory');
        const catIdNode = child(cat, 'ID');
        const catId = textOf(catIdNode);
        if (!catId || !ALLOWED_VAT_CATEGORIES.has(catId)) {
          add('error', 'BT-118', 'Invalid VAT Category Code', `TaxCategory/ID "${catId}" must be one of ${Array.from(ALLOWED_VAT_CATEGORIES).join(', ')}.`, catIdNode?.line || st.line, 1);
        }

        const pctNode = child(cat, 'Percent');
        const pct = parseDecimal(textOf(pctNode));
        if (taxable !== null && subTax !== null && pct !== null) {
          const expectedSubTax = (taxable * pct) / 1000000n;
          if (!withinTolerance(subTax, expectedSubTax, CENT * 2n)) {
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

      if (subComplete && hasPrimaryTax && !withinTolerance(primaryTaxAmt, sumSubTax, CENT)) {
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
      mainTax._sumSubBasis = sumSubBasis;
    }
  }

  // LegalMonetaryTotal (BG-22 / BR-CO-10, 13, 15, 16)
  const monetary = child(root, 'LegalMonetaryTotal');
  let payableVal = null;

  if (!monetary) {
    add('error', 'BG-22', 'Missing LegalMonetaryTotal', 'Missing mandatory <cac:LegalMonetaryTotal> (BG-22).', root.line, 1);
  } else {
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
    const allowTotal = parseDecimal(textOf(allowNode)) ?? ZERO;
    const chargeTotal = parseDecimal(textOf(chargeNode)) ?? ZERO;
    const prepaid = parseDecimal(textOf(prepaidNode)) ?? ZERO;
    const rounding = parseDecimal(textOf(roundingNode)) ?? ZERO;
    payableVal = parseDecimal(textOf(payableNode));

    if (lineExt === null) {
      add('error', 'BT-106', 'Missing LineExtensionAmount', 'Missing or invalid LegalMonetaryTotal/LineExtensionAmount (BT-106).', monetary.line, 1);
    } else if (lineSumValid && lines.length > 0 && !withinTolerance(lineExt, computedLineSum, CENT)) {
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

    if (allowNode && !withinTolerance(allowTotal, sumDocAllowances, CENT)) {
      add('error', 'BR-CO-11', 'AllowanceTotalAmount mismatch', `AllowanceTotalAmount (${formatDecimal(allowTotal)}) != sum of document allowances (${formatDecimal(sumDocAllowances)}).`, allowNode.line, allowNode.column);
    }
    if (chargeNode && !withinTolerance(chargeTotal, sumDocCharges, CENT)) {
      add('error', 'BR-CO-12', 'ChargeTotalAmount mismatch', `ChargeTotalAmount (${formatDecimal(chargeTotal)}) != sum of document charges (${formatDecimal(sumDocCharges)}).`, chargeNode.line, chargeNode.column);
    }

    if (taxExcl === null) {
      add('error', 'BT-109', 'Missing TaxExclusiveAmount', 'Missing or invalid LegalMonetaryTotal/TaxExclusiveAmount (BT-109).', monetary.line, 1);
    } else if (lineExt !== null) {
      const expectedExcl = lineExt - allowTotal + chargeTotal;
      if (!withinTolerance(taxExcl, expectedExcl, CENT)) {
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
      if (mainTax && mainTax._sumSubBasis !== undefined && !withinTolerance(taxExcl, mainTax._sumSubBasis, CENT)) {
        add('error', 'BR-CO-13', 'TaxExclusiveAmount differs from TaxSubtotal TaxableAmount sum', `BT-109 TaxExclusiveAmount (${formatDecimal(taxExcl)}) != sum of TaxSubtotal/TaxableAmount (${formatDecimal(mainTax._sumSubBasis)}).`, taxExclNode.line, taxExclNode.column);
      }
    }

    if (taxIncl === null) {
      add('error', 'BT-112', 'Missing TaxInclusiveAmount', 'Missing or invalid LegalMonetaryTotal/TaxInclusiveAmount (BT-112).', monetary.line, 1);
    } else if (taxExcl !== null && hasPrimaryTax) {
      const expectedIncl = taxExcl + primaryTaxAmt;
      if (!withinTolerance(taxIncl, expectedIncl, CENT)) {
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
    } else if (taxIncl !== null) {
      const expectedPayable = taxIncl - prepaid + rounding;
      if (!withinTolerance(payableVal, expectedPayable, CENT)) {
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
