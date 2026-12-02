/**
 * Stock disponible pour une commande en cours de saisie ou de modification.
 *
 * Fonctionnement du stock dans l'ERP (migration 0115, `modifier_commande`) :
 *   - avant validation (brouillon, soumise, en attente…) : rien n'est sorti du stock ;
 *   - à la validation : les quantités SORTENT du stock du dépôt (`stocks_depots`) ;
 *   - modification d'une commande validée : le serveur ne sort ou ne remet que l'ÉCART
 *     par produit (nouvelle quantité − ancienne quantité).
 *
 * Le stock lu à l'écran est donc déjà diminué des quantités de la commande validée.
 * Pour cette commande, le disponible est : stock du dépôt + ce qu'elle a déjà sorti.
 * Sans cette correction, ses propres quantités étaient comptées deux fois et l'écran
 * bloquait la modification (« Certaines quantités dépassent le stock disponible »).
 */

/** Statuts où aucun stock n'est encore sorti (miroir de `_commande_avant_validation`). */
export const STATUTS_COMMANDE_AVANT_VALIDATION = [
  "brouillon",
  "soumise",
  "en_attente",
  "en_attente_validation",
  "confirmee",
] as const;

export function commandeAvantValidation(statut: string | null | undefined): boolean {
  return (STATUTS_COMMANDE_AVANT_VALIDATION as readonly string[]).includes(statut ?? "");
}

type LigneQuantite = { produit_id?: string | null; quantite?: number | null };

/**
 * Quantités déjà sorties du stock par la commande, par produit.
 * Vide si la commande n'est pas encore validée, ou si elle est annulée (stock déjà remis).
 */
export function quantitesDejaSorties(
  statut: string | null | undefined,
  lignes: readonly LigneQuantite[],
): Record<string, number> {
  if (commandeAvantValidation(statut) || statut === "annulee") return {};
  const out: Record<string, number> = {};
  for (const l of lignes) {
    if (!l.produit_id) continue;
    out[l.produit_id] = (out[l.produit_id] ?? 0) + (Number(l.quantite) || 0);
  }
  return out;
}

export type DepassementStock = {
  produitId: string;
  designation: string;
  demande: number;
  disponible: number;
  manque: number;
  /** Index des lignes du formulaire concernées (base 0). */
  lignes: number[];
};

export type ResultatStockCommande = {
  /** Stock disponible pour cette commande, par ligne (null = inconnu). */
  disponibleParLigne: (number | null)[];
  overshootIndexes: number[];
  depassements: DepassementStock[];
};

/**
 * Contrôle par PRODUIT (comme le serveur) : la somme des lignes d'un même produit
 * est comparée à stock du dépôt + quantité déjà sortie par cette commande.
 */
export function calculerStockCommande(
  lignes: readonly (LigneQuantite & { designation?: string | null })[],
  stockParLigne: readonly (number | null | undefined)[],
  dejaSorti: Readonly<Record<string, number>> = {},
): ResultatStockCommande {
  const parProduit = new Map<
    string,
    { stock: number | null; demande: number; lignes: number[]; designation: string }
  >();
  lignes.forEach((l, i) => {
    if (!l.produit_id) return;
    const s = stockParLigne[i];
    const e = parProduit.get(l.produit_id) ?? {
      stock: null,
      demande: 0,
      lignes: [],
      designation: l.designation ?? "",
    };
    if (e.stock === null && typeof s === "number") e.stock = s;
    e.demande += Number(l.quantite) || 0;
    e.lignes.push(i);
    parProduit.set(l.produit_id, e);
  });

  const disponibleParLigne: (number | null)[] = lignes.map(() => null);
  const depassements: DepassementStock[] = [];
  for (const [produitId, e] of parProduit) {
    if (e.stock === null) continue;
    const disponible = e.stock + (dejaSorti[produitId] ?? 0);
    for (const i of e.lignes) disponibleParLigne[i] = disponible;
    if (e.demande > disponible) {
      depassements.push({
        produitId,
        designation: e.designation,
        demande: e.demande,
        disponible,
        manque: e.demande - disponible,
        lignes: e.lignes,
      });
    }
  }
  const overshootIndexes = depassements.flatMap((d) => d.lignes).sort((a, b) => a - b);
  return { disponibleParLigne, overshootIndexes, depassements };
}
