// Sezione F — Vendita energia in modalità PPA.
//
// Il cliente non paga l'impianto: lo installiamo a nostre spese e gli vendiamo
// l'energia a tariffa fissa per N anni.
//
//   Da recuperare      = costo effettivo impianto − anticipo
//   Ricavo vendita     = kWh F1 vendibili (mese per mese MIN(produzione, consumo F1)) × tariffa fissa
//   Ricavo GSE         = (produzione totale − kWh F1 venduti) × tariffa GSE
//   Ricavo annuo       = Ricavo vendita + Ricavo GSE
//   Rientro (anni)     = Da recuperare ÷ Ricavo annuo
//   Ricavo totale      = Ricavo annuo × durata accordo
//   Guadagno netto     = Ricavo totale − Da recuperare
//   Ritorno totale     = ((Ricavo totale ÷ costo effettivo impianto) − 1) × 100
//   Ritorno annuo      = Ritorno totale ÷ anni dell'accordo
//
// Due modalità, intercambiabili:
//   modo 1: si fissa la tariffa → si calcolano gli anni di rientro
//   modo 2: si fissano gli anni di rientro → si calcola la tariffa necessaria
//           tariffa = (Da recuperare ÷ anni − Ricavo GSE annuo) ÷ kWh F1
//
// NOTA: i ricavi non sono costanti. Con le ipotesi di lib/proiezione.js (pannelli
// −0,5% l'anno, GSE +1% l'anno per 20 anni, tariffa PPA fissa, euro di oggi con
// svalutazione 1,5%) "ricavo annuo" è quello del primo anno, mentre ricavo totale,
// rientro e tariffa necessaria sono calcolati sommando i ricavi anno per anno.
//
// Funzioni pure, nessuna dipendenza dal resto dell'app.

// Obiettivi della "configurazione ottimale" (impostata in automatico quando si
// inserisce il costo effettivo dell'impianto; poi tutto resta modificabile).
export const PPA_TARGET = {
  risparmioClientePct: 25, // risparmio annuo in bolletta del cliente: ALMENO questo (% della spesa annua netta)
  margineNettoPct: 50, // guadagno netto ÷ costo effettivo, a fine accordo
  paybackMaxAnni: 3, // rientro massimo
  tariffaMin: 0.2, // €/kWh: forchetta ideale di vendita (0,20–0,22). Solo il tetto è vincolante:
  tariffaMax: 0.22, // per garantire il 25% di risparmio la tariffa può scendere anche sotto 0,20.
};

export const PPA_DEFAULTS = {
  tariffaGse: 0.11, // €/kWh sull'energia non autoconsumata in F1
  durataAnni: 5,
  anniRientro: 2.5, // obiettivo: rientro in metà della durata
};

import { IPOTESI, fattori } from "./proiezione";

// Fattori cumulati su T anni (anche frazionari), in euro di oggi:
//   F = kWh F1 venduti × degrado × valore   (moltiplicati per la tariffa PPA, fissa)
//   G = ricavo GSE annuo × degrado × aumento GSE × valore (GSE +1%/anno, per 20 anni)
function cumulati(T, f1, ricavoGseAnnuo, ip) {
  let F = 0;
  let G = 0;
  for (let k = 1; k <= Math.ceil(T - 1e-9); k++) {
    const q = Math.min(1, T - (k - 1));
    const f = fattori(k, ip);
    F += q * f1 * f.degrado * f.valore;
    G += q * ricavoGseAnnuo * f.degrado * f.gse * f.valore;
  }
  return { F, G };
}

// Anni necessari perché t·F(T) + G(T) raggiunga `daRecuperare` (Infinity se non succede entro 40 anni).
function anniPerRecuperare(daRecuperare, t, f1, ricavoGseAnnuo, ip) {
  if (!(daRecuperare > 0)) return 0;
  let cum = 0;
  for (let k = 1; k <= 40; k++) {
    const f = fattori(k, ip);
    const r = (t * f1 * f.degrado + ricavoGseAnnuo * f.degrado * f.gse) * f.valore;
    if (r > 0 && cum + r >= daRecuperare) return k - 1 + (daRecuperare - cum) / r;
    cum += r;
  }
  return Infinity;
}

// Costo fisso annuo (es. assicurazione) sommato su T anni (anche frazionari), in euro di oggi.
function costoFissoReale(T, annuo, ip) {
  if (!(annuo > 0) || !(T > 0)) return 0;
  let s = 0;
  for (let k = 1; k <= Math.ceil(T - 1e-9); k++) {
    s += Math.min(1, T - (k - 1)) * annuo * fattori(k, ip).valore;
  }
  return s;
}

const n = (v) => {
  const x = typeof v === "string" ? Number(v.replace(",", ".")) : Number(v);
  return Number.isFinite(x) ? x : 0;
};

export function calcolaPpa({
  modo = 2, // 1 = tariffa → anni; 2 = anni → tariffa
  costo,
  anticipo,
  tariffa, // €/kWh (usata in modo 1)
  durata, // anni accordo
  anniRientro, // anni (usati in modo 2)
  tariffaGse = PPA_DEFAULTS.tariffaGse,
  f1Kwh, // kWh F1 vendibili: somma mensile di MIN(produzione, F1 bolletta)
  immessoKwh, // produzione totale − kWh F1 venduti
  prezzoAttuale = 0, // €/kWh pagato oggi dal cliente (riferimento)
  energiaF23Kwh = 0, // energia diurna F2/F3 vendibile in più (NON entra nei calcoli principali)
  spesaAnnuaNetta = 0, // spesa annua in bolletta ATTUALE, IVA esclusa (x)
  bollettaDopoPpaAnnua = null, // bolletta residua annua a PPA scaduto, impianto del cliente
  assicurazioneAnnua = 0, // € l'anno a carico nostro per tutta la durata: voce a parte, riduce margine e guadagno (non il rientro)
  ip = IPOTESI, // degrado pannelli, aumento tariffe, GSE, svalutazione (lib/proiezione.js)
}) {
  const costoN = Math.max(0, n(costo));
  const anticipoN = Math.max(0, n(anticipo));
  const durataN = Math.max(0.5, n(durata) || PPA_DEFAULTS.durataAnni);
  const f1 = Math.max(0, n(f1Kwh));
  const immesso = Math.max(0, n(immessoKwh));
  const gse = Math.max(0, n(tariffaGse));

  const daRecuperare = Math.max(0, costoN - anticipoN);
  const ricavoGseAnnuo = immesso * gse;

  // Ricavi nel tempo: la tariffa PPA è fissa, ma i kWh venduti calano col degrado
  // dei pannelli e il GSE cresce del 4% l'anno. Tutto in euro di oggi.
  let tariffaN;
  let anni;
  if (modo === 1) {
    tariffaN = Math.max(0, n(tariffa));
    anni = anniPerRecuperare(daRecuperare, tariffaN, f1, ricavoGseAnnuo, ip);
  } else {
    anni = Math.max(0.1, n(anniRientro) || PPA_DEFAULTS.anniRientro);
    const c = cumulati(anni, f1, ricavoGseAnnuo, ip);
    tariffaN = c.F > 0 ? Math.max(0, (daRecuperare - c.G) / c.F) : 0;
    // Se il solo GSE basta già a rientrare prima degli anni scelti, la tariffa
    // non può scendere sotto zero: il rientro reale è quello del solo GSE.
    if (c.F > 0 && daRecuperare - c.G < 0 && ricavoGseAnnuo > 0) anni = anniPerRecuperare(daRecuperare, 0, f1, ricavoGseAnnuo, ip);
  }

  const cN = cumulati(durataN, f1, ricavoGseAnnuo, ip);
  const ricavoVenditaAnnuo = f1 * tariffaN; // primo anno
  const ricavoAnnuo = ricavoVenditaAnnuo + ricavoGseAnnuo; // primo anno
  const ricavoVenditaTotale = tariffaN * cN.F;
  const ricavoGseTotale = cN.G;
  const ricavoTotale = ricavoVenditaTotale + ricavoGseTotale; // euro di oggi
  // Assicurazione: costo annuo fisso per tutta la durata (euro di oggi), voce separata dal costo impianto.
  const assicurazioneAnnuaN = Math.max(0, n(assicurazioneAnnua));
  const assicurazioneTotale = costoFissoReale(durataN, assicurazioneAnnuaN, ip);
  const guadagnoNettoLordo = ricavoTotale - daRecuperare; // prima dell'assicurazione
  const guadagnoNetto = guadagnoNettoLordo - assicurazioneTotale;
  const rientraInDurata = Number.isFinite(anni) && anni <= durataN + 1e-9;
  const anniGuadagno = rientraInDurata ? durataN - anni : 0;

  // Tariffa minima per rientrare esattamente entro la durata dell'accordo.
  const tariffaMinima = cN.F > 0 ? Math.max(0, (daRecuperare - cN.G) / cN.F) : 0;

  const prezzo = Math.max(0, n(prezzoAttuale));
  const scontoPct = prezzo > 0 ? ((prezzo - tariffaN) / prezzo) * 100 : null;
  const risparmioAnnuoCliente = prezzo > 0 ? (prezzo - tariffaN) * f1 : null;

  // Risparmio in bolletta del cliente sulla quota di energia che gli vendiamo
  // (kWh F1 venduti): differenza tra prezzo attuale e tariffa PPA.
  // Come % sul totale bolletta = risparmio annuo ÷ spesa annua netta.
  const spesaNetta = Math.max(0, n(spesaAnnuaNetta));
  // Spesa del cliente: oggi (x) → durante il PPA (y = x − risparmio sull'energia
  // F1 che compra da noi) → dopo il PPA (bolletta residua, impianto suo).
  // Risparmio % annuo = (x − y) ÷ x.
  const haSpesa = risparmioAnnuoCliente != null && spesaNetta > 0;
  // Serie annua lato cliente: la spesa "senza impianto" cresce con le tariffe;
  // durante il PPA il cliente paga la tariffa fissa sui kWh F1 (che calano col
  // degrado); dopo il PPA l'impianto è suo e il suo risparmio cala col degrado.
  const dopoN = bollettaDopoPpaAnnua != null && Number.isFinite(Number(bollettaDopoPpaAnnua)) ? Math.max(0, Number(bollettaDopoPpaAnnua)) : null;
  const serieCliente = [];
  if (haSpesa) {
    let cumSenza = 0;
    let cumCon = 0;
    const anniSerie = Math.max(IPOTESI.anni, Math.ceil(durataN));
    for (let k = 1; k <= anniSerie; k++) {
      const f = fattori(k, ip);
      const senza = spesaNetta * f.tariffe;
      const inPpa = k <= durataN + 1e-9;
      let con;
      if (inPpa) {
        const risp = (prezzo * f.tariffe - tariffaN) * f1 * f.degrado;
        con = senza - risp;
      } else {
        con = f.tariffe * (spesaNetta - (dopoN != null ? (spesaNetta - dopoN) * f.degrado : 0));
      }
      cumSenza += senza * f.valore;
      cumCon += con * f.valore;
      serieCliente.push({ anno: k, inPpa, senza, con, risparmio: senza - con, cumSenza, cumCon, cumRisparmio: cumSenza - cumCon });
    }
  }
  const sulPpa = serieCliente.filter((r) => r.inPpa);
  const sommaReale = (arr, key) => arr.reduce((t, r) => t + r[key] * fattori(r.anno, ip).valore, 0);
  const risparmioTotaleClienteProiettato = haSpesa ? sommaReale(sulPpa, "risparmio") : null;
  const spesaDuranteTotaleProiettata = haSpesa ? sommaReale(sulPpa, "con") : null;
  const spesaSenzaTotaleProiettata = haSpesa ? sommaReale(sulPpa, "senza") : null;
  const spesaDuranteAnnua = haSpesa ? spesaNetta - risparmioAnnuoCliente : null;
  const risparmioSuTotalePct = haSpesa ? ((spesaNetta - spesaDuranteAnnua) / spesaNetta) * 100 : null;
  const dopo = bollettaDopoPpaAnnua != null && Number.isFinite(Number(bollettaDopoPpaAnnua)) ? Math.max(0, Number(bollettaDopoPpaAnnua)) : null;
  const risparmioDopoPct = dopo != null && spesaNetta > 0 ? ((spesaNetta - dopo) / spesaNetta) * 100 : null;

  // Guadagno aggiuntivo "a parte": energia diurna in F2/F3 × nostra tariffa
  // di vendita meno GSE. Volutamente escluso da rientro, ricavi, ROI e guadagno netto.
  const f23 = Math.max(0, n(energiaF23Kwh));
  // Gli stessi kWh sono già pagati dal GSE nei calcoli principali (rientrano
  // nell'immissione): qui si valorizza solo la differenza (tariffa vendita − GSE).
  const margineF23 = tariffaN - gse;
  // Sotto la tariffa GSE non si venderebbe: nessun guadagno aggiuntivo (mai negativo).
  const extraF23Annuo = f23 * Math.max(0, margineF23);

  return {
    modo,
    durata: durataN,
    daRecuperare,
    tariffa: tariffaN,
    anniRientro: anni,
    rientraInDurata,
    anniGuadagno,
    ricavoVenditaAnnuo,
    ricavoGseAnnuo,
    ricavoAnnuo,
    ricavoVenditaTotale,
    ricavoGseTotale,
    ricavoTotale,
    costo: costoN,
    anticipo: anticipoN,
    guadagnoNetto,
    // Ritorno totale = (((ricavo totale + anticipo incassato) ÷ costo effettivo impianto) − 1) × 100
    // (senza anticipo coincide con ((ricavo totale ÷ spese) − 1) × 100; con anticipo = margine finale)
    // Ritorno annuo  = ritorno totale ÷ anni dell'accordo
    roiTotalePct: costoN > 0 ? ((ricavoTotale + anticipoN - assicurazioneTotale) / costoN - 1) * 100 : null,
    roiAnnuoPct: costoN > 0 ? (((ricavoTotale + anticipoN - assicurazioneTotale) / costoN - 1) * 100) / durataN : null,
    assicurazioneAnnua: assicurazioneAnnuaN,
    assicurazioneTotale,
    guadagnoNettoLordo,
    guadagnoNettoPct: costoN > 0 ? (guadagnoNetto / costoN) * 100 : null,
    tariffaMinima,
    // saldo cumulato dell'investimento dopo t anni (euro di oggi, con degrado e GSE +1%)
    cumulatoAl: (t) => {
      const c = cumulati(Math.max(0, t), f1, ricavoGseAnnuo, ip);
      return -daRecuperare + tariffaN * c.F + c.G;
    },
    scontoPct,
    risparmioAnnuoCliente,
    risparmioTotaleCliente: risparmioTotaleClienteProiettato,
    spesaSenzaTotale: spesaSenzaTotaleProiettata,
    serieCliente,
    risparmioCliente25: serieCliente.length ? serieCliente[Math.min(IPOTESI.anni, serieCliente.length) - 1].cumRisparmio : null,
    risparmioSuTotalePct,
    risparmioBollettaPct: risparmioSuTotalePct,
    spesaAnnuaNetta: spesaNetta,
    spesaDuranteAnnua,
    spesaDuranteTotale: spesaDuranteTotaleProiettata,
    spesaDopoAnnua: dopo,
    risparmioDopoPct,
    extraF23Kwh: f23,
    extraF23Annuo,
    extraF23Totale: extraF23Annuo * cumulati(durataN, 1, 0, ip).F,
    extraF23Margine: margineF23, // €/kWh = tariffa di vendita − tariffa GSE
    f1Kwh: f1,
    immessoKwh: immesso,
    tariffaGse: gse,
  };
}

// Configurazione ottimale: tariffa + anticipo che portano agli obiettivi PPA_TARGET.
//  1) tariffa: la PIÙ ALTA che garantisce al cliente almeno il 25% di risparmio in bolletta
//       risparmio € = (prezzo attuale − tariffa) × kWh F1 venduti ≥ 25% × spesa annua netta
//       → tariffa = prezzo attuale − 25% × spesa ÷ kWh F1   (arrotondata per difetto, mai < 0)
//     con tetto 0,22 €/kWh (sopra non serve salire: il risparmio sarebbe già > 25%).
//  2) anticipo: l'anticipo minimo del cliente che, con quella tariffa, porta insieme
//     margine finale ≥ 50% e rientro ≤ 3 anni (arrotondato per eccesso a 100 €):
//       margine:  R·N − (C − A) − Ass ≥ 50% · C   →  A ≥ 1,5·C − R·N + Ass   (Ass = assicurazione totale, 0 se non c'è)
//       rientro:  (C − A) ÷ R ≤ 3           →  A ≥ C − 3·R
//     (C costo, R ricavo annuo, N durata). Mai oltre il costo dell'impianto.
export function configurazioneOttimale({
  costo,
  durata,
  f1Kwh,
  immessoKwh,
  prezzoAttuale,
  spesaAnnuaNetta,
  tariffaGse = PPA_DEFAULTS.tariffaGse,
  assicurazioneAnnua = 0, // come in calcolaPpa: il margine obiettivo è al netto dell'assicurazione
  target = PPA_TARGET,
  ip = IPOTESI,
}) {
  const C = Math.max(0, n(costo));
  const N = Math.max(0.5, n(durata) || PPA_DEFAULTS.durataAnni);
  const assTot = costoFissoReale(N, Math.max(0, n(assicurazioneAnnua)), ip);
  const f1 = Math.max(0, n(f1Kwh));
  const immesso = Math.max(0, n(immessoKwh));
  const gse = Math.max(0, n(tariffaGse));
  const prezzo = Math.max(0, n(prezzoAttuale));
  const spesa = Math.max(0, n(spesaAnnuaNetta));

  const haDati = prezzo > 0 && spesa > 0 && f1 > 0;
  const tariffaDaRisparmio = haDati ? prezzo - ((target.risparmioClientePct / 100) * spesa) / f1 : (target.tariffaMin + target.tariffaMax) / 2;
  const tariffa = Math.floor(Math.min(target.tariffaMax, Math.max(0, tariffaDaRisparmio)) * 1000 + 1e-9) / 1000;

  // Ricavi in euro di oggi con degrado e GSE +1%: R·N diventa il ricavo totale
  // sulla durata, 3·R il ricavo cumulato nei primi 3 anni.
  const R = f1 * tariffa + immesso * gse; // primo anno
  const ricavoSu = (T) => {
    const c = cumulati(T, f1, immesso * gse, ip);
    return tariffa * c.F + c.G;
  };
  const Rtot = ricavoSu(N);
  const aMargine = (target.margineNettoPct / 100 + 1) * C - Rtot + assTot;
  const aPayback = C - ricavoSu(target.paybackMaxAnni);
  let anticipo = Math.max(0, aMargine, aPayback);
  anticipo = Math.min(C, Math.ceil(anticipo / 100) * 100);
  if (!Number.isFinite(anticipo) || anticipo < 0) anticipo = 0;

  const risparmioPct = haDati ? ((prezzo - tariffa) * f1 / spesa) * 100 : null;
  const margine = C > 0 ? ((Rtot - (C - anticipo) - assTot) / C) * 100 : null;
  const payback = R > 0 ? anniPerRecuperare(C - anticipo, tariffa, f1, immesso * gse, ip) : Infinity;
  return {
    tariffa,
    anticipo,
    ricavoAnnuo: R,
    risparmioPct,
    margine,
    payback,
    // true se tutti e tre gli obiettivi sono centrati (altrimenti i riquadri in pagina lo segnalano)
    raggiunto:
      (risparmioPct == null || risparmioPct >= target.risparmioClientePct - 0.05) &&
      margine != null && margine >= target.margineNettoPct - 0.05 &&
      payback <= target.paybackMaxAnni + 0.005,
  };
}
