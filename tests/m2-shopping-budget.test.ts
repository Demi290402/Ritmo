import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { LocalSandboxRepository } from '../src/data/localSandboxRepository';
import { computeShoppingPlanMetrics } from '../src/domain/nutrition';
import {
  computeActualSpending,
  computeConsumedCostSummary,
  computeMonthlyBudgetStatus,
  computeMonthlySpendingSeries,
  computePantryBalances,
  computeStorePriceComparisons,
  pantryAvailableMap,
} from '../src/domain/shopping';
import { clearUserLocalCache, generateUuid } from '../src/offline/idbStore';

describe('M2 — Dispensa, acquisti reali, prezzi, budget, negozi e mesi (D05–D16)', () => {
  it('D06 & D16: acquisto storico resta a 3,50 € se cambia il catalogo; modifica/elimina stornano dispensa senza riscrivere altri acquisti', async () => {
    const repo = new LocalSandboxRepository();
    const userId = `m2-d06-${generateUuid()}`;
    await clearUserLocalCache(userId);

    // Alimento base: confezione 500 g a 2,00 €
    const avena = await repo.upsertFood(userId, {
      name: 'Fiocchi di avena',
      unit: 'g',
      kcal_per_100: 370,
      protein_g_per_100: 13,
      carbohydrate_g_per_100: 60,
      fat_g_per_100: 7,
      fibre_g_per_100: 10,
      package_price_eur: 2.0,
      package_usable_quantity: 500,
      category: 'Cereali',
    });

    // D06: Acquista 2 confezioni (1.000 g) a 3,50 € reali
    const p1Mut = generateUuid();
    const p1 = await repo.recordPurchase(userId, p1Mut, {
      purchase_date: '2026-11-20',
      store_name: 'Carrefour',
      purchase_kind: 'grocery',
      total_eur: 3.5,
      items: [
        {
          food_id: avena.id,
          food_name_snapshot: avena.name,
          item_category: 'planned',
          quantity: 1000,
          unit: 'g',
          package_count: 2,
          package_size: 500,
          unit_price_eur: 1.75,
          line_total_eur: 3.5,
        },
      ],
    });
    expect(p1.deduplicated).toBe(false);

    // Retry idempotente con stesso mutationId -> nessun doppio acquisto
    const p1Retry = await repo.recordPurchase(userId, p1Mut, {
      purchase_date: '2026-11-20',
      store_name: 'Carrefour',
      purchase_kind: 'grocery',
      total_eur: 3.5,
      items: [],
    });
    expect(p1Retry.deduplicated).toBe(true);

    // Cambia il prezzo di riferimento del catalogo a 2,20 €
    await repo.upsertFood(userId, {
      id: avena.id,
      name: avena.name,
      unit: avena.unit,
      kcal_per_100: avena.kcal_per_100,
      protein_g_per_100: avena.protein_g_per_100,
      carbohydrate_g_per_100: avena.carbohydrate_g_per_100,
      fat_g_per_100: avena.fat_g_per_100,
      fibre_g_per_100: avena.fibre_g_per_100,
      package_price_eur: 2.2,
      package_usable_quantity: 500,
      category: 'Cereali',
    });

    // Secondo acquisto a prezzo diverso
    const p2 = await repo.recordPurchase(userId, generateUuid(), {
      purchase_date: '2026-11-25',
      store_name: 'Lidl',
      purchase_kind: 'grocery',
      total_eur: 2.1,
      items: [
        {
          food_id: avena.id,
          food_name_snapshot: avena.name,
          item_category: 'planned',
          quantity: 500,
          unit: 'g',
          package_count: 1,
          package_size: 500,
          unit_price_eur: 2.1,
          line_total_eur: 2.1,
        },
      ],
    });

    let ds = await repo.loadDataset(userId);
    const storedP1 = ds.purchases.find((p) => p.id === p1.purchase.id)!;
    const storedFood = ds.foods.find((f) => f.id === avena.id)!;
    expect(storedP1.total_eur).toBe(3.5); // Storico immutato!
    expect(storedFood.package_price_eur).toBe(2.2); // Solo riferimento futuro aggiornato

    let balances = computePantryBalances(
      ds.pantryMovements,
      new Map(ds.foods.map((f) => [f.id, f])),
    );
    expect(balances.get(avena.id)?.availableQuantity).toBe(1500);

    // D16: Elimina il secondo acquisto (p2) -> dispensa torna esattamente a 1.000 g, p1 resta 3,50 €!
    await repo.deletePurchase(userId, p2.purchase.id);
    ds = await repo.loadDataset(userId);
    expect(ds.purchases).toHaveLength(1);
    expect(ds.purchases[0].total_eur).toBe(3.5);

    balances = computePantryBalances(
      ds.pantryMovements,
      new Map(ds.foods.map((f) => [f.id, f])),
    );
    expect(balances.get(avena.id)?.availableQuantity).toBe(1000);
    // Verifica movimento di storno tracciato presente nel ledger
    expect(ds.pantryMovements.some((m) => m.reason === 'purchase_reversal')).toBe(true);

    // Modifica manuale dispensa ricalcola previsione senza creare scontrini
    await repo.adjustPantryStock(userId, generateUuid(), {
      food_id: avena.id,
      movement_date: '2026-11-26',
      delta_quantity: -250,
      unit: 'g',
      reason: 'manual_adjustment',
    });
    ds = await repo.loadDataset(userId);
    expect(ds.purchases).toHaveLength(1); // Nessuno scontrino creato!
    balances = computePantryBalances(
      ds.pantryMovements,
      new Map(ds.foods.map((f) => [f.id, f])),
    );
    expect(pantryAvailableMap(balances).get(avena.id)).toBe(750);

    await clearUserLocalCache(userId);
  });

  it('D07: extra 2,30 € + sostituto 7,90 € sommano +10,20 € allo speso senza cambiare automaticamente il piano', async () => {
    const repo = new LocalSandboxRepository();
    const userId = `m2-d07-${generateUuid()}`;
    await clearUserLocalCache(userId);

    const pollo = await repo.upsertFood(userId, {
      name: 'Petto di pollo',
      unit: 'g',
      kcal_per_100: 100,
      protein_g_per_100: 23,
      carbohydrate_g_per_100: 0,
      fat_g_per_100: 1,
      fibre_g_per_100: 0,
      package_price_eur: 6.2,
      package_usable_quantity: 500,
      category: 'Carne e pesce',
    });
    const tacchino = await repo.upsertFood(userId, {
      name: 'Petto di tacchino',
      unit: 'g',
      kcal_per_100: 107,
      protein_g_per_100: 24,
      carbohydrate_g_per_100: 0,
      fat_g_per_100: 1.2,
      fibre_g_per_100: 0,
      package_price_eur: 7.9,
      package_usable_quantity: 500,
      category: 'Carne e pesce',
    });

    const { recipe } = await repo.upsertRecipe(userId, {
      name: 'Pollo semplice',
      category: 'Pasto principale',
      servings: 1,
      is_manual_estimate: false,
      manual_kcal: null,
      manual_protein_g: null,
      manual_carbohydrate_g: null,
      manual_fat_g: null,
      manual_fibre_g: null,
      manual_estimated_cost_eur: null,
      prep_minutes: 15,
      logistics_label: 'A casa',
      requires_fridge: false,
      requires_microwave: false,
      preparation_notes: null,
      ingredients: [{ food_id: pollo.id, quantity: 180, unit: 'g', prep_state: 'crudo', sort_order: 0 }],
    });

    await repo.addPlannedMeal(userId, {
      plan_date: '2026-11-30',
      weekday_index: 0,
      day_context: 'Casa',
      slot_type: 'pranzo',
      slot_order: 2,
      scheduled_time: '13:00',
      recipe_id: recipe.id,
      servings: 1,
    });

    // Extra 2,30 € (anche alimento non presente in catalogo)
    await repo.recordPurchase(userId, generateUuid(), {
      purchase_date: '2026-11-27',
      store_name: 'Esselunga',
      purchase_kind: 'grocery',
      total_eur: 2.3,
      items: [
        {
          food_id: null,
          food_name_snapshot: 'Caffè macinato extra',
          item_category: 'extra',
          quantity: 250,
          unit: 'g',
          line_total_eur: 2.3,
        },
      ],
    });

    // Sostituto 7,90 € (tacchino al posto del pollo)
    await repo.recordPurchase(userId, generateUuid(), {
      purchase_date: '2026-11-27',
      store_name: 'Esselunga',
      purchase_kind: 'grocery',
      total_eur: 7.9,
      items: [
        {
          food_id: tacchino.id,
          food_name_snapshot: tacchino.name,
          item_category: 'substitute',
          substituted_food_id: pollo.id,
          quantity: 500,
          unit: 'g',
          line_total_eur: 7.9,
        },
      ],
    });

    let ds = await repo.loadDataset(userId);
    const spending = computeActualSpending({
      purchases: ds.purchases,
      purchaseItems: ds.purchaseItems,
      startDate: '2026-11-01',
      endDate: '2026-11-30',
    });
    expect(spending.groceryNetEur).toBeCloseTo(10.2, 4);
    expect(spending.extraAndSubstituteEur).toBeCloseTo(10.2, 4);
    // Il piano NON è stato cambiato automaticamente!
    expect(ds.plannedMeals[0].custom_ingredients_json).toBeNull();

    // Solo su scelta esplicita dell'utente applica il sostituto alle occorrenze future
    const applied = await repo.applySubstituteToFutureMeals(
      userId,
      '2026-11-27',
      pollo.id,
      tacchino.id,
    );
    expect(applied.updatedMealsCount).toBe(1);
    ds = await repo.loadDataset(userId);
    expect(ds.plannedMeals[0].custom_ingredients_json?.[0].food_id).toBe(tacchino.id);

    await clearUserLocalCache(userId);
  });

  it('D08 & D09: confronto negozi normalizza 500 g a 3 € (6 €/kg) vs 1 kg a 5 € (5 €/kg) e rispetta 0 € gratis vs non attribuito', async () => {
    const repo = new LocalSandboxRepository();
    const userId = `m2-d08-${generateUuid()}`;
    await clearUserLocalCache(userId);

    const yogurt = await repo.upsertFood(userId, {
      name: 'Yogurt greco 0%',
      unit: 'g',
      kcal_per_100: 51,
      protein_g_per_100: 9,
      carbohydrate_g_per_100: 4,
      fat_g_per_100: 0,
      fibre_g_per_100: 0,
      package_price_eur: 4.89,
      package_usable_quantity: 1000,
      category: 'Latticini',
    });

    await repo.recordPurchase(userId, generateUuid(), {
      purchase_date: '2026-11-10',
      store_name: 'Negozio A',
      purchase_kind: 'grocery',
      total_eur: 3,
      items: [
        {
          food_id: yogurt.id,
          food_name_snapshot: yogurt.name,
          item_category: 'planned',
          quantity: 500,
          unit: 'g',
          line_total_eur: 3,
        },
      ],
    });

    await repo.recordPurchase(userId, generateUuid(), {
      purchase_date: '2026-11-18',
      store_name: 'Negozio B',
      purchase_kind: 'grocery',
      total_eur: 5,
      items: [
        {
          food_id: yogurt.id,
          food_name_snapshot: yogurt.name,
          item_category: 'planned',
          quantity: 1000,
          unit: 'g',
          line_total_eur: 5,
          is_promo: true,
        },
      ],
    });

    // D09: riga gratuita 0 € (valida) e riga unattributed (esclusa dal confronto prodotto)
    await repo.recordPurchase(userId, generateUuid(), {
      purchase_date: '2026-11-20',
      store_name: 'Mercato',
      purchase_kind: 'grocery',
      total_eur: 0,
      items: [
        {
          food_id: null,
          food_name_snapshot: 'Limoni omaggio',
          item_category: 'extra',
          quantity: 500,
          unit: 'g',
          line_total_eur: 0,
        },
      ],
    });
    await repo.recordPurchase(userId, generateUuid(), {
      purchase_date: '2026-11-21',
      store_name: 'Minimarket',
      purchase_kind: 'grocery',
      total_eur: 14.5,
      items: [
        {
          food_id: null,
          food_name_snapshot: 'Solo totale scontrino',
          item_category: 'unattributed',
          quantity: null,
          unit: null,
          line_total_eur: 14.5,
        },
      ],
    });

    const ds = await repo.loadDataset(userId);
    const comps = computeStorePriceComparisons(
      ds.purchases,
      ds.purchaseItems,
      new Map(ds.foods.map((f) => [f.id, f])),
    );

    const yogComp = comps.find((c) => c.foodId === yogurt.id)!;
    expect(yogComp.sampleCount).toBe(2);
    expect(yogComp.normalizedUnitLabel).toBe('€/kg');
    expect(yogComp.observations[0].storeName).toBe('Negozio B');
    expect(yogComp.observations[0].normalizedPriceEur).toBeCloseTo(5, 4);
    expect(yogComp.observations[1].storeName).toBe('Negozio A');
    expect(yogComp.observations[1].normalizedPriceEur).toBeCloseTo(6, 4);

    // Gratis 0 € presente e marcato isFree; unattributed assente dal confronto
    const freeComp = comps.find((c) => c.foodName === 'Limoni omaggio')!;
    expect(freeComp.observations[0].isFree).toBe(true);
    expect(freeComp.bestPriceEur).toBe(0);
    expect(comps.some((c) => c.foodName === 'Solo totale scontrino')).toBe(false);

    // Valorizzazione del consumato usa media ponderata reale dello yogurt (8 € / 1500 g)
    const balances = computePantryBalances(
      ds.pantryMovements,
      new Map(ds.foods.map((f) => [f.id, f])),
    );
    const consumedSummary = computeConsumedCostSummary(
      [
        {
          id: 'log1',
          user_id: userId,
          log_date: '2026-11-22',
          logged_at: '2026-11-22T10:00:00Z',
          slot_type: 'merenda',
          status: 'consumed',
          source_kind: 'single_food',
          planned_meal_id: null,
          is_extra_portion: false,
          recipe_id: null,
          servings: 1,
          title_snapshot: 'Yogurt 300 g',
          kcal_snapshot: 153,
          protein_g_snapshot: 27,
          carbohydrate_g_snapshot: 12,
          fat_g_snapshot: 0,
          fibre_g_snapshot: 0,
          estimated_cost_eur_snapshot: 1.467,
          is_estimate: false,
          notes: null,
          client_mutation_id: null,
          revision: 1,
          items: [
            {
              id: 'li1',
              user_id: userId,
              meal_log_id: 'log1',
              food_id: yogurt.id,
              food_name_snapshot: yogurt.name,
              quantity: 300,
              unit: 'g',
              kcal_snapshot: 153,
              protein_g_snapshot: 27,
              carbohydrate_g_snapshot: 12,
              fat_g_snapshot: 0,
              fibre_g_snapshot: 0,
              estimated_cost_eur_snapshot: 1.467,
            },
          ],
        },
      ],
      balances,
      new Map(ds.foods.map((f) => [f.id, f])),
    );
    // 300 g * (8 € / 1500 g) = 1,60 € esatti (prezzo medio ponderato reale, non 1,467 € del catalogo!)
    expect(consumedSummary.totalEur).toBeCloseTo(1.6, 4);
    expect(consumedSummary.valuedByPantryCount).toBe(1);

    await clearUserLocalCache(userId);
  });

  it('D11, D12, D13: budget superato di 10,88 €, budget assente/zero senza divisione per zero, e passaggio fine anno', async () => {
    const repo = new LocalSandboxRepository();
    const userId = `m2-d11-${generateUuid()}`;
    await clearUserLocalCache(userId);

    // D12: budget assente -> nessuna divisione per zero
    let ds = await repo.loadDataset(userId);
    const noBudget = computeMonthlyBudgetStatus({
      monthKey: '2026-12',
      budget: null,
      purchases: ds.purchases,
      purchaseItems: ds.purchaseItems,
    });
    expect(noBudget.status).toBe('no_limit');
    expect(noBudget.percentUsed).toBeNull();

    // Budget = 0 -> nessuna divisione per zero
    const zeroBudget = await repo.saveMonthlyBudget(userId, {
      month_key: '2026-12',
      limit_eur: 0,
      warning_threshold_pct: 80,
      include_restaurant_in_total: false,
    });
    const zeroStatus = computeMonthlyBudgetStatus({
      monthKey: '2026-12',
      budget: zeroBudget,
      purchases: [],
      purchaseItems: [],
    });
    expect(zeroStatus.status).toBe('no_limit');
    expect(zeroStatus.percentUsed).toBeNull();

    // D11: budget 40 €, acquisti 50,88 € -> superamento 10,88 €
    const decBudget = await repo.saveMonthlyBudget(userId, {
      month_key: '2026-12',
      limit_eur: 40,
      warning_threshold_pct: 80,
      include_restaurant_in_total: false,
    });
    await repo.recordPurchase(userId, generateUuid(), {
      purchase_date: '2026-12-31',
      store_name: 'Coop',
      purchase_kind: 'grocery',
      total_eur: 50.88,
      items: [
        {
          food_id: null,
          food_name_snapshot: 'Spesa fine anno',
          item_category: 'planned',
          quantity: null,
          unit: null,
          line_total_eur: 50.88,
        },
      ],
    });
    // D13: acquisto il 1° gennaio 2027 finisce in 2027-01 (non 2026-12!)
    await repo.recordPurchase(userId, generateUuid(), {
      purchase_date: '2027-01-01',
      store_name: 'Coop',
      purchase_kind: 'grocery',
      total_eur: 12.0,
      items: [
        {
          food_id: null,
          food_name_snapshot: 'Spesa Capodanno',
          item_category: 'extra',
          quantity: null,
          unit: null,
          line_total_eur: 12.0,
        },
      ],
    });
    // Ristorazione separata a dicembre: non deve sommarsi al budget supermercato finché includeRestaurant=false
    await repo.recordPurchase(userId, generateUuid(), {
      purchase_date: '2026-12-28',
      store_name: 'Trattoria',
      purchase_kind: 'restaurant',
      total_eur: 28.0,
      items: [
        {
          food_id: null,
          food_name_snapshot: 'Cena fuori',
          item_category: 'extra',
          quantity: null,
          unit: null,
          line_total_eur: 28.0,
        },
      ],
    });

    ds = await repo.loadDataset(userId);
    const decStatus = computeMonthlyBudgetStatus({
      monthKey: '2026-12',
      budget: decBudget,
      purchases: ds.purchases,
      purchaseItems: ds.purchaseItems,
    });
    expect(decStatus.status).toBe('exceeded');
    expect(decStatus.spentEur).toBeCloseTo(50.88, 2);
    expect(decStatus.overshootEur).toBeCloseTo(10.88, 2);
    expect(decStatus.restaurantSeparateEur).toBeCloseTo(28.0, 2);

    // Serie mesi a cavallo d'anno: distingue mesi senza dati da mesi con dati reali
    const series = computeMonthlySpendingSeries({
      purchases: ds.purchases,
      purchaseItems: ds.purchaseItems,
      endMonthKey: '2027-01',
      monthsCount: 4,
      includeRestaurant: false,
    });
    expect(series.map((s) => s.monthKey)).toEqual(['2026-10', '2026-11', '2026-12', '2027-01']);
    expect(series[0].hasData).toBe(false);
    expect(series[1].hasData).toBe(false);
    expect(series[2].hasData).toBe(true);
    expect(series[2].groceryNetEur).toBeCloseTo(50.88, 2);
    expect(series[3].hasData).toBe(true);
    expect(series[3].groceryNetEur).toBeCloseTo(12.0, 2);

    // Verifica che la spesa futura prevista resti separata dallo speso reale
    const planMetrics = computeShoppingPlanMetrics({
      plannedMeals: [],
      recipesById: new Map(),
      ingredientsByRecipeId: new Map(),
      foodsById: new Map(),
      actualPurchasesEur: decStatus.spentEur,
    });
    expect(planMetrics.actual_purchases_eur).toBeCloseTo(50.88, 2);
    expect(planMetrics.initial_checkout_eur).toBe(0);

    await clearUserLocalCache(userId);
  });
});
