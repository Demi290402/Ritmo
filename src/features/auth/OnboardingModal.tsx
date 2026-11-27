import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileSpreadsheet, Sparkles } from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { DEFAULT_TIMEZONE } from '../../domain/dates';

const COMMON_TIMEZONES = [
  'Europe/Rome',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Madrid',
  'Europe/Zurich',
  'America/New_York',
  'UTC',
];

export function OnboardingModal() {
  const { dataset, user, updateProfile, showToast } = useApp();
  const navigate = useNavigate();

  const [displayName, setDisplayName] = useState(
    dataset?.profile.display_name || user?.displayName || '',
  );
  const [timezone, setTimezone] = useState(dataset?.profile.timezone || DEFAULT_TIMEZONE);
  const [saving, setSaving] = useState(false);

  async function complete(goToImport: boolean) {
    setSaving(true);
    try {
      await updateProfile({
        display_name: displayName.trim() || 'Il mio spazio',
        timezone,
        onboarding_completed_at: new Date().toISOString(),
      });
      showToast('Configurazione iniziale completata.');
      if (goToImport) {
        navigate('/documenti');
      }
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void complete(false);
  }

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Benvenuto in Ritmo">
      <div className="sheet-panel stack-md">
        <div className="stack-xs">
          <span className="badge badge-forest" style={{ width: 'fit-content' }}>
            <Sparkles size={13} /> Configurazione rapida
          </span>
          <h2 style={{ fontSize: '1.28rem', marginTop: 4 }}>Benvenuto in Ritmo</h2>
          <p className="subtitle">
            Imposta nome e fuso orario: gli obiettivi nutrizionali possono restare vuoti e non bloccano il diario.
            Puoi importare subito un piano Excel oppure inserire alimenti e pasti a mano.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="stack-sm">
          <div className="field">
            <label htmlFor="onb-name">Come vuoi chiamarti nell&apos;app?</label>
            <input
              id="onb-name"
              className="input"
              type="text"
              placeholder="Es. Marco, Sara..."
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="onb-tz">Fuso orario</label>
            <select
              id="onb-tz"
              className="select"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
            >
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <div className="stack-sm" style={{ marginTop: 6 }}>
            <button
              type="button"
              className="btn btn-primary btn-block"
              disabled={saving}
              onClick={() => void complete(true)}
            >
              <FileSpreadsheet size={18} />
              <span>Continua e importa un piano Excel</span>
            </button>
            <button type="submit" className="btn btn-soft btn-block" disabled={saving}>
              Inizia da Oggi senza importare
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
