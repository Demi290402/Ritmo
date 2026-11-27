import type {
  CardioActivityType,
  CardioLog,
  CardioSegment,
  ExerciseLoadType,
  WorkoutSession,
  WorkoutSet,
} from './types';

export const LOAD_TYPE_LABELS_IT: Record<ExerciseLoadType, string> = {
  external_total: 'Carico esterno totale',
  dumbbell_per_hand: 'Manubri (kg per mano × 2)',
  bodyweight: 'Corpo libero',
  assisted: 'Assistito',
  machine: 'Macchina / puleggia',
};

export const CARDIO_TYPE_LABELS_IT: Record<CardioActivityType, string> = {
  running: 'Corsa',
  walking: 'Camminata',
  cycling: 'Bici / Cyclette',
  rowing: 'Vogatore',
  swimming: 'Nuoto',
  mixed: 'Misto (segmenti)',
  other: 'Altro cardio',
};

export const RPE_LABELS_IT: Record<number, string> = {
  1: 'Molto leggera',
  2: 'Leggera',
  3: 'Moderata leggera',
  4: 'Moderata',
  5: 'Impegnativa',
  6: 'Sostenuta',
  7: 'Faticosa (3 rep di margine)',
  8: 'Molto faticosa (2 rep di margine)',
  9: 'Quasi massimale (1 rep di margine)',
  10: 'Massimale (nessun margine)',
};

export const WEEKDAY_SHORT_IT = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'] as const;

export function normalizeExerciseName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Converte il carico inserito nella serie nel carico esterno totale effettivo in kg,
 * rispettando la convenzione esplicita dell'esercizio (SPEC §7).
 * - `null` (carico mancante) NON diventa 0.
 * - `bodyweight` e `assisted` restituiscono `null` per il volume esterno puro (non sommati come zavorra).
 * - `dumbbell_per_hand` moltiplica ×2 il carico per mano per ottenere il carico esterno totale.
 */
export function computeSetExternalLoadKg(set: Pick<WorkoutSet, 'load_type' | 'load_kg'>): number | null {
  if (set.load_kg === null || set.load_kg === undefined || !Number.isFinite(set.load_kg)) {
    return null;
  }
  if (set.load_type === 'bodyweight' || set.load_type === 'assisted') {
    return null;
  }
  if (set.load_type === 'dumbbell_per_hand') {
    return set.load_kg * 2;
  }
  return set.load_kg;
}

/**
 * Volume esterno della singola serie: ripetizioni × carico esterno totale.
 * - Serie NON confermate (solo precompilate) valgono 0 (A01).
 * - Serie con carico mancante o corpo libero/assistito non inventano volume (0).
 */
export function computeSetVolumeKg(
  set: Pick<WorkoutSet, 'confirmed' | 'reps' | 'load_type' | 'load_kg'>,
): number {
  if (!set.confirmed) return 0;
  if (set.reps === null || set.reps === undefined || set.reps <= 0) return 0;
  const externalLoad = computeSetExternalLoadKg(set);
  if (externalLoad === null || externalLoad < 0) return 0;
  return set.reps * externalLoad;
}

export interface SessionSummary {
  sessionId: string;
  confirmedSetsCount: number;
  totalSetsCount: number;
  externalVolumeKg: number;
  durationMinutes: number | null;
  distinctExercisesCount: number;
  hasBodyweightOrAssistedSets: boolean;
}

export function computeSessionSummary(
  session: WorkoutSession,
  sets: WorkoutSet[],
): SessionSummary {
  const sessionSets = sets.filter((s) => s.session_id === session.id);
  const confirmed = sessionSets.filter((s) => s.confirmed);
  let externalVolumeKg = 0;
  let hasBodyweightOrAssistedSets = false;
  const exercises = new Set<string>();

  for (const s of confirmed) {
    exercises.add(s.exercise_id || normalizeExerciseName(s.exercise_name_snapshot));
    if (s.load_type === 'bodyweight' || s.load_type === 'assisted') {
      hasBodyweightOrAssistedSets = true;
    }
    externalVolumeKg += computeSetVolumeKg(s);
  }

  let durationMinutes: number | null = null;
  if (session.started_at && session.ended_at) {
    const startMs = Date.parse(session.started_at);
    const endMs = Date.parse(session.ended_at);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      durationMinutes = Math.max(1, Math.round((endMs - startMs) / 60000));
    }
  }

  return {
    sessionId: session.id,
    confirmedSetsCount: confirmed.length,
    totalSetsCount: sessionSets.length,
    externalVolumeKg: Math.round(externalVolumeKg * 100) / 100,
    durationMinutes,
    distinctExercisesCount: exercises.size,
    hasBodyweightOrAssistedSets,
  };
}

/**
 * Timer recupero derivato ESCLUSIVAMENTE da timestamp di fine (`rest_timer_end_at`),
 * mai dal conteggio di frame/tick: riprende correttamente anche dopo background o ricarica (A03).
 */
export function computeRestTimerRemainingSeconds(
  restTimerEndAt: string | null,
  pausedRemainingSec: number | null,
  nowMs: number = Date.now(),
): { remainingSeconds: number; isRunning: boolean; isPaused: boolean } {
  if (pausedRemainingSec !== null && pausedRemainingSec > 0 && !restTimerEndAt) {
    return { remainingSeconds: Math.ceil(pausedRemainingSec), isRunning: false, isPaused: true };
  }
  if (!restTimerEndAt) {
    return { remainingSeconds: 0, isRunning: false, isPaused: false };
  }
  const endMs = Date.parse(restTimerEndAt);
  if (!Number.isFinite(endMs)) {
    return { remainingSeconds: 0, isRunning: false, isPaused: false };
  }
  const diffSec = Math.ceil((endMs - nowMs) / 1000);
  if (diffSec <= 0) {
    return { remainingSeconds: 0, isRunning: false, isPaused: false };
  }
  return { remainingSeconds: diffSec, isRunning: true, isPaused: false };
}

export function formatTimerClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export type RepBucket = '1-5' | '6-10' | '11+';

export function getRepBucket(reps: number): RepBucket {
  if (reps <= 5) return '1-5';
  if (reps <= 10) return '6-10';
  return '11+';
}

export interface PersonalRecordEntry {
  exerciseKey: string;
  exerciseName: string;
  loadType: ExerciseLoadType;
  /** Carico massimo effettivamente eseguito (mai 1RM stimato) */
  bestLoadKg: number;
  bestLoadRawKg: number;
  repsAtBestLoad: number;
  sessionId: string;
  setId: string;
  achievedDate: string;
  byRepBucket: Partial<
    Record<
      RepBucket,
      {
        loadKg: number;
        rawLoadKg: number;
        reps: number;
        sessionId: string;
        setId: string;
        achievedDate: string;
      }
    >
  >;
}

/**
 * Calcola in modo deterministico i record personali (PR) reali raggruppati per
 * (esercizio, convenzione di carico) così macchine/manubri/bilancieri non vengono mai confusi.
 * Assegna al massimo 1 badge PR storico per ogni nuovo massimo effettivamente superato (A05):
 * modificare o eliminare una serie ricalcola immediatamente i PR senza duplicati.
 */
export function computePersonalRecords(
  sessions: WorkoutSession[],
  sets: WorkoutSet[],
): {
  recordsByGroupKey: Map<string, PersonalRecordEntry>;
  prSetIds: Set<string>;
} {
  const sessionById = new Map(sessions.map((s) => [s.id, s]));

  // Ordine cronologico ascendente per assegnare il badge PR storico una sola volta al superamento
  const confirmedWithSession = sets
    .filter((s) => s.confirmed && s.reps !== null && s.reps > 0)
    .map((s) => ({ set: s, session: sessionById.get(s.session_id) }))
    .filter(
      (x): x is { set: WorkoutSet; session: WorkoutSession } =>
        Boolean(x.session) && x.session!.status !== 'abandoned',
    )
    .sort((a, b) => {
      const dateCmp = a.session.session_date.localeCompare(b.session.session_date);
      if (dateCmp !== 0) return dateCmp;
      const startCmp = a.session.started_at.localeCompare(b.session.started_at);
      if (startCmp !== 0) return startCmp;
      return a.set.set_number - b.set.set_number;
    });

  const recordsByGroupKey = new Map<string, PersonalRecordEntry>();
  const prSetIds = new Set<string>();

  for (const { set, session } of confirmedWithSession) {
    const extLoad = computeSetExternalLoadKg(set);
    if (extLoad === null || extLoad <= 0 || set.load_kg === null || set.reps === null) continue;

    const exKey = set.exercise_id || normalizeExerciseName(set.exercise_name_snapshot);
    const groupKey = `${exKey}::${set.load_type}`;
    const bucket = getRepBucket(set.reps);

    const existing = recordsByGroupKey.get(groupKey);
    if (!existing) {
      prSetIds.add(set.id);
      recordsByGroupKey.set(groupKey, {
        exerciseKey: exKey,
        exerciseName: set.exercise_name_snapshot,
        loadType: set.load_type,
        bestLoadKg: extLoad,
        bestLoadRawKg: set.load_kg,
        repsAtBestLoad: set.reps,
        sessionId: session.id,
        setId: set.id,
        achievedDate: session.session_date,
        byRepBucket: {
          [bucket]: {
            loadKg: extLoad,
            rawLoadKg: set.load_kg,
            reps: set.reps,
            sessionId: session.id,
            setId: set.id,
            achievedDate: session.session_date,
          },
        },
      });
      continue;
    }

    // Nuovo massimo assoluto: strettamente maggiore (o stesso carico con più ripetizioni)
    if (
      extLoad > existing.bestLoadKg ||
      (extLoad === existing.bestLoadKg && set.reps > existing.repsAtBestLoad)
    ) {
      prSetIds.add(set.id);
      existing.bestLoadKg = extLoad;
      existing.bestLoadRawKg = set.load_kg;
      existing.repsAtBestLoad = set.reps;
      existing.sessionId = session.id;
      existing.setId = set.id;
      existing.achievedDate = session.session_date;
    }

    const prevBucket = existing.byRepBucket[bucket];
    if (
      !prevBucket ||
      extLoad > prevBucket.loadKg ||
      (extLoad === prevBucket.loadKg && set.reps > prevBucket.reps)
    ) {
      existing.byRepBucket[bucket] = {
        loadKg: extLoad,
        rawLoadKg: set.load_kg,
        reps: set.reps,
        sessionId: session.id,
        setId: set.id,
        achievedDate: session.session_date,
      };
    }
  }

  return { recordsByGroupKey, prSetIds };
}

export interface ExerciseProgressPoint {
  sessionId: string;
  sessionDate: string;
  bestLoadKg: number;
  bestLoadRawKg: number;
  bestSetReps: number;
  totalVolumeKg: number;
  confirmedSets: Array<{
    id: string;
    setNumber: number;
    reps: number;
    loadKg: number | null;
    externalLoadKg: number | null;
    isPr: boolean;
  }>;
}

export interface ExerciseProgressSeries {
  groupKey: string;
  exerciseName: string;
  loadType: ExerciseLoadType;
  metricLabel: string;
  points: ExerciseProgressPoint[];
  /** Solo con 2 o più sessioni si traccia una linea; con 1 punto mai inventare una curva (A06) */
  hasLine: boolean;
}

export function computeExerciseProgressSeries(
  groupKey: string,
  sessions: WorkoutSession[],
  sets: WorkoutSet[],
): ExerciseProgressSeries | null {
  const sessionById = new Map(sessions.map((s) => [s.id, s]));
  const { prSetIds } = computePersonalRecords(sessions, sets);

  const bySession = new Map<string, { session: WorkoutSession; sets: WorkoutSet[] }>();
  let exerciseName = '';
  let loadType: ExerciseLoadType = 'external_total';

  for (const s of sets) {
    if (!s.confirmed) continue;
    const exKey = s.exercise_id || normalizeExerciseName(s.exercise_name_snapshot);
    const key = `${exKey}::${s.load_type}`;
    if (key !== groupKey) continue;
    const sess = sessionById.get(s.session_id);
    if (!sess || sess.status === 'abandoned') continue;

    exerciseName = s.exercise_name_snapshot;
    loadType = s.load_type;
    const entry = bySession.get(sess.id) ?? { session: sess, sets: [] };
    entry.sets.push(s);
    bySession.set(sess.id, entry);
  }

  if (bySession.size === 0) return null;

  const points: ExerciseProgressPoint[] = Array.from(bySession.values())
    .sort((a, b) => a.session.session_date.localeCompare(b.session.session_date))
    .map(({ session, sets: sList }) => {
      const sorted = [...sList].sort((a, b) => a.set_number - b.set_number);
      let bestLoadKg = 0;
      let bestLoadRawKg = 0;
      let bestSetReps = 0;
      let totalVolumeKg = 0;

      for (const s of sorted) {
        const ext = computeSetExternalLoadKg(s);
        totalVolumeKg += computeSetVolumeKg(s);
        if (ext !== null && s.load_kg !== null && s.reps !== null) {
          if (ext > bestLoadKg || (ext === bestLoadKg && s.reps > bestSetReps)) {
            bestLoadKg = ext;
            bestLoadRawKg = s.load_kg;
            bestSetReps = s.reps;
          }
        }
      }

      return {
        sessionId: session.id,
        sessionDate: session.session_date,
        bestLoadKg,
        bestLoadRawKg,
        bestSetReps,
        totalVolumeKg: Math.round(totalVolumeKg * 100) / 100,
        confirmedSets: sorted.map((s) => ({
          id: s.id,
          setNumber: s.set_number,
          reps: s.reps ?? 0,
          loadKg: s.load_kg,
          externalLoadKg: computeSetExternalLoadKg(s),
          isPr: prSetIds.has(s.id),
        })),
      };
    });

  return {
    groupKey,
    exerciseName,
    loadType,
    metricLabel:
      loadType === 'dumbbell_per_hand'
        ? 'Miglior serie del giorno (carico esterno totale = kg per mano × 2)'
        : 'Miglior serie del giorno (carico massimo effettivo in kg)',
    points,
    hasLine: points.length >= 2,
  };
}

export interface CardioComputedMetrics {
  distanceKm: number;
  durationSeconds: number;
  speedKmh: number;
  paceMinPerKm: number;
  paceFormatted: string; // es. "6:00 min/km"
  durationFormatted: string; // es. "30:00" oppure "1:05:10"
}

/**
 * Calcolo deterministico cardio (A07):
 * - Velocità km/h = distanza_km / (durata_s / 3600)
 * - Passo min/km = 60 / velocità_km_h (es. 5 km in 30 min -> 10 km/h e 6:00 min/km)
 * - Validazione anti divisione per zero.
 */
export function computeCardioMetrics(
  distanceKm: number,
  durationSeconds: number,
): CardioComputedMetrics | null {
  if (!Number.isFinite(distanceKm) || !Number.isFinite(durationSeconds)) return null;
  if (distanceKm <= 0 || durationSeconds <= 0) return null;

  const hours = durationSeconds / 3600;
  const speedKmh = distanceKm / hours;
  const paceMinPerKm = 60 / speedKmh;

  return {
    distanceKm,
    durationSeconds,
    speedKmh: Math.round(speedKmh * 100) / 100,
    paceMinPerKm: Math.round(paceMinPerKm * 1000) / 1000,
    paceFormatted: formatPaceMinPerKm(paceMinPerKm),
    durationFormatted: formatDurationSeconds(durationSeconds),
  };
}

export function formatPaceMinPerKm(paceMinPerKm: number): string {
  if (!Number.isFinite(paceMinPerKm) || paceMinPerKm <= 0) return '—';
  const totalSec = Math.round(paceMinPerKm * 60);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')} min/km`;
}

export function formatDurationSeconds(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function computeCardioSegmentBreakdown(
  log: Pick<CardioLog, 'distance_km' | 'duration_seconds' | 'segments_json'>,
): {
  overall: CardioComputedMetrics | null;
  segments: Array<{ segment: CardioSegment; metrics: CardioComputedMetrics | null }>;
} {
  const overall = computeCardioMetrics(log.distance_km, log.duration_seconds);
  const segments = (log.segments_json ?? []).map((segment) => ({
    segment,
    metrics: computeCardioMetrics(segment.distance_km, segment.duration_seconds),
  }));
  return { overall, segments };
}
