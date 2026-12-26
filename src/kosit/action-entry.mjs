#!/usr/bin/env node
/**
 * GitHub Action runtime entry point for einvoice-ci-kit (Node 20+).
 * Unified Pan-European CI gate supporting:
 *   - XRechnung 3.0.2 / ZUGFeRD 2.3 CII XML
 *   - OASIS UBL 2.1 Invoice & CreditNote / Peppol BIS Billing 3.0
 *   - DATEV EXTF v700/v13 Buchungsstapel
 *   - Visual PDF vs Hidden XML anti-tampering
 *   - ISO 20022 camt.053 bank statements
 *   - French DGFiP 18-column FEC
 *   - Swiss SIX SPS v2.4 QR-bill (SPC 0200 / JSON)
 *   - QuickBooks QBO/OFX
 *
 * Writes SARIF 2.1.0 (for GitHub Code Scanning PR inline annotations), Markdown PR comment,
 * GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, and exits non-zero when fail-on-error=true and errors > 0.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectTargetFiles, getPackageVersion } from '../shared/cli-utils.mjs';
import {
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
  '.qbo',
  '.ofx',
  '.qfx',
]);

const VALID_MODES = new Set(['auto', 'cii', 'ubl', 'datev', 'pdf', 'camt053', 'fec', 'qrbill', 'qbo']);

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
 * Auto-detect which Pan-European compliance engine should lint a file.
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
  if (ext === '.spc' || ext === '.qrbill' || ext === '.json') return 'qrbill';
  if (ext === '.qbo' || ext === '.ofx' || ext === '.qfx') return 'qbo';

  const buf = fs.readFileSync(filePath);
  const head = buf.subarray(0, 2048).toString('utf8').replace(/^\uFEFF/, '').trimStart();

  if (ext === '.xml') {
    if (head.includes('camt.053') || head.includes('BkToCstmrStmt')) return 'camt053';
    return 'auto'; // delegates to kosit-zugferd-lint CII vs UBL auto-routing
  }

  if (ext === '.txt') {
    if (/^SPC\r?\n0200\r?\n/.test(head)) return 'qrbill';
    if (/JournalCode[\t|]JournalLib/i.test(head)) return 'fec';
    if (head.includes('"EXTF";') || head.includes('"DTVF";')) return 'datev';
    return 'fec';
  }

  if (ext === '.csv') {
    if (/JournalCode[\t|]JournalLib/i.test(head)) return 'fec';
    if (head.includes('"EXTF";') || head.includes('"DTVF";')) return 'datev';
    return 'datev';
  }

  return 'auto';
}

export function lintActionFile(filePath, opts = {}) {
  const engine = resolveActionEngine(filePath, opts.mode);
  if (engine === 'camt053') return lintCamt053File(filePath);
  if (engine === 'fec') return lintFecFile(filePath);
  if (engine === 'qrbill') return lintQrBillFile(filePath);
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
  if (files.length === 0) {
    console.log('::warning::No supported compliance files matched the specified paths.');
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

  if (sarifOutput) {
    fs.mkdirSync(path.dirname(path.resolve(sarifOutput)), { recursive: true });
    fs.writeFileSync(sarifOutput, sarif, 'utf8');
  }
  if (markdownOutput) {
    fs.mkdirSync(path.dirname(path.resolve(markdownOutput)), { recursive: true });
    fs.writeFileSync(markdownOutput, md, 'utf8');
  }

  // Emit workflow log output in requested format
  if (format === 'json') {
    process.stdout.write(formatJson(results, fmtOpts));
  } else if (format === 'sarif') {
    process.stdout.write(sarif);
  } else if (format === 'text') {
    process.stdout.write(formatText(results, fmtOpts));
  } else {
    process.stdout.write(md);
  }

  // Emit native GitHub Actions annotations for errors/warnings (capped at 50)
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

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md, 'utf8');
  }
  if (process.env.GITHUB_OUTPUT) {
    appendOutput(process.env.GITHUB_OUTPUT, 'passed', String(summary.passed));
    appendOutput(process.env.GITHUB_OUTPUT, 'files-scanned', String(summary.filesScanned));
    appendOutput(process.env.GITHUB_OUTPUT, 'errors-count', String(summary.errors));
    appendOutput(process.env.GITHUB_OUTPUT, 'warnings-count', String(summary.warnings));
    appendOutput(process.env.GITHUB_OUTPUT, 'sarif-file', sarifOutput);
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
