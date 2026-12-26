/**
 * Unified orchestration engine for kosit-zugferd-lint:
 * Auto-routes .xml by root element:
 *   - CrossIndustryInvoice -> XRechnung 3.0.2 / ZUGFeRD 2.3 CII XML
 *   - Invoice / CreditNote -> OASIS UBL 2.1 (XRechnung 3.0.2 UBL / Peppol BIS Billing 3.0)
 * Auto-routes .csv/.extf -> DATEV EXTF v700/v13
 * Auto-routes .pdf -> Visual PDF vs Hidden XML anti-tampering + embedded CII/UBL validation
 */

import fs from 'node:fs';
import path from 'node:path';
import { lintCiiXml } from './rules-cii.mjs';
import { lintUblXml } from './rules-ubl.mjs';
import { lintDatevExtf } from './rules-datev.mjs';
import { lintPdfTamper } from './rules-pdf-tamper.mjs';

export const KOSIT_ALLOWED_EXTENSIONS = new Set(['.xml', '.csv', '.extf', '.pdf']);

/**
 * Sniff whether an XML string represents UBL 2.1 (Invoice/CreditNote) or CII (CrossIndustryInvoice).
 * @param {string} xmlText
 * @returns {'ubl' | 'cii'}
 */
export function detectXmlSyntax(xmlText) {
  const head = xmlText.slice(0, 2048);
  // Strip BOM, XML declaration, comments, and DOCTYPE to inspect opening root element
  const stripped = head
    .replace(/^\uFEFF/, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .trimStart();

  const rootMatch = /^<([A-Za-z_][\w:.-]*)/.exec(stripped);
  if (rootMatch) {
    const raw = rootMatch[1];
    const local = raw.includes(':') ? raw.slice(raw.indexOf(':') + 1) : raw;
    if (local === 'Invoice' || local === 'CreditNote') return 'ubl';
    if (local === 'CrossIndustryInvoice') return 'cii';
  }
  if (
    head.includes('urn:oasis:names:specification:ubl:schema:xsd:Invoice-2') ||
    head.includes('urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2')
  ) {
    return 'ubl';
  }
  return 'cii';
}

/**
 * Detect file mode from extension, magic bytes, and XML root element.
 * @param {string} filePath
 * @param {Buffer} buf
 * @param {string} [forcedMode] 'auto' | 'cii' | 'ubl' | 'datev' | 'pdf'
 */
export function detectKositMode(filePath, buf, forcedMode = 'auto') {
  if (forcedMode && forcedMode !== 'auto') return forcedMode;
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.pdf' || (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-')) {
    return 'pdf';
  }
  if (ext === '.xml') {
    return detectXmlSyntax(buf.subarray(0, 4096).toString('utf8'));
  }
  if (ext === '.extf' || ext === '.csv') return 'datev';

  // Fallback content sniffing
  const head = buf.subarray(0, 2048).toString('utf8').trimStart();
  if (head.startsWith('<')) return detectXmlSyntax(head);
  if (head.includes('"EXTF";') || head.includes('"DTVF";')) return 'datev';
  return 'cii';
}

/**
 * Lint a single XML string with automatic CII vs UBL dispatch.
 * @param {string} xmlText
 * @param {{ strictGerman?: boolean, strictPeppol?: boolean }} [opts]
 */
export function lintEinvoiceXml(xmlText, opts = {}) {
  const syntax = detectXmlSyntax(xmlText);
  if (syntax === 'ubl') {
    return { detector: 'ubl-peppol-xrechnung', ...lintUblXml(xmlText, opts) };
  }
  return { detector: 'xrechnung-zugferd-cii', ...lintCiiXml(xmlText, opts) };
}

/**
 * Lint a single file path with kosit-zugferd-lint.
 * @param {string} filePath
 * @param {{ mode?: string, strictGerman?: boolean, strictPeppol?: boolean, externalXmlPath?: string, skipEmbeddedCii?: boolean }} [opts]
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

  if (mode === 'ubl') {
    const xmlText = buf.toString('utf8');
    const res = lintUblXml(xmlText, {
      strictGerman: opts.strictGerman,
      strictPeppol: opts.strictPeppol,
    });
    return {
      file: filePath,
      detector: 'ubl-peppol-xrechnung',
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
    let embeddedXmlMeta = null;

    if (tamperRes.embeddedXml && !opts.skipEmbeddedCii) {
      const xmlRes = lintEinvoiceXml(tamperRes.embeddedXml, {
        strictGerman: opts.strictGerman,
        strictPeppol: opts.strictPeppol,
      });
      embeddedXmlMeta = xmlRes.meta;
      allFindings.push(...xmlRes.findings);
    }

    return {
      file: filePath,
      detector: 'zugferd-pdf-anti-tamper',
      findings: allFindings,
      meta: {
        ...tamperRes.meta,
        embeddedCii: embeddedXmlMeta,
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
        hint: 'Use --mode auto|cii|ubl|datev|pdf.',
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

export { lintCiiXml, lintUblXml, lintDatevExtf, lintPdfTamper };
