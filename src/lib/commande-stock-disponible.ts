type LigneStock = { produit_id?: string | null; quantite: number };

/** Same quantity-delta boundary as modifier_commande; does not alter physical stock. */
export function commandeStockDisponible(
  stock: number | null | undefined,
  produitId: string,
  statut: string | undefined,
  lignesInitiales: readonly LigneStock[],
): number | null | undefined {
  if (typeof stock !== "number") return stock;
  if (!statut || ["brouillon", "soumise", "en_attente", "en_attente_validation", "confirmee", "annulee"].includes(statut)) {
    return stock;
  }
  return stock + lignesInitiales.reduce(
    (total, ligne) => total + (ligne.produit_id === produitId ? ligne.quantite : 0),
    0,
  );
}