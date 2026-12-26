/**
 * Zero-dependency XML parser with exact 1-based line/column tracking,
 * namespace local-name normalization, entity decoding, and strict well-formedness checks.
 */

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/**
 * Decode standard XML entities and numeric character references.
 * Reports malformed entities if strict mode is enabled.
 * @param {string} text
 * @param {Array<{message:string, offset:number}>} [errors]
 * @param {number} [baseOffset=0]
 * @returns {string}
 */
function isValidXmlCharCode(code) {
  return (
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0d ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff)
  );
}

export function decodeXmlEntities(text, errors = null, baseOffset = 0) {
  return text.replace(/&([^;\s<]*);?/g, (full, body, idx) => {
    if (!full.endsWith(';')) {
      if (errors) {
        errors.push({
          message: `Unescaped ampersand or unterminated entity reference "${full.slice(0, 12)}"`,
          offset: baseOffset + idx,
        });
      }
      return full;
    }
    if (body.startsWith('#x') || body.startsWith('#X')) {
      if (!/^#x[0-9a-fA-F]+$/.test(body)) {
        if (errors) errors.push({ message: `Invalid hex character reference "${full}"`, offset: baseOffset + idx });
        return full;
      }
      const code = Number.parseInt(body.slice(2), 16);
      if (Number.isNaN(code) || !isValidXmlCharCode(code)) {
        if (errors) errors.push({ message: `Invalid or disallowed XML hex character reference "${full}"`, offset: baseOffset + idx });
        return full;
      }
      return String.fromCodePoint(code);
    }
    if (body.startsWith('#')) {
      if (!/^#[0-9]+$/.test(body)) {
        if (errors) errors.push({ message: `Invalid decimal character reference "${full}"`, offset: baseOffset + idx });
        return full;
      }
      const code = Number.parseInt(body.slice(1), 10);
      if (Number.isNaN(code) || !isValidXmlCharCode(code)) {
        if (errors) errors.push({ message: `Invalid or disallowed XML decimal character reference "${full}"`, offset: baseOffset + idx });
        return full;
      }
      return String.fromCodePoint(code);
    }
    if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body)) {
      return NAMED_ENTITIES[body];
    }
    if (errors) {
      errors.push({ message: `Unknown XML entity reference "${full}"`, offset: baseOffset + idx });
    }
    return full;
  });
}

/**
 * Compute line/column index lookup table for fast offset -> {line, column}.
 * @param {string} source
 */
export function createLineLocator(source) {
  const lineStarts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 10) {
      lineStarts.push(i + 1);
    }
  }
  return function locate(offset) {
    const clamped = Math.max(0, Math.min(offset, source.length));
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lineStarts[mid] <= clamped) lo = mid + 1;
      else hi = mid - 1;
    }
    const lineIdx = Math.max(0, hi);
    return {
      line: lineIdx + 1,
      column: clamped - lineStarts[lineIdx] + 1,
    };
  };
}

/**
 * Strip namespace prefix: "ram:SellerTradeParty" -> "SellerTradeParty".
 * @param {string} name
 */
export function localName(name) {
  const idx = name.indexOf(':');
  return idx === -1 ? name : name.slice(idx + 1);
}

/**
 * Parse XML document into a lightweight DOM tree with line numbers and strict syntax errors.
 * @param {string} rawXml
 * @returns {{ root: XmlNode|null, errors: Array<{line:number, column:number, message:string}>, prolog: string|null }}
 */
export function parseXml(rawXml) {
  if (typeof rawXml !== 'string') {
    return { root: null, errors: [{ line: 1, column: 1, message: 'XML input must be a string' }], prolog: null };
  }
  const source = rawXml.startsWith('\uFEFF') ? rawXml.slice(1) : rawXml;
  const locate = createLineLocator(source);
  const errors = [];
  let prolog = null;

  const stack = [];
  let root = null;
  let i = 0;
  const len = source.length;

  const pushError = (offset, message) => {
    const pos = locate(offset);
    errors.push({ line: pos.line, column: pos.column, message });
  };

  while (i < len) {
    const lt = source.indexOf('<', i);
    if (lt === -1) {
      const trailing = source.slice(i);
      if (stack.length > 0) {
        const entityErrors = [];
        const decoded = decodeXmlEntities(trailing, entityErrors, i);
        for (const e of entityErrors) pushError(e.offset, e.message);
        stack[stack.length - 1].text += decoded;
      } else if (trailing.trim().length > 0) {
        pushError(i, 'Unexpected text outside root element');
      }
      break;
    }

    if (lt > i) {
      const chunk = source.slice(i, lt);
      if (stack.length > 0) {
        const entityErrors = [];
        const decoded = decodeXmlEntities(chunk, entityErrors, i);
        for (const e of entityErrors) pushError(e.offset, e.message);
        stack[stack.length - 1].text += decoded;
      } else if (chunk.trim().length > 0) {
        pushError(i, 'Unexpected character data before/after root element');
      }
    }

    // Comment <!-- ... -->
    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4);
      if (end === -1) {
        pushError(lt, 'Unterminated XML comment');
        break;
      }
      i = end + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (source.startsWith('<![CDATA[', lt)) {
      const end = source.indexOf(']]>', lt + 9);
      if (end === -1) {
        pushError(lt, 'Unterminated CDATA section');
        break;
      }
      if (stack.length > 0) {
        stack[stack.length - 1].text += source.slice(lt + 9, end);
      } else {
        pushError(lt, 'CDATA section outside root element');
      }
      i = end + 3;
      continue;
    }

    // Processing instruction <?xml ... ?>
    if (source.startsWith('<?', lt)) {
      const end = source.indexOf('?>', lt + 2);
      if (end === -1) {
        pushError(lt, 'Unterminated processing instruction');
        break;
      }
      if (source.startsWith('<?xml', lt)) {
        prolog = source.slice(lt, end + 2);
      }
      i = end + 2;
      continue;
    }

    // DOCTYPE / ENTITY (reject XXE / external DTD in e-invoices as security risk)
    if (source.startsWith('<!DOCTYPE', lt) || source.startsWith('<!ENTITY', lt)) {
      pushError(lt, 'DOCTYPE/ENTITY declarations are forbidden in e-invoice XML (XXE risk)');
      const end = source.indexOf('>', lt + 2);
      if (end === -1) break;
      i = end + 1;
      continue;
    }

    // Closing tag </name>
    if (source.startsWith('</', lt)) {
      const gt = source.indexOf('>', lt + 2);
      if (gt === -1) {
        pushError(lt, 'Unterminated closing tag');
        break;
      }
      const closeName = source.slice(lt + 2, gt).trim();
      if (stack.length === 0) {
        pushError(lt, `Unexpected closing tag </${closeName}> with no matching open tag`);
      } else {
        const top = stack[stack.length - 1];
        if (top.rawName !== closeName) {
          pushError(lt, `Mismatched closing tag </${closeName}>; expected </${top.rawName}> (opened at line ${top.line})`);
          // Try to recover by unwinding if matching ancestor exists
          const matchIdx = stack.findLastIndex((n) => n.rawName === closeName);
          if (matchIdx !== -1) {
            stack.length = matchIdx;
          }
        } else {
          stack.pop();
        }
      }
      i = gt + 1;
      continue;
    }

    // Opening or self-closing tag
    // Find tag end respecting quoted attribute values
    let pos = lt + 1;
    let inQuote = null;
    while (pos < len) {
      const ch = source[pos];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        break;
      } else if (ch === '<') {
        pushError(pos, 'Unexpected "<" inside tag');
        break;
      }
      pos++;
    }
    if (pos >= len || source[pos] !== '>') {
      pushError(lt, 'Unterminated opening tag');
      break;
    }

    const inside = source.slice(lt + 1, pos);
    const selfClosing = inside.endsWith('/');
    const tagBody = selfClosing ? inside.slice(0, -1).trim() : inside.trim();

    const nameMatch = /^([A-Za-z_][\w:.-]*)/.exec(tagBody);
    if (!nameMatch) {
      pushError(lt, `Malformed XML tag "<${tagBody.slice(0, 20)}>"`);
      i = pos + 1;
      continue;
    }

    const rawName = nameMatch[1];
    const attrStr = tagBody.slice(rawName.length);
    const attrs = {};
    const attrRe = /\s+([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let attrMatch;
    let lastAttrEnd = 0;
    while ((attrMatch = attrRe.exec(attrStr)) !== null) {
      const gap = attrStr.slice(lastAttrEnd, attrMatch.index).trim();
      if (gap) {
        pushError(lt + 1 + rawName.length + lastAttrEnd, `Malformed attribute syntax near "${gap.slice(0, 20)}"`);
      }
      const attrName = attrMatch[1];
      const attrVal = attrMatch[2] ?? attrMatch[3] ?? '';
      if (Object.prototype.hasOwnProperty.call(attrs, attrName)) {
        pushError(
          lt + 1 + rawName.length + attrMatch.index,
          `Duplicate attribute "${attrName}" on element <${rawName}>`
        );
      }
      const entErrs = [];
      attrs[attrName] = decodeXmlEntities(attrVal, entErrs, lt + 1 + rawName.length + attrMatch.index);
      for (const e of entErrs) pushError(e.offset, e.message);
      lastAttrEnd = attrRe.lastIndex;
    }
    const leftoverAttr = attrStr.slice(lastAttrEnd).trim();
    if (leftoverAttr) {
      pushError(lt + 1 + rawName.length + lastAttrEnd, `Unparsed attribute fragment "${leftoverAttr.slice(0, 24)}"`);
    }

    const loc = locate(lt);
    const node = {
      rawName,
      name: localName(rawName),
      attrs,
      text: '',
      children: [],
      line: loc.line,
      column: loc.column,
    };

    if (stack.length === 0) {
      if (root !== null) {
        pushError(lt, `Multiple root elements detected: <${rawName}>`);
      } else {
        root = node;
      }
    } else {
      stack[stack.length - 1].children.push(node);
    }

    if (!selfClosing) {
      stack.push(node);
    }
    i = pos + 1;
  }

  for (let s = stack.length - 1; s >= 0; s--) {
    pushError(source.length, `Unclosed XML element <${stack[s].rawName}> opened at line ${stack[s].line}`);
  }

  if (!root && errors.length === 0) {
    pushError(0, 'Empty XML document: no root element found');
  }

  return { root, errors, prolog };
}

/**
 * Find first direct child with matching local name.
 * @param {object|null} node
 * @param {string} name
 */
export function child(node, name) {
  if (!node || !node.children) return null;
  return node.children.find((c) => c.name === name) ?? null;
}

/**
 * Find all direct children with matching local name.
 * @param {object|null} node
 * @param {string} name
 */
export function children(node, name) {
  if (!node || !node.children) return [];
  return node.children.filter((c) => c.name === name);
}

/**
 * Traverse a path of local names: path(root, ['SupplyChainTradeTransaction', 'ApplicableHeaderTradeAgreement'])
 * @param {object|null} node
 * @param {string[]} segments
 */
export function path(node, segments) {
  let curr = node;
  for (const seg of segments) {
    if (!curr) return null;
    curr = child(curr, seg);
  }
  return curr;
}

/**
 * Find all nodes matching a path of local names (supports fan-out on repeated elements).
 * @param {object|null} node
 * @param {string[]} segments
 */
export function pathAll(node, segments) {
  if (!node) return [];
  let current = [node];
  for (const seg of segments) {
    const next = [];
    for (const n of current) {
      for (const c of n.children) {
        if (c.name === seg) next.push(c);
      }
    }
    current = next;
    if (current.length === 0) break;
  }
  return current;
}

/**
 * Trimmed text content of a node, or empty string.
 * @param {object|null} node
 */
export function textOf(node) {
  return node ? node.text.trim() : '';
}

/**
 * Resolve the XML namespace URI actually bound to `node` (by its prefix or default xmlns).
 * Ignores unused xmlns:* declarations on the element.
 * @param {object|null} node
 * @returns {string}
 */
export function boundNamespace(node) {
  if (!node || !node.attrs) return '';
  const colonIdx = node.rawName.indexOf(':');
  if (colonIdx !== -1) {
    const prefix = node.rawName.slice(0, colonIdx);
    return String(node.attrs[`xmlns:${prefix}`] || '');
  }
  return String(node.attrs.xmlns || '');
}
