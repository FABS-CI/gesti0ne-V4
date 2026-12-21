import { Pin, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSidebarAutoHide } from "@/hooks/use-sidebar-auto-hide";
import { SidebarFooter, SidebarHeader, useSidebar } from "@/components/ui/sidebar";
import { LogoAnimation } from "@/components/auth/LogoAnimation";
import { LOGO_FABS } from "@/components/auth/logo-sources";

export function SidebarBrandHeader({ compact = false }: { compact?: boolean }) {
  const { isMobile, setOpenMobile } = useSidebar();
  const auto = useSidebarAutoHide();
  return (
    <SidebarHeader
      className={cn(
        "relative flex h-14 shrink-0 justify-center border-b border-sidebar-border bg-sidebar",
        compact ? "items-center px-2" : "px-4",
      )}
    >
      <div className={cn("flex items-center gap-3", !compact && "pr-10")}>
        <div className={cn("flex shrink-0 items-center justify-center rounded-md bg-white p-1", compact ? "h-11 w-11" : "h-12 w-[78px]")}>
          <LogoAnimation logo={LOGO_FABS} rapide className="w-full" />
        </div>
        {!compact && (
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-semibold text-sidebar-accent-foreground">
              Éditions FABS-CI
            </p>
            <p className="truncate text-xs text-sidebar-foreground/60">GESTI-one</p>
          </div>
        )}
      </div>

      {isMobile && (
        <button
          type="button"
          aria-label="Fermer le menu"
          onClick={() => setOpenMobile(false)}
          className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <X className="h-5 w-5" strokeWidth={1.75} />
        </button>
      )}
      {!isMobile && !compact && auto?.enabled && (
        <button
          type="button"
          aria-label={auto.pinned ? "Désépingler le menu" : "Épingler le menu"}
          aria-pressed={auto.pinned}
          title={auto.pinned ? "Désépingler le menu" : "Épingler le menu"}
          onClick={auto.togglePinned}
          className={cn(
            "absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md transition-colors",
            "hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
            auto.pinned ? "text-sidebar-primary" : "text-sidebar-foreground/50",
          )}
        >
          <Pin
            className="h-4 w-4 transition-transform duration-200"
            strokeWidth={1.75}
            style={{ transform: auto.pinned ? "rotate(0deg)" : "rotate(45deg)" }}
          />
        </button>
      )}
    </SidebarHeader>
  );
}

/** Signature ÉDITIONS FABS-CI en pied de menu (masquée en rail). */
export function SidebarBrandFooter({ compact = false }: { compact?: boolean }) {
  if (compact) return null;
  return (
    <SidebarFooter className="bg-fabsci-logo-blue px-4 py-3">
      <p className="text-xs leading-4 font-semibold text-fabsci-white">
        © 2026 Éditions FABS-CI. Tous droits réservés.
      </p>
    </SidebarFooter>
  );
}
