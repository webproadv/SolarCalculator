// Ipotesi di proiezione pluriennale, uguali in dashboard e in tutti i PDF.
//
//   - pannelli: perdita di efficienza dello 0,5% l'anno (produzione kWh in calo)
//   - tariffe energetiche: +4% l'anno (prezzo dell'energia in bolletta)
//   - denaro: svalutazione dell'1,5% l'anno (ISTAT) → i flussi futuri si
//     riportano in "euro di oggi" dividendo per 1,015^anno
//   - contributo GSE: +1% l'anno, per 20 anni
//   - contributo CER: tariffa fissa, per 20 anni
//
// L'anno 1 coincide con i valori "di partenza" calcolati dall'app (prezzo
// dell'energia di oggi, pannelli nuovi): gli aumenti e il degrado si applicano
// dall'anno 2 (fattore elevato a anno − 1). Il degrado agisce sui kWh, quindi
// anche sull'energia immessa che genera GSE e CER.

export const IPOTESI = {
  degradoPct: 0.5,
  aumentoTariffePct: 4,
  svalutazionePct: 1.5,
  aumentoGsePct: 1,
  durataGseAnni: 20,
  durataCerAnni: 20,
  anni: 25,
};

const p = (v) => (Number(v) || 0) / 100;

// Fattori dell'anno n (1 = primo anno).
export function fattori(n, ip = IPOTESI) {
  return {
    degrado: Math.pow(1 - p(ip.degradoPct), n - 1),
    tariffe: Math.pow(1 + p(ip.aumentoTariffePct), n - 1),
    gse: n <= ip.durataGseAnni ? Math.pow(1 + p(ip.aumentoGsePct), n - 1) : 0,
    cer: n <= ip.durataCerAnni ? 1 : 0,
    // 1 euro incassato l'anno n vale `valore` euro di oggi
    valore: Math.pow(1 + p(ip.svalutazionePct), -n),
  };
}

// Benefici energetici dell'anno n a partire dai valori del primo anno.
// Restituisce valori nominali (euro di quell'anno) e reali (euro di oggi).
export function beneficiAnno({ risparmioBolletta = 0, ricavoGSE = 0, ricavoCER = 0 }, n, ip = IPOTESI) {
  const f = fattori(n, ip);
  const risparmio = risparmioBolletta * f.degrado * f.tariffe;
  const gse = ricavoGSE * f.degrado * f.gse;
  const cer = ricavoCER * f.degrado * f.cer;
  const nominale = risparmio + gse + cer;
  return { anno: n, risparmio, gse, cer, nominale, reale: nominale * f.valore, valore: f.valore };
}

export function serieBenefici(componenti, anni = IPOTESI.anni, ip = IPOTESI) {
  const out = [];
  for (let n = 1; n <= anni; n++) out.push(beneficiAnno(componenti, n, ip));
  return out;
}

// Somma dei benefici reali dei primi `anni` anni (anche frazionari).
export function totaleReale(serie, anni) {
  let t = 0;
  for (let i = 0; i < serie.length; i++) {
    const quota = Math.min(1, Math.max(0, anni - i));
    if (quota <= 0) break;
    t += serie[i].reale * quota;
  }
  return t;
}

// Anni di rientro di un investimento (euro di oggi) con flussi reali annui.
// Interpola dentro l'anno in cui il cumulato diventa positivo; null se non rientra.
export function rientroDa(costo, flussiReali) {
  if (!(costo > 0)) return null;
  let cum = -costo;
  for (let i = 0; i < flussiReali.length; i++) {
    const f = flussiReali[i];
    if (f > 0 && cum + f >= 0) return Math.round((i + -cum / f) * 10) / 10;
    cum += f;
  }
  return null;
}

// Rientro dell'impianto con le ipotesi sopra (solo benefici energetici).
export function rientroProiettato(costo, componenti, ip = IPOTESI) {
  return rientroDa(costo, serieBenefici(componenti, ip.anni, ip).map((r) => r.reale));
}

// Noleggio operativo: per ogni anno benefici energetici (che crescono) + deduzione
// fiscale − rata (fissa) finché dura il noleggio; poi solo i benefici.
export function proiezioneNoleggio({ componenti, costoAnnuoNoleggio = 0, deduzioneAnnua = 0, speseIstruttoria = 0, anniNoleggio = 0, anni = IPOTESI.anni, ip = IPOTESI }) {
  let cumulato = 0;
  let cumulatoNominale = 0;
  let cumulatoAlTermine = 0;
  const righe = [];
  for (let n = 1; n <= anni; n++) {
    const b = beneficiAnno(componenti, n, ip);
    const inNoleggio = n <= anniNoleggio;
    const rata = inNoleggio ? costoAnnuoNoleggio : 0;
    const deduzione = inNoleggio ? deduzioneAnnua : 0;
    const istruttoria = n === 1 ? speseIstruttoria : 0; // una tantum, al primo anno
    const nominale = b.nominale + deduzione - rata - istruttoria;
    const reale = nominale * b.valore;
    cumulato += reale;
    cumulatoNominale += nominale;
    righe.push({ anno: n, benefici: b.nominale, deduzione, rata, istruttoria, nominale, reale, cumulato, cumulatoNominale });
    if (n === anniNoleggio) cumulatoAlTermine = cumulato;
  }
  if (!(anniNoleggio > 0) || anniNoleggio > anni) cumulatoAlTermine = null;
  return {
    righe,
    saldoAlTermine: cumulatoAlTermine,
    saldoFinale: righe.length ? righe[righe.length - 1].cumulato : 0,
    saldoFinaleNominale: righe.length ? righe[righe.length - 1].cumulatoNominale : 0,
  };
}

export const descrizioneIpotesi = (ip = IPOTESI) =>
  `Ipotesi: pannelli −${ip.degradoPct}% l'anno, tariffe energetiche +${ip.aumentoTariffePct}% l'anno, GSE +${ip.aumentoGsePct}% l'anno per ${ip.durataGseAnni} anni, CER fisso per ${ip.durataCerAnni} anni; importi in euro di oggi (svalutazione ${ip.svalutazionePct}% l'anno).`;

// Spesa energetica "senza impianto": cresce con le tariffe. Somma su `anni`
// anni, in euro di oggi (reale) e nominale.
export function spesaSenzaImpianto(spesaAnnuaNetta, anni = IPOTESI.anni, ip = IPOTESI) {
  let reale = 0;
  let nominale = 0;
  for (let n = 1; n <= anni; n++) {
    const f = fattori(n, ip);
    const v = (spesaAnnuaNetta || 0) * f.tariffe;
    nominale += v;
    reale += v * f.valore;
  }
  return { reale, nominale };
}

// Business Plan Immissione: anno per anno, fino a 20 anni (durata di GSE e CER).
//  - autoconsumo: kWh costanti (non calano) × prezzo dell'energia (+4%/anno)
//  - GSE: kWh ceduti × tariffa GSE (+1%/anno, solo i primi 20 anni)
//  - CER: 70% dell'energia ceduta × 0,07 €/kWh fisso, solo i primi 20 anni
//  - costi di gestione: 1% l'anno del valore dell'impianto (costante)
//  - flusso di cassa = risparmio + GSE + CER − costi
// Flussi in euro di quell'anno; il cumulato è in euro di oggi (svalutazione).
export const BUSINESS_PLAN = { anni: 20, quotaCerPct: 70, tariffaCer: 0.07, costiGestionePct: 1 };

export function businessPlanImmissione({
  produzioneKwh,
  autoconsumoKwh = 0, // kWh autoconsumati nel primo anno
  prezzoMedio,
  tariffaGse,
  costoImpianto = 0,
  immissioneTotale = false,
  opzioni = BUSINESS_PLAN,
  ip = IPOTESI,
}) {
  const anni = opzioni.anni;
  const autoc1 = immissioneTotale ? 0 : Math.min(Math.max(0, autoconsumoKwh), produzioneKwh);
  const ceduta1 = Math.max(0, produzioneKwh - autoc1);
  const costi = (costoImpianto || 0) * (opzioni.costiGestionePct / 100);
  let cumulato = -(costoImpianto || 0);
  let rientro = null;
  let totNominale = 0;
  const tot = { risparmio: 0, gse: 0, cer: 0, costi: 0, flusso: 0 };
  const righe = [];
  for (let n = 1; n <= anni; n++) {
    const f = fattori(n, ip);
    const kwhAutoc = autoc1; // costante: non cala col degrado
    const tarAutoc = prezzoMedio * f.tariffe;
    const risparmio = kwhAutoc * tarAutoc;
    const kwhGse = ceduta1 * f.degrado;
    const tarGse = tariffaGse * f.gse;
    const ricavoGse = kwhGse * tarGse;
    const kwhCer = kwhGse * (opzioni.quotaCerPct / 100);
    const tarCer = opzioni.tariffaCer * f.cer;
    const ricavoCer = kwhCer * tarCer;
    const flusso = risparmio + ricavoGse + ricavoCer - costi;
    const reale = flusso * f.valore;
    if (rientro === null && costoImpianto > 0 && reale > 0 && cumulato + reale >= 0) rientro = Math.round((n - 1 + -cumulato / reale) * 10) / 10;
    cumulato += reale;
    totNominale += flusso;
    tot.risparmio += risparmio; tot.gse += ricavoGse; tot.cer += ricavoCer; tot.costi += costi; tot.flusso += flusso;
    righe.push({ anno: n, kwhAutoc, tarAutoc, risparmio, kwhGse, tarGse, ricavoGse, kwhCer, tarCer, ricavoCer, costi, flusso, reale, cumulato });
  }
  return { righe, rientro, totali: tot, saldoFinale: cumulato, saldoFinaleNominale: totNominale - (costoImpianto || 0), costoImpianto: costoImpianto || 0, costiAnnui: costi };
}
