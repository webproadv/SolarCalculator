"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { lngLatToLocale, localeToLngLat } from "../lib/roofLayout";
import { decodificaFlusso, scalaFlusso, pixelFlusso, valoreIn, mediaInArea, nomeVerso, COLORI_FLUSSO } from "../lib/irraggiamento";

// Bottone "irradiazione solare": mappa a colori sui tetti (Google Solar) e
// classifica delle aree disegnate (Google + resa PVGIS per pendenza e verso).

const LAYER_MODULI = ["pann-extra-fill", "pann-usati-fill", "pann-usati-line", "man-fill", "man-line"];
const norm180 = (g) => ((((g + 180) % 360) + 360) % 360) - 180;
const numero = (v) => (v === null || v === undefined ? "—" : v.toLocaleString("it-IT"));

// orientamenti di posa di un'area (due se Est-Ovest)
function versi(a) {
  if (a.tipo === "piano" && a.disposizione === "estovest") return [norm180(a.orient - 90), norm180(a.orient + 90)];
  return [norm180(a.orient)];
}
const chiavePvgis = (a, perdite) => `${Math.round(a.tilt)}|${versi(a).map(Math.round).join(",")}|${perdite}`;

function Legenda({ mapRef, mapPronta, centro, flusso, scala }) {
  const [valore, setValore] = useState(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapPronta) return;
    const muovi = (e) => {
      if (!e.lngLat) return;
      const p = lngLatToLocale(centro, [e.lngLat.lng, e.lngLat.lat]);
      setValore(valoreIn(flusso, p.x, p.y));
    };
    map.on("mousemove", muovi);
    map.on("click", muovi); // su telefono: tocca un punto
    return () => { map.off("mousemove", muovi); map.off("click", muovi); };
  }, [mapRef, mapPronta, centro, flusso]);
  const sfumatura = `linear-gradient(90deg, ${COLORI_FLUSSO.map((c) => `rgb(${c.join(",")})`).join(", ")})`;
  return (
    <div className="irr-legenda">
      <span>meno sole · {numero(scala.min)}</span>
      <i style={{ background: sfumatura }} />
      <span>{numero(scala.max)} · più sole</span>
      <strong>{valore === null ? "Punta o tocca il tetto per leggere il valore" : `Qui: ${numero(valore)} kWh/kW·anno`}</strong>
    </div>
  );
}

export default function Irraggiamento({ attivo, onAttivo, mapRef, mapPronta, centro, aree, areeLocali, perditePct, manuale }) {
  const [flusso, setFlusso] = useState(null);
  const [errore, setErrore] = useState("");
  const [carico, setCarico] = useState(false);
  const [soloTetti, setSoloTetti] = useState(true);
  const [moduli, setModuli] = useState(manuale);
  const [rese, setRese] = useState({}); // chiave -> kWh/kWp (null = errore)
  const richiesteRef = useRef(new Set());
  const sitoRef = useRef("");
  sitoRef.current = `${centro.lat},${centro.lng}`;
  const perdite = Number.isFinite(Number(perditePct)) && perditePct !== "" ? Number(perditePct) : 14;

  useEffect(() => {
    setFlusso(null);
    setErrore("");
    setCarico(false);
    setRese({});
    richiesteRef.current = new Set();
    onAttivo(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centro.lat, centro.lng]);
  useEffect(() => { setModuli(manuale); }, [manuale]);

  async function scarica() {
    const sito = sitoRef.current;
    setCarico(true);
    setErrore("");
    try {
      const r = await fetch("/api/irraggiamento", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lat: centro.lat, lng: centro.lng }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Errore ${r.status}`);
      if (sito === sitoRef.current) setFlusso(decodificaFlusso(j));
    } catch (e) {
      if (sito === sitoRef.current) setErrore(e.message);
    } finally {
      if (sito === sitoRef.current) setCarico(false);
    }
  }
  function commuta() {
    if (!attivo && !flusso && !carico) scarica();
    onAttivo(!attivo);
  }

  const scala = useMemo(() => (flusso ? scalaFlusso(flusso) : null), [flusso]);
  const immagine = useMemo(() => {
    if (!flusso || typeof document === "undefined") return null;
    const cv = document.createElement("canvas");
    cv.width = cv.height = flusso.n;
    cv.getContext("2d").putImageData(new ImageData(pixelFlusso(flusso, scala, soloTetti), flusso.n, flusso.n), 0, 0);
    return cv.toDataURL("image/png");
  }, [flusso, scala, soloTetti]);

  // strato colorato sulla mappa, sotto i contorni delle aree
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapPronta || !attivo || !immagine) return;
    const E = flusso.estensioneM;
    const c = (x, y) => localeToLngLat(centro, { x, y });
    map.addSource("irr", { type: "image", url: immagine, coordinates: [c(-E, E), c(E, E), c(E, -E), c(-E, -E)] });
    map.addLayer({ id: "irr-layer", type: "raster", source: "irr", paint: { "raster-opacity": 0.88, "raster-fade-duration": 0 } }, "aree-fill");
    map.setLayoutProperty("aree-fill", "visibility", "none"); // il giallo delle aree falserebbe i colori
    return () => {
      if (mapRef.current !== map) return; // mappa già smontata
      if (map.getLayer("irr-layer")) map.removeLayer("irr-layer");
      if (map.getSource("irr")) map.removeSource("irr");
      map.setLayoutProperty("aree-fill", "visibility", "visible");
    };
  }, [attivo, immagine, mapPronta, mapRef, flusso, centro]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapPronta || !attivo || moduli) return;
    const imposta = (v) => LAYER_MODULI.forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, "visibility", v));
    imposta("none");
    return () => { if (mapRef.current === map) imposta("visible"); };
  }, [attivo, moduli, mapPronta, mapRef]);

  // resa PVGIS di ogni area (una richiesta per ogni combinazione pendenza/verso)
  useEffect(() => {
    if (!attivo) return;
    const sito = sitoRef.current;
    for (const a of aree) {
      const k = chiavePvgis(a, perdite);
      if (richiesteRef.current.has(k)) continue;
      richiesteRef.current.add(k);
      Promise.all(
        versi(a).map(async (orientamentoGradi) => {
          const r = await fetch("/api/pvgis", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ lat: centro.lat, lng: centro.lng, inclinazioneGradi: Math.round(a.tilt), orientamentoGradi: Math.round(orientamentoGradi), perditeSistemaPct: perdite }),
          });
          const j = await r.json();
          if (!r.ok) throw new Error(j.error);
          return j.produzioneAnnuaKwhPerKwp;
        })
      )
        .then((v) => sito === sitoRef.current && setRese((x) => ({ ...x, [k]: Math.round(v.reduce((s, y) => s + y, 0) / v.length) })))
        .catch(() => {
          if (sito !== sitoRef.current) return;
          richiesteRef.current.delete(k); // si riprova alla prossima apertura
          setRese((x) => ({ ...x, [k]: null }));
        });
    }
  }, [attivo, aree, perdite, centro.lat, centro.lng]);

  const classifica = useMemo(() => {
    const righe = aree.map((a, i) => ({
      area: a,
      sole: flusso && areeLocali[i] ? mediaInArea(flusso, areeLocali[i].poligono, areeLocali[i].ostacoli) : null,
      resa: rese[chiavePvgis(a, perdite)],
    }));
    // il dato Google tiene conto delle ombre: ordina quello, se c'è per tutte le aree
    const campo = righe.every((r) => r.sole !== null) ? "sole" : "resa";
    const migliore = Math.max(0, ...righe.map((r) => r[campo] || 0));
    return righe
      .map((r) => ({ ...r, quota: r[campo] && migliore ? Math.round((r[campo] / migliore) * 100) : null }))
      .sort((x, y) => (y[campo] || 0) - (x[campo] || 0));
  }, [aree, areeLocali, flusso, rese, perdite]);

  return (
    <div className="irr">
      <div className="irr-barra">
        <button type="button" className={`btn btn-sm ${attivo ? "btn-primary" : "btn-ghost"}`} onClick={commuta} disabled={!mapPronta} aria-pressed={attivo}>
          ☀ {attivo ? "Nascondi irradiazione solare" : "Mostra irradiazione solare"}
        </button>
        {attivo && carico && <span className="hint" style={{ margin: 0 }}>Scarico i dati di irradiazione…</span>}
        {attivo && flusso && (
          <>
            <label className="posa-check" style={{ margin: 0 }}>
              <input type="checkbox" checked={soloTetti} onChange={(e) => setSoloTetti(e.target.checked)} />
              Solo i tetti
            </label>
            <label className="posa-check" style={{ margin: 0 }}>
              <input type="checkbox" checked={moduli} onChange={(e) => setModuli(e.target.checked)} />
              Mostra i moduli
            </label>
          </>
        )}
        {attivo && errore && <button type="button" className="btn btn-ghost btn-sm" onClick={scarica}>Riprova</button>}
      </div>
      {attivo && errore && (
        <div className="error-box" style={{ marginTop: 8 }}>
          {errore} Puoi comunque confrontare le falde: disegnale e usa la tabella qui sotto.
        </div>
      )}
      {attivo && flusso && <Legenda mapRef={mapRef} mapPronta={mapPronta} centro={centro} flusso={flusso} scala={scala} />}
      {attivo && (
        aree.length ? (
          <div className="irr-tabella">
            <table>
              <thead>
                <tr>
                  <th>Area (dalla migliore)</th>
                  <th>Esposizione</th>
                  <th>Sole sul tetto<small>kWh/kW·anno, con ombre</small></th>
                  <th>Resa PVGIS<small>kWh/kWp·anno, senza ombre</small></th>
                  <th>Rispetto alla migliore</th>
                </tr>
              </thead>
              <tbody>
                {classifica.map(({ area: a, sole, resa, quota }) => (
                  <tr key={a.id}>
                    <td>{a.nome}</td>
                    <td>
                      {a.tipo === "piano" && a.disposizione === "estovest" ? "Est-Ovest" : nomeVerso(a.orient)} · {Math.round(a.tilt)}°
                      {a.tipo === "piano" ? " (tetto piano)" : " (falda)"}
                    </td>
                    <td>{numero(sole)}</td>
                    <td>{resa === undefined ? "…" : numero(resa)}</td>
                    <td>{quota === null ? "—" : `${quota}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="hint">La resa PVGIS usa pendenza e verso scritti nell&apos;area: controllali (clicca l&apos;area) prima di confrontare.</p>
          </div>
        ) : (
          <p className="hint">Disegna le falde con &quot;Disegna area del tetto&quot;: compare la classifica con la resa di ciascuna.</p>
        )
      )}
    </div>
  );
}
