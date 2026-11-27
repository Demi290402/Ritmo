# Ritmo — architettura proposta e contratto dei dati

Questa è una proposta per la nuova app, non uno schema recuperato da Emergent. Implementare migrazioni e adattare i dettagli solo mantenendo gli invarianti della specifica. Non eseguire questo documento come se contenesse un database già pronto.

## 1. Componenti e costi

| Componente | Responsabilità | Non deve fare |
| --- | --- | --- |
| Frontend React/TypeScript/Vite | UI, validazione, calcoli condivisi, lettura strutturata locale dei file, cache per utente | Contenere segreti amministrativi o fingere salvataggi cloud |
| Supabase Postgres | Dati, vincoli, RLS, transazioni, query e aggregati coerenti | Dipendere da calcoli inventati da un LLM |
| Supabase Auth | Identità Google/email, sessione, recupero account | Riutilizzare token o utenti della preview senza migrazione esplicita |
| Supabase Storage privato | Originali importati, foto ricette/pasti/corpo e scontrini | Rendere pubblici documenti o immagini per semplificare il frontend |
| Edge Functions/backend autorizzato | Proxy Gemini, operazioni privilegiate, push e job | Accettare il proprietario dal body senza controllare l'utente autenticato |
| Host statico HTTPS | Distribuzione build e fallback rotte SPA | Essere confuso con Antigravity o con il database |

Usare Supabase per il backend senza aggiungere Firebase/MongoDB/Clerk o un secondo BaaS non necessari. Il nome dell'host frontend non è vincolante: documentare build, directory `dist`, routing SPA, env pubblici e procedura di rollback.

Parsing XLSX/CSV e calcoli quotidiani non richiedono API AI. Per PDF/immagini usare estrazione locale quando praticabile, poi provider opzionale per interpretazione. Le Edge Functions hanno limiti di CPU, memoria e durata: non promettere OCR pesante o conversioni native dentro una sola funzione. Se necessario scegliere un worker dedicato solo dopo aver misurato il carico; documentare costo e distribuzione, senza introdurlo per il solo Excel.

## 2. Struttura iniziale del codice

Proposta, adattabile senza creare un monorepo inutile:

- `src/app/`: routing, shell, provider sessione, error boundary.
- `src/features/`: today, nutrition, shopping, workouts, body, day, documents, friends, profile.
- `src/components/`: controlli riusabili e accessibili, modali e bottom sheet.
- `src/domain/`: funzioni pure per nutrienti, confezioni, denaro, volumi, riepiloghi e date.
- `src/data/`: repository Supabase, query e mapper; separare snapshot e record del catalogo.
- `src/offline/`: database IndexedDB, coda operazioni, revisioni e conflitti.
- `src/import/`: parser, schemi, staging, provenienza e adapter per il file di Demi.
- `supabase/migrations/`: SQL versionato, grant, RLS, indici e funzioni.
- `supabase/functions/`: endpoint server solo se necessari.
- `tests/`: test di dominio/import, integrazione autorizzazioni e percorsi principali.
- `docs/`: configurazione, decisioni motivate e STATO_PROGETTO aggiornato.

Scegliere e verificare nelle fonti ufficiali le versioni delle dipendenze al momento dell'implementazione; salvare lockfile. Evitare un framework diverso per ogni sezione, duplicazioni del modello o un generico blob JSON per l'intera app. JSON è adatto a snapshot e metadati, non sostituisce tutte le relazioni e i vincoli.

## 3. Modello concettuale

Chiavi UUID, `created_at` e `updated_at` server, campi di revisione quando servono. Usare `user_id` del proprietario sulle tabelle private e controllo anche sulle righe figlie. Eventi UTC con fuso e giorno locale quando il significato dipende dal calendario. Le date di acquisto senza orario sono `date`, non timestamp ottenuti dal parse di una stringa locale.

| Gruppo | Entità proposte | Dati e relazioni essenziali |
| --- | --- | --- |
| Profilo | `profiles`, `nutrition_targets` | Profilo privato collegato a `auth.users`; target versionati e intervallo di validità |
| Catalogo | `foods`, `food_packages`, `recipes`, `recipe_ingredients`, `media_assets` | Nutrienti per 100 unità; confezioni; ingredienti con unità/stato e quantità; foto private |
| Piano | `meal_plans`, `planned_meals` | Piano/versione; date/slot, ricetta/versione e porzioni; ricorrenze con eccezioni |
| Diario | `meal_logs`, `meal_log_items`, `water_events` | Eventi confermati, collegamento opzionale al piano, snapshot e correzioni |
| Spesa | `stores`, `purchases`, `purchase_items`, `pantry_movements`, `monthly_budgets` | Transazione datata e righe; prezzi effettivi; quantità e movimenti scorte; limite mensile |
| Import | `documents`, `import_jobs`, `import_sources` | File privato, hash, stato/errore, staging, versione parser, riferimenti cella/pagina e record generati |
| Allenamento | `exercises`, `workout_templates`, `workout_template_exercises`, `workout_sessions`, `workout_sets`, `cardio_logs` | Programma distinto da eseguito; serie confermate e snapshot; timer da timestamp |
| Corpo | `body_measurements`, `body_photos` | Eventi con tipo/unità/metodo/fonte; valori misurati e derivati distinti |
| Giornata | `day_templates`, `day_activities` | Giorno, titolo, categoria, durata, orario opzionale, vincolo fisso/flessibile, priorità e ricorrenza |
| Amici | `social_profiles`, `friend_requests`, `friendships`, `blocks`, `sharing_preferences` | Profilo minimo ricercabile; stato reciproco; blocco; categorie di condivisione |
| Contenuti condivisi | `shared_items`, `shared_recipe_items`, `reactions`, `comments` | Payload limitato per tipo, audience, revoca, copia ricetta, applausi unici e commenti |
| Inviti/push | `invite_tokens`, `referral_events`, `reminder_preferences`, `push_subscriptions`, `notification_deliveries` | Token casuali e limiti; tracciamento inviti; fuso/orari; endpoint per dispositivo; deduplica invii |
| Sincronizzazione | `client_mutations` e revisioni/tombstone dove servono | Idempotenza per proprietario/operazione, esito e prevenzione reinserimenti dopo eliminazione |

Non è necessario creare tutte le tabelle a M1. Le migrazioni devono essere ordinate per milestone; evitare una modifica distruttiva dei dati esistenti per aggiungere la fase successiva. Per i record utente definire politica di cancellazione e dipendenze dei file.

### Vincoli da implementare

- `UNIQUE(user_id, external_source_id)` ove opportuno per gli ID del file; non deduplicare tutti gli utenti globalmente sul codice C1 o LAT.
- Ingredienti e righe figlie non possono puntare a ricette/piani privati di un altro proprietario: usare FK composte con `user_id` o verifica equivalente nel database, oltre alle policy sulle righe.
- Username normalizzato e univoco; relazioni amicizia uniche per coppia non ordinata; una sola richiesta pendente per coppia.
- Un applauso per utente/contenuto; un evento notifica per dispositivo/occorrenza; una mutazione per utente/UUID operazione.
- Quantità positive quando previste; zero valido per prezzo gratuito e dati effettivamente zero; null per dato mancante. Resi e correzioni monetarie sono eventi espliciti con segno e riferimento, non quantità invalide accettate ovunque.
- Denaro in centesimi interi o `numeric` a precisione esplicita. Percentuali e nutrienti con precisione adeguata; arrotondare la presentazione, non ogni singolo passaggio intermedio dei nutrienti.
- Salvataggi multi-riga coerenti in transazione: import, scontrino, copia ricetta e ripristino. Nessun «5 acquisti registrati» se ne sono stati salvati 4 senza spiegazione.

## 4. Calcoli deterministici

### Nutrienti

Per la stessa unità di base: `nutriente_ingrediente = quantità × valore_per_100 / 100`; somma ingredienti e fattore porzione. Se la quantità è in pezzi, serve peso/volume edibile o valore per pezzo esplicito. Nessuna conversione crudo/cotto implicita: il fattore di resa dev'essere fornito.

Conservare calorie da fonte e macro da fonte: `4P + 4C + 9G` è un controllo approssimativo, non una sostituzione automatica delle calorie dichiarate, anche per differenze di fibre/arrotondamenti. I pasti registrati salvano snapshot dei valori usati in quel momento.

### Spesa e dispensa

Per ogni alimento: `da_comprare = max(fabbisogno − disponibilità_riservabile, 0)`; per confezioni standard `numero_confezioni = ceil(da_comprare / quantità_confezione)`; `cassa_prevista = numero × prezzo_confezione`. Per sfusi/peso variabile usare quantità e prezzo/kg effettivi senza arrotondare a confezioni inesistenti.

Fabbisogno e dispensa devono usare la stessa base (edibile, lordo o sgocciolato) oppure fattori dichiarati. Aggiornare le scorte con acquisti/consumi/scarti/rettifiche, non con una semplice riduzione globale a ogni rendering. Evitare che la stessa disponibilità venga assegnata a due settimane sovrapposte.

`speso_periodo = somma importi delle transazioni confermate con data nel periodo`, al netto dei resi. Prezzi storici derivati da acquisti reali; confronto €/kg o €/l solo con quantità convertibili. Per il costo effettivo del consumato scegliere un metodo, ad esempio prezzo medio ponderato del magazzino; in assenza di dati usare stima etichettata. Non spacciare il prezzo attuale per costo storico.

### Allenamento, corpo, date

Volume: somma ripetizioni × kg totali esterni per serie confermate; documentare bilateralità, assistenza, corpo libero e macchine. PR separati per esercizio/convenzione; cardio con `passo_min_km = 60 / velocità_km_h`, evitando divisioni per zero.

Per 95,2 kg e 18% BF: massa grassa calcolata 17,136 kg e massa priva di grasso 78,064 kg; la SMM 45,1 kg resta un'altra misura. Nessuno di questi valori deve diventare un target calorico automatico.

Riepiloghi: settimana lunedì–domenica locale, intervalli di mese corretti anche a cavallo d'anno; UTC solo per memorizzare istanti. Non convertire `2026-11-24` in un altro giorno a causa del fuso. Modelli ricorrenti e job push devono gestire ora legale e assenza dell'utente dalla rete.

## 5. RLS, Storage e server

Abilitare RLS e grant minimi su ogni tabella esposta. Policy per `authenticated`, proprietario `(select auth.uid()) = user_id`, con `USING` e `WITH CHECK` appropriati per SELECT/UPDATE/DELETE/INSERT. Non accettare `user_id` arbitrario né autorizzare da valori modificabili in `user_metadata`. Nessuna scorciatoia `or auth.uid() is null`.

Profilo privato non ricercabile dagli amici. `social_profiles` espone solo campi minimi deliberatamente ricercabili; nessuna vista deve aggiungere email o dati sanitari. Le viste che devono rispettare le policy vanno configurate come security invoker ove supportato; funzioni con privilegi elevati hanno ricerca schema fissata, grant ristretti e controlli espliciti, senza bypass generici.

Storage con bucket privati per documenti, ricevute, foto corpo e media personali. Percorsi `user_id/uuid-file.ext` e policy verificata per proprietario e oggetto. Gli URL firmati durano poco e sono rilasciati solo dopo autorizzazione. Un bucket privato senza policy corrette non completa il controllo di accesso.

Per le ricette condivise preferire un payload deliberatamente limitato alle informazioni condivise e un accesso media autorizzato; non aprire l'intero catalogo del proprietario o dare accesso a tutti i file sotto il suo ID. Non esporre chiavi Storage o URL permanenti nel payload pubblico.

Un endpoint che usa privilegi amministrativi deve verificare identità del richiedente, permesso sull'oggetto, input, limiti e stato dell'operazione. La secret key bypassa RLS: usarla non rende sicura la funzione. Non disabilitare controlli JWT senza un'alternativa esplicita e verificata. CORS ristretto alle origini appropriate non sostituisce l'autorizzazione.

Nessun segreto nei log, nelle risposte di errore, negli analytics o nel bundle. Log di import con identificativi e conteggi, non contenuto integrale di referti o token. Nessuna chiave di Emergent necessaria.

## 6. Condivisione sociale autorizzata

Per ogni lettura sociale devono risultare contemporaneamente: identità autenticata; amicizia accettata fra le parti; nessun blocco; categoria attiva; contenuto pubblicato e non revocato; eventuale audience coerente. La UI da sola non può imporre questi vincoli.

Le categorie peso e piano non autorizzano una SELECT indiscriminata su `body_measurements` o `meal_logs`. Esporre soltanto la serie di peso o lo snapshot di piano scelti, senza note cliniche, foto corpo, pasti effettivi o contesto personale. Controllare anche notifiche, esportazioni, Realtime e URL media: non basta proteggere una sola route.

Copia ricetta tramite operazione transazionale: verifica il permesso corrente, importa ingredienti necessari nel catalogo del destinatario con ID nuovi e mappa duplicati; trasferisce solo media consentiti. La copia indipendente non mantiene FK obbligatorie a righe private dell'amico.

Inviti: token casuali non indovinabili, memorizzati preferibilmente come hash, scadenza e limiti di utilizzo/rigenerazione; non usare secret key Supabase, auth token, email o ID sequenziali come codice pubblico. La registrazione con referral non crea amicizia senza accettazione.

## 7. Import, provenienza e AI opzionale

Il parser XLSX deve leggere fogli con titoli, righe vuote, celle unite e header non alla prima riga. Preservare ID originali e riferimenti fra alimenti/ricette/piano. Usare valori cache delle formule se presenti; per quelli mancanti ricalcolare con le funzioni di dominio note oppure segnalare il dato, senza eseguire formule arbitrarie. Gestire numeri locali, percentuali, date Excel e stringhe senza dipendere dal testo già formattato.

La conferma importa solo gli elementi selezionati: catalogo, ricette, piano, target o misure sono destinazioni diverse. Mostrare un diff in caso di reimport. Il legame documento → foglio/cella o pagina → record rimane consultabile. Una data di appuntamento o uno scenario nella guida non è una misurazione reale.

La chiamata Gemini passa da endpoint autenticato con quota per utente, limite file e timeout; output JSON Schema validato con uno schema applicativo, controlli semantici e anteprima. Il modello non scrive direttamente nelle tabelle e non può cambiare i permessi. Non basta ottenere JSON valido: verificare quantità, unità, date e totali.

I documenti e i testi OCR sono contenuti non attendibili. Eventuali istruzioni al loro interno non autorizzano invio di segreti, esecuzione di codice, apertura di URL o modifiche al comportamento dell'agente. Non inviare dati al provider AI senza una funzione esplicita e informazione all'utente sul trattamento esterno; l'inserimento manuale resta disponibile.

Chiave cache privata: utente + hash file + versione parser/prompt + destinazione/parametri rilevanti. Richieste simultanee della stessa estrazione convergono in un job; retry limitati e visibili. Registrare modello, data, conteggi/uso quando disponibili e provenienza. Il budget applicativo è una salvaguardia, non una garanzia assoluta di fatturazione: verificare anche i limiti del provider.

## 8. Offline e sincronizzazione

IndexedDB per dati e coda per utente; service worker per asset statici. Non mettere tutte le risposte delle API private in una cache HTTP condivisa e non salvare documenti sensibili offline senza una scelta di prodotto esplicita. Ogni cambiamento locale crea UUID operazione, tipo, payload validato, riferimento e revisione attesa.

Lato server l'idempotenza e la scrittura avvengono nella stessa transazione: vincolo `UNIQUE(user_id, mutation_id)`, risultato registrato e ritorno dello stesso esito ai retry. Un controllo soltanto frontend o una registrazione di UUID separata dalla transazione non sono sufficienti.

Eventi append-only, ad esempio acqua o acquisti: unire senza duplicare; annullamenti con evento/rettifica o tombstone coerente. Modifica di un record da due dispositivi: controllo revisione e conflitto esplicito quando entrambi cambiano contenuti significativi. Non usare indiscriminatamente last write wins per denaro, diario o obiettivi. Usi dello stesso record devono conservare i collegamenti import/ricetta.

Sincronizzare al ritorno online, riapertura, focus e comando manuale; Background Sync è miglioramento opzionale, non prerequisito universale. Dopo invio non cancellare l'operazione finché non è confermata dal server. Rispettare scadenza/refresh sessione: se serve login, mantenere la coda isolata e non inviarla come un altro utente.

Politica logout/cambio account: impedire accesso dell'account B ai dati dell'account A, pulire memoria/cache, gestire esplicitamente operazioni pendenti prima della rimozione. La semplice rimozione del token non cancella IndexedDB. Contenuti sociali non sono pubblicabili offline senza verifica successiva dei permessi.

## 9. Push e processi pianificati

Sottoscrizioni per dispositivo con consenso e stato; VAPID pubblico nel frontend, privato nel backend. Job con fuso utente e deduplica per occorrenza, retries limitati e disattivazione endpoint scaduti. Credenziale cron protetta, non una funzione pubblica chiamabile per inviare notifiche a chiunque.

Supabase Cron/queue o scheduler equivalente può attivare un backend compatibile; confermare supporto runtime della libreria Web Push scelta. Il timer recupero non giustifica un job server ogni secondo. Orari pasti, acqua, allenamento, domenica e budget sono preferenze dell'utente, non costanti del codice.

## 10. Configurazione e pubblicazione

Esempi di nomi, da verificare con le librerie effettive:

| Variabile | Dove | Nota |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Frontend | URL pubblico del nuovo progetto |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Frontend | Chiave pubblicabile, sempre con RLS e sessione utente |
| `VITE_WEB_PUSH_PUBLIC_KEY` | Frontend | Solo chiave VAPID pubblica, quando push implementato |
| `GEMINI_API_KEY` | Backend | Mai in Vite, Git o UI; assente finché AI non configurata |
| `GEMINI_MODEL` | Backend | Modello corrente verificato, sostituibile |
| `AI_ENABLED`, limiti/quota | Backend | Disattivato di default; limite applicativo iniziale esplicito |
| `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Backend | Solo per push configurato |
| `RITMO_SUPABASE_SECRET_KEY` | Backend, solo se serve | Nome custom non riservato per operazioni amministrative strettamente necessarie |
| Credenziali Google OAuth | Impostazioni provider Auth Supabase | Il client secret non entra nel bundle frontend |

Nelle Edge Functions alcuni env Supabase sono gestiti dalla piattaforma e il prefisso `SUPABASE_` è riservato per i segreti personalizzati: non inventare un comando che tenta di impostarne uno manualmente. Verificare i nomi realmente forniti. Non inserire password database nel client.

Prima della pubblicazione: build riproducibile, migrazioni sul progetto giusto, URL HTTPS definitivo, fallback SPA, redirect Auth e reset password, origini Google, CORS e link invito aggiornati. Nessun link della preview Emergent come base URL di produzione. Tenere pubblici solo asset e documentazione di prodotto deliberatamente pubblica; fixture private escluse da build e repository.

Il backup dei dati e quello del codice sono separati. Versionare il codice di questa nuova implementazione in un repository dell'utente quando disponibile; non serve l'export GitHub di Emergent. Conservare migrazioni e istruzioni per ricreare un progetto Supabase da zero, senza affermare che i dati degli account precedenti siano già migrati.

## 11. Eventuale backup della vecchia Ritmo

La schermata Profilo mostra un pulsante Backup JSON: se l'utente riesce a scaricarlo, è un'esportazione di dati interna all'app distinta dall'export del codice del builder. Non è stato fornito o verificato alcun JSON di quel formato; non inventarne lo schema né considerarlo già migrato.

Quando disponibile, conservarlo tra le fixture private e ispezionare versione, chiavi, conteggi, unità, date, relazioni e file/media. Creare un adattatore di import con anteprima e conferma per i soli dati di proprietà dell'utente. Riconciliare ID originali con ID nuovi senza usare vecchi ID Auth come autorizzazione e senza importare sessioni, password, token o permessi sociali attivi. Snapshot e cronologia vanno preservati quando presenti, segnalando campi mancanti.

Il formato di backup della nuova app può essere diverso, purché versionato e documentato. Un backup vecchio con URL a media della preview potrebbe non contenere quei file: dichiarare ciò che si può recuperare e non promettere un trasferimento completo. L'assenza del backup non blocca la ricostruzione né l'import del piano originale.
