import { unzipSync } from 'fflate';
import { XMLParser } from 'fast-xml-parser';
import type { Unit } from '../domain/types';

export const DOCUMENT_MAX_PROCESS_BYTES = 15 * 1024 * 1024; // 15 MB (SPEC §10)
export const DOCUMENT_MAX_PDF_PAGES = 50; // 50 pagine (SPEC §10)
const MAX_DOCX_UNZIPPED_BYTES = 40 * 1024 * 1024;
const MAX_DOCX_ENTRIES = 500;

export const DOCUMENT_PARSER_VERSION = 'ritmo-doc-parser-v1';

export type ClassifiedDocumentKind =
  | 'xlsx'
  | 'pdf_text'
  | 'pdf_scanned'
  | 'docx'
  | 'csv'
  | 'text'
  | 'json'
  | 'image'
  | 'heic_unsupported'
  | 'unsupported';

export interface PdfGuideProvenanceItem {
  page: number;
  label: string;
  value: string;
  snippet: string;
}

export interface PdfGuideProposal {
  proposedTargets: {
    kcal: number | null;
    kcalSource: string | null;
    protein_g: number | null;
    carbohydrate_g: number | null;
    fat_g: number | null;
    fibre_g: number | null;
    macrosSource: string | null;
  };
  /** Voci di referto informativo: mai importate automaticamente senza scelta esplicita */
  referenceReportItems: PdfGuideProvenanceItem[];
  /** Scenari ipotetici peso/BF: MAI importati come misurazioni effettuate (F01) */
  hypotheticalScenarios: PdfGuideProvenanceItem[];
  /** Stime di dispendio totale (TDEE): MAI importate come calorie consumate realmente (F01) */
  expenditureEstimates: PdfGuideProvenanceItem[];
  notes: PdfGuideProvenanceItem[];
}

export interface CsvFoodRowCandidate {
  rowNumber: number;
  name: string;
  unit: Unit;
  kcal_per_100: number;
  protein_g_per_100: number;
  carbohydrate_g_per_100: number;
  fat_g_per_100: number;
  fibre_g_per_100: number;
  category: string;
  package_price_eur: number | null;
  package_usable_quantity: number | null;
}

export interface ParsedDocumentPreview {
  file_name: string;
  mime_type: string;
  size_bytes: number;
  sha256_hex: string;
  parser_version: string;
  kind: ClassifiedDocumentKind;
  status: 'to_verify' | 'unsupported' | 'error';
  pages_count?: number;
  truncated_pages?: boolean;
  /** Testo estratto (sempre trattato come dato inerte, mai istruzione o HTML eseguibile, F08) */
  text_excerpt: string;
  pages?: Array<{ page: number; text: string }>;
  pdf_guide?: PdfGuideProposal | null;
  csv_headers?: string[];
  csv_rows_count?: number;
  csv_food_candidates?: CsvFoodRowCandidate[];
  json_summary?: {
    rootType: string;
    topLevelKeys: string[];
    itemCount: number | null;
  } | null;
  /** Rileva eventuali frasi simili a prompt-injection nel testo (trattate solo come dato, F08) */
  contains_untrusted_directives: boolean;
  untrusted_directive_notice: string | null;
  warnings: string[];
}

export async function computeSha256Hex(buffer: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const hashBuf = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(hashBuf), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Rileva istruzioni sospette/prompt-injection/HTML attivo nei documenti importati (F08).
 * Non blocca la lettura come dato, ma mostra un avviso chiaro e conferma che nulla viene eseguito.
 */
export function detectUntrustedDirectives(text: string): {
  detected: boolean;
  notice: string | null;
} {
  if (!text) return { detected: false, notice: null };
  const patterns = [
    /ignore\s+(all\s+)?previous\s+instructions/i,
    /ignora\s+(tutte\s+le\s+)?istruzioni/i,
    /(send|invia|esfiltra|exfiltrate|transmit).{0,40}(token|password|secret|chiave|api.?key|cookie)/i,
    /<script[\s>]/i,
    /javascript:/i,
    /system\s+prompt/i,
  ];
  const hit = patterns.some((re) => re.test(text));
  return hit
    ? {
        detected: true,
        notice:
          'Il documento contiene testo simile a comandi o tag attivi: viene trattato esclusivamente come dato inerte, nessuna istruzione o script viene eseguito (F08).',
      }
    : { detected: false, notice: null };
}

function parseItalianNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return null;
  // Gestisce "2.136" (migliaia punto) e "95,2" (decimale virgola)
  let normalized = cleaned;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(normalized)) {
    normalized = normalized.replace(/\./g, '').replace(',', '.');
  } else {
    normalized = normalized.replace(',', '.');
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

/**
 * Estrae proposte strutturate con numero pagina da un PDF guida alimentare (F01).
 * Separa rigorosamente:
 * - Obiettivi giornalieri proposti (da confermare esplicitamente con data validità)
 * - Referto informativo (non importato automaticamente)
 * - Scenari ipotetici peso/BF (MAI importati come misurazioni effettuate)
 * - Stime di dispendio totale (MAI importate come calorie consumate)
 */
export function extractPdfGuideProposal(
  pages: Array<{ page: number; text: string }>,
): PdfGuideProposal | null {
  let kcal: number | null = null;
  let kcalSource: string | null = null;
  let protein_g: number | null = null;
  let carbohydrate_g: number | null = null;
  let fat_g: number | null = null;
  let fibre_g: number | null = null;
  let macrosSource: string | null = null;

  const referenceReportItems: PdfGuideProvenanceItem[] = [];
  const hypotheticalScenarios: PdfGuideProvenanceItem[] = [];
  const expenditureEstimates: PdfGuideProvenanceItem[] = [];
  const notes: PdfGuideProvenanceItem[] = [];

  for (const p of pages) {
    const normalizedText = p.text.replace(/\r/g, '\n');
    const lines = normalizedText
      .split(/\n+/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const flat = lines.join(' ');

    // 1. Target kcal (es. "2.136 kcal/die" vicino a "Media della settimana" o target giornaliero, MAI basale/dispendio!)
    if (kcal === null) {
      const mediaMatch = flat.match(
        /(?:media\s+della\s+settimana|obiettivo\s+giornaliero|target\s+giornaliero)[^0-9]{0,80}(\d[\d.,]*)\s*kcal(?:\/die)?/i,
      );
      if (mediaMatch) {
        const val = parseItalianNumber(mediaMatch[1]);
        if (val && val >= 800 && val <= 6000) {
          kcal = Math.round(val);
          kcalSource = `Pagina ${p.page}: "${mediaMatch[0].slice(0, 90)}"`;
        }
      }
    }

    // 2. Macro completi (es. "Proteine 159 g, carboidrati 239 g, grassi 59 g e fibre 35 g")
    if (protein_g === null || carbohydrate_g === null) {
      const macroCombo = flat.match(
        /proteine\s+(\d[\d.,]*)\s*g[,;\s]+carboidrati\s+(\d[\d.,]*)\s*g[,;\s]+grassi\s+(\d[\d.,]*)\s*g(?:\s*(?:e|,)\s*fibre?\s+(\d[\d.,]*)\s*g)?/i,
      );
      if (macroCombo) {
        protein_g = parseItalianNumber(macroCombo[1]);
        carbohydrate_g = parseItalianNumber(macroCombo[2]);
        fat_g = parseItalianNumber(macroCombo[3]);
        fibre_g = macroCombo[4] ? parseItalianNumber(macroCombo[4]) : null;
        macrosSource = `Pagina ${p.page}: "${macroCombo[0]}"`;
      }
    }

    // Fallback proteine singole (es. "Proteine al giorno 159 g")
    if (protein_g === null) {
      const protOnly = flat.match(/proteine\s+al\s+giorno[^0-9]{0,40}(\d[\d.,]*)\s*g/i);
      if (protOnly) {
        protein_g = parseItalianNumber(protOnly[1]);
        macrosSource = `Pagina ${p.page}: "${protOnly[0]}"`;
      }
    }

    // 3. Classifica righe per provenienza (referto vs scenari ipotetici vs dispendio)
    for (const line of lines) {
      // Referto informativo (Peso / Grasso corporeo / Muscolo scheletrico / Basale stimato)
      const refMatch = line.match(
        /^(Peso|Grasso corporeo|Massa grassa calcolata|Massa priva di grasso|Muscolo scheletrico|Basale stimato)\s+(\d[\d.,]*\s*(?:kg|%|kcal\/die))/i,
      );
      if (refMatch) {
        referenceReportItems.push({
          page: p.page,
          label: refMatch[1],
          value: refMatch[2],
          snippet: line.slice(0, 140),
        });
        continue;
      }

      // Scenari ipotetici peso/BF (MAI misure reali!)
      if (
        /(sarebbe|servirebbero|corrisponderebbe|ipotesi|calo aritmetico|settimane)/i.test(line) &&
        /(\d[\d.,]*\s*(?:kg|%))/i.test(line)
      ) {
        const vals = Array.from(line.matchAll(/\d[\d.,]*\s*(?:kg|%)/gi)).map((m) => m[0]);
        hypotheticalScenarios.push({
          page: p.page,
          label: 'Scenario ipotetico (non è una misura)',
          value: vals.slice(0, 4).join(' · '),
          snippet: line.slice(0, 160),
        });
        continue;
      }

      // Dispendio totale ipotizzato / TDEE (MAI calorie consumate!)
      const tdeeMatch = line.match(
        /^(\d[\d.,]*\s*kcal\/die)\s+(\d[\d.,]*\s*kcal\/die)\s+(\d[\d.,]*\s*kg)/i,
      );
      if (tdeeMatch) {
        expenditureEstimates.push({
          page: p.page,
          label: 'Dispendio ipotizzato (stima TDEE, non consumato)',
          value: `${tdeeMatch[1]} (deficit ${tdeeMatch[2]})`,
          snippet: line.slice(0, 140),
        });
      }
    }

    // Note orientative (es. creatina, conservazione, raccomandazione professionista)
    if (notes.length < 4 && /professionista|creatina|pesate mattutine|raffredda rapidamente/i.test(flat)) {
      const m = flat.match(/[^.]*(?:professionista|creatina|pesate mattutine|raffredda rapidamente)[^.]*\./i);
      if (m) {
        notes.push({
          page: p.page,
          label: 'Nota orientativa',
          value: `Pag. ${p.page}`,
          snippet: m[0].trim().slice(0, 180),
        });
      }
    }
  }

  // Anche dentro un blocco unico (pdfjs può concatenare righe senza newline), estrai referto & TDEE se non già trovati
  if (referenceReportItems.length === 0) {
    const p1 = pages[0];
    if (p1) {
      const refLabels = [
        ['Peso', /Peso\s+(\d[\d.,]*\s*kg)/i],
        ['Grasso corporeo', /Grasso corporeo\s+(\d[\d.,]*\s*%)/i],
        ['Muscolo scheletrico', /Muscolo scheletrico\s+(\d[\d.,]*\s*kg)/i],
        ['Basale stimato', /Basale stimato\s+(\d[\d.,]*\s*kcal\/die)/i],
      ] as const;
      for (const [label, re] of refLabels) {
        const m = p1.text.match(re);
        if (m) {
          referenceReportItems.push({
            page: p1.page,
            label,
            value: m[1],
            snippet: m[0],
          });
        }
      }
    }
  }

  if (expenditureEstimates.length === 0) {
    for (const p of pages) {
      if (/dispendio\s+totale/i.test(p.text)) {
        const matches = Array.from(
          p.text.matchAll(/(\d[\d.,]*\s*kcal\/die)\s+(\d[\d.,]*\s*kcal\/die)\s+(\d[\d.,]*\s*kg)/gi),
        );
        for (const m of matches) {
          expenditureEstimates.push({
            page: p.page,
            label: 'Dispendio ipotizzato (stima TDEE, non consumato)',
            value: `${m[1]} (deficit ${m[2]})`,
            snippet: m[0],
          });
        }
      }
    }
  }

  const hasAnything =
    kcal !== null ||
    protein_g !== null ||
    referenceReportItems.length > 0 ||
    hypotheticalScenarios.length > 0 ||
    expenditureEstimates.length > 0;

  if (!hasAnything) return null;

  return {
    proposedTargets: {
      kcal,
      kcalSource,
      protein_g,
      carbohydrate_g,
      fat_g,
      fibre_g,
      macrosSource,
    },
    referenceReportItems,
    hypotheticalScenarios,
    expenditureEstimates,
    notes,
  };
}

/**
 * Estrae il testo pagina per pagina da un PDF tramite pdfjs-dist (legacy build).
 * Rispetta il limite di 50 pagine e gestisce sia browser sia ambiente Node/Vitest.
 */
export async function extractPdfPages(buffer: ArrayBuffer): Promise<{
  pages: Array<{ page: number; text: string }>;
  totalPages: number;
  truncated: boolean;
}> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

  // Configura worker in browser se disponibile, altrimenti fallback in-process
  if (typeof window !== 'undefined' && typeof Worker !== 'undefined') {
    try {
      const workerUrlMod = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
      if (workerUrlMod?.default && !pdfjs.GlobalWorkerOptions.workerSrc) {
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrlMod.default;
      }
    } catch {
      // Fallback: pdfjs legacy usa fake worker quando workerSrc non è impostato
    }
  }

  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    verbosity: 0,
  });

  try {
    const pdfDoc = await loadingTask.promise;
    const totalPages = pdfDoc.numPages;
    const maxToRead = Math.min(totalPages, DOCUMENT_MAX_PDF_PAGES);
    const pages: Array<{ page: number; text: string }> = [];

    for (let pageNum = 1; pageNum <= maxToRead; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const content = await page.getTextContent();

      // Ricostruisce le righe usando le coordinate Y/X degli elementi di testo per mantenere le tabelle leggibili
      const linesByY: Array<{ y: number; parts: Array<{ x: number; str: string }> }> = [];
      for (const item of content.items) {
        if (!('str' in item) || typeof item.str !== 'string') continue;
        const str = item.str;
        if (!str.trim()) continue;
        const x = Array.isArray(item.transform) ? Number(item.transform[4] ?? 0) : 0;
        const y = Array.isArray(item.transform) ? Math.round(Number(item.transform[5] ?? 0)) : 0;
        const existingLine = linesByY.find((l) => Math.abs(l.y - y) <= 3);
        if (existingLine) {
          existingLine.parts.push({ x, str });
        } else {
          linesByY.push({ y, parts: [{ x, str }] });
        }
      }

      linesByY.sort((a, b) => b.y - a.y);
      const pageText = linesByY
        .map((l) =>
          l.parts
            .sort((a, b) => a.x - b.x)
            .map((p) => p.str)
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim(),
        )
        .join('\n');
      pages.push({ page: pageNum, text: pageText });
    }

    return {
      pages,
      totalPages,
      truncated: totalPages > DOCUMENT_MAX_PDF_PAGES,
    };
  } finally {
    await loadingTask.destroy();
  }
}

/**
 * Estrae testo da un file DOCX (OOXML ZIP) con protezione anti-zip-bomb (SPEC §10).
 */
export function extractDocxText(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let totalUnzipped = 0;
  let entryCount = 0;

  const files = unzipSync(bytes, {
    filter(file) {
      entryCount += 1;
      if (entryCount > MAX_DOCX_ENTRIES) {
        throw new Error('Archivio DOCX con troppe voci interne (protezione sicurezza).');
      }
      totalUnzipped += file.originalSize;
      if (totalUnzipped > MAX_DOCX_UNZIPPED_BYTES) {
        throw new Error('Archivio DOCX troppo grande dopo la decompressione (limite sicurezza 40 MB).');
      }
      return file.name === 'word/document.xml';
    },
  });

  const docXmlBytes = files['word/document.xml'];
  if (!docXmlBytes) {
    throw new Error('File DOCX non valido: word/document.xml assente.');
  }

  const xmlText = new TextDecoder('utf-8').decode(docXmlBytes).replace(/^\uFEFF/, '');
  const parser = new XMLParser({
    ignoreAttributes: true,
    removeNSPrefix: true,
    trimValues: false,
  });
  const parsed = parser.parse(xmlText) as Record<string, unknown>;

  const paragraphs: string[] = [];
  function walk(node: unknown, currentRuns: string[]) {
    if (node === null || node === undefined) return;
    if (typeof node === 'string' || typeof node === 'number') {
      currentRuns.push(String(node));
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, currentRuns);
      return;
    }
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      for (const [key, val] of Object.entries(obj)) {
        if (key === 'p') {
          const list = Array.isArray(val) ? val : [val];
          for (const pNode of list) {
            const pRuns: string[] = [];
            walk(pNode, pRuns);
            const line = pRuns.join('').replace(/\s+/g, ' ').trim();
            if (line) paragraphs.push(line);
          }
        } else if (key === 't') {
          walk(val, currentRuns);
        } else if (key === 'tab') {
          currentRuns.push('\t');
        } else if (key === 'br') {
          currentRuns.push('\n');
        } else {
          walk(val, currentRuns);
        }
      }
    }
  }

  walk(parsed, []);
  return paragraphs.join('\n');
}

/**
 * Parser CSV deterministico (gestisce `;` o `,`, virgolette e neutralizza prefissi formula).
 */
export function parseCsvDocument(rawText: string): {
  headers: string[];
  rows: string[][];
  foodCandidates: CsvFoodRowCandidate[];
} {
  const text = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const firstLine = text.split('\n').find((l) => l.trim().length > 0) ?? '';
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);

  if (rows.length === 0) return { headers: [], rows: [], foodCandidates: [] };

  const headers = rows[0];
  const dataRows = rows.slice(1);
  const normHeaders = headers.map((h) => h.toLowerCase());

  const findCol = (patterns: RegExp[]) =>
    normHeaders.findIndex((h) => patterns.some((re) => re.test(h)));

  const nameIdx = findCol([/^alimento$/, /^nome$/, /food/, /descrizione/]);
  const kcalIdx = findCol([/kcal/, /energia/, /calor/]);
  const protIdx = findCol([/prot/]);
  const carbIdx = findCol([/carb/]);
  const fatIdx = findCol([/grass/, /fat/, /lip/]);
  const fibIdx = findCol([/fibr/]);
  const unitIdx = findCol([/unit/]);
  const catIdx = findCol([/categ/]);
  const priceIdx = findCol([/prezz/, /price/, /eur/]);
  const pkgIdx = findCol([/confez/, /pack/, /formato/]);

  const foodCandidates: CsvFoodRowCandidate[] = [];
  if (nameIdx >= 0 && kcalIdx >= 0) {
    dataRows.forEach((r, idx) => {
      const rawName = (r[nameIdx] ?? '').replace(/^[=+\-@]+/, '').trim();
      const kcalVal = parseItalianNumber(r[kcalIdx] ?? '');
      if (!rawName || kcalVal === null || kcalVal < 0) return;

      const rawUnit = (unitIdx >= 0 ? r[unitIdx] : 'g')?.toLowerCase() ?? 'g';
      const unit: Unit =
        rawUnit === 'ml' ? 'ml' : rawUnit === 'pz' || rawUnit === 'pezzi' ? 'pz' : 'g';

      foodCandidates.push({
        rowNumber: idx + 2,
        name: rawName,
        unit,
        kcal_per_100: kcalVal,
        protein_g_per_100: Math.max(0, (protIdx >= 0 ? parseItalianNumber(r[protIdx] ?? '') : 0) ?? 0),
        carbohydrate_g_per_100: Math.max(0, (carbIdx >= 0 ? parseItalianNumber(r[carbIdx] ?? '') : 0) ?? 0),
        fat_g_per_100: Math.max(0, (fatIdx >= 0 ? parseItalianNumber(r[fatIdx] ?? '') : 0) ?? 0),
        fibre_g_per_100: Math.max(0, (fibIdx >= 0 ? parseItalianNumber(r[fibIdx] ?? '') : 0) ?? 0),
        category: (catIdx >= 0 ? r[catIdx] : '')?.trim() || 'Import CSV',
        package_price_eur: priceIdx >= 0 ? parseItalianNumber(r[priceIdx] ?? '') : null,
        package_usable_quantity: pkgIdx >= 0 ? parseItalianNumber(r[pkgIdx] ?? '') : null,
      });
    });
  }

  return { headers, rows: dataRows, foodCandidates };
}

/**
 * Classificatore e parser unificato per tutti i formati dichiarati nella specifica §10 (F01–F04, F08).
 */
export async function parseGenericDocument(
  buffer: ArrayBuffer,
  fileName: string,
  mimeType: string,
): Promise<ParsedDocumentPreview> {
  const sizeBytes = buffer.byteLength;
  const sha256Hex = await computeSha256Hex(buffer);
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  const warnings: string[] = [];

  if (sizeBytes > DOCUMENT_MAX_PROCESS_BYTES) {
    return {
      file_name: fileName,
      mime_type: mimeType || 'application/octet-stream',
      size_bytes: sizeBytes,
      sha256_hex: sha256Hex,
      parser_version: DOCUMENT_PARSER_VERSION,
      kind: 'unsupported',
      status: 'error',
      text_excerpt: '',
      contains_untrusted_directives: false,
      untrusted_directive_notice: null,
      warnings: [
        'Il file supera il limite di 15 MB per l’elaborazione automatica. Puoi ridurlo o inserirne i dati manualmente.',
      ],
    };
  }

  // HEIC/HEIF non decodificabile universalmente nel browser (F03)
  if (ext === 'heic' || ext === 'heif' || /heic|heif/i.test(mimeType)) {
    return {
      file_name: fileName,
      mime_type: mimeType || 'image/heic',
      size_bytes: sizeBytes,
      sha256_hex: sha256Hex,
      parser_version: DOCUMENT_PARSER_VERSION,
      kind: 'heic_unsupported',
      status: 'unsupported',
      text_excerpt: '',
      contains_untrusted_directives: false,
      untrusted_directive_notice: null,
      warnings: [
        'Formato HEIC/HEIF non decodificabile direttamente in questo browser: il file può essere archiviato così com’è, ma per anteprima o verifica scontrino convertilo prima in JPG, PNG o WebP (F03).',
      ],
    };
  }

  // Immagini supportate (JPG/PNG/WebP)
  if (
    ['jpg', 'jpeg', 'png', 'webp'].includes(ext) ||
    ['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)
  ) {
    return {
      file_name: fileName,
      mime_type: mimeType || `image/${ext === 'jpg' ? 'jpeg' : ext}`,
      size_bytes: sizeBytes,
      sha256_hex: sha256Hex,
      parser_version: DOCUMENT_PARSER_VERSION,
      kind: 'image',
      status: 'to_verify',
      text_excerpt:
        'Immagine supportata pronta per archiviazione privata o verifica guidata scontrino (AI opzionale disattivata di default).',
      contains_untrusted_directives: false,
      untrusted_directive_notice: null,
      warnings: [],
    };
  }

  // PDF (testuale o scansionato)
  if (ext === 'pdf' || mimeType === 'application/pdf') {
    const { pages, totalPages, truncated } = await extractPdfPages(buffer);
    if (truncated) {
      warnings.push(
        `Il PDF contiene ${totalPages} pagine: elaborate le prime ${DOCUMENT_MAX_PDF_PAGES} pagine secondo il limite dichiarato.`,
      );
    }
    const fullText = pages.map((p) => p.text).join('\n').trim();
    const directiveCheck = detectUntrustedDirectives(fullText);

    // PDF scansionato (pochissimo testo selezionabile, F02)
    if (fullText.length < 40) {
      return {
        file_name: fileName,
        mime_type: 'application/pdf',
        size_bytes: sizeBytes,
        sha256_hex: sha256Hex,
        parser_version: DOCUMENT_PARSER_VERSION,
        kind: 'pdf_scanned',
        status: 'to_verify',
        pages_count: totalPages,
        truncated_pages: truncated,
        text_excerpt: '',
        pages,
        pdf_guide: null,
        contains_untrusted_directives: false,
        untrusted_directive_notice: null,
        warnings: [
          ...warnings,
          'PDF scansionato o privo di testo selezionabile: senza AI server configurata non viene finta alcuna estrazione OCR. Puoi archiviarlo e inserire manualmente i dati (F02).',
        ],
      };
    }

    const pdfGuide = extractPdfGuideProposal(pages);
    return {
      file_name: fileName,
      mime_type: 'application/pdf',
      size_bytes: sizeBytes,
      sha256_hex: sha256Hex,
      parser_version: DOCUMENT_PARSER_VERSION,
      kind: 'pdf_text',
      status: 'to_verify',
      pages_count: totalPages,
      truncated_pages: truncated,
      text_excerpt: fullText.slice(0, 1200),
      pages,
      pdf_guide: pdfGuide,
      contains_untrusted_directives: directiveCheck.detected,
      untrusted_directive_notice: directiveCheck.notice,
      warnings,
    };
  }

  // DOCX
  if (
    ext === 'docx' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const text = extractDocxText(buffer);
    const directiveCheck = detectUntrustedDirectives(text);
    const pdfGuide = extractPdfGuideProposal([{ page: 1, text }]);
    return {
      file_name: fileName,
      mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      size_bytes: sizeBytes,
      sha256_hex: sha256Hex,
      parser_version: DOCUMENT_PARSER_VERSION,
      kind: 'docx',
      status: 'to_verify',
      text_excerpt: text.slice(0, 1500),
      pdf_guide: pdfGuide,
      contains_untrusted_directives: directiveCheck.detected,
      untrusted_directive_notice: directiveCheck.notice,
      warnings,
    };
  }

  // CSV
  if (ext === 'csv' || mimeType === 'text/csv') {
    const raw = new TextDecoder('utf-8').decode(buffer);
    const directiveCheck = detectUntrustedDirectives(raw);
    const { headers, rows, foodCandidates } = parseCsvDocument(raw);
    return {
      file_name: fileName,
      mime_type: 'text/csv',
      size_bytes: sizeBytes,
      sha256_hex: sha256Hex,
      parser_version: DOCUMENT_PARSER_VERSION,
      kind: 'csv',
      status: 'to_verify',
      text_excerpt: raw.slice(0, 1200),
      csv_headers: headers,
      csv_rows_count: rows.length,
      csv_food_candidates: foodCandidates,
      contains_untrusted_directives: directiveCheck.detected,
      untrusted_directive_notice: directiveCheck.notice,
      warnings,
    };
  }

  // JSON
  if (ext === 'json' || mimeType === 'application/json') {
    const raw = new TextDecoder('utf-8').decode(buffer);
    const directiveCheck = detectUntrustedDirectives(raw);
    try {
      const parsed = JSON.parse(raw) as unknown;
      const rootType = Array.isArray(parsed) ? 'array' : typeof parsed;
      const topLevelKeys =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? Object.keys(parsed as Record<string, unknown>).slice(0, 30)
          : [];
      const itemCount = Array.isArray(parsed) ? parsed.length : null;
      return {
        file_name: fileName,
        mime_type: 'application/json',
        size_bytes: sizeBytes,
        sha256_hex: sha256Hex,
        parser_version: DOCUMENT_PARSER_VERSION,
        kind: 'json',
        status: 'to_verify',
        text_excerpt: raw.slice(0, 1200),
        json_summary: { rootType, topLevelKeys, itemCount },
        contains_untrusted_directives: directiveCheck.detected,
        untrusted_directive_notice: directiveCheck.notice,
        warnings,
      };
    } catch {
      return {
        file_name: fileName,
        mime_type: 'application/json',
        size_bytes: sizeBytes,
        sha256_hex: sha256Hex,
        parser_version: DOCUMENT_PARSER_VERSION,
        kind: 'json',
        status: 'error',
        text_excerpt: raw.slice(0, 400),
        contains_untrusted_directives: directiveCheck.detected,
        untrusted_directive_notice: directiveCheck.notice,
        warnings: ['File JSON non valido: controlla la sintassi del documento.'],
      };
    }
  }

  // TXT / Markdown
  if (ext === 'txt' || ext === 'md' || mimeType.startsWith('text/')) {
    const raw = new TextDecoder('utf-8').decode(buffer);
    const directiveCheck = detectUntrustedDirectives(raw);
    return {
      file_name: fileName,
      mime_type: mimeType || 'text/plain',
      size_bytes: sizeBytes,
      sha256_hex: sha256Hex,
      parser_version: DOCUMENT_PARSER_VERSION,
      kind: 'text',
      status: 'to_verify',
      text_excerpt: raw.slice(0, 1500),
      contains_untrusted_directives: directiveCheck.detected,
      untrusted_directive_notice: directiveCheck.notice,
      warnings,
    };
  }

  // Qualsiasi altro formato entro i limiti -> archiviabile ma «Estrazione non supportata» (F03)
  return {
    file_name: fileName,
    mime_type: mimeType || 'application/octet-stream',
    size_bytes: sizeBytes,
    sha256_hex: sha256Hex,
    parser_version: DOCUMENT_PARSER_VERSION,
    kind: 'unsupported',
    status: 'unsupported',
    text_excerpt: '',
    contains_untrusted_directives: false,
    untrusted_directive_notice: null,
    warnings: [
      'Estrazione non supportata per questo formato: il file verrà archiviato privatamente e resterà scaricabile senza inventare alcun dato (F03).',
    ],
  };
}
