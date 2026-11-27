import { useEffect, useState, type FormEvent } from 'react';
import { BottomSheet } from '../../components/BottomSheet';
import { useApp } from '../../app/AppContext';
import { formatMonthKeyLong } from '../../domain/dates';
import type { MonthlyBudget } from '../../domain/types';

interface BudgetSheetProps {
  open: boolean;
  monthKey: string;
  existingBudget: MonthlyBudget | null;
  onClose: () => void;
}

export function BudgetSheet({ open, monthKey, existingBudget, onClose }: BudgetSheetProps) {
  const { saveMonthlyBudget, showToast } = useApp();

  const [limitEur, setLimitEur] = useState('');
  const [thresholdPct, setThresholdPct] = useState('80');
  const [includeRestaurant, setIncludeRestaurant] = useState(false);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLimitEur(existingBudget ? String(existingBudget.limit_eur) : '');
    setThresholdPct(existingBudget ? String(existingBudget.warning_threshold_pct) : '80');
    setIncludeRestaurant(existingBudget?.include_restaurant_in_total ?? false);
    setNotes(existingBudget?.notes ?? '');
  }, [open, existingBudget]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const limit = limitEur.trim() === '' ? 0 : Number(limitEur.replace(',', '.'));
    const thr = Math.min(100, Math.max(1, Math.round(Number(thresholdPct) || 80)));
    if (!Number.isFinite(limit) || limit < 0) {
      showToast('Inserisci un limite mensile valido (0 per disattivare il limite).', 'error');
      return;
    }

    setSaving(true);
    try {
      await saveMonthlyBudget({
        month_key: monthKey,
        limit_eur: limit,
        warning_threshold_pct: thr,
        include_restaurant_in_total: includeRestaurant,
        notes: notes.trim() || null,
      });
      showToast(
        limit > 0
          ? `Budget di ${formatMonthKeyLong(monthKey)} salvato.`
          : 'Limite mensile rimosso (0 € = nessun limite attivo).',
      );
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore salvataggio budget.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={`Budget mensile · ${formatMonthKeyLong(monthKey)}`}
      subtitle="Indicatore informativo. Imposta 0 € per disattivare il limite senza errori di calcolo."
    >
      <form onSubmit={handleSubmit} className="stack-sm">
        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="bg-limit">Limite mensile €</label>
            <input
              id="bg-limit"
              className="input tnum"
              type="number"
              min="0"
              step="1"
              placeholder="Es. 280"
              value={limitEur}
              onChange={(e) => setLimitEur(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="bg-thr">Soglia avviso (%)</label>
            <input
              id="bg-thr"
              className="input tnum"
              type="number"
              min="1"
              max="100"
              value={thresholdPct}
              onChange={(e) => setThresholdPct(e.target.value)}
            />
          </div>
        </div>

        <label className="row" style={{ cursor: 'pointer', fontSize: '0.86rem' }}>
          <input
            type="checkbox"
            checked={includeRestaurant}
            onChange={(e) => setIncludeRestaurant(e.target.checked)}
          />
          <span>
            Includi la spesa ristorazione nel totale alimentare mensile (mantenendo comunque il sottototale separato)
          </span>
        </label>

        <div className="field">
          <label htmlFor="bg-notes">Note facoltative</label>
          <input
            id="bg-notes"
            className="input"
            placeholder="Es. Esclude cene fuori di lavoro"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Annulla
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Salvataggio...' : 'Salva budget'}
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}
