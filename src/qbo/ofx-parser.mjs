/**
 * Byte-level scanner and unified OFX 1.x (SGML) / OFX 2.x (XML) parser.
 * Zero external dependencies. Preserves exact 1-based line & column coordinates.
 */

/**
 * Windows-1252 printable mappings for bytes 0x80..0x9F.
 * Used both for diagnostic hints and safe read-only fix previews.
 */
export const CP1252_MAP = new Map([
  [0x80, '\u20AC'], // €
  [0x82, '\u201A'], // ‚
  [0x83, '\u0192'], // ƒ
  [0x84, '\u201E'], // „
  [0x85, '\u2026'], // …
  [0x86, '\u2020'], // †
  [0x87, '\u2021'], // ‡
  [0x88, '\u02C6'], // ˆ
  [0x89, '\u2030'], // ‰
  [0x8A, '\u0160'], // Š
  [0x8B, '\u2039'], // ‹
  [0x8C, '\u0152'], // Œ
  [0x8E, '\u017D'], // Ž
  [0x91, '\u2018'], // ‘
  [0x92, '\u2019'], // ’
  [0x93, '\u201C'], // “
  [0x94, '\u201D'], // ”
  [0x95, '\u2022'], // •
  [0x96, '\u2013'], // –
  [0x97, '\u2014'], // —
  [0x98, '\u02DC'], // ˜
  [0x99, '\u2122'], // ™
  [0x9A, '\u0161'], // š
  [0x9B, '\u203A'], // ›
  [0x9C, '\u0153'], // œ
  [0x9E, '\u017E'], // ž
  [0x9F, '\u0178'], // Ÿ
]);

/**
 * Convert a single invalid UTF-8 byte (0x80..0xFF) to a CP1252/Latin-1 Unicode char.
 * @param {number} b
 * @returns {string}
 */
export function byteToCp1252Char(b) {
  if (b >= 0x80 && b <= 0x9F) {
    return CP1252_MAP.get(b) ?? '';
  }
  if (b >= 0xA0 && b <= 0xFF) {
    return String.fromCharCode(b);
  }
  return '';
}

/**
 * Check if a C0 byte is an illegal control character in OFX/QBO/CSV.
 * Allows TAB (0x09), LF (0x0A), CR (0x0D).
 * @param {number} b
 * @returns {boolean}
 */
export function isIllegalC0Byte(b) {
  return (b >= 0x00 && b <= 0x08) || b === 0x0B || b === 0x0C || (b >= 0x0E && b <= 0x1F) || b === 0x7F;
}

/**
 * Format byte or code point as 0xNN / U+NNNN.
 */
function formatHexByte(b) {
  return `0x${b.toString(16).toUpperCase().padStart(2, '0')}`;
}

/**
 * Byte-level scan for invalid UTF-8 sequences and illegal C0/C1 control characters.
 * Also builds a safe UTF-8 string (decoding bad bytes via CP1252 fallback) so downstream
 * structural parsers never crash or skip rules after encountering corrupt bytes.
 *
 * @param {Uint8Array|Buffer} input
 * @returns {{
 *   invalidUtf8: Array<{ line: number, column: number, offset: number, bytes: number[], hex: string, cp1252Char: string }>,
 *   controlChars: Array<{ line: number, column: number, offset: number, codePoint: number, hex: string, kind: 'C0'|'C1' }>,
 *   hasBom: boolean,
 *   text: string,
 * }}
 */
export function scanRawBytes(input) {
  if (!(input instanceof Uint8Array)) {
    throw new TypeError('scanRawBytes expects a Buffer or Uint8Array');
  }

  const invalidUtf8 = [];
  const controlChars = [];
  const len = input.length;
  let i = 0;
  let line = 1;
  let column = 1;
  let hasBom = false;

  if (len >= 3 && input[0] === 0xEF && input[1] === 0xBB && input[2] === 0xBF) {
    hasBom = true;
    i = 3;
  }

  const chunks = [];

  while (i < len) {
    const b0 = input[i];

    // Fast path: ASCII
    if (b0 < 0x80) {
      if (isIllegalC0Byte(b0)) {
        controlChars.push({
          line,
          column,
          offset: i,
          codePoint: b0,
          hex: formatHexByte(b0),
          kind: 'C0',
        });
      }
      chunks.push(String.fromCharCode(b0));
      if (b0 === 0x0A) {
        line++;
        column = 1;
      } else if (b0 === 0x0D) {
        if (i + 1 < len && input[i + 1] === 0x0A) {
          chunks.push('\n');
          i++;
        }
        line++;
        column = 1;
      } else {
        column++;
      }
      i++;
      continue;
    }

    // Validate multi-byte UTF-8 sequence
    const decoded = decodeUtf8At(input, i);
    if (decoded !== null) {
      const { codePoint, length } = decoded;
      // Check C1 control characters encoded as UTF-8 (U+0080..U+009F)
      if (codePoint >= 0x80 && codePoint <= 0x9F) {
        controlChars.push({
          line,
          column,
          offset: i,
          codePoint,
          hex: `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`,
          kind: 'C1',
        });
      }
      chunks.push(String.fromCodePoint(codePoint));
      i += length;
      column++;
      continue;
    }

    // Invalid UTF-8 byte (e.g. raw Windows-1252 or stray continuation byte)
    const cp1252Char = byteToCp1252Char(b0);
    invalidUtf8.push({
      line,
      column,
      offset: i,
      bytes: [b0],
      hex: formatHexByte(b0),
      cp1252Char,
    });
    chunks.push(cp1252Char || '\uFFFD');
    i++;
    column++;
  }

  return {
    invalidUtf8,
    controlChars,
    hasBom,
    text: chunks.join(''),
  };
}

/**
 * Strictly validate and decode one UTF-8 sequence starting at offset `i`.
 * Rejects overlong encodings, UTF-16 surrogates, >U+10FFFF, and truncated sequences.
 * @param {Uint8Array} buf
 * @param {number} i
 * @returns {{ codePoint: number, length: number } | null}
 */
function decodeUtf8At(buf, i) {
  const b0 = buf[i];
  const len = buf.length;

  // 2-byte sequence: C2..DF 80..BF
  if (b0 >= 0xC2 && b0 <= 0xDF) {
    if (i + 1 >= len) return null;
    const b1 = buf[i + 1];
    if ((b1 & 0xC0) !== 0x80) return null;
    const cp = ((b0 & 0x1F) << 6) | (b1 & 0x3F);
    return { codePoint: cp, length: 2 };
  }

  // 3-byte sequence: E0..EF
  if (b0 >= 0xE0 && b0 <= 0xEF) {
    if (i + 2 >= len) return null;
    const b1 = buf[i + 1];
    const b2 = buf[i + 2];
    if ((b1 & 0xC0) !== 0x80 || (b2 & 0xC0) !== 0x80) return null;
    // Reject overlong E0 (b1 < 0xA0) and UTF-16 surrogates ED (b1 >= 0xA0)
    if (b0 === 0xE0 && b1 < 0xA0) return null;
    if (b0 === 0xED && b1 >= 0xA0) return null;
    const cp = ((b0 & 0x0F) << 12) | ((b1 & 0x3F) << 6) | (b2 & 0x3F);
    return { codePoint: cp, length: 3 };
  }

  // 4-byte sequence: F0..F4
  if (b0 >= 0xF0 && b0 <= 0xF4) {
    if (i + 3 >= len) return null;
    const b1 = buf[i + 1];
    const b2 = buf[i + 2];
    const b3 = buf[i + 3];
    if ((b1 & 0xC0) !== 0x80 || (b2 & 0xC0) !== 0x80 || (b3 & 0xC0) !== 0x80) return null;
    if (b0 === 0xF0 && b1 < 0x90) return null;
    if (b0 === 0xF4 && b1 > 0x8F) return null;
    const cp =
      ((b0 & 0x07) << 18) |
      ((b1 & 0x3F) << 12) |
      ((b2 & 0x3F) << 6) |
      (b3 & 0x3F);
    return { codePoint: cp, length: 4 };
  }

  return null;
}

/**
 * Build an array of 0-based line start character offsets for O(log N) offset -> line/column lookup.
 * @param {string} text
 * @returns {number[]}
 */
export function buildLineIndex(text) {
  const offsets = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      offsets.push(i + 1);
    }
  }
  return offsets;
}

/**
 * Convert a 0-based character offset to 1-based { line, column }.
 * @param {number[]} lineOffsets
 * @param {number} pos
 * @returns {{ line: number, column: number }}
 */
export function offsetToLineCol(lineOffsets, pos) {
  let lo = 0;
  let hi = lineOffsets.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (lineOffsets[mid] <= pos) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const lineIdx = Math.max(0, hi);
  return {
    line: lineIdx + 1,
    column: pos - lineOffsets[lineIdx] + 1,
  };
}

/**
 * Known OFX container tags (never leaf scalar values).
 */
const CONTAINER_TAGS = new Set([
  'OFX',
  'SIGNONMSGSRSV1',
  'SONRS',
  'STATUS',
  'FI',
  'BANKMSGSRSV1',
  'STMTTRNRS',
  'STMTRS',
  'BANKACCTFROM',
  'BANKTRANLIST',
  'STMTTRN',
  'LEDGERBAL',
  'AVAILBAL',
  'CREDITCARDMSGSRSV1',
  'CCSTMTTRNRS',
  'CCSTMTRS',
  'CCACCTFROM',
  'INVSTMTMSGSRSV1',
  'INVSTMTTRNRS',
  'INVSTMTRS',
  'PAYEE',
  'CURRENCY',
  'ORIGCURRENCY',
  'BALLIST',
  'BAL',
]);

/**
 * Parse an OFX 1.x (SGML) or OFX 2.x (XML) document into structured headers,
 * account metadata, transactions, balances, and all leaf tag occurrences with line numbers.
 *
 * @param {string} text
 */
export function parseOfxDocument(text) {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lineOffsets = buildLineIndex(normalized);
  const lines = normalized.split('\n');

  const headers = {};
  const headerLines = {};
  let hasXmlDecl = false;
  let hasOfxPi = false;
  let hasSgmlHeader = false;
  let declaredOpeningBalance = null;

  // Locate start of <OFX>
  const ofxStartMatch = /<OFX(?:\s|>)/i.exec(normalized);
  const ofxStartOffset = ofxStartMatch ? ofxStartMatch.index : -1;
  const headerText = ofxStartOffset >= 0 ? normalized.slice(0, ofxStartOffset) : normalized.slice(0, 2000);

  if (/<\?xml\b/i.test(headerText)) hasXmlDecl = true;
  if (/<\?OFX\b/i.test(headerText)) hasOfxPi = true;

  // Parse SGML header key:value lines before <OFX>
  const headerLineCount = ofxStartOffset >= 0
    ? offsetToLineCol(lineOffsets, ofxStartOffset).line - 1
    : Math.min(lines.length, 30);

  for (let idx = 0; idx < headerLineCount; idx++) {
    const rawLine = lines[idx].trim();
    if (!rawLine) continue;
    const kv = /^([A-Z][A-Z0-9._-]*):(.*)$/.exec(rawLine);
    if (kv) {
      const key = kv[1].toUpperCase();
      const val = kv[2].trim();
      headers[key] = val;
      headerLines[key] = idx + 1;
      if (key === 'OFXHEADER') hasSgmlHeader = true;
      if (key === 'OPENING_BALANCE' || key === 'OPENINGBAL') {
        declaredOpeningBalance = { raw: val, line: idx + 1, source: 'header' };
      }
    }
  }

  // Also check XML/SGML comment for opening balance hint: <!-- OPENING_BALANCE: 1000.00 -->
  if (!declaredOpeningBalance) {
    const commentMatch = /<!--\s*OPENING_?BAL(?:ANCE)?\s*[:=]\s*([+-]?[\d,]+(?:\.\d+)?)\s*-->/i.exec(normalized);
    if (commentMatch) {
      const loc = offsetToLineCol(lineOffsets, commentMatch.index);
      declaredOpeningBalance = { raw: commentMatch[1], line: loc.line, source: 'comment' };
    }
  }

  // Parse XML PI attributes if present (<?OFX OFXHEADER="200" VERSION="220" ... ?>)
  if (hasOfxPi) {
    const piMatch = /<\?OFX\s+([^?]+)\?>/i.exec(headerText);
    if (piMatch) {
      const piLine = offsetToLineCol(lineOffsets, piMatch.index).line;
      const attrRe = /([A-Z0-9._-]+)\s*=\s*"([^"]*)"/gi;
      let m;
      while ((m = attrRe.exec(piMatch[1])) !== null) {
        headers[m[1].toUpperCase()] = m[2];
        headerLines[m[1].toUpperCase()] = piLine;
      }
    }
  }

  const version = (hasXmlDecl || hasOfxPi) ? '2.x' : (hasSgmlHeader ? '1.x' : (ofxStartOffset >= 0 ? '1.x' : 'unknown'));
  const format = version === '2.x' ? 'ofx-xml' : (ofxStartOffset >= 0 || hasSgmlHeader ? 'qbo-sgml' : 'unknown');

  // Tokenize OFX body into strict OFX tags (uppercase tag names) and inter-tag text.
  // Keeping tag recognition strict to uppercase OFX identifiers lets us accurately detect
  // unescaped `<` or `>` inside field values (e.g. `<MEMO>Price < 50`, `<NAME>A <foo> B`).
  const bodyStart = ofxStartOffset >= 0 ? ofxStartOffset : 0;
  const tokens = tokenizeOfxBody(normalized, bodyStart, lineOffsets);

  const leafFields = [];
  const intuBids = [];
  const transactions = [];
  const statementDates = { dtServer: null, dtStart: null, dtEnd: null };
  const currencies = [];
  const ledgerBal = { balAmt: null, dtAsOf: null, present: false, line: null };
  const availBal = { balAmt: null, dtAsOf: null, present: false, line: null };

  let hasOfxRoot = ofxStartOffset >= 0;
  let hasMessageSet = false;
  let inLedgerBal = false;
  let inAvailBal = false;
  let currentTrn = null;
  let inNestedPayee = false;

  for (let t = 0; t < tokens.length; t++) {
    const tok = tokens[t];
    if (tok.type === 'open') {
      const tag = tok.tag;
      if (tag === 'OFX') hasOfxRoot = true;
      if (tag === 'BANKMSGSRSV1' || tag === 'CREDITCARDMSGSRSV1' || tag === 'INVSTMTMSGSRSV1') {
        hasMessageSet = true;
      }
      if (tag === 'LEDGERBAL') {
        inLedgerBal = true;
        ledgerBal.present = true;
        ledgerBal.line = tok.line;
        continue;
      }
      if (tag === 'AVAILBAL') {
        inAvailBal = true;
        availBal.present = true;
        availBal.line = tok.line;
        continue;
      }
      if (tag === 'STMTTRN') {
        if (currentTrn) {
          currentTrn.endLine = tok.line - 1;
          transactions.push(currentTrn);
        }
        currentTrn = {
          index: transactions.length,
          startLine: tok.line,
          endLine: tok.line,
          fields: {},
        };
        inNestedPayee = false;
        continue;
      }
      if (tag === 'PAYEE' && currentTrn) {
        // Check if this PAYEE is a container (next token is open tag like <NAME>) or a scalar leaf
        const nextTok = tokens[t + 1];
        if (!nextTok || nextTok.type !== 'text' || !nextTok.rawValue.trim()) {
          inNestedPayee = true;
          continue;
        }
      }

      // Check if followed by text value (leaf field)
      const nextTok = tokens[t + 1];
      if (!CONTAINER_TAGS.has(tag) || (tag === 'PAYEE' && nextTok && nextTok.type === 'text' && nextTok.rawValue.trim())) {
        let rawValue = '';
        let valueLine = tok.line;
        let valueCol = tok.endColumn;
        let valueOffset = tok.endOffset;
        if (nextTok && nextTok.type === 'text') {
          // For SGML leaf tags, value extends up to the first newline (unless XML closed on same line)
          rawValue = nextTok.rawValue;
          valueLine = nextTok.line;
          valueCol = nextTok.column;
          valueOffset = nextTok.startOffset;
        }
        const trimmedValue = extractLeafText(rawValue);
        const fieldObj = {
          tag,
          value: trimmedValue,
          rawValue,
          line: tok.line,
          column: valueCol,
          tagColumn: tok.column,
          valueOffset,
        };
        leafFields.push(fieldObj);

        if (tag === 'INTU.BID') {
          intuBids.push(fieldObj);
        } else if (tag === 'CURDEF') {
          currencies.push(fieldObj);
        } else if (tag === 'DTSERVER' && !statementDates.dtServer) {
          statementDates.dtServer = fieldObj;
        } else if (tag === 'DTSTART' && !statementDates.dtStart) {
          statementDates.dtStart = fieldObj;
        } else if (tag === 'DTEND' && !statementDates.dtEnd) {
          statementDates.dtEnd = fieldObj;
        } else if ((tag === 'OPENINGBAL' || tag === 'INTU.OPENINGBAL') && !declaredOpeningBalance) {
          declaredOpeningBalance = { raw: trimmedValue, line: tok.line, source: 'tag' };
        }

        if (inLedgerBal) {
          if (tag === 'BALAMT') ledgerBal.balAmt = fieldObj;
          if (tag === 'DTASOF') ledgerBal.dtAsOf = fieldObj;
        } else if (inAvailBal) {
          if (tag === 'BALAMT') availBal.balAmt = fieldObj;
          if (tag === 'DTASOF') availBal.dtAsOf = fieldObj;
        } else if (currentTrn) {
          if (inNestedPayee && tag === 'NAME') {
            if (!currentTrn.fields.PAYEE) currentTrn.fields.PAYEE = fieldObj;
          } else {
            currentTrn.fields[tag] = fieldObj;
          }
          currentTrn.endLine = tok.line;
        }
      }
    } else if (tok.type === 'close') {
      const tag = tok.tag;
      if (tag === 'LEDGERBAL') inLedgerBal = false;
      else if (tag === 'AVAILBAL') inAvailBal = false;
      else if (tag === 'PAYEE') inNestedPayee = false;
      else if (tag === 'STMTTRN' && currentTrn) {
        currentTrn.endLine = tok.line;
        transactions.push(currentTrn);
        currentTrn = null;
        inNestedPayee = false;
      }
    }
  }

  if (currentTrn) {
    transactions.push(currentTrn);
  }

  return {
    version,
    format,
    headers,
    headerLines,
    hasXmlDecl,
    hasOfxPi,
    hasSgmlHeader,
    hasOfxRoot,
    hasMessageSet,
    intuBids,
    currencies,
    statementDates,
    ledgerBal,
    availBal,
    declaredOpeningBalance,
    transactions,
    leafFields,
    lines,
  };
}

/**
 * Strip trailing whitespace/newlines from a leaf text value while preserving inner text.
 * In SGML, a leaf value sits on the same line as its opening tag unless intentionally multi-line.
 */
function extractLeafText(rawValue) {
  if (!rawValue) return '';
  // Drop trailing newline + indentation belonging to the next tag
  const stripped = rawValue.replace(/\n[\t ]*$/, '');
  return stripped.trim();
}

/**
 * Tokenize OFX body into strict OFX open/close tags and text runs.
 * Comments (`<!-- ... -->`) are skipped cleanly.
 */
function tokenizeOfxBody(text, startOffset, lineOffsets) {
  const tokens = [];
  // Strict OFX tag: <TAG> or </TAG> where TAG starts with uppercase ASCII letter
  // and contains uppercase letters, digits, dots, underscores, or hyphens.
  const re = /<!--[\s\S]*?-->|<(\/)?([A-Z][A-Z0-9._-]*)>/g;
  re.lastIndex = startOffset;

  let lastIndex = startOffset;
  let match;
  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      const rawValue = text.slice(lastIndex, match.index);
      const loc = offsetToLineCol(lineOffsets, lastIndex);
      tokens.push({
        type: 'text',
        rawValue,
        startOffset: lastIndex,
        endOffset: match.index,
        line: loc.line,
        column: loc.column,
      });
    }

    // Skip comments
    if (match[0].startsWith('<!--')) {
      lastIndex = re.lastIndex;
      continue;
    }

    const isClose = Boolean(match[1]);
    const tag = match[2];
    const startLoc = offsetToLineCol(lineOffsets, match.index);
    const endLoc = offsetToLineCol(lineOffsets, re.lastIndex);
    tokens.push({
      type: isClose ? 'close' : 'open',
      tag,
      startOffset: match.index,
      endOffset: re.lastIndex,
      line: startLoc.line,
      column: startLoc.column,
      endColumn: endLoc.column,
    });
    lastIndex = re.lastIndex;
  }

  if (lastIndex < text.length) {
    const rawValue = text.slice(lastIndex);
    const loc = offsetToLineCol(lineOffsets, lastIndex);
    tokens.push({
      type: 'text',
      rawValue,
      startOffset: lastIndex,
      endOffset: text.length,
      line: loc.line,
      column: loc.column,
    });
  }

  return tokens;
}
