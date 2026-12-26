/**
 * Main engine for qrbill-lint: Swiss SIX SPS v2.4 / v2.3 QR-bill linter
 * supporting SPC 0200 plain-text payloads, structured JSON files, and multi-format reporting.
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
  lintQrBill,
  lintSpcPayload,
  lintJsonQrBill,
  validateQrrMod10,
  computeQrrCheckDigit,
  validateIso11649Rf,
  computeRfCheckDigits,
  classifySwissIban,
  validateIban,
} from './rules-qrbill.mjs';

export const TOOL_NAME = 'qrbill-lint';
export const INFORMATION_URI = 'https://qrbill.joinkeith.com/';
export const ALLOWED_EXTS = new Set(['.spc', '.qrbill', '.txt', '.json']);

/**
 * Lint a raw Swiss QR-bill string or Buffer in memory (strictly read-only).
 * @param {string|Buffer|Uint8Array} input
 * @param {{ filePath?: string }} [options]
 */
export function lintBuffer(input, options = {}) {
  let text;
  if (typeof input === 'string') {
    text = input;
  } else if (input instanceof Uint8Array) {
    text = Buffer.from(input).toString('utf8');
  } else {
    throw new TypeError('lintBuffer expects a string, Buffer, or Uint8Array');
  }

  const filePath = options.filePath || '<buffer>';
  const { findings, meta } = lintQrBill(text, { filePath });
  const detector = meta.format === 'json' ? 'swiss-qrbill-json' : 'swiss-qrbill-spc-0200';

  return {
    file: filePath,
    detector,
    findings,
    meta,
  };
}

/**
 * Lint a single Swiss QR-bill file on disk (strictly read-only).
 * @param {string} filePath
 */
export function lintFile(filePath) {
  const buffer = fs.readFileSync(filePath);
  return lintBuffer(buffer, { filePath });
}

/**
 * Lint multiple Swiss QR-bill files on disk.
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
    promoKey: 'qrbill',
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
  lintQrBill,
  lintSpcPayload,
  lintJsonQrBill,
  validateQrrMod10,
  computeQrrCheckDigit,
  validateIso11649Rf,
  computeRfCheckDigits,
  classifySwissIban,
  validateIban,
};
