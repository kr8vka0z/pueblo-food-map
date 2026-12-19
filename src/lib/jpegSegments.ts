/**
 * Dependency-free JPEG segment parser for server-side photo upload validation and EXIF stripping.
 *
 * Strips APP1–APP15 metadata (EXIF/XMP/ICC; keeps APP0 JFIF) and truncates at the first genuine
 * EOI (`0xFF 0xD9`) inside scan data so trailing Motion Photo videos or MPF secondary JPEGs
 * (which can carry their own EXIF/GPS) are never copied through. Rejects malformed/EOI-less inputs.
 */

const APPN_FIRST = 0xe1; // APP1 (EXIF/XMP) — APP0 (0xE0 JFIF) is kept
const APPN_LAST = 0xef; // APP15
const SOS_MARKER = 0xda;
const EOI_MARKER = 0xd9;

/** Standalone markers with no length field (TEM 0x01, RST0–RST7 0xD0–0xD7). */
function isStandaloneMarker(marker: number): boolean {
  return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);
}

/** SOF markers carrying dimensions (0xC0–0xCF excluding DHT 0xC4, JPG 0xC8, DAC 0xCC). */
function isSofMarker(marker: number): boolean {
  return (marker >= 0xc0 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

export class InvalidJpegError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidJpegError";
  }
}

/** Magic-byte check: SOI (`0xFF 0xD8`) followed by another marker lead byte (`0xFF`). */
export function verifyJpegMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

interface ParsedSegment {
  marker: number;
  start: number;
  end: number;
}

interface ParsedJpeg {
  segments: ParsedSegment[];
  scanStart: number | null;
}

/** Walks marker segments from SOI through the SOS header; throws `InvalidJpegError` on malformed input. */
function parseJpeg(bytes: Uint8Array): ParsedJpeg {
  if (!verifyJpegMagic(bytes)) {
    throw new InvalidJpegError("Not a JPEG file");
  }

  const segments: ParsedSegment[] = [];
  let pos = 2; // past SOI

  while (pos < bytes.length) {
    // Fill bytes: a marker can be preceded by extra 0xFF padding bytes.
    while (pos < bytes.length && bytes[pos] === 0xff && bytes[pos + 1] === 0xff) pos++;

    if (pos + 1 >= bytes.length || bytes[pos] !== 0xff) {
      throw new InvalidJpegError("Malformed JPEG: expected a marker");
    }
    const markerStart = pos;
    const marker = bytes[pos + 1];
    pos += 2;

    if (marker === EOI_MARKER) {
      segments.push({ marker, start: markerStart, end: pos });
      return { segments, scanStart: null }; // EOI with no SOS at all — degenerate but not our job to fix
    }

    if (isStandaloneMarker(marker)) {
      segments.push({ marker, start: markerStart, end: pos });
      continue;
    }

    if (pos + 1 >= bytes.length) {
      throw new InvalidJpegError("Malformed JPEG: truncated segment length");
    }
    const length = (bytes[pos] << 8) | bytes[pos + 1]; // big-endian, includes these 2 length bytes
    if (length < 2 || pos + length > bytes.length) {
      throw new InvalidJpegError("Malformed JPEG: invalid segment length");
    }
    const segmentEnd = pos + length;
    segments.push({ marker, start: markerStart, end: segmentEnd });

    if (marker === SOS_MARKER) {
      return { segments, scanStart: segmentEnd };
    }
    pos = segmentEnd;
  }

  return { segments, scanStart: null }; // ran off the end without ever finding SOS
}

/** Scans past `from` for EOI (`0xFF 0xD9`), skipping stuffed `0xFF 0x00` and `RST0–RST7` pairs. */
function findEoiIndex(bytes: Uint8Array, from: number): number | null {
  let i = from;
  while (i < bytes.length - 1) {
    if (bytes[i] === 0xff) {
      const next = bytes[i + 1];
      if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
        i += 2;
        continue;
      }
      if (next === EOI_MARKER) {
        return i;
      }
    }
    i++;
  }
  return null;
}

/** Strips APP1–APP15 metadata and drops any bytes past EOI; throws `InvalidJpegError` if malformed or missing EOI. */
export function stripMetadataSegments(input: ArrayBuffer): ArrayBuffer {
  const bytes = new Uint8Array(input);
  const { segments, scanStart } = parseJpeg(bytes);

  const chunks: Uint8Array[] = [bytes.subarray(0, 2)]; // SOI
  for (const seg of segments) {
    if (seg.marker >= APPN_FIRST && seg.marker <= APPN_LAST) continue;
    chunks.push(bytes.subarray(seg.start, seg.end));
  }
  if (scanStart !== null) {
    const eoiIndex = findEoiIndex(bytes, scanStart);
    if (eoiIndex === null) {
      throw new InvalidJpegError("No End-Of-Image marker found in scan data");
    }
    chunks.push(bytes.subarray(scanStart, eoiIndex + 2));
  }

  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out.buffer;
}

/** Reads pixel dimensions from the SOF segment (never trust client-reported dimensions). */
export function readJpegDimensions(input: ArrayBuffer): { width: number; height: number } {
  const bytes = new Uint8Array(input);
  const { segments } = parseJpeg(bytes);

  const sof = segments.find((s) => isSofMarker(s.marker));
  if (!sof) throw new InvalidJpegError("No SOF segment found");

  // SOF payload after marker(2) + length(2): precision(1), height(2 BE), width(2 BE).
  const payloadStart = sof.start + 4;
  // Bound against `sof.end` so a truncated SOF cannot read into the next segment.
  if (payloadStart + 5 > sof.end) throw new InvalidJpegError("Truncated SOF segment");
  const height = (bytes[payloadStart + 1] << 8) | bytes[payloadStart + 2];
  const width = (bytes[payloadStart + 3] << 8) | bytes[payloadStart + 4];
  return { width, height };
}
