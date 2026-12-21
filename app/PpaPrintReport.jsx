"use client";

import Logo from "./Logo";
import { PpaChart } from "./PpaSection";
import { CONSULENTI } from "../lib/consulenti";

// PDF "Proposta PPA" — stesso stile "bolletta" del PDF di analisi energetica
// (classi pb-*/pr-*), ma con una sola ragione d'essere: mostrare a colpo
// d'occhio i vantaggi lato cliente e lato nostro della vendita di energia in
// PPA. Sempre presente nel DOM (nascosto a schermo) e mostrato in stampa solo
// quando <body data-print="ppa"> (vedi handleStampaPpa in page.jsx e
// .print-report-ppa in globals.css).

const grp = (v, d = 0) =>
  (Number.isFinite(v) ? v : 0).toLocaleString("it-IT", { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: "always" });
const eur = (v, d = 0) => `€ ${grp(v, d)}`;
const anniTxt = (v) => grp(v, 1).replace(/,0$/, "");

export default function PpaPrintReport({ company, quote, r, prezzoMedio, kwp, produzioneKwh, f1BollettaKwh, mensile, pronto, consulente = CONSULENTI[0], listinoPpa = null, analisi3G = null }) {
  const oggi = new Date().toLocaleDateString("it-IT");
  const numeroDocumento = `PPA-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${String(company.piva || "").slice(-4)}`;
  const durTxt = anniTxt(r.durata);
  const over = !r.rientraInDurata;
  const tlRientro = over ? 1 : r.anniRientro;
  const tlUtile = over ? 0 : r.anniGuadagno;
  const kwpTxt = grp(Number(kwp) || 0, Number.isInteger(Number(kwp)) ? 0 : 1);
  // Costo interno da listino 3G Trade (impianto + batterie) e dati lato 3G Trade
  const costoListino = listinoPpa && r.costo > 0 && Math.abs(listinoPpa.totale - r.costo) < 0.5 ? listinoPpa : null;
  const pctTxt = (v, d = 1) => (v != null && Number.isFinite(v) ? `${grp(v * 100, d)} %` : "—");
  const assicurazione = r.assicurazioneAnnua > 0;

  return (
    <div className="print-report print-report-ppa">
      {/* Pagina 1 — solo i KPI principali: vantaggi cliente e vantaggi nostri */}
      <div className="pr-page">
        <div className="pb-top">
          <div className="pb-brand">
            <Logo className="logo-cover" />
          </div>
          <dl className="pb-doc">
            <div><dt>Documento</dt><dd>Proposta PPA</dd></div>
            <div><dt>Rif.</dt><dd>{numeroDocumento}</dd></div>
            <div><dt>Data emissione</dt><dd>{oggi}</dd></div>
          </dl>
        </div>

        <div className="pb-title ppa-pdf-title">
          <h1 className="pr-h1">{company.ragioneSociale}</h1>
          <span className="pb-sub">Vendita energia — PPA</span>
        </div>

        <div className="pb-boxes">
          <section className="pb-box">
            <h4>Dati cliente</h4>
            <dl>
              <dt>Ragione sociale</dt><dd>{company.ragioneSociale}</dd>
              <dt>Partita IVA</dt><dd>{company.piva}</dd>
              <dt>Sede / sito</dt><dd>{company.indirizzo}, {company.cap} {company.comune} ({company.provincia})</dd>
              <dt>Consumo F1 annuo</dt><dd>{grp(f1BollettaKwh)} kWh</dd>
            </dl>
          </section>
          <section className="pb-box ppa-pdf-box">
            <h4>L&apos;accordo PPA</h4>
            <dl>
              <dt>Durata accordo</dt><dd>{durTxt} anni</dd>
              <dt>Tariffa fissa di vendita</dt><dd>{eur(r.tariffa, 3)}/kWh</dd>
              <dt>Anticipo cliente</dt><dd>{eur(r.anticipo)}</dd>
              <dt>Impianto</dt><dd>{kwpTxt} kWp · {grp(produzioneKwh)} kWh/anno</dd>
            </dl>
          </section>
        </div>

        {!pronto ? (
          <p className="pr-note">Dati dell&apos;operazione non ancora inseriti (costo effettivo impianto).</p>
        ) : (
          <>
            {/* VANTAGGI PER IL CLIENTE — la sua bolletta: oggi → durante il PPA → dopo il PPA */}
            <section className="ppa-pdf-band cliente big">
              <div className="ppa-pdf-band-head">
                <b>Vantaggi per il cliente</b>
                <span>{r.anticipo > 0 ? `Anticipo ${eur(r.anticipo)}` : "Nessun anticipo"} · tariffa fissa {eur(r.tariffa, 3)}/kWh per {durTxt} anni</span>
              </div>
              <div className="ppa-pdf-flow">
                <div className="ppa-pdf-tile">
                  <span className="t">Spesa annua in bolletta oggi</span>
                  <span className="v">{r.spesaAnnuaNetta > 0 ? eur(r.spesaAnnuaNetta) : "—"}</span>
                  <span className="s">IVA esclusa</span>
                </div>
                <div className="ppa-pdf-arrow" aria-hidden="true">→</div>
                <div className="ppa-pdf-tile">
                  <span className="t">Spesa annua durante il PPA</span>
                  <span className="v">{r.spesaDuranteAnnua != null ? eur(r.spesaDuranteAnnua) : "—"}</span>
                  <span className="s">{r.spesaDuranteTotale != null ? `${eur(r.spesaDuranteTotale)} su ${durTxt} anni` : `per ${durTxt} anni`}</span>
                </div>
                <div className="ppa-pdf-arrow" aria-hidden="true">→</div>
                <div className="ppa-pdf-tile hl">
                  <span className="t">Risparmio annuo in bolletta</span>
                  <span className="v">{r.risparmioAnnuoCliente != null ? eur(r.risparmioAnnuoCliente) : "—"}</span>
                  <span className="s">{r.risparmioBollettaPct != null ? `${grp(r.risparmioBollettaPct, 1)} % della bolletta` : ""}</span>
                </div>
                <div className="ppa-pdf-arrow" aria-hidden="true">→</div>
                <div className="ppa-pdf-tile">
                  <span className="t">Spesa annua dopo il PPA</span>
                  <span className="v">{r.spesaDopoAnnua != null ? eur(r.spesaDopoAnnua) : "—"}</span>
                  <span className="s">impianto di proprietà del cliente</span>
                </div>
              </div>
            </section>

            {/* VANTAGGI PER NOI */}
            <section className="ppa-pdf-band noi big">
              <div className="ppa-pdf-band-head">
                <b>Vantaggi per noi</b>
                <span>Costo impianto {eur(r.costo)}{r.anticipo > 0 ? ` − anticipo ${eur(r.anticipo)}` : ""} = da recuperare {eur(r.daRecuperare)}{assicurazione ? ` · assicurazione ${eur(r.assicurazioneAnnua)}/anno` : ""}</span>
              </div>
              <div className="ppa-pdf-flow four">
                <div className="ppa-pdf-tile">
                  <span className="t">Tempo di rientro</span>
                  <span className="v">{Number.isFinite(r.anniRientro) ? `${grp(r.anniRientro, 1)} anni` : "—"}</span>
                  <span className="s">{over ? "oltre la durata dell'accordo" : `${anniTxt(r.anniGuadagno)} anni di guadagno puro`}</span>
                </div>
                <div className="ppa-pdf-tile">
                  <span className="t">Guadagno netto{assicurazione ? " (dopo assicurazione)" : ""}</span>
                  <span className="v">{eur(r.guadagnoNetto)}</span>
                  <span className="s">{r.guadagnoNettoPct != null ? `${grp(r.guadagnoNettoPct, 1)} % del costo impianto` : ""} · a fine accordo</span>
                </div>
                <div className="ppa-pdf-tile hl">
                  <span className="t">IRR annuo</span>
                  <span className="v">{pctTxt(analisi3G?.irrAnnuo)}</span>
                  <span className="s">rendimento interno all&apos;anno</span>
                </div>
                <div className="ppa-pdf-tile hl">
                  <span className="t">IRR complessivo</span>
                  <span className="v">{pctTxt(analisi3G?.irrComplessivo, 0)}</span>
                  <span className="s">su {durTxt} anni</span>
                </div>
              </div>
              <div className="ppa-pdf-tl">
                {over ? (
                  <div className="over" style={{ flex: "1 0 0" }}>Rientro oltre la durata</div>
                ) : (
                  <>
                    <div className="rientro" style={{ flex: `${tlRientro} 0 0` }}>Rientro {anniTxt(tlRientro)} anni</div>
                    {tlUtile > 0.001 && <div className="utile" style={{ flex: `${tlUtile} 0 0` }}>Guadagno {anniTxt(tlUtile)} anni</div>}
                  </>
                )}
              </div>
            </section>

            {r.extraF23Annuo > 0 && (
              <>
            {/* OPPORTUNITÀ AGGIUNTIVA — energia diurna in F2/F3, fuori dai calcoli */}
            <section className="ppa-pdf-band extra big">
              <div className="ppa-pdf-band-head">
                <b>Opportunità aggiuntiva — energia diurna in F2 e F3</b>
                <span>Non inclusa nei calcoli</span>
              </div>
              <div className="ppa-pdf-flow four">
                <div className="ppa-pdf-tile">
                  <span className="t">Energia diurna F2/F3</span>
                  <span className="v">{grp(r.extraF23Kwh)} kWh</span>
                  <span className="s">vendibile all&apos;anno</span>
                </div>
                <div className="ppa-pdf-tile">
                  <span className="t">Margine per kWh</span>
                  <span className="v">{eur(r.extraF23Margine, 3)}</span>
                  <span className="s">tariffa di vendita − GSE</span>
                </div>
                <div className="ppa-pdf-tile hl">
                  <span className="t">Guadagno aggiuntivo annuo</span>
                  <span className="v">{eur(r.extraF23Annuo)}</span>
                  <span className="s">all&apos;anno</span>
                </div>
                <div className="ppa-pdf-tile hl">
                  <span className="t">Guadagno aggiuntivo totale</span>
                  <span className="v">{eur(r.extraF23Totale)}</span>
                  <span className="s">su {durTxt} anni</span>
                </div>
              </div>
            </section>
              </>
            )}
          </>
        )}

        <div className="ppa-pageno"><span className="ppa-consulente">{consulente.nome} — {consulente.ruolo} · {consulente.telefono} · {consulente.email}</span><span>Calcoli indicativi, non vincolanti · Pagina 1 di 2</span></div>
      </div>

      {/* Pagina 2 — grafico (compatto, a tutta larghezza) e dettaglio delle voci */}
      <div className="pr-page">
        <h2 className="pr-h2">Dettaglio e calcoli</h2>
        <p className="ppa-p2-sub">
          {company.ragioneSociale}{company.piva ? ` · P.IVA ${company.piva}` : ""} · impianto {kwpTxt} kWp · {grp(produzioneKwh)} kWh/anno · consumo F1 {grp(f1BollettaKwh)} kWh/anno
        </p>

        {pronto && (
          <div className="pb-panel ppa-pdf-chartpanel">
            <h4>Rientro e guadagno nel tempo <span>{durTxt} anni · valori in migliaia di €</span></h4>
            <PpaChart r={r} print compact />
          </div>
        )}

        {pronto && (
          <>
            <h3 className="pr-h3">Lato azienda — Ricavi</h3>
            <table className="pr-table">
              <thead><tr><th></th><th className="num">Annuo</th><th className="num">Totale {durTxt} anni</th></tr></thead>
              <tbody>
                <tr><td>Vendita energia F1 ({grp(r.f1Kwh)} kWh × {eur(r.tariffa, 3)})</td><td className="num">{eur(r.ricavoVenditaAnnuo)}</td><td className="num">{eur(r.ricavoVenditaTotale)}</td></tr>
                <tr><td>Ritiro GSE ({grp(r.immessoKwh)} kWh × {eur(r.tariffaGse, 3)})</td><td className="num">{eur(r.ricavoGseAnnuo)}</td><td className="num">{eur(r.ricavoGseTotale)}</td></tr>
                <tr className="total"><td>Ricavo totale</td><td className="num">{eur(r.ricavoAnnuo)}</td><td className="num">{eur(r.ricavoTotale)}</td></tr>
                <tr><td>− Costo impianto PPA{costoListino ? ` (costo interno ${costoListino.moduliBatteria > 0 ? "impianto " : ""}${eur(costoListino.impianto)}${costoListino.moduliBatteria > 0 ? ` + ${costoListino.moduliBatteria} moduli batteria ${eur(costoListino.batterie)}` : ""})` : ""}</td><td className="num"></td><td className="num">− {eur(r.costo)}</td></tr>
                <tr><td>+ Anticipo del cliente</td><td className="num"></td><td className="num">+ {eur(r.anticipo)}</td></tr>
                {r.assicurazioneTotale > 0 && (
                  <tr><td>− Assicurazione ({eur(r.assicurazioneAnnua)} l&apos;anno)</td><td className="num"></td><td className="num">− {eur(r.assicurazioneTotale)}</td></tr>
                )}
                <tr className="total"><td>Guadagno netto</td><td className="num"></td><td className="num">{eur(r.guadagnoNetto)}</td></tr>
              </tbody>
            </table>

            <h3 className="pr-h3 cliente">Lato cliente — Vantaggi</h3>
            <table className="pr-table ppa-pdf-cli">
              <thead><tr><th></th><th className="num">Annuo</th><th className="num">Totale {durTxt} anni</th></tr></thead>
              <tbody>
                <tr><td>Bolletta attuale (x)</td><td className="num">{eur(r.spesaAnnuaNetta)}</td><td className="num">{r.spesaSenzaTotale != null ? eur(r.spesaSenzaTotale) : "—"}</td></tr>
                <tr><td>− Risparmio sull&apos;energia F1 acquistata da noi ({prezzoMedio > 0 ? `${eur(prezzoMedio, 3)}` : "prezzo attuale"} → {eur(r.tariffa, 3)}/kWh)</td><td className="num">{r.risparmioAnnuoCliente != null ? `− ${eur(r.risparmioAnnuoCliente)}` : "—"}</td><td className="num">{r.risparmioTotaleCliente != null ? `− ${eur(r.risparmioTotaleCliente)}` : "—"}</td></tr>
                <tr className="total"><td>Spesa durante il PPA (y)</td><td className="num">{r.spesaDuranteAnnua != null ? eur(r.spesaDuranteAnnua) : "—"}</td><td className="num">{r.spesaDuranteTotale != null ? eur(r.spesaDuranteTotale) : "—"}</td></tr>
                <tr><td>Risparmio annuo in bolletta (x − y) · {r.risparmioBollettaPct != null ? `${grp(r.risparmioBollettaPct, 1)} % di x` : ""}</td><td className="num">{r.risparmioAnnuoCliente != null ? eur(r.risparmioAnnuoCliente) : "—"}</td><td className="num">{r.risparmioTotaleCliente != null ? eur(r.risparmioTotaleCliente) : ""}</td></tr>
                <tr><td>Spesa dopo la scadenza del PPA (impianto del cliente)</td><td className="num">{r.spesaDopoAnnua != null ? eur(r.spesaDopoAnnua) : "—"}</td><td className="num"></td></tr>
              </tbody>
            </table>

            <div className="ppa-p2-two">
              <div>
                <h3 className="pr-h3">Dati dell&apos;operazione</h3>
                <table className="pr-table ppa-pdf-kv">
                  <tbody>
                    <tr><td>Costo effettivo impianto</td><td className="num">{eur(r.costo)}</td></tr>
                    <tr><td>Anticipo del cliente</td><td className="num">{eur(r.anticipo)}</td></tr>
                    <tr><td>Da recuperare</td><td className="num">{eur(r.daRecuperare)}</td></tr>
                    {assicurazione && <tr><td>Assicurazione (voce a parte, {durTxt} anni)</td><td className="num">{eur(r.assicurazioneAnnua)}/anno · {eur(r.assicurazioneTotale)}</td></tr>}
                    {analisi3G && <tr><td>IRR annuo / complessivo</td><td className="num">{pctTxt(analisi3G.irrAnnuo)} / {pctTxt(analisi3G.irrComplessivo, 0)}</td></tr>}
                    {r.roiTotalePct != null && <tr><td>Ritorno semplice totale / annuo</td><td className="num">{grp(r.roiTotalePct, 1)} % / {grp(r.roiAnnuoPct, 1)} %</td></tr>}
                    <tr><td>Durata accordo</td><td className="num">{durTxt} anni</td></tr>
                    <tr><td>Tariffa fissa di vendita</td><td className="num">{eur(r.tariffa, 3)}/kWh</td></tr>
                    <tr><td>Tariffa minima per rientrare in {durTxt} anni</td><td className="num">{eur(r.tariffaMinima, 3)}/kWh</td></tr>
                    <tr><td>Tariffa GSE</td><td className="num">{eur(r.tariffaGse, 3)}/kWh</td></tr>
                    <tr><td>Prezzo medio pagato oggi dal cliente</td><td className="num">{prezzoMedio > 0 ? `${eur(prezzoMedio, 3)}/kWh` : "—"}</td></tr>
                  </tbody>
                </table>
              </div>
              <div>
                <h3 className="pr-h3">Energia annua (kWh)</h3>
                <table className="pr-table ppa-pdf-kv">
                  <tbody>
                    <tr><td>Produzione impianto ({kwpTxt} kWp)</td><td className="num">{grp(produzioneKwh)}</td></tr>
                    <tr><td>Consumo F1 in bolletta</td><td className="num">{grp(f1BollettaKwh)}</td></tr>
                    <tr><td>F1 venduto al cliente</td><td className="num">{grp(r.f1Kwh)}</td></tr>
                    <tr><td>Immessa e ritirata dal GSE</td><td className="num">{grp(r.immessoKwh)}</td></tr>
                    <tr><td>Energia diurna F2/F3 (opportunità)</td><td className="num">{grp(r.extraF23Kwh)}</td></tr>
                    <tr><td>Margine opportunità (vendita − GSE)</td><td className="num">{eur(r.extraF23Margine, 3)}/kWh</td></tr>
                    <tr><td>Guadagno aggiuntivo annuo</td><td className="num">{eur(r.extraF23Annuo)}</td></tr>
                    <tr><td>Guadagno aggiuntivo su {durTxt} anni</td><td className="num">{eur(r.extraF23Totale)}</td></tr>
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        <p className="pr-note ppa-p2-notes">
          Energia F1 venduta = somma dei 12 mesi del minore tra produzione dell&apos;impianto e consumo F1 in bolletta; immissione GSE = produzione − F1 venduta. Opportunità F2/F3: energia diurna oltre F1 × (tariffa di vendita − tariffa GSE), esclusa da rientro, ricavi, ritorno e guadagno netto. Tempo di rientro = anni necessari perché i ricavi cumulati coprano (costo effettivo − anticipo); i ricavi sono calcolati anno per anno con pannelli −0,5% l'anno, GSE +1% l'anno per 20 anni, tariffa PPA fissa, e riportati in euro di oggi (svalutazione 1,5% l'anno); la spesa del cliente senza impianto cresce del 4% l'anno. Costo impianto = costo interno da listino 3G Trade (impianto + batterie a 2.000 € per modulo); l&apos;assicurazione (2% del costo interno l&apos;anno) è una voce a parte, sottratta per tutti gli anni dell&apos;accordo e già compresa in guadagno netto e ritorni. Ritorno semplice totale = (((ricavo totale + anticipo − assicurazione) ÷ costo effettivo impianto) − 1) × 100; ritorno annuo = ritorno totale ÷ anni dell&apos;accordo. IRR annuo = tasso di rendimento interno sui flussi annuali; IRR complessivo = (1 + IRR annuo)^anni − 1. Valori IVA esclusa, indicativi e non vincolanti.
        </p>

        <div className="ppa-pageno"><span className="ppa-consulente">{consulente.nome} — {consulente.ruolo} · {consulente.telefono} · {consulente.email}</span><span>Calcoli indicativi, non vincolanti · Pagina 2 di 2</span></div>
      </div>
    </div>
  );
}
