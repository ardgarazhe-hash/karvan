type Page = { data: any[] | null; error: { message: string } | null; count?: number | null };

/** Ask for the count in select(), so allRows() knows when it has everything. */
export const counted = { count: 'exact' } as const;

/**
 * Loads a whole list. The database returns at most 1000 rows per request and does not say that it left some out.
 * The query needs a fixed order that ends with a unique column, and select(..., counted).
 */
export async function allRows(query: () => { range: (from: number, to: number) => PromiseLike<Page> }): Promise<{ data: any[] | null; error: { message: string } | null }> {
  const rows: any[] = [];
  const seen = new Set<string>();
  for (let from = 0; ;) {
    const r = await query().range(from, from + 999);
    if (r.error) return { data: null, error: r.error };
    const page = r.data || [];
    // A record added in the meantime moves the others down: none is kept twice.
    for (const row of page) if (!row.id || !seen.has(row.id)) { seen.add(row.id); rows.push(row); }
    from += page.length;
    if (!page.length || (r.count != null && from >= r.count)) return { data: rows, error: null };
  }
}
