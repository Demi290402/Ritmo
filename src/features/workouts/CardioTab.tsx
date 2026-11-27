import { useMemo, useState, type FormEvent } from 'react';
import { Footprints, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { formatItalianShortDate } from '../../domain/dates';
import { formatNumber } from '../../domain/format';
import {
  CARDIO_TYPE_LABELS_IT,
  computeCardioMetrics,
  computeCardioSegmentBreakdown,
} from '../../domain/workouts';
import type { CardioActivityType, CardioLog, CardioSegment } from '../../domain/types';

interface DraftSegment {
  key: string;
  label: string;
  activity_type: CardioSegment['activity_type'];
  distance_km: string;
  duration_min: string;
  duration_sec: string;
}

export function CardioTab({ cardioLogs }: { cardioLogs: CardioLog[] }) {
  const { todayIso, logCardio, deleteCardioLog, showToast } = useApp();

  const [logDate, setLogDate] = useState(todayIso);
  const [activityType, setActivityType] = useState<CardioActivityType>('running');
  const [distanceKm, setDistanceKm] = useState('');
  const [durationMin, setDurationMin] = useState('');
  const [durationSec, setDurationSec] = useState('0');
  const [rpe, setRpe] = useState('');
  const [notes, setNotes] = useState('');
  const [useSegments, setUseSegments] = useState(false);
  const [segments, setSegments] = useState<DraftSegment[]>([
    { key: 'seg-1', label: 'Camminata riscaldamento', activity_type: 'walking', distance_km: '', duration_min: '', duration_sec: '0' },
    { key: 'seg-2', label: 'Corsa', activity_type: 'running', distance_km: '', duration_min: '', duration_sec: '0' },
  ]);
  const [saving, setSaving] = useState(false);

  const parsedInput = useMemo(() => {
    if (useSegments) {
      let totalKm = 0;
      let totalSec = 0;
      const validSegs: CardioSegment[] = [];
      for (const s of segments) {
        const km = Number(s.distance_km.replace(',', '.'));
        const mins = Number(s.duration_min || '0');
        const secs = Number(s.duration_sec || '0');
        const dur = Math.round(mins * 60 + secs);
        if (Number.isFinite(km) && km > 0 && Number.isFinite(dur) && dur > 0) {
          totalKm += km;
          totalSec += dur;
          validSegs.push({
            label: s.label.trim() || CARDIO_TYPE_LABELS_IT[s.activity_type],
            activity_type: s.activity_type,
            distance_km: km,
            duration_seconds: dur,
          });
        }
      }
      return {
        distanceKm: totalKm,
        durationSeconds: totalSec,
        segments: validSegs,
        metrics: computeCardioMetrics(totalKm, totalSec),
      };
    }

    const km = Number(distanceKm.replace(',', '.'));
    const mins = Number(durationMin || '0');
    const secs = Number(durationSec || '0');
    const totalSec = Math.round(mins * 60 + secs);
    return {
      distanceKm: Number.isFinite(km) ? km : 0,
      durationSeconds: Number.isFinite(totalSec) ? totalSec : 0,
      segments: [] as CardioSegment[],
      metrics: computeCardioMetrics(km, totalSec),
    };
  }, [useSegments, segments, distanceKm, durationMin, durationSec]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!parsedInput.metrics) {
      showToast('Inserisci distanza (> 0 km) e durata (> 0 sec) valide.', 'error');
      return;
    }
    setSaving(true);
    try {
      const rpeNum = rpe.trim() ? Math.min(10, Math.max(1, Math.round(Number(rpe)))) : null;
      await logCardio({
        log_date: logDate,
        activity_type: useSegments ? 'mixed' : activityType,
        distance_km: parsedInput.distanceKm,
        duration_seconds: parsedInput.durationSeconds,
        segments_json: parsedInput.segments,
        rpe_1_10: rpeNum && Number.isFinite(rpeNum) ? rpeNum : null,
        notes: notes.trim() || null,
      });
      setDistanceKm('');
      setDurationMin('');
      setDurationSec('0');
      setRpe('');
      setNotes('');
      showToast('Sessione cardio registrata.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore salvataggio cardio.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="stack-md">
      <form onSubmit={handleSubmit} className="card stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 8 }}>
            <Footprints size={18} color="var(--terracotta)" />
            <h2 className="card-title">Registra sessione cardio</h2>
          </div>
          <label className="row" style={{ fontSize: '0.82rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={useSegments}
              onChange={(e) => setUseSegments(e.target.checked)}
            />
            <span>Segmenti distinti (es. camminata + corsa)</span>
          </label>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="cd-date">Data</label>
            <input
              id="cd-date"
              className="input tnum"
              type="date"
              value={logDate}
              onChange={(e) => setLogDate(e.target.value)}
              required
            />
          </div>
          {!useSegments && (
            <div className="field">
              <label htmlFor="cd-type">Attività</label>
              <select
                id="cd-type"
                className="select"
                value={activityType}
                onChange={(e) => setActivityType(e.target.value as CardioActivityType)}
              >
                {(Object.entries(CARDIO_TYPE_LABELS_IT) as Array<[CardioActivityType, string]>).map(
                  ([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ),
                )}
              </select>
            </div>
          )}
        </div>

        {!useSegments ? (
          <div className="form-grid-3">
            <div className="field">
              <label htmlFor="cd-km">Distanza (km) *</label>
              <input
                id="cd-km"
                className="input tnum"
                type="number"
                step="0.01"
                min="0.01"
                placeholder="Es. 5"
                value={distanceKm}
                onChange={(e) => setDistanceKm(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="cd-min">Minuti *</label>
              <input
                id="cd-min"
                className="input tnum"
                type="number"
                min="0"
                placeholder="Es. 30"
                value={durationMin}
                onChange={(e) => setDurationMin(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="cd-sec">Secondi</label>
              <input
                id="cd-sec"
                className="input tnum"
                type="number"
                min="0"
                max="59"
                value={durationSec}
                onChange={(e) => setDurationSec(e.target.value)}
              />
            </div>
          </div>
        ) : (
          <div className="stack-xs">
            {segments.map((seg, idx) => (
              <div
                key={seg.key}
                className="card card-strong stack-xs"
                style={{ padding: 10, borderRadius: 12 }}
              >
                <div className="row-between">
                  <span className="badge">Segmento {idx + 1}</span>
                  {segments.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setSegments((p) => p.filter((x) => x.key !== seg.key))}
                      style={{ color: 'var(--danger)', minWidth: 32, padding: '0 6px' }}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
                <div className="form-grid-2">
                  <input
                    className="input"
                    placeholder="Etichetta segmento"
                    value={seg.label}
                    onChange={(e) =>
                      setSegments((p) =>
                        p.map((x) => (x.key === seg.key ? { ...x, label: e.target.value } : x)),
                      )
                    }
                  />
                  <select
                    className="select"
                    value={seg.activity_type}
                    onChange={(e) =>
                      setSegments((p) =>
                        p.map((x) =>
                          x.key === seg.key
                            ? { ...x, activity_type: e.target.value as CardioSegment['activity_type'] }
                            : x,
                        ),
                      )
                    }
                  >
                    <option value="walking">Camminata</option>
                    <option value="running">Corsa</option>
                    <option value="cycling">Bici / Cyclette</option>
                    <option value="rowing">Vogatore</option>
                    <option value="swimming">Nuoto</option>
                    <option value="other">Altro</option>
                  </select>
                </div>
                <div className="form-grid-3">
                  <input
                    className="input tnum"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="km"
                    value={seg.distance_km}
                    onChange={(e) =>
                      setSegments((p) =>
                        p.map((x) => (x.key === seg.key ? { ...x, distance_km: e.target.value } : x)),
                      )
                    }
                  />
                  <input
                    className="input tnum"
                    type="number"
                    min="0"
                    placeholder="min"
                    value={seg.duration_min}
                    onChange={(e) =>
                      setSegments((p) =>
                        p.map((x) =>
                          x.key === seg.key ? { ...x, duration_min: e.target.value } : x,
                        ),
                      )
                    }
                  />
                  <input
                    className="input tnum"
                    type="number"
                    min="0"
                    max="59"
                    placeholder="sec"
                    value={seg.duration_sec}
                    onChange={(e) =>
                      setSegments((p) =>
                        p.map((x) =>
                          x.key === seg.key ? { ...x, duration_sec: e.target.value } : x,
                        ),
                      )
                    }
                  />
                </div>
              </div>
            ))}
            <button
              type="button"
              className="btn btn-soft btn-sm"
              onClick={() =>
                setSegments((p) => [
                  ...p,
                  {
                    key: `seg-${Date.now()}`,
                    label: 'Segmento',
                    activity_type: 'running',
                    distance_km: '',
                    duration_min: '',
                    duration_sec: '0',
                  },
                ])
              }
            >
              <Plus size={14} /> Aggiungi segmento
            </button>
          </div>
        )}

        {parsedInput.metrics && (
          <div className="callout callout-forest tnum">
            Anteprima deterministica: <strong>{formatNumber(parsedInput.metrics.speedKmh, 2)} km/h</strong>{' '}
            · Passo <strong>{parsedInput.metrics.paceFormatted}</strong> (
            {formatNumber(parsedInput.metrics.distanceKm, 2)} km in{' '}
            {parsedInput.metrics.durationFormatted})
          </div>
        )}

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="cd-rpe">Fatica RPE 1–10 (facoltativa)</label>
            <input
              id="cd-rpe"
              className="input tnum"
              type="number"
              min="1"
              max="10"
              placeholder="Es. 6"
              value={rpe}
              onChange={(e) => setRpe(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="cd-notes">Note</label>
            <input
              id="cd-notes"
              className="input"
              placeholder="Es. Parco, terreno piano"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="submit" className="btn btn-terracotta btn-sm" disabled={saving}>
            {saving ? 'Salvataggio...' : 'Salva cardio'}
          </button>
        </div>
      </form>

      {/* Storico cardio */}
      <section className="card stack-sm">
        <h2 className="card-title">Storico cardio ({cardioLogs.length})</h2>
        {cardioLogs.length === 0 ? (
          <p className="muted">Nessuna sessione cardio registrata finora.</p>
        ) : (
          <div className="stack-xs">
            {cardioLogs.map((log) => {
              const bd = computeCardioSegmentBreakdown(log);
              return (
                <article
                  key={log.id}
                  className="card card-strong stack-xs"
                  style={{ padding: '12px 14px', borderRadius: 14 }}
                >
                  <div className="row-between">
                    <div className="row-wrap" style={{ gap: 6 }}>
                      <span className="badge badge-terracotta">
                        {CARDIO_TYPE_LABELS_IT[log.activity_type]}
                      </span>
                      <span className="badge tnum">{formatItalianShortDate(log.log_date)}</span>
                      {log.rpe_1_10 && <span className="badge tnum">RPE {log.rpe_1_10}/10</span>}
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label="Elimina sessione cardio"
                      style={{ color: 'var(--danger)', minWidth: 34, padding: '0 6px' }}
                      onClick={() => void deleteCardioLog(log.id)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>

                  {bd.overall && (
                    <div className="row-wrap tnum" style={{ fontSize: '0.9rem' }}>
                      <strong>{formatNumber(bd.overall.distanceKm, 2)} km</strong>
                      <span>in {bd.overall.durationFormatted}</span>
                      <span>·</span>
                      <strong>{formatNumber(bd.overall.speedKmh, 2)} km/h</strong>
                      <span>·</span>
                      <strong>{bd.overall.paceFormatted}</strong>
                    </div>
                  )}

                  {bd.segments.length > 0 && (
                    <div className="stack-xs" style={{ paddingLeft: 10, borderLeft: '2px solid var(--border)' }}>
                      {bd.segments.map((item, i) => (
                        <div key={i} className="muted tnum" style={{ fontSize: '0.8rem' }}>
                          <strong>{item.segment.label}</strong> ({CARDIO_TYPE_LABELS_IT[item.segment.activity_type]}):{' '}
                          {formatNumber(item.segment.distance_km, 2)} km
                          {item.metrics
                            ? ` · ${item.metrics.durationFormatted} · ${formatNumber(item.metrics.speedKmh, 1)} km/h (${item.metrics.paceFormatted})`
                            : ''}
                        </div>
                      ))}
                    </div>
                  )}

                  {log.notes && <p className="muted">{log.notes}</p>}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
