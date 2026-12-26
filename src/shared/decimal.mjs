/**
 * Exact fixed-point decimal arithmetic backed by BigInt (scale = 10^4 for sub-cent precision).
 * Avoids IEEE-754 floating-point drift (e.g., 0.1 + 0.2 !== 0.3) in financial validation.
 */

const SCALE = 4;
const FACTOR = 10n ** BigInt(SCALE);

/**
 * Parse a decimal string (dot or optional German comma decimal) into scaled BigInt.
 * Returns null if not a valid numeric string.
 * @param {string|number|null|undefined} raw
 * @param {{ decimalSep?: '.' | ',' }} [opts]
 * @returns {bigint|null}
 */
export function parseDecimal(raw, opts = {}) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const sep = opts.decimalSep ?? '.';
  const pattern = sep === ','
    ? /^([+-]?)(\d+)(?:,(\d+))?$/
    : /^([+-]?)(\d+)(?:\.(\d+))?$/;
  const match = pattern.exec(s);
  if (!match) return null;
  const sign = match[1] === '-' ? -1n : 1n;
  const intPart = BigInt(match[2]);
  const fracRaw = match[3] ?? '';
  let fracPart;
  if (fracRaw.length <= SCALE) {
    fracPart = BigInt(fracRaw.padEnd(SCALE, '0'));
  } else {
    const excess = fracRaw.slice(SCALE);
    if (!opts.allowRounding && /[1-9]/.test(excess)) {
      return null;
    }
    // Round half away from zero beyond 4 decimal places when allowRounding is explicitly enabled
    const kept = BigInt(fracRaw.slice(0, SCALE));
    const nextDigit = Number(fracRaw[SCALE]);
    fracPart = nextDigit >= 5 ? kept + 1n : kept;
  }
  return sign * (intPart * FACTOR + fracPart);
}

/**
 * Round a scale-10^4 BigInt half-away-from-zero to exact cents (multiple of 100n).
 * @param {bigint} value
 * @returns {bigint}
 */
export function roundToCents(value) {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const cents = (abs + 50n) / 100n;
  return (neg ? -cents : cents) * 100n;
}

/**
 * Format a scaled BigInt back to fixed 2-decimal string (e.g., "123.45" or "-0.01").
 * @param {bigint} value
 * @param {number} [decimals=2]
 * @returns {string}
 */
export function formatDecimal(value, decimals = 2) {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const div = 10n ** BigInt(SCALE - decimals);
  const rounded = (abs + div / 2n) / div;
  const scaleOut = 10n ** BigInt(decimals);
  const whole = rounded / scaleOut;
  const frac = rounded % scaleOut;
  const fracStr = decimals > 0 ? `.${String(frac).padStart(decimals, '0')}` : '';
  return `${neg ? '-' : ''}${whole}${fracStr}`;
}

/**
 * Absolute difference between two scaled BigInts.
 * @param {bigint} a
 * @param {bigint} b
 * @returns {bigint}
 */
export function absDiff(a, b) {
  return a >= b ? a - b : b - a;
}

/**
 * Check if |a - b| <= toleranceCents (default 1 cent = 0.01 = 100n at scale 4).
 * @param {bigint} a
 * @param {bigint} b
 * @param {bigint} [tolerance=100n]
 */
export function withinTolerance(a, b, tolerance = 100n) {
  return absDiff(a, b) <= tolerance;
}

/**
 * Parse a monetary amount string that may include currency symbols or thousands separators
 * (used for bank CSVs and PDF visible text).
 * @param {string} raw
 * @returns {bigint|null}
 */
export function parseLooseAmount(raw) {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (!s) return null;
  // Handle accounting parentheses: (123.45) -> -123.45
  let parenNeg = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    parenNeg = true;
    s = s.slice(1, -1).trim();
  }
  // Strip currency symbols, ISO codes, spaces, NBSP
  s = s.replace(/[\u00A0\s€$£¥CHFUSDGBPEUR]/gi, '');
  if (!s) return null;

  // Determine decimal separator heuristic:
  // If both '.' and ',' exist, the rightmost one is the decimal separator.
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let normalized = s;
  if (lastDot !== -1 && lastComma !== -1) {
    if (lastComma > lastDot) {
      // European: 1.234,56
      normalized = s.replace(/\./g, '').replace(',', '.');
    } else {
      // US/UK: 1,234.56
      normalized = s.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    const afterComma = s.slice(lastComma + 1);
    if (afterComma.length === 2 || afterComma.length === 1) {
      normalized = s.replace(',', '.');
    } else if (afterComma.length === 3 && /^\d{1,3}(,\d{3})+$/.test(s.replace(/^[+-]/, ''))) {
      normalized = s.replace(/,/g, '');
    } else {
      normalized = s.replace(',', '.');
    }
  }

  const parsed = parseDecimal(normalized, { decimalSep: '.' });
  if (parsed === null) return null;
  return parenNeg ? -parsed : parsed;
}

export const CENT = 100n;
export const ZERO = 0n;
