import { test } from "node:test";
import assert from "node:assert/strict";
import { LISTINO_FALLBACK as L, valoreListino, moduliDaKwh, calcolaVendita, costoInternoPpa, irr, calcolaPpaListino, serieDaPpa, analisiPpa3G } from "../lib/listino.js";

const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);

test("assicurazione = 2% del costo PPA su ogni taglia", () => {
  for (const r of L.righe) near(r.assicurazioneAnnua, r.costoPpa * 0.02, 0.011);
});

test("taglia a listino: valore esatto", () => {
  const v = valoreListino(L.righe, 60, "prezzoVendita");
  assert.deepEqual(v, { valore: 52500, esatto: true, fuoriListino: false });
});

test("62 kWp: interpolazione lineare tra 60 e 65", () => {
  near(valoreListino(L.righe, 62, "prezzoVendita").valore, 54300);
  near(valoreListino(L.righe, 62, "costoPpa").valore, 42337);
  near(valoreListino(L.righe, 62, "assicurazioneAnnua").valore, 846.74);
});

test("fuori listino: estrapolazione con segnalazione", () => {
  const alto = valoreListino(L.righe, 120, "prezzoVendita");
  const basso = valoreListino(L.righe, 10, "prezzoVendita");
  assert.equal(alto.fuoriListino, true);
  assert.equal(basso.fuoriListino, true);
  near(alto.valore, 101666.67);
  near(basso.valore, 11333.33);
});

test("moduli batteria: arrotondati per eccesso", () => {
  assert.equal(moduliDaKwh(0), 0);
  assert.equal(moduliDaKwh(6.4), 1);
  assert.equal(moduliDaKwh(7), 2);
  assert.equal(moduliDaKwh(12.8), 2);
});

test("vendita: 2 moduli = 4.600 a listino, prezzo applicato modificabile", () => {
  const v = calcolaVendita(L, { kwp: 60, accumuloKwh: 12.8 });
  assert.equal(v.moduliBatteria, 2);
  assert.equal(v.batterie, 4600);
  assert.equal(v.totale, 57100);
  assert.equal(v.scostamentoEur, 0);
  const m = calcolaVendita(L, { kwp: 60, accumuloKwh: 12.8, prezzoApplicato: 54000 });
  assert.equal(m.scostamentoEur, -3100);
  near(m.scostamentoPct, -5.43);
});

test("costo interno PPA: batterie a 2.000 €/modulo, assicurazione a parte", () => {
  const c = costoInternoPpa(L, { kwp: 60, accumuloKwh: 6.4 });
  assert.equal(c.impianto, 40475);
  assert.equal(c.batterie, 2000);
  assert.equal(c.totale, 42475);
  assert.equal(c.assicurazioneAnnua, 809.5);
});

test("irr: casi semplici", () => {
  near(irr([-100, 110]), 0.1, 1e-6);
  near(irr([-100, 0, 121]), 0.1, 1e-6);
  assert.equal(irr([100, 100]), null);
  assert.equal(irr([-100, -5]), null);
});

test("PPA 60 kWp, 1 modulo, 15 anni: assicurazione a parte nel margine", () => {
  const ricavi = Array(15).fill(8000);
  const r = calcolaPpaListino({ durataAnni: 15, ricaviAnnui: ricavi, investimento: 42475, assicurazioneAnnua: 809.5 });
  assert.equal(r.assicurazioneTotale, 12142.5);
  assert.equal(r.ricaviTotali, 120000);
  assert.equal(r.costiTotali, 54617.5);
  assert.equal(r.margineTotale, 65382.5);
  assert.equal(r.flussi.length, 16);
  assert.equal(r.flussi[0], -42475);
  assert.equal(r.flussi[1], 7190.5);
  assert.ok(r.irrAnnuo > 0.1 && r.irrAnnuo < 0.2);
  near(r.irrComplessivo, (1 + r.irrAnnuo) ** 15 - 1, 1e-9);
});

test("anticipo del cliente: entra nell'anno 0 e nel margine", () => {
  const base = calcolaPpaListino({ durataAnni: 5, ricaviAnnui: Array(5).fill(10000), investimento: 30000, assicurazioneAnnua: 500 });
  const anti = calcolaPpaListino({ durataAnni: 5, ricaviAnnui: Array(5).fill(10000), investimento: 30000, assicurazioneAnnua: 500, anticipo: 5000 });
  assert.equal(anti.flussi[0], -25000);
  assert.equal(anti.margineTotale - base.margineTotale, 5000);
  assert.ok(anti.irrAnnuo > base.irrAnnuo);
});

test("errori: durata non intera o ricavi di lunghezza sbagliata", () => {
  assert.throws(() => calcolaPpaListino({ durataAnni: 2.5, ricaviAnnui: [1, 2], investimento: 1, assicurazioneAnnua: 0 }));
  assert.throws(() => calcolaPpaListino({ durataAnni: 3, ricaviAnnui: [1, 2], investimento: 1, assicurazioneAnnua: 0 }));
});

test("serieDaPpa: i ricavi sommano al ricavo totale di lib/ppa.js (euro di oggi)", () => {
  // Valori finti ma coerenti con la formula di ppa.js: tariffa × F1 × degrado + GSE × degrado × aumento, × valore
  const ppaR = { durata: 15, f1Kwh: 50000, tariffa: 0.2, ricavoGseAnnuo: 2000 };
  const { anni, ricaviAnnui, fattoriAnnui } = serieDaPpa(ppaR);
  assert.equal(anni, 15);
  assert.equal(ricaviAnnui.length, 15);
  assert.equal(fattoriAnnui.length, 15);
  // anno 1: nessun degrado/aumento, svalutazione 1,5%
  near(ricaviAnnui[0], (50000 * 0.2 + 2000) / 1.015, 0.01);
});

test("serieDaPpa: durata frazionaria pesa l'ultimo anno", () => {
  const { anni, fattoriAnnui } = serieDaPpa({ durata: 2.5, f1Kwh: 1000, tariffa: 0.1, ricavoGseAnnuo: 0 });
  assert.equal(anni, 3);
  near(fattoriAnnui[2] / (1.015 ** -3), 0.5, 1e-9);
});

test("analisiPpa3G: assicurazione riduce il margine e l'IRR", () => {
  const ppaR = { durata: 15, f1Kwh: 50000, tariffa: 0.1, ricavoGseAnnuo: 1500, costo: 42475, anticipo: 0 };
  const senza = analisiPpa3G(ppaR, { assicurazioneAnnua: 0 });
  const con = analisiPpa3G(ppaR, { assicurazioneAnnua: 809.5 });
  assert.ok(con.margineTotale < senza.margineTotale);
  assert.ok(con.irrAnnuo < senza.irrAnnuo);
  assert.ok(con.assicurazioneTotale > 0 && con.assicurazioneTotale < 809.5 * 15); // euro di oggi
  assert.equal(analisiPpa3G({ ...ppaR, costo: 0 }), null);
});
