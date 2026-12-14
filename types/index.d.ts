export type ShutterStatus =
  | 'ok'
  | 'nikon_shutterless'
  | 'unsupported_canon_usb_required'
  | 'unsupported_olympus_service_menu'
  | 'unsupported_ricoh_gr'
  | 'unsupported_or_missing_tag'
  | 'heic_unsupported'
  | 'no_exif'
  | 'no_makernote'
  | 'invalid_file';

export type ShutterCountKind = 'mechanical' | 'total' | 'image_count' | null;

export interface RatedShutterLife {
  rated: number;
  tier: 'electronic' | 'flagship' | 'pro' | 'enthusiast' | 'entry' | 'standard';
  note: string;
}

export interface OlympusEquipmentMetadata {
  equipmentSerial: string;
  equipmentLensModel: string;
  equipmentCameraType: string;
}

export interface ShutterCountResult {
  status: ShutterStatus;
  count: number | null;
  totalImageCount: number | null;
  countKind: ShutterCountKind;
  efcs: boolean | null;
  brand: string;
  make: string;
  model: string;
  lens: string;
  dateTime: string;
  software: string;
  exposure: string;
  aperture: string;
  iso: number | null;
  focalLength: string;
  container: string;
  tagSource: string;
  note: string;
  ratedLife: RatedShutterLife | null;
  olympusEquipment: OlympusEquipmentMetadata | null;
  fileName: string;
  fileSize: number;
  hasExif: boolean;
  hasMakerNote: boolean;
}

export interface ExifGpsInfo {
  source: 'EXIF GPSInfo';
  latitude: number | null;
  longitude: number | null;
  latitudeDms: string;
  longitudeDms: string;
  altitude: number | null;
  dateStamp: string;
}

export interface XmpGpsInfo {
  source: 'XMP';
  latRaw: string;
  lonRaw: string;
  altitudeRaw: string;
}

export interface ExifFields {
  make: string;
  model: string;
  software: string;
  orientation: number | null;
  lensModel: string;
  fNumber: string;
  exposureTime: string;
  iso: number | null;
  focalLength: string;
  focalLength35mm: number | null;
  dateTimeOriginal: string;
  bodySerial: string;
  lensSerial: string;
}

export interface ExifInspectionResult {
  format: string;
  width: number | null;
  height: number | null;
  fileSize: number;
  hasExif: boolean;
  hasXmp: boolean;
  hasIccProfile: boolean;
  hasGps: boolean;
  hasEmbeddedThumbnail: boolean;
  hasSerialNumber: boolean;
  privacyRisk: 'high' | 'moderate' | 'low';
  gps: ExifGpsInfo | XmpGpsInfo | null;
  fields: ExifFields;
}

export interface StripJpegPrivacyOptions {
  /** Remove EXIF GPSInfo (0x8825) and XMP exif:GPS* tags. Default: true. */
  stripGps?: boolean;
  /** Unlink and zero embedded IFD1 EXIF thumbnail bytes. Default: true. */
  stripThumbnail?: boolean;
}

export interface StripJpegPrivacyResult {
  bytes: Uint8Array;
  removedGps: boolean;
  removedExifGps: boolean;
  removedXmpGps: boolean;
  removedThumbnail: boolean;
  preservedCameraExif: boolean;
  preservedIcc: boolean;
}

export declare const SONY_ENC: Uint8Array;
export declare const SONY_DEC: Uint8Array;

export declare function decipherSony(bytes: ArrayBuffer | ArrayBufferView): Uint8Array;
export declare function encipherSony(bytes: ArrayBuffer | ArrayBufferView): Uint8Array;
export declare function normalizeBrand(make?: string, model?: string): string;
export declare function estimateRatedShutterLife(brand?: string, model?: string): RatedShutterLife;
export declare function parseShutterCount(input: ArrayBuffer | ArrayBufferView, fileName?: string): ShutterCountResult;
export declare function inspectExif(input: ArrayBuffer | ArrayBufferView): ExifInspectionResult;
export declare function stripJpegPrivacy(input: ArrayBuffer | ArrayBufferView, options?: StripJpegPrivacyOptions): StripJpegPrivacyResult;
