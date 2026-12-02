import { describe, it, expect, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { computeInvoicePaymentStatus } from "@/lib/factures/payment-status";
import { resteFacture } from "@/lib/facture-reste";
import { buildPaymentRows } from "@/lib/pdf/payment-rows";
import { computeRecuSoldes, type AllocationRecu } from "@/lib/paiements/recu-solde";
import { computeSoldeClient, factureCompteDansSolde } from "@/lib/pdf/etat-compte-solde";
import { invalidateFacture, invalidateRetour } from "@/lib/cache-invalidation";

/**
 * Audit du 02/12/2026 (phase 2) : une même opération doit donner le même
 * résultat sur l'écran, le PDF, la page QR, le relevé et « Solder la facture ».
 */

describe("reste à payer unique (écran = PDF = page QR = Solder)", () => {
  const cas = [
    { nom: "facture sans paiement", total: 500_000, paye: 0, retours: 0, reste: 500_000, statut: "NON PAYÉE" },
    { nom: "paiement partiel", total: 500_000, paye: 200_000, retours: 0, reste: 300_000, statut: "PARTIELLEMENT PAYÉE" },
    { nom: "paiement total", total: 500_000, paye: 500_000, retours: 0, reste: 0, statut: "PAYÉE" },
    { nom: "trop-perçu", total: 812_000, paye: 870_000, retours: 0, reste: 0, statut: "PAYÉE" },
    { nom: "paiement + retour qui solde", total: 500_000, paye: 400_000, retours: 100_000, reste: 0, statut: "PAYÉE" },
    { nom: "retour sans paiement", total: 500_000, paye: 0, retours: 100_000, reste: 400_000, statut: "NON PAYÉE" },
    { nom: "facture avec transport (total stocké)", total: 372_000 + 60_000, paye: 372_000, retours: 0, reste: 60_000, statut: "PARTIELLEMENT PAYÉE" },
  ] as const;

  for (const c of cas) {
    it(c.nom, () => {
      const st = computeInvoicePaymentStatus(c.total, c.paye, c.retours);
      expect(st.resteAPayer).toBe(c.reste);
      expect(st.statut).toBe(c.statut);
      // L'écran (resteFacture) donne exactement le même reste que le PDF et la page QR.
      expect(resteFacture({ montant_total: c.total, montant_paye: c.paye, montant_retours: c.retours })).toBe(c.reste);
      // Le récap du PDF affiche le même reste.
      const rows = buildPaymentRows("Facture", { montantPaye: c.paye, montantRetours: c.retours }, c.total);
      if (c.paye > 0 || c.retours > 0) expect(rows.at(-1)).toEqual({ label: "RESTE À PAYER", value: c.reste });
      else expect(rows).toEqual([]);
    });
  }

  it("le PDF affiche la ligne des retours validés quand il y en a", () => {
    expect(buildPaymentRows("Facture", { montantPaye: 400_000, montantRetours: 100_000 }, 500_000)).toEqual([
      { label: "MONTANT PAYÉ", value: 400_000 },
      { label: "RETOURS VALIDÉS", value: 100_000 },
      { label: "RESTE À PAYER", value: 0 },
    ]);
  });

  it("jamais de lignes de paiement sur un autre document qu'une facture", () => {
    expect(buildPaymentRows("Proforma", { montantPaye: 1000 }, 5000)).toEqual([]);
  });
});

describe("reçu de paiement : solde avant / après (reçu téléchargé = reçu QR)", () => {
  const alloc = (paiement_id: string, montant: number, date: string, created: string, statut = "valide"): AllocationRecu => ({
    paiement_id, montant, statut, date_paiement: date, created_at: created,
  });

  it("premier paiement partiel", () => {
    const r = computeRecuSoldes({
      totalFacture: 500_000,
      paiement: { paiement_id: "P1", date_paiement: "2026-03-01", created_at: "2026-03-01T10:00:00Z", montant: 200_000 },
      allocations: [alloc("P1", 200_000, "2026-03-01", "2026-03-01T10:00:00Z")],
      retours: [],
    });
    expect(r).toMatchObject({ balanceBefore: 500_000, montantAffecte: 200_000, balanceAfter: 300_000 });
  });

  it("paiement qui solde après un paiement antérieur", () => {
    const r = computeRecuSoldes({
      totalFacture: 500_000,
      paiement: { paiement_id: "P2", date_paiement: "2026-03-10", created_at: "2026-03-10T09:00:00Z", montant: 300_000 },
      allocations: [
        alloc("P1", 200_000, "2026-03-01", "2026-03-01T10:00:00Z"),
        alloc("P2", 300_000, "2026-03-10", "2026-03-10T09:00:00Z"),
      ],
      retours: [],
    });
    expect(r).toMatchObject({ balanceBefore: 300_000, balanceAfter: 0 });
  });

  it("paiement antérieur réparti sur plusieurs factures : seule sa part sur CETTE facture compte", () => {
    // P1 = 1 000 000 réparti : 150 000 sur cette facture, le reste ailleurs.
    const r = computeRecuSoldes({
      totalFacture: 400_000,
      paiement: { paiement_id: "P2", date_paiement: "2026-04-01", created_at: "2026-04-01T08:00:00Z", montant: 250_000 },
      allocations: [
        alloc("P1", 150_000, "2026-03-15", "2026-03-15T08:00:00Z"),
        alloc("P2", 250_000, "2026-04-01", "2026-04-01T08:00:00Z"),
      ],
      retours: [],
    });
    // Ancien calcul : 400 000 − 1 000 000 → faux. Nouveau : 400 000 − 150 000.
    expect(r).toMatchObject({ dejaPayeAvant: 150_000, balanceBefore: 250_000, balanceAfter: 0 });
  });

  it("paiement courant réparti : le solde après déduit seulement la part affectée", () => {
    const r = computeRecuSoldes({
      totalFacture: 300_000,
      paiement: { paiement_id: "P1", date_paiement: "2026-05-01", created_at: "2026-05-01T08:00:00Z", montant: 900_000 },
      allocations: [alloc("P1", 100_000, "2026-05-01", "2026-05-01T08:00:00Z")],
      retours: [],
    });
    expect(r).toMatchObject({ balanceBefore: 300_000, montantAffecte: 100_000, balanceAfter: 200_000 });
  });

  it("un paiement annulé antérieur n'est pas compté", () => {
    const r = computeRecuSoldes({
      totalFacture: 500_000,
      paiement: { paiement_id: "P2", date_paiement: "2026-03-10", created_at: null, montant: 100_000 },
      allocations: [alloc("P1", 200_000, "2026-03-01", "2026-03-01T10:00:00Z", "annule")],
      retours: [],
    });
    expect(r.balanceBefore).toBe(500_000);
  });

  it("même date : seul le paiement créé avant est antérieur", () => {
    const r = computeRecuSoldes({
      totalFacture: 500_000,
      paiement: { paiement_id: "P2", date_paiement: "2026-03-01", created_at: "2026-03-01T12:00:00Z", montant: 100_000 },
      allocations: [
        alloc("P1", 200_000, "2026-03-01", "2026-03-01T10:00:00Z"),
        alloc("P3", 50_000, "2026-03-01", "2026-03-01T15:00:00Z"),
      ],
      retours: [],
    });
    expect(r.dejaPayeAvant).toBe(200_000);
  });

  it("retour validé avant le paiement déduit du solde avant ; retour postérieur ou en attente ignoré", () => {
    const r = computeRecuSoldes({
      totalFacture: 500_000,
      paiement: { paiement_id: "P1", date_paiement: "2026-06-10", created_at: null, montant: 100_000 },
      allocations: [],
      retours: [
        { montant: 50_000, statut: "valide", date_retour: "2026-06-01" },
        { montant: 70_000, statut: "en_attente", date_retour: "2026-06-02" },
        { montant: 30_000, statut: "valide", date_retour: "2026-06-20" },
      ],
    });
    expect(r).toMatchObject({ retoursAvant: 50_000, balanceBefore: 450_000, balanceAfter: 350_000 });
  });

  it("ancien paiement sans affectation enregistrée : son montant entier va sur la facture", () => {
    const r = computeRecuSoldes({
      totalFacture: 500_000,
      paiement: { paiement_id: "P1", date_paiement: "2026-01-05", created_at: null, montant: 500_000 },
      allocations: [],
      retours: [],
    });
    expect(r).toMatchObject({ balanceBefore: 500_000, balanceAfter: 0 });
  });
});

describe("solde client : factures annulées exclues partout", () => {
  it("annulée, annule et avoir ne comptent pas ; les autres statuts comptent", () => {
    expect(factureCompteDansSolde("annulee")).toBe(false);
    expect(factureCompteDansSolde("ANNULE")).toBe(false);
    expect(factureCompteDansSolde("avoir")).toBe(false);
    for (const s of ["impayee", "partielle", "payee", null, undefined, ""]) expect(factureCompteDansSolde(s)).toBe(true);
  });

  it("recalcul du solde : facture − paiement − retour + remboursement, sans la facture annulée", () => {
    const factures = [
      { reference: "F1", date_facture: "2026-02-01", montant_total: 500_000, statut: "partielle" },
      { reference: "F2", date_facture: "2026-02-05", montant_total: 300_000, statut: "annulee" },
    ].filter((f) => factureCompteDansSolde(f.statut));
    const r = computeSoldeClient({
      clientId: "c",
      factures,
      paiements: [
        { reference: "P1", date_paiement: "2026-02-10", montant: 450_000, statut: "valide" },
        { reference: "P2", date_paiement: "2026-02-11", montant: 99_000, statut: "annule" },
      ],
      avoirs: [{ reference: "R1", date_retour: "2026-02-12", montant: 100_000, statut: "valide" }],
      remboursements: [{ reference: "RMB1", date_remboursement: "2026-02-20", montant: 50_000, statut: "valide" }],
    });
    // 500 000 − 450 000 − 100 000 + 50 000 = 0 ; la facture annulée (300 000) et le paiement annulé ne comptent pas.
    expect(r.solde).toBe(0);
  });
});

describe("actualisation des écrans après une opération", () => {
  const cles = (fn: (qc: any) => void) => {
    const keys: string[] = [];
    fn({ invalidateQueries: ({ queryKey }: { queryKey: unknown[] }) => keys.push(JSON.stringify(queryKey)) });
    return keys;
  };

  it("paiement ou remboursement : fiche facture, fiche client, état de compte, débiteurs, relevé, tableaux de bord", () => {
    const keys = cles((qc) => invalidateFacture(qc, { factureId: "F1", clientId: "C1" }));
    for (const k of [
      '["facture","F1"]',
      '["facture-trop-paye","F1"]',
      '["client","C1"]',
      '["releve-client","C1"]',
      '["clients-debiteurs"]',
      '["etat-compte"]',
      '["factures"]',
    ]) expect(keys).toContain(k);
  });

  it("retour validé : toutes les fiches facture recalculent leur reste", () => {
    const keys = cles((qc) => invalidateRetour(qc, { clientId: "C1" }));
    for (const k of ['["facture"]', '["facture-retours"]', '["clients-debiteurs"]', '["etat-compte"]']) expect(keys).toContain(k);
  });
});
