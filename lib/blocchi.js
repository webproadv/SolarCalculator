// Posa manuale dei moduli a "blocchi": ogni blocco è una griglia di colonne × file
// di moduli uguali, con una direzione di faccia, piazzata a mano sul tetto.
//
// blocco = {
//   id, origine: [lng, lat]   centro del primo modulo (fila 0, colonna 0)
//   az        direzione verso cui guardano i moduli (bussola: 0 = Nord, 180 = Sud)
//   cols, righe              colonne lungo la fila, file una dietro l'altra
//   portrait                 true = modulo verticale (lato lungo sulla pendenza)
//   gapM                     distanza tra moduli della stessa fila
//   filaM                    spazio libero tra una fila e la successiva (in pianta)
//   tilt                     inclinazione (moduli su tetto piano o pendenza falda)
//   tipo                     "piano" | "falda"
//   esclusi: ["riga:colonna"] moduli tolti a mano
// }
// Tutti i calcoli sono in metri sul piano locale (x = Est, y = Nord).

import { lngLatToLocale, localeToLngLat, puntoInPoligono, interfilaM, MODULO } from "./roofLayout.js";

const DEG = Math.PI / 180;
export const MAX_COLONNE = 200;
export const MAX_FILE = 100;

const norm360 = (a) => ((a % 360) + 360) % 360;
const diffAng = (a, b) => {
  const d = Math.abs(norm360(a) - norm360(b));
  return d > 180 ? 360 - d : d;
};
const limita = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const piu = (p, v, k) => ({ x: p.x + v.x * k, y: p.y + v.y * k });

// f = verso di faccia, d = verso il "dietro", u = lungo la fila (Est quando si guarda a Sud)
export function assi(az) {
  const f = { x: Math.sin(az * DEG), y: Math.cos(az * DEG) };
  return { f, d: { x: -f.x, y: -f.y }, u: { x: -f.y, y: f.x } };
}

export function misure(b, modulo = MODULO) {
  const du = b.portrait ? modulo.larghezzaM : modulo.lunghezzaM;
  const slant = b.portrait ? modulo.lunghezzaM : modulo.larghezzaM;
  const prof = slant * Math.cos(limita(b.tilt || 0, 0, 80) * DEG);
  return { du, slant, prof, passoU: du + b.gapM, passoV: prof + b.filaM };
}

// Distanza tra le file proposta: su falda solo i morsetti, su piano quella anti-ombra.
export function filaProposta({ tipo, tilt, portrait }, modulo, latitudine) {
  if (tipo !== "piano") return 0.02;
  const slant = portrait ? modulo.lunghezzaM : modulo.larghezzaM;
  return Math.round(interfilaM({ slantM: slant, tiltDeg: tilt, latitudine }) * 100) / 100;
}

const chiave = (r, c) => `${r}:${c}`;

function centroModulo(b, m, centro, r, c) {
  const o = lngLatToLocale(centro, b.origine);
  const { u, d } = assi(b.az);
  return piu(piu(o, u, c * m.passoU), d, r * m.passoV);
}

function rettangolo(c, u, f, du, prof) {
  const a = du / 2;
  const b = prof / 2;
  return [
    piu(piu(c, u, -a), f, -b),
    piu(piu(c, u, a), f, -b),
    piu(piu(c, u, a), f, b),
    piu(piu(c, u, -a), f, b),
  ];
}

// Tutte le posizioni della griglia (anche quelle tolte, con escluso = true)
export function moduliBlocco(b, modulo, centro) {
  const m = misure(b, modulo);
  const { u, f } = assi(b.az);
  const tolti = new Set(b.esclusi || []);
  const lista = [];
  for (let r = 0; r < b.righe; r++) {
    for (let c = 0; c < b.cols; c++) {
      const p = centroModulo(b, m, centro, r, c);
      lista.push({ r, c, cx: p.x, cy: p.y, angoli: rettangolo(p, u, f, m.du, m.prof), escluso: tolti.has(chiave(r, c)) });
    }
  }
  return lista;
}

export function contaModuli(b) {
  const tolti = (b.esclusi || []).filter((k) => {
    const [r, c] = k.split(":").map(Number);
    return r < b.righe && c < b.cols;
  }).length;
  return b.cols * b.righe - tolti;
}

// Centro, mezze dimensioni e contorno del blocco intero
export function ingombro(b, modulo, centro) {
  const m = misure(b, modulo);
  const { u, d, f } = assi(b.az);
  const larg = (b.cols - 1) * m.passoU + m.du;
  const prof = (b.righe - 1) * m.passoV + m.prof;
  const o = lngLatToLocale(centro, b.origine);
  const c = piu(piu(o, u, ((b.cols - 1) * m.passoU) / 2), d, ((b.righe - 1) * m.passoV) / 2);
  return { centro: c, larg, prof, contorno: rettangolo(c, u, f, larg, prof) };
}

export function trasla(b, dx, dy, centro) {
  const o = lngLatToLocale(centro, b.origine);
  return { ...b, origine: localeToLngLat(centro, { x: o.x + dx, y: o.y + dy }) };
}

// Ruota il blocco di `gradi` (orario) attorno al proprio centro
export function ruota(b, gradi, modulo, centro) {
  const m = misure(b, modulo);
  const c = ingombro(b, modulo, centro).centro;
  const az = norm360(b.az + gradi);
  const { u, d } = assi(az);
  const o = piu(piu(c, u, -((b.cols - 1) * m.passoU) / 2), d, -((b.righe - 1) * m.passoV) / 2);
  return { ...b, az, origine: localeToLngLat(centro, o) };
}

// Aggiunge (n > 0) o toglie (n < 0) colonne/file su un lato, tenendo fermi gli altri moduli
export function estendi(b, lato, n, modulo, centro) {
  const m = misure(b, modulo);
  const { u, d } = assi(b.az);
  const orizzontale = lato === "sinistra" || lato === "destra";
  const attuali = orizzontale ? b.cols : b.righe;
  const nuove = limita(attuali + n, 1, orizzontale ? MAX_COLONNE : MAX_FILE);
  const delta = nuove - attuali;
  if (!delta) return b;
  let origine = lngLatToLocale(centro, b.origine);
  let dr = 0;
  let dc = 0;
  if (lato === "sinistra") { origine = piu(origine, u, -delta * m.passoU); dc = delta; }
  if (lato === "avanti") { origine = piu(origine, d, -delta * m.passoV); dr = delta; }
  const cols = orizzontale ? nuove : b.cols;
  const righe = orizzontale ? b.righe : nuove;
  const esclusi = (b.esclusi || [])
    .map((k) => k.split(":").map(Number))
    .map(([r, c]) => [r + dr, c + dc])
    .filter(([r, c]) => r >= 0 && c >= 0 && r < righe && c < cols)
    .map(([r, c]) => chiave(r, c));
  return { ...b, cols, righe, esclusi, origine: localeToLngLat(centro, origine) };
}

// Copia del blocco a fianco sul lato scelto, a `distanzaM` dal suo bordo
export function replica(b, lato, distanzaM, modulo, centro) {
  const { u, d } = assi(b.az);
  const { larg, prof } = ingombro(b, modulo, centro);
  const orizzontale = lato === "sinistra" || lato === "destra";
  const verso = lato === "destra" || lato === "dietro" ? 1 : -1;
  const passo = (orizzontale ? larg : prof) + distanzaM;
  const v = orizzontale ? u : d;
  const copia = trasla(b, v.x * passo * verso, v.y * passo * verso, centro);
  return { ...copia, esclusi: [...(b.esclusi || [])] };
}

export function alterna(b, r, c) {
  const k = chiave(r, c);
  const tolti = new Set(b.esclusi || []);
  if (tolti.has(k)) tolti.delete(k);
  else tolti.add(k);
  return { ...b, esclusi: [...tolti] };
}

/**
 * Secondo clic del posizionamento: dalla posizione del primo modulo (p0) al puntatore (p1)
 * ricava direzione della fila e numero di moduli. Dei due versi di faccia possibili
 * (perpendicolari alla fila) si prende il più vicino ad azPreferito.
 * `azLati`: direzioni perpendicolari ai lati delle aree, a cui agganciarsi.
 */
export function filaDaPunti(p0, p1, parametri, modulo, centro, azPreferito = 180, azLati = [], soglia = 7) {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const lung = Math.hypot(dx, dy);
  const base = { ...parametri, righe: 1, esclusi: [] };
  const m = misure(base, modulo);
  let az = norm360(azPreferito);
  if (lung >= m.passoU * 0.5) {
    const direzione = Math.atan2(dx, dy) / DEG;
    const [a, b] = [norm360(direzione + 90), norm360(direzione - 90)];
    az = diffAng(a, azPreferito) <= diffAng(b, azPreferito) ? a : b;
  }
  let migliore = null;
  for (const l of azLati) {
    const dist = diffAng(l, az);
    if (dist <= soglia && (!migliore || dist < migliore.dist)) migliore = { az: norm360(l), dist };
  }
  if (migliore) az = migliore.az;
  const { u } = assi(az);
  const lungoFila = lung >= m.passoU * 0.5 ? dx * u.x + dy * u.y : 0;
  const cols = limita(1 + Math.round(Math.abs(lungoFila) / m.passoU), 1, MAX_COLONNE);
  const origine = lungoFila < 0 ? piu(p0, u, -(cols - 1) * m.passoU) : p0;
  return { ...base, az, cols, origine: localeToLngLat(centro, origine) };
}

// Terzo clic: dalla fila fissata al puntatore ricava quante file, davanti o dietro
export function fileDaPunto(fila, p, modulo, centro) {
  const m = misure(fila, modulo);
  const { d } = assi(fila.az);
  const o = lngLatToLocale(centro, fila.origine);
  const t = (p.x - o.x) * d.x + (p.y - o.y) * d.y;
  const n = limita(Math.round(Math.abs(t) / m.passoV), 0, MAX_FILE - 1);
  const origine = t < 0 ? piu(o, d, -n * m.passoV) : o;
  return { ...fila, righe: n + 1, origine: localeToLngLat(centro, origine) };
}

// Direzioni perpendicolari ai lati di un poligono (per l'aggancio)
export function azimutDeiLati(poligono) {
  const out = [];
  for (let i = 0; i < poligono.length; i++) {
    const a = poligono[i];
    const b = poligono[(i + 1) % poligono.length];
    if (Math.hypot(b.x - a.x, b.y - a.y) < 2) continue;
    const dir = Math.atan2(b.x - a.x, b.y - a.y) / DEG;
    out.push(norm360(dir + 90), norm360(dir - 90));
  }
  return out;
}

// Due quadrilateri convessi si sovrappongono (teorema degli assi separatori)
function sovrapposti(a, b) {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const q = poly[(i + 1) % poly.length];
      const nx = -(q.y - poly[i].y);
      const ny = q.x - poly[i].x;
      const l = Math.hypot(nx, ny) || 1;
      let aMin = Infinity, aMax = -Infinity, bMin = Infinity, bMax = -Infinity;
      for (const p of a) { const v = (p.x * nx + p.y * ny) / l; aMin = Math.min(aMin, v); aMax = Math.max(aMax, v); }
      for (const p of b) { const v = (p.x * nx + p.y * ny) / l; bMin = Math.min(bMin, v); bMax = Math.max(bMax, v); }
      if (aMax <= bMin + 0.01 || bMax <= aMin + 0.01) return false; // 1 cm di tolleranza
    }
  }
  return true;
}

// Il modulo è "dentro" il poligono se lo sono i suoi angoli, tirati dentro di 2 cm
function dentro(mod, poly) {
  return mod.angoli.every((q) => {
    const dx = mod.cx - q.x;
    const dy = mod.cy - q.y;
    const k = 0.02 / (Math.hypot(dx, dy) || 1);
    return puntoInPoligono({ x: q.x + dx * k, y: q.y + dy * k }, poly);
  });
}

/**
 * Riepilogo di tutti i blocchi.
 * aree: [{ poligono, ostacoli }] in metri locali (possono essere nessuna).
 * Ogni modulo presente riporta: areaIdx (-1 se fuori), sovrapposto, fuori, suOstacolo.
 */
export function analizzaBlocchi(blocchi, modulo, centro, aree = []) {
  const moduli = [];
  blocchi.forEach((b, i) => {
    for (const q of moduliBlocco(b, modulo, centro)) {
      if (q.escluso) continue;
      const areaIdx = aree.findIndex((a) => puntoInPoligono({ x: q.cx, y: q.cy }, a.poligono));
      moduli.push({
        ...q,
        blocco: i,
        az: b.az,
        tilt: b.tilt,
        portrait: b.portrait,
        areaIdx,
        fuori: aree.length > 0 && !aree.some((a) => dentro(q, a.poligono)),
        suOstacolo: aree.some((a) => (a.ostacoli || []).some((o) => sovrapposti(q.angoli, o))),
        sovrapposto: false,
      });
    }
  });
  const raggio = Math.hypot(modulo.lunghezzaM, modulo.larghezzaM);
  const ordinati = moduli.slice().sort((a, b) => a.cx - b.cx);
  for (let i = 0; i < ordinati.length; i++) {
    for (let j = i + 1; j < ordinati.length && ordinati[j].cx - ordinati[i].cx < raggio; j++) {
      const a = ordinati[i];
      const b = ordinati[j];
      if (a.blocco === b.blocco || Math.abs(a.cy - b.cy) >= raggio) continue;
      if (sovrapposti(a.angoli, b.angoli)) a.sovrapposto = b.sovrapposto = true;
    }
  }
  return {
    moduli,
    totale: moduli.length,
    sovrapposti: moduli.filter((q) => q.sovrapposto).length,
    fuori: moduli.filter((q) => q.fuori).length,
    suOstacolo: moduli.filter((q) => q.suOstacolo).length,
  };
}

/**
 * Porta il blocco entro `max` moduli. I moduli che cadono su `protetti` (quelli già
 * posati) restano; tra gli altri si tengono i più vicini a `vicinoA`, e le file o
 * colonne di bordo rimaste vuote si eliminano. null se non può restare nulla.
 */
export function entro(b, max, modulo, centro, { protetti = [], vicinoA = protetti } = {}) {
  if (contaModuli(b) <= max) return b;
  const lista = moduliBlocco(b, modulo, centro);
  const presso = (q, punti) => punti.reduce((d, p) => Math.min(d, Math.hypot(q.cx - p.x, q.cy - p.y)), Infinity);
  const attivi = lista.filter((q) => !q.escluso);
  const fissi = attivi.filter((q) => presso(q, protetti) < 0.05);
  const nuovi = attivi
    .filter((q) => !fissi.includes(q))
    .map((q) => ({ q, d: vicinoA.length ? Math.round(presso(q, vicinoA) * 100) : 0 }))
    .sort((a, z) => a.d - z.d || a.q.r - z.q.r || a.q.c - z.q.c);
  const posti = Math.max(0, max - fissi.length);
  if (!fissi.length && !posti) return null;
  let out = { ...b, esclusi: [...(b.esclusi || []), ...nuovi.slice(posti).map(({ q }) => chiave(q.r, q.c))] };
  const vuoto = (lato) => {
    const orizzontale = lato === "sinistra" || lato === "destra";
    const indice = lato === "sinistra" || lato === "avanti" ? 0 : (orizzontale ? out.cols : out.righe) - 1;
    const tolti = new Set(out.esclusi);
    return Array.from({ length: orizzontale ? out.righe : out.cols }, (_, i) => (orizzontale ? chiave(i, indice) : chiave(indice, i))).every((k) => tolti.has(k));
  };
  for (const lato of ["destra", "sinistra", "dietro", "avanti"]) {
    while ((lato === "destra" || lato === "sinistra" ? out.cols : out.righe) > 1 && vuoto(lato)) out = estendi(out, lato, -1, modulo, centro);
  }
  return out;
}

// centri dei moduli presenti, per usarli come riferimento in `entro`
export const centriModuli = (b, modulo, centro) =>
  moduliBlocco(b, modulo, centro).filter((q) => !q.escluso).map((q) => ({ x: q.cx, y: q.cy }));
