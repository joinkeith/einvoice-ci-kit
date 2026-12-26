# einvoice-ci-kit

**Zero-dependency, Node 20+ ESM 8-in-1 EU & US financial compliance CI/CD suite, GitHub Action (SARIF 2.1.0 + Printable HTML Audit Reports), Pre-Commit Hooks & Zero-Network Docker Runner.**

Offline, zero-upload static verification for **`XRechnung 3.0.2` (CII & UBL 2.1)**, **`Peppol BIS Billing 3.0`**, **`ZUGFeRD 2.3`**, **`DATEV EXTF v700/v13`**, **ISO 20022 `camt.053`**, **French DGFiP `FEC`**, **Swiss SIX SPS v2.4 `QR-bill`**, **EU `CBAM` `(EU) 2025/2083`**, **US `NACHA ACH` 94-char fixed-width**, **US `IRS IRIS 1099` (TY2026 OBBBA) & `SSA EFW2`**, and **QuickBooks `.qbo` / `.ofx` / bank CSV**.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org/)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](./package.json)
[![SARIF 2.1.0](https://img.shields.io/badge/SARIF-2.1.0-blueviolet.svg)](./action.yml)
[![HTML Audit Report](https://img.shields.io/badge/Reports-HTML%20%7C%20SARIF%20%7C%20JSON-0284c7.svg)](./action.yml)

---

## 8-in-1 Zero-Upload Compliance Checkers (`v1.4.1`)

Every CLI runs **100% locally with zero network calls and zero external npm dependencies**, enforces a **strict fail-closed option allowlist** (unknown flags like `--strict-germ` or `--badflag` exit `2` immediately), and outputs **`text`**, **`json`**, **`sarif` (2.1.0)**, **`markdown`**, and **self-contained printable dark-theme `html` audit reports**:

| # | CLI Binary | Mandate & 2026 Regulatory Scope | Key Automated Checks | Companion Zero-Upload Workbench |
| -: | --- | --- | --- | --- |
| 1 | **`einvoice-lint`** / **`kosit-zugferd-lint`** | EU E-Invoicing: XRechnung 3.0.2 (CII & UBL 2.1), Peppol BIS 3.0 (DE/FR/BE), ZUGFeRD 2.3, PDF/XML anti-tamper | `BR-DE-*`, `PEPPOL-EN16931-R*`, CEF EAS, `BigInt` `BR-CO-*`, IBAN MOD-97, BEC IBAN/Total tamper check, XXE block | [einvoice.joinkeith.com](https://einvoice.joinkeith.com/) · [WooCommerce](https://einvoice.joinkeith.com/woocommerce/) |
| 2 | **`datev-lint`** | Germany: DATEV EXTF v700 / Formatversion 13 (`Buchungsstapel`) | Windows-1252 / UTF-8 BOM, CRLF, 31-col header, positive comma `Umsatz`, `DDMM`, `Belegfeld 1`, Col 118 `Generalumkehr` | [einvoice.joinkeith.com/woocommerce/](https://einvoice.joinkeith.com/woocommerce/) |
| 3 | **`camt053-lint`** | Europe / SWIFT: ISO 20022 `camt.053.001.02` / `.04` / `.08` / `.10` bank statements | Multi-account/currency `BigInt` `OPBD + ΣCRDT - ΣDBIT == CLBD`, `DBIT` overdrafts, `PDNG` isolation, dup refs, `--summary-csv` | [banklatch.joinkeith.com](https://banklatch.joinkeith.com/) |
| 4 | **`fec-lint`** | France: DGFiP 18-column FEC (Article A.47 A-1 LPF) | UTF-8/ISO-8859-1/BOM, `\t`/`\|`, exact 18 columns, `BigInt` debit/credit balance, `Compte 471` suspense, `Caisse 53` overdraft, `EcritureNum` gaps | [fec.joinkeith.com](https://fec.joinkeith.com/) |
| 5 | **`qrbill-lint`** | Switzerland: SIX SPS v2.4 / v2.3 QR-bill (`SPC 0200` & JSON) | Type `K` → `S` mandatory cutover, CH/LI IBAN MOD-97, QR-IBAN (`30000–31999`), 27-digit Mod-10 Recursive `QRR`, ISO 11649 `RF` `SCOR` | [qrbill.joinkeith.com](https://qrbill.joinkeith.com/) |
| 6 | **`cbam-lint`** | EU Carbon Border: CBAM `(EU) 2025/2083` & `(EU) 2025/2621` CSV/JSON ledgers | 8-digit CN code validation, 50t annual mass exemption (iron/steel/aluminium/cement/fertilizers), electricity/hydrogen 0t cliff, 10%/20%/30% default-value markup warnings, EORI & verifier checks | [cbam.joinkeith.com](https://cbam.joinkeith.com/) |
| 7 | **`nacha-lint`** | US Payments: 94-char fixed-width NACHA ACH (2026 Fraud Monitoring & Entry Descriptions) | Exact 94-char lines, `1/5/6/7/8/9` chain, ABA Routing Mod-10, last-10-digit Entry Hash recalculation, `BigInt` batch/file debit & credit totals, Blocking Factor 10 padding, `PAYROLL`/`PURCHASE` & 2026-03/06 risk rules | [nacha.joinkeith.com](https://nacha.joinkeith.com/) |
| 8 | **`iris-lint`** | US Tax: IRS IRIS 1099-NEC/MISC/K (TY2026 OBBBA) CSV & SSA EFW2 512-char W-2 | TIN format & fake-TIN blocking (`000-00-0000`, `123456789`, `666`, `900–999`), TY2026 OBBBA `$2,000` (NEC/MISC) & `$20,000 & >200` (1099-K) thresholds, 12-month sum closure, SSA EFW2 512-char `RA/RE/RW/RT/RF` & FICA checks | [iris.joinkeith.com](https://iris.joinkeith.com/) |
| + | **`qbo-ofxlint`** | US/Global Bookkeeping: QuickBooks `.qbo` / `.ofx` (1.x/2.x) & bank CSV | `OL-222` (UTF-8/C0/bare `&`), `INTU.BID`, sign flips, dup `FITID`, `Opening + Net == Closing`, read-only 15-line `--fix-preview` | [banklatch.joinkeith.com](https://banklatch.joinkeith.com/) |

---

## One-Command 8-Standard Showcase (`examples/`)

Clone and experience all 8 standards (valid PASS + adversarial FAIL) in under a second:

```bash
npm run demo:all

# Export a self-contained dark-theme & printable HTML audit report across all 8 standards
node scripts/demo-all.mjs --html compliance-demo-report.html
```

See [`examples/README.md`](./examples/README.md) for the complete paired valid/invalid specimen matrix.

---

## Printable HTML Audit Reports (`--format html`)

Every CLI supports `--format html`, generating a **single-file, zero-CDN, XSS-safe dark-theme audit report** with built-in `@media print` paper styling (switches cleanly to white paper on **Print / Save PDF**), KPI counters, rule breakdown chips, line-level diagnostics, and a direct link to the matching `*.joinkeith.com` zero-upload visual repair workbench (suppressible via `--no-promo`):

```bash
# Run directly from GitHub (zero global install; npm registry mirror coming soon)
npx --package github:joinkeith/einvoice-ci-kit#v1.4.1 einvoice-lint --format html -o einvoice-audit.html ./invoices/
npx --package github:joinkeith/einvoice-ci-kit#v1.4.1 cbam-lint --format html -o cbam-audit.html ./cbam/imports-2026.csv
npx --package github:joinkeith/einvoice-ci-kit#v1.4.1 nacha-lint --format html -o nacha-audit.html ./ach/payroll.ach
npx --package github:joinkeith/einvoice-ci-kit#v1.4.1 iris-lint --format html -o iris-audit.html ./tax/1099-2026.csv ./tax/w2.efw2
```

---

## Zero-Config DevOps Integrations

### 1. Reusable GitHub Actions Workflow (SARIF 2.1.0 + HTML Artifact)

Call [`.github/workflows/compliance-gate.yml`](./.github/workflows/compliance-gate.yml) directly or use `joinkeith/einvoice-ci-kit@v1`:

```yaml
- name: Run EU & US Financial Compliance Gate
  id: lint
  uses: joinkeith/einvoice-ci-kit@v1
  with:
    paths: |
      invoices/
      exports/datev/
      statements/
      fec/
      qrbills/
      cbam/
      ach/
      tax/
    strict-german: 'true'
    sarif-output: 'einvoice-ci-kit.sarif'
    markdown-output: 'compliance-report.md'
    html-output: 'compliance-audit-report.html'
    fail-on-error: 'true'

- name: Upload SARIF 2.1.0 to GitHub Code Scanning
  if: always()
  uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: ${{ steps.lint.outputs.sarif-file }}

- name: Upload Printable HTML Audit Report Artifact
  if: always()
  uses: actions/upload-artifact@v4
  with:
    name: compliance-audit-report
    path: ${{ steps.lint.outputs.html-file }}
```

### 2. Git Pre-Commit Hooks (`.pre-commit-hooks.yaml`)

Block broken invoices, DATEV exports, FEC files, CBAM ledgers, NACHA batches, and 1099/W-2 filings **before they ever leave a developer's laptop**:

```yaml
repos:
  - repo: https://github.com/joinkeith/einvoice-ci-kit
    rev: v1.4.1
    hooks:
      - id: einvoice-lint
      - id: datev-lint
      - id: camt053-lint
      - id: fec-lint
      - id: qrbill-lint
      - id: cbam-lint
      - id: nacha-lint
      - id: iris-lint
      - id: qbo-ofxlint
```

### 3. Air-Gapped / Zero-Network Docker Image (`Dockerfile`)

Built on `node:22-alpine` with **zero `npm install`**, non-root `USER node`, and all 10 CLI commands pre-linked in `/usr/local/bin` for air-gapped finance & payroll pipelines:

```bash
docker build -t einvoice-ci-kit:1.4.1 .

# Run completely offline (--network=none) and emit a printable HTML audit report
docker run --rm --network=none -v "$PWD:/workspace:ro" \
  einvoice-ci-kit:1.4.1 --format html /workspace/examples/01-einvoice-xrechnung/valid-xrechnung-302.xml > audit.html

# Invoke any of the other 8 engines via --entrypoint
docker run --rm --network=none -v "$PWD:/workspace:ro" \
  --entrypoint nacha-lint einvoice-ci-kit:1.4.1 /workspace/examples/07-us-nacha-ach/valid-nacha.ach
```

---

## Quick Start (CLI)

Install directly from GitHub (`v1.4.1`, zero runtime dependencies; npm registry publish pending):

```bash
# 1. German/EU E-Invoices (CII, UBL 2.1, Peppol, ZUGFeRD PDF) -> SARIF 2.1.0
npx --package github:joinkeith/einvoice-ci-kit#v1.4.1 einvoice-lint --format sarif -o einvoice.sarif ./invoices/

# 2. German DATEV EXTF v700/v13
npx --package github:joinkeith/einvoice-ci-kit#v1.4.1 datev-lint --format sarif -o datev.sarif ./exports/datev/

# 3. ISO 20022 camt.053 bank statements (or export read-only accounting CSV)
npx --package github:joinkeith/einvoice-ci-kit#v1.4.1 camt053-lint --summary-csv statement-camt053.xml

# 4. French DGFiP 18-column FEC
npx --package github:joinkeith/einvoice-ci-kit#v1.4.1 fec-lint --format sarif -o fec.sarif 123456789FEC20261231.txt

# 5. Swiss SIX SPS v2.4 QR-bill (Type K -> S cutover & Mod-10 QRR / RF SCOR)
npx --package github:joinkeith/einvoice-ci-kit#v1.4.1 qrbill-lint --format sarif -o qrbill.sarif ./qrbills/

# 6. EU CBAM (EU) 2025/2083 import ledger (50t de minimis & default-value markups)
npx --package github:joinkeith/einvoice-ci-kit#v1.4.1 cbam-lint --format sarif -o cbam.sarif ./cbam/imports-2026.csv

# 7. US 94-char fixed-width NACHA ACH (ABA Mod-10, Entry Hash, Blocking Factor 10, 2026 rules)
npx --package github:joinkeith/einvoice-ci-kit#v1.4.1 nacha-lint --format sarif -o nacha.sarif ./ach/payroll.ach

# 8. US IRS IRIS 1099-NEC/MISC/K CSV & SSA EFW2 512-char W-2 (TY2026 OBBBA)
npx --package github:joinkeith/einvoice-ci-kit#v1.4.1 iris-lint --format sarif -o iris.sarif ./tax/1099-2026.csv ./tax/w2.efw2

# 9. QuickBooks QBO/OFX & bank CSV (read-only 15-line fix preview)
npx --package github:joinkeith/einvoice-ci-kit#v1.4.1 qbo-ofxlint --fix-preview statement.qbo
```

Or install as a devDependency:

```bash
npm install --save-dev github:joinkeith/einvoice-ci-kit#v1.4.1
```

---

## Programmatic API

```js
import {
  lintKositFile,
  lintCamt053File,
  lintFecFile,
  lintQrBillFile,
  lintCbamFile,
  lintNachaFile,
  lintIrisFile,
  lintQboFile,
  formatSarif,
  formatHtml,
} from 'einvoice-ci-kit';
```

---

## Testing, KoSIT Differential Alignment & Benchmarks

See [`docs/benchmarks.md`](./docs/benchmarks.md) for full throughput measurements across all 12 workloads and the **official KoSIT Validator 1.6.3 11/11 alignment matrix**.

```bash
npm test             # 379+ adversarial & edge-case tests (zero external deps, Node built-in runner)
npm run demo:all     # Live 8-standard valid/invalid interception matrix
npm run lint:self    # End-to-end smoke check across all 9 CLIs
npm run verify:kosit # Official KoSIT 1.6.3 differential check (skips gracefully if JAR absent)
npm run bench        # Reproducible local performance benchmark across all 12 workloads
```

---

## License

MIT © 2026 JoinKeith. See [LICENSE](./LICENSE).
