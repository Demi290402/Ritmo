import { useMemo, useState } from 'react';
import { Award, Calendar, Dumbbell, Edit3, Play, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { formatItalianShortDate } from '../../domain/dates';
import { formatNumber } from '../../domain/format';
import {
  computePersonalRecords,
  computeSessionSummary,
  LOAD_TYPE_LABELS_IT,
  RPE_LABELS_IT,
  WEEKDAY_SHORT_IT,
} from '../../domain/workouts';
import type { WorkoutTemplate } from '../../domain/types';
import { ActiveSessionView } from './ActiveSessionView';
import { CardioTab } from './CardioTab';
import { WorkoutImportSheet } from './WorkoutImportSheet';
import { WorkoutProgressTab } from './WorkoutProgressTab';
import { WorkoutTemplateSheet } from './WorkoutTemplateSheet';

type WorkoutsTab = 'templates' | 'progress' | 'history' | 'cardio';

export function WorkoutsPage() {
  const {
    dataset,
    todayIso,
    startWorkoutSession,
    deleteWorkoutTemplate,
    deleteWorkoutSession,
    showToast,
  } = useApp();

  const [activeTab, setActiveTab] = useState<WorkoutsTab>('templates');
  const [openSessionId, setOpenSessionId] = useState<string | null>(null);
  const [templateSheetOpen, setTemplateSheetOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<WorkoutTemplate | null>(null);
  const [importSheetOpen, setImportSheetOpen] = useState(false);

  const exercises = dataset?.exercises ?? [];
  const templates = dataset?.workoutTemplates ?? [];
  const templateExercises = dataset?.workoutTemplateExercises ?? [];
  const sessions = dataset?.workoutSessions ?? [];
  const sets = dataset?.workoutSets ?? [];
  const cardioLogs = dataset?.cardioLogs ?? [];

  const exercisesById = useMemo(() => new Map(exercises.map((e) => [e.id, e])), [exercises]);

  const exercisesByTemplateId = useMemo(() => {
    const map = new Map<string, typeof templateExercises>();
    for (const wte of templateExercises) {
      const list = map.get(wte.template_id) ?? [];
      list.push(wte);
      map.set(wte.template_id, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.sort_order - b.sort_order);
    }
    return map;
  }, [templateExercises]);

  // Giorno della settimana corrente (0 = Lunedì .. 6 = Domenica)
  const todayWeekdayIdx = useMemo(() => {
    const [y, m, d] = todayIso.split('-').map(Number);
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return wd === 0 ? 6 : wd - 1;
  }, [todayIso]);

  const todaysTemplate = useMemo(
    () => templates.find((t) => t.is_active && t.weekdays.includes(todayWeekdayIdx)) ?? templates[0] ?? null,
    [templates, todayWeekdayIdx],
  );

  // Sessione aperta/in pausa persistente (A04)
  const resumableSession = useMemo(
    () => sessions.find((s) => s.status === 'in_progress' || s.status === 'paused') ?? null,
    [sessions],
  );

  const activeSession = useMemo(
    () => (openSessionId ? sessions.find((s) => s.id === openSessionId) ?? null : null),
    [openSessionId, sessions],
  );

  const { prSetIds } = useMemo(() => computePersonalRecords(sessions, sets), [sessions, sets]);

  const completedSessions = useMemo(
    () =>
      sessions
        .filter((s) => s.status === 'completed' || s.status === 'paused')
        .sort(
          (a, b) =>
            b.session_date.localeCompare(a.session_date) ||
            b.started_at.localeCompare(a.started_at),
        ),
    [sessions],
  );

  async function handleStartFromTemplate(tpl: WorkoutTemplate) {
    const wtes = exercisesByTemplateId.get(tpl.id) ?? [];
    const draftSets = wtes.flatMap((wte, exIdx) => {
      const ex = exercisesById.get(wte.exercise_id);
      const exName = ex?.name ?? 'Esercizio';
      const targetLabel =
        wte.rep_range_min === wte.rep_range_max
          ? `${wte.rep_range_min}`
          : `${wte.rep_range_min}–${wte.rep_range_max}`;
      return Array.from({ length: wte.target_sets }, (_, setIdx) => ({
        exercise_id: wte.exercise_id,
        exercise_name_snapshot: exName,
        exercise_order: exIdx,
        set_number: setIdx + 1,
        target_reps_label: targetLabel,
        load_type: wte.load_type,
        reps: wte.rep_range_min,
        load_kg: wte.initial_load_kg,
        rest_seconds: wte.rest_seconds,
      }));
    });

    try {
      const { session } = await startWorkoutSession({
        template_id: tpl.id,
        template_name_snapshot: tpl.name,
        session_date: todayIso,
        sets: draftSets,
      });
      setOpenSessionId(session.id);
      showToast(`Sessione "${tpl.name}" avviata. Spunta le serie completate man mano.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore avvio sessione.', 'error');
    }
  }

  // Se l'utente è dentro una sessione live, mostra direttamente ActiveSessionView
  if (activeSession) {
    const sessionSets = sets.filter((s) => s.session_id === activeSession.id);
    return (
      <ActiveSessionView
        session={activeSession}
        sets={sessionSets}
        onExitView={() => setOpenSessionId(null)}
      />
    );
  }

  return (
    <div className="stack-md">
      <div className="row-between" style={{ flexWrap: 'wrap' }}>
        <div>
          <h1 className="page-title">Allenamento</h1>
          <p className="subtitle">
            Schede personalizzabili, sessioni persistenti, recupero da timestamp, volume, PR e cardio.
          </p>
        </div>
        <div className="row-wrap" style={{ gap: 6 }}>
          <button
            type="button"
            className="btn btn-soft btn-sm"
            onClick={() => setImportSheetOpen(true)}
          >
            <Sparkles size={15} /> Importa scheda (Foto / Link / AI)
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              setEditingTemplate(null);
              setTemplateSheetOpen(true);
            }}
          >
            <Plus size={16} /> Nuova scheda
          </button>
        </div>
      </div>

      {/* Banner sessione in corso o in pausa (A04) */}
      {resumableSession && (
        <div
          className="card card-strong row-between"
          style={{
            flexWrap: 'wrap',
            borderColor: 'var(--terracotta)',
            background: 'var(--terracotta-soft)',
          }}
        >
          <div>
            <span className="badge badge-terracotta">
              {resumableSession.status === 'paused' ? 'Sessione in pausa' : 'Sessione in corso'}
            </span>
            <h2 className="card-title" style={{ marginTop: 4 }}>
              {resumableSession.template_name_snapshot}
            </h2>
            <p className="muted">
              Avviata il {formatItalianShortDate(resumableSession.session_date)} ·{' '}
              {computeSessionSummary(resumableSession, sets).confirmedSetsCount} serie confermate salvate
            </p>
          </div>
          <button
            type="button"
            className="btn btn-terracotta"
            onClick={() => setOpenSessionId(resumableSession.id)}
          >
            <Play size={16} /> Riprendi sessione
          </button>
        </div>
      )}

      {/* Scheda di oggi */}
      {todaysTemplate && !resumableSession && (
        <section className="card card-accent stack-sm">
          <div className="row-between" style={{ flexWrap: 'wrap' }}>
            <div>
              <div className="row-wrap" style={{ gap: 6 }}>
                <span className="badge badge-forest">
                  {todaysTemplate.weekdays.includes(todayWeekdayIdx)
                    ? `Scheda di oggi (${WEEKDAY_SHORT_IT[todayWeekdayIdx]})`
                    : 'Scheda pronta'}
                </span>
                {todaysTemplate.estimated_minutes && (
                  <span className="badge tnum">~{todaysTemplate.estimated_minutes} min</span>
                )}
              </div>
              <h2 style={{ fontSize: '1.2rem', fontWeight: 800, marginTop: 4 }}>
                {todaysTemplate.name}
              </h2>
            </div>
            <button
              type="button"
              className="btn btn-terracotta"
              onClick={() => void handleStartFromTemplate(todaysTemplate)}
            >
              <Play size={16} /> Inizia sessione
            </button>
          </div>
          <p className="muted">
            {(exercisesByTemplateId.get(todaysTemplate.id) ?? []).length} esercizi configurati · le serie
            vengono conteggiate solo dopo la tua conferma.
          </p>
        </section>
      )}

      {/* Tab interni Allenamento */}
      <div className="tabs-bar" role="tablist">
        {(
          [
            ['templates', `Schede (${templates.length})`],
            ['progress', 'Progressi & PR'],
            ['history', `Storico (${completedSessions.length})`],
            ['cardio', `Cardio (${cardioLogs.length})`],
          ] as Array<[WorkoutsTab, string]>
        ).map(([tabKey, label]) => (
          <button
            key={tabKey}
            type="button"
            role="tab"
            aria-selected={activeTab === tabKey}
            className={`tab-btn${activeTab === tabKey ? ' active' : ''}`}
            onClick={() => setActiveTab(tabKey)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: SCHEDE */}
      {activeTab === 'templates' && (
        <div className="stack-sm">
          {templates.length === 0 ? (
            <div className="card empty-state">
              <Dumbbell size={28} color="var(--terracotta)" />
              <h2 className="card-title">Nessuna scheda ancora creata</h2>
              <p className="subtitle">
                Crea la tua prima scheda (es. Full body A, Gambe B, Upper) scegliendo giorni, esercizi,
                convenzione di carico e tempi di recupero.
              </p>
              <div className="row-wrap" style={{ justifyContent: 'center', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-terracotta"
                  onClick={() => {
                    setEditingTemplate(null);
                    setTemplateSheetOpen(true);
                  }}
                >
                  <Plus size={16} /> Crea prima scheda
                </button>
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={() => setImportSheetOpen(true)}
                >
                  <Sparkles size={16} /> Importa da foto, screenshot o link Hevy
                </button>
              </div>
            </div>
          ) : (
            templates.map((tpl) => {
              const wtes = exercisesByTemplateId.get(tpl.id) ?? [];
              return (
                <article key={tpl.id} className="card stack-sm">
                  <div className="row-between" style={{ flexWrap: 'wrap' }}>
                    <div>
                      <h3 className="card-title">{tpl.name}</h3>
                      <div className="row-wrap" style={{ gap: 6, marginTop: 4 }}>
                        {tpl.weekdays.length > 0 && (
                          <span className="badge badge-forest">
                            <Calendar size={12} />{' '}
                            {tpl.weekdays.map((d) => WEEKDAY_SHORT_IT[d]).join(', ')}
                          </span>
                        )}
                        {tpl.estimated_minutes && (
                          <span className="badge tnum">~{tpl.estimated_minutes} min</span>
                        )}
                        <span className="badge tnum">{wtes.length} esercizi</span>
                      </div>
                    </div>

                    <div className="row-wrap" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-terracotta btn-sm"
                        onClick={() => void handleStartFromTemplate(tpl)}
                      >
                        <Play size={14} /> Avvia
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setEditingTemplate(tpl);
                          setTemplateSheetOpen(true);
                        }}
                      >
                        <Edit3 size={14} /> Modifica
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label={`Elimina scheda ${tpl.name}`}
                        style={{ color: 'var(--danger)', minWidth: 36, padding: '0 8px' }}
                        onClick={() => {
                          if (window.confirm(`Eliminare la scheda "${tpl.name}"? Lo storico passato resterà intatto.`)) {
                            void deleteWorkoutTemplate(tpl.id).then(() =>
                              showToast('Scheda eliminata.'),
                            );
                          }
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>

                  {wtes.length > 0 && (
                    <div className="stack-xs">
                      {wtes.map((item) => {
                        const ex = exercisesById.get(item.exercise_id);
                        return (
                          <div
                            key={item.id}
                            className="row-between tnum"
                            style={{
                              fontSize: '0.84rem',
                              padding: '6px 0',
                              borderTop: '1px solid var(--border)',
                            }}
                          >
                            <span>
                              <strong>{ex?.name ?? 'Esercizio'}</strong>{' '}
                              <span className="muted">({LOAD_TYPE_LABELS_IT[item.load_type]})</span>
                            </span>
                            <span>
                              {item.target_sets}×{item.rep_range_min}–{item.rep_range_max}
                              {item.initial_load_kg !== null
                                ? ` · ${formatNumber(item.initial_load_kg, 1)} kg`
                                : ''}
                              {' · '}rec {item.rest_seconds}s
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: PROGRESSI & PR */}
      {activeTab === 'progress' && <WorkoutProgressTab sessions={sessions} sets={sets} />}

      {/* TAB 3: STORICO SESSIONI */}
      {activeTab === 'history' && (
        <div className="stack-sm">
          {completedSessions.length === 0 ? (
            <div className="card empty-state">
              <p className="subtitle">Nessuna sessione conclusa nello storico.</p>
            </div>
          ) : (
            completedSessions.map((sess) => {
              const summary = computeSessionSummary(sess, sets);
              const sessionSets = sets.filter((s) => s.session_id === sess.id && s.confirmed);
              const hasPr = sessionSets.some((s) => prSetIds.has(s.id));
              return (
                <article key={sess.id} className="card stack-xs">
                  <div className="row-between" style={{ flexWrap: 'wrap' }}>
                    <div>
                      <div className="row-wrap" style={{ gap: 6 }}>
                        <strong style={{ fontSize: '1rem' }}>{sess.template_name_snapshot}</strong>
                        <span className="badge tnum">{formatItalianShortDate(sess.session_date)}</span>
                        {sess.status === 'paused' && (
                          <span className="badge badge-amber">Interrotta / in pausa</span>
                        )}
                        {hasPr && (
                          <span className="badge badge-terracotta">
                            <Award size={12} /> PR
                          </span>
                        )}
                      </div>
                      <div className="row-wrap tnum muted" style={{ gap: 10, marginTop: 4 }}>
                        <span>{summary.confirmedSetsCount} serie confermate</span>
                        <span>Volume esterno: {formatNumber(summary.externalVolumeKg, 1)} kg</span>
                        {summary.durationMinutes && <span>{summary.durationMinutes} min</span>}
                        {sess.rpe_1_10 && (
                          <span>
                            RPE {sess.rpe_1_10}/10 ({RPE_LABELS_IT[sess.rpe_1_10]})
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="row" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setOpenSessionId(sess.id)}
                      >
                        <Edit3 size={14} /> Apri / Modifica
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label="Elimina sessione"
                        style={{ color: 'var(--danger)', minWidth: 36, padding: '0 8px' }}
                        onClick={() => {
                          if (window.confirm('Eliminare questa sessione dallo storico? I PR verranno ricalcolati.')) {
                            void deleteWorkoutSession(sess.id).then(() =>
                              showToast('Sessione eliminata e record ricalcolati.'),
                            );
                          }
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                  {sess.notes && <p className="muted">{sess.notes}</p>}
                </article>
              );
            })
          )}
        </div>
      )}

      {/* TAB 4: CARDIO */}
      {activeTab === 'cardio' && <CardioTab cardioLogs={cardioLogs} />}

      {/* Editor scheda */}
      <WorkoutTemplateSheet
        open={templateSheetOpen}
        editingTemplate={editingTemplate}
        existingTemplateExercises={
          editingTemplate ? exercisesByTemplateId.get(editingTemplate.id) ?? [] : []
        }
        exercisesById={exercisesById}
        onClose={() => setTemplateSheetOpen(false)}
      />

      {/* Import intelligente schede (foto PT, disegni, screenshot multipli, link Hevy, file) */}
      <WorkoutImportSheet
        open={importSheetOpen}
        onClose={() => setImportSheetOpen(false)}
      />
    </div>
  );
}
