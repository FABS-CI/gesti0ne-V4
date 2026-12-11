import { pgSafe } from "@/lib/postgrest-filter";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages } from "@/lib/fetch-all-pages";
import { callRpc } from "@/lib/rpc";

export const STATUTS_ACHAT = [
  { value: "brouillon", label: "Brouillon", color: "#94A3B8" },
  { value: "commande", label: "Commande ouverte", color: "#3B82F6" },
  { value: "recu", label: "Reçu", color: "#F97316" },
  { value: "paye", label: "Payé", color: "#10B981" },
  { value: "annule", label: "Annulé", color: "#EF4444" },
] as const;

export const STATUT_ACHAT_LABEL: Record<string, { label: string; color: string }> =
  Object.fromEntries(STATUTS_ACHAT.map((s) => [s.value, { label: s.label, color: s.color }]));

export type Achat = {
  achat_id: string;
  reference: string;
  fournisseur_id: string | null;
  libelle: string;
  montant: number;
  statut: string;
  date_achat: string;
  notes: string | null;
  reference_fournisseur: string | null;
  created_by: string | null;
  created_by_nom: string | null;
  created_at: string;
  updated_at: string;
  depot_id?: string | null;
  /** 0149 : vrai pour une commande fournisseur (aucun stock, aucune écriture). */
  est_commande?: boolean | null;
  /** 0149 : commande d'origine d'une réception ; null pour un approvisionnement direct. */
  commande_achat_id?: string | null;
  fournisseurs?: {
    raison_sociale: string;
    reference?: string | null;
    representant?: string | null;
    email?: string | null;
    telephone?: string | null;
    adresse?: string | null;
    ville?: string | null;
  } | null;
};

export type AchatLigne = {
  ligne_id: string;
  achat_id: string;
  produit_id: string | null;
  reference_produit: string | null;
  designation: string;
  quantite: number;
  /** Quantité commandée au fournisseur (0144, figée à la réception par 0149) ; null = non renseignée (jamais déduite). */
  quantite_commandee?: number | null;
  prix_unitaire: number;
  /** Remise appliquée à la ligne, en pourcentage (0-100). */
  remise_pct: number;
  total_ligne: number;
  /** 0149 : quantité déjà reçue avant cette réception, figée à la validation. */
  quantite_deja_recue?: number | null;
  created_at: string;
  produits?: {
    cover_path: string | null;
    cover_thumb_path: string | null;
  } | null;
};

export type ApprovisionnementLigneInput = {
  produit_id: string | null;
  reference_produit?: string | null;
  designation: string;
  quantite: number;
  /** Facultative : quantité commandée, pour l'état du bon de réception. */
  quantite_commandee?: number | null;
  prix_unitaire: number;
  /** Remise en pourcentage (0-100). */
  remise_pct?: number;
};

export type ApprovisionnementInput = {
  fournisseur_id: string;
  depot_id: string;
  date_achat: string;
  reference_fournisseur?: string | null;
  notes?: string | null;
  /** Clé d'idempotence générée à l'ouverture du formulaire (anti-doublon). */
  idempotency_key?: string | null;
  lignes: ApprovisionnementLigneInput[];
};

export type AchatInput = {
  fournisseur_id?: string | null;
  libelle: string;
  montant: number;
  statut: string;
  date_achat: string;
  notes?: string | null;
};

/** Filtres portant sur les articles contenus dans les lignes d'approvisionnement. */
export type AchatArticleFilters = {
  /** Recherche partielle sur la désignation de l'article. */
  article?: string;
  /** Recherche partielle sur la référence (code) de l'article. */
  refArticle?: string;
  /** Catégorie exacte du produit lié. */
  categorie?: string;
};

/** Renvoie les ids d'approvisionnements contenant au moins une ligne correspondant aux filtres. */
async function findAchatIdsByArticle(f: AchatArticleFilters): Promise<string[]> {
  let produitIds: string[] | null = null;
  if (f.categorie) {
    const { data: prods, error: prodErr } = await supabase
      .from("produits")
      .select("produit_id")
      .eq("categorie", f.categorie)
      .limit(5000);
    if (prodErr) throw prodErr;
    produitIds = (prods ?? []).map((p) => p.produit_id);
    if (produitIds!.length === 0) return [];
  }

  let query = supabase.from("achat_lignes").select("achat_id");
  if (f.article) query = query.ilike("designation", `%${f.article}%`);
  if (f.refArticle) query = query.ilike("reference_produit", `%${f.refArticle}%`);
  if (produitIds) query = query.in("produit_id", produitIds);
  const { data, error } = await query.limit(5000);
  if (error) throw error;
  return Array.from(new Set(((data ?? []) as { achat_id: string }[]).map((r) => r.achat_id)));
}

export async function listAchats(
  q?: string,
  statut?: string,
  exerciceId?: string | null,
  filters?: AchatArticleFilters,
) {
  const hasArticleFilter = !!(filters?.article || filters?.refArticle || filters?.categorie);
  let achatIds: string[] | null = null;
  if (hasArticleFilter) {
    achatIds = await findAchatIdsByArticle(filters!);
    if (achatIds.length === 0) return [] as Achat[];
  }

  let query = supabase.from("achats").select("*, fournisseurs(raison_sociale, reference, representant, email, telephone, adresse, ville)");
  if (exerciceId) query = query.eq("exercice_id", exerciceId);
  if (q) query = query.or(`libelle.ilike.%${pgSafe(q)}%,reference.ilike.%${pgSafe(q)}%`);
  if (statut) query = query.eq("statut", statut);
  if (achatIds) query = query.in("achat_id", achatIds);
  query = query.order("date_achat", { ascending: false }).order("achat_id");
  return (await fetchAllPages((from, to) => query.range(from, to))) as Achat[];
}

export async function createAchat(input: AchatInput) {
  const { data, error } = await supabase.from("achats").insert(input).select().single();
  if (error) throw error;
  return data as Achat;
}

export async function updateAchat(id: string, input: AchatInput) {
  const { data, error } = await supabase
    .from("achats")
    .update(input)
    .eq("achat_id", id)
    .select()
    .single();
  if (error) throw error;
  return data as Achat;
}

export async function deleteAchat(id: string, motif?: string | null) {
  const { error } = await supabase.rpc("supprimer_achat" as never, {
    _achat_id: id,
    _motif: motif ?? "",
  } as never);
  if (error) throw error;
}

export async function confirmerAchat(id: string) {
  const { error } = await callRpc("confirmer_achat", { _achat_id: id });
  if (error) throw error;
}

export async function receptionnerAchat(id: string) {
  const { error } = await supabase.rpc("receptionner_achat", { _achat_id: id });
  if (error) throw error;
}

export async function payerAchat(id: string) {
  const { error } = await supabase.rpc("payer_achat", { _achat_id: id });
  if (error) throw error;
}

export async function getAchat(id: string) {
  const { data, error } = await supabase
    .from("achats")
    .select("*, fournisseurs(raison_sociale, reference, representant, email, telephone, adresse, ville)")
    .eq("achat_id", id)
    .single();
  if (error) throw error;
  return data as Achat;
}

export async function getAchatLignes(achatId: string) {
  // We use standard join here; PostgREST will use the FK achat_lignes_produit_id_fkey
  const { data, error } = await supabase
    .from("achat_lignes")
    .select("*, produits(reference, categorie, niveau, matiere, cover_path, cover_thumb_path)")
    .eq("achat_id", achatId)
    .order("created_at", { ascending: true });
  if (error) {
    console.error("Error fetching achat_lignes with produits:", error);
    throw error;
  }
  return (data ?? []) as unknown as AchatLigne[];
}

export async function listAchatLignesByAchats(achatIds: string[]) {
  if (achatIds.length === 0) return {} as Record<string, AchatLigne[]>;
  const { data, error } = await supabase
    .from("achat_lignes")
    .select("*, produits(reference, categorie, niveau, matiere, cover_path, cover_thumb_path)")
    .in("achat_id", achatIds);
  if (error) {
    console.error("Error listing achat_lignes by achats:", error);
    throw error;
  }
  const map: Record<string, AchatLigne[]> = {};
  (data ?? []).forEach((l) => {
    const k = l.achat_id;
    if (!map[k]) map[k] = [];
    map[k].push(l as unknown as AchatLigne);
  });
  return map;
}

export async function creerApprovisionnement(input: ApprovisionnementInput) {
  const payload = {
    fournisseur_id: input.fournisseur_id,
    depot_id: input.depot_id,
    date_achat: input.date_achat,
    reference_fournisseur: input.reference_fournisseur ?? null,
    notes: input.notes ?? null,
    idempotency_key: input.idempotency_key ?? null,
    lignes: input.lignes.map((l) => ({
      produit_id: l.produit_id,
      reference_produit: l.reference_produit ?? null,
      designation: l.designation,
      quantite: l.quantite,
      quantite_commandee: l.quantite_commandee ?? null,
      prix_unitaire: l.prix_unitaire,
      remise_pct: l.remise_pct ?? 0,
    })),
  };
  const { data, error } = await callRpc("enregistrer_approvisionnement", {
    _payload: payload,
  });
  if (error) throw error;
  return data as Achat;
}

export async function modifierApprovisionnement(id: string, input: ApprovisionnementInput) {
  const payload = {
    fournisseur_id: input.fournisseur_id,
    depot_id: input.depot_id,
    date_achat: input.date_achat,
    reference_fournisseur: input.reference_fournisseur ?? null,
    notes: input.notes ?? null,
    lignes: input.lignes.map((l) => ({
      produit_id: l.produit_id,
      reference_produit: l.reference_produit ?? null,
      designation: l.designation,
      quantite: l.quantite,
      quantite_commandee: l.quantite_commandee ?? null,
      prix_unitaire: l.prix_unitaire,
      remise_pct: l.remise_pct ?? 0,
    })),
  };
  const { data, error } = await supabase.rpc("modifier_approvisionnement" as never, {
    _achat_id: id,
    _payload: payload,
  } as never);
  if (error) throw error;
  return data as Achat;
}

// ---------------------------------------------------------------------------
// 0149 : commandes fournisseurs et réceptions (multiples, partielles).
// Les vues et RPC ne sont pas encore dans les types générés : appels typés ici.
// ---------------------------------------------------------------------------

export type EtatReceptionCommande = "en_attente" | "partielle" | "complete";

/** Ligne de v_commandes_fournisseurs_suivi : seules les réceptions validées comptent. */
export type CommandeFournisseurSuivi = {
  achat_id: string;
  reference: string;
  date_achat: string;
  fournisseur_id: string | null;
  fournisseur_nom: string | null;
  depot_id: string | null;
  statut: string;
  montant: number;
  reference_fournisseur: string | null;
  quantite_commandee: number;
  quantite_recue: number;
  reste_a_recevoir: number;
  etat_reception: EtatReceptionCommande;
  nb_receptions: number;
};

/** Ligne de v_commande_fournisseur_lignes. */
export type CommandeFournisseurLigne = {
  commande_achat_id: string;
  ligne_id: string;
  produit_id: string;
  reference_produit: string | null;
  designation: string;
  prix_unitaire: number;
  remise_pct: number;
  quantite_commandee: number;
  quantite_recue: number;
  reste_a_recevoir: number;
};

export type ReceptionInput = ApprovisionnementInput & {
  /** Brouillon déjà enregistré à remplacer. */
  achat_id?: string | null;
  commande_achat_id?: string | null;
  /** true : entrée en stock immédiate ; false : brouillon (aucun stock). */
  valider: boolean;
};

const lignesPayload = (lignes: ApprovisionnementLigneInput[]) =>
  lignes.map((l) => ({
    produit_id: l.produit_id,
    reference_produit: l.reference_produit ?? null,
    designation: l.designation,
    quantite: l.quantite,
    quantite_commandee: l.quantite_commandee ?? null,
    prix_unitaire: l.prix_unitaire,
    remise_pct: l.remise_pct ?? 0,
  }));

export async function creerCommandeFournisseur(input: ApprovisionnementInput) {
  const { data, error } = await callRpc("creer_commande_fournisseur", {
    _payload: {
      fournisseur_id: input.fournisseur_id,
      depot_id: input.depot_id,
      date_achat: input.date_achat,
      reference_fournisseur: input.reference_fournisseur ?? null,
      notes: input.notes ?? null,
      idempotency_key: input.idempotency_key ?? null,
      lignes: lignesPayload(input.lignes),
    },
  });
  if (error) throw error;
  return data as Achat;
}

export async function enregistrerReception(input: ReceptionInput) {
  const { data, error } = await callRpc("enregistrer_reception", {
    _payload: {
      achat_id: input.achat_id ?? null,
      commande_achat_id: input.commande_achat_id ?? null,
      fournisseur_id: input.fournisseur_id || null,
      depot_id: input.depot_id || null,
      date_achat: input.date_achat,
      reference_fournisseur: input.reference_fournisseur ?? null,
      notes: input.notes ?? null,
      idempotency_key: input.achat_id ? null : (input.idempotency_key ?? null),
      valider: input.valider,
      lignes: lignesPayload(input.lignes),
    },
  });
  if (error) throw error;
  return data as Achat;
}

export async function validerReception(achatId: string) {
  const { data, error } = await callRpc("valider_reception", { _achat_id: achatId }, { recordId: achatId });
  if (error) throw error;
  return data as Achat;
}

export async function annulerCommandeFournisseur(achatId: string) {
  const { data, error } = await callRpc("annuler_commande_fournisseur", { _achat_id: achatId }, { recordId: achatId });
  if (error) throw error;
  return data as Achat;
}

/** Suivi des commandes fournisseurs ; `ouvertes` : seulement celles qui restent à recevoir. */
export async function listCommandesFournisseursSuivi(opts: { ouvertes?: boolean; ids?: string[] } = {}) {
  if (opts.ids && opts.ids.length === 0) return [] as CommandeFournisseurSuivi[];
  let query = supabase.from("v_commandes_fournisseurs_suivi" as never).select("*");
  if (opts.ouvertes) query = query.eq("statut" as never, "commande" as never).neq("etat_reception" as never, "complete" as never);
  if (opts.ids) query = query.in("achat_id" as never, opts.ids as never);
  const { data, error } = await query.order("date_achat" as never, { ascending: false }).limit(5000);
  if (error) throw error;
  return (data ?? []) as unknown as CommandeFournisseurSuivi[];
}

export async function getCommandeFournisseurLignes(commandeId: string) {
  const { data, error } = await supabase
    .from("v_commande_fournisseur_lignes" as never)
    .select("*")
    .eq("commande_achat_id" as never, commandeId as never);
  if (error) throw error;
  return (data ?? []) as unknown as CommandeFournisseurLigne[];
}

/** Toutes les réceptions (brouillons, validées, annulées) d'une commande, les plus anciennes d'abord. */
export async function listReceptionsDeCommande(commandeId: string) {
  const { data, error } = await supabase
    .from("achats")
    .select("*")
    .eq("commande_achat_id" as never, commandeId as never)
    .order("date_achat", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as unknown as Achat[];
}

/** Données du bon de réception qui ne sont pas sur l'achat : dépôt et commande d'origine. */
export async function loadBonReceptionContexte(achat: Achat): Promise<{ depotNom?: string; commandeReference?: string }> {
  const [depot, commande] = await Promise.all([
    achat.depot_id
      ? supabase.from("depots").select("nom").eq("depot_id", achat.depot_id).maybeSingle()
      : Promise.resolve({ data: null }),
    achat.commande_achat_id
      ? supabase.from("achats").select("reference").eq("achat_id", achat.commande_achat_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const depotNom = (depot.data as { nom?: string } | null)?.nom;
  const commandeReference = (commande.data as { reference?: string } | null)?.reference;
  return { ...(depotNom ? { depotNom } : {}), ...(commandeReference ? { commandeReference } : {}) };
}
