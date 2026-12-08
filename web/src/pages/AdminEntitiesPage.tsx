import { useEffect, useMemo, useState } from "react";

import { apiClient } from "../api/ApiClient";
import { Button } from "../components/Button";
import type { AmigosCoralDetails, AmigosGroup } from "../api/types";

interface Manager {
  user_id: string;
  name?: string | null;
  email?: string | null;
}

interface AdminEntity {
  id: string;
  name: string;
  kind: string;
  email: string | null;
  representative_user_id: string | null;
  representative_name: string | null;
  managers: Manager[];
}

interface AdminUserOption {
  user_id: string;
  name?: string | null;
  nickname?: string | null;
  email?: string | null;
}

const KINDS = [
  ["coral", "Coral"],
  ["orquesta", "Orquesta"],
  ["grupo", "Grupo"],
  ["banda", "Banda"],
  ["ensemble", "Ensemble"],
  ["escuela", "Escuela"],
  ["iglesia", "Iglesia"],
] as const;

const FORMATION_TYPES = [
  ["", "— Sin especificar —"],
  ["mixed", "Voces mixtas"],
  ["equal_voices", "Voces iguales"],
  ["children", "Infantil"],
  ["youth", "Juvenil"],
  ["male", "Masculina"],
  ["female", "Femenina"],
  ["other", "Otra"],
] as const;

interface UnifiedDraft {
  name: string;
  kind: string;
  status: string;
  editorial_mode: string;
  email: string;
  website: string;
  description: string;
  technical_description: string;
  manager_user_id: string;
  // Datos específicos de coral
  locality: string;
  region: string;
  country_code: string;
  venue: string;
  formation_type: string;
  member_count: string;
  foundation_date: string;
  public_email: string;
  director_label: string;
  repertoire: string;
  languages: string;
}

const EMPTY_DRAFT: UnifiedDraft = {
  name: "",
  kind: "coral",
  status: "active",
  editorial_mode: "moderated",
  email: "",
  website: "",
  description: "",
  technical_description: "",
  manager_user_id: "",
  locality: "",
  region: "",
  country_code: "ES",
  venue: "",
  formation_type: "",
  member_count: "",
  foundation_date: "",
  public_email: "",
  director_label: "",
  repertoire: "",
  languages: "",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string | null | undefined): boolean {
  return Boolean(value && UUID_RE.test(value.trim()));
}

function normalizeName(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function findEntityForGroup(entities: AdminEntity[], group: AmigosGroup): AdminEntity | undefined {
  return (
    entities.find((item) => item.id === group.id) ??
    entities.find((item) => normalizeName(item.name) === normalizeName(group.name))
  );
}

function splitCsv(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export default function AdminEntitiesPage() {
  const [entities, setEntities] = useState<AdminEntity[]>([]);
  const [users, setUsers] = useState<AdminUserOption[]>([]);
  const [groups, setGroups] = useState<AmigosGroup[]>([]);
  const [editingGroup, setEditingGroup] = useState<AmigosGroup | null>(null);
  const [editingEntity, setEditingEntity] = useState<AdminEntity | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<UnifiedDraft>(EMPTY_DRAFT);
  const [managerId, setManagerId] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async (): Promise<{ entityRows: AdminEntity[]; groupRows: AmigosGroup[] }> => {
    const [entityRows, userRows, groupRows] = await Promise.all([
      apiClient.get<AdminEntity[]>("/admin/entities"),
      apiClient.get<AdminUserOption[]>("/admin/users"),
      apiClient.getAmigosGroups(true),
    ]);
    setEntities(entityRows);
    setUsers(userRows);
    setGroups(groupRows);
    return { entityRows, groupRows };
  };

  useEffect(() => {
    load().catch((e) => setError(e instanceof Error ? e.message : "Error al cargar entidades"));
  }, []);

  const availableManagers = useMemo(
    () =>
      users.filter(
        (user) => !(editingEntity?.managers ?? []).some((manager) => manager.user_id === user.user_id),
      ),
    [users, editingEntity],
  );

  const openEditor = async (group: AmigosGroup) => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      let entity = findEntityForGroup(entities, group);
      // Si aún no existía registro de gestores en osap-auth, se crea automáticamente con el mismo UUID.
      if (!entity) {
        entity = await apiClient.post<AdminEntity>("/admin/entities", {
          entity_id: isUuid(group.id) ? group.id : null,
          name: group.name,
          kind: String(group.kind),
          email: group.email ?? null,
          manager_user_id: null,
        });
        await load();
      }
      let coral: AmigosCoralDetails | null = null;
      if (String(group.kind) === "coral") {
        coral = await apiClient.getAmigosCoralDetails(group.id).catch(() => null);
      }
      setCreating(false);
      setEditingGroup(group);
      setEditingEntity(entity);
      setDraft({
        name: group.name ?? "",
        kind: String(group.kind ?? "coral"),
        status: String(group.status ?? "active"),
        editorial_mode: String(group.editorial_mode ?? "moderated"),
        email: group.email ?? entity.email ?? "",
        website: group.website ?? "",
        description: group.description ?? "",
        technical_description: group.technical_description ?? "",
        manager_user_id: "",
        locality: coral?.locality ?? "",
        region: coral?.region ?? "",
        country_code: coral?.country_code ?? "ES",
        venue: coral?.venue ?? "",
        formation_type: String(coral?.formation_type ?? ""),
        member_count: coral?.member_count != null ? String(coral.member_count) : "",
        foundation_date: coral?.foundation_date ?? "",
        public_email: coral?.public_email ?? "",
        director_label: coral?.director_label ?? "",
        repertoire: (coral?.repertoire ?? []).join(", "),
        languages: (coral?.languages ?? []).join(", "),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo abrir la ficha de la entidad");
    } finally {
      setSaving(false);
    }
  };

  const openCreate = () => {
    setCreating(true);
    setEditingGroup(null);
    setEditingEntity(null);
    setDraft(EMPTY_DRAFT);
    setError(null);
    setMessage(null);
  };

  const closeEditor = () => {
    setCreating(false);
    setEditingGroup(null);
    setEditingEntity(null);
    setError(null);
    setMessage(null);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const cleanName = draft.name.trim();
      const cleanEmail = draft.email.trim() || null;
      let targetGroup: AmigosGroup;
      let targetEntity: AdminEntity;

      if (creating) {
        // 1. Crea la entidad unificada (UUID único)
        targetGroup = await apiClient.createAmigosGroup({
          name: cleanName,
          kind: draft.kind,
          description: draft.description.trim() || null,
          technical_description: draft.technical_description.trim() || null,
          editorial_mode: draft.editorial_mode as "direct" | "moderated",
          website: draft.website.trim() || null,
          email: cleanEmail,
        });
        targetEntity = await apiClient.post<AdminEntity>("/admin/entities", {
          entity_id: isUuid(targetGroup.id) ? targetGroup.id : null,
          name: cleanName,
          kind: draft.kind,
          email: cleanEmail,
          manager_user_id: draft.manager_user_id || null,
        });
      } else if (editingGroup && editingEntity) {
        // Guardado único transparente: ficha completa + autoridad de identidad con el mismo UUID.
        const [updatedGroup, updatedEntity] = await Promise.all([
          apiClient.updateAmigosGroup(editingGroup.id, {
            name: cleanName,
            kind: draft.kind,
            status: draft.status as "active" | "inactive",
            editorial_mode: draft.editorial_mode as "direct" | "moderated",
            email: cleanEmail,
            website: draft.website.trim() || null,
            description: draft.description.trim() || null,
            technical_description: draft.technical_description.trim() || null,
          }),
          apiClient.patch<AdminEntity>(`/admin/entities/${encodeURIComponent(editingEntity.id)}`, {
            name: cleanName,
            kind: draft.kind,
            email: cleanEmail,
          }),
        ]);
        targetGroup = updatedGroup;
        targetEntity = updatedEntity;
      } else {
        return;
      }

      if (draft.kind === "coral") {
        const membersNum = draft.member_count.trim() ? Number(draft.member_count.trim()) : null;
        await apiClient.updateAmigosCoralDetails(targetGroup.id, {
          locality: draft.locality.trim() || null,
          region: draft.region.trim() || null,
          country_code: draft.country_code.trim() || null,
          venue: draft.venue.trim() || null,
          formation_type: draft.formation_type || null,
          member_count: Number.isFinite(membersNum) ? membersNum : null,
          foundation_date: draft.foundation_date.trim() || null,
          public_email: draft.public_email.trim() || null,
          director_label: draft.director_label.trim() || null,
          repertoire: splitCsv(draft.repertoire),
          languages: splitCsv(draft.languages),
        });
      }

      await load();
      setCreating(false);
      setEditingGroup(targetGroup);
      setEditingEntity(targetEntity);
      setMessage("Entidad guardada correctamente.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar la entidad");
    } finally {
      setSaving(false);
    }
  };

  const addManager = async () => {
    if (!editingEntity || !managerId) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await apiClient.post<AdminEntity>(
        `/admin/entities/${encodeURIComponent(editingEntity.id)}/managers`,
        { user_id: managerId },
      );
      setEditingEntity(updated);
      setManagerId("");
      setMessage("Gestor añadido.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo añadir el gestor");
    } finally {
      setSaving(false);
    }
  };

  const removeManager = async (userId: string) => {
    if (!editingEntity) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await apiClient.delete<AdminEntity>(
        `/admin/entities/${encodeURIComponent(editingEntity.id)}/managers/${encodeURIComponent(userId)}`,
      );
      setEditingEntity(updated);
      setMessage("Gestor retirado.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo retirar el gestor");
    } finally {
      setSaving(false);
    }
  };

  const inEditor = creating || Boolean(editingGroup && editingEntity);

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-osap-border pb-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-osap-accent">
            Administración · Ficha única
          </p>
          <h1 className="mt-1 text-3xl text-osap-ink">
            {inEditor ? (creating ? "Nueva entidad" : editingGroup?.name) : "Entidades"}
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-osap-muted">
            {inEditor
              ? "Edita todos los datos de la entidad y sus gestores en un único formulario. Al guardar se actualiza todo automáticamente."
              : "Gestión unificada de entidades, datos corales y gestores con un único identificador en todo OSAP."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {inEditor ? (
            <Button onClick={closeEditor}>← Volver al listado</Button>
          ) : (
            <Button onClick={openCreate}>+ Nueva entidad</Button>
          )}
        </div>
      </header>

      {error && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {message && <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}

      {!inEditor ? (
        <section className="overflow-hidden rounded-2xl border border-osap-border bg-osap-surface shadow-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-osap-border bg-osap-bg/50 text-xs uppercase tracking-wide text-osap-muted">
              <tr>
                <th className="p-3.5">Entidad</th>
                <th className="p-3.5">Tipo</th>
                <th className="p-3.5">Estado</th>
                <th className="p-3.5">Gestores</th>
                <th className="p-3.5 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-osap-border">
              {groups.length === 0 ? (
                <tr>
                  <td className="p-6 text-center text-osap-muted" colSpan={5}>
                    No hay entidades registradas todavía.
                  </td>
                </tr>
              ) : (
                groups.map((group) => {
                  const entity = findEntityForGroup(entities, group);
                  return (
                    <tr key={group.id} className="hover:bg-osap-bg/40">
                      <td className="p-3.5">
                        <strong className="text-osap-ink">{group.name}</strong>
                        <div className="text-xs text-osap-muted">
                          {group.email || group.website || group.id}
                        </div>
                      </td>
                      <td className="p-3.5 capitalize">{group.kind}</td>
                      <td className="p-3.5">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                            group.status === "active"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-slate-200 text-slate-700"
                          }`}
                        >
                          {group.status ?? "active"}
                        </span>
                      </td>
                      <td className="p-3.5">
                        {!entity || entity.managers.length === 0 ? (
                          <span className="text-osap-muted">Sin gestor</span>
                        ) : (
                          entity.managers.map((m) => m.name || m.email || m.user_id).join(", ")
                        )}
                      </td>
                      <td className="p-3.5 text-right">
                        <Button disabled={saving} onClick={() => void openEditor(group)}>
                          Gestionar
                        </Button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </section>
      ) : (
        <div className="space-y-6">
          {/* Bloque 1: Identidad y contacto */}
          <section className="rounded-2xl border border-osap-border bg-osap-surface p-6 shadow-card">
            <h2 className="text-xl text-osap-ink">Datos generales</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <label className="text-sm sm:col-span-2">
                <span className="block font-medium">Nombre de la entidad</span>
                <input
                  className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </label>
              <label className="text-sm">
                <span className="block font-medium">Tipo</span>
                <select
                  className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                  value={draft.kind}
                  onChange={(e) => setDraft({ ...draft, kind: e.target.value })}
                >
                  {KINDS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                <span className="block font-medium">Correo de contacto</span>
                <input
                  type="email"
                  className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                  value={draft.email}
                  onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                />
              </label>
              <label className="text-sm">
                <span className="block font-medium">Sitio web</span>
                <input
                  type="url"
                  className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                  value={draft.website}
                  placeholder="https://…"
                  onChange={(e) => setDraft({ ...draft, website: e.target.value })}
                />
              </label>
              <label className="text-sm">
                <span className="block font-medium">Estado</span>
                <select
                  className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                  value={draft.status}
                  onChange={(e) => setDraft({ ...draft, status: e.target.value })}
                >
                  <option value="active">Activa</option>
                  <option value="inactive">Inactiva</option>
                </select>
              </label>
              <label className="text-sm">
                <span className="block font-medium">Modalidad editorial</span>
                <select
                  className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                  value={draft.editorial_mode}
                  onChange={(e) => setDraft({ ...draft, editorial_mode: e.target.value })}
                >
                  <option value="moderated">Moderada</option>
                  <option value="direct">Directa</option>
                </select>
              </label>
              <label className="text-sm sm:col-span-2 lg:col-span-3">
                <span className="block font-medium">Descripción pública</span>
                <textarea
                  rows={3}
                  className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                />
              </label>
              <label className="text-sm sm:col-span-2 lg:col-span-3">
                <span className="block font-medium">Notas técnicas / historia</span>
                <textarea
                  rows={2}
                  className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                  value={draft.technical_description}
                  onChange={(e) => setDraft({ ...draft, technical_description: e.target.value })}
                />
              </label>
            </div>
          </section>

          {/* Bloque 2: Datos específicos de coral */}
          {draft.kind === "coral" ? (
            <section className="rounded-2xl border border-osap-border bg-osap-surface p-6 shadow-card">
              <h2 className="text-xl text-osap-ink">Ficha coral</h2>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <label className="text-sm">
                  <span className="block font-medium">Localidad</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                    value={draft.locality}
                    onChange={(e) => setDraft({ ...draft, locality: e.target.value })}
                  />
                </label>
                <label className="text-sm">
                  <span className="block font-medium">Región / Provincia</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                    value={draft.region}
                    onChange={(e) => setDraft({ ...draft, region: e.target.value })}
                  />
                </label>
                <label className="text-sm">
                  <span className="block font-medium">País (ISO)</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                    value={draft.country_code}
                    placeholder="ES"
                    onChange={(e) => setDraft({ ...draft, country_code: e.target.value })}
                  />
                </label>
                <label className="text-sm">
                  <span className="block font-medium">Sede / lugar de ensayo</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                    value={draft.venue}
                    onChange={(e) => setDraft({ ...draft, venue: e.target.value })}
                  />
                </label>
                <label className="text-sm">
                  <span className="block font-medium">Formación vocal</span>
                  <select
                    className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                    value={draft.formation_type}
                    onChange={(e) => setDraft({ ...draft, formation_type: e.target.value })}
                  >
                    {FORMATION_TYPES.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  <span className="block font-medium">N.º de miembros</span>
                  <input
                    type="number"
                    min={0}
                    className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                    value={draft.member_count}
                    onChange={(e) => setDraft({ ...draft, member_count: e.target.value })}
                  />
                </label>
                <label className="text-sm">
                  <span className="block font-medium">Año / fecha de fundación</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                    value={draft.foundation_date}
                    placeholder="Ej. 1984"
                    onChange={(e) => setDraft({ ...draft, foundation_date: e.target.value })}
                  />
                </label>
                <label className="text-sm">
                  <span className="block font-medium">Dirección musical</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                    value={draft.director_label}
                    onChange={(e) => setDraft({ ...draft, director_label: e.target.value })}
                  />
                </label>
                <label className="text-sm">
                  <span className="block font-medium">Correo público</span>
                  <input
                    type="email"
                    className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                    value={draft.public_email}
                    onChange={(e) => setDraft({ ...draft, public_email: e.target.value })}
                  />
                </label>
                <label className="text-sm sm:col-span-2">
                  <span className="block font-medium">Repertorio (separado por comas)</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                    value={draft.repertoire}
                    placeholder="Polifonía renacentista, música sacra, folclore…"
                    onChange={(e) => setDraft({ ...draft, repertoire: e.target.value })}
                  />
                </label>
                <label className="text-sm">
                  <span className="block font-medium">Idiomas (separados por comas)</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                    value={draft.languages}
                    placeholder="es, ca, la…"
                    onChange={(e) => setDraft({ ...draft, languages: e.target.value })}
                  />
                </label>
              </div>
            </section>
          ) : null}

          {/* Bloque 3: Gestores */}
          <section className="rounded-2xl border border-osap-border bg-osap-surface p-6 shadow-card">
            <h2 className="text-xl text-osap-ink">Gestores de Chorus</h2>
            {creating ? (
              <label className="mt-3 block max-w-md text-sm">
                <span className="block font-medium">Gestor inicial (opcional)</span>
                <select
                  className="mt-1 w-full rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                  value={draft.manager_user_id}
                  onChange={(e) => setDraft({ ...draft, manager_user_id: e.target.value })}
                >
                  <option value="">— Sin gestor inicial —</option>
                  {users.map((user) => (
                    <option key={user.user_id} value={user.user_id}>
                      {user.nickname || user.name || user.email || user.user_id}
                    </option>
                  ))}
                </select>
              </label>
            ) : editingEntity ? (
              <div className="mt-3 space-y-3">
                {editingEntity.managers.length === 0 ? (
                  <p className="text-sm text-osap-muted">Esta entidad no tiene gestores asignados todavía.</p>
                ) : (
                  <ul className="divide-y divide-osap-border rounded-lg border border-osap-border">
                    {editingEntity.managers.map((manager) => (
                      <li key={manager.user_id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                        <span>
                          <strong>{manager.name || manager.user_id}</strong>
                          {manager.email ? <span className="ml-2 text-xs text-osap-muted">{manager.email}</span> : null}
                        </span>
                        <Button disabled={saving} onClick={() => void removeManager(manager.user_id)}>
                          Quitar
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex max-w-lg gap-2">
                  <select
                    className="flex-1 rounded-lg border border-osap-border bg-white px-3 py-2 text-sm"
                    value={managerId}
                    onChange={(e) => setManagerId(e.target.value)}
                  >
                    <option value="">— Seleccionar usuario para añadir como gestor —</option>
                    {availableManagers.map((user) => (
                      <option key={user.user_id} value={user.user_id}>
                        {user.nickname || user.name || user.email || user.user_id}
                      </option>
                    ))}
                  </select>
                  <Button disabled={saving || !managerId} onClick={() => void addManager()}>
                    Añadir gestor
                  </Button>
                </div>
              </div>
            ) : null}
          </section>

          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={saving || !draft.name.trim()} onClick={() => void save()}>
              {saving ? "Guardando…" : creating ? "Crear entidad" : "Guardar cambios"}
            </Button>
            <Button onClick={closeEditor}>Cancelar</Button>
            {editingGroup ? (
              <span className="ml-auto text-xs text-osap-muted">ID único: {editingGroup.id}</span>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
