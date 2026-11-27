const numFormatters = new Map<string, Intl.NumberFormat>();

function getNumFormatter(minDecimals: number, maxDecimals: number): Intl.NumberFormat {
  const key = `${minDecimals}:${maxDecimals}`;
  let fmt = numFormatters.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat('it-IT', {
      minimumFractionDigits: minDecimals,
      maximumFractionDigits: maxDecimals,
    });
    numFormatters.set(key, fmt);
  }
  return fmt;
}

export function formatNumber(value: number | null | undefined, maxDecimals = 1, minDecimals = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return getNumFormatter(minDecimals, maxDecimals).format(value);
}

export function formatKcal(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${getNumFormatter(0, 0).format(Math.round(value))} kcal`;
}

export function formatGrams(value: number | null | undefined, maxDecimals = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${getNumFormatter(0, maxDecimals).format(value)} g`;
}

export function formatEuro(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${getNumFormatter(2, 2).format(value)} €`;
}

export function formatWaterMl(ml: number): string {
  if (ml >= 1000) {
    return `${getNumFormatter(0, 2).format(ml / 1000)} L`;
  }
  return `${getNumFormatter(0, 0).format(ml)} ml`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${formatNumber(bytes / 1024, 1)} KB`;
  return `${formatNumber(bytes / (1024 * 1024), 2)} MB`;
}
