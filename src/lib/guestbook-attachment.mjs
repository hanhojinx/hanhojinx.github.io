export const maxAttachmentSize = 8 * 1024 * 1024;
export const maxImageSize = 4 * 1024 * 1024;

const startsWith = (bytes, magic) => magic.every((byte, index) => bytes[index] === byte);
const ascii = (bytes, start, length) => String.fromCharCode(...bytes.subarray(start, start + length));

function isWebM(bytes) {
  if (!startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return false;
  // EBML DocType with a four-byte value, within the header.
  for (let i = 5; i <= Math.min(bytes.length - 7, 4096); i++) {
    if (bytes[i] === 0x42 && bytes[i + 1] === 0x82 && bytes[i + 2] === 0x84 && ascii(bytes, i + 3, 4) === "webm") return true;
  }
  return false;
}

export function mediaType(bytes) {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (["GIF87a", "GIF89a"].includes(ascii(bytes, 0, 6))) return "image/gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "image/webp";
  if (bytes.length >= 16 && ascii(bytes, 4, 4) === "ftyp"
    && /^(iso[m1-9]|mp4[12]|avc1|M4V |MSNV|dash)$/.test(ascii(bytes, 8, 4))) return "video/mp4";
  if (isWebM(bytes)) return "video/webm";
}
