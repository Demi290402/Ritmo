import { strToU8, zipSync } from 'fflate';
import { computeBodyCompositionDerived } from '../domain/body';
import { computeCardioMetrics } from '../domain/workouts';
import type { UserDataset } from '../domain/types';

type ExcelCellValue = string | number | boolean | null | undefined;

interface SheetSpec {
  name: string;
  headers: string[];
  rows: ExcelCellValue[][];
}

const FORMULA_TRIGGER_RE = /^[\s]*[=+\-@\t\r]/;

/**
 * Difesa contro Excel/CSV Formula Injection (SPEC §13, verifica E01):
 * qualsiasi stringa che inizia con =, +, -, @, TAB o CR viene prefissata con apice singolo
 * e scritta esclusivamente come inlineStr XML (mai come nodo <f>).
 */
export function sanitizeExcelTextCell(raw: string): string {
  const cleaned = raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  if (FORMULA_TRIGGER_RE.test(cleaned)) {
    return `'${cleaned}`;
  }
  return cleaned;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colIndexToLetter(indexZeroBased: number): string {
  let n = indexZeroBased + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function renderCellXml(rowIndexOneBased: number, colIndexZeroBased: number, val: ExcelCellValue): string {
  if (val === null || val === undefined || val === '') return '';
  const ref = `${colIndexToLetter(colIndexZeroBased)}${rowIndexOneBased}`;
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '';
    return `<c r="${ref}"><v>${val}</v></c>`;
  }
  if (typeof val === 'boolean') {
    const label = val ? 'Sì' : 'No';
    return `<c r="${ref}" t="inlineStr"><is><t>${label}</t></is></c>`;
  }
  const safe = escapeXml(sanitizeExcelTextCell(String(val)));
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${safe}</t></is></c>`;
}

function renderWorksheetXml(sheet: SheetSpec): string {
  const allRows: ExcelCellValue[][] = [sheet.headers, ...sheet.rows];
  const rowsXml = allRows
    .map((cells, rIdx) => {
      const rNum = rIdx + 1;
      const cellsXml = cells.map((c, cIdx) => renderCellXml(rNum, cIdx, c)).join('');
      return `<row r="${rNum}">${cellsXml}</row>`;
    })
    .join('');

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetData>${rowsXml}</sheetData>` +
    `</worksheet>`
  );
}

/**
 * Costruisce un file .xlsx OOXML standard e deterministico dai soli dati privati dell'utente (E01).
 * Non include credenziali, token, segreti né dati privati degli amici.
 */
export function buildUserExcelWorkbookBytes(
  dataset: UserDataset,
  exportedAtIso = new Date().toISOString(),
): Uint8Array {
  const foodsById = new Map(dataset.foods.map((f) => [f.id, f]));
  const recipesById = new Map(dataset.recipes.map((r) => [r.id, r]));

  const sheets: SheetSpec[] = [
    {
      name: 'Note_e_Profilo',
      headers: ['Sezione', 'Campo', 'Valore', 'Note'],
      rows: [
        ['Esportazione', 'Data esportazione (UTC)', exportedAtIso, 'Generato localmente da Ritmo'],
        ['Esportazione', 'Fuso orario profilo', dataset.profile.timezone || 'Europe/Rome', 'Date locali senza spostamenti di fuso'],
        ['Esportazione', 'Regola campi vuoti', 'Cella vuota = dato assente', 'Dato assente distinto da 0 e da pasto saltato'],
        ['Esportazione', 'Sicurezza celle', 'Testo protetto da formule', 'I testi che iniziano con =, +, -, @ sono salvati come puro testo'],
        ['Profilo', 'Nome visualizzato', dataset.profile.display_name || '', ''],
        ['Profilo', 'Altezza (cm)', dataset.profile.height_cm, ''],
        ['Profilo', 'Anno di nascita', dataset.profile.birth_year, ''],
        ['Profilo', 'Attività abituale', dataset.profile.activity_level ?? '', ''],
        ['Profilo', 'Obiettivo descrittivo', dataset.profile.descriptive_goal ?? '', 'Solo descrittivo, non prescrittivo'],
        ...dataset.targets.map((t) => [
          'Obiettivi manuali',
          `v${t.version} dal ${t.valid_from} (${t.source_kind})`,
          `${t.kcal ?? '—'} kcal · P ${t.protein_g ?? '—'}g · C ${t.carbohydrate_g ?? '—'}g · G ${t.fat_g ?? '—'}g · Fibre ${t.fibre_g ?? '—'}g · Acqua ${t.water_ml ?? '—'} ml`,
          t.notes ?? '',
        ]),
      ],
    },
    {
      name: 'Alimenti',
      headers: [
        'ID esterno',
        'Nome',
        'Categoria',
        'Unità',
        'Confezione',
        'Prezzo conf. (€)',
        'kcal/100',
        'Proteine/100',
        'Carboidrati/100',
        'Grassi/100',
        'Fibre/100',
        'Note',
      ],
      rows: dataset.foods.map((f) => [
        f.external_source_id ?? '',
        f.name,
        f.category,
        f.unit,
        f.package_usable_quantity,
        f.package_price_eur,
        f.kcal_per_100,
        f.protein_g_per_100,
        f.carbohydrate_g_per_100,
        f.fat_g_per_100,
        f.fibre_g_per_100,
        f.notes ?? '',
      ]),
    },
    {
      name: 'Ricette',
      headers: [
        'ID esterno',
        'Nome',
        'Categoria',
        'Porzioni',
        'Minuti prep.',
        'Logistica',
        'Ingredienti',
        'Note',
      ],
      rows: dataset.recipes.map((r) => {
        const ings = dataset.recipeIngredients
          .filter((i) => i.recipe_id === r.id)
          .sort((a, b) => a.sort_order - b.sort_order)
          .map((i) => `${foodsById.get(i.food_id)?.name ?? i.food_id}: ${i.quantity} ${i.unit}`)
          .join('; ');
        return [
          r.external_source_id ?? '',
          r.name,
          r.category,
          r.servings,
          r.prep_minutes,
          r.logistics_label,
          ings,
          r.preparation_notes ?? '',
        ];
      }),
    },
    {
      name: 'Piano_e_Diario',
      headers: [
        'Tipo',
        'Data',
        'Slot',
        'Stato',
        'Titolo / Ricetta',
        'Porzioni',
        'kcal (snapshot)',
        'Proteine (g)',
        'Carboidrati (g)',
        'Grassi (g)',
        'Fibre (g)',
        'Costo stimato (€)',
        'Note',
      ],
      rows: [
        ...dataset.plannedMeals.map((pm) => [
          'Pianificato',
          pm.plan_date,
          pm.slot_type,
          'planned',
          pm.recipe_id ? (recipesById.get(pm.recipe_id)?.name ?? pm.custom_title ?? '') : (pm.custom_title ?? ''),
          pm.servings,
          null,
          null,
          null,
          null,
          null,
          null,
          pm.notes ?? '',
        ]),
        ...dataset.mealLogs.map((ml) => [
          'Diario reale',
          ml.log_date,
          ml.slot_type,
          ml.status,
          ml.title_snapshot,
          ml.servings,
          ml.kcal_snapshot,
          ml.protein_g_snapshot,
          ml.carbohydrate_g_snapshot,
          ml.fat_g_snapshot,
          ml.fibre_g_snapshot,
          ml.estimated_cost_eur_snapshot,
          ml.notes ?? '',
        ]),
      ],
    },
    {
      name: 'Acquisti_e_Dispensa',
      headers: [
        'Tipo',
        'Data',
        'Negozio / Motivo',
        'Categoria',
        'Descrizione',
        'Quantità',
        'Unità',
        'Importo (€)',
        'Note',
      ],
      rows: [
        ...dataset.purchases.flatMap((p) => {
          const items = dataset.purchaseItems.filter((it) => it.purchase_id === p.id);
          if (items.length === 0) {
            return [
              ['Acquisto', p.purchase_date, p.store_name_snapshot, p.purchase_kind, 'Totale acquisto', null, '', p.total_eur, p.notes ?? ''],
            ];
          }
          return items.map((it) => [
            'Acquisto',
            p.purchase_date,
            p.store_name_snapshot,
            `${p.purchase_kind} / ${it.item_category}`,
            it.food_name_snapshot,
            it.quantity,
            it.unit ?? '',
            it.line_total_eur,
            it.notes ?? p.notes ?? '',
          ]);
        }),
        ...dataset.pantryMovements.map((pm) => [
          'Dispensa',
          pm.movement_date,
          pm.reason,
          'movimento',
          foodsById.get(pm.food_id)?.name ?? pm.food_id,
          pm.delta_quantity,
          pm.unit,
          null,
          pm.notes ?? '',
        ]),
      ],
    },
    {
      name: 'Allenamenti_e_Cardio',
      headers: [
        'Tipo',
        'Data',
        'Scheda / Attività',
        'Stato',
        'Dettaglio / Esercizio',
        'Valore 1',
        'Valore 2',
        'RPE / Note',
      ],
      rows: [
        ...dataset.workoutSessions.flatMap((s) => {
          const sets = dataset.workoutSets.filter((st) => st.session_id === s.id && st.confirmed);
          if (sets.length === 0) {
            return [['Sessione', s.session_date, s.template_name_snapshot, s.status, '0 serie confermate', null, null, s.notes ?? '']];
          }
          return sets.map((st) => [
            'Serie confermata',
            s.session_date,
            s.template_name_snapshot,
            s.status,
            `${st.exercise_name_snapshot} (${st.load_type})`,
            st.reps,
            st.load_kg,
            s.rpe_1_10 !== null ? `RPE ${s.rpe_1_10}` : (st.notes ?? ''),
          ]);
        }),
        ...dataset.cardioLogs.map((c) => {
          const cm = computeCardioMetrics(c.distance_km, c.duration_seconds);
          return [
            'Cardio',
            c.log_date,
            c.activity_type,
            'registrato',
            `${c.distance_km} km`,
            Number((c.duration_seconds / 60).toFixed(2)),
            cm ? Number(cm.speedKmh.toFixed(2)) : null,
            c.notes ?? '',
          ];
        }),
      ],
    },
    {
      name: 'Corpo',
      headers: [
        'Data',
        'Fonte',
        'Peso (kg)',
        'BF (%)',
        'FM misurata (kg)',
        'FM calcolata (kg)',
        'FFM calcolata (kg)',
        'SMM (kg)',
        'BMR stimato (kcal)',
        'Vita (cm)',
        'Note',
      ],
      rows: dataset.bodyMeasurements.map((m) => {
        const derived = computeBodyCompositionDerived(m);
        return [
          m.measure_date,
          m.source_kind,
          m.weight_kg,
          m.body_fat_pct,
          m.measured_fat_mass_kg,
          derived.derivedFatMassKg,
          derived.derivedFatFreeMassKg,
          m.skeletal_muscle_mass_kg,
          m.bmr_kcal,
          m.waist_cm,
          m.notes ?? '',
        ];
      }),
    },
    {
      name: 'Giornata',
      headers: ['Data', 'Titolo', 'Categoria', 'Fascia', 'Orario', 'Durata (min)', 'Priorità', 'Stato', 'Note'],
      rows: dataset.dayActivities.map((a) => [
        a.activity_date ?? 'Inbox',
        a.title,
        a.category,
        a.time_bucket,
        a.start_time ?? '',
        a.duration_minutes,
        a.is_priority,
        a.status,
        a.notes ?? '',
      ]),
    },
  ];

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    sheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join('') +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>` +
    sheets
      .map(
        (s, i) =>
          `<sheet name="${escapeXml(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
      )
      .join('') +
    `</sheets></workbook>`;

  const workbookRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join('') +
    `</Relationships>`;

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(contentTypesXml),
    '_rels/.rels': strToU8(rootRelsXml),
    'xl/workbook.xml': strToU8(workbookXml),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRelsXml),
  };

  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(renderWorksheetXml(s));
  });

  return zipSync(files, { level: 6 });
}
