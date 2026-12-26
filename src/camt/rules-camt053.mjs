/**
 * ISO 20022 camt.053 (Bank-to-Customer Statement) XML Static Linter & Exact Reconciler.
 * Supports camt.053.001.02, 001.04, 001.08, 001.10+ with zero external dependencies.
 *
 * Rules:
 *   CAMT-XML-001  XML well-formedness, non-empty input, XXE DOCTYPE/ENTITY guard
 *   CAMT-ROOT-001 Root <Document>, <BkToCstmrStmt>, and ISO 20022 camt.053 namespace check
 *   CAMT-HDR-001  <GrpHdr> mandatory <MsgId> and <CreDtTm>
 *   CAMT-STMT-001 At least one <Stmt>, each with mandatory <Id> and <Acct>
 *   CAMT-IBAN-001 <Acct><Id><IBAN> ISO 13616 MOD-97 + country length (or fallback <Othr><Id>)
 *   CAMT-CCY-001  <Acct><Ccy> ISO-4217 3-letter uppercase & per-statement currency consistency
 *   CAMT-BAL-001  Opening (OPBD / PRCD fallback) & Closing (CLBD) balance presence, amount, CdtDbtInd
 *   CAMT-BAL-002  Exact BigInt balance reconciliation: Opening + sum(BOOK CRDT) - sum(BOOK DBIT) == Closing
 *   CAMT-SUM-001  <TxsSummry><TtlNtries><NbOfNtries> entry count reconciliation (warning)
 *   CAMT-REF-001  Duplicate <AcctSvcrRef> or <NtryRef> detection within a statement
 *   CAMT-DATE-001 Calendar date / ISO-8601 datetime validity on CreDtTm, Bal/Dt, BookgDt, ValDt, FrToDt
 */

import { parseXml, child, children, path, pathAll, textOf, boundNamespace } from '../shared/xml-lite.mjs';
import { parseDecimal, ZERO } from '../shared/decimal.mjs';
import { validateIban } from '../kosit/rules-cii.mjs';

const CAMT053_NS_RE = /^urn:iso:std:iso:20022:tech:xsd:(camt\.053\.001\.(\d{2}))$/i;
const ISO_CCY_RE = /^[A-Z]{3}$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/;
const ISO_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/;

const SCALE = 4;
const FACTOR = 10n ** BigInt(SCALE);

/**
 * Format a BigInt scaled by 10^4 with at least 2 decimal places and up to 4
 * (preserving sub-cent precision without losing 0.0001 digits).
 * @param {bigint} value
 * @returns {string}
 */
export function formatExactAmount(value) {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const whole = abs / FACTOR;
  const fracRaw = String(abs % FACTOR).padStart(SCALE, '0');
  const fracTrimmed = fracRaw.replace(/0+$/, '');
  const frac = fracTrimmed.length < 2 ? fracRaw.slice(0, 2) : fracTrimmed;
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

/**
 * Validate real Gregorian calendar date (year 1900..2199, real month/day including leap years).
 * @param {number} y
 * @param {number} m
 * @param {number} d
 */
function isRealCalendarDate(y, m, d) {
  if (y < 1900 || y > 2199 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Validate an ISO-8601 date string (YYYY-MM-DD, optional timezone).
 * Returns normalized YYYY-MM-DD if valid, or null.
 * @param {string} raw
 * @returns {string|null}
 */
export function parseIsoDate(raw) {
  const s = String(raw || '').trim();
  const match = ISO_DATE_RE.exec(s);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!isRealCalendarDate(y, m, d)) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

/**
 * Validate an ISO-8601 datetime string (YYYY-MM-DDTHH:MM:SS[.fff][Z|±HH:MM]).
 * Returns normalized YYYY-MM-DD date part if valid, or null.
 * @param {string} raw
 * @returns {string|null}
 */
export function parseIsoDateTime(raw) {
  const s = String(raw || '').trim();
  const match = ISO_DATETIME_RE.exec(s);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!isRealCalendarDate(y, m, d)) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

/**
 * Parse a strictly non-negative ISO 20022 decimal amount (dot decimal, max 4 decimals exact).
 * @param {string} raw
 * @returns {bigint|null}
 */
function parseNonNegativeAmount(raw) {
  const s = String(raw || '').trim();
  if (!s || s.startsWith('-') || s.startsWith('+')) return null;
  if (!/^\d+(?:\.\d+)?$/.test(s)) return null;
  const val = parseDecimal(s, { decimalSep: '.' });
  if (val === null || val < ZERO) return null;
  return val;
}

/**
 * Detect camt.053 namespace version strictly from the root element's actually bound namespace
 * (ignoring unused xmlns:* declarations).
 * @param {object} root
 * @returns {{ xmlns: string, camtVersion: string|null, revision: string|null }}
 */
function detectCamtNamespace(root) {
  const ns = boundNamespace(root).trim();
  const m = CAMT053_NS_RE.exec(ns);
  if (m) {
    return {
      xmlns: ns,
      camtVersion: m[1].toLowerCase(),
      revision: m[2],
    };
  }
  return {
    xmlns: ns,
    camtVersion: null,
    revision: null,
  };
}

/**
 * Extract entry status supporting both camt.053.001.02 (<Sts>BOOK</Sts>)
 * and camt.053.001.08 (<Sts><Cd>BOOK</Cd></Sts> or <Sts><Prtry>...</Prtry></Sts>).
 * Missing <Sts> defaults to BOOK per ISO 20022 booked-entry convention.
 * @param {object} ntry
 */
function extractEntryStatus(ntry) {
  const stsNode = child(ntry, 'Sts');
  if (!stsNode) {
    return { code: 'BOOK', explicit: false, node: null };
  }
  const cdNode = child(stsNode, 'Cd');
  if (cdNode) {
    const code = textOf(cdNode).toUpperCase();
    return { code: code || 'BOOK', explicit: Boolean(code), node: cdNode };
  }
  const prtryNode = child(stsNode, 'Prtry');
  if (prtryNode) {
    const code = textOf(prtryNode).toUpperCase();
    return { code: code || 'BOOK', explicit: Boolean(code), node: prtryNode };
  }
  const direct = textOf(stsNode).toUpperCase();
  return { code: direct || 'BOOK', explicit: Boolean(direct), node: stsNode };
}

/**
 * Extract counterparty name from NtryDtls/TxDtls/RltdPties/(Dbtr|Cdtr)/(Pty/)?Nm.
 * Supports both camt.053.001.02 (Dbtr/Nm) and camt.053.001.08 (Dbtr/Pty/Nm).
 * For CRDT entries prefers Dbtr (payer), for DBIT entries prefers Cdtr (payee).
 * @param {object} ntry
 * @param {string} indicator
 * @returns {string}
 */
function extractCounterparty(ntry, indicator) {
  const txNodes = pathAll(ntry, ['NtryDtls', 'TxDtls']);
  const preferredOrder = indicator === 'CRDT' ? ['Dbtr', 'Cdtr'] : ['Cdtr', 'Dbtr'];
  const names = [];
  const seen = new Set();

  for (const tx of txNodes) {
    const rltd = child(tx, 'RltdPties');
    if (!rltd) continue;
    let found = '';
    for (const partyTag of preferredOrder) {
      const partyNode = child(rltd, partyTag);
      if (!partyNode) continue;
      // 001.08 path: <Dbtr><Pty><Nm> or 001.02 path: <Dbtr><Nm>
      const nm = textOf(path(partyNode, ['Pty', 'Nm'])) || textOf(child(partyNode, 'Nm'));
      if (nm) {
        found = nm;
        break;
      }
    }
    if (found && !seen.has(found)) {
      seen.add(found);
      names.push(found);
    }
  }
  return names.join('; ');
}

/**
 * Extract remittance info from NtryDtls/TxDtls/RmtInf/Ustrd (fallback AddtlNtryInf).
 * @param {object} ntry
 * @returns {string}
 */
function extractRemittance(ntry) {
  const ustrdNodes = pathAll(ntry, ['NtryDtls', 'TxDtls', 'RmtInf', 'Ustrd']);
  const parts = [];
  for (const n of ustrdNodes) {
    const t = textOf(n);
    if (t) parts.push(t);
  }
  if (parts.length > 0) return parts.join(' ');
  return textOf(child(ntry, 'AddtlNtryInf'));
}

/**
 * Extract EndToEndId fallback reference from NtryDtls/TxDtls/Refs/EndToEndId.
 * @param {object} ntry
 * @returns {string}
 */
function extractEndToEndId(ntry) {
  const refNode = path(ntry, ['NtryDtls', 'TxDtls', 'Refs', 'EndToEndId']);
  const val = textOf(refNode);
  if (!val || val.toUpperCase() === 'NOTPROVIDED') return '';
  return val;
}

/**
 * Validate an ISO 20022 camt.053 XML string.
 * @param {string} xmlText
 * @returns {{ findings: Array<object>, meta: object }}
 */
export function lintCamt053Xml(xmlText) {
  const findings = [];
  const add = (severity, ruleId, ruleName, message, line = 1, column = 1, hint = '') => {
    findings.push({
      severity,
      ruleId,
      ruleName,
      category: 'camt053',
      line,
      column,
      message,
      hint,
    });
  };

  const validateDateContainer = (containerNode, label, required, parentLine) => {
    if (!containerNode) {
      if (required) {
        add(
          'error',
          'CAMT-DATE-001',
          'Missing required date element',
          `Missing required date container <${label}>.`,
          parentLine || 1,
          1,
          `Provide <${label}><Dt>YYYY-MM-DD</Dt></${label}> or <DtTm>YYYY-MM-DDTHH:MM:SSZ</DtTm>.`
        );
      }
      return '';
    }
    const dtNode = child(containerNode, 'Dt');
    const dtTmNode = child(containerNode, 'DtTm');
    if (dtNode) {
      const raw = textOf(dtNode);
      const parsed = parseIsoDate(raw);
      if (!parsed) {
        add(
          'error',
          'CAMT-DATE-001',
          'Invalid ISO calendar date',
          `${label}/Dt "${raw}" is not a valid ISO-8601 calendar date (YYYY-MM-DD).`,
          dtNode.line,
          dtNode.column,
          'Use a valid real calendar date in YYYY-MM-DD format.'
        );
        return '';
      }
      return parsed;
    }
    if (dtTmNode) {
      const raw = textOf(dtTmNode);
      const parsed = parseIsoDateTime(raw);
      if (!parsed) {
        add(
          'error',
          'CAMT-DATE-001',
          'Invalid ISO datetime',
          `${label}/DtTm "${raw}" is not a valid ISO-8601 calendar datetime.`,
          dtTmNode.line,
          dtTmNode.column,
          'Use a valid ISO-8601 datetime such as 2026-03-15T10:30:00Z.'
        );
        return '';
      }
      return parsed;
    }
    add(
      'error',
      'CAMT-DATE-001',
      'Empty date container',
      `<${label}> must contain either <Dt> or <DtTm>.`,
      containerNode.line,
      containerNode.column,
      `Add <Dt>YYYY-MM-DD</Dt> or <DtTm>YYYY-MM-DDTHH:MM:SSZ</DtTm> inside <${label}>.`
    );
    return '';
  };

  const emptyMeta = {
    camtVersion: null,
    xmlns: '',
    msgId: '',
    creDtTm: '',
    statements: [],
    transactions: [],
  };

  // CAMT-XML-001: Empty check, XML well-formedness, XXE guard
  if (typeof xmlText !== 'string' || xmlText.trim().length === 0) {
    add(
      'error',
      'CAMT-XML-001',
      'Empty XML document',
      'Input XML file is empty.',
      1,
      1,
      'Provide a valid ISO 20022 camt.053 XML bank statement.'
    );
    return { findings, meta: emptyMeta };
  }

  const parsed = parseXml(xmlText);
  for (const err of parsed.errors) {
    add(
      'error',
      'CAMT-XML-001',
      'XML well-formedness or security error',
      err.message,
      err.line,
      err.column,
      'Ensure the XML is well-formed and contains no DOCTYPE or ENTITY declarations.'
    );
  }

  if (!parsed.root) {
    return { findings, meta: emptyMeta };
  }

  const root = parsed.root;
  const nsInfo = detectCamtNamespace(root);

  // CAMT-ROOT-001: <Document>, xmlns camt.053.001.XX, <BkToCstmrStmt>
  if (root.name !== 'Document') {
    add(
      'error',
      'CAMT-ROOT-001',
      'Invalid camt.053 root element',
      `Expected root element <Document>, found <${root.rawName}>.`,
      root.line,
      root.column,
      'Ensure the file is an ISO 20022 camt.053 bank statement rooted at <Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">.'
    );
    return { findings, meta: { ...emptyMeta, xmlns: nsInfo.xmlns } };
  }

  if (!nsInfo.camtVersion) {
    add(
      'error',
      'CAMT-ROOT-001',
      'Missing or invalid camt.053 XML namespace',
      nsInfo.xmlns
        ? `Namespace "${nsInfo.xmlns}" is not an ISO 20022 camt.053 namespace (expected urn:iso:std:iso:20022:tech:xsd:camt.053.001.XX).`
        : 'Missing ISO 20022 camt.053 xmlns attribute on <Document>.',
      root.line,
      root.column,
      'Set xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02" or "urn:iso:std:iso:20022:tech:xsd:camt.053.001.08".'
    );
  }

  const bkToCstmrStmt = child(root, 'BkToCstmrStmt');
  if (!bkToCstmrStmt) {
    add(
      'error',
      'CAMT-ROOT-001',
      'Missing BkToCstmrStmt element',
      'Missing mandatory <BkToCstmrStmt> element under <Document>.',
      root.line,
      root.column,
      'Wrap <GrpHdr> and <Stmt> inside <BkToCstmrStmt>.'
    );
    return {
      findings,
      meta: { ...emptyMeta, camtVersion: nsInfo.camtVersion, xmlns: nsInfo.xmlns },
    };
  }

  // CAMT-HDR-001: <GrpHdr> with <MsgId> and valid ISO-8601 <CreDtTm>
  const grpHdr = child(bkToCstmrStmt, 'GrpHdr');
  let msgId = '';
  let creDtTmRaw = '';
  if (!grpHdr) {
    add(
      'error',
      'CAMT-HDR-001',
      'Missing Group Header',
      'Missing mandatory <GrpHdr> element inside <BkToCstmrStmt>.',
      bkToCstmrStmt.line,
      bkToCstmrStmt.column,
      'Add <GrpHdr> containing <MsgId> and <CreDtTm>.'
    );
  } else {
    const msgIdNode = child(grpHdr, 'MsgId');
    msgId = textOf(msgIdNode);
    if (!msgId) {
      add(
        'error',
        'CAMT-HDR-001',
        'Missing Group Header MsgId',
        'Mandatory <GrpHdr><MsgId> is missing or empty.',
        msgIdNode?.line || grpHdr.line,
        msgIdNode?.column || 1,
        'Provide a unique message identifier in <GrpHdr><MsgId>.'
      );
    }

    const creDtTmNode = child(grpHdr, 'CreDtTm');
    creDtTmRaw = textOf(creDtTmNode);
    if (!creDtTmRaw) {
      add(
        'error',
        'CAMT-HDR-001',
        'Missing Group Header CreDtTm',
        'Mandatory <GrpHdr><CreDtTm> is missing or empty.',
        creDtTmNode?.line || grpHdr.line,
        creDtTmNode?.column || 1,
        'Provide a valid ISO-8601 creation timestamp in <GrpHdr><CreDtTm>.'
      );
    } else if (!parseIsoDateTime(creDtTmRaw)) {
      add(
        'error',
        'CAMT-DATE-001',
        'Invalid Group Header CreDtTm',
        `GrpHdr/CreDtTm "${creDtTmRaw}" is not a valid ISO-8601 calendar datetime.`,
        creDtTmNode.line,
        creDtTmNode.column,
        'Use a valid real calendar datetime like 2026-03-15T10:00:00Z.'
      );
      add(
        'error',
        'CAMT-HDR-001',
        'Invalid Group Header CreDtTm',
        `Group Header <CreDtTm> "${creDtTmRaw}" failed ISO-8601 datetime validation.`,
        creDtTmNode.line,
        creDtTmNode.column,
        'Provide a valid ISO-8601 creation datetime in <GrpHdr><CreDtTm>.'
      );
    }
  }

  // CAMT-STMT-001: At least one <Stmt>, each independently validated
  const stmtNodes = children(bkToCstmrStmt, 'Stmt');
  if (stmtNodes.length === 0) {
    add(
      'error',
      'CAMT-STMT-001',
      'Missing Statement element',
      'At least one <Stmt> element is required under <BkToCstmrStmt>.',
      bkToCstmrStmt.line,
      bkToCstmrStmt.column,
      'Add at least one <Stmt> with <Id>, <Acct>, and <Bal> elements.'
    );
  }

  const statements = [];
  const transactions = [];

  for (let sIdx = 0; sIdx < stmtNodes.length; sIdx++) {
    const stmt = stmtNodes[sIdx];
    const idNode = child(stmt, 'Id');
    const stmtId = textOf(idNode);
    const stmtLabel = stmtId || `#${sIdx + 1}`;

    if (!stmtId) {
      add(
        'error',
        'CAMT-STMT-001',
        'Missing Statement Id',
        `Statement #${sIdx + 1}: mandatory <Stmt><Id> is missing or empty.`,
        idNode?.line || stmt.line,
        idNode?.column || 1,
        'Provide a unique statement identifier in <Stmt><Id>.'
      );
    }

    // Optional <Stmt><CreDtTm> date validation
    const stmtCreDtTmNode = child(stmt, 'CreDtTm');
    if (stmtCreDtTmNode) {
      const raw = textOf(stmtCreDtTmNode);
      if (raw && !parseIsoDateTime(raw)) {
        add(
          'error',
          'CAMT-DATE-001',
          'Invalid Statement CreDtTm',
          `Statement "${stmtLabel}": Stmt/CreDtTm "${raw}" is not a valid ISO-8601 calendar datetime.`,
          stmtCreDtTmNode.line,
          stmtCreDtTmNode.column,
          'Use a valid ISO-8601 datetime such as 2026-03-15T23:59:59Z.'
        );
      }
    }

    // Optional <Stmt><FrToDt> date validation
    const frToDtNode = child(stmt, 'FrToDt');
    if (frToDtNode) {
      const frNode = child(frToDtNode, 'FrDtTm');
      const toNode = child(frToDtNode, 'ToDtTm');
      if (frNode) {
        const raw = textOf(frNode);
        if (!parseIsoDateTime(raw)) {
          add(
            'error',
            'CAMT-DATE-001',
            'Invalid FrToDt/FrDtTm',
            `Statement "${stmtLabel}": FrToDt/FrDtTm "${raw}" is not a valid ISO-8601 calendar datetime.`,
            frNode.line,
            frNode.column,
            'Provide a valid ISO-8601 datetime in <FrDtTm>.'
          );
        }
      }
      if (toNode) {
        const raw = textOf(toNode);
        if (!parseIsoDateTime(raw)) {
          add(
            'error',
            'CAMT-DATE-001',
            'Invalid FrToDt/ToDtTm',
            `Statement "${stmtLabel}": FrToDt/ToDtTm "${raw}" is not a valid ISO-8601 calendar datetime.`,
            toNode.line,
            toNode.column,
            'Provide a valid ISO-8601 datetime in <ToDtTm>.'
          );
        }
      }
    }

    // <Stmt><Acct>: CAMT-STMT-001, CAMT-IBAN-001, CAMT-CCY-001
    const acctNode = child(stmt, 'Acct');
    let accountId = '';
    let acctCcy = '';
    let acctCcyValid = false;
    let stmtHasCurrencyError = false;

    if (!acctNode) {
      add(
        'error',
        'CAMT-STMT-001',
        'Missing Account element',
        `Statement "${stmtLabel}": mandatory <Stmt><Acct> element is missing.`,
        stmt.line,
        stmt.column,
        'Add <Acct> with <Id><IBAN> (or <Othr><Id>) and <Ccy>.'
      );
    } else {
      const acctIdNode = child(acctNode, 'Id');
      const ibanNode = child(acctIdNode, 'IBAN');
      const othrIdNode = path(acctIdNode, ['Othr', 'Id']);
      const ibanRaw = textOf(ibanNode);
      const othrRaw = textOf(othrIdNode);

      if (ibanRaw) {
        const ibanCheck = validateIban(ibanRaw);
        accountId = ibanCheck.normalized;
        if (!ibanCheck.valid) {
          add(
            'error',
            'CAMT-IBAN-001',
            'Invalid Account IBAN',
            `Statement "${stmtLabel}": Account IBAN "${ibanRaw}" failed validation: ${ibanCheck.reason}.`,
            ibanNode.line,
            ibanNode.column,
            'Verify the IBAN check digits (ISO 13616 MOD-97) and country length.'
          );
        }
      } else if (othrRaw) {
        accountId = othrRaw;
      } else {
        add(
          'error',
          'CAMT-IBAN-001',
          'Missing Account Identifier (IBAN or Othr/Id)',
          `Statement "${stmtLabel}": <Acct><Id> must contain either a valid <IBAN> or <Othr><Id>.`,
          acctIdNode?.line || acctNode.line,
          acctIdNode?.column || 1,
          'Populate <Acct><Id><IBAN> (or <Acct><Id><Othr><Id> for non-IBAN accounts).'
        );
      }

      const ccyNode = child(acctNode, 'Ccy');
      acctCcy = textOf(ccyNode);
      if (!acctCcy || !ISO_CCY_RE.test(acctCcy)) {
        stmtHasCurrencyError = true;
        add(
          'error',
          'CAMT-CCY-001',
          'Missing or invalid Account Currency',
          `Statement "${stmtLabel}": <Acct><Ccy> must be a 3-letter uppercase ISO-4217 code (found "${acctCcy}").`,
          ccyNode?.line || acctNode.line,
          ccyNode?.column || 1,
          'Set <Acct><Ccy> to a valid 3-letter ISO-4217 currency code such as EUR or USD.'
        );
      } else {
        acctCcyValid = true;
      }
    }

    // Helper to validate Amt Ccy attribute against statement account currency
    const checkAmtCurrency = (amtNode, contextLabel) => {
      if (!amtNode) return { ccy: '', valid: false };
      const ccyAttr = typeof amtNode.attrs?.Ccy === 'string' ? amtNode.attrs.Ccy.trim() : '';
      if (!ccyAttr || !ISO_CCY_RE.test(ccyAttr)) {
        stmtHasCurrencyError = true;
        add(
          'error',
          'CAMT-CCY-001',
          'Missing or invalid Amt Ccy attribute',
          `Statement "${stmtLabel}": ${contextLabel} <Amt> must have a valid 3-letter uppercase Ccy attribute (found "${ccyAttr}").`,
          amtNode.line,
          amtNode.column,
          acctCcyValid ? `Set Ccy="${acctCcy}" on <Amt>.` : 'Set a valid 3-letter ISO-4217 Ccy attribute on <Amt>.'
        );
        return { ccy: ccyAttr, valid: false };
      }
      if (acctCcyValid && ccyAttr !== acctCcy) {
        stmtHasCurrencyError = true;
        add(
          'error',
          'CAMT-CCY-001',
          'Currency mismatch within statement',
          `Statement "${stmtLabel}": ${contextLabel} currency "${ccyAttr}" does not match account currency "${acctCcy}".`,
          amtNode.line,
          amtNode.column,
          `Ensure all amounts in statement "${stmtLabel}" use Ccy="${acctCcy}".`
        );
        return { ccy: ccyAttr, valid: false };
      }
      return { ccy: ccyAttr, valid: true };
    };

    // CAMT-BAL-001: Balances (OPBD / PRCD fallback, CLBD)
    const balNodes = children(stmt, 'Bal');
    let opbdBal = null;
    let prcdBal = null;
    let clbdBal = null;

    for (let bIdx = 0; bIdx < balNodes.length; bIdx++) {
      const bal = balNodes[bIdx];
      const balCode = textOf(path(bal, ['Tp', 'CdOrPrtry', 'Cd'])).toUpperCase();
      const balLabel = balCode || `Bal#${bIdx + 1}`;

      const amtNode = child(bal, 'Amt');
      const amtRaw = textOf(amtNode);
      const amtVal = parseNonNegativeAmount(amtRaw);
      checkAmtCurrency(amtNode, `Balance(${balLabel})`);

      if (amtVal === null) {
        add(
          'error',
          'CAMT-BAL-001',
          'Invalid Balance Amount',
          `Statement "${stmtLabel}": Balance(${balLabel}) <Amt> "${amtRaw}" must be a non-negative decimal number.`,
          amtNode?.line || bal.line,
          amtNode?.column || 1,
          'Provide a non-negative decimal amount (use <CdtDbtInd>DBIT</CdtDbtInd> for negative/overdraft balances).'
        );
      }

      const indNode = child(bal, 'CdtDbtInd');
      const indVal = textOf(indNode).toUpperCase();
      const indValid = indVal === 'CRDT' || indVal === 'DBIT';
      if (!indValid) {
        add(
          'error',
          'CAMT-BAL-001',
          'Invalid Balance Credit/Debit Indicator',
          `Statement "${stmtLabel}": Balance(${balLabel}) <CdtDbtInd> must be "CRDT" or "DBIT" (found "${textOf(indNode)}").`,
          indNode?.line || bal.line,
          indNode?.column || 1,
          'Set <CdtDbtInd> to CRDT (credit/positive) or DBIT (debit/overdraft).'
        );
      }

      const dtContainer = child(bal, 'Dt');
      const balDate = validateDateContainer(dtContainer, `Bal(${balLabel})/Dt`, true, bal.line);

      if (amtVal !== null && indValid) {
        const signed = indVal === 'DBIT' ? -amtVal : amtVal;
        const record = { code: balCode, amount: amtVal, indicator: indVal, signed, date: balDate, line: bal.line };
        if (balCode === 'OPBD' && !opbdBal) opbdBal = record;
        else if (balCode === 'PRCD' && !prcdBal) prcdBal = record;
        else if (balCode === 'CLBD' && !clbdBal) clbdBal = record;
      }
    }

    const openingBal = opbdBal || prcdBal;
    if (!openingBal) {
      add(
        'error',
        'CAMT-BAL-001',
        'Missing Opening Booked Balance',
        `Statement "${stmtLabel}": missing valid Opening Booked balance (OPBD, or PRCD fallback).`,
        stmt.line,
        stmt.column,
        'Include a <Bal> with <Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp>, valid <Amt>, <CdtDbtInd>, and <Dt>.'
      );
    }
    if (!clbdBal) {
      add(
        'error',
        'CAMT-BAL-001',
        'Missing Closing Booked Balance',
        `Statement "${stmtLabel}": missing valid Closing Booked balance (CLBD).`,
        stmt.line,
        stmt.column,
        'Include a <Bal> with <Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp>, valid <Amt>, <CdtDbtInd>, and <Dt>.'
      );
    }

    // Iterate entries <Ntry>: CAMT-BAL-002, CAMT-REF-001, CAMT-DATE-001, CAMT-CCY-001, CSV extraction
    const ntryNodes = children(stmt, 'Ntry');
    let bookedCreditSum = ZERO;
    let bookedDebitSum = ZERO;
    let bookedCount = 0;
    let pendingOrInfoCount = 0;
    let allBookedEntriesMathValid = true;

    const seenAcctSvcrRefs = new Map();
    const seenNtryRefs = new Map();

    for (let eIdx = 0; eIdx < ntryNodes.length; eIdx++) {
      const ntry = ntryNodes[eIdx];
      const entryLabel = `Ntry#${eIdx + 1}`;

      const amtNode = child(ntry, 'Amt');
      const amtRaw = textOf(amtNode);
      const amtVal = parseNonNegativeAmount(amtRaw);
      const amtCcyCheck = checkAmtCurrency(amtNode, entryLabel);
      const amtCcy = amtCcyCheck.ccy;

      if (amtVal === null) {
        add(
          'error',
          'CAMT-BAL-002',
          'Invalid Entry Amount',
          `Statement "${stmtLabel}": ${entryLabel} <Amt> "${amtRaw}" must be a non-negative decimal number.`,
          amtNode?.line || ntry.line,
          amtNode?.column || 1,
          'Provide a non-negative decimal amount in <Ntry><Amt>.'
        );
      }

      const indNode = child(ntry, 'CdtDbtInd');
      const indVal = textOf(indNode).toUpperCase();
      const indValid = indVal === 'CRDT' || indVal === 'DBIT';
      if (!indValid) {
        add(
          'error',
          'CAMT-BAL-002',
          'Invalid Entry Credit/Debit Indicator',
          `Statement "${stmtLabel}": ${entryLabel} <CdtDbtInd> must be "CRDT" or "DBIT" (found "${textOf(indNode)}").`,
          indNode?.line || ntry.line,
          indNode?.column || 1,
          'Set <CdtDbtInd> to CRDT or DBIT.'
        );
      }

      const statusInfo = extractEntryStatus(ntry);
      const isBooked = statusInfo.code === 'BOOK';

      if (isBooked) {
        bookedCount++;
        if (amtVal !== null && indValid && amtCcyCheck.valid) {
          if (indVal === 'CRDT') bookedCreditSum += amtVal;
          else bookedDebitSum += amtVal;
        } else {
          allBookedEntriesMathValid = false;
        }
      } else {
        pendingOrInfoCount++;
      }

      const bookgDtNode = child(ntry, 'BookgDt');
      const valDtNode = child(ntry, 'ValDt');
      const bookingDate = bookgDtNode ? validateDateContainer(bookgDtNode, `${entryLabel}/BookgDt`, true, ntry.line) : '';
      const valueDate = valDtNode ? validateDateContainer(valDtNode, `${entryLabel}/ValDt`, true, ntry.line) : '';

      // CAMT-REF-001: Duplicate AcctSvcrRef / NtryRef within same <Stmt>
      const acctSvcrRefNode = child(ntry, 'AcctSvcrRef');
      const acctSvcrRef = textOf(acctSvcrRefNode);
      if (acctSvcrRef) {
        if (seenAcctSvcrRefs.has(acctSvcrRef)) {
          const prevLine = seenAcctSvcrRefs.get(acctSvcrRef);
          add(
            'error',
            'CAMT-REF-001',
            'Duplicate AcctSvcrRef in Statement',
            `Statement "${stmtLabel}": duplicate <AcctSvcrRef> "${acctSvcrRef}" (first seen at line ${prevLine}).`,
            acctSvcrRefNode.line,
            acctSvcrRefNode.column,
            'Remove duplicate bank entry to prevent double-posting in ERP/accounting.'
          );
        } else {
          seenAcctSvcrRefs.set(acctSvcrRef, acctSvcrRefNode.line);
        }
      }

      const ntryRefNode = child(ntry, 'NtryRef');
      const ntryRef = textOf(ntryRefNode);
      if (ntryRef) {
        if (seenNtryRefs.has(ntryRef)) {
          const prevLine = seenNtryRefs.get(ntryRef);
          add(
            'error',
            'CAMT-REF-001',
            'Duplicate NtryRef in Statement',
            `Statement "${stmtLabel}": duplicate <NtryRef> "${ntryRef}" (first seen at line ${prevLine}).`,
            ntryRefNode.line,
            ntryRefNode.column,
            'Ensure each entry in the statement carries a unique <NtryRef>.'
          );
        } else {
          seenNtryRefs.set(ntryRef, ntryRefNode.line);
        }
      }

      const signedAmountStr =
        amtVal !== null && indValid
          ? formatExactAmount(indVal === 'DBIT' ? -amtVal : amtVal)
          : '';
      const refValue = acctSvcrRef || ntryRef || extractEndToEndId(ntry);
      const counterparty = extractCounterparty(ntry, indVal);
      const remittance = extractRemittance(ntry);

      transactions.push({
        statementId: stmtId,
        iban: accountId,
        bookingDate,
        valueDate,
        status: statusInfo.code,
        indicator: indValid ? indVal : textOf(indNode),
        signedAmount: signedAmountStr,
        currency: amtCcy || acctCcy,
        ref: refValue,
        counterparty,
        remittance,
      });
    }

    // CAMT-BAL-002: Exact BigInt opening + booked net == closing
    let reconciled = null;
    if (openingBal && clbdBal && allBookedEntriesMathValid && !stmtHasCurrencyError) {
      const netBooked = bookedCreditSum - bookedDebitSum;
      const expectedClosing = openingBal.signed + netBooked;
      if (expectedClosing !== clbdBal.signed) {
        reconciled = false;
        const diff = clbdBal.signed - expectedClosing;
        const ccySuffix = acctCcy ? ` ${acctCcy}` : '';
        add(
          'error',
          'CAMT-BAL-002',
          'Exact Statement Balance Reconciliation Mismatch',
          `Statement "${stmtLabel}": opening (${formatExactAmount(openingBal.signed)}) + net booked (${formatExactAmount(netBooked)}; CRDT ${formatExactAmount(bookedCreditSum)} - DBIT ${formatExactAmount(bookedDebitSum)}) = expected closing ${formatExactAmount(expectedClosing)}, but actual CLBD is ${formatExactAmount(clbdBal.signed)} (diff ${formatExactAmount(diff)}${ccySuffix}).`,
          clbdBal.line,
          1,
          `Verify missing/duplicate BOOK entries or update CLBD to ${formatExactAmount(expectedClosing)}${ccySuffix}.`
        );
      } else {
        reconciled = true;
      }
    }

    // CAMT-SUM-001: Optional TxsSummry/TtlNtries/NbOfNtries check
    const nbOfNtriesNode = path(stmt, ['TxsSummry', 'TtlNtries', 'NbOfNtries']);
    if (nbOfNtriesNode) {
      const rawCount = textOf(nbOfNtriesNode);
      if (!/^\d+$/.test(rawCount) || Number(rawCount) !== ntryNodes.length) {
        add(
          'warning',
          'CAMT-SUM-001',
          'TxsSummry NbOfNtries count mismatch',
          `Statement "${stmtLabel}": TxsSummry/TtlNtries/NbOfNtries declares "${rawCount}", but actual <Ntry> count is ${ntryNodes.length}.`,
          nbOfNtriesNode.line,
          nbOfNtriesNode.column,
          `Update <NbOfNtries> to ${ntryNodes.length} or check for truncated entries.`
        );
      }
    }

    statements.push({
      id: stmtId,
      accountId,
      currency: acctCcy,
      openingBalance: openingBal ? formatExactAmount(openingBal.signed) : null,
      closingBalance: clbdBal ? formatExactAmount(clbdBal.signed) : null,
      bookedCreditTotal: formatExactAmount(bookedCreditSum),
      bookedDebitTotal: formatExactAmount(bookedDebitSum),
      netBooked: formatExactAmount(bookedCreditSum - bookedDebitSum),
      totalEntries: ntryNodes.length,
      bookedEntries: bookedCount,
      nonBookedEntries: pendingOrInfoCount,
      reconciled,
    });
  }

  return {
    findings,
    meta: {
      camtVersion: nsInfo.camtVersion,
      xmlns: nsInfo.xmlns,
      msgId,
      creDtTm: creDtTmRaw,
      statements,
      transactions,
    },
  };
}
