#!/usr/bin/env node
/**
 * qbo-ofxlint CLI — Zero-dependency linter for QuickBooks QBO, OFX 1.x/2.x, and Bank CSV statements.
 *
 * Exit codes:
 *   0 = No errors found
 *   1 = One or more error findings detected
 *   2 = Usage, argument, or I/O error
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  parseCliArgs,
  collectTargetFiles,
  getPackageVersion,
} from '../src/shared/cli-utils.mjs';
import { parseLooseAmount } from '../src/shared/decimal.mjs';
import {
  TOOL_NAME,
  ALLOWED_EXTS,
  lintFiles,
  formatReport,
  summarizeResults,
} from '../src/qbo/engine.mjs';

const VALID_FORMATS = new Set(['text', 'json', 'sarif', 'markdown', 'md', 'html']);
const VALUE_FLAGS = new Set(['format', 'opening', 'output']);
const BOOLEAN_FLAGS = new Set(['fix-preview', 'no-promo', 'help', 'version']);

function printHelp(version) {
  const text = `${TOOL_NAME} v${version}
Zero-dependency linter for QuickBooks .qbo, OFX 1.x/2.x, and Bank CSV statements.

Usage:
  qbo-ofxlint [options] <file-or-dir> [...]

Options:
  -f, --format <fmt>      Output format: text | json | sarif | markdown | html | html (default: text)
      --fix-preview       Show read-only preview of up to first 15 fixable lines (never modifies files)
      --opening <amount>  Opening balance for exact BigInt Opening + Net = Closing check
  -o, --output <file>     Write formatted report to a file instead of stdout
      --no-promo          Suppress footer resource tip
  -h, --help              Show this help message
  -v, --version           Print version and exit

Exit codes:
  0  All scanned files passed with 0 errors
  1  One or more error findings detected
  2  CLI usage, invalid option, or I/O error

Examples:
  qbo-ofxlint statement.qbo
  qbo-ofxlint --opening 1000.00 --fix-preview statement.qbo
  qbo-ofxlint --format sarif -o results.sarif ./statements/
`;
  process.stdout.write(text);
}

function main(argv) {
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

  let opening = null;
  if (flags.opening !== undefined) {
    opening = parseLooseAmount(String(flags.opening));
    if (opening === null) {
      process.stderr.write(`Error: Invalid --opening amount "${flags.opening}". Expected a valid decimal number.\n`);
      return 2;
    }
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
    process.stderr.write(`Error: No .qbo, .ofx, .qfx, or .csv files found in target path(s).\n`);
    return 2;
  }

  let results;
  try {
    results = lintFiles(files, {
      opening,
      fixPreview: Boolean(flags['fix-preview']),
    });
  } catch (err) {
    process.stderr.write(`Error: Failed to scan files: ${err.message}\n`);
    return 2;
  }

  const report = formatReport(results, {
    format,
    version,
    noPromo: Boolean(flags['no-promo']),
  });

  if (flags.output) {
    try {
      const outPath = path.resolve(String(flags.output));
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, report, 'utf8');
    } catch (err) {
      process.stderr.write(`Error: Failed to write output file "${flags.output}": ${err.message}\n`);
      return 2;
    }
  } else {
    process.stdout.write(report);
  }

  const summary = summarizeResults(results);
  return summary.passed ? 0 : 1;
}

const exitCode = main(process.argv.slice(2));
process.exitCode = exitCode;
