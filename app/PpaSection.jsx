"use client";

import { PPA_DEFAULTS, PPA_TARGET } from "../lib/ppa";

// Sezione F — Vendita energia in modalità PPA (vedi lib/ppa.js per le formule).
// Dati automatici dall'analisi (produzione, autoconsumo F1, prezzo medio) in
// ingresso; costo effettivo, anticipo, tariffa e durata si inseriscono qui.

// "always" forza il separatore delle migliaia anche a 4 cifre (it-IT di default non lo mette).
const grp = (v, d = 0) =>
  (Number.isFinite(v) ? v : 0).toLocaleString("it-IT", {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
    useGrouping: "always",
  });
const eur = (v, d = 0) => `€ ${grp(v, d)}`;
const anniTxt = (v) => grp(v, 1).replace(/,0$/, "");

export function PpaChart({ r, print = false, compact = false }) {
  const C = print
    ? { grid: "#D8DCD3", axis: "#7A857D", ink: "#171D1B", ppa: "#1E4FA3", good: "#2F8F5B", crit: "#B33B30", bg: "#FFFFFF" }
    : { grid: "var(--border)", axis: "var(--ink-faint)", ink: "var(--ink)", ppa: "var(--c-ppa)", good: "var(--c-good)", crit: "var(--crit)", bg: "var(--surface)" };
  const W = 640, H = compact ? 118 : 220, L = 58, Rm = 40, T = compact ? 22 : 26, B = compact ? 22 : 30;
  const rec = r.daRecuperare;
  const durata = r.durata;
  const yMin = -rec;
  const val = (t) => (r.cumulatoAl ? r.cumulatoAl(t) : -rec + r.ricavoAnnuo * t);
  const yMax = Math.max(val(durata), rec * 0.15, 1);
  const x = (v) => L + (v / durata) * (W - L - Rm);
  const y = (v) => T + (1 - (v - yMin) / (yMax - yMin || 1)) * (H - T - B);
  const inside = Number.isFinite(r.anniRientro) && r.anniRientro < durata;
  const tb = inside ? r.anniRientro : durata;
  const curva = (t0, t1) => {
    const pts = [];
    const n = 24;
    for (let i = 0; i <= n; i++) {
      const t = t0 + ((t1 - t0) * i) / n;
      pts.push(`${x(t)},${y(i === 0 && t0 === tb && inside ? 0 : val(t))}`);
    }
    return pts.join(" ");
  };
  const step = durata > 8 ? 2 : 1;
  const xt = [];
  for (let t = 0; t <= durata + 0.001; t += step) xt.push(t);
  const yt = (compact ? [0, 1, 2] : [0, 1, 2, 3, 4]).map((i) => yMin + ((yMax - yMin) * i) / (compact ? 2 : 4));
  const k = (v) => `${(v / 1000).toLocaleString("it-IT", { maximumFractionDigits: 1 })}k`;
  return (
    <svg className={print ? "ppa-chart ppa-chart-print" : "ppa-chart"} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Posizione cumulata dell'investimento nel tempo">
      {yt.map((v, i) => (
        <g key={i}>
          <line x1={L} x2={W - Rm} y1={y(v)} y2={y(v)} stroke={C.grid} strokeWidth="1" />
          <text x={L - 6} y={y(v) + 4} textAnchor="end">{k(v)}</text>
        </g>
      ))}
      <line x1={L} x2={W - Rm} y1={y(0)} y2={y(0)} stroke={C.axis} strokeWidth="1.5" strokeDasharray="4 3" />
      {xt.map((t) => (
        <text key={t} x={x(t)} y={H - (compact ? 6 : 10)} textAnchor="middle">{t}</text>
      ))}
      <polyline fill="none" stroke={inside ? C.ppa : C.crit} strokeWidth="3" points={curva(0, tb)} />
      {inside && (
        <>
          <polyline fill="none" stroke={C.good} strokeWidth="3" points={curva(tb, durata)} />
          <circle cx={x(tb)} cy={y(0)} r="5" fill={C.bg} stroke={C.ink} strokeWidth="2" />
          <text x={x(tb)} y={y(0) - 10} textAnchor="middle" style={{ fill: C.ink, fontWeight: 700 }}>pareggio {anniTxt(tb)} anni</text>
        </>
      )}
      <circle cx={x(0)} cy={y(val(0))} r="4" fill={C.ppa} />
      <text x={L + 8} y={y(val(0)) - 8} style={{ fill: C.ink }}>investimento −{k(rec)}</text>
      <text x={W - Rm} y={y(val(durata)) - 8} textAnchor="end" style={{ fill: C.ink, fontWeight: 700 }}>{k(val(durata))}</text>
    </svg>
  );
}

export default function PpaSection({ inp, setInp, r, produzioneKwh, f1BollettaKwh, mensile, prezzoMedio, costoListino, onAuto, listinoPpa, onAssicurazione, onRipristinaListino }) {
  const { modo, costo, anticipo, tariffa, durata, anni, gse } = inp;
  const lp = listinoPpa || null;
  const lpInfo = lp?.info || null;
  const an3 = lp?.analisi || null;
  const mk = (k) => (v) => setInp((p) => ({ ...p, [k]: v }));
  const setModo = mk("modo"), setCosto = mk("costo"), setAnticipo = mk("anticipo"), setTariffa = mk("tariffa");
  const setDurata = mk("durata"), setAnni = mk("anni"), setGse = mk("gse");

  const f1Kwh = r.f1Kwh;
  const immessoKwh = r.immessoKwh;
  const pronto = r.costo > 0 && r.daRecuperare >= 0;
  const durTxt = anniTxt(r.durata);

  const cambiaModo = (m) => {
    if (m === modo) return;
    // Porta nel campo che diventa "libero" il valore appena calcolato.
    if (m === 1 && pronto) setTariffa(r.tariffa.toFixed(3));
    if (m === 2 && pronto && Number.isFinite(r.anniRientro)) setAnni(Math.min(r.anniRientro, 99).toFixed(1));
    setModo(m);
  };
  // Configurazione ottimale (25% sconto, margine 50%, rientro ≤ 3 anni): imposta
  // tariffa e anticipo in automatico partendo dal costo; poi tutto resta modificabile.
  const ottimale = () => onAuto && onAuto(costo);
  const cambiaCosto = (v) => (onAuto ? onAuto(v) : setCosto(v));
  const T = PPA_TARGET;
  const chips = pronto
    ? [
        { k: "Risparmio cliente in bolletta", v: r.risparmioBollettaPct != null ? `${grp(r.risparmioBollettaPct, 1)} %` : "—", t: `almeno ${T.risparmioClientePct} %`, ok: r.risparmioBollettaPct != null && r.risparmioBollettaPct >= T.risparmioClientePct - 0.05 },
        { k: "Tariffa di vendita", v: `${grp(r.tariffa, 3)} €/kWh`, t: `ideale ${grp(T.tariffaMin, 2)}–${grp(T.tariffaMax, 2)}`, ok: r.tariffa <= T.tariffaMax + 0.0005 },
        { k: "Margine nostro finale", v: r.guadagnoNettoPct != null ? `${grp(r.guadagnoNettoPct, 1)} %` : "—", t: `obiettivo ${T.margineNettoPct} % del costo`, ok: r.guadagnoNettoPct != null && r.guadagnoNettoPct >= T.margineNettoPct - 0.05 },
        { k: "Rientro (payback)", v: Number.isFinite(r.anniRientro) ? `${grp(r.anniRientro, 2)} anni` : "—", t: `massimo ${T.paybackMaxAnni} anni`, ok: Number.isFinite(r.anniRientro) && r.anniRientro <= T.paybackMaxAnni + 0.005 },
      ]
    : [];

  const tariffaValue = modo === 2 ? (pronto ? r.tariffa.toFixed(3) : "") : tariffa;
  const anniValue = modo === 1 ? (pronto && Number.isFinite(r.anniRientro) ? Math.min(r.anniRientro, 99).toFixed(2) : "") : anni;

  const over = pronto && !r.rientraInDurata;
  const margineBasso = pronto && r.rientraInDurata && r.anniRientro > T.paybackMaxAnni + 0.005;
  const nonConveniente = pronto && prezzoMedio > 0 && r.tariffa >= prezzoMedio;
  const scontoBasso = pronto && r.risparmioBollettaPct != null && !nonConveniente && r.risparmioBollettaPct < 3;

  const tlRientro = over ? 1 : r.anniRientro;
  const tlUtile = over ? 0 : r.anniGuadagno;

  return (
    <section className="block ppa-block" id="f">
      <div className="block-desc">
        Il cliente non paga l&apos;impianto: lo installiamo a nostre spese e gli vendiamo l&apos;energia a tariffa fissa, più bassa di quella attuale, per tutta la durata dell&apos;accordo. L&apos;obiettivo è rientrare dell&apos;investimento nella prima parte del contratto e guadagnare nella restante.
      </div>

      <div className="ppa-grid2">
        <div className="card">
          <h3>Dati dell&apos;operazione <span className="ppa-tag man">da inserire</span></h3>
          <div className="card-note">I valori che inserisci a mano</div>
          <div className="field">
            <label>Costo effettivo impianto (€)</label>
            <input type="number" min="0" step="100" inputMode="decimal" placeholder="es. 42000" value={costo} onChange={(e) => cambiaCosto(e.target.value)} />
            {lpInfo ? (
              <p className="hint">
                Costo interno da listino 3G Trade {lp.versione}{lp.fallback ? " (copia integrata)" : ""}: {eur(lpInfo.totale)}
                {" "}(impianto {eur(lpInfo.impianto)}{lpInfo.moduliBatteria > 0 ? ` + ${lpInfo.moduliBatteria} moduli batteria ${eur(lpInfo.batterie)}` : ""}), assicurazione esclusa: è una voce a parte qui sotto.
                {lpInfo.fuoriListino ? " Potenza fuori listino (20–100 kWp): costo estrapolato, da verificare." : ""}
                {lp.costoManuale ? <>{" "}Costo modificato a mano.{" "}<button type="button" className="link-btn" onClick={onRipristinaListino}>Ripristina costo interno</button></> : null}
              </p>
            ) : (
              <p className="hint">Il costo reale per noi (più basso del prezzo di listino){costoListino > 0 ? ` — listino proposto in Dimensionamento: ${eur(costoListino)}` : ""}.</p>
            )}
          </div>
          <div className="field">
            <label>Anticipo del cliente (€)</label>
            <input type="number" min="0" step="100" inputMode="decimal" value={anticipo} onChange={(e) => setAnticipo(e.target.value)} />
            <p className="hint">Zero oppure cifra concordata col cliente.</p>
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>
              Tariffa fissa di vendita energia (€/kWh)
              {modo === 2 && <span className="ppa-tag calc">calcolata</span>}
            </label>
            <input
              type="number" min="0" step="0.001" inputMode="decimal"
              className={modo === 2 ? "ppa-calc" : ""}
              readOnly={modo === 2}
              placeholder={modo === 2 ? "inserisci il costo effettivo" : "es. 0,180"}
              value={tariffaValue}
              onChange={(e) => setTariffa(e.target.value)}
            />
            <p className="hint">{modo === 1 ? "Applicata ai soli kWh autoconsumati in F1." : "Calcolata in base agli anni di rientro scelti."}</p>
          </div>
        </div>

        <div className="card">
          <h3>Dati dall&apos;analisi <span className="ppa-tag">automatici</span></h3>
          <div className="card-note">Letti da Dimensionamento e Vantaggi — non da reinserire</div>
          <div className="ppa-row"><span>Produzione totale annua impianto</span><b>{grp(produzioneKwh || 0)} kWh</b></div>
          <div className="ppa-row"><span>Consumo F1 totale in bolletta</span><b>{grp(f1BollettaKwh || 0)} kWh</b></div>
          <div className="ppa-row"><span>F1 vendibile = somma mensile di MIN(produzione, F1)</span><b>{grp(f1Kwh)} kWh</b></div>
          <div className="ppa-row"><span>Immissione GSE = produzione − F1 venduto</span><b>{grp(immessoKwh)} kWh</b></div>
          <div className="ppa-row"><span>Prezzo medio energia attuale (IVA esclusa)</span><b>{eur(prezzoMedio || 0, 3)}/kWh</b></div>
          <div className="field" style={{ marginTop: 12, marginBottom: 0 }}>
            <label>Tariffa GSE (€/kWh)</label>
            <input type="number" min="0" step="0.001" inputMode="decimal" value={gse} onChange={(e) => setGse(e.target.value)} />
            <p className="hint">Applicata a tutta l&apos;energia prodotta e non venduta in F1. Preimpostata a 0,11.</p>
          </div>
        </div>
      </div>

      <h4 className="ppa-sec">Come vuoi ragionare?</h4>
      <div className="card">
        <div className="ppa-seg" role="tablist">
          <button type="button" role="tab" aria-selected={modo === 1} className={modo === 1 ? "on" : ""} onClick={() => cambiaModo(1)}>
            Fisso la tariffa<small>→ vedo in quanti anni rientro</small>
          </button>
          <button type="button" role="tab" aria-selected={modo === 2} className={modo === 2 ? "on" : ""} onClick={() => cambiaModo(2)}>
            Fisso gli anni di rientro<small>→ trovo la tariffa necessaria</small>
          </button>
        </div>
        <div className="ppa-grid2" style={{ gap: 14 }}>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>Durata accordo (anni)</label>
            <input type="number" min="1" max="25" step="0.5" inputMode="decimal" value={durata} onChange={(e) => setDurata(e.target.value)} />
            <input type="range" min="1" max="15" step="0.5" value={Math.min(15, Math.max(1, Number(durata) || 5))} onChange={(e) => setDurata(e.target.value)} aria-label="Durata accordo" />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>
              Anni di rientro desiderati
              {modo === 1 && <span className="ppa-tag calc">calcolati</span>}
            </label>
            <input
              type="number" min="0.5" step="0.1" inputMode="decimal"
              className={modo === 1 ? "ppa-calc" : ""}
              readOnly={modo === 1}
              value={anniValue}
              onChange={(e) => setAnni(e.target.value)}
            />
            <input type="range" min="0.5" max="10" step="0.1" disabled={modo === 1}
              value={Math.min(10, Math.max(0.5, Number(anniValue) || 2.5))}
              onChange={(e) => setAnni(e.target.value)} aria-label="Anni di rientro" />
          </div>
        </div>
        {chips.length > 0 && (
          <div className="ppa-targets">
            {chips.map((c) => (
              <div key={c.k} className={`ppa-chip ${c.ok ? "ok" : "ko"}`}>
                <span className="k">{c.ok ? "✓" : "!"} {c.k}</span>
                <b>{c.v}</b>
                <span className="t">{c.t}</span>
              </div>
            ))}
          </div>
        )}
        <button type="button" className="ppa-opt" onClick={ottimale} disabled={!(Number(String(costo).replace(",", ".")) > 0)}>
          ⚡ Configurazione ottimale: risparmio cliente ≥ 25%, margine 50%, rientro ≤ {T.paybackMaxAnni} anni
        </button>
        <p className="hint">
          Si imposta da sola quando inserisci il costo effettivo: tariffa = la più alta che dà al cliente almeno il {T.risparmioClientePct}% di risparmio in bolletta (massimo {grp(T.tariffaMax, 2)} €/kWh, può quindi scendere sotto {grp(T.tariffaMin, 2)}); poi calcola l&apos;<b>anticipo minimo</b> del cliente che porta il margine finale al {T.margineNettoPct}% e il rientro entro {T.paybackMaxAnni} anni. Puoi poi modificare tariffa, anticipo e durata a mano; il pulsante riapplica i valori ottimali.
        </p>
      </div>

      <h4 className="ppa-sec">Risultato</h4>
      {!pronto && (
        <div className="ppa-alert warn">Inserisci il <b>costo effettivo impianto</b> per vedere tariffa, tempi di rientro e guadagno.</div>
      )}
      <div className="ppa-grid4">
        <div className="ppa-kpi"><div className="v">{pronto ? eur(r.daRecuperare) : "—"}</div><div className="l">Da recuperare<br />(costo effettivo − anticipo)</div></div>
        <div className="ppa-kpi"><div className="v">{pronto ? eur(r.ricavoAnnuo) : "—"}</div><div className="l">Ricavo annuo<br />(vendita F1 + GSE)</div></div>
        <div className="ppa-kpi hl"><div className="v">{pronto && Number.isFinite(r.anniRientro) ? `${grp(r.anniRientro, 2)} anni` : "—"}</div><div className="l">Tempo di rientro<br />({modo === 1 ? "calcolato" : "scelto"})</div></div>
        <div className="ppa-kpi good"><div className="v">{pronto ? eur(r.guadagnoNetto) : "—"}</div><div className="l">Guadagno netto<br />a fine accordo{r.assicurazioneTotale > 0 ? " (dopo assicurazione)" : ""}</div></div>
      </div>

      {pronto && (
        <div className="ppa-roi">
          <div className="ppa-roi-box">
            <div className="l">Ritorno totale dell&apos;investimento</div>
            <div className="v">{r.roiTotalePct != null ? `${grp(r.roiTotalePct, 1)} %` : "—"}</div>
            <div className="s">(((ricavo totale {eur(r.ricavoTotale)}{r.anticipo > 0 ? ` + anticipo ${eur(r.anticipo)}` : ""}) ÷ spese {eur(r.costo)}) − 1) × 100</div>
          </div>
          <div className="ppa-roi-box">
            <div className="l">Ritorno annuo dell&apos;investimento</div>
            <div className="v">{r.roiAnnuoPct != null ? `${grp(r.roiAnnuoPct, 1)} %` : "—"}</div>
            <div className="s">ritorno totale ÷ {durTxt} anni</div>
          </div>
        </div>
      )}

      {pronto && an3 && (
        <div className="card" style={{ marginTop: 14 }}>
          <h3>Lato 3G Trade — assicurazione, margine e IRR</h3>
          <div className="card-note">Costo impianto e assicurazione sono voci separate; l&apos;assicurazione è già nel guadagno netto e nei ritorni qui sopra. Importi in euro di oggi, IVA esclusa.</div>
          <div className="field" style={{ maxWidth: 320 }}>
            <label htmlFor="ppa-ass">Assicurazione annua (€)</label>
            <input id="ppa-ass" type="number" min="0" step="10" inputMode="decimal" placeholder={lpInfo ? String(lpInfo.assicurazioneAnnua) : "es. 800"} value={lp.assicurazioneAuto ? "" : inp.assicurazione} onChange={(e) => onAssicurazione && onAssicurazione(e.target.value)} />
            <p className="hint">{lp.assicurazioneAuto && lpInfo ? `Da listino (2% del costo interno): ${eur(lpInfo.assicurazioneAnnua, 2)} l'anno.` : "Valore modificato a mano; svuota il campo per tornare al listino."} Si paga per tutti i {durTxt} anni dell&apos;accordo.</p>
          </div>
          <table className="ppa-table">
            <tbody>
              <tr><td>Costo impianto PPA<small>costo interno{lpInfo && lpInfo.moduliBatteria > 0 ? ", batterie incluse a 2.000 €/modulo" : ""}</small></td><td className="num">{eur(an3.investimento)}</td></tr>
              <tr><td>Assicurazione sull&apos;intera durata<small>{eur(an3.assicurazioneAnnua, 2)} × {durTxt} anni</small></td><td className="num">{eur(an3.assicurazioneTotale)}</td></tr>
              <tr><td>Costi totali 3G Trade</td><td className="num">{eur(an3.costiTotali)}</td></tr>
              <tr className="sum"><td>Margine 3G Trade con assicurazione{an3.investimento > 0 ? <small>{grp((an3.margineTotale / an3.investimento) * 100, 1)} % del costo impianto · {eur(an3.margineAnnuoMedio)} l&apos;anno</small> : null}</td><td className="num">{eur(an3.margineTotale)}</td></tr>
              <tr><td>Rientro con assicurazione</td><td className="num">{an3.paybackAnni != null ? `${grp(an3.paybackAnni, 1)} anni` : "oltre la durata"}</td></tr>
              <tr><td>IRR annuo<small>tasso di rendimento interno sui flussi annuali</small></td><td className="num">{an3.irrAnnuo != null ? `${grp(an3.irrAnnuo * 100, 1)} %` : "—"}</td></tr>
              <tr><td>IRR complessivo<small>(1 + IRR annuo)<sup>{an3.durataAnni}</sup> − 1, rendimento composto sull&apos;intera durata</small></td><td className="num">{an3.irrComplessivo != null ? `${grp(an3.irrComplessivo * 100, 0)} %` : "—"}</td></tr>
              <tr><td>Ritorno semplice complessivo<small>margine ÷ capitale investito (costo − anticipo)</small></td><td className="num">{an3.roiComplessivo != null ? `${grp(an3.roiComplessivo * 100, 0)} %` : "—"}</td></tr>
            </tbody>
          </table>
        </div>
      )}

      {pronto && (
        <div className="card" style={{ marginTop: 14 }}>
          <h3>Durata dell&apos;accordo: rientro e guadagno</h3>
          <div className="card-note">
            {over
              ? "Con questa tariffa l'investimento non rientra entro la durata dell'accordo."
              : `Su ${durTxt} anni: ${anniTxt(r.anniRientro)} per rientrare, ${anniTxt(r.anniGuadagno)} di guadagno puro.`}
          </div>
          <div className="ppa-tl">
            {over ? (
              <div className="ppa-tl-seg over" style={{ flex: "1 0 0" }}>
                {Number.isFinite(r.anniRientro) ? `Rientro dopo ${anniTxt(r.anniRientro)} anni (> durata)` : "Nessun rientro"}
              </div>
            ) : (
              <>
                <div className="ppa-tl-seg rientro" style={{ flex: `${tlRientro} 0 0` }}>Rientro {anniTxt(tlRientro)} anni</div>
                {tlUtile > 0.001 && <div className="ppa-tl-seg utile" style={{ flex: `${tlUtile} 0 0` }}>Guadagno {anniTxt(tlUtile)} anni</div>}
              </>
            )}
          </div>
          <div className="ppa-tl-scale"><span>Anno 0</span><span>anno {durTxt}</span></div>
          <div className="ppa-legend">
            <span><i style={{ background: "var(--c-ppa)" }} />Rientro dell&apos;investimento</span>
            <span><i style={{ background: "var(--c-good)" }} />Guadagno (dopo il rientro)</span>
            {over && <span><i style={{ background: "var(--crit)" }} />Non si rientra entro la durata</span>}
          </div>
          <PpaChart r={r} />
        </div>
      )}

      {pronto && (
        <>
          {over && (
            <div className="ppa-alert crit">⛔ <div><b>Non rientri entro la durata.</b> Servirebbe una tariffa di almeno {eur(r.tariffaMinima, 3)}/kWh per rientrare in {durTxt} anni.</div></div>
          )}
          {margineBasso && (
            <div className="ppa-alert warn">⚠️ <div><b>Margine ridotto:</b> il rientro è di {anniTxt(r.anniRientro)} anni su {durTxt}. Obiettivo: massimo {anniTxt(T.paybackMaxAnni)} anni.</div></div>
          )}
          {!over && !margineBasso && (
            <div className="ppa-alert ok">✅ <div><b>Obiettivo rispettato:</b> rientro in {anniTxt(r.anniRientro)} anni, {anniTxt(r.anniGuadagno)} anni di guadagno.</div></div>
          )}
          {f1Kwh <= 0 && (
            <div className="ppa-alert crit">⛔ <div><b>Nessun consumo F1:</b> senza consumi F1 non c&apos;è energia da vendere al cliente. Controlla la tabella consumi.</div></div>
          )}
          {nonConveniente && (
            <div className="ppa-alert crit">⛔ <div><b>Tariffa non conveniente per il cliente:</b> {eur(r.tariffa, 3)}/kWh è pari o superiore al prezzo medio che paga oggi ({eur(prezzoMedio, 3)}). Difficile da proporre: valuta anticipo, durata maggiore o un costo impianto più basso.</div></div>
          )}
          {scontoBasso && (
            <div className="ppa-alert warn">⚠️ <div><b>Risparmio in bolletta basso</b> ({grp(r.risparmioBollettaPct, 1)} %): potrebbe non bastare a convincere il cliente.</div></div>
          )}

          <div className="ppa-grid2" style={{ marginTop: 14 }}>
            <div className="card">
              <h3>Lato azienda — Ricavi</h3>
              <div className="card-note">Annui e sull&apos;intera durata</div>
              <table className="ppa-table">
                <thead><tr><th></th><th className="num">Annuo</th><th className="num">Totale {durTxt} anni</th></tr></thead>
                <tbody>
                  <tr><td>Vendita energia F1<small>{grp(r.f1Kwh)} kWh × {eur(r.tariffa, 3)}</small></td><td className="num">{eur(r.ricavoVenditaAnnuo)}</td><td className="num">{eur(r.ricavoVenditaTotale)}</td></tr>
                  <tr><td>Ritiro GSE<small>{grp(r.immessoKwh)} kWh × {eur(r.tariffaGse, 3)}</small></td><td className="num">{eur(r.ricavoGseAnnuo)}</td><td className="num">{eur(r.ricavoGseTotale)}</td></tr>
                  <tr className="sum"><td>Ricavo totale</td><td className="num">{eur(r.ricavoAnnuo)}</td><td className="num">{eur(r.ricavoTotale)}</td></tr>
                  <tr className="sub"><td>− Costo effettivo impianto</td><td></td><td className="num">− {eur(r.costo)}</td></tr>
                  <tr className="sub"><td>+ Anticipo del cliente</td><td></td><td className="num">+ {eur(r.anticipo)}</td></tr>
                  {r.assicurazioneTotale > 0 && (
                    <tr className="sub"><td>− Assicurazione<small>{eur(r.assicurazioneAnnua)} l&apos;anno × {durTxt} anni, in euro di oggi</small></td><td className="num">− {eur(r.assicurazioneAnnua)}</td><td className="num">− {eur(r.assicurazioneTotale)}</td></tr>
                  )}
                  <tr className="sum"><td>Guadagno netto</td><td></td><td className="num">{eur(r.guadagnoNetto)}</td></tr>
                </tbody>
              </table>
            </div>
            <div className="card">
              <h3>Lato cliente — Vantaggi</h3>
              <div className="card-note">Quanto spende il cliente oggi, durante il PPA e dopo (IVA esclusa)</div>
              {r.spesaAnnuaNetta > 0 && r.spesaDuranteAnnua != null ? (
                <>
                  <div className="ppa-row"><span>Spesa annua in bolletta attuale</span><b>{eur(r.spesaAnnuaNetta)}</b></div>
                  <div className="ppa-row"><span>Spesa annua durante il PPA<small>bolletta residua + energia F1 acquistata da noi · su {durTxt} anni: {eur(r.spesaDuranteTotale)}</small></span><b>{eur(r.spesaDuranteAnnua)}</b></div>
                  <div className="ppa-row hl green"><span>Risparmio annuo in bolletta<small>spesa attuale − spesa col PPA</small></span><b>{eur(r.risparmioAnnuoCliente)}<small className="pct">{grp(r.risparmioBollettaPct, 1)} % della bolletta</small></b></div>
                  {r.spesaDopoAnnua != null && (
                    <div className="ppa-row"><span>Spesa annua dopo la scadenza del PPA<small>impianto di proprietà del cliente (bolletta residua del noleggio) · {grp(r.risparmioDopoPct, 1)} % in meno di oggi</small></span><b>{eur(r.spesaDopoAnnua)}</b></div>
                  )}
                </>
              ) : (
                <p className="hint">Servono la spesa in bolletta e il prezzo medio dell&apos;energia per mostrare i vantaggi del cliente.</p>
              )}
            </div>
          </div>
        </>
      )}

      {pronto && (
        <div className="ppa-extra">
          <div className="ppa-extra-head">
            <h3>Energia diurna in F2 e F3 <span className="ppa-tag calc">guadagno aggiuntivo</span></h3>
            <span className="ppa-extra-flag">Non incluso nei calcoli sopra</span>
          </div>
          <div className="ppa-grid4" style={{ marginTop: 10 }}>
            <div className="ppa-kpi"><div className="v">{grp(r.extraF23Kwh)} kWh</div><div className="l">Energia diurna F2/F3 vendibile<br />(annua)</div></div>
            <div className="ppa-kpi"><div className="v">{eur(r.extraF23Margine, 3)}</div><div className="l">Tariffa di vendita {grp(r.tariffa, 3)} − GSE {grp(r.tariffaGse, 3)}<br />(€/kWh)</div></div>
            <div className="ppa-kpi good"><div className="v">{eur(r.extraF23Annuo)}</div><div className="l">Guadagno aggiuntivo<br />annuo</div></div>
            <div className="ppa-kpi good"><div className="v">{eur(r.extraF23Totale)}</div><div className="l">Guadagno aggiuntivo<br />su {durTxt} anni</div></div>
          </div>
          <p className="hint">
            Consumo diurno del cliente (stessa formula del bilancio diurno/notturno, in base ai giorni lavorativi) meno la fascia F1 già venduta, mese per mese e comunque entro la produzione residua dell&apos;impianto. Questi kWh sono già pagati dal GSE nei calcoli principali, quindi si valorizza solo la differenza: energia diurna F2/F3 × (tariffa di vendita − tariffa GSE). Valore informativo: non entra in rientro, ricavi, ritorno dell&apos;investimento e guadagno netto.
          </p>
        </div>
      )}

      {Array.isArray(mensile) && mensile.length === 12 && (
        <details className="ppa-details">
          <summary>Dettaglio mensile — F1 vendibile al cliente</summary>
          <div className="ppa-scroll">
            <table className="ppa-table">
              <thead><tr><th>Mese</th><th className="num">Produzione impianto</th><th className="num">Consumo F1 bolletta</th><th className="num">F1 venduto</th><th className="num">Diurno F2/F3 (extra)</th><th className="num">Immesso GSE</th></tr></thead>
              <tbody>
                {mensile.map((m) => (
                  <tr key={m.mese}>
                    <td>{m.mese}</td>
                    <td className="num">{grp(m.produzione)}</td>
                    <td className="num">{grp(m.f1)}</td>
                    <td className="num">{grp(m.venduto)}{m.f1 > m.produzione ? " *" : ""}</td>
                    <td className="num">{grp(m.extraF23 || 0)}</td>
                    <td className="num">{grp(Math.max(0, m.produzione - m.venduto))}</td>
                  </tr>
                ))}
                <tr className="sum">
                  <td>Totale (kWh)</td>
                  <td className="num">{grp(mensile.reduce((s, m) => s + m.produzione, 0))}</td>
                  <td className="num">{grp(mensile.reduce((s, m) => s + m.f1, 0))}</td>
                  <td className="num">{grp(mensile.reduce((s, m) => s + m.venduto, 0))}</td>
                  <td className="num">{grp(mensile.reduce((s, m) => s + (m.extraF23 || 0), 0))}</td>
                  <td className="num">{grp(mensile.reduce((s, m) => s + Math.max(0, m.produzione - m.venduto), 0))}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="hint">* mese in cui il consumo F1 supera la produzione: si vende solo la produzione. La colonna "Diurno F2/F3" è già inclusa nell&apos;immesso GSE (vedi nota sopra).</p>
        </details>
      )}

      <div className="hint" style={{ marginTop: 14 }}>
        Come si calcola: ricavo annuo = (kWh F1 venduti × tariffa fissa) + ((produzione totale − kWh F1 venduti) × tariffa GSE) · tempo di rientro = anni in cui i ricavi cumulati (pannelli −0,5% l'anno, GSE +1% l'anno, euro di oggi con svalutazione 1,5%) coprono (costo effettivo − anticipo); il ricavo annuo qui sopra è quello del primo anno · tariffa necessaria = ((costo effettivo − anticipo) ÷ anni di rientro − ricavo GSE annuo) ÷ kWh F1 venduti. I kWh F1 venduti si calcolano mese per mese: per ogni mese il minore tra produzione dell&apos;impianto e consumo F1 in bolletta; la somma dei 12 mesi è il totale. Valori IVA esclusa.
      </div>
    </section>
  );
}
