// Réception d'une commande fournisseur : quantités commandées et déjà reçues reprises de
// la commande (non modifiables), seule la quantité reçue aujourd'hui se saisit.
import { PackageCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { CommandeFournisseurLigne, CommandeFournisseurSuivi } from "@/lib/achats-api";
import { formatDocumentReference } from "@/lib/document-reference";
import { formatDate, formatFCFA, formatNumber } from "@/lib/format";
import { resteARecevoir } from "@/lib/appro-suivi";

const nf = (n: number) => formatNumber(n);

/** Montant d'une ligne reçue, au prix et à la remise de la commande. */
export const montantLigneRecue = (l: CommandeFournisseurLigne, qte: number) =>
  Math.round(qte * Number(l.prix_unitaire) * (1 - Number(l.remise_pct || 0) / 100) * 100) / 100;

type Props = {
  commandes: CommandeFournisseurSuivi[];
  commandeId: string;
  onCommandeChange: (id: string) => void;
  /** Réception en brouillon déjà rattachée : la commande ne se change plus. */
  commandeVerrouillee?: boolean;
  lignes: CommandeFournisseurLigne[];
  qtes: Record<string, number>;
  onQteChange: (produitId: string, qte: number) => void;
};

export function ReceptionCommandeSection({
  commandes,
  commandeId,
  onCommandeChange,
  commandeVerrouillee,
  lignes,
  qtes,
  onQteChange,
}: Props) {
  const montantTotal = lignes.reduce(
    (s, l) => s + montantLigneRecue(l, qtes[l.produit_id] ?? 0),
    0,
  );
  return (
    <>
      <section className="rounded-md border bg-card p-5 space-y-4">
        <h2 className="text-lg font-semibold">2. Produits commandés et réceptionnés</h2>
        <div className="max-w-xl">
          <Label>Commande fournisseur *</Label>
          <Select
            value={commandeId}
            onValueChange={onCommandeChange}
            disabled={commandeVerrouillee}
          >
            <SelectTrigger>
              <SelectValue placeholder="— Sélectionnez une commande à réceptionner —" />
            </SelectTrigger>
            <SelectContent>
              {commandes.map((c) => (
                <SelectItem key={c.achat_id} value={c.achat_id}>
                  {formatDocumentReference(c.reference)} · {c.fournisseur_nom ?? "—"} ·{" "}
                  {formatDate(c.date_achat)} · reste {nf(c.reste_a_recevoir)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {commandes.length === 0 && !commandeVerrouillee ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Aucune commande fournisseur ne reste à recevoir. Créez d'abord une commande, ou
              choisissez « Approvisionnement direct ».
            </p>
          ) : null}
        </div>

        {lignes.length > 0 ? (
          <>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  lignes.forEach((l) => onQteChange(l.produit_id, Math.max(l.reste_a_recevoir, 0)))
                }
              >
                <PackageCheck className="mr-2 h-4 w-4" /> Tout le reste est reçu
              </Button>
            </div>
            <div className="overflow-x-auto -mx-5 px-5">
              <Table className="min-w-[760px]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">N°</TableHead>
                    <TableHead>Produit</TableHead>
                    <TableHead className="w-32">Référence</TableHead>
                    <TableHead className="text-right w-28">Qté commandée</TableHead>
                    <TableHead className="text-right w-28">Déjà reçue</TableHead>
                    <TableHead className="text-right w-32">Qté reçue *</TableHead>
                    <TableHead className="text-right w-32">Reste à recevoir</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lignes.map((l, i) => {
                    const qte = qtes[l.produit_id] ?? 0;
                    const reste = resteARecevoir(l.quantite_commandee, l.quantite_recue, qte);
                    return (
                      <TableRow key={l.ligne_id}>
                        <TableCell>{i + 1}</TableCell>
                        <TableCell className="font-medium">{l.designation}</TableCell>
                        <TableCell className="font-mono text-xs">
                          {l.reference_produit || "—"}
                        </TableCell>
                        <TableCell className="text-right font-semibold">
                          {nf(l.quantite_commandee)}
                        </TableCell>
                        <TableCell className="text-right text-muted-foreground">
                          {nf(l.quantite_recue)}
                        </TableCell>
                        <TableCell className="text-right">
                          <Input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={Math.max(l.reste_a_recevoir, 0)}
                            aria-label={`Quantité reçue : ${l.designation}`}
                            value={qte || ""}
                            onChange={(e) =>
                              onQteChange(
                                l.produit_id,
                                e.target.value === "" ? 0 : Number(e.target.value),
                              )
                            }
                            className="text-right h-10 w-full min-w-[80px] text-base font-semibold"
                          />
                        </TableCell>
                        <TableCell
                          className={`text-right font-semibold ${reste < 0 ? "text-destructive" : reste === 0 ? "text-success" : ""}`}
                        >
                          {reste < 0 ? `Dépassement : ${nf(-reste)}` : nf(reste)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </>
        ) : null}
      </section>

      {lignes.length > 0 ? (
        <section className="rounded-md border bg-card p-5 space-y-3">
          <h2 className="text-lg font-semibold">4. Informations financières</h2>
          <p className="text-xs text-muted-foreground">
            Prix et remises de la commande. Ces montants restent internes : ils n'apparaissent pas
            sur le bon de réception.
          </p>
          <div className="overflow-x-auto -mx-5 px-5">
            <Table className="min-w-[640px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Produit</TableHead>
                  <TableHead className="text-right">Qté reçue</TableHead>
                  <TableHead className="text-right">Prix d'achat</TableHead>
                  <TableHead className="text-right">Remise (%)</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lignes.map((l) => {
                  const qte = qtes[l.produit_id] ?? 0;
                  return (
                    <TableRow key={l.ligne_id}>
                      <TableCell>{l.designation}</TableCell>
                      <TableCell className="text-right">{nf(qte)}</TableCell>
                      <TableCell className="text-right">
                        {formatFCFA(Number(l.prix_unitaire))}
                      </TableCell>
                      <TableCell className="text-right">
                        {Number(l.remise_pct) > 0 ? `${Number(l.remise_pct).toFixed(2)} %` : "—"}
                      </TableCell>
                      <TableCell className="text-right font-semibold">
                        {formatFCFA(montantLigneRecue(l, qte))}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <div className="flex justify-end border-t pt-3 text-lg font-bold">
            Montant de l'approvisionnement : {formatFCFA(montantTotal)}
          </div>
        </section>
      ) : null}
    </>
  );
}
