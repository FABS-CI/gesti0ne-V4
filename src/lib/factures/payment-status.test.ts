import { describe, expect, it } from "vitest";
import { computeInvoicePaymentStatus } from "./payment-status";

describe("computeInvoicePaymentStatus avec retours validés", () => {
  it("facture couverte par paiements + retour : PAYÉE, reste 0 (|FC|26|106)", () => {
    const s = computeInvoicePaymentStatus(2_509_000, 2_470_000, 39_000);
    expect(s).toMatchObject({ montantPaye: 2_470_000, montantRetours: 39_000, resteAPayer: 0, statut: "PAYÉE" });
  });
  it("retour partiel : le reste déduit le retour, le statut reste partiel", () => {
    expect(computeInvoicePaymentStatus(100_000, 20_000, 30_000)).toMatchObject({ resteAPayer: 50_000, statut: "PARTIELLEMENT PAYÉE" });
  });
  it("retour partiel sans paiement : NON PAYÉE", () => {
    expect(computeInvoicePaymentStatus(100_000, 0, 30_000)).toMatchObject({ resteAPayer: 70_000, statut: "NON PAYÉE" });
  });
  it("sans retour : inchangé", () => {
    expect(computeInvoicePaymentStatus(1_000, 400)).toMatchObject({ montantRetours: 0, resteAPayer: 600, statut: "PARTIELLEMENT PAYÉE" });
  });
});
