#!/usr/bin/env node
/**
 * kosit-zugferd-lint CLI
 * Offline/CI linter for XRechnung 3.0.2, ZUGFeRD 2.3 CII XML, DATEV EXTF v700/v13,
 * and Visual PDF vs Hidden XML IBAN/Total anti-tampering.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliArgs, collectTargetFiles, getPackageVersion } from '../src/shared/cli-utils.mjs';
import {
  formatHtml,
  formatJson,
  formatMarkdown,
  formatSarif,
  formatText,
  summarizeResults,
} from '../src/shared/formatters.mjs';
import { KOSIT_ALLOWED_EXTENSIONS, lintKositFiles } from '../src/kosit/engine.mjs';

const HELP = `kosit-zugferd-lint — Zero-dependency CI linter for XRechnung 3.0.2 (CII & UBL), Peppol BIS Billing 3.0, ZUGFeRD 2.3, DATEV EXTF v700/v13 & PDF/XML anti-tampering

Usage:
  kosit-zugferd-lint [options] <file-or-dir...>

Options:
  -f, --format <fmt>   Output format: text | json | sarif | markdown | html (default: text)
  -o, --output <file>  Write formatted report to a file instead of stdout
  --mode <mode>        Force detector: auto | cii | ubl | datev | pdf (default: auto)
  --strict-german      Enforce XRechnung BR-DE-* rules on generic ZUGFeRD/EN16931/UBL XML
  --strict-peppol      Enforce Peppol BIS Billing 3.0 rules on generic UBL 2.1 XML
  --xml <path>         External CII/UBL XML path to cross-check against a detached PDF
  --skip-embedded-cii  On PDF files, run only Visual-vs-XML anti-tampering (skip XML rules)
  --fail-on-warning    Exit with code 1 if warnings are reported
  --no-promo           Suppress non-intrusive resource links in summary output
  -v, --version        Print version
  -h, --help           Show this help message

Exit Codes:
  0  All files passed (0 errors)
  1  Validation or anti-tampering errors detected
  2  CLI usage or file I/O error

Examples:
  kosit-zugferd-lint invoice.xml datev-extf.csv invoice.pdf
  kosit-zugferd-lint --format sarif -o results.sarif ./invoices/
  kosit-zugferd-lint --format markdown --strict-german ./fixtures/
`;

const VALUE_FLAGS = new Set(['format', 'output', 'mode', 'xml']);
const BOOLEAN_FLAGS = new Set([
  'strict-german',
  'strict-peppol',
  'skip-embedded-cii',
  'fail-on-warning',
  'no-promo',
  'help',
  'version',
]);
const VALID_FORMATS = new Set(['text', 'json', 'sarif', 'markdown', 'md', 'html']);
const VALID_MODES = new Set(['auto', 'cii', 'ubl', 'datev', 'pdf']);

export function main(argv = process.argv.slice(2)) {
  let parsed;
  try {
    parsed = parseCliArgs(argv, VALUE_FLAGS, BOOLEAN_FLAGS);
  } catch (err) {
    console.error(`Error: ${err.message}\nRun "kosit-zugferd-lint --help" for usage.`);
    return 2;
  }

  const { flags, positionals } = parsed;
  const version = getPackageVersion();

  if (flags.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (flags.version) {
    process.stdout.write(`kosit-zugferd-lint v${version}\n`);
    return 0;
  }

  const format = String(flags.format || 'text').toLowerCase();
  if (!VALID_FORMATS.has(format)) {
    console.error(`Error: Invalid --format "${format}". Expected one of: text, json, sarif, markdown, html.`);
    return 2;
  }

  const mode = String(flags.mode || 'auto').toLowerCase();
  if (!VALID_MODES.has(mode)) {
    console.error(`Error: Invalid --mode "${flags.mode}". Expected one of: auto, cii, ubl, datev, pdf.`);
    return 2;
  }

  if (positionals.length === 0) {
    console.error('Error: At least one file or directory path is required.\nRun "kosit-zugferd-lint --help" for usage.');
    return 2;
  }

  if (flags.xml) {
    try {
      const stat = fs.statSync(flags.xml);
      if (!stat.isFile()) {
        console.error(`Error: External XML path must be a regular file: ${flags.xml}`);
        return 2;
      }
    } catch {
      console.error(`Error: External XML file not found: ${flags.xml}`);
      return 2;
    }
  }

  const { files, missing } = collectTargetFiles(positionals, KOSIT_ALLOWED_EXTENSIONS);
  if (missing.length > 0) {
    console.error(`Error: Path(s) not found: ${missing.join(', ')}`);
    return 2;
  }
  if (files.length === 0) {
    console.error('Error: No supported files (.xml, .csv, .extf, .pdf) found in the specified path(s).');
    return 2;
  }

  let results;
  try {
    results = lintKositFiles(files, {
      mode,
      strictGerman: Boolean(flags['strict-german']),
      strictPeppol: Boolean(flags['strict-peppol']),
      externalXmlPath: flags.xml,
      skipEmbeddedCii: Boolean(flags['skip-embedded-cii']),
    });
  } catch (err) {
    console.error(`Error: Failed to read input file: ${err.message}`);
    return 2;
  }

  const fmtOpts = {
    toolName: 'kosit-zugferd-lint',
    version,
    informationUri: 'https://einvoice.joinkeith.com/',
    promoKey: 'kosit',
    noPromo: Boolean(flags['no-promo']),
  };

  let out;
  if (format === 'json') out = formatJson(results, fmtOpts);
  else if (format === 'sarif') out = formatSarif(results, fmtOpts);
  else if (format === 'markdown' || format === 'md') out = formatMarkdown(results, fmtOpts);
  else if (format === 'html') out = formatHtml(results, fmtOpts);
  else out = formatText(results, fmtOpts);

  if (flags.output) {
    try {
      fs.mkdirSync(path.dirname(path.resolve(flags.output)), { recursive: true });
      fs.writeFileSync(flags.output, out, 'utf8');
    } catch (err) {
      console.error(`Error: Failed to write output file "${flags.output}": ${err.message}`);
      return 2;
    }
  } else {
    process.stdout.write(out);
  }

  const summary = summarizeResults(results);
  if (summary.errors > 0) return 1;
  if (flags['fail-on-warning'] && summary.warnings > 0) return 1;
  return 0;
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
