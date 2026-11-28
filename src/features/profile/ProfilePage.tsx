import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  LogOut,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  Send,
  Shield,
  Smartphone,
  Sun,
  Tag,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { LOCAL_SANDBOX_ACCOUNTS, useApp } from '../../app/AppContext';
import { BottomSheet } from '../../components/BottomSheet';
import { SyncConflictSheet } from '../../components/SyncConflictSheet';
import { DEFAULT_REMINDER_PREFERENCES } from '../../data/repository';
import { DEFAULT_DAY_CATEGORIES } from '../../domain/day';
import { formatItalianShortDate } from '../../domain/format-date-helper';
import { formatNumber } from '../../domain/format';
import { checkTargetCoherence } from '../../domain/nutrition';
import type { ReminderPreferences, ThemePreference } from '../../domain/types';
import {
  parseAndPreviewBackup,
  type BackupRestorePreview,
} from '../../export/backupManager';
import {
  detectDevicePlatform,
  getInstallInstructions,
  getPushEnvironmentStatus,
} from '../../offline/pwaManager';

function triggerFileDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ProfilePage() {
  const {
    user,
    dataset,
    activeTarget,
    todayIso,
    isOnline,
    repositoryMode,
    themePreference,
    pendingMutations,
    pendingMutationsCount,
    syncConflicts,
    isSyncing,
    installPromptAvailable,
    isStandalone,
    triggerInstallPrompt,
    syncNow,
    resolveConflict,
    updateProfile,
    setThemePreference,
    saveTarget,
    enterLocalSandbox,
    logout,
    subscribeDevicePush,
    unsubscribeDevicePush,
    sendTestPush,
    exportExcelWorkbook,
    exportJsonBackup,
    restoreJsonBackup,
    purgeAppData,
    deleteAccount,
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

  // Preferenze promemoria + Web Push per dispositivo (M5 N02–N04)
  const [reminders, setReminders] = useState<ReminderPreferences>({
    ...DEFAULT_REMINDER_PREFERENCES,
  });
  const [deviceLabel, setDeviceLabel] = useState('Questo dispositivo');
  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatusNote, setPushStatusNote] = useState<string | null>(null);

  // Export & Backup ripristinabile (M5 E01–E03)
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [restorePreview, setRestorePreview] = useState<BackupRestorePreview | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);

  // Conflitti sincronizzazione (O04)
  const [conflictSheetOpen, setConflictSheetOpen] = useState(false);

  // Cancellazione dati applicativi vs intero account (M5 E04)
  const [deleteDialogMode, setDeleteDialogMode] = useState<'app_data' | 'full_account' | null>(null);
  const [deletePhrase, setDeletePhrase] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [savingProfile, setSavingProfile] = useState(false);
  const [savingTarget, setSavingTarget] = useState(false);
  const [savingReminders, setSavingReminders] = useState(false);

  const platform = useMemo(() => detectDevicePlatform(), []);
  const installGuide = useMemo(() => getInstallInstructions(platform), [platform]);
  const pushEnv = getPushEnvironmentStatus();
  const pushDevices = dataset?.pushSubscriptions ?? [];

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

  async function handleEnableDevicePush() {
    setPushBusy(true);
    setPushStatusNote(null);
    try {
      await subscribeDevicePush(deviceLabel);
      setPushStatusNote('Dispositivo registrato per ricevere Web Push reali.');
      showToast('Dispositivo registrato per le notifiche Web Push.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Attivazione push non riuscita.';
      setPushStatusNote(msg);
      showToast(msg, 'error');
    } finally {
      setPushBusy(false);
    }
  }

  async function handleTestPush(subscriptionId?: string) {
    setPushBusy(true);
    setPushStatusNote(null);
    try {
      const res = await sendTestPush(subscriptionId);
      setPushStatusNote(res.message);
      showToast(res.message, res.ok ? 'default' : 'error');
    } finally {
      setPushBusy(false);
    }
  }

  function handleExportExcel() {
    try {
      const { fileName, bytes } = exportExcelWorkbook();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy.buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      triggerFileDownload(blob, fileName);
      showToast(`Export Excel scaricato (${fileName}).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Export Excel non riuscito.', 'error');
    }
  }

  async function handleExportJson(includeMedia: boolean) {
    setExportBusy(true);
    try {
      const { fileName, backup, jsonText } = await exportJsonBackup(includeMedia);
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      triggerFileDownload(blob, fileName);
      showToast(`${backup.media_declaration} scaricato.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Backup JSON non riuscito.', 'error');
    } finally {
      setExportBusy(false);
    }
  }

  async function handleSelectBackupFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const preview = parseAndPreviewBackup(text, dataset);
      setRestoreMode('merge');
      setRestorePreview(preview);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'File di backup non valido.', 'error');
    }
  }

  async function handleConfirmRestore() {
    if (!restorePreview) return;
    setRestoreBusy(true);
    try {
      const res = await restoreJsonBackup(restorePreview.backup, restoreMode);
      const totalAdded = Object.values(res.addedSummary).reduce((acc, n) => acc + n, 0);
      setRestorePreview(null);
      showToast(
        restoreMode === 'merge'
          ? `Backup unito (${totalAdded} nuovi elementi, ${res.mediaRestored} file media; nessun duplicato).`
          : `Backup ripristinato in sostituzione (${res.mediaRestored} file media).`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Ripristino backup non riuscito.', 'error');
    } finally {
      setRestoreBusy(false);
    }
  }

  async function handleExecuteDeletion(e: FormEvent) {
    e.preventDefault();
    if (!deleteDialogMode) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      if (deleteDialogMode === 'app_data') {
        await purgeAppData(deletePhrase);
        setDeleteDialogMode(null);
        setDeletePhrase('');
        showToast('Tutti i tuoi dati applicativi sono stati eliminati. Il tuo account rimane attivo.');
      } else {
        const res = await deleteAccount(deletePhrase, deletePassword || undefined);
        setDeleteDialogMode(null);
        setDeletePhrase('');
        setDeletePassword('');
        showToast(res.message);
      }
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Operazione non riuscita.');
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <div className="stack-md">
      <div className="stack-xs">
        <h1 className="page-title">Profilo e impostazioni</h1>
        <p className="subtitle">
          Dati privati, obiettivi manuali, PWA e sincronizzazione offline, Web Push, export Excel,
          backup ripristinabile e controllo dell&apos;account.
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

      {/* PWA: Installazione guidata & Sincronizzazione Offline (N01, O01–O06) */}
      <section className="card stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 8 }}>
            <Smartphone size={18} color="var(--forest)" />
            <h2 className="card-title">App installabile (PWA) e Offline</h2>
          </div>
          <span className={`badge ${isStandalone ? 'badge-forest' : 'badge-amber'}`}>
            {isStandalone ? 'Aperta come app installata' : 'Browser web'}
          </span>
        </div>

        {installPromptAvailable && !isStandalone && (
          <div className="callout callout-forest row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <span>Questo browser supporta l&apos;installazione diretta di Ritmo.</span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void triggerInstallPrompt()}
            >
              <Download size={15} /> Installa Ritmo
            </button>
          </div>
        )}

        <div className="callout stack-xs">
          <strong>{installGuide.title}</strong>
          <ol style={{ margin: '4px 0 0 18px', padding: 0, fontSize: '0.84rem' }}>
            {installGuide.steps.map((step, i) => (
              <li key={i} style={{ marginBottom: 3 }}>
                {step}
              </li>
            ))}
          </ol>
          <p className="muted" style={{ fontSize: '0.78rem', marginTop: 4 }}>
            {installGuide.note}
          </p>
        </div>

        <div className="callout stack-xs">
          <div className="row-between" style={{ flexWrap: 'wrap' }}>
            <strong>Stato sincronizzazione e coda offline</strong>
            <span className={`badge ${isOnline ? 'badge-forest' : 'badge-amber'}`}>
              {isOnline ? 'Online' : 'Offline'}
            </span>
          </div>
          <p className="muted tnum" style={{ fontSize: '0.82rem' }}>
            Ultima sincronizzazione:{' '}
            <strong>
              {dataset?.lastSyncedAt
                ? new Date(dataset.lastSyncedAt).toLocaleString('it-IT')
                : 'nessuna'}
            </strong>{' '}
            · Operazioni in coda: <strong>{pendingMutationsCount}</strong> · Conflitti:{' '}
            <strong>{syncConflicts.length}</strong>
          </p>

          {pendingMutations.length > 0 && (
            <div className="stack-xs" style={{ marginTop: 4 }}>
              {pendingMutations.slice(0, 5).map((m) => (
                <div key={m.mutation_id} className="row-between" style={{ fontSize: '0.8rem' }}>
                  <span>{m.label ?? m.mutation_type}</span>
                  <span className="badge">{m.status ?? 'queued'}</span>
                </div>
              ))}
            </div>
          )}

          <div className="row-wrap" style={{ marginTop: 4 }}>
            <button
              type="button"
              className="btn btn-soft btn-sm"
              disabled={!isOnline || isSyncing}
              onClick={() => void syncNow()}
            >
              <RefreshCw size={14} />
              <span>{isSyncing ? 'Sincronizzazione...' : 'Sincronizza ora'}</span>
            </button>
            {syncConflicts.length > 0 && (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => setConflictSheetOpen(true)}
              >
                <AlertTriangle size={14} />
                <span>Risolvi {syncConflicts.length} conflitti</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Promemoria e Web Push per dispositivo (N02–N04) */}
      <form onSubmit={handleSaveReminders} className="card stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 8 }}>
            <Bell size={18} color="var(--forest)" />
            <h2 className="card-title">Promemoria e notifiche Web Push</h2>
          </div>
          <span
            className={`badge ${
              pushEnv.permission === 'granted' && pushDevices.length > 0
                ? 'badge-forest'
                : 'badge-amber'
            }`}
          >
            {pushEnv.permission === 'granted' && pushDevices.length > 0
              ? `${pushDevices.length} dispositiv${pushDevices.length === 1 ? 'o' : 'i'} registrati`
              : pushEnv.permission === 'denied'
                ? 'Permesso negato'
                : !pushEnv.supported
                  ? 'Browser non supportato'
                  : !pushEnv.vapidPublicKeyConfigured
                    ? 'Richiede chiave VAPID'
                    : 'Non attive su questo dispositivo'}
          </span>
        </div>

        <div className="callout stack-xs">
          <div>
            Permesso browser:{' '}
            <strong>
              {pushEnv.permission === 'granted'
                ? 'Consentito'
                : pushEnv.permission === 'denied'
                  ? 'Negato dal browser'
                  : pushEnv.permission === 'default'
                    ? 'Non ancora richiesto'
                    : 'Non supportato'}
            </strong>
            {' · '}Chiave VAPID frontend:{' '}
            <strong>{pushEnv.vapidPublicKeyConfigured ? 'Configurata' : 'Assente'}</strong>
          </div>
          {pushEnv.requiresIosHomeScreen && (
            <div style={{ color: 'var(--amber)' }}>
              Su iPhone/iPad le notifiche Web Push funzionano solo dopo aver aggiunto Ritmo alla
              Schermata Home e aprendola da lì.
            </div>
          )}
          <div className="muted" style={{ fontSize: '0.8rem' }}>
            Ritmo non usa finti timer di pagina per promettere promemoria ad app chiusa: la consegna
            reale passa dallo scheduler server (<code>ritmo-push-dispatch</code>) con deduplica per
            occorrenza e senza garanzia al secondo.
          </div>
        </div>

        {/* Registrazione dispositivo esplicita (consenso solo su click) */}
        <div className="row-wrap" style={{ gap: 8 }}>
          <input
            className="input"
            aria-label="Etichetta di questo dispositivo"
            style={{ flex: '1 1 180px' }}
            value={deviceLabel}
            onChange={(e) => setDeviceLabel(e.target.value)}
            placeholder="Es. Telefono personale"
          />
          <button
            type="button"
            className="btn btn-soft btn-sm"
            disabled={pushBusy || !pushEnv.supported || pushEnv.permission === 'denied'}
            onClick={() => void handleEnableDevicePush()}
          >
            <Bell size={15} />
            <span>Attiva su questo dispositivo</span>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={pushBusy}
            onClick={() => void handleTestPush()}
          >
            <Send size={14} />
            <span>Test invio</span>
          </button>
        </div>

        {pushStatusNote && <div className="callout callout-amber">{pushStatusNote}</div>}

        {pushDevices.length > 0 && (
          <div className="stack-xs">
            <strong style={{ fontSize: '0.84rem' }}>Dispositivi registrati ({pushDevices.length})</strong>
            {pushDevices.map((dev) => (
              <div key={dev.id} className="callout row-between" style={{ padding: '8px 12px' }}>
                <div>
                  <strong style={{ fontSize: '0.85rem' }}>{dev.device_label}</strong>
                  <div className="muted" style={{ fontSize: '0.75rem' }}>
                    {dev.platform} · {dev.is_active ? 'Attivo' : 'Disattivato'}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void unsubscribeDevicePush(dev.id)}
                >
                  <BellOff size={14} /> Revoca
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="stack-xs" style={{ paddingTop: 6, borderTop: '1px solid var(--border)' }}>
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

      {/* Export Excel, Backup JSON versionato e Ripristino con anteprima (E01–E03) */}
      <section className="card stack-sm">
        <div className="row" style={{ gap: 8 }}>
          <Download size={18} color="var(--forest)" />
          <h2 className="card-title">Export Excel e Backup JSON ripristinabile</h2>
        </div>

        <p className="muted" style={{ fontSize: '0.84rem' }}>
          Esporta solo i tuoi dati privati (zero credenziali o dati degli amici). Le celle testuali
          in Excel sono protette contro l&apos;esecuzione di formule (<code>=</code>, <code>+</code>,{' '}
          <code>-</code>, <code>@</code>).
        </p>

        <div className="row-wrap" style={{ gap: 8 }}>
          <button type="button" className="btn btn-soft btn-sm" onClick={handleExportExcel}>
            <FileSpreadsheet size={15} /> Scarica Excel (.xlsx)
          </button>

          <button
            type="button"
            className="btn btn-soft btn-sm"
            disabled={exportBusy}
            onClick={() => void handleExportJson(true)}
          >
            <Download size={15} /> Backup JSON completo (dati + media)
          </button>

          <button
            type="button"
            className="btn btn-sm"
            disabled={exportBusy}
            onClick={() => void handleExportJson(false)}
          >
            <Download size={15} /> Backup JSON leggero (media esclusi)
          </button>

          <input
            ref={backupInputRef}
            id="restore-backup-input"
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleSelectBackupFile(e)}
            style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
          />
          <label htmlFor="restore-backup-input" className="btn btn-primary btn-sm" style={{ cursor: 'pointer' }}>
            <Upload size={15} /> Ripristina da Backup JSON
          </label>
        </div>

        {/* Anteprima ripristino backup (E02, E03) */}
        {restorePreview && (
          <div className="callout callout-forest stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap' }}>
              <strong>Anteprima backup v{restorePreview.backup.version}</strong>
              <span className="badge badge-forest">{restorePreview.backup.media_declaration}</span>
            </div>

            <div className="kpi-grid kpi-grid-4">
              <div className="kpi-box">
                <span className="kpi-label">Alimenti · Ricette</span>
                <span className="kpi-value">
                  {restorePreview.backup.counts.foods} · {restorePreview.backup.counts.recipes}
                </span>
                <span className="muted" style={{ fontSize: '0.72rem' }}>
                  +{restorePreview.newCountsIfMerge.foods} / +{restorePreview.newCountsIfMerge.recipes} nuovi
                </span>
              </div>
              <div className="kpi-box">
                <span className="kpi-label">Piano · Diario</span>
                <span className="kpi-value">
                  {restorePreview.backup.counts.plannedMeals} · {restorePreview.backup.counts.mealLogs}
                </span>
                <span className="muted" style={{ fontSize: '0.72rem' }}>
                  +{restorePreview.newCountsIfMerge.plannedMeals} / +{restorePreview.newCountsIfMerge.mealLogs} nuovi
                </span>
              </div>
              <div className="kpi-box">
                <span className="kpi-label">Acquisti · Allenam.</span>
                <span className="kpi-value">
                  {restorePreview.backup.counts.purchases} · {restorePreview.backup.counts.workoutSessions}
                </span>
                <span className="muted" style={{ fontSize: '0.72rem' }}>
                  +{restorePreview.newCountsIfMerge.purchases} / +{restorePreview.newCountsIfMerge.workoutSessions} nuovi
                </span>
              </div>
              <div className="kpi-box">
                <span className="kpi-label">Misure · Media</span>
                <span className="kpi-value">
                  {restorePreview.backup.counts.bodyMeasurements} · {restorePreview.backup.counts.mediaFiles}
                </span>
                <span className="muted" style={{ fontSize: '0.72rem' }}>
                  +{restorePreview.newCountsIfMerge.bodyMeasurements} misure nuove
                </span>
              </div>
            </div>

            {restorePreview.warnings.map((w, i) => (
              <div key={i} className="muted" style={{ fontSize: '0.8rem' }}>
                • {w}
              </div>
            ))}

            <div className="stack-xs">
              <label className="row" style={{ cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="restore-mode"
                  checked={restoreMode === 'merge'}
                  onChange={() => setRestoreMode('merge')}
                />
                <span>
                  <strong>Unisci (deduplica per ID)</strong> — aggiunge solo elementi mancanti,
                  ripetibile senza duplicati (E03).
                </span>
              </label>
              <label className="row" style={{ cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="restore-mode"
                  checked={restoreMode === 'replace'}
                  onChange={() => setRestoreMode('replace')}
                />
                <span>
                  <strong>Sostituisci dati applicativi</strong> — sostituisce i tuoi dati con questo
                  backup e lascia spente le condivisioni sociali.
                </span>
              </label>
            </div>

            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={restoreBusy}
                onClick={() => setRestorePreview(null)}
              >
                Annulla
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={restoreBusy}
                onClick={() => void handleConfirmRestore()}
              >
                <CheckCircle2 size={15} />
                <span>{restoreBusy ? 'Ripristino...' : 'Conferma ripristino'}</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Archiviazione, isolamento utenti, logout e cancellazione (E04, P07) */}
      <section className="card stack-sm">
        <div className="row-between">
          <div className="row" style={{ gap: 8 }}>
            <Shield size={18} color="var(--forest)" />
            <h2 className="card-title">Sessione, isolamento e cancellazione</h2>
          </div>
          <span className={`badge ${repositoryMode === 'supabase' ? 'badge-forest' : 'badge-amber'}`}>
            {user?.mode === 'guest_local'
              ? 'Ospite locale'
              : repositoryMode === 'supabase'
                ? 'Supabase cloud + RLS'
                : 'Sandbox locale dispositivo'}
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
              Cambia account locale per verificare isolamento e unione ospite.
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

        <div className="row-wrap" style={{ marginTop: 4, gap: 8 }}>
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

          <button
            type="button"
            className="btn btn-sm"
            style={{ color: 'var(--danger)', borderColor: 'var(--danger-border)' }}
            onClick={() => {
              setDeleteDialogMode('app_data');
              setDeletePhrase('');
              setDeletePassword('');
              setDeleteError(null);
            }}
          >
            <Trash2 size={15} /> Elimina tutti i miei dati (mantieni account)
          </button>

          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={() => {
              setDeleteDialogMode('full_account');
              setDeletePhrase('');
              setDeletePassword('');
              setDeleteError(null);
            }}
          >
            <Trash2 size={15} /> Elimina intero account e dati
          </button>
        </div>
      </section>

      {/* Modale conferma cancellazione dati o account (E04) */}
      <BottomSheet
        open={deleteDialogMode !== null}
        onClose={() => setDeleteDialogMode(null)}
        title={
          deleteDialogMode === 'app_data'
            ? 'Elimina dati applicativi (mantieni account)'
            : 'Elimina definitivamente account e dati'
        }
      >
        <form onSubmit={handleExecuteDeletion} className="stack-md">
          <div className="callout callout-danger stack-xs">
            <strong>
              {deleteDialogMode === 'app_data'
                ? 'Questa azione svuota tutti i tuoi dati applicativi ma mantiene il tuo accesso.'
                : 'Questa azione elimina definitivamente account, righe, file privati, condivisioni, token invito, sottoscrizioni push e cache locale.'}
            </strong>
            <span style={{ fontSize: '0.82rem' }}>
              Consiglio: scarica prima un Backup JSON o Excel se vuoi conservare una copia.
            </span>
          </div>

          {deleteDialogMode === 'full_account' && repositoryMode === 'supabase' && (
            <div className="field">
              <label htmlFor="del-pwd">Password di riautenticazione (se accedi con email/password)</label>
              <input
                id="del-pwd"
                type="password"
                className="input"
                placeholder="Lascia vuoto solo se hai effettuato accesso Google negli ultimi 10 minuti"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="del-phrase">
              Digita esattamente{' '}
              <code>{deleteDialogMode === 'app_data' ? 'ELIMINA DATI' : 'ELIMINA ACCOUNT'}</code> per confermare
            </label>
            <input
              id="del-phrase"
              className="input"
              value={deletePhrase}
              onChange={(e) => setDeletePhrase(e.target.value)}
              placeholder={deleteDialogMode === 'app_data' ? 'ELIMINA DATI' : 'ELIMINA ACCOUNT'}
              required
            />
          </div>

          {deleteError && <div className="callout callout-danger">{deleteError}</div>}

          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={deleteBusy}
              onClick={() => setDeleteDialogMode(null)}
            >
              Annulla
            </button>
            <button type="submit" className="btn btn-danger btn-sm" disabled={deleteBusy}>
              {deleteBusy ? 'Eliminazione...' : 'Conferma eliminazione'}
            </button>
          </div>
        </form>
      </BottomSheet>

      {/* Modale conflitti sincronizzazione */}
      <SyncConflictSheet
        open={conflictSheetOpen}
        conflicts={syncConflicts}
        onResolve={resolveConflict}
        onClose={() => setConflictSheetOpen(false)}
      />
    </div>
  );
}
