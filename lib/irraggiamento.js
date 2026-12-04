// Irradiazione sui tetti (lato client): decodifica, scala colori, immagine da
// stendere sulla mappa, valore in un punto e media in un'area.
// Coordinate locali in metri (x = Est, y = Nord) centrate sul sito.

import { puntoInPoligono } from "./roofLayout.js";

export function decodificaFlusso(r) {
  const bin = atob(r.valoriB64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { ...r, valoriB64: undefined, valori: new Int16Array(bytes.buffer, 0, r.n * r.n) };
}

// Estremi della scala: 5° e 98° percentile dei pixel di tetto (di tutti, se non ce ne sono).
export function scalaFlusso(f) {
  let v = Array.from(f.valori).filter((x) => x > 0);
  if (v.length < 50) v = Array.from(f.valori).filter((x) => x !== 0).map(Math.abs);
  v.sort((a, b) => a - b);
  const q = (p) => v[Math.min(v.length - 1, Math.floor(v.length * p))] || 0;
  const min = Math.floor(q(0.05) / 10) * 10;
  return { min, max: Math.max(min + 10, Math.ceil(q(0.98) / 10) * 10) };
}

export const COLORI_FLUSSO = [[20, 11, 52], [132, 32, 150], [229, 70, 30], [254, 180, 0], [255, 248, 205]];

export function colore(t) {
  const k = Math.max(0, Math.min(1, t)) * (COLORI_FLUSSO.length - 1);
  const i = Math.min(COLORI_FLUSSO.length - 2, Math.floor(k));
  const u = k - i;
  return COLORI_FLUSSO[i].map((c, j) => Math.round(c + (COLORI_FLUSSO[i + 1][j] - c) * u));
}

// Pixel RGBA (n × n, riga 0 = Nord).
export function pixelFlusso(f, scala, soloTetti = true) {
  const out = new Uint8ClampedArray(f.n * f.n * 4);
  for (let k = 0; k < f.valori.length; k++) {
    const v = f.valori[k];
    if (v === 0 || (soloTetti && v < 0)) continue;
    const [r, g, b] = colore((Math.abs(v) - scala.min) / (scala.max - scala.min));
    out.set([r, g, b, 235], k * 4);
  }
  return out;
}

const indice = (f, x, y) => {
  const i = Math.floor((x + f.estensioneM) / f.passoM);
  const j = Math.floor((f.estensioneM - y) / f.passoM);
  return i < 0 || j < 0 || i >= f.n || j >= f.n ? -1 : j * f.n + i;
};

// kWh/kW/anno nel punto (null se manca il dato)
export function valoreIn(f, x, y) {
  const k = indice(f, x, y);
  return k < 0 || f.valori[k] === 0 ? null : Math.abs(f.valori[k]);
}

// Media dei pixel dentro il poligono, esclusi gli ostacoli (null se coperto meno di metà).
export function mediaInArea(f, poligono, ostacoli = []) {
  const xs = poligono.map((p) => p.x);
  const ys = poligono.map((p) => p.y);
  let somma = 0;
  let validi = 0;
  let totali = 0;
  const passo = f.passoM;
  for (let y = Math.min(...ys) + passo / 2; y < Math.max(...ys); y += passo) {
    for (let x = Math.min(...xs) + passo / 2; x < Math.max(...xs); x += passo) {
      const p = { x, y };
      if (!puntoInPoligono(p, poligono) || ostacoli.some((o) => puntoInPoligono(p, o))) continue;
      totali++;
      const v = valoreIn(f, x, y);
      if (v !== null) { somma += v; validi++; }
    }
  }
  return validi && validi >= totali / 2 ? Math.round(somma / validi) : null;
}

// Nome del verso per l'orientamento dell'app (0 = Sud, +90 = Ovest, −90 = Est)
export function nomeVerso(orient) {
  const nomi = ["Sud", "Sud-Ovest", "Ovest", "Nord-Ovest", "Nord", "Nord-Est", "Est", "Sud-Est"];
  return nomi[((Math.round(orient / 45) % 8) + 8) % 8];
}
