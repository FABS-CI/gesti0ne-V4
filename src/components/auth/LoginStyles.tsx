/**
 * Présentation isolée de /auth : les couleurs sont définies dans styles.css.
 */
export function LoginStyles() {
  return (
    <style>{`
      .login-fond, .login-voile { position: fixed; inset: 0; pointer-events: none; }
      .login-page-root { --primary: var(--login-blue); --ring: var(--login-blue); --primary-foreground: var(--login-white); }
      .login-fond { z-index: 0; width: 100%; height: 100%; object-fit: cover; object-position: center; filter: blur(1px); }
      .login-voile { z-index: 0; background: var(--login-veil); }
      .dark .login-page-root .fla-logo { background: var(--login-white); border-radius: 12px; }
      .login-page-root > :not(.login-fond):not(.login-voile) { position: relative; z-index: 1; }

      .login-card-box {
        background: var(--login-glass); border: 1px solid var(--login-glass-border);
        backdrop-filter: blur(18px); box-shadow: var(--login-shadow);
      }
      .login-brand { color: var(--login-blue); }
      .login-page-root .fla-signature { font-size: clamp(11px, 3.2vw, 14px); max-width: 100%; }
      .login-page-root .fla-signature::before, .login-page-root .fla-signature::after { display: none; }
      .login-reserve { border-color: var(--login-glass-border); }
      .login-card-box input[type="email"], .login-card-box input[type="password"], .login-card-box input[type="text"] {
        height: 48px; border-radius: 12px; font-size: 16px; background: var(--login-field); border-color: var(--login-field-border);
        transition: border-color .2s ease, box-shadow .2s ease;
      }
      .login-card-box input[type="email"]:focus-visible, .login-card-box input[type="password"]:focus-visible,
      .login-card-box input[type="text"]:focus-visible {
        border-color: var(--primary); box-shadow: 0 0 0 3px color-mix(in oklab, var(--primary) 15%, transparent);
        --tw-ring-shadow: 0 0 #0000;
      }
      .login-card-box form svg { color: var(--login-blue); }
      .login-card-box button[type="submit"] { height: 50px; border-radius: 12px; font-size: 15px; color: var(--login-white); background: var(--login-button); border-bottom: 2px solid var(--login-orange); box-shadow: var(--login-button-shadow); transition: filter .2s ease, transform .16s ease; }
      .login-card-box button[type="submit"] svg { color: currentColor; }
      .login-card-box button[type="submit"]:hover:not(:disabled) { filter: brightness(1.12); }
      .login-card-box button[type="submit"]:active:not(:disabled) { transform: scale(.98); }
      .login-pied { max-width: 560px; line-height: 1.8; background: var(--login-glass); backdrop-filter: blur(18px); }

      @media (max-width: 639px) {
        .login-card-box { padding: 24px !important; }
        .login-page-root { padding-top: 24px; padding-bottom: 24px; }
      }
      @media (prefers-reduced-motion: reduce) {
        .login-page-root * { transition: none !important; animation: none !important; }
      }
    `}</style>
  );
}
