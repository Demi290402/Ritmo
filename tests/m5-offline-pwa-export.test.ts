import 'fake-indexeddb/auto';
import { strFromU8, unzipSync } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_REMINDER_PREFERENCES } from '../src/data/repository';
import { LocalSandboxRepository } from '../src/data/localSandboxRepository';
import {
  createVersionedBackup,
  parseAndPreviewBackup,
} from '../src/export/backupManager';
import {
  buildUserExcelWorkbookBytes,
  sanitizeExcelTextCell,
} from '../src/export/excelExporter';
import {
  clearLocalSocialHub,
  clearUserLocalCache,
  generateUuid,
  getPrivateMediaBlob,
  GUEST_LOCAL_USER_ID,
  listPendingMutations,
  listPrivateMediaEntries,
  listSyncConflicts,
  readCachedDataset,
  readGuestDatasetIfNonEmpty,
} from '../src/offline/idbStore';
import { evaluateDueReminders } from '../src/offline/pwaManager';
import {
  flushOfflineQueue,
  queueOfflineMutation,
  resolvePurchaseSyncConflict,
} from '../src/offline/syncEngine';

describe('M5 — Offline reale, coda idempotente e conflitti (O01–O05)', () => {
  const repo = new LocalSandboxRepository();
  const userA = 'm5-user-a';
  const userB = 'm5-user-b';

  beforeEach(async () => {
    await clearUserLocalCache(userA);
    await clearUserLocalCache(userB);
    await clearUserLocalCache(GUEST_LOCAL_USER_ID);
    await clearLocalSocialHub();
  });

  it('O01–O03: riapertura offline preserva il piano, coda mutazioni offline sincronizza una sola volta senza duplicati', async () => {
    // 1. Setup online: crea alimento, ricetta e piano salvato
    const food = await repo.upsertFood(userA, {
      name: 'Riso basmati',
      unit: 'g',
      kcal_per_100: 350,
      protein_g_per_100: 8,
      carbohydrate_g_per_100: 77,
      fat_g_per_100: 0.7,
      fibre_g_per_100: 1.4,
      package_price_eur: 2.5,
      package_usable_quantity: 1000,
      category: 'Cereali',
    });
    const rec = await repo.upsertRecipe(userA, {
      name: 'Riso semplice',
      category: 'Pranzo',
      servings: 1,
      is_manual_estimate: false,
      manual_kcal: null,
      manual_protein_g: null,
      manual_carbohydrate_g: null,
      manual_fat_g: null,
      manual_fibre_g: null,
      manual_estimated_cost_eur: null,
      prep_minutes: 15,
      logistics_label: 'Casa',
      requires_fridge: false,
      requires_microwave: false,
      preparation_notes: null,
      ingredients: [{ food_id: food.id, quantity: 100, unit: 'g', prep_state: 'crudo', sort_order: 0 }],
    });
    await repo.addPlannedMeal(userA, {
      plan_date: '2026-11-27',
      weekday_index: 4,
      day_context: 'Ufficio',
      slot_type: 'pranzo',
      slot_order: 2,
      scheduled_time: '13:00',
      recipe_id: rec.recipe.id,
      servings: 1,
    });

    const beforeOffline = await repo.loadDataset(userA, 'Utente A');
    expect(beforeOffline.plannedMeals).toHaveLength(1);

    // 2. Offline: accoda pasto + acqua + misura corpo + acquisto con UUID propri (O02)
    const mealMutId = generateUuid();
    const waterMutId = generateUuid();
    const bodyMutId = generateUuid();

    const q1 = await queueOfflineMutation(
      userA,
      'log_meal',
      {
        input: {
          log_date: '2026-11-27',
          slot_type: 'pranzo',
          status: 'consumed',
          source_kind: 'planned',
          servings: 1,
          title_snapshot: 'Riso semplice',
          kcal_snapshot: 350,
          protein_g_snapshot: 8,
          carbohydrate_g_snapshot: 77,
          fat_g_snapshot: 0.7,
          fibre_g_snapshot: 1.4,
          estimated_cost_eur_snapshot: 0.25,
          is_estimate: false,
        },
      },
      { mutationId: mealMutId, label: 'Pranzo offline', currentDataset: beforeOffline },
    );

    const q2 = await queueOfflineMutation(
      userA,
      'add_water',
      { dateIso: '2026-11-27', amountMl: 300, reversesEventId: null },
      { mutationId: waterMutId, label: 'Acqua +300 ml', currentDataset: q1.nextDataset },
    );

    await queueOfflineMutation(
      userA,
      'log_body_measurement',
      {
        input: {
          measure_date: '2026-11-27',
          source_kind: 'manual',
          weight_kg: 94.8,
        },
      },
      { mutationId: bodyMutId, label: 'Peso offline', currentDataset: q2.nextDataset },
    );

    // O01: riapertura offline da cache IndexedDB preserva piano e modifiche offline (nessun falso vuoto)
    const reopenedOffline = await readCachedDataset(userA);
    expect(reopenedOffline?.plannedMeals).toHaveLength(1);
    expect(reopenedOffline?.mealLogs).toHaveLength(1);
    expect(reopenedOffline?.waterEvents).toHaveLength(1);
    expect(reopenedOffline?.bodyMeasurements).toHaveLength(1);
    expect(await listPendingMutations(userA)).toHaveLength(3);

    // O03: simula retry/invio già riuscito sul server prima del flush della coda
    await repo.logMeal(userA, mealMutId, {
      log_date: '2026-11-27',
      slot_type: 'pranzo',
      status: 'consumed',
      source_kind: 'planned',
      servings: 1,
      title_snapshot: 'Riso semplice',
      kcal_snapshot: 350,
      protein_g_snapshot: 8,
      carbohydrate_g_snapshot: 77,
      fat_g_snapshot: 0.7,
      fibre_g_snapshot: 1.4,
      estimated_cost_eur_snapshot: 0.25,
      is_estimate: false,
    });

    // Riconnessione: flush coda completa — nessuna duplicazione su mealMutId!
    const flushRes = await flushOfflineQueue({
      userId: userA,
      activeSessionUserId: userA,
      isOnline: true,
      repository: repo,
      checkPurchaseRevision: (pid, rev) => repo.checkPurchaseRevision(userA, pid, rev),
    });

    expect(flushRes.synced).toBe(3);
    expect(flushRes.remaining).toBe(0);
    expect(flushRes.conflicts).toBe(0);
    expect(await listPendingMutations(userA)).toHaveLength(0);

    const syncedDs = await repo.loadDataset(userA);
    expect(syncedDs.mealLogs).toHaveLength(1); // O03: zero duplicati!
    expect(syncedDs.waterEvents).toHaveLength(1);
    expect(syncedDs.bodyMeasurements).toHaveLength(1);
  });

  it('O04: due dispositivi modificano lo stesso acquisto -> conflitto esplicito senza perdita dati e risoluzione rettifica', async () => {
    const created = await repo.recordPurchase(userA, generateUuid(), {
      purchase_date: '2026-11-27',
      store_name: 'Esselunga',
      purchase_kind: 'grocery',
      total_eur: 20.0,
      items: [
        {
          food_id: null,
          food_name_snapshot: 'Spesa base',
          item_category: 'extra',
          quantity: 1,
          unit: 'pz',
          line_total_eur: 20.0,
          add_to_pantry: false,
        },
      ],
    });
    const dsAtRev1 = await repo.loadDataset(userA);
    expect(created.purchase.revision).toBe(1);

    // Dispositivo 2 (server) modifica lo stesso acquisto portandolo a 24,50 € (revision 2)
    await repo.updatePurchase(userA, created.purchase.id, {
      store_name: 'Esselunga',
      total_eur: 24.5,
      notes: 'Aggiornato da dispositivo 2',
    });

    // Dispositivo 1 era offline su revision 1 e modifica l'importo a 26,00 €
    await queueOfflineMutation(
      userA,
      'update_purchase',
      {
        purchaseId: created.purchase.id,
        input: {
          purchase_date: '2026-11-27',
          store_name: 'Esselunga',
          total_eur: 26.0,
          notes: 'Modifica offline dispositivo 1',
        },
      },
      {
        entityId: created.purchase.id,
        expectedRevision: 1,
        label: 'Modifica Esselunga',
        currentDataset: dsAtRev1,
        persistOptimisticCache: false,
      },
    );

    const flush = await flushOfflineQueue({
      userId: userA,
      activeSessionUserId: userA,
      isOnline: true,
      repository: repo,
      checkPurchaseRevision: (pid, rev) => repo.checkPurchaseRevision(userA, pid, rev),
    });

    expect(flush.conflicts).toBe(1);
    expect(flush.synced).toBe(0);

    const conflicts = await listSyncConflicts(userA);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].local_expected_revision).toBe(1);
    expect(conflicts[0].server_revision).toBe(2);

    // Verifica che il server NON sia stato sovrascritto silenziosamente
    const beforeResolve = await repo.loadDataset(userA);
    expect(beforeResolve.purchases[0].total_eur).toBe(24.5);

    // Risolve conservando server + registrando rettifica esplicita (+1,50 €)
    await resolvePurchaseSyncConflict({
      userId: userA,
      conflict: conflicts[0],
      strategy: 'save_both_adjustment',
      repository: repo,
    });

    expect(await listSyncConflicts(userA)).toHaveLength(0);
    expect(await listPendingMutations(userA)).toHaveLength(0);
    const afterResolve = await repo.loadDataset(userA);
    expect(afterResolve.purchases).toHaveLength(2);
    const adjustment = afterResolve.purchases.find((p) => p.purchase_kind === 'adjustment');
    expect(adjustment?.total_eur).toBe(1.5);
    expect(adjustment?.linked_purchase_id).toBe(created.purchase.id);
  });

  it('O05: sessione scaduta o utente diverso mette in pausa la coda senza inviare come altro utente', async () => {
    const dsA = await repo.loadDataset(userA);
    await queueOfflineMutation(
      userA,
      'add_water',
      { dateIso: '2026-11-27', amountMl: 500, reversesEventId: null },
      { label: 'Acqua Utente A', currentDataset: dsA },
    );

    // Sessione scaduta (null)
    const pausedNull = await flushOfflineQueue({
      userId: userA,
      activeSessionUserId: null,
      isOnline: true,
      repository: repo,
    });
    expect(pausedNull.pausedForAuth).toBe(true);
    expect(pausedNull.synced).toBe(0);
    expect(pausedNull.remaining).toBe(1);

    // Tentativo mentre è loggato Utente B
    const pausedWrongUser = await flushOfflineQueue({
      userId: userA,
      activeSessionUserId: userB,
      isOnline: true,
      repository: repo,
    });
    expect(pausedWrongUser.pausedForAuth).toBe(true);
    expect(pausedWrongUser.synced).toBe(0);

    // Utente B non riceve NULLA e Utente A non perde la coda
    const dsB = await repo.loadDataset(userB);
    expect(dsB.waterEvents).toHaveLength(0);
    expect(await listPendingMutations(userA)).toHaveLength(1);
  });
});

describe('M5 — Export Excel, Backup JSON ripristinabile, Cancellazione, Push e Ospite (E01–E04, N04)', () => {
  const repo = new LocalSandboxRepository();
  const userA = 'm5-export-a';
  const userRestored = 'm5-restore-b';

  beforeEach(async () => {
    await clearUserLocalCache(userA);
    await clearUserLocalCache(userRestored);
    await clearUserLocalCache(GUEST_LOCAL_USER_ID);
    await clearLocalSocialHub();
  });

  it('E01: export Excel genera OOXML leggibile e neutralizza formule (=, +, -, @) come puro testo', async () => {
    expect(sanitizeExcelTextCell('=HYPERLINK("http://evil.example","Apri")')).toBe(
      '\'=HYPERLINK("http://evil.example","Apri")',
    );
    expect(sanitizeExcelTextCell(' +1+1')).toBe("' +1+1");
    expect(sanitizeExcelTextCell('@SUM(A1:A9)')).toBe("'@SUM(A1:A9)");
    expect(sanitizeExcelTextCell('Petto di pollo')).toBe('Petto di pollo');

    await repo.upsertFood(userA, {
      name: '=CMD|\' /C calc\'!A0',
      unit: 'g',
      kcal_per_100: 110,
      protein_g_per_100: 23,
      carbohydrate_g_per_100: 0,
      fat_g_per_100: 1.5,
      fibre_g_per_100: 0,
      package_price_eur: 4.5,
      package_usable_quantity: 400,
      category: 'Proteine',
      notes: '+HYPERLINK("https://esempio.it")',
    });

    const ds = await repo.loadDataset(userA, 'Test Export');
    const xlsxBytes = buildUserExcelWorkbookBytes(ds, '2026-11-27T12:00:00Z');
    const entries = unzipSync(xlsxBytes);

    expect(entries['xl/workbook.xml']).toBeDefined();
    expect(entries['xl/worksheets/sheet1.xml']).toBeDefined();
    expect(entries['xl/worksheets/sheet2.xml']).toBeDefined();

    const foodsSheetXml = strFromU8(entries['xl/worksheets/sheet2.xml']);
    // Nessun nodo formula <f> nel foglio e stringhe pericolose prefissate con apice XML (&apos;)
    expect(foodsSheetXml).not.toContain('<f>');
    expect(foodsSheetXml).toContain('&apos;=CMD|');
    expect(foodsSheetXml).toContain('&apos;+HYPERLINK');
  });

  it('E02–E03: backup JSON completo con media, anteprima ripristino, social spenti e zero duplicati ripetendo il ripristino', async () => {
    const food = await repo.upsertFood(userA, {
      name: 'Yogurt greco',
      unit: 'g',
      kcal_per_100: 59,
      protein_g_per_100: 10,
      carbohydrate_g_per_100: 3.6,
      fat_g_per_100: 0.4,
      fibre_g_per_100: 0,
      package_price_eur: 1.29,
      package_usable_quantity: 170,
      category: 'Latticini',
    });
    const rec = await repo.upsertRecipe(userA, {
      name: 'Coppa yogurt',
      category: 'Spuntino',
      servings: 1,
      is_manual_estimate: false,
      manual_kcal: null,
      manual_protein_g: null,
      manual_carbohydrate_g: null,
      manual_fat_g: null,
      manual_fibre_g: null,
      manual_estimated_cost_eur: null,
      prep_minutes: 5,
      logistics_label: 'Frigo',
      requires_fridge: true,
      requires_microwave: false,
      preparation_notes: null,
      ingredients: [{ food_id: food.id, quantity: 170, unit: 'g', prep_state: 'pronto', sort_order: 0 }],
    });
    const photoBlob = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], {
      type: 'image/png',
    });
    await repo.uploadRecipePhoto(userA, rec.recipe.id, photoBlob, 'coppa.png', 'image/png');
    await repo.upsertSocialProfile(userA, { username: 'alice_bkp', display_name: 'Alice' });
    await repo.updateSharingPreferences(userA, { share_recipes_photos: true });

    const dsA = await repo.loadDataset(userA);
    const mediaEntries = await listPrivateMediaEntries(userA);
    expect(mediaEntries.length).toBe(1);

    // Backup leggero dichiara esplicitamente media esclusi
    const lightBackup = await createVersionedBackup({
      dataset: dsA,
      includeMedia: false,
    });
    expect(lightBackup.includes_media).toBe(false);
    expect(lightBackup.media_declaration).toContain('media esclusi');
    expect(lightBackup.media).toHaveLength(0);

    // Backup completo include media
    const fullBackup = await createVersionedBackup({
      dataset: dsA,
      includeMedia: true,
      mediaEntries,
    });
    expect(fullBackup.includes_media).toBe(true);
    expect(fullBackup.media).toHaveLength(1);

    // Anteprima + ripristino su account pulito (E02)
    const emptyTarget = await repo.loadDataset(userRestored);
    const preview1 = parseAndPreviewBackup(JSON.stringify(fullBackup), emptyTarget);
    expect(preview1.backup.counts.foods).toBe(1);
    expect(preview1.backup.counts.recipes).toBe(1);
    expect(preview1.backup.counts.mediaFiles).toBe(1);
    expect(preview1.newCountsIfMerge.foods).toBe(1);

    const res1 = await repo.restoreFromBackup(userRestored, preview1.backup, 'replace');
    expect(res1.mediaRestored).toBe(1);

    const restoredDs = await repo.loadDataset(userRestored);
    expect(restoredDs.foods).toHaveLength(1);
    expect(restoredDs.foods[0].user_id).toBe(userRestored);
    expect(restoredDs.recipes).toHaveLength(1);
    expect(restoredDs.recipes[0].image_storage_path?.startsWith(`${userRestored}/`)).toBe(true);
    // Media binario effettivamente ripristinato sotto il proprietario target
    const restoredBlob = await getPrivateMediaBlob(
      userRestored,
      restoredDs.recipes[0].image_storage_path!,
    );
    expect(restoredBlob).not.toBeNull();
    // Condivisioni sociali NON riattivate al ripristino (SPEC §13)
    expect(restoredDs.sharingPreferences.share_recipes_photos).toBe(false);
    expect(restoredDs.sharingPreferences.share_workouts_pr).toBe(false);

    // E03: ripete ripristino in modalità merge -> 0 nuovi elementi, nessun duplicato
    const preview2 = parseAndPreviewBackup(JSON.stringify(fullBackup), restoredDs);
    expect(preview2.newCountsIfMerge.foods).toBe(0);
    expect(preview2.newCountsIfMerge.recipes).toBe(0);

    const res2 = await repo.restoreFromBackup(userRestored, preview2.backup, 'merge');
    expect(res2.addedSummary.foods).toBe(0);
    expect(res2.addedSummary.recipes).toBe(0);

    const afterSecondRestore = await repo.loadDataset(userRestored);
    expect(afterSecondRestore.foods).toHaveLength(1);
    expect(afterSecondRestore.recipes).toHaveLength(1);
  });

  it('E04: distingue cancellazione dati applicativi da cancellazione intero account e richiede conferma esplicita', async () => {
    await repo.upsertFood(userA, {
      name: 'Avena',
      unit: 'g',
      kcal_per_100: 370,
      protein_g_per_100: 13,
      carbohydrate_g_per_100: 60,
      fat_g_per_100: 7,
      fibre_g_per_100: 10,
      package_price_eur: 1.5,
      package_usable_quantity: 500,
      category: 'Cereali',
    });

    await expect(repo.purgeUserAppData(userA, 'SBAGLIATA')).rejects.toThrow(/ELIMINA DATI/);

    const purged = await repo.purgeUserAppData(userA, 'ELIMINA DATI');
    expect(purged.purged_app_data).toBe(true);
    expect(purged.account_retained).toBe(true);

    const dsAfterPurge = await repo.loadDataset(userA);
    expect(dsAfterPurge.foods).toHaveLength(0);

    await expect(
      repo.deleteUserAccount(userA, { confirmationPhrase: 'NO' }),
    ).rejects.toThrow(/ELIMINA ACCOUNT/);

    const deleted = await repo.deleteUserAccount(userA, { confirmationPhrase: 'ELIMINA ACCOUNT' });
    expect(deleted.deleted_account).toBe(true);
    expect(await readCachedDataset(userA)).toBeNull();
  });

  it('Modalità ospite isolata + rilevazione e unione senza duplicati al login', async () => {
    // Ospite crea dati nel proprio DB isolato
    await repo.upsertFood(GUEST_LOCAL_USER_ID, {
      name: 'Mela ospite',
      unit: 'g',
      kcal_per_100: 52,
      protein_g_per_100: 0.3,
      carbohydrate_g_per_100: 14,
      fat_g_per_100: 0.2,
      fibre_g_per_100: 2.4,
      package_price_eur: 2.0,
      package_usable_quantity: 1000,
      category: 'Frutta',
    });
    await repo.recordWaterEvent(GUEST_LOCAL_USER_ID, generateUuid(), '2026-11-27', 250);

    const candidate = await readGuestDatasetIfNonEmpty();
    expect(candidate).not.toBeNull();
    expect(candidate?.foods).toHaveLength(1);

    // Account autenticato parte isolato (non vede i dati ospite prima dell'unione)
    const beforeMerge = await repo.loadDataset(userRestored);
    expect(beforeMerge.foods).toHaveLength(0);

    // Conferma unione ospite -> account target + wipe guest DB
    const guestBackup = await createVersionedBackup({ dataset: candidate!, includeMedia: true });
    await repo.restoreFromBackup(userRestored, guestBackup, 'merge');
    await clearUserLocalCache(GUEST_LOCAL_USER_ID);

    const afterMerge = await repo.loadDataset(userRestored);
    expect(afterMerge.foods).toHaveLength(1);
    expect(afterMerge.foods[0].user_id).toBe(userRestored);
    expect(afterMerge.waterEvents).toHaveLength(1);
    expect(await readGuestDatasetIfNonEmpty()).toBeNull();
  });

  it('N04: scheduler promemoria rispetta fuso orario, testo discreto e deduplica per occorrenza', () => {
    const prefs = {
      ...DEFAULT_REMINDER_PREFERENCES,
      meals_enabled: true,
      meal_times: { ...DEFAULT_REMINDER_PREFERENCES.meal_times, pranzo: '13:00' },
      water_enabled: true,
      water_times: ['13:00'],
      sunday_summary_enabled: true,
      sunday_summary_time: '19:30',
      discreet_lockscreen_text: true,
    };

    // 2026-11-27 12:00 UTC = 13:00 Europe/Rome (CET, +1)
    const tick = new Date('2026-11-27T12:00:00Z');
    const delivered = new Set<string>();

    const firstPass = evaluateDueReminders(prefs, 'Europe/Rome', tick, delivered);
    expect(firstPass).toHaveLength(2); // meal:pranzo + water:13:00
    // Testo discreto (nessun peso o caloria esposta sulla schermata di blocco)
    for (const item of firstPass) {
      expect(item.body.toLowerCase()).not.toContain('kg');
      expect(item.body.toLowerCase()).not.toContain('kcal');
      delivered.add(item.occurrenceKey);
    }

    // Secondo tick allo stesso minuto -> 0 duplicati
    const secondPass = evaluateDueReminders(prefs, 'Europe/Rome', tick, delivered);
    expect(secondPass).toHaveLength(0);
  });
});
