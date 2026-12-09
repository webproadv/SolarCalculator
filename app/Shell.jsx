"use client";

// Impaginazione dell'app: menu delle fasi a sinistra, contenuto a destra,
// barra "Indietro / Avanti" fissa in basso.

import { useEffect, useRef } from "react";
import Link from "next/link";
import { UserButton } from "@clerk/nextjs";
import Logo from "./Logo";

export default function Shell({ gruppi = [], attiva, onSelect, titolo, sottotitolo, footer, azienda, pagina, children }) {
  const navRef = useRef(null);

  // Su telefono il menu scorre in orizzontale: la fase corrente resta visibile.
  useEffect(() => {
    const nav = navRef.current;
    const el = nav?.querySelector('[aria-current="step"]');
    if (nav && el && nav.scrollWidth > nav.clientWidth) {
      nav.scrollLeft = el.offsetLeft - nav.clientWidth / 2 + el.clientWidth / 2;
    }
  }, [attiva]);

  let numero = 0;
  return (
    <div className="app">
      <aside className="side screen-only">
        <a className="side-brand" href="/" title="Torna alla home" aria-label="3G Trade, torna alla home">
          <Logo className="logo-side" />
        </a>

        {azienda && (
          <div className="side-client">
            <small>Cliente</small>
            <b>{azienda}</b>
          </div>
        )}

        <nav className="side-nav" ref={navRef} aria-label="Fasi del preventivo">
          {gruppi.map((g) => (
            <div className="side-group" key={g.titolo}>
              <div className="side-group-title">{g.titolo}</div>
              {g.fasi.map((f) => {
                numero += 1;
                return (
                  <button
                    key={f.id}
                    type="button"
                    className={`side-item${f.id === attiva ? " active" : ""}${f.fatta ? " done" : ""}`}
                    aria-current={f.id === attiva ? "step" : undefined}
                    disabled={f.bloccata}
                    onClick={() => onSelect(f.id)}
                  >
                    <span className="side-num">{f.fatta && f.id !== attiva ? "✓" : numero}</span>
                    <span>{f.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="side-foot">
          <a className={`side-link${pagina === "nuovo" ? " active" : ""}`} href="/">
            <span aria-hidden="true">＋</span> <span className="side-link-label">Nuovo preventivo</span>
          </a>
          <Link className={`side-link${pagina === "progetti" ? " active" : ""}`} href="/progetti">
            <span aria-hidden="true">📂</span> <span className="side-link-label">I miei progetti</span>
          </Link>
          <div className="side-user">
            <UserButton afterSignOutUrl="/sign-in" />
          </div>
          <div className="side-made">
            Made by Maurizio Galli
            <a href="mailto:m.galli@3gtrade.it">m.galli@3gtrade.it</a>
            <a href="tel:+393391860201">339.1860201</a>
          </div>
        </div>
      </aside>

      <div className="app-main">
        <header className="app-head screen-only">
          <h1>{titolo}</h1>
          {sottotitolo && <p>{sottotitolo}</p>}
          <p className="nota-indicativa">Tutti i calcoli sono indicativi e non vincolanti.</p>
        </header>
        <main className="app-content">{children}</main>
        {footer && <footer className="app-foot screen-only">{footer}</footer>}
      </div>
    </div>
  );
}
