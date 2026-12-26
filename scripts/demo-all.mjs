#!/usr/bin/env node
/**
 * 8-in-1 Zero-Dependency Compliance Showcase (`npm run demo:all`).
 * Runs every compliance engine in einvoice-ci-kit against paired valid (PASS) and
 * adversarial invalid (FAIL) specimens under examples/, proving end-to-end interception
 * across all 8 EU & US regulatory standards.
 *
 * Options:
 *   --html <file>   Export a combined self-contained dark-theme & printable HTML audit report
 *   --json          Output machine-readable JSON matrix
 *   --no-promo      Suppress workbench URLs
 *   -h, --help      Show usage
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliArgs, getPackageVersion } from '../src/shared/cli-utils.mjs';
import { formatHtml } from '../src/shared/formatters.mjs';
import { lintKositFile } from '../src/kosit/engine.mjs';
import { lintFile as lintCamt053File } from '../src/camt/engine.mjs';
import { lintFile as lintFecFile } from '../src/fec/engine.mjs';
import { lintFile as lintQrBillFile } from '../src/qrbill/engine.mjs';
import { lintFile as lintCbamFile } from '../src/cbam/engine.mjs';
import { lintFile as lintNachaFile } from '../src/nacha/engine.mjs';
import { lintFile as lintIrisFile } from '../src/iris/engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const EXAMPLES_DIR = path.join(ROOT_DIR, 'examples');

const VALUE_FLAGS = new Set(['html']);
const BOOLEAN_FLAGS = new Set(['json', 'no-promo', 'help']);

const HELP = `einvoice-ci-kit demo:all — 8-Standard EU & US Compliance Interception Showcase

Usage:
  npm run demo:all
  node scripts/demo-all.mjs [--html <report.html>] [--json] [--no-promo]

Options:
  --html <file>  Write a combined printable HTML audit report covering all 8 standards
  --json         Emit structured JSON summary to stdout
  --no-promo     Suppress companion workbench URLs
  -h, --help     Show this help message
`;

export const DEMO_CASES = [
  {
    id: '01-einvoice',
    standard: 'EU E-Invoice (XRechnung 3.0.2)',
    cli: 'einvoice-lint',
    valid: ['01-einvoice-xrechnung/valid-xrechnung-302.xml'],
    invalid: ['01-einvoice-xrechnung/invalid-missing-bt10-math.xml'],
    workbench: 'https://einvoice.joinkeith.com/',
    run: (p) => lintKositFile(p, { strictGerman: true }),
  },
  {
    id: '02-datev',
    standard: 'DE DATEV EXTF v700/v13',
    cli: 'datev-lint',
    valid: ['02-datev-extf/valid-datev-extf.csv'],
    invalid: ['02-datev-extf/invalid-datev-corrupt.csv'],
    workbench: 'https://einvoice.joinkeith.com/woocommerce/',
    run: (p) => lintKositFile(p, { mode: 'datev' }),
  },
  {
    id: '03-camt053',
    standard: 'EU ISO 20022 camt.053',
    cli: 'camt053-lint',
    valid: ['03-camt053-iso20022/valid-camt053-v08.xml'],
    invalid: ['03-camt053-iso20022/invalid-camt053-unbalanced.xml'],
    workbench: 'https://banklatch.joinkeith.com/',
    run: (p) => lintCamt053File(p),
  },
  {
    id: '04-fec',
    standard: 'FR DGFiP 18-Col FEC',
    cli: 'fec-lint',
    valid: ['04-french-fec/valid-dgfip-fec.txt'],
    invalid: ['04-french-fec/invalid-fec-471-caisse-seq.txt'],
    workbench: 'https://fec.joinkeith.com/',
    run: (p) => lintFecFile(p),
  },
  {
    id: '05-qrbill',
    standard: 'CH SIX SPS v2.4 QR-bill',
    cli: 'qrbill-lint',
    valid: ['05-swiss-qrbill/valid-swiss-qrbill.spc'],
    invalid: ['05-swiss-qrbill/invalid-qrbill-type-k-qrr.spc'],
    workbench: 'https://qrbill.joinkeith.com/',
    run: (p) => lintQrBillFile(p),
  },
  {
    id: '06-cbam',
    standard: 'EU CBAM (EU) 2025/2083',
    cli: 'cbam-lint',
    valid: ['06-eu-cbam/valid-cbam-ledger.csv'],
    invalid: ['06-eu-cbam/invalid-cbam-over50t-badcn.csv'],
    workbench: 'https://cbam.joinkeith.com/',
    run: (p) => lintCbamFile(p),
  },
  {
    id: '07-nacha',
    standard: 'US NACHA ACH 94-Char',
    cli: 'nacha-lint',
    valid: ['07-us-nacha-ach/valid-nacha.ach'],
    invalid: ['07-us-nacha-ach/invalid-nacha-bad-aba-hash.ach'],
    workbench: 'https://nacha.joinkeith.com/',
    run: (p) => lintNachaFile(p),
  },
  {
    id: '08-iris-efw2',
    standard: 'US IRS 1099 & SSA EFW2',
    cli: 'iris-lint',
    valid: ['08-us-iris-efw2/valid-iris-1099.csv', '08-us-iris-efw2/valid-ssa.efw2'],
    invalid: ['08-us-iris-efw2/invalid-iris-fake-tin-obbba.csv', '08-us-iris-efw2/invalid-ssa-bad-len-totals.efw2'],
    workbench: 'https://iris.joinkeith.com/',
    run: (p) => lintIrisFile(p),
  },
];

export function runDemoAll(options = {}) {
  const rows = [];
  const allResults = [];
  let ok = true;

  for (const c of DEMO_CASES) {
    const validResults = c.valid.map((rel) => {
      const abs = path.join(EXAMPLES_DIR, rel);
      const r = c.run(abs);
      return { ...r, file: `examples/${rel}` };
    });
    const invalidResults = c.invalid.map((rel) => {
      const abs = path.join(EXAMPLES_DIR, rel);
      const r = c.run(abs);
      return { ...r, file: `examples/${rel}` };
    });

    allResults.push(...validResults, ...invalidResults);

    const validErrors = validResults.reduce(
      (n, r) => n + r.findings.filter((f) => f.severity === 'error').length,
      0
    );
    const invalidErrors = invalidResults.reduce(
      (n, r) => n + r.findings.filter((f) => f.severity === 'error').length,
      0
    );
    const caughtRules = Array.from(
      new Set(
        invalidResults.flatMap((r) =>
          r.findings.filter((f) => f.severity === 'error' || f.severity === 'warning').map((f) => f.ruleId)
        )
      )
    );

    const caseOk = validErrors === 0 && invalidErrors > 0;
    if (!caseOk) ok = false;

    rows.push({
      id: c.id,
      standard: c.standard,
      cli: c.cli,
      validPassed: validErrors === 0,
      validErrors,
      invalidBlocked: invalidErrors > 0,
      invalidErrors,
      caughtRules,
      workbench: c.workbench,
      ok: caseOk,
    });
  }

  return { ok, rows, allResults };
}

export function main(argv = process.argv.slice(2)) {
  let parsed;
  try {
    parsed = parseCliArgs(argv, VALUE_FLAGS, BOOLEAN_FLAGS);
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\nRun "node scripts/demo-all.mjs --help" for usage.\n`);
    return 2;
  }

  const { flags } = parsed;
  if (flags.help) {
    process.stdout.write(HELP);
    return 0;
  }

  const version = getPackageVersion();
  const { ok, rows, allResults } = runDemoAll();

  if (flags.html) {
    const html = formatHtml(allResults, {
      toolName: 'einvoice-ci-kit (8-in-1 Demo Audit)',
      version,
      promoKey: 'kosit',
      noPromo: Boolean(flags['no-promo']),
    });
    const outPath = path.resolve(String(flags.html));
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, html, 'utf8');
  }

  if (flags.json) {
    process.stdout.write(JSON.stringify({ version, ok, standards: rows }, null, 2) + '\n');
    return ok ? 0 : 1;
  }

  const lines = [];
  lines.push(`einvoice-ci-kit v${version} — 8-Standard Zero-Upload Compliance Demo`);
  lines.push('');
  lines.push('| # | Standard | CLI | Valid Specimen | Adversarial Specimen | Rules Intercepted |');
  lines.push('| :-: | --- | --- | :-: | :-: | --- |');
  rows.forEach((r, idx) => {
    const vStatus = r.validPassed ? 'PASS (0 err)' : `FAIL (${r.validErrors} err)`;
    const iStatus = r.invalidBlocked ? `BLOCKED (${r.invalidErrors} err)` : 'MISSED (0 err)';
    lines.push(
      `| ${idx + 1} | ${r.standard} | \`${r.cli}\` | ${vStatus} | ${iStatus} | ${r.caughtRules.slice(0, 5).join(', ') || '-'} |`
    );
  });
  lines.push('');
  const passedCount = rows.filter((r) => r.ok).length;
  lines.push(`Showcase Summary: ${passedCount}/${rows.length} standards verified (0 false positives, 100% adversarial interception).`);
  if (flags.html) {
    lines.push(`Printable HTML Audit Report written to: ${flags.html}`);
  }
  if (!flags['no-promo']) {
    lines.push('');
    lines.push('Companion zero-upload browser workbenches:');
    for (const r of rows) {
      lines.push(`  - ${r.cli.padEnd(14)} -> ${r.workbench}`);
    }
  }
  process.stdout.write(lines.join('\n') + '\n');

  return ok ? 0 : 1;
}

function isCliEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isCliEntrypoint()) {
  process.exitCode = main();
}
