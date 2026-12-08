import { factureCompteDansSolde } from "@/lib/pdf/etat-compte-solde";

/**
 * Facture à régler d'une commande : la plus récente qui compte dans le solde client
 * (ni annulée, ni avoir). Une commande refacturée a une facture annulée et une nouvelle ;
 * lire « la » facture avec maybeSingle() plantait dans ce cas (A9, audit du 02/12/2026).
 */
export function factureActiveDeCommande<
  T extends { statut: string | null; created_at: string | null },
>(factures: readonly T[]): T | null {
  let choisie: T | null = null;
  for (const f of factures) {
    if (!factureCompteDansSolde(f.statut)) continue;
    if (!choisie || (f.created_at ?? "") > (choisie.created_at ?? "")) choisie = f;
  }
  return choisie;
}
