// Estado de Compositores (consulta pública + fusión admin).
// Todo pasa por osap-api; la UI nunca accede directamente a osap-storage.

import { createSsrStore } from "./createSsrStore";
import { apiClient } from "../api/ApiClient";
import { ApiError } from "../api/errors";
import type { ComposerDetail, ComposerIndexWorks, ComposerList, ComposerSummary, ComposerWorks, MergeComposersResult } from "../api/types";

interface ComposersState {
  list: ComposerList | null;
  detail: ComposerDetail | null;
  biography: ComposerDetail | null;
  works: ComposerWorks | null;
  indexWorks: ComposerIndexWorks | null;
  loading: boolean;
  error: ApiError | null;
  q: string;
  limit: number;
  offset: number;
  review: string | null;
  visible: string;
  /** Última consulta cargada (para no repetirla tras la hidratación del SSR). */
  lastQuery: string | null;
  lastOffset: number | null;
  /** Persona cuyas obras están en `works` (idempotencia del SSR). */
  worksFor: string | null;
  indexWorksFor: string | null;
  setQuery: (q: string) => void;
  setReview: (review: string | null) => void;
  setVisible: (visible: string) => void;
  fetchList: (
    q: string,
    limit: number,
    offset: number,
    review: string | null,
    visible?: string,
    filters?: { epoch?: string; genre?: string; instrument?: string },
  ) => Promise<void>;
  fetchDetail: (id: string) => Promise<void>;
  fetchBiography: (id: string) => Promise<void>;
  fetchWorks: (id: string, limit: number, offset: number) => Promise<void>;
  fetchIndexWorks: (id: string, limit: number, offset: number) => Promise<void>;
  merge: (targetId: string, sourceIds: string[]) => Promise<void>;
  createComposer: (name: string) => Promise<ComposerSummary>;
  reviewComposer: (personId: string, reviewStatus: string) => Promise<void>;
  addAlias: (personId: string, alias: string) => Promise<void>;
  moveAlias: (personId: string, aliasId: number, targetComposerId: string) => Promise<void>;
  promoteAlias: (personId: string, aliasId: number) => Promise<void>;
  setAttribution: (personIds: string[], attributionType: string) => Promise<number>;
}

export const useComposers = createSsrStore<ComposersState>((set, get) => ({
  list: null,
  detail: null,
  biography: null,
  works: null,
  indexWorks: null,
  loading: false,
  error: null,
  q: "",
  limit: 50,
  offset: 0,
  review: null,
  visible: "visible",
  lastQuery: null,
  lastOffset: null,
  worksFor: null,
  indexWorksFor: null,
  setQuery: (q) => set({ q }),
  setReview: (review) => set({ review }),
  setVisible: (visible) => set({ visible }),
  fetchList: async (q, limit, offset, review, visible = "visible", filters) => {
    set({ loading: true, error: null });
    try {
      const list = await apiClient.getComposers(
        q,
        limit,
        offset,
        review ?? undefined,
        visible,
        filters,
      );
      set({ list, loading: false, error: null, lastQuery: q, lastOffset: offset });
    } catch (e) {
      set({ loading: false, error: e instanceof ApiError ? e : new ApiError("UNKNOWN", String(e)) });
    }
  },
  fetchDetail: async (id) => {
    set({ loading: true, error: null });
    try {
      const detail = await apiClient.getComposer(id);
      set({ detail, loading: false, error: null });
    } catch (e) {
      set({ loading: false, error: e instanceof ApiError ? e : new ApiError("UNKNOWN", String(e)) });
    }
  },
  fetchBiography: async (id) => {
    set({ loading: true, error: null });
    try {
      const biography = await apiClient.getComposerBiography(id);
      set({ biography, loading: false, error: null });
    } catch (e) {
      set({ loading: false, error: e instanceof ApiError ? e : new ApiError("UNKNOWN", String(e)) });
    }
  },
  fetchWorks: async (id, limit, offset) => {
    try {
      const works = await apiClient.getComposerWorks(id, limit, offset);
      set({ works, worksFor: id });
    } catch (e) {
      set({ error: e instanceof ApiError ? e : new ApiError("UNKNOWN", String(e)) });
    }
  },
  fetchIndexWorks: async (id, limit, offset) => {
    try {
      const indexWorks = await apiClient.getComposerIndexWorks(id, limit, offset);
      set({ indexWorks, indexWorksFor: id });
    } catch (e) {
      set({ error: e instanceof ApiError ? e : new ApiError("UNKNOWN", String(e)) });
    }
  },
  merge: async (targetId, sourceIds) => {
    set({ loading: true, error: null });
    try {
      const result: MergeComposersResult = await apiClient.mergeComposers(targetId, sourceIds);
      // Tras una fusión, refresca el detalle y el listado.
      await get().fetchDetail(targetId);
      set({ loading: false, error: null, detail: get().detail ?? null });
      void result;
    } catch (e) {
      set({ loading: false, error: e instanceof ApiError ? e : new ApiError("UNKNOWN", String(e)) });
    }
  },
  createComposer: async (name) => {
    return apiClient.createComposer(name);
  },
  reviewComposer: async (personId, reviewStatus) => {
    set({ loading: true, error: null });
    try {
      await apiClient.reviewComposer(personId, reviewStatus);
      const { q, limit, offset, review, visible } = get();
      await get().fetchList(q, limit, offset, review, visible);
      set({ loading: false, error: null });
    } catch (e) {
      set({ loading: false, error: e instanceof ApiError ? e : new ApiError("UNKNOWN", String(e)) });
    }
  },
  addAlias: async (personId, alias) => {
    set({ loading: true, error: null });
    try {
      await apiClient.addAlias(personId, alias);
      await get().fetchDetail(personId);
      set({ loading: false, error: null });
    } catch (e) {
      set({ loading: false, error: e instanceof ApiError ? e : new ApiError("UNKNOWN", String(e)) });
    }
  },
  moveAlias: async (personId, aliasId, targetComposerId) => {
    set({ loading: true, error: null });
    try {
      await apiClient.moveAlias(personId, aliasId, targetComposerId);
      await get().fetchDetail(personId);
      set({ loading: false, error: null });
    } catch (e) {
      set({ loading: false, error: e instanceof ApiError ? e : new ApiError("UNKNOWN", String(e)) });
    }
  },
  promoteAlias: async (personId, aliasId) => {
    set({ loading: true, error: null });
    try {
      await apiClient.promoteAlias(personId, aliasId);
      await get().fetchDetail(personId);
      set({ loading: false, error: null });
    } catch (e) {
      set({ loading: false, error: e instanceof ApiError ? e : new ApiError("UNKNOWN", String(e)) });
    }
  },
  setAttribution: async (personIds, attributionType) => {
    set({ loading: true, error: null });
    try {
      const result = await apiClient.setAttribution(personIds, attributionType);
      const { q, limit, offset, review, visible } = get();
      await get().fetchList(q, limit, offset, review, visible);
      set({ loading: false, error: null });
      return result.works_affected;
    } catch (e) {
      set({ loading: false, error: e instanceof ApiError ? e : new ApiError("UNKNOWN", String(e)) });
      return 0;
    }
  },
}));
