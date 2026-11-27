import { useMemo, useState } from 'react';
import { Activity, Edit3, Plus, Scale, Trash2 } from 'lucide-react';
import { useApp } from '../../app/AppContext';
import {
  BODY_SOURCE_LABELS_IT,
  computeBodyCompositionDerived,
  computeWeightTrendSeries,
} from '../../domain/body';
import { formatItalianShortDate } from '../../domain/dates';
import { formatNumber } from '../../domain/format';
import type { BodyMeasurement } from '../../domain/types';
import { BodyPhotosTab } from './BodyPhotosTab';
import { MeasurementSheet } from './MeasurementSheet';

type BodyTab = 'overview' | 'history' | 'photos';

export function BodyPage() {
  const { dataset, deleteBodyMeasurement, showToast } = useApp();

  const [activeTab, setActiveTab] = useState<BodyTab>('overview');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<BodyMeasurement | null>(null);
  const [showRollingAvg, setShowRollingAvg] = useState(true);

  const measurements = useMemo(
    () =>
      [...(dataset?.bodyMeasurements ?? [])].sort(
        (a, b) =>
          b.measure_date.localeCompare(a.measure_date) ||
          b.measured_at.localeCompare(a.measured_at),
      ),
    [dataset?.bodyMeasurements],
  );
  const photos = dataset?.bodyPhotos ?? [];

  const latestMeasurement = measurements[0] ?? null;
  const latestWithComposition = useMemo(
    () =>
      measurements.find(
        (m) =>
          m.body_fat_pct !== null ||
          m.skeletal_muscle_mass_kg !== null ||
          m.measured_fat_mass_kg !== null,
      ) ?? latestMeasurement,
    [measurements, latestMeasurement],
  );

  const latestDerived = useMemo(
    () => (latestWithComposition ? computeBodyCompositionDerived(latestWithComposition) : null),
    [latestWithComposition],
  );

  const weightTrend = useMemo(() => computeWeightTrendSeries(measurements), [measurements]);

  // Coordinate SVG reali (mai interpolazione spacciata per misura!)
  const svgW = 540;
  const svgH = 200;
  const padL = 44;
  const padR = 20;
  const padT = 18;
  const padB = 34;

  const weightChart = useMemo(() => {
    if (weightTrend.points.length === 0) return null;
    const vals = weightTrend.points.map((p) => p.weightKg);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = maxV - minV || 2;
    const yMin = Math.max(0, minV - span * 0.25);
    const yMax = maxV + span * 0.25;
    const plotW = svgW - padL - padR;
    const plotH = svgH - padT - padB;

    const coords = weightTrend.points.map((pt, idx) => {
      const x =
        weightTrend.points.length === 1
          ? padL + plotW / 2
          : padL + (idx / (weightTrend.points.length - 1)) * plotW;
      const y = padT + (1 - (pt.weightKg - yMin) / (yMax - yMin || 1)) * plotH;
      const yAvg =
        pt.rolling7dAvgKg !== null
          ? padT + (1 - (pt.rolling7dAvgKg - yMin) / (yMax - yMin || 1)) * plotH
          : null;
      return { x, y, yAvg, pt };
    });

    return { coords, yMin, yMax };
  }, [weightTrend]);

  return (
    <div className="stack-md">
      <div className="row-between" style={{ flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Corpo</h1>
          <p className="subtitle">
            Peso, composizione, circonferenze, fonti e foto private. Misure reali distinte dai valori calcolati.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => {
            setEditing(null);
            setSheetOpen(true);
          }}
        >
          <Plus size={16} /> Registra misura
        </button>
      </div>

      {/* Tab interni Corpo */}
      <div className="tabs-bar" role="tablist">
        {(
          [
            ['overview', 'Panoramica & Grafico'],
            ['history', `Storico misure (${measurements.length})`],
            ['photos', `Foto private (${photos.length})`],
          ] as Array<[BodyTab, string]>
        ).map(([k, lbl]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={activeTab === k}
            className={`tab-btn${activeTab === k ? ' active' : ''}`}
            onClick={() => setActiveTab(k)}
          >
            {lbl}
          </button>
        ))}
      </div>

      {/* TAB 1: PANORAMICA & GRAFICO */}
      {activeTab === 'overview' && (
        <div className="stack-md">
          {/* 4 KPI principali — dato assente = "—", mai zero (B02) */}
          <div className="kpi-grid kpi-grid-4">
            <div className="kpi-box">
              <span className="kpi-label">Ultimo peso</span>
              <span className="kpi-value">
                {weightTrend.latestWeightKg !== null
                  ? `${formatNumber(weightTrend.latestWeightKg, 1)} kg`
                  : '—'}
              </span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                {weightTrend.latestWeightDate
                  ? `${formatItalianShortDate(weightTrend.latestWeightDate)}${
                      weightTrend.deltaFromPreviousKg !== null
                        ? ` · ${weightTrend.deltaFromPreviousKg >= 0 ? '+' : ''}${formatNumber(weightTrend.deltaFromPreviousKg, 1)} kg`
                        : ''
                    }`
                  : 'Nessuna pesata registrata'}
              </span>
            </div>

            <div className="kpi-box">
              <span className="kpi-label">Massa grassa (BF% / FM calcolata)</span>
              <span className="kpi-value">
                {latestWithComposition?.body_fat_pct !== null &&
                latestWithComposition?.body_fat_pct !== undefined
                  ? `${formatNumber(latestWithComposition.body_fat_pct, 1)}%`
                  : '—'}
              </span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                {latestDerived?.derivedFatMassKg !== null && latestDerived?.derivedFatMassKg !== undefined
                  ? `FM calcolata: ${formatNumber(latestDerived.derivedFatMassKg, 3)} kg`
                  : 'Dato non inserito'}
              </span>
            </div>

            <div className="kpi-box">
              <span className="kpi-label">Massa priva di grasso (FFM calcolata)</span>
              <span className="kpi-value">
                {latestDerived?.derivedFatFreeMassKg !== null &&
                latestDerived?.derivedFatFreeMassKg !== undefined
                  ? `${formatNumber(latestDerived.derivedFatFreeMassKg, 3)} kg`
                  : '—'}
              </span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                Peso − FM (distinta dalla SMM)
              </span>
            </div>

            <div className="kpi-box">
              <span className="kpi-label">Massa muscolare scheletrica (SMM)</span>
              <span className="kpi-value">
                {latestDerived?.skeletalMuscleMassKg !== null &&
                latestDerived?.skeletalMuscleMassKg !== undefined
                  ? `${formatNumber(latestDerived.skeletalMuscleMassKg, 1)} kg`
                  : '—'}
              </span>
              <span className="muted" style={{ fontSize: '0.72rem' }}>
                {latestWithComposition?.bmr_kcal
                  ? `BMR stimato: ${latestWithComposition.bmr_kcal} kcal (non TDEE)`
                  : 'Misura autonoma da FFM'}
              </span>
            </div>
          </div>

          <div className="callout">
            Le fluttuazioni di idratazione e le differenze tra strumenti (bilancia, BIA/InBody, plicometria) non
            indicano da sole un cambiamento reale di tessuto. Le misure corporee{' '}
            <strong>non modificano automaticamente il piano o le calorie</strong>.
          </div>

          {/* Grafico peso reale */}
          {weightChart ? (
            <section className="card stack-sm">
              <div className="row-between" style={{ flexWrap: 'wrap' }}>
                <div>
                  <h2 className="card-title">Andamento peso (punti reali)</h2>
                  <p className="muted">
                    Solo rilevamenti realmente registrati; nessuna interpolazione spacciata per misura.
                  </p>
                </div>
                {weightTrend.points.length >= 2 && (
                  <label className="row" style={{ fontSize: '0.82rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={showRollingAvg}
                      onChange={(e) => setShowRollingAvg(e.target.checked)}
                    />
                    <span>Media mobile 7 gg (calcolata)</span>
                  </label>
                )}
              </div>

              <div style={{ width: '100%', overflowX: 'auto' }}>
                <svg
                  viewBox={`0 0 ${svgW} ${svgH}`}
                  role="img"
                  aria-label="Grafico andamento peso reale"
                  style={{ width: '100%', maxWidth: 660, height: 'auto', display: 'block' }}
                >
                  {[0, 0.5, 1].map((r) => {
                    const y = padT + r * (svgH - padT - padB);
                    const val = weightChart.yMax - r * (weightChart.yMax - weightChart.yMin);
                    return (
                      <g key={r}>
                        <line
                          x1={padL}
                          y1={y}
                          x2={svgW - padR}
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
                          {formatNumber(val, 1)}
                        </text>
                      </g>
                    );
                  })}

                  {weightTrend.hasLine && (
                    <polyline
                      fill="none"
                      stroke="var(--forest)"
                      strokeWidth="2.5"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      points={weightChart.coords.map((c) => `${c.x},${c.y}`).join(' ')}
                    />
                  )}

                  {showRollingAvg &&
                    weightChart.coords.filter((c) => c.yAvg !== null).length >= 2 && (
                      <polyline
                        fill="none"
                        stroke="var(--terracotta)"
                        strokeWidth="2"
                        strokeDasharray="5 4"
                        points={weightChart.coords
                          .filter((c) => c.yAvg !== null)
                          .map((c) => `${c.x},${c.yAvg}`)
                          .join(' ')}
                      />
                    )}

                  {weightChart.coords.map((c) => (
                    <g key={c.pt.id}>
                      <circle
                        cx={c.x}
                        cy={c.y}
                        r="5"
                        fill="var(--forest)"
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
                        {formatNumber(c.pt.weightKg, 1)}
                      </text>
                      <text
                        x={c.x}
                        y={svgH - 10}
                        textAnchor="middle"
                        fontSize="10"
                        fill="var(--text-muted)"
                      >
                        {formatItalianShortDate(c.pt.measureDate)}
                      </text>
                    </g>
                  ))}
                </svg>
              </div>
            </section>
          ) : (
            <div className="card empty-state">
              <Scale size={28} color="var(--forest)" />
              <h2 className="card-title">Nessuna misurazione registrata</h2>
              <p className="subtitle">
                Inserisci peso, composizione (BIA/plicometria/manuale) o circonferenze quando desideri.
                Ogni campo mancante resta vuoto senza diventare zero.
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setEditing(null);
                  setSheetOpen(true);
                }}
              >
                <Plus size={16} /> Prima misurazione
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: STORICO MISURE */}
      {activeTab === 'history' && (
        <div className="stack-sm">
          {measurements.length === 0 ? (
            <div className="card empty-state">
              <Activity size={26} color="var(--forest)" />
              <p className="subtitle">Nessuna misurazione nello storico.</p>
            </div>
          ) : (
            measurements.map((m) => {
              const comp = computeBodyCompositionDerived(m);
              return (
                <article key={m.id} className="card stack-xs">
                  <div className="row-between" style={{ flexWrap: 'wrap' }}>
                    <div className="row-wrap" style={{ gap: 6 }}>
                      <strong className="tnum">{formatItalianShortDate(m.measure_date)}</strong>
                      <span className="badge badge-forest">
                        {BODY_SOURCE_LABELS_IT[m.source_kind]}
                      </span>
                      {m.device_name && <span className="badge">{m.device_name}</span>}
                    </div>
                    <div className="row" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label="Modifica misurazione"
                        style={{ minWidth: 34, padding: '0 6px' }}
                        onClick={() => {
                          setEditing(m);
                          setSheetOpen(true);
                        }}
                      >
                        <Edit3 size={15} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label="Elimina misurazione"
                        style={{ color: 'var(--danger)', minWidth: 34, padding: '0 6px' }}
                        onClick={() => {
                          if (window.confirm('Eliminare questa misurazione dallo storico?')) {
                            void deleteBodyMeasurement(m.id).then(() =>
                              showToast('Misurazione eliminata.'),
                            );
                          }
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>

                  <div className="row-wrap tnum" style={{ fontSize: '0.88rem', gap: 10 }}>
                    {m.weight_kg !== null && (
                      <span>
                        Peso: <strong>{formatNumber(m.weight_kg, 1)} kg</strong>
                      </span>
                    )}
                    {m.body_fat_pct !== null && (
                      <span>
                        BF: <strong>{formatNumber(m.body_fat_pct, 1)}%</strong>
                      </span>
                    )}
                    {comp.derivedFatMassKg !== null && (
                      <span>
                        FM (calc.): <strong>{formatNumber(comp.derivedFatMassKg, 3)} kg</strong>
                      </span>
                    )}
                    {comp.derivedFatFreeMassKg !== null && (
                      <span>
                        FFM (calc.): <strong>{formatNumber(comp.derivedFatFreeMassKg, 3)} kg</strong>
                      </span>
                    )}
                    {m.skeletal_muscle_mass_kg !== null && (
                      <span>
                        SMM: <strong>{formatNumber(m.skeletal_muscle_mass_kg, 1)} kg</strong>
                      </span>
                    )}
                    {m.bmr_kcal !== null && (
                      <span>
                        BMR stim.: <strong>{m.bmr_kcal} kcal</strong>
                      </span>
                    )}
                    {m.visceral_level !== null && (
                      <span>
                        Viscerale (disp.): <strong>{formatNumber(m.visceral_level, 1)}</strong>
                      </span>
                    )}
                    {m.waist_cm !== null && (
                      <span>
                        Vita: <strong>{formatNumber(m.waist_cm, 1)} cm</strong>
                        {m.waist_site ? ` (${m.waist_site})` : ''}
                      </span>
                    )}
                    {m.hips_cm !== null && (
                      <span>
                        Fianchi: <strong>{formatNumber(m.hips_cm, 1)} cm</strong>
                      </span>
                    )}
                    {m.chest_cm !== null && (
                      <span>
                        Torace: <strong>{formatNumber(m.chest_cm, 1)} cm</strong>
                      </span>
                    )}
                    {m.neck_cm !== null && (
                      <span>
                        Collo: <strong>{formatNumber(m.neck_cm, 1)} cm</strong>
                      </span>
                    )}
                  </div>

                  {(m.conditions_note || m.notes) && (
                    <p className="muted">
                      {[m.conditions_note, m.notes].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: FOTO PRIVATE */}
      {activeTab === 'photos' && <BodyPhotosTab photos={photos} />}

      <MeasurementSheet
        open={sheetOpen}
        editing={editing}
        latestMeasurement={latestMeasurement}
        onClose={() => setSheetOpen(false)}
      />
    </div>
  );
}
