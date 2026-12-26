#!/usr/bin/env node
/**
 * GitHub Action runtime entry point for kosit-zugferd-lint (Node 20+).
 * Reads standard INPUT_* environment variables, runs the zero-dependency engine,
 * writes SARIF / Markdown artifacts, populates GITHUB_OUTPUT & GITHUB_STEP_SUMMARY,
 * and exits non-zero when fail-on-error=true and errors > 0.
 */

import fs from 'node:fs';
import path from 'node:path';
import { collectTargetFiles, getPackageVersion } from '../shared/cli-utils.mjs';
import {
  formatJson,
  formatMarkdown,
  formatSarif,
  formatText,
  summarizeResults,
} from '../shared/formatters.mjs';
import { KOSIT_ALLOWED_EXTENSIONS, lintKositFiles } from './engine.mjs';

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

export function runAction() {
  const rawPaths = getInput('paths', '.');
  const mode = getInput('mode', 'auto');
  const format = getInput('format', 'markdown').toLowerCase();
  const sarifOutput = getInput('sarif-output', 'kosit-zugferd-lint.sarif');
  const markdownOutput = getInput('markdown-output', '');
  const strictGerman = getInput('strict-german', 'false').toLowerCase() === 'true';
  const strictPeppol = getInput('strict-peppol', 'false').toLowerCase() === 'true';
  const failOnError = getInput('fail-on-error', 'true').toLowerCase() !== 'false';
  const noPromo = getInput('no-promo', 'false').toLowerCase() === 'true';
  const externalXml = getInput('xml', '');

  const inputPaths = rawPaths
    .split(/[\n,]/)
    .map((p) => p.trim())
    .filter(Boolean);

  const { files, missing } = collectTargetFiles(inputPaths, KOSIT_ALLOWED_EXTENSIONS);
  if (missing.length > 0) {
    console.error(`::error::Target path(s) not found: ${missing.join(', ')}`);
    return 2;
  }
  if (files.length === 0) {
    console.log('::warning::No XML, DATEV CSV/EXTF, or PDF files matched the specified paths.');
  }

  const results = lintKositFiles(files, {
    mode,
    strictGerman,
    strictPeppol,
    externalXmlPath: externalXml || undefined,
  });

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

  // Emit native GitHub Actions annotations for errors/warnings (capped at 50 to avoid log noise)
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

  // Populate GITHUB_STEP_SUMMARY & GITHUB_OUTPUT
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

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = runAction();
}
