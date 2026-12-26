# 8-Standard Valid & Adversarial Examples (`examples/`)

Every directory below pairs a **clean compliant specimen** (`valid-*`) with a **realistic failing specimen** (`invalid-*`) so you can experience all 8 zero-dependency engines out of the box.

## One-Command Interactive Showcase

```bash
# Run all 8 engines across valid (PASS) and invalid (FAIL) specimens
npm run demo:all

# Export a self-contained dark-theme & printable HTML audit report across all 8 standards
node scripts/demo-all.mjs --html compliance-demo-report.html
```

## Directory Matrix

| # | Directory | CLI | Valid Specimen (PASS) | Adversarial Specimen (Caught Rules) | Browser Workbench |
| -: | --- | --- | --- | --- | --- |
| 1 | `01-einvoice-xrechnung/` | `einvoice-lint` | `valid-xrechnung-302.xml` | `invalid-missing-bt10-math.xml` (`BR-DE-15`, `BR-CO-15`, `BR-CO-16`) | [einvoice.joinkeith.com](https://einvoice.joinkeith.com/) |
| 2 | `02-datev-extf/` | `datev-lint` | `valid-datev-extf.csv` | `invalid-datev-corrupt.csv` (`DATEV-ENC-001`, `DATEV-EOL-001`, `DATEV-ROW-001`, `DATEV-STORNO-002`) | [einvoice.joinkeith.com/woocommerce/](https://einvoice.joinkeith.com/woocommerce/) |
| 3 | `03-camt053-iso20022/` | `camt053-lint` | `valid-camt053-v08.xml` | `invalid-camt053-unbalanced.xml` (`CAMT-IBAN-001`, `CAMT-BAL-002`) | [banklatch.joinkeith.com](https://banklatch.joinkeith.com/) |
| 4 | `04-french-fec/` | `fec-lint` | `valid-dgfip-fec.txt` | `invalid-fec-471-caisse-seq.txt` (`FEC-471-001`, `FEC-CAISSE-001`, `FEC-SEQ-001`) | [fec.joinkeith.com](https://fec.joinkeith.com/) |
| 5 | `05-swiss-qrbill/` | `qrbill-lint` | `valid-swiss-qrbill.spc` | `invalid-qrbill-type-k-qrr.spc` (`QRB-ADDR-001`, `QRB-REF-003`) | [qrbill.joinkeith.com](https://qrbill.joinkeith.com/) |
| 6 | `06-eu-cbam/` | `cbam-lint` | `valid-cbam-ledger.csv` | `invalid-cbam-over50t-badcn.csv` (`CBAM-EORI-001`, `CBAM-CN-001`, `CBAM-DEF-001`, `CBAM-THR-002`) | [cbam.joinkeith.com](https://cbam.joinkeith.com/) |
| 7 | `07-us-nacha-ach/` | `nacha-lint` | `valid-nacha.ach` | `invalid-nacha-bad-aba-hash.ach` (`NACHA-ABA-001`, `NACHA-HASH-001`, `NACHA-BLK-001`) | [nacha.joinkeith.com](https://nacha.joinkeith.com/) |
| 8 | `08-us-iris-efw2/` | `iris-lint` | `valid-iris-1099.csv`, `valid-ssa.efw2` | `invalid-iris-fake-tin-obbba.csv`, `invalid-ssa-bad-len-totals.efw2` (`IRIS-TIN-002`, `IRIS-OBBBA-001`, `EFW2-LEN-001`, `EFW2-RT-002`) | [iris.joinkeith.com](https://iris.joinkeith.com/) |
