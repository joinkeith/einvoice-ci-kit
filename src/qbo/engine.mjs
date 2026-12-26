/**
 * Main engine for qbo-ofxlint: format detection, QBO/OFX/Bank-CSV linting,
 * read-only --fix-preview orchestration, and multi-format report rendering.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  formatText,
  formatJson,
  formatSarif,
  formatMarkdown,
  formatHtml,
  summarizeResults,
} from '../shared/formatters.mjs';
import { getPackageVersion } from '../shared/cli-utils.mjs';
import { scanRawBytes, parseOfxDocument } from './ofx-parser.mjs';
import { lintQboBuffer, KNOWN_INTU_BIDS, parseOfxDateYmd } from './rules-qbo.mjs';
import { lintBankCsvBuffer, parseCsvLine, detectBankCsvColumns } from './rules-bank-csv.mjs';
import { buildQboFixPreview, buildCsvFixPreview, MAX_FIX_PREVIEW_LINES } from './fixer.mjs';

export const TOOL_NAME = 'qbo-ofxlint';
export const INFORMATION_URI = 'https://banklatch.joinkeith.com/';
export const ALLOWED_EXTS = new Set(['.qbo', '.ofx', '.qfx', '.csv']);

/**
 * Sniff whether a buffer/file is QBO/OFX or Bank CSV.
 * @param {string} filePath
 * @param {Buffer|Uint8Array} buffer
 * @returns {'qbo-ofx' | 'bank-csv'}
 */
export function detectFileFormat(filePath, buffer) {
  const ext = path.extname(filePath || '').toLowerCase();
  if (ext === '.qbo' || ext === '.ofx' || ext === '.qfx') return 'qbo-ofx';
  if (ext === '.csv') return 'bank-csv';

  // Content sniffing fallback for extensionless or non-standard filenames
  const head = Buffer.from(buffer.subarray(0, Math.min(buffer.length, 1024))).toString('latin1');
  if (/OFXHEADER\s*:|<\?OFX\b|<OFX[\s>]/i.test(head)) {
    return 'qbo-ofx';
  }
  return 'bank-csv';
}

/**
 * Lint a raw Buffer in-memory (strictly read-only).
 *
 * @param {Buffer|Uint8Array} buffer
 * @param {{
 *   filePath?: string,
 *   opening?: string|bigint|null,
 *   fixPreview?: boolean,
 *   formatHint?: 'qbo-ofx' | 'bank-csv',
 * }} [options]
 */
export function lintBuffer(buffer, options = {}) {
  if (!(buffer instanceof Uint8Array)) {
    throw new TypeError('lintBuffer expects a Buffer or Uint8Array');
  }

  const filePath = options.filePath || '<buffer>';
  const kind = options.formatHint || detectFileFormat(filePath, buffer);

  const rawResult =
    kind === 'qbo-ofx'
      ? lintQboBuffer(buffer, { filePath, opening: options.opening })
      : lintBankCsvBuffer(buffer, { filePath, opening: options.opening });

  const result = {
    file: filePath,
    detector: rawResult.detector,
    findings: rawResult.findings,
    meta: rawResult.meta,
  };

  if (options.fixPreview) {
    const preview =
      kind === 'qbo-ofx'
        ? buildQboFixPreview(buffer, rawResult)
        : buildCsvFixPreview(buffer, rawResult);
    result.fixPreview = preview.fixPreview;
    result.totalFixableLines = preview.totalFixableLines;
  }

  return result;
}

/**
 * Lint a single file on disk (strictly read-only; never mutates the source file).
 *
 * @param {string} filePath
 * @param {{ opening?: string|bigint|null, fixPreview?: boolean }} [options]
 */
export function lintFile(filePath, options = {}) {
  const buffer = fs.readFileSync(filePath);
  return lintBuffer(buffer, { ...options, filePath });
}

/**
 * Lint multiple files on disk.
 *
 * @param {string[]} filePaths
 * @param {{ opening?: string|bigint|null, fixPreview?: boolean }} [options]
 */
export function lintFiles(filePaths, options = {}) {
  return filePaths.map((fp) => lintFile(fp, options));
}

/**
 * Format lint results using the shared open-core formatters (text | json | sarif | markdown).
 *
 * @param {Array<object>} results
 * @param {{ format?: 'text'|'json'|'sarif'|'markdown', version?: string, noPromo?: boolean }} [options]
 */
export function formatReport(results, options = {}) {
  const fmt = (options.format || 'text').toLowerCase();
  const fmtOpts = {
    toolName: TOOL_NAME,
    version: options.version || getPackageVersion(),
    informationUri: INFORMATION_URI,
    promoKey: 'qbo',
    noPromo: Boolean(options.noPromo),
  };

  switch (fmt) {
    case 'text':
      return formatText(results, fmtOpts);
    case 'json':
      return formatJson(results, fmtOpts);
    case 'sarif':
      return formatSarif(results, fmtOpts);
    case 'markdown':
    case 'md':
      return formatMarkdown(results, fmtOpts);
    case 'html':
      return formatHtml(results, fmtOpts);
    default:
      throw new Error(`Unsupported format "${options.format}". Expected one of: text, json, sarif, markdown.`);
  }
}

export {
  summarizeResults,
  scanRawBytes,
  parseOfxDocument,
  lintQboBuffer,
  lintBankCsvBuffer,
  buildQboFixPreview,
  buildCsvFixPreview,
  KNOWN_INTU_BIDS,
  parseOfxDateYmd,
  parseCsvLine,
  detectBankCsvColumns,
  MAX_FIX_PREVIEW_LINES,
};
