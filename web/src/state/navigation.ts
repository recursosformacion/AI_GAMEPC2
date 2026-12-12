import type { NavigateFunction } from "react-router-dom";
import type { SearchRequest } from "../api/types";
import { pushRecentSearch } from "./recentSearches";

/**
 * Única entrada de búsqueda pública: siempre abre la misma página general.
 * El criterio de compositor se obtiene desde la ficha del compositor, no
 * desde un enrutador de intenciones distinto.
 */
export async function searchAndGo(
  navigate: NavigateFunction,
  payload: SearchRequest,
): Promise<void> {
  pushRecentSearch(payload);
  const query = (payload.query || payload.title || payload.composer || payload.catalogue || "").trim();
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  const queryString = params.toString();
  navigate(queryString ? `/obras?${queryString}` : "/obras");
}
