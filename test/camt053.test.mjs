/**
 * Comprehensive test suite for camt053-lint (ISO 20022 camt.053.001.02 / 001.08+ linter).
 * Uses Node.js native node:test and node:assert/strict with zero external dependencies.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  lintCamt053Xml,
  formatExactAmount,
  parseIsoDate,
  parseIsoDateTime,
} from '../src/camt/rules-camt053.mjs';
import {
  lintBuffer,
  formatSummaryCsv,
  formatReport,
  escapeCsvField,
} from '../src/camt/engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '../bin/camt053-lint.mjs');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function runCli(args, opts = {}) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: 'utf8',
    ...opts,
  });
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'camt053-test-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Helper to construct a clean camt.053.001.02 XML document.
 */
function buildCamt053V02({
  xmlns = 'urn:iso:std:iso:20022:tech:xsd:camt.053.001.02',
  msgId = 'MSG-2026-0001',
  creDtTm = '2026-03-31T18:00:00Z',
  stmtId = 'STMT-2026-03',
  iban = 'DE89370400440532013000',
  ccy = 'EUR',
  openingAmt = '1000.00',
  openingInd = 'CRDT',
  openingCode = 'OPBD',
  openingDt = '2026-03-01',
  closingAmt = '1250.50',
  closingInd = 'CRDT',
  closingDt = '2026-03-31',
  entriesXml = `
    <Ntry>
      <NtryRef>NTRY-001</NtryRef>
      <Amt Ccy="EUR">400.50</Amt>
      <CdtDbtInd>CRDT</CdtDbtInd>
      <Sts>BOOK</Sts>
      <BookgDt><Dt>2026-03-10</Dt></BookgDt>
      <ValDt><Dt>2026-03-10</Dt></ValDt>
      <AcctSvcrRef>BANKREF-001</AcctSvcrRef>
      <NtryDtls>
        <TxDtls>
          <RltdPties>
            <Dbtr><Nm>Acme Components GmbH</Nm></Dbtr>
          </RltdPties>
          <RmtInf>
            <Ustrd>Invoice INV-2026-100</Ustrd>
          </RmtInf>
        </TxDtls>
      </NtryDtls>
    </Ntry>
    <Ntry>
      <NtryRef>NTRY-002</NtryRef>
      <Amt Ccy="EUR">150.00</Amt>
      <CdtDbtInd>DBIT</CdtDbtInd>
      <Sts>BOOK</Sts>
      <BookgDt><Dt>2026-03-15</Dt></BookgDt>
      <ValDt><Dt>2026-03-15</Dt></ValDt>
      <AcctSvcrRef>BANKREF-002</AcctSvcrRef>
      <NtryDtls>
        <TxDtls>
          <RltdPties>
            <Cdtr><Nm>Cloud Hosting Europe BV</Nm></Cdtr>
          </RltdPties>
          <RmtInf>
            <Ustrd>March Server Hosting</Ustrd>
          </RmtInf>
        </TxDtls>
      </NtryDtls>
    </Ntry>`,
  txsSummryXml = `
    <TxsSummry>
      <TtlNtries>
        <NbOfNtries>2</NbOfNtries>
      </TtlNtries>
    </TxsSummry>`,
  extraStmtXml = '',
} = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="${xmlns}">
  <BkToCstmrStmt>
    <GrpHdr>
      <MsgId>${msgId}</MsgId>
      <CreDtTm>${creDtTm}</CreDtTm>
    </GrpHdr>
    <Stmt>
      <Id>${stmtId}</Id>
      <CreDtTm>${creDtTm}</CreDtTm>
      <Acct>
        <Id>
          <IBAN>${iban}</IBAN>
        </Id>
        <Ccy>${ccy}</Ccy>
      </Acct>
      <Bal>
        <Tp><CdOrPrtry><Cd>${openingCode}</Cd></CdOrPrtry></Tp>
        <Amt Ccy="${ccy}">${openingAmt}</Amt>
        <CdtDbtInd>${openingInd}</CdtDbtInd>
        <Dt><Dt>${openingDt}</Dt></Dt>
      </Bal>
      <Bal>
        <Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp>
        <Amt Ccy="${ccy}">${closingAmt}</Amt>
        <CdtDbtInd>${closingInd}</CdtDbtInd>
        <Dt><Dt>${closingDt}</Dt></Dt>
      </Bal>
      ${txsSummryXml}
      ${entriesXml}
    </Stmt>
    ${extraStmtXml}
  </BkToCstmrStmt>
</Document>`;
}

/**
 * Helper to construct a clean camt.053.001.08 XML document (<Sts><Cd>BOOK</Cd></Sts> + <Pty><Nm>).
 */
function buildCamt053V08({
  openingAmt = '5000.00',
  openingInd = 'CRDT',
  closingAmt = '5750.25',
  closingInd = 'CRDT',
  entriesXml = `
    <Ntry>
      <NtryRef>V08-REF-1</NtryRef>
      <Amt Ccy="EUR">1000.25</Amt>
      <CdtDbtInd>CRDT</CdtDbtInd>
      <Sts><Cd>BOOK</Cd></Sts>
      <BookgDt><DtTm>2026-04-05T09:15:00Z</DtTm></BookgDt>
      <ValDt><Dt>2026-04-05</Dt></ValDt>
      <AcctSvcrRef>SRV-V08-001</AcctSvcrRef>
      <NtryDtls>
        <TxDtls>
          <RltdPties>
            <Dbtr><Pty><Nm>Nordic Trade AB</Nm></Pty></Dbtr>
          </RltdPties>
          <RmtInf>
            <Ustrd>Payment "Q1", Batch #42</Ustrd>
          </RmtInf>
        </TxDtls>
      </NtryDtls>
    </Ntry>
    <Ntry>
      <NtryRef>V08-REF-2</NtryRef>
      <Amt Ccy="EUR">250.00</Amt>
      <CdtDbtInd>DBIT</CdtDbtInd>
      <Sts><Cd>BOOK</Cd></Sts>
      <BookgDt><Dt>2026-04-08</Dt></BookgDt>
      <ValDt><Dt>2026-04-08</Dt></ValDt>
      <AcctSvcrRef>SRV-V08-002</AcctSvcrRef>
      <NtryDtls>
        <TxDtls>
          <RltdPties>
            <Cdtr><Pty><Nm>Alpine Logistics AG</Nm></Pty></Cdtr>
          </RltdPties>
          <RmtInf>
            <Ustrd>Freight invoice 9001</Ustrd>
          </RmtInf>
        </TxDtls>
      </NtryDtls>
    </Ntry>`,
} = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
  <BkToCstmrStmt>
    <GrpHdr>
      <MsgId>MSG-V08-2026-01</MsgId>
      <CreDtTm>2026-04-30T22:00:00+02:00</CreDtTm>
    </GrpHdr>
    <Stmt>
      <Id>STMT-V08-01</Id>
      <FrToDt>
        <FrDtTm>2026-04-01T00:00:00Z</FrDtTm>
        <ToDtTm>2026-04-30T23:59:59Z</ToDtTm>
      </FrToDt>
      <Acct>
        <Id>
          <IBAN>FR7630006000011234567890189</IBAN>
        </Id>
        <Ccy>EUR</Ccy>
      </Acct>
      <Bal>
        <Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp>
        <Amt Ccy="EUR">${openingAmt}</Amt>
        <CdtDbtInd>${openingInd}</CdtDbtInd>
        <Dt><Dt>2026-04-01</Dt></Dt>
      </Bal>
      <Bal>
        <Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp>
        <Amt Ccy="EUR">${closingAmt}</Amt>
        <CdtDbtInd>${closingInd}</CdtDbtInd>
        <Dt><Dt>2026-04-30</Dt></Dt>
      </Bal>
      ${entriesXml}
    </Stmt>
  </BkToCstmrStmt>
</Document>`;
}

// =========================================================================
// 1. Valid camt.053.001.02 & camt.053.001.08 happy paths & metadata
// =========================================================================

test('01. Valid camt.053.001.02 (<Sts>BOOK</Sts>, <Dbtr><Nm>) passes with 0 findings', () => {
  const xml = buildCamt053V02();
  const { findings, meta } = lintCamt053Xml(xml);
  assert.equal(findings.length, 0);
  assert.equal(meta.camtVersion, 'camt.053.001.02');
  assert.equal(meta.statements.length, 1);
  assert.equal(meta.statements[0].reconciled, true);
  assert.equal(meta.transactions.length, 2);
  assert.equal(meta.transactions[0].counterparty, 'Acme Components GmbH');
  assert.equal(meta.transactions[0].signedAmount, '400.50');
  assert.equal(meta.transactions[1].counterparty, 'Cloud Hosting Europe BV');
  assert.equal(meta.transactions[1].signedAmount, '-150.00');
});

test('02. Valid camt.053.001.08 (<Sts><Cd>BOOK</Cd></Sts>, <Pty><Nm>) passes with 0 findings', () => {
  const xml = buildCamt053V08();
  const { findings, meta } = lintCamt053Xml(xml);
  assert.equal(findings.length, 0);
  assert.equal(meta.camtVersion, 'camt.053.001.08');
  assert.equal(meta.statements[0].reconciled, true);
  assert.equal(meta.transactions.length, 2);
  assert.equal(meta.transactions[0].bookingDate, '2026-04-05');
  assert.equal(meta.transactions[0].counterparty, 'Nordic Trade AB');
  assert.equal(meta.transactions[0].remittance, 'Payment "Q1", Batch #42');
  assert.equal(meta.transactions[1].counterparty, 'Alpine Logistics AG');
});

test('03. Recognizes camt.053.001.04 and camt.053.001.10 namespaces', () => {
  const r04 = lintCamt053Xml(buildCamt053V02({ xmlns: 'urn:iso:std:iso:20022:tech:xsd:camt.053.001.04' }));
  assert.equal(r04.findings.length, 0);
  assert.equal(r04.meta.camtVersion, 'camt.053.001.04');

  const r10 = lintCamt053Xml(buildCamt053V02({ xmlns: 'urn:iso:std:iso:20022:tech:xsd:camt.053.001.10' }));
  assert.equal(r10.findings.length, 0);
  assert.equal(r10.meta.camtVersion, 'camt.053.001.10');
});

test('04. PRCD opening balance fallback works when OPBD is absent', () => {
  const xml = buildCamt053V02({ openingCode: 'PRCD' });
  const { findings, meta } = lintCamt053Xml(xml);
  assert.equal(findings.length, 0);
  assert.equal(meta.statements[0].reconciled, true);
});

test('05. Non-IBAN account using <Acct><Id><Othr><Id> passes CAMT-IBAN-001', () => {
  const xml = buildCamt053V02().replace(
    '<IBAN>DE89370400440532013000</IBAN>',
    '<Othr><Id>US-ACCT-88990011</Id></Othr>'
  );
  const { findings, meta } = lintCamt053Xml(xml);
  assert.equal(findings.length, 0);
  assert.equal(meta.statements[0].accountId, 'US-ACCT-88990011');
  assert.equal(meta.transactions[0].iban, 'US-ACCT-88990011');
});

// =========================================================================
// 2. Multi-statement, multi-currency, overdraft, PDNG/INFO, BigInt math
// =========================================================================

test('06. Multi-<Stmt> multi-account multi-currency (EUR + USD) reconciles independently', () => {
  const usdStmt = `
    <Stmt>
      <Id>STMT-USD-01</Id>
      <Acct>
        <Id><Othr><Id>USD-OPERATING-01</Id></Othr></Id>
        <Ccy>USD</Ccy>
      </Acct>
      <Bal>
        <Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp>
        <Amt Ccy="USD">2500.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt><Dt>2026-03-01</Dt></Dt>
      </Bal>
      <Bal>
        <Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp>
        <Amt Ccy="USD">2199.75</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt><Dt>2026-03-31</Dt></Dt>
      </Bal>
      <Ntry>
        <Amt Ccy="USD">300.25</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt><Dt>2026-03-20</Dt></BookgDt>
        <ValDt><Dt>2026-03-20</Dt></ValDt>
        <AcctSvcrRef>BANKREF-001</AcctSvcrRef>
      </Ntry>
    </Stmt>`;
  // Note: BANKREF-001 exists in Stmt 1 AND Stmt 2 — different statements must NOT trigger duplicate ref!
  const xml = buildCamt053V02({ extraStmtXml: usdStmt });
  const { findings, meta } = lintCamt053Xml(xml);
  assert.equal(findings.length, 0);
  assert.equal(meta.statements.length, 2);
  assert.equal(meta.statements[0].currency, 'EUR');
  assert.equal(meta.statements[1].currency, 'USD');
  assert.equal(meta.statements[0].reconciled, true);
  assert.equal(meta.statements[1].reconciled, true);
  assert.equal(meta.transactions.length, 3);
});

test('07. Overdraft account: DBIT opening (-500.00) + CRDT 200.00 - DBIT 100.50 = DBIT closing (-400.50)', () => {
  const xml = buildCamt053V02({
    openingAmt: '500.00',
    openingInd: 'DBIT',
    closingAmt: '400.50',
    closingInd: 'DBIT',
    txsSummryXml: '',
    entriesXml: `
      <Ntry>
        <Amt Ccy="EUR">200.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt><Dt>2026-03-10</Dt></BookgDt>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">100.50</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <BookgDt><Dt>2026-03-11</Dt></BookgDt>
      </Ntry>`,
  });
  const { findings, meta } = lintCamt053Xml(xml);
  assert.equal(findings.length, 0);
  assert.equal(meta.statements[0].openingBalance, '-500.00');
  assert.equal(meta.statements[0].closingBalance, '-400.50');
  assert.equal(meta.statements[0].reconciled, true);
});

test('08. Overdraft crossing zero: DBIT opening (-100.00) + CRDT 250.00 = CRDT closing (+150.00)', () => {
  const xml = buildCamt053V02({
    openingAmt: '100.00',
    openingInd: 'DBIT',
    closingAmt: '150.00',
    closingInd: 'CRDT',
    txsSummryXml: '',
    entriesXml: `
      <Ntry>
        <Amt Ccy="EUR">250.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>BOOK</Sts>
      </Ntry>`,
  });
  const { findings, meta } = lintCamt053Xml(xml);
  assert.equal(findings.length, 0);
  assert.equal(meta.statements[0].reconciled, true);
});

test('09. PDNG and INFO entries are excluded from OPBD -> CLBD booked reconciliation', () => {
  const xml = buildCamt053V08({
    openingAmt: '1000.00',
    closingAmt: '1200.00',
    entriesXml: `
      <Ntry>
        <Amt Ccy="EUR">200.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><Dt>2026-04-02</Dt></BookgDt>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">9999.99</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts><Cd>PDNG</Cd></Sts>
        <BookgDt><Dt>2026-04-29</Dt></BookgDt>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">555.55</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts><Cd>INFO</Cd></Sts>
        <BookgDt><Dt>2026-04-30</Dt></BookgDt>
      </Ntry>`,
  });
  const { findings, meta } = lintCamt053Xml(xml);
  assert.equal(findings.length, 0);
  assert.equal(meta.statements[0].bookedEntries, 1);
  assert.equal(meta.statements[0].nonBookedEntries, 2);
  assert.equal(meta.statements[0].reconciled, true);
});

test('10. Missing <Sts> defaults to BOOK and participates in reconciliation', () => {
  const xml = buildCamt053V02({
    openingAmt: '100.00',
    closingAmt: '150.00',
    txsSummryXml: '',
    entriesXml: `
      <Ntry>
        <Amt Ccy="EUR">50.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
      </Ntry>`,
  });
  const { findings, meta } = lintCamt053Xml(xml);
  assert.equal(findings.length, 0);
  assert.equal(meta.transactions[0].status, 'BOOK');
});

test('11. Huge BigInt precision: 999999999999.99 + 0.01 = 1000000000000.00 reconciles exactly', () => {
  const xml = buildCamt053V02({
    openingAmt: '999999999999.99',
    closingAmt: '1000000000000.00',
    txsSummryXml: '',
    entriesXml: `
      <Ntry>
        <Amt Ccy="EUR">0.01</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>BOOK</Sts>
      </Ntry>`,
  });
  const { findings, meta } = lintCamt053Xml(xml);
  assert.equal(findings.length, 0);
  assert.equal(meta.statements[0].closingBalance, '1000000000000.00');
  assert.equal(meta.statements[0].reconciled, true);
});

test('12. Huge BigInt exact $0.01 discrepancy triggers CAMT-BAL-002 (no floating-point loss)', () => {
  const xml = buildCamt053V02({
    openingAmt: '99999999999999.99',
    closingAmt: '100000000000000.01',
    txsSummryXml: '',
    entriesXml: `
      <Ntry>
        <Amt Ccy="EUR">0.01</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>BOOK</Sts>
      </Ntry>`,
  });
  const { findings, meta } = lintCamt053Xml(xml);
  const balErr = findings.find((f) => f.ruleId === 'CAMT-BAL-002');
  assert.ok(balErr, 'Expected CAMT-BAL-002 finding');
  assert.equal(balErr.severity, 'error');
  assert.match(balErr.message, /STMT-2026-03/);
  assert.match(balErr.message, /100000000000000\.00/);
  assert.match(balErr.message, /100000000000000\.01/);
  assert.match(balErr.message, /0\.01/);
  assert.equal(meta.statements[0].reconciled, false);
});

test('13. Sub-cent 0.0001 precision reconciliation detects 0.0001 difference', () => {
  const xml = buildCamt053V02({
    openingAmt: '10.0001',
    closingAmt: '10.0003',
    txsSummryXml: '',
    entriesXml: `
      <Ntry>
        <Amt Ccy="EUR">0.0001</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>BOOK</Sts>
      </Ntry>`,
  });
  const { findings } = lintCamt053Xml(xml);
  const err = findings.find((f) => f.ruleId === 'CAMT-BAL-002');
  assert.ok(err);
  assert.match(err.message, /0\.0001/);
});

// =========================================================================
// 3. Error detection: XML/XXE, Root, GrpHdr, Stmt, IBAN, Currency, Bal, Ref, Dates, Summary
// =========================================================================

test('14. Empty input and malformed XML trigger CAMT-XML-001', () => {
  const emptyRes = lintCamt053Xml('   \n  ');
  assert.equal(emptyRes.findings.length, 1);
  assert.equal(emptyRes.findings[0].ruleId, 'CAMT-XML-001');

  const brokenRes = lintCamt053Xml('<Document><BkToCstmrStmt></Document>');
  assert.ok(brokenRes.findings.some((f) => f.ruleId === 'CAMT-XML-001'));
});

test('15. XXE <!DOCTYPE> and <!ENTITY> payload is blocked with CAMT-XML-001', () => {
  const xxe = `<?xml version="1.0"?>
<!DOCTYPE foo [
  <!ENTITY xxe SYSTEM "file:///etc/passwd">
]>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
  <BkToCstmrStmt><GrpHdr><MsgId>&xxe;</MsgId><CreDtTm>2026-03-01T00:00:00Z</CreDtTm></GrpHdr></BkToCstmrStmt>
</Document>`;
  const { findings } = lintCamt053Xml(xxe);
  assert.ok(findings.some((f) => f.ruleId === 'CAMT-XML-001' && /DOCTYPE|ENTITY/i.test(f.message)));
});

test('16. Non-camt.053 XML (e.g. XRechnung CrossIndustryInvoice) triggers CAMT-ROOT-001', () => {
  const xrechnung = `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100">
  <rsm:ExchangedDocument><ram:ID>INV-1</ram:ID></rsm:ExchangedDocument>
</rsm:CrossIndustryInvoice>`;
  const { findings } = lintCamt053Xml(xrechnung);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'CAMT-ROOT-001');
  assert.match(findings[0].message, /CrossIndustryInvoice/);
});

test('17. Wrong namespace (camt.054 instead of camt.053) or missing xmlns triggers CAMT-ROOT-001', () => {
  const camt054 = buildCamt053V02({ xmlns: 'urn:iso:std:iso:20022:tech:xsd:camt.054.001.08' });
  const r1 = lintCamt053Xml(camt054);
  assert.ok(r1.findings.some((f) => f.ruleId === 'CAMT-ROOT-001'));

  const noNs = buildCamt053V02().replace(' xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"', '');
  const r2 = lintCamt053Xml(noNs);
  assert.ok(r2.findings.some((f) => f.ruleId === 'CAMT-ROOT-001'));
});

test('18. Missing GrpHdr / MsgId / CreDtTm triggers CAMT-HDR-001', () => {
  const noMsgId = buildCamt053V02({ msgId: '' });
  const r1 = lintCamt053Xml(noMsgId);
  assert.ok(r1.findings.some((f) => f.ruleId === 'CAMT-HDR-001' && /MsgId/.test(f.message)));

  const noCreDtTm = buildCamt053V02({ creDtTm: '' });
  const r2 = lintCamt053Xml(noCreDtTm);
  assert.ok(r2.findings.some((f) => f.ruleId === 'CAMT-HDR-001' && /CreDtTm/.test(f.message)));
});

test('19. Invalid calendar date in GrpHdr/CreDtTm (2026-02-30T10:00:00Z) is caught', () => {
  const xml = buildCamt053V02({ creDtTm: '2026-02-30T10:00:00Z' });
  const { findings } = lintCamt053Xml(xml);
  assert.ok(findings.some((f) => f.ruleId === 'CAMT-DATE-001'));
  assert.ok(findings.some((f) => f.ruleId === 'CAMT-HDR-001'));
});

test('20. Missing <Stmt>, missing <Stmt><Id>, or missing <Acct> triggers CAMT-STMT-001', () => {
  const noStmt = `<?xml version="1.0"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
  <BkToCstmrStmt>
    <GrpHdr><MsgId>M1</MsgId><CreDtTm>2026-03-01T00:00:00Z</CreDtTm></GrpHdr>
  </BkToCstmrStmt>
</Document>`;
  assert.ok(lintCamt053Xml(noStmt).findings.some((f) => f.ruleId === 'CAMT-STMT-001'));

  const noId = buildCamt053V02({ stmtId: '' });
  assert.ok(lintCamt053Xml(noId).findings.some((f) => f.ruleId === 'CAMT-STMT-001'));
});

test('21. IBAN MOD-97 checksum failure, wrong country length, and missing IBAN+Othr trigger CAMT-IBAN-001', () => {
  // Tamper check digit 89 -> 00
  const badCheck = buildCamt053V02({ iban: 'DE00370400440532013000' });
  const r1 = lintCamt053Xml(badCheck);
  assert.ok(r1.findings.some((f) => f.ruleId === 'CAMT-IBAN-001' && /MOD-97/.test(f.message)));

  // Wrong DE length (20 instead of 22)
  const badLen = buildCamt053V02({ iban: 'DE893704004405320130' });
  const r2 = lintCamt053Xml(badLen);
  assert.ok(r2.findings.some((f) => f.ruleId === 'CAMT-IBAN-001' && /length/i.test(f.message)));

  // Neither IBAN nor Othr/Id
  const noAcctId = buildCamt053V02().replace('<IBAN>DE89370400440532013000</IBAN>', '');
  const r3 = lintCamt053Xml(noAcctId);
  assert.ok(r3.findings.some((f) => f.ruleId === 'CAMT-IBAN-001'));
});

test('22. Currency mismatch (EUR account with USD entry or missing Ccy) triggers CAMT-CCY-001', () => {
  const mismatch = buildCamt053V02().replace('<Amt Ccy="EUR">400.50</Amt>', '<Amt Ccy="USD">400.50</Amt>');
  const r1 = lintCamt053Xml(mismatch);
  assert.ok(r1.findings.some((f) => f.ruleId === 'CAMT-CCY-001' && /USD/.test(f.message) && /EUR/.test(f.message)));

  const missingAttr = buildCamt053V02().replace('<Amt Ccy="EUR">400.50</Amt>', '<Amt>400.50</Amt>');
  const r2 = lintCamt053Xml(missingAttr);
  assert.ok(r2.findings.some((f) => f.ruleId === 'CAMT-CCY-001'));

  const lowerCcy = buildCamt053V02({ ccy: 'eur' });
  const r3 = lintCamt053Xml(lowerCcy);
  assert.ok(r3.findings.some((f) => f.ruleId === 'CAMT-CCY-001'));
});

test('23. Missing OPBD/PRCD or missing CLBD triggers CAMT-BAL-001', () => {
  const noOpbd = buildCamt053V02({ openingCode: 'ITBD' });
  const r1 = lintCamt053Xml(noOpbd);
  assert.ok(r1.findings.some((f) => f.ruleId === 'CAMT-BAL-001' && /OPBD/.test(f.message)));

  const noClbd = buildCamt053V02().replace('<Cd>CLBD</Cd>', '<Cd>CLAV</Cd>');
  const r2 = lintCamt053Xml(noClbd);
  assert.ok(r2.findings.some((f) => f.ruleId === 'CAMT-BAL-001' && /CLBD/.test(f.message)));
});

test('24. Duplicate AcctSvcrRef and duplicate NtryRef within same statement trigger CAMT-REF-001', () => {
  const dupXml = buildCamt053V02({
    openingAmt: '1000.00',
    closingAmt: '1200.00',
    txsSummryXml: '',
    entriesXml: `
      <Ntry>
        <NtryRef>DUP-NTRY</NtryRef>
        <Amt Ccy="EUR">100.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <AcctSvcrRef>DUP-BANK-REF</AcctSvcrRef>
      </Ntry>
      <Ntry>
        <NtryRef>DUP-NTRY</NtryRef>
        <Amt Ccy="EUR">100.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts>BOOK</Sts>
        <AcctSvcrRef>DUP-BANK-REF</AcctSvcrRef>
      </Ntry>`,
  });
  const { findings } = lintCamt053Xml(dupXml);
  const refErrs = findings.filter((f) => f.ruleId === 'CAMT-REF-001');
  assert.equal(refErrs.length, 2);
  assert.ok(refErrs.some((f) => /AcctSvcrRef/.test(f.message)));
  assert.ok(refErrs.some((f) => /NtryRef/.test(f.message)));
});

test('25. Missing AcctSvcrRef / NtryRef across multiple entries does NOT false-positive CAMT-REF-001', () => {
  const xml = buildCamt053V02({
    openingAmt: '100.00',
    closingAmt: '130.00',
    txsSummryXml: '',
    entriesXml: `
      <Ntry><Amt Ccy="EUR">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts></Ntry>
      <Ntry><Amt Ccy="EUR">20.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts></Ntry>`,
  });
  const { findings } = lintCamt053Xml(xml);
  assert.equal(findings.length, 0);
});

test('26. Invalid dates (2026-02-30, 2026-13-01) on Bal/Dt, BookgDt, ValDt, FrToDt trigger CAMT-DATE-001', () => {
  const badDatesXml = buildCamt053V08({
    openingAmt: '100.00',
    closingAmt: '110.00',
    entriesXml: `
      <Ntry>
        <Amt Ccy="EUR">10.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><Dt>2026-02-30</Dt></BookgDt>
        <ValDt><Dt>2026-13-01</Dt></ValDt>
      </Ntry>`,
  })
    .replace('<Dt>2026-04-01</Dt>', '<Dt>2025-02-29</Dt>')
    .replace('<ToDtTm>2026-04-30T23:59:59Z</ToDtTm>', '<ToDtTm>2026-04-31T23:59:59Z</ToDtTm>');

  const { findings } = lintCamt053Xml(badDatesXml);
  const dateErrs = findings.filter((f) => f.ruleId === 'CAMT-DATE-001');
  assert.equal(dateErrs.length, 4);
  assert.equal(parseIsoDate('2024-02-29'), '2024-02-29'); // leap year valid
  assert.equal(parseIsoDate('2025-02-29'), null);         // non-leap year invalid
  assert.equal(parseIsoDateTime('2026-02-30T10:00:00Z'), null);
});

test('27. Invalid CdtDbtInd on Balance or Entry triggers CAMT-BAL-001 / CAMT-BAL-002', () => {
  const xml = buildCamt053V02({
    openingInd: 'CREDIT',
    txsSummryXml: '',
    entriesXml: `
      <Ntry>
        <Amt Ccy="EUR">10.00</Amt>
        <CdtDbtInd>DEBIT</CdtDbtInd>
        <Sts>BOOK</Sts>
      </Ntry>`,
  });
  const { findings } = lintCamt053Xml(xml);
  assert.ok(findings.some((f) => f.ruleId === 'CAMT-BAL-001' && /CdtDbtInd/.test(f.message)));
  assert.ok(findings.some((f) => f.ruleId === 'CAMT-BAL-002' && /CdtDbtInd/.test(f.message)));
});

test('28. TxsSummry/TtlNtries/NbOfNtries mismatch emits CAMT-SUM-001 warning (not error)', () => {
  const xml = buildCamt053V02({
    txsSummryXml: `<TxsSummry><TtlNtries><NbOfNtries>5</NbOfNtries></TtlNtries></TxsSummry>`,
  });
  const { findings } = lintCamt053Xml(xml);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'CAMT-SUM-001');
  assert.equal(findings[0].severity, 'warning');
  assert.match(findings[0].message, /declares "5".*actual <Ntry> count is 2/);
});

// =========================================================================
// 4. --summary-csv RFC-4180 escaping, read-only guarantee & CLI tests
// =========================================================================

test('29. formatSummaryCsv produces exact headers and strict RFC-4180 escaping for commas & quotes', () => {
  assert.equal(escapeCsvField('plain'), 'plain');
  assert.equal(escapeCsvField('a,b'), '"a,b"');
  assert.equal(escapeCsvField('say "hi"'), '"say ""hi"""');

  const res = lintBuffer(buildCamt053V08(), { filePath: 'v08.xml' });
  const csv = formatSummaryCsv([res]);
  const lines = csv.trim().split('\n');
  assert.equal(
    lines[0],
    'StatementId,IBAN,BookingDate,ValueDate,Status,Indicator,SignedAmount,Currency,Ref,Counterparty,Remittance'
  );
  assert.equal(lines.length, 3);
  assert.equal(
    lines[1],
    'STMT-V08-01,FR7630006000011234567890189,2026-04-05,2026-04-05,BOOK,CRDT,1000.25,EUR,SRV-V08-001,Nordic Trade AB,"Payment ""Q1"", Batch #42"'
  );
  assert.equal(
    lines[2],
    'STMT-V08-01,FR7630006000011234567890189,2026-04-08,2026-04-08,BOOK,DBIT,-250.00,EUR,SRV-V08-002,Alpine Logistics AG,Freight invoice 9001'
  );
});

test('30. CLI --summary-csv keeps stdout pure CSV, writes errors to stderr, and leaves XML SHA-256 unchanged', () => {
  withTempDir((dir) => {
    const validFile = path.join(dir, 'valid.xml');
    const content = buildCamt053V08();
    fs.writeFileSync(validFile, content, 'utf8');
    const beforeHash = sha256(fs.readFileSync(validFile));

    const okRun = runCli(['--summary-csv', validFile]);
    assert.equal(okRun.status, 0);
    assert.equal(okRun.stderr, '');
    assert.ok(okRun.stdout.startsWith('StatementId,IBAN,BookingDate,'));
    assert.ok(okRun.stdout.includes('"Payment ""Q1"", Batch #42"'));
    assert.equal(sha256(fs.readFileSync(validFile)), beforeHash);

    // Broken balance file: stdout still pure CSV, errors go to stderr, exit code 1
    const badFile = path.join(dir, 'bad-balance.xml');
    fs.writeFileSync(badFile, buildCamt053V02({ closingAmt: '9999.00' }), 'utf8');
    const badBeforeHash = sha256(fs.readFileSync(badFile));
    const failRun = runCli(['--summary-csv', badFile]);
    assert.equal(failRun.status, 1);
    assert.ok(failRun.stdout.startsWith('StatementId,IBAN,BookingDate,'));
    assert.ok(!failRun.stdout.includes('CAMT-BAL-002'));
    assert.match(failRun.stderr, /CAMT-BAL-002/);
    assert.equal(sha256(fs.readFileSync(badFile)), badBeforeHash);
  });
});

test('31. CLI supports text, json, sarif, markdown formats, --no-promo, banklatch promo link, and -o output', () => {
  withTempDir((dir) => {
    const file = path.join(dir, 'sample.xml');
    fs.writeFileSync(file, buildCamt053V02(), 'utf8');

    // text with promo
    const textRun = runCli([file]);
    assert.equal(textRun.status, 0);
    assert.match(textRun.stdout, /\[PASS\]/);
    assert.match(textRun.stdout, /https:\/\/banklatch\.joinkeith\.com\//);

    // text with --no-promo
    const noPromoRun = runCli(['--no-promo', file]);
    assert.equal(noPromoRun.status, 0);
    assert.ok(!noPromoRun.stdout.includes('banklatch.joinkeith.com'));

    // json
    const jsonRun = runCli(['-f', 'json', file]);
    assert.equal(jsonRun.status, 0);
    const parsedJson = JSON.parse(jsonRun.stdout);
    assert.equal(parsedJson.tool, 'camt053-lint');
    assert.equal(parsedJson.summary.passed, true);
    assert.equal(parsedJson.resources.webWorkbench, 'https://banklatch.joinkeith.com/');

    // sarif written via -o
    const sarifOut = path.join(dir, 'out', 'report.sarif');
    const sarifRun = runCli(['--format', 'sarif', '-o', sarifOut, file]);
    assert.equal(sarifRun.status, 0);
    assert.equal(sarifRun.stdout, '');
    const sarif = JSON.parse(fs.readFileSync(sarifOut, 'utf8'));
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.runs[0].tool.driver.name, 'camt053-lint');
    assert.equal(sarif.runs[0].tool.driver.informationUri, 'https://banklatch.joinkeith.com/');

    // markdown
    const mdRun = runCli(['--format', 'markdown', file]);
    assert.equal(mdRun.status, 0);
    assert.match(mdRun.stdout, /## camt053-lint \(PASS\)/);
    assert.match(mdRun.stdout, /banklatch\.joinkeith\.com/);
  });
});

test('32. CLI exit codes: 0 (pass/warn), 1 (error or --fail-on-warning), 2 (usage/missing path/invalid format)', () => {
  withTempDir((dir) => {
    const warnFile = path.join(dir, 'warn.xml');
    fs.writeFileSync(
      warnFile,
      buildCamt053V02({
        txsSummryXml: '<TxsSummry><TtlNtries><NbOfNtries>99</NbOfNtries></TtlNtries></TxsSummry>',
      }),
      'utf8'
    );

    // Warning without --fail-on-warning -> exit 0
    assert.equal(runCli([warnFile]).status, 0);
    // Warning with --fail-on-warning -> exit 1
    assert.equal(runCli(['--fail-on-warning', warnFile]).status, 1);

    // Usage errors -> exit 2
    assert.equal(runCli([]).status, 2);
    assert.equal(runCli(['--format', 'yaml', warnFile]).status, 2);
    assert.equal(runCli([path.join(dir, 'does-not-exist.xml')]).status, 2);

    // Help & version -> exit 0
    const helpRun = runCli(['--help']);
    assert.equal(helpRun.status, 0);
    assert.match(helpRun.stdout, /--summary-csv/);

    const verRun = runCli(['-v']);
    assert.equal(verRun.status, 0);
    assert.match(verRun.stdout, /^camt053-lint v\d+\.\d+\.\d+/);

    // Direct formatReport helper check
    const report = formatReport([lintBuffer(buildCamt053V02())], { format: 'text' });
    assert.match(report, /camt053-lint v/);
    assert.equal(formatExactAmount(10000000000000000n), '1000000000000.00');
  });
});
