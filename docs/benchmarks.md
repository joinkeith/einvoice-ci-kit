# Benchmarks & Official KoSIT 1.6.3 Differential Verification

`einvoice-ci-kit` v1.1.0 is engineered for **zero-dependency, sub-millisecond CI gating** on Node.js 20+ without a JVM, Docker image, or native C++ build toolchain.

---

## 1. Official KoSIT Validator 1.6.3 Differential Alignment

Verified locally via `npm run verify:kosit` (`node scripts/verify-against-kosit.mjs`) against the official German **`validator-1.6.3-standalone.jar`** with **XRechnung 3.0.2** official scenarios (`scenarios.xml`):

- **Execution Time (11 documents)**: KoSIT JVM = **`4,081 ms`** vs `kosit-zugferd-lint` (Node 20+ ESM) = **`21 ms`** (**194× faster**)
- **Alignment**: **`11 / 11` aligned** · **False Positives: `0`** · **Missed Rejections: `0`**

| Case | Expected | Official KoSIT 1.6.3 | `kosit-zugferd-lint` | Rules Detected | Aligned |
| --- | --- | --- | --- | --- | --- |
| Valid XRechnung 3.0.2 CII | VALID | `ACCEPT` (0 err) | `PASS` (0 err) | `-` | YES |
| Valid XRechnung 3.0.2 UBL Invoice | VALID | `ACCEPT` (0 err) | `PASS` (0 err) | `-` | YES |
| Valid XRechnung 3.0.2 UBL CreditNote | VALID | `ACCEPT` (0 err) | `PASS` (0 err) | `-` | YES |
| Valid ZUGFeRD 2.3 EN 16931 CII | VALID | `ACCEPT` (0 err) | `PASS` (0 err) | `-` | YES |
| Invalid CII: missing `BT-10` (`BR-DE-15`) | INVALID | `REJECT` (1 err) | `FAIL` (1 err) | `BR-DE-15` | YES |
| Invalid CII: missing Seller Contact (`BR-DE-2`) | INVALID | `REJECT` (1 err) | `FAIL` (1 err) | `BR-DE-2` | YES |
| Invalid CII: GrandTotal mismatch (`BR-CO-15`) | INVALID | `REJECT` (1 err) | `FAIL` (1 err) | `BR-CO-15` | YES |
| Invalid UBL: missing `PaymentMeans` (`BR-DE-1`) | INVALID | `REJECT` (1 err) | `FAIL` (1 err) | `BR-DE-1` | YES |
| Invalid UBL: illegal UNCL1001 TypeCode `999` (`BT-3`) | INVALID | `REJECT` (1 err) | `FAIL` (1 err) | `BT-3` | YES |
| Invalid UBL: `TaxInclusiveAmount` mismatch (`BR-CO-15`) | INVALID | `REJECT` (1 err) | `FAIL` (1 err) | `BR-CO-15` | YES |
| Valid UBL w/ TypeCode `386` (official `BR-DE-17` `flag="warning"`) | VALID | `ACCEPT` (0 err) | `PASS` (0 err, `BR-DE-17` warn) | `-` | YES |

> Note: On environments without Java or a local KoSIT JAR, `npm run verify:kosit` degrades gracefully with exit code `0` and never blocks zero-dependency `npm test`.

---

## 2. Reproducible Local Throughput & Latency

Measured with `npm run bench` (`node scripts/benchmark.mjs`) on **Node v22.14.0 (`darwin/arm64`)** with **0 external npm dependencies**:

| Workload | Payload Size | Iterations | p50 (ms) | p95 (ms) | Throughput |
| --- | --- | ---: | ---: | ---: | ---: |
| **XRechnung 3.0.2 CII XML** (single invoice, full BR-DE & BR-CO math) | ~4.0 KB XML | 500 | **0.075 ms** | **0.200 ms** | **10,582 invoices/s** |
| **XRechnung 3.0.2 / Peppol UBL 2.1 XML** (single invoice, EAS + VAT + BigInt) | ~4.2 KB XML | 500 | **0.067 ms** | **0.086 ms** | **13,941 invoices/s** |
| **DATEV EXTF v700/v13** (1,000 booking rows, Windows-1252 + CRLF + Storno) | ~180 KB CSV | 40 | **4.516 ms** | **8.051 ms** | **213 batches/s (~213k rows/s)** |
| **ZUGFeRD Hybrid PDF/A-3 Anti-Tamper** (FlateDecode inflate + text + IBAN/Total) | Binary PDF + XML | 300 | **0.089 ms** | **0.213 ms** | **9,205 PDFs/s** |
| **QuickBooks QBO/OFX** (500 transactions, byte scan + SGML + BigInt balance) | ~82 KB QBO | 60 | **4.178 ms** | **5.067 ms** | **228 files/s (~114k txns/s)** |
| **ISO 20022 `camt.053.001.08`** (200 booked entries, IBAN + BigInt reconciliation) | ~42 KB XML | 80 | **0.897 ms** | **1.391 ms** | **1,036 stmts/s (~207k entries/s)** |

---

## 3. CI Cold-Start & Footprint Comparison

| Attribute | `einvoice-ci-kit` v1.1.0 (Node 20+ ESM) | Traditional JVM XSD/Schematron Validator |
| --- | --- | --- |
| Runtime dependencies | **0 packages** (`node:fs`, `node:zlib`, `node:path`) | Java 17+ JRE + Saxon + XSD/Schematron bundles |
| Package install footprint | **87.9 KB tarball / 324.2 KB unpacked** | 150–450 MB (JRE + container layers) |
| CLI cold-start (process spawn) | **~40–50 ms** | 1,800–4,500 ms (JVM warmup + XSLT compile) |
| CII + UBL 2.1 + Peppol BIS 3.0 | **Built-in** (auto-dispatched by XML root) | Separate scenario/config per network |
| Visual PDF vs Hidden XML tamper check | **Built-in** (`PDF-TAMPER-001/002/003`) | Not included (XML-only) |
| DATEV EXTF v700/v13 + CP1252/BOM check | **Built-in** (`DATEV-*`) | Not included |
| ISO 20022 `camt.053` + QuickBooks QBO/OFX | **Built-in** (`camt053-lint`, `qbo-ofxlint`) | Not included |
| GitHub Code Scanning SARIF 2.1.0 | **Built-in** (`--format sarif`) | Requires custom adapter |

---

## 4. Exact Financial Arithmetic Guarantee

All monetary comparisons (`BR-CO-10/11/12/13/14/15/16`, `BR-S-09`, `PDF-TAMPER-002`, `CAMT-BAL-002`, `QBO-BAL-001`, `CSV-BAL-001`) execute in **fixed-point `BigInt` (scale `10^4`)**, eliminating IEEE-754 floating-point drift across multi-thousand-line invoices and trillion-scale ISO 20022 bank statements.

For legally binding formal XSD + complete Schematron certification or interactive browser inspection, use [einvoice.joinkeith.com](https://einvoice.joinkeith.com/).
