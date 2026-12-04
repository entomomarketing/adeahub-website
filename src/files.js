/* Files sent with the careers form (CVs): shared by the website Worker (src/worker.js), which checks and saves them,
   and the applications page (src/careers-admin.js), which serves them and packs them into ZIP downloads.

   A file is accepted by what it contains, never by its name or the type the browser claims: a PDF starts with
   "%PDF-"; a Word .docx is a ZIP archive whose parts include [Content_Types].xml and word/document.xml. Word files
   with macros, ActiveX controls or embedded objects (parts ending in .bin) are refused: they can carry code, and the
   applicant can send a PDF instead. Old .doc files are not accepted for the same reason. */

export const FILE_TYPES = {
  pdf: { ext: "pdf", mime: "application/pdf", label: "PDF" },
  docx: { ext: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", label: "Word (.docx)" }
};

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
// CRC-32 as ZIP uses it; worked out once, when the file arrives, so ZIP downloads never have to read a file twice
export function crc32(bytes) {
  let c = -1;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function startsWith(bytes, ascii) {
  if (bytes.length < ascii.length) return false;
  for (let i = 0; i < ascii.length; i++) if (bytes[i] !== ascii.charCodeAt(i)) return false;
  return true;
}

// the names of the parts inside a ZIP archive, read from its central directory; null = not a readable ZIP
function zipNames(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const stop = Math.max(0, bytes.length - 22 - 65535);
  for (let i = bytes.length - 22; i >= stop; i--) {
    if (dv.getUint32(i, true) !== 0x06054b50) continue;   // end of central directory record
    const count = dv.getUint16(i + 10, true), size = dv.getUint32(i + 12, true), start = dv.getUint32(i + 16, true);
    if (start + size > i || count > 5000) return null;
    const names = [], dec = new TextDecoder();
    let p = start;
    for (let n = 0; n < count; n++) {
      if (p + 46 > i || dv.getUint32(p, true) !== 0x02014b50) return null;
      const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
      if (p + 46 + nameLen > i) return null;
      names.push(dec.decode(bytes.subarray(p + 46, p + 46 + nameLen)));
      p += 46 + nameLen + extraLen + commentLen;
    }
    return names;
  }
  return null;
}

// { kind } for an accepted file, { error } for a refused one, null when it is none of the allowed types
export function fileKind(bytes, allowed) {
  if (allowed.includes("pdf") && startsWith(bytes, "%PDF-")) return { kind: "pdf" };
  if (allowed.includes("docx") && startsWith(bytes, "PK\x03\x04")) {
    const names = zipNames(bytes);
    if (!names || !names.includes("[Content_Types].xml") || !names.includes("word/document.xml")) return null;
    if (names.some(n => /\.bin$/i.test(n) || /vbaProject/i.test(n))) return { error: "contains macros or embedded objects: please send it as a PDF" };
    return { kind: "docx" };
  }
  return null;
}

// a safe file name: no folders, no characters that file systems or mail clients choke on, the extension that matches
// the content (a PDF called "cv.docx" becomes "cv.pdf")
export function safeFileName(raw, ext, fallback) {
  let base = String(raw || "").normalize("NFC").replace(/^.*[\\/]/, "").replace(/\.[A-Za-z0-9]{1,5}$/, "");
  base = base.replace(/[^\p{L}\p{N} ._()-]+/gu, "_").replace(/\s+/g, " ").replace(/_+/g, "_")
             .replace(/^[ ._-]+|[ ._-]+$/g, "").slice(0, 80).trim();
  return (base || fallback) + "." + ext;
}

export function sizeText(bytes) {
  if (bytes >= 1000000) return (Math.round(bytes / 100000) / 10) + " MB";
  return Math.max(1, Math.round(bytes / 1000)) + " KB";
}

export function base64(bytes) {
  if (typeof bytes.toBase64 === "function") return bytes.toBase64();
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
