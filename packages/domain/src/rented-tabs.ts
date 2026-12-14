/**
 * client 14/12: the «Rented» sheet is split into tabs at the bottom, like the client's own Excel — Rented New Cairo,
 * Rented Sheraton, Rented Zayed, Rented Clinic… Manar adds, renames and removes them. A tab takes the rented units in
 * its areas; Manar can put a unit in a tab by hand (a clinic, or an area no tab has), which wins over its area.
 * The API's query does the same (inventory.repository `inRentedTab`).
 */
export interface RentedTabRule { id: string; areas: readonly string[] }

/** The tab a rented unit shows under, or null (none of the tabs). The first tab listing its area wins. */
export function rentedTabOf(u: { area: string; rentedTabId: string | null }, tabs: readonly RentedTabRule[]): string | null {
  if (u.rentedTabId && tabs.some((t) => t.id === u.rentedTabId)) return u.rentedTabId;
  return tabs.find((t) => t.areas.includes(u.area))?.id ?? null;
}
