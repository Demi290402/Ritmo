import { Activity, CalendarClock, Dumbbell, Lock, Users } from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { WaterCard } from '../today/WaterCard';

export function WorkoutsPage() {
  return (
    <div className="stack-md">
      <div className="row-between" style={{ flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Allenamento</h1>
          <p className="subtitle">Schede, sessioni persistenti, timer recupero da timestamp, volume, PR e cardio.</p>
        </div>
        <span className="badge badge-terracotta">Pianificato in M3</span>
      </div>

      <div className="card stack-sm">
        <div className="row" style={{ gap: 8 }}>
          <Dumbbell size={20} color="var(--terracotta)" />
          <h2 className="card-title">Sezione in programma per la milestone M3</h2>
        </div>
        <p className="subtitle">
          In M1 l&apos;architettura è stata concentrata su autenticazione, isolamento RLS, import deterministico Excel,
          piano settimanale, catalogo e diario pasti. Questa sezione non usa dati finti e verrà implementata completamente in M3
          (verifiche A01–A07).
        </p>
      </div>
    </div>
  );
}

export function BodyPage() {
  return (
    <div className="stack-md">
      <div className="row-between" style={{ flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Corpo</h1>
          <p className="subtitle">Peso, composizione corporea, circonferenze, fonti e foto private.</p>
        </div>
        <span className="badge badge-forest">Pianificato in M3</span>
      </div>

      <div className="card stack-sm">
        <div className="row" style={{ gap: 8 }}>
          <Activity size={20} color="var(--forest)" />
          <h2 className="card-title">Sezione in programma per la milestone M3</h2>
        </div>
        <p className="subtitle">
          Verrà realizzata in M3 con separazione rigorosa tra misure rilevate e valori derivati (FM/FFM), nessuna stima
          di massa grassa da foto e nessuna riduzione automatica delle calorie in base al peso (verifiche B01–B03).
        </p>
      </div>
    </div>
  );
}

export function DayPage() {
  const { todayIso } = useApp();

  return (
    <div className="stack-md">
      <div className="row-between" style={{ flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Giornata</h1>
          <p className="subtitle">Organizzatore giornaliero, fasce orarie, inbox, fino a 3 priorità e acqua condivisa.</p>
        </div>
        <span className="badge badge-forest">Acqua attiva · Blocchi in M3</span>
      </div>

      {/* Acqua già realmente condivisa con Oggi tramite lo stesso store water_events (G01) */}
      <WaterCard dateIso={todayIso} />

      <div className="card stack-sm">
        <div className="row" style={{ gap: 8 }}>
          <CalendarClock size={20} color="var(--forest)" />
          <h2 className="card-title">Attività, modelli Ufficio/Casa e 3 priorità in M3</h2>
        </div>
        <p className="subtitle">
          L&apos;acqua qui sopra condivide già gli stessi eventi della pagina Oggi (+250 ml e Annulla sono sincronizzati).
          Attività, inbox, blocchi flessibili, modelli e priorità verranno completati in M3 (verifiche G01–G05).
        </p>
      </div>
    </div>
  );
}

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
          Diario pasti consumati, spesa, scontrini, documenti e misure dettagliate restano sempre privati.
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
