import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Copy,
  FileText,
  HelpCircle,
  Link2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { BottomSheet } from '../../components/BottomSheet';
import { LOAD_TYPE_LABELS_IT, WEEKDAY_SHORT_IT } from '../../domain/workouts';
import type { ExerciseLoadType } from '../../domain/types';
import { parseGenericDocument } from '../../import/documentParser';
import { serializeWorkbookForAi } from '../../domain/mealAlternatives';
import { readXlsxBuffer } from '../../import/xlsxReader';
import {
  normalizeWorkoutPreviewFromAi,
  parseHevyRoutineFromHtmlOrJson,
  parseWorkoutTextDeterministic,
  reconcileWorkoutRoutines,
  type ImportedWorkoutExerciseDraft,
  type ImportedWorkoutRoutineDraft,
  type WorkoutImportPreview,
} from '../../import/workoutImporter';

interface WorkoutImportSheetProps {
  open: boolean;
  onClose: () => void;
  onImported?: (savedCount: number) => void;
}

type ImportSourceTab = 'photos' | 'link' | 'file_text';

const LOAD_TYPES: ExerciseLoadType[] = [
  'external_total',
  'dumbbell_per_hand',
  'machine',
  'bodyweight',
  'assisted',
];

async function sha256HexFromBuffer(buffer: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function WorkoutImportSheet({ open, onClose, onImported }: WorkoutImportSheetProps) {
  const {
    archiveDocument,
    requestAiWorkoutExtraction,
    upsertWorkoutTemplate,
    showToast,
  } = useApp();

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);

  const [sourceTab, setSourceTab] = useState<ImportSourceTab>('photos');
  const [selectedPhotos, setSelectedPhotos] = useState<File[]>([]);
  const [routineUrl, setRoutineUrl] = useState('');
  const [pastedText, setPastedText] = useState('');
  const [fileSourceName, setFileSourceName] = useState<string | null>(null);

  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<WorkoutImportPreview | null>(null);

  function resetAll() {
    setSelectedPhotos([]);
    setRoutineUrl('');
    setPastedText('');
    setFileSourceName(null);
    setNotice(null);
    setPreview(null);
    if (photoInputRef.current) photoInputRef.current.value = '';
    if (docInputRef.current) docInputRef.current.value = '';
  }

  function handleClose() {
    if (saving || analyzing) return;
    resetAll();
    onClose();
  }

  function handleAddPhotos(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList).slice(0, 10);
    setSelectedPhotos((prev) => [...prev, ...incoming].slice(0, 10));
    setNotice(null);
  }

  async function handleAnalyzePhotos() {
    if (selectedPhotos.length === 0 || analyzing) return;
    setAnalyzing(true);
    setNotice(null);
    try {
      const archivedIds: string[] = [];
      for (const file of selectedPhotos) {
        const buf = await file.arrayBuffer();
        const sha = await sha256HexFromBuffer(buf);
        const doc = await archiveDocument({
          file_name: file.name,
          mime_type: file.type || 'image/jpeg',
          size_bytes: file.size,
          sha256_hex: sha,
          status: 'to_verify',
          destination: 'workout_sheet',
          parser_version: 'ritmo-ai-workout-v2',
          metadata_json: { workout_import_batch_size: selectedPhotos.length },
          file_blob: file,
        });
        archivedIds.push(doc.id);
      }

      const res = await requestAiWorkoutExtraction({
        documentIds: archivedIds,
        sourceLabel: selectedPhotos.map((f) => f.name).join(', '),
      });

      if (res.extraction) {
        const normalized = normalizeWorkoutPreviewFromAi(res.extraction, {
          source_kind: 'images_ai',
          source_label: `${selectedPhotos.length} immagin${selectedPhotos.length === 1 ? 'e' : 'i'}`,
          model_used: res.model_used ?? null,
          cached: res.cached,
        });
        setPreview(normalized);
        showToast(
          `Rilevate ${normalized.routines.length} schede da ${selectedPhotos.length} file. Rivedi e conferma.`,
        );
        return;
      }

      setNotice(
        res.error ??
          'AI Vision non attiva su questo server: le foto sono state archiviate privatamente. Puoi compilare la scheda qui sotto nell’anteprima modificabile.',
      );
      setPreview({
        source_kind: 'images_ai',
        source_label: `${selectedPhotos.length} foto archiviate`,
        powered_by: 'deterministic',
        model_used: null,
        routines: [
          {
            id: `manual-r-${Date.now()}`,
            name: 'Scheda da foto',
            weekdays: [],
            estimated_minutes: 60,
            notes: `Foto archiviate: ${selectedPhotos.map((f) => f.name).join(', ')}`,
            included: true,
            exercises: [
              {
                id: `manual-ex-${Date.now()}`,
                exercise_name: '',
                muscle_group: 'Generale',
                target_sets: 3,
                rep_range_min: 8,
                rep_range_max: 12,
                initial_load_kg: null,
                load_type: 'external_total',
                rest_seconds: 90,
                notes: null,
                source_image_index: 0,
                source_label: selectedPhotos[0]?.name ?? 'Foto 1',
                needs_clarification: false,
                clarification_question: null,
                dedup_status: 'unique',
                dedup_note: null,
                included: true,
              },
            ],
          },
        ],
        warnings: [],
      });
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Errore analisi foto scheda.');
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleAnalyzeLink() {
    const trimmed = routineUrl.trim();
    if (!trimmed || analyzing) return;
    setAnalyzing(true);
    setNotice(null);
    try {
      // Se l'utente ha incollato per comodità direttamente un JSON/HTML Hevy, leggilo localmente!
      if (trimmed.startsWith('{') || trimmed.includes('__NEXT_DATA__')) {
        const localHevy = parseHevyRoutineFromHtmlOrJson(trimmed, 'Hevy (incollato)');
        if (localHevy) {
          setPreview(localHevy);
          showToast('Routine Hevy letta con successo.');
          return;
        }
      }

      const res = await requestAiWorkoutExtraction({
        sourceUrl: trimmed,
        sourceLabel: trimmed,
      });

      if (res.extraction) {
        const isHevy = res.powered_by === 'deterministic_hevy';
        const normalized = normalizeWorkoutPreviewFromAi(res.extraction, {
          source_kind: isHevy ? 'hevy_link' : 'web_link',
          source_label: trimmed,
          model_used: res.model_used ?? null,
          cached: res.cached,
        });
        setPreview({
          ...normalized,
          powered_by: isHevy ? 'deterministic' : 'gemini_ai',
        });
        showToast(
          isHevy
            ? 'Routine Hevy importata in anteprima modificabile!'
            : 'Routine letta dal link in anteprima modificabile.',
        );
        return;
      }

      if (res.extracted_text) {
        const det = parseWorkoutTextDeterministic(res.extracted_text, trimmed);
        setNotice(res.error ?? null);
        setPreview(det);
        return;
      }

      setNotice(
        res.error ??
          'Impossibile leggere automaticamente questo link. Verifica che sia pubblico (es. https://hevy.com/routine/...) oppure incolla gli esercizi nel tab File o Testo.',
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Errore importazione link routine.');
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleWorkoutDocFile(file: File | null) {
    if (!file) return;
    setAnalyzing(true);
    setNotice(null);
    try {
      const buf = await file.arrayBuffer();
      let extracted = '';
      if (file.name.toLowerCase().endsWith('.xlsx')) {
        const wb = await readXlsxBuffer(buf);
        extracted = serializeWorkbookForAi(wb);
      } else {
        const parsed = await parseGenericDocument(buf, file.name, file.type);
        extracted = parsed.text_excerpt ?? '';
      }
      setFileSourceName(file.name);
      setPastedText(extracted);
      if (extracted.trim()) {
        const det = parseWorkoutTextDeterministic(extracted, file.name);
        if (det.routines.length > 0) {
          setPreview(det);
          showToast(`Estratte ${det.routines.length} schede da ${file.name}.`);
        } else {
          setNotice(
            'Testo caricato dal file. Premi «Analizza con AI» se la struttura non è lineare (es. tabelle complesse o note libere).',
          );
        }
      } else {
        setNotice(
          'Questo file sembra una scansione/immagine senza testo estraibile: caricalo dal tab «Foto / Screenshot» per l’analisi visiva AI.',
        );
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Errore lettura file scheda.');
    } finally {
      setAnalyzing(false);
    }
  }

  function handleParseTextLocal() {
    const text = pastedText.trim();
    if (!text) return;
    setNotice(null);
    // Supporta anche JSON Hevy incollato
    if (text.startsWith('{') || text.includes('__NEXT_DATA__')) {
      const hevy = parseHevyRoutineFromHtmlOrJson(text, fileSourceName ?? 'Hevy');
      if (hevy) {
        setPreview(hevy);
        return;
      }
    }
    const det = parseWorkoutTextDeterministic(text, fileSourceName ?? 'Testo incollato');
    if (det.routines.length === 0) {
      setNotice(det.warnings[0] ?? 'Nessun esercizio rilevato nel formato standard.');
      setPreview({
        ...det,
        routines: [
          {
            id: `manual-t-${Date.now()}`,
            name: fileSourceName ? fileSourceName.replace(/\.\w+$/, '') : 'Nuova scheda',
            weekdays: [],
            estimated_minutes: 60,
            notes: null,
            included: true,
            exercises: [],
          },
        ],
      });
    } else {
      setPreview(det);
    }
  }

  async function handleAnalyzeTextWithAi() {
    const text = pastedText.trim();
    if (!text || analyzing) return;
    setAnalyzing(true);
    setNotice(null);
    try {
      const res = await requestAiWorkoutExtraction({
        rawTextPayload: text,
        sourceLabel: fileSourceName ?? 'Testo scheda',
      });
      if (res.extraction) {
        const normalized = normalizeWorkoutPreviewFromAi(res.extraction, {
          source_kind: 'file_ai',
          source_label: fileSourceName ?? 'Testo scheda',
          model_used: res.model_used ?? null,
          cached: res.cached,
        });
        setPreview(normalized);
        showToast(`AI: rilevate ${normalized.routines.length} schede pronte per la revisione.`);
        return;
      }
      setNotice(
        res.error ?? 'AI backend non attiva: applicato il parser locale deterministico.',
      );
      handleParseTextLocal();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Errore analisi AI.');
      handleParseTextLocal();
    } finally {
      setAnalyzing(false);
    }
  }

  // Editor helpers sull'anteprima multi-routine
  function updateRoutine(
    routineId: string,
    updater: (r: ImportedWorkoutRoutineDraft) => ImportedWorkoutRoutineDraft,
  ) {
    setPreview((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        routines: prev.routines.map((r) => (r.id === routineId ? updater(r) : r)),
      };
    });
  }

  function updateExercise(
    routineId: string,
    exId: string,
    patch: Partial<ImportedWorkoutExerciseDraft>,
  ) {
    updateRoutine(routineId, (r) => ({
      ...r,
      exercises: r.exercises.map((ex) => (ex.id === exId ? { ...ex, ...patch } : ex)),
    }));
  }

  function addExerciseToRoutine(routineId: string) {
    const newEx: ImportedWorkoutExerciseDraft = {
      id: `add-ex-${Date.now()}`,
      exercise_name: 'Nuovo esercizio',
      muscle_group: 'Generale',
      target_sets: 3,
      rep_range_min: 8,
      rep_range_max: 12,
      initial_load_kg: null,
      load_type: 'external_total',
      rest_seconds: 90,
      notes: null,
      source_image_index: null,
      source_label: 'Aggiunto manualmente',
      needs_clarification: false,
      clarification_question: null,
      dedup_status: 'unique',
      dedup_note: null,
      included: true,
    };
    updateRoutine(routineId, (r) => ({ ...r, exercises: [...r.exercises, newEx] }));
  }

  function removeExerciseFromRoutine(routineId: string, exId: string) {
    updateRoutine(routineId, (r) => ({
      ...r,
      exercises: r.exercises.filter((ex) => ex.id !== exId),
    }));
  }

  function addEmptyRoutine() {
    setPreview((prev) => {
      if (!prev) return prev;
      const next: ImportedWorkoutRoutineDraft = {
        id: `add-r-${Date.now()}`,
        name: `Scheda ${String.fromCharCode(65 + prev.routines.length)}`,
        weekdays: [],
        estimated_minutes: 60,
        notes: null,
        exercises: [],
        included: true,
      };
      return { ...prev, routines: [...prev.routines, next] };
    });
  }

  function toggleRoutineWeekday(routineId: string, wd: number) {
    updateRoutine(routineId, (r) => ({
      ...r,
      weekdays: r.weekdays.includes(wd)
        ? r.weekdays.filter((d) => d !== wd)
        : [...r.weekdays, wd].sort(),
    }));
  }

  function handleReRunDedup() {
    setPreview((prev) =>
      prev ? { ...prev, routines: reconcileWorkoutRoutines(prev.routines) } : prev,
    );
    showToast('Controllo sovrapposizioni tra schermate e routine aggiornato.');
  }

  async function handleConfirmImport() {
    if (!preview || saving) return;
    const validRoutines = preview.routines
      .filter((r) => r.included && r.name.trim().length > 0)
      .map((r) => ({
        ...r,
        includedExercises: r.exercises.filter(
          (ex) => ex.included && ex.exercise_name.trim().length > 0,
        ),
      }))
      .filter((r) => r.includedExercises.length > 0);

    if (validRoutines.length === 0) {
      showToast('Includi almeno una scheda con un esercizio valido prima di salvare.', 'error');
      return;
    }

    setSaving(true);
    try {
      for (const r of validRoutines) {
        await upsertWorkoutTemplate({
          name: r.name.trim(),
          weekdays: r.weekdays,
          estimated_minutes: r.estimated_minutes,
          notes: r.notes,
          is_active: true,
          exercises: r.includedExercises.map((ex, idx) => ({
            exercise_name: ex.exercise_name.trim(),
            muscle_group: ex.muscle_group.trim() || 'Generale',
            target_sets: Math.max(1, Math.round(ex.target_sets)),
            rep_range_min: Math.max(1, Math.round(ex.rep_range_min)),
            rep_range_max: Math.max(
              Math.round(ex.rep_range_min),
              Math.round(ex.rep_range_max),
            ),
            initial_load_kg: ex.initial_load_kg,
            load_type: ex.load_type,
            rest_seconds: Math.max(0, Math.round(ex.rest_seconds)),
            notes: ex.notes,
            sort_order: idx,
          })),
        });
      }

      showToast(
        `${validRoutines.length} sched${validRoutines.length === 1 ? 'a salvata' : 'e salvate'} in Allenamento! Puoi modificarle in qualsiasi momento.`,
      );
      const count = validRoutines.length;
      resetAll();
      onImported?.(count);
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Errore salvataggio schede.', 'error');
    } finally {
      setSaving(false);
    }
  }

  // Conteggi anteprima
  const previewStats = preview
    ? (() => {
        const includedRoutines = preview.routines.filter((r) => r.included);
        const allExs = includedRoutines.flatMap((r) => r.exercises);
        const includedExs = allExs.filter((e) => e.included && e.exercise_name.trim());
        const clarifs = includedExs.filter((e) => e.needs_clarification);
        const dupExcluded = allExs.filter(
          (e) => e.dedup_status === 'duplicate_same_routine_screenshot' && !e.included,
        );
        const sharedKept = includedExs.filter((e) => e.dedup_status === 'shared_across_routines');
        return {
          routinesCount: includedRoutines.length,
          exercisesCount: includedExs.length,
          clarificationsCount: clarifs.length,
          dupExcludedCount: dupExcluded.length,
          sharedKeptCount: sharedKept.length,
        };
      })()
    : null;

  return (
    <BottomSheet
      open={open}
      onClose={handleClose}
      title="Importa scheda allenamento (Foto, Link Hevy, File)"
    >
      <div className="stack-md">
        {!preview ? (
          <>
            <p className="muted" style={{ fontSize: '0.84rem' }}>
              Carica foto di schede cartacee con disegni e scritte a mano, più screenshot della stessa
              o di diverse routine, un link pubblico <strong>Hevy</strong> oppure un file/testo.
              Vedrai sempre un’anteprima <strong>modificabile</strong> prima del salvataggio.
            </p>

            {/* 3 Tab sorgente */}
            <div className="tabs-bar" role="tablist" aria-label="Sorgente importazione scheda">
              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === 'photos'}
                className={`tab-btn${sourceTab === 'photos' ? ' active' : ''}`}
                onClick={() => {
                  setSourceTab('photos');
                  setNotice(null);
                }}
              >
                <Camera size={14} /> Foto / Screen
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === 'link'}
                className={`tab-btn${sourceTab === 'link' ? ' active' : ''}`}
                onClick={() => {
                  setSourceTab('link');
                  setNotice(null);
                }}
              >
                <Link2 size={14} /> Link (Hevy)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sourceTab === 'file_text'}
                className={`tab-btn${sourceTab === 'file_text' ? ' active' : ''}`}
                onClick={() => {
                  setSourceTab('file_text');
                  setNotice(null);
                }}
              >
                <FileText size={14} /> File / Testo
              </button>
            </div>

            {notice && (
              <div className="callout callout-amber stack-xs" style={{ fontSize: '0.83rem' }}>
                <div>{notice}</div>
                {sourceTab === 'link' && (
                  <div className="row-wrap" style={{ gap: 6, marginTop: 4 }}>
                    <button
                      type="button"
                      className="btn btn-soft btn-sm"
                      onClick={() => {
                        setSourceTab('photos');
                        setNotice(null);
                      }}
                    >
                      <Camera size={14} /> Carica screenshot Hevy
                    </button>
                    <button
                      type="button"
                      className="btn btn-soft btn-sm"
                      onClick={() => {
                        setSourceTab('file_text');
                        setNotice(null);
                      }}
                    >
                      <FileText size={14} /> Incolla testo da Hevy
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* TAB 1: FOTO PT / DISEGNI / MULTI-SCREENSHOT */}
            {sourceTab === 'photos' && (
              <div className="card stack-sm">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  multiple
                  className="sr-only"
                  id="workout-photos-input"
                  onChange={(e) => handleAddPhotos(e.target.files)}
                />
                <div className="row-wrap">
                  <label
                    htmlFor="workout-photos-input"
                    className="btn btn-soft"
                    style={{ cursor: 'pointer' }}
                  >
                    <Upload size={16} /> Scegli foto o screenshot (fino a 10)
                  </label>
                </div>

                <div className="callout" style={{ fontSize: '0.8rem' }}>
                  <strong>Riconoscimento intelligente:</strong> legge schede cartacee con disegni e
                  note scritte a mano (segnalando i dubbi da chiarire), riconosce esercizi ripetuti per
                  sovrapposizione tra due screenshot della stessa routine e mantiene invece gli esercizi
                  presenti in due routine distinte.
                </div>

                {selectedPhotos.length > 0 && (
                  <div className="stack-xs">
                    <strong style={{ fontSize: '0.84rem' }}>
                      File selezionati ({selectedPhotos.length}/10):
                    </strong>
                    {selectedPhotos.map((file, idx) => (
                      <div
                        key={`${file.name}-${idx}`}
                        className="row-between"
                        style={{
                          padding: '6px 10px',
                          borderRadius: 10,
                          background: 'var(--bg)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <span style={{ fontSize: '0.82rem', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {idx + 1}. {file.name}
                        </span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          aria-label={`Rimuovi ${file.name}`}
                          style={{ minWidth: 28, padding: '0 4px', color: 'var(--danger)' }}
                          onClick={() =>
                            setSelectedPhotos((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={selectedPhotos.length === 0 || analyzing}
                  onClick={() => void handleAnalyzePhotos()}
                >
                  <Sparkles size={16} />
                  <span>
                    {analyzing
                      ? 'Analisi visiva in corso...'
                      : `Analizza ${selectedPhotos.length || ''} file e genera anteprima`}
                  </span>
                </button>
              </div>
            )}

            {/* TAB 2: LINK PUBBLICO (HEVY / WEB) */}
            {sourceTab === 'link' && (
              <div className="card stack-sm">
                <div className="field">
                  <label htmlFor="workout-link-input">Link pubblico routine (es. Hevy)</label>
                  <input
                    id="workout-link-input"
                    className="input"
                    type="url"
                    placeholder="https://hevy.com/routine/yEDlCX4YuCA"
                    value={routineUrl}
                    onChange={(e) => setRoutineUrl(e.target.value)}
                  />
                </div>
                <p className="muted" style={{ fontSize: '0.8rem' }}>
                  I link pubblici <strong>Hevy</strong> (<code>hevy.com/routine/...</code>) vengono
                  letti con parser strutturato server-side anche senza AI; altri link pubblici vengono
                  analizzati con AI se attiva.
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!routineUrl.trim() || analyzing}
                  onClick={() => void handleAnalyzeLink()}
                >
                  <Link2 size={16} />
                  <span>{analyzing ? 'Lettura link...' : 'Importa routine dal link'}</span>
                </button>
              </div>
            )}

            {/* TAB 3: FILE (PDF/XLSX/DOCX/TXT) O TESTO */}
            {sourceTab === 'file_text' && (
              <div className="card stack-sm">
                <input
                  ref={docInputRef}
                  type="file"
                  accept=".xlsx,.pdf,.docx,.csv,.txt,.md,.json"
                  className="sr-only"
                  id="workout-doc-input"
                  onChange={(e) => void handleWorkoutDocFile(e.target.files?.[0] ?? null)}
                />
                <div className="row-wrap">
                  <label
                    htmlFor="workout-doc-input"
                    className="btn btn-soft btn-sm"
                    style={{ cursor: 'pointer' }}
                  >
                    <Upload size={15} /> Carica file (PDF, XLSX, DOCX, TXT)
                  </label>
                  {fileSourceName && <span className="badge badge-forest">{fileSourceName}</span>}
                </div>

                <div className="field">
                  <label htmlFor="workout-raw-text">
                    Testo scheda (puoi incollare una o più routine)
                  </label>
                  <textarea
                    id="workout-raw-text"
                    className="textarea"
                    rows={7}
                    placeholder={
                      'Scheda A - Push\nPanca piana bilanciere 4x8 60kg rec 120s\nSpinte manubri inclinata 3x10-12 18kg rec 90s\n\nScheda B - Pull\nLat machine 4x10 50kg rec 90s\nPanca piana bilanciere 3x6 65kg rec 120s'
                    }
                    value={pastedText}
                    onChange={(e) => setPastedText(e.target.value)}
                  />
                </div>

                <div className="row-wrap" style={{ justifyContent: 'flex-end', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-soft"
                    disabled={!pastedText.trim() || analyzing}
                    onClick={handleParseTextLocal}
                  >
                    Anteprima rapida (locale)
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!pastedText.trim() || analyzing}
                    onClick={() => void handleAnalyzeTextWithAi()}
                  >
                    <Sparkles size={16} />
                    <span>{analyzing ? 'Analisi AI...' : 'Analizza con AI'}</span>
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          /* ================================================================
             ANTEPRIMA MODIFICABILE MULTI-ROUTINE + CHIARIMENTI + DEDUPLICAZIONE
             ================================================================ */
          <div className="stack-md">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div className="row-wrap" style={{ gap: 6 }}>
                <span className={`badge ${preview.powered_by === 'gemini_ai' ? 'badge-forest' : ''}`}>
                  <Sparkles size={13} />{' '}
                  {preview.source_kind === 'hevy_link'
                    ? 'Link Hevy'
                    : preview.powered_by === 'gemini_ai'
                      ? `Estratto con AI (${preview.model_used ?? 'Gemini'})`
                      : 'Anteprima locale modificabile'}
                </span>
                {previewStats && (
                  <span className="badge badge-forest tnum">
                    {previewStats.routinesCount} sched{previewStats.routinesCount === 1 ? 'a' : 'e'} ·{' '}
                    {previewStats.exercisesCount} esercizi
                  </span>
                )}
                {previewStats && previewStats.dupExcludedCount > 0 && (
                  <span className="badge badge-amber">
                    <Copy size={12} /> {previewStats.dupExcludedCount} duplicat
                    {previewStats.dupExcludedCount === 1 ? 'o' : 'i'} da screen esclus
                    {previewStats.dupExcludedCount === 1 ? 'o' : 'i'}
                  </span>
                )}
                {previewStats && previewStats.sharedKeptCount > 0 && (
                  <span className="badge badge-forest">
                    {previewStats.sharedKeptCount} condivisi su più routine mantenuti
                  </span>
                )}
              </div>

              <div className="row" style={{ gap: 6 }}>
                <button type="button" className="btn btn-soft btn-sm" onClick={handleReRunDedup}>
                  Ricontrolla duplicati
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setPreview(null);
                    setNotice(null);
                  }}
                >
                  Indietro
                </button>
              </div>
            </div>

            {notice && (
              <div className="callout callout-amber" style={{ fontSize: '0.82rem' }}>
                {notice}
              </div>
            )}

            {previewStats && previewStats.clarificationsCount > 0 && (
              <div className="callout callout-amber stack-xs">
                <div className="row" style={{ gap: 6 }}>
                  <HelpCircle size={16} />
                  <strong>
                    {previewStats.clarificationsCount} eserciz
                    {previewStats.clarificationsCount === 1 ? 'io da chiarire' : 'i da chiarire'}
                  </strong>
                </div>
                <p style={{ fontSize: '0.8rem' }}>
                  Alcune scritte a mano, ripetizioni o carichi sono poco certi: controlla le righe
                  evidenziate in ambra e premi «Chiarito» dopo la verifica.
                </p>
              </div>
            )}

            {/* Schede estratte */}
            {preview.routines.map((routine) => (
              <div
                key={routine.id}
                className="card card-strong stack-sm"
                style={{ opacity: routine.included ? 1 : 0.55 }}
              >
                <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <label className="row" style={{ gap: 8, flex: '1 1 200px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={routine.included}
                      onChange={(e) =>
                        updateRoutine(routine.id, (r) => ({ ...r, included: e.target.checked }))
                      }
                    />
                    <input
                      className="input"
                      style={{ fontWeight: 700, minHeight: 36 }}
                      value={routine.name}
                      aria-label="Nome scheda"
                      onChange={(e) =>
                        updateRoutine(routine.id, (r) => ({ ...r, name: e.target.value }))
                      }
                    />
                  </label>
                  <div className="row" style={{ gap: 6 }}>
                    <input
                      className="input tnum"
                      type="number"
                      min={10}
                      max={240}
                      style={{ width: 82, minHeight: 36 }}
                      placeholder="min"
                      aria-label="Durata stimata minuti"
                      value={routine.estimated_minutes ?? ''}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        updateRoutine(routine.id, (r) => ({
                          ...r,
                          estimated_minutes:
                            e.target.value.trim() === '' || !Number.isFinite(n) ? null : n,
                        }));
                      }}
                    />
                    <span className="muted" style={{ fontSize: '0.76rem' }}>
                      min
                    </span>
                  </div>
                </div>

                {/* Giorni settimana opzionali */}
                <div className="row-wrap" style={{ gap: 4 }}>
                  {WEEKDAY_SHORT_IT.map((wdLabel, wdIdx) => {
                    const active = routine.weekdays.includes(wdIdx);
                    return (
                      <button
                        key={wdLabel}
                        type="button"
                        className={`chip${active ? ' active' : ''}`}
                        style={{ minHeight: 28, padding: '2px 8px', fontSize: '0.74rem' }}
                        onClick={() => toggleRoutineWeekday(routine.id, wdIdx)}
                      >
                        {wdLabel}
                      </button>
                    );
                  })}
                </div>

                {/* Esercizi della scheda */}
                <div className="stack-xs">
                  {routine.exercises.map((ex) => (
                    <div
                      key={ex.id}
                      className="card stack-xs"
                      style={{
                        padding: 10,
                        opacity: ex.included ? 1 : 0.6,
                        borderColor: ex.needs_clarification
                          ? 'var(--amber)'
                          : ex.dedup_status === 'duplicate_same_routine_screenshot'
                            ? 'var(--amber)'
                            : undefined,
                      }}
                    >
                      <div className="row-between" style={{ gap: 6, flexWrap: 'wrap' }}>
                        <div className="row-wrap" style={{ gap: 6 }}>
                          <input
                            type="checkbox"
                            checked={ex.included}
                            aria-label={`Includi ${ex.exercise_name}`}
                            onChange={(e) =>
                              updateExercise(routine.id, ex.id, { included: e.target.checked })
                            }
                          />
                          {ex.source_image_index !== null && (
                            <span className="badge">Screen {ex.source_image_index + 1}</span>
                          )}
                          {ex.dedup_status === 'duplicate_same_routine_screenshot' && (
                            <span className="badge badge-amber">
                              <AlertTriangle size={12} /> Probabile duplicato da sovrapposizione
                            </span>
                          )}
                          {ex.dedup_status === 'shared_across_routines' && (
                            <span className="badge badge-forest">
                              Presente in più routine — mantenuto
                            </span>
                          )}
                          {ex.needs_clarification && (
                            <span className="badge badge-amber">Da chiarire</span>
                          )}
                        </div>

                        <div className="row" style={{ gap: 4 }}>
                          {ex.needs_clarification && (
                            <button
                              type="button"
                              className="btn btn-soft btn-sm"
                              style={{ minHeight: 28, fontSize: '0.74rem', padding: '0 8px' }}
                              onClick={() =>
                                updateExercise(routine.id, ex.id, {
                                  needs_clarification: false,
                                  clarification_question: null,
                                })
                              }
                            >
                              <CheckCircle2 size={13} /> Chiarito
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            aria-label="Rimuovi esercizio"
                            style={{ minWidth: 28, padding: '0 4px', color: 'var(--danger)' }}
                            onClick={() => removeExerciseFromRoutine(routine.id, ex.id)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>

                      {ex.dedup_note && (
                        <p className="muted" style={{ fontSize: '0.76rem' }}>
                          {ex.dedup_note}
                        </p>
                      )}
                      {ex.needs_clarification && ex.clarification_question && (
                        <p style={{ fontSize: '0.78rem', color: 'var(--amber-ink, var(--text))' }}>
                          <strong>Chiarimento:</strong> {ex.clarification_question}
                        </p>
                      )}

                      <div className="form-grid-2" style={{ gap: 6 }}>
                        <input
                          className="input"
                          style={{ minHeight: 36 }}
                          placeholder="Nome esercizio"
                          value={ex.exercise_name}
                          onChange={(e) =>
                            updateExercise(routine.id, ex.id, { exercise_name: e.target.value })
                          }
                        />
                        <select
                          className="select"
                          style={{ minHeight: 36 }}
                          value={ex.load_type}
                          aria-label="Tipo di carico"
                          onChange={(e) =>
                            updateExercise(routine.id, ex.id, {
                              load_type: e.target.value as ExerciseLoadType,
                            })
                          }
                        >
                          {LOAD_TYPES.map((lt) => (
                            <option key={lt} value={lt}>
                              {LOAD_TYPE_LABELS_IT[lt]}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="row-wrap" style={{ gap: 6 }}>
                        <label className="row" style={{ gap: 4, fontSize: '0.76rem' }}>
                          <span>Serie</span>
                          <input
                            className="input tnum"
                            type="number"
                            min={1}
                            max={20}
                            style={{ width: 58, minHeight: 32, padding: '2px 6px' }}
                            value={ex.target_sets}
                            onChange={(e) =>
                              updateExercise(routine.id, ex.id, {
                                target_sets: Math.max(1, Number(e.target.value) || 1),
                              })
                            }
                          />
                        </label>
                        <label className="row" style={{ gap: 4, fontSize: '0.76rem' }}>
                          <span>Rep</span>
                          <input
                            className="input tnum"
                            type="number"
                            min={1}
                            max={100}
                            style={{ width: 56, minHeight: 32, padding: '2px 6px' }}
                            value={ex.rep_range_min}
                            onChange={(e) => {
                              const v = Math.max(1, Number(e.target.value) || 1);
                              updateExercise(routine.id, ex.id, {
                                rep_range_min: v,
                                rep_range_max: Math.max(v, ex.rep_range_max),
                              });
                            }}
                          />
                          <span>–</span>
                          <input
                            className="input tnum"
                            type="number"
                            min={1}
                            max={100}
                            style={{ width: 56, minHeight: 32, padding: '2px 6px' }}
                            value={ex.rep_range_max}
                            onChange={(e) =>
                              updateExercise(routine.id, ex.id, {
                                rep_range_max: Math.max(
                                  ex.rep_range_min,
                                  Number(e.target.value) || ex.rep_range_min,
                                ),
                              })
                            }
                          />
                        </label>
                        <label className="row" style={{ gap: 4, fontSize: '0.76rem' }}>
                          <span>Kg</span>
                          <input
                            className="input tnum"
                            type="number"
                            step="0.5"
                            min={0}
                            placeholder="—"
                            style={{ width: 68, minHeight: 32, padding: '2px 6px' }}
                            value={ex.initial_load_kg ?? ''}
                            onChange={(e) => {
                              const n = Number(e.target.value);
                              updateExercise(routine.id, ex.id, {
                                initial_load_kg:
                                  e.target.value.trim() === '' || !Number.isFinite(n) ? null : n,
                              });
                            }}
                          />
                        </label>
                        <label className="row" style={{ gap: 4, fontSize: '0.76rem' }}>
                          <span>Rec (s)</span>
                          <input
                            className="input tnum"
                            type="number"
                            min={0}
                            max={600}
                            style={{ width: 64, minHeight: 32, padding: '2px 6px' }}
                            value={ex.rest_seconds}
                            onChange={(e) =>
                              updateExercise(routine.id, ex.id, {
                                rest_seconds: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  className="btn btn-soft btn-sm"
                  style={{ alignSelf: 'flex-start' }}
                  onClick={() => addExerciseToRoutine(routine.id)}
                >
                  <Plus size={14} /> Aggiungi esercizio a questa scheda
                </button>
              </div>
            ))}

            <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <button type="button" className="btn btn-soft btn-sm" onClick={addEmptyRoutine}>
                <Plus size={14} /> Aggiungi un’altra scheda
              </button>
              <div className="row-wrap" style={{ gap: 8 }}>
                <button type="button" className="btn" disabled={saving} onClick={handleClose}>
                  Annulla
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={saving || !previewStats || previewStats.exercisesCount === 0}
                  onClick={() => void handleConfirmImport()}
                >
                  <CheckCircle2 size={16} />
                  <span>
                    {saving
                      ? 'Salvataggio...'
                      : `Salva ${previewStats?.routinesCount ?? 0} sched${
                          previewStats?.routinesCount === 1 ? 'a' : 'e'
                        } in Allenamento`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
