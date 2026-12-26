/**
 * Shared report formatters: text, json, sarif (SARIF 2.1.0), markdown (GitHub PR Comment),
 * and html (self-contained dark-theme & print-ready audit report with zero external CDN).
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
    htmlTitle: 'Inspect & Fix E-Invoices Visually in Your Browser (Zero Upload)',
    htmlDesc:
      'Run interactive XRechnung 3.0.2, ZUGFeRD 2.3, Peppol BIS 3.0 & DATEV checks locally in your browser or automate WooCommerce exports.',
    htmlLinks: [
      { label: 'Open einvoice.joinkeith.com', url: 'https://einvoice.joinkeith.com/' },
      { label: 'WooCommerce E-Invoice Plugin', url: 'https://einvoice.joinkeith.com/woocommerce/' },
    ],
  },
  qbo: {
    web: 'https://banklatch.joinkeith.com/',
    textFooter:
      'Tip: Need batch repair, PDF-to-QBO conversion, or a visual ledger workbench? https://banklatch.joinkeith.com/',
    markdownFooter:
      '> **Next step:** Batch-repair QBO/OFX files or convert PDF bank statements visually at [banklatch.joinkeith.com](https://banklatch.joinkeith.com/).',
    htmlTitle: 'Visual Bank Statement & QBO/OFX Repair Workbench (Zero Upload)',
    htmlDesc:
      'Batch-repair QuickBooks OL-222 errors, reconcile ISO 20022 camt.053 statements, or convert PDF bank statements locally in your browser.',
    htmlLinks: [{ label: 'Open banklatch.joinkeith.com', url: 'https://banklatch.joinkeith.com/' }],
  },
  fec: {
    web: 'https://fec.joinkeith.com/',
    textFooter:
      'Tip: Inspect French DGFiP FEC files visually with local zero-upload checks & repair workbench at https://fec.joinkeith.com/',
    markdownFooter:
      '> **Next step:** Inspect & reconcile French DGFiP FEC ledgers locally in your browser at [fec.joinkeith.com](https://fec.joinkeith.com/).',
    htmlTitle: 'French DGFiP FEC Local Audit & Repair Workbench (Zero Upload)',
    htmlDesc:
      'Inspect 18-column FEC ledgers, clear Compte 471 suspense balances, audit Caisse 53 cash accounts, and fix sequence gaps in your browser.',
    htmlLinks: [{ label: 'Open fec.joinkeith.com', url: 'https://fec.joinkeith.com/' }],
  },
  qrbill: {
    web: 'https://qrbill.joinkeith.com/',
    textFooter:
      'Tip: Migrate Type K -> S addresses and validate/generate Swiss SIX SPS v2.4 QR-bills locally at https://qrbill.joinkeith.com/',
    markdownFooter:
      '> **Next step:** Migrate Type K -> S addresses and generate SIX SPS v2.4 Swiss QR-bills locally at [qrbill.joinkeith.com](https://qrbill.joinkeith.com/).',
    htmlTitle: 'Swiss SIX SPS v2.4 QR-Bill Migration & Validation Workbench',
    htmlDesc:
      'Migrate deprecated Type K addresses to structured Type S and validate/generate CH/LI QR-IBAN & Mod-10 QRR payment slips locally.',
    htmlLinks: [{ label: 'Open qrbill.joinkeith.com', url: 'https://qrbill.joinkeith.com/' }],
  },
  cbam: {
    web: 'https://cbam.joinkeith.com/',
    textFooter:
      'Tip: Calculate EU CBAM (EU) 2025/2083 50t thresholds & (EU) 2025/2621 default-value markups locally at https://cbam.joinkeith.com/',
    markdownFooter:
      '> **Next step:** Inspect EU CBAM CN codes, 50t de minimis thresholds & 2026 default markups locally at [cbam.joinkeith.com](https://cbam.joinkeith.com/).',
    htmlTitle: 'EU CBAM (EU) 2025/2083 Threshold & Markup Calculator (Zero Upload)',
    htmlDesc:
      'Track 50-tonne cumulative annual mass thresholds, verify 8-digit Annex I CN codes, and model 10%/20%/30% default-value markups locally.',
    htmlLinks: [{ label: 'Open cbam.joinkeith.com', url: 'https://cbam.joinkeith.com/' }],
  },
  nacha: {
    web: 'https://nacha.joinkeith.com/',
    textFooter:
      'Tip: Inspect & repair 94-char US NACHA ACH files, ABA routing, Entry Hash & 2026 fraud rules locally at https://nacha.joinkeith.com/',
    markdownFooter:
      '> **Next step:** Inspect & repair US NACHA ACH files visually in your browser at [nacha.joinkeith.com](https://nacha.joinkeith.com/).',
    htmlTitle: 'US NACHA ACH Visual Inspector & Entry Hash Repair Workbench',
    htmlDesc:
      'Inspect 94-character fixed-width ACH batches, recalculate Entry Hashes, verify ABA Mod-10 routing numbers, and check 2026 rules locally.',
    htmlLinks: [{ label: 'Open nacha.joinkeith.com', url: 'https://nacha.joinkeith.com/' }],
  },
  iris: {
    web: 'https://iris.joinkeith.com/',
    textFooter:
      'Tip: Validate US IRS 1099-NEC/MISC/K (TY2026 OBBBA) & SSA EFW2 W-2 filings locally with zero upload at https://iris.joinkeith.com/',
    markdownFooter:
      '> **Next step:** Validate & prepare IRS 1099 / SSA EFW2 filings locally in your browser at [iris.joinkeith.com](https://iris.joinkeith.com/).',
    htmlTitle: 'US IRS 1099 (TY2026 OBBBA) & SSA EFW2 Local Filing Workbench',
    htmlDesc:
      'Catch fake TINs, verify TY2026 OBBBA thresholds, reconcile 1099-K monthly totals, and audit 512-char SSA EFW2 W-2 records locally.',
    htmlLinks: [{ label: 'Open iris.joinkeith.com', url: 'https://iris.joinkeith.com/' }],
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
      const physicalLocation = {
        artifactLocation: { uri },
      };
      if (f.line !== null && f.line !== undefined) {
        physicalLocation.region = {
          startLine: Math.max(1, Number(f.line) || 1),
          startColumn: Math.max(1, Number(f.column) || 1),
        };
      }
      const sarifEntry = {
        ruleId: f.ruleId,
        level: mapSarifLevel(f.severity),
        message: {
          text: f.hint ? `${f.message} Fix: ${f.hint}` : f.message,
        },
        locations: [{ physicalLocation }],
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

/**
 * Format findings as a self-contained, zero-CDN, dark-theme & print-ready HTML audit report.
 * Designed for GitHub Actions Artifacts, CI archives, and finance/compliance sign-off.
 */
export function formatHtml(results, opts) {
  const { toolName, version, promoKey, noPromo = false, generatedAt } = opts;
  const summary = summarizeResults(results);
  const statusText = summary.passed ? 'PASS' : 'FAIL';
  const statusClass = summary.passed ? 'status-pass' : 'status-fail';
  const timestamp = generatedAt || new Date().toISOString();

  // Aggregate unique rule counts for executive overview
  const ruleCounts = new Map();
  for (const r of results) {
    for (const f of r.findings) {
      const prev = ruleCounts.get(f.ruleId) || { count: 0, severity: f.severity };
      prev.count++;
      if (f.severity === 'error') prev.severity = 'error';
      else if (f.severity === 'warning' && prev.severity !== 'error') prev.severity = 'warning';
      ruleCounts.set(f.ruleId, prev);
    }
  }

  const ruleChipsHtml =
    ruleCounts.size > 0
      ? `<section class="panel rule-summary">
      <h2>Triggered Rules (${ruleCounts.size})</h2>
      <div class="chip-list">${Array.from(ruleCounts.entries())
        .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
        .map(
          ([ruleId, info]) =>
            `<span class="rule-chip sev-${escapeHtml(info.severity)}"><code>${escapeHtml(ruleId)}</code> <b>${info.count}</b></span>`
        )
        .join('')}</div>
    </section>`
      : '';

  const fileSectionsHtml =
    results.length === 0
      ? `<section class="panel empty-state"><p>No files were scanned.</p></section>`
      : results
          .map((r) => {
            const errCount = r.findings.filter((f) => f.severity === 'error').length;
            const warnCount = r.findings.filter((f) => f.severity === 'warning').length;
            const badgeText = errCount > 0 ? 'FAIL' : warnCount > 0 ? 'WARN' : 'PASS';
            const badgeCls = errCount > 0 ? 'badge-fail' : warnCount > 0 ? 'badge-warn' : 'badge-pass';

            let bodyHtml;
            if (r.findings.length === 0) {
              bodyHtml = `<p class="clean-note">No compliance, arithmetic, or structural issues detected.</p>`;
            } else {
              const rows = r.findings
                .map((f) => {
                  const sev = String(f.severity || 'note').toLowerCase();
                  const loc = f.line ? `L${f.line}${f.column ? `:${f.column}` : ''}` : '-';
                  return `<tr>
              <td><span class="sev-badge sev-${escapeHtml(sev)}">${escapeHtml(sev.toUpperCase())}</span></td>
              <td class="mono">${escapeHtml(f.ruleId)}</td>
              <td class="mono loc">${escapeHtml(loc)}</td>
              <td>${escapeHtml(f.message)}</td>
              <td class="hint">${escapeHtml(f.hint || '-')}</td>
            </tr>`;
                })
                .join('\n');
              bodyHtml = `<div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Severity</th>
                <th>Rule ID</th>
                <th>Location</th>
                <th>Diagnostic Message</th>
                <th>Recommended Fix</th>
              </tr>
            </thead>
            <tbody>
              ${rows}
            </tbody>
          </table>
        </div>`;
            }

            let fixHtml = '';
            if (r.fixPreview && r.fixPreview.length > 0) {
              const diffLines = r.fixPreview
                .map(
                  (d) =>
                    `@@ line ${d.line} (${d.reason}) @@\n- ${d.before}\n+ ${d.after}`
                )
                .join('\n');
              const extraNote =
                r.totalFixableLines > r.fixPreview.length
                  ? `\n... and ${r.totalFixableLines - r.fixPreview.length} more fixable line(s).`
                  : '';
              fixHtml = `<details class="fix-preview" open>
          <summary>Read-Only Fix Preview (first ${r.fixPreview.length} changed line(s))</summary>
          <pre>${escapeHtml(diffLines + extraNote)}</pre>
        </details>`;
            }

            return `<section class="panel file-card">
      <div class="file-head">
        <div class="file-meta">
          <span class="badge ${badgeCls}">${badgeText}</span>
          <h3 class="file-path mono">${escapeHtml(r.file)}</h3>
        </div>
        <span class="detector-pill mono">${escapeHtml(r.detector)}</span>
      </div>
      ${bodyHtml}
      ${fixHtml}
    </section>`;
          })
          .join('\n');

  const promo = !noPromo && promoKey && PROMO_LINKS[promoKey] ? PROMO_LINKS[promoKey] : null;
  const promoHtml = promo
    ? `<footer class="panel promo-footer">
      <div class="promo-copy">
        <strong>${escapeHtml(promo.htmlTitle)}</strong>
        <p>${escapeHtml(promo.htmlDesc)}</p>
      </div>
      <div class="promo-actions">
        ${promo.htmlLinks
          .map(
            (lnk) =>
              `<a class="btn-link" href="${escapeHtml(lnk.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(lnk.label)}</a>`
          )
          .join('')}
      </div>
    </footer>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(toolName)} v${escapeHtml(version)} — Compliance Audit Report (${statusText})</title>
  <style>
    :root {
      --bg: #0b0f17;
      --surface: #111827;
      --surface-alt: #161f31;
      --border: #263248;
      --text: #e5edf8;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --pass: #10b981;
      --pass-bg: rgba(16, 185, 129, 0.14);
      --fail: #f43f5e;
      --fail-bg: rgba(244, 63, 94, 0.14);
      --warn: #f59e0b;
      --warn-bg: rgba(245, 158, 11, 0.14);
      --note: #60a5fa;
      --note-bg: rgba(96, 165, 250, 0.14);
      --font-sans: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px 20px 48px;
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      font-size: 14px;
      line-height: 1.55;
    }
    .container { max-width: 1180px; margin: 0 auto; }
    .mono { font-family: var(--font-mono); }
    .report-header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 20px 24px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      margin-bottom: 18px;
    }
    .title-group h1 {
      margin: 0 0 6px;
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.01em;
    }
    .subtitle {
      margin: 0;
      color: var(--muted);
      font-size: 12.5px;
    }
    .header-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .status-pill {
      display: inline-flex;
      align-items: center;
      padding: 6px 14px;
      border-radius: 999px;
      font-weight: 700;
      font-size: 12.5px;
      letter-spacing: 0.06em;
    }
    .status-pass { background: var(--pass-bg); color: var(--pass); border: 1px solid var(--pass); }
    .status-fail { background: var(--fail-bg); color: var(--fail); border: 1px solid var(--fail); }
    .print-btn {
      background: var(--surface-alt);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 7px 12px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
    }
    .print-btn:hover { border-color: var(--accent); color: var(--accent); }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 12px;
      margin-bottom: 18px;
    }
    .kpi-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
    }
    .kpi-label { font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
    .kpi-value { font-size: 24px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
    .kpi-pass { color: var(--pass); }
    .kpi-fail { color: var(--fail); }
    .kpi-warn { color: var(--warn); }
    .kpi-note { color: var(--note); }
    .panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 18px 20px;
      margin-bottom: 16px;
      page-break-inside: avoid;
    }
    .rule-summary h2 { margin: 0 0 10px; font-size: 13.5px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; }
    .chip-list { display: flex; flex-wrap: wrap; gap: 8px; }
    .rule-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 6px;
      font-size: 12px;
      border: 1px solid var(--border);
    }
    .file-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding-bottom: 12px;
      margin-bottom: 12px;
      border-bottom: 1px solid var(--border);
    }
    .file-meta { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .file-path { margin: 0; font-size: 14px; font-weight: 600; word-break: break-all; }
    .detector-pill {
      font-size: 11.5px;
      color: var(--muted);
      background: var(--surface-alt);
      border: 1px solid var(--border);
      padding: 3px 9px;
      border-radius: 999px;
    }
    .badge, .sev-badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 5px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.05em;
    }
    .badge-pass { background: var(--pass-bg); color: var(--pass); }
    .badge-fail, .sev-error { background: var(--fail-bg); color: var(--fail); }
    .badge-warn, .sev-warning { background: var(--warn-bg); color: var(--warn); }
    .sev-note, .sev-info { background: var(--note-bg); color: var(--note); }
    .clean-note { margin: 0; color: var(--pass); font-size: 13px; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th {
      text-align: left;
      padding: 9px 10px;
      background: var(--surface-alt);
      color: var(--muted);
      font-size: 11.5px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      border-bottom: 1px solid var(--border);
    }
    td {
      padding: 9px 10px;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }
    tr:last-child td { border-bottom: none; }
    td.loc { white-space: nowrap; color: var(--muted); }
    td.hint { color: #cbd5e1; }
    .fix-preview { margin-top: 12px; }
    .fix-preview summary { cursor: pointer; color: var(--accent); font-weight: 600; font-size: 12.5px; }
    .fix-preview pre {
      margin: 8px 0 0;
      padding: 12px;
      background: #070b12;
      border: 1px solid var(--border);
      border-radius: 8px;
      overflow-x: auto;
      font-family: var(--font-mono);
      font-size: 12px;
      line-height: 1.45;
      color: #dbeafe;
    }
    .promo-footer {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      border-color: #1e3a5f;
      background: linear-gradient(135deg, #10192b 0%, #0f172a 100%);
    }
    .promo-copy strong { display: block; font-size: 14px; margin-bottom: 4px; color: #f8fafc; }
    .promo-copy p { margin: 0; font-size: 12.5px; color: var(--muted); max-width: 660px; }
    .promo-actions { display: flex; flex-wrap: wrap; gap: 10px; }
    .btn-link {
      display: inline-block;
      padding: 8px 14px;
      border-radius: 8px;
      background: #0284c7;
      color: #ffffff;
      text-decoration: none;
      font-weight: 600;
      font-size: 12.5px;
    }
    .btn-link:hover { background: #0369a1; }
    .meta-footer {
      text-align: center;
      color: var(--muted);
      font-size: 12px;
      margin-top: 18px;
    }
    @media print {
      :root {
        --bg: #ffffff;
        --surface: #ffffff;
        --surface-alt: #f3f4f6;
        --border: #d1d5db;
        --text: #111827;
        --muted: #4b5563;
        --pass: #047857;
        --pass-bg: #ecfdf5;
        --fail: #be123c;
        --fail-bg: #fff1f2;
        --warn: #b45309;
        --warn-bg: #fffbeb;
        --note: #1d4ed8;
        --note-bg: #eff6ff;
      }
      body { padding: 0; background: #ffffff; color: #111827; font-size: 11pt; }
      .no-print { display: none !important; }
      .panel, .report-header, .kpi-card { box-shadow: none; break-inside: avoid; }
      td.hint { color: #374151; }
      .promo-footer { background: #f8fafc; border-color: #cbd5e1; }
      .promo-copy strong { color: #0f172a; }
      .btn-link { background: #ffffff; color: #0369a1; border: 1px solid #0369a1; }
      a[href]::after { content: " (" attr(href) ")"; font-size: 9pt; font-weight: 400; color: #374151; }
    }
  </style>
</head>
<body>
  <div class="container">
    <header class="report-header">
      <div class="title-group">
        <h1>${escapeHtml(toolName)} <span class="mono">v${escapeHtml(version)}</span> — Compliance Audit Report</h1>
        <p class="subtitle">Zero-Upload Offline Audit &middot; Generated <span class="mono">${escapeHtml(timestamp)}</span></p>
      </div>
      <div class="header-actions">
        <span class="status-pill ${statusClass}">${statusText}</span>
        <button class="print-btn no-print" type="button" onclick="window.print()">Print / Save PDF</button>
      </div>
    </header>

    <section class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">Files Scanned</div><div class="kpi-value">${summary.filesScanned}</div></div>
      <div class="kpi-card"><div class="kpi-label">Passed</div><div class="kpi-value kpi-pass">${summary.filesPassed}</div></div>
      <div class="kpi-card"><div class="kpi-label">Failed</div><div class="kpi-value ${summary.filesFailed > 0 ? 'kpi-fail' : ''}">${summary.filesFailed}</div></div>
      <div class="kpi-card"><div class="kpi-label">Errors</div><div class="kpi-value ${summary.errors > 0 ? 'kpi-fail' : ''}">${summary.errors}</div></div>
      <div class="kpi-card"><div class="kpi-label">Warnings</div><div class="kpi-value ${summary.warnings > 0 ? 'kpi-warn' : ''}">${summary.warnings}</div></div>
      <div class="kpi-card"><div class="kpi-label">Notes</div><div class="kpi-value ${summary.notes > 0 ? 'kpi-note' : ''}">${summary.notes}</div></div>
    </section>

    ${ruleChipsHtml}
    ${fileSectionsHtml}
    ${promoHtml}

    <p class="meta-footer">Generated offline by <span class="mono">${escapeHtml(toolName)} v${escapeHtml(version)}</span> (einvoice-ci-kit &middot; MIT License &middot; Zero External Dependencies)</p>
  </div>
</body>
</html>
`;
}

function mapSarifLevel(severity) {
  if (severity === 'error') return 'error';
  if (severity === 'warning') return 'warning';
  return 'note';
}

function toRelativeUri(filePath) {
  if (!filePath || /^<[^>]+>$/.test(String(filePath).trim())) {
    return 'in-memory-input';
  }
  const rel = path.isAbsolute(filePath) ? path.relative(process.cwd(), filePath) : String(filePath);
  const normalized = rel.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalized) return 'in-memory-input';
  return normalized
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function escapeMd(s) {
  return String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
