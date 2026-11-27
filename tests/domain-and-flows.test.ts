import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  checkTargetCoherence,
  computeDaySummary,
  computeIngredientTotals,
  computeShoppingPlanMetrics,
  computeWaterTotalForDate,
} from '../src/domain/nutrition';
import { LocalSandboxRepository } from '../src/data/localSandboxRepository';
import { clearUserLocalCache, generateUuid } from '../src/offline/idbStore';
import type { Food, PlannedMeal, Recipe, RecipeIngredient } from '../src/domain/types';

function makeFood(partial: Partial<Food> & { id: string; name: string }): Food {
  return {
    user_id: 'u1',
    external_source_id: null,
    unit: 'g',
    kcal_per_100: 100,
    protein_g_per_100: 10,
    carbohydrate_g_per_100: 10,
    fat_g_per_100: 2,
    fibre_g_per_100: 1,
    package_price_eur: 2,
    package_usable_quantity: 500,
    edible_factor: null,
    grams_per_piece: null,
    density_g_per_ml: null,
    category: 'Dispensa',
    brand: null,
    store_name: null,
    price_date: null,
    notes: null,
    macro_source: null,
    price_source: null,
    revision: 1,
    created_at: '',
    updated_at: '',
    ...partial,
  };
}

describe('Calcoli deterministici e flussi dati (D01–D05, D09–D10, D14, G01, P07)', () => {
  it('D05: confezioni, dispensa, cassa prevista e costo teorico porzioni separati', () => {
    const food = makeFood({
      id: 'f1',
      name: 'Avena',
      package_price_eur: 2,
      package_usable_quantity: 500,
    });
    const recipe: Recipe = {
      id: 'r1',
      user_id: 'u1',
      external_source_id: null,
      name: 'Porridge',
      category: 'Colazione',
      servings: 1,
      is_manual_estimate: false,
      manual_kcal: null,
      manual_protein_g: null,
      manual_carbohydrate_g: null,
      manual_fat_g: null,
      manual_fibre_g: null,
      manual_estimated_cost_eur: null,
      prep_minutes: 5,
      logistics_label: 'A casa',
      requires_fridge: false,
      requires_microwave: false,
      preparation_notes: null,
      image_storage_path: null,
      revision: 1,
      created_at: '',
      updated_at: '',
    };
    const ing: RecipeIngredient = {
      id: 'i1',
      user_id: 'u1',
      recipe_id: 'r1',
      food_id: 'f1',
      quantity: 750,
      unit: 'g',
      prep_state: 'crudo',
      sort_order: 0,
      revision: 1,
    };
    const pm: PlannedMeal = {
      id: 'pm1',
      user_id: 'u1',
      meal_plan_id: 'mp1',
      plan_date: '2026-11-30',
      weekday_index: 0,
      day_context: 'Casa',
      day_note: null,
      slot_type: 'colazione',
      slot_order: 0,
      scheduled_time: '08:00',
      recipe_id: 'r1',
      servings: 1,
      custom_title: null,
      custom_ingredients_json: null,
      notes: null,
      revision: 1,
    };

    const metrics = computeShoppingPlanMetrics({
      plannedMeals: [pm],
      recipesById: new Map([[recipe.id, recipe]]),
      ingredientsByRecipeId: new Map([[recipe.id, [ing]]]),
      foodsById: new Map([[food.id, food]]),
      pantryByFoodId: new Map([[food.id, 100]]),
      actualPurchasesEur: 0,
    });

    const row = metrics.rows[0];
    expect(row.needed_qty).toBe(750);
    expect(row.pantry_qty).toBe(100);
    expect(row.to_buy_qty).toBe(650);
    expect(row.packages_to_buy).toBe(2);
    expect(row.purchased_qty).toBe(1000);
    expect(row.checkout_estimate_eur).toBeCloseTo(4, 4);
    expect(row.planned_portion_cost_eur).toBeCloseTo(3, 4);
    expect(metrics.initial_checkout_eur).toBeCloseTo(4, 4);
    expect(metrics.planned_ingredient_portions_eur).toBeCloseTo(3, 4);
    expect(metrics.actual_purchases_eur).toBe(0);
  });

  it('D09 & D10: distingue prezzo gratuito 0 € da prezzo sconosciuto null e non converte ml->g senza densità', () => {
    const freeFood = makeFood({ id: 'free', name: 'Acqua rubinetto', package_price_eur: 0, package_usable_quantity: 1000 });
    const unknownFood = makeFood({ id: 'unk', name: 'Pane artigianale', package_price_eur: null, package_usable_quantity: 500 });

    const rFree = computeIngredientTotals(freeFood, 250, 'g');
    expect(rFree.estimatedCostEur).toBe(0);

    const rUnk = computeIngredientTotals(unknownFood, 250, 'g');
    expect(rUnk.estimatedCostEur).toBeNull();

    // D10: ml su alimento in grammi senza densità -> non converte 1:1
    const rIncompatible = computeIngredientTotals(unknownFood, 100, 'ml');
    expect(rIncompatible.convertible).toBe(false);
    expect(rIncompatible.warning).toMatch(/densità/i);

    // Con densità esplicita invece converte correttamente
    const oilFood = makeFood({ id: 'oil', name: 'Olio', unit: 'g', density_g_per_ml: 0.91 });
    const rOil = computeIngredientTotals(oilFood, 10, 'ml');
    expect(rOil.convertible).toBe(true);
    expect(rOil.normalizedQuantityInFoodUnit).toBeCloseTo(9.1, 4);
  });

  it('D03, D04, D14: giorno non registrato ≠ zero kcal, diario senza piano e futuro/pre-piano non saltati', () => {
    const emptyMap = new Map();
    const unlogged = computeDaySummary({
      date: '2026-11-27',
      todayIso: '2026-11-27',
      planStartDate: '2026-11-23',
      plannedMeals: [],
      mealLogs: [],
      recipesById: emptyMap,
      ingredientsByRecipeId: emptyMap,
      foodsById: emptyMap,
    });
    expect(unlogged.status).toBe('not_logged');
    expect(unlogged.logged).toBeNull();

    const futureDay = computeDaySummary({
      date: '2026-12-10',
      todayIso: '2026-11-27',
      planStartDate: '2026-11-23',
      plannedMeals: [],
      mealLogs: [],
      recipesById: emptyMap,
      ingredientsByRecipeId: emptyMap,
      foodsById: emptyMap,
    });
    expect(futureDay.status).toBe('future');

    const beforePlan = computeDaySummary({
      date: '2026-11-10',
      todayIso: '2026-11-27',
      planStartDate: '2026-11-23',
      plannedMeals: [],
      mealLogs: [],
      recipesById: emptyMap,
      ingredientsByRecipeId: emptyMap,
      foodsById: emptyMap,
    });
    expect(beforePlan.status).toBe('before_plan');

    const loggedNoPlan = computeDaySummary({
      date: '2026-11-27',
      todayIso: '2026-11-27',
      planStartDate: null,
      plannedMeals: [],
      mealLogs: [
        {
          id: 'l1',
          user_id: 'u1',
          log_date: '2026-11-27',
          logged_at: '2026-11-27T12:00:00Z',
          slot_type: 'pranzo',
          status: 'consumed',
          source_kind: 'eating_out',
          planned_meal_id: null,
          is_extra_portion: false,
          recipe_id: null,
          servings: 1,
          title_snapshot: 'Insalatona bar',
          kcal_snapshot: 520,
          protein_g_snapshot: 32,
          carbohydrate_g_snapshot: 40,
          fat_g_snapshot: 24,
          fibre_g_snapshot: 8,
          estimated_cost_eur_snapshot: 11,
          is_estimate: true,
          notes: null,
          client_mutation_id: null,
          revision: 1,
        },
      ],
      recipesById: emptyMap,
      ingredientsByRecipeId: emptyMap,
      foodsById: emptyMap,
    });
    expect(loggedNoPlan.status).toBe('logged_without_plan');
    expect(loggedNoPlan.logged?.kcal).toBe(520);
  });

  it('D01, D02, G01, P07: doppio tap idempotente, modifica porzione, acqua condivisa e isolamento utenti A/B', async () => {
    const repo = new LocalSandboxRepository();
    const userA = `test-user-a-${generateUuid()}`;
    const userB = `test-user-b-${generateUuid()}`;
    await clearUserLocalCache(userA);
    await clearUserLocalCache(userB);

    const pm = await repo.addPlannedMeal(userA, {
      plan_date: '2026-11-27',
      weekday_index: 4,
      day_context: 'Ufficio',
      slot_type: 'pranzo',
      slot_order: 2,
      scheduled_time: '13:15',
      recipe_id: null,
      servings: 1,
    });

    // D01: Doppio tap (anche con 2 mutationId diversi) sulla stessa occorrenza pianificata crea 1 solo log
    const first = await repo.logMeal(userA, generateUuid(), {
      log_date: '2026-11-27',
      slot_type: 'pranzo',
      status: 'consumed',
      source_kind: 'planned',
      planned_meal_id: pm.id,
      servings: 1,
      title_snapshot: 'Riso e pollo',
      kcal_snapshot: 600,
      protein_g_snapshot: 50,
      carbohydrate_g_snapshot: 70,
      fat_g_snapshot: 12,
      fibre_g_snapshot: 7,
      estimated_cost_eur_snapshot: 3,
      is_estimate: false,
    });
    expect(first.deduplicated).toBe(false);

    const doubleTap = await repo.logMeal(userA, generateUuid(), {
      log_date: '2026-11-27',
      slot_type: 'pranzo',
      status: 'consumed',
      source_kind: 'planned',
      planned_meal_id: pm.id,
      servings: 1,
      title_snapshot: 'Riso e pollo',
      kcal_snapshot: 600,
      protein_g_snapshot: 50,
      carbohydrate_g_snapshot: 70,
      fat_g_snapshot: 12,
      fibre_g_snapshot: 7,
      estimated_cost_eur_snapshot: 3,
      is_estimate: false,
    });
    expect(doubleTap.deduplicated).toBe(true);

    // D02: Modifica log da 1 a 1,5 porzioni aggiorna lo stesso log (nessun secondo log)
    await repo.updateMealLog(userA, first.mealLog.id, {
      servings: 1.5,
      kcal_snapshot: 900,
      source_kind: 'modified',
    });

    // G01: Acqua condivisa +250 ml
    await repo.recordWaterEvent(userA, generateUuid(), '2026-11-27', 250);
    await repo.recordWaterEvent(userA, generateUuid(), '2026-11-27', 250);

    const dsA = await repo.loadDataset(userA);
    expect(dsA.mealLogs).toHaveLength(1);
    expect(dsA.mealLogs[0].servings).toBe(1.5);
    expect(dsA.mealLogs[0].kcal_snapshot).toBe(900);
    expect(computeWaterTotalForDate(dsA.waterEvents, '2026-11-27')).toBe(500);

    // P07: Utente B non vede alcun dato di Utente A
    const dsB = await repo.loadDataset(userB);
    expect(dsB.plannedMeals).toHaveLength(0);
    expect(dsB.mealLogs).toHaveLength(0);
    expect(dsB.waterEvents).toHaveLength(0);

    // Pulizia cache locale al logout di A
    await clearUserLocalCache(userA);
    const dsAAfterWipe = await repo.loadDataset(userA);
    expect(dsAAfterWipe.mealLogs).toHaveLength(0);

    await clearUserLocalCache(userA);
    await clearUserLocalCache(userB);
  });

  it('Controllo coerenza target avvisa senza correggere silenziosamente', () => {
    const incoherent = checkTargetCoherence({
      kcal: 2500,
      protein_g: 100,
      carbohydrate_g: 100,
      fat_g: 50, // 400 + 400 + 450 = 1250 kcal
    });
    expect(incoherent.coherent).toBe(false);
    expect(incoherent.warning).toBeTruthy();

    const coherent = checkTargetCoherence({
      kcal: 2135,
      protein_g: 159,
      carbohydrate_g: 239,
      fat_g: 59, // ~2123 kcal
    });
    expect(coherent.coherent).toBe(true);
  });
});
