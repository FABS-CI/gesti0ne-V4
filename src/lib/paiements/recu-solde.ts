/**
 * Source unique du « solde avant paiement » d'un reçu : reçu téléchargé depuis
 * l'application (getRecuContext) ET reçu ouvert par QR code (page publique).
 *
 * Solde avant = total de la facture
 *             − parts AFFECTÉES à cette facture par les paiements validés
 *               antérieurs (payment_allocations) : un paiement réparti sur
 *               plusieurs factures ne compte que pour sa part.
 * Repli historique : un ancien paiement validé rattaché à la facture sans
 * aucune affectation sur elle compte pour son montant entier (ancien calcul).
 *
 * « Antérieur » = date de paiement plus ancienne, ou même date et créé avant.
 * Les retours ne sont pas déduits ici : « déjà payé avant » reste un montant
 * réellement encaissé, et les reçus déjà émis gardent le même solde.
 */

export type PaiementRecuRef = {
  paiement_id: string;
  date_paiement: string;
  created_at: string | null;
};

export type PartRecu = {
  paiement_id: string;
  montant: number;
  statut: string | null;
  date_paiement: string | null;
  created_at: string | null;
};

const jour = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : null);

export function paiementAnterieur(
  a: { date_paiement: string | null; created_at: string | null },
  ref: PaiementRecuRef,
): boolean {
  const da = jour(a.date_paiement);
  const dr = jour(ref.date_paiement);
  if (!da || !dr) return false;
  if (da !== dr) return da < dr;
  return !!a.created_at && !!ref.created_at && a.created_at < ref.created_at;
}

/** Calcul pur (testé) : aucune lecture de base. */
export function computeSoldeAvantRecu(input: {
  totalFacture: number;
  paiement: PaiementRecuRef;
  /** Parts affectées à CETTE facture (tous paiements). */
  allocations: PartRecu[];
  /** Paiements rattachés à la facture par leur champ facture_id (repli historique). */
  paiementsRattaches: PartRecu[];
}): { dejaPayeAvant: number; balanceBefore: number } {
  const ref = input.paiement;
  const avecPart = new Set(input.allocations.map((a) => a.paiement_id));
  const compte = (p: PartRecu) =>
    p.paiement_id !== ref.paiement_id && (p.statut ?? "") === "valide" && paiementAnterieur(p, ref);

  let deja = 0;
  for (const a of input.allocations) if (compte(a)) deja += Number(a.montant) || 0;
  for (const p of input.paiementsRattaches) {
    if (!avecPart.has(p.paiement_id) && compte(p)) deja += Number(p.montant) || 0;
  }
  const total = Number(input.totalFacture) || 0;
  return { dejaPayeAvant: deja, balanceBefore: total - deja };
}

type One<T> = T | T[] | null;
// Accepte le client navigateur typé comme le client serveur de la page QR.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbLike = { from: (table: any) => any };

/** Lecture + calcul : même fonction pour l'écran et la page QR. */
export async function loadSoldeAvantRecu(
  db: DbLike,
  paiement: PaiementRecuRef,
  facture: { facture_id: string; montant_total: number },
): Promise<{ dejaPayeAvant: number; balanceBefore: number }> {
  const [allocsRes, payRes] = await Promise.all([
    db
      .from("payment_allocations")
      .select("paiement_id, montant, paiements!inner(statut, date_paiement, created_at)")
      .eq("facture_id", facture.facture_id),
    db
      .from("paiements")
      .select("paiement_id, montant, statut, date_paiement, created_at")
      .eq("facture_id", facture.facture_id),
  ]);
  if (allocsRes.error) throw allocsRes.error;
  if (payRes.error) throw payRes.error;

  type AllocRow = {
    paiement_id: string;
    montant: number | null;
    paiements: One<{ statut: string | null; date_paiement: string | null; created_at: string | null }>;
  };
  const allocations: PartRecu[] = ((allocsRes.data ?? []) as AllocRow[]).map((a) => {
    const p = Array.isArray(a.paiements) ? (a.paiements[0] ?? null) : a.paiements;
    return {
      paiement_id: a.paiement_id,
      montant: Number(a.montant ?? 0),
      statut: p?.statut ?? null,
      date_paiement: p?.date_paiement ?? null,
      created_at: p?.created_at ?? null,
    };
  });
  type PayRow = {
    paiement_id: string;
    montant: number | null;
    statut: string | null;
    date_paiement: string | null;
    created_at: string | null;
  };
  const paiementsRattaches: PartRecu[] = ((payRes.data ?? []) as PayRow[]).map((p) => ({
    paiement_id: p.paiement_id,
    montant: Number(p.montant ?? 0),
    statut: p.statut,
    date_paiement: p.date_paiement,
    created_at: p.created_at,
  }));

  return computeSoldeAvantRecu({
    totalFacture: Number(facture.montant_total) || 0,
    paiement,
    allocations,
    paiementsRattaches,
  });
}
