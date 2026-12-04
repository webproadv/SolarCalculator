import Logo from "./Logo";

// Piè di pagina dei documenti stampabili.
export default function PdfFooter({ pagina, totale }) {
  return (
    <div className="pr-footer">
      <span className="pr-footer-brand">
        <Logo className="logo-footer" />
        Dott. Maurizio Galli — Business Energy Advisor
      </span>
      <span>Pagina {pagina} di {totale}</span>
    </div>
  );
}
