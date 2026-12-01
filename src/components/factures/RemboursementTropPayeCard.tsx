import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { usePermissions } from "@/hooks/use-permissions";
import { formatDate, formatFCFA } from "@/lib/format";
import { formatDocumentReference } from "@/lib/document-reference";
import { MODES_PAIEMENT, MODE_PAIEMENT_LABEL } from "@/lib/finances-api";
import { friendlyError } from "@/lib/friendly-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Remboursement = {
  remboursement_id: string; reference: string; montant: number;
  date_remboursement: string; mode_paiement: string; notes: string | null;
};

/** Trop-payé d'une facture : affiché seulement s'il existe un excédent ou un remboursement. */
export function RemboursementTropPayeCard({ factureId }: { factureId: string }) {
  const { has } = usePermissions();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [montant, setMontant] = useState("");
  const [date, setDate] = useState("");
  const [mode, setMode] = useState("");
  const [notes, setNotes] = useState("");

  const dispoQ = useQuery({
    queryKey: ["facture-trop-paye", factureId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("facture_trop_paye", { _facture_id: factureId });
      if (error) throw error;
      return Number(data ?? 0);
    },
  });
  const listQ = useQuery({
    queryKey: ["facture-remboursements", factureId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("remboursements_clients")
        .select("remboursement_id, reference, montant, date_remboursement, mode_paiement, notes")
        .eq("facture_id", factureId).eq("statut", "valide")
        .order("date_remboursement");
      if (error) throw error;
      return (data ?? []) as Remboursement[];
    },
  });

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("enregistrer_remboursement_client", {
        _facture_id: factureId, _montant: Number(montant), _date: date, _mode: mode, _notes: notes || undefined,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Remboursement enregistré");
      setOpen(false);
      qc.invalidateQueries({ queryKey: ["facture-trop-paye", factureId] });
      qc.invalidateQueries({ queryKey: ["facture-remboursements", factureId] });
      qc.invalidateQueries({ queryKey: ["clients"] });
      qc.invalidateQueries({ queryKey: ["etat-compte-clients"] });
    },
    onError: (e: Error) => toast.error("Remboursement refusé", { description: friendlyError(e) }),
  });

  const [aAnnuler, setAAnnuler] = useState<Remboursement | null>(null);
  const [motif, setMotif] = useState("");
  const annuler = useMutation({
    mutationFn: async (r: Remboursement) => {
      const { error } = await supabase.rpc("annuler_remboursement_client", {
        _remboursement_id: r.remboursement_id, _motif: motif.trim(),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Remboursement annulé", { description: "L'écriture comptable a été contre-passée." });
      setAAnnuler(null);
      qc.invalidateQueries({ queryKey: ["facture-trop-paye", factureId] });
      qc.invalidateQueries({ queryKey: ["facture-remboursements", factureId] });
      qc.invalidateQueries({ queryKey: ["clients"] });
      qc.invalidateQueries({ queryKey: ["etat-compte-clients"] });
    },
    onError: (e: Error) => toast.error("Annulation refusée", { description: friendlyError(e) }),
  });

  const dispo = dispoQ.data ?? 0;
  const list = listQ.data ?? [];
  if (dispo <= 0 && list.length === 0) return null;

  const montantNum = Number(montant);
  const valide = montantNum > 0 && montantNum <= dispo && !!date && !!mode;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle>Trop-payé</CardTitle>
        {dispo > 0 && has("paiements.valider") && (
          <Button size="sm" onClick={() => { setMontant(String(dispo)); setDate(""); setMode(""); setNotes(""); setOpen(true); }}>
            Rembourser le trop-payé
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {dispo > 0 && (
          <p>Le client a payé <span className="font-semibold">{formatFCFA(dispo)}</span> de plus que cette facture.</p>
        )}
        {list.map((r) => (
          <div key={r.remboursement_id} className="flex items-center justify-between gap-2">
            <p className="text-muted-foreground">
              Remboursé {formatFCFA(r.montant)} le {formatDate(r.date_remboursement)} ({MODE_PAIEMENT_LABEL[r.mode_paiement] ?? r.mode_paiement}) — {formatDocumentReference(r.reference)}
            </p>
            {has("paiements.annuler") && (
              <Button size="sm" variant="outline" onClick={() => { setMotif(""); setAAnnuler(r); }}>
                Annuler
              </Button>
            )}
          </div>
        ))}
      </CardContent>

      <Dialog open={!!aAnnuler} onOpenChange={(o) => { if (!o) setAAnnuler(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Annuler le remboursement {aAnnuler ? formatDocumentReference(aAnnuler.reference) : ""}</DialogTitle>
            <DialogDescription>
              {aAnnuler ? formatFCFA(aAnnuler.montant) : ""} redeviendront un trop-payé du client. L'écriture comptable sera
              contre-passée (pas supprimée). Cette annulation est définitive.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="rmb-motif">Motif de l'annulation</Label>
            <Textarea id="rmb-motif" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Ex. : erreur de montant, remboursement non effectué" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAAnnuler(null)}>Fermer</Button>
            <Button
              variant="destructive"
              disabled={motif.trim().length < 3 || annuler.isPending}
              onClick={() => aAnnuler && annuler.mutate(aAnnuler)}
            >
              Annuler le remboursement
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rembourser le trop-payé</DialogTitle>
            <DialogDescription>Maximum : {formatFCFA(dispo)}. Le solde du client augmentera du montant rendu.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="rmb-montant">Montant (FCFA)</Label>
              <Input id="rmb-montant" type="number" min={1} max={dispo} value={montant} onChange={(e) => setMontant(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rmb-date">Date du remboursement</Label>
              <Input id="rmb-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Moyen</Label>
              <Select value={mode} onValueChange={setMode}>
                <SelectTrigger aria-label="Moyen"><SelectValue placeholder="Choisir" /></SelectTrigger>
                <SelectContent>
                  {MODES_PAIEMENT.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rmb-notes">Note (facultatif)</Label>
              <Textarea id="rmb-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Annuler</Button>
            <Button disabled={!valide || save.isPending} onClick={() => save.mutate()}>Enregistrer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
