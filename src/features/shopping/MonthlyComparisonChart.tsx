import { formatMonthKeyShort } from '../../domain/dates';
import { formatEuro } from '../../domain/format';
import type { MonthlySpendingPoint } from '../../domain/shopping';

interface MonthlyComparisonChartProps {
  series: MonthlySpendingPoint[];
  includeRestaurant: boolean;
  futureCheckoutForecastEur: number;
}

/**
 * Grafico accessibile degli ultimi 6 mesi di acquisti REALI (D13):
 * distingue mesi senza dati da mesi con 0 € verificati e separa la previsione futura.
 */
export function MonthlyComparisonChart({
  series,
  includeRestaurant,
  futureCheckoutForecastEur,
}: MonthlyComparisonChartProps) {
  const maxVal = Math.max(
    1,
    ...series.map((p) => (p.hasData ? Math.max(0, p.effectiveTotalEur) : 0)),
  );
  const anyData = series.some((p) => p.hasData);

  return (
    <section className="card stack-sm" aria-label="Confronto spesa mese per mese">
      <div className="row-between" style={{ flexWrap: 'wrap' }}>
        <div>
          <h3 className="card-title">Confronto ultimi 6 mesi (acquisti reali)</h3>
          <p className="muted">
            Solo transazioni confermate e datate; i mesi senza acquisti registrati restano distinti da 0,00 €.
          </p>
        </div>
      </div>

      {/* Grafico a barre SVG pulito e accessibile */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${series.length}, minmax(0, 1fr))`,
          gap: 8,
          alignItems: 'end',
          minHeight: 148,
          padding: '12px 6px 4px',
          background: 'var(--surface-strong)',
          border: '1px solid var(--border)',
          borderRadius: 14,
        }}
        role="img"
        aria-label="Grafico a barre della spesa reale degli ultimi 6 mesi"
      >
        {series.map((pt) => {
          const total = Math.max(0, pt.effectiveTotalEur);
          const plannedH = pt.hasData ? Math.round((Math.max(0, pt.plannedPurchasedEur) / maxVal) * 96) : 0;
          const extraH = pt.hasData
            ? Math.round((Math.max(0, pt.extraAndSubstituteEur + pt.unattributedEur) / maxVal) * 96)
            : 0;
          const restH =
            pt.hasData && includeRestaurant
              ? Math.round((Math.max(0, pt.restaurantEur) / maxVal) * 96)
              : 0;

          return (
            <div
              key={pt.monthKey}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <span className="tnum" style={{ fontSize: '0.7rem', fontWeight: 700, color: pt.hasData ? 'var(--text)' : 'var(--text-muted)' }}>
                {pt.hasData ? formatEuro(total) : '—'}
              </span>
              <div
                style={{
                  width: '100%',
                  maxWidth: 36,
                  height: 98,
                  display: 'flex',
                  flexDirection: 'column-reverse',
                  justifyContent: 'flex-start',
                  borderRadius: 8,
                  background: pt.hasData ? 'var(--surface-soft)' : 'transparent',
                  border: pt.hasData ? '1px solid var(--border)' : '1px dashed var(--border)',
                  overflow: 'hidden',
                }}
              >
                {pt.hasData && plannedH > 0 && (
                  <div style={{ height: plannedH, background: 'var(--forest)', width: '100%' }} />
                )}
                {pt.hasData && extraH > 0 && (
                  <div style={{ height: extraH, background: 'var(--terracotta)', width: '100%' }} />
                )}
                {pt.hasData && restH > 0 && (
                  <div style={{ height: restH, background: 'var(--amber)', width: '100%' }} />
                )}
              </div>
              <span className="muted" style={{ fontSize: '0.72rem', fontWeight: 600 }}>
                {formatMonthKeyShort(pt.monthKey)}
              </span>
            </div>
          );
        })}
      </div>

      {/* Legenda */}
      <div className="row-wrap" style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
        <span className="row" style={{ gap: 5 }}>
          <span className="calendar-dot" style={{ background: 'var(--forest)' }} /> Previsti acquistati
        </span>
        <span className="row" style={{ gap: 5 }}>
          <span className="calendar-dot" style={{ background: 'var(--terracotta)' }} /> Extra / Sostituti
        </span>
        {includeRestaurant && (
          <span className="row" style={{ gap: 5 }}>
            <span className="calendar-dot" style={{ background: 'var(--amber)' }} /> Ristorazione
          </span>
        )}
        <span className="muted">· Previsione cassa futura (non disegnata): {formatEuro(futureCheckoutForecastEur)}</span>
      </div>

      {/* Tabella dati leggibile e accessibile */}
      {anyData && (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Mese</th>
                <th className="num-col">Previsti</th>
                <th className="num-col">Extra / Sost.</th>
                <th className="num-col">Ristorazione</th>
                <th className="num-col">Totale reale</th>
              </tr>
            </thead>
            <tbody>
              {series.map((pt) => (
                <tr key={pt.monthKey}>
                  <td>{formatMonthKeyShort(pt.monthKey)}</td>
                  <td className="num-col">{pt.hasData ? formatEuro(pt.plannedPurchasedEur) : 'Nessun dato'}</td>
                  <td className="num-col">
                    {pt.hasData ? formatEuro(pt.extraAndSubstituteEur + pt.unattributedEur) : '—'}
                  </td>
                  <td className="num-col">{pt.hasData ? formatEuro(pt.restaurantEur) : '—'}</td>
                  <td className="num-col">
                    <strong>{pt.hasData ? formatEuro(pt.effectiveTotalEur) : '—'}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
