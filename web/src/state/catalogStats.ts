import { createSsrStore } from "./createSsrStore";
import { apiClient } from "../api/ApiClient";

export interface CatalogPublicStats {
  works_indexed: number;
  works_cataloged: number;
  representations_total: number;
  composers_visible: number;
  composers_with_works: number;
  updated_at: string | null;
}

interface CatalogStatsState {
  data: CatalogPublicStats | null;
  loaded: boolean;
  load: () => Promise<void>;
}

const FALLBACK_WORKS = "864.000";
const FALLBACK_COMPOSERS = "48.000";

function formatRoundedThousands(value: number | undefined | null, fallback: string): string {
  if (!value || value < 1000) return fallback;
  const floored = Math.floor(value / 1000) * 1000;
  return floored.toLocaleString("es-ES");
}

export function formatWorksCount(stats: CatalogPublicStats | null, withPlus = true): string {
  const n = stats ? Math.max(stats.works_cataloged || 0, stats.works_indexed || 0) : 0;
  const formatted = formatRoundedThousands(n, FALLBACK_WORKS);
  return withPlus ? `${formatted}+` : formatted;
}

export function formatComposersCount(stats: CatalogPublicStats | null, withPlus = true): string {
  const n = stats ? stats.composers_visible || 0 : 0;
  const formatted = formatRoundedThousands(n, FALLBACK_COMPOSERS);
  return withPlus ? `${formatted}+` : formatted;
}

export const useCatalogStats = createSsrStore<CatalogStatsState>((set, get) => ({
  data: null,
  loaded: false,
  load: async () => {
    if (get().loaded) return;
    set({ loaded: true });
    try {
      const data = await apiClient.get<CatalogPublicStats>("/system/catalog-stats");
      set({ data });
    } catch {
      // Mantiene fallback silenciosamente si falla la petición.
    }
  },
}));
