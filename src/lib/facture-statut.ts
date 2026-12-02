// Règles pures (sans accès base) : utilisables côté navigateur, serveur et MCP.

/** Reste à payer d'une facture : total − payé − retours validés rattachés (comme le solde client). */
export function resteFacture(f: { montant_total?: unknown; montant_paye?: unknown; montant_retours?: unknown }): number {
  const r = Number(f.montant_total ?? 0) - Number(f.montant_paye ?? 0) - Number(f.montant_retours ?? 0);
  return Number.isFinite(r) ? Math.max(0, r) : 0;
}

/**
 * Statut affiché d'une facture : « payée » quand paiements + retours validés couvrent
 * tout le montant, même si le statut enregistré (calculé sur les seuls paiements) est
 * « partielle » ou « impayée ». Affichage seulement : la donnée n'est pas modifiée.
 */
export function statutFactureAffiche(f: { statut: string; montant_total?: unknown; montant_paye?: unknown; montant_retours?: unknown }): string {
  if ((f.statut === "partielle" || f.statut === "impayee") && Number(f.montant_retours ?? 0) > 0 && resteFacture(f) === 0) return "payee";
  return f.statut;
}
