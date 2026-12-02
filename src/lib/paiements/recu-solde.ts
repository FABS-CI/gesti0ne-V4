/**
 * Source unique du « solde avant paiement » d'un reçu (reçu téléchargé depuis
 * l'application ET reçu ouvert par QR code).
 *
 * Solde avant = total de la facture
 *             − parts AFFECTÉES à cette facture par les paiements validés
 *               antérieurs (table payment_allocations, pas le montant entier
 *               du paiement : un paiement réparti sur plusieurs factures ne
 *               compte que pour sa part)
 *             − retours validés de la facture datés au plus tard du paiement.
 * Solde après = solde avant − part de CE paiement affectée à cette facture.
 *
 * « Antérieur » = date de paiement plus ancienne, ou même date et créé avant.
 */

export type AllocationRecu = {
  paiement_id: string;
  montant: number;
  statut: string | null;
  date_paiement: string | null;
  created_at: string | null;
};

export type RetourRecu = { montant: number; statut: string | null; date_retour: string | null };

export type RecuSoldes = {
  totalFacture: number;
  dejaPayeAvant: number;
  retoursAvant: number;
  balanceBefore: number;
  montantAffecte: number;
  balanceAfter: number;
};

const RETOUR_VALIDE = ["valide", "accepte", "valide_compta", "cloture"];
const round2 = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100;

function anterieur(a: { date: string | null; created: string | null }, ref: { date: string; created: string | null }): boolean {
  if (!a.date) return false;
  if (a.date < ref.date) return true;
  if (a.date > ref.date) return false;
  return !!a.created && !!ref.created && a.created < ref.created;
}

/** Calcul pur, testé : aucune lecture de base. */
export function computeRecuSoldes(input: {
  totalFacture: number;
  paiement: { paiement_id: string; date_paiement: string; created_at: string | null; montant: number };
  allocations: AllocationRecu[];
  retours: RetourRecu[];
}): RecuSoldes {
  const { paiement } = input;
  const ref = { date: String(paiement.date_paiement).slice(0, 10), created: paiement.created_at };
  let dejaPaye = 0;
  let affecte = 0;
  let aCetteFacture = false;
  for (const a of input.allocations) {
    if (a.paiement_id === paiement.paiement_id) {
      affecte += Number(a.montant) || 0;
      aCetteFacture = true;
      continue;
    }
    if ((a.statut ?? "") !== "valide") continue;
    if (anterieur({ date: a.date_paiement ? String(a.date_paiement).slice(0, 10) : null, created: a.created_at }, ref)) {
      dejaPaye += Number(a.montant) || 0;
    }
  }
  let retours = 0;
  for (const r of input.retours) {
    if (!RETOUR_VALIDE.includes((r.statut ?? "").toLowerCase())) continue;
    if (!r.date_retour || String(r.date_retour).slice(0, 10) > ref.date) continue;
    retours += Number(r.montant) || 0;
  }
  const total = round2(input.totalFacture);
  const before = Math.max(0, round2(total - dejaPaye - retours));
  // Ancien paiement sans affectation enregistrée : son montant entier va sur la facture.
  const montantAffecte = round2(aCetteFacture ? affecte : paiement.montant);
  return {
    totalFacture: total,
    dejaPayeAvant: round2(dejaPaye),
    retoursAvant: round2(retours),
    balanceBefore: before,
    montantAffecte,
    balanceAfter: Math.max(0, round2(before - montantAffecte)),
  };
}

type SupabaseLike = { from: (table: string) => any };

/** Lecture + calcul : même fonction pour l'écran (client authentifié) et la page QR (client serveur). */
export async function loadRecuSoldes(
  db: SupabaseLike,
  paiement: { paiement_id: string; date_paiement: string; created_at: string | null; montant: number },
  facture: { facture_id: string; montant_total: number; client_id?: string | null },
): Promise<RecuSoldes> {
  const { data: allocs, error } = await db
    .from("payment_allocations")
    .select("paiement_id, montant, paiements!inner(statut, date_paiement, created_at)")
    .eq("facture_id", facture.facture_id);
  if (error) throw error;
  let q = db
    .from("retours")
    .select("montant, statut, date_retour")
    .eq("facture_id", facture.facture_id);
  if (facture.client_id) q = q.eq("client_id", facture.client_id);
  const { data: rets, error: retError } = await q;
  if (retError) throw retError;
  return computeRecuSoldes({
    totalFacture: Number(facture.montant_total) || 0,
    paiement,
    allocations: ((allocs ?? []) as any[]).map((a) => {
      const p = Array.isArray(a.paiements) ? a.paiements[0] : a.paiements;
      return {
        paiement_id: a.paiement_id,
        montant: Number(a.montant) || 0,
        statut: p?.statut ?? null,
        date_paiement: p?.date_paiement ?? null,
        created_at: p?.created_at ?? null,
      };
    }),
    retours: ((rets ?? []) as any[]).map((r) => ({
      montant: Number(r.montant) || 0,
      statut: r.statut ?? null,
      date_retour: r.date_retour ?? null,
    })),
  });
}
