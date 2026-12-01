/**
 * Solde réel de la facture d'une commande, pour l'icône de paiement ($) de la
 * liste des commandes et le formulaire « Solder la facture ».
 *
 * Solde restant = total facture − paiements validés affectés − retours/avoirs
 * validés imputés (même règle que `resteFacture` et `solde_client_calcule`).
 * Un trop-perçu donne un solde de 0 : la facture est considérée comme soldée.
 * Calcul seul : ne modifie aucune donnée.
 */

const EPS = 0.005;
const round2 = (n: unknown) => {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return Number.isFinite(v) ? v : 0;
};

export type SoldeFactureCommande = {
  totalFacture: number;
  montantPaye: number;
  montantAvoirs: number;
  /** Solde réel de la facture (jamais négatif). */
  resteFacture: number;
  /** Montant qu'on peut encore encaisser : solde, limité à la dette réelle du client. */
  resteAPayer: number;
  /** Vrai si la facture est entièrement réglée (paiements + avoirs, trop-perçu compris). */
  soldee: boolean;
  /** Vrai si un solde reste dû mais que le client n'a plus de dette (crédit ailleurs). */
  bloqueParCredit: boolean;
};

export function computeSoldeFactureCommande(input: {
  totalFacture: unknown;
  montantPaye: unknown;
  montantAvoirs?: unknown;
  /** Dette disponible du client (`paiement_dette_disponible`), si connue. */
  detteDisponible?: number | null;
}): SoldeFactureCommande {
  const totalFacture = Math.max(0, round2(input.totalFacture));
  const montantPaye = Math.max(0, round2(input.montantPaye));
  const montantAvoirs = Math.max(0, round2(input.montantAvoirs));
  const brut = round2(totalFacture - montantPaye - montantAvoirs);
  const resteFacture = brut <= EPS ? 0 : brut;
  const soldee = resteFacture === 0;
  const dette = input.detteDisponible;
  const resteAPayer =
    dette == null || !Number.isFinite(dette)
      ? resteFacture
      : Math.max(0, Math.min(resteFacture, round2(dette)));
  return {
    totalFacture,
    montantPaye,
    montantAvoirs,
    resteFacture,
    resteAPayer: resteAPayer <= EPS ? 0 : resteAPayer,
    soldee,
    bloqueParCredit: !soldee && resteAPayer <= EPS,
  };
}

/** L'icône $ n'apparaît que si un montant peut réellement être encaissé. */
export function afficherIconePaiement(solde: SoldeFactureCommande | null | undefined): boolean {
  return !!solde && !solde.soldee && solde.resteAPayer > 0;
}
