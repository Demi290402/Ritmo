import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Camera, Plus, Trash2 } from 'lucide-react';
import { BottomSheet } from '../../components/BottomSheet';
import { PrivateMediaImage } from '../../components/PrivateMediaImage';
import { useApp } from '../../app/AppContext';
import { computeRecipeTotals } from '../../domain/nutrition';
import { formatEuro, formatGrams, formatKcal } from '../../domain/format';
import type { PrepState, Recipe, RecipeIngredient, Unit } from '../../domain/types';

interface RecipeEditorSheetProps {
  open: boolean;
  editingRecipe: Recipe | null;
  onClose: () => void;
}

interface IngredientRowDraft {
  key: string;
  food_id: string;
  quantity: string;
  unit: Unit;
  prep_state: PrepState;
}

export function RecipeEditorSheet({ open, editingRecipe, onClose }: RecipeEditorSheetProps) {
  const {
    dataset,
    foodsById,
    ingredientsByRecipeId,
    upsertRecipe,
    uploadRecipePhoto,
    removeRecipePhoto,
    showToast,
  } = useApp();
  const foods = dataset?.foods ?? [];
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  async function handleRecipePhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !editingRecipe) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      showToast('Usa JPG, PNG o WebP per la foto della ricetta.', 'error');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showToast('Foto troppo grande (max 10 MB).', 'error');
      return;
    }
    setUploadingPhoto(true);
    try {
      await uploadRecipePhoto(editingRecipe.id, file, file.name, file.type);
      showToast('Foto ricetta salvata nel tuo archivio privato.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore caricamento foto ricetta.', 'error');
    } finally {
      setUploadingPhoto(false);
    }
  }

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [category, setCategory] = useState('Pasto principale');
  const [prepMinutes, setPrepMinutes] = useState('15');
  const [logisticsLabel, setLogisticsLabel] = useState('A casa');
  const [requiresFridge, setRequiresFridge] = useState(false);
  const [requiresMicrowave, setRequiresMicrowave] = useState(false);
  const [isManualEstimate, setIsManualEstimate] = useState(false);
  const [manualKcal, setManualKcal] = useState('');
  const [manualP, setManualP] = useState('');
  const [manualC, setManualC] = useState('');
  const [manualG, setManualG] = useState('');
  const [manualF, setManualF] = useState('');
  const [manualCost, setManualCost] = useState('');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState<IngredientRowDraft[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingRecipe) {
      setName(editingRecipe.name);
      setCode(editingRecipe.external_source_id ?? '');
      setCategory(editingRecipe.category);
      setPrepMinutes(editingRecipe.prep_minutes !== null ? String(editingRecipe.prep_minutes) : '');
      setLogisticsLabel(editingRecipe.logistics_label);
      setRequiresFridge(editingRecipe.requires_fridge);
      setRequiresMicrowave(editingRecipe.requires_microwave);
      setIsManualEstimate(editingRecipe.is_manual_estimate);
      setManualKcal(editingRecipe.manual_kcal !== null ? String(editingRecipe.manual_kcal) : '');
      setManualP(editingRecipe.manual_protein_g !== null ? String(editingRecipe.manual_protein_g) : '');
      setManualC(
        editingRecipe.manual_carbohydrate_g !== null
          ? String(editingRecipe.manual_carbohydrate_g)
          : '',
      );
      setManualG(editingRecipe.manual_fat_g !== null ? String(editingRecipe.manual_fat_g) : '');
      setManualF(editingRecipe.manual_fibre_g !== null ? String(editingRecipe.manual_fibre_g) : '');
      setManualCost(
        editingRecipe.manual_estimated_cost_eur !== null
          ? String(editingRecipe.manual_estimated_cost_eur)
          : '',
      );
      setNotes(editingRecipe.preparation_notes ?? '');
      const existingIngs = ingredientsByRecipeId.get(editingRecipe.id) ?? [];
      setRows(
        existingIngs.map((ing, i) => ({
          key: `${ing.id}-${i}`,
          food_id: ing.food_id,
          quantity: String(ing.quantity),
          unit: ing.unit,
          prep_state: ing.prep_state,
        })),
      );
    } else {
      setName('');
      setCode('');
      setCategory('Pasto principale');
      setPrepMinutes('15');
      setLogisticsLabel('A casa');
      setRequiresFridge(false);
      setRequiresMicrowave(false);
      setIsManualEstimate(foods.length === 0);
      setManualKcal('');
      setManualP('');
      setManualC('');
      setManualG('');
      setManualF('');
      setManualCost('');
      setNotes('');
      setRows(
        foods[0]
          ? [
              {
                key: 'new-0',
                food_id: foods[0].id,
                quantity: '100',
                unit: foods[0].unit,
                prep_state: 'crudo',
              },
            ]
          : [],
      );
    }
  }, [open, editingRecipe, ingredientsByRecipeId, foods]);

  const liveTotals = useMemo(() => {
    const parseOpt = (s: string) => {
      const n = Number(s.replace(',', '.'));
      return s.trim() === '' || !Number.isFinite(n) ? null : n;
    };
    const draftRecipe: Recipe = {
      id: editingRecipe?.id ?? 'draft',
      user_id: 'draft',
      external_source_id: code || null,
      name: name || 'Bozza',
      category,
      servings: 1,
      is_manual_estimate: isManualEstimate,
      manual_kcal: parseOpt(manualKcal),
      manual_protein_g: parseOpt(manualP),
      manual_carbohydrate_g: parseOpt(manualC),
      manual_fat_g: parseOpt(manualG),
      manual_fibre_g: parseOpt(manualF),
      manual_estimated_cost_eur: parseOpt(manualCost),
      prep_minutes: parseOpt(prepMinutes),
      logistics_label: logisticsLabel,
      requires_fridge: requiresFridge,
      requires_microwave: requiresMicrowave,
      preparation_notes: notes || null,
      image_storage_path: null,
      revision: 1,
      created_at: '',
      updated_at: '',
    };
    const draftIngs: RecipeIngredient[] = rows
      .map((r, idx) => {
        const qty = Number(r.quantity.replace(',', '.'));
        if (!r.food_id || !Number.isFinite(qty) || qty <= 0) return null;
        return {
          id: r.key,
          user_id: 'draft',
          recipe_id: draftRecipe.id,
          food_id: r.food_id,
          quantity: qty,
          unit: r.unit,
          prep_state: r.prep_state,
          sort_order: idx,
          revision: 1,
        };
      })
      .filter((x): x is RecipeIngredient => x !== null);

    return computeRecipeTotals(draftRecipe, draftIngs, foodsById, 1);
  }, [
    editingRecipe,
    code,
    name,
    category,
    isManualEstimate,
    manualKcal,
    manualP,
    manualC,
    manualG,
    manualF,
    manualCost,
    prepMinutes,
    logisticsLabel,
    requiresFridge,
    requiresMicrowave,
    notes,
    rows,
    foodsById,
  ]);

  function addIngredientRow() {
    if (foods.length === 0) return;
    setRows((prev) => [
      ...prev,
      {
        key: `row-${Date.now()}-${prev.length}`,
        food_id: foods[0].id,
        quantity: '100',
        unit: foods[0].unit,
        prep_state: 'crudo',
      },
    ]);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const parseOpt = (s: string) => {
        const n = Number(s.replace(',', '.'));
        return s.trim() === '' || !Number.isFinite(n) ? null : n;
      };
      const cleanIngredients = isManualEstimate
        ? []
        : rows
            .map((r, idx) => {
              const qty = Number(r.quantity.replace(',', '.'));
              if (!r.food_id || !Number.isFinite(qty) || qty <= 0) return null;
              return {
                food_id: r.food_id,
                quantity: qty,
                unit: r.unit,
                prep_state: r.prep_state,
                sort_order: idx,
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null);

      await upsertRecipe({
        id: editingRecipe?.id,
        external_source_id: code.trim() || null,
        name: name.trim(),
        category,
        servings: 1,
        is_manual_estimate: isManualEstimate,
        manual_kcal: isManualEstimate ? parseOpt(manualKcal) : null,
        manual_protein_g: isManualEstimate ? parseOpt(manualP) : null,
        manual_carbohydrate_g: isManualEstimate ? parseOpt(manualC) : null,
        manual_fat_g: isManualEstimate ? parseOpt(manualG) : null,
        manual_fibre_g: isManualEstimate ? parseOpt(manualF) : null,
        manual_estimated_cost_eur: isManualEstimate ? parseOpt(manualCost) : null,
        prep_minutes: parseOpt(prepMinutes),
        logistics_label: logisticsLabel.trim() || 'A casa',
        requires_fridge: requiresFridge,
        requires_microwave: requiresMicrowave,
        preparation_notes: notes.trim() || null,
        ingredients: cleanIngredients,
      });

      showToast(
        editingRecipe
          ? 'Ricetta aggiornata: le stime future sono ricalcolate, i pasti già registrati restano invariati.'
          : 'Nuova ricetta salvata.',
      );
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore salvataggio ricetta.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={editingRecipe ? `Modifica ricetta ${editingRecipe.external_source_id ?? ''}` : 'Nuova ricetta'}
      subtitle="Aggiornare ingredienti o quantità ricalcola piano e stime future, senza toccare gli snapshot passati."
    >
      <form onSubmit={handleSubmit} className="stack-sm">
        <div className="callout callout-forest tnum">
          <div className="row-between">
            <strong>{formatKcal(liveTotals.kcal)}</strong>
            <span>Costo stimato: {formatEuro(liveTotals.planned_cost_eur)}</span>
          </div>
          <div style={{ fontSize: '0.82rem', marginTop: 2 }}>
            P {formatGrams(liveTotals.protein_g)} · C {formatGrams(liveTotals.carbohydrate_g)} · G{' '}
            {formatGrams(liveTotals.fat_g)} · Fibre {formatGrams(liveTotals.fibre_g)}
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="rc-name">Nome ricetta *</label>
            <input
              id="rc-name"
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="rc-code">Codice (es. C1, P1)</label>
            <input
              id="rc-code"
              className="input"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
        </div>

        <div className="form-grid-3">
          <div className="field">
            <label htmlFor="rc-cat">Categoria</label>
            <select
              id="rc-cat"
              className="select"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="Colazione">Colazione</option>
              <option value="Spuntino">Spuntino</option>
              <option value="Merenda">Merenda</option>
              <option value="Pasto principale">Pasto principale</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="rc-min">Minuti prep.</label>
            <input
              id="rc-min"
              className="input tnum"
              type="number"
              min="0"
              value={prepMinutes}
              onChange={(e) => setPrepMinutes(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="rc-log">Logistica</label>
            <input
              id="rc-log"
              className="input"
              value={logisticsLabel}
              onChange={(e) => setLogisticsLabel(e.target.value)}
            />
          </div>
        </div>

        <div className="row-wrap">
          <label className="row" style={{ cursor: 'pointer', fontSize: '0.84rem' }}>
            <input
              type="checkbox"
              checked={requiresFridge}
              onChange={(e) => setRequiresFridge(e.target.checked)}
            />
            <span>Richiede frigorifero</span>
          </label>
          <label className="row" style={{ cursor: 'pointer', fontSize: '0.84rem' }}>
            <input
              type="checkbox"
              checked={requiresMicrowave}
              onChange={(e) => setRequiresMicrowave(e.target.checked)}
            />
            <span>Richiede microonde / riscaldamento</span>
          </label>
          <label className="row" style={{ cursor: 'pointer', fontSize: '0.84rem' }}>
            <input
              type="checkbox"
              checked={isManualEstimate}
              onChange={(e) => setIsManualEstimate(e.target.checked)}
            />
            <span>Voce manuale stimata (es. cena fuori)</span>
          </label>
        </div>

        {isManualEstimate ? (
          <div className="stack-xs">
            <div className="form-grid-3">
              <div className="field">
                <label>kcal stimate</label>
                <input className="input tnum" type="number" step="any" value={manualKcal} onChange={(e) => setManualKcal(e.target.value)} />
              </div>
              <div className="field">
                <label>Proteine g</label>
                <input className="input tnum" type="number" step="any" value={manualP} onChange={(e) => setManualP(e.target.value)} />
              </div>
              <div className="field">
                <label>Carboidrati g</label>
                <input className="input tnum" type="number" step="any" value={manualC} onChange={(e) => setManualC(e.target.value)} />
              </div>
            </div>
            <div className="form-grid-3">
              <div className="field">
                <label>Grassi g</label>
                <input className="input tnum" type="number" step="any" value={manualG} onChange={(e) => setManualG(e.target.value)} />
              </div>
              <div className="field">
                <label>Fibre g</label>
                <input className="input tnum" type="number" step="any" value={manualF} onChange={(e) => setManualF(e.target.value)} />
              </div>
              <div className="field">
                <label>Costo stimato €</label>
                <input className="input tnum" type="number" step="0.01" value={manualCost} onChange={(e) => setManualCost(e.target.value)} />
              </div>
            </div>
          </div>
        ) : (
          <div className="stack-xs">
            <div className="row-between">
              <strong style={{ fontSize: '0.88rem' }}>Ingredienti ({rows.length})</strong>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                disabled={foods.length === 0}
                onClick={addIngredientRow}
              >
                <Plus size={14} /> Aggiungi ingrediente
              </button>
            </div>
            {rows.map((r) => (
              <div
                key={r.key}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(0, 1.8fr) 82px 72px 38px',
                  gap: 6,
                  alignItems: 'center',
                }}
              >
                <select
                  className="select"
                  value={r.food_id}
                  onChange={(e) => {
                    const f = foodsById.get(e.target.value);
                    setRows((prev) =>
                      prev.map((it) =>
                        it.key === r.key
                          ? { ...it, food_id: e.target.value, unit: f?.unit ?? it.unit }
                          : it,
                      ),
                    );
                  }}
                >
                  {foods.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <input
                  className="input tnum"
                  type="number"
                  step="any"
                  min="0.1"
                  aria-label="Quantità ingrediente"
                  value={r.quantity}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((it) => (it.key === r.key ? { ...it, quantity: e.target.value } : it)),
                    )
                  }
                />
                <select
                  className="select"
                  value={r.unit}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((it) =>
                        it.key === r.key ? { ...it, unit: e.target.value as Unit } : it,
                      ),
                    )
                  }
                >
                  <option value="g">g</option>
                  <option value="ml">ml</option>
                  <option value="pz">pz</option>
                </select>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-label="Rimuovi ingrediente"
                  style={{ minWidth: 36, padding: 0, color: 'var(--danger)' }}
                  onClick={() => setRows((prev) => prev.filter((it) => it.key !== r.key))}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="field">
          <label htmlFor="rc-notes">Preparazione e note</label>
          <textarea
            id="rc-notes"
            className="textarea"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        {/* Foto privata della ricetta (distinta dalla foto del singolo pasto consumato, SPEC §5) */}
        {editingRecipe && (
          <div className="card card-strong stack-xs" style={{ padding: 12, borderRadius: 12 }}>
            <div className="row-between">
              <strong style={{ fontSize: '0.84rem' }}>Foto ricetta (archivio privato)</strong>
              <span className="badge">Distinta dalle foto pasto</span>
            </div>
            <PrivateMediaImage
              storagePath={
                (dataset?.recipes ?? []).find((r) => r.id === editingRecipe.id)?.image_storage_path
              }
              alt={`Foto ricetta ${editingRecipe.name}`}
              height={140}
              showNeutralPlaceholder
            />
            <div className="row-wrap" style={{ gap: 6 }}>
              <input
                id="rc-photo-input"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => void handleRecipePhotoChange(e)}
              />
              <label htmlFor="rc-photo-input" className="btn btn-soft btn-sm" style={{ cursor: 'pointer' }}>
                <Camera size={14} /> {uploadingPhoto ? 'Caricamento...' : 'Carica / cambia foto'}
              </label>
              {(dataset?.recipes ?? []).find((r) => r.id === editingRecipe.id)?.image_storage_path && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ color: 'var(--danger)' }}
                  onClick={() =>
                    void removeRecipePhoto(editingRecipe.id).then(() => showToast('Foto ricetta rimossa.'))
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
            {saving ? 'Salvataggio...' : 'Salva ricetta'}
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}
