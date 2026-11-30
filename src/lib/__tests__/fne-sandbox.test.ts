import { describe, expect, it } from "vitest";
import { buildFneSubmitUpdate } from "@/lib/fne/submit-rules";
import { assertFneRowRefundable, type FneRowForRefund } from "@/lib/fne/dgi-refund-rules";
import { STATUT_FNE_LABEL, STATUT_FNE_COLOR } from "@/lib/fne/types";

describe("envoi FNE en sandbox", () => {
  const resp = { reference: "TEST-ABC", token: "tok", source: "sandbox" as const };
  it("enregistre 'sandbox' sans code DGI, QR, lien ni validation", () => {
    const u = buildFneSubmitUpdate(resp, { dgi_api_url_prod: "https://api.dgi.gouv.ci/ws" });
    expect(u.statut).toBe("sandbox");
    expect(u.statut).not.toBe("accepted");
    expect(u.code_dgi).toBeNull();
    expect(u.verification_url).toBeNull();
    expect(u.validated_at).toBeNull();
  });
  it("une vraie réponse DGI est 'accepted' avec l'URL de production", () => {
    const u = buildFneSubmitUpdate(
      { reference: "R1", token: "t", source: "dgi_api" },
      { dgi_api_url_prod: "https://prod" },
    );
    expect(u.statut).toBe("accepted");
    expect(u.verification_url).toBe("https://prod/verify/t");
    expect(buildFneSubmitUpdate({ reference: "R1", token: "t", source: "dgi_api" }, {}).verification_url).toBeNull();
  });
});

describe("badge sandbox", () => {
  it("n'affiche jamais « Certifiée » ni du vert", () => {
    expect(STATUT_FNE_LABEL.sandbox).toBe("Test — non certifiée");
    expect(STATUT_FNE_LABEL.sandbox).not.toMatch(/Certifiée$/);
    expect(STATUT_FNE_COLOR.sandbox).not.toBe(STATUT_FNE_COLOR.accepted);
  });
});

describe("avoir", () => {
  const base: FneRowForRefund = {
    fne_id: "f", facture_id: "x", reference: "FAC-1", statut: "accepted", code_dgi: "C",
    invoice_type: "sale", parent_fne_id: null, source: "dgi_api", items: [], response_payload: null,
  };
  const msg = "Avoir impossible : la facture n'a pas été certifiée par la DGI";
  it("refusé sur une facture 'sandbox'", () => {
    expect(() => assertFneRowRefundable({ ...base, statut: "sandbox", source: "sandbox", code_dgi: null })).toThrow(msg);
  });
  it("refusé sur une ancienne facture 'accepted' venant du sandbox", () => {
    expect(() => assertFneRowRefundable({ ...base, source: "sandbox" })).toThrow(msg);
  });
  it("accepté sur une facture certifiée par l'API DGI", () => {
    expect(() => assertFneRowRefundable(base)).not.toThrow();
  });
});
