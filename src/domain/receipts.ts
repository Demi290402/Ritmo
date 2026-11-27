import type { Food, PurchaseItemCategory, Unit } from './types';

export interface ReceiptLineDraft {
  id: string;
  original_description: string;
  suggested_food_id: string | null;
  food_name: string;
  item_category: PurchaseItemCategory;
  quantity: number | null;
  unit: Unit | null;
  unit_price_eur: number | null;
  line_total_eur: number;
  is_discount_or_refund: boolean;
  selected: boolean;
  /** Campi incerti/ambigui che richiedono verifica umana esplicita (F04) */
  ambiguous_fields: string[];
  notes?: string | null;
}

export interface ReceiptDraft {
  document_id: string | null;
  file_name: string;
  file_sha256: string;
  store_name: string;
  purchase_date: string; // YYYY-MM-DD
  date_ambiguous: boolean;
  document_total_eur: number | null;
  unattributed_only: boolean;
  unattributed_total_eur: number | null;
  lines: ReceiptLineDraft[];
  extraction_source: 'manual' | 'text_heuristic' | 'ai_backend';
  model_used?: string | null;
}

export interface ReceiptSummary {
  selectedLinesCount: number;
  totalLinesCount: number;
  excludedLinesCount: number;
  selectedTotalEur: number;
  documentTotalEur: number | null;
  /** Differenza tra totale documento e totale selezionato (es. righe escluse/non alimentari, F06) */
  differenceFromDocumentEur: number | null;
  hasAmbiguousSelectedFields: boolean;
  ambiguousSelectedCount: number;
}

function roundMoney(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Calcolo deterministico dei totali di verifica scontrino (F05, F06):
 * - Non inventa mai righe per far quadrare il totale documento.
 * - Distingue chiaramente totale selezionato e totale scontrino con relativa differenza.
 */
export function computeReceiptSummary(draft: ReceiptDraft): ReceiptSummary {
  if (draft.unattributed_only) {
    const tot = roundMoney(draft.unattributed_total_eur ?? draft.document_total_eur ?? 0);
    return {
      selectedLinesCount: 1,
      totalLinesCount: draft.lines.length,
      excludedLinesCount: draft.lines.length,
      selectedTotalEur: tot,
      documentTotalEur: draft.document_total_eur,
      differenceFromDocumentEur:
        draft.document_total_eur !== null ? roundMoney(draft.document_total_eur - tot) : null,
      hasAmbiguousSelectedFields: draft.date_ambiguous,
      ambiguousSelectedCount: draft.date_ambiguous ? 1 : 0,
    };
  }

  const selected = draft.lines.filter((l) => l.selected);
  let sum = 0;
  let ambiguousCount = draft.date_ambiguous ? 1 : 0;

  for (const line of selected) {
    const signed = line.is_discount_or_refund
      ? -Math.abs(line.line_total_eur)
      : line.line_total_eur;
    sum += signed;
    if (line.ambiguous_fields.length > 0) {
      ambiguousCount += 1;
    }
  }

  const selectedTotalEur = roundMoney(sum);
  const differenceFromDocumentEur =
    draft.document_total_eur !== null
      ? roundMoney(draft.document_total_eur - selectedTotalEur)
      : null;

  return {
    selectedLinesCount: selected.length,
    totalLinesCount: draft.lines.length,
    excludedLinesCount: draft.lines.length - selected.length,
    selectedTotalEur,
    documentTotalEur: draft.document_total_eur,
    differenceFromDocumentEur,
    hasAmbiguousSelectedFields: ambiguousCount > 0,
    ambiguousSelectedCount: ambiguousCount,
  };
}

/**
 * Abbina in modo deterministico la descrizione di una riga scontrino al catalogo alimenti dell'utente.
 * Se la corrispondenza è incerta (< 0.55), lascia suggested_food_id = null e segnala 'food_match' (F04).
 */
export function matchReceiptDescriptionToFood(
  description: string,
  foods: Food[],
): { food: Food | null; confident: boolean } {
  const clean = description
    .toLowerCase()
    .replace(/[^a-zàèéìòù0-9\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return { food: null, confident: false };

  const tokens = clean.split(' ').filter((t) => t.length >= 3);
  let bestFood: Food | null = null;
  let bestScore = 0;

  for (const food of foods) {
    const fname = food.name
      .toLowerCase()
      .replace(/[^a-zàèéìòù0-9\s]/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (fname === clean || clean.includes(fname) || fname.includes(clean)) {
      return { food, confident: true };
    }
    const fTokens = fname.split(' ').filter((t) => t.length >= 3);
    if (fTokens.length === 0 || tokens.length === 0) continue;
    let hits = 0;
    for (const ft of fTokens) {
      if (tokens.some((t) => t === ft || t.startsWith(ft) || ft.startsWith(t))) {
        hits += 1;
      }
    }
    const score = hits / Math.max(fTokens.length, 1);
    if (score > bestScore) {
      bestScore = score;
      bestFood = food;
    }
  }

  if (bestScore >= 0.65 && bestFood) {
    return { food: bestFood, confident: true };
  }
  if (bestScore >= 0.35 && bestFood) {
    return { food: bestFood, confident: false };
  }
  return { food: null, confident: false };
}

/**
 * Calcola un UUID deterministico RFC4122-compatibile da (userId, fileSha256, confirmationKey)
 * così ricaricare/riaprire lo stesso scontrino o ripetere la conferma NON raddoppia mai la spesa (F07).
 */
export async function deriveReceiptMutationUuid(
  userId: string,
  fileSha256: string,
  confirmationBatchKey: string,
): Promise<string> {
  const raw = new TextEncoder().encode(`ritmo-receipt-v1:${userId}:${fileSha256}:${confirmationBatchKey}`);
  const hashBuf = await globalThis.crypto.subtle.digest('SHA-256', raw);
  const bytes = new Uint8Array(hashBuf).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
