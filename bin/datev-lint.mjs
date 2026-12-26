#!/usr/bin/env node
/**
 * datev-lint CLI — Dedicated zero-dependency DATEV EXTF v700 / Formatversion 13
 * (Buchungsstapel) strict validator with SARIF 2.1.0, JSON, Markdown, and Text output.
 *
 * Exit codes:
 *   0 = All scanned files passed (0 errors; and 0 warnings when --fail-on-warning is set)
 *   1 = Validation errors detected (or warnings with --fail-on-warning)
 *   2 = CLI usage, unknown option, or I/O error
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
import { lintKositFiles } from '../src/kosit/engine.mjs';

const TOOL_NAME = 'datev-lint';
const DATEV_ALLOWED_EXTENSIONS = new Set(['.csv', '.extf', '.txt']);
const VALUE_FLAGS = new Set(['format', 'output']);
const BOOLEAN_FLAGS = new Set(['fail-on-warning', 'no-promo', 'help', 'version']);
const VALID_FORMATS = new Set(['text', 'json', 'sarif', 'markdown', 'md', 'html']);

const HELP = `${TOOL_NAME} — Zero-dependency DATEV EXTF v700/v13 (Buchungsstapel) strict CI linter

Usage:
  datev-lint [options] <file-or-dir...>

Options:
  -f, --format <fmt>   Output format: text | json | sarif | markdown | html (default: text)
  -o, --output <file>  Write formatted report to a file instead of stdout
  --fail-on-warning    Exit with code 1 if warnings are reported
  --no-promo           Suppress non-intrusive resource links in summary output
  -v, --version        Print version
  -h, --help           Show this help message

Exit Codes:
  0  All files passed (0 errors)
  1  Validation errors detected
  2  CLI usage, unknown option, or file I/O error

Examples:
  datev-lint EXTF_Buchungsstapel.csv
  datev-lint --format sarif -o datev.sarif ./exports/
`;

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
    process.stdout.write(HELP);
    return 0;
  }
  if (flags.version) {
    process.stdout.write(`${TOOL_NAME} v${version}\n`);
    return 0;
  }

  const format = String(flags.format || 'text').toLowerCase();
  if (!VALID_FORMATS.has(format)) {
    process.stderr.write(`Error: Invalid --format "${flags.format}". Expected one of: text, json, sarif, markdown, html.\n`);
    return 2;
  }

  if (positionals.length === 0) {
    process.stderr.write(`Error: At least one file or directory path is required.\nRun "${TOOL_NAME} --help" for usage.\n`);
    return 2;
  }

  const { files, missing } = collectTargetFiles(positionals, DATEV_ALLOWED_EXTENSIONS);
  if (missing.length > 0) {
    process.stderr.write(`Error: Path(s) not found: ${missing.join(', ')}\n`);
    return 2;
  }
  if (files.length === 0) {
    process.stderr.write('Error: No supported DATEV files (.csv, .extf, .txt) found in the specified path(s).\n');
    return 2;
  }

  const results = lintKositFiles(files, { mode: 'datev' });
  const fmtOpts = {
    toolName: TOOL_NAME,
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
      const outPath = path.resolve(String(flags.output));
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, out, 'utf8');
    } catch (err) {
      process.stderr.write(`Error: Failed to write output file "${flags.output}": ${err.message}\n`);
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
