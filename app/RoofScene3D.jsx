"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { quotaIn, quotaPiano } from "../lib/rilievo";

// Vista 3D della simulazione di posa (Three.js).
//
// Riferimenti: coordinate locali in metri, x = Est, y = Nord. In Three.js:
// X = Est, Y = alto, Z = −Nord (si guarda da Sud verso Nord).
//
// Con `rilievo` (DSM di Google Solar) viene ricostruito TUTTO ciò che il rilievo
// contiene attorno alle aree: l'intero edificio con le sue falde, i corpi bassi,
// gli edifici adiacenti, gli alberi e il suolo. Due stili:
//  - "colori": modello pulito (tetti, pareti, suolo, verde, aree e moduli a colori),
//    con i toni ricavati dalla foto aerea;
//  - "foto": la foto aerea stesa sulle quote reali (pareti ripulite).
// Senza rilievo restano solo i volumi delle aree disegnate (quota stimata
// dall'altezza indicata): è una vista indicativa.
//
// props:
//  scena: {
//    bounds: { xmin, xmax, ymin, ymax }   // estensione (m) coperta dalla foto
//    texture: dataURL della foto (solo satellite, senza overlay)
//    altezzaM: quota del tetto/gronda (solo senza rilievo)
//    aree: [{ nome, colore, tipo, poligono, ostacoli, pendenzaDeg, azimutDiscesa, piano? }]
//    pannelli: [{ cx, cy, az, tilt, portrait, areaIdx }]
//    modulo?: { l, w }   // lato lungo e corto del modulo (m); default 1,961 × 1,134
//    rilievo?: { nx, ny, passoM, estensioneM, quote(Float32Array, m) }   // DSM reale
//  }
//  stile: "colori" | "foto"      mostraAree: evidenzia le aree con il loro colore
// ref: { setVista(nome), cattura(nome|null, larghezza, altezza) -> dataURL JPEG (null = vista corrente), setStile, setAree }

const DEG = Math.PI / 180;
const MODULO = { l: 1.961, w: 1.134, t: 0.03 };

const PALETTE = {
  muro: "#ece6d6",
  erba: "#8db564",
  asfalto: "#767b82",
  cemento: "#c3c5c7",
  albero: "#4a8a3a",
  tettoPiano: "#98a0a8",
  tettoTerracotta: "#b8644a",
  tettoArdesia: "#6e7681",
  basso: "#cfc8ba",
  suoloSezione: "#6a5a47",
};

function pip(x, y, poly) {
  let dentro = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) dentro = !dentro;
  }
  return dentro;
}
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Texture delle celle (solo il campo fotovoltaico: la cornice è geometria a parte).
// Celle monocristalline half-cut (6 x 24 mezze celle), nero-blu profondo con lievi
// variazioni di tono, 3 busbar argentati per cella e fessure bianche tra le celle.
function texturaModulo(THREE, portrait) {
  const lungo = 1024;
  const corto = 580;
  const W = portrait ? corto : lungo;
  const H = portrait ? lungo : corto;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d");
  // backsheet bianco visibile tra le celle
  g.fillStyle = "#dfe5ee";
  g.fillRect(0, 0, W, H);
  const colsC = portrait ? 6 : 12; // celle intere lungo la larghezza del modulo
  const rowsC = portrait ? 12 : 6;
  const pad = 14;
  const gap = 5;
  const cw = (W - 2 * pad - gap * (colsC - 1)) / colsC;
  const ch = (H - 2 * pad - gap * (rowsC - 1)) / rowsC;
  let seme = 7;
  const rnd = () => ((seme = (seme * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < colsC; i++) {
    for (let j = 0; j < rowsC; j++) {
      const x = pad + i * (cw + gap);
      const y = pad + j * (ch + gap);
      const v = rnd();
      const gr = g.createLinearGradient(x, y, x + cw, y + ch);
      gr.addColorStop(0, `rgb(${16 + v * 8},${34 + v * 12},${74 + v * 16})`);
      gr.addColorStop(1, `rgb(${9 + v * 6},${22 + v * 10},${52 + v * 14})`);
      g.fillStyle = gr;
      // angoli smussati (cella monocristallina)
      const sm = Math.min(cw, ch) * 0.09;
      g.beginPath();
      g.moveTo(x + sm, y);
      g.lineTo(x + cw - sm, y);
      g.lineTo(x + cw, y + sm);
      g.lineTo(x + cw, y + ch - sm);
      g.lineTo(x + cw - sm, y + ch);
      g.lineTo(x + sm, y + ch);
      g.lineTo(x, y + ch - sm);
      g.lineTo(x, y + sm);
      g.closePath();
      g.fill();
      // busbar (3) lungo il lato lungo della cella + taglio half-cut
      g.strokeStyle = "rgba(190,205,230,0.55)";
      g.lineWidth = 1.4;
      for (let k = 1; k <= 3; k++) {
        g.beginPath();
        if (portrait) {
          const px = x + (cw * k) / 4;
          g.moveTo(px, y + 2); g.lineTo(px, y + ch - 2);
        } else {
          const py = y + (ch * k) / 4;
          g.moveTo(x + 2, py); g.lineTo(x + cw - 2, py);
        }
        g.stroke();
      }
      g.strokeStyle = "rgba(160,180,215,0.35)";
      g.lineWidth = 1;
      g.beginPath();
      if (portrait) { g.moveTo(x + 2, y + ch / 2); g.lineTo(x + cw - 2, y + ch / 2); }
      else { g.moveTo(x + cw / 2, y + 2); g.lineTo(x + cw / 2, y + ch - 2); }
      g.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  return tex;
}

// Ambiente per i riflessi sul vetro: cielo con orizzonte chiaro e terreno più scuro,
// più un disco solare, convertito in mappa di riflessione (PMREM).
function ambienteRiflessi(THREE, renderer) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const g = c.getContext("2d");
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, "#5d92d6");
  gr.addColorStop(0.42, "#cfe2f4");
  gr.addColorStop(0.5, "#f4f7fa");
  gr.addColorStop(0.52, "#8d8a80");
  gr.addColorStop(1, "#4b4a45");
  g.fillStyle = gr;
  g.fillRect(0, 0, 512, 256);
  // nuvole sfumate
  for (let i = 0; i < 26; i++) {
    const x = (i * 197) % 512;
    const y = 30 + ((i * 53) % 80);
    const rg = g.createRadialGradient(x, y, 2, x, y, 38);
    rg.addColorStop(0, "rgba(255,255,255,0.55)");
    rg.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = rg;
    g.fillRect(x - 40, y - 40, 80, 80);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(tex).texture;
  tex.dispose();
  pmrem.dispose();
  return env;
}

function texturaCielo(THREE) {
  const c = document.createElement("canvas");
  c.width = 4;
  c.height = 256;
  const g = c.getContext("2d");
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, "#9ec3ea");
  gr.addColorStop(0.55, "#d6e6f5");
  gr.addColorStop(1, "#f3f6f9");
  g.fillStyle = gr;
  g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// carica la foto come immagine + pixel (per ricavare i colori del modello)
function caricaFoto(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const g = c.getContext("2d", { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        resolve({ img, w: c.width, h: c.height, data: g.getImageData(0, 0, c.width, c.height).data });
      } catch {
        resolve({ img, w: img.naturalWidth, h: img.naturalHeight, data: null });
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

const RoofScene3D = forwardRef(function RoofScene3D({ scena, className, stile = "colori", mostraAree = true }, ref) {
  const containerRef = useRef(null);
  const stateRef = useRef(null);
  const propsRef = useRef({ stile, mostraAree });
  propsRef.current = { stile, mostraAree };

  useImperativeHandle(ref, () => ({
    setVista(nome) {
      const s = stateRef.current;
      if (s) s.setVista(nome);
    },
    cattura(nome, larghezza = 1400, altezza = 875) {
      const s = stateRef.current;
      return s ? s.cattura(nome, larghezza, altezza) : null;
    },
    setStile(v) {
      stateRef.current?.setStile(v);
    },
    setAree(v) {
      stateRef.current?.setAree(v);
    },
  }));

  useEffect(() => {
    stateRef.current?.setStile(stile);
  }, [stile]);
  useEffect(() => {
    stateRef.current?.setAree(mostraAree);
  }, [mostraAree]);

  useEffect(() => {
    let annullato = false;
    let pulizia = () => {};

    (async () => {
      const THREE = await import("three");
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
      const foto = await caricaFoto(scena?.texture);
      if (annullato || !containerRef.current || !scena) return;

      const container = containerRef.current;
      const { bounds, aree, pannelli, rilievo } = scena;
      const altezzaBase = scena.altezzaM;
      const Wm = bounds.xmax - bounds.xmin;
      const Hm = bounds.ymax - bounds.ymin;
      const cx0 = (bounds.xmin + bounds.xmax) / 2;
      const cy0 = (bounds.ymin + bounds.ymax) / 2;

      const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      container.appendChild(renderer.domElement);
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      renderer.domElement.style.display = "block";

      const scene = new THREE.Scene();
      const cielo = texturaCielo(THREE);
      scene.background = cielo;
      const camera = new THREE.PerspectiveCamera(36, 1.6, 0.5, 6000);

      const col = (hex) => new THREE.Color(hex);

      /* ------------------------------------------- quote di una copertura */

      const quota = (area, x, y) => {
        if (rilievo) return area.piano ? quotaPiano(area.piano, x, y) : quotaIn(rilievo, x, y);
        if (area.tipo !== "falda") return altezzaBase;
        const f = { x: Math.sin(area.azimutDiscesa * DEG), y: Math.cos(area.azimutDiscesa * DEG) };
        let sMax = -Infinity;
        for (const p of area.poligono) sMax = Math.max(sMax, p.x * f.x + p.y * f.y);
        const s = x * f.x + y * f.y;
        return altezzaBase + Math.tan(Math.max(0, Math.min(80, area.pendenzaDeg)) * DEG) * (sMax - s);
      };

      /* --------------------------------------- area di interesse e camera */

      // estensione delle aree
      let axmin = Infinity, axmax = -Infinity, aymin = Infinity, aymax = -Infinity;
      for (const a of aree) for (const p of a.poligono) {
        axmin = Math.min(axmin, p.x); axmax = Math.max(axmax, p.x);
        aymin = Math.min(aymin, p.y); aymax = Math.max(aymax, p.y);
      }
      if (!isFinite(axmin)) { axmin = cx0 - 10; axmax = cx0 + 10; aymin = cy0 - 10; aymax = cy0 + 10; }
      // estensione dell'edificio (o degli edifici) su cui poggiano le aree: dal rilievo
      let bxmin = axmin, bxmax = axmax, bymin = aymin, bymax = aymax;
      let altMax = 8;
      if (rilievo) {
        const { nx, ny, passoM: p, estensioneM: E, quote: Q } = rilievo;
        const N = nx * ny;
        const alta = new Uint8Array(N);
        for (let k = 0; k < N; k++) alta[k] = Q[k] > 2.5 ? 1 : 0;
        const comp = new Int32Array(N).fill(-1);
        const ci = (x) => Math.round((x + E) / p);
        const cj = (y) => Math.round((E - y) / p);
        // semi: celle alte dentro le aree
        const semi = [];
        for (const a of aree) {
          const xs = a.poligono.map((q) => q.x), ys = a.poligono.map((q) => q.y);
          for (let y = Math.min(...ys); y <= Math.max(...ys); y += 1) {
            for (let x = Math.min(...xs); x <= Math.max(...xs); x += 1) {
              if (!pip(x, y, a.poligono)) continue;
              const i = ci(x), j = cj(y);
              if (i < 1 || j < 1 || i >= nx - 1 || j >= ny - 1) continue;
              for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
                const k = (j + dj) * nx + (i + di);
                if (alta[k]) semi.push(k);
              }
            }
          }
        }
        let nComp = 0;
        const bb = [];
        for (const s of semi) {
          if (comp[s] >= 0) continue;
          const id = nComp++;
          const stack = [s];
          comp[s] = id;
          let n = 0, i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity, mx = 0;
          while (stack.length) {
            const c = stack.pop();
            const i = c % nx, j = (c - i) / nx;
            n++;
            if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j;
            if (Q[c] > mx) mx = Q[c];
            for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
              if (!di && !dj) continue;
              const ii = i + di, jj = j + dj;
              if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
              const k = jj * nx + ii;
              if (alta[k] && comp[k] < 0) { comp[k] = id; stack.push(k); }
            }
          }
          bb.push({ n, i0, i1, j0, j1, mx });
        }
        for (const b of bb) {
          if (b.n < 30) continue;
          bxmin = Math.min(bxmin, -E + b.i0 * p); bxmax = Math.max(bxmax, -E + b.i1 * p);
          bymin = Math.min(bymin, E - b.j1 * p); bymax = Math.max(bymax, E - b.j0 * p);
          altMax = Math.max(altMax, b.mx);
        }
      }
      const ctr = { x: (bxmin + bxmax) / 2, y: (bymin + bymax) / 2 };
      const raggio = Math.max(8, Math.hypot(bxmax - bxmin, bymax - bymin) / 2);
      // ritaglio del terreno ricostruito: edificio + contorno (suolo, vicini, alberi)
      const margine = Math.max(14, raggio * 0.55);
      const crop = {
        xmin: Math.max(bounds.xmin, bxmin - margine), xmax: Math.min(bounds.xmax, bxmax + margine),
        ymin: Math.max(bounds.ymin, bymin - margine), ymax: Math.min(bounds.ymax, bymax + margine),
      };
      const Rscena = Math.max(10, Math.hypot(crop.xmax - crop.xmin, crop.ymax - crop.ymin) / 2);
      const cc = { x: (crop.xmin + crop.xmax) / 2, y: (crop.ymin + crop.ymax) / 2 };

      /* ----------------------------------------------------------- luci */

      scene.add(new THREE.HemisphereLight(0xe6f0ff, 0xa39b88, 0.95));
      const sole = new THREE.DirectionalLight(0xfff2dc, 1.85);
      const azSole = 150 * DEG; // sud-est, mattina inoltrata
      const elSole = 44 * DEG;
      sole.position.set(
        cc.x + Math.sin(azSole) * Math.cos(elSole) * Rscena * 3,
        Math.sin(elSole) * Rscena * 3,
        -(cc.y + Math.cos(azSole) * Math.cos(elSole) * Rscena * 3)
      );
      sole.target.position.set(cc.x, 0, -cc.y);
      sole.castShadow = true;
      const mapSize = Math.min(4096, renderer.capabilities.maxTextureSize || 2048);
      sole.shadow.mapSize.set(mapSize, mapSize);
      const sc = sole.shadow.camera;
      sc.left = -Rscena * 1.15; sc.right = Rscena * 1.15; sc.top = Rscena * 1.15; sc.bottom = -Rscena * 1.15;
      sc.near = 1; sc.far = Rscena * 9;
      sole.shadow.bias = -0.0003;
      sole.shadow.normalBias = 0.04;
      scene.add(sole, sole.target);
      // luce di riempimento dal lato opposto: le ombre restano leggibili
      const riempimento = new THREE.DirectionalLight(0xdfe9ff, 0.4);
      riempimento.position.set(cc.x - 40, 60, -cc.y - 50);
      scene.add(riempimento);

      /* --------------------------------------------- materiali condivisi */

      const texSat = foto?.img
        ? (() => {
            const t = new THREE.Texture(foto.img);
            t.needsUpdate = true;
            t.colorSpace = THREE.SRGBColorSpace;
            t.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
            return t;
          })()
        : null;
      const matMuro = new THREE.MeshStandardMaterial({ color: col(PALETTE.muro), roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
      const matOstacolo = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.8 });

      // elementi il cui materiale cambia con lo stile: { mesh, foto, colori }
      const perStile = [];
      const impostaStile = (nome) => {
        for (const e of perStile) {
          const m = nome === "foto" && e.foto ? e.foto : e.colori;
          if (e.mesh.material !== m) {
            e.mesh.material = m;
            m.needsUpdate = true;
          }
        }
      };

      /* ---------------------------------------------------------- terreno */

      let terreno = null;
      if (rilievo) {
        const { nx, ny, passoM: p, estensioneM: E, quote: Q } = rilievo;
        const i0 = Math.max(0, Math.floor((crop.xmin + E) / p)), i1 = Math.min(nx - 1, Math.ceil((crop.xmax + E) / p));
        const j0 = Math.max(0, Math.floor((E - crop.ymax) / p)), j1 = Math.min(ny - 1, Math.ceil((E - crop.ymin) / p));
        const ni = i1 - i0 + 1, nj = j1 - j0 + 1;
        const nv = ni * nj;
        const H = new Float32Array(nv);
        const X = new Float32Array(nv), Y = new Float32Array(nv);
        for (let jj = 0; jj < nj; jj++) {
          for (let ii = 0; ii < ni; ii++) {
            const k = jj * ni + ii;
            X[k] = -E + (i0 + ii) * p;
            Y[k] = E - (j0 + jj) * p;
            const q = Q[(j0 + jj) * nx + (i0 + ii)];
            H[k] = Number.isFinite(q) ? (q < 0.25 ? 0 : q) : 0; // suolo piatto: niente rumore sotto i 25 cm
          }
        }
        // leviga il rumore del rilievo senza toccare gli spigoli (bordi dei tetti, pareti)
        for (let it = 0; it < 2; it++) {
          const H2 = H.slice();
          for (let jj = 1; jj < nj - 1; jj++) {
            for (let ii = 1; ii < ni - 1; ii++) {
              const k = jj * ni + ii;
              let somma = 0, n = 0;
              for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
                const hv = H[k + dj * ni + di];
                if (Math.abs(hv - H[k]) < 0.45) { somma += hv; n++; }
              }
              H2[k] = somma / n;
            }
          }
          H.set(H2);
        }
        // le coperture misurate vengono "stirate" sul loro piano: tetto pulito sotto i moduli
        for (const a of aree) {
          if (!a.piano) continue;
          const xs = a.poligono.map((q) => q.x), ys = a.poligono.map((q) => q.y);
          const xa = Math.min(...xs), xb = Math.max(...xs), ya = Math.min(...ys), yb = Math.max(...ys);
          for (let jj = 0; jj < nj; jj++) {
            for (let ii = 0; ii < ni; ii++) {
              const k = jj * ni + ii;
              if (X[k] < xa || X[k] > xb || Y[k] < ya || Y[k] > yb) continue;
              if (!pip(X[k], Y[k], a.poligono)) continue;
              if ((a.ostacoli || []).some((o) => pip(X[k], Y[k], o))) continue;
              const zp = quotaPiano(a.piano, X[k], Y[k]);
              if (Math.abs(H[k] - zp) < 0.35) H[k] = zp;
            }
          }
        }

        const pos = new Float32Array(nv * 3);
        const uvs = new Float32Array(nv * 2);
        for (let k = 0; k < nv; k++) {
          pos[k * 3] = X[k];
          pos[k * 3 + 1] = H[k];
          pos[k * 3 + 2] = -Y[k];
          uvs[k * 2] = (X[k] + E) / (2 * E);
          uvs[k * 2 + 1] = (Y[k] + E) / (2 * E);
        }
        const idx = new Uint32Array((ni - 1) * (nj - 1) * 6);
        let t = 0;
        for (let jj = 0; jj < nj - 1; jj++) {
          for (let ii = 0; ii < ni - 1; ii++) {
            const a0 = jj * ni + ii, b0 = a0 + 1, c0 = a0 + ni, d0 = c0 + 1;
            // diagonale scelta in base alle quote: i bordi dei tetti restano dritti
            if (Math.abs(H[a0] - H[d0]) < Math.abs(H[b0] - H[c0])) {
              idx[t++] = a0; idx[t++] = c0; idx[t++] = d0; idx[t++] = a0; idx[t++] = d0; idx[t++] = b0;
            } else {
              idx[t++] = a0; idx[t++] = c0; idx[t++] = b0; idx[t++] = b0; idx[t++] = c0; idx[t++] = d0;
            }
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        g.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
        g.setIndex(new THREE.BufferAttribute(idx, 1));
        g.computeVertexNormals();
        const nrm = g.getAttribute("normal");

        // --- classificazione dei punti: suolo, verde, edifici, pareti
        const rgbFoto = (x, y, out) => {
          if (!foto?.data) { out[0] = out[1] = out[2] = 128; return; }
          let r = 0, gg = 0, b = 0, n = 0;
          for (const [dx, dy] of [[0, 0], [-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]]) {
            const u = (x + dx * p + E) / (2 * E), v = (y + dy * p + E) / (2 * E);
            const px = Math.min(foto.w - 1, Math.max(0, Math.round(u * (foto.w - 1))));
            const py = Math.min(foto.h - 1, Math.max(0, Math.round((1 - v) * (foto.h - 1))));
            const o = (py * foto.w + px) * 4;
            r += foto.data[o]; gg += foto.data[o + 1]; b += foto.data[o + 2]; n++;
          }
          out[0] = r / n; out[1] = gg / n; out[2] = b / n;
        };
        const rgb = new Array(nv);
        const verde = new Uint8Array(nv);
        const alto = new Uint8Array(nv);
        const tmp = [0, 0, 0];
        for (let k = 0; k < nv; k++) {
          rgbFoto(X[k], Y[k], tmp);
          rgb[k] = [tmp[0], tmp[1], tmp[2]];
          const [r, gg, b] = tmp;
          verde[k] = foto?.data && gg - Math.max(r, b) > 7 && gg > 60 ? 1 : 0;
          alto[k] = H[k] >= 2.2 && !verde[k] ? 1 : 0;
        }
        const muro = new Float32Array(nv);
        for (let jj = 0; jj < nj; jj++) {
          for (let ii = 0; ii < ni; ii++) {
            const k = jj * ni + ii;
            let gmax = 0;
            let vicinoAlto = alto[k] === 1;
            for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
              const i2 = ii + di, j2 = jj + dj;
              if (i2 < 0 || j2 < 0 || i2 >= ni || j2 >= nj) continue;
              const k2 = j2 * ni + i2;
              gmax = Math.max(gmax, Math.abs(H[k] - H[k2]) / (p * (di && dj ? 1.414 : 1)));
              if (alto[k2]) vicinoAlto = true;
            }
            muro[k] = vicinoAlto ? smooth(1.9, 4.5, gmax) : 0;
          }
        }
        g.setAttribute("muro", new THREE.BufferAttribute(muro, 1));

        // --- colori per vertice (modello pulito)
        const colori = new Float32Array(nv * 3);
        const c = new THREE.Color();
        const cf = new THREE.Color();
        const cm = new THREE.Color(PALETTE.muro);
        for (let k = 0; k < nv; k++) {
          const [r, gg, b] = rgb[k];
          cf.setRGB(r / 255, gg / 255, b / 255, THREE.SRGBColorSpace);
          const lum = (0.299 * r + 0.587 * gg + 0.114 * b) / 255;
          const h = H[k];
          const ny0 = nrm.getY(k);
          if (h < 0.5) {
            if (verde[k]) c.set(PALETTE.erba).multiplyScalar(0.8 + 0.5 * Math.max(0, lum - 0.2));
            else {
              c.set(lum < 0.42 ? PALETTE.asfalto : PALETTE.cemento).lerp(cf, 0.3);
            }
          } else if (verde[k]) {
            c.set(PALETTE.albero).multiplyScalar(0.62 + 0.75 * lum + Math.min(0.2, h * 0.015));
          } else if (h < 2.2) {
            c.set(PALETTE.basso).lerp(cf, 0.35);
          } else if (ny0 > 0.985) {
            c.set(PALETTE.tettoPiano).lerp(cf, 0.4);
          } else {
            c.set(r > b + 12 ? PALETTE.tettoTerracotta : PALETTE.tettoArdesia).lerp(cf, 0.45);
          }
          if (muro[k] > 0) c.lerp(cm, muro[k]);
          colori[k * 3] = c.r; colori[k * 3 + 1] = c.g; colori[k * 3 + 2] = c.b;
        }
        g.setAttribute("color", new THREE.BufferAttribute(colori, 3));

        const matColori = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
        const matFoto = new THREE.MeshStandardMaterial({ map: texSat || null, color: texSat ? 0xffffff : 0xb9c3a8, roughness: 1, metalness: 0 });
        // foto: le pareti ripetono il colore dell'intonaco (altrimenti la foto "cola" sulle facciate)
        const muroCol = new THREE.Color(PALETTE.muro);
        matFoto.onBeforeCompile = (sh) => {
          sh.uniforms.uMuro = { value: muroCol };
          sh.vertexShader = sh.vertexShader
            .replace("#include <common>", "#include <common>\nattribute float muro;\nvarying float vMuro;")
            .replace("#include <begin_vertex>", "#include <begin_vertex>\nvMuro = muro;");
          sh.fragmentShader = sh.fragmentShader
            .replace("#include <common>", "#include <common>\nvarying float vMuro;\nuniform vec3 uMuro;")
            .replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, uMuro, vMuro);");
        };
        // ombreggiatura a facce piane: spigoli netti su tetti e pareti, falde pulite
        const gFlat = g.toNonIndexed();
        g.dispose();
        gFlat.computeVertexNormals();
        terreno = new THREE.Mesh(gFlat, matColori);
        terreno.castShadow = true;
        terreno.receiveShadow = true;
        scene.add(terreno);
        perStile.push({ mesh: terreno, foto: texSat ? matFoto : null, colori: matColori });

        // --- bordo "a plastico": una sezione di suolo attorno al modello
        const matSezione = new THREE.MeshStandardMaterial({ color: col(PALETTE.suoloSezione), roughness: 1, side: THREE.DoubleSide });
        const fondo = -2.5;
        const sp = [];
        const lato = (indici) => {
          for (let q = 0; q < indici.length - 1; q++) {
            const k0 = indici[q], k1 = indici[q + 1];
            sp.push(X[k0], H[k0], -Y[k0], X[k1], H[k1], -Y[k1], X[k1], fondo, -Y[k1]);
            sp.push(X[k0], H[k0], -Y[k0], X[k1], fondo, -Y[k1], X[k0], fondo, -Y[k0]);
          }
        };
        lato(Array.from({ length: ni }, (_, ii) => ii));
        lato(Array.from({ length: ni }, (_, ii) => (nj - 1) * ni + ii));
        lato(Array.from({ length: nj }, (_, jj) => jj * ni));
        lato(Array.from({ length: nj }, (_, jj) => jj * ni + ni - 1));
        const gs = new THREE.BufferGeometry();
        gs.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
        gs.computeVertexNormals();
        const sezione = new THREE.Mesh(gs, matSezione);
        sezione.receiveShadow = true;
        scene.add(sezione);
        const fondoMesh = new THREE.Mesh(new THREE.PlaneGeometry(crop.xmax - crop.xmin, crop.ymax - crop.ymin), matSezione);
        fondoMesh.rotation.x = -Math.PI / 2;
        fondoMesh.position.set(cc.x, fondo, -cc.y);
        scene.add(fondoMesh);
      } else {
        // senza rilievo: piano con la foto (o un verde neutro) e volumi delle sole aree
        const matColori = new THREE.MeshStandardMaterial({ color: col("#b6c3a3"), roughness: 1 });
        const matFoto = new THREE.MeshStandardMaterial({ map: texSat || null, color: texSat ? 0xffffff : 0xb9c3a8, roughness: 1 });
        const piano = new THREE.Mesh(new THREE.PlaneGeometry(Wm, Hm), matColori);
        piano.rotation.x = -Math.PI / 2;
        piano.position.set(cx0, 0, -cy0);
        piano.receiveShadow = true;
        scene.add(piano);
        perStile.push({ mesh: piano, foto: texSat ? matFoto : null, colori: matColori });
      }

      /* ------------------------ volumi delle aree (solo senza il rilievo) */

      const uvDi = (x, y) => [(x - bounds.xmin) / Wm, (y - bounds.ymin) / Hm];
      function prisma(area, hBase, hTop, tetto) {
        const poligono = area.poligono;
        const contorno = poligono.map((q) => new THREE.Vector2(q.x, q.y));
        const tri = THREE.ShapeUtils.triangulateShape(contorno, []);
        const pos = [];
        const uv = [];
        for (const tt of tri) {
          for (const k of tt) {
            const q = poligono[k];
            pos.push(q.x, hTop(q.x, q.y), -q.y);
            const [u, v] = uvDi(q.x, q.y);
            uv.push(u, v);
          }
        }
        const gTop = new THREE.BufferGeometry();
        gTop.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        gTop.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
        gTop.computeVertexNormals();
        const top = new THREE.Mesh(gTop, tetto.colori);
        top.castShadow = true;
        top.receiveShadow = true;
        perStile.push({ mesh: top, foto: tetto.foto, colori: tetto.colori });
        const pw = [];
        for (let i = 0; i < poligono.length; i++) {
          const a = poligono[i];
          const b = poligono[(i + 1) % poligono.length];
          const A0 = [a.x, hBase(a.x, a.y), -a.y], B0 = [b.x, hBase(b.x, b.y), -b.y];
          const A1 = [a.x, hTop(a.x, a.y), -a.y], B1 = [b.x, hTop(b.x, b.y), -b.y];
          pw.push(...A0, ...B0, ...B1, ...A0, ...B1, ...A1);
        }
        const gL = new THREE.BufferGeometry();
        gL.setAttribute("position", new THREE.Float32BufferAttribute(pw, 3));
        gL.computeVertexNormals();
        const lati = new THREE.Mesh(gL, matMuro);
        lati.castShadow = true;
        lati.receiveShadow = true;
        const gr = new THREE.Group();
        gr.add(top, lati);
        return gr;
      }
      if (!rilievo) {
        aree.forEach((area) => {
          const tetto = {
            colori: new THREE.MeshStandardMaterial({ color: col(area.tipo === "falda" ? PALETTE.tettoTerracotta : PALETTE.tettoPiano), roughness: 0.9 }),
            foto: texSat ? new THREE.MeshStandardMaterial({ map: texSat, roughness: 0.95 }) : null,
          };
          scene.add(prisma(area, () => 0, (x, y) => quota(area, x, y), tetto));
          for (const o of area.ostacoli || []) {
            scene.add(prisma({ poligono: o }, (x, y) => quota(area, x, y), (x, y) => quota(area, x, y) + 1.0, { colori: matOstacolo, foto: null }));
          }
        });
      }

      /* -------------------------------- aree e ostacoli evidenziati a colori */

      const gruppoAree = new THREE.Group();
      scene.add(gruppoAree);
      const matCache = {};
      const matColore = (hex, opacita) => {
        const key = hex + opacita;
        if (!matCache[key]) {
          matCache[key] = new THREE.MeshBasicMaterial({
            color: col(hex), transparent: true, opacity: opacita, side: THREE.DoubleSide,
            depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
          });
        }
        return matCache[key];
      };
      function riempi(poligono, qz, hex, opacita) {
        const tri = THREE.ShapeUtils.triangulateShape(poligono.map((q) => new THREE.Vector2(q.x, q.y)), []);
        const pos = [];
        for (const tt of tri) for (const k of tt) pos.push(poligono[k].x, qz(poligono[k].x, poligono[k].y), -poligono[k].y);
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        const m = new THREE.Mesh(g, matColore(hex, opacita));
        m.renderOrder = 2;
        return m;
      }
      function contornoNastro(poligono, qz, hex, larg) {
        const pos = [];
        for (let i = 0; i < poligono.length; i++) {
          const a = poligono[i], b = poligono[(i + 1) % poligono.length];
          const dx = b.x - a.x, dy = b.y - a.y;
          const l = Math.hypot(dx, dy) || 1;
          const nx = (-dy / l) * larg / 2, ny = (dx / l) * larg / 2;
          const P = [
            [a.x - nx, a.y - ny], [a.x + nx, a.y + ny], [b.x + nx, b.y + ny], [b.x - nx, b.y - ny],
          ].map(([x, y]) => [x, qz(x, y), -y]);
          pos.push(...P[0], ...P[1], ...P[2], ...P[0], ...P[2], ...P[3]);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        const m = new THREE.Mesh(g, matColore(hex, 1));
        m.renderOrder = 3;
        return m;
      }
      aree.forEach((area) => {
        const qz = (x, y) => quota(area, x, y) + 0.05;
        const hex = area.colore || "#f59e0b";
        gruppoAree.add(riempi(area.poligono, qz, hex, 0.34));
        gruppoAree.add(contornoNastro(area.poligono, (x, y) => quota(area, x, y) + 0.07, hex, 0.22));
        for (const o of area.ostacoli || []) {
          gruppoAree.add(riempi(o, (x, y) => quota(area, x, y) + 0.09, "#ef4444", 0.55));
          gruppoAree.add(contornoNastro(o, (x, y) => quota(area, x, y) + 0.1, "#b91c1c", 0.12));
        }
      });

      /* ----------------------------------------------------------- moduli */

      const gruppi = { true: [], false: [] };
      for (const p of pannelli) gruppi[p.portrait ? "true" : "false"].push(p);
      const dummy = new THREE.Object3D();
      dummy.rotation.order = "YXZ";
      const envRiflessi = ambienteRiflessi(THREE, renderer);
      const dimM = { ...MODULO, ...(scena.modulo || {}) };
      const FR = 0.035; // larghezza visibile della cornice (m)
      const matCornice = new THREE.MeshStandardMaterial({ color: 0xc4cad3, metalness: 0.85, roughness: 0.32, envMap: envRiflessi, envMapIntensity: 0.9 });
      const matStruttura = new THREE.MeshStandardMaterial({ color: 0x9ea6b1, metalness: 0.8, roughness: 0.45 });
      const matZavorra = new THREE.MeshStandardMaterial({ color: 0x9a9a96, roughness: 0.95, metalness: 0 });
      const matScatola = new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.7 });
      const mTmp = new THREE.Matrix4();
      const mLoc = new THREE.Matrix4();
      const mOut = new THREE.Matrix4();
      const locale = (x, y, z) => mLoc.makeTranslation(x, y, z);

      for (const portrait of [true, false]) {
        const lista = gruppi[portrait ? "true" : "false"];
        if (!lista.length) continue;
        const w = portrait ? dimM.w : dimM.l; // lungo la fila (x locale)
        const s = portrait ? dimM.l : dimM.w; // lungo la pendenza (z locale)

        // cornice in alluminio (tutto il modulo, spessore reale)
        const cornice = new THREE.InstancedMesh(new THREE.BoxGeometry(w, dimM.t, s), matCornice, lista.length);
        // campo fotovoltaico: vetro con celle, leggermente in rilievo rispetto alla cornice
        const geoCelle = new THREE.PlaneGeometry(w - 2 * FR, s - 2 * FR);
        geoCelle.rotateX(-Math.PI / 2);
        const matCelle = new THREE.MeshPhysicalMaterial({
          map: texturaModulo(THREE, portrait),
          metalness: 0.15,
          roughness: 0.32,
          clearcoat: 0.6,
          clearcoatRoughness: 0.1,
          envMap: envRiflessi,
          envMapIntensity: 0.32,
        });
        const celle = new THREE.InstancedMesh(geoCelle, matCelle, lista.length);
        // scatola di giunzione sul retro
        const scatola = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 0.035, 0.1), matScatola, lista.length);
        // guide di montaggio (2 per modulo, lungo la pendenza)
        const guide = new THREE.InstancedMesh(new THREE.BoxGeometry(0.04, 0.035, s * 0.96), matStruttura, lista.length * 2);
        // piedini/zavorre per i moduli inclinati su tetto piano
        const nPiano = lista.filter((p) => (aree[p.areaIdx] || aree[0]).tipo !== "falda").length;
        const zavorre = nPiano ? new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), matZavorra, nPiano) : null;
        // fiancate triangolari della struttura (profilo in z/y, estrusa lungo x)
        let gambe = null;
        if (nPiano) {
          const tri = new THREE.Shape();
          tri.moveTo(0.5, 0); tri.lineTo(-0.5, 0); tri.lineTo(-0.5, 1); tri.closePath();
          const gTri = new THREE.ExtrudeGeometry(tri, { depth: 1, bevelEnabled: false });
          gTri.translate(0, 0, -0.5);
          gTri.rotateY(Math.PI / 2); // estrusione lungo x, profilo nel piano z/y
          gambe = new THREE.InstancedMesh(gTri, matStruttura, nPiano * 2);
        }

        let iP = 0;
        lista.forEach((p, i) => {
          const area = aree[p.areaIdx] || aree[0];
          const beta = p.tilt * DEG;
          const base = quota(area, p.cx, p.cy);
          const falda = area.tipo === "falda";
          // piano: file inclinate sollevate da terra (zavorre); falda: sul manto
          const rialzo = falda ? 0.14 : 0.15 + (s / 2) * Math.sin(beta);
          dummy.position.set(p.cx, base + rialzo, -p.cy);
          dummy.rotation.set(beta, Math.PI - p.az * DEG, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          const M = dummy.matrix;
          cornice.setMatrixAt(i, M);
          celle.setMatrixAt(i, mTmp.copy(M).multiply(locale(0, dimM.t / 2 + 0.002, 0)));
          scatola.setMatrixAt(i, mTmp.copy(M).multiply(locale(0, -dimM.t / 2 - 0.02, -s * 0.12)));
          guide.setMatrixAt(i * 2, mTmp.copy(M).multiply(locale(-w * 0.27, -dimM.t / 2 - 0.02, 0)));
          guide.setMatrixAt(i * 2 + 1, mTmp.copy(M).multiply(locale(w * 0.27, -dimM.t / 2 - 0.02, 0)));
          if (!falda && zavorre && gambe) {
            const th = Math.sin(beta);
            const run = s * Math.cos(beta); // lunghezza in orizzontale
            const hAlto = Math.max(0.12, 0.15 + s * th - 0.04);
            const ang = Math.PI - p.az * DEG;
            const sinA = Math.sin(ang), cosA = Math.cos(ang);
            // z locale (+ = bordo basso) -> mondo; x locale -> mondo
            const aMondo = (lx, lz) => [p.cx + lx * cosA + lz * sinA, -p.cy - lx * sinA + lz * cosA];
            // zavorra in cemento sotto il bordo basso
            const [zx, zz] = aMondo(0, (run / 2) * 0.98 - 0.12);
            dummy.position.set(zx, base + 0.05, zz);
            dummy.rotation.set(0, ang, 0);
            dummy.scale.set(w * 0.92, 0.1, 0.26);
            dummy.updateMatrix();
            zavorre.setMatrixAt(iP, dummy.matrix);
            // due fiancate triangolari
            for (let k = 0; k < 2; k++) {
              const [gx, gz] = aMondo((k === 0 ? -1 : 1) * w * 0.27, 0);
              dummy.position.set(gx, base, gz);
              dummy.rotation.set(0, ang, 0);
              dummy.scale.set(0.03, hAlto, run);
              dummy.updateMatrix();
              gambe.setMatrixAt(iP * 2 + k, dummy.matrix);
            }
            iP++;
          }
        });
        for (const m of [cornice, celle, scatola, guide, zavorre, gambe]) {
          if (!m) continue;
          m.instanceMatrix.needsUpdate = true;
          m.castShadow = m !== celle;
          m.receiveShadow = true;
          scene.add(m);
        }
      }

      /* -------------------------------------------------- camera + controlli */

      // La vista è centrata sul tetto che ospita i moduli. Con il rilievo si prende tutta la
      // copertura continua sotto i moduli (senza salti di quota: così restano fuori gli edifici
      // attaccati più bassi o più alti e gli alberi); senza rilievo, il campo fotovoltaico.
      let pxmin = Infinity, pxmax = -Infinity, pymin = Infinity, pymax = -Infinity;
      const quoteModuli = [];
      for (const p of pannelli) {
        pxmin = Math.min(pxmin, p.cx); pxmax = Math.max(pxmax, p.cx);
        pymin = Math.min(pymin, p.cy); pymax = Math.max(pymax, p.cy);
        const area = aree[p.areaIdx] || aree[0];
        if (area) quoteModuli.push(quota(area, p.cx, p.cy));
      }
      const conModuli = pannelli.length > 0;
      const campo = conModuli ? { x: (pxmin + pxmax) / 2, y: (pymin + pymax) / 2 } : ctr;
      quoteModuli.sort((a, b) => a - b);
      const quotaVista = quoteModuli.length ? quoteModuli[Math.floor(quoteModuli.length / 2)] : altezzaBase;

      let tetto = null; // ingombro della copertura sotto i moduli
      if (rilievo && conModuli) {
        const { nx, ny, passoM: p, estensioneM: E, quote: Q } = rilievo;
        const visti = new Uint8Array(nx * ny);
        const coda = [];
        for (const q of pannelli) {
          const i = Math.round((q.cx + E) / p), j = Math.round((E - q.cy) / p);
          if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
          const k = j * nx + i;
          if (!visti[k] && Q[k] > 2) { visti[k] = 1; coda.push(k); }
        }
        const limite = Math.max(70, Math.hypot(pxmax - pxmin, pymax - pymin)); // non oltre ±70 m dal campo
        let n = 0, x0 = pxmin, x1 = pxmax, y0 = pymin, y1 = pymax;
        while (coda.length) {
          const c = coda.pop();
          const i = c % nx, j = (c - i) / nx;
          const x = -E + i * p, y = E - j * p;
          n++;
          x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
          for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const ii = i + di, jj = j + dj;
            if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
            const k = jj * nx + ii;
            if (visti[k] || Q[k] <= 2 || Math.abs(Q[k] - Q[c]) > 0.8) continue;
            if (Math.abs(-E + ii * p - campo.x) > limite || Math.abs(E - jj * p - campo.y) > limite) continue;
            visti[k] = 1;
            coda.push(k);
          }
        }
        if (n >= 30) tetto = { x0, x1, y0, y1 };
      }
      const centroVista = tetto ? { x: (tetto.x0 + tetto.x1) / 2, y: (tetto.y0 + tetto.y1) / 2 } : campo;
      const raggioVista = Math.max(10, tetto
        ? Math.hypot(tetto.x1 - tetto.x0, tetto.y1 - tetto.y0) / 2
        : conModuli ? (Math.hypot(pxmax - pxmin, pymax - pymin) / 2 + 2) * 1.4 : raggio);
      const dist = Math.max(28, raggioVista * 3.15);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = false;
      controls.enablePan = false; // il tetto resta al centro: si ruota e si ingrandisce soltanto
      controls.zoomToCursor = false;
      controls.maxPolarAngle = Math.PI / 2 - 0.08;
      controls.minDistance = Math.max(12, raggioVista * 0.7);
      controls.maxDistance = Math.max(dist * 2, Rscena * 2.5);
      const bersaglio = [centroVista.x, quotaVista, -centroVista.y];
      controls.target.set(...bersaglio);

      const da = (dx, dy, dz) => [bersaglio[0] + dx * dist, bersaglio[1] + dy * dist, bersaglio[2] + dz * dist];
      const viste = {
        alto: () => ({ pos: [bersaglio[0], bersaglio[1] + dist * 1.25, bersaglio[2] + 0.001], up: [0, 0, -1] }),
        sud_est: () => ({ pos: da(0.55, 0.62, 0.8), up: [0, 1, 0] }),
        sud_ovest: () => ({ pos: da(-0.55, 0.62, 0.8), up: [0, 1, 0] }),
        nord_est: () => ({ pos: da(0.55, 0.62, -0.8), up: [0, 1, 0] }),
      };

      const render = () => renderer.render(scene, camera);
      controls.addEventListener("change", render);

      function setVista(nome) {
        const v = (viste[nome] || viste.sud_est)();
        camera.up.set(...v.up);
        camera.position.set(...v.pos);
        controls.target.set(...bersaglio);
        controls.update();
        render();
      }
      function setStile(nome) {
        impostaStile(nome === "foto" ? "foto" : "colori");
        render();
      }
      function setAree(v) {
        gruppoAree.visible = Boolean(v);
        render();
      }

      function ridimensiona() {
        const r = container.getBoundingClientRect();
        const w = Math.max(200, r.width);
        const h = Math.max(150, r.height || w / 1.6);
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        render();
      }
      const ro = new ResizeObserver(ridimensiona);
      ro.observe(container);
      impostaStile(propsRef.current.stile === "foto" ? "foto" : "colori");
      gruppoAree.visible = Boolean(propsRef.current.mostraAree);
      ridimensiona();
      setVista("sud_est");

      // nome = "alto" | "sud_est" | ... porta la camera su una vista standard;
      // senza nome (o "corrente") si cattura la vista così com'è: zoom e angolazione dell'utente
      function cattura(nome, larghezza, altezza) {
        if (nome && nome !== "corrente") setVista(nome);
        const wPrima = renderer.domElement.width;
        const hPrima = renderer.domElement.height;
        const pr = renderer.getPixelRatio();
        renderer.setPixelRatio(1);
        renderer.setSize(larghezza, altezza, false);
        camera.aspect = larghezza / altezza;
        camera.updateProjectionMatrix();
        render();
        const url = renderer.domElement.toDataURL("image/jpeg", 0.9);
        renderer.setPixelRatio(pr);
        renderer.setSize(wPrima / pr, hPrima / pr, false);
        ridimensiona();
        return url;
      }

      stateRef.current = { setVista, cattura, setStile, setAree };

      pulizia = () => {
        ro.disconnect();
        controls.dispose();
        scene.traverse((o) => {
          if (o.geometry) o.geometry.dispose();
          if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.map?.dispose?.(); m.dispose(); });
        });
        for (const e of perStile) { e.foto?.dispose?.(); e.colori?.dispose?.(); }
        cielo.dispose();
        texSat?.dispose();
        renderer.dispose();
        renderer.domElement.remove();
        stateRef.current = null;
      };
    })();

    return () => {
      annullato = true;
      pulizia();
    };
  }, [scena]);

  return <div ref={containerRef} className={className} style={{ width: "100%", aspectRatio: "8 / 5", background: "#d6e6f5", borderRadius: 8, overflow: "hidden" }} />;
});

export default RoofScene3D;
