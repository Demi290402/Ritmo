import { useState } from 'react';
import { Droplets, RotateCcw } from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { computeWaterTotalForDate } from '../../domain/nutrition';
import { formatWaterMl } from '../../domain/format';

interface WaterCardProps {
  dateIso: string;
}

/**
 * Widget acqua condiviso fra Oggi e Giornata: legge e scrive gli stessi `water_events` (G01).
 */
export function WaterCard({ dateIso }: WaterCardProps) {
  const { dataset, activeTarget, addWater, showToast } = useApp();
  const [busy, setBusy] = useState(false);

  const events = dataset?.waterEvents ?? [];
  const totalMl = computeWaterTotalForDate(events, dateIso);
  const targetMl = activeTarget?.water_ml ?? null;
  const pct = targetMl && targetMl > 0 ? Math.min(100, Math.round((totalMl / targetMl) * 100)) : null;

  const lastPositive = [...events]
    .filter((e) => e.event_date === dateIso && e.amount_ml > 0)
    .pop();

  async function handleAdd(ml: number) {
    if (busy) return;
    setBusy(true);
    try {
      await addWater(dateIso, ml);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore registrazione acqua.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleUndo() {
    if (busy || !lastPositive || totalMl <= 0) return;
    setBusy(true);
    try {
      const deduct = Math.min(totalMl, lastPositive.amount_ml);
      await addWater(dateIso, -deduct, lastPositive.id);
      showToast(`Annullati ${deduct} ml.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore annullamento acqua.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card stack-sm" aria-label="Acqua della giornata">
      <div className="row-between">
        <div className="row" style={{ gap: 8 }}>
          <Droplets size={18} color="var(--forest)" />
          <h3 className="card-title">Acqua</h3>
        </div>
        <span className="tnum" style={{ fontWeight: 700, fontSize: '1.05rem' }}>
          {formatWaterMl(totalMl)}
          {targetMl ? (
            <span className="muted" style={{ fontWeight: 500 }}>
              {' '}
              / {formatWaterMl(targetMl)}
            </span>
          ) : null}
        </span>
      </div>

      {pct !== null && (
        <div className="progress-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="progress-fill" style={{ width: `${pct}%` }} />
        </div>
      )}

      <div className="row-wrap">
        <button
          type="button"
          className="btn btn-soft btn-sm"
          disabled={busy}
          onClick={() => void handleAdd(250)}
        >
          +250 ml
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={busy}
          onClick={() => void handleAdd(500)}
        >
          +500 ml
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={busy || totalMl <= 0}
          onClick={() => void handleUndo()}
          aria-label="Annulla ultima aggiunta acqua"
        >
          <RotateCcw size={14} />
          <span>Annulla</span>
        </button>
      </div>
    </section>
  );
}
