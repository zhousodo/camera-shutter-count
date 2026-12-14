/**
 * ExifTool-compatible binary fixture builders for zero-dependency unit tests.
 */

export function writeU16(buf, off, v, le = true) {
  if (le) {
    buf[off] = v & 0xFF;
    buf[off + 1] = (v >> 8) & 0xFF;
  } else {
    buf[off] = (v >> 8) & 0xFF;
    buf[off + 1] = v & 0xFF;
  }
}

export function writeU32(buf, off, v, le = true) {
  v = v >>> 0;
  if (le) {
    buf[off] = v & 0xFF;
    buf[off + 1] = (v >> 8) & 0xFF;
    buf[off + 2] = (v >> 16) & 0xFF;
    buf[off + 3] = (v >> 24) & 0xFF;
  } else {
    buf[off] = (v >> 24) & 0xFF;
    buf[off + 1] = (v >> 16) & 0xFF;
    buf[off + 2] = (v >> 8) & 0xFF;
    buf[off + 3] = v & 0xFF;
  }
}

export function writeAscii(buf, off, str) {
  for (let i = 0; i < str.length; i++) buf[off + i] = str.charCodeAt(i) & 0xFF;
}

export function wrapJpegWithSegments(segments) {
  let total = 2 + 2; // SOI + EOI
  for (const seg of segments) total += 4 + seg.payload.length;
  const out = new Uint8Array(total);
  out[0] = 0xFF;
  out[1] = 0xD8;
  let pos = 2;
  for (const seg of segments) {
    out[pos] = 0xFF;
    out[pos + 1] = seg.marker;
    writeU16(out, pos + 2, seg.payload.length + 2, false);
    out.set(seg.payload, pos + 4);
    pos += 4 + seg.payload.length;
  }
  out[pos] = 0xFF;
  out[pos + 1] = 0xD9;
  return out;
}

export function wrapJpegWithTiff(tiff, extraSegments = []) {
  const exifPayload = new Uint8Array(6 + tiff.length);
  writeAscii(exifPayload, 0, 'Exif\0\0');
  exifPayload.set(tiff, 6);
  return wrapJpegWithSegments([{ marker: 0xE1, payload: exifPayload }, ...extraSegments]);
}

export function buildSimpleTiff({
  make,
  model,
  lens = '',
  makerNote = null,
  le = true,
  magic = 42,
  sonyTag9050 = null,
  sonyEfcs = null,
}) {
  const mk = make + '\0';
  const md = model + '\0';
  const ln = lens ? lens + '\0' : '';
  const makeOff = 50;
  const modelOff = makeOff + mk.length;
  const lensOff = modelOff + md.length;
  let exifOff = lensOff + ln.length;
  if (exifOff % 2) exifOff++;

  const exifCount = (ln ? 1 : 0) + (makerNote || sonyTag9050 ? 1 : 0);
  const exifSize = 2 + exifCount * 12 + 4;
  const mnOff = exifOff + exifSize;

  let mnBytes = makerNote;
  if (sonyTag9050) {
    const mnEntryCount = sonyEfcs !== null ? 2 : 1;
    const headerAndIfd = 12 + 2 + mnEntryCount * 12 + 4;
    const tagDataOff = mnOff + headerAndIfd;
    mnBytes = new Uint8Array(headerAndIfd + sonyTag9050.length);
    writeAscii(mnBytes, 0, 'SONY DSC \0\0\0');
    writeU16(mnBytes, 12, mnEntryCount, le);
    let p = 14;
    if (sonyEfcs !== null) {
      writeU16(mnBytes, p, 0x201A, le);
      writeU16(mnBytes, p + 2, 4, le);
      writeU32(mnBytes, p + 4, 1, le);
      writeU32(mnBytes, p + 8, sonyEfcs ? 1 : 0, le);
      p += 12;
    }
    writeU16(mnBytes, p, 0x9050, le);
    writeU16(mnBytes, p + 2, 7, le);
    writeU32(mnBytes, p + 4, sonyTag9050.length, le);
    writeU32(mnBytes, p + 8, tagDataOff, le);
    writeU32(mnBytes, p + 12, 0, le);
    mnBytes.set(sonyTag9050, headerAndIfd);
  }

  const totalLen = mnOff + (mnBytes ? mnBytes.length : 0);
  const tiff = new Uint8Array(totalLen);
  writeAscii(tiff, 0, le ? 'II' : 'MM');
  writeU16(tiff, 2, magic, le);
  writeU32(tiff, 4, 8, le);

  writeU16(tiff, 8, 3, le);
  writeU16(tiff, 10, 0x010F, le); writeU16(tiff, 12, 2, le); writeU32(tiff, 14, mk.length, le); writeU32(tiff, 18, makeOff, le);
  writeU16(tiff, 22, 0x0110, le); writeU16(tiff, 24, 2, le); writeU32(tiff, 26, md.length, le); writeU32(tiff, 30, modelOff, le);
  writeU16(tiff, 34, 0x8769, le); writeU16(tiff, 36, 4, le); writeU32(tiff, 38, 1, le); writeU32(tiff, 42, exifOff, le);
  writeU32(tiff, 46, 0, le);

  writeAscii(tiff, makeOff, mk);
  writeAscii(tiff, modelOff, md);
  if (ln) writeAscii(tiff, lensOff, ln);

  writeU16(tiff, exifOff, exifCount, le);
  let pos = exifOff + 2;
  if (ln) {
    writeU16(tiff, pos, 0xA434, le); writeU16(tiff, pos + 2, 2, le); writeU32(tiff, pos + 4, ln.length, le); writeU32(tiff, pos + 8, lensOff, le);
    pos += 12;
  }
  if (mnBytes) {
    writeU16(tiff, pos, 0x927C, le); writeU16(tiff, pos + 2, 7, le); writeU32(tiff, pos + 4, mnBytes.length, le); writeU32(tiff, pos + 8, mnOff, le);
    pos += 12;
    tiff.set(mnBytes, mnOff);
  }
  writeU32(tiff, pos, 0, le);
  return tiff;
}

export function buildNikonType3MakerNote(count) {
  const mn = new Uint8Array(10 + 8 + 2 + 12 + 4);
  writeAscii(mn, 0, 'Nikon\0');
  mn[6] = 0x02; mn[7] = 0x10; mn[8] = 0x00; mn[9] = 0x00;
  writeAscii(mn, 10, 'II');
  writeU16(mn, 12, 42, true);
  writeU32(mn, 14, 8, true);
  writeU16(mn, 18, 1, true);
  writeU16(mn, 20, 0x00A7, true);
  writeU16(mn, 22, 4, true);
  writeU32(mn, 24, 1, true);
  writeU32(mn, 28, count, true);
  writeU32(mn, 32, 0, true);
  return mn;
}

export function buildNikonLegacyMakerNote(a5, a6) {
  const mn = new Uint8Array(10 + 8 + 2 + 24 + 4);
  writeAscii(mn, 0, 'Nikon\0');
  mn[6] = 0x02; mn[7] = 0x10;
  writeAscii(mn, 10, 'II');
  writeU16(mn, 12, 42, true);
  writeU32(mn, 14, 8, true);
  writeU16(mn, 18, 2, true);
  writeU16(mn, 20, 0x00A5, true); writeU16(mn, 22, 4, true); writeU32(mn, 24, 1, true); writeU32(mn, 28, a5, true);
  writeU16(mn, 32, 0x00A6, true); writeU16(mn, 34, 4, true); writeU32(mn, 36, 1, true); writeU32(mn, 40, a6, true);
  writeU32(mn, 44, 0, true);
  return mn;
}

export function buildFujiMakerNote(count, withFlagBit = true) {
  const mn = new Uint8Array(12 + 2 + 12 + 4);
  writeAscii(mn, 0, 'FUJIFILM');
  writeU32(mn, 8, 12, true);
  writeU16(mn, 12, 1, true);
  writeU16(mn, 14, 0x1438, true);
  writeU16(mn, 16, 3, true);
  writeU32(mn, 18, 1, true);
  writeU16(mn, 22, withFlagBit ? (count | 0x8000) : count, true);
  writeU32(mn, 26, 0, true);
  return mn;
}

export function buildPentaxMakerNote(count) {
  const dateU32 = 0x07EA0C08 >>> 0;
  const timeU32 = 0x091E0F00 >>> 0;
  const encCount = (count ^ dateU32 ^ ((0xFFFFFFFF - timeU32) >>> 0)) >>> 0;
  const mn = new Uint8Array(10 + 2 + 3 * 12 + 4);
  writeAscii(mn, 0, 'PENTAX \0');
  writeAscii(mn, 8, 'MM');
  writeU16(mn, 10, 3, false);
  writeU16(mn, 12, 0x0006, false); writeU16(mn, 14, 7, false); writeU32(mn, 16, 4, false); writeU32(mn, 20, dateU32, false);
  writeU16(mn, 24, 0x0007, false); writeU16(mn, 26, 7, false); writeU32(mn, 28, 3, false); writeU32(mn, 32, timeU32, false);
  writeU16(mn, 36, 0x005D, false); writeU16(mn, 38, 7, false); writeU32(mn, 40, 4, false); writeU32(mn, 44, encCount, false);
  writeU32(mn, 48, 0, false);
  return mn;
}

export function buildOlympusMakerNote({ serial = 'BH4209876', lens = 'M.Zuiko Digital ED 12-40mm F2.8 PRO' }) {
  const ser = serial + '\0';
  const ln = lens + '\0';
  // Header: "OLYMPUS\0II" + 03 00 (12 bytes) -> Main IFD (1 entry: 0x2010 EquipmentIFD offset 30)
  const eqOff = 12 + 2 + 12 + 4; // 30
  const eqDataOff = eqOff + 2 + 2 * 12 + 4; // 60
  const serOff = eqDataOff;
  const lnOff = serOff + ser.length;
  const mn = new Uint8Array(lnOff + ln.length);
  writeAscii(mn, 0, 'OLYMPUS\0II');
  mn[10] = 0x03; mn[11] = 0x00;
  writeU16(mn, 12, 1, true);
  writeU16(mn, 14, 0x2010, true); writeU16(mn, 16, 4, true); writeU32(mn, 18, 1, true); writeU32(mn, 22, eqOff, true);
  writeU32(mn, 26, 0, true);

  writeU16(mn, eqOff, 2, true);
  writeU16(mn, eqOff + 2, 0x0101, true); writeU16(mn, eqOff + 4, 2, true); writeU32(mn, eqOff + 6, ser.length, true); writeU32(mn, eqOff + 10, serOff, true);
  writeU16(mn, eqOff + 14, 0x0203, true); writeU16(mn, eqOff + 16, 2, true); writeU32(mn, eqOff + 18, ln.length, true); writeU32(mn, eqOff + 22, lnOff, true);
  writeU32(mn, eqOff + 26, 0, true);

  writeAscii(mn, serOff, ser);
  writeAscii(mn, lnOff, ln);
  return mn;
}

export function buildRafFromJpeg(jpg) {
  const hdrLen = 128;
  const raf = new Uint8Array(hdrLen + jpg.length);
  writeAscii(raf, 0, 'FUJIFILMCCD-RAW ');
  writeU32(raf, 84, hdrLen, false);
  writeU32(raf, 88, jpg.length, false);
  raf.set(jpg, hdrLen);
  return raf;
}

export function buildCanonCr3(model = 'Canon EOS R6m2') {
  const tiff = buildSimpleTiff({ make: 'Canon', model });
  const cmt1 = new Uint8Array(8 + tiff.length);
  writeU32(cmt1, 0, cmt1.length, false);
  writeAscii(cmt1, 4, 'CMT1');
  cmt1.set(tiff, 8);

  const uuid = new Uint8Array(8 + 16 + cmt1.length);
  writeU32(uuid, 0, uuid.length, false);
  writeAscii(uuid, 4, 'uuid');
  uuid.set([0x85, 0xC0, 0xB6, 0x87, 0x82, 0x0F, 0x11, 0xE0, 0x81, 0x11, 0xF4, 0xCE, 0x46, 0x2B, 0x6A, 0x48], 8);
  uuid.set(cmt1, 24);

  const moov = new Uint8Array(8 + uuid.length);
  writeU32(moov, 0, moov.length, false);
  writeAscii(moov, 4, 'moov');
  moov.set(uuid, 8);

  const ftyp = new Uint8Array(24);
  writeU32(ftyp, 0, 24, false);
  writeAscii(ftyp, 4, 'ftyp');
  writeAscii(ftyp, 8, 'crx ');

  const out = new Uint8Array(ftyp.length + moov.length);
  out.set(ftyp, 0);
  out.set(moov, ftyp.length);
  return out;
}

/**
 * Build a realistic JPEG containing:
 * - Camera Make/Model + ExifIFD (LensModel, ISO, BodySerialNumber)
 * - GPSInfo IFD (Tokyo Station 35°40'52.00" N, 139°46'1.50" E)
 * - IFD1 embedded thumbnail (with secret sentinel bytes inside thumbnail payload)
 * - XMP APP1 segment with exif:GPSLatitude/exif:GPSLongitude
 * - APP2 ICC_PROFILE segment (Display P3 marker)
 * - SOF0 dimensions (6000x4000)
 */
export function buildPrivacyTestJpeg() {
  const makeStr = 'SONY\0';
  const modelStr = 'ILCE-7CM2\0';
  const lensStr = 'FE 35mm F1.4 GM\0';
  const serialStr = 'SN-99887766\0';
  const thumbPayload = new Uint8Array([0xFF, 0xD8, 0xDE, 0xAD, 0xBE, 0xEF, 0x12, 0x34, 0x56, 0x78, 0xFF, 0xD9]);

  // Layout inside little-endian TIFF (all offsets deterministic)
  // Header: 0..7
  // IFD0 at 8: 4 entries (Make 0x010F, Model 0x0110, ExifIFD 0x8769, GPSInfo 0x8825) + nextIFD -> 8 + 2 + 48 + 4 = 62
  const ifd0Off = 8;
  const exifOff = 64; // 3 entries (ISO 0x8827, LensModel 0xA434, BodySerial 0xA431) -> 64 + 2 + 36 + 4 = 106
  const gpsOff = 108; // 4 entries (LatRef 0x0001, Lat 0x0002, LonRef 0x0003, Lon 0x0004) -> 108 + 2 + 48 + 4 = 162
  const ifd1Off = 164; // 2 entries (ThumbOff 0x0201, ThumbLen 0x0202) -> 164 + 2 + 24 + 4 = 194

  const makeOff = 196;
  const modelOff = makeOff + makeStr.length;
  const lensOff = modelOff + modelStr.length;
  const serialOff = lensOff + lensStr.length;
  const latDataOff = (serialOff + serialStr.length + 3) & ~3; // 3 rationals = 24 bytes
  const lonDataOff = latDataOff + 24; // 3 rationals = 24 bytes
  const thumbOff = lonDataOff + 24;
  const tiffLen = thumbOff + thumbPayload.length;

  const tiff = new Uint8Array(tiffLen);
  writeAscii(tiff, 0, 'II');
  writeU16(tiff, 2, 42, true);
  writeU32(tiff, 4, ifd0Off, true);

  // IFD0
  writeU16(tiff, ifd0Off, 4, true);
  writeU16(tiff, ifd0Off + 2, 0x010F, true); writeU16(tiff, ifd0Off + 4, 2, true); writeU32(tiff, ifd0Off + 6, makeStr.length, true); writeU32(tiff, ifd0Off + 10, makeOff, true);
  writeU16(tiff, ifd0Off + 14, 0x0110, true); writeU16(tiff, ifd0Off + 16, 2, true); writeU32(tiff, ifd0Off + 18, modelStr.length, true); writeU32(tiff, ifd0Off + 22, modelOff, true);
  writeU16(tiff, ifd0Off + 26, 0x8769, true); writeU16(tiff, ifd0Off + 28, 4, true); writeU32(tiff, ifd0Off + 30, 1, true); writeU32(tiff, ifd0Off + 34, exifOff, true);
  writeU16(tiff, ifd0Off + 38, 0x8825, true); writeU16(tiff, ifd0Off + 40, 4, true); writeU32(tiff, ifd0Off + 42, 1, true); writeU32(tiff, ifd0Off + 46, gpsOff, true);
  writeU32(tiff, ifd0Off + 50, ifd1Off, true); // nextIFD -> IFD1

  // ExifIFD
  writeU16(tiff, exifOff, 3, true);
  writeU16(tiff, exifOff + 2, 0x8827, true); writeU16(tiff, exifOff + 4, 3, true); writeU32(tiff, exifOff + 6, 1, true); writeU16(tiff, exifOff + 10, 400, true);
  writeU16(tiff, exifOff + 14, 0xA431, true); writeU16(tiff, exifOff + 16, 2, true); writeU32(tiff, exifOff + 18, serialStr.length, true); writeU32(tiff, exifOff + 22, serialOff, true);
  writeU16(tiff, exifOff + 26, 0xA434, true); writeU16(tiff, exifOff + 28, 2, true); writeU32(tiff, exifOff + 30, lensStr.length, true); writeU32(tiff, exifOff + 34, lensOff, true);
  writeU32(tiff, exifOff + 38, 0, true);

  // GPSInfo IFD
  writeU16(tiff, gpsOff, 4, true);
  writeU16(tiff, gpsOff + 2, 0x0001, true); writeU16(tiff, gpsOff + 4, 2, true); writeU32(tiff, gpsOff + 6, 2, true); writeAscii(tiff, gpsOff + 10, 'N\0');
  writeU16(tiff, gpsOff + 14, 0x0002, true); writeU16(tiff, gpsOff + 16, 5, true); writeU32(tiff, gpsOff + 18, 3, true); writeU32(tiff, gpsOff + 22, latDataOff, true);
  writeU16(tiff, gpsOff + 26, 0x0003, true); writeU16(tiff, gpsOff + 28, 2, true); writeU32(tiff, gpsOff + 30, 2, true); writeAscii(tiff, gpsOff + 34, 'E\0');
  writeU16(tiff, gpsOff + 38, 0x0004, true); writeU16(tiff, gpsOff + 40, 5, true); writeU32(tiff, gpsOff + 42, 3, true); writeU32(tiff, gpsOff + 46, lonDataOff, true);
  writeU32(tiff, gpsOff + 50, 0, true);

  // IFD1 (embedded thumbnail)
  writeU16(tiff, ifd1Off, 2, true);
  writeU16(tiff, ifd1Off + 2, 0x0201, true); writeU16(tiff, ifd1Off + 4, 4, true); writeU32(tiff, ifd1Off + 6, 1, true); writeU32(tiff, ifd1Off + 10, thumbOff, true);
  writeU16(tiff, ifd1Off + 14, 0x0202, true); writeU16(tiff, ifd1Off + 16, 4, true); writeU32(tiff, ifd1Off + 18, 1, true); writeU32(tiff, ifd1Off + 22, thumbPayload.length, true);
  writeU32(tiff, ifd1Off + 26, 0, true);

  writeAscii(tiff, makeOff, makeStr);
  writeAscii(tiff, modelOff, modelStr);
  writeAscii(tiff, lensOff, lensStr);
  writeAscii(tiff, serialOff, serialStr);

  // 35°40'52" N
  writeU32(tiff, latDataOff, 35, true); writeU32(tiff, latDataOff + 4, 1, true);
  writeU32(tiff, latDataOff + 8, 40, true); writeU32(tiff, latDataOff + 12, 1, true);
  writeU32(tiff, latDataOff + 16, 5200, true); writeU32(tiff, latDataOff + 20, 100, true);

  // 139°46'1.5" E
  writeU32(tiff, lonDataOff, 139, true); writeU32(tiff, lonDataOff + 4, 1, true);
  writeU32(tiff, lonDataOff + 8, 46, true); writeU32(tiff, lonDataOff + 12, 1, true);
  writeU32(tiff, lonDataOff + 16, 150, true); writeU32(tiff, lonDataOff + 20, 100, true);

  tiff.set(thumbPayload, thumbOff);

  const xmpXml = 'http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description exif:GPSLatitude="35,40.866N" exif:GPSLongitude="139,46.025E"/></rdf:RDF></x:xmpmeta>';
  const xmpBytes = new TextEncoder().encode(xmpXml);
  const iccBytes = new TextEncoder().encode('ICC_PROFILE\0\x01\x01DisplayP3-Mock');
  const sof0 = new Uint8Array([8, 0x0F, 0xA0, 0x17, 0x70, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1]); // 6000x4000

  return wrapJpegWithTiff(tiff, [
    { marker: 0xE1, payload: xmpBytes },
    { marker: 0xE2, payload: iccBytes },
    { marker: 0xC0, payload: sof0 },
  ]);
}
