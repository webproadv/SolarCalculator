"use client";

// Parti del PDF "Analisi energetica" legate alla modalità di vendita:
// finestra di scelta prima della stampa, sezione Acquisto diretto e sezione PPA
// (queste ultime solo con i numeri del cliente).

import PdfFooter from "./PdfFooter";
import { ACQUISTO_DEFAULTS, IPER } from "../lib/calc";
import { CONSULENTI } from "../lib/consulenti";
import { IPOTESI, BUSINESS_PLAN, descrizioneIpotesi } from "../lib/proiezione";

const grp = (v, d = 0) =>
  (Number.isFinite(v) ? v : 0).toLocaleString("it-IT", { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: "always" });
const eur = (v, d = 0) => `€ ${grp(v, d)}`;
const anniTxt = (v) => grp(v, 1).replace(/,0$/, "");

export const MODALITA = [
  { id: "acquisto", nome: "Acquisto diretto", nota: "Il cliente compra l'impianto, con ammortamento fiscale" },
  { id: "noleggio", nome: "Noleggio operativo", nota: "Rata mensile, impianto noleggiato" },
  { id: "ppa", nome: "PPA", nota: "Il cliente compra l'energia a tariffa fissa" },
  { id: "business", nome: "Business Plan Immissione", nota: "Tabella anno per anno su 20 anni: autoconsumo, GSE, CER, costi, flusso di cassa" },
];

// Finestra mostrata premendo "Stampa Analisi".
export function StampaDialog({ aperta, onChiudi, onStampa, selezione, setSelezione, consulenteId, setConsulenteId, ppaPronto }) {
  if (!aperta) return null;
  const attive = MODALITA.filter((m) => selezione[m.id] && (m.id !== "ppa" || ppaPronto));
  const set = (id, v) => setSelezione((s) => ({ ...s, [id]: v }));
  return (
    <div className="modal-overlay screen-only" onClick={onChiudi}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-label="Stampa analisi" onClick={(e) => e.stopPropagation()}>
        <h3>Stampa analisi</h3>
        <p className="modal-desc">Scegli quali soluzioni economiche inserire nel PDF e quale consulente indicare.</p>

        <fieldset className="stampa-gruppo">
          <legend>Soluzioni da inserire</legend>
          {MODALITA.map((m) => {
            const bloccata = m.id === "ppa" && !ppaPronto;
            return (
              <label key={m.id} className={`stampa-opz${bloccata ? " off" : ""}`}>
                <input
                  type="checkbox"
                  checked={Boolean(selezione[m.id]) && !bloccata}
                  disabled={bloccata}
                  onChange={(e) => set(m.id, e.target.checked)}
                />
                <span>
                  <b>{m.nome}</b>
                  <small>{bloccata ? "Inserisci prima il costo effettivo dell'impianto nella fase PPA" : m.nota}</small>
                </span>
              </label>
            );
          })}
        </fieldset>

        <fieldset className="stampa-gruppo">
          <legend>Consulente nel documento</legend>
          {CONSULENTI.map((c) => (
            <label key={c.id} className="stampa-opz">
              <input type="radio" name="consulente-stampa" checked={consulenteId === c.id} onChange={() => setConsulenteId(c.id)} />
              <span>
                <b>{c.nome}</b>
                <small>{c.ruolo} · {c.telefono} · {c.email}</small>
              </span>
            </label>
          ))}
        </fieldset>

        {attive.length === 0 && <div className="save-feedback error" style={{ marginBottom: 10 }}>Seleziona almeno una soluzione.</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onChiudi}>Annulla</button>
          <button type="button" className="btn btn-primary" disabled={attive.length === 0} onClick={onStampa}>Stampa</button>
        </div>
      </div>
    </div>
  );
}

// Scelta del solo consulente, prima di generare i PDF Noleggio, Acquisto e PPA.
export function ConsulenteDialog({ titolo, onChiudi, onConferma, consulenteId, setConsulenteId }) {
  if (!titolo) return null;
  return (
    <div className="modal-overlay screen-only" onClick={onChiudi}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-label={titolo} onClick={(e) => e.stopPropagation()}>
        <h3>{titolo}</h3>
        <p className="modal-desc">Scegli il consulente da indicare nel documento.</p>
        <fieldset className="stampa-gruppo">
          <legend>Consulente nel documento</legend>
          {CONSULENTI.map((c) => (
            <label key={c.id} className="stampa-opz">
              <input type="radio" name="consulente-pdf" checked={consulenteId === c.id} onChange={() => setConsulenteId(c.id)} />
              <span>
                <b>{c.nome}</b>
                <small>{c.ruolo} · {c.telefono} · {c.email}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onChiudi}>Annulla</button>
          <button type="button" className="btn btn-primary" onClick={onConferma}>Genera PDF</button>
        </div>
      </div>
    </div>
  );
}

const ANNI_STAMPA = [1, 2, 3, 5, 7, 10, 12, 15, 20, 25];

// Sezione "Acquisto diretto": cosa spende e cosa incassa il cliente.
export function SezioneAcquisto({ titolo = "Acquisto diretto", lettera, pagina, totale, consulente, company, a, kwp, batteriaKwh, econ, opzioni, children }) {
  const { p, semplice, iper, conIper, costo, costoBase, maggiorazione3Sun: extra3Sun } = a;
  const beneficio = econ.risparmioBolletta + econ.ricavoGSE + econ.ricavoCER;
  const righe = p.righe.filter((r) => ANNI_STAMPA.includes(r.anno));
  const senza = Object.fromEntries(semplice.righe.map((r) => [r.anno, r.cumulato]));
  const totEnergia = p.righe.reduce((t, r) => t + r.energia, 0);
  const saldo = (v) => `${v < 0 ? "− " : "+ "}${eur(Math.abs(v))}`;
  return (
    <div className="pr-page pr-compact">
      <div className="pr-running-header">
        <span>{company.ragioneSociale}</span>
        <span>Sezione {lettera} — {titolo}</span>
      </div>
      <h2 className="pr-h2"><span className="pr-section-tag pr-tag-acquisto">{lettera}</span>Soluzione economica — {titolo}</h2>
      <p className="pr-lead" style={{ marginBottom: 10 }}>Il cliente acquista l&apos;impianto, incassa tutti i benefici energetici e ammortizza il costo ai fini fiscali. Valori IVA esclusa.</p>

      {extra3Sun > 0 && (
        <p className="pr-note" style={{ margin: "0 0 8px", fontSize: 10, fontWeight: 700 }}>
          Listino maggiorato a causa dell&apos;obbligo di utilizzare pannelli 3Sun ad alta efficienza prodotti in Italia, che hanno un costo maggiore.
        </p>
      )}

      <div className="pb-kpis">
        <div className="pb-kpi"><span className="v">{eur(costo)}</span><span className="l">Investimento{kwp > 0 ? ` · ${eur(costo / kwp)}/kWp` : ""}</span></div>
        <div className="pb-kpi"><span className="v">{eur(beneficio)}</span><span className="l">Beneficio energetico 1° anno</span></div>
        <div className="pb-kpi"><span className="v">{p.rientro != null ? `${grp(p.rientro, 1)} anni` : "—"}</span><span className="l">Rientro con ammortamento{semplice.rientro != null ? ` (senza: ${grp(semplice.rientro, 1)})` : ""}</span></div>
        <div className="pb-kpi"><span className="v">{p.saldoFinale ? eur(p.saldoFinale) : "—"}</span><span className="l">Guadagno netto a {ACQUISTO_DEFAULTS.anniProiezione} anni (euro di oggi)</span></div>
      </div>

      <h3 className="pr-h3" style={{ marginTop: 10 }}>Investimento e beneficio del primo anno</h3>
      <table className="pr-table">
        <tbody>
          {extra3Sun > 0 && (
            <>
              <tr><td>Prezzo di listino dell&apos;impianto (IVA esclusa) — {grp(kwp, 2)} kWp{batteriaKwh > 0 ? ` + accumulo ${grp(batteriaKwh)} kWh` : ""}</td><td className="num">{eur(costoBase)}</td></tr>
              <tr><td>Maggiorazione pannelli 3Sun ({grp(ACQUISTO_DEFAULTS.maggiorazioneIperEurKwp)} €/kWp × {grp(kwp, 2)} kWp)</td><td className="num">{eur(extra3Sun)}</td></tr>
            </>
          )}
          <tr><td>{extra3Sun > 0 ? "Investimento con iperammortamento" : "Prezzo dell'impianto (IVA esclusa)"} — {grp(kwp, 2)} kWp{batteriaKwh > 0 ? ` + accumulo ${grp(batteriaKwh)} kWh` : ""}</td><td className="num">{eur(costo)}</td></tr>
          <tr><td>Risparmio in bolletta</td><td className="num">{eur(econ.risparmioBolletta)}</td></tr>
          <tr><td>Ricavo GSE (ritiro dedicato)</td><td className="num">{eur(econ.ricavoGSE)}</td></tr>
          <tr><td>Ricavo CER</td><td className="num">{eur(econ.ricavoCER)}</td></tr>
          <tr className="total"><td>Beneficio energetico 1° anno</td><td className="num">{eur(beneficio)}</td></tr>
        </tbody>
      </table>

      <h3 className="pr-h3" style={{ marginTop: 10 }}>Flusso di cassa del primo anno</h3>
      {children}

      <h3 className="pr-h3" style={{ marginTop: 10 }}>
        Proiezione a {ACQUISTO_DEFAULTS.anniProiezione} anni — con ammortamento ordinario{conIper ? " e iperammortamento 2026" : ""}
      </h3>
      <p className="pr-note" style={{ margin: "0 0 4px", fontSize: 9 }}>
        Aliquota {grp(Number(String(opzioni.aliquota).replace(",", ".")) || 0, 1)}%, coefficiente di ammortamento {grp(Number(String(opzioni.coefficiente).replace(",", ".")) || 0, 1)}% (primo anno al 50%).
        Risparmio fiscale totale {eur(p.risparmioOrdinario + p.risparmioIper)}.
        {conIper && iper.ammesso ? ` Costo agevolabile ${eur(iper.costoAgevolabile)}, maggiorazione ${eur(iper.maggiorazione)}, imposte risparmiate in più ${eur(p.risparmioIper)}.` : ""}
        {conIper && !iper.ammesso ? " L'iperammortamento non è applicato (moduli non verificati nel Registro ENEA)." : ""}
      </p>
      <table className="pr-table" style={{ fontSize: 8.5 }}>
        <thead>
          <tr>
            <th>Anno</th>
            <th className="num">Benefici energetici</th>
            <th className="num">Ammortamento{conIper ? " + iper" : ""}</th>
            <th className="num">Saldo senza ammortamento</th>
            <th className="num">Saldo con ammortamento</th>
          </tr>
        </thead>
        <tbody>
          <tr><td>0</td><td className="num" /><td className="num" /><td className="num">− {eur(costo)}</td><td className="num">− {eur(costo)}</td></tr>
          {righe.map((r) => (
            <tr key={r.anno}>
              <td>{r.anno}</td>
              <td className="num">{eur(r.energia)}</td>
              <td className="num">{eur(r.ordinario + r.iper)}</td>
              <td className="num">{saldo(senza[r.anno] ?? 0)}</td>
              <td className="num">{saldo(r.cumulato)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="pr-note" style={{ margin: "4px 0 0", fontSize: 8 }}>
        Benefici nell&apos;anno indicato (nel totale dei {ACQUISTO_DEFAULTS.anniProiezione} anni: {eur(totEnergia)}); saldi cumulati in euro di oggi. {descrizioneIpotesi(IPOTESI)}
        {conIper ? " L'iperammortamento richiede perizia tecnica asseverata; da confermare con il commercialista." : " Effetti fiscali da confermare con il commercialista."}
      </p>

      <PdfFooter pagina={pagina} totale={totale} consulente={consulente} />
    </div>
  );
}

// Sezione "PPA": solo la prospettiva del cliente.
export function SezionePpa({ lettera, pagina, totale, consulente, company, r, prezzoMedio, kwp, produzioneKwh, f1BollettaKwh }) {
  const durTxt = anniTxt(r.durata);
  const risp = r.risparmioAnnuoCliente;
  const righe = (r.serieCliente || []).filter((x) => x.inPpa).slice(0, 12).map((x) => ({ anno: x.anno, senza: x.senza, con: x.con, cum: x.cumRisparmio }));
  return (
    <div className="pr-page">
      <div className="pr-running-header">
        <span>{company.ragioneSociale}</span>
        <span>Sezione {lettera} — PPA</span>
      </div>
      <h2 className="pr-h2"><span className="pr-section-tag pr-tag-ppa">{lettera}</span>Soluzione economica — PPA (acquisto dell&apos;energia)</h2>
      <p className="pr-lead" style={{ marginBottom: 10 }}>
        Il cliente non acquista l&apos;impianto: viene installato senza spese di investimento e il cliente compra l&apos;energia prodotta a una tariffa fissa per {durTxt} anni. Valori IVA esclusa.
      </p>

      <div className="pb-kpis">
        <div className="pb-kpi"><span className="v">{r.spesaAnnuaNetta > 0 ? eur(r.spesaAnnuaNetta) : "—"}</span><span className="l">Spesa annua in bolletta oggi</span></div>
        <div className="pb-kpi"><span className="v">{r.spesaDuranteAnnua != null ? eur(r.spesaDuranteAnnua) : "—"}</span><span className="l">Spesa annua durante il PPA</span></div>
        <div className="pb-kpi"><span className="v">{risp != null ? eur(risp) : "—"}</span><span className="l">Risparmio annuo{r.risparmioBollettaPct != null ? ` (${grp(r.risparmioBollettaPct, 1)}% della bolletta)` : ""}</span></div>
        <div className="pb-kpi"><span className="v">{r.spesaDopoAnnua != null ? eur(r.spesaDopoAnnua) : "—"}</span><span className="l">Spesa annua dopo il PPA</span></div>
      </div>

      <h3 className="pr-h3" style={{ marginTop: 10 }}>L&apos;accordo</h3>
      <table className="pr-table">
        <tbody>
          <tr><td>Durata dell&apos;accordo</td><td className="num">{durTxt} anni</td></tr>
          <tr><td>Tariffa fissa dell&apos;energia</td><td className="num">{eur(r.tariffa, 3)}/kWh</td></tr>
          <tr><td>Prezzo medio pagato oggi</td><td className="num">{prezzoMedio > 0 ? `${eur(prezzoMedio, 3)}/kWh` : "—"}</td></tr>
          {r.scontoPct != null && <tr><td>Riduzione sul prezzo dell&apos;energia acquistata</td><td className="num">{grp(r.scontoPct, 1)}%</td></tr>}
          <tr><td>Anticipo del cliente</td><td className="num">{r.anticipo > 0 ? eur(r.anticipo) : "Nessuno"}</td></tr>
          <tr><td>Impianto</td><td className="num">{grp(kwp, 2)} kWp · {grp(produzioneKwh)} kWh/anno</td></tr>
          <tr><td>Energia acquistata a tariffa fissa (fascia F1)</td><td className="num">{grp(r.f1Kwh)} kWh/anno</td></tr>
        </tbody>
      </table>

      <h3 className="pr-h3" style={{ marginTop: 10 }}>Vantaggi per il cliente</h3>
      <table className="pr-table">
        <thead><tr><th></th><th className="num">1° anno</th><th className="num">Totale {durTxt} anni (euro di oggi)</th></tr></thead>
        <tbody>
          <tr><td>Bolletta attuale</td><td className="num">{eur(r.spesaAnnuaNetta)}</td><td className="num">{r.spesaSenzaTotale != null ? eur(r.spesaSenzaTotale) : "—"}</td></tr>
          <tr><td>Spesa durante il PPA</td><td className="num">{r.spesaDuranteAnnua != null ? eur(r.spesaDuranteAnnua) : "—"}</td><td className="num">{r.spesaDuranteTotale != null ? eur(r.spesaDuranteTotale) : "—"}</td></tr>
          <tr className="total"><td>Risparmio in bolletta</td><td className="num">{risp != null ? eur(risp) : "—"}</td><td className="num">{r.risparmioTotaleCliente != null ? eur(r.risparmioTotaleCliente) : "—"}</td></tr>
          <tr><td>Spesa annua dopo la scadenza del PPA (impianto di proprietà del cliente)</td><td className="num">{r.spesaDopoAnnua != null ? eur(r.spesaDopoAnnua) : "—"}</td><td className="num" /></tr>
          {r.risparmioCliente25 != null && (
            <tr className="total"><td>Risparmio cumulato a {IPOTESI.anni} anni (PPA + impianto di proprietà dopo il PPA)</td><td className="num" /><td className="num">{eur(r.risparmioCliente25)}</td></tr>
          )}
          {r.spesaDopoAnnua != null && r.spesaAnnuaNetta > 0 && (
            <tr><td>Risparmio annuo dopo il PPA rispetto a oggi{r.risparmioDopoPct != null ? ` (${grp(r.risparmioDopoPct, 1)}%)` : ""}</td><td className="num">{eur(r.spesaAnnuaNetta - r.spesaDopoAnnua)}</td><td className="num" /></tr>
          )}
        </tbody>
      </table>

      {righe.length > 0 && (
        <>
          <h3 className="pr-h3" style={{ marginTop: 10 }}>Risparmio anno per anno</h3>
          <table className="pr-table" style={{ fontSize: 8.5 }}>
            <thead><tr><th>Anno</th><th className="num">Senza PPA</th><th className="num">Con PPA</th><th className="num">Risparmio cumulato (euro di oggi)</th></tr></thead>
            <tbody>
              {righe.map((x) => (
                <tr key={x.anno}><td>{x.anno}</td><td className="num">{eur(x.senza)}</td><td className="num">{eur(x.con)}</td><td className="num">{eur(x.cum)}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <p className="pr-note" style={{ margin: "4px 0 0", fontSize: 8.5 }}>
        Il risparmio è la differenza tra il prezzo dell&apos;energia (che cresce del {IPOTESI.aumentoTariffePct}% l&apos;anno) e la tariffa fissa sull&apos;energia F1 acquistata, che cala con il degrado dei pannelli (importi dell&apos;anno; cumulato in euro di oggi, svalutazione {IPOTESI.svalutazionePct}%). Valori indicativi, non vincolanti.
      </p>

      <PdfFooter pagina={pagina} totale={totale} consulente={consulente} />
    </div>
  );
}

// Proiezione del noleggio (PDF): benefici che crescono, rata fissa, saldo in euro di oggi.
const ANNI_NOLEGGIO = [1, 5, 10, 15, 20, 25];
export function ProiezioneNoleggioPdf({ prn, anniNoleggio }) {
  // Con le spese di istruttoria la pagina ha una riga in più nella tabella dei dati:
  // per restare in una pagina si toglie l'anno 15 dalla proiezione.
  const compatta = prn.righe[0]?.istruttoria > 0;
  const righe = prn.righe.filter((r) => (ANNI_NOLEGGIO.includes(r.anno) && !(compatta && r.anno === 15)) || r.anno === anniNoleggio);
  const saldo = (v) => `${v < 0 ? "− " : "+ "}${eur(Math.abs(v))}`;
  return (
    <>
      <h3 className="pr-h3" style={{ marginTop: 8 }}>Proiezione a {prn.righe.length} anni (noleggio di {anniTxt(anniNoleggio)} anni)</h3>
      <table className="pr-table" style={{ fontSize: 8.5 }}>
        <thead>
          <tr>
            <th>Anno</th>
            <th className="num">Benefici energetici</th>
            <th className="num">Deduzione</th>
            <th className="num">Rata</th>
            <th className="num">Saldo cumulato</th>
          </tr>
        </thead>
        <tbody>
          {righe.map((r) => (
            <tr key={r.anno}>
              <td>{r.anno}</td>
              <td className="num">{eur(r.benefici)}</td>
              <td className="num">{r.deduzione ? eur(r.deduzione) : "—"}</td>
              <td className="num">{r.rata ? `− ${eur(r.rata + (r.istruttoria || 0))}` : "—"}</td>
              <td className="num">{saldo(r.cumulato)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="pr-note" style={{ margin: "3px 0 0", fontSize: 8 }}>
        Importi dell&apos;anno indicato; saldo cumulato in euro di oggi.{prn.righe[0]?.istruttoria > 0 ? ` L'anno 1 include € ${Math.round(prn.righe[0].istruttoria).toLocaleString("it-IT")} di spese di istruttoria.` : ""} {descrizioneIpotesi(IPOTESI)}
      </p>
    </>
  );
}

// Business Plan Immissione: 20 anni di autoconsumo, GSE, CER, costi e flusso di cassa.
export function SezioneBusinessPlan({ lettera, pagina, totale, consulente, company, bp, kwp }) {
  const ANNI = bp.righe.length;
  const k = (v) => grp(v, 0);
  const t3 = (v) => (v > 0 ? grp(v, 3) : "—");
  const e = (v) => (Math.abs(v) < 0.5 ? "—" : grp(v, 0));
  const saldo = (v) => `${v < 0 ? "− " : ""}${grp(Math.abs(v), 0)}`;
  const t = bp.totali;
  return (
    <div className="pr-page pr-compact pr-bp">
      <div className="pr-running-header">
        <span>{company.ragioneSociale}</span>
        <span>Sezione {lettera} — Business Plan Immissione</span>
      </div>
      <h2 className="pr-h2"><span className="pr-section-tag pr-tag-acquisto">{lettera}</span>Business Plan Immissione — {ANNI} anni</h2>
      <p className="pr-lead" style={{ marginBottom: 8 }}>
        Autoconsumo valorizzato al prezzo dell'energia; la quota non autoconsumata è ceduta alla rete (GSE) e in parte condivisa in CER. {grp(kwp, 2)} kWp. Valori IVA esclusa.
      </p>

      <div className="pb-kpis">
        <div className="pb-kpi"><span className="v">{bp.costoImpianto > 0 ? eur(bp.costoImpianto) : "—"}</span><span className="l">Investimento</span></div>
        <div className="pb-kpi"><span className="v">{eur(bp.righe[0].flusso)}</span><span className="l">Flusso di cassa 1° anno</span></div>
        <div className="pb-kpi"><span className="v">{bp.rientro != null ? `${grp(bp.rientro, 1)} anni` : "—"}</span><span className="l">Rientro (euro di oggi)</span></div>
        <div className="pb-kpi"><span className="v">{eur(bp.saldoFinale)}</span><span className="l">Saldo a {ANNI} anni (euro di oggi)</span></div>
      </div>

      <table className="pr-table pr-bp-table">
        <thead>
          <tr>
            <th rowSpan="2">Anno</th>
            <th colSpan="3" className="num">Autoconsumo</th>
            <th colSpan="3" className="num">Energia ceduta al GSE</th>
            <th colSpan="3" className="num">Energia condivisa in CER</th>
            <th rowSpan="2" className="num">Costi gestione €</th>
            <th rowSpan="2" className="num">Flusso di cassa €</th>
            <th rowSpan="2" className="num">Cumulato €</th>
          </tr>
          <tr>
            <th className="num">kWh</th><th className="num">€/kWh</th><th className="num">Risparmio €</th>
            <th className="num">kWh</th><th className="num">€/kWh</th><th className="num">Ricavo €</th>
            <th className="num">kWh</th><th className="num">€/kWh</th><th className="num">Ricavo €</th>
          </tr>
        </thead>
        <tbody>
          {bp.costoImpianto > 0 && (
            <tr><td>0</td><td colSpan="9" /><td className="num" /><td className="num" /><td className="num">{saldo(-bp.costoImpianto)}</td></tr>
          )}
          {bp.righe.map((r) => (
            <tr key={r.anno}>
              <td>{r.anno}</td>
              <td className="num">{r.kwhAutoc > 0 ? k(r.kwhAutoc) : "—"}</td><td className="num">{r.kwhAutoc > 0 ? t3(r.tarAutoc) : "—"}</td><td className="num">{e(r.risparmio)}</td>
              <td className="num">{k(r.kwhGse)}</td><td className="num">{t3(r.tarGse)}</td><td className="num">{e(r.ricavoGse)}</td>
              <td className="num">{r.tarCer > 0 ? k(r.kwhCer) : "—"}</td><td className="num">{t3(r.tarCer)}</td><td className="num">{e(r.ricavoCer)}</td>
              <td className="num">{e(-r.costi)}</td>
              <td className="num"><b>{saldo(r.flusso)}</b></td>
              <td className="num">{saldo(r.cumulato)}</td>
            </tr>
          ))}
          <tr className="total">
            <td>Totale</td><td colSpan="2" /><td className="num">{e(t.risparmio)}</td><td colSpan="2" /><td className="num">{e(t.gse)}</td><td colSpan="2" /><td className="num">{e(t.cer)}</td>
            <td className="num">{e(-t.costi)}</td><td className="num">{saldo(t.flusso)}</td><td className="num" />
          </tr>
        </tbody>
      </table>
      <p className="pr-note" style={{ margin: "4px 0 0", fontSize: 7.5 }}>
        Importi dell&apos;anno indicato, in euro di quell&apos;anno; il cumulato è in euro di oggi (svalutazione {IPOTESI.svalutazionePct}% l&apos;anno) e parte dall&apos;investimento.
        GSE e CER durano {IPOTESI.durataGseAnni} anni; CER: {BUSINESS_PLAN.quotaCerPct}% dell&apos;energia ceduta a {grp(BUSINESS_PLAN.tariffaCer, 2)} €/kWh costanti. Costi di gestione: {BUSINESS_PLAN.costiGestionePct}% l&apos;anno del valore dell&apos;impianto ({eur(bp.costiAnnui)}), costanti.
        Autoconsumo costante in kWh; energia ceduta: pannelli −{IPOTESI.degradoPct}% l&apos;anno; tariffe energetiche +{IPOTESI.aumentoTariffePct}% l&apos;anno, tariffa GSE +{IPOTESI.aumentoGsePct}% l&apos;anno.
      </p>

      <PdfFooter pagina={pagina} totale={totale} consulente={consulente} />
    </div>
  );
}
