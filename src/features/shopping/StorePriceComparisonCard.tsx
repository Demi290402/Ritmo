import { useMemo, useState } from 'react';
import { Store as StoreIcon } from 'lucide-react';
import { formatItalianShortDate } from '../../domain/dates';
import { formatEuro, formatNumber } from '../../domain/format';
import type { ProductStoreComparison } from '../../domain/shopping';

interface StorePriceComparisonCardProps {
  comparisons: ProductStoreComparison[];
}

/**
 * Confronto prezzi normalizzati (€/kg, €/L, €/pz) dai soli acquisti storici reali (D08, D09).
 */
export function StorePriceComparisonCard({ comparisons }: StorePriceComparisonCardProps) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return comparisons;
    return comparisons.filter(
      (c) =>
        c.foodName.toLowerCase().includes(q) ||
        c.observations.some((o) => o.storeName.toLowerCase().includes(q)),
    );
  }, [comparisons, query]);

  return (
    <section className="card stack-sm" aria-label="Confronto prezzi per negozio">
      <div className="row-between" style={{ flexWrap: 'wrap' }}>
        <div className="row" style={{ gap: 8 }}>
          <StoreIcon size={18} color="var(--forest)" />
          <div>
            <h3 className="card-title">Confronto prezzi per prodotto e negozio</h3>
            <p className="muted">
              Normalizzato su €/kg, €/L o €/pz dai soli acquisti registrati con data e formato noti.
            </p>
          </div>
        </div>
      </div>

      {comparisons.length === 0 ? (
        <p className="muted">
          Registra almeno un acquisto con quantità e negozio per confrontare i prezzi unitari nel tempo.
        </p>
      ) : (
        <>
          <input
            className="input"
            placeholder="Filtra per alimento o negozio..."
            aria-label="Filtra confronto prezzi per alimento o negozio"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />

          <div className="stack-sm">
            {filtered.map((group) => (
              <div
                key={group.key}
                className="card card-strong stack-xs"
                style={{ padding: 12, borderRadius: 14 }}
              >
                <div className="row-between" style={{ flexWrap: 'wrap' }}>
                  <strong>{group.foodName}</strong>
                  <span className="badge badge-forest tnum">
                    Miglior prezzo: {formatEuro(group.bestPriceEur).replace(' €', '')}{' '}
                    {group.normalizedUnitLabel} · {group.sampleCount}{' '}
                    {group.sampleCount === 1 ? 'rilievo' : 'rilievi'}
                  </span>
                </div>

                <div className="data-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Negozio</th>
                        <th>Data</th>
                        <th className="num-col">Formato</th>
                        <th className="num-col">Pagato</th>
                        <th className="num-col">Prezzo unit.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.observations.map((obs) => (
                        <tr key={obs.purchaseItemId}>
                          <td>
                            <span>{obs.storeName}</span>{' '}
                            {obs.isPromo && <span className="badge badge-amber">Offerta</span>}
                            {obs.isFree && <span className="badge badge-forest">Gratis</span>}
                          </td>
                          <td className="tnum muted">{formatItalianShortDate(obs.purchaseDate)}</td>
                          <td className="num-col">
                            {formatNumber(obs.quantity, 0)} {obs.unit}
                          </td>
                          <td className="num-col">{formatEuro(obs.lineTotalEur)}</td>
                          <td className="num-col">
                            <strong>
                              {formatEuro(obs.normalizedPriceEur).replace(' €', '')}{' '}
                              {obs.normalizedUnitLabel}
                            </strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
