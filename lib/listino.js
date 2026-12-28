// Listino fotovoltaico 3G Trade: prezzo di vendita e costo interno PPA.
//
// Funzioni pure, senza dipendenze (usabili in browser e nelle API route).
// Tutti gli importi sono imponibili (IVA esclusa).
//
// Forma del listino (la stessa restituita da /api/listino):
//   { versione, batteria: { kwhModulo, prezzoVenditaModulo, costoPpaModulo },
//     righe: [{ kwp, prezzoVendita, costoPpa, assicurazioneAnnua }] }

import { IPOTESI, fattori } from "./proiezione.js";

export const BATTERIA_DEFAULT = { kwhModulo: 6.4, prezzoVenditaModulo: 2600, costoPpaModulo: 2000 };

// Copia di sicurezza del listino 2026-12 (stessi valori della migrazione SQL
// supabase/migrations/20261221100000_listino_fv.sql). Si usa solo se la tabella
// non è ancora stata creata o Supabase non risponde; il listino vero è nel DB.
export const LISTINO_FALLBACK = {
  versione: "2026-12",
  fallback: true,
  batteria: BATTERIA_DEFAULT,
  righe: [
    [20, 19500, 14805, 296.1],
    [25, 23000, 17070, 341.4],
    [30, 27500, 20575, 411.5],
    [35, 31500, 23485, 469.7],
    [40, 36000, 26940, 538.8],
    [45, 39500, 29805, 596.1],
    [50, 44000, 33460, 669.2],
    [55, 48000, 36120, 722.4],
    [60, 52500, 40475, 809.5],
    [65, 57000, 45130, 902.6],
    [70, 61000, 48090, 961.8],
    [75, 66000, 51540, 1030.8],
    [80, 70000, 54300, 1086],
    [85, 74000, 57260, 1145.2],
    [90, 77000, 59630, 1192.6],
    [95, 83000, 64770, 1295.4],
    [100, 85000, 66150, 1323],
  ].map(([kwp, prezzoVendita, costoPpa, assicurazioneAnnua]) => ({ kwp, prezzoVendita, costoPpa, assicurazioneAnnua })),
};

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// Valore di listino per una potenza qualsiasi:
//  - taglia a listino: valore esatto
//  - tra due taglie: interpolazione lineare
//  - fuori range: retta ai minimi quadrati sulle 3 taglie più vicine (il
//    listino non è perfettamente lineare, l'ultima coppia da sola è instabile)
// campo: "prezzoVendita" | "costoPpa" | "assicurazioneAnnua"
export function valoreListino(righe, kwp, campo) {
  if (!(kwp > 0)) throw new Error("kWp deve essere maggiore di zero");
  if (!Array.isArray(righe) || righe.length < 2) throw new Error("Listino con meno di 2 taglie");
  const t = [...righe].sort((a, b) => a.kwp - b.kwp);

  const exact = t.find((r) => r.kwp === kwp);
  if (exact) return { valore: r2(exact[campo]), esatto: true, fuoriListino: false };

  if (kwp > t[0].kwp && kwp < t[t.length - 1].kwp) {
    const i = t.findIndex((r) => r.kwp > kwp);
    const a = t[i - 1];
    const b = t[i];
    const f = (kwp - a.kwp) / (b.kwp - a.kwp);
    return { valore: r2(a[campo] + (b[campo] - a[campo]) * f), esatto: false, fuoriListino: false };
  }

  const punti = kwp < t[0].kwp ? t.slice(0, 3) : t.slice(-3);
  const n = punti.length;
  const mx = punti.reduce((s, p) => s + p.kwp, 0) / n;
  const my = punti.reduce((s, p) => s + p[campo], 0) / n;
  const sxx = punti.reduce((s, p) => s + (p.kwp - mx) ** 2, 0);
  const sxy = punti.reduce((s, p) => s + (p.kwp - mx) * (p[campo] - my), 0);
  return { valore: Math.max(0, r2(my + (sxy / sxx) * (kwp - mx))), esatto: false, fuoriListino: true };
}

// Moduli batteria necessari per una capacità in kWh (per eccesso).
export function moduliDaKwh(kwh, kwhModulo = BATTERIA_DEFAULT.kwhModulo) {
  if (!(kwh > 0)) return 0;
  return Math.ceil(kwh / kwhModulo - 1e-9);
}

// ---------------------------------------------------------------- VENDITA
// Prezzo di listino di impianto + batterie (2.600 €/modulo) per una potenza e un
// accumulo qualsiasi. Il prezzo applicato resta modificabile: se passato,
// sostituisce quello di listino e si calcola lo scostamento.
export function calcolaVendita(listino, { kwp, accumuloKwh = 0, prezzoApplicato = null }) {
  const b = listino.batteria || BATTERIA_DEFAULT;
  const moduli = moduliDaKwh(accumuloKwh, b.kwhModulo);
  const imp = valoreListino(listino.righe, kwp, "prezzoVendita");
  const batterie = r2(moduli * b.prezzoVenditaModulo);
  const totale = r2(imp.valore + batterie);
  const applicato = prezzoApplicato != null && Number.isFinite(Number(prezzoApplicato)) ? r2(Number(prezzoApplicato)) : totale;
  return {
    kwp,
    moduliBatteria: moduli,
    fuoriListino: imp.fuoriListino,
    impianto: imp.valore,
    batterie,
    totale,
    eurKwp: kwp > 0 ? r2(imp.valore / kwp) : 0,
    applicato,
    scostamentoEur: r2(applicato - totale),
    scostamentoPct: totale ? r2(((applicato - totale) / totale) * 100) : 0,
  };
}

// Costo interno di listino per la PPA: SOLO costo impianto (2.000 €/modulo per le
// batterie), assicurazione esclusa e riportata a parte.
export function costoInternoPpa(listino, { kwp, accumuloKwh = 0 }) {
  const b = listino.batteria || BATTERIA_DEFAULT;
  const moduli = moduliDaKwh(accumuloKwh, b.kwhModulo);
  const imp = valoreListino(listino.righe, kwp, "costoPpa");
  const ass = valoreListino(listino.righe, kwp, "assicurazioneAnnua");
  const batterie = r2(moduli * b.costoPpaModulo);
  return {
    kwp,
    moduliBatteria: moduli,
    fuoriListino: imp.fuoriListino,
    impianto: imp.valore,
    batterie,
    totale: r2(imp.valore + batterie),
    assicurazioneAnnua: ass.valore,
  };
}

// -------------------------------------------------------------------- IRR
// IRR su flussi annuali (flussi[0] = anno 0), per bisezione. null se i flussi
// non cambiano segno.
export function irr(flussi) {
  if (!flussi.some((f) => f < 0) || !flussi.some((f) => f > 0)) return null;
  const npv = (r) => flussi.reduce((s, f, t) => s + f / (1 + r) ** t, 0);
  let lo = -0.99;
  let hi = 10;
  let fLo = npv(lo);
  const fHi = npv(hi);
  if (fLo * fHi > 0) return null;
  for (let i = 0; i < 300; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-9 || hi - lo < 1e-12) return mid;
    if (fLo * fMid < 0) hi = mid;
    else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}

// -------------------------------------------------------------------- PPA
// Margine e IRR di 3G Trade su una PPA, con l'assicurazione come voce a parte.
//   investimento           = costo impianto PPA (costo interno + batterie), SENZA assicurazione
//   assicurazioneAnnua     = pagata ogni anno di durata della PPA
//   ricaviAnnui[t]         = incassi dell'anno t+1
//   fattoriAnnui[t]        = peso di costi/ricavi dell'anno t+1 (default 1); serve a
//                            esprimere l'assicurazione nella stessa unità dei ricavi
//   anticipo               = incassato dal cliente all'anno 0
// flussi[0] = anticipo − investimento; flussi[t] = ricavi_t − assicurazione·peso_t − altri·peso_t
export function calcolaPpaListino({ durataAnni, ricaviAnnui, investimento, assicurazioneAnnua, anticipo = 0, altriCostiAnnui = 0, fattoriAnnui = null }) {
  if (!(durataAnni > 0) || !Number.isInteger(durataAnni)) throw new Error("durataAnni deve essere un intero positivo");
  if (ricaviAnnui.length !== durataAnni) throw new Error(`ricaviAnnui deve avere ${durataAnni} valori (uno per anno)`);
  const peso = (t) => (fattoriAnnui ? fattoriAnnui[t] : 1);

  const assicurazioneTotale = r2(ricaviAnnui.reduce((s, _, t) => s + assicurazioneAnnua * peso(t), 0));
  const altriCostiTotali = r2(ricaviAnnui.reduce((s, _, t) => s + altriCostiAnnui * peso(t), 0));
  const ricaviTotali = r2(ricaviAnnui.reduce((s, x) => s + x, 0));
  const costiTotali = r2(investimento + assicurazioneTotale + altriCostiTotali);
  const margineTotale = r2(ricaviTotali + anticipo - costiTotali);

  const flussi = [r2(anticipo - investimento), ...ricaviAnnui.map((r, t) => r2(r - (assicurazioneAnnua + altriCostiAnnui) * peso(t)))];
  const flussiCumulati = [];
  flussi.reduce((s, f, i) => {
    const c = r2(s + f);
    flussiCumulati[i] = c;
    return c;
  }, 0);

  let paybackAnni = null;
  for (let t = 1; t < flussiCumulati.length; t++) {
    if (flussiCumulati[t] >= 0) {
      const prima = flussiCumulati[t - 1];
      paybackAnni = r2(t - 1 + -prima / (flussiCumulati[t] - prima));
      break;
    }
  }

  const irrAnnuo = irr(flussi);
  const capitale = investimento - anticipo;
  return {
    durataAnni,
    investimento: r2(investimento),
    anticipo: r2(anticipo),
    assicurazioneAnnua: r2(assicurazioneAnnua),
    assicurazioneTotale,
    altriCostiTotali,
    ricaviTotali,
    costiTotali,
    margineTotale,
    margineAnnuoMedio: r2(margineTotale / durataAnni),
    flussi,
    flussiCumulati,
    paybackAnni,
    irrAnnuo,
    // Rendimento composto sull'intera durata: (1 + IRR)^anni − 1
    irrComplessivo: irrAnnuo === null ? null : (1 + irrAnnuo) ** durataAnni - 1,
    // Margine totale / capitale investito (ritorno semplice sull'intero periodo)
    roiComplessivo: capitale > 0 ? margineTotale / capitale : null,
  };
}

// Ricavi annui della PPA calcolati dal modello di lib/ppa.js (stesse ipotesi di
// proiezione: degrado pannelli, GSE +1%/anno per 20 anni, euro di oggi). Il
// vettore ha un valore per anno di contratto (l'ultimo pesato se la durata è
// frazionaria) e somma a `ppaR.ricavoTotale`; `fattoriAnnui` è il peso
// (frazione d'anno × valore in euro di oggi) con cui portare nella stessa
// unità i costi annui fissi come l'assicurazione.
export function serieDaPpa(ppaR, ip = IPOTESI) {
  const durata = Number(ppaR.durata) || 0;
  const anni = Math.max(1, Math.ceil(durata - 1e-9));
  const ricaviAnnui = [];
  const fattoriAnnui = [];
  for (let k = 1; k <= anni; k++) {
    const q = Math.min(1, durata - (k - 1));
    const f = fattori(k, ip);
    const vendita = ppaR.f1Kwh * ppaR.tariffa * f.degrado;
    const gse = ppaR.ricavoGseAnnuo * f.degrado * f.gse;
    ricaviAnnui.push(r2(q * (vendita + gse) * f.valore));
    fattoriAnnui.push(q * f.valore);
  }
  return { anni, ricaviAnnui, fattoriAnnui };
}

// Analisi completa lato 3G Trade di una PPA già calcolata da lib/ppa.js:
// costo impianto (editabile) come investimento, assicurazione a parte, IRR.
export function analisiPpa3G(ppaR, { assicurazioneAnnua = 0, altriCostiAnnui = 0, ip = IPOTESI } = {}) {
  if (!(ppaR && ppaR.costo > 0)) return null;
  const { anni, ricaviAnnui, fattoriAnnui } = serieDaPpa(ppaR, ip);
  return calcolaPpaListino({
    durataAnni: anni,
    ricaviAnnui,
    fattoriAnnui,
    investimento: ppaR.costo,
    anticipo: ppaR.anticipo || 0,
    assicurazioneAnnua,
    altriCostiAnnui,
  });
}
