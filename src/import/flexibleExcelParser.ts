import { SLOT_DEFAULT_TIMES, SLOT_ORDER, WEEKDAY_NAMES_IT } from '../domain/dates';
import { addMacros, emptyMacros, scaleMacros } from '../domain/nutrition';
import type { MealSlot, Unit } from '../domain/types';
import type {
  ExcelImportPreview,
  ParsedDayTemplateSummary,
  ParsedFoodDraft,
  ParsedPlannedSlotDraft,
  ParsedRecipeDraft,
} from './excelPlanParser';
import type { XlsxSheet, XlsxWorkbook } from './xlsxReader';

export const FLEXIBLE_EXCEL_PARSER_VERSION = 'ritmo-xlsx-flex-v1';

export interface RawSheetPreview {
  sheetName: string;
  totalRows: number;
  maxCols: number;
  rows: Array<{ rowNumber: number; cells: string[] }>;
}

export interface ManualExcelMappingConfig {
  sheetName: string;
  mode: 'weekly_plan' | 'foods_catalog';
  headerRowNumber: number; // 0 = nessuna intestazione
  // Piano settimanale
  dayCol?: number | null;
  slotCol?: number | null;
  titleCol?: number | null;
  quantityCol?: number | null;
  kcalCol?: number | null;
  proteinCol?: number | null;
  carbsCol?: number | null;
  fatCol?: number | null;
  fibreCol?: number | null;
  notesCol?: number | null;
  // Catalogo alimenti
  foodNameCol?: number | null;
  unitCol?: number | null;
  categoryCol?: number | null;
  packPriceCol?: number | null;
  packQtyCol?: number | null;
}

function norm(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function strOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).replace(/\r\n/g, '\n').trim();
  return s.length > 0 ? s : null;
}

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return null;
  const cleaned = String(value)
    .trim()
    .replace(/\s/g, '')
    .replace(/€/g, '')
    .replace(/%/g, '')
    .replace(/kcal$/i, '')
    .replace(/g$/i, '');
  if (!cleaned) return null;
  const normalized =
    cleaned.includes(',') && cleaned.includes('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.includes(',')
        ? cleaned.replace(',', '.')
        : cleaned;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

function parseFlexibleUnit(raw: unknown): Unit {
  const s = norm(raw);
  if (s === 'ml' || s === 'l' || s === 'lt') return 'ml';
  if (s === 'pz' || s === 'pezzi' || s === 'pezzo' || s === 'uova' || s === 'fette') return 'pz';
  if (s === 'porzione' || s === 'porzioni' || s === 'porz') return 'porzione';
  return 'g';
}

export function mapFlexibleWeekday(raw: unknown): number {
  const s = norm(raw).replace(/[:\-–.,]/g, ' ').trim();
  if (!s) return -1;
  const first = s.split(' ')[0];
  if (first === 'lunedi' || first === 'lun' || first === 'monday' || first === 'mon' || s === 'giorno 1' || s === 'day 1') return 0;
  if (first === 'martedi' || first === 'mar' || first === 'tuesday' || first === 'tue' || s === 'giorno 2' || s === 'day 2') return 1;
  if (first === 'mercoledi' || first === 'mer' || first === 'wednesday' || first === 'wed' || s === 'giorno 3' || s === 'day 3') return 2;
  if (first === 'giovedi' || first === 'gio' || first === 'thursday' || first === 'thu' || s === 'giorno 4' || s === 'day 4') return 3;
  if (first === 'venerdi' || first === 'ven' || first === 'friday' || first === 'fri' || s === 'giorno 5' || s === 'day 5') return 4;
  if (first === 'sabato' || first === 'sab' || first === 'saturday' || first === 'sat' || s === 'giorno 6' || s === 'day 6') return 5;
  if (first === 'domenica' || first === 'dom' || first === 'sunday' || first === 'sun' || s === 'giorno 7' || s === 'day 7') return 6;
  return -1;
}

export function mapFlexibleSlot(raw: unknown, seenLunchInDay = false): MealSlot | null {
  const s = norm(raw).replace(/[:\-–.]/g, ' ').trim();
  if (!s || s.startsWith('totale') || s.startsWith('media')) return null;
  if (s.includes('colazion') || s.includes('breakfast')) return 'colazione';
  if (s.includes('merend') || s.includes('pomerigg') || s.includes('afternoon') || s.includes('spuntino 2') || s.includes('snack 2') || s.includes('pre cena') || s.includes('post workout')) {
    return 'merenda';
  }
  if (s.includes('spuntin') || s.includes('snack') || s.includes('meta mattina') || s.includes('mattut')) {
    return seenLunchInDay ? 'merenda' : 'spuntino';
  }
  if (s.includes('pranz') || s.includes('lunch')) return 'pranzo';
  if (s.includes('cen') || s.includes('dinner')) return 'cena';
  return null;
}

/**
 * Estrae macro/kcal SOLO se scritti esplicitamente nel testo della cella (es. "(420 kcal)").
 * Non inventa mai valori se assenti (SPEC §10).
 */
function extractExplicitMacrosFromText(text: string): {
  kcal: number | null;
  protein_g: number | null;
  carbohydrate_g: number | null;
  fat_g: number | null;
  fibre_g: number | null;
} {
  const kcalMatch = text.match(/(\d+(?:[.,]\d+)?)\s*kcal\b/i);
  const protMatch = text.match(/(?:proteine|prot|p)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*g?\b/i);
  const carbMatch = text.match(/(?:carboidrati|carbo|cho|c)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*g?\b/i);
  const fatMatch = text.match(/(?:grassi|lipidi|fat|g)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*g?\b/i);
  const fibMatch = text.match(/(?:fibre|fibra)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*g?\b/i);
  const toN = (m: RegExpMatchArray | null) => (m ? numOrNull(m[1]) : null);
  return {
    kcal: toN(kcalMatch),
    protein_g: toN(protMatch),
    carbohydrate_g: toN(carbMatch),
    fat_g: toN(fatMatch),
    fibre_g: toN(fibMatch),
  };
}

export function buildRawSheetsPreview(wb: XlsxWorkbook): RawSheetPreview[] {
  return wb.sheetNames.map((sheetName) => {
    const sheet = wb.sheets.get(sheetName);
    if (!sheet) return { sheetName, totalRows: 0, maxCols: 0, rows: [] };
    let maxCols = 0;
    const rows: Array<{ rowNumber: number; cells: string[] }> = [];
    for (const rowNumber of sheet.rowNumbers) {
      const row = sheet.rows.get(rowNumber);
      if (!row) continue;
      let rowMaxCol = -1;
      let hasNonEmpty = false;
      for (const [colIdx, cell] of row.entries()) {
        if (strOrNull(cell.value) !== null) {
          hasNonEmpty = true;
          if (colIdx > rowMaxCol) rowMaxCol = colIdx;
        }
      }
      if (!hasNonEmpty) continue;
      const colCount = Math.min(rowMaxCol + 1, 20);
      if (colCount > maxCols) maxCols = colCount;
      if (rows.length < 40) {
        const cells: string[] = [];
        for (let c = 0; c < colCount; c++) {
          cells.push(strOrNull(row.get(c)?.value) ?? '');
        }
        rows.push({ rowNumber, cells });
      }
    }
    return {
      sheetName,
      totalRows: sheet.rowNumbers.length,
      maxCols,
      rows,
    };
  });
}

function getSheetCell(sheet: XlsxSheet, rowNum: number, colIdx: number | null | undefined): unknown {
  if (colIdx === null || colIdx === undefined || colIdx < 0) return null;
  return sheet.rows.get(rowNum)?.get(colIdx)?.value ?? null;
}

function getSheetMaxCol(sheet: XlsxSheet): number {
  let max = 0;
  for (const row of sheet.rows.values()) {
    for (const colIdx of row.keys()) {
      if (colIdx > max) max = colIdx;
    }
  }
  return Math.min(max, 30);
}

interface RawMealSlotEntry {
  weekday_index: number;
  slot_type: MealSlot;
  title: string;
  notes: string | null;
  kcal: number | null;
  protein_g: number | null;
  carbohydrate_g: number | null;
  fat_g: number | null;
  fibre_g: number | null;
  source_sheet: string;
  source_row: string;
}

function slotCategoryLabel(slot: MealSlot): string {
  switch (slot) {
    case 'colazione':
      return 'Colazione';
    case 'spuntino':
      return 'Spuntino';
    case 'pranzo':
      return 'Pranzo';
    case 'merenda':
      return 'Merenda';
    case 'cena':
      return 'Cena';
    default:
      return 'Pasto';
  }
}

function shortMealTitle(rawText: string, slot: MealSlot): string {
  const firstLine = rawText
    .split(/\n|;/)
    .map((s) => s.trim())
    .find(Boolean) ?? rawText.trim();
  const cleaned = firstLine.replace(/\s+/g, ' ').trim();
  if (!cleaned) return slotCategoryLabel(slot);
  return cleaned.length > 72 ? `${cleaned.slice(0, 69)}…` : cleaned;
}

/**
 * Converte liste di alimenti e/o pasti estratti flessibilmente in un ExcelImportPreview
 * completamente compatibile con confirmExcelImport (LocalSandbox + Supabase RPC).
 */
function assembleFlexiblePreview(params: {
  wb: XlsxWorkbook;
  fileName: string;
  importMode: NonNullable<ExcelImportPreview['import_mode']>;
  importModeLabel: string;
  headerProvenance: Record<string, number>;
  foods: ParsedFoodDraft[];
  mealEntries: RawMealSlotEntry[];
  warnings: string[];
}): ExcelImportPreview {
  const { wb, fileName, importMode, importModeLabel, headerProvenance, foods, mealEntries, warnings } =
    params;

  // Combina righe multiple che appartengono allo stesso (weekday_index, slot_type)
  const groupedSlots = new Map<string, RawMealSlotEntry>();
  for (const entry of mealEntries) {
    const key = `${entry.weekday_index}:${entry.slot_type}`;
    const existing = groupedSlots.get(key);
    if (!existing) {
      groupedSlots.set(key, { ...entry });
    } else {
      const combinedTitle =
        existing.title.toLowerCase() === entry.title.toLowerCase()
          ? existing.title
          : `${existing.title}\n${entry.title}`;
      const combinedNotes = [existing.notes, entry.notes].filter(Boolean).join(' · ') || null;
      const sumOpt = (a: number | null, b: number | null) =>
        a !== null || b !== null ? (a ?? 0) + (b ?? 0) : null;
      groupedSlots.set(key, {
        ...existing,
        title: combinedTitle,
        notes: combinedNotes,
        kcal: sumOpt(existing.kcal, entry.kcal),
        protein_g: sumOpt(existing.protein_g, entry.protein_g),
        carbohydrate_g: sumOpt(existing.carbohydrate_g, entry.carbohydrate_g),
        fat_g: sumOpt(existing.fat_g, entry.fat_g),
        fibre_g: sumOpt(existing.fibre_g, entry.fibre_g),
      });
    }
  }

  // Crea ricette deduplicate per testo+slot
  const recipes: ParsedRecipeDraft[] = [];
  const recipeByKey = new Map<string, ParsedRecipeDraft>();
  const dayMap = new Map<number, ParsedDayTemplateSummary>();
  let recipesWithoutMacros = 0;

  for (const entry of groupedSlots.values()) {
    const fullText = entry.title.trim();
    if (!fullText) continue;

    const inlineMacros = extractExplicitMacrosFromText(fullText);
    const kcal = entry.kcal ?? inlineMacros.kcal;
    const protein_g = entry.protein_g ?? inlineMacros.protein_g;
    const carbohydrate_g = entry.carbohydrate_g ?? inlineMacros.carbohydrate_g;
    const fat_g = entry.fat_g ?? inlineMacros.fat_g;
    const fibre_g = entry.fibre_g ?? inlineMacros.fibre_g;

    const dedupKey = `${entry.slot_type}::${norm(fullText)}::${kcal ?? 'null'}`;
    let recipe = recipeByKey.get(dedupKey);
    if (!recipe) {
      const code = `XLSX-${entry.slot_type.slice(0, 1).toUpperCase()}${recipes.length + 1}`;
      const displayName = shortMealTitle(fullText, entry.slot_type);
      const extraNotesParts: string[] = [];
      if (fullText !== displayName || fullText.includes('\n')) {
        extraNotesParts.push(fullText);
      }
      if (entry.notes) {
        extraNotesParts.push(entry.notes);
      }
      if (kcal === null) {
        recipesWithoutMacros += 1;
      }
      recipe = {
        external_source_id: code,
        name: displayName,
        category: slotCategoryLabel(entry.slot_type),
        servings: 1,
        is_manual_estimate: true,
        manual_kcal: kcal,
        manual_protein_g: protein_g,
        manual_carbohydrate_g: carbohydrate_g,
        manual_fat_g: fat_g,
        manual_fibre_g: fibre_g,
        manual_estimated_cost_eur: null,
        prep_minutes: null,
        logistics_label: 'A casa',
        requires_fridge: false,
        requires_microwave: false,
        preparation_notes: extraNotesParts.length > 0 ? extraNotesParts.join('\n') : null,
        ingredients: [],
        computed_totals: {
          kcal: kcal ?? 0,
          protein_g: protein_g ?? 0,
          carbohydrate_g: carbohydrate_g ?? 0,
          fat_g: fat_g ?? 0,
          fibre_g: fibre_g ?? 0,
          planned_cost_eur: 0,
        },
        source_sheet: entry.source_sheet,
        source_row: entry.source_row,
      };
      recipeByKey.set(dedupKey, recipe);
      recipes.push(recipe);
    }

    let daySummary = dayMap.get(entry.weekday_index);
    if (!daySummary) {
      daySummary = {
        weekday_index: entry.weekday_index,
        weekday: WEEKDAY_NAMES_IT[entry.weekday_index] ?? `Giorno ${entry.weekday_index + 1}`,
        context: '',
        note: null,
        recipe_ids: [],
        slots: [],
        totals: { ...emptyMacros(), planned_cost_eur: 0 },
      };
      dayMap.set(entry.weekday_index, daySummary);
    }

    const slotDraft: ParsedPlannedSlotDraft = {
      weekday_index: entry.weekday_index,
      weekday_name: daySummary.weekday,
      day_context: '',
      day_note: null,
      slot_type: entry.slot_type,
      slot_order: SLOT_ORDER[entry.slot_type] ?? daySummary.slots.length,
      scheduled_time: SLOT_DEFAULT_TIMES[entry.slot_type] ?? '12:00',
      recipe_external_id: recipe.external_source_id,
      servings: 1,
      source_sheet: entry.source_sheet,
      source_row: entry.source_row,
    };

    daySummary.slots.push(slotDraft);
    daySummary.recipe_ids.push(recipe.external_source_id);
    daySummary.totals = {
      ...addMacros(daySummary.totals, recipe.computed_totals),
      planned_cost_eur: daySummary.totals.planned_cost_eur,
    };
  }

  for (const d of dayMap.values()) {
    d.slots.sort((a, b) => a.slot_order - b.slot_order);
  }

  const dailyTemplate = Array.from(dayMap.values()).sort(
    (a, b) => a.weekday_index - b.weekday_index,
  );
  const plannedSlots = dailyTemplate.flatMap((d) => d.slots);
  const divisor = dailyTemplate.length > 0 ? dailyTemplate.length : 1;
  const weekSumMacros = dailyTemplate.reduce((acc, d) => addMacros(acc, d.totals), emptyMacros());
  const dailyAverage = scaleMacros(weekSumMacros, 1 / divisor);

  const finalWarnings = [...warnings];
  if (recipesWithoutMacros > 0) {
    finalWarnings.push(
      `${recipesWithoutMacros} ricette/pasti non riportano kcal esplicite nel file Excel: sono stati importati senza inventare macro (potrai inserire o modificare macro e ingredienti in Alimentazione).`,
    );
  }

  return {
    parser_version: FLEXIBLE_EXCEL_PARSER_VERSION,
    import_mode: importMode,
    import_mode_label: importModeLabel,
    raw_sheets_preview: buildRawSheetsPreview(wb),
    file_name: fileName,
    size_bytes: wb.sizeBytes,
    sha256_hex: wb.sha256Hex,
    sheets_found: wb.sheetNames,
    header_provenance: headerProvenance,
    foods,
    recipes,
    ingredient_links: [],
    daily_template: dailyTemplate,
    planned_slots: plannedSlots,
    body_measurements_from_progressi: [],
    guide: null,
    counts: {
      foods: foods.length,
      recipes: recipes.length,
      recipe_ingredient_links: 0,
      template_days: dailyTemplate.length,
      planned_meal_occurrences: plannedSlots.length,
      consumed_meals_created: 0,
      body_measurements_from_empty_Progressi: 0,
    },
    daily_average: dailyAverage,
    costs_eur: {
      planned_ingredient_portions: 0,
      initial_checkout_empty_pantry: 0,
      separate_restaurant_estimate: 0,
      plan_portions_plus_restaurant: 0,
      actual_purchases_created: 0,
    },
    warnings: finalWarnings,
  };
}

/**
 * Strategia 1: Estrae una tabella di alimenti da qualsiasi foglio (senza richiedere nome foglio "Alimenti" né colonna ID).
 */
function tryExtractFoodsFromSheet(
  sheet: XlsxSheet,
): { headerRow: number; foods: ParsedFoodDraft[] } | null {
  for (const rowNum of sheet.rowNumbers) {
    const row = sheet.rows.get(rowNum);
    if (!row) continue;
    let nameCol: number | null = null;
    let idCol: number | null = null;
    let kcalCol: number | null = null;
    let unitCol: number | null = null;
    let protCol: number | null = null;
    let carbCol: number | null = null;
    let fatCol: number | null = null;
    let fibCol: number | null = null;
    let catCol: number | null = null;
    let priceCol: number | null = null;
    let qtyCol: number | null = null;
    let noteCol: number | null = null;

    for (const [colIdx, cell] of row.entries()) {
      const h = norm(cell.value);
      if (!h) continue;
      if (idCol === null && (h === 'id' || h === 'codice' || h === 'id esterno')) idCol = colIdx;
      else if (
        nameCol === null &&
        (h.includes('alimento') || h === 'nome' || h.includes('cibo') || h.includes('prodotto') || h === 'food' || h === 'item')
      ) {
        nameCol = colIdx;
      } else if (kcalCol === null && (h.includes('kcal') || h.includes('calori') || h.includes('energia'))) {
        kcalCol = colIdx;
      } else if (unitCol === null && (h.includes('unita') || h === 'unit')) {
        unitCol = colIdx;
      } else if (protCol === null && (h.includes('protein') || h === 'p' || h === 'prot')) {
        protCol = colIdx;
      } else if (carbCol === null && (h.includes('carbo') || h === 'cho' || h === 'c')) {
        carbCol = colIdx;
      } else if (fatCol === null && (h.includes('grass') || h.includes('lipid') || h === 'fat' || h === 'g')) {
        fatCol = colIdx;
      } else if (fibCol === null && h.includes('fibr')) {
        fibCol = colIdx;
      } else if (catCol === null && (h.includes('categori') || h.includes('gruppo'))) {
        catCol = colIdx;
      } else if (priceCol === null && (h.includes('prezz') || h.includes('cost'))) {
        priceCol = colIdx;
      } else if (qtyCol === null && (h.includes('confezion') || h.includes('utilizzabil') || h.includes('peso conf'))) {
        qtyCol = colIdx;
      } else if (noteCol === null && h.includes('not')) {
        noteCol = colIdx;
      }
    }

    // Assicuriamoci che non sia in realtà una tabella piano (se ha colonna "giorno" o "pasto" la lasciamo al parser piano)
    const rowValues = Array.from(row.values()).map((c) => norm(c.value));
    const looksLikeMealPlan =
      rowValues.some((v) => v === 'giorno' || v === 'pasto' || v === 'slot') &&
      !rowValues.some((v) => v.includes('100'));

    if (nameCol !== null && kcalCol !== null && !looksLikeMealPlan) {
      const foods: ParsedFoodDraft[] = [];
      const seen = new Set<string>();
      for (const r of sheet.rowNumbers) {
        if (r <= rowNum) continue;
        const name = strOrNull(getSheetCell(sheet, r, nameCol));
        const kcal = numOrNull(getSheetCell(sheet, r, kcalCol));
        if (!name || kcal === null || kcal < 0) continue;
        if (norm(name).startsWith('totale') || norm(name).startsWith('media')) continue;
        const rawId = strOrNull(getSheetCell(sheet, r, idCol));
        const extId = rawId ?? `XLSX-F${foods.length + 1}`;
        const dedupKey = norm(extId);
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        foods.push({
          external_source_id: extId,
          name,
          unit: parseFlexibleUnit(getSheetCell(sheet, r, unitCol)),
          kcal_per_100: kcal,
          protein_g_per_100: numOrNull(getSheetCell(sheet, r, protCol)) ?? 0,
          carbohydrate_g_per_100: numOrNull(getSheetCell(sheet, r, carbCol)) ?? 0,
          fat_g_per_100: numOrNull(getSheetCell(sheet, r, fatCol)) ?? 0,
          fibre_g_per_100: numOrNull(getSheetCell(sheet, r, fibCol)) ?? 0,
          package_price_eur: numOrNull(getSheetCell(sheet, r, priceCol)),
          package_usable_quantity: numOrNull(getSheetCell(sheet, r, qtyCol)),
          category: strOrNull(getSheetCell(sheet, r, catCol)) ?? 'Altro',
          notes: strOrNull(getSheetCell(sheet, r, noteCol)),
          macro_source: `Excel ${sheet.name}!R${r}`,
          price_source: null,
          source_sheet: sheet.name,
          source_row: `R${r}`,
        });
      }
      if (foods.length > 0) {
        return { headerRow: rowNum, foods };
      }
    }
  }
  return null;
}

/**
 * Strategia 2: Griglia settimanale a matrice:
 * - Orientamento A: colonne = Lunedì..Domenica, prima colonna = Colazione/Spuntino/Pranzo/Merenda/Cena
 * - Orientamento B: righe = Lunedì..Domenica, intestazione colonne = Colazione/Pranzo/Cena...
 */
function tryExtractWeeklyMatrixFromSheet(
  sheet: XlsxSheet,
): { headerRow: number; entries: RawMealSlotEntry[]; orientation: 'days_as_columns' | 'days_as_rows' } | null {
  // Orientamento A: intestazione con >= 3 giorni settimana su colonne distinte
  for (const rowNum of sheet.rowNumbers) {
    const row = sheet.rows.get(rowNum);
    if (!row) continue;
    const dayColMap = new Map<number, number>(); // colIdx -> weekday_index
    const seenDays = new Set<number>();
    for (const [colIdx, cell] of row.entries()) {
      const wd = mapFlexibleWeekday(cell.value);
      if (wd !== -1 && !seenDays.has(wd)) {
        dayColMap.set(colIdx, wd);
        seenDays.add(wd);
      }
    }
    if (dayColMap.size >= 3) {
      const firstDayCol = Math.min(...dayColMap.keys());
      const entries: RawMealSlotEntry[] = [];
      let currentSlot: MealSlot | null = null;
      let seenLunch = false;

      for (const r of sheet.rowNumbers) {
        if (r <= rowNum) continue;
        // Cerca l'etichetta dello slot nelle colonne a sinistra del primo giorno (di solito col 0)
        let rowSlotLabel: string | null = null;
        for (let c = 0; c < Math.max(firstDayCol, 1); c++) {
          const v = strOrNull(getSheetCell(sheet, r, c));
          if (v) {
            rowSlotLabel = v;
            break;
          }
        }
        if (rowSlotLabel) {
          if (norm(rowSlotLabel).startsWith('totale') || norm(rowSlotLabel).startsWith('media')) {
            currentSlot = null;
            continue;
          }
          const detected = mapFlexibleSlot(rowSlotLabel, seenLunch);
          if (detected) {
            currentSlot = detected;
            if (detected === 'pranzo') seenLunch = true;
          }
        }
        if (!currentSlot) continue;

        for (const [colIdx, wd] of dayColMap.entries()) {
          const text = strOrNull(getSheetCell(sheet, r, colIdx));
          if (!text || text === '-' || text === '—') continue;
          if (norm(text).startsWith('totale')) continue;
          entries.push({
            weekday_index: wd,
            slot_type: currentSlot,
            title: text,
            notes: null,
            kcal: null,
            protein_g: null,
            carbohydrate_g: null,
            fat_g: null,
            fibre_g: null,
            source_sheet: sheet.name,
            source_row: `R${r}`,
          });
        }
      }

      if (entries.length > 0) {
        return { headerRow: rowNum, entries, orientation: 'days_as_columns' };
      }
    }
  }

  // Orientamento B: intestazione con >= 2 slot pasto su colonne distinte e righe = Lunedì..Domenica
  for (const rowNum of sheet.rowNumbers) {
    const row = sheet.rows.get(rowNum);
    if (!row) continue;
    const slotColMap = new Map<number, MealSlot>();
    let seenLunch = false;
    for (const [colIdx, cell] of Array.from(row.entries()).sort((a, b) => a[0] - b[0])) {
      const slot = mapFlexibleSlot(cell.value, seenLunch);
      if (slot) {
        slotColMap.set(colIdx, slot);
        if (slot === 'pranzo') seenLunch = true;
      }
    }
    if (slotColMap.size >= 2) {
      const firstSlotCol = Math.min(...slotColMap.keys());
      const entries: RawMealSlotEntry[] = [];
      let currentWd = -1;

      for (const r of sheet.rowNumbers) {
        if (r <= rowNum) continue;
        for (let c = 0; c < Math.max(firstSlotCol, 1); c++) {
          const v = strOrNull(getSheetCell(sheet, r, c));
          if (v) {
            if (norm(v).startsWith('totale') || norm(v).startsWith('media')) {
              currentWd = -1;
            } else {
              const wd = mapFlexibleWeekday(v);
              if (wd !== -1) currentWd = wd;
            }
            break;
          }
        }
        if (currentWd === -1) continue;

        for (const [colIdx, slot] of slotColMap.entries()) {
          const text = strOrNull(getSheetCell(sheet, r, colIdx));
          if (!text || text === '-' || text === '—') continue;
          entries.push({
            weekday_index: currentWd,
            slot_type: slot,
            title: text,
            notes: null,
            kcal: null,
            protein_g: null,
            carbohydrate_g: null,
            fat_g: null,
            fibre_g: null,
            source_sheet: sheet.name,
            source_row: `R${r}`,
          });
        }
      }

      if (entries.length > 0) {
        return { headerRow: rowNum, entries, orientation: 'days_as_rows' };
      }
    }
  }

  return null;
}

/**
 * Strategia 3: Tabella piatta di pasti (colonne Giorno / Pasto / Descrizione / Quantità / kcal)
 * OPPURE blocchi verticali per giorno ("Lunedì" seguito da "Colazione | ..." senza colonna Codice).
 */
function tryExtractTabularPlanFromSheet(
  sheet: XlsxSheet,
): { headerRow: number; entries: RawMealSlotEntry[]; repeatedTemplateWarning?: string } | null {
  // 3A. Tabella con intestazioni esplicite
  for (const rowNum of sheet.rowNumbers) {
    const row = sheet.rows.get(rowNum);
    if (!row) continue;
    let dayCol: number | null = null;
    let slotCol: number | null = null;
    let titleCol: number | null = null;
    let qtyCol: number | null = null;
    let kcalCol: number | null = null;
    let protCol: number | null = null;
    let carbCol: number | null = null;
    let fatCol: number | null = null;
    let fibCol: number | null = null;
    let noteCol: number | null = null;

    for (const [colIdx, cell] of row.entries()) {
      const h = norm(cell.value);
      if (!h) continue;
      if (dayCol === null && (h.includes('giorno') || h === 'day' || h === 'data')) dayCol = colIdx;
      else if (slotCol === null && (h === 'pasto' || h.includes('slot') || h === 'meal' || h.includes('momento'))) slotCol = colIdx;
      else if (
        titleCol === null &&
        (h.includes('piatto') || h.includes('ricett') || h.includes('descrizion') || h.includes('menu') || h.includes('alimento') || h.includes('cibo') || h.includes('cosa') || h.includes('portat') || h.includes('titol') || h === 'nome')
      ) {
        titleCol = colIdx;
      } else if (qtyCol === null && (h.includes('quantit') || h.includes('gramm') || h.includes('porzion') || h === 'g' || h === 'gr')) {
        qtyCol = colIdx;
      } else if (kcalCol === null && (h.includes('kcal') || h.includes('calori') || h.includes('energia'))) {
        kcalCol = colIdx;
      } else if (protCol === null && (h.includes('protein') || h === 'prot' || h === 'p')) {
        protCol = colIdx;
      } else if (carbCol === null && (h.includes('carbo') || h === 'cho' || h === 'c')) {
        carbCol = colIdx;
      } else if (fatCol === null && (h.includes('grass') || h.includes('lipid') || h === 'fat')) {
        fatCol = colIdx;
      } else if (fibCol === null && h.includes('fibr')) {
        fibCol = colIdx;
      } else if (noteCol === null && (h.includes('not') || h.includes('alternativ') || h.includes('sostituz'))) {
        noteCol = colIdx;
      }
    }

    if (slotCol !== null && titleCol !== null) {
      const entries: RawMealSlotEntry[] = [];
      let currentWd = -1;
      let currentSlot: MealSlot | null = null;
      let seenLunchForDay = false;
      let anyExplicitDay = false;

      for (const r of sheet.rowNumbers) {
        if (r <= rowNum) continue;
        const rawDay = getSheetCell(sheet, r, dayCol);
        const rawSlot = getSheetCell(sheet, r, slotCol);
        const rawTitle = strOrNull(getSheetCell(sheet, r, titleCol));
        if (rawDay !== null) {
          const wd = mapFlexibleWeekday(rawDay);
          if (wd !== -1) {
            if (wd !== currentWd) seenLunchForDay = false;
            currentWd = wd;
            anyExplicitDay = true;
          }
        }
        if (rawSlot !== null) {
          const maybeWdInSlot = mapFlexibleWeekday(rawSlot);
          if (maybeWdInSlot !== -1) {
            if (maybeWdInSlot !== currentWd) seenLunchForDay = false;
            currentWd = maybeWdInSlot;
            anyExplicitDay = true;
            continue;
          }
          const slot = mapFlexibleSlot(rawSlot, seenLunchForDay);
          if (slot) {
            currentSlot = slot;
            if (slot === 'pranzo') seenLunchForDay = true;
          }
        }
        if (!rawTitle || !currentSlot) continue;
        if (norm(rawTitle).startsWith('totale') || norm(rawTitle).startsWith('media')) continue;

        const qty = strOrNull(getSheetCell(sheet, r, qtyCol));
        const formattedTitle = qty ? `${rawTitle} (${qty})` : rawTitle;
        entries.push({
          weekday_index: currentWd === -1 ? 0 : currentWd,
          slot_type: currentSlot,
          title: formattedTitle,
          notes: strOrNull(getSheetCell(sheet, r, noteCol)),
          kcal: numOrNull(getSheetCell(sheet, r, kcalCol)),
          protein_g: numOrNull(getSheetCell(sheet, r, protCol)),
          carbohydrate_g: numOrNull(getSheetCell(sheet, r, carbCol)),
          fat_g: numOrNull(getSheetCell(sheet, r, fatCol)),
          fibre_g: numOrNull(getSheetCell(sheet, r, fibCol)),
          source_sheet: sheet.name,
          source_row: `R${r}`,
        });
      }

      if (entries.length > 0) {
        if (!anyExplicitDay) {
          // Giornata tipo senza giorni settimana: replica su Lunedì..Domenica con avviso trasparente
          const expanded: RawMealSlotEntry[] = [];
          for (let wd = 0; wd < 7; wd++) {
            for (const e of entries) expanded.push({ ...e, weekday_index: wd });
          }
          return {
            headerRow: rowNum,
            entries: expanded,
            repeatedTemplateWarning: `Il foglio "${sheet.name}" contiene una giornata tipo senza giorni della settimana: i pasti sono stati proposti su tutta la settimana (Lunedì–Domenica) e potrai scambiarli liberamente nel Piano.`,
          };
        }
        return { headerRow: rowNum, entries };
      }
    }
  }

  // 3B. Blocchi verticali liberi (es. riga "Lunedì", poi "Colazione | Latte e avena", "Pranzo | Pasta...")
  const maxCol = getSheetMaxCol(sheet);
  const verticalEntries: RawMealSlotEntry[] = [];
  let currentWd = -1;
  let currentSlot: MealSlot | null = null;
  let seenLunch = false;
  let anyDayFound = false;

  for (const r of sheet.rowNumbers) {
    const col0 = strOrNull(getSheetCell(sheet, r, 0));
    if (!col0) continue;
    if (norm(col0).startsWith('totale') || norm(col0).startsWith('media')) {
      currentSlot = null;
      continue;
    }

    const wd = mapFlexibleWeekday(col0);
    if (wd !== -1) {
      currentWd = wd;
      currentSlot = null;
      seenLunch = false;
      anyDayFound = true;
      continue;
    }

    const slot = mapFlexibleSlot(col0, seenLunch);
    if (slot) {
      currentSlot = slot;
      if (slot === 'pranzo') seenLunch = true;
      // Raccoglie il testo dalle celle adiacenti sulla stessa riga
      const restParts: string[] = [];
      for (let c = 1; c <= maxCol; c++) {
        const v = strOrNull(getSheetCell(sheet, r, c));
        if (v && v !== '-' && v !== '—') restParts.push(v);
      }
      if (restParts.length > 0) {
        verticalEntries.push({
          weekday_index: currentWd === -1 ? 0 : currentWd,
          slot_type: slot,
          title: restParts.join(' · '),
          notes: null,
          kcal: null,
          protein_g: null,
          carbohydrate_g: null,
          fat_g: null,
          fibre_g: null,
          source_sheet: sheet.name,
          source_row: `R${r}`,
        });
      }
      continue;
    }

    // Righe di continuazione sotto uno slot già aperto
    if (currentSlot && (anyDayFound || verticalEntries.length > 0)) {
      const parts: string[] = [col0];
      for (let c = 1; c <= Math.min(maxCol, 4); c++) {
        const v = strOrNull(getSheetCell(sheet, r, c));
        if (v && v !== '-' && v !== '—') parts.push(v);
      }
      verticalEntries.push({
        weekday_index: currentWd === -1 ? 0 : currentWd,
        slot_type: currentSlot,
        title: parts.join(' '),
        notes: null,
        kcal: null,
        protein_g: null,
        carbohydrate_g: null,
        fat_g: null,
        fibre_g: null,
        source_sheet: sheet.name,
        source_row: `R${r}`,
      });
    }
  }

  if (verticalEntries.length > 0) {
    if (!anyDayFound) {
      const expanded: RawMealSlotEntry[] = [];
      for (let wd = 0; wd < 7; wd++) {
        for (const e of verticalEntries) expanded.push({ ...e, weekday_index: wd });
      }
      return {
        headerRow: sheet.rowNumbers[0] ?? 1,
        entries: expanded,
        repeatedTemplateWarning: `Il foglio "${sheet.name}" descrive una giornata tipo senza giorni specifici: i pasti sono stati proposti su Lunedì–Domenica.`,
      };
    }
    return { headerRow: sheet.rowNumbers[0] ?? 1, entries: verticalEntries };
  }

  return null;
}

/**
 * Parser flessibile multi-layout per QUALSIASI file Excel (.xlsx) di piano alimentare o alimenti.
 * Non richiede nomi di foglio fissi ("Alimenti", "Pasti", "Settimana") e non blocca mai l'utente
 * con errori secchi: se la struttura è personalizzata espone la mappatura manuale foglio/colonne.
 */
export function parseFlexibleExcelWorkbook(
  wb: XlsxWorkbook,
  fileName: string,
  reasonNote?: string,
): ExcelImportPreview {
  const warnings: string[] = [];
  if (reasonNote) warnings.push(reasonNote);
  const headerProvenance: Record<string, number> = {};

  let foods: ParsedFoodDraft[] = [];
  let mealEntries: RawMealSlotEntry[] = [];
  let detectedMode: NonNullable<ExcelImportPreview['import_mode']> = 'manual_mapping_needed';
  let detectedLabel = 'Struttura personalizzata — scegli foglio e colonne';

  // 1. Cerca eventuali tabelle alimenti su qualsiasi foglio
  for (const name of wb.sheetNames) {
    const sheet = wb.sheets.get(name);
    if (!sheet) continue;
    const foundFoods = tryExtractFoodsFromSheet(sheet);
    if (foundFoods && foundFoods.foods.length > foods.length) {
      foods = foundFoods.foods;
      headerProvenance[sheet.name] = foundFoods.headerRow;
    }
  }

  // 2. Cerca una griglia settimanale a matrice (es. colonne Lun..Dom × righe Colazione..Cena)
  for (const name of wb.sheetNames) {
    const sheet = wb.sheets.get(name);
    if (!sheet) continue;
    const matrix = tryExtractWeeklyMatrixFromSheet(sheet);
    if (matrix && matrix.entries.length > mealEntries.length) {
      mealEntries = matrix.entries;
      headerProvenance[sheet.name] = matrix.headerRow;
      detectedMode = 'flexible_matrix';
      detectedLabel =
        matrix.orientation === 'days_as_columns'
          ? `Griglia settimanale rilevata (${sheet.name} — giorni in colonna)`
          : `Griglia settimanale rilevata (${sheet.name} — giorni in riga)`;
    }
  }

  // 3. Se nessuna matrice trovata, prova tabella piatta o blocchi verticali per giorno/pasto
  if (mealEntries.length === 0) {
    for (const name of wb.sheetNames) {
      const sheet = wb.sheets.get(name);
      if (!sheet) continue;
      const tabular = tryExtractTabularPlanFromSheet(sheet);
      if (tabular && tabular.entries.length > mealEntries.length) {
        mealEntries = tabular.entries;
        headerProvenance[sheet.name] = tabular.headerRow;
        detectedMode = 'flexible_table';
        detectedLabel = `Piano alimentare flessibile rilevato (${sheet.name})`;
        if (tabular.repeatedTemplateWarning) {
          warnings.push(tabular.repeatedTemplateWarning);
        }
      }
    }
  }

  // 4. Se trovati solo alimenti (senza piano)
  if (mealEntries.length === 0 && foods.length > 0) {
    detectedMode = 'flexible_foods';
    detectedLabel = `Catalogo alimenti rilevato (${foods.length} voci)`;
  }

  if (mealEntries.length === 0 && foods.length === 0) {
    warnings.push(
      `Il file contiene ${wb.sheetNames.length} fogli (${wb.sheetNames.join(', ')}), ma non usa un layout standard riconosciuto automaticamente. Scegli foglio e colonne qui sotto oppure archivia il file così com'è.`,
    );
  }

  return assembleFlexiblePreview({
    wb,
    fileName,
    importMode: detectedMode,
    importModeLabel: detectedLabel,
    headerProvenance,
    foods,
    mealEntries,
    warnings,
  });
}

/**
 * Applica una mappatura manuale foglio/colonne scelta dall'utente su qualsiasi file .xlsx (SPEC §10).
 */
export function applyManualExcelMapping(
  wb: XlsxWorkbook,
  fileName: string,
  config: ManualExcelMappingConfig,
): ExcelImportPreview {
  const sheet = wb.sheets.get(config.sheetName);
  if (!sheet) {
    throw new Error(`Foglio "${config.sheetName}" non trovato.`);
  }

  const headerProvenance: Record<string, number> = {
    [sheet.name]: Math.max(config.headerRowNumber, 1),
  };

  if (config.mode === 'foods_catalog') {
    const foods: ParsedFoodDraft[] = [];
    for (const r of sheet.rowNumbers) {
      if (r <= config.headerRowNumber) continue;
      const name = strOrNull(getSheetCell(sheet, r, config.foodNameCol));
      const kcal = numOrNull(getSheetCell(sheet, r, config.kcalCol));
      if (!name || kcal === null || kcal < 0) continue;
      foods.push({
        external_source_id: `XLSX-MAN-F${foods.length + 1}`,
        name,
        unit: parseFlexibleUnit(getSheetCell(sheet, r, config.unitCol)),
        kcal_per_100: kcal,
        protein_g_per_100: numOrNull(getSheetCell(sheet, r, config.proteinCol)) ?? 0,
        carbohydrate_g_per_100: numOrNull(getSheetCell(sheet, r, config.carbsCol)) ?? 0,
        fat_g_per_100: numOrNull(getSheetCell(sheet, r, config.fatCol)) ?? 0,
        fibre_g_per_100: numOrNull(getSheetCell(sheet, r, config.fibreCol)) ?? 0,
        package_price_eur: numOrNull(getSheetCell(sheet, r, config.packPriceCol)),
        package_usable_quantity: numOrNull(getSheetCell(sheet, r, config.packQtyCol)),
        category: strOrNull(getSheetCell(sheet, r, config.categoryCol)) ?? 'Altro',
        notes: strOrNull(getSheetCell(sheet, r, config.notesCol)),
        macro_source: `Mappatura manuale ${sheet.name}!R${r}`,
        price_source: null,
        source_sheet: sheet.name,
        source_row: `R${r}`,
      });
    }

    return assembleFlexiblePreview({
      wb,
      fileName,
      importMode: 'flexible_foods',
      importModeLabel: `Mappatura manuale Alimenti (${sheet.name})`,
      headerProvenance,
      foods,
      mealEntries: [],
      warnings:
        foods.length === 0
          ? ['Nessuna riga valida trovata con le colonne selezionate (servono almeno Nome e kcal).']
          : [],
    });
  }

  // Modalità weekly_plan
  const entries: RawMealSlotEntry[] = [];
  let currentWd = -1;
  let currentSlot: MealSlot | null = null;
  let seenLunch = false;
  let anyDayFound = false;

  for (const r of sheet.rowNumbers) {
    if (r <= config.headerRowNumber) continue;
    const rawDay = getSheetCell(sheet, r, config.dayCol);
    const rawSlot = getSheetCell(sheet, r, config.slotCol);
    const rawTitle = strOrNull(getSheetCell(sheet, r, config.titleCol));

    if (rawDay !== null) {
      const wd = mapFlexibleWeekday(rawDay);
      if (wd !== -1) {
        if (wd !== currentWd) seenLunch = false;
        currentWd = wd;
        anyDayFound = true;
      }
    }
    if (rawSlot !== null) {
      const slot = mapFlexibleSlot(rawSlot, seenLunch);
      if (slot) {
        currentSlot = slot;
        if (slot === 'pranzo') seenLunch = true;
      }
    }
    if (!rawTitle) continue;
    const targetSlot: MealSlot = currentSlot ?? 'pranzo';
    const qty = strOrNull(getSheetCell(sheet, r, config.quantityCol));
    entries.push({
      weekday_index: currentWd === -1 ? 0 : currentWd,
      slot_type: targetSlot,
      title: qty ? `${rawTitle} (${qty})` : rawTitle,
      notes: strOrNull(getSheetCell(sheet, r, config.notesCol)),
      kcal: numOrNull(getSheetCell(sheet, r, config.kcalCol)),
      protein_g: numOrNull(getSheetCell(sheet, r, config.proteinCol)),
      carbohydrate_g: numOrNull(getSheetCell(sheet, r, config.carbsCol)),
      fat_g: numOrNull(getSheetCell(sheet, r, config.fatCol)),
      fibre_g: numOrNull(getSheetCell(sheet, r, config.fibreCol)),
      source_sheet: sheet.name,
      source_row: `R${r}`,
    });
  }

  const finalEntries =
    !anyDayFound && entries.length > 0
      ? Array.from({ length: 7 }, (_, wd) => entries.map((e) => ({ ...e, weekday_index: wd }))).flat()
      : entries;

  const warnings: string[] = [];
  if (entries.length === 0) {
    warnings.push('Nessun pasto valido trovato con le colonne selezionate.');
  } else if (!anyDayFound) {
    warnings.push('Nessuna colonna giorno mappata: i pasti sono stati proposti su Lunedì–Domenica.');
  }

  return assembleFlexiblePreview({
    wb,
    fileName,
    importMode: 'flexible_table',
    importModeLabel: `Mappatura manuale Piano (${sheet.name})`,
    headerProvenance,
    foods: [],
    mealEntries: finalEntries,
    warnings,
  });
}
