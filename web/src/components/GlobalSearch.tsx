import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useI18n } from "../i18n/I18n";
import { searchAndGo } from "../state/navigation";
import { useSearches } from "../state/searches";
import { Spinner } from "./Spinner";

export function GlobalSearch() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const searching = useSearches((s) => s.loading);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    void searchAndGo(navigate, { query, limit: 30 });
  };

  return (
    <form
      onSubmit={submit}
      className="flex w-full items-center overflow-hidden rounded-full border border-white/20 bg-white/95 text-osap-ink shadow-sm focus-within:border-[#f2c968] focus-within:ring-1 focus-within:ring-[#f2c968]"
      role="search"
    >
      <input
        aria-label={t("search")}
        placeholder={t("search.placeholder")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="min-w-0 flex-1 bg-transparent py-1.5 pl-3 pr-1 text-sm text-[#1a0d30] placeholder:text-slate-500 focus:outline-none"
      />
      {searching ? (
        <span className="flex shrink-0 items-center justify-center px-2.5">
          <Spinner />
        </span>
      ) : (
        <button
          type="submit"
          disabled={!query.trim()}
          aria-label={t("search")}
          title={t("search")}
          className="flex shrink-0 items-center justify-center px-2.5 py-1.5 text-[#3b1c63] transition hover:text-[#1a0d30] disabled:opacity-40"
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        </button>
      )}
    </form>
  );
}
