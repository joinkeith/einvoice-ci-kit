import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { lintUblXml, VALID_EAS_SCHEMES } from '../src/kosit/rules-ubl.mjs';
import { detectXmlSyntax, lintKositFile } from '../src/kosit/engine.mjs';
import { buildKositCompliantUblXml, discoverKositInstallation, runDifferentialCheck } from '../scripts/verify-against-kosit.mjs';
import { buildSyntheticHybridPdf } from '../scripts/generate-fixtures.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const KOSIT_BIN = path.join(ROOT, 'bin/kosit-zugferd-lint.mjs');

function buildPeppolBelgiumUbl(overrides = {}) {
  return buildKositCompliantUblXml({
    customizationId: 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0',
    profileId: 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0',
    id: 'BE-2026-00088',
    buyerRef: 'PO-BRU-2026-01',
    sellerEndpointScheme: '0208',
    sellerEndpoint: '0123456789',
    buyerEndpointScheme: '9925',
    buyerEndpoint: 'BE0876543210',
    sellerVat: 'BE0123456789',
    sellerCountry: 'BE',
    buyerCountry: 'BE',
    iban: 'BE68539007547034',
    lineTotal: '2000.00',
    taxExcl: '2000.00',
    taxAmount: '420.00',
    taxIncl: '2420.00',
    payable: '2420.00',
    vatRate: '21.00',
    includeContact: false,
    ...overrides,
  }).replace('<cbc:PriceAmount currencyID="EUR">500.00</cbc:PriceAmount>', '<cbc:PriceAmount currencyID="EUR">1000.00</cbc:PriceAmount>');
}

describe('kosit-zugferd-lint: OASIS UBL 2.1 Invoice, CreditNote & Peppol BIS Billing 3.0', () => {
  it('01. passes valid XRechnung 3.0.2 UBL 2.1 Invoice with 0 findings', () => {
    const res = lintUblXml(buildKositCompliantUblXml({ documentType: 'Invoice' }));
    assert.equal(res.findings.length, 0, JSON.stringify(res.findings, null, 2));
    assert.equal(res.meta.profile, 'xrechnung-ubl');
    assert.equal(res.meta.documentType, 'Invoice');
  });

  it('02. passes valid XRechnung 3.0.2 UBL 2.1 CreditNote (TypeCode 381) with 0 findings', () => {
    const res = lintUblXml(buildKositCompliantUblXml({ documentType: 'CreditNote' }));
    assert.equal(res.findings.length, 0, JSON.stringify(res.findings, null, 2));
    assert.equal(res.meta.documentType, 'CreditNote');
  });

  it('03. passes valid Belgium 2026 Peppol BIS Billing 3.0 UBL (EAS 0208 KBO + 9925 BE VAT + 21% VAT)', () => {
    const res = lintUblXml(buildPeppolBelgiumUbl());
    assert.equal(res.findings.length, 0, JSON.stringify(res.findings, null, 2));
    assert.equal(res.meta.profile, 'peppol-bis-3');
    assert.equal(res.meta.peppolStrict, true);
  });

  it('04. passes French Peppol UBL with EAS 0009 (SIRET) and FR VAT ID', () => {
    const xml = buildPeppolBelgiumUbl({
      sellerEndpointScheme: '0009',
      sellerEndpoint: '12345678900014',
      sellerVat: 'FR40303265045',
      sellerCountry: 'FR',
      iban: 'FR1420041010050500013M02606',
    });
    const res = lintUblXml(xml);
    assert.equal(res.findings.length, 0, JSON.stringify(res.findings, null, 2));
  });

  it('05. rejects XXE DOCTYPE/ENTITY declarations in UBL XML', () => {
    const xxe = `<?xml version="1.0"?>\n<!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>\n` +
      buildKositCompliantUblXml().replace(/^<\?xml[^>]*\?>\n?/, '');
    const res = lintUblXml(xxe);
    assert.ok(res.findings.some((f) => f.ruleId === 'XML-SYNTAX' && f.message.includes('XXE')));
  });

  it('06. rejects malformed UBL root element and invalid OASIS UBL namespace', () => {
    const wrongRoot = `<?xml version="1.0"?><Order xmlns="urn:oasis:names:specification:ubl:schema:xsd:Order-2"><cbc:ID>1</cbc:ID></Order>`;
    assert.ok(lintUblXml(wrongRoot).findings.some((f) => f.ruleId === 'UBL-ROOT-001'));

    const wrongNs = buildKositCompliantUblXml().replace(
      'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
      'urn:example:wrong:invoice'
    );
    assert.ok(lintUblXml(wrongNs).findings.some((f) => f.ruleId === 'UBL-NS-001'));
  });

  it('07. enforces PEPPOL-EN16931-R001 when ProfileID is missing on Peppol UBL', () => {
    const xml = buildPeppolBelgiumUbl().replace(/<cbc:ProfileID>.*?<\/cbc:ProfileID>/, '');
    const res = lintUblXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'PEPPOL-EN16931-R001' && f.severity === 'error'));
  });

  it('08. enforces PEPPOL-EN16931-R003 when both BuyerReference and OrderReference are missing', () => {
    const xml = buildPeppolBelgiumUbl().replace(/<cbc:BuyerReference>.*?<\/cbc:BuyerReference>/, '');
    const res = lintUblXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'PEPPOL-EN16931-R003' && f.severity === 'error'));
  });

  it('09. passes PEPPOL-EN16931-R003 when BuyerReference is absent but OrderReference/ID is present', () => {
    const xml = buildPeppolBelgiumUbl().replace(
      /<cbc:BuyerReference>.*?<\/cbc:BuyerReference>/,
      '<cac:OrderReference><cbc:ID>ORD-9981</cbc:ID></cac:OrderReference>'
    );
    const res = lintUblXml(xml);
    assert.equal(res.findings.filter((f) => f.severity === 'error').length, 0);
  });

  it('10. enforces PEPPOL-EN16931-R020 on missing Seller EndpointID or invalid CEF EAS schemeID', () => {
    const noSellerEp = buildPeppolBelgiumUbl().replace(/<cbc:EndpointID schemeID="0208">.*?<\/cbc:EndpointID>/, '');
    assert.ok(lintUblXml(noSellerEp).findings.some((f) => f.ruleId === 'PEPPOL-EN16931-R020'));

    const badEas = buildPeppolBelgiumUbl({ sellerEndpointScheme: '9999' });
    assert.ok(lintUblXml(badEas).findings.some((f) => f.ruleId === 'PEPPOL-EN16931-R020' && f.message.includes('9999')));
  });

  it('11. enforces PEPPOL-EN16931-R010 on missing Buyer EndpointID or missing schemeID attribute', () => {
    const noBuyerEp = buildPeppolBelgiumUbl().replace(/<cbc:EndpointID schemeID="9925">.*?<\/cbc:EndpointID>/, '');
    assert.ok(lintUblXml(noBuyerEp).findings.some((f) => f.ruleId === 'PEPPOL-EN16931-R010'));

    const noAttr = buildPeppolBelgiumUbl().replace('<cbc:EndpointID schemeID="9925">', '<cbc:EndpointID>');
    assert.ok(lintUblXml(noAttr).findings.some((f) => f.ruleId === 'PEPPOL-EN16931-R010'));
  });

  it('12. enforces PEPPOL-EN16931-R051 currencyID mismatch across monetary fields', () => {
    const xml = buildPeppolBelgiumUbl().replace(
      '<cbc:PayableAmount currencyID="EUR">2420.00</cbc:PayableAmount>',
      '<cbc:PayableAmount currencyID="USD">2420.00</cbc:PayableAmount>'
    );
    const res = lintUblXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'PEPPOL-EN16931-R051' && f.message.includes('USD')));
  });

  it('13. enforces PEPPOL-EN16931-R061 missing PaymentMandate/ID for Direct Debit (code 49)', () => {
    const xml = buildPeppolBelgiumUbl().replace(
      '<cbc:PaymentMeansCode>58</cbc:PaymentMeansCode>',
      '<cbc:PaymentMeansCode>49</cbc:PaymentMeansCode>'
    );
    const res = lintUblXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'PEPPOL-EN16931-R061'));
  });

  it('14. catches BR-DE-15, BR-DE-1, and BR-DE-2 on XRechnung UBL', () => {
    const noRef = buildKositCompliantUblXml().replace(/<cbc:BuyerReference>.*?<\/cbc:BuyerReference>/, '');
    assert.ok(lintUblXml(noRef).findings.some((f) => f.ruleId === 'BR-DE-15'));

    const noPm = buildKositCompliantUblXml({ includePaymentMeans: false });
    assert.ok(lintUblXml(noPm).findings.some((f) => f.ruleId === 'BR-DE-1'));

    const noContact = buildKositCompliantUblXml({ includeContact: false });
    assert.ok(lintUblXml(noContact).findings.some((f) => f.ruleId === 'BR-DE-2'));
  });

  it('15. catches BR-DE-17 warning on TypeCode 386 and BT-3 error on illegal TypeCode 999', () => {
    const warnRes = lintUblXml(buildKositCompliantUblXml({ typeCode: '386' }));
    assert.ok(warnRes.findings.some((f) => f.ruleId === 'BR-DE-17' && f.severity === 'warning'));
    assert.equal(warnRes.findings.filter((f) => f.severity === 'error').length, 0);

    const errRes = lintUblXml(buildKositCompliantUblXml({ typeCode: '999' }));
    assert.ok(errRes.findings.some((f) => f.ruleId === 'BT-3' && f.severity === 'error'));
  });

  it('16. validates DE, BE, and FR VAT ID syntax (BT-31)', () => {
    assert.ok(lintUblXml(buildKositCompliantUblXml({ sellerVat: 'DE12345678' })).findings.some((f) => f.ruleId === 'BT-31'));
    assert.ok(lintUblXml(buildPeppolBelgiumUbl({ sellerVat: 'BE9123456789' })).findings.some((f) => f.ruleId === 'BT-31'));
    assert.ok(lintUblXml(buildPeppolBelgiumUbl({ sellerVat: 'FR12345' })).findings.some((f) => f.ruleId === 'BT-31'));
  });

  it('17. validates ISO 13616 IBAN MOD-97 on UBL PayeeFinancialAccount/ID (BT-84)', () => {
    const badIban = buildKositCompliantUblXml({ iban: 'DE89370400440532013099' });
    assert.ok(lintUblXml(badIban).findings.some((f) => f.ruleId === 'BT-84' && f.message.includes('MOD-97')));
  });

  it('18. catches BR-CO-10, BR-CO-13, BR-CO-14, BR-CO-15, and BR-CO-16 with exact BigInt math', () => {
    const badLineSum = buildKositCompliantUblXml().replace(
      '<cbc:LineExtensionAmount currencyID="EUR">1000.00</cbc:LineExtensionAmount>',
      '<cbc:LineExtensionAmount currencyID="EUR">999.00</cbc:LineExtensionAmount>'
    );
    assert.ok(lintUblXml(badLineSum).findings.some((f) => f.ruleId === 'BR-CO-10'));

    const badExcl = buildKositCompliantUblXml({ taxExcl: '990.00' });
    assert.ok(lintUblXml(badExcl).findings.some((f) => f.ruleId === 'BR-CO-13'));

    const badSubTax = buildKositCompliantUblXml().replace(
      '<cbc:TaxAmount currencyID="EUR">190.00</cbc:TaxAmount>\n    <cac:TaxSubtotal>',
      '<cbc:TaxAmount currencyID="EUR">195.00</cbc:TaxAmount>\n    <cac:TaxSubtotal>'
    );
    assert.ok(lintUblXml(badSubTax).findings.some((f) => f.ruleId === 'BR-CO-14'));

    const badGrand = buildKositCompliantUblXml({ taxIncl: '1190.02', payable: '1190.02' });
    assert.ok(lintUblXml(badGrand).findings.some((f) => f.ruleId === 'BR-CO-15'));

    const badPayable = buildKositCompliantUblXml({ payable: '1189.98' });
    assert.ok(lintUblXml(badPayable).findings.some((f) => f.ruleId === 'BR-CO-16'));
  });

  it('19. catches TaxSubtotal percentage calculation mismatch (BR-S-09) and invalid VAT category (BT-118)', () => {
    const badRate = buildKositCompliantUblXml({ vatRate: '7.00' });
    assert.ok(lintUblXml(badRate).findings.some((f) => f.ruleId === 'BR-S-09' && f.severity === 'error'));

    const badCat = buildKositCompliantUblXml().replace('<cbc:ID>S</cbc:ID>', '<cbc:ID>ZZ</cbc:ID>');
    assert.ok(lintUblXml(badCat).findings.some((f) => f.ruleId === 'BT-118'));
  });

  it('20. warns BT-120 when Reverse Charge (AE) lacks TaxExemptionReason', () => {
    const rc = buildKositCompliantUblXml({
      taxAmount: '0.00',
      taxIncl: '1000.00',
      payable: '1000.00',
      vatRate: '0.00',
    }).replace(/<cbc:ID>S<\/cbc:ID>/g, '<cbc:ID>AE</cbc:ID>');
    const res = lintUblXml(rc);
    assert.ok(res.findings.some((f) => f.ruleId === 'BT-120' && f.severity === 'warning'));
  });

  it('21. catches UBL CreditNote negative-sign contradiction (UBL-CN-002) and warns on all-negative CreditNoteLine (UBL-CN-001)', () => {
    const contra = buildKositCompliantUblXml({
      documentType: 'CreditNote',
      payable: '-1190.00',
    });
    const res1 = lintUblXml(contra);
    assert.ok(res1.findings.some((f) => f.ruleId === 'UBL-CN-002' && f.severity === 'error'));

    const allNeg = buildKositCompliantUblXml({
      documentType: 'CreditNote',
      lineTotal: '-1000.00',
      taxExcl: '-1000.00',
      taxAmount: '-190.00',
      taxIncl: '-1190.00',
      payable: '-1190.00',
    });
    const res2 = lintUblXml(allNeg);
    assert.ok(res2.findings.some((f) => f.ruleId === 'UBL-CN-001' && f.severity === 'warning'));
  });

  it('22. catches invalid calendar IssueDate / DueDate (BT-2 / BT-9) and DueDate < IssueDate', () => {
    assert.ok(lintUblXml(buildKositCompliantUblXml({ issueDate: '2026-02-30' })).findings.some((f) => f.ruleId === 'BT-2'));
    assert.ok(lintUblXml(buildKositCompliantUblXml({ dueDate: '2026-12-01' })).findings.some((f) => f.ruleId === 'BT-9' && f.severity === 'warning'));
  });

  it('23. catches BR-DE-18 malformed #SKONTO# syntax in UBL PaymentTerms/Note', () => {
    const xml = buildKositCompliantUblXml().replace(
      '<cbc:Note>Zahlbar innerhalb von 14 Tagen ohne Abzug.</cbc:Note>',
      '<cbc:Note>#SKONTO#TAGE=14#PROZENT=2,00#</cbc:Note>'
    );
    assert.ok(lintUblXml(xml).findings.some((f) => f.ruleId === 'BR-DE-18' && f.severity === 'error'));
  });

  it('24. enforces BR-CO-25 when PayableAmount > 0 and both DueDate and PaymentTerms are missing', () => {
    const xml = buildKositCompliantUblXml({ dueDate: '' }).replace(
      /<cac:PaymentTerms>[\s\S]*?<\/cac:PaymentTerms>/,
      ''
    );
    assert.ok(lintUblXml(xml).findings.some((f) => f.ruleId === 'BR-CO-25' && f.severity === 'error'));
  });

  it('25. handles huge BigInt amounts without floating-point precision loss', () => {
    const xml = buildKositCompliantUblXml({
      lineTotal: '999999999999.99',
      taxExcl: '999999999999.99',
      taxAmount: '190000000000.00',
      taxIncl: '1189999999999.99',
      payable: '1189999999999.99',
    }).replace('<cbc:InvoicedQuantity unitCode="H87">2.00</cbc:InvoicedQuantity>', '<cbc:InvoicedQuantity unitCode="H87">1.00</cbc:InvoicedQuantity>')
      .replace('<cbc:PriceAmount currencyID="EUR">500.00</cbc:PriceAmount>', '<cbc:PriceAmount currencyID="EUR">999999999999.99</cbc:PriceAmount>');
    const res = lintUblXml(xml);
    assert.equal(res.findings.filter((f) => f.severity === 'error').length, 0, JSON.stringify(res.findings));
  });

  it('26. detectXmlSyntax cleanly distinguishes CII vs UBL Invoice vs UBL CreditNote', () => {
    assert.equal(detectXmlSyntax('<?xml version="1.0"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"/>'), 'ubl');
    assert.equal(detectXmlSyntax('<!-- comment --><ubl:CreditNote xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"/>'), 'ubl');
    assert.equal(detectXmlSyntax('<?xml version="1.0"?><rsm:CrossIndustryInvoice/>'), 'cii');
  });

  it('27. kosit-zugferd-lint CLI auto-dispatches UBL XML across json, sarif, and markdown formats', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ubl-cli-test-'));
    try {
      const okFile = path.join(tmpDir, 'peppol-be.xml');
      const badFile = path.join(tmpDir, 'bad-ubl.xml');
      fs.writeFileSync(okFile, buildPeppolBelgiumUbl(), 'utf8');
      fs.writeFileSync(badFile, buildPeppolBelgiumUbl({ sellerEndpointScheme: 'BAD1' }), 'utf8');

      const rOk = spawnSync(process.execPath, [KOSIT_BIN, '--format', 'json', okFile], { encoding: 'utf8' });
      assert.equal(rOk.status, 0, rOk.stdout + rOk.stderr);
      const jOk = JSON.parse(rOk.stdout);
      assert.equal(jOk.results[0].detector, 'ubl-peppol-xrechnung');
      assert.equal(jOk.summary.passed, true);

      const rBad = spawnSync(process.execPath, [KOSIT_BIN, '--format', 'sarif', badFile], { encoding: 'utf8' });
      assert.equal(rBad.status, 1);
      const sarif = JSON.parse(rBad.stdout);
      assert.equal(sarif.version, '2.1.0');
      assert.ok(sarif.runs[0].results.some((r) => r.ruleId === 'PEPPOL-EN16931-R020'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('28. supports Visual PDF vs detached UBL XML anti-tampering via --xml', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-ubl-tamper-'));
    try {
      const ublFile = path.join(tmpDir, 'invoice.xml');
      const pdfFile = path.join(tmpDir, 'invoice.pdf');
      fs.writeFileSync(ublFile, buildKositCompliantUblXml({ iban: 'DE02120300000000202051' }), 'utf8');
      fs.writeFileSync(
        pdfFile,
        buildSyntheticHybridPdf({
          visibleLines: [
            'Rechnungsnummer: RE-2026-00201',
            'Gesamtbetrag: 1.190,00 EUR',
            'IBAN: DE89 3704 0044 0532 0130 00',
          ],
          embeddedXml: null,
        })
      );
      const res = lintKositFile(pdfFile, { externalXmlPath: ublFile });
      assert.ok(res.findings.some((f) => f.ruleId === 'PDF-TAMPER-001' && f.severity === 'error'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('29. VALID_EAS_SCHEMES covers key DE/BE/FR/NL/EU Peppol EAS codes', () => {
    for (const code of ['EM', '0204', '0208', '9925', '0009', '0002', '0088', '0106', '9930']) {
      assert.ok(VALID_EAS_SCHEMES.has(code), `Missing EAS code ${code}`);
    }
  });

  it('30. KoSIT differential verifier degrades gracefully when pointed at a non-existent kositDir', () => {
    const missing = discoverKositInstallation('/nonexistent/path/kosit-missing-dir');
    // Only asserts discoverKositInstallation handles explicit invalid dir safely without throwing
    assert.ok(missing === null || typeof missing.jar === 'string');

    // Run verifier script with empty PATH/no java simulation check via direct API
    const kositInstalled = discoverKositInstallation();
    if (kositInstalled) {
      const diff = runDifferentialCheck();
      assert.equal(diff.skipped, false);
      assert.equal(diff.falsePositives, 0);
      assert.equal(diff.falseNegatives, 0);
      assert.equal(diff.passed, true);
    } else {
      const diff = runDifferentialCheck();
      assert.equal(diff.skipped, true);
    }
  });
});
