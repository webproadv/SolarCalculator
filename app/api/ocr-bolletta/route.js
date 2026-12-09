import { NextResponse } from "next/server";
import sharp from "sharp";

// La lettura di un PDF di più pagine può richiedere più tempo di una foto.
export const maxDuration = 60;

// Estrae i dati di consumo (fasce F1/F2/F3, consumo annuo, spesa annua,
// andamento mensile) da una foto o da un PDF di bolletta elettrica italiana
// usando un modello Claude con visione. Il PDF viene inviato al modello come
// documento (testo + pagine come immagini), senza conversioni lato server. Richiede ANTHROPIC_API_KEY.
// Se la key non è configurata, ritorna null: il frontend passa
// automaticamente all'inserimento manuale.
//
// Note sull'affidabilità della lettura (motivo delle scelte sotto):
// - Le foto scattate da cellulare arrivano spesso ruotate: l'orientamento
//   EXIF viene normalizzato prima di inviare l'immagine al modello.
// - L'output è vincolato con un tool JSON-schema (tool_choice forzato)
//   invece di chiedere "rispondi solo con JSON" e fare regex sul testo:
//   elimina un'intera classe di errori di parsing.
// - Un'unica lista andamento_consumi copre sia il caso "solo totale
//   mensile" sia il caso "totale già scomposto per fascia F1/F2/F3":
//   in una versione precedente questi erano due liste separate
//   (andamento_consumi + dettaglio_mensile_fasce, entrambe con campi
//   kWh obbligatori), e i campi obbligatori spingevano il modello a
//   inventare 0 come segnaposto quando non era sicuro di un valore o
//   quando doveva scegliere in quale delle due liste inserire una voce,
//   producendo una tabella tutta a zero. Un'unica lista con soli i campi
//   letti con certezza valorizzati (gli altri null) evita la scelta
//   forzata e riduce il rischio di valori inventati.
// - Il grafico "andamento dei consumi" delle bollette italiane mostra
//   quasi sempre una finestra mobile di 12 mesi (non l'anno solare
//   gennaio-dicembre): al modello viene chiesto di leggere mese E anno di
//   ogni voce, poi il server riallinea i valori nell'array fisso
//   gennaio->dicembre atteso dal frontend, preferendo l'anno più recente
//   in caso di doppioni.
// - Il server scarta come inaffidabile qualunque voce con valori
//   interamente a zero (un mese/fascia realmente a 0 kWh è di fatto
//   inesistente in una bolletta reale): è quasi sempre un segnaposto
//   inventato dal modello, mai un dato vero.

const TOOL_NAME = "estrai_dati_bolletta";

const TOOL_SCHEMA = {
  name: TOOL_NAME,
  description:
    "Registra i dati letti da una foto di bolletta elettrica italiana. Usa null per qualsiasi valore che non riesci a leggere con sufficiente certezza: non stimare o inventare mai numeri, e non usare mai 0 come segnaposto.",
  input_schema: {
    type: "object",
    properties: {
      tariffa_a_fasce: {
        type: ["boolean", "null"],
        description:
          "true se la bolletta ha una tariffazione multioraria a fasce F1/F2/F3, false se è monoraria/fascia unica, null se non determinabile.",
      },
      f1_pct: { type: ["number", "null"], description: "Percentuale di consumo in fascia F1 (0-100)." },
      f2_pct: { type: ["number", "null"], description: "Percentuale di consumo in fascia F2 (0-100)." },
      f3_pct: { type: ["number", "null"], description: "Percentuale di consumo in fascia F3 (0-100)." },
      consumo_annuo_kwh: {
        type: ["number", "null"],
        description:
          "Consumo totale annuo in kWh, se indicato esplicitamente in bolletta oppure ricavabile sommando andamento_consumi letto per intero (tutti e 12 i mesi).",
      },
      spesa_annua_euro: {
        type: ["number", "null"],
        description:
          "Spesa/importo totale su base annua in euro, SOLO se la bolletta riporta esplicitamente un totale annuale. Se riporta solo un importo periodico (mensile, bimestrale, ecc.) non estrapolare: usa null.",
      },
      andamento_consumi: {
        type: "array",
        description:
          "Una voce per ciascun mese che riesci a leggere con sufficiente certezza da un grafico o tabella dei consumi (es. 'andamento dei consumi', 'dettaglio consumi', un riepilogo letture, o una tabella con colonne come Mese|F1|F2|F3|Totale). NON includere una voce per un mese che non riesci a leggere con certezza — ometterlo è sempre meglio che indovinare o mettere 0.",
        items: {
          type: "object",
          properties: {
            mese: {
              type: "integer",
              minimum: 1,
              maximum: 12,
              description: "Numero del mese (1=gennaio ... 12=dicembre), letto dall'etichetta della voce (non assumere l'ordine gennaio->dicembre).",
            },
            anno: { type: ["integer", "null"], description: "Anno a 4 cifre se indicato per questa voce, altrimenti null." },
            totale_kwh: {
              type: ["number", "null"],
              description:
                "Totale kWh del mese, se la fonte lo riporta direttamente. Lascia null se conosci solo la scomposizione per fascia (f1_kwh/f2_kwh/f3_kwh): il totale verrà calcolato sommandoli automaticamente.",
            },
            f1_kwh: {
              type: ["number", "null"],
              description:
                "kWh in fascia F1 per quel mese, SOLO se la fonte riporta esplicitamente questo valore separato per fascia (es. colonna F1 in una tabella, o un numero scritto accanto al segmento). Se la fonte mostra solo una barra/colonna colorata SENZA numeri di fascia, NON stimare tu questo valore: usa invece f1_pct_mese (vedi sotto) e lascia f1_kwh a null — il valore in kWh verrà calcolato automaticamente dal sistema moltiplicando la percentuale per il totale del mese.",
            },
            f2_kwh: { type: ["number", "null"], description: "kWh in fascia F2 per quel mese (stessa logica di f1_kwh: solo valore esplicito, altrimenti null e usa f2_pct_mese)." },
            f3_kwh: { type: ["number", "null"], description: "kWh in fascia F3 per quel mese (stessa logica di f1_kwh: solo valore esplicito, altrimenti null e usa f3_pct_mese)." },
            f1_pct_mese: {
              type: ["number", "null"],
              description:
                "Percentuale (0-100) del consumo di QUESTO mese nella fascia F1, da usare quando la fonte mostra una barra/colonna impilata colorata (legenda F1/F2/F3) SENZA numeri di fascia espliciti, ma con il totale del mese scritto come testo. Stima SOLO la proporzione visiva occupata dal colore F1 nell'altezza della barra di quel mese (es. se il segmento F1 occupa circa il 60% dell'altezza totale, f1_pct_mese = 60) — non calcolare tu i kWh, non moltiplicare per il totale: a quello pensa il sistema. f1_pct_mese+f2_pct_mese+f3_pct_mese devono sommare approssimativamente a 100. Usa null se non c'è alcuna barra colorata per quel mese, o se hai già compilato f1_kwh/f2_kwh/f3_kwh espliciti.",
            },
            f2_pct_mese: { type: ["number", "null"], description: "Percentuale (0-100) del mese in fascia F2, stessa logica di f1_pct_mese (colore F2)." },
            f3_pct_mese: { type: ["number", "null"], description: "Percentuale (0-100) del mese in fascia F3, stessa logica di f1_pct_mese (colore F3)." },
          },
          required: ["mese"],
        },
      },
      confidence: {
        type: "string",
        enum: ["alta", "media", "bassa"],
        description: "Affidabilità complessiva della lettura.",
      },
      note: {
        type: ["string", "null"],
        description: "Eventuali osservazioni brevi utili (es. foto sfocata, fornitore riconosciuto, dati parziali).",
      },
    },
    required: ["f1_pct", "f2_pct", "f3_pct", "consumo_annuo_kwh", "spesa_annua_euro", "andamento_consumi", "confidence"],
  },
};

const PROMPT_TEXT =
  "Questa è una foto di una bolletta elettrica italiana (o dei suoi grafici/tabelle dei consumi). " +
  "Il layout varia molto da fornitore a fornitore (Enel, Eni Plenitude, A2A, Hera Comm, Iren, Sorgenia, Edison, Acea, Sinergy, Trenta, Octopus Energy, ecc.): non assumere una posizione fissa degli elementi, cerca i dati per significato.\n\n" +
  "REGOLA PIÙ IMPORTANTE: se non sei sicuro di un valore ESATTO (es. un numero preciso che non riesci proprio a distinguere, o un dato che la foto non mostra affatto), lascialo null piuttosto che inventarlo. Non usare MAI 0 come valore segnaposto per un dato che non riesci a leggere: un consumo mensile o per fascia realistico non è quasi mai esattamente zero, quindi uno 0 non letto con certezza è quasi sempre un errore che rovina tutta la tabella.\n" +
  "ATTENZIONE — questa regola NON significa 'ometti ogni volta che devi stimare invece di leggere un numero esatto': quando più sotto ti viene chiesto esplicitamente di STIMARE una percentuale visiva (es. f1_pct_mese), una stima approssimativa è ESATTAMENTE il risultato richiesto, non un'ipotesi da evitare. In quel caso valorizza sempre il campo con la tua migliore stima visiva, anche se non è precisa al punto percentuale: omettilo solo se il segmento colorato per quel mese non è proprio visibile/leggibile nella foto (es. sfocato, tagliato, coperto), mai solo perché 'non sei sicuro al 100%' di una stima che per sua natura è approssimativa.\n\n" +
  "Estrai quello che riesci a leggere con sicurezza, usando lo strumento fornito:\n\n" +
  "1. ANDAMENTO MENSILE DEI CONSUMI (andamento_consumi): cerca un grafico o una tabella con i consumi mese per mese (tipicamente 'andamento dei consumi', 'dettaglio consumi', un riepilogo letture, oppure una tabella con colonne come Mese|F1|F2|F3|Totale). Per ogni mese che riesci a leggere con certezza:\n" +
  "   - se la fonte mostra i kWh già separati per fascia (colonne F1/F2/F3), riporta f1_kwh/f2_kwh/f3_kwh per quel mese — questo è il dato più preciso possibile: la ripartizione reale tra fasce cambia da mese a mese (es. un mese può avere più F1 e un altro più F3) e NON va mai approssimata applicando un'unica percentuale fissa a tutti i mesi;\n" +
  "   - CASO FREQUENTE — grafico a barre impilate per mese con totale in testo ma SENZA numeri di fascia: molti portali fornitore (es. 'Dettaglio dei dati di consumo degli ultimi N mesi') mostrano una barra per mese suddivisa in tre segmenti colorati (uno per F1, F2, F3, secondo la legenda del grafico — i colori variano da fornitore a fornitore, non assumere un ordine fisso) e, sotto o accanto ogni barra, il totale di quel mese scritto come testo (es. 'Volume 9.066 kWh', 'Consumo Mese 05/25'). In questo caso DEVI includere una voce per OGNI mese del grafico in cui riesci a leggere il totale testuale, anche se i segmenti colorati sono sottili o ravvicinati: leggi il totale testuale di quel mese in totale_kwh (è testo, affidabile, riportalo esattamente) e stima la proporzione visiva di ciascun colore nell'altezza della barra come percentuale in f1_pct_mese/f2_pct_mese/f3_pct_mese (che devono sommare a circa 100) — è una stima ad occhio, basta un'approssimazione ragionevole (es. a scaglioni di 5-10%), NON serve essere precisi al punto percentuale, quindi fallo per OGNI mese leggibile invece di ometterlo per mancanza di precisione. NON provare tu a calcolare quanti kWh corrispondono e NON scrivere numeri piccoli o arbitrari in f1_kwh/f2_kwh/f3_kwh in questo caso (lasciali null): la moltiplicazione percentuale×totale la fa il sistema, in modo esatto — se la fai tu a occhio rischi di riportare numeri scollegati dal reale ordine di grandezza del totale (es. '5/3/2' invece di migliaia di kWh). Questo caso NON va trattato come 'solo totale mensile senza fasce': la ripartizione per fascia va comunque fornita, tramite le percentuali, per ogni mese leggibile. Ometti una voce SOLO se il totale testuale di quel mese non è proprio leggibile (sfocato/tagliato/coperto), mai perché la stima percentuale non può essere esatta;\n" +
  "   - se la fonte mostra solo un totale mensile senza ALCUNA indicazione visiva o numerica delle fasce (es. una singola barra di un colore uniforme, o solo una cifra), riporta solo totale_kwh e lascia a null sia f1_kwh/f2_kwh/f3_kwh sia f1_pct_mese/f2_pct_mese/f3_pct_mese.\n" +
  "   IMPORTANTE su mese/anno: questo tipo di grafico o tabella mostra quasi sempre una finestra mobile degli ultimi 12 mesi (es. da ottobre di due anni fa a settembre dell'anno corrente), NON l'anno solare gennaio-dicembre nell'ordine in cui appaiono le voci: leggi sempre l'etichetta del mese (ed eventualmente l'anno) di ciascuna voce, non assumere che la prima sia gennaio. Se una riga/voce è bimestrale, dividi ogni valore a metà tra i due mesi del bimestre e crea due voci separate. Ometti del tutto un mese che non riesci a leggere con sufficiente certezza: NON creare una voce con valori a 0 o indovinati.\n\n" +
  "2. FASCE F1/F2/F3 IN PERCENTUALE (f1_pct/f2_pct/f3_pct): usa questo SOLO quando NON riesci a leggere una scomposizione per fascia mese per mese (punto 1), ma la bolletta riporta comunque una ripartizione complessiva tra le fasce (tipicamente un grafico a torta riferito all'intero periodo). Le tre percentuali devono sommare a 100. Se la bolletta è invece monoraria / a fascia unica (nessuna suddivisione F1/F2/F3), imposta tariffa_a_fasce a false e lascia f1_pct/f2_pct/f3_pct a null: non inventare una ripartizione.\n\n" +
  "3. CONSUMO ANNUO (consumo_annuo_kwh): cerca un totale esplicito (es. 'consumo annuo', 'kWh fatturati negli ultimi 12 mesi', totale di un riepilogo annuale). Se non c'è un totale esplicito ma riesci a leggere per intero (tutti e 12 i mesi) il punto 1, puoi calcolare il totale annuo sommandone i valori.\n\n" +
  "4. SPESA ANNUA (spesa_annua_euro): SOLO se la bolletta riporta esplicitamente un importo totale su base annua. Se riporta solo un importo periodico (mensile, bimestrale, ecc.), NON moltiplicare né estrapolare tu il totale annuo: lascia il campo a null.\n\n" +
  "Usa null solo per i singoli valori che non riesci proprio a distinguere dalla foto (non per svuotare l'intera risposta): se il grafico/tabella dei consumi è visibile e leggibile, anche solo in parte o solo a grandi linee, riporta comunque in andamento_consumi i mesi e le stime (anche percentuali) che riesci a ricavare, impostando confidence \"bassa\" o \"media\" per segnalare l'incertezza — NON lasciare andamento_consumi vuoto solo perché la lettura richiede delle stime visive invece di numeri esatti: è il caso normale per questo tipo di grafico. Usa confidence \"bassa\" con andamento_consumi vuoto SOLO se la foto è davvero sfocata, tagliata o il grafico/tabella dei consumi non è per nulla visibile.";

// Aggiunta al prompt quando la bolletta arriva come PDF (di solito scaricato
// dal portale del fornitore: testo digitale, più pagine).
const PROMPT_PDF =
  "NOTA: la bolletta è un PDF (probabilmente scaricato dal portale del fornitore), quindi può avere più pagine e il testo è digitale: " +
  "leggi i numeri esattamente come scritti. Controlla TUTTE le pagine: il riepilogo dei consumi, la tabella delle letture/fasce (F1, F2, F3) e il grafico 'andamento dei consumi' possono trovarsi in pagine diverse dal totale da pagare. " +
  "Se più periodi di fatturazione compaiono nello stesso PDF, usa quello più recente per le fasce e tutti i mesi che riesci a leggere per l'andamento.\n\n";

const MAX_PDF_BYTES = 4 * 1024 * 1024; // limite del corpo delle funzioni su Vercel: ~4,5 MB

function isPdf(file, arrayBuffer) {
  const head = Buffer.from(arrayBuffer.slice(0, 5)).toString("latin1");
  return head === "%PDF-" || file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
}

async function preprocessImage(arrayBuffer, mediaType) {
  try {
    const buffer = Buffer.from(arrayBuffer);
    const processed = await sharp(buffer)
      .rotate() // normalizza l'orientamento EXIF (foto scattate ruotate da cellulare)
      .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
    return { base64: processed.toString("base64"), mediaType: "image/jpeg" };
  } catch (err) {
    // Se sharp non riesce a processare l'immagine (formato inatteso, ecc.),
    // invia i byte originali invece di far fallire del tutto la richiesta.
    return { base64: Buffer.from(arrayBuffer).toString("base64"), mediaType: mediaType || "image/jpeg" };
  }
}

// Da un'unica lista di voci {mese, anno, totale_kwh, f1_kwh, f2_kwh, f3_kwh,
// f1_pct_mese, f2_pct_mese, f3_pct_mese} (parzialmente valorizzate: ogni
// campo può essere assente/null) ricava due array fissi di 12 posizioni
// (indice 0 = gennaio ... 11 = dicembre):
// - monthlyKwh: il totale mensile (letto direttamente, o calcolato sommando
//   f1+f2+f3 quando il totale non è indicato separatamente);
// - monthlyDetail: la scomposizione {f1,f2,f3} per i soli mesi in cui è
//   stata letta per intero (direttamente, o ricavata moltiplicando le
//   percentuali di proporzione visiva f1_pct_mese/f2_pct_mese/f3_pct_mese
//   per il totale esplicito del mese).
// In caso di più voci per lo stesso mese (doppioni), si preferisce quella
// con l'anno più recente. Qualunque valore pari a 0 (o negativo) viene
// scartato come inaffidabile: un consumo realmente nullo per un mese o una
// fascia intera è praticamente inesistente in una bolletta reale, quindi
// uno 0 è quasi sempre un segnaposto inventato dal modello piuttosto che un
// dato vero — meglio trattare quel mese come "non letto" che mostrarlo.
//
// IMPORTANTE: la moltiplicazione percentuale×totale viene fatta QUI, non
// lasciata al modello — chiedere al modello di "stimare a occhio la
// proporzione E fare l'aritmetica" in un'unica risposta strutturata (senza
// un vero spazio di ragionamento, essendo una tool call forzata) lo portava
// a scrivere in f1_kwh/f2_kwh/f3_kwh numeri piccoli e arbitrari (es. 5/3/2)
// scollegati dal reale ordine di grandezza del totale della bolletta.
// Separare "leggi il totale (testo, affidabile)" da "stima la proporzione
// visiva (percentuale)" e fare i conti in codice elimina quell'errore.
// Come ulteriore rete di sicurezza, se nonostante le istruzioni il modello
// scrive comunque dei kWh di fascia "espliciti" che non tornano con un
// totale esplicito del mese (scarto oltre il 15%), li riscaliamo
// proporzionalmente sul totale reale invece di scartarli: mantiene la
// ripartizione relativa stimata ma la allinea all'ordine di grandezza vero.
function buildMonthlyArrays(andamentoConsumi) {
  if (!Array.isArray(andamentoConsumi) || andamentoConsumi.length === 0) {
    return { monthlyKwh: null, monthlyDetail: null };
  }

  const perMeseTotale = new Map();
  const perMeseDettaglio = new Map();

  for (const entry of andamentoConsumi) {
    if (!entry || typeof entry.mese !== "number") continue;
    const mese = Math.round(entry.mese);
    if (mese < 1 || mese > 12) continue;
    const anno = typeof entry.anno === "number" ? Math.round(entry.anno) : null;

    const totaleEsplicito =
      typeof entry.totale_kwh === "number" && Number.isFinite(entry.totale_kwh) && entry.totale_kwh > 0
        ? entry.totale_kwh
        : null;

    let f1 = typeof entry.f1_kwh === "number" && Number.isFinite(entry.f1_kwh) && entry.f1_kwh >= 0 ? entry.f1_kwh : null;
    let f2 = typeof entry.f2_kwh === "number" && Number.isFinite(entry.f2_kwh) && entry.f2_kwh >= 0 ? entry.f2_kwh : null;
    let f3 = typeof entry.f3_kwh === "number" && Number.isFinite(entry.f3_kwh) && entry.f3_kwh >= 0 ? entry.f3_kwh : null;
    let haveFasce = f1 !== null && f2 !== null && f3 !== null && f1 + f2 + f3 > 0;

    // Nessun kWh esplicito di fascia, ma totale noto e percentuali di
    // proporzione visiva lette dal grafico a barre: calcoliamo noi i kWh.
    if (!haveFasce && totaleEsplicito !== null) {
      const p1 = typeof entry.f1_pct_mese === "number" && Number.isFinite(entry.f1_pct_mese) ? entry.f1_pct_mese : null;
      const p2 = typeof entry.f2_pct_mese === "number" && Number.isFinite(entry.f2_pct_mese) ? entry.f2_pct_mese : null;
      const p3 = typeof entry.f3_pct_mese === "number" && Number.isFinite(entry.f3_pct_mese) ? entry.f3_pct_mese : null;
      const sommaPct = p1 !== null && p2 !== null && p3 !== null ? p1 + p2 + p3 : null;
      // Tolleranza ampia (80-120): è una stima visiva, non deve sommare a
      // esattamente 100. Fuori da questo range i valori non sono
      // attendibili (es. il modello ha scritto un rapporto arbitrario tipo
      // 5/3/2 invece di percentuali) e li ignoriamo piuttosto che usarli.
      if (sommaPct !== null && sommaPct >= 80 && sommaPct <= 120 && p1 >= 0 && p2 >= 0 && p3 >= 0) {
        f1 = Math.round((totaleEsplicito * p1) / sommaPct);
        f2 = Math.round((totaleEsplicito * p2) / sommaPct);
        f3 = Math.max(0, Math.round(totaleEsplicito - f1 - f2));
        haveFasce = f1 + f2 + f3 > 0;
      }
    }

    // Rete di sicurezza: se abbiamo sia una ripartizione per fascia sia un
    // totale esplicito del mese e i due non tornano (scarto oltre il 15%),
    // riscaliamo la ripartizione mantenendo le proporzioni relative ma
    // allineandola al totale reale, invece di mostrare numeri scollegati.
    if (haveFasce && totaleEsplicito !== null) {
      const sommaFasce = f1 + f2 + f3;
      if (sommaFasce > 0 && Math.abs(sommaFasce - totaleEsplicito) / totaleEsplicito > 0.15) {
        const scala = totaleEsplicito / sommaFasce;
        f1 = Math.round(f1 * scala);
        f2 = Math.round(f2 * scala);
        f3 = Math.max(0, Math.round(totaleEsplicito - f1 - f2));
      }
    }

    if (haveFasce) {
      const existing = perMeseDettaglio.get(mese);
      const preferNew = !existing || (anno !== null && (existing.anno === null || anno > existing.anno));
      if (preferNew) perMeseDettaglio.set(mese, { anno, f1, f2, f3 });
    }

    const totale = totaleEsplicito !== null ? totaleEsplicito : haveFasce ? f1 + f2 + f3 : null;
    if (totale !== null && totale > 0) {
      const existing = perMeseTotale.get(mese);
      const preferNew = !existing || (anno !== null && (existing.anno === null || anno > existing.anno));
      if (preferNew) perMeseTotale.set(mese, { anno, kwh: totale });
    }
  }

  const monthlyKwh =
    perMeseTotale.size > 0
      ? Array.from({ length: 12 }, (_, i) => {
          const v = perMeseTotale.get(i + 1);
          return v ? Math.round(v.kwh) : null;
        })
      : null;

  const monthlyDetail =
    perMeseDettaglio.size > 0
      ? Array.from({ length: 12 }, (_, i) => {
          const v = perMeseDettaglio.get(i + 1);
          return v ? { f1: Math.round(v.f1), f2: Math.round(v.f2), f3: Math.round(v.f3) } : null;
        })
      : null;

  return { monthlyKwh, monthlyDetail };
}

export async function POST(req) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ available: false });
  }

  const form = await req.formData();
  const file = form.get("bolletta");
  if (!file) {
    return NextResponse.json({ error: "Nessun file ricevuto." }, { status: 400 });
  }

  const arrayBuffer = await file.arrayBuffer();
  const pdf = isPdf(file, arrayBuffer);
  if (pdf && arrayBuffer.byteLength > MAX_PDF_BYTES) {
    return NextResponse.json(
      { error: "Il PDF supera i 4 MB: caricane una versione più leggera (es. solo le pagine con i consumi) oppure una foto." },
      { status: 413 },
    );
  }
  const sorgente = pdf
    ? {
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: Buffer.from(arrayBuffer).toString("base64") },
      }
    : await preprocessImage(arrayBuffer, file.type).then(({ base64, mediaType }) => ({
        type: "image",
        source: { type: "base64", media_type: mediaType, data: base64 },
      }));

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || "claude-sonnet-4-5-20250929",
        max_tokens: 3000,
        tools: [TOOL_SCHEMA],
        tool_choice: { type: "tool", name: TOOL_NAME },
        messages: [
          {
            role: "user",
            content: [
              sorgente,
              { type: "text", text: (pdf ? PROMPT_PDF : "") + PROMPT_TEXT },
            ],
          },
        ],
      }),
    });

    if (!r.ok) {
      const text = await r.text();
      return NextResponse.json({ error: `Anthropic API ha risposto ${r.status}: ${text}` }, { status: 502 });
    }

    const data = await r.json();
    const toolUse = data.content?.find((b) => b.type === "tool_use" && b.name === TOOL_NAME);
    if (!toolUse || !toolUse.input) {
      return NextResponse.json({ error: "Il modello non ha restituito i dati nel formato atteso." }, { status: 502 });
    }

    const parsed = toolUse.input;
    const { monthlyKwh, monthlyDetail } = buildMonthlyArrays(parsed.andamento_consumi);

    return NextResponse.json({
      available: true,
      f1_pct: parsed.f1_pct ?? null,
      f2_pct: parsed.f2_pct ?? null,
      f3_pct: parsed.f3_pct ?? null,
      consumo_annuo_kwh: parsed.consumo_annuo_kwh ?? null,
      spesa_annua_euro: parsed.spesa_annua_euro ?? null,
      monthly_kwh: monthlyKwh,
      monthly_detail: monthlyDetail,
      confidence: parsed.confidence || "bassa",
    });
  } catch (err) {
    return NextResponse.json({ error: `Errore chiamando Anthropic API: ${err.message}` }, { status: 502 });
  }
}
