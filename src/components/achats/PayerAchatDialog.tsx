import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { listPaiementsAchat, payerAchat, resteAPayer } from "@/lib/achats-api";
import { todayISO } from "@/lib/date-colis-warn";
import { formatDocumentReference } from "@/lib/document-reference";
import { MODES_PAIEMENT } from "@/lib/finances-api";
import { formatFCFA } from "@/lib/format";
import { friendlyError } from "@/lib/friendly-error";

export type AchatAPayer = { achat_id: string; reference: string; montant: number };

/** Monté à l'ouverture seulement : chaque ouverture repart d'un formulaire et d'une clé neufs. */
export function PayerAchatDialog({ achat, onClose }: { achat: AchatAPayer; onClose: () => void }) {
  const qc = useQueryClient();
  const [cle] = useState(() => crypto.randomUUID());
  // null : montant non modifié, on propose le reste à payer.
  const [saisi, setSaisi] = useState<string | null>(null);
  const [date, setDate] = useState(todayISO);
  const [mode, setMode] = useState("");
  const [referenceReglement, setReferenceReglement] = useState("");

  const paiementsQ = useQuery({
    queryKey: ["achat-paiements", achat.achat_id],
    queryFn: () => listPaiementsAchat(achat.achat_id),
  });
  const reste = paiementsQ.data ? resteAPayer(achat.montant, paiementsQ.data) : null;
  const montant = saisi ?? (reste === null ? "" : String(reste));
  const montantNum = Number(montant);
  const depasse = reste !== null && montantNum > reste;
  const dateFuture = date > todayISO();
  const valide = reste !== null && montantNum > 0 && !depasse && !!date && !dateFuture && !!mode;

  const payer = useMutation({
    mutationFn: () =>
      payerAchat({
        achat_id: achat.achat_id,
        montant: montantNum,
        date,
        mode,
        reference_reglement: referenceReglement,
        cle,
      }),
    onSuccess: (r) => {
      toast.success(
        Number(r.reste) > 0
          ? `Paiement enregistré. Reste à payer : ${formatFCFA(Number(r.reste))}.`
          : "Paiement enregistré : l'achat est soldé.",
      );
      onClose();
      // L'achat, le journal, la balance et les tableaux de bord changent.
      qc.invalidateQueries();
    },
    onError: (e: Error) => toast.error("Paiement refusé", { description: friendlyError(e) }),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && !payer.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Payer l&apos;achat {formatDocumentReference(achat.reference)}</DialogTitle>
          <DialogDescription>
            {reste === null
              ? "Calcul du reste à payer…"
              : `Reste à payer : ${formatFCFA(reste)}. L'écriture de règlement est créée automatiquement.`}
          </DialogDescription>
        </DialogHeader>
        {paiementsQ.error && (
          <p className="text-sm text-destructive">{friendlyError(paiementsQ.error)}</p>
        )}
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="paf-montant">Montant (FCFA)</Label>
              <Input
                id="paf-montant"
                type="number"
                min={1}
                max={reste ?? undefined}
                value={montant}
                onChange={(e) => setSaisi(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="paf-date">Date du paiement</Label>
              <Input
                id="paf-date"
                type="date"
                max={todayISO()}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
          </div>
          {depasse && (
            <p className="text-sm text-destructive">Le montant dépasse le reste à payer.</p>
          )}
          {dateFuture && (
            <p className="text-sm text-destructive">La date ne peut pas être dans le futur.</p>
          )}
          <div className="space-y-1">
            <Label htmlFor="paf-mode">Moyen de paiement</Label>
            <Select value={mode} onValueChange={setMode}>
              <SelectTrigger id="paf-mode">
                <SelectValue placeholder="Choisir" />
              </SelectTrigger>
              <SelectContent>
                {MODES_PAIEMENT.map((m) => (
                  <SelectItem key={m.value} value={m.value}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="paf-ref">N° de chèque ou de virement (facultatif)</Label>
            <Input
              id="paf-ref"
              value={referenceReglement}
              onChange={(e) => setReferenceReglement(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={payer.isPending} onClick={onClose}>
            Annuler
          </Button>
          <Button disabled={!valide || payer.isPending} onClick={() => payer.mutate()}>
            {payer.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            Payer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
