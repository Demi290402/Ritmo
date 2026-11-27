import { unzipSync } from 'fflate';
import { XMLParser } from 'fast-xml-parser';

export interface XlsxReadLimits {
  maxFileBytes: number;
  maxDecompressedBytes: number;
  maxEntryBytes: number;
  maxZipEntries: number;
  maxRowsPerSheet: number;
}

export const DEFAULT_XLSX_LIMITS: XlsxReadLimits = {
  maxFileBytes: 15 * 1024 * 1024, // 15 MB limite dichiarato nella specifica
  maxDecompressedBytes: 50 * 1024 * 1024, // protezione anti-zip-bomb
  maxEntryBytes: 25 * 1024 * 1024,
  maxZipEntries: 1000,
  maxRowsPerSheet: 25000,
};

export interface XlsxCell {
  ref: string;
  col: string;
  colIndex: number;
  rowIndex: number;
  value: string | number | boolean | null;
  /** Testo formula conservato solo per tracciabilità, MAI eseguito */
  formula: string | null;
}

export interface XlsxSheet {
  name: string;
  rows: Map<number, Map<number, XlsxCell>>;
  rowNumbers: number[];
  mergedRanges: string[];
}

export interface XlsxWorkbook {
  sheetNames: string[];
  sheets: Map<string, XlsxSheet>;
  sha256Hex: string;
  sizeBytes: number;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  removeNSPrefix: true, // Supporta sia <workbook> che <x:workbook> (Excel / OpenXML SDK)
  processEntities: false, // Nessuna espansione entità XML esterne o billion-laughs
  trimValues: false,
  parseTagValue: false,
  isArray: (tagName) =>
    ['sheet', 'Relationship', 'si', 'r', 'row', 'c', 'mergeCell'].includes(tagName),
});

function decodeBasicXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

export function columnLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1; // 0-based: A -> 0, B -> 1
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function extractTextFromRichNode(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number') {
    return decodeBasicXmlEntities(String(node));
  }
  if (Array.isArray(node)) {
    return node.map(extractTextFromRichNode).join('');
  }
  if (typeof node === 'object') {
    const rec = node as Record<string, unknown>;
    if ('#text' in rec) return decodeBasicXmlEntities(String(rec['#text']));
    if ('t' in rec) return extractTextFromRichNode(rec.t);
    if ('r' in rec) return extractTextFromRichNode(rec.r);
  }
  return '';
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
}

/**
 * Lettore OOXML (.xlsx) deterministico con protezioni esplicite contro file oversize e zip-bomb.
 * Legge i valori cache delle formule e conserva le coordinate esatte per la provenienza.
 */
export async function readXlsxBuffer(
  input: ArrayBuffer | Uint8Array,
  limits: Partial<XlsxReadLimits> = {},
): Promise<XlsxWorkbook> {
  const cfg: XlsxReadLimits = { ...DEFAULT_XLSX_LIMITS, ...limits };
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);

  if (bytes.byteLength === 0) {
    throw new Error('Il file Excel è vuoto.');
  }
  if (bytes.byteLength > cfg.maxFileBytes) {
    throw new Error(
      `Il file supera il limite di ${(cfg.maxFileBytes / (1024 * 1024)).toFixed(0)} MB consentito per l'elaborazione.`,
    );
  }

  // Verifica firma PK ZIP prima di decomprimere
  if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error('Formato non valido: il file non è un archivio Excel (.xlsx) valido.');
  }

  let entryCount = 0;
  let totalDecompressed = 0;
  let limitError: string | null = null;

  const entries = unzipSync(bytes, {
    filter(file) {
      entryCount += 1;
      if (entryCount > cfg.maxZipEntries) {
        limitError = 'Archivio non valido: numero eccessivo di voci interne.';
        return false;
      }
      if (file.originalSize > cfg.maxEntryBytes) {
        limitError = 'Archivio bloccato: una voce interna supera la dimensione massima consentita.';
        return false;
      }
      totalDecompressed += file.originalSize;
      if (totalDecompressed > cfg.maxDecompressedBytes) {
        limitError =
          'Archivio bloccato per protezione anti-decompressione eccessiva (possibile zip-bomb).';
        return false;
      }
      // Decomprimi solo XML necessari di workbook/rels/sharedStrings/worksheets (ignora macro .bin o media eseguibili)
      return (
        file.name === 'xl/workbook.xml' ||
        file.name === 'xl/_rels/workbook.xml.rels' ||
        file.name === 'xl/sharedStrings.xml' ||
        (file.name.startsWith('xl/worksheets/') && file.name.endsWith('.xml'))
      );
    },
  });

  if (limitError) {
    throw new Error(limitError);
  }

  if (!entries['xl/workbook.xml'] || !entries['xl/_rels/workbook.xml.rels']) {
    throw new Error('Struttura XLSX incompleta: mancano workbook.xml o relazioni dei fogli.');
  }

  const sha256Hex = await computeSha256Hex(bytes);

  // 1. Shared Strings
  const sharedStrings: string[] = [];
  if (entries['xl/sharedStrings.xml']) {
    const ssParsed = xmlParser.parse(decodeUtf8(entries['xl/sharedStrings.xml']));
    const siList = (ssParsed?.sst?.si ?? []) as unknown[];
    for (const si of siList) {
      sharedStrings.push(extractTextFromRichNode(si));
    }
  }

  // 2. Relazioni fogli
  const relsParsed = xmlParser.parse(decodeUtf8(entries['xl/_rels/workbook.xml.rels']));
  const relMap = new Map<string, string>();
  const relList = (relsParsed?.Relationships?.Relationship ?? []) as Array<Record<string, string>>;
  for (const rel of relList) {
    if (rel['@_Id'] && rel['@_Target']) {
      const clean = rel['@_Target'].replace(/^\/+/, '');
      relMap.set(rel['@_Id'], clean.startsWith('xl/') ? clean : `xl/${clean}`);
    }
  }

  // 3. Fogli del workbook
  const wbParsed = xmlParser.parse(decodeUtf8(entries['xl/workbook.xml']));
  const sheetEntries = (wbParsed?.workbook?.sheets?.sheet ?? []) as Array<Record<string, string>>;

  const sheetNames: string[] = [];
  const sheets = new Map<string, XlsxSheet>();

  for (const sh of sheetEntries) {
    const name = decodeBasicXmlEntities(sh['@_name'] ?? '');
    const rid = sh['@_id'] ?? sh['@_r:id'];
    const targetPath = rid ? relMap.get(rid) : undefined;
    if (!name || !targetPath || !entries[targetPath]) continue;

    sheetNames.push(name);
    const sheetParsed = xmlParser.parse(decodeUtf8(entries[targetPath]));
    const ws = sheetParsed?.worksheet;
    const rawRows = (ws?.sheetData?.row ?? []) as Array<Record<string, unknown>>;

    if (rawRows.length > cfg.maxRowsPerSheet) {
      throw new Error(
        `Il foglio "${name}" supera il limite di ${cfg.maxRowsPerSheet} righe elaborabili.`,
      );
    }

    const rows = new Map<number, Map<number, XlsxCell>>();
    const rowNumbers: number[] = [];

    for (const rowObj of rawRows) {
      const rowNum = Number(rowObj['@_r']);
      if (!Number.isFinite(rowNum)) continue;
      const cellsList = (rowObj.c ?? []) as Array<Record<string, unknown>>;
      const cellMap = new Map<number, XlsxCell>();

      for (const c of cellsList) {
        const ref = String(c['@_r'] ?? '');
        const match = /^([A-Z]+)(\d+)$/.exec(ref);
        if (!match) continue;
        const col = match[1];
        const colIndex = columnLettersToIndex(col);
        const type = c['@_t'] ? String(c['@_t']) : undefined;

        let formula: string | null = null;
        if (c.f !== undefined && c.f !== null) {
          formula =
            typeof c.f === 'object' && '#text' in (c.f as Record<string, unknown>)
              ? String((c.f as Record<string, unknown>)['#text'])
              : String(c.f);
        }

        let value: string | number | boolean | null = null;
        const rawV = c.v !== undefined && c.v !== null ? extractTextFromRichNode(c.v) : null;

        if (type === 's' && rawV !== null) {
          const idx = Number(rawV);
          value = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : null;
        } else if (type === 'inlineStr' && c.is !== undefined) {
          value = extractTextFromRichNode(c.is);
        } else if (type === 'str') {
          value = rawV;
        } else if (type === 'b' && rawV !== null) {
          value = rawV === '1' || rawV.toLowerCase() === 'true';
        } else if (type === 'e') {
          value = null;
        } else if (rawV !== null && rawV !== '') {
          const num = Number(rawV);
          value = Number.isFinite(num) ? num : rawV;
        }

        cellMap.set(colIndex, {
          ref,
          col,
          colIndex,
          rowIndex: rowNum,
          value,
          formula,
        });
      }

      if (cellMap.size > 0) {
        rows.set(rowNum, cellMap);
        rowNumbers.push(rowNum);
      }
    }

    const rawMerges = (ws?.mergeCells?.mergeCell ?? []) as Array<Record<string, string>>;
    const mergedRanges = rawMerges.map((m) => m['@_ref']).filter(Boolean);

    sheets.set(name, {
      name,
      rows,
      rowNumbers,
      mergedRanges,
    });
  }

  return {
    sheetNames,
    sheets,
    sha256Hex,
    sizeBytes: bytes.byteLength,
  };
}
