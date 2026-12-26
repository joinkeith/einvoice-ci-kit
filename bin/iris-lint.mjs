#!/usr/bin/env node
/**
 * iris-lint CLI — Zero-dependency US IRS IRIS 1099-NEC / 1099-MISC / 1099-K CSV
 * (TY2026 OBBBA thresholds) & SSA EFW2 512-char fixed-width W-2 compliance validator.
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
  VALID_MODES,
  lintFiles,
  formatReport,
  summarizeResults,
} from '../src/iris/engine.mjs';

const VALID_FORMATS = new Set(['text', 'json', 'sarif', 'markdown', 'md', 'html']);
const VALUE_FLAGS = new Set(['mode', 'format', 'output']);
const BOOLEAN_FLAGS = new Set(['fail-on-warning', 'no-promo', 'help', 'version']);

function printHelp(version) {
  const text = `${TOOL_NAME} v${version}
Zero-dependency US IRS IRIS 1099-NEC/MISC/K CSV (TY2026 OBBBA) & SSA EFW2 512-char W-2 linter.

Usage:
  iris-lint [options] <file-or-dir> [...]

Options:
      --mode <mode>     Validation mode: auto | 1099 | efw2 (default: auto)
  -f, --format <fmt>    Output format: text | json | sarif | markdown | html | html (default: text)
  -o, --output <file>   Write output to a file instead of stdout
      --fail-on-warning Exit with code 1 if any warning findings are reported
      --no-promo        Suppress footer resource tip
  -h, --help            Show this help message
  -v, --version         Print version and exit

Exit codes:
  0  All scanned files passed with 0 errors
  1  Validation errors detected (or warnings with --fail-on-warning)
  2  CLI usage, invalid option, or I/O error

Examples:
  iris-lint 1099-nec-2026.csv
  iris-lint --mode efw2 W2REPORT.efw2
  iris-lint --format sarif -o iris.sarif ./filings/
  iris-lint --format markdown --fail-on-warning 1099-k-2026.csv

Web workbench (zero upload): https://iris.joinkeith.com/
`;
  process.stdout.write(text);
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

  const mode = typeof flags.mode === 'string' ? flags.mode.toLowerCase() : 'auto';
  if (!VALID_MODES.has(mode)) {
    process.stderr.write(
      `Error: Invalid --mode "${flags.mode}". Expected auto, 1099, or efw2.\n`
    );
    return 2;
  }

  const format = typeof flags.format === 'string' ? flags.format.toLowerCase() : 'text';
  if (!VALID_FORMATS.has(format)) {
    process.stderr.write(
      `Error: Invalid --format "${flags.format}". Expected text, json, sarif, markdown, or html.\n`
    );
    return 2;
  }

  if (positionals.length === 0) {
    process.stderr.write(
      `Error: No input files or directories provided.\nRun "${TOOL_NAME} --help" for usage.\n`
    );
    return 2;
  }

  const { files, missing } = collectTargetFiles(positionals, ALLOWED_EXTS);
  if (missing.length > 0) {
    process.stderr.write(`Error: Path(s) not found: ${missing.join(', ')}\n`);
    return 2;
  }

  if (files.length === 0) {
    process.stderr.write(
      `Error: No .csv, .efw2, .w2, or .txt files found in target path(s).\n`
    );
    return 2;
  }

  let results;
  try {
    results = lintFiles(files, { mode });
  } catch (err) {
    process.stderr.write(`Error: Failed to scan files: ${err.message}\n`);
    return 2;
  }

  const summary = summarizeResults(results);
  const outputText = formatReport(results, {
    format,
    version,
    noPromo: Boolean(flags['no-promo']),
  });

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
