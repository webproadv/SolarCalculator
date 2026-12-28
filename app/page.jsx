"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import { flushSync } from "react-dom";
import Shell from "./Shell";
import SatellitePreviewMap from "./SatellitePreviewMap";
import OrientamentoDial from "./OrientamentoDial";
import RoofPlanner from "./RoofPlanner";
import PpaSection from "./PpaSection";
import AcquistoSection from "./AcquistoSection";
import Logo from "./Logo";
import PdfFooter from "./PdfFooter";
import PpaPrintReport from "./PpaPrintReport";
import { StampaDialog, ConsulenteDialog, SezioneAcquisto, SezionePpa, SezioneBusinessPlan, ProiezioneNoleggioPdf } from "./StampaSezioni";
import { CONSULENTI, CONSULENTE_PREDEFINITO, trovaConsulente } from "../lib/consulenti";
import { IPOTESI, serieBenefici, spesaSenzaImpianto, rientroProiettato, totaleReale, proiezioneNoleggio } from "../lib/proiezione";
import { descrizioneIpotesi, businessPlanImmissione } from "../lib/proiezione";
import { calcolaPpa, configurazioneOttimale, PPA_DEFAULTS } from "../lib/ppa";
import { calcolaVendita, costoInternoPpa, analisiPpa3G, LISTINO_FALLBACK } from "../lib/listino";
import {
  DEFAULTS,
  diurnoNotturno,
  simulaAutoconsumoMensile,
  bollettaResiduaMensile,
  economics,
  paybackYears,
  co2Evitata,
  monthlyProductionFromShares,
  monthlyProductionFromPvgis,
  noleggioOperativo,
  NOLEGGIO_OPERATIVO_VR_PCT,
  flussoCassaNoleggio,
  ACQUISTO_DEFAULTS,
  analisiAcquisto,
  maggiorazione3Sun,
  produzioneManualeValida,
  produzioneMensileDaAnnua,
  PRODUZIONE_MANUALE_MIN,
  PRODUZIONE_MANUALE_MAX,
} from "../lib/calc";
import { pdfDownloadFilename, pdfPpaFilename } from "../lib/naming";

const RATE_NOLEGGIO_OPTIONS = [84, 72, 60, 48, 36];

// --- Esportazione "Prepara Alaska" -----------------------------------------
// Genera il CSV nel formato richiesto dal partner "Alaska" (noleggio
// operativo): stessa struttura a 71 colonne del template fornito. Le colonne
// letterali (valori fissi già presenti nel template, es. "Dott. Maurizio
// Galli", le percentuali fisse, i campi lasciati vuoti) restano invariate;
// le colonne che nel template erano segnaposto tra virgolette (es.
// "RAGIONE SOCIALE", "SPESA ANNUA IVA ESCLUSA*41,625") vengono calcolate qui
// dai dati del preventivo, seguendo esattamente l'indicazione scritta nel
// segnaposto anche quando il nome della colonna del CSV non corrisponde
// (es. "Anni noleggio" contiene in realtà il numero di rate, non gli anni).
const ALASKA_HEADERS = [
  "pdf_otter_filename", "Azienda", "Via0", "Cap len", "Citta Len", "Protocollo",
  "Fornacette PI data", "Energy Business Account", "Cell", "Ragione sociale",
  "Referente", "Cellulare1", "Partita iva", "Cod fisc referente", "Cellulare2",
  "Ind referente", "Ind azienda", "Tel1", "Tel2", "Comune azienda", "Comune ref",
  "Provincia ref", "Cap ref", "Cap azienda", "Prov azienda", "Mail azienda",
  "Mail referente", "Pec", "Iban", "Sdi", "20", "21", "22", "23", "24", "26",
  "27", "25", "ee1", "ee3", "ee5", "ee2", "Rit dedic", "Potenza proposta",
  "Produzione media annua", "Autoconsumo", "Kg co2", "Alberi", "numero moduli",
  "inverter", "kit reverse", "fissaggio", "cavi", "Tot accumulo",
  "capacita batterie", "Numero batt", "accumulo", "Wall Box", "totale",
  "risp net bolletta", "ricavi da gse", "ricavi da cer", "Vantaggi fiscali",
  "Beneficio totale", "Beneficio mensile", "Anni noleggio", "numero rate",
  "Rata noleggio", "riacquisto", "Lcoe", "Risparmio 25 anni",
];

// Numero in formato italiano, con il punto come separatore delle migliaia e
// la virgola per i decimali (es. "12.016,00"). Il campo finisce comunque tra
// virgolette nel CSV (vedi csvField) perché contiene una virgola, quindi
// resta un CSV valido nonostante il formato "all'italiana".
function fmtNumIt(value, decimals = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  // useGrouping va passato esplicitamente: senza, alcune versioni di Node
  // non raggruppano le migliaia quando i decimali sono forzati (es. "8602,00"
  // invece di "8.602,00" per un numero di sole 4 cifre intere).
  return n.toLocaleString("it-IT", { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: true });
}

// Importo in euro, formato italiano, sempre a 2 decimali (es. "€ 12.016,00").
function fmtEuroIt(value) {
  return `€ ${fmtNumIt(value, 2)}`;
}

// Come fmtEuroIt ma con il segno "-" prima del simbolo per i valori negativi
// (es. "-€ 12.016,00" invece di "€ -12.016,00") — usato per Saldo/Delta nel
// riepilogo flusso di cassa del PDF stampabile.
function fmtEuroSignedIt(value) {
  const n = Number(value) || 0;
  return n < 0 ? `-${fmtEuroIt(Math.abs(n))}` : fmtEuroIt(n);
}

// App "Bandi Fotovoltaico": si apre in una nuova scheda con la partita IVA del
// cliente nel parametro ?piva=, così la ricerca dei bandi in target parte subito.
// L'indirizzo si può cambiare con NEXT_PUBLIC_BANDI_URL.
const BANDI_URL = process.env.NEXT_PUBLIC_BANDI_URL || "https://bandi-fotovoltaico.vercel.app/";
function linkBandi(piva) {
  const cifre = String(piva || "").replace(/\D/g, "").slice(0, 11);
  const u = new URL(BANDI_URL);
  u.searchParams.set("piva", cifre);
  return u.toString();
}

// Racchiude tra virgolette (raddoppiando quelle interne) un valore CSV solo
// se contiene la virgola, un a-capo o una virgoletta — esattamente come fa
// il template originale per i numeri in formato italiano.
function csvField(value) {
  const s = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildAlaskaCsvRow({
  company, quote, econ, noleggio, numeroRateNoleggio, kwp, batteriaKwh,
  costoImpianto, produzioneAnnuaTotaleKwh, autoconsumoPct, pannelliStimati, ask, consulente = CONSULENTI[0],
}) {
  const oggi = new Date().toLocaleDateString("it-IT");
  const consumoAnnuoKwh = quote.input.consumoAnnuoKwh || 0;
  const kgCo2 = produzioneAnnuaTotaleKwh * 0.535;
  const numeroBatterie = batteriaKwh > 0 ? Math.ceil(batteriaKwh / 5) : 0;
  const beneficioConNoleggio = noleggio.beneficioTotaleConNoleggio;

  return [
    "Analisi energetica",                          // pdf_otter_filename
    company.ragioneSociale,                        // Azienda ("RAGIONE SOCIALE")
    company.indirizzo,                              // Via0 ("INDIRIZZO")
    company.cap,                                     // Cap len ("CAP")
    company.comune,                                  // Citta Len ("CITTA")
    "",                                               // Protocollo
    oggi,                                             // Fornacette PI data ("DATA ATTUALE")
    consulente.nome,                                 // Energy Business Account
    consulente.telefono,                             // Cell
    company.ragioneSociale,                          // Ragione sociale ("RAGIONE SOCIALE")
    ask.referente,                                    // Referente ("REFERENTE")
    ask.cellulare,                                    // Cellulare1 ("CELLULARE")
    company.piva,                                     // Partita iva ("PARTITA IVA")
    "",                                               // Cod fisc referente
    ask.cellulare,                                    // Cellulare2 ("CELLULARE")
    company.indirizzo,                                // Ind referente ("INDIRIZZO")
    company.indirizzo,                                // Ind azienda ("INDIRIZZO")
    "",                                               // Tel1
    "",                                               // Tel2
    company.comune,                                   // Comune azienda ("COMUNE")
    company.comune,                                   // Comune ref ("COMUNE")
    company.provincia,                                // Provincia ref ("PROVINCIA")
    company.cap,                                      // Cap ref ("CAP")
    company.cap,                                      // Cap azienda ("CAP")
    company.provincia,                                // Prov azienda ("PROVINCIA")
    ask.email,                                        // Mail azienda ("MAIL")
    ask.email,                                        // Mail referente ("MAIL")
    "",                                               // Pec (nessuna fonte disponibile)
    "",                                               // Iban
    "",                                               // Sdi
    fmtNumIt(consumoAnnuoKwh, 0),                     // 20 ("CONSUMO TOTALE KW")
    fmtNumIt(econ.spesaAnnuaNetta, 2),                // 21 ("SPESA ANNUA IVA ESCLUSA")
    fmtNumIt(econ.prezzoMedio, 2),                    // 22 ("COSTO KW IVA ESCLUSA")
    fmtNumIt(consumoAnnuoKwh * 25, 0),                // 23 ("CONSUMO KW ANNUI*25")
    fmtNumIt(econ.spesaAnnuaNetta * 41.625, 2),       // 24 ("SPESA ANNUA IVA ESCLUSA*41,625")
    fmtNumIt(ask.potenzaDisponibile, 1),              // 26 ("POTENZA DISPONIBILE")
    "380",                                             // 27
    ask.fornitore,                                     // 25 ("FORNITORE")
    fmtNumIt(quote.input.giorniLavorativi, 0),        // ee1 ("GIORNI LAVORATIVI")
    "4%",                                              // ee3
    "1,50%",                                           // ee5
    "0,1",                                             // ee2
    "0,04",                                            // Rit dedic
    fmtNumIt(kwp, 2),                                  // Potenza proposta ("POTENZA IMPIANTO PROPOSTA")
    fmtNumIt(produzioneAnnuaTotaleKwh, 0),            // Produzione media annua ("PRODUZIONE ANNUA IMPIANTO")
    `${fmtNumIt(autoconsumoPct, 1)}%`,                 // Autoconsumo ("AUTOCONSUMO")
    fmtNumIt(kgCo2, 0),                                // Kg co2 ("PRODUZIONE ANNUA IMPIANTO *0,535")
    fmtNumIt(kgCo2 / 30, 0),                           // Alberi ("PRODUZIONE ANNUA IMPIANTO *0,535/30")
    fmtNumIt(pannelliStimati, 0),                      // numero moduli ("NUMERO PANNELLI DA INSTALLARE")
    "1",                                                // inverter
    "INCLUSO",                                          // kit reverse
    "A CORPO",                                          // fissaggio
    "A CORPO",                                          // cavi
    fmtNumIt(batteriaKwh, 0),                          // Tot accumulo ("ACCUMULO DA INSTALLARE KW")
    "5",                                                // capacita batterie
    fmtNumIt(numeroBatterie, 0),                       // Numero batt ("POTENZA BATTERIE/5")
    "INCLUSO",                                          // accumulo
    "",                                                 // Wall Box
    fmtNumIt(costoImpianto, 2),                        // totale ("IMPORTO IMPIANTO")
    fmtNumIt(econ.risparmioBolletta, 2),               // risp net bolletta ("RISPARMIO BOLLETTA")
    fmtNumIt(econ.ricavoGSE, 2),                       // ricavi da gse ("RICAVO GSE")
    fmtNumIt(econ.ricavoCER, 2),                       // ricavi da cer ("RICAVO CER")
    fmtNumIt(noleggio.deduzioneAnnua, 2),              // Vantaggi fiscali ("RISPARMIO DA DEDUZIONE NOLEGGIO")
    fmtNumIt(beneficioConNoleggio, 2),                 // Beneficio totale ("RISPARMIO BOLLETTA+GSE+CER+BENEFICIO DEDUZIONE")
    fmtNumIt(beneficioConNoleggio / 12, 2),            // Beneficio mensile
    fmtNumIt(numeroRateNoleggio, 0),                   // Anni noleggio ("NUMERO RATE NOLEGGIO")
    fmtNumIt(numeroRateNoleggio / 12, 0),              // numero rate ("NUMERO RATE/12")
    fmtNumIt(noleggio.rataMensile, 2),                 // Rata noleggio ("IMPORTO RATA NOLEGGIO")
    fmtNumIt(costoImpianto * 0.01 + 350, 2),           // riacquisto ("COSTO IMPIANTO*0,01+350€")
    "0,02",                                             // Lcoe
    fmtNumIt(beneficioConNoleggio * 20, 2),            // Risparmio 25 anni ("TOTALE BENEFICIO ANNUO CON NOLEGGIO *20")
  ];
}

function buildAlaskaCsv(data) {
  const row = buildAlaskaCsvRow(data);
  const lines = [ALASKA_HEADERS, row].map((cols) => cols.map(csvField).join(","));
  return "﻿" + lines.join("\r\n") + "\r\n";
}

// Stessa riga del CSV Noleggio, ma come oggetto {nomeCampo: valore} invece
// che come array posizionale: è il formato richiesto da /api/pdf-noleggio
// per riempire il template PDF Otter del contratto di noleggio operativo,
// i cui campi (verificati via GET /pdf_templates/<id>) corrispondono 1:1 ad
// ALASKA_HEADERS — esclusa "pdf_otter_filename", che è solo una colonna
// interna del CSV e non un campo del template.
function buildAlaskaFieldMap(data) {
  const row = buildAlaskaCsvRow(data);
  const map = {};
  ALASKA_HEADERS.forEach((header, i) => {
    if (header === "pdf_otter_filename") return;
    map[header] = row[i];
  });
  return map;
}

// Campi del template PDF Otter "PDF Acquisto" (acquisto diretto), nell'ordine
// della mappatura fornita: i nomi sono quelli del template. Valori fissi
// scritti così come sono; quelli "da calcolare" vengono dal preventivo, con le
// stesse formule del CSV/PDF Noleggio. Campi senza fonte disponibile (Pec,
// Iban, Sdi, ecc.) restano vuoti, come "vant" che nella mappatura non ha valore.
const ACQUISTO_HEADERS = [
  "Azienda", "via", "cap", "citta", "protocollo", "data", "account", "cell",
  "referente", "ragione sociale", "piva", "cell2", "codfis", "cellulare ref",
  "indaz", "telaz", "telref", "indref", "praz", "comaz", "comref", "capaz",
  "prref", "capref", "mailaz", "mailref", "pec", "iban", "sdi", "cen", "impen",
  "prene", "consu", "spesaen", "potd", "gest", "tens", "day", "aum", "istat",
  "gsemin", "pot", "proda", "autoc", "co2", "alb", "nummod", "inverter", "kit",
  "strutture", "cavi", "capbat", "numbat", "batinc", "accum", "wall", "walinc",
  "totale", "rispnb", "ricgse", "riccer", "benef", "payback", "irr", "lcoe",
  "risp25", "vant",
];

function buildAcquistoFieldMap({
  company, quote, econ, kwp, batteriaKwh, costoImpianto, produzioneAnnuaTotaleKwh,
  autoconsumoPct, pannelliStimati, payback, ask, consulente = CONSULENTI[0],
}) {
  const oggi = new Date().toLocaleDateString("it-IT");
  const consumoAnnuoKwh = quote.input.consumoAnnuoKwh || 0;
  const kgCo2 = produzioneAnnuaTotaleKwh * 0.535;
  const numeroBatterie = batteriaKwh > 0 ? Math.ceil(batteriaKwh / 5) : 0;
  const beneficio = econ.risparmioBolletta + econ.ricavoGSE + econ.ricavoCER;
  // Totali a 25 anni con degrado, aumento tariffe e svalutazione (euro di oggi).
  const comp = { risparmioBolletta: econ.risparmioBolletta, ricavoGSE: econ.ricavoGSE, ricavoCER: econ.ricavoCER };
  const benefici25 = serieBenefici(comp).reduce((t, r) => t + r.reale, 0);
  const spesa25 = spesaSenzaImpianto(econ.spesaAnnuaNetta).reale;

  const row = [
    company.ragioneSociale,                         // Azienda
    company.indirizzo,                               // via
    company.cap,                                     // cap
    company.comune,                                  // citta
    "",                                              // protocollo
    oggi,                                            // data
    consulente.nome,                                // account
    consulente.telefono,                             // cell
    ask.referente,                                   // referente
    company.ragioneSociale,                          // ragione sociale
    company.piva,                                    // piva
    ask.cellulare,                                   // cell2
    "",                                              // codfis
    ask.cellulare,                                   // cellulare ref
    company.indirizzo,                               // indaz
    "",                                              // telaz
    "",                                              // telref
    company.indirizzo,                               // indref
    company.provincia,                               // praz
    company.comune,                                  // comaz
    company.comune,                                  // comref
    company.cap,                                     // capaz
    company.provincia,                               // prref
    company.cap,                                     // capref
    ask.email,                                       // mailaz
    ask.email,                                       // mailref
    "",                                              // pec (nessuna fonte disponibile)
    "",                                              // iban
    "",                                              // sdi
    fmtNumIt(consumoAnnuoKwh, 0),                    // cen ("CONSUMO TOTALE KW")
    fmtNumIt(econ.spesaAnnuaNetta, 2),               // impen ("SPESA ANNUA IVA ESCLUSA")
    fmtNumIt(econ.prezzoMedio, 2),                   // prene ("COSTO KW IVA ESCLUSA")
    fmtNumIt(consumoAnnuoKwh * 25, 0),               // consu ("CONSUMO KW ANNUI*25")
    fmtNumIt(spesa25, 2),                            // spesaen (spesa a 25 anni con tariffe +4% annue, euro di oggi)
    fmtNumIt(ask.potenzaDisponibile, 1),             // potd ("POTENZA DISPONIBILE")
    ask.fornitore,                                   // gest ("FORNITORE")
    "380",                                           // tens
    fmtNumIt(quote.input.giorniLavorativi, 0),       // day ("GIORNI LAVORATIVI")
    `${IPOTESI.aumentoTariffePct}%`,                  // aum
    `${fmtNumIt(IPOTESI.svalutazionePct, 2)}%`,        // istat
    "0,04",                                          // gsemin
    fmtNumIt(kwp, 2),                                // pot ("POTENZA IMPIANTO PROPOSTA")
    fmtNumIt(produzioneAnnuaTotaleKwh, 0),           // proda ("PRODUZIONE ANNUA IMPIANTO")
    `${fmtNumIt(autoconsumoPct, 1)}%`,               // autoc ("AUTOCONSUMO")
    fmtNumIt(kgCo2, 0),                              // co2 ("PRODUZIONE ANNUA IMPIANTO *0,535")
    fmtNumIt(kgCo2 / 30, 0),                         // alb ("PRODUZIONE ANNUA IMPIANTO *0,535/30")
    fmtNumIt(pannelliStimati, 0),                    // nummod ("NUMERO PANNELLI DA INSTALLARE")
    "1",                                             // inverter
    "INCLUSO",                                       // kit
    "A CORPO",                                       // strutture
    "A CORPO",                                       // cavi
    "5",                                             // capbat
    fmtNumIt(numeroBatterie, 0),                     // numbat ("POTENZA BATTERIE/5")
    "INCLUSO",                                       // batinc
    batteriaKwh > 0 ? `${fmtNumIt(batteriaKwh, 0)} Kw` : "", // accum ("ACCUMULO DA INSTALLARE KW" + " Kw"; vuoto se senza accumulo)
    "",                                              // wall
    "",                                              // walinc
    fmtNumIt(costoImpianto, 2),                      // totale ("IMPORTO IMPIANTO")
    fmtNumIt(econ.risparmioBolletta, 2),             // rispnb ("RISPARMIO BOLLETTA")
    fmtNumIt(econ.ricavoGSE, 2),                     // ricgse ("RICAVO GSE")
    fmtNumIt(econ.ricavoCER, 2),                     // riccer ("RICAVO CER")
    fmtNumIt(beneficio, 2),                          // benef ("RISPARMIO BOLLETTA+GSE+CER")
    payback == null ? "" : fmtNumIt(payback, 1),     // payback ("PAYBACK STIMATO ANNI")
    "ANNI",                                          // irr
    "0,02",                                          // lcoe
    fmtNumIt(benefici25, 2),                         // risp25 (benefici a 25 anni con degrado, tariffe, GSE/CER, euro di oggi)
    "",                                              // vant (nessun valore nella mappatura)
  ];

  const map = {};
  ACQUISTO_HEADERS.forEach((header, i) => {
    map[header] = row[i];
  });
  return map;
}

function downloadAlaskaCsv(data) {
  const csv = buildAlaskaCsv(data);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const nomeFile = (data.company.ragioneSociale || "azienda").trim().replace(/[^a-z0-9]+/gi, "_");
  const a = document.createElement("a");
  a.href = url;
  a.download = `Alaska_${nomeFile}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Fasi del percorso, nell'ordine del menu a sinistra.
const GRUPPI_FASI = [
  {
    titolo: "Dati cliente",
    fasi: [
      { id: "azienda", label: "Azienda", sub: "Partita IVA, anagrafica e posizione del sito" },
      { id: "sito", label: "Sito e produzione", sub: "Inquadratura del tetto, pannelli e produzione PVGIS" },
      { id: "consumi", label: "Consumi e spesa", sub: "Bolletta o consumi mensili, spesa e contatti" },
    ],
  },
  {
    titolo: "Progetto",
    fasi: [
      { id: "producibilita", label: "Producibilità", sub: "Quanto produce l'impianto in questo sito" },
      { id: "dimensionamento", label: "Dimensionamento", sub: "Impianto, accumulo e prezzo (modificabili)" },
      { id: "tetto", label: "Posa sul tetto", sub: "Disposizione dei moduli in pianta e in 3D" },
      { id: "vantaggi", label: "Vantaggi economici", sub: "Autoconsumo, benefici e andamento mensile" },
    ],
  },
  {
    titolo: "Soluzioni",
    fasi: [
      { id: "acquisto", label: "Acquisto diretto", sub: "Investimento, rientro e ammortamento" },
      { id: "noleggio", label: "Noleggio operativo", sub: "Rata, deduzione e flusso di cassa" },
      { id: "ppa", label: "PPA", sub: "Vendita dell'energia a tariffa fissa" },
    ],
  },
  { titolo: "Chiusura", fasi: [{ id: "riepilogo", label: "Riepilogo e documenti", sub: "Sintesi, PDF e salvataggio" }] },
];
const FASI = GRUPPI_FASI.flatMap((g) => g.fasi);
const FASI_DATI = ["azienda", "sito", "consumi"];

// "Impronta" dei dati da cui dipende il preventivo: se cambia dopo il
// calcolo, i risultati mostrati non sono più aggiornati.
function firmaDati({ company, inclinazione, orientamento, perdite, monthly, spesa, giorni }) {
  const c = company || {};
  return JSON.stringify([
    [c.piva, c.ragioneSociale, c.indirizzo, c.cap, c.comune, c.provincia].map((v) => String(v ?? "")),
    [c.lat, c.lng, inclinazione, orientamento, perdite, spesa, giorni].map(Number),
    (monthly || []).map((m) => [Number(m.f1) || 0, Number(m.f2) || 0, Number(m.f3) || 0]),
  ]);
}

const MESI = ["Gennaio", "Febbraio", "Marzo", "Aprile", "Maggio", "Giugno", "Luglio", "Agosto", "Settembre", "Ottobre", "Novembre", "Dicembre"];
const MESI_BREVI = ["Gen", "Feb", "Mar", "Apr", "Mag", "Giu", "Lug", "Ago", "Set", "Ott", "Nov", "Dic"];

// Somma i kWh per fascia da una tabella di consumi mensili (12 righe {f1,f2,f3}).
function monthlyTotals(monthly) {
  const sums = monthly.reduce(
    (acc, m) => ({
      f1: acc.f1 + (Number(m.f1) || 0),
      f2: acc.f2 + (Number(m.f2) || 0),
      f3: acc.f3 + (Number(m.f3) || 0),
    }),
    { f1: 0, f2: 0, f3: 0 }
  );
  return { ...sums, total: sums.f1 + sums.f2 + sums.f3 };
}

// Percentuali F1/F2/F3 (sommano sempre a 100) dai totali annui per fascia.
function pctFromTotals({ f1, f2, f3 }) {
  const total = f1 + f2 + f3;
  if (!total) return { f1: 34, f2: 33, f3: 33 };
  const pf1 = Math.round((f1 / total) * 100);
  const pf2 = Math.round((f2 / total) * 100);
  return { f1: pf1, f2: pf2, f3: 100 - pf1 - pf2 };
}

// Forma stagionale generica per un profilo di consumo commerciale/industriale
// italiano (pesi relativi mese per mese: non serve che sommino a un valore
// preciso, vengono sempre rinormalizzati sul totale annuo reale prima
// dell'uso). Riflette il tipico calo di agosto per le ferie e punte leggere
// nei mesi invernali/estivi (riscaldamento/climatizzazione). Usata SOLO come
// ultima risorsa, quando non sono disponibili né i consumi mensili reali
// (tabella "manuale") né un andamento letto dalla bolletta (OCR) — è una
// stima dichiarata come tale, mai un valore identico su tutti i mesi.
const CONSUMO_MONTHLY_SHAPE_FALLBACK = [1.06, 1.02, 1.0, 0.94, 0.94, 1.0, 1.04, 0.55, 0.96, 1.0, 1.06, 1.08];

// Distribuisce un totale annuo sui 12 mesi secondo una "forma" di pesi
// relativi, rinormalizzata così che la somma dei 12 valori risultanti torni
// sempre esattamente al totale annuo passato.
function applyMonthlyShape(totaleAnnuo, pesi) {
  const sommaPesi = pesi.reduce((s, p) => s + p, 0) || 1;
  return pesi.map((p) => (totaleAnnuo * p) / sommaPesi);
}

// Consumo diurno/notturno mese per mese per il grafico combinato in
// dashboard — calcolato sempre a partire dai totali confermati nel
// preventivo (quote.input), mai da una copia locale separata, in modo che la
// colonna dei consumi rispecchi esattamente i dati inseriti nel form
// iniziale (stessi numeri della card "Riepilogo consumi" in Sezione B).
// La tabella mensile F1/F2/F3 (vedi monthly) è ormai lo stesso identico
// componente in entrambe le modalità: in "manuale" l'utente la compila a
// mano, in "foto" viene precompilata dall'OCR della bolletta e poi verificata
// e confermata dall'utente. Se contiene dati reali si usa sempre quella.
// Il ramo "legacy" sotto resta solo per i preventivi salvati prima
// dell'introduzione della tabella mensile anche in modalità foto (quando la
// tabella non era mai stata valorizzata): in quel caso si ricostruisce una
// stima dall'andamento letto dalla bolletta (se presente) o, in ultima
// istanza, dalla stagionalità tipica di CONSUMO_MONTHLY_SHAPE_FALLBACK — mai
// una semplice divisione per 12 uguale su tutti i mesi.
function monthlyConsumoFromQuote({ quoteInput, monthly, ocrMonthlyKwh }) {
  const totaliMonthly = monthlyTotals(monthly);
  if (totaliMonthly.total > 0) {
    return MESI.map((_, i) => {
      const f1 = Number(monthly[i]?.f1) || 0;
      const f2 = Number(monthly[i]?.f2) || 0;
      const f3 = Number(monthly[i]?.f3) || 0;
      const totale = f1 + f2 + f3;
      const { diurno, notturno } = diurnoNotturno({
        f1Kwh: f1,
        f2Kwh: f2,
        f3Kwh: f3,
        totaleKwh: totale,
        giorniLavorativi: quoteInput.giorniLavorativi,
      });
      return { diurno, notturno, totale: Math.round(totale) };
    });
  }

  const pesi =
    Array.isArray(ocrMonthlyKwh) && ocrMonthlyKwh.length === 12 && ocrMonthlyKwh.every((v) => typeof v === "number" && v >= 0)
      ? ocrMonthlyKwh
      : CONSUMO_MONTHLY_SHAPE_FALLBACK;

  const diurnoMensile = applyMonthlyShape(quoteInput.consumoDiurnoKwh || 0, pesi);
  const notturnoMensile = applyMonthlyShape(quoteInput.consumoNotturnoKwh || 0, pesi);

  return MESI.map((_, i) => {
    const diurno = Math.round(diurnoMensile[i]);
    const notturno = Math.round(notturnoMensile[i]);
    return { diurno, notturno, totale: diurno + notturno };
  });
}

export default function Page() {
  const [fase, setFase] = useState("azienda");
  // La mappa della fase "Sito" si crea alla prima visita e poi resta montata,
  // così tornando indietro non si perde l'inquadratura scelta.
  const [sitoVisitato, setSitoVisitato] = useState(false);
  // Fotografia dei dati usati per il preventivo mostrato nei risultati.
  const [risultato, setRisultato] = useState(null);

  // Step 1 — azienda
  const [piva, setPiva] = useState("");
  const [company, setCompany] = useState(null);
  const [companyLoading, setCompanyLoading] = useState(false);
  const [companyError, setCompanyError] = useState("");
  // Geometria dei pannelli, richiesta dopo aver centrato la mappa sul tetto e
  // usata per il calcolo della produzione con PVGIS: inclinazione 0-90° e
  // orientamento -180/+180° (0 = Sud, +90 = Ovest, -90 = Est).
  const [inclinazionePannelli, setInclinazionePannelli] = useState("10");
  const [orientamentoPannelli, setOrientamentoPannelli] = useState("0");
  const [perditeSistema, setPerditeSistema] = useState("14"); // % perdite di sistema usate da PVGIS
  // Produzione annua scritta a mano (kWh/kWp·anno), per quando PVGIS non risponde: se compilata,
  // PVGIS non viene interrogato e i mesi si ricavano da un profilo mensile tipico.
  const [produzioneManuale, setProduzioneManuale] = useState("");
  // Anteprima della produzione specifica (kWh/kWp annui) calcolata da PVGIS per
  // la geometria indicata: l'utente può cambiare inclinazione/orientamento e
  // ricalcolare l'anteprima finché non è soddisfatto, poi conferma. Solo dopo la
  // conferma si prosegue con consumi e calcoli economici.
  const [pvgisAnteprima, setPvgisAnteprima] = useState(null); // { chiave, annuo, mensile, ipotesi }
  const [pvgisAnteprimaLoading, setPvgisAnteprimaLoading] = useState(false);
  const [pvgisAnteprimaError, setPvgisAnteprimaError] = useState("");
  const [coordError, setCoordError] = useState("");
  const [coordLoading, setCoordLoading] = useState(false);

  // Inquadratura scelta a mano dall'utente nell'anteprima satellitare dello
  // step Azienda (SatellitePreviewMap): { lat, lng, zoom } dell'ultima vista
  // vista dall'utente, oppure null se non ancora disponibile (mappa non
  // ancora caricata, token Mapbox non configurato, o nessuna ricerca
  // azienda ancora effettuata in questa sessione). Quando presente, ha la
  // precedenza sul calcolo automatico dello zoom in fetchRoofImagesAuto.
  const [satView, setSatView] = useState(null);
  // Incrementata per forzare un rimontaggio "pulito" di SatellitePreviewMap
  // (vedi key={satMapKey} più sotto): dopo una nuova ricerca Partita IVA, o
  // quando l'utente preme "Ricentra su indirizzo" dopo aver corretto
  // lat/lng a mano.
  const [satMapKey, setSatMapKey] = useState(0);

  // Step 2 — bolletta / fasce / consumo totale / spesa / produzione FV / giorni lavorativi
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrNote, setOcrNote] = useState("");
  // Andamento mensile dei consumi (12 kWh, gennaio→dicembre) se leggibile dal
  // grafico "andamento consumi" della bolletta caricata; null se non presente
  // o non letto con sufficiente certezza — vedi monthlyConsumoFromQuote.
  const [ocrMonthlyKwh, setOcrMonthlyKwh] = useState(null);
  const [preview, setPreview] = useState(null);
  const [previewPdf, setPreviewPdf] = useState(null); // nome del PDF caricato (anteprima come scheda)
  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);

  const [bollettaMode, setBollettaMode] = useState("foto"); // "foto" | "manuale"
  // Tabella mensile F1/F2/F3 (kWh), condivisa da entrambe le modalità: in
  // "manuale" l'utente la compila a mano da zero; in "foto" viene
  // precompilata automaticamente dai valori letti dalla bolletta (OCR) e poi
  // mostrata come tabella di verifica che l'utente controlla/corregge prima
  // di confermare. Il totale (per mese e annuo) si calcola sempre da solo.
  const [monthly, setMonthly] = useState(MESI.map(() => ({ f1: "", f2: "", f3: "" })));
  // true quando l'utente ha verificato/confermato la tabella (solo modalità
  // "foto"): da quel momento si può proseguire con produzione FV/giorni
  // lavorativi e generare il preventivo (validazione dei dati richiesta dal
  // cliente). Qualunque modifica successiva alla tabella o alla spesa annua
  // la annulla di nuovo.
  const [fotoConfermato, setFotoConfermato] = useState(false);

  // La spesa annua, la produzione annua FV e i giorni lavorativi si
  // inseriscono sempre in questa stessa schermata, in entrambe le modalità.
  const [spesaAnnua, setSpesaAnnua] = useState("");
  // Potenza disponibile in immissione e fornitore attuale: non entrano nel
  // calcolo del preventivo (non vengono inviati a /api/quote), servono solo
  // per precompilare automaticamente il CSV Noleggio in dashboard (vedi
  // Dashboard più sotto) senza doverli richiedere di nuovo lì.
  const [potenzaDisponibile, setPotenzaDisponibile] = useState("");
  const [fornitore, setFornitore] = useState("");
  // Referente, cellulare ed email dell'azienda: come potenza disponibile e
  // fornitore, non entrano nel calcolo del preventivo — si memorizzano col
  // progetto per non doverli richiedere di nuovo né per il CSV Noleggio né
  // per l'invio a Pipe (vedi Dashboard più sotto). Facoltativi qui: se
  // lasciati vuoti, il CSV Noleggio li richiede comunque al momento della
  // generazione (come prima dell'introduzione di questi campi); Pipe invece
  // usa quello che trova, senza mai chiederli.
  const [referente, setReferente] = useState("");
  const [cellulare, setCellulare] = useState("");
  const [email, setEmail] = useState("");
  const [giorniLavorativi, setGiorniLavorativi] = useState(5);

  // Step 3 — risultati
  const [quote, setQuote] = useState(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState("");

  // Foto satellitare e simulazione pannelli: generate automaticamente subito
  // dopo il preventivo (vedi generaPreventivo), mostrate in dashboard.
  const [roofImages, setRoofImages] = useState(null);
  const [roofImagesLoading, setRoofImagesLoading] = useState(false);
  const [roofImagesError, setRoofImagesError] = useState("");

  // Progetto salvato aperto da "I miei progetti" (/?progetto=<id>): tiene i
  // valori proposto impianto/accumulo/costo con cui era stato salvato, così
  // la Dashboard li ripristina invece di ripartire dai valori suggeriti.
  const [progettoCaricato, setProgettoCaricato] = useState(null);
  const [progettoCaricamento, setProgettoCaricamento] = useState(false);

  async function caricaProgettoDaId(id) {
    setProgettoCaricamento(true);
    setQuoteError("");
    try {
      const r = await fetch(`/api/progetti/${id}`);
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || "Errore nel caricamento del progetto salvato.");
      const saved = data.dati || {};
      if (saved.company) setCompany(saved.company);
      // Ripristina inclinazione/orientamento usati nel progetto (se presenti).
      const ipSalvate = saved.quote?.input;
      // Un progetto salvato conserva i valori con cui è stato calcolato: i 25° e 12%
      // di ripiego sono i vecchi predefiniti, non quelli dei nuovi preventivi.
      setInclinazionePannelli(String(Number.isFinite(ipSalvate?.inclinazioneGradi) ? ipSalvate.inclinazioneGradi : 25));
      if (Number.isFinite(ipSalvate?.orientamentoGradi)) setOrientamentoPannelli(String(ipSalvate.orientamentoGradi));
      // progetti salvati prima del campo "Perdite di sistema": valeva sempre 12%
      setPerditeSistema(String(Number.isFinite(ipSalvate?.pvgisIpotesi?.perditePct) ? ipSalvate.pvgisIpotesi.perditePct : 12));
      setProduzioneManuale(ipSalvate?.pvgisIpotesi?.manuale ? String(ipSalvate.pvgisIpotesi.produzioneManualeKwhPerKwp ?? "") : "");
      setPvgisAnteprima(null);
      setSatView(null);
      setSatMapKey((k) => k + 1);
      if (saved.quote) {
        let quoteSalvato = saved.quote;
        // Progetti salvati prima dell'introduzione di PVGIS: produzione
        // specifica inserita a mano e profilo mensile fisso. Alla riapertura
        // si ricalcolano con PVGIS (taglia impianto, accumulo e costo salvati
        // restano quelli del progetto; cambiano produzione e valori derivati).
        // Se PVGIS non risponde, il progetto si apre comunque con i vecchi valori.
        if (!Array.isArray(quoteSalvato.input?.produzioneMensileKwhPerKwp)) {
          try {
            const rp = await fetch("/api/pvgis", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                lat: quoteSalvato.input.lat,
                lng: quoteSalvato.input.lng,
                inclinazioneGradi: quoteSalvato.input.inclinazioneGradi ?? 25,
                orientamentoGradi: quoteSalvato.input.orientamentoGradi,
                perditeSistemaPct: quoteSalvato.input.pvgisIpotesi?.perditePct ?? 12,
              }),
            });
            const pv = await rp.json();
            if (rp.ok) {
              quoteSalvato = {
                ...quoteSalvato,
                input: {
                  ...quoteSalvato.input,
                  produzioneAnnuaFvKwh: pv.produzioneAnnuaKwhPerKwp,
                  produzioneMensileKwhPerKwp: pv.produzioneMensileKwhPerKwp,
                  pvgisIpotesi: pv.ipotesi,
                },
              };
            }
          } catch {
            /* si mantengono i valori salvati */
          }
        }
        setQuote(quoteSalvato);
      }
      if (saved.monthly) setMonthly(saved.monthly);
      if (saved.bollettaMode) setBollettaMode(saved.bollettaMode);
      if (saved.ocrMonthlyKwh) setOcrMonthlyKwh(saved.ocrMonthlyKwh);
      if (saved.potenzaDisponibile) setPotenzaDisponibile(saved.potenzaDisponibile);
      if (saved.fornitore) setFornitore(saved.fornitore);
      if (saved.referente) setReferente(saved.referente);
      if (saved.cellulare) setCellulare(saved.cellulare);
      if (saved.email) setEmail(saved.email);
      // Foto satellitare salvata nello snapshot: senza questo la dashboard
      // riaperta su un progetto vecchio la mostrava vuota (andava rigenerata
      // dall'API esterna, che nel frattempo poteva anche restituire
      // un'inquadratura diversa da quella originale).
      if (saved.roofImages) setRoofImages(saved.roofImages);
      setProgettoCaricato({
        id: data.id,
        impiantoProposto: saved.impiantoProposto,
        accumuloProposto: saved.accumuloProposto,
        costoImpiantoProposto: saved.costoImpiantoProposto,
        numeroRateNoleggio: saved.numeroRateNoleggio,
        acquisto: saved.acquisto,
        posa: saved.posa,
      });
      const ip = saved.quote?.input || {};
      if (Number.isFinite(ip.spesaAnnua)) setSpesaAnnua(String(ip.spesaAnnua));
      if (Number.isFinite(ip.giorniLavorativi)) setGiorniLavorativi(ip.giorniLavorativi);
      const monthlySalvato = saved.monthly || MESI.map(() => ({ f1: "", f2: "", f3: "" }));
      if (saved.quote && saved.company) {
        setRisultato({
          versione: Date.now(),
          company: saved.company,
          monthly: monthlySalvato,
          bollettaMode: saved.bollettaMode || "foto",
          ocrMonthlyKwh: saved.ocrMonthlyKwh || null,
          firma: firmaDati({
            company: saved.company,
            inclinazione: ip.inclinazioneGradi ?? 25,
            orientamento: ip.orientamentoGradi ?? 0,
            perdite: ip.pvgisIpotesi?.perditePct ?? 12,
            monthly: monthlySalvato,
            spesa: ip.spesaAnnua,
            giorni: ip.giorniLavorativi ?? 5,
          }),
        });
        setFase("riepilogo");
      }
    } catch (err) {
      setQuoteError(err.message);
    } finally {
      setProgettoCaricamento(false);
    }
  }

  // Apertura diretta di un progetto salvato tramite /?progetto=<id> (link
  // "Apri" nella pagina "I miei progetti").
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("progetto");
    if (id) caricaProgettoDaId(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function scartaSeAltraAzienda(nuovaPiva) {
    if (!risultato || String(risultato.company?.piva || "") === String(nuovaPiva || "")) return;
    setRisultato(null);
    setQuote(null);
    setRoofImages(null);
    setProgettoCaricato(null);
  }

  async function cercaAzienda(e) {
    e.preventDefault();
    setCompanyError("");
    setCompanyLoading(true);
    try {
      const r = await fetch("/api/company", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ piva }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new Error(data?.error || `Errore nella ricerca azienda (HTTP ${r.status}).`);
      scartaSeAltraAzienda(data.piva || piva);
      setCompany(data);
      // Nuova azienda: riparte da un'inquadratura satellitare pulita invece
      // di tenere quella (eventuale) dell'azienda cercata in precedenza.
      setSatView(null);
      setSatMapKey((k) => k + 1);
    } catch (err) {
      setCompanyError(err.message);
    } finally {
      setCompanyLoading(false);
    }
  }

  // Bottone "Inserimento Manuale": apre il form dei dati azienda vuoto, da
  // compilare a mano (utile quando nessuna fonte trova la Partita IVA).
  function inserimentoManuale() {
    setCompanyError("");
    scartaSeAltraAzienda(piva.trim());
    setCompany({
      demo: false,
      piva: piva.trim(),
      ragioneSociale: "",
      indirizzo: "",
      cap: "",
      comune: "",
      provincia: "",
      lat: "",
      lng: "",
      fonte: "manuale",
    });
    setSatView(null);
    setSatMapKey((k) => k + 1);
  }

  // Coordinate dall'indirizzo inserito a mano (Google Geocoding, lato server).
  async function trovaCoordinate() {
    setCoordError("");
    setCoordLoading(true);
    try {
      const r = await fetch("/api/geocode", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          indirizzo: company.indirizzo,
          cap: company.cap,
          comune: company.comune,
          provincia: company.provincia,
        }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new Error(data?.error || `Errore nel calcolo delle coordinate (HTTP ${r.status}).`);
      setCompany((prev) => ({ ...prev, lat: data.lat, lng: data.lng }));
      setSatView(null);
      setSatMapKey((k) => k + 1);
    } catch (err) {
      setCoordError(err.message);
    } finally {
      setCoordLoading(false);
    }
  }

  // Coordinate utilizzabili (numeri finiti, non vuoti): richieste per proseguire.
  const coordValide =
    company && company.lat !== "" && company.lng !== "" && Number.isFinite(Number(company.lat)) && Number.isFinite(Number(company.lng));
  const inclinazioneValida =
    inclinazionePannelli !== "" && Number.isFinite(Number(inclinazionePannelli)) && Number(inclinazionePannelli) >= 0 && Number(inclinazionePannelli) <= 90;
  const orientamentoValido =
    orientamentoPannelli !== "" && Number.isFinite(Number(orientamentoPannelli)) && Number(orientamentoPannelli) >= -180 && Number(orientamentoPannelli) <= 180;
  const perditeValide =
    perditeSistema !== "" && Number.isFinite(Number(perditeSistema)) && Number(perditeSistema) >= 0 && Number(perditeSistema) <= 50;
  // Punto su cui PVGIS calcola (vista satellitare confermata, altrimenti coordinate
  // dell'azienda). Arrotondato a 3 decimali (~100 m): la griglia PVGIS è più larga.
  const pvgisSito = satView ? { lat: satView.lat, lng: satView.lng } : coordValide ? { lat: Number(company.lat), lng: Number(company.lng) } : null;
  const usaManuale = produzioneManualeValida(produzioneManuale);
  const manualeNonValida = String(produzioneManuale).trim() !== "" && !usaManuale;
  const pvgisChiaveCorrente =
    pvgisSito && inclinazioneValida && orientamentoValido && perditeValide
      ? `${pvgisSito.lat.toFixed(3)}|${pvgisSito.lng.toFixed(3)}|${Number(inclinazionePannelli)}|${Number(orientamentoPannelli)}|${Number(perditeSistema)}|${usaManuale ? `man${Number(produzioneManuale)}` : "pvgis"}`
      : null;
  // L'anteprima è "confermabile" solo se calcolata proprio con i valori attuali.
  const anteprimaAggiornata = !!pvgisAnteprima && pvgisAnteprima.chiave === pvgisChiaveCorrente;
  const aziendaCompleta =
    inclinazioneValida && orientamentoValido && perditeValide && !!company && !!String(company.ragioneSociale || "").trim() && coordValide && anteprimaAggiornata;

  async function calcolaAnteprimaPvgis() {
    if (!pvgisSito || !pvgisChiaveCorrente) return;
    setPvgisAnteprimaLoading(true);
    setPvgisAnteprimaError("");
    if (usaManuale) {
      const m = produzioneMensileDaAnnua(produzioneManuale);
      setPvgisAnteprima({
        chiave: pvgisChiaveCorrente,
        annuo: m.produzioneAnnuaKwhPerKwp,
        mensile: m.produzioneMensileKwhPerKwp,
        ipotesi: {
          manuale: true,
          orientamento: `${Number(orientamentoPannelli)}° rispetto al Sud`,
          inclinazioneGradi: Number(inclinazionePannelli),
          perditePct: Number(perditeSistema),
          periodo: "valore inserito a mano",
        },
      });
      setPvgisAnteprimaLoading(false);
      return;
    }
    try {
      const r = await fetch("/api/pvgis", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          lat: pvgisSito.lat,
          lng: pvgisSito.lng,
          inclinazioneGradi: Number(inclinazionePannelli),
          orientamentoGradi: Number(orientamentoPannelli),
          perditeSistemaPct: Number(perditeSistema),
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || "Errore nel calcolo con PVGIS.");
      setPvgisAnteprima({
        chiave: pvgisChiaveCorrente,
        annuo: data.produzioneAnnuaKwhPerKwp,
        mensile: data.produzioneMensileKwhPerKwp,
        ipotesi: data.ipotesi,
      });
    } catch (err) {
      setPvgisAnteprimaError(err.message);
      setPvgisAnteprima(null);
    } finally {
      setPvgisAnteprimaLoading(false);
    }
  }

  function updateCompanyField(key, value) {
    setCompany((prev) => ({ ...prev, [key]: value }));
  }

  // Bottone "Ricentra su indirizzo" nell'anteprima satellitare: rimonta la
  // mappa sulle coordinate attuali (utile dopo aver corretto lat/lng a
  // mano). Non risponde automaticamente ad ogni modifica dei campi
  // lat/lng — vedi il commento in SatellitePreviewMap.jsx sul perché.
  function ricentraSatPreview() {
    setSatView(null);
    setSatMapKey((k) => k + 1);
  }

  // Modifica manuale della spesa annua: come per la tabella mensile (vedi
  // updateMonthly più sotto), annulla un'eventuale conferma già data in
  // modalità foto, così la validazione riflette sempre l'ultimo valore.
  function onSpesaAnnuaChange(value) {
    setSpesaAnnua(value);
    setFotoConfermato(false);
  }

  async function onBollettaUpload(file) {
    if (!file) return;
    const èPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
    setPreview(èPdf ? null : URL.createObjectURL(file));
    setPreviewPdf(èPdf ? file.name || "bolletta.pdf" : null);
    setOcrLoading(true);
    setOcrNote("");
    setOcrMonthlyKwh(null);
    setFotoConfermato(false);
    try {
      const fd = new FormData();
      fd.append("bolletta", file);
      const r = await fetch("/api/ocr-bolletta", { method: "POST", body: fd });
      const data = await r.json();
      if (data.available === false) {
        setOcrNote("Lettura automatica non configurata su questa istanza (manca ANTHROPIC_API_KEY): compila la tabella mensile manualmente.");
      } else if (data.error) {
        setOcrNote(`Lettura automatica non riuscita (${data.error}). Compila la tabella mensile manualmente.`);
      } else {
        const letti = [];
        const havePct = typeof data.f1_pct === "number" && typeof data.f2_pct === "number";
        const haveMonthlyTrend =
          Array.isArray(data.monthly_kwh) && data.monthly_kwh.length === 12 && data.monthly_kwh.every((v) => typeof v === "number" && v >= 0);
        const haveTotaleAnnuo = typeof data.consumo_annuo_kwh === "number" && data.consumo_annuo_kwh > 0;

        // Dettaglio F1/F2/F3 letto da una vera tabella mese per mese (es.
        // colonne Mese|F1|F2|F3): dato reale e più preciso di una singola
        // percentuale complessiva applicata a tutti i mesi allo stesso modo.
        const monthlyDetail = data.monthly_detail;
        const haveMonthlyDetail =
          Array.isArray(monthlyDetail) &&
          monthlyDetail.length === 12 &&
          monthlyDetail.some((m) => m && typeof m.f1 === "number" && typeof m.f2 === "number" && typeof m.f3 === "number");
        const monthlyDetailCount = haveMonthlyDetail ? monthlyDetail.filter(Boolean).length : 0;

        if (haveMonthlyTrend) {
          setOcrMonthlyKwh(data.monthly_kwh);
        }

        // Totale kWh per ciascuno dei 12 mesi: usato solo per i mesi non
        // coperti da un dettaglio F1/F2/F3 diretto (vedi sotto). Se la
        // bolletta riportava un grafico "andamento consumi" mese per mese lo
        // usiamo direttamente (è un dato reale); altrimenti, se è noto solo
        // il consumo annuo, lo distribuiamo con la stagionalità tipica
        // CONSUMO_MONTHLY_SHAPE_FALLBACK (una stima dichiarata come tale,
        // non un dato letto).
        let totaliPerMese = null;
        if (haveMonthlyTrend) {
          totaliPerMese = data.monthly_kwh;
        } else if (haveTotaleAnnuo) {
          totaliPerMese = applyMonthlyShape(Math.round(data.consumo_annuo_kwh), CONSUMO_MONTHLY_SHAPE_FALLBACK);
        }

        // Priorità di lettura per la tabella F1/F2/F3 mese per mese:
        // 1) il dettaglio letto direttamente da una tabella Mese|F1|F2|F3
        //    (dato reale, il più preciso possibile);
        // 2) per i mesi non coperti dal dettaglio, il totale di quel mese
        //    (reale o stimato) ripartito secondo le percentuali complessive
        //    di fascia lette da un grafico a torta.
        if (haveMonthlyDetail || (totaliPerMese && havePct)) {
          const p1 = havePct ? Math.round(data.f1_pct) : null;
          const p2 = havePct ? Math.round(data.f2_pct) : null;
          const nuovoMonthly = MESI.map((_, i) => {
            const det = haveMonthlyDetail ? monthlyDetail[i] : null;
            if (det && typeof det.f1 === "number" && typeof det.f2 === "number" && typeof det.f3 === "number") {
              return { f1: String(Math.round(det.f1)), f2: String(Math.round(det.f2)), f3: String(Math.round(det.f3)) };
            }
            if (totaliPerMese && havePct) {
              const tot = Math.round(totaliPerMese[i]);
              const f1 = Math.round((p1 / 100) * tot);
              const f2 = Math.round((p2 / 100) * tot);
              const f3 = Math.max(0, tot - f1 - f2);
              return { f1: String(f1), f2: String(f2), f3: String(f3) };
            }
            return { f1: "", f2: "", f3: "" };
          });
          setMonthly(nuovoMonthly);

          if (haveMonthlyDetail && monthlyDetailCount === 12) {
            letti.push("dettaglio F1/F2/F3 mese per mese");
          } else if (haveMonthlyDetail) {
            letti.push(
              `dettaglio F1/F2/F3 per ${monthlyDetailCount} mesi` +
                (totaliPerMese && havePct ? " (gli altri mesi stimati dalla ripartizione percentuale complessiva)" : " (completa tu gli altri mesi in tabella)")
            );
          } else {
            letti.push(haveMonthlyTrend ? "andamento mensile e ripartizione F1/F2/F3" : "consumo annuo (distribuito sui 12 mesi) e ripartizione F1/F2/F3");
          }
        } else if (totaliPerMese) {
          letti.push(
            haveMonthlyTrend
              ? "andamento mensile (ripartisci tu F1/F2/F3 in tabella per ogni mese)"
              : `consumo annuo (${Math.round(data.consumo_annuo_kwh).toLocaleString("it-IT")} kWh — inserisci tu i kWh mese per mese in tabella)`
          );
        } else if (havePct) {
          letti.push("ripartizione F1/F2/F3 in percentuale (inserisci i kWh mese per mese in tabella)");
        }

        // Precompila la spesa solo se l'utente non ha già inserito un
        // valore, per non sovrascrivere una correzione manuale.
        if (typeof data.spesa_annua_euro === "number") {
          setSpesaAnnua((prev) => (prev ? prev : String(Math.round(data.spesa_annua_euro))));
          letti.push("spesa annua");
        }
        setOcrNote(
          letti.length
            ? `Valori letti automaticamente dalla bolletta (${letti.join(", ")} — confidenza: ${data.confidence || "n/d"}). Controlla e correggi la tabella qui sotto, poi conferma.`
            : `Non è stato possibile leggere valori affidabili dalla bolletta (confidenza: ${data.confidence || "n/d"}). Compila la tabella manualmente.`
        );
      }
    } catch (err) {
      setOcrNote(`Errore durante la lettura automatica: ${err.message}. Compila la tabella manualmente.`);
    } finally {
      setOcrLoading(false);
    }
  }

  // Foto satellitare del sito (Mapbox Static Images API): generata
  // automaticamente non appena è pronto un preventivo reale (non demo) —
  // nessuna azione richiesta all'utente. Non serve un rilievo del tetto
  // disponibile: basta la posizione dell'azienda, quindi la generiamo anche
  // quando buildingInsights non ha dati per l'indirizzo (roofDataUnavailable).
  //
  // Se l'utente ha inquadrato l'anteprima nello step Azienda
  // (SatellitePreviewMap → satView), quella vista (centratura + zoom) ha la
  // precedenza sul calcolo automatico dello zoom dall'area del tetto: è
  // esplicitamente quello che ha scelto di vedere nella schermata dei
  // calcoli e nel PDF.
  async function fetchRoofImagesAuto(quoteData, companyData, manualView) {
    if (quoteData?.demo) return;
    setRoofImagesError("");
    setRoofImagesLoading(true);
    try {
      const r = await fetch("/api/roof-image", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          lat: manualView?.lat ?? companyData.lat,
          lng: manualView?.lng ?? companyData.lng,
          zoom: manualView?.zoom, // assente: /api/roof-image calcola lo zoom dall'area del tetto
          segments: quoteData.roof?.segments || [],
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || "Errore nella generazione della foto.");
      setRoofImages(data);
    } catch (err) {
      setRoofImagesError(err.message);
    } finally {
      setRoofImagesLoading(false);
    }
  }

  async function generaPreventivo() {
    setQuoteError("");
    setQuoteLoading(true);
    setRoofImages(null);
    setRoofImagesError("");

    // Il consumo annuo e le percentuali F1/F2/F3 derivano sempre dalla
    // tabella mensile (stessa tabella in entrambe le modalità: compilata a
    // mano in "manuale", precompilata dall'OCR e confermata in "foto" — vedi
    // puoProseguireOltreBolletta più sotto per il blocco di conferma).
    const totali = monthlyTotals(monthly);
    const pctCalcolate = pctFromTotals(totali);
    const consumoEffettivo = totali.total;
    const f1Effettivo = pctCalcolate.f1;
    const f2Effettivo = pctCalcolate.f2;
    const f3Effettivo = pctCalcolate.f3;
    const giorniEffettivi = Number(giorniLavorativi) || 5;

    try {
      const r = await fetch("/api/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          lat: Number(company.lat),
          lng: Number(company.lng),
          spesaAnnua: Number(spesaAnnua),
          consumoAnnuoKwh: consumoEffettivo,
          f1Pct: f1Effettivo,
          f2Pct: f2Effettivo,
          f3Pct: f3Effettivo,
          // Posizione del tetto confermata nell'anteprima satellitare: è il
          // punto su cui PVGIS calcola la produzione (altrimenti l'indirizzo).
          inclinazioneGradi: Number(inclinazionePannelli),
          orientamentoGradi: Number(orientamentoPannelli),
          perditeSistemaPct: Number(perditeSistema),
          produzioneManualeKwhPerKwp: usaManuale ? Number(produzioneManuale) : undefined,
          pvgisLat: satView ? satView.lat : undefined,
          pvgisLng: satView ? satView.lng : undefined,
          giorniLavorativi: giorniEffettivi,
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || "Errore nel calcolo del preventivo.");
      setQuote(data);
      setRisultato({
        versione: Date.now(),
        company: { ...company },
        monthly: monthly.map((m) => ({ ...m })),
        bollettaMode,
        ocrMonthlyKwh,
        firma: firmaCorrente,
      });
      setFase("producibilita");
      // Non blocca il passaggio alla dashboard: le foto arrivano appena pronte.
      fetchRoofImagesAuto(data, company, satView);
    } catch (err) {
      setQuoteError(err.message);
    } finally {
      setQuoteLoading(false);
    }
  }

  // Qualunque modifica manuale alla tabella dopo una conferma la annulla,
  // così in modalità foto il tasto torna a "Conferma" e la validazione
  // riflette sempre l'ultimo valore corretto dall'utente.
  function updateMonthly(i, key, value) {
    setMonthly((prev) => {
      const next = [...prev];
      next[i] = { ...next[i], [key]: value };
      return next;
    });
    setFotoConfermato(false);
  }

  const monthlyTotalsCalc = monthlyTotals(monthly);
  const monthlyPctCalc = pctFromTotals(monthlyTotalsCalc);

  const consumoValido = monthlyTotalsCalc.total > 0;
  const spesaValida = Number(spesaAnnua) > 0;
  // In modalità foto occorre anche aver verificato/confermato la tabella
  // prima di poter proseguire con produzione FV/giorni lavorativi e generare
  // il preventivo (validazione dei dati richiesta dal cliente); in modalità
  // manuale non serve alcuna conferma (i dati sono già inseriti a mano).
  const editingBloccato = bollettaMode === "foto" && fotoConfermato;
  const puoProseguireOltreBolletta = bollettaMode === "manuale" || fotoConfermato;

  const firmaCorrente = firmaDati({
    company,
    inclinazione: inclinazionePannelli,
    orientamento: orientamentoPannelli,
    perdite: perditeSistema,
    monthly,
    spesa: spesaAnnua,
    giorni: giorniLavorativi,
  });
  const haRisultati = !!quote && !!risultato;
  const datiCambiati = haRisultati && risultato.firma !== firmaCorrente;
  const indiceFase = FASI.findIndex((f) => f.id === fase);
  const faseCorrente = FASI[indiceFase];

  function faseBloccata(id) {
    if (id === "azienda") return false;
    if (id === "sito") return !company;
    if (id === "consumi") return !aziendaCompleta && !haRisultati;
    return !haRisultati;
  }
  const faseFatta = {
    azienda: !!company && !!String(company.ragioneSociale || "").trim() && !!coordValide,
    sito: aziendaCompleta || haRisultati,
    consumi: haRisultati && !datiCambiati,
  };
  const gruppiMenu = GRUPPI_FASI.map((g) => ({
    titolo: g.titolo,
    fasi: g.fasi.map((f) => ({
      ...f,
      bloccata: faseBloccata(f.id),
      fatta: FASI_DATI.includes(f.id) ? faseFatta[f.id] : haRisultati && FASI.indexOf(f) < indiceFase,
    })),
  }));

  function vaiA(id) {
    if (id === "sito") setSitoVisitato(true);
    setFase(id);
    window.scrollTo({ top: 0 });
  }

  // La mappa e le viste 3D si ridimensionano quando la fase torna visibile.
  useEffect(() => {
    const t = setTimeout(() => window.dispatchEvent(new Event("resize")), 60);
    return () => clearTimeout(t);
  }, [fase]);

  // ---- Barra in basso ----
  const indietro = indiceFase > 0 && (
    <button type="button" className="btn btn-ghost" onClick={() => vaiA(FASI[indiceFase - 1].id)}>
      ← Indietro
    </button>
  );
  let avanti = null;
  if (fase === "azienda") {
    avanti = (
      <button
        type="button"
        className="btn btn-primary"
        disabled={!faseFatta.azienda}
        title={faseFatta.azienda ? undefined : "Servono ragione sociale e coordinate valide"}
        onClick={() => vaiA("sito")}
      >
        Avanti →
      </button>
    );
  } else if (fase === "sito") {
    avanti = (
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => vaiA("consumi")}
        disabled={!aziendaCompleta && !(haRisultati && !datiCambiati)}
        title={aziendaCompleta ? undefined : "Serve un'anteprima PVGIS aggiornata"}
      >
        {aziendaCompleta || !haRisultati ? "Conferma produzione →" : "Avanti →"}
      </button>
    );
  } else if (fase === "consumi") {
    if (haRisultati && !datiCambiati) {
      avanti = (
        <button type="button" className="btn btn-primary" onClick={() => vaiA("producibilita")}>
          Avanti →
        </button>
      );
    } else if (!puoProseguireOltreBolletta) {
      avanti = (
        <button type="button" className="btn btn-primary" disabled={!(monthlyTotalsCalc.total > 0 && spesaValida)} onClick={() => setFotoConfermato(true)}>
          ✓ Conferma dati bolletta
        </button>
      );
    } else {
      avanti = (
        <button
          type="button"
          className="btn btn-primary"
          disabled={quoteLoading || !consumoValido || !spesaValida || !aziendaCompleta}
          title={aziendaCompleta ? undefined : "Torna a “Sito e produzione” e calcola l'anteprima PVGIS"}
          onClick={generaPreventivo}
        >
          {quoteLoading && <span className="spinner" />}
          {haRisultati ? "Rigenera preventivo →" : "Genera preventivo →"}
        </button>
      );
    }
  } else if (indiceFase < FASI.length - 1) {
    avanti = (
      <button type="button" className="btn btn-primary" onClick={() => vaiA(FASI[indiceFase + 1].id)}>
        Avanti: {FASI[indiceFase + 1].label} →
      </button>
    );
  }
  const barra = !progettoCaricamento && (
    <>
      <div className="app-foot-side">{indietro}</div>
      <span className="app-foot-count">
        Fase {indiceFase + 1} di {FASI.length}
      </span>
      <div className="app-foot-side end">{avanti}</div>
    </>
  );

  return (
    <Shell
      gruppi={gruppiMenu}
      attiva={fase}
      onSelect={vaiA}
      titolo={faseCorrente.label}
      sottotitolo={faseCorrente.sub}
      azienda={company?.ragioneSociale}
      pagina={company ? undefined : "nuovo"}
      footer={barra}
    >
      {progettoCaricamento && (
        <div className="wizard">
          <div className="card">
            <p className="hint">
              <span className="spinner" style={{ marginRight: 8 }} />
              Caricamento del progetto salvato…
            </p>
          </div>
        </div>
      )}

      {datiCambiati && !progettoCaricamento && (
        <div className="stale-banner screen-only">
          Hai modificato i dati dopo il calcolo: i risultati non sono aggiornati.
          {fase !== "consumi" && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => vaiA("consumi")}>
              Vai a rigenerare
            </button>
          )}
        </div>
      )}

      {!progettoCaricamento && (
        <div className={fase === "sito" ? "wizard wizard-largo" : "wizard"} hidden={!FASI_DATI.includes(fase)}>
          <div className="card" hidden={fase !== "azienda"}>
              <h3>Dati azienda</h3>
              <p className="card-note">Inserisci la Partita IVA: recuperiamo automaticamente ragione sociale e indirizzo (puoi correggerli).</p>
              <form onSubmit={cercaAzienda}>
                <div className="field">
                  <label htmlFor="piva">Partita IVA</label>
                  <input
                    id="piva"
                    type="text"
                    inputMode="numeric"
                    placeholder="11 cifre, es. 01234567890"
                    value={piva}
                    onChange={(e) => setPiva(e.target.value)}
                    maxLength={11}
                  />
                </div>
                {companyError && (
                  <div className="error-box">
                    {companyError}
                    <div style={{ marginTop: 6 }}>Puoi compilare i dati a mano con &quot;Inserimento Manuale&quot;.</div>
                  </div>
                )}
                <div className="btn-row" style={{ justifyContent: "flex-start", gap: 10, flexWrap: "wrap" }}>
                  <button className="btn btn-primary" type="submit" disabled={companyLoading || piva.length !== 11}>
                    {companyLoading && <span className="spinner" />}
                    Cerca azienda
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={inserimentoManuale} disabled={companyLoading}>
                    ✍️ Inserimento Manuale
                  </button>
                </div>
                {companyLoading && (
                  <p className="hint" style={{ marginTop: 8 }}>
                    Ricerca in corso: se la prima fonte non trova l&apos;azienda ne proviamo una seconda, può richiedere fino a un paio di minuti.
                  </p>
                )}
              </form>

              {company && (
                <div style={{ marginTop: 20, paddingTop: 20, borderTop: "1px solid var(--border)" }}>
                  {company.demo && (
                    <div className="info-box">
                      Dati di esempio: nessuna fonte configurata su questa istanza (APIFY_API_TOKEN o OPENAPI_KEY). In produzione qui comparirebbero i dati reali dell&apos;azienda.
                    </div>
                  )}
                  {company.fonte === "manuale" && (
                    <div className="info-box">
                      Inserimento manuale: compila ragione sociale e indirizzo, poi usa &quot;Trova coordinate&quot; (o inserisci latitudine e longitudine a mano) per poter proseguire.
                    </div>
                  )}
                  <div className="field">
                    <label>Ragione sociale</label>
                    <input type="text" value={company.ragioneSociale} onChange={(e) => updateCompanyField("ragioneSociale", e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Indirizzo</label>
                    <input type="text" value={company.indirizzo} onChange={(e) => updateCompanyField("indirizzo", e.target.value)} />
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "2fr 2fr 1fr", gap: 12 }}>
                    <div className="field">
                      <label>Comune</label>
                      <input type="text" value={company.comune} onChange={(e) => updateCompanyField("comune", e.target.value)} />
                    </div>
                    <div className="field">
                      <label>CAP</label>
                      <input type="text" value={company.cap} onChange={(e) => updateCompanyField("cap", e.target.value)} />
                    </div>
                    <div className="field">
                      <label>Prov.</label>
                      <input type="text" value={company.provincia} maxLength={2} onChange={(e) => updateCompanyField("provincia", e.target.value.toUpperCase())} />
                    </div>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    <div className="field">
                      <label>Latitudine</label>
                      <input type="number" step="0.000001" value={company.lat ?? ""} onChange={(e) => updateCompanyField("lat", e.target.value === "" ? "" : Number(e.target.value))} />
                    </div>
                    <div className="field">
                      <label>Longitudine</label>
                      <input type="number" step="0.000001" value={company.lng ?? ""} onChange={(e) => updateCompanyField("lng", e.target.value === "" ? "" : Number(e.target.value))} />
                    </div>
                  </div>
                  {(company.fonte === "manuale" || !coordValide) && (
                    <div style={{ marginBottom: 8 }}>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={trovaCoordinate} disabled={coordLoading}>
                        {coordLoading && <span className="spinner" />}
                        📍 Trova coordinate dall&apos;indirizzo
                      </button>
                      {coordError && <div className="error-box" style={{ marginTop: 8 }}>{coordError}</div>}
                    </div>
                  )}
                  <p className="hint">La sede legale non sempre coincide con il capannone su cui installare i pannelli: correggi indirizzo e coordinate se necessario.</p>

                </div>
              )}
            </div>

          {sitoVisitato && company && (
            <div className="card sito-card" hidden={fase !== "sito"}>
              <div className="sito-griglia">
                <div className="sito-mappa">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <h4 style={{ margin: 0 }}>Foto satellitare del sito</h4>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={ricentraSatPreview}>
                      ↺ Ricentra su indirizzo
                    </button>
                  </div>
                  <p className="hint sito-nota">Trascina e usa +/− per inquadrare il tetto: la stessa vista comparirà nei calcoli e nel PDF.</p>
                  {coordValide ? (
                    <SatellitePreviewMap key={satMapKey} lat={Number(company.lat)} lng={Number(company.lng)} onViewChange={setSatView} />
                  ) : (
                    <p className="hint">Inserisci le coordinate (o usa &quot;Trova coordinate&quot;) per vedere l&apos;anteprima satellitare.</p>
                  )}
                  <div className="sito-bussola">
                    <OrientamentoDial value={orientamentoPannelli} onChange={setOrientamentoPannelli} size={144} />
                  </div>
                </div>

                <div className="sito-campi">
                  <h4 style={{ margin: "0 0 4px" }}>Pannelli e produzione</h4>
                  <p className="hint sito-nota">La produzione viene calcolata con PVGIS sulla posizione inquadrata e con questi valori (o usa la produzione manuale qui sotto).</p>
                  <div className="sito-tre">
                    <div className="field">
                      <label>Inclinazione (°)</label>
                      <input
                        type="number"
                        min="0"
                        max="90"
                        step="1"
                        placeholder="es. 10"
                        value={inclinazionePannelli}
                        onChange={(e) => setInclinazionePannelli(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label>Orientamento (°)</label>
                      <input
                        type="number"
                        min="-180"
                        max="180"
                        step="1"
                        placeholder="0 = Sud"
                        value={orientamentoPannelli}
                        onChange={(e) => setOrientamentoPannelli(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label>Perdite (%)</label>
                      <input
                        type="number"
                        min="0"
                        max="50"
                        step="0.5"
                        placeholder="es. 14"
                        value={perditeSistema}
                        onChange={(e) => setPerditeSistema(e.target.value)}
                      />
                    </div>
                  </div>
                  <p className="hint sito-legenda">
                    <b>Inclinazione</b>: 0° orizzontale, 90° verticale (predefinito 10°). <b>Orientamento</b>: 0 = Sud, +90 = Ovest, −90 = Est, ±180 = Nord; puoi anche cliccare o trascinare sulla bussola (nord in alto) verso la direzione della falda. <b>Perdite di sistema</b> (cavi, inverter, sporcizia, ombre): predefinito 14%, lo standard PVGIS.
                  </p>
                    <div className="field" style={{ maxWidth: 420 }}>
                      <label>Produzione annua manuale (kWh/kWp·anno) — facoltativa</label>
                      <input
                        type="number"
                        min={PRODUZIONE_MANUALE_MIN}
                        max={PRODUZIONE_MANUALE_MAX}
                        step="1"
                        placeholder="es. 1250 — lascia vuoto per usare PVGIS"
                        value={produzioneManuale}
                        onChange={(e) => setProduzioneManuale(e.target.value)}
                      />
                      <p className="hint" style={{ margin: "4px 0 0" }}>
                        Da usare se PVGIS non è raggiungibile: con un valore inserito PVGIS non viene interrogato e la produzione mese per mese si ricava dal tuo dato con un profilo mensile tipico italiano (indicativo).
                      </p>
                    </div>
                    {manualeNonValida && (
                      <div className="error-box">La produzione manuale deve essere tra {PRODUZIONE_MANUALE_MIN} e {PRODUZIONE_MANUALE_MAX} kWh/kWp·anno.</div>
                    )}
                    {(!inclinazioneValida || !orientamentoValido || !perditeValide) && (
                      <div className="error-box">Inclinazione tra 0° e 90°, orientamento tra −180° e +180°, perdite di sistema tra 0% e 50%.</div>
                    )}

                    <div className="btn-row" style={{ justifyContent: "flex-start", gap: 12, marginTop: 4 }}>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={calcolaAnteprimaPvgis}
                        disabled={!pvgisChiaveCorrente || pvgisAnteprimaLoading}
                      >
                        {pvgisAnteprimaLoading ? "Calcolo PVGIS in corso…" : usaManuale ? "☀️ Usa la produzione manuale" : "☀️ Calcola anteprima produzione"}
                      </button>
                    </div>

                    {pvgisAnteprimaError && (
                      <div className="error-box">
                        {pvgisAnteprimaError}
                        {!usaManuale && " Se PVGIS non è disponibile, scrivi qui sopra la produzione annua (kWh/kWp·anno) e usa quel valore."}
                      </div>
                    )}

                    {pvgisAnteprima && (
                      <div
                        style={{
                          marginTop: 12,
                          padding: "10px 14px",
                          border: "1px solid var(--border)",
                          borderRadius: 8,
                          opacity: anteprimaAggiornata ? 1 : 0.55,
                        }}
                      >
                        <div style={{ fontSize: 13, color: "var(--muted, #667)" }}>
                          Produzione media annua per kWp installato ({pvgisAnteprima.ipotesi?.manuale ? "valore inserito a mano" : `PVGIS, ${pvgisAnteprima.ipotesi?.periodo || "2014-2024"}`})
                        </div>
                        <div style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.2 }}>
                          {Math.round(pvgisAnteprima.annuo).toLocaleString("it-IT")} <span style={{ fontSize: 15, fontWeight: 500 }}>kWh/kWp·anno</span>
                        </div>
                        <div style={{ fontSize: 12, color: "var(--muted, #667)", marginTop: 2 }}>
                          Inclinazione {pvgisAnteprima.ipotesi?.inclinazioneGradi}° · {pvgisAnteprima.ipotesi?.orientamento} · Free standing · perdite {pvgisAnteprima.ipotesi?.perditePct}%
                        </div>
                        {Array.isArray(pvgisAnteprima.mensile) && pvgisAnteprima.mensile.length === 12 && (
                          <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 52, marginTop: 8 }}>
                            {pvgisAnteprima.mensile.map((v, i) => {
                              const max = Math.max(...pvgisAnteprima.mensile);
                              return (
                                <div key={i} style={{ flex: 1, textAlign: "center", fontSize: 9 }} title={`${["Gen","Feb","Mar","Apr","Mag","Giu","Lug","Ago","Set","Ott","Nov","Dic"][i]}: ${Math.round(v)} kWh/kWp`}>
                                  <div style={{ height: Math.max(2, (v / max) * 40), background: "var(--accent, #f59e0b)", borderRadius: 2 }} />
                                  {["G","F","M","A","M","G","L","A","S","O","N","D"][i]}
                                </div>
                              );
                            })}
                          </div>
                        )}
                        {!anteprimaAggiornata && (
                          <div className="hint" style={{ marginTop: 8 }}>
                            Hai cambiato inclinazione, orientamento o posizione: ricalcola l&apos;anteprima per confermare.
                          </div>
                        )}
                      </div>
                    )}
                    {!pvgisAnteprima && !pvgisAnteprimaLoading && (
                      <p className="hint" style={{ marginTop: 8 }}>
                        Calcola l&apos;anteprima per vedere la produzione media annua per kWp: puoi cambiare i gradi e ricalcolare finché il dato non ti soddisfa. Solo dopo la conferma si procede con i calcoli.
                      </p>
                    )}
                </div>
              </div>
            </div>
          )}

          <div className="card" hidden={fase !== "consumi"}>
              <h3>Consumi e spesa energetica</h3>
              <p className="card-note">
                Carica una foto o il PDF della bolletta oppure inserisci i consumi mensili: consumo annuo totale e ripartizione F1/F2/F3 vengono calcolati automaticamente. Indica anche la spesa energetica annua, la produzione annua del tuo riferimento FV e i giorni lavorativi settimanali dell&apos;azienda.
              </p>

              <div className="mode-tabs">
                <button
                  type="button"
                  className={`mode-tab ${bollettaMode === "foto" ? "active" : ""}`}
                  onClick={() => setBollettaMode("foto")}
                >
                  📷 Foto o PDF bolletta
                </button>
                <button
                  type="button"
                  className={`mode-tab ${bollettaMode === "manuale" ? "active" : ""}`}
                  onClick={() => setBollettaMode("manuale")}
                >
                  ✍️ Inserisci manualmente
                </button>
              </div>

              {bollettaMode === "foto" ? (
                <>
                  <div className="upload-actions">
                    <button type="button" className="btn btn-primary" onClick={() => fileInputRef.current?.click()}>
                      📁 Carica foto o PDF
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={() => cameraInputRef.current?.click()}>
                      📸 Scatta foto
                    </button>
                  </div>

                  <div
                    className="dropzone"
                    onClick={() => fileInputRef.current?.click()}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      onBollettaUpload(e.dataTransfer.files?.[0]);
                    }}
                  >
                    {previewPdf ? (
                      <p className="dropzone-pdf">📄 <b>{previewPdf}</b><br /><small>PDF caricato: clicca per sceglierne un altro</small></p>
                    ) : preview ? (
                      <img src={preview} alt="Anteprima bolletta caricata" />
                    ) : (
                      <p>Trascina qui la foto o il PDF della bolletta, o clicca per scegliere un file</p>
                    )}
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,application/pdf,.pdf"
                    hidden
                    onChange={(e) => onBollettaUpload(e.target.files?.[0])}
                  />
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    hidden
                    onChange={(e) => onBollettaUpload(e.target.files?.[0])}
                  />

                  {ocrLoading && <p className="hint">Lettura della bolletta in corso…</p>}
                  {ocrNote && <div className="info-box" style={{ marginTop: 12 }}>{ocrNote}</div>}

                  <p className="hint" style={{ marginTop: 22, marginBottom: 14 }}>
                    Verifica i kWh per fascia letti dalla bolletta mese per mese e correggili se necessario: il totale (per mese e annuo) si calcola da solo. Poi conferma per proseguire.
                  </p>
                </>
              ) : (
                <p className="hint" style={{ marginBottom: 14 }}>
                  Inserisci i kWh consumati per fascia in ciascun mese (dati disponibili in bolletta o nel portale del fornitore): il totale si calcola da solo.
                </p>
              )}

              <div className="mensile-table-wrap">
                <table className="mensile-table">
                  <thead>
                    <tr>
                      <th style={{ textAlign: "left" }}>Mese</th>
                      <th><span className="seg-swatch" style={{ background: "var(--c-f1)" }} />F1</th>
                      <th><span className="seg-swatch" style={{ background: "var(--c-f2)" }} />F2</th>
                      <th><span className="seg-swatch" style={{ background: "var(--c-f3)" }} />F3</th>
                      <th>Totale</th>
                    </tr>
                  </thead>
                  <tbody>
                    {MESI.map((mese, i) => {
                      const rigaTotale = (Number(monthly[i].f1) || 0) + (Number(monthly[i].f2) || 0) + (Number(monthly[i].f3) || 0);
                      return (
                        <tr key={mese}>
                          <td>{mese}</td>
                          <td>
                            <input
                              type="number"
                              min="0"
                              inputMode="numeric"
                              placeholder="0"
                              value={monthly[i].f1}
                              disabled={editingBloccato}
                              onChange={(e) => updateMonthly(i, "f1", e.target.value)}
                            />
                          </td>
                          <td>
                            <input
                              type="number"
                              min="0"
                              inputMode="numeric"
                              placeholder="0"
                              value={monthly[i].f2}
                              disabled={editingBloccato}
                              onChange={(e) => updateMonthly(i, "f2", e.target.value)}
                            />
                          </td>
                          <td>
                            <input
                              type="number"
                              min="0"
                              inputMode="numeric"
                              placeholder="0"
                              value={monthly[i].f3}
                              disabled={editingBloccato}
                              onChange={(e) => updateMonthly(i, "f3", e.target.value)}
                            />
                          </td>
                          <td>
                            <input type="text" className="mono" readOnly disabled value={rigaTotale.toLocaleString("it-IT")} style={{ fontWeight: 600 }} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="mensile-totals">
                <StatMini v={`${monthlyTotalsCalc.f1.toLocaleString("it-IT")} kWh`} l="Totale F1" />
                <StatMini v={`${monthlyTotalsCalc.f2.toLocaleString("it-IT")} kWh`} l="Totale F2" />
                <StatMini v={`${monthlyTotalsCalc.f3.toLocaleString("it-IT")} kWh`} l="Totale F3" />
                <StatMini v={`${monthlyTotalsCalc.total.toLocaleString("it-IT")} kWh`} l="Totale annuo (automatico)" />
              </div>
              {monthlyTotalsCalc.total > 0 && (
                <p className="hint" style={{ marginTop: 10 }}>
                  Ripartizione calcolata: F1 {monthlyPctCalc.f1}% · F2 {monthlyPctCalc.f2}% · F3 {monthlyPctCalc.f3}%
                </p>
              )}

              <div className="field" style={{ marginTop: 20, maxWidth: 320 }}>
                <label>Spesa energetica annua (€, IVA inclusa)</label>
                <input
                  type="number"
                  min="0"
                  placeholder="es. 45000"
                  value={spesaAnnua}
                  disabled={editingBloccato}
                  onChange={(e) => onSpesaAnnuaChange(e.target.value)}
                />
                <p className="hint">
                  Come riportato in bolletta (IVA inclusa) — verrà depurata dell'IVA (22%) per i calcoli economici.
                  {" "}Prezzo medio stimato (IVA esclusa): {spesaAnnua && monthlyTotalsCalc.total ? `€ ${(Number(spesaAnnua) / (1 + DEFAULTS.ivaBolletta) / monthlyTotalsCalc.total).toFixed(3)}/kWh` : "—"}
                </p>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, maxWidth: 480 }}>
                <div className="field">
                  <label>Potenza disponibile (kW)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.1"
                    placeholder="es. 15"
                    value={potenzaDisponibile}
                    disabled={editingBloccato}
                    onChange={(e) => setPotenzaDisponibile(e.target.value)}
                  />
                  <p className="hint">Potenza disponibile in immissione dichiarata dal distributore, se nota.</p>
                </div>
                <div className="field">
                  <label>Fornitore attuale</label>
                  <input
                    type="text"
                    placeholder="es. Enel Energia"
                    value={fornitore}
                    disabled={editingBloccato}
                    onChange={(e) => setFornitore(e.target.value)}
                  />
                  <p className="hint">Attuale fornitore di energia elettrica dell&apos;azienda.</p>
                </div>
              </div>

              <div style={{ marginTop: 16, maxWidth: 640 }}>
                <p className="hint" style={{ marginBottom: 8 }}>
                  Facoltativi: se li lasci vuoti te li chiedo al momento di generare il CSV Noleggio; per l&apos;invio a Pipe invece li uso da qui, senza chiederteli di nuovo.
                </p>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
                  <div className="field">
                    <label>Referente</label>
                    <input
                      type="text"
                      placeholder="es. Mario Rossi"
                      value={referente}
                      disabled={editingBloccato}
                      onChange={(e) => setReferente(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>Cellulare</label>
                    <input
                      type="text"
                      placeholder="es. 333 1234567"
                      value={cellulare}
                      disabled={editingBloccato}
                      onChange={(e) => setCellulare(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>Email</label>
                    <input
                      type="email"
                      placeholder="es. mario.rossi@azienda.it"
                      value={email}
                      disabled={editingBloccato}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              {bollettaMode === "foto" && fotoConfermato && (
                <div style={{ marginTop: 14 }}>
                  <button type="button" className="btn btn-ghost" onClick={() => setFotoConfermato(false)}>
                    ✏️ Modifica dati
                  </button>
                </div>
              )}

              {puoProseguireOltreBolletta ? (
                <>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 12, marginTop: 22, paddingTop: 18, borderTop: "1px solid var(--border)" }}>
                    <div className="field">
                      <label>Giorni lavorativi</label>
                      <select value={giorniLavorativi} onChange={(e) => setGiorniLavorativi(Number(e.target.value))}>
                        <option value={5}>5 giorni (lun–ven)</option>
                        <option value={6}>6 giorni (lun–sab)</option>
                        <option value={7}>7 giorni (tutti i giorni)</option>
                      </select>
                      <p className="hint">Usato per calcolare il fabbisogno diurno e notturno dell&apos;azienda.</p>
                    </div>
                  </div>

                  {quoteError && <div className="error-box" style={{ marginTop: 16 }}>{quoteError}</div>}
                </>
              ) : (
                <div className="info-box" style={{ marginTop: 18 }}>
                  Verifica la tabella dei dati bolletta qui sopra, poi premi “Conferma dati bolletta” in basso.
                </div>
              )}
            </div>
        </div>
      )}

      {!progettoCaricamento && haRisultati && (
        <div className="risultati-host" hidden={FASI_DATI.includes(fase)}>
        <Dashboard
          key={risultato.versione}
          fase={fase}
          onFase={vaiA}
          onProgettoSalvato={(id) => setProgettoCaricato((prev) => ({ ...(prev || {}), id }))}
          company={risultato.company}
          quote={quote}
          onModifica={() => vaiA("azienda")}
          roofImages={roofImages}
          roofImagesLoading={roofImagesLoading}
          roofImagesError={roofImagesError}
          monthly={risultato.monthly}
          bollettaMode={risultato.bollettaMode}
          ocrMonthlyKwh={risultato.ocrMonthlyKwh}
          potenzaDisponibile={potenzaDisponibile}
          fornitore={fornitore}
          referente={referente}
          cellulare={cellulare}
          email={email}
          onAggiornaContatti={(vals) => {
            if (vals.referente !== undefined) setReferente(vals.referente);
            if (vals.cellulare !== undefined) setCellulare(vals.cellulare);
            if (vals.email !== undefined) setEmail(vals.email);
          }}
          progettoId={progettoCaricato?.id}
          initialImpiantoProposto={progettoCaricato?.impiantoProposto}
          initialAccumuloProposto={progettoCaricato?.accumuloProposto}
          initialCostoImpiantoProposto={progettoCaricato?.costoImpiantoProposto}
          initialNumeroRateNoleggio={progettoCaricato?.numeroRateNoleggio}
          initialPosa={progettoCaricato?.posa}
          initialAcquisto={progettoCaricato?.acquisto}
        />
        </div>
      )}
    </Shell>
  );
}

function Dashboard({
  fase,
  onFase,
  onProgettoSalvato,
  company,
  quote,
  onModifica,
  roofImages,
  roofImagesLoading,
  roofImagesError,
  monthly,
  bollettaMode,
  ocrMonthlyKwh,
  potenzaDisponibile,
  fornitore,
  referente,
  cellulare,
  email,
  onAggiornaContatti,
  progettoId,
  initialImpiantoProposto,
  initialAccumuloProposto,
  initialCostoImpiantoProposto,
  initialNumeroRateNoleggio,
  initialPosa,
  initialAcquisto,
}) {
  const seg = quote.roof.segments;
  const segColors = ["var(--c-f1)", "var(--c-f2)", "var(--c-f3)"];

  // Impianto, accumulo e costo proposti: pre-compilati con i valori
  // suggeriti dal calcolo, ma sempre modificabili — dal loro valore
  // dipendono produzione, autoconsumo, benefici e payback qui sotto.
  const [impiantoProposto, setImpiantoProposto] = useState(
    String(initialImpiantoProposto ?? quote.sizing.kwpSuggerito ?? "")
  );
  const [accumuloProposto, setAccumuloProposto] = useState(
    String(initialAccumuloProposto ?? quote.sizing.accumuloSuggeritoKwh ?? 0)
  );
  const [costoImpiantoProposto, setCostoImpiantoProposto] = useState(
    String(initialCostoImpiantoProposto ?? quote.sizing.investimentoSuggerito ?? "")
  );

  // Listino 3G Trade (prezzi di vendita, costo interno PPA, assicurazione): il costo
  // impianto si compila da solo da potenza e accumulo, finché non lo si modifica a mano.
  // Un progetto già salvato mantiene il costo che aveva.
  const [listino, setListino] = useState(null);
  const [costoManuale, setCostoManuale] = useState(
    initialCostoImpiantoProposto != null && String(initialCostoImpiantoProposto) !== ""
  );
  useEffect(() => {
    let annullato = false;
    fetch("/api/listino")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!annullato) setListino(d?.listino || LISTINO_FALLBACK); })
      .catch(() => { if (!annullato) setListino(LISTINO_FALLBACK); });
    return () => { annullato = true; };
  }, []);
  function cambiaCostoImpianto(v) {
    setCostoManuale(true);
    setCostoImpiantoProposto(v);
  }

  // Numero rate del noleggio operativo (84/72/60/48/36): sceglie il tasso da
  // applicare al costo impianto per calcolare la rata — vedi Sezione D.
  const [numeroRateNoleggio, setNumeroRateNoleggio] = useState(
    RATE_NOLEGGIO_OPTIONS.includes(Number(initialNumeroRateNoleggio)) ? Number(initialNumeroRateNoleggio) : 84
  );

  // Fase "Acquisto diretto": opzioni fiscali, salvate col progetto.
  const [opzioniAcquisto, setOpzioniAcquisto] = useState({
    fiscale: "ordinario",
    categoria: "",
    aliquota: String(ACQUISTO_DEFAULTS.aliquotaPct),
    coefficiente: String(ACQUISTO_DEFAULTS.coefficienteAmmortamentoPct),
    costoAccumulo: "",
    ...(initialAcquisto || {}),
  });

  // Sezione F (PPA): visibile solo quando l'utente preme il bottone "PPA" in
  // fondo alla dashboard.
  const ppaOpen = fase === "ppa";
  // La simulazione di posa (mappa + 3D) si crea alla prima visita.
  const [tettoVisitato, setTettoVisitato] = useState(fase === "tetto");
  useEffect(() => {
    if (fase === "tetto") setTettoVisitato(true);
  }, [fase]);
  // Dati inseriti nella Sezione F (sollevati qui perché servono anche al
  // PDF "PPA" nella barra dei bottoni).
  const [ppaIn, setPpaIn] = useState({
    modo: 2, // 2 = anni → tariffa (configurazione ottimale); 1 = tariffa → anni
    costo: "",
    anticipo: "0",
    tariffa: "",
    durata: String(PPA_DEFAULTS.durataAnni),
    anni: String(PPA_DEFAULTS.anniRientro),
    gse: String(PPA_DEFAULTS.tariffaGse),
    assicurazione: "", // €/anno; vuoto = quella di listino
  });
  // true se il costo PPA è stato modificato a mano (altrimenti segue il costo interno di listino)
  const [ppaCostoManuale, setPpaCostoManuale] = useState(false);
  const [ppaPdfError, setPpaPdfError] = useState("");

  // "Stampa Analisi": prima si sceglie quali soluzioni inserire e il consulente.
  const [stampaAperta, setStampaAperta] = useState(false);
  const [stampaSel, setStampaSel] = useState({ acquisto: true, noleggio: true, ppa: true, business: false });
  const [consulenteId, setConsulenteId] = useState(CONSULENTE_PREDEFINITO);
  useEffect(() => {
    try {
      const salvato = window.localStorage.getItem("consulenteId");
      if (salvato && CONSULENTI.some((c) => c.id === salvato)) setConsulenteId(salvato);
    } catch {}
  }, []);
  useEffect(() => {
    try { window.localStorage.setItem("consulenteId", consulenteId); } catch {}
  }, [consulenteId]);
  const consulente = trovaConsulente(consulenteId);
  // Scelta del consulente prima dei PDF Noleggio / Acquisto / PPA: "pdf" | "pdf-acquisto" | "ppa" | null
  const [consulenteAzione, setConsulenteAzione] = useState(null);
  const TITOLI_CONSULENTE = { pdf: "PDF Noleggio", "pdf-acquisto": "PDF Acquisto", ppa: "PDF PPA" };
  function confermaConsulente() {
    const azione = consulenteAzione;
    flushSync(() => setConsulenteAzione(null));
    if (azione === "ppa") handleStampaPpa();
    else eseguiAzioneNoleggio(azione);
  }
  function richiediPpa() {
    if (!ppaPronto) { handleStampaPpa(); return; } // mostra l'avviso e porta alla fase PPA
    setConsulenteAzione("ppa");
  }

  // Esportazione "CSV Noleggio" / "PDF Noleggio" (stesso formato dati,
  // richiesto dal partner Alaska: vedi buildAlaskaCsv/buildAlaskaFieldMap).
  // Referente/cellulare/email si inseriscono nello step "Consumi e spesa"
  // (vedi props) insieme a potenza disponibile e fornitore, e si salvano
  // col progetto. Se sono già tutti compilati, CSV o PDF si generano
  // subito, senza mostrare alcun modale; altrimenti il modale si apre
  // precompilato con quello che già c'è, chiedendo solo quello che manca —
  // come prima dell'introduzione di questi campi nello step Consumi. Quel
  // che viene inserito nel modale si sincronizza anche in cima
  // (onAggiornaContatti), così un successivo "Salva progetto" lo persiste e
  // non verrà richiesto di nuovo (né qui né per Pipe). `alaskaAzione`
  // ricorda quale delle due operazioni completare alla conferma del modale.
  const [showAlaskaModal, setShowAlaskaModal] = useState(false);
  const [alaskaAzione, setAlaskaAzione] = useState("csv"); // "csv" | "pdf"
  const [alaskaForm, setAlaskaForm] = useState({ referente: "", cellulare: "", email: "" });
  const [alaskaError, setAlaskaError] = useState(""); // errore di validazione del modale
  const [pdfNoleggioLoading, setPdfNoleggioLoading] = useState(false);
  const [pdfAcquistoLoading, setPdfAcquistoLoading] = useState(false);
  const [noleggioError, setNoleggioError] = useState(""); // errore di generazione CSV/PDF (mostrato fuori dal modale, che a quel punto è già chiuso)

  function updateAlaskaField(key, value) {
    setAlaskaForm((prev) => ({ ...prev, [key]: value }));
  }

  // "Stampa preventivo" apre la finestra di stampa del browser sul documento
  // .print-report (vedi sotto): se l'utente sceglie "Salva come PDF", il
  // nome file proposto di default è il document.title corrente — per questo
  // lo si imposta qui al volo su "Analisi Energetica <azienda>" appena prima
  // di window.print(), e lo si ripristina subito dopo (sia via evento
  // "afterprint" — Chrome/Edge/Firefox — sia con un timeout di sicurezza,
  // perché "afterprint" non scatta in ogni browser quando si annulla la
  // stampa invece di completarla).
  function handleStampa() {
    setStampaAperta(true);
  }

  // Dopo la scelta nella finestra: chiude la finestra e apre la stampa del
  // browser con margine di pagina 0 (così Chrome non scrive indirizzo, data e
  // titolo ai bordi); i margini veri sono il padding di .pr-page.
  function confermaStampa() {
    flushSync(() => setStampaAperta(false));
    const titoloOriginale = document.title;
    document.title = pdfDownloadFilename("Analisi Energetica", company.ragioneSociale);
    document.body.dataset.print = "analisi";
    const stilePagina = document.createElement("style");
    stilePagina.textContent = "@page{ size:A4; margin:0; }";
    document.head.appendChild(stilePagina);
    const ripristina = () => {
      document.title = titoloOriginale;
      delete document.body.dataset.print;
      stilePagina.remove();
      window.removeEventListener("afterprint", ripristina);
    };
    window.addEventListener("afterprint", ripristina);
    window.setTimeout(ripristina, 60000); // rete di sicurezza, non il meccanismo principale
    window.print();
  }

  async function generaPdfNoleggio(data) {
    setNoleggioError("");
    setPdfNoleggioLoading(true);
    try {
      const r = await fetch("/api/pdf-noleggio", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fields: buildAlaskaFieldMap(data) }),
      });
      if (!r.ok) {
        const errData = await r.json().catch(() => ({}));
        throw new Error(errData.error || "Errore nella generazione del PDF Noleggio.");
      }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${pdfDownloadFilename("Proposta noleggio", data.company.ragioneSociale)}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setNoleggioError(err.message);
    } finally {
      setPdfNoleggioLoading(false);
    }
  }

  // "PDF Acquisto": stesso meccanismo del PDF Noleggio ma sul template della
  // proposta di acquisto diretto (/api/pdf-acquisto, mappatura in
  // buildAcquistoFieldMap), nome file "Proposta acquisto <azienda>".
  async function generaPdfAcquisto(data) {
    setNoleggioError("");
    setPdfAcquistoLoading(true);
    try {
      const r = await fetch("/api/pdf-acquisto", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fields: buildAcquistoFieldMap({ ...data, costoImpianto: costoAcquisto, payback: paybackAcquisto }) }),
      });
      if (!r.ok) {
        const errData = await r.json().catch(() => ({}));
        throw new Error(errData.error || "Errore nella generazione del PDF Acquisto.");
      }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${pdfDownloadFilename("Proposta acquisto", data.company.ragioneSociale)}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setNoleggioError(err.message);
    } finally {
      setPdfAcquistoLoading(false);
    }
  }

  // Esegue l'azione scelta ("csv" | "pdf" | "pdf-acquisto") sui dati completi.
  function eseguiAzioneConDati(azione, data) {
    if (azione === "pdf") generaPdfNoleggio(data);
    else if (azione === "pdf-acquisto") generaPdfAcquisto(data);
    else downloadAlaskaCsv(data);
  }

  function eseguiAzioneNoleggio(azione) {
    setNoleggioError("");
    const dati = {
      company, quote, econ, noleggio, numeroRateNoleggio, kwp, batteriaKwh,
      costoImpianto, produzioneAnnuaTotaleKwh, autoconsumoPct, pannelliStimati, consulente,
    };
    if (referente.trim() && cellulare.trim() && email.trim()) {
      const data = { ...dati, ask: { referente, cellulare, email, potenzaDisponibile, fornitore } };
      eseguiAzioneConDati(azione, data);
      return;
    }
    setAlaskaAzione(azione);
    setAlaskaForm({ referente, cellulare, email });
    setAlaskaError("");
    setShowAlaskaModal(true);
  }

  function confermaAlaska() {
    const { referente: r, cellulare: c, email: e } = alaskaForm;
    if (!r.trim() || !c.trim() || !e.trim()) {
      setAlaskaError(`Compila tutti i campi prima di generare il ${alaskaAzione === "csv" ? "CSV" : "PDF"}.`);
      return;
    }
    const data = {
      company, quote, econ, noleggio, numeroRateNoleggio, kwp, batteriaKwh,
      costoImpianto, produzioneAnnuaTotaleKwh, autoconsumoPct, pannelliStimati, consulente,
      ask: { ...alaskaForm, potenzaDisponibile, fornitore },
    };
    onAggiornaContatti?.(alaskaForm);
    setAlaskaError("");
    setShowAlaskaModal(false);
    eseguiAzioneConDati(alaskaAzione, data);
  }

  // Salvataggio su Supabase (tabella `progetti`). Il primo salvataggio di un
  // preventivo nuovo crea una riga (POST); da lì in poi "Salva progetto"
  // diventa "Aggiorna progetto" e aggiorna quella stessa riga (PUT) — così
  // se il cliente vuole un impianto diverso basta cambiare i campi proposti
  // qui sotto e riaggiornare, senza rifare da capo il percorso guidato e
  // senza accumulare una riga per ogni piccola modifica. Chi vuole comunque
  // tenere uno storico esplicito delle revisioni può usare "Salva come nuova
  // revisione", che crea sempre una nuova riga indipendente.
  // Simulazione posa pannelli (aree disegnate sul tetto + immagini per il PDF)
  const [posa, setPosa] = useState(initialPosa || null);
  const [savedProjectId, setSavedProjectId] = useState(progettoId || null);
  const [saveState, setSaveState] = useState({ status: "idle", message: "" });
  // La pagina ricorda l'id: rigenerando il preventivo "Aggiorna" non crea duplicati.
  useEffect(() => {
    if (savedProjectId) onProgettoSalvato(savedProjectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedProjectId]);

  function buildProjectPayload() {
    return {
      company, quote, monthly, bollettaMode, ocrMonthlyKwh, potenzaDisponibile, fornitore,
      referente, cellulare, email,
      impiantoProposto, accumuloProposto, costoImpiantoProposto, numeroRateNoleggio, roofImages, posa,
      acquisto: opzioniAcquisto,
      // Prezzi realmente usati (il listino è versionato): cambiare listino in futuro non altera questo preventivo.
      listinoSnapshot: venditaListino && ppaListino ? {
        versione: listino.versione,
        fallback: Boolean(listino.fallback),
        kwp,
        moduliBatteria: venditaListino.moduliBatteria,
        vendita: { listino: venditaListino.totale, applicato: venditaListino.applicato, scostamentoEur: venditaListino.scostamentoEur, fuoriListino: venditaListino.fuoriListino },
        ppa: { costoInterno: ppaListino.totale, assicurazioneAnnua: assicurazioneAnnuaPpa, costoApplicato: ppaR.costo, roiTotalePct: ppaR.roiTotalePct ?? null, irrAnnuo: ppa3G?.irrAnnuo ?? null, margineTotale: ppa3G?.margineTotale ?? null },
      } : null,
    };
  }

  async function salvaProgetto() {
    setSaveState({ status: "loading", message: "" });
    try {
      const isUpdate = Boolean(savedProjectId);
      const r = await fetch(isUpdate ? `/api/progetti/${savedProjectId}` : "/api/progetti", {
        method: isUpdate ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(buildProjectPayload()),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || "Errore nel salvataggio del progetto.");
      if (!isUpdate && data.id) setSavedProjectId(data.id);
      setSaveState({ status: "done", message: isUpdate ? "Progetto aggiornato." : "Progetto salvato." });
    } catch (err) {
      setSaveState({ status: "error", message: err.message });
    }
  }

  // "Salva come nuova revisione": crea sempre una riga nuova (POST), anche
  // se stiamo modificando un progetto già salvato — utile per tenere uno
  // storico esplicito quando serve, invece di sovrascrivere quello attuale.
  async function salvaComeNuovaRevisione() {
    setSaveState({ status: "loading", message: "" });
    try {
      const r = await fetch("/api/progetti", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(buildProjectPayload()),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || "Errore nel salvataggio del progetto.");
      setSavedProjectId(data.id);
      setSaveState({ status: "done", message: "Nuova revisione salvata." });
    } catch (err) {
      setSaveState({ status: "error", message: err.message });
    }
  }

  const kwp = Number(impiantoProposto) || 0;
  const batteriaKwh = Number(accumuloProposto) || 0;
  const costoImpianto = Number(costoImpiantoProposto) || 0;
  const hasBattery = batteriaKwh > 0;

  // Prezzi da listino per la taglia e l'accumulo proposti (null finché il listino non è caricato).
  const venditaListino = listino && kwp > 0 ? calcolaVendita(listino, { kwp, accumuloKwh: batteriaKwh, prezzoApplicato: costoImpianto > 0 ? costoImpianto : null }) : null;
  const ppaListino = listino && kwp > 0 ? costoInternoPpa(listino, { kwp, accumuloKwh: batteriaKwh }) : null;
  const assicurazioneAnnuaPpa = ppaIn.assicurazione !== "" ? Math.max(0, Number(String(ppaIn.assicurazione).replace(",", ".")) || 0) : (ppaListino?.assicurazioneAnnua ?? 0);
  useEffect(() => {
    if (!venditaListino || costoManuale) return;
    const v = String(venditaListino.totale);
    setCostoImpiantoProposto((p) => (p === v ? p : v));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [venditaListino?.totale, costoManuale]);

  // Produzione da PVGIS (mese per mese, scalata sui kWp proposti). I progetti
  // salvati prima dell'introduzione di PVGIS non hanno il dettaglio mensile:
  // per loro resta il vecchio profilo percentuale fisso.
  const pvgisMensile = Array.isArray(quote.input.produzioneMensileKwhPerKwp) && quote.input.produzioneMensileKwhPerKwp.length === 12
    ? quote.input.produzioneMensileKwhPerKwp
    : null;
  const monthlyProduction = pvgisMensile
    ? monthlyProductionFromPvgis(kwp, pvgisMensile)
    : monthlyProductionFromShares(kwp * (quote.input.produzioneAnnuaFvKwh || 0));
  const produzioneAnnuaTotaleKwh = monthlyProduction.reduce((s, v) => s + v, 0);

  const monthlyConsumo = monthlyConsumoFromQuote({ quoteInput: quote.input, monthly, ocrMonthlyKwh });
  const monthlyDiurno = monthlyConsumo.map((m) => m.diurno);
  const monthlyNotturno = monthlyConsumo.map((m) => m.notturno);
  // true quando la tabella mensile F1/F2/F3 (compilata a mano in modalità
  // manuale, o precompilata dall'OCR e confermata in modalità foto) contiene
  // dati reali: in quel caso è sempre la fonte del grafico sotto. Falso solo
  // per i progetti salvati prima dell'introduzione della tabella mensile
  // anche in modalità foto (vedi monthlyConsumoFromQuote).
  const hasMonthlyDettaglio = monthlyTotals(monthly).total > 0;

  // Autoconsumo: simulazione mese per mese (MIN tra produzione e consumo
  // diurno + quanto l'accumulo può spostare dal giorno alla notte), non più
  // una stima forfettaria — vedi lib/calc.js:simulaAutoconsumoMensile.
  const autoconsumoSim = simulaAutoconsumoMensile({
    monthlyProduzioneKwh: monthlyProduction,
    monthlyConsumoDiurnoKwh: monthlyDiurno,
    monthlyConsumoNotturnoKwh: monthlyNotturno,
    batteriaKwh,
  });
  const autoconsumoPct = Math.round(autoconsumoSim.autoconsumoPct * 1000) / 10; // percentuale, 1 decimale

  // Sezione F (PPA): energia F1 vendibile al cliente, calcolata MESE PER MESE:
  // per ogni mese = MIN(produzione dell'impianto, consumo F1 in bolletta).
  // Se il consumo F1 del mese supera la produzione si prende solo la
  // produzione; la somma dei 12 mesi è il totale venduto in F1. Il resto della
  // produzione è immissione GSE. Senza tabella mensile (progetti vecchi) il
  // totale F1 è distribuito con la stessa stagionalità del consumo.
  const f1Mensile = hasMonthlyDettaglio
    ? MESI.map((_, i) => Number(monthly[i]?.f1) || 0)
    : applyMonthlyShape(
        quote.input.f1Kwh || 0,
        Array.isArray(ocrMonthlyKwh) && ocrMonthlyKwh.length === 12 && ocrMonthlyKwh.every((v) => typeof v === "number" && v >= 0)
          ? ocrMonthlyKwh
          : CONSUMO_MONTHLY_SHAPE_FALLBACK
      );
  const ppaMensile = MESI_BREVI.map((mese, i) => {
    const produzione = Math.round(monthlyProduction[i] || 0);
    const f1 = Math.round(f1Mensile[i] || 0);
    const venduto = Math.min(produzione, f1);
    // Energia diurna in F2/F3 (a parte, NON nei calcoli principali): consumo
    // diurno del mese (stessa formula del bilancio diurno/notturno) meno la
    // fascia F1, al massimo pari alla produzione che resta dopo la vendita F1.
    const extraF23 = Math.max(0, Math.min(Math.round((monthlyDiurno[i] || 0) - f1), produzione - venduto));
    return { mese, produzione, f1, venduto, extraF23 };
  });
  const ppaF1BollettaKwh = ppaMensile.reduce((s, m) => s + m.f1, 0);
  const balance = { autoconsumata: autoconsumoSim.totaleAutoconsumo, immessa: autoconsumoSim.totaleImmissione };
  const econ = economics({
    spesaAnnua: quote.input.spesaAnnua,
    consumoAnnuoKwh: quote.input.consumoAnnuoKwh,
    energiaAutoconsumata: balance.autoconsumata,
    energiaImmessa: balance.immessa,
    tariffaGSE: quote.input.tariffaGSE,
    tariffaCER: quote.input.tariffaCER,
  });

  // Rientro con degrado dei pannelli, tariffe +4%, GSE +1%, CER e svalutazione (euro di oggi).
  const componentiBenefici = { risparmioBolletta: econ.risparmioBolletta, ricavoGSE: econ.ricavoGSE, ricavoCER: econ.ricavoCER };
  const payback = rientroProiettato(costoImpianto, componentiBenefici);
  // Acquisto con iperammortamento: prezzo + maggiorazione per i pannelli 3Sun (vale anche nel PDF Acquisto).
  const costoAcquisto = costoImpianto > 0 ? costoImpianto + maggiorazione3Sun(kwp, opzioniAcquisto.fiscale) : 0;
  const paybackAcquisto = costoAcquisto === costoImpianto ? payback : rientroProiettato(costoAcquisto, componentiBenefici);
  const serieB = serieBenefici(componentiBenefici);
  const noleggio = noleggioOperativo({
    costoImpianto,
    numeroRate: numeroRateNoleggio,
    beneficioTotaleAnnuo: econ.beneficioTotale,
  });
  const anniNoleggio = numeroRateNoleggio / 12;
  const prn = proiezioneNoleggio({
    componenti: componentiBenefici,
    costoAnnuoNoleggio: noleggio.costoAnnuoNoleggio,
    deduzioneAnnua: noleggio.deduzioneAnnua,
    speseIstruttoria: noleggio.speseIstruttoria,
    anniNoleggio,
  });
  // Bolletta residua stimata mese per mese: energia acquistata dalla rete ×
  // costo medio dell'energia; la somma dei mesi è il valore "Bolletta residua"
  // usato nel flusso di cassa (noleggio) qui sotto e nel PDF.
  const bollettaMensile = bollettaResiduaMensile(autoconsumoSim.mesi, econ.prezzoMedio);

  const ppaExtraF23Kwh = ppaMensile.reduce((s, m) => s + m.extraF23, 0);
  const ppaR = calcolaPpa({
    modo: ppaIn.modo,
    costo: ppaIn.costo,
    anticipo: ppaIn.anticipo,
    tariffa: ppaIn.tariffa,
    durata: ppaIn.durata,
    anniRientro: ppaIn.anni,
    tariffaGse: ppaIn.gse,
    f1Kwh: ppaMensile.reduce((s, m) => s + m.venduto, 0),
    immessoKwh: Math.max(0, produzioneAnnuaTotaleKwh - ppaMensile.reduce((s, m) => s + m.venduto, 0)),
    prezzoAttuale: econ.prezzoMedio,
    energiaF23Kwh: ppaExtraF23Kwh,
    spesaAnnuaNetta: econ.spesaAnnuaNetta,
    bollettaDopoPpaAnnua: bollettaMensile.totale, // bolletta residua con impianto di proprietà (stessa della sezione noleggio)
    assicurazioneAnnua: assicurazioneAnnuaPpa,
  });
  const ppaPronto = ppaR.costo > 0;
  // Margine e payback di 3G Trade con l'assicurazione come voce a parte.
  const ppa3G = ppaPronto ? analisiPpa3G(ppaR, { assicurazioneAnnua: assicurazioneAnnuaPpa }) : null;

  // "📄 PPA": stampa/salva in PDF il documento "Proposta PPA" (stesso
  // meccanismo di handleStampa, ma con body[data-print="ppa"] che mostra il
  // report PPA al posto dell'analisi energetica).
  function handleStampaPpa() {
    setPpaPdfError("");
    if (!ppaPronto) {
      onFase("ppa");
      setPpaPdfError("Inserisci il costo effettivo dell'impianto nella fase PPA prima di creare il PDF.");
      setTimeout(() => document.getElementById("f")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
      return;
    }
    const titoloOriginale = document.title;
    document.title = pdfPpaFilename(company.ragioneSociale, kwp, ppaR.durata);
    document.body.dataset.print = "ppa";
    // Margine di pagina 0 SOLO per questa stampa (così Chrome non scrive URL/data/titolo
    // nei margini); i margini veri sono il padding di .pr-page. Si usa un @page globale
    // temporaneo e non una pagina nominata: una pagina nominata fa inserire a Chrome
    // un salto pagina prima del report e la prima pagina esce vuota.
    const stilePagina = document.createElement("style");
    stilePagina.textContent = "@page{ size:A4; margin:0; }";
    document.head.appendChild(stilePagina);
    const ripristina = () => {
      document.title = titoloOriginale;
      delete document.body.dataset.print;
      stilePagina.remove();
      window.removeEventListener("afterprint", ripristina);
    };
    window.addEventListener("afterprint", ripristina);
    window.setTimeout(ripristina, 60000);
    window.print();
  }
  // Configurazione ottimale PPA: appena si inserisce il costo effettivo (o si preme
  // "⚡ Configurazione ottimale") si impostano tariffa (sconto 25% sul prezzo dell'energia,
  // forchetta 0,20–0,22) e anticipo minimo per avere margine ≥ 50% e rientro ≤ 3 anni.
  // Tutto resta poi modificabile a mano.
  function ppaAutoImposta(costoVal) {
    const c = Number(String(costoVal).replace(",", "."));
    if (!(c > 0)) {
      setPpaIn((p) => ({ ...p, costo: costoVal }));
      return;
    }
    const o = configurazioneOttimale({
      costo: c,
      durata: ppaIn.durata,
      f1Kwh: ppaR.f1Kwh,
      immessoKwh: ppaR.immessoKwh,
      prezzoAttuale: econ.prezzoMedio,
      spesaAnnuaNetta: econ.spesaAnnuaNetta,
      tariffaGse: ppaIn.gse,
      assicurazioneAnnua: assicurazioneAnnuaPpa,
    });
    setPpaIn((p) => ({ ...p, costo: costoVal, modo: 1, tariffa: o.tariffa.toFixed(3), anticipo: String(o.anticipo) }));
  }
  // Costo PPA digitato a mano: se coincide col costo interno di listino torna "automatico".
  function ppaCambiaCosto(v) {
    setPpaCostoManuale(!(ppaListino && Number(v) === ppaListino.totale));
    ppaAutoImposta(v);
  }
  function ppaRipristinaListino() {
    if (!ppaListino) return;
    setPpaCostoManuale(false);
    ppaAutoImposta(String(ppaListino.totale));
  }
  // Finché non lo si modifica a mano, il costo PPA è il costo interno di listino (impianto + batterie a 2.000 €/modulo).
  useEffect(() => {
    if (!ppaListino || ppaCostoManuale) return;
    if (String(ppaIn.costo) === String(ppaListino.totale)) return;
    ppaAutoImposta(String(ppaListino.totale));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ppaListino?.totale, ppaCostoManuale]);
  const flusso = flussoCassaNoleggio({
    spesaAnnuaNetta: econ.spesaAnnuaNetta,
    risparmioBolletta: econ.risparmioBolletta,
    bollettaResiduaAnnua: bollettaMensile.totale,
    ricavoGSE: econ.ricavoGSE,
    ricavoCER: econ.ricavoCER,
    deduzioneAnnua: noleggio.deduzioneAnnua,
    costoAnnuoNoleggio: noleggio.costoAnnuoNoleggio,
  });
  const co2 = co2Evitata({
    producibilitaAnnuaKwh: produzioneAnnuaTotaleKwh,
    carbonOffsetFactorKgPerMwh: quote.roof.carbonOffsetFactorKgPerMwh ?? 350,
  });
  const coperturaFabbisognoPct = quote.input.consumoAnnuoKwh
    ? Math.round((produzioneAnnuaTotaleKwh / quote.input.consumoAnnuoKwh) * 1000) / 10
    : 0;
  const pannelliStimati = Math.round((kwp * 1000) / DEFAULTS.panelWp);
  const centroPosa = useMemo(
    () => ({
      lat: Number(quote.input.pvgisLat ?? quote.input.lat),
      lng: Number(quote.input.pvgisLng ?? quote.input.lng),
    }),
    [quote.input.pvgisLat, quote.input.pvgisLng, quote.input.lat, quote.input.lng]
  );
  const areaUtileStimataM2 = Math.round(kwp * DEFAULTS.mqPerKwp);

  return (
    <div className="wrap">
    <div className="screen-only">
      {(quote.demo || company?.demo) && (
        <div className="demo-banner">
          DATI DI ESEMPIO — alcune sorgenti non sono configurate su questa istanza (vedi README)
        </div>
      )}

      {quote.roofDataUnavailable && (
        <div className="demo-banner">
          ⚠️ Google non dispone di un rilievo satellitare dettagliato per questo indirizzo: il dimensionamento qui sotto è basato solo sui consumi dichiarati (nessun vincolo di superficie tetto). Foto satellitare e superficie massima non disponibili — puoi comunque procedere e modificare a mano i campi proposti.
        </div>
      )}

      <div className="fase-toolbar">
        <div className="chips">
          <span className="chip"><small>Impianto</small><b>{kwp} kWp</b></span>
          <span className="chip"><small>Produzione</small><b>{(produzioneAnnuaTotaleKwh / 1000).toFixed(1)} MWh</b></span>
          <span className="chip"><small>Autoconsumo</small><b>{autoconsumoPct}%</b></span>
          <span className="chip"><small>Beneficio annuo</small><b>€ {econ.beneficioTotale.toLocaleString("it-IT")}</b></span>
          <span className="chip"><small>Rientro</small><b>{payback ?? "—"} anni</b></span>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={salvaProgetto}
          disabled={saveState.status === "loading"}
          title={savedProjectId ? "Aggiorna il progetto già salvato" : "Salva il progetto"}
        >
          {saveState.status === "loading" && <span className="spinner" />}
          💾 {savedProjectId ? "Aggiorna" : "Salva"}
        </button>
      </div>
      <div className="fase-messaggi" aria-live="polite">
        {saveState.status === "done" && <span className="save-feedback good">{saveState.message}</span>}
        {saveState.status === "error" && <span className="save-feedback error">{saveState.message}</span>}
        {noleggioError && <span className="save-feedback error">{noleggioError}</span>}
        {ppaPdfError && !ppaPronto && <span className="save-feedback error">{ppaPdfError}</span>}
      </div>

      <ConsulenteDialog
        titolo={consulenteAzione ? TITOLI_CONSULENTE[consulenteAzione] : null}
        onChiudi={() => setConsulenteAzione(null)}
        onConferma={confermaConsulente}
        consulenteId={consulenteId}
        setConsulenteId={setConsulenteId}
      />

      <StampaDialog
        aperta={stampaAperta}
        onChiudi={() => setStampaAperta(false)}
        onStampa={confermaStampa}
        selezione={stampaSel}
        setSelezione={setStampaSel}
        consulenteId={consulenteId}
        setConsulenteId={setConsulenteId}
        ppaPronto={ppaPronto}
      />

      {showAlaskaModal && (
        <div className="modal-overlay" onClick={() => setShowAlaskaModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>{alaskaAzione === "pdf" ? "PDF Noleggio" : alaskaAzione === "pdf-acquisto" ? "PDF Acquisto" : "CSV Noleggio"}</h3>
            <p className="modal-desc">
              Mancano ancora questi dati (li avevi lasciati vuoti nello step Consumi): servono per completare il {alaskaAzione === "csv" ? "CSV" : "PDF"}{alaskaAzione === "pdf-acquisto" ? "" : " nel formato richiesto dal noleggio operativo Alaska"}. Tutti gli altri campi vengono presi automaticamente dal preventivo di {company.ragioneSociale}. Quello che inserisci qui verrà ricordato: con "Salva progetto" non te lo richiederò più.
            </p>
            <div className="field">
              <label>Nome referente</label>
              <input type="text" value={alaskaForm.referente} onChange={(e) => updateAlaskaField("referente", e.target.value)} />
            </div>
            <div className="field">
              <label>Cellulare</label>
              <input type="text" value={alaskaForm.cellulare} onChange={(e) => updateAlaskaField("cellulare", e.target.value)} />
            </div>
            <div className="field">
              <label>Email</label>
              <input type="email" value={alaskaForm.email} onChange={(e) => updateAlaskaField("email", e.target.value)} />
            </div>
            {alaskaError && <div className="save-feedback error" style={{ marginBottom: 12 }}>{alaskaError}</div>}
            <div className="modal-actions">
              <button className="btn btn-ghost" onClick={() => setShowAlaskaModal(false)}>Annulla</button>
              <button className="btn btn-primary" onClick={confermaAlaska}>
                {alaskaAzione === "csv" ? "Genera CSV" : "Genera PDF"}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="fase" hidden={fase !== "riepilogo"}>
      <div className="header">
        <div className="company-card">
          <div className="company-main">
            <span className="eyebrow">Anagrafica azienda</span>
            <h1>{company.ragioneSociale}</h1>
            <div className="company-sub">
              {company.indirizzo}, {company.cap} {company.comune} ({company.provincia})
            </div>
            <dl className="meta-grid">
              <div className="meta-item"><dt>Partita IVA</dt><dd className="mono">{company.piva}</dd></div>
              <div className="meta-item"><dt>Coordinate sito</dt><dd className="mono">{company.lat.toFixed(4)}, {company.lng.toFixed(4)}</dd></div>
              <div className="meta-item"><dt>Spesa energetica annua (IVA inclusa)</dt><dd className="mono">€ {quote.input.spesaAnnua.toLocaleString("it-IT")}</dd></div>
              <div className="meta-item"><dt>Consumo annuo</dt><dd className="mono">{quote.input.consumoAnnuoKwh.toLocaleString("it-IT")} kWh</dd></div>
            </dl>
          </div>
          <div className="company-map">
            {roofImages ? (
              <img
                src={roofImages.satelliteImageUrl}
                alt="Foto aerea satellitare del sito"
                style={{ width: "100%", height: "100%", objectFit: "cover", position: "absolute", inset: 0 }}
              />
            ) : roofImagesLoading ? (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10, color: "var(--ink-soft)", fontSize: 12.5 }}>
                <span className="spinner" />
                Generazione foto satellitare…
              </div>
            ) : (
              <RoofSvg segments={seg} colors={segColors} />
            )}
            <span className="map-tag">📍 {quote.roof.imageryQuality || "N/D"} · {roofImages?.imageryDate || quote.roof.imageryDate || "n/d"}</span>
          </div>
        </div>

        <div className="kpi-strip">
          <Kpi label="Potenza impianto" value={kwp} unit="kWp" delta={`${pannelliStimati} pannelli stimati`} accent />
          <Kpi label="Produzione annua" value={(produzioneAnnuaTotaleKwh / 1000).toFixed(1)} unit="MWh" delta={`${coperturaFabbisognoPct}% del fabbisogno`} />
          <Kpi label="Autoconsumo" value={autoconsumoPct} unit="%" delta={hasBattery ? `con accumulo ${batteriaKwh} kWh` : "senza accumulo"} good />
          <Kpi label="Beneficio annuo" value={`€ ${econ.beneficioTotale.toLocaleString("it-IT")}`} delta="risparmio + GSE + CER" good />
          <Kpi label="Payback stimato" value={payback ?? "—"} unit="anni" delta={`su investimento € ${costoImpianto.toLocaleString("it-IT")}`} />
        </div>
      </div>

      <div className="card azioni">
        <h3>Documenti e azioni</h3>
        <div className="azioni-lista">
          <Azione tono="rosso" icona="🖨️" titolo="Stampa Analisi" testo="Analisi energetica completa in PDF" onClick={handleStampa} />
          <Azione tono="viola" icona="📄" titolo="PDF Noleggio" testo="Proposta di noleggio operativo" onClick={() => setConsulenteAzione("pdf")} attesa={pdfNoleggioLoading} />
          <Azione tono="blu" icona="📄" titolo="PDF Acquisto" testo="Proposta di acquisto diretto" onClick={() => setConsulenteAzione("pdf-acquisto")} attesa={pdfAcquistoLoading} />
          <Azione tono="teal" icona="📄" titolo="PDF PPA" testo="Vantaggi per il cliente e per noi" onClick={richiediPpa} />
          {String(company.piva || "").replace(/\D/g, "").length === 11 && (
            <Azione tono="ambra" icona="🏛️" titolo="Bandi" testo="Apre Bandi Fotovoltaico con la partita IVA del cliente" href={linkBandi(company.piva)} />
          )}
          <Azione tono="verde" icona="💾" titolo={savedProjectId ? "Aggiorna progetto" : "Salva progetto"} testo="Salva nell'archivio condiviso" onClick={salvaProgetto} attesa={saveState.status === "loading"} />
          <Azione tono="grigio" icona="🆕" titolo="Salva come nuova revisione" testo="Senza sovrascrivere il progetto attuale" onClick={salvaComeNuovaRevisione} attesa={saveState.status === "loading"} />
          <Azione tono="grigio" icona="✏️" titolo="Modifica i dati" testo="Torna ai dati del cliente" onClick={onModifica} />
        </div>
      </div>
      </div>

      <section className="block" id="a" hidden={fase !== "producibilita"}>
        <div className="grid-2">
          <div className="card">
            <h3>Produzione mensile stimata impianto</h3>
            <div className="card-note">{kwp} kWp proposti — {pvgisMensile ? "calcolo mensile PVGIS sul sito" : "ripartizione mensile da profilo tipico (valori salvati: PVGIS non era raggiungibile alla riapertura)"}</div>
            <BarChart data={monthlyProduction} />
          </div>
          <div className="card">
            <h3>Come viene calcolata</h3>
            <div className="card-note">Produzione annua = produzione specifica del sito (PVGIS) × impianto proposto</div>
            <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 14 }}>
              <StatMini v={`${quote.input.produzioneAnnuaFvKwh.toLocaleString("it-IT")} kWh/kWp`} l={pvgisMensile ? "Produzione specifica annua (PVGIS)" : "Produzione specifica annua (inserita)"} />
              {pvgisMensile && (
                <p className="hint" style={{ margin: 0 }}>
                  {quote.input.pvgisIpotesi?.manuale ? "Produzione annua inserita a mano; ripartizione mensile con profilo tipico. Ipotesi: esposizione" : "Ipotesi PVGIS: esposizione"} {quote.input.pvgisIpotesi?.orientamento || "Sud"}, inclinazione {quote.input.pvgisIpotesi?.inclinazioneGradi ?? 25}°, {String(quote.input.pvgisIpotesi?.tecnologia || "monocristallino 2025, su tetto").toLowerCase()} (Free standing), perdite di sistema {quote.input.pvgisIpotesi?.perditePct ?? 12}%{quote.input.pvgisIpotesi?.manuale ? ` (produzione annua ${quote.input.produzioneAnnuaFvKwh} kWh/kWp)` : `, media ${quote.input.pvgisIpotesi?.periodo || "2014-2024"}`}.
                </p>
              )}
              <StatMini v={`${kwp} kWp`} l="Impianto proposto" />
              <StatMini v={`${Math.round(produzioneAnnuaTotaleKwh).toLocaleString("it-IT")} kWh`} l="Produzione annua totale stimata" />
            </div>
          </div>
        </div>

        <div className="grid-2" style={{ marginTop: 20 }}>
          <div className="card">
            <h3>Foto satellitare del sito</h3>
            <div className="card-note">Foto satellitare del sito, generata automaticamente da Mapbox.</div>
            <div style={{ marginTop: 12 }}>
              {roofImages ? (
                <img src={roofImages.satelliteImageUrl} alt="Foto aerea satellitare del sito" style={{ width: "100%", borderRadius: 8, display: "block" }} />
              ) : roofImagesLoading ? (
                <p className="hint"><span className="spinner" style={{ marginRight: 8 }} />Generazione foto in corso…</p>
              ) : (
                <div className="card-note">
                  Non disponibile: {quote.demo
                    ? "questa istanza è in modalità demo (manca GOOGLE_SOLAR_API_KEY)."
                    : "in generazione o non riuscita — vedi eventuale messaggio sotto."}
                </div>
              )}
              {roofImagesError && <div className="error-box" style={{ marginTop: 10 }}>{roofImagesError}</div>}
            </div>
          </div>
          <div className="card">
            <h3>Superficie disponibile per i pannelli</h3>
            <div className="card-note">Rilievo del tetto (Google Solar API) e ingombro stimato dell'impianto proposto</div>
            <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 14 }}>
              <StatMini
                v={quote.roof.maxArrayAreaMeters2 ? `${Math.round(quote.roof.maxArrayAreaMeters2).toLocaleString("it-IT")} m²` : "n/d"}
                l="Superficie utile rilevata sul tetto"
              />
              <StatMini
                v={quote.roof.maxArrayPanelsCount ? `${quote.roof.maxArrayPanelsCount}` : "n/d"}
                l="Pannelli massimi installabili (stima Google)"
              />
              <StatMini v={`${pannelliStimati}`} l="Pannelli dell'impianto proposto" />
              <StatMini v={`${areaUtileStimataM2.toLocaleString("it-IT")} m²`} l="Superficie stimata occupata dall'impianto proposto" />
              {quote.roof.maxArrayAreaMeters2 ? (
                <StatMini
                  v={`${Math.min(100, Math.round((areaUtileStimataM2 / quote.roof.maxArrayAreaMeters2) * 100))}%`}
                  l="Copertura della superficie utile disponibile"
                />
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <section className="block" id="b" hidden={fase !== "dimensionamento"}>

        <div className="card">
          <h3>Riepilogo consumi</h3>
          <div className="card-note">Consumi annui per fascia oraria e diurno/notturno, calcolati dai dati inseriti nello step Consumi — e dimensionamento consigliato di conseguenza</div>
          <div className="grid-3" style={{ marginTop: 4 }}>
            <StatMini v={`${quote.input.f1Kwh.toLocaleString("it-IT")} kWh`} l={`Totale F1 — punta (${quote.input.f1Pct}%)`} />
            <StatMini v={`${quote.input.f2Kwh.toLocaleString("it-IT")} kWh`} l={`Totale F2 — intermedia (${quote.input.f2Pct}%)`} />
            <StatMini v={`${quote.input.f3Kwh.toLocaleString("it-IT")} kWh`} l={`Totale F3 — fuori punta (${quote.input.f3Pct}%)`} />
            <StatMini v={`${quote.input.consumoAnnuoKwh.toLocaleString("it-IT")} kWh`} l="Consumo totale" />
            <StatMini v={`${quote.input.giorniLavorativi} giorni/sett.`} l="Giorni lavorativi dichiarati" />
            <StatMini v={`${quote.input.consumoDiurnoKwh.toLocaleString("it-IT")} kWh`} l="Consumo diurno" />
            <StatMini v={`${quote.input.consumoNotturnoKwh.toLocaleString("it-IT")} kWh`} l="Consumo notturno" />
            <StatMini v={`${quote.sizing.kwpSuggerito} kWp`} l="Potenza impianto consigliata (consumo totale ÷ produzione annua FV)" />
            <StatMini v={`${quote.sizing.accumuloSuggeritoKwh} kWh`} l="Potenza accumulo consigliata (consumo notturno ÷ 360)" />
          </div>

          <div className="card-note" style={{ marginTop: 20 }}>Andamento mensile dei consumi (diurno/notturno), con la tabella dei valori corrispondenti</div>
          <div style={{ display: "flex", gap: 24, marginTop: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
            <div style={{ flex: "1 1 360px", minWidth: 280 }}>
              <ConsumptionChart diurno={monthlyDiurno} notturno={monthlyNotturno} />
            </div>
            <div style={{ flex: "1 1 280px", minWidth: 240 }}>
              <table style={{ fontSize: 12.5 }}>
                <thead>
                  <tr>
                    <th>Mese</th>
                    <th className="num">Diurno</th>
                    <th className="num">Notturno</th>
                    <th className="num">Totale</th>
                  </tr>
                </thead>
                <tbody>
                  {MESI_BREVI.map((m, i) => (
                    <tr key={m}>
                      <td>{m}</td>
                      <td className="num mono">{Math.round(monthlyDiurno[i]).toLocaleString("it-IT")}</td>
                      <td className="num mono">{Math.round(monthlyNotturno[i]).toLocaleString("it-IT")}</td>
                      <td className="num mono">{Math.round(monthlyDiurno[i] + monthlyNotturno[i]).toLocaleString("it-IT")}</td>
                    </tr>
                  ))}
                  <tr style={{ fontWeight: 700 }}>
                    <td>Totale</td>
                    <td className="num mono">{Math.round(monthlyDiurno.reduce((s, v) => s + v, 0)).toLocaleString("it-IT")}</td>
                    <td className="num mono">{Math.round(monthlyNotturno.reduce((s, v) => s + v, 0)).toLocaleString("it-IT")}</td>
                    <td className="num mono">{Math.round(monthlyDiurno.reduce((s, v) => s + v, 0) + monthlyNotturno.reduce((s, v) => s + v, 0)).toLocaleString("it-IT")}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="card" style={{ marginTop: 16 }}>
          <h3>Impianto proposto</h3>
          <div className="card-note">Valori modificabili — da questi dipendono produzione, autoconsumo, benefici e payback qui sotto</div>
          <div className="grid-3" style={{ marginTop: 4 }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Potenza impianto proposta (kWp)</label>
              <input type="number" min="0" step="0.1" value={impiantoProposto} onChange={(e) => setImpiantoProposto(e.target.value)} />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Potenza accumulo proposta (kWh)</label>
              <input type="number" min="0" step="1" value={accumuloProposto} onChange={(e) => setAccumuloProposto(e.target.value)} />
              {!hasBattery && <p className="hint">Nessun accumulo previsto con il valore attuale.</p>}
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Costo impianto proposto (€)</label>
              <input type="number" min="0" step="100" value={costoImpiantoProposto} onChange={(e) => cambiaCostoImpianto(e.target.value)} />
              {venditaListino ? (
                <p className="hint">
                  Listino 3G Trade {listino.versione}{listino.fallback ? " (copia integrata: listino non letto dal database)" : ""}: € {venditaListino.totale.toLocaleString("it-IT")}
                  {" "}(impianto € {venditaListino.impianto.toLocaleString("it-IT")}
                  {venditaListino.moduliBatteria > 0 ? ` + ${venditaListino.moduliBatteria} moduli batteria € ${venditaListino.batterie.toLocaleString("it-IT")}` : ""})
                  {venditaListino.fuoriListino ? " — potenza fuori listino (20–100 kWp): prezzo estrapolato, da verificare" : ""}.
                  {costoManuale && venditaListino.scostamentoEur !== 0 ? (
                    <>
                      {" "}Prezzo modificato: {venditaListino.scostamentoEur > 0 ? "+" : "−"}€ {Math.abs(venditaListino.scostamentoEur).toLocaleString("it-IT")} ({venditaListino.scostamentoPct > 0 ? "+" : "−"}{Math.abs(venditaListino.scostamentoPct).toLocaleString("it-IT")}%) rispetto al listino.{" "}
                      <button type="button" className="link-btn" onClick={() => setCostoManuale(false)}>Ripristina listino</button>
                    </>
                  ) : null}
                </p>
              ) : (
                <p className="hint">Stima di riferimento: € {quote.sizing.investimentoSuggerito.toLocaleString("it-IT")} — modificalo con il prezzo reale del preventivo.</p>
              )}
            </div>
          </div>
          <div className="suggested-box" style={{ marginTop: 16 }}>
            <div className="v">{autoconsumoPct}%</div>
            <div className="l">Percentuale di autoconsumo ottenuta (simulazione mensile: produzione vs. consumo diurno + accumulo)</div>
          </div>
        </div>

        <div className="card" style={{ marginTop: 16 }}>
          <h3>Dati tecnici dell&apos;impianto proposto</h3>
          <div className="card-note">Stime basate su moduli standard e superficie utile media per kWp installato</div>
          <div className="grid-3" style={{ marginTop: 4 }}>
            <StatMini v={`≈ ${pannelliStimati}`} l="Pannelli da installare (moduli da 505 Wp)" />
            <StatMini v={`≈ ${areaUtileStimataM2} m²`} l="Superficie utile richiesta (≈4,1 m²/kWp)" />
            <StatMini v={`${coperturaFabbisognoPct}%`} l="Copertura del fabbisogno" />
          </div>
          <div className="econ-track" style={{ marginTop: 10 }}>
            <div className="econ-fill" style={{ width: `${Math.min(100, coperturaFabbisognoPct)}%`, background: "var(--c-f1)" }} />
          </div>
        </div>

      </section>

      <section className="block" id="posa" hidden={fase !== "tetto"}>
        <div className="card">
          <h3>Simulazione posa pannelli sul tetto</h3>
          <div className="card-note">
            Scegli il modulo (di default Trina Vertex S+ da 505 Wp, 1961 × 1134 mm; potenza e misure modificabili), posiziona i moduli a blocchi con gli strumenti a destra della mappa: raggiunta la taglia dell&apos;impianto non se ne aggiungono altri. Poi genera la vista 3D da inserire nel PDF. Simulazione indicativa, da verificare in sopralluogo.
          </div>
          {!tettoVisitato ? null : Number.isFinite(centroPosa.lat) && Number.isFinite(centroPosa.lng) ? (
            <RoofPlanner
              centro={centroPosa}
              perditePct={quote.input.pvgisIpotesi?.perditePct}
              pannelliRichiesti={pannelliStimati}
              kwpRichiesti={kwp}
              inclinazioneForm={quote.input.inclinazioneGradi}
              orientamentoForm={quote.input.orientamentoGradi}
              posa={posa}
              onPosaChange={setPosa}
              onAdeguaKwp={(k) => setImpiantoProposto(String(k))}
            />
          ) : (
            <p className="hint">Coordinate del sito non disponibili.</p>
          )}
        </div>
      </section>

      <section className="block" id="c" hidden={fase !== "vantaggi"}>
        <div className="grid-2">
          <div className="card">
            <h3>Autoconsumo vs. immesso in rete</h3>
            <div className="card-note">{(produzioneAnnuaTotaleKwh / 1000).toFixed(1)} MWh prodotti/anno</div>
            <div className="donut-row">
              <Donut
                values={[autoconsumoPct, 100 - autoconsumoPct]}
                colors={["var(--c-good)", "var(--c-grid)"]}
                centerLabel={`${autoconsumoPct}%`}
                centerSub="autoconsumo"
              />
              <div className="legend">
                <LegendItem color="var(--c-good)" label="Autoconsumato" value={`${balance.autoconsumata.toLocaleString("it-IT")} kWh`} />
                <LegendItem color="var(--c-grid)" label="Immesso in rete" value={`${balance.immessa.toLocaleString("it-IT")} kWh`} />
              </div>
            </div>
          </div>
          <div className="card">
            <h3>Composizione del beneficio annuo</h3>
            <div className="card-note">
              Tutti i valori IVA esclusa — costo energia: € {econ.prezzoMedio.toFixed(3)}/kWh (da spesa annua € {econ.spesaAnnuaNetta.toLocaleString("it-IT")} netta) · Vendita energia (GSE): {quote.input.tariffaGSE} €/kWh · CER: {quote.input.tariffaCER} €/kWh
            </div>
            <EconRow label="Risparmio bolletta" value={econ.risparmioBolletta} max={econ.risparmioBolletta} color="var(--c-good)" />
            <EconRow label="Ricavo GSE (vendita)" value={econ.ricavoGSE} max={econ.risparmioBolletta} color="var(--c-f2)" />
            <EconRow label="Ricavo CER" value={econ.ricavoCER} max={econ.risparmioBolletta} color="var(--c-f3)" />
            <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 13.5, fontWeight: 600 }}>Beneficio totale annuo (IVA esclusa)</span>
              <span className="mono" style={{ fontSize: 20, fontWeight: 700, color: "var(--c-good)" }}>€ {econ.beneficioTotale.toLocaleString("it-IT")}</span>
            </div>
          </div>
        </div>

        <div className="grid-3" style={{ marginTop: 16 }}>
          <div className="card"><StatMini v={`€ ${costoImpianto.toLocaleString("it-IT")}`} l="Costo impianto proposto (impianto + accumulo)" /></div>
          <div className="card">
            <StatMini v={`${payback ?? "—"} anni`} l="Tempo di rientro (con tariffe in aumento, degrado e svalutazione)" />
            {payback && payback < 8 && <span className="pill good" style={{ marginTop: 8 }}>payback sotto gli 8 anni</span>}
          </div>
          <div className="card"><StatMini v={`${co2} t`} l="CO₂ evitata stimata / anno" /></div>
        </div>

        <div className="card" style={{ marginTop: 16 }}>
          <h3>Benefici nel tempo</h3>
          <div className="card-note">
            Totale dei benefici energetici (risparmio + GSE + CER), in euro di oggi. {descrizioneIpotesi()}
          </div>
          <div className="grid-4">
            {[1, 5, 10, 25].map((a) => (
              <div className="card" key={a}>
                <StatMini
                  v={`€ ${Math.round(totaleReale(serieB, a)).toLocaleString("it-IT")}`}
                  l={a === 1 ? "Primo anno" : `Primi ${a} anni`}
                />
              </div>
            ))}
          </div>
          <div className="hint" style={{ marginTop: 8 }}>
            Il beneficio del primo anno è € {Math.round(serieB[0].nominale).toLocaleString("it-IT")}; all&apos;anno 10 diventa € {Math.round(serieB[9].nominale).toLocaleString("it-IT")} e all&apos;anno 25 € {Math.round(serieB[24].nominale).toLocaleString("it-IT")} (euro di quell&apos;anno): le tariffe crescono più di quanto i pannelli si degradano; GSE e CER finiscono dopo 20 anni.
          </div>
        </div>

        <div className="card" style={{ marginTop: 16 }}>
          <h3>Consumi (diurno/notturno) e produzione impianto — mese per mese</h3>
          <div className="card-note">
            {hasMonthlyDettaglio
              ? "Consumi dalla tabella mensile F1/F2/F3 inserita nello step Consumi (compilata a mano, oppure precompilata dai dati della bolletta e confermata — stessi totali della card “Riepilogo consumi” nella fase Dimensionamento); produzione mensile calcolata con PVGIS e riscalata sull'impianto proposto."
              : ocrMonthlyKwh
              ? "Andamento mensile letto dalla bolletta caricata, riproporzionato sul consumo annuo confermato nel preventivo (card “Riepilogo consumi” nella fase Dimensionamento); produzione mensile calcolata con PVGIS e riscalata sull'impianto proposto."
              : "Consumo diurno/notturno annuo confermato nel preventivo (card “Riepilogo consumi” nella fase Dimensionamento), distribuito sui 12 mesi secondo una stagionalità tipica — nessun andamento mensile disponibile dalla bolletta; produzione mensile calcolata con PVGIS e riscalata sull'impianto proposto."}
          </div>
          <ComboChart diurno={monthlyDiurno} notturno={monthlyNotturno} produzione={monthlyProduction} />

          <h4 style={{ margin: "18px 0 4px" }}>Bilancio energetico mensile — autoconsumo e immissione in rete</h4>
          <div className="card-note">
            Per ogni mese: autoconsumo = produzione utilizzata dall&apos;azienda (subito di giorno, più la quota di surplus spostata di notte dall&apos;accumulo, mai oltre il consumo notturno del mese); immissione = produzione − autoconsumo, venduta in rete (GSE/CER); prelievo da rete = consumo del mese non coperto dall&apos;autoconsumo; bolletta residua = prelievo × costo medio dell&apos;energia (€ {econ.prezzoMedio.toFixed(3)}/kWh, IVA esclusa) — la somma dei mesi è la “Bolletta residua” usata nel flusso di cassa del noleggio.
          </div>
          <div className="mensile-table-wrap">
            <table className="mensile-table" style={{ minWidth: 820 }}>
              <thead>
                <tr>
                  <th>Mese</th>
                  <th style={{ textAlign: "right" }}>Diurno (kWh)</th>
                  <th style={{ textAlign: "right" }}>Notturno (kWh)</th>
                  <th style={{ textAlign: "right" }}>Produzione (kWh)</th>
                  <th style={{ textAlign: "right" }}>Autoconsumo (kWh)</th>
                  <th style={{ textAlign: "right" }}>Immissione (kWh)</th>
                  <th style={{ textAlign: "right" }}>Prelievo da rete (kWh)</th>
                  <th style={{ textAlign: "right" }}>% autoconsumo</th>
                  <th style={{ textAlign: "right" }}>Bolletta residua (€)</th>
                </tr>
              </thead>
              <tbody>
                {autoconsumoSim.mesi.map((m, i) => (
                  <tr key={i}>
                    <td>{MESI_BREVI[i]}</td>
                    <td className="mono" style={{ textAlign: "right" }}>{monthlyDiurno[i].toLocaleString("it-IT")}</td>
                    <td className="mono" style={{ textAlign: "right" }}>{monthlyNotturno[i].toLocaleString("it-IT")}</td>
                    <td className="mono" style={{ textAlign: "right" }}>{m.produzione.toLocaleString("it-IT")}</td>
                    <td className="mono" style={{ textAlign: "right" }}>{m.autoconsumo.toLocaleString("it-IT")}</td>
                    <td className="mono" style={{ textAlign: "right" }}>{m.immissione.toLocaleString("it-IT")}</td>
                    <td className="mono" style={{ textAlign: "right" }}>{(m.prelievo ?? 0).toLocaleString("it-IT")}</td>
                    <td className="mono" style={{ textAlign: "right" }}>{fmtNumIt(m.autoconsumoPct * 100, 1)}%</td>
                    <td className="mono" style={{ textAlign: "right" }}>{bollettaMensile.mesi[i].toLocaleString("it-IT")}</td>
                  </tr>
                ))}
                <tr style={{ fontWeight: 700, borderTop: "2px solid var(--border-strong)" }}>
                  <td>Totale</td>
                  <td className="mono" style={{ textAlign: "right" }}>{monthlyDiurno.reduce((t, v) => t + v, 0).toLocaleString("it-IT")}</td>
                  <td className="mono" style={{ textAlign: "right" }}>{monthlyNotturno.reduce((t, v) => t + v, 0).toLocaleString("it-IT")}</td>
                  <td className="mono" style={{ textAlign: "right" }}>{autoconsumoSim.totaleProduzione.toLocaleString("it-IT")}</td>
                  <td className="mono" style={{ textAlign: "right" }}>{autoconsumoSim.totaleAutoconsumo.toLocaleString("it-IT")}</td>
                  <td className="mono" style={{ textAlign: "right" }}>{autoconsumoSim.totaleImmissione.toLocaleString("it-IT")}</td>
                  <td className="mono" style={{ textAlign: "right" }}>{autoconsumoSim.totalePrelievo.toLocaleString("it-IT")}</td>
                  <td className="mono" style={{ textAlign: "right" }}>{fmtNumIt(autoconsumoPct, 1)}%</td>
                  <td className="mono" style={{ textAlign: "right" }}>{bollettaMensile.totale.toLocaleString("it-IT")}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <AcquistoSection
        hidden={fase !== "acquisto"}
        costo={costoImpiantoProposto}
        onCosto={cambiaCostoImpianto}
        costoStimato={venditaListino ? venditaListino.totale : quote.sizing.investimentoSuggerito}
        costoAccumuloStimato={batteriaKwh * DEFAULTS.costoKwhBatteria}
        kwp={kwp}
        batteriaKwh={batteriaKwh}
        produzioneKwh={produzioneAnnuaTotaleKwh}
        consumoKwh={quote.input.consumoAnnuoKwh}
        econ={econ}
        opzioni={opzioniAcquisto}
        setOpzioni={setOpzioniAcquisto}
        onPdf={() => eseguiAzioneNoleggio("pdf-acquisto")}
        pdfLoading={pdfAcquistoLoading}
      >
        <CashFlowTable
          title="Oggi, senza impianto (un anno)"
          rows={[{ label: "Bolletta", uscita: flusso.senzaImpianto.uscita }]}
          saldo={flusso.senzaImpianto.saldo}
          delta={flusso.senzaImpianto.delta}
        />
        <CashFlowTable
          title="Con impianto di proprietà (un anno)"
          rows={[
            { label: "Ricavo GSE", entrata: flusso.dopoNoleggio.ricavoGSE },
            { label: "Ricavo CER", entrata: flusso.dopoNoleggio.ricavoCER },
            { label: "Bolletta residua", uscita: flusso.dopoNoleggio.bollettaResidua },
          ]}
          saldo={flusso.dopoNoleggio.saldo}
          delta={flusso.dopoNoleggio.delta}
        />
      </AcquistoSection>

      <section className="block block--noleggio" id="d" hidden={fase !== "noleggio"}>
        <div className="block-desc">
          Alternativa all&apos;acquisto diretto: l&apos;impianto viene noleggiato invece che acquistato. La rata dipende dal numero di rate scelto e dal costo impianto proposto nella fase Dimensionamento.
        </div>

        <div className="card">
          <h3>Numero rate</h3>
          <div className="card-note">Determina il tasso applicato al costo impianto (€ {costoImpianto.toLocaleString("it-IT")}, dalla fase Dimensionamento)</div>
          <div className="rate-tabs">
            {RATE_NOLEGGIO_OPTIONS.map((n) => (
              <button
                key={n}
                type="button"
                className={`rate-tab ${numeroRateNoleggio === n ? "active" : ""}`}
                onClick={() => setNumeroRateNoleggio(n)}
              >
                {n} rate
              </button>
            ))}
          </div>
        </div>

        <div className="grid-3" style={{ marginTop: 16 }}>
          <div className="noleggio-box">
            <div className="v">€ {noleggio.rataMensile.toLocaleString("it-IT")}</div>
            <div className="l">Rata noleggio mensile ({numeroRateNoleggio} rate)</div>
          </div>
          <div className="noleggio-box">
            <div className="v">€ {noleggio.costoAnnuoNoleggio.toLocaleString("it-IT")}</div>
            <div className="l">Costo annuo noleggio (12 rate)</div>
          </div>
          <div className="noleggio-box">
            <div className="v">€ {noleggio.deduzioneAnnua.toLocaleString("it-IT")}</div>
            <div className="l">Totale deduzione annua con noleggio (27,9%)</div>
          </div>
        </div>

        <div className="noleggio-box lg" style={{ marginTop: 16, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <span style={{ fontSize: 14, fontWeight: 600 }}>Totale beneficio annuo con noleggio</span>
          <span className="v">€ {noleggio.beneficioTotaleConNoleggio.toLocaleString("it-IT")}</span>
        </div>
        <div className="hint" style={{ marginTop: 8 }}>
          Beneficio impianto (€ {econ.beneficioTotale.toLocaleString("it-IT")}, dalla fase Vantaggi economici) + deduzione annua da noleggio (€ {noleggio.deduzioneAnnua.toLocaleString("it-IT")}).
        </div>
        {noleggio.fascia && (
          <div className="hint" style={{ marginTop: 6 }}>
            Tasso mensile applicato: {noleggio.tassoPct.toLocaleString("it-IT", { minimumFractionDigits: 3 })}% del costo impianto (fascia € {noleggio.fascia.da.toLocaleString("it-IT")} – {noleggio.fascia.a.toLocaleString("it-IT")}, {numeroRateNoleggio} rate, valore di riscatto {NOLEGGIO_OPERATIVO_VR_PCT}%).{" "}
            {noleggio.speseIstruttoria > 0
              ? `Spese di istruttoria una tantum: € ${noleggio.speseIstruttoria.toLocaleString("it-IT")} (incluse nella proiezione al primo anno).`
              : "Spese di istruttoria: nessuna per questa fascia."}
            {noleggio.fuoriTabella && " Attenzione: l'importo è fuori dalla tabella commerciale (1.500 – 500.000 €): verifica tasso e condizioni con il partner."}
          </div>
        )}

        <div className="card" style={{ marginTop: 16 }}>
          <h3>Proiezione a 25 anni</h3>
          <div className="card-note">
            Benefici che crescono, rata fissa per {numeroRateNoleggio / 12} anni; saldo cumulato in euro di oggi. {descrizioneIpotesi()}
          </div>
          <div className="grid-3">
            <div className="acq-box">
              <div className="v">{prn.saldoAlTermine != null ? `${prn.saldoAlTermine < 0 ? "- " : "+ "}€ ${Math.abs(Math.round(prn.saldoAlTermine)).toLocaleString("it-IT")}` : "—"}</div>
              <div className="l">Saldo alla fine del noleggio</div>
            </div>
            <div className="acq-box good">
              <div className="v">€ {Math.round(prn.saldoFinale).toLocaleString("it-IT")}</div>
              <div className="l">Guadagno netto a 25 anni</div>
            </div>
            <div className="acq-box">
              <div className="v">€ {Math.round(prn.saldoFinaleNominale).toLocaleString("it-IT")}</div>
              <div className="l">Stesso saldo in euro di quegli anni</div>
            </div>
          </div>
          <div className="acq-tabella">
            <table className="acq-table">
              <thead>
                <tr><th>Anno</th><th>Benefici energetici</th><th>Deduzione</th><th>Rata</th><th>Saldo cumulato</th></tr>
              </thead>
              <tbody>
                {prn.righe.filter((r) => [1, 2, 3, 5, 7, 10, 15, 20, 25].includes(r.anno) || r.anno === numeroRateNoleggio / 12).map((r) => (
                  <tr key={r.anno}>
                    <td>{r.anno}</td>
                    <td>€ {Math.round(r.benefici).toLocaleString("it-IT")}</td>
                    <td>{r.deduzione ? `€ ${Math.round(r.deduzione).toLocaleString("it-IT")}` : "—"}</td>
                    <td>{r.rata ? `- € ${Math.round(r.rata + (r.istruttoria || 0)).toLocaleString("it-IT")}` : "—"}</td>
                    <td className={r.cumulato < 0 ? "neg" : "pos"}>{r.cumulato < 0 ? "- " : "+ "}€ {Math.abs(Math.round(r.cumulato)).toLocaleString("it-IT")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="cashflow-wrap">
          <CashFlowTable
            title="Riepilogo — spesa attuale (bolletta), senza impianto"
            rows={[{ label: "Bolletta", uscita: flusso.senzaImpianto.uscita }]}
            saldo={flusso.senzaImpianto.saldo}
            delta={flusso.senzaImpianto.delta}
          />
          <CashFlowTable
            title={`Flusso di cassa durante il noleggio (${numeroRateNoleggio} rate)`}
            rows={[
              { label: "Ricavo GSE", entrata: flusso.duranteNoleggio.ricavoGSE },
              { label: "Ricavo CER", entrata: flusso.duranteNoleggio.ricavoCER },
              { label: "Deduzione fiscale noleggio", entrata: flusso.duranteNoleggio.deduzioneAnnua },
              { label: "Bolletta residua", uscita: flusso.duranteNoleggio.bollettaResidua },
              { label: "Rata noleggio (annua)", uscita: flusso.duranteNoleggio.costoAnnuoNoleggio },
            ]}
            saldo={flusso.duranteNoleggio.saldo}
            delta={flusso.duranteNoleggio.delta}
          />
          <CashFlowTable
            title="Flusso di cassa dopo il noleggio"
            rows={[
              { label: "Ricavo GSE", entrata: flusso.dopoNoleggio.ricavoGSE },
              { label: "Ricavo CER", entrata: flusso.dopoNoleggio.ricavoCER },
              { label: "Bolletta residua", uscita: flusso.dopoNoleggio.bollettaResidua },
            ]}
            saldo={flusso.dopoNoleggio.saldo}
            delta={flusso.dopoNoleggio.delta}
          />
        </div>
        <div className="hint" style={{ marginTop: 8 }}>
          Il &quot;Delta cash flow&quot; indica il guadagno (in verde) o la perdita (in rosso) annuo rispetto a non installare l&apos;impianto e continuare a pagare la bolletta attuale per intero.
        </div>
      </section>

      <section className="block" id="e" hidden={fase !== "riepilogo"}>
        <h2 className="sub-title">Dati di partenza</h2>
        <div className="grid-2">
          <div className="card">
            <h3>Ripartizione consumi per fascia oraria</h3>
            <div className="card-note">Da lettura automatica o inserimento manuale</div>
            <div className="donut-row">
              <Donut
                values={[quote.input.f1Pct, quote.input.f2Pct, quote.input.f3Pct]}
                colors={["var(--c-f1)", "var(--c-f2)", "var(--c-f3)"]}
                centerLabel={`${(quote.input.consumoAnnuoKwh / 1000).toFixed(0)}`}
                centerSub="MWh/anno"
              />
              <div className="legend">
                <LegendItem color="var(--c-f1)" label="F1 — punta" value={`${quote.input.f1Pct}%`} />
                <LegendItem color="var(--c-f2)" label="F2 — intermedia" value={`${quote.input.f2Pct}%`} />
                <LegendItem color="var(--c-f3)" label="F3 — fuori punta" value={`${quote.input.f3Pct}%`} />
              </div>
            </div>
          </div>
          <div className="card">
            <h3>Spesa e prezzo medio</h3>
            <div className="card-note">Base per il calcolo del risparmio in bolletta</div>
            <div className="grid-3" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <StatMini v={`€ ${quote.input.spesaAnnua.toLocaleString("it-IT")}`} l="Spesa annua attuale" />
              <StatMini v={`${quote.input.consumoAnnuoKwh.toLocaleString("it-IT")}`} l="kWh consumati/anno" />
              <StatMini v={`€ ${econ.prezzoMedio.toFixed(3)}`} l="Prezzo medio / kWh" />
              <StatMini v={`${quote.input.f2Pct + quote.input.f3Pct}%`} l="Quota F2+F3" />
            </div>
          </div>
        </div>
      </section>

      {ppaOpen && (
        <PpaSection
          inp={ppaIn}
          setInp={setPpaIn}
          r={ppaR}
          produzioneKwh={produzioneAnnuaTotaleKwh}
          f1BollettaKwh={ppaF1BollettaKwh}
          mensile={ppaMensile}
          prezzoMedio={econ.prezzoMedio}
          costoListino={costoImpianto}
          onAuto={ppaCambiaCosto}
          listinoPpa={{
            info: ppaListino,
            versione: listino?.versione,
            fallback: Boolean(listino?.fallback),
            costoManuale: ppaCostoManuale,
            assicurazioneAnnua: assicurazioneAnnuaPpa,
            assicurazioneAuto: ppaIn.assicurazione === "",
            analisi: ppa3G,
          }}
          onAssicurazione={(v) => setPpaIn((p) => ({ ...p, assicurazione: v }))}
          onRipristinaListino={ppaRipristinaListino}
        />
      )}

      <div className="footnote" hidden={fase !== "riepilogo"}>
        <strong>Nota metodologica:</strong> {quote.input.pvgisIpotesi?.manuale ? `la produzione annua dell'impianto (${quote.input.produzioneAnnuaFvKwh} kWh/kWp) è un valore inserito manualmente e la produzione mensile è ricavata con un profilo mensile tipico, non con PVGIS; ipotesi di riferimento:` : "la produzione dell'impianto è calcolata con PVGIS (Commissione Europea, JRC) sulla posizione del tetto confermata, con"} esposizione {String(quote.input.pvgisIpotesi?.orientamento || "Sud (0°)")}, inclinazione {quote.input.pvgisIpotesi?.inclinazioneGradi ?? 25}°, pannelli monocristallini 2025 su tetto (Free standing) e perdite di sistema del {quote.input.pvgisIpotesi?.perditePct ?? 12}%{quote.input.pvgisIpotesi?.manuale ? ", riscalata" : ", come media degli anni 2014-2024, mese per mese e riscalata"} sulla taglia di impianto proposta. Il fabbisogno diurno/notturno è calcolato dalla ripartizione F1/F2/F3 e dai giorni lavorativi dichiarati. La percentuale di autoconsumo è calcolata con una simulazione mese per mese (autoconsumo mensile = consumo diurno coperto dalla produzione + quota di surplus spostata di notte dall'accumulo, limitata al consumo notturno del mese; immissione = produzione − autoconsumo; somma sui 12 mesi), non una stima forfettaria. Tutti i valori economici sono IVA esclusa. La tariffa CER
        ({quote.input.tariffaCER} €/kWh) è applicata per semplicità all&apos;intera energia immessa — nella realtà
        si applica solo alla quota effettivamente condivisa entro la comunità energetica. Questo è un MVP dimostrativo: i risultati sono indicativi, non un
        preventivo tecnico vincolante.
      </div>
    </div>

      <PrintReport
        company={company}
        quote={quote}
        roofImages={roofImages}
        kwp={kwp}
        batteriaKwh={batteriaKwh}
        costoImpianto={costoImpianto}
        produzioneAnnuaTotaleKwh={produzioneAnnuaTotaleKwh}
        monthlyProduction={monthlyProduction}
        monthlyDiurno={monthlyDiurno}
        monthlyNotturno={monthlyNotturno}
        autoconsumoSim={autoconsumoSim}
        autoconsumoPct={autoconsumoPct}
        econ={econ}
        payback={payback}
        co2={co2}
        pannelliStimati={pannelliStimati}
        areaUtileStimataM2={areaUtileStimataM2}
        noleggio={noleggio}
        numeroRateNoleggio={numeroRateNoleggio}
        flusso={flusso}
        bollettaMensile={bollettaMensile}
        posa={posa}
        consulente={consulente}
        selezione={stampaSel}
        opzioniAcquisto={opzioniAcquisto}
        prn={prn}
        anniNoleggio={anniNoleggio}
        serieB={serieB}
        ppaR={ppaR}
        ppaPronto={ppaPronto}
        f1BollettaKwh={ppaF1BollettaKwh}
      />

      <PpaPrintReport
        company={company}
        quote={quote}
        r={ppaR}
        pronto={ppaPronto}
        prezzoMedio={econ.prezzoMedio}
        kwp={kwp}
        produzioneKwh={produzioneAnnuaTotaleKwh}
        f1BollettaKwh={ppaF1BollettaKwh}
        mensile={ppaMensile}
        consulente={consulente}
        listinoPpa={ppaListino}
        analisi3G={ppa3G}
      />
    </div>
  );
}

function Azione({ tono, icona, titolo, testo, onClick, href, attesa }) {
  const contenuto = (
    <>
      <span className="azione-icona" aria-hidden="true">{attesa ? <span className="spinner" /> : icona}</span>
      <span>
        <b>{titolo}</b>
        <small>{testo}</small>
      </span>
    </>
  );
  return href ? (
    <a className={`azione azione-${tono}`} href={href} target="_blank" rel="noopener noreferrer">{contenuto}</a>
  ) : (
    <button type="button" className={`azione azione-${tono}`} onClick={onClick} disabled={attesa}>{contenuto}</button>
  );
}

// Documento stampabile a parte, sempre presente nel DOM (nascosto a schermo,
// vedi .print-report in globals.css) e mostrato SOLO da window.print(): non
// è la dashboard interattiva riadattata, ma un report impaginato come una
// vera analisi energetica — una sezione per pagina, tipografia da documento,
// tabelle al posto delle card colorate, grafici SVG con viewBox (si
// riscalano sempre alla larghezza della pagina, mai tagliati).
function PrintReport({
  company,
  quote,
  roofImages,
  kwp,
  batteriaKwh,
  costoImpianto,
  produzioneAnnuaTotaleKwh,
  monthlyProduction,
  monthlyDiurno,
  monthlyNotturno,
  autoconsumoSim,
  autoconsumoPct,
  econ,
  payback,
  co2,
  pannelliStimati,
  areaUtileStimataM2,
  noleggio,
  numeroRateNoleggio,
  flusso,
  bollettaMensile,
  posa,
  consulente,
  selezione,
  opzioniAcquisto,
  prn,
  anniNoleggio,
  serieB,
  ppaR,
  ppaPronto,
  f1BollettaKwh,
}) {
  const posaPdf = posa?.immagini?.pianta ? posa.immagini : null;
  const extra = posaPdf ? 1 : 0;
  // Soluzioni economiche scelte nella finestra di stampa, in ordine fisso.
  const conAcquisto = Boolean(selezione?.acquisto);
  const conNoleggio = Boolean(selezione?.noleggio);
  const conPpa = Boolean(selezione?.ppa) && ppaPronto;
  const conBusiness = Boolean(selezione?.business);
  const nModi = [conAcquisto, conNoleggio, conPpa, conBusiness].filter(Boolean).length;
  const totalePagine = 5 + extra + nModi;
  const paginaC = 4 + extra;
  let lett = 2; // A, B, C già assegnate (indice dell'ultima)
  let pag = paginaC;
  const prossima = () => {
    lett += 1;
    pag += 1;
    return { lettera: String.fromCharCode(65 + lett), pagina: pag };
  };
  const sAcq = conAcquisto ? prossima() : null;
  const sNol = conNoleggio ? prossima() : null;
  const sPpa = conPpa ? prossima() : null;
  const sBp = conBusiness ? prossima() : null;
  const letteraDati = String.fromCharCode(65 + lett + 1);
  const elencoSezioni = [
    "A) Producibilità", "B) Dimensionamento", "C) Andamento mensile",
    sAcq && `${sAcq.lettera}) Acquisto diretto`,
    sNol && `${sNol.lettera}) Noleggio operativo`,
    sPpa && `${sPpa.lettera}) PPA`,
    sBp && `${sBp.lettera}) Business Plan Immissione`,
    `${letteraDati}) Dati di partenza`,
  ].filter(Boolean).join(", ");
  const analisiAcq = conAcquisto
    ? analisiAcquisto({
        costoImpianto,
        componenti: { risparmioBolletta: econ.risparmioBolletta, ricavoGSE: econ.ricavoGSE, ricavoCER: econ.ricavoCER },
        kwp,
        batteriaKwh,
        produzioneKwh: produzioneAnnuaTotaleKwh,
        consumoKwh: quote.input.consumoAnnuoKwh,
        costoAccumuloStimato: batteriaKwh * DEFAULTS.costoKwhBatteria,
        opzioni: opzioniAcquisto,
      })
    : null;
  const bp = conBusiness
    ? businessPlanImmissione({
        produzioneKwh: produzioneAnnuaTotaleKwh,
        autoconsumoKwh: produzioneAnnuaTotaleKwh * (autoconsumoPct / 100),
        prezzoMedio: econ.prezzoMedio,
        tariffaGse: quote.input.tariffaGSE,
        costoImpianto,
      })
    : null;
  const oggi = new Date().toLocaleDateString("it-IT");
  const coperturaSuperficiePct = quote.roof.maxArrayAreaMeters2
    ? Math.min(100, Math.round((areaUtileStimataM2 / quote.roof.maxArrayAreaMeters2) * 100))
    : null;
  const numeroDocumento = `FV-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${String(company.piva || "").slice(-4)}`;
  const coperturaFabbisognoPct = quote.input.consumoAnnuoKwh
    ? Math.min(100, Math.round((produzioneAnnuaTotaleKwh / quote.input.consumoAnnuoKwh) * 100))
    : 0;
  const compBase = [
    { label: "Risparmio in bolletta", valore: econ.risparmioBolletta, color: "#0E7C5A" },
    { label: "Ritiro GSE", valore: econ.ricavoGSE, color: "#F5A524" },
    { label: "Ricavo CER", valore: econ.ricavoCER, color: "#14B8A6" },
  ];
  const compTot = compBase.reduce((t, c) => t + Math.max(0, c.valore), 0) || 1;
  const composizioneBeneficio = compBase.map((c) => ({ ...c, pct: (Math.max(0, c.valore) / compTot) * 100 }));

  return (
    <div className="print-report">
      {/* Pagina 1 — copertina e sintesi (impaginata come una bolletta energetica) */}
      <div className="pr-page">
        <div className="pb-top">
          <div className="pb-brand">
            <Logo className="logo-cover" />
          </div>
          <dl className="pb-doc">
            <div><dt>Documento</dt><dd>Proposta impianto FV</dd></div>
            <div><dt>Rif.</dt><dd>{numeroDocumento}</dd></div>
            <div><dt>Data emissione</dt><dd>{oggi}</dd></div>
          </dl>
        </div>

        <div className="pb-title">
          <h1 className="pr-h1">{company.ragioneSociale}</h1>
          <span className="pb-sub">Analisi energetica</span>
        </div>

        <div className="pb-boxes">
          <section className="pb-box">
            <h4>Dati cliente</h4>
            <dl>
              <dt>Ragione sociale</dt><dd>{company.ragioneSociale}</dd>
              <dt>Partita IVA</dt><dd>{company.piva}</dd>
              <dt>Sede / sito</dt><dd>{company.indirizzo}, {company.cap} {company.comune} ({company.provincia})</dd>
              <dt>Coordinate</dt><dd>{company.lat.toFixed(4)}, {company.lng.toFixed(4)}</dd>
            </dl>
          </section>
          <section className="pb-box">
            <h4>Dati di consumo (fornitura attuale)</h4>
            <dl>
              <dt>Consumo annuo</dt><dd>{quote.input.consumoAnnuoKwh.toLocaleString("it-IT")} kWh</dd>
              <dt>Spesa annua (IVA incl.)</dt><dd>€ {quote.input.spesaAnnua.toLocaleString("it-IT")}</dd>
              <dt>Prezzo medio energia</dt><dd>€ {econ.prezzoMedio.toFixed(3)}/kWh</dd>
              <dt>Fasce F1 / F2 / F3</dt><dd>{quote.input.f1Pct}% · {quote.input.f2Pct}% · {quote.input.f3Pct}%</dd>
            </dl>
          </section>
        </div>

        <div className="pb-total">
          <div className="pb-total-main">
            <span className="l">Beneficio economico annuo stimato</span>
            <span className="v">€ {econ.beneficioTotale.toLocaleString("it-IT")}<small>/anno, IVA escl.</small></span>
            <span className="s">Risparmio in bolletta + ritiro GSE + CER</span>
          </div>
          <div className="pb-total-side">
            <div><span>Investimento impianto</span><b>€ {costoImpianto.toLocaleString("it-IT")}</b></div>
            <div><span>Tempo di rientro</span><b>{payback ?? "—"} anni</b></div>
            <div><span>Bolletta residua stimata</span><b>€ {bollettaMensile.totale.toLocaleString("it-IT")}</b></div>
          </div>
        </div>

        <div className="pb-kpis">
          <div className="pb-kpi"><span className="v">{kwp} kWp</span><span className="l">Potenza impianto proposta</span></div>
          <div className="pb-kpi"><span className="v">{(produzioneAnnuaTotaleKwh / 1000).toFixed(1)} MWh</span><span className="l">Produzione annua stimata</span></div>
          <div className="pb-kpi"><span className="v">{autoconsumoPct}%</span><span className="l">Autoconsumo stimato</span></div>
          <div className="pb-kpi"><span className="v">{co2} t</span><span className="l">CO₂ evitata ogni anno</span></div>
        </div>

        <div className="pb-panel">
          <h4>Come si compone il beneficio annuo <span>Valori in € / anno, IVA esclusa</span></h4>
          <div className="pb-stack">
            {composizioneBeneficio.map((c) => (
              <i key={c.label} style={{ width: `${c.pct}%`, background: c.color }} />
            ))}
          </div>
          <div className="pb-stack-legend">
            {composizioneBeneficio.map((c) => (
              <span key={c.label}><i style={{ background: c.color }} />{c.label} <b>€ {c.valore.toLocaleString("it-IT")}</b></span>
            ))}
          </div>
        </div>

        <div className="pb-panel">
          <h4>Andamento mensile: consumi e produzione <span>kWh</span></h4>
          <div className="pr-legend" style={{ marginBottom: 2 }}>
            <span><span className="pr-legend-dot" style={{ background: "#F5A524" }} />Consumo diurno</span>
            <span><span className="pr-legend-dot" style={{ background: "#0B3D2E" }} />Consumo notturno</span>
            <span><span className="pr-legend-dot" style={{ background: "#14B8A6" }} />Produzione impianto</span>
          </div>
          <PrintComboChart diurno={monthlyDiurno} notturno={monthlyNotturno} produzione={monthlyProduction} compact />
        </div>

        <div className="pb-panel">
          <h4>Indicatori chiave</h4>
          <div className="pb-gauges">
            <PrintGauge pct={autoconsumoPct} color="#0E7C5A" titolo={`${autoconsumoPct}%`} testo="dell'energia prodotta è consumata in sito" />
            <PrintGauge pct={coperturaFabbisognoPct} color="#F5A524" titolo={`${coperturaFabbisognoPct}%`} testo="del fabbisogno annuo coperto dall'impianto" />
            <PrintGauge pct={coperturaSuperficiePct ?? 0} color="#14B8A6" titolo={coperturaSuperficiePct != null ? `${coperturaSuperficiePct}%` : "n/d"} testo="della superficie utile del tetto occupata" />
          </div>
        </div>

        <p className="pb-foot-note">
          Documento indicativo elaborato da {consulente.nome}, {consulente.ruolo}, sulla base dei consumi dichiarati dal cliente, dei dati di irraggiamento
          PVGIS (Commissione Europea, JRC) e dei rilievi Google Solar API. Sezioni: {elencoSezioni}.
        </p>

        <PdfFooter pagina={1} totale={totalePagine} consulente={consulente} />
      </div>

      {/* Pagina 2 — Sezione A: Producibilità fotovoltaica */}
      <div className="pr-page">
        <div className="pr-running-header">
          <span>{company.ragioneSociale}</span>
          <span>Sezione A — Producibilità fotovoltaica</span>
        </div>
        <h2 className="pr-h2"><span className="pr-section-tag">A</span>Producibilità fotovoltaica</h2>

        <div className="pr-cols-2" style={{ marginTop: 18 }}>
          <div>
            <p className="pr-note" style={{ marginTop: 0 }}>Foto satellitare del sito (Mapbox)</p>
            {roofImages?.satelliteImageUrl ? (
              <img src={roofImages.satelliteImageUrl} alt="Foto satellitare del sito" className="pr-photo" />
            ) : (
              <p className="pr-note">Foto satellitare non disponibile per questo indirizzo.</p>
            )}
          </div>
          <div>
            <p className="pr-note" style={{ marginTop: 0 }}>Superficie disponibile e impianto proposto</p>
            <table className="pr-table">
              <tbody>
                <tr><td>Producibilità specifica del sito (PVGIS)</td><td className="num">{quote.input.produzioneAnnuaFvKwh.toLocaleString("it-IT")} kWh/kWp/anno</td></tr>
                <tr><td>Produzione annua totale stimata</td><td className="num">{Math.round(produzioneAnnuaTotaleKwh).toLocaleString("it-IT")} kWh</td></tr>
                <tr><td>Superficie utile rilevata sul tetto</td><td className="num">{quote.roof.maxArrayAreaMeters2 ? `${Math.round(quote.roof.maxArrayAreaMeters2).toLocaleString("it-IT")} m²` : "n/d"}</td></tr>
                <tr><td>Pannelli massimi installabili (stima Google)</td><td className="num">{quote.roof.maxArrayPanelsCount || "n/d"}</td></tr>
                <tr><td>Pannelli dell&apos;impianto proposto</td><td className="num">{pannelliStimati}</td></tr>
                <tr><td>Superficie stimata occupata dall&apos;impianto</td><td className="num">{areaUtileStimataM2.toLocaleString("it-IT")} m²</td></tr>
                {coperturaSuperficiePct != null && (
                  <tr><td>Copertura della superficie disponibile</td><td className="num">{coperturaSuperficiePct}%</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <h3 className="pr-h3">Produzione mensile stimata</h3>
        <PrintBarChart data={monthlyProduction} />

        <PdfFooter pagina={2} totale={totalePagine} consulente={consulente} />
      </div>

      {/* Pagina 3 — Sezione B: Dimensionamento impianto */}
      <div className="pr-page">
        <div className="pr-running-header">
          <span>{company.ragioneSociale}</span>
          <span>Sezione B — Dimensionamento dell&apos;impianto</span>
        </div>
        <h2 className="pr-h2"><span className="pr-section-tag">B</span>Dimensionamento dell&apos;impianto</h2>

        <h3 className="pr-h3" style={{ marginTop: 16 }}>Riepilogo consumi</h3>
        <table className="pr-table">
          <tbody>
            <tr><td>Totale F1 — punta ({quote.input.f1Pct}%)</td><td className="num">{quote.input.f1Kwh.toLocaleString("it-IT")} kWh</td></tr>
            <tr><td>Totale F2 — intermedia ({quote.input.f2Pct}%)</td><td className="num">{quote.input.f2Kwh.toLocaleString("it-IT")} kWh</td></tr>
            <tr><td>Totale F3 — fuori punta ({quote.input.f3Pct}%)</td><td className="num">{quote.input.f3Kwh.toLocaleString("it-IT")} kWh</td></tr>
            <tr><td>Consumo totale annuo</td><td className="num">{quote.input.consumoAnnuoKwh.toLocaleString("it-IT")} kWh</td></tr>
            <tr><td>Giorni lavorativi dichiarati</td><td className="num">{quote.input.giorniLavorativi} giorni/sett.</td></tr>
            <tr><td>Consumo diurno</td><td className="num">{quote.input.consumoDiurnoKwh.toLocaleString("it-IT")} kWh</td></tr>
            <tr><td>Consumo notturno</td><td className="num">{quote.input.consumoNotturnoKwh.toLocaleString("it-IT")} kWh</td></tr>
          </tbody>
        </table>

        <div style={{ marginTop: 6 }}>
          <div className="pr-legend">
            <span><span className="pr-legend-dot" style={{ background: "#F5A524" }} />Consumo diurno</span>
            <span><span className="pr-legend-dot" style={{ background: "#0B3D2E" }} />Consumo notturno</span>
          </div>
          <PrintConsumptionChart diurno={monthlyDiurno} notturno={monthlyNotturno} />
        </div>

        <h3 className="pr-h3">Impianto e accumulo proposti</h3>
        <table className="pr-table">
          <tbody>
            <tr><td>Potenza impianto proposta</td><td className="num">{kwp} kWp</td></tr>
            <tr><td>Potenza accumulo proposta</td><td className="num">{batteriaKwh} kWh</td></tr>
            <tr><td>Costo impianto proposto (impianto + accumulo)</td><td className="num">€ {costoImpianto.toLocaleString("it-IT")}</td></tr>
            <tr><td>% autoconsumo ottenuta (simulazione mensile)</td><td className="num">{autoconsumoPct}%</td></tr>
          </tbody>
        </table>

        <h3 className="pr-h3">Composizione del beneficio annuo (IVA esclusa)</h3>
        <table className="pr-table">
          <tbody>
            <tr><td>Risparmio in bolletta</td><td className="num">€ {econ.risparmioBolletta.toLocaleString("it-IT")}</td></tr>
            <tr><td>Ricavo GSE (ritiro dedicato)</td><td className="num">€ {econ.ricavoGSE.toLocaleString("it-IT")}</td></tr>
            <tr><td>Ricavo CER</td><td className="num">€ {econ.ricavoCER.toLocaleString("it-IT")}</td></tr>
            <tr className="total"><td>Beneficio totale annuo</td><td className="num">€ {econ.beneficioTotale.toLocaleString("it-IT")}</td></tr>
            <tr><td>Tempo di rientro stimato</td><td className="num">{payback ?? "—"} anni</td></tr>
            <tr><td>CO₂ evitata stimata / anno</td><td className="num">{co2} t</td></tr>
          </tbody>
        </table>

        <PdfFooter pagina={3} totale={totalePagine} consulente={consulente} />
      </div>

      {/* Pagina — Simulazione posa pannelli (solo se le immagini sono state salvate) */}
      {posaPdf && (
        <div className="pr-page">
          <div className="pr-running-header">
            <span>{company.ragioneSociale}</span>
            <span>Sezione B — Simulazione posa dei moduli</span>
          </div>
          <h2 className="pr-h2"><span className="pr-section-tag">B</span>Simulazione di posa dei moduli sul tetto</h2>
          <img src={posaPdf.pianta} alt="Disposizione dei moduli sul tetto (vista dall'alto)" className="pr-photo" />
          <p className="pr-note" style={{ margin: "4px 0 10px" }}>
            Vista dall&apos;alto: i moduli posizionati sono in blu scuro.
          </p>
          <div style={{ display: "grid", gridTemplateColumns: posaPdf.v3d2 ? "1fr 1fr" : "1fr", gap: 8, ...(posaPdf.v3d2 ? {} : { maxWidth: "68%", margin: "0 auto" }) }}>
            <img src={posaPdf.v3d1} alt="Vista 3D della simulazione" className="pr-photo" />
            {posaPdf.v3d2 && <img src={posaPdf.v3d2} alt="Seconda vista 3D della simulazione" className="pr-photo" />}
          </div>
          <table className="pr-table" style={{ marginTop: 10 }}>
            <thead>
              <tr>
                <th>{posaPdf.riepilogo?.manuale ? "Blocco" : "Area"}</th>
                <th>Tetto</th>
                <th className="num">Superficie (m²)</th>
                <th className="num">Moduli</th>
                <th className="num">kWp</th>
              </tr>
            </thead>
            <tbody>
              {(posaPdf.riepilogo?.aree || []).map((a, i) => (
                <tr key={i}>
                  <td>{a.nome}</td>
                  <td>
                    {a.tipo === "piano"
                      ? `Piano · ${a.disposizione === "estovest" ? "Est-Ovest" : "file a " + a.tilt + "°"}`
                      : `Falda · pendenza ${a.tilt}°`}
                  </td>
                  <td className="num">{a.areaM2}</td>
                  <td className="num">{a.moduli}</td>
                  <td className="num">{fmtNumIt((a.moduli * (posaPdf.riepilogo?.moduloWp || 505)) / 1000, 2)}</td>
                </tr>
              ))}
              <tr className="total">
                <td colSpan={3}>Totale (richiesti: {posaPdf.riepilogo?.richiesti})</td>
                <td className="num">{posaPdf.riepilogo?.posizionati}</td>
                <td className="num">{fmtNumIt(posaPdf.riepilogo?.kwp ?? 0, 2)}</td>
              </tr>
            </tbody>
          </table>
          <p className="pr-note">
            Moduli {posaPdf.riepilogo?.modulo} ({posaPdf.riepilogo?.moduloWp || 505} Wp, {(posaPdf.riepilogo?.moduloDim || [1961, 1134]).join(" × ")} mm).
            {posaPdf.riepilogo?.ripartizione
              ? ` Ripartizione dei moduli tra le aree: ${posaPdf.riepilogo.ripartizione === "uniforme" ? "uniforme (stessa quantità su ogni area, nei limiti della capacità)" : "in ordine (la prima area si riempie, le successive ricevono il resto)"}.`
              : ""}
            {posaPdf.riepilogo?.rilievoReale
              ? " Simulazione indicativa: la disposizione è definita sulla foto aerea; la vista 3D usa il rilievo delle superfici e la foto aerea di Google Solar API (Imagery © Google), con quote a risoluzione di circa 50 cm."
              : " Simulazione indicativa: la disposizione è definita sulla foto satellitare; quote e pareti degli edifici nella vista 3D sono stimate."}
            {posaPdf.riepilogo?.manuale ? " La disposizione dei moduli è stata definita manualmente." : " Distanze dai bordi e interfila sono impostate per evitare ombreggiamenti reciproci."}{" "} Ingombri, ombreggiamenti, portata della copertura e vincoli vanno verificati in sopralluogo.
          </p>
          <PdfFooter pagina={4} totale={totalePagine} consulente={consulente} />
        </div>
      )}

      {/* Pagina 4 — Sezione C: andamento mensile */}
      <div className="pr-page">
        <div className="pr-running-header">
          <span>{company.ragioneSociale}</span>
          <span>Sezione C — Andamento mensile</span>
        </div>
        <h2 className="pr-h2"><span className="pr-section-tag">C</span>Andamento mensile di consumi e produzione</h2>

        <div className="pr-legend">
          <span><span className="pr-legend-dot" style={{ background: "#F5A524" }} />Consumo diurno</span>
          <span><span className="pr-legend-dot" style={{ background: "#0B3D2E" }} />Consumo notturno</span>
          <span><span className="pr-legend-dot" style={{ background: "#14B8A6" }} />Produzione impianto</span>
        </div>
        <PrintComboChart diurno={monthlyDiurno} notturno={monthlyNotturno} produzione={monthlyProduction} />

        <h3 className="pr-h3">Bilancio energetico mensile (simulazione autoconsumo)</h3>
        <p className="pr-note" style={{ fontSize: 9, margin: "0 0 6px" }}>Prelievo da rete = consumo non coperto dall&apos;autoconsumo; bolletta residua = prelievo × costo medio energia (€ {econ.prezzoMedio.toFixed(3)}/kWh, IVA esclusa). La somma dei mesi è la “Bolletta residua” del flusso di cassa.</p>
        <table className="pr-table" style={{ fontSize: 8.5 }}>
          <thead>
            <tr>
              <th>Mese</th>
              <th className="num">Diurno (kWh)</th>
              <th className="num">Notturno (kWh)</th>
              <th className="num">Produzione (kWh)</th>
              <th className="num">Autoconsumo (kWh)</th>
              <th className="num">Immissione (kWh)</th>
              <th className="num">Prelievo rete (kWh)</th>
              <th className="num">% autoc.</th>
              <th className="num">Bolletta residua (€)</th>
            </tr>
          </thead>
          <tbody>
            {autoconsumoSim.mesi.map((m, i) => (
              <tr key={i}>
                <td>{MESI_BREVI[i]}</td>
                <td className="num">{monthlyDiurno[i].toLocaleString("it-IT")}</td>
                <td className="num">{monthlyNotturno[i].toLocaleString("it-IT")}</td>
                <td className="num">{m.produzione.toLocaleString("it-IT")}</td>
                <td className="num">{m.autoconsumo.toLocaleString("it-IT")}</td>
                <td className="num">{m.immissione.toLocaleString("it-IT")}</td>
                <td className="num">{(m.prelievo ?? 0).toLocaleString("it-IT")}</td>
                <td className="num">{fmtNumIt(m.autoconsumoPct * 100, 1)}%</td>
                <td className="num">{bollettaMensile.mesi[i].toLocaleString("it-IT")}</td>
              </tr>
            ))}
            <tr className="total">
              <td>Totale</td>
              <td className="num">{monthlyDiurno.reduce((s, v) => s + v, 0).toLocaleString("it-IT")}</td>
              <td className="num">{monthlyNotturno.reduce((s, v) => s + v, 0).toLocaleString("it-IT")}</td>
              <td className="num">{autoconsumoSim.totaleProduzione.toLocaleString("it-IT")}</td>
              <td className="num">{autoconsumoSim.totaleAutoconsumo.toLocaleString("it-IT")}</td>
              <td className="num">{autoconsumoSim.totaleImmissione.toLocaleString("it-IT")}</td>
              <td className="num">{autoconsumoSim.totalePrelievo.toLocaleString("it-IT")}</td>
              <td className="num">{fmtNumIt(autoconsumoPct, 1)}%</td>
              <td className="num">{bollettaMensile.totale.toLocaleString("it-IT")}</td>
            </tr>
          </tbody>
        </table>

        <PdfFooter pagina={4 + extra} totale={totalePagine} consulente={consulente} />
      </div>

      {sAcq && (
        <SezioneAcquisto
          lettera={sAcq.lettera}
          pagina={sAcq.pagina}
          totale={totalePagine}
          consulente={consulente}
          company={company}
          a={analisiAcq}
          kwp={kwp}
          batteriaKwh={batteriaKwh}
          econ={econ}
          opzioni={opzioniAcquisto}
        >
          <PrintCashFlowTable
            title="Oggi, senza impianto (un anno)"
            rows={[{ label: "Bolletta", uscita: flusso.senzaImpianto.uscita }]}
            saldo={flusso.senzaImpianto.saldo}
            delta={flusso.senzaImpianto.delta}
          />
          <PrintCashFlowTable
            title="Con impianto di proprietà (un anno)"
            rows={[
              { label: "Ricavo GSE", entrata: flusso.dopoNoleggio.ricavoGSE },
              { label: "Ricavo CER", entrata: flusso.dopoNoleggio.ricavoCER },
              { label: "Bolletta residua", uscita: flusso.dopoNoleggio.bollettaResidua },
            ]}
            saldo={flusso.dopoNoleggio.saldo}
            delta={flusso.dopoNoleggio.delta}
          />
        </SezioneAcquisto>
      )}

      {sNol && (
      <div className="pr-page pr-compact">
        <div className="pr-running-header">
          <span>{company.ragioneSociale}</span>
          <span>Sezione {sNol.lettera} — Noleggio operativo</span>
        </div>
        <h2 className="pr-h2"><span className="pr-section-tag pr-tag-noleggio">{sNol.lettera}</span>Soluzione economica — Noleggio operativo</h2>
        <p className="pr-lead">Alternativa all&apos;acquisto diretto: l&apos;impianto viene noleggiato invece che acquistato.</p>

        <table className="pr-table pr-noleggio-table">
          <tbody>
            <tr><td>Costo impianto proposto (da Sezione B)</td><td className="num">€ {costoImpianto.toLocaleString("it-IT")}</td></tr>
            <tr><td>Numero rate</td><td className="num">{numeroRateNoleggio}</td></tr>
            <tr><td>Rata noleggio mensile (tasso {noleggio.tassoPct.toLocaleString("it-IT", { minimumFractionDigits: 3 })}%, valore di riscatto {NOLEGGIO_OPERATIVO_VR_PCT}%)</td><td className="num">€ {noleggio.rataMensile.toLocaleString("it-IT")}</td></tr>
            <tr><td>Costo annuo noleggio (12 rate)</td><td className="num">€ {noleggio.costoAnnuoNoleggio.toLocaleString("it-IT")}</td></tr>
            <tr><td>Totale deduzione annua con noleggio (27,9%)</td><td className="num">€ {noleggio.deduzioneAnnua.toLocaleString("it-IT")}</td></tr>
            {noleggio.speseIstruttoria > 0 && (
              <tr><td>Spese di istruttoria (una tantum)</td><td className="num">€ {noleggio.speseIstruttoria.toLocaleString("it-IT")}</td></tr>
            )}
          </tbody>
        </table>

        <div className="pr-noleggio-highlight">
          <span className="l">Totale beneficio annuo con noleggio</span>
          <span className="v">€ {noleggio.beneficioTotaleConNoleggio.toLocaleString("it-IT")}</span>
        </div>
        <p className="pr-note">
          Beneficio impianto (€ {econ.beneficioTotale.toLocaleString("it-IT")}, da Sezione B) + deduzione annua da noleggio (€ {noleggio.deduzioneAnnua.toLocaleString("it-IT")}).
        </p>

        <h3 className="pr-h3" style={{ marginTop: 14 }}>Riepilogo flusso di cassa</h3>
        <PrintCashFlowTable
          title="Spesa attuale (bolletta) — senza impianto"
          rows={[{ label: "Bolletta", uscita: flusso.senzaImpianto.uscita }]}
          saldo={flusso.senzaImpianto.saldo}
          delta={flusso.senzaImpianto.delta}
        />
        <PrintCashFlowTable
          title={`Durante il noleggio (${numeroRateNoleggio} rate)`}
          rows={[
            { label: "Ricavo GSE", entrata: flusso.duranteNoleggio.ricavoGSE },
            { label: "Ricavo CER", entrata: flusso.duranteNoleggio.ricavoCER },
            { label: "Deduzione fiscale noleggio", entrata: flusso.duranteNoleggio.deduzioneAnnua },
            { label: "Bolletta residua", uscita: flusso.duranteNoleggio.bollettaResidua },
            { label: "Rata noleggio (annua)", uscita: flusso.duranteNoleggio.costoAnnuoNoleggio },
          ]}
          saldo={flusso.duranteNoleggio.saldo}
          delta={flusso.duranteNoleggio.delta}
        />
        <PrintCashFlowTable
          title="Dopo il noleggio"
          rows={[
            { label: "Ricavo GSE", entrata: flusso.dopoNoleggio.ricavoGSE },
            { label: "Ricavo CER", entrata: flusso.dopoNoleggio.ricavoCER },
            { label: "Bolletta residua", uscita: flusso.dopoNoleggio.bollettaResidua },
          ]}
          saldo={flusso.dopoNoleggio.saldo}
          delta={flusso.dopoNoleggio.delta}
        />
        <p className="pr-note">
          Il &quot;Delta cash flow&quot; indica il guadagno (verde) o la perdita (rosso) del primo anno rispetto a non installare l&apos;impianto e continuare a pagare la bolletta attuale per intero.
        </p>
        <ProiezioneNoleggioPdf prn={prn} anniNoleggio={anniNoleggio} />

        <PdfFooter pagina={sNol.pagina} totale={totalePagine} consulente={consulente} />
      </div>
      )}

      {sPpa && (
        <SezionePpa
          lettera={sPpa.lettera}
          pagina={sPpa.pagina}
          totale={totalePagine}
          consulente={consulente}
          company={company}
          r={ppaR}
          prezzoMedio={econ.prezzoMedio}
          kwp={kwp}
          produzioneKwh={produzioneAnnuaTotaleKwh}
          f1BollettaKwh={f1BollettaKwh}
        />
      )}

      {sBp && (
        <SezioneBusinessPlan
          lettera={sBp.lettera}
          pagina={sBp.pagina}
          totale={totalePagine}
          consulente={consulente}
          company={company}
          bp={bp}
          kwp={kwp}
        />
      )}

      {/* Ultima pagina — dati di partenza + nota metodologica */}
      <div className="pr-page">
        <div className="pr-running-header">
          <span>{company.ragioneSociale}</span>
          <span>Sezione {letteraDati} — Dati di partenza</span>
        </div>
        <h2 className="pr-h2"><span className="pr-section-tag">{letteraDati}</span>Dati di partenza</h2>

        <table className="pr-table" style={{ marginTop: 16 }}>
          <tbody>
            <tr><td>Ripartizione F1 — punta</td><td className="num">{quote.input.f1Pct}%</td></tr>
            <tr><td>Ripartizione F2 — intermedia</td><td className="num">{quote.input.f2Pct}%</td></tr>
            <tr><td>Ripartizione F3 — fuori punta</td><td className="num">{quote.input.f3Pct}%</td></tr>
            <tr><td>Spesa energetica annua (IVA inclusa)</td><td className="num">€ {quote.input.spesaAnnua.toLocaleString("it-IT")}</td></tr>
            <tr><td>Spesa energetica annua netta (IVA esclusa)</td><td className="num">€ {econ.spesaAnnuaNetta.toLocaleString("it-IT")}</td></tr>
            <tr><td>Prezzo medio energia (IVA esclusa)</td><td className="num">€ {econ.prezzoMedio.toFixed(3)}/kWh</td></tr>
            <tr><td>Tariffa GSE (ritiro dedicato)</td><td className="num">{quote.input.tariffaGSE} €/kWh</td></tr>
            <tr><td>Tariffa CER</td><td className="num">{quote.input.tariffaCER} €/kWh</td></tr>
          </tbody>
        </table>

        <h3 className="pr-h3">Nota metodologica</h3>
        <p className="pr-note" style={{ fontSize: 10.5 }}>
          {quote.input.pvgisIpotesi?.manuale
            ? `La produzione annua dell'impianto (${quote.input.produzioneAnnuaFvKwh} kWh/kWp) è un valore inserito manualmente e la produzione mensile è ricavata con un profilo mensile tipico (non con PVGIS): `
            : "La produzione dell'impianto è calcolata con PVGIS (Commissione Europea, JRC) sulla posizione del tetto confermata: "}esposizione {String(quote.input.pvgisIpotesi?.orientamento || "Sud (0°)")}, inclinazione {quote.input.pvgisIpotesi?.inclinazioneGradi ?? 25}°, pannelli monocristallini 2025 su tetto (Free standing), perdite di
          sistema del {quote.input.pvgisIpotesi?.perditePct ?? 12}%{quote.input.pvgisIpotesi?.manuale ? ", riscalata" : ", media degli anni 2014-2024, mese per mese e riscalata"} sulla taglia di impianto proposta. Il fabbisogno diurno/notturno è calcolato dalla
          ripartizione F1/F2/F3 e dai giorni lavorativi dichiarati. La percentuale di autoconsumo è calcolata con
          una simulazione mese per mese (autoconsumo mensile = consumo diurno coperto dalla produzione + quota di surplus
          spostata di notte dall&apos;accumulo, limitata al consumo notturno del mese; immissione = produzione − autoconsumo; somma sui 12 mesi), non una stima forfettaria. Tutti i valori economici sono IVA esclusa.
          La tariffa CER ({quote.input.tariffaCER} €/kWh) è applicata per semplicità all&apos;intera energia
          immessa — nella realtà si applica solo alla quota effettivamente condivisa entro la comunità energetica.
          Le proiezioni pluriennali assumono: {descrizioneIpotesi().replace(/^Ipotesi: /, "")}
          Questo è un documento indicativo, non un preventivo tecnico vincolante.
        </p>

        <div className="pr-contact">
          <Logo className="logo-contact" />
          <div className="pr-contact-name">{consulente.nome}</div>
          <div className="pr-contact-role">{consulente.ruolo}</div>
          <div className="pr-contact-rows">
            <span><b>Tel.</b> {consulente.telefono}</span>
            <span><b>Email</b> {consulente.email}</span>
          </div>
        </div>

        <PdfFooter pagina={totalePagine} totale={totalePagine} consulente={consulente} />
      </div>
    </div>
  );
}

// Indicatore circolare (stile "gauge") per il riepilogo in copertina del PDF.
function PrintGauge({ pct, color, titolo, testo }) {
  const r = 17;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, pct || 0));
  return (
    <div className="pb-gauge">
      <svg viewBox="0 0 44 44" width="46" height="46" aria-hidden="true">
        <circle cx="22" cy="22" r={r} fill="none" stroke="#E8F0EB" strokeWidth="6" />
        <circle
          cx="22" cy="22" r={r} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`} transform="rotate(-90 22 22)"
        />
      </svg>
      <div className="l"><b>{titolo}</b>{testo}</div>
    </div>
  );
}

// Grafico a barre mensile per il documento di stampa: SVG con viewBox fisso
// (width:100% via CSS, nessun overflow-x) — si riscala sempre alla larghezza
// disponibile sulla pagina, a differenza del grafico a schermo (div/flex).
function PrintBarChart({ data, color = "#0E7C5A" }) {
  const width = 760;
  const height = 130;
  const max = Math.max(...data, 1);
  const n = data.length;
  const gap = 6;
  const barW = (width - gap * (n - 1)) / n;
  return (
    <svg viewBox={`0 0 ${width} ${height + 22}`} style={{ width: "100%", height: "auto", display: "block" }}>
      {data.map((v, i) => {
        const h = (v / max) * height;
        const x = i * (barW + gap);
        const y = height - h;
        return (
          <g key={i}>
            <rect x={x} y={y} width={barW} height={h} fill={color} rx={2} />
            <text x={x + barW / 2} y={height + 16} textAnchor="middle" fontSize="9" fontFamily="Inter, sans-serif" fill="#7A857D">
              {MESI_BREVI[i]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// Grafico combinato (consumo diurno/notturno impilati + produzione) per il
// documento di stampa: stessa logica di ComboChart ma disegnata come SVG con
// viewBox fisso, così si adatta sempre alla larghezza della pagina stampata.
function PrintComboChart({ diurno, notturno, produzione, compact = false }) {
  const width = 760;
  const height = compact ? 90 : 150;
  const totali = diurno.map((d, i) => d + (notturno[i] || 0));
  const max = Math.max(...totali, ...produzione, 1);
  const n = diurno.length;
  const groupGap = 10;
  const groupW = (width - groupGap * (n - 1)) / n;
  const barGap = 3;
  const barW = (groupW - barGap) / 2;
  return (
    <svg viewBox={`0 0 ${width} ${height + 22}`} style={{ width: "100%", height: "auto", display: "block" }}>
      {diurno.map((d, i) => {
        const not = notturno[i] || 0;
        const p = produzione[i] || 0;
        const gx = i * (groupW + groupGap);
        const hDiu = (d / max) * height;
        const hNot = (not / max) * height;
        const hProd = (p / max) * height;
        return (
          <g key={i}>
            <rect x={gx} y={height - hDiu} width={barW} height={hDiu} fill="#F5A524" rx={1.5} />
            <rect x={gx} y={height - hDiu - hNot} width={barW} height={hNot} fill="#0B3D2E" rx={1.5} />
            <rect x={gx + barW + barGap} y={height - hProd} width={barW} height={hProd} fill="#14B8A6" rx={1.5} />
            <text x={gx + groupW / 2} y={height + 16} textAnchor="middle" fontSize="9" fontFamily="Inter, sans-serif" fill="#7A857D">
              {MESI_BREVI[i]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// Grafico dei soli consumi mensili (diurno impilato + notturno, senza
// produzione) per il documento di stampa: stessa logica di PrintComboChart,
// ma senza produzione — usato nella fase Dimensionamento, a piena larghezza, dove
// interessa solo il consumo del cliente mese per mese.
function PrintConsumptionChart({ diurno, notturno }) {
  const width = 760;
  const height = 150;
  const totali = diurno.map((d, i) => d + (notturno[i] || 0));
  const max = Math.max(...totali, 1);
  const n = diurno.length;
  const gap = 6;
  const barW = (width - gap * (n - 1)) / n;
  return (
    <svg viewBox={`0 0 ${width} ${height + 22}`} style={{ width: "100%", height: "auto", display: "block" }}>
      {diurno.map((d, i) => {
        const not = notturno[i] || 0;
        const hDiu = (d / max) * height;
        const hNot = (not / max) * height;
        const x = i * (barW + gap);
        return (
          <g key={i}>
            <rect x={x} y={height - hDiu} width={barW} height={hDiu} fill="#F5A524" rx={1.5} />
            <rect x={x} y={height - hDiu - hNot} width={barW} height={hNot} fill="#0B3D2E" rx={1.5} />
            <text x={x + barW / 2} y={height + 16} textAnchor="middle" fontSize="9" fontFamily="Inter, sans-serif" fill="#7A857D">
              {MESI_BREVI[i]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// Larghezze di colonna condivise da CashFlowTable e PrintCashFlowTable. La
// Sezione D (a schermo) e la pagina corrispondente del PDF impilano più
// tabelle in sequenza con contenuti di lunghezza diversa (una sola riga
// "Bolletta" contro le cinque righe del flusso durante il noleggio): senza
// una larghezza di colonna condivisa, ogni <table> si dimensionerebbe da
// sola in base al proprio contenuto (comportamento di default del browser)
// e "Voce"/"Entrate"/"Uscite"/"Saldo"/"Delta cash flow" non risulterebbero
// allineate verticalmente da una tabella all'altra. Va usato insieme a
// table-layout:fixed (vedi .cashflow-table/.pr-cashflow-table in
// globals.css), che è ciò che rende vincolanti queste percentuali.
function CashFlowCols() {
  return (
    <colgroup>
      <col style={{ width: "34%" }} />
      <col style={{ width: "15%" }} />
      <col style={{ width: "15%" }} />
      <col style={{ width: "14%" }} />
      <col style={{ width: "22%" }} />
    </colgroup>
  );
}

// Versione a stampa di CashFlowTable (vedi sopra): stessa logica (Saldo e
// Delta cash flow accorpati su tutte le righe, celle Entrate/Uscite colorate
// solo quando il valore è presente), ma con classi/colori dedicati al
// report stampabile (hex fissi, non legati al tema — vedi @media print).
function PrintCashFlowTable({ title, rows, saldo, delta }) {
  const deltaGood = delta >= 0;
  return (
    <>
      {title && <div className="pr-cashflow-title">{title}</div>}
      <div className="pr-cashflow-card">
      <table className="pr-cashflow-table">
        <CashFlowCols />
        <thead>
          <tr>
            <th>Voce</th>
            <th className="num">Entrate</th>
            <th className="num">Uscite</th>
            <th>Saldo</th>
            <th>Delta cash flow</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.label}>
              <td className="pr-cf-label">{r.label}</td>
              <td className={`num pr-cf-entrata ${r.entrata != null ? "has-value" : ""}`}>
                {r.entrata != null ? fmtEuroIt(r.entrata) : ""}
              </td>
              <td className={`num pr-cf-uscita ${r.uscita != null ? "has-value" : ""}`}>
                {r.uscita != null ? fmtEuroIt(r.uscita) : ""}
              </td>
              {i === 0 && (
                <td className="pr-cf-saldo" rowSpan={rows.length}>{fmtEuroSignedIt(saldo)}</td>
              )}
              {i === 0 && (
                <td className={`pr-cf-delta ${deltaGood ? "good" : "bad"}`} rowSpan={rows.length}>{fmtEuroSignedIt(delta)}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </>
  );
}

function Kpi({ label, value, unit, delta, accent, good }) {
  return (
    <div className={`kpi ${accent ? "accent" : ""} ${good ? "good" : ""}`}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value mono">
        {value}
        {unit && <sup>{unit}</sup>}
      </div>
      <div className="kpi-delta">{delta}</div>
    </div>
  );
}

function StatMini({ v, l }) {
  return (
    <div className="stat-mini">
      <span className="v">{v}</span>
      <span className="l">{l}</span>
    </div>
  );
}

function LegendItem({ color, label, value }) {
  return (
    <div className="legend-item">
      <span className="legend-swatch" style={{ background: color }} />
      <span className="legend-label">{label}</span>
      <span className="legend-val">{value}</span>
    </div>
  );
}

function LegendDot({ color, label }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, color: "var(--ink-soft)" }}>
      <span style={{ width: 10, height: 10, borderRadius: 3, background: color, display: "inline-block" }} />
      {label}
    </span>
  );
}

// Tabella di riepilogo flusso di cassa (schema a foglio di calcolo: colonne
// Entrate/Uscite riga per riga, con Saldo e Delta cash flow accorpati su
// un'unica cella che copre tutte le righe). `rows` è un array di
// {label, entrata?, uscita?}: la cella entrata/uscita resta bianca quando il
// valore è assente (null/undefined), colorata quando è un numero (anche 0).
function CashFlowTable({ title, rows, saldo, delta }) {
  const deltaGood = delta >= 0;
  return (
    <div>
      {title && <div className="cashflow-title">{title}</div>}
      <div className="cashflow-card">
      <table className="cashflow-table">
        <CashFlowCols />
        <thead>
          <tr>
            <th>Voce</th>
            <th className="num">Entrate</th>
            <th className="num">Uscite</th>
            <th>Saldo</th>
            <th>Delta cash flow</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.label}>
              <td className="cf-label">{r.label}</td>
              <td className={`num cf-entrata ${r.entrata != null ? "has-value" : ""}`}>
                {r.entrata != null ? fmtEuroIt(r.entrata) : ""}
              </td>
              <td className={`num cf-uscita ${r.uscita != null ? "has-value" : ""}`}>
                {r.uscita != null ? fmtEuroIt(r.uscita) : ""}
              </td>
              {i === 0 && (
                <td className="cf-saldo" rowSpan={rows.length}>{fmtEuroSignedIt(saldo)}</td>
              )}
              {i === 0 && (
                <td className={`cf-delta ${deltaGood ? "good" : "bad"}`} rowSpan={rows.length}>{fmtEuroSignedIt(delta)}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}

function EconRow({ label, value, max, color }) {
  const width = max > 0 ? Math.max(4, Math.round((value / max) * 100)) : 0;
  return (
    <div className="econ-row">
      <div className="econ-label">{label}</div>
      <div className="econ-track"><div className="econ-fill" style={{ width: `${width}%`, background: color }} /></div>
      <div className="econ-val">€ {value.toLocaleString("it-IT")}</div>
    </div>
  );
}

function Donut({ values, colors, centerLabel, centerSub }) {
  const total = values.reduce((a, b) => a + b, 0) || 1;
  const r = 52;
  const circumference = 2 * Math.PI * r;
  let offsetAcc = 0;
  const arcs = values.map((v, i) => {
    const frac = v / total;
    const dash = frac * circumference;
    const arc = (
      <circle
        key={i}
        r={r}
        fill="none"
        stroke={colors[i]}
        strokeWidth="20"
        strokeDasharray={`${dash} ${circumference}`}
        strokeDashoffset={-offsetAcc}
      />
    );
    offsetAcc += dash;
    return arc;
  });
  return (
    <svg width="140" height="140" viewBox="0 0 140 140" role="img" aria-label={`Grafico a ciambella: ${centerLabel} ${centerSub}`}>
      <g transform="translate(70,70) rotate(-90)">
        <circle r={r} fill="none" stroke="var(--surface-2)" strokeWidth="20" />
        {arcs}
      </g>
      <text x="70" y="66" textAnchor="middle" fontFamily="Inter, sans-serif" fontWeight="700" fontSize="20" fill="var(--ink)">{centerLabel}</text>
      <text x="70" y="82" textAnchor="middle" fontFamily="Inter, sans-serif" fontSize="10" fill="var(--ink-faint)">{centerSub}</text>
    </svg>
  );
}

function BarChart({ data }) {
  const max = Math.max(...data, 1);
  return (
    <div className="barchart">
      {data.map((v, i) => (
        <div className="bar-col" key={i}>
          <div className="bar" style={{ height: `${(v / max) * 100}%` }} title={`${MESI_BREVI[i]} · ${(v / 1000).toFixed(1)} MWh`} />
          <div className="bar-month">{MESI_BREVI[i]}</div>
        </div>
      ))}
    </div>
  );
}

// Grafico combinato consumi/produzione mensile: per ogni mese, una colonna
// impilata diurno (sotto) + notturno (sopra) dei consumi, affiancata da una
// colonna piena della produzione stimata dell'impianto — stessa scala kWh.
function ComboChart({ diurno, notturno, produzione }) {
  const totaliConsumo = diurno.map((d, i) => d + (notturno[i] || 0));
  const max = Math.max(...totaliConsumo, ...produzione, 1);
  return (
    <div>
      <div className="combo-legend">
        <LegendDot color="var(--c-f1)" label="Consumo diurno" />
        <LegendDot color="var(--c-f3)" label="Consumo notturno" />
        <LegendDot color="var(--warn)" label="Produzione impianto" />
      </div>
      <div className="combo-chart">
        {MESI_BREVI.map((m, i) => {
          const d = diurno[i] || 0;
          const n = notturno[i] || 0;
          const p = produzione[i] || 0;
          const totale = d + n;
          return (
            <div className="combo-month" key={m}>
              <div className="combo-bars">
                <div
                  className="combo-bar-group"
                  style={{ height: `${(totale / max) * 100}%` }}
                  title={`${m} · consumo diurno ${Math.round(d).toLocaleString("it-IT")} kWh, notturno ${Math.round(n).toLocaleString("it-IT")} kWh`}
                >
                  <div style={{ flexGrow: n || 0, background: "var(--c-f3)" }} />
                  <div style={{ flexGrow: d || 0, background: "var(--c-f1)" }} />
                </div>
                <div
                  className="combo-bar-solid"
                  style={{ height: `${(p / max) * 100}%` }}
                  title={`${m} · produzione ${Math.round(p).toLocaleString("it-IT")} kWh`}
                />
              </div>
              <div className="combo-month-label">{m}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Grafico dei soli consumi mensili (diurno impilato + notturno, senza
// produzione): stessa logica/stile di ComboChart, usato nella card
// "Riepilogo consumi" della Sezione B, dove interessa solo il consumo del
// cliente mese per mese — affiancato alla tabella con gli stessi valori.
function ConsumptionChart({ diurno, notturno }) {
  const totali = diurno.map((d, i) => d + (notturno[i] || 0));
  const max = Math.max(...totali, 1);
  return (
    <div>
      <div className="combo-legend">
        <LegendDot color="var(--c-f1)" label="Consumo diurno" />
        <LegendDot color="var(--c-f3)" label="Consumo notturno" />
      </div>
      <div className="combo-chart">
        {MESI_BREVI.map((m, i) => {
          const d = diurno[i] || 0;
          const n = notturno[i] || 0;
          const totale = d + n;
          return (
            <div className="combo-month" key={m}>
              <div className="combo-bars">
                <div
                  className="combo-bar-group"
                  style={{ height: `${(totale / max) * 100}%` }}
                  title={`${m} · consumo diurno ${Math.round(d).toLocaleString("it-IT")} kWh, notturno ${Math.round(n).toLocaleString("it-IT")} kWh`}
                >
                  <div style={{ flexGrow: n || 0, background: "var(--c-f3)" }} />
                  <div style={{ flexGrow: d || 0, background: "var(--c-f1)" }} />
                </div>
              </div>
              <div className="combo-month-label">{m}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function RoofSvg({ segments, colors }) {
  // Rappresentazione schematica proporzionale alle aree reali (max 3 segmenti mostrati).
  // Usata come fallback finché la foto satellitare non è pronta (o non disponibile).
  const top = segments.slice(0, 2);
  const bottom = segments.slice(2, 3);
  return (
    <svg className="roof-svg" viewBox="0 0 300 180" aria-label="Schema dei segmenti di tetto individuati">
      {top[1] && <polygon points="150,20 270,70 270,160 150,140" fill={colors[1]} opacity="0.75" />}
      {top[0] && <polygon points="150,20 30,70 30,160 150,140" fill={colors[0]} opacity="0.75" />}
      {bottom[0] && <polygon points="30,160 270,160 270,178 30,178" fill={colors[2]} opacity="0.75" />}
      <line x1="150" y1="20" x2="150" y2="140" stroke="var(--surface)" strokeWidth="2" />
      {top[1] && <text x="205" y="105" fontFamily="Inter, sans-serif" fontSize="9" fill="var(--surface)" textAnchor="middle">{top[1].areaMeters2.toFixed(0)} m²</text>}
      {top[0] && <text x="95" y="105" fontFamily="Inter, sans-serif" fontSize="9" fill="var(--surface)" textAnchor="middle">{top[0].areaMeters2.toFixed(0)} m²</text>}
      {bottom[0] && <text x="150" y="171" fontFamily="Inter, sans-serif" fontSize="8" fill="var(--surface)" textAnchor="middle">{bottom[0].areaMeters2.toFixed(0)} m²</text>}
    </svg>
  );
}
