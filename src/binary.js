/**
 * Pure DataView/Uint8Array binary readers, TIFF IFD walker, and photo container extractors.
 * Runs identically in modern browsers and Node.js (>= 18) with zero dependencies.
 */

/** Byte sizes for TIFF 6.0 / EXIF 2.32 field types. */
export const TIFF_TYPE_SIZE = Object.freeze({
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  6: 1, // SBYTE
  7: 1, // UNDEFINED
  8: 2, // SSHORT
  9: 4, // SLONG
  10: 8, // SRATIONAL
  11: 4, // FLOAT
  12: 8, // DOUBLE
});

/**
 * Normalize ArrayBuffer, TypedArray, or Buffer into a Uint8Array view without copying.
 * @param {ArrayBuffer | ArrayBufferView} input
 * @returns {Uint8Array}
 */
export function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  throw new TypeError('Expected Uint8Array, Buffer, TypedArray, or ArrayBuffer');
}

export function readU16(u8, off, le) {
  if (off < 0 || off + 2 > u8.length) return 0;
  return le ? (u8[off] | (u8[off + 1] << 8)) : ((u8[off] << 8) | u8[off + 1]);
}

export function readU32(u8, off, le) {
  if (off < 0 || off + 4 > u8.length) return 0;
  if (le) {
    return (u8[off] | (u8[off + 1] << 8) | (u8[off + 2] << 16) | (u8[off + 3] << 24)) >>> 0;
  }
  return ((u8[off] << 24) | (u8[off + 1] << 16) | (u8[off + 2] << 8) | u8[off + 3]) >>> 0;
}

export function readI32(u8, off, le) {
  return readU32(u8, off, le) | 0;
}

export function readAscii(u8, off, len) {
  const end = Math.min(u8.length, off + len);
  let out = '';
  for (let i = Math.max(0, off); i < end; i++) {
    const ch = u8[i];
    if (ch === 0) break;
    out += String.fromCharCode(ch);
  }
  return out.trim();
}

export function readRawAscii(u8, off, len) {
  const end = Math.min(u8.length, off + len);
  let out = '';
  for (let i = Math.max(0, off); i < end; i++) {
    out += String.fromCharCode(u8[i]);
  }
  return out;
}

/**
 * Parse a single TIFF IFD table safely within bounds.
 * Returns { offset, count, entriesMap, entriesList, nextIfdOffset, nextIfdFieldOffset } or null.
 */
export function readIFD(u8, tiffStart, ifdRelOff, le, baseOffset = tiffStart, maxEnd = u8.length) {
  const base = baseOffset;
  const pos = base + ifdRelOff;
  const limit = Math.min(u8.length, maxEnd);
  if (pos < 0 || pos + 2 > limit) return null;

  let count = readU16(u8, pos, le);
  if (count === 0 || count > 512) return null;
  if (pos + 2 + count * 12 > limit) {
    count = Math.floor((limit - pos - 2) / 12);
    if (count <= 0) return null;
  }

  const entriesMap = Object.create(null);
  const entriesList = [];
  for (let i = 0; i < count; i++) {
    const entryOffset = pos + 2 + i * 12;
    const tag = readU16(u8, entryOffset, le);
    const type = readU16(u8, entryOffset + 2, le);
    const num = readU32(u8, entryOffset + 4, le);
    const unitSize = TIFF_TYPE_SIZE[type] || 1;
    const totalBytes = num * unitSize;

    let valueOffset;
    if (totalBytes <= 4) {
      valueOffset = entryOffset + 8;
    } else {
      const rel = readU32(u8, entryOffset + 8, le);
      valueOffset = base + rel;
    }

    const inBounds = valueOffset >= 0 && valueOffset <= limit;
    const available = inBounds ? Math.min(totalBytes, limit - valueOffset) : 0;
    const entry = {
      tag,
      type,
      count: num,
      entryOffset,
      rawValueFieldOffset: entryOffset + 8,
      offset: valueOffset,
      length: available,
      totalBytes,
    };
    entriesList.push(entry);
    if (inBounds) {
      entriesMap[tag] = entry;
    }
  }

  const nextIfdFieldOffset = pos + 2 + count * 12;
  const nextIfdOffset = nextIfdFieldOffset + 4 <= limit ? readU32(u8, nextIfdFieldOffset, le) : 0;

  return {
    offset: pos,
    count,
    entries: entriesMap,
    entriesList,
    nextIfdOffset,
    nextIfdFieldOffset,
  };
}

export function entryString(u8, ent) {
  if (!ent || ent.length <= 0) return '';
  return readAscii(u8, ent.offset, ent.length);
}

export function entryUint(u8, ent, le) {
  if (!ent || ent.length < 1) return null;
  if (ent.type === 3 && ent.length >= 2) return readU16(u8, ent.offset, le);
  if ((ent.type === 4 || ent.type === 9) && ent.length >= 4) return readU32(u8, ent.offset, le);
  if (ent.type === 1 && ent.length >= 1) return u8[ent.offset];
  if (ent.length >= 4) return readU32(u8, ent.offset, le);
  if (ent.length >= 2) return readU16(u8, ent.offset, le);
  return null;
}

export function entryRational(u8, ent, le) {
  if (!ent || ent.length < 8) return null;
  const signed = ent.type === 10;
  const num = signed ? readI32(u8, ent.offset, le) : readU32(u8, ent.offset, le);
  const den = signed ? readI32(u8, ent.offset + 4, le) : readU32(u8, ent.offset + 4, le);
  if (!den) return null;
  return { num, den, value: num / den };
}

export function entryRationalArray(u8, ent, le) {
  if (!ent || ent.length < 8 || ent.count < 1) return null;
  const maxItems = Math.min(ent.count, Math.floor(ent.length / 8), 16);
  const out = [];
  const signed = ent.type === 10;
  for (let i = 0; i < maxItems; i++) {
    const o = ent.offset + i * 8;
    const num = signed ? readI32(u8, o, le) : readU32(u8, o, le);
    const den = signed ? readI32(u8, o + 4, le) : readU32(u8, o + 4, le);
    out.push(den ? num / den : 0);
  }
  return out;
}

export function formatExposureTime(seconds) {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds >= 1) {
    return (Math.abs(seconds - Math.round(seconds)) < 0.01 ? Math.round(seconds) : Number(seconds.toFixed(1))) + 's';
  }
  return '1/' + Math.round(1 / seconds) + 's';
}

export function formatFNumber(fNumber) {
  if (!fNumber || !Number.isFinite(fNumber) || fNumber <= 0) return '';
  return 'f/' + fNumber.toFixed(2).replace(/\.?0+$/, '');
}

export function formatFocalLength(mm) {
  if (!mm || !Number.isFinite(mm) || mm <= 0) return '';
  const text = Math.abs(mm - Math.round(mm)) < 0.01
    ? String(Math.round(mm))
    : mm.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  return text + 'mm';
}

/**
 * Inspect JPEG segments (APP1 EXIF, APP1 XMP, APP2 ICC_PROFILE, SOF0-SOF3 dimensions).
 */
export function parseJpegSegments(u8) {
  if (u8.length < 4 || u8[0] !== 0xFF || u8[1] !== 0xD8) return null;
  let pos = 2;
  let width = null;
  let height = null;
  let exif = null;
  let hasIcc = false;
  const xmpSegments = [];

  while (pos + 4 <= u8.length) {
    if (u8[pos] !== 0xFF) {
      pos++;
      continue;
    }
    const markerStart = pos;
    while (pos < u8.length && u8[pos] === 0xFF) pos++;
    if (pos >= u8.length) break;
    const marker = u8[pos++];
    if (marker === 0xDA || marker === 0xD9) break; // SOS / EOI
    if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD8)) continue;
    if (pos + 2 > u8.length) break;
    const segLen = (u8[pos] << 8) | u8[pos + 1];
    if (segLen < 2 || pos + segLen > u8.length) break;

    const payloadStart = pos + 2;
    const payloadLen = segLen - 2;

    if (marker >= 0xC0 && marker <= 0xC3 && payloadLen >= 5 && width === null) {
      height = readU16(u8, payloadStart + 1, false);
      width = readU16(u8, payloadStart + 3, false);
    } else if (marker === 0xE1 && payloadLen >= 6) {
      if (readRawAscii(u8, payloadStart, 6) === 'Exif\x00\x00' && !exif) {
        const tiffStart = payloadStart + 6;
        const tiffEnd = payloadStart + payloadLen;
        exif = {
          markerStart,
          lenOffset: pos,
          payloadStart,
          payloadLen,
          tiffStart,
          tiffEnd,
          tiff: u8.subarray(tiffStart, tiffEnd),
        };
      } else if (payloadLen > 29 && readRawAscii(u8, payloadStart, 29) === 'http://ns.adobe.com/xap/1.0/\x00') {
        const xmlStart = payloadStart + 29;
        const xmlEnd = payloadStart + payloadLen;
        xmpSegments.push({
          markerStart,
          lenOffset: pos,
          xmlStart,
          xmlEnd,
          xmlText: new TextDecoder('utf-8', { fatal: false }).decode(u8.subarray(xmlStart, xmlEnd)),
        });
      }
    } else if (marker === 0xE2 && payloadLen >= 11 && readRawAscii(u8, payloadStart, 11) === 'ICC_PROFILE') {
      hasIcc = true;
    }

    pos += segLen;
  }

  return { container: 'JPEG', width, height, exif, xmpSegments, hasIcc };
}

/**
 * Extract embedded JPEG from Fujifilm RAF container (bytes 84..87 offset, 88..91 length, BE).
 */
export function extractRafJpeg(u8) {
  if (u8.length < 100 || readRawAscii(u8, 0, 15) !== 'FUJIFILMCCD-RAW') return null;
  const jpgOff = readU32(u8, 84, false);
  const jpgLen = readU32(u8, 88, false);
  if (jpgOff < 92 || jpgOff + 4 > u8.length) return null;
  const end = jpgLen > 0 ? Math.min(u8.length, jpgOff + jpgLen) : u8.length;
  const parsed = parseJpegSegments(u8.subarray(jpgOff, end));
  if (!parsed) return { container: 'RAF', exif: null, xmpSegments: [], hasIcc: false, width: null, height: null };
  return { ...parsed, container: 'RAF' };
}

/**
 * Parse Canon CR3 ISO BMFF container (moov -> Canon uuid 85c0b687... -> CMT1/CMT2 TIFF boxes).
 */
export function parseCanonCr3(u8) {
  if (u8.length < 24 || readRawAscii(u8, 4, 4) !== 'ftyp') return null;
  if (readRawAscii(u8, 8, 4) !== 'crx ') return null;

  const meta = { container: 'CR3', make: 'Canon', model: '', lens: '', dateTime: '', software: '' };

  function scanBoxes(start, end, depth) {
    if (depth > 4) return;
    let p = start;
    while (p + 8 <= end) {
      let sz = readU32(u8, p, false);
      const typ = readRawAscii(u8, p + 4, 4);
      let hdr = 8;
      if (sz === 1 && p + 16 <= end) {
        const hi = readU32(u8, p + 8, false);
        const lo = readU32(u8, p + 12, false);
        sz = hi * 4294967296 + lo;
        hdr = 16;
      } else if (sz === 0) {
        sz = end - p;
      }
      if (sz < hdr || p + sz > end) break;

      if (typ === 'moov') {
        scanBoxes(p + hdr, p + sz, depth + 1);
      } else if (
        typ === 'uuid' &&
        sz > hdr + 16 &&
        u8[p + hdr] === 0x85 &&
        u8[p + hdr + 1] === 0xC0 &&
        u8[p + hdr + 2] === 0xB6 &&
        u8[p + hdr + 3] === 0x87
      ) {
        scanBoxes(p + hdr + 16, p + sz, depth + 1);
      } else if (typ === 'CMT1' || typ === 'CMT2') {
        const tiff = u8.subarray(p + hdr, p + sz);
        if (tiff.length >= 16) {
          const le = tiff[0] === 0x49 && tiff[1] === 0x49;
          const be = tiff[0] === 0x4D && tiff[1] === 0x4D;
          if (le || be) {
            const ifd = readIFD(tiff, 0, readU32(tiff, 4, le), le, 0, tiff.length);
            if (ifd) {
              if (typ === 'CMT1') {
                meta.make = entryString(tiff, ifd.entries[0x010F]) || meta.make;
                meta.model = entryString(tiff, ifd.entries[0x0110]) || meta.model;
                meta.software = entryString(tiff, ifd.entries[0x0131]) || meta.software;
                meta.dateTime = entryString(tiff, ifd.entries[0x0132]) || meta.dateTime;
              } else {
                meta.lens = entryString(tiff, ifd.entries[0xA434]) || meta.lens;
                meta.dateTime = entryString(tiff, ifd.entries[0x9003]) || meta.dateTime;
              }
            }
          }
        }
      }
      p += sz;
    }
  }

  scanBoxes(0, u8.length, 0);
  return meta;
}

/**
 * Detect HEIC / HEIF ISO BMFF containers.
 */
export function isHeicContainer(u8) {
  if (u8.length < 16 || readRawAscii(u8, 4, 4) !== 'ftyp') return false;
  const brand = readRawAscii(u8, 8, 4);
  return brand === 'heic' || brand === 'heix' || brand === 'mif1' || brand === 'msf1' || brand === 'hevc';
}

/**
 * Detect PNG chunks (IHDR, eXIf, iCCP, tEXt, iTXt XMP).
 */
export function parsePngContainer(u8) {
  if (u8.length < 33 || u8[0] !== 0x89 || u8[1] !== 0x50 || u8[2] !== 0x4E || u8[3] !== 0x47) return null;
  let width = null;
  let height = null;
  let tiff = null;
  let hasIcc = false;
  const textChunks = Object.create(null);
  const xmpTexts = [];

  let p = 8;
  while (p + 12 <= u8.length) {
    const chunkLen = readU32(u8, p, false);
    const chunkType = readRawAscii(u8, p + 4, 4);
    const dataStart = p + 8;
    if (dataStart + chunkLen + 4 > u8.length) break;

    if (chunkType === 'IHDR' && chunkLen >= 8) {
      width = readU32(u8, dataStart, false);
      height = readU32(u8, dataStart + 4, false);
    } else if (chunkType === 'eXIf' && !tiff) {
      tiff = u8.subarray(dataStart, dataStart + chunkLen);
    } else if (chunkType === 'iCCP') {
      hasIcc = true;
    } else if (chunkType === 'tEXt') {
      const raw = new TextDecoder('latin1').decode(u8.subarray(dataStart, dataStart + chunkLen));
      const nul = raw.indexOf('\0');
      if (nul > 0) textChunks[raw.slice(0, nul)] = raw.slice(nul + 1);
    } else if (chunkType === 'iTXt') {
      const raw = new TextDecoder('utf-8', { fatal: false }).decode(u8.subarray(dataStart, dataStart + chunkLen));
      if (raw.startsWith('XML:com.adobe.xmp')) {
        const xmlStart = raw.indexOf('<');
        if (xmlStart >= 0) xmpTexts.push(raw.slice(xmlStart));
      }
    } else if (chunkType === 'IEND') {
      break;
    }

    p += 12 + chunkLen;
  }

  return { container: 'PNG', width, height, tiff, hasIcc, textChunks, xmpTexts };
}

/**
 * Detect direct TIFF-based RAW formats (ARW, NEF, DNG, PEF, ORF, RW2, CR2, SRW, TIFF).
 */
export function detectTiffContainer(u8, fileName = '') {
  if (u8.length < 16) return null;
  const le = u8[0] === 0x49 && u8[1] === 0x49;
  const be = u8[0] === 0x4D && u8[1] === 0x4D;
  if (!le && !be) return null;

  const magic = readU16(u8, 2, le);
  // 0x002A = standard TIFF/ARW/NEF/DNG/PEF/CR2, 0x4F52/0x5352 = Olympus ORF, 0x0055 = Panasonic RW2
  if (magic !== 0x002A && magic !== 0x4F52 && magic !== 0x5352 && magic !== 0x0055) return null;

  const ext = (fileName || '').split('.').pop().toUpperCase();
  let container = /^(ARW|NEF|DNG|PEF|ORF|RW2|CR2|SRW|TIF|TIFF)$/.test(ext) ? ext : 'TIFF/RAW';
  if (magic === 0x4F52 || magic === 0x5352) container = 'ORF';
  else if (magic === 0x0055) container = 'RW2';

  return { container, tiff: u8, littleEndian: le, magic };
}
