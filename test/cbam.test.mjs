/**
 * Comprehensive unit & CLI integration tests for cbam-lint
 * (EU CBAM (EU) 2025/2083 50t de minimis & (EU) 2025/2621 default-value markups).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  classifyCbamCn,
  normalizeCnCode,
  isValidEuEori,
  lintBuffer,
  formatReport,
} from '../src/cbam/engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '../bin/cbam-lint.mjs');

function runCli(args) {
  try {
    const stdout = execFileSync(process.execPath, [CLI_PATH, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      code: err.status ?? 1,
      stdout: err.stdout ? String(err.stdout) : '',
      stderr: err.stderr ? String(err.stderr) : '',
    };
  }
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbam-lint-test-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// 1. Annex I CN classification across all 6 CBAM sectors
test('classifyCbamCn maps all 6 official EU CBAM Annex I sectors accurately', () => {
  // Iron & steel (including spaced/dotted formats and included ferro-alloys)
  assert.equal(classifyCbamCn('26011200'), 'iron_steel');
  assert.equal(classifyCbamCn('7208 10 00'), 'iron_steel');
  assert.equal(classifyCbamCn('7202.11.20'), 'iron_steel'); // ferro-manganese included
  assert.equal(classifyCbamCn('72024110'), 'iron_steel');   // ferro-chromium included
  assert.equal(classifyCbamCn('72026000'), 'iron_steel');   // ferro-nickel included
  assert.equal(classifyCbamCn('73089098'), 'iron_steel');
  assert.equal(classifyCbamCn('73181595'), 'iron_steel');
  assert.equal(classifyCbamCn('73269098'), 'iron_steel');

  // Aluminium
  assert.equal(classifyCbamCn('76011000'), 'aluminium');
  assert.equal(classifyCbamCn('7604.29.10'), 'aluminium');
  assert.equal(classifyCbamCn('76141000'), 'aluminium');
  assert.equal(classifyCbamCn('76169990'), 'aluminium');

  // Cement
  assert.equal(classifyCbamCn('25070080'), 'cement');
  assert.equal(classifyCbamCn('25232900'), 'cement');
  assert.equal(classifyCbamCn('25239000'), 'cement');

  // Fertilizers
  assert.equal(classifyCbamCn('28080000'), 'fertilizers');
  assert.equal(classifyCbamCn('28141000'), 'fertilizers');
  assert.equal(classifyCbamCn('28342100'), 'fertilizers');
  assert.equal(classifyCbamCn('31021010'), 'fertilizers');
  assert.equal(classifyCbamCn('31052010'), 'fertilizers');

  // Electricity & Hydrogen
  assert.equal(classifyCbamCn('27160000'), 'electricity');
  assert.equal(classifyCbamCn('28041000'), 'hydrogen');
});

// 2. Excluded ferro-alloys, 31056000, 7602 scrap, and non-Annex I CN codes
test('classifyCbamCn excludes exempt ferro-alloys, 31056000, 7602 scrap, and unrelated CN codes', () => {
  assert.equal(classifyCbamCn('72022100'), null); // ferro-silicon excluded
  assert.equal(classifyCbamCn('72023000'), null); // ferro-silico-manganese excluded
  assert.equal(classifyCbamCn('72025000'), null); // ferro-silico-chromium excluded
  assert.equal(classifyCbamCn('72027000'), null); // ferro-molybdenum excluded
  assert.equal(classifyCbamCn('72028000'), null); // ferro-tungsten excluded
  assert.equal(classifyCbamCn('72029100'), null); // other ferro-alloys excluded
  assert.equal(classifyCbamCn('31056000'), null); // excluded fertilizer code
  assert.equal(classifyCbamCn('76020019'), null); // aluminium waste & scrap excluded
  assert.equal(classifyCbamCn('76151010'), null); // household articles excluded
  assert.equal(classifyCbamCn('84713000'), null); // laptops (unrelated)
  assert.equal(normalizeCnCode(' 7208.10 00 '), '72081000');
});

// 3. Malformed CN code triggers CBAM-CN-001 error
test('CBAM-CN-001 flags non-8-digit and alphabetic CN codes', () => {
  const csv = [
    'cn_code,import_date,origin_country,net_mass_tonnes,emissions_basis',
    '720810,2026-02-01,TR,10,default',
    '7208ABCD,2026-02-02,TR,10,default',
  ].join('\n');
  const res = lintBuffer(csv, { filePath: 'bad-cn.csv' });
  const cnErrors = res.findings.filter((f) => f.ruleId === 'CBAM-CN-001' && f.severity === 'error');
  assert.equal(cnErrors.length, 2);
});

// 4. Non-Annex I 8-digit CN code emits CBAM-CN-002 note and does NOT count toward 50t threshold
test('CBAM-CN-002 skips non-Annex I goods from 50t threshold calculation', () => {
  const csv = [
    'cn_code,import_date,origin_country,net_mass_tonnes',
    '84713000,2026-03-10,CN,120.0000',
    '72022100,2026-03-11,CN,80.0000',
  ].join('\n');
  const res = lintBuffer(csv, { filePath: 'non-annex.csv' });
  const notes = res.findings.filter((f) => f.ruleId === 'CBAM-CN-002' && f.severity === 'note');
  assert.equal(notes.length, 2);
  assert.equal(res.findings.filter((f) => f.severity === 'error').length, 0);
  assert.deepEqual(res.meta.annualSummary, {});
});

// 5. Exempt EU27 and EFTA/ETS origin countries emit CBAM-ORIG-001 and do not count toward 50t
test('CBAM-ORIG-001 exempts EU27, CH, NO, IS, LI from CBAM 50t threshold', () => {
  const json = JSON.stringify([
    { cn_code: '72081000', import_date: '2026-01-15', origin_country: 'DE', net_mass_tonnes: 60 },
    { cn_code: '76011000', import_date: '2026-02-15', origin_country: 'CH', net_mass_tonnes: 60 },
    { cn_code: '76011000', import_date: '2026-03-15', origin_country: 'NO', net_mass_tonnes: 60 },
    { cn_code: '76011000', import_date: '2026-04-15', origin_country: 'IS', net_mass_tonnes: 60 },
    { cn_code: '76011000', import_date: '2026-05-15', origin_country: 'LI', net_mass_tonnes: 60 },
  ]);
  const res = lintBuffer(json, { filePath: 'exempt-origins.json' });
  const origNotes = res.findings.filter((f) => f.ruleId === 'CBAM-ORIG-001' && f.severity === 'note');
  assert.equal(origNotes.length, 5);
  assert.equal(res.findings.filter((f) => f.severity === 'error').length, 0);
  assert.deepEqual(res.meta.annualSummary, {});
});

// 6. Invalid origin country triggers CBAM-ORIG-002 error
test('CBAM-ORIG-002 rejects invalid ISO alpha-2 country codes', () => {
  const csv = [
    'cn_code,import_date,origin_country,net_mass_tonnes',
    '72081000,2026-01-10,TUR,10',
    '72081000,2026-01-11,12,10',
  ].join('\n');
  const res = lintBuffer(csv, { filePath: 'bad-origin.csv' });
  const origErrors = res.findings.filter((f) => f.ruleId === 'CBAM-ORIG-002' && f.severity === 'error');
  assert.equal(origErrors.length, 2);
});

// 7. 49.9999t stays exempt under (EU) 2025/2083 (with CBAM-THR-003 approaching warning, 0 errors)
test('49.9999t cumulative mass stays below 50.0000t threshold without CBAM-THR-001', () => {
  const json = JSON.stringify([
    {
      cn_code: '72081000',
      import_date: '2026-01-20',
      origin_country: 'TR',
      net_mass_tonnes: '29.9999',
      emissions_basis: 'actual',
      actual_see: '1.85',
      verifier_accreditation: 'DAKKS-CBAM-001',
    },
    {
      cn_code: '76011000',
      import_date: '2026-06-20',
      origin_country: 'CN',
      net_mass_tonnes: '20.0000',
      emissions_basis: 'actual',
      actual_see: '6.40',
      verifier_accreditation: 'DAKKS-CBAM-001',
    },
  ]);
  const res = lintBuffer(json, { filePath: 'under-50t.json' });
  assert.equal(res.meta.annualSummary['2026'].totalMassTonnes, '49.9999');
  assert.equal(res.meta.annualSummary['2026'].thresholdStatus, 'approaching');
  assert.equal(res.findings.filter((f) => f.ruleId === 'CBAM-THR-001').length, 0);
  assert.equal(res.findings.filter((f) => f.ruleId === 'CBAM-THR-003' && f.severity === 'warning').length, 1);
  assert.equal(res.findings.filter((f) => f.severity === 'error').length, 0);
});

// 8. >50.0000t (50.0001t) triggers CBAM-THR-001 error when declarant_eori is missing
test('>50.0000t cumulative mass without declarant_eori triggers CBAM-THR-001 error', () => {
  const json = JSON.stringify([
    {
      cn_code: '72081000',
      import_date: '2026-01-20',
      origin_country: 'TR',
      net_mass_tonnes: '49.9999',
      emissions_basis: 'actual',
      actual_see: '1.85',
      verifier_accreditation: 'DAKKS-CBAM-001',
    },
    {
      cn_code: '25232900',
      import_date: '2026-02-20',
      origin_country: 'EG',
      net_mass_tonnes: '0.0002',
      emissions_basis: 'actual',
      actual_see: '0.72',
      verifier_accreditation: 'DAKKS-CBAM-001',
    },
  ]);
  const res = lintBuffer(json, { filePath: 'over-50t-no-eori.json' });
  assert.equal(res.meta.annualSummary['2026'].totalMassTonnes, '50.0001');
  assert.equal(res.meta.annualSummary['2026'].thresholdStatus, 'exceeded');
  const thr = res.findings.filter((f) => f.ruleId === 'CBAM-THR-001');
  assert.equal(thr.length, 1);
  assert.equal(thr[0].severity, 'error');
});

// 9. >50.0000t with valid declarant_eori emits CBAM-THR-001 note (0 errors)
test('>50.0000t cumulative mass with valid declarant_eori emits CBAM-THR-001 note', () => {
  const json = JSON.stringify({
    declarant_eori: 'DE123456789012345',
    imports: [
      {
        cn_code: '72081000',
        import_date: '2026-04-01',
        origin_country: 'IN',
        net_mass_tonnes: '50.0001',
        emissions_basis: 'actual',
        actual_see: '2.10',
        verifier_accreditation: 'COFRAC-V-99',
      },
    ],
  });
  const res = lintBuffer(json, { filePath: 'over-50t-with-eori.json' });
  assert.equal(res.meta.annualSummary['2026'].thresholdStatus, 'exceeded');
  const thr = res.findings.filter((f) => f.ruleId === 'CBAM-THR-001');
  assert.equal(thr.length, 1);
  assert.equal(thr[0].severity, 'note');
  assert.equal(res.findings.filter((f) => f.severity === 'error').length, 0);
});

// 10. 42t approaching threshold triggers CBAM-THR-003 warning
test('42t cumulative mass triggers CBAM-THR-003 approaching warning', () => {
  const csv = [
    'cn_code;import_date;origin_country;net_mass_tonnes;emissions_basis;actual_see;verifier_accreditation',
    '7208.10.00;2026-03-01;TR;42.0000;actual;1.90;DAKKS-001',
  ].join('\n');
  const res = lintBuffer(csv, { filePath: 'approaching-42t.csv' });
  assert.equal(res.meta.delimiter, ';');
  assert.equal(res.meta.annualSummary['2026'].totalMassTonnes, '42.0000');
  assert.equal(res.meta.annualSummary['2026'].thresholdStatus, 'approaching');
  assert.equal(res.findings.filter((f) => f.ruleId === 'CBAM-THR-003' && f.severity === 'warning').length, 1);
});

// 11. 39.9999t stays cleanly exempt (no THR-001 and no THR-003)
test('39.9999t cumulative mass is cleanly exempt with no threshold warnings', () => {
  const csv = [
    'cn_code,year,origin_country,net_mass_tonnes,emissions_basis,actual_see,verifier_accreditation',
    '72081000,2026,US,39.9999,actual,1.5,DAKKS-001',
  ].join('\n');
  const res = lintBuffer(csv, { filePath: 'exempt-39t.csv' });
  assert.equal(res.meta.annualSummary['2026'].thresholdStatus, 'exempt');
  assert.equal(res.findings.length, 0);
});

// 12. Electricity (27160000) & Hydrogen (28041000) are NOT exempt from 50t threshold — error without EORI
test('Electricity and Hydrogen trigger CBAM-THR-002 error when declarant_eori is missing', () => {
  const json = JSON.stringify([
    {
      cn_code: '27160000',
      import_date: '2026-05-01',
      origin_country: 'RS',
      quantity_mwh: '125.5',
      emissions_basis: 'actual',
      actual_see: '0.45',
      verifier_accreditation: 'ACC-EL-01',
    },
    {
      cn_code: '28041000',
      import_date: '2026-05-02',
      origin_country: 'MA',
      net_mass_tonnes: '0.2500',
      emissions_basis: 'actual',
      actual_see: '9.10',
      verifier_accreditation: 'ACC-H2-01',
    },
  ]);
  const res = lintBuffer(json, { filePath: 'elec-h2-no-eori.json' });
  const thr2 = res.findings.filter((f) => f.ruleId === 'CBAM-THR-002');
  assert.equal(thr2.length, 2);
  assert.ok(thr2.every((f) => f.severity === 'error'));
  assert.equal(res.meta.annualSummary['2026'].hasNonExemptSector, true);
  assert.equal(res.meta.annualSummary['2026'].totalMassTonnes, '0.0000');
});

// 13. Electricity & Hydrogen with valid declarant_eori emit CBAM-THR-002 warning (0 errors)
test('Electricity and Hydrogen with valid declarant_eori emit CBAM-THR-002 warning', () => {
  const json = JSON.stringify({
    declarant_eori: 'NL9876543210',
    imports: [
      {
        cn_code: '27160000',
        import_date: '2026-05-01',
        origin_country: 'RS',
        quantity_mwh: '50',
        emissions_basis: 'actual',
        actual_see: '0.40',
        verifier_accreditation: 'ACC-EL-01',
      },
      {
        cn_code: '28041000',
        import_date: '2026-05-02',
        origin_country: 'MA',
        net_mass_kg: '500',
        emissions_basis: 'actual',
        actual_see: '8.50',
        verifier_accreditation: 'ACC-H2-01',
      },
    ],
  });
  const res = lintBuffer(json, { filePath: 'elec-h2-with-eori.json' });
  const thr2 = res.findings.filter((f) => f.ruleId === 'CBAM-THR-002');
  assert.equal(thr2.length, 2);
  assert.ok(thr2.every((f) => f.severity === 'warning'));
  assert.equal(res.findings.filter((f) => f.severity === 'error').length, 0);
});

// 14. net_mass_kg exact BigInt conversion to tonnes without floating-point drift
test('net_mass_kg converts cleanly to tonnes via BigInt (0.1t + 0.2t == 0.3t, 50001kg == 50.0010t)', () => {
  const csv = [
    'cn_code,import_date,origin_country,net_mass_kg,emissions_basis,actual_see,verifier_accreditation,declarant_eori',
    '72081000,2026-01-01,CN,100,actual,1.8,ACC-1,DE123456789',
    '72081000,2026-01-02,CN,200,actual,1.8,ACC-1,DE123456789',
    '72081000,2026-01-03,CN,49701,actual,1.8,ACC-1,DE123456789',
  ].join('\n');
  const res = lintBuffer(csv, { filePath: 'kg-precision.csv' });
  assert.equal(res.meta.annualSummary['2026'].totalMassTonnes, '50.0010');
  assert.equal(res.meta.annualSummary['2026'].thresholdStatus, 'exceeded');
  assert.equal(res.findings.filter((f) => f.ruleId === 'CBAM-THR-001' && f.severity === 'note').length, 1);
  assert.equal(res.findings.filter((f) => f.severity === 'error').length, 0);
});

// 15. (EU) 2025/2621 default-value markup schedule: 2026 (+10%), 2027 (+20%), 2028 (+30%), fertilizers (+1%)
test('CBAM-DEF-001 reports exact (EU) 2025/2621 markups: 10% (2026), 20% (2027), 30% (2028+), 1% (fertilizers)', () => {
  const json = JSON.stringify([
    { cn_code: '72081000', import_date: '2026-03-01', origin_country: 'CN', net_mass_tonnes: 10, emissions_basis: 'default' },
    { cn_code: '76011000', import_date: '2027-03-01', origin_country: 'CN', net_mass_tonnes: 10, emissions_basis: 'default' },
    { cn_code: '25232900', import_date: '2028-03-01', origin_country: 'TR', net_mass_tonnes: 10 },
    { cn_code: '31021010', import_date: '2026-03-01', origin_country: 'EG', net_mass_tonnes: 10, emissions_basis: 'default' },
    { cn_code: '31021010', import_date: '2028-03-01', origin_country: 'EG', net_mass_tonnes: 10, emissions_basis: 'default' },
    // Transitional period 2025 should not trigger 2026+ markup warning
    { cn_code: '72081000', import_date: '2025-11-01', origin_country: 'CN', net_mass_tonnes: 10, emissions_basis: 'default' },
  ]);
  const res = lintBuffer(json, { filePath: 'markups.json' });
  const defs = res.findings.filter((f) => f.ruleId === 'CBAM-DEF-001' && f.severity === 'warning');
  assert.equal(defs.length, 5);
  assert.match(defs[0].message, /\+10%/);
  assert.match(defs[1].message, /\+20%/);
  assert.match(defs[2].message, /\+30%/);
  assert.match(defs[3].message, /\+1%/);
  assert.match(defs[4].message, /\+1%/);
});

// 16. Actual emissions missing actual_see, negative actual_see, or missing verifier_accreditation triggers CBAM-EMI-001
test('CBAM-EMI-001 flags actual emissions missing verifier_accreditation or invalid actual_see', () => {
  const json = JSON.stringify([
    { cn_code: '72081000', import_date: '2026-02-01', origin_country: 'TR', net_mass_tonnes: 10, emissions_basis: 'actual', actual_see: '1.9' },
    { cn_code: '72081000', import_date: '2026-02-02', origin_country: 'TR', net_mass_tonnes: 10, emissions_basis: 'actual', actual_see: '-0.5', verifier_accreditation: 'ACC-1' },
    { cn_code: '72081000', import_date: '2026-02-03', origin_country: 'TR', net_mass_tonnes: 10, emissions_basis: 'actual', verifier_accreditation: 'ACC-1' },
  ]);
  const res = lintBuffer(json, { filePath: 'bad-emi.json' });
  const emiErrors = res.findings.filter((f) => f.ruleId === 'CBAM-EMI-001' && f.severity === 'error');
  assert.equal(emiErrors.length, 3);
});

// 17. Invalid calendar dates & out-of-range years trigger CBAM-DATE-001
test('CBAM-DATE-001 rejects impossible calendar dates and out-of-range years', () => {
  const csv = [
    'cn_code,import_date,origin_country,net_mass_tonnes',
    '72081000,2026-02-29,TR,5',
    '72081000,2022-06-01,TR,5',
    '72081000,not-a-date,TR,5',
  ].join('\n');
  const res = lintBuffer(csv, { filePath: 'bad-dates.csv' });
  const dateErrors = res.findings.filter((f) => f.ruleId === 'CBAM-DATE-001' && f.severity === 'error');
  assert.equal(dateErrors.length, 3);
});

// 18. Non-positive or non-numeric mass triggers CBAM-MASS-001
test('CBAM-MASS-001 rejects zero, negative, and non-numeric net mass', () => {
  const csv = [
    'cn_code,import_date,origin_country,net_mass_tonnes',
    '72081000,2026-03-01,TR,0',
    '72081000,2026-03-02,TR,-12.5',
    '72081000,2026-03-03,TR,abc',
  ].join('\n');
  const res = lintBuffer(csv, { filePath: 'bad-mass.csv' });
  const massErrors = res.findings.filter((f) => f.ruleId === 'CBAM-MASS-001' && f.severity === 'error');
  assert.equal(massErrors.length, 3);
});

// 19. EORI syntax validator & CBAM-EORI-001 error
test('isValidEuEori and CBAM-EORI-001 validate EU Member State EORI syntax strictly', () => {
  assert.equal(isValidEuEori('DE123456789012345'), true);
  assert.equal(isValidEuEori('FR123456789'), true);
  assert.equal(isValidEuEori('EL123456789'), true);
  assert.equal(isValidEuEori('US123456789'), false);
  assert.equal(isValidEuEori('DE1234567890123456'), false); // 16 chars > 15
  assert.equal(isValidEuEori('DE'), false);

  const json = JSON.stringify({
    declarant_eori: 'US999999',
    imports: [
      { cn_code: '72081000', import_date: '2026-03-01', origin_country: 'TR', net_mass_tonnes: 10 },
    ],
  });
  const res = lintBuffer(json, { filePath: 'bad-eori.json' });
  assert.equal(res.findings.filter((f) => f.ruleId === 'CBAM-EORI-001' && f.severity === 'error').length, 1);
});

// 20. Empty file, corrupt JSON, and missing required CSV columns trigger CBAM-STRUCT-001
test('CBAM-STRUCT-001 flags empty input, corrupt JSON, and missing CSV columns', () => {
  const emptyRes = lintBuffer('   \n  ', { filePath: 'empty.csv' });
  assert.equal(emptyRes.findings[0].ruleId, 'CBAM-STRUCT-001');

  const corruptJson = lintBuffer('{ "imports": [', { filePath: 'corrupt.json' });
  assert.equal(corruptJson.findings[0].ruleId, 'CBAM-STRUCT-001');

  const missingCols = lintBuffer('cn_code,origin_country\n72081000,TR\n', { filePath: 'missing.csv' });
  assert.equal(missingCols.findings[0].ruleId, 'CBAM-STRUCT-001');
});

// 21. UTF-8 BOM stripping, RFC-4180 quotes, and flexible column aliases in CSV
test('CSV parser strips UTF-8 BOM, handles RFC-4180 quotes, and matches flexible column aliases', () => {
  const csv = '\uFEFF' + [
    '"CN Code","Date","Country","Mass T","Basis","SEE tCO2e per t","Verifier","EORI"',
    '"7208 10 00","2026-07-04","TR","15.5000","actual","1.75","""Accredited"", Lab 1","DE9988776655"',
  ].join('\r\n');
  const res = lintBuffer(csv, { filePath: 'bom-quoted.csv' });
  assert.equal(res.findings.filter((f) => f.severity === 'error').length, 0);
  assert.equal(res.meta.annualSummary['2026'].totalMassTonnes, '15.5000');
  assert.equal(res.meta.annualSummary['2026'].sectors.iron_steel, '15.5000');
});

// 22. Multi-year independent aggregation in meta.annualSummary
test('Annual summary aggregates 50t de minimis independently per calendar year', () => {
  const json = JSON.stringify([
    { cn_code: '72081000', import_date: '2026-12-30', origin_country: 'TR', net_mass_tonnes: '30.0000', emissions_basis: 'actual', actual_see: '1.8', verifier_accreditation: 'ACC-1' },
    { cn_code: '72081000', import_date: '2027-01-02', origin_country: 'TR', net_mass_tonnes: '30.0000', emissions_basis: 'actual', actual_see: '1.8', verifier_accreditation: 'ACC-1' },
  ]);
  const res = lintBuffer(json, { filePath: 'multi-year.json' });
  assert.equal(res.meta.annualSummary['2026'].totalMassTonnes, '30.0000');
  assert.equal(res.meta.annualSummary['2026'].thresholdStatus, 'exempt');
  assert.equal(res.meta.annualSummary['2027'].totalMassTonnes, '30.0000');
  assert.equal(res.meta.annualSummary['2027'].thresholdStatus, 'exempt');
  assert.equal(res.findings.length, 0);
});

// 23. CLI supports --format text|json|sarif|markdown and includes cbam.joinkeith.com promo
test('CLI supports text, json, sarif, markdown outputs and includes https://cbam.joinkeith.com/', () => {
  withTempDir((dir) => {
    const file = path.join(dir, 'ledger.csv');
    fs.writeFileSync(
      file,
      [
        'cn_code,import_date,origin_country,net_mass_tonnes,emissions_basis',
        '72081000,2026-04-01,TR,25.0000,default',
      ].join('\n'),
      'utf8'
    );

    const textOut = runCli(['--format', 'text', file]);
    assert.equal(textOut.code, 0);
    assert.match(textOut.stdout, /cbam-lint v/);
    assert.match(textOut.stdout, /CBAM-DEF-001/);
    assert.match(textOut.stdout, /https:\/\/cbam\.joinkeith\.com\//);

    const jsonOut = runCli(['--format', 'json', file]);
    assert.equal(jsonOut.code, 0);
    const parsedJson = JSON.parse(jsonOut.stdout);
    assert.equal(parsedJson.tool, 'cbam-lint');
    assert.equal(parsedJson.resources.webWorkbench, 'https://cbam.joinkeith.com/');

    const sarifOut = runCli(['--format', 'sarif', file]);
    assert.equal(sarifOut.code, 0);
    const parsedSarif = JSON.parse(sarifOut.stdout);
    assert.equal(parsedSarif.version, '2.1.0');
    assert.equal(parsedSarif.runs[0].tool.driver.name, 'cbam-lint');
    assert.equal(parsedSarif.runs[0].tool.driver.informationUri, 'https://cbam.joinkeith.com/');
    assert.equal(parsedSarif.runs[0].properties.webWorkbench, 'https://cbam.joinkeith.com/');

    const mdOut = runCli(['--format', 'markdown', file]);
    assert.equal(mdOut.code, 0);
    assert.match(mdOut.stdout, /## cbam-lint \(PASS\)/);
    assert.match(mdOut.stdout, /https:\/\/cbam\.joinkeith\.com\//);

    // --fail-on-warning turns warning-only ledger into exit code 1
    const warnFail = runCli(['--fail-on-warning', file]);
    assert.equal(warnFail.code, 1);
  });
});

// 24. CLI --no-promo suppresses promo footer/properties across all formats
test('CLI --no-promo suppresses https://cbam.joinkeith.com/ promo in text, json, sarif, markdown', () => {
  withTempDir((dir) => {
    const file = path.join(dir, 'clean.json');
    fs.writeFileSync(
      file,
      JSON.stringify([
        {
          cn_code: '72081000',
          import_date: '2026-04-01',
          origin_country: 'TR',
          net_mass_tonnes: '10.0000',
          emissions_basis: 'actual',
          actual_see: '1.80',
          verifier_accreditation: 'ACC-1',
        },
      ]),
      'utf8'
    );

    const textRes = runCli(['--no-promo', '--format', 'text', file]);
    assert.equal(textRes.code, 0);
    assert.doesNotMatch(textRes.stdout, /cbam\.joinkeith\.com/);

    const jsonRes = runCli(['--no-promo', '--format', 'json', file]);
    assert.equal(jsonRes.code, 0);
    const parsedJson = JSON.parse(jsonRes.stdout);
    assert.equal(parsedJson.resources, undefined);

    const sarifRes = runCli(['--no-promo', '--format', 'sarif', file]);
    assert.equal(sarifRes.code, 0);
    const parsedSarif = JSON.parse(sarifRes.stdout);
    assert.equal(parsedSarif.runs[0].properties, undefined);

    const mdRes = runCli(['--no-promo', '--format', 'markdown', file]);
    assert.equal(mdRes.code, 0);
    assert.doesNotMatch(mdRes.stdout, /cbam\.joinkeith\.com/);
  });
});

// 25. Fail-closed CLI exit code 2 for all unknown flags, bad format, and missing files
test('CLI enforces fail-closed exit code 2 for unknown options, invalid format, and missing paths', () => {
  withTempDir((dir) => {
    const file = path.join(dir, 'sample.csv');
    fs.writeFileSync(file, 'cn_code,import_date,origin_country,net_mass_tonnes\n72081000,2026-01-01,TR,5\n');

    const badFlags = [
      ['--unknown-flag', file],
      ['--bogus=123', file],
      ['--no-promo=true', file],
      ['-x', file],
      ['-abc', file],
      ['--format', 'xml', file],
      ['--format'],
      [],
      [path.join(dir, 'does-not-exist.csv')],
    ];

    for (const args of badFlags) {
      const res = runCli(args);
      assert.equal(res.code, 2, `Expected exit code 2 for args: ${JSON.stringify(args)}`);
      assert.match(res.stderr, /^Error:/);
    }
  });
});

// 26. formatReport rejects unsupported format cleanly and CLI writes -o output file
test('formatReport throws on unsupported format and CLI -o writes report file', () => {
  assert.throws(() => formatReport([], { format: 'yaml' }), /Unsupported format/);

  withTempDir((dir) => {
    const file = path.join(dir, 'over50.json');
    const outFile = path.join(dir, 'out', 'report.sarif');
    fs.writeFileSync(
      file,
      JSON.stringify([
        { cn_code: '72081000', import_date: '2026-05-01', origin_country: 'CN', net_mass_tonnes: 55 },
      ]),
      'utf8'
    );

    const res = runCli(['--format', 'sarif', '-o', outFile, file]);
    assert.equal(res.code, 1);
    assert.equal(res.stdout, '');
    const written = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    assert.equal(written.version, '2.1.0');
    assert.ok(written.runs[0].results.some((r) => r.ruleId === 'CBAM-THR-001'));
  });
});
