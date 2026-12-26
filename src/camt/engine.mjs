/**
 * Main engine for camt053-lint: ISO 20022 camt.053 XML linting,
 * read-only accounting CSV export (--summary-csv), and multi-format reporting.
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
  lintCamt053Xml,
  formatExactAmount,
  parseIsoDate,
  parseIsoDateTime,
} from './rules-camt053.mjs';

export const TOOL_NAME = 'camt053-lint';
export const INFORMATION_URI = 'https://banklatch.joinkeith.com/';
export const ALLOWED_EXTS = new Set(['.xml', '.camt']);

export const SUMMARY_CSV_HEADERS = [
  'StatementId',
  'IBAN',
  'BookingDate',
  'ValueDate',
  'Status',
  'Indicator',
  'SignedAmount',
  'Currency',
  'Ref',
  'Counterparty',
  'Remittance',
];

/**
 * RFC-4180 CSV field escaper.
 * Wraps value in double quotes if it contains comma, double-quote, CR, or LF,
 * doubling internal double-quotes.
 * @param {string|number|null|undefined} raw
 * @returns {string}
 */
export function escapeCsvField(raw) {
  const s = raw === null || raw === undefined ? '' : String(raw);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Render standard read-only accounting CSV from lint results.
 * Columns: StatementId,IBAN,BookingDate,ValueDate,Status,Indicator,SignedAmount,Currency,Ref,Counterparty,Remittance
 * @param {Array<{ meta?: { transactions?: Array<object> } }>} results
 * @returns {string}
 */
export function formatSummaryCsv(results) {
  const lines = [SUMMARY_CSV_HEADERS.join(',')];
  for (const r of results) {
    const txs = r?.meta?.transactions || [];
    for (const tx of txs) {
      const row = [
        tx.statementId,
        tx.iban,
        tx.bookingDate,
        tx.valueDate,
        tx.status,
        tx.indicator,
        tx.signedAmount,
        tx.currency,
        tx.ref,
        tx.counterparty,
        tx.remittance,
      ].map(escapeCsvField);
      lines.push(row.join(','));
    }
  }
  return lines.join('\n') + '\n';
}

/**
 * Lint a raw camt.053 XML string or Buffer in memory (strictly read-only).
 * @param {string|Buffer|Uint8Array} input
 * @param {{ filePath?: string }} [options]
 */
export function lintBuffer(input, options = {}) {
  let xmlText;
  if (typeof input === 'string') {
    xmlText = input;
  } else if (input instanceof Uint8Array) {
    xmlText = Buffer.from(input).toString('utf8');
  } else {
    throw new TypeError('lintBuffer expects a string, Buffer, or Uint8Array');
  }

  const filePath = options.filePath || '<buffer>';
  const { findings, meta } = lintCamt053Xml(xmlText);
  const detector = meta.camtVersion || 'camt.053';

  return {
    file: filePath,
    detector,
    findings,
    meta,
  };
}

/**
 * Lint a single file on disk (strictly read-only; never mutates the source file).
 * @param {string} filePath
 */
export function lintFile(filePath) {
  const buffer = fs.readFileSync(filePath);
  return lintBuffer(buffer, { filePath });
}

/**
 * Lint multiple files on disk.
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
  lintCamt053Xml,
  formatExactAmount,
  parseIsoDate,
  parseIsoDateTime,
};
