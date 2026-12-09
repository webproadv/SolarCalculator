import Logo from "./Logo";
import { CONSULENTI } from "../lib/consulenti";

// Piè di pagina dei documenti stampabili: logo, consulente scelto e numero di pagina.
export default function PdfFooter({ pagina, totale, consulente = CONSULENTI[0] }) {
  return (
    <div className="pr-footer">
      <span className="pr-footer-brand">
        <Logo className="logo-footer" />
        <span>
          {consulente.nome} — {consulente.ruolo}
          <small>{consulente.telefono} · {consulente.email}</small>
        </span>
      </span>
      <span className="pr-footer-ind">Calcoli indicativi, non vincolanti</span>
      <span>Pagina {pagina} di {totale}</span>
    </div>
  );
}
