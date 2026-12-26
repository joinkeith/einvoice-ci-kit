/**
 * Shared CLI utilities: flag parsing, recursive directory file collection, and safe I/O.
 */

import fs from 'node:fs';
import path from 'node:path';

/**
 * Parse CLI argv into { flags, positionals }.
 * Supports --key=value, --key value, and boolean flags.
 * When `booleanFlags` is provided, strictly enforces the allowlist of known options
 * and throws on any unknown --flag, --flag=value, or -x option (fail-closed for CI safety).
 *
 * @param {string[]} argv
 * @param {Set<string>} [valueFlags]
 * @param {Set<string>|null} [booleanFlags]
 */
export function parseCliArgs(argv, valueFlags = new Set(), booleanFlags = null) {
  const flags = {};
  const positionals = [];
  const strict = booleanFlags !== null;

  const isAllowed = (key) => !strict || valueFlags.has(key) || booleanFlags.has(key);

  const validateFlagValue = (flagLabel, key, val) => {
    if (val === undefined || val === '') {
      throw new Error(`Missing or empty value for ${flagLabel}`);
    }
    const allowNegativeNumber = key === 'opening';
    if (val.startsWith('-') && !(allowNegativeNumber && /^-\d/.test(val))) {
      throw new Error(`Missing value for ${flagLabel} (got option-like token "${val}")`);
    }
    return val;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        const key = arg.slice(2, eq);
        const val = arg.slice(eq + 1);
        if (!key || !isAllowed(key)) {
          throw new Error(`Unknown option: --${key}`);
        }
        if (strict && !valueFlags.has(key)) {
          throw new Error(`Option --${key} does not take a value`);
        }
        flags[key] = validateFlagValue(`--${key}`, key, val);
      } else {
        const key = arg.slice(2);
        if (!key || !isAllowed(key)) {
          throw new Error(`Unknown option: --${key}`);
        }
        if (valueFlags.has(key)) {
          if (i + 1 >= argv.length) {
            throw new Error(`Missing value for --${key}`);
          }
          flags[key] = validateFlagValue(`--${key}`, key, argv[++i]);
        } else {
          flags[key] = true;
        }
      }
    } else if (arg.startsWith('-') && arg.length > 1) {
      if (arg.length !== 2) {
        throw new Error(`Unknown option: ${arg}`);
      }
      const short = arg.slice(1);
      if (short === 'h' && isAllowed('help')) flags.help = true;
      else if (short === 'v' && isAllowed('version')) flags.version = true;
      else if (short === 'f' && isAllowed('format')) {
        if (i + 1 >= argv.length) throw new Error('Missing value for -f');
        flags.format = validateFlagValue('-f', 'format', argv[++i]);
      } else if (short === 'o' && isAllowed('output')) {
        if (i + 1 >= argv.length) throw new Error('Missing value for -o');
        flags.output = validateFlagValue('-o', 'output', argv[++i]);
      } else {
        throw new Error(`Unknown option: ${arg}`);
      }
    } else {
      positionals.push(arg);
    }
  }

  return { flags, positionals };
}

/**
 * Expand input paths (files or directories) into a sorted, deduplicated list of files matching allowed extensions.
 * @param {string[]} inputs
 * @param {Set<string>} allowedExts lowercase extensions with dot, e.g. '.xml'
 * @returns {{ files: string[], missing: string[] }}
 */
export function collectTargetFiles(inputs, allowedExts) {
  const files = [];
  const missing = [];
  const seen = new Set();

  const walk = (target) => {
    if (!fs.existsSync(target)) {
      missing.push(target);
      return;
    }
    const stat = fs.statSync(target);
    if (stat.isFile()) {
      const abs = path.resolve(target);
      if (!seen.has(abs)) {
        seen.add(abs);
        files.push(target);
      }
      return;
    }
    if (stat.isDirectory()) {
      const entries = fs.readdirSync(target, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const full = path.join(target, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (allowedExts.has(ext)) {
            const abs = path.resolve(full);
            if (!seen.has(abs)) {
              seen.add(abs);
              files.push(full);
            }
          }
        }
      }
    }
  };

  for (const input of inputs) {
    walk(input);
  }
  return { files, missing };
}

/**
 * Read package version from package.json safely.
 */
export function getPackageVersion() {
  try {
    const pkgPath = new URL('../../package.json', import.meta.url);
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return pkg.version || '1.0.0';
  } catch {
    return '1.0.0';
  }
}
