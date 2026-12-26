/**
 * Main engine for nacha-lint: US 94-character fixed-width NACHA ACH file validator
 * and multi-format CI reporter (text | json | sarif | markdown).
 */

import fs from 'node:fs';
import {
  formatText,
  formatJson,
  formatSarif,
  formatMarkdown,
  formatHtml,
  summarizeResults,
} from '../shared/formatters.mjs';
import { getPackageVersion } from '../shared/cli-utils.mjs';
import {
  NACHA_RECORD_LENGTH,
  NACHA_BLOCKING_FACTOR,
  FILL_RECORD,
  SERVICE_CLASS_CODES,
  SEC_CODES,
  CREDIT_TX_CODES,
  DEBIT_TX_CODES,
  computeAbaCheckDigit,
  validateAbaRouting,
  parseNachaDate,
  lintNachaBuffer,
} from './rules-nacha.mjs';

export const TOOL_NAME = 'nacha-lint';
export const INFORMATION_URI = 'https://nacha.joinkeith.com/';
export const ALLOWED_EXTS = new Set(['.ach', '.nacha', '.txt']);

/**
 * Lint a raw NACHA ACH Buffer, Uint8Array, or string in memory (strictly read-only).
 * @param {Buffer|Uint8Array|string} input
 * @param {{ filePath?: string }} [options]
 */
export function lintBuffer(input, options = {}) {
  if (typeof input !== 'string' && !(input instanceof Uint8Array)) {
    throw new TypeError('lintBuffer expects a string, Buffer, or Uint8Array');
  }
  const filePath = options.filePath || '<buffer>';
  const { findings, meta } = lintNachaBuffer(input);
  return {
    file: filePath,
    detector: 'NACHA-ACH',
    findings,
    meta,
  };
}

/**
 * Lint a single NACHA ACH file on disk (strictly read-only; never mutates the source file).
 * @param {string} filePath
 */
export function lintFile(filePath) {
  const buffer = fs.readFileSync(filePath);
  return lintBuffer(buffer, { filePath });
}

/**
 * Lint multiple NACHA ACH files on disk.
 * @param {string[]} filePaths
 */
export function lintFiles(filePaths) {
  return filePaths.map((fp) => lintFile(fp));
}

/**
 * Format lint results using shared open-core formatters (text | json | sarif | markdown).
 * @param {Array<object>} results
 * @param {{ format?: 'text'|'json'|'sarif'|'markdown'|'md', version?: string, noPromo?: boolean }} [options]
 */
export function formatReport(results, options = {}) {
  const fmt = (options.format || 'text').toLowerCase();
  const fmtOpts = {
    toolName: TOOL_NAME,
    version: options.version || getPackageVersion(),
    informationUri: INFORMATION_URI,
    promoKey: 'nacha',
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
      throw new Error(
        `Unsupported format "${options.format}". Expected one of: text, json, sarif, markdown.`
      );
  }
}

export {
  summarizeResults,
  lintNachaBuffer,
  computeAbaCheckDigit,
  validateAbaRouting,
  parseNachaDate,
  NACHA_RECORD_LENGTH,
  NACHA_BLOCKING_FACTOR,
  FILL_RECORD,
  SERVICE_CLASS_CODES,
  SEC_CODES,
  CREDIT_TX_CODES,
  DEBIT_TX_CODES,
};
