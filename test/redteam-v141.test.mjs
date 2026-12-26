/**
 * v1.4.1 Comprehensive Red-Team Regression Suite (All 19 P1 + 24 P2 Findings from Codex Audit).
 * Every single finding is reproduced verbatim and asserted fixed to guarantee zero regressions.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { parseXml } from '../src/shared/xml-lite.mjs';
import { lintCiiXml } from '../src/kosit/rules-cii.mjs';
import { lintUblXml } from '../src/kosit/rules-ubl.mjs';
import { extractVisibleAmounts } from '../src/kosit/rules-pdf-tamper.mjs';
import { lintDatevExtf } from '../src/kosit/rules-datev.mjs';
import { detectXmlSyntax } from '../src/kosit/engine.mjs';
import { lintActionFile } from '../src/kosit/action-entry.mjs';
import { lintCamt053Xml } from '../src/camt/rules-camt053.mjs';
import { lintFecBuffer } from '../src/fec/rules-fec.mjs';
import { lintSpcPayload, lintJsonQrBill } from '../src/qrbill/rules-qrbill.mjs';
import { lintCbamBuffer, formatReport as formatCbamReport, lintBuffer as lintCbamBufferWithMeta } from '../src/cbam/engine.mjs';
import { lintNachaBuffer } from '../src/nacha/rules-nacha.mjs';
import { lintIris1099Csv, lintEfw2 } from '../src/iris/rules-iris.mjs';
import { formatSarif } from '../src/shared/formatters.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const FIX = path.join(ROOT, 'test', 'fixtures');
const BIN = path.join(ROOT, 'bin');

const readFix = (name) => fs.readFileSync(path.join(FIX, name), 'utf8');
const readFixBuf = (name) => fs.readFileSync(path.join(FIX, name));

function runNode(scriptPath, args = [], envExtra = {}) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...envExtra },
  });
}

describe('v1.4.1 Red-Team Regression: P1 Fixes (19/19)', () => {
  it('P1-01. CII & UBL reject 1-cent DuePayableAmount / PayableAmount discrepancy (BR-CO-16)', () => {
    const badCii = readFix('valid-xrechnung-302.xml').replace(
      '<ram:DuePayableAmount>1190.00</ram:DuePayableAmount>',
      '<ram:DuePayableAmount>1190.01</ram:DuePayableAmount>'
    );
    const ciiFindings = lintCiiXml(badCii, { strictGerman: true }).findings;
    assert.ok(ciiFindings.some((f) => f.ruleId === 'BR-CO-16' && f.severity === 'error'));

    const badUbl = readFix('valid-peppol-be-ubl.xml').replace(
      '<cbc:PayableAmount currencyID="EUR">2420.00</cbc:PayableAmount>',
      '<cbc:PayableAmount currencyID="EUR">2420.01</cbc:PayableAmount>'
    );
    const ublFindings = lintUblXml(badUbl).findings;
    assert.ok(ublFindings.some((f) => f.ruleId === 'BR-CO-16' && f.severity === 'error'));
  });

  it('P1-02. PDF extractVisibleAmounts parses ungrouped 4-digit "1190.00 EUR" as 1190.00 (not 190.00)', () => {
    const { allAmounts } = extractVisibleAmounts(['Total due: 1190.00 EUR']);
    assert.ok(allAmounts.includes(11900000n), `Expected 1190.00, got ${JSON.stringify(allAmounts.map(String))}`);
    assert.ok(!allAmounts.includes(1900000n), 'Must not extract truncated 190.00');
  });

  it('P1-03. XRechnung strict mode enforces BT-23 in both CII and UBL', () => {
    const ciiNoBt23 = readFix('valid-xrechnung-302.xml').replace(
      /<ram:BusinessProcessSpecifiedDocumentContextParameter>[\s\S]*?<\/ram:BusinessProcessSpecifiedDocumentContextParameter>/,
      ''
    );
    assert.ok(lintCiiXml(ciiNoBt23, { strictGerman: true }).findings.some((f) => f.ruleId === 'BT-23' && f.severity === 'error'));

    const ublNoBt23 = readFix('valid-xrechnung-302-ubl.xml').replace(/<cbc:ProfileID>[^<]*<\/cbc:ProfileID>/, '');
    assert.ok(lintUblXml(ublNoBt23, { strictGerman: true }).findings.some((f) => f.ruleId === 'BT-23' && f.severity === 'error'));
  });

  it('P1-04. CII requires schemeID on both Seller and Buyer URIID (BR-62, BR-63)', () => {
    const noScheme = readFix('valid-xrechnung-302.xml').replaceAll(' schemeID="EM"', '');
    const findings = lintCiiXml(noScheme, { strictGerman: true }).findings;
    assert.ok(findings.some((f) => f.ruleId === 'BR-62' && f.severity === 'error'));
    assert.ok(findings.some((f) => f.ruleId === 'BR-63' && f.severity === 'error'));
  });

  it('P1-05. UBL with Peppol ProfileID and invalid CustomizationID="bad" fails PEPPOL-EN16931-R004', () => {
    const badCust = readFix('valid-peppol-be-ubl.xml').replace(
      /<cbc:CustomizationID>[^<]*<\/cbc:CustomizationID>/,
      '<cbc:CustomizationID>bad</cbc:CustomizationID>'
    );
    const findings = lintUblXml(badCust).findings;
    assert.ok(findings.some((f) => f.ruleId === 'PEPPOL-EN16931-R004' && f.severity === 'error'));
  });

  it('P1-06. UBL PaymentMeansCode 59 without PaymentMandate/ID fails PEPPOL-EN16931-R061', () => {
    const pm59 = readFix('valid-peppol-be-ubl.xml').replace(
      '<cbc:PaymentMeansCode>58</cbc:PaymentMeansCode>',
      '<cbc:PaymentMeansCode>59</cbc:PaymentMeansCode>'
    );
    const findings = lintUblXml(pm59).findings;
    assert.ok(findings.some((f) => f.ruleId === 'PEPPOL-EN16931-R061' && f.severity === 'error'));
  });

  it('P1-07. UBL Peppol line amount mismatch (price or line AllowanceCharge) is fatal error (R120)', () => {
    const badPrice = readFix('valid-peppol-be-ubl.xml').replace(
      '<cbc:PriceAmount currencyID="EUR">1000.00</cbc:PriceAmount>',
      '<cbc:PriceAmount currencyID="EUR">50.00</cbc:PriceAmount>'
    );
    assert.ok(lintUblXml(badPrice).findings.some((f) => f.ruleId === 'PEPPOL-EN16931-R120' && f.severity === 'error'));

    const withAllowance = readFix('valid-peppol-be-ubl.xml').replace(
      '</cac:InvoiceLine>',
      `<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:Amount currencyID="EUR">100.00</cbc:Amount></cac:AllowanceCharge></cac:InvoiceLine>`
    );
    assert.ok(lintUblXml(withAllowance).findings.some((f) => f.ruleId === 'PEPPOL-EN16931-R120' && f.severity === 'error'));
  });

  it('P1-08. Missing TaxSubtotal/TaxAmount (UBL) and CalculatedAmount (CII) emit BR-46 error', () => {
    const ublNoTax = readFix('valid-peppol-be-ubl.xml').replace(
      /<cac:TaxSubtotal>([\s\S]*?)<cbc:TaxAmount[^>]*>[^<]*<\/cbc:TaxAmount>/,
      '<cac:TaxSubtotal>$1'
    );
    assert.ok(lintUblXml(ublNoTax).findings.some((f) => f.ruleId === 'BR-46' && f.severity === 'error'));

    const ciiNoTax = readFix('valid-xrechnung-302.xml').replace(
      /<ram:CalculatedAmount>[^<]*<\/ram:CalculatedAmount>/,
      ''
    );
    assert.ok(lintCiiXml(ciiNoTax).findings.some((f) => f.ruleId === 'BR-46' && f.severity === 'error'));
  });

  it('P1-09. UBL PaymentMeansCode 30 allows Belgian local BBAN under BT-84 without false IBAN error', () => {
    const bban = readFix('valid-peppol-be-ubl.xml')
      .replace('<cbc:PaymentMeansCode>58</cbc:PaymentMeansCode>', '<cbc:PaymentMeansCode>30</cbc:PaymentMeansCode>')
      .replace('<cbc:ID>BE68539007547034</cbc:ID>', '<cbc:ID>539007547034</cbc:ID>');
    const findings = lintUblXml(bban).findings;
    assert.equal(findings.filter((f) => f.severity === 'error').length, 0);
  });

  it('P1-10. CBAM 15 x 3333.34 kg accumulates exactly 50.0001 t and triggers CBAM-THR-001', () => {
    const rows = ['cn_code,year,origin_country,net_mass_kg'];
    for (let i = 0; i < 15; i++) rows.push('72081000,2026,TR,3333.34');
    const { findings, meta } = lintCbamBuffer(rows.join('\n'));
    assert.equal(meta.annualSummary['2026'].totalMassTonnes, '50.0001');
    assert.ok(findings.some((f) => f.ruleId === 'CBAM-THR-001' && f.severity === 'error'));
  });

  it('P1-11. CBAM groups annual tonnage per importer EORI without merging distinct importers', () => {
    const csv = [
      'cn_code,year,origin_country,net_mass_tonnes,importer_eori',
      '72081000,2026,TR,30,DE123456789012345',
      '72081000,2026,TR,30,FR12345678901234',
    ].join('\n');
    const { findings } = lintCbamBuffer(csv);
    assert.equal(findings.filter((f) => f.ruleId === 'CBAM-THR-001').length, 0);
    assert.equal(findings.filter((f) => f.severity === 'error').length, 0);
  });

  it('P1-12. CBAM 50t exact (2026) and 51t in 2025 do NOT trigger CBAM-THR-001 error', () => {
    const exact50 = 'cn_code,year,origin_country,net_mass_tonnes\n72081000,2026,TR,50\n';
    assert.equal(lintCbamBuffer(exact50).findings.filter((f) => f.ruleId === 'CBAM-THR-001').length, 0);
    assert.equal(lintCbamBuffer(exact50).findings.filter((f) => f.severity === 'error').length, 0);

    const pre2026 = 'cn_code,year,origin_country,net_mass_tonnes\n72081000,2025,TR,51\n';
    assert.equal(lintCbamBuffer(pre2026).findings.filter((f) => f.ruleId === 'CBAM-THR-001').length, 0);
    assert.equal(lintCbamBuffer(pre2026).findings.filter((f) => f.severity === 'error').length, 0);
  });

  it('P1-13. CBAM excludes Annex I scrap steel CN heading 7204 (72044990) from threshold', () => {
    const scrap = 'cn_code,year,origin_country,net_mass_tonnes\n72044990,2026,TR,51\n';
    const { findings } = lintCbamBuffer(scrap);
    assert.equal(findings.filter((f) => f.severity === 'error').length, 0);
    assert.equal(findings.filter((f) => f.ruleId === 'CBAM-THR-001').length, 0);
  });

  it('P1-14. CBAM rejects CSV row with extra unquoted columns ("1,000" -> 5 cols for 4-col header)', () => {
    const badCols = 'cn_code,year,origin_country,net_mass_tonnes\n72081000,2026,TR,1,000\n';
    const { findings } = lintCbamBuffer(badCols);
    assert.ok(findings.some((f) => f.severity === 'error'));
  });

  it('P1-15. NACHA rejects credit Type 6 (code 22) inside debits-only batch (Service Class 225)', () => {
    const lines = readFix('valid-nacha.ach').split(/\r?\n/).filter(Boolean);
    lines[1] = '5225' + lines[1].slice(4);
    lines[3] = '8225' + lines[3].slice(4);
    const { findings } = lintNachaBuffer(lines.join('\r\n') + '\r\n');
    assert.ok(findings.some((f) => f.severity === 'error'));
  });

  it('P1-16. NACHA rejects empty batch (0 Type 6 entries between Type 5 and Type 8)', () => {
    const lines = readFix('valid-nacha.ach').split(/\r?\n/).filter(Boolean);
    // Remove index 2 (Type 6), zero counts/hash/totals in Type 8 & Type 9, add one 9x94 padding line
    const rec8 = lines[3].slice(0, 4) + '0'.repeat(40) + lines[3].slice(44);
    const rec9 = lines[4].slice(0, 13) + '0'.repeat(42) + lines[4].slice(55);
    const emptyBatch = [lines[0], lines[1], rec8, rec9, ...Array.from({ length: 6 }, () => '9'.repeat(94))];
    const { findings } = lintNachaBuffer(emptyBatch.join('\r\n') + '\r\n');
    assert.ok(findings.some((f) => f.severity === 'error'));
  });

  it('P1-17. IRIS rejects unknown recipient_tin_type typo "SNS" instead of falling back to EIN', () => {
    const badType = readFix('valid-iris-1099.csv').replace('234-56-7890,SSN', '666-12-3456,SNS');
    const { findings } = lintIris1099Csv(badType);
    assert.ok(findings.some((f) => f.severity === 'error'));
  });

  it('P1-18. EFW2 checks Box 4 against Box 3 + Box 7 combined and catches zero-base nonzero Box 4', () => {
    const baseLines = readFix('valid-ssa.efw2').split(/\r?\n/).filter(Boolean);
    const patchAt = (line, pos1, val) => line.slice(0, pos1 - 1) + val + line.slice(pos1 - 1 + val.length);

    // Zero Box 3 & Box 7 with $4,960 Box 4 -> error
    const zeroLines = [...baseLines];
    zeroLines[2] = patchAt(zeroLines[2], 210, '00000000000');
    zeroLines[3] = patchAt(zeroLines[3], 40, '000000000000000');
    const zeroRes = lintEfw2(zeroLines.join('\r\n') + '\r\n');
    assert.ok(zeroRes.findings.some((f) => f.ruleId === 'EFW2-RW-004' && f.severity === 'error'));

    // Box 3 = $79,000 + Box 7 = $1,000 + Box 4 = $4,960 (6.2% of $80k) -> 0 errors/warnings
    const tipLines = [...baseLines];
    tipLines[2] = patchAt(patchAt(tipLines[2], 210, '00007900000'), 254, '00000100000');
    tipLines[3] = patchAt(patchAt(tipLines[3], 40, '000000007900000'), 100, '000000000100000');
    const tipRes = lintEfw2(tipLines.join('\r\n') + '\r\n');
    assert.equal(tipRes.findings.length, 0, `Unexpected findings: ${JSON.stringify(tipRes.findings)}`);
  });

  it('P1-19. EFW2 reconciles RW Box 7 against RT pos 100-114', () => {
    const lines = readFix('valid-ssa.efw2').split(/\r?\n/).filter(Boolean);
    lines[3] = lines[3].slice(0, 99) + '000000000000001' + lines[3].slice(114);
    const { findings } = lintEfw2(lines.join('\r\n') + '\r\n');
    assert.ok(findings.some((f) => f.ruleId === 'EFW2-RT-002' && f.severity === 'error'));
  });
});

describe('v1.4.1 Red-Team Regression: P2 Fixes (24/24)', () => {
  it('P2-01. xml-lite rejects malformed numeric entity &#65x; and duplicate attributes', () => {
    const badEnt = parseXml('<root><id>&#65x;</id></root>');
    assert.ok(badEnt.errors.length > 0);

    const dupAttr = parseXml('<root><id schemeID="EM" schemeID="0204">a@b.de</id></root>');
    assert.ok(dupAttr.errors.some((e) => /duplicate attribute/i.test(e.message)));
  });

  it('P2-02. detectXmlSyntax handles >2048-char comment prologue without misrouting UBL to CII', () => {
    const longComment = `<!-- ${'x'.repeat(2500)} -->\n`;
    const ubl = readFix('valid-xrechnung-302-ubl.xml').replace('?>', `?>\n${longComment}`);
    assert.equal(detectXmlSyntax(ubl), 'ubl');
  });

  it('P2-03. UBL & CAMT verify actual bound root namespace (reject xmlns="urn:wrong" xmlns:unused=...)', () => {
    const badUblNs = readFix('valid-peppol-be-ubl.xml').replace(
      'xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"',
      'xmlns="urn:wrong" xmlns:unused="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"'
    );
    assert.ok(lintUblXml(badUblNs).findings.some((f) => f.severity === 'error'));

    const badCamtNs = readFix('valid-camt053-v08.xml').replace(
      'xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"',
      'xmlns="urn:wrong" xmlns:unused="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"'
    );
    assert.ok(lintCamt053Xml(badCamtNs).findings.some((f) => f.severity === 'error'));
  });

  it('P2-04. UBL catches Peppol R008 empty leaf, BR-21 missing line ID, and R101 DocumentReference', () => {
    const emptyLeaf = readFix('valid-peppol-be-ubl.xml').replace('<cbc:DocumentCurrencyCode>', '<cbc:Note/><cbc:DocumentCurrencyCode>');
    assert.ok(lintUblXml(emptyLeaf).findings.some((f) => f.ruleId === 'PEPPOL-EN16931-R008' && f.severity === 'error'));

    const noLineId = readFix('valid-peppol-be-ubl.xml').replace(/<cac:InvoiceLine>\s*<cbc:ID>[^<]*<\/cbc:ID>/, '<cac:InvoiceLine>');
    assert.ok(lintUblXml(noLineId).findings.some((f) => f.ruleId === 'BR-21' && f.severity === 'error'));

    const badDocRef = readFix('valid-peppol-be-ubl.xml').replace(
      '</cac:InvoiceLine>',
      '<cac:DocumentReference><cbc:ID>A</cbc:ID></cac:DocumentReference></cac:InvoiceLine>'
    );
    assert.ok(lintUblXml(badDocRef).findings.some((f) => f.ruleId === 'PEPPOL-EN16931-R101' && f.severity === 'error'));
  });

  it('P2-05. Unparseable optional PrepaidAmount / TotalPrepaidAmount emits error instead of 0', () => {
    const badUbl = readFix('valid-peppol-be-ubl.xml').replace(
      '<cbc:PayableAmount',
      '<cbc:PrepaidAmount currencyID="EUR">bad</cbc:PrepaidAmount><cbc:PayableAmount'
    );
    assert.ok(lintUblXml(badUbl).findings.some((f) => f.severity === 'error'));

    const badCii = readFix('valid-xrechnung-302.xml').replace(
      '<ram:DuePayableAmount>',
      '<ram:TotalPrepaidAmount>bad</ram:TotalPrepaidAmount><ram:DuePayableAmount>'
    );
    assert.ok(lintCiiXml(badCii).findings.some((f) => f.severity === 'error'));
  });

  it('P2-06. DATEV UTF-8 BOM rejects invalid 0xFF byte and NUL 0x00 byte', () => {
    const buf = readFixBuf('valid-datev-utf8-bom.csv');
    const idx = buf.indexOf(Buffer.from('Beratung'));
    assert.ok(idx > 0);
    const badFf = Buffer.from(buf);
    badFf[idx] = 0xff;
    assert.ok(lintDatevExtf(badFf).findings.some((f) => f.severity === 'error'));

    const badNul = Buffer.from(buf);
    badNul[idx] = 0x00;
    assert.ok(lintDatevExtf(badNul).findings.some((f) => f.severity === 'error'));
  });

  it('P2-07. DATEV rejects invalid timestamp HHMMSS (999999) and normalizes leading-zero Umsatz for Storno', () => {
    const buf = readFixBuf('valid-datev-utf8-bom.csv');
    const str = buf.toString('utf8');
    const badTs = str.replace('20261226220000000', '20261226999999000');
    assert.ok(lintDatevExtf(Buffer.from(badTs, 'utf8')).findings.some((f) => f.severity === 'error'));

    const leadingZeroFlip = str.replace('238,00;"S"', '0238,00;"H"');
    assert.ok(lintDatevExtf(Buffer.from(leadingZeroFlip, 'utf8')).findings.some((f) => f.ruleId === 'DATEV-STORNO-001'));
  });

  it('P2-08. CAMT mixed-currency entry sets reconciled=null instead of true', () => {
    const mixed = readFix('valid-camt053-v08.xml').replace('<Amt Ccy="EUR">1500.00</Amt>', '<Amt Ccy="USD">1500.00</Amt>');
    const res = lintCamt053Xml(mixed);
    assert.ok(res.findings.some((f) => f.ruleId === 'CAMT-CCY-001'));
    assert.equal(res.meta.statements[0].reconciled, null);
  });

  it('P2-09. Excess non-zero decimal precision (>4 digits) rejected in CAMT & FEC', () => {
    const badCamt = readFix('valid-camt053-v08.xml').replace('<Amt Ccy="EUR">1500.00</Amt>', '<Amt Ccy="EUR">1500.00004</Amt>');
    assert.ok(lintCamt053Xml(badCamt).findings.some((f) => f.severity === 'error'));

    const badFec = readFix('valid-dgfip-fec.txt').replace('1200,00', '1200,00004');
    assert.ok(lintFecBuffer(badFec).findings.some((f) => f.severity === 'error'));
  });

  it('P2-10. FEC does not mask per-journal sequence gap when numbers overlap across journals (VT:1,3 + BQ:1,2)', () => {
    const hdr = readFix('valid-dgfip-fec.txt').split(/\r?\n/)[0];
    const fec = [
      hdr,
      'VT\tVentes\t1\t20260110\t411000\tClients\tC1\tA\tF1\t20260110\tV1\t100,00\t0,00\t\t\t20260110\t\t',
      'VT\tVentes\t1\t20260110\t707000\tVentes\t\t\tF1\t20260110\tV1\t0,00\t100,00\t\t\t20260110\t\t',
      'VT\tVentes\t3\t20260112\t411000\tClients\tC1\tA\tF3\t20260112\tV3\t100,00\t0,00\t\t\t20260112\t\t',
      'VT\tVentes\t3\t20260112\t707000\tVentes\t\t\tF3\t20260112\tV3\t0,00\t100,00\t\t\t20260112\t\t',
      'BQ\tBanque\t1\t20260111\t512000\tBanque\t\t\tB1\t20260111\tR1\t100,00\t0,00\t\t\t20260111\t\t',
      'BQ\tBanque\t1\t20260111\t411000\tClients\tC1\tA\tB1\t20260111\tR1\t0,00\t100,00\t\t\t20260111\t\t',
      'BQ\tBanque\t2\t20260113\t512000\tBanque\t\t\tB2\t20260113\tR2\t100,00\t0,00\t\t\t20260113\t\t',
      'BQ\tBanque\t2\t20260113\t411000\tClients\tC1\tA\tB2\t20260113\tR2\t0,00\t100,00\t\t\t20260113\t\t',
    ].join('\n');
    const { findings } = lintFecBuffer(fec);
    assert.ok(findings.some((f) => f.ruleId === 'FEC-SEQ-001'));
  });

  it('P2-11. FEC displays 4 decimal places when sub-cent imbalance occurs (1200.0001 vs 1200.0000)', () => {
    const subCent = readFix('valid-dgfip-fec.txt').replace('1200,00', '1200,0001');
    const { findings } = lintFecBuffer(subCent);
    const bal = findings.find((f) => f.ruleId === 'FEC-BAL-001');
    assert.ok(bal);
    assert.ok(bal.message.includes('0.0001'), `Expected 4-decimal diff in: ${bal.message}`);
  });

  it('P2-12. QR-bill SPC rejects whitespace-only required address lines (6, 9, 10)', () => {
    const base = readFix('valid-swiss-qrbill.spc').split(/\r?\n/);
    for (const lineIdx of [5, 8, 9]) {
      const mod = [...base];
      mod[lineIdx] = '   ';
      assert.ok(lintSpcPayload(mod.join('\r\n')).findings.some((f) => f.severity === 'error'));
    }
  });

  it('P2-13. QR-bill JSON rejects non-object ultimateCreditor string and debtor array', () => {
    const baseObj = {
      iban: 'CH4431999123000889012',
      creditor: { addressType: 'S', name: 'Test AG', postalCode: '8001', town: 'Zurich', country: 'CH' },
      amount: '100.00',
      currency: 'CHF',
      referenceType: 'QRR',
      reference: '210000000003139471430009017',
    };
    assert.ok(lintJsonQrBill({ ...baseObj, ultimateCreditor: 'Someone' }).findings.some((f) => f.severity === 'error'));
    assert.ok(lintJsonQrBill({ ...baseObj, debtor: [{ addressType: 'K' }] }).findings.some((f) => f.severity === 'error'));
  });

  it('P2-14. CBAM JSON rejects non-string verifier_accreditation ({}) and negative actual_see ("-0.00001")', () => {
    const badVer = JSON.stringify([
      { cn_code: '72081000', year: 2026, origin_country: 'TR', net_mass_tonnes: 10, emissions_basis: 'actual', actual_see: '1.5', verifier_accreditation: {} },
    ]);
    assert.ok(lintCbamBuffer(badVer).findings.some((f) => f.severity === 'error'));

    const negSee = JSON.stringify([
      { cn_code: '72081000', year: 2026, origin_country: 'TR', net_mass_tonnes: 10, emissions_basis: 'actual', actual_see: '-0.00001', verifier_accreditation: 'ACC-1' },
    ]);
    assert.ok(lintCbamBuffer(negSee).findings.some((f) => f.severity === 'error'));
  });

  it('P2-15. IRIS rejects malformed CSV quote ("35"00.00) and duplicate normalized header columns', () => {
    const badQuote = readFix('valid-iris-1099.csv').replace('3500.00', '"35"00.00');
    assert.ok(lintIris1099Csv(badQuote).findings.some((f) => f.severity === 'error'));

    const lines = readFix('valid-iris-1099.csv').split(/\r?\n/).filter(Boolean);
    const dupHeader = [lines[0] + ',amount', lines[1] + ',-100', lines[2] + ',0'].join('\n');
    assert.ok(lintIris1099Csv(dupHeader).findings.some((f) => f.severity === 'error'));
  });

  it('P2-16. IRIS 1099-K warns on exact $20,000.00 + 201 txns (TPSO) and exempts payment_card channel', () => {
    const tpsoExact = [
      'form_type,tax_year,payer_tin,payer_name,recipient_tin,recipient_tin_type,recipient_name,recipient_state,recipient_zip,amount,federal_tax_withheld,num_transactions',
      '1099-K,2026,47-2938471,Acme Pay,234-56-7890,SSN,Jordan Taylor,CA,94107,20000.00,0.00,201',
    ].join('\n');
    assert.ok(lintIris1099Csv(tpsoExact).findings.some((f) => f.ruleId === 'IRIS-OBBBA-002' && f.severity === 'warning'));

    const cardTxn = [
      'form_type,tax_year,payer_tin,payer_name,recipient_tin,recipient_tin_type,recipient_name,recipient_state,recipient_zip,amount,federal_tax_withheld,num_transactions,payment_type',
      '1099-K,2026,47-2938471,Acme Pay,234-56-7890,SSN,Jordan Taylor,CA,94107,500.00,0.00,3,payment_card',
    ].join('\n');
    assert.equal(lintIris1099Csv(cardTxn).findings.filter((f) => f.ruleId === 'IRIS-OBBBA-002').length, 0);
  });

  it('P2-17. NACHA scopes 2026 description rules to >=2026-03-20 and skips non-ecommerce WEB RENT', () => {
    const lines2025 = readFix('valid-nacha.ach').split(/\r?\n/).filter(Boolean);
    lines2025[0] = lines2025[0].slice(0, 23) + '251226' + lines2025[0].slice(29);
    lines2025[1] = lines2025[1].slice(0, 53) + 'SALARY    ' + lines2025[1].slice(63, 69) + '251228' + lines2025[1].slice(75);
    assert.equal(lintNachaBuffer(lines2025.join('\r\n') + '\r\n').findings.length, 0);

    const webRent = readFix('valid-nacha.ach').split(/\r?\n/).filter(Boolean);
    webRent[1] = webRent[1].slice(0, 1) + '225' + webRent[1].slice(4, 50) + 'WEB' + 'RENT      ' + webRent[1].slice(63);
    webRent[2] = '627' + webRent[2].slice(3);
    webRent[3] = '8225' + webRent[3].slice(4, 20) + '000000250000' + '000000000000' + webRent[3].slice(44);
    webRent[4] = webRent[4].slice(0, 31) + '000000250000' + '000000000000' + webRent[4].slice(55);
    const resRent = lintNachaBuffer(webRent.join('\r\n') + '\r\n');
    assert.equal(resRent.findings.filter((f) => f.ruleId === 'NACHA-2026-002').length, 0);
  });

  it('P2-18. All CLIs reject option-swallowing (--format --badflag) and empty values (--output=)', () => {
    const res1 = runNode(path.join(BIN, 'cbam-lint.mjs'), [
      '--format',
      '--badflag',
      '--format',
      'json',
      path.join(FIX, 'valid-cbam-ledger.csv'),
    ]);
    assert.equal(res1.status, 2);

    const res2 = runNode(path.join(BIN, 'cbam-lint.mjs'), ['--output=', path.join(FIX, 'valid-cbam-ledger.csv')]);
    assert.equal(res2.status, 2);
  });

  it('P2-19. kosit-zugferd-lint --xml <dir> exits 2 (CLI/IO error), not 1', () => {
    const res = runNode(path.join(BIN, 'kosit-zugferd-lint.mjs'), [
      '--xml',
      '.',
      path.join(FIX, 'valid-zugferd-hybrid.pdf'),
    ]);
    assert.equal(res.status, 2);
  });

  it('P2-20. SARIF 2.1.0 URI encodes spaces/# and maps <buffer> to valid relative URI', () => {
    const sarifBuf = JSON.parse(formatCbamReport([lintCbamBufferWithMeta('')], { format: 'sarif' }));
    const uriBuf = sarifBuf.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri;
    assert.equal(uriBuf, 'in-memory-input');

    const sarifSpace = JSON.parse(
      formatSarif(
        [{ file: 'dir/a b#1.csv', detector: 'test', findings: [{ ruleId: 'T1', severity: 'error', message: 'm', line: 1 }] }],
        { toolName: 'test', version: '1.4.1' }
      )
    );
    const uriEnc = sarifSpace.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri;
    assert.equal(uriEnc, 'dir/a%20b%231.csv');
  });

  it('P2-21. CBAM single-line JSON [{},{}] reports physical line 1 (not nonexistent line 2)', () => {
    const { findings } = lintCbamBuffer('[{},{}]');
    assert.ok(findings.length > 0);
    assert.ok(findings.every((f) => f.line === 1 || f.line === null), `Bad line numbers: ${JSON.stringify(findings.map((f) => f.line))}`);
  });

  it('P2-22. Action INPUT_FORMAT=sarif outputs clean parseable JSON without ::error stdout pollution', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'einvoice-action-sarif-clean-'));
    try {
      const res = runNode(path.join(ROOT, 'src', 'kosit', 'action-entry.mjs'), [], {
        INPUT_PATHS: path.join(ROOT, 'examples', '04-french-fec', 'invalid-fec-471-caisse-seq.txt'),
        INPUT_FORMAT: 'sarif',
        'INPUT_SARIF-OUTPUT': path.join(tmpDir, 'out.sarif'),
      });
      assert.equal(res.status, 1);
      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.version, '2.1.0');
      assert.ok(!res.stdout.includes('::error'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('P2-23. Action auto-routes valid-bank.csv to bank CSV engine (0 errors, not DATEV)', () => {
    const res = lintActionFile(path.join(FIX, 'valid-bank.csv'));
    assert.equal(res.findings.filter((f) => f.severity === 'error').length, 0);
  });

  it('P2-24. .pre-commit-hooks.yaml matches case-insensitive & example paths, and Dockerfile sets node ownership + a+rX', () => {
    const yaml = fs.readFileSync(path.join(ROOT, '.pre-commit-hooks.yaml'), 'utf8');
    const regexes = Array.from(yaml.matchAll(/files:\s*'([^']+)'/g)).map((m) => {
      const raw = m[1];
      const ci = raw.startsWith('(?i)');
      return new RegExp(ci ? raw.slice(4) : raw, ci ? 'i' : '');
    });
    const samples = [
      'examples/01-einvoice-xrechnung/invalid-missing-bt10-math.xml',
      'examples/04-french-fec/invalid-fec-471-caisse-seq.txt',
      'EXTF_Buchungsstapel.csv',
      'CBAM.csv',
      'test.ACH',
    ];
    for (const s of samples) {
      assert.ok(regexes.some((re) => re.test(s)), `No pre-commit hook matched: ${s}`);
    }

    const df = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
    assert.ok(df.includes('COPY --chown=node:node'));
    assert.ok(df.includes('chmod -R a+rX'));
  });
});
