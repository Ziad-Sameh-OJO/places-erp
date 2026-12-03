/**
 * Client 2/12 (Ahmed Ashraf): wherever money is paid or received, an account shows with its parents, codes kept —
 * «21103 عمولة مبيعات مستحقة › 2110301 عبدالله سليم» — so a person's sub-account isn't read without what it's under.
 */
export interface ChartNode { readonly code: string; readonly name: string; readonly children: readonly ChartNode[] }
export interface ChartAccount { readonly code: string; readonly name: string }

/** Each account's code → its parents, nearest last, at most `keep` of them (the top levels say little: «الخصوم»). */
export function parentsByCode(roots: readonly ChartNode[], keep = 2): Map<string, ChartAccount[]> {
  const out = new Map<string, ChartAccount[]>();
  const walk = (nodes: readonly ChartNode[], up: ChartAccount[]) => {
    for (const n of nodes) {
      out.set(n.code, up.slice(-keep));
      walk(n.children, [...up, { code: n.code, name: n.name }]);
    }
  };
  walk(roots, []);
  return out;
}

/** «21103 عمولة مبيعات مستحقة › 2110301 عبدالله سليم»; `name` lets the caller translate each name. */
export function accountWithParents(a: ChartAccount, parents: ReadonlyMap<string, readonly ChartAccount[]>, name: (s: string) => string = (s) => s): string {
  return [...(parents.get(a.code) ?? []), a].map((x) => `${x.code} ${name(x.name)}`).join(" › ");
}
