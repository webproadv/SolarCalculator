# SolarCalculator

MVP della webapp di preventivazione fotovoltaica: partendo da Partita IVA, foto o PDF della bolletta (fasce F1/F2/F3, consumo annuo e spesa annua), calcola la geometria del tetto (Google Solar API), dimensiona impianto e accumulo, stima autoconsumo/immesso in rete e il beneficio economico annuo (risparmio + vendita energia GSE + CER). Impianto, accumulo e costo proposti restano sempre modificabili a mano in dashboard.

Deriva dalla bozza di progetto discussa in chat — vedi lì per architettura completa, formule e roadmap.

## Flusso applicativo

Impaginazione con **menu delle fasi a sinistra**, contenuto a destra e barra **Indietro / Avanti** in basso (`app/Shell.jsx`, `app/shell.css`; sul telefono il menu diventa una barra scorrevole in alto).

1. **Dati cliente** — Azienda · Sito e produzione (anteprima satellitare, pannelli, PVGIS) · Consumi e spesa
2. **Progetto** — Producibilità · Dimensionamento (impianto, accumulo e prezzo modificabili) · Posa sul tetto · Vantaggi economici
3. **Soluzioni** — Noleggio operativo · PPA
4. **Chiusura** — Riepilogo e documenti (PDF, Bandi, salvataggio)

Le fasi dei risultati si sbloccano dopo "Genera preventivo". Se si modificano i dati dopo il calcolo, un avviso chiede di rigenerare: la rigenerazione ripropone i valori suggeriti di impianto, accumulo e costo e azzera le modifiche non salvate.

La descrizione dettagliata dei dati richiesti è nelle sezioni seguenti, dove "dashboard" indica le fasi dei risultati.

### Fase "Acquisto diretto"
Prezzo impianto, benefici annui, flusso di cassa e proiezione a 25 anni, con effetto fiscale a scelta
(nessuno, ammortamento ordinario, iperammortamento 2026). Componente: `app/AcquistoSection.jsx`;
calcoli e parametri normativi (scaglioni, massimali, coefficiente accumulo, soglia 105%): `lib/calc.js`, costante `IPER`.

### Bolletta in foto o PDF (step Consumi)
Nello step "Consumi" si può caricare una **foto** (anche scattata dal cellulare) oppure il **PDF** scaricato dal portale del fornitore, anche trascinandolo nell'area tratteggiata. Il PDF viene inviato così com'è a Claude (documento: testo digitale + pagine come immagini, tutte le pagine) da `/api/ocr-bolletta`, con la stessa estrazione di fasce, consumo annuo, spesa e andamento mensile delle foto; la tabella mensile va comunque verificata e confermata. Limite: PDF fino a 4 MB (limite del corpo delle funzioni su Vercel), altrimenti l'app lo segnala e suggerisce una foto o un PDF più leggero. Richiede `ANTHROPIC_API_KEY`.

### Noleggio operativo: tassi e spese di istruttoria
Tabella commerciale (aggiornata il 28/12/2026) in `lib/calc.js`, `NOLEGGIO_OPERATIVO_FASCE`: tassi mensili in % del costo impianto per 36/48/60/72/84 rate (valore di riscatto 1,0%) in 6 fasce di importo (1.500–10.000, –25.000, –50.000, –100.000, –250.000, –500.000 €; il limite superiore è incluso). Rata = costo impianto × tasso ÷ 100; deduzione annua = rata × 12 × 27,9%. Spese di istruttoria una tantum: 0 € fino a 100.000 €, 150 € da 100.000,01 a 250.000 €, 350 € da 250.000,01 a 500.000 €; sono mostrate in dashboard e PDF e sottratte nel primo anno della proiezione. Fuori tabella (sotto 1.500 € o sopra 500.000 €) si usa la fascia più vicina con un avviso.

## Stato attuale

Questo è un **MVP funzionante in "modalità demo"**: senza le chiavi API configurate, ogni step usa dati di esempio (con banner `DATI DI ESEMPIO` in dashboard) così l'intero flusso — dal form ai risultati — è testabile end-to-end da subito. Con le chiavi configurate (vedi sotto), ogni step passa a dati reali.

La produzione dell'impianto (kWh/kWp) si inserisce sempre manualmente (vedi sotto): non richiede alcuna chiave, in modalità demo o reale.

## Variabili d'ambiente

Configurale nel progetto Vercel (Settings → Environment Variables) o in un file `.env.local` in locale.

| Variabile | Serve per | Senza di essa |
|---|---|---|
| `GOOGLE_SOLAR_API_KEY` | Geometria tetto e producibilità aggregata (Google Solar API — Building Insights) **e** geocodifica indirizzo→lat/lng (Google Geocoding API) — stessa chiave: vanno abilitate entrambe le API sul progetto | Usa il rilievo reale di esempio (Mecprogetti Srl, Parma) |
| `MAPBOX_ACCESS_TOKEN` | Foto satellitare statica del sito, generata lato server (Mapbox Static Images API, stile `satellite-v9`) — vedi sezione dedicata sotto | La foto satellitare non viene generata (errore mostrato in dashboard, con fallback allo schema tetto disegnato); il resto del preventivo non ne risente |
| `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN` | Anteprima satellitare interattiva nello step Azienda (Mapbox GL JS, eseguita nel browser: richiede un token esposto lato client, da cui il prefisso `NEXT_PUBLIC_`) — stesso valore di `MAPBOX_ACCESS_TOKEN`, un token pubblico Mapbox è pensato per essere esposto | L'anteprima interattiva non compare (messaggio informativo al suo posto); la foto satellitare finale in dashboard/PDF viene comunque generata da `MAPBOX_ACCESS_TOKEN` con l'inquadratura calcolata automaticamente |
| `APIFY_API_TOKEN` | Lookup ragione sociale/indirizzo da Partita IVA tramite l'actor Apify `dltik/italy-company-registry-scraper` (Registro Imprese/VIES) — fonte preferita; se non trova l'azienda si prova in automatico `jungle_synthesizer/italy-registroimprese-bilanci-scraper` (ufficiocamerale.it, più lento: 30–90 s). Se falliscono entrambi (e `OPENAPI_KEY` è assente o fallisce) il form propone l'**"✍️ Inserimento Manuale"** dei dati azienda | Se assente, si usa `OPENAPI_KEY` come alternativa |
| `OPENAPI_KEY` | Lookup ragione sociale/indirizzo da Partita IVA (openapi.com) — fallback se `APIFY_API_TOKEN` non è configurato | Usa un&apos;azienda di esempio con la P.IVA che hai inserito |
| `ANTHROPIC_API_KEY` | Lettura automatica di consumi e fasce F1/F2/F3 da foto o PDF della bolletta (Claude Vision) | L&apos;utente inserisce le percentuali manualmente con gli slider |
| `ANTHROPIC_MODEL` | Facoltativa, default `claude-sonnet-4-5-20250929` (più accurato di un modello Haiku nel leggere bollette con layout e grafici molto variabili) | — |
| `GOOGLE_SHEETS_CLIENT_EMAIL` | Email del Service Account Google usato dal bottone **"📤 Pipe"** (lista progetti) per aggiungere righe al foglio lead del team — vedi sezione dedicata sotto | Il bottone "Pipe" mostra un errore ("Integrazione Google Sheets non configurata") invece di inviare il lead; il resto dell'app non ne risente |
| `GOOGLE_SHEETS_PRIVATE_KEY` | Chiave privata (PEM) dello stesso Service Account | Come sopra |
| `GOOGLE_SHEETS_PIPE_SPREADSHEET_ID` | ID del foglio Google Sheet di destinazione (dalla URL, `.../spreadsheets/d/<ID>/edit...`) | Come sopra |
| `GOOGLE_SHEETS_PIPE_SHEET_NAME` | Facoltativa, default `PIPE` — nome del foglio (tab) dentro il file in cui va aggiunta la riga | — |
| `PDFOTTER_API_KEY` | API key [PDF Otter](https://pdfotter.github.io/slate/) usata dal bottone **"📄 PDF Noleggio"** in dashboard per riempire automaticamente il template PDF del contratto di noleggio — vedi sezione dedicata sotto | Il bottone "PDF Noleggio" mostra un errore ("Integrazione PDF Otter non configurata") invece di generare il PDF; il resto dell'app non ne risente |
| `PDFOTTER_TEMPLATE_ID` | ID del template PDF Otter da riempire (es. `tem_...`, dalla URL del template su pdfotter.com) | Come sopra |
| `PDFOTTER_TEMPLATE_ID_ACQUISTO` | ID del template PDF Otter del **"📄 PDF Acquisto"** (proposta di acquisto diretto, stessa `PDFOTTER_API_KEY`). Facoltativa: se assente si usa il template `tem_BV8fHsaWJvx5B7` | Si usa il template predefinito |

| `NEXT_PUBLIC_SUPABASE_URL` | URL del progetto Supabase (archivio progetti + whitelist accessi) | L'app non si avvia in modo funzionante: salvataggio/recupero progetti e verifica accessi falliscono |
| `SUPABASE_SERVICE_ROLE_KEY` | Chiave service role Supabase (Settings → API), usata **solo lato server** nelle API route e nel middleware — non è mai esposta al browser | Come sopra |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Chiave pubblica Clerk (autenticazione) | L'app non si avvia: Clerk richiede questa chiave |
| `CLERK_SECRET_KEY` | Chiave segreta Clerk, usata lato server | Come sopra |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL` | Impostare a `/sign-in` (pagina di login personalizzata) | Clerk userebbe l'URL di default, non la pagina del progetto |
| `NEXT_PUBLIC_CLERK_SIGN_UP_URL` | Impostare a `/sign-up` (pagina di registrazione personalizzata) | Come sopra |

Nessuna chiave è inclusa nel repository: vanno impostate separatamente da chi effettua il deploy (su Vercel: Settings → Environment Variables).

## Accesso controllato (Clerk) e archivio progetti (Supabase)

L'app è protetta da autenticazione: **nessuna pagina è raggiungibile senza aver effettuato l'accesso** (`middleware.js` la blocca a livello di richiesta, non solo lato interfaccia). Il modello di autorizzazione è "registrazione libera + whitelist email":

1. Chiunque può creare un account con Clerk (`/sign-up`) usando la propria email.
2. Dopo il login, il middleware verifica che l'email dell'utente sia presente nella tabella Supabase `authorized_emails`. Se non lo è, viene mostrata la pagina `/non-autorizzato` (o, per le chiamate API, un errore 403) e l'app resta inaccessibile.
3. Per autorizzare una persona, basta aggiungere una riga nella tabella `authorized_emails` (colonna `email`) dal SQL editor di Supabase — non serve nessuna modifica al codice o un nuovo deploy:
   ```sql
   insert into public.authorized_emails (email, note) values ('nome.cognome@esempio.it', 'Commerciale');
   ```

Ogni preventivo generato può essere salvato con il pulsante **"💾 Salva progetto"** in dashboard: viene creata una riga nella tabella Supabase `progetti`, con uno snapshot completo di azienda, preventivo, consumi mensili e valori proposti (impianto, accumulo, costo) — pensato anche per la futura funzione di stampa PDF, che potrà leggere questi stessi dati senza richiamare di nuovo le API esterne. La pagina **"📂 I miei progetti"** (in alto, sempre visibile) elenca tutti i progetti salvati da chiunque sia autorizzato — è un archivio condiviso di lavoro, non separato per singolo utente — e permette di riaprirli in dashboard con i valori con cui erano stati salvati, eliminarli definitivamente (**"Elimina"**) o inviarli come nuovo lead al foglio del team (**"📤 Pipe"**, vedi sotto).

### Invio lead a Google Sheets ("📤 Pipe")

Il bottone **"Pipe"**, accanto a "Elimina" nella lista progetti, aggiunge subito una riga (sempre in append, mai una modifica alle righe esistenti) al foglio Google Sheet condiviso del team usato per tracciare i lead commerciali — senza chiedere nulla: azienda, città, potenza impianto/accumulo, valore offerta e data sono presi dal progetto salvato, referente/cellulare/email sono quelli inseriti nello step "Consumi e spesa" del preventivo (vedi sopra), la regione è derivata dalla provincia (`lib/provinceRegioni.js`) e lo stato trattativa è sempre impostato su "In Negoziazione". Se un progetto è stato salvato prima dell'introduzione di questi contatti, o li aveva lasciati vuoti, la riga viene comunque inviata con quelle colonne vuote.

L'integrazione (`lib/googleSheets.js`) usa un Service Account Google (JWT firmato lato server, nessuna dipendenza esterna) e richiede: creare un Service Account su [Google Cloud Console](https://console.cloud.google.com/) con l'API Google Sheets abilitata, generarne una chiave JSON, condividere il foglio Google Sheet con l'email `...@...iam.gserviceaccount.com` del Service Account (permesso Editor), e impostare `GOOGLE_SHEETS_CLIENT_EMAIL` / `GOOGLE_SHEETS_PRIVATE_KEY` / `GOOGLE_SHEETS_PIPE_SPREADSHEET_ID` (vedi tabella sopra) con i valori del JSON scaricato.

### CSV / PDF Noleggio (formato Alaska)

In dashboard, i bottoni **"📤 CSV Noleggio"** e **"📄 PDF Noleggio"** generano gli stessi dati nel formato richiesto dal partner Alaska (noleggio operativo): il primo scarica il CSV a 71 colonne da caricare a mano su Alaska, il secondo compila direttamente — via [PDF Otter](https://pdfotter.github.io/slate/) — il modulo contrattuale PDF e lo scarica già pronto, senza passare dal caricamento manuale del CSV sul sito PDF Otter. I campi del template PDF Otter corrispondono 1:1 (stesso nome, stesso ordine) alle colonne del CSV — unica eccezione `pdf_otter_filename`, che è solo una colonna interna del CSV senza corrispondenza nel template — quindi i due bottoni condividono la stessa funzione di calcolo (`buildAlaskaCsvRow` in `app/page.jsx`) e restano sempre coerenti tra loro.

Entrambi usano referente/cellulare/email inseriti nello step "Consumi e spesa": se mancano, un modale li richiede al momento del clic (come già succedeva per il solo CSV).

Il PDF Noleggio scaricato si chiama **"Proposta noleggio &lt;nome azienda&gt;.pdf"** — analogamente, il bottone "🖨️ Stampa preventivo" (vedi sotto) propone come nome file **"Analisi Energetica &lt;nome azienda&gt;.pdf"**. In entrambi i casi &lt;nome azienda&gt; è la ragione sociale ripulita dalla forma societaria in coda (S.r.l., S.p.A., S.n.c., S.a.s., Soc. Coop., ecc. — vedi `lib/naming.js`, funzione `nomeAziendaPulito`), non l'estensione o altro testo. Per "Stampa preventivo" il meccanismo è impostare `document.title` appena prima di `window.print()` (i browser propongono il titolo della pagina come nome file di default quando si sceglie "Salva come PDF"), ripristinandolo subito dopo.

L'integrazione (`lib/pdfOtter.js`) chiama l'endpoint "Fill in a PDF Template" di PDF Otter (Basic Auth, API key come username) e richiede: un account PDF Otter con il template del contratto già caricato (i nomi dei campi del template — leggibili con `GET /api/v1/pdf_templates/<id>`, che li elenca in un array `fields` — devono corrispondere ai nomi delle colonne in `ALASKA_HEADERS`), e le variabili d'ambiente `PDFOTTER_API_KEY` / `PDFOTTER_TEMPLATE_ID` (vedi tabella sopra).

Lo schema del database si trova in `supabase/migrations/` (compatibile con l'integrazione GitHub di Supabase per la sincronizzazione automatica delle migrazioni: se collegata, basta un push su `main` per applicarlo; in alternativa va incollato manualmente nello SQL editor di Supabase).

## Foto satellitare del sito

Appena la dashboard è pronta, l'app genera **automaticamente** (nessun bottone da premere) una foto aerea del sito — mostrata sia in alto in dashboard (riquadro anagrafica azienda) sia nella sezione A ("Producibilità fotovoltaica") sia nel PDF stampabile.

La foto viene presa dalla **Mapbox Static Images API** (stile `satellite-v9`, vista satellitare pura senza etichette; endpoint `/api/roof-image`).

**Anteprima interattiva e inquadratura scelta a mano (step Azienda).** Appena sono note le coordinate dell'azienda (dopo il lookup Partita IVA, o dopo averle corrette a mano), lo step "Azienda" mostra un'anteprima satellitare interattiva (componente `SatellitePreviewMap`, Mapbox GL JS eseguita nel browser) con lo stesso stile e lo stesso rapporto d'aspetto (8:5, come l'immagine 640×400 finale) della foto statica generata più avanti: quello che si vede in anteprima è quindi esattamente quello che comparirà in dashboard e nel PDF. Si può trascinare per spostare il centro e usare i pulsanti +/− (o lo scroll) per lo zoom; il pulsante "↺ Ricentra su indirizzo" riporta la mappa sulle coordinate correnti dell'azienda (utile dopo aver corretto lat/lng a mano). L'ultima inquadratura vista dall'utente viene ricordata e usata al posto del calcolo automatico quando si genera il preventivo — se lo step Azienda non viene mai mostrato con coordinate valide (es. riapertura diretta di un progetto salvato, che passa subito alla dashboard), si usa il calcolo automatico descritto sotto.

Quando l'anteprima interattiva non è disponibile (token `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN` non configurato), al suo posto compare un messaggio informativo e l'inquadratura della foto finale torna a essere calcolata automaticamente — la generazione della foto vera e propria (lato server, `MAPBOX_ACCESS_TOKEN`) non dipende in alcun modo dall'anteprima.

**Perché Mapbox e non Google.** Una versione precedente usava la Google Maps Static API (`maptype=satellite`), ma dall'8 luglio 2025 Google blocca le immagini satellitari/hybrid per i progetti con fatturazione in area EEA (Europa), come adeguamento al Digital Markets Act — la richiesta risponde `403` con `"satellite and hybrid map types are not available for your account and region"` (vedi [Maps Static API adjustments for EEA customers](https://developers.google.com/maps/comms/eea/maps-static) e, per lo stesso motivo, [Map Tiles API adjustments for EEA customers](https://developers.google.com/maps/comms/eea/map-tiles)). Per un account italiano l'unica via che Google lascia aperta per il satellite è lato browser (Maps JavaScript API) o negli SDK nativi Android/iOS — non utilizzabile per generare una singola immagine statica lato server come serve qui (dashboard/PDF). Mapbox non ha questa restrizione ed espone la stessa identica logica (chiamata REST → immagine statica): è quindi il sostituto più diretto, cambia solo il fornitore, non l'architettura.

Ancora prima, la foto veniva presa dal layer RGB della Google Solar API (`dataLayers.get`): quella richiesta è nel livello di prezzo "Enterprise", disponibile solo dove Google ha fatto un rilievo dettagliato dell'edificio, e falliva spesso ("nessun layer RGB disponibile") anche per indirizzi normalmente coperti da satellite. Mapbox ha invece copertura satellitare pressoché ovunque, quindi la foto viene generata anche quando `buildingInsights` non ha un rilievo del tetto per l'indirizzo (`roofDataUnavailable`).

**Configurazione.** Serve un access token Mapbox (separato dalla chiave Google usata per Solar/Geocoding):
1. Crea un account gratuito su [mapbox.com](https://www.mapbox.com/) (il piano gratuito copre circa 50.000 richieste al mese, sommando Static Images API e Mapbox GL JS, ben oltre l'uso previsto).
2. In **Account → Tokens** copia il "Default public token" (inizia con `pk.`).
3. Impostalo come **due** variabili d'ambiente, entrambe con lo stesso valore: `MAPBOX_ACCESS_TOKEN` (usata lato server per generare la foto finale) e `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN` (usata lato browser per l'anteprima interattiva — un token pubblico Mapbox è pensato per essere esposto al client, a differenza delle chiavi Google usate altrove in questo progetto). Su Vercel: Settings → Environment Variables; in locale: `.env.local`.

Nota: una versione ancora precedente disegnava anche i singoli pannelli sovrapposti alla foto; è stata rimossa perché l'allineamento non era affidabile su tutti i siti — la superficie utile per i pannelli si stima dai dati aggregati di `buildingInsights` (area massima/numero pannelli), mostrati in sezione A, non da un disegno pixel-per-pixel.

Se la generazione fallisce comunque (errore di rete, token mancante o non valido, ecc.), l'errore è mostrato in dashboard con fallback allo schema tetto disegnato; il resto del preventivo (numeri, dimensionamento, economics) non ne risente, perché la generazione immagine è indipendente da `/api/quote`.

## Calcolo di produzione, dimensionamento e fabbisogno diurno/notturno

`/api/quote` calcola la produzione specifica del sito (kWh/kWp/anno, annua e mensile) con **PVGIS v6** (`/power/broadband`, nessuna API key: `fetchPvgisProduzione` in `lib/sources.js`) — non c'è più il campo "Produzione annuale FV" nello step Consumi. Inclinazione ed orientamento dei pannelli si inseriscono nel form (step 0, dopo aver centrato la mappa; default 10° e Sud): convenzione **0 = Sud, +90 = Ovest, −90 = Est, ±180 = Nord**, convertita in azimut v6 `surface_orientation = (180 + orientamento + 360) % 360`. L'orientamento si può impostare anche cliccando/trascinando sulla bussola interattiva (`app/OrientamentoDial.jsx`, nord in alto come sulla mappa). Il pulsante *Calcola anteprima produzione* (`/api/pvgis`) mostra i kWh/kWp annui e il profilo mensile: si possono cambiare i gradi e ricalcolare, e solo con un'anteprima aggiornata si attiva *Conferma produzione e continua*. Le **perdite di sistema** si inseriscono nel form insieme a inclinazione e orientamento (0-50%, default 14%; `system_efficiency = 1 − perdite/100`, es. 14% → 0,86): cambiandole l'anteprima va ricalcolata, e il valore usato compare in dashboard e nel PDF; i progetti salvati prima di questo campo si riaprono con 12%. Ipotesi fisse: pannelli **monocristallini 2025 su tetto** (`cSi:Free standing 2025`; per moduli integrati nella copertura cambiare `PVGIS_MODULO` in `cSi:Integrated 2025`, -3% circa di resa), media degli anni 2014-2024. Il calcolo è a 1 kWp e si riscala linearmente sui kWp proposti, quindi modificare l'impianto in dashboard non richiama PVGIS. Il punto usato è la posizione del tetto confermata nell'anteprima satellitare (altrimenti l'indirizzo). I progetti salvati prima di PVGIS si ricalcolano con PVGIS alla riapertura (taglia, accumulo e costo salvati restano; cambiano produzione e valori derivati). Tutto il resto si deriva da lì, in `lib/calc.js`:

- **Fabbisogno diurno/notturno** — dai consumi per fascia F1/F2/F3 (in kWh, non solo percentuali) e dai giorni lavorativi dichiarati (`diurnoNotturno`):
  - 5 giorni/settimana: `Diurno = F1`
  - 6 giorni/settimana: `Diurno = F1 + F2 × 0,33`
  - 7 giorni/settimana: `Diurno = F1 + F2 × 0,33 + F3 × 0,5`
  - `Notturno = Totale − Diurno`
- **Impianto proposto (suggerito)** — `sizeSystemFromProduzione`: `Consumo totale annuo ÷ Produzione specifica annua PVGIS (kWh/kWp)`.
- **Accumulo proposto (suggerito)** — `sizeBatteryFromNotturno`: `Consumo notturno annuo ÷ 365`.
- **Impianto proposto, Accumulo proposto e Costo impianto proposto** sono tre campi editabili in dashboard (sezione B), precompilati con i valori suggeriti sopra ma sempre modificabili: da questi tre valori si ricalcolano in tempo reale produzione, autoconsumo, benefici economici e payback.
- **Produzione mensile dell'impianto** — `monthlyProductionFromPvgis`: produzione specifica mensile PVGIS (kWh/kWp, gen→dic) × impianto proposto; la produzione annua totale è la somma dei 12 mesi. (`monthlyProductionFromShares` e `MONTHLY_PRODUCTION_SHARES` restano solo come fallback per i progetti salvati se PVGIS non risponde alla riapertura.)
- **Grafico combinato mensile** (fondo sezione "Vantaggi") — consumi mensili impilati (diurno/notturno) affiancati alla produzione mensile stimata, sulla stessa scala kWh. In modalità "foto bolletta" (nessun dettaglio mensile disponibile) il consumo annuo è distribuito in parti uguali sui 12 mesi; in modalità manuale usa i valori reali della tabella mensile.
- **Grafico e tabella dei soli consumi mensili** (card "Riepilogo consumi", sezione B) — stessi valori diurno/notturno mese per mese del grafico combinato sopra, ma senza la produzione: un grafico a barre impilate affiancato alla tabella con gli stessi 12 valori, per leggere a colpo d'occhio l'andamento dei consumi del cliente accanto ai numeri esatti. Nella pagina corrispondente del PDF stampabile compare solo il grafico, a piena larghezza (senza la tabella).

La geometria del tetto (Google Solar API `buildingInsights`) resta usata solo come riferimento (area massima disponibile, foto satellitare), non per calcolare la produzione. L'endpoint `/api/pvgis` (body `{lat, lng}`) espone la stessa funzione PVGIS usata da `/api/quote`; la usa anche la riapertura dei progetti salvati prima dell'introduzione di PVGIS.

## Sviluppo locale

```bash
npm install
npm run dev
```

## Note tecniche

- Next.js 16 (App Router), nessuna dipendenza UI esterna — CSS puro, grafici SVG fatti a mano.
- Le formule di dimensionamento ed economiche sono in `lib/calc.js`, documentate inline.
- Le chiamate alle fonti esterne sono centralizzate in `lib/sources.js`.
- Tariffe di vendita energia GSE (0,11 €/kWh) e CER (0,07 €/kWh) sono default configurabili in `lib/calc.js` — non hard-coded nel senso stretto, ma non ancora esposte come impostazione utente in UI (prossimo passo naturale).
- Le percentuali di autoconsumo (`lib/calc.js`, `estimateSelfConsumption`) sono una euristica di partenza basata sul rapporto produzione/consumo, non su un profilo di carico orario reale — da tarare con dati di settore prima di un uso commerciale vincolante.

## Limiti noti (MVP)

- Il primo "Salva progetto" crea una riga in `progetti`; da lì in poi il bottone diventa "Aggiorna progetto" e aggiorna quella stessa riga (utile per cambiare impianto/accumulo/costo proposti senza rifare il percorso guidato se il cliente vuole un dimensionamento diverso). Il bottone "Salva come nuova revisione" resta disponibile per chi vuole comunque tenere uno storico esplicito creando una nuova riga invece di sovrascrivere quella attuale.
- Aprendo un progetto salvato da "I miei progetti" la foto satellitare viene ripristinata da quella salvata nello snapshot (colonna `dati`), non rigenerata: se nel frattempo Mapbox cambiasse l'immagine disponibile per quell'area, la foto mostrata resta quella del salvataggio originale (o dell'ultimo aggiornamento).
- L'archivio progetti è condiviso tra tutti gli utenti autorizzati (non è diviso per singolo utente): adatto a un piccolo team che lavora sugli stessi clienti.
- Nessuna generazione PDF del preventivo (previsto in seguito: i dati necessari sono già salvati per intero nella colonna `dati` di `progetti`).
- Nessuna mappa interattiva per confermare/spostare il pin sull&apos;edificio (solo campi lat/lng editabili).
- Il conteggio pannelli e la superficie utile restano stime aggregate (modulo da 505 Wp, ≈4,1 m²/kWp) dai dati di `buildingInsights`, non un progetto elettrico/strutturale reale del tetto.
- La scheda con la geometria di dettaglio dei segmenti di tetto (aree, pitch, azimuth) non è più mostrata in dashboard: resta usata solo internamente per dimensionare l'inquadratura della foto satellitare.
- In modalità "foto bolletta", la lettura automatica di consumo annuo e spesa annua dipende da quanto è effettivamente leggibile nella foto caricata (molte bollette non riportano un totale annuo esplicito): quando non rilevabili, questi due campi vanno inseriti a mano nella stessa schermata.
- Il grafico combinato mensile consumi/produzione usa, in modalità "foto bolletta", un consumo distribuito in parti uguali sui 12 mesi (nessuna stagionalità): è un'approssimazione dichiarata in dashboard, non un profilo di carico reale. In modalità manuale il grafico riflette invece i valori mensili realmente inseriti.
- La produzione è una stima PVGIS con ipotesi fisse (inclinazione, orientamento e perdite di sistema inseriti nel form) sulla posizione del tetto confermata: non considera ombreggiamenti locali, orientamento reale della falda o degrado dei moduli oltre il primo anno.

### PDF Acquisto

Accanto a "📄 PDF Noleggio", il bottone **"📄 PDF Acquisto"** riempie il template PDF Otter della proposta di acquisto diretto (`/api/pdf-acquisto`, mappatura in `buildAcquistoFieldMap` in `app/page.jsx`; i nomi dei campi sono quelli del template: `Azienda, via, cap, citta, … risp25, vant`) e scarica **"Proposta acquisto &lt;nome azienda&gt;.pdf"**. Usa gli stessi dati del preventivo e gli stessi contatti (referente/cellulare/email) del PDF Noleggio; `pec`, `iban`, `sdi`, `codfis`, telefoni, `wall` e `vant` restano vuoti perché non hanno una fonte.

### Bolletta residua (mensile)

Nella Sezione C (dashboard e PDF) ogni mese riporta il **prelievo da rete** (consumo diurno + notturno − autoconsumo) e la **bolletta residua** = prelievo × costo medio dell'energia (`economics().prezzoMedio`, IVA esclusa), arrotondata all'euro (`bollettaResiduaMensile` in `lib/calc.js`). La somma dei 12 mesi è il valore "Bolletta residua" usato nel flusso di cassa del noleggio (`flussoCassaNoleggio(..., bollettaResiduaAnnua)`), in dashboard e nel PDF.

### Simulazione posa pannelli (Sezione B)

Dopo il dimensionamento, la card "Simulazione posa pannelli sul tetto" mostra la mappa satellitare (Mapbox) con gli **strumenti a destra** (sotto la mappa sugli schermi stretti). In alto si sceglie il modulo (riferimento: Trina Vertex S+ TSM-NEG18R.28, 505 Wp, 1961 × 1134 × 30 mm). Il pannello contiene: pulsanti **Blocco, Togli, Annulla, Cancella, Sole, Rilievo**; comandi del blocco selezionato. Sopra la mappa ci sono due strisce sempre visibili: il contatore moduli posati/richiesti con i kWp e le specifiche di posa (verticali/orizzontali, tipo di tetto, tilt, distanza tra moduli e tra file, anti-ombra), riferite al blocco selezionato o ai prossimi. Non si disegnano più aree del tetto né ostacoli.

**Posa dei moduli** (`app/PosaManuale.jsx`, geometria in `lib/blocchi.js`). La posa è solo manuale: "Blocco", primo clic sul primo modulo, si muove il mouse per allungare la fila, clic, si muove di lato per aggiungere file, clic. Un blocco si trascina, si ridimensiona con i pulsanti "+", si replica nelle quattro direzioni, si ruota, si elimina; si possono togliere singoli moduli. Tastiera: frecce 5 cm (Shift 50 cm), Canc, Esc, Invio. **Non si posano più moduli di quelli richiesti dalla taglia dell'impianto** (creazione, ampliamento, replica e ripristino si fermano al limite). Se la taglia viene ridotta dopo la posa, il contatore propone "Togli gli extra"; se i moduli posati sono diversi dalla taglia propone di portare l'impianto ai kWp posati. L'app segnala i moduli sovrapposti. I blocchi sono salvati in `posa.blocchi`. I progetti salvati con la vecchia posa automatica conservano le immagini nel PDF ma nell'editor vanno riposizionati i moduli.

La vista 3D (`app/RoofScene3D.jsx`, Three.js) e la pianta con i moduli finiscono nel PDF e nel progetto salvato (campo `posa`). È una simulazione indicativa, non un progetto esecutivo. Richiede `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN`.

**Irradiazione solare** (`app/Irraggiamento.jsx`, `POST /api/irraggiamento`). Il pulsante "Sole" negli strumenti stende sulla mappa l'irradiazione annua dei tetti (Google Solar API, livello `annualFlux`, kWh/kW·anno, ombre comprese) con scala colori e valore sotto il puntatore, e ordina i blocchi posati confrontando quel dato con la resa PVGIS per pendenza e verso di ciascuno. Richiede `GOOGLE_SOLAR_API_KEY`; dove Google non ha copertura resta il solo confronto PVGIS. Ogni scaricamento è una chiamata Data Layers a pagamento.

**Rilievo reale (foto e quote Google).** Il pulsante "Rilievo" chiama `POST /api/solar-layers`, che scarica da Google Solar API (`dataLayers:get`) il modello digitale delle superfici (DSM, 0,1–0,5 m) e la foto aerea RGB, li ricampiona (`lib/solarLayers.js`, proiezione UTM esatta) su una griglia locale in metri ±90 m centrata sul sito e restituisce quote (Int16, cm) e foto JPEG. Richiede la stessa `GOOGLE_SOLAR_API_KEY` con la **Solar API abilitata**; la copertura non è garantita ovunque (altrimenti l'app lo segnala e resta la vista semplice). Con il rilievo attivo la foto Google viene mostrata sulla mappa sotto i moduli; la vista 3D (`RoofScene3D`) costruisce la mesh di terreno, edifici e alberi dal DSM con la foto sopra e appoggia ogni blocco sul piano del tetto rilevato (`lib/rilievo.js`). La vista è centrata sul tetto che ospita i moduli: si ruota e si ingrandisce, senza trascinamento laterale. Nel PDF compare l'attribuzione "Imagery © Google". Da verificare lato legale/commerciale: condizioni d'uso Google per l'uso delle immagini nei preventivi.



### Collegamento con l'app Bandi Fotovoltaico

In dashboard, accanto a "Stampa preventivo", il pulsante **🏛️ Bandi per questo cliente** apre in una nuova scheda `https://bandi-fotovoltaico.vercel.app/?piva=<11 cifre>` (indirizzo modificabile con la variabile `NEXT_PUBLIC_BANDI_URL`). Il pulsante compare solo se la partita IVA del cliente ha 11 cifre.

Perché la ricerca parta da sola, **l'app dei bandi deve leggere il parametro `piva`** all'apertura. Esempio per una pagina client di Next.js (adatta i nomi `setPiva` e `cercaBandi` a quelli reali dell'app):

```js
useEffect(() => {
  const piva = new URLSearchParams(window.location.search).get("piva");
  if (/^\d{11}$/.test(piva || "")) {
    setPiva(piva);   // precompila il campo
    cercaBandi(piva); // lancia subito la ricerca dei bandi in target
  }
}, []);
```

### Keep-alive di Supabase (piano Free)

Per evitare la pausa del progetto Supabase dopo 7 giorni di inattività, `vercel.json` definisce un cron (ogni 3 giorni alle 06:00 UTC) che chiama `GET /api/cron/supabase-keepalive`, la quale esegue una query di conteggio su `progetti` e `authorized_emails`. La rotta è protetta da `CRON_SECRET`: va creata la variabile d'ambiente `CRON_SECRET` (stringa casuale lunga) su Vercel, poi redeploy. Dettagli e procedura riutilizzabile in `docs/PROCEDURA-KEEPALIVE-SUPABASE.md`.

## Versione v2 della grafica (branch `v2-ui`)

Nuovo look "Verde energia" e layout adatto al telefono, senza toccare la logica di calcolo:

- `app/theme-v2.css` (caricato dopo `globals.css`): palette, tipografia (Inter + Manrope), barra superiore, stepper a 3 passi, navigazione a pillole tra le sezioni A–E, card KPI, barra azioni a griglia su mobile, pulsanti Indietro/Avanti fissi in basso, tabelle scorrevoli, lista progetti a schede su telefono.
- PDF "Stampa preventivo" in stile bolletta energetica: copertina con riquadri cliente/consumi, riquadro importo evidenziato, KPI, barra di composizione del beneficio, grafico consumi/produzione, indicatori circolari; testate di pagina colorate, tabelle a righe alternate, "Pagina X di N".
- `main` resta invariato: per tornare al vecchio look basta non fare il merge (o togliere l'import di `theme-v2.css` in `app/layout.jsx`).

## Stampa analisi: scelta modalità e consulente

Il pulsante **"Stampa analisi"** apre prima una finestra di scelta (`StampaDialog` in `app/StampaSezioni.jsx`):

- **Cosa stampare**: una o più tra *Acquisto diretto*, *Acquisto con ammortamento ordinario* (sezione a sé, con risparmio fiscale e saldo cumulato), *Noleggio operativo*, *PPA* (la PPA è disponibile solo se il calcolo PPA è pronto). Ogni modalità ha la propria sezione dedicata nel PDF, con lettere di sezione e "Pagina X di N" calcolati dinamicamente.
- **Consulente**: scelta tra quelli di `lib/consulenti.js` (Maurizio Galli, Mirko Iovenitti — Sales Director). L'ultima scelta è ricordata in `localStorage` (`consulenteId`). Per aggiungerne uno basta una nuova voce nella lista.
- La sezione **PPA** è vista dal lato cliente (risparmio, costo energia, flussi di cassa del cliente), non i KPI di 3G Trade. La sezione **Acquisto diretto** usa `analisiAcquisto()` (`lib/calc.js`), la stessa funzione della schermata.
- Intestazione di pagina: solo il logo 3G Trade. Il consulente compare solo nel piè di pagina (nome, ruolo, telefono, email); nessun URL nel footer.
- Anche i pulsanti **PDF Noleggio**, **PDF Acquisto** e **PDF PPA** chiedono prima il consulente (`ConsulenteDialog`).
- Il PDF usa `@page { margin: 0 }` (stile iniettato solo durante la stampa) con padding sulle pagine, così Chrome non aggiunge data/URL ai margini. Se il browser li mostra comunque, disattivare "Intestazioni e piè di pagina" nella finestra di stampa.

## Listino 3G Trade (prezzi di vendita e costo interno PPA)

Il listino fotovoltaico è nel database (migrazione `supabase/migrations/20261221100000_listino_fv.sql`, **da applicare su Supabase**): tabelle `listini_fv` (versionata, un solo listino attivo; parametri batteria) e `listino_fv_righe` (da 20 a 100 kWp a passi di 5: prezzo di vendita, costo interno PPA, assicurazione annua; importi imponibili). Solo prezzi, nessuna componente. Per cambiare listino si inserisce una nuova versione e la si attiva (`attivo = true`, prima disattivando quella corrente): i preventivi già salvati conservano i prezzi usati in `dati.listinoSnapshot`. `GET /api/listino` lo legge lato server; se la tabella non c'è ancora risponde con la copia integrata in `lib/listino.js` (`fallback: true`, segnalato in pagina).

I calcoli sono in `lib/listino.js` (funzioni pure, test con `npm test`):

- **Taglie fuori listino**: interpolazione lineare tra le due taglie vicine; sotto 20 o sopra 100 kWp, retta ai minimi quadrati sulle 3 taglie più vicine, segnalata come "fuori listino".
- **Vendita** (Dimensionamento e Acquisto): il costo impianto si compila da solo con prezzo di listino + batterie a 2.600 € per modulo da 6,4 kWh (moduli arrotondati per eccesso); resta modificabile e la pagina mostra lo scostamento dal listino, con "Ripristina listino".
- **PPA**: il costo impianto è il **costo interno** di listino + batterie a 2.000 €/modulo, modificabile. L'**assicurazione** (2% del costo interno, modificabile) è una voce a parte, si paga per tutti gli anni della PPA e riduce margine, guadagno netto e ritorni di 3G Trade (`assicurazioneAnnua` in `calcolaPpa` e `configurazioneOttimale`, `lib/ppa.js`; senza il parametro i risultati sono identici a prima). Come il resto del modello PPA, gli importi sono in euro di oggi. Rientro e tariffa necessaria restano calcolati sui soli ricavi (come prima); il rientro "con assicurazione" è nella card "Lato 3G Trade".
- **Ritorno**: la card "Lato 3G Trade" (sezione PPA) mostra margine con assicurazione, rientro, ritorno semplice totale/annuo e IRR annuo (flussi annuali: anno 0 = anticipo − costo impianto; anni successivi = ricavi − assicurazione, euro di oggi); il PDF PPA riporta ritorno annuo e IRR annuo.

- **Acquisto**: con l'ammortamento ordinario vale il prezzo di listino (o quello modificato). Scegliendo l'iperammortamento si somma una maggiorazione di 380 €/kWp (`ACQUISTO_DEFAULTS.maggiorazioneIperEurKwp`, in `lib/calc.js`) per l'obbligo di usare pannelli 3Sun ad alta efficienza prodotti in Italia, più costosi: la maggiorazione è mostrata in evidenza in pagina e nel PDF di stampa, e la tabella dell'iperammortamento parte dal costo maggiorato (soggetto ai massimali di costo). Le opzioni fiscali dell'Acquisto sono ora salvate col progetto.

## Ipotesi di proiezione pluriennale

Tutti i calcoli a più anni (dashboard e PDF) usano le ipotesi di `lib/proiezione.js` (`IPOTESI`), modificabili in un solo punto:

- pannelli: perdita di efficienza 0,5% l'anno (kWh in calo, quindi anche energia immessa);
- tariffe energetiche (costo dell'energia acquistata dalla rete): +4% l'anno (cresce il risparmio in bolletta e la spesa "senza impianto");
- denaro: svalutazione 1,5% l'anno (ISTAT): i saldi e i totali sono in **euro di oggi** (flusso dell'anno n ÷ 1,015^n); il rientro si calcola su questi flussi;
- contributo GSE: +1% l'anno per 20 anni; contributo CER: tariffa fissa per 20 anni (poi zero);
- l'anno 1 coincide con i valori di partenza: aumenti e degrado partono dall'anno 2.

Dove si applicano: "Vantaggi economici" (rientro e card "Benefici nel tempo"), Acquisto diretto (con ammortamento ordinario sempre incluso e iperammortamento opzionale; tabella con saldo senza/con ammortamento), Noleggio operativo (benefici che crescono, rata fissa), PPA (ricavi: tariffa fissa sui kWh F1 in calo + GSE crescente; lato cliente: spesa senza impianto crescente), PDF analisi, campi `spesaen`, `risp25`, `aum`, `istat` e `payback` del PDF Acquisto (Otter).

## Business Plan Immissione (opzione di stampa)

Terza voce nella finestra di "Stampa Analisi": tabella anno per anno da 1 a 20 (durata di GSE e CER) con autoconsumo (kWh costanti nel tempo, €/kWh, risparmio), energia ceduta al GSE (kWh, tariffa, ricavo), energia condivisa in CER (70% dell'energia ceduta × 0,07 €/kWh fisso, 20 anni), costi di gestione (1% l'anno del valore dell'impianto, costanti), flusso di cassa e cumulato in euro di oggi. L'autoconsumo è sempre calcolato con la quota del progetto (la parte restante è ceduta al GSE). Calcolo in `businessPlanImmissione()` (`lib/proiezione.js`), pagina in `SezioneBusinessPlan` (`app/StampaSezioni.jsx`).

Ogni pagina dei PDF riporta "Calcoli indicativi, non vincolanti" nel piè di pagina; in dashboard la dicitura sta sotto il titolo di ogni fase.

## Produzione inserita a mano (se PVGIS non è disponibile)

Nello step "Sito e produzione" il campo facoltativo "Produzione annua manuale (kWh/kWp·anno)" (300–2.500) evita la chiamata a PVGIS: la produzione mensile si ricava dal valore annuo con un profilo mensile tipico italiano (`PROFILO_MENSILE_PRODUZIONE_PCT` in `lib/calc.js`, somma 100%). Il dato manuale è indicato in dashboard e PDF; un progetto salvato lo conserva. Campo vuoto = PVGIS come prima.
