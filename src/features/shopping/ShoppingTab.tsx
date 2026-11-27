import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  Edit3,
  Package,
  Plus,
  Receipt,
  SlidersHorizontal,
  Trash2,
  Wallet,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import {
  formatItalianDayMonth,
  formatItalianShortDate,
  formatMonthKeyLong,
  formatMonthKeyShort,
  getMonthKey,
  getWeekDates,
} from '../../domain/dates';
import { formatEuro, formatNumber } from '../../domain/format';
import { computeShoppingPlanMetrics } from '../../domain/nutrition';
import {
  computeActualSpending,
  computeConsumedCostSummary,
  computeMonthlyBudgetStatus,
  computeMonthlySpendingSeries,
  computeStorePriceComparisons,
} from '../../domain/shopping';
import type { Food, PlannedMeal } from '../../domain/types';
import { BudgetSheet } from './BudgetSheet';
import { MonthlyComparisonChart } from './MonthlyComparisonChart';
import { PantryAdjustSheet } from './PantryAdjustSheet';
import { PurchaseSheet, type PurchaseSheetMode } from './PurchaseSheet';
import { ReceiptVerifySheet } from './ReceiptVerifySheet';
import { StorePriceComparisonCard } from './StorePriceComparisonCard';

interface ShoppingTabProps {
  weekMonday: string;
  weekPlannedMeals: PlannedMeal[];
}

export function ShoppingTab({ weekMonday, weekPlannedMeals }: ShoppingTabProps) {
  const {
    dataset,
    foodsById,
    recipesById,
    ingredientsByRecipeId,
    pantryBalances,
    pantryAvailableByFoodId,
    todayIso,
    deletePurchase,
    showToast,
  } = useApp();

  const currentMonthKey = getMonthKey(todayIso);
  const weekDates = useMemo(() => getWeekDates(weekMonday), [weekMonday]);
  const [periodScope, setPeriodScope] = useState<'week' | 'month'>('month');
  const [selectedMonthKey, setSelectedMonthKey] = useState(currentMonthKey);
  const [showPantryOnly, setShowPantryOnly] = useState(false);

  const [purchaseSheet, setPurchaseSheet] = useState<PurchaseSheetMode | null>(null);
  const [pantryFood, setPantryFood] = useState<Food | null>(null);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);

  const purchases = dataset?.purchases ?? [];
  const purchaseItems = dataset?.purchaseItems ?? [];
  const activePlan = useMemo(
    () => (dataset?.mealPlans ?? []).find((p) => p.is_active) ?? dataset?.mealPlans[0] ?? null,
    [dataset?.mealPlans],
  );

  const monthBudget = useMemo(
    () => (dataset?.monthlyBudgets ?? []).find((b) => b.month_key === selectedMonthKey) ?? null,
    [dataset?.monthlyBudgets, selectedMonthKey],
  );
  const includeRestaurant = monthBudget?.include_restaurant_in_total ?? false;

  // Periodo attivo per "Speso realmente" e "Costo consumato"
  const rangeStart = periodScope === 'week' ? weekDates[0] : `${selectedMonthKey}-01`;
  const rangeEnd = periodScope === 'week' ? weekDates[6] : `${selectedMonthKey}-31`;

  const actualSpending = useMemo(
    () =>
      computeActualSpending({
        purchases,
        purchaseItems,
        startDate: rangeStart,
        endDate: rangeEnd,
        includeRestaurant,
      }),
    [purchases, purchaseItems, rangeStart, rangeEnd, includeRestaurant],
  );

  const periodMealLogs = useMemo(
    () =>
      (dataset?.mealLogs ?? []).filter(
        (l) => l.log_date >= rangeStart && l.log_date <= rangeEnd && l.status === 'consumed',
      ),
    [dataset?.mealLogs, rangeStart, rangeEnd],
  );

  const consumedCost = useMemo(
    () => computeConsumedCostSummary(periodMealLogs, pantryBalances, foodsById),
    [periodMealLogs, pantryBalances, foodsById],
  );

  const mealsForShopping = useMemo(() => {
    if (weekPlannedMeals.length > 0) return weekPlannedMeals;
    return (dataset?.plannedMeals ?? []).filter(
      (pm) => !activePlan || pm.meal_plan_id === activePlan.id,
    );
  }, [weekPlannedMeals, dataset?.plannedMeals, activePlan]);

  // 4 metriche separate (dispensa reale sottratta dal fabbisogno!)
  const planMetrics = useMemo(
    () =>
      computeShoppingPlanMetrics({
        plannedMeals: mealsForShopping,
        recipesById,
        ingredientsByRecipeId,
        foodsById,
        pantryByFoodId: pantryAvailableByFoodId,
        actualPurchasesEur: actualSpending.effectiveTotalEur,
        consumedMealLogs: periodMealLogs,
      }),
    [
      mealsForShopping,
      recipesById,
      ingredientsByRecipeId,
      foodsById,
      pantryAvailableByFoodId,
      actualSpending.effectiveTotalEur,
      periodMealLogs,
    ],
  );

  const budgetStatus = useMemo(
    () =>
      computeMonthlyBudgetStatus({
        monthKey: selectedMonthKey,
        budget: monthBudget,
        purchases,
        purchaseItems,
      }),
    [selectedMonthKey, monthBudget, purchases, purchaseItems],
  );

  const monthlySeries = useMemo(
    () =>
      computeMonthlySpendingSeries({
        purchases,
        purchaseItems,
        endMonthKey: selectedMonthKey,
        monthsCount: 6,
        includeRestaurant,
      }),
    [purchases, purchaseItems, selectedMonthKey, includeRestaurant],
  );

  const storeComparisons = useMemo(
    () => computeStorePriceComparisons(purchases, purchaseItems, foodsById),
    [purchases, purchaseItems, foodsById],
  );

  // Righe lista spesa raggruppate per categoria
  const shoppingByCategory = useMemo(() => {
    const map = new Map<string, typeof planMetrics.rows>();
    const filtered = showPantryOnly
      ? planMetrics.rows.filter((r) => r.pantry_qty > 0)
      : planMetrics.rows.filter((r) => r.needed_qty > 0 || r.pantry_qty > 0);
    for (const row of filtered) {
      const cat = row.food.category || 'Altro';
      const arr = map.get(cat) ?? [];
      arr.push(row);
      map.set(cat, arr);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [planMetrics.rows, showPantryOnly]);

  // Acquisti del periodo selezionato
  const periodPurchases = useMemo(
    () =>
      purchases
        .filter((p) => p.purchase_date >= rangeStart && p.purchase_date <= rangeEnd)
        .sort((a, b) => b.purchase_date.localeCompare(a.purchase_date) || b.created_at.localeCompare(a.created_at)),
    [purchases, rangeStart, rangeEnd],
  );

  const itemsByPurchaseId = useMemo(() => {
    const map = new Map<string, typeof purchaseItems>();
    for (const it of purchaseItems) {
      const list = map.get(it.purchase_id) ?? [];
      list.push(it);
      map.set(it.purchase_id, list);
    }
    return map;
  }, [purchaseItems]);

  // Controlla se un alimento è già stato acquistato in questa settimana di piano (solo indicatore, mai blocco a secondi acquisti!)
  const purchasedInWeekFoodIds = useMemo(() => {
    const set = new Set<string>();
    const wPurchases = new Set(
      purchases
        .filter((p) => p.purchase_date >= weekDates[0] && p.purchase_date <= weekDates[6])
        .map((p) => p.id),
    );
    for (const it of purchaseItems) {
      if (
        it.food_id &&
        (it.linked_plan_week_start === weekMonday || wPurchases.has(it.purchase_id))
      ) {
        set.add(it.food_id);
      }
    }
    return set;
  }, [purchases, purchaseItems, weekDates, weekMonday]);

  return (
    <div className="stack-md">
      {/* Selettore periodo + Azioni rapide */}
      <div className="card stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div className="tabs-bar" style={{ width: 'fit-content', maxWidth: '100%' }}>
            <button
              type="button"
              className={`tab-btn${periodScope === 'week' ? ' active' : ''}`}
              onClick={() => setPeriodScope('week')}
            >
              Settimana ({formatItalianDayMonth(weekDates[0])})
            </button>
            <button
              type="button"
              className={`tab-btn${periodScope === 'month' ? ' active' : ''}`}
              onClick={() => setPeriodScope('month')}
            >
              Mese ({formatMonthKeyShort(selectedMonthKey)})
            </button>
          </div>

          {periodScope === 'month' && (
            <input
              type="month"
              className="input tnum"
              style={{ width: 170 }}
              aria-label="Seleziona mese spesa"
              value={selectedMonthKey}
              onChange={(e) => {
                if (e.target.value) setSelectedMonthKey(e.target.value);
              }}
            />
          )}
        </div>

        <div className="row-wrap">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setPurchaseSheet({ kind: 'new_extra', planWeekStart: weekMonday })}
          >
            <Plus size={15} /> Non previsto / Extra / Sostituto
          </button>
          <button type="button" className="btn btn-soft btn-sm" onClick={() => setBudgetOpen(true)}>
            <Wallet size={15} /> Budget mese
          </button>
          <button
            type="button"
            className={`btn btn-sm${showPantryOnly ? ' btn-soft' : ''}`}
            onClick={() => setShowPantryOnly((v) => !v)}
          >
            <Package size={15} /> {showPantryOnly ? 'Mostra tutta la lista' : 'Solo in dispensa'}
          </button>
          <button
            type="button"
            className="btn btn-soft btn-sm"
            onClick={() => setReceiptOpen(true)}
          >
            <Camera size={15} /> Scontrino
          </button>
        </div>
      </div>

      {/* 4 METRICHE RIGOROSAMENTE SEPARATE */}
      <div className="kpi-grid kpi-grid-4">
        <div className="kpi-box">
          <span className="kpi-label">1. Costo del piano</span>
          <span className="kpi-value">{formatEuro(planMetrics.planned_ingredient_portions_eur)}</span>
          <span className="muted" style={{ fontSize: '0.72rem' }}>
            Porzioni ingredienti · Cena fuori a parte: {formatEuro(planMetrics.separate_restaurant_estimate_eur)}
          </span>
        </div>

        <div className="kpi-box">
          <span className="kpi-label">2. Da acquistare (cassa)</span>
          <span className="kpi-value">{formatEuro(planMetrics.initial_checkout_eur)}</span>
          <span className="muted" style={{ fontSize: '0.72rem' }}>
            Confezioni intere al netto dispensa
          </span>
        </div>

        <div className="kpi-box">
          <span className="kpi-label">
            3. Speso realmente ({periodScope === 'week' ? 'sett.' : 'mese'})
          </span>
          <span className="kpi-value">{formatEuro(actualSpending.effectiveTotalEur)}</span>
          <span className="muted" style={{ fontSize: '0.72rem' }}>
            Supermercato: {formatEuro(actualSpending.groceryNetEur)}
            {actualSpending.restaurantEur > 0
              ? ` · Ristor.: ${formatEuro(actualSpending.restaurantEur)}`
              : ''}
          </span>
        </div>

        <div className="kpi-box">
          <span className="kpi-label">4. Costo del consumato</span>
          <span className="kpi-value">{formatEuro(consumedCost.totalEur)}</span>
          <span className="muted" style={{ fontSize: '0.72rem' }}>
            {consumedCost.methodLabel}
          </span>
        </div>
      </div>

      {/* BUDGET MENSILE */}
      <section className="card stack-sm" aria-label="Budget mensile spesa">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 8 }}>
            <Wallet size={18} color="var(--forest)" />
            <h3 className="card-title">Budget {formatMonthKeyLong(selectedMonthKey)}</h3>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBudgetOpen(true)}>
            <SlidersHorizontal size={14} /> Modifica limite
          </button>
        </div>

        {budgetStatus.status === 'no_limit' ? (
          <div className="row-between" style={{ flexWrap: 'wrap' }}>
            <span className="subtitle tnum">
              Speso nel mese: <strong>{formatEuro(budgetStatus.spentEur)}</strong> · Nessun limite impostato.
            </span>
            <button type="button" className="btn btn-soft btn-sm" onClick={() => setBudgetOpen(true)}>
              Imposta budget mensile
            </button>
          </div>
        ) : (
          <div className="stack-xs">
            <div className="row-between tnum">
              <span>
                <strong>{formatEuro(budgetStatus.spentEur)}</strong> su{' '}
                <strong>{formatEuro(budgetStatus.limitEur)}</strong>
              </span>
              <span
                className={`badge ${
                  budgetStatus.status === 'exceeded'
                    ? 'badge-terracotta'
                    : budgetStatus.status === 'warning'
                      ? 'badge-amber'
                      : 'badge-forest'
                }`}
              >
                {budgetStatus.percentUsed !== null ? `${Math.round(budgetStatus.percentUsed)}%` : '—'}
              </span>
            </div>

            <div className="progress-track">
              <div
                className="progress-fill"
                style={{
                  width: `${Math.min(100, Math.round(budgetStatus.percentUsed ?? 0))}%`,
                  background:
                    budgetStatus.status === 'exceeded'
                      ? 'var(--terracotta)'
                      : budgetStatus.status === 'warning'
                        ? 'var(--amber)'
                        : 'var(--forest)',
                }}
              />
            </div>

            {budgetStatus.message && (
              <div
                className={`callout ${
                  budgetStatus.status === 'exceeded' ? 'callout-amber' : 'callout-forest'
                } row`}
                style={{ gap: 8, marginTop: 4 }}
              >
                <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                <span>{budgetStatus.message}</span>
              </div>
            )}
          </div>
        )}

        {budgetStatus.restaurantSeparateEur > 0 && !budgetStatus.includeRestaurant && (
          <p className="muted tnum">
            Sottototale ristorazione del mese (escluso dal budget supermercato):{' '}
            <strong>{formatEuro(budgetStatus.restaurantSeparateEur)}</strong>.
          </p>
        )}
      </section>

      {/* LISTA AUTOMATICA PER CATEGORIA + DISPENSA + SPUNTA ACQUISTATO */}
      <section className="card stack-md" aria-label="Lista della spesa e dispensa">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 className="card-title">
              {showPantryOnly ? 'Scorte attualmente in dispensa' : 'Lista spesa automatica e dispensa'}
            </h2>
            <p className="muted">
              Modificare la dispensa ricalcola subito la cassa prevista. La spunta Acquistato registra una transazione
              datata modificabile.
            </p>
          </div>
        </div>

        {shoppingByCategory.length === 0 ? (
          <p className="muted">
            {showPantryOnly
              ? 'La dispensa è attualmente vuota.'
              : 'Importa o compila un piano settimanale per calcolare fabbisogni e confezioni.'}
          </p>
        ) : (
          shoppingByCategory.map(([category, rows]) => (
            <div key={category} className="stack-xs">
              <h3
                style={{
                  fontSize: '0.8rem',
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  color: 'var(--text-muted)',
                  paddingLeft: 2,
                }}
              >
                {category}
              </h3>

              {rows.map((r) => {
                const alreadyBoughtThisWeek = purchasedInWeekFoodIds.has(r.food.id);
                const coveredByPantry = r.needed_qty > 0 && r.to_buy_qty === 0;
                return (
                  <div
                    key={r.food.id}
                    className="card card-strong stack-xs"
                    style={{
                      padding: '11px 13px',
                      borderRadius: 13,
                      borderColor: coveredByPantry ? 'var(--forest-soft-border)' : undefined,
                    }}
                  >
                    <div className="row-between" style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
                      <div style={{ minWidth: 0 }}>
                        <div className="row-wrap" style={{ gap: 6 }}>
                          <strong>{r.food.name}</strong>
                          {coveredByPantry && (
                            <span className="badge badge-forest">Coperto dalla dispensa</span>
                          )}
                          {alreadyBoughtThisWeek && !coveredByPantry && (
                            <span className="badge badge-forest">Acquistato in settimana</span>
                          )}
                        </div>
                        <div className="muted tnum" style={{ fontSize: '0.8rem', marginTop: 3 }}>
                          Servono {formatNumber(r.needed_qty, 0)} {r.food.unit} · Dispensa{' '}
                          <strong>
                            {formatNumber(r.pantry_qty, 0)} {r.food.unit}
                          </strong>
                          {r.to_buy_qty > 0 && r.package_usable_qty
                            ? ` · Compra ${r.packages_to_buy} conf. da ${formatNumber(r.package_usable_qty, 0)} ${r.food.unit} = ${formatNumber(r.purchased_qty, 0)} ${r.food.unit}`
                            : r.to_buy_qty > 0
                              ? ` · Da comprare ${formatNumber(r.to_buy_qty, 0)} ${r.food.unit}`
                              : ''}
                        </div>
                      </div>

                      <div className="tnum" style={{ textAlign: 'right' }}>
                        <strong>
                          {r.to_buy_qty > 0
                            ? formatEuro(r.checkout_estimate_eur)
                            : formatEuro(0)}
                        </strong>
                        <div className="muted" style={{ fontSize: '0.73rem' }}>
                          Porzioni: {formatEuro(r.planned_portion_cost_eur)}
                        </div>
                      </div>
                    </div>

                    <div className="row-wrap" style={{ marginTop: 2 }}>
                      <button
                        type="button"
                        className="btn btn-soft btn-sm"
                        onClick={() =>
                          setPurchaseSheet({
                            kind: 'from_plan_row',
                            row: r,
                            planWeekStart: weekMonday,
                          })
                        }
                      >
                        <Check size={14} /> Acquistato
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setPantryFood(r.food)}
                      >
                        <Package size={14} /> Dispensa ({formatNumber(r.pantry_qty, 0)} {r.food.unit})
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ))
        )}
      </section>

      {/* STORICO ACQUISTI DATATI DEL PERIODO */}
      <section className="card stack-sm" aria-label="Acquisti reali registrati">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 8 }}>
            <Receipt size={18} color="var(--forest)" />
            <h2 className="card-title">
              Acquisti registrati ({periodPurchases.length})
            </h2>
          </div>
          <span className="tnum" style={{ fontWeight: 700 }}>
            {formatEuro(actualSpending.effectiveTotalEur)}
          </span>
        </div>

        {periodPurchases.length === 0 ? (
          <p className="muted">
            Nessun acquisto reale registrato in questo periodo. Usa il pulsante &laquo;Acquistato&raquo; su un alimento
            oppure &laquo;+ Non previsto&raquo;.
          </p>
        ) : (
          <div className="stack-xs">
            {periodPurchases.map((p) => {
              const items = itemsByPurchaseId.get(p.id) ?? [];
              const first = items[0];
              return (
                <article
                  key={p.id}
                  className="card card-strong row-between"
                  style={{ padding: '11px 13px', borderRadius: 13, flexWrap: 'wrap' }}
                >
                  <div className="stack-xs" style={{ gap: 3, minWidth: 0 }}>
                    <div className="row-wrap" style={{ gap: 5 }}>
                      <span className="badge tnum">{formatItalianShortDate(p.purchase_date)}</span>
                      {p.store_name_snapshot && <span className="badge">{p.store_name_snapshot}</span>}
                      {p.purchase_kind === 'restaurant' ? (
                        <span className="badge badge-amber">Ristorazione</span>
                      ) : p.purchase_kind === 'refund' ? (
                        <span className="badge badge-forest">Reso</span>
                      ) : first?.item_category === 'substitute' ? (
                        <span className="badge badge-terracotta">Sostituto</span>
                      ) : first?.item_category === 'extra' ? (
                        <span className="badge badge-terracotta">Extra</span>
                      ) : first?.item_category === 'unattributed' ? (
                        <span className="badge">Solo totale</span>
                      ) : (
                        <span className="badge badge-forest">Previsto</span>
                      )}
                      {first?.is_promo && <span className="badge badge-amber">Offerta</span>}
                    </div>
                    <strong>
                      {items.length > 0
                        ? items
                            .map((i) =>
                              i.quantity && i.unit
                                ? `${i.food_name_snapshot} (${formatNumber(i.quantity, 0)} ${i.unit})`
                                : i.food_name_snapshot,
                            )
                            .join(', ')
                        : p.notes || 'Acquisto'}
                    </strong>
                    {p.notes && <span className="muted" style={{ fontSize: '0.78rem' }}>{p.notes}</span>}
                  </div>

                  <div className="row" style={{ gap: 6 }}>
                    <strong className="tnum" style={{ fontSize: '1rem' }}>
                      {formatEuro(p.total_eur)}
                    </strong>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label="Modifica acquisto"
                      style={{ minWidth: 36, padding: '0 6px' }}
                      onClick={() =>
                        setPurchaseSheet({ kind: 'edit_purchase', purchase: p, items })
                      }
                    >
                      <Edit3 size={15} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label="Elimina acquisto"
                      style={{ minWidth: 36, padding: '0 6px', color: 'var(--danger)' }}
                      onClick={() => {
                        void deletePurchase(p.id).then(() =>
                          showToast('Acquisto eliminato e scorta dispensa stornata con movimento tracciato.'),
                        );
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* CONFRONTO MESI E NEGOZI */}
      <MonthlyComparisonChart
        series={monthlySeries}
        includeRestaurant={includeRestaurant}
        futureCheckoutForecastEur={planMetrics.initial_checkout_eur}
      />

      <StorePriceComparisonCard comparisons={storeComparisons} />

      {/* Bottom Sheets */}
      <PurchaseSheet mode={purchaseSheet} onClose={() => setPurchaseSheet(null)} />
      <PantryAdjustSheet food={pantryFood} onClose={() => setPantryFood(null)} />
      <BudgetSheet
        open={budgetOpen}
        monthKey={selectedMonthKey}
        existingBudget={monthBudget}
        onClose={() => setBudgetOpen(false)}
      />
      <ReceiptVerifySheet
        open={receiptOpen}
        planWeekStart={weekMonday}
        onClose={() => setReceiptOpen(false)}
      />
    </div>
  );
}
