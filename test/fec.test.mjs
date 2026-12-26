import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  FEC_REQUIRED_COLUMNS,
  lintBuffer,
  formatReport,
  decodeFecBuffer,
  parseFecDate,
} from '../src/fec/engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '..', 'bin', 'fec-lint.mjs');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fec-lint-test-'));
after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function writeTmp(name, content) {
  const full = path.join(tmpDir, name);
  fs.writeFileSync(full, content);
  return full;
}

function runCli(args) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: 'utf8',
  });
}

function makeRow(overrides = {}) {
  const base = {
    JournalCode: 'VE',
    JournalLib: 'Ventes',
    EcritureNum: '000001',
    EcritureDate: '20260115',
    CompteNum: '411000',
    CompteLib: 'Clients',
    CompAuxNum: 'CLI001',
    CompAuxLib: 'Client Alpha',
    PieceRef: 'FA-2026-001',
    PieceDate: '20260115',
    EcritureLib: 'Facture vente',
    Debit: '120,00',
    Credit: '0,00',
    EcritureLet: '',
    DateLet: '',
    ValidDate: '20260115',
    Montantdevise: '',
    Idevise: '',
    ...overrides,
  };
  return FEC_REQUIRED_COLUMNS.map((c) => base[c]);
}

function buildFec(rows, { sep = '\t', headers = FEC_REQUIRED_COLUMNS, eol = '\n' } = {}) {
  const lines = [headers.join(sep), ...rows.map((r) => r.join(sep))];
  return lines.join(eol) + eol;
}

function validBalancedRows() {
  return [
    makeRow({ EcritureNum: '000001', CompteNum: '411000', CompteLib: 'Clients', Debit: '120,00', Credit: '0,00' }),
    makeRow({ EcritureNum: '000001', CompteNum: '707000', CompteLib: 'Ventes marchandises', Debit: '0,00', Credit: '100,00' }),
    makeRow({ EcritureNum: '000001', CompteNum: '445710', CompteLib: 'TVA collectee', Debit: '0,00', Credit: '20,00' }),
    makeRow({
      EcritureNum: '000002',
      EcritureDate: '20260120',
      PieceRef: 'BQ-2026-001',
      PieceDate: '20260120',
      ValidDate: '20260120',
      CompteNum: '512000',
      CompteLib: 'Banque',
      Debit: '120,00',
      Credit: '0,00',
    }),
    makeRow({
      EcritureNum: '000002',
      EcritureDate: '20260120',
      PieceRef: 'BQ-2026-001',
      PieceDate: '20260120',
      ValidDate: '20260120',
      CompteNum: '411000',
      CompteLib: 'Clients',
      Debit: '0,00',
      Credit: '120,00',
      EcritureLet: 'AA',
      DateLet: '20260120',
    }),
  ];
}

function hasRule(result, ruleId, severity) {
  return result.findings.some(
    (f) => f.ruleId === ruleId && (severity === undefined || f.severity === severity)
  );
}

describe('fec-lint — Encoding, Delimiters & Header Compliance', () => {
  it('1. passes valid TAB-delimited UTF-8 (no BOM) FEC ledger', () => {
    const content = buildFec(validBalancedRows());
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    assert.equal(res.findings.length, 0);
    assert.equal(res.meta.encoding, 'utf-8');
    assert.equal(res.meta.delimiter, '\t');
    assert.equal(res.meta.rowCount, 5);
    assert.equal(res.meta.entryCount, 2);
    assert.equal(res.meta.totalDebit, '240.00');
    assert.equal(res.meta.totalCredit, '240.00');
  });

  it('2. passes valid TAB-delimited UTF-8 with BOM (EF BB BF)', () => {
    const body = Buffer.from(buildFec(validBalancedRows()), 'utf8');
    const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]);
    const res = lintBuffer(withBom);
    assert.equal(res.findings.length, 0);
    assert.equal(res.meta.encoding, 'utf-8-bom');
  });

  it('3. passes valid PIPE-delimited ISO-8859-1 / Windows-1252 with real single-byte French accents', () => {
    // Build raw single-byte ISO-8859-1/Windows-1252 buffer containing:
    // é (0xE9), è (0xE8), à (0xE0), ç (0xE7), ô (0xF4), œ (0x9C)
    const rows = [
      makeRow({
        JournalLib: 'Ventes __ACCENTS__',
        CompteLib: 'Clients __ACCENTS__',
        EcritureLib: 'R__E9__glement re__E7__u __E0__ c__9C__ur',
        Debit: '50.00',
        Credit: '0.00',
      }),
      makeRow({
        JournalLib: 'Ventes __ACCENTS__',
        CompteNum: '707000',
        CompteLib: 'Ventes __ACCENTS__',
        EcritureLib: 'R__E9__glement re__E7__u __E0__ c__9C__ur',
        Debit: '0.00',
        Credit: '50.00',
      }),
    ];
    const ascii = buildFec(rows, { sep: '|', eol: '\r\n' });
    // Replace placeholders with raw single-byte Latin-1 / Windows-1252 sequences
    const rawBytes = [];
    for (let i = 0; i < ascii.length; ) {
      if (ascii.startsWith('__ACCENTS__', i)) {
        rawBytes.push(0xe9, 0xe8, 0xe0, 0xe7, 0xf4); // éèàçô
        i += '__ACCENTS__'.length;
      } else if (ascii.startsWith('__E9__', i)) {
        rawBytes.push(0xe9);
        i += 6;
      } else if (ascii.startsWith('__E7__', i)) {
        rawBytes.push(0xe7);
        i += 6;
      } else if (ascii.startsWith('__E0__', i)) {
        rawBytes.push(0xe0);
        i += 6;
      } else if (ascii.startsWith('__9C__', i)) {
        rawBytes.push(0x9c); // œ in Windows-1252 / WHATWG iso-8859-1
        i += 6;
      } else {
        rawBytes.push(ascii.charCodeAt(i));
        i++;
      }
    }
    const buf = Buffer.from(rawBytes);
    const decoded = decodeFecBuffer(buf);
    assert.equal(decoded.encoding, 'iso-8859-1');
    assert.ok(decoded.text.includes('éèàçô'));
    assert.ok(decoded.text.includes('Règlement') === false);
    assert.ok(decoded.text.includes('Réglement reçu à cœur'));

    const res = lintBuffer(buf);
    assert.equal(res.findings.length, 0);
    assert.equal(res.meta.encoding, 'iso-8859-1');
    assert.equal(res.meta.delimiter, '|');
  });

  it('4. accepts case-insensitive official 18 column names', () => {
    const lowerHeaders = FEC_REQUIRED_COLUMNS.map((c, i) =>
      i % 2 === 0 ? c.toLowerCase() : c.toUpperCase()
    );
    const res = lintBuffer(Buffer.from(buildFec(validBalancedRows(), { headers: lowerHeaders }), 'utf8'));
    assert.equal(res.findings.length, 0);
  });

  it('5. rejects UTF-16 LE BOM (FF FE) with FEC-ENC-001', () => {
    const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(buildFec(validBalancedRows()), 'utf16le')]);
    const res = lintBuffer(buf);
    assert.ok(hasRule(res, 'FEC-ENC-001', 'error'));
    assert.equal(res.meta.encoding, 'invalid');
  });

  it('6. rejects UTF-16 BE BOM (FE FF) with FEC-ENC-001', () => {
    const buf = Buffer.from([0xfe, 0xff, 0x00, 0x4a, 0x00, 0x6f]);
    const res = lintBuffer(buf);
    assert.ok(hasRule(res, 'FEC-ENC-001', 'error'));
  });

  it('7. rejects NUL (0x00) bytes with FEC-ENC-001', () => {
    const body = Buffer.from(buildFec(validBalancedRows()), 'utf8');
    const withNul = Buffer.concat([body.subarray(0, 20), Buffer.from([0x00]), body.subarray(20)]);
    const res = lintBuffer(withNul);
    assert.ok(hasRule(res, 'FEC-ENC-001', 'error'));
  });

  it('8. rejects forbidden C0 control bytes (e.g. 0x07, 0x1B) with FEC-ENC-001', () => {
    const content = buildFec([
      makeRow({ EcritureLib: 'Facture\x07BEL', Debit: '10,00', Credit: '0,00' }),
      makeRow({ CompteNum: '707000', Debit: '0,00', Credit: '10,00' }),
    ]);
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    assert.ok(hasRule(res, 'FEC-ENC-001', 'error'));
  });

  it('9. rejects UTF-8 BOM followed by invalid UTF-8 bytes with FEC-ENC-001', () => {
    const bad = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from([0xff, 0xfe, 0x80])]);
    const res = lintBuffer(bad);
    assert.ok(hasRule(res, 'FEC-ENC-001', 'error'));
  });

  it('10. rejects comma-delimited files with FEC-SEP-001', () => {
    const content = buildFec(validBalancedRows(), { sep: ',' });
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    assert.ok(hasRule(res, 'FEC-SEP-001', 'error'));
  });

  it('11. rejects semicolon-delimited files with FEC-SEP-001', () => {
    const content = buildFec(validBalancedRows(), { sep: ';' });
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    assert.ok(hasRule(res, 'FEC-SEP-001', 'error'));
  });

  it('12. flags empty file as FEC-STRUCT-001 error and header-only file as FEC-STRUCT-001 warning', () => {
    const emptyRes = lintBuffer(Buffer.from('', 'utf8'));
    assert.ok(hasRule(emptyRes, 'FEC-STRUCT-001', 'error'));

    const headerOnly = lintBuffer(Buffer.from(FEC_REQUIRED_COLUMNS.join('\t') + '\n', 'utf8'));
    assert.ok(hasRule(headerOnly, 'FEC-STRUCT-001', 'warning'));
    assert.equal(headerOnly.findings.filter((f) => f.severity === 'error').length, 0);
  });

  it('13. rejects 17-column (missing column) and 19-column (extra column) headers with FEC-HDR-001', () => {
    const h17 = FEC_REQUIRED_COLUMNS.slice(0, 17);
    const res17 = lintBuffer(Buffer.from(h17.join('\t') + '\n', 'utf8'));
    assert.ok(hasRule(res17, 'FEC-HDR-001', 'error'));
    assert.ok(hasRule(res17, 'FEC-HDR-002', 'error'));

    const h19 = [...FEC_REQUIRED_COLUMNS, 'ExtraCol'];
    const res19 = lintBuffer(Buffer.from(h19.join('\t') + '\n', 'utf8'));
    assert.ok(hasRule(res19, 'FEC-HDR-001', 'error'));
  });

  it('14. rejects 18-column header with misspelled or swapped columns with FEC-HDR-002', () => {
    const badHeaders = [...FEC_REQUIRED_COLUMNS];
    badHeaders[3] = 'EcritureDat'; // typo
    [badHeaders[11], badHeaders[12]] = [badHeaders[12], badHeaders[11]]; // swapped Debit & Credit
    const res = lintBuffer(Buffer.from(buildFec(validBalancedRows(), { headers: badHeaders }), 'utf8'));
    const hdr2 = res.findings.filter((f) => f.ruleId === 'FEC-HDR-002');
    assert.equal(hdr2.length, 3);
    assert.ok(hdr2[0].message.includes('EcritureDate'));
    assert.ok(hdr2[0].message.includes('EcritureDat'));
    assert.ok(hdr2[1].message.includes('Debit'));
    assert.ok(hdr2[1].message.includes('Credit'));
  });
});

describe('fec-lint — Row Structure, Dates & Exact BigInt Amounts', () => {
  it('15. rejects data rows with != 18 columns with FEC-ROW-001', () => {
    const content =
      FEC_REQUIRED_COLUMNS.join('\t') +
      '\n' +
      makeRow().slice(0, 17).join('\t') +
      '\n' +
      [...makeRow({ Debit: '0,00', Credit: '120,00' }), 'EXTRA'].join('\t') +
      '\n';
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    const rowErrs = res.findings.filter((f) => f.ruleId === 'FEC-ROW-001');
    assert.equal(rowErrs.length, 2);
    assert.equal(rowErrs[0].line, 2);
    assert.equal(rowErrs[1].line, 3);
  });

  it('16. rejects missing mandatory text fields with FEC-ROW-002', () => {
    const content = buildFec([
      makeRow({ JournalCode: '', PieceRef: '', EcritureLib: '', Debit: '10,00', Credit: '0,00' }),
      makeRow({ CompteNum: '707000', Debit: '0,00', Credit: '10,00' }),
    ]);
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    const row2 = res.findings.filter((f) => f.ruleId === 'FEC-ROW-002');
    assert.equal(row2.length, 3);
    assert.ok(row2.some((f) => f.message.includes('JournalCode')));
    assert.ok(row2.some((f) => f.message.includes('PieceRef')));
    assert.ok(row2.some((f) => f.message.includes('EcritureLib')));
  });

  it('17. rejects impossible or non-YYYYMMDD dates with FEC-DATE-001 and warns on empty ValidDate (FEC-DATE-002)', () => {
    assert.equal(parseFecDate('20240229').valid, true); // leap year
    assert.equal(parseFecDate('20260229').valid, false); // non-leap year
    assert.equal(parseFecDate('20260230').valid, false);
    assert.equal(parseFecDate('2026-01-15').valid, false);

    const content = buildFec([
      makeRow({
        EcritureDate: '20260230',
        PieceDate: '2026-01-15',
        ValidDate: '',
        DateLet: '20261301',
        Debit: '10,00',
        Credit: '0,00',
      }),
      makeRow({
        CompteNum: '707000',
        ValidDate: '20260431',
        Debit: '0,00',
        Credit: '10,00',
      }),
    ]);
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    const dateErrs = res.findings.filter((f) => f.ruleId === 'FEC-DATE-001');
    assert.equal(dateErrs.length, 4);
    assert.ok(hasRule(res, 'FEC-DATE-002', 'warning'));
  });

  it('18. rejects invalid numeric format, thousands separators, and negative Debit/Credit (FEC-AMT-001)', () => {
    const content = buildFec([
      makeRow({ Debit: '-100,00', Credit: '0,00' }),
      makeRow({ CompteNum: '707000', Debit: '0,00', Credit: '1.000,00' }),
      makeRow({ EcritureNum: '000002', Debit: 'abc', Credit: '0,00' }),
    ]);
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    const amtErrs = res.findings.filter((f) => f.ruleId === 'FEC-AMT-001');
    assert.equal(amtErrs.length, 3);
    assert.ok(amtErrs[0].message.includes('negative'));
  });

  it('19. rejects mixed comma and dot decimal separators within the same file (FEC-AMT-001)', () => {
    const content = buildFec([
      makeRow({ Debit: '100,00', Credit: '0,00' }),
      makeRow({ CompteNum: '707000', Debit: '0.00', Credit: '100.00' }),
    ]);
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    assert.ok(hasRule(res, 'FEC-AMT-001', 'error'));
    assert.equal(res.meta.decimalSeparator, 'mixed');
  });

  it('20. rejects simultaneous positive Debit and Credit on the same line (FEC-AMT-002)', () => {
    const content = buildFec([
      makeRow({ Debit: '50,00', Credit: '50,00' }),
    ]);
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    assert.ok(hasRule(res, 'FEC-AMT-002', 'error'));
  });

  it('21. detects 0.01 imbalance at trillion-euro scale using exact BigInt arithmetic', () => {
    // 99999999999999.99 exceeds IEEE-754 Number.MAX_SAFE_INTEGER in cents (~9e15)
    const content = buildFec([
      makeRow({ Debit: '99999999999999,99', Credit: '0,00' }),
      makeRow({ CompteNum: '707000', Debit: '0,00', Credit: '99999999999999,98' }),
    ]);
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    const bal1 = res.findings.find((f) => f.ruleId === 'FEC-BAL-001');
    const bal2 = res.findings.find((f) => f.ruleId === 'FEC-BAL-002');
    assert.ok(bal1);
    assert.ok(bal2);
    assert.ok(bal1.message.includes('0.01'));
    assert.ok(bal2.message.includes('0.01'));
  });

  it('22. catches per-entry imbalance (FEC-BAL-001) even when opposite errors cancel in grand total', () => {
    const content = buildFec([
      makeRow({ EcritureNum: '000001', Debit: '100,00', Credit: '0,00' }),
      makeRow({ EcritureNum: '000001', CompteNum: '707000', Debit: '0,00', Credit: '99,00' }),
      makeRow({ EcritureNum: '000002', Debit: '50,00', Credit: '0,00' }),
      makeRow({ EcritureNum: '000002', CompteNum: '707000', Debit: '0,00', Credit: '51,00' }),
    ]);
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    assert.equal(res.findings.filter((f) => f.ruleId === 'FEC-BAL-001').length, 2);
    assert.equal(res.findings.filter((f) => f.ruleId === 'FEC-BAL-002').length, 0);
  });
});

describe('fec-lint — French DGFiP Accounting Rules (471, Caisse 53, Sequences)', () => {
  it('23. passes Compte 471 suspense account when net closing balance is 0.00', () => {
    const content = buildFec([
      makeRow({ EcritureNum: '000001', CompteNum: '471000', CompteLib: 'Compte attente', Debit: '250,00', Credit: '0,00' }),
      makeRow({ EcritureNum: '000001', CompteNum: '512000', CompteLib: 'Banque', Debit: '0,00', Credit: '250,00' }),
      makeRow({ EcritureNum: '000002', EcritureDate: '20260125', CompteNum: '606000', CompteLib: 'Achats', Debit: '250,00', Credit: '0,00' }),
      makeRow({ EcritureNum: '000002', EcritureDate: '20260125', CompteNum: '471000', CompteLib: 'Compte attente', Debit: '0,00', Credit: '250,00' }),
    ]);
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    assert.equal(res.findings.length, 0);
  });

  it('24. flags non-zero Compte 471 suspense balance with FEC-471-001', () => {
    const content = buildFec([
      makeRow({ EcritureNum: '000001', CompteNum: '471100', CompteLib: 'Compte attente', Debit: '300,00', Credit: '0,00' }),
      makeRow({ EcritureNum: '000001', CompteNum: '512000', CompteLib: 'Banque', Debit: '0,00', Credit: '300,00' }),
      makeRow({ EcritureNum: '000002', EcritureDate: '20260125', CompteNum: '606000', CompteLib: 'Achats', Debit: '125,50', Credit: '0,00' }),
      makeRow({ EcritureNum: '000002', EcritureDate: '20260125', CompteNum: '471100', CompteLib: 'Compte attente', Debit: '0,00', Credit: '125,50' }),
    ]);
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    const f471 = res.findings.find((f) => f.ruleId === 'FEC-471-001');
    assert.ok(f471);
    assert.ok(f471.message.includes('471100'));
    assert.ok(f471.message.includes('174.50'));
  });

  it('25. passes Caisse 53 when intraday spend precedes receipt on the same day (non-negative end-of-day)', () => {
    const content = buildFec([
      // Spend 80 first on 20260201
      makeRow({ JournalCode: 'CA', JournalLib: 'Caisse', EcritureNum: '000001', EcritureDate: '20260201', CompteNum: '606000', CompteLib: 'Achats', Debit: '80,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'CA', JournalLib: 'Caisse', EcritureNum: '000001', EcritureDate: '20260201', CompteNum: '530000', CompteLib: 'Caisse', Debit: '0,00', Credit: '80,00' }),
      // Receive 100 later the same day 20260201 -> EOD balance = +20.00 -> MUST PASS
      makeRow({ JournalCode: 'CA', JournalLib: 'Caisse', EcritureNum: '000002', EcritureDate: '20260201', CompteNum: '530000', CompteLib: 'Caisse', Debit: '100,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'CA', JournalLib: 'Caisse', EcritureNum: '000002', EcritureDate: '20260201', CompteNum: '707000', CompteLib: 'Ventes', Debit: '0,00', Credit: '100,00' }),
    ]);
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    assert.equal(res.findings.length, 0);
  });

  it('26. flags Caisse 53 end-of-day credit balance (even when input rows are out of date order) with FEC-CAISSE-001', () => {
    const content = buildFec([
      // Later date receipt listed first in file
      makeRow({ JournalCode: 'CA', JournalLib: 'Caisse', EcritureNum: '000001', EcritureDate: '20260205', CompteNum: '531000', CompteLib: 'Caisse EUR', Debit: '500,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'CA', JournalLib: 'Caisse', EcritureNum: '000001', EcritureDate: '20260205', CompteNum: '707000', CompteLib: 'Ventes', Debit: '0,00', Credit: '500,00' }),
      // Earlier date disbursement causes -75.00 EOD on 20260203
      makeRow({ JournalCode: 'CA', JournalLib: 'Caisse', EcritureNum: '000002', EcritureDate: '20260203', CompteNum: '606000', CompteLib: 'Achats', Debit: '75,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'CA', JournalLib: 'Caisse', EcritureNum: '000002', EcritureDate: '20260203', CompteNum: '531000', CompteLib: 'Caisse EUR', Debit: '0,00', Credit: '75,00' }),
    ]);
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    const caisse = res.findings.find((f) => f.ruleId === 'FEC-CAISSE-001');
    assert.ok(caisse);
    assert.equal(caisse.line, 5);
    assert.ok(caisse.message.includes('531000'));
    assert.ok(caisse.message.includes('20260203'));
    assert.ok(caisse.message.includes('-75.00'));
  });

  it('27. passes global continuous EcritureNum across multiple journals and per-journal continuous sequences', () => {
    // Global continuous across VE, AC, BQ
    const globalRows = [
      makeRow({ JournalCode: 'VE', EcritureNum: '000001', Debit: '10,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'VE', EcritureNum: '000001', CompteNum: '707000', Debit: '0,00', Credit: '10,00' }),
      makeRow({ JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: '000002', Debit: '20,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: '000002', CompteNum: '401000', Debit: '0,00', Credit: '20,00' }),
      makeRow({ JournalCode: 'BQ', JournalLib: 'Banque', EcritureNum: '000003', Debit: '30,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'BQ', JournalLib: 'Banque', EcritureNum: '000003', CompteNum: '512000', Debit: '0,00', Credit: '30,00' }),
    ];
    assert.equal(lintBuffer(Buffer.from(buildFec(globalRows), 'utf8')).findings.length, 0);

    // Per-journal independent continuous sequences
    const perJournalRows = [
      makeRow({ JournalCode: 'VE', EcritureNum: 'VT-001', Debit: '10,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'VE', EcritureNum: 'VT-001', CompteNum: '707000', Debit: '0,00', Credit: '10,00' }),
      makeRow({ JournalCode: 'VE', EcritureNum: 'VT-002', Debit: '15,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'VE', EcritureNum: 'VT-002', CompteNum: '707000', Debit: '0,00', Credit: '15,00' }),
      makeRow({ JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: 'AC-001', Debit: '20,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: 'AC-001', CompteNum: '401000', Debit: '0,00', Credit: '20,00' }),
      makeRow({ JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: 'AC-002', Debit: '25,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: 'AC-002', CompteNum: '401000', Debit: '0,00', Credit: '25,00' }),
    ];
    assert.equal(lintBuffer(Buffer.from(buildFec(perJournalRows), 'utf8')).findings.length, 0);
  });

  it('28. detects EcritureNum sequence gaps for both pure numbers (1,2,4) and prefixed tokens (VT-001, VT-003)', () => {
    const content = buildFec([
      makeRow({ JournalCode: 'VE', EcritureNum: '000001', Debit: '10,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'VE', EcritureNum: '000001', CompteNum: '707000', Debit: '0,00', Credit: '10,00' }),
      makeRow({ JournalCode: 'VE', EcritureNum: '000002', Debit: '10,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'VE', EcritureNum: '000002', CompteNum: '707000', Debit: '0,00', Credit: '10,00' }),
      makeRow({ JournalCode: 'VE', EcritureNum: '000004', Debit: '10,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'VE', EcritureNum: '000004', CompteNum: '707000', Debit: '0,00', Credit: '10,00' }),
      makeRow({ JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: 'VT-001', Debit: '20,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: 'VT-001', CompteNum: '401000', Debit: '0,00', Credit: '20,00' }),
      makeRow({ JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: 'VT-003', Debit: '20,00', Credit: '0,00' }),
      makeRow({ JournalCode: 'AC', JournalLib: 'Achats', EcritureNum: 'VT-003', CompteNum: '401000', Debit: '0,00', Credit: '20,00' }),
    ]);
    const res = lintBuffer(Buffer.from(content, 'utf8'));
    const gaps = res.findings.filter((f) => f.ruleId === 'FEC-SEQ-001');
    assert.equal(gaps.length, 2);
    assert.ok(gaps[0].message.includes('000003'));
    assert.equal(gaps[0].line, 6);
    assert.ok(gaps[1].message.includes('VT-002'));
    assert.equal(gaps[1].line, 10);
  });
});

describe('fec-lint — CLI Formats, SARIF 2.1.0, Promo & Fail-Closed Flag Allowlist', () => {
  it('29. CLI supports text, json, sarif (2.1.0), and markdown formats with fec.joinkeith.com promo and --no-promo', () => {
    const badFile = writeTmp(
      'broken.fec',
      buildFec([
        makeRow({ EcritureNum: '000001', Debit: '100,00', Credit: '0,00' }),
        makeRow({ EcritureNum: '000001', CompteNum: '707000', Debit: '0,00', Credit: '90,00' }),
      ])
    );

    const textRes = runCli(['--format', 'text', badFile]);
    assert.equal(textRes.status, 1);
    assert.ok(textRes.stdout.includes('FEC-BAL-001'));
    assert.ok(textRes.stdout.includes('https://fec.joinkeith.com/'));

    const noPromoRes = runCli(['--format', 'text', '--no-promo', badFile]);
    assert.equal(noPromoRes.status, 1);
    assert.ok(!noPromoRes.stdout.includes('https://fec.joinkeith.com/'));

    const jsonRes = runCli(['--format', 'json', badFile]);
    assert.equal(jsonRes.status, 1);
    const jsonObj = JSON.parse(jsonRes.stdout);
    assert.equal(jsonObj.tool, 'fec-lint');
    assert.equal(jsonObj.summary.passed, false);
    assert.equal(jsonObj.resources.webWorkbench, 'https://fec.joinkeith.com/');

    const sarifRes = runCli(['--format', 'sarif', badFile]);
    assert.equal(sarifRes.status, 1);
    const sarif = JSON.parse(sarifRes.stdout);
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.runs[0].tool.driver.name, 'fec-lint');
    assert.equal(sarif.runs[0].tool.driver.informationUri, 'https://fec.joinkeith.com/');
    assert.ok(sarif.runs[0].results.length >= 2);
    const balSarif = sarif.runs[0].results.find((r) => r.ruleId === 'FEC-BAL-001');
    assert.equal(balSarif.locations[0].physicalLocation.region.startLine, 2);

    const mdRes = runCli(['--format', 'markdown', badFile]);
    assert.equal(mdRes.status, 1);
    assert.ok(mdRes.stdout.includes('## fec-lint (FAIL)'));
    assert.ok(mdRes.stdout.includes('https://fec.joinkeith.com/'));
  });

  it('30. CLI supports --fail-on-warning, -o output file, --help, and --version', () => {
    const warnFile = writeTmp(
      'warn.txt',
      buildFec([
        makeRow({ ValidDate: '', Debit: '10,00', Credit: '0,00' }),
        makeRow({ CompteNum: '707000', ValidDate: '20260115', Debit: '0,00', Credit: '10,00' }),
      ])
    );

    const passRes = runCli([warnFile]);
    assert.equal(passRes.status, 0);

    const failWarnRes = runCli(['--fail-on-warning', warnFile]);
    assert.equal(failWarnRes.status, 1);

    const outPath = path.join(tmpDir, 'report.sarif');
    const outRes = runCli(['--format', 'sarif', '-o', outPath, warnFile]);
    assert.equal(outRes.status, 0);
    assert.equal(outRes.stdout, '');
    const written = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    assert.equal(written.version, '2.1.0');

    assert.equal(runCli(['--help']).status, 0);
    assert.equal(runCli(['--version']).status, 0);
  });

  it('31. CLI strictly rejects unknown flags with exit code 2 (fail-closed allowlist)', () => {
    const okFile = writeTmp('ok.txt', buildFec(validBalancedRows()));
    const badCases = [
      { argv: ['--badflag', okFile], token: '--badflag' },
      { argv: ['--foo=bar', okFile], token: '--foo' },
      { argv: ['-x', okFile], token: '-x' },
      { argv: ['-bad', okFile], token: '-bad' },
      { argv: ['--no-promo=true', okFile], token: '--no-promo' },
    ];

    for (const tc of badCases) {
      const res = runCli(tc.argv);
      assert.equal(res.status, 2, `Expected exit code 2 for ${tc.argv.join(' ')}`);
      assert.ok(
        res.stderr.includes(tc.token),
        `Expected stderr to mention "${tc.token}", got: ${res.stderr}`
      );
      assert.ok(
        res.stderr.includes('--help'),
        `Expected stderr to include --help hint, got: ${res.stderr}`
      );
    }
  });

  it('32. formatReport rejects unsupported output format explicitly', () => {
    const res = lintBuffer(Buffer.from(buildFec(validBalancedRows()), 'utf8'));
    assert.throws(() => formatReport([res], { format: 'xml' }), /Unsupported format/);
  });
});
