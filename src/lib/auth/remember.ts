/**
 * Politique de persistance de session en fonction du choix "Se souvenir de moi".
 *
 * - remember = true  : le token reste stocké durablement (survit à la fermeture
 *   du navigateur / de l'APK).
 * - remember = false : la session dure le temps de la session du navigateur.
 *   Un marqueur de session (cookie sans date d'expiration + sessionStorage) est
 *   posé à la connexion ; il survit aux rechargements et aux autres onglets,
 *   mais disparaît à la fermeture du navigateur. Au démarrage suivant, s'il est
 *   absent, le token est purgé avant que le client d'authentification ne le lise.
 *
 * On n'utilise plus `pagehide` : cet événement se déclenche aussi lors d'un
 * simple rechargement et déconnectait l'utilisateur à chaque F5.
 */

export const REMEMBER_FLAG_KEY = "auth:remember";
export const SESSION_MARKER = "fabs_session_alive";

function clearSupabaseAuthTokens() {
  try {
    for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
      const key = window.localStorage.key(i);
      if (key?.startsWith("sb-") && key.endsWith("-auth-token")) {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    /* ignore */
  }
}

function markBrowserSession() {
  try {
    const secure = window.location.protocol === "https:";
    // Pas de Max-Age/Expires : cookie de session, effacé à la fermeture.
    // SameSite=None + Partitioned pour fonctionner aussi dans l'aperçu encadré.
    document.cookie = `${SESSION_MARKER}=1; path=/${secure ? "; SameSite=None; Secure; Partitioned" : "; SameSite=Lax"}`;
  } catch {
    /* ignore */
  }
  try {
    window.sessionStorage.setItem(SESSION_MARKER, "1");
  } catch {
    /* ignore */
  }
}

export function hasBrowserSessionMarker(): boolean {
  try {
    if (document.cookie.split(";").some((c) => c.trim().startsWith(`${SESSION_MARKER}=`))) return true;
  } catch {
    /* ignore */
  }
  try {
    return window.sessionStorage.getItem(SESSION_MARKER) === "1";
  } catch {
    return false;
  }
}

export function applyRememberPolicy(remember: boolean) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(REMEMBER_FLAG_KEY, remember ? "1" : "0");
  } catch {
    /* ignore */
  }
  if (!remember) markBrowserSession();
}

/**
 * À appeler le plus tôt possible au démarrage : si "Se souvenir de moi" était
 * décoché et que la session du navigateur est nouvelle, on purge le token.
 * Un rechargement garde le marqueur et donc la session.
 */
export function initRememberPolicyFromStorage() {
  if (typeof window === "undefined") return;
  try {
    if (window.localStorage.getItem(REMEMBER_FLAG_KEY) !== "0") return;
  } catch {
    return;
  }
  if (hasBrowserSessionMarker()) {
    markBrowserSession(); // rafraîchit le marqueur (ex. nouvel onglet)
    return;
  }
  clearSupabaseAuthTokens();
}
