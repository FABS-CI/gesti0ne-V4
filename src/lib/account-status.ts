export function assertActiveAccount(profile: { statut: string | null; actif: boolean | null } | null) {
  if (!profile || profile.statut !== "actif" || profile.actif !== true) {
    throw new Error("Accès refusé : compte inactif");
  }
}

export const MESSAGE_MFA_REQUISE = "Double authentification requise : saisissez votre code à 6 chiffres";

/**
 * `mfaOk` = résultat de la fonction SQL `mfa_ok()` (migration 0139), `null` si elle est
 * indisponible. Seul un `false` explicite bloque : sans la migration, rien ne change.
 */
export function assertMfaSatisfaite(mfaOk: boolean | null | undefined) {
  if (mfaOk === false) throw new Error(MESSAGE_MFA_REQUISE);
}
