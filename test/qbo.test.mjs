import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  lintBuffer,
  lintFile,
  formatReport,
  summarizeResults,
  MAX_FIX_PREVIEW_LINES,
} from '../src/qbo/engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '../bin/qbo-ofxlint.mjs');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qbo-ofxlint-test-'));
after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function writeTmp(name, content) {
  const fullPath = path.join(tmpDir, name);
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  fs.writeFileSync(fullPath, buf);
  return fullPath;
}

function runCli(args) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: 'utf8',
  });
}

function validChaseQbo(overrides = {}) {
  const bidLine = overrides.bidLine !== undefined ? overrides.bidLine : '<INTU.BID>2430';
  const curdef = overrides.curdef ?? 'USD';
  const dtStart = overrides.dtStart ?? '20261201';
  const dtEnd = overrides.dtEnd ?? '20261231';
  const ledgerAmt = overrides.ledgerAmt ?? '1150.25';
  const transactions =
    overrides.transactions ??
    `<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20261205
<TRNAMT>250.00
<FITID>202612050001
<NAME>ACME PAYROLL
<MEMO>Direct deposit
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261212
<TRNAMT>-99.75
<FITID>202612120002
<NAME>AT&amp;T WIRELESS
<MEMO>Monthly phone plan
</STMTTRN>`;

  return `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<SIGNONMSGSRSV1>
<SONRS>
<STATUS>
<CODE>0
<SEVERITY>INFO
</STATUS>
<DTSERVER>20261231120000
<LANGUAGE>ENG
<FI>
<ORG>B1
<FID>10898
</FI>
${bidLine}
</SONRS>
</SIGNONMSGSRSV1>
<BANKMSGSRSV1>
<STMTTRNRS>
<TRNUID>1
<STATUS>
<CODE>0
<SEVERITY>INFO
</STATUS>
<STMTRS>
<CURDEF>${curdef}
<BANKACCTFROM>
<BANKID>021000021
<ACCTID>000012345678
<ACCTTYPE>CHECKING
</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>${dtStart}
<DTEND>${dtEnd}
${transactions}
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>${ledgerAmt}
<DTASOF>20261231120000
</LEDGERBAL>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>
`;
}

function validOfx2Xml() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>
<OFX>
  <SIGNONMSGSRSV1>
    <SONRS>
      <STATUS>
        <CODE>0</CODE>
        <SEVERITY>INFO</SEVERITY>
      </STATUS>
      <DTSERVER>20261231180000.000[-5:EST]</DTSERVER>
      <LANGUAGE>ENG</LANGUAGE>
      <FI>
        <ORG>Mercury</ORG>
        <FID>53057</FID>
      </FI>
      <INTU.BID>53057</INTU.BID>
    </SONRS>
  </SIGNONMSGSRSV1>
  <BANKMSGSRSV1>
    <STMTTRNRS>
      <TRNUID>1001</TRNUID>
      <STATUS>
        <CODE>0</CODE>
        <SEVERITY>INFO</SEVERITY>
      </STATUS>
      <STMTRS>
        <CURDEF>USD</CURDEF>
        <BANKACCTFROM>
          <BANKID>084106768</BANKID>
          <ACCTID>9876543210</ACCTID>
          <ACCTTYPE>CHECKING</ACCTTYPE>
        </BANKACCTFROM>
        <BANKTRANLIST>
          <DTSTART>20261201000000</DTSTART>
          <DTEND>20261231235959</DTEND>
          <STMTTRN>
            <TRNTYPE>CREDIT</TRNTYPE>
            <DTPOSTED>20261202</DTPOSTED>
            <TRNAMT>500.00</TRNAMT>
            <FITID>TXN-XML-001</FITID>
            <NAME>Stripe Payout</NAME>
            <MEMO>December settlement</MEMO>
          </STMTTRN>
          <STMTTRN>
            <TRNTYPE>FEE</TRNTYPE>
            <DTPOSTED>20261215</DTPOSTED>
            <TRNAMT>-12.50</TRNAMT>
            <FITID>TXN-XML-002</FITID>
            <NAME>Wire Fee</NAME>
            <MEMO>Outgoing wire</MEMO>
          </STMTTRN>
        </BANKTRANLIST>
        <LEDGERBAL>
          <BALAMT>1487.50</BALAMT>
          <DTASOF>20261231</DTASOF>
        </LEDGERBAL>
      </STMTRS>
    </STMTTRNRS>
  </BANKMSGSRSV1>
</OFX>
`;
}

describe('qbo-ofxlint: OFX 1.x (SGML) & OFX 2.x (XML) engine', () => {
  it('1. passes valid Chase QBO 1.x (SGML) with exact implied opening balance', () => {
    const res = lintBuffer(Buffer.from(validChaseQbo(), 'utf8'), {
      filePath: 'valid-chase.qbo',
      opening: '1000.00',
    });
    assert.equal(res.detector, 'qbo-sgml');
    assert.equal(res.findings.length, 0);
    assert.equal(res.meta.bankName, 'JPMorgan Chase');
    assert.equal(res.meta.netTransactions, '150.25');
    assert.equal(res.meta.ledgerBalance, '1150.25');
    assert.equal(res.meta.impliedOpeningBalance, '1000.00');
  });

  it('2. passes valid OFX 2.x (XML) with Mercury BID and exact reconciliation', () => {
    const res = lintBuffer(Buffer.from(validOfx2Xml(), 'utf8'), {
      filePath: 'valid-mercury.ofx',
      opening: '1000.00',
    });
    assert.equal(res.detector, 'ofx-xml');
    assert.equal(res.findings.length, 0);
    assert.equal(res.meta.ofxVersion, '2.x');
    assert.equal(res.meta.bankName, 'Mercury');
    assert.equal(res.meta.netTransactions, '487.50');
    assert.equal(res.meta.impliedOpeningBalance, '1000.00');
  });

  it('3. catches bare ampersands (QBO-OL222-AMP) like AT&T and Smith & Co while allowing &amp;', () => {
    const qbo = validChaseQbo({
      transactions: `<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261210
<TRNAMT>-45.00
<FITID>FIT-AMP-1
<NAME>AT&T Mobility
<MEMO>Smith & Co - Barnes & Noble &amp; Books
</STMTTRN>`,
      ledgerAmt: '955.00',
    });
    const res = lintBuffer(Buffer.from(qbo, 'utf8'), { filePath: 'amp.qbo' });
    const ampFindings = res.findings.filter((f) => f.ruleId === 'QBO-OL222-AMP');
    assert.equal(ampFindings.length, 3);
    assert.ok(ampFindings.every((f) => f.severity === 'error'));
    assert.ok(ampFindings.some((f) => f.message.includes('AT&T Mobility')));
  });

  it('4. detects raw Windows-1252 / invalid UTF-8 bytes with exact line & offset (QBO-OL222-UTF8)', () => {
    const base = validChaseQbo({
      transactions: `<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261210
<TRNAMT>-19.99
<FITID>FIT-UTF8-1
<NAME>Joe__APOS__s Cafe
<MEMO>Euro __EUR__ price
</STMTTRN>`,
      ledgerAmt: '980.01',
    });
    const rawBuf = Buffer.concat([
      Buffer.from(base.split('__APOS__')[0], 'utf8'),
      Buffer.from([0x92]), // Windows-1252 right single quote
      Buffer.from(base.split('__APOS__')[1].split('__EUR__')[0], 'utf8'),
      Buffer.from([0x80]), // Windows-1252 euro sign
      Buffer.from(base.split('__EUR__')[1], 'utf8'),
    ]);

    const res = lintBuffer(rawBuf, { filePath: 'bad-utf8.qbo' });
    const utf8Errors = res.findings.filter((f) => f.ruleId === 'QBO-OL222-UTF8');
    assert.equal(utf8Errors.length, 2);
    assert.ok(utf8Errors[0].message.includes('0x92'));
    assert.ok(utf8Errors[1].message.includes('0x80'));
    assert.ok(utf8Errors[0].line > 1);
    assert.ok(utf8Errors[1].line === utf8Errors[0].line + 1);
  });

  it('5. detects illegal C0 control characters 0x00, 0x07, 0x1B (QBO-OL222-CTRL)', () => {
    const qbo = validChaseQbo({
      transactions: `<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261210
<TRNAMT>-10.00
<FITID>FIT-CTRL-1
<NAME>Bad\x00Name\x07Here
<MEMO>Escape\x1BSeq
</STMTTRN>`,
      ledgerAmt: '990.00',
    });
    const res = lintBuffer(Buffer.from(qbo, 'binary'), { filePath: 'ctrl.qbo' });
    const ctrlErrors = res.findings.filter((f) => f.ruleId === 'QBO-OL222-CTRL');
    assert.equal(ctrlErrors.length, 3);
    assert.ok(ctrlErrors.some((f) => f.message.includes('0x00')));
    assert.ok(ctrlErrors.some((f) => f.message.includes('0x07')));
    assert.ok(ctrlErrors.some((f) => f.message.includes('0x1B')));
  });

  it('6. detects unescaped < or > in field values and >32 char NAME / >255 char MEMO (QBO-OL222-CHAR)', () => {
    const longName = 'SUPER LONG MERCHANT DESCRIPTION OVER THIRTY TWO CHARS';
    const longMemo = 'M'.repeat(260);
    const qbo = validChaseQbo({
      transactions: `<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261210
<TRNAMT>-25.00
<FITID>FIT-CHAR-1
<NAME>${longName}
<MEMO>Price < 50 > 20 ${longMemo}
</STMTTRN>`,
      ledgerAmt: '975.00',
    });
    const res = lintBuffer(Buffer.from(qbo, 'utf8'), { filePath: 'chars.qbo' });
    const charErrors = res.findings.filter((f) => f.ruleId === 'QBO-OL222-CHAR' && f.severity === 'error');
    const charWarnings = res.findings.filter((f) => f.ruleId === 'QBO-OL222-CHAR' && f.severity === 'warning');
    assert.ok(charErrors.length >= 1, 'should flag unescaped < or > as error');
    assert.equal(charWarnings.length, 2, 'should warn on >32 NAME and >255 MEMO');
  });

  it('7. flags missing <INTU.BID> as QBO-BID-001 error on .qbo', () => {
    const qbo = validChaseQbo({ bidLine: '' });
    const res = lintBuffer(Buffer.from(qbo, 'utf8'), { filePath: 'missing-bid.qbo' });
    const bidErr = res.findings.find((f) => f.ruleId === 'QBO-BID-001');
    assert.ok(bidErr);
    assert.equal(bidErr.severity, 'error');
  });

  it('8. rejects invalid and placeholder <INTU.BID> values (QBO-BID-002)', () => {
    for (const badBid of ['0', '0000', '99999', '12345', 'CHASE2430']) {
      const qbo = validChaseQbo({ bidLine: `<INTU.BID>${badBid}` });
      const res = lintBuffer(Buffer.from(qbo, 'utf8'), { filePath: 'bad-bid.qbo' });
      const bidErr = res.findings.find((f) => f.ruleId === 'QBO-BID-002');
      assert.ok(bidErr, `expected QBO-BID-002 for BID "${badBid}"`);
      assert.equal(bidErr.severity, 'error');
    }
  });

  it('9. catches invalid OFX dates (2026-12-01, 12/31/2026, 20260230) and out-of-range dates', () => {
    const qbo = validChaseQbo({
      dtStart: '20261201',
      dtEnd: '20261231',
      transactions: `<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>2026-12-01
<TRNAMT>-10.00
<FITID>D1
<NAME>ISO Dash Date
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>12/31/2026
<TRNAMT>-10.00
<FITID>D2
<NAME>US Slash Date
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260230
<TRNAMT>-10.00
<FITID>D3
<NAME>Impossible Feb 30
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261115
<TRNAMT>-10.00
<FITID>D4
<NAME>Before Statement Window
</STMTTRN>`,
      ledgerAmt: '960.00',
    });
    const res = lintBuffer(Buffer.from(qbo, 'utf8'), { filePath: 'dates.qbo' });
    const dateErrors = res.findings.filter((f) => f.ruleId === 'QBO-DATE-001');
    const dateWarns = res.findings.filter((f) => f.ruleId === 'QBO-DATE-002');
    assert.equal(dateErrors.length, 3);
    assert.equal(dateWarns.length, 1);
    assert.equal(dateWarns[0].severity, 'warning');
  });

  it('10. detects DEBIT positive and CREDIT negative sign inversions (QBO-SIGN-001)', () => {
    const qbo = validChaseQbo({
      transactions: `<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261205
<TRNAMT>45.50
<FITID>SIGN-1
<NAME>Positive Debit
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20261206
<TRNAMT>-200.00
<FITID>SIGN-2
<NAME>Negative Credit
</STMTTRN>`,
      ledgerAmt: '845.50',
    });
    const res = lintBuffer(Buffer.from(qbo, 'utf8'), { filePath: 'signs.qbo' });
    const signErrors = res.findings.filter((f) => f.ruleId === 'QBO-SIGN-001' && f.severity === 'error');
    assert.equal(signErrors.length, 2);
    assert.ok(signErrors[0].hint.includes('-45.50'));
    assert.ok(signErrors[1].hint.includes('200.00'));
  });

  it('11. catches missing <FITID> and duplicate <FITID> in the same QBO file (QBO-FITID-001)', () => {
    const qbo = validChaseQbo({
      transactions: `<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261205
<TRNAMT>-10.00
<FITID>DUP-001
<NAME>Coffee Shop
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261206
<TRNAMT>-10.00
<FITID>DUP-001
<NAME>Duplicate FITID Row
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261207
<TRNAMT>-5.00
<NAME>Missing FITID Row
</STMTTRN>`,
      ledgerAmt: '975.00',
    });
    const res = lintBuffer(Buffer.from(qbo, 'utf8'), { filePath: 'fitid.qbo' });
    const fitidErrors = res.findings.filter((f) => f.ruleId === 'QBO-FITID-001');
    assert.equal(fitidErrors.length, 2);
    assert.ok(fitidErrors.some((f) => f.message.includes('Duplicate <FITID> "DUP-001"')));
    assert.ok(fitidErrors.some((f) => f.message.includes('missing <FITID>')));
  });

  it('12. detects exact BigInt Opening + Net != Closing mismatches ($0.01 vs $0.02 precision, QBO-BAL-001)', () => {
    // Classic IEEE-754 trap: 0.1 + 0.2 = 0.30000000000000004
    const qboExact = validChaseQbo({
      transactions: `<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20261201
<TRNAMT>0.10
<FITID>DEC-1
<NAME>Micro Deposit 1
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20261202
<TRNAMT>0.20
<FITID>DEC-2
<NAME>Micro Deposit 2
</STMTTRN>`,
      ledgerAmt: '100.30',
    });
    const exactOk = lintBuffer(Buffer.from(qboExact, 'utf8'), {
      filePath: 'exact.qbo',
      opening: '100.00',
    });
    assert.equal(exactOk.findings.length, 0);

    // Off by exactly $0.01
    const qboOff1 = validChaseQbo({
      transactions: `<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20261201
<TRNAMT>0.10
<FITID>DEC-1
<NAME>Micro Deposit 1
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20261202
<TRNAMT>0.20
<FITID>DEC-2
<NAME>Micro Deposit 2
</STMTTRN>`,
      ledgerAmt: '100.31',
    });
    const off1 = lintBuffer(Buffer.from(qboOff1, 'utf8'), {
      filePath: 'off-1c.qbo',
      opening: '100.00',
    });
    const balErr1 = off1.findings.find((f) => f.ruleId === 'QBO-BAL-001');
    assert.ok(balErr1, 'must catch $0.01 balance discrepancy');
    assert.ok(balErr1.message.includes('+$0.01'));
    assert.equal(off1.meta.balanceDelta, '0.01');

    // Off by exactly $0.02
    const qboOff2 = validChaseQbo({
      transactions: `<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20261201
<TRNAMT>0.10
<FITID>DEC-1
<NAME>Micro Deposit 1
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20261202
<TRNAMT>0.20
<FITID>DEC-2
<NAME>Micro Deposit 2
</STMTTRN>`,
      ledgerAmt: '100.32',
    });
    const off2 = lintBuffer(Buffer.from(qboOff2, 'utf8'), {
      filePath: 'off-2c.qbo',
      opening: '100.00',
    });
    const balErr2 = off2.findings.find((f) => f.ruleId === 'QBO-BAL-001');
    assert.ok(balErr2, 'must catch $0.02 balance discrepancy');
    assert.ok(balErr2.message.includes('+$0.02'));
    assert.equal(off2.meta.balanceDelta, '0.02');
  });

  it('13. catches malformed LEDGERBAL and invalid ISO-4217 currency code', () => {
    const qbo = validChaseQbo({
      curdef: 'USDOLLAR',
      ledgerAmt: 'N/A',
    });
    const res = lintBuffer(Buffer.from(qbo, 'utf8'), { filePath: 'bad-bal.qbo' });
    assert.ok(res.findings.some((f) => f.ruleId === 'QBO-CUR-001' && f.severity === 'error'));
    assert.ok(res.findings.some((f) => f.ruleId === 'QBO-BAL-002' && f.severity === 'error'));
  });
});

describe('qbo-ofxlint: Bank CSV diagnostic engine', () => {
  it('14. passes valid ascending Bank CSV with exact running balance', () => {
    const csv = [
      'Posted Date,Description,Amount,Running Balance',
      '2026-12-01,Opening Payroll,1000.00,1000.00',
      '2026-12-02,Coffee Roasters,-4.75,995.25',
      '2026-12-05,Cloud Hosting,-125.25,870.00',
    ].join('\n');
    const res = lintBuffer(Buffer.from(csv, 'utf8'), {
      filePath: 'asc.csv',
      opening: '0.00',
    });
    assert.equal(res.detector, 'bank-csv');
    assert.equal(res.findings.length, 0);
    assert.equal(res.meta.direction, 'ascending');
    assert.equal(res.meta.closingBalance, '870.00');
  });

  it('15. passes valid descending (newest-first Chase/Amex style) Bank CSV', () => {
    const csv = [
      'Posting Date,Description,Amount,Balance',
      '12/10/2026,Software Subscription,-49.99,1450.01',
      '12/05/2026,Office Supplies,-50.00,1500.00',
      '12/01/2026,Client Invoice Wire,550.00,1550.00',
    ].join('\n');
    const res = lintBuffer(Buffer.from(csv, 'utf8'), {
      filePath: 'desc-chase.csv',
      opening: '1000.00',
    });
    assert.equal(res.findings.length, 0);
    assert.equal(res.meta.direction, 'descending');
    assert.equal(res.meta.openingBalance, '1000.00');
    assert.equal(res.meta.closingBalance, '1450.01');
  });

  it('16. pinpoints exact broken line and cent delta in CSV running balance (CSV-BAL-001)', () => {
    const csv = [
      'Date,Description,Amount,Balance',
      '2026-12-01,Deposit,500.00,1500.00',
      '2026-12-02,Utility Bill,-120.50,1379.50',
      '2026-12-03,Missing Fee Row,-10.00,1360.00', // should be 1369.50 -> diff -9.50
      '2026-12-04,Lunch,-15.00,1345.00',
    ].join('\n');
    const res = lintBuffer(Buffer.from(csv, 'utf8'), { filePath: 'bal-break.csv' });
    const balErrors = res.findings.filter((f) => f.ruleId === 'CSV-BAL-001');
    assert.equal(balErrors.length, 1);
    assert.equal(balErrors[0].line, 4);
    assert.ok(balErrors[0].message.includes('-$9.50'));
  });

  it('17. catches mixed MM/DD/YYYY vs DD/MM/YYYY dates and impossible calendar dates (CSV-DATE-001)', () => {
    const csv = [
      'Date,Description,Amount',
      '01/25/2026,US Date Row,-12.00',
      '25/01/2026,EU Date Row,-15.00',
      '02/30/2026,Impossible Feb 30,-20.00',
    ].join('\n');
    const res = lintBuffer(Buffer.from(csv, 'utf8'), { filePath: 'mixed-dates.csv' });
    const dateErrors = res.findings.filter((f) => f.ruleId === 'CSV-DATE-001');
    assert.ok(dateErrors.length >= 2);
    assert.ok(dateErrors.some((f) => f.message.includes('02/30/2026')));
    assert.ok(dateErrors.some((f) => f.message.includes('MM/DD/YYYY and DD/MM/YYYY')));
  });

  it('18. catches split Debit/Credit sign inversion and single-column Type/Amount inversion (CSV-SIGN-001)', () => {
    const splitCsv = [
      'Date,Description,Debit,Credit',
      '2026-12-01,Vendor Payment,-75.00,',
      '2026-12-02,Customer Refund,,-25.00',
    ].join('\n');
    const splitRes = lintBuffer(Buffer.from(splitCsv, 'utf8'), { filePath: 'split-sign.csv' });
    const splitSignErrs = splitRes.findings.filter((f) => f.ruleId === 'CSV-SIGN-001');
    assert.equal(splitSignErrs.length, 2);

    const typedCsv = [
      'Date,Type,Description,Amount',
      '2026-12-01,DEBIT,ATM Cash,100.00',
      '2026-12-02,CREDIT,Wire In,-500.00',
    ].join('\n');
    const typedRes = lintBuffer(Buffer.from(typedCsv, 'utf8'), { filePath: 'typed-sign.csv' });
    const typedSignErrs = typedRes.findings.filter((f) => f.ruleId === 'CSV-SIGN-001');
    assert.equal(typedSignErrs.length, 2);
  });

  it('19. catches unquoted commas causing column misalignment (CSV-AMT-001)', () => {
    const csv = [
      'Date,Description,Amount,Balance',
      '2026-12-01,"Quoted, Merchant Inc",-25.00,975.00',
      '2026-12-02,Unquoted, Bakery LLC,-12.50,962.50',
    ].join('\n');
    const res = lintBuffer(Buffer.from(csv, 'utf8'), { filePath: 'misaligned.csv' });
    const colErr = res.findings.find((f) => f.ruleId === 'CSV-AMT-001');
    assert.ok(colErr);
    assert.equal(colErr.line, 3);
    assert.ok(colErr.message.includes('expected 4'));
  });
});

describe('qbo-ofxlint: --fix-preview read-only safety & 15-line cap', () => {
  it('20. truncates fixPreview to exactly 15 lines on >18 fixable QBO lines and never mutates original file', () => {
    const badTxns = [];
    for (let i = 1; i <= 20; i++) {
      const day = String(i).padStart(2, '0');
      badTxns.push(`<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>2026-12-${day}
<TRNAMT>10.00
<FITID>BIG-${day}
<NAME>Vendor ${i} & Sons
</STMTTRN>`);
    }
    const content = validChaseQbo({
      bidLine: '', // also missing INTU.BID
      transactions: badTxns.join('\n'),
      ledgerAmt: '800.00',
    });
    const filePath = writeTmp('large-broken.qbo', content);
    const beforeHash = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');

    const res = lintFile(filePath, { fixPreview: true });
    assert.equal(res.fixPreview.length, MAX_FIX_PREVIEW_LINES);
    assert.equal(res.fixPreview.length, 15);
    assert.ok(res.totalFixableLines > 18, `expected >18 fixable lines, got ${res.totalFixableLines}`);

    const afterHash = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
    assert.equal(afterHash, beforeHash, 'read-only fixPreview MUST NEVER modify the file on disk');
  });

  it('21. previews fixes for raw CP1252 UTF-8, control chars, bare &, dates, sign flips, and missing INTU.BID', () => {
    const raw = validChaseQbo({
      bidLine: '',
      transactions: `<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>12/15/2026
<TRNAMT>42.00
<FITID>FIX-1
<NAME>AT&T\x07 Store
</STMTTRN>`,
      ledgerAmt: '958.00',
    });
    const res = lintBuffer(Buffer.from(raw, 'binary'), {
      filePath: 'preview-all.qbo',
      fixPreview: true,
    });
    assert.ok(res.fixPreview.length >= 4);
    assert.ok(res.fixPreview.some((d) => d.after.includes('<INTU.BID>2430')));
    assert.ok(res.fixPreview.some((d) => d.after.includes('<DTPOSTED>20261215')));
    assert.ok(res.fixPreview.some((d) => d.after.includes('<TRNAMT>-42.00')));
    assert.ok(res.fixPreview.some((d) => d.after.includes('<NAME>AT&amp;T Store')));
  });

  it('22. previews CSV date standardization and sign fixes without mutating disk', () => {
    const csv = [
      'Date,Type,Description,Amount',
      '12/01/2026,DEBIT,Coffee Shop,5.50',
      '2026-12-02,CREDIT,Refund,-10.00',
    ].join('\n');
    const filePath = writeTmp('fix-preview.csv', csv);
    const beforeContent = fs.readFileSync(filePath, 'utf8');

    const res = lintFile(filePath, { fixPreview: true });
    assert.ok(res.fixPreview.length >= 2);
    assert.ok(res.fixPreview.some((d) => d.after.includes('2026-12-01') && d.after.includes('-5.50')));
    assert.ok(res.fixPreview.some((d) => d.after.includes('10.00')));
    assert.equal(fs.readFileSync(filePath, 'utf8'), beforeContent);
  });
});

describe('qbo-ofxlint: CLI formats, exit codes, and JoinKeith BankLatch promo tip', () => {
  it('23. exits 0 on valid QBO and prints text report with banklatch.joinkeith.com soft tip', () => {
    const filePath = writeTmp('cli-valid.qbo', validChaseQbo());
    const out = runCli(['--opening', '1000.00', filePath]);
    assert.equal(out.status, 0);
    assert.ok(out.stdout.includes('[PASS]'));
    assert.ok(out.stdout.includes('https://banklatch.joinkeith.com/'));

    const noPromo = runCli(['--no-promo', filePath]);
    assert.equal(noPromo.status, 0);
    assert.ok(!noPromo.stdout.includes('banklatch.joinkeith.com'));
  });

  it('24. exits 1 on broken QBO and supports json, sarif, and markdown formats with --fix-preview', () => {
    const badQbo = validChaseQbo({
      transactions: `<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>2026-12-10
<TRNAMT>19.99
<FITID>CLI-BAD-1
<NAME>AT&T Store
</STMTTRN>`,
      ledgerAmt: '980.01',
    });
    const filePath = writeTmp('cli-bad.qbo', badQbo);

    // JSON
    const jsonRun = runCli(['--format', 'json', '--fix-preview', filePath]);
    assert.equal(jsonRun.status, 1);
    const jsonData = JSON.parse(jsonRun.stdout);
    assert.equal(jsonData.tool, 'qbo-ofxlint');
    assert.equal(jsonData.summary.passed, false);
    assert.equal(jsonData.resources.webWorkbench, 'https://banklatch.joinkeith.com/');
    assert.ok(jsonData.results[0].fixPreview.length > 0);

    // SARIF 2.1.0
    const sarifRun = runCli(['--format', 'sarif', filePath]);
    assert.equal(sarifRun.status, 1);
    const sarifData = JSON.parse(sarifRun.stdout);
    assert.equal(sarifData.version, '2.1.0');
    assert.equal(sarifData.runs[0].tool.driver.name, 'qbo-ofxlint');
    assert.equal(sarifData.runs[0].tool.driver.informationUri, 'https://banklatch.joinkeith.com/');
    assert.ok(sarifData.runs[0].results.some((r) => r.ruleId === 'QBO-OL222-AMP'));

    // Markdown
    const mdRun = runCli(['--format', 'markdown', '--fix-preview', filePath]);
    assert.equal(mdRun.status, 1);
    assert.ok(mdRun.stdout.includes('## qbo-ofxlint (FAIL)'));
    assert.ok(mdRun.stdout.includes('https://banklatch.joinkeith.com/'));
    assert.ok(mdRun.stdout.includes('```diff'));
  });

  it('25. exits 2 on invalid CLI arguments, invalid --opening, or missing files', () => {
    const noArgs = runCli([]);
    assert.equal(noArgs.status, 2);

    const missingFile = runCli([path.join(tmpDir, 'does-not-exist.qbo')]);
    assert.equal(missingFile.status, 2);

    const validPath = writeTmp('cli-opening-err.qbo', validChaseQbo());
    const badOpening = runCli(['--opening', 'not-a-number', validPath]);
    assert.equal(badOpening.status, 2);

    const badFormat = runCli(['--format', 'xml', validPath]);
    assert.equal(badFormat.status, 2);

    const helpRun = runCli(['--help']);
    assert.equal(helpRun.status, 0);
    assert.ok(helpRun.stdout.includes('qbo-ofxlint'));

    const verRun = runCli(['--version']);
    assert.equal(verRun.status, 0);
    assert.ok(verRun.stdout.includes('qbo-ofxlint v'));
  });

  it('26. writes report cleanly with --output flag and verifies formatReport helper', () => {
    const filePath = writeTmp('cli-out.qbo', validChaseQbo());
    const outPath = path.join(tmpDir, 'reports', 'qbo-report.json');
    const res = runCli(['--format', 'json', '--output', outPath, filePath]);
    assert.equal(res.status, 0);
    assert.equal(res.stdout, '');
    const written = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    assert.equal(written.summary.passed, true);

    const direct = formatReport([lintFile(filePath)], { format: 'text' });
    assert.ok(direct.includes('Summary: 1 file(s) scanned | 1 passed'));
    assert.equal(summarizeResults([lintFile(filePath)]).passed, true);
  });
});
