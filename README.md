# einvoice-ci-kit

**Zero-dependency, Node 20+ ESM CI linters and GitHub Action for European e-invoicing (`XRechnung 3.0.2` / `ZUGFeRD 2.3` / `DATEV EXTF v700/v13` / PDF/XML anti-tampering) and QuickBooks bank feeds (`.qbo` / `.ofx` / bank CSV).**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org/)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](./package.json)

---

## Why `einvoice-ci-kit`?

Financial integrations fail silently in production:

- **German B2B/B2G e-invoices** rejected by KoSIT validators over missing `BR-DE-1/2/15/17` fields, invalid `BT-84` IBAN MOD-97 check digits, or 1-cent rounding drift (`BR-CO-15/16`).
- **DATEV `Buchungsstapel` exports** corrupted on import by BOM-less UTF-8 umlauts (`Ä/Ö/Ü/ß`), bare `LF` line endings, negative `Umsatz`, forbidden characters in `Belegfeld 1`, or S/H-flipped `Generalumkehr` reversals.
- **Hybrid ZUGFeRD / Factur-X PDF/A-3 invoices** vulnerable to Business Email Compromise (BEC) where the human-visible PDF displays one IBAN or total while the hidden embedded XML pays another.
- **QuickBooks Web Connect `.qbo` / `.ofx` & bank CSV files** crashing with **`OL-222`** on unescaped `&` (`AT&T`), stray control characters, bad UTF-8 bytes, missing `INTU.BID`, flipped debit/credit signs, or unbalanced running ledgers (`Opening + Net != Closing`).

`einvoice-ci-kit` catches all of these **offline, deterministically, in milliseconds, with zero runtime dependencies** — locally, in CI, or natively as a GitHub Action with SARIF 2.1.0 Code Scanning and PR comments.

---

## Included Tools

| CLI / Action | Scope | Key Outputs |
| --- | --- | --- |
| **`kosit-zugferd-lint`** + `action.yml` | XRechnung 3.0.2 / ZUGFeRD 2.3 CII XML, DATEV EXTF v700/v13, Visual PDF vs Hidden XML anti-tampering | `text`, `json`, `sarif` (2.1.0), `markdown` (PR Comment) |
| **`qbo-ofxlint`** | QuickBooks `.qbo` / `.ofx` (OFX 1.x SGML & 2.x XML) and bank CSV diagnostics + non-destructive `--fix-preview` | `text`, `json`, `sarif` (2.1.0), `markdown`, unified diff preview |

---

## Quick Start

### Install / Run via `npx`

```bash
# Lint XRechnung XML, DATEV EXTF CSV, and hybrid ZUGFeRD PDF in one command
npx --package einvoice-ci-kit kosit-zugferd-lint ./invoices/

# Generate SARIF 2.1.0 for GitHub Code Scanning
npx --package einvoice-ci-kit kosit-zugferd-lint --format sarif -o results.sarif ./invoices/

# Diagnose QuickBooks .qbo / .ofx or bank CSV and preview first 15 fixable lines
npx --package einvoice-ci-kit qbo-ofxlint --fix-preview statement.qbo
```

Or install globally / as a devDependency:

```bash
npm install --save-dev einvoice-ci-kit
```

---

## 1. `kosit-zugferd-lint`

### Auto-Detection & Explicit Modes

`kosit-zugferd-lint` automatically routes files by extension and magic bytes:
- `.xml` → **XRechnung 3.0.2 / ZUGFeRD 2.3 CII XML** validator
- `.csv` / `.extf` → **DATEV EXTF v700/v13 (`Buchungsstapel`)** strict validator
- `.pdf` → **Visual PDF vs Hidden XML anti-tampering** (FlateDecode stream extraction + text stream parsing) **plus** embedded CII XML validation

### CLI Reference

```bash
kosit-zugferd-lint [options] <file-or-dir...>

Options:
  -f, --format <fmt>   text | json | sarif | markdown (default: text)
  -o, --output <file>  Write report to file instead of stdout
  --mode <mode>        auto | cii | datev | pdf (default: auto)
  --strict-german      Enforce XRechnung BR-DE-* rules on generic ZUGFeRD/EN16931 XML
  --xml <path>         External CII XML path to cross-check against a detached visual PDF
  --skip-embedded-cii  On PDF files, run only visual-vs-XML anti-tampering checks
  --fail-on-warning    Exit 1 when warnings are present
  --no-promo           Suppress resource footer links
```

### Rule Coverage

#### A. XRechnung 3.0.2 / ZUGFeRD 2.3 CII XML
- **Well-formedness & Security**: Strict XML syntax with line/column locations; blocks `<!DOCTYPE>` / `<!ENTITY>` (XXE defense).
- **German XRechnung Business Rules**: `BR-DE-1` (Payment instructions `BG-16`), `BR-DE-2` (Seller contact name/phone/email `BT-41/42/43`), `BR-DE-3/4/8/9` (Seller/Buyer city & postcode), `BR-DE-15` (`BT-10` BuyerReference / Leitweg-ID), `BR-DE-16` (`BT-31/32` Seller VAT / Tax ID with German `DE\d{9}` check), `BR-DE-17` (Permitted UNCL1001 TypeCodes), `BR-DE-18` (`#SKONTO#` grammar in `BT-20`), `BR-DE-21` (`BT-24` URN profile), `BR-DE-23` (`BT-81`/`BT-84` Payee IBAN mandatory for SEPA `30`/`58` with ISO 13616 **MOD-97** checksum + EU country length check), `BT-34`/`BT-49` electronic addresses.
- **Exact BigInt Monetary & VAT Closure**: `BR-CO-10` (`BT-106` vs sum of `BT-131`), `BR-CO-13` (`BT-109` net basis), `BR-CO-14` (`BT-110` VAT breakdown sum), `BR-CO-15` (`BT-112` = `BT-109 + BT-110`), `BR-CO-16` (`BT-115` = `BT-112 - Prepaid + Rounding`), `BR-CO-25` (`BT-9` / `BT-20` payment terms when `BT-115 > 0`).

#### B. DATEV EXTF v700 / Formatversion 13 (`Buchungsstapel`)
- **Encoding & EOL**: Accepts Windows-1252 (CP1252) and UTF-8 with BOM (`EF BB BF`); rejects BOM-less UTF-8 containing German umlauts (`DATEV-ENC-001`), UTF-16 (`DATEV-ENC-002`), and bare `LF` line endings (`DATEV-EOL-001`, requires `CRLF`).
- **31-Column Header (`DATEV-HDR-*`)**: Exact 31 semicolon-separated columns, `"EXTF"`/`"DTVF"`, `700`, `21`, `"Buchungsstapel"`, Formatversion `13` (warns on legacy `12`), 17-digit timestamp, `Beraternummer` (4–7 digits), `Mandantennummer` (1–5 digits), `WJ-Beginn`, `Sachkontenlänge` (4–8), `Datum von <= Datum bis`, `Bezeichnung` (≤30), `Festschreibung` (`0`/`1`), `WKZ` ISO-4217, `Sachkontenrahmen`.
- **Booking Rows & GoBD Storno (`DATEV-ROW-*`, `DATEV-STORNO-*`)**: Strictly positive comma-decimal non-zero `Umsatz`, quoted `"S"`/`"H"`, `Konto`/`Gegenkonto` length matched against `Sachkontenlänge` (G/L or +1 sub-ledger), 4-digit calendar-valid `DDMM` `Belegdatum`, `Belegfeld 1` ≤36 chars strictly matching `[\w$&%*+\-/]` (no spaces, umlauts, dots, or colons), `Buchungstext` ≤60 chars, **Col 118 `Generalumkehr="1"`** S/H non-flipping cross-row verification, and deprecation warning for legacy `BU-Schlüssel="20"` (`#REW92185`).

#### C. Visual PDF vs Hidden XML Anti-Tampering
- Decompresses PDF `/FlateDecode` streams natively with `node:zlib`, extracts embedded `factur-x.xml` / `zugferd-invoice.xml` and parses PDF page text operators (`Tj`, `TJ`, hex strings).
- **`PDF-TAMPER-001`**: Critical error when visible PDF IBAN disagrees with hidden XML `BT-84` IBAN.
- **`PDF-TAMPER-002`**: Critical error when visible PDF gross/due total disagrees with hidden XML `BT-112`/`BT-115`.
- **`PDF-TAMPER-003`**: Error when hidden XML invoice number `BT-1` is absent from the visual PDF.
- **`PDF-TAMPER-005`**: Warning when multiple distinct IBANs appear on the same visual invoice.

### GitHub Action Usage

Copy [`.github/workflows/example-einvoice-lint.yml`](./.github/workflows/example-einvoice-lint.yml) into your repository:

```yaml
- name: Lint E-Invoices & DATEV EXTF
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

## 2. `qbo-ofxlint`

Offline linter and non-destructive repair previewer for QuickBooks Web Connect `.qbo`/`.ofx` files (OFX 1.x SGML and OFX 2.x XML) and bank CSV statements.

### CLI Reference

```bash
qbo-ofxlint [options] <file-or-dir...>

Options:
  -f, --format <fmt>   text | json | sarif | markdown (default: text)
  -o, --output <file>  Write report to file instead of stdout
  --fix-preview        Show unified diff preview of the first 15 fixable lines (read-only)
  --opening <amount>   Supply opening balance to enforce Opening + Net == Closing
  --fail-on-warning    Exit 1 when warnings are present
  --no-promo           Suppress resource footer links
```

### What It Catches
- **QuickBooks `OL-222` Killers**: Invalid UTF-8 byte sequences (e.g., raw Windows-1252 bytes), forbidden C0/C1 control characters (`0x00–0x1F`, `0x7F`), and unescaped `&` in `<NAME>`/`<MEMO>` (`AT&T`, `R&D`).
- **`INTU.BID` Validation**: Missing `<INTU.BID>` or non-numeric / placeholder bank IDs (`0000`, `99999`, `12345`).
- **Date Integrity**: Malformed or impossible calendar dates in `<DTPOSTED>`, `<DTSTART>`, `<DTEND>`, mixed `MM/DD/YYYY` vs `DD/MM/YYYY` in bank CSVs, and out-of-range postings.
- **Sign Inversion**: Positive amounts tagged `DEBIT`/`FEE`/`POS`/`CHECK` or negative amounts tagged `CREDIT`/`DEP`/`INT`, plus inverted Debit/Credit CSV columns.
- **Reconciliation & Duplicates**: Duplicate or missing `<FITID>` (which QuickBooks silently drops) and exact BigInt **`Opening + Net != Closing`** ledger drift detection for both QBO statements and ascending/descending running-balance bank CSVs.
- **Non-Destructive `--fix-preview`**: Displays the first 15 changed lines with exact reasons without touching the source file.

---

## Programmatic API

```js
import { lintKositFile, lintCiiXml, lintDatevExtf, lintPdfTamper, lintQboFile } from 'einvoice-ci-kit';

const invoiceReport = lintKositFile('./test/fixtures/valid-xrechnung-302.xml');
const qboReport = lintQboFile('./test/fixtures/valid-chase.qbo', { fixPreview: true });
```

---

## Benchmarks & Testing

See [`docs/benchmarks.md`](./docs/benchmarks.md) for reproducible throughput and latency numbers.

```bash
npm test        # Full adversarial & edge-case test suite (Node built-in test runner)
npm run bench   # Reproducible local performance benchmark
npm run lint:self
```

---

## Companion Tools

- **Zero-install browser XRechnung / ZUGFeRD inspection & PDF/XML tamper check**: [einvoice.joinkeith.com](https://einvoice.joinkeith.com/)
- **Automated EU e-invoicing & DATEV EXTF exports for WooCommerce**: [einvoice.joinkeith.com/woocommerce/](https://einvoice.joinkeith.com/woocommerce/)
- **Visual bank statement PDF-to-QBO converter & batch repair workbench**: [banklatch.joinkeith.com](https://banklatch.joinkeith.com/)

---

## License

MIT © 2026 JoinKeith. See [LICENSE](./LICENSE).
