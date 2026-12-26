#!/usr/bin/env node
/**
 * Differential verification harness comparing kosit-zugferd-lint against the official
 * German KoSIT Validator (validator-1.6.3-standalone.jar + XRechnung 3.0.2 scenarios).
 *
 * - Auto-discovers KoSIT JAR via --kosit-dir, KOSIT_DIR / KOSIT_HOME, or ~/.local/share/<subdir>
 * - Gracefully skips (exit 0) if Java or KoSIT Validator is not installed on the host
 * - Verifies 0 False Positives across all valid XRechnung CII, XRechnung UBL Invoice/CreditNote,
 *   and ZUGFeRD 2.3 CII samples, and 100% detection across core BR-DE / BR-CO rejection cases.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseXml } from '../src/shared/xml-lite.mjs';
import { lintKositFile } from '../src/kosit/engine.mjs';

/**
 * Build a strictly KoSIT 3.0.2-compliant XRechnung 3.0.2 CII XML sample.
 */
export function buildKositCompliantCiiXml(overrides = {}) {
  const {
    specId = 'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0',
    businessProcess = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0',
    invoiceId = 'RE-2026-00101',
    typeCode = '380',
    issueDate = '20261215',
    dueDate = '20261229',
    buyerRef = '04011000-1234512345-06',
    sellerVat = 'DE123456789',
    iban = 'DE89370400440532013000',
    lineTotal = '1000.00',
    taxBasis = '1000.00',
    taxTotal = '190.00',
    grandTotal = '1190.00',
    duePayable = '1190.00',
    currency = 'EUR',
    includeBuyerRef = true,
    includeContact = true,
  } = overrides;

  const contactXml = includeContact
    ? `        <ram:DefinedTradeContact>
          <ram:PersonName>Anna Schmidt</ram:PersonName>
          <ram:TelephoneUniversalCommunication>
            <ram:CompleteNumber>+49 30 5550100</ram:CompleteNumber>
          </ram:TelephoneUniversalCommunication>
          <ram:EmailURIUniversalCommunication>
            <ram:URIID>billing@nordlicht.example</ram:URIID>
          </ram:EmailURIUniversalCommunication>
        </ram:DefinedTradeContact>`
    : '';

  const buyerRefXml = includeBuyerRef ? `      <ram:BuyerReference>${buyerRef}</ram:BuyerReference>` : '';
  const bpXml = businessProcess
    ? `    <ram:BusinessProcessSpecifiedDocumentContextParameter>
      <ram:ID>${businessProcess}</ram:ID>
    </ram:BusinessProcessSpecifiedDocumentContextParameter>\n`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"
  xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"
  xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100"
  xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100">
  <rsm:ExchangedDocumentContext>
${bpXml}    <ram:GuidelineSpecifiedDocumentContextParameter>
      <ram:ID>${specId}</ram:ID>
    </ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>
    <ram:ID>${invoiceId}</ram:ID>
    <ram:TypeCode>${typeCode}</ram:TypeCode>
    <ram:IssueDateTime>
      <udt:DateTimeString format="102">${issueDate}</udt:DateTimeString>
    </ram:IssueDateTime>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument>
        <ram:LineID>1</ram:LineID>
      </ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct>
        <ram:Name>Enterprise Automation License</ram:Name>
      </ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement>
        <ram:NetPriceProductTradePrice>
          <ram:ChargeAmount>500.00</ram:ChargeAmount>
        </ram:NetPriceProductTradePrice>
      </ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery>
        <ram:BilledQuantity unitCode="H87">2.00</ram:BilledQuantity>
      </ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>
        <ram:ApplicableTradeTax>
          <ram:TypeCode>VAT</ram:TypeCode>
          <ram:CategoryCode>S</ram:CategoryCode>
          <ram:RateApplicablePercent>19.00</ram:RateApplicablePercent>
        </ram:ApplicableTradeTax>
        <ram:SpecifiedTradeSettlementLineMonetarySummation>
          <ram:LineTotalAmount>${lineTotal}</ram:LineTotalAmount>
        </ram:SpecifiedTradeSettlementLineMonetarySummation>
      </ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>
    <ram:ApplicableHeaderTradeAgreement>
${buyerRefXml}
      <ram:SellerTradeParty>
        <ram:Name>Nordlicht Software GmbH</ram:Name>
${contactXml}
        <ram:PostalTradeAddress>
          <ram:PostcodeCode>10117</ram:PostcodeCode>
          <ram:LineOne>Friedrichstrasse 100</ram:LineOne>
          <ram:CityName>Berlin</ram:CityName>
          <ram:CountryID>DE</ram:CountryID>
        </ram:PostalTradeAddress>
        <ram:URIUniversalCommunication>
          <ram:URIID schemeID="EM">billing@nordlicht.example</ram:URIID>
        </ram:URIUniversalCommunication>
        <ram:SpecifiedTaxRegistration>
          <ram:ID schemeID="VA">${sellerVat}</ram:ID>
        </ram:SpecifiedTaxRegistration>
      </ram:SellerTradeParty>
      <ram:BuyerTradeParty>
        <ram:Name>Rheinwerk Industrie AG</ram:Name>
        <ram:PostalTradeAddress>
          <ram:PostcodeCode>50667</ram:PostcodeCode>
          <ram:LineOne>Domstrasse 10</ram:LineOne>
          <ram:CityName>Koeln</ram:CityName>
          <ram:CountryID>DE</ram:CountryID>
        </ram:PostalTradeAddress>
        <ram:URIUniversalCommunication>
          <ram:URIID schemeID="EM">ap@rheinwerk.example</ram:URIID>
        </ram:URIUniversalCommunication>
      </ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery>
      <ram:ActualDeliverySupplyChainEvent>
        <ram:OccurrenceDateTime>
          <udt:DateTimeString format="102">${issueDate}</udt:DateTimeString>
        </ram:OccurrenceDateTime>
      </ram:ActualDeliverySupplyChainEvent>
    </ram:ApplicableHeaderTradeDelivery>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>${currency}</ram:InvoiceCurrencyCode>
      <ram:SpecifiedTradeSettlementPaymentMeans>
        <ram:TypeCode>58</ram:TypeCode>
        <ram:PayeePartyCreditorFinancialAccount>
          <ram:IBANID>${iban}</ram:IBANID>
        </ram:PayeePartyCreditorFinancialAccount>
      </ram:SpecifiedTradeSettlementPaymentMeans>
      <ram:ApplicableTradeTax>
        <ram:CalculatedAmount>${taxTotal}</ram:CalculatedAmount>
        <ram:TypeCode>VAT</ram:TypeCode>
        <ram:BasisAmount>${taxBasis}</ram:BasisAmount>
        <ram:CategoryCode>S</ram:CategoryCode>
        <ram:RateApplicablePercent>19.00</ram:RateApplicablePercent>
      </ram:ApplicableTradeTax>
      <ram:SpecifiedTradePaymentTerms>
        <ram:Description>Zahlbar innerhalb von 14 Tagen ohne Abzug.</ram:Description>
        <ram:DueDateDateTime>
          <udt:DateTimeString format="102">${dueDate}</udt:DateTimeString>
        </ram:DueDateDateTime>
      </ram:SpecifiedTradePaymentTerms>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>${lineTotal}</ram:LineTotalAmount>
        <ram:TaxBasisTotalAmount>${taxBasis}</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="${currency}">${taxTotal}</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>${grandTotal}</ram:GrandTotalAmount>
        <ram:DuePayableAmount>${duePayable}</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>
`;
}

/**
 * Build a strictly KoSIT 3.0.2-compliant OASIS UBL 2.1 Invoice or CreditNote XML sample.
 */
export function buildKositCompliantUblXml(overrides = {}) {
  const {
    documentType = 'Invoice',
    customizationId = 'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0',
    profileId = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0',
    id = documentType === 'CreditNote' ? 'GS-2026-00201' : 'RE-2026-00201',
    typeCode = documentType === 'CreditNote' ? '381' : '380',
    issueDate = '2026-12-15',
    dueDate = '2026-12-29',
    currency = 'EUR',
    buyerRef = '04011000-1234512345-06',
    sellerEndpointScheme = 'EM',
    sellerEndpoint = 'billing@nordlicht.example',
    buyerEndpointScheme = 'EM',
    buyerEndpoint = 'ap@rheinwerk.example',
    sellerVat = 'DE123456789',
    sellerCountry = 'DE',
    buyerCountry = 'DE',
    iban = 'DE89370400440532013000',
    lineTotal = '1000.00',
    taxExcl = '1000.00',
    taxAmount = '190.00',
    taxIncl = '1190.00',
    payable = '1190.00',
    vatRate = '19.00',
    includePaymentMeans = true,
    includeContact = true,
  } = overrides;

  const isCreditNote = documentType === 'CreditNote';
  const rootNs = isCreditNote
    ? 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2'
    : 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2';
  const typeTag = isCreditNote ? 'CreditNoteTypeCode' : 'InvoiceTypeCode';
  const lineTag = isCreditNote ? 'CreditNoteLine' : 'InvoiceLine';
  const qtyTag = isCreditNote ? 'CreditedQuantity' : 'InvoicedQuantity';

  const dueDateXml = !isCreditNote && dueDate ? `  <cbc:DueDate>${dueDate}</cbc:DueDate>\n` : '';
  const contactXml = includeContact
    ? `      <cac:Contact>
        <cbc:Name>Anna Schmidt</cbc:Name>
        <cbc:Telephone>+49 30 5550100</cbc:Telephone>
        <cbc:ElectronicMail>billing@nordlicht.example</cbc:ElectronicMail>
      </cac:Contact>`
    : '';
  const paymentMeansXml = includePaymentMeans
    ? `  <cac:PaymentMeans>
    <cbc:PaymentMeansCode>58</cbc:PaymentMeansCode>
    <cac:PayeeFinancialAccount>
      <cbc:ID>${iban}</cbc:ID>
    </cac:PayeeFinancialAccount>
  </cac:PaymentMeans>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<${documentType} xmlns="${rootNs}"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>${customizationId}</cbc:CustomizationID>
  <cbc:ProfileID>${profileId}</cbc:ProfileID>
  <cbc:ID>${id}</cbc:ID>
  <cbc:IssueDate>${issueDate}</cbc:IssueDate>
${dueDateXml}  <cbc:${typeTag}>${typeCode}</cbc:${typeTag}>
  <cbc:DocumentCurrencyCode>${currency}</cbc:DocumentCurrencyCode>
  <cbc:BuyerReference>${buyerRef}</cbc:BuyerReference>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cbc:EndpointID schemeID="${sellerEndpointScheme}">${sellerEndpoint}</cbc:EndpointID>
      <cac:PostalAddress>
        <cbc:StreetName>Friedrichstrasse 100</cbc:StreetName>
        <cbc:CityName>Berlin</cbc:CityName>
        <cbc:PostalZone>10117</cbc:PostalZone>
        <cac:Country>
          <cbc:IdentificationCode>${sellerCountry}</cbc:IdentificationCode>
        </cac:Country>
      </cac:PostalAddress>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${sellerVat}</cbc:CompanyID>
        <cac:TaxScheme>
          <cbc:ID>VAT</cbc:ID>
        </cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>Nordlicht Software GmbH</cbc:RegistrationName>
      </cac:PartyLegalEntity>
${contactXml}
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cbc:EndpointID schemeID="${buyerEndpointScheme}">${buyerEndpoint}</cbc:EndpointID>
      <cac:PostalAddress>
        <cbc:StreetName>Domstrasse 10</cbc:StreetName>
        <cbc:CityName>Koeln</cbc:CityName>
        <cbc:PostalZone>50667</cbc:PostalZone>
        <cac:Country>
          <cbc:IdentificationCode>${buyerCountry}</cbc:IdentificationCode>
        </cac:Country>
      </cac:PostalAddress>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>Rheinwerk Industrie AG</cbc:RegistrationName>
      </cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingCustomerParty>
${paymentMeansXml}
  <cac:PaymentTerms>
    <cbc:Note>Zahlbar innerhalb von 14 Tagen ohne Abzug.</cbc:Note>
  </cac:PaymentTerms>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="${currency}">${taxAmount}</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="${currency}">${taxExcl}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="${currency}">${taxAmount}</cbc:TaxAmount>
      <cac:TaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>${vatRate}</cbc:Percent>
        <cac:TaxScheme>
          <cbc:ID>VAT</cbc:ID>
        </cac:TaxScheme>
      </cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="${currency}">${lineTotal}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="${currency}">${taxExcl}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${currency}">${taxIncl}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="${currency}">${payable}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:${lineTag}>
    <cbc:ID>1</cbc:ID>
    <cbc:${qtyTag} unitCode="H87">2.00</cbc:${qtyTag}>
    <cbc:LineExtensionAmount currencyID="${currency}">${lineTotal}</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Name>Enterprise Automation License</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>${vatRate}</cbc:Percent>
        <cac:TaxScheme>
          <cbc:ID>VAT</cbc:ID>
        </cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="${currency}">500.00</cbc:PriceAmount>
    </cac:Price>
  </cac:${lineTag}>
</${documentType}>
`;
}

/**
 * Discover installed KoSIT Validator standalone JAR & config/scenarios.xml without hardcoding user-specific paths.
 */
export function discoverKositInstallation(explicitDir = '') {
  const candidates = [];
  if (explicitDir) candidates.push(explicitDir);
  if (process.env.KOSIT_DIR) candidates.push(process.env.KOSIT_DIR);
  if (process.env.KOSIT_HOME) candidates.push(process.env.KOSIT_HOME);

  const home = os.homedir();
  candidates.push(path.join(home, '.local', 'share', 'kosit'));
  candidates.push(path.join(home, '.cache', 'kosit'));

  // Scan one level under ~/.local/share and ~/.cache for */kosit directories
  for (const base of [path.join(home, '.local', 'share'), path.join(home, '.cache')]) {
    if (!fs.existsSync(base)) continue;
    try {
      for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const sub = path.join(base, entry.name);
        candidates.push(sub);
        const nested = path.join(sub, 'kosit');
        if (fs.existsSync(nested)) candidates.push(nested);
      }
    } catch {
      // ignore unreadable directories
    }
  }

  for (const dir of candidates) {
    if (!dir || !fs.existsSync(dir)) continue;
    let files;
    try {
      files = fs.readdirSync(dir);
    } catch {
      continue;
    }
    const jarName = files.find((f) => /^validator-.*standalone\.jar$/i.test(f) || /^validator-.*\.jar$/i.test(f));
    if (!jarName) continue;
    const cfgDir = path.join(dir, 'config');
    const scenarios = path.join(cfgDir, 'scenarios.xml');
    if (fs.existsSync(scenarios)) {
      return {
        dir,
        jar: path.join(dir, jarName),
        configDir: cfgDir,
        scenarios,
      };
    }
  }
  return null;
}

/**
 * Parse a KoSIT Validator XML report (rep:report) using zero-dependency xml-lite.
 */
function parseKositReport(reportXml) {
  const parsed = parseXml(reportXml);
  if (!parsed.root) {
    return { accepted: false, errorCount: 1, scenario: 'UNPARSED', codes: [] };
  }
  let accepted = false;
  let scenario = 'UNKNOWN';
  let errorCount = 0;
  const codes = [];

  const walk = (node) => {
    if (!node) return;
    if (node.name === 'accept') accepted = true;
    if (node.name === 'scenarioMatched') {
      const nameNode = node.children.find((c) => c.name === 'name') ||
        node.children.find((c) => c.name === 'scenario')?.children.find((c) => c.name === 'name');
      if (nameNode && nameNode.text.trim()) scenario = nameNode.text.trim();
    }
    if (node.name === 'message') {
      const lvl = (node.attrs?.level || '').toLowerCase();
      if (lvl === 'error' || lvl === 'fatal') {
        errorCount++;
        if (node.attrs?.code) codes.push(node.attrs.code);
      }
    }
    for (const c of node.children || []) walk(c);
  };
  walk(parsed.root);

  return { accepted: accepted && errorCount === 0, errorCount, scenario, codes };
}

/**
 * Run differential verification between official KoSIT Validator and kosit-zugferd-lint.
 * @param {{ kositDir?: string }} [opts]
 */
export function runDifferentialCheck(opts = {}) {
  const javaCheck = spawnSync('java', ['-version'], { encoding: 'utf8' });
  if (javaCheck.status !== 0) {
    return { skipped: true, reason: 'Java runtime not available on PATH' };
  }

  const kosit = discoverKositInstallation(opts.kositDir);
  if (!kosit) {
    return {
      skipped: true,
      reason: 'KoSIT Validator JAR + config/scenarios.xml not found (set KOSIT_DIR or pass --kosit-dir)',
    };
  }

  const cases = [
    {
      name: '01-valid-xrechnung-302-cii.xml',
      label: 'Valid XRechnung 3.0.2 CII',
      expectValid: true,
      xml: buildKositCompliantCiiXml(),
    },
    {
      name: '02-valid-xrechnung-302-ubl-invoice.xml',
      label: 'Valid XRechnung 3.0.2 UBL Invoice',
      expectValid: true,
      xml: buildKositCompliantUblXml({ documentType: 'Invoice' }),
    },
    {
      name: '03-valid-xrechnung-302-ubl-creditnote.xml',
      label: 'Valid XRechnung 3.0.2 UBL CreditNote',
      expectValid: true,
      xml: buildKositCompliantUblXml({ documentType: 'CreditNote' }),
    },
    {
      name: '04-valid-zugferd-23-en16931-cii.xml',
      label: 'Valid ZUGFeRD 2.3 EN 16931 CII',
      expectValid: true,
      xml: buildKositCompliantCiiXml({
        specId: 'urn:cen.eu:en16931:2017',
        businessProcess: '',
        invoiceId: 'ZF-2026-00301',
      }),
    },
    {
      name: '05-invalid-cii-missing-buyer-ref.xml',
      label: 'Invalid CII: missing BT-10 (BR-DE-15)',
      expectValid: false,
      expectedRule: 'BR-DE-15',
      xml: buildKositCompliantCiiXml({ includeBuyerRef: false }),
    },
    {
      name: '06-invalid-cii-missing-contact.xml',
      label: 'Invalid CII: missing Seller Contact (BR-DE-2)',
      expectValid: false,
      expectedRule: 'BR-DE-2',
      xml: buildKositCompliantCiiXml({ includeContact: false }),
    },
    {
      name: '07-invalid-cii-math-mismatch.xml',
      label: 'Invalid CII: GrandTotal mismatch (BR-CO-15)',
      expectValid: false,
      expectedRule: 'BR-CO-15',
      xml: buildKositCompliantCiiXml({ grandTotal: '1199.00', duePayable: '1199.00' }),
    },
    {
      name: '08-invalid-ubl-missing-payment-means.xml',
      label: 'Invalid UBL: missing PaymentMeans (BR-DE-1)',
      expectValid: false,
      expectedRule: 'BR-DE-1',
      xml: buildKositCompliantUblXml({ includePaymentMeans: false }),
    },
    {
      name: '09-invalid-ubl-bad-typecode.xml',
      label: 'Invalid UBL: illegal UNCL1001 TypeCode 999 (BT-3)',
      expectValid: false,
      expectedRule: 'BT-3',
      xml: buildKositCompliantUblXml({ typeCode: '999' }),
    },
    {
      name: '10-invalid-ubl-math-mismatch.xml',
      label: 'Invalid UBL: TaxInclusiveAmount mismatch (BR-CO-15)',
      expectValid: false,
      expectedRule: 'BR-CO-15',
      xml: buildKositCompliantUblXml({ taxIncl: '1250.00', payable: '1250.00' }),
    },
    {
      name: '11-valid-ubl-brde17-warning.xml',
      label: 'Valid UBL w/ TypeCode 386 (KoSIT ACCEPT + BR-DE-17 warn)',
      expectValid: true,
      xml: buildKositCompliantUblXml({ typeCode: '386' }),
    },
  ];

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kosit-diff-'));
  const inDir = path.join(tmpDir, 'in');
  const outDir = path.join(tmpDir, 'reports');
  fs.mkdirSync(inDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  try {
    const filePaths = [];
    for (const c of cases) {
      const fp = path.join(inDir, c.name);
      fs.writeFileSync(fp, c.xml, 'utf8');
      filePaths.push(fp);
    }

    const t0 = Date.now();
    const proc = spawnSync(
      'java',
      ['-jar', kosit.jar, '-s', kosit.scenarios, '-r', kosit.configDir, '-o', outDir, ...filePaths],
      { encoding: 'utf8' }
    );
    const kositDurationMs = Date.now() - t0;

    const rows = [];
    let falsePositives = 0;
    let falseNegatives = 0;
    let kositUnexpected = 0;

    const t1 = Date.now();
    for (const c of cases) {
      const fp = path.join(inDir, c.name);
      const base = c.name.replace(/\.xml$/i, '');
      const reportPath = path.join(outDir, `${base}-report.xml`);
      const kositRes = fs.existsSync(reportPath)
        ? parseKositReport(fs.readFileSync(reportPath, 'utf8'))
        : { accepted: false, errorCount: -1, scenario: 'MISSING_REPORT', codes: [] };

      const lintRes = lintKositFile(fp);
      const lintErrors = lintRes.findings.filter((f) => f.severity === 'error');
      const lintPass = lintErrors.length === 0;
      const lintRuleIds = lintErrors.map((f) => f.ruleId);

      if (c.expectValid) {
        if (!kositRes.accepted) kositUnexpected++;
        if (!lintPass) falsePositives++;
      } else {
        if (kositRes.accepted) kositUnexpected++;
        if (lintPass || (c.expectedRule && !lintRuleIds.includes(c.expectedRule))) {
          falseNegatives++;
        }
      }

      rows.push({
        case: c.label,
        expectValid: c.expectValid,
        kositStatus: kositRes.accepted ? 'ACCEPT' : 'REJECT',
        kositErrors: kositRes.errorCount,
        kositScenario: kositRes.scenario,
        lintStatus: lintPass ? 'PASS' : 'FAIL',
        lintErrors: lintErrors.length,
        lintRules: lintRuleIds,
        aligned: kositRes.accepted === lintPass,
      });
    }
    const lintDurationMs = Date.now() - t1;

    return {
      skipped: false,
      kositJar: path.basename(kosit.jar),
      kositExitCode: proc.status,
      kositDurationMs,
      lintDurationMs,
      totalCases: cases.length,
      falsePositives,
      falseNegatives,
      kositUnexpected,
      alignedCount: rows.filter((r) => r.aligned).length,
      passed: falsePositives === 0 && falseNegatives === 0 && kositUnexpected === 0,
      rows,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const dirIdx = args.indexOf('--kosit-dir');
  const kositDir = dirIdx !== -1 ? args[dirIdx + 1] : '';

  const result = runDifferentialCheck({ kositDir });
  if (result.skipped) {
    if (asJson) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`[SKIP] KoSIT differential verification skipped: ${result.reason}`);
    }
    process.exitCode = 0;
  } else if (asJson) {
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.passed ? 0 : 1;
  } else {
    console.log(`Official KoSIT Differential Verification (${result.kositJar})`);
    console.log(
      `Timing: KoSIT JVM = ${result.kositDurationMs} ms vs kosit-zugferd-lint (Node 20+ ESM) = ${result.lintDurationMs} ms`
    );
    console.log('');
    console.log('| Case | Expected | KoSIT 1.6.3 | kosit-zugferd-lint | Rules Detected | Aligned |');
    console.log('| --- | --- | --- | --- | --- | --- |');
    for (const r of result.rows) {
      console.log(
        `| ${r.case} | ${r.expectValid ? 'VALID' : 'INVALID'} | ${r.kositStatus} (${r.kositErrors} err) | ${r.lintStatus} (${r.lintErrors} err) | ${r.lintRules.join(', ') || '-'} | ${r.aligned ? 'YES' : 'NO'} |`
      );
    }
    console.log('');
    console.log(
      `Summary: ${result.alignedCount}/${result.totalCases} aligned | False Positives: ${result.falsePositives} | Missed Rejections: ${result.falseNegatives}`
    );
    process.exitCode = result.passed ? 0 : 1;
  }
}
