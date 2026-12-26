import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lintDatevExtf } from '../src/kosit/rules-datev.mjs';
import { encodeWin1252, buildValidDatevLines, buildDatevRow } from '../scripts/generate-fixtures.mjs';

const VALID_HEADER =
  '"EXTF";700;21;"Buchungsstapel";13;20261226220000000;;"RE";"";"";29098;55003;20260101;4;20261201;20261231;"Buchungsstapel 12/2026";"";1;0;0;"EUR";;"";;;"03";;;"";""';
const VALID_TITLES =
  'Umsatz (ohne Soll/Haben-Kz);Soll/Haben-Kennzeichen;WKZ Umsatz;Kurs;Basis-Umsatz;WKZ Basis-Umsatz;Konto;Gegenkonto (ohne BU-Schlüssel);BU-Schlüssel;Belegdatum;Belegfeld 1;Belegfeld 2;Skonto;Buchungstext';

function makeDatevBuf(rows, { header = VALID_HEADER, eol = '\r\n', utf8Bom = false, rawUtf8 = false } = {}) {
  const text = [header, VALID_TITLES, ...rows].join(eol) + eol;
  if (utf8Bom) {
    return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]);
  }
  if (rawUtf8) {
    return Buffer.from(text, 'utf8');
  }
  return encodeWin1252(text);
}

describe('kosit-zugferd-lint: DATEV EXTF v700/v13 Buchungsstapel Rules', () => {
  it('01. passes valid Windows-1252 EXTF v700/v13 with German umlauts & legal Generalumkehr', () => {
    const res = lintDatevExtf(encodeWin1252(buildValidDatevLines()));
    assert.equal(res.findings.length, 0, JSON.stringify(res.findings, null, 2));
    assert.equal(res.meta.encoding, 'windows-1252');
    assert.equal(res.meta.rowCount, 3);
    assert.equal(res.meta.stornoCount, 1);
  });

  it('02. passes valid UTF-8 with BOM (EF BB BF) EXTF file', () => {
    const buf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(buildValidDatevLines(), 'utf8')]);
    const res = lintDatevExtf(buf);
    assert.equal(res.findings.length, 0, JSON.stringify(res.findings, null, 2));
    assert.equal(res.meta.encoding, 'utf-8-bom');
  });

  it('03. rejects BOM-less UTF-8 with German umlauts (DATEV-ENC-001)', () => {
    const buf = makeDatevBuf([buildDatevRow({ buchungstext: '"Bäckerei Müller"' })], { rawUtf8: true });
    const res = lintDatevExtf(buf);
    assert.ok(res.findings.some((f) => f.ruleId === 'DATEV-ENC-001' && f.severity === 'error'));
  });

  it('04. rejects bare LF line endings instead of mandatory CRLF (DATEV-EOL-001)', () => {
    const buf = makeDatevBuf([buildDatevRow()], { eol: '\n' });
    const res = lintDatevExtf(buf);
    assert.ok(res.findings.some((f) => f.ruleId === 'DATEV-EOL-001' && f.severity === 'error'));
  });

  it('05. rejects EXTF header with wrong column count (30 instead of 31)', () => {
    const shortHeader = VALID_HEADER.replace(/;""$/, '');
    const buf = makeDatevBuf([buildDatevRow()], { header: shortHeader });
    const res = lintDatevExtf(buf);
    assert.ok(res.findings.some((f) => f.ruleId === 'DATEV-HDR-001' && f.message.includes('30')));
  });

  it('06. rejects wrong Versionsnummer or Datenkategorie in Header', () => {
    const badHeader = VALID_HEADER.replace(';700;21;', ';510;16;');
    const buf = makeDatevBuf([buildDatevRow()], { header: badHeader });
    assert.ok(resHasRule(res => res, lintDatevExtf(buf), 'DATEV-HDR-003'));
    assert.ok(resHasRule(res => res, lintDatevExtf(buf), 'DATEV-HDR-004'));
  });

  it('07. warns on legacy Formatversion 12 and errors on Formatversion 9', () => {
    const v12 = lintDatevExtf(makeDatevBuf([buildDatevRow()], { header: VALID_HEADER.replace(';"Buchungsstapel";13;', ';"Buchungsstapel";12;') }));
    assert.ok(v12.findings.some((f) => f.ruleId === 'DATEV-HDR-006' && f.severity === 'warning'));
    const v9 = lintDatevExtf(makeDatevBuf([buildDatevRow()], { header: VALID_HEADER.replace(';"Buchungsstapel";13;', ';"Buchungsstapel";9;') }));
    assert.ok(v9.findings.some((f) => f.ruleId === 'DATEV-HDR-006' && f.severity === 'error'));
  });

  it('08. rejects negative Umsatz (-119,00), zero Umsatz (0,00), and dot decimal (119.00)', () => {
    const buf = makeDatevBuf([
      buildDatevRow({ umsatz: '-119,00' }),
      buildDatevRow({ umsatz: '0,00' }),
      buildDatevRow({ umsatz: '119.00' }),
      buildDatevRow({ umsatz: '1.190,00' }),
    ]);
    const res = lintDatevExtf(buf);
    const amtErrs = res.findings.filter((f) => f.ruleId === 'DATEV-ROW-001');
    assert.equal(amtErrs.length, 4);
    assert.ok(amtErrs[0].message.includes('NEVER be negative'));
    assert.ok(amtErrs[1].message.includes('must not be zero'));
  });

  it('09. rejects invalid Konto length vs Header Sachkontenlänge (4 -> allows 4 or 5, rejects 6)', () => {
    const buf = makeDatevBuf([buildDatevRow({ konto: '123456' })]);
    const res = lintDatevExtf(buf);
    assert.ok(res.findings.some((f) => f.ruleId === 'DATEV-ROW-003' && f.message.includes('6 digits')));
  });

  it('10. rejects invalid 4-digit DDMM Belegdatum (e.g. 20261215 or 3102)', () => {
    const buf = makeDatevBuf([
      buildDatevRow({ belegdatum: '20261215' }),
      buildDatevRow({ belegdatum: '3102' }),
    ]);
    const res = lintDatevExtf(buf);
    assert.equal(res.findings.filter((f) => f.ruleId === 'DATEV-ROW-004').length, 2);
  });

  it('11. rejects illegal characters (spaces, umlauts, dots) and >36 chars in Belegfeld 1', () => {
    const buf = makeDatevBuf([
      buildDatevRow({ belegfeld1: '"INV 2026.01"' }),
      buildDatevRow({ belegfeld1: '"RE-MÜNCHEN-1"' }),
      buildDatevRow({ belegfeld1: `"${'A'.repeat(37)}"` }),
    ]);
    const res = lintDatevExtf(buf);
    assert.equal(res.findings.filter((f) => f.ruleId === 'DATEV-ROW-005').length, 3);
  });

  it('12. rejects Buchungstext exceeding 60 characters (DATEV-ROW-006)', () => {
    const buf = makeDatevBuf([buildDatevRow({ buchungstext: `"${'X'.repeat(61)}"` })]);
    const res = lintDatevExtf(buf);
    assert.ok(res.findings.some((f) => f.ruleId === 'DATEV-ROW-006' && f.severity === 'error'));
  });

  it('13. catches Generalumkehr (Col 118="1") that illegally flipped S/H side against original', () => {
    const orig = buildDatevRow({
      umsatz: '500,00',
      sh: '"S"',
      konto: '10005',
      gegenkonto: '8400',
      belegdatum: '2012',
      belegfeld1: '"INV-9001"',
      generalumkehr: '"0"',
    });
    const flippedStorno = buildDatevRow({
      umsatz: '500,00',
      sh: '"H"', // WRONG: Generalumkehr must keep "S"
      konto: '10005',
      gegenkonto: '8400',
      belegdatum: '2012',
      belegfeld1: '"INV-9001"',
      generalumkehr: '"1"',
    });
    const res = lintDatevExtf(makeDatevBuf([orig, flippedStorno]));
    assert.ok(res.findings.some((f) => f.ruleId === 'DATEV-STORNO-001' && f.severity === 'error'));
  });

  it('14. warns on deprecated BU-Schlüssel "20" (#REW92185)', () => {
    const res = lintDatevExtf(makeDatevBuf([buildDatevRow({ bu: '"20"' })]));
    assert.ok(res.findings.some((f) => f.ruleId === 'DATEV-STORNO-002' && f.severity === 'warning'));
  });

  it('15. rejects UTF-16 BOM files cleanly without crashing', () => {
    const utf16 = Buffer.from([0xff, 0xfe, 0x22, 0x00, 0x45, 0x00]);
    const res = lintDatevExtf(utf16);
    assert.ok(res.findings.some((f) => f.ruleId === 'DATEV-ENC-002' && f.severity === 'error'));
  });

  it('16. emits note when Festschreibung (Col 21) is set to 1 (locks batch on import)', () => {
    const lockedHdr = VALID_HEADER.replace(';1;0;0;"EUR";', ';1;0;1;"EUR";');
    const res = lintDatevExtf(makeDatevBuf([buildDatevRow()], { header: lockedHdr }));
    assert.ok(res.findings.some((f) => f.ruleId === 'DATEV-HDR-016' && f.severity === 'note'));
    assert.equal(res.findings.filter((f) => f.severity === 'error').length, 0);
  });
});

function resHasRule(fn, res, ruleId) {
  return fn(res).findings.some((f) => f.ruleId === ruleId);
}
