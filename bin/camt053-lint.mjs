#!/usr/bin/env node
/**
 * camt053-lint CLI — Zero-dependency ISO 20022 camt.053 (001.02 / 001.08+)
 * bank statement validator, exact BigInt balance reconciler, and accounting CSV exporter.
 *
 * Exit codes:
 *   0 = All scanned files passed (0 errors; and 0 warnings when --fail-on-warning is set)
 *   1 = One or more error findings detected (or warning with --fail-on-warning)
 *   2 = CLI usage, invalid option, or I/O error
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseCliArgs,
  collectTargetFiles,
  getPackageVersion,
} from '../src/shared/cli-utils.mjs';
import {
  TOOL_NAME,
  ALLOWED_EXTS,
  lintFiles,
  formatReport,
  formatSummaryCsv,
  summarizeResults,
} from '../src/camt/engine.mjs';

const VALID_FORMATS = new Set(['text', 'json', 'sarif', 'markdown', 'md', 'html']);
const VALUE_FLAGS = new Set(['format', 'output']);
const BOOLEAN_FLAGS = new Set(['summary-csv', 'fail-on-warning', 'no-promo', 'help', 'version']);

function printHelp(version) {
  const text = `${TOOL_NAME} v${version}
Zero-dependency ISO 20022 camt.053 (001.02 / 001.08+) bank statement linter & exact reconciler.

Usage:
  camt053-lint [options] <file-or-dir> [...]

Options:
  -f, --format <fmt>   Output format: text | json | sarif | markdown | html | html (default: text)
      --summary-csv    Output read-only RFC-4180 accounting CSV to stdout (or -o file)
  -o, --output <file>  Write output to a file instead of stdout
      --fail-on-warning Exit with code 1 if any warning findings are reported
      --no-promo       Suppress footer resource tip
  -h, --help           Show this help message
  -v, --version        Print version and exit

Exit codes:
  0  All scanned files passed with 0 errors
  1  Validation errors detected (or warnings with --fail-on-warning)
  2  CLI usage, invalid option, or I/O error

Examples:
  camt053-lint statement.xml
  camt053-lint --summary-csv statement.xml > transactions.csv
  camt053-lint --format sarif -o camt053.sarif ./statements/
`;
  process.stdout.write(text);
}

/**
 * Write concise validation summary to stderr when --summary-csv is active
 * so stdout remains strictly pure RFC-4180 CSV for downstream pipelines.
 * @param {Array<object>} results
 * @param {object} summary
 */
function writeCsvValidationSummaryToStderr(results, summary) {
  if (summary.errors === 0 && summary.warnings === 0) return;
  process.stderr.write(
    `${TOOL_NAME}: ${summary.errors} error(s), ${summary.warnings} warning(s) across ${summary.filesScanned} file(s).\n`
  );
  for (const r of results) {
    for (const f of r.findings) {
      if (f.severity === 'error' || f.severity === 'warning') {
        const loc = f.line ? `L${f.line}` : '-';
        process.stderr.write(`  ${f.severity.toUpperCase()} [${f.ruleId}] ${r.file} (${loc}): ${f.message}\n`);
      }
    }
  }
}

export function main(argv = process.argv.slice(2)) {
  const version = getPackageVersion();
  let parsed;
  try {
    parsed = parseCliArgs(argv, VALUE_FLAGS, BOOLEAN_FLAGS);
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\nRun "${TOOL_NAME} --help" for usage.\n`);
    return 2;
  }

  const { flags, positionals } = parsed;

  if (flags.help) {
    printHelp(version);
    return 0;
  }

  if (flags.version) {
    process.stdout.write(`${TOOL_NAME} v${version}\n`);
    return 0;
  }

  const format = typeof flags.format === 'string' ? flags.format.toLowerCase() : 'text';
  if (!VALID_FORMATS.has(format)) {
    process.stderr.write(`Error: Invalid --format "${flags.format}". Expected text, json, sarif, markdown, or html.\n`);
    return 2;
  }

  if (positionals.length === 0) {
    process.stderr.write(`Error: No input files or directories provided.\nRun "${TOOL_NAME} --help" for usage.\n`);
    return 2;
  }

  const { files, missing } = collectTargetFiles(positionals, ALLOWED_EXTS);
  if (missing.length > 0) {
    process.stderr.write(`Error: Path(s) not found: ${missing.join(', ')}\n`);
    return 2;
  }

  if (files.length === 0) {
    process.stderr.write(`Error: No .xml or .camt files found in target path(s).\n`);
    return 2;
  }

  let results;
  try {
    results = lintFiles(files);
  } catch (err) {
    process.stderr.write(`Error: Failed to scan files: ${err.message}\n`);
    return 2;
  }

  const summary = summarizeResults(results);
  const isSummaryCsv = Boolean(flags['summary-csv']);
  const outputText = isSummaryCsv
    ? formatSummaryCsv(results)
    : formatReport(results, {
        format,
        version,
        noPromo: Boolean(flags['no-promo']),
      });

  if (isSummaryCsv) {
    writeCsvValidationSummaryToStderr(results, summary);
  }

  if (flags.output) {
    try {
      const outPath = path.resolve(String(flags.output));
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, outputText, 'utf8');
    } catch (err) {
      process.stderr.write(`Error: Failed to write output file "${flags.output}": ${err.message}\n`);
      return 2;
    }
  } else {
    process.stdout.write(outputText);
  }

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
