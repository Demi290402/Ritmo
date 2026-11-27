# Ritmo — specifica funzionale di ricostruzione

Versione 1.0 — 27 novembre 2026.

## 1. Obiettivo e qualità delle evidenze

Ricreare l'app Ritmo come webapp responsive e PWA indipendente da Emergent, mantenendo identità, funzioni originarie e aggiunte successive. Non sono disponibili repository, schema originale, API o backup completo. L'HTML fornito in precedenza identifica un frontend React/Vite con ingresso TSX, ma non permette di dedurre l'intera implementazione.

Le 20 immagini documentano interfacce e alcuni stati successivi ad azioni. Non provano persistenza, esattezza dei calcoli, correttezza di OCR, autorizzazioni, Web Push o sincronizzazione. Non descrivere queste capacità come già verificate.

| Area | Evidenza fornita | Copertura richiesta nella nuova app |
| --- | --- | --- |
| Oggi e riepilogo | Schermate con prossimo pasto, macro, acqua, allenamento e riepilogo | Implementazione completa e dati persistenti |
| Alimentazione | Ricette, piano vuoto, calendario mese e spesa | Piano completo, diario, alimenti e modifica porzioni, anche dove non mostrati |
| Spesa avanzata | Acquisti, extra, budget, riepilogo mesi e verifica scontrino | Transazioni corrette, confronto negozi, deduplicazione |
| Allenamento | Schede, sessione, timer, storico e avvio grafici | Editor completo, progressi, record e cardio |
| Corpo | Richiesta originaria; nessuna schermata della sezione | Progettare in continuità con il design, senza inventare l'UI originale |
| Giornata | Attività, fasce, priorità, inbox e acqua | Durate, blocchi, modelli e comandi accessibili |
| Documenti | Accesso presente; import richiesto nei prompt | Archivio e flussi di estrazione da implementare e verificare |
| Sociale | Schermata Amici con ricerca, codice e permessi | Richieste amicizia, feed, reazioni, copia ricette e privacy reali |
| Profilo e PWA | Profilo, installazione, notifiche, export, banner offline | Funzioni reali; i banner non sono prova di supporto tecnico |

La presenza di una funzione nei requisiti ne richiede l'implementazione, anche se non è visibile nelle immagini. Nessun requisito va eliminato silenziosamente. Le nuove scelte architetturali sono proposte per la ricostruzione, non descrizioni del backend Emergent.

## 2. Identità e interazione

Nome Ritmo; lingua italiana; formato locale `it-IT`, euro, virgola decimale. Fuso iniziale Europe/Rome modificabile: giorni, mesi, riepiloghi e promemoria devono seguire il fuso dell'utente e il cambio di ora legale.

- Fondo #F6F4EE; verde #24563D; testo scuro circa #25392D; superfici avorio; verde pallido per selezione e conferma; terracotta per l'azione allenamento e accenti. Colori secondari sono proposte coerenti, non token estratti dal CSS originale.
- Testata compatta con logo a sinistra, nome Ritmo e tre accessi con etichetta accessibile: Amici, Documenti, Profilo.
- Navigazione inferiore fissa a cinque voci: Oggi, Alimentazione, Allenamento, Corpo, Giornata. Fondo chiaro, icone lineari coerenti e selezione verde tenue. Spazio per safe area, tastiera, timer e toast: niente controlli coperti.
- Mobile di riferimento 390 px; supportare almeno 320–430 px senza scorrimento orizzontale della pagina. Su desktop usare la larghezza disponibile con pannelli e griglie leggibili, senza dilatare una colonna mobile o cambiare l'architettura informativa.
- Titoli netti, corpo leggibile, numeri tabulari nei riepiloghi, ritmo di spaziatura coerente. Scegliere un font ben leggibile e documentarlo senza sostenere che sia quello originale.
- Card con bordo sottile, raggio circa 16–20 px, ombre rare. Login leggermente più morbido; bottom sheet per azioni brevi e verifiche. Stati vuoti esplicativi con una sola azione utile.
- Transizioni sobrie 120–220 ms; rispettare `prefers-reduced-motion`. Niente animazioni continue, splash lunghi, gradienti decorativi dominanti o foto generate obbligatorie. Le foto utili sono quelle delle ricette e dei pasti dell'utente.
- Target touch circa 44 px, focus visibile, nomi dei pulsanti iconici, contrasto adeguato, grafici leggibili anche come dati. Drag and drop sempre accompagnato da comandi sposta su/giù.
- Nessuna pressione morale: i messaggi distinguono registrazione e alimentazione, senza giudizi su giorni mancanti, peso o costanza.

I PNG forniti sono 48×48 e 180×180. Sono i riferimenti del logo, non un asset vettoriale o un originale 512 px. Non presentare un semplice ingrandimento come nuovo asset ad alta risoluzione. Per le icone PWA creare asset adeguati e verificare leggibilità e area sicura maskable, mantenendo il disegno originale.

## 3. Accesso, onboarding e profilo

Login molto rapido con Google e alternativa email/password, registrazione, conferma email ove configurata, recupero password, errori comprensibili e persistenza della sessione. Il callback OAuth deve gestire navigazioni ripetute e token scaduti senza bloccarsi. Non riprodurre la scritta Development mode o l'errore del token già usato visibili in una schermata di prova.

Onboarding minimo: nome visualizzato e fuso, poi possibilità immediata di importare o inserire dati. Username e condivisione sociale si configurano quando servono. Gli obiettivi possono restare vuoti e non bloccano il diario. Se si mantiene la modalità ospite del requisito iniziale, limitarla a dati locali chiaramente indicati; al login proporre import/unione, senza sovrascrivere dati cloud e senza social o AI server anonimi. Può essere implementata dopo M1, ma va tracciata.

Profilo: nome, anno di nascita facoltativo, altezza, attività, obiettivo descrittivo, target manuali di kcal/proteine/carboidrati/grassi/fibre e acqua in ml; gestire target incoerenti mostrando un avviso modificabile, senza correggere silenziosamente. Salvare versione e data di validità degli obiettivi. Tema chiaro/scuro/sistema, preferenza locale; pagina dispositivi e notifiche; codice/link invito; esportazione e account.

Nessun dato anagrafico o nutrizionale di Demi è un default globale. Le informazioni nelle fixture sono dati di prova privati. L'app organizza obiettivi forniti dall'utente o da un professionista; non prescrive automaticamente calorie, deficit o percentuali di grasso.

## 4. Oggi

- Saluto e data; contesto del giorno, ad esempio Ufficio o Casa/studio; azioni rapide Registra pasto, Registra misura, Allenamento, Importa documento e Riepilogo settimana.
- Prossimo pasto con orario, tipo, ricetta, quantità ingredienti e unità, kcal e macro, logistica frigo/microonde/trasporto. Due azioni: Registra come pianificato e Modifica / Fuori casa.
- Registra come pianificato crea un log confermato legato alla singola occorrenza, con quantità e snapshot nutrizionale. Doppio tap o retry di rete non creano due pasti. Per seconda porzione usare un'azione esplicita.
- Tabella previsto contro registrato per energia, proteine, carboidrati, grassi e fibre; mostra separatamente l'obiettivo profilo. Il totale del piano può differire dal target: non sostituirli uno all'altro.
- Pasti registrati con modifica, annulla/elimina e indicazione fuori casa/stima. Un aggiornamento non deve generare un secondo log.
- Allenamento programmato/in corso/completato; fino a tre priorità da Giornata; acqua della giornata con +250 ml e annulla. Entrambe le schermate usano gli stessi eventi acqua.
- Riepilogo settimanale accessibile sempre, messo in evidenza la domenica: settimana lun–dom, selezione precedente/successiva, previsto/reale per energia, proteine, numero pasti, acquisti, allenamenti, giorni registrati, andamento peso e volume allenante definito.
- Se la settimana è incompleta, mostra copertura e intervallo confrontato. Offri confronto fino a oggi e settimana intera; non suggerire un grande deficit usando giorni non registrati come zero. Se manca peso: trattino e spiegazione, non zero kg.

## 5. Alimentazione

Tab Piano, Ricette, Alimenti, Spesa, Mese. Il calendario appartiene a Mese; Piano deve mostrare realmente il piano. Le schermate del tab Piano con una griglia assente non costituiscono il modello funzionale da copiare.

### Piano e diario

Settimana intercambiabile, contesto giorno, cinque slot configurabili (colazione, spuntino, pranzo, merenda, cena), ricette e quantità. Selezione della settimana di inizio al primo import: un file con soli nomi dei giorni non autorizza a inventare date o a creare settimane pregresse.

Scambia pasto con altro compatibile, cambia porzione/ingredienti per la singola occorrenza oppure salva una nuova versione della ricetta; copia giorno/settimana con anteprima; aggiungi o rimuovi slot. Specifica sempre l'ambito della modifica. Cambiare il futuro non modifica i log passati. Per un piano ricorrente, istanziare occorrenze senza duplicati e conservare modifiche del singolo giorno.

Il diario effettivo consente piano confermato, pasto modificato, alimento singolo e fuori casa con macro/costo stimati dichiarati. Può funzionare senza piano. L'utente può indicare un pasto saltato; assenza di log significa non registrato, non digiuno.

### Ricette, alimenti e foto

Ricette con ID/codice, nome, categoria, porzioni, ingredienti, quantità, unità e stato crudo/cotto/sgocciolato, nutrienti e costo per porzione, preparazione, note e logistica. Ricerca e filtri Tutti, Veloci, Senza microonde, Senza frigo. Le etichette logistiche devono riflettere i requisiti reali di conservazione, non solo l'assenza del riscaldamento.

Foto ricetta da camera/file, modifica/rimozione, placeholder neutro senza immagini stock inventate. Distinguere foto della ricetta da foto associata al singolo pasto consumato. Archivio privato; la condivisione richiede l'azione sociale appropriata.

Alimenti personali con valori per 100 g o 100 ml, fibre, prezzo di riferimento, dimensione confezione, parte edibile, marca/fonte opzionali, negozio e data del prezzo. Modificabili e aggiungibili senza Excel. g, ml, pezzi e porzioni non sono intercambiabili: conversioni dichiarate. Non assumere 1 ml = 1 g per tutti gli alimenti.

### Mese e costanza

Vista mese con frecce, legenda, giorni selezionabili e dettaglio. Stati: completo rispetto agli slot previsti/confermati, parziale, non registrato, saltato esplicitamente, registrato senza piano; fuori casa come indicatore aggiuntivo. Giorni futuri e precedenti alla validità del piano non sono saltati. Indicare conteggio pasti e registrazioni, senza presentare la costanza come valutazione di salute.

## 6. Spesa, scontrini, negozi e budget

Quattro metriche separate e nominate:

1. **Costo del piano:** valore teorico degli ingredienti nelle porzioni pianificate; una cena fuori resta una stima separata.
2. **Da acquistare:** quantità necessaria meno disponibilità in dispensa, convertita in confezioni intere quando appropriate; previsione della cassa.
3. **Speso realmente:** acquisti confermati e datati, inclusi extra/sostituzioni e rimborsi, raggruppabili per settimana/mese/negozio.
4. **Costo del consumato:** valore delle porzioni effettivamente registrate, con metodo di valorizzazione dichiarato. Se mancano lotti/prezzi reali usare il riferimento e segnare la stima.

Il costo del consumato non si somma agli acquisti per ottenere la spesa. La spesa di ristorazione può apparire nel totale alimentare complessivo solo con opzione esplicita, mantenendo un sottototale distinto dalla spesa supermercato e senza conteggiare lo stesso pagamento due volte.

Lista automatica per categoria, quantità necessaria, dispensa disponibile, quantità da comprare, numero e formato confezioni, costo stimato. Rendere coerenti i testi: servono 690 g, compra 2 confezioni da 500 g, quindi acquisto di 1.000 g. Modificare la dispensa ricalcola la previsione; non crea uno scontrino.

La spunta Acquistato apre o conferma prezzo effettivo, quantità, data e negozio; il prezzo di riferimento serve solo come valore iniziale modificabile. Una spunta non deve sovrascrivere un acquisto precedente. Scollegare un acquisto dalla lista non cancella silenziosamente una transazione. Se si annulla l'acquisto, ricalcolare la disponibilità con un movimento tracciato.

Pulsanti Scontrino e + Non previsto. Acquisti aggiuntivi anche per alimenti assenti nel file; scegliere extra o sostituto e, per quest'ultimo, collegamento al prodotto sostituito. Un acquisto sostitutivo non cambia automaticamente il pasto: chiedere se applicare la sostituzione alle occorrenze future o solo conservarla negli acquisti.

### Scontrino in foto

Fotografa/carica → upload privato → estrazione → bottom sheet Verifica lo scontrino → conferma. Campi: negozio, data leggibile nel formato locale, descrizione originale di ciascuna riga, alimento suggerito, quantità/unità se disponibili, importo della riga, sconti, totale e righe escluse.

Ogni riga è modificabile, selezionabile e associabile a un alimento esistente o nuovo. Match ambiguo resta da verificare; nessun alimento inventato per chiudere i conti. Distinguere prezzo unitario da totale riga e gestire sconti/reso. Dare una modalità semplice per registrare il solo totale non attribuito senza fabbricare ingredienti; questo importo non alimenta il confronto prezzi per prodotto.

Mostrare totale selezionato e totale documento, eventuale differenza motivata, conteggio effettivo salvato. La conferma è transazionale e idempotente: ricaricare la foto, riaprire o ripetere la richiesta non deve raddoppiare la spesa. L'utente può confermare una parte dello scontrino, conservando lo stato delle altre righe.

### Budget e prezzi

Budget mensile modificabile, indicatore speso/limite, soglia iniziale proposta 80% configurabile e avviso superamento. Niente divisione per zero se il budget manca o è zero; avviso massimo una volta per soglia/periodo, aggiornato se cambia il limite. Lo sforamento è informativo.

Grafico ultimi mesi con totali reali e suddivisione utile fra previsti acquistati ed extra/sostituti; mesi senza dati distinti da mesi con zero acquisti verificati. Previsione futura separata, non disegnata come spesa avvenuta.

Confronto prezzi per alimento/variante e negozio: €/kg, €/l o €/pezzo con quantità nota, formato, data, eventuale offerta. Confrontare stesso prodotto o gruppo dichiarato equivalente; prezzi per 500 g e 1 kg vanno normalizzati. Mostrare data e campione, senza sostenere di conoscere l'offerta attuale di tutti i negozi. Nessuno scraping obbligatorio. Cambiare il prezzo di riferimento aggiorna stime future, non scontrini storici.

## 7. Allenamento

Schermata con scheda di oggi, Inizia sessione, elenco schede con modifica/avvio, progressi per esercizio e storico. Scheda con nome, giorni della settimana facoltativi, durata indicativa ed esercizi ordinabili. Editor: esercizio, serie, range ripetizioni, kg iniziali e recupero; aggiunta/rimozione e riordino.

Sessione persistente: esercizi e singole serie, ripetizioni e kg modificabili con tastiera o +/−, conferma serie, serie aggiuntiva e note. Evidenziare serie completata; non conteggiare serie solo precompilate. Kg mancanti non equivalgono a carico zero: prevedere tipo corpo libero, carico esterno o assistenza. Per manubri specificare per mano o totale e mantenere la convenzione.

Timer recupero avviato alla conferma, valore derivato da un timestamp di fine e non dal conteggio dei frame, azioni salta/pausa quando sensato e ripresa corretta dopo sospensione della pagina. Non garantire una notifica puntuale a schermo bloccato senza supporto della piattaforma. Sessione completabile parzialmente, interrompibile e riprendibile. Fatica/RPE di fine sessione 1–10 con etichetta chiara; note facoltative.

Storico data, scheda, serie effettive, durata, fatica e volume. Volume = somma ripetizioni × carico esterno totale per le serie confermate; precisare le convenzioni. Non usare la somma dei soli kg come volume. Il volume non confronta direttamente macchine o esercizi diversi.

Grafico carico per esercizio, dettaglio delle serie e metrica esplicita, ad esempio miglior serie del giorno. Con un punto mostra il dato, con due o più una linea; non inventare una curva. Record personali su carico massimo effettivo con convenzione invariata; possono esserci record per range ripetizioni. Badge sobrio nello storico, assegnato una sola volta, ricalcolato se la serie è corretta/eliminata. Non trasformare una stima di 1RM in un massimale realmente eseguito.

Cardio: tipo, distanza km, durata, velocità km/h oppure passo min/km; conversione `60 / km/h`, unità sempre visibili e tempi validati. Camminata e corsa possono stare in segmenti distinti. Nessuna integrazione Galaxy Watch obbligatoria: non è stata fornita un'API o un'autorizzazione sanitaria esterna.

## 8. Corpo

Peso, circonferenze (vita con punto di misura dichiarato, collo, torace, fianchi, braccia rilassate/contratte e lato, cosce, polpacci), note e foto private. Registra data/ora, unità e metodo. Validazioni di plausibilità richiedono conferma/correzione e non correggono silenziosamente una misura inconsueta.

Composizione: percentuale e kg di massa grassa, massa priva di grasso, massa muscolare scheletrica, BMR stimato, livello viscerale e altri campi solo se riportati. Unità, fonte (BIA/InBody, plicometria, professionista o inserimento manuale), dispositivo e condizioni facoltative. BMR non è dispendio giornaliero; massa muscolare scheletrica non è massa magra; indice viscerale di un dispositivo non è una percentuale clinica universale.

Se derivati da peso e BF, etichettare i valori come calcolati: massa grassa = peso × BF/100; massa priva di grasso = peso − massa grassa. Conservare separati dati misurati e derivati. Foto e immagini non producono una percentuale di grasso. Un import BIA non ricalcola automaticamente dieta o target.

Grafici con punti reali e medie dichiarate, confronto di misure comparabili, periodo e fonte. Nessuna interpolazione presentata come misura. Le fluttuazioni di idratazione e le differenze di metodo non devono apparire come cambiamenti certi di tessuto. Obiettivi descrittivi, nessuna garanzia sul raggiungimento o sull'idoneità a un concorso.

## 9. Giornata

Organizzatore per giorno, senza obbligare a usare un calendario tradizionale. Input rapido titolo, categoria, orario facoltativo, durata, stato Da organizzare. Categorie personali configurabili, ad esempio lavoro, studio, allenamento, pasti, personale e tragitto.

Fasce mattina/pomeriggio/sera; attività a orario fisso, blocchi flessibili e inbox senza orario. Modifica, completa, rinvia a data, rimetti in inbox, elimina con annulla e riordina. Fino a tre stelle/priorità visibili in Oggi. Spiegare con etichette i pulsanti iconici mostrati nelle immagini senza attribuire significati non verificati al codice originale.

Modelli Ufficio, Casa/studio, Weekend e personalizzati: permettere 09–18 e tragitti come blocchi, senza imporre gli orari di Demi a tutti. Segnalare sovrapposizioni e tempo insufficiente, non cancellare o spostare automaticamente impegni fissi. Un pranzo dentro l'orario ufficio può essere un sottoblocco e non va contato due volte nel tempo occupato. Copia e ricorrenze con ambito singola occorrenza/future.

L'acqua in questa pagina usa gli stessi eventi di Oggi e il target del profilo. Promemoria opzionali per attività; niente integrazione automatica con calendari esterni o invio messaggi non richiesti.

## 10. Documenti e import

Archivio privato con nome, tipo MIME verificato, dimensione, data, stato, destinazione e operazioni apri/scarica/elimina. File originali persistenti nello Storage, non in una cartella temporanea di sessione. Preservare il documento anche se l'estrazione non è supportata.

| Formato | Comportamento previsto |
| --- | --- |
| XLSX e CSV | Parsing strutturato deterministico, scelta fogli/colonne, celle e provenienza |
| PDF con testo | Estrazione testo/tabelle, pagina di provenienza; mappatura e verifica |
| PDF scansionato, JPG/PNG/WebP | OCR/interpretazione opzionale, anteprima e correzione |
| DOCX, TXT, Markdown, JSON | Parsing dedicato e scelta destinazione; validazione schema dove applicabile |
| HEIC o formati immagine non decodificabili | Conversione supportata e verificata oppure richiesta di conversione; nessuna promessa universale |
| Altri file consentiti entro i limiti | Solo archivio/download, etichetta «Estrazione non supportata» |

Dimensioni, pagine, righe e tempo di elaborazione devono avere limiti dichiarati e configurabili; proporre inizialmente 15 MB e 50 pagine per le elaborazioni, motivando adattamenti per file reali. File più grandi possono essere archiviati solo nei limiti dello Storage e del prodotto. Non eseguire macro, HTML attivo, script, allegati o formule importate. Non espandere archivi senza protezioni contro decompressione eccessiva.

Flusso: carica → classifica → estrai in staging → mostra errori, dubbi e fonte → scegli cosa importare e dove → conferma → transazione → riepilogo annullabile/versionato. Stati caricamento, in attesa, elaborazione, da verificare, confermato, errore, non supportato. Nessun salvataggio parziale nascosto in caso di errore.

Deduplicazione per utente con hash file, versione parser e contesto di import; stessa estrazione riusabile senza nuova chiamata AI. Consentire reimport volontario di una nuova versione, con confronto e scelta unisci/sostituisci, senza cancellare lo storico effettivo. Celle vuote non diventano zero; date e numeri ambigui restano da confermare. Non inventare macro da un nome di alimento se non ci sono valori o una fonte accettata.

Guida PDF: proporre target giornalieri e note con pagina/testo di origine; l'utente sceglie valori e data di validità. Non importare scenari ipotetici di peso/BF come misure effettuate, né stime di dispendio come calorie consumate realmente.

## 11. Sociale e inviti

Profilo sociale separato da dati clinici/anagrafici: username univoco, nome visualizzato, avatar facoltativo e codice amico rigenerabile. Ricerca tra utenti autenticati per username/nome con risultati minimi, paginazione e limiti; nessuna esposizione email, compleanni o peso nei risultati.

Codice o link invito consente richiesta/accettazione, non accesso immediato ai dati. Stati richiesta inviata/ricevuta, accetta, rifiuta, annulla, rimuovi e blocca. Una relazione accettata è necessaria per la lettura dei contenuti condivisi. Separare invito all'app/referral da consenso all'amicizia; conteggio iscrizioni tramite invito solo se realmente tracciato.

Cinque interruttori, tutti spenti alla creazione: allenamenti e record, ricette/foto, costanza, andamento del peso, piano settimanale. L'attivazione autorizza quel tipo di condivisione; il singolo contenuto viene pubblicato con azione esplicita. Non pubblicare tutto lo storico senza anteprima. Diario dei pasti consumati, spesa, scontrini, documenti, foto corpo e circonferenze dettagliate non sono condivisibili con questi interruttori.

Feed leggero o pagina amico con contenuti autorizzati, data e autore; apri dettaglio e revoca del proprietario. Applauso unico per utente/contenuto e commento breve, limite proposto 280 caratteri, modifica/elimina del proprio commento e blocco. Visualizzare testo come testo, senza HTML eseguibile. Badge PR condiviso soltanto se scelto.

Copia ricetta di un amico: anteprima ingredienti, quantità, unità, nutrienti e foto consentita → nuova ricetta indipendente nel catalogo di chi copia. Gestire alimenti già presenti, conversioni e riferimenti mancanti. Non trasferire il resto del catalogo, documenti o diario del creatore. La copia resta una copia: una revoca non può cancellare informazioni già legittimamente copiate o scaricate, e ciò va spiegato nell'azione di condivisione.

Disattivare una categoria, rimuovere amicizia o bloccare impedisce nuove letture server anche via API diretta e limita notifiche/commenti. Invalidare cache del dispositivo quando si apprende la revoca; non promettere di poter ritirare contenuti già visti da un telefono disconnesso. Nessuna classifica del peso o competizione sulla restrizione calorica.

## 12. PWA, offline e notifiche

Manifest e icone coerenti con i riferimenti forniti. Installazione con prompt nativo quando disponibile; istruzioni adatte a iOS e altri browser. Rilevare avvio standalone e gli eventi supportati, conservare preferenza locale per non ripetere l'invito. Non esiste una rilevazione universale e infallibile dell'installazione attraverso browser/dispositivi: non fingere un controllo globale.

Service worker per shell e risorse statiche versionate; dati privati in cache locale separata per utente. Dopo almeno un accesso online e una sincronizzazione riuscita, consultare piano, ricette, acquisti già salvati, schede e misure disponibili; registrare pasti, acqua, misure, allenamento e attività offline con stato esplicito. La prima autenticazione, le ricerche amici, l'OCR server e l'invio push richiedono rete.

Riaprire offline non deve perdere il piano già salvato o sostituirlo con uno stato vuoto. Banner con ultima sincronizzazione e numero operazioni pendenti; azione riprova e gestione conflitti. Retry, doppio tap, due schede e riconnessioni non duplicano eventi. Le modifiche di budget, prezzi, acquisti e diario hanno revisioni o transazioni adeguate.

Promemoria pasti con orari per slot, allenamento programmato e acqua con orari configurabili, oltre a budget e riepilogo domenicale se attivati. Consenso richiesto solo dopo il comando dell'utente. Mostrare permesso, dispositivi attivi, test invio e revoca. Funzionalità server con scheduler reale e sottoscrizioni Push; deduplicare invii per utente/dispositivo/occorrenza. Non usare `setTimeout` della pagina per promettere promemoria ad app chiusa. Su iOS il Web Push richiede una Home Screen web app e una versione compatibile; i sistemi possono ritardare gli avvisi.

Notifiche con testo discreto per default, senza peso o dettagli alimentari sensibili sulla schermata di blocco. Il link apre la sezione pertinente dopo l'autenticazione. La delivery non è garantita al secondo e una spunta nel profilo non prova l'attivazione del dispositivo.

## 13. Export, ripristino, cancellazione

Export Excel leggibile di profilo/target, piano e ricette, alimenti, acquisti, allenamenti, misure e attività; note su periodo, unità e campi mancanti. Proteggere celle testuali dall'esecuzione come formule in Excel/CSV. Non esportare credenziali o dati privati degli amici.

Backup JSON versionato e ripristinabile con ID, relazioni e riferimenti ai file. Un JSON con soli URL non è un backup completo delle immagini: offrire archivio con JSON e media oppure dichiarare «backup dati, media esclusi». Il ripristino ha anteprima, controlli schema, migrazione versione, deduplicazione e scelta unisci/sostituisci sui soli dati del proprietario. Non riattivare automaticamente condivisioni, vecchi token invito o sottoscrizioni push durante il ripristino.

Elimina tutti i miei dati deve spiegare se cancella dati applicativi o anche account; offrire chiaramente entrambe le azioni. Cancellazione account tramite endpoint autorizzato server con riautenticazione per operazione sensibile: righe, file, token invito, condivisioni, push e cache locale; gestire eventuali job in corso. Segnalare esito reale, non solo logout. Logout ordinario pulisce i dati privati locali e previene commistioni tra account; avvisa se ci sono operazioni non sincronizzate.

## 14. Priorità e consegne

Le milestone sono definite nel prompt di avvio. Stato di ogni requisito tracciato con riferimento alla sezione e a una prova. Primo percorso funzionante: accesso → upload Excel → anteprima → conferma → piano → registra pasto → Oggi → ricarica → dati persistenti; con secondo utente che non può leggere quei dati.

Le successive consegne completano tutte le aree. Una funzione senza credenziali o job configurato resta «richiede configurazione», una solo visibile resta «implementata UI» e non «verificata». Il rilascio finale richiede la checklist di accettazione e istruzioni riproducibili per avvio, backup, migrazioni e pubblicazione.
