# Benchmarks & Official KoSIT 1.6.3 Differential Verification

`einvoice-ci-kit` v1.2.0 is engineered for **zero-dependency, sub-millisecond CI gating** on Node.js 20+ without a JVM, Docker image, or native C++ build toolchain.

---

## 1. Official KoSIT Validator 1.6.3 Differential Alignment

Verified locally via `npm run verify:kosit` (`node scripts/verify-against-kosit.mjs`) against the official German **`validator-1.6.3-standalone.jar`** with **XRechnung 3.0.2** official scenarios (`scenarios.xml`):

- **Execution Time (11 documents)**: KoSIT JVM = **`3,693 ms`** vs `kosit-zugferd-lint` (Node 20+ ESM) = **`22 ms`** (**168× faster**)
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

> Note: On environments without Java or a local KoSIT JAR (including isolated `HOME=/nonexistent` CI containers), `npm run verify:kosit` degrades gracefully with exit code `0` and never blocks zero-dependency `npm test`.

---

## 2. Reproducible Local Throughput & Latency

Measured with `npm run bench` (`node scripts/benchmark.mjs`) on **Node v22.14.0 (`darwin/arm64`)** with **0 external npm dependencies**:

| Workload | Payload Size | Iterations | p50 (ms) | p95 (ms) | Throughput |
| --- | --- | ---: | ---: | ---: | ---: |
| **XRechnung 3.0.2 CII XML** (single invoice, full BR-DE & BR-CO math) | ~4.0 KB XML | 500 | **0.075 ms** | **0.201 ms** | **10,441 invoices/s** |
| **XRechnung 3.0.2 / Peppol UBL 2.1 XML** (single invoice, EAS + VAT + BigInt) | ~4.2 KB XML | 500 | **0.067 ms** | **0.085 ms** | **13,767 invoices/s** |
| **DATEV EXTF v700/v13** (1,000 booking rows, Windows-1252 + CRLF + Storno) | ~180 KB CSV | 40 | **4.614 ms** | **5.934 ms** | **208 batches/s (~208k rows/s)** |
| **ZUGFeRD Hybrid PDF/A-3 Anti-Tamper** (FlateDecode inflate + text + IBAN/Total) | Binary PDF + XML | 300 | **0.087 ms** | **0.215 ms** | **9,208 PDFs/s** |
| **QuickBooks QBO/OFX** (500 transactions, byte scan + SGML + BigInt balance) | ~82 KB QBO | 60 | **4.144 ms** | **5.471 ms** | **226 files/s (~113k txns/s)** |
| **ISO 20022 `camt.053.001.08`** (200 booked entries, IBAN + BigInt reconciliation) | ~42 KB XML | 80 | **0.873 ms** | **1.260 ms** | **1,083 stmts/s (~217k entries/s)** |
| **French DGFiP FEC** (1,000 rows / 500 entries, 18 cols + 471/53/seq + BigInt) | ~96 KB TSV | 40 | **2.482 ms** | **2.897 ms** | **393 files/s (~393k rows/s)** |
| **Swiss SIX SPS v2.4 QR-bill** (SPC 0200, Type S + QR-IBAN + Mod-10 QRR) | ~0.3 KB SPC | 500 | **0.006 ms** | **0.013 ms** | **125,509 bills/s** |

---

## 3. Exact Financial Arithmetic Guarantee

All monetary comparisons (`BR-CO-10/11/12/13/14/15/16`, `BR-S-09`, `PDF-TAMPER-002`, `CAMT-BAL-002`, `FEC-BAL-001/002`, `FEC-471-001`, `FEC-CAISSE-001`, `QBO-BAL-001`, `CSV-BAL-001`) execute in **fixed-point `BigInt` (scale `10^4`)**, eliminating IEEE-754 floating-point drift across multi-thousand-line invoices, French FEC ledgers, and trillion-scale ISO 20022 bank statements.

Companion local browser workbenches: [einvoice.joinkeith.com](https://einvoice.joinkeith.com/) · [fec.joinkeith.com](https://fec.joinkeith.com/) · [qrbill.joinkeith.com](https://qrbill.joinkeith.com/) · [banklatch.joinkeith.com](https://banklatch.joinkeith.com/).
