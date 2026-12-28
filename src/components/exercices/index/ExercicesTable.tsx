import { formatDate } from "@/lib/format";
import { CalendarCheck, Lock, LockOpen, Pencil } from "lucide-react";
import { StatusPill, type StatusTone } from "@/components/common/StatusPill";
import { ListCard } from "@/components/common/list/ListParts";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ExerciceStatut } from "@/contexts/ExerciceContext";
import { estClos, libelleStatut, type EditingExercice } from "./exercices-shared";

const STATUT_TONE: Record<ExerciceStatut, StatusTone> = {
  preparation: "neutral",
  actif: "success",
  cloture_en_cours: "warning",
  cloture: "info",
  archive: "neutral",
};

type Exercice = {
  exercice_id: string;
  code: string;
  date_debut: string;
  date_fin: string;
  statut: ExerciceStatut;
  is_actif: boolean;
};

type Props = {
  exercices: Exercice[];
  canModifier: boolean;
  canCloturer: boolean;
  onEdit: (e: EditingExercice) => void;
  onPreviewCloture: (id: string) => void;
  /** Exercice à rendre « en cours » (confirmation demandée ensuite). */
  onActiver: (e: { exercice_id: string; code: string }) => void;
  /** Exercice clôturé à rouvrir (motif demandé ensuite). */
  onRouvrir: (e: { exercice_id: string; code: string }) => void;
};

export function ExercicesTable({
  exercices,
  canModifier,
  canCloturer,
  onEdit,
  onPreviewCloture,
  onActiver,
  onRouvrir,
}: Props) {
  return (
    <ListCard>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Code</TableHead>
            <TableHead>Période</TableHead>
            <TableHead>Statut</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {exercices.map((ex) => (
            <TableRow key={ex.exercice_id}>
              <TableCell className="font-semibold">{ex.code}</TableCell>
              <TableCell className="text-sm">
                {formatDate(ex.date_debut)} → {formatDate(ex.date_fin)}
              </TableCell>
              <TableCell>
                <StatusPill tone={ex.is_actif ? "success" : (STATUT_TONE[ex.statut] ?? "neutral")}>
                  {libelleStatut(ex.statut)}
                  {ex.is_actif && " · en cours"}
                </StatusPill>
              </TableCell>
              <TableCell className="text-right">
                <div className="flex justify-end gap-2">
                  {canModifier && !estClos(ex.statut) && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        onEdit({
                          exercice_id: ex.exercice_id,
                          code: ex.code,
                          date_debut: ex.date_debut,
                          date_fin: ex.date_fin,
                        })
                      }
                    >
                      <Pencil className="mr-1 h-3.5 w-3.5" />
                      Modifier
                    </Button>
                  )}
                  {canModifier && !ex.is_actif && !estClos(ex.statut) && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onActiver({ exercice_id: ex.exercice_id, code: ex.code })}
                    >
                      <CalendarCheck className="mr-1 h-3.5 w-3.5" />
                      Activer
                    </Button>
                  )}
                  {/* Un exercice rouvert n'est plus l'exercice en cours : il doit pouvoir être refermé. */}
                  {(ex.is_actif || ex.statut !== "preparation") &&
                    !estClos(ex.statut) &&
                    canCloturer && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onPreviewCloture(ex.exercice_id)}
                      >
                        <Lock className="mr-1 h-3.5 w-3.5" />
                        Aperçu clôture
                      </Button>
                    )}
                  {estClos(ex.statut) && canCloturer && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onRouvrir({ exercice_id: ex.exercice_id, code: ex.code })}
                    >
                      <LockOpen className="mr-1 h-3.5 w-3.5" />
                      Rouvrir
                    </Button>
                  )}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </ListCard>
  );
}
