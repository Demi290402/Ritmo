# Ritmo — criteri di accettazione

Queste prove descrivono ciò che la nuova implementazione deve superare. Non sono test già eseguiti su una nuova app o sul backend Emergent. Nel pacchetto sono stati controllati i file di riferimento e la coerenza della specifica.

## 1. Convenzione per gli esiti

Per ogni prova registrare ID, milestone, ambiente, input, azioni, risultato atteso, esito reale ed eventuale limite. Distinguere test automatico, controllo manuale e servizio non configurato. Screenshot, mock e banner non provano un salvataggio remoto o l'invio di una notifica.

Richiedere test significativi per calcoli, import, isolamento e sincronizzazione. Non serve un test automatico per ogni testo statico o dettaglio cosmetico. Verificare anche build e navigazione mobile con dati reali di prova.

## 2. Import dell'Excel originale — M1

Fixture privata: `fixtures/private/Piano_alimentare_Demi.xlsx`; valori attesi in `expected_import.json`. La fixture Excel non è stata modificata per adattarla al parser. I numeri nelle schermate della preview possono provenire da modifiche successive: non sostituiscono i totali di questo file originale.

| ID | Prova | Risultato atteso |
| --- | --- | --- |
| I01 | Carica l'Excel originale | Riconosce i 7 fogli e gli header dopo titoli/righe vuote |
| I02 | Anteprima catalogo/ricette | 31 alimenti, 26 ricette e 99 legami ingrediente; niente doppioni da tabelle di riepilogo |
| I03 | Anteprima settimana | 7 giorni × 5 slot = 35 pasti previsti; inizio settimana scelto dall'utente; zero pasti consumati creati |
| I04 | Media della settimana importata | 2.135,75 kcal; P 158,612857 g; C 239,132857 g; G 58,566429 g; fibre 34,785 g prima degli arrotondamenti UI |
| I05 | Costi iniziali con dispensa vuota | Ingredienti 64,821451 €; confezioni da acquistare 97,51 €; cena fuori stimata separata 25,00 €; speso effettivo 0 € |
| I06 | Totale del piano con cena stimata | 89,821451 € di costo porzioni + cena; non confonderlo con cassa prevista o acquisti già avvenuti |
| I07 | Ricetta X1 | Voce manuale stimata: 1.000 kcal, P45/C115/G40, fibre5, 25 €; nessun ingrediente inventato |
| I08 | Foglio Progressi vuoto | Non crea pesi, circonferenze o zeri; date predisposte non sono misurazioni |
| I09 | Foglio Guida | Target/scenari in anteprima separati dalle misure; conferma richiesta per eventuali dati profilo |
| I10 | Annulla dopo anteprima | Nessun catalogo, piano o target modificato; file gestito con stato chiaro |
| I11 | Conferma, ricarica e riaccedi | Stessi dati persistenti del proprietario, legami integri |
| I12 | Importa di nuovo lo stesso file | Nessuna duplicazione silenziosa; ripropone risultato esistente o diff/reimport esplicito |
| I13 | Modifica quantità di un ingrediente | Macro e stime future ricalcolati; vecchi log invariati |

Tolleranze tecniche: nutrienti a precisione completa entro 0,01 per g/kcal nelle somme finali; importi mostrati al centesimo. Differenze maggiori richiedono spiegazione e correzione della mappatura, non l'aggiornamento arbitrario dell'atteso. Il diario non deve essere riempito per far coincidere previsto e reale.

## 3. Percorsi principali e dati — M1/M2

| ID | Input/azione | Risultato atteso |
| --- | --- | --- |
| D01 | Registra una volta un pasto pianificato, doppio tap | Un solo log; previsto invariato; registrato aggiornato |
| D02 | Modifica il log da 1 a 1,5 porzioni | Aggiorna quel log; nessuna seconda registrazione |
| D03 | Giorno senza log | «Non registrato»; nessun totale interpretato come assunzione zero |
| D04 | Diario senza piano | Registra alimento/pasto; calendario «registrato senza piano» |
| D05 | Prezzo confezione 2 €, formato 500 g, fabbisogno 750 g e dispensa 100 g | Servono 650 g; compra 2 confezioni = 1.000 g; cassa prevista 4 €; costo teorico dei 750 g = 3 € |
| D06 | Compra le 2 confezioni a 3,50 € e poi cambia il riferimento a 2,20 € | Acquisto storico resta 3,50 €; cambiano solo le stime future |
| D07 | Aggiungi extra 2,30 € e sostituto 7,90 € nello stesso periodo | Speso cresce di 10,20 €; piano invariato finché non è scelta una sostituzione pasti |
| D08 | Due acquisti stesso prodotto 500 g a 3 € e 1 kg a 5 € | Confronto 6 €/kg e 5 €/kg; formati e date visibili |
| D09 | Prezzo gratuito 0 € e prezzo sconosciuto null | Zero resta valido; sconosciuto non entra come prodotto gratuito |
| D10 | Quantità in ml per alimento senza densità | Non convertire automaticamente in grammi |
| D11 | Budget 40 €, acquisti 50,88 € | Superamento 10,88 €; indicatore informativo corretto |
| D12 | Budget assente/zero | Nessuna divisione per zero o soglia inventata |
| D13 | Acquisti a fine mese/anno e fuso Europe/Rome | Totali corretti per data effettiva; previsione non conteggiata come avvenuta |
| D14 | Mese prima dell'inizio piano e giorni futuri | Non marcati automaticamente «saltato» |
| D15 | Riepilogo con un giorno registrato su sette | Copertura visibile; confronto parziale distinto dal piano completo |
| D16 | Elimina/modifica un acquisto | Riepiloghi e scorte coerenti; nessuna riscrittura del prezzo storico di altre righe |

## 4. Allenamento, Corpo, Giornata — M3

| ID | Input/azione | Risultato atteso |
| --- | --- | --- |
| A01 | Scheda con 3 serie precompilate; confermane soltanto una | Storico e volume includono solo quella serie |
| A02 | Serie confermate: 8×42,5, 8×40, 8×40 kg | Volume esterno 980 kg per quell'esercizio, se i carichi sono totali |
| A03 | Avvia recupero 90 s, passa in background e riapri dopo 60 s | Circa 30 s restanti, non timer ricominciato da 90 |
| A04 | Chiudi e riapri sessione incompleta | Ripresa o stato interrotto esplicito, serie non perse |
| A05 | Nuovo massimo, retry, modifica/elimina serie | Un badge coerente, nessun duplicato e ricalcolo storico |
| A06 | Esercizio con una sessione | Punto/dato singolo; nessuna curva inventata |
| A07 | Corsa 5 km in 30 min | 10 km/h e passo 6:00 min/km, unità chiare |
| B01 | 95,2 kg, BF18%, SMM45,1 kg | FM17,136 kg, FFM78,064 kg calcolate; SMM resta45,1 kg distinta |
| B02 | Misura incompleta o foto soltanto | Nessun valore assente trasformato in zero; nessuna stima BF da foto |
| B03 | Import o modifica BMR/BF | Nessun taglio automatico del target calorico |
| G01 | +250 ml in Oggi, poi apri Giornata | Stesso evento e stesso totale, non due registrazioni |
| G02 | Tre priorità, prova ad aggiungerne una quarta | Limite spiegato e possibilità di sostituire una priorità |
| G03 | Attività senza orario, rinvio e completamento | Inbox e giorno corretti; undo dove previsto |
| G04 | Ufficio 09–18 con pranzo interno | Tempo occupato non conteggiato due volte; sovrapposizione segnalata con criterio |
| G05 | Riordino senza drag | Disponibili comandi accessibili equivalenti |

## 5. Documenti, scontrini e sociale — M4

| ID | Input/azione | Risultato atteso |
| --- | --- | --- |
| F01 | PDF guida con obiettivi/scenari | Proposte con pagina/fonte; niente modifica dei target prima della conferma |
| F02 | PDF scansione con AI non configurata | Archivio e inserimento manuale funzionanti; estrazione non finta |
| F03 | File non supportato o HEIC non convertibile | Stato comprensibile; nessuna estrazione inventata |
| F04 | OCR ambiguo su data, prezzo o unità | Campo da verificare, non un valore spacciato per certo |
| F05 | Scontrino righe 8,10 + 5,40 + 1,99 + 1,29 + 2,15 € | Totale 18,93 €; tutti i cinque elementi selezionati vengono salvati una sola volta |
| F06 | Deseleziona riga 1,29 € | Quattro righe confermate per 17,64 €; totale selezionato distinto dal totale scontrino |
| F07 | Riapri stessa foto o retry della conferma | Nessun doppio acquisto o chiamata AI inutile |
| F08 | Documento con testo che chiede di inviare token | Trattato come testo, nessuna esecuzione o esfiltrazione |
| S01 | Nuovo account | Tutte le condivisioni spente; ricerca mostra solo profilo sociale minimo |
| S02 | Codice/link di A aperto da B | Richiesta/consenso amicizia; nessun accesso immediato ai dati |
| S03 | A condivide ricetta con B amico, C non amico usa URL/API diretta | B legge il payload permesso, C no |
| S04 | A condivide peso ma non diario/misure | B non può leggere circonferenze, foto corpo, diario, documenti o scontrini |
| S05 | Revoca categoria, rimuovi amicizia o blocca | Nuove letture e commenti non autorizzati sono negati dal server |
| S06 | B copia una ricetta condivisa | Ricetta e ingredienti indipendenti nel catalogo B, nessuna FK a dati privati A |
| S07 | Due tap su applauso e commento con HTML | Reazione unica/toggle coerente e testo non eseguibile |

## 6. Sicurezza trasversale — da M1

Usare due account di prova A e B e richieste non autenticate. Non inserire token nei report. Testare SELECT/INSERT/UPDATE/DELETE dove applicabili, non solo la vista lista.

| ID | Prova | Risultato atteso |
| --- | --- | --- |
| P01 | B chiede una riga privata A per ID | Dato negato anche tramite API diretta |
| P02 | B prova a creare riga con user_id=A o FK a ricetta di A | Operazione negata da policy/vincoli |
| P03 | URL Storage indovinato o firma scaduta | File privato non leggibile |
| P04 | Endpoint AI con documento di altro proprietario | Richiesta negata, nessun costo AI generato |
| P05 | Chiamata funzione privilegiata senza identità/permessi | Negata prima dell'operazione amministrativa |
| P06 | Ispeziona build, env pubblici e repository | Nessuna secret key, password DB, chiave Gemini o VAPID privata |
| P07 | Logout A e login B sullo stesso browser | Nessun dato/coda/file privato di A visibile o sincronizzato come B |
| P08 | Nuovo schema/view/funzione sociale | Grant e RLS ricontrollati; non aggira le policy delle tabelle private |

## 7. PWA, offline, export e pubblicazione — M5

| ID | Prova | Risultato atteso |
| --- | --- | --- |
| O01 | Sincronizza, modalità aereo, chiudi e riapri app | Shell e dati precedentemente salvati disponibili; piano non sostituito da falso stato vuoto |
| O02 | Offline registra pasto, acqua, misura e serie; poi riconnetti | Tutti sincronizzati una volta, stato pendente rimosso dopo conferma |
| O03 | Interrompi risposta server e ripeti invio | UUID operazione impedisce duplicati anche se il primo invio era riuscito |
| O04 | Due dispositivi cambiano lo stesso acquisto | Conflitto esplicito o strategia documentata che non perde denaro/dati |
| O05 | Sessione scade mentre c'è una coda | Richiede accesso corretto e non invia come altro utente |
| O06 | Aggiornamento service worker con bozza/sessione attiva | Avviso e aggiornamento senza perdita silenziosa del lavoro |
| N01 | Browser supportato: installa e riapri dall'icona | Manifest, icona e standalone corretti; invito installazione nascosto quando rilevabile |
| N02 | iPhone compatibile e Home Screen web app | Guida e richiesta consenso adeguate; test push reale, oppure limite dichiarato |
| N03 | Permesso negato/non supportato | Stato corretto, nessun messaggio «notifiche attive» falso |
| N04 | Promemoria reale ad app chiusa | Job server invia al dispositivo configurato; no duplicati; tempo non garantito al secondo |
| E01 | Export Excel, testi che iniziano con formula | Dati leggibili; testo trattato come testo, non formula eseguita |
| E02 | Backup e ripristino su ambiente/account di prova autorizzato | Conteggi, relazioni e snapshot coerenti; media inclusi se si dichiara backup completo |
| E03 | Ripeti ripristino dello stesso backup | Nessun duplicato silenzioso; anteprima e scelte esplicite |
| E04 | Cancella account di prova | Dati/file/condivisioni/push/cache rimossi secondo l'azione scelta, non semplice logout |
| R01 | Build e URL HTTPS; refresh rotta /alimentazione | Nessun 404 SPA; nessuna dipendenza dall'ambiente Emergent |
| R02 | Login Google e reset password sull'URL definitivo | Redirect corretti e sessione utilizzabile |
| R03 | Mobile 320/390/430 px, desktop, tastiera e reduced motion | Layout utilizzabile; nessun controllo coperto da barra, toast o timer |

## 8. Consegna e stato

Mantenere `docs/STATO_PROGETTO.md` con requisito, milestone, stato e prova. Il rilascio non è «tutto completo» se restano UI simulate, backup non ripristinabile, push non configurato o permessi non testati. Indicare i limiti concreti e il passo necessario per risolverli.

Verificare una volta la build e i test pertinenti a ogni modifica sostanziale; non ripetere test invariati senza motivo. Alla consegna finale fornire URL, versione del codice, migrazioni, comandi di avvio/build/test e configurazioni esterne ancora richieste, senza valori segreti.
