// Detalle/edición de usuario (admin). La identidad vive en osap-auth; osap-api reenvía.
// Modo "view": solo lectura con todos los datos. Modo "edit": nombre, roles y estado.

import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { apiClient } from "../api/ApiClient";
import type { AmigosGroup, AmigosGroupCatalog } from "../api/types";
import { Button } from "../components/Button";
import { useI18n } from "../i18n/I18n";
import type { AdminUser } from "./AdminUsersPage";

const ALL_ROLES = ["user", "moderator", "admin"];
const NEWS_LANGUAGES = [
  ["es", "Español"],
  ["ca", "Català"],
  ["fr", "Français"],
  ["en", "English"],
  ["de", "Deutsch"],
] as const;
const NEWS_TOPICS = [
  ["coral", "Música coral y vocal"],
  ["clasica", "Música clásica"],
  ["antigua", "Música antigua"],
  ["opera", "Ópera"],
  ["instrumentos", "Instrumentos y técnica"],
  ["educacion", "Educación y formación"],
  ["patrimonio", "Partituras y patrimonio"],
  ["concursos", "Concursos y convocatorias"],
  ["industria", "Industria y tecnología"],
] as const;

const STATUSES = ["active", "pending_verification", "disabled"];

interface AdminRecognition {
  id: number;
  type: string;
  status: string;
}

// Solo supporter NO se concede manualmente (deriva de una transacción económica); el resto
// (contributor, voice, founder) los otorga el admin. Todos se pueden revocar si están activos.
const RECOGNITION_TYPES = [
  { type: "supporter", icon: "❤️", grantable: false },
  { type: "contributor", icon: "🎼", grantable: true },
  { type: "voice", icon: "📣", grantable: true },
  { type: "founder", icon: "🏛️", grantable: true },
] as const;

export function AdminUserDetailPage() {
  const { t } = useI18n();
  const { userId = "" } = useParams<{ userId: string }>();
  const [params] = useSearchParams();
  const editing = params.get("mode") === "edit";
  const [user, setUser] = useState<AdminUser | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [nickname, setNickname] = useState("");
  const [phone, setPhone] = useState("");
  const [roles, setRoles] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const [publicConsent, setPublicConsent] = useState(false);
  const [newsOptIn, setNewsOptIn] = useState(false);
  const [newsLanguage, setNewsLanguage] = useState("es");
  const [newsLanguages, setNewsLanguages] = useState<string[]>(["es"]);
  const [newsTopics, setNewsTopics] = useState<string[]>([]);
  const [savingConsent, setSavingConsent] = useState(false);
  const [recognitions, setRecognitions] = useState<AdminRecognition[]>([]);
  const [savingRec, setSavingRec] = useState(false);
  // Gestión completa de grupos/entidades del usuario (acceso total para admin global)
  const [userGroups, setUserGroups] = useState<
    Array<{ group_id: string; name: string; kind: string; role: string; status: string }>
  >([]);
  const [allGroups, setAllGroups] = useState<AmigosGroup[]>([]);
  const [addGroupId, setAddGroupId] = useState("");
  const [addGroupRole, setAddGroupRole] = useState<"collaborator" | "admin">("collaborator");
  const [addGroupCatalog, setAddGroupCatalog] = useState<AmigosGroupCatalog>({
    admin: [],
    musical: [],
    section: [],
  });
  const [addAdminRoleId, setAddAdminRoleId] = useState("");
  const [addMusicalRoleId, setAddMusicalRoleId] = useState("");
  const [addSectionId, setAddSectionId] = useState("");
  const [savingGroup, setSavingGroup] = useState(false);
  const [groupNotice, setGroupNotice] = useState<string | null>(null);
  const user_id = userId;

  const loadRecognitions = (id: string) => {
    void apiClient
      .get<AdminRecognition[]>(`/admin/users/${encodeURIComponent(id)}/recognitions`)
      .then(setRecognitions)
      .catch(() => setRecognitions([]));
  };

  const loadUserGroups = (id: string) => {
    void Promise.all([
      apiClient.getAmigosUserGroups(id).catch(() => []),
      apiClient.getAmigosGroups(true).catch(() => []),
    ]).then(([mine, all]) => {
      setUserGroups(mine);
      setAllGroups(all);
    });
  };

  useEffect(() => {
    if (!addGroupId) {
      setAddGroupCatalog({ admin: [], musical: [], section: [] });
      setAddAdminRoleId("");
      setAddMusicalRoleId("");
      setAddSectionId("");
      return;
    }
    let cancelled = false;
    void apiClient
      .getAmigosGroupCatalog(addGroupId)
      .then((cat) => {
        if (!cancelled) setAddGroupCatalog(cat);
      })
      .catch(() => {
        if (!cancelled) setAddGroupCatalog({ admin: [], musical: [], section: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [addGroupId]);

  const handleAddUserGroup = async () => {
    if (!user_id || !addGroupId) return;
    setSavingGroup(true);
    setGroupNotice(null);
    setError(null);
    try {
      await apiClient.grantAmigosMember(addGroupId, user_id, addGroupRole, {
        admin_role_id: addAdminRoleId || null,
        musical_role_id: addMusicalRoleId || null,
        section_id: addSectionId || null,
      });
      setAddGroupId("");
      setAddAdminRoleId("");
      setAddMusicalRoleId("");
      setAddSectionId("");
      setGroupNotice("Usuario añadido / actualizado en el grupo.");
      loadUserGroups(user_id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo añadir el usuario al grupo.");
    } finally {
      setSavingGroup(false);
    }
  };

  const handleRemoveUserGroup = async (groupId: string) => {
    if (!user_id) return;
    setSavingGroup(true);
    setGroupNotice(null);
    setError(null);
    try {
      await apiClient.revokeAmigosMember(groupId, user_id);
      setGroupNotice("Usuario retirado del grupo.");
      loadUserGroups(user_id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo retirar al usuario del grupo.");
    } finally {
      setSavingGroup(false);
    }
  };

  useEffect(() => {
    if (!user_id) return;
    void apiClient
      .get<AdminUser>(`/admin/users/${encodeURIComponent(user_id)}`)
      .then((data) => {
        setUser(data);
        setName(data.name ?? "");
        setNickname(data.nickname ?? "");
        setPhone(data.phone ?? "");
        setRoles(data.roles ?? []);
        setStatus(data.status ?? "");
        setPublicConsent(Boolean(data.nickname_public_consent));
        setNewsOptIn(Boolean(data.news_opt_in));
        setNewsLanguage(data.news_language ?? "es");
        setNewsLanguages(data.news_languages?.length ? data.news_languages : [data.news_language ?? "es"]);
        setNewsTopics(data.news_topics ?? []);
        loadRecognitions(user_id);
        loadUserGroups(user_id);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "admin.error"));
  }, [user_id]);

  const save = () => {
    if (!user_id) return;
    const cleanedPhone = phone.replace(/[\s().\-/]/g, "");
    if (cleanedPhone && !/^\+?[0-9]{7,15}$/.test(cleanedPhone)) {
      setError("Teléfono inválido: usa 7-15 dígitos con + opcional.");
      return;
    }
    setSaving(true);
    setError(null);
    void apiClient
      .patch(`/admin/users/${encodeURIComponent(user_id)}`, {
        name: name || null,
        nickname: nickname.trim() || null,
        phone: phone.trim(),
        roles,
        status,
        news_opt_in: newsOptIn,
        news_language: newsLanguages[0] ?? newsLanguage,
        news_languages: newsLanguages.length ? newsLanguages : [newsLanguage],
        news_topics: newsTopics,
      })
      .then(() => {
        window.location.href = "/admin/users";
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : "admin.error");
        setSaving(false);
      });
  };

  const setConsent = (value: boolean) => {
    if (!user_id) return;
    setSavingConsent(true);
    setError(null);
    void apiClient
      .put<AdminUser>(`/admin/users/${encodeURIComponent(user_id)}/public-consent`, { value })
      .then((data) => {
        setUser(data);
        setPublicConsent(Boolean(data.nickname_public_consent));
        setSavingConsent(false);
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : "admin.error");
        setSavingConsent(false);
      });
  };

  const activeRecognition = (type: string) =>
    recognitions.find((r) => r.type === type && r.status === "active");
  // Conceder/revocar reconocimiento: operación INDEPENDIENTE (osap-support, auditada aparte).
  const toggleRecognition = (type: string) => {
    if (!user_id) return;
    const active = activeRecognition(type);
    setSavingRec(true);
    setError(null);
    const request = active
      ? apiClient.post(`/admin/users/${encodeURIComponent(user_id)}/recognitions/${active.id}/revoke`, {})
      : apiClient.post(`/admin/users/${encodeURIComponent(user_id)}/recognitions`, {
          project: "omr",
          type,
        });
    void request
      .then(() => loadRecognitions(user_id))
      .catch((e) => setError(e instanceof Error ? e.message : "admin.error"))
      .finally(() => setSavingRec(false));
  };

  if (error) {
    return (
      <div className="mx-auto max-w-2xl">
        <p className="text-sm text-red-500">{error}</p>
        <Link to="/admin/users" className="text-sm text-osap-accent hover:underline">
          {t("adminUsers.back")}
        </Link>
      </div>
    );
  }
  if (!user) {
    return <p className="text-sm text-osap-muted">…</p>;
  }

  const Field = ({ label, children }: { label: string; children: ReactNode }) => (
    <div className="sm:grid sm:grid-cols-3 sm:gap-3">
      <dt className="text-sm text-osap-muted">{label}</dt>
      <dd className="text-sm sm:col-span-2">{children}</dd>
    </div>
  );

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">
          {editing ? t("adminUsers.edit") : t("adminUsers.view")} · {user.name ?? user.email}
        </h1>
        <Link to="/admin/users" className="text-sm text-osap-accent hover:underline">
          {t("adminUsers.back")}
        </Link>
      </div>

      {!editing ? (
        <dl className="space-y-2 rounded border border-osap-border bg-osap-surface p-4">
          <Field label={t("adminUsers.name")}>{user.name ?? "—"}</Field>
          <Field label={t("adminUsers.nickname")}>{user.nickname ?? "—"}</Field>
          <Field label="Teléfono">{user.phone ?? "—"}</Field>
          <Field label={t("adminUsers.email")}>{user.email}</Field>
          <Field label={t("adminUsers.roles")}>{user.roles.join(", ")}</Field>
          <Field label={t("adminUsers.status")}>{user.status}</Field>
          <Field label={t("adminUsers.publicTitle")}>
            {publicConsent ? t("adminUsers.publicOn") : t("adminUsers.publicOff")}
          </Field>
          <Field label={t("adminUsers.emailVerified")}>{String(user.email_verified)}</Field>
          <Field label={t("adminUsers.createdAt")}>{user.created_at ?? "—"}</Field>
          <Link to={`/admin/users/${encodeURIComponent(user.user_id)}?mode=edit`}>
            <Button>{t("adminUsers.edit")}</Button>
          </Link>
        </dl>
      ) : (
        <div className="space-y-4 rounded border border-osap-border bg-osap-surface p-4">
          <div className="grid gap-3">
            <label className="text-sm font-medium">{t("adminUsers.name")}</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded border border-osap-border bg-osap-bg px-3 py-2"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-2">
            <label className="text-sm font-medium" htmlFor="admin-nickname">
              {t("adminUsers.nickname")}
            </label>
            <input
              id="admin-nickname"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="3–30, empieza por letra"
              className="rounded border border-osap-border bg-osap-bg px-3 py-2"
            />
          </div>
          <div className="grid gap-2">
            <label className="text-sm font-medium" htmlFor="admin-phone">
              Teléfono
            </label>
            <input
              id="admin-phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+34 600 123 456"
              maxLength={32}
              className="rounded border border-osap-border bg-osap-bg px-3 py-2"
            />
          </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-medium">{t("adminUsers.roles")}</span>
            {ALL_ROLES.map((role) => (
              <label key={role} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={roles.includes(role)}
                  onChange={(e) =>
                    setRoles((prev) =>
                      e.target.checked ? [...prev, role] : prev.filter((r) => r !== role),
                    )
                  }
                />
                {role}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-sm font-medium">{t("adminUsers.status")}</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="rounded border border-osap-border bg-osap-bg px-3 py-2"
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-medium">{t("adminUsers.publicTitle")}</span>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={publicConsent}
                disabled={savingConsent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              {t("adminUsers.publicOn")}
            </label>
          </div>
          <fieldset className="space-y-3 rounded border border-osap-border bg-osap-surface p-4">
            <legend className="px-1 text-sm font-medium">Noticias</legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={newsOptIn}
                onChange={(e) => setNewsOptIn(e.target.checked)}
              />
              Quiere recibir noticias
            </label>
            {newsOptIn ? (
              <>
                <div>
                  <p className="text-sm">Idiomas</p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {NEWS_LANGUAGES.map(([value, label]) => (
                      <label key={value} className="flex items-center gap-1 rounded border border-osap-border px-2 py-1 text-xs">
                        <input
                          type="checkbox"
                          checked={newsLanguages.includes(value)}
                          onChange={(e) =>
                            setNewsLanguages(
                              e.target.checked
                                ? [...newsLanguages, value]
                                : newsLanguages.filter((language) => language !== value),
                            )
                          }
                        />
                        {label}
                      </label>
                    ))}
                    <button
                      type="button"
                      className="rounded bg-osap-accent px-3 py-1 text-xs font-medium text-white hover:bg-osap-accent/90"
                      onClick={() => setNewsLanguages(NEWS_LANGUAGES.map(([value]) => value))}
                    >
                      Todos
                    </button>
                  </div>
                </div>
                <div>
                  <p className="text-sm">Temas</p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {NEWS_TOPICS.map(([code, label]) => (
                      <label key={code} className="flex items-center gap-1 rounded border border-osap-border px-2 py-1 text-xs">
                        <input
                          type="checkbox"
                          checked={newsTopics.includes(code)}
                          onChange={(e) =>
                            setNewsTopics(
                              e.target.checked
                                ? [...newsTopics, code]
                                : newsTopics.filter((topic) => topic !== code),
                            )
                          }
                        />
                        {label}
                      </label>
                    ))}
                    <button
                      type="button"
                      className="rounded bg-osap-accent px-3 py-1 text-xs font-medium text-white hover:bg-osap-accent/90"
                      onClick={() => setNewsTopics(NEWS_TOPICS.map(([code]) => code))}
                    >
                      Marcar todos los temas
                    </button>
                  </div>
                </div>
              </>
            ) : null}
          </fieldset>
          {error && <p className="text-sm text-red-500">{error}</p>}
          <div className="flex gap-2">
            <Button onClick={save} disabled={saving}>
              {saving ? "…" : t("adminUsers.save")}
            </Button>
            <Link to="/admin/users">{t("adminUsers.cancel")}</Link>
          </div>
        </div>
      )}

      <fieldset className="space-y-3 rounded border border-osap-border bg-osap-surface p-4">
        <legend className="px-1 text-sm font-semibold text-osap-ink">Grupos y entidades del usuario</legend>
        {groupNotice && <p className="text-xs font-medium text-emerald-700">{groupNotice}</p>}
        {userGroups.length === 0 ? (
          <p className="text-sm text-osap-muted">Este usuario no pertenece a ningún grupo todavía.</p>
        ) : (
          <ul className="divide-y divide-osap-border rounded-lg border border-osap-border bg-white">
            {userGroups.map((g) => (
              <li key={g.group_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span>
                  <strong className="text-osap-ink">{g.name}</strong>{" "}
                  <span className="text-xs text-osap-muted">
                    ({g.kind === "coral" ? "Coral" : g.kind}) ·{" "}
                    {g.role === "admin" ? "administración" : "miembro"} · {g.status}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={savingGroup}
                  onClick={() => void handleRemoveUserGroup(g.group_id)}
                  className="rounded border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                >
                  Quitar
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="grid gap-3 pt-2 sm:grid-cols-2">
          <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-osap-ink">
            Añadir o actualizar en grupo
            <select
              value={addGroupId}
              onChange={(e) => setAddGroupId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-900 shadow-sm"
            >
              <option value="">— Elegir grupo / entidad —</option>
              {allGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.kind === "coral" ? "Coral" : g.kind})
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-osap-ink">
            Permiso en el grupo
            <select
              value={addGroupRole}
              onChange={(e) => setAddGroupRole(e.target.value as "collaborator" | "admin")}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-900 shadow-sm"
            >
              <option value="collaborator">Miembro / colaborador</option>
              <option value="admin">Administrador del grupo</option>
            </select>
          </label>
          {addGroupId ? (
            <>
              <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-osap-ink">
                Cargo administrativo
                <select
                  value={addAdminRoleId}
                  onChange={(e) => setAddAdminRoleId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-900 shadow-sm"
                >
                  <option value="">Sin cargo</option>
                  {addGroupCatalog.admin.map((item) => (
                    <option key={item.id ?? item.name} value={item.id ?? ""}>{item.name}</option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-osap-ink">
                Rol musical
                <select
                  value={addMusicalRoleId}
                  onChange={(e) => setAddMusicalRoleId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-900 shadow-sm"
                >
                  <option value="">Sin rol musical</option>
                  {addGroupCatalog.musical.map((item) => (
                    <option key={item.id ?? item.name} value={item.id ?? ""}>{item.name}</option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-osap-ink sm:col-span-2">
                Sección / cuerda
                <select
                  value={addSectionId}
                  onChange={(e) => setAddSectionId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-900 shadow-sm"
                >
                  <option value="">Sin sección</option>
                  {addGroupCatalog.section.map((item) => (
                    <option key={item.id ?? item.name} value={item.id ?? ""}>{item.name}</option>
                  ))}
                </select>
              </label>
            </>
          ) : null}
        </div>
        <Button disabled={savingGroup || !addGroupId} onClick={() => void handleAddUserGroup()}>
          {savingGroup ? "Guardando…" : "Añadir / actualizar grupo"}
        </Button>
      </fieldset>

      <fieldset className="space-y-3 rounded border border-osap-border bg-osap-surface p-4">
        <legend className="px-1 text-sm font-medium">{t("adminUsers.recognitions")}</legend>
        <p className="text-xs text-osap-muted">
          Conceder o revocar reconocimientos (osap-support). Solo supporter no se concede
          manualmente (deriva de una transacción económica); el resto sí.
        </p>
        <div className="flex flex-wrap gap-3">
          {RECOGNITION_TYPES.map(({ type, icon, grantable }) => {
            const active = Boolean(activeRecognition(type));
            const disabled = savingRec || (!active && !grantable);
            return (
              <label
                key={type}
                className={`flex items-center gap-1 text-sm ${disabled ? "opacity-50" : ""}`}
                title={!active && !grantable ? "Supporter no se concede manualmente (transacción económica)" : undefined}
              >
                <input
                  type="checkbox"
                  checked={active}
                  disabled={disabled}
                  onChange={() => toggleRecognition(type)}
                />
                <span aria-hidden="true">{icon}</span>
                {type}
              </label>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}


