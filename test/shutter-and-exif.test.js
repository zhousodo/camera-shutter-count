import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  SONY_DEC,
  SONY_ENC,
  decipherSony,
  encipherSony,
  inspectExif,
  parseShutterCount,
  stripJpegPrivacy,
} from '../src/index.js';

import {
  buildCanonCr3,
  buildFujiMakerNote,
  buildNikonLegacyMakerNote,
  buildNikonType3MakerNote,
  buildOlympusMakerNote,
  buildPentaxMakerNote,
  buildPrivacyTestJpeg,
  buildRafFromJpeg,
  buildSimpleTiff,
  wrapJpegWithTiff,
  writeAscii,
  writeU32,
} from './fixtures.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '..', 'bin', 'camera-shutter-count.mjs');

test('1. Sony cipher LUT is an exact bijection across all 256 byte values', () => {
  for (let b = 0; b < 256; b++) {
    assert.equal(SONY_DEC[SONY_ENC[b]], b);
    assert.equal(SONY_ENC[SONY_DEC[b]], b);
  }
  const sample = new Uint8Array([0, 1, 42, 127, 248, 249, 250, 255]);
  assert.deepEqual(decipherSony(encipherSony(sample)), sample);
});

test('2. Sony Tag9050c (ILCE-7M4) recovers mechanical count 14285, total 18900, and EFCS flag', () => {
  const plain = new Uint8Array(0x200);
  writeU32(plain, 0x003A, 14285, true);
  writeU32(plain, 0x0050, 18900, true);
  const tiff = buildSimpleTiff({
    make: 'SONY',
    model: 'ILCE-7M4',
    lens: 'FE 35mm F1.4 GM',
    sonyTag9050: encipherSony(plain),
    sonyEfcs: true,
  });
  const res = parseShutterCount(wrapJpegWithTiff(tiff), 'DSC01428.JPG');
  assert.equal(res.status, 'ok');
  assert.equal(res.brand, 'Sony');
  assert.equal(res.count, 14285);
  assert.equal(res.totalImageCount, 18900);
  assert.equal(res.efcs, true);
  assert.match(res.tagSource, /Tag9050c/);
});

test('3. Sony Tag9050d (ILCE-7CM2 ARW) and Tag9050b (ILCE-7M3) and Tag9050a (ILCE-6000)', () => {
  const plainD = new Uint8Array(0x100);
  writeU32(plainD, 0x000A, 6320, true);
  const arw = buildSimpleTiff({ make: 'SONY', model: 'ILCE-7CM2', sonyTag9050: encipherSony(plainD) });
  const resD = parseShutterCount(arw, 'DSC06320.ARW');
  assert.equal(resD.status, 'ok');
  assert.equal(resD.container, 'ARW');
  assert.equal(resD.count, 6320);

  const plainB = new Uint8Array(0x200);
  writeU32(plainB, 0x003A, 12400, true);
  writeU32(plainB, 0x019F, 19850, true);
  const resB = parseShutterCount(wrapJpegWithTiff(buildSimpleTiff({ make: 'SONY', model: 'ILCE-7M3', sonyTag9050: encipherSony(plainB) })), 'DSC.JPG');
  assert.equal(resB.status, 'ok');
  assert.equal(resB.count, 12400);
  assert.equal(resB.totalImageCount, 19850);

  const plainA = new Uint8Array(0x100);
  writeU32(plainA, 0x0032, 31050, true);
  const resA = parseShutterCount(wrapJpegWithTiff(buildSimpleTiff({ make: 'SONY', model: 'ILCE-6000', sonyTag9050: encipherSony(plainA) })), 'A6000.JPG');
  assert.equal(resA.status, 'ok');
  assert.equal(resA.count, 31050);
  assert.match(resA.tagSource, /Tag9050a/);
});

test('4. Nikon Type 3 MakerNote Tag 0x00A7 (NEF), Z9 shutterless sentinel, and legacy 0x00A5+0x00A6', () => {
  const nef = buildSimpleTiff({ make: 'NIKON CORPORATION', model: 'NIKON Z 6_2', makerNote: buildNikonType3MakerNote(28940) });
  const nefRes = parseShutterCount(nef, 'DSC_2894.NEF');
  assert.equal(nefRes.status, 'ok');
  assert.equal(nefRes.brand, 'Nikon');
  assert.equal(nefRes.container, 'NEF');
  assert.equal(nefRes.count, 28940);

  const z9 = wrapJpegWithTiff(buildSimpleTiff({ make: 'NIKON CORPORATION', model: 'NIKON Z 9', makerNote: buildNikonType3MakerNote(4294965247) }));
  const z9Res = parseShutterCount(z9, 'Z9_0001.JPG');
  assert.equal(z9Res.status, 'nikon_shutterless');
  assert.equal(z9Res.count, null);

  const d200 = wrapJpegWithTiff(buildSimpleTiff({ make: 'NIKON CORPORATION', model: 'NIKON D200', makerNote: buildNikonLegacyMakerNote(4100, 900) }));
  const d200Res = parseShutterCount(d200, 'D200.JPG');
  assert.equal(d200Res.status, 'ok');
  assert.equal(d200Res.count, 5000);
});

test('5. Fujifilm MakerNote Tag 0x1438 decodes 7612 in both JPEG and RAF container', () => {
  const tiff = buildSimpleTiff({ make: 'FUJIFILM', model: 'X-T5', makerNote: buildFujiMakerNote(7612, true) });
  const jpg = wrapJpegWithTiff(tiff);
  const jpgRes = parseShutterCount(jpg, 'DSCF7612.JPG');
  assert.equal(jpgRes.status, 'ok');
  assert.equal(jpgRes.brand, 'FUJIFILM');
  assert.equal(jpgRes.count, 7612);

  const raf = buildRafFromJpeg(jpg);
  const rafRes = parseShutterCount(raf, 'DSCF7612.RAF');
  assert.equal(rafRes.status, 'ok');
  assert.equal(rafRes.container, 'RAF');
  assert.equal(rafRes.count, 7612);
});

test('6. Pentax CryptShutterCount (0x005D) decodes 18422 & Ricoh GR reports honest boundary', () => {
  const tiff = buildSimpleTiff({ make: 'RICOH IMAGING COMPANY, LTD.', model: 'PENTAX K-3 Mark III', makerNote: buildPentaxMakerNote(18422) });
  const res = parseShutterCount(wrapJpegWithTiff(tiff), 'IMGP1842.JPG');
  assert.equal(res.status, 'ok');
  assert.equal(res.brand, 'Pentax');
  assert.equal(res.count, 18422);
  assert.match(res.tagSource, /CryptShutterCount/);

  const gr = wrapJpegWithTiff(buildSimpleTiff({ make: 'RICOH IMAGING COMPANY, LTD.', model: 'RICOH GR IIIx' }));
  const grRes = parseShutterCount(gr, 'R0001234.JPG');
  assert.equal(grRes.status, 'unsupported_ricoh_gr');
  assert.equal(grRes.count, null);
});

test('7. Olympus / OM System ORF parses Equipment SubIFD (0x2010) and reports honest service-menu boundary', () => {
  const orf = buildSimpleTiff({
    make: 'OM Digital Solutions',
    model: 'OM-1',
    magic: 0x4F52, // Olympus ORF TIFF magic
    makerNote: buildOlympusMakerNote({ serial: 'BH4209876', lens: 'M.Zuiko Digital ED 12-40mm F2.8 PRO' }),
  });
  const res = parseShutterCount(orf, 'P1010001.ORF');
  assert.equal(res.container, 'ORF');
  assert.equal(res.brand, 'OM System / Olympus');
  assert.equal(res.status, 'unsupported_olympus_service_menu');
  assert.equal(res.count, null);
  assert.equal(res.olympusEquipment.equipmentSerial, 'BH4209876');
  assert.equal(res.lens, 'M.Zuiko Digital ED 12-40mm F2.8 PRO');
  assert.match(res.note, /service menu/i);
});

test('8. Canon EOS R6 II (JPEG & ISO BMFF CR3) reports honest USB/PTP boundary', () => {
  const jpg = wrapJpegWithTiff(buildSimpleTiff({ make: 'Canon', model: 'Canon EOS R6m2' }));
  const res = parseShutterCount(jpg, 'IMG_0001.JPG');
  assert.equal(res.status, 'unsupported_canon_usb_required');
  assert.equal(res.brand, 'Canon');
  assert.equal(res.count, null);

  const cr3 = buildCanonCr3('Canon EOS R6m2');
  const cr3Res = parseShutterCount(cr3, 'IMG_0001.CR3');
  assert.equal(cr3Res.status, 'unsupported_canon_usb_required');
  assert.equal(cr3Res.container, 'CR3');
  assert.equal(cr3Res.model, 'Canon EOS R6m2');
  assert.equal(cr3Res.count, null);
});

test('9. Lossless JPEG privacy stripper removes EXIF GPS, XMP GPS & IFD1 thumbnail while keeping EXIF + ICC', () => {
  const dirtyJpg = buildPrivacyTestJpeg();
  const before = inspectExif(dirtyJpg);
  assert.equal(before.format, 'JPEG');
  assert.equal(before.width, 6000);
  assert.equal(before.height, 4000);
  assert.equal(before.hasExif, true);
  assert.equal(before.hasIccProfile, true);
  assert.equal(before.hasGps, true);
  assert.equal(before.hasEmbeddedThumbnail, true);
  assert.equal(before.hasSerialNumber, true);
  assert.equal(before.privacyRisk, 'high');
  assert.ok(Math.abs(before.gps.latitude - 35.681111) < 0.001);
  assert.ok(Math.abs(before.gps.longitude - 139.767083) < 0.001);

  const stripped = stripJpegPrivacy(dirtyJpg, { stripGps: true, stripThumbnail: true });
  assert.equal(stripped.removedGps, true);
  assert.equal(stripped.removedExifGps, true);
  assert.equal(stripped.removedXmpGps, true);
  assert.equal(stripped.removedThumbnail, true);
  assert.equal(stripped.preservedCameraExif, true);
  assert.equal(stripped.preservedIcc, true);

  // Re-inspect cleaned JPEG: zero GPS, zero IFD1 thumbnail, camera metadata & ICC intact
  const after = inspectExif(stripped.bytes);
  assert.equal(after.hasGps, false);
  assert.equal(after.gps, null);
  assert.equal(after.hasEmbeddedThumbnail, false);
  assert.equal(after.hasExif, true);
  assert.equal(after.hasIccProfile, true);
  assert.equal(after.fields.make, 'SONY');
  assert.equal(after.fields.model, 'ILCE-7CM2');
  assert.equal(after.fields.lensModel, 'FE 35mm F1.4 GM');
  assert.equal(after.fields.iso, 400);

  // Confirm raw secret thumbnail bytes (0xDE 0xAD 0xBE 0xEF) were zeroed out completely
  const hex = Buffer.from(stripped.bytes).toString('hex');
  assert.equal(hex.includes('deadbeef'), false, 'Embedded IFD1 thumbnail bytes must be overwritten with zeros');
  assert.equal(Buffer.from(stripped.bytes).toString('latin1').includes('GPSLatitude'), false, 'XMP GPSLatitude must be redacted');
});

test('10. Edge cases: stripped EXIF JPEG, stripped MakerNote, HEIC container, and garbage bytes', () => {
  const strippedJpeg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xFF, 0xD9]);
  assert.equal(parseShutterCount(strippedJpeg, 'wechat.jpg').status, 'no_exif');

  const noMn = wrapJpegWithTiff(buildSimpleTiff({ make: 'NIKON CORPORATION', model: 'NIKON Z f' }));
  assert.equal(parseShutterCount(noMn, 'export.jpg').status, 'no_makernote');

  const heic = new Uint8Array(24);
  writeU32(heic, 0, 24, false);
  writeAscii(heic, 4, 'ftypheic');
  assert.equal(parseShutterCount(heic, 'IMG_0001.HEIC').status, 'heic_unsupported');
  assert.equal(inspectExif(heic).format, 'HEIC/HEIF');

  const garbage = new Uint8Array([0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF]);
  assert.equal(parseShutterCount(garbage, 'random.bin').status, 'invalid_file');
});

test('11. CLI end-to-end: shutter, inspect, and strip commands return valid JSON and clean file', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'csc-cli-'));
  try {
    const dirtyPath = path.join(tmpDir, 'tokyo-gps.jpg');
    const cleanPath = path.join(tmpDir, 'tokyo-clean.jpg');
    const nikonPath = path.join(tmpDir, 'nikon.nef');

    fs.writeFileSync(dirtyPath, buildPrivacyTestJpeg());
    fs.writeFileSync(nikonPath, buildSimpleTiff({ make: 'NIKON CORPORATION', model: 'NIKON Z 8', makerNote: buildNikonType3MakerNote(4123) }));

    const shutterJson = JSON.parse(execFileSync(process.execPath, [CLI_PATH, 'shutter', nikonPath, '--json'], { encoding: 'utf8' }));
    assert.equal(shutterJson.status, 'ok');
    assert.equal(shutterJson.count, 4123);

    const stripJson = JSON.parse(execFileSync(process.execPath, [CLI_PATH, 'strip', dirtyPath, cleanPath, '--json'], { encoding: 'utf8' }));
    assert.equal(stripJson.removedGps, true);
    assert.equal(stripJson.removedThumbnail, true);

    const verifyJson = JSON.parse(execFileSync(process.execPath, [CLI_PATH, 'inspect', cleanPath, '--json'], { encoding: 'utf8' }));
    assert.equal(verifyJson.hasGps, false);
    assert.equal(verifyJson.hasEmbeddedThumbnail, false);
    assert.equal(verifyJson.fields.model, 'ILCE-7CM2');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
