import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { requirePermission, McpAccessError } from "../supabase";
import { resteFacture, statutFactureAffiche } from "@/lib/facture-statut";

export default defineTool({
  name: "get_facture",
  title: "Détail d'une facture",
  description: "Retourne le détail d'une facture par sa référence ou son id.",
  inputSchema: {
    reference: z.string().optional(),
    facture_id: z.string().uuid().optional(),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ reference, facture_id }, ctx) => {
    try {
    if (!reference && !facture_id) {
      return {
        content: [{ type: "text", text: "Fournir reference ou facture_id." }],
        isError: true,
      };
    }
    const supabase = await requirePermission(ctx, "factures.lire");
    let q = supabase
      .from("factures")
      .select(
        "facture_id, reference, client_id, client_nom, commande_id, date_facture, date_echeance, montant_total, montant_paye, statut",
      )
      .limit(1);
    if (facture_id) q = q.eq("facture_id", facture_id);
    else if (reference) q = q.eq("reference", reference);
    const { data, error } = await q.maybeSingle();
    if (error) return { content: [{ type: "text", text: error.message }], isError: true };
    if (!data) return { content: [{ type: "text", text: "Facture introuvable." }], isError: true };
    // Reste et statut affiché nets des retours validés, comme dans l'application.
    const { data: ret } = await supabase
      .from("factures_retours_valides")
      .select("montant_retours")
      .eq("facture_id", data.facture_id)
      .maybeSingle();
    const avecRetours = { ...data, montant_retours: Number(ret?.montant_retours ?? 0) };
    const facture = {
      ...avecRetours,
      reste_a_payer: resteFacture(avecRetours),
      statut_affiche: statutFactureAffiche(avecRetours),
    };
    return {
      content: [{ type: "text", text: JSON.stringify(facture, null, 2) }],
      structuredContent: { facture },
    };
    } catch (e) {
      if (e instanceof McpAccessError) return { content: [{ type: "text", text: e.message }], isError: true };
      throw e;
    }
  },
});
