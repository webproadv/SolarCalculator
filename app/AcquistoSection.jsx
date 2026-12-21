"use client";

import { useState } from "react";
import { ACQUISTO_DEFAULTS, IPER, analisiAcquisto } from "../lib/calc";
import { descrizioneIpotesi } from "../lib/proiezione";

const euro = (v) => `€ ${Math.round(v || 0).toLocaleString("it-IT", { useGrouping: "always" })}`;
const num = (v) => {
  const n = Number(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};

// L'ammortamento ordinario è sempre incluso; l'iperammortamento si aggiunge a scelta.
const MODI_FISCALI = [
  { id: "ordinario", label: "Ammortamento ordinario" },
  { id: "iper", label: "+ Iperammortamento 2026" },
];

// Anni mostrati nella tabella prima di premere "Mostra tutti".
const ANNI_VISIBILI = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25];

// Fase "Acquisto diretto". Lo stato (opzioni) vive nel Dashboard, che lo
// salva insieme al progetto. `children` = tabelle del flusso di cassa annuo.
export default function AcquistoSection({
  hidden,
  costo,
  onCosto,
  costoStimato,
  costoAccumuloStimato,
  kwp,
  batteriaKwh,
  produzioneKwh,
  consumoKwh,
  econ,
  opzioni,
  setOpzioni,
  onPdf,
  pdfLoading,
  children,
}) {
  const [tuttiGliAnni, setTuttiGliAnni] = useState(false);
  const set = (campo, valore) => setOpzioni((p) => ({ ...p, [campo]: valore }));

  const costoImpianto = num(costo);
  const beneficio = econ.risparmioBolletta + econ.ricavoGSE + econ.ricavoCER;
  const { haAccumulo, iper, semplice, p, conIper, costo: costoTot, costoBase, maggiorazione3Sun: extra3Sun } = analisiAcquisto({
    costoImpianto,
    componenti: { risparmioBolletta: econ.risparmioBolletta, ricavoGSE: econ.ricavoGSE, ricavoCER: econ.ricavoCER },
    kwp,
    batteriaKwh,
    produzioneKwh,
    consumoKwh,
    costoAccumuloStimato,
    opzioni,
  });
  const righe = tuttiGliAnni ? p.righe : p.righe.filter((r) => ANNI_VISIBILI.includes(r.anno));
  const senza = Object.fromEntries(semplice.righe.map((r) => [r.anno, r.cumulato]));
  const fiscaleAttivo = conIper ? "iper" : "ordinario";
  const segno = (v) => `${v < 0 ? "- " : "+ "}${euro(Math.abs(v))}`;

  return (
    <section className="block" id="acquisto" hidden={hidden}>
      <div className="block-desc">
        Il cliente compra l&apos;impianto, incassa tutti i benefici e ammortizza il costo ai fini fiscali. Valori IVA esclusa.
      </div>

      <div className="card">
        <h3>Investimento</h3>
        <div className="field" style={{ marginBottom: 0, maxWidth: 320 }}>
          <label htmlFor="acq-costo">Prezzo dell&apos;impianto (€)</label>
          <input id="acq-costo" type="number" min="0" step="100" value={costo} onChange={(e) => onCosto(e.target.value)} />
          <div className="hint">
            {costoImpianto === costoStimato
              ? "È ancora la stima automatica: inserisci il prezzo reale dell'offerta."
              : `Stima automatica: ${euro(costoStimato)}.`}{" "}
            È lo stesso valore della fase Dimensionamento, usato anche per noleggio e PDF.
          </div>
        </div>
      </div>

      {!(costoImpianto > 0) ? (
        <div className="error-box" style={{ marginTop: 16 }}>Inserisci il prezzo dell&apos;impianto per vedere i risultati.</div>
      ) : (
        <>
          <div className="grid-3" style={{ marginTop: 16 }}>
            <div className="acq-box">
              <div className="v">{euro(beneficio)}</div>
              <div className="l">Beneficio energetico 1° anno</div>
              <div className="d">
                Risparmio {euro(econ.risparmioBolletta)} + GSE {euro(econ.ricavoGSE)} + CER {euro(econ.ricavoCER)}
              </div>
            </div>
            <div className="acq-box">
              <div className="v">{p.rientro ?? "—"} anni</div>
              <div className="l">Rientro con ammortamento</div>
              <div className="d">Senza ammortamento: {semplice.rientro ?? "—"} anni</div>
            </div>
            <div className="acq-box">
              <div className="v">{kwp > 0 ? euro(costoTot / kwp) : "—"}</div>
              <div className="l">Prezzo per kWp</div>
              <div className="d">
                {kwp.toLocaleString("it-IT")} kWp{haAccumulo ? `, accumulo ${batteriaKwh.toLocaleString("it-IT")} kWh` : ""}
              </div>
            </div>
          </div>

          <div className="cashflow-wrap">{children}</div>

          <div className="card" style={{ marginTop: 16 }}>
            <h3>Fiscalità</h3>
            <div className="card-note">L&apos;ammortamento ordinario è sempre incluso; puoi aggiungere l&apos;iperammortamento</div>
            {conIper && extra3Sun > 0 && (
              <div className="ppa-alert warn" style={{ marginTop: 12 }}>
                ⚠️
                <div>
                  <b>Listino maggiorato a causa dell&apos;obbligo di utilizzare pannelli 3Sun ad alta efficienza prodotti in Italia, che hanno un costo maggiore.</b>
                  <br />
                  Prezzo {euro(costoBase)} + maggiorazione {ACQUISTO_DEFAULTS.maggiorazioneIperEurKwp} €/kWp × {kwp.toLocaleString("it-IT")} kWp = {euro(extra3Sun)} → investimento con iperammortamento {euro(costoTot)}.
                </div>
              </div>
            )}
            <div className="mode-tabs-fisco" role="group" aria-label="Fiscalità">
              {MODI_FISCALI.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`fisco-tab ${fiscaleAttivo === m.id ? "active" : ""}`}
                  aria-pressed={fiscaleAttivo === m.id}
                  onClick={() => set("fiscale", m.id)}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="grid-3" style={{ marginTop: 16 }}>
              <div className="field">
                <label htmlFor="acq-aliquota">Aliquota imposta (%)</label>
                <input id="acq-aliquota" type="number" min="0" max="50" step="0.5" value={opzioni.aliquota} onChange={(e) => set("aliquota", e.target.value)} />
                <div className="hint">IRES {ACQUISTO_DEFAULTS.aliquotaPct}%; per ditte e società di persone l&apos;aliquota IRPEF.</div>
              </div>
              <div className="field">
                <label htmlFor="acq-coeff">Coefficiente ammortamento (%)</label>
                <input id="acq-coeff" type="number" min="1" max="100" step="0.5" value={opzioni.coefficiente} onChange={(e) => set("coefficiente", e.target.value)} />
                <div className="hint">Primo anno al 50%. Durata: {p.anniAmmortamento} anni. Da confermare col commercialista.</div>
              </div>
              {conIper && (
                <div className="field">
                  <label htmlFor="acq-cat">Moduli nel Registro ENEA</label>
                  <select id="acq-cat" value={opzioni.categoria} onChange={(e) => set("categoria", e.target.value)}>
                    <option value="">Da verificare / categoria a)</option>
                    <option value="b">Categoria b)</option>
                    <option value="c">Categoria c)</option>
                  </select>
                  <div className="hint">Agevolabili solo b) e c): moduli e celle prodotti nell&apos;UE.</div>
                </div>
              )}
              {conIper && haAccumulo && (
                <div className="field">
                  <label htmlFor="acq-accumulo">Di cui accumulo (€)</label>
                  <input
                    id="acq-accumulo"
                    type="number"
                    min="0"
                    step="100"
                    placeholder={String(Math.round(Math.min(costoImpianto, costoAccumuloStimato)))}
                    value={opzioni.costoAccumulo}
                    onChange={(e) => set("costoAccumulo", e.target.value)}
                  />
                  <div className="hint">Vuoto = stima. Serve per applicare i limiti di costo.</div>
                </div>
              )}
            </div>

            {conIper && !iper.ammesso && (
              <div className="error-box" style={{ marginTop: 4, marginBottom: 0 }}>
                Con questi moduli l&apos;iperammortamento non spetta: seleziona la categoria b) o c) solo dopo averla verificata nel
                Registro ENEA. La proiezione considera il solo ammortamento ordinario.
              </div>
            )}

            {conIper && iper.ammesso && (
              <>
                <div className="grid-3" style={{ marginTop: 4 }}>
                  <div className="acq-box">
                    <div className="v">{euro(iper.costoAgevolabile)}</div>
                    <div className="l">Costo agevolabile</div>
                    <div className="d">Massimale FV {iper.massimaleKwp.toLocaleString("it-IT")} €/kWp</div>
                  </div>
                  <div className="acq-box">
                    <div className="v">{euro(iper.maggiorazione)}</div>
                    <div className="l">Maggiorazione deducibile</div>
                    <div className="d">180% fino a 2,5 milioni di investimento</div>
                  </div>
                  <div className="acq-box good">
                    <div className="v">{euro(p.risparmioIper)}</div>
                    <div className="l">Imposte risparmiate in più</div>
                    <div className="d">Distribuite in {p.anniAmmortamento} anni</div>
                  </div>
                </div>
                {iper.fuoriMassimale > 0 && (
                  <div className="hint" style={{ marginTop: 8 }}>
                    {euro(iper.fuoriMassimale)} del prezzo superano i limiti di costo e non sono maggiorati.
                  </div>
                )}
                {iper.oltreSoglia && (
                  <div className="error-box" style={{ marginTop: 10, marginBottom: 0 }}>
                    L&apos;impianto produce il {Math.round(iper.rapportoFabbisogno * 100)}% del fabbisogno, oltre il limite del{" "}
                    {Math.round(IPER.sogliaFabbisogno * 100)}%: il costo agevolabile è stato ridotto in proporzione. Da verificare in perizia.
                  </div>
                )}
              </>
            )}

            {conIper && (
              <ul className="acq-requisiti">
                <li>Solo imprese con reddito determinato in modo analitico (escluso il regime forfettario) e con imposte sufficienti a usare la deduzione.</li>
                <li>Investimenti dal 1/1/2026 al 30/9/2028; comunicazioni al GSE, con conferma e acconto del 20% entro 60 giorni dall&apos;esito della preventiva; completamento entro il 15/11/2028.</li>
                <li>Servono perizia tecnica asseverata e certificazione contabile (costi non inclusi nei conti).</li>
                <li>Fabbisogno calcolato sui consumi inseriti; la norma fa riferimento ai consumi medi dell&apos;esercizio precedente.</li>
              </ul>
            )}
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <h3>Proiezione anno per anno</h3>
            <div className="card-note">
              Saldi cumulati in euro di oggi, al lordo delle imposte sui benefici energetici. {descrizioneIpotesi()}
            </div>
            <div className="grid-3">
              <div className="acq-box">
                <div className="v">{p.rientro ?? "—"} anni</div>
                <div className="l">Rientro con ammortamento</div>
              </div>
              <div className="acq-box">
                <div className="v">{euro(p.risparmioOrdinario + p.risparmioIper)}</div>
                <div className="l">Risparmio fiscale totale</div>
              </div>
              <div className="acq-box good">
                <div className="v">{euro(p.saldoFinale)}</div>
                <div className="l">Guadagno netto a {ACQUISTO_DEFAULTS.anniProiezione} anni (euro di oggi)</div>
                <div className="d">Senza ammortamento: {euro(semplice.saldoFinale)}</div>
              </div>
            </div>
            <div className="acq-tabella">
              <table className="acq-table">
                <thead>
                  <tr>
                    <th>Anno</th>
                    <th>Benefici energetici</th>
                    <th>Ammortamento</th>
                    {conIper && <th>Extra iper</th>}
                    <th>Saldo senza ammortamento</th>
                    <th>Saldo con ammortamento</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>0</td>
                    <td />
                    <td />
                    {conIper && <td />}
                    <td className="neg">- {euro(costoTot)}</td>
                    <td className="neg">- {euro(costoTot)}</td>
                  </tr>
                  {righe.map((r) => (
                    <tr key={r.anno}>
                      <td>{r.anno}</td>
                      <td>{euro(r.energia)}</td>
                      <td>{euro(r.ordinario)}</td>
                      {conIper && <td>{euro(r.iper)}</td>}
                      <td className={(senza[r.anno] ?? 0) < 0 ? "neg" : "pos"}>{segno(senza[r.anno] ?? 0)}</td>
                      <td className={r.cumulato < 0 ? "neg" : "pos"}>{segno(r.cumulato)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button type="button" className="fisco-tab" style={{ marginTop: 10 }} onClick={() => setTuttiGliAnni((v) => !v)}>
              {tuttiGliAnni ? "Mostra solo gli anni principali" : `Mostra tutti i ${ACQUISTO_DEFAULTS.anniProiezione} anni`}
            </button>
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <h3>Proposta di acquisto</h3>
            <div className="card-note">
              Il PDF Acquisto riporta spesa e benefici a 25 anni con le stesse ipotesi (tariffe energia +4% l&apos;anno, GSE +1% l&apos;anno, degrado pannelli, CER, euro di oggi). Non riporta gli effetti fiscali.
            </div>
            <button type="button" className="acq-pdf" onClick={onPdf} disabled={pdfLoading}>
              {pdfLoading ? "Creazione in corso…" : "📄 Genera PDF Acquisto"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
