// Consulenti che possono comparire nei documenti stampati (PDF analisi e PDF PPA)
// e nei moduli Noleggio/Acquisto. Il primo è quello predefinito.
export const CONSULENTI = [
  {
    id: "galli",
    nome: "Dott. Maurizio Galli",
    ruolo: "Business Energy Advisor",
    telefono: "+39 3391860201",
    email: "m.galli@3gtrade.it",
  },
  {
    id: "iovenitti",
    nome: "Mirko Iovenitti",
    ruolo: "Sales Director",
    telefono: "+39 3479480421",
    email: "m.iovenitti@3gtrade.it",
  },
];

export const CONSULENTE_PREDEFINITO = CONSULENTI[0].id;

export function trovaConsulente(id) {
  return CONSULENTI.find((c) => c.id === id) || CONSULENTI[0];
}
