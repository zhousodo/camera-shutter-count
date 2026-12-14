/**
 * Zero-upload EXIF / XMP / GPS / IFD1 privacy inspector and lossless binary JPEG privacy stripper.
 * Strips GPS coordinates (EXIF GPSInfo 0x8825 + XMP exif:GPS*) and optional embedded IFD1
 * thumbnails in-place without re-encoding JPEG pixels or altering ICC color profiles.
 */

import {
  TIFF_TYPE_SIZE,
  entryRational,
  entryRationalArray,
  entryString,
  entryUint,
  formatExposureTime,
  formatFNumber,
  formatFocalLength,
  isHeicContainer,
  parseJpegSegments,
  parsePngContainer,
  readIFD,
  readU32,
  toUint8Array,
} from './binary.js';

function dmsToDecimal(dms, ref) {
  if (!dms || dms.length < 3) return null;
  let val = dms[0] + dms[1] / 60 + dms[2] / 3600;
  if (ref === 'S' || ref === 'W') val = -val;
  return Number(val.toFixed(6));
}

function formatDms(dms, ref) {
  if (!dms || dms.length < 3) return '';
  return `${Math.floor(dms[0])}°${Math.floor(dms[1])}'${dms[2].toFixed(2)}" ${ref || ''}`.trim();
}

function parseXmpGps(xmlTexts) {
  const joined = xmlTexts.join('\n');
  const latAttr = joined.match(/exif:GPSLatitude\s*=\s*"([^"]+)"/i) || joined.match(/<exif:GPSLatitude[^>]*>([^<]+)<\/exif:GPSLatitude>/i);
  const lonAttr = joined.match(/exif:GPSLongitude\s*=\s*"([^"]+)"/i) || joined.match(/<exif:GPSLongitude[^>]*>([^<]+)<\/exif:GPSLongitude>/i);
  const altAttr = joined.match(/exif:GPSAltitude\s*=\s*"([^"]+)"/i) || joined.match(/<exif:GPSAltitude[^>]*>([^<]+)<\/exif:GPSAltitude>/i);
  if (!latAttr && !lonAttr) return null;
  return {
    source: 'XMP',
    latRaw: latAttr ? latAttr[1].trim() : '',
    lonRaw: lonAttr ? lonAttr[1].trim() : '',
    altitudeRaw: altAttr ? altAttr[1].trim() : '',
  };
}

function parseTiffMetadata(tiff) {
  if (!tiff || tiff.length < 16) return null;
  const le = tiff[0] === 0x49 && tiff[1] === 0x49;
  const be = tiff[0] === 0x4D && tiff[1] === 0x4D;
  if (!le && !be) return null;

  const ifd0Off = readU32(tiff, 4, le);
  const ifd0 = readIFD(tiff, 0, ifd0Off, le, 0, tiff.length);
  if (!ifd0) return null;

  const exifPtr = ifd0.entries[0x8769] ? entryUint(tiff, ifd0.entries[0x8769], le) : null;
  const exifIfd = exifPtr ? readIFD(tiff, 0, exifPtr, le, 0, tiff.length) : null;

  const gpsPtr = ifd0.entries[0x8825] ? entryUint(tiff, ifd0.entries[0x8825], le) : null;
  const gpsIfd = gpsPtr ? readIFD(tiff, 0, gpsPtr, le, 0, tiff.length) : null;

  const ifd1 = ifd0.nextIfdOffset > 0 && ifd0.nextIfdOffset < tiff.length
    ? readIFD(tiff, 0, ifd0.nextIfdOffset, le, 0, tiff.length)
    : null;

  const hasEmbeddedThumbnail = Boolean(
    ifd1 && (ifd1.entries[0x0201] || ifd1.entries[0x0111] || ifd1.count > 0)
  );

  let gps = null;
  if (gpsIfd) {
    const latArr = entryRationalArray(tiff, gpsIfd.entries[0x0002], le);
    const lonArr = entryRationalArray(tiff, gpsIfd.entries[0x0004], le);
    const latRef = entryString(tiff, gpsIfd.entries[0x0001]) || 'N';
    const lonRef = entryString(tiff, gpsIfd.entries[0x0003]) || 'E';
    const altRat = entryRational(tiff, gpsIfd.entries[0x0006], le);
    const altRef = entryUint(tiff, gpsIfd.entries[0x0005], le);
    if (latArr && lonArr) {
      let altitude = altRat ? Number(altRat.value.toFixed(2)) : null;
      if (altitude !== null && altRef === 1) altitude = -altitude;
      gps = {
        source: 'EXIF GPSInfo',
        latitude: dmsToDecimal(latArr, latRef),
        longitude: dmsToDecimal(lonArr, lonRef),
        latitudeDms: formatDms(latArr, latRef),
        longitudeDms: formatDms(lonArr, lonRef),
        altitude,
        dateStamp: entryString(tiff, gpsIfd.entries[0x001D]),
      };
    }
  }

  const fNumRat = exifIfd ? entryRational(tiff, exifIfd.entries[0x829D], le) : null;
  const expRat = exifIfd ? entryRational(tiff, exifIfd.entries[0x829A], le) : null;
  const flRat = exifIfd ? entryRational(tiff, exifIfd.entries[0x920A], le) : null;

  return {
    littleEndian: le,
    ifd0,
    exifIfd,
    gpsIfd,
    ifd1,
    hasEmbeddedThumbnail,
    gps,
    fields: {
      make: entryString(tiff, ifd0.entries[0x010F]),
      model: entryString(tiff, ifd0.entries[0x0110]),
      software: entryString(tiff, ifd0.entries[0x0131]),
      orientation: entryUint(tiff, ifd0.entries[0x0112], le),
      lensModel: exifIfd ? entryString(tiff, exifIfd.entries[0xA434]) : '',
      fNumber: fNumRat ? formatFNumber(fNumRat.value) : '',
      exposureTime: expRat ? formatExposureTime(expRat.value) : '',
      iso: exifIfd ? entryUint(tiff, exifIfd.entries[0x8827], le) : null,
      focalLength: flRat ? formatFocalLength(flRat.value) : '',
      focalLength35mm: exifIfd ? entryUint(tiff, exifIfd.entries[0xA405], le) : null,
      dateTimeOriginal: (exifIfd && entryString(tiff, exifIfd.entries[0x9003])) || entryString(tiff, ifd0.entries[0x0132]),
      bodySerial: exifIfd ? entryString(tiff, exifIfd.entries[0xA431]) : '',
      lensSerial: exifIfd ? entryString(tiff, exifIfd.entries[0xA435]) : '',
    },
  };
}

/**
 * Inspect EXIF, XMP, ICC profile, GPS exposure, serial numbers, and IFD1 thumbnail presence.
 * @param {ArrayBuffer | ArrayBufferView} input
 */
export function inspectExif(input) {
  const u8 = toUint8Array(input);
  const out = {
    format: 'UNKNOWN',
    width: null,
    height: null,
    fileSize: u8.length,
    hasExif: false,
    hasXmp: false,
    hasIccProfile: false,
    hasGps: false,
    hasEmbeddedThumbnail: false,
    hasSerialNumber: false,
    privacyRisk: 'low',
    gps: null,
    fields: {
      make: '',
      model: '',
      software: '',
      orientation: null,
      lensModel: '',
      fNumber: '',
      exposureTime: '',
      iso: null,
      focalLength: '',
      focalLength35mm: null,
      dateTimeOriginal: '',
      bodySerial: '',
      lensSerial: '',
    },
  };

  if (u8.length < 16) return out;
  if (isHeicContainer(u8)) {
    out.format = 'HEIC/HEIF';
    return out;
  }

  let tiffMeta = null;
  let xmpTexts = [];

  const jpg = parseJpegSegments(u8);
  if (jpg) {
    out.format = 'JPEG';
    out.width = jpg.width;
    out.height = jpg.height;
    out.hasIccProfile = jpg.hasIcc;
    xmpTexts = jpg.xmpSegments.map((s) => s.xmlText);
    out.hasXmp = xmpTexts.length > 0;
    if (jpg.exif) tiffMeta = parseTiffMetadata(jpg.exif.tiff);
  } else {
    const png = parsePngContainer(u8);
    if (png) {
      out.format = 'PNG';
      out.width = png.width;
      out.height = png.height;
      out.hasIccProfile = png.hasIcc;
      xmpTexts = png.xmpTexts;
      out.hasXmp = xmpTexts.length > 0;
      if (png.tiff) tiffMeta = parseTiffMetadata(png.tiff);
    }
  }

  if (tiffMeta) {
    out.hasExif = true;
    out.fields = tiffMeta.fields;
    out.hasEmbeddedThumbnail = tiffMeta.hasEmbeddedThumbnail;
    out.hasSerialNumber = Boolean(tiffMeta.fields.bodySerial || tiffMeta.fields.lensSerial);
    if (tiffMeta.gps) {
      out.hasGps = true;
      out.gps = tiffMeta.gps;
    }
  }

  if (!out.hasGps && xmpTexts.length > 0) {
    const xmpGps = parseXmpGps(xmpTexts);
    if (xmpGps) {
      out.hasGps = true;
      out.gps = xmpGps;
    }
  }

  if (out.hasGps) out.privacyRisk = 'high';
  else if (out.hasEmbeddedThumbnail || out.hasSerialNumber) out.privacyRisk = 'moderate';
  else out.privacyRisk = 'low';

  return out;
}

/**
 * Losslessly strip GPS (EXIF GPSInfo 0x8825 + XMP exif:GPS*) and optionally embedded IFD1
 * thumbnails from a JPEG buffer WITHOUT re-encoding pixels or touching camera EXIF / ICC profiles.
 *
 * @param {ArrayBuffer | ArrayBufferView} input
 * @param {{ stripGps?: boolean; stripThumbnail?: boolean }} [options]
 */
export function stripJpegPrivacy(input, options = {}) {
  const { stripGps = true, stripThumbnail = true } = options;
  const orig = toUint8Array(input);
  const jpg = parseJpegSegments(orig);
  if (!jpg) {
    throw new Error('stripJpegPrivacy only accepts valid JPEG buffers');
  }

  const out = new Uint8Array(orig);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  let removedGps = false;
  let removedXmpGps = false;
  let removedThumbnail = false;

  if (jpg.exif) {
    const tStart = jpg.exif.tiffStart;
    const tEnd = jpg.exif.tiffEnd;
    const tiffSlice = out.subarray(tStart, tEnd);
    const meta = parseTiffMetadata(tiffSlice);

    if (meta && meta.ifd0) {
      const le = meta.littleEndian;
      const ifd0 = meta.ifd0;

      // 1. Strip embedded IFD1 thumbnail first (while nextIfdFieldOffset is at original position)
      if (stripThumbnail && meta.ifd1) {
        const ifd1 = meta.ifd1;
        // Zero embedded JPEG thumbnail payload (0x0201 offset + 0x0202 length) if present
        const thumbOffEnt = ifd1.entries[0x0201];
        const thumbLenEnt = ifd1.entries[0x0202];
        if (thumbOffEnt && thumbLenEnt) {
          const tOff = entryUint(tiffSlice, thumbOffEnt, le);
          const tLen = entryUint(tiffSlice, thumbLenEnt, le);
          if (tOff !== null && tLen !== null && tOff > 0 && tStart + tOff + tLen <= tEnd) {
            out.fill(0, tStart + tOff, tStart + tOff + tLen);
          }
        }
        // Zero IFD1 entry table itself
        const ifd1StartAbs = tStart + ifd1.offset;
        const ifd1EndAbs = Math.min(tEnd, ifd1StartAbs + 2 + ifd1.count * 12 + 4);
        out.fill(0, ifd1StartAbs, ifd1EndAbs);
        // Unlink IFD1 by setting IFD0's nextIfdOffset = 0
        if (tStart + ifd0.nextIfdFieldOffset + 4 <= tEnd) {
          view.setUint32(tStart + ifd0.nextIfdFieldOffset, 0, le);
        }
        removedThumbnail = true;
      }

      // 2. Strip EXIF GPSInfo (0x8825) + zero GPS IFD and out-of-line rational/ASCII payloads
      if (stripGps) {
        const gpsIdx = ifd0.entriesList.findIndex((e) => e.tag === 0x8825);
        if (gpsIdx >= 0) {
          const gpsIfd = meta.gpsIfd;
          if (gpsIfd && gpsIfd.count > 0) {
            for (const ge of gpsIfd.entriesList) {
              const unit = TIFF_TYPE_SIZE[ge.type] || 1;
              const byteCount = unit * ge.count;
              if (byteCount > 4) {
                const rel = readU32(tiffSlice, ge.rawValueFieldOffset, le);
                const absPos = tStart + rel;
                if (absPos >= tStart && absPos + byteCount <= tEnd) {
                  out.fill(0, absPos, absPos + byteCount);
                }
              }
            }
            const gStart = tStart + gpsIfd.offset;
            const gEnd = Math.min(tEnd, gStart + 2 + gpsIfd.count * 12 + 4);
            out.fill(0, gStart, gEnd);
          }

          // Shift remaining IFD0 entries left by 12 bytes + carry updated nextIfdOffset so all other TIFF offsets stay 100% valid
          const entryAbs = tStart + ifd0.entriesList[gpsIdx].entryOffset;
          const nextIfdAbs = tStart + ifd0.nextIfdFieldOffset;
          const tailLen = (nextIfdAbs + 4) - (entryAbs + 12);
          for (let i = 0; i < tailLen; i++) {
            out[entryAbs + i] = out[entryAbs + 12 + i];
          }
          out.fill(0, nextIfdAbs + 4 - 12, nextIfdAbs + 4);
          view.setUint16(tStart + ifd0.offset, ifd0.count - 1, le);
          removedGps = true;
        }
      }
    }
  }

  // 3. Redact XMP exif:GPS* tags/attributes in place with spaces (preserves byte offsets)
  if (stripGps && jpg.xmpSegments.length > 0) {
    for (const seg of jpg.xmpSegments) {
      const xmlBytes = out.subarray(seg.xmlStart, seg.xmlEnd);
      const xmlText = new TextDecoder('latin1').decode(xmlBytes);
      const cleaned = xmlText
        .replace(/exif:GPS[A-Za-z0-9_]+\s*=\s*"[^"]*"/gi, (m) => ' '.repeat(m.length))
        .replace(/<exif:GPS[A-Za-z0-9_]+[^>]*>[\s\S]*?<\/exif:GPS[A-Za-z0-9_]+>/gi, (m) => ' '.repeat(m.length));
      if (cleaned !== xmlText && cleaned.length === xmlText.length) {
        for (let i = 0; i < cleaned.length; i++) {
          out[seg.xmlStart + i] = cleaned.charCodeAt(i) & 0xFF;
        }
        removedXmpGps = true;
      }
    }
  }

  const after = inspectExif(out);
  return {
    bytes: out,
    removedGps: removedGps || removedXmpGps,
    removedExifGps: removedGps,
    removedXmpGps,
    removedThumbnail,
    preservedCameraExif: after.hasExif,
    preservedIcc: after.hasIccProfile,
  };
}
