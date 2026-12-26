/**
 * Visual PDF vs Hidden XML Anti-Tampering Checker (ZUGFeRD / Factur-X / XRechnung PDF/A-3).
 * Zero-dependency binary PDF stream inspector using node:zlib:
 * - Extracts embedded CII XML from raw or FlateDecode-compressed PDF streams
 * - Extracts human-visible text from PDF page content streams (Tj / TJ / ' / ")
 * - Cross-checks Payee IBAN, Gross/Due Total, Net/Tax Totals, and Invoice Number
 *   to detect Business Email Compromise (BEC) / supply-chain IBAN or amount hijacking.
 */

import zlib from 'node:zlib';
import { parseXml } from '../shared/xml-lite.mjs';
import { extractCiiSummary, validateIban } from './rules-cii.mjs';
import { extractUblSummary } from './rules-ubl.mjs';
import { parseDecimal, parseLooseAmount, formatDecimal, absDiff, withinTolerance, CENT } from '../shared/decimal.mjs';

/**
 * Extract all streams from a PDF Buffer and attempt FlateDecode decompression when indicated.
 * @param {Buffer} pdfBuf
 * @returns {Array<{ dict: string, data: Buffer, decoded: Buffer }>}
 */
export function extractPdfStreams(pdfBuf) {
  const latin1 = pdfBuf.toString('latin1');
  const streams = [];
  const streamToken = 'stream';
  let pos = 0;

  while (pos < latin1.length) {
    const idx = latin1.indexOf(streamToken, pos);
    if (idx === -1) break;

    // Ensure "stream" is preceded by whitespace or '>' (end of dict '>>')
    const prev = idx > 0 ? latin1[idx - 1] : '';
    const next = latin1[idx + 6];
    if ((prev && !/[\s>]/.test(prev)) || (next !== '\r' && next !== '\n')) {
      pos = idx + 6;
      continue;
    }

    let dataStart = idx + 6;
    if (latin1[dataStart] === '\r' && latin1[dataStart + 1] === '\n') dataStart += 2;
    else if (latin1[dataStart] === '\n' || latin1[dataStart] === '\r') dataStart += 1;

    const endIdx = latin1.indexOf('endstream', dataStart);
    if (endIdx === -1) break;

    // Trim trailing single EOL before endstream
    let dataEnd = endIdx;
    if (dataEnd > dataStart && latin1[dataEnd - 1] === '\n') dataEnd--;
    if (dataEnd > dataStart && latin1[dataEnd - 1] === '\r') dataEnd--;

    // Look back up to 1024 bytes for enclosing object dictionary << ... >>
    const dictSearchStart = Math.max(0, idx - 1024);
    const before = latin1.slice(dictSearchStart, idx);
    const dictStart = before.lastIndexOf('<<');
    const dict = dictStart !== -1 ? before.slice(dictStart) : '';

    const rawData = pdfBuf.subarray(dataStart, dataEnd);
    let decoded = rawData;
    if (/\/Filter\s*(?:\[\s*)?\/FlateDecode\b/.test(dict)) {
      try {
        decoded = zlib.inflateSync(rawData);
      } catch {
        try {
          decoded = zlib.inflateRawSync(rawData);
        } catch {
          decoded = rawData;
        }
      }
    }

    streams.push({ dict, data: rawData, decoded });
    pos = endIdx + 9;
  }

  return streams;
}

/**
 * Unescape a PDF literal string inside parentheses (...).
 * @param {string} s
 */
function unescapePdfLiteral(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && i + 1 < s.length) {
      const n = s[++i];
      if (n === 'n') out += '\n';
      else if (n === 'r') out += '\r';
      else if (n === 't') out += '\t';
      else if (n === 'b') out += '\b';
      else if (n === 'f') out += '\f';
      else if (n === '(' || n === ')' || n === '\\') out += n;
      else if (/[0-7]/.test(n)) {
        let oct = n;
        if (i + 1 < s.length && /[0-7]/.test(s[i + 1])) oct += s[++i];
        if (i + 1 < s.length && /[0-7]/.test(s[i + 1])) oct += s[++i];
        out += String.fromCharCode(Number.parseInt(oct, 8));
      } else {
        out += n;
      }
    } else {
      out += s[i];
    }
  }
  return out;
}

/**
 * Decode a PDF hex string <44453839...> to ASCII/UTF-8 text.
 * @param {string} hex
 */
function decodePdfHex(hex) {
  const clean = hex.replace(/\s+/g, '');
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const bytes = Buffer.from(padded, 'hex');
  // Detect UTF-16BE BOM (FE FF)
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  return bytes.toString('latin1');
}

/**
 * Extract human-readable text strings from a decoded PDF content stream.
 * Parses literal (...) Tj, array [(...) -20 (...)] TJ, hex <...> Tj, and ' / " operators.
 * @param {string} content
 * @returns {string[]}
 */
export function extractTextFromContentStream(content) {
  const lines = [];
  let i = 0;
  const len = content.length;
  let currentLine = '';

  const flushLine = () => {
    const trimmed = currentLine.trim();
    if (trimmed) lines.push(trimmed);
    currentLine = '';
  };

  while (i < len) {
    // Detect BT / ET / Td / TD / T* / TL / Tm line breaks
    if (content[i] === '(') {
      let depth = 1;
      let start = i + 1;
      i++;
      while (i < len && depth > 0) {
        if (content[i] === '\\') {
          i += 2;
          continue;
        }
        if (content[i] === '(') depth++;
        else if (content[i] === ')') depth--;
        i++;
      }
      const lit = unescapePdfLiteral(content.slice(start, i - 1));
      // Check if followed shortly by Tj, ', or "
      const after = content.slice(i, i + 16).trimStart();
      if (after.startsWith('Tj') || after.startsWith("'") || after.startsWith('"')) {
        currentLine += lit;
        if (after.startsWith("'") || after.startsWith('"')) flushLine();
      }
      continue;
    }

    if (content[i] === '[') {
      // Potential TJ array
      const endBracket = findMatchingBracket(content, i);
      if (endBracket !== -1) {
        const after = content.slice(endBracket + 1, endBracket + 12).trimStart();
        if (after.startsWith('TJ')) {
          const inner = content.slice(i + 1, endBracket);
          let part = '';
          let j = 0;
          while (j < inner.length) {
            if (inner[j] === '(') {
              let depth = 1;
              let s = j + 1;
              j++;
              while (j < inner.length && depth > 0) {
                if (inner[j] === '\\') { j += 2; continue; }
                if (inner[j] === '(') depth++;
                else if (inner[j] === ')') depth--;
                j++;
              }
              part += unescapePdfLiteral(inner.slice(s, j - 1));
            } else if (inner[j] === '<') {
              const closeHex = inner.indexOf('>', j + 1);
              if (closeHex !== -1) {
                part += decodePdfHex(inner.slice(j + 1, closeHex));
                j = closeHex + 1;
              } else {
                j++;
              }
            } else {
              // Kerning adjustment: large negative number indicates a word space
              const numMatch = /^-?\d+(?:\.\d+)?/.exec(inner.slice(j));
              if (numMatch) {
                if (Number(numMatch[0]) < -180) part += ' ';
                j += numMatch[0].length;
              } else {
                j++;
              }
            }
          }
          currentLine += part;
          i = endBracket + 1;
          continue;
        }
      }
    }

    if (content[i] === '<' && content[i + 1] !== '<') {
      const closeHex = content.indexOf('>', i + 1);
      if (closeHex !== -1) {
        const after = content.slice(closeHex + 1, closeHex + 12).trimStart();
        if (after.startsWith('Tj')) {
          currentLine += decodePdfHex(content.slice(i + 1, closeHex));
          i = closeHex + 1;
          continue;
        }
      }
    }

    // Line-positioning operators reset current visual line
    if ((content[i] === 'T' && (content[i + 1] === 'd' || content[i + 1] === 'D' || content[i + 1] === '*' || content[i + 1] === 'm'))
      || (content[i] === 'E' && content[i + 1] === 'T')) {
      const prev = i > 0 ? content[i - 1] : ' ';
      const next = i + 2 < len ? content[i + 2] : ' ';
      if (/\s/.test(prev) && /\s/.test(next)) {
        flushLine();
        i += 2;
        continue;
      }
    }

    i++;
  }
  flushLine();
  return lines;
}

function findMatchingBracket(s, openIdx) {
  let i = openIdx + 1;
  let inParen = 0;
  while (i < s.length) {
    if (s[i] === '\\' && inParen > 0) {
      i += 2;
      continue;
    }
    if (s[i] === '(') inParen++;
    else if (s[i] === ')' && inParen > 0) inParen--;
    else if (s[i] === ']' && inParen === 0) return i;
    i++;
  }
  return -1;
}

/**
 * Extract embedded CII XML and human-visible text lines from a PDF buffer.
 * @param {Buffer} pdfBuf
 * @returns {{ embeddedXml: string|null, visibleText: string, visibleLines: string[], streamCount: number }}
 */
export function inspectPdfBuffer(pdfBuf) {
  const streams = extractPdfStreams(pdfBuf);
  let embeddedXml = null;
  const visibleLines = [];

  for (const st of streams) {
    const utf8 = st.decoded.toString('utf8');
    // Detect embedded ZUGFeRD / Factur-X / XRechnung CII XML
    if (
      !embeddedXml &&
      (utf8.includes('CrossIndustryInvoice') ||
        /\/Subtype\s*\/text#2Fxml|\/F\s*\((?:factur-x|zugferd-invoice|xrechnung)\.xml\)/i.test(st.dict))
    ) {
      const xmlStart = utf8.indexOf('<?xml');
      const rootStart = xmlStart !== -1 ? xmlStart : utf8.indexOf('<');
      if (rootStart !== -1 && utf8.includes('CrossIndustryInvoice')) {
        embeddedXml = utf8.slice(rootStart).trim();
        continue;
      }
    }

    // Skip image XObjects, font binaries, metadata RDF streams
    if (/\/Subtype\s*\/Image\b|\/Type\s*\/Metadata\b|\/Length1\b|\/Subtype\s*\/Type1C\b/.test(st.dict)) {
      continue;
    }

    const latin = st.decoded.toString('latin1');
    if (latin.includes('BT') && (latin.includes('Tj') || latin.includes('TJ'))) {
      visibleLines.push(...extractTextFromContentStream(latin));
    }
  }

  return {
    embeddedXml,
    visibleLines,
    visibleText: visibleLines.join('\n'),
    streamCount: streams.length,
  };
}

/**
 * Extract candidate IBANs from visible PDF text (handles spaces every 4 chars).
 * @param {string} text
 * @returns {string[]}
 */
export function extractVisibleIbans(text) {
  const matches = new Set();
  // Match EU/EEA IBANs with optional spaces (e.g. DE89 3704 0044 0532 0130 00)
  const re = /\b([A-Z]{2}\d{2}(?:[ \t-]?[A-Z0-9]){11,30})\b/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const candidate = m[1].replace(/[\s-]+/g, '').toUpperCase();
    // Filter out long non-IBAN tokens by checking length & MOD-97 OR explicit IBAN context
    const check = validateIban(candidate);
    if (check.valid) {
      matches.add(candidate);
    } else if (/IBAN/i.test(text.slice(Math.max(0, m.index - 24), m.index)) && candidate.length >= 15 && candidate.length <= 34) {
      // Keep visibly labeled IBAN even if attacker forged check digits incorrectly
      matches.add(candidate);
    }
  }
  return Array.from(matches);
}

/**
 * Extract visible monetary totals from PDF text lines, prioritizing labeled total lines.
 * @param {string[]} lines
 * @returns {{ labeledTotals: Array<{ line: string, amount: bigint }>, allAmounts: bigint[] }}
 */
export function extractVisibleAmounts(lines) {
  const totalKeywordRe = /\b(?:grand\s*total|total\s*(?:due|payable|amount|gross)?|amount\s*due|balance\s*due|gesamtbetrag|gesamtsumme|rechnungsbetrag|endbetrag|brutto(?:betrag)?|zahlbetrag|summe\s*brutto|zu\s*zahlen)\b/i;
  // Support both thousands-grouped (1.190,00 / 1,190.00) and ungrouped arbitrary-length integers (1190.00 / 1190,00),
  // anchored so we never match mid-number (e.g., never extracting 190.00 from 1190.00 or dates like 15.12.2026).
  const amountRe = /(?:(?:[€$£]|\b(?:EUR|USD|GBP|CHF))\s*)?(?<![0-9.,])-?(?:\d{1,3}(?:\.\d{3})+,\d{2}|\d{1,3}(?:,\d{3})+\.\d{2}|\d+[.,]\d{2})(?![0-9.,])(?:\s*(?:[€$£]|(?:EUR|USD|GBP|CHF)\b))?/g;

  const labeledTotals = [];
  const allAmounts = [];

  for (const line of lines) {
    const foundInLine = [];
    amountRe.lastIndex = 0;
    let m;
    while ((m = amountRe.exec(line)) !== null) {
      const val = parseLooseAmount(m[0]);
      if (val !== null) {
        allAmounts.push(val);
        foundInLine.push(val);
      }
    }
    if (foundInLine.length > 0 && totalKeywordRe.test(line)) {
      // Usually the rightmost amount on a total line is the gross/due figure
      labeledTotals.push({ line, amount: foundInLine[foundInLine.length - 1] });
    }
  }

  return { labeledTotals, allAmounts };
}

/**
 * Run Visual PDF vs Hidden XML anti-tampering validation.
 * @param {Buffer} pdfBuf
 * @param {{ externalXml?: string }} [opts]
 * @returns {{ findings: Array<object>, embeddedXml: string|null, meta: object }}
 */
export function lintPdfTamper(pdfBuf, opts = {}) {
  const findings = [];
  const add = (severity, ruleId, ruleName, message, line = 1, column = 1, hint = '') => {
    findings.push({
      severity,
      ruleId,
      ruleName,
      category: 'pdf-anti-tamper',
      line,
      column,
      message,
      hint,
    });
  };

  if (!Buffer.isBuffer(pdfBuf) || pdfBuf.length < 8 || !pdfBuf.subarray(0, 8).toString('latin1').startsWith('%PDF-')) {
    add('error', 'PDF-STRUCT-001', 'Invalid PDF header', 'File does not begin with a valid %PDF- signature.', 1, 1);
    return { findings, embeddedXml: null, meta: { validPdf: false } };
  }

  const inspected = inspectPdfBuffer(pdfBuf);
  const xmlToCompare = opts.externalXml || inspected.embeddedXml;

  if (!xmlToCompare) {
    add(
      'warning',
      'PDF-TAMPER-004',
      'No embedded ZUGFeRD/Factur-X XML found in PDF',
      'PDF contains no embedded CrossIndustryInvoice XML attachment. Visual-vs-XML anti-tampering check skipped.',
      1,
      1,
      'Pass --xml <invoice.xml> to cross-check a detached XRechnung XML against this PDF, or embed factur-x.xml as PDF/A-3.'
    );
    return {
      findings,
      embeddedXml: null,
      meta: {
        validPdf: true,
        hasEmbeddedXml: false,
        visibleLineCount: inspected.visibleLines.length,
      },
    };
  }

  const parsedXml = parseXml(xmlToCompare);
  const rootName = parsedXml.root?.name;
  if (!parsedXml.root || (rootName !== 'CrossIndustryInvoice' && rootName !== 'Invoice' && rootName !== 'CreditNote')) {
    add('error', 'PDF-TAMPER-006', 'Corrupted embedded XML', 'Embedded XML attachment could not be parsed as a valid CrossIndustryInvoice or UBL Invoice/CreditNote.', 1, 1);
    return {
      findings,
      embeddedXml: xmlToCompare,
      meta: { validPdf: true, hasEmbeddedXml: Boolean(inspected.embeddedXml) },
    };
  }

  const xmlSummary = rootName === 'CrossIndustryInvoice'
    ? extractCiiSummary(parsedXml.root)
    : extractUblSummary(parsedXml.root);
  const visibleIbans = extractVisibleIbans(inspected.visibleText);
  const { labeledTotals, allAmounts } = extractVisibleAmounts(inspected.visibleLines);

  // 1. Multiple distinct IBANs on visible invoice warning
  if (visibleIbans.length > 1) {
    add(
      'warning',
      'PDF-TAMPER-005',
      'Multiple distinct IBANs visible on PDF',
      `Visual PDF displays ${visibleIbans.length} distinct IBANs (${visibleIbans.join(', ')}), creating payment-routing ambiguity.`,
      1,
      1,
      'Ensure only the authoritative Payee IBAN appears in the payment section.'
    );
  }

  // 2. IBAN consistency check (PDF-TAMPER-001)
  const xmlIbans = xmlSummary.ibans.map((x) => x.value);
  if (xmlIbans.length > 0 && visibleIbans.length > 0) {
    const mismatchVisible = visibleIbans.filter((v) => !xmlIbans.includes(v));
    if (mismatchVisible.length > 0) {
      add(
        'error',
        'PDF-TAMPER-001',
        'IBAN mismatch between Visual PDF and Hidden XML (Potential Hijacking)',
        `CRITICAL: Visual PDF shows IBAN [${visibleIbans.join(', ')}] while hidden XML BT-84 specifies [${xmlIbans.join(', ')}].`,
        xmlSummary.ibans[0].line || 1,
        1,
        'HALT PAYMENT: Verify supplier bank details out-of-band before paying. This pattern matches invoice-tampering / BEC attacks.'
      );
    }
  } else if (xmlIbans.length > 0 && visibleIbans.length === 0 && inspected.visibleLines.length > 0) {
    add(
      'warning',
      'PDF-TAMPER-001',
      'Hidden XML IBAN not visible on PDF',
      `Hidden XML specifies Payee IBAN ${xmlIbans[0]}, but no matching IBAN was found in visible PDF text.`,
      xmlSummary.ibans[0].line || 1,
      1,
      'Verify that the PDF renders text (not flattened raster) and displays the same IBAN as XML BT-84.'
    );
  }

  // 3. Gross / Due Total consistency check (PDF-TAMPER-002)
  const xmlGrand = parseDecimal(xmlSummary.grandTotal);
  const xmlDue = parseDecimal(xmlSummary.duePayable);
  const targetTotals = [xmlGrand, xmlDue].filter((v) => v !== null);

  if (targetTotals.length > 0 && inspected.visibleLines.length > 0) {
    if (labeledTotals.length > 0) {
      const anyMatches = labeledTotals.some((lt) =>
        targetTotals.some((t) => withinTolerance(lt.amount, t, CENT))
      );
      if (!anyMatches) {
        const shown = labeledTotals.map((lt) => formatDecimal(lt.amount)).join(', ');
        const expected = targetTotals.map((t) => formatDecimal(t)).join(' / ');
        const minDiff = labeledTotals.reduce((best, lt) => {
          for (const t of targetTotals) {
            const d = absDiff(lt.amount, t);
            if (best === null || d < best) best = d;
          }
          return best;
        }, null);
        add(
          'error',
          'PDF-TAMPER-002',
          'Gross/Due Total mismatch between Visual PDF and Hidden XML',
          `CRITICAL: Visual PDF total(s) [${shown}] do not match hidden XML GrandTotal/DuePayable [${expected}] (min diff=${formatDecimal(minDiff)}).`,
          1,
          1,
          'Reject invoice and verify original source; visual PDF and embedded XML totals must match identically.'
        );
      }
    } else if (allAmounts.length > 0) {
      const anyInDoc = allAmounts.some((a) => targetTotals.some((t) => withinTolerance(a, t, CENT)));
      if (!anyInDoc) {
        add(
          'error',
          'PDF-TAMPER-002',
          'Hidden XML total absent from Visual PDF',
          `Hidden XML GrandTotal/DuePayable [${targetTotals.map((t) => formatDecimal(t)).join(' / ')}] does not appear anywhere in extracted visual PDF text.`,
          1,
          1,
          'Verify visual PDF matches the embedded XML amounts.'
        );
      }
    }
  }

  // 4. Invoice Number consistency check (PDF-TAMPER-003)
  if (xmlSummary.invoiceNumber && inspected.visibleText.length > 0) {
    if (!inspected.visibleText.includes(xmlSummary.invoiceNumber)) {
      add(
        'error',
        'PDF-TAMPER-003',
        'Invoice Number mismatch between Visual PDF and Hidden XML',
        `Hidden XML invoice number "${xmlSummary.invoiceNumber}" (BT-1) was not found in the visible PDF text.`,
        1,
        1,
        'Confirm the embedded XML belongs to this visual PDF invoice.'
      );
    }
  }

  return {
    findings,
    embeddedXml: xmlToCompare,
    meta: {
      validPdf: true,
      hasEmbeddedXml: Boolean(inspected.embeddedXml),
      usedExternalXml: Boolean(opts.externalXml),
      streamCount: inspected.streamCount,
      visibleLineCount: inspected.visibleLines.length,
      visibleIbans,
      xmlIbans,
      xmlGrandTotal: xmlSummary.grandTotal,
      xmlDuePayable: xmlSummary.duePayable,
      xmlInvoiceNumber: xmlSummary.invoiceNumber,
    },
  };
}
