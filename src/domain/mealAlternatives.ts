import { SLOT_DEFAULT_TIMES, SLOT_ORDER, WEEKDAY_NAMES_IT } from './dates';
import { addMacros, emptyMacros, scaleMacros } from './nutrition';
import type { MealSlot, Unit } from './types';
import type {
  ExcelImportPreview,
  ParsedDayTemplateSummary,
  ParsedPlannedSlotDraft,
  ParsedRecipeDraft,
} from '../import/excelPlanParser';
import type { XlsxWorkbook } from '../import/xlsxReader';

export interface MealOptionItem {
  id: string;
  label: string;
  quantity: number | null;
  unit: Unit | null;
  kcal: number | null;
  protein_g: number | null;
  carbohydrate_g: number | null;
  fat_g: number | null;
  fibre_g: number | null;
  ambiguous_quantity?: boolean;
  notes?: string | null;
}

export interface MealChoiceGroup {
  id: string;
  group_label: string;
  selected_option_id: string;
  options: MealOptionItem[];
}

export interface MealClarificationItem {
  id: string;
  day_index: number;
  meal_id: string;
  question: string;
  raw_text: string;
  suggested_fix?: string;
  resolved: boolean;
}

export interface AdaptiveMealSlotDraft {
  id: string;
  weekday_index: number; // 0 = Lunedì .. 6 = Domenica
  slot_type: MealSlot;
  title: string;
  fixed_items: string[];
  choice_groups: MealChoiceGroup[];
  explicit_kcal: number | null;
  explicit_protein_g: number | null;
  explicit_carbohydrate_g: number | null;
  explicit_fat_g: number | null;
  explicit_fibre_g: number | null;
  notes: string | null;
  needs_clarification: boolean;
  clarification_question: string | null;
  source_ref: string;
  included: boolean;
}

export interface AdaptiveMealPlanDraft {
  source_file_name: string;
  source_sha256: string;
  source_size_bytes: number;
  plan_title: string;
  powered_by: 'gemini_ai' | 'deterministic_adaptive';
  model_used: string | null;
  cached?: boolean;
  meals: AdaptiveMealSlotDraft[];
  clarifications: MealClarificationItem[];
  proposed_targets: {
    kcal: number | null;
    protein_g: number | null;
    carbohydrate_g: number | null;
    fat_g: number | null;
    fibre_g: number | null;
    source_note: string | null;
  } | null;
  warnings: string[];
}

const OPTIONS_MARKER_START = '<<<RITMO_OPTIONS_V1:';
const OPTIONS_MARKER_END = ':RITMO_OPTIONS_END>>>';

/**
 * Codifica le opzioni/alternative di un pasto dentro `planned_meals.notes`
 * mantenendo la parte testuale leggibile e la piena compatibilità con lo schema Postgres esistente.
 */
export function encodePlannedMealAlternatives(
  plainNotes: string | null | undefined,
  choiceGroups: MealChoiceGroup[],
): string | null {
  const cleanPlain = (plainNotes ?? '')
    .replace(/<<<RITMO_OPTIONS_V1:[\s\S]*?:RITMO_OPTIONS_END>>>/g, '')
    .trim();
  if (!choiceGroups || choiceGroups.length === 0) {
    return cleanPlain || null;
  }
  const compact = choiceGroups.map((g) => ({
    id: g.id,
    l: g.group_label,
    s: g.selected_option_id,
    o: g.options.map((opt) => ({
      id: opt.id,
      l: opt.label,
      q: opt.quantity,
      u: opt.unit,
      k: opt.kcal,
      p: opt.protein_g,
      c: opt.carbohydrate_g,
      f: opt.fat_g,
      fb: opt.fibre_g,
    })),
  }));
  const encoded = `${OPTIONS_MARKER_START}${JSON.stringify(compact)}${OPTIONS_MARKER_END}`;
  return cleanPlain ? `${cleanPlain}\n${encoded}` : encoded;
}

/**
 * Estrae eventuali alternative/opzioni codificate in `planned_meals.notes`
 * separandole dalle note testuali visibili.
 */
export function decodePlannedMealAlternatives(notes: string | null | undefined): {
  plainNotes: string | null;
  choiceGroups: MealChoiceGroup[];
} {
  if (!notes) return { plainNotes: null, choiceGroups: [] };
  const startIdx = notes.indexOf(OPTIONS_MARKER_START);
  if (startIdx < 0) return { plainNotes: notes.trim() || null, choiceGroups: [] };
  const endIdx = notes.indexOf(OPTIONS_MARKER_END, startIdx + OPTIONS_MARKER_START.length);
  if (endIdx < 0) return { plainNotes: notes.trim() || null, choiceGroups: [] };

  const jsonPart = notes.slice(startIdx + OPTIONS_MARKER_START.length, endIdx);
  const plain = `${notes.slice(0, startIdx)} ${notes.slice(endIdx + OPTIONS_MARKER_END.length)}`
    .replace(/\s+\n/g, '\n')
    .trim();

  try {
    const parsed = JSON.parse(jsonPart) as Array<{
      id: string;
      l: string;
      s: string;
      o: Array<{
        id: string;
        l: string;
        q: number | null;
        u: Unit | null;
        k: number | null;
        p: number | null;
        c: number | null;
        f: number | null;
        fb: number | null;
      }>;
    }>;
    if (!Array.isArray(parsed)) return { plainNotes: plain || null, choiceGroups: [] };

    const choiceGroups: MealChoiceGroup[] = parsed
      .filter((g) => g && Array.isArray(g.o) && g.o.length > 0)
      .map((g, gIdx) => {
        const options: MealOptionItem[] = g.o.map((o, oIdx) => ({
          id: String(o.id || `opt-${gIdx}-${oIdx}`),
          label: String(o.l || 'Opzione'),
          quantity: typeof o.q === 'number' ? o.q : null,
          unit: o.u ?? null,
          kcal: typeof o.k === 'number' ? o.k : null,
          protein_g: typeof o.p === 'number' ? o.p : null,
          carbohydrate_g: typeof o.c === 'number' ? o.c : null,
          fat_g: typeof o.f === 'number' ? o.f : null,
          fibre_g: typeof o.fb === 'number' ? o.fb : null,
        }));
        const selected = options.some((o) => o.id === g.s) ? g.s : options[0].id;
        return {
          id: String(g.id || `grp-${gIdx}`),
          group_label: String(g.l || 'Alternativa'),
          selected_option_id: selected,
          options,
        };
      });

    return { plainNotes: plain || null, choiceGroups };
  } catch {
    return { plainNotes: plain || null, choiceGroups: [] };
  }
}

export function buildSelectedOptionsTitle(
  baseTitle: string,
  choiceGroups: MealChoiceGroup[],
): string {
  if (choiceGroups.length === 0) return baseTitle;
  const chosenLabels = choiceGroups
    .map((g) => {
      const opt = g.options.find((o) => o.id === g.selected_option_id) ?? g.options[0];
      if (!opt) return null;
      if (opt.quantity !== null && opt.unit) {
        const qtyStr = `${opt.quantity} ${opt.unit}`;
        const compactStr = `${opt.quantity}${opt.unit}`;
        if (!opt.label.toLowerCase().includes(qtyStr.toLowerCase()) && !opt.label.toLowerCase().includes(compactStr.toLowerCase())) {
          return `${opt.label} (${qtyStr})`;
        }
      }
      return opt.label;
    })
    .filter((v): v is string => Boolean(v));
  if (chosenLabels.length === 0) return baseTitle;
  return chosenLabels.join(' + ');
}

function parseQtyUnitFromPhrase(phrase: string): {
  quantity: number | null;
  unit: Unit | null;
  ambiguous: boolean;
} {
  const m = phrase.match(/(\d+(?:[.,]\d+)?)\s*(g|gr|grammi|ml|cl|l|pz|pezzi|uova|fette|cucchiai|porzion[ei])\b/i);
  if (m) {
    const qty = Number(m[1].replace(',', '.'));
    const rawU = m[2].toLowerCase();
    let unit: Unit = 'g';
    if (rawU === 'ml') unit = 'ml';
    else if (rawU === 'cl') return { quantity: qty * 10, unit: 'ml', ambiguous: false };
    else if (rawU === 'l') return { quantity: qty * 1000, unit: 'ml', ambiguous: false };
    else if (rawU.startsWith('pz') || rawU.startsWith('pezz') || rawU === 'uova' || rawU === 'fette') unit = 'pz';
    else if (rawU.startsWith('porzion') || rawU.startsWith('cucchiai')) unit = 'porzione';
    return { quantity: Number.isFinite(qty) ? qty : null, unit, ambiguous: false };
  }

  // Rileva espressioni generiche da chiarire con l'utente (es. "un filetto", "q.b.", "a piacere")
  const ambiguousRe =
    /\b(un filetto|una fetta|un frutto|una porzione|q\.?b\.?|a piacere|quanto basta|un pizzico|un cucchiaio|qualche|circa)\b/i;
  if (ambiguousRe.test(phrase)) {
    return { quantity: 1, unit: 'porzione', ambiguous: true };
  }

  return { quantity: null, unit: null, ambiguous: false };
}

/**
 * Parser deterministico per rilevare alimenti fissi, alternative ("o", "oppure", "in alternativa")
 * e grammature generiche da chiarire con l'utente in qualsiasi descrizione di pasto.
 */
export function parseMealTextToItemsAndChoices(rawText: string): {
  fixedItems: string[];
  choiceGroups: MealChoiceGroup[];
  ambiguousNotes: string[];
} {
  const segments = rawText
    .split(/\n|\+|;/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const fixedItems: string[] = [];
  const choiceGroups: MealChoiceGroup[] = [];
  const ambiguousNotes: string[] = [];

  segments.forEach((seg, segIdx) => {
    // Rileva alternative esplicite ("o", "oppure", "in alternativa", " / ")
    const altParts = seg
      .split(/\s+(?:oppure|in alternativa|o\s+in\s+alternativa|o|or)\s+|\s+\/\s+/i)
      .map((p) => p.trim())
      .filter((p) => p.length > 1);

    if (altParts.length >= 2) {
      const options: MealOptionItem[] = altParts.map((part, optIdx) => {
        const parsedQ = parseQtyUnitFromPhrase(part);
        if (parsedQ.ambiguous) {
          ambiguousNotes.push(`Quantità generica in «${part}»: verifica grammi o porzione.`);
        }
        return {
          id: `opt-${segIdx}-${optIdx}`,
          label: part,
          quantity: parsedQ.quantity,
          unit: parsedQ.unit,
          kcal: null,
          protein_g: null,
          carbohydrate_g: null,
          fat_g: null,
          fibre_g: null,
          ambiguous_quantity: parsedQ.ambiguous,
        };
      });

      choiceGroups.push({
        id: `grp-${segIdx}`,
        group_label: `Scelta ${choiceGroups.length + 1} (${options.length} opzioni)`,
        selected_option_id: options[0].id,
        options,
      });
    } else {
      const parsedQ = parseQtyUnitFromPhrase(seg);
      if (parsedQ.ambiguous) {
        ambiguousNotes.push(`Quantità indicativa in «${seg}»: puoi precisare i grammi o confermarla così.`);
      }
      fixedItems.push(seg);
    }
  });

  return { fixedItems, choiceGroups, ambiguousNotes };
}

/**
 * Serializza in testo pulito e compatto tutti i fogli di un file Excel (.xlsx)
 * per l'analisi adattiva AI lato server (nessuna formula eseguita, solo valori/testo).
 */
export function serializeWorkbookForAi(wb: XlsxWorkbook, maxChars = 42_000): string {
  const lines: string[] = [];
  lines.push(`Fogli nel file Excel (${wb.sheetNames.length}): ${wb.sheetNames.join(', ')}`);

  for (const sheetName of wb.sheetNames) {
    const sheet = wb.sheets.get(sheetName);
    if (!sheet) continue;
    lines.push(`\n=== FOGLIO: ${sheetName} ===`);
    for (const rNum of sheet.rowNumbers) {
      const row = sheet.rows.get(rNum);
      if (!row) continue;
      const entries = Array.from(row.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([colIdx, cell]) => {
          const v = cell.value === null || cell.value === undefined ? '' : String(cell.value).trim();
          return v ? `C${colIdx + 1}:${v}` : '';
        })
        .filter(Boolean);
      if (entries.length === 0) continue;
      lines.push(`R${rNum} | ${entries.join(' | ')}`);
      if (lines.join('\n').length >= maxChars) {
        lines.push('... [troncato per limite dimensione sicurezza]');
        return lines.join('\n');
      }
    }
  }
  return lines.join('\n');
}

/**
 * Converte un ExcelImportPreview (anche flessibile) in una bozza adattiva con alternative
 * e chiarimenti interattivi (funziona anche senza AI configurata).
 */
export function buildAdaptiveDraftFromExcelPreview(
  preview: ExcelImportPreview,
): AdaptiveMealPlanDraft {
  const recipesByCode = new Map(preview.recipes.map((r) => [r.external_source_id, r]));
  const meals: AdaptiveMealSlotDraft[] = [];
  const clarifications: MealClarificationItem[] = [];

  preview.planned_slots.forEach((slot, idx) => {
    const rec = recipesByCode.get(slot.recipe_external_id);
    const rawDetail = rec?.preparation_notes || rec?.name || slot.recipe_external_id;
    const parsed = parseMealTextToItemsAndChoices(rawDetail);
    const mealId = `meal-${idx}`;
    const needsClarif = parsed.ambiguousNotes.length > 0;

    if (needsClarif) {
      clarifications.push({
        id: `clarif-${idx}`,
        day_index: slot.weekday_index,
        meal_id: mealId,
        question: parsed.ambiguousNotes[0],
        raw_text: rawDetail,
        resolved: false,
      });
    }

    meals.push({
      id: mealId,
      weekday_index: slot.weekday_index,
      slot_type: slot.slot_type,
      title: rec?.name ?? rawDetail.slice(0, 72),
      fixed_items: parsed.fixedItems,
      choice_groups: parsed.choiceGroups,
      explicit_kcal: rec?.manual_kcal ?? (rec && !rec.is_manual_estimate ? rec.computed_totals.kcal : null),
      explicit_protein_g:
        rec?.manual_protein_g ?? (rec && !rec.is_manual_estimate ? rec.computed_totals.protein_g : null),
      explicit_carbohydrate_g:
        rec?.manual_carbohydrate_g ??
        (rec && !rec.is_manual_estimate ? rec.computed_totals.carbohydrate_g : null),
      explicit_fat_g:
        rec?.manual_fat_g ?? (rec && !rec.is_manual_estimate ? rec.computed_totals.fat_g : null),
      explicit_fibre_g:
        rec?.manual_fibre_g ?? (rec && !rec.is_manual_estimate ? rec.computed_totals.fibre_g : null),
      notes: rec?.preparation_notes ?? null,
      needs_clarification: needsClarif,
      clarification_question: parsed.ambiguousNotes[0] ?? null,
      source_ref: `${slot.source_sheet}!${slot.source_row}`,
      included: true,
    });
  });

  return {
    source_file_name: preview.file_name,
    source_sha256: preview.sha256_hex,
    source_size_bytes: preview.size_bytes,
    plan_title: `Piano da ${preview.file_name.replace(/\.(xlsx|pdf|docx|txt|csv)$/i, '')}`,
    powered_by: 'deterministic_adaptive',
    model_used: null,
    meals,
    clarifications,
    proposed_targets: preview.guide
      ? {
          kcal: preview.guide.proposed_kcal,
          protein_g: Math.round(preview.guide.menu_average_protein_g),
          carbohydrate_g: Math.round(preview.guide.menu_average_carbohydrate_g),
          fat_g: Math.round(preview.guide.menu_average_fat_g),
          fibre_g: Math.round(preview.guide.menu_average_fibre_g),
          source_note: preview.guide.kcal_source_cell,
        }
      : null,
    warnings: [...preview.warnings],
  };
}

/**
 * Convalida e normalizza l'output JSON dell'AI per un piano alimentare adattivo (mai fiducia cieca).
 */
export function normalizeAdaptiveMealPlanFromAi(
  raw: Record<string, unknown>,
  meta: {
    file_name: string;
    sha256_hex: string;
    size_bytes: number;
    model_used: string | null;
    cached?: boolean;
  },
): AdaptiveMealPlanDraft {
  const validSlots = new Set<MealSlot>(['colazione', 'spuntino', 'pranzo', 'merenda', 'cena']);
  const toNum = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;

  const rawMeals = Array.isArray(raw.meals) ? raw.meals : [];
  const meals: AdaptiveMealSlotDraft[] = [];
  const clarifications: MealClarificationItem[] = [];

  rawMeals.slice(0, 100).forEach((item, idx) => {
    const obj = (item ?? {}) as Record<string, unknown>;
    const rawWd = Number(obj.weekday_index ?? 0);
    const weekdayIndex = Number.isInteger(rawWd) && rawWd >= 0 && rawWd <= 6 ? rawWd : 0;
    const rawSlot = String(obj.slot_type ?? 'pranzo').toLowerCase() as MealSlot;
    const slotType: MealSlot = validSlots.has(rawSlot) ? rawSlot : 'pranzo';
    const title = String(obj.title ?? '').trim().slice(0, 120) || 'Pasto';
    const fixedItems = Array.isArray(obj.fixed_items)
      ? obj.fixed_items.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((s) => s.trim())
      : [];

    const rawGroups = Array.isArray(obj.choice_groups) ? obj.choice_groups : [];
    const choiceGroups: MealChoiceGroup[] = rawGroups
      .map((g, gIdx) => {
        const gObj = (g ?? {}) as Record<string, unknown>;
        const rawOpts = Array.isArray(gObj.options) ? gObj.options : [];
        const options: MealOptionItem[] = rawOpts
          .map((o, oIdx) => {
            const oObj = (o ?? {}) as Record<string, unknown>;
            const lbl = String(oObj.label ?? '').trim();
            if (!lbl) return null;
            const u = oObj.unit;
            const unit: Unit | null =
              u === 'g' || u === 'ml' || u === 'pz' || u === 'porzione' ? u : null;
            return {
              id: `ai-opt-${idx}-${gIdx}-${oIdx}`,
              label: lbl.slice(0, 140),
              quantity: toNum(oObj.quantity),
              unit,
              kcal: toNum(oObj.kcal),
              protein_g: toNum(oObj.protein_g),
              carbohydrate_g: toNum(oObj.carbohydrate_g),
              fat_g: toNum(oObj.fat_g),
              fibre_g: toNum(oObj.fibre_g),
              ambiguous_quantity: Boolean(oObj.ambiguous_quantity),
            } as MealOptionItem;
          })
          .filter((x): x is MealOptionItem => x !== null);
        if (options.length === 0) return null;
        return {
          id: `ai-grp-${idx}-${gIdx}`,
          group_label: String(gObj.group_label ?? `Scelta ${gIdx + 1}`).slice(0, 80),
          selected_option_id: options[0].id,
          options,
        };
      })
      .filter((x): x is MealChoiceGroup => x !== null);

    // Se l'AI non ha già spezzato un " o " dentro fixedItems/title, applichiamo anche il controllo deterministico
    let finalFixed = fixedItems;
    let finalGroups = choiceGroups;
    if (finalGroups.length === 0) {
      const det = parseMealTextToItemsAndChoices([title, ...fixedItems].join('\n'));
      if (det.choiceGroups.length > 0) {
        finalGroups = det.choiceGroups;
        finalFixed = det.fixedItems;
      }
    }

    const clarifQ =
      typeof obj.clarification_question === 'string' && obj.clarification_question.trim()
        ? obj.clarification_question.trim().slice(0, 240)
        : null;
    const needsClarif = Boolean(obj.needs_clarification || clarifQ);
    const mealId = `ai-meal-${idx}`;

    if (needsClarif && clarifQ) {
      clarifications.push({
        id: `ai-clarif-${idx}`,
        day_index: weekdayIndex,
        meal_id: mealId,
        question: clarifQ,
        raw_text: title,
        resolved: false,
      });
    }

    meals.push({
      id: mealId,
      weekday_index: weekdayIndex,
      slot_type: slotType,
      title,
      fixed_items: finalFixed,
      choice_groups: finalGroups,
      explicit_kcal: toNum(obj.explicit_kcal),
      explicit_protein_g: toNum(obj.explicit_protein_g),
      explicit_carbohydrate_g: toNum(obj.explicit_carbohydrate_g),
      explicit_fat_g: toNum(obj.explicit_fat_g),
      explicit_fibre_g: toNum(obj.explicit_fibre_g),
      notes: typeof obj.notes === 'string' && obj.notes.trim() ? obj.notes.trim().slice(0, 400) : null,
      needs_clarification: needsClarif,
      clarification_question: clarifQ,
      source_ref: typeof obj.source_ref === 'string' ? obj.source_ref.slice(0, 80) : meta.file_name,
      included: true,
    });
  });

  const rawTargets = (raw.proposed_targets ?? null) as Record<string, unknown> | null;
  const proposedTargets =
    rawTargets &&
    (toNum(rawTargets.kcal) !== null || toNum(rawTargets.protein_g) !== null)
      ? {
          kcal: toNum(rawTargets.kcal),
          protein_g: toNum(rawTargets.protein_g),
          carbohydrate_g: toNum(rawTargets.carbohydrate_g),
          fat_g: toNum(rawTargets.fat_g),
          fibre_g: toNum(rawTargets.fibre_g),
          source_note:
            typeof rawTargets.source_note === 'string' ? rawTargets.source_note.slice(0, 140) : null,
        }
      : null;

  const warnings = Array.isArray(raw.warnings)
    ? raw.warnings.filter((x): x is string => typeof x === 'string')
    : [];

  return {
    source_file_name: meta.file_name,
    source_sha256: meta.sha256_hex,
    source_size_bytes: meta.size_bytes,
    plan_title:
      typeof raw.plan_title === 'string' && raw.plan_title.trim()
        ? raw.plan_title.trim().slice(0, 120)
        : `Piano adattivo (${meta.file_name})`,
    powered_by: 'gemini_ai',
    model_used: meta.model_used,
    cached: meta.cached,
    meals,
    clarifications,
    proposed_targets: proposedTargets,
    warnings,
  };
}

/**
 * Converte la bozza adattiva verificata e pulita dall'utente in un ExcelImportPreview
 * pronto per confirmExcelImport (preservando le alternative in `slot.notes`).
 */
export function convertAdaptivePlanToImportPreview(
  draft: AdaptiveMealPlanDraft,
): ExcelImportPreview {
  const includedMeals = draft.meals.filter((m) => m.included && m.title.trim().length > 0);
  const recipes: ParsedRecipeDraft[] = [];
  const recipeKeyMap = new Map<string, ParsedRecipeDraft>();
  const dayMap = new Map<number, ParsedDayTemplateSummary>();

  for (const m of includedMeals) {
    const detailsLines: string[] = [];
    if (m.fixed_items.length > 0) {
      detailsLines.push(m.fixed_items.join('\n'));
    }
    if (m.choice_groups.length > 0) {
      for (const g of m.choice_groups) {
        detailsLines.push(`${g.group_label}: ${g.options.map((o) => o.label).join(' oppure ')}`);
      }
    }
    if (m.notes) detailsLines.push(m.notes);

    const prepNotes = detailsLines.join('\n').trim() || null;
    const key = `${m.slot_type}::${m.title.trim().toLowerCase()}::${m.explicit_kcal ?? 'null'}::${(prepNotes ?? '').toLowerCase()}`;

    let recipe = recipeKeyMap.get(key);
    if (!recipe) {
      const code = `AI-${m.slot_type.slice(0, 1).toUpperCase()}${recipes.length + 1}`;
      recipe = {
        external_source_id: code,
        name: m.title.trim(),
        category: m.slot_type[0].toUpperCase() + m.slot_type.slice(1),
        servings: 1,
        is_manual_estimate: true,
        manual_kcal: m.explicit_kcal,
        manual_protein_g: m.explicit_protein_g,
        manual_carbohydrate_g: m.explicit_carbohydrate_g,
        manual_fat_g: m.explicit_fat_g,
        manual_fibre_g: m.explicit_fibre_g,
        manual_estimated_cost_eur: null,
        prep_minutes: null,
        logistics_label: 'A casa',
        requires_fridge: false,
        requires_microwave: false,
        preparation_notes: prepNotes,
        ingredients: [],
        computed_totals: {
          kcal: m.explicit_kcal ?? 0,
          protein_g: m.explicit_protein_g ?? 0,
          carbohydrate_g: m.explicit_carbohydrate_g ?? 0,
          fat_g: m.explicit_fat_g ?? 0,
          fibre_g: m.explicit_fibre_g ?? 0,
          planned_cost_eur: 0,
        },
        source_sheet: draft.powered_by === 'gemini_ai' ? 'AI' : 'Piano',
        source_row: m.source_ref,
      };
      recipeKeyMap.set(key, recipe);
      recipes.push(recipe);
    }

    let day = dayMap.get(m.weekday_index);
    if (!day) {
      day = {
        weekday_index: m.weekday_index,
        weekday: WEEKDAY_NAMES_IT[m.weekday_index] ?? `Giorno ${m.weekday_index + 1}`,
        context: '',
        note: null,
        recipe_ids: [],
        slots: [],
        totals: { ...emptyMacros(), planned_cost_eur: 0 },
      };
      dayMap.set(m.weekday_index, day);
    }

    const encodedNotes = encodePlannedMealAlternatives(m.notes, m.choice_groups);
    const sameDaySlotCount = day.slots.filter((s) => s.slot_type === m.slot_type).length;
    const slotDraft: ParsedPlannedSlotDraft = {
      weekday_index: m.weekday_index,
      weekday_name: day.weekday,
      day_context: '',
      day_note: null,
      slot_type: m.slot_type,
      slot_order: (SLOT_ORDER[m.slot_type] ?? day.slots.length) + sameDaySlotCount * 10,
      scheduled_time: SLOT_DEFAULT_TIMES[m.slot_type] ?? '12:00',
      recipe_external_id: recipe.external_source_id,
      servings: 1,
      notes: encodedNotes,
      source_sheet: draft.powered_by === 'gemini_ai' ? 'AI' : 'Piano',
      source_row: m.source_ref,
    };

    day.slots.push(slotDraft);
    day.recipe_ids.push(recipe.external_source_id);
    day.totals = {
      ...addMacros(day.totals, recipe.computed_totals),
      planned_cost_eur: 0,
    };
  }

  const dailyTemplate = Array.from(dayMap.values()).sort(
    (a, b) => a.weekday_index - b.weekday_index,
  );
  const plannedSlots = dailyTemplate.flatMap((d) => d.slots);
  const divisor = Math.max(dailyTemplate.length, 1);
  const weekSum = dailyTemplate.reduce((acc, d) => addMacros(acc, d.totals), emptyMacros());
  const dailyAverage = scaleMacros(weekSum, 1 / divisor);

  return {
    parser_version: draft.powered_by === 'gemini_ai' ? 'ritmo-ai-meal-plan-v2' : 'ritmo-adaptive-v1',
    import_mode: 'flexible_table',
    import_mode_label:
      draft.powered_by === 'gemini_ai'
        ? `Piano adattivo AI (${draft.model_used ?? 'Gemini'})`
        : 'Piano adattivo con opzioni',
    file_name: draft.source_file_name,
    size_bytes: draft.source_size_bytes,
    sha256_hex: draft.source_sha256,
    sheets_found: [draft.plan_title],
    header_provenance: {},
    foods: [],
    recipes,
    ingredient_links: [],
    daily_template: dailyTemplate,
    planned_slots: plannedSlots,
    body_measurements_from_progressi: [],
    guide: null,
    counts: {
      foods: 0,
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
    warnings: draft.warnings,
  };
}

/**
 * Parser deterministico adattivo da testo libero (TXT, DOCX, PDF testuale, note copiate):
 * riconosce giorni (Lunedì..Domenica), fasce (Colazione/Spuntino/Pranzo/Merenda/Cena),
 * alimenti multipli e alternative ("un filetto di salmone o un filetto di merluzzo").
 */
export function buildAdaptiveDraftFromRawText(
  rawText: string,
  meta: { file_name: string; sha256_hex: string; size_bytes: number },
): AdaptiveMealPlanDraft {
  const dayPatterns: Array<[RegExp, number]> = [
    [/(?:^|[\s\-–:|•*])luned[ìi](?=$|[\s\-–:|,.;])/i, 0],
    [/(?:^|[\s\-–:|•*])marted[ìi](?=$|[\s\-–:|,.;])/i, 1],
    [/(?:^|[\s\-–:|•*])mercoled[ìi](?=$|[\s\-–:|,.;])/i, 2],
    [/(?:^|[\s\-–:|•*])gioved[ìi](?=$|[\s\-–:|,.;])/i, 3],
    [/(?:^|[\s\-–:|•*])venerd[ìi](?=$|[\s\-–:|,.;])/i, 4],
    [/(?:^|[\s\-–:|•*])sabato(?=$|[\s\-–:|,.;])/i, 5],
    [/(?:^|[\s\-–:|•*])domenica(?=$|[\s\-–:|,.;])/i, 6],
  ];
  const slotPatterns: Array<[RegExp, MealSlot]> = [
    [/^colazione\b[:\-–\s]*(.*)$/i, 'colazione'],
    [/^(?:spuntino(?:\s+mattina)?|met[àa]\s+mattina)\b[:\-–\s]*(.*)$/i, 'spuntino'],
    [/^pranzo\b[:\-–\s]*(.*)$/i, 'pranzo'],
    [/^(?:merenda|spuntino\s+pomeriggio)\b[:\-–\s]*(.*)$/i, 'merenda'],
    [/^cena\b[:\-–\s]*(.*)$/i, 'cena'],
  ];

  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let currentDay = 0;
  const meals: AdaptiveMealSlotDraft[] = [];
  const clarifications: MealClarificationItem[] = [];

  lines.forEach((line, idx) => {
    // Controlla se la riga indica un giorno (es. "Lunedì" o "Martedì - Colazione: ...")
    let remaining = line;
    for (const [re, wd] of dayPatterns) {
      if (re.test(remaining)) {
        currentDay = wd;
        remaining = remaining.replace(re, '').replace(/^[\s:|\-–]+/, '').trim();
        break;
      }
    }
    if (!remaining) return;

    let matchedSlot: MealSlot | null = null;
    let mealBody = '';
    for (const [re, slot] of slotPatterns) {
      const m = remaining.match(re);
      if (m) {
        matchedSlot = slot;
        mealBody = (m[1] ?? '').trim();
        break;
      }
    }

    if (matchedSlot && mealBody) {
      const parsed = parseMealTextToItemsAndChoices(mealBody);
      const mealId = `txt-meal-${idx}`;
      const needsClarif = parsed.ambiguousNotes.length > 0;
      if (needsClarif) {
        clarifications.push({
          id: `txt-clarif-${idx}`,
          day_index: currentDay,
          meal_id: mealId,
          question: parsed.ambiguousNotes[0],
          raw_text: mealBody,
          resolved: false,
        });
      }
      const kcalMatch = mealBody.match(/(\d{2,4})\s*kcal\b/i);
      meals.push({
        id: mealId,
        weekday_index: currentDay,
        slot_type: matchedSlot,
        title: mealBody.slice(0, 120),
        fixed_items: parsed.fixedItems,
        choice_groups: parsed.choiceGroups,
        explicit_kcal: kcalMatch ? Number(kcalMatch[1]) : null,
        explicit_protein_g: null,
        explicit_carbohydrate_g: null,
        explicit_fat_g: null,
        explicit_fibre_g: null,
        notes: null,
        needs_clarification: needsClarif,
        clarification_question: parsed.ambiguousNotes[0] ?? null,
        source_ref: `Riga ${idx + 1}`,
        included: true,
      });
    }
  });

  const warnings: string[] = [];
  if (meals.length === 0) {
    warnings.push(
      'Nessun pasto strutturato riconosciuto automaticamente nel testo. Puoi usare l’analisi AI Gemini oppure aggiungere i pasti manualmente qui sotto.',
    );
  }

  return {
    source_file_name: meta.file_name,
    source_sha256: meta.sha256_hex,
    source_size_bytes: meta.size_bytes,
    plan_title: `Piano da ${meta.file_name.replace(/\.(pdf|docx|txt|csv|md|xlsx)$/i, '')}`,
    powered_by: 'deterministic_adaptive',
    model_used: null,
    meals,
    clarifications,
    proposed_targets: null,
    warnings,
  };
}
