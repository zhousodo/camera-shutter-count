# camera-shutter-count

**Zero-dependency, zero-upload camera shutter count parser (Sony, Nikon, Fujifilm, Pentax + Olympus/Canon boundary detection) and lossless JPEG GPS + IFD1 thumbnail privacy stripper — runs locally in Browser & Node.js.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](package.json)
[![Node.js](https://img.shields.io/badge/node-%3E%3D18-339933.svg)](package.json)
[![Try Online](https://img.shields.io/badge/Try%20Online-Free%20Browser%20Lab-E5A93B.svg)](https://cameraworkflow.com/lab/shutter-count/)

> **Try the free hosted browser edition (zero uploads, no login):** [https://cameraworkflow.com/lab/shutter-count/](https://cameraworkflow.com/lab/shutter-count/) ([简体中文镜像](https://lenscript.cn/lab/shutter-count/))
> **Sister privacy tool — AI Metadata & C2PA Lossless Remover:** [https://cameraworkflow.com/lab/ai-metadata-remover/](https://cameraworkflow.com/lab/ai-metadata-remover/)

---

## Why This Exists

Checking shutter actuations on a used camera body or inspecting GPS metadata usually forces photographers to upload 40–80 MB RAW/JPEG files (containing home GPS coordinates, camera serial numbers, and embedded EXIF thumbnails) to ad-heavy third-party servers.

`camera-shutter-count` parses EXIF/TIFF/MakerNote binary structures directly from an `ArrayBuffer`, `Uint8Array`, or Node `Buffer` in pure JavaScript/TypeScript with **zero external runtime dependencies** and **zero network requests**.

- **Runs anywhere**: Browser ESM (`<script type="module">`), Vite/Next.js, Node.js >= 18, and built-in zero-dep CLI.
- **Strict TypeScript definitions** included (`types/index.d.ts`).
- **Honest hardware boundaries**: Never fabricates counts for cameras that omit EXIF shutter counts (Canon EOS R / CR3, Olympus / OM System, Ricoh GR, Nikon Z9/Z8 shutterless bodies).
- **Lossless JPEG privacy stripping**: Removes EXIF `GPSInfo` (`0x8825`), redacts XMP `exif:GPS*`, and wipes embedded `IFD1` preview thumbnails in-place — without re-encoding JPEG pixels or touching camera EXIF or Display P3 / Adobe RGB ICC color profiles.

---

## Camera & Format Support Matrix

| Brand | Containers | EXIF / MakerNote Spec | Status & Honest Notes |
|---|---|---|---|
| **Sony** | `.ARW`, `.JPG` | MakerNote `0x9050` (and `0x2010` fallback), deciphered via exact ExifTool bijection inverse of `c = (b^3) % 249` (`b < 249`) across `Tag9050a` (`0x0032`), `Tag9050b` (`0x003A` + total), `Tag9050c` (`0x003A` + `0x0050`), and `Tag9050d` (`0x000A`: α6700, α7C II, α7CR, α9 III, ZV-E1) + `0x201A` EFCS flag | **Supported** (mechanical shutter count + total count where present) |
| **Nikon** | `.NEF`, `.JPG`, `.TIF` | Type 3 MakerNote (`Nikon\0` + embedded TIFF) Tag `0x00A7` (`ShutterCount`) + legacy `0x00A5 + 0x00A6` fallback | **Supported** (honestly detects `0xFFFFF7FF` `n/a` sentinel on shutterless Z9/Z8) |
| **Fujifilm** | `.RAF`, `.JPG` | Embedded JPEG extraction from `FUJIFILMCCD-RAW` (bytes `84..87` BE) + MakerNote Tag `0x1438` (`ImageCount`, `& 0x7FFF` on `uint16`) | **Supported** (older firmware may omit or reset `0x1438`) |
| **Pentax** | `.PEF`, `.DNG`, `.JPG` | `PENTAX \0` / `AOC\0` MakerNote Tag `0x005D` (`CryptShutterCount` XOR `PentaxDate 0x0006` and `~PentaxTime 0x0007`) | **Supported** |
| **Olympus / OM System** | `.ORF` (`0x4F52`/`0x5352`), `.JPG` | Parses MakerNote Equipment SubIFD (`0x2010`: serial & lens metadata) | **Honest boundary** (`unsupported_olympus_service_menu`): Olympus/OM bodies do not store shutter count in EXIF; returns built-in service-menu steps (`MS` counter) |
| **Canon** | `.CR3` (ISO BMFF `moov/uuid/CMT1+CMT2`), `.CR2`, `.JPG` | Extracts body/lens/date cleanly from CR3/CR2/JPEG | **Honest boundary** (`unsupported_canon_usb_required`): modern EOS R / DSLR bodies omit shutter count from EXIF; USB/PTP required (`gphoto2` / Dire Studio ShutterCount) |
| **Ricoh GR** | `.DNG`, `.JPG` | Detects Ricoh GR bodies | **Honest boundary** (`unsupported_ricoh_gr`): read in-camera via display key combo |
| **Privacy Inspector & Stripper** | `.JPG` (strip + inspect), `.PNG` / `.HEIC` (inspect) | EXIF `GPSInfo 0x8825`, XMP `exif:GPS*`, `IFD1` embedded thumbnail (`0x0201`/`0x0202`), `APP2 ICC_PROFILE`, serial tags (`0xA431`/`0xA435`) | **Supported** (lossless binary in-place strip for JPEG) |

---

## Quick Start

### JavaScript / TypeScript (Browser & Node.js)

```ts
import {
  parseShutterCount,
  inspectExif,
  stripJpegPrivacy,
} from 'camera-shutter-count';

// Works with File.arrayBuffer() in browsers or fs.readFileSync() in Node.js
const shutter = parseShutterCount(bytes, 'DSC01428.ARW');
console.log(shutter.status, shutter.count, shutter.tagSource);
// -> 'ok' 14285 'Sony MakerNote 0x9050 (Tag9050c @ 0x003a)'

// Inspect GPS coordinates, serial numbers, ICC profile & hidden IFD1 thumbnail
const audit = inspectExif(jpegBytes);
console.log(audit.privacyRisk, audit.hasGps, audit.hasEmbeddedThumbnail);

// Losslessly strip GPS + IFD1 thumbnail in-place (0 re-encoding, keeps camera EXIF & ICC)
const cleaned = stripJpegPrivacy(jpegBytes, {
  stripGps: true,
  stripThumbnail: true,
});
// cleaned.bytes is a Uint8Array ready to download or save
```

### Zero-Dependency CLI

```bash
# Shutter count + privacy summary
node bin/camera-shutter-count.mjs photo.NEF

# Machine-readable JSON shutter count
node bin/camera-shutter-count.mjs shutter photo.ARW --json

# Inspect GPS, serial numbers, ICC profile & IFD1 thumbnail exposure
node bin/camera-shutter-count.mjs inspect photo.jpg

# Losslessly strip GPS + hidden IFD1 thumbnail without re-encoding pixels
node bin/camera-shutter-count.mjs strip input.jpg output-clean.jpg
```

### Browser Local Demo

Open `examples/browser-demo.html` via any local static server (e.g., `npx serve .`) to test drag-and-drop parsing and lossless GPS/IFD1 stripping directly in your browser.

---

## Benchmarks

Measured locally on Node.js v22.20.0 (`npm run bench`, 5,000 iterations after warmup, zero external dependencies):

| Operation | Latency | Throughput |
|---|---:|---:|
| `parseShutterCount` (Sony Tag `0x9050` cipher + IFD walk) | ~9.0 µs/op | ~111,600 ops/sec |
| `parseShutterCount` (Nikon Type 3 Tag `0x00A7` NEF) | ~9.3 µs/op | ~107,800 ops/sec |
| `inspectExif` (JPEG EXIF + GPS + XMP + IFD1 + ICC) | ~12.2 µs/op | ~81,700 ops/sec |
| `stripJpegPrivacy` (Lossless in-place EXIF/XMP GPS + IFD1 wipe) | ~20.0 µs/op | ~49,900 ops/sec |

Run locally:

```bash
npm test   # 11 zero-dependency binary unit & CLI tests via node --test
npm run bench
```

---

## Ecosystem — Online Photography Lab Matrix (Zero Upload, No Login)

Maintained by **[Lenscript (光子方程) / CameraWorkflow.com](https://cameraworkflow.com/)**, an independent developer team building local-first photography tools with zero cloud uploads and no mandatory subscriptions. While `camera-shutter-count` focuses strictly on MakerNote shutter decoding and lossless EXIF/XMP GPS + IFD1 thumbnail stripping, our hosted browser labs cover the full photo metadata & color workflow:

| Hosted Browser Lab | What It Runs Locally in Browser Memory | Direct Canonical URL |
|---|---|---|
| **Shutter Count Checker** | Sony (`0x9050`), Nikon (`0x00A7`), Fujifilm (`0x1438`), Pentax (`0x005D`) + Canon/Olympus/Ricoh honest boundaries | [cameraworkflow.com/lab/shutter-count/](https://cameraworkflow.com/lab/shutter-count/) ([中文](https://lenscript.cn/lab/shutter-count/)) |
| **AI Metadata & C2PA Lossless Remover** | Surgical JPEG `APP11` C2PA JUMBF & IPTC `DigitalSourceType` removal without DCT re-encoding | [cameraworkflow.com/lab/ai-metadata-remover/](https://cameraworkflow.com/lab/ai-metadata-remover/) |
| **Instagram False "AI Info" Fix Lab** | Dedicated workflow guide & lossless scrubber for real camera shots flagged "Made with AI" on Instagram | [cameraworkflow.com/lab/ai-metadata-remover/instagram/](https://cameraworkflow.com/lab/ai-metadata-remover/instagram/) |
| **C2PA Content Credentials Inspector & Remover** | Binary JUMBF `jumb`/`c2as`/`c2cs` & PNG `caBX` provenance inspection and clean stripping | [cameraworkflow.com/lab/ai-metadata-remover/c2pa/](https://cameraworkflow.com/lab/ai-metadata-remover/c2pa/) |
| **ComfyUI / AI Workflow Metadata Stripper** | Clean PNG `tEXt`/`iTXt`/`zTXt` prompt & workflow chunks locally without pixel loss | [cameraworkflow.com/lab/ai-metadata-remover/comfyui/](https://cameraworkflow.com/lab/ai-metadata-remover/comfyui/) |
| **EXIF, GPS & IFD1 Privacy Inspector** | Inspect camera EXIF, serial numbers, ICC profiles & strip GPS + hidden uncropped IFD1 thumbnails | [cameraworkflow.com/lab/exif/](https://cameraworkflow.com/lab/exif/) |
| **All 18+ Free Photography Lab Tools** | Nikon `.NP3/.YF4` converter, 8 kHz shutter sound maker, RAW-to-JPG, sensor dust test & NOAA sun planner | [cameraworkflow.com/lab/](https://cameraworkflow.com/lab/) ([简体中文官网](https://lenscript.cn/)) |

### Companion Local-First Studios & Mobile Monitors

- **LUTsHub — Free `.cube` Film LUTs & Browser-Local 3D LUT Preview (10 free LUTs with no sign-up, 182 looks, 45 camera Logs; optional `$4.99` / `$19.99` one-time buyout)**: [https://lutshub.com/free-luts](https://lutshub.com/free-luts) · [Chinese Edition (ToneDeck 2.0)](https://tonedeck.lenscript.cn/zh)
- **FocaFrame — Rust/WASM Local EXIF Photo Border Studio (55 styles, auto GPS + IFD1 strip)**: [https://mark.lenscript.cn/en/](https://mark.lenscript.cn/en/) · [iOS App Store](https://apps.apple.com/app/id6832382348)
- **Zimuth (Nikon Z Monitor) & Zlens (Multi-Brand Camera Monitor)**: [Zimuth (`id6840709103`)](https://apps.apple.com/app/id6840709103) · [Zlens (`id6829698468`)](https://apps.apple.com/app/id6829698468) · [SolPin Sun Planner (`id6839016077`)](https://apps.apple.com/app/id6839016077)

---

## License

[MIT](LICENSE) © 2026 Lenscript (光子方程). Independent open-source library; not affiliated with or endorsed by Sony, Nikon, Fujifilm, Pentax, Ricoh, Olympus/OM Digital Solutions, or Canon.
