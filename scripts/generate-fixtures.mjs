#!/usr/bin/env node
/**
 * Deterministic generator for realistic binary & text test fixtures:
 * - Valid XRechnung 3.0.2 & ZUGFeRD 2.3 CII XML
 * - Malformed XML
 * - Windows-1252 & UTF-8+BOM DATEV EXTF v700/v13 files + corrupt EXTF
 * - Authentic PDF/A-3-like hybrid PDFs with FlateDecode page streams & FlateDecode embedded XML
 *   (both clean and BEC IBAN/Total-tampered variants)
 * - Clean QBO & Bank CSV fixtures for smoke checks
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { buildKositCompliantUblXml } from './verify-against-kosit.mjs';
import { computeQrrCheckDigit } from '../src/qrbill/rules-qrbill.mjs';

const FIX_DIR = path.resolve(new URL('../test/fixtures', import.meta.url).pathname);
fs.mkdirSync(FIX_DIR, { recursive: true });

export function buildValidXRechnungXml(overrides = {}) {
  const {
    specId = 'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0',
    businessProcess = 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0',
    invoiceId = 'INV-2026-0042',
    typeCode = '380',
    issueDate = '20261215',
    dueDate = '20261229',
    buyerRef = '04011000-1234512345-06',
    sellerVat = 'DE123456789',
    iban = 'DE89370400440532013000',
    lineTotal = '1000.00',
    taxBasis = '1000.00',
    taxTotal = '190.00',
    grandTotal = '1190.00',
    duePayable = '1190.00',
    currency = 'EUR',
    paymentTermDesc = '#SKONTO#TAGE=14#PROZENT=2.00#',
  } = overrides;

  const bpXml = businessProcess
    ? `    <ram:BusinessProcessSpecifiedDocumentContextParameter>
      <ram:ID>${businessProcess}</ram:ID>
    </ram:BusinessProcessSpecifiedDocumentContextParameter>\n`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"
  xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"
  xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext>
${bpXml}    <ram:GuidelineSpecifiedDocumentContextParameter>
      <ram:ID>${specId}</ram:ID>
    </ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>
    <ram:ID>${invoiceId}</ram:ID>
    <ram:TypeCode>${typeCode}</ram:TypeCode>
    <ram:IssueDateTime>
      <udt:DateTimeString format="102">${issueDate}</udt:DateTimeString>
    </ram:IssueDateTime>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument>
        <ram:LineID>1</ram:LineID>
      </ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct>
        <ram:Name>Cloud Automation Consulting</ram:Name>
      </ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement>
        <ram:NetPriceProductTradePrice>
          <ram:ChargeAmount>500.00</ram:ChargeAmount>
        </ram:NetPriceProductTradePrice>
      </ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery>
        <ram:BilledQuantity unitCode="HUR">2.00</ram:BilledQuantity>
      </ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>
        <ram:ApplicableTradeTax>
          <ram:TypeCode>VAT</ram:TypeCode>
          <ram:CategoryCode>S</ram:CategoryCode>
          <ram:RateApplicablePercent>19.00</ram:RateApplicablePercent>
        </ram:ApplicableTradeTax>
        <ram:SpecifiedTradeSettlementLineMonetarySummation>
          <ram:LineTotalAmount>${lineTotal}</ram:LineTotalAmount>
        </ram:SpecifiedTradeSettlementLineMonetarySummation>
      </ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>
    <ram:ApplicableHeaderTradeAgreement>
      <ram:BuyerReference>${buyerRef}</ram:BuyerReference>
      <ram:SellerTradeParty>
        <ram:Name>Nordlicht Software GmbH</ram:Name>
        <ram:DefinedTradeContact>
          <ram:PersonName>Max Mustermann</ram:PersonName>
          <ram:TelephoneUniversalCommunication>
            <ram:CompleteNumber>+49 30 1234567</ram:CompleteNumber>
          </ram:TelephoneUniversalCommunication>
          <ram:EmailURIUniversalCommunication>
            <ram:URIID>billing@nordlicht-example.de</ram:URIID>
          </ram:EmailURIUniversalCommunication>
        </ram:DefinedTradeContact>
        <ram:PostalTradeAddress>
          <ram:PostcodeCode>10115</ram:PostcodeCode>
          <ram:LineOne>Torstrasse 42</ram:LineOne>
          <ram:CityName>Berlin</ram:CityName>
          <ram:CountryID>DE</ram:CountryID>
        </ram:PostalTradeAddress>
        <ram:URIUniversalCommunication>
          <ram:URIID schemeID="EM">einvoice@nordlicht-example.de</ram:URIID>
        </ram:URIUniversalCommunication>
        <ram:SpecifiedTaxRegistration>
          <ram:ID schemeID="VA">${sellerVat}</ram:ID>
        </ram:SpecifiedTaxRegistration>
      </ram:SellerTradeParty>
      <ram:BuyerTradeParty>
        <ram:Name>Rheinwerk Industrie AG</ram:Name>
        <ram:PostalTradeAddress>
          <ram:PostcodeCode>50667</ram:PostcodeCode>
          <ram:LineOne>Domstrasse 10</ram:LineOne>
          <ram:CityName>Koeln</ram:CityName>
          <ram:CountryID>DE</ram:CountryID>
        </ram:PostalTradeAddress>
        <ram:URIUniversalCommunication>
          <ram:URIID schemeID="EM">ap@rheinwerk-example.de</ram:URIID>
        </ram:URIUniversalCommunication>
      </ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery />
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>${currency}</ram:InvoiceCurrencyCode>
      <ram:SpecifiedTradeSettlementPaymentMeans>
        <ram:TypeCode>58</ram:TypeCode>
        <ram:PayeePartyCreditorFinancialAccount>
          <ram:IBANID>${iban}</ram:IBANID>
        </ram:PayeePartyCreditorFinancialAccount>
      </ram:SpecifiedTradeSettlementPaymentMeans>
      <ram:ApplicableTradeTax>
        <ram:CalculatedAmount>${taxTotal}</ram:CalculatedAmount>
        <ram:TypeCode>VAT</ram:TypeCode>
        <ram:BasisAmount>${taxBasis}</ram:BasisAmount>
        <ram:CategoryCode>S</ram:CategoryCode>
        <ram:RateApplicablePercent>19.00</ram:RateApplicablePercent>
      </ram:ApplicableTradeTax>
      <ram:SpecifiedTradePaymentTerms>
        <ram:Description>${paymentTermDesc}</ram:Description>
        <ram:DueDateDateTime>
          <udt:DateTimeString format="102">${dueDate}</udt:DateTimeString>
        </ram:DueDateDateTime>
      </ram:SpecifiedTradePaymentTerms>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>${lineTotal}</ram:LineTotalAmount>
        <ram:TaxBasisTotalAmount>${taxBasis}</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="${currency}">${taxTotal}</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>${grandTotal}</ram:GrandTotalAmount>
        <ram:DuePayableAmount>${duePayable}</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>
`;
}

/**
 * Encode ASCII + common German umlauts (ÄÖÜäöüß€) to Windows-1252 Buffer.
 */
export function encodeWin1252(str) {
  const map = {
    'Ä': 0xc4, 'Ö': 0xd6, 'Ü': 0xdc,
    'ä': 0xe4, 'ö': 0xf6, 'ü': 0xfc,
    'ß': 0xdf, '€': 0x80,
  };
  const bytes = [];
  for (const ch of str) {
    if (map[ch] !== undefined) bytes.push(map[ch]);
    else bytes.push(ch.charCodeAt(0) & 0xff);
  }
  return Buffer.from(bytes);
}

export function buildDatevRow(overrides = {}) {
  const cols = new Array(118).fill('');
  cols[0] = overrides.umsatz ?? '1190,00';
  cols[1] = overrides.sh ?? '"S"';
  cols[2] = '"EUR"';
  cols[6] = overrides.konto ?? '10001';
  cols[7] = overrides.gegenkonto ?? '8400';
  cols[8] = overrides.bu ?? '"3"';
  cols[9] = overrides.belegdatum ?? '1512';
  cols[10] = overrides.belegfeld1 ?? '"INV-2026-0042"';
  cols[13] = overrides.buchungstext ?? '"Beratung München GmbH"';
  cols[117] = overrides.generalumkehr ?? '"0"';
  return cols.join(';');
}

export function buildValidDatevLines() {
  const header =
    '"EXTF";700;21;"Buchungsstapel";13;20261226220000000;;"RE";"";"";29098;55003;20260101;4;20261201;20261231;"Buchungsstapel 12/2026";"";1;0;0;"EUR";;"";;;"03";;;"";""';
  const titles = [
    'Umsatz (ohne Soll/Haben-Kz)',
    'Soll/Haben-Kennzeichen',
    'WKZ Umsatz',
    'Kurs',
    'Basis-Umsatz',
    'WKZ Basis-Umsatz',
    'Konto',
    'Gegenkonto (ohne BU-Schlüssel)',
    'BU-Schlüssel',
    'Belegdatum',
    'Belegfeld 1',
    'Belegfeld 2',
    'Skonto',
    'Buchungstext',
  ].join(';');
  const row1 = buildDatevRow();
  // Legitimate Generalumkehr reversal: same S/H ("S"), positive Umsatz, Col 118 = "1"
  const row2 = buildDatevRow({
    umsatz: '238,00',
    sh: '"S"',
    konto: '10002',
    gegenkonto: '8400',
    belegdatum: '1612',
    belegfeld1: '"INV-2026-0043"',
    buchungstext: '"Erstattung Größe 42"',
    generalumkehr: '"0"',
  });
  const row3 = buildDatevRow({
    umsatz: '238,00',
    sh: '"S"',
    konto: '10002',
    gegenkonto: '8400',
    belegdatum: '1612',
    belegfeld1: '"INV-2026-0043"',
    buchungstext: '"Storno Größe 42"',
    generalumkehr: '"1"',
  });
  return [header, titles, row1, row2, row3].join('\r\n') + '\r\n';
}

/**
 * Construct a minimal, structurally authentic PDF 1.7 document containing:
 * - A FlateDecode-compressed page content stream rendering the supplied visible text lines
 * - An optional FlateDecode-compressed embedded file stream (factur-x.xml)
 */
export function buildSyntheticHybridPdf({ visibleLines, embeddedXml = null, compress = true }) {
  const escapedContent = [
    'BT',
    '/F1 11 Tf',
    '50 760 Td',
    ...visibleLines.map((line, idx) => {
      const esc = line.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
      return idx === 0 ? `(${esc}) Tj` : `0 -16 Td (${esc}) Tj`;
    }),
    'ET',
  ].join('\n');

  const pageStreamBuf = compress
    ? zlib.deflateSync(Buffer.from(escapedContent, 'latin1'))
    : Buffer.from(escapedContent, 'latin1');

  const chunks = [Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  const pushObj = (id, dictBody, streamBuf = null) => {
    chunks.push(Buffer.from(`${id} 0 obj\n${dictBody}\n`, 'latin1'));
    if (streamBuf) {
      chunks.push(Buffer.from('stream\n', 'latin1'));
      chunks.push(streamBuf);
      chunks.push(Buffer.from('\nendstream\n', 'latin1'));
    }
    chunks.push(Buffer.from('endobj\n', 'latin1'));
  };

  pushObj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  pushObj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  pushObj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >>');
  pushObj(
    4,
    `<< /Length ${pageStreamBuf.length}${compress ? ' /Filter /FlateDecode' : ''} >>`,
    pageStreamBuf
  );

  if (embeddedXml !== null) {
    const xmlRaw = Buffer.from(embeddedXml, 'utf8');
    const xmlStream = compress ? zlib.deflateSync(xmlRaw) : xmlRaw;
    pushObj(
      5,
      `<< /Type /EmbeddedFile /Subtype /text#2Fxml /Length ${xmlStream.length}${compress ? ' /Filter /FlateDecode' : ''} >>`,
      xmlStream
    );
    pushObj(6, '<< /Type /Filespec /F (factur-x.xml) /EF << /F 5 0 R >> >>');
  }

  chunks.push(Buffer.from('trailer\n<< /Root 1 0 R >>\n%%EOF\n', 'latin1'));
  return Buffer.concat(chunks);
}

// Write fixtures when executed directly
if (import.meta.url === `file://${process.argv[1]}`) {
  // 1. Valid XRechnung 3.0.2
  const validXr = buildValidXRechnungXml();
  fs.writeFileSync(path.join(FIX_DIR, 'valid-xrechnung-302.xml'), validXr, 'utf8');

  // 2. Valid ZUGFeRD 2.3 (EN 16931 profile)
  const validZugferd = buildValidXRechnungXml({
    specId: 'urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended',
    invoiceId: 'ZF-2026-1001',
  });
  fs.writeFileSync(path.join(FIX_DIR, 'valid-zugferd-23.xml'), validZugferd, 'utf8');

  // 3. Malformed XML
  fs.writeFileSync(
    path.join(FIX_DIR, 'invalid-xrechnung-malformed.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<rsm:CrossIndustryInvoice>\n  <rsm:ExchangedDocument>\n    <ram:ID>BAD & UNESCAPED</ram:ID>\n  </rsm:WrongClosingTag>\n`,
    'utf8'
  );

  // 4. Valid Windows-1252 DATEV EXTF v700/v13
  fs.writeFileSync(path.join(FIX_DIR, 'valid-datev-extf.csv'), encodeWin1252(buildValidDatevLines()));

  // 5. Valid UTF-8 with BOM DATEV EXTF
  fs.writeFileSync(
    path.join(FIX_DIR, 'valid-datev-utf8-bom.csv'),
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(buildValidDatevLines(), 'utf8')])
  );

  // 6. Corrupt DATEV EXTF (UTF-8 no BOM, bare LF, negative Umsatz, bad Belegfeld 1, flipped Storno)
  const badDatev = [
    '"EXTF";700;21;"Buchungsstapel";13;20261226220000000;;"RE";"";"";29098;55003;20260101;4;20261201;20261231;"Buchungsstapel 12/2026";"";1;0;0;"EUR";;"";;;"03";;;"";""',
    'Umsatz (ohne Soll/Haben-Kz);Soll/Haben-Kennzeichen;WKZ Umsatz;Kurs;Basis-Umsatz;WKZ Basis-Umsatz;Konto;Gegenkonto (ohne BU-Schlüssel);BU-Schlüssel;Belegdatum;Belegfeld 1;Belegfeld 2;Skonto;Buchungstext',
    buildDatevRow({
      umsatz: '-119.00',
      sh: '"S"',
      bu: '"20"',
      belegdatum: '3102',
      belegfeld1: '"INV 2026.ÄÖÜ"',
      buchungstext: '"Umlaut ohne BOM München"',
      generalumkehr: '"0"',
    }),
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(FIX_DIR, 'invalid-datev-corrupt.csv'), Buffer.from(badDatev, 'utf8'));

  // 7. Clean hybrid ZUGFeRD PDF
  const cleanPdf = buildSyntheticHybridPdf({
    visibleLines: [
      'Nordlicht Software GmbH - Rechnung',
      'Rechnungsnummer: INV-2026-0042',
      'Datum: 15.12.2026',
      'Nettobetrag: 1.000,00 EUR',
      'USt 19%: 190,00 EUR',
      'Gesamtbetrag: 1.190,00 EUR',
      'Bitte ueberweisen Sie an IBAN: DE89 3704 0044 0532 0130 00',
    ],
    embeddedXml: validXr,
  });
  fs.writeFileSync(path.join(FIX_DIR, 'valid-zugferd-hybrid.pdf'), cleanPdf);

  // 8. Tampered BEC IBAN + Amount hybrid PDF
  const hijackedXml = buildValidXRechnungXml({
    iban: 'DE02120300000000202051',
    lineTotal: '2000.00',
    taxBasis: '2000.00',
    taxTotal: '380.00',
    grandTotal: '2380.00',
    duePayable: '2380.00',
  });
  const tamperedPdf = buildSyntheticHybridPdf({
    visibleLines: [
      'Nordlicht Software GmbH - Rechnung',
      'Rechnungsnummer: INV-2026-0042',
      'Gesamtbetrag: 1.190,00 EUR',
      'IBAN: DE89 3704 0044 0532 0130 00',
    ],
    embeddedXml: hijackedXml,
  });
  fs.writeFileSync(path.join(FIX_DIR, 'tampered-iban-zugferd.pdf'), tamperedPdf);

  // 9. Clean Chase QBO fixture
  const validQbo = [
    'OFXHEADER:100',
    'DATA:OFXSGML',
    'VERSION:102',
    'SECURITY:NONE',
    'ENCODING:USASCII',
    'CHARSET:1252',
    'COMPRESSION:NONE',
    'OLDFILEUID:NONE',
    'NEWFILEUID:NONE',
    '',
    '<OFX>',
    '<SIGNONMSGSRSV1>',
    '<SONRS>',
    '<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>',
    '<DTSERVER>20261226120000</DTSERVER>',
    '<LANGUAGE>ENG</LANGUAGE>',
    '<INTU.BID>2430</INTU.BID>',
    '</SONRS>',
    '</SIGNONMSGSRSV1>',
    '<BANKMSGSRSV1>',
    '<STMTTRNRS>',
    '<TRNUID>1</TRNUID>',
    '<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>',
    '<STMTRS>',
    '<CURDEF>USD</CURDEF>',
    '<BANKACCTFROM><BANKID>021000021</BANKID><ACCTID>987654321</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM>',
    '<BANKTRANLIST>',
    '<DTSTART>20261201</DTSTART>',
    '<DTEND>20261231</DTEND>',
    '<STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20261205</DTPOSTED><TRNAMT>1500.00</TRNAMT><FITID>2026120501</FITID><NAME>STRIPE PAYOUT</NAME><MEMO>Weekly Settlement</MEMO></STMTTRN>',
    '<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261210</DTPOSTED><TRNAMT>-245.50</TRNAMT><FITID>2026121001</FITID><NAME>AT&amp;T BUSINESS</NAME><MEMO>Fiber Internet</MEMO></STMTTRN>',
    '</BANKTRANLIST>',
    '<LEDGERBAL><BALAMT>2254.50</BALAMT><DTASOF>20261231</DTASOF></LEDGERBAL>',
    '</STMTRS>',
    '</STMTTRNRS>',
    '</BANKMSGSRSV1>',
    '</OFX>',
    '',
  ].join('\r\n');
  fs.writeFileSync(path.join(FIX_DIR, 'valid-chase.qbo'), validQbo, 'utf8');

  // 10. Clean Bank CSV fixture
  const validBankCsv = [
    'Date,Description,Amount,Balance',
    '2026-12-01,Opening Transfer,1000.00,1000.00',
    '2026-12-05,Stripe Payout,1500.00,2500.00',
    '2026-12-10,Cloud Hosting,-245.50,2254.50',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(FIX_DIR, 'valid-bank.csv'), validBankCsv, 'utf8');

  // 11. Valid XRechnung 3.0.2 UBL 2.1 Invoice & CreditNote + Belgium Peppol BIS 3.0 UBL
  fs.writeFileSync(
    path.join(FIX_DIR, 'valid-xrechnung-302-ubl.xml'),
    buildKositCompliantUblXml({ documentType: 'Invoice' }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(FIX_DIR, 'valid-peppol-be-ubl.xml'),
    buildKositCompliantUblXml({
      customizationId: 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0',
      profileId: 'urn:fdc:peppol.eu:2017:poacc:billing:01:1.0',
      id: 'BE-2026-00088',
      buyerRef: 'PO-BRU-2026-01',
      sellerEndpointScheme: '0208',
      sellerEndpoint: '0123456789',
      buyerEndpointScheme: '9925',
      buyerEndpoint: 'BE0876543210',
      sellerVat: 'BE0123456789',
      sellerCountry: 'BE',
      buyerCountry: 'BE',
      iban: 'BE68539007547034',
      lineTotal: '2000.00',
      taxExcl: '2000.00',
      taxAmount: '420.00',
      taxIncl: '2420.00',
      payable: '2420.00',
      vatRate: '21.00',
      includeContact: false,
    }).replace('<cbc:PriceAmount currencyID="EUR">500.00</cbc:PriceAmount>', '<cbc:PriceAmount currencyID="EUR">1000.00</cbc:PriceAmount>'),
    'utf8'
  );

  // 12. Valid ISO 20022 camt.053.001.08 Bank Statement XML
  const validCamt053 = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08">
  <BkToCstmrStmt>
    <GrpHdr>
      <MsgId>MSG-2026-12-26-001</MsgId>
      <CreDtTm>2026-12-26T18:00:00Z</CreDtTm>
    </GrpHdr>
    <Stmt>
      <Id>STMT-2026-12</Id>
      <CreDtTm>2026-12-26T18:00:00Z</CreDtTm>
      <Acct>
        <Id>
          <IBAN>DE89370400440532013000</IBAN>
        </Id>
        <Ccy>EUR</Ccy>
      </Acct>
      <Bal>
        <Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp>
        <Amt Ccy="EUR">1000.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt><Dt>2026-12-01</Dt></Dt>
      </Bal>
      <Bal>
        <Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp>
        <Amt Ccy="EUR">2254.50</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Dt><Dt>2026-12-26</Dt></Dt>
      </Bal>
      <Ntry>
        <NtryRef>REF-001</NtryRef>
        <Amt Ccy="EUR">1500.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><Dt>2026-12-05</Dt></BookgDt>
        <ValDt><Dt>2026-12-05</Dt></ValDt>
        <AcctSvcrRef>BANK-20261205-001</AcctSvcrRef>
        <NtryDtls>
          <TxDtls>
            <RltdPties><Dbtr><Pty><Nm>Rheinwerk Industrie AG</Nm></Pty></Dbtr></RltdPties>
            <RmtInf><Ustrd>Invoice RE-2026-00101</Ustrd></RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
      <Ntry>
        <NtryRef>REF-002</NtryRef>
        <Amt Ccy="EUR">245.50</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><Dt>2026-12-10</Dt></BookgDt>
        <ValDt><Dt>2026-12-10</Dt></ValDt>
        <AcctSvcrRef>BANK-20261210-002</AcctSvcrRef>
        <NtryDtls>
          <TxDtls>
            <RltdPties><Cdtr><Pty><Nm>Cloud Hosting GmbH</Nm></Pty></Cdtr></RltdPties>
            <RmtInf><Ustrd>Monthly Infrastructure</Ustrd></RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>
`;
  fs.writeFileSync(path.join(FIX_DIR, 'valid-camt053-v08.xml'), validCamt053, 'utf8');

  // 13. Valid French DGFiP 18-column FEC (Tab-separated UTF-8)
  const validFec = [
    [
      'JournalCode', 'JournalLib', 'EcritureNum', 'EcritureDate', 'CompteNum', 'CompteLib',
      'CompAuxNum', 'CompAuxLib', 'PieceRef', 'PieceDate', 'EcritureLib', 'Debit', 'Credit',
      'EcritureLet', 'DateLet', 'ValidDate', 'Montantdevise', 'Idevise',
    ].join('\t'),
    ['VT', 'Ventes', '000001', '20261201', '411000', 'Clients', 'CL01', 'Dupont SA', 'FA-2026-001', '20261201', 'Facture conseil', '1200,00', '0,00', 'AA', '20261210', '20261201', '', ''].join('\t'),
    ['VT', 'Ventes', '000001', '20261201', '706000', 'Prestations de services', '', '', 'FA-2026-001', '20261201', 'Facture conseil', '0,00', '1000,00', '', '', '20261201', '', ''].join('\t'),
    ['VT', 'Ventes', '000001', '20261201', '445710', 'TVA collectée', '', '', 'FA-2026-001', '20261201', 'TVA 20%', '0,00', '200,00', '', '', '20261201', '', ''].join('\t'),
    ['BQ', 'Banque', '000002', '20261210', '512000', 'Banque principale', '', '', 'VIR-2026-001', '20261210', 'Règlement Dupont SA', '1200,00', '0,00', '', '', '20261210', '', ''].join('\t'),
    ['BQ', 'Banque', '000002', '20261210', '411000', 'Clients', 'CL01', 'Dupont SA', 'VIR-2026-001', '20261210', 'Règlement Dupont SA', '0,00', '1200,00', 'AA', '20261210', '20261210', '', ''].join('\t'),
  ].join('\r\n') + '\r\n';
  fs.writeFileSync(path.join(FIX_DIR, 'valid-dgfip-fec.txt'), validFec, 'utf8');

  // 14. Valid Swiss SIX SPS v2.4 QR-bill (SPC 0200, Type S structured address, QR-IBAN + 27-digit QRR)
  const qrrBody26 = '21000000000313947143000901';
  const qrr27 = qrrBody26 + computeQrrCheckDigit(qrrBody26);
  const validQrBill = [
    'SPC',
    '0200',
    '1',
    'CH4431999123000889012',
    'S',
    'Helvetia Precision AG',
    'Bahnhofstrasse',
    '42',
    '8001',
    'Zürich',
    'CH',
    '', '', '', '', '', '', '',
    '1949.75',
    'CHF',
    'S',
    'Alpen Logistics GmbH',
    'Marktgasse',
    '15',
    '3011',
    'Bern',
    'CH',
    'QRR',
    qrr27,
    'Invoice INV-2026-042',
    'EPD',
  ].join('\r\n') + '\r\n';
  fs.writeFileSync(path.join(FIX_DIR, 'valid-swiss-qrbill.spc'), validQrBill, 'utf8');

  // 15. Valid EU CBAM (EU) 2025/2083 import ledger CSV (under 50t threshold, verified actual emissions)
  const validCbamCsv = [
    'cn_code,import_date,origin_country,net_mass_tonnes,emissions_basis,actual_see,verifier_accreditation,declarant_eori',
    '72081000,2026-03-15,TR,18.5000,actual,1.85,DAkkS-CBAM-2026-01,DE123456789012345',
    '76011000,2026-05-20,CN,12.2500,actual,6.40,DAkkS-CBAM-2026-01,DE123456789012345',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(FIX_DIR, 'valid-cbam-ledger.csv'), validCbamCsv, 'utf8');

  // 16. Valid 94-char fixed-width US NACHA ACH file (Blocking Factor 10 padded, PPD PAYROLL)
  const padR = (s, n) => String(s).slice(0, n).padEnd(n, ' ');
  const padL0 = (s, n) => String(s).slice(-n).padStart(n, '0');
  const rec1 =
    '101 02100002112345678902612261200A094101' +
    padR('FIRST NATIONAL BANK', 23) +
    padR('ACME CORP', 23) +
    padR('', 8);
  const rec5 =
    '5220' +
    padR('ACME CORP', 16) +
    padR('', 20) +
    '1234567890' +
    'PPD' +
    padR('PAYROLL', 10) +
    padR('DEC26', 6) +
    '261228' +
    '   ' +
    '1' +
    '02100002' +
    '0000001';
  const rec6 =
    '622' +
    '02100002' +
    '1' +
    padR('987654321', 17) +
    padL0('250000', 10) +
    padR('EMP001', 15) +
    padR('JANE DOE', 22) +
    '  ' +
    '0' +
    '021000020000001';
  const rec8 =
    '8220' +
    padL0('1', 6) +
    padL0('2100002', 10) +
    padL0('0', 12) +
    padL0('250000', 12) +
    '1234567890' +
    padR('', 19) +
    padR('', 6) +
    '02100002' +
    '0000001';
  const rec9 =
    '9' +
    padL0('1', 6) +
    padL0('1', 6) +
    padL0('1', 8) +
    padL0('2100002', 10) +
    padL0('0', 12) +
    padL0('250000', 12) +
    padR('', 39);
  const nachaLines = [rec1, rec5, rec6, rec8, rec9, ...Array.from({ length: 5 }, () => '9'.repeat(94))];
  fs.writeFileSync(path.join(FIX_DIR, 'valid-nacha.ach'), nachaLines.join('\r\n') + '\r\n', 'ascii');

  // 17. Valid US IRS IRIS 1099-NEC CSV (TY2026 OBBBA >= $2,000)
  const validIris1099 = [
    'form_type,tax_year,payer_tin,payer_name,recipient_tin,recipient_tin_type,recipient_name,recipient_state,recipient_zip,amount,federal_tax_withheld',
    '1099-NEC,2026,47-2938471,Acme Software LLC,234-56-7890,SSN,Jordan Taylor,CA,94107,3500.00,0.00',
    '1099-MISC,2026,47-2938471,Acme Software LLC,45-6789012,EIN,Northstar Studio Inc,NY,10001,4200.00,0.00',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(FIX_DIR, 'valid-iris-1099.csv'), validIris1099, 'utf8');

  // 18. Valid US SSA EFW2 512-char fixed-width W-2 file (RA / RE / RW / RT / RF)
  const build512 = (prefix, patches) => {
    const chars = padR(prefix, 512).split('');
    for (const [pos1, val] of patches) {
      for (let i = 0; i < val.length; i++) chars[pos1 - 1 + i] = val[i];
    }
    return chars.join('');
  };
  const ra = build512('RA', [[3, '472938471'], [38, padR('ACME PAYROLL INC', 57)]]);
  const re = build512('RE', [[3, '2026'], [8, '472938471'], [40, padR('ACME SOFTWARE LLC', 57)]]);
  const rw = build512('RW', [
    [3, '234567890'],
    [12, padR('JORDAN', 15)],
    [42, padR('TAYLOR', 20)],
    [188, padL0('8000000', 11)], // Box 1: $80,000.00
    [199, padL0('1200000', 11)], // Box 2: $12,000.00
    [210, padL0('8000000', 11)], // Box 3: $80,000.00
    [221, padL0('496000', 11)],  // Box 4: $4,960.00 (6.2%)
    [232, padL0('8000000', 11)], // Box 5: $80,000.00
    [243, padL0('116000', 11)],  // Box 6: $1,160.00 (1.45%)
    [254, padL0('0', 11)],       // Box 7: $0.00
  ]);
  const rt = build512('RT', [
    [3, padL0('1', 7)],
    [10, padL0('8000000', 15)],
    [25, padL0('1200000', 15)],
    [40, padL0('8000000', 15)],
    [55, padL0('496000', 15)],
    [70, padL0('8000000', 15)],
    [85, padL0('116000', 15)],
  ]);
  const rf = build512('RF', [[8, padL0('1', 9)]]);
  fs.writeFileSync(path.join(FIX_DIR, 'valid-ssa.efw2'), [ra, re, rw, rt, rf].join('\r\n') + '\r\n', 'ascii');

  console.log(`Generated fixtures in ${FIX_DIR}`);
}
