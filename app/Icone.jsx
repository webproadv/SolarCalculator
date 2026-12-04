// Icone a tratto per il pannello strumenti della posa.

const D = {
  area: <><path d="M4 7l9-3 7 6-3 9H6z" /><circle cx="4" cy="7" r="1.6" /><circle cx="13" cy="4" r="1.6" /><circle cx="20" cy="10" r="1.6" /><circle cx="17" cy="19" r="1.6" /><circle cx="6" cy="19" r="1.6" /></>,
  ostacolo: <><circle cx="12" cy="12" r="8" /><path d="M6.5 6.5l11 11" /></>,
  sole: <><circle cx="12" cy="12" r="4" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1" /></>,
  rilievo: <path d="M2 19l7-11 4 6 3-4 6 9z" />,
  pannello: <><path d="M3 5h12v11H3zM3 10.5h12M9 5v11" /><path d="M19 14v8M15 18h8" /></>,
  togli: <><path d="M3 5h12v11H3zM3 10.5h12M9 5v11" /><path d="M15 18h8" /></>,
  annulla: <path d="M9 5L4 10l5 5M4 10h10a6 6 0 010 12h-3" />,
  cestino: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />,
  verticale: <path d="M7 3h10v18H7zM7 12h10M12 3v18" />,
  orizzontale: <path d="M3 7h18v10H3zM12 7v10M3 12h18" />,
  su: <path d="M6 15l6-7 6 7" />,
  giu: <path d="M6 9l6 7 6-7" />,
  sinistra: <path d="M15 6l-7 6 7 6" />,
  destra: <path d="M9 6l7 6-7 6" />,
  antiorario: <path d="M4 4v6h6M4.5 10A8 8 0 1112 20" />,
  orario: <path d="M20 4v6h-6M19.5 10A8 8 0 1012 20" />,
  capovolgi: <path d="M8 4v16M8 4L4 8M8 4l4 4M16 20V4M16 20l-4-4M16 20l4-4" />,
  copia: <><path d="M8 8h12v12H8z" /><path d="M4 16V4h12" /></>,
  sposta: <path d="M12 2v20M2 12h20M12 2L9 5M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3" />,
  ok: <path d="M4 13l5 5L20 6" />,
  chiudi: <path d="M6 6l12 12M18 6L6 18" />,
  ombra: <path d="M3 20h18M5 20l5-9M13 20l5-9M17 4a2.5 2.5 0 100 5 2.5 2.5 0 000-5z" />,
};

export default function Icona({ nome, size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {D[nome]}
    </svg>
  );
}

// Pulsante a icona; `testo` (breve) compare sotto, `titolo` al passaggio del mouse.
export function Tasto({ icona, testo, titolo, attivo, piccolo, ...resto }) {
  return (
    <button type="button" className={`tasto ${attivo ? "on" : ""} ${piccolo ? "piccolo" : ""}`} title={titolo} aria-label={titolo} {...resto}>
      <Icona nome={icona} size={piccolo ? 17 : 22} />
      {testo && <span>{testo}</span>}
    </button>
  );
}
