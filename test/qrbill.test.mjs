import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  lintQrBill,
  lintSpcPayload,
  lintJsonQrBill,
  validateQrrMod10,
  computeQrrCheckDigit,
  validateIso11649Rf,
  computeRfCheckDigits,
  classifySwissIban,
} from '../src/qrbill/rules-qrbill.mjs';
import { lintBuffer, formatReport } from '../src/qrbill/engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '../bin/qrbill-lint.mjs');

/**
 * Helper to generate a valid 21-char CH or LI IBAN for any 5-digit IID and 12-char account suffix.
 */
function buildSwissIban(country, iid5, account12 = '123000889012') {
  const bban = `${iid5}${account12}`;
  const rearranged = `${bban}${country}00`;
  let expanded = '';
  for (let i = 0; i < rearranged.length; i++) {
    const code = rearranged.charCodeAt(i);
    expanded += code >= 65 && code <= 90 ? String(code - 55) : rearranged[i];
  }
  const rem = BigInt(expanded) % 97n;
  const check = String(98n - rem).padStart(2, '0');
  return `${country}${check}${bban}`;
}

/**
 * Build a valid 31-line SPC 0200 payload with optional line overrides (1-based line numbers)
 * and optional extra lines (L32-L34+).
 */
function buildSpcLines(overrides = {}, extraLines = []) {
  const validQrr26 = '21000000000313947143000901';
  const validQrr = validQrr26 + computeQrrCheckDigit(validQrr26);
  const lines = [
    'SPC',                     // L1 QRType
    '0200',                    // L2 Version
    '1',                       // L3 Coding (UTF-8)
    'CH4431999123000889012',   // L4 Account (QR-IBAN, IID 31999)
    'S',                       // L5 Creditor Address Type
    'Helvetia Precision AG',   // L6 Creditor Name
    'Bahnhofstrasse',          // L7 Creditor Street
    '42',                      // L8 Creditor Building Number
    '8001',                    // L9 Creditor Postal Code
    'Zürich',                  // L10 Creditor Town
    'CH',                      // L11 Creditor Country
    '',                        // L12 Ultimate Creditor (reserved)
    '',                        // L13
    '',                        // L14
    '',                        // L15
    '',                        // L16
    '',                        // L17
    '',                        // L18
    '1949.75',                 // L19 Amount
    'CHF',                     // L20 Currency
    'S',                       // L21 Debtor Address Type
    'Claire Müller-Dufour',    // L22 Debtor Name
    'Rue du Rhône',            // L23 Debtor Street
    '18',                      // L24 Debtor Building Number
    '1204',                    // L25 Debtor Postal Code
    'Genève',                  // L26 Debtor Town
    'CH',                      // L27 Debtor Country
    'QRR',                     // L28 Reference Type
    validQrr,                  // L29 Reference (27 digits Mod-10)
    'Rechnung Nr. 2026-0412',  // L30 Unstructured Message
    'EPD',                     // L31 Trailer
    ...extraLines,
  ];
  for (const [lineNumStr, val] of Object.entries(overrides)) {
    const idx = Number(lineNumStr) - 1;
    lines[idx] = val;
  }
  return lines;
}

function runCli(args, cwd = process.cwd()) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    encoding: 'utf8',
  });
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrbill-lint-test-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// 1. Valid QR-IBAN + Type S + 27-digit Mod-10 QRR + CHF + EPD (LF, CRLF, trailing blanks, Swiss 4-lang chars)
test('valid QR-IBAN (IID 31999) + Type S + Mod-10 QRR + CHF passes with LF, CRLF, and trailing blank lines', () => {
  const lines = buildSpcLines({
    6: 'Alpen-Bäckerei & Café Sàrl €',
    30: 'ÄÖÜäöüßéèêàç Invoice #2026',
  });
  for (const payload of [
    lines.join('\n'),
    lines.join('\n') + '\n',
    lines.join('\r\n') + '\r\n\r\n',
  ]) {
    const { findings, meta } = lintSpcPayload(payload);
    assert.equal(findings.length, 0, `Expected 0 findings, got: ${JSON.stringify(findings)}`);
    assert.equal(meta.summary.isQrIban, true);
    assert.equal(meta.summary.iid, 31999);
    assert.equal(meta.summary.currency, 'CHF');
  }
});

// 2. Valid standard CH IBAN + Type S + ISO 11649 SCOR + EUR + Billing Info + Alternative Procedures
test('valid standard CH IBAN (IID 00762) + Type S + ISO 11649 SCOR + EUR + BillingInfo + AV passes', () => {
  const lines = buildSpcLines(
    {
      4: 'CH9300762011623852957',
      19: '420.00',
      20: 'EUR',
      28: 'SCOR',
      29: 'RF18539007547034',
      30: 'Order 7547034',
    },
    [
      '//S1/10/10201409/11/260512/20/1400.000-53',
      'Name AV1: UV;UltraPay005;12345',
      'Name AV2: XY;XYService;54321',
    ]
  );
  const { findings, meta } = lintSpcPayload(lines.join('\n') + '\n');
  assert.equal(findings.length, 0, `Unexpected findings: ${JSON.stringify(findings)}`);
  assert.equal(meta.lineCount, 34);
  assert.equal(meta.summary.isQrIban, false);
  assert.equal(meta.summary.iid, 762);
});

// 3. Valid Liechtenstein LI IBAN + Type S + NON + open amount + empty Debtor
test('valid LI IBAN + Type S + NON (empty reference) + open amount + empty Debtor passes', () => {
  const lines = buildSpcLines({
    4: 'LI21088100002324013AA',
    6: 'Alpin Treuhand Anstalt',
    7: 'Städtle',
    8: '12',
    9: '9490',
    10: 'Vaduz',
    11: 'LI',
    19: '',
    20: 'CHF',
    21: '',
    22: '',
    23: '',
    24: '',
    25: '',
    26: '',
    27: '',
    28: 'NON',
    29: '',
    30: 'Donation / Open Amount',
  });
  const { findings, meta } = lintSpcPayload(lines.join('\n'));
  assert.equal(findings.length, 0, `Unexpected findings: ${JSON.stringify(findings)}`);
  assert.equal(meta.summary.isQrIban, false);
  assert.equal(meta.summary.amount, '');
  assert.equal(meta.summary.debtorAddressType, null);
});

// 4. Valid JSON single object
test('valid JSON structured QR-bill single object passes', () => {
  const qrr26 = '00000000000000000000123456';
  const payload = JSON.stringify(
    {
      account: 'CH4431999123000889012',
      creditor: {
        addressType: 'S',
        name: 'JoinKeith Swiss Demo AG',
        street: 'Limmatquai',
        buildingNumber: '10',
        postalCode: '8001',
        town: 'Zürich',
        country: 'CH',
      },
      amount: '250.50',
      currency: 'CHF',
      debtor: {
        addressType: 'S',
        name: 'Bern Logistics GmbH',
        street: 'Marktgasse',
        buildingNumber: '5',
        postalCode: '3011',
        town: 'Bern',
        country: 'CH',
      },
      referenceType: 'QRR',
      reference: qrr26 + computeQrrCheckDigit(qrr26),
      message: 'Invoice Q2-2026',
      billingInfo: '//S1/10/202604/30/102673831',
    },
    null,
    2
  );
  const res = lintBuffer(payload, { filePath: 'invoice.json' });
  assert.equal(res.detector, 'swiss-qrbill-json');
  assert.equal(res.findings.length, 0, `Unexpected findings: ${JSON.stringify(res.findings)}`);
  assert.equal(res.meta.recordCount, 1);
});

// 5. Valid JSON array batch & error pinpointing in batch
test('valid JSON array batch passes and failing record in batch is pinpointed', () => {
  const rfBody = 'INV20260001';
  const validRf = `RF${computeRfCheckDigits(rfBody)}${rfBody}`;
  const validBatch = [
    {
      account: 'CH9300762011623852957',
      creditor: {
        addressType: 'S',
        name: 'Helvetia Tech AG',
        street: 'Talstrasse',
        buildingNumber: '1',
        postalCode: '8001',
        town: 'Zürich',
        country: 'CH',
      },
      amount: 120.5,
      currency: 'EUR',
      referenceType: 'SCOR',
      reference: validRf,
      message: 'Batch item 1',
    },
    {
      account: 'LI21088100002324013AA',
      creditor: {
        addressType: 'S',
        name: 'Vaduz Services AG',
        postalCode: '9490',
        town: 'Vaduz',
        country: 'LI',
      },
      currency: 'CHF',
      referenceType: 'NON',
      reference: '',
    },
  ];
  const passRes = lintJsonQrBill(JSON.stringify(validBatch, null, 2));
  assert.equal(passRes.findings.length, 0);
  assert.equal(passRes.meta.recordCount, 2);

  // Break record #2 with deprecated Type K
  const brokenBatch = structuredClone(validBatch);
  brokenBatch[1].creditor.addressType = 'K';
  const failRes = lintJsonQrBill(JSON.stringify(brokenBatch, null, 2));
  assert.ok(failRes.findings.some((f) => f.ruleId === 'QRB-ADDR-001' && f.message.includes('[record #2]')));
});

// 6. Type K deprecation on Creditor (QRB-ADDR-001)
test('Creditor Type K triggers QRB-ADDR-001 with SIX SPS v2.3/v2.4 cutover message at line 5', () => {
  const lines = buildSpcLines({
    5: 'K',
    7: 'Bahnhofstrasse 42',
    8: '8001 Zürich',
    9: '',
    10: '',
  });
  const { findings } = lintSpcPayload(lines.join('\n'));
  const hit = findings.find((f) => f.ruleId === 'QRB-ADDR-001');
  assert.ok(hit, 'Expected QRB-ADDR-001');
  assert.equal(hit.severity, 'error');
  assert.equal(hit.line, 5);
  assert.match(hit.message, /2025-11-21/);
  assert.match(hit.message, /Type "S"/);
});

// 7. Type K deprecation on Debtor (QRB-ADDR-001)
test('Debtor Type K triggers QRB-ADDR-001 at line 21', () => {
  const lines = buildSpcLines({
    21: 'K',
    23: 'Rue du Rhône 18',
    24: '1204 Genève',
    25: '',
    26: '',
  });
  const { findings } = lintSpcPayload(lines.join('\n'));
  const hit = findings.find((f) => f.ruleId === 'QRB-ADDR-001');
  assert.ok(hit, 'Expected QRB-ADDR-001 for Debtor Type K');
  assert.equal(hit.line, 21);
});

// 8. Invalid address type (neither K nor S) -> QRB-ADDR-002
test('unknown Address Type triggers QRB-ADDR-002', () => {
  const lines = buildSpcLines({ 5: 'X' });
  const { findings } = lintSpcPayload(lines.join('\n'));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-ADDR-002' && f.line === 5));
});

// 9. Type S missing PostalCode and Town -> QRB-ADDR-003
test('Type S missing PostalCode or Town triggers QRB-ADDR-003 at exact lines', () => {
  const lines = buildSpcLines({ 9: '', 10: '' });
  const { findings } = lintSpcPayload(lines.join('\n'));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-ADDR-003' && f.line === 9));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-ADDR-003' && f.line === 10));
});

// 10. Type S Name > 70 chars and invalid Country code -> QRB-ADDR-004
test('Type S Name > 70 chars and invalid Country code trigger QRB-ADDR-004', () => {
  const lines = buildSpcLines({
    6: 'A'.repeat(71),
    11: 'CHE',
  });
  const { findings } = lintSpcPayload(lines.join('\n'));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-ADDR-004' && f.line === 6));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-ADDR-004' && f.line === 11));
});

// 11. Type S BuildingNumber > 16, PostalCode > 16, Town > 35, Street > 70 -> QRB-ADDR-004
test('Type S field max-length overflows trigger QRB-ADDR-004 at each field line', () => {
  const lines = buildSpcLines({
    7: 'S'.repeat(71),
    8: '1'.repeat(17),
    9: '8'.repeat(17),
    10: 'T'.repeat(36),
  });
  const { findings } = lintSpcPayload(lines.join('\n'));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-ADDR-004' && f.line === 7));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-ADDR-004' && f.line === 8));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-ADDR-004' && f.line === 9));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-ADDR-004' && f.line === 10));
});

// 12. Ultimate Creditor (L12-L18) non-empty -> QRB-ADDR-005
test('populated Ultimate Creditor (L12-L18) triggers QRB-ADDR-005 at exact populated line', () => {
  const lines = buildSpcLines({ 13: 'Forbidden Ultimate Creditor Name' });
  const { findings } = lintSpcPayload(lines.join('\n'));
  const hit = findings.find((f) => f.ruleId === 'QRB-ADDR-005');
  assert.ok(hit, 'Expected QRB-ADDR-005');
  assert.equal(hit.line, 13);
});

// 13. Non-CH/LI IBAN (DE) -> QRB-IBAN-001
test('German IBAN DE89370400440532013000 is rejected with QRB-IBAN-001', () => {
  const lines = buildSpcLines({
    4: 'DE89370400440532013000',
    28: 'NON',
    29: '',
  });
  const { findings } = lintSpcPayload(lines.join('\n'));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-IBAN-001' && f.line === 4));
});

// 14. CH IBAN MOD-97 tampered 1 digit -> QRB-IBAN-002
test('tampered CH IBAN fails MOD-97 with QRB-IBAN-002', () => {
  const lines = buildSpcLines({
    4: 'CH4431999123000889013', // last digit changed 2 -> 3
  });
  const { findings } = lintSpcPayload(lines.join('\n'));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-IBAN-002' && f.line === 4));
});

// 15. CH IBAN non-numeric IID -> QRB-IBAN-003
test('CH IBAN with non-numeric IID triggers QRB-IBAN-003', () => {
  const iban = buildSwissIban('CH', '30A00', '123000889012');
  const cls = classifySwissIban(iban);
  assert.equal(cls.valid, false);
  assert.equal(cls.ruleId, 'QRB-IBAN-003');
  const lines = buildSpcLines({ 4: iban });
  const { findings } = lintSpcPayload(lines.join('\n'));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-IBAN-003' && f.line === 4));
});

// 16. QR-IID boundary tests: 29999, 30000, 31999, 32000
test('QR-IID exact boundaries 29999 (regular), 30000 (QR), 31999 (QR), 32000 (regular)', () => {
  const cases = [
    { iid: '29999', expectedQr: false },
    { iid: '30000', expectedQr: true },
    { iid: '31999', expectedQr: true },
    { iid: '32000', expectedQr: false },
  ];
  for (const { iid, expectedQr } of cases) {
    const iban = buildSwissIban('CH', iid);
    const info = classifySwissIban(iban);
    assert.equal(info.valid, true, `IBAN ${iban} should pass MOD-97`);
    assert.equal(info.iid, Number(iid));
    assert.equal(info.isQrIban, expectedQr, `IID ${iid} isQrIban mismatch`);

    const spcWithQrr = buildSpcLines({ 4: iban }).join('\n');
    const qrrRes = lintSpcPayload(spcWithQrr);
    if (expectedQr) {
      assert.equal(qrrRes.findings.length, 0, `IID ${iid} with QRR must pass`);
    } else {
      assert.ok(
        qrrRes.findings.some((f) => f.ruleId === 'QRB-REF-002'),
        `IID ${iid} with QRR must trigger QRB-REF-002`
      );
    }
  }
});

// 17. QR-IBAN paired with SCOR -> QRB-REF-001
test('QR-IBAN paired with SCOR reference type triggers QRB-REF-001', () => {
  const lines = buildSpcLines({
    28: 'SCOR',
    29: 'RF18539007547034',
  });
  const { findings } = lintSpcPayload(lines.join('\n'));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-REF-001' && f.line === 28));
});

// 18. QR-IBAN paired with NON -> QRB-REF-001
test('QR-IBAN paired with NON reference type triggers QRB-REF-001', () => {
  const lines = buildSpcLines({
    28: 'NON',
    29: '',
  });
  const { findings } = lintSpcPayload(lines.join('\n'));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-REF-001' && f.line === 28));
});

// 19. Regular IBAN paired with QRR -> QRB-REF-002
test('regular CH IBAN paired with QRR triggers QRB-REF-002', () => {
  const lines = buildSpcLines({
    4: 'CH9300762011623852957',
  });
  const { findings } = lintSpcPayload(lines.join('\n'));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-REF-002' && f.line === 28));
});

// 20. 27-digit QRR Mod-10 Recursive tamper detection at every single digit position
test('27-digit QRR Mod-10 Recursive detects single-digit tampering at any position', () => {
  const base26 = '21000000000313947143000901';
  const check = computeQrrCheckDigit(base26);
  assert.equal(check, '7'); // Official SIX vector 210000000003139471430009017
  const validQrr = base26 + check;
  assert.equal(validateQrrMod10(validQrr).valid, true);

  for (let pos = 0; pos < 27; pos++) {
    const flippedDigit = String((Number(validQrr[pos]) + 1) % 10);
    const tampered = validQrr.slice(0, pos) + flippedDigit + validQrr.slice(pos + 1);
    const checkRes = validateQrrMod10(tampered);
    assert.equal(checkRes.valid, false, `Tampering QRR at index ${pos} must fail Mod-10`);
  }

  const lines = buildSpcLines({ 29: base26 + '8' });
  const { findings } = lintSpcPayload(lines.join('\n'));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-REF-003' && f.line === 29));
});

// 21. QRR 26 digits or non-digit characters -> QRB-REF-003
test('QRR with 26 digits or letters triggers QRB-REF-003', () => {
  for (const badRef of ['21000000000313947143000901', '21000000000313947143000901A', '']) {
    assert.equal(validateQrrMod10(badRef).valid, false);
    const lines = buildSpcLines({ 29: badRef });
    const { findings } = lintSpcPayload(lines.join('\n'));
    assert.ok(findings.some((f) => f.ruleId === 'QRB-REF-003' && f.line === 29));
  }
});

// 22. ISO 11649 RF SCOR validation & tamper detection -> QRB-REF-004
test('ISO 11649 RF SCOR validates generated refs and rejects tampered check digits', () => {
  assert.equal(computeRfCheckDigits('539007547034'), '18');
  assert.equal(validateIso11649Rf('RF18539007547034').valid, true);
  assert.equal(validateIso11649Rf('RF19539007547034').valid, false);
  assert.equal(validateIso11649Rf('RF00539007547034').valid, false);
  assert.equal(validateIso11649Rf('AB18539007547034').valid, false);

  const lines = buildSpcLines({
    4: 'CH9300762011623852957',
    28: 'SCOR',
    29: 'RF19539007547034',
  });
  const { findings } = lintSpcPayload(lines.join('\n'));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-REF-004' && f.line === 29));
});

// 23. NON with non-empty reference -> QRB-REF-005; unknown refType -> QRB-REF-001
test('NON reference type with non-empty reference triggers QRB-REF-005 and unknown refType triggers QRB-REF-001', () => {
  const nonLines = buildSpcLines({
    4: 'CH9300762011623852957',
    28: 'NON',
    29: 'SHOULD-BE-EMPTY',
  });
  const nonRes = lintSpcPayload(nonLines.join('\n'));
  assert.ok(nonRes.findings.some((f) => f.ruleId === 'QRB-REF-005' && f.line === 29));

  const badTypeLines = buildSpcLines({ 28: 'INVALID' });
  const badTypeRes = lintSpcPayload(badTypeLines.join('\n'));
  assert.ok(badTypeRes.findings.some((f) => f.ruleId === 'QRB-REF-001' && f.line === 28));
});

// 24. Amount format & range enforcement -> QRB-AMT-001
test('Amount format rejects leading zeros, negative, thousands comma, overflow, 1 decimal, and 0.00', () => {
  const invalidAmounts = ['0010.00', '-10.00', '1,000.00', '1000000000.00', '10.5', '0.00', 'abc'];
  for (const amt of invalidAmounts) {
    const lines = buildSpcLines({ 19: amt });
    const { findings } = lintSpcPayload(lines.join('\n'));
    assert.ok(
      findings.some((f) => f.ruleId === 'QRB-AMT-001' && f.line === 19),
      `Expected QRB-AMT-001 for amount "${amt}"`
    );
  }

  for (const validAmt of ['0.01', '999999999.99', '']) {
    const lines = buildSpcLines({ 19: validAmt });
    const { findings } = lintSpcPayload(lines.join('\n'));
    assert.equal(findings.length, 0, `Expected amount "${validAmt}" to pass`);
  }
});

// 25. Currency enforcement -> QRB-CCY-001
test('non-CHF/EUR currency (USD, lowercase chf) triggers QRB-CCY-001 at line 20', () => {
  for (const ccy of ['USD', 'GBP', 'chf', '']) {
    const lines = buildSpcLines({ 20: ccy });
    const { findings } = lintSpcPayload(lines.join('\n'));
    assert.ok(findings.some((f) => f.ruleId === 'QRB-CCY-001' && f.line === 20));
  }
});

// 26. Header validation -> QRB-HDR-001..003
test('invalid SPC headers trigger QRB-HDR-001, QRB-HDR-002, and QRB-HDR-003 at lines 1-3', () => {
  const lines = buildSpcLines({ 1: 'BAD', 2: '0100', 3: '2' });
  const { findings } = lintSpcPayload(lines.join('\n'));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-HDR-001' && f.line === 1));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-HDR-002' && f.line === 2));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-HDR-003' && f.line === 3));
});

// 27. Trailer non-EPD -> QRB-TRL-001
test('Trailer other than EPD triggers QRB-TRL-001 at line 31', () => {
  const lines = buildSpcLines({ 31: 'END' });
  const { findings } = lintSpcPayload(lines.join('\n'));
  assert.ok(findings.some((f) => f.ruleId === 'QRB-TRL-001' && f.line === 31));
});

// 28. Additional info: combined length > 140, missing // prefix, AV > 100 -> QRB-ADD-001 & QRB-ADD-002
test('combined L30+L32 > 140, bad BillingInfo prefix, and AV > 100 trigger QRB-ADD-001/002', () => {
  const combinedLines = buildSpcLines(
    { 30: 'M'.repeat(90) },
    ['//S1/' + 'X'.repeat(46)] // 90 + 51 = 141 > 140
  );
  const combinedRes = lintSpcPayload(combinedLines.join('\n'));
  assert.ok(combinedRes.findings.some((f) => f.ruleId === 'QRB-ADD-001' && f.line === 32));

  const badPrefixLines = buildSpcLines({}, ['S1/missing-slashes']);
  const badPrefixRes = lintSpcPayload(badPrefixLines.join('\n'));
  assert.ok(badPrefixRes.findings.some((f) => f.ruleId === 'QRB-ADD-001' && f.line === 32));

  const longAvLines = buildSpcLines({}, ['', 'A'.repeat(101), 'B'.repeat(101)]);
  const longAvRes = lintSpcPayload(longAvLines.join('\n'));
  assert.ok(longAvRes.findings.some((f) => f.ruleId === 'QRB-ADD-002' && f.line === 33));
  assert.ok(longAvRes.findings.some((f) => f.ruleId === 'QRB-ADD-002' && f.line === 34));
});

// 29. Structure errors: < 31 lines, > 34 lines, empty input, malformed JSON -> QRB-STRUCT-001
test('line count < 31, > 34, empty payload, and broken JSON trigger QRB-STRUCT-001', () => {
  const tooShort = buildSpcLines().slice(0, 30).join('\n') + '\n';
  assert.ok(lintSpcPayload(tooShort).findings.some((f) => f.ruleId === 'QRB-STRUCT-001'));

  const tooLong = buildSpcLines({}, ['//S1/10/1', 'AV1', 'AV2', 'AV3-EXTRA']).join('\n');
  assert.ok(lintSpcPayload(tooLong).findings.some((f) => f.ruleId === 'QRB-STRUCT-001' && f.line === 35));

  assert.ok(lintSpcPayload('   \n').findings.some((f) => f.ruleId === 'QRB-STRUCT-001'));
  assert.ok(lintQrBill('{ bad json', { filePath: 'broken.json' }).findings.some((f) => f.ruleId === 'QRB-STRUCT-001'));
});

// 30. SIX SPS v2.4 character set validation -> QRB-CHAR-001
test('emoji and C0 control characters trigger QRB-CHAR-001 with exact line and column', () => {
  const emojiLines = buildSpcLines({ 30: 'Invoice 🚀 ready' });
  const emojiRes = lintSpcPayload(emojiLines.join('\n'));
  const emojiHit = emojiRes.findings.find((f) => f.ruleId === 'QRB-CHAR-001');
  assert.ok(emojiHit, 'Expected QRB-CHAR-001 for emoji');
  assert.equal(emojiHit.line, 30);
  assert.equal(emojiHit.column, 9);

  const ctrlLines = buildSpcLines({ 6: 'Acme\x07Corp' });
  const ctrlRes = lintSpcPayload(ctrlLines.join('\n'));
  const ctrlHit = ctrlRes.findings.find((f) => f.ruleId === 'QRB-CHAR-001');
  assert.ok(ctrlHit, 'Expected QRB-CHAR-001 for C0 control char');
  assert.equal(ctrlHit.line, 6);
  assert.equal(ctrlHit.column, 5);
});

// 31. CLI --format text|json|sarif|markdown, SARIF 2.1.0 structure, promo & --no-promo, -o output
test('CLI formats text, json, sarif (2.1.0 with exact startLine), markdown, promo URL & --no-promo', () => {
  withTempDir((dir) => {
    const spcPath = path.join(dir, 'type-k.spc');
    const spcContent = buildSpcLines({
      5: 'K',
      7: 'Bahnhofstrasse 42',
      8: '8001 Zürich',
      9: '',
      10: '',
    }).join('\n');
    fs.writeFileSync(spcPath, spcContent, 'utf8');

    // Text with promo
    const textRun = runCli(['--format', 'text', spcPath], dir);
    assert.equal(textRun.status, 1);
    assert.match(textRun.stdout, /QRB-ADDR-001/);
    assert.match(textRun.stdout, /https:\/\/qrbill\.joinkeith\.com\//);

    // Text with --no-promo
    const noPromoRun = runCli(['--format', 'text', '--no-promo', spcPath], dir);
    assert.equal(noPromoRun.status, 1);
    assert.ok(!noPromoRun.stdout.includes('qrbill.joinkeith.com'), 'Promo URL should be suppressed with --no-promo');

    // JSON with promo vs --no-promo
    const jsonRun = runCli(['--format', 'json', spcPath], dir);
    assert.equal(jsonRun.status, 1);
    const jsonObj = JSON.parse(jsonRun.stdout);
    assert.equal(jsonObj.tool, 'qrbill-lint');
    assert.equal(jsonObj.summary.passed, false);
    assert.equal(jsonObj.resources.webWorkbench, 'https://qrbill.joinkeith.com/');

    const jsonNoPromo = JSON.parse(runCli(['--format', 'json', '--no-promo', spcPath], dir).stdout);
    assert.equal(jsonNoPromo.resources, undefined);

    // SARIF 2.1.0 validation + -o output file
    const sarifOut = path.join(dir, 'reports', 'qrbill.sarif');
    const sarifRun = runCli(['--format', 'sarif', '-o', sarifOut, spcPath], dir);
    assert.equal(sarifRun.status, 1);
    assert.equal(sarifRun.stdout, '');
    const sarif = JSON.parse(fs.readFileSync(sarifOut, 'utf8'));
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.$schema, 'https://json.schemastore.org/sarif-2.1.0.json');
    assert.equal(sarif.runs[0].tool.driver.name, 'qrbill-lint');
    assert.equal(sarif.runs[0].tool.driver.informationUri, 'https://qrbill.joinkeith.com/');
    assert.equal(sarif.runs[0].properties.webWorkbench, 'https://qrbill.joinkeith.com/');
    const addrResult = sarif.runs[0].results.find((r) => r.ruleId === 'QRB-ADDR-001');
    assert.ok(addrResult, 'SARIF must include QRB-ADDR-001 result');
    assert.equal(addrResult.locations[0].physicalLocation.region.startLine, 5);

    // Markdown
    const mdRun = runCli(['--format', 'markdown', spcPath], dir);
    assert.equal(mdRun.status, 1);
    assert.match(mdRun.stdout, /## qrbill-lint \(FAIL\)/);
    assert.match(mdRun.stdout, /https:\/\/qrbill\.joinkeith\.com\//);
  });
});

// 32. CLI strict unknown option allowlist (fail-closed exit code 2)
test('CLI strictly rejects unknown options with exit code 2 and mentions option + --help on stderr', () => {
  withTempDir((dir) => {
    const validFile = path.join(dir, 'valid.spc');
    fs.writeFileSync(validFile, buildSpcLines().join('\n'), 'utf8');

    const badInvocations = [
      { args: ['--badflag', validFile], expectedToken: '--badflag' },
      { args: ['--foo=bar', validFile], expectedToken: '--foo' },
      { args: ['-x', validFile], expectedToken: '-x' },
      { args: ['-bad', validFile], expectedToken: '-bad' },
      { args: ['--no-promo=1', validFile], expectedToken: '--no-promo' },
    ];

    for (const { args, expectedToken } of badInvocations) {
      const res = runCli(args, dir);
      assert.equal(res.status, 2, `Expected exit 2 for ${args.join(' ')}, got ${res.status}`);
      assert.ok(
        res.stderr.includes(expectedToken),
        `Expected stderr to contain "${expectedToken}", got: ${res.stderr}`
      );
      assert.ok(res.stderr.includes('--help'), `Expected stderr to suggest --help, got: ${res.stderr}`);
    }
  });
});

// 33. CLI exit codes (0 valid, 2 usage/missing/bad format, --help, --version, directory scan)
test('CLI exit codes, --help, --version, directory scan, and formatReport error guard', () => {
  withTempDir((dir) => {
    fs.writeFileSync(path.join(dir, 'ok.spc'), buildSpcLines().join('\n'), 'utf8');
    fs.writeFileSync(
      path.join(dir, 'ok.json'),
      JSON.stringify({
        account: 'LI21088100002324013AA',
        creditor: {
          addressType: 'S',
          name: 'Vaduz Demo AG',
          postalCode: '9490',
          town: 'Vaduz',
          country: 'LI',
        },
        currency: 'CHF',
        referenceType: 'NON',
        reference: '',
      }),
      'utf8'
    );

    const dirRun = runCli(['--format', 'json', dir], dir);
    assert.equal(dirRun.status, 0);
    const parsed = JSON.parse(dirRun.stdout);
    assert.equal(parsed.summary.filesScanned, 2);
    assert.equal(parsed.summary.passed, true);

    assert.equal(runCli(['--help']).status, 0);
    assert.equal(runCli(['-v']).status, 0);
    assert.equal(runCli([]).status, 2);
    assert.equal(runCli(['--format', 'xml', path.join(dir, 'ok.spc')]).status, 2);
    assert.equal(runCli([path.join(dir, 'does-not-exist.spc')]).status, 2);

    assert.throws(() => formatReport([], { format: 'unsupported' }), /Unsupported format/);
  });
});
