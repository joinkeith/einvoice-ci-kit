import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lintPdfTamper, extractTextFromContentStream } from '../src/kosit/rules-pdf-tamper.mjs';
import { buildSyntheticHybridPdf, buildValidXRechnungXml } from '../scripts/generate-fixtures.mjs';

describe('kosit-zugferd-lint: Visual PDF vs Hidden XML Anti-Tampering', () => {
  it('01. passes clean FlateDecode ZUGFeRD hybrid PDF when IBAN, Total, and Invoice ID match', () => {
    const xml = buildValidXRechnungXml();
    const pdf = buildSyntheticHybridPdf({
      visibleLines: [
        'Nordlicht Software GmbH',
        'Rechnungsnummer: INV-2026-0042',
        'Gesamtbetrag: 1.190,00 EUR',
        'IBAN: DE89 3704 0044 0532 0130 00',
      ],
      embeddedXml: xml,
      compress: true,
    });
    const res = lintPdfTamper(pdf);
    assert.equal(res.findings.length, 0, JSON.stringify(res.findings, null, 2));
    assert.equal(res.meta.hasEmbeddedXml, true);
    assert.deepEqual(res.meta.visibleIbans, ['DE89370400440532013000']);
  });

  it('02. catches BEC IBAN hijacking when visual PDF IBAN differs from hidden XML BT-84', () => {
    const hijackedXml = buildValidXRechnungXml({ iban: 'DE02120300000000202051' });
    const pdf = buildSyntheticHybridPdf({
      visibleLines: [
        'Rechnungsnummer: INV-2026-0042',
        'Gesamtbetrag: 1.190,00 EUR',
        'IBAN: DE89 3704 0044 0532 0130 00',
      ],
      embeddedXml: hijackedXml,
    });
    const res = lintPdfTamper(pdf);
    assert.ok(res.findings.some((f) => f.ruleId === 'PDF-TAMPER-001' && f.severity === 'error'));
  });

  it('03. catches Gross/Due Total tampering between visual PDF (1.190,00) and hidden XML (2380.00)', () => {
    const inflatedXml = buildValidXRechnungXml({
      lineTotal: '2000.00',
      taxBasis: '2000.00',
      taxTotal: '380.00',
      grandTotal: '2380.00',
      duePayable: '2380.00',
    });
    const pdf = buildSyntheticHybridPdf({
      visibleLines: [
        'Rechnungsnummer: INV-2026-0042',
        'Gesamtbetrag: 1.190,00 EUR',
        'IBAN: DE89 3704 0044 0532 0130 00',
      ],
      embeddedXml: inflatedXml,
    });
    const res = lintPdfTamper(pdf);
    assert.ok(res.findings.some((f) => f.ruleId === 'PDF-TAMPER-002' && f.severity === 'error'));
  });

  it('04. catches Invoice Number mismatch (swapped XML attached to wrong visual PDF)', () => {
    const otherXml = buildValidXRechnungXml({ invoiceId: 'INV-2026-9999' });
    const pdf = buildSyntheticHybridPdf({
      visibleLines: [
        'Rechnungsnummer: INV-2026-0042',
        'Gesamtbetrag: 1.190,00 EUR',
        'IBAN: DE89 3704 0044 0532 0130 00',
      ],
      embeddedXml: otherXml,
    });
    const res = lintPdfTamper(pdf);
    assert.ok(res.findings.some((f) => f.ruleId === 'PDF-TAMPER-003' && f.severity === 'error'));
  });

  it('05. supports detached --xml cross-check against visual-only PDF', () => {
    const visualOnlyPdf = buildSyntheticHybridPdf({
      visibleLines: [
        'Invoice INV-2026-0042',
        'Grand Total: $1,190.00',
        'IBAN: DE89 3704 0044 0532 0130 00',
      ],
      embeddedXml: null,
    });
    const xml = buildValidXRechnungXml();
    const res = lintPdfTamper(visualOnlyPdf, { externalXml: xml });
    assert.equal(res.findings.length, 0, JSON.stringify(res.findings, null, 2));
    assert.equal(res.meta.usedExternalXml, true);
  });

  it('06. warns PDF-TAMPER-004 on visual-only PDF without embedded XML or --xml', () => {
    const visualOnlyPdf = buildSyntheticHybridPdf({
      visibleLines: ['Plain visual invoice 1.190,00 EUR'],
      embeddedXml: null,
    });
    const res = lintPdfTamper(visualOnlyPdf);
    assert.ok(res.findings.some((f) => f.ruleId === 'PDF-TAMPER-004' && f.severity === 'warning'));
  });

  it('07. warns PDF-TAMPER-005 when multiple distinct IBANs appear on visual PDF', () => {
    const xml = buildValidXRechnungXml();
    const pdf = buildSyntheticHybridPdf({
      visibleLines: [
        'Rechnung INV-2026-0042',
        'Gesamtbetrag: 1.190,00 EUR',
        'Primary IBAN: DE89 3704 0044 0532 0130 00',
        'Old IBAN: DE02 1203 0000 0000 2020 51',
      ],
      embeddedXml: xml,
    });
    const res = lintPdfTamper(pdf);
    assert.ok(res.findings.some((f) => f.ruleId === 'PDF-TAMPER-005' && f.severity === 'warning'));
    assert.ok(res.findings.some((f) => f.ruleId === 'PDF-TAMPER-001' && f.severity === 'error'));
  });

  it('08. rejects non-PDF binary files cleanly with PDF-STRUCT-001', () => {
    const res = lintPdfTamper(Buffer.from('NOT A PDF FILE', 'utf8'));
    assert.ok(res.findings.some((f) => f.ruleId === 'PDF-STRUCT-001' && f.severity === 'error'));
  });

  it('09. decodes TJ kerning arrays and hex strings in PDF content streams accurately', () => {
    const stream = 'BT /F1 12 Tf [(IBAN:) -220 (DE89) -220 (370400440532013000)] TJ 0 -14 Td <546F74616C3A20313139302E3030> Tj ET';
    const lines = extractTextFromContentStream(stream);
    assert.ok(lines.join(' ').includes('DE89 370400440532013000'));
    assert.ok(lines.join(' ').includes('Total: 1190.00'));
  });

  it('10. supports uncompressed PDF streams as well as FlateDecode streams', () => {
    const pdf = buildSyntheticHybridPdf({
      visibleLines: [
        'Invoice: INV-2026-0042',
        'Total Due: 1,190.00 EUR',
        'IBAN DE89370400440532013000',
      ],
      embeddedXml: buildValidXRechnungXml(),
      compress: false,
    });
    const res = lintPdfTamper(pdf);
    assert.equal(res.findings.length, 0, JSON.stringify(res.findings, null, 2));
  });
});
