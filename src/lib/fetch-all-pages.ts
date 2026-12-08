// L'API Supabase plafonne une lecture (1 000 lignes par défaut) : toute lecture qui doit
// tout additionner (soldes, totaux, alertes) passe par fetchAllPages, avec un tri stable
// (.order sur une clé unique) pour que deux pages ne se recouvrent pas.
export const PAGE_SUPABASE = 1000;

export async function fetchAllPages<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += PAGE_SUPABASE) {
    const { data, error } = await page(from, from + PAGE_SUPABASE - 1);
    if (error) throw error;
    all.push(...(data ?? []));
    if ((data?.length ?? 0) < PAGE_SUPABASE) return all;
  }
}
