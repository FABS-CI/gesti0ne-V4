import { pgSafe } from "@/lib/postgrest-filter";
import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { requirePermission, McpAccessError } from "../supabase";
import { resteFacture, statutFactureAffiche } from "@/lib/facture-statut";

export default defineTool({
  name: "search",
  title: "Recherche globale",
  description:
    "Recherche transverse : clients, produits, commandes, factures, colis (max 5 par type).",
  inputSchema: {
    query: z.string().min(1),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ query }, ctx) => {
    try {
    const supabase = await requirePermission(ctx, "clients.lire");
    const q = pgSafe(query);
    const like = `%${q}%`;
    const [clients, produits, commandes, factures, colis] = await Promise.all([
      supabase
        .from("clients")
        .select("client_id, reference, nom, ville, telephone")
        .or(`nom.ilike.${like},reference.ilike.${like},telephone.ilike.${like}`)
        .limit(5),
      supabase
        .from("produits")
        .select("produit_id, reference, titre, isbn, prix_vente")
        .or(`titre.ilike.${like},reference.ilike.${like},isbn.ilike.${like}`)
        .limit(5),
      supabase
        .from("commandes")
        .select("commande_id, numero, client_nom, statut, montant_total")
        .or(`numero.ilike.${like},reference.ilike.${like},client_nom.ilike.${like}`)
        .limit(5),
      supabase
        .from("factures")
        .select("facture_id, reference, client_nom, montant_total, montant_paye, statut")
        .or(`reference.ilike.${like},client_nom.ilike.${like}`)
        .limit(5),
      supabase
        .from("colis")
        .select("colis_id, reference, destinataire, statut, ville_destination")
        .or(`reference.ilike.${like},destinataire.ilike.${like}`)
        .limit(5),
    ]);
    // Statut affiché net des retours validés, comme dans l'application.
    const factureRows = factures.data ?? [];
    const retours = new Map<string, number>();
    if (factureRows.length) {
      const { data: ret } = await supabase
        .from("factures_retours_valides")
        .select("facture_id, montant_retours")
        .in("facture_id", factureRows.map((f) => f.facture_id));
      for (const r of ret ?? []) if (r.facture_id) retours.set(r.facture_id, Number(r.montant_retours ?? 0));
    }
    const result = {
      clients: clients.data ?? [],
      produits: produits.data ?? [],
      commandes: commandes.data ?? [],
      factures: factureRows.map((f) => {
        const avecRetours = { ...f, montant_retours: retours.get(f.facture_id) ?? 0 };
        return { ...avecRetours, reste_a_payer: resteFacture(avecRetours), statut_affiche: statutFactureAffiche(avecRetours) };
      }),
      colis: colis.data ?? [],
    };
    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      structuredContent: result,
    };
    } catch (e) {
      if (e instanceof McpAccessError) return { content: [{ type: "text", text: e.message }], isError: true };
      throw e;
    }
  },
});
