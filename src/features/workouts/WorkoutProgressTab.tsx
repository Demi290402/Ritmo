import { useMemo, useState } from 'react';
import { Award, TrendingUp } from 'lucide-react';
import { formatItalianShortDate } from '../../domain/dates';
import { formatNumber } from '../../domain/format';
import {
  computeExerciseProgressSeries,
  computePersonalRecords,
  LOAD_TYPE_LABELS_IT,
  normalizeExerciseName,
} from '../../domain/workouts';
import type { WorkoutSession, WorkoutSet } from '../../domain/types';

interface WorkoutProgressTabProps {
  sessions: WorkoutSession[];
  sets: WorkoutSet[];
}

export function WorkoutProgressTab({ sessions, sets }: WorkoutProgressTabProps) {
  const { recordsByGroupKey } = useMemo(() => computePersonalRecords(sessions, sets), [sessions, sets]);

  // Elenco gruppi (esercizio + convenzione carico) con almeno una serie confermata
  const availableGroups = useMemo(() => {
    const map = new Map<string, { groupKey: string; label: string; loadType: WorkoutSet['load_type'] }>();
    for (const s of sets) {
      if (!s.confirmed) continue;
      const exKey = s.exercise_id || normalizeExerciseName(s.exercise_name_snapshot);
      const gk = `${exKey}::${s.load_type}`;
      if (!map.has(gk)) {
        map.set(gk, {
          groupKey: gk,
          label: `${s.exercise_name_snapshot} (${LOAD_TYPE_LABELS_IT[s.load_type]})`,
          loadType: s.load_type,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [sets]);

  const [selectedGroupKey, setSelectedGroupKey] = useState<string>('');
  const effectiveKey =
    selectedGroupKey && availableGroups.some((g) => g.groupKey === selectedGroupKey)
      ? selectedGroupKey
      : availableGroups[0]?.groupKey ?? '';

  const series = useMemo(
    () => (effectiveKey ? computeExerciseProgressSeries(effectiveKey, sessions, sets) : null),
    [effectiveKey, sessions, sets],
  );

  const activePr = effectiveKey ? recordsByGroupKey.get(effectiveKey) ?? null : null;

  if (availableGroups.length === 0) {
    return (
      <div className="card empty-state">
        <TrendingUp size={28} color="var(--forest)" />
        <h2 className="card-title">Nessun progresso registrato</h2>
        <p className="subtitle">
          Conferma almeno una serie durante una sessione per visualizzare il grafico dei carichi reali
          e i record personali (PR) per esercizio.
        </p>
      </div>
    );
  }

  // Coordinate SVG deterministiche (A06: 1 punto -> solo punto, >=2 punti -> linea + punti)
  const svgWidth = 520;
  const svgHeight = 190;
  const padL = 42;
  const padR = 20;
  const padT = 18;
  const padB = 34;

  const chartCoords = (() => {
    if (!series || series.points.length === 0) return null;
    const vals = series.points.map((p) => p.bestLoadKg);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = maxV - minV || Math.max(5, maxV * 0.2 || 10);
    const yMin = Math.max(0, minV - span * 0.2);
    const yMax = maxV + span * 0.2;
    const plotW = svgWidth - padL - padR;
    const plotH = svgHeight - padT - padB;

    const coords = series.points.map((p, idx) => {
      const x =
        series.points.length === 1
          ? padL + plotW / 2
          : padL + (idx / (series.points.length - 1)) * plotW;
      const y = padT + (1 - (p.bestLoadKg - yMin) / (yMax - yMin || 1)) * plotH;
      return { x, y, point: p };
    });

    return { coords, yMin, yMax };
  })();

  return (
    <div className="stack-md">
      {/* Selettore esercizio */}
      <div className="card stack-sm">
        <div className="field">
          <label htmlFor="wp-select">Seleziona esercizio e convenzione carico</label>
          <select
            id="wp-select"
            className="select"
            value={effectiveKey}
            onChange={(e) => setSelectedGroupKey(e.target.value)}
          >
            {availableGroups.map((g) => (
              <option key={g.groupKey} value={g.groupKey}>
                {g.label}
              </option>
            ))}
          </select>
        </div>

        {activePr && (
          <div className="callout callout-forest stack-xs">
            <div className="row" style={{ gap: 8 }}>
              <Award size={18} color="var(--forest)" />
              <strong>
                Record personale reale: {formatNumber(activePr.bestLoadKg, 1)} kg ×{' '}
                {activePr.repsAtBestLoad} rep
              </strong>
              <span className="badge badge-forest tnum">
                {formatItalianShortDate(activePr.achievedDate)}
              </span>
            </div>
            <p className="muted" style={{ fontSize: '0.78rem' }}>
              Basato esclusivamente sul carico massimo effettivamente eseguito con la stessa convenzione (
              {LOAD_TYPE_LABELS_IT[activePr.loadType]}). Nessuna stima 1RM trasformata in massimale.
            </p>
            <div className="row-wrap" style={{ gap: 6, marginTop: 2 }}>
              {(['1-5', '6-10', '11+'] as const).map((bucket) => {
                const b = activePr.byRepBucket[bucket];
                if (!b) return null;
                return (
                  <span key={bucket} className="badge tnum">
                    Range {bucket} rep: {formatNumber(b.loadKg, 1)} kg × {b.reps}
                  </span>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Grafico carico reale */}
      {series && chartCoords && (
        <section className="card stack-sm">
          <div>
            <h2 className="card-title">{series.exerciseName}</h2>
            <p className="muted">{series.metricLabel}</p>
          </div>

          <div style={{ width: '100%', overflowX: 'auto' }}>
            <svg
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              role="img"
              aria-label={`Grafico carichi per ${series.exerciseName}`}
              style={{ width: '100%', maxWidth: 640, height: 'auto', display: 'block' }}
            >
              {/* Griglia orizzontale */}
              {[0, 0.5, 1].map((ratio) => {
                const y = padT + ratio * (svgHeight - padT - padB);
                const val = chartCoords.yMax - ratio * (chartCoords.yMax - chartCoords.yMin);
                return (
                  <g key={ratio}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={svgWidth - padR}
                      y2={y}
                      stroke="var(--border)"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={padL - 6}
                      y={y + 4}
                      textAnchor="end"
                      fontSize="11"
                      fill="var(--text-muted)"
                    >
                      {formatNumber(val, 0)}
                    </text>
                  </g>
                );
              })}

              {/* Linea solo se >= 2 sessioni (A06: con 1 punto nessuna curva inventata!) */}
              {series.hasLine && (
                <polyline
                  fill="none"
                  stroke="var(--forest)"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={chartCoords.coords.map((c) => `${c.x},${c.y}`).join(' ')}
                />
              )}

              {/* Punti reali */}
              {chartCoords.coords.map((c) => (
                <g key={c.point.sessionId}>
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r="5.5"
                    fill="var(--terracotta)"
                    stroke="var(--surface)"
                    strokeWidth="2"
                  />
                  <text
                    x={c.x}
                    y={c.y - 10}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight="700"
                    fill="var(--text)"
                  >
                    {formatNumber(c.point.bestLoadKg, 1)} kg
                  </text>
                  <text
                    x={c.x}
                    y={svgHeight - 10}
                    textAnchor="middle"
                    fontSize="10"
                    fill="var(--text-muted)"
                  >
                    {formatItalianShortDate(c.point.sessionDate)}
                  </text>
                </g>
              ))}
            </svg>
          </div>

          {!series.hasLine && (
            <p className="muted">
              Una sola sessione registrata per questo esercizio: viene mostrato il singolo punto reale
              senza tracciare una curva inventata.
            </p>
          )}

          {/* Tabella dati accessibile */}
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Serie confermate</th>
                  <th className="num-col">Miglior carico</th>
                  <th className="num-col">Volume</th>
                </tr>
              </thead>
              <tbody>
                {[...series.points].reverse().map((pt) => (
                  <tr key={pt.sessionId}>
                    <td className="tnum">{formatItalianShortDate(pt.sessionDate)}</td>
                    <td className="tnum">
                      {pt.confirmedSets.map((s) => (
                        <span
                          key={s.id}
                          className={`badge ${s.isPr ? 'badge-terracotta' : ''}`}
                          style={{ marginRight: 4, marginBottom: 2 }}
                        >
                          {s.reps}×{s.loadKg !== null ? `${formatNumber(s.loadKg, 1)} kg` : 'CL'}
                          {s.isPr ? ' · PR' : ''}
                        </span>
                      ))}
                    </td>
                    <td className="num-col">
                      <strong>{formatNumber(pt.bestLoadKg, 1)} kg</strong>
                    </td>
                    <td className="num-col">{formatNumber(pt.totalVolumeKg, 0)} kg</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
