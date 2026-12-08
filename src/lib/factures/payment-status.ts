import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
/**
 * Source unique de vérité du statut de paiement d'une facture.
 *
 * Le statut n'est JAMAIS saisi ni stocké : il est recalculé à partir des
 * paiements réellement affectés à la facture (table `payment_allocations`,
 * paiements de statut `valide` uniquement), moins les retours validés de la facture
 * (vue `factures_retours_valides`). Tous les affichages (écran, liste,
 * PDF, aperçu, impression, page publique de scan QR) doivent passer par ici.
 */

export type InvoicePaymentStatut = "NON PAYÉE" | "PARTIELLEMENT PAYÉE" | "PAYÉE";

export type InvoicePaymentStatus = {
  totalAPayer: number;
  montantPaye: number;
  /** Retours validés rattachés à la facture : déduits du reste, jamais comptés comme payés. */
  montantRetours: number;
  resteAPayer: number;
  statut: InvoicePaymentStatut;
};

/** Couleur unique des 3 statuts de paiement (FABS-CI). */
export const PAYMENT_STATUS_COLOR = "#F59E0B";

/** Tolérance d'arrondi monétaire (le FCFA n'a pas de décimales, marge de sécurité). */
const EPS = 0.005;

const round2 = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Calcul pur : total − montant réellement affecté − retours validés → statut, reste jamais négatif.
 * Une facture couverte par ses paiements et ses retours est « PAYÉE » (même règle que statutFactureAffiche).
 */
export function computeInvoicePaymentStatus(
  totalAPayer: unknown,
  montantPaye: unknown,
  montantRetours: unknown = 0,
): InvoicePaymentStatus {
  const total = Math.max(0, round2(totalAPayer));
  const paye = Math.max(0, round2(montantPaye));
  const retours = Math.max(0, round2(montantRetours));
  const reste = Math.max(0, round2(total - paye - retours));
  const statut: InvoicePaymentStatut =
    paye <= EPS && retours <= EPS ? "NON PAYÉE" : reste <= EPS ? "PAYÉE" : paye <= EPS ? "NON PAYÉE" : "PARTIELLEMENT PAYÉE";
  return { totalAPayer: total, montantPaye: paye, montantRetours: retours, resteAPayer: reste, statut };
}

/** Client Supabase (navigateur authentifié ou client serveur privilégié). */
type SupabaseLike = SupabaseClient<Database>;

/**
 * Fonction centrale unique : état de paiement d'une facture donnée.
 * Ne compte que les allocations rattachées à cette facture précise.
 */
export async function calculateInvoicePaymentStatus(
  invoiceId: string,
  client: SupabaseLike,
): Promise<InvoicePaymentStatus | null> {
  if (!invoiceId) return null;

  const { data: facture, error } = await client
    .from("factures")
    .select("montant_total")
    .eq("facture_id", invoiceId)
    .maybeSingle();
  if (error) throw error;
  if (!facture) return null;

  const { data: rows, error: allocError } = await client
    .from("payment_allocations")
    .select("montant, paiements!inner(statut)")
    .eq("facture_id", invoiceId);
  if (allocError) throw allocError;

  const montantPaye = (rows ?? [])
    .filter((r) => (r?.paiements?.statut ?? "") === "valide")
    .reduce((sum, r) => sum + (Number(r?.montant) || 0), 0);

  // Retours validés rattachés à cette facture (même vue que le solde client et la liste Factures).
  const { data: ret, error: retError } = await client
    .from("factures_retours_valides")
    .select("montant_retours")
    .eq("facture_id", invoiceId)
    .maybeSingle();
  if (retError) throw retError;

  return computeInvoicePaymentStatus(facture.montant_total, montantPaye, ret?.montant_retours ?? 0);
}
