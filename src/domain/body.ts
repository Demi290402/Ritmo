import type { BodyMeasurement, BodyMeasurementSource, BodyPhotoPose } from './types';

export const BODY_SOURCE_LABELS_IT: Record<BodyMeasurementSource, string> = {
  manual: 'Inserimento manuale / bilancia',
  bia_inbody: 'BIA / InBody',
  caliper: 'Plicometria',
  professional: 'Professionista',
};

export const BODY_POSE_LABELS_IT: Record<BodyPhotoPose, string> = {
  front: 'Frontale',
  side: 'Laterale',
  back: 'Posteriore',
  other: 'Altra vista',
};

export interface BodyCompositionDerived {
  /** Massa grassa calcolata da peso × BF/100 (null se manca uno dei due dati) */
  derivedFatMassKg: number | null;
  /** Massa priva di grasso calcolata da peso − FM (null se manca uno dei due dati) */
  derivedFatFreeMassKg: number | null;
  /** Eventuali valori misurati direttamente dal dispositivo, tenuti distinti dai calcolati */
  measuredFatMassKg: number | null;
  measuredFatFreeMassKg: number | null;
  /** Massa muscolare scheletrica: resta SEMPRE distinta da FFM (B01) */
  skeletalMuscleMassKg: number | null;
}

/**
 * Calcolo deterministico della composizione derivata (B01–B02):
 * - Per 95,2 kg e 18% BF: FM = 17,136 kg, FFM = 78,064 kg.
 * - La SMM (es. 45,1 kg) resta una misura distinta e non viene confusa con FFM.
 * - Un campo assente resta `null` e NON diventa mai 0.
 * - Nessuna funzione di questo modulo altera i target nutrizionali o le calorie (B03).
 */
export function computeBodyCompositionDerived(
  m: Pick<
    BodyMeasurement,
    | 'weight_kg'
    | 'body_fat_pct'
    | 'measured_fat_mass_kg'
    | 'measured_fat_free_mass_kg'
    | 'skeletal_muscle_mass_kg'
  >,
): BodyCompositionDerived {
  let derivedFatMassKg: number | null = null;
  let derivedFatFreeMassKg: number | null = null;

  if (
    m.weight_kg !== null &&
    m.weight_kg !== undefined &&
    m.body_fat_pct !== null &&
    m.body_fat_pct !== undefined &&
    Number.isFinite(m.weight_kg) &&
    Number.isFinite(m.body_fat_pct) &&
    m.weight_kg > 0 &&
    m.body_fat_pct >= 0 &&
    m.body_fat_pct <= 100
  ) {
    const fm = m.weight_kg * (m.body_fat_pct / 100);
    const ffm = m.weight_kg - fm;
    derivedFatMassKg = Math.round(fm * 1000) / 1000;
    derivedFatFreeMassKg = Math.round(ffm * 1000) / 1000;
  }

  return {
    derivedFatMassKg,
    derivedFatFreeMassKg,
    measuredFatMassKg: m.measured_fat_mass_kg ?? null,
    measuredFatFreeMassKg: m.measured_fat_free_mass_kg ?? null,
    skeletalMuscleMassKg: m.skeletal_muscle_mass_kg ?? null,
  };
}

export interface PlausibilityWarning {
  field: string;
  message: string;
}

/**
 * Controlli di plausibilità non distruttivi (SPEC §8):
 * segnala valori inconsueti chiedendo conferma esplicita all'utente,
 * senza MAI correggere silenziosamente una misura.
 */
export function checkMeasurementPlausibility(
  candidate: Partial<BodyMeasurement>,
  previous?: BodyMeasurement | null,
): PlausibilityWarning[] {
  const warnings: PlausibilityWarning[] = [];

  if (candidate.weight_kg !== null && candidate.weight_kg !== undefined) {
    if (candidate.weight_kg < 30 || candidate.weight_kg > 250) {
      warnings.push({
        field: 'weight_kg',
        message: `Peso ${candidate.weight_kg} kg fuori dall'intervallo abituale (30–250 kg): verifica che non ci sia un refuso di virgola.`,
      });
    } else if (previous?.weight_kg && candidate.measure_date && previous.measure_date) {
      const diffKg = Math.abs(candidate.weight_kg - previous.weight_kg);
      const dayMs = 86_400_000;
      const daysDiff = Math.abs(
        (Date.parse(`${candidate.measure_date}T00:00:00Z`) -
          Date.parse(`${previous.measure_date}T00:00:00Z`)) /
          dayMs,
      );
      if (daysDiff <= 3 && diffKg >= 5) {
        warnings.push({
          field: 'weight_kg',
          message: `Variazione di ${diffKg.toFixed(1)} kg in ${Math.round(daysDiff)} giorni rispetto al rilevamento precedente (${previous.weight_kg} kg): controlla il valore o conferma se è corretto.`,
        });
      }
    }
  }

  if (candidate.body_fat_pct !== null && candidate.body_fat_pct !== undefined) {
    if (candidate.body_fat_pct < 3 || candidate.body_fat_pct > 65) {
      warnings.push({
        field: 'body_fat_pct',
        message: `Massa grassa ${candidate.body_fat_pct}% fuori dall'intervallo tipico (3–65%): controlla l'unità o conferma se corretto.`,
      });
    }
  }

  if (
    candidate.weight_kg &&
    candidate.skeletal_muscle_mass_kg &&
    candidate.skeletal_muscle_mass_kg > candidate.weight_kg * 0.7
  ) {
    warnings.push({
      field: 'skeletal_muscle_mass_kg',
      message: `La massa muscolare scheletrica (${candidate.skeletal_muscle_mass_kg} kg) supera il 70% del peso: verifica che non sia invece la massa priva di grasso (FFM).`,
    });
  }

  if (candidate.waist_cm !== null && candidate.waist_cm !== undefined) {
    if (candidate.waist_cm < 45 || candidate.waist_cm > 180) {
      warnings.push({
        field: 'waist_cm',
        message: `Circonferenza vita ${candidate.waist_cm} cm inconsueta (45–180 cm): verifica prima di salvare.`,
      });
    }
  }

  return warnings;
}

export interface WeightTrendPoint {
  id: string;
  measureDate: string;
  weightKg: number;
  sourceKind: BodyMeasurementSource;
  /** Media mobile su finestra di 7 giorni calendario reali (esplicitamente calcolata, mai interpolata su giorni vuoti) */
  rolling7dAvgKg: number | null;
}

export function computeWeightTrendSeries(measurements: BodyMeasurement[]): {
  points: WeightTrendPoint[];
  latestWeightKg: number | null;
  latestWeightDate: string | null;
  deltaFromPreviousKg: number | null;
  hasLine: boolean;
} {
  const withWeight = measurements
    .filter((m) => m.weight_kg !== null && Number.isFinite(m.weight_kg))
    .sort(
      (a, b) =>
        a.measure_date.localeCompare(b.measure_date) ||
        a.measured_at.localeCompare(b.measured_at),
    );

  const dayMs = 86_400_000;
  const points: WeightTrendPoint[] = withWeight.map((m, idx) => {
    const t = Date.parse(`${m.measure_date}T00:00:00Z`);
    const windowWeights: number[] = [];
    for (let j = idx; j >= 0; j--) {
      const tj = Date.parse(`${withWeight[j].measure_date}T00:00:00Z`);
      if (t - tj <= 6 * dayMs) {
        windowWeights.push(withWeight[j].weight_kg!);
      } else {
        break;
      }
    }
    const rolling7dAvgKg =
      windowWeights.length >= 2
        ? Math.round((windowWeights.reduce((acc, v) => acc + v, 0) / windowWeights.length) * 100) /
          100
        : null;

    return {
      id: m.id,
      measureDate: m.measure_date,
      weightKg: m.weight_kg!,
      sourceKind: m.source_kind,
      rolling7dAvgKg,
    };
  });

  const latest = points.length > 0 ? points[points.length - 1] : null;
  const prev = points.length >= 2 ? points[points.length - 2] : null;
  const deltaFromPreviousKg =
    latest && prev ? Math.round((latest.weightKg - prev.weightKg) * 100) / 100 : null;

  return {
    points,
    latestWeightKg: latest?.weightKg ?? null,
    latestWeightDate: latest?.measureDate ?? null,
    deltaFromPreviousKg,
    hasLine: points.length >= 2,
  };
}
