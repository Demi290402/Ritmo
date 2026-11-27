import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeftRight,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  FileSpreadsheet,
  Image as ImageIcon,
  Plus,
  Search,
  ShoppingBasket,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import {
  addDays,
  buildMonthGrid,
  formatItalianDayMonth,
  formatItalianLongDate,
  formatMonthTitle,
  getMondayOfWeek,
  getWeekDates,
  getWeekdayIndex,
  SLOT_DEFAULT_TIMES,
  SLOT_LABELS_IT,
  SLOT_ORDER,
  WEEKDAY_SHORT_IT,
} from '../../domain/dates';
import {
  addMacros,
  computeDaySummary,
  computeFoodPricePerKgOrL,
  computeRecipeTotals,
  computeShoppingPlanMetrics,
  emptyMacros,
  scaleMacros,
} from '../../domain/nutrition';
import { formatEuro, formatGrams, formatKcal, formatNumber } from '../../domain/format';
import type { Food, MealSlot, PlannedMeal, Recipe } from '../../domain/types';
import { BottomSheet } from '../../components/BottomSheet';
import { MealLogSheet, type MealLogSheetMode } from '../today/MealLogSheet';
import { FoodEditorSheet } from './FoodEditorSheet';
import { RecipeEditorSheet } from './RecipeEditorSheet';

type NutritionTab = 'piano' | 'ricette' | 'alimenti' | 'spesa' | 'mese';
type RecipeFilter = 'all' | 'fast' | 'no_microwave' | 'no_fridge';

export function NutritionPage() {
  const {
    dataset,
    foodsById,
    recipesById,
    ingredientsByRecipeId,
    todayIso,
    updatePlannedMeal,
    addPlannedMeal,
    deletePlannedMeal,
    deleteFood,
    deleteRecipe,
    showToast,
  } = useApp();

  const activePlan = useMemo(
    () => (dataset?.mealPlans ?? []).find((p) => p.is_active) ?? dataset?.mealPlans[0] ?? null,
    [dataset?.mealPlans],
  );

  const [tab, setTab] = useState<NutritionTab>('piano');
  const [weekMonday, setWeekMonday] = useState(() =>
    getMondayOfWeek(activePlan?.start_date || todayIso),
  );
  const [selectedDayIso, setSelectedDayIso] = useState(() => activePlan?.start_date || todayIso);

  // Ricette filters
  const [recipeSearch, setRecipeSearch] = useState('');
  const [recipeFilter, setRecipeFilter] = useState<RecipeFilter>('all');
  const [recipeEditorOpen, setRecipeEditorOpen] = useState(false);
  const [editingRecipe, setEditingRecipe] = useState<Recipe | null>(null);

  // Alimenti filters
  const [foodSearch, setFoodSearch] = useState('');
  const [foodCategory, setFoodCategory] = useState('Tutte');
  const [foodEditorOpen, setFoodEditorOpen] = useState(false);
  const [editingFood, setEditingFood] = useState<Food | null>(null);

  // Swap slot sheet
  const [swappingMeal, setSwappingMeal] = useState<PlannedMeal | null>(null);
  const [addingSlotDate, setAddingSlotDate] = useState<string | null>(null);
  const [newSlotType, setNewSlotType] = useState<MealSlot>('pranzo');
  const [newSlotRecipeId, setNewSlotRecipeId] = useState<string>('');
  const [logSheetMode, setLogSheetMode] = useState<MealLogSheetMode | null>(null);

  // Mese state
  const [monthCursor, setMonthCursor] = useState(() => {
    const [y, m] = todayIso.split('-').map(Number);
    return { year: y, month0: (m || 1) - 1 };
  });
  const [selectedMonthDay, setSelectedMonthDay] = useState(todayIso);

  const weekDates = useMemo(() => getWeekDates(weekMonday), [weekMonday]);

  const weekPlannedMeals = useMemo(() => {
    const dateSet = new Set(weekDates);
    return (dataset?.plannedMeals ?? []).filter(
      (pm) => dateSet.has(pm.plan_date) && (!activePlan || pm.meal_plan_id === activePlan.id),
    );
  }, [dataset?.plannedMeals, weekDates, activePlan]);

  // Se l'utente ha un piano attivo in una settimana diversa da quella corrente, offri salto rapido
  const planJumpNeeded =
    activePlan && weekPlannedMeals.length === 0 && activePlan.start_date !== weekMonday;

  const selectedDayMeals = useMemo(
    () =>
      weekPlannedMeals
        .filter((pm) => pm.plan_date === selectedDayIso)
        .sort((a, b) => a.slot_order - b.slot_order),
    [weekPlannedMeals, selectedDayIso],
  );

  const selectedDayLogs = useMemo(
    () => (dataset?.mealLogs ?? []).filter((l) => l.log_date === selectedDayIso),
    [dataset?.mealLogs, selectedDayIso],
  );

  const selectedDaySummary = useMemo(
    () =>
      computeDaySummary({
        date: selectedDayIso,
        todayIso,
        planStartDate: activePlan?.start_date ?? null,
        plannedMeals: selectedDayMeals,
        mealLogs: selectedDayLogs,
        recipesById,
        ingredientsByRecipeId,
        foodsById,
      }),
    [selectedDayIso, todayIso, activePlan, selectedDayMeals, selectedDayLogs, recipesById, ingredientsByRecipeId, foodsById],
  );

  // Media settimanale piano
  const weekDailyAverage = useMemo(() => {
    const daysWithMeals = new Set(weekPlannedMeals.map((pm) => pm.plan_date));
    if (daysWithMeals.size === 0) return null;
    let sum = emptyMacros();
    for (const pm of weekPlannedMeals) {
      if (!pm.recipe_id) continue;
      const rec = recipesById.get(pm.recipe_id);
      if (!rec) continue;
      const t = computeRecipeTotals(rec, ingredientsByRecipeId.get(rec.id) ?? [], foodsById, pm.servings);
      sum = addMacros(sum, t);
    }
    return scaleMacros(sum, 1 / daysWithMeals.size);
  }, [weekPlannedMeals, recipesById, ingredientsByRecipeId, foodsById]);

  // Spesa deterministica dalla settimana attiva
  const shoppingMetrics = useMemo(() => {
    const mealsForShopping =
      weekPlannedMeals.length > 0
        ? weekPlannedMeals
        : (dataset?.plannedMeals ?? []).filter((pm) => !activePlan || pm.meal_plan_id === activePlan.id);

    return computeShoppingPlanMetrics({
      plannedMeals: mealsForShopping,
      recipesById,
      ingredientsByRecipeId,
      foodsById,
      pantryByFoodId: new Map(),
      actualPurchasesEur: 0,
      consumedMealLogs: dataset?.mealLogs ?? [],
    });
  }, [weekPlannedMeals, dataset?.plannedMeals, dataset?.mealLogs, activePlan, recipesById, ingredientsByRecipeId, foodsById]);

  // Ricette filtrate
  const filteredRecipes = useMemo(() => {
    const q = recipeSearch.trim().toLowerCase();
    return (dataset?.recipes ?? []).filter((r) => {
      if (recipeFilter === 'fast' && (r.prep_minutes === null || r.prep_minutes > 15)) return false;
      if (recipeFilter === 'no_microwave' && r.requires_microwave) return false;
      if (recipeFilter === 'no_fridge' && r.requires_fridge) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        (r.external_source_id ?? '').toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        r.logistics_label.toLowerCase().includes(q)
      );
    });
  }, [dataset?.recipes, recipeSearch, recipeFilter]);

  // Alimenti filtrati
  const foodCategories = useMemo(() => {
    const set = new Set((dataset?.foods ?? []).map((f) => f.category || 'Altro'));
    return ['Tutte', ...Array.from(set).sort()];
  }, [dataset?.foods]);

  const filteredFoods = useMemo(() => {
    const q = foodSearch.trim().toLowerCase();
    return (dataset?.foods ?? []).filter((f) => {
      if (foodCategory !== 'Tutte' && f.category !== foodCategory) return false;
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        (f.external_source_id ?? '').toLowerCase().includes(q) ||
        f.category.toLowerCase().includes(q)
      );
    });
  }, [dataset?.foods, foodSearch, foodCategory]);

  // Griglia Mese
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
  }, [monthCells, dataset?.plannedMeals, dataset?.mealLogs, activePlan, todayIso, recipesById, ingredientsByRecipeId, foodsById]);

  const selectedMonthSummary = monthDaySummaries.get(selectedMonthDay) ?? null;

  function shiftWeek(delta: number) {
    const nextMon = addDays(weekMonday, delta);
    setWeekMonday(nextMon);
    setSelectedDayIso(nextMon);
  }

  return (
    <div className="stack-md">
      <div className="row-between" style={{ flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Alimentazione</h1>
          <p className="subtitle">
            Piano settimanale, ricette, alimenti, spesa e calendario separati dal diario reale.
          </p>
        </div>
        <Link to="/documenti" className="btn btn-soft btn-sm">
          <FileSpreadsheet size={16} /> Importa Excel
        </Link>
      </div>

      {/* 5 Tab come da specifica */}
      <div className="tabs-bar" role="tablist" aria-label="Sezioni alimentazione">
        {(
          [
            ['piano', 'Piano'],
            ['ricette', `Ricette (${dataset?.recipes.length ?? 0})`],
            ['alimenti', `Alimenti (${dataset?.foods.length ?? 0})`],
            ['spesa', 'Spesa'],
            ['mese', 'Mese'],
          ] as Array<[NutritionTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`tab-btn${tab === key ? ' active' : ''}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* ====================================================================
          TAB 1: PIANO SETTIMANALE REALE (scambiabile e modificabile)
         ==================================================================== */}
      {tab === 'piano' && (
        <div className="stack-md">
          <div className="card stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap' }}>
              <div>
                <h2 className="card-title">
                  Settimana {formatItalianDayMonth(weekDates[0])} – {formatItalianDayMonth(weekDates[6])}
                </h2>
                {weekDailyAverage && (
                  <p className="muted tnum">
                    Media piano: <strong>{formatNumber(weekDailyAverage.kcal, 1)} kcal/die</strong> · P{' '}
                    {formatGrams(weekDailyAverage.protein_g)} · C{' '}
                    {formatGrams(weekDailyAverage.carbohydrate_g)} · G{' '}
                    {formatGrams(weekDailyAverage.fat_g)} · Fibre{' '}
                    {formatGrams(weekDailyAverage.fibre_g)}
                  </p>
                )}
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label="Settimana precedente"
                  onClick={() => shiftWeek(-7)}
                  style={{ minWidth: 38, padding: '0 8px' }}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-soft"
                  onClick={() => {
                    const mon = getMondayOfWeek(todayIso);
                    setWeekMonday(mon);
                    setSelectedDayIso(todayIso);
                  }}
                >
                  Questa settimana
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label="Settimana successiva"
                  onClick={() => shiftWeek(7)}
                  style={{ minWidth: 38, padding: '0 8px' }}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>

            {planJumpNeeded && activePlan && (
              <div className="callout callout-forest row-between" style={{ flexWrap: 'wrap' }}>
                <span>
                  Il piano attivo inizia il <strong>{formatItalianDayMonth(activePlan.start_date)}</strong>.
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    const mon = getMondayOfWeek(activePlan.start_date);
                    setWeekMonday(mon);
                    setSelectedDayIso(activePlan.start_date);
                  }}
                >
                  Vai alla settimana del piano
                </button>
              </div>
            )}

            {/* Barra 7 giorni Lun–Dom */}
            <div className="weekday-strip" role="tablist" aria-label="Giorni della settimana">
              {weekDates.map((d, idx) => {
                const count = weekPlannedMeals.filter((pm) => pm.plan_date === d).length;
                const dayNum = Number(d.split('-')[2]);
                const active = d === selectedDayIso;
                return (
                  <button
                    key={d}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`weekday-pill${active ? ' active' : ''}${d === todayIso ? ' today' : ''}`}
                    onClick={() => setSelectedDayIso(d)}
                  >
                    <span>{WEEKDAY_SHORT_IT[idx]}</span>
                    <strong>{dayNum}</strong>
                    <span style={{ fontSize: '0.66rem', opacity: 0.85 }}>{count} slot</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Dettaglio giorno selezionato */}
          <div className="card stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap' }}>
              <div>
                <div className="row-wrap" style={{ gap: 6 }}>
                  <h3 style={{ fontSize: '1.08rem' }}>{formatItalianLongDate(selectedDayIso)}</h3>
                  {selectedDayMeals[0]?.day_context && (
                    <span className="badge badge-forest">{selectedDayMeals[0].day_context}</span>
                  )}
                </div>
                {selectedDaySummary.planned && (
                  <p className="muted tnum" style={{ marginTop: 2 }}>
                    Totale previsto: <strong>{formatKcal(selectedDaySummary.planned.kcal)}</strong> · P{' '}
                    {formatGrams(selectedDaySummary.planned.protein_g)} · C{' '}
                    {formatGrams(selectedDaySummary.planned.carbohydrate_g)} · G{' '}
                    {formatGrams(selectedDaySummary.planned.fat_g)} · Fibre{' '}
                    {formatGrams(selectedDaySummary.planned.fibre_g)} ·{' '}
                    {formatEuro(selectedDaySummary.planned_cost_eur)}
                  </p>
                )}
              </div>

              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={() => {
                  setAddingSlotDate(selectedDayIso);
                  setNewSlotType('pranzo');
                  setNewSlotRecipeId(dataset?.recipes[0]?.id ?? '');
                }}
              >
                <Plus size={15} /> Aggiungi slot
              </button>
            </div>

            {selectedDayMeals[0]?.day_note && (
              <p className="callout">{selectedDayMeals[0].day_note}</p>
            )}

            {selectedDayMeals.length === 0 ? (
              <div className="empty-state">
                <p className="subtitle">
                  Nessun pasto previsto per questa data. Puoi importare il tuo Excel oppure aggiungere slot manuali.
                </p>
                <div className="row-wrap" style={{ justifyContent: 'center' }}>
                  <Link to="/documenti" className="btn btn-primary btn-sm">
                    <FileSpreadsheet size={16} /> Importa piano Excel
                  </Link>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setLogSheetMode({ kind: 'free_log', dateIso: selectedDayIso })}
                  >
                    Registra nel diario senza piano
                  </button>
                </div>
              </div>
            ) : (
              <div className="stack-sm">
                {selectedDayMeals.map((pm) => {
                  const rec = pm.recipe_id ? recipesById.get(pm.recipe_id) : null;
                  const ings = rec ? ingredientsByRecipeId.get(rec.id) ?? [] : [];
                  const totals = rec ? computeRecipeTotals(rec, ings, foodsById, pm.servings) : null;
                  const matchingLog = selectedDayLogs.find((l) => l.planned_meal_id === pm.id);

                  return (
                    <article
                      key={pm.id}
                      className="card card-strong stack-xs"
                      style={{ padding: 14, borderRadius: 15 }}
                    >
                      <div className="row-between" style={{ alignItems: 'flex-start' }}>
                        <div className="stack-xs" style={{ gap: 4 }}>
                          <div className="row-wrap" style={{ gap: 6 }}>
                            <span className="badge badge-forest">
                              {SLOT_LABELS_IT[pm.slot_type] ?? pm.slot_type}
                            </span>
                            {pm.scheduled_time && (
                              <span className="badge tnum">
                                <Clock size={12} /> {pm.scheduled_time}
                              </span>
                            )}
                            {rec?.external_source_id && (
                              <span className="badge">{rec.external_source_id}</span>
                            )}
                            {matchingLog && (
                              <span
                                className={`badge ${
                                  matchingLog.status === 'skipped' ? 'badge-amber' : 'badge-forest'
                                }`}
                              >
                                <Check size={12} />{' '}
                                {matchingLog.status === 'skipped' ? 'Saltato' : 'Registrato'}
                              </span>
                            )}
                          </div>
                          <strong style={{ fontSize: '1rem' }}>
                            {rec?.name ?? pm.custom_title ?? 'Slot libero'}
                          </strong>
                        </div>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          aria-label="Rimuovi slot"
                          style={{ minWidth: 34, padding: '0 6px', color: 'var(--text-muted)' }}
                          onClick={() =>
                            void deletePlannedMeal(pm.id).then(() => showToast('Slot rimosso dal piano.'))
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>

                      {totals && (
                        <div className="row-wrap tnum" style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                          <strong>{formatKcal(totals.kcal)}</strong>
                          <span>P {formatGrams(totals.protein_g)}</span>
                          <span>C {formatGrams(totals.carbohydrate_g)}</span>
                          <span>G {formatGrams(totals.fat_g)}</span>
                          <span>Fibre {formatGrams(totals.fibre_g)}</span>
                          <span>· {formatEuro(totals.planned_cost_eur)}</span>
                          {rec && <span className="badge">{rec.logistics_label}</span>}
                        </div>
                      )}

                      {ings.length > 0 && (
                        <p className="muted" style={{ fontSize: '0.8rem' }}>
                          {ings
                            .map((ing) => {
                              const f = foodsById.get(ing.food_id);
                              return `${f?.name ?? '?'} ${formatNumber(ing.quantity * pm.servings, 0)} ${ing.unit}`;
                            })
                            .join(' + ')}
                        </p>
                      )}

                      <div className="row-wrap" style={{ marginTop: 4 }}>
                        <button
                          type="button"
                          className="btn btn-soft btn-sm"
                          onClick={() => setSwappingMeal(pm)}
                        >
                          <ArrowLeftRight size={14} /> Scambia pasto
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setLogSheetMode({ kind: 'planned_modify', plannedMeal: pm })}
                        >
                          <Check size={14} /> {matchingLog ? 'Registra / modifica' : 'Registra nel diario'}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ====================================================================
          TAB 2: RICETTE (ricerca, filtri logistici reali, modifica ingredienti)
         ==================================================================== */}
      {tab === 'ricette' && (
        <div className="stack-md">
          <div className="card stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap' }}>
              <div className="field" style={{ flex: '1 1 220px' }}>
                <label htmlFor="recipe-search" className="sr-only">
                  Cerca ricette
                </label>
                <div style={{ position: 'relative' }}>
                  <Search
                    size={16}
                    style={{
                      position: 'absolute',
                      left: 12,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: 'var(--text-muted)',
                    }}
                  />
                  <input
                    id="recipe-search"
                    className="input"
                    style={{ paddingLeft: 36 }}
                    placeholder="Cerca per nome, codice (C1, P4...) o logistica..."
                    value={recipeSearch}
                    onChange={(e) => setRecipeSearch(e.target.value)}
                  />
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setEditingRecipe(null);
                  setRecipeEditorOpen(true);
                }}
              >
                <Plus size={16} /> Nuova ricetta
              </button>
            </div>

            <div className="chip-row" role="group" aria-label="Filtri ricette">
              {(
                [
                  ['all', 'Tutti'],
                  ['fast', 'Veloci (≤15 min)'],
                  ['no_microwave', 'Senza microonde'],
                  ['no_fridge', 'Senza frigo'],
                ] as Array<[RecipeFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`chip${recipeFilter === key ? ' active' : ''}`}
                  onClick={() => setRecipeFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filteredRecipes.length === 0 ? (
            <div className="card empty-state">
              <p className="subtitle">Nessuna ricetta trovata con questi criteri.</p>
            </div>
          ) : (
            <div className="grid-2">
              {filteredRecipes.map((rec) => {
                const ings = ingredientsByRecipeId.get(rec.id) ?? [];
                const totals = computeRecipeTotals(rec, ings, foodsById, 1);
                return (
                  <article key={rec.id} className="card stack-sm">
                    <div className="row-between" style={{ alignItems: 'flex-start' }}>
                      <div className="row" style={{ gap: 10, minWidth: 0 }}>
                        {/* Placeholder neutro foto (nessuna immagine stock inventata; upload M4) */}
                        <div
                          aria-hidden="true"
                          style={{
                            width: 46,
                            height: 46,
                            borderRadius: 12,
                            background: 'var(--surface-soft)',
                            border: '1px solid var(--border)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: 'var(--text-muted)',
                            flexShrink: 0,
                          }}
                        >
                          <ImageIcon size={18} />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div className="row-wrap" style={{ gap: 5 }}>
                            {rec.external_source_id && (
                              <span className="badge badge-forest">{rec.external_source_id}</span>
                            )}
                            <span className="badge">{rec.category}</span>
                            {rec.is_manual_estimate && (
                              <span className="badge badge-amber">Stima manuale</span>
                            )}
                          </div>
                          <h3 style={{ fontSize: '1rem', marginTop: 4 }}>{rec.name}</h3>
                        </div>
                      </div>
                      <div className="row" style={{ gap: 2 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          aria-label={`Modifica ${rec.name}`}
                          style={{ minWidth: 36, padding: '0 6px' }}
                          onClick={() => {
                            setEditingRecipe(rec);
                            setRecipeEditorOpen(true);
                          }}
                        >
                          <Edit3 size={15} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          aria-label={`Elimina ${rec.name}`}
                          style={{ minWidth: 36, padding: '0 6px', color: 'var(--danger)' }}
                          onClick={() =>
                            void deleteRecipe(rec.id).then(() => showToast('Ricetta eliminata.'))
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>

                    <div className="row-wrap tnum" style={{ fontSize: '0.82rem' }}>
                      <strong>{formatKcal(totals.kcal)}</strong>
                      <span>P {formatGrams(totals.protein_g)}</span>
                      <span>C {formatGrams(totals.carbohydrate_g)}</span>
                      <span>G {formatGrams(totals.fat_g)}</span>
                      <span>Fibre {formatGrams(totals.fibre_g)}</span>
                      <span className="badge badge-forest">{formatEuro(totals.planned_cost_eur)}</span>
                    </div>

                    <div className="row-wrap">
                      {rec.prep_minutes !== null && (
                        <span className="badge tnum">
                          <Clock size={12} /> {rec.prep_minutes} min
                        </span>
                      )}
                      <span className="badge">{rec.logistics_label}</span>
                      {!rec.requires_fridge && <span className="badge badge-forest">Senza frigo</span>}
                      {!rec.requires_microwave && <span className="badge">Senza microonde</span>}
                    </div>

                    {ings.length > 0 && (
                      <p className="muted" style={{ fontSize: '0.8rem' }}>
                        {ings
                          .map((ing) => {
                            const f = foodsById.get(ing.food_id);
                            return `${f?.name ?? '?'} ${formatNumber(ing.quantity, 0)} ${ing.unit}`;
                          })
                          .join(' · ')}
                      </p>
                    )}

                    {rec.preparation_notes && (
                      <p className="muted" style={{ fontSize: '0.79rem' }}>
                        {rec.preparation_notes}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ====================================================================
          TAB 3: ALIMENTI (catalogo personale modificabile anche senza Excel)
         ==================================================================== */}
      {tab === 'alimenti' && (
        <div className="stack-md">
          <div className="card stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap' }}>
              <div className="field" style={{ flex: '1 1 220px' }}>
                <label htmlFor="food-search" className="sr-only">
                  Cerca alimenti
                </label>
                <input
                  id="food-search"
                  className="input"
                  placeholder="Cerca alimento o codice (es. LAT, POL)..."
                  value={foodSearch}
                  onChange={(e) => setFoodSearch(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setEditingFood(null);
                  setFoodEditorOpen(true);
                }}
              >
                <Plus size={16} /> Nuovo alimento
              </button>
            </div>
            <div className="chip-row">
              {foodCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`chip${foodCategory === cat ? ' active' : ''}`}
                  onClick={() => setFoodCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {filteredFoods.length === 0 ? (
            <div className="card empty-state">
              <p className="subtitle">Nessun alimento nel catalogo. Importa Excel o aggiungine uno a mano.</p>
            </div>
          ) : (
            <div className="card data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Alimento</th>
                    <th className="num-col">kcal/100</th>
                    <th className="num-col">P / C / G / F</th>
                    <th className="num-col">Confezione</th>
                    <th className="num-col">€/kg o L</th>
                    <th className="num-col">Azioni</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredFoods.map((f) => {
                    const perKg = computeFoodPricePerKgOrL(f);
                    return (
                      <tr key={f.id}>
                        <td>
                          <div className="row-wrap" style={{ gap: 5 }}>
                            {f.external_source_id && (
                              <span className="badge">{f.external_source_id}</span>
                            )}
                            <strong>{f.name}</strong>
                          </div>
                          <div className="muted" style={{ fontSize: '0.75rem' }}>
                            {f.category} · base 100 {f.unit}
                            {f.notes ? ` · ${f.notes}` : ''}
                          </div>
                        </td>
                        <td className="num-col">{formatNumber(f.kcal_per_100, 0)}</td>
                        <td className="num-col">
                          {formatNumber(f.protein_g_per_100, 1)} / {formatNumber(f.carbohydrate_g_per_100, 1)} /{' '}
                          {formatNumber(f.fat_g_per_100, 1)} / {formatNumber(f.fibre_g_per_100, 1)}
                        </td>
                        <td className="num-col">
                          {f.package_price_eur !== null ? formatEuro(f.package_price_eur) : '—'}
                          {f.package_usable_quantity ? (
                            <div className="muted" style={{ fontSize: '0.73rem' }}>
                              {formatNumber(f.package_usable_quantity, 0)} {f.unit}
                            </div>
                          ) : null}
                        </td>
                        <td className="num-col">{perKg !== null ? formatEuro(perKg) : '—'}</td>
                        <td className="num-col">
                          <div className="row" style={{ justifyContent: 'flex-end', gap: 2 }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              aria-label={`Modifica ${f.name}`}
                              style={{ minWidth: 34, padding: '0 6px' }}
                              onClick={() => {
                                setEditingFood(f);
                                setFoodEditorOpen(true);
                              }}
                            >
                              <Edit3 size={15} />
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              aria-label={`Elimina ${f.name}`}
                              style={{ minWidth: 34, padding: '0 6px', color: 'var(--danger)' }}
                              onClick={() => {
                                void deleteFood(f.id)
                                  .then(() => showToast('Alimento rimosso.'))
                                  .catch((err) =>
                                    showToast(
                                      err instanceof Error ? err.message : 'Impossibile eliminare.',
                                      'error',
                                    ),
                                  );
                              }}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ====================================================================
          TAB 4: SPESA (4 metriche rigorosamente separate; acquisti reali M2)
         ==================================================================== */}
      {tab === 'spesa' && (
        <div className="stack-md">
          <div className="kpi-grid kpi-grid-4">
            <div className="kpi-box">
              <span className="kpi-label">1. Costo piano (porzioni)</span>
              <span className="kpi-value">{formatEuro(shoppingMetrics.planned_ingredient_portions_eur)}</span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                Solo ingredienti nelle dosi del piano
              </span>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">2. Da acquistare (cassa)</span>
              <span className="kpi-value">{formatEuro(shoppingMetrics.initial_checkout_eur)}</span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                Confezioni intere · dispensa 0
              </span>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">3. Speso realmente</span>
              <span className="kpi-value">{formatEuro(shoppingMetrics.actual_purchases_eur)}</span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                Transazioni datate in M2
              </span>
            </div>
            <div className="kpi-box">
              <span className="kpi-label">Cena fuori (stima separata)</span>
              <span className="kpi-value">
                {formatEuro(shoppingMetrics.separate_restaurant_estimate_eur)}
              </span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                Piano + cena: {formatEuro(shoppingMetrics.plan_portions_plus_restaurant_eur)}
              </span>
            </div>
          </div>

          <div className="callout callout-forest">
            <div className="row" style={{ gap: 8 }}>
              <ShoppingBasket size={17} />
              <strong>Metriche separate (M1 → M2)</strong>
            </div>
            <p style={{ marginTop: 4 }}>
              In M1 la lista spesa è calcolata deterministicamente dal piano senza mescolare previsione, porzioni e
              acquisti reali. In <strong>M2</strong> arriveranno dispensa modificabile, spunta acquisto datato con
              prezzo reale, extra/sostituzioni, budget mensile e confronto negozi.
            </p>
          </div>

          <section className="card stack-sm">
            <h2 className="card-title">Fabbisogno automatico da acquistare</h2>
            {shoppingMetrics.rows.filter((r) => r.needed_qty > 0).length === 0 ? (
              <p className="muted">Importa o compila un piano settimanale per calcolare le confezioni necessarie.</p>
            ) : (
              <div className="stack-xs">
                {shoppingMetrics.rows
                  .filter((r) => r.needed_qty > 0)
                  .sort((a, b) => a.food.category.localeCompare(b.food.category) || a.food.name.localeCompare(b.food.name))
                  .map((r) => (
                    <div
                      key={r.food.id}
                      className="card card-strong row-between"
                      style={{ padding: '10px 12px', borderRadius: 12, flexWrap: 'wrap' }}
                    >
                      <div>
                        <strong>{r.food.name}</strong>{' '}
                        <span className="badge" style={{ marginLeft: 4 }}>
                          {r.food.category}
                        </span>
                        <div className="muted tnum" style={{ fontSize: '0.8rem', marginTop: 2 }}>
                          Servono {formatNumber(r.needed_qty, 0)} {r.food.unit}
                          {r.package_usable_qty
                            ? ` · Compra ${r.packages_to_buy} conf. da ${formatNumber(r.package_usable_qty, 0)} ${r.food.unit} = ${formatNumber(r.purchased_qty, 0)} ${r.food.unit}`
                            : ''}
                        </div>
                      </div>
                      <div className="tnum" style={{ textAlign: 'right' }}>
                        <strong>{formatEuro(r.checkout_estimate_eur)}</strong>
                        <div className="muted" style={{ fontSize: '0.74rem' }}>
                          Porzioni: {formatEuro(r.planned_portion_cost_eur)}
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ====================================================================
          TAB 5: MESE (calendario base M1, senza falsi "saltato")
         ==================================================================== */}
      {tab === 'mese' && (
        <div className="stack-md">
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
                      c.month0 === 0 ? { year: c.year - 1, month0: 11 } : { year: c.year, month0: c.month0 - 1 },
                    )
                  }
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label="Mese successivo"
                  onClick={() =>
                    setMonthCursor((c) =>
                      c.month0 === 11 ? { year: c.year + 1, month0: 0 } : { year: c.year, month0: c.month0 + 1 },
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
                  >
                    <span className="tnum" style={{ fontWeight: cell.isoDate === todayIso ? 800 : 600 }}>
                      {cell.dayNumber}
                    </span>
                    <span className="calendar-dot" style={{ background: dotColor }} />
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
                <span className="calendar-dot" style={{ background: '#3B7A8C' }} /> Registrato senza piano
              </span>
              <span className="row" style={{ gap: 5 }}>
                <span className="calendar-dot" style={{ background: 'var(--terracotta)' }} /> Saltato esplicitamente
              </span>
              <span className="muted">· Giorni futuri o pre-piano non sono mai marcati saltati.</span>
            </div>
          </div>

          {selectedMonthSummary && (
            <div className="card stack-xs">
              <div className="row-between">
                <h3 className="card-title">{formatItalianLongDate(selectedMonthDay)}</h3>
                <span className="badge">
                  {selectedMonthSummary.status === 'complete'
                    ? 'Completo'
                    : selectedMonthSummary.status === 'partial'
                      ? 'Parziale'
                      : selectedMonthSummary.status === 'logged_without_plan'
                        ? 'Registrato senza piano'
                        : selectedMonthSummary.status === 'skipped'
                          ? 'Saltato'
                          : selectedMonthSummary.status === 'future'
                            ? 'Giorno futuro'
                            : selectedMonthSummary.status === 'before_plan'
                              ? 'Prima del piano'
                              : 'Non registrato'}
                </span>
              </div>
              <p className="subtitle tnum">
                Pasti registrati: <strong>{selectedMonthSummary.consumedCount}</strong>
                {selectedMonthSummary.plannedCount > 0
                  ? ` su ${selectedMonthSummary.plannedCount} previsti`
                  : ''}
                {selectedMonthSummary.hasEatingOut ? ' · include pasto fuori casa' : ''}
              </p>
              <p className="muted tnum">
                Registrato:{' '}
                {selectedMonthSummary.logged
                  ? `${formatKcal(selectedMonthSummary.logged.kcal)} · P ${formatGrams(selectedMonthSummary.logged.protein_g)}`
                  : 'Non registrato (—)'}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Sheet Scambia Pasto (solo questa occorrenza) */}
      <BottomSheet
        open={Boolean(swappingMeal)}
        onClose={() => setSwappingMeal(null)}
        title="Scambia pasto nel piano"
        subtitle="Modifica solo questa singola occorrenza del piano. I pasti già registrati nel passato non cambiano."
      >
        {swappingMeal && (
          <div className="stack-xs">
            {(dataset?.recipes ?? []).map((r) => {
              const totals = computeRecipeTotals(
                r,
                ingredientsByRecipeId.get(r.id) ?? [],
                foodsById,
                swappingMeal.servings,
              );
              const isCurrent = swappingMeal.recipe_id === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  className={`card card-strong row-between`}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    cursor: 'pointer',
                    borderColor: isCurrent ? 'var(--forest)' : undefined,
                    background: isCurrent ? 'var(--forest-soft)' : undefined,
                    padding: '10px 12px',
                  }}
                  onClick={() => {
                    void updatePlannedMeal(swappingMeal.id, { recipe_id: r.id }).then(() => {
                      showToast(`Pasto scambiato con "${r.name}" solo per questo giorno.`);
                      setSwappingMeal(null);
                    });
                  }}
                >
                  <div>
                    <div className="row-wrap" style={{ gap: 5 }}>
                      {r.external_source_id && <span className="badge">{r.external_source_id}</span>}
                      <strong>{r.name}</strong>
                    </div>
                    <div className="muted" style={{ fontSize: '0.78rem' }}>
                      {r.category} · {r.logistics_label}
                    </div>
                  </div>
                  <div className="tnum" style={{ textAlign: 'right', fontSize: '0.82rem' }}>
                    <strong>{formatKcal(totals.kcal)}</strong>
                    <div className="muted">P {formatGrams(totals.protein_g)}</div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </BottomSheet>

      {/* Sheet Aggiungi Slot */}
      <BottomSheet
        open={Boolean(addingSlotDate)}
        onClose={() => setAddingSlotDate(null)}
        title="Aggiungi slot al piano"
        subtitle={addingSlotDate ? formatItalianLongDate(addingSlotDate) : undefined}
      >
        <form
          className="stack-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (!addingSlotDate) return;
            void addPlannedMeal({
              meal_plan_id: activePlan?.id ?? null,
              plan_date: addingSlotDate,
              weekday_index: getWeekdayIndex(addingSlotDate),
              day_context: selectedDayMeals[0]?.day_context || 'Personale',
              slot_type: newSlotType,
              slot_order: SLOT_ORDER[newSlotType] ?? 5,
              scheduled_time: SLOT_DEFAULT_TIMES[newSlotType] ?? '13:00',
              recipe_id: newSlotRecipeId || null,
              servings: 1,
            }).then(() => {
              showToast('Slot aggiunto al piano.');
              setAddingSlotDate(null);
            });
          }}
        >
          <div className="field">
            <label>Fascia pasto</label>
            <select
              className="select"
              value={newSlotType}
              onChange={(e) => setNewSlotType(e.target.value as MealSlot)}
            >
              {Object.entries(SLOT_LABELS_IT).map(([k, lbl]) => (
                <option key={k} value={k}>
                  {lbl}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Ricetta</label>
            <select
              className="select"
              value={newSlotRecipeId}
              onChange={(e) => setNewSlotRecipeId(e.target.value)}
            >
              <option value="">— Slot libero —</option>
              {(dataset?.recipes ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.external_source_id ? `${r.external_source_id} — ` : ''}
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-ghost" onClick={() => setAddingSlotDate(null)}>
              Annulla
            </button>
            <button type="submit" className="btn btn-primary">
              Aggiungi
            </button>
          </div>
        </form>
      </BottomSheet>

      <FoodEditorSheet
        open={foodEditorOpen}
        editingFood={editingFood}
        onClose={() => setFoodEditorOpen(false)}
      />

      <RecipeEditorSheet
        open={recipeEditorOpen}
        editingRecipe={editingRecipe}
        onClose={() => setRecipeEditorOpen(false)}
      />

      <MealLogSheet mode={logSheetMode} onClose={() => setLogSheetMode(null)} />
    </div>
  );
}
