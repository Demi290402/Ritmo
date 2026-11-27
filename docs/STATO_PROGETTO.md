# Stato del progetto Ritmo

Registro operativo dei requisiti, stati reali e prove eseguite. Aggiornato il **27 novembre 2026** (consegna **M1**).

> **Stato complessivo**: **M1 completata in locale e verificata nei test automatici e browser**; le prove live sul progetto Supabase cloud (Auth OAuth Google/email, Postgres RLS P01–P03 e Storage privato) sono marcate **richiede configurazione** finché non vengono inserite le credenziali reali del progetto Supabase in `.env.local` e applicate le migrazioni SQL. Le milestone **M2–M5** restano **da fare** e sono tracciate integralmente sotto.

## Legenda stati

- `da fare`: non ancora implementato
- `in sviluppo`: implementazione in corso
- `implementato`: codice/migrazione presenti, verifica parziale o da completare
- `verificato`: prova eseguita realmente con esito documentato
- `richiede configurazione`: codice/migrazioni pronti, ma verifica live dipendente da credenziali/servizi esterni non ancora collegati

## Inventario completo per milestone

| Area/requisito | Milestone | Stato nuova app | Evidenza/test eseguiti e limiti reali |
| --- | --- | --- | --- |
| Shell, stile e navigazione responsive | M1 | **verificato** | 27/11/2026 — Identità `#24563D` / `#F6F4EE`, logo R vettoriale + icone PNG native 48/180/192/512/maskable-512, 5 voci inferiori (`Oggi`, `Alimentazione`, `Allenamento`, `Corpo`, `Giornata`) + 3 accessi in alto (`Amici`, `Documenti`, `Profilo`). Verificato in browser reale a `390×844` (overflow orizzontale 0) e `1280×800` (sidebar + 2 colonne), 0 errori console, build Vite `dist/` riuscita. |
| Supabase Auth Google/email e sessione | M1 | **richiede configurazione** | 27/11/2026 — `.env.local` configurato sul progetto `ufunjxcxkvitwmeqlmmh.supabase.co` (Auth `/auth/v1/settings` risponde `200`, provider `email=true`, `google=false`). Restano da configurare sul dashboard Supabase: Redirect URLs (`http://127.0.0.1:5173/**`) e, quando pronto, provider Google OAuth. |
| Schema e isolamento dati/Storage | M1 e successive | **richiede configurazione** | 27/11/2026 — Migrazioni SQL versionate `202611270001..0003` + file unico `supabase/apply_all_m1_in_sql_editor.sql` pronti. Verifica REST su `ufunjxcxkvitwmeqlmmh` conferma che le tabelle `public.*` non sono ancora state applicate sul database remoto (`PGRST205`). Dopo l'applicazione SQL, eseguire `npm run verify:rls-live` per P01–P03 live. |
| Catalogo alimenti, ricette, ingredienti | M1 | **verificato** | 27/11/2026 — CRUD completo (aggiunta/modifica/eliminazione senza Excel), calcoli macro/costi deterministici, filtri logistici reali (`Tutti`, `Veloci`, `Senza microonde`, `Senza frigo`), conversione unità sicura (D09–D10), modifica ingrediente che ricalcola stime future lasciando invariati gli snapshot storici (I13 verificato in `tests/excel-import.test.ts`). |
| Import Excel con anteprima e conferma | M1 | **verificato** | 27/11/2026 — Parser OOXML deterministico (`fflate` + `fast-xml-parser`, protezione anti-zip-bomb, zero AI, nessuna esecuzione formule/macro). Verificato su `fixtures/private/Piano_alimentare_Demi.xlsx` contro `expected_import.json` (I01–I13 in `tests/excel-import.test.ts` e live su browser `/documenti`): 7 fogli, 31 alimenti, 26 ricette, 99 legami, 35 pasti previsti, 0 pasti consumati, 0 misure da `Progressi` vuoto, media `2135,75 kcal`, ingredienti `64,82 €`, cassa confezioni `97,51 €`, cena fuori X1 separata `25,00 €`, totale teorico `89,82 €`, speso reale `0,00 €`, annulla anteprima pulito, deduplica reimport. |
| Piano settimanale, diario e Oggi | M1 | **verificato** | 27/11/2026 — Piano reale 7×5 scambiabile per singola occorrenza, `Prossimo pasto`, `Registra come pianificato` idempotente (D01 doppio tap testato), `Modifica / Fuori casa` / `Saltato`, modifica porzione senza duplicare (D02), giorno senza log = `Non registrato` non zero kcal (D03), diario senza piano (D04), persistenza verificata dopo reload completo in browser, acqua condivisa con Giornata (G01). |
| Dispensa, confezioni e acquisti reali | M2 | da fare | Calcolo deterministico confezioni/dispensa già verificato nel dominio (D05) e visibile in anteprima Spesa M1; UI dispensa modificabile, transazioni acquisto datate, extra e sostituzioni in M2 (D06–D08, D16). |
| Budget, prezzi, negozi e mesi | M2 | da fare | D08–D13 |
| Calendario pasti e riepilogo domenicale | M2 | **implementato** | Vista calendario Mese base (D14 giorni futuri/pre-piano mai saltati) e Riepilogo settimanale (copertura giorni registrati, fino a oggi vs settimana intera) già operativi in M1; approfondimento storico mesi, pesi/acquisti e riepilogo domenicale esteso in M2 (D15). |
| Schede, sessioni, timer e storico | M3 | da fare | A01–A04 (voce di navigazione presente con stato trasparente M3, nessun dato finto). |
| Progressi esercizi, PR e cardio | M3 | da fare | A05–A07 |
| Corpo, misure, composizione e foto | M3 | da fare | B01–B03 e permessi file (nessuna stima BF da foto o correzione automatica dieta). |
| Giornata, modelli, priorità e acqua | M3 | **implementato** | Acqua in Giornata già collegata agli stessi `water_events` di Oggi (G01 verificato); attività, fasce, inbox, modelli Ufficio/Casa e fino a 3 priorità in M3 (G02–G05). |
| Profilo, target manuali e tema | M3 | **implementato** | Profilo base, fuso `Europe/Rome`, target manuali versionati con data di validità e controllo coerenza non bloccante, tema Chiaro/Scuro/Sistema già operativi in M1; gestione dispositivi notifiche, export e cancellazione account in M3/M5. |
| Archivio documenti, PDF/DOCX/testi/immagini | M4 | **implementato** | Archivio persistente base + import `.xlsx` operativi in M1; parsing PDF/DOCX/CSV/TXT/JSON e immagini con limiti in M4 (F01–F04, F08). |
| Guida PDF e target da confermare | M4 | da fare | Proposta target dal foglio Guida Excel già implementata con opt-in (I09); parser dedicato `Guida_alimentare_Demi.pdf` in M4 (F01). |
| Foto ricette e pasti | M4 | da fare | Bucket Storage privato `ritmo-media` predisposto nelle migrazioni M1; upload/download firmato e UI in M4. |
| Scontrino fotografato e conferma acquisti | M4 | da fare | Proxy AI backend opzionale + bottom sheet Verifica scontrino in M4 (F05–F07). |
| Amici, codici/link e condivisione selettiva | M4 | da fare | Schermata informativa con i 5 interruttori spenti di default; tabelle, RLS server e feed in M4 (S01–S05). |
| Applausi, commenti, copia ricette | M4 | da fare | S06–S07 |
| PWA e installazione | M5 | **implementato** | Manifest `public/manifest.webmanifest`, icone PNG native 192/512/maskable-512 e Service Worker shell `public/sw.js` predisposti in M1; prompt installazione guidata per iOS/Android e verifiche N01–N02 in M5. |
| Offline, coda idempotente e conflitti | Architettura M1, verifica M5 | **implementato** | IndexedDB isolato per utente (`ritmo_user_<userId>`), `client_mutations` con UUID server/locale e wipe al logout progettati e testati in M1; prove complete offline/conflitti O01–O06 in M5. |
| Push, promemoria e dispositivi | M5 | da fare | N02–N04 |
| Modalità ospite locale e unione al login | M5 | da fare | Isolamento, anteprima unione e nessuna perdita |
| Export Excel, backup e ripristino | M5 | da fare | E01–E03 |
| Cancella dati/account e logout pulito | M5 | **implementato** | Logout pulito con wipe IndexedDB per utente già implementato (P07); cancellazione account server con riautenticazione in M5 (E04). |
| Build finale e pubblicazione HTTPS | M5 | **richiede configurazione** | Build `dist/` e SPA fallback `_redirects` + guida in `docs/CONFIGURAZIONE_E_PUBBLICAZIONE.md` pronti; deploy su dominio HTTPS definitivo e prove R01–R03 in M5. |
| Import backup precedente, se fornito | Quando disponibile | **richiede configurazione** | Richiede file di backup JSON reale; nessuna supposizione di schema. |

## Riepilogo prove eseguite in M1 (27/11/2026)

| Comando / Prova | Ambiente | Esito | Dettaglio |
| --- | --- | --- | --- |
| `npm run typecheck` | Node v22.15.0 / TS 7.0.2 | **Superato** | 0 errori TypeScript strict su `src/` e `tests/`. |
| `npm test` | Vitest 5.1.2 + fake-indexeddb | **Superato (14/14)** | `tests/excel-import.test.ts` (I01–I13 + zip-bomb), `tests/domain-and-flows.test.ts` (D01–D05, D09–D10, D14, G01, P07), `tests/security-rls.test.ts` (static RLS/FK/Storage/P06). |
| `npm run build` | Vite 8.4.0 | **Superato** | Bundle statico `dist/` generato; verifica automatica conferma `0` occorrenze di fixture private o segreti nel bundle. |
| Test browser E2E (`http://127.0.0.1:5173/`) | Mobile `390×844` + Desktop `1280×800` | **Superato** | Upload reale `Piano_alimentare_Demi.xlsx` → anteprima esatta → conferma → Piano/Ricette/Alimenti/Spesa/Mese → Oggi registra pasto + 250 ml acqua → reload persistente → switch Utente B completamente isolato; 0 errori console, 0 overflow orizzontale. |
| `npm run verify:rls-live` (P01–P03 cloud) | Supabase cloud | **Non eseguito (richiede configurazione)** | Mancano credenziali di progetto Supabase in `.env.local` e due account cloud; script pronto all'esecuzione. |
