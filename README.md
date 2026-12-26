# einvoice-ci-kit

**Zero-dependency, Node 20+ ESM Pan-European financial compliance CI/CD suite & GitHub Action (native SARIF 2.1.0 Code Scanning) for `XRechnung 3.0.2` (CII & UBL 2.1), `Peppol BIS Billing 3.0`, `ZUGFeRD 2.3`, `DATEV EXTF v700/v13`, ISO 20022 `camt.053`, French DGFiP `FEC`, Swiss SIX SPS v2.4 `QR-bill`, and QuickBooks `.qbo` / `.ofx` / bank CSV.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org/)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](./package.json)
[![SARIF 2.1.0](https://img.shields.io/badge/SARIF-2.1.0-blueviolet.svg)](./action.yml)

---

## Included CLIs & GitHub Action (`v1.2.0`)

Every CLI enforces a **strict fail-closed option allowlist** (unknown flags like `--strict-germ` or `--badflag` immediately exit `2` with stderr guidance) and outputs **`text`**, **`json`**, **`sarif` (2.1.0)**, and **`markdown`**:

| CLI Binary | Compliance Domain | Key Checks | Companion Workbench |
| --- | --- | --- | --- |
| **`einvoice-lint`** / **`kosit-zugferd-lint`** | XRechnung 3.0.2 (CII & UBL 2.1), Peppol BIS 3.0 (DE/FR/BE), ZUGFeRD 2.3, PDF/XML anti-tampering | `BR-DE-*`, `PEPPOL-EN16931-R*`, CEF EAS, `BigInt` `BR-CO-*`, IBAN MOD-97, BEC IBAN/Total tamper check, XXE block | [einvoice.joinkeith.com](https://einvoice.joinkeith.com/) · [WooCommerce](https://einvoice.joinkeith.com/woocommerce/) |
| **`datev-lint`** | German DATEV EXTF v700 / Formatversion 13 (`Buchungsstapel`) | Windows-1252 / UTF-8 BOM, CRLF, 31-col header, positive comma `Umsatz`, `DDMM`, `Belegfeld 1`, Col 118 `Generalumkehr` | [einvoice.joinkeith.com/woocommerce/](https://einvoice.joinkeith.com/woocommerce/) |
| **`camt053-lint`** | ISO 20022 `camt.053.001.02` / `001.04` / `001.08` / `001.10` bank statements | Multi-account/currency `BigInt` `OPBD + ΣCRDT - ΣDBIT == CLBD`, `DBIT` overdrafts, `PDNG` isolation, dup refs, `--summary-csv` | [banklatch.joinkeith.com](https://banklatch.joinkeith.com/) |
| **`fec-lint`** | French DGFiP 18-column FEC (Article A.47 A-1 LPF) | UTF-8/ISO-8859-1/BOM, `\t`/`\|` separator, exact 18 columns, `BigInt` debit/credit balance, `Compte 471` non-zero suspense, `Caisse 53` credit overdraft, `EcritureNum` sequence gaps | [fec.joinkeith.com](https://fec.joinkeith.com/) |
| **`qrbill-lint`** | Swiss SIX SPS v2.4 / v2.3 QR-bill (`SPC 0200` & JSON) | Type `K` → `S` mandatory cutover, CH/LI IBAN MOD-97, QR-IBAN (`30000–31999`), 27-digit Mod-10 Recursive `QRR`, ISO 11649 `RF` `SCOR`, `EPD` trailer | [qrbill.joinkeith.com](https://qrbill.joinkeith.com/) |
| **`qbo-ofxlint`** | QuickBooks `.qbo` / `.ofx` (OFX 1.x/2.x) & bank CSV | `OL-222` (UTF-8/C0/bare `&`), `INTU.BID`, sign flips, dup `FITID`, `Opening + Net == Closing`, read-only 15-line `--fix-preview` | [banklatch.joinkeith.com](https://banklatch.joinkeith.com/) |

---

## Quick Start

```bash
# 1. German/EU E-Invoices (CII, UBL 2.1, Peppol, ZUGFeRD PDF) -> SARIF 2.1.0
npx --package einvoice-ci-kit einvoice-lint --format sarif -o einvoice.sarif ./invoices/

# 2. German DATEV EXTF v700/v13
npx --package einvoice-ci-kit datev-lint --format sarif -o datev.sarif ./exports/datev/

# 3. ISO 20022 camt.053 bank statements (or export read-only accounting CSV)
npx --package einvoice-ci-kit camt053-lint --summary-csv statement-camt053.xml

# 4. French DGFiP 18-column FEC
npx --package einvoice-ci-kit fec-lint --format sarif -o fec.sarif 123456789FEC20261231.txt

# 5. Swiss SIX SPS v2.4 QR-bill (Type K -> S migration & Mod-10 QRR / RF SCOR)
npx --package einvoice-ci-kit qrbill-lint --format sarif -o qrbill.sarif ./qrbills/

# 6. QuickBooks QBO/OFX & bank CSV (read-only 15-line fix preview)
npx --package einvoice-ci-kit qbo-ofxlint --fix-preview statement.qbo
```

Or install as a devDependency:

```bash
npm install --save-dev einvoice-ci-kit
```

---

## GitHub Action & Code Scanning (SARIF 2.1.0 PR Inline Annotations)

A single `uses: joinkeith/einvoice-ci-kit@v1` step auto-routes **all Pan-European formats** (CII/UBL/Peppol XML, DATEV EXTF, ZUGFeRD PDF, ISO 20022 `camt.053`, French DGFiP FEC, Swiss QR-bill, and QBO/OFX) and writes a compliant **SARIF 2.1.0** report for `github/codeql-action/upload-sarif@v3`.

See [`.github/workflows/example-einvoice-lint.yml`](./.github/workflows/example-einvoice-lint.yml):

```yaml
- name: Run Pan-European Financial Compliance Gate
  id: lint
  uses: joinkeith/einvoice-ci-kit@v1
  with:
    paths: |
      invoices/
      exports/datev/
      statements/
      fec/
      qrbills/
    strict-german: 'true'
    sarif-output: 'einvoice-ci-kit.sarif'
    markdown-output: 'compliance-report.md'
    fail-on-error: 'true'

- name: Upload SARIF 2.1.0 to GitHub Code Scanning
  if: always()
  uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: ${{ steps.lint.outputs.sarif-file }}
```

---

## Detailed Rules by Engine

### 1. `einvoice-lint` / `kosit-zugferd-lint` & `datev-lint`
- **XRechnung 3.0.2 (CII & UBL 2.1) + Peppol BIS Billing 3.0 + ZUGFeRD 2.3**: XML syntax + XXE blocking, `BR-DE-1/2/3/4/8/9/15/16/17/18/21/23`, `PEPPOL-EN16931-R001/R003/R004/R010/R020/R051/R061/R120`, full CEF EAS `@schemeID` (`0204` DE, `0208`/`9925` BE 2026, `0009` FR, `EM`), `DE`/`BE`/`FR` VAT formats, ISO 13616 IBAN MOD-97, `BigInt` `BR-CO-10..16/25` & `BR-S-09`.
- **Official KoSIT Validator 1.6.3 Differential Verification**: **11/11 aligned · 0 False Positives · 0 Missed Rejections** (`npm run verify:kosit`).
- **DATEV EXTF v700/v13**: CP1252 & UTF-8 BOM enforcement (blocks BOM-less UTF-8 umlauts `DATEV-ENC-001` & bare LF `DATEV-EOL-001`), exact 31-column header, positive comma `Umsatz`, 4-digit `DDMM`, `Belegfeld 1` ≤36 strict charset, Col 118 `Generalumkehr` S/H non-flipping cross-row check, legacy `BU="20"` (`#REW92185`) warning.
- **Visual PDF vs Hidden XML Anti-Tampering**: Native `node:zlib` `/FlateDecode` extraction & PDF text stream parsing to catch BEC IBAN hijacking (`PDF-TAMPER-001`), gross/due total tampering (`PDF-TAMPER-002`), and invoice ID swaps (`PDF-TAMPER-003`).

### 2. `fec-lint` (French DGFiP Article A.47 A-1)
- **Encoding & Delimiter**: Accepts UTF-8 (with/without BOM) and ISO-8859-1 / Windows-1252; rejects UTF-16, NUL, C0 controls (`FEC-ENC-001`), and non-`\t`/`|` delimiters (`FEC-SEP-001`).
- **Exact 18 Columns (`FEC-HDR-001/002`)**: Validates all 18 mandatory DGFiP column names and order (`JournalCode` through `Idevise`), row column counts, 9 mandatory fields, strict `YYYYMMDD` calendar dates, and decimal consistency.
- **Tax-Audit Red Flags (`BigInt` exact)**:
  - `FEC-BAL-001` / `FEC-BAL-002`: Per-entry (`JournalCode` + `EcritureNum`) and full-file Debit == Credit balance.
  - `FEC-471-001`: Flags any non-zero year-end balance on `471*` (*Compte d'attente*) suspense accounts.
  - `FEC-CAISSE-001`: Tracks daily end-of-day running cash balance on `53*` (*Caisse*) accounts and flags credit overdrafts (*solde créditeur de caisse*) without false-positiving intraday outflows covered before end-of-day.
  - `FEC-SEQ-001`: Detects missing sequence numbers (*rupture de séquence*) in `EcritureNum` across global or per-journal sequences.

### 3. `qrbill-lint` (Swiss SIX SPS v2.4 / v2.3)
- **Formats**: Native `SPC 0200` plain-text payloads (31–34 lines, exact line numbers for SARIF) and structured JSON payloads (single or batch array).
- **Mandatory Type `K` → Type `S` Cutover (`QRB-ADDR-001..005`)**: Rejects deprecated Combined Address Type `K` on Creditor and Debtor, enforces Structured Address Type `S` mandatory `PostalCode`, `Town`, `Country`, and ensures reserved Ultimate Creditor lines (12–18) remain empty.
- **CH/LI IBAN & Reference Cross-Rules (`QRB-IBAN-*`, `QRB-REF-*`)**:
  - Enforces `CH` or `LI` 21-char IBAN with ISO 13616 MOD-97 checksum.
  - Classifies **QR-IBAN** by IID range **`30000–31999`**: QR-IBAN mandates `QRR` with valid **27-digit Modulo 10 Recursive** check digit; standard IBAN forbids `QRR` and requires **`SCOR`** (ISO 11649 `RF` MOD-97 check) or **`NON`** (empty reference).
  - Enforces `CHF`/`EUR` currency, exact amount grammar (`0.01..999999999.99`), `EPD` trailer, SIX Latin-1 charset, and ≤140-char combined unstructured + billing info length.

### 4. `camt053-lint` & `qbo-ofxlint`
- **ISO 20022 `camt.053`**: `001.02`/`001.04`/`001.08`/`001.10`, multi-account/currency, `DBIT` overdrafts, `PDNG`/`INFO` isolation, `BigInt` `0.0001` exact balance reconciliation, duplicate `AcctSvcrRef`/`NtryRef`, and read-only `--summary-csv`.
- **QuickBooks QBO/OFX & Bank CSV**: `OL-222` poison chars, `INTU.BID`, date/sign checks, duplicate `FITID`, running-balance drift, and read-only 15-line `--fix-preview`.

---

## Programmatic API

```js
import {
  lintKositFile,
  lintCamt053File,
  lintFecFile,
  lintQrBillFile,
  lintQboFile,
  formatSarif,
} from 'einvoice-ci-kit';
```

---

## Testing, KoSIT Differential Alignment & Benchmarks

See [`docs/benchmarks.md`](./docs/benchmarks.md) for full throughput measurements and the **official KoSIT Validator 1.6.3 11/11 alignment matrix**.

```bash
npm test             # 210+ adversarial & edge-case tests (zero external deps, Node built-in runner)
npm run lint:self    # End-to-end smoke check across all CLIs
npm run verify:kosit # Official KoSIT 1.6.3 differential check (skips gracefully if JAR absent)
npm run bench        # Reproducible local performance benchmark
```

---

## License

MIT © 2026 JoinKeith. See [LICENSE](./LICENSE).
