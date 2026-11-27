import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Minus,
  Pause,
  Play,
  Plus,
  SkipForward,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { BottomSheet } from '../../components/BottomSheet';
import { formatNumber } from '../../domain/format';
import {
  computeRestTimerRemainingSeconds,
  computeSessionSummary,
  formatTimerClock,
  LOAD_TYPE_LABELS_IT,
  RPE_LABELS_IT,
} from '../../domain/workouts';
import type { WorkoutSession, WorkoutSet } from '../../domain/types';

interface ActiveSessionViewProps {
  session: WorkoutSession;
  sets: WorkoutSet[];
  onExitView: () => void;
}

export function ActiveSessionView({ session, sets, onExitView }: ActiveSessionViewProps) {
  const {
    updateWorkoutSession,
    updateWorkoutSet,
    addExtraWorkoutSet,
    deleteWorkoutSet,
    showToast,
  } = useApp();

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [finishSheetOpen, setFinishSheetOpen] = useState(false);
  const [rpe, setRpe] = useState<number | null>(session.rpe_1_10);
  const [sessionNotes, setSessionNotes] = useState(session.notes ?? '');
  const [busySetId, setBusySetId] = useState<string | null>(null);
  const [savingFinish, setSavingFinish] = useState(false);

  // Ricalcolo timer dal timestamp persistito (A03): resiste a sospensione pagina / cambio tab / reload
  useEffect(() => {
    const syncClock = () => setNowMs(Date.now());
    const id = window.setInterval(syncClock, 250);
    document.addEventListener('visibilitychange', syncClock);
    window.addEventListener('focus', syncClock);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', syncClock);
      window.removeEventListener('focus', syncClock);
    };
  }, []);

  const timer = computeRestTimerRemainingSeconds(
    session.rest_timer_end_at,
    session.rest_timer_paused_remaining_sec,
    nowMs,
  );

  const summary = useMemo(() => computeSessionSummary(session, sets), [session, sets]);

  // Raggruppa le serie per esercizio mantenendo l'ordine originale
  const exerciseGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        exerciseId: string | null;
        name: string;
        order: number;
        loadType: WorkoutSet['load_type'];
        restSeconds: number;
        targetRepsLabel: string | null;
        sets: WorkoutSet[];
      }
    >();

    const sorted = [...sets].sort(
      (a, b) => a.exercise_order - b.exercise_order || a.set_number - b.set_number,
    );

    for (const s of sorted) {
      const k = `${s.exercise_order}::${s.exercise_id ?? s.exercise_name_snapshot}`;
      const existing = map.get(k);
      if (existing) {
        existing.sets.push(s);
      } else {
        map.set(k, {
          key: k,
          exerciseId: s.exercise_id,
          name: s.exercise_name_snapshot,
          order: s.exercise_order,
          loadType: s.load_type,
          restSeconds: s.rest_seconds,
          targetRepsLabel: s.target_reps_label,
          sets: [s],
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.order - b.order);
  }, [sets]);

  async function startRestTimer(seconds: number) {
    if (seconds <= 0) return;
    const endIso = new Date(Date.now() + seconds * 1000).toISOString();
    await updateWorkoutSession(session.id, {
      rest_timer_end_at: endIso,
      rest_timer_duration_sec: seconds,
      rest_timer_paused_remaining_sec: null,
    });
  }

  async function handlePauseTimer() {
    const rem = timer.remainingSeconds;
    await updateWorkoutSession(session.id, {
      rest_timer_end_at: null,
      rest_timer_paused_remaining_sec: rem > 0 ? rem : null,
    });
  }

  async function handleResumeTimer() {
    const rem = session.rest_timer_paused_remaining_sec ?? 0;
    if (rem <= 0) return;
    await startRestTimer(rem);
  }

  async function handleSkipTimer() {
    await updateWorkoutSession(session.id, {
      rest_timer_end_at: null,
      rest_timer_paused_remaining_sec: null,
    });
  }

  async function handleExtendTimer(deltaSec: number) {
    const base = timer.remainingSeconds > 0 ? timer.remainingSeconds : 30;
    const next = Math.max(5, base + deltaSec);
    if (timer.isPaused) {
      await updateWorkoutSession(session.id, {
        rest_timer_paused_remaining_sec: next,
      });
    } else {
      await startRestTimer(next);
    }
  }

  async function handleToggleConfirm(s: WorkoutSet) {
    if (busySetId === s.id) return;
    setBusySetId(s.id);
    try {
      const nextConfirmed = !s.confirmed;
      await updateWorkoutSet(s.id, {
        confirmed: nextConfirmed,
        confirmed_at: nextConfirmed ? new Date().toISOString() : null,
      });
      // Avvia recupero basato su timestamp alla conferma della serie (A03)
      if (nextConfirmed && s.rest_seconds > 0) {
        await startRestTimer(s.rest_seconds);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore conferma serie.', 'error');
    } finally {
      setBusySetId(null);
    }
  }

  async function handleAdjustSet(s: WorkoutSet, patch: { reps?: number | null; load_kg?: number | null }) {
    try {
      await updateWorkoutSet(s.id, patch);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore modifica serie.', 'error');
    }
  }

  async function handlePauseSession() {
    await updateWorkoutSession(session.id, {
      status: 'paused',
      notes: sessionNotes.trim() || null,
    });
    showToast('Sessione messa in pausa: puoi riprenderla in qualsiasi momento senza perdere le serie.');
    onExitView();
  }

  async function handleCompleteSession() {
    setSavingFinish(true);
    try {
      await updateWorkoutSession(session.id, {
        status: 'completed',
        ended_at: new Date().toISOString(),
        rpe_1_10: rpe,
        rest_timer_end_at: null,
        rest_timer_paused_remaining_sec: null,
        notes: sessionNotes.trim() || null,
      });
      showToast(
        summary.confirmedSetsCount > 0
          ? `Sessione completata (${summary.confirmedSetsCount} serie confermate, volume ${formatNumber(summary.externalVolumeKg, 0)} kg).`
          : 'Sessione chiusa senza serie confermate.',
      );
      setFinishSheetOpen(false);
      onExitView();
    } finally {
      setSavingFinish(false);
    }
  }

  return (
    <div className="stack-md">
      {/* Intestazione sessione */}
      <div className="card card-accent stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div>
            <div className="row-wrap" style={{ gap: 6 }}>
              <span className="badge badge-terracotta">
                {session.status === 'paused' ? 'In pausa' : 'Sessione in corso'}
              </span>
              <span className="badge tnum">
                {summary.confirmedSetsCount}/{summary.totalSetsCount} serie confermate
              </span>
            </div>
            <h2 className="page-title" style={{ marginTop: 4 }}>
              {session.template_name_snapshot}
            </h2>
          </div>

          <div className="row-wrap" style={{ gap: 6 }}>
            <button type="button" className="btn btn-sm" onClick={() => void handlePauseSession()}>
              <Pause size={15} /> Metti in pausa
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setRpe(session.rpe_1_10);
                setSessionNotes(session.notes ?? '');
                setFinishSheetOpen(true);
              }}
            >
              <CheckCircle2 size={15} /> Completa sessione
            </button>
          </div>
        </div>

        <div className="row-between tnum" style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
          <span>
            Volume confermato:{' '}
            <strong style={{ color: 'var(--text)' }}>
              {formatNumber(summary.externalVolumeKg, 1)} kg
            </strong>{' '}
            <span className="muted">(ripetizioni × carico esterno totale)</span>
          </span>
          <span className="muted">Solo le serie spuntate entrano nello storico</span>
        </div>
      </div>

      {/* Timer recupero da timestamp persistito (A03) */}
      {(timer.isRunning || timer.isPaused) && (
        <section
          className="card card-strong stack-xs"
          aria-live="polite"
          aria-label="Timer di recupero"
          style={{
            borderColor: 'var(--terracotta)',
            background: 'var(--terracotta-soft)',
          }}
        >
          <div className="row-between" style={{ flexWrap: 'wrap' }}>
            <div className="row" style={{ gap: 10 }}>
              <Clock size={22} color="var(--terracotta)" />
              <div>
                <div className="muted" style={{ fontSize: '0.75rem', color: 'var(--terracotta)' }}>
                  {timer.isPaused ? 'Recupero in pausa' : 'Recupero attivo (da timestamp)'}
                </div>
                <strong
                  className="tnum"
                  style={{ fontSize: '1.5rem', lineHeight: 1.1, color: 'var(--text)' }}
                >
                  {formatTimerClock(timer.remainingSeconds)}
                </strong>
              </div>
            </div>

            <div className="row-wrap" style={{ gap: 6 }}>
              {timer.isRunning ? (
                <button type="button" className="btn btn-sm" onClick={() => void handlePauseTimer()}>
                  <Pause size={14} /> Pausa
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void handleResumeTimer()}
                >
                  <Play size={14} /> Riprendi
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleExtendTimer(30)}
              >
                +30 s
              </button>
              <button
                type="button"
                className="btn btn-terracotta btn-sm"
                onClick={() => void handleSkipTimer()}
              >
                <SkipForward size={14} /> Salta
              </button>
            </div>
          </div>
          <p className="muted" style={{ fontSize: '0.74rem' }}>
            Il tempo residuo è calcolato dall&apos;orario di fine e riprende correttamente se cambi app o ricarichi.
            A schermo bloccato la notifica puntuale dipende dal supporto del sistema operativo.
          </p>
        </section>
      )}

      {/* Esercizi e serie */}
      <div className="stack-md">
        {exerciseGroups.map((group) => (
          <section key={group.key} className="card stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap' }}>
              <div>
                <h3 className="card-title">{group.name}</h3>
                <div className="row-wrap" style={{ gap: 6, marginTop: 4 }}>
                  <span className="badge">{LOAD_TYPE_LABELS_IT[group.loadType]}</span>
                  {group.targetRepsLabel && (
                    <span className="badge badge-forest tnum">Target {group.targetRepsLabel} rep</span>
                  )}
                  <span className="badge tnum">Recupero {group.restSeconds} s</span>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={() => {
                  const last = group.sets[group.sets.length - 1];
                  void addExtraWorkoutSet({
                    session_id: session.id,
                    exercise_id: group.exerciseId,
                    exercise_name_snapshot: group.name,
                    exercise_order: group.order,
                    set_number: group.sets.length + 1,
                    target_reps_label: group.targetRepsLabel,
                    load_type: group.loadType,
                    reps: last?.reps ?? 8,
                    load_kg: last?.load_kg ?? null,
                    rest_seconds: group.restSeconds,
                  });
                }}
              >
                <Plus size={14} /> Aggiungi serie
              </button>
            </div>

            <div className="stack-xs">
              {group.sets.map((s) => (
                <div
                  key={s.id}
                  className="card card-strong stack-xs"
                  style={{
                    padding: '10px 12px',
                    borderRadius: 12,
                    borderColor: s.confirmed ? 'var(--forest)' : 'var(--border)',
                    background: s.confirmed ? 'var(--forest-soft)' : 'var(--surface-strong)',
                  }}
                >
                  <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <span
                        className={`badge tnum ${s.confirmed ? 'badge-forest' : ''}`}
                        style={{ fontWeight: 700 }}
                      >
                        Serie {s.set_number}
                      </span>
                      <span className="muted" style={{ fontSize: '0.76rem' }}>
                        {s.confirmed ? 'Confermata' : 'Precompilata (non conteggiata)'}
                      </span>
                    </div>

                    <div className="row" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className={`btn btn-sm ${s.confirmed ? 'btn-primary' : 'btn-soft'}`}
                        aria-pressed={s.confirmed}
                        disabled={busySetId === s.id}
                        onClick={() => void handleToggleConfirm(s)}
                      >
                        <Check size={15} />
                        {s.confirmed ? 'Confermata' : 'Conferma'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label={`Elimina serie ${s.set_number} di ${group.name}`}
                        onClick={() => void deleteWorkoutSet(s.id)}
                        style={{ minWidth: 34, padding: '0 6px', color: 'var(--danger)' }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Controlli ripetizioni e carico (tastiera + stepper accessibili) */}
                  <div className="form-grid-2" style={{ gap: 8 }}>
                    <div className="field">
                      <label htmlFor={`reps-${s.id}`}>Ripetizioni</label>
                      <div className="row" style={{ gap: 3 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          aria-label={`Riduci ripetizioni serie ${s.set_number}`}
                          style={{ minWidth: 32, padding: '0 4px', flexShrink: 0 }}
                          onClick={() =>
                            void handleAdjustSet(s, { reps: Math.max(0, (s.reps ?? 0) - 1) })
                          }
                        >
                          <Minus size={14} />
                        </button>
                        <input
                          id={`reps-${s.id}`}
                          className="input tnum"
                          type="number"
                          min="0"
                          style={{
                            minWidth: 0,
                            flex: 1,
                            minHeight: 38,
                            textAlign: 'center',
                            padding: '6px 4px',
                            fontSize: '0.88rem',
                          }}
                          value={s.reps ?? ''}
                          onChange={(e) => {
                            const v = e.target.value.trim();
                            void handleAdjustSet(s, {
                              reps: v === '' ? null : Math.max(0, Math.round(Number(v))),
                            });
                          }}
                        />
                        <button
                          type="button"
                          className="btn btn-sm"
                          aria-label={`Aumenta ripetizioni serie ${s.set_number}`}
                          style={{ minWidth: 32, padding: '0 4px', flexShrink: 0 }}
                          onClick={() => void handleAdjustSet(s, { reps: (s.reps ?? 0) + 1 })}
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    </div>

                    <div className="field">
                      <label htmlFor={`kg-${s.id}`}>
                        {s.load_type === 'dumbbell_per_hand'
                          ? 'Kg (per mano)'
                          : s.load_type === 'bodyweight'
                            ? 'Zavorra kg (opz.)'
                            : s.load_type === 'assisted'
                              ? 'Assistenza kg'
                              : 'Carico (kg)'}
                      </label>
                      <div className="row" style={{ gap: 3 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          aria-label={`Riduci carico serie ${s.set_number}`}
                          style={{ minWidth: 32, padding: '0 4px', flexShrink: 0 }}
                          onClick={() =>
                            void handleAdjustSet(s, {
                              load_kg: Math.max(0, Math.round(((s.load_kg ?? 0) - 2.5) * 100) / 100),
                            })
                          }
                        >
                          <Minus size={14} />
                        </button>
                        <input
                          id={`kg-${s.id}`}
                          className="input tnum"
                          type="number"
                          step="0.5"
                          min="0"
                          placeholder="—"
                          style={{
                            minWidth: 0,
                            flex: 1,
                            minHeight: 38,
                            textAlign: 'center',
                            padding: '6px 4px',
                            fontSize: '0.88rem',
                          }}
                          value={s.load_kg ?? ''}
                          onChange={(e) => {
                            const v = e.target.value.trim().replace(',', '.');
                            const num = Number(v);
                            void handleAdjustSet(s, {
                              load_kg: v === '' ? null : Number.isFinite(num) && num >= 0 ? num : s.load_kg,
                            });
                          }}
                        />
                        <button
                          type="button"
                          className="btn btn-sm"
                          aria-label={`Aumenta carico serie ${s.set_number}`}
                          style={{ minWidth: 32, padding: '0 4px', flexShrink: 0 }}
                          onClick={() =>
                            void handleAdjustSet(s, {
                              load_kg: Math.round(((s.load_kg ?? 0) + 2.5) * 100) / 100,
                            })
                          }
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>

      {/* Bottom sheet chiusura sessione (con RPE 1–10 e note, anche parziale) */}
      <BottomSheet
        open={finishSheetOpen}
        onClose={() => setFinishSheetOpen(false)}
        title="Completa sessione di allenamento"
        subtitle="Puoi chiudere la sessione anche se parziale: verranno conteggiate solo le serie confermate."
      >
        <div className="stack-sm">
          <div className="callout callout-forest tnum">
            Serie confermate: <strong>{summary.confirmedSetsCount}</strong> su {summary.totalSetsCount} ·
            Volume esterno confermato: <strong>{formatNumber(summary.externalVolumeKg, 1)} kg</strong>
          </div>

          <div className="field">
            <label>Fatica percepita (RPE 1–10, facoltativa)</label>
            <div className="row-wrap" style={{ gap: 6 }}>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((val) => (
                <button
                  key={val}
                  type="button"
                  className={`chip tnum${rpe === val ? ' active' : ''}`}
                  aria-pressed={rpe === val}
                  onClick={() => setRpe((prev) => (prev === val ? null : val))}
                  style={{ minWidth: 42, justifyContent: 'center' }}
                >
                  {val}
                </button>
              ))}
            </div>
            {rpe !== null && (
              <p className="muted" style={{ marginTop: 4 }}>
                RPE {rpe}/10 — <strong>{RPE_LABELS_IT[rpe]}</strong>
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor="ws-end-notes">Note sessione (facoltative)</label>
            <textarea
              id="ws-end-notes"
              className="textarea"
              placeholder="Sensazioni, tecnica, recupero o dolori da ricordare..."
              value={sessionNotes}
              onChange={(e) => setSessionNotes(e.target.value)}
            />
          </div>

          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setFinishSheetOpen(false)}
            >
              Continua allenamento
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={savingFinish}
              onClick={() => void handleCompleteSession()}
            >
              {savingFinish ? 'Chiusura...' : 'Salva e chiudi sessione'}
            </button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
