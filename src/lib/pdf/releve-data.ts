// Construit un relevé bancaire client unique : factures, paiements et retours.
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase as browserSupabase } from "@/integrations/supabase/client";
import type { EtatCompteLigne } from "@/lib/pdf/fabsTemplates";
import type { Database } from "@/integrations/supabase/types";
import { retourFinancierValide, computeSoldeClient, factureCompteDansSolde } from "@/lib/pdf/etat-compte-solde";
import { statementLineLabel } from "@/lib/pdf/statement-labels";

export type EtatCompteClientArgs = {
  clientId: string;
  clientNom: string;
  clientTel?: string | null;
  representant?: string | null;
  exerciceMin?: number;
  exerciceId?: string | null;
};

type FactureCompteRow = {
  facture_id: string;
  reference: string | null;
  date_facture: string;
  date_echeance: string | null;
  montant_total: number | null;
  montant_paye: number | null;
  montant_frais_transport: number | null;
  statut: string | null;
};

type RetourCompteRow = {
  reference: string | null;
  date_retour: string;
  montant: number | null;
  statut: string | null;
  facture_id: string | null;
};

export type ReleveClientData = {
  reference: string;
  clientId: string;
  client: {
    code: string | null; nom: string; adresse: string | null; ville: string | null;
    telephone: string | null; email: string | null; representant: string | null;
    ncc: string | null; bp: string | null;
  };
  lignes: EtatCompteLigne[];
  soldeOuverture: number;
  totalDebit: number;
  totalPaiement: number;
  totalRetours: number;
  totalTransport: number;
  solde: number;
};

/** Source unique du relevé : utilisée par l'écran ET par le PDF. */
export async function loadReleveClient(
  args: EtatCompteClientArgs,
  db: SupabaseClient<Database> = browserSupabase,
): Promise<ReleveClientData> {
  const supabase = db;
  // --- Récupération des données enrichies du client
  // On cherche d'abord dans le référentiel client
  const { data: cli } = await supabase
    .from("clients")
    .select("reference, nom, adresse, ville, telephone, email, representant, nif, bp")
    .eq("client_id", args.clientId)
    .maybeSingle();

  // On cherche également les informations les plus récentes dans les documents liés (BC, Factures, BL)
  const [lastBC, lastFacture, lastBL] = await Promise.all([
    supabase
      .from("commandes")
      .select("telephone, representant_nom, adresse, ville")
      .eq("client_id", args.clientId)
      .not("telephone", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("factures")
      .select("reference, date_facture") // On pourrait avoir d'autres champs si on étend la table
      .eq("client_id", args.clientId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("bons_livraison")
      .select("adresse_livraison")
      .eq("client_id", args.clientId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
  ]);

  // Priorité au référentiel, puis documents si vide
  const clientBlock = {
    code: cli?.reference ?? null,
    nom: cli?.nom ?? args.clientNom,
    adresse: cli?.adresse || lastBC.data?.adresse || lastBL.data?.adresse_livraison || null,
    ville: cli?.ville || lastBC.data?.ville || null,
    telephone: cli?.telephone || lastBC.data?.telephone || args.clientTel || null,
    email: cli?.email ?? null,
    representant: cli?.representant || lastBC.data?.representant_nom || args.representant || null,
    ncc: cli?.nif ?? null,
    bp: cli?.bp ?? null,
  };


  // Le relevé présente tout l'historique réel, sans report ni solde d'ouverture.
  const lectures = await Promise.all([
      supabase
        .from("factures")
        .select("facture_id, reference, date_facture, date_echeance, montant_total, montant_paye, montant_frais_transport, statut")
        .eq("client_id", args.clientId)
        .order("date_facture", { ascending: true }),
      supabase
        // Source de vérité : la part réellement imputée aux factures du client,
        // jamais le montant brut du paiement (qui peut couvrir d'autres factures).
        .from("payment_allocations")
        .select(
          "facture_id, montant, factures!inner(client_id), paiements!inner(reference, date_paiement, statut)",
        )
        .eq("factures.client_id", args.clientId),
      supabase
        .from("retours")
        .select("reference, date_retour, montant, statut, facture_id")
        .eq("client_id", args.clientId)
        .neq("statut", "annule")
        .neq("statut", "refus_magasin")
        .neq("statut", "refus_compta")
        .order("date_retour", { ascending: true }),
      supabase
        .from("remboursements_clients")
        .select("reference, date_remboursement, montant, statut, facture_id")
        .eq("client_id", args.clientId)
        .eq("statut", "valide"),
    ]);
  // Une lecture en échec donnerait un relevé faux (dette absente) : on arrête.
  for (const l of lectures) if (l.error) throw l.error;
  const [{ data: factures }, { data: paiements }, { data: avoirs }, { data: rembs }] = lectures;

  type AllocRow = {
    facture_id: string;
    montant: number;
    paiements: { reference: string | null; date_paiement: string; statut: string | null } | null;
  };
  const allocRows = ((paiements ?? []) as unknown as AllocRow[]).filter((a) => a.paiements);
  // Regroupe par paiement + facture (un paiement multi-factures = une ligne par facture).
  const paiementsFlat = allocRows.map((a) => ({
    reference: a.paiements!.reference,
    date_paiement: a.paiements!.date_paiement,
    montant: Number(a.montant ?? 0),
    statut: a.paiements!.statut ?? null,
    facture_id: a.facture_id,
  }));

  const facturesCompte = ((factures ?? []) as FactureCompteRow[]).filter((f) =>
    factureCompteDansSolde(f.statut),
  );
  const retoursCompte = ((avoirs ?? []) as RetourCompteRow[]).filter((r) =>
    retourFinancierValide(r.statut),
  );
  const retoursParFacture = new Map<string, number>();
  const factureRefParRetour = new Map<string, string>();
  const factureRefParId = new Map(
    facturesCompte.map((f) => [f.facture_id, f.reference ?? ""]),
  );
  for (const retour of retoursCompte) {
    if (retour.facture_id) {
      retoursParFacture.set(
        retour.facture_id,
        (retoursParFacture.get(retour.facture_id) ?? 0) + Number(retour.montant ?? 0),
      );
      factureRefParRetour.set(
        retour.reference ?? "",
        factureRefParId.get(retour.facture_id) ?? "",
      );
    }
  }

  // Le montant stocké sur la facture est déjà diminué des retours. Pour un relevé
  // comptable lisible, on reconstitue la facture d'origine puis on affiche chaque
  // retour séparément au crédit, sans compter l'avoir deux fois.
  const facturesReleve = facturesCompte.map((f) => ({
    ...f,
    montant_total: Number(f.montant_total ?? 0), // On ne reconstitue plus, on affiche les montants réels
  }));
  const avoirsReleve = retoursCompte; // statut réel : seuls les retours validés compta comptent

  const res = computeSoldeClient({
    clientId: args.clientId,
    dateDebut: null,
    dateFin: null,
    soldeOuvertureRow: 0,
    factures: facturesReleve,
    paiements: paiementsFlat,
    avoirs: avoirsReleve,
    remboursements: (rembs ?? []) as Array<{ reference: string; date_remboursement: string; montant: number; statut: string }>,
  });
  const factureRefParRemb = new Map(
    ((rembs ?? []) as Array<{ reference: string; facture_id: string }>).map((r) => [r.reference, factureRefParId.get(r.facture_id) ?? ""]),
  );

  // --- Enrichit les lignes avec un libellé humain
  const lignes: EtatCompteLigne[] = res.lignes.map((l) => ({
    ...l,
    factureReference:
      l.type === "Avoir"
        ? factureRefParRetour.get(l.reference)
        : l.type === "Remboursement"
          ? factureRefParRemb.get(l.reference)
        : l.type === "Paiement"
          ? factureRefParId.get(
              String(paiementsFlat.find((p) => p.reference === l.reference)?.facture_id ?? ""),
            )
          : l.reference,
    // Le libellé reste un simple nom d'opération : la colonne RÉFÉRENCE porte déjà
    // la référence du document, et la colonne d'origine celle de la facture liée.
    libelle: statementLineLabel(l.type),
  }));

  const ref = cli?.reference || "RELEVÉ"; // Plus d'identifiant technique composite


  // Information récapitulative : déjà comprise dans les factures, jamais ajoutée au solde.
  const totalTransport = facturesCompte.reduce(
    (s, f) => s + Number(f.montant_frais_transport ?? 0),
    0,
  );

  return {
    reference: ref,
    clientId: args.clientId,
    client: clientBlock,
    lignes,
    soldeOuverture: res.soldeOuverture,
    totalDebit: res.totalDebit,
    totalPaiement: res.totalPaiement,
    totalRetours: res.totalRetours,
    totalTransport,
    solde: res.solde,
  };
}

