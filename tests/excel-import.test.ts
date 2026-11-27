import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseExcelMealPlan } from '../src/import/excelPlanParser';
import { readXlsxBuffer } from '../src/import/xlsxReader';
import { LocalSandboxRepository } from '../src/data/localSandboxRepository';
import { computeRecipeTotals } from '../src/domain/nutrition';
import { clearUserLocalCache, generateUuid } from '../src/offline/idbStore';

const FIXTURE_XLSX_PATH = resolve(process.cwd(), 'fixtures/private/Piano_alimentare_Demi.xlsx');
const EXPECTED_JSON_PATH = resolve(process.cwd(), 'fixtures/private/expected_import.json');

const xlsxBytes = new Uint8Array(readFileSync(FIXTURE_XLSX_PATH));
const expected = JSON.parse(readFileSync(EXPECTED_JSON_PATH, 'utf-8'));

describe('Import deterministico Excel originale (I01–I13)', () => {
  it('I01–I09: legge i 7 fogli e corrisponde esattamente a expected_import.json senza AI', async () => {
    const preview = await parseExcelMealPlan(xlsxBytes, 'Piano_alimentare_Demi.xlsx');

    // I01: 7 fogli + sha256 esatto + header dopo titoli/righe vuote
    expect(preview.sha256_hex).toBe(expected.workbook_sha256);
    expect(preview.sheets_found).toEqual(expected.sheets);
    expect(preview.header_provenance['Alimenti']).toBeGreaterThan(1);
    expect(preview.header_provenance['Settimana']).toBeGreaterThan(1);
    expect(preview.header_provenance['Pasti']).toBeGreaterThan(1);
    expect(preview.header_provenance['Ingredienti']).toBeGreaterThan(1);

    // I02 & I03 & I08: conteggi esatti, zero pasti consumati, zero misure da Progressi vuoto
    expect(preview.counts).toEqual(expected.counts);

    // I04: media settimanale a precisione completa (tolleranza tecnica < 0.01)
    expect(preview.daily_average.kcal).toBeCloseTo(expected.daily_average.kcal, 4);
    expect(preview.daily_average.protein_g).toBeCloseTo(expected.daily_average.protein_g, 4);
    expect(preview.daily_average.carbohydrate_g).toBeCloseTo(
      expected.daily_average.carbohydrate_g,
      4,
    );
    expect(preview.daily_average.fat_g).toBeCloseTo(expected.daily_average.fat_g, 4);
    expect(preview.daily_average.fibre_g).toBeCloseTo(expected.daily_average.fibre_g, 4);

    // Verifica giorno per giorno (7 giorni × 5 slot = 35)
    expect(preview.daily_template).toHaveLength(7);
    for (let i = 0; i < 7; i += 1) {
      const actualDay = preview.daily_template[i];
      const expDay = expected.daily_template[i];
      expect(actualDay.weekday).toBe(expDay.weekday);
      expect(actualDay.context).toBe(expDay.context);
      expect(actualDay.recipe_ids).toEqual(expDay.recipe_ids);
      expect(actualDay.totals.kcal).toBeCloseTo(expDay.totals.kcal, 4);
      expect(actualDay.totals.protein_g).toBeCloseTo(expDay.totals.protein_g, 4);
      expect(actualDay.totals.carbohydrate_g).toBeCloseTo(expDay.totals.carbohydrate_g, 4);
      expect(actualDay.totals.fat_g).toBeCloseTo(expDay.totals.fat_g, 4);
      expect(actualDay.totals.fibre_g).toBeCloseTo(expDay.totals.fibre_g, 4);
      expect(actualDay.totals.planned_cost_eur).toBeCloseTo(expDay.totals.planned_cost_eur, 4);
    }

    // I05 & I06: costi separati (ingredienti, confezioni cassa, cena fuori separata, speso 0 €)
    expect(preview.costs_eur.planned_ingredient_portions).toBeCloseTo(
      expected.costs_eur.planned_ingredient_portions,
      4,
    );
    expect(preview.costs_eur.initial_checkout_empty_pantry).toBeCloseTo(
      expected.costs_eur.initial_checkout_empty_pantry,
      2,
    );
    expect(preview.costs_eur.separate_restaurant_estimate).toBeCloseTo(
      expected.costs_eur.separate_restaurant_estimate,
      2,
    );
    expect(preview.costs_eur.plan_portions_plus_restaurant).toBeCloseTo(
      expected.costs_eur.plan_portions_plus_restaurant,
      4,
    );
    expect(preview.costs_eur.actual_purchases_created).toBe(0);

    // Verifica ricetta C1
    const c1 = preview.recipes.find((r) => r.external_source_id === 'C1');
    expect(c1).toBeDefined();
    expect(c1!.name).toBe(expected.recipe_C1.name);
    expect(c1!.ingredients.map((i) => [i.food_external_id, i.quantity])).toEqual(
      expected.recipe_C1.ingredient_rows,
    );
    expect(c1!.computed_totals.kcal).toBeCloseTo(expected.recipe_C1.totals.kcal, 4);
    expect(c1!.computed_totals.protein_g).toBeCloseTo(expected.recipe_C1.totals.protein_g, 4);
    expect(c1!.computed_totals.planned_cost_eur).toBeCloseTo(
      expected.recipe_C1.totals.planned_cost_eur,
      4,
    );

    // I07: Ricetta X1 voce manuale stimata senza ingredienti inventati
    const x1 = preview.recipes.find((r) => r.external_source_id === 'X1');
    expect(x1).toBeDefined();
    expect(x1!.is_manual_estimate).toBe(true);
    expect(x1!.ingredients).toHaveLength(0);
    expect(x1!.computed_totals.kcal).toBe(expected.recipe_X1.kcal);
    expect(x1!.computed_totals.protein_g).toBe(expected.recipe_X1.protein_g);
    expect(x1!.computed_totals.carbohydrate_g).toBe(expected.recipe_X1.carbohydrate_g);
    expect(x1!.computed_totals.fat_g).toBe(expected.recipe_X1.fat_g);
    expect(x1!.computed_totals.fibre_g).toBe(expected.recipe_X1.fibre_g);
    expect(x1!.computed_totals.planned_cost_eur).toBe(expected.recipe_X1.estimated_price_eur);

    // I08 & I09: Progressi vuoto = 0 misure; Guida separata da misure
    expect(preview.body_measurements_from_progressi).toHaveLength(0);
    expect(preview.guide).not.toBeNull();
    expect(preview.guide!.proposed_kcal).toBe(2110);
    expect(preview.guide!.reference_report_items.length).toBeGreaterThan(0);
    expect(preview.guide!.hypothetical_scenarios.length).toBeGreaterThan(0);
  });

  it('I10–I13: annulla anteprima, conferma persistente, reimport senza duplicati e modifica ingrediente senza alterare vecchi log', async () => {
    const repo = new LocalSandboxRepository();
    const userId = `test-import-${generateUuid()}`;
    await clearUserLocalCache(userId);

    const preview = await parseExcelMealPlan(xlsxBytes, 'Piano_alimentare_Demi.xlsx');

    // I10: Annulla dopo anteprima non modifica catalogo/piano/target
    await repo.recordCancelledDocument(userId, preview);
    let ds = await repo.loadDataset(userId);
    expect(ds.foods).toHaveLength(0);
    expect(ds.recipes).toHaveLength(0);
    expect(ds.plannedMeals).toHaveLength(0);
    expect(ds.targets).toHaveLength(0);
    expect(ds.documents).toHaveLength(1);
    expect(ds.documents[0].status).toBe('cancelled');

    // I11: Conferma import e ricarica dati persistenti
    const mutationId = generateUuid();
    const res1 = await repo.confirmExcelImport(userId, mutationId, preview, {
      weekStartDate: '2026-11-30',
      importCatalog: true,
      importPlan: true,
      applyProposedTarget: false,
    });
    expect(res1.foods_count).toBe(31);
    expect(res1.recipes_count).toBe(26);
    expect(res1.links_count).toBe(99);
    expect(res1.planned_meals_count).toBe(35);
    expect(res1.consumed_meals_created).toBe(0);
    expect(res1.target_applied).toBe(false);

    ds = await repo.loadDataset(userId);
    expect(ds.foods).toHaveLength(31);
    expect(ds.recipes).toHaveLength(26);
    expect(ds.recipeIngredients).toHaveLength(99);
    expect(ds.plannedMeals).toHaveLength(35);
    expect(ds.mealLogs).toHaveLength(0);
    expect(ds.targets).toHaveLength(0);

    // I12: Retry stesso mutationId non duplica; nuovo reimport aggiorna per external_source_id senza duplicati
    const resRetry = await repo.confirmExcelImport(userId, mutationId, preview, {
      weekStartDate: '2026-11-30',
      importCatalog: true,
      importPlan: true,
      applyProposedTarget: false,
    });
    expect(resRetry.deduplicated).toBe(true);

    await repo.confirmExcelImport(userId, generateUuid(), preview, {
      weekStartDate: '2026-12-07',
      importCatalog: true,
      importPlan: false,
      applyProposedTarget: false,
    });
    ds = await repo.loadDataset(userId);
    expect(ds.foods).toHaveLength(31);
    expect(ds.recipes).toHaveLength(26);
    expect(ds.recipeIngredients).toHaveLength(99);

    // I13: Registra C1 nello storico, poi modifica la quantità di avena in C1 -> il vecchio log resta invariato!
    const c1 = ds.recipes.find((r) => r.external_source_id === 'C1')!;
    const c1Ings = ds.recipeIngredients.filter((ri) => ri.recipe_id === c1.id);
    const foodsMap = new Map(ds.foods.map((f) => [f.id, f]));
    const originalTotals = computeRecipeTotals(c1, c1Ings, foodsMap, 1);

    const { mealLog } = await repo.logMeal(userId, generateUuid(), {
      log_date: '2026-11-30',
      slot_type: 'colazione',
      status: 'consumed',
      source_kind: 'planned',
      recipe_id: c1.id,
      servings: 1,
      title_snapshot: c1.name,
      kcal_snapshot: originalTotals.kcal,
      protein_g_snapshot: originalTotals.protein_g,
      carbohydrate_g_snapshot: originalTotals.carbohydrate_g,
      fat_g_snapshot: originalTotals.fat_g,
      fibre_g_snapshot: originalTotals.fibre_g,
      estimated_cost_eur_snapshot: originalTotals.planned_cost_eur,
      is_estimate: false,
    });

    // Raddoppia l'avena (AVE) da 40 g a 80 g nella ricetta C1
    const aveFood = ds.foods.find((f) => f.external_source_id === 'AVE')!;
    await repo.upsertRecipe(userId, {
      id: c1.id,
      external_source_id: c1.external_source_id,
      name: c1.name,
      category: c1.category,
      servings: c1.servings,
      is_manual_estimate: false,
      manual_kcal: null,
      manual_protein_g: null,
      manual_carbohydrate_g: null,
      manual_fat_g: null,
      manual_fibre_g: null,
      manual_estimated_cost_eur: null,
      prep_minutes: c1.prep_minutes,
      logistics_label: c1.logistics_label,
      requires_fridge: c1.requires_fridge,
      requires_microwave: c1.requires_microwave,
      preparation_notes: c1.preparation_notes,
      ingredients: c1Ings.map((ing) => ({
        food_id: ing.food_id,
        quantity: ing.food_id === aveFood.id ? 80 : ing.quantity,
        unit: ing.unit,
        prep_state: ing.prep_state,
        sort_order: ing.sort_order,
      })),
    });

    ds = await repo.loadDataset(userId);
    const updatedC1 = ds.recipes.find((r) => r.id === c1.id)!;
    const updatedIngs = ds.recipeIngredients.filter((ri) => ri.recipe_id === c1.id);
    const updatedTotals = computeRecipeTotals(updatedC1, updatedIngs, foodsMap, 1);

    // +40 g di avena (370 kcal/100g) = +148 kcal esatti sulle stime future
    expect(updatedTotals.kcal - originalTotals.kcal).toBeCloseTo(148, 4);

    // Lo snapshot storico del pasto già consumato rimane identico!
    const storedLog = ds.mealLogs.find((l) => l.id === mealLog.id)!;
    expect(storedLog.kcal_snapshot).toBeCloseTo(originalTotals.kcal, 4);

    await clearUserLocalCache(userId);
  });

  it('Protezione sicurezza XLSX: blocca archivi che superano il limite di decompressione (anti-zip-bomb)', async () => {
    await expect(
      readXlsxBuffer(xlsxBytes, { maxDecompressedBytes: 1024 }),
    ).rejects.toThrow(/decompressione|dimensione massima/i);
  });
});
