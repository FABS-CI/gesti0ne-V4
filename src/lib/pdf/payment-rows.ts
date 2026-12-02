import { computeInvoicePaymentStatus } from "@/lib/factures/payment-status";

/**
 * Lignes MONTANT PAYÉ / RETOURS VALIDÉS / RESTE À PAYER du récap : uniquement sur
 * une Facture ayant réellement reçu un paiement ou un retour validé (> 0,005 FCFA).
 * Jamais sur les autres types. Même calcul que l'écran et la page QR.
 */
export function buildPaymentRows(
  docType: string,
  paiement: { montantPaye?: number; montantRetours?: number } | null | undefined,
  totalAPayer: number,
): Array<{ label: string; value: number }> {
  if (docType !== "Facture" || !paiement) return [];
  const st = computeInvoicePaymentStatus(totalAPayer, paiement.montantPaye, paiement.montantRetours ?? 0);
  if (st.montantPaye <= 0.005 && st.montantRetours <= 0.005) return [];
  const rows: Array<{ label: string; value: number }> = [];
  if (st.montantPaye > 0.005) rows.push({ label: "MONTANT PAYÉ", value: st.montantPaye });
  if (st.montantRetours > 0.005) rows.push({ label: "RETOURS VALIDÉS", value: st.montantRetours });
  rows.push({ label: "RESTE À PAYER", value: st.resteAPayer });
  return rows;
}
