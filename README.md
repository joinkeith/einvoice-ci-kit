# einvoice-ci-kit

**Zero-dependency, Node 20+ ESM 8-in-1 EU & US financial compliance CI/CD suite & GitHub Action (native SARIF 2.1.0 Code Scanning).**

Offline, zero-upload static verification for **`XRechnung 3.0.2` (CII & UBL 2.1)**, **`Peppol BIS Billing 3.0`**, **`ZUGFeRD 2.3`**, **`DATEV EXTF v700/v13`**, **ISO 20022 `camt.053`**, **French DGFiP `FEC`**, **Swiss SIX SPS v2.4 `QR-bill`**, **EU `CBAM` `(EU) 2025/2083`**, **US `NACHA ACH` 94-char fixed-width**, **US `IRS IRIS 1099` (TY2026 OBBBA) & `SSA EFW2`**, and **QuickBooks `.qbo` / `.ofx` / bank CSV**.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org/)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](./package.json)
[![SARIF 2.1.0](https://img.shields.io/badge/SARIF-2.1.0-blueviolet.svg)](./action.yml)

---

## 8-in-1 Zero-Upload Compliance Checkers (`v1.3.0`)

Every CLI runs **100% locally with zero network calls and zero external npm dependencies**, enforces a **strict fail-closed option allowlist** (unknown flags like `--strict-germ` or `--badflag` exit `2` immediately), and emits **`text`**, **`json`**, **`sarif` (2.1.0)**, and **`markdown`**:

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

# 5. Swiss SIX SPS v2.4 QR-bill (Type K -> S cutover & Mod-10 QRR / RF SCOR)
npx --package einvoice-ci-kit qrbill-lint --format sarif -o qrbill.sarif ./qrbills/

# 6. EU CBAM (EU) 2025/2083 import ledger (50t de minimis & default-value markups)
npx --package einvoice-ci-kit cbam-lint --format sarif -o cbam.sarif ./cbam/imports-2026.csv

# 7. US 94-char fixed-width NACHA ACH (ABA Mod-10, Entry Hash, Blocking Factor 10, 2026 rules)
npx --package einvoice-ci-kit nacha-lint --format sarif -o nacha.sarif ./ach/payroll.ach

# 8. US IRS IRIS 1099-NEC/MISC/K CSV & SSA EFW2 512-char W-2 (TY2026 OBBBA)
npx --package einvoice-ci-kit iris-lint --format sarif -o iris.sarif ./tax/1099-2026.csv ./tax/w2.efw2

# 9. QuickBooks QBO/OFX & bank CSV (read-only 15-line fix preview)
npx --package einvoice-ci-kit qbo-ofxlint --fix-preview statement.qbo
```

Or install as a devDependency:

```bash
npm install --save-dev einvoice-ci-kit
```

---

## GitHub Action & Code Scanning (SARIF 2.1.0 PR Inline Annotations)

A single `uses: joinkeith/einvoice-ci-kit@v1` step auto-routes **all 8 EU & US compliance formats** (CII/UBL/Peppol XML, DATEV EXTF, ZUGFeRD PDF, ISO 20022 `camt.053`, French DGFiP FEC, Swiss QR-bill, EU CBAM CSV/JSON, US NACHA ACH, US IRS IRIS 1099 CSV / SSA EFW2, and QBO/OFX) and writes a compliant **SARIF 2.1.0** report for `github/codeql-action/upload-sarif@v3`.

See [`.github/workflows/example-einvoice-lint.yml`](./.github/workflows/example-einvoice-lint.yml):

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
- **Exact 18 Columns & Audit Red Flags (`BigInt`)**: Validates all 18 official column names/order, 9 mandatory fields, strict `YYYYMMDD` dates, per-entry & full-file Debit == Credit (`FEC-BAL-001/002`), non-zero year-end `Compte 471` suspense (`FEC-471-001`), daily end-of-day `Caisse 53` overdrafts (`FEC-CAISSE-001`), and `EcritureNum` sequence gaps (`FEC-SEQ-001`).

### 3. `qrbill-lint` (Swiss SIX SPS v2.4 / v2.3)
- **Mandatory Type `K` → Type `S` Cutover (`QRB-ADDR-001..005`)**: Blocks deprecated Combined Address Type `K`, validates Type `S` structured address fields & empty Ultimate Creditor lines (`12–18`).
- **CH/LI IBAN & Reference Cross-Rules**: ISO 13616 MOD-97 on `CH`/`LI` 21-char IBAN, QR-IBAN (`30000–31999`) requiring 27-digit Mod-10 Recursive `QRR`, standard IBAN forbidding `QRR` and requiring ISO 11649 `RF` `SCOR` or `NON`, `CHF`/`EUR` amounts, `EPD` trailer, and SIX Latin-1 charset.

### 4. `cbam-lint` (EU CBAM `(EU) 2025/2083` & `(EU) 2025/2621`)
- **CN Scope & Sectors (`CBAM-CN-001/002`)**: Strict 8-digit CN tariff validation covering Annex I Iron & Steel (`72xx`/`73xx`), Aluminium (`76xx`), Cement (`2507`/`2523`), Fertilizers (`2808`/`2814`/`2834`/`3102`/`3105`), Hydrogen (`28041000`), and Electricity (`27160000`).
- **50-Tonne Annual De Minimis & 0-Tonne Cliff (`CBAM-THR-001/002/003`)**: `BigInt` exact cumulative annual mass calculation per importer & calendar year across the 4 mass-based sectors (warns ≥45t, flags authorization requirement ≥50t), while enforcing zero exemption (`0t`) for Electricity and Hydrogen.
- **`(EU) 2025/2621` Default-Value Phased Markups (`CBAM-DEF-001/002/003`)**: Flags `+10%` (2026), `+20%` (2027), and `+30%` (2028+) default-value penalty exposure (with fertilizer reduced markup awareness), plus accredited verifier ID (`CBAM-ACT-001/002`) and EU EORI syntax (`CBAM-EORI-001`).

### 5. `nacha-lint` (US 94-Char Fixed-Width NACHA ACH)
- **Physical Frame & Record Chain (`NACHA-LEN-001`, `NACHA-REC-001`, `NACHA-BLK-001`)**: Enforces exact 94-character ASCII records, Blocking Factor 10 padding (`9`×94 fill records), and strict `1 → 5 → 6 → (7) → 8 → 9` sequencing.
- **ABA Routing, Entry Hash & `BigInt` Totals (`NACHA-ABA-001`, `NACHA-HASH-001/002`, `NACHA-TOT-001..004`)**: Validates 9-digit ABA Routing Mod-10 checksum (`3a+7b+c+3d+7e+f+3g+7h+i ≡ 0 mod 10`), recalculates last-10-digit Entry Hash at both Batch (`8`) and File (`9`) control records, and verifies `BigInt` debit/credit totals and addenda count (`7`).
- **2026 NACHA Rules (`NACHA-2026-001/002/003`)**: Validates standardized Company Entry Descriptions (`PAYROLL` for PPD payroll credits, `PURCHASE` for WEB e-commerce debits), SEC/Transaction code compatibility, and March/June 2026 fraud-monitoring risk fields.

### 6. `iris-lint` (US IRS IRIS 1099 CSV & SSA EFW2 512-Char W-2)
- **TIN Hygiene & Fake-TIN Blocking (`IRIS-TIN-001/002/003`)**: Validates 9-digit EIN/SSN/ITIN formats and rejects IRS-prohibited placeholder/invalid TINs (`000-00-0000`, `123-45-6789`, `123456789`, `666-xx-xxxx`, `900–999` SSNs, all-same-digit sequences, invalid EIN campus prefixes).
- **TY2026 OBBBA Reporting Thresholds (`IRIS-OBBBA-001/002`, `IRIS-1099K-001`)**: Applies TY2026 OBBBA `$2,000` threshold on `1099-NEC` / `1099-MISC` (respecting backup withholding override) and restored `$20,000 AND >200 transactions` on `1099-K`, plus exact `BigInt` 12-month gross-amount reconciliation (`IRIS-1099K-002`).
- **SSA EFW2 512-Char Fixed-Width W-2 (`EFW2-LEN-001`, `EFW2-CHAIN-001`, `EFW2-RW-*`, `EFW2-RT-001`, `EFW2-RF-001`)**: Verifies exact 512-char records, `RA → RE → RW → RT → RF` chain, wage/tax numeric formatting, Social Security (6.2%) & Medicare (1.45%) sanity checks, and `BigInt` `RW → RT → RF` totals reconciliation.

### 7. `camt053-lint` & `qbo-ofxlint`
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
  lintCbamFile,
  lintNachaFile,
  lintIrisFile,
  lintQboFile,
  formatSarif,
} from 'einvoice-ci-kit';
```

---

## Testing, KoSIT Differential Alignment & Benchmarks

See [`docs/benchmarks.md`](./docs/benchmarks.md) for full throughput measurements across all 12 workloads and the **official KoSIT Validator 1.6.3 11/11 alignment matrix**.

```bash
npm test             # 300+ adversarial & edge-case tests (zero external deps, Node built-in runner)
npm run lint:self    # End-to-end smoke check across all 8+ CLIs
npm run verify:kosit # Official KoSIT 1.6.3 differential check (skips gracefully if JAR absent)
npm run bench        # Reproducible local performance benchmark across all 12 workloads
```

---

## License

MIT © 2026 JoinKeith. See [LICENSE](./LICENSE).
