# Ricreare Ritmo con Antigravity e Supabase

Preparato per Demi il 27 novembre 2026, sulla base dei prompt originali, delle aggiunte successive, di 20 schermate fornite e dei file alimentari esistenti. Questo pacchetto è una specifica di ricostruzione: non contiene il codice dell'app Emergent, non è ancora una webapp funzionante e non dimostra che tutte le funzioni della preview fossero complete.

## 1. Apri il progetto

1. Estrai lo ZIP in una cartella sul tuo computer, ad esempio `Ritmo`.
2. Apri Antigravity e crea/apri un progetto locale selezionando questa cartella. Nell'App la documentazione indica New Project → Add Folder → Create; in una versione IDE usa l'apertura della cartella di lavoro. Non occorre collegare la preview Emergent.
3. Se vuoi il confronto visivo diretto, copia le 20 immagini che hai già inviato dentro `references/`, mantenendo i nomi. Non è indispensabile farlo prima di iniziare: la mappa e le indicazioni di stile sono già incluse.
4. Copia l'intero contenuto di `PROMPT_AVVIO.txt` nella chat dell'agente e invialo. L'agente deve leggere i documenti della cartella e completare la prima milestone funzionante.

`AGENTS.md` mantiene le regole di progetto tra le sessioni. I dettagli estesi sono in `docs/`, così non devi incollare ripetutamente un unico messaggio enorme.

## 2. Crea il tuo Supabase

1. Crea un progetto dal [dashboard Supabase](https://supabase.com/dashboard). Per dati personali scegli consapevolmente la regione; una regione europea è una scelta pratica se usi l'app principalmente in Italia.
2. Conserva la password del database nel tuo gestore password. Non coincide con la publishable key.
3. Recupera Project URL e publishable key dal progetto. Inseriscili solo nel file locale indicato dall'agente, normalmente `.env.local` per Vite:

   ```dotenv
   VITE_SUPABASE_URL=https://TUO_PROGETTO.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=LA_TUA_PUBLISHABLE_KEY
   ```

4. Fai predisporre all'agente migrazioni e istruzioni. Applica le migrazioni al progetto corretto tramite il flusso CLI documentato, oppure il SQL preparato nel SQL Editor. Non disattivare RLS per far funzionare l'interfaccia.
5. In Auth configura email/password, URL del sito e redirect locali. Mantieni coerenti dominio e porta di sviluppo usati dall'app. Configura conferma email e recupero password; l'invio email affidabile in produzione può richiedere un servizio SMTP dedicato.
6. Aggiungi Google quando sei pronto: crea un client OAuth Web in Google Auth Platform, imposta le origini dell'app e l'URI callback mostrato da Supabase, poi salva Client ID e Client Secret nel provider Google di Supabase. Configura anche i redirect dell'app in Supabase. Non copiare token di accesso della vecchia preview.
7. Accedi con il tuo nuovo account e importa l'Excel dalla UI dopo aver controllato l'anteprima. Gli account e i dati della vecchia autenticazione non si trasferiscono copiando una chiave.

Per le normali schermate non serve consegnare all'agente una chiave con privilegi amministrativi. Funzioni particolari, come cancellare l'account Auth o inviare push da un job, possono richiedere segreti backend: vanno impostati nell'ambiente server, mai in `VITE_*` o nella chat.

## 3. Sviluppa e verifica a tappe

Il primo risultato atteso è: login, salvataggio Supabase, import Excel, piano settimanale e registrazione pasti con Oggi aggiornato. La sola schermata del login o un catalogo precaricato non completano M1.

| Milestone | Risultato da verificare | Messaggio per continuare |
| --- | --- | --- |
| M1 | Importa il tuo Excel, conferma, registra un pasto, ricarica: i dati restano e il previsto non aumenta il consumato | Usa `PROMPT_AVVIO.txt` |
| M2 | Registra acquisti e confronta previsione, speso e costo consumato; verifica budget e mesi | «Prosegui con M2 leggendo la specifica e lo stato progetto. Implementa, verifica e aggiorna gli esiti senza ricominciare M1.» |
| M3 | Registra una sessione, una misura e un'attività; ritrovale dopo il ricaricamento | «Prosegui con M3 secondo i documenti del progetto, mantenendo le verifiche già passate.» |
| M4 | Verifica scontrini/documenti e autorizzazioni sociali con due account | «Completa M4. Mantieni l'AI opzionale e testa la condivisione con utenti diversi, incluse le API.» |
| M5 | Riapertura offline, sincronizzazione senza duplicati, installazione, push reali, backup e ripristino | «Completa M5 ed esegui i criteri di accettazione in docs/VERIFICHE.md. Distingui prove superate, configurazioni mancanti e funzioni incomplete.» |

Le fasi servono a ottenere risultati verificabili e contenere rifacimenti. Tutte le funzioni rimangono nel perimetro; alla fine di M1 l'app non è ancora completa.

## 4. Controlla i costi prima della pubblicazione

| Voce | Quando può costare | Scelta prevista nel progetto |
| --- | --- | --- |
| Antigravity | Uso dell'agente durante lo sviluppo, secondo piano e limiti correnti | Sessioni per milestone e specifica persistente |
| Hosting frontend | Pubblicazione, traffico, dominio o funzioni aggiuntive del provider | Build statica Vite, host sostituibile |
| Supabase | Database, Storage, traffico, Auth, funzioni e piano scelto | Dati strutturati e file privati; controllo quote |
| Gemini/API AI | Estrazioni esplicitamente richieste | Excel e calcoli senza AI; cache estrazioni, limiti e spesa configurabili |
| Email e push | Provider email e servizi eventualmente necessari | Configurazione separata; niente notifiche finte |

Un abbonamento allo strumento di sviluppo non deve essere necessario per usare l'app pubblicata. Questo non significa che hosting, database e API siano gratuiti o illimitati. I prezzi e le quote vanno controllati al momento della scelta; il pacchetto non promette una spesa mensile fissa.

## 5. Pubblica la webapp

Fai completare prima build e verifiche, poi scegli un host per il frontend statico e un URL HTTPS. Aggiorna Site URL e redirect in Supabase, origini OAuth Google ed eventuali link invito. Verifica il refresh su una rotta interna, Google login, import, permessi, installazione e push dall'URL definitivo.

Antigravity sviluppa il codice; Supabase gestisce dati, utenti e file; un host serve l'interfaccia. Copiare il manifest o le chiavi della preview non sostituisce questi passaggi.

## Contenuto del pacchetto

- `PROMPT_AVVIO.txt`: messaggio da incollare in Antigravity.
- `AGENTS.md`: regole persistenti e invarianti.
- `docs/SPEC_RITMO.md`: inventario funzionale, UI e regole di prodotto.
- `docs/ARCHITETTURA_SUPABASE.md`: dati, autorizzazioni, import, offline e integrazioni.
- `docs/VERIFICHE.md`: prove concrete e valori di riferimento.
- `docs/FONTI.md`: documentazione ufficiale consultata e motivazioni tecniche.
- `references/MAPPA_SCHERMATE.md`: associazione delle immagini originali alle funzionalità.
- `assets/`: i due PNG originali del logo e il manifest fornito, come riferimenti.
- `fixtures/private/`: Excel e PDF originali più i risultati attesi dell'import. Dati personali da mantenere privati, esclusi dal Git proposto.

Non contiene chiavi segrete, accessi a Emergent, codice recuperato dalla preview o screenshot duplicati. Per lo sviluppo non occorrono altri screenshot obbligatori; quelli di Corpo, Documenti e delle finestre non mostrate potranno affinare l'aspetto in seguito.
