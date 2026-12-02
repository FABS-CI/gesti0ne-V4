import { supabase } from "@/integrations/supabase/client";
import { computeInvoicePaymentStatus } from "@/lib/factures/payment-status";

/**
 * Reste à payer d'une facture : total − payé − retours validés rattachés.
 * Même calcul que le PDF, la page QR et « Solder la facture » (computeInvoicePaymentStatus).
 */
export function resteFacture(f: { montant_total?: unknown; montant_paye?: unknown; montant_retours?: unknown }): number {
  return computeInvoicePaymentStatus(f.montant_total, f.montant_paye, f.montant_retours).resteAPayer;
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
