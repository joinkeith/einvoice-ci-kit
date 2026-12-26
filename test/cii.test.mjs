import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lintCiiXml, validateIban } from '../src/kosit/rules-cii.mjs';
import { buildValidXRechnungXml } from '../scripts/generate-fixtures.mjs';

describe('kosit-zugferd-lint: XRechnung 3.0.2 / ZUGFeRD 2.3 CII XML Rules', () => {
  it('01. passes a fully compliant XRechnung 3.0.2 CII invoice with 0 findings', () => {
    const res = lintCiiXml(buildValidXRechnungXml());
    assert.equal(res.findings.length, 0, JSON.stringify(res.findings, null, 2));
    assert.equal(res.meta.profile, 'xrechnung');
  });

  it('02. passes a valid ZUGFeRD 2.3 Extended invoice without German-only strictness failures', () => {
    const xml = buildValidXRechnungXml({
      specId: 'urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended',
    }).replace(/<ram:DefinedTradeContact>[\s\S]*?<\/ram:DefinedTradeContact>/, '');
    const res = lintCiiXml(xml);
    const errors = res.findings.filter((f) => f.severity === 'error');
    assert.equal(errors.length, 0, JSON.stringify(errors));
    assert.equal(res.meta.profile, 'zugferd');
  });

  it('03. enforces BR-DE-2 on ZUGFeRD XML when strictGerman=true', () => {
    const xml = buildValidXRechnungXml({
      specId: 'urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended',
    }).replace(/<ram:DefinedTradeContact>[\s\S]*?<\/ram:DefinedTradeContact>/, '');
    const res = lintCiiXml(xml, { strictGerman: true });
    assert.ok(res.findings.some((f) => f.ruleId === 'BR-DE-2' && f.severity === 'error'));
  });

  it('04. catches XML well-formedness errors (mismatched tag & unescaped &)', () => {
    const bad = `<?xml version="1.0"?>\n<rsm:CrossIndustryInvoice>\n<rsm:ExchangedDocument><ram:ID>A & B</ram:ID></rsm:Broken>\n</rsm:CrossIndustryInvoice>`;
    const res = lintCiiXml(bad);
    assert.ok(res.findings.filter((f) => f.ruleId === 'XML-SYNTAX').length >= 2);
  });

  it('05. rejects XXE DOCTYPE/ENTITY declarations as security error', () => {
    const xxe = `<?xml version="1.0"?>\n<!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>\n` + buildValidXRechnungXml().replace(/^<\?xml[^>]*\?>\n?/, '');
    const res = lintCiiXml(xxe);
    assert.ok(res.findings.some((f) => f.ruleId === 'XML-SYNTAX' && f.message.includes('XXE')));
  });

  it('06. flags non-CII root elements (e.g. UBL Invoice passed to CII validator)', () => {
    const ubl = `<?xml version="1.0"?><Invoice><cbc:ID>1</cbc:ID></Invoice>`;
    const res = lintCiiXml(ubl);
    assert.ok(res.findings.some((f) => f.ruleId === 'CII-ROOT-001'));
  });

  it('07. flags BR-DE-15 when BuyerReference (BT-10) is missing in XRechnung', () => {
    const xml = buildValidXRechnungXml().replace(/<ram:BuyerReference>.*?<\/ram:BuyerReference>/, '');
    const res = lintCiiXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'BR-DE-15' && f.severity === 'error'));
  });

  it('08. flags BR-DE-1 when payment instructions (BG-16) are missing', () => {
    const xml = buildValidXRechnungXml().replace(
      /<ram:SpecifiedTradeSettlementPaymentMeans>[\s\S]*?<\/ram:SpecifiedTradeSettlementPaymentMeans>/,
      ''
    );
    const res = lintCiiXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'BR-DE-1' && f.severity === 'error'));
  });

  it('09. flags BR-DE-2 when Seller Contact email or phone is missing', () => {
    const xml = buildValidXRechnungXml().replace(
      /<ram:EmailURIUniversalCommunication>[\s\S]*?<\/ram:EmailURIUniversalCommunication>/,
      ''
    );
    const res = lintCiiXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'BR-DE-2' && f.message.includes('BT-43')));
  });

  it('10. flags BR-DE-17 warning for non-recommended TypeCode (386) and BT-3 error for invalid UNCL1001 (999)', () => {
    const resWarn = lintCiiXml(buildValidXRechnungXml({ typeCode: '386' }));
    assert.ok(resWarn.findings.some((f) => f.ruleId === 'BR-DE-17' && f.severity === 'warning'));
    const resErr = lintCiiXml(buildValidXRechnungXml({ typeCode: '999' }));
    assert.ok(resErr.findings.some((f) => f.ruleId === 'BT-3' && f.severity === 'error'));
  });

  it('11. flags BT-31 invalid German VAT ID format (DE + 8 digits)', () => {
    const xml = buildValidXRechnungXml({ sellerVat: 'DE12345678' });
    const res = lintCiiXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'BT-31' && f.message.includes('DE12345678')));
  });

  it('12. flags BT-84 IBAN MOD-97 checksum tampering (1-digit alteration)', () => {
    const xml = buildValidXRechnungXml({ iban: 'DE89370400440532013001' });
    const res = lintCiiXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'BT-84' && f.message.includes('MOD-97')));
  });

  it('13. flags missing BT-84 IBAN when PaymentMeans TypeCode is 58 (SEPA)', () => {
    const xml = buildValidXRechnungXml().replace(
      /<ram:PayeePartyCreditorFinancialAccount>[\s\S]*?<\/ram:PayeePartyCreditorFinancialAccount>/,
      ''
    );
    const res = lintCiiXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'BT-84' && f.message.includes('BR-DE-23')));
  });

  it('14. flags BR-CO-15 when GrandTotalAmount (BT-112) != TaxBasis (BT-109) + Tax (BT-110)', () => {
    const xml = buildValidXRechnungXml({ grandTotal: '1195.00', duePayable: '1195.00' });
    const res = lintCiiXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'BR-CO-15' && f.severity === 'error'));
  });

  it('15. flags BR-CO-16 when DuePayableAmount (BT-115) disagrees with GrandTotal - Prepaid', () => {
    const xml = buildValidXRechnungXml({ duePayable: '1100.00' });
    const res = lintCiiXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'BR-CO-16' && f.severity === 'error'));
  });

  it('16. flags BR-CO-10 when LineTotalAmount (BT-106) != sum of line BT-131', () => {
    const xml = buildValidXRechnungXml().replace(
      /<ram:SpecifiedTradeSettlementHeaderMonetarySummation>\s*<ram:LineTotalAmount>1000\.00<\/ram:LineTotalAmount>/,
      '<ram:SpecifiedTradeSettlementHeaderMonetarySummation>\n        <ram:LineTotalAmount>950.00</ram:LineTotalAmount>'
    );
    const res = lintCiiXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'BR-CO-10'));
  });

  it('17. flags BR-CO-25 when DuePayable > 0 and both BT-9 and BT-20 are absent', () => {
    const xml = buildValidXRechnungXml().replace(
      /<ram:SpecifiedTradePaymentTerms>[\s\S]*?<\/ram:SpecifiedTradePaymentTerms>/,
      ''
    );
    const res = lintCiiXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'BR-CO-25' && f.severity === 'error'));
  });

  it('18. flags BR-DE-18 for malformed #SKONTO# grammar (comma decimal instead of dot)', () => {
    const xml = buildValidXRechnungXml({ paymentTermDesc: '#SKONTO#TAGE=14#PROZENT=2,00#' });
    const res = lintCiiXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'BR-DE-18' && f.severity === 'error'));
  });

  it('19. flags invalid calendar IssueDate (BT-2: 20260230)', () => {
    const xml = buildValidXRechnungXml({ issueDate: '20260230' });
    const res = lintCiiXml(xml);
    assert.ok(res.findings.some((f) => f.ruleId === 'BT-2' && f.message.includes('20260230')));
  });

  it('20. validates IBAN lengths and MOD-97 across EU countries accurately', () => {
    assert.equal(validateIban('DE89 3704 0044 0532 0130 00').valid, true);
    assert.equal(validateIban('FR14 2004 1010 0505 0001 3M02 606').valid, true);
    assert.equal(validateIban('DE893704004405320130').valid, false); // wrong DE length (20 vs 22)
    assert.equal(validateIban('DE00370400440532013000').valid, false); // invalid check digit
  });
});
