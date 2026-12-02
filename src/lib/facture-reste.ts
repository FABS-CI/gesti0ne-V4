import { supabase } from "@/integrations/supabase/client";

/** Reste à payer d'une facture : total − payé − retours validés rattachés (comme le solde client). */
export function resteFacture(f: { montant_total?: unknown; montant_paye?: unknown; montant_retours?: unknown }): number {
  const r = Number(f.montant_total ?? 0) - Number(f.montant_paye ?? 0) - Number(f.montant_retours ?? 0);
  return Number.isFinite(r) ? Math.max(0, r) : 0;
}

/** Ajoute `montant_retours` aux factures (lots de 200), sans modifier les données. */
export async function attachRetoursFactures<T extends { facture_id: string }>(factures: T[]): Promise<(T & { montant_retours: number })[]> {
  const ids = [...new Set(factures.map((f) => f.facture_id).filter(Boolean))];
  const map = new Map<string, number>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase.from("factures_retours_valides").select("facture_id, montant_retours").in("facture_id", ids.slice(i, i + 200));
    if (error) throw error;
    for (const r of data ?? []) if (r.facture_id) map.set(r.facture_id, Number(r.montant_retours ?? 0));
  }
  return factures.map((f) => ({ ...f, montant_retours: map.get(f.facture_id) ?? 0 }));
}

/**
 * Statut affiché d'une facture : « payée » quand paiements + retours validés couvrent
 * tout le montant, même si le statut enregistré (calculé sur les seuls paiements) est
 * « partielle » ou « impayée ». Affichage seulement : la donnée n'est pas modifiée.
 */
export function statutFactureAffiche(f: { statut: string; montant_total?: unknown; montant_paye?: unknown; montant_retours?: unknown }): string {
  if ((f.statut === "partielle" || f.statut === "impayee") && Number(f.montant_retours ?? 0) > 0 && resteFacture(f) === 0) return "payee";
  return f.statut;
}

/**
 * Identifiants des factures enregistrées « impayée »/« partielle » mais entièrement
 * couvertes par paiements + retours validés (affichées « Payée »). Sert aux onglets
 * de statut de la liste des factures. Lecture seule.
 */
export async function facturesCouvertesParRetours(): Promise<string[]> {
  const { data, error } = await supabase.from("factures_retours_valides").select("facture_id, montant_retours").gt("montant_retours", 0);
  if (error) throw error;
  const retours = new Map<string, number>();
  for (const r of data ?? []) if (r.facture_id) retours.set(r.facture_id, Number(r.montant_retours ?? 0));
  const ids = [...retours.keys()];
  const couvertes: string[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data: rows, error: err } = await supabase
      .from("factures")
      .select("facture_id, statut, montant_total, montant_paye")
      .in("facture_id", ids.slice(i, i + 200))
      .in("statut", ["impayee", "partielle"]);
    if (err) throw err;
    for (const f of rows ?? []) {
      if (statutFactureAffiche({ ...f, montant_retours: retours.get(f.facture_id) ?? 0 }) === "payee") couvertes.push(f.facture_id);
    }
  }
  return couvertes;
}
