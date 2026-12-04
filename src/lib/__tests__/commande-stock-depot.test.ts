import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ from: vi.fn(), maybeSingle: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: mocks.from } }));
vi.mock("@/lib/rpc", () => ({ callRpc: vi.fn() }));
import { getStockProduitDepot } from "@/lib/depots-api";

beforeEach(() => {
  vi.resetAllMocks();
  const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: mocks.maybeSingle };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  mocks.from.mockReturnValue(query);
});

describe("stock du dépôt de la commande", () => {
  it("garde 0 au dépôt de sortie même si 500 exemplaires existent ailleurs", async () => {
    mocks.maybeSingle.mockResolvedValueOnce({ data: { quantite: 0 }, error: null });
    mocks.maybeSingle.mockResolvedValueOnce({ data: { stock: 500 }, error: null });
    expect(await getStockProduitDepot("FABS-CI64", "depot-commande", { strictDepot: true })).toBe(0);
    expect(mocks.from).toHaveBeenCalledTimes(1);
  });
  it("une ligne absente du dépôt vaut 0 et ne se replie pas sur le stock global", async () => {
    mocks.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect(await getStockProduitDepot("FABS-CI64", "depot-commande", { strictDepot: true })).toBe(0);
    expect(mocks.from).toHaveBeenCalledTimes(1);
  });
  it("une erreur de lecture ne vaut pas une autorisation de stock", async () => {
    const error = new Error("Lecture refusée");
    mocks.maybeSingle.mockResolvedValueOnce({ data: null, error });
    await expect(getStockProduitDepot("FABS-CI64", "depot-commande", { strictDepot: true })).rejects.toThrow(error);
  });
  it("conserve le comportement des autres écrans qui n’utilisent pas le mode strict", async () => {
    mocks.maybeSingle.mockResolvedValueOnce({ data: { quantite: 0 }, error: null });
    mocks.maybeSingle.mockResolvedValueOnce({ data: { stock: 500 }, error: null });
    expect(await getStockProduitDepot("FABS-CI64", "depot-commande")).toBe(500);
  });
});