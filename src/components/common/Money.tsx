import { formatFCFA } from "@/lib/format";
import { cn } from "@/lib/utils";

export function Money({ value, className, suffix = true }: { value: number | null | undefined; className?: string; suffix?: boolean }) {
  const text = formatFCFA(value, suffix);
  return <span className={cn("tabular-nums text-right whitespace-nowrap", className)} title={formatFCFA(value)}>{text}</span>;
}

