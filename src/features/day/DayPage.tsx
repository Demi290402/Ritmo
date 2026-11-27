import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Inbox,
  LayoutTemplate,
  Plus,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { BottomSheet } from '../../components/BottomSheet';
import {
  addDays,
  formatItalianDayMonth,
  formatItalianLongDate,
} from '../../domain/dates';
import {
  computeDayScheduleAnalysis,
  computeReorderedSortOrders,
  DAY_BUCKET_LABELS_IT,
  DEFAULT_DAY_CATEGORIES,
  formatMinutesToDurationLabel,
  MAX_DAILY_PRIORITIES,
  STARTER_DAY_TEMPLATES,
  validatePrioritySelection,
} from '../../domain/day';
import type { DayActivity, DayTemplateBlock, DayTimeBucket } from '../../domain/types';
import { WaterCard } from '../today/WaterCard';
import { DayActivitySheet } from './DayActivitySheet';

export function DayPage() {
  const {
    dataset,
    todayIso,
    upsertDayActivity,
    deleteDayActivity,
    setDayActivityPriority,
    reorderDayActivities,
    applyDayTemplate,
    upsertDayTemplate,
    deleteDayTemplate,
    showToast,
  } = useApp();

  const [selectedDate, setSelectedDate] = useState(todayIso);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickCategory, setQuickCategory] = useState<string>(DEFAULT_DAY_CATEGORIES[0]);
  const [quickBucket, setQuickBucket] = useState<DayTimeBucket>('inbox');
  const [quickTime, setQuickTime] = useState('');
  const [quickDuration, setQuickDuration] = useState('');
  const [quickPriority, setQuickPriority] = useState(false);

  const [activitySheetOpen, setActivitySheetOpen] = useState(false);
  const [editingActivity, setEditingActivity] = useState<DayActivity | null>(null);
  const [templatesSheetOpen, setTemplatesSheetOpen] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState('');

  // Modal sostituzione 4ª priorità (G02)
  const [priorityReplaceState, setPriorityReplaceState] = useState<{
    candidate: DayActivity;
    currentPriorities: DayActivity[];
  } | null>(null);

  // Undo ultima eliminazione (G03)
  const [lastDeleted, setLastDeleted] = useState<DayActivity | null>(null);

  const categories = useMemo(() => {
    const custom = dataset?.profile.custom_day_categories_json;
    return Array.isArray(custom) && custom.length > 0 ? custom : [...DEFAULT_DAY_CATEGORIES];
  }, [dataset?.profile.custom_day_categories_json]);

  const allActivities = dataset?.dayActivities ?? [];
  const customTemplates = dataset?.dayTemplates ?? [];

  const dayActivities = useMemo(
    () =>
      allActivities
        .filter((a) => a.activity_date === selectedDate)
        .sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at)),
    [allActivities, selectedDate],
  );

  // Inbox include attività senza data + attività con time_bucket='inbox' della data selezionata
  const inboxActivities = useMemo(
    () =>
      allActivities
        .filter(
          (a) =>
            a.time_bucket === 'inbox' &&
            (a.activity_date === null || a.activity_date === selectedDate),
        )
        .sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at)),
    [allActivities, selectedDate],
  );

  const priorities = useMemo(
    () =>
      dayActivities
        .filter((a) => a.is_priority)
        .sort((a, b) => (a.priority_rank ?? 99) - (b.priority_rank ?? 99) || a.sort_order - b.sort_order),
    [dayActivities],
  );

  const analysis = useMemo(() => computeDayScheduleAnalysis(dayActivities), [dayActivities]);

  const timedParents = useMemo(
    () => dayActivities.filter((a) => a.time_bucket !== 'inbox' && !a.parent_activity_id),
    [dayActivities],
  );

  async function handleQuickAdd(e: FormEvent) {
    e.preventDefault();
    if (!quickTitle.trim()) return;

    const dur = quickDuration.trim() ? Math.round(Number(quickDuration)) : null;
    if (dur !== null && (!Number.isFinite(dur) || dur <= 0 || dur > 1440)) {
      showToast('Durata non valida.', 'error');
      return;
    }

    // Se l'utente spunta subito Priorità e ne esistono già 3, crea l'attività normale e apre scelta sostituzione (G02)
    const shouldCheckPriority = quickPriority && priorities.length >= MAX_DAILY_PRIORITIES;

    try {
      const created = await upsertDayActivity({
        activity_date: quickBucket === 'inbox' && !quickPriority ? selectedDate : selectedDate,
        title: quickTitle.trim(),
        category: quickCategory,
        time_bucket: quickBucket,
        start_time: quickBucket === 'inbox' ? null : quickTime.trim() || null,
        duration_minutes: dur,
        is_fixed: Boolean(quickTime.trim()),
        is_priority: quickPriority && !shouldCheckPriority,
        priority_rank: quickPriority && !shouldCheckPriority ? priorities.length + 1 : null,
      });

      setQuickTitle('');
      setQuickTime('');
      setQuickDuration('');
      setQuickPriority(false);

      if (shouldCheckPriority) {
        setPriorityReplaceState({
          candidate: created,
          currentPriorities: priorities,
        });
      } else {
        showToast(
          quickBucket === 'inbox'
            ? 'Aggiunta in Da organizzare (Inbox).'
            : `Aggiunta in ${DAY_BUCKET_LABELS_IT[quickBucket]}.`,
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore inserimento attività.', 'error');
    }
  }

  async function handleTogglePriority(act: DayActivity) {
    if (act.is_priority) {
      await setDayActivityPriority(act.id, false);
      showToast('Priorità rimossa.');
      return;
    }

    const check = validatePrioritySelection(allActivities, act.activity_date, act.id);
    if (!check.allowed && check.requiresReplacement) {
      setPriorityReplaceState({
        candidate: act,
        currentPriorities: check.currentPriorities,
      });
      return;
    }

    await setDayActivityPriority(act.id, true);
    showToast('Impostata tra le priorità del giorno (visibile anche in Oggi).');
  }

  async function handleReplacePriority(oldPriorityId: string) {
    if (!priorityReplaceState) return;
    try {
      await setDayActivityPriority(priorityReplaceState.candidate.id, true, oldPriorityId);
      setPriorityReplaceState(null);
      showToast('Priorità sostituita (massimo 3 attive in Oggi).');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore sostituzione priorità.', 'error');
    }
  }

  async function handleToggleDone(act: DayActivity) {
    const nextStatus = act.status === 'done' ? 'todo' : 'done';
    await upsertDayActivity({
      ...act,
      status: nextStatus,
      completed_at: nextStatus === 'done' ? new Date().toISOString() : null,
    });
  }

  async function handlePostponeTomorrow(act: DayActivity) {
    const nextDay = addDays(selectedDate, 1);
    await upsertDayActivity({
      ...act,
      activity_date: nextDay,
      is_priority: false,
      priority_rank: null,
      status: 'todo',
    });
    showToast(`"${act.title}" rinviata a ${formatItalianDayMonth(nextDay)}.`);
  }

  async function handleMoveToInbox(act: DayActivity) {
    await upsertDayActivity({
      ...act,
      time_bucket: 'inbox',
      start_time: null,
      parent_activity_id: null,
    });
    showToast(`"${act.title}" spostata in Da organizzare (Inbox).`);
  }

  async function handleDeleteWithUndo(act: DayActivity) {
    setLastDeleted(act);
    await deleteDayActivity(act.id);
    showToast(`"${act.title}" eliminata. Puoi annullare dal banner in alto.`);
  }

  async function handleUndoDelete() {
    if (!lastDeleted) return;
    const restored = lastDeleted;
    setLastDeleted(null);
    await upsertDayActivity({
      activity_date: restored.activity_date,
      title: restored.title,
      category: restored.category,
      time_bucket: restored.time_bucket,
      start_time: restored.start_time,
      duration_minutes: restored.duration_minutes,
      is_fixed: restored.is_fixed,
      parent_activity_id: null,
      is_priority: false,
      status: restored.status,
      notes: restored.notes,
    });
    showToast(`"${restored.title}" ripristinata.`);
  }

  async function handleReorder(bucketItems: DayActivity[], actId: string, dir: 'up' | 'down') {
    const updates = computeReorderedSortOrders(bucketItems, actId, dir);
    if (!updates) return;
    await reorderDayActivities(updates);
  }

  async function handleSaveDayAsTemplate() {
    if (!newTemplateName.trim()) {
      showToast('Inserisci un nome per il modello.', 'error');
      return;
    }
    const source = dayActivities.filter((a) => a.time_bucket !== 'inbox');
    if (source.length === 0) {
      showToast('Aggiungi prima almeno un blocco nelle fasce della giornata.', 'error');
      return;
    }
    const blocks: DayTemplateBlock[] = source.map((a) => ({
      temp_id: a.id,
      title: a.title,
      category: a.category,
      time_bucket: a.time_bucket,
      start_time: a.start_time,
      duration_minutes: a.duration_minutes,
      is_fixed: a.is_fixed,
      parent_temp_id: a.parent_activity_id,
      notes: a.notes,
    }));
    await upsertDayTemplate({
      name: newTemplateName.trim(),
      template_kind: 'custom',
      blocks_json: blocks,
    });
    setNewTemplateName('');
    showToast('Modello personalizzato salvato.');
  }

  function renderActivityCard(act: DayActivity, bucketItems: DayActivity[], index: number) {
    const parent = act.parent_activity_id
      ? dayActivities.find((p) => p.id === act.parent_activity_id)
      : null;

    return (
      <article
        key={act.id}
        className="card card-strong stack-xs"
        style={{
          padding: '11px 12px',
          borderRadius: 14,
          opacity: act.status === 'done' ? 0.72 : 1,
          borderColor: act.is_priority ? 'var(--terracotta)' : 'var(--border)',
        }}
      >
        <div className="row-between" style={{ alignItems: 'flex-start', gap: 8 }}>
          <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
            <button
              type="button"
              className={`btn btn-sm ${act.status === 'done' ? 'btn-primary' : ''}`}
              aria-label={act.status === 'done' ? `Segna "${act.title}" da fare` : `Completa "${act.title}"`}
              aria-pressed={act.status === 'done'}
              onClick={() => void handleToggleDone(act)}
              style={{ minWidth: 36, minHeight: 36, padding: 0, borderRadius: 10 }}
            >
              <Check size={16} />
            </button>

            <div className="stack-xs" style={{ gap: 4 }}>
              <strong
                style={{
                  fontSize: '0.95rem',
                  textDecoration: act.status === 'done' ? 'line-through' : 'none',
                }}
              >
                {act.title}
              </strong>
              <div className="row-wrap" style={{ gap: 5 }}>
                <span className="badge">{act.category}</span>
                {act.start_time && (
                  <span className="badge badge-forest tnum">
                    <Clock size={11} /> {act.start_time}
                  </span>
                )}
                {act.duration_minutes && (
                  <span className="badge tnum">
                    {formatMinutesToDurationLabel(act.duration_minutes)}
                  </span>
                )}
                {act.is_fixed && <span className="badge">Fisso</span>}
                {parent && (
                  <span className="badge badge-forest">Sottoblocco di {parent.title}</span>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            className={`btn btn-sm ${act.is_priority ? 'btn-terracotta' : 'btn-ghost'}`}
            aria-label={
              act.is_priority
                ? `Rimuovi "${act.title}" dalle priorità`
                : `Imposta "${act.title}" come priorità (max 3)`
            }
            aria-pressed={act.is_priority}
            onClick={() => void handleTogglePriority(act)}
            style={{ minWidth: 36, padding: '0 8px' }}
          >
            <Star size={15} fill={act.is_priority ? 'currentColor' : 'none'} />
          </button>
        </div>

        {/* Comandi accessibili con etichette chiare (G03, G05: riordino senza drag-and-drop) */}
        <div className="row-wrap" style={{ gap: 4, paddingTop: 4, borderTop: '1px solid var(--border)' }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label={`Sposta su "${act.title}"`}
            disabled={index === 0}
            onClick={() => void handleReorder(bucketItems, act.id, 'up')}
            style={{ minHeight: 32, padding: '0 8px', fontSize: '0.76rem' }}
          >
            <ArrowUp size={13} /> Su
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label={`Sposta giù "${act.title}"`}
            disabled={index === bucketItems.length - 1}
            onClick={() => void handleReorder(bucketItems, act.id, 'down')}
            style={{ minHeight: 32, padding: '0 8px', fontSize: '0.76rem' }}
          >
            <ArrowDown size={13} /> Giù
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setEditingActivity(act);
              setActivitySheetOpen(true);
            }}
            style={{ minHeight: 32, padding: '0 8px', fontSize: '0.76rem' }}
          >
            <Edit3 size={13} /> Modifica
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void handlePostponeTomorrow(act)}
            style={{ minHeight: 32, padding: '0 8px', fontSize: '0.76rem' }}
          >
            <ArrowRight size={13} /> Rinvia a domani
          </button>
          {act.time_bucket !== 'inbox' && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void handleMoveToInbox(act)}
              style={{ minHeight: 32, padding: '0 8px', fontSize: '0.76rem' }}
            >
              <Inbox size={13} /> In inbox
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void handleDeleteWithUndo(act)}
            style={{ minHeight: 32, padding: '0 8px', fontSize: '0.76rem', color: 'var(--danger)' }}
          >
            <Trash2 size={13} /> Elimina
          </button>
        </div>
      </article>
    );
  }

  return (
    <div className="stack-md">
      {/* Intestazione + navigatore data */}
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 className="page-title">Giornata</h1>
          <p className="subtitle">{formatItalianLongDate(selectedDate)}</p>
        </div>

        <div className="row-wrap" style={{ gap: 6 }}>
          <button
            type="button"
            className="btn btn-soft btn-sm"
            onClick={() => setTemplatesSheetOpen(true)}
          >
            <LayoutTemplate size={15} /> Modelli
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Giorno precedente"
            onClick={() => setSelectedDate((d) => addDays(d, -1))}
            style={{ minWidth: 38, padding: '0 8px' }}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className={`btn btn-sm${selectedDate === todayIso ? ' btn-soft' : ''}`}
            onClick={() => setSelectedDate(todayIso)}
          >
            {selectedDate === todayIso ? 'Oggi' : formatItalianDayMonth(selectedDate)}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Giorno successivo"
            onClick={() => setSelectedDate((d) => addDays(d, 1))}
            style={{ minWidth: 38, padding: '0 8px' }}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      {/* Undo eliminazione (G03) */}
      {lastDeleted && (
        <div className="callout callout-amber row-between" style={{ flexWrap: 'wrap' }}>
          <span>
            Attività <strong>&ldquo;{lastDeleted.title}&rdquo;</strong> eliminata.
          </span>
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleUndoDelete()}
            >
              <RotateCcw size={14} /> Annulla eliminazione
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setLastDeleted(null)}
            >
              Chiudi
            </button>
          </div>
        </div>
      )}

      {/* Riepilogo tempo occupato e avvisi sovrapposizioni (G04) */}
      <div className="kpi-grid kpi-grid-4">
        <div className="kpi-box">
          <span className="kpi-label">Priorità attive (in Oggi)</span>
          <span className="kpi-value">
            {priorities.length}/{MAX_DAILY_PRIORITIES}
          </span>
        </div>
        <div className="kpi-box">
          <span className="kpi-label">Tempo occupato (blocchi)</span>
          <span className="kpi-value">{formatMinutesToDurationLabel(analysis.occupiedMinutes)}</span>
          <span className="muted" style={{ fontSize: '0.72rem' }}>
            Sottoblocchi non contati due volte
          </span>
        </div>
        <div className="kpi-box">
          <span className="kpi-label">Attività flessibili</span>
          <span className="kpi-value">
            {formatMinutesToDurationLabel(analysis.unscheduledPlannedMinutes)}
          </span>
        </div>
        <div className="kpi-box">
          <span className="kpi-label">Da organizzare (Inbox)</span>
          <span className="kpi-value">{inboxActivities.length}</span>
        </div>
      </div>

      {analysis.overlaps.length > 0 && (
        <div className="callout callout-amber stack-xs">
          <div className="row" style={{ gap: 6 }}>
            <AlertTriangle size={16} />
            <strong>Sovrapposizioni rilevate (nessun blocco spostato automaticamente):</strong>
          </div>
          {analysis.overlaps.map((ov, i) => (
            <div key={i} className="tnum">
              <strong>{ov.firstTitle}</strong> e <strong>{ov.secondTitle}</strong> si sovrappongono per{' '}
              {formatMinutesToDurationLabel(ov.overlapMinutes)}.
            </div>
          ))}
        </div>
      )}

      {analysis.insufficientTimeWarning && (
        <div className="callout callout-amber row" style={{ alignItems: 'flex-start' }}>
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{analysis.insufficientTimeWarning}</span>
        </div>
      )}

      {/* Griglia 2 colonne su desktop: sinistra attività, destra priorità + acqua */}
      <div className="grid-today">
        <div className="stack-md">
          {/* Input rapido */}
          <form onSubmit={handleQuickAdd} className="card stack-sm">
            <div className="row-between">
              <h2 className="card-title">Inserimento rapido</h2>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setEditingActivity(null);
                  setActivitySheetOpen(true);
                }}
              >
                + Dettagli / Sottoblocco
              </button>
            </div>

            <div className="row" style={{ gap: 8 }}>
              <input
                className="input"
                aria-label="Titolo nuova attività"
                placeholder="Cosa vuoi organizzare oggi?"
                value={quickTitle}
                onChange={(e) => setQuickTitle(e.target.value)}
                required
              />
              <button type="submit" className="btn btn-primary" aria-label="Aggiungi attività">
                <Plus size={18} />
              </button>
            </div>

            <div className="form-grid-2">
              <select
                className="select"
                aria-label="Categoria attività"
                value={quickCategory}
                onChange={(e) => setQuickCategory(e.target.value)}
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                className="select"
                aria-label="Fascia oraria"
                value={quickBucket}
                onChange={(e) => setQuickBucket(e.target.value as DayTimeBucket)}
              >
                {(Object.entries(DAY_BUCKET_LABELS_IT) as Array<[DayTimeBucket, string]>).map(
                  ([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ),
                )}
              </select>
            </div>

            <div className="form-grid-3" style={{ alignItems: 'center' }}>
              <input
                className="input tnum"
                type="time"
                aria-label="Orario opzionale"
                disabled={quickBucket === 'inbox'}
                value={quickTime}
                onChange={(e) => setQuickTime(e.target.value)}
              />
              <input
                className="input tnum"
                type="number"
                min="1"
                max="1440"
                placeholder="Minuti"
                aria-label="Durata in minuti"
                value={quickDuration}
                onChange={(e) => setQuickDuration(e.target.value)}
              />
              <label className="row" style={{ cursor: 'pointer', fontSize: '0.82rem' }}>
                <input
                  type="checkbox"
                  checked={quickPriority}
                  onChange={(e) => setQuickPriority(e.target.checked)}
                />
                <span>Priorità (★)</span>
              </label>
            </div>
          </form>

          {/* Fasce: Mattina, Pomeriggio, Sera */}
          {(['morning', 'afternoon', 'evening'] as const).map((bucket) => {
            const items = dayActivities.filter((a) => a.time_bucket === bucket);
            return (
              <section key={bucket} className="card stack-sm">
                <div className="row-between">
                  <h2 className="card-title">{DAY_BUCKET_LABELS_IT[bucket]}</h2>
                  <span className="badge tnum">{items.length}</span>
                </div>
                {items.length === 0 ? (
                  <p className="muted">Nessun blocco in questa fascia.</p>
                ) : (
                  <div className="stack-xs">
                    {items.map((act, idx) => renderActivityCard(act, items, idx))}
                  </div>
                )}
              </section>
            );
          })}

          {/* Da organizzare (Inbox) */}
          <section className="card stack-sm">
            <div className="row-between">
              <div className="row" style={{ gap: 8 }}>
                <Inbox size={18} color="var(--forest)" />
                <h2 className="card-title">Da organizzare (Inbox)</h2>
              </div>
              <span className="badge tnum">{inboxActivities.length}</span>
            </div>
            {inboxActivities.length === 0 ? (
              <p className="muted">Nessuna attività senza orario in sospeso.</p>
            ) : (
              <div className="stack-xs">
                {inboxActivities.map((act, idx) => renderActivityCard(act, inboxActivities, idx))}
              </div>
            )}
          </section>
        </div>

        {/* Colonna destra: Priorità + Acqua condivisa con Oggi (G01) */}
        <div className="stack-md">
          <section className="card card-accent stack-sm">
            <div className="row-between">
              <div className="row" style={{ gap: 8 }}>
                <Star size={18} color="var(--terracotta)" fill="var(--terracotta)" />
                <h2 className="card-title">Priorità del giorno (max 3)</h2>
              </div>
              <span className="badge badge-terracotta tnum">
                {priorities.length}/{MAX_DAILY_PRIORITIES}
              </span>
            </div>
            <p className="muted">
              Le priorità qui selezionate compaiono automaticamente nella schermata Oggi.
            </p>
            {priorities.length === 0 ? (
              <div className="callout">
                Nessuna priorità scelta. Tocca la stella ★ su un&apos;attività per portarla in evidenza.
              </div>
            ) : (
              <div className="stack-xs">
                {priorities.map((p, idx) => (
                  <div
                    key={p.id}
                    className="card card-strong row-between"
                    style={{ padding: '10px 12px', borderRadius: 12 }}
                  >
                    <div className="row" style={{ gap: 8 }}>
                      <span className="badge badge-terracotta tnum">{idx + 1}</span>
                      <span
                        style={{
                          fontWeight: 600,
                          textDecoration: p.status === 'done' ? 'line-through' : 'none',
                        }}
                      >
                        {p.title}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Completa priorità ${p.title}`}
                      onClick={() => void handleToggleDone(p)}
                      style={{ minWidth: 34, padding: '0 6px' }}
                    >
                      <Check size={16} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Acqua condivisa con Oggi (G01) */}
          <WaterCard dateIso={selectedDate} />
        </div>
      </div>

      {/* Bottom sheet sostituzione 4ª priorità (G02) */}
      <BottomSheet
        open={Boolean(priorityReplaceState)}
        onClose={() => setPriorityReplaceState(null)}
        title="Limite di 3 priorità raggiunto"
        subtitle="Per mantenere chiara la schermata Oggi puoi avere fino a 3 priorità al giorno. Scegli quale sostituire oppure lascia l'attività normale."
      >
        {priorityReplaceState && (
          <div className="stack-sm">
            <div className="callout callout-forest">
              Nuova priorità richiesta: <strong>{priorityReplaceState.candidate.title}</strong>
            </div>
            <p className="subtitle">Sostituisci una delle priorità attuali:</p>
            <div className="stack-xs">
              {priorityReplaceState.currentPriorities.map((p, idx) => (
                <button
                  key={p.id}
                  type="button"
                  className="btn btn-block"
                  style={{ justifyContent: 'space-between' }}
                  onClick={() => void handleReplacePriority(p.id)}
                >
                  <span>
                    #{idx + 1} {p.title}
                  </span>
                  <span className="badge badge-terracotta">Sostituisci</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-block"
              onClick={() => setPriorityReplaceState(null)}
            >
              Annulla (mantieni le 3 attuali)
            </button>
          </div>
        )}
      </BottomSheet>

      {/* Bottom sheet modelli giornata */}
      <BottomSheet
        open={templatesSheetOpen}
        onClose={() => setTemplatesSheetOpen(false)}
        title="Modelli di giornata"
        subtitle="Applica un modello modificabile alla data selezionata o salva i blocchi di oggi come modello personale."
      >
        <div className="stack-md">
          <div className="stack-xs">
            <strong style={{ fontSize: '0.9rem' }}>Modelli pronti (personalizzabili dopo l&apos;applicazione)</strong>
            {STARTER_DAY_TEMPLATES.map((tpl) => (
              <div
                key={tpl.key}
                className="card card-strong stack-xs"
                style={{ padding: 12, borderRadius: 14 }}
              >
                <div className="row-between">
                  <strong>{tpl.name}</strong>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      void applyDayTemplate(selectedDate, tpl.blocks).then(() => {
                        setTemplatesSheetOpen(false);
                        showToast(`Modello "${tpl.name}" applicato al ${formatItalianDayMonth(selectedDate)}.`);
                      });
                    }}
                  >
                    Applica
                  </button>
                </div>
                <p className="muted">{tpl.description}</p>
              </div>
            ))}
          </div>

          {customTemplates.length > 0 && (
            <div className="stack-xs">
              <strong style={{ fontSize: '0.9rem' }}>I tuoi modelli salvati</strong>
              {customTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="card card-strong row-between"
                  style={{ padding: 12, borderRadius: 14 }}
                >
                  <div>
                    <strong>{tpl.name}</strong>
                    <div className="muted tnum">{tpl.blocks_json.length} blocchi</div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => {
                        void applyDayTemplate(selectedDate, tpl.blocks_json).then(() => {
                          setTemplatesSheetOpen(false);
                          showToast(`Modello "${tpl.name}" applicato.`);
                        });
                      }}
                    >
                      Applica
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ color: 'var(--danger)', minWidth: 34, padding: '0 6px' }}
                      aria-label={`Elimina modello ${tpl.name}`}
                      onClick={() => void deleteDayTemplate(tpl.id)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="card card-strong stack-xs" style={{ padding: 12, borderRadius: 14 }}>
            <strong style={{ fontSize: '0.88rem' }}>Salva i blocchi di questa giornata come modello</strong>
            <div className="row" style={{ gap: 8 }}>
              <input
                className="input"
                placeholder="Nome modello (es. Martedì palestra)"
                value={newTemplateName}
                onChange={(e) => setNewTemplateName(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-soft"
                onClick={() => void handleSaveDayAsTemplate()}
              >
                Salva
              </button>
            </div>
          </div>
        </div>
      </BottomSheet>

      <DayActivitySheet
        open={activitySheetOpen}
        editing={editingActivity}
        selectedDate={selectedDate}
        categories={categories}
        possibleParents={timedParents}
        onClose={() => setActivitySheetOpen(false)}
      />
    </div>
  );
}
