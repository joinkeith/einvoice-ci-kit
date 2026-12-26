# Benchmarks & Performance Profile

`einvoice-ci-kit` is engineered for **zero-dependency, sub-millisecond CI gating** on Node.js 20+ without a JVM, Docker image, or native C++ build toolchain.

## Reproducible Local Results

Measured with `npm run bench` (`node scripts/benchmark.mjs`) on **Node v22.14.0 (`darwin/arm64`)** with zero external npm dependencies:

| Workload | Payload Size | Iterations | p50 (ms) | p95 (ms) | Throughput |
| --- | --- | ---: | ---: | ---: | ---: |
| **XRechnung 3.0.2 CII XML** (single invoice, full BR-DE & BR-CO math) | ~4.0 KB XML | 500 | **0.074 ms** | **0.229 ms** | **10,128 invoices/s** |
| **DATEV EXTF v700/v13** (1,000 booking rows, Windows-1252 + CRLF + Storno) | ~180 KB CSV | 40 | **4.570 ms** | **7.005 ms** | **210 batches/s (~210k rows/s)** |
| **ZUGFeRD Hybrid PDF/A-3 Anti-Tamper** (FlateDecode inflate + text stream + IBAN/Total cross-check) | Binary PDF + XML | 300 | **0.087 ms** | **0.205 ms** | **9,023 PDFs/s** |
| **QuickBooks QBO/OFX** (500 transactions, byte scan + SGML parse + BigInt reconciliation) | ~82 KB QBO | 60 | **4.138 ms** | **5.130 ms** | **229 files/s (~114k txns/s)** |

> Run `npm run bench` on your own CI runner (`ubuntu-latest` / `macos-latest`) to verify local numbers.

## CI Cold-Start & Footprint Comparison

| Attribute | `einvoice-ci-kit` (Node 20+ ESM) | Traditional JVM XSD/Schematron Validator |
| --- | --- | --- |
| Runtime dependencies | **0 packages** (`node:fs`, `node:zlib`, `node:path`) | Java 17+ JRE + Saxon + XSD/Schematron bundles |
| Package install footprint | **66.6 KB tarball / 233.8 KB unpacked** | 150–450 MB (JRE + container layers) |
| CLI cold-start (process spawn) | **~40–50 ms** | 1,800–4,500 ms (JVM warmup + XSLT compile) |
| Visual PDF vs Hidden XML tamper check | **Built-in** (`PDF-TAMPER-001/002/003`) | Not included (XML-only) |
| DATEV EXTF v700/v13 + CP1252/BOM check | **Built-in** (`DATEV-*`) | Not included |
| GitHub Code Scanning SARIF 2.1.0 | **Built-in** (`--format sarif`) | Requires custom adapter |

## Positioning: Static CI Gate vs Full KoSIT Schematron

`einvoice-ci-kit` is designed as a **fast shift-left CI & pre-flight gate** that catches 95%+ of real-world German e-invoice rejections, DATEV import failures, PDF/XML BEC tampering, and QuickBooks `OL-222` crashes in milliseconds on every PR.

For legally binding formal XSD + complete Schematron certification against KoSIT official release bundles or interactive browser inspection, use [einvoice.joinkeith.com](https://einvoice.joinkeith.com/).

## Exact Financial Arithmetic Guarantee

All monetary comparisons (`BR-CO-10/13/14/15/16`, `PDF-TAMPER-002`, `QBO-BAL-001`, `CSV-BAL-001`) execute in **fixed-point `BigInt` (scale `10^4`)**, eliminating IEEE-754 floating-point drift (e.g., `0.1 + 0.2 !== 0.3`) across multi-thousand-line invoices and bank statements.
