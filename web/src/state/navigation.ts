import type { NavigateFunction } from "react-router-dom";
import { apiClient } from "../api/ApiClient";
import type { IntentResponse, SearchRequest } from "../api/types";
import { pushRecentSearch } from "./recentSearches";
import { useSearches } from "./searches";

// Búsquedas de repertorio anónimo/tradicional: el texto libre devuelve muy pocos
// resultados (el índice full-text no cubre los 86k de «Anónimo»); se traducen a un filtro
// por compositor, que sí los devuelve todos.
const PSEUDO_COMPOSERS: Record<string, string> = {
  anonimo: "Anónimo",
  "anónimo": "Anónimo",
  anonima: "Anónimo",
  "anónima": "Anónimo",
  anonymous: "Anónimo",
  anon: "Anónimo",
  tradicional: "Tradicional",
  traditional: "Tradicional",
  traditionell: "Tradicional",
  popular: "Tradicional",
  populares: "Tradicional",
  folk: "Tradicional",
  desconocido: "Desconocido",
  desconocida: "Desconocido",
  unknown: "Desconocido",
  varios: "Varios",
  various: "Varios",
};

function pseudoComposerLabel(query: string): string | null {
  return PSEUDO_COMPOSERS[query.trim().toLowerCase()] ?? null;
}

function normalizeComposerName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function editDistance(a: string, b: string): number {
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j += 1) rows[0]![j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    const previous = rows[i - 1]!;
    const current = rows[i]!;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + cost,
      );
    }
  }
  return rows[a.length]?.[b.length] ?? 0;
}

/**
 * Detecta un compositor dentro de una consulta libre aunque venga con una errata
 * («mozaart») o mezclado con el título en cualquier orden. Devuelve el compositor
 * corregido y el título restante para lanzar una única búsqueda estructurada.
 */
async function fuzzyComposerQuery(
  query: string,
): Promise<{ composer: string; title: string } | null> {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token) continue;
    const normalized = normalizeComposerName(token);
    if (normalized.length < 4) continue;
    let candidates;
    try {
      candidates = await apiClient.getComposers(token, 5, 0);
    } catch {
      continue;
    }
    let items = candidates.items ?? [];
    if (items.length === 0) {
      try {
        candidates = await apiClient.getComposers(normalized.slice(0, 2), 20, 0);
        items = candidates.items ?? [];
      } catch {
        items = [];
      }
    }
    let best: { name: string; distance: number } | null = null;
    for (const composer of items) {
      for (const part of normalizeComposerName(composer.name ?? "").split(/\s+/)) {
        if (part.length < 4) continue;
        const distance = editDistance(normalized, part);
        if (distance <= 1 && (!best || distance < best.distance)) {
          best = { name: part, distance };
        }
      }
    }
    if (best) {
      const composer = best.name.replace(/\b\w/g, (char) => char.toUpperCase());
      const title = tokens.filter((_, i) => i !== index).join(" ").trim();
      return { composer, title };
    }
  }
  return null;
}

/** Si la búsqueda identifica un único compositor, devuelve su ficha pública. */
async function composerPageFor(query: string): Promise<string | null> {
  const normalized = normalizeComposerName(query);
  if (normalized.length < 4) return null;
  try {
    const list = await apiClient.getComposers(query, 10, 0);
    const matches = (list.items ?? []).filter((composer) => {
      const name = normalizeComposerName(composer.name ?? "");
      return name === normalized || name.split(/\s+/).includes(normalized);
    });
    const onlyMatch = matches.length === 1 ? matches[0] : null;
    return onlyMatch ? onlyMatch.id : null;
  } catch {
    return null;
  }
}

// Entity Resolution drives navigation: search → intent → the right entity page.
// Intent is resolved FIRST, then exactly ONE search runs (the composer path used to
// search twice, which made the results flash/reload and doubled the provider work).
export async function searchAndGo(navigate: NavigateFunction, payload: SearchRequest): Promise<void> {
  const query = payload.composer || payload.catalogue || payload.query || "";
  // Historial local para el cuadro «Búsquedas recientes» de la portada.
  pushRecentSearch(payload);
  const pseudo = pseudoComposerLabel(query);
  if (pseudo !== null) {
    await useSearches.getState().create({ query: "", composer: pseudo, limit: 30 });
    navigate("/candidates");
    return;
  }
  // Una búsqueda por apellido/nombre de compositor lleva a su ficha, no a una
  // búsqueda de obras limitada: así la cifra y el listado son los mismos que en
  // «busco compositor X».
  const composerPage = await composerPageFor(query);
  if (composerPage) {
    navigate(`/compositores/${encodeURIComponent(composerPage)}`);
    return;
  }
  let intent: IntentResponse = { type: "work", label: query };
  try {
    intent = await apiClient.get<IntentResponse>(`/intent?query=${encodeURIComponent(query)}`);
  } catch {
    // fall back to "work" → Matching Works
  }
  if (intent.type === "composer") {
    const personId = await composerPageFor(intent.label);
    if (personId) {
      navigate(`/compositores/${encodeURIComponent(personId)}`);
      return;
    }
    // Single structured search by the extracted composer name (intent.label).
    await useSearches.getState().create({ query: "", composer: intent.label, limit: 30 });
    navigate("/composer");
  } else {
    // Los trabajos y las búsquedas por catálogo van a la MISMA página de resultados: antes el
    // catálogo se enviaba a `/resolution`, con otra presentación, y parecía una página distinta.
    // work: si la query mezclaba título+compositor, busca con ambos ("ave verum mozart").
    const fuzzy = await fuzzyComposerQuery(query);
    const req = intent.composer
      ? { ...payload, query: intent.label || payload.query, composer: intent.composer }
      : fuzzy
        ? { ...payload, query: fuzzy.title, composer: fuzzy.composer }
        : payload;
    await useSearches.getState().create(req);
    navigate(fuzzy && !fuzzy.title ? "/composer" : "/candidates");
  }
}
