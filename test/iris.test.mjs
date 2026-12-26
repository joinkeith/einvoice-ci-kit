import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  validateTin,
  lintIris1099Csv,
  lintEfw2,
  lintBuffer,
  formatReport,
  detectIrisMode,
} from '../src/iris/engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '../bin/iris-lint.mjs');

/**
 * Helper to construct exact 512-character SSA EFW2 records using 1-based positions.
 */
function buildEfw2Record(code, fields = []) {
  const buf = Array(512).fill(' ');
  const writeAt = (pos1, str) => {
    const start = pos1 - 1;
    for (let i = 0; i < str.length && start + i < 512; i++) {
      buf[start + i] = str[i];
    }
  };
  writeAt(1, code);
  for (const [pos1, str] of fields) {
    writeAt(pos1, str);
  }
  return buf.join('');
}

function cents11(centsBigInt) {
  return centsBigInt.toString().padStart(11, '0');
}

function cents15(centsBigInt) {
  return centsBigInt.toString().padStart(15, '0');
}

function makeValidEfw2Fixture({
  taxYear = '2026',
  submitterEin = '123456780',
  employerEin = '234567890',
  employerName = 'ACME CLOUD SERVICES INC',
  employees = null,
  includeRoRs = false,
  rtCountOverride = null,
  rtBox1Override = null,
  rfCountOverride = null,
} = {}) {
  const emps = employees || [
    {
      ssn: '111223333',
      firstName: 'JANE',
      lastName: 'DOE',
      box1: 8500000n, // $85,000.00
      box2: 1450000n, // $14,500.00
      box3: 8500000n,
      box4: 527000n, // 6.2% of $85,000.00 = $5,270.00
      box5: 8500000n,
      box6: 123250n, // 1.45% of $85,000.00
      box7: 0n,
    },
    {
      ssn: '222334444',
      firstName: 'JOHN',
      lastName: 'SMITH',
      box1: 12000050n, // $120,000.50
      box2: 2200000n,
      box3: 12000050n,
      box4: 759503n, // round((12000050 + 250000) * 0.062) = 759503.1 -> 759503
      box5: 12000050n,
      box6: 174001n,
      box7: 250000n, // $2,500.00 tips (TY2026 Box 7)
    },
  ];

  const ra = buildEfw2Record('RA', [
    [3, submitterEin],
    [38, 'JOINKEITH PAYROLL HUB'],
  ]);

  const re = buildEfw2Record('RE', [
    [3, taxYear],
    [8, employerEin],
    [40, employerName],
  ]);

  const lines = [ra, re];
  const totals = { box1: 0n, box2: 0n, box3: 0n, box4: 0n, box5: 0n, box6: 0n, box7: 0n };

  for (const e of emps) {
    const rwFields = [
      [3, e.ssn],
      [12, e.firstName],
      [42, e.lastName],
      [188, e.rawBox1 ?? cents11(e.box1)],
      [199, e.rawBox2 ?? cents11(e.box2)],
      [210, e.rawBox3 ?? cents11(e.box3)],
      [221, e.rawBox4 ?? cents11(e.box4)],
      [232, e.rawBox5 ?? cents11(e.box5)],
      [243, e.rawBox6 ?? cents11(e.box6)],
      [254, e.rawBox7 ?? (e.box7Blank ? '           ' : cents11(e.box7 ?? 0n))],
    ];
    lines.push(buildEfw2Record('RW', rwFields));
    if (includeRoRs) {
      lines.push(buildEfw2Record('RO'));
      lines.push(buildEfw2Record('RS'));
    }
    totals.box1 += e.box1;
    totals.box2 += e.box2;
    totals.box3 += e.box3;
    totals.box4 += e.box4;
    totals.box5 += e.box5;
    totals.box6 += e.box6;
    totals.box7 += e.box7 ?? 0n;
  }

  const rtCount = rtCountOverride ?? String(emps.length).padStart(7, '0');
  const rt = buildEfw2Record('RT', [
    [3, rtCount],
    [10, rtBox1Override ?? cents15(totals.box1)],
    [25, cents15(totals.box2)],
    [40, cents15(totals.box3)],
    [55, cents15(totals.box4)],
    [70, cents15(totals.box5)],
    [85, cents15(totals.box6)],
    [100, cents15(totals.box7)],
  ]);
  lines.push(rt);

  const rfCount = rfCountOverride ?? String(emps.length).padStart(9, '0');
  const rf = buildEfw2Record('RF', [[8, rfCount]]);
  lines.push(rf);

  return lines.join('\r\n') + '\r\n';
}

describe('iris-lint: TIN format & fake-number validation (validateTin)', () => {
  it('1. accepts valid SSN, EIN, and inferred formatted TINs', () => {
    assert.equal(validateTin('111-22-3333', 'SSN').valid, true);
    assert.equal(validateTin('12-3456780', 'EIN').valid, true);
    assert.equal(validateTin('12-3456780').inferredType, 'EIN');
    assert.equal(validateTin('111-22-3333').inferredType, 'SSN');
    assert.equal(validateTin('234567890').valid, true);
  });

  it('2. rejects non-9-digit or non-numeric TINs with IRIS-TIN-001', () => {
    for (const bad of ['', '12345678', '1234567890', '12-345678A', 'abc']) {
      const res = validateTin(bad, 'SSN');
      assert.equal(res.valid, false, `Expected invalid for "${bad}"`);
      assert.equal(res.ruleId, 'IRIS-TIN-001');
    }
  });

  it('3. blocks prohibited SSN area/group/serial and known fake SSNs with IRIS-TIN-002', () => {
    const fakes = [
      '000-12-3456',
      '666-12-3456',
      '900-12-3456',
      '999-70-1234',
      '123-00-4567',
      '123-45-0000',
      '000-00-0000',
      '111-11-1111',
      '999-99-9999',
      '123-45-6789',
      '987-65-4321',
      '078-05-1120',
    ];
    for (const fake of fakes) {
      const res = validateTin(fake, 'SSN');
      assert.equal(res.valid, false, `Expected SSN "${fake}" to be blocked`);
      assert.equal(res.ruleId, 'IRIS-TIN-002');
    }
  });

  it('4. allows valid 9xx ITINs only when type === ITIN and blocks invalid ITIN groups', () => {
    assert.equal(validateTin('912-50-1234', 'ITIN').valid, true);
    assert.equal(validateTin('945-70-9876', 'ITIN').valid, true);
    assert.equal(validateTin('988-90-1234', 'ITIN').valid, true);
    assert.equal(validateTin('999-99-1234', 'ITIN').valid, true);

    // Same 9xx without ITIN type (formatted as SSN) must fail
    const asSsn = validateTin('912-50-1234');
    assert.equal(asSsn.valid, false);
    assert.equal(asSsn.ruleId, 'IRIS-TIN-002');

    // Invalid ITIN 4-5 ranges (49, 66, 89, 93) or serial 0000 or non-9xx
    for (const badItin of ['912-49-1234', '912-66-1234', '912-89-1234', '912-93-1234', '912-70-0000', '111-70-1234']) {
      const res = validateTin(badItin, 'ITIN');
      assert.equal(res.valid, false, `Expected ITIN "${badItin}" to fail`);
      assert.equal(res.ruleId, 'IRIS-TIN-002');
    }
  });

  it('5. blocks invalid EIN prefixes (07, 49, 96, etc.), all-identical, and 123456789 with IRIS-TIN-002', () => {
    const badEins = [
      '00-1234567',
      '07-1234567',
      '08-1234567',
      '17-1234567',
      '28-1234567',
      '49-1234567',
      '69-1234567',
      '70-1234567',
      '78-1234567',
      '89-1234567',
      '96-1234567',
      '97-1234567',
      '12-3456789',
      '22-2222222',
    ];
    for (const ein of badEins) {
      const res = validateTin(ein, 'EIN');
      assert.equal(res.valid, false, `Expected EIN "${ein}" to fail`);
      assert.equal(res.ruleId, 'IRIS-TIN-002');
    }
  });
});

describe('iris-lint: Mode A — IRS IRIS 1099-NEC / 1099-MISC / 1099-K CSV', () => {
  it('6. passes valid TY2026 1099-NEC (>= $2,000) with UTF-8 BOM and RFC-4180 quoted commas', () => {
    const csv = '\uFEFFform_type,tax_year,payer_tin,payer_name,recipient_tin,recipient_name,recipient_state,recipient_zip,nonemployee_compensation,federal_tax_withheld\n' +
      '1099-NEC,2026,12-3456780,"Acme Cloud, LLC",111-22-3333,"Doe, Jane",CA,94105-1234,2500.00,0.00\n';
    const res = lintIris1099Csv(csv);
    assert.equal(res.findings.length, 0);
    assert.equal(res.meta.rowCount, 1);
  });

  it('7. passes valid TY2026 1099-MISC (>= $2,000) with box_1 and ITIN recipient', () => {
    const csv = 'form_type,tax_year,payer_tin,recipient_tin,recipient_tin_type,recipient_name,recipient_state,recipient_zip,box_1,box_4\n' +
      '1099-MISC,2026,23-4567890,912-70-4321,ITIN,Global Studio,NY,10001,2000.00,0\n';
    const res = lintIris1099Csv(csv);
    assert.equal(res.findings.length, 0);
  });

  it('8. passes valid TY2026 1099-K (>= $20,000 AND > 200 txns) with exact 12-month BigInt closure', () => {
    const csv = 'form_type,tax_year,payer_tin,recipient_tin,recipient_name,recipient_state,recipient_zip,gross_amount,federal_tax_withheld,num_transactions,jan,feb,mar,apr,may,jun,jul,aug,sep,oct,nov,dec\n' +
      '1099-K,2026,34-5678901,45-6789012,Merchant One LLC,TX,73301,24000.12,0.00,201,2000.01,2000.01,2000.01,2000.01,2000.01,2000.01,2000.01,2000.01,2000.01,2000.01,2000.01,2000.01\n';
    const res = lintIris1099Csv(csv);
    assert.equal(res.findings.length, 0);
  });

  it('9. flags invalid form_type, tax_year, empty recipient_name, invalid US state, and invalid ZIP', () => {
    const csv = 'form_type,tax_year,payer_tin,recipient_tin,recipient_name,recipient_state,recipient_zip,amount\n' +
      '1099-INT,26,12-3456780,111-22-3333,,ZZ,9410,3000.00\n';
    const res = lintIris1099Csv(csv);
    const ids = new Set(res.findings.map((f) => f.ruleId));
    assert.ok(ids.has('IRIS-FORM-001'));
    assert.ok(ids.has('IRIS-FORM-002'));
    assert.ok(ids.has('IRIS-FORM-004'));
    assert.ok(ids.has('IRIS-ADDR-001'));
    assert.ok(ids.has('IRIS-ADDR-002'));
  });

  it('10. flags negative/malformed amounts (IRIS-AMT-001) and withholding > amount (IRIS-AMT-002)', () => {
    const csv = 'form_type,tax_year,payer_tin,recipient_tin,recipient_name,recipient_state,recipient_zip,amount,federal_tax_withheld\n' +
      '1099-NEC,2026,12-3456780,111-22-3333,Jane Doe,CA,94105,-50.00,0.00\n' +
      '1099-NEC,2026,12-3456780,222-33-4444,John Smith,CA,94105,2500.123,0.00\n' +
      '1099-NEC,2026,12-3456780,333-44-5555,Alex Ray,CA,94105,2000.00,2500.00\n';
    const res = lintIris1099Csv(csv);
    const amt1 = res.findings.filter((f) => f.ruleId === 'IRIS-AMT-001');
    const amt2 = res.findings.filter((f) => f.ruleId === 'IRIS-AMT-002');
    assert.equal(amt1.length, 2);
    assert.equal(amt2.length, 1);
  });

  it('11. warns IRIS-OBBBA-001 when TY2026 1099-NEC/MISC < $2,000 with $0 withheld, and exempts when withheld > 0', () => {
    const csv = 'form_type,tax_year,payer_tin,recipient_tin,recipient_name,recipient_state,recipient_zip,amount,federal_tax_withheld\n' +
      '1099-NEC,2026,12-3456780,111-22-3333,Below Threshold,CA,94105,1999.99,0.00\n' +
      '1099-MISC,2026,12-3456780,222-33-4444,Withholding Exempt,NY,10001,750.00,180.00\n' +
      '1099-NEC,2025,12-3456780,333-44-5555,Prior Tax Year,TX,73301,800.00,0.00\n';
    const res = lintIris1099Csv(csv);
    const obbba = res.findings.filter((f) => f.ruleId === 'IRIS-OBBBA-001');
    assert.equal(obbba.length, 1);
    assert.equal(obbba[0].severity, 'warning');
    assert.equal(obbba[0].line, 2);
  });

  it('12. warns IRIS-OBBBA-002 when TY2026 1099-K fails $20,000 OR >200 txns (and exempts with withholding)', () => {
    const csv = 'form_type,tax_year,payer_tin,recipient_tin,recipient_name,recipient_state,recipient_zip,gross_amount,federal_tax_withheld,num_transactions\n' +
      '1099-K,2026,12-3456780,111-22-3333,Low Amount,CA,94105,19999.99,0,250\n' +
      '1099-K,2026,12-3456780,222-33-4444,Exactly 200 Txns,CA,94105,50000.00,0,200\n' +
      '1099-K,2026,12-3456780,333-44-5555,Withheld Exempt,CA,94105,5000.00,1200.00,10\n';
    const res = lintIris1099Csv(csv);
    const warnings = res.findings.filter((f) => f.ruleId === 'IRIS-OBBBA-002');
    assert.equal(warnings.length, 2);
    assert.equal(warnings[0].severity, 'warning');
    assert.equal(warnings[1].severity, 'warning');
  });

  it('13. reports IRIS-1099K-001 error on 1-cent monthly sum mismatch and IRIS-1099K-002 on invalid num_transactions', () => {
    const csv = 'form_type,tax_year,payer_tin,recipient_tin,recipient_name,recipient_state,recipient_zip,gross_amount,num_transactions,jan,feb,mar,apr,may,jun,jul,aug,sep,oct,nov,dec\n' +
      '1099-K,2026,12-3456780,111-22-3333,Penny Off Merchant,CA,94105,24000.00,250,2000.00,2000.00,2000.00,2000.00,2000.00,2000.00,2000.00,2000.00,2000.00,2000.00,2000.00,2000.01\n' +
      '1099-K,2026,12-3456780,222-33-4444,Bad Txn Count,CA,94105,25000.00,-5,25000.00,0,0,0,0,0,0,0,0,0,0,0\n' +
      '1099-K,2026,12-3456780,333-44-5555,Float Txn Count,CA,94105,25000.00,201.5,25000.00,0,0,0,0,0,0,0,0,0,0,0\n';
    const res = lintIris1099Csv(csv);
    const sumErrs = res.findings.filter((f) => f.ruleId === 'IRIS-1099K-001');
    const txnErrs = res.findings.filter((f) => f.ruleId === 'IRIS-1099K-002');
    assert.equal(sumErrs.length, 1);
    assert.equal(sumErrs[0].severity, 'error');
    assert.equal(txnErrs.length, 2);
    assert.equal(txnErrs[0].severity, 'error');
  });

  it('14. flags fake payer EIN and fake recipient SSN inside 1099 CSV rows', () => {
    const csv = 'form_type,tax_year,payer_tin,recipient_tin,recipient_name,recipient_state,recipient_zip,amount\n' +
      '1099-NEC,2026,49-1234567,666-12-3456,Fake Recipient,WA,98101,3000.00\n';
    const res = lintIris1099Csv(csv);
    const tinErrs = res.findings.filter((f) => f.ruleId === 'IRIS-TIN-002');
    assert.equal(tinErrs.length, 2);
  });
});

describe('iris-lint: Mode B — SSA EFW2 512-char fixed-width W-2', () => {
  it('15. passes valid 512-char EFW2 with RA/RE/RW/RO/RS/RT/RF and exact BigInt reconciliation', () => {
    const efw2 = makeValidEfw2Fixture({ includeRoRs: true });
    const res = lintEfw2(efw2);
    assert.equal(res.findings.length, 0);
    assert.equal(res.meta.employerCount, 1);
    assert.equal(res.meta.rwCount, 2);
  });

  it('16. passes valid continuous 512-byte stream (no CRLF/LF separators)', () => {
    const continuous = makeValidEfw2Fixture().replace(/\r\n/g, '');
    assert.equal(continuous.length % 512, 0);
    assert.equal(detectIrisMode(continuous, 'W2REPORT.txt'), 'efw2');
    const res = lintEfw2(continuous);
    assert.equal(res.findings.length, 0);
    assert.equal(res.meta.rwCount, 2);
  });

  it('17. rejects 511-char and 513-char lines and non-ASCII chars with EFW2-LEN-001', () => {
    const lines = makeValidEfw2Fixture().replace(/\r\n$/, '').split('\r\n');
    lines[1] = lines[1].slice(0, 511); // 511 chars
    lines[2] = lines[2] + ' '; // 513 chars
    lines[3] = lines[3].slice(0, 511) + '\u00E9'; // non-ASCII
    const res = lintEfw2(lines.join('\r\n'));
    const lenErrs = res.findings.filter((f) => f.ruleId === 'EFW2-LEN-001');
    assert.equal(lenErrs.length, 3);
  });

  it('18. reports EFW2-CHAIN-001 when RA or RF is missing', () => {
    const lines = makeValidEfw2Fixture().replace(/\r\n$/, '').split('\r\n');
    const noRa = lines.slice(1).join('\r\n');
    const noRf = lines.slice(0, -1).join('\r\n');
    assert.ok(lintEfw2(noRa).findings.some((f) => f.ruleId === 'EFW2-CHAIN-001'));
    assert.ok(lintEfw2(noRf).findings.some((f) => f.ruleId === 'EFW2-CHAIN-001'));
  });

  it('19. reports EFW2-CHAIN-002 when RE is missing or has invalid tax year / blank employer name', () => {
    const ra = buildEfw2Record('RA', [[3, '123456780']]);
    const rf = buildEfw2Record('RF', [[8, '000000000']]);
    const noRe = lintEfw2(`${ra}\r\n${rf}\r\n`);
    assert.ok(noRe.findings.some((f) => f.ruleId === 'EFW2-CHAIN-002'));

    const badRe = makeValidEfw2Fixture({ taxYear: '20XX', employerName: '   ' });
    const badReRes = lintEfw2(badRe);
    assert.equal(badReRes.findings.filter((f) => f.ruleId === 'EFW2-CHAIN-002').length, 2);
  });

  it('20. reports EFW2-CHAIN-003 when RT is missing or RE block contains 0 RW records', () => {
    const lines = makeValidEfw2Fixture().replace(/\r\n$/, '').split('\r\n');
    // Remove RT (second-to-last line)
    const noRt = [...lines.slice(0, -2), lines[lines.length - 1]].join('\r\n');
    assert.ok(lintEfw2(noRt).findings.some((f) => f.ruleId === 'EFW2-CHAIN-003'));

    // Empty RE block (RA, RE, RT, RF)
    const emptyBlock = [lines[0], lines[1], lines[4], lines[5]].join('\r\n');
    assert.ok(lintEfw2(emptyBlock).findings.some((f) => f.ruleId === 'EFW2-CHAIN-003'));
  });

  it('21. blocks fake Employee SSN in RW and fake Submitter/Employer EIN in RA/RE', () => {
    const bad = makeValidEfw2Fixture({
      submitterEin: '071234567',
      employerEin: '961234567',
      employees: [
        {
          ssn: '078051120',
          firstName: 'JANE',
          lastName: 'DOE',
          box1: 5000000n,
          box2: 500000n,
          box3: 5000000n,
          box4: 310000n,
          box5: 5000000n,
          box6: 72500n,
          box7: 0n,
        },
      ],
    });
    const res = lintEfw2(bad);
    assert.equal(res.findings.filter((f) => f.ruleId === 'IRIS-TIN-002').length, 3);
  });

  it('22. validates RW missing name (EFW2-RW-001), non-numeric 11-digit amount incl. Box 7 (EFW2-RW-002), and Box 2 > Box 1 (EFW2-RW-003)', () => {
    const bad = makeValidEfw2Fixture({
      employees: [
        {
          ssn: '111223333',
          firstName: '   ',
          lastName: 'DOE',
          box1: 5000000n,
          box2: 6000000n, // Box 2 > Box 1
          box3: 5000000n,
          box4: 310000n,
          box5: 5000000n,
          box6: 72500n,
          rawBox7: '00000012.34', // Invalid non-digit Box 7
        },
      ],
    });
    const res = lintEfw2(bad);
    const ids = new Set(res.findings.map((f) => f.ruleId));
    assert.ok(ids.has('EFW2-RW-001'));
    assert.ok(ids.has('EFW2-RW-002'));
    assert.ok(ids.has('EFW2-RW-003'));
  });

  it('23. warns EFW2-RW-004 on Box 4 OASDI 6.2% drift > $1.00 and EFW2-RW-005 on TY2026 Box 3 > $184,500', () => {
    const warnFixture = makeValidEfw2Fixture({
      taxYear: '2026',
      employees: [
        {
          ssn: '111223333',
          firstName: 'ALEX',
          lastName: 'RIVERA',
          box1: 20000000n,
          box2: 4000000n,
          box3: 19000000n, // $190,000.00 > $184,500.00 TY2026 cap
          box4: 1100000n, // 6.2% of 190k is $11,780 -> diff $780 > $1
          box5: 20000000n,
          box6: 290000n,
          box7Blank: true, // Blank Box 7 is valid
        },
      ],
    });
    const res = lintEfw2(warnFixture);
    assert.equal(res.findings.filter((f) => f.severity === 'error').length, 0);
    const ids = new Set(res.findings.map((f) => f.ruleId));
    assert.ok(ids.has('EFW2-RW-004'));
    assert.ok(ids.has('EFW2-RW-005'));
  });

  it('24. reports EFW2-RT-001 count mismatch and EFW2-RT-002 on 1-cent BigInt total mismatch', () => {
    const mismatch = makeValidEfw2Fixture({
      rtCountOverride: '0000005',
      rtBox1Override: cents15(8500000n + 12000050n + 1n), // off by 1 cent
    });
    const res = lintEfw2(mismatch);
    assert.ok(res.findings.some((f) => f.ruleId === 'EFW2-RT-001' && f.severity === 'error'));
    assert.ok(res.findings.some((f) => f.ruleId === 'EFW2-RT-002' && f.severity === 'error'));
  });

  it('25. reports EFW2-RF-001 when RF total RW count does not match file total', () => {
    const badRf = makeValidEfw2Fixture({ rfCountOverride: '000000099' });
    const res = lintEfw2(badRf);
    assert.ok(res.findings.some((f) => f.ruleId === 'EFW2-RF-001' && f.severity === 'error'));
  });
});

describe('iris-lint: CLI, multi-format output, promo & fail-closed exit codes', () => {
  let tmpDir;
  let validCsvPath;
  let warnCsvPath;
  let validEfw2Path;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iris-lint-test-'));
    validCsvPath = path.join(tmpDir, 'valid-1099-nec.csv');
    warnCsvPath = path.join(tmpDir, 'warn-1099-obbba.csv');
    validEfw2Path = path.join(tmpDir, 'valid-w2.efw2');

    fs.writeFileSync(
      validCsvPath,
      'form_type,tax_year,payer_tin,recipient_tin,recipient_name,recipient_state,recipient_zip,amount,federal_tax_withheld\n' +
        '1099-NEC,2026,12-3456780,111-22-3333,Jane Doe,CA,94105,3500.00,0.00\n',
      'utf8'
    );
    fs.writeFileSync(
      warnCsvPath,
      'form_type,tax_year,payer_tin,recipient_tin,recipient_name,recipient_state,recipient_zip,amount,federal_tax_withheld\n' +
        '1099-NEC,2026,12-3456780,111-22-3333,Small Vendor,CA,94105,1200.00,0.00\n',
      'utf8'
    );
    fs.writeFileSync(validEfw2Path, makeValidEfw2Fixture(), 'utf8');
  });

  after(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('26. CLI supports text, json, sarif, and markdown formats with https://iris.joinkeith.com/ promo', () => {
    const textOut = execFileSync(process.execPath, [CLI_PATH, '--format', 'text', validCsvPath], { encoding: 'utf8' });
    assert.ok(textOut.includes('iris-lint'));
    assert.ok(textOut.includes('https://iris.joinkeith.com/'));

    const jsonOut = execFileSync(process.execPath, [CLI_PATH, '--format', 'json', validEfw2Path], { encoding: 'utf8' });
    const parsedJson = JSON.parse(jsonOut);
    assert.equal(parsedJson.tool, 'iris-lint');
    assert.equal(parsedJson.summary.passed, true);
    assert.equal(parsedJson.resources.webWorkbench, 'https://iris.joinkeith.com/');

    const sarifOut = execFileSync(process.execPath, [CLI_PATH, '--format', 'sarif', warnCsvPath], { encoding: 'utf8' });
    const parsedSarif = JSON.parse(sarifOut);
    assert.equal(parsedSarif.version, '2.1.0');
    assert.equal(parsedSarif.runs[0].tool.driver.name, 'iris-lint');
    assert.equal(parsedSarif.runs[0].tool.driver.informationUri, 'https://iris.joinkeith.com/');
    assert.equal(parsedSarif.runs[0].results[0].ruleId, 'IRIS-OBBBA-001');

    const mdOut = execFileSync(process.execPath, [CLI_PATH, '--format', 'markdown', validCsvPath], { encoding: 'utf8' });
    assert.ok(mdOut.includes('## iris-lint (PASS)'));
    assert.ok(mdOut.includes('https://iris.joinkeith.com/'));
  });

  it('27. CLI --no-promo suppresses promo footer/resources across all formats', () => {
    for (const fmt of ['text', 'json', 'sarif', 'markdown']) {
      const out = execFileSync(process.execPath, [CLI_PATH, '--format', fmt, '--no-promo', validCsvPath], {
        encoding: 'utf8',
      });
      if (fmt === 'json') {
        const j = JSON.parse(out);
        assert.equal(j.resources, undefined);
      } else if (fmt === 'sarif') {
        const s = JSON.parse(out);
        assert.equal(s.runs[0].properties, undefined);
      } else {
        assert.equal(out.includes('https://iris.joinkeith.com/'), false);
      }
    }
  });

  it('28. CLI --fail-on-warning exits 1 on OBBBA warning, while default exits 0', () => {
    const defRun = spawnSync(process.execPath, [CLI_PATH, warnCsvPath], { encoding: 'utf8' });
    assert.equal(defRun.status, 0);

    const strictRun = spawnSync(process.execPath, [CLI_PATH, '--fail-on-warning', warnCsvPath], { encoding: 'utf8' });
    assert.equal(strictRun.status, 1);
  });

  it('29. CLI writes output to file via -o/--output and handles explicit --mode efw2 / 1099', () => {
    const outFile = path.join(tmpDir, 'report.json');
    const run = spawnSync(process.execPath, [CLI_PATH, '--mode', 'efw2', '-f', 'json', '-o', outFile, validEfw2Path], {
      encoding: 'utf8',
    });
    assert.equal(run.status, 0);
    const report = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    assert.equal(report.results[0].detector, 'SSA-EFW2');
    assert.equal(report.summary.errors, 0);
  });

  it('30. CLI fails closed with exit code 2 on --mode=invalid, invalid --format, and all unknown flags', () => {
    const badInvocations = [
      ['--mode=invalid', validCsvPath],
      ['--mode', 'w9', validCsvPath],
      ['--format=xml', validCsvPath],
      ['--unknown-flag', validCsvPath],
      ['--foo=bar', validCsvPath],
      ['-x', validCsvPath],
      ['--no-promo=true', validCsvPath],
      [],
      [path.join(tmpDir, 'does-not-exist.csv')],
    ];

    for (const args of badInvocations) {
      const res = spawnSync(process.execPath, [CLI_PATH, ...args], { encoding: 'utf8' });
      assert.equal(res.status, 2, `Expected exit code 2 for args: ${JSON.stringify(args)}, got ${res.status}`);
    }
  });

  it('31. programmatic lintBuffer & formatReport enforce mode and format validation', () => {
    assert.throws(() => lintBuffer('abc', { mode: 'invalid' }), /Invalid mode/);
    assert.throws(() => formatReport([], { format: 'xml' }), /Unsupported format/);
  });
});
