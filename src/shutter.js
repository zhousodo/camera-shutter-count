/**
 * Zero-dependency camera shutter count decoder across EXIF MakerNote specifications
 * (Sony, Nikon, Fujifilm, Pentax) plus honest hardware-boundary detection for
 * Olympus / OM System, Canon, and Ricoh GR.
 */

import {
  detectTiffContainer,
  entryRational,
  entryString,
  entryUint,
  extractRafJpeg,
  formatExposureTime,
  formatFNumber,
  formatFocalLength,
  isHeicContainer,
  parseCanonCr3,
  parseJpegSegments,
  parsePngContainer,
  readIFD,
  readRawAscii,
  readU16,
  readU32,
  toUint8Array,
} from './binary.js';

/**
 * Sony Tag 0x9050 / 0x2010 ExifTool bijection cipher:
 *   encipher: c = (b^3) % 249 for b < 249, else b
 *   decipher: exact inverse bijection SONY_DEC[c] = b
 */
export const SONY_ENC = new Uint8Array(256);
export const SONY_DEC = new Uint8Array(256);
for (let b = 0; b < 256; b++) {
  const c = b < 249 ? (b * b * b) % 249 : b;
  SONY_ENC[b] = c;
  SONY_DEC[c] = b;
}

export function decipherSony(bytes) {
  const src = toUint8Array(bytes);
  const out = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i++) out[i] = SONY_DEC[src[i]];
  return out;
}

export function encipherSony(bytes) {
  const src = toUint8Array(bytes);
  const out = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i++) out[i] = SONY_ENC[src[i]];
  return out;
}

export function normalizeBrand(make, model) {
  const s = `${make || ''} ${model || ''}`.toUpperCase();
  if (s.includes('SONY') || /\b(ILCE-|ILCA-|ILME-|SLT-|NEX-|ZV-E|DSC-)/.test(s)) return 'Sony';
  if (s.includes('NIKON')) return 'Nikon';
  if (s.includes('FUJIFILM') || s.includes('FUJI')) return 'FUJIFILM';
  if (s.includes('CANON') || /\bEOS\b/.test(s)) return 'Canon';
  if (s.includes('PENTAX')) return 'Pentax';
  if (s.includes('RICOH')) return 'Ricoh';
  if (s.includes('OLYMPUS') || s.includes('OM DIGITAL') || s.includes('OM SYSTEM')) return 'OM System / Olympus';
  if (s.includes('PANASONIC') || s.includes('LUMIX')) return 'Panasonic';
  if (s.includes('LEICA')) return 'Leica';
  if (s.includes('HASSELBLAD')) return 'Hasselblad';
  if (s.includes('APPLE') || s.includes('IPHONE')) return 'Apple';
  return (make || '').trim() || 'Unknown';
}

export function estimateRatedShutterLife(brand, model) {
  const m = `${brand || ''} ${model || ''}`.toUpperCase();
  if (/\b(Z\s*9|Z\s*8|ILCE-9M3|A9\s*III)\b/.test(m)) {
    return { rated: 500000, tier: 'electronic', note: 'Electronic / global shutter architecture (no mechanical curtain wear).' };
  }
  if (/\b(ILCE-1|ILCE-9M?2?|ILCE-7RM[345]|ILCE-7SM3|D5|D6|D850|X-H2S?|GFX100|OM-1)\b/.test(m)) {
    return { rated: 500000, tier: 'flagship', note: 'Flagship shutter rating (~500,000 actuations).' };
  }
  if (/\b(Z\s*7|D810|D800|D750|D500|K-1|K-3|X-T5|X-T4)\b/.test(m)) {
    return { rated: 300000, tier: 'pro', note: 'Pro-grade shutter rating (~300,000 actuations).' };
  }
  if (/\b(ILCE-7M[234]|ILCE-7C|ILCE-7CM2|ILCE-7CR|ILCE-6600|ILCE-6700|Z\s*6|Z\s*5|Z\s*F|D780|D7500|X-T3|X-PRO|X-S20|X100)\b/.test(m)) {
    return { rated: 200000, tier: 'enthusiast', note: 'Enthusiast shutter rating (~200,000 actuations).' };
  }
  if (/\b(ILCE-6[01345]00|ILCE-5|ZV-E|Z\s*30|Z\s*50|Z\s*FC|D3\d00|D5\d00|X-T[123]0|X-S10|X-E|X-M|GR\s*III)\b/.test(m)) {
    return { rated: 100000, tier: 'entry', note: 'Entry / compact shutter rating (~100,000 actuations).' };
  }
  return { rated: 200000, tier: 'standard', note: 'Typical mirrorless/DSLR benchmark (~200,000 actuations).' };
}

function decodeSonyMakerNote(tiff, mnEnt, tiffLe, model) {
  const start = mnEnt.offset;
  const len = mnEnt.length;
  if (len < 16) return null;

  const head = readRawAscii(tiff, start, Math.min(12, len));
  const ifdStart = head.startsWith('SONY DSC ') || head.startsWith('SONY CAM ') ? start + 12 : start;

  let ifd = readIFD(tiff, 0, ifdStart, tiffLe, 0, tiff.length);
  if (!ifd || (!ifd.entries[0x9050] && !ifd.entries[0x2010])) {
    const altIfd = readIFD(tiff, 0, ifdStart, !tiffLe, 0, tiff.length);
    if (altIfd && (altIfd.entries[0x9050] || altIfd.entries[0x2010])) {
      ifd = altIfd;
    } else {
      const relIfd = readIFD(tiff, start, ifdStart - start, tiffLe, start, tiff.length);
      if (relIfd && (relIfd.entries[0x9050] || relIfd.entries[0x2010])) ifd = relIfd;
    }
  }
  if (!ifd) return null;

  let efcs = null;
  if (ifd.entries[0x201A]) {
    const efv = entryUint(tiff, ifd.entries[0x201A], tiffLe);
    if (efv === 0 || efv === 1) efcs = efv === 1;
  }

  const tagEnt = ifd.entries[0x9050] || ifd.entries[0x2010];
  const tagHex = ifd.entries[0x9050] ? '0x9050' : '0x2010';
  if (!tagEnt || tagEnt.length < 16) return null;

  const dec = decipherSony(tiff.subarray(tagEnt.offset, tagEnt.offset + tagEnt.length));
  const m = (model || '').toUpperCase().trim();

  const read24 = (off) => (off + 4 <= dec.length ? (readU32(dec, off, true) & 0x00FFFFFF) >>> 0 : null);
  const read32 = (off) => (off + 4 <= dec.length ? readU32(dec, off, true) : null);

  let mechCount = null;
  let totalCount = null;
  let family = 'Tag9050';
  let usedOffset = '';

  if (/^(ILCE-(6700|7CM2|7CR|9M3)|ZV-E1)\b/.test(m) && tagHex === '0x9050') {
    family = 'Tag9050d';
    mechCount = read24(0x000A);
    usedOffset = '0x000a';
  } else if (/^(ILCE-(1|7M4|7RM5|7SM3)|ILME-FX3|ILME-FX30)\b/.test(m) && tagHex === '0x9050') {
    family = 'Tag9050c';
    mechCount = read24(0x003A);
    usedOffset = '0x003a';
    const sc2c = read24(0x0050);
    if (sc2c && sc2c > mechCount && sc2c < 5000000) totalCount = sc2c;
  } else if (/^(ILCE-(6100|6300|6400|6500|6600|7C|7M3|7RM2|7RM3A?|7RM4A?|7SM2|9|9M2)|ILCA-99M2|ZV-E10)\b/.test(m) && tagHex === '0x9050') {
    family = 'Tag9050b';
    mechCount = read24(0x003A);
    usedOffset = '0x003a';
    const sc3Off = /^(ILCE-(7RM2|7SM2))/.test(m) ? 0x01CB : (/^(ILCE-(6300|6500)|ILCA-99M2)/.test(m) ? 0x01CD : 0x019F);
    const sc3 = read32(sc3Off);
    if (sc3 && sc3 > 0 && sc3 < 5000000) totalCount = sc3;
  } else if (tagHex === '0x9050') {
    if (/^(ILCE-(7(R|S|M2)?|[56]000|5100|QX1)|SLT-|NEX-|DSLR-)/.test(m)) {
      family = 'Tag9050a';
      mechCount = read32(0x0032);
      usedOffset = '0x0032';
    } else {
      for (const [off, hex] of [[0x003A, '0x003a'], [0x000A, '0x000a'], [0x0032, '0x0032']]) {
        const cand = read24(off);
        if (cand !== null && cand > 0 && cand < 5000000) {
          mechCount = cand;
          usedOffset = hex;
          break;
        }
      }
      if (mechCount === null) {
        mechCount = read24(0x003A);
        usedOffset = '0x003a';
      }
    }
  } else if (tagHex === '0x2010') {
    family = 'Tag2010';
    const p2 = read24(0x0125);
    if (p2 !== null && p2 < 5000000) {
      mechCount = p2;
      usedOffset = '0x0125';
    }
  }

  if (mechCount === null || mechCount >= 10000000) return null;

  return {
    count: mechCount,
    totalImageCount: totalCount !== null && totalCount >= mechCount ? totalCount : null,
    countKind: 'mechanical',
    efcs,
    tagSource: `Sony MakerNote ${tagHex} (${family} @ ${usedOffset})`,
    note: 'Sony Tag 0x9050 records mechanical shutter actuations; silent electronic shutter shots typically do not increment mechanical count.',
  };
}

function decodeNikonMakerNote(tiff, mnEnt, tiffLe) {
  const start = mnEnt.offset;
  const len = mnEnt.length;
  if (len < 18) return null;

  let ifd = null;
  let mnLe = tiffLe;

  if (readRawAscii(tiff, start, 6) === 'Nikon\x00' && len >= 20) {
    const subBase = start + 10;
    const sLe = tiff[subBase] === 0x49 && tiff[subBase + 1] === 0x49;
    const sBe = tiff[subBase] === 0x4D && tiff[subBase + 1] === 0x4D;
    if ((sLe || sBe) && readU16(tiff, subBase + 2, sLe) === 0x002A) {
      mnLe = sLe;
      const rel = readU32(tiff, subBase + 4, mnLe);
      ifd = readIFD(tiff, subBase, rel, mnLe, subBase, tiff.length);
    }
  }
  if (!ifd) {
    ifd = readIFD(tiff, 0, start, tiffLe, 0, tiff.length);
    mnLe = tiffLe;
  }
  if (!ifd) return null;

  if (ifd.entries[0x00A7]) {
    const val = entryUint(tiff, ifd.entries[0x00A7], mnLe);
    if (val === 4294965247) {
      return {
        statusOverride: 'nikon_shutterless',
        count: null,
        totalImageCount: null,
        countKind: null,
        tagSource: 'Nikon MakerNote 0x00A7 (0xFFFFF7FF = n/a)',
        note: 'This Nikon body uses a shutterless electronic architecture (e.g., Z9 / Z8) and writes the 0xFFFFF7FF n/a sentinel.',
      };
    }
    if (val !== null && val < 10000000) {
      return {
        count: val,
        totalImageCount: null,
        countKind: 'total',
        tagSource: 'Nikon Type 3 MakerNote 0x00A7 (ShutterCount)',
        note: 'Nikon Type 3 MakerNote Tag 0x00A7 records cumulative shutter releases.',
      };
    }
  }

  if (ifd.entries[0x00A5] && ifd.entries[0x00A6]) {
    const a5 = entryUint(tiff, ifd.entries[0x00A5], mnLe);
    const a6 = entryUint(tiff, ifd.entries[0x00A6], mnLe);
    if (a5 !== null && a6 !== null && a5 + a6 < 10000000) {
      return {
        count: a5 + a6,
        totalImageCount: null,
        countKind: 'mechanical',
        tagSource: 'Nikon MakerNote 0x00A5+0x00A6',
        note: 'Legacy Nikon D2/D200 shutter release sum.',
      };
    }
  }

  return null;
}

function decodeFujifilmMakerNote(tiff, mnEnt) {
  const start = mnEnt.offset;
  const len = mnEnt.length;
  if (len < 16 || readRawAscii(tiff, start, 8) !== 'FUJIFILM') return null;
  const ifdRel = readU32(tiff, start + 8, true);
  const ifd = readIFD(tiff, start, ifdRel, true, start, tiff.length);
  if (!ifd || !ifd.entries[0x1438]) return null;
  const ent = ifd.entries[0x1438];
  const raw = entryUint(tiff, ent, true);
  if (raw === null) return null;
  const count = ent.type === 3 ? (raw & 0x7FFF) : (raw & 0x7FFFFFFF);
  return {
    count,
    totalImageCount: count,
    countKind: 'image_count',
    tagSource: 'Fujifilm MakerNote 0x1438 (ImageCount)',
    note: 'Fujifilm Tag 0x1438 records ImageCount (bit 15 masked on uint16); some firmware updates may reset or omit 0x1438.',
  };
}

function decodePentaxMakerNote(tiff, mnEnt, tiffLe) {
  const start = mnEnt.offset;
  const len = mnEnt.length;
  if (len < 16) return null;

  const head8 = readRawAscii(tiff, start, 8);
  let ifd = null;
  let mnLe = tiffLe;

  if (head8.startsWith('AOC\x00')) {
    const e2 = readRawAscii(tiff, start + 4, 2);
    mnLe = e2 === 'II' ? true : (e2 === 'MM' ? false : tiffLe);
    ifd = readIFD(tiff, 0, start + 6, mnLe, 0, tiff.length) || readIFD(tiff, start, 6, mnLe, start, tiff.length);
  } else if (head8 === 'PENTAX \x00') {
    const e3 = readRawAscii(tiff, start + 8, 2);
    mnLe = e3 === 'II' ? true : false;
    ifd = readIFD(tiff, start, 10, mnLe, start, tiff.length);
  } else if (head8.startsWith('RICOH')) {
    ifd = readIFD(tiff, start, 8, false, start, tiff.length) || readIFD(tiff, start, 8, true, start, tiff.length);
  }
  if (!ifd || !ifd.entries[0x005D]) return null;

  const scEnt = ifd.entries[0x005D];
  if (scEnt.length < 4) return null;
  const rawVal = readU32(tiff, scEnt.offset, false);
  let count = rawVal;
  let encrypted = false;

  if (ifd.entries[0x0006] && ifd.entries[0x0007] && ifd.entries[0x0006].length >= 4 && ifd.entries[0x0007].length >= 3) {
    const dOff = ifd.entries[0x0006].offset;
    const tOff = ifd.entries[0x0007].offset;
    const dateU32 = readU32(tiff, dOff, false);
    const timeU32 = ((tiff[tOff] << 24) | (tiff[tOff + 1] << 16) | (tiff[tOff + 2] << 8)) >>> 0;
    const decVal = (rawVal ^ dateU32 ^ ((0xFFFFFFFF - timeU32) >>> 0)) >>> 0;
    if (decVal < 5000000) {
      count = decVal;
      encrypted = true;
    }
  }
  if (count >= 10000000) return null;

  return {
    count,
    totalImageCount: null,
    countKind: 'mechanical',
    tagSource: 'Pentax/Ricoh MakerNote 0x005D' + (encrypted ? ' (CryptShutterCount)' : ''),
    note: 'Decoded via ExifTool Pentax CryptShutterCount XOR with PentaxDate (0x0006) and ~PentaxTime (0x0007).',
  };
}

/**
 * Parse Olympus / OM System MakerNote Equipment SubIFD (0x2010) for body/lens metadata.
 * Olympus & OM System cameras do NOT store shutter count in EXIF — returns honest boundary metadata.
 */
function inspectOlympusMakerNote(tiff, mnEnt, tiffLe) {
  const start = mnEnt.offset;
  const len = mnEnt.length;
  const info = { equipmentSerial: '', equipmentLensModel: '', equipmentCameraType: '' };
  if (len < 16) return info;

  const head12 = readRawAscii(tiff, start, Math.min(12, len));
  let ifd = null;
  let mnLe = tiffLe;
  let base = start;

  if (head12.startsWith('OLYMPUS\x00II') || head12.startsWith('OLYMPUS\x00MM')) {
    mnLe = head12.slice(8, 10) === 'II';
    base = start;
    ifd = readIFD(tiff, base, 12, mnLe, base, tiff.length);
  } else if (head12.startsWith('OLYMP\x00')) {
    ifd = readIFD(tiff, 0, start + 8, tiffLe, 0, tiff.length);
    base = 0;
  }

  if (ifd && ifd.entries[0x2010]) {
    const eqEnt = ifd.entries[0x2010];
    const eqRel = eqEnt.type === 4 ? readU32(tiff, eqEnt.offset, mnLe) : (eqEnt.offset - base);
    const eqIfd = readIFD(tiff, base, eqRel, mnLe, base, tiff.length);
    if (eqIfd) {
      info.equipmentCameraType = entryString(tiff, eqIfd.entries[0x0100]);
      info.equipmentSerial = entryString(tiff, eqIfd.entries[0x0101]);
      info.equipmentLensModel = entryString(tiff, eqIfd.entries[0x0203]);
    }
  }
  return info;
}

/**
 * Parse camera shutter count + shooting metadata locally from an ArrayBuffer / Uint8Array / Buffer.
 * @param {ArrayBuffer | ArrayBufferView} input
 * @param {string} [fileName='']
 */
export function parseShutterCount(input, fileName = '') {
  const u8 = toUint8Array(input);
  const result = {
    status: 'invalid_file',
    count: null,
    totalImageCount: null,
    countKind: null,
    efcs: null,
    brand: '',
    make: '',
    model: '',
    lens: '',
    dateTime: '',
    software: '',
    exposure: '',
    aperture: '',
    iso: null,
    focalLength: '',
    container: '',
    tagSource: '',
    note: '',
    ratedLife: null,
    olympusEquipment: null,
    fileName,
    fileSize: u8.length,
    hasExif: false,
    hasMakerNote: false,
  };

  if (u8.length < 16) return result;

  if (isHeicContainer(u8)) {
    result.status = 'heic_unsupported';
    result.container = 'HEIC/HEIF';
    result.note = 'HEIC/HEIF files require a container demuxer (or native iOS decoding) and typically come from smartphones without mechanical shutters.';
    return result;
  }

  const cr3 = parseCanonCr3(u8);
  if (cr3) {
    result.container = 'CR3';
    result.hasExif = true;
    result.brand = 'Canon';
    result.make = cr3.make;
    result.model = cr3.model;
    result.lens = cr3.lens;
    result.dateTime = cr3.dateTime;
    result.software = cr3.software;
    result.ratedLife = estimateRatedShutterLife('Canon', cr3.model);
    result.status = 'unsupported_canon_usb_required';
    result.note = 'Canon EOS R / CR3 cameras do not write mechanical shutter count into image EXIF; use a USB/PTP tool (e.g. gphoto2 or Dire Studio ShutterCount).';
    return result;
  }

  let container = '';
  let tiff = null;
  const raf = extractRafJpeg(u8);
  if (raf) {
    container = 'RAF';
    tiff = raf.exif ? raf.exif.tiff : null;
  } else {
    const jpg = parseJpegSegments(u8);
    if (jpg) {
      container = 'JPEG';
      tiff = jpg.exif ? jpg.exif.tiff : null;
    } else {
      const png = parsePngContainer(u8);
      if (png) {
        container = 'PNG';
        tiff = png.tiff;
      } else {
        const rawTiff = detectTiffContainer(u8, fileName);
        if (rawTiff) {
          container = rawTiff.container;
          tiff = rawTiff.tiff;
        }
      }
    }
  }

  if (!container) return result;
  result.container = container;

  if (!tiff || tiff.length < 16) {
    result.status = 'no_exif';
    result.note = 'No binary EXIF TIFF block found (file may have been stripped by messaging apps or screenshots).';
    return result;
  }

  const le = tiff[0] === 0x49 && tiff[1] === 0x49;
  const be = tiff[0] === 0x4D && tiff[1] === 0x4D;
  if (!le && !be) {
    result.status = 'no_exif';
    return result;
  }

  const ifd0Off = readU32(tiff, 4, le);
  const ifd0 = readIFD(tiff, 0, ifd0Off, le, 0, tiff.length);
  if (!ifd0) {
    result.status = 'no_exif';
    return result;
  }

  result.hasExif = true;
  result.make = entryString(tiff, ifd0.entries[0x010F]);
  result.model = entryString(tiff, ifd0.entries[0x0110]);
  result.software = entryString(tiff, ifd0.entries[0x0131]);
  result.dateTime = entryString(tiff, ifd0.entries[0x0132]);
  result.brand = normalizeBrand(result.make, result.model);
  result.ratedLife = estimateRatedShutterLife(result.brand, result.model);

  const exifPtr = ifd0.entries[0x8769] ? entryUint(tiff, ifd0.entries[0x8769], le) : null;
  const exifIfd = exifPtr ? readIFD(tiff, 0, exifPtr, le, 0, tiff.length) : null;

  if (exifIfd) {
    result.lens = entryString(tiff, exifIfd.entries[0xA434]) || result.lens;
    result.dateTime = entryString(tiff, exifIfd.entries[0x9003]) || result.dateTime;
    const expRat = entryRational(tiff, exifIfd.entries[0x829A], le);
    if (expRat) result.exposure = formatExposureTime(expRat.value);
    const fnRat = entryRational(tiff, exifIfd.entries[0x829D], le);
    if (fnRat) result.aperture = formatFNumber(fnRat.value);
    const flRat = entryRational(tiff, exifIfd.entries[0x920A], le);
    if (flRat) result.focalLength = formatFocalLength(flRat.value);
    const iso = entryUint(tiff, exifIfd.entries[0x8827], le);
    if (iso) result.iso = iso;
  }

  // Honest brand boundaries before MakerNote decoding
  if (result.brand === 'Canon') {
    result.status = 'unsupported_canon_usb_required';
    result.note = 'Modern Canon EOS R / DSLR cameras omit shutter count from EXIF; use a USB/PTP tool (e.g. gphoto2 or Dire Studio ShutterCount).';
    return result;
  }

  if (result.brand === 'Ricoh' && /\bGR\b/i.test(result.model)) {
    result.status = 'unsupported_ricoh_gr';
    result.note = 'Ricoh GR cameras do not store shutter count in EXIF; check in-camera via the hardware display key combination.';
    return result;
  }

  const mnEnt = exifIfd ? exifIfd.entries[0x927C] : null;
  result.hasMakerNote = Boolean(mnEnt && mnEnt.length >= 16);

  if (result.brand === 'OM System / Olympus') {
    if (result.hasMakerNote) {
      result.olympusEquipment = inspectOlympusMakerNote(tiff, mnEnt, le);
      if (!result.lens && result.olympusEquipment.equipmentLensModel) {
        result.lens = result.olympusEquipment.equipmentLensModel;
      }
    }
    result.status = 'unsupported_olympus_service_menu';
    result.note = 'Olympus / OM System cameras do not write shutter count to EXIF; read the MS counter via the built-in service menu (Hold MENU + Power -> LCD Brightness -> Right, INFO, OK -> Up, Down, Left, Right, Shutter, Up -> Right to Page 2).';
    return result;
  }

  if (!result.hasMakerNote) {
    result.status = 'no_makernote';
    result.note = 'EXIF headers exist, but MakerNote (Tag 0x927C) is missing — typically stripped by Lightroom/Photoshop export or social compression.';
    return result;
  }

  let decoded = null;
  if (result.brand === 'Sony') {
    decoded = decodeSonyMakerNote(tiff, mnEnt, le, result.model);
  } else if (result.brand === 'Nikon') {
    decoded = decodeNikonMakerNote(tiff, mnEnt, le);
  } else if (result.brand === 'FUJIFILM') {
    decoded = decodeFujifilmMakerNote(tiff, mnEnt);
  } else if (result.brand === 'Pentax' || result.brand === 'Ricoh') {
    decoded = decodePentaxMakerNote(tiff, mnEnt, le);
  } else {
    // Fallback probe by MakerNote magic header when Make was altered
    const head12 = readRawAscii(tiff, mnEnt.offset, Math.min(12, mnEnt.length));
    if (head12.startsWith('Nikon\x00')) decoded = decodeNikonMakerNote(tiff, mnEnt, le);
    else if (head12.startsWith('FUJIFILM')) decoded = decodeFujifilmMakerNote(tiff, mnEnt);
    else if (head12.startsWith('SONY DSC ') || head12.startsWith('SONY CAM ')) decoded = decodeSonyMakerNote(tiff, mnEnt, le, result.model);
    else if (head12.startsWith('PENTAX \x00') || head12.startsWith('AOC\x00')) decoded = decodePentaxMakerNote(tiff, mnEnt, le);
  }

  if (!decoded) {
    result.status = 'unsupported_or_missing_tag';
    result.note = 'MakerNote is present, but no supported shutter count tag was found for this camera model/firmware.';
    return result;
  }

  if (decoded.statusOverride) {
    result.status = decoded.statusOverride;
    result.tagSource = decoded.tagSource;
    result.note = decoded.note;
    return result;
  }

  result.status = 'ok';
  result.count = decoded.count;
  result.totalImageCount = decoded.totalImageCount;
  result.countKind = decoded.countKind;
  result.efcs = decoded.efcs ?? null;
  result.tagSource = decoded.tagSource;
  result.note = decoded.note;
  return result;
}
