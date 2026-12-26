/**
 * Main engine for fec-lint: French DGFiP Article A.47 A-1 FEC (Fichier des Écritures Comptables)
 * validator and multi-format CI reporter (text | json | sarif | markdown).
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
  FEC_REQUIRED_COLUMNS,
  FEC_REQUIRED_TEXT_FIELDS,
  decodeFecBuffer,
  parseFecDate,
  lintFecBuffer,
} from './rules-fec.mjs';

export const TOOL_NAME = 'fec-lint';
export const INFORMATION_URI = 'https://fec.joinkeith.com/';
export const ALLOWED_EXTS = new Set(['.txt', '.fec', '.tsv', '.csv']);

/**
 * Lint a raw FEC Buffer, Uint8Array, or string in memory (strictly read-only).
 * Preserves raw bytes when Buffer/Uint8Array is passed so encoding checks stay exact.
 * @param {Buffer|Uint8Array|string} input
 * @param {{ filePath?: string }} [options]
 */
export function lintBuffer(input, options = {}) {
  if (typeof input !== 'string' && !(input instanceof Uint8Array)) {
    throw new TypeError('lintBuffer expects a string, Buffer, or Uint8Array');
  }
  const filePath = options.filePath || '<buffer>';
  const { findings, meta } = lintFecBuffer(input);
  return {
    file: filePath,
    detector: 'DGFiP-FEC',
    findings,
    meta,
  };
}

/**
 * Lint a single FEC file on disk (strictly read-only; never mutates the source file).
 * @param {string} filePath
 */
export function lintFile(filePath) {
  const buffer = fs.readFileSync(filePath);
  return lintBuffer(buffer, { filePath });
}

/**
 * Lint multiple FEC files on disk.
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
    promoKey: 'fec',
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
  lintFecBuffer,
  decodeFecBuffer,
  parseFecDate,
  FEC_REQUIRED_COLUMNS,
  FEC_REQUIRED_TEXT_FIELDS,
};
