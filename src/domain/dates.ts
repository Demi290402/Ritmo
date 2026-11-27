export const DEFAULT_TIMEZONE = 'Europe/Rome';

export const WEEKDAY_NAMES_IT = [
  'Lunedì',
  'Martedì',
  'Mercoledì',
  'Giovedì',
  'Venerdì',
  'Sabato',
  'Domenica',
] as const;

export const WEEKDAY_SHORT_IT = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'] as const;

export const SLOT_ORDER: Record<string, number> = {
  colazione: 0,
  spuntino: 1,
  pranzo: 2,
  merenda: 3,
  cena: 4,
  extra: 5,
};

export const SLOT_LABELS_IT: Record<string, string> = {
  colazione: 'Colazione',
  spuntino: 'Spuntino',
  pranzo: 'Pranzo',
  merenda: 'Merenda',
  cena: 'Cena',
  extra: 'Fuori piano / Extra',
};

export const SLOT_DEFAULT_TIMES: Record<string, string> = {
  colazione: '07:30',
  spuntino: '10:30',
  pranzo: '13:15',
  merenda: '16:30',
  cena: '20:15',
  extra: '19:00',
};

/**
 * Restituisce la data locale YYYY-MM-DD nel fuso IANA dell'utente (es. Europe/Rome),
 * evitando slittamenti di giorno attorno alla mezzanotte o al cambio ora legale.
 */
export function getTodayIsoDate(timezone = DEFAULT_TIMEZONE, now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${m}-${d}`;
  } catch {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
}

export function getCurrentTimeHHMM(timezone = DEFAULT_TIMEZONE, now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('it-IT', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const h = parts.find((p) => p.type === 'hour')?.value ?? '12';
    const m = parts.find((p) => p.type === 'minute')?.value ?? '00';
    return `${h}:${m}`;
  } catch {
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }
}

function parseIsoToUtcNoon(isoDate: string): Date {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0));
}

function formatUtcDateToIso(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(isoDate: string, deltaDays: number): string {
  const d = parseIsoToUtcNoon(isoDate);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return formatUtcDateToIso(d);
}

/** 0 = Lunedì ... 6 = Domenica */
export function getWeekdayIndex(isoDate: string): number {
  const d = parseIsoToUtcNoon(isoDate);
  const jsDay = d.getUTCDay(); // 0 = Sunday .. 6 = Saturday
  return (jsDay + 6) % 7;
}

export function getMondayOfWeek(isoDate: string): string {
  const offset = getWeekdayIndex(isoDate);
  return addDays(isoDate, -offset);
}

export function getWeekDates(mondayIso: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(mondayIso, i));
}

export function formatItalianLongDate(isoDate: string): string {
  const d = parseIsoToUtcNoon(isoDate);
  const text = new Intl.DateTimeFormat('it-IT', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(d);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function formatItalianShortDate(isoDate: string): string {
  const d = parseIsoToUtcNoon(isoDate);
  return new Intl.DateTimeFormat('it-IT', {
    timeZone: 'UTC',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
}

export function formatItalianDayMonth(isoDate: string): string {
  const d = parseIsoToUtcNoon(isoDate);
  return new Intl.DateTimeFormat('it-IT', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
  }).format(d);
}

export function formatMonthTitle(year: number, monthIndex0: number): string {
  const d = new Date(Date.UTC(year, monthIndex0, 15, 12, 0, 0));
  const text = new Intl.DateTimeFormat('it-IT', {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  }).format(d);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export interface MonthGridCell {
  isoDate: string;
  dayNumber: number;
  inCurrentMonth: boolean;
}

/** Griglia mensile Lun–Dom (6 righe max o esatte settimane coperte) */
export function buildMonthGrid(year: number, monthIndex0: number): MonthGridCell[] {
  const firstDay = new Date(Date.UTC(year, monthIndex0, 1, 12, 0, 0));
  const firstIso = formatUtcDateToIso(firstDay);
  const startMonday = getMondayOfWeek(firstIso);

  const lastDay = new Date(Date.UTC(year, monthIndex0 + 1, 0, 12, 0, 0));
  const totalDaysInMonth = lastDay.getUTCDate();
  const leading = getWeekdayIndex(firstIso);
  const totalCells = Math.ceil((leading + totalDaysInMonth) / 7) * 7;

  return Array.from({ length: totalCells }, (_, i) => {
    const isoDate = addDays(startMonday, i);
    const [y, m, d] = isoDate.split('-').map(Number);
    return {
      isoDate,
      dayNumber: d,
      inCurrentMonth: y === year && m - 1 === monthIndex0,
    };
  });
}

export function getGreetingForTime(hhmm: string): string {
  const hour = Number(hhmm.split(':')[0] ?? 12);
  if (hour < 12) return 'Buongiorno';
  if (hour < 18) return 'Buon pomeriggio';
  return 'Buonasera';
}

/** Estrae YYYY-MM in modo puramente lessicale da YYYY-MM-DD (zero slittamenti di fuso). */
export function getMonthKey(isoDate: string): string {
  return isoDate.slice(0, 7);
}

/** Sposta un monthKey YYYY-MM di deltaMonths gestendo correttamente il passaggio d'anno (D13). */
export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const [yStr, mStr] = monthKey.split('-');
  const total = Number(yStr) * 12 + (Number(mStr) - 1) + deltaMonths;
  const nextYear = Math.floor(total / 12);
  const nextMonth0 = ((total % 12) + 12) % 12;
  return `${nextYear}-${String(nextMonth0 + 1).padStart(2, '0')}`;
}

export function formatMonthKeyShort(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(Date.UTC(y, (m || 1) - 1, 15, 12, 0, 0));
  const txt = new Intl.DateTimeFormat('it-IT', {
    timeZone: 'UTC',
    month: 'short',
    year: '2-digit',
  }).format(d);
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}

export function formatMonthKeyLong(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  return formatMonthTitle(y, (m || 1) - 1);
}

