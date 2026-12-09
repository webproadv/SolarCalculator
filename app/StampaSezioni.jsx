"use client";

// Parti del PDF "Analisi energetica" legate alla modalità di vendita:
// finestra di scelta prima della stampa, sezione Acquisto diretto e sezione PPA
// (queste ultime solo con i numeri del cliente).

import PdfFooter from "./PdfFooter";
import { ACQUISTO_DEFAULTS, IPER } from "../lib/calc";
import { CONSULENTI } from "../lib/consulenti";

const grp = (v, d = 0) =>
  (Number.isFinite(v) ? v : 0).toLocaleString("it-IT", { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: "always" });
const eur = (v, d = 0) => `€ ${grp(v, d)}`;
const anniTxt = (v) => grp(v, 1).replace(/,0$/, "");

export const MODALITA = [
  { id: "acquisto", nome: "Acquisto diretto", nota: "Il cliente compra l'impianto" },
  { id: "ordinario", nome: "Acquisto con ammortamento ordinario", nota: "Il cliente compra e deduce l'ammortamento ordinario" },
  { id: "noleggio", nome: "Noleggio operativo", nota: "Rata mensile, impianto noleggiato" },
  { id: "ppa", nome: "PPA", nota: "Il cliente compra l'energia a tariffa fissa" },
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
  const { p, semplice, iper, conFisco, conIper, costo } = a;
  const beneficio = econ.risparmioBolletta + econ.ricavoGSE + econ.ricavoCER;
  const righe = p.righe.filter((r) => ANNI_STAMPA.includes(r.anno));
  return (
    <div className="pr-page pr-compact">
      <div className="pr-running-header">
        <span>{company.ragioneSociale}</span>
        <span>Sezione {lettera} — {titolo}</span>
      </div>
      <h2 className="pr-h2"><span className="pr-section-tag pr-tag-acquisto">{lettera}</span>Soluzione economica — {titolo}</h2>
      <p className="pr-lead" style={{ marginBottom: 10 }}>Il cliente acquista l&apos;impianto e incassa tutti i benefici energetici. Valori IVA esclusa.</p>

      <div className="pb-kpis">
        <div className="pb-kpi"><span className="v">{eur(costo)}</span><span className="l">Investimento{kwp > 0 ? ` · ${eur(costo / kwp)}/kWp` : ""}</span></div>
        <div className="pb-kpi"><span className="v">{eur(beneficio)}</span><span className="l">Beneficio energetico annuo</span></div>
        <div className="pb-kpi"><span className="v">{semplice.rientro != null ? `${grp(semplice.rientro, 1)} anni` : "—"}</span><span className="l">Rientro semplice</span></div>
        <div className="pb-kpi"><span className="v">{p.saldoFinale ? eur(p.saldoFinale) : "—"}</span><span className="l">Guadagno netto a {ACQUISTO_DEFAULTS.anniProiezione} anni{conFisco ? " (con fisco)" : ""}</span></div>
      </div>

      <h3 className="pr-h3" style={{ marginTop: 10 }}>Investimento e beneficio annuo</h3>
      <table className="pr-table">
        <tbody>
          <tr><td>Impianto proposto</td><td className="num">{grp(kwp, 2)} kWp{batteriaKwh > 0 ? ` + accumulo ${grp(batteriaKwh)} kWh` : ""}</td></tr>
          <tr><td>Prezzo dell&apos;impianto (IVA esclusa)</td><td className="num">{eur(costo)}</td></tr>
          <tr><td>Risparmio in bolletta</td><td className="num">{eur(econ.risparmioBolletta)}</td></tr>
          <tr><td>Ricavo GSE (ritiro dedicato)</td><td className="num">{eur(econ.ricavoGSE)}</td></tr>
          <tr><td>Ricavo CER</td><td className="num">{eur(econ.ricavoCER)}</td></tr>
          <tr className="total"><td>Beneficio energetico annuo</td><td className="num">{eur(beneficio)}</td></tr>
        </tbody>
      </table>

      <h3 className="pr-h3" style={{ marginTop: 10 }}>Flusso di cassa annuo</h3>
      {children}

      <h3 className="pr-h3" style={{ marginTop: 10 }}>
        Proiezione a {ACQUISTO_DEFAULTS.anniProiezione} anni
        {opzioni.fiscale === "nessuno" ? " — senza effetti fiscali" : opzioni.fiscale === "ordinario" ? " — con ammortamento ordinario" : " — con iperammortamento 2026"}
      </h3>
      {conFisco && (
        <p className="pr-note" style={{ margin: "0 0 4px", fontSize: 9 }}>
          Aliquota {grp(Number(String(opzioni.aliquota).replace(",", ".")) || 0, 1)}%, coefficiente di ammortamento {grp(Number(String(opzioni.coefficiente).replace(",", ".")) || 0, 1)}% (primo anno al 50%).
          Risparmio fiscale totale {eur(p.risparmioOrdinario + p.risparmioIper)}; rientro con effetto fiscale {p.rientro != null ? `${grp(p.rientro, 1)} anni` : "—"}.
          {conIper && iper.ammesso ? ` Costo agevolabile ${eur(iper.costoAgevolabile)}, maggiorazione ${eur(iper.maggiorazione)}, imposte risparmiate in più ${eur(p.risparmioIper)}.` : ""}
          {conIper && !iper.ammesso ? " L'iperammortamento non è applicato (moduli non verificati nel Registro ENEA): si considera il solo ammortamento ordinario." : ""}
        </p>
      )}
      <table className="pr-table" style={{ fontSize: 8.5 }}>
        <thead>
          <tr>
            <th>Anno</th>
            <th className="num">Benefici energetici</th>
            {conFisco && <th className="num">Ammortamento</th>}
            {conIper && <th className="num">Extra iper</th>}
            <th className="num">Saldo cumulato</th>
          </tr>
        </thead>
        <tbody>
          <tr><td>0</td><td className="num" />{conFisco && <td className="num" />}{conIper && <td className="num" />}<td className="num">− {eur(costo)}</td></tr>
          {righe.map((r) => (
            <tr key={r.anno}>
              <td>{r.anno}</td>
              <td className="num">{eur(r.energia)}</td>
              {conFisco && <td className="num">{eur(r.ordinario)}</td>}
              {conIper && <td className="num">{eur(r.iper)}</td>}
              <td className="num">{r.cumulato < 0 ? "− " : "+ "}{eur(Math.abs(r.cumulato))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="pr-note" style={{ margin: "4px 0 0", fontSize: 8.5 }}>
        A valori costanti, senza rivalutazione del prezzo dell&apos;energia né degrado dei pannelli, al lordo delle imposte sui benefici energetici.
        {conIper ? " L'iperammortamento richiede perizia tecnica asseverata e imprese con reddito determinato in modo analitico; da confermare con il commercialista." : conFisco ? " Effetti fiscali da confermare con il commercialista." : ""}
      </p>

      <PdfFooter pagina={pagina} totale={totale} consulente={consulente} />
    </div>
  );
}

// Sezione "PPA": solo la prospettiva del cliente.
export function SezionePpa({ lettera, pagina, totale, consulente, company, r, prezzoMedio, kwp, produzioneKwh, f1BollettaKwh }) {
  const durTxt = anniTxt(r.durata);
  const risp = r.risparmioAnnuoCliente;
  const anniRighe = Math.min(Math.max(1, Math.ceil(r.durata)), 12);
  const righe = [];
  if (risp != null && r.spesaAnnuaNetta > 0) {
    let cum = 0;
    for (let i = 1; i <= anniRighe; i++) {
      const frazione = Math.min(1, r.durata - (i - 1));
      const sp = r.spesaAnnuaNetta * frazione;
      const con = r.spesaDuranteAnnua * frazione;
      cum += sp - con;
      righe.push({ anno: i, senza: sp, con, cum });
    }
  }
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
        <thead><tr><th></th><th className="num">Annuo</th><th className="num">Totale {durTxt} anni</th></tr></thead>
        <tbody>
          <tr><td>Bolletta attuale</td><td className="num">{eur(r.spesaAnnuaNetta)}</td><td className="num">{eur(r.spesaAnnuaNetta * r.durata)}</td></tr>
          <tr><td>Spesa durante il PPA</td><td className="num">{r.spesaDuranteAnnua != null ? eur(r.spesaDuranteAnnua) : "—"}</td><td className="num">{r.spesaDuranteTotale != null ? eur(r.spesaDuranteTotale) : "—"}</td></tr>
          <tr className="total"><td>Risparmio in bolletta</td><td className="num">{risp != null ? eur(risp) : "—"}</td><td className="num">{r.risparmioTotaleCliente != null ? eur(r.risparmioTotaleCliente) : "—"}</td></tr>
          <tr><td>Spesa annua dopo la scadenza del PPA (impianto di proprietà del cliente)</td><td className="num">{r.spesaDopoAnnua != null ? eur(r.spesaDopoAnnua) : "—"}</td><td className="num" /></tr>
          {r.spesaDopoAnnua != null && r.spesaAnnuaNetta > 0 && (
            <tr><td>Risparmio annuo dopo il PPA rispetto a oggi{r.risparmioDopoPct != null ? ` (${grp(r.risparmioDopoPct, 1)}%)` : ""}</td><td className="num">{eur(r.spesaAnnuaNetta - r.spesaDopoAnnua)}</td><td className="num" /></tr>
          )}
        </tbody>
      </table>

      {righe.length > 0 && (
        <>
          <h3 className="pr-h3" style={{ marginTop: 10 }}>Risparmio anno per anno</h3>
          <table className="pr-table" style={{ fontSize: 8.5 }}>
            <thead><tr><th>Anno</th><th className="num">Senza PPA</th><th className="num">Con PPA</th><th className="num">Risparmio cumulato</th></tr></thead>
            <tbody>
              {righe.map((x) => (
                <tr key={x.anno}><td>{x.anno}</td><td className="num">{eur(x.senza)}</td><td className="num">{eur(x.con)}</td><td className="num">{eur(x.cum)}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <p className="pr-note" style={{ margin: "4px 0 0", fontSize: 8.5 }}>
        Il risparmio è la differenza tra il prezzo medio attuale e la tariffa fissa sull&apos;energia F1 acquistata, a valori costanti. Valori indicativi, non vincolanti.
      </p>

      <PdfFooter pagina={pagina} totale={totale} consulente={consulente} />
    </div>
  );
}
