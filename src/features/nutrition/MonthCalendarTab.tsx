import { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Plus, UtensilsCrossed } from 'lucide-react';
import { useApp } from '../../app/AppContext';
import {
  buildMonthGrid,
  formatItalianLongDate,
  formatMonthTitle,
  SLOT_LABELS_IT,
  WEEKDAY_SHORT_IT,
} from '../../domain/dates';
import { formatEuro, formatGrams, formatKcal } from '../../domain/format';
import { computeDaySummary } from '../../domain/nutrition';
import { computeActualSpending, computeMonthlyBudgetStatus } from '../../domain/shopping';
import type { MealLogSheetMode } from '../today/MealLogSheet';

interface MonthCalendarTabProps {
  onOpenMealLogSheet: (mode: MealLogSheetMode) => void;
}

/**
 * Vista Mese (M2 completo, D14):
 * - Stati espliciti: Completo, Parziale, Non registrato, Saltato, Registrato senza piano
 * - Indicatore aggiuntivo Fuori casa (stima)
 * - Giorni futuri e pre-piano MAI marcati come saltati
 * - Integra conteggio pasti/giorni registrati e spesa reale del mese (senza giudizi morali).
 */
export function MonthCalendarTab({ onOpenMealLogSheet }: MonthCalendarTabProps) {
  const { dataset, foodsById, recipesById, ingredientsByRecipeId, todayIso } = useApp();

  const [monthCursor, setMonthCursor] = useState(() => {
    const [y, m] = todayIso.split('-').map(Number);
    return { year: y, month0: (m || 1) - 1 };
  });
  const [selectedMonthDay, setSelectedMonthDay] = useState(todayIso);

  const monthKey = `${monthCursor.year}-${String(monthCursor.month0 + 1).padStart(2, '0')}`;
  const activePlan = useMemo(
    () => (dataset?.mealPlans ?? []).find((p) => p.is_active) ?? dataset?.mealPlans[0] ?? null,
    [dataset?.mealPlans],
  );

  const monthCells = useMemo(
    () => buildMonthGrid(monthCursor.year, monthCursor.month0),
    [monthCursor],
  );

  const monthDaySummaries = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeDaySummary>>();
    for (const cell of monthCells) {
      const pms = (dataset?.plannedMeals ?? []).filter(
        (pm) => pm.plan_date === cell.isoDate && (!activePlan || pm.meal_plan_id === activePlan.id),
      );
      const logs = (dataset?.mealLogs ?? []).filter((l) => l.log_date === cell.isoDate);
      map.set(
        cell.isoDate,
        computeDaySummary({
          date: cell.isoDate,
          todayIso,
          planStartDate: activePlan?.start_date ?? null,
          plannedMeals: pms,
          mealLogs: logs,
          recipesById,
          ingredientsByRecipeId,
          foodsById,
        }),
      );
    }
    return map;
  }, [
    monthCells,
    dataset?.plannedMeals,
    dataset?.mealLogs,
    activePlan,
    todayIso,
    recipesById,
    ingredientsByRecipeId,
    foodsById,
  ]);

  // Riepilogo mese corrente (solo giorni del mese visualizzato)
  const monthAggregate = useMemo(() => {
    let loggedDays = 0;
    let completeDays = 0;
    let partialDays = 0;
    let totalConsumedMeals = 0;
    let eatingOutDays = 0;

    for (const cell of monthCells) {
      if (!cell.inCurrentMonth) continue;
      const sum = monthDaySummaries.get(cell.isoDate);
      if (!sum) continue;
      if (sum.consumedCount > 0) {
        loggedDays += 1;
        totalConsumedMeals += sum.consumedCount;
      }
      if (sum.status === 'complete') completeDays += 1;
      if (sum.status === 'partial') partialDays += 1;
      if (sum.hasEatingOut) eatingOutDays += 1;
    }

    const monthBudget =
      (dataset?.monthlyBudgets ?? []).find((b) => b.month_key === monthKey) ?? null;
    const spending = computeActualSpending({
      purchases: dataset?.purchases ?? [],
      purchaseItems: dataset?.purchaseItems ?? [],
      startDate: `${monthKey}-01`,
      endDate: `${monthKey}-31`,
      includeRestaurant: monthBudget?.include_restaurant_in_total ?? false,
    });
    const budgetStatus = computeMonthlyBudgetStatus({
      monthKey,
      budget: monthBudget,
      purchases: dataset?.purchases ?? [],
      purchaseItems: dataset?.purchaseItems ?? [],
    });

    return {
      loggedDays,
      completeDays,
      partialDays,
      totalConsumedMeals,
      eatingOutDays,
      spending,
      budgetStatus,
    };
  }, [monthCells, monthDaySummaries, dataset?.monthlyBudgets, dataset?.purchases, dataset?.purchaseItems, monthKey]);

  const selectedDaySummary = monthDaySummaries.get(selectedMonthDay) ?? null;
  const selectedDayLogs = useMemo(
    () => (dataset?.mealLogs ?? []).filter((l) => l.log_date === selectedMonthDay),
    [dataset?.mealLogs, selectedMonthDay],
  );
  const selectedDayPurchases = useMemo(
    () => (dataset?.purchases ?? []).filter((p) => p.purchase_date === selectedMonthDay),
    [dataset?.purchases, selectedMonthDay],
  );

  return (
    <div className="stack-md">
      {/* KPI del mese */}
      <div className="kpi-grid kpi-grid-4">
        <div className="kpi-box">
          <span className="kpi-label">Giorni con registrazioni</span>
          <span className="kpi-value">{monthAggregate.loggedDays}</span>
          <span className="muted" style={{ fontSize: '0.72rem' }}>
            {monthAggregate.completeDays} completi · {monthAggregate.partialDays} parziali
          </span>
        </div>
        <div className="kpi-box">
          <span className="kpi-label">Pasti registrati nel mese</span>
          <span className="kpi-value">{monthAggregate.totalConsumedMeals}</span>
          <span className="muted" style={{ fontSize: '0.72rem' }}>
            {monthAggregate.eatingOutDays > 0
              ? `${monthAggregate.eatingOutDays} gg con fuori casa`
              : 'Nessun fuori casa registrato'}
          </span>
        </div>
        <div className="kpi-box">
          <span className="kpi-label">Speso reale mese</span>
          <span className="kpi-value">{formatEuro(monthAggregate.spending.effectiveTotalEur)}</span>
          <span className="muted" style={{ fontSize: '0.72rem' }}>
            {monthAggregate.spending.purchaseCount}{' '}
            {monthAggregate.spending.purchaseCount === 1 ? 'acquisto' : 'acquisti'}
          </span>
        </div>
        <div className="kpi-box">
          <span className="kpi-label">Budget mese</span>
          <span className="kpi-value">
            {monthAggregate.budgetStatus.limitEur
              ? formatEuro(monthAggregate.budgetStatus.limitEur)
              : '—'}
          </span>
          <span className="muted" style={{ fontSize: '0.72rem' }}>
            {monthAggregate.budgetStatus.status === 'exceeded'
              ? `Oltre di ${formatEuro(monthAggregate.budgetStatus.overshootEur)}`
              : monthAggregate.budgetStatus.percentUsed !== null
                ? `${Math.round(monthAggregate.budgetStatus.percentUsed)}% usato`
                : 'Nessun limite'}
          </span>
        </div>
      </div>

      {/* Griglia calendario Lun–Dom */}
      <div className="card stack-sm">
        <div className="row-between">
          <div className="row" style={{ gap: 8 }}>
            <Calendar size={18} color="var(--forest)" />
            <h2 className="card-title">{formatMonthTitle(monthCursor.year, monthCursor.month0)}</h2>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              aria-label="Mese precedente"
              onClick={() =>
                setMonthCursor((c) =>
                  c.month0 === 0
                    ? { year: c.year - 1, month0: 11 }
                    : { year: c.year, month0: c.month0 - 1 },
                )
              }
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              className="btn btn-sm btn-soft"
              onClick={() => {
                const [y, m] = todayIso.split('-').map(Number);
                setMonthCursor({ year: y, month0: (m || 1) - 1 });
                setSelectedMonthDay(todayIso);
              }}
            >
              Oggi
            </button>
            <button
              type="button"
              className="btn btn-sm"
              aria-label="Mese successivo"
              onClick={() =>
                setMonthCursor((c) =>
                  c.month0 === 11
                    ? { year: c.year + 1, month0: 0 }
                    : { year: c.year, month0: c.month0 + 1 },
                )
              }
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>

        <div className="calendar-grid">
          {WEEKDAY_SHORT_IT.map((wd) => (
            <div
              key={wd}
              className="muted"
              style={{ textAlign: 'center', fontWeight: 700, fontSize: '0.74rem', paddingBottom: 4 }}
            >
              {wd}
            </div>
          ))}
          {monthCells.map((cell) => {
            const sum = monthDaySummaries.get(cell.isoDate);
            const dotColor =
              sum?.status === 'complete'
                ? 'var(--forest)'
                : sum?.status === 'partial'
                  ? 'var(--amber)'
                  : sum?.status === 'logged_without_plan'
                    ? '#3B7A8C'
                    : sum?.status === 'skipped'
                      ? 'var(--terracotta)'
                      : 'transparent';
            return (
              <button
                key={cell.isoDate}
                type="button"
                className={`calendar-cell${cell.inCurrentMonth ? '' : ' outside'}${
                  selectedMonthDay === cell.isoDate ? ' selected' : ''
                }`}
                onClick={() => setSelectedMonthDay(cell.isoDate)}
                aria-label={`${formatItalianLongDate(cell.isoDate)}, ${sum?.consumedCount ?? 0} pasti registrati`}
              >
                <span className="tnum" style={{ fontWeight: cell.isoDate === todayIso ? 800 : 600 }}>
                  {cell.dayNumber}
                </span>
                <div className="row" style={{ gap: 3 }}>
                  <span className="calendar-dot" style={{ background: dotColor }} />
                  {sum?.hasEatingOut && (
                    <UtensilsCrossed size={10} color="var(--terracotta)" aria-label="Fuori casa" />
                  )}
                </div>
              </button>
            );
          })}
        </div>

        <div className="row-wrap" style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
          <span className="row" style={{ gap: 5 }}>
            <span className="calendar-dot" style={{ background: 'var(--forest)' }} /> Completo
          </span>
          <span className="row" style={{ gap: 5 }}>
            <span className="calendar-dot" style={{ background: 'var(--amber)' }} /> Parziale
          </span>
          <span className="row" style={{ gap: 5 }}>
            <span className="calendar-dot" style={{ background: '#3B7A8C' }} /> Senza piano
          </span>
          <span className="row" style={{ gap: 5 }}>
            <span className="calendar-dot" style={{ background: 'var(--terracotta)' }} /> Saltato esplicitamente
          </span>
          <span className="row" style={{ gap: 4 }}>
            <UtensilsCrossed size={11} color="var(--terracotta)" /> Fuori casa
          </span>
          <span className="muted">· Giorni futuri o precedenti al piano non sono mai marcati saltati.</span>
        </div>
      </div>

      {/* Dettaglio giorno selezionato */}
      {selectedDaySummary && (
        <section className="card stack-sm" aria-label="Dettaglio giorno selezionato">
          <div className="row-between" style={{ flexWrap: 'wrap' }}>
            <div>
              <h3 className="card-title">{formatItalianLongDate(selectedMonthDay)}</h3>
              <p className="muted tnum" style={{ marginTop: 2 }}>
                Pasti registrati: <strong>{selectedDaySummary.consumedCount}</strong>
                {selectedDaySummary.plannedCount > 0
                  ? ` su ${selectedDaySummary.plannedCount} previsti`
                  : ''}
                {selectedDaySummary.skippedCount > 0
                  ? ` · ${selectedDaySummary.skippedCount} saltati`
                  : ''}
                {selectedDaySummary.hasEatingOut ? ' · include fuori casa' : ''}
              </p>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <span className="badge">
                {selectedDaySummary.status === 'complete'
                  ? 'Completo'
                  : selectedDaySummary.status === 'partial'
                    ? 'Parziale'
                    : selectedDaySummary.status === 'logged_without_plan'
                      ? 'Registrato senza piano'
                      : selectedDaySummary.status === 'skipped'
                        ? 'Saltato'
                        : selectedDaySummary.status === 'future'
                          ? 'Giorno futuro'
                          : selectedDaySummary.status === 'before_plan'
                            ? 'Prima del piano'
                            : 'Non registrato'}
              </span>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={() =>
                  onOpenMealLogSheet({ kind: 'free_log', dateIso: selectedMonthDay })
                }
              >
                <Plus size={14} /> Registra pasto
              </button>
            </div>
          </div>

          <div className="grid-2">
            <div className="kpi-box">
              <span className="kpi-label">Registrato reale</span>
              <span className="kpi-value" style={{ fontSize: '1.02rem' }}>
                {selectedDaySummary.logged ? formatKcal(selectedDaySummary.logged.kcal) : 'Non registrato (—)'}
              </span>
              {selectedDaySummary.logged && (
                <span className="muted tnum" style={{ fontSize: '0.76rem' }}>
                  P {formatGrams(selectedDaySummary.logged.protein_g)} · C{' '}
                  {formatGrams(selectedDaySummary.logged.carbohydrate_g)} · G{' '}
                  {formatGrams(selectedDaySummary.logged.fat_g)} · Fibre{' '}
                  {formatGrams(selectedDaySummary.logged.fibre_g)}
                </span>
              )}
            </div>

            <div className="kpi-box">
              <span className="kpi-label">Acquisti datati del giorno</span>
              <span className="kpi-value" style={{ fontSize: '1.02rem' }}>
                {selectedDayPurchases.length > 0
                  ? formatEuro(selectedDayPurchases.reduce((s, p) => s + p.total_eur, 0))
                  : '—'}
              </span>
              <span className="muted" style={{ fontSize: '0.76rem' }}>
                {selectedDayPurchases.length > 0
                  ? selectedDayPurchases.map((p) => p.store_name_snapshot || p.purchase_kind).join(', ')
                  : 'Nessun acquisto in questa data'}
              </span>
            </div>
          </div>

          {selectedDayLogs.length > 0 && (
            <div className="stack-xs">
              {selectedDayLogs.map((l) => (
                <div
                  key={l.id}
                  className="card card-strong row-between"
                  style={{ padding: '8px 11px', borderRadius: 11, fontSize: '0.84rem' }}
                >
                  <div>
                    <span className="badge" style={{ marginRight: 6 }}>
                      {SLOT_LABELS_IT[l.slot_type] ?? l.slot_type}
                    </span>
                    <strong>{l.title_snapshot}</strong>
                  </div>
                  <span className="tnum muted">
                    {l.status === 'skipped' ? 'Saltato' : formatKcal(l.kcal_snapshot)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
