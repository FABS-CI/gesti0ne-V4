import { Loader2 } from "lucide-react";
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
import type { EditingExercice } from "./exercices-shared";

type Props = {
  editing: EditingExercice | null;
  setEditing: (e: EditingExercice | null) => void;
  onSave: () => void;
  saving: boolean;
};

export function EditExerciceDialog({ editing, setEditing, onSave, saving }: Props) {
  const creation = editing?.exercice_id === null;
  const complet = !!editing?.code.trim() && !!editing.date_debut && !!editing.date_fin;
  const datesInversees = !!editing && complet && editing.date_fin <= editing.date_debut;

  return (
    <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{creation ? "Nouvel exercice" : "Modifier l'exercice"}</DialogTitle>
          <DialogDescription>
            {creation
              ? "L'exercice est créé en préparation, à la suite des exercices existants. Activez-le ensuite pour en faire l'exercice en cours."
              : "Déplacer une date ajuste l'exercice voisin et rattache les pièces concernées au bon exercice."}
          </DialogDescription>
        </DialogHeader>
        {editing && (
          <div className="space-y-3">
            <div>
              <Label htmlFor="exercice-code">Code</Label>
              <Input
                id="exercice-code"
                value={editing.code}
                onChange={(e) => setEditing({ ...editing, code: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="exercice-debut">Date début</Label>
                <Input
                  id="exercice-debut"
                  type="date"
                  value={editing.date_debut}
                  onChange={(e) => setEditing({ ...editing, date_debut: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="exercice-fin">Date fin</Label>
                <Input
                  id="exercice-fin"
                  type="date"
                  value={editing.date_fin}
                  onChange={(e) => setEditing({ ...editing, date_fin: e.target.value })}
                />
              </div>
            </div>
            {datesInversees && (
              <p className="text-sm text-destructive">
                La date de fin doit être après la date de début.
              </p>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setEditing(null)}>
            Annuler
          </Button>
          <Button disabled={saving || !complet || datesInversees} onClick={onSave}>
            {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            {creation ? "Créer l'exercice" : "Enregistrer"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
