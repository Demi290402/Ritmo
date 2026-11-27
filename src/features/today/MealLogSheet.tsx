import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Camera, Trash2 } from 'lucide-react';
import { BottomSheet } from '../../components/BottomSheet';
import { PrivateMediaImage } from '../../components/PrivateMediaImage';
import { useApp } from '../../app/AppContext';
import { computeIngredientTotals, computeRecipeTotals } from '../../domain/nutrition';
import { formatEuro, formatGrams, formatKcal } from '../../domain/format';
import { SLOT_LABELS_IT } from '../../domain/dates';
import type { MealLog, MealSlot, PlannedMeal, Unit } from '../../domain/types';

export type MealLogSheetMode =
  | { kind: 'planned_modify'; plannedMeal: PlannedMeal; isExtraPortion?: boolean }
  | { kind: 'edit_log'; mealLog: MealLog }
  | { kind: 'free_log'; dateIso: string; defaultSlot?: MealSlot };

interface MealLogSheetProps {
  mode: MealLogSheetMode | null;
  onClose: () => void;
}

type FreeTab = 'recipe' | 'single_food' | 'eating_out' | 'skip';

export function MealLogSheet({ mode, onClose }: MealLogSheetProps) {
  const {
    dataset,
    foodsById,
    recipesById,
    ingredientsByRecipeId,
    logMeal,
    updateMealLog,
    uploadMealLogPhoto,
    removeMealLogPhoto,
    showToast,
  } = useApp();
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  async function handleMealPhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || mode?.kind !== 'edit_log') return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      showToast('Usa JPG, PNG o WebP per la foto del pasto.', 'error');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showToast('Foto troppo grande (max 10 MB).', 'error');
      return;
    }
    setUploadingPhoto(true);
    try {
      await uploadMealLogPhoto(mode.mealLog.id, file, file.name, file.type);
      showToast('Foto del pasto salvata (separata dalla foto della ricetta).');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore caricamento foto pasto.', 'error');
    } finally {
      setUploadingPhoto(false);
    }
  }

  const [tab, setTab] = useState<FreeTab>('recipe');
  const [slotType, setSlotType] = useState<MealSlot>('pranzo');
  const [selectedRecipeId, setSelectedRecipeId] = useState<string>('');
  const [servings, setServings] = useState<string>('1');
  const [selectedFoodId, setSelectedFoodId] = useState<string>('');
  const [foodQty, setFoodQty] = useState<string>('100');
  const [foodUnit, setFoodUnit] = useState<Unit>('g');

  // Fuori casa / stima manuale
  const [title, setTitle] = useState<string>('');
  const [kcal, setKcal] = useState<string>('');
  const [protein, setProtein] = useState<string>('');
  const [carbs, setCarbs] = useState<string>('');
  const [fat, setFat] = useState<string>('');
  const [fibre, setFibre] = useState<string>('');
  const [costEur, setCostEur] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [saving, setSaving] = useState(false);

  const recipes = dataset?.recipes ?? [];
  const foods = dataset?.foods ?? [];

  useEffect(() => {
    if (!mode) return;
    if (mode.kind === 'planned_modify') {
      const pm = mode.plannedMeal;
      const rec = pm.recipe_id ? recipesById.get(pm.recipe_id) : undefined;
      setSlotType(pm.slot_type);
      setSelectedRecipeId(pm.recipe_id ?? recipes[0]?.id ?? '');
      setServings(String(pm.servings || 1));
      setTab(rec?.is_manual_estimate ? 'eating_out' : 'recipe');
      setTitle(rec?.name ?? pm.custom_title ?? 'Pasto fuori casa');
      if (rec) {
        const totals = computeRecipeTotals(
          rec,
          ingredientsByRecipeId.get(rec.id) ?? [],
          foodsById,
          pm.servings,
        );
        setKcal(String(Math.round(totals.kcal)));
        setProtein(String(Number(totals.protein_g.toFixed(1))));
        setCarbs(String(Number(totals.carbohydrate_g.toFixed(1))));
        setFat(String(Number(totals.fat_g.toFixed(1))));
        setFibre(String(Number(totals.fibre_g.toFixed(1))));
        setCostEur(String(Number(totals.planned_cost_eur.toFixed(2))));
      }
      setNotes(pm.notes ?? '');
    } else if (mode.kind === 'edit_log') {
      const log = mode.mealLog;
      setSlotType(log.slot_type);
      setServings(String(log.servings || 1));
      setTitle(log.title_snapshot);
      setKcal(log.kcal_snapshot !== null ? String(Number(log.kcal_snapshot.toFixed(1))) : '');
      setProtein(log.protein_g_snapshot !== null ? String(Number(log.protein_g_snapshot.toFixed(1))) : '');
      setCarbs(log.carbohydrate_g_snapshot !== null ? String(Number(log.carbohydrate_g_snapshot.toFixed(1))) : '');
      setFat(log.fat_g_snapshot !== null ? String(Number(log.fat_g_snapshot.toFixed(1))) : '');
      setFibre(log.fibre_g_snapshot !== null ? String(Number(log.fibre_g_snapshot.toFixed(1))) : '');
      setCostEur(
        log.estimated_cost_eur_snapshot !== null
          ? String(Number(log.estimated_cost_eur_snapshot.toFixed(2)))
          : '',
      );
      setNotes(log.notes ?? '');
      setTab(log.status === 'skipped' ? 'skip' : 'eating_out');
    } else {
      setSlotType(mode.defaultSlot ?? 'pranzo');
      setTab(recipes.length > 0 ? 'recipe' : foods.length > 0 ? 'single_food' : 'eating_out');
      setSelectedRecipeId(recipes[0]?.id ?? '');
      setSelectedFoodId(foods[0]?.id ?? '');
      setFoodUnit(foods[0]?.unit ?? 'g');
      setServings('1');
      setFoodQty('100');
      setTitle('');
      setKcal('');
      setProtein('');
      setCarbs('');
      setFat('');
      setFibre('');
      setCostEur('');
      setNotes('');
    }
  }, [mode, recipes, foods, recipesById, ingredientsByRecipeId, foodsById]);

  const parsedServings = useMemo(() => {
    const n = Number(servings.replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? n : 1;
  }, [servings]);

  const recipePreview = useMemo(() => {
    const rec = recipesById.get(selectedRecipeId);
    if (!rec) return null;
    const ings = ingredientsByRecipeId.get(rec.id) ?? [];
    return {
      recipe: rec,
      totals: computeRecipeTotals(rec, ings, foodsById, parsedServings),
    };
  }, [selectedRecipeId, recipesById, ingredientsByRecipeId, foodsById, parsedServings]);

  const singleFoodPreview = useMemo(() => {
    const food = foodsById.get(selectedFoodId);
    const qty = Number(foodQty.replace(',', '.'));
    if (!food || !Number.isFinite(qty) || qty <= 0) return null;
    return {
      food,
      qty,
      result: computeIngredientTotals(food, qty, foodUnit),
    };
  }, [selectedFoodId, foodQty, foodUnit, foodsById]);

  if (!mode) return null;

  const isEditLog = mode.kind === 'edit_log';
  const sheetTitle =
    mode.kind === 'edit_log'
      ? 'Modifica pasto registrato'
      : mode.kind === 'planned_modify'
        ? mode.isExtraPortion
          ? 'Registra seconda porzione'
          : 'Modifica / Fuori casa'
        : 'Registra pasto nel diario';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!mode) return;
    setSaving(true);
    try {
      if (mode.kind === 'edit_log') {
        const log = mode.mealLog;
        if (tab === 'skip') {
          await updateMealLog(log.id, {
            status: 'skipped',
            servings: 0,
            kcal_snapshot: null,
            protein_g_snapshot: null,
            carbohydrate_g_snapshot: null,
            fat_g_snapshot: null,
            fibre_g_snapshot: null,
            estimated_cost_eur_snapshot: null,
            notes: notes.trim() || null,
          });
          showToast('Pasto aggiornato come saltato.');
          onClose();
          return;
        }

        // Se ha cambiato solo porzioni su una registrazione con snapshot precedente e stessi campi, scala proporzionalmente
        const oldServings = log.servings > 0 ? log.servings : 1;
        const nServings = parsedServings;
        const parseOpt = (raw: string) => {
          const v = Number(raw.replace(',', '.'));
          return raw.trim() === '' || !Number.isFinite(v) ? null : v;
        };

        await updateMealLog(log.id, {
          status: 'consumed',
          source_kind: log.source_kind === 'planned' && nServings !== oldServings ? 'modified' : log.source_kind,
          servings: nServings,
          title_snapshot: title.trim() || log.title_snapshot,
          kcal_snapshot: parseOpt(kcal),
          protein_g_snapshot: parseOpt(protein),
          carbohydrate_g_snapshot: parseOpt(carbs),
          fat_g_snapshot: parseOpt(fat),
          fibre_g_snapshot: parseOpt(fibre),
          estimated_cost_eur_snapshot: parseOpt(costEur),
          notes: notes.trim() || null,
        });
        showToast('Registrazione aggiornata senza duplicati.');
        onClose();
        return;
      }

      const logDate = mode.kind === 'planned_modify' ? mode.plannedMeal.plan_date : mode.dateIso;
      const plannedMealId = mode.kind === 'planned_modify' ? mode.plannedMeal.id : null;
      const isExtra = mode.kind === 'planned_modify' ? Boolean(mode.isExtraPortion) : false;

      if (tab === 'skip') {
        await logMeal({
          log_date: logDate,
          slot_type: slotType,
          status: 'skipped',
          source_kind: plannedMealId ? 'planned' : 'modified',
          planned_meal_id: plannedMealId,
          is_extra_portion: false,
          recipe_id: null,
          servings: 0,
          title_snapshot: `Pasto saltato (${SLOT_LABELS_IT[slotType] ?? slotType})`,
          kcal_snapshot: null,
          protein_g_snapshot: null,
          carbohydrate_g_snapshot: null,
          fat_g_snapshot: null,
          fibre_g_snapshot: null,
          estimated_cost_eur_snapshot: null,
          is_estimate: false,
          notes: notes.trim() || null,
        });
        showToast('Stato "Saltato" registrato esplicitamente.');
        onClose();
        return;
      }

      if (tab === 'recipe') {
        if (!recipePreview) {
          showToast('Seleziona una ricetta.', 'error');
          return;
        }
        const { recipe, totals } = recipePreview;
        const ings = ingredientsByRecipeId.get(recipe.id) ?? [];
        const scale = parsedServings / (recipe.servings > 0 ? recipe.servings : 1);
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

        const isSameAsPlan =
          mode.kind === 'planned_modify' &&
          mode.plannedMeal.recipe_id === recipe.id &&
          parsedServings === mode.plannedMeal.servings &&
          !isExtra;

        await logMeal({
          log_date: logDate,
          slot_type: slotType,
          status: 'consumed',
          source_kind: recipe.is_manual_estimate
            ? 'eating_out'
            : isSameAsPlan
              ? 'planned'
              : 'modified',
          planned_meal_id: plannedMealId,
          is_extra_portion: isExtra,
          recipe_id: recipe.id,
          servings: parsedServings,
          title_snapshot: recipe.name,
          kcal_snapshot: totals.kcal,
          protein_g_snapshot: totals.protein_g,
          carbohydrate_g_snapshot: totals.carbohydrate_g,
          fat_g_snapshot: totals.fat_g,
          fibre_g_snapshot: totals.fibre_g,
          estimated_cost_eur_snapshot: totals.planned_cost_eur,
          is_estimate: recipe.is_manual_estimate,
          notes: notes.trim() || null,
          items,
        });
        showToast(isExtra ? 'Seconda porzione registrata.' : 'Pasto registrato nel diario.');
        onClose();
        return;
      }

      if (tab === 'single_food') {
        if (!singleFoodPreview || !singleFoodPreview.result.convertible) {
          showToast(
            singleFoodPreview?.result.warning ?? 'Inserisci un alimento e una quantità valida.',
            'error',
          );
          return;
        }
        const { food, qty, result } = singleFoodPreview;
        await logMeal({
          log_date: logDate,
          slot_type: slotType,
          status: 'consumed',
          source_kind: 'single_food',
          planned_meal_id: plannedMealId,
          is_extra_portion: isExtra,
          recipe_id: null,
          servings: 1,
          title_snapshot: `${food.name} (${qty} ${foodUnit})`,
          kcal_snapshot: result.macros.kcal,
          protein_g_snapshot: result.macros.protein_g,
          carbohydrate_g_snapshot: result.macros.carbohydrate_g,
          fat_g_snapshot: result.macros.fat_g,
          fibre_g_snapshot: result.macros.fibre_g,
          estimated_cost_eur_snapshot: result.estimatedCostEur,
          is_estimate: false,
          notes: notes.trim() || null,
          items: [
            {
              food_id: food.id,
              food_name_snapshot: food.name,
              quantity: qty,
              unit: foodUnit,
              kcal_snapshot: result.macros.kcal,
              protein_g_snapshot: result.macros.protein_g,
              carbohydrate_g_snapshot: result.macros.carbohydrate_g,
              fat_g_snapshot: result.macros.fat_g,
              fibre_g_snapshot: result.macros.fibre_g,
              estimated_cost_eur_snapshot: result.estimatedCostEur,
            },
          ],
        });
        showToast('Alimento registrato nel diario.');
        onClose();
        return;
      }

      // eating_out / stima manuale
      const parseNum = (raw: string) => {
        const v = Number(raw.replace(',', '.'));
        return raw.trim() === '' || !Number.isFinite(v) ? null : v;
      };
      await logMeal({
        log_date: logDate,
        slot_type: slotType,
        status: 'consumed',
        source_kind: 'eating_out',
        planned_meal_id: plannedMealId,
        is_extra_portion: isExtra,
        recipe_id: null,
        servings: parsedServings,
        title_snapshot: title.trim() || 'Pasto fuori casa (stima)',
        kcal_snapshot: parseNum(kcal),
        protein_g_snapshot: parseNum(protein),
        carbohydrate_g_snapshot: parseNum(carbs),
        fat_g_snapshot: parseNum(fat),
        fibre_g_snapshot: parseNum(fibre),
        estimated_cost_eur_snapshot: parseNum(costEur),
        is_estimate: true,
        notes: notes.trim() || null,
      });
      showToast('Pasto fuori casa registrato come stima.');
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore nel salvataggio del pasto.', 'error');
    } finally {
      setSaving(false);
    }
  }

  function applyPortionScaleOnEdit(newServingsStr: string) {
    setServings(newServingsStr);
    if (mode?.kind !== 'edit_log') return;
    const baseS = mode.mealLog.servings > 0 ? mode.mealLog.servings : 1;
    const nextS = Number(newServingsStr.replace(',', '.'));
    if (!Number.isFinite(nextS) || nextS <= 0) return;
    const ratio = nextS / baseS;
    if (mode.mealLog.kcal_snapshot !== null) {
      setKcal(String(Number((mode.mealLog.kcal_snapshot * ratio).toFixed(1))));
    }
    if (mode.mealLog.protein_g_snapshot !== null) {
      setProtein(String(Number((mode.mealLog.protein_g_snapshot * ratio).toFixed(1))));
    }
    if (mode.mealLog.carbohydrate_g_snapshot !== null) {
      setCarbs(String(Number((mode.mealLog.carbohydrate_g_snapshot * ratio).toFixed(1))));
    }
    if (mode.mealLog.fat_g_snapshot !== null) {
      setFat(String(Number((mode.mealLog.fat_g_snapshot * ratio).toFixed(1))));
    }
    if (mode.mealLog.fibre_g_snapshot !== null) {
      setFibre(String(Number((mode.mealLog.fibre_g_snapshot * ratio).toFixed(1))));
    }
    if (mode.mealLog.estimated_cost_eur_snapshot !== null) {
      setCostEur(String(Number((mode.mealLog.estimated_cost_eur_snapshot * ratio).toFixed(2))));
    }
  }

  return (
    <BottomSheet
      open={Boolean(mode)}
      onClose={onClose}
      title={sheetTitle}
      subtitle="Salva uno snapshot immutabile nel diario reale senza alterare il piano."
    >
      <form onSubmit={handleSubmit} className="stack-md">
        {!isEditLog && (
          <div className="tabs-bar" role="tablist">
            {recipes.length > 0 && (
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'recipe'}
                className={`tab-btn${tab === 'recipe' ? ' active' : ''}`}
                onClick={() => setTab('recipe')}
              >
                Ricetta
              </button>
            )}
            {foods.length > 0 && (
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'single_food'}
                className={`tab-btn${tab === 'single_food' ? ' active' : ''}`}
                onClick={() => setTab('single_food')}
              >
                Alimento
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'eating_out'}
              className={`tab-btn${tab === 'eating_out' ? ' active' : ''}`}
              onClick={() => setTab('eating_out')}
            >
              Fuori casa
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'skip'}
              className={`tab-btn${tab === 'skip' ? ' active' : ''}`}
              onClick={() => setTab('skip')}
            >
              Saltato
            </button>
          </div>
        )}

        {!isEditLog && (
          <div className="field">
            <label htmlFor="ml-slot">Momento del pasto</label>
            <select
              id="ml-slot"
              className="select"
              value={slotType}
              onChange={(e) => setSlotType(e.target.value as MealSlot)}
            >
              {Object.entries(SLOT_LABELS_IT).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        )}

        {!isEditLog && tab === 'recipe' && (
          <div className="stack-sm">
            <div className="field">
              <label htmlFor="ml-recipe">Ricetta dal catalogo</label>
              <select
                id="ml-recipe"
                className="select"
                value={selectedRecipeId}
                onChange={(e) => setSelectedRecipeId(e.target.value)}
              >
                {recipes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.external_source_id ? `${r.external_source_id} — ` : ''}
                    {r.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="ml-servings">Porzioni</label>
              <div className="row-wrap">
                {['0.5', '1', '1.25', '1.5', '2'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`chip${servings === preset ? ' active' : ''}`}
                    onClick={() => setServings(preset)}
                  >
                    {preset.replace('.', ',')}×
                  </button>
                ))}
                <input
                  id="ml-servings"
                  className="input tnum"
                  style={{ width: 92 }}
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={servings}
                  onChange={(e) => setServings(e.target.value)}
                />
              </div>
            </div>

            {recipePreview && (
              <div className="callout callout-forest tnum">
                <div className="row-between">
                  <strong>{formatKcal(recipePreview.totals.kcal)}</strong>
                  <span>Costo stimato: {formatEuro(recipePreview.totals.planned_cost_eur)}</span>
                </div>
                <div style={{ marginTop: 4, fontSize: '0.82rem' }}>
                  P {formatGrams(recipePreview.totals.protein_g)} · C{' '}
                  {formatGrams(recipePreview.totals.carbohydrate_g)} · G{' '}
                  {formatGrams(recipePreview.totals.fat_g)} · Fibre{' '}
                  {formatGrams(recipePreview.totals.fibre_g)}
                </div>
              </div>
            )}
          </div>
        )}

        {!isEditLog && tab === 'single_food' && (
          <div className="stack-sm">
            <div className="field">
              <label htmlFor="ml-food">Alimento</label>
              <select
                id="ml-food"
                className="select"
                value={selectedFoodId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedFoodId(id);
                  const f = foodsById.get(id);
                  if (f) setFoodUnit(f.unit);
                }}
              >
                {foods.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.unit})
                  </option>
                ))}
              </select>
            </div>
            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="ml-qty">Quantità</label>
                <input
                  id="ml-qty"
                  className="input tnum"
                  type="number"
                  step="1"
                  min="1"
                  value={foodQty}
                  onChange={(e) => setFoodQty(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="ml-unit">Unità</label>
                <select
                  id="ml-unit"
                  className="select"
                  value={foodUnit}
                  onChange={(e) => setFoodUnit(e.target.value as Unit)}
                >
                  <option value="g">g</option>
                  <option value="ml">ml</option>
                  <option value="pz">pz</option>
                  <option value="porzione">porzione</option>
                </select>
              </div>
            </div>
            {singleFoodPreview && (
              <div
                className={`callout ${singleFoodPreview.result.convertible ? 'callout-forest' : 'callout-danger'} tnum`}
              >
                {singleFoodPreview.result.convertible ? (
                  <>
                    <strong>{formatKcal(singleFoodPreview.result.macros.kcal)}</strong> · P{' '}
                    {formatGrams(singleFoodPreview.result.macros.protein_g)} · C{' '}
                    {formatGrams(singleFoodPreview.result.macros.carbohydrate_g)} · G{' '}
                    {formatGrams(singleFoodPreview.result.macros.fat_g)}
                  </>
                ) : (
                  singleFoodPreview.result.warning
                )}
              </div>
            )}
          </div>
        )}

        {(tab === 'eating_out' || isEditLog) && tab !== 'skip' && (
          <div className="stack-sm">
            {isEditLog && (
              <div className="field">
                <label htmlFor="ml-edit-servings">Scala porzioni (aggiorna questa stessa registrazione)</label>
                <div className="row-wrap">
                  {['0.5', '1', '1.5', '2'].map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`chip${servings === p ? ' active' : ''}`}
                      onClick={() => applyPortionScaleOnEdit(p)}
                    >
                      {p.replace('.', ',')}×
                    </button>
                  ))}
                  <input
                    id="ml-edit-servings"
                    className="input tnum"
                    style={{ width: 92 }}
                    type="number"
                    step="0.1"
                    min="0.1"
                    value={servings}
                    onChange={(e) => applyPortionScaleOnEdit(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div className="field">
              <label htmlFor="ml-title">Descrizione pasto</label>
              <input
                id="ml-title"
                className="input"
                type="text"
                placeholder="Es. Pizza margherita, pranzo al bar..."
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>

            <div className="form-grid-3">
              <div className="field">
                <label htmlFor="ml-kcal">kcal</label>
                <input
                  id="ml-kcal"
                  className="input tnum"
                  type="number"
                  step="any"
                  min="0"
                  placeholder="Stima"
                  value={kcal}
                  onChange={(e) => setKcal(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="ml-p">Proteine g</label>
                <input
                  id="ml-p"
                  className="input tnum"
                  type="number"
                  step="any"
                  min="0"
                  value={protein}
                  onChange={(e) => setProtein(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="ml-c">Carbo g</label>
                <input
                  id="ml-c"
                  className="input tnum"
                  type="number"
                  step="any"
                  min="0"
                  value={carbs}
                  onChange={(e) => setCarbs(e.target.value)}
                />
              </div>
            </div>

            <div className="form-grid-3">
              <div className="field">
                <label htmlFor="ml-g">Grassi g</label>
                <input
                  id="ml-g"
                  className="input tnum"
                  type="number"
                  step="any"
                  min="0"
                  value={fat}
                  onChange={(e) => setFat(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="ml-f">Fibre g</label>
                <input
                  id="ml-f"
                  className="input tnum"
                  type="number"
                  step="any"
                  min="0"
                  value={fibre}
                  onChange={(e) => setFibre(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="ml-cost">Costo € (stima)</label>
                <input
                  id="ml-cost"
                  className="input tnum"
                  type="number"
                  step="0.01"
                  min="0"
                  value={costEur}
                  onChange={(e) => setCostEur(e.target.value)}
                />
              </div>
            </div>
          </div>
        )}

        {tab === 'skip' && (
          <div className="callout callout-amber">
            Contrassegnare un pasto come <strong>Saltato</strong> lo distingue chiaramente dai pasti semplicemente
            non ancora registrati, senza creare calorie fittizie.
          </div>
        )}

        <div className="field">
          <label htmlFor="ml-notes">Note facoltative</label>
          <input
            id="ml-notes"
            className="input"
            type="text"
            placeholder="Es. Ristorante con amici, sostituito olio..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        {/* Foto privata del singolo pasto consumato (distinta dalla foto della ricetta, SPEC §5) */}
        {mode.kind === 'edit_log' && tab !== 'skip' && (
          <div className="card card-strong stack-xs" style={{ padding: 12, borderRadius: 12 }}>
            <div className="row-between">
              <strong style={{ fontSize: '0.84rem' }}>Foto di questo pasto consumato</strong>
              <span className="badge">Privata · Solo questo pasto</span>
            </div>
            <PrivateMediaImage
              storagePath={
                (dataset?.mealLogs ?? []).find((l) => l.id === mode.mealLog.id)?.photo_storage_path
              }
              alt={`Foto pasto ${mode.mealLog.title_snapshot}`}
              height={130}
              showNeutralPlaceholder
            />
            <div className="row-wrap" style={{ gap: 6 }}>
              <input
                id="ml-photo-input"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => void handleMealPhotoChange(e)}
              />
              <label htmlFor="ml-photo-input" className="btn btn-soft btn-sm" style={{ cursor: 'pointer' }}>
                <Camera size={14} /> {uploadingPhoto ? 'Caricamento...' : 'Carica foto pasto'}
              </label>
              {(dataset?.mealLogs ?? []).find((l) => l.id === mode.mealLog.id)?.photo_storage_path && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ color: 'var(--danger)' }}
                  onClick={() =>
                    void removeMealLogPhoto(mode.mealLog.id).then(() =>
                      showToast('Foto del pasto rimossa.'),
                    )
                  }
                >
                  <Trash2 size={14} /> Rimuovi foto
                </button>
              )}
            </div>
          </div>
        )}

        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Annulla
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Salvataggio...' : isEditLog ? 'Salva modifica' : 'Conferma nel diario'}
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}
