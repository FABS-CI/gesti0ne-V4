import { buildEtiquettesPayload } from "@/lib/colisage-helpers";
import { buildEtiquettesPrintHtml } from "@/lib/etiquette-html";
import { printEtiquettes } from "@/lib/print-etiquettes";
import type { BLDetail, ColisRow } from "@/lib/colisage-api";

/**
 * Déclenche l'impression automatique des étiquettes après validation du colisage.
 */
export async function triggerAutoPrintEtiquettes(colis: ColisRow[], bl: BLDetail) {
  const payload = buildEtiquettesPayload(colis, bl);
  if (payload.length === 0) return;

  const html = await buildEtiquettesPrintHtml(payload);
  if (html && html.trim() !== "") {
    printEtiquettes(html, `Étiquettes ${bl.reference}`, "a4-portrait-auto");
  } else {
    console.error("[triggerAutoPrintEtiquettes] HTML vide — aucune donnée d'étiquette");
  }
}
