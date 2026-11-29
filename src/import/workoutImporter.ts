import { normalizeExerciseName } from '../domain/workouts';
import type { ExerciseLoadType } from '../domain/types';

export type WorkoutDedupStatus =
  | 'unique'
  | 'duplicate_same_routine_screenshot'
  | 'shared_across_routines';

export interface ImportedWorkoutExerciseDraft {
  id: string;
  exercise_name: string;
  muscle_group: string;
  target_sets: number;
  rep_range_min: number;
  rep_range_max: number;
  initial_load_kg: number | null;
  load_type: ExerciseLoadType;
  rest_seconds: number;
  notes: string | null;
  source_image_index: number | null; // es. 1 = Schermata 1, 2 = Schermata 2
  source_label: string;
  needs_clarification: boolean;
  clarification_question: string | null;
  dedup_status: WorkoutDedupStatus;
  dedup_note: string | null;
  included: boolean;
}

export interface ImportedWorkoutRoutineDraft {
  id: string;
  name: string;
  weekdays: number[]; // 0 = Lun .. 6 = Dom
  estimated_minutes: number | null;
  notes: string | null;
  exercises: ImportedWorkoutExerciseDraft[];
  included: boolean;
}

export interface WorkoutImportPreview {
  source_kind: 'hevy_link' | 'web_link' | 'images_ai' | 'file_ai' | 'text_deterministic';
  source_label: string;
  powered_by: 'deterministic' | 'gemini_ai';
  model_used: string | null;
  cached?: boolean;
  routines: ImportedWorkoutRoutineDraft[];
  warnings: string[];
}

export function inferLoadTypeFromText(raw: string): ExerciseLoadType {
  const s = raw.toLowerCase();
  if (s.includes('assist')) return 'assisted';
  if (s.includes('manubr') || s.includes('dumbbell') || s.includes('per mano')) {
    return 'dumbbell_per_hand';
  }
  if (
    s.includes('corpo libero') ||
    s.includes('bodyweight') ||
    s.includes('push-up') ||
    s.includes('piegament') ||
    s.includes('trazioni') ||
    s.includes('pull-up') ||
    s.includes('plank') ||
    s.includes('crunch')
  ) {
    return 'bodyweight';
  }
  if (
    s.includes('macchin') ||
    s.includes('machine') ||
    s.includes('cable') ||
    s.includes('cavo') ||
    s.includes('cavi') ||
    s.includes('lat ') ||
    s.includes('pulley') ||
    s.includes('leg press') ||
    s.includes('leg extension') ||
    s.includes('leg curl') ||
    s.includes('chest press') ||
    s.includes('pec deck') ||
    s.includes('smith') ||
    s.includes('multipower')
  ) {
    return 'machine';
  }
  return 'external_total';
}

export function inferMuscleGroupFromText(raw: string): string {
  const s = raw.toLowerCase();
  if (s.includes('petto') || s.includes('chest') || s.includes('panca') || s.includes('bench') || s.includes('croci') || s.includes('fly')) return 'Petto';
  if (s.includes('dors') || s.includes('back') || s.includes('lat') || s.includes('remator') || s.includes('row') || s.includes('trazion') || s.includes('pulley')) return 'Dorso';
  if (s.includes('spall') || s.includes('shoulder') || s.includes('military') || s.includes('alzate') || s.includes('deltoid') || s.includes('overhead')) return 'Spalle';
  if (s.includes('gamb') || s.includes('leg') || s.includes('squat') || s.includes('affond') || s.includes('lunge') || s.includes('polpacc') || s.includes('calf') || s.includes('glute') || s.includes('hip thrust') || s.includes('stacco') || s.includes('deadlift')) return 'Gambe';
  if (s.includes('bicip') || s.includes('tricip') || s.includes('curl') || s.includes('french') || s.includes('pushdown') || s.includes('arm')) return 'Braccia';
  if (s.includes('addom') || s.includes('abs') || s.includes('core') || s.includes('plank') || s.includes('crunch')) return 'Core';
  return 'Generale';
}

/**
 * Analizza le routine importate (anche da più screenshot consecutivi) e distingue:
 * 1. Stesso esercizio comparso su 2 schermate DIVERSE della STESSA routine -> probabile
 *    sovrapposizione screenshot (`duplicate_same_routine_screenshot`, deselezionato di default ma riattivabile).
 * 2. Stesso esercizio presente in 2 ROUTINE DIVERSE -> legittimamente condiviso
 *    (`shared_across_routines`, mantenuto in entrambe le schede).
 */
export function reconcileWorkoutRoutines(
  routines: ImportedWorkoutRoutineDraft[],
): ImportedWorkoutRoutineDraft[] {
  // Passo 1: deduplica intra-routine per sovrapposizioni multi-screenshot
  const afterIntra = routines.map((routine) => {
    const seenInRoutine = new Map<
      string,
      { imageIdx: number | null; count: number; firstLabel: string }
    >();

    const updatedExercises = routine.exercises.map((ex) => {
      const normName = normalizeExerciseName(ex.exercise_name);
      if (!normName) return ex;
      const prev = seenInRoutine.get(normName);

      if (
        prev &&
        prev.imageIdx !== null &&
        ex.source_image_index !== null &&
        prev.imageIdx !== ex.source_image_index
      ) {
        return {
          ...ex,
          dedup_status: 'duplicate_same_routine_screenshot' as const,
          dedup_note: `Già rilevato in ${prev.firstLabel} e in ${ex.source_label} nella stessa routine: probabile sovrapposizione schermate (deselezionato, puoi riattivarlo).`,
          included: false,
        };
      }

      if (!prev) {
        seenInRoutine.set(normName, {
          imageIdx: ex.source_image_index,
          count: 1,
          firstLabel: ex.source_label,
        });
      } else {
        prev.count += 1;
      }

      return {
        ...ex,
        dedup_status: 'unique' as const,
        dedup_note: null,
      };
    });

    return { ...routine, exercises: updatedExercises };
  });

  // Passo 2: segnala esercizi presenti legittimamente in 2+ routine distinte (mantenuti in entrambe!)
  const routinesPerExercise = new Map<string, Set<string>>();
  for (const routine of afterIntra) {
    for (const ex of routine.exercises) {
      if (!ex.included) continue;
      const normName = normalizeExerciseName(ex.exercise_name);
      if (!normName) continue;
      const set = routinesPerExercise.get(normName) ?? new Set<string>();
      set.add(routine.id);
      routinesPerExercise.set(normName, set);
    }
  }

  return afterIntra.map((routine) => ({
    ...routine,
    exercises: routine.exercises.map((ex) => {
      if (ex.dedup_status === 'duplicate_same_routine_screenshot') return ex;
      const normName = normalizeExerciseName(ex.exercise_name);
      const countRoutines = routinesPerExercise.get(normName)?.size ?? 0;
      if (countRoutines >= 2) {
        return {
          ...ex,
          dedup_status: 'shared_across_routines' as const,
          dedup_note: `Presente in ${countRoutines} schede distinte: mantenuto in entrambe riutilizzando lo stesso esercizio nel tuo catalogo.`,
        };
      }
      return ex;
    }),
  }));
}

/**
 * Parser deterministico per link pubblici Hevy (`https://hevy.com/routine/...`):
 * legge il JSON `<script id="__NEXT_DATA__">` (o un oggetto JSON Hevy già estratto)
 * senza bisogno di AI, gestendo esercizi, serie normali/riscaldamento, kg, ripetizioni e recuperi.
 */
export function parseHevyRoutineFromHtmlOrJson(
  input: string | Record<string, unknown>,
  sourceUrl: string,
): WorkoutImportPreview | null {
  let rootObj: Record<string, unknown> | null = null;

  if (typeof input === 'string') {
    const match = input.match(
      /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i,
    );
    if (match?.[1]) {
      try {
        rootObj = JSON.parse(match[1]) as Record<string, unknown>;
      } catch {
        rootObj = null;
      }
    } else if (input.trim().startsWith('{')) {
      try {
        rootObj = JSON.parse(input) as Record<string, unknown>;
      } catch {
        rootObj = null;
      }
    }
  } else {
    rootObj = input;
  }

  if (!rootObj) return null;

  // Cerca l'oggetto `routine` in props.pageProps.routine o direttamente alla radice
  const props = (rootObj.props as Record<string, unknown> | undefined) ?? {};
  const pageProps = (props.pageProps as Record<string, unknown> | undefined) ?? {};
  const routineObj =
    (pageProps.routine as Record<string, unknown> | undefined) ??
    (rootObj.routine as Record<string, unknown> | undefined) ??
    (Array.isArray(rootObj.exercises) ? rootObj : null);

  if (!routineObj || !Array.isArray(routineObj.exercises)) {
    return null;
  }

  const title =
    typeof routineObj.title === 'string' && routineObj.title.trim()
      ? routineObj.title.trim()
      : 'Routine importata da Hevy';

  const rawExercises = routineObj.exercises as Array<Record<string, unknown>>;
  const exercises: ImportedWorkoutExerciseDraft[] = [];

  rawExercises.forEach((ex, idx) => {
    const tpl = (ex.exercise_template as Record<string, unknown> | undefined) ?? {};
    const name =
      (typeof tpl.title === 'string' && tpl.title.trim()) ||
      (typeof ex.title === 'string' && ex.title.trim()) ||
      `Esercizio ${idx + 1}`;
    const equipment = String(tpl.equipment ?? ex.equipment ?? '');
    const category = String(tpl.primary_muscle_group ?? tpl.category ?? '');
    const rawSets = Array.isArray(ex.sets) ? (ex.sets as Array<Record<string, unknown>>) : [];
    const workingSets = rawSets.filter((s) => String(s.type ?? 'normal').toLowerCase() !== 'warmup');
    const setsToUse = workingSets.length > 0 ? workingSets : rawSets;

    const repsList = setsToUse
      .map((s) => Number(s.reps))
      .filter((n) => Number.isFinite(n) && n > 0);
    const weightsList = setsToUse
      .map((s) => Number(s.weight_kg))
      .filter((n) => Number.isFinite(n) && n >= 0);

    const repMin = repsList.length > 0 ? Math.min(...repsList) : 10;
    const repMax = repsList.length > 0 ? Math.max(...repsList) : repMin;
    const initialLoad = weightsList.length > 0 ? weightsList[0] : null;
    const restSec = Number(ex.rest_seconds ?? 90);
    const warmupCount = rawSets.length - workingSets.length;
    const notesParts: string[] = [];
    if (typeof ex.notes === 'string' && ex.notes.trim()) notesParts.push(ex.notes.trim());
    if (warmupCount > 0) notesParts.push(`+${warmupCount} serie di riscaldamento in Hevy`);

    exercises.push({
      id: `hevy-ex-${idx}`,
      exercise_name: name,
      muscle_group: category ? inferMuscleGroupFromText(`${category} ${name}`) : inferMuscleGroupFromText(name),
      target_sets: Math.max(1, setsToUse.length || 3),
      rep_range_min: repMin,
      rep_range_max: repMax,
      initial_load_kg: initialLoad,
      load_type: inferLoadTypeFromText(`${equipment} ${name}`),
      rest_seconds: Number.isFinite(restSec) && restSec >= 0 ? restSec : 90,
      notes: notesParts.length > 0 ? notesParts.join(' · ') : null,
      source_image_index: null,
      source_label: 'Hevy link',
      needs_clarification: repsList.length === 0,
      clarification_question:
        repsList.length === 0
          ? 'Nessuna ripetizione esplicita trovata su Hevy (es. esercizio a tempo): verifica ripetizioni/durata.'
          : null,
      dedup_status: 'unique',
      dedup_note: null,
      included: true,
    });
  });

  if (exercises.length === 0) return null;

  const routine: ImportedWorkoutRoutineDraft = {
    id: 'hevy-routine-1',
    name: title,
    weekdays: [],
    estimated_minutes: Math.max(25, Math.min(120, exercises.length * 9)),
    notes: `Importata da ${sourceUrl}`,
    exercises,
    included: true,
  };

  return {
    source_kind: 'hevy_link',
    source_label: sourceUrl,
    powered_by: 'deterministic',
    model_used: null,
    routines: reconcileWorkoutRoutines([routine]),
    warnings: [],
  };
}

/**
 * Parser deterministico per schede di allenamento in testo/CSV/DOCX/PDF testuale
 * (es. "Giorno A - Push", "Panca piana 4x8 60kg rec 120s", "Lat machine 3x10-12 45kg").
 */
export function parseWorkoutTextDeterministic(
  rawText: string,
  sourceLabel: string,
): WorkoutImportPreview {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const routines: ImportedWorkoutRoutineDraft[] = [];
  let currentRoutine: ImportedWorkoutRoutineDraft | null = null;

  const ensureRoutine = (defaultName = 'Scheda importata') => {
    if (!currentRoutine) {
      currentRoutine = {
        id: `det-r-${routines.length + 1}`,
        name: defaultName,
        weekdays: [],
        estimated_minutes: 60,
        notes: `Estratta da ${sourceLabel}`,
        exercises: [],
        included: true,
      };
      routines.push(currentRoutine);
    }
    return currentRoutine;
  };

  const routineHeadingRe =
    /^(?:scheda|giorno|routine|day|allenamento|workout|upper|lower|push|pull|legs|full\s*body)\b/i;

  // Riconosce pattern tipo "4x8", "3 x 10-12", "3x12"
  const setsRepsRe = /(\d+)\s*[x×]\s*(\d+)(?:\s*[-–]\s*(\d+))?/i;
  // Riconosce anche formato testo condiviso da Hevy: "Set 1: 60 kg × 8" / "Serie 1: 60 kg x 8" / "Set 1: 12 reps"
  const hevySetLineRe =
    /^(?:set|serie|warm\s*up|riscaldamento|drop\s*set)\s*\d*\s*[:\-]\s*(?:(\d+(?:[.,]\d+)?)\s*kg\s*[x×]\s*(\d+)(?:\s*[-–]\s*(\d+))?|(\d+)(?:\s*[-–]\s*(\d+))?\s*(?:reps?|rip))/i;
  const loadRe = /(\d+(?:[.,]\d+)?)\s*kg\b/i;
  const restRe = /(?:rec(?:upero)?|rest|pausa)\s*[:=]?\s*(\d+)\s*(s|sec|min|'|")?/i;

  let pendingHevyExercise: {
    name: string;
    workingSets: number;
    reps: number[];
    weights: number[];
    warmupCount: number;
    lineIdx: number;
  } | null = null;

  const flushPendingHevyExercise = () => {
    if (!pendingHevyExercise) return;
    const item = pendingHevyExercise;
    pendingHevyExercise = null;
    if (item.workingSets === 0 && item.warmupCount === 0) return;
    const target = ensureRoutine();
    const setsCount = Math.max(1, item.workingSets || item.warmupCount);
    const repMin = item.reps.length > 0 ? Math.min(...item.reps) : 10;
    const repMax = item.reps.length > 0 ? Math.max(...item.reps) : repMin;
    const initialLoad = item.weights.length > 0 ? item.weights[0] : null;
    target.exercises.push({
      id: `det-hevy-ex-${item.lineIdx}`,
      exercise_name: item.name,
      muscle_group: inferMuscleGroupFromText(item.name),
      target_sets: setsCount,
      rep_range_min: repMin,
      rep_range_max: repMax,
      initial_load_kg: initialLoad,
      load_type: inferLoadTypeFromText(item.name),
      rest_seconds: 90,
      notes: item.warmupCount > 0 ? `+${item.warmupCount} serie di riscaldamento` : null,
      source_image_index: null,
      source_label: sourceLabel,
      needs_clarification: false,
      clarification_question: null,
      dedup_status: 'unique',
      dedup_note: null,
      included: true,
    });
  };

  lines.forEach((line, idx) => {
    // 1. Controlla formato multi-riga Hevy ("Set 1: 60 kg × 8")
    const hevySetMatch = line.match(hevySetLineRe);
    if (hevySetMatch && pendingHevyExercise) {
      const isWarmup = /^(?:warm\s*up|riscaldamento)/i.test(line);
      if (isWarmup) {
        pendingHevyExercise.warmupCount += 1;
      } else {
        pendingHevyExercise.workingSets += 1;
        const w = hevySetMatch[1] ? Number(hevySetMatch[1].replace(',', '.')) : null;
        const r1 = Number(hevySetMatch[2] ?? hevySetMatch[4]);
        const r2 = hevySetMatch[3] ?? hevySetMatch[5] ? Number(hevySetMatch[3] ?? hevySetMatch[5]) : null;
        if (w !== null && Number.isFinite(w)) pendingHevyExercise.weights.push(w);
        if (Number.isFinite(r1) && r1 > 0) pendingHevyExercise.reps.push(r1);
        if (r2 !== null && Number.isFinite(r2) && r2 > 0) pendingHevyExercise.reps.push(r2);
      }
      return;
    }

    const setsMatch = line.match(setsRepsRe);
    if (!setsMatch) {
      // Controlla se la riga successiva è un "Set 1:" di Hevy -> allora questa riga è il nome dell'esercizio!
      const nextLine = lines[idx + 1] ?? '';
      if (hevySetLineRe.test(nextLine)) {
        flushPendingHevyExercise();
        pendingHevyExercise = {
          name: line.replace(/^[-•*\d.)\s]+/, '').trim(),
          workingSets: 0,
          reps: [],
          weights: [],
          warmupCount: 0,
          lineIdx: idx,
        };
        return;
      }

      flushPendingHevyExercise();
      if (
        (routineHeadingRe.test(line) ||
          (idx === 0 && lines.some((l) => hevySetLineRe.test(l)))) &&
        line.length <= 70
      ) {
        currentRoutine = {
          id: `det-r-${routines.length + 1}`,
          name: line.replace(/[:\-–]+$/, '').trim(),
          weekdays: [],
          estimated_minutes: 60,
          notes: `Estratta da ${sourceLabel}`,
          exercises: [],
          included: true,
        };
        routines.push(currentRoutine);
      }
      return;
    }

    flushPendingHevyExercise();
    if (setsMatch) {
      const target = ensureRoutine();
      const targetSets = Math.max(1, Math.min(20, Number(setsMatch[1])));
      const repMin = Math.max(1, Math.min(100, Number(setsMatch[2])));
      const repMax = setsMatch[3] ? Math.max(repMin, Math.min(100, Number(setsMatch[3]))) : repMin;
      const loadMatch = line.match(loadRe);
      const restMatch = line.match(restRe);

      let restSec = 90;
      if (restMatch) {
        const val = Number(restMatch[1]);
        const unit = (restMatch[2] ?? 's').toLowerCase();
        restSec = unit.startsWith('min') || unit === "'" ? val * 60 : val;
      }

      const namePart = line
        .slice(0, setsMatch.index ?? line.length)
        .replace(/^[-•*\d.)\s]+/, '')
        .replace(/[:\-–|]+$/, '')
        .trim();
      const exerciseName = namePart || `Esercizio ${target.exercises.length + 1}`;
      const loadKg = loadMatch ? Number(loadMatch[1].replace(',', '.')) : null;
      const ambiguous = line.includes('?') || /\b(illegibile|da verificare)\b/i.test(line);

      target.exercises.push({
        id: `det-ex-${idx}`,
        exercise_name: exerciseName,
        muscle_group: inferMuscleGroupFromText(exerciseName),
        target_sets: targetSets,
        rep_range_min: repMin,
        rep_range_max: repMax,
        initial_load_kg: loadKg !== null && Number.isFinite(loadKg) ? loadKg : null,
        load_type: inferLoadTypeFromText(line),
        rest_seconds: Math.max(0, Math.min(600, restSec)),
        notes: null,
        source_image_index: null,
        source_label: sourceLabel,
        needs_clarification: ambiguous,
        clarification_question: ambiguous
          ? `Verifica il testo della riga «${line}» prima di confermare.`
          : null,
        dedup_status: 'unique',
        dedup_note: null,
        included: true,
      });
    }
  });
  flushPendingHevyExercise();

  const nonEmptyRoutines = routines.filter((r) => r.exercises.length > 0);
  const warnings: string[] = [];
  if (nonEmptyRoutines.length === 0) {
    warnings.push(
      'Nessun esercizio in formato "Nome 3x10" riconosciuto localmente. Puoi usare l’analisi AI (per foto/disegni/schede scritte a mano) oppure aggiungere gli esercizi direttamente nell’anteprima modificabile.',
    );
  }

  return {
    source_kind: 'text_deterministic',
    source_label: sourceLabel,
    powered_by: 'deterministic',
    model_used: null,
    routines: reconcileWorkoutRoutines(nonEmptyRoutines),
    warnings,
  };
}

/**
 * Convalida e riconcilia la risposta JSON strutturata prodotta da Gemini Vision/AI
 * per schede di allenamento (foto PT, disegni, screenshot multipli, link o file).
 */
export function normalizeWorkoutPreviewFromAi(
  raw: Record<string, unknown>,
  meta: {
    source_kind: WorkoutImportPreview['source_kind'];
    source_label: string;
    model_used: string | null;
    cached?: boolean;
  },
): WorkoutImportPreview {
  const validLoadTypes = new Set<ExerciseLoadType>([
    'external_total',
    'dumbbell_per_hand',
    'bodyweight',
    'assisted',
    'machine',
  ]);
  const rawRoutines = Array.isArray(raw.routines) ? raw.routines : [];
  const routines: ImportedWorkoutRoutineDraft[] = [];

  rawRoutines.slice(0, 12).forEach((rItem, rIdx) => {
    const rObj = (rItem ?? {}) as Record<string, unknown>;
    const rawExs = Array.isArray(rObj.exercises) ? rObj.exercises : [];
    const exercises: ImportedWorkoutExerciseDraft[] = rawExs.slice(0, 40).map((eItem, eIdx) => {
      const eObj = (eItem ?? {}) as Record<string, unknown>;
      const name = String(eObj.exercise_name ?? `Esercizio ${eIdx + 1}`).trim().slice(0, 120);
      const rawSets = Number(eObj.target_sets ?? 3);
      const rawRepMin = Number(eObj.rep_range_min ?? 10);
      const rawRepMax = Number(eObj.rep_range_max ?? rawRepMin);
      const rawLoad = eObj.initial_load_kg;
      const loadKg =
        typeof rawLoad === 'number' && Number.isFinite(rawLoad) && rawLoad >= 0 ? rawLoad : null;
      const rawRest = Number(eObj.rest_seconds ?? 90);
      const rawType = String(eObj.load_type ?? '') as ExerciseLoadType;
      const loadType: ExerciseLoadType = validLoadTypes.has(rawType)
        ? rawType
        : inferLoadTypeFromText(name);
      const imgIdx =
        typeof eObj.source_image_index === 'number' && Number.isInteger(eObj.source_image_index)
          ? eObj.source_image_index
          : null;
      const clarifQ =
        typeof eObj.clarification_question === 'string' && eObj.clarification_question.trim()
          ? eObj.clarification_question.trim().slice(0, 240)
          : null;

      return {
        id: `ai-w-${rIdx}-${eIdx}`,
        exercise_name: name,
        muscle_group:
          typeof eObj.muscle_group === 'string' && eObj.muscle_group.trim()
            ? eObj.muscle_group.trim().slice(0, 40)
            : inferMuscleGroupFromText(name),
        target_sets: Number.isFinite(rawSets) && rawSets >= 1 ? Math.min(20, Math.round(rawSets)) : 3,
        rep_range_min: Number.isFinite(rawRepMin) && rawRepMin >= 1 ? Math.min(100, Math.round(rawRepMin)) : 10,
        rep_range_max:
          Number.isFinite(rawRepMax) && rawRepMax >= rawRepMin
            ? Math.min(100, Math.round(rawRepMax))
            : Math.max(1, Math.round(rawRepMin || 10)),
        initial_load_kg: loadKg,
        load_type: loadType,
        rest_seconds: Number.isFinite(rawRest) && rawRest >= 0 ? Math.min(600, Math.round(rawRest)) : 90,
        notes: typeof eObj.notes === 'string' && eObj.notes.trim() ? eObj.notes.trim().slice(0, 300) : null,
        source_image_index: imgIdx,
        source_label: imgIdx !== null ? `Schermata ${imgIdx}` : meta.source_label,
        needs_clarification: Boolean(eObj.needs_clarification || clarifQ),
        clarification_question: clarifQ,
        dedup_status: 'unique',
        dedup_note: null,
        included: true,
      };
    });

    const weekdays = Array.isArray(rObj.weekdays)
      ? rObj.weekdays
          .map((n) => Number(n))
          .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
      : [];

    routines.push({
      id: `ai-routine-${rIdx}`,
      name:
        typeof rObj.name === 'string' && rObj.name.trim()
          ? rObj.name.trim().slice(0, 100)
          : `Scheda ${rIdx + 1}`,
      weekdays,
      estimated_minutes:
        typeof rObj.estimated_minutes === 'number' && Number.isFinite(rObj.estimated_minutes)
          ? Math.max(15, Math.min(180, Math.round(rObj.estimated_minutes)))
          : null,
      notes: typeof rObj.notes === 'string' && rObj.notes.trim() ? rObj.notes.trim().slice(0, 400) : null,
      exercises,
      included: true,
    });
  });

  const warnings = Array.isArray(raw.warnings)
    ? raw.warnings.filter((x): x is string => typeof x === 'string')
    : [];

  return {
    source_kind: meta.source_kind,
    source_label: meta.source_label,
    powered_by: 'gemini_ai',
    model_used: meta.model_used,
    cached: meta.cached,
    routines: reconcileWorkoutRoutines(routines),
    warnings,
  };
}
