// Règle de saisie de la quantité commandée d'une ligne d'approvisionnement.
// Facultative : vide = non renseignée (le bon de réception ne l'invente jamais).

/** Message d'erreur, ou null quand la valeur est acceptée. */
export function erreurQuantiteCommandee(v: number | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  if (!Number.isInteger(v) || v < 0) return "quantité commandée invalide (nombre entier positif)";
  return null;
}
