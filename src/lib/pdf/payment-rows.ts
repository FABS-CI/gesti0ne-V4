/**
 * Lignes MONTANT PAYÉ / RESTE À PAYER du récap : uniquement sur une Facture
 * ayant réellement reçu un paiement (> 0,005 FCFA). Jamais sur les autres types.
 */
export function buildPaymentRows(
  docType: string,
  paiement: { montantPaye?: number; montantRetours?: number } | null | undefined,
  totalAPayer: number,
): Array<{ label: string; value: number }> {
  if (docType !== "Facture" || !paiement) return [];
  const paye = Math.max(0, Number(paiement.montantPaye) || 0);
  const retours = Math.max(0, Number(paiement.montantRetours) || 0);
  if (paye <= 0.005 && retours <= 0.005) return [];
  const rows: Array<{ label: string; value: number }> = [];
  if (paye > 0.005) rows.push({ label: "MONTANT PAYÉ", value: paye });
  // Retours validés déduits du reste, affichés à part : jamais comptés comme un paiement.
  if (retours > 0.005) rows.push({ label: "RETOURS VALIDÉS", value: retours });
  rows.push({ label: "RESTE À PAYER", value: Math.max(0, totalAPayer - paye - retours) });
  return rows;
}
