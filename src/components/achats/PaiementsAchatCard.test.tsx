import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Achat } from "@/lib/achats-api";

const { rpc, etat } = vi.hoisted(() => ({
  rpc: vi.fn(),
  etat: { paiements: [] as unknown[], droits: ["achats.payer", "paiements.annuler"] },
}));
vi.mock("@/lib/rpc", () => ({ callRpc: rpc }));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ has: (c: string) => etat.droits.includes(c) }),
}));
vi.mock("@/integrations/supabase/client", () => {
  const q = {
    select: () => q,
    eq: () => q,
    order: () => q,
    then: (ok: (r: unknown) => unknown) =>
      Promise.resolve({ data: etat.paiements, error: null }).then(ok),
  };
  return { supabase: { from: () => q } };
});

import { PaiementsAchatCard } from "./PaiementsAchatCard";

const achat = (statut: string) =>
  ({ achat_id: "a1", reference: "ACH-2026-00001", montant: 1000, statut }) as Achat;
const afficher = (statut = "recu") =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PaiementsAchatCard achat={achat(statut)} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: { reference: "PAF-1", reste: 0 }, error: null });
  etat.droits = ["achats.payer", "paiements.annuler"];
  etat.paiements = [
    {
      paiement_achat_id: "p1",
      reference: "PAF-0",
      montant: 400,
      date_paiement: "2026-12-01",
      mode_paiement: "especes",
      reference_reglement: null,
    },
  ];
});
afterEach(cleanup);

describe("paiement d'un achat", () => {
  it("propose le reste à payer et refuse plus, ou sans moyen de paiement", async () => {
    afficher();
    fireEvent.click(await screen.findByRole("button", { name: "Payer" }));
    const montant = (await screen.findByLabelText("Montant (FCFA)")) as HTMLInputElement;
    await waitFor(() => expect(montant.value).toBe("600"));
    fireEvent.change(montant, { target: { value: "601" } });
    expect(screen.getByText(/dépasse le reste à payer/)).toBeTruthy();
    const boutons = screen.getAllByRole("button", { name: "Payer" }) as HTMLButtonElement[];
    expect(boutons.at(-1)!.disabled).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("annule un paiement avec son motif", async () => {
    afficher("paye");
    expect(await screen.findByText(/Achat soldé/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Payer" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Annuler" }));
    fireEvent.change(screen.getByLabelText(/Motif/), { target: { value: " doublon " } });
    fireEvent.click(screen.getByRole("button", { name: "Annuler le paiement" }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("annuler_paiement_achat", {
        _paiement_achat_id: "p1",
        _motif: "doublon",
      }),
    );
  });

  it("sans droit, aucun bouton ; achat non reçu, rien", async () => {
    etat.droits = [];
    const { container, unmount } = afficher();
    expect(await screen.findByText(/Reste à payer/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    unmount();
    expect(afficher("commande").container.textContent).toBe("");
    expect(container).toBeTruthy();
  });
});
