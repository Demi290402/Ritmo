/**
 * Script di verifica RLS live contro un progetto Supabase configurato (P01–P03).
 * Esegui con:
 *   TEST_SUPABASE_URL=... TEST_SUPABASE_PUBLISHABLE_KEY=...
 *   TEST_USER_A_EMAIL=... TEST_USER_A_PASSWORD=...
 *   TEST_USER_B_EMAIL=... TEST_USER_B_PASSWORD=...
 *   npm run verify:rls-live
 *
 * Non stampa né salva mai token o password nei log.
 */

import { createClient } from '@supabase/supabase-js';

const url = process.env.TEST_SUPABASE_URL;
const key = process.env.TEST_SUPABASE_PUBLISHABLE_KEY;
const emailA = process.env.TEST_USER_A_EMAIL;
const passA = process.env.TEST_USER_A_PASSWORD;
const emailB = process.env.TEST_USER_B_EMAIL;
const passB = process.env.TEST_USER_B_PASSWORD;

if (!url || !key || !emailA || !passA || !emailB || !passB) {
  console.error(
    'Variabili mancanti. Imposta TEST_SUPABASE_URL, TEST_SUPABASE_PUBLISHABLE_KEY, TEST_USER_A_EMAIL/PASSWORD e TEST_USER_B_EMAIL/PASSWORD.',
  );
  process.exit(2);
}

const anonClient = createClient(url, key, { auth: { persistSession: false } });
const clientA = createClient(url, key, { auth: { persistSession: false } });
const clientB = createClient(url, key, { auth: { persistSession: false } });

async function run() {
  // 1. Verifica richiesta non autenticata negata
  const { data: anonFoods, error: anonErr } = await anonClient.from('foods').select('id').limit(1);
  if (!anonErr && anonFoods && anonFoods.length > 0) {
    throw new Error('FALLITO: utente anonimo ha letto righe da public.foods');
  }
  console.log('[OK] Richiesta anonima su public.foods negata o vuota.');

  // 2. Login A e B
  const { data: authA, error: errA } = await clientA.auth.signInWithPassword({
    email: emailA,
    password: passA,
  });
  if (errA || !authA.user) throw new Error(`Login utente A fallito: ${errA?.message}`);

  const { data: authB, error: errB } = await clientB.auth.signInWithPassword({
    email: emailB,
    password: passB,
  });
  if (errB || !authB.user) throw new Error(`Login utente B fallito: ${errB?.message}`);

  const userAId = authA.user.id;
  const userBId = authB.user.id;

  // 3. A crea un alimento privato
  const { data: createdFood, error: createErr } = await clientA
    .from('foods')
    .insert({
      user_id: userAId,
      name: 'Test RLS Privato A',
      unit: 'g',
      kcal_per_100: 100,
      protein_g_per_100: 10,
      carbohydrate_g_per_100: 10,
      fat_g_per_100: 2,
      fibre_g_per_100: 1,
    })
    .select('id')
    .single();
  if (createErr || !createdFood) throw new Error(`Insert utente A fallito: ${createErr?.message}`);

  try {
    // P01: B richiede per ID la riga di A -> deve ottenere 0 righe
    const { data: leakRead } = await clientB
      .from('foods')
      .select('*')
      .eq('id', createdFood.id);
    if (leakRead && leakRead.length > 0) {
      throw new Error('P01 FALLITO: Utente B ha letto una riga privata di Utente A per ID!');
    }
    console.log('[OK] P01: Utente B non può leggere la riga privata di Utente A per ID.');

    // P02: B prova a inserire riga con user_id = A -> deve fallire
    const { error: spoofErr } = await clientB.from('foods').insert({
      user_id: userAId,
      name: 'Spoof B su A',
      unit: 'g',
      kcal_per_100: 50,
      protein_g_per_100: 1,
      carbohydrate_g_per_100: 1,
      fat_g_per_100: 1,
      fibre_g_per_100: 0,
    });
    if (!spoofErr) {
      throw new Error('P02 FALLITO: Utente B ha inserito una riga con user_id di A!');
    }
    console.log('[OK] P02a: Insert cross-user di B con user_id=A negato da RLS.');

    // P02b: B crea una ricetta e prova a collegare un ingrediente puntando al food_id di A -> deve fallire per FK composita!
    const { data: recB } = await clientB
      .from('recipes')
      .insert({ user_id: userBId, name: 'Ricetta B Test FK' })
      .select('id')
      .single();

    if (recB) {
      const { error: fkErr } = await clientB.from('recipe_ingredients').insert({
        user_id: userBId,
        recipe_id: recB.id,
        food_id: createdFood.id,
        quantity: 100,
        unit: 'g',
      });
      await clientB.from('recipes').delete().eq('id', recB.id);
      if (!fkErr) {
        throw new Error('P02b FALLITO: Utente B ha referenziato un alimento privato di Utente A!');
      }
      console.log('[OK] P02b: FK composita impedisce a B di puntare a un alimento privato di A.');
    }

    // P03: Storage privato — A carica un file, B prova a scaricarlo
    const pathA = `${userAId}/rls-test-${Date.now()}.txt`;
    const { error: upErr } = await clientA.storage
      .from('ritmo-documents')
      .upload(pathA, new Blob(['contenuto privato A'], { type: 'text/plain' }));
    if (upErr) throw new Error(`Upload Storage A fallito: ${upErr.message}`);

    const { data: dlB, error: dlBErr } = await clientB.storage
      .from('ritmo-documents')
      .download(pathA);
    await clientA.storage.from('ritmo-documents').remove([pathA]);
    if (!dlBErr && dlB) {
      throw new Error('P03 FALLITO: Utente B ha scaricato un file privato di Utente A!');
    }
    console.log('[OK] P03: Storage privato negato a Utente B.');
  } finally {
    await clientA.from('foods').delete().eq('id', createdFood.id);
    await clientA.auth.signOut();
    await clientB.auth.signOut();
  }

  console.log('\nTutte le verifiche RLS live P01–P03 sono state superate.');
}

run().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
