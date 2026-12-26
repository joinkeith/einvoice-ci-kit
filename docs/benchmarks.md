# Benchmarks & Official KoSIT 1.6.3 Differential Verification

`einvoice-ci-kit` v1.3.0 is engineered for **zero-dependency, sub-millisecond EU & US financial compliance CI gating** on Node.js 20+ without a JVM, Docker image, or native C++ build toolchain.

---

## 1. Official KoSIT Validator 1.6.3 Differential Alignment

Verified locally via `npm run verify:kosit` (`node scripts/verify-against-kosit.mjs`) against the official German **`validator-1.6.3-standalone.jar`** with **XRechnung 3.0.2** official scenarios (`scenarios.xml`):

- **Execution Time (11 documents)**: KoSIT JVM = **`5,912 ms`** vs `kosit-zugferd-lint` (Node 20+ ESM) = **`26 ms`** (**227× faster**)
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

## 2. Reproducible Local Throughput & Latency (12 Workloads)

Measured with `npm run bench` (`node scripts/benchmark.mjs`) on **Node v25.8.2 (`darwin/arm64`)** with **0 external npm dependencies**:

| Workload | Payload Size | Iterations | p50 (ms) | p95 (ms) | Throughput |
| --- | --- | ---: | ---: | ---: | ---: |
| **XRechnung 3.0.2 CII XML** (single invoice, full BR-DE & BR-CO math) | ~4.0 KB XML | 500 | **0.080 ms** | **0.135 ms** | **11,073 invoices/s** |
| **XRechnung 3.0.2 / Peppol UBL 2.1 XML** (single invoice, EAS + VAT + BigInt) | ~4.2 KB XML | 500 | **0.066 ms** | **0.084 ms** | **14,452 invoices/s** |
| **DATEV EXTF v700/v13** (1,000 booking rows, Windows-1252 + CRLF + Storno) | ~180 KB CSV | 40 | **4.596 ms** | **11.109 ms** | **190 batches/s (~190k rows/s)** |
| **ZUGFeRD Hybrid PDF/A-3 Anti-Tamper** (FlateDecode inflate + text + IBAN/Total) | Binary PDF + XML | 300 | **0.098 ms** | **0.248 ms** | **8,152 PDFs/s** |
| **QuickBooks QBO/OFX** (500 transactions, byte scan + SGML + BigInt balance) | ~82 KB QBO | 60 | **3.878 ms** | **5.403 ms** | **237 files/s (~119k txns/s)** |
| **ISO 20022 `camt.053.001.08`** (200 booked entries, IBAN + BigInt reconciliation) | ~42 KB XML | 80 | **0.988 ms** | **2.919 ms** | **818 stmts/s (~164k entries/s)** |
| **French DGFiP FEC** (1,000 rows / 500 entries, 18 cols + 471/53/seq + BigInt) | ~96 KB TSV | 40 | **2.780 ms** | **8.482 ms** | **304 files/s (~304k rows/s)** |
| **Swiss SIX SPS v2.4 QR-bill** (SPC 0200, Type S + QR-IBAN + Mod-10 QRR) | ~0.3 KB SPC | 500 | **0.006 ms** | **0.018 ms** | **136,398 bills/s** |
| **EU CBAM `(EU) 2025/2083` Ledger** (200 import rows, CN + 50t BigInt + markups) | ~16 KB CSV | 80 | **0.418 ms** | **1.087 ms** | **1,916 ledgers/s (~383k rows/s)** |
| **US NACHA ACH 94-char Fixed-Width** (1/5/6/8/9 chain, ABA Mod-10, Entry Hash) | ~1.0 KB ACH | 500 | **0.008 ms** | **0.012 ms** | **97,246 files/s** |
| **US SSA EFW2 512-char Fixed-Width W-2** (RA/RE/RW/RT/RF + FICA + BigInt totals) | ~2.6 KB EFW2 | 500 | **0.010 ms** | **0.013 ms** | **96,748 files/s** |
| **US IRS IRIS 1099-NEC CSV** (200 payees, TIN hygiene + TY2026 OBBBA thresholds) | ~22 KB CSV | 80 | **0.427 ms** | **2.782 ms** | **1,162 files/s (~232k payees/s)** |

---

## 3. Exact Financial & Mass Arithmetic Guarantee

All monetary and tonnage reconciliations (`BR-CO-10..16`, `BR-S-09`, `PDF-TAMPER-002`, `CAMT-BAL-002`, `FEC-BAL-001/002`, `FEC-471-001`, `FEC-CAISSE-001`, `CBAM-THR-001/002`, `NACHA-HASH-001/002`, `NACHA-TOT-001..004`, `IRIS-1099K-002`, `EFW2-RT-001`, `QBO-BAL-001`, `CSV-BAL-001`) execute in **exact fixed-point `BigInt`**, eliminating IEEE-754 floating-point drift across multi-thousand-line invoices, CBAM annual tonnage rollups, NACHA Entry Hash/cent totals, and IRS/SSA tax filings.

Companion local zero-upload workbenches: [einvoice.joinkeith.com](https://einvoice.joinkeith.com/) · [fec.joinkeith.com](https://fec.joinkeith.com/) · [qrbill.joinkeith.com](https://qrbill.joinkeith.com/) · [cbam.joinkeith.com](https://cbam.joinkeith.com/) · [nacha.joinkeith.com](https://nacha.joinkeith.com/) · [iris.joinkeith.com](https://iris.joinkeith.com/) · [banklatch.joinkeith.com](https://banklatch.joinkeith.com/).
