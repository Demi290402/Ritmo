import { useEffect, useState, type FormEvent } from 'react';
import { BottomSheet } from '../../components/BottomSheet';
import { useApp } from '../../app/AppContext';
import { DAY_BUCKET_LABELS_IT } from '../../domain/day';
import type { DayActivity, DayTimeBucket } from '../../domain/types';

interface DayActivitySheetProps {
  open: boolean;
  editing: DayActivity | null;
  selectedDate: string;
  categories: string[];
  possibleParents: DayActivity[];
  onClose: () => void;
}

export function DayActivitySheet({
  open,
  editing,
  selectedDate,
  categories,
  possibleParents,
  onClose,
}: DayActivitySheetProps) {
  const { upsertDayActivity, showToast } = useApp();

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(categories[0] || 'Personale');
  const [activityDate, setActivityDate] = useState<string>(selectedDate);
  const [timeBucket, setTimeBucket] = useState<DayTimeBucket>('morning');
  const [startTime, setStartTime] = useState('');
  const [durationMin, setDurationMin] = useState('');
  const [isFixed, setIsFixed] = useState(false);
  const [parentActivityId, setParentActivityId] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setTitle(editing.title);
      setCategory(editing.category);
      setActivityDate(editing.activity_date ?? selectedDate);
      setTimeBucket(editing.time_bucket);
      setStartTime(editing.start_time ?? '');
      setDurationMin(editing.duration_minutes !== null ? String(editing.duration_minutes) : '');
      setIsFixed(editing.is_fixed);
      setParentActivityId(editing.parent_activity_id ?? '');
      setNotes(editing.notes ?? '');
    } else {
      setTitle('');
      setCategory(categories[0] || 'Personale');
      setActivityDate(selectedDate);
      setTimeBucket('morning');
      setStartTime('');
      setDurationMin('30');
      setIsFixed(false);
      setParentActivityId('');
      setNotes('');
    }
  }, [open, editing, selectedDate, categories]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      showToast('Inserisci il titolo dell’attività.', 'error');
      return;
    }
    const dur = durationMin.trim() ? Math.round(Number(durationMin)) : null;
    if (dur !== null && (!Number.isFinite(dur) || dur <= 0 || dur > 1440)) {
      showToast('Inserisci una durata valida tra 1 e 1440 minuti.', 'error');
      return;
    }

    setSaving(true);
    try {
      await upsertDayActivity({
        id: editing?.id,
        activity_date: timeBucket === 'inbox' && !activityDate ? null : activityDate || selectedDate,
        title: title.trim(),
        category,
        time_bucket: timeBucket,
        start_time: timeBucket === 'inbox' ? null : startTime.trim() || null,
        duration_minutes: dur,
        is_fixed: isFixed,
        parent_activity_id: timeBucket === 'inbox' ? null : parentActivityId || null,
        is_priority: editing?.is_priority ?? false,
        priority_rank: editing?.priority_rank ?? null,
        status: editing?.status ?? 'todo',
        notes: notes.trim() || null,
      });
      showToast(editing ? 'Attività aggiornata.' : 'Attività aggiunta alla giornata.');
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore salvataggio attività.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={editing ? 'Modifica attività' : 'Nuova attività / blocco'}
      subtitle="Puoi collegare un sottoblocco (es. Pranzo) a un blocco genitore (es. Ufficio 09–18) senza raddoppiare il tempo occupato."
    >
      <form onSubmit={handleSubmit} className="stack-sm">
        <div className="field">
          <label htmlFor="da-title">Titolo *</label>
          <input
            id="da-title"
            className="input"
            placeholder="Es. Ufficio / Preparare schiscetta / Studio"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="da-cat">Categoria</label>
            <select
              id="da-cat"
              className="select"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="da-bucket">Fascia</label>
            <select
              id="da-bucket"
              className="select"
              value={timeBucket}
              onChange={(e) => setTimeBucket(e.target.value as DayTimeBucket)}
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
        </div>

        <div className="form-grid-3">
          <div className="field">
            <label htmlFor="da-date">Data</label>
            <input
              id="da-date"
              className="input tnum"
              type="date"
              value={activityDate}
              onChange={(e) => setActivityDate(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="da-start">Orario (opz.)</label>
            <input
              id="da-start"
              className="input tnum"
              type="time"
              disabled={timeBucket === 'inbox'}
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="da-dur">Durata (min)</label>
            <input
              id="da-dur"
              className="input tnum"
              type="number"
              min="1"
              max="1440"
              placeholder="Es. 45"
              value={durationMin}
              onChange={(e) => setDurationMin(e.target.value)}
            />
          </div>
        </div>

        {timeBucket !== 'inbox' && possibleParents.length > 0 && (
          <div className="field">
            <label htmlFor="da-parent">Sottoblocco interno a (facoltativo)</label>
            <select
              id="da-parent"
              className="select"
              value={parentActivityId}
              onChange={(e) => setParentActivityId(e.target.value)}
            >
              <option value="">Nessun blocco contenitore (attività indipendente)</option>
              {possibleParents
                .filter((p) => p.id !== editing?.id)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} {p.start_time ? `(${p.start_time})` : ''}
                  </option>
                ))}
            </select>
          </div>
        )}

        <label className="row" style={{ cursor: 'pointer', fontSize: '0.86rem' }}>
          <input
            type="checkbox"
            checked={isFixed}
            onChange={(e) => setIsFixed(e.target.checked)}
          />
          <span>Impegno a orario fisso (non spostabile automaticamente)</span>
        </label>

        <div className="field">
          <label htmlFor="da-notes">Note facoltative</label>
          <input
            id="da-notes"
            className="input"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Annulla
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Salvataggio...' : editing ? 'Salva modifiche' : 'Aggiungi'}
          </button>
        </div>
      </form>
    </BottomSheet>
  );
}
