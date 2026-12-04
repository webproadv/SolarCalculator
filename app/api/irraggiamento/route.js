import { NextResponse } from "next/server";
import { elaboraFlusso } from "../../../lib/solarLayers";

export const runtime = "nodejs";
export const maxDuration = 60;

// Irradiazione annua sui tetti della zona, da Google Solar API (dataLayers:get,
// livello annualFlux: kWh/kW/anno, ombre comprese). Stessa GOOGLE_SOLAR_API_KEY
// del rilievo reale.
//
// body: { lat, lng }
// risposta: { n, passoM, estensioneM, valoriB64 (Int16 LE: + tetto, − non tetto, 0 assente),
//             qualita, data, georefEsatta }
export async function POST(req) {
  const { lat, lng } = await req.json();
  if (typeof lat !== "number" || typeof lng !== "number") {
    return NextResponse.json({ error: "Coordinate mancanti o non valide." }, { status: 400 });
  }
  const apiKey = process.env.GOOGLE_SOLAR_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "GOOGLE_SOLAR_API_KEY non configurata: mappa di irradiazione non disponibile." }, { status: 503 });
  }

  try {
    const url =
      `https://solar.googleapis.com/v1/dataLayers:get?location.latitude=${lat}&location.longitude=${lng}` +
      `&radiusMeters=100&view=IMAGERY_AND_ANNUAL_FLUX_LAYERS&requiredQuality=BASE&pixelSizeMeters=0.25&key=${apiKey}`;
    const r = await fetch(url, { cache: "no-store" });
    if (r.status === 404) {
      return NextResponse.json({ error: "Google non ha dati di irradiazione per questa posizione." }, { status: 404 });
    }
    if (!r.ok) {
      const t = await r.text().catch(() => "");
      return NextResponse.json({ error: `Google Solar API (dataLayers): ${r.status} ${t.slice(0, 200)}` }, { status: 502 });
    }
    const layers = await r.json();
    if (!layers.annualFluxUrl) {
      return NextResponse.json({ error: "Google non ha restituito l'irradiazione per questa posizione." }, { status: 404 });
    }
    const scarica = async (u) => {
      const res = await fetch(`${u}${u.includes("?") ? "&" : "?"}key=${apiKey}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`Download livelli Solar fallito (${res.status}).`);
      return res.arrayBuffer();
    };
    const [fluxBuf, maskBuf] = await Promise.all([scarica(layers.annualFluxUrl), layers.maskUrl ? scarica(layers.maskUrl) : null]);
    const out = await elaboraFlusso({ fluxBuf, maskBuf, origine: { lat, lng } });
    const d = layers.imageryDate;
    return NextResponse.json({
      n: out.n,
      passoM: out.passoM,
      estensioneM: out.estensioneM,
      valoriB64: Buffer.from(out.valori.buffer, out.valori.byteOffset, out.valori.byteLength).toString("base64"),
      qualita: layers.imageryQuality || null,
      data: d ? `${String(d.day || 1).padStart(2, "0")}/${String(d.month || 1).padStart(2, "0")}/${d.year}` : null,
      georefEsatta: out.georefEsatta,
    });
  } catch (err) {
    return NextResponse.json({ error: err.message || "Errore nell'elaborazione dell'irradiazione." }, { status: 502 });
  }
}
