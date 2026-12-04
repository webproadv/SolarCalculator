"use client";

import "mapbox-gl/dist/mapbox-gl.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import RoofScene3D from "./RoofScene3D";
import OrientamentoDial from "./OrientamentoDial";
import { decodificaRilievo, stimaPiano } from "../lib/rilievo";
import { usePosaManuale, ParametriPosa, ComandiBlocco, LAYER_MANUALE, LAYER_MANUALE_GUIDE } from "./PosaManuale";
import Icona, { Tasto } from "./Icone";
import { contaModuli, ingombro, filaProposta } from "../lib/blocchi";
import Irraggiamento from "./Irraggiamento";
import {
  MODULO,
  POSA_DEFAULT,
  lngLatToLocale,
  localeToLngLat,
  puntoInPoligono,
  areaPoligono,
  azimutAllineatoAiLati,
} from "../lib/roofLayout";

// Simulazione indicativa della posa dei moduli sul tetto.
//
// Flusso: si sceglie il modulo, si disegnano sulla mappa satellitare le aree del tetto
// (piano o a falda) e si piazzano a mano i blocchi di moduli (PosaManuale.jsx), fino
// a raggiungere la taglia dell'impianto. Gli strumenti stanno a destra della mappa.
// Da lì si genera la vista 3D e si salvano le immagini per il PDF.
//
// Rilievo reale: su richiesta si scarica da Google Solar API il modello delle
// superfici (DSM) e la foto aerea del sito; la vista 3D usa allora il rilievo
// vero (tetti, alberi, edifici vicini) con la foto stesa sopra, e i moduli
// poggiano sul piano della falda misurato.

const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;

const LAYER_OVERLAY = [
  "aree-fill", "aree-line", "ostacoli-fill", "ostacoli-line",
  "bozza-line", "bozza-pts", ...LAYER_MANUALE,
];

// un colore per area: lo stesso sulla mappa, nell'elenco e nella vista 3D
export const COLORI_AREE = ["#f59e0b", "#22c55e", "#3b82f6", "#ec4899", "#a855f7", "#14b8a6", "#ef4444", "#84cc16"];
const coloreArea = (i) => COLORI_AREE[i % COLORI_AREE.length];

const vuoto = { type: "FeatureCollection", features: [] };

function norm360(a) {
  return ((a % 360) + 360) % 360;
}
// azimut bussola (0 = Nord) -> convenzione dell'app (0 = Sud, +90 = Ovest, -90 = Est)
function orientApp(az) {
  let o = norm360(az - 180);
  if (o > 180) o -= 360;
  return Math.round(o);
}
function riduciImmagine(dataUrl, maxW, q = 0.82) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, maxW / img.width);
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * s);
      c.height = Math.round(img.height * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", q));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
// impronta di ciò che si vede nelle immagini salvate: se cambia, vanno rigenerate
function firmaLayout(aree, n, modulo, blocchi) {
  const base = [aree.map((a) => [a.ring, a.ostacoli, a.tipo, a.tilt, a.orient, a.disposizione, a.orientamentoModulo, a.margine, a.allinea, a.riempiResti]), n];
  if (modulo) base.push([modulo.wp, modulo.lunghezzaM, modulo.larghezzaM]);
  base.push(["manuale", blocchi]);
  const s = JSON.stringify(base);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return String(h);
}
// Nome nuovo con numero progressivo: "Falda 3 · Sud" -> "Falda 4 · Sud" (mai due falde con lo stesso nome)
function nomeDistinto(nome, esistenti) {
  const m = /^(.*?)(\d+)(.*)$/.exec(nome);
  if (!m) return prossimoNome(esistenti, nome);
  const [, pre, , post] = m;
  let max = 0;
  const re = new RegExp("^" + pre.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(\\d+)");
  for (const e of esistenti) {
    const mm = re.exec(e);
    if (mm) max = Math.max(max, Number(mm[1]));
  }
  return `${pre}${max + 1}${post}`;
}
function prossimoNome(esistenti, base) {
  let max = 0;
  const re = new RegExp("^" + base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " (\\d+)");
  for (const e of esistenti) {
    const mm = re.exec(e);
    if (mm) max = Math.max(max, Number(mm[1]));
  }
  return `${base} ${max + 1}`;
}

// Moduli proposti (l'utente può comunque scrivere le misure che vuole). Il primo è il modulo di riferimento.
const PRESET_MODULI = [
  { id: "ref", nome: MODULO.nome, wp: MODULO.wp, lunghezzaM: MODULO.lunghezzaM, larghezzaM: MODULO.larghezzaM },
  { id: "g430", nome: "Modulo generico 430 Wp", wp: 430, lunghezzaM: 1.722, larghezzaM: 1.134 },
  { id: "g600", nome: "Modulo generico 600 Wp", wp: 600, lunghezzaM: 2.278, larghezzaM: 1.134 },
];

// modulo "pulito": numeri sensati, lato lungo sempre come lunghezza
function normalizzaModulo(m) {
  const base = m || {};
  const num = (v, d, lo, hi) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
  };
  let l = num(base.lunghezzaM, MODULO.lunghezzaM, 0.5, 3.5);
  let w = num(base.larghezzaM, MODULO.larghezzaM, 0.3, 2);
  if (w > l) [l, w] = [w, l];
  return {
    nome: String(base.nome || MODULO.nome),
    wp: Math.round(num(base.wp, MODULO.wp, 50, 1000)),
    lunghezzaM: l,
    larghezzaM: w,
    spessoreM: MODULO.spessoreM,
  };
}

// verso di un'area (bussola), allineato ai lati dell'edificio se è di poco diverso
function azimutArea(a, poligono) {
  const az = norm360(180 + a.orient);
  return a.allinea === false ? az : azimutAllineatoAiLati(poligono, az);
}

// campo numerico che si conferma all'uscita (così si può digitare senza che il valore cambi a metà)
function NumeroConferma({ value, onCommit, min, max, step = 1, width = 90, id }) {
  const [txt, setTxt] = useState(String(value));
  useEffect(() => { setTxt(String(value)); }, [value]);
  const conferma = () => {
    const n = Number(String(txt).replace(",", "."));
    if (Number.isFinite(n)) onCommit(Math.max(min, Math.min(max, n)));
    else setTxt(String(value));
  };
  return (
    <input
      id={id} type="number" min={min} max={max} step={step} value={txt} style={{ width }}
      onChange={(e) => setTxt(e.target.value)}
      onBlur={conferma}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
    />
  );
}

let contatoreId = 1;
const nuovoId = () => `a${Date.now().toString(36)}${contatoreId++}`;

export default function RoofPlanner({
  centro, // { lat, lng }
  pannelliRichiesti,
  kwpRichiesti,
  inclinazioneForm,
  orientamentoForm,
  posa, // { aree, altezzaM, immagini } | null
  onPosaChange,
  onAdeguaKwp,
  perditePct, // perdite di sistema del preventivo (per la resa PVGIS delle aree)
}) {
  const aree = useMemo(() => posa?.aree || [], [posa]);
  const altezzaM = posa?.altezzaM ?? 8;
  const modulo = useMemo(() => normalizzaModulo(posa?.modulo), [posa?.modulo]);
  const moduloDefault = modulo.wp === MODULO.wp && modulo.lunghezzaM === MODULO.lunghezzaM && modulo.larghezzaM === MODULO.larghezzaM;
  // moduli richiesti dal dimensionamento: con un modulo diverso da quello di riferimento si ricalcolano dai kWp
  const richiestiTaglia = moduloDefault ? Math.round(pannelliRichiesti) : Math.max(0, Math.round((Number(kwpRichiesti) * 1000) / modulo.wp));
  const presetModulo =
    PRESET_MODULI.find((x) => Math.abs(x.wp - modulo.wp) < 0.5 && Math.abs(x.lunghezzaM - modulo.lunghezzaM) < 0.0005 && Math.abs(x.larghezzaM - modulo.larghezzaM) < 0.0005)?.id || "custom";
  const orientForm = Number.isFinite(Number(orientamentoForm)) ? Number(orientamentoForm) : 0;
  const tiltForm = Number.isFinite(Number(inclinazioneForm)) ? Number(inclinazioneForm) : 10;

  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const [mapPronta, setMapPronta] = useState(false);
  const [errore, setErrore] = useState("");

  const [modo, setModo] = useState(null); // null | "area" | "ostacolo"
  const [bozza, setBozza] = useState([]);
  const [daConfigurare, setDaConfigurare] = useState(null); // { ring }
  const [selezionata, setSelezionata] = useState(null);
  const [confermaCancella, setConfermaCancella] = useState(false);
  const [spostaAttivo, setSpostaAttivo] = useState(false); // trascinamento dell'area selezionata
  const [distanzaCopiaM, setDistanzaCopiaM] = useState(1); // distanza tra una falda e la sua copia
  const [stile3d, setStile3d] = useState("colori"); // "colori" | "foto"
  const [aree3d, setAree3d] = useState(true);
  const [scena3d, setScena3d] = useState(null);
  const [lavoro, setLavoro] = useState("");
  const [rilievo, setRilievo] = useState(null);
  const [rilievoErr, setRilievoErr] = useState("");
  const [avviso, setAvviso] = useState("");
  const [fotoGoogle, setFotoGoogle] = useState(true);
  const [irraggiamento, setIrraggiamento] = useState(false); // mappa del sole accesa
  const ref3d = useRef(null);

  // specchi per i gestori dell'evento della mappa (registrati una sola volta)
  const modoRef = useRef(null);
  const bozzaRef = useRef([]);
  const areeRef = useRef([]);
  const selezRef = useRef(null);
  const spostaRef = useRef(false);
  const dragRef = useRef(null);
  const posaRef = useRef(null);
  const manualeRef = useRef(null); // gestori della posa manuale
  useEffect(() => { posaRef.current = posa; }, [posa]);
  useEffect(() => { modoRef.current = modo; }, [modo]);
  useEffect(() => { bozzaRef.current = bozza; }, [bozza]);
  useEffect(() => { areeRef.current = aree; }, [aree]);
  useEffect(() => { selezRef.current = selezionata; }, [selezionata]);
  useEffect(() => { spostaRef.current = spostaAttivo; }, [spostaAttivo]);
  // fuori dalla selezione non si può spostare nulla
  useEffect(() => { if (!selezionata) setSpostaAttivo(false); }, [selezionata]);

  const aggiornaPosa = useCallback(
    (patch) => onPosaChange({ ...(posa || {}), aree, altezzaM, immagini: posa?.immagini || null, ...patch }),
    [onPosaChange, aree, altezzaM, posa]
  );

  function impostaModulo(patch) {
    const n = normalizzaModulo({ ...modulo, ...patch });
    const pr = PRESET_MODULI.find((x) => Math.abs(x.wp - n.wp) < 0.5 && Math.abs(x.lunghezzaM - n.lunghezzaM) < 0.0005 && Math.abs(x.larghezzaM - n.larghezzaM) < 0.0005);
    aggiornaPosa({ modulo: { ...n, nome: pr ? pr.nome : `Modulo personalizzato ${n.wp} Wp` } });
  }

  /* ------------------------------------------------------------- calcolo */

  const richiesti = richiestiTaglia;
  const areeLocali = useMemo(
    () => aree.map((a) => ({
      poligono: a.ring.map((p) => lngLatToLocale(centro, p)),
      ostacoli: (a.ostacoli || []).map((o) => o.map((p) => lngLatToLocale(centro, p))),
    })),
    [aree, centro]
  );
  const pm = usePosaManuale({
    attiva: true, mapRef, mapPronta, centro, modulo, aree, areeLocali, posa, posaRef, onPosaChange,
    azPreferito: norm360(180 + orientForm), tiltForm, disegnoInCorso: Boolean(modo) || Boolean(daConfigurare),
    massimo: richiesti,
  });
  manualeRef.current = pm.gestori.current;

  const posizionati = pm.analisi.totale;
  const kwpPosati = Math.round(((posizionati * modulo.wp) / 1000) * 100) / 100;
  const perArea = useMemo(() => aree.map((_, i) => pm.analisi.moduli.filter((q) => q.areaIdx === i).length), [aree, pm.analisi]);
  const firmaAttuale = firmaLayout(aree, richiesti, moduloDefault ? null : modulo, pm.blocchi);

  // piano medio di ogni area dal rilievo reale (pendenza e verso della falda)
  const piani = useMemo(
    () => (rilievo ? areeLocali.map((a) => stimaPiano(rilievo, a.poligono, a.ostacoli)) : []),
    [rilievo, areeLocali]
  );
  // dati GeoJSON per la mappa (i moduli li disegna PosaManuale)
  const geo = useMemo(() => {
    const pol = (pts) => {
      const ring = pts.map((p) => p.slice());
      ring.push(ring[0]);
      return [ring];
    };
    const areeF = aree.map((a, i) => ({
      type: "Feature",
      properties: { id: a.id, sel: a.id === selezionata ? 1 : 0, c: coloreArea(i) },
      geometry: { type: "Polygon", coordinates: pol(a.ring) },
    }));
    const ostF = aree.flatMap((a) =>
      (a.ostacoli || []).map((o) => ({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: pol(o) } }))
    );
    return {
      aree: { type: "FeatureCollection", features: areeF },
      ostacoli: { type: "FeatureCollection", features: ostF },
    };
  }, [aree, selezionata]);

  const geoBozza = useMemo(() => {
    const feats = [];
    if (bozza.length >= 2) feats.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: bozza } });
    return {
      linea: { type: "FeatureCollection", features: feats },
      punti: { type: "FeatureCollection", features: bozza.map((c) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: c } })) },
    };
  }, [bozza]);

  /* ------------------------------------------------------------- mappa */

  useEffect(() => {
    if (!MAPBOX_TOKEN || !containerRef.current) return;
    let annullato = false;
    let map;
    import("mapbox-gl")
      .then((mod) => {
        if (annullato || !containerRef.current) return;
        const mapboxgl = mod.default;
        mapboxgl.accessToken = MAPBOX_TOKEN;
        map = new mapboxgl.Map({
          container: containerRef.current,
          style: "mapbox://styles/mapbox/satellite-v9",
          center: [centro.lng, centro.lat],
          zoom: 19.3,
          attributionControl: false,
          preserveDrawingBuffer: true,
          dragRotate: false,
          pitchWithRotate: false,
          maxPitch: 0,
        });
        map.touchZoomRotate.disableRotation();
        map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-right");
        map.addControl(new mapboxgl.AttributionControl({ compact: true }));
        mapRef.current = map;

        map.on("load", () => {
          const src = (id) => map.addSource(id, { type: "geojson", data: vuoto });
          ["aree", "ostacoli", "bozza-linea", "bozza-punti"].forEach(src);
          map.addLayer({
            id: "aree-fill", type: "fill", source: "aree",
            paint: { "fill-color": ["coalesce", ["get", "c"], "#f59e0b"], "fill-opacity": ["case", ["==", ["get", "sel"], 1], 0.3, 0.18] },
          });
          map.addLayer({
            id: "aree-line", type: "line", source: "aree",
            paint: { "line-color": ["case", ["==", ["get", "sel"], 1], "#ffffff", ["coalesce", ["get", "c"], "#fbbf24"]], "line-width": ["case", ["==", ["get", "sel"], 1], 3.5, 2.5] },
          });
          map.addLayer({ id: "ostacoli-fill", type: "fill", source: "ostacoli", paint: { "fill-color": "#ef4444", "fill-opacity": 0.45 } });
          map.addLayer({ id: "ostacoli-line", type: "line", source: "ostacoli", paint: { "line-color": "#fecaca", "line-width": 1.5 } });
          map.addLayer({ id: "bozza-line", type: "line", source: "bozza-linea", paint: { "line-color": "#22d3ee", "line-width": 2.5, "line-dasharray": [2, 1] } });
          map.addLayer({ id: "bozza-pts", type: "circle", source: "bozza-punti", paint: { "circle-radius": 5, "circle-color": "#22d3ee", "circle-stroke-color": "#0e7490", "circle-stroke-width": 2 } });
          setMapPronta(true);
        });

        map.on("click", (e) => {
          const m = modoRef.current;
          const pt = [e.lngLat.lng, e.lngLat.lat];
          if (!m) {
            if (manualeRef.current?.click(e)) {
              setSelezionata(null);
              return;
            }
            const loc = lngLatToLocale(centro, pt);
            // selezione di un'area cliccandoci sopra
            const trovata = areeRef.current.find((a) => puntoInPoligono(loc, a.ring.map((p) => lngLatToLocale(centro, p))));
            setSelezionata(trovata ? trovata.id : null);
            return;
          }
          const b = bozzaRef.current;
          // click vicino al primo punto: chiude la figura
          if (b.length >= 3) {
            const p0 = map.project(b[0]);
            if (Math.hypot(p0.x - e.point.x, p0.y - e.point.y) < 12) {
              chiudiBozzaRef.current();
              return;
            }
          }
          setBozza([...b, pt]);
        });
        // trascinamento dell'area selezionata (per posizionare una falda duplicata)
        const inizioTrascina = (e) => {
          if (!spostaRef.current || modoRef.current || manualeRef.current?.colpisce(e)) return;
          const area = areeRef.current.find((a) => a.id === selezRef.current);
          if (!area || !e.lngLat) return;
          const loc = lngLatToLocale(centro, [e.lngLat.lng, e.lngLat.lat]);
          const ring = area.ring.map((q) => lngLatToLocale(centro, q));
          if (!puntoInPoligono(loc, ring)) return;
          e.preventDefault();
          map.dragPan.disable();
          dragRef.current = { id: area.id, start: loc, mosso: false };
        };
        const muoviTrascina = (e) => {
          const d = dragRef.current;
          if (!d || !e.lngLat) return;
          const loc = lngLatToLocale(centro, [e.lngLat.lng, e.lngLat.lat]);
          d.dx = loc.x - d.start.x;
          d.dy = loc.y - d.start.y;
          d.mosso = true;
          if (!d.raf) {
            d.raf = requestAnimationFrame(() => {
              d.raf = 0;
              if (dragRef.current === d) traslaAreaRef.current(d.id, d.dx, d.dy, d);
            });
          }
        };
        const fineTrascina = () => {
          const d = dragRef.current;
          if (!d) return;
          if (d.raf) cancelAnimationFrame(d.raf);
          if (d.mosso) traslaAreaRef.current(d.id, d.dx, d.dy, d);
          dragRef.current = null;
          map.dragPan.enable();
        };
        map.on("mousedown", inizioTrascina);
        map.on("touchstart", inizioTrascina);
        map.on("mousemove", muoviTrascina);
        map.on("touchmove", muoviTrascina);
        map.on("mouseup", fineTrascina);
        map.on("touchend", fineTrascina);
        map.on("dblclick", (e) => {
          if (!modoRef.current) return;
          e.preventDefault();
          chiudiBozzaRef.current();
        });
        map.on("error", (ev) => setErrore(ev?.error?.message || "Errore nel caricamento della mappa."));
      })
      .catch(() => setErrore("Impossibile caricare la mappa satellitare (mapbox-gl)."));

    return () => {
      annullato = true;
      map?.remove();
      mapRef.current = null;
      setMapPronta(false);
    };
    // la mappa si monta una sola volta per questa posizione
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centro.lat, centro.lng]);

  // aggiorna i dati sulla mappa
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapPronta) return;
    map.getSource("aree")?.setData(geo.aree);
    map.getSource("ostacoli")?.setData(geo.ostacoli);
  }, [geo, mapPronta]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapPronta) return;
    map.getSource("bozza-linea")?.setData(geoBozza.linea);
    map.getSource("bozza-punti")?.setData(geoBozza.punti);
  }, [geoBozza, mapPronta]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapPronta) return;
    map.getCanvas().style.cursor = modo ? "crosshair" : spostaAttivo ? "move" : "";
    if (modo) map.doubleClickZoom.disable();
    else map.doubleClickZoom.enable();
  }, [modo, spostaAttivo, mapPronta]);

  /* ------------------------------------------------------ rilievo reale */

  useEffect(() => {
    setRilievo(null);
    setRilievoErr("");
    setScena3d(null);
    setAvviso("");
  }, [centro.lat, centro.lng]);

  async function caricaRilievo() {
    setLavoro("Scarico il rilievo reale da Google Solar…");
    setRilievoErr("");
    try {
      const r = await fetch("/api/solar-layers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lat: centro.lat, lng: centro.lng }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Errore ${r.status}`);
      const ril = decodificaRilievo(j);
      setRilievo(ril);
      setFotoGoogle(true);
      setScena3d(null);
      return ril;
    } catch (e) {
      setRilievoErr(e.message);
      return null;
    } finally {
      setLavoro("");
    }
  }

  // la foto Google va sulla mappa (sotto le aree) così si disegna sulla stessa immagine del rilievo
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapPronta) return;
    const pulisci = () => {
      if (map.getLayer("google-foto-layer")) map.removeLayer("google-foto-layer");
      if (map.getSource("google-foto")) map.removeSource("google-foto");
    };
    pulisci();
    if (!rilievo || !fotoGoogle) return;
    const E = rilievo.estensioneM;
    const c = (x, y) => localeToLngLat(centro, { x, y });
    map.addSource("google-foto", {
      type: "image",
      url: rilievo.fotoDataUrl,
      coordinates: [c(-E, E), c(E, E), c(E, -E), c(-E, -E)],
    });
    map.addLayer({ id: "google-foto-layer", type: "raster", source: "google-foto", paint: { "raster-opacity": 1, "raster-fade-duration": 0 } }, map.getLayer("irr-layer") ? "irr-layer" : "aree-fill");
    return pulisci;
  }, [rilievo, fotoGoogle, mapPronta, centro]);

  /* --------------------------------------------------------- disegno */

  const chiudiBozzaRef = useRef(() => {});
  chiudiBozzaRef.current = () => {
    // toglie i punti doppi (i due click di un doppio click)
    const pulita = [];
    for (const p of bozzaRef.current) {
      const l = pulita[pulita.length - 1];
      if (!l) pulita.push(p);
      else {
        const a = lngLatToLocale(centro, l);
        const b = lngLatToLocale(centro, p);
        if (Math.hypot(a.x - b.x, a.y - b.y) > 0.5) pulita.push(p);
      }
    }
    if (pulita.length < 3) {
      setErrore("Servono almeno 3 punti per chiudere un'area.");
      return;
    }
    setErrore("");
    if (modoRef.current === "ostacolo") {
      const loc = lngLatToLocale(centro, pulita[0]);
      let target = areeRef.current.find((a) => a.id === selezRef.current);
      if (!target) target = areeRef.current.find((a) => puntoInPoligono(loc, a.ring.map((p) => lngLatToLocale(centro, p))));
      if (!target) {
        setErrore("L'ostacolo deve stare dentro un'area: disegna prima l'area o selezionala.");
      } else {
        onPosaChange({
          ...(posaRef.current || {}),
          aree: areeRef.current.map((a) => (a.id === target.id ? { ...a, ostacoli: [...(a.ostacoli || []), pulita] } : a)),
          altezzaM, immagini: posaRef.current?.immagini || null,
        });
      }
      setBozza([]);
      setModo(null);
      return;
    }
    setDaConfigurare({ ring: pulita });
    setBozza([]);
    setModo(null);
  };

  function avviaDisegno(m) {
    pm.interrompi();
    pm.setTogli(false);
    setConfermaCancella(false);
    setErrore("");
    setBozza([]);
    setDaConfigurare(null);
    setModo(m);
  }
  function annullaDisegno() {
    setBozza([]);
    setModo(null);
  }

  function avviaBlocco() {
    if (pm.fase) { pm.interrompi(); return; }
    annullaDisegno();
    setDaConfigurare(null);
    setSelezionata(null);
    setConfermaCancella(false);
    pm.avvia();
  }

  function creaArea(tipo) {
    if (!daConfigurare) return;
    const piano = tipo === "piano";
    const area = {
      id: nuovoId(),
      nome: prossimoNome(aree.map((x) => x.nome), "Area"),
      tipo,
      ring: daConfigurare.ring,
      ostacoli: [],
      tilt: piano ? tiltForm : Math.max(5, Math.min(60, tiltForm)),
      orient: orientForm,
      disposizione: "sud",
      orientamentoModulo: "auto",
      margine: piano ? POSA_DEFAULT.marginePiano : POSA_DEFAULT.margineFalda,
      allinea: true,
    };
    // i prossimi blocchi partono con tipo, inclinazione e distanze adatte a quest'area
    const p = { ...pm.parametri, tipo, tilt: piano ? tiltForm : area.tilt };
    aggiornaPosa({ aree: [...aree, area], parametri: { ...p, filaM: filaProposta(p, modulo, centro.lat) } });
    setSelezionata(area.id);
    setDaConfigurare(null);
  }

  function modificaArea(id, patch) {
    aggiornaPosa({ aree: aree.map((a) => (a.id === id ? { ...a, ...patch } : a)) });
  }
  function eliminaArea(id) {
    aggiornaPosa({ aree: aree.filter((a) => a.id !== id) });
    if (selezionata === id) setSelezionata(null);
  }
  // sposta un'area (e i suoi ostacoli) di dx, dy metri (x = Est, y = Nord)
  const traslaAreaRef = useRef(() => {});
  traslaAreaRef.current = (id, dx, dy, d) => {
    const a = areeRef.current.find((x) => x.id === id);
    if (!a) return;
    let orig = d?.orig;
    if (!orig) {
      orig = { ring: a.ring.map((q) => lngLatToLocale(centro, q)), ost: (a.ostacoli || []).map((o) => o.map((q) => lngLatToLocale(centro, q))) };
      if (d) d.orig = orig;
    }
    const sp = (p) => localeToLngLat(centro, { x: p.x + dx, y: p.y + dy });
    const nuove = areeRef.current.map((x) => (x.id === id ? { ...x, ring: orig.ring.map(sp), ostacoli: orig.ost.map((o) => o.map(sp)) } : x));
    onPosaChange({ ...(posaRef.current || {}), aree: nuove, altezzaM, immagini: posaRef.current?.immagini || null });
  };
  function nudgeArea(id, dx, dy) {
    traslaAreaRef.current(id, dx, dy, null);
  }

  // Duplica un'area: stessa forma, orientamento, pendenza e ostacoli, traslata di fianco in
  // direzione perpendicolare al suo lato più lungo, di tutta la sua larghezza + 1 m di distanza,
  // così le due aree sono parallele e non si toccano. Poi si trascina dove serve.
  function duplicaArea(id) {
    const a = aree.find((x) => x.id === id);
    if (!a) return;
    const loc = a.ring.map((q) => lngLatToLocale(centro, q));
    let lung = 0;
    let ux = 1;
    let uy = 0;
    for (let i = 0; i < loc.length; i++) {
      const p0 = loc[i];
      const p1 = loc[(i + 1) % loc.length];
      const l = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      if (l > lung) {
        lung = l;
        ux = (p1.x - p0.x) / l;
        uy = (p1.y - p0.y) / l;
      }
    }
    let nx = -uy;
    let ny = ux;
    // verso: preferibilmente a Nord (le file successive), altrimenti a Est
    if (ny < -1e-9 || (Math.abs(ny) <= 1e-9 && nx < 0)) {
      nx = -nx;
      ny = -ny;
    }
    const proj = loc.map((p) => p.x * nx + p.y * ny);
    const passo = Math.max(...proj) - Math.min(...proj) + distanzaCopiaM; // larghezza + distanza (default 1 m)
    const sp = (q) => {
      const p = lngLatToLocale(centro, q);
      return localeToLngLat(centro, { x: p.x + nx * passo, y: p.y + ny * passo });
    };
    const copia = {
      ...a,
      id: nuovoId(),
      nome: nomeDistinto(a.nome, aree.map((x) => x.nome)),
      ring: a.ring.map(sp),
      ostacoli: (a.ostacoli || []).map((o) => o.map(sp)),
      auto: false, // una copia è una scelta dell'utente: non viene sostituita da un nuovo rilevamento
    };
    const i = aree.findIndex((x) => x.id === id);
    const nuove = aree.slice();
    nuove.splice(i + 1, 0, copia);
    aggiornaPosa({ aree: nuove });
    setSelezionata(copia.id);
    setSpostaAttivo(true);
  }

  function cancellaTutteLeAree() {
    aggiornaPosa({ aree: [] });
    setSelezionata(null);
    setSpostaAttivo(false);
    setConfermaCancella(false);
  }

  function rimuoviOstacoli(id) {
    modificaArea(id, { ostacoli: [] });
  }
  function cambiaTipo(a, tipo) {
    modificaArea(a.id, {
      tipo,
      tilt: tipo === "piano" ? tiltForm : Math.max(5, Math.min(60, tiltForm)),
      margine: tipo === "piano" ? POSA_DEFAULT.marginePiano : POSA_DEFAULT.margineFalda,
      disposizione: "sud",
    });
  }

  /* -------------------------------------------------------- 3D e immagini */

  async function aspettaMappa(map) {
    await new Promise((res) => {
      let fatto = false;
      const fine = () => { if (!fatto) { fatto = true; res(); } };
      map.once("idle", fine);
      map.triggerRepaint();
      setTimeout(fine, 3000);
    });
  }

  async function generaVista3d() {
    const map = mapRef.current;
    if (!map || !posizionati) return;
    setAvviso("");
    setErrore("");
    // la mappa del sole non deve finire nelle immagini: si spegne prima di fotografare
    if (irraggiamento) {
      setIrraggiamento(false);
      await new Promise((r) => setTimeout(r, 100));
    }
    try {
      // Per riprodurre tutto l'edificio serve il rilievo (quote reali): se manca lo scarico adesso.
      let ril = rilievo;
      let senzaRilievo = false;
      if (!ril) {
        ril = await caricaRilievo();
        senzaRilievo = !ril;
      }
      setLavoro("Preparo la vista 3D…");
      const pianiUsati = ril ? (ril === rilievo ? piani : areeLocali.map((a) => stimaPiano(ril, a.poligono, a.ostacoli))) : [];

      const pannelli = [];
      const areeScena = aree.map((a, i) => ({
        nome: a.nome,
        colore: coloreArea(i),
        tipo: a.tipo,
        poligono: areeLocali[i].poligono,
        ostacoli: areeLocali[i].ostacoli,
        pendenzaDeg: a.tipo === "falda" ? a.tilt : 0,
        azimutDiscesa: azimutArea(a, areeLocali[i].poligono),
        piano: pianiUsati[i] || null,
      }));
      // i blocchi con moduli fuori da ogni area fanno da "area" a se stessi nella vista 3D
      const diBlocco = new Map();
      for (const q of pm.analisi.moduli) {
        let areaIdx = q.areaIdx;
        if (areaIdx < 0) {
          if (!diBlocco.has(q.blocco)) {
            const b = pm.blocchi[q.blocco];
            const contorno = ingombro(b, modulo, centro).contorno;
            diBlocco.set(q.blocco, areeScena.length);
            areeScena.push({
              nome: `Blocco ${q.blocco + 1}`, colore: coloreArea(areeScena.length), tipo: b.tipo, poligono: contorno, ostacoli: [],
              pendenzaDeg: b.tipo === "falda" ? b.tilt : 0, azimutDiscesa: b.az, piano: ril ? stimaPiano(ril, contorno, []) : null,
            });
          }
          areaIdx = diBlocco.get(q.blocco);
        }
        pannelli.push({ cx: q.cx, cy: q.cy, az: q.az, tilt: q.tilt, portrait: q.portrait, areaIdx });
      }

      if (ril) {
        // rilievo reale: foto e quote Google, già sulla stessa griglia locale
        const E = ril.estensioneM;
        setScena3d({
          bounds: { xmin: -E, xmax: E, ymin: -E, ymax: E },
          texture: ril.fotoDataUrl,
          altezzaM,
          aree: areeScena,
          pannelli,
          modulo: { l: modulo.lunghezzaM, w: modulo.larghezzaM },
          rilievo: ril,
        });
        return;
      }

      LAYER_OVERLAY.forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, "visibility", "none"));
      await aspettaMappa(map);
      const textureGrezza = map.getCanvas().toDataURL("image/jpeg", 0.9);
      LAYER_OVERLAY.forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, "visibility", "visible"));
      const texture = await riduciImmagine(textureGrezza, 2000, 0.88);
      const b = map.getBounds();
      const sw = lngLatToLocale(centro, [b.getWest(), b.getSouth()]);
      const ne = lngLatToLocale(centro, [b.getEast(), b.getNorth()]);
      setScena3d({
        bounds: { xmin: sw.x, xmax: ne.x, ymin: sw.y, ymax: ne.y },
        texture,
        altezzaM,
        aree: areeScena.map((a) => ({ ...a, piano: null })),
        pannelli,
        modulo: { l: modulo.lunghezzaM, w: modulo.larghezzaM },
      });
      if (senzaRilievo) setAvviso("Rilievo Google non disponibile per questo indirizzo: la vista 3D mostra solo le aree disegnate (quote stimate dall'altezza indicata), non l'intero edificio.");
    } catch (e) {
      setErrore(`Vista 3D non generata: ${e.message}`);
    } finally {
      setLavoro("");
    }
  }

  // slot 1: pianta + vista 3D corrente (riepilogo incluso); slot 2: una seconda vista 3D a scelta.
  // La vista è sempre quella che l'utente ha in schermo (zoom e angolazione compresi).
  async function salvaImmagini(slot = 1) {
    const map = mapRef.current;
    if (!map || !scena3d || !ref3d.current) return;
    setLavoro("Salvo le immagini nel preventivo…");
    try {
      if (slot === 2 && posa?.immagini && immaginiAttuali) {
        const vista2 = ref3d.current.cattura(null, 1100, 688);
        aggiornaPosa({ immagini: { ...posa.immagini, v3d2: vista2, data: new Date().toISOString() } });
        return;
      }
      const guide = (v) => LAYER_MANUALE_GUIDE.forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, "visibility", v));
      guide("none");
      await aspettaMappa(map);
      const piantaGrezza = map.getCanvas().toDataURL("image/jpeg", 0.9);
      guide("visible");
      const pianta = await riduciImmagine(piantaGrezza, 1300, 0.82);
      const v1 = ref3d.current.cattura(null, 1100, 688);
      const v2 = null;
      const riepilogo = {
        richiesti,
        posizionati,
        capacita: posizionati,
        manuale: true,
        ripartizione: null,
        rilievoReale: Boolean(rilievo),
        kwp: kwpPosati,
        kwpMassimi: kwpPosati,
        modulo: modulo.nome,
        moduloWp: modulo.wp,
        moduloDim: [Math.round(modulo.lunghezzaM * 1000), Math.round(modulo.larghezzaM * 1000)],
        massimo: false,
        aree: pm.blocchi.map((b, i) => {
          const { larg, prof } = ingombro(b, modulo, centro);
          const n = contaModuli(b);
          return {
            nome: `Blocco ${i + 1} (${b.cols} × ${b.righe})`, tipo: b.tipo, tilt: b.tilt, orient: orientApp(b.az),
            disposizione: "sud", moduli: n, capacita: n, areaM2: Math.round(larg * prof), azimutEffettivo: Math.round(b.az),
          };
        }),
      };
      aggiornaPosa({
        immagini: { pianta, v3d1: v1, v3d2: v2, firma: firmaAttuale, riepilogo, data: new Date().toISOString() },
      });
    } catch (e) {
      setErrore(`Immagini non salvate: ${e.message}`);
    } finally {
      setLavoro("");
    }
  }

  function scaricaVista() {
    if (!ref3d.current) return;
    const url = ref3d.current.cattura(null, 1600, 1000); // la vista così com'è, non quella iniziale
    const a = document.createElement("a");
    a.href = url;
    a.download = "simulazione-posa-pannelli.jpg";
    a.click();
  }

  /* --------------------------------------------------------------- UI */

  const sel = pm.scelto ? null : aree.find((a) => a.id === selezionata) || null;
  const selIdx = sel ? aree.indexOf(sel) : -1;
  const selPianta = selIdx >= 0
    ? Math.max(0, areaPoligono(areeLocali[selIdx].poligono) - areeLocali[selIdx].ostacoli.reduce((s, o) => s + areaPoligono(o), 0))
    : 0;
  const selReale = sel?.tipo === "falda" ? selPianta / Math.max(0.05, Math.cos((sel.tilt * Math.PI) / 180)) : selPianta;
  const immagini = posa?.immagini || null;
  const immaginiAttuali = immagini && immagini.firma === firmaAttuale;
  const limite = richiesti > 0;
  const inPiu = limite ? Math.max(0, posizionati - richiesti) : 0;
  const completo = limite && posizionati === richiesti;
  const avvisiPosa = [
    pm.analisi.sovrapposti > 0 && `${pm.analisi.sovrapposti} sovrapposti`,
    pm.analisi.suOstacolo > 0 && `${pm.analisi.suOstacolo} sopra un ostacolo`,
    pm.analisi.fuori > 0 && `${pm.analisi.fuori} fuori dalle aree (in giallo)`,
  ].filter(Boolean);

  if (!MAPBOX_TOKEN) {
    return (
      <div className="sat-preview-fallback">
        <p>
          Simulazione non disponibile: configura la variabile d&apos;ambiente <code>NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN</code>.
        </p>
      </div>
    );
  }

  const contatore = (
    <div className={`st-conta ${completo ? "ok" : ""} ${inPiu ? "oltre" : ""}`}>
      <div className="st-conta-num">
        <b>{posizionati}</b>
        <span>{limite ? ` / ${richiesti}` : ""} moduli</span>
        <em>{kwpPosati.toLocaleString("it-IT")} kWp</em>
      </div>
      <div className="st-barra"><i style={{ width: `${limite ? Math.min(100, (posizionati / richiesti) * 100) : 0}%` }} /></div>
      <div className="st-stato">
        {completo && <span>✓ Impianto completo</span>}
        {inPiu > 0 && (
          <>
            <span>{inPiu === 1 ? "1 modulo" : `${inPiu} moduli`} in più</span>
            <button type="button" className="st-link" onClick={pm.togliExtra}>Togli gli extra</button>
          </>
        )}
        {limite && posizionati < richiesti && <span>{richiesti - posizionati === 1 ? "Manca 1 modulo" : `Mancano ${richiesti - posizionati} moduli`}</span>}
        {!limite && <span>Nessuna taglia impostata</span>}
        {posizionati > 0 && !completo && (
          <button type="button" className="st-link" onClick={() => onAdeguaKwp(kwpPosati)}>Porta l&apos;impianto a {kwpPosati.toLocaleString("it-IT")} kWp</button>
        )}
      </div>
      {avvisiPosa.length > 0 && <div className="st-avviso">Attenzione: {avvisiPosa.join(" · ")}.</div>}
    </div>
  );

  const guida = modo ? (
    <div className="st-guida">
      <p>{modo === "area" ? "Clicca gli angoli dell'area." : "Clicca gli angoli dell'ostacolo."} Chiudi con doppio click o cliccando sul primo punto.</p>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => chiudiBozzaRef.current()} disabled={bozza.length < 3}>Chiudi figura</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBozza((b) => b.slice(0, -1))} disabled={!bozza.length}>↶ Punto</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={annullaDisegno}>Annulla</button>
    </div>
  ) : pm.fase ? (
    <div className="st-guida">
      <p>
        {pm.fase === 1 && "1/3 · Clicca dove va il primo modulo."}
        {pm.fase === 2 && `2/3 · Muovi lungo la fila e clicca (${pm.anteprima?.cols || 1} moduli).`}
        {pm.fase === 3 && `3/3 · Muovi avanti o indietro e clicca (${pm.anteprima ? contaModuli(pm.anteprima) : 0} moduli).`}
      </p>
      {pm.fase > 1 && <button type="button" className="btn btn-primary btn-sm" onClick={pm.termina}>✓ Termina</button>}
      <button type="button" className="btn btn-ghost btn-sm" onClick={pm.interrompi}>Annulla</button>
    </div>
  ) : pm.togli ? (
    <div className="st-guida">
      <p>Clicca un modulo per toglierlo o rimetterlo.</p>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => pm.setTogli(false)}>✓ Fine</button>
    </div>
  ) : confermaCancella ? (
    <div className="st-guida">
      <p>Che cosa vuoi cancellare?</p>
      {pm.blocchi.length > 0 && (
        <button type="button" className="btn btn-primary btn-sm" onClick={() => { pm.eliminaTutti(); setConfermaCancella(false); }}>Tutti i moduli</button>
      )}
      {aree.length > 0 && <button type="button" className="btn btn-primary btn-sm" onClick={cancellaTutteLeAree}>Aree e ostacoli</button>}
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfermaCancella(false)}>Annulla</button>
    </div>
  ) : !pm.scelto && !sel ? (
    <p className="st-nota">
      {!aree.length && !pm.blocchi.length
        ? "Disegna l'area del tetto, poi premi Blocco: un clic per il primo modulo, uno per la fila, uno per le file."
        : !pm.blocchi.length
        ? "Premi Blocco: un clic per il primo modulo, uno per la fila, uno per le file."
        : "Clicca un blocco per modificarlo, trascinalo per spostarlo."}
    </p>
  ) : null;

  const pannelloArea = sel && (
    <div className="st-scheda">
      <div className="st-testa">
        <input type="text" value={sel.nome} onChange={(e) => modificaArea(sel.id, { nome: e.target.value })} aria-label="Nome area" />
        <Tasto piccolo icona="copia" titolo="Duplica l'area (copia parallela da trascinare)" onClick={() => duplicaArea(sel.id)} />
        <Tasto piccolo icona="cestino" titolo="Elimina area" onClick={() => eliminaArea(sel.id)} />
        <Tasto piccolo icona="ok" titolo="Fine modifiche" onClick={() => setSelezionata(null)} />
      </div>
      <div className="posa-seg st-seg">
        <button type="button" className={sel.tipo === "piano" ? "on" : ""} onClick={() => sel.tipo !== "piano" && cambiaTipo(sel, "piano")}>Tetto piano</button>
        <button type="button" className={sel.tipo === "falda" ? "on" : ""} onClick={() => sel.tipo !== "falda" && cambiaTipo(sel, "falda")}>Tetto a falda</button>
      </div>
      <div className="st-campi">
        <label className="st-campo">
          <span>{sel.tipo === "falda" ? "Pendenza °" : "Tilt moduli °"}</span>
          <NumeroConferma value={sel.tilt} min={0} max={60} width="100%" onCommit={(v) => modificaArea(sel.id, { tilt: v })} />
        </label>
        <label className="st-campo" title="0 = Sud, +90 = Ovest, −90 = Est, ±180 = Nord">
          <span>Verso ° (0 = Sud)</span>
          <NumeroConferma value={sel.orient} min={-180} max={180} width="100%" onCommit={(v) => modificaArea(sel.id, { orient: v })} />
        </label>
      </div>
      <details className="st-bussola">
        <summary>Scegli il verso con la bussola</summary>
        <OrientamentoDial value={String(sel.orient)} onChange={(v) => modificaArea(sel.id, { orient: Number(v) })} />
      </details>
      <button type="button" className={`btn btn-sm ${spostaAttivo ? "btn-primary" : "btn-ghost"} st-largo`} onClick={() => setSpostaAttivo((v) => !v)} disabled={Boolean(modo)}>
        <Icona nome="sposta" size={15} /> {spostaAttivo ? "Trascina l'area sulla mappa" : "Sposta area"}
      </button>
      {spostaAttivo && (
        <div className="st-croce">
          {[["dietro", "su", 0, 0.5, "Nord"], ["sinistra", "sinistra", -0.5, 0, "Ovest"], ["destra", "destra", 0.5, 0, "Est"], ["avanti", "giu", 0, -0.5, "Sud"]].map(([k, icona, dx, dy, nome]) => (
            <button key={k} type="button" className={`pm-${k}`} onClick={() => nudgeArea(sel.id, dx, dy)} aria-label={`Sposta a ${nome}`} title={`0,5 m a ${nome}`}>
              <Icona nome={icona} size={16} />
            </button>
          ))}
        </div>
      )}
      <div className="st-campi">
        <label className="st-campo">
          <span>Distanza della copia m</span>
          <NumeroConferma value={distanzaCopiaM} min={0} max={30} step={0.1} width="100%" onCommit={setDistanzaCopiaM} />
        </label>
      </div>
      <p className="st-nota">
        {Math.round(selPianta)} m² in pianta{sel.tipo === "falda" ? ` (≈ ${Math.round(selReale)} m² sulla falda)` : ""} · {perArea[selIdx]} moduli
        {(sel.ostacoli || []).length > 0 && (
          <>
            {" "}· {(sel.ostacoli || []).length} ostacol{(sel.ostacoli || []).length === 1 ? "o" : "i"}{" "}
            <button type="button" className="st-link" onClick={() => rimuoviOstacoli(sel.id)}>rimuovi</button>
          </>
        )}
      </p>
      {rilievo && piani[selIdx] && (() => {
        const pi = piani[selIdx];
        const pend = Math.round(pi.pendenzaDeg);
        const ver = orientApp(pi.azimutDiscesa);
        const piatto = pi.pendenzaDeg < 4;
        return (
          <div className="posa-rilevato">
            <span>
              Dal rilievo: pendenza <strong>{pend}°</strong>
              {piatto ? " (piana)" : <>, verso <strong>{ver}°</strong></>}
              {pi.rms > 0.35 ? " · poco affidabile" : ""}.
            </span>
            {sel.tipo === "falda" && !piatto && (
              <button
                type="button" className="btn btn-ghost btn-sm"
                onClick={() => modificaArea(sel.id, { tilt: Math.max(0, Math.min(60, pend)), orient: Math.max(-180, Math.min(180, ver)) })}
              >
                Usa valori rilevati
              </button>
            )}
          </div>
        );
      })()}
    </div>
  );

  return (
    <div>
      <div className="pw-testa">
        <label className="st-campo pw-modulo">
          <span>Modulo fotovoltaico</span>
          <select
            value={presetModulo}
            onChange={(e) => {
              const pr = PRESET_MODULI.find((x) => x.id === e.target.value);
              if (pr) aggiornaPosa({ modulo: normalizzaModulo(pr) });
            }}
          >
            {PRESET_MODULI.map((pr) => (
              <option key={pr.id} value={pr.id}>{pr.nome} · {Math.round(pr.lunghezzaM * 1000)} × {Math.round(pr.larghezzaM * 1000)} mm</option>
            ))}
            <option value="custom">Personalizzato</option>
          </select>
        </label>
        <label className="st-campo">
          <span>Potenza Wp</span>
          <NumeroConferma value={modulo.wp} min={50} max={1000} step={5} width={80} onCommit={(v) => impostaModulo({ wp: v })} />
        </label>
        <label className="st-campo">
          <span>Lato lungo mm</span>
          <NumeroConferma value={Math.round(modulo.lunghezzaM * 1000)} min={500} max={3500} step={1} width={90} onCommit={(v) => impostaModulo({ lunghezzaM: v / 1000 })} />
        </label>
        <label className="st-campo">
          <span>Lato corto mm</span>
          <NumeroConferma value={Math.round(modulo.larghezzaM * 1000)} min={300} max={2000} step={1} width={90} onCommit={(v) => impostaModulo({ larghezzaM: v / 1000 })} />
        </label>
        {!moduloDefault && <span className="hint">Per {Number(kwpRichiesti) || 0} kWp servono {richiestiTaglia} moduli.</span>}
      </div>

      {errore && <div className="error-box" style={{ marginBottom: 8 }}>{errore}</div>}

      <div className="pw-corpo">
        <div className="posa-mapwrap">
          <div ref={containerRef} className="posa-map" />
          {daConfigurare && (
            <div className="posa-chooser">
              <div className="posa-chooser-box">
                <h4>Che tipo di tetto è quest&apos;area?</h4>
                <p>I moduli cambiano: su un tetto piano sono inclinati su file distanziate, su una falda seguono la pendenza.</p>
                <div className="posa-chooser-btns">
                  <button type="button" className="btn btn-primary" onClick={() => creaArea("piano")}>Tetto piano</button>
                  <button type="button" className="btn btn-primary" onClick={() => creaArea("falda")}>Tetto a falda</button>
                </div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDaConfigurare(null)}>Annulla</button>
              </div>
            </div>
          )}
          <div className="posa-legend">
            <span><i style={{ background: "#1e3a8a" }} /> moduli</span>
            <span><i style={{ background: "#f59e0b" }} /> fuori area</span>
            <span><i style={{ background: "#dc2626" }} /> sovrapposti</span>
            <span><i style={{ background: "#fbbf24" }} /> area</span>
            <span><i style={{ background: "#ef4444" }} /> ostacolo</span>
          </div>
        </div>

        <aside className="pw-strumenti" aria-label="Strumenti di posa">
          {contatore}

          <div className="st-gruppo">
            <div className="st-etichetta">Tetto</div>
            <div className="st-tasti">
              <Tasto icona="area" testo="Area" titolo="Disegna l'area del tetto" attivo={modo === "area"} disabled={!mapPronta} onClick={() => (modo === "area" ? annullaDisegno() : avviaDisegno("area"))} />
              <Tasto icona="ostacolo" testo="Ostacolo" titolo="Disegna un ostacolo (lucernario, camino…)" attivo={modo === "ostacolo"} disabled={!aree.length} onClick={() => (modo === "ostacolo" ? annullaDisegno() : avviaDisegno("ostacolo"))} />
              <Tasto icona="sole" testo="Sole" titolo={irraggiamento ? "Nascondi l'irradiazione solare" : "Mostra l'irradiazione solare"} attivo={irraggiamento} aria-pressed={irraggiamento} disabled={!mapPronta} onClick={() => setIrraggiamento((v) => !v)} />
              <Tasto icona="rilievo" testo="Rilievo" titolo={!rilievo ? "Carica il rilievo reale (foto e quote Google)" : fotoGoogle ? "Nascondi la foto Google" : "Mostra la foto Google"} attivo={Boolean(rilievo) && fotoGoogle} disabled={Boolean(lavoro)} onClick={() => (rilievo ? setFotoGoogle((v) => !v) : caricaRilievo())} />
            </div>
          </div>
          <div className="st-gruppo">
            <div className="st-etichetta">Moduli</div>
            <div className="st-tasti">
              <Tasto
                icona="pannello" testo="Blocco" attivo={Boolean(pm.fase)}
                titolo={pm.rimasti < 1 ? "Impianto completo: non si aggiungono altri moduli" : "Posiziona un blocco di moduli"}
                disabled={!mapPronta || (!pm.fase && pm.rimasti < 1)} onClick={avviaBlocco}
              />
              <Tasto icona="togli" testo="Togli" titolo="Togli o rimetti singoli moduli" attivo={pm.togli} disabled={!pm.blocchi.length} onClick={() => { annullaDisegno(); pm.interrompi(); pm.setTogli((v) => !v); }} />
              <Tasto icona="annulla" testo="Annulla" titolo="Annulla l'ultima modifica ai moduli" disabled={!pm.storia.length} onClick={pm.annullaUltima} />
              <Tasto icona="cestino" testo="Cancella" titolo="Cancella tutti i moduli o tutte le aree" attivo={confermaCancella} disabled={!pm.blocchi.length && !aree.length} onClick={() => { annullaDisegno(); pm.interrompi(); pm.setTogli(false); setConfermaCancella((v) => !v); }} />
            </div>
          </div>

          {guida}
          <ComandiBlocco pm={pm} />
          {pannelloArea}
          {!sel && <ParametriPosa pm={pm} />}

          {(aree.length > 0 || pm.blocchi.length > 0) && (
            <div className="posa-areas st-elenco">
              {pm.blocchi.map((x, k) => (
                <button key={x.id} type="button" className={`posa-area-chip ${x.id === pm.selezionato ? "active" : ""}`} onClick={() => { setSelezionata(null); pm.setSelezionato(x.id === pm.selezionato ? null : x.id); }}>
                  <strong>Blocco {k + 1}</strong> · {contaModuli(x)}
                </button>
              ))}
              {aree.map((a, i) => (
                <button key={a.id} type="button" className={`posa-area-chip ${a.id === selezionata ? "active" : ""}`} onClick={() => { pm.setSelezionato(null); setSelezionata(a.id === selezionata ? null : a.id); }}>
                  <i style={{ background: coloreArea(i) }} />
                  <strong>{a.nome}</strong> · {a.tipo === "piano" ? "piano" : "falda"} · {perArea[i]}
                </button>
              ))}
            </div>
          )}
        </aside>
      </div>

      <Irraggiamento
        attivo={irraggiamento} onAttivo={setIrraggiamento} mapRef={mapRef} mapPronta={mapPronta} centro={centro}
        aree={aree} areeLocali={areeLocali} perditePct={perditePct}
      />

      {rilievo && (
        <div className="posa-rilievo">
          <span className="posa-rilievo-ok">
            Rilievo Google attivo{rilievo.qualita ? ` · qualità ${rilievo.qualita}` : ""}{rilievo.data ? ` · rilievo del ${rilievo.data}` : ""}
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setRilievo(null); setScena3d(null); setAvviso(""); }}>Rimuovi rilievo</button>
          {!rilievo.georefEsatta && (
            <span className="hint" style={{ color: "var(--warn, #b45309)", margin: 0 }}>
              Georeferenziazione approssimata: la foto potrebbe non coincidere perfettamente con la mappa.
            </span>
          )}
        </div>
      )}
      {rilievoErr && <div className="error-box" style={{ marginTop: 8 }}>{rilievoErr}</div>}
      {avviso && <div className="error-box" style={{ marginTop: 8 }}>{avviso}</div>}

      <div className="posa-3d-head">
        <div className="field" style={{ margin: 0 }}>
          <label>{rilievo ? "Altezza del tetto (m) — non usata con il rilievo reale" : "Altezza del tetto/gronda (m) — solo se manca il rilievo"}</label>
          <input
            type="number" min="2" max="40" step="0.5" value={altezzaM} disabled={Boolean(rilievo)}
            onChange={(e) => aggiornaPosa({ altezzaM: Math.max(2, Math.min(40, Number(e.target.value) || 8)) })}
            style={{ maxWidth: 120 }}
          />
        </div>
        <button type="button" className="btn btn-primary" onClick={generaVista3d} disabled={!posizionati || !mapPronta || Boolean(lavoro)}>
          {scena3d ? "Aggiorna vista 3D" : "Genera vista 3D dell'edificio"}
        </button>
      </div>
      {!posizionati && <p className="hint">Posiziona almeno un blocco di moduli per generare la vista 3D.</p>}
      {lavoro && <p className="hint">{lavoro}</p>}

      {scena3d && (
        <div style={{ marginTop: 12 }}>
          <div className="posa-views">
            {[["sud_est", "Da Sud-Est"], ["sud_ovest", "Da Sud-Ovest"], ["nord_est", "Da Nord-Est"], ["alto", "Dall'alto"]].map(([k, l]) => (
              <button key={k} type="button" className="btn btn-ghost btn-sm" onClick={() => ref3d.current?.setVista(k)}>{l}</button>
            ))}
            <span className="posa-sep" style={{ width: 1, alignSelf: "stretch", background: "var(--border)", margin: "0 4px" }} />
            <button type="button" className={`btn btn-sm ${stile3d === "colori" ? "btn-primary" : "btn-ghost"}`} onClick={() => setStile3d("colori")}>Modello a colori</button>
            <button type="button" className={`btn btn-sm ${stile3d === "foto" ? "btn-primary" : "btn-ghost"}`} onClick={() => setStile3d("foto")} disabled={!scena3d.texture}>Foto reale</button>
            <label className="posa-check" style={{ margin: 0 }}>
              <input type="checkbox" checked={aree3d} onChange={(e) => setAree3d(e.target.checked)} />
              Aree colorate
            </label>
            <span className="hint" style={{ margin: 0 }}>Trascina per ruotare, rotellina per lo zoom.</span>
          </div>
          <RoofScene3D ref={ref3d} scena={scena3d} stile={stile3d} mostraAree={aree3d} />
          {scena3d.aree.length > 0 && (
            <div className="posa-legend" style={{ position: "static", marginTop: 6, display: "flex", flexWrap: "wrap", gap: 12 }}>
              {scena3d.aree.map((a) => (
                <span key={a.nome + a.colore}><i style={{ background: a.colore }} /> {a.nome}</span>
              ))}
              <span><i style={{ background: "#1e3a8a" }} /> moduli</span>
              <span><i style={{ background: "#ef4444" }} /> ostacoli</span>
            </div>
          )}
          <div className="posa-actions">
            <button type="button" className="btn btn-primary" onClick={() => salvaImmagini(1)} disabled={Boolean(lavoro)}>
              Usa questa vista nel preventivo (PDF)
            </button>
            {immaginiAttuali && (
              <button type="button" className="btn btn-ghost" onClick={() => salvaImmagini(2)} disabled={Boolean(lavoro)} title="Muovi la vista 3D come preferisci e aggiungila come seconda immagine del PDF">
                {immagini?.v3d2 ? "Sostituisci la seconda vista nel PDF" : "Aggiungi questa vista come seconda immagine"}
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={scaricaVista}>Scarica immagine 3D</button>
          </div>
          <p className="hint">
            {scena3d.rilievo
              ? "Rilievo e foto: Imagery © Google (Solar API). Le quote hanno risoluzione di circa 50 cm: i bordi dei tetti sono addolciti. Simulazione indicativa: verificare ingombri, ombreggiamenti e portata della copertura in sopralluogo."
              : "Simulazione indicativa: la quota e le pareti degli edifici sono stimate dall'altezza indicata, non da un rilievo (carica il rilievo reale per una vista fedele). Verificare ingombri, ombreggiamenti e portata della copertura in sopralluogo."}
          </p>
        </div>
      )}

      {immagini && (
        <div className={immaginiAttuali ? "info-box" : "error-box"} style={{ marginTop: 10 }}>
          {immaginiAttuali
            ? "Le immagini della simulazione sono salvate nel preventivo e compaiono nel PDF."
            : "Le immagini salvate nel preventivo non corrispondono più al layout attuale: rigenera la vista 3D e salvale di nuovo."}
        </div>
      )}
    </div>
  );
}
