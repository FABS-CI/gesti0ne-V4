type SaisieBulletin = Record<string, number | undefined>;
type CalculJours = { jours?: number | null };

/** La saisie manuelle utilise la clé attendue par la RPC ; le calcul renvoie « jours ». */
export function joursTravaillesAffiches(
  saisie: SaisieBulletin,
  calcul: CalculJours | null | undefined,
): number {
  return saisie.jours_travailles ?? Number(calcul?.jours ?? 0);
}
