/**
 * v1.4.0 Open-Core PLG Ecosystem Tests:
 * - Self-contained dark-theme & printable HTML audit report (--format html) across all 9 CLIs
 * - Strict XSS escaping, zero external CDN/network references, @media print rules, --no-promo
 * - GitHub Action html-output & html-file output integration
 * - DevOps onboarding artifacts (.pre-commit-hooks.yaml, Dockerfile, compliance-gate.yml)
 * - 8-Standard examples/ paired valid/invalid specimens & `npm run demo:all` end-to-end verification
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { formatHtml, escapeHtml } from '../src/shared/formatters.mjs';
import { DEMO_CASES, runDemoAll } from '../scripts/demo-all.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BIN = path.join(ROOT, 'bin');
const FIX = path.join(ROOT, 'test', 'fixtures');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function runNode(scriptPath, args = [], envExtra = {}) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...envExtra },
  });
}

describe('v1.4.0: Self-contained printable HTML Audit Report (--format html)', () => {
  it('1. formatHtml emits valid HTML5 document with dark theme, @media print, KPI cards, and zero external CDN links', () => {
    const html = formatHtml(
      [
        {
          file: 'invoices/sample.xml',
          detector: 'xrechnung-cii',
          findings: [
            {
              severity: 'error',
              ruleId: 'BR-DE-15',
              line: 14,
              column: 5,
              message: 'Missing BT-10 BuyerReference.',
              hint: 'Add <ram:BuyerReference>Leitweg-ID</ram:BuyerReference>.',
            },
            {
              severity: 'warning',
              ruleId: 'BR-DE-17',
              line: 6,
              column: 3,
              message: 'TypeCode 386 triggers warning.',
              hint: 'Prefer TypeCode 380.',
            },
          ],
        },
      ],
      {
        toolName: 'kosit-zugferd-lint',
        version: '1.4.0',
        promoKey: 'kosit',
        generatedAt: '2026-12-27T00:00:00.000Z',
      }
    );

    assert.match(html, /^<!DOCTYPE html>/);
    assert.ok(html.includes('<html lang="en">'));
    assert.ok(html.includes('@media print'));
    assert.ok(html.includes('window.print()'));
    assert.ok(html.includes('status-fail'));
    assert.ok(html.includes('BR-DE-15'));
    assert.ok(html.includes('BR-DE-17'));
    assert.ok(html.includes('L14:5'));
    assert.ok(html.includes('https://einvoice.joinkeith.com/'));
    assert.ok(html.includes('https://einvoice.joinkeith.com/woocommerce/'));
    // Zero external stylesheet/script CDN imports
    assert.doesNotMatch(html, /<link\s+[^>]*href=["']https?:/i);
    assert.doesNotMatch(html, /<script\s+[^>]*src=["']https?:/i);
    assert.doesNotMatch(html, /@import\s+url\(/i);
  });

  it('2. formatHtml strictly escapes XSS payloads in file paths, rule IDs, messages, hints, and fixPreview', () => {
    const xss = `<script>alert("xss")</script><img src=x onerror='pwn()'>`;
    const html = formatHtml(
      [
        {
          file: `evil/${xss}.xml`,
          detector: `det-${xss}`,
          findings: [
            {
              severity: 'error',
              ruleId: `RULE-${xss}`,
              line: 1,
              column: 1,
              message: `Bad value: ${xss}`,
              hint: `Fix: ${xss}`,
            },
          ],
          fixPreview: [
            { line: 2, reason: xss, before: `<NAME>${xss}</NAME>`, after: `<NAME>safe</NAME>` },
          ],
          totalFixableLines: 1,
        },
      ],
      { toolName: 'qbo-ofxlint', version: '1.4.0', promoKey: 'qbo' }
    );

    assert.ok(!html.includes('<script>alert('), 'raw <script> must never appear');
    assert.ok(!html.includes("<img src=x onerror='pwn()'>"), 'raw <img> must never appear');
    assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
    assert.ok(html.includes('Read-Only Fix Preview'));
  });

  it('3. escapeHtml escapes all 5 critical HTML metacharacters', () => {
    assert.equal(escapeHtml(`& < > " '`), '&amp; &lt; &gt; &quot; &#39;');
  });

  it('4. formatHtml renders clean PASS state and omits promo footer when noPromo=true', () => {
    const html = formatHtml(
      [{ file: 'clean.csv', detector: 'EU-CBAM', findings: [] }],
      { toolName: 'cbam-lint', version: '1.4.0', promoKey: 'cbam', noPromo: true }
    );
    assert.ok(html.includes('status-pass'));
    assert.ok(html.includes('No compliance, arithmetic, or structural issues detected.'));
    assert.ok(!html.includes('<footer class="panel promo-footer">'));
    assert.ok(!html.includes('cbam.joinkeith.com'));
  });

  it('5. formatHtml handles empty file list gracefully', () => {
    const html = formatHtml([], { toolName: 'fec-lint', version: '1.4.0', promoKey: 'fec' });
    assert.ok(html.includes('No files were scanned.'));
    assert.ok(html.includes('https://fec.joinkeith.com/'));
  });

  const CLI_HTML_MATRIX = [
    ['kosit-zugferd-lint.mjs', 'valid-xrechnung-302.xml', 'https://einvoice.joinkeith.com/'],
    ['datev-lint.mjs', 'valid-datev-extf.csv', 'https://einvoice.joinkeith.com/'],
    ['camt053-lint.mjs', 'valid-camt053-v08.xml', 'https://banklatch.joinkeith.com/'],
    ['fec-lint.mjs', 'valid-dgfip-fec.txt', 'https://fec.joinkeith.com/'],
    ['qrbill-lint.mjs', 'valid-swiss-qrbill.spc', 'https://qrbill.joinkeith.com/'],
    ['cbam-lint.mjs', 'valid-cbam-ledger.csv', 'https://cbam.joinkeith.com/'],
    ['nacha-lint.mjs', 'valid-nacha.ach', 'https://nacha.joinkeith.com/'],
    ['iris-lint.mjs', 'valid-iris-1099.csv', 'https://iris.joinkeith.com/'],
    ['qbo-ofxlint.mjs', 'valid-chase.qbo', 'https://banklatch.joinkeith.com/'],
  ];

  CLI_HTML_MATRIX.forEach(([binFile, fixture, expectedPromo], idx) => {
    it(`${6 + idx}. ${binFile} supports --format html with workbench CTA (${expectedPromo}) and --no-promo`, () => {
      const res = runNode(path.join(BIN, binFile), ['--format', 'html', path.join(FIX, fixture)]);
      assert.equal(res.status, 0, `${binFile} stderr: ${res.stderr}`);
      assert.match(res.stdout, /^<!DOCTYPE html>/);
      assert.ok(res.stdout.includes('@media print'));
      assert.ok(res.stdout.includes(expectedPromo), `${binFile} should link ${expectedPromo}`);

      const resNoPromo = runNode(path.join(BIN, binFile), [
        '--format',
        'html',
        '--no-promo',
        path.join(FIX, fixture),
      ]);
      assert.equal(resNoPromo.status, 0);
      assert.ok(!resNoPromo.stdout.includes('<footer class="panel promo-footer">'), `${binFile} --no-promo should omit footer`);
      assert.ok(!resNoPromo.stdout.includes(expectedPromo), `${binFile} --no-promo should omit ${expectedPromo}`);
    });
  });

  it('15. --format html writes cleanly to -o <file> without stdout pollution and exits 1 on failing file', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'einvoice-html-out-'));
    try {
      const outHtml = path.join(tmpDir, 'audit.html');
      const res = runNode(path.join(BIN, 'datev-lint.mjs'), [
        '--format',
        'html',
        '-o',
        outHtml,
        path.join(FIX, 'invalid-datev-corrupt.csv'),
      ]);
      assert.equal(res.status, 1);
      assert.equal(res.stdout, '');
      const written = fs.readFileSync(outHtml, 'utf8');
      assert.match(written, /^<!DOCTYPE html>/);
      assert.ok(written.includes('status-fail'));
      assert.ok(written.includes('DATEV-ENC-001'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('16. all 9 CLIs still reject invalid --format values with exit code 2 and list html in error/help', () => {
    for (const [binFile] of CLI_HTML_MATRIX) {
      const help = runNode(path.join(BIN, binFile), ['--help']);
      assert.equal(help.status, 0);
      assert.ok(help.stdout.includes('html'), `${binFile} --help should mention html`);

      const bad = runNode(path.join(BIN, binFile), ['--format', 'pdf-magic', path.join(FIX, 'valid-cbam-ledger.csv')]);
      assert.equal(bad.status, 2, `${binFile} should exit 2 on invalid --format`);
      assert.ok(bad.stderr.includes('html'), `${binFile} invalid format error should list html`);
    }
  });

  it('17. GitHub Action action-entry.mjs writes html-output file and emits html-file in GITHUB_OUTPUT', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'einvoice-action-html-'));
    try {
      const sarifPath = path.join(tmpDir, 'out.sarif');
      const htmlPath = path.join(tmpDir, 'audit-report.html');
      const ghOut = path.join(tmpDir, 'gh-out.txt');
      fs.writeFileSync(ghOut, '', 'utf8');

      const res = runNode(path.join(ROOT, 'src', 'kosit', 'action-entry.mjs'), [], {
        INPUT_PATHS: [
          path.join(FIX, 'valid-xrechnung-302.xml'),
          path.join(FIX, 'valid-cbam-ledger.csv'),
          path.join(FIX, 'valid-nacha.ach'),
          path.join(FIX, 'valid-iris-1099.csv'),
        ].join('\n'),
        INPUT_FORMAT: 'html',
        'INPUT_SARIF-OUTPUT': sarifPath,
        'INPUT_HTML-OUTPUT': htmlPath,
        GITHUB_OUTPUT: ghOut,
      });

      assert.equal(res.status, 0, res.stderr);
      assert.match(res.stdout, /^<!DOCTYPE html>/);
      assert.ok(fs.existsSync(htmlPath));
      const html = fs.readFileSync(htmlPath, 'utf8');
      assert.ok(html.includes('status-pass'));
      assert.ok(html.includes('valid-nacha.ach'));
      const ghOutText = fs.readFileSync(ghOut, 'utf8');
      assert.ok(ghOutText.includes(`html-file=${htmlPath}`));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('v1.4.0: Zero-Config DevOps Onboarding Artifacts', () => {
  it('18. .pre-commit-hooks.yaml defines all 9 compliance hooks with language: node and matching package.json bin entries', () => {
    const yaml = fs.readFileSync(path.join(ROOT, '.pre-commit-hooks.yaml'), 'utf8');
    const expectedIds = [
      'einvoice-lint',
      'datev-lint',
      'camt053-lint',
      'fec-lint',
      'qrbill-lint',
      'cbam-lint',
      'nacha-lint',
      'iris-lint',
      'qbo-ofxlint',
    ];
    for (const id of expectedIds) {
      assert.ok(yaml.includes(`- id: ${id}`), `missing pre-commit hook id: ${id}`);
      assert.ok(yaml.includes(`entry: ${id}`), `missing pre-commit entry: ${id}`);
      assert.ok(PKG.bin[id], `package.json bin missing ${id}`);
    }
    const langMatches = yaml.match(/language:\s*node/g) || [];
    assert.equal(langMatches.length, expectedIds.length);
  });

  it('19. Dockerfile uses node:22-alpine, performs zero network npm install, runs as non-root USER node, and symlinks all 10 CLI bins', () => {
    const df = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
    const nonComments = df.split(/\r?\n/).filter((l) => !l.trim().startsWith('#')).join('\n');
    assert.ok(df.includes('FROM node:22-alpine'));
    assert.ok(!/\bnpm\s+(install|ci)\b/i.test(nonComments), 'Dockerfile must remain zero-network (no npm install)');
    assert.ok(df.includes('USER node'));
    assert.ok(df.includes('ENTRYPOINT ["einvoice-lint"]'));
    for (const binName of Object.keys(PKG.bin)) {
      assert.ok(df.includes(`/usr/local/bin/${binName}`), `Dockerfile missing symlink for ${binName}`);
    }
    assert.ok(fs.existsSync(path.join(ROOT, '.dockerignore')));
  });

  it('20. .github/workflows/compliance-gate.yml provides reusable workflow_call with SARIF 2.1.0 + HTML Audit Report artifact upload', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'compliance-gate.yml'), 'utf8');
    assert.ok(wf.includes('workflow_call:'));
    assert.ok(wf.includes('html-output:'));
    assert.ok(wf.includes('sarif-output:'));
    assert.ok(wf.includes('github/codeql-action/upload-sarif@v3'));
    assert.ok(wf.includes('actions/upload-artifact@v4'));
    assert.ok(wf.includes('compliance-audit-report.html'));
  });

  it('21. package.json stays at 0 runtime/dev dependencies and version 1.4.1 with demo:all script', () => {
    assert.equal(PKG.version, '1.4.1');
    assert.equal(PKG.dependencies, undefined);
    assert.equal(PKG.devDependencies, undefined);
    assert.equal(PKG.scripts['demo:all'], 'node scripts/demo-all.mjs');
  });
});

describe('v1.4.0: 8-Standard examples/ & npm run demo:all Showcase', () => {
  it('22. examples/README.md exists and all 8 standard valid + invalid files exist on disk', () => {
    assert.ok(fs.existsSync(path.join(ROOT, 'examples', 'README.md')));
    assert.equal(DEMO_CASES.length, 8);
    for (const c of DEMO_CASES) {
      for (const rel of [...c.valid, ...c.invalid]) {
        const full = path.join(ROOT, 'examples', rel);
        assert.ok(fs.existsSync(full), `missing example file: examples/${rel}`);
      }
    }
  });

  // 8 individual standard verification tests (tests 23..30)
  const demoRun = runDemoAll();
  DEMO_CASES.forEach((c, idx) => {
    it(`${23 + idx}. examples/${c.id} (${c.cli}): valid PASSES (0 err) and invalid is BLOCKED with real rules`, () => {
      const row = demoRun.rows[idx];
      assert.equal(row.validPassed, true, `${c.id} valid specimen had ${row.validErrors} unexpected error(s)`);
      assert.equal(row.invalidBlocked, true, `${c.id} invalid specimen was not blocked`);
      assert.ok(row.caughtRules.length >= 1, `${c.id} should report caught rule IDs`);
      assert.equal(row.ok, true);
    });
  });

  it('31. node scripts/demo-all.mjs exits 0 and prints 8/8 verified matrix with workbench links', () => {
    const res = runNode(path.join(ROOT, 'scripts', 'demo-all.mjs'));
    assert.equal(res.status, 0, res.stderr);
    assert.ok(res.stdout.includes('8/8 standards verified'));
    assert.ok(res.stdout.includes('https://cbam.joinkeith.com/'));
    assert.ok(res.stdout.includes('https://nacha.joinkeith.com/'));
    assert.ok(res.stdout.includes('https://iris.joinkeith.com/'));
  });

  it('32. node scripts/demo-all.mjs --json returns structured 8-standard matrix', () => {
    const res = runNode(path.join(ROOT, 'scripts', 'demo-all.mjs'), ['--json']);
    assert.equal(res.status, 0);
    const data = JSON.parse(res.stdout);
    assert.equal(data.ok, true);
    assert.equal(data.standards.length, 8);
    assert.ok(data.standards.every((s) => s.validPassed && s.invalidBlocked));
  });

  it('33. node scripts/demo-all.mjs --html writes a self-contained printable 8-standard HTML audit report', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'einvoice-demo-html-'));
    try {
      const outHtml = path.join(tmpDir, 'demo-audit.html');
      const res = runNode(path.join(ROOT, 'scripts', 'demo-all.mjs'), ['--html', outHtml]);
      assert.equal(res.status, 0, res.stderr);
      const html = fs.readFileSync(outHtml, 'utf8');
      assert.match(html, /^<!DOCTYPE html>/);
      assert.ok(html.includes('@media print'));
      assert.ok(html.includes('valid-xrechnung-302.xml'));
      assert.ok(html.includes('invalid-nacha-bad-aba-hash.ach'));
      assert.ok(html.includes('invalid-cbam-over50t-badcn.csv'));
      assert.ok(html.includes('invalid-iris-fake-tin-obbba.csv'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('34. scripts/demo-all.mjs rejects unknown CLI flags fail-closed with exit code 2', () => {
    const res = runNode(path.join(ROOT, 'scripts', 'demo-all.mjs'), ['--unknown-flag']);
    assert.equal(res.status, 2);
    assert.ok(res.stderr.includes('Unknown option'));
  });
});
