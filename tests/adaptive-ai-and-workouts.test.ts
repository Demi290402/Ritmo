import { describe, expect, it } from 'vitest';
import {
  buildAdaptiveDraftFromRawText,
  buildSelectedOptionsTitle,
  convertAdaptivePlanToImportPreview,
  decodePlannedMealAlternatives,
  encodePlannedMealAlternatives,
  normalizeAdaptiveMealPlanFromAi,
  parseMealTextToItemsAndChoices,
} from '../src/domain/mealAlternatives';
import {
  normalizeWorkoutPreviewFromAi,
  parseHevyRoutineFromHtmlOrJson,
  parseWorkoutTextDeterministic,
  reconcileWorkoutRoutines,
} from '../src/import/workoutImporter';

describe('Piano alimentare adattivo, alternative nei pasti e chiarimenti (AI + deterministico)', () => {
  it('riconosce alternative "un filetto di salmone o un filetto di merluzzo" e segnala grammatura da chiarire', () => {
    const parsed = parseMealTextToItemsAndChoices(
      'Un filetto di salmone o un filetto di merluzzo\nInsalata mista q.b.\n60 g pane integrale',
    );

    expect(parsed.choiceGroups).toHaveLength(1);
    expect(parsed.choiceGroups[0].options).toHaveLength(2);
    expect(parsed.choiceGroups[0].options[0].label.toLowerCase()).toContain('salmone');
    expect(parsed.choiceGroups[0].options[1].label.toLowerCase()).toContain('merluzzo');
    expect(parsed.choiceGroups[0].options[0].ambiguous_quantity).toBe(true);
    expect(parsed.ambiguousNotes.length).toBeGreaterThanOrEqual(1);
    expect(parsed.fixedItems.some((i) => i.toLowerCase().includes('pane integrale'))).toBe(true);
  });

  it('parsa un piano testuale con colazioni e cene diverse nei giorni e conserva le alternative nello slot senza creare pasti consumati', () => {
    const rawPlan = [
      'Lunedì',
      'Colazione: 200 ml latte parzialmente scremato + 40 g fiocchi d’avena',
      'Cena: Un filetto di salmone o un filetto di merluzzo + 200 g verdure',
      'Martedì',
      'Colazione: 170 g yogurt greco + 30 g fette biscottate + 1 frutto',
      'Pranzo: 150 g petto di pollo oppure 180 g tacchino + 80 g riso basmati',
    ].join('\n');

    const draft = buildAdaptiveDraftFromRawText(rawPlan, {
      file_name: 'piano_nutrizionista.txt',
      sha256_hex: 'a'.repeat(64),
      size_bytes: rawPlan.length,
    });

    expect(draft.meals).toHaveLength(4);
    expect(draft.meals[0].weekday_index).toBe(0);
    expect(draft.meals[0].slot_type).toBe('colazione');
    expect(draft.meals[2].weekday_index).toBe(1);
    expect(draft.meals[2].slot_type).toBe('colazione');
    // Colazioni distinte tra Lunedì e Martedì
    expect(draft.meals[0].title).not.toBe(draft.meals[2].title);

    const mondayDinner = draft.meals[1];
    expect(mondayDinner.choice_groups).toHaveLength(1);
    expect(mondayDinner.needs_clarification).toBe(true);

    // Simula chiarimento dell'utente (150g salmone / 180g merluzzo) e conversione in anteprima
    mondayDinner.choice_groups[0].options[0].quantity = 150;
    mondayDinner.choice_groups[0].options[0].unit = 'g';
    mondayDinner.choice_groups[0].options[1].quantity = 180;
    mondayDinner.choice_groups[0].options[1].unit = 'g';
    mondayDinner.needs_clarification = false;

    const preview = convertAdaptivePlanToImportPreview(draft);
    expect(preview.counts.planned_meal_occurrences).toBe(4);
    expect(preview.counts.consumed_meals_created).toBe(0);
    // Mai inventare kcal quando assenti
    expect(preview.recipes.every((r) => r.manual_kcal === null)).toBe(true);

    const dinnerSlot = preview.planned_slots.find(
      (s) => s.weekday_index === 0 && s.slot_type === 'cena',
    );
    expect(dinnerSlot?.notes).toBeTruthy();

    // Decodifica e cambio opzione scelta in Oggi/Piano
    const decoded = decodePlannedMealAlternatives(dinnerSlot?.notes ?? null);
    expect(decoded.choiceGroups).toHaveLength(1);
    expect(decoded.choiceGroups[0].options).toHaveLength(2);

    const selectedMerluzzo = [
      {
        ...decoded.choiceGroups[0],
        selected_option_id: decoded.choiceGroups[0].options[1].id,
      },
    ];
    const reEncoded = encodePlannedMealAlternatives('Cottura al forno', selectedMerluzzo);
    const reDecoded = decodePlannedMealAlternatives(reEncoded);
    expect(reDecoded.plainNotes).toBe('Cottura al forno');
    expect(reDecoded.choiceGroups[0].selected_option_id).toBe(decoded.choiceGroups[0].options[1].id);

    const chosenTitle = buildSelectedOptionsTitle('Cena pesce', selectedMerluzzo);
    expect(chosenTitle.toLowerCase()).toContain('merluzzo');
    expect(chosenTitle).toContain('180 g');
  });

  it('normalizza e valida l’output JSON strutturato di Gemini AI senza inventare macro', () => {
    const aiPayload = {
      plan_title: 'Piano primaverile personalizzato',
      meals: [
        {
          weekday_index: 0,
          slot_type: 'cena',
          title: 'Secondo di pesce con contorno',
          fixed_items: ['200 g zucchine grigliate', '10 g olio EVO'],
          choice_groups: [
            {
              group_label: 'Fonte proteica',
              options: [
                { label: 'Filetto di salmone', quantity: 150, unit: 'g', ambiguous_quantity: false },
                { label: 'Filetto di merluzzo', quantity: 180, unit: 'g', ambiguous_quantity: false },
              ],
            },
          ],
          explicit_kcal: null,
          needs_clarification: false,
          clarification_question: null,
          source_ref: 'Foglio1!B5',
        },
      ],
      proposed_targets: { kcal: 2100, protein_g: 140, source_note: 'Intestazione PDF pag. 1' },
      warnings: [],
    };

    const normalized = normalizeAdaptiveMealPlanFromAi(aiPayload, {
      file_name: 'piano.xlsx',
      sha256_hex: 'b'.repeat(64),
      size_bytes: 1234,
      model_used: 'gemini-2.5-flash',
    });

    expect(normalized.powered_by).toBe('gemini_ai');
    expect(normalized.meals).toHaveLength(1);
    expect(normalized.meals[0].choice_groups[0].options).toHaveLength(2);
    expect(normalized.meals[0].explicit_kcal).toBeNull();
    expect(normalized.proposed_targets?.kcal).toBe(2100);
  });
});

describe('Import schede allenamento (Hevy link, multi-screenshot dedup, routine condivise)', () => {
  it('parsa una pagina HTML Hevy con __NEXT_DATA__ (es. https://hevy.com/routine/yEDlCX4YuCA) escludendo i warmup dal conteggio serie', () => {
    const nextData = {
      props: {
        pageProps: {
          routine: {
            title: 'Upper Body Strength',
            exercises: [
              {
                title: 'Bench Press (Barbell)',
                rest_seconds: 150,
                notes: 'Fermo 1s al petto',
                exercise_template: {
                  title: 'Bench Press (Barbell)',
                  category: 'chest',
                  equipment: 'barbell',
                },
                sets: [
                  { type: 'warmup', weight_kg: 40, reps: 10 },
                  { type: 'normal', weight_kg: 75, reps: 6 },
                  { type: 'normal', weight_kg: 75, reps: 6 },
                  { type: 'normal', weight_kg: 75, reps: 8 },
                ],
              },
              {
                title: 'Incline Dumbbell Press',
                rest_seconds: 90,
                exercise_template: {
                  title: 'Incline Dumbbell Press',
                  category: 'chest',
                  equipment: 'dumbbell',
                },
                sets: [
                  { type: 'normal', weight_kg: 24, reps: 10 },
                  { type: 'normal', weight_kg: 24, reps: 10 },
                  { type: 'normal', weight_kg: 24, reps: 12 },
                ],
              },
            ],
          },
        },
      },
    };
    const fakeHtml = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script></body></html>`;

    const parsed = parseHevyRoutineFromHtmlOrJson(
      fakeHtml,
      'https://hevy.com/routine/yEDlCX4YuCA',
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.source_kind).toBe('hevy_link');
    expect(parsed?.routines).toHaveLength(1);
    expect(parsed?.routines[0].name).toBe('Upper Body Strength');

    const bench = parsed!.routines[0].exercises[0];
    expect(bench.exercise_name).toBe('Bench Press (Barbell)');
    expect(bench.target_sets).toBe(3); // 1 warmup escluso dal conteggio serie allenanti
    expect(bench.rep_range_min).toBe(6);
    expect(bench.rep_range_max).toBe(8);
    expect(bench.initial_load_kg).toBe(75);
    expect(bench.rest_seconds).toBe(150);
    expect(bench.notes).toContain('riscaldamento');

    const dbPress = parsed!.routines[0].exercises[1];
    expect(dbPress.load_type).toBe('dumbbell_per_hand');
    expect(dbPress.initial_load_kg).toBe(24);
  });

  it('esclude i duplicati da sovrapposizione di due screenshot della STESSA routine, ma MANTIENE lo stesso esercizio se presente in DUE ROUTINE DIVERSE', () => {
    const aiRaw = {
      routines: [
        {
          name: 'Scheda A - Push',
          weekdays: [0, 3],
          estimated_minutes: 65,
          exercises: [
            {
              exercise_name: 'Panca piana bilanciere',
              muscle_group: 'Petto',
              target_sets: 4,
              rep_range_min: 6,
              rep_range_max: 8,
              initial_load_kg: 70,
              load_type: 'external_total',
              rest_seconds: 150,
              source_image_index: 0,
            },
            {
              exercise_name: 'Spinte manubri inclinata',
              muscle_group: 'Petto',
              target_sets: 3,
              rep_range_min: 10,
              rep_range_max: 12,
              initial_load_kg: 20,
              load_type: 'dumbbell_per_hand',
              rest_seconds: 90,
              source_image_index: 0,
            },
            // Sovrapposizione da screenshot 2 della stessa scheda A!
            {
              exercise_name: 'Spinte manubri inclinata',
              muscle_group: 'Petto',
              target_sets: 3,
              rep_range_min: 10,
              rep_range_max: 12,
              initial_load_kg: 20,
              load_type: 'dumbbell_per_hand',
              rest_seconds: 90,
              source_image_index: 1,
            },
            {
              exercise_name: 'Alzate laterali manubri',
              muscle_group: 'Spalle',
              target_sets: 4,
              rep_range_min: 12,
              rep_range_max: 15,
              initial_load_kg: 10,
              load_type: 'dumbbell_per_hand',
              rest_seconds: 60,
              source_image_index: 1,
              needs_clarification: true,
              clarification_question: 'Scritta a mano sfocata: confermi 10 kg o 12 kg?',
            },
          ],
        },
        {
          name: 'Scheda C - Upper',
          weekdays: [4],
          estimated_minutes: 55,
          exercises: [
            // Stesso esercizio della Scheda A ma in una routine DIVERSA -> DEVE restare incluso in entrambe!
            {
              exercise_name: 'Panca piana bilanciere',
              muscle_group: 'Petto',
              target_sets: 3,
              rep_range_min: 8,
              rep_range_max: 10,
              initial_load_kg: 65,
              load_type: 'external_total',
              rest_seconds: 120,
              source_image_index: 2,
            },
            {
              exercise_name: 'Rematore bilanciere',
              muscle_group: 'Dorso',
              target_sets: 4,
              rep_range_min: 8,
              rep_range_max: 10,
              initial_load_kg: 60,
              load_type: 'external_total',
              rest_seconds: 120,
              source_image_index: 2,
            },
          ],
        },
      ],
      warnings: [],
    };

    const preview = normalizeWorkoutPreviewFromAi(aiRaw, {
      source_kind: 'images_ai',
      source_label: '3 screenshot',
      model_used: 'gemini-2.5-flash',
    });

    expect(preview.routines).toHaveLength(2);
    const pushExs = preview.routines[0].exercises;
    const upperExs = preview.routines[1].exercises;

    // Duplicato in Screen 1 e Screen 2 della STESSA Scheda A -> marcato ed escluso di default
    expect(pushExs[1].included).toBe(true);
    expect(pushExs[2].dedup_status).toBe('duplicate_same_routine_screenshot');
    expect(pushExs[2].included).toBe(false);

    // Panca piana in Scheda A E in Scheda C -> mantenuta inclusa in ENTRAMBE e segnalata come condivisa!
    expect(pushExs[0].dedup_status).toBe('shared_across_routines');
    expect(pushExs[0].included).toBe(true);
    expect(upperExs[0].dedup_status).toBe('shared_across_routines');
    expect(upperExs[0].included).toBe(true);

    // Chiarimento scritta a mano preservato
    expect(pushExs[3].needs_clarification).toBe(true);
    expect(pushExs[3].clarification_question).toContain('10 kg');

    // Riconciliazione idempotente
    const reReconciled = reconcileWorkoutRoutines(preview.routines);
    expect(reReconciled[0].exercises[2].included).toBe(false);
    expect(reReconciled[1].exercises[0].included).toBe(true);
  });

  it('parsa schede di allenamento da testo multi-giorno in modo deterministico', () => {
    const txt = [
      'Scheda A - Push',
      'Panca piana bilanciere 4x8 60kg rec 120s',
      'Spinte manubri 3x10-12 18kg rec 90s ?',
      'Scheda B - Pull',
      'Lat machine 4x10 50kg rec 90s',
      'Panca piana bilanciere 3x6 65kg rec 2min',
    ].join('\n');

    const res = parseWorkoutTextDeterministic(txt, 'scheda.txt');
    expect(res.routines).toHaveLength(2);
    expect(res.routines[0].name).toBe('Scheda A - Push');
    expect(res.routines[0].exercises[1].needs_clarification).toBe(true);
    expect(res.routines[1].exercises[1].rest_seconds).toBe(120);
    expect(res.routines[0].exercises[0].dedup_status).toBe('shared_across_routines');
    expect(res.routines[1].exercises[1].dedup_status).toBe('shared_across_routines');
  });

  it('parsa il formato testo condiviso multi-riga di Hevy (Set 1: 60 kg × 8 + Warm up)', () => {
    const hevyText = [
      'A - Petto e spalle',
      'Bench Press (Barbell)',
      'Warm up: 40 kg × 10',
      'Set 1: 70 kg × 8',
      'Set 2: 70 kg × 8',
      'Set 3: 70 kg × 6',
      'Lateral Raise (Dumbbell)',
      'Set 1: 10 kg × 12',
      'Set 2: 10 kg × 15',
    ].join('\n');

    const res = parseWorkoutTextDeterministic(hevyText, 'Hevy testo');
    expect(res.routines).toHaveLength(1);
    expect(res.routines[0].name).toBe('A - Petto e spalle');
    expect(res.routines[0].exercises).toHaveLength(2);
    expect(res.routines[0].exercises[0].exercise_name).toBe('Bench Press (Barbell)');
    expect(res.routines[0].exercises[0].target_sets).toBe(3);
    expect(res.routines[0].exercises[0].rep_range_min).toBe(6);
    expect(res.routines[0].exercises[0].rep_range_max).toBe(8);
    expect(res.routines[0].exercises[0].initial_load_kg).toBe(70);
    expect(res.routines[0].exercises[0].notes).toContain('riscaldamento');
    expect(res.routines[0].exercises[1].load_type).toBe('dumbbell_per_hand');
  });
});
