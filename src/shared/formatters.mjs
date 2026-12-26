/**
 * Shared report formatters: text, json, sarif (SARIF 2.1.0), and markdown (GitHub PR Comment).
 * Keeps non-intrusive open-core tips clean and strictly standards-compliant.
 */

import path from 'node:path';

export const PROMO_LINKS = {
  kosit: {
    validator: 'https://einvoice.joinkeith.com/',
    woocommerce: 'https://einvoice.joinkeith.com/woocommerce/',
    textFooter:
      'Tip: Need zero-install browser XRechnung/ZUGFeRD inspection? https://einvoice.joinkeith.com/ | WooCommerce automated EU e-invoicing: https://einvoice.joinkeith.com/woocommerce/',
    markdownFooter:
      '> **Next step:** Inspect & fix invoices interactively in your browser at [einvoice.joinkeith.com](https://einvoice.joinkeith.com/) or automate WooCommerce XRechnung/ZUGFeRD/DATEV exports with [JoinKeith E-Invoice for WooCommerce](https://einvoice.joinkeith.com/woocommerce/).',
  },
  qbo: {
    web: 'https://banklatch.joinkeith.com/',
    textFooter:
      'Tip: Need batch repair, PDF-to-QBO conversion, or a visual ledger workbench? https://banklatch.joinkeith.com/',
    markdownFooter:
      '> **Next step:** Batch-repair QBO/OFX files or convert PDF bank statements visually at [banklatch.joinkeith.com](https://banklatch.joinkeith.com/).',
  },
  fec: {
    web: 'https://fec.joinkeith.com/',
    textFooter:
      'Tip: Inspect French DGFiP FEC files visually with local zero-upload checks & repair workbench at https://fec.joinkeith.com/',
    markdownFooter:
      '> **Next step:** Inspect & reconcile French DGFiP FEC ledgers locally in your browser at [fec.joinkeith.com](https://fec.joinkeith.com/).',
  },
  qrbill: {
    web: 'https://qrbill.joinkeith.com/',
    textFooter:
      'Tip: Migrate Type K -> S addresses and validate/generate Swiss SIX SPS v2.4 QR-bills locally at https://qrbill.joinkeith.com/',
    markdownFooter:
      '> **Next step:** Migrate Type K -> S addresses and generate SIX SPS v2.4 Swiss QR-bills locally at [qrbill.joinkeith.com](https://qrbill.joinkeith.com/).',
  },
  cbam: {
    web: 'https://cbam.joinkeith.com/',
    textFooter:
      'Tip: Calculate EU CBAM (EU) 2025/2083 50t thresholds & (EU) 2025/2621 default-value markups locally at https://cbam.joinkeith.com/',
    markdownFooter:
      '> **Next step:** Inspect EU CBAM CN codes, 50t de minimis thresholds & 2026 default markups locally at [cbam.joinkeith.com](https://cbam.joinkeith.com/).',
  },
  nacha: {
    web: 'https://nacha.joinkeith.com/',
    textFooter:
      'Tip: Inspect & repair 94-char US NACHA ACH files, ABA routing, Entry Hash & 2026 fraud rules locally at https://nacha.joinkeith.com/',
    markdownFooter:
      '> **Next step:** Inspect & repair US NACHA ACH files visually in your browser at [nacha.joinkeith.com](https://nacha.joinkeith.com/).',
  },
  iris: {
    web: 'https://iris.joinkeith.com/',
    textFooter:
      'Tip: Validate US IRS 1099-NEC/MISC/K (TY2026 OBBBA) & SSA EFW2 W-2 filings locally with zero upload at https://iris.joinkeith.com/',
    markdownFooter:
      '> **Next step:** Validate & prepare IRS 1099 / SSA EFW2 filings locally in your browser at [iris.joinkeith.com](https://iris.joinkeith.com/).',
  },
};

/**
 * Compute aggregate counts from file results.
 * @param {Array<{file:string, detector:string, findings:Array<object>, meta?:object}>} results
 */
export function summarizeResults(results) {
  let errors = 0;
  let warnings = 0;
  let notes = 0;
  let filesWithErrors = 0;
  for (const r of results) {
    let hasErr = false;
    for (const f of r.findings) {
      if (f.severity === 'error') {
        errors++;
        hasErr = true;
      } else if (f.severity === 'warning') {
        warnings++;
      } else {
        notes++;
      }
    }
    if (hasErr) filesWithErrors++;
  }
  return {
    filesScanned: results.length,
    filesPassed: results.length - filesWithErrors,
    filesFailed: filesWithErrors,
    errors,
    warnings,
    notes,
    passed: errors === 0,
  };
}

/**
 * Format findings as human-readable terminal text.
 */
export function formatText(results, opts) {
  const { toolName, version, promoKey, noPromo = false } = opts;
  const summary = summarizeResults(results);
  const lines = [];
  lines.push(`${toolName} v${version}`);
  lines.push('');

  for (const r of results) {
    const errCount = r.findings.filter((f) => f.severity === 'error').length;
    const warnCount = r.findings.filter((f) => f.severity === 'warning').length;
    const badge = errCount > 0 ? 'FAIL' : warnCount > 0 ? 'WARN' : 'PASS';
    lines.push(`[${badge}] ${r.file} (${r.detector})`);
    if (r.findings.length === 0) {
      lines.push('  No issues found.');
    } else {
      for (const f of r.findings) {
        const loc = f.line ? `L${f.line}${f.column ? `:${f.column}` : ''}` : '-';
        const sev = f.severity.toUpperCase().padEnd(7);
        lines.push(`  ${sev} [${f.ruleId}] (${loc}) ${f.message}`);
        if (f.hint) {
          lines.push(`          Fix: ${f.hint}`);
        }
      }
    }
    if (r.fixPreview && r.fixPreview.length > 0) {
      lines.push('  --- Fix Preview (first 15 changed lines) ---');
      for (const diff of r.fixPreview) {
        lines.push(`  @@ line ${diff.line} (${diff.reason}) @@`);
        lines.push(`  - ${diff.before}`);
        lines.push(`  + ${diff.after}`);
      }
      if (r.totalFixableLines > r.fixPreview.length) {
        lines.push(`  ... and ${r.totalFixableLines - r.fixPreview.length} more fixable line(s).`);
      }
    }
    lines.push('');
  }

  lines.push(
    `Summary: ${summary.filesScanned} file(s) scanned | ${summary.filesPassed} passed | ${summary.filesFailed} failed | ${summary.errors} error(s), ${summary.warnings} warning(s), ${summary.notes} note(s)`
  );

  if (!noPromo && promoKey && PROMO_LINKS[promoKey]) {
    lines.push('');
    lines.push(PROMO_LINKS[promoKey].textFooter);
  }

  return lines.join('\n') + '\n';
}

/**
 * Format findings as structured JSON.
 */
export function formatJson(results, opts) {
  const { toolName, version, promoKey, noPromo = false } = opts;
  const summary = summarizeResults(results);
  const payload = {
    tool: toolName,
    version,
    summary,
    results,
  };
  if (!noPromo && promoKey && PROMO_LINKS[promoKey]) {
    payload.resources = promoKey === 'kosit'
      ? {
          browserValidator: PROMO_LINKS.kosit.validator,
          woocommercePlugin: PROMO_LINKS.kosit.woocommerce,
        }
      : {
          webWorkbench: PROMO_LINKS[promoKey].web,
        };
  }
  return JSON.stringify(payload, null, 2) + '\n';
}

/**
 * Format findings as SARIF 2.1.0 (GitHub Code Scanning / Security tab compatible).
 */
export function formatSarif(results, opts) {
  const { toolName, version, informationUri, promoKey, noPromo = false } = opts;
  const ruleMap = new Map();
  const sarifResults = [];

  for (const r of results) {
    const uri = toRelativeUri(r.file);
    for (const f of r.findings) {
      if (!ruleMap.has(f.ruleId)) {
        ruleMap.set(f.ruleId, {
          id: f.ruleId,
          shortDescription: { text: f.ruleName || f.ruleId },
          fullDescription: { text: f.hint || f.message },
          defaultConfiguration: {
            level: mapSarifLevel(f.severity),
          },
          properties: {
            category: f.category || r.detector,
          },
        });
      }
      const sarifEntry = {
        ruleId: f.ruleId,
        level: mapSarifLevel(f.severity),
        message: {
          text: f.hint ? `${f.message} Fix: ${f.hint}` : f.message,
        },
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri },
              region: {
                startLine: Math.max(1, Number(f.line) || 1),
                startColumn: Math.max(1, Number(f.column) || 1),
              },
            },
          },
        ],
      };
      sarifResults.push(sarifEntry);
    }
  }

  const run = {
    tool: {
      driver: {
        name: toolName,
        version,
        informationUri: informationUri || 'https://einvoice.joinkeith.com/',
        rules: Array.from(ruleMap.values()),
      },
    },
    results: sarifResults,
  };

  if (!noPromo && promoKey && PROMO_LINKS[promoKey]) {
    run.properties = promoKey === 'kosit'
      ? {
          browserValidator: PROMO_LINKS.kosit.validator,
          woocommercePlugin: PROMO_LINKS.kosit.woocommerce,
        }
      : {
          webWorkbench: PROMO_LINKS[promoKey].web,
        };
  }

  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [run],
  };

  return JSON.stringify(sarif, null, 2) + '\n';
}

/**
 * Format findings as Markdown suitable for GitHub PR Comments and GITHUB_STEP_SUMMARY.
 */
export function formatMarkdown(results, opts) {
  const { toolName, version, promoKey, noPromo = false } = opts;
  const summary = summarizeResults(results);
  const statusBadge = summary.passed ? 'PASS' : 'FAIL';
  const lines = [];
  lines.push(`## ${toolName} (${statusBadge})`);
  lines.push('');
  lines.push(
    `| Files Scanned | Passed | Failed | Errors | Warnings | Notes |`
  );
  lines.push(`| ---: | ---: | ---: | ---: | ---: | ---: |`);
  lines.push(
    `| ${summary.filesScanned} | ${summary.filesPassed} | ${summary.filesFailed} | ${summary.errors} | ${summary.warnings} | ${summary.notes} |`
  );
  lines.push('');

  for (const r of results) {
    const errCount = r.findings.filter((f) => f.severity === 'error').length;
    const icon = errCount > 0 ? 'FAIL' : r.findings.length > 0 ? 'WARN' : 'PASS';
    lines.push(`### \`${escapeMd(r.file)}\` — ${icon} (${r.detector})`);
    lines.push('');
    if (r.findings.length === 0) {
      lines.push('No compliance or integrity issues detected.');
      lines.push('');
    } else {
      lines.push('| Severity | Rule | Line | Message | Recommended Fix |');
      lines.push('| --- | --- | ---: | --- | --- |');
      for (const f of r.findings) {
        lines.push(
          `| **${f.severity.toUpperCase()}** | \`${escapeMd(f.ruleId)}\` | ${f.line || 1} | ${escapeMd(f.message)} | ${escapeMd(f.hint || '-')} |`
        );
      }
      lines.push('');
    }
    if (r.fixPreview && r.fixPreview.length > 0) {
      lines.push('<details><summary>Fix Preview (first 15 changed lines)</summary>');
      lines.push('');
      lines.push('```diff');
      for (const diff of r.fixPreview) {
        lines.push(`@@ line ${diff.line}: ${diff.reason} @@`);
        lines.push(`- ${diff.before}`);
        lines.push(`+ ${diff.after}`);
      }
      lines.push('```');
      lines.push('</details>');
      lines.push('');
    }
  }

  lines.push(`<sub>Generated by \`${toolName}\` v${version}</sub>`);
  if (!noPromo && promoKey && PROMO_LINKS[promoKey]) {
    lines.push('');
    lines.push(PROMO_LINKS[promoKey].markdownFooter);
  }

  return lines.join('\n') + '\n';
}

function mapSarifLevel(severity) {
  if (severity === 'error') return 'error';
  if (severity === 'warning') return 'warning';
  return 'note';
}

function toRelativeUri(filePath) {
  const rel = path.isAbsolute(filePath) ? path.relative(process.cwd(), filePath) : filePath;
  return rel.replace(/\\/g, '/').replace(/^\.\//, '');
}

function escapeMd(s) {
  return String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}
