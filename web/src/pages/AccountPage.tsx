import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { apiClient } from "../api/ApiClient";
import { authClient, type UserProfile } from "../api/AuthClient";
import type { AmigosGroup, AmigosGroupCatalog, AmigosMyGroup } from "../api/types";
import { useAuth } from "../state/auth";

export function AccountPage() {
  const { user, accessToken, refreshProfile, isAuthenticated } = useAuth();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [groups, setGroups] = useState<AmigosMyGroup[]>([]);
  const [allGroups, setAllGroups] = useState<AmigosGroup[]>([]);
  const [requestGroupId, setRequestGroupId] = useState("");
  const [requestCatalog, setRequestCatalog] = useState<AmigosGroupCatalog>({ admin: [], musical: [], section: [] });
  const [requestAdmin, setRequestAdmin] = useState("");
  const [requestMusical, setRequestMusical] = useState("");
  const [requestSection, setRequestSection] = useState("");
  const [requestCode, setRequestCode] = useState("");
  const [codeLookupMsg, setCodeLookupMsg] = useState<string | null>(null);
  const [resolvingCode, setResolvingCode] = useState(false);
  const [name, setName] = useState(user?.name ?? "");
  const [nickname, setNickname] = useState(user?.nickname ?? "");
  const [phone, setPhone] = useState(user?.phone ?? "");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = async () => {
    if (!accessToken) return;
    try {
      const [me, myGroups, visibleGroups] = await Promise.all([
        authClient.me(accessToken),
        apiClient.getAmigosMyGroups().catch(() => []),
        apiClient.getAmigosGroups().catch(() => []),
      ]);
      setProfile(me);
      setGroups(myGroups);
      setAllGroups(visibleGroups);
      setName(me.name ?? "");
      setNickname(me.nickname ?? "");
      setPhone(me.phone ?? "");
      await refreshProfile();
    } catch {
      setError("No se pudo cargar tu ficha de usuario.");
    }
  };

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  useEffect(() => {
    if (!requestGroupId) {
      setRequestCatalog({ admin: [], musical: [], section: [] });
      setRequestAdmin("");
      setRequestMusical("");
      setRequestSection("");
      return;
    }
    const existing = groups.find(({ group }) => group.id === requestGroupId);
    setRequestAdmin(existing?.admin_role_id ?? "");
    setRequestMusical(existing?.musical_role_id ?? "");
    setRequestSection(existing?.section_id ?? "");
    let cancelled = false;
    void apiClient
      .getAmigosGroupCatalog(requestGroupId)
      .then((cat) => {
        if (!cancelled) setRequestCatalog(cat);
      })
      .catch(() => {
        if (!cancelled) setRequestCatalog({ admin: [], musical: [], section: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [requestGroupId, groups]);

  if (!isAuthenticated()) {
    return (
      <div className="mx-auto max-w-2xl">
        <p className="text-sm text-osap-muted">
          Inicia sesión para ver tu ficha.{" "}
          <Link to="/" className="text-osap-accent">
            Volver
          </Link>
        </p>
      </div>
    );
  }

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await action();
      await reload();
      setMessage(success);
    } catch {
      setError("No se pudo guardar el cambio.");
    } finally {
      setBusy(false);
    }
  };

  const selectedMembership = groups.find(({ group }) => group.id === requestGroupId) ?? null;

  const lookupCode = async () => {
    const clean = requestCode.trim();
    if (!clean) {
      setCodeLookupMsg(null);
      return;
    }
    setResolvingCode(true);
    setCodeLookupMsg(null);
    setError(null);
    try {
      const found = await apiClient.resolveAmigosGroupByCode(clean);
      setRequestGroupId(found.id);
      if (!allGroups.some((g) => g.id === found.id)) {
        setAllGroups((prev) => [...prev, found]);
      }
      setCodeLookupMsg(`Código válido para: ${found.name}`);
    } catch {
      setCodeLookupMsg("Código no encontrado o caducado. Puedes elegir el grupo manualmente.");
    } finally {
      setResolvingCode(false);
    }
  };

  // Lista unificada (sin duplicar grupos de Amigos y entidades de osap-auth por UUID)
  const unifiedGroups = (() => {
    const seen = new Set<string>();
    const out: Array<{
      id: string;
      name: string;
      kind: string;
      roleLabel: string;
      canOpen: boolean;
      openTo: string;
    }> = [];
    for (const { group, role } of groups) {
      seen.add(group.id);
      out.push({
        id: group.id,
        name: group.name,
        kind: group.kind === "coral" ? "Coral" : String(group.kind),
        roleLabel: role === "admin" ? "administración" : "miembro",
        canOpen: true,
        openTo:
          role === "admin"
            ? `/mis/corales/${encodeURIComponent(group.id)}`
            : `/amigos/corales/${encodeURIComponent(group.id)}`,
      });
    }
    for (const m of profile?.memberships ?? []) {
      const eid = m.entity_id ?? m.id;
      if (seen.has(eid)) continue;
      seen.add(eid);
      out.push({
        id: eid,
        name: m.entity_name,
        kind: m.entity_kind === "coral" ? "Coral" : m.entity_kind,
        roleLabel: m.status === "approved" ? "aprobada" : m.status,
        canOpen: false,
        openTo: "",
      });
    }
    return out;
  })();

  const submitRequest = async () => {
    if (!requestGroupId) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await apiClient.requestAmigosMembership(requestGroupId, {
        code: selectedMembership ? null : requestCode.trim() || null,
        admin_role_id: requestAdmin || null,
        musical_role_id: requestMusical || null,
        section_id: requestSection || null,
      });
      await reload();
      setMessage(
        selectedMembership
          ? "Roles en el grupo actualizados."
          : result.status === "active"
            ? "Acceso concedido con el código de invitación."
            : "Solicitud enviada; la administración del grupo debe aprobarla.",
      );
      if (!selectedMembership) {
        setRequestGroupId("");
        setRequestCode("");
      }
    } catch {
      setError("No se pudo guardar la solicitud o los roles en el grupo.");
    } finally {
      setBusy(false);
    }
  };

  const saveName = () => {
    if (!accessToken || !name.trim()) {
      setError("Indica tu nombre visible.");
      return;
    }
    if (nickname.trim() && (nickname.trim().length < 3 || nickname.trim().length > 30)) {
      setError("El nickname debe tener entre 3 y 30 caracteres.");
      return;
    }
    void run(
      () => authClient.updateMe(accessToken, name.trim(), nickname.trim() || undefined),
      "Datos actualizados.",
    );
  };

  const savePhone = () => {
    if (!accessToken) return;
    const cleaned = phone.replace(/[\s().\-/]/g, "");
    if (cleaned && !/^\+?[0-9]{7,15}$/.test(cleaned)) {
      setError("Teléfono inválido: usa 7-15 dígitos con + opcional.");
      return;
    }
    void run(
      () => authClient.updatePhone(accessToken, phone.trim() || null),
      phone.trim() ? "Teléfono guardado." : "Teléfono eliminado.",
    );
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-xl font-semibold">Mi cuenta</h1>
      {error && <p className="text-sm text-red-500">{error}</p>}
      {message && <p className="text-sm text-emerald-600">{message}</p>}

      <section className="space-y-3 rounded border border-osap-border bg-osap-surface p-4">
        <h2 className="text-sm font-semibold">Datos de cuenta</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-osap-ink">
            Nombre visible
            <input
              value={name}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-900 shadow-sm focus:border-osap-accent focus:outline-none focus:ring-2 focus:ring-osap-accent/20"
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-osap-ink">
            Nickname (opcional)
            <input
              value={nickname}
              disabled={busy}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="Si lo dejas vacío, se genera automáticamente"
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-900 shadow-sm focus:border-osap-accent focus:outline-none focus:ring-2 focus:ring-osap-accent/20"
            />
          </label>
        </div>
        <button
          className="rounded-lg bg-osap-accent px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:opacity-95"
          disabled={busy}
          onClick={saveName}
        >
          Guardar nombre y nickname
        </button>
        <p className="text-sm text-osap-muted">Email: <strong className="text-osap-ink">{profile?.email ?? user?.email ?? "—"}</strong></p>
        <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-osap-ink">
          Teléfono (opcional, para WhatsApp)
          <div className="flex gap-2">
            <input
              value={phone}
              disabled={busy}
              maxLength={32}
              placeholder="+34 600 123 456"
              onChange={(e) => setPhone(e.target.value)}
              className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-900 shadow-sm focus:border-osap-accent focus:outline-none focus:ring-2 focus:ring-osap-accent/20"
            />
            <button
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-osap-ink hover:bg-slate-50"
              disabled={busy}
              onClick={savePhone}
            >
              Guardar
            </button>
          </div>
        </label>
      </section>

      <section className="space-y-3 rounded border border-osap-border bg-osap-surface p-4">
        <h2 className="text-sm font-semibold">Mis grupos y entidades</h2>
        {unifiedGroups.length === 0 ? (
          <p className="text-sm text-osap-muted">
            No perteneces a ningún grupo todavía. Si tienes un código de invitación, introdúcelo abajo.
          </p>
        ) : (
          <ul className="space-y-2 text-sm">
            {unifiedGroups.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>{item.name}</strong>{" "}
                  <span className="text-osap-muted">
                    ({item.kind}) · {item.roleLabel}
                  </span>
                </span>
                {item.canOpen ? (
                  <Link to={item.openTo} className="text-osap-accent hover:underline">
                    Abrir
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3 rounded border border-osap-border bg-osap-surface p-4">
        <h2 className="text-sm font-semibold">
          {selectedMembership ? "Roles y sección en el grupo" : "Unirse a un grupo o configurar roles"}
        </h2>

        {/* Código de invitación EN PRIMER LUGAR: si lo indica, detectamos el grupo automáticamente */}
        <div className="rounded-lg border border-osap-border bg-white/70 p-3">
          <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-osap-ink">
            ¿Tienes un código de invitación? (identifica el grupo automáticamente)
            <div className="flex gap-2">
              <input
                value={requestCode}
                onChange={(e) => setRequestCode(e.target.value)}
                onBlur={() => {
                  if (requestCode.trim() && !requestGroupId) void lookupCode();
                }}
                className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-900 shadow-sm focus:border-osap-accent focus:outline-none focus:ring-2 focus:ring-osap-accent/20"
                placeholder="Ej. 7KQ4M2"
              />
              <button
                type="button"
                disabled={resolvingCode || !requestCode.trim()}
                onClick={() => void lookupCode()}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-osap-ink hover:bg-slate-50 disabled:opacity-50"
              >
                {resolvingCode ? "Buscando…" : "Comprobar código"}
              </button>
            </div>
          </label>
          {codeLookupMsg ? (
            <p className="mt-1.5 text-xs text-osap-muted">{codeLookupMsg}</p>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-osap-ink">
            Nombre del grupo
            <select
              value={requestGroupId}
              onChange={(e) => setRequestGroupId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-900 shadow-sm focus:border-osap-accent focus:outline-none focus:ring-2 focus:ring-osap-accent/20"
            >
              <option value="">— Elegir grupo —</option>
              {allGroups.map((group) => {
                const isMine = groups.some(({ group: mine }) => mine.id === group.id);
                return (
                  <option key={group.id} value={group.id}>
                    {group.name} ({group.kind === "coral" ? "Coral" : group.kind})
                    {isMine ? " · Miembro" : ""}
                  </option>
                );
              })}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-osap-ink">
            Cargo administrativo
            <select
              value={requestAdmin}
              disabled={!requestGroupId}
              onChange={(e) => setRequestAdmin(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-900 shadow-sm focus:border-osap-accent focus:outline-none focus:ring-2 focus:ring-osap-accent/20 disabled:bg-slate-100 disabled:opacity-60"
            >
              <option value="">Sin cargo</option>
              {requestCatalog.admin.map((item) => (
                <option key={item.id ?? item.name} value={item.id ?? ""}>{item.name}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-osap-ink">
            Rol musical
            <select
              value={requestMusical}
              disabled={!requestGroupId}
              onChange={(e) => setRequestMusical(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-900 shadow-sm focus:border-osap-accent focus:outline-none focus:ring-2 focus:ring-osap-accent/20 disabled:bg-slate-100 disabled:opacity-60"
            >
              <option value="">Sin rol musical</option>
              {requestCatalog.musical.map((item) => (
                <option key={item.id ?? item.name} value={item.id ?? ""}>{item.name}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-osap-ink">
            Sección / cuerda
            <select
              value={requestSection}
              disabled={!requestGroupId}
              onChange={(e) => setRequestSection(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-slate-900 shadow-sm focus:border-osap-accent focus:outline-none focus:ring-2 focus:ring-osap-accent/20 disabled:bg-slate-100 disabled:opacity-60"
            >
              <option value="">Sin sección</option>
              {requestCatalog.section.map((item) => (
                <option key={item.id ?? item.name} value={item.id ?? ""}>{item.name}</option>
              ))}
            </select>
          </label>
        </div>
        <button
          type="button"
          disabled={!requestGroupId || busy}
          onClick={() => void submitRequest()}
          className="rounded-lg bg-osap-accent px-4 py-2 text-sm font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-50"
        >
          {selectedMembership ? "Guardar roles en el grupo" : "Enviar solicitud"}
        </button>
      </section>
    </div>
  );
}




