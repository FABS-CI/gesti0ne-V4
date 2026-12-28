import { pgSafe } from "@/lib/postgrest-filter";
import { supabase } from "@/integrations/supabase/client";
import type { Produit } from "@/lib/produits-api";

export type StockMouvement = {
  mouvement_id: string;
  produit_id: string;
  depot_id: string | null;
  type: string;
  quantite: number;
  quantite_entree: number;
  quantite_sortie: number;
  stock_resultant: number;
  motif: string | null;
  origine: string | null;
  document_id: string | null;
  document_reference: string | null;
  document_table: string | null;
  user_id: string | null;
  user_nom: string | null;
  observation: string | null;
  created_at: string;
  depots?: { nom: string; code: string } | null;
};

export type MouvementInput = {
  produit_id: string;
  type: string;
  quantite: number;
  motif?: string | null;
};

export async function listStockProduits(q?: string) {
  // Lit v_produits pour que `stock` soit toujours la somme réelle des dépôts.
  let query = supabase.from("v_produits").select("*").eq("actif", true);
  if (q) query = query.or(`titre.ilike.%${pgSafe(q)}%,reference.ilike.%${pgSafe(q)}%,isbn.ilike.%${pgSafe(q)}%`);
  query = query
    .order("pin_order", { ascending: true })
    .order("niveau_ordre", { ascending: true })
    .order("titre", { ascending: true });
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Produit[];
}

export async function listMouvements(produitId: string) {
  const { data, error } = await supabase
    .from("stock_mouvements")
    .select("*, depots(nom, code)")
    .eq("produit_id", produitId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  return (data ?? []) as unknown as StockMouvement[];
}

export type MouvementFiltres = {
  dateFrom?: string | null;
  dateTo?: string | null;
  depot_id?: string | null;
  type?: string | null;
  origine?: string | null;
  user_id?: string | null;
  q?: string | null;
};

