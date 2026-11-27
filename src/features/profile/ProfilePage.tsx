import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, LogOut, Moon, Shield, Sun, Monitor, Trash2, Users } from 'lucide-react';
import { LOCAL_SANDBOX_ACCOUNTS, useApp } from '../../app/AppContext';
import { checkTargetCoherence } from '../../domain/nutrition';
import { formatItalianShortDate } from '../../domain/format-date-helper';
import type { ThemePreference } from '../../domain/types';

export function ProfilePage() {
  const {
    user,
    dataset,
    activeTarget,
    todayIso,
    repositoryMode,
    themePreference,
    pendingMutationsCount,
    updateProfile,
    setThemePreference,
    saveTarget,
    enterLocalSandbox,
    logout,
    showToast,
  } = useApp();

  const [displayName, setDisplayName] = useState('');
  const [timezone, setTimezone] = useState('Europe/Rome');
  const [heightCm, setHeightCm] = useState('');
  const [birthYear, setBirthYear] = useState('');
  const [activityLevel, setActivityLevel] = useState('');
  const [descriptiveGoal, setDescriptiveGoal] = useState('');

  // Target manuali (versionati, mai prescrittivi)
  const [kcal, setKcal] = useState('');
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fat, setFat] = useState('');
  const [fibre, setFibre] = useState('');
  const [waterMl, setWaterMl] = useState('');
  const [validFrom, setValidFrom] = useState(todayIso);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingTarget, setSavingTarget] = useState(false);

  useEffect(() => {
    if (!dataset) return;
    setDisplayName(dataset.profile.display_name || '');
    setTimezone(dataset.profile.timezone || 'Europe/Rome');
    setHeightCm(dataset.profile.height_cm !== null ? String(dataset.profile.height_cm) : '');
    setBirthYear(dataset.profile.birth_year !== null ? String(dataset.profile.birth_year) : '');
    setActivityLevel(dataset.profile.activity_level ?? '');
    setDescriptiveGoal(dataset.profile.descriptive_goal ?? '');
  }, [dataset]);

  useEffect(() => {
    if (!activeTarget) return;
    setKcal(activeTarget.kcal !== null ? String(activeTarget.kcal) : '');
    setProtein(activeTarget.protein_g !== null ? String(activeTarget.protein_g) : '');
    setCarbs(activeTarget.carbohydrate_g !== null ? String(activeTarget.carbohydrate_g) : '');
    setFat(activeTarget.fat_g !== null ? String(activeTarget.fat_g) : '');
    setFibre(activeTarget.fibre_g !== null ? String(activeTarget.fibre_g) : '');
    setWaterMl(activeTarget.water_ml !== null ? String(activeTarget.water_ml) : '');
  }, [activeTarget]);

  const parseOpt = (raw: string) => {
    if (raw.trim() === '') return null;
    const n = Number(raw.replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  const coherence = useMemo(
    () =>
      checkTargetCoherence({
        kcal: parseOpt(kcal),
        protein_g: parseOpt(protein),
        carbohydrate_g: parseOpt(carbs),
        fat_g: parseOpt(fat),
      }),
    [kcal, protein, carbs, fat],
  );

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await updateProfile({
        display_name: displayName.trim(),
        timezone,
        height_cm: parseOpt(heightCm),
        birth_year: parseOpt(birthYear),
        activity_level: activityLevel.trim() || null,
        descriptive_goal: descriptiveGoal.trim() || null,
      });
      showToast('Profilo salvato.');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSaveTarget(e: FormEvent) {
    e.preventDefault();
    setSavingTarget(true);
    try {
      await saveTarget({
        valid_from: validFrom,
        kcal: parseOpt(kcal),
        protein_g: parseOpt(protein),
        carbohydrate_g: parseOpt(carbs),
        fat_g: parseOpt(fat),
        fibre_g: parseOpt(fibre),
        water_ml: parseOpt(waterMl),
        source_kind: 'manual',
      });
    } finally {
      setSavingTarget(false);
    }
  }

  return (
    <div className="stack-md">
      <div className="stack-xs">
        <h1 className="page-title">Profilo e impostazioni</h1>
        <p className="subtitle">
          Dati personali privati, obiettivi manuali versionati, tema e gestione della sessione.
        </p>
      </div>

      {/* Dati personali */}
      <form onSubmit={handleSaveProfile} className="card stack-sm">
        <h2 className="card-title">Profilo personale</h2>
        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="pf-name">Nome visualizzato</label>
            <input
              id="pf-name"
              className="input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="pf-tz">Fuso orario</label>
            <select
              id="pf-tz"
              className="select"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
            >
              <option value="Europe/Rome">Europe/Rome</option>
              <option value="Europe/London">Europe/London</option>
              <option value="Europe/Paris">Europe/Paris</option>
              <option value="Europe/Berlin">Europe/Berlin</option>
              <option value="UTC">UTC</option>
            </select>
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="pf-height">Altezza cm (facoltativa)</label>
            <input
              id="pf-height"
              className="input tnum"
              type="number"
              min="50"
              max="260"
              value={heightCm}
              onChange={(e) => setHeightCm(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="pf-birth">Anno di nascita (facoltativo)</label>
            <input
              id="pf-birth"
              className="input tnum"
              type="number"
              min="1900"
              max="2026"
              value={birthYear}
              onChange={(e) => setBirthYear(e.target.value)}
            />
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="pf-act">Attività abituale</label>
            <input
              id="pf-act"
              className="input"
              placeholder="Es. Ufficio + 2 allenamenti/settimana"
              value={activityLevel}
              onChange={(e) => setActivityLevel(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="pf-goal">Obiettivo descrittivo</label>
            <input
              id="pf-goal"
              className="input"
              placeholder="Es. Regolarità nei pasti e recupero"
              value={descriptiveGoal}
              onChange={(e) => setDescriptiveGoal(e.target.value)}
            />
          </div>
        </div>

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="submit" className="btn btn-primary btn-sm" disabled={savingProfile}>
            {savingProfile ? 'Salvataggio...' : 'Salva profilo'}
          </button>
        </div>
      </form>

      {/* Target nutrizionali manuali */}
      <form onSubmit={handleSaveTarget} className="card stack-sm">
        <div className="row-between">
          <div>
            <h2 className="card-title">Obiettivi giornalieri manuali</h2>
            <p className="muted">
              Ritmo organizza i target che inserisci tu o il tuo professionista: non calcola né riduce mai calorie in automatico.
            </p>
          </div>
          {activeTarget && (
            <span className="badge badge-forest tnum">
              v{activeTarget.version} · dal {formatItalianShortDate(activeTarget.valid_from)}
            </span>
          )}
        </div>

        <div className="form-grid-3">
          <div className="field">
            <label htmlFor="tg-kcal">Energia (kcal)</label>
            <input id="tg-kcal" className="input tnum" type="number" step="any" min="0" value={kcal} onChange={(e) => setKcal(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="tg-p">Proteine (g)</label>
            <input id="tg-p" className="input tnum" type="number" step="any" min="0" value={protein} onChange={(e) => setProtein(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="tg-c">Carboidrati (g)</label>
            <input id="tg-c" className="input tnum" type="number" step="any" min="0" value={carbs} onChange={(e) => setCarbs(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="tg-g">Grassi (g)</label>
            <input id="tg-g" className="input tnum" type="number" step="any" min="0" value={fat} onChange={(e) => setFat(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="tg-f">Fibre (g)</label>
            <input id="tg-f" className="input tnum" type="number" step="any" min="0" value={fibre} onChange={(e) => setFibre(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="tg-w">Acqua (ml)</label>
            <input id="tg-w" className="input tnum" type="number" step="50" min="0" placeholder="Es. 2500" value={waterMl} onChange={(e) => setWaterMl(e.target.value)} />
          </div>
        </div>

        {!coherence.coherent && coherence.warning && (
          <div className="callout callout-amber row" style={{ alignItems: 'flex-start' }}>
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{coherence.warning}</span>
          </div>
        )}

        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div className="field" style={{ maxWidth: 200 }}>
            <label htmlFor="tg-date">Valido dal</label>
            <input
              id="tg-date"
              className="input tnum"
              type="date"
              value={validFrom}
              onChange={(e) => setValidFrom(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary btn-sm" disabled={savingTarget}>
            {savingTarget ? 'Salvataggio...' : 'Salva nuova versione obiettivi'}
          </button>
        </div>
      </form>

      {/* Tema */}
      <section className="card stack-sm">
        <h2 className="card-title">Aspetto</h2>
        <div className="tabs-bar" role="radiogroup" aria-label="Tema applicazione">
          {(
            [
              ['light', 'Chiaro', Sun],
              ['dark', 'Scuro', Moon],
              ['system', 'Sistema', Monitor],
            ] as Array<[ThemePreference, string, typeof Sun]>
          ).map(([val, label, Icon]) => (
            <button
              key={val}
              type="button"
              className={`tab-btn${themePreference === val ? ' active' : ''}`}
              onClick={() => void setThemePreference(val)}
            >
              <span className="row" style={{ justifyContent: 'center', gap: 6 }}>
                <Icon size={15} /> {label}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Archiviazione, isolamento utenti e logout */}
      <section className="card stack-sm">
        <div className="row-between">
          <div className="row" style={{ gap: 8 }}>
            <Shield size={18} color="var(--forest)" />
            <h2 className="card-title">Sessione e isolamento dati</h2>
          </div>
          <span className={`badge ${repositoryMode === 'supabase' ? 'badge-forest' : 'badge-amber'}`}>
            {repositoryMode === 'supabase' ? 'Supabase cloud + RLS' : 'Sandbox locale dispositivo'}
          </span>
        </div>

        <p className="muted">
          Account attivo: <strong>{user?.displayName}</strong> ({user?.email}).
          {pendingMutationsCount > 0
            ? ` Ci sono ${pendingMutationsCount} operazioni locali non ancora sincronizzate.`
            : ' Nessuna operazione in coda pendente.'}
        </p>

        {repositoryMode === 'local_sandbox' && (
          <div className="callout stack-xs">
            <div className="row" style={{ gap: 6 }}>
              <Users size={16} />
              <strong>Prova isolamento multi-utente (P07)</strong>
            </div>
            <p className="muted">
              Cambia account locale per verificare che Utente B non veda il piano, le ricette o il diario di Utente A.
            </p>
            <div className="row-wrap">
              {LOCAL_SANDBOX_ACCOUNTS.map((acc) => (
                <button
                  key={acc.id}
                  type="button"
                  className={`btn btn-sm${acc.id === user?.id ? ' btn-soft' : ''}`}
                  disabled={acc.id === user?.id}
                  onClick={() => void enterLocalSandbox(acc.id)}
                >
                  Passa a {acc.displayName}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="row-wrap" style={{ marginTop: 4 }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              if (
                pendingMutationsCount > 0 &&
                !window.confirm(
                  `Ci sono ${pendingMutationsCount} modifiche non sincronizzate. Uscire comunque?`,
                )
              ) {
                return;
              }
              void logout({ wipeLocalCache: repositoryMode === 'supabase' });
            }}
          >
            <LogOut size={15} /> Esci dalla sessione
          </button>

          {repositoryMode === 'local_sandbox' && (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => {
                if (
                  window.confirm(
                    'Vuoi uscire e cancellare i dati locali di questo account di prova da IndexedDB?',
                  )
                ) {
                  void logout({ wipeLocalCache: true });
                }
              }}
            >
              <Trash2 size={15} /> Esci e svuota dati locali di questo account
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
