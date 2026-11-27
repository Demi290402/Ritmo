import { Lock, Users } from 'lucide-react';

export function FriendsPage() {
  const categories = [
    'Allenamenti e record',
    'Ricette e foto',
    'Costanza',
    'Andamento del peso',
    'Piano settimanale',
  ];

  return (
    <div className="stack-md">
      <div className="row-between" style={{ flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Amici</h1>
          <p className="subtitle">Profilo sociale minimo, inviti con consenso e condivisione selettiva sul server.</p>
        </div>
        <span className="badge badge-forest">Pianificato in M4</span>
      </div>

      <div className="card stack-sm">
        <div className="row" style={{ gap: 8 }}>
          <Users size={20} color="var(--forest)" />
          <h2 className="card-title">Privacy attiva di default</h2>
        </div>
        <p className="subtitle">
          Tutte e cinque le categorie sociali partono spente e saranno controllate da policy RLS sul server in M4 (S01–S07).
          Diario pasti consumati, spesa, scontrini, documenti, foto corpo e circonferenze dettagliate restano sempre privati.
        </p>
        <div className="stack-xs" style={{ marginTop: 4 }}>
          {categories.map((cat) => (
            <div
              key={cat}
              className="card card-strong row-between"
              style={{ padding: '10px 12px', borderRadius: 12 }}
            >
              <span>{cat}</span>
              <span className="badge">
                <Lock size={12} /> Spento
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
