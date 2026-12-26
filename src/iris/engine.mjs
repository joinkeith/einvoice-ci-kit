/**
 * Main engine for iris-lint: US IRS IRIS 1099-NEC / 1099-MISC / 1099-K CSV (TY2026 OBBBA)
 * and SSA EFW2 512-char fixed-width W-2 compliance validator with multi-format CI reporters.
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
import {
  validateTin,
  lintIris1099Csv,
  lintEfw2,
  parseCsvRfc4180,
  splitEfw2Records,
} from './rules-iris.mjs';

export const TOOL_NAME = 'iris-lint';
export const INFORMATION_URI = 'https://iris.joinkeith.com/';
export const ALLOWED_EXTS = new Set(['.csv', '.efw2', '.w2', '.txt']);
export const VALID_MODES = new Set(['auto', '1099', 'efw2']);

/**
 * Automatically detect whether input content/path is SSA EFW2 or IRS IRIS 1099 CSV.
 * @param {string} content
 * @param {string} [filePath]
 * @returns {'1099'|'efw2'}
 */
export function detectIrisMode(content, filePath = '') {
  const ext = path.extname(filePath || '').toLowerCase();
  if (ext === '.efw2' || ext === '.w2') return 'efw2';
  if (ext === '.csv') return '1099';

  const stripped = content.startsWith('\uFEFF') ? content.slice(1) : content;
  const firstNonEmpty = stripped.split(/\r\n|\n|\r/).find((l) => l.length > 0) || '';
  if (firstNonEmpty.startsWith('RA')) {
    if (firstNonEmpty.length >= 480 && firstNonEmpty.length <= 544) return 'efw2';
    if (!/[\r\n]/.test(stripped) && stripped.length >= 512) return 'efw2';
    if (!firstNonEmpty.includes(',')) return 'efw2';
  }
  if (/^(RE|RW|RT|RF)/.test(firstNonEmpty) && firstNonEmpty.length >= 480 && !firstNonEmpty.includes(',')) {
    return 'efw2';
  }
  return '1099';
}

/**
 * Lint an in-memory string or Buffer/Uint8Array (strictly read-only).
 * @param {Buffer|Uint8Array|string} input
 * @param {{ filePath?: string, mode?: 'auto'|'1099'|'efw2' }} [options]
 */
export function lintBuffer(input, options = {}) {
  if (typeof input !== 'string' && !(input instanceof Uint8Array)) {
    throw new TypeError('lintBuffer expects a string, Buffer, or Uint8Array');
  }
  const modeOpt = String(options.mode || 'auto').toLowerCase();
  if (!VALID_MODES.has(modeOpt)) {
    throw new Error(`Invalid mode "${options.mode}". Expected one of: auto, 1099, efw2.`);
  }

  const filePath = options.filePath || '<buffer>';
  const text = typeof input === 'string' ? input : Buffer.from(input).toString('utf8');
  const resolvedMode = modeOpt === 'auto' ? detectIrisMode(text, filePath) : modeOpt;

  if (resolvedMode === 'efw2') {
    const { findings, meta } = lintEfw2(text);
    return {
      file: filePath,
      detector: 'SSA-EFW2',
      findings,
      meta,
    };
  }

  const { findings, meta } = lintIris1099Csv(text);
  return {
    file: filePath,
    detector: 'IRS-IRIS-1099',
    findings,
    meta,
  };
}

/**
 * Lint a single file on disk (strictly read-only).
 * @param {string} filePath
 * @param {{ mode?: 'auto'|'1099'|'efw2' }} [options]
 */
export function lintFile(filePath, options = {}) {
  const buffer = fs.readFileSync(filePath);
  return lintBuffer(buffer, { filePath, mode: options.mode });
}

/**
 * Lint multiple files on disk.
 * @param {string[]} filePaths
 * @param {{ mode?: 'auto'|'1099'|'efw2' }} [options]
 */
export function lintFiles(filePaths, options = {}) {
  return filePaths.map((fp) => lintFile(fp, options));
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
    promoKey: 'iris',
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
  validateTin,
  lintIris1099Csv,
  lintEfw2,
  parseCsvRfc4180,
  splitEfw2Records,
};
