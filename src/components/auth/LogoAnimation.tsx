import { useCallback, useEffect, useRef } from "react";

/*
 * Animation du logo Éditions FABS-CI.
 * Chaque carré et chaque mot est une fenêtre (clip-path) sur l'image du logo :
 * rien n'est redessiné. À la fin, l'image entière remplace les fenêtres.
 * Les zones de chaque fichier logo sont mesurées sur ses pixels (voir logo-sources.ts).
 */

type Rect = [number, number, number, number]; // x0, y0, x1, y1 en pixels de l'image

export type LogoSource = {
  src: string;
  W: number;
  H: number;
  /** Fond blanc dans l'image (JPG) : fondu « multiply » en clair, plaque blanche en sombre. */
  opaque?: boolean;
  /** Carrés dans l'ordre gris, bleu, orange, rouge, noir ; p = contour quand deux carrés se touchent. */
  carres: { r: Rect; p?: [number, number][] }[];
  /** Rangées « EDITIONS » puis « FABS-CI ». */
  textes: [Rect, Rect];
};

const DEPARTS = ["translate(-7%, 0)", "translate(0, -7%)", "translate(0, 7%)", "translate(4%, -6%)", "translate(4%, 6%)"];
const DELAIS_CARRES = [500, 800, 1100, 1450, 1700];
const DELAIS_TEXTES = [2300, 2800];
const SLOGAN = "L’excellence au service de l’éducation";
const DOUX = "cubic-bezier(.16, 1, .3, 1)";
const REVELE = "cubic-bezier(.65, 0, .35, 1)";
const TOUR = "cubic-bezier(.45, 0, .55, 1)"; // départ et arrivée en douceur, vitesse régulière au milieu

type Props = {
  logo: LogoSource;
  alt?: string;
  className?: string;
  /** Signature « L'excellence au service de l'éducation » sous le logo. */
  signature?: boolean;
  boutonRejouer?: boolean;
  /** Version courte (≈ 2,5 s) pour les petits logos : en-tête, pied de page, menu. */
  rapide?: boolean;
  /** Rejoue sans fin : construction, deux tours, pause, fondu, puis de nouveau (par défaut). */
  boucle?: boolean;
  /** Temps pendant lequel le logo complet reste affiché entre deux tours (ms). */
  pause?: number;
  onFin?: () => void;
};

export function LogoAnimation({
  logo,
  alt = "Logo Éditions FABS-CI",
  className,
  signature = false,
  boutonRejouer = false,
  rapide = false,
  boucle = true,
  pause = 3000,
  onFin,
}: Props) {
  const { src, W, H } = logo;
  const pc = (v: number, t: number) => `${((v / t) * 100).toFixed(3)}%`;
  const inset = ([x0, y0, x1, y1]: Rect, droite?: string) =>
    `inset(${pc(y0, H)} ${droite ?? pc(W - x1, W)} ${pc(H - y1, H)} ${pc(x0, W)})`;
  const poly = (pts: [number, number][]) =>
    `polygon(${pts.map(([x, y]) => `${pc(x, W)} ${pc(y, H)}`).join(", ")})`;
  const zones = [
    ...logo.carres.map((c, i) => ({ r: c.r, clip: c.p ? poly(c.p) : inset(c.r), texte: false, i })),
    ...logo.textes.map((r, i) => ({ r, clip: inset(r), texte: true, i })),
  ];

  const racineRef = useRef<HTMLDivElement>(null);
  const logoRef = useRef<HTMLDivElement>(null);
  const completRef = useRef<HTMLImageElement>(null);
  const couchesRef = useRef<HTMLDivElement>(null);
  const refletRef = useRef<HTMLDivElement>(null);
  const signatureRef = useRef<HTMLParagraphElement>(null);
  const boutonRef = useRef<HTMLButtonElement>(null);
  const onFinRef = useRef(onFin);
  onFinRef.current = onFin;
  const nettoyer = useRef<() => void>(() => {});
  const jouerRef = useRef<() => void>(() => {});

  const jouer = useCallback(() => {
    nettoyer.current();
    const el = logoRef.current, complet = completRef.current, couches = couchesRef.current;
    if (!el || !complet || !couches) return;
    const k = (rapide ? 0.55 : 1) * 1.6; // échelle de temps : construction ralentie (×1,6)
    const anims: Animation[] = [];
    const minuteries: number[] = [];
    const anime = (cible: Element | null, kf: Keyframe[], opts: KeyframeAnimationOptions) => {
      if (cible) anims.push(cible.animate(kf, { fill: "both", ...opts }));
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
    const finTotale = (signature ? 6600 : 4300) * k;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      fin();
      anime(signatureRef.current, [{ opacity: 0 }, { opacity: 1 }], { duration: 400 });
      boutonRef.current?.classList.add("fla-visible");
      plusTard(() => onFinRef.current?.(), 400);
      return;
    }

    complet.style.opacity = "0";
    couches.style.visibility = "visible";
    anime(el, [{ transform: "scale(.975)" }, { transform: "none" }], { duration: 3900 * k, delay: 300 * k, easing: DOUX, fill: "backwards" });
    [...couches.children].forEach((couche, n) => {
      const z = zones[n];
      if (!z.texte) {
        anime(couche, [
          { opacity: 0, transform: `${DEPARTS[z.i]} scale(.96)`, filter: `blur(${rapide ? 2 : 6}px)` },
          { opacity: 1, transform: "none", filter: "blur(0px)" },
        ], { duration: 1000 * k, delay: DELAIS_CARRES[z.i] * k, easing: DOUX });
      } else {
        anime(couche, [
          { clipPath: inset(z.r, pc(W - z.r[0], W)), opacity: 0, transform: "translateX(-1.2%)" },
          { opacity: 1, offset: 0.25 },
          { clipPath: z.clip, opacity: 1, transform: "none" },
        ], { duration: 1100 * k, delay: DELAIS_TEXTES[z.i] * k, easing: REVELE });
      }
    });
    plusTard(fin, 4200 * k);
    anime(refletRef.current, [
      { opacity: 0, backgroundPosition: "130% 0" },
      { opacity: 0.55, offset: 0.2 },
      { opacity: 0.55, offset: 0.8 },
      { opacity: 0, backgroundPosition: "-30% 0" },
    ], { duration: 1300 * k, delay: 4300 * k, easing: "cubic-bezier(.4, 0, .6, 1)" });
    // Slogan tapé au clavier : les lettres apparaissent une à une, suivies d'un curseur.
    const sig = signatureRef.current;
    if (sig) {
      const debut = 5000 * k + 200, pas = 60;
      const lettres = [...sig.querySelectorAll<HTMLElement>(".fla-lettre")];
      const curseur = sig.querySelector<HTMLElement>(".fla-curseur");
      anime(sig, [{ opacity: 0 }, { opacity: 1 }], { duration: 250, delay: debut - 200, easing: "ease-out" });
      lettres.forEach((l, i) => anime(l, [{ opacity: 0 }, { opacity: 1 }], { duration: 1, delay: debut + i * pas }));
      if (curseur && lettres.length) {
        const n = lettres.length, frappe = n * pas, base = lettres[0].offsetLeft;
        anime(curseur, lettres.map((l, i) => ({
          transform: `translateX(${l.offsetLeft + l.offsetWidth - base}px)`, offset: i / n, easing: "step-end",
        })).concat({ transform: `translateX(${lettres[n - 1].offsetLeft + lettres[n - 1].offsetWidth - base}px)`, offset: 1, easing: "linear" }),
        { duration: frappe, delay: debut });
        anime(curseur, [{ opacity: 1 }, { opacity: 1 }], { duration: frappe, delay: debut, fill: "forwards" });
        anime(curseur, [{ opacity: 1, offset: 0 }, { opacity: 1, offset: 0.5 }, { opacity: 0, offset: 0.51 }, { opacity: 0, offset: 1 }],
          { duration: 1000, iterations: 3, delay: debut + frappe, fill: "forwards" });
      }
    }
    // Logo complet : un tour sur lui-même vers la gauche, puis un tour vers la droite.
    // Tours lents : 2,4 s chacun (1,9 s pour les petits logos), pause de 0,5 s entre les deux.
    const tour = rapide ? 1900 : 2400, entre = 500, debutTours = 4500 * k, finTours = Math.max(finTotale, debutTours + 2 * tour + entre);
    const PERSP = "perspective(1200px) ";
    anime(el, [{ transform: PERSP + "rotateY(0deg)" }, { transform: PERSP + "rotateY(-360deg)" }],
      { duration: tour, delay: debutTours, easing: TOUR, fill: "none" });
    anime(el, [{ transform: PERSP + "rotateY(0deg)" }, { transform: PERSP + "rotateY(360deg)" }],
      { duration: tour, delay: debutTours + tour + entre, easing: TOUR, fill: "none" });
    plusTard(() => {
      boutonRef.current?.classList.add("fla-visible");
      onFinRef.current?.();
    }, finTours);
    if (boucle) {
      // Tour suivant : le logo complet reste affiché, s'efface en douceur, puis se reconstruit.
      plusTard(() => {
        anime(complet, [{ opacity: 1 }, { opacity: 0 }], { duration: 600, easing: "ease-in" });
        anime(signatureRef.current, [{ opacity: 1 }, { opacity: 0 }], { duration: 600, easing: "ease-in" });
      }, finTours + pause);
      plusTard(() => jouerRef.current(), finTours + pause + 700);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rapide, signature, src, boucle, pause]);
  jouerRef.current = jouer;

  // Joue quand le logo entre à l'écran (image chargée), et rejoue à chaque retour à l'écran.
  useEffect(() => {
    const racine = racineRef.current;
    if (!racine) return;
    let annule = false;
    let enVue = false;
    let pret: Promise<void> | undefined;
    const demarrer = () => {
      pret ??= new Promise((ok) => {
        const img = new Image();
        img.onload = img.onerror = () => ok();
        img.src = src;
      });
      void pret.then(() => { if (!annule) requestAnimationFrame(jouer); });
    };
    let obs: IntersectionObserver | undefined;
    if ("IntersectionObserver" in window) {
      obs = new IntersectionObserver((e) => {
        const visible = e.some((x) => x.isIntersecting);
        if (visible && !enVue) demarrer();
        if (!visible && enVue) {
          // Hors de l'écran : on arrête la boucle et on laisse le logo entier affiché.
          nettoyer.current();
          if (completRef.current) completRef.current.style.opacity = "1";
          if (couchesRef.current) couchesRef.current.style.visibility = "hidden";
        }
        enVue = visible;
      }, { threshold: 0.4 });
      obs.observe(racine);
    } else demarrer();
    return () => { annule = true; obs?.disconnect(); nettoyer.current(); };
  }, [jouer, src]);

  return (
    <div ref={racineRef} className={`fla${logo.opaque ? " fla-opaque" : ""} ${className ?? ""}`}>
      <style>{STYLES}</style>
      <div ref={logoRef} className="fla-logo" role="img" aria-label={alt} style={{ aspectRatio: `${W} / ${H}` }}>
        <img ref={completRef} className="fla-complet" src={src} alt="" draggable={false} />
        <div ref={couchesRef} aria-hidden="true">
          {zones.map((z, n) => {
            const [x0, y0, x1, y1] = z.r;
            return (
              <div
                key={n}
                className="fla-couche"
                style={{ clipPath: z.clip, transformOrigin: `${pc((x0 + x1) / 2, W)} ${pc((y0 + y1) / 2, H)}` }}
              >
                <img src={src} alt="" draggable={false} />
              </div>
            );
          })}
        </div>
        <div ref={refletRef} className="fla-reflet" aria-hidden="true" />
      </div>
      {signature && (
        <p ref={signatureRef} className="fla-signature">
          <span className="fla-sr">{SLOGAN}</span>
          <span className="fla-texte" aria-hidden="true">
            {[...SLOGAN].map((c, i) => (
              <span key={i} className="fla-lettre">{c}</span>
            ))}
            <span className="fla-curseur" />
          </span>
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
.fla-logo { position: relative; width: 100%; }
.fla-opaque .fla-logo { mix-blend-mode: multiply; }
.dark .fla-opaque .fla-logo { mix-blend-mode: normal; background: #fff; border-radius: 16px; }
.fla-plaque .fla-logo { mix-blend-mode: normal; background: #fff; border-radius: 12px; box-shadow: 0 0 0 1px rgba(0,0,0,.06); }
.fla-logo img { position: absolute; inset: 0; width: 100%; height: 100%; display: block; object-fit: contain; user-select: none; -webkit-user-drag: none; }
.fla-couche { position: absolute; inset: 0; opacity: 0; will-change: transform, opacity, clip-path; }
.fla-complet { opacity: 0; }
.fla-reflet {
  position: absolute; inset: 0; pointer-events: none; opacity: 0; mix-blend-mode: soft-light;
  background: linear-gradient(105deg, transparent 0%, transparent 38%, rgba(255,255,255,.95) 50%, transparent 62%, transparent 100%);
  background-size: 250% 100%; background-position: 130% 0;
}
.fla-signature {
  display: flex; align-items: center; gap: 10px; margin: 0; opacity: 0; width: max-content; max-width: 92vw;
  color: #01019D; font-family: "Libre Baskerville", Baskerville, Georgia, "Times New Roman", serif;
  font-style: italic; font-weight: 600; font-size: min(24px, 4.5vw); letter-spacing: .01em; text-align: center;
}
.dark .fla-signature { color: #9DB2FF; }
.fla-texte { position: relative; white-space: pre; }
.fla-curseur { position: absolute; left: 0; top: .12em; bottom: .08em; width: 1.5px; background: currentColor; opacity: 0; }
.fla-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.fla-signature::before, .fla-signature::after { content: ""; width: 24px; height: 1px; background: currentColor; opacity: .35; }
@media (max-width: 639px) { .fla-signature::before, .fla-signature::after { display: none; } }
.fla-rejouer {
  font: 500 11px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; letter-spacing: .14em;
  color: #6e6e73; background: transparent; border: 1px solid #dcdcdc; border-radius: 980px;
  padding: 10px 18px; cursor: pointer; opacity: 0; pointer-events: none;
  transition: color .24s ease, border-color .24s ease, opacity .4s ease;
}
.fla-rejouer.fla-visible { opacity: 1; pointer-events: auto; }
.fla-rejouer:hover, .fla-rejouer:focus-visible { color: #1d1d1f; border-color: #9a9a9a; outline: none; }
`;
