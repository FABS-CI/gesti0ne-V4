import { useCallback, useLayoutEffect, useRef } from "react";

import logoOriginal from "@/assets/logo-editions-fabs-ci.jpg";

/*
 * Animation du logo Éditions FABS-CI.
 * Chaque carré et chaque mot est une fenêtre (clip-path) sur l'image originale :
 * rien n'est redessiné. À la fin, l'image entière remplace les fenêtres.
 */

const W = 2268;
const H = 1512;

type Zone = {
  r: [number, number, number, number]; // x0, y0, x1, y1 en pixels de l'image
  p?: [number, number][]; // contour quand deux carrés se touchent par un coin
  depart?: string;
  texte?: boolean;
  delai: number;
};

const ZONES: Zone[] = [
  { r: [0, 294, 485, 781], depart: "translate(-7%, 0)", delai: 500 },
  { r: [487, 294, 983, 781], p: [[487, 294], [952, 294], [983, 325], [983, 781], [487, 781]], depart: "translate(0, -7%)", delai: 800 },
  { r: [500, 786, 994, 1273], p: [[500, 786], [994, 786], [994, 1246], [967, 1273], [500, 1273]], depart: "translate(0, 7%)", delai: 1100 },
  { r: [965, 89, 1234, 336], p: [[965, 89], [1234, 89], [1234, 336], [994, 336], [965, 307]], depart: "translate(4%, -6%)", delai: 1450 },
  { r: [965, 1244, 1234, 1490], p: [[996, 1244], [1234, 1244], [1234, 1490], [965, 1490], [965, 1275]], depart: "translate(4%, 6%)", delai: 1700 },
  { r: [1050, 538, 2232, 722], texte: true, delai: 2300 },
  { r: [1058, 801, 2236, 1026], texte: true, delai: 2800 },
];

const pc = (v: number, t: number) => `${((v / t) * 100).toFixed(3)}%`;
const inset = ([x0, y0, x1, y1]: Zone["r"], droite?: string) =>
  `inset(${pc(y0, H)} ${droite ?? pc(W - x1, W)} ${pc(H - y1, H)} ${pc(x0, W)})`;
const poly = (pts: [number, number][]) =>
  `polygon(${pts.map(([x, y]) => `${pc(x, W)} ${pc(y, H)}`).join(", ")})`;

const DOUX = "cubic-bezier(.16, 1, .3, 1)";
const REVELE = "cubic-bezier(.65, 0, .35, 1)";
export const DUREE_LOGO_ANIMATION = 6600;

type Props = {
  className?: string;
  signature?: boolean;
  boutonRejouer?: boolean;
  onFin?: () => void;
};

export function LogoAnimation({ className, signature = true, boutonRejouer = false, onFin }: Props) {
  const logoRef = useRef<HTMLDivElement>(null);
  const completRef = useRef<HTMLImageElement>(null);
  const couchesRef = useRef<HTMLDivElement>(null);
  const refletRef = useRef<HTMLDivElement>(null);
  const signatureRef = useRef<HTMLParagraphElement>(null);
  const boutonRef = useRef<HTMLButtonElement>(null);
  const onFinRef = useRef(onFin);
  onFinRef.current = onFin;
  const nettoyer = useRef<() => void>(() => {});

  const jouer = useCallback(() => {
    nettoyer.current();
    const logo = logoRef.current, complet = completRef.current, couches = couchesRef.current;
    if (!logo || !complet || !couches) return;
    const anims: Animation[] = [];
    const minuteries: number[] = [];
    const anime = (el: Element | null, kf: Keyframe[], opts: KeyframeAnimationOptions) => {
      if (el) anims.push(el.animate(kf, { fill: "both", ...opts }));
    };
    const plusTard = (fn: () => void, ms: number) => minuteries.push(window.setTimeout(fn, ms));
    nettoyer.current = () => {
      anims.forEach((a) => a.cancel());
      minuteries.forEach(clearTimeout);
    };

    boutonRef.current?.classList.remove("fla-visible");
    const fin = () => {
      complet.style.opacity = "1";
      couches.style.visibility = "hidden";
    };

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      fin();
      anime(signatureRef.current, [{ opacity: 0 }, { opacity: 1 }], { duration: 400 });
      boutonRef.current?.classList.add("fla-visible");
      plusTard(() => onFinRef.current?.(), 400);
      return;
    }

    complet.style.opacity = "0";
    couches.style.visibility = "visible";

    anime(logo, [{ transform: "scale(.975)" }, { transform: "none" }], { duration: 3900, delay: 300, easing: DOUX, fill: "backwards" });
    [...couches.children].forEach((couche, i) => {
      const z = ZONES[i];
      if (!z.texte) {
        anime(couche, [
          { opacity: 0, transform: `${z.depart} scale(.96)`, filter: "blur(6px)" },
          { opacity: 1, transform: "none", filter: "blur(0px)" },
        ], { duration: 1000, delay: z.delai, easing: DOUX });
      } else {
        anime(couche, [
          { clipPath: inset(z.r, pc(W - z.r[0], W)), opacity: 0, transform: "translateX(-1.2%)" },
          { opacity: 1, offset: 0.25 },
          { clipPath: inset(z.r), opacity: 1, transform: "none" },
        ], { duration: 1100, delay: z.delai, easing: REVELE });
      }
    });
    plusTard(fin, 4200);
    anime(refletRef.current, [
      { opacity: 0, backgroundPosition: "130% 0" },
      { opacity: 0.55, offset: 0.2 },
      { opacity: 0.55, offset: 0.8 },
      { opacity: 0, backgroundPosition: "-30% 0" },
    ], { duration: 1300, delay: 4300, easing: "cubic-bezier(.4, 0, .6, 1)" });
    anime(signatureRef.current, [
      { opacity: 0, transform: "translateY(8px)", letterSpacing: ".06em" },
      { opacity: 1, transform: "none", letterSpacing: ".015em" },
    ], { duration: 1400, delay: 5000, easing: DOUX });
    plusTard(() => {
      boutonRef.current?.classList.add("fla-visible");
      onFinRef.current?.();
    }, DUREE_LOGO_ANIMATION);
  }, []);

  useLayoutEffect(() => {
    const img = new Image();
    let annule = false;
    img.onload = img.onerror = () => { if (!annule) requestAnimationFrame(jouer); };
    img.src = logoOriginal;
    return () => { annule = true; nettoyer.current(); };
  }, [jouer]);

  return (
    <div className={`fla ${className ?? ""}`}>
      <style>{STYLES}</style>
      <div ref={logoRef} className="fla-logo" role="img" aria-label="Logo Éditions FABS-CI">
        <img ref={completRef} className="fla-complet" src={logoOriginal} alt="" draggable={false} />
        <div ref={couchesRef} aria-hidden="true">
          {ZONES.map((z, i) => {
            const [x0, y0, x1, y1] = z.r;
            return (
              <div
                key={i}
                className="fla-couche"
                style={{
                  clipPath: z.p ? poly(z.p) : inset(z.r),
                  transformOrigin: `${pc((x0 + x1) / 2, W)} ${pc((y0 + y1) / 2, H)}`,
                }}
              >
                <img src={logoOriginal} alt="" draggable={false} />
              </div>
            );
          })}
        </div>
        <div ref={refletRef} className="fla-reflet" aria-hidden="true" />
      </div>
      {signature && (
        <p ref={signatureRef} className="fla-signature">
          L’excellence au service de l’éducation
        </p>
      )}
      {boutonRejouer && (
        <button ref={boutonRef} type="button" className="fla-rejouer" onClick={jouer}>
          REJOUER L’ANIMATION
        </button>
      )}
    </div>
  );
}

const STYLES = `
.fla { container-type: inline-size; display: flex; flex-direction: column; align-items: center; gap: clamp(8px, 2vh, 20px); }
.fla-logo { position: relative; width: 100%; aspect-ratio: 2268 / 1512; mix-blend-mode: multiply; }
.dark .fla-logo { mix-blend-mode: normal; background: #fff; border-radius: 16px; }
.fla-plaque .fla-logo { mix-blend-mode: normal; background: #fff; border-radius: 12px; box-shadow: 0 0 0 1px rgba(0,0,0,.06); }
.fla-logo img { position: absolute; inset: 0; width: 100%; height: 100%; display: block; user-select: none; -webkit-user-drag: none; }
.fla-couche { position: absolute; inset: 0; opacity: 0; will-change: transform, opacity, clip-path; }
.fla-complet { opacity: 0; }
.fla-reflet {
  position: absolute; inset: 0; pointer-events: none; opacity: 0; mix-blend-mode: soft-light;
  background: linear-gradient(105deg, transparent 0%, transparent 38%, rgba(255,255,255,.95) 50%, transparent 62%, transparent 100%);
  background-size: 250% 100%; background-position: 130% 0;
}
.fla-signature {
  display: flex; align-items: center; gap: 12px; margin: 0; opacity: 0;
  color: #414141; font-family: "Libre Baskerville", Baskerville, Georgia, "Times New Roman", serif;
  font-style: italic; font-weight: 400; font-size: clamp(12px, 4.4cqi, 22px); letter-spacing: .015em; text-align: center;
}
.dark .fla-signature { color: #d4d4d4; }
.fla-signature::before, .fla-signature::after { content: ""; width: clamp(10px, 3cqi, 40px); height: 1px; background: #cfcfcf; }
.fla-rejouer {
  font: 500 11px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; letter-spacing: .14em;
  color: #6e6e73; background: transparent; border: 1px solid #dcdcdc; border-radius: 980px;
  padding: 10px 18px; cursor: pointer; opacity: 0; pointer-events: none;
  transition: color .24s ease, border-color .24s ease, opacity .4s ease;
}
.fla-rejouer.fla-visible { opacity: 1; pointer-events: auto; }
.fla-rejouer:hover, .fla-rejouer:focus-visible { color: #1d1d1f; border-color: #9a9a9a; outline: none; }
`;
