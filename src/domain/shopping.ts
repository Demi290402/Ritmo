import { getMonthKey, shiftMonthKey } from './dates';
import { convertQuantityToFoodUnit } from './nutrition';
import type {
  Food,
  MealLog,
  MonthlyBudget,
  PantryMovement,
  Purchase,
  PurchaseItem,
  Unit,
} from './types';

export interface PantryFoodBalance {
  foodId: string;
  /** Quantità netta grezza dai movimenti */
  rawQuantity: number;
  /** Quantità riservabile per la lista spesa (>= 0) */
  availableQuantity: number;
  /** Costo unitario medio ponderato dai lotti di acquisto reali (€/g, €/ml o €/pz), null se nessun acquisto reale */
  weightedUnitCostEur: number | null;
  purchaseLotsCount: number;
}

/**
 * Calcola le scorte dispensa e il costo medio ponderato reale dai movimenti tracciati (D05, D06, D16).
 * Non riscrive mai gli acquisti storici quando cambia il catalogo.
 */
export function computePantryBalances(
  movements: PantryMovement[],
  foodsById: ReadonlyMap<string, Food>,
): Map<string, PantryFoodBalance> {
  const qtySum = new Map<string, number>();
  const weightedCostNum = new Map<string, number>();
  const weightedCostDen = new Map<string, number>();
  const lotsCount = new Map<string, number>();

  for (const m of movements) {
    const food = foodsById.get(m.food_id);
    let deltaInBase = m.delta_quantity;
    if (food && m.unit !== food.unit) {
      const conv = convertQuantityToFoodUnit(food, Math.abs(m.delta_quantity), m.unit);
      if (conv.value === null) continue;
      deltaInBase = m.delta_quantity < 0 ? -conv.value : conv.value;
    }
    qtySum.set(m.food_id, (qtySum.get(m.food_id) ?? 0) + deltaInBase);

    if (m.reason === 'purchase' && deltaInBase > 0 && m.unit_cost_eur !== null && m.unit_cost_eur >= 0) {
      // unit_cost_eur è per l'unità del movimento; se convertito aggiustiamo il totale del lotto
      const lotTotalEur = Math.abs(m.delta_quantity) * m.unit_cost_eur;
      weightedCostNum.set(m.food_id, (weightedCostNum.get(m.food_id) ?? 0) + lotTotalEur);
      weightedCostDen.set(m.food_id, (weightedCostDen.get(m.food_id) ?? 0) + deltaInBase);
      lotsCount.set(m.food_id, (lotsCount.get(m.food_id) ?? 0) + 1);
    } else if (
      m.reason === 'purchase_reversal' &&
      deltaInBase < 0 &&
      m.unit_cost_eur !== null &&
      m.unit_cost_eur >= 0
    ) {
      const lotTotalEur = Math.abs(m.delta_quantity) * m.unit_cost_eur;
      weightedCostNum.set(
        m.food_id,
        Math.max(0, (weightedCostNum.get(m.food_id) ?? 0) - lotTotalEur),
      );
      weightedCostDen.set(
        m.food_id,
        Math.max(0, (weightedCostDen.get(m.food_id) ?? 0) - Math.abs(deltaInBase)),
      );
      lotsCount.set(m.food_id, Math.max(0, (lotsCount.get(m.food_id) ?? 0) - 1));
    }
  }

  const result = new Map<string, PantryFoodBalance>();
  const allIds = new Set([...foodsById.keys(), ...qtySum.keys()]);
  for (const id of allIds) {
    const raw = qtySum.get(id) ?? 0;
    const den = weightedCostDen.get(id) ?? 0;
    const num = weightedCostNum.get(id) ?? 0;
    result.set(id, {
      foodId: id,
      rawQuantity: raw,
      availableQuantity: Math.max(0, raw),
      weightedUnitCostEur: den > 0 ? num / den : null,
      purchaseLotsCount: lotsCount.get(id) ?? 0,
    });
  }
  return result;
}

export function pantryAvailableMap(
  balances: ReadonlyMap<string, PantryFoodBalance>,
): Map<string, number> {
  const m = new Map<string, number>();
  for (const [id, b] of balances.entries()) {
    if (b.availableQuantity > 0) m.set(id, b.availableQuantity);
  }
  return m;
}

export interface ActualSpendingBreakdown {
  /** Totale supermercato (al netto dei resi/rettifiche supermercato) */
  groceryNetEur: number;
  plannedPurchasedEur: number;
  extraAndSubstituteEur: number;
  unattributedEur: number;
  /** Sottototale ristorazione separato (mai sommato di default né contato due volte) */
  restaurantEur: number;
  refundsEur: number;
  /** Totale applicato al budget secondo l'opzione esplicita includeRestaurant */
  effectiveTotalEur: number;
  purchaseCount: number;
}

/**
 * Aggrega gli acquisti reali confermati in un intervallo di date [startDate, endDate] (inclusivo).
 * Separa sempre supermercato (previsti vs extra/sostituti), ristorazione e resi (D06, D07, D13).
 */
export function computeActualSpending(params: {
  purchases: Purchase[];
  purchaseItems: PurchaseItem[];
  startDate: string;
  endDate: string;
  includeRestaurant?: boolean;
}): ActualSpendingBreakdown {
  const { purchases, purchaseItems, startDate, endDate, includeRestaurant = false } = params;
  const inRange = purchases.filter(
    (p) => p.purchase_date >= startDate && p.purchase_date <= endDate,
  );
  const itemsByPurchase = new Map<string, PurchaseItem[]>();
  for (const item of purchaseItems) {
    const list = itemsByPurchase.get(item.purchase_id) ?? [];
    list.push(item);
    itemsByPurchase.set(item.purchase_id, list);
  }

  let groceryNet = 0;
  let plannedPurchased = 0;
  let extraAndSubstitute = 0;
  let unattributed = 0;
  let restaurant = 0;
  let refunds = 0;

  for (const p of inRange) {
    if (p.purchase_kind === 'restaurant') {
      restaurant += p.total_eur;
      continue;
    }
    if (p.purchase_kind === 'refund' || p.purchase_kind === 'adjustment') {
      const signed = p.purchase_kind === 'refund' && p.total_eur > 0 ? -p.total_eur : p.total_eur;
      refunds += signed;
      groceryNet += signed;
      continue;
    }

    // grocery
    groceryNet += p.total_eur;
    const pItems = itemsByPurchase.get(p.id) ?? [];
    if (pItems.length === 0) {
      unattributed += p.total_eur;
    } else {
      for (const it of pItems) {
        if (it.item_category === 'planned') plannedPurchased += it.line_total_eur;
        else if (it.item_category === 'extra' || it.item_category === 'substitute') {
          extraAndSubstitute += it.line_total_eur;
        } else {
          unattributed += it.line_total_eur;
        }
      }
    }
  }

  return {
    groceryNetEur: groceryNet,
    plannedPurchasedEur: plannedPurchased,
    extraAndSubstituteEur: extraAndSubstitute,
    unattributedEur: unattributed,
    restaurantEur: restaurant,
    refundsEur: refunds,
    effectiveTotalEur: includeRestaurant ? groceryNet + restaurant : groceryNet,
    purchaseCount: inRange.length,
  };
}

export interface ConsumedCostSummary {
  totalEur: number;
  valuedByPantryCount: number;
  valuedByEstimateCount: number;
  methodLabel: string;
}

/**
 * Valorizza i pasti effettivamente consumati (metrica #4: Costo del consumato)
 * usando il prezzo medio ponderato del magazzino quando disponibile, altrimenti la stima snapshot/catalogo.
 */
export function computeConsumedCostSummary(
  mealLogs: MealLog[],
  pantryBalances: ReadonlyMap<string, PantryFoodBalance>,
  foodsById: ReadonlyMap<string, Food>,
): ConsumedCostSummary {
  let total = 0;
  let pantryCount = 0;
  let estimateCount = 0;

  for (const log of mealLogs) {
    if (log.status !== 'consumed') continue;
    if (log.items && log.items.length > 0) {
      let logSum = 0;
      let usedPantry = false;
      let usedEstimate = false;
      for (const item of log.items) {
        const balance = item.food_id ? pantryBalances.get(item.food_id) : undefined;
        const food = item.food_id ? foodsById.get(item.food_id) : undefined;
        if (balance && balance.weightedUnitCostEur !== null && food) {
          const conv = convertQuantityToFoodUnit(food, item.quantity, item.unit);
          if (conv.value !== null) {
            logSum += conv.value * balance.weightedUnitCostEur;
            usedPantry = true;
            continue;
          }
        }
        if (item.estimated_cost_eur_snapshot !== null) {
          logSum += item.estimated_cost_eur_snapshot;
          usedEstimate = true;
        }
      }
      total += logSum;
      if (usedPantry && !usedEstimate) pantryCount += 1;
      else estimateCount += 1;
    } else if (log.estimated_cost_eur_snapshot !== null) {
      total += log.estimated_cost_eur_snapshot;
      estimateCount += 1;
    }
  }

  const methodLabel =
    pantryCount > 0 && estimateCount === 0
      ? 'Media ponderata acquisti reali'
      : pantryCount > 0 && estimateCount > 0
        ? 'Misto: media acquisti reali + stima riferimento'
        : 'Stima da prezzi di riferimento (nessun lotto reale associato)';

  return {
    totalEur: total,
    valuedByPantryCount: pantryCount,
    valuedByEstimateCount: estimateCount,
    methodLabel,
  };
}

export interface MonthlyBudgetStatus {
  monthKey: string;
  limitEur: number | null;
  warningThresholdPct: number;
  includeRestaurant: boolean;
  spentEur: number;
  restaurantSeparateEur: number;
  /** null se il budget manca o è 0 (D12: nessuna divisione per zero!) */
  percentUsed: number | null;
  remainingEur: number | null;
  overshootEur: number;
  status: 'no_limit' | 'ok' | 'warning' | 'exceeded';
  message: string | null;
}

/**
 * Calcola stato budget mensile in modo informativo senza divisioni per zero (D11, D12).
 */
export function computeMonthlyBudgetStatus(params: {
  monthKey: string;
  budget: MonthlyBudget | null;
  purchases: Purchase[];
  purchaseItems: PurchaseItem[];
}): MonthlyBudgetStatus {
  const { monthKey, budget, purchases, purchaseItems } = params;
  const includeRestaurant = budget?.include_restaurant_in_total ?? false;
  const startDate = `${monthKey}-01`;
  const endDate = `${monthKey}-31`;

  const spending = computeActualSpending({
    purchases,
    purchaseItems,
    startDate,
    endDate,
    includeRestaurant,
  });

  const limit = budget && budget.limit_eur > 0 ? budget.limit_eur : null;
  const thresholdPct = budget?.warning_threshold_pct ?? 80;

  if (limit === null) {
    return {
      monthKey,
      limitEur: budget ? budget.limit_eur : null,
      warningThresholdPct: thresholdPct,
      includeRestaurant,
      spentEur: spending.effectiveTotalEur,
      restaurantSeparateEur: spending.restaurantEur,
      percentUsed: null,
      remainingEur: null,
      overshootEur: 0,
      status: 'no_limit',
      message: null,
    };
  }

  const pct = (spending.effectiveTotalEur / limit) * 100;
  const diff = spending.effectiveTotalEur - limit;

  if (diff > 0.0001) {
    return {
      monthKey,
      limitEur: limit,
      warningThresholdPct: thresholdPct,
      includeRestaurant,
      spentEur: spending.effectiveTotalEur,
      restaurantSeparateEur: spending.restaurantEur,
      percentUsed: pct,
      remainingEur: 0,
      overshootEur: diff,
      status: 'exceeded',
      message: `Budget mensile superato di ${diff.toFixed(2).replace('.', ',')} € (informativo).`,
    };
  }

  if (pct >= thresholdPct) {
    return {
      monthKey,
      limitEur: limit,
      warningThresholdPct: thresholdPct,
      includeRestaurant,
      spentEur: spending.effectiveTotalEur,
      restaurantSeparateEur: spending.restaurantEur,
      percentUsed: pct,
      remainingEur: Math.max(0, limit - spending.effectiveTotalEur),
      overshootEur: 0,
      status: 'warning',
      message: `Raggiunto il ${Math.round(pct)}% del budget mensile (soglia avviso ${thresholdPct}%).`,
    };
  }

  return {
    monthKey,
    limitEur: limit,
    warningThresholdPct: thresholdPct,
    includeRestaurant,
    spentEur: spending.effectiveTotalEur,
    restaurantSeparateEur: spending.restaurantEur,
    percentUsed: pct,
    remainingEur: Math.max(0, limit - spending.effectiveTotalEur),
    overshootEur: 0,
    status: 'ok',
    message: null,
  };
}

export interface MonthlySpendingPoint {
  monthKey: string;
  hasData: boolean;
  purchaseCount: number;
  groceryNetEur: number;
  plannedPurchasedEur: number;
  extraAndSubstituteEur: number;
  unattributedEur: number;
  restaurantEur: number;
  effectiveTotalEur: number;
}

/**
 * Serie mensile ultimi N mesi (D13): distingue mesi senza dati da mesi con 0 € verificati
 * e non disegna mai previsioni future come spesa avvenuta.
 */
export function computeMonthlySpendingSeries(params: {
  purchases: Purchase[];
  purchaseItems: PurchaseItem[];
  endMonthKey: string;
  monthsCount?: number;
  includeRestaurant?: boolean;
}): MonthlySpendingPoint[] {
  const {
    purchases,
    purchaseItems,
    endMonthKey,
    monthsCount = 6,
    includeRestaurant = false,
  } = params;

  const points: MonthlySpendingPoint[] = [];
  for (let i = monthsCount - 1; i >= 0; i -= 1) {
    const mk = shiftMonthKey(endMonthKey, -i);
    const matching = purchases.filter((p) => getMonthKey(p.purchase_date) === mk);
    const breakdown = computeActualSpending({
      purchases: matching,
      purchaseItems,
      startDate: `${mk}-01`,
      endDate: `${mk}-31`,
      includeRestaurant,
    });
    points.push({
      monthKey: mk,
      hasData: matching.length > 0,
      purchaseCount: matching.length,
      groceryNetEur: breakdown.groceryNetEur,
      plannedPurchasedEur: breakdown.plannedPurchasedEur,
      extraAndSubstituteEur: breakdown.extraAndSubstituteEur,
      unattributedEur: breakdown.unattributedEur,
      restaurantEur: breakdown.restaurantEur,
      effectiveTotalEur: breakdown.effectiveTotalEur,
    });
  }
  return points;
}

export interface StorePriceObservation {
  purchaseItemId: string;
  purchaseId: string;
  purchaseDate: string;
  storeName: string;
  foodId: string | null;
  foodName: string;
  quantity: number;
  unit: Unit;
  lineTotalEur: number;
  normalizedPriceEur: number;
  normalizedUnitLabel: '€/kg' | '€/L' | '€/pz' | '€/porz';
  isPromo: boolean;
  isFree: boolean;
}

export interface ProductStoreComparison {
  key: string;
  foodId: string | null;
  foodName: string;
  normalizedUnitLabel: '€/kg' | '€/L' | '€/pz' | '€/porz';
  observations: StorePriceObservation[];
  bestPriceEur: number;
  averagePriceEur: number;
  sampleCount: number;
}

/**
 * Normalizza i prezzi storici per alimento/negozio in €/kg, €/L o €/pz (D08, D09).
 * - Esclude righe `unattributed`, quantità mancanti e resi negativi.
 * - Conserva i prezzi gratuiti espliciti (0 €), esclude i prezzi sconosciuti.
 */
export function computeStorePriceComparisons(
  purchases: Purchase[],
  purchaseItems: PurchaseItem[],
  foodsById: ReadonlyMap<string, Food>,
): ProductStoreComparison[] {
  const purchasesById = new Map(purchases.map((p) => [p.id, p]));
  const grouped = new Map<string, StorePriceObservation[]>();

  for (const item of purchaseItems) {
    if (item.item_category === 'unattributed') continue;
    if (item.quantity === null || item.quantity <= 0 || !item.unit) continue;
    if (item.line_total_eur < 0) continue; // resi non entrano nel confronto listini

    const purchase = purchasesById.get(item.purchase_id);
    if (!purchase || purchase.purchase_kind !== 'grocery') continue;

    let normalizedPriceEur: number;
    let normalizedUnitLabel: StorePriceObservation['normalizedUnitLabel'];

    if (item.unit === 'g') {
      normalizedPriceEur = (item.line_total_eur / item.quantity) * 1000;
      normalizedUnitLabel = '€/kg';
    } else if (item.unit === 'ml') {
      normalizedPriceEur = (item.line_total_eur / item.quantity) * 1000;
      normalizedUnitLabel = '€/L';
    } else if (item.unit === 'pz') {
      normalizedPriceEur = item.line_total_eur / item.quantity;
      normalizedUnitLabel = '€/pz';
    } else {
      normalizedPriceEur = item.line_total_eur / item.quantity;
      normalizedUnitLabel = '€/porz';
    }

    const food = item.food_id ? foodsById.get(item.food_id) : undefined;
    const displayFoodName = food?.name ?? item.food_name_snapshot;
    const key = `${item.food_id ?? displayFoodName.trim().toLowerCase()}::${normalizedUnitLabel}`;

    const obs: StorePriceObservation = {
      purchaseItemId: item.id,
      purchaseId: purchase.id,
      purchaseDate: purchase.purchase_date,
      storeName: purchase.store_name_snapshot || 'Negozio non indicato',
      foodId: item.food_id,
      foodName: displayFoodName,
      quantity: item.quantity,
      unit: item.unit,
      lineTotalEur: item.line_total_eur,
      normalizedPriceEur,
      normalizedUnitLabel,
      isPromo: item.is_promo,
      isFree: item.line_total_eur === 0,
    };

    const list = grouped.get(key) ?? [];
    list.push(obs);
    grouped.set(key, list);
  }

  const comparisons: ProductStoreComparison[] = [];
  for (const [key, observations] of grouped.entries()) {
    observations.sort(
      (a, b) => a.normalizedPriceEur - b.normalizedPriceEur || b.purchaseDate.localeCompare(a.purchaseDate),
    );
    const prices = observations.map((o) => o.normalizedPriceEur);
    const avg = prices.reduce((s, v) => s + v, 0) / prices.length;
    comparisons.push({
      key,
      foodId: observations[0].foodId,
      foodName: observations[0].foodName,
      normalizedUnitLabel: observations[0].normalizedUnitLabel,
      observations,
      bestPriceEur: prices[0],
      averagePriceEur: avg,
      sampleCount: observations.length,
    });
  }

  return comparisons.sort(
    (a, b) => b.sampleCount - a.sampleCount || a.foodName.localeCompare(b.foodName),
  );
}
