# einvoice-ci-kit

**Zero-dependency, Node 20+ ESM Pan-European compliance CLI suite & GitHub Action for `XRechnung 3.0.2` (CII & UBL 2.1), `Peppol BIS Billing 3.0` (DE / FR / BE 2026), `ZUGFeRD 2.3`, `DATEV EXTF v700/v13`, PDF/XML anti-tampering, ISO 20022 `camt.053` bank statements, and QuickBooks `.qbo` / `.ofx` / bank CSV.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org/)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](./package.json)

---

## Why `einvoice-ci-kit`?

European e-invoicing mandates and bank feed migrations fail silently in production:

- **German & Pan-EU B2B/B2G e-invoices (CII & UBL 2.1)**: Rejected by KoSIT or Peppol Access Points over missing `BR-DE-1/2/15`, invalid `PEPPOL-EN16931-R*` CEF EAS `EndpointID@schemeID` (`0204` DE, `0208`/`9925` BE, `0009` FR), bad `BT-84` IBAN MOD-97 check digits, or 1-cent `BR-CO-15/16` rounding drift.
- **DATEV `Buchungsstapel` v700/v13 exports**: Corrupted on import by BOM-less UTF-8 umlauts (`Ä/Ö/Ü/ß`), bare `LF` line endings, negative `Umsatz`, forbidden characters in `Belegfeld 1`, or S/H-flipped `Generalumkehr` reversals.
- **Hybrid ZUGFeRD / Factur-X PDF/A-3 invoices**: Vulnerable to Business Email Compromise (BEC) where the human-visible PDF shows one IBAN or total while the hidden embedded XML pays another.
- **ISO 20022 `camt.053` XML (post-MT940 migration)**: Broken ERP imports caused by `OPBD` + `Σ(CRDT)` - `Σ(DBIT)` != `CLBD` drift, `camt.053.001.02` vs `001.08` schema differences, `PDNG` entries miscounted into booked balances, or duplicate `AcctSvcrRef`/`NtryRef` re-imports.
- **QuickBooks Web Connect `.qbo` / `.ofx` & bank CSV**: Crashing with **`OL-222`** on unescaped `&` (`AT&T`), stray control characters, bad UTF-8 bytes, missing `INTU.BID`, flipped debit/credit signs, or unbalanced running ledgers.

`einvoice-ci-kit` catches all of these **offline, deterministically, in sub-milliseconds, with zero runtime dependencies** — locally, in CI, or natively as a GitHub Action with SARIF 2.1.0 Code Scanning and PR comments.

---

## Included Tools (3 Binaries + GitHub Action)

| CLI / Action | Scope | Key Outputs |
| --- | --- | --- |
| **`kosit-zugferd-lint`** + `action.yml` | XRechnung 3.0.2 (CII & UBL 2.1 Invoice/CreditNote), Peppol BIS Billing 3.0 (DE/FR/BE), ZUGFeRD 2.3, DATEV EXTF v700/v13, Visual PDF vs Hidden XML anti-tampering | `text`, `json`, `sarif` (2.1.0), `markdown` (PR Comment) |
| **`camt053-lint`** | ISO 20022 `camt.053.001.02` / `001.04` / `001.08` / `001.10` bank statement XML validation, multi-account `BigInt` reconciliation & read-only CSV export | `text`, `json`, `sarif` (2.1.0), `markdown`, `--summary-csv` |
| **`qbo-ofxlint`** | QuickBooks `.qbo` / `.ofx` (OFX 1.x SGML & 2.x XML) and bank CSV diagnostics + non-destructive `--fix-preview` | `text`, `json`, `sarif` (2.1.0), `markdown`, unified diff preview |

---

## Quick Start

```bash
# 1. Lint XRechnung CII/UBL, Peppol UBL, DATEV EXTF CSV, and hybrid ZUGFeRD PDF in one command
npx --package einvoice-ci-kit kosit-zugferd-lint ./invoices/

# 2. Generate SARIF 2.1.0 for GitHub Code Scanning
npx --package einvoice-ci-kit kosit-zugferd-lint --format sarif -o results.sarif ./invoices/

# 3. Validate ISO 20022 camt.053 bank statements & preview clean accounting CSV (read-only)
npx --package einvoice-ci-kit camt053-lint --summary-csv statement-camt053.xml

# 4. Diagnose QuickBooks .qbo / .ofx or bank CSV and preview first 15 fixable lines
npx --package einvoice-ci-kit qbo-ofxlint --fix-preview statement.qbo
```

Or install locally as a devDependency:

```bash
npm install --save-dev einvoice-ci-kit
```

---

## 1. `kosit-zugferd-lint`

### Auto-Detection & Explicit Modes

`kosit-zugferd-lint` automatically routes files by extension, magic bytes, and XML root element:
- `.xml` (`<rsm:CrossIndustryInvoice>`) → **XRechnung 3.0.2 / ZUGFeRD 2.3 CII XML** validator
- `.xml` (`<Invoice>` / `<CreditNote>`) → **OASIS UBL 2.1 (XRechnung 3.0.2 UBL & Peppol BIS Billing 3.0)** validator
- `.csv` / `.extf` → **DATEV EXTF v700/v13 (`Buchungsstapel`)** strict validator
- `.pdf` → **Visual PDF vs Hidden XML anti-tampering** (FlateDecode extraction + text stream parsing) **plus** embedded CII/UBL XML validation

### CLI Reference

```bash
kosit-zugferd-lint [options] <file-or-dir...>

Options:
  -f, --format <fmt>   text | json | sarif | markdown (default: text)
  -o, --output <file>  Write report to file instead of stdout
  --mode <mode>        auto | cii | ubl | datev | pdf (default: auto)
  --strict-german      Enforce XRechnung BR-DE-* rules on generic ZUGFeRD/EN16931/UBL XML
  --strict-peppol      Enforce Peppol BIS Billing 3.0 rules on generic UBL 2.1 XML
  --xml <path>         External CII or UBL XML path to cross-check against a detached visual PDF
  --skip-embedded-cii  On PDF files, run only visual-vs-XML anti-tampering checks
  --fail-on-warning    Exit 1 when warnings are present
  --no-promo           Suppress resource footer links
```

### Rule Coverage

#### A. XRechnung 3.0.2 / ZUGFeRD 2.3 CII XML & OASIS UBL 2.1 / Peppol BIS Billing 3.0
- **Well-formedness & Security**: Strict XML syntax with line/column locations; blocks `<!DOCTYPE>` / `<!ENTITY>` (XXE defense).
- **German XRechnung (`BR-DE-*`)**: `BR-DE-1` (PaymentMeans `BG-16`), `BR-DE-2` (Seller contact name/phone/email `BT-41/42/43`), `BR-DE-3/4/8/9` (Seller/Buyer city & postcode), `BR-DE-15` (`BT-10` BuyerReference / Leitweg-ID), `BR-DE-16` (`BT-31` EU VAT validation for `DE`/`BE`/`FR`), `BR-DE-17` (official KoSIT `warning` severity for non-recommended TypeCodes, `error` for illegal UNCL1001 codes), `BR-DE-18` (`#SKONTO#` syntax), `BR-DE-21` (`BT-24` profile URN), `BR-DE-23` (`BT-84` ISO 13616 **MOD-97 IBAN** check for SEPA `30`/`58`).
- **Peppol BIS Billing 3.0 (`PEPPOL-EN16931-R*`)**: `R001` (`ProfileID`), `R003` (`BuyerReference` or `OrderReference`), `R010` / `R020` (Buyer & Seller `EndpointID` + official CEF EAS `@schemeID` validation including `0208`/`9925` Belgium 2026, `0204` Germany, `0009` France, `EM`), `R051` (`@currencyID` consistency), `R061` (Direct Debit `49` mandate), `R120` (line arithmetic), plus `CreditNote` (`CreditNoteLine` / `CreditedQuantity` / TypeCode `381`) sign-consistency checks.
- **Exact BigInt Monetary & VAT Closure**: `BR-CO-10`, `BR-CO-11`, `BR-CO-12`, `BR-CO-13`, `BR-CO-14`, `BR-CO-15`, `BR-CO-16`, `BR-CO-25`, `BR-S-09` (VAT category math).
- **Differentially Verified vs Official KoSIT Validator 1.6.3**: **11/11 aligned · 0 False Positives · 0 Missed Rejections** (`npm run verify:kosit`).

#### B. DATEV EXTF v700 / Formatversion 13 (`Buchungsstapel`)
- **Encoding & EOL**: Accepts Windows-1252 (CP1252) and UTF-8 with BOM (`EF BB BF`); rejects BOM-less UTF-8 with German umlauts (`DATEV-ENC-001`), UTF-16 (`DATEV-ENC-002`), and bare `LF` (`DATEV-EOL-001`, requires `CRLF`).
- **31-Column Header (`DATEV-HDR-*`)**: Exact 31 semicolon-separated columns, `"EXTF"`/`"DTVF"`, `700`, `21`, `"Buchungsstapel"`, Formatversion `13` (warns on `12`), 17-digit timestamp, `Beraternummer`, `Mandantennummer`, `WJ-Beginn`, `Sachkontenlänge` (4–8), `Datum von <= Datum bis`, `Festschreibung`, `WKZ` ISO-4217.
- **Booking Rows & GoBD Storno (`DATEV-ROW-*`, `DATEV-STORNO-*`)**: Positive comma-decimal non-zero `Umsatz`, `"S"`/`"H"`, `Konto`/`Gegenkonto` length matched against `Sachkontenlänge`, 4-digit calendar-valid `DDMM` `Belegdatum`, `Belegfeld 1` ≤36 ASCII `[\w$&%*+\-/]`, `Buchungstext` ≤60, **Col 118 `Generalumkehr="1"`** S/H non-flipping cross-row check, and legacy `BU="20"` (`#REW92185`) warning.

#### C. Visual PDF vs Hidden XML Anti-Tampering
- Decompresses PDF `/FlateDecode` streams natively with `node:zlib`, extracts embedded CII XML or compares detached CII/UBL XML (`--xml`), and parses PDF page text operators (`Tj`, `TJ`, hex strings).
- Catches **`PDF-TAMPER-001`** (IBAN mismatch / BEC hijacking), **`PDF-TAMPER-002`** (Gross/Due total mismatch), **`PDF-TAMPER-003`** (Invoice ID mismatch), and **`PDF-TAMPER-005`** (multiple ambiguous IBANs).

### GitHub Action Usage

Copy [`.github/workflows/example-einvoice-lint.yml`](./.github/workflows/example-einvoice-lint.yml):

```yaml
- name: Lint E-Invoices (CII/UBL/Peppol) & DATEV EXTF
  id: einvoice
  uses: joinkeith/einvoice-ci-kit@v1
  with:
    paths: |
      invoices/
      exports/datev/
    strict-german: 'true'
    sarif-output: 'kosit-zugferd-lint.sarif'
    markdown-output: 'kosit-report.md'
    fail-on-error: 'true'

- name: Upload SARIF to GitHub Code Scanning
  if: always()
  uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: ${{ steps.einvoice.outputs.sarif-file }}
```

---

## 2. `camt053-lint`

Zero-dependency ISO 20022 `camt.053` bank statement XML validator and accounting CSV exporter supporting `camt.053.001.02`, `001.04`, `001.08`, and `001.10`.

```bash
camt053-lint [options] <file-or-dir...>

Options:
  -f, --format <fmt>   text | json | sarif | markdown (default: text)
  --summary-csv        Print read-only RFC-4180 accounting CSV to stdout (never modifies source XML)
  -o, --output <file>  Write report or CSV to a file
  --fail-on-warning    Exit 1 when warnings are present
  --no-promo           Suppress resource footer link
```

### What It Validates
- **`CAMT-XML-001` / `CAMT-ROOT-001`**: XML well-formedness, XXE blocking, `<Document>/<BkToCstmrStmt>` & `urn:iso:std:iso:20022:tech:xsd:camt.053.001.XX` version detection.
- **`CAMT-IBAN-001` / `CAMT-CCY-001`**: Account `<IBAN>` ISO 13616 MOD-97 checksum (or `<Othr><Id>` fallback), multi-statement multi-currency support, strict currency match across `Acct/Ccy`, `Bal/Amt@Ccy`, and `Ntry/Amt@Ccy`.
- **`CAMT-BAL-001` / `CAMT-BAL-002`**: Signed `OPBD`/`PRCD` opening & `CLBD` closing balances (supporting `DBIT` overdrafts), isolating `PDNG`/`INFO` entries from booked entries, and verifying **`Opening + Σ(CRDT_booked) - Σ(DBIT_booked) == Closing`** with exact `BigInt` (`0.0001` precision, zero float drift even on trillion-scale ledgers).
- **`CAMT-REF-001` / `CAMT-DATE-001` / `CAMT-SUM-001`**: Duplicate `AcctSvcrRef`/`NtryRef` detection, ISO calendar date checks, and `TxsSummry/TtlNtries/NbOfNtries` reconciliation.
- **`--summary-csv`**: Pure read-only RFC-4180 CSV (`StatementId,IBAN,BookingDate,ValueDate,Status,Indicator,SignedAmount,Currency,Ref,Counterparty,Remittance`) compatible with both `001.02` and `001.08` debtor/creditor paths.

---

## 3. `qbo-ofxlint`

Offline linter and non-destructive repair previewer for QuickBooks Web Connect `.qbo`/`.ofx` (OFX 1.x SGML and 2.x XML) and bank CSV statements.

```bash
qbo-ofxlint [options] <file-or-dir...>

Options:
  -f, --format <fmt>   text | json | sarif | markdown (default: text)
  -o, --output <file>  Write report to file instead of stdout
  --fix-preview        Show unified diff preview of first 15 fixable lines (strictly read-only)
  --opening <amount>   Supply opening balance to enforce Opening + Net == Closing
  --no-promo           Suppress resource footer link
```

### What It Catches
- **QuickBooks `OL-222` Killers**: Invalid UTF-8 / raw Windows-1252 bytes (`QBO-OL222-UTF8`), C0/C1 control characters (`QBO-OL222-CTRL`), unescaped `&` in `<NAME>`/`<MEMO>` (`QBO-OL222-AMP`).
- **`INTU.BID`, Dates, Signs, FITIDs & Reconciliation**: Missing/placeholder `INTU.BID`, malformed/mixed dates, `DEBIT`/`CREDIT` sign inversion, duplicate `<FITID>`, and exact `BigInt` `Opening + Net != Closing` checks across QBO and ascending/descending bank CSVs.

---

## Programmatic API

```js
import {
  lintKositFile,
  lintCiiXml,
  lintUblXml,
  lintDatevExtf,
  lintPdfTamper,
  lintCamt053File,
  formatCamt053SummaryCsv,
  lintQboFile,
} from 'einvoice-ci-kit';

const peppolReport = lintKositFile('./test/fixtures/valid-peppol-be-ubl.xml');
const camtReport = lintCamt053File('./test/fixtures/valid-camt053-v08.xml');
const qboReport = lintQboFile('./test/fixtures/valid-chase.qbo', { fixPreview: true });
```

---

## Benchmarks, KoSIT Differential Verification & Testing

See [`docs/benchmarks.md`](./docs/benchmarks.md) for reproducible throughput numbers and the **official KoSIT Validator 1.6.3 differential alignment matrix (11/11 aligned, 0 false positives)**.

```bash
npm test          # 145 adversarial & edge-case tests (Node built-in test runner)
npm run lint:self # End-to-end smoke check across all 3 binaries
npm run verify:kosit # Differential verification vs local KoSIT Validator 1.6.3 JAR (skips gracefully if absent)
npm run bench     # Reproducible local performance benchmark
```

---

## Companion Tools

- **Zero-install browser XRechnung / ZUGFeRD / Peppol inspection & PDF/XML tamper check**: [einvoice.joinkeith.com](https://einvoice.joinkeith.com/)
- **Automated EU e-invoicing & DATEV EXTF exports for WooCommerce**: [einvoice.joinkeith.com/woocommerce/](https://einvoice.joinkeith.com/woocommerce/)
- **Visual bank statement PDF-to-QBO / camt.053 converter & batch repair workbench**: [banklatch.joinkeith.com](https://banklatch.joinkeith.com/)

---

## License

MIT © 2026 JoinKeith. See [LICENSE](./LICENSE).
