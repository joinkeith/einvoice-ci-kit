/**
 * Unified orchestration engine for kosit-zugferd-lint:
 * Auto-routes .xml (CII XRechnung/ZUGFeRD), .csv/.extf (DATEV EXTF v700/v13),
 * and .pdf (Visual PDF vs Hidden XML anti-tampering + embedded CII validation).
 */

import fs from 'node:fs';
import path from 'node:path';
import { lintCiiXml } from './rules-cii.mjs';
import { lintDatevExtf } from './rules-datev.mjs';
import { lintPdfTamper } from './rules-pdf-tamper.mjs';

export const KOSIT_ALLOWED_EXTENSIONS = new Set(['.xml', '.csv', '.extf', '.pdf']);

/**
 * Detect file mode from extension and header magic bytes.
 * @param {string} filePath
 * @param {Buffer} buf
 * @param {string} [forcedMode] 'auto' | 'cii' | 'datev' | 'pdf'
 */
export function detectKositMode(filePath, buf, forcedMode = 'auto') {
  if (forcedMode && forcedMode !== 'auto') return forcedMode;
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.pdf' || (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-')) {
    return 'pdf';
  }
  if (ext === '.xml') return 'cii';
  if (ext === '.extf' || ext === '.csv') return 'datev';

  // Fallback content sniffing
  const head = buf.subarray(0, 128).toString('latin1').trimStart();
  if (head.startsWith('<')) return 'cii';
  if (head.includes('"EXTF";') || head.includes('"DTVF";')) return 'datev';
  return 'cii';
}

/**
 * Lint a single file path with kosit-zugferd-lint.
 * @param {string} filePath
 * @param {{ mode?: string, strictGerman?: boolean, externalXmlPath?: string, skipEmbeddedCii?: boolean }} [opts]
 */
export function lintKositFile(filePath, opts = {}) {
  const buf = fs.readFileSync(filePath);
  const mode = detectKositMode(filePath, buf, opts.mode);

  if (mode === 'cii') {
    const xmlText = buf.toString('utf8');
    const res = lintCiiXml(xmlText, { strictGerman: opts.strictGerman });
    return {
      file: filePath,
      detector: 'xrechnung-zugferd-cii',
      findings: res.findings,
      meta: res.meta,
    };
  }

  if (mode === 'datev') {
    const res = lintDatevExtf(buf);
    return {
      file: filePath,
      detector: 'datev-extf-v700',
      findings: res.findings,
      meta: res.meta,
    };
  }

  if (mode === 'pdf') {
    const externalXml = opts.externalXmlPath ? fs.readFileSync(opts.externalXmlPath, 'utf8') : undefined;
    const tamperRes = lintPdfTamper(buf, { externalXml });
    const allFindings = [...tamperRes.findings];
    let embeddedCiiMeta = null;

    if (tamperRes.embeddedXml && !opts.skipEmbeddedCii) {
      const ciiRes = lintCiiXml(tamperRes.embeddedXml, { strictGerman: opts.strictGerman });
      embeddedCiiMeta = ciiRes.meta;
      allFindings.push(...ciiRes.findings);
    }

    return {
      file: filePath,
      detector: 'zugferd-pdf-anti-tamper',
      findings: allFindings,
      meta: {
        ...tamperRes.meta,
        embeddedCii: embeddedCiiMeta,
      },
    };
  }

  return {
    file: filePath,
    detector: 'unknown',
    findings: [
      {
        severity: 'error',
        ruleId: 'ENGINE-001',
        ruleName: 'Unsupported mode',
        category: 'engine',
        line: 1,
        column: 1,
        message: `Unsupported lint mode "${mode}".`,
        hint: 'Use --mode auto|cii|datev|pdf.',
      },
    ],
    meta: {},
  };
}

/**
 * Lint multiple files.
 * @param {string[]} files
 * @param {object} [opts]
 */
export function lintKositFiles(files, opts = {}) {
  return files.map((file) => lintKositFile(file, opts));
}

export { lintCiiXml, lintDatevExtf, lintPdfTamper };
