/**
 * Public programmatic entry point for einvoice-ci-kit v1.4.0 (8-in-1 EU & US Compliance Suite).
 */

export {
  KOSIT_ALLOWED_EXTENSIONS,
  detectXmlSyntax,
  detectKositMode,
  lintEinvoiceXml,
  lintKositFile,
  lintKositFiles,
  lintCiiXml,
  lintUblXml,
  lintDatevExtf,
  lintPdfTamper,
} from './kosit/engine.mjs';

export {
  lintBuffer as lintCamt053Buffer,
  lintFile as lintCamt053File,
  lintFiles as lintCamt053Files,
  lintCamt053Xml,
  formatSummaryCsv as formatCamt053SummaryCsv,
  formatReport as formatCamt053Report,
} from './camt/engine.mjs';

export {
  lintBuffer as lintFecBufferWithMeta,
  lintFile as lintFecFile,
  lintFiles as lintFecFiles,
  lintFecBuffer,
  formatReport as formatFecReport,
  FEC_REQUIRED_COLUMNS,
} from './fec/engine.mjs';

export {
  lintBuffer as lintQrBillBuffer,
  lintFile as lintQrBillFile,
  lintFiles as lintQrBillFiles,
  lintQrBill,
  lintSpcPayload,
  lintJsonQrBill,
  validateQrrMod10,
  computeQrrCheckDigit,
  validateIso11649Rf,
  computeRfCheckDigits,
  classifySwissIban,
  formatReport as formatQrBillReport,
} from './qrbill/engine.mjs';

export {
  lintBuffer as lintCbamBufferWithMeta,
  lintFile as lintCbamFile,
  lintFiles as lintCbamFiles,
  lintCbamBuffer,
  classifyCbamCn,
  normalizeCnCode,
  isValidEuEori,
  getDefaultMarkupPercent,
  formatReport as formatCbamReport,
} from './cbam/engine.mjs';

export {
  lintBuffer as lintNachaBufferWithMeta,
  lintFile as lintNachaFile,
  lintFiles as lintNachaFiles,
  lintNachaBuffer,
  validateAbaRouting,
  computeAbaCheckDigit,
  formatReport as formatNachaReport,
} from './nacha/engine.mjs';

export {
  lintBuffer as lintIrisBufferWithMeta,
  lintFile as lintIrisFile,
  lintFiles as lintIrisFiles,
  lintIris1099Csv,
  lintEfw2,
  validateTin,
  detectIrisMode,
  formatReport as formatIrisReport,
} from './iris/engine.mjs';

export {
  detectFileFormat as detectQboFormat,
  lintBuffer as lintQboBufferWithPreview,
  lintFile as lintQboFile,
  lintFiles as lintQboFiles,
  lintQboBuffer,
  lintBankCsvBuffer,
  buildQboFixPreview,
  buildCsvFixPreview,
  formatReport as formatQboReport,
} from './qbo/engine.mjs';

export {
  formatText,
  formatJson,
  formatSarif,
  formatMarkdown,
  formatHtml,
  summarizeResults,
} from './shared/formatters.mjs';
