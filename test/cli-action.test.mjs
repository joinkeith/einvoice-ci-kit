import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const KOSIT_BIN = path.join(ROOT, 'bin/kosit-zugferd-lint.mjs');
const DATEV_BIN = path.join(ROOT, 'bin/datev-lint.mjs');
const CAMT_BIN = path.join(ROOT, 'bin/camt053-lint.mjs');
const FEC_BIN = path.join(ROOT, 'bin/fec-lint.mjs');
const QRBILL_BIN = path.join(ROOT, 'bin/qrbill-lint.mjs');
const CBAM_BIN = path.join(ROOT, 'bin/cbam-lint.mjs');
const NACHA_BIN = path.join(ROOT, 'bin/nacha-lint.mjs');
const IRIS_BIN = path.join(ROOT, 'bin/iris-lint.mjs');
const QBO_BIN = path.join(ROOT, 'bin/qbo-ofxlint.mjs');
const ACTION_ENTRY = path.join(ROOT, 'src/kosit/action-entry.mjs');
const FIXTURES = path.join(ROOT, 'test/fixtures');

function runCli(bin, args, env = {}) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
}

describe('kosit-zugferd-lint CLI & GitHub Action E2E', () => {
  it('01. exits 0 on valid XRechnung XML, DATEV EXTF, and Hybrid ZUGFeRD PDF', () => {
    const res = runCli(KOSIT_BIN, [
      path.join(FIXTURES, 'valid-xrechnung-302.xml'),
      path.join(FIXTURES, 'valid-datev-extf.csv'),
      path.join(FIXTURES, 'valid-zugferd-hybrid.pdf'),
    ]);
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.ok(res.stdout.includes('3 passed | 0 failed'));
    assert.ok(res.stdout.includes('https://einvoice.joinkeith.com/'));
    assert.ok(res.stdout.includes('https://einvoice.joinkeith.com/woocommerce/'));
  });

  it('02. respects --no-promo to suppress resource footer links', () => {
    const res = runCli(KOSIT_BIN, ['--no-promo', path.join(FIXTURES, 'valid-xrechnung-302.xml')]);
    assert.equal(res.status, 0);
    assert.ok(!res.stdout.includes('einvoice.joinkeith.com'));
  });

  it('03. exits 1 and emits structured JSON on tampered IBAN PDF + corrupt DATEV', () => {
    const res = runCli(KOSIT_BIN, [
      '--format', 'json',
      path.join(FIXTURES, 'tampered-iban-zugferd.pdf'),
      path.join(FIXTURES, 'invalid-datev-corrupt.csv'),
    ]);
    assert.equal(res.status, 1);
    const data = JSON.parse(res.stdout);
    assert.equal(data.tool, 'kosit-zugferd-lint');
    assert.equal(data.summary.passed, false);
    assert.equal(data.summary.filesFailed, 2);
    assert.ok(data.results[0].findings.some((f) => f.ruleId === 'PDF-TAMPER-001'));
    assert.ok(data.results[0].findings.some((f) => f.ruleId === 'PDF-TAMPER-002'));
    assert.ok(data.results[1].findings.some((f) => f.ruleId === 'DATEV-ENC-001'));
    assert.equal(data.resources.browserValidator, 'https://einvoice.joinkeith.com/');
    assert.equal(data.resources.woocommercePlugin, 'https://einvoice.joinkeith.com/woocommerce/');
  });

  it('04. emits valid SARIF 2.1.0 output with rules and physicalLocations', () => {
    const res = runCli(KOSIT_BIN, [
      '--format', 'sarif',
      path.join(FIXTURES, 'invalid-xrechnung-malformed.xml'),
      path.join(FIXTURES, 'tampered-iban-zugferd.pdf'),
    ]);
    assert.equal(res.status, 1);
    const sarif = JSON.parse(res.stdout);
    assert.equal(sarif.version, '2.1.0');
    assert.ok(sarif.$schema.includes('sarif-2.1.0'));
    assert.equal(sarif.runs.length, 1);
    assert.equal(sarif.runs[0].tool.driver.name, 'kosit-zugferd-lint');
    assert.ok(sarif.runs[0].tool.driver.rules.length >= 2);
    assert.ok(sarif.runs[0].results.length >= 2);
    assert.ok(sarif.runs[0].results[0].locations[0].physicalLocation.region.startLine >= 1);
  });

  it('05. emits GitHub PR-ready Markdown report with tables and soft CTA footer', () => {
    const res = runCli(KOSIT_BIN, [
      '--format', 'markdown',
      path.join(FIXTURES, 'tampered-iban-zugferd.pdf'),
    ]);
    assert.equal(res.status, 1);
    assert.ok(res.stdout.includes('## kosit-zugferd-lint (FAIL)'));
    assert.ok(res.stdout.includes('| Severity | Rule | Line | Message | Recommended Fix |'));
    assert.ok(res.stdout.includes('`PDF-TAMPER-001`'));
    assert.ok(res.stdout.includes('https://einvoice.joinkeith.com/woocommerce/'));
  });

  it('06. exits 2 on missing path or invalid --format', () => {
    const r1 = runCli(KOSIT_BIN, ['/nonexistent/invoice.xml']);
    assert.equal(r1.status, 2);
    const r2 = runCli(KOSIT_BIN, ['--format', 'yaml', path.join(FIXTURES, 'valid-xrechnung-302.xml')]);
    assert.equal(r2.status, 2);
  });

  it('07. executes GitHub Action entry end-to-end: writes SARIF, Markdown, GITHUB_OUTPUT & GITHUB_STEP_SUMMARY', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'einvoice-action-test-'));
    try {
      const ghOut = path.join(tmpDir, 'github_output.txt');
      const ghSummary = path.join(tmpDir, 'github_summary.md');
      const sarifFile = path.join(tmpDir, 'report.sarif');
      const mdFile = path.join(tmpDir, 'pr-comment.md');
      fs.writeFileSync(ghOut, '', 'utf8');
      fs.writeFileSync(ghSummary, '', 'utf8');

      const res = runCli(ACTION_ENTRY, [], {
        INPUT_PATHS: `${path.join(FIXTURES, 'valid-xrechnung-302.xml')}\n${path.join(FIXTURES, 'tampered-iban-zugferd.pdf')}`,
        'INPUT_SARIF-OUTPUT': sarifFile,
        'INPUT_MARKDOWN-OUTPUT': mdFile,
        'INPUT_FAIL-ON-ERROR': 'true',
        GITHUB_OUTPUT: ghOut,
        GITHUB_STEP_SUMMARY: ghSummary,
      });

      assert.equal(res.status, 1);
      assert.ok(res.stdout.includes('::error file='));
      const outText = fs.readFileSync(ghOut, 'utf8');
      assert.ok(outText.includes('passed=false'));
      assert.ok(outText.includes('files-scanned=2'));
      const summaryText = fs.readFileSync(ghSummary, 'utf8');
      assert.ok(summaryText.includes('## kosit-zugferd-lint (FAIL)'));
      const sarif = JSON.parse(fs.readFileSync(sarifFile, 'utf8'));
      assert.equal(sarif.version, '2.1.0');
      assert.ok(fs.readFileSync(mdFile, 'utf8').includes('PDF-TAMPER-001'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('08. GitHub Action exits 0 when fail-on-error=false even with findings', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'einvoice-action-soft-'));
    try {
      const sarifFile = path.join(tmpDir, 'soft.sarif');
      const res = runCli(ACTION_ENTRY, [], {
        INPUT_PATHS: path.join(FIXTURES, 'tampered-iban-zugferd.pdf'),
        'INPUT_SARIF-OUTPUT': sarifFile,
        'INPUT_FAIL-ON-ERROR': 'false',
      });
      assert.equal(res.status, 0);
      assert.ok(fs.existsSync(sarifFile));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('09. writes report to --output file cleanly', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'einvoice-out-test-'));
    try {
      const outPath = path.join(tmpDir, 'out.json');
      const res = runCli(KOSIT_BIN, ['--format', 'json', '-o', outPath, path.join(FIXTURES, 'valid-xrechnung-302.xml')]);
      assert.equal(res.status, 0);
      assert.equal(res.stdout, '');
      const parsed = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      assert.equal(parsed.summary.passed, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('10. prints --help and --version cleanly with exit code 0', () => {
    const h = execFileSync(process.execPath, [KOSIT_BIN, '--help'], { encoding: 'utf8' });
    assert.ok(h.includes('kosit-zugferd-lint'));
    const v = execFileSync(process.execPath, [KOSIT_BIN, '--version'], { encoding: 'utf8' });
    assert.match(v, /^kosit-zugferd-lint v\d+\.\d+\.\d+/);
  });

  it('11. exports unified programmatic API from src/index.mjs cleanly', async () => {
    const api = await import('../src/index.mjs');
    assert.equal(typeof api.lintKositFile, 'function');
    assert.equal(typeof api.lintUblXml, 'function');
    assert.equal(typeof api.lintQboFile, 'function');
    assert.equal(typeof api.lintCamt053File, 'function');
    assert.equal(typeof api.formatCamt053SummaryCsv, 'function');
    assert.equal(typeof api.formatSarif, 'function');
    const xr = api.lintKositFile(path.join(FIXTURES, 'valid-xrechnung-302.xml'));
    assert.equal(xr.findings.length, 0);
    const ubl = api.lintKositFile(path.join(FIXTURES, 'valid-peppol-be-ubl.xml'));
    assert.equal(ubl.findings.length, 0);
    const qbo = api.lintQboFile(path.join(FIXTURES, 'valid-chase.qbo'), { fixPreview: true });
    assert.equal(qbo.findings.length, 0);
    const camt = api.lintCamt053File(path.join(FIXTURES, 'valid-camt053-v08.xml'));
    assert.equal(camt.findings.length, 0);
    assert.ok(api.formatCamt053SummaryCsv([camt]).includes('DE89370400440532013000'));
    assert.equal(typeof api.lintFecFile, 'function');
    assert.equal(typeof api.lintQrBillFile, 'function');
    const fec = api.lintFecFile(path.join(FIXTURES, 'valid-dgfip-fec.txt'));
    assert.equal(fec.findings.length, 0);
    const qrb = api.lintQrBillFile(path.join(FIXTURES, 'valid-swiss-qrbill.spc'));
    assert.equal(qrb.findings.length, 0);
    assert.equal(typeof api.lintCbamFile, 'function');
    assert.equal(typeof api.lintNachaFile, 'function');
    assert.equal(typeof api.lintIrisFile, 'function');
    assert.equal(api.lintCbamFile(path.join(FIXTURES, 'valid-cbam-ledger.csv')).findings.length, 0);
    assert.equal(api.lintNachaFile(path.join(FIXTURES, 'valid-nacha.ach')).findings.length, 0);
    assert.equal(api.lintIrisFile(path.join(FIXTURES, 'valid-iris-1099.csv')).findings.length, 0);
    assert.equal(api.lintIrisFile(path.join(FIXTURES, 'valid-ssa.efw2')).findings.length, 0);
  });

  it('12. kosit-zugferd-lint rejects unknown flags (--strict-germ, --badflag, --foo=bar, -z, -bad) and invalid --mode with exit 2', () => {
    const sample = path.join(FIXTURES, 'valid-peppol-be-ubl.xml');
    const badCases = [
      ['--strict-germ', sample],
      ['--badflag', sample],
      ['--foo=bar', sample],
      ['-z', sample],
      ['-bad', sample],
      ['--strict-german=false', sample],
      ['--mode=unknown', sample],
    ];
    for (const args of badCases) {
      const res = runCli(KOSIT_BIN, args);
      assert.equal(res.status, 2, `Expected exit 2 for ${args.join(' ')}, got ${res.status} stdout=${res.stdout}`);
      assert.ok(res.stderr.length > 0, `Expected stderr error for ${args.join(' ')}`);
      const token = args[0].split('=')[0];
      assert.ok(
        res.stderr.includes(token) || res.stderr.includes('Invalid --mode'),
        `Expected stderr to mention ${token}, got: ${res.stderr}`
      );
    }
    // Verify typo'd flag never silently skips strict-german: real --strict-german fails on BE Peppol without DE contact
    const strictRes = runCli(KOSIT_BIN, ['--strict-german', sample]);
    assert.equal(strictRes.status, 1);
    assert.ok(strictRes.stdout.includes('BR-DE-2'));
  });

  it('13. camt053-lint rejects unknown flags (--badflag, --foo=bar, --summary-csv=1, -x, -bad) with exit 2', () => {
    const sample = path.join(FIXTURES, 'valid-camt053-v08.xml');
    const badCases = [
      ['--badflag', sample],
      ['--foo=bar', sample],
      ['--summary-csv=1', sample],
      ['-x', sample],
      ['-bad', sample],
    ];
    for (const args of badCases) {
      const res = runCli(CAMT_BIN, args);
      assert.equal(res.status, 2, `Expected exit 2 for ${args.join(' ')}, got ${res.status}`);
      assert.ok(res.stderr.includes('--help'), `Expected --help hint in stderr, got: ${res.stderr}`);
      assert.ok(res.stderr.includes(args[0].split('=')[0]), `Expected flag name in stderr: ${res.stderr}`);
    }
  });

  it('14. qbo-ofxlint rejects unknown flags (--badflag, --foo=bar, --fix-preview=true, -x, -bad) with exit 2', () => {
    const sample = path.join(FIXTURES, 'valid-chase.qbo');
    const badCases = [
      ['--badflag', sample],
      ['--foo=bar', sample],
      ['--fix-preview=true', sample],
      ['-x', sample],
      ['-bad', sample],
    ];
    for (const args of badCases) {
      const res = runCli(QBO_BIN, args);
      assert.equal(res.status, 2, `Expected exit 2 for ${args.join(' ')}, got ${res.status}`);
      assert.ok(res.stderr.includes('--help'), `Expected --help hint in stderr, got: ${res.stderr}`);
      assert.ok(res.stderr.includes(args[0].split('=')[0]), `Expected flag name in stderr: ${res.stderr}`);
    }
  });

  it('15. all three CLIs continue to accept all valid option combinations cleanly', () => {
    const r1 = runCli(KOSIT_BIN, [
      '--mode=ubl',
      '--strict-peppol',
      '--fail-on-warning',
      '--no-promo',
      '-f', 'json',
      path.join(FIXTURES, 'valid-peppol-be-ubl.xml'),
    ]);
    assert.equal(r1.status, 0, r1.stdout + r1.stderr);

    const r2 = runCli(CAMT_BIN, [
      '--summary-csv',
      '--fail-on-warning',
      '--no-promo',
      path.join(FIXTURES, 'valid-camt053-v08.xml'),
    ]);
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
    assert.ok(r2.stdout.includes('StatementId,IBAN'));

    const r3 = runCli(QBO_BIN, [
      '--fix-preview',
      '--opening', '1000.00',
      '--no-promo',
      '--format=json',
      path.join(FIXTURES, 'valid-chase.qbo'),
    ]);
    assert.equal(r3.status, 0, r3.stdout + r3.stderr);
  });

  it('16. datev-lint CLI supports text/json/sarif/markdown and strictly rejects unknown flags with exit 2', () => {
    const validCsv = path.join(FIXTURES, 'valid-datev-extf.csv');
    const badCsv = path.join(FIXTURES, 'invalid-datev-corrupt.csv');

    const okRes = runCli(DATEV_BIN, ['--format', 'json', validCsv]);
    assert.equal(okRes.status, 0, okRes.stdout + okRes.stderr);
    assert.equal(JSON.parse(okRes.stdout).tool, 'datev-lint');

    const sarifRes = runCli(DATEV_BIN, ['--format', 'sarif', badCsv]);
    assert.equal(sarifRes.status, 1);
    const sarif = JSON.parse(sarifRes.stdout);
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.runs[0].tool.driver.name, 'datev-lint');
    assert.ok(sarif.runs[0].results.some((r) => r.ruleId === 'DATEV-ENC-001'));

    for (const bad of [['--badflag', validCsv], ['--foo=bar', validCsv], ['-z', validCsv], ['--no-promo=1', validCsv]]) {
      const r = runCli(DATEV_BIN, bad);
      assert.equal(r.status, 2);
      assert.ok(r.stderr.includes(bad[0].split('=')[0]));
      assert.ok(r.stderr.includes('--help'));
    }
  });

  it('17. all 8 EU & US compliance CLIs emit valid SARIF 2.1.0 JSON via --format sarif', () => {
    const checks = [
      { bin: KOSIT_BIN, file: path.join(FIXTURES, 'valid-xrechnung-302.xml'), tool: 'kosit-zugferd-lint' },
      { bin: DATEV_BIN, file: path.join(FIXTURES, 'valid-datev-extf.csv'), tool: 'datev-lint' },
      { bin: CAMT_BIN, file: path.join(FIXTURES, 'valid-camt053-v08.xml'), tool: 'camt053-lint' },
      { bin: FEC_BIN, file: path.join(FIXTURES, 'valid-dgfip-fec.txt'), tool: 'fec-lint' },
      { bin: QRBILL_BIN, file: path.join(FIXTURES, 'valid-swiss-qrbill.spc'), tool: 'qrbill-lint' },
      { bin: CBAM_BIN, file: path.join(FIXTURES, 'valid-cbam-ledger.csv'), tool: 'cbam-lint' },
      { bin: NACHA_BIN, file: path.join(FIXTURES, 'valid-nacha.ach'), tool: 'nacha-lint' },
      { bin: IRIS_BIN, file: path.join(FIXTURES, 'valid-iris-1099.csv'), tool: 'iris-lint' },
    ];
    for (const c of checks) {
      const res = runCli(c.bin, ['--format', 'sarif', c.file]);
      assert.equal(res.status, 0, `${c.tool} failed: ${res.stdout} ${res.stderr}`);
      const sarif = JSON.parse(res.stdout);
      assert.equal(sarif.version, '2.1.0');
      assert.ok(sarif.$schema.includes('sarif-2.1.0'));
      assert.equal(sarif.runs[0].tool.driver.name, c.tool);
      assert.deepEqual(sarif.runs[0].results, []);
    }
  });

  it('18. GitHub Action auto-routes all 8 EU & US compliance formats in one run and produces unified SARIF 2.1.0', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'einvoice-action-v13-'));
    try {
      const sarifFile = path.join(tmpDir, 'eu-us-8in1.sarif');
      const ghOut = path.join(tmpDir, 'gh_out.txt');
      fs.writeFileSync(ghOut, '', 'utf8');

      const allNine = [
        path.join(FIXTURES, 'valid-xrechnung-302-ubl.xml'),
        path.join(FIXTURES, 'valid-datev-extf.csv'),
        path.join(FIXTURES, 'valid-camt053-v08.xml'),
        path.join(FIXTURES, 'valid-dgfip-fec.txt'),
        path.join(FIXTURES, 'valid-swiss-qrbill.spc'),
        path.join(FIXTURES, 'valid-cbam-ledger.csv'),
        path.join(FIXTURES, 'valid-nacha.ach'),
        path.join(FIXTURES, 'valid-iris-1099.csv'),
        path.join(FIXTURES, 'valid-ssa.efw2'),
      ].join('\n');

      const res = runCli(ACTION_ENTRY, [], {
        INPUT_PATHS: allNine,
        'INPUT_SARIF-OUTPUT': sarifFile,
        'INPUT_FAIL-ON-ERROR': 'true',
        GITHUB_OUTPUT: ghOut,
      });
      assert.equal(res.status, 0, res.stdout + res.stderr);
      const out = fs.readFileSync(ghOut, 'utf8');
      assert.ok(out.includes('passed=true'));
      assert.ok(out.includes('files-scanned=9'));
      const sarif = JSON.parse(fs.readFileSync(sarifFile, 'utf8'));
      assert.equal(sarif.version, '2.1.0');
      assert.equal(sarif.runs[0].results.length, 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
