import type { DayActivity, DayTemplateBlock, DayTemplateKind, DayTimeBucket } from './types';

export const DEFAULT_DAY_CATEGORIES = [
  'Lavoro',
  'Studio',
  'Allenamento',
  'Pasti',
  'Personale',
  'Tragitto',
] as const;

export const MAX_DAILY_PRIORITIES = 3;

export const DAY_BUCKET_LABELS_IT: Record<DayTimeBucket, string> = {
  morning: 'Mattina',
  afternoon: 'Pomeriggio',
  evening: 'Sera',
  inbox: 'Da organizzare (Inbox)',
};

export const DAY_TEMPLATE_KIND_LABELS_IT: Record<DayTemplateKind, string> = {
  office: 'Ufficio',
  home_study: 'Casa / studio',
  weekend: 'Weekend',
  custom: 'Personalizzato',
};

/**
 * Modelli di esempio personalizzabili (SPEC §9):
 * non impongono gli orari di Demi a tutti gli utenti, ma consentono subito
 * di applicare e modificare blocchi tipici come Ufficio 09–18 con pausa pranzo come sottoblocco.
 */
export const STARTER_DAY_TEMPLATES: Array<{
  key: string;
  name: string;
  template_kind: DayTemplateKind;
  description: string;
  blocks: DayTemplateBlock[];
}> = [
  {
    key: 'starter-office',
    name: 'Giornata Ufficio',
    template_kind: 'office',
    description: 'Tragitto, blocco ufficio 09:00–18:00 con pausa pranzo come sottoblocco (non contata due volte).',
    blocks: [
      {
        temp_id: 'commute-in',
        title: 'Tragitto andata',
        category: 'Tragitto',
        time_bucket: 'morning',
        start_time: '08:15',
        duration_minutes: 45,
        is_fixed: true,
      },
      {
        temp_id: 'office-block',
        title: 'Ufficio',
        category: 'Lavoro',
        time_bucket: 'morning',
        start_time: '09:00',
        duration_minutes: 540, // 09:00–18:00
        is_fixed: true,
      },
      {
        temp_id: 'office-lunch',
        title: 'Pausa pranzo (in ufficio)',
        category: 'Pasti',
        time_bucket: 'afternoon',
        start_time: '13:00',
        duration_minutes: 45,
        is_fixed: false,
        parent_temp_id: 'office-block',
        notes: 'Sottoblocco interno all’orario ufficio: non raddoppia il tempo occupato.',
      },
      {
        temp_id: 'commute-out',
        title: 'Tragitto ritorno',
        category: 'Tragitto',
        time_bucket: 'evening',
        start_time: '18:00',
        duration_minutes: 45,
        is_fixed: true,
      },
    ],
  },
  {
    key: 'starter-home',
    name: 'Casa / studio',
    template_kind: 'home_study',
    description: 'Blocchi flessibili di studio o lavoro da casa, pausa pranzo e spazio allenamento.',
    blocks: [
      {
        temp_id: 'home-am',
        title: 'Blocco lavoro / studio mattina',
        category: 'Studio',
        time_bucket: 'morning',
        start_time: '09:00',
        duration_minutes: 180,
        is_fixed: false,
      },
      {
        temp_id: 'home-lunch',
        title: 'Pranzo e pausa',
        category: 'Pasti',
        time_bucket: 'afternoon',
        start_time: '13:00',
        duration_minutes: 60,
        is_fixed: false,
      },
      {
        temp_id: 'home-pm',
        title: 'Blocco lavoro / studio pomeriggio',
        category: 'Studio',
        time_bucket: 'afternoon',
        start_time: '14:30',
        duration_minutes: 180,
        is_fixed: false,
      },
      {
        temp_id: 'home-workout',
        title: 'Sessione allenamento',
        category: 'Allenamento',
        time_bucket: 'evening',
        start_time: '18:00',
        duration_minutes: 60,
        is_fixed: false,
      },
    ],
  },
  {
    key: 'starter-weekend',
    name: 'Weekend',
    template_kind: 'weekend',
    description: 'Ritmo leggero con spesa, preparazione pasti e tempo personale.',
    blocks: [
      {
        temp_id: 'wk-shop',
        title: 'Spesa e dispensa settimana',
        category: 'Pasti',
        time_bucket: 'morning',
        start_time: '10:00',
        duration_minutes: 60,
        is_fixed: false,
      },
      {
        temp_id: 'wk-personal',
        title: 'Tempo libero / recupero',
        category: 'Personale',
        time_bucket: 'afternoon',
        start_time: '15:00',
        duration_minutes: 120,
        is_fixed: false,
      },
    ],
  },
];

export function parseTimeToMinutes(hhmm: string | null): number | null {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export function formatMinutesToDurationLabel(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h} h`;
  return `${h} h ${m} min`;
}

export interface PriorityValidationResult {
  allowed: boolean;
  currentPriorities: DayActivity[];
  requiresReplacement: boolean;
  message: string | null;
}

/**
 * Controllo deterministico del limite massimo di 3 priorità giornaliere (G02).
 */
export function validatePrioritySelection(
  allActivities: DayActivity[],
  dateIso: string | null,
  candidateId: string,
): PriorityValidationResult {
  const currentPriorities = allActivities
    .filter((a) => a.activity_date === dateIso && a.is_priority)
    .sort((a, b) => (a.priority_rank ?? 99) - (b.priority_rank ?? 99) || a.sort_order - b.sort_order);

  if (currentPriorities.some((p) => p.id === candidateId)) {
    return { allowed: true, currentPriorities, requiresReplacement: false, message: null };
  }

  if (currentPriorities.length >= MAX_DAILY_PRIORITIES) {
    return {
      allowed: false,
      currentPriorities,
      requiresReplacement: true,
      message: `Hai già ${MAX_DAILY_PRIORITIES} priorità per questa giornata. Scegli quale priorità sostituire.`,
    };
  }

  return { allowed: true, currentPriorities, requiresReplacement: false, message: null };
}

export interface ScheduleOverlap {
  firstId: string;
  firstTitle: string;
  secondId: string;
  secondTitle: string;
  overlapMinutes: number;
}

export interface DayScheduleAnalysis {
  /** Minuti effettivamente occupati nella giornata (unione intervalli, senza contare due volte i sottoblocchi!) */
  occupiedMinutes: number;
  /** Minuti stimati di attività della giornata senza orario fisso (non sottoblocchi) */
  unscheduledPlannedMinutes: number;
  /** Totale minuti previsti (occupati + flessibili non ancora collocati in un blocco genitore) */
  totalCommittedMinutes: number;
  overlaps: ScheduleOverlap[];
  insufficientTimeWarning: string | null;
}

/**
 * Analisi deterministica di tempo occupato, sottoblocchi e sovrapposizioni (G04):
 * - Un sottoblocco (es. Pranzo dentro Ufficio 09:00–18:00 tramite `parent_activity_id`)
 *   NON viene contato due volte nel tempo occupato e NON genera un falso avviso di sovrapposizione
 *   con il proprio blocco genitore!
 * - Sovrapposizioni tra blocchi indipendenti vengono segnalate chiaramente senza spostare o eliminare impegni.
 */
export function computeDayScheduleAnalysis(
  dayActivities: DayActivity[],
  availableAwakeMinutes = 16 * 60, // 16 ore di veglia indicative per l'avviso informativo
): DayScheduleAnalysis {
  const active = dayActivities.filter((a) => a.status !== 'postponed' && a.time_bucket !== 'inbox');
  const byId = new Map(active.map((a) => [a.id, a]));

  interface TimedInterval {
    id: string;
    title: string;
    start: number;
    end: number;
    parentId: string | null;
  }

  const timedTopLevel: TimedInterval[] = [];
  const allTimed: TimedInterval[] = [];
  let unscheduledPlannedMinutes = 0;

  for (const act of active) {
    const startMin = parseTimeToMinutes(act.start_time);
    const dur = act.duration_minutes ?? 0;
    const hasParentInDay = Boolean(act.parent_activity_id && byId.has(act.parent_activity_id));

    if (startMin !== null && dur > 0) {
      const iv: TimedInterval = {
        id: act.id,
        title: act.title,
        start: startMin,
        end: startMin + dur,
        parentId: hasParentInDay ? act.parent_activity_id : null,
      };
      allTimed.push(iv);

      // Se è un sottoblocco contenuto temporalmente dentro il blocco genitore, non va sommato due volte
      if (hasParentInDay) {
        const parent = byId.get(act.parent_activity_id!);
        const pStart = parent ? parseTimeToMinutes(parent.start_time) : null;
        const pDur = parent?.duration_minutes ?? 0;
        if (pStart !== null && pDur > 0 && iv.start >= pStart && iv.end <= pStart + pDur) {
          continue;
        }
      }
      timedTopLevel.push(iv);
    } else if (dur > 0 && !hasParentInDay) {
      unscheduledPlannedMinutes += dur;
    }
  }

  // Unione intervalli per il tempo occupato reale (mai doppio conteggio)
  const sortedForUnion = [...timedTopLevel].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const iv of sortedForUnion) {
    const last = merged[merged.length - 1];
    if (!last || iv.start > last.end) {
      merged.push({ start: iv.start, end: iv.end });
    } else {
      last.end = Math.max(last.end, iv.end);
    }
  }
  const occupiedMinutes = merged.reduce((sum, iv) => sum + (iv.end - iv.start), 0);

  // Rilevazione sovrapposizioni reali tra blocchi indipendenti (esclude relazioni genitore-figlio)
  const overlaps: ScheduleOverlap[] = [];
  for (let i = 0; i < allTimed.length; i++) {
    for (let j = i + 1; j < allTimed.length; j++) {
      const a = allTimed[i];
      const b = allTimed[j];
      if (a.parentId === b.id || b.parentId === a.id) continue;
      if (a.parentId && b.parentId && a.parentId === b.parentId) {
        // Due sottoblocchi distinti dentro lo stesso blocco genitore che si sovrappongono vanno segnalati!
      }
      const overlapStart = Math.max(a.start, b.start);
      const overlapEnd = Math.min(a.end, b.end);
      if (overlapEnd > overlapStart) {
        overlaps.push({
          firstId: a.id,
          firstTitle: a.title,
          secondId: b.id,
          secondTitle: b.title,
          overlapMinutes: overlapEnd - overlapStart,
        });
      }
    }
  }

  const totalCommittedMinutes = occupiedMinutes + unscheduledPlannedMinutes;
  const insufficientTimeWarning =
    totalCommittedMinutes > availableAwakeMinutes
      ? `Le attività pianificate superano ${formatMinutesToDurationLabel(availableAwakeMinutes)} (${formatMinutesToDurationLabel(totalCommittedMinutes)} totali): valuta di rinviare o rimettere in inbox qualche blocco flessibile.`
      : null;

  return {
    occupiedMinutes,
    unscheduledPlannedMinutes,
    totalCommittedMinutes,
    overlaps,
    insufficientTimeWarning,
  };
}

/**
 * Riordino deterministico accessibile senza drag-and-drop (G05).
 */
export function computeReorderedSortOrders(
  bucketItems: DayActivity[],
  activityId: string,
  direction: 'up' | 'down',
): Array<{ id: string; sort_order: number }> | null {
  const ordered = [...bucketItems].sort(
    (a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at),
  );
  const idx = ordered.findIndex((a) => a.id === activityId);
  if (idx === -1) return null;
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= ordered.length) return null;

  const swapped = [...ordered];
  const tmp = swapped[idx];
  swapped[idx] = swapped[swapIdx];
  swapped[swapIdx] = tmp;

  return swapped.map((item, i) => ({ id: item.id, sort_order: i }));
}
