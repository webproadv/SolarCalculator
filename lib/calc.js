import { IPOTESI, beneficiAnno, fattori } from "./proiezione";

// Motore di calcolo — dimensionamento impianto FV + accumulo + bilancio economico.
// Formule allineate al documento di progetto "Webapp Fotovoltaico".
// Tutti i parametri economici/tecnici hanno un default ma sono pensati per essere
// sovrascritti (query param o body) man mano che l'app matura da MVP a prodotto.

export const DEFAULTS = {
  coperturaTarget: 0.9, // quota del consumo annuo che l'impianto punta a coprire
  kwpPerM2: 0.20, // densità di potenza tipica per pannelli attuali (usata per la capacità max del tetto)
  panelWp: 505, // Wp per pannello standard, usato per stimare il numero di moduli da installare
  mqPerKwp: 4.1, // superficie utile richiesta per ogni kWp installato (stima cavi, distanziamento, ecc.)
  batteriaKwhPerKwpMin: 0.5, // accumulo minimo (quota F2+F3 ~ 0)
  batteriaKwhPerKwpMax: 1.5, // accumulo massimo (quota F2+F3 ~ 1)
  autoconsumoSenzaAccumuloMin: 0.30,
  autoconsumoSenzaAccumuloMax: 0.45,
  autoconsumoConAccumuloMin: 0.55,
  autoconsumoConAccumuloMax: 0.75,
  tariffaGSE: 0.11, // €/kWh IVA esclusa — Ritiro Dedicato / vendita energia immessa
  tariffaCER: 0.07, // €/kWh IVA esclusa — incentivo Comunità Energetiche Rinnovabili
  quotaCondivisaCER: 1.0, // quota dell'immesso considerata "condivisa" ai fini CER (semplificazione MVP)
  costoKwp: 900, // €/kWp — stima EPC impianto C&I turnkey
  costoKwhBatteria: 400, // €/kWh — stima costo accumulo
  ivaBolletta: 0.22, // aliquota IVA sulla spesa energetica dichiarata dal cliente (bolletta, IVA inclusa)
};

// Fabbisogno diurno/notturno a partire dai consumi per fascia (kWh/anno) e
// dai giorni lavorativi settimanali dichiarati dal cliente:
// - 5 giorni (lun-ven): il fine settimana coincide con F2/F3 -> diurno = F1
// - 6 giorni (lun-sab): il sabato "assorbe" parte della fascia F2 -> +33%
// - 7 giorni (turni no-stop): si conta anche metà della fascia F3
export function diurnoNotturno({ f1Kwh, f2Kwh, f3Kwh, totaleKwh, giorniLavorativi }) {
  let diurno;
  if (giorniLavorativi >= 7) {
    diurno = f1Kwh + f2Kwh * 0.33 + f3Kwh * 0.5;
  } else if (giorniLavorativi === 6) {
    diurno = f1Kwh + f2Kwh * 0.33;
  } else {
    diurno = f1Kwh;
  }
  diurno = Math.min(diurno, totaleKwh);
  const notturno = Math.max(0, totaleKwh - diurno);
  return { diurno: round(diurno, 0), notturno: round(notturno, 0) };
}

// Taglia impianto suggerita: rapporto diretto tra consumo annuo e produzione
// specifica annua del sito (kWh/kWp, calcolata con PVGIS: vedi
// fetchPvgisProduzione in lib/sources.js).
export function sizeSystemFromProduzione({ consumoAnnuoKwh, produzioneAnnuaFvKwh }) {
  if (!produzioneAnnuaFvKwh || produzioneAnnuaFvKwh <= 0) return 0;
  return round(consumoAnnuoKwh / produzioneAnnuaFvKwh, 1);
}

// Accumulo suggerito: media giornaliera del consumo notturno annuo (360
// giorni convenzionali, coerente con la simulazione mensile dell'autoconsumo
// più sotto, che usa 30,4 giorni/mese medi = 364,8 ≈ 360 giorni/anno).
export function sizeBatteryFromNotturno({ consumoNotturnoKwh }) {
  return round((consumoNotturnoKwh || 0) / 360, 1);
}

// Produzione mensile dell'impianto (kWh) da PVGIS: produzione specifica
// mensile (kWh/kWp, gen→dic) × taglia dell'impianto. PVGIS scala
// linearmente con i kWp, quindi modificare l'impianto proposto in dashboard
// non richiede una nuova chiamata.
export function monthlyProductionFromPvgis(kwp, monthlyKwhPerKwp) {
  return monthlyKwhPerKwp.map((v) => round((kwp || 0) * v, 0));
}

// LEGACY: ripartizione mensile fissa (somma 100%), usata fino a quando la
// produzione non è stata calcolata con PVGIS. Resta solo per riaprire i
// progetti salvati in precedenza, che non hanno il dettaglio mensile PVGIS.
export const MONTHLY_PRODUCTION_SHARES = [
  0.05, 0.057, 0.08, 0.098, 0.105, 0.12, 0.13, 0.11, 0.087, 0.07, 0.051, 0.042,
];

export function monthlyProductionFromShares(produzioneAnnuaTotaleKwh) {
  return MONTHLY_PRODUCTION_SHARES.map((pct) => round((produzioneAnnuaTotaleKwh || 0) * pct, 0));
}

// Euristica precedente, non più usata per il calcolo mostrato in dashboard
// (sostituita da simulaAutoconsumoMensile, più sotto) — lasciata per
// compatibilità/riferimento.
export function estimateSelfConsumption({ hasBattery, kwp, consumoAnnuoKwh, producibilitaAnnuaKwh }) {
  const copertura = producibilitaAnnuaKwh / consumoAnnuoKwh;
  const t = Math.max(0, Math.min(1, (copertura - 0.5) / 1.0)); // 0 a copertura 50%, 1 a copertura 150%
  const [min, max] = hasBattery
    ? [DEFAULTS.autoconsumoConAccumuloMin, DEFAULTS.autoconsumoConAccumuloMax]
    : [DEFAULTS.autoconsumoSenzaAccumuloMin, DEFAULTS.autoconsumoSenzaAccumuloMax];
  const pct = max - t * (max - min); // copertura alta -> autoconsumo verso il minimo del range
  return round(pct, 3);
}

// Giorni medi per mese (365/12), usati per convertire la potenza di accumulo
// (kWh) in "capacità mensile spostabile dal giorno alla notte", assumendo un
// ciclo di carica/scarica pieno al giorno.
const GIORNI_MESE_MEDI = 30.4;

// Simulazione mensile dell'autoconsumo, mese per mese:
//   1) Autoconsumo diretto  = MIN(Produzione, Consumo diurno)
//   2) Surplus              = Produzione − Autoconsumo diretto
//   3) Energia spostata di notte tramite accumulo
//        = MIN(Surplus, Capacità accumulo mensile (kWh × 30,4), Consumo notturno)
//      — l'accumulo si carica solo con il surplus diurno e non può restituire
//      più di quanto l'azienda consuma di notte: senza questo limite
//      l'autoconsumo poteva superare il consumo reale del mese.
//   4) Autoconsumo mese     = (1) + (3)  ≤ Produzione e ≤ Consumo totale
//   5) Immissione mese      = Produzione − Autoconsumo (per differenza, sempre
//                             coerente: autoconsumo + immissione = produzione)
// Gli importi mensili sono arrotondati al kWh UNA volta sola e i totali sono la
// somma dei valori mostrati, così tabella, grafici e benefici GSE/CER tornano.
// Sommando i 12 mesi si ottengono autoconsumo totale, % di autoconsumo
// (autoconsumo ÷ produzione) e immesso in rete.
// monthlyConsumoNotturnoKwh è opzionale (senza, il limite notturno non si applica).
export function simulaAutoconsumoMensile({ monthlyProduzioneKwh, monthlyConsumoDiurnoKwh, monthlyConsumoNotturnoKwh, batteriaKwh }) {
  const capacitaAccumuloMensile = Math.max(0, batteriaKwh || 0) * GIORNI_MESE_MEDI;

  const mesi = monthlyProduzioneKwh.map((produzioneRaw, i) => {
    const produzione = Math.max(0, produzioneRaw || 0);
    const consumoDiurno = Math.max(0, monthlyConsumoDiurnoKwh[i] || 0);
    const consumoNotturno = monthlyConsumoNotturnoKwh ? Math.max(0, monthlyConsumoNotturnoKwh[i] || 0) : Infinity;

    const autoconsumoDiretto = Math.min(produzione, consumoDiurno);
    const surplus = produzione - autoconsumoDiretto;
    const spostato = Math.min(surplus, capacitaAccumuloMensile, consumoNotturno);
    const autoconsumo = autoconsumoDiretto + spostato;

    const produzioneR = round(produzione, 0);
    const autoconsumoR = Math.min(produzioneR, round(autoconsumo, 0));
    const immissioneR = produzioneR - autoconsumoR;
    return {
      produzione: produzioneR,
      consumoDiurno: round(consumoDiurno, 0),
      consumoNotturno: Number.isFinite(consumoNotturno) ? round(consumoNotturno, 0) : null,
      autoconsumo: autoconsumoR,
      immissione: immissioneR,
      // Energia acquistata dalla rete: la parte del consumo del mese (diurno +
      // notturno) non coperta dall'autoconsumo. null se manca il consumo notturno.
      prelievo: Number.isFinite(consumoNotturno) ? Math.max(0, round(consumoDiurno + consumoNotturno - autoconsumoR, 0)) : null,
      autoconsumoPct: produzioneR > 0 ? round(autoconsumoR / produzioneR, 4) : 0,
    };
  });

  const totaleProduzione = mesi.reduce((s, m) => s + m.produzione, 0);
  const totaleAutoconsumo = mesi.reduce((s, m) => s + m.autoconsumo, 0);
  const totaleImmissione = mesi.reduce((s, m) => s + m.immissione, 0);
  const totalePrelievo = mesi.reduce((s, m) => s + (m.prelievo || 0), 0);
  const autoconsumoPct = totaleProduzione > 0 ? totaleAutoconsumo / totaleProduzione : 0;

  return { mesi, totaleProduzione, totaleAutoconsumo, totaleImmissione, totalePrelievo, autoconsumoPct: round(autoconsumoPct, 4) };
}

// Bolletta residua mese per mese = energia acquistata dalla rete (consumo non
// coperto dall'autoconsumo) × costo medio dell'energia (€/kWh IVA esclusa,
// stesso valore di economics().prezzoMedio). Ogni mese è arrotondato all'euro e
// il totale annuo — il valore "Bolletta residua" usato nel flusso di cassa — è
// la somma dei mesi mostrati in tabella.
export function bollettaResiduaMensile(mesiSim, prezzoMedio) {
  const mesi = mesiSim.map((m) => round((m.prelievo || 0) * (prezzoMedio || 0), 0));
  return { mesi, totale: mesi.reduce((s, v) => s + v, 0) };
}

export function energyBalance({ producibilitaAnnuaKwh, autoconsumoPct }) {
  const autoconsumata = producibilitaAnnuaKwh * autoconsumoPct;
  const immessa = producibilitaAnnuaKwh - autoconsumata;
  return { autoconsumata: round(autoconsumata, 0), immessa: round(immessa, 0) };
}

// Tutti i valori economici sono calcolati e restituiti IVA ESCLUSA. La spesa
// energetica dichiarata dal cliente (spesaAnnua) è quella che legge in
// bolletta, quindi IVA inclusa: il primo passo è depurarla dell'aliquota
// IVA (22% di default) per ottenere sia la spesa netta sia il costo al kWh
// netto, da cui discendono risparmio in bolletta, ricavo GSE, ricavo CER e
// beneficio totale — tutti coerentemente IVA esclusa da qui in avanti.
//   Risparmio bolletta = Costo al kWh (IVA esclusa) × Produzione totale × % autoconsumo
//                       = prezzoMedio × energiaAutoconsumata
//   Ricavo GSE = 0,11 €/kWh × energia immessa in rete
//   Ricavo CER = 0,07 €/kWh × energia immessa in rete (× quota condivisa)
//   Beneficio totale = somma dei tre valori sopra
export function economics({
  spesaAnnua,
  consumoAnnuoKwh,
  energiaAutoconsumata,
  energiaImmessa,
  tariffaGSE = DEFAULTS.tariffaGSE,
  tariffaCER = DEFAULTS.tariffaCER,
  quotaCondivisaCER = DEFAULTS.quotaCondivisaCER,
  ivaBolletta = DEFAULTS.ivaBolletta,
}) {
  const spesaAnnuaNetta = spesaAnnua / (1 + ivaBolletta);
  const prezzoMedio = spesaAnnuaNetta / consumoAnnuoKwh; // €/kWh, IVA esclusa
  const risparmioBolletta = energiaAutoconsumata * prezzoMedio;
  const ricavoGSE = energiaImmessa * tariffaGSE;
  const energiaCondivisaCER = energiaImmessa * quotaCondivisaCER;
  const ricavoCER = energiaCondivisaCER * tariffaCER;
  const beneficioTotale = risparmioBolletta + ricavoGSE + ricavoCER;
  return {
    spesaAnnuaNetta: round(spesaAnnuaNetta, 0),
    prezzoMedio: round(prezzoMedio, 4),
    risparmioBolletta: round(risparmioBolletta, 0),
    ricavoGSE: round(ricavoGSE, 0),
    ricavoCER: round(ricavoCER, 0),
    beneficioTotale: round(beneficioTotale, 0),
  };
}

export function investmentEstimate({ kwp, batteriaKwh, costoKwp = DEFAULTS.costoKwp, costoKwhBatteria = DEFAULTS.costoKwhBatteria }) {
  const investimento = kwp * costoKwp + batteriaKwh * costoKwhBatteria;
  return round(investimento, 0);
}

export function paybackYears({ investimento, beneficioAnnuo }) {
  if (!beneficioAnnuo) return null;
  return round(investimento / beneficioAnnuo, 1);
}

// Noleggio operativo — tabella commerciale (aggiornata 28/12/2026).
// Tassi mensili in % del costo impianto, per fascia di importo e numero di
// rate (mesi), con valore di riscatto (VR) 1,0%. Ogni fascia ha anche le
// spese di istruttoria (una tantum, in euro). I limiti sono inclusivi sul
// massimo: 10.000 € rientra nella prima fascia, 10.000,01 € nella seconda.
export const NOLEGGIO_OPERATIVO_VR_PCT = 1.0;
export const NOLEGGIO_OPERATIVO_FASCE = [
  { da: 1500, a: 10000, speseIstruttoria: 0, tassi: { 36: 3.139, 48: 2.439, 60: 2.021, 72: 1.743, 84: 1.546 } },
  { da: 10000, a: 25000, speseIstruttoria: 0, tassi: { 36: 3.124, 48: 2.424, 60: 2.006, 72: 1.728, 84: 1.53 } },
  { da: 25000, a: 50000, speseIstruttoria: 0, tassi: { 36: 3.106, 48: 2.405, 60: 1.986, 72: 1.708, 84: 1.51 } },
  { da: 50000, a: 100000, speseIstruttoria: 0, tassi: { 36: 3.101, 48: 2.4, 60: 1.981, 72: 1.703, 84: 1.505 } },
  { da: 100000, a: 250000, speseIstruttoria: 150, tassi: { 36: 3.087, 48: 2.386, 60: 1.967, 72: 1.688, 84: 1.49 } },
  { da: 250000, a: 500000, speseIstruttoria: 350, tassi: { 36: 3.082, 48: 2.382, 60: 1.962, 72: 1.684, 84: 1.485 } },
];
export const NOLEGGIO_OPERATIVO_RATE = [84, 72, 60, 48, 36];
const NOLEGGIO_OPERATIVO_DEDUCIBILITA = 0.279; // 27,9% del costo annuo di noleggio

// Fascia della tabella per un dato costo impianto. Fuori dai limiti della
// tabella (sotto 1.500 € o sopra 500.000 €) si usa la fascia più vicina e si
// segnala `fuoriTabella`: l'importo va verificato con il partner.
export function fasciaNoleggio(costoImpianto) {
  const fasce = NOLEGGIO_OPERATIVO_FASCE;
  if (!(costoImpianto > 0)) return { fascia: null, fuoriTabella: false };
  const trovata = fasce.find((f) => costoImpianto <= f.a);
  if (!trovata) return { fascia: fasce[fasce.length - 1], fuoriTabella: true };
  return { fascia: trovata, fuoriTabella: costoImpianto < fasce[0].da };
}

// Soluzione economica "Noleggio operativo": rata mensile = costo impianto ×
// tasso della tabella (per fascia di importo e numero di rate), da cui
// derivano il costo annuo di noleggio (12 rate), la deduzione fiscale annua
// (27,9%), le spese di istruttoria (una tantum, se previste dalla fascia) e
// il beneficio economico complessivo sommando il beneficio "impianto" già
// calcolato (risparmio bolletta + GSE + CER) alla deduzione da noleggio.
export function noleggioOperativo({ costoImpianto, numeroRate, beneficioTotaleAnnuo = 0 }) {
  const { fascia, fuoriTabella } = fasciaNoleggio(costoImpianto);
  const tassoPct = fascia ? fascia.tassi[numeroRate] : undefined;
  if (!fascia || !tassoPct) {
    return { rataMensile: 0, costoAnnuoNoleggio: 0, deduzioneAnnua: 0, speseIstruttoria: 0, tassoPct: 0, fascia: null, fuoriTabella: false, beneficioTotaleConNoleggio: round(beneficioTotaleAnnuo, 0) };
  }
  const rataMensile = (costoImpianto * tassoPct) / 100;
  const costoAnnuoNoleggio = rataMensile * 12;
  const deduzioneAnnua = costoAnnuoNoleggio * NOLEGGIO_OPERATIVO_DEDUCIBILITA;
  const beneficioTotaleConNoleggio = beneficioTotaleAnnuo + deduzioneAnnua;
  return {
    rataMensile: round(rataMensile, 0),
    costoAnnuoNoleggio: round(costoAnnuoNoleggio, 0),
    deduzioneAnnua: round(deduzioneAnnua, 0),
    speseIstruttoria: fascia.speseIstruttoria,
    tassoPct,
    fascia: { da: fascia.da, a: fascia.a },
    fuoriTabella,
    beneficioTotaleConNoleggio: round(beneficioTotaleConNoleggio, 0),
  };
}

// Riepilogo del flusso di cassa a confronto: senza impianto (si continua a
// pagare l'intera bolletta), con impianto durante il noleggio (si somma il
// beneficio GSE/CER/deduzione fiscale ma si paga la rata di noleggio), e con
// impianto dopo il noleggio (la rata sparisce, così come la sua deduzione).
// Tutti i valori sono IVA esclusa, in coerenza con gli altri importi
// economici calcolati dall'app (vedi economics()); la spesa annua NETTA è
// quindi il riferimento "senza impianto", non la spesa annua lorda inserita
// dal cliente. La "bolletta residua" è la parte di spesa energetica che
// resta anche con l'impianto, perché non tutto il consumo viene
// autoconsumato. Il "delta cash flow" di ogni scenario è la differenza
// rispetto al saldo "senza impianto" (quanto si guadagna o si perde further
// scegliendo l'impianto anziché non fare nulla); per la riga "senza
// impianto" il delta coincide con il suo stesso saldo, riportato come
// riferimento.
// bollettaResiduaAnnua (opzionale): somma delle bollette residue mensili
// (vedi bollettaResiduaMensile); se assente si ricade sul calcolo annuale
// spesa netta − risparmio in bolletta.
export function flussoCassaNoleggio({ spesaAnnuaNetta, risparmioBolletta, bollettaResiduaAnnua, ricavoGSE, ricavoCER, deduzioneAnnua, costoAnnuoNoleggio }) {
  const bollettaResidua = Number.isFinite(bollettaResiduaAnnua)
    ? Math.max(0, round(bollettaResiduaAnnua, 0))
    : Math.max(0, round(spesaAnnuaNetta - risparmioBolletta, 0));
  const saldoSenzaImpianto = -round(spesaAnnuaNetta, 0);

  const entrateDuranteNoleggio = round(ricavoGSE + ricavoCER + deduzioneAnnua, 0);
  const usciteDuranteNoleggio = round(bollettaResidua + costoAnnuoNoleggio, 0);
  const saldoDuranteNoleggio = entrateDuranteNoleggio - usciteDuranteNoleggio;

  const entrateDopoNoleggio = round(ricavoGSE + ricavoCER, 0);
  const usciteDopoNoleggio = bollettaResidua;
  const saldoDopoNoleggio = entrateDopoNoleggio - usciteDopoNoleggio;

  return {
    bollettaResidua,
    senzaImpianto: {
      uscita: round(spesaAnnuaNetta, 0),
      saldo: saldoSenzaImpianto,
      delta: saldoSenzaImpianto,
    },
    duranteNoleggio: {
      ricavoGSE: round(ricavoGSE, 0),
      ricavoCER: round(ricavoCER, 0),
      deduzioneAnnua: round(deduzioneAnnua, 0),
      bollettaResidua,
      costoAnnuoNoleggio: round(costoAnnuoNoleggio, 0),
      entrate: entrateDuranteNoleggio,
      uscite: usciteDuranteNoleggio,
      saldo: saldoDuranteNoleggio,
      delta: saldoDuranteNoleggio - saldoSenzaImpianto,
    },
    dopoNoleggio: {
      ricavoGSE: round(ricavoGSE, 0),
      ricavoCER: round(ricavoCER, 0),
      bollettaResidua,
      entrate: entrateDopoNoleggio,
      uscite: usciteDopoNoleggio,
      saldo: saldoDopoNoleggio,
      delta: saldoDopoNoleggio - saldoSenzaImpianto,
    },
  };
}

// ---------------------------------------------------------------------------
// Acquisto diretto e iperammortamento 2026
// Fonti: L. 199/2025 art. 1 commi 427-436 e decreto attuativo MIMIT-MEF di
// maggio 2026 (art. 8 e Allegato 1). I parametri sono raccolti qui: se la
// norma cambia si aggiorna solo questo blocco.
// ---------------------------------------------------------------------------
export const IPER = {
  // Maggiorazione del costo fiscale per scaglioni di investimento (€).
  scaglioni: [
    { fino: 2_500_000, maggiorazione: 1.8 },
    { fino: 10_000_000, maggiorazione: 1.0 },
    { fino: 20_000_000, maggiorazione: 0.5 },
  ],
  // Fasce di potenza (kWp) e costo massimo agevolabile del FV (€/kWp) per
  // categoria del Registro ENEA; alpha = valore agevolabile massimo
  // dell'accumulo in rapporto a quello dell'impianto FV.
  fasce: [
    { finoKwp: 20, b: 1420, c: 1500, alpha: 2.0 },
    { finoKwp: 200, b: 1120, c: 1200, alpha: 1.5 },
    { finoKwp: 600, b: 1020, c: 1100, alpha: 1.5 },
    { finoKwp: 1000, b: 910, c: 1000, alpha: 1.2 },
    { finoKwp: Infinity, b: 840, c: 940, alpha: 1.0 },
  ],
  sogliaFabbisogno: 1.05, // producibilità attesa ≤ 105% del fabbisogno
};

export const ACQUISTO_DEFAULTS = {
  aliquotaPct: 24, // IRES
  coefficienteAmmortamentoPct: 9, // impianto FV; primo esercizio al 50%
  anniProiezione: 25,
  // Con l'iperammortamento il listino si maggiora di questo importo per kWp: serve l'obbligo
  // di usare pannelli 3Sun ad alta efficienza prodotti in Italia, che costano di più.
  maggiorazioneIperEurKwp: 380,
};

// Maggiorazione 3Sun (€) da sommare al costo impianto quando si sceglie l'iperammortamento.
export function maggiorazione3Sun(kwp, fiscale) {
  const k = Number(kwp);
  return fiscale === "iper" && k > 0 ? Math.round(k * ACQUISTO_DEFAULTS.maggiorazioneIperEurKwp * 100) / 100 : 0;
}

// Quote di ammortamento fiscale (frazioni che sommano a 1): primo esercizio a
// metà coefficiente, poi coefficiente pieno fino a esaurimento.
export function quoteAmmortamento(coefficientePct) {
  const c = (Number(coefficientePct) || 0) / 100;
  if (!(c > 0)) return [];
  const quote = [];
  let residuo = 1;
  let q = c / 2;
  while (residuo > 1e-9 && quote.length < 60) {
    const v = Math.min(q, residuo);
    quote.push(v);
    residuo -= v;
    q = c;
  }
  return quote;
}

// Costo agevolabile e maggiorazione. costoAccumulo è la parte di costoImpianto
// riferita alle batterie. categoria: "b" | "c" (altro = non agevolabile).
export function iperammortamento({ costoImpianto, costoAccumulo = 0, kwp, categoria, produzioneKwh, consumoKwh }) {
  const totale = Math.max(0, costoImpianto || 0);
  const accumulo = Math.min(Math.max(0, costoAccumulo || 0), totale);
  const fv = totale - accumulo;
  const fascia = IPER.fasce.find((f) => (kwp || 0) <= f.finoKwp);
  const ammesso = (categoria === "b" || categoria === "c") && kwp > 0 && totale > 0;
  const massimaleKwp = ammesso ? fascia[categoria] : 0;
  const fvAmmesso = ammesso ? Math.min(fv, kwp * massimaleKwp) : 0;
  const accumuloAmmesso = ammesso ? Math.min(accumulo, fascia.alpha * fvAmmesso) : 0;
  // Oltre il 105% del fabbisogno la quota eccedente non è agevolata.
  const rapportoFabbisogno = consumoKwh > 0 ? (produzioneKwh || 0) / consumoKwh : 0;
  const quotaDimensionamento =
    rapportoFabbisogno > IPER.sogliaFabbisogno ? IPER.sogliaFabbisogno / rapportoFabbisogno : 1;
  const costoAgevolabile = (fvAmmesso + accumuloAmmesso) * quotaDimensionamento;

  let maggiorazione = 0;
  let da = 0;
  for (const s of IPER.scaglioni) {
    maggiorazione += Math.max(0, Math.min(costoAgevolabile, s.fino) - da) * s.maggiorazione;
    da = s.fino;
  }

  return {
    ammesso,
    massimaleKwp,
    alpha: fascia?.alpha ?? 0,
    costoAgevolabile: round(costoAgevolabile, 0),
    fuoriMassimale: ammesso ? round(totale - fvAmmesso - accumuloAmmesso, 0) : 0,
    rapportoFabbisogno: round(rapportoFabbisogno, 4),
    oltreSoglia: quotaDimensionamento < 1,
    maggiorazione: round(maggiorazione, 0),
  };
}

// Proiezione anno per anno dell'acquisto diretto, a valori costanti.
// fiscale: "nessuno" | "ordinario" | "iper". Il risparmio fiscale è
// (costo deducibile × quota dell'anno × aliquota).
export function proiezioneAcquisto({
  costoImpianto,
  componenti, // { risparmioBolletta, ricavoGSE, ricavoCER } del primo anno
  fiscale = "nessuno",
  maggiorazione = 0,
  aliquotaPct = ACQUISTO_DEFAULTS.aliquotaPct,
  coefficientePct = ACQUISTO_DEFAULTS.coefficienteAmmortamentoPct,
  anni = ACQUISTO_DEFAULTS.anniProiezione,
  ip = IPOTESI,
}) {
  const costo = Math.max(0, costoImpianto || 0);
  const aliquota = Math.max(0, Number(aliquotaPct) || 0) / 100;
  const quote = fiscale === "nessuno" ? [] : quoteAmmortamento(coefficientePct);
  const extra = fiscale === "iper" ? Math.max(0, maggiorazione || 0) : 0;

  // Importi nominali (euro di quell'anno) e reali (euro di oggi: ÷ 1,015^anno).
  let cumulato = -costo;
  let cumulatoNominale = -costo;
  let rientro = null;
  const righe = [];
  const durata = Math.max(anni, quote.length);
  for (let i = 0; i < durata; i++) {
    const n = i + 1;
    const b = i < anni ? beneficiAnno(componenti || {}, n, ip) : null;
    const valore = fattori(n, ip).valore;
    const energia = b ? b.nominale : 0;
    const ordinario = costo * (quote[i] || 0) * aliquota;
    const iper = extra * (quote[i] || 0) * aliquota;
    const nominale = energia + ordinario + iper;
    const flusso = nominale * valore;
    if (rientro === null && costo > 0 && flusso > 0 && cumulato + flusso >= 0) {
      rientro = round(i + -cumulato / flusso, 1);
    }
    cumulato += flusso;
    cumulatoNominale += nominale;
    if (i < anni) {
      righe.push({
        anno: n,
        energia, // benefici energetici dell'anno, euro di quell'anno
        risparmio: b.risparmio,
        gse: b.gse,
        cer: b.cer,
        ordinario,
        iper,
        nominale,
        flusso, // flusso dell'anno in euro di oggi
        cumulato, // saldo cumulato in euro di oggi
        cumulatoNominale,
      });
    }
  }

  return {
    righe,
    rientro,
    risparmioOrdinario: round(quote.length ? costo * aliquota : 0, 0),
    risparmioIper: round(quote.length ? extra * aliquota : 0, 0),
    anniAmmortamento: quote.length,
    saldoFinale: righe.length ? round(righe[righe.length - 1].cumulato, 0) : 0,
    saldoFinaleNominale: righe.length ? round(righe[righe.length - 1].cumulatoNominale, 0) : 0,
  };
}

// Calcoli dell'acquisto diretto condivisi tra la fase a schermo e il PDF
// dell'analisi. opzioni: { fiscale, aliquota, coefficiente, categoria, costoAccumulo }.
export function analisiAcquisto({
  costoImpianto,
  componenti, // { risparmioBolletta, ricavoGSE, ricavoCER } del primo anno
  kwp,
  batteriaKwh,
  produzioneKwh,
  consumoKwh,
  costoAccumuloStimato = 0,
  opzioni,
}) {
  const num = (v) => {
    const n = Number(String(v ?? "").replace(",", "."));
    return Number.isFinite(n) ? n : 0;
  };
  // costoImpianto = prezzo base (listino o modificato a mano). Con l'iperammortamento si somma la
  // maggiorazione per i pannelli 3Sun; con il solo ammortamento ordinario vale il prezzo base.
  const costoBase = Math.max(0, num(costoImpianto));
  const extra3Sun = costoBase > 0 ? maggiorazione3Sun(kwp, opzioni.fiscale === "iper" ? "iper" : "ordinario") : 0;
  const costo = costoBase + extra3Sun;
  const haAccumulo = batteriaKwh > 0;
  const costoAccumulo = haAccumulo
    ? Math.min(costo, opzioni.costoAccumulo === "" ? costoAccumuloStimato : num(opzioni.costoAccumulo))
    : 0;
  const iper = iperammortamento({
    costoImpianto: costo,
    costoAccumulo,
    kwp,
    categoria: opzioni.categoria,
    produzioneKwh,
    consumoKwh,
  });
  const fiscale = opzioni.fiscale === "iper" ? "iper" : "ordinario";
  const base = {
    costoImpianto: costo,
    componenti,
    aliquotaPct: num(opzioni.aliquota),
    coefficientePct: num(opzioni.coefficiente),
    maggiorazione: iper.maggiorazione,
  };
  return {
    costo,
    costoBase,
    maggiorazione3Sun: extra3Sun,
    haAccumulo,
    costoAccumulo,
    iper,
    // semplice = solo benefici energetici; p = con ammortamento ordinario (sempre
    // incluso: "nessuno" dei vecchi progetti salvati vale come "ordinario") ed
    // eventualmente iperammortamento.
    semplice: proiezioneAcquisto({ ...base, fiscale: "nessuno" }),
    p: proiezioneAcquisto({ ...base, fiscale }),
    conFisco: true,
    conIper: fiscale === "iper",
  };
}

export function co2Evitata({ producibilitaAnnuaKwh, carbonOffsetFactorKgPerMwh }) {
  const kg = (producibilitaAnnuaKwh / 1000) * carbonOffsetFactorKgPerMwh;
  return round(kg / 1000, 1); // tonnellate
}

// Converte l'azimuth "bussola" di Google Solar API (0=Nord, 90=Est, 180=Sud, 270=Ovest)
// nell'aspect PVGIS (0=Sud, +90=Ovest, -90=Est).
export function azimuthToPvgisAspect(azimuthCompass) {
  let aspect = azimuthCompass - 180;
  if (aspect > 180) aspect -= 360;
  if (aspect < -180) aspect += 360;
  return round(aspect, 1);
}

function round(n, decimals) {
  const f = Math.pow(10, decimals);
  return Math.round(n * f) / f;
}


// ---------- Produzione inserita a mano (se PVGIS non è raggiungibile) ----------
// Ripartizione mensile tipica (gen→dic, somma 100%) della produzione di un impianto
// fotovoltaico fisso a bassa inclinazione in Italia centro-settentrionale. Serve solo
// per ricavare la produzione mese per mese dal valore annuo scritto a mano.
export const PROFILO_MENSILE_PRODUZIONE_PCT = [3.1, 4.9, 8.2, 10.5, 12.4, 13.0, 13.6, 11.9, 9.3, 6.6, 3.7, 2.8];
export const PRODUZIONE_MANUALE_MIN = 300; // kWh/kWp·anno
export const PRODUZIONE_MANUALE_MAX = 2500;

export function produzioneManualeValida(v) {
  if (v === "" || v === null || v === undefined) return false;
  const n = Number(v);
  return Number.isFinite(n) && n >= PRODUZIONE_MANUALE_MIN && n <= PRODUZIONE_MANUALE_MAX;
}

// kWh/kWp annui -> { produzioneAnnuaKwhPerKwp, produzioneMensileKwhPerKwp[12] } con somma
// dei mesi uguale all'annuo (l'ultimo mese assorbe l'arrotondamento).
export function produzioneMensileDaAnnua(annuo) {
  const a = Math.round(Number(annuo));
  const mensile = PROFILO_MENSILE_PRODUZIONE_PCT.map((pct) => Math.round(((a * pct) / 100) * 10) / 10);
  const somma11 = mensile.slice(0, 11).reduce((x, y) => x + y, 0);
  mensile[11] = Math.round((a - somma11) * 10) / 10;
  return { produzioneAnnuaKwhPerKwp: a, produzioneMensileKwhPerKwp: mensile };
}
