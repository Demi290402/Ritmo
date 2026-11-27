import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bell,
  Download,
  History,
  LogOut,
  Monitor,
  Moon,
  Plus,
  Shield,
  Sun,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { LOCAL_SANDBOX_ACCOUNTS, useApp } from '../../app/AppContext';
import { DEFAULT_REMINDER_PREFERENCES } from '../../data/repository';
import { DEFAULT_DAY_CATEGORIES } from '../../domain/day';
import { formatItalianShortDate } from '../../domain/format-date-helper';
import { formatNumber } from '../../domain/format';
import { checkTargetCoherence } from '../../domain/nutrition';
import type { ReminderPreferences, ThemePreference } from '../../domain/types';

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

  // Categorie personalizzate Giornata
  const [dayCategories, setDayCategories] = useState<string[]>([...DEFAULT_DAY_CATEGORIES]);
  const [newCategory, setNewCategory] = useState('');

  // Preferenze promemoria (salvate nel profilo; invio push server ad app chiusa in M5)
  const [reminders, setReminders] = useState<ReminderPreferences>({
    ...DEFAULT_REMINDER_PREFERENCES,
  });

  const [savingProfile, setSavingProfile] = useState(false);
  const [savingTarget, setSavingTarget] = useState(false);
  const [savingReminders, setSavingReminders] = useState(false);

  const browserNotificationStatus =
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported';

  useEffect(() => {
    if (!dataset) return;
    setDisplayName(dataset.profile.display_name || '');
    setTimezone(dataset.profile.timezone || 'Europe/Rome');
    setHeightCm(dataset.profile.height_cm !== null ? String(dataset.profile.height_cm) : '');
    setBirthYear(dataset.profile.birth_year !== null ? String(dataset.profile.birth_year) : '');
    setActivityLevel(dataset.profile.activity_level ?? '');
    setDescriptiveGoal(dataset.profile.descriptive_goal ?? '');
    setDayCategories(
      Array.isArray(dataset.profile.custom_day_categories_json) &&
        dataset.profile.custom_day_categories_json.length > 0
        ? dataset.profile.custom_day_categories_json
        : [...DEFAULT_DAY_CATEGORIES],
    );
    setReminders({
      ...DEFAULT_REMINDER_PREFERENCES,
      ...(dataset.profile.reminder_preferences_json ?? {}),
      meal_times: {
        ...DEFAULT_REMINDER_PREFERENCES.meal_times,
        ...(dataset.profile.reminder_preferences_json?.meal_times ?? {}),
      },
    });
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

  const targetsHistory = useMemo(
    () =>
      [...(dataset?.targets ?? [])].sort(
        (a, b) => b.valid_from.localeCompare(a.valid_from) || b.version - a.version,
      ),
    [dataset?.targets],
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

  async function handleAddCategory(e: FormEvent) {
    e.preventDefault();
    const cleaned = newCategory.trim();
    if (!cleaned) return;
    if (dayCategories.some((c) => c.toLowerCase() === cleaned.toLowerCase())) {
      showToast('Questa categoria esiste già.', 'error');
      return;
    }
    const next = [...dayCategories, cleaned];
    setDayCategories(next);
    setNewCategory('');
    await updateProfile({ custom_day_categories_json: next });
    showToast(`Categoria "${cleaned}" aggiunta per Giornata.`);
  }

  async function handleRemoveCategory(cat: string) {
    if (dayCategories.length <= 1) {
      showToast('Mantieni almeno una categoria.', 'error');
      return;
    }
    const next = dayCategories.filter((c) => c !== cat);
    setDayCategories(next);
    await updateProfile({ custom_day_categories_json: next });
    showToast(`Categoria "${cat}" rimossa.`);
  }

  async function handleSaveReminders(e: FormEvent) {
    e.preventDefault();
    setSavingReminders(true);
    try {
      await updateProfile({ reminder_preferences_json: reminders });
      showToast('Orari e preferenze promemoria salvati nel profilo.');
    } finally {
      setSavingReminders(false);
    }
  }

  return (
    <div className="stack-md">
      <div className="stack-xs">
        <h1 className="page-title">Profilo e impostazioni</h1>
        <p className="subtitle">
          Dati personali privati, obiettivi manuali versionati, categorie Giornata, preferenze promemoria, tema e sessione.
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

      {/* Target nutrizionali manuali + storico versioni */}
      <form onSubmit={handleSaveTarget} className="card stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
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

        {targetsHistory.length > 0 && (
          <div className="stack-xs" style={{ marginTop: 8, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
            <div className="row" style={{ gap: 6 }}>
              <History size={15} color="var(--text-muted)" />
              <strong style={{ fontSize: '0.84rem' }}>Storico versioni obiettivi ({targetsHistory.length})</strong>
            </div>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Ver.</th>
                    <th>Valido dal</th>
                    <th>Fonte</th>
                    <th className="num-col">kcal</th>
                    <th className="num-col">P / C / G</th>
                    <th className="num-col">Acqua</th>
                  </tr>
                </thead>
                <tbody>
                  {targetsHistory.slice(0, 6).map((t) => (
                    <tr key={t.id}>
                      <td className="tnum">v{t.version}</td>
                      <td className="tnum">{formatItalianShortDate(t.valid_from)}</td>
                      <td>{t.source_kind === 'manual' ? 'Manuale' : t.source_kind === 'excel_guide' ? 'Guida Excel' : 'Guida PDF'}</td>
                      <td className="num-col">{t.kcal !== null ? formatNumber(t.kcal, 0) : '—'}</td>
                      <td className="num-col">
                        {t.protein_g ?? '—'} / {t.carbohydrate_g ?? '—'} / {t.fat_g ?? '—'} g
                      </td>
                      <td className="num-col">{t.water_ml !== null ? `${t.water_ml} ml` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </form>

      {/* Categorie personali Giornata */}
      <section className="card stack-sm">
        <div className="row" style={{ gap: 8 }}>
          <Tag size={18} color="var(--forest)" />
          <h2 className="card-title">Categorie personali (Giornata)</h2>
        </div>
        <div className="row-wrap" style={{ gap: 6 }}>
          {dayCategories.map((cat) => (
            <span key={cat} className="badge badge-forest" style={{ gap: 6 }}>
              {cat}
              <button
                type="button"
                aria-label={`Rimuovi categoria ${cat}`}
                onClick={() => void handleRemoveCategory(cat)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  color: 'inherit',
                }}
              >
                <X size={13} />
              </button>
            </span>
          ))}
        </div>
        <form onSubmit={handleAddCategory} className="row" style={{ gap: 8 }}>
          <input
            className="input"
            aria-label="Nuova categoria Giornata"
            placeholder="Es. Famiglia, Spesa, Lettura..."
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
          />
          <button type="submit" className="btn btn-soft btn-sm">
            <Plus size={15} /> Aggiungi
          </button>
        </form>
      </section>

      {/* Preferenze promemoria e stato dispositivi */}
      <form onSubmit={handleSaveReminders} className="card stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 8 }}>
            <Bell size={18} color="var(--forest)" />
            <h2 className="card-title">Promemoria e notifiche</h2>
          </div>
          <span className="badge badge-amber">Invio push server in M5</span>
        </div>

        <div className="callout">
          Permesso browser su questo dispositivo:{' '}
          <strong>
            {browserNotificationStatus === 'granted'
              ? 'Consentito'
              : browserNotificationStatus === 'denied'
                ? 'Negato dal browser'
                : browserNotificationStatus === 'default'
                  ? 'Non ancora richiesto'
                  : 'Non supportato'}
          </strong>
          . Qui salvi i tuoi orari preferiti nel profilo; l&apos;attivazione Web Push reale ad app chiusa
          (chiavi VAPID e scheduler server) verrà collegata in M5 senza simulazioni con timer di pagina.
        </div>

        <div className="stack-xs">
          <label className="row" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={reminders.meals_enabled}
              onChange={(e) => setReminders((r) => ({ ...r, meals_enabled: e.target.checked }))}
            />
            <span>Promemoria slot pasti (fuso {timezone})</span>
          </label>
          {reminders.meals_enabled && (
            <div className="form-grid-3">
              {(['colazione', 'pranzo', 'cena'] as const).map((slot) => (
                <div key={slot} className="field">
                  <label htmlFor={`rem-${slot}`}>{slot[0].toUpperCase() + slot.slice(1)}</label>
                  <input
                    id={`rem-${slot}`}
                    type="time"
                    className="input tnum"
                    value={reminders.meal_times[slot] ?? '12:00'}
                    onChange={(e) =>
                      setReminders((r) => ({
                        ...r,
                        meal_times: { ...r.meal_times, [slot]: e.target.value },
                      }))
                    }
                  />
                </div>
              ))}
            </div>
          )}

          <label className="row" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={reminders.workout_enabled}
              onChange={(e) => setReminders((r) => ({ ...r, workout_enabled: e.target.checked }))}
            />
            <span>Promemoria allenamento programmato</span>
          </label>

          <label className="row" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={reminders.water_enabled}
              onChange={(e) => setReminders((r) => ({ ...r, water_enabled: e.target.checked }))}
            />
            <span>Promemoria acqua giornaliera ({reminders.water_times.join(', ')})</span>
          </label>

          <label className="row" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={reminders.sunday_summary_enabled}
              onChange={(e) =>
                setReminders((r) => ({ ...r, sunday_summary_enabled: e.target.checked }))
              }
            />
            <span>Riepilogo settimanale domenicale ({reminders.sunday_summary_time})</span>
          </label>

          <label className="row" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={reminders.budget_alerts_enabled}
              onChange={(e) =>
                setReminders((r) => ({ ...r, budget_alerts_enabled: e.target.checked }))
              }
            />
            <span>Avvisi informativi soglia budget mensile</span>
          </label>

          <label className="row" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={reminders.discreet_lockscreen_text}
              onChange={(e) =>
                setReminders((r) => ({ ...r, discreet_lockscreen_text: e.target.checked }))
              }
            />
            <span>Testo discreto sulla schermata di blocco (senza peso né dettagli alimentari)</span>
          </label>
        </div>

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="submit" className="btn btn-primary btn-sm" disabled={savingReminders}>
            {savingReminders ? 'Salvataggio...' : 'Salva preferenze promemoria'}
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

      {/* Export, backup e inviti (stato trasparente M5) */}
      <section className="card stack-sm">
        <div className="row-between">
          <div className="row" style={{ gap: 8 }}>
            <Download size={18} color="var(--forest)" />
            <h2 className="card-title">Export, Backup JSON e Account</h2>
          </div>
          <span className="badge">M5</span>
        </div>
        <p className="muted">
          Esportazione Excel protetta da formula-injection (E01), backup JSON versionato ripristinabile (E02–E03)
          e cancellazione account server con riautenticazione (E04) saranno attivati in M5. Codice amico e link
          invito con consenso esplicito sono già attivi nella sezione <strong>Amici</strong>.
        </p>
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
              Cambia account locale per verificare che Utente B non veda piano, allenamenti, misure, foto o attività di Utente A.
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
                    'Vuoi uscire e cancellare i dati locali (incluse foto private) di questo account di prova da IndexedDB?',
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
