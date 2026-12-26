import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  TOOL_NAME,
  INFORMATION_URI,
  lintBuffer,
  lintFile,
  formatReport,
  computeAbaCheckDigit,
  validateAbaRouting,
  parseNachaDate,
} from '../src/nacha/engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.resolve(__dirname, '../bin/nacha-lint.mjs');

function padRight(str, len) {
  return String(str).slice(0, len).padEnd(len, ' ');
}

function padLeftZero(val, len) {
  return String(val).slice(-len).padStart(len, '0');
}

/**
 * Deterministic 94-char US NACHA ACH file builder for tests.
 */
export function buildNachaFile(options = {}) {
  const {
    priorityCode = '01',
    immediateDestination = ' 021000021',
    immediateOrigin = '1234567890', // 10-digit EIN by default
    fileCreationDate = '260320',
    fileCreationTime = '0930',
    fileIdModifier = 'A',
    recordSize = '094',
    blockingFactor = '10',
    formatCode = '1',
    destName = 'JPMORGAN CHASE',
    originName = 'ACME CORP',
    referenceCode = '        ',
    batches = [
      {
        serviceClassCode: '220',
        companyName: 'ACME CORP',
        companyDiscretionary: '',
        companyId: '1234567890',
        secCode: 'PPD',
        entryDescription: 'PAYROLL',
        descriptiveDate: '260320',
        effectiveDate: '260320',
        originatorStatus: '1',
        odfiId: '02100002',
        batchNumber: 1,
        entries: [
          {
            txCode: '22',
            rdfi8: '02100002',
            accountNumber: '123456789012',
            amountCents: 250000n,
            individualId: 'EMP0001',
            individualName: 'JANE DOE',
            discretionary: '  ',
            addenda: [],
            traceSeq: 1,
          },
        ],
      },
    ],
    delimiter = '\n',
    padToBlock = true,
  } = options;

  const lines = [];

  // Type 1: File Header (94 chars)
  const type1 =
    '1' +
    padRight(priorityCode, 2) +
    padRight(immediateDestination, 10) +
    padRight(immediateOrigin, 10) +
    padRight(fileCreationDate, 6) +
    padRight(fileCreationTime, 4) +
    padRight(fileIdModifier, 1) +
    padRight(recordSize, 3) +
    padRight(blockingFactor, 2) +
    padRight(formatCode, 1) +
    padRight(destName, 23) +
    padRight(originName, 23) +
    padRight(referenceCode, 8);
  assert.equal(type1.length, 94, 'Type 1 builder must emit 94 chars');
  lines.push(type1);

  let fileEntryAddendaCount = 0;
  let fileHashSum = 0n;
  let fileDebit = 0n;
  let fileCredit = 0n;

  const CREDIT_CODES = new Set([
    '21', '22', '23', '24', '31', '32', '33', '34',
    '41', '42', '43', '44', '51', '52', '53', '54',
  ]);
  const DEBIT_CODES = new Set([
    '26', '27', '28', '29', '36', '37', '38', '39',
    '46', '47', '48', '49', '55', '56',
  ]);

  batches.forEach((b, bIdx) => {
    const batchNum = padLeftZero(b.batchNumber ?? bIdx + 1, 7);
    const odfiId = padRight(b.odfiId || '02100002', 8);
    const companyId = padRight(b.companyId || '1234567890', 10);

    // Type 5: Batch Header (94 chars)
    const type5 =
      '5' +
      padRight(b.serviceClassCode || '200', 3) +
      padRight(b.companyName || 'ACME CORP', 16) +
      padRight(b.companyDiscretionary || '', 20) +
      companyId +
      padRight(b.secCode || 'PPD', 3) +
      padRight(b.entryDescription ?? 'PAYROLL', 10) +
      padRight(b.descriptiveDate || '260320', 6) +
      padRight(b.effectiveDate || '260320', 6) +
      '   ' +
      padRight(b.originatorStatus || '1', 1) +
      odfiId +
      batchNum;
    assert.equal(type5.length, 94, 'Type 5 builder must emit 94 chars');
    lines.push(type5);

    let batchEntryAddenda = 0;
    let batchHash = 0n;
    let batchDebit = 0n;
    let batchCredit = 0n;

    (b.entries || []).forEach((e, eIdx) => {
      const rdfi8 = padLeftZero(e.rdfi8 || '02100002', 8);
      const checkDigit = e.checkDigit ?? computeAbaCheckDigit(rdfi8) ?? '0';
      const addendaList = e.addenda || [];
      const addendaInd = e.addendaIndicator ?? (addendaList.length > 0 ? '1' : '0');
      const amt = BigInt(e.amountCents ?? 1000n);
      const traceSeq = padLeftZero(e.traceSeq ?? eIdx + 1, 7);
      const traceNum = e.traceNumber ?? `${odfiId}${traceSeq}`;

      // Type 6: Entry Detail (94 chars)
      const type6 =
        '6' +
        padRight(e.txCode || '22', 2) +
        rdfi8 +
        String(checkDigit).slice(0, 1) +
        padRight(e.accountNumber || '100020003000', 17) +
        padLeftZero(amt.toString(), 10) +
        padRight(e.individualId || 'ID0001', 15) +
        padRight(e.individualName ?? 'JANE DOE', 22) +
        padRight(e.discretionary || '  ', 2) +
        String(addendaInd).slice(0, 1) +
        padRight(traceNum, 15);
      assert.equal(type6.length, 94, 'Type 6 builder must emit 94 chars');
      lines.push(type6);

      batchEntryAddenda++;
      fileEntryAddendaCount++;
      batchHash += BigInt(rdfi8);
      fileHashSum += BigInt(rdfi8);
      if (CREDIT_CODES.has(e.txCode || '22')) {
        batchCredit += amt;
        fileCredit += amt;
      } else if (DEBIT_CODES.has(e.txCode || '22')) {
        batchDebit += amt;
        fileDebit += amt;
      }

      addendaList.forEach((info, aIdx) => {
        const type7 =
          '7' +
          '05' +
          padRight(info, 80) +
          padLeftZero(aIdx + 1, 4) +
          traceSeq;
        assert.equal(type7.length, 94, 'Type 7 builder must emit 94 chars');
        lines.push(type7);
        batchEntryAddenda++;
        fileEntryAddendaCount++;
      });
    });

    // Type 8: Batch Control (94 chars)
    const type8 =
      '8' +
      padRight(b.serviceClassCode || '200', 3) +
      padLeftZero(batchEntryAddenda, 6) +
      padLeftZero((batchHash % 10_000_000_000n).toString(), 10) +
      padLeftZero(batchDebit.toString(), 12) +
      padLeftZero(batchCredit.toString(), 12) +
      companyId +
      ' '.repeat(19) +
      ' '.repeat(6) +
      odfiId +
      batchNum;
    assert.equal(type8.length, 94, 'Type 8 builder must emit 94 chars');
    lines.push(type8);
  });

  // Total records including Type 9 and optional 9-fill padding
  const prePadCount = lines.length + 1;
  const padNeeded = padToBlock ? (10 - (prePadCount % 10)) % 10 : 0;
  const totalRecords = prePadCount + padNeeded;
  const blockCount = Math.ceil(totalRecords / 10);

  // Type 9: File Control (94 chars)
  const type9 =
    '9' +
    padLeftZero(batches.length, 6) +
    padLeftZero(blockCount, 6) +
    padLeftZero(fileEntryAddendaCount, 8) +
    padLeftZero((fileHashSum % 10_000_000_000n).toString(), 10) +
    padLeftZero(fileDebit.toString(), 12) +
    padLeftZero(fileCredit.toString(), 12) +
    ' '.repeat(39);
  assert.equal(type9.length, 94, 'Type 9 builder must emit 94 chars');
  lines.push(type9);

  for (let p = 0; p < padNeeded; p++) {
    lines.push('9'.repeat(94));
  }

  return delimiter === '' ? lines.join('') : lines.join(delimiter) + delimiter;
}

function runCli(args) {
  try {
    const stdout = execFileSync(process.execPath, [BIN_PATH, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout ? String(err.stdout) : '',
      stderr: err.stderr ? String(err.stderr) : '',
    };
  }
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacha-lint-test-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('01. ABA Routing Mod-10 checksum & check-digit computation', () => {
  assert.equal(computeAbaCheckDigit('02100002'), '1');
  assert.equal(computeAbaCheckDigit('12100024'), '8');
  assert.equal(computeAbaCheckDigit('02600959'), '3');
  assert.equal(computeAbaCheckDigit('1234567'), null);
  assert.equal(computeAbaCheckDigit('0210000X'), null);

  assert.equal(validateAbaRouting('021000021'), true);
  assert.equal(validateAbaRouting('121000248'), true);
  assert.equal(validateAbaRouting('026009593'), true);
  assert.equal(validateAbaRouting('021000022'), false);
  assert.equal(validateAbaRouting('02100002'), false);
  assert.equal(validateAbaRouting('0210000210'), false);

  assert.deepEqual(parseNachaDate('240229'), { year: 2024, month: 2, day: 29 });
  assert.equal(parseNachaDate('260229'), null);
  assert.equal(parseNachaDate('261301'), null);
});

test('02. Valid PPD credit file with Type 7 Addenda, 10-digit EIN origin & Blocking Factor 10 passes cleanly', () => {
  const raw = buildNachaFile({
    immediateOrigin: '1234567890',
    batches: [
      {
        serviceClassCode: '220',
        secCode: 'PPD',
        entryDescription: 'PAYROLL',
        entries: [
          {
            txCode: '22',
            rdfi8: '02100002',
            amountCents: 350000n,
            individualName: 'ALICE JOHNSON',
            addenda: ['INV-2026-0320 MARCH PAYROLL DEPOSIT'],
            traceSeq: 1,
          },
          {
            txCode: '32',
            rdfi8: '12100024',
            amountCents: 125050n,
            individualName: 'BOB SMITH',
            addenda: [],
            traceSeq: 2,
          },
        ],
      },
    ],
  });

  const res = lintBuffer(raw, { filePath: 'payroll.ach' });
  assert.equal(res.detector, 'NACHA-ACH');
  assert.equal(res.findings.length, 0);
  assert.equal(res.meta.totalRecords, 10);
  assert.equal(res.meta.batches, 1);
  assert.equal(res.meta.entries, 2);
  assert.equal(res.meta.addenda, 1);
  assert.equal(res.meta.paddingRecords, 3);
  assert.equal(res.meta.totalCreditCents, '475050');
  assert.equal(res.meta.totalDebitCents, '0');
});

test('03. Valid CCD mixed debit/credit file with CRLF delimiter passes cleanly', () => {
  const raw = buildNachaFile({
    delimiter: '\r\n',
    batches: [
      {
        serviceClassCode: '200',
        secCode: 'CCD',
        entryDescription: 'VENDOR PAY',
        entries: [
          {
            txCode: '22',
            rdfi8: '02600959',
            amountCents: 990000n,
            individualName: 'SUPPLIER LLC',
            addenda: ['RMR*IV*10042**9900.00\\'],
            traceSeq: 1,
          },
          {
            txCode: '27',
            rdfi8: '02100002',
            amountCents: 150000n,
            individualName: 'CUSTOMER INC',
            traceSeq: 2,
          },
        ],
      },
    ],
  });

  const res = lintBuffer(raw, { filePath: 'ccd.nacha' });
  assert.equal(res.findings.length, 0);
  assert.equal(res.meta.delimiter, 'crlf');
  assert.equal(res.meta.totalDebitCents, '150000');
  assert.equal(res.meta.totalCreditCents, '990000');
});

test('04. Valid WEB debit file with standardized PURCHASE description & ABA origin passes cleanly', () => {
  const raw = buildNachaFile({
    immediateOrigin: ' 121000248',
    batches: [
      {
        serviceClassCode: '225',
        secCode: 'WEB',
        entryDescription: 'PURCHASE',
        entries: [
          {
            txCode: '27',
            rdfi8: '02100002',
            amountCents: 4999n,
            individualName: 'ONLINE BUYER',
            traceSeq: 1,
          },
        ],
      },
    ],
  });

  const res = lintBuffer(raw, { filePath: 'web-debit.ach' });
  assert.equal(res.findings.length, 0);
  assert.equal(res.meta.totalDebitCents, '4999');
});

test('05. Continuous un-delimited 94-byte stream (exact multiple of 94) parses cleanly', () => {
  const raw = buildNachaFile({ delimiter: '' });
  assert.equal(raw.includes('\n'), false);
  assert.equal(raw.length % 94, 0);

  const res = lintBuffer(raw, { filePath: 'stream.ach' });
  assert.equal(res.findings.length, 0);
  assert.equal(res.meta.delimiter, 'none');
  assert.equal(res.meta.totalRecords, 10);
});

test('06. Continuous un-delimited stream not a multiple of 94 triggers NACHA-LEN-001', () => {
  const raw = buildNachaFile({ delimiter: '' }) + 'X';
  const res = lintBuffer(raw, { filePath: 'bad-stream.ach' });
  assert.ok(res.findings.some((f) => f.ruleId === 'NACHA-LEN-001' && f.severity === 'error'));
});

test('07. 93-char and 95-char newline-delimited records trigger NACHA-LEN-001', () => {
  const lines = buildNachaFile().trimEnd().split('\n');
  lines[1] = lines[1].slice(0, 93); // 93 chars
  lines[2] = lines[2] + ' ';        // 95 chars

  const res = lintBuffer(lines.join('\n') + '\n');
  const lenFindings = res.findings.filter((f) => f.ruleId === 'NACHA-LEN-001');
  assert.equal(lenFindings.length, 2);
  assert.deepEqual(lenFindings.map((f) => f.line), [2, 3]);
});

test('08. Non-ASCII bytes and control characters trigger NACHA-CHAR-001', () => {
  const raw = buildNachaFile({
    batches: [
      {
        serviceClassCode: '220',
        secCode: 'PPD',
        entryDescription: 'PAYROLL',
        entries: [
          {
            txCode: '22',
            rdfi8: '02100002',
            amountCents: 10000n,
            individualName: 'JOSE GARCIA',
          },
        ],
      },
    ],
  });
  const lines = raw.trimEnd().split('\n');
  // Replace one ASCII char with non-ASCII U+00E9 (exact 94 chars) and inject bell control char
  lines[2] = lines[2].slice(0, 56) + '\u00e9' + lines[2].slice(57);
  lines[1] = lines[1].slice(0, 10) + '\x07' + lines[1].slice(11);

  const res = lintBuffer(Buffer.from(lines.join('\n') + '\n', 'latin1'));
  const charFindings = res.findings.filter((f) => f.ruleId === 'NACHA-CHAR-001');
  assert.equal(charFindings.length, 2);
  assert.equal(charFindings[0].line, 2);
  assert.equal(charFindings[1].line, 3);
});

test('09. Tampered Type 1 Immediate Destination ABA check digit triggers NACHA-ABA-001', () => {
  const raw = buildNachaFile({ immediateDestination: ' 021000029' });
  const res = lintBuffer(raw);
  const aba = res.findings.filter((f) => f.ruleId === 'NACHA-ABA-001');
  assert.equal(aba.length, 1);
  assert.equal(aba[0].line, 1);
  assert.equal(aba[0].column, 4);
});

test('10. Type 1 Immediate Origin: bad space-prefixed 9-digit ABA fails, 10-digit EIN passes', () => {
  const badOrigin = buildNachaFile({ immediateOrigin: ' 021000020' });
  const resBad = lintBuffer(badOrigin);
  assert.ok(resBad.findings.some((f) => f.ruleId === 'NACHA-ABA-001' && f.column === 14));

  const einOrigin = buildNachaFile({ immediateOrigin: '9876543210' });
  const resEin = lintBuffer(einOrigin);
  assert.equal(resEin.findings.filter((f) => f.ruleId === 'NACHA-ABA-001').length, 0);
});

test('11. Tampered Type 6 Receiving DFI check digit triggers NACHA-ABA-001 with expected digit hint', () => {
  const raw = buildNachaFile({
    batches: [
      {
        serviceClassCode: '220',
        secCode: 'PPD',
        entryDescription: 'PAYROLL',
        entries: [
          {
            txCode: '22',
            rdfi8: '02100002',
            checkDigit: '9', // correct is 1
            amountCents: 10000n,
            individualName: 'JANE DOE',
          },
        ],
      },
    ],
  });
  const res = lintBuffer(raw);
  const aba = res.findings.filter((f) => f.ruleId === 'NACHA-ABA-001');
  assert.equal(aba.length, 1);
  assert.equal(aba[0].line, 3);
  assert.match(aba[0].hint, /check digit "1"/);
});

test('12. Entry Hash > 10-digit overflow truncates cleanly to last 10 digits & detects tampering', () => {
  // 150 entries with 8-digit RDFI 91000019 -> sum = 150 * 91000019 = 13,650,002,850 -> mod 10^10 = 3650002850
  const entries = [];
  for (let i = 0; i < 150; i++) {
    entries.push({
      txCode: '22',
      rdfi8: '91000019',
      amountCents: 100n,
      individualName: `PAYEE ${i + 1}`,
      traceSeq: i + 1,
    });
  }
  const raw = buildNachaFile({
    batches: [
      {
        serviceClassCode: '220',
        secCode: 'PPD',
        entryDescription: 'PAYROLL',
        entries,
      },
    ],
  });
  const validRes = lintBuffer(raw);
  assert.equal(validRes.findings.length, 0);
  assert.equal(validRes.meta.entryHash, '3650002850');

  // Tamper batch Entry Hash (Type 8) and file Entry Hash (Type 9) by 1 digit
  const lines = raw.trimEnd().split('\n');
  const idx8 = lines.findIndex((l) => l.startsWith('8'));
  const idx9 = lines.findIndex((l) => l.startsWith('9') && l !== '9'.repeat(94));
  lines[idx8] = lines[idx8].slice(0, 10) + '3650002851' + lines[idx8].slice(20);
  lines[idx9] = lines[idx9].slice(0, 21) + '3650002851' + lines[idx9].slice(31);

  const badRes = lintBuffer(lines.join('\n') + '\n');
  assert.ok(badRes.findings.some((f) => f.ruleId === 'NACHA-HASH-001'));
  assert.ok(badRes.findings.some((f) => f.ruleId === 'NACHA-HASH-002'));
});

test('13. Debit/Credit 1-cent mismatch triggers NACHA-AMT-001 and NACHA-AMT-002 (BigInt exactness)', () => {
  const raw = buildNachaFile({
    batches: [
      {
        serviceClassCode: '200',
        secCode: 'CCD',
        entryDescription: 'SETTLEMENT',
        entries: [
          { txCode: '22', rdfi8: '02100002', amountCents: 9999999999n, individualName: 'CORP A', traceSeq: 1 },
          { txCode: '27', rdfi8: '12100024', amountCents: 8888888888n, individualName: 'CORP B', traceSeq: 2 },
        ],
      },
    ],
  });
  assert.equal(lintBuffer(raw).findings.length, 0);

  const lines = raw.trimEnd().split('\n');
  const idx8 = lines.findIndex((l) => l.startsWith('8'));
  const idx9 = lines.findIndex((l) => l.startsWith('9') && l !== '9'.repeat(94));
  // Off by 1 cent in Type 8 debit and Type 9 credit
  lines[idx8] = lines[idx8].slice(0, 20) + '008888888889' + lines[idx8].slice(32);
  lines[idx9] = lines[idx9].slice(0, 43) + '009999999998' + lines[idx9].slice(55);

  const res = lintBuffer(lines.join('\n') + '\n');
  assert.ok(res.findings.some((f) => f.ruleId === 'NACHA-AMT-001' && f.column === 21));
  assert.ok(res.findings.some((f) => f.ruleId === 'NACHA-AMT-002' && f.column === 44));
});

test('14. Batch & File Entry/Addenda Count and Batch Count mismatches trigger NACHA-CNT-001 / NACHA-CNT-002', () => {
  const lines = buildNachaFile().trimEnd().split('\n');
  const idx8 = lines.findIndex((l) => l.startsWith('8'));
  const idx9 = lines.findIndex((l) => l.startsWith('9') && l !== '9'.repeat(94));

  lines[idx8] = lines[idx8].slice(0, 4) + '000099' + lines[idx8].slice(10);
  lines[idx9] = lines[idx9].slice(0, 1) + '000005' + lines[idx9].slice(7, 13) + '00000099' + lines[idx9].slice(21);

  const res = lintBuffer(lines.join('\n') + '\n');
  assert.ok(res.findings.some((f) => f.ruleId === 'NACHA-CNT-001'));
  const cnt2 = res.findings.filter((f) => f.ruleId === 'NACHA-CNT-002');
  assert.equal(cnt2.length, 2);
});

test('15. Missing Type 1 File Header triggers NACHA-CHAIN-001', () => {
  const lines = buildNachaFile().trimEnd().split('\n');
  lines.shift(); // remove Type 1
  const res = lintBuffer(lines.join('\n') + '\n');
  assert.ok(res.findings.some((f) => f.ruleId === 'NACHA-CHAIN-001' && f.line === 1));
});

test('16. Duplicate Type 1 & invalid File Header constants/date trigger NACHA-CHAIN-001', () => {
  const raw = buildNachaFile({
    priorityCode: '02',
    fileCreationDate: '260229', // 2026 is not leap year
    recordSize: '080',
    blockingFactor: '05',
    formatCode: '2',
  });
  const lines = raw.trimEnd().split('\n');
  lines.splice(1, 0, lines[0]); // duplicate Type 1

  const res = lintBuffer(lines.join('\n') + '\n');
  const chain1 = res.findings.filter((f) => f.ruleId === 'NACHA-CHAIN-001');
  assert.ok(chain1.length >= 6);
});

test('17. Missing Type 5 Batch Header triggers NACHA-CHAIN-002 and NACHA-CHAIN-003', () => {
  const lines = buildNachaFile().trimEnd().split('\n');
  lines.splice(1, 1); // remove Type 5
  const res = lintBuffer(lines.join('\n') + '\n');
  assert.ok(res.findings.some((f) => f.ruleId === 'NACHA-CHAIN-002'));
  assert.ok(res.findings.some((f) => f.ruleId === 'NACHA-CHAIN-003'));
});

test('18. Missing Type 8 Batch Control triggers NACHA-CHAIN-005', () => {
  const lines = buildNachaFile().trimEnd().split('\n');
  const idx8 = lines.findIndex((l) => l.startsWith('8'));
  lines.splice(idx8, 1);
  const res = lintBuffer(lines.join('\n') + '\n');
  assert.ok(res.findings.some((f) => f.ruleId === 'NACHA-CHAIN-005'));
});

test('19. Missing Type 9 File Control triggers NACHA-CHAIN-005', () => {
  const lines = buildNachaFile({ padToBlock: false }).trimEnd().split('\n');
  lines.pop(); // remove Type 9
  const res = lintBuffer(lines.join('\n') + '\n');
  assert.ok(res.findings.some((f) => f.ruleId === 'NACHA-CHAIN-005'));
});

test('20. Type 8 Service Class Code & Batch Number mismatch with Type 5 triggers NACHA-CHAIN-005', () => {
  const lines = buildNachaFile().trimEnd().split('\n');
  const idx8 = lines.findIndex((l) => l.startsWith('8'));
  lines[idx8] = '8' + '225' + lines[idx8].slice(4, 87) + '0000099';
  const res = lintBuffer(lines.join('\n') + '\n');
  const chain5 = res.findings.filter((f) => f.ruleId === 'NACHA-CHAIN-005');
  assert.equal(chain5.length, 2);
});

test('21. Orphan Type 7 Addenda & Type 7 after AddendaIndicator="0" trigger NACHA-CHAIN-004', () => {
  const addendaLine = '705' + 'ORPHAN ADDENDA INFO'.padEnd(80, ' ') + '00010000001';
  assert.equal(addendaLine.length, 94);

  // Case A: Type 7 immediately after Type 5
  const linesA = buildNachaFile().trimEnd().split('\n');
  linesA.splice(2, 0, addendaLine);
  const resA = lintBuffer(linesA.join('\n') + '\n');
  assert.ok(resA.findings.some((f) => f.ruleId === 'NACHA-CHAIN-004' && f.line === 3));

  // Case B: Type 7 after Type 6 whose Addenda Indicator is '0'
  const linesB = buildNachaFile().trimEnd().split('\n');
  linesB.splice(3, 0, addendaLine);
  const resB = lintBuffer(linesB.join('\n') + '\n');
  assert.ok(resB.findings.some((f) => f.ruleId === 'NACHA-CHAIN-004' && f.line === 4));
});

test('22. Type 6 Addenda Indicator="1" with no following Type 7 triggers NACHA-CHAIN-004', () => {
  const raw = buildNachaFile({
    batches: [
      {
        serviceClassCode: '220',
        secCode: 'PPD',
        entryDescription: 'PAYROLL',
        entries: [
          {
            txCode: '22',
            rdfi8: '02100002',
            amountCents: 10000n,
            individualName: 'JANE DOE',
            addendaIndicator: '1',
            addenda: [],
          },
        ],
      },
    ],
  });
  const res = lintBuffer(raw);
  assert.ok(res.findings.some((f) => f.ruleId === 'NACHA-CHAIN-004' && f.line === 3));
});

test('23. Unpadded file (not multiple of 10) & wrong Block Count trigger NACHA-BLK-001', () => {
  const unpadded = buildNachaFile({ padToBlock: false });
  const resUnpadded = lintBuffer(unpadded);
  assert.ok(resUnpadded.findings.some((f) => f.ruleId === 'NACHA-BLK-001'));

  // Padded to 10 records, but Block Count claims 000002 instead of 000001
  const lines = buildNachaFile().trimEnd().split('\n');
  const idx9 = lines.findIndex((l) => l.startsWith('9') && l !== '9'.repeat(94));
  lines[idx9] = lines[idx9].slice(0, 7) + '000002' + lines[idx9].slice(13);
  const resBlock = lintBuffer(lines.join('\n') + '\n');
  assert.ok(resBlock.findings.some((f) => f.ruleId === 'NACHA-BLK-001' && f.column === 8));
});

test('24. Corrupted 9-fill padding record after Type 9 triggers NACHA-BLK-002', () => {
  const lines = buildNachaFile().trimEnd().split('\n');
  const lastIdx = lines.length - 1;
  lines[lastIdx] = '9'.repeat(40) + '0' + '9'.repeat(53);
  const res = lintBuffer(lines.join('\n') + '\n');
  assert.ok(res.findings.some((f) => f.ruleId === 'NACHA-BLK-002' && f.line === lines.length));
});

test('25. 2026 March/June NACHA Fraud Monitoring & Standardized Description rules', () => {
  // Blank Company Entry Description -> NACHA-2026-001 error
  const blankDesc = buildNachaFile({
    batches: [
      {
        serviceClassCode: '220',
        secCode: 'PPD',
        entryDescription: '          ',
        entries: [{ txCode: '22', rdfi8: '02100002', amountCents: 1000n, individualName: 'JANE DOE' }],
      },
    ],
  });
  assert.ok(
    lintBuffer(blankDesc).findings.some((f) => f.ruleId === 'NACHA-2026-001' && f.severity === 'error')
  );

  // WEB debit without PURCHASE -> NACHA-2026-001 warning
  const webNonPurchase = buildNachaFile({
    batches: [
      {
        serviceClassCode: '225',
        secCode: 'WEB',
        entryDescription: 'WEBPAY',
        entries: [{ txCode: '27', rdfi8: '02100002', amountCents: 5000n, individualName: 'WEB BUYER' }],
      },
    ],
  });
  const webRes = lintBuffer(webNonPurchase);
  assert.equal(webRes.findings.filter((f) => f.severity === 'error').length, 0);
  assert.ok(webRes.findings.some((f) => f.ruleId === 'NACHA-2026-001' && f.severity === 'warning'));

  // PPD credit payroll synonyms (SALARY, PAY RUN) not standardized as PAYROLL -> NACHA-2026-002 warning
  for (const synonym of ['SALARY', 'PAY RUN']) {
    const ppdSalary = buildNachaFile({
      batches: [
        {
          serviceClassCode: '220',
          secCode: 'PPD',
          entryDescription: synonym,
          entries: [{ txCode: '22', rdfi8: '02100002', amountCents: 500000n, individualName: 'ALICE DOE' }],
        },
      ],
    });
    const ppdRes = lintBuffer(ppdSalary);
    assert.equal(ppdRes.findings.filter((f) => f.severity === 'error').length, 0);
    assert.ok(ppdRes.findings.some((f) => f.ruleId === 'NACHA-2026-002' && f.severity === 'warning'));
  }

  // Blank Individual Name -> NACHA-2026-003 warning
  const blankName = buildNachaFile({
    batches: [
      {
        serviceClassCode: '220',
        secCode: 'PPD',
        entryDescription: 'PAYROLL',
        entries: [{ txCode: '22', rdfi8: '02100002', amountCents: 10000n, individualName: '   ' }],
      },
    ],
  });
  const nameRes = lintBuffer(blankName);
  assert.equal(nameRes.findings.filter((f) => f.severity === 'error').length, 0);
  assert.ok(nameRes.findings.some((f) => f.ruleId === 'NACHA-2026-003' && f.severity === 'warning'));
});

test('26. CLI formats: text, json, sarif (2.1.0), markdown, -o output & nacha.joinkeith.com promo', () => {
  withTempDir((dir) => {
    const filePath = path.join(dir, 'valid.ach');
    fs.writeFileSync(filePath, buildNachaFile(), 'ascii');

    // text
    const textRun = runCli([filePath]);
    assert.equal(textRun.status, 0);
    assert.match(textRun.stdout, /nacha-lint v/);
    assert.match(textRun.stdout, /https:\/\/nacha\.joinkeith\.com\//);

    // json
    const jsonRun = runCli(['--format', 'json', filePath]);
    assert.equal(jsonRun.status, 0);
    const jsonPayload = JSON.parse(jsonRun.stdout);
    assert.equal(jsonPayload.tool, TOOL_NAME);
    assert.equal(jsonPayload.summary.passed, true);
    assert.equal(jsonPayload.resources.webWorkbench, INFORMATION_URI);

    // sarif + -o
    const sarifOut = path.join(dir, 'out', 'nacha.sarif');
    const sarifRun = runCli(['-f', 'sarif', '-o', sarifOut, filePath]);
    assert.equal(sarifRun.status, 0);
    const sarifPayload = JSON.parse(fs.readFileSync(sarifOut, 'utf8'));
    assert.equal(sarifPayload.version, '2.1.0');
    assert.equal(sarifPayload.runs[0].tool.driver.name, TOOL_NAME);
    assert.equal(sarifPayload.runs[0].tool.driver.informationUri, INFORMATION_URI);
    assert.equal(sarifPayload.runs[0].properties.webWorkbench, INFORMATION_URI);

    // markdown
    const mdRun = runCli(['--format=markdown', filePath]);
    assert.equal(mdRun.status, 0);
    assert.match(mdRun.stdout, /## nacha-lint \(PASS\)/);
    assert.match(mdRun.stdout, /https:\/\/nacha\.joinkeith\.com\//);

    // lintFile + formatReport API sanity
    const apiRes = [lintFile(filePath)];
    assert.match(formatReport(apiRes, { format: 'text' }), /PASS/);
  });
});

test('27. CLI --no-promo suppresses promo link & --fail-on-warning exits 1 on warning-only files', () => {
  withTempDir((dir) => {
    const warnFile = path.join(dir, 'warn-web.ach');
    const warnPayload = buildNachaFile({
      batches: [
        {
          serviceClassCode: '225',
          secCode: 'WEB',
          entryDescription: 'ONLINEORD',
          entries: [{ txCode: '27', rdfi8: '02100002', amountCents: 2500n, individualName: 'BUYER ONE' }],
        },
      ],
    });
    fs.writeFileSync(warnFile, warnPayload, 'ascii');

    const defaultRun = runCli(['--no-promo', warnFile]);
    assert.equal(defaultRun.status, 0);
    assert.equal(defaultRun.stdout.includes('nacha.joinkeith.com'), false);
    assert.match(defaultRun.stdout, /NACHA-2026-001/);

    const strictRun = runCli(['--fail-on-warning', '--no-promo', warnFile]);
    assert.equal(strictRun.status, 1);

    const jsonNoPromo = runCli(['--format', 'json', '--no-promo', warnFile]);
    assert.equal(jsonNoPromo.status, 0);
    const parsed = JSON.parse(jsonNoPromo.stdout);
    assert.equal(parsed.resources, undefined);
  });
});

test('28. CLI fail-closed exit code 2 on unknown flags, bad format, or missing path', () => {
  withTempDir((dir) => {
    const filePath = path.join(dir, 'ok.ach');
    fs.writeFileSync(filePath, buildNachaFile(), 'ascii');

    const r1 = runCli(['--unknown-flag', filePath]);
    assert.equal(r1.status, 2);
    assert.match(r1.stderr, /Unknown option: --unknown-flag/);

    const r2 = runCli(['-z', filePath]);
    assert.equal(r2.status, 2);
    assert.match(r2.stderr, /Unknown option: -z/);

    const r3 = runCli(['--no-promo=true', filePath]);
    assert.equal(r3.status, 2);
    assert.match(r3.stderr, /does not take a value/);

    const r4 = runCli(['--format', 'xml', filePath]);
    assert.equal(r4.status, 2);
    assert.match(r4.stderr, /Invalid --format/);

    const r5 = runCli([]);
    assert.equal(r5.status, 2);

    const r6 = runCli([path.join(dir, 'does-not-exist.ach')]);
    assert.equal(r6.status, 2);
  });
});
