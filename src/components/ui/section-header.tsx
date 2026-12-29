import type { ComponentType, ReactNode } from "react";
import { CardHeader, CardTitle } from "@/components/ui/card";

interface SectionHeaderProps {
  icon: ComponentType<{ className?: string }>;
  title: string;
  action?: ReactNode;
}

/**
 * Bandeau de section : icône sur pastille bleu nuit, une seule couleur pour
 * toutes les sections (thème du 09/12/2026 : les couleurs vives sont
 * réservées aux statuts). Utilisé par les formulaires et pages de détail.
 */
export function SectionHeader({ icon: Icon, title, action }: SectionHeaderProps) {
  return (
    <CardHeader className="pl-4 sm:pl-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground">
            <Icon className="h-4 w-4" />
          </span>
          <span className="truncate">{title}</span>
        </CardTitle>
        <div className="flex shrink-0 items-center gap-2 ml-auto">
          {action}
        </div>
      </div>
    </CardHeader>
  );
}
