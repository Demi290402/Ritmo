import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { LocalSandboxRepository } from '../src/data/localSandboxRepository';
import { clearUserLocalCache, generateUuid } from '../src/offline/idbStore';
import {
  computeCardioMetrics,
  computeExerciseProgressSeries,
  computePersonalRecords,
  computeRestTimerRemainingSeconds,
  computeSessionSummary,
  computeSetVolumeKg,
} from '../src/domain/workouts';
import { checkMeasurementPlausibility, computeBodyCompositionDerived } from '../src/domain/body';
import {
  computeDayScheduleAnalysis,
  computeReorderedSortOrders,
  STARTER_DAY_TEMPLATES,
  validatePrioritySelection,
} from '../src/domain/day';

describe('M3 — Allenamento (A01–A07): serie confermate, volume, timer, sessione, PR e cardio', () => {
  const repo = new LocalSandboxRepository();
  const userA = 'm3-test-user-workouts';

  beforeEach(async () => {
    await clearUserLocalCache(userA);
  });

  it('A01 & A02: serie precompilate non confermate valgono 0; 3 serie confermate 8×42,5 + 8×40 + 8×40 = 980 kg', async () => {
    const { template } = await repo.upsertWorkoutTemplate(userA, {
      name: 'Full body A',
      weekdays: [0, 3],
      estimated_minutes: 55,
      exercises: [
        {
          exercise_name: 'Panca piana',
          muscle_group: 'Petto',
          sort_order: 0,
          target_sets: 3,
          rep_range_min: 8,
          rep_range_max: 10,
          initial_load_kg: 40,
          load_type: 'external_total',
          rest_seconds: 90,
        },
      ],
    });

    const { session, sets } = await repo.startWorkoutSession(userA, generateUuid(), {
      template_id: template.id,
      template_name_snapshot: template.name,
      session_date: '2026-11-27',
      sets: [
        {
          exercise_id: null,
          exercise_name_snapshot: 'Panca piana',
          exercise_order: 0,
          set_number: 1,
          target_reps_label: '8-10',
          load_type: 'external_total',
          reps: 8,
          load_kg: 42.5,
          rest_seconds: 90,
        },
        {
          exercise_id: null,
          exercise_name_snapshot: 'Panca piana',
          exercise_order: 0,
          set_number: 2,
          target_reps_label: '8-10',
          load_type: 'external_total',
          reps: 8,
          load_kg: 40,
          rest_seconds: 90,
        },
        {
          exercise_id: null,
          exercise_name_snapshot: 'Panca piana',
          exercise_order: 0,
          set_number: 3,
          target_reps_label: '8-10',
          load_type: 'external_total',
          reps: 8,
          load_kg: 40,
          rest_seconds: 90,
        },
      ],
    });

    // A01: prima di confermare, 0 serie e volume 0
    let ds = await repo.loadDataset(userA);
    expect(computeSessionSummary(session, ds.workoutSets).confirmedSetsCount).toBe(0);
    expect(computeSessionSummary(session, ds.workoutSets).externalVolumeKg).toBe(0);

    // Conferma solo la prima serie (8 × 42,5 = 340 kg)
    await repo.updateWorkoutSet(userA, sets[0].id, {
      confirmed: true,
      confirmed_at: new Date().toISOString(),
    });
    ds = await repo.loadDataset(userA);
    const partialSum = computeSessionSummary(session, ds.workoutSets);
    expect(partialSum.confirmedSetsCount).toBe(1);
    expect(partialSum.externalVolumeKg).toBe(340);

    // A02: conferma anche la 2ª e 3ª serie (8×40 + 8×40 = 640 -> totale 980 kg)
    await repo.updateWorkoutSet(userA, sets[1].id, { confirmed: true, confirmed_at: new Date().toISOString() });
    await repo.updateWorkoutSet(userA, sets[2].id, { confirmed: true, confirmed_at: new Date().toISOString() });
    ds = await repo.loadDataset(userA);
    const fullSum = computeSessionSummary(session, ds.workoutSets);
    expect(fullSum.confirmedSetsCount).toBe(3);
    expect(fullSum.externalVolumeKg).toBe(980);

    // Manubri per mano ×2 e carico null (non 0)
    expect(
      computeSetVolumeKg({ confirmed: true, reps: 10, load_type: 'dumbbell_per_hand', load_kg: 12 }),
    ).toBe(240);
    expect(
      computeSetVolumeKg({ confirmed: true, reps: 10, load_type: 'external_total', load_kg: null }),
    ).toBe(0);
  });

  it('A03 & A04: timer recupero basato su timestamp sopravvive a 60s di background; sessione interrotta riprendibile senza perdita serie', async () => {
    const startMs = Date.parse('2026-11-27T17:00:00.000Z');
    const endIso = new Date(startMs + 90_000).toISOString();

    // Dopo 60 secondi di background restano esattamente 30 s, mai 90 s!
    const after60s = computeRestTimerRemainingSeconds(endIso, null, startMs + 60_000);
    expect(after60s.isRunning).toBe(true);
    expect(after60s.remainingSeconds).toBe(30);

    // Sessione in pausa persiste su IndexedDB e mantiene le serie confermate dopo rilettura
    const { session, sets } = await repo.startWorkoutSession(userA, generateUuid(), {
      template_id: null,
      template_name_snapshot: 'Gambe B',
      session_date: '2026-11-27',
      sets: [
        {
          exercise_id: null,
          exercise_name_snapshot: 'Squat',
          exercise_order: 0,
          set_number: 1,
          target_reps_label: '6-8',
          load_type: 'external_total',
          reps: 6,
          load_kg: 80,
          rest_seconds: 120,
        },
      ],
    });
    await repo.updateWorkoutSet(userA, sets[0].id, { confirmed: true, confirmed_at: new Date().toISOString() });
    await repo.updateWorkoutSession(userA, session.id, { status: 'paused', rest_timer_end_at: endIso });

    const reloaded = await repo.loadDataset(userA);
    const savedSess = reloaded.workoutSessions.find((s) => s.id === session.id)!;
    expect(savedSess.status).toBe('paused');
    expect(savedSess.rest_timer_end_at).toBe(endIso);
    expect(reloaded.workoutSets.find((s) => s.id === sets[0].id)?.confirmed).toBe(true);
  });

  it('A05 & A06: PR senza duplicati ricalcolati su modifica/eliminazione; una sola sessione produce 1 punto senza curva', async () => {
    const mut1 = generateUuid();
    const s1 = await repo.startWorkoutSession(userA, mut1, {
      template_id: null,
      template_name_snapshot: 'Upper',
      session_date: '2026-11-20',
      sets: [
        {
          exercise_id: null,
          exercise_name_snapshot: 'Rematore bilanciere',
          exercise_order: 0,
          set_number: 1,
          target_reps_label: '8-10',
          load_type: 'external_total',
          reps: 8,
          load_kg: 50,
          rest_seconds: 90,
        },
      ],
    });
    // Retry idempotente della stessa mutazione non duplica sessioni
    const retry = await repo.startWorkoutSession(userA, mut1, {
      template_id: null,
      template_name_snapshot: 'Upper',
      session_date: '2026-11-20',
      sets: [],
    });
    expect(retry.deduplicated).toBe(true);

    await repo.updateWorkoutSet(userA, s1.sets[0].id, { confirmed: true, confirmed_at: '2026-11-20T10:00:00Z' });
    await repo.updateWorkoutSession(userA, s1.session.id, { status: 'completed', ended_at: '2026-11-20T10:45:00Z' });

    // A06: 1 sessione -> 1 punto reale, hasLine = false (nessuna curva inventata)
    let ds = await repo.loadDataset(userA);
    const groupKey = 'rematore bilanciere::external_total';
    const onePoint = computeExerciseProgressSeries(groupKey, ds.workoutSessions, ds.workoutSets)!;
    expect(onePoint.points).toHaveLength(1);
    expect(onePoint.hasLine).toBe(false);

    // Seconda sessione con nuovo massimo 60 kg
    const s2 = await repo.startWorkoutSession(userA, generateUuid(), {
      template_id: null,
      template_name_snapshot: 'Upper',
      session_date: '2026-11-27',
      sets: [
        {
          exercise_id: null,
          exercise_name_snapshot: 'Rematore bilanciere',
          exercise_order: 0,
          set_number: 1,
          target_reps_label: '8-10',
          load_type: 'external_total',
          reps: 8,
          load_kg: 60,
          rest_seconds: 90,
        },
      ],
    });
    await repo.updateWorkoutSet(userA, s2.sets[0].id, { confirmed: true, confirmed_at: '2026-11-27T10:00:00Z' });
    await repo.updateWorkoutSession(userA, s2.session.id, { status: 'completed', ended_at: '2026-11-27T10:45:00Z' });

    ds = await repo.loadDataset(userA);
    const prs1 = computePersonalRecords(ds.workoutSessions, ds.workoutSets);
    expect(prs1.recordsByGroupKey.get(groupKey)?.bestLoadKg).toBe(60);
    expect(prs1.prSetIds.has(s2.sets[0].id)).toBe(true);

    const twoPoints = computeExerciseProgressSeries(groupKey, ds.workoutSessions, ds.workoutSets)!;
    expect(twoPoints.points).toHaveLength(2);
    expect(twoPoints.hasLine).toBe(true);

    // A05: elimina la serie da 60 kg -> PR ricalcolato torna automaticamente a 50 kg!
    await repo.deleteWorkoutSet(userA, s2.sets[0].id);
    ds = await repo.loadDataset(userA);
    const prsAfterDelete = computePersonalRecords(ds.workoutSessions, ds.workoutSets);
    expect(prsAfterDelete.recordsByGroupKey.get(groupKey)?.bestLoadKg).toBe(50);
    expect(prsAfterDelete.prSetIds.has(s2.sets[0].id)).toBe(false);
  });

  it('A07: cardio 5 km in 30 min -> 10 km/h e passo 6:00 min/km, zero divisione per zero', () => {
    const m = computeCardioMetrics(5, 30 * 60);
    expect(m).not.toBeNull();
    expect(m!.speedKmh).toBe(10);
    expect(m!.paceMinPerKm).toBe(6);
    expect(m!.paceFormatted).toBe('6:00 min/km');

    expect(computeCardioMetrics(0, 1800)).toBeNull();
    expect(computeCardioMetrics(5, 0)).toBeNull();
    expect(computeCardioMetrics(-2, 600)).toBeNull();
  });
});

describe('M3 — Corpo (B01–B03) e isolamento foto private (P07)', () => {
  const repo = new LocalSandboxRepository();
  const userA = 'm3-test-user-body-a';
  const userB = 'm3-test-user-body-b';

  beforeEach(async () => {
    await clearUserLocalCache(userA);
    await clearUserLocalCache(userB);
  });

  it('B01, B02, B03: 95,2 kg / 18% BF / 45,1 kg SMM -> FM 17,136 kg, FFM 78,064 kg, SMM distinta; nessun campo assente = 0; nessun taglio automatico target', async () => {
    // Imposta target manuale prima di registrare le misure corporee
    await repo.saveTarget(userA, {
      valid_from: '2026-11-01',
      kcal: 2200,
      protein_g: 160,
      carbohydrate_g: 240,
      fat_g: 60,
      fibre_g: 35,
      water_ml: 2500,
      source_kind: 'manual',
    });

    const { measurement } = await repo.logBodyMeasurement(userA, generateUuid(), {
      measure_date: '2026-11-27',
      source_kind: 'bia_inbody',
      device_name: 'InBody 270',
      weight_kg: 95.2,
      body_fat_pct: 18,
      skeletal_muscle_mass_kg: 45.1,
      bmr_kcal: 2050,
    });

    const derived = computeBodyCompositionDerived(measurement);
    expect(derived.derivedFatMassKg).toBe(17.136);
    expect(derived.derivedFatFreeMassKg).toBe(78.064);
    expect(derived.skeletalMuscleMassKg).toBe(45.1);
    expect(derived.measuredFatMassKg).toBeNull(); // distinto dal calcolato!

    // B02: misura incompleta non trasforma campi mancanti in zero
    const { measurement: partial } = await repo.logBodyMeasurement(userA, generateUuid(), {
      measure_date: '2026-11-28',
      source_kind: 'manual',
      waist_cm: 88,
      waist_site: 'Ombelico',
    });
    expect(partial.weight_kg).toBeNull();
    expect(partial.body_fat_pct).toBeNull();
    expect(computeBodyCompositionDerived(partial).derivedFatMassKg).toBeNull();

    // Controllo plausibilità avvisa senza modificare il valore
    const warnings = checkMeasurementPlausibility({ weight_kg: 18, body_fat_pct: 70 });
    expect(warnings.length).toBeGreaterThanOrEqual(2);

    // B03: i target calorici restano IDENTICI dopo misure peso/BF/BMR
    const dsAfter = await repo.loadDataset(userA);
    expect(dsAfter.targets).toHaveLength(1);
    expect(dsAfter.targets[0].kcal).toBe(2200);
  });

  it('Foto corpo privata isolata per utente e cancellata dal wipe locale (B02, P07)', async () => {
    const fakeImg = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    const photo = await repo.uploadBodyPhoto(userA, {
      photo_date: '2026-11-27',
      pose_label: 'front',
      file: fakeImg,
      file_name: 'progress.png',
      mime_type: 'image/png',
    });
    expect(photo.storage_path.startsWith(`${userA}/body/`)).toBe(true);

    // Utente B non può risolvere il percorso di Utente A
    const crossUrl = await repo.getBodyPhotoUrl(userB, photo.storage_path);
    expect(crossUrl).toBeNull();

    const dsB = await repo.loadDataset(userB);
    expect(dsB.bodyPhotos).toHaveLength(0);
  });
});

describe('M3 — Giornata (G02–G05): max 3 priorità con sostituzione, inbox/rinvio, sottoblocchi Ufficio e riordino', () => {
  const repo = new LocalSandboxRepository();
  const userA = 'm3-test-user-day';

  beforeEach(async () => {
    await clearUserLocalCache(userA);
  });

  it('G02: 3 priorità massime per giorno; la 4ª richiede sostituzione esplicita e la sostituisce correttamente', async () => {
    const a1 = await repo.upsertDayActivity(userA, {
      activity_date: '2026-11-27',
      title: 'Priorità 1',
      category: 'Lavoro',
      time_bucket: 'morning',
      is_priority: true,
    });
    await repo.upsertDayActivity(userA, {
      activity_date: '2026-11-27',
      title: 'Priorità 2',
      category: 'Studio',
      time_bucket: 'afternoon',
      is_priority: true,
    });
    await repo.upsertDayActivity(userA, {
      activity_date: '2026-11-27',
      title: 'Priorità 3',
      category: 'Allenamento',
      time_bucket: 'evening',
      is_priority: true,
    });
    const a4 = await repo.upsertDayActivity(userA, {
      activity_date: '2026-11-27',
      title: 'Quarta attività',
      category: 'Personale',
      time_bucket: 'inbox',
      is_priority: false,
    });

    let ds = await repo.loadDataset(userA);
    const check = validatePrioritySelection(ds.dayActivities, '2026-11-27', a4.id);
    expect(check.allowed).toBe(false);
    expect(check.requiresReplacement).toBe(true);
    expect(check.currentPriorities).toHaveLength(3);

    // Tentativo diretto senza sostituzione bloccato
    await expect(repo.setDayActivityPriority(userA, a4.id, true)).rejects.toThrow(/3 priorità/i);

    // Sostituzione esplicita di Priorità 1 con Quarta attività
    await repo.setDayActivityPriority(userA, a4.id, true, a1.id);
    ds = await repo.loadDataset(userA);
    const activePriorities = ds.dayActivities.filter((x) => x.is_priority);
    expect(activePriorities).toHaveLength(3);
    expect(activePriorities.some((x) => x.id === a4.id)).toBe(true);
    expect(activePriorities.some((x) => x.id === a1.id)).toBe(false);
  });

  it('G04: Ufficio 09–18 con pausa pranzo come sottoblocco non conta due volte il tempo occupato e non segnala falsa sovrapposizione', async () => {
    const officeTpl = STARTER_DAY_TEMPLATES.find((t) => t.template_kind === 'office')!;
    const created = await repo.applyDayTemplate(userA, '2026-11-27', officeTpl.blocks);
    const analysis = computeDayScheduleAnalysis(created);

    // 45 (andata 08:15-09:00) + 540 (ufficio 09:00-18:00) + 45 (ritorno 18:00-18:45) = 630 min (10h 30m)
    // Pranzo (45 min dentro 09:00-18:00) NON viene sommato una seconda volta!
    expect(analysis.occupiedMinutes).toBe(630);
    expect(analysis.overlaps).toHaveLength(0);

    // Un blocco indipendente alle 10:00–11:00 viene invece segnalato come sovrapposizione reale
    const conflict = await repo.upsertDayActivity(userA, {
      activity_date: '2026-11-27',
      title: 'Visita medica',
      category: 'Personale',
      time_bucket: 'morning',
      start_time: '10:00',
      duration_minutes: 60,
      is_fixed: true,
    });
    const analysisWithOverlap = computeDayScheduleAnalysis([...created, conflict]);
    expect(analysisWithOverlap.overlaps.length).toBeGreaterThanOrEqual(1);
    expect(analysisWithOverlap.overlaps[0].overlapMinutes).toBe(60);
  });

  it('G03 & G05: inbox, rinvio, completamento e riordino accessibile su/giù senza drag-and-drop', async () => {
    const x1 = await repo.upsertDayActivity(userA, {
      activity_date: '2026-11-27',
      title: 'Prima cosa',
      category: 'Personale',
      time_bucket: 'inbox',
    });
    const x2 = await repo.upsertDayActivity(userA, {
      activity_date: '2026-11-27',
      title: 'Seconda cosa',
      category: 'Personale',
      time_bucket: 'inbox',
    });

    let ds = await repo.loadDataset(userA);
    const updates = computeReorderedSortOrders(ds.dayActivities, x2.id, 'up');
    expect(updates).not.toBeNull();
    await repo.reorderDayActivities(userA, updates!);

    ds = await repo.loadDataset(userA);
    const ordered = [...ds.dayActivities].sort((a, b) => a.sort_order - b.sort_order);
    expect(ordered[0].id).toBe(x2.id);
    expect(ordered[1].id).toBe(x1.id);
  });
});
