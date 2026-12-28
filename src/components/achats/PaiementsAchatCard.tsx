import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/hooks/use-permissions";
import {
  annulerPaiementAchat,
  estAchatPayable,
  listPaiementsAchat,
  resteAPayer,
  type Achat,
  type PaiementAchat,
} from "@/lib/achats-api";
import { MODE_PAIEMENT_LABEL } from "@/lib/finances-api";
import { formatDate, formatFCFA } from "@/lib/format";
import { friendlyError } from "@/lib/friendly-error";
import { PayerAchatDialog } from "./PayerAchatDialog";

/** Paiements d'un achat reçu : reste à payer, historique, paiement et annulation. */
export function PaiementsAchatCard({ achat }: { achat: Achat }) {
  const { has } = usePermissions();
  const qc = useQueryClient();
  const [ouvert, setOuvert] = useState(false);
  const [aAnnuler, setAAnnuler] = useState<PaiementAchat | null>(null);
  const [motif, setMotif] = useState("");

  const payable = estAchatPayable(achat.statut);
  const visible = payable || achat.statut === "paye";
  const { data: paiements, error } = useQuery({
    queryKey: ["achat-paiements", achat.achat_id],
    enabled: visible,
    queryFn: () => listPaiementsAchat(achat.achat_id),
  });

  const annuler = useMutation({
    mutationFn: (p: PaiementAchat) => annulerPaiementAchat(p.paiement_achat_id, motif),
    onSuccess: () => {
      toast.success("Paiement annulé : l'écriture est contre-passée.");
      setAAnnuler(null);
      qc.invalidateQueries();
    },
    onError: (e: Error) => toast.error("Annulation refusée", { description: friendlyError(e) }),
  });

  if (!visible) return null;
  const reste = paiements ? resteAPayer(achat.montant, paiements) : null;

  return (
    <Card className="print:hidden">
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">Paiement</CardTitle>
        {payable && !!reste && has("achats.payer") && (
          <Button size="sm" onClick={() => setOuvert(true)}>
            Payer
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {error ? (
          <p className="text-destructive">{friendlyError(error)}</p>
        ) : achat.statut === "paye" ? (
          <p>
            Achat soldé.
            {paiements?.length === 0 && " Aucun détail de paiement enregistré."}
          </p>
        ) : (
          reste !== null && (
            <p>
              Reste à payer : <span className="font-semibold">{formatFCFA(reste)}</span>
            </p>
          )
        )}
        {(paiements ?? []).map((p) => (
          <div
            key={p.paiement_achat_id}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2"
          >
            <p className="min-w-0 text-muted-foreground">
              {formatFCFA(p.montant)} le {formatDate(p.date_paiement)}, par{" "}
              {(MODE_PAIEMENT_LABEL[p.mode_paiement] ?? p.mode_paiement).toLowerCase()}
              {p.reference_reglement && ` (${p.reference_reglement})`}
            </p>
            {has("paiements.annuler") && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setMotif("");
                  setAAnnuler(p);
                }}
              >
                Annuler
              </Button>
            )}
          </div>
        ))}
      </CardContent>

      {ouvert && <PayerAchatDialog achat={achat} onClose={() => setOuvert(false)} />}

      <Dialog open={!!aAnnuler} onOpenChange={(o) => !o && setAAnnuler(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Annuler le paiement</DialogTitle>
            <DialogDescription>
              {aAnnuler &&
                `Paiement de ${formatFCFA(aAnnuler.montant)} du ${formatDate(aAnnuler.date_paiement)}. `}
              L&apos;écriture est contre-passée et le montant redevient à payer.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="paf-motif">Motif de l&apos;annulation (obligatoire)</Label>
            <Textarea id="paf-motif" value={motif} onChange={(e) => setMotif(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAAnnuler(null)}>
              Retour
            </Button>
            <Button
              variant="destructive"
              disabled={motif.trim().length < 3 || annuler.isPending}
              onClick={() => aAnnuler && annuler.mutate(aAnnuler)}
            >
              Annuler le paiement
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
