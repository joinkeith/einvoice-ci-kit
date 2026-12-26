/**
 * Main engine for cbam-lint: EU CBAM (EU) 2025/2083 & (EU) 2025/2621
 * CSV/JSON import ledger validator and multi-format CI reporter (text | json | sarif | markdown).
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
  EU27_COUNTRIES,
  EFTA_ETS_EXEMPT_COUNTRIES,
  CBAM_EXEMPT_COUNTRIES,
  MASS_SECTORS,
  NON_EXEMPT_SECTORS,
  DE_MINIMIS_THRESHOLD,
  DE_MINIMIS_WARNING,
  normalizeCnCode,
  classifyCbamCn,
  isValidEuEori,
  getDefaultMarkupPercent,
  lintCbamBuffer,
} from './rules-cbam.mjs';

export const TOOL_NAME = 'cbam-lint';
export const INFORMATION_URI = 'https://cbam.joinkeith.com/';
export const ALLOWED_EXTS = new Set(['.csv', '.json']);

/**
 * Lint a raw CBAM ledger Buffer, Uint8Array, or string in memory (strictly read-only).
 * @param {Buffer|Uint8Array|string} input
 * @param {{ filePath?: string }} [options]
 */
export function lintBuffer(input, options = {}) {
  if (typeof input !== 'string' && !(input instanceof Uint8Array)) {
    throw new TypeError('lintBuffer expects a string, Buffer, or Uint8Array');
  }
  const filePath = options.filePath || '<buffer>';
  const { findings, meta } = lintCbamBuffer(input, { filePath });
  return {
    file: filePath,
    detector: 'EU-CBAM',
    findings,
    meta,
  };
}

/**
 * Lint a single CBAM ledger file on disk (strictly read-only).
 * @param {string} filePath
 */
export function lintFile(filePath) {
  const buffer = fs.readFileSync(filePath);
  return lintBuffer(buffer, { filePath });
}

/**
 * Lint multiple CBAM ledger files on disk.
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
    promoKey: 'cbam',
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
  lintCbamBuffer,
  normalizeCnCode,
  classifyCbamCn,
  isValidEuEori,
  getDefaultMarkupPercent,
  EU27_COUNTRIES,
  EFTA_ETS_EXEMPT_COUNTRIES,
  CBAM_EXEMPT_COUNTRIES,
  MASS_SECTORS,
  NON_EXEMPT_SECTORS,
  DE_MINIMIS_THRESHOLD,
  DE_MINIMIS_WARNING,
};
