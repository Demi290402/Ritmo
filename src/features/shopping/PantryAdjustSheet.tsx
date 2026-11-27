import { useEffect, useState, type FormEvent } from 'react';
import { BottomSheet } from '../../components/BottomSheet';
import { useApp } from '../../app/AppContext';
import { formatNumber } from '../../domain/format';
import type { Food, PantryMovementReason } from '../../domain/types';

interface PantryAdjustSheetProps {
  food: Food | null;
  onClose: () => void;
}

export function PantryAdjustSheet({ food, onClose }: PantryAdjustSheetProps) {
  const { pantryAvailableByFoodId, todayIso, adjustPantryStock, showToast } = useApp();

  const currentQty = food ? pantryAvailableByFoodId.get(food.id) ?? 0 : 0;
  const [targetQty, setTargetQty] = useState('0');
  const [reason, setReason] = useState<PantryMovementReason>('manual_adjustment');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!food) return;
    setTargetQty(String(Math.round(currentQty * 100) / 100));
    setReason('manual_adjustment');
    setNotes('');
  }, [food, currentQty]);

  if (!food) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!food || saving) return;
    const desired = Number(targetQty.replace(',', '.'));
    if (!Number.isFinite(desired) || desired < 0) {
      showToast('Inserisci una quantità valida (≥ 0).', 'error');
      return;
    }
    const delta = desired - currentQty;
    if (Math.abs(delta) < 0.0001) {
      onClose();
      return;
    }

    setSaving(true);
    try {
      await adjustPantryStock({
        food_id: food.id,
        movement_date: todayIso,
        delta_quantity: delta,
        unit: food.unit,
        reason,
        notes: notes.trim() || `Dispensa impostata a ${desired} ${food.unit}`,
      });
      showToast(`Dispensa di "${food.name}" aggiornata a ${formatNumber(desired, 0)} ${food.unit}.`);
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore aggiornamento dispensa.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      open={Boolean(food)}
      onClose={onClose}
      title={`Dispensa: ${food.name}`}
      subtitle="Aggiorna la disponibilità reale in casa e ricalcola la cassa prevista senza creare uno scontrino."
    >
      <form onSubmit={handleSubmit} className="stack-sm">
        <div className="callout tnum">
          Disponibilità attuale: <strong>{formatNumber(currentQty, 0)} {food.unit}</strong>
          {food.package_usable_quantity
            ? ` (1 confezione = ${formatNumber(food.package_usable_quantity, 0)} ${food.unit})`
            : ''}
        </div>

        <div className="field">
          <label htmlFor="pa-qty">Nuova disponibilità in casa ({food.unit})</label>
          <input
            id="pa-qty"
            className="input tnum"
            type="number"
            min="0"
            step="any"
            value={targetQty}
            onChange={(e) => setTargetQty(e.target.value)}
            required
          />
          <div className="row-wrap" style={{ marginTop: 4 }}>
            <button type="button" className="chip" onClick={() => setTargetQty('0')}>
              0 {food.unit}
            </button>
            {food.package_usable_quantity && (
              <>
                <button
                  type="button"
                  className="chip"
                  onClick={() => setTargetQty(String(Math.round(food.package_usable_quantity! / 2)))}
                >
                  ½ conf. ({formatNumber(food.package_usable_quantity / 2, 0)} {food.unit})
                </button>
                <button
                  type="button"
                  className="chip"
                  onClick={() => setTargetQty(String(food.package_usable_quantity!))}
                >
                  1 conf. ({formatNumber(food.package_usable_quantity, 0)} {food.unit})
                </button>
              </>
            )}
          </div>
        </div>

        <div className="field">
          <label htmlFor="pa-reason">Motivo movimento tracciato</label>
          <select
            id="pa-reason"
            className="select"
            value={reason}
            onChange={(e) => setReason(e.target.value as PantryMovementReason)}
          >
            <option value="manual_adjustment">Rettifica inventario</option>
            <option value="initial_stock">Scorta già presente in casa</option>
            <option value="consumption">Consumo fuori piano</option>
            <option value="waste">Scarto / scaduto</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="pa-notes">Note facoltative</label>
          <input
            id="pa-notes"
            className="input"
            placeholder="Es. Confezione già aperta in frigo"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Annulla
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Salvataggio...' : 'Aggiorna dispensa'}
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}
