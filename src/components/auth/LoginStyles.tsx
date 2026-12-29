import fondPartition from "@/assets/fond-connexion-partition.jpg";

/**
 * Page de connexion : fond « partition de l'Abidjanaise » (guide pédagogique FABS-CI)
 * sous un voile crème, carte blanche à ombre douce, champs et bouton plus confortables.
 */
export function LoginStyles() {
  return (
    <style>{`
      .login-fond, .login-voile { position: fixed; inset: 0; pointer-events: none; }
      .login-fond { z-index: 0; background: url("${fondPartition}") center / cover no-repeat; filter: grayscale(.2); }
      .login-voile { z-index: 0; background: radial-gradient(ellipse 60% 70% at 50% 50%,
        rgba(250,248,243,.95) 0%, rgba(250,248,243,.9) 55%, rgba(250,248,243,.82) 100%); }
      .dark .login-fond { filter: invert(1) grayscale(1); }
      /* Lettres noires du logo : plaque blanche en mode sombre pour rester lisibles. */
      .dark .login-page-root .fla-logo { background: #fff; border-radius: 16px; }
      .dark .login-voile { background: radial-gradient(ellipse 60% 70% at 50% 50%,
        color-mix(in oklab, var(--background) 95%, transparent) 0%,
        color-mix(in oklab, var(--background) 90%, transparent) 55%,
        color-mix(in oklab, var(--background) 82%, transparent) 100%); }
      .login-page-root > :not(.login-fond):not(.login-voile) { position: relative; z-index: 1; }

      .login-card-box {
        box-shadow: 0 0 0 1px rgba(30,42,120,.05), 0 1px 2px rgba(16,24,40,.04),
          0 8px 24px -6px rgba(16,24,40,.08), 0 24px 48px -12px rgba(30,42,120,.08);
      }
      .dark .login-card-box { box-shadow: 0 0 0 1px var(--border), 0 24px 48px -12px rgba(0,0,0,.5); }
      .login-card-box input[type="email"], .login-card-box input[type="password"], .login-card-box input[type="text"] {
        height: 48px; border-radius: 12px; font-size: 16px; background: var(--card);
        transition: border-color .2s ease, box-shadow .2s ease;
      }
      .login-card-box input[type="email"]:focus-visible, .login-card-box input[type="password"]:focus-visible,
      .login-card-box input[type="text"]:focus-visible {
        border-color: var(--primary); box-shadow: 0 0 0 3px color-mix(in oklab, var(--primary) 15%, transparent);
        --tw-ring-shadow: 0 0 #0000;
      }
      .login-card-box button[type="submit"] { height: 48px; border-radius: 980px; font-size: 16px; transition: background-color .2s ease, transform .16s ease; }
      .login-card-box button[type="submit"]:active:not(:disabled) { transform: scale(.98); }
      .login-pied { background: color-mix(in oklab, var(--background) 85%, transparent); }

      @media (max-width: 639px) {
        .login-card-box { padding: 24px !important; }
        /* Téléphone : on rogne le bandeau titre du guide pour qu'il ne passe pas derrière le logo. */
        .login-fond { background-size: auto 130%; background-position: center 85%; }
      }
      @media (prefers-reduced-motion: reduce) {
        .login-page-root * { transition: none !important; animation: none !important; }
      }
    `}</style>
  );
}
