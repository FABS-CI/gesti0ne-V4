// Libellés du relevé de compte PDF : la colonne RÉFÉRENCE porte déjà la référence
// du document, le libellé n'indique donc que la nature de l'opération.

export function statementLineLabel(type: string | null | undefined): string {
  switch (type) {
    case "Facture":
      return "Facture";
    case "Paiement":
      return "Paiement";
    case "Avoir":
      return "Retour";
    case "Remboursement":
      return "Remboursement";
    default:
      return "";
  }
}
