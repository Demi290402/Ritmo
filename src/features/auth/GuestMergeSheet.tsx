import { useState } from 'react';
import { ArrowRightLeft, CheckCircle2, ShieldCheck, Trash2 } from 'lucide-react';
import { BottomSheet } from '../../components/BottomSheet';
import type { UserDataset } from '../../domain/types';

interface GuestMergeSheetProps {
  open: boolean;
  guestDataset: UserDataset | null;
  targetAccountLabel: string;
  onMerge: () => Promise<void>;
  onDiscard: () => Promise<void>;
  onDefer: () => void;
}

export function GuestMergeSheet({
  open,
  guestDataset,
  targetAccountLabel,
  onMerge,
  onDiscard,
  onDefer,
}: GuestMergeSheetProps) {
  const [busy, setBusy] = useState<'merge' | 'discard' | null>(null);

  if (!guestDataset) return null;

  const stats = [
    { label: 'Alimenti', count: guestDataset.foods.length },
    { label: 'Ricette', count: guestDataset.recipes.length },
    { label: 'Pasti previsti', count: guestDataset.plannedMeals.length },
    { label: 'Pasti nel diario', count: guestDataset.mealLogs.length },
    { label: 'Acquisti reali', count: guestDataset.purchases.length },
    { label: 'Allenamenti / Cardio', count: guestDataset.workoutSessions.length + guestDataset.cardioLogs.length },
    { label: 'Misure corpo', count: guestDataset.bodyMeasurements.length },
    { label: 'Attività giornata', count: guestDataset.dayActivities.length },
    { label: 'Eventi acqua', count: guestDataset.waterEvents.length },
  ].filter((s) => s.count > 0);

  async function handleMerge() {
    setBusy('merge');
    try {
      await onMerge();
    } finally {
      setBusy(null);
    }
  }

  async function handleDiscard() {
    setBusy('discard');
    try {
      await onDiscard();
    } finally {
      setBusy(null);
    }
  }

  return (
    <BottomSheet
      open={open}
      onClose={onDefer}
      title="Dati locali ospite trovati su questo dispositivo"
    >
      <div className="stack-md">
        <div className="callout callout-forest row" style={{ alignItems: 'flex-start' }}>
          <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            Hai creato dati nella <strong>modalità ospite locale</strong> isolata. Puoi unirli nel
            tuo account <strong>{targetAccountLabel}</strong> con deduplicazione (nessun duplicato e
            nessuna perdita), rimandare la scelta oppure scartarli.
          </span>
        </div>

        <div className="kpi-grid">
          {stats.map((s) => (
            <div key={s.label} className="kpi-box">
              <span className="kpi-label">{s.label}</span>
              <span className="kpi-value">{s.count}</span>
            </div>
          ))}
        </div>

        <p className="muted" style={{ fontSize: '0.82rem' }}>
          L&apos;unione riassegna la proprietà al tuo account senza modificare i dati già presenti e
          mantiene spente tutte le condivisioni sociali.
        </p>

        <div className="stack-xs">
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={busy !== null}
            onClick={() => void handleMerge()}
          >
            <CheckCircle2 size={17} />
            <span>
              {busy === 'merge' ? 'Unione in corso...' : 'Unisci dati ospite nel mio account'}
            </span>
          </button>

          <button
            type="button"
            className="btn btn-soft btn-block"
            disabled={busy !== null}
            onClick={onDefer}
          >
            <ArrowRightLeft size={16} />
            <span>Mantieni separato (decidi più tardi)</span>
          </button>

          <button
            type="button"
            className="btn btn-danger btn-block"
            disabled={busy !== null}
            onClick={() => void handleDiscard()}
          >
            <Trash2 size={16} />
            <span>{busy === 'discard' ? 'Rimozione...' : 'Scarta i dati ospite locali'}</span>
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}
