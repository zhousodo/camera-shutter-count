#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { inspectExif, parseShutterCount, stripJpegPrivacy } from '../src/index.js';

const USAGE = `camera-shutter-count — Zero-dependency local camera shutter count & EXIF privacy CLI

Usage:
  camera-shutter-count shutter <photo> [--json]
  camera-shutter-count inspect <photo> [--json]
  camera-shutter-count strip <input.jpg> <output.jpg> [--keep-thumbnail] [--json]
  camera-shutter-count <photo> [--json]      (shorthand for shutter + privacy summary)

Options:
  --json            Output machine-readable JSON
  --keep-thumbnail  Keep IFD1 embedded thumbnail when stripping GPS
  -h, --help        Show this help message
`;

const args = process.argv.slice(2);
if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
  process.stdout.write(USAGE);
  process.exit(0);
}

const asJson = args.includes('--json');
const keepThumbnail = args.includes('--keep-thumbnail');
const pos = args.filter((a) => !a.startsWith('-'));

const knownCmds = new Set(['shutter', 'inspect', 'strip']);
const cmd = knownCmds.has(pos[0]) ? pos[0] : 'auto';
const fileArg = cmd === 'auto' ? pos[0] : pos[1];
const outArg = cmd === 'strip' ? pos[2] : null;

if (!fileArg) {
  console.error('Error: missing input photo path.\n');
  process.stderr.write(USAGE);
  process.exit(1);
}

const bytes = fs.readFileSync(fileArg);
const baseName = path.basename(fileArg);

if (cmd === 'strip') {
  if (!outArg) {
    console.error('Error: strip requires <input.jpg> <output.jpg>');
    process.exit(1);
  }
  const res = stripJpegPrivacy(bytes, { stripGps: true, stripThumbnail: !keepThumbnail });
  fs.writeFileSync(outArg, res.bytes);
  if (asJson) {
    console.log(JSON.stringify({
      input: fileArg,
      output: outArg,
      removedGps: res.removedGps,
      removedExifGps: res.removedExifGps,
      removedXmpGps: res.removedXmpGps,
      removedThumbnail: res.removedThumbnail,
      preservedCameraExif: res.preservedCameraExif,
      preservedIcc: res.preservedIcc,
      bytesWritten: res.bytes.length,
    }, null, 2));
  } else {
    console.log(`Saved cleaned JPEG -> ${outArg} (${res.bytes.length} bytes)`);
    console.log(`  GPS removed:       ${res.removedGps ? 'YES' : 'no GPS found'}`);
    console.log(`  IFD1 thumb wiped:  ${res.removedThumbnail ? 'YES' : 'none / kept'}`);
    console.log(`  Camera EXIF kept:  ${res.preservedCameraExif ? 'YES' : 'no'}`);
    console.log(`  ICC profile kept:  ${res.preservedIcc ? 'YES' : 'none'}`);
  }
  process.exit(0);
}

if (cmd === 'inspect') {
  const exif = inspectExif(bytes);
  if (asJson) {
    console.log(JSON.stringify(exif, null, 2));
  } else {
    console.log(`File:       ${baseName} (${exif.format}, ${exif.fileSize} bytes)`);
    console.log(`Camera:     ${[exif.fields.make, exif.fields.model].filter(Boolean).join(' ') || '(none)'}`);
    console.log(`Lens:       ${exif.fields.lensModel || '(none)'}`);
    console.log(`Settings:   ${[exif.fields.focalLength, exif.fields.fNumber, exif.fields.exposureTime, exif.fields.iso ? 'ISO ' + exif.fields.iso : ''].filter(Boolean).join(' · ') || '(none)'}`);
    console.log(`GPS:        ${exif.hasGps ? JSON.stringify(exif.gps) : 'None'}`);
    console.log(`IFD1 Thumb: ${exif.hasEmbeddedThumbnail ? 'PRESENT (cropped preview leak risk)' : 'None'}`);
    console.log(`ICC:        ${exif.hasIccProfile ? 'Present' : 'None'}`);
    console.log(`Risk:       ${exif.privacyRisk.toUpperCase()}`);
  }
  process.exit(0);
}

const shutter = parseShutterCount(bytes, baseName);
const privacy = cmd === 'auto' ? inspectExif(bytes) : null;

if (asJson) {
  console.log(JSON.stringify(privacy ? { shutter, privacy } : shutter, null, 2));
} else {
  console.log(`File:          ${baseName} (${shutter.container || 'unknown'}, ${shutter.fileSize} bytes)`);
  console.log(`Camera:        ${[shutter.brand, shutter.model].filter(Boolean).join(' · ') || '(unknown)'}`);
  if (shutter.lens) console.log(`Lens:          ${shutter.lens}`);
  console.log(`Status:        ${shutter.status}`);
  console.log(`Shutter Count: ${shutter.count !== null ? shutter.count.toLocaleString('en-US') : 'N/A'}`);
  if (shutter.totalImageCount !== null) console.log(`Total Images:  ${shutter.totalImageCount.toLocaleString('en-US')}`);
  if (shutter.tagSource) console.log(`Tag Source:    ${shutter.tagSource}`);
  if (shutter.note) console.log(`Note:          ${shutter.note}`);
  if (privacy) {
    console.log(`Privacy Risk:  ${privacy.privacyRisk.toUpperCase()} (GPS: ${privacy.hasGps ? 'YES' : 'no'}, IFD1 thumb: ${privacy.hasEmbeddedThumbnail ? 'YES' : 'no'})`);
  }
}
