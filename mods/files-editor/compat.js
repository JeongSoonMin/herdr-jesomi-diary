// Pure helpers for files-editor's Windows paths: PowerShell command construction and
// image-header dimension parsing. No herdr/fs imports, so this file is unit-testable
// under plain Node (the keybind.js pattern from the monitor mods).

/**
 * A path as a PowerShell single-quoted literal: forward slashes become backslashes for
 * canonical Win32 paths and inner single quotes double ('' escapes one), so spaces,
 * parentheses and apostrophes in folder names survive command construction.
 */
export function windowsLiteral(path) {
  return `'${String(path ?? "").replace(/\//g, "\\").replace(/'/g, "''")}'`;
}

const be16 = (b, i) => (b[i] << 8) | b[i + 1];
const le16 = (b, i) => b[i] | (b[i + 1] << 8);
const le32 = (b, i) => b[i] + b[i + 1] * 0x100 + (b[i + 2] << 16) + (b[i + 3] * 0x1000000);

function pngDims(b) {
  if (b.length < 24 || be16(b, 0) !== 0x8950) return null; // PNG signature starts 89 50 4E 47
  const w = ((b[16] << 16) | (b[17] << 8) | b[18]) * 0x100 + b[19]; // IHDR width, big-endian u32 — computed as two halves to stay exact above 2^24
  const h = ((b[20] << 16) | (b[21] << 8) | b[22]) * 0x100 + b[23];
  return w > 0 && h > 0 ? { w, h } : null;
}

function gifDims(b) {
  if (b.length < 10 || b[0] !== 0x47 || b[1] !== 0x49 || b[2] !== 0x46) return null; // "GIF"
  const w = le16(b, 6), h = le16(b, 8); // logical screen size
  return w > 0 && h > 0 ? { w, h } : null;
}

function bmpDims(b) {
  if (b.length < 26 || b[0] !== 0x42 || b[1] !== 0x4d) return null; // "BM"
  const w = le32(b, 18);
  let h = le32(b, 22);
  if (h >= 0x80000000) h -= 0x100000000; // two's-complement: a negative height means top-down rows, same pixel count
  return w > 0 && Math.abs(h) > 0 ? { w, h: Math.abs(h) } : null;
}

// Walk JPEG markers from the start until a SOF frame header carries the dimensions.
function jpegDims(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null; // SOI
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i += 1; continue; }
    const marker = b[i + 1];
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; } // standalone markers
    if (marker === 0xff) { i += 1; continue; } // fill bytes
    const size = be16(b, i + 2);
    if (size < 2) return null; // malformed segment length
    // SOF0..SOF15 except DCT (C4), JPEG-extended sequential (C8) and arithmetic-coded (CC):
    // those carry component/sample data instead of frame height/width at the same offsets.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const h = be16(b, i + 5), w = be16(b, i + 7);
      return w > 0 && h > 0 ? { w, h } : null;
    }
    if (marker === 0xda || marker === 0xd9) return null; // scan data / EOI before any SOF
    i += 2 + size;
  }
  return null;
}

/**
 * Pixel dimensions from image file headers. PNG, JPEG, GIF and BMP parse directly —
 * the formats almost everyone has; anything else returns null (macOS falls back to
 * `sips`, other systems show the panel's "cannot preview" message). Accepts any
 * array-like with [i] access and enough length, e.g. a Buffer or Uint8Array.
 */
export function imageDims(bytes) {
  try {
    if (!bytes || bytes.length < 4) return null;
    const sig = (bytes[0] << 8) | bytes[1];
    if (sig === 0x8950) return pngDims(bytes);
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return gifDims(bytes);
    if (bytes[0] === 0x42 && bytes[1] === 0x4d) return bmpDims(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpegDims(bytes);
    return null; // webp/ico/tiff and unknown containers — leave those to sips/messages
  } catch {
    return null;
  }
}
