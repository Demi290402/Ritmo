import { useEffect, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { BottomSheet } from '../../components/BottomSheet';
import { useApp } from '../../app/AppContext';
import { LOAD_TYPE_LABELS_IT, WEEKDAY_SHORT_IT } from '../../domain/workouts';
import type {
  Exercise,
  ExerciseLoadType,
  WorkoutTemplate,
  WorkoutTemplateExercise,
} from '../../domain/types';

interface DraftExerciseRow {
  key: string;
  exercise_id?: string;
  exercise_name: string;
  muscle_group: string;
  target_sets: string;
  rep_range_min: string;
  rep_range_max: string;
  initial_load_kg: string;
  load_type: ExerciseLoadType;
  rest_seconds: string;
  notes: string;
}

interface WorkoutTemplateSheetProps {
  open: boolean;
  editingTemplate: WorkoutTemplate | null;
  existingTemplateExercises: WorkoutTemplateExercise[];
  exercisesById: Map<string, Exercise>;
  onClose: () => void;
}

function createEmptyRow(idx: number): DraftExerciseRow {
  return {
    key: `row-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    exercise_name: '',
    muscle_group: 'Generale',
    target_sets: '3',
    rep_range_min: '8',
    rep_range_max: '10',
    initial_load_kg: '',
    load_type: 'external_total',
    rest_seconds: '90',
    notes: '',
  };
}

export function WorkoutTemplateSheet({
  open,
  editingTemplate,
  existingTemplateExercises,
  exercisesById,
  onClose,
}: WorkoutTemplateSheetProps) {
  const { dataset, upsertWorkoutTemplate, showToast } = useApp();
  const knownExercises = dataset?.exercises ?? [];

  const [name, setName] = useState('');
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [estimatedMinutes, setEstimatedMinutes] = useState('50');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState<DraftExerciseRow[]>([createEmptyRow(0)]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingTemplate) {
      setName(editingTemplate.name);
      setWeekdays([...editingTemplate.weekdays]);
      setEstimatedMinutes(
        editingTemplate.estimated_minutes !== null ? String(editingTemplate.estimated_minutes) : '',
      );
      setNotes(editingTemplate.notes ?? '');
      const sorted = [...existingTemplateExercises].sort((a, b) => a.sort_order - b.sort_order);
      if (sorted.length > 0) {
        setRows(
          sorted.map((item, idx) => {
            const ex = exercisesById.get(item.exercise_id);
            return {
              key: item.id || `row-${idx}`,
              exercise_id: item.exercise_id,
              exercise_name: ex?.name ?? 'Esercizio',
              muscle_group: ex?.muscle_group ?? 'Generale',
              target_sets: String(item.target_sets),
              rep_range_min: String(item.rep_range_min),
              rep_range_max: String(item.rep_range_max),
              initial_load_kg: item.initial_load_kg !== null ? String(item.initial_load_kg) : '',
              load_type: item.load_type,
              rest_seconds: String(item.rest_seconds),
              notes: item.notes ?? '',
            };
          }),
        );
      } else {
        setRows([createEmptyRow(0)]);
      }
    } else {
      setName('');
      setWeekdays([]);
      setEstimatedMinutes('50');
      setNotes('');
      setRows([createEmptyRow(0)]);
    }
  }, [open, editingTemplate, existingTemplateExercises, exercisesById]);

  function toggleWeekday(wd: number) {
    setWeekdays((prev) => (prev.includes(wd) ? prev.filter((d) => d !== wd) : [...prev, wd].sort()));
  }

  function updateRow(key: string, patch: Partial<DraftExerciseRow>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  function moveRow(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= rows.length) return;
    setRows((prev) => {
      const copy = [...prev];
      const tmp = copy[index];
      copy[index] = copy[target];
      copy[target] = tmp;
      return copy;
    });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      showToast('Inserisci il nome della scheda.', 'error');
      return;
    }

    const validRows = rows.filter((r) => r.exercise_name.trim().length > 0);
    if (validRows.length === 0) {
      showToast('Aggiungi almeno un esercizio con nome.', 'error');
      return;
    }

    setSaving(true);
    try {
      const estMin = estimatedMinutes.trim() ? Number(estimatedMinutes) : null;
      await upsertWorkoutTemplate({
        id: editingTemplate?.id,
        name: name.trim(),
        weekdays,
        estimated_minutes: estMin && Number.isFinite(estMin) && estMin > 0 ? Math.round(estMin) : null,
        notes: notes.trim() || null,
        is_active: true,
        exercises: validRows.map((r, idx) => {
          const minRep = Math.max(1, Math.round(Number(r.rep_range_min) || 8));
          const maxRep = Math.max(minRep, Math.round(Number(r.rep_range_max) || minRep));
          const rawLoad = r.initial_load_kg.trim().replace(',', '.');
          const loadNum = rawLoad === '' ? null : Number(rawLoad);
          return {
            exercise_id: r.exercise_id,
            exercise_name: r.exercise_name.trim(),
            muscle_group: r.muscle_group.trim() || 'Generale',
            sort_order: idx,
            target_sets: Math.max(1, Math.min(30, Math.round(Number(r.target_sets) || 3))),
            rep_range_min: minRep,
            rep_range_max: maxRep,
            initial_load_kg:
              loadNum !== null && Number.isFinite(loadNum) && loadNum >= 0 ? loadNum : null,
            load_type: r.load_type,
            rest_seconds: Math.max(0, Math.min(1800, Math.round(Number(r.rest_seconds) || 90))),
            notes: r.notes.trim() || null,
          };
        }),
      });
      showToast(editingTemplate ? 'Scheda aggiornata.' : 'Scheda allenamento creata.');
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore nel salvataggio scheda.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={editingTemplate ? `Modifica scheda · ${editingTemplate.name}` : 'Nuova scheda allenamento'}
      subtitle="Definisci giorni indicativi, esercizi ordinabili, range ripetizioni, convenzione carico e recupero."
    >
      <form onSubmit={handleSubmit} className="stack-sm">
        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="wt-name">Nome scheda *</label>
            <input
              id="wt-name"
              className="input"
              placeholder="Es. Full body A"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="wt-min">Durata indicativa (min)</label>
            <input
              id="wt-min"
              className="input tnum"
              type="number"
              min="5"
              max="300"
              placeholder="50"
              value={estimatedMinutes}
              onChange={(e) => setEstimatedMinutes(e.target.value)}
            />
          </div>
        </div>

        <div className="field">
          <label>Giorni della settimana (facoltativi)</label>
          <div className="row-wrap" style={{ gap: 6 }}>
            {WEEKDAY_SHORT_IT.map((lbl, idx) => (
              <button
                key={lbl}
                type="button"
                className={`chip${weekdays.includes(idx) ? ' active' : ''}`}
                aria-pressed={weekdays.includes(idx)}
                onClick={() => toggleWeekday(idx)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label htmlFor="wt-notes">Note scheda</label>
          <input
            id="wt-notes"
            className="input"
            placeholder="Es. Riscaldamento 8 min + progressione doppia"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="row-between" style={{ marginTop: 4 }}>
          <strong style={{ fontSize: '0.9rem' }}>Esercizi ({rows.length})</strong>
          <button
            type="button"
            className="btn btn-soft btn-sm"
            onClick={() => setRows((prev) => [...prev, createEmptyRow(prev.length)])}
          >
            <Plus size={14} /> Aggiungi esercizio
          </button>
        </div>

        <datalist id="ritmo-known-exercises">
          {knownExercises.map((ex) => (
            <option key={ex.id} value={ex.name} />
          ))}
        </datalist>

        <div className="stack-sm">
          {rows.map((row, idx) => (
            <div
              key={row.key}
              className="card card-strong stack-xs"
              style={{ padding: '12px', borderRadius: 14 }}
            >
              <div className="row-between">
                <span className="badge badge-forest tnum">#{idx + 1}</span>
                <div className="row" style={{ gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-label={`Sposta su esercizio ${idx + 1}`}
                    disabled={idx === 0}
                    onClick={() => moveRow(idx, -1)}
                    style={{ minWidth: 34, padding: '0 6px' }}
                  >
                    <ArrowUp size={15} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-label={`Sposta giù esercizio ${idx + 1}`}
                    disabled={idx === rows.length - 1}
                    onClick={() => moveRow(idx, 1)}
                    style={{ minWidth: 34, padding: '0 6px' }}
                  >
                    <ArrowDown size={15} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-label={`Rimuovi esercizio ${idx + 1}`}
                    disabled={rows.length === 1}
                    onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
                    style={{ minWidth: 34, padding: '0 6px', color: 'var(--danger)' }}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>

              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor={`ex-name-${row.key}`}>Esercizio *</label>
                  <input
                    id={`ex-name-${row.key}`}
                    list="ritmo-known-exercises"
                    className="input"
                    placeholder="Es. Panca piana bilanciere"
                    value={row.exercise_name}
                    onChange={(e) => {
                      const val = e.target.value;
                      const match = knownExercises.find(
                        (ke) => ke.name.toLowerCase() === val.trim().toLowerCase(),
                      );
                      updateRow(row.key, {
                        exercise_name: val,
                        exercise_id: match?.id,
                        muscle_group: match?.muscle_group ?? row.muscle_group,
                        load_type: match?.load_type ?? row.load_type,
                      });
                    }}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor={`ex-load-type-${row.key}`}>Tipo carico</label>
                  <select
                    id={`ex-load-type-${row.key}`}
                    className="select"
                    value={row.load_type}
                    onChange={(e) =>
                      updateRow(row.key, { load_type: e.target.value as ExerciseLoadType })
                    }
                  >
                    {(Object.entries(LOAD_TYPE_LABELS_IT) as Array<[ExerciseLoadType, string]>).map(
                      ([k, lbl]) => (
                        <option key={k} value={k}>
                          {lbl}
                        </option>
                      ),
                    )}
                  </select>
                </div>
              </div>

              <div className="form-grid-3">
                <div className="field">
                  <label htmlFor={`ex-sets-${row.key}`}>Serie</label>
                  <input
                    id={`ex-sets-${row.key}`}
                    className="input tnum"
                    type="number"
                    min="1"
                    max="30"
                    value={row.target_sets}
                    onChange={(e) => updateRow(row.key, { target_sets: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`ex-rmin-${row.key}`}>Rep min</label>
                  <input
                    id={`ex-rmin-${row.key}`}
                    className="input tnum"
                    type="number"
                    min="1"
                    value={row.rep_range_min}
                    onChange={(e) => updateRow(row.key, { rep_range_min: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`ex-rmax-${row.key}`}>Rep max</label>
                  <input
                    id={`ex-rmax-${row.key}`}
                    className="input tnum"
                    type="number"
                    min="1"
                    value={row.rep_range_max}
                    onChange={(e) => updateRow(row.key, { rep_range_max: e.target.value })}
                  />
                </div>
              </div>

              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor={`ex-kg-${row.key}`}>
                    {row.load_type === 'dumbbell_per_hand'
                      ? 'Kg iniziali (per mano)'
                      : row.load_type === 'bodyweight'
                        ? 'Zavorra kg (vuoto = solo corpo)'
                        : 'Kg iniziali (vuoto = da inserire)'}
                  </label>
                  <input
                    id={`ex-kg-${row.key}`}
                    className="input tnum"
                    type="number"
                    step="0.5"
                    min="0"
                    placeholder="Es. 40"
                    value={row.initial_load_kg}
                    onChange={(e) => updateRow(row.key, { initial_load_kg: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`ex-rest-${row.key}`}>Recupero (sec)</label>
                  <input
                    id={`ex-rest-${row.key}`}
                    className="input tnum"
                    type="number"
                    step="15"
                    min="0"
                    max="1800"
                    value={row.rest_seconds}
                    onChange={(e) => updateRow(row.key, { rest_seconds: e.target.value })}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Annulla
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Salvataggio...' : editingTemplate ? 'Salva modifiche' : 'Crea scheda'}
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}
