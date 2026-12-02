/**
 * Source unique de vérité du statut de paiement d'une facture.
 *
 * Le statut n'est JAMAIS saisi ni stocké : il est recalculé à partir des
 * paiements réellement affectés à la facture (table `payment_allocations`,
 * paiements de statut `valide` uniquement) et des retours validés rattachés
 * à la facture (vue `factures_retours_valides`, même règle que le solde client
 * en base `solde_client_calcule`).
 *
 * RESTE À PAYER = TOTAL − PAYÉ (affecté validé) − RETOURS VALIDÉS, jamais négatif.
 *
 * Tous les affichages (écran, liste, PDF, aperçu, impression, page publique de
 * scan QR, « Solder la facture ») doivent passer par ici.
 */

export type InvoicePaymentStatut = "NON PAYÉE" | "PARTIELLEMENT PAYÉE" | "PAYÉE";

export type InvoicePaymentStatus = {
  totalAPayer: number;
  montantPaye: number;
  /** Retours validés rattachés à la facture (déduits du reste). */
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
 * Calcul pur : total, montant réellement affecté et retours validés → statut.
 * Le reste n'est jamais négatif. Une facture dont le reste est nul est PAYÉE
 * (soldée), y compris quand c'est un retour qui la solde.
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
    reste <= EPS && (paye > EPS || retours > EPS)
      ? "PAYÉE"
      : paye <= EPS
        ? "NON PAYÉE"
        : "PARTIELLEMENT PAYÉE";
  return { totalAPayer: total, montantPaye: paye, montantRetours: retours, resteAPayer: reste, statut };
}

/** Client Supabase minimal (navigateur authentifié ou client serveur privilégié). */
type SupabaseLike = {
  from: (table: string) => any;
};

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

  const montantPaye = ((rows ?? []) as any[])
    .filter((r) => (r?.paiements?.statut ?? "") === "valide")
    .reduce((sum, r) => sum + (Number(r?.montant) || 0), 0);

  const { data: ret, error: retError } = await client
    .from("factures_retours_valides")
    .select("montant_retours")
    .eq("facture_id", invoiceId)
    .maybeSingle();
  if (retError) throw retError;

  return computeInvoicePaymentStatus(
    (facture as any).montant_total,
    montantPaye,
    (ret as any)?.montant_retours ?? 0,
  );
}
