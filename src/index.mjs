/**
 * Public programmatic entry point for einvoice-ci-kit v1.1.0.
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
  lintBuffer as lintCamt053Buffer,
  lintFile as lintCamt053File,
  lintFiles as lintCamt053Files,
  lintCamt053Xml,
  formatSummaryCsv as formatCamt053SummaryCsv,
  formatReport as formatCamt053Report,
} from './camt/engine.mjs';

export {
  formatText,
  formatJson,
  formatSarif,
  formatMarkdown,
  summarizeResults,
} from './shared/formatters.mjs';
