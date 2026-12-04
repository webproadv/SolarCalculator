"use client";

import "mapbox-gl/dist/mapbox-gl.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import RoofScene3D from "./RoofScene3D";
import { decodificaRilievo, stimaPiano } from "../lib/rilievo";
import { usePosaManuale, ParametriPosa, ComandiBlocco, LAYER_MANUALE, LAYER_MANUALE_GUIDE } from "./PosaManuale";
import Icona, { Tasto } from "./Icone";
import { contaModuli, ingombro } from "../lib/blocchi";
import Irraggiamento from "./Irraggiamento";
import {
  MODULO,
  lngLatToLocale,
  localeToLngLat,
} from "../lib/roofLayout";

// Simulazione indicativa della posa dei moduli sul tetto.
//
// Flusso: si sceglie il modulo e si piazzano a mano sulla mappa satellitare i blocchi
// di moduli (PosaManuale.jsx), fino a raggiungere la taglia dell'impianto. Gli strumenti
// stanno a destra della mappa. Da lì si genera la vista 3D e si salvano le immagini per il PDF.
//
// Rilievo reale: su richiesta si scarica da Google Solar API il modello delle
// superfici (DSM) e la foto aerea del sito; la vista 3D usa allora il rilievo
// vero (tetti, alberi, edifici vicini) con la foto stesa sopra, e i moduli
// poggiano sul piano della falda misurato.

const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;

// strati di lavoro da togliere quando si fotografa il terreno per la vista 3D
const LAYER_OVERLAY = [...LAYER_MANUALE];

// un colore per blocco nella vista 3D
export const COLORI_AREE = ["#f59e0b", "#22c55e", "#3b82f6", "#ec4899", "#a855f7", "#14b8a6", "#ef4444", "#84cc16"];
const coloreArea = (i) => COLORI_AREE[i % COLORI_AREE.length];

const NESSUNA = []; // la posa non usa più aree disegnate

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

export default function RoofPlanner({
  centro, // { lat, lng }
  pannelliRichiesti,
  kwpRichiesti,
  inclinazioneForm,
  orientamentoForm,
  posa, // { blocchi, parametri, altezzaM, immagini } | null
  onPosaChange,
  onAdeguaKwp,
  perditePct, // perdite di sistema del preventivo (per la resa PVGIS dei blocchi)
}) {
  // aree salvate da versioni precedenti: non si mostrano più, servono solo all'impronta delle immagini
  const areeSalvate = posa?.aree || NESSUNA;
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

  const [confermaCancella, setConfermaCancella] = useState(false);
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
  const posaRef = useRef(null);
  const manualeRef = useRef(null); // gestori della posa manuale
  useEffect(() => { posaRef.current = posa; }, [posa]);

  const aggiornaPosa = useCallback(
    (patch) => onPosaChange({ ...(posa || {}), altezzaM, immagini: posa?.immagini || null, ...patch }),
    [onPosaChange, altezzaM, posa]
  );

  function impostaModulo(patch) {
    const n = normalizzaModulo({ ...modulo, ...patch });
    const pr = PRESET_MODULI.find((x) => Math.abs(x.wp - n.wp) < 0.5 && Math.abs(x.lunghezzaM - n.lunghezzaM) < 0.0005 && Math.abs(x.larghezzaM - n.larghezzaM) < 0.0005);
    aggiornaPosa({ modulo: { ...n, nome: pr ? pr.nome : `Modulo personalizzato ${n.wp} Wp` } });
  }

  /* ------------------------------------------------------------- calcolo */

  const richiesti = richiestiTaglia;
  const pm = usePosaManuale({
    attiva: true, mapRef, mapPronta, centro, modulo, aree: NESSUNA, areeLocali: NESSUNA, posa, posaRef, onPosaChange,
    azPreferito: norm360(180 + orientForm), tiltForm, disegnoInCorso: false,
    massimo: richiesti,
  });
  manualeRef.current = pm.gestori.current;

  const posizionati = pm.analisi.totale;
  const kwpPosati = Math.round(((posizionati * modulo.wp) / 1000) * 100) / 100;
  const firmaAttuale = firmaLayout(areeSalvate, richiesti, moduloDefault ? null : modulo, pm.blocchi);

  // i blocchi visti come "falde": servono al confronto dell'irradiazione
  const falde = useMemo(
    () => pm.blocchi.map((b, i) => ({ id: b.id, nome: `Blocco ${i + 1}`, tipo: b.tipo, tilt: b.tilt, orient: orientApp(b.az) })),
    [pm.blocchi]
  );
  const faldeLocali = useMemo(
    () => pm.blocchi.map((b) => ({ poligono: ingombro(b, modulo, centro).contorno, ostacoli: NESSUNA })),
    [pm.blocchi, modulo, centro]
  );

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

        map.on("load", () => setMapPronta(true)); // gli strati dei moduli li crea PosaManuale
        map.on("click", (e) => manualeRef.current?.click(e));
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

  // la foto Google va sulla mappa (sotto i moduli) così si posa sulla stessa immagine del rilievo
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
    map.addLayer({ id: "google-foto-layer", type: "raster", source: "google-foto", paint: { "raster-opacity": 1, "raster-fade-duration": 0 } }, map.getLayer("irr-layer") ? "irr-layer" : map.getLayer("man-fill") ? "man-fill" : undefined);
    return pulisci;
  }, [rilievo, fotoGoogle, mapPronta, centro]);

  /* --------------------------------------------------------- comandi */

  function avviaBlocco() {
    if (pm.fase) { pm.interrompi(); return; }
    setConfermaCancella(false);
    pm.avvia();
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
      
      // ogni blocco è una "falda" della vista 3D; il piano del tetto si misura dal rilievo
      const areeScena = pm.blocchi.map((b, i) => {
        const contorno = ingombro(b, modulo, centro).contorno;
        return {
          nome: `Blocco ${i + 1}`, colore: coloreArea(i), tipo: b.tipo, poligono: contorno, ostacoli: [],
          pendenzaDeg: b.tipo === "falda" ? b.tilt : 0, azimutDiscesa: b.az, piano: ril ? stimaPiano(ril, contorno, []) : null,
        };
      });
      const pannelli = pm.analisi.moduli.map((q) => ({ cx: q.cx, cy: q.cy, az: q.az, tilt: q.tilt, portrait: q.portrait, areaIdx: q.blocco }));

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
      if (senzaRilievo) setAvviso("Rilievo Google non disponibile per questo indirizzo: la vista 3D mostra i moduli su volumi stimati dall'altezza indicata, non l'edificio reale.");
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

  const immagini = posa?.immagini || null;
  const immaginiAttuali = immagini && immagini.firma === firmaAttuale;
  const limite = richiesti > 0;
  const inPiu = limite ? Math.max(0, posizionati - richiesti) : 0;
  const completo = limite && posizionati === richiesti;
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
      {pm.analisi.sovrapposti > 0 && <div className="st-avviso">Attenzione: {pm.analisi.sovrapposti} moduli sovrapposti.</div>}
    </div>
  );

  const guida = pm.fase ? (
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
      <p>Cancellare tutti i moduli?</p>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => { pm.eliminaTutti(); setConfermaCancella(false); }}>Sì, cancella</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfermaCancella(false)}>No</button>
    </div>
  ) : !pm.scelto ? (
    <p className="st-nota">
      {!pm.blocchi.length
        ? "Premi Blocco: un clic per il primo modulo, uno per la fila, uno per le file."
        : "Clicca un blocco per modificarlo, trascinalo per spostarlo."}
    </p>
  ) : null;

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

      {contatore}

      <div className="pw-corpo">
        <div className="posa-mapwrap">
          <div ref={containerRef} className="posa-map" />
          <div className="posa-legend">
            <span><i style={{ background: "#1e3a8a" }} /> moduli</span>
            <span><i style={{ background: "#dc2626" }} /> sovrapposti</span>
          </div>
        </div>

        <aside className="pw-strumenti" aria-label="Strumenti di posa">
          <div className="st-tasti">
            <Tasto
              icona="pannello" testo="Blocco" attivo={Boolean(pm.fase)}
              titolo={pm.rimasti < 1 ? "Impianto completo: non si aggiungono altri moduli" : "Posiziona un blocco di moduli"}
              disabled={!mapPronta || (!pm.fase && pm.rimasti < 1)} onClick={avviaBlocco}
            />
            <Tasto icona="togli" testo="Togli" titolo="Togli o rimetti singoli moduli" attivo={pm.togli} disabled={!pm.blocchi.length} onClick={() => { pm.interrompi(); setConfermaCancella(false); pm.setTogli((v) => !v); }} />
            <Tasto icona="annulla" testo="Annulla" titolo="Annulla l'ultima modifica ai moduli" disabled={!pm.storia.length} onClick={pm.annullaUltima} />
            <Tasto icona="cestino" testo="Cancella" titolo="Cancella tutti i moduli" attivo={confermaCancella} disabled={!pm.blocchi.length} onClick={() => { pm.interrompi(); pm.setTogli(false); setConfermaCancella((v) => !v); }} />
            <Tasto icona="sole" testo="Sole" titolo={irraggiamento ? "Nascondi l'irradiazione solare" : "Mostra l'irradiazione solare"} attivo={irraggiamento} aria-pressed={irraggiamento} disabled={!mapPronta} onClick={() => setIrraggiamento((v) => !v)} />
            <Tasto icona="rilievo" testo="Rilievo" titolo={!rilievo ? "Carica il rilievo reale (foto e quote Google)" : fotoGoogle ? "Nascondi la foto Google" : "Mostra la foto Google"} attivo={Boolean(rilievo) && fotoGoogle} disabled={Boolean(lavoro)} onClick={() => (rilievo ? setFotoGoogle((v) => !v) : caricaRilievo())} />
          </div>

          {guida}
          {!pm.togli && !confermaCancella && <ComandiBlocco pm={pm} />}
          {!pm.scelto && !pm.togli && !confermaCancella && <ParametriPosa pm={pm} />}
        </aside>
      </div>

      {pm.blocchi.length > 0 && (
        <div className="posa-areas st-elenco">
          {pm.blocchi.map((x, k) => (
            <button key={x.id} type="button" className={`posa-area-chip ${x.id === pm.selezionato ? "active" : ""}`} onClick={() => pm.setSelezionato(x.id === pm.selezionato ? null : x.id)}>
              <strong>Blocco {k + 1}</strong> · {contaModuli(x)} moduli
            </button>
          ))}
        </div>
      )}

      <Irraggiamento
        attivo={irraggiamento} onAttivo={setIrraggiamento} mapRef={mapRef} mapPronta={mapPronta} centro={centro}
        aree={falde} areeLocali={faldeLocali} perditePct={perditePct}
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
              Blocchi colorati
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
