/**
 * Public programmatic entry point for einvoice-ci-kit.
 */

export {
  KOSIT_ALLOWED_EXTENSIONS,
  detectKositMode,
  lintKositFile,
  lintKositFiles,
  lintCiiXml,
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
  formatText,
  formatJson,
  formatSarif,
  formatMarkdown,
  summarizeResults,
} from './shared/formatters.mjs';
