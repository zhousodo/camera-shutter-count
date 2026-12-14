import { performance } from 'node:perf_hooks';
import { encipherSony, inspectExif, parseShutterCount, stripJpegPrivacy } from '../src/index.js';
import {
  buildNikonType3MakerNote,
  buildPrivacyTestJpeg,
  buildSimpleTiff,
  wrapJpegWithTiff,
  writeU32,
} from './fixtures.js';

const sonyPlain = new Uint8Array(0x200);
writeU32(sonyPlain, 0x003A, 14285, true);
const sonyJpg = wrapJpegWithTiff(buildSimpleTiff({ make: 'SONY', model: 'ILCE-7M4', sonyTag9050: encipherSony(sonyPlain) }));
const nikonNef = buildSimpleTiff({ make: 'NIKON CORPORATION', model: 'NIKON Z 6_2', makerNote: buildNikonType3MakerNote(28940) });
const gpsJpg = buildPrivacyTestJpeg();

const RUNS = 5000;
function bench(name, fn) {
  for (let i = 0; i < 200; i++) fn(); // warmup
  const t0 = performance.now();
  for (let i = 0; i < RUNS; i++) fn();
  const ms = performance.now() - t0;
  console.log(`${name.padEnd(36)} ${((ms / RUNS) * 1000).toFixed(2)} µs/op (${Math.round((RUNS / ms) * 1000).toLocaleString('en-US')} ops/sec)`);
}

bench('parseShutterCount (Sony 0x9050)', () => parseShutterCount(sonyJpg, 'a7m4.jpg'));
bench('parseShutterCount (Nikon 0x00A7)', () => parseShutterCount(nikonNef, 'z6ii.nef'));
bench('inspectExif (GPS + XMP + IFD1)', () => inspectExif(gpsJpg));
bench('stripJpegPrivacy (GPS + IFD1)', () => stripJpegPrivacy(gpsJpg));
