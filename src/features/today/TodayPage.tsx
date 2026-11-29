import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Dumbbell,
  Edit3,
  FileSpreadsheet,
  Plus,
  Sparkles,
  Star,
  Trash2,
  Utensils,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import {
  addDays,
  formatItalianDayMonth,
  formatItalianLongDate,
  getCurrentTimeHHMM,
  getGreetingForTime,
  getMondayOfWeek,
  getWeekDates,
  SLOT_LABELS_IT,
} from '../../domain/dates';
import {
  addMacros,
  computeDaySummary,
  computeIngredientTotals,
  computeRecipeTotals,
  emptyMacros,
} from '../../domain/nutrition';
import { computeActualSpending } from '../../domain/shopping';
import { computeSessionSummary } from '../../domain/workouts';
import { formatEuro, formatGrams, formatKcal, formatNumber } from '../../domain/format';
import { generateUuid } from '../../offline/idbStore';
import type { PlannedMeal } from '../../domain/types';
import { PrivateMediaImage } from '../../components/PrivateMediaImage';
import { MealAlternativesChips } from '../../components/MealAlternativesChips';
import { MealLogSheet, type MealLogSheetMode } from './MealLogSheet';
import { WaterCard } from './WaterCard';

export function TodayPage() {
  const {
    dataset,
    foodsById,
    recipesById,
    ingredientsByRecipeId,
    activeTarget,
    todayIso,
    timezone,
    updatePlannedMeal,
    logMeal,
    deleteMealLog,
    upsertDayActivity,
    showToast,
  } = useApp();

  const [selectedDate, setSelectedDate] = useState(todayIso);
  const [weekMonday, setWeekMonday] = useState(() => getMondayOfWeek(todayIso));
  const [showWeeklySummary, setShowWeeklySummary] = useState(() => {
    // Messo in evidenza la domenica come da specifica
    const wd = new Date().getDay();
    return wd === 0;
  });
  const [weeklyScope, setWeeklyScope] = useState<'to_today' | 'full_week'>('to_today');
  const [sheetMode, setSheetMode] = useState<MealLogSheetMode | null>(null);
  const [loggingPlannedId, setLoggingPlannedId] = useState<string | null>(null);
  // Mappa chiave mutazione stabile per singolo tap così doppio tap rapido invia lo stesso UUID
  const inflightMutationRef = useRef<Map<string, string>>(new Map());

  const activePlan = useMemo(
    () => (dataset?.mealPlans ?? []).find((p) => p.is_active) ?? dataset?.mealPlans[0] ?? null,
    [dataset?.mealPlans],
  );

  const dayPlannedMeals = useMemo(
    () =>
      (dataset?.plannedMeals ?? [])
        .filter((pm) => pm.plan_date === selectedDate && (!activePlan || pm.meal_plan_id === activePlan.id))
        .sort((a, b) => a.slot_order - b.slot_order),
    [dataset?.plannedMeals, selectedDate, activePlan],
  );

  const dayMealLogs = useMemo(
    () =>
      (dataset?.mealLogs ?? [])
        .filter((l) => l.log_date === selectedDate)
        .sort((a, b) => a.logged_at.localeCompare(b.logged_at)),
    [dataset?.mealLogs, selectedDate],
  );

  const daySummary = useMemo(
    () =>
      computeDaySummary({
        date: selectedDate,
        todayIso,
        planStartDate: activePlan?.start_date ?? null,
        plannedMeals: dayPlannedMeals,
        mealLogs: dayMealLogs,
        recipesById,
        ingredientsByRecipeId,
        foodsById,
      }),
    [selectedDate, todayIso, activePlan, dayPlannedMeals, dayMealLogs, recipesById, ingredientsByRecipeId, foodsById],
  );

  // Trova il prossimo pasto pianificato non ancora confermato né saltato
  const nextPlannedMeal = useMemo(() => {
    const handledPlannedIds = new Set(
      dayMealLogs.map((l) => l.planned_meal_id).filter((id): id is string => Boolean(id)),
    );
    return dayPlannedMeals.find((pm) => !handledPlannedIds.has(pm.id)) ?? null;
  }, [dayPlannedMeals, dayMealLogs]);

  const nextMealRecipe = nextPlannedMeal?.recipe_id
    ? recipesById.get(nextPlannedMeal.recipe_id) ?? null
    : null;
  const nextMealIngredients = nextMealRecipe
    ? ingredientsByRecipeId.get(nextMealRecipe.id) ?? []
    : [];
  const nextMealTotals = nextMealRecipe
    ? computeRecipeTotals(nextMealRecipe, nextMealIngredients, foodsById, nextPlannedMeal?.servings ?? 1)
    : null;

  const dayContext = dayPlannedMeals[0]?.day_context || null;
  const greeting = getGreetingForTime(getCurrentTimeHHMM(timezone));
  const displayName = dataset?.profile.display_name?.trim();

  // Riepilogo settimanale (Lun–Dom) con distinzione copertura giorni registrati e spesa reale (D15)
  const weeklyStats = useMemo(() => {
    const dates = getWeekDates(weekMonday);
    const activeDates =
      weeklyScope === 'to_today' ? dates.filter((d) => d <= todayIso) : dates;

    let plannedAll = emptyMacros();
    let plannedScoped = emptyMacros();
    let plannedOnlyLoggedDays = emptyMacros();
    let loggedSum = emptyMacros();
    let loggedDays = 0;
    let loggedMealsCount = 0;
    let plannedDaysCount = 0;

    for (const d of dates) {
      const pms = (dataset?.plannedMeals ?? []).filter(
        (pm) => pm.plan_date === d && (!activePlan || pm.meal_plan_id === activePlan.id),
      );
      const logs = (dataset?.mealLogs ?? []).filter((l) => l.log_date === d);
      const sum = computeDaySummary({
        date: d,
        todayIso,
        planStartDate: activePlan?.start_date ?? null,
        plannedMeals: pms,
        mealLogs: logs,
        recipesById,
        ingredientsByRecipeId,
        foodsById,
      });

      if (sum.planned) {
        plannedAll = addMacros(plannedAll, sum.planned);
        plannedDaysCount += 1;
        if (activeDates.includes(d)) {
          plannedScoped = addMacros(plannedScoped, sum.planned);
        }
      }
      if (sum.logged && activeDates.includes(d)) {
        loggedSum = addMacros(loggedSum, sum.logged);
        if (sum.planned) {
          plannedOnlyLoggedDays = addMacros(plannedOnlyLoggedDays, sum.planned);
        }
        loggedDays += 1;
        loggedMealsCount += sum.consumedCount;
      }
    }

    const scopeEnd =
      weeklyScope === 'to_today' && dates[6] > todayIso ? todayIso : dates[6];
    const effectiveEnd = scopeEnd >= dates[0] ? scopeEnd : dates[6];
    const weeklyPurchases = computeActualSpending({
      purchases: dataset?.purchases ?? [],
      purchaseItems: dataset?.purchaseItems ?? [],
      startDate: dates[0],
      endDate: effectiveEnd,
      includeRestaurant: false,
    });

    // Allenamenti e volume reale della settimana (M3)
    const weekSessions = (dataset?.workoutSessions ?? []).filter(
      (s) =>
        s.session_date >= dates[0] &&
        s.session_date <= effectiveEnd &&
        (s.status === 'completed' || s.status === 'in_progress' || s.status === 'paused'),
    );
    const allSets = dataset?.workoutSets ?? [];
    let weeklyVolumeKg = 0;
    let completedWorkouts = 0;
    for (const s of weekSessions) {
      const sum = computeSessionSummary(s, allSets);
      if (sum.confirmedSetsCount > 0) {
        weeklyVolumeKg += sum.externalVolumeKg;
        completedWorkouts += 1;
      }
    }

    // Andamento peso reale nella settimana (mai zero se manca!)
    const weekWeights = (dataset?.bodyMeasurements ?? [])
      .filter(
        (m) =>
          m.weight_kg !== null &&
          m.measure_date >= dates[0] &&
          m.measure_date <= effectiveEnd,
      )
      .sort((a, b) => a.measure_date.localeCompare(b.measure_date));
    const latestWeekWeight =
      weekWeights.length > 0 ? weekWeights[weekWeights.length - 1].weight_kg : null;
    const weightDeltaWeek =
      weekWeights.length >= 2 && weekWeights[0].weight_kg !== null && latestWeekWeight !== null
        ? Math.round((latestWeekWeight - weekWeights[0].weight_kg) * 100) / 100
        : null;

    return {
      dates,
      scopedDaysCount: activeDates.length,
      plannedDaysCount,
      loggedDays,
      loggedMealsCount,
      plannedAll,
      plannedScoped,
      plannedOnlyLoggedDays,
      loggedSum,
      weeklyPurchases,
      completedWorkouts,
      weeklyVolumeKg: Math.round(weeklyVolumeKg * 10) / 10,
      latestWeekWeight,
      weightDeltaWeek,
    };
  }, [weekMonday, weeklyScope, todayIso, dataset, activePlan, recipesById, ingredientsByRecipeId, foodsById]);

  // Priorità del giorno da Giornata (max 3) e stato allenamento del giorno (M3)
  const dayPriorities = useMemo(
    () =>
      (dataset?.dayActivities ?? [])
        .filter((a) => a.activity_date === selectedDate && a.is_priority)
        .sort((a, b) => (a.priority_rank ?? 99) - (b.priority_rank ?? 99) || a.sort_order - b.sort_order)
        .slice(0, 3),
    [dataset?.dayActivities, selectedDate],
  );

  const selectedWeekdayIdx = useMemo(() => {
    const [y, m, d] = selectedDate.split('-').map(Number);
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return wd === 0 ? 6 : wd - 1;
  }, [selectedDate]);

  const todayWorkoutStatus = useMemo(() => {
    const sessions = dataset?.workoutSessions ?? [];
    const sets = dataset?.workoutSets ?? [];
    const active = sessions.find((s) => s.status === 'in_progress' || s.status === 'paused') ?? null;
    const doneToday = sessions.find((s) => s.session_date === selectedDate && s.status === 'completed') ?? null;
    const scheduledTpl =
      (dataset?.workoutTemplates ?? []).find(
        (t) => t.is_active && t.weekdays.includes(selectedWeekdayIdx),
      ) ?? null;
    return {
      active,
      doneToday,
      doneSummary: doneToday ? computeSessionSummary(doneToday, sets) : null,
      scheduledTpl,
    };
  }, [dataset?.workoutSessions, dataset?.workoutSets, dataset?.workoutTemplates, selectedDate, selectedWeekdayIdx]);

  async function handleConfirmAsPlanned(pm: PlannedMeal) {
    if (loggingPlannedId === pm.id) return; // Guardia immediata doppio tap UI
    const rec = pm.recipe_id ? recipesById.get(pm.recipe_id) : null;
    if (!rec) {
      setSheetMode({ kind: 'planned_modify', plannedMeal: pm });
      return;
    }

    let mutationId = inflightMutationRef.current.get(pm.id);
    if (!mutationId) {
      mutationId = generateUuid();
      inflightMutationRef.current.set(pm.id, mutationId);
    }

    setLoggingPlannedId(pm.id);
    try {
      const ings = ingredientsByRecipeId.get(rec.id) ?? [];
      const totals = computeRecipeTotals(rec, ings, foodsById, pm.servings);
      const scale = pm.servings / (rec.servings > 0 ? rec.servings : 1);
      const items = ings
        .map((ing) => {
          const food = foodsById.get(ing.food_id);
          if (!food) return null;
          const res = computeIngredientTotals(food, ing.quantity * scale, ing.unit);
          return {
            food_id: food.id,
            food_name_snapshot: food.name,
            quantity: ing.quantity * scale,
            unit: ing.unit,
            kcal_snapshot: res.macros.kcal,
            protein_g_snapshot: res.macros.protein_g,
            carbohydrate_g_snapshot: res.macros.carbohydrate_g,
            fat_g_snapshot: res.macros.fat_g,
            fibre_g_snapshot: res.macros.fibre_g,
            estimated_cost_eur_snapshot: res.estimatedCostEur,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const { deduplicated } = await logMeal(
        {
          log_date: pm.plan_date,
          slot_type: pm.slot_type,
          status: 'consumed',
          source_kind: rec.is_manual_estimate ? 'eating_out' : 'planned',
          planned_meal_id: pm.id,
          is_extra_portion: false,
          recipe_id: rec.id,
          servings: pm.servings,
          title_snapshot: pm.custom_title?.trim() || rec.name,
          kcal_snapshot: totals.kcal,
          protein_g_snapshot: totals.protein_g,
          carbohydrate_g_snapshot: totals.carbohydrate_g,
          fat_g_snapshot: totals.fat_g,
          fibre_g_snapshot: totals.fibre_g,
          estimated_cost_eur_snapshot: totals.planned_cost_eur,
          is_estimate: rec.is_manual_estimate,
          items,
        },
        mutationId,
      );
      const loggedTitle = pm.custom_title?.trim() || rec.name;
      showToast(
        deduplicated
          ? 'Pasto già registrato: nessun duplicato creato.'
          : `${loggedTitle} registrato come pianificato.`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore nella registrazione pasto.', 'error');
    } finally {
      inflightMutationRef.current.delete(pm.id);
      setLoggingPlannedId(null);
    }
  }

  return (
    <div className="stack-md">
      {/* Intestazione giorno */}
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div className="stack-xs">
          <div className="row-wrap" style={{ gap: 8 }}>
            <h1 className="page-title">
              {greeting}
              {displayName ? `, ${displayName}` : ''}
            </h1>
            {dayContext && <span className="badge badge-forest">{dayContext}</span>}
          </div>
          <p className="subtitle">{formatItalianLongDate(selectedDate)}</p>
        </div>

        {/* Selettore data rapida */}
        <div className="row" style={{ gap: 6 }}>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Giorno precedente"
            onClick={() => setSelectedDate((d) => addDays(d, -1))}
            style={{ minWidth: 40, padding: '0 8px' }}
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            className={`btn btn-sm${selectedDate === todayIso ? ' btn-soft' : ''}`}
            onClick={() => setSelectedDate(todayIso)}
          >
            {selectedDate === todayIso ? 'Oggi' : formatItalianDayMonth(selectedDate)}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Giorno successivo"
            onClick={() => setSelectedDate((d) => addDays(d, 1))}
            style={{ minWidth: 40, padding: '0 8px' }}
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>

      {/* Azioni rapide */}
      <div className="chip-row" role="region" aria-label="Azioni rapide">
        <button
          type="button"
          className="chip active"
          onClick={() => setSheetMode({ kind: 'free_log', dateIso: selectedDate })}
        >
          <Plus size={15} /> Registra pasto
        </button>
        <Link to="/corpo" className="chip">
          <Activity size={15} /> Registra misura
        </Link>
        <Link to="/allenamento" className="chip">
          <Dumbbell size={15} /> Allenamento
        </Link>
        <Link to="/documenti" className="chip">
          <FileSpreadsheet size={15} /> Importa Excel
        </Link>
        <Link to="/alimentazione" className="chip">
          <Utensils size={15} /> Piano settimana
        </Link>
        <button
          type="button"
          className={`chip${showWeeklySummary ? ' active' : ''}`}
          onClick={() => setShowWeeklySummary((v) => !v)}
        >
          <CalendarDays size={15} /> Riepilogo settimana
        </button>
      </div>

      {/* Riepilogo settimanale (sempre accessibile, aperto di default la domenica) */}
      {showWeeklySummary && (
        <section className="card card-strong stack-sm" aria-label="Riepilogo settimanale">
          <div className="row-between" style={{ flexWrap: 'wrap' }}>
            <div>
              <h2 className="card-title">Riepilogo settimana (Lun–Dom)</h2>
              <p className="muted">
                {formatItalianDayMonth(weeklyStats.dates[0])} –{' '}
                {formatItalianDayMonth(weeklyStats.dates[6])} · Copertura:{' '}
                <strong className="tnum">
                  {weeklyStats.loggedDays}/{weeklyStats.scopedDaysCount} giorni registrati
                </strong>
              </p>
            </div>
            <div className="row" style={{ gap: 4 }}>
              <button
                type="button"
                className="btn btn-sm"
                aria-label="Settimana precedente"
                onClick={() => setWeekMonday((m) => addDays(m, -7))}
                style={{ minWidth: 38, padding: '0 8px' }}
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                className="btn btn-sm"
                aria-label="Settimana successiva"
                onClick={() => setWeekMonday((m) => addDays(m, 7))}
                style={{ minWidth: 38, padding: '0 8px' }}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>

          <div className="tabs-bar" style={{ maxWidth: 340 }}>
            <button
              type="button"
              className={`tab-btn${weeklyScope === 'to_today' ? ' active' : ''}`}
              onClick={() => setWeeklyScope('to_today')}
            >
              Fino a oggi
            </button>
            <button
              type="button"
              className={`tab-btn${weeklyScope === 'full_week' ? ' active' : ''}`}
              onClick={() => setWeeklyScope('full_week')}
            >
              Settimana intera
            </button>
          </div>

          <div className="kpi-grid kpi-grid-4">
            <div className="kpi-box">
              <span className="kpi-label">Energia (reale / previsto)</span>
              <span className="kpi-value">
                {weeklyStats.loggedDays > 0 ? formatNumber(Math.round(weeklyStats.loggedSum.kcal), 0) : '—'}
                <span className="muted" style={{ fontSize: '0.82rem', fontWeight: 500 }}>
                  {' '}
                  / {formatNumber(Math.round(weeklyStats.plannedScoped.kcal), 0)} kcal
                </span>
              </span>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Proteine (reale / previsto)</span>
              <span className="kpi-value">
                {weeklyStats.loggedDays > 0 ? `${formatNumber(weeklyStats.loggedSum.protein_g, 0)} g` : '—'}
                <span className="muted" style={{ fontSize: '0.82rem', fontWeight: 500 }}>
                  {' '}
                  / {formatNumber(weeklyStats.plannedScoped.protein_g, 0)} g
                </span>
              </span>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Allenamenti / Volume</span>
              <span className="kpi-value" style={{ fontSize: '0.98rem' }}>
                {weeklyStats.completedWorkouts} · {formatNumber(weeklyStats.weeklyVolumeKg, 0)} kg
              </span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                Pasti registrati: {weeklyStats.loggedMealsCount}
              </span>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Acquisti reali / Peso</span>
              <span className="kpi-value" style={{ fontSize: '0.98rem' }}>
                {formatEuro(weeklyStats.weeklyPurchases.groceryNetEur)} ·{' '}
                {weeklyStats.latestWeekWeight !== null
                  ? `${formatNumber(weeklyStats.latestWeekWeight, 1)} kg`
                  : '—'}
              </span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                {weeklyStats.weeklyPurchases.purchaseCount} acquisti
                {weeklyStats.weeklyPurchases.restaurantEur > 0
                  ? ` (+ ${formatEuro(weeklyStats.weeklyPurchases.restaurantEur)} ristor.)`
                  : ''}{' '}
                ·{' '}
                {weeklyStats.latestWeekWeight !== null
                  ? weeklyStats.weightDeltaWeek !== null
                    ? `Δ ${weeklyStats.weightDeltaWeek >= 0 ? '+' : ''}${formatNumber(weeklyStats.weightDeltaWeek, 1)} kg`
                    : '1 pesata nella sett.'
                  : 'Nessun peso registrato'}
              </span>
            </div>
          </div>

          {weeklyStats.loggedDays > 0 && weeklyStats.loggedDays < weeklyStats.scopedDaysCount && (
            <div className="callout tnum">
              <strong>Confronto equo sui soli {weeklyStats.loggedDays} giorni registrati:</strong>{' '}
              {formatKcal(weeklyStats.loggedSum.kcal)} reali contro{' '}
              {formatKcal(weeklyStats.plannedOnlyLoggedDays.kcal)} previsti in quegli stessi giorni. I restanti{' '}
              {weeklyStats.scopedDaysCount - weeklyStats.loggedDays} giorni non registrati non vengono conteggiati come
              zero calorie.
            </div>
          )}

          {weeklyStats.loggedDays === 0 && (
            <p className="muted">
              Nessun giorno registrato in questo intervallo: i giorni senza registrazioni non equivalgono a zero calorie.
            </p>
          )}
        </section>
      )}

      {/* Griglia principale Oggi */}
      <div className="grid-today">
        {/* Colonna sinistra: Prossimo pasto + Diario reale */}
        <div className="stack-md">
          {/* Prossimo pasto */}
          <section className="card card-accent stack-sm" aria-label="Prossimo pasto">
            <div className="row-between">
              <div className="row" style={{ gap: 8 }}>
                <Sparkles size={18} color="var(--forest)" />
                <h2 className="card-title">Prossimo pasto</h2>
              </div>
              {nextPlannedMeal && (
                <span className="badge badge-forest tnum">
                  <Clock size={12} /> {nextPlannedMeal.scheduled_time || '—'} ·{' '}
                  {SLOT_LABELS_IT[nextPlannedMeal.slot_type]}
                </span>
              )}
            </div>

            {nextPlannedMeal && nextMealRecipe && nextMealTotals ? (
              <div className="stack-sm">
                <div>
                  <div className="row-wrap" style={{ gap: 6 }}>
                    {nextMealRecipe.external_source_id && (
                      <span className="badge">{nextMealRecipe.external_source_id}</span>
                    )}
                    <h3 style={{ fontSize: '1.14rem', fontWeight: 800 }}>
                      {nextPlannedMeal.custom_title?.trim() || nextMealRecipe.name}
                    </h3>
                  </div>

                  <div className="row-wrap" style={{ marginTop: 6 }}>
                    <span className="badge badge-forest tnum">{formatKcal(nextMealTotals.kcal)}</span>
                    <span className="badge tnum">P {formatGrams(nextMealTotals.protein_g)}</span>
                    <span className="badge tnum">C {formatGrams(nextMealTotals.carbohydrate_g)}</span>
                    <span className="badge tnum">G {formatGrams(nextMealTotals.fat_g)}</span>
                    <span className="badge tnum">Fibre {formatGrams(nextMealTotals.fibre_g)}</span>
                    <span className="badge">{nextMealRecipe.logistics_label}</span>
                    {nextMealRecipe.is_manual_estimate && nextMealTotals.planned_cost_eur > 0 && (
                      <span className="badge badge-amber">
                        Stima separata {formatEuro(nextMealTotals.planned_cost_eur)}
                      </span>
                    )}
                  </div>
                </div>

                <MealAlternativesChips
                  plannedMeal={nextPlannedMeal}
                  baseTitle={nextMealRecipe.name}
                  onChangeSelection={(patch, chosenLabel) => {
                    void updatePlannedMeal(nextPlannedMeal.id, patch).then(() =>
                      showToast(`Opzione scelta per oggi: ${chosenLabel}`),
                    );
                  }}
                />

                {nextMealIngredients.length > 0 ? (
                  <ul
                    style={{
                      margin: 0,
                      paddingLeft: 18,
                      fontSize: '0.86rem',
                      color: 'var(--text-secondary)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 3,
                    }}
                  >
                    {nextMealIngredients.map((ing) => {
                      const food = foodsById.get(ing.food_id);
                      const qty = ing.quantity * (nextPlannedMeal.servings || 1);
                      return (
                        <li key={ing.id}>
                          <strong style={{ color: 'var(--text)' }}>{food?.name ?? 'Alimento'}</strong>{' '}
                          <span className="tnum">
                            {formatNumber(qty, 1)} {ing.unit}
                          </span>{' '}
                          <span className="muted">({ing.prep_state})</span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  nextMealRecipe.preparation_notes && (
                    <p className="subtitle">{nextMealRecipe.preparation_notes}</p>
                  )
                )}

                <div className="form-grid-2" style={{ marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={loggingPlannedId === nextPlannedMeal.id}
                    onClick={() => void handleConfirmAsPlanned(nextPlannedMeal)}
                  >
                    <Check size={17} />
                    <span>
                      {loggingPlannedId === nextPlannedMeal.id
                        ? 'Registrazione...'
                        : 'Registra come pianificato'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      setSheetMode({ kind: 'planned_modify', plannedMeal: nextPlannedMeal })
                    }
                  >
                    <Edit3 size={16} />
                    <span>Modifica / Fuori casa</span>
                  </button>
                </div>
              </div>
            ) : dayPlannedMeals.length > 0 ? (
              <div className="callout callout-forest">
                Tutti i {dayPlannedMeals.length} pasti previsti per questa giornata sono stati registrati o
                contrassegnati. Puoi comunque aggiungere un pasto extra dal pulsante in alto.
              </div>
            ) : (
              <div className="empty-state" style={{ padding: '16px 8px' }}>
                <p className="subtitle">
                  Nessun pasto pianificato per il {formatItalianDayMonth(selectedDate)}.
                </p>
                <p className="muted" style={{ maxWidth: 420 }}>
                  Non hai ancora un piano alimentare da caricare? Puoi compilarne uno temporaneo in{' '}
                  <strong>Alimentazione</strong> con i tuoi pasti abituali prima di stilarne uno nuovo
                  con un professionista, oppure registrare liberamente nel diario.
                </p>
                <div className="row-wrap" style={{ justifyContent: 'center' }}>
                  <Link to="/documenti" className="btn btn-primary btn-sm">
                    <FileSpreadsheet size={16} /> Importa Excel
                  </Link>
                  <Link to="/alimentazione" className="btn btn-soft btn-sm">
                    Compila piano temporaneo
                  </Link>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setSheetMode({ kind: 'free_log', dateIso: selectedDate })}
                  >
                    <Plus size={16} /> Registra pasto libero
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Pasti registrati oggi (Diario reale separato dal piano) */}
          <section className="card stack-sm" aria-label="Pasti registrati oggi">
            <div className="row-between">
              <h2 className="card-title">Diario reale del giorno</h2>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSheetMode({ kind: 'free_log', dateIso: selectedDate })}
              >
                <Plus size={15} /> Aggiungi
              </button>
            </div>

            {dayMealLogs.length === 0 ? (
              <div className="callout">
                <strong>Non registrato.</strong> Un pasto nel piano non viene contato come consumato finché non lo
                confermi. Nessun valore è stato impostato a zero calorie.
              </div>
            ) : (
              <div className="stack-sm">
                {dayMealLogs.map((log) => (
                  <article
                    key={log.id}
                    className="card card-strong stack-xs"
                    style={{ padding: '12px 14px', borderRadius: 14 }}
                  >
                    <div className="row-between" style={{ alignItems: 'flex-start' }}>
                      <div className="stack-xs" style={{ gap: 4 }}>
                        <div className="row-wrap" style={{ gap: 6 }}>
                          <span className="badge">{SLOT_LABELS_IT[log.slot_type] ?? log.slot_type}</span>
                          {log.status === 'skipped' ? (
                            <span className="badge badge-amber">Saltato</span>
                          ) : log.source_kind === 'eating_out' || log.is_estimate ? (
                            <span className="badge badge-amber">Fuori casa · stima</span>
                          ) : log.source_kind === 'modified' ? (
                            <span className="badge badge-forest">Modificato</span>
                          ) : (
                            <span className="badge badge-forest">Registrato</span>
                          )}
                          {log.is_extra_portion && (
                            <span className="badge badge-terracotta">2ª porzione</span>
                          )}
                        </div>
                        <strong style={{ fontSize: '0.96rem' }}>{log.title_snapshot}</strong>
                      </div>
                      <div className="row" style={{ gap: 4 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          aria-label={`Modifica ${log.title_snapshot}`}
                          onClick={() => setSheetMode({ kind: 'edit_log', mealLog: log })}
                          style={{ minWidth: 36, padding: '0 8px' }}
                        >
                          <Edit3 size={15} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          aria-label={`Elimina ${log.title_snapshot}`}
                          onClick={() => {
                            void deleteMealLog(log.id).then(() =>
                              showToast('Registrazione rimossa dal diario.'),
                            );
                          }}
                          style={{ minWidth: 36, padding: '0 8px', color: 'var(--danger)' }}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>

                    {log.status === 'consumed' && (
                      <div className="row-between tnum" style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                        <span>
                          <strong>{formatKcal(log.kcal_snapshot)}</strong> · P{' '}
                          {formatGrams(log.protein_g_snapshot)} · C{' '}
                          {formatGrams(log.carbohydrate_g_snapshot)} · G{' '}
                          {formatGrams(log.fat_g_snapshot)} · Fibre{' '}
                          {formatGrams(log.fibre_g_snapshot)}
                        </span>
                        {log.servings !== 1 && <span>{formatNumber(log.servings, 2)}×</span>}
                      </div>
                    )}

                    {log.photo_storage_path && (
                      <PrivateMediaImage
                        storagePath={log.photo_storage_path}
                        alt={`Foto pasto ${log.title_snapshot}`}
                        height={120}
                      />
                    )}

                    {log.planned_meal_id && log.status === 'consumed' && !log.is_extra_portion && (
                      <div>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ paddingLeft: 0, minHeight: 30, fontSize: '0.78rem' }}
                          onClick={() => {
                            const pm = dayPlannedMeals.find((p) => p.id === log.planned_meal_id);
                            if (pm) {
                              setSheetMode({
                                kind: 'planned_modify',
                                plannedMeal: pm,
                                isExtraPortion: true,
                              });
                            }
                          }}
                        >
                          + Registra seconda porzione esplicita
                        </button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Colonna destra: Previsto vs Reale vs Obiettivo + Acqua + Sezioni collegate */}
        <div className="stack-md">
          {/* Tabella Macro */}
          <section className="card stack-sm" aria-label="Riepilogo nutrienti del giorno">
            <div className="row-between">
              <h2 className="card-title">Previsto, reale e obiettivo</h2>
              <span className="badge">
                {daySummary.status === 'not_logged'
                  ? 'Non registrato'
                  : daySummary.status === 'complete'
                    ? 'Completo'
                    : daySummary.status === 'partial'
                      ? 'Parziale'
                      : daySummary.status === 'skipped'
                        ? 'Saltato'
                        : daySummary.status === 'logged_without_plan'
                          ? 'Senza piano'
                          : 'Pianificato'}
              </span>
            </div>

            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Nutriente</th>
                    <th className="num-col">Previsto</th>
                    <th className="num-col">Registrato</th>
                    <th className="num-col">Obiettivo</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Energia</td>
                    <td className="num-col">{formatKcal(daySummary.planned?.kcal)}</td>
                    <td className="num-col">
                      <strong>{daySummary.logged ? formatKcal(daySummary.logged.kcal) : '—'}</strong>
                    </td>
                    <td className="num-col">{formatKcal(activeTarget?.kcal)}</td>
                  </tr>
                  <tr>
                    <td>Proteine</td>
                    <td className="num-col">{formatGrams(daySummary.planned?.protein_g)}</td>
                    <td className="num-col">
                      <strong>{daySummary.logged ? formatGrams(daySummary.logged.protein_g) : '—'}</strong>
                    </td>
                    <td className="num-col">{formatGrams(activeTarget?.protein_g)}</td>
                  </tr>
                  <tr>
                    <td>Carboidrati</td>
                    <td className="num-col">{formatGrams(daySummary.planned?.carbohydrate_g)}</td>
                    <td className="num-col">
                      <strong>{daySummary.logged ? formatGrams(daySummary.logged.carbohydrate_g) : '—'}</strong>
                    </td>
                    <td className="num-col">{formatGrams(activeTarget?.carbohydrate_g)}</td>
                  </tr>
                  <tr>
                    <td>Grassi</td>
                    <td className="num-col">{formatGrams(daySummary.planned?.fat_g)}</td>
                    <td className="num-col">
                      <strong>{daySummary.logged ? formatGrams(daySummary.logged.fat_g) : '—'}</strong>
                    </td>
                    <td className="num-col">{formatGrams(activeTarget?.fat_g)}</td>
                  </tr>
                  <tr>
                    <td>Fibre</td>
                    <td className="num-col">{formatGrams(daySummary.planned?.fibre_g)}</td>
                    <td className="num-col">
                      <strong>{daySummary.logged ? formatGrams(daySummary.logged.fibre_g) : '—'}</strong>
                    </td>
                    <td className="num-col">{formatGrams(activeTarget?.fibre_g)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {!activeTarget && (
              <p className="muted">
                Obiettivo profilo non impostato (facoltativo). Puoi definirlo manualmente in{' '}
                <Link to="/profilo" style={{ fontWeight: 600 }}>
                  Profilo
                </Link>{' '}
                senza alterare i totali del piano.
              </p>
            )}
          </section>

          {/* Acqua condivisa con Giornata */}
          <WaterCard dateIso={selectedDate} />

          {/* Allenamento del giorno (collegato a M3) */}
          <section className="card stack-sm" aria-label="Allenamento del giorno">
            <div className="row-between">
              <div className="row" style={{ gap: 8 }}>
                <Dumbbell size={18} color="var(--terracotta)" />
                <h3 className="card-title">Allenamento</h3>
              </div>
              <span
                className={`badge ${
                  todayWorkoutStatus.active
                    ? 'badge-terracotta'
                    : todayWorkoutStatus.doneToday
                      ? 'badge-forest'
                      : ''
                }`}
              >
                {todayWorkoutStatus.active
                  ? todayWorkoutStatus.active.status === 'paused'
                    ? 'In pausa'
                    : 'In corso'
                  : todayWorkoutStatus.doneToday
                    ? 'Completato'
                    : todayWorkoutStatus.scheduledTpl
                      ? 'Programmato'
                      : 'Riposo / libero'}
              </span>
            </div>

            {todayWorkoutStatus.active ? (
              <div className="stack-xs">
                <strong>{todayWorkoutStatus.active.template_name_snapshot}</strong>
                <p className="muted">Sessione salvata e riprendibile senza perdere le serie confermate.</p>
                <Link to="/allenamento" className="btn btn-terracotta btn-sm">
                  Riprendi sessione
                </Link>
              </div>
            ) : todayWorkoutStatus.doneToday && todayWorkoutStatus.doneSummary ? (
              <div className="stack-xs">
                <strong>{todayWorkoutStatus.doneToday.template_name_snapshot}</strong>
                <p className="muted tnum">
                  {todayWorkoutStatus.doneSummary.confirmedSetsCount} serie confermate · Volume esterno{' '}
                  {formatNumber(todayWorkoutStatus.doneSummary.externalVolumeKg, 1)} kg
                  {todayWorkoutStatus.doneToday.rpe_1_10
                    ? ` · RPE ${todayWorkoutStatus.doneToday.rpe_1_10}/10`
                    : ''}
                </p>
                <Link to="/allenamento" className="btn btn-soft btn-sm">
                  Vedi storico e progressi
                </Link>
              </div>
            ) : todayWorkoutStatus.scheduledTpl ? (
              <div className="stack-xs">
                <strong>{todayWorkoutStatus.scheduledTpl.name}</strong>
                <p className="muted">
                  Scheda pianificata per oggi
                  {todayWorkoutStatus.scheduledTpl.estimated_minutes
                    ? ` (~${todayWorkoutStatus.scheduledTpl.estimated_minutes} min)`
                    : ''}.
                </p>
                <Link to="/allenamento" className="btn btn-terracotta btn-sm">
                  Inizia sessione
                </Link>
              </div>
            ) : (
              <div className="stack-xs">
                <p className="muted">Nessuna scheda assegnata a questo giorno della settimana.</p>
                <Link to="/allenamento" className="btn btn-sm">
                  Apri Allenamento
                </Link>
              </div>
            )}
          </section>

          {/* Priorità da Giornata (fino a 3, collegate in tempo reale) */}
          <section className="card stack-sm" aria-label="Priorità della giornata">
            <div className="row-between">
              <div className="row" style={{ gap: 8 }}>
                <Star size={18} color="var(--terracotta)" fill="var(--terracotta)" />
                <h3 className="card-title">Priorità del giorno</h3>
              </div>
              <Link to="/giornata" className="btn btn-ghost btn-sm">
                Gestisci
              </Link>
            </div>
            {dayPriorities.length === 0 ? (
              <p className="muted">
                Nessuna priorità selezionata per il {formatItalianDayMonth(selectedDate)}. Puoi sceglierne
                fino a 3 in <Link to="/giornata" style={{ fontWeight: 600 }}>Giornata</Link>.
              </p>
            ) : (
              <div className="stack-xs">
                {dayPriorities.map((p, idx) => (
                  <div
                    key={p.id}
                    className="card card-strong row-between"
                    style={{ padding: '9px 12px', borderRadius: 12 }}
                  >
                    <div className="row" style={{ gap: 8 }}>
                      <span className="badge badge-terracotta tnum">{idx + 1}</span>
                      <span
                        style={{
                          fontWeight: 600,
                          textDecoration: p.status === 'done' ? 'line-through' : 'none',
                        }}
                      >
                        {p.title}
                      </span>
                    </div>
                    <button
                      type="button"
                      className={`btn btn-sm ${p.status === 'done' ? 'btn-primary' : ''}`}
                      aria-label={`Completa priorità ${p.title}`}
                      onClick={() =>
                        void upsertDayActivity({
                          ...p,
                          status: p.status === 'done' ? 'todo' : 'done',
                          completed_at: p.status === 'done' ? null : new Date().toISOString(),
                        })
                      }
                      style={{ minWidth: 34, minHeight: 34, padding: 0, borderRadius: 10 }}
                    >
                      <Check size={15} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      <MealLogSheet mode={sheetMode} onClose={() => setSheetMode(null)} />
    </div>
  );
}
