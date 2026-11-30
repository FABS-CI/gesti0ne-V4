/**
 * Règle pure : ce qu'on enregistre après un envoi FNE.
 * « accepted » (Certifiée) est réservé à une vraie réponse de l'API DGI ;
 * un envoi sandbox reste « sandbox », sans code DGI, QR, lien ni date de validation.
 */
export type FneSubmitResponse = {
  reference: string;
  token: string;
  balance_sticker?: number;
  source: "sandbox" | "dgi_api";
};

export function buildFneSubmitUpdate(
  resp: FneSubmitResponse,
  settings: { dgi_api_url_prod?: string | null },
) {
  if (resp.source !== "dgi_api") {
    return {
      statut: "sandbox" as const,
      code_dgi: null,
      token: resp.token,
      verification_url: null,
      response_payload: resp as never,
      balance_sticker: null,
      validated_at: null,
      source: "sandbox" as const,
    };
  }
  const prodUrl = (settings.dgi_api_url_prod ?? "").trim();
  return {
    statut: "accepted" as const,
    code_dgi: resp.reference,
    token: resp.token,
    verification_url: prodUrl ? `${prodUrl}/verify/${resp.token}` : null,
    response_payload: resp as never,
    balance_sticker: resp.balance_sticker ?? null,
    validated_at: new Date().toISOString(),
    source: "dgi_api" as const,
  };
}
