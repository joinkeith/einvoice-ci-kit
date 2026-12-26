#!/usr/bin/env node
/**
 * GitHub Action runtime entry point for einvoice-ci-kit v1.3.0 (Node 20+).
 * Unified 8-in-1 EU & US compliance gate supporting:
 *   - XRechnung 3.0.2 / ZUGFeRD 2.3 CII XML & OASIS UBL 2.1 / Peppol BIS 3.0
 *   - DATEV EXTF v700/v13 Buchungsstapel
 *   - Visual PDF vs Hidden XML anti-tampering
 *   - ISO 20022 camt.053 bank statements
 *   - French DGFiP 18-column FEC
 *   - Swiss SIX SPS v2.4 QR-bill (SPC 0200 / JSON)
 *   - EU CBAM (EU) 2025/2083 import ledgers (CSV / JSON)
 *   - US 94-char fixed-width NACHA ACH files
 *   - US IRS IRIS 1099-NEC/MISC/K CSV & SSA EFW2 512-char W-2 files
 *   - QuickBooks QBO/OFX
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectTargetFiles, getPackageVersion } from '../shared/cli-utils.mjs';
import {
  formatHtml,
  formatJson,
  formatMarkdown,
  formatSarif,
  formatText,
  summarizeResults,
} from '../shared/formatters.mjs';
import { lintKositFile } from './engine.mjs';
import { lintFile as lintCamt053File } from '../camt/engine.mjs';
import { lintFile as lintFecFile } from '../fec/engine.mjs';
import { lintFile as lintQrBillFile } from '../qrbill/engine.mjs';
import { lintFile as lintCbamFile } from '../cbam/engine.mjs';
import { lintFile as lintNachaFile } from '../nacha/engine.mjs';
import { lintFile as lintIrisFile } from '../iris/engine.mjs';
import { lintFile as lintQboFile } from '../qbo/engine.mjs';

export const ACTION_ALLOWED_EXTENSIONS = new Set([
  '.xml',
  '.csv',
  '.extf',
  '.pdf',
  '.camt',
  '.fec',
  '.txt',
  '.tsv',
  '.spc',
  '.qrbill',
  '.json',
  '.ach',
  '.nacha',
  '.efw2',
  '.w2',
  '.qbo',
  '.ofx',
  '.qfx',
]);

const VALID_MODES = new Set([
  'auto',
  'cii',
  'ubl',
  'datev',
  'pdf',
  'camt053',
  'fec',
  'qrbill',
  'cbam',
  'nacha',
  'iris',
  'qbo',
]);

function getInput(name, fallback = '') {
  const key = `INPUT_${name.replace(/[^A-Za-z0-9_]/g, '_').toUpperCase()}`;
  const altKey = `INPUT_${name.toUpperCase()}`;
  const val = process.env[altKey] ?? process.env[key];
  return val !== undefined && val !== '' ? val.trim() : fallback;
}

function appendOutput(filePath, key, value) {
  if (!filePath) return;
  const str = String(value);
  if (str.includes('\n')) {
    const delim = `EOF_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    fs.appendFileSync(filePath, `${key}<<${delim}\n${str}\n${delim}\n`, 'utf8');
  } else {
    fs.appendFileSync(filePath, `${key}=${str}\n`, 'utf8');
  }
}

/**
 * Auto-detect which compliance engine should lint a file.
 * @param {string} filePath
 * @param {string} forcedMode
 */
export function resolveActionEngine(filePath, forcedMode = 'auto') {
  if (forcedMode && forcedMode !== 'auto') return forcedMode;
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (ext === '.extf') return 'datev';
  if (ext === '.camt') return 'camt053';
  if (ext === '.fec' || ext === '.tsv') return 'fec';
  if (ext === '.spc' || ext === '.qrbill') return 'qrbill';
  if (ext === '.ach' || ext === '.nacha') return 'nacha';
  if (ext === '.efw2' || ext === '.w2') return 'iris';
  if (ext === '.qbo' || ext === '.ofx' || ext === '.qfx') return 'qbo';

  const buf = fs.readFileSync(filePath);
  const head = buf.subarray(0, 2048).toString('utf8').replace(/^\uFEFF/, '');
  const trimmed = head.trimStart();
  const firstLine = head.split(/\r\n|\n|\r/)[0] || '';

  if (ext === '.xml') {
    if (trimmed.includes('camt.053') || trimmed.includes('BkToCstmrStmt')) return 'camt053';
    return 'auto'; // delegates to kosit-zugferd-lint CII vs UBL auto-routing
  }

  if (ext === '.json') {
    if (/"cn_code"|"cnCode"|"net_mass_tonnes"|"declarant_eori"/i.test(trimmed)) return 'cbam';
    return 'qrbill';
  }

  if (ext === '.txt') {
    if (/^SPC\r?\n0200\r?\n/.test(trimmed)) return 'qrbill';
    if (firstLine.startsWith('RA') && firstLine.length >= 480 && !firstLine.includes(',')) return 'iris';
    if (firstLine.startsWith('101') && firstLine.length === 94) return 'nacha';
    if (/JournalCode[\t|]JournalLib/i.test(trimmed)) return 'fec';
    if (trimmed.includes('"EXTF";') || trimmed.includes('"DTVF";')) return 'datev';
    return 'fec';
  }

  if (ext === '.csv') {
    if (/JournalCode[\t|]JournalLib/i.test(trimmed)) return 'fec';
    if (trimmed.includes('"EXTF";') || trimmed.includes('"DTVF";')) return 'datev';
    if (/(?:^|[,;\s"])(?:cn_code|cncode|cn\s*code|net_mass_tonnes|net_mass_kg|emissions_basis)(?:[,;\s"]|$)/i.test(firstLine)) {
      return 'cbam';
    }
    if (/(?:^|[,\s"])(?:form_type|payer_tin|recipient_tin|nonemployee_compensation)(?:[,\s"]|$)/i.test(firstLine)) {
      return 'iris';
    }
    const normCols = firstLine
      .toLowerCase()
      .split(/[,;\t]/)
      .map((c) => c.replace(/^"+|"+$/g, '').trim());
    const hasDate = normCols.some((c) => c === 'date' || c === 'posting date' || c === 'transaction date' || c === 'trans date');
    const hasAmt = normCols.some((c) => c === 'amount' || c === 'debit' || c === 'credit' || c === 'withdrawal' || c === 'deposit');
    const hasDescOrBal = normCols.some((c) => c === 'description' || c === 'memo' || c === 'payee' || c === 'balance' || c === 'running balance');
    if (hasDate && hasAmt && hasDescOrBal) {
      return 'qbo';
    }
    return 'datev';
  }

  return 'auto';
}

export function lintActionFile(filePath, opts = {}) {
  const engine = resolveActionEngine(filePath, opts.mode);
  if (engine === 'camt053') return lintCamt053File(filePath);
  if (engine === 'fec') return lintFecFile(filePath);
  if (engine === 'qrbill') return lintQrBillFile(filePath);
  if (engine === 'cbam') return lintCbamFile(filePath);
  if (engine === 'nacha') return lintNachaFile(filePath);
  if (engine === 'iris') return lintIrisFile(filePath);
  if (engine === 'qbo') return lintQboFile(filePath);
  return lintKositFile(filePath, {
    mode: engine === 'auto' ? 'auto' : engine,
    strictGerman: opts.strictGerman,
    strictPeppol: opts.strictPeppol,
    externalXmlPath: opts.externalXmlPath,
  });
}

export function runAction() {
  const rawPaths = getInput('paths', '.');
  const mode = getInput('mode', 'auto').toLowerCase();
  const format = getInput('format', 'markdown').toLowerCase();
  const sarifOutput = getInput('sarif-output', 'einvoice-ci-kit.sarif');
  const markdownOutput = getInput('markdown-output', '');
  const htmlOutput = getInput('html-output', '');
  const strictGerman = getInput('strict-german', 'false').toLowerCase() === 'true';
  const strictPeppol = getInput('strict-peppol', 'false').toLowerCase() === 'true';
  const failOnError = getInput('fail-on-error', 'true').toLowerCase() !== 'false';
  const noPromo = getInput('no-promo', 'false').toLowerCase() === 'true';
  const externalXml = getInput('xml', '');

  if (!VALID_MODES.has(mode)) {
    console.error(`::error::Invalid mode "${mode}". Expected one of: ${Array.from(VALID_MODES).join(', ')}`);
    return 2;
  }

  const inputPaths = rawPaths
    .split(/[\n,]/)
    .map((p) => p.trim())
    .filter(Boolean);

  const { files, missing } = collectTargetFiles(inputPaths, ACTION_ALLOWED_EXTENSIONS);
  if (missing.length > 0) {
    console.error(`::error::Target path(s) not found: ${missing.join(', ')}`);
    return 2;
  }
  const isMachineStdout = format === 'json' || format === 'sarif';
  if (files.length === 0) {
    if (isMachineStdout) {
      process.stderr.write('::warning::No supported compliance files matched the specified paths.\n');
    } else {
      console.log('::warning::No supported compliance files matched the specified paths.');
    }
  }

  const results = files.map((f) =>
    lintActionFile(f, {
      mode,
      strictGerman,
      strictPeppol,
      externalXmlPath: externalXml || undefined,
    })
  );

  const version = getPackageVersion();
  const fmtOpts = {
    toolName: 'kosit-zugferd-lint',
    version,
    informationUri: 'https://einvoice.joinkeith.com/',
    promoKey: 'kosit',
    noPromo,
  };

  const summary = summarizeResults(results);
  const md = formatMarkdown(results, fmtOpts);
  const sarif = formatSarif(results, fmtOpts);
  const html = htmlOutput || format === 'html' ? formatHtml(results, fmtOpts) : '';

  if (sarifOutput) {
    fs.mkdirSync(path.dirname(path.resolve(sarifOutput)), { recursive: true });
    fs.writeFileSync(sarifOutput, sarif, 'utf8');
  }
  if (markdownOutput) {
    fs.mkdirSync(path.dirname(path.resolve(markdownOutput)), { recursive: true });
    fs.writeFileSync(markdownOutput, md, 'utf8');
  }
  if (htmlOutput) {
    fs.mkdirSync(path.dirname(path.resolve(htmlOutput)), { recursive: true });
    fs.writeFileSync(htmlOutput, html, 'utf8');
  }

  if (format === 'json') {
    process.stdout.write(formatJson(results, fmtOpts));
  } else if (format === 'sarif') {
    process.stdout.write(sarif);
  } else if (format === 'html') {
    process.stdout.write(html);
  } else if (format === 'text') {
    process.stdout.write(formatText(results, fmtOpts));
  } else {
    process.stdout.write(md);
  }

  if (!isMachineStdout) {
    let emitted = 0;
    for (const r of results) {
      for (const f of r.findings) {
        if (emitted >= 50) break;
        const level = f.severity === 'error' ? 'error' : f.severity === 'warning' ? 'warning' : 'notice';
        const escapedMsg = `[${f.ruleId}] ${f.message}`.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
        console.log(`::${level} file=${r.file},line=${f.line || 1},col=${f.column || 1}::${escapedMsg}`);
        emitted++;
      }
    }
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md, 'utf8');
  }
  if (process.env.GITHUB_OUTPUT) {
    appendOutput(process.env.GITHUB_OUTPUT, 'passed', String(summary.passed));
    appendOutput(process.env.GITHUB_OUTPUT, 'files-scanned', String(summary.filesScanned));
    appendOutput(process.env.GITHUB_OUTPUT, 'errors-count', String(summary.errors));
    appendOutput(process.env.GITHUB_OUTPUT, 'warnings-count', String(summary.warnings));
    appendOutput(process.env.GITHUB_OUTPUT, 'sarif-file', sarifOutput);
    appendOutput(process.env.GITHUB_OUTPUT, 'html-file', htmlOutput);
    appendOutput(process.env.GITHUB_OUTPUT, 'markdown-summary', md);
  }

  if (failOnError && summary.errors > 0) {
    return 1;
  }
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
  process.exitCode = runAction();
}
