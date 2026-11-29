import {
  addMacros,
  computeRecipeTotals,
  computeShoppingPlanMetrics,
  emptyMacros,
  scaleMacros,
} from '../domain/nutrition';
import { SLOT_DEFAULT_TIMES, SLOT_ORDER, WEEKDAY_NAMES_IT } from '../domain/dates';
import type {
  Food,
  MacroTotals,
  MealSlot,
  PlannedMeal,
  PrepState,
  Recipe,
  RecipeIngredient,
  Unit,
} from '../domain/types';
import { readXlsxBuffer, type XlsxSheet, type XlsxWorkbook } from './xlsxReader';
import {
  applyManualExcelMapping,
  buildRawSheetsPreview,
  parseFlexibleExcelWorkbook,
  type ManualExcelMappingConfig,
  type RawSheetPreview,
} from './flexibleExcelParser';

export type { ManualExcelMappingConfig, RawSheetPreview };

export const EXCEL_PARSER_VERSION = 'ritmo-xlsx-v1';

export interface ParsedFoodDraft {
  external_source_id: string;
  name: string;
  unit: Unit;
  kcal_per_100: number;
  protein_g_per_100: number;
  carbohydrate_g_per_100: number;
  fat_g_per_100: number;
  fibre_g_per_100: number;
  package_price_eur: number | null;
  package_usable_quantity: number | null;
  category: string;
  notes: string | null;
  macro_source: string | null;
  price_source: string | null;
  source_sheet: string;
  source_row: string;
}

export interface ParsedIngredientDraft {
  recipe_external_id: string;
  food_external_id: string;
  quantity: number;
  unit: Unit;
  prep_state: PrepState;
  sort_order: number;
  source_sheet: string;
  source_row: string;
}

export interface ParsedRecipeDraft {
  external_source_id: string;
  name: string;
  category: string;
  servings: number;
  is_manual_estimate: boolean;
  manual_kcal: number | null;
  manual_protein_g: number | null;
  manual_carbohydrate_g: number | null;
  manual_fat_g: number | null;
  manual_fibre_g: number | null;
  manual_estimated_cost_eur: number | null;
  prep_minutes: number | null;
  logistics_label: string;
  requires_fridge: boolean;
  requires_microwave: boolean;
  preparation_notes: string | null;
  ingredients: ParsedIngredientDraft[];
  computed_totals: MacroTotals & { planned_cost_eur: number };
  source_sheet: string;
  source_row: string;
}

export interface ParsedPlannedSlotDraft {
  weekday_index: number;
  weekday_name: string;
  day_context: string;
  day_note: string | null;
  slot_type: MealSlot;
  slot_order: number;
  scheduled_time: string;
  recipe_external_id: string;
  servings: number;
  notes?: string | null;
  source_sheet: string;
  source_row: string;
}

export interface ParsedDayTemplateSummary {
  weekday_index: number;
  weekday: string;
  context: string;
  note: string | null;
  recipe_ids: string[];
  slots: ParsedPlannedSlotDraft[];
  totals: MacroTotals & { planned_cost_eur: number };
}

export interface ParsedBodyMeasurementDraft {
  date: string | null;
  weight_kg: number | null;
  waist_cm: number | null;
  sleep_hours: number | null;
  notes: string | null;
  source_sheet: string;
  source_row: string;
}

export interface ParsedGuideProposal {
  proposed_kcal: number | null;
  menu_average_kcal: number;
  menu_average_protein_g: number;
  menu_average_carbohydrate_g: number;
  menu_average_fat_g: number;
  menu_average_fibre_g: number;
  kcal_source_cell: string | null;
  reference_profile_hints: {
    age_years: number | null;
    height_cm: number | null;
    program_start_raw: string | null;
  };
  /** Dati da referto InBody o scenari teorici: MAI importati come misurazioni reali o prescrizioni */
  reference_report_items: Array<{ label: string; value: string; source_cell: string }>;
  hypothetical_scenarios: Array<{ label: string; value: string; source_cell: string }>;
  notes: Array<{ title: string; body: string; source_cell: string }>;
}

export interface ExcelImportPreview {
  parser_version: string;
  import_mode?:
    | 'structured_ritmo'
    | 'flexible_matrix'
    | 'flexible_table'
    | 'flexible_foods'
    | 'manual_mapping_needed';
  import_mode_label?: string;
  raw_sheets_preview?: RawSheetPreview[];
  file_name: string;
  size_bytes: number;
  sha256_hex: string;
  sheets_found: string[];
  header_provenance: Record<string, number>;
  foods: ParsedFoodDraft[];
  recipes: ParsedRecipeDraft[];
  ingredient_links: ParsedIngredientDraft[];
  daily_template: ParsedDayTemplateSummary[];
  planned_slots: ParsedPlannedSlotDraft[];
  body_measurements_from_progressi: ParsedBodyMeasurementDraft[];
  guide: ParsedGuideProposal | null;
  counts: {
    foods: number;
    recipes: number;
    recipe_ingredient_links: number;
    template_days: number;
    planned_meal_occurrences: number;
    consumed_meals_created: 0;
    body_measurements_from_empty_Progressi: number;
  };
  daily_average: MacroTotals;
  costs_eur: {
    planned_ingredient_portions: number;
    initial_checkout_empty_pantry: number;
    separate_restaurant_estimate: number;
    plan_portions_plus_restaurant: number;
    actual_purchases_created: 0;
  };
  warnings: string[];
}

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function toStringOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s.length > 0 ? s : null;
}

function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return null;
  const cleaned = String(value)
    .trim()
    .replace(/\s/g, '')
    .replace(/€/g, '')
    .replace(/%/g, '');
  if (!cleaned) return null;
  // Gestisce formato italiano "1.234,56" e standard "1234.56"
  const normalized =
    cleaned.includes(',') && cleaned.includes('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.includes(',')
        ? cleaned.replace(',', '.')
        : cleaned;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

function parseUnit(raw: unknown): Unit {
  const s = normalizeHeader(raw);
  if (s === 'ml') return 'ml';
  if (s === 'pz' || s === 'pezzi' || s === 'pezzo') return 'pz';
  if (s === 'porzione' || s === 'porzioni') return 'porzione';
  return 'g';
}

function inferPrepState(foodName: string, foodNotes: string | null): PrepState {
  const hay = `${foodName} ${foodNotes ?? ''}`.toLowerCase();
  if (hay.includes('sgocciolat')) return 'sgocciolato';
  if (hay.includes('cott')) return 'cotto';
  if (hay.includes('parte edibile') || hay.includes('senza guscio') || hay.includes('sgusciat')) {
    return 'edibile';
  }
  if (hay.includes('crudo') || hay.includes('secc')) return 'crudo';
  return 'pronto';
}

/**
 * Classifica la logistica reale di conservazione/riscaldamento dai requisiti del piatto
 * (non confonde "senza microonde" con "senza frigo"!).
 */
export function parseLogisticsFlags(logisticsLabel: string, notes: string | null): {
  requires_fridge: boolean;
  requires_microwave: boolean;
} {
  const label = logisticsLabel.toLowerCase();
  const note = (notes ?? '').toLowerCase();

  const noFridge =
    label.includes('senza frigo') ||
    label.includes('apri al momento') ||
    label.includes('ristorante') ||
    label.includes('a casa');
  const requires_fridge = label.includes('frigo') && !label.includes('senza frigo')
    ? true
    : !noFridge && note.includes('frigo');

  const requires_microwave =
    label.includes('da scaldare') && !label.includes('senza microonde') && !label.includes('anche freddo');

  return { requires_fridge, requires_microwave };
}

function findHeaderRow(
  sheet: XlsxSheet,
  requiredMatchers: Array<(h: string) => boolean>,
): { rowNumber: number; columns: Map<string, number> } | null {
  for (const rowNumber of sheet.rowNumbers) {
    const row = sheet.rows.get(rowNumber);
    if (!row) continue;
    const headers = new Map<string, number>();
    const rawHeaders: string[] = [];
    for (const [colIdx, cell] of row.entries()) {
      const norm = normalizeHeader(cell.value);
      if (norm) {
        headers.set(norm, colIdx);
        rawHeaders.push(norm);
      }
    }
    const matched = requiredMatchers.every((fn) => rawHeaders.some(fn));
    if (matched) {
      return { rowNumber, columns: headers };
    }
  }
  return null;
}

function findCol(columns: Map<string, number>, predicate: (header: string) => boolean): number | null {
  for (const [h, idx] of columns.entries()) {
    if (predicate(h)) return idx;
  }
  return null;
}

function cellVal(sheet: XlsxSheet, rowNumber: number, colIdx: number | null): unknown {
  if (colIdx === null) return null;
  return sheet.rows.get(rowNumber)?.get(colIdx)?.value ?? null;
}

function findSheetByName(wb: XlsxWorkbook, candidates: string[]): XlsxSheet | null {
  const normCandidates = candidates.map((c) => normalizeHeader(c));
  for (const name of wb.sheetNames) {
    if (normCandidates.includes(normalizeHeader(name))) {
      return wb.sheets.get(name) ?? null;
    }
  }
  return null;
}

function mapSlotName(raw: string): MealSlot | null {
  const s = normalizeHeader(raw);
  if (s === 'colazione') return 'colazione';
  if (s === 'spuntino') return 'spuntino';
  if (s === 'pranzo') return 'pranzo';
  if (s === 'merenda') return 'merenda';
  if (s === 'cena') return 'cena';
  return null;
}

function mapWeekdayName(raw: string): number {
  const norm = normalizeHeader(raw);
  return WEEKDAY_NAMES_IT.findIndex((d) => normalizeHeader(d) === norm);
}

export async function parseExcelWithManualMapping(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string,
  config: ManualExcelMappingConfig,
): Promise<ExcelImportPreview> {
  const wb = await readXlsxBuffer(buffer);
  return applyManualExcelMapping(wb, fileName, config);
}

/**
 * Parser deterministico completo per workbook Excel (.xlsx) di piani alimentari (nessuna chiamata AI).
 * 1. Se il file segue il formato strutturato Ritmo (fogli Alimenti, Ingredienti, Pasti, Settimana),
 *    usa il parser ad alta precisione con ricalcolo ingredienti e cross-check cache (I01–I13).
 * 2. Altrimenti usa automaticamente il parser flessibile multi-layout (griglia settimanale,
 *    tabella piatta, blocchi verticali, catalogo alimenti su qualsiasi nome foglio) oppure
 *    espone l'anteprima fogli per mappatura manuale delle colonne, senza mai bloccare l'utente.
 */
export async function parseExcelMealPlan(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string,
): Promise<ExcelImportPreview> {
  const wb = await readXlsxBuffer(buffer);

  // Verifica se il file corrisponde al formato strutturato completo a 4 fogli Ritmo
  const structuredFoodsSheet = findSheetByName(wb, ['Alimenti', 'Catalogo alimenti']);
  const structuredIngSheet = findSheetByName(wb, ['Ingredienti']);
  const structuredRecipesSheet = findSheetByName(wb, ['Pasti', 'Ricette']);
  const structuredWeekSheet = findSheetByName(wb, ['Settimana', 'Piano']);

  if (
    !structuredFoodsSheet ||
    !structuredIngSheet ||
    !structuredRecipesSheet ||
    !structuredWeekSheet
  ) {
    return parseFlexibleExcelWorkbook(wb, fileName);
  }

  const foodsHeader = findHeaderRow(structuredFoodsSheet, [
    (h) => h === 'id' || h === 'codice',
    (h) => h.includes('alimento'),
    (h) => h.includes('kcal'),
  ]);
  const ingHeader = findHeaderRow(structuredIngSheet, [
    (h) => h.includes('ricetta'),
    (h) => h.includes('alimento id') || h === 'id alimento',
    (h) => h.includes('quantita'),
  ]);
  const recipesHeader = findHeaderRow(structuredRecipesSheet, [
    (h) => h === 'codice' || h === 'id',
    (h) => h === 'nome',
    (h) => h.includes('kcal'),
  ]);
  const weekHeader = findHeaderRow(structuredWeekSheet, [
    (h) => h === 'pasto',
    (h) => h === 'codice',
    (h) => h.includes('piatto'),
  ]);

  if (!foodsHeader || !ingHeader || !recipesHeader || !weekHeader) {
    return parseFlexibleExcelWorkbook(wb, fileName);
  }

  const warnings: string[] = [];
  const headerProvenance: Record<string, number> = {};

  // ---------------------------------------------------------------------------
  // 1. ALIMENTI
  // ---------------------------------------------------------------------------
  const foodsSheet = structuredFoodsSheet;
  headerProvenance[foodsSheet.name] = foodsHeader.rowNumber;

  const fColId = findCol(foodsHeader.columns, (h) => h === 'id' || h === 'codice');
  const fColName = findCol(foodsHeader.columns, (h) => h === 'alimento' || h.includes('nome'));
  const fColUnit = findCol(foodsHeader.columns, (h) => h.includes('unita'));
  const fColKcal = findCol(foodsHeader.columns, (h) => h.includes('kcal'));
  const fColProt = findCol(foodsHeader.columns, (h) => h.includes('protein'));
  const fColCarb = findCol(foodsHeader.columns, (h) => h.includes('carboidrat'));
  const fColFat = findCol(foodsHeader.columns, (h) => h.includes('grass'));
  const fColFib = findCol(foodsHeader.columns, (h) => h.includes('fibr'));
  const fColPackPrice = findCol(foodsHeader.columns, (h) => h.includes('confezione'));
  const fColPackQty = findCol(foodsHeader.columns, (h) => h.includes('utilizzabili') || h.includes('g/ml'));
  const fColCategory = findCol(foodsHeader.columns, (h) => h.includes('categoria'));
  const fColNotes = findCol(foodsHeader.columns, (h) => h.includes('nota'));
  const fColMacroSrc = findCol(foodsHeader.columns, (h) => h.includes('fonte macro'));
  const fColPriceSrc = findCol(foodsHeader.columns, (h) => h.includes('fonte prezzo'));

  const foods: ParsedFoodDraft[] = [];
  const seenFoodIds = new Set<string>();

  for (const rowNum of foodsSheet.rowNumbers) {
    if (rowNum <= foodsHeader.rowNumber) continue;
    const extId = toStringOrNull(cellVal(foodsSheet, rowNum, fColId));
    const name = toStringOrNull(cellVal(foodsSheet, rowNum, fColName));
    const kcal = toNumberOrNull(cellVal(foodsSheet, rowNum, fColKcal));
    if (!extId || !name || kcal === null) continue;
    if (normalizeHeader(extId).startsWith('totale') || seenFoodIds.has(extId)) continue;
    seenFoodIds.add(extId);

    foods.push({
      external_source_id: extId,
      name,
      unit: parseUnit(cellVal(foodsSheet, rowNum, fColUnit)),
      kcal_per_100: kcal,
      protein_g_per_100: toNumberOrNull(cellVal(foodsSheet, rowNum, fColProt)) ?? 0,
      carbohydrate_g_per_100: toNumberOrNull(cellVal(foodsSheet, rowNum, fColCarb)) ?? 0,
      fat_g_per_100: toNumberOrNull(cellVal(foodsSheet, rowNum, fColFat)) ?? 0,
      fibre_g_per_100: toNumberOrNull(cellVal(foodsSheet, rowNum, fColFib)) ?? 0,
      package_price_eur: toNumberOrNull(cellVal(foodsSheet, rowNum, fColPackPrice)),
      package_usable_quantity: toNumberOrNull(cellVal(foodsSheet, rowNum, fColPackQty)),
      category: toStringOrNull(cellVal(foodsSheet, rowNum, fColCategory)) ?? 'Altro',
      notes: toStringOrNull(cellVal(foodsSheet, rowNum, fColNotes)),
      macro_source: toStringOrNull(cellVal(foodsSheet, rowNum, fColMacroSrc)),
      price_source: toStringOrNull(cellVal(foodsSheet, rowNum, fColPriceSrc)),
      source_sheet: foodsSheet.name,
      source_row: `R${rowNum}`,
    });
  }

  const foodsByExtId = new Map<string, ParsedFoodDraft>(foods.map((f) => [f.external_source_id, f]));

  // ---------------------------------------------------------------------------
  // 2. INGREDIENTI
  // ---------------------------------------------------------------------------
  const ingSheet = structuredIngSheet;
  headerProvenance[ingSheet.name] = ingHeader.rowNumber;

  const iColRecipe = findCol(ingHeader.columns, (h) => h === 'ricetta');
  const iColFoodId = findCol(ingHeader.columns, (h) => h.includes('alimento id') || h === 'id alimento');
  const iColQty = findCol(ingHeader.columns, (h) => h === 'quantita');
  const iColUnit = findCol(ingHeader.columns, (h) => h.includes('unita'));

  const ingredientLinks: ParsedIngredientDraft[] = [];
  const linksByRecipeExtId = new Map<string, ParsedIngredientDraft[]>();

  for (const rowNum of ingSheet.rowNumbers) {
    if (rowNum <= ingHeader.rowNumber) continue;
    const recipeExtId = toStringOrNull(cellVal(ingSheet, rowNum, iColRecipe));
    const foodExtId = toStringOrNull(cellVal(ingSheet, rowNum, iColFoodId));
    const qty = toNumberOrNull(cellVal(ingSheet, rowNum, iColQty));
    if (!recipeExtId || !foodExtId || qty === null || qty <= 0) continue;

    const food = foodsByExtId.get(foodExtId);
    if (!food) {
      warnings.push(
        `Ingrediente ${ingSheet.name}!R${rowNum}: alimento "${foodExtId}" non trovato nel foglio Alimenti.`,
      );
      continue;
    }

    const existingList = linksByRecipeExtId.get(recipeExtId) ?? [];
    const link: ParsedIngredientDraft = {
      recipe_external_id: recipeExtId,
      food_external_id: foodExtId,
      quantity: qty,
      unit: iColUnit !== null && cellVal(ingSheet, rowNum, iColUnit)
        ? parseUnit(cellVal(ingSheet, rowNum, iColUnit))
        : food.unit,
      prep_state: inferPrepState(food.name, food.notes),
      sort_order: existingList.length,
      source_sheet: ingSheet.name,
      source_row: `R${rowNum}`,
    };
    existingList.push(link);
    linksByRecipeExtId.set(recipeExtId, existingList);
    ingredientLinks.push(link);
  }

  // Costruiamo mappe dominio temporanee per calcolare in modo 100% deterministico
  const tempFoodsMap = new Map<string, Food>(
    foods.map((f) => [
      f.external_source_id,
      {
        id: f.external_source_id,
        user_id: 'preview',
        external_source_id: f.external_source_id,
        name: f.name,
        unit: f.unit,
        kcal_per_100: f.kcal_per_100,
        protein_g_per_100: f.protein_g_per_100,
        carbohydrate_g_per_100: f.carbohydrate_g_per_100,
        fat_g_per_100: f.fat_g_per_100,
        fibre_g_per_100: f.fibre_g_per_100,
        package_price_eur: f.package_price_eur,
        package_usable_quantity: f.package_usable_quantity,
        edible_factor: null,
        grams_per_piece: null,
        density_g_per_ml: null,
        category: f.category,
        brand: null,
        store_name: null,
        price_date: null,
        notes: f.notes,
        macro_source: f.macro_source,
        price_source: f.price_source,
        revision: 1,
        created_at: '',
        updated_at: '',
      },
    ]),
  );

  // ---------------------------------------------------------------------------
  // 3. PASTI / RICETTE
  // ---------------------------------------------------------------------------
  const recipesSheet = structuredRecipesSheet;
  headerProvenance[recipesSheet.name] = recipesHeader.rowNumber;

  const rColCode = findCol(recipesHeader.columns, (h) => h === 'codice' || h === 'id');
  const rColCategory = findCol(recipesHeader.columns, (h) => h.includes('categoria'));
  const rColName = findCol(recipesHeader.columns, (h) => h === 'nome');
  const rColKcal = findCol(recipesHeader.columns, (h) => h.includes('kcal'));
  const rColProt = findCol(recipesHeader.columns, (h) => h.includes('protein'));
  const rColCarb = findCol(recipesHeader.columns, (h) => h.includes('carboidrat'));
  const rColFat = findCol(recipesHeader.columns, (h) => h.includes('grass'));
  const rColFib = findCol(recipesHeader.columns, (h) => h.includes('fibr'));
  const rColCost = findCol(recipesHeader.columns, (h) => h.includes('costo'));
  const rColMin = findCol(recipesHeader.columns, (h) => h.includes('minut'));
  const rColLog = findCol(recipesHeader.columns, (h) => h.includes('logistica'));
  const rColNotes = findCol(recipesHeader.columns, (h) => h.includes('consigl') || h.includes('not'));

  const recipes: ParsedRecipeDraft[] = [];
  const seenRecipeCodes = new Set<string>();
  const tempRecipesMap = new Map<string, Recipe>();
  const tempIngsByRecipeMap = new Map<string, RecipeIngredient[]>();

  for (const rowNum of recipesSheet.rowNumbers) {
    if (rowNum <= recipesHeader.rowNumber) continue;
    const code = toStringOrNull(cellVal(recipesSheet, rowNum, rColCode));
    const name = toStringOrNull(cellVal(recipesSheet, rowNum, rColName));
    if (!code || !name) continue;
    if (normalizeHeader(code).startsWith('totale') || seenRecipeCodes.has(code)) continue;
    seenRecipeCodes.add(code);

    const ings = linksByRecipeExtId.get(code) ?? [];
    const isManualEstimate = ings.length === 0;
    const logisticsLabel = toStringOrNull(cellVal(recipesSheet, rowNum, rColLog)) ?? 'A casa';
    const notes = toStringOrNull(cellVal(recipesSheet, rowNum, rColNotes));
    const flags = parseLogisticsFlags(logisticsLabel, notes);

    const cachedKcal = toNumberOrNull(cellVal(recipesSheet, rowNum, rColKcal));
    const cachedProt = toNumberOrNull(cellVal(recipesSheet, rowNum, rColProt));
    const cachedCarb = toNumberOrNull(cellVal(recipesSheet, rowNum, rColCarb));
    const cachedFat = toNumberOrNull(cellVal(recipesSheet, rowNum, rColFat));
    const cachedFib = toNumberOrNull(cellVal(recipesSheet, rowNum, rColFib));
    const cachedCost = toNumberOrNull(cellVal(recipesSheet, rowNum, rColCost));

    const tempRecipe: Recipe = {
      id: code,
      user_id: 'preview',
      external_source_id: code,
      name,
      category: toStringOrNull(cellVal(recipesSheet, rowNum, rColCategory)) ?? 'Pasto principale',
      servings: 1,
      is_manual_estimate: isManualEstimate,
      manual_kcal: isManualEstimate ? cachedKcal : null,
      manual_protein_g: isManualEstimate ? cachedProt : null,
      manual_carbohydrate_g: isManualEstimate ? cachedCarb : null,
      manual_fat_g: isManualEstimate ? cachedFat : null,
      manual_fibre_g: isManualEstimate ? cachedFib : null,
      manual_estimated_cost_eur: isManualEstimate ? cachedCost : null,
      prep_minutes: toNumberOrNull(cellVal(recipesSheet, rowNum, rColMin)),
      logistics_label: logisticsLabel,
      requires_fridge: flags.requires_fridge,
      requires_microwave: flags.requires_microwave,
      preparation_notes: notes,
      image_storage_path: null,
      revision: 1,
      created_at: '',
      updated_at: '',
    };

    const tempIngs: RecipeIngredient[] = ings.map((l, idx) => ({
      id: `${code}-${idx}`,
      user_id: 'preview',
      recipe_id: code,
      food_id: l.food_external_id,
      quantity: l.quantity,
      unit: l.unit,
      prep_state: l.prep_state,
      sort_order: l.sort_order,
      revision: 1,
    }));

    const computed = computeRecipeTotals(tempRecipe, tempIngs, tempFoodsMap, 1);

    // Cross-check tra valori cache del foglio Pasti e ricalcolo deterministico da Ingredienti+Alimenti
    if (!isManualEstimate && cachedKcal !== null && Math.abs(computed.kcal - cachedKcal) > 0.05) {
      warnings.push(
        `Ricetta ${code}: kcal cache nel file (${cachedKcal}) differiscono dal calcolo deterministico (${computed.kcal.toFixed(2)}). Verranno usati i calcoli deterministici dagli ingredienti.`,
      );
    }

    tempRecipesMap.set(code, tempRecipe);
    tempIngsByRecipeMap.set(code, tempIngs);

    recipes.push({
      external_source_id: code,
      name,
      category: tempRecipe.category,
      servings: 1,
      is_manual_estimate: isManualEstimate,
      manual_kcal: tempRecipe.manual_kcal,
      manual_protein_g: tempRecipe.manual_protein_g,
      manual_carbohydrate_g: tempRecipe.manual_carbohydrate_g,
      manual_fat_g: tempRecipe.manual_fat_g,
      manual_fibre_g: tempRecipe.manual_fibre_g,
      manual_estimated_cost_eur: tempRecipe.manual_estimated_cost_eur,
      prep_minutes: tempRecipe.prep_minutes,
      logistics_label: logisticsLabel,
      requires_fridge: flags.requires_fridge,
      requires_microwave: flags.requires_microwave,
      preparation_notes: notes,
      ingredients: ings,
      computed_totals: {
        kcal: computed.kcal,
        protein_g: computed.protein_g,
        carbohydrate_g: computed.carbohydrate_g,
        fat_g: computed.fat_g,
        fibre_g: computed.fibre_g,
        planned_cost_eur: computed.planned_cost_eur,
      },
      source_sheet: recipesSheet.name,
      source_row: `R${rowNum}`,
    });
  }

  // ---------------------------------------------------------------------------
  // 4. SETTIMANA (7 giorni × 5 slot, ignorando righe riepilogo "Totale giornata")
  // ---------------------------------------------------------------------------
  const weekSheet = structuredWeekSheet;
  headerProvenance[weekSheet.name] = weekHeader.rowNumber;

  const wColSlot = findCol(weekHeader.columns, (h) => h === 'pasto') ?? 0;
  const wColCode = findCol(weekHeader.columns, (h) => h === 'codice') ?? 1;
  const wColNote = findCol(weekHeader.columns, (h) => h.includes('quantita')) ?? 3;

  const dayMap = new Map<number, ParsedDayTemplateSummary>();
  let currentDayIdx = -1;

  for (const rowNum of weekSheet.rowNumbers) {
    if (rowNum <= weekHeader.rowNumber) continue;
    const colA = toStringOrNull(cellVal(weekSheet, rowNum, wColSlot));
    const colB = toStringOrNull(cellVal(weekSheet, rowNum, wColCode));
    const colD = toStringOrNull(cellVal(weekSheet, rowNum, wColNote));
    if (!colA) continue;

    // Salta esplicitamente le righe "Totale giornata"
    if (normalizeHeader(colA).startsWith('totale')) continue;

    // Intestazione giorno (Lunedì .. Domenica)
    const wdIdx = mapWeekdayName(colA);
    if (wdIdx !== -1) {
      currentDayIdx = wdIdx;
      if (!dayMap.has(wdIdx)) {
        dayMap.set(wdIdx, {
          weekday_index: wdIdx,
          weekday: WEEKDAY_NAMES_IT[wdIdx],
          context: colB ?? '',
          note: colD,
          recipe_ids: [],
          slots: [],
          totals: { ...emptyMacros(), planned_cost_eur: 0 },
        });
      }
      continue;
    }

    // Riga slot pasto
    const slotType = mapSlotName(colA);
    if (slotType && currentDayIdx !== -1 && colB) {
      if (!tempRecipesMap.has(colB)) {
        warnings.push(
          `${weekSheet.name}!R${rowNum}: codice ricetta "${colB}" non trovato nel foglio Pasti.`,
        );
        continue;
      }
      const dayEntry = dayMap.get(currentDayIdx)!;
      const slot: ParsedPlannedSlotDraft = {
        weekday_index: currentDayIdx,
        weekday_name: dayEntry.weekday,
        day_context: dayEntry.context,
        day_note: dayEntry.note,
        slot_type: slotType,
        slot_order: SLOT_ORDER[slotType] ?? dayEntry.slots.length,
        scheduled_time: SLOT_DEFAULT_TIMES[slotType] ?? '12:00',
        recipe_external_id: colB,
        servings: 1,
        source_sheet: weekSheet.name,
        source_row: `R${rowNum}`,
      };
      dayEntry.slots.push(slot);
      dayEntry.recipe_ids.push(colB);

      const rTotals = computeRecipeTotals(
        tempRecipesMap.get(colB)!,
        tempIngsByRecipeMap.get(colB) ?? [],
        tempFoodsMap,
        1,
      );
      dayEntry.totals = {
        ...addMacros(dayEntry.totals, rTotals),
        planned_cost_eur: dayEntry.totals.planned_cost_eur + rTotals.planned_cost_eur,
      };
    }
  }

  const dailyTemplate = Array.from(dayMap.values()).sort(
    (a, b) => a.weekday_index - b.weekday_index,
  );
  const plannedSlots = dailyTemplate.flatMap((d) => d.slots);

  // Media settimanale deterministica (sulla base dei giorni presenti nel template, 7 nel file originale)
  const divisor = dailyTemplate.length > 0 ? dailyTemplate.length : 1;
  const weekSumMacros = dailyTemplate.reduce(
    (acc, d) => addMacros(acc, d.totals),
    emptyMacros(),
  );
  const dailyAverage = scaleMacros(weekSumMacros, 1 / divisor);

  // Calcolo deterministico dei costi spesa con dispensa vuota (Spesa sheet verification)
  const tempPlannedMeals: PlannedMeal[] = plannedSlots.map((s, idx) => ({
    id: `pm-${idx}`,
    user_id: 'preview',
    meal_plan_id: 'preview-plan',
    plan_date: `2026-11-${String(23 + s.weekday_index).padStart(2, '0')}`,
    weekday_index: s.weekday_index,
    day_context: s.day_context,
    day_note: s.day_note,
    slot_type: s.slot_type,
    slot_order: s.slot_order,
    scheduled_time: s.scheduled_time,
    recipe_id: s.recipe_external_id,
    servings: s.servings,
    custom_title: null,
    custom_ingredients_json: null,
    notes: null,
    revision: 1,
  }));

  const shoppingMetrics = computeShoppingPlanMetrics({
    plannedMeals: tempPlannedMeals,
    recipesById: tempRecipesMap,
    ingredientsByRecipeId: tempIngsByRecipeMap,
    foodsById: tempFoodsMap,
    pantryByFoodId: new Map(),
    actualPurchasesEur: 0,
  });

  // Registra anche intestazione foglio Spesa se presente (per provenienza I01)
  const spesaSheet = findSheetByName(wb, ['Spesa']);
  if (spesaSheet) {
    const spesaHeader = findHeaderRow(spesaSheet, [
      (h) => h === 'id',
      (h) => h.includes('alimento'),
      (h) => h.includes('necessari') || h.includes('comprare'),
    ]);
    if (spesaHeader) {
      headerProvenance[spesaSheet.name] = spesaHeader.rowNumber;
    }
  }

  // ---------------------------------------------------------------------------
  // 5. PROGRESSI (Foglio vuoto = 0 misure! Date predisposte NON sono misurazioni)
  // ---------------------------------------------------------------------------
  const progressiSheet = findSheetByName(wb, ['Progressi']);
  const bodyMeasurements: ParsedBodyMeasurementDraft[] = [];
  if (progressiSheet) {
    const progHeader = findHeaderRow(progressiSheet, [
      (h) => h.includes('settimana'),
      (h) => h.includes('peso'),
    ]);
    if (progHeader) {
      headerProvenance[progressiSheet.name] = progHeader.rowNumber;
      const pColDate = findCol(progHeader.columns, (h) => h.includes('settimana'));
      const pColW1 = findCol(progHeader.columns, (h) => h.includes('peso 1'));
      const pColW2 = findCol(progHeader.columns, (h) => h.includes('peso 2'));
      const pColW3 = findCol(progHeader.columns, (h) => h.includes('peso 3'));
      const pColWaist = findCol(progHeader.columns, (h) => h.includes('vita'));
      const pColSleep = findCol(progHeader.columns, (h) => h.includes('sonno'));
      const pColNotes = findCol(progHeader.columns, (h) => h.includes('not'));

      for (const rowNum of progressiSheet.rowNumbers) {
        if (rowNum <= progHeader.rowNumber) continue;
        const w1 = toNumberOrNull(cellVal(progressiSheet, rowNum, pColW1));
        const w2 = toNumberOrNull(cellVal(progressiSheet, rowNum, pColW2));
        const w3 = toNumberOrNull(cellVal(progressiSheet, rowNum, pColW3));
        const waist = toNumberOrNull(cellVal(progressiSheet, rowNum, pColWaist));
        const sleep = toNumberOrNull(cellVal(progressiSheet, rowNum, pColSleep));
        const notes = toStringOrNull(cellVal(progressiSheet, rowNum, pColNotes));

        const weights = [w1, w2, w3].filter((v): v is number => v !== null && v > 0);
        // Se non esiste alcun valore corporeo reale nella riga, ignora le sole date predisposte!
        if (weights.length === 0 && waist === null && sleep === null) {
          continue;
        }
        const avgWeight =
          weights.length > 0 ? weights.reduce((a, b) => a + b, 0) / weights.length : null;
        bodyMeasurements.push({
          date: toStringOrNull(cellVal(progressiSheet, rowNum, pColDate)),
          weight_kg: avgWeight,
          waist_cm: waist,
          sleep_hours: sleep,
          notes,
          source_sheet: progressiSheet.name,
          source_row: `R${rowNum}`,
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 6. GUIDA (Proposte target e scenari separati dalle misure reali — I09)
  // ---------------------------------------------------------------------------
  const guidaSheet = findSheetByName(wb, ['Guida']);
  let guide: ParsedGuideProposal | null = null;
  if (guidaSheet) {
    headerProvenance[guidaSheet.name] = guidaSheet.rowNumbers[0] ?? 1;
    let proposedKcal: number | null = null;
    let kcalSourceCell: string | null = null;
    let ageYears: number | null = null;
    let heightCm: number | null = null;
    let programStartRaw: string | null = null;
    const referenceReportItems: Array<{ label: string; value: string; source_cell: string }> = [];
    const hypotheticalScenarios: Array<{ label: string; value: string; source_cell: string }> = [];
    const notesList: Array<{ title: string; body: string; source_cell: string }> = [];

    for (const rowNum of guidaSheet.rowNumbers) {
      const label = toStringOrNull(cellVal(guidaSheet, rowNum, 0));
      const valC = cellVal(guidaSheet, rowNum, 2);
      if (!label) continue;
      const normLabel = normalizeHeader(label);

      if (normLabel.includes('eta')) {
        ageYears = toNumberOrNull(valC);
      } else if (normLabel.includes('altezza')) {
        heightCm = toNumberOrNull(valC);
      } else if (normLabel.includes('inizio del programma')) {
        programStartRaw = toStringOrNull(valC);
      } else if (normLabel.includes('apporto teorico corrispondente')) {
        proposedKcal = toNumberOrNull(valC);
        kcalSourceCell = `${guidaSheet.name}!C${rowNum}`;
      } else if (
        normLabel.includes('referto') ||
        normLabel.includes('grasso corporeo stimato') ||
        normLabel.includes('muscolo scheletrico') ||
        normLabel.includes('basale stimato') ||
        normLabel.includes('cintura') ||
        normLabel.includes('viscerale')
      ) {
        const display = formatGuideValue(normLabel, valC);
        if (display) {
          referenceReportItems.push({ label, value: display, source_cell: `${guidaSheet.name}!C${rowNum}` });
        }
      } else if (
        normLabel.includes('obiettivo') ||
        normLabel.includes('aritmetico') ||
        normLabel.includes('ipotetica') ||
        normLabel.includes('settimane teoriche') ||
        normLabel.includes('dopo tre settimane')
      ) {
        const display = formatGuideValue(normLabel, valC);
        if (display) {
          hypotheticalScenarios.push({ label, value: display, source_cell: `${guidaSheet.name}!C${rowNum}` });
        }
      } else if (typeof valC === 'string' && valC.trim().length > 25 && rowNum >= 40 && rowNum <= 66) {
        notesList.push({
          title: label,
          body: valC.trim(),
          source_cell: `${guidaSheet.name}!C${rowNum}`,
        });
      }
    }

    guide = {
      proposed_kcal: proposedKcal,
      menu_average_kcal: dailyAverage.kcal,
      menu_average_protein_g: dailyAverage.protein_g,
      menu_average_carbohydrate_g: dailyAverage.carbohydrate_g,
      menu_average_fat_g: dailyAverage.fat_g,
      menu_average_fibre_g: dailyAverage.fibre_g,
      kcal_source_cell: kcalSourceCell,
      reference_profile_hints: {
        age_years: ageYears,
        height_cm: heightCm,
        program_start_raw: programStartRaw,
      },
      reference_report_items: referenceReportItems,
      hypothetical_scenarios: hypotheticalScenarios,
      notes: notesList,
    };
  }

  return {
    parser_version: EXCEL_PARSER_VERSION,
    import_mode: 'structured_ritmo',
    import_mode_label: 'Formato strutturato Ritmo (alimenti, ricette e piano)',
    raw_sheets_preview: buildRawSheetsPreview(wb),
    file_name: fileName,
    size_bytes: wb.sizeBytes,
    sha256_hex: wb.sha256Hex,
    sheets_found: wb.sheetNames,
    header_provenance: headerProvenance,
    foods,
    recipes,
    ingredient_links: ingredientLinks,
    daily_template: dailyTemplate,
    planned_slots: plannedSlots,
    body_measurements_from_progressi: bodyMeasurements,
    guide,
    counts: {
      foods: foods.length,
      recipes: recipes.length,
      recipe_ingredient_links: ingredientLinks.length,
      template_days: dailyTemplate.length,
      planned_meal_occurrences: plannedSlots.length,
      consumed_meals_created: 0,
      body_measurements_from_empty_Progressi: bodyMeasurements.length,
    },
    daily_average: dailyAverage,
    costs_eur: {
      planned_ingredient_portions: shoppingMetrics.planned_ingredient_portions_eur,
      initial_checkout_empty_pantry: shoppingMetrics.initial_checkout_eur,
      separate_restaurant_estimate: shoppingMetrics.separate_restaurant_estimate_eur,
      plan_portions_plus_restaurant: shoppingMetrics.plan_portions_plus_restaurant_eur,
      actual_purchases_created: 0,
    },
    warnings,
  };
}

function formatGuideValue(normLabel: string, raw: unknown): string | null {
  const n = toNumberOrNull(raw);
  if (n !== null) {
    if (
      (normLabel.includes('grasso') && !normLabel.includes('massa') && !normLabel.includes('viscerale')) ||
      normLabel.includes('obiettivo')
    ) {
      if (n > 0 && n <= 1) {
        return `${(n * 100).toFixed(1).replace('.', ',')}%`;
      }
    }
    return Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ',');
  }
  return toStringOrNull(raw);
}
