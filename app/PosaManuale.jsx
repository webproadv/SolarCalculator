"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { lngLatToLocale, localeToLngLat, puntoInPoligono, POSA_DEFAULT } from "../lib/roofLayout";
import {
  assi, misure, filaProposta, moduliBlocco, contaModuli, ingombro, trasla, ruota, estendi, replica, alterna,
  filaDaPunti, fileDaPunto, azimutDeiLati, analizzaBlocchi,
} from "../lib/blocchi";

// "Posiziona i moduli a mano": il commerciale piazza i moduli sul tetto a blocchi.
//   1° clic: primo modulo · 2° clic: lunghezza e direzione della fila · 3° clic: numero di file.
// Il blocco poi si trascina, si allarga con le maniglie "+", si replica, si ruota.
// Blocchi e parametri stanno in `posa.blocchi` e `posa.parametri`.

export const LAYER_MANUALE = ["man-fill", "man-line", "man-ante-fill", "man-ante-line", "man-bordo", "man-maniglie", "man-maniglie-testo"];
// strati di sole indicazioni di lavoro: si nascondono quando si salva la pianta per il PDF
export const LAYER_MANUALE_GUIDE = ["man-ante-fill", "man-ante-line", "man-bordo", "man-maniglie", "man-maniglie-testo"];

const vuoto = { type: "FeatureCollection", features: [] };
const collezione = (features) => ({ type: "FeatureCollection", features });
const LATI = ["sinistra", "destra", "avanti", "dietro"];
const MANIGLIA_M = 1.6; // distanza delle maniglie dal bordo del blocco
const MAX_STORIA = 50;

let contatore = 1;
const nuovoId = () => `b${Date.now().toString(36)}${contatore++}`;

export function parametriIniziali(salvati, modulo, latitudine, tiltForm) {
  const base = {
    tipo: "piano",
    portrait: true,
    gapM: POSA_DEFAULT.gapM,
    tilt: Number.isFinite(tiltForm) ? tiltForm : 10,
  };
  const p = { ...base, ...(salvati || {}) };
  if (!Number.isFinite(p.filaM)) p.filaM = filaProposta(p, modulo, latitudine);
  return p;
}

const soloParametri = (b) => ({ tipo: b.tipo, portrait: b.portrait, gapM: b.gapM, filaM: b.filaM, tilt: b.tilt });

export function usePosaManuale({ attiva, mapRef, mapPronta, centro, modulo, aree, areeLocali, posa, posaRef, onPosaChange, azPreferito, tiltForm, disegnoInCorso }) {
  const blocchi = useMemo(() => posa?.blocchi || [], [posa?.blocchi]);
  const parametri = useMemo(
    () => parametriIniziali(posa?.parametri, modulo, centro.lat, tiltForm),
    [posa?.parametri, modulo, centro.lat, tiltForm]
  );
  const [selezionato, setSelezionato] = useState(null);
  const [fase, setFase] = useState(0); // 0 = nessun posizionamento, 1/2/3 = clic atteso
  const [anteprima, setAnteprima] = useState(null);
  const [togli, setTogli] = useState(false); // clic su un modulo = toglilo/rimettilo
  const [aggancia, setAggancia] = useState(true);
  const [storia, setStoria] = useState([]);
  const p0Ref = useRef(null);
  const filaRef = useRef(null);
  const trascinaRef = useRef(null);
  const ignoraClickRef = useRef(false);
  const scelto = blocchi.find((b) => b.id === selezionato) || null;

  const analisi = useMemo(
    () => analizzaBlocchi(blocchi, modulo, centro, areeLocali),
    [blocchi, modulo, centro, areeLocali]
  );

  // salva sempre partendo dall'ultimo stato (i gestori della mappa sono registrati una volta)
  const salva = (patch) => {
    const prossima = { ...(posaRef.current || {}), ...patch };
    posaRef.current = prossima;
    onPosaChange(prossima);
  };
  const blocchiOra = () => posaRef.current?.blocchi || [];
  const ricorda = () => setStoria((s) => [...s.slice(-MAX_STORIA + 1), blocchiOra()]);
  const scrivi = (lista) => salva({ blocchi: lista });
  const modifica = (id, fn) => {
    const prima = blocchiOra().find((b) => b.id === id);
    if (!prima) return;
    const dopo = fn(prima);
    if (dopo === prima) return;
    ricorda();
    scrivi(blocchiOra().map((b) => (b.id === id ? dopo : b)));
  };

  function interrompi() {
    setFase(0);
    setAnteprima(null);
    p0Ref.current = null;
    filaRef.current = null;
  }
  function avvia() {
    interrompi();
    setSelezionato(null);
    setTogli(false);
    setFase(1);
  }
  function fissa(blocco) {
    const nuovo = { ...blocco, id: nuovoId() };
    ricorda();
    scrivi([...blocchiOra(), nuovo]);
    setSelezionato(nuovo.id);
    interrompi();
  }
  function termina() {
    if (fase === 3 && filaRef.current) fissa(filaRef.current);
    else if (fase === 2 && anteprima) fissa(anteprima);
    else interrompi();
  }

  // cambia i parametri: del blocco selezionato, e di quelli che si piazzeranno
  function impostaParametri(patch) {
    const base = scelto ? soloParametri(scelto) : parametri;
    const p = { ...base, ...patch };
    // cambiando tipo di tetto la distanza tra le file torna quella proposta
    if (patch.tipo && patch.tipo !== base.tipo) p.filaM = filaProposta(p, modulo, centro.lat);
    if (scelto) {
      ricorda();
      salva({ parametri: p, blocchi: blocchiOra().map((b) => (b.id === scelto.id ? { ...b, ...p } : b)) });
    } else salva({ parametri: p });
  }
  const antiOmbra = () => impostaParametri({ filaM: filaProposta(scelto || parametri, modulo, centro.lat) });

  function elimina(id) {
    ricorda();
    scrivi(blocchiOra().filter((b) => b.id !== id));
    setSelezionato(null);
  }
  function eliminaTutti() {
    ricorda();
    scrivi([]);
    setSelezionato(null);
    interrompi();
  }
  function annullaUltima() {
    if (!storia.length) return;
    scrivi(storia[storia.length - 1]);
    setStoria(storia.slice(0, -1));
  }
  function replicaBlocco(lato, distanzaM) {
    if (!scelto) return;
    const copia = { ...replica(scelto, lato, distanzaM, modulo, centro), id: nuovoId() };
    ricorda();
    scrivi([...blocchiOra(), copia]);
    setSelezionato(copia.id); // così un altro clic continua la serie
  }
  const estendiBlocco = (lato, n) => scelto && modifica(scelto.id, (b) => estendi(b, lato, n, modulo, centro));
  const ruotaBlocco = (gradi) => scelto && modifica(scelto.id, (b) => ruota(b, gradi, modulo, centro));
  const spostaBlocco = (dx, dy) => scelto && modifica(scelto.id, (b) => trasla(b, dx, dy, centro));

  /* --------------------------------------------------------- puntatore */

  const locale = (e) => lngLatToLocale(centro, [e.lngLat.lng, e.lngLat.lat]);

  function moduloSotto(p) {
    const lista = blocchiOra();
    for (let i = lista.length - 1; i >= 0; i--) {
      const q = moduliBlocco(lista[i], modulo, centro).find((m) => puntoInPoligono(p, m.angoli) && (!m.escluso || togli));
      if (q) return { blocco: lista[i], mod: q };
    }
    return null;
  }

  function maniglie(b) {
    const { centro: c, larg, prof } = ingombro(b, modulo, centro);
    const { u, d } = assi(b.az);
    const dist = { sinistra: [u, -(larg / 2 + MANIGLIA_M)], destra: [u, larg / 2 + MANIGLIA_M], avanti: [d, -(prof / 2 + MANIGLIA_M)], dietro: [d, prof / 2 + MANIGLIA_M] };
    return LATI.map((lato) => {
      const [v, k] = dist[lato];
      return { lato, x: c.x + v.x * k, y: c.y + v.y * k };
    });
  }

  function manigliaSotto(point) {
    const map = mapRef.current;
    const b = blocchiOra().find((x) => x.id === selezionato);
    if (!map || !b || togli) return null;
    for (const h of maniglie(b)) {
      const q = map.project(localeToLngLat(centro, h));
      if (Math.hypot(q.x - point.x, q.y - point.y) <= 14) return { blocco: b, lato: h.lato };
    }
    return null;
  }

  // blocco in costruzione sotto il puntatore
  function costruisci(p) {
    if (fase === 1) {
      const pr = { ...parametri, az: azPreferito, cols: 1, righe: 1, esclusi: [] };
      return { ...pr, origine: localeToLngLat(centro, p) };
    }
    if (fase === 2) {
      const lati = aggancia ? areeLocali.flatMap((a) => azimutDeiLati(a.poligono)) : [];
      const area = areeLocali.findIndex((a) => puntoInPoligono(p0Ref.current, a.poligono));
      // su falda si guarda verso dove scende la falda, sul piano verso l'orientamento del preventivo
      const pref = parametri.tipo === "falda" && aree[area] ? 180 + aree[area].orient : azPreferito;
      return filaDaPunti(p0Ref.current, p, parametri, modulo, centro, pref, lati);
    }
    return fileDaPunto(filaRef.current, p, modulo, centro);
  }

  // true = il clic è stato usato dalla posa manuale
  function click(e) {
    if (!attiva || disegnoInCorso) return false;
    if (ignoraClickRef.current) { ignoraClickRef.current = false; return true; }
    const p = locale(e);
    if (fase === 1) {
      p0Ref.current = p;
      setFase(2);
      setAnteprima({ ...parametri, az: azPreferito, cols: 1, righe: 1, esclusi: [], origine: localeToLngLat(centro, p) });
      return true;
    }
    if (fase === 2) {
      filaRef.current = costruisci(p);
      setAnteprima(filaRef.current);
      setFase(3);
      return true;
    }
    if (fase === 3) {
      fissa(costruisci(p));
      return true;
    }
    const sotto = moduloSotto(p);
    if (togli) {
      if (sotto) {
        setSelezionato(sotto.blocco.id);
        modifica(sotto.blocco.id, (b) => alterna(b, sotto.mod.r, sotto.mod.c));
      }
      return true;
    }
    if (manigliaSotto(e.point)) return true;
    if (sotto) { setSelezionato(sotto.blocco.id); return true; }
    setSelezionato(null);
    return false;
  }

  // trascinamento di un blocco o di una maniglia; true = gesto preso in carico
  function premi(e) {
    if (!attiva || disegnoInCorso || fase || togli || !e.lngLat) return false;
    if (e.originalEvent?.touches?.length > 1 || (e.originalEvent?.button ?? 0) !== 0) return false;
    const h = manigliaSotto(e.point);
    const sotto = h ? null : moduloSotto(locale(e));
    if (!h && !sotto) return false;
    e.preventDefault();
    mapRef.current.dragPan.disable();
    const b = h ? h.blocco : sotto.blocco;
    trascinaRef.current = { id: b.id, orig: b, start: locale(e), px: e.point, lato: h?.lato || null, mosso: false };
    setSelezionato(b.id);
    return true;
  }

  function muovi(e) {
    if (!attiva || !e.lngLat) return;
    const t = trascinaRef.current;
    if (t) {
      if (!t.mosso && Math.hypot(e.point.x - t.px.x, e.point.y - t.px.y) < 4) return;
      if (!t.mosso) { ricorda(); t.mosso = true; }
      const p = locale(e);
      const dx = p.x - t.start.x;
      const dy = p.y - t.start.y;
      let nuovo;
      if (t.lato) {
        const m = misure(t.orig, modulo);
        const { u, d } = assi(t.orig.az);
        const orizzontale = t.lato === "sinistra" || t.lato === "destra";
        const v = orizzontale ? u : d;
        const verso = t.lato === "destra" || t.lato === "dietro" ? 1 : -1;
        const n = Math.round(((dx * v.x + dy * v.y) * verso) / (orizzontale ? m.passoU : m.passoV));
        nuovo = estendi(t.orig, t.lato, n, modulo, centro);
      } else nuovo = trasla(t.orig, dx, dy, centro);
      scrivi(blocchiOra().map((b) => (b.id === t.id ? nuovo : b)));
      return;
    }
    if (fase && !disegnoInCorso) setAnteprima(costruisci(locale(e)));
  }

  function rilascia() {
    const t = trascinaRef.current;
    if (!t) return;
    trascinaRef.current = null;
    mapRef.current?.dragPan.enable();
    if (t.mosso || t.lato) {
      // il clic che il browser genera dopo il gesto non deve fare altro (la maniglia nel
      // frattempo si è spostata: senza questo il blocco verrebbe deselezionato)
      ignoraClickRef.current = true;
      setTimeout(() => { ignoraClickRef.current = false; }, 350);
    }
    if (!t.mosso && t.lato) modifica(t.id, (b) => estendi(b, t.lato, 1, modulo, centro));
  }

  // il puntatore è su qualcosa della posa manuale (ha la precedenza sullo spostamento delle aree)
  const colpisce = (e) => attiva && Boolean(fase || togli || manigliaSotto(e.point) || moduloSotto(locale(e)));

  const gestori = useRef({});
  gestori.current = { click, premi, muovi, rilascia, colpisce };

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapPronta) return;
    ["man-moduli", "man-anteprima", "man-bordo", "man-maniglie"].forEach((id) => map.getSource(id) || map.addSource(id, { type: "geojson", data: vuoto }));
    const strato = (l) => map.getLayer(l.id) || map.addLayer(l);
    strato({ id: "man-fill", type: "fill", source: "man-moduli", paint: {
      "fill-color": ["match", ["get", "stato"], "errore", "#dc2626", "fuori", "#f59e0b", "tolto", "#ffffff", "#1e3a8a"],
      "fill-opacity": ["match", ["get", "stato"], "tolto", 0.12, 0.88],
    } });
    strato({ id: "man-line", type: "line", source: "man-moduli", paint: { "line-color": ["case", ["==", ["get", "sel"], 1], "#fde047", "#bfdbfe"], "line-width": ["case", ["==", ["get", "sel"], 1], 1.4, 0.6] } });
    strato({ id: "man-ante-fill", type: "fill", source: "man-anteprima", paint: { "fill-color": "#22d3ee", "fill-opacity": 0.55 } });
    strato({ id: "man-ante-line", type: "line", source: "man-anteprima", paint: { "line-color": "#ecfeff", "line-width": 1 } });
    strato({ id: "man-bordo", type: "line", source: "man-bordo", paint: { "line-color": "#fde047", "line-width": 2, "line-dasharray": [2, 1] } });
    strato({ id: "man-maniglie", type: "circle", source: "man-maniglie", paint: { "circle-radius": 11, "circle-color": "#fde047", "circle-stroke-color": "#0f172a", "circle-stroke-width": 1.5 } });
    strato({ id: "man-maniglie-testo", type: "symbol", source: "man-maniglie", layout: { "text-field": "+", "text-size": 18, "text-font": ["DIN Pro Bold", "Arial Unicode MS Bold"], "text-allow-overlap": true, "text-ignore-placement": true }, paint: { "text-color": "#0f172a" } });

    const premi = (e) => gestori.current.premi(e);
    const muovi = (e) => gestori.current.muovi(e);
    const rilascia = () => gestori.current.rilascia();
    const eventi = [["mousedown", premi], ["touchstart", premi], ["mousemove", muovi], ["touchmove", muovi], ["mouseup", rilascia], ["touchend", rilascia]];
    eventi.forEach(([n, f]) => map.on(n, f));
    window.addEventListener("mouseup", rilascia); // rilascio fuori dalla mappa
    return () => {
      eventi.forEach(([n, f]) => map.off(n, f));
      window.removeEventListener("mouseup", rilascia);
    };
  }, [mapPronta, mapRef]);

  /* ---------------------------------------------------------- disegno */

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapPronta || !map.getSource("man-moduli")) return;
    const poligono = (pts, properties = {}) => {
      const ring = pts.map((p) => localeToLngLat(centro, p));
      ring.push(ring[0]);
      return { type: "Feature", properties, geometry: { type: "Polygon", coordinates: [ring] } };
    };
    const moduli = [];
    if (attiva) {
      for (const q of analisi.moduli) {
        const stato = q.sovrapposto || q.suOstacolo ? "errore" : q.fuori ? "fuori" : "ok";
        moduli.push(poligono(q.angoli, { stato, sel: blocchi[q.blocco]?.id === selezionato ? 1 : 0 }));
      }
      if (togli) {
        for (const b of blocchi) for (const q of moduliBlocco(b, modulo, centro)) if (q.escluso) moduli.push(poligono(q.angoli, { stato: "tolto", sel: 0 }));
      }
    }
    const ante = attiva && fase && anteprima ? moduliBlocco(anteprima, modulo, centro).map((q) => poligono(q.angoli)) : [];
    const mostraSel = attiva && scelto && !fase;
    map.getSource("man-moduli").setData(collezione(moduli));
    map.getSource("man-anteprima").setData(collezione(ante));
    map.getSource("man-bordo").setData(collezione(mostraSel ? [poligono(ingombro(scelto, modulo, centro).contorno)] : []));
    map.getSource("man-maniglie").setData(
      collezione(
        mostraSel && !togli
          ? maniglie(scelto).map((h) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: localeToLngLat(centro, h) } }))
          : []
      )
    );
    // maniglie() dipende solo da modulo e centro, già tra le dipendenze
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attiva, mapPronta, analisi, anteprima, fase, scelto, selezionato, togli, blocchi, modulo, centro]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapPronta) return;
    if (attiva && (fase || togli)) map.doubleClickZoom.disable();
    else if (!disegnoInCorso) map.doubleClickZoom.enable();
    if (attiva && !disegnoInCorso) map.getCanvas().style.cursor = fase ? "crosshair" : togli ? "pointer" : "";
  }, [attiva, fase, togli, disegnoInCorso, mapPronta, mapRef]);

  // uscendo dalla posa manuale (o iniziando a disegnare un'area) il posizionamento si chiude
  useEffect(() => {
    if (!attiva || disegnoInCorso) interrompi();
    if (!attiva) { setSelezionato(null); setTogli(false); }
  }, [attiva, disegnoInCorso]);

  /* --------------------------------------------------------- tastiera */

  const tastiRef = useRef(() => {});
  tastiRef.current = (ev) => {
    if (!attiva || ev.target?.closest?.("input, select, textarea")) return;
    // la fase "Posa sul tetto" resta montata anche quando è nascosta
    if (!mapRef.current?.getContainer().offsetParent) return;
    if (ev.key === "Escape" && (fase || togli)) { interrompi(); setTogli(false); return; }
    if (ev.key === "Enter" && fase > 1) { ev.preventDefault(); termina(); return; }
    if (!scelto || fase) return;
    const passo = ev.shiftKey ? 0.5 : 0.05;
    const frecce = { ArrowLeft: [-passo, 0], ArrowRight: [passo, 0], ArrowUp: [0, passo], ArrowDown: [0, -passo] };
    if (frecce[ev.key]) {
      ev.preventDefault();
      ev.stopPropagation(); // altrimenti si sposta anche la mappa
      spostaBlocco(...frecce[ev.key]);
    } else if (ev.key === "Delete") {
      ev.preventDefault();
      elimina(scelto.id);
    }
  };
  useEffect(() => {
    const f = (ev) => tastiRef.current(ev);
    window.addEventListener("keydown", f, true);
    return () => window.removeEventListener("keydown", f, true);
  }, []);

  return {
    blocchi, parametri, scelto, selezionato, setSelezionato, fase, anteprima, togli, setTogli, aggancia, setAggancia,
    storia, analisi, gestori, avvia, termina, interrompi, impostaParametri, antiOmbra, elimina, eliminaTutti,
    annullaUltima, replicaBlocco, estendiBlocco, ruotaBlocco, spostaBlocco,
  };
}

/* ================================================================ pannelli */

function Numero({ label, value, onCommit, min, max, step = 1, title }) {
  const [txt, setTxt] = useState(String(value));
  useEffect(() => { setTxt(String(value)); }, [value]);
  const conferma = () => {
    const n = Number(String(txt).replace(",", "."));
    if (String(txt).trim() !== "" && Number.isFinite(n) && n !== value) onCommit(Math.max(min, Math.min(max, n)));
    else setTxt(String(value));
  };
  return (
    <div className="field pm-campo" title={title}>
      <label>{label}</label>
      <input
        type="number" min={min} max={max} step={step} value={txt}
        onChange={(e) => setTxt(e.target.value)}
        onBlur={conferma}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
      />
    </div>
  );
}

// Parametri di posa (sopra la mappa)
export function ParametriPosa({ pm, disabilitato }) {
  const p = pm.scelto || pm.parametri;
  const nome = pm.scelto ? `del blocco ${pm.blocchi.indexOf(pm.scelto) + 1}` : "dei nuovi blocchi";
  return (
    <div className="pm-parametri">
      <div className="pm-titolo">Disposizione {nome}</div>
      <div className="pm-campi">
        <div className="field pm-campo">
          <label>Tetto</label>
          <select value={p.tipo} onChange={(e) => pm.impostaParametri({ tipo: e.target.value })}>
            <option value="piano">Piano</option>
            <option value="falda">A falda</option>
          </select>
        </div>
        <div className="field pm-campo">
          <label>Moduli</label>
          <select value={p.portrait ? "v" : "o"} onChange={(e) => pm.impostaParametri({ portrait: e.target.value === "v" })}>
            <option value="v">Verticali</option>
            <option value="o">Orizzontali</option>
          </select>
        </div>
        <Numero label={p.tipo === "falda" ? "Pendenza (°)" : "Tilt (°)"} value={p.tilt} min={0} max={60} onCommit={(v) => pm.impostaParametri({ tilt: v })} />
        <Numero label="Tra moduli (cm)" value={Math.round(p.gapM * 1000) / 10} min={0} max={100} step={0.5} onCommit={(v) => pm.impostaParametri({ gapM: v / 100 })} />
        <Numero label="Tra file (cm)" value={Math.round(p.filaM * 100)} min={0} max={1000} onCommit={(v) => pm.impostaParametri({ filaM: v / 100 })} title="Spazio libero in pianta tra una fila e la successiva" />
        {p.tipo === "piano" && (
          <button type="button" className="btn btn-ghost btn-sm pm-ombra" onClick={pm.antiOmbra} title="Distanza minima per non farsi ombra a mezzogiorno del solstizio d'inverno">
            Distanza anti-ombra
          </button>
        )}
      </div>
      <div className="pm-azioni">
        {!pm.fase ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={pm.avvia} disabled={disabilitato}>＋ Posiziona un blocco</button>
        ) : (
          <>
            {pm.fase > 1 && <button type="button" className="btn btn-primary btn-sm" onClick={pm.termina}>✓ Termina</button>}
            <button type="button" className="btn btn-ghost btn-sm" onClick={pm.interrompi}>Annulla</button>
          </>
        )}
        <label className="posa-check" style={{ margin: 0 }}>
          <input type="checkbox" checked={pm.aggancia} onChange={(e) => pm.setAggancia(e.target.checked)} />
          Aggancia ai lati dell&apos;area
        </label>
        <span className="posa-hint">
          {pm.fase === 1 && "1/3 · Clicca dove va il primo modulo."}
          {pm.fase === 2 && `2/3 · Muovi il puntatore lungo la fila e clicca (${pm.anteprima?.cols || 1} moduli).`}
          {pm.fase === 3 && `3/3 · Muovi avanti o indietro per aggiungere file e clicca (${pm.anteprima?.cols} × ${pm.anteprima?.righe} = ${pm.anteprima ? contaModuli(pm.anteprima) : 0} moduli).`}
          {!pm.fase && "Primo clic: un modulo · secondo: la fila · terzo: le file."}
        </span>
      </div>
    </div>
  );
}

const FRECCE = [["avanti", "▼", "davanti"], ["sinistra", "◀", "a sinistra"], ["destra", "▶", "a destra"], ["dietro", "▲", "dietro"]];

// Comandi sui blocchi (sotto la mappa). "sinistra/destra/davanti/dietro" sono riferiti al blocco.
export function BarraBlocchi({ pm }) {
  const [distanza, setDistanza] = useState(0.6);
  const [conferma, setConferma] = useState(false);
  const b = pm.scelto;
  const i = b ? pm.blocchi.indexOf(b) : -1;
  useEffect(() => { if (!pm.blocchi.length) setConferma(false); }, [pm.blocchi.length]);

  return (
    <div className="pm-barra">
      <div className="posa-areas" style={{ marginTop: 0 }}>
        {pm.blocchi.map((x, k) => (
          <button key={x.id} type="button" className={`posa-area-chip ${x.id === pm.selezionato ? "active" : ""}`} onClick={() => pm.setSelezionato(x.id === pm.selezionato ? null : x.id)}>
            <strong>Blocco {k + 1}</strong> · {x.cols} × {x.righe} · {contaModuli(x)} moduli
          </button>
        ))}
        <button type="button" className="btn btn-ghost btn-sm" onClick={pm.annullaUltima} disabled={!pm.storia.length}>↶ Annulla modifica</button>
        {pm.blocchi.length > 0 && !conferma && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConferma(true)}>🗑 Elimina tutti i blocchi</button>}
        {pm.blocchi.length > 0 && conferma && (
          <span className="posa-hint">
            Eliminare tutti i blocchi?{" "}
            <button type="button" className="btn btn-primary btn-sm" onClick={() => { pm.eliminaTutti(); setConferma(false); }}>Sì</button>{" "}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConferma(false)}>No</button>
          </span>
        )}
      </div>

      {!b && pm.blocchi.length > 0 && <p className="hint">Clicca un blocco sulla mappa per modificarlo; trascinalo per spostarlo.</p>}

      {b && (
        <div className="posa-edit">
          <div className="pm-gruppi">
            <div className="pm-gruppo">
              <div className="pm-titolo">Moduli del blocco {i + 1}</div>
              {[["Colonne", "destra", b.cols], ["File", "dietro", b.righe]].map(([nome, lato, n]) => (
                <div key={nome} className="pm-riga">
                  <span>{nome}</span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => pm.estendiBlocco(lato, -1)} disabled={n <= 1} aria-label={`Togli ${nome.toLowerCase()}`}>−</button>
                  <b>{n}</b>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => pm.estendiBlocco(lato, 1)} aria-label={`Aggiungi ${nome.toLowerCase()}`}>＋</button>
                </div>
              ))}
              <button type="button" className={`btn btn-sm ${pm.togli ? "btn-primary" : "btn-ghost"}`} onClick={() => pm.setTogli((v) => !v)}>
                {pm.togli ? "✓ Fine: moduli singoli" : "Togli / rimetti moduli singoli"}
              </button>
            </div>

            <div className="pm-gruppo">
              <div className="pm-titolo">Replica il blocco</div>
              <div className="pm-croce">
                {FRECCE.map(([lato, freccia, testo]) => (
                  <button key={lato} type="button" className={`btn btn-ghost btn-sm pm-${lato}`} onClick={() => pm.replicaBlocco(lato, distanza)} aria-label={`Replica ${testo}`} title={`Copia ${testo}`}>{freccia}</button>
                ))}
              </div>
              <Numero label="Distanza tra blocchi (m)" value={distanza} min={0} max={30} step={0.1} onCommit={setDistanza} />
            </div>

            <div className="pm-gruppo">
              <div className="pm-titolo">Sposta</div>
              <div className="pm-croce">
                {[["dietro", "▲", [0, 0.1]], ["sinistra", "◀", [-0.1, 0]], ["destra", "▶", [0.1, 0]], ["avanti", "▼", [0, -0.1]]].map(([k, freccia, d]) => (
                  <button key={k} type="button" className={`btn btn-ghost btn-sm pm-${k}`} onClick={() => pm.spostaBlocco(...d)} aria-label={`Sposta ${freccia}`}>{freccia}</button>
                ))}
              </div>
              <p className="hint">10 cm a clic. Da tastiera: frecce 5 cm, con Maiusc 50 cm.</p>
            </div>

            <div className="pm-gruppo">
              <div className="pm-titolo">Ruota</div>
              <div className="pm-riga">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => pm.ruotaBlocco(-1)}>↺ 1°</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => pm.ruotaBlocco(1)}>↻ 1°</button>
              </div>
              <div className="pm-riga">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => pm.ruotaBlocco(90)}>↻ 90°</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => pm.ruotaBlocco(180)}>Capovolgi</button>
              </div>
              <Numero
                label="Orientamento (°)" value={((Math.round(b.az) % 360) + 360) % 360 - 180} min={-180} max={180}
                title="0 = Sud, +90 = Ovest, −90 = Est"
                onCommit={(v) => pm.ruotaBlocco(v + 180 - b.az)}
              />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => pm.elimina(b.id)}>Elimina blocco</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
