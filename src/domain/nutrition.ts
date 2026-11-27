import type {
  DayComplianceStatus,
  Food,
  MacroTotals,
  MealLog,
  NutritionTarget,
  PlannedMeal,
  Recipe,
  RecipeIngredient,
  Unit,
} from './types';

export function emptyMacros(): MacroTotals {
  return {
    kcal: 0,
    protein_g: 0,
    carbohydrate_g: 0,
    fat_g: 0,
    fibre_g: 0,
  };
}

export function addMacros(a: MacroTotals, b: MacroTotals): MacroTotals {
  return {
    kcal: a.kcal + b.kcal,
    protein_g: a.protein_g + b.protein_g,
    carbohydrate_g: a.carbohydrate_g + b.carbohydrate_g,
    fat_g: a.fat_g + b.fat_g,
    fibre_g: a.fibre_g + b.fibre_g,
  };
}

export function scaleMacros(m: MacroTotals, factor: number): MacroTotals {
  return {
    kcal: m.kcal * factor,
    protein_g: m.protein_g * factor,
    carbohydrate_g: m.carbohydrate_g * factor,
    fat_g: m.fat_g * factor,
    fibre_g: m.fibre_g * factor,
  };
}

export interface IngredientComputationResult {
  convertible: boolean;
  warning: string | null;
  normalizedQuantityInFoodUnit: number | null;
  macros: MacroTotals;
  estimatedCostEur: number | null;
}

/**
 * Converte la quantità di un ingrediente nell'unità base dell'alimento SENZA assumere 1 ml = 1 g (D10).
 */
export function convertQuantityToFoodUnit(
  food: Food,
  quantity: number,
  unit: Unit,
): { value: number | null; warning: string | null } {
  if (unit === food.unit) {
    return { value: quantity, warning: null };
  }
  if (unit === 'ml' && food.unit === 'g') {
    if (food.density_g_per_ml && food.density_g_per_ml > 0) {
      return { value: quantity * food.density_g_per_ml, warning: null };
    }
    return {
      value: null,
      warning: `Impossibile convertire ${quantity} ml in grammi per "${food.name}" senza densità dichiarata.`,
    };
  }
  if (unit === 'g' && food.unit === 'ml') {
    if (food.density_g_per_ml && food.density_g_per_ml > 0) {
      return { value: quantity / food.density_g_per_ml, warning: null };
    }
    return {
      value: null,
      warning: `Impossibile convertire ${quantity} g in ml per "${food.name}" senza densità dichiarata.`,
    };
  }
  if (unit === 'pz' && food.unit === 'g') {
    if (food.grams_per_piece && food.grams_per_piece > 0) {
      return { value: quantity * food.grams_per_piece, warning: null };
    }
    return {
      value: null,
      warning: `Impossibile convertire ${quantity} pz in grammi per "${food.name}" senza peso per pezzo.`,
    };
  }
  return {
    value: null,
    warning: `Unità incompatibile (${unit} verso ${food.unit}) per "${food.name}".`,
  };
}

/**
 * Calcolo deterministico a precisione completa per singolo ingrediente.
 * Non arrotonda nei passaggi intermedi; rispetta prezzo 0 € (gratuito) vs null (sconosciuto).
 */
export function computeIngredientTotals(
  food: Food,
  quantity: number,
  unit: Unit,
): IngredientComputationResult {
  const conv = convertQuantityToFoodUnit(food, quantity, unit);
  if (conv.value === null) {
    return {
      convertible: false,
      warning: conv.warning,
      normalizedQuantityInFoodUnit: null,
      macros: emptyMacros(),
      estimatedCostEur: null,
    };
  }

  const ratio = conv.value / 100;
  const macros: MacroTotals = {
    kcal: ratio * food.kcal_per_100,
    protein_g: ratio * food.protein_g_per_100,
    carbohydrate_g: ratio * food.carbohydrate_g_per_100,
    fat_g: ratio * food.fat_g_per_100,
    fibre_g: ratio * food.fibre_g_per_100,
  };

  let estimatedCostEur: number | null = null;
  if (
    food.package_price_eur !== null &&
    food.package_usable_quantity !== null &&
    food.package_usable_quantity > 0
  ) {
    estimatedCostEur = (conv.value * food.package_price_eur) / food.package_usable_quantity;
  }

  return {
    convertible: true,
    warning: null,
    normalizedQuantityInFoodUnit: conv.value,
    macros,
    estimatedCostEur,
  };
}

export interface RecipeComputedTotals extends MacroTotals {
  planned_cost_eur: number;
  has_unknown_price: boolean;
  unit_warnings: string[];
}

export function computeRecipeTotals(
  recipe: Recipe,
  ingredients: RecipeIngredient[],
  foodsById: ReadonlyMap<string, Food>,
  servingsMultiplier = 1,
): RecipeComputedTotals {
  if (recipe.is_manual_estimate) {
    const scale = servingsMultiplier / (recipe.servings > 0 ? recipe.servings : 1);
    return {
      kcal: (recipe.manual_kcal ?? 0) * scale,
      protein_g: (recipe.manual_protein_g ?? 0) * scale,
      carbohydrate_g: (recipe.manual_carbohydrate_g ?? 0) * scale,
      fat_g: (recipe.manual_fat_g ?? 0) * scale,
      fibre_g: (recipe.manual_fibre_g ?? 0) * scale,
      planned_cost_eur: (recipe.manual_estimated_cost_eur ?? 0) * scale,
      has_unknown_price: recipe.manual_estimated_cost_eur === null,
      unit_warnings: [],
    };
  }

  let totals = emptyMacros();
  let cost = 0;
  let hasUnknownPrice = false;
  const warnings: string[] = [];

  for (const ing of ingredients) {
    const food = foodsById.get(ing.food_id);
    if (!food) {
      warnings.push(`Alimento mancante per ingrediente (${ing.food_id}).`);
      continue;
    }
    const res = computeIngredientTotals(food, ing.quantity, ing.unit);
    if (res.warning) warnings.push(res.warning);
    if (!res.convertible) continue;
    totals = addMacros(totals, res.macros);
    if (res.estimatedCostEur === null) {
      hasUnknownPrice = true;
    } else {
      cost += res.estimatedCostEur;
    }
  }

  const scale = servingsMultiplier / (recipe.servings > 0 ? recipe.servings : 1);
  const scaled = scaleMacros(totals, scale);
  return {
    ...scaled,
    planned_cost_eur: cost * scale,
    has_unknown_price: hasUnknownPrice,
    unit_warnings: warnings,
  };
}

export function computeFoodPricePerKgOrL(food: Food): number | null {
  if (
    food.package_price_eur === null ||
    food.package_usable_quantity === null ||
    food.package_usable_quantity <= 0
  ) {
    return null;
  }
  if (food.unit !== 'g' && food.unit !== 'ml') return null;
  return (food.package_price_eur / food.package_usable_quantity) * 1000;
}

export interface ShoppingPreviewRow {
  food: Food;
  needed_qty: number;
  pantry_qty: number;
  to_buy_qty: number;
  package_usable_qty: number | null;
  package_price_eur: number | null;
  packages_to_buy: number;
  purchased_qty: number;
  checkout_estimate_eur: number | null;
  planned_portion_cost_eur: number | null;
}

export interface ShoppingPlanMetrics {
  rows: ShoppingPreviewRow[];
  /** 1. Valore teorico degli ingredienti nelle porzioni pianificate */
  planned_ingredient_portions_eur: number;
  /** 2. Previsione cassa in confezioni intere (fabbisogno - dispensa) */
  initial_checkout_eur: number;
  /** Stima separata pasti fuori casa / manuali (es. X1) */
  separate_restaurant_estimate_eur: number;
  /** Somma teorica piano (ingredienti + cena fuori stimata), mai da confondere con cassa o speso */
  plan_portions_plus_restaurant_eur: number;
  /** 3. Acquisti effettivi confermati (separati, 0 finché non registrati) */
  actual_purchases_eur: number;
  /** 4. Costo del consumato (calcolato solo dai meal_logs confermati) */
  consumed_meals_estimated_cost_eur: number;
}

/**
 * Calcola le 4 metriche di spesa rigorosamente separate:
 * costo piano ingredienti, previsione cassa confezioni, cena fuori stimata e speso reale.
 */
export function computeShoppingPlanMetrics(params: {
  plannedMeals: PlannedMeal[];
  recipesById: ReadonlyMap<string, Recipe>;
  ingredientsByRecipeId: ReadonlyMap<string, RecipeIngredient[]>;
  foodsById: ReadonlyMap<string, Food>;
  pantryByFoodId?: ReadonlyMap<string, number>;
  actualPurchasesEur?: number;
  consumedMealLogs?: MealLog[];
}): ShoppingPlanMetrics {
  const {
    plannedMeals,
    recipesById,
    ingredientsByRecipeId,
    foodsById,
    pantryByFoodId = new Map<string, number>(),
    actualPurchasesEur = 0,
    consumedMealLogs = [],
  } = params;

  const neededByFoodId = new Map<string, number>();
  let separateRestaurantEstimate = 0;

  for (const pm of plannedMeals) {
    if (pm.custom_ingredients_json && pm.custom_ingredients_json.length > 0) {
      for (const item of pm.custom_ingredients_json) {
        const food = foodsById.get(item.food_id);
        if (!food) continue;
        const conv = convertQuantityToFoodUnit(food, item.quantity * pm.servings, item.unit);
        if (conv.value !== null) {
          neededByFoodId.set(food.id, (neededByFoodId.get(food.id) ?? 0) + conv.value);
        }
      }
      continue;
    }

    if (!pm.recipe_id) continue;
    const recipe = recipesById.get(pm.recipe_id);
    if (!recipe) continue;

    if (recipe.is_manual_estimate) {
      const scale = pm.servings / (recipe.servings > 0 ? recipe.servings : 1);
      separateRestaurantEstimate += (recipe.manual_estimated_cost_eur ?? 0) * scale;
      continue;
    }

    const ings = ingredientsByRecipeId.get(recipe.id) ?? [];
    const scale = pm.servings / (recipe.servings > 0 ? recipe.servings : 1);
    for (const ing of ings) {
      const food = foodsById.get(ing.food_id);
      if (!food) continue;
      const conv = convertQuantityToFoodUnit(food, ing.quantity * scale, ing.unit);
      if (conv.value !== null) {
        neededByFoodId.set(food.id, (neededByFoodId.get(food.id) ?? 0) + conv.value);
      }
    }
  }

  const rows: ShoppingPreviewRow[] = [];
  let plannedIngredientPortions = 0;
  let initialCheckout = 0;

  for (const food of foodsById.values()) {
    const neededQty = neededByFoodId.get(food.id) ?? 0;
    const pantryQty = Math.max(0, pantryByFoodId.get(food.id) ?? 0);
    const toBuyQty = Math.max(neededQty - pantryQty, 0);
    const usable = food.package_usable_quantity;
    const price = food.package_price_eur;

    const packagesToBuy =
      toBuyQty > 0 && usable !== null && usable > 0 ? Math.ceil(toBuyQty / usable) : 0;
    const purchasedQty = usable !== null && usable > 0 ? packagesToBuy * usable : toBuyQty;

    const checkoutEstimate =
      price !== null && usable !== null && usable > 0 ? packagesToBuy * price : null;
    const portionCost =
      price !== null && usable !== null && usable > 0 ? (neededQty / usable) * price : null;

    if (portionCost !== null) plannedIngredientPortions += portionCost;
    if (checkoutEstimate !== null) initialCheckout += checkoutEstimate;

    rows.push({
      food,
      needed_qty: neededQty,
      pantry_qty: pantryQty,
      to_buy_qty: toBuyQty,
      package_usable_qty: usable,
      package_price_eur: price,
      packages_to_buy: packagesToBuy,
      purchased_qty: purchasedQty,
      checkout_estimate_eur: checkoutEstimate,
      planned_portion_cost_eur: portionCost,
    });
  }

  const consumedCost = consumedMealLogs
    .filter((log) => log.status === 'consumed')
    .reduce((acc, log) => acc + (log.estimated_cost_eur_snapshot ?? 0), 0);

  return {
    rows,
    planned_ingredient_portions_eur: plannedIngredientPortions,
    initial_checkout_eur: initialCheckout,
    separate_restaurant_estimate_eur: separateRestaurantEstimate,
    plan_portions_plus_restaurant_eur: plannedIngredientPortions + separateRestaurantEstimate,
    actual_purchases_eur: actualPurchasesEur,
    consumed_meals_estimated_cost_eur: consumedCost,
  };
}

export interface DayNutritionSummary {
  date: string;
  planned: MacroTotals | null;
  planned_cost_eur: number;
  /** null significa "Non registrato", MAI zero calorie! */
  logged: MacroTotals | null;
  logged_cost_eur: number;
  plannedCount: number;
  consumedCount: number;
  skippedCount: number;
  hasEatingOut: boolean;
  status: DayComplianceStatus;
}

export function computeDaySummary(params: {
  date: string;
  todayIso: string;
  planStartDate: string | null;
  plannedMeals: PlannedMeal[];
  mealLogs: MealLog[];
  recipesById: ReadonlyMap<string, Recipe>;
  ingredientsByRecipeId: ReadonlyMap<string, RecipeIngredient[]>;
  foodsById: ReadonlyMap<string, Food>;
}): DayNutritionSummary {
  const {
    date,
    todayIso,
    planStartDate,
    plannedMeals,
    mealLogs,
    recipesById,
    ingredientsByRecipeId,
    foodsById,
  } = params;

  let plannedTotals: MacroTotals | null = null;
  let plannedCost = 0;

  if (plannedMeals.length > 0) {
    plannedTotals = emptyMacros();
    for (const pm of plannedMeals) {
      if (pm.custom_ingredients_json && pm.custom_ingredients_json.length > 0) {
        for (const item of pm.custom_ingredients_json) {
          const food = foodsById.get(item.food_id);
          if (!food) continue;
          const res = computeIngredientTotals(food, item.quantity * pm.servings, item.unit);
          if (res.convertible) {
            plannedTotals = addMacros(plannedTotals, res.macros);
            plannedCost += res.estimatedCostEur ?? 0;
          }
        }
      } else if (pm.recipe_id) {
        const recipe = recipesById.get(pm.recipe_id);
        if (recipe) {
          const rt = computeRecipeTotals(
            recipe,
            ingredientsByRecipeId.get(recipe.id) ?? [],
            foodsById,
            pm.servings,
          );
          plannedTotals = addMacros(plannedTotals, rt);
          plannedCost += rt.planned_cost_eur;
        }
      }
    }
  }

  const consumedLogs = mealLogs.filter((l) => l.status === 'consumed');
  const skippedLogs = mealLogs.filter((l) => l.status === 'skipped');
  const hasEatingOut = consumedLogs.some((l) => l.source_kind === 'eating_out' || l.is_estimate);

  let loggedTotals: MacroTotals | null = null;
  let loggedCost = 0;
  if (consumedLogs.length > 0) {
    loggedTotals = emptyMacros();
    for (const log of consumedLogs) {
      loggedTotals = addMacros(loggedTotals, {
        kcal: log.kcal_snapshot ?? 0,
        protein_g: log.protein_g_snapshot ?? 0,
        carbohydrate_g: log.carbohydrate_g_snapshot ?? 0,
        fat_g: log.fat_g_snapshot ?? 0,
        fibre_g: log.fibre_g_snapshot ?? 0,
      });
      loggedCost += log.estimated_cost_eur_snapshot ?? 0;
    }
  }

  // Stato giorno rigoroso (D03, D04, D14): mai trattare futuro / pre-piano / non registrato come "saltato"
  let status: DayComplianceStatus;
  if (consumedLogs.length === 0 && skippedLogs.length === 0) {
    if (date > todayIso) {
      status = 'future';
    } else if (planStartDate && date < planStartDate && plannedMeals.length === 0) {
      status = 'before_plan';
    } else {
      status = 'not_logged';
    }
  } else if (consumedLogs.length === 0 && skippedLogs.length > 0) {
    status = 'skipped';
  } else if (plannedMeals.length === 0) {
    status = 'logged_without_plan';
  } else {
    // Controlla quanti slot pianificati risultano coperti (confermati o saltati esplicitamente)
    const coveredPlannedIds = new Set(
      mealLogs.map((l) => l.planned_meal_id).filter((id): id is string => Boolean(id)),
    );
    const coveredSlots = new Set(mealLogs.map((l) => l.slot_type));
    const allCovered = plannedMeals.every(
      (pm) => coveredPlannedIds.has(pm.id) || coveredSlots.has(pm.slot_type),
    );
    status = allCovered ? 'complete' : 'partial';
  }

  return {
    date,
    planned: plannedTotals,
    planned_cost_eur: plannedCost,
    logged: loggedTotals,
    logged_cost_eur: loggedCost,
    plannedCount: plannedMeals.length,
    consumedCount: consumedLogs.length,
    skippedCount: skippedLogs.length,
    hasEatingOut,
    status,
  };
}

export interface TargetCoherenceCheck {
  coherent: boolean;
  estimatedMacroKcal: number | null;
  differenceKcal: number | null;
  warning: string | null;
}

/**
 * Verifica coerenza dei target manuali senza mai correggere silenziosamente i valori dell'utente.
 * 4P + 4C + 9G è un controllo orientativo (fibre e arrotondamenti creano piccole differenze normali).
 */
export function checkTargetCoherence(target: Pick<NutritionTarget, 'kcal' | 'protein_g' | 'carbohydrate_g' | 'fat_g'>): TargetCoherenceCheck {
  if (
    target.kcal === null ||
    target.protein_g === null ||
    target.carbohydrate_g === null ||
    target.fat_g === null
  ) {
    return { coherent: true, estimatedMacroKcal: null, differenceKcal: null, warning: null };
  }
  const macroKcal = target.protein_g * 4 + target.carbohydrate_g * 4 + target.fat_g * 9;
  const diff = target.kcal - macroKcal;
  const absDiff = Math.abs(diff);
  const threshold = Math.max(120, target.kcal * 0.1);
  if (absDiff > threshold) {
    return {
      coherent: false,
      estimatedMacroKcal: macroKcal,
      differenceKcal: diff,
      warning: `I macro inseriti (4P + 4C + 9G ≈ ${Math.round(macroKcal)} kcal) differiscono di ${Math.round(absDiff)} kcal rispetto all'obiettivo calorico (${Math.round(target.kcal)} kcal). Puoi modificarli o conservarli così se derivano da un piano specifico.`,
    };
  }
  return { coherent: true, estimatedMacroKcal: macroKcal, differenceKcal: diff, warning: null };
}

export function computeWaterTotalForDate(events: WaterEvent[], isoDate: string): number {
  const total = events
    .filter((e) => e.event_date === isoDate)
    .reduce((acc, e) => acc + e.amount_ml, 0);
  return Math.max(0, total);
}

import type { WaterEvent } from './types';
