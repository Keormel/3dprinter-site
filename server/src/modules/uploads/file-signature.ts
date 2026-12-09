/**
 * Detects the real type of an uploaded 3D file from its content. The browser-supplied
 * MIME type and the file extension are not trusted on their own: the content must match
 * the declared extension.
 */

export type DetectedType = { mime: string; format: 'stl-binary' | 'stl-ascii' | '3mf' | 'obj' | 'step' };

export const SNIFF_BYTES = 8192;

function isMostlyText(buf: Buffer): boolean {
  if (buf.length === 0) return false;
  let printable = 0;
  for (const byte of buf) {
    if (byte === 0) return false;
    if (byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte < 127) || byte >= 128) printable++;
  }
  return printable / buf.length > 0.97;
}

function detectStl(head: Buffer, size: number): DetectedType | null {
  if (head.length >= 84) {
    const triangles = head.readUInt32LE(80);
    if (84 + triangles * 50 === size && triangles > 0) return { mime: 'model/stl', format: 'stl-binary' };
  }
  const text = head.toString('latin1');
  if (isMostlyText(head) && /^\s*solid\b/i.test(text) && /\b(facet|endsolid)\b/i.test(text)) {
    return { mime: 'model/stl', format: 'stl-ascii' };
  }
  return null;
}

function detect3mf(head: Buffer): DetectedType | null {
  // 3MF is an OPC (ZIP) package.
  return head.length >= 4 && head.readUInt32LE(0) === 0x04034b50 ? { mime: 'model/3mf', format: '3mf' } : null;
}

function detectObj(head: Buffer): DetectedType | null {
  if (!isMostlyText(head)) return null;
  const text = head.toString('utf8');
  return /^(v|vt|vn|f|o|g|mtllib|usemtl)\s/m.test(text) ? { mime: 'model/obj', format: 'obj' } : null;
}

function detectStep(head: Buffer): DetectedType | null {
  const text = head.subarray(0, 256).toString('latin1').replace(/^\uFEFF|^\xEF\xBB\xBF/, '');
  return /^\s*ISO-10303-21\s*;/.test(text) ? { mime: 'model/step', format: 'step' } : null;
}

const DETECTORS: Record<string, (head: Buffer, size: number) => DetectedType | null> = {
  stl: detectStl,
  '3mf': detect3mf,
  obj: detectObj,
  step: detectStep,
  stp: detectStep,
};

export function detectFileType(extension: string, head: Buffer, size: number): DetectedType | null {
  const detector = DETECTORS[extension];
  return detector ? detector(head, size) : null;
}

export const KNOWN_EXTENSIONS = Object.keys(DETECTORS);
