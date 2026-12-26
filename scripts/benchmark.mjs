#!/usr/bin/env node
/**
 * Reproducible local benchmark harness for einvoice-ci-kit.
 * Measures real throughput and p50/p95 latency across:
 * 1. XRechnung 3.0.2 CII XML linting
 * 2. DATEV EXTF v700/v13 (1,000-row batch) linting
 * 3. Visual PDF vs Hidden XML FlateDecode anti-tampering
 * 4. QuickBooks QBO/OFX (1,000-transaction statement) linting
 */

import { performance } from 'node:perf_hooks';
import { lintCiiXml } from '../src/kosit/rules-cii.mjs';
import { lintUblXml } from '../src/kosit/rules-ubl.mjs';
import { lintDatevExtf } from '../src/kosit/rules-datev.mjs';
import { lintPdfTamper } from '../src/kosit/rules-pdf-tamper.mjs';
import {
  buildValidXRechnungXml,
  buildDatevRow,
  encodeWin1252,
  buildSyntheticHybridPdf,
} from './generate-fixtures.mjs';
import { buildKositCompliantUblXml } from './verify-against-kosit.mjs';

function bench(name, iterations, fn) {
  // Warmup
  for (let i = 0; i < Math.min(20, Math.max(5, Math.floor(iterations / 10))); i++) fn();

  const samples = [];
  const t0 = performance.now();
  for (let i = 0; i < iterations; i++) {
    const s = performance.now();
    fn();
    samples.push(performance.now() - s);
  }
  const totalMs = performance.now() - t0;
  samples.sort((a, b) => a - b);
  const p50 = samples[Math.floor(samples.length * 0.5)];
  const p95 = samples[Math.floor(samples.length * 0.95)];
  const opsPerSec = (iterations / totalMs) * 1000;
  return { name, iterations, totalMs, p50, p95, opsPerSec };
}

async function run() {
  const xml = buildValidXRechnungXml();

  // 1,000-row DATEV EXTF batch (~180 KB)
  const datevHeader =
    '"EXTF";700;21;"Buchungsstapel";13;20261226220000000;;"RE";"";"";29098;55003;20260101;4;20261201;20261231;"Benchmark 1000 Rows";"";1;0;0;"EUR";;"";;;"03";;;"";""';
  const datevTitles =
    'Umsatz (ohne Soll/Haben-Kz);Soll/Haben-Kennzeichen;WKZ Umsatz;Kurs;Basis-Umsatz;WKZ Basis-Umsatz;Konto;Gegenkonto (ohne BU-Schlüssel);BU-Schlüssel;Belegdatum;Belegfeld 1;Belegfeld 2;Skonto;Buchungstext';
  const rows1k = Array.from({ length: 1000 }, (_, i) =>
    buildDatevRow({
      umsatz: `${100 + (i % 900)},50`,
      belegfeld1: `"INV-2026-${String(i + 1).padStart(5, '0')}"`,
      buchungstext: `"Order #${i + 1} München GmbH"`,
    })
  );
  const datev1kBuf = encodeWin1252([datevHeader, datevTitles, ...rows1k].join('\r\n') + '\r\n');

  const pdfBuf = buildSyntheticHybridPdf({
    visibleLines: [
      'Nordlicht Software GmbH',
      'Rechnungsnummer: INV-2026-0042',
      'Gesamtbetrag: 1.190,00 EUR',
      'IBAN: DE89 3704 0044 0532 0130 00',
    ],
    embeddedXml: xml,
    compress: true,
  });

  const ublXml = buildKositCompliantUblXml();
  const results = [
    bench('XRechnung 3.0.2 CII XML (single invoice)', 500, () => lintCiiXml(xml)),
    bench('XRechnung 3.0.2 / Peppol UBL 2.1 XML (single invoice)', 500, () => lintUblXml(ublXml)),
    bench('DATEV EXTF v700/v13 (1,000 booking rows, Win-1252)', 40, () => lintDatevExtf(datev1kBuf)),
    bench('ZUGFeRD Hybrid PDF/A-3 Anti-Tamper (FlateDecode)', 300, () => lintPdfTamper(pdfBuf)),
  ];

  // Dynamically include QBO benchmark if src/qbo/rules-qbo.mjs exists
  try {
    const { lintQboBuffer } = await import('../src/qbo/rules-qbo.mjs');
    const trns = Array.from({ length: 500 }, (_, i) =>
      `<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261210</DTPOSTED><TRNAMT>-12.50</TRNAMT><FITID>20261210${String(i).padStart(4, '0')}</FITID><NAME>VENDOR ${i}</NAME><MEMO>Monthly SaaS</MEMO></STMTTRN>`
    ).join('\r\n');
    const qbo500 = Buffer.from(
      `OFXHEADER:100\r\nDATA:OFXSGML\r\nVERSION:102\r\nSECURITY:NONE\r\nENCODING:USASCII\r\nCHARSET:1252\r\nCOMPRESSION:NONE\r\nOLDFILEUID:NONE\r\nNEWFILEUID:NONE\r\n\r\n<OFX><SIGNONMSGSRSV1><SONRS><STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS><DTSERVER>20261226</DTSERVER><LANGUAGE>ENG</LANGUAGE><INTU.BID>2430</INTU.BID></SONRS></SIGNONMSGSRSV1><BANKMSGSRSV1><STMTTRNRS><TRNUID>1</TRNUID><STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS><STMTRS><CURDEF>USD</CURDEF><BANKACCTFROM><BANKID>021000021</BANKID><ACCTID>12345</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM><BANKTRANLIST><DTSTART>20261201</DTSTART><DTEND>20261231</DTEND>${trns}</BANKTRANLIST><LEDGERBAL><BALAMT>3750.00</BALAMT><DTASOF>20261231</DTASOF></LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>\r\n`,
      'utf8'
    );
    results.push(bench('QuickBooks QBO/OFX (500 transactions)', 60, () => lintQboBuffer(qbo500, { opening: '10000.00' })));
  } catch {
    // qbo module not yet built
  }

  // Dynamically include camt.053 benchmark if src/camt/rules-camt053.mjs exists
  try {
    const { lintCamt053Xml } = await import('../src/camt/rules-camt053.mjs');
    const entries = Array.from({ length: 200 }, (_, i) =>
      `<Ntry><NtryRef>R-${i}</NtryRef><Amt Ccy="EUR">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>2026-12-15</Dt></BookgDt><AcctSvcrRef>SR-${i}</AcctSvcrRef></Ntry>`
    ).join('\n');
    const camt200 = `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><GrpHdr><MsgId>BENCH-1</MsgId><CreDtTm>2026-12-26T18:00:00Z</CreDtTm></GrpHdr><Stmt><Id>S-1</Id><Acct><Id><IBAN>DE89370400440532013000</IBAN></Id><Ccy>EUR</Ccy></Acct><Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">1000.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-12-01</Dt></Dt></Bal><Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">3000.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-12-26</Dt></Dt></Bal>${entries}</Stmt></BkToCstmrStmt></Document>`;
    results.push(bench('ISO 20022 camt.053.001.08 (200 booked entries)', 80, () => lintCamt053Xml(camt200)));
  } catch {
    // camt module not yet built
  }

  // Dynamically include DGFiP FEC benchmark
  try {
    const { lintFecBuffer } = await import('../src/fec/rules-fec.mjs');
    const hdr = [
      'JournalCode', 'JournalLib', 'EcritureNum', 'EcritureDate', 'CompteNum', 'CompteLib',
      'CompAuxNum', 'CompAuxLib', 'PieceRef', 'PieceDate', 'EcritureLib', 'Debit', 'Credit',
      'EcritureLet', 'DateLet', 'ValidDate', 'Montantdevise', 'Idevise',
    ].join('\t');
    const fecRows = [];
    for (let i = 1; i <= 500; i++) {
      const num = String(i).padStart(6, '0');
      fecRows.push(`VT\tVentes\t${num}\t20261215\t411000\tClients\t\t\tFA-${num}\t20261215\tFacture ${num}\t120,00\t0,00\t\t\t20261215\t\t`);
      fecRows.push(`VT\tVentes\t${num}\t20261215\t706000\tVentes\t\t\tFA-${num}\t20261215\tFacture ${num}\t0,00\t120,00\t\t\t20261215\t\t`);
    }
    const fec1kBuf = Buffer.from([hdr, ...fecRows].join('\r\n') + '\r\n', 'utf8');
    results.push(bench('French DGFiP FEC (1,000 rows, 500 entries, BigInt)', 40, () => lintFecBuffer(fec1kBuf)));
  } catch {
    // fec module not yet built
  }

  // Dynamically include Swiss SIX SPS v2.4 QR-bill benchmark
  try {
    const { lintQrBill, computeQrrCheckDigit } = await import('../src/qrbill/rules-qrbill.mjs');
    const qrr27 = '21000000000313947143000901' + computeQrrCheckDigit('21000000000313947143000901');
    const spc = [
      'SPC', '0200', '1', 'CH4431999123000889012',
      'S', 'Helvetia Precision AG', 'Bahnhofstrasse', '42', '8001', 'Zürich', 'CH',
      '', '', '', '', '', '', '',
      '1949.75', 'CHF',
      'S', 'Alpen Logistics GmbH', 'Marktgasse', '15', '3011', 'Bern', 'CH',
      'QRR', qrr27, 'Invoice INV-2026-042', 'EPD',
    ].join('\r\n');
    results.push(bench('Swiss SIX SPS v2.4 QR-bill (SPC 0200)', 500, () => lintQrBill(spc)));
  } catch {
    // qrbill module not yet built
  }

  // Dynamically include EU CBAM, US NACHA ACH, and US IRS 1099/EFW2 benchmarks
  try {
    const { lintCbamBuffer } = await import('../src/cbam/rules-cbam.mjs');
    const cbamHdr = 'cn_code,import_date,origin_country,net_mass_tonnes,emissions_basis,actual_see,verifier_accreditation,declarant_eori';
    const cbamRows = Array.from({ length: 200 }, (_, i) =>
      `72081000,2026-06-${String((i % 28) + 1).padStart(2, '0')},TR,0.2000,actual,1.85,DAkkS-01,DE123456789012345`
    );
    const cbamBuf = Buffer.from([cbamHdr, ...cbamRows].join('\n') + '\n', 'utf8');
    results.push(bench('EU CBAM (EU) 2025/2083 Ledger (200 import rows)', 80, () => lintCbamBuffer(cbamBuf)));
  } catch {
    // cbam module not yet built
  }

  try {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { lintNachaBuffer } = await import('../src/nacha/rules-nacha.mjs');
    const nachaPath = path.resolve(new URL('../test/fixtures/valid-nacha.ach', import.meta.url).pathname);
    if (fs.existsSync(nachaPath)) {
      const nachaBuf = fs.readFileSync(nachaPath);
      results.push(bench('US NACHA ACH 94-char Fixed-Width (single batch)', 500, () => lintNachaBuffer(nachaBuf)));
    }
  } catch {
    // nacha module not yet built
  }

  try {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { lintIris1099Csv, lintEfw2 } = await import('../src/iris/rules-iris.mjs');
    const efw2Path = path.resolve(new URL('../test/fixtures/valid-ssa.efw2', import.meta.url).pathname);
    if (fs.existsSync(efw2Path)) {
      const efw2Text = fs.readFileSync(efw2Path, 'utf8');
      results.push(bench('US SSA EFW2 512-char Fixed-Width W-2', 500, () => lintEfw2(efw2Text)));
    }
    const irisHdr = 'form_type,tax_year,payer_tin,payer_name,recipient_tin,recipient_tin_type,recipient_name,recipient_state,recipient_zip,amount,federal_tax_withheld';
    const irisRows = Array.from({ length: 200 }, (_, i) =>
      `1099-NEC,2026,12-3456789,Acme LLC,234-56-${String(1000 + i).padStart(4, '0')},SSN,Vendor ${i},CA,94107,2500.00,0.00`
    );
    const irisCsv = [irisHdr, ...irisRows].join('\n') + '\n';
    results.push(bench('US IRS IRIS 1099-NEC CSV (200 payees, TY2026 OBBBA)', 80, () => lintIris1099Csv(irisCsv)));
  } catch {
    // iris module not yet built
  }

  console.log(`Node ${process.version} | ${process.platform}/${process.arch} | Zero external dependencies`);
  console.log('');
  console.log('| Benchmark | Iterations | p50 (ms) | p95 (ms) | Throughput (ops/s) |');
  console.log('| --- | ---: | ---: | ---: | ---: |');
  for (const r of results) {
    console.log(
      `| ${r.name} | ${r.iterations} | ${r.p50.toFixed(3)} | ${r.p95.toFixed(3)} | ${r.opsPerSec.toFixed(1)} |`
    );
  }
}

run();
