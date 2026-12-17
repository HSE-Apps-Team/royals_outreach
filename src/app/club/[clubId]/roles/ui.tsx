"use client";

// Exec And Roles: a list of the club's roles beside an editor for the selected one (name,
// permissions and who has it). Ported from Royal Roll Call, with two changes: an area with one
// permission shows its switch on the area's row instead of in a dropdown, and within an area each
// permission brings the ones before it along.

import { useMemo, useRef, useState } from "react";
import "bootstrap-icons/font/bootstrap-icons.css";
import ClubSectionHeader from "@/app/components/clubSectionHeader";
import SectionHead from "@/app/components/sectionHead";
import Input from "@/app/components/input";
import Select from "@/app/components/select";
import IconButton from "@/app/components/iconButton";
import SaveButton from "@/app/components/saveButton";
import ClubSaveBar from "@/app/components/clubSaveBar";
import Switch from "@/app/components/switch";
import EmptyState from "@/app/components/emptyState";
import "@/app/css/club.css";
import { useToast } from "@/app/context/ToastContext";
import { fullName } from "@/lib/personName";
import { plural } from "@/lib/plural";
import { PERMISSION_AREAS, permissionsInArea, type PermissionArea, type PermissionKey } from "@/lib/clubPermissions";
import { saveClubRoles, type ClubRole } from "@/actions/roles";
import type { ClubMember } from "@/actions/members";

type ExecRolesUIProps = {
  clubId: number;
  clubName: string;
  initialRoles: ClubRole[];
  members: ClubMember[];
  /** A club exec's own permissions (they can only give out these); null for staff and admins. */
  grantable: PermissionKey[] | null;
};

// "New Role", or "New Role 2" and so on if that name is taken
function newRoleName(roles: ClubRole[]): string {
  const taken = new Set(roles.map((r) => r.roleName.trim().toLowerCase()));
  let name = "New Role";
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `New Role ${n}`;
  return name;
}

export default function ExecRolesUI({ clubId, clubName, initialRoles, members, grantable }: ExecRolesUIProps) {
  const { showToast } = useToast();
  const nextTempId = useRef(-1);

  const [roles, setRoles] = useState(initialRoles);
  const [saved, setSaved] = useState(initialRoles);
  const [deletedIds, setDeletedIds] = useState<number[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(initialRoles[0]?.roleId ?? null);
  /** Permission areas opened to show their permissions one by one. */
  const [openAreas, setOpenAreas] = useState<Set<PermissionArea>>(new Set());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const dirty = JSON.stringify(roles) !== JSON.stringify(saved) || deletedIds.length > 0;
  const current = roles.find((r) => r.roleId === selectedId) ?? roles[0];

  const memberById = useMemo(() => new Map(members.map((m) => [m.studentId, m])), [members]);
  const roleOfStudent = useMemo(
    () => new Map(roles.flatMap((r) => r.studentIds.map((id) => [id, r] as const))),
    [roles],
  );

  // Active members without a role, for Assign Student To This Role (one role each)
  const unassigned = members.filter(
    (m) => m.isActive && !m.leftSchool && !m.unknownStudent && !roleOfStudent.has(m.studentId),
  );

  // An exec can only turn on (or off) permissions their own role has
  const canGrant = (key: PermissionKey) => !grantable || grantable.includes(key);
  // ...and can't give out, take back or delete a saved role that has permissions beyond theirs
  const savedRole = current && saved.find((r) => r.roleId === current.roleId);
  const locked = !!grantable && !!savedRole && savedRole.permissions.some((k) => !canGrant(k));

  const updateCurrent = (fn: (r: ClubRole) => ClubRole) => {
    if (!current) return;
    setRoles((all) => all.map((r) => (r.roleId === current.roleId ? fn(r) : r)));
    setError("");
  };

  const addRole = () => {
    const role: ClubRole = { roleId: nextTempId.current--, roleName: newRoleName(roles), permissions: [], studentIds: [] };
    setRoles((all) => [...all, role]);
    setSelectedId(role.roleId);
  };

  const giveRole = (studentId: number) =>
    updateCurrent((r) => ({ ...r, studentIds: [...r.studentIds.filter((id) => id !== studentId), studentId] }));

  // Sets how many of an area's permissions are on: the first `level` of them
  const setAreaLevel = (area: PermissionArea, level: number) => {
    const keys = permissionsInArea(area).map((p) => p.key);
    updateCurrent((r) => ({
      ...r,
      permissions: [...r.permissions.filter((k) => !keys.includes(k)), ...keys.slice(0, level)],
    }));
  };

  // Turning one on brings the ones before it; turning one off takes the ones after it
  const togglePermission = (area: PermissionArea, index: number, on: boolean) => setAreaLevel(area, on ? index + 1 : index);

  const toggleOpen = (area: PermissionArea) =>
    setOpenAreas((open) => {
      const next = new Set(open);
      if (next.has(area)) next.delete(area);
      else next.add(area);
      return next;
    });

  const deleteRole = (role: ClubRole) => {
    setRoles((all) => all.filter((r) => r.roleId !== role.roleId));
    if (role.roleId > 0) setDeletedIds((ids) => [...ids, role.roleId]);
    setSelectedId(roles.find((r) => r.roleId !== role.roleId)?.roleId ?? null);
  };

  const handleSave = async () => {
    if (saving) return;
    if (roles.some((r) => !r.roleName.trim())) {
      setError("Every role needs a name.");
      return;
    }
    setSaving(true);
    try {
      const result = await saveClubRoles(clubId, roles, deletedIds);
      if (!result.success) {
        setError(result.error);
        return;
      }
      const selectedName = current?.roleName.trim().toLowerCase();
      const reselected = result.roles.find((r) => r.roleName.toLowerCase() === selectedName);
      setRoles(result.roles);
      setSaved(result.roles);
      setDeletedIds([]);
      setSelectedId(reselected?.roleId ?? result.roles[0]?.roleId ?? null);
      setError("");
      showToast("Exec roles saved.", "success");
    } catch {
      showToast("Could not save exec roles.", "danger");
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = () => {
    setRoles(saved);
    setDeletedIds([]);
    setError("");
    if (!saved.some((r) => r.roleId === selectedId)) setSelectedId(saved[0]?.roleId ?? null);
  };

  return (
    <div className="club-groups">
      <ClubSectionHeader
        title="Exec And Roles"
        subtitle="Create roles, choose what each role can access, and assign them to student execs."
        clubName={clubName}
        actions={
          <SaveButton size="sm" variant="secondary" icon="plus-circle" onClick={addRole}>
            Add Role
          </SaveButton>
        }
      />

      {grantable && <p className="club-muted-line">You can only give out permissions your own role has.</p>}

      <div className="club-groups-layout">
        {/* Role list */}
        <div className="club-groups-list" role="tablist" aria-label="Exec roles">
          {roles.length === 0 ? (
            <EmptyState size="sm" message="No roles yet. Add one, like President or Treasurer." />
          ) : (
            roles.map((r) => (
              <button
                key={r.roleId}
                type="button"
                role="tab"
                aria-selected={r.roleId === current?.roleId}
                className={`club-groups-list-item ${r.roleId === current?.roleId ? "club-groups-list-item-active" : ""}`.trim()}
                onClick={() => setSelectedId(r.roleId)}
              >
                <span className="club-groups-list-name">{r.roleName || "Untitled Role"}</span>
                <span className="club-muted-line">
                  {plural(r.permissions.length, "Permission")} · {plural(r.studentIds.length, "Student")}
                </span>
              </button>
            ))
          )}
        </div>

        {/* Role editor */}
        {current && (
          <div className="club-groups-editor">
            <div className="club-groups-name-row">
              <Input
                label="Role Name"
                placeholder="e.g. President"
                value={current.roleName}
                error={error && !current.roleName.trim() ? "Name is required." : undefined}
                onChange={(e) => updateCurrent((r) => ({ ...r, roleName: e.target.value }))}
                className="club-groups-name"
              />
              <IconButton icon="trash" label="Delete Role" disabled={locked} onClick={() => deleteRole(current)} />
            </div>

            {locked && (
              <p className="club-muted-line">
                This role has permissions your own role doesn&apos;t, so you can rename it but not change who has it.
              </p>
            )}

            {/* Permissions: one row per area. One permission: its switch on the row. More: opened to switch them one by one. */}
            <div className="club-groups-block">
              <SectionHead>Permissions</SectionHead>
              <div className="club-roles-areas">
                {PERMISSION_AREAS.map((area) => {
                  const ps = permissionsInArea(area);
                  const on = ps.filter((p) => current.permissions.includes(p.key)).length;

                  if (ps.length === 1) {
                    const [p] = ps;
                    return (
                      <div key={area} className="club-roles-area">
                        <div className="club-roles-area-head">
                          <div className="club-roles-area-single">
                            <div className="club-roles-area-name">{p.name}</div>
                            <div className="club-muted-line">{p.description}</div>
                          </div>
                          <Switch
                            ariaLabel={p.name}
                            checked={on === 1}
                            disabled={!canGrant(p.key)}
                            onChange={(checked) => setAreaLevel(area, checked ? 1 : 0)}
                          />
                        </div>
                      </div>
                    );
                  }

                  const open = openAreas.has(area);
                  return (
                    <div key={area} className="club-roles-area">
                      <div className="club-roles-area-head">
                        <button
                          type="button"
                          className="club-roles-area-toggle"
                          aria-expanded={open}
                          onClick={() => toggleOpen(area)}
                        >
                          <i className={`bi bi-chevron-${open ? "down" : "right"}`} aria-hidden="true" />
                          <span className="club-roles-area-name">{area}</span>
                          <span className="club-muted-line">
                            {on === 0 ? "No Access" : on === ps.length ? "Full Access" : ps[on - 1].name}
                          </span>
                        </button>
                        <Switch
                          label="Allow All"
                          checked={on === ps.length}
                          disabled={!ps.every((p) => canGrant(p.key))}
                          onChange={(all) => setAreaLevel(area, all ? ps.length : 0)}
                        />
                      </div>
                      {open && (
                        <div className="club-roles-perms">
                          {ps.map((p, i) => (
                            <div key={p.key} className="club-roles-perm">
                              <div className="club-roles-perm-text">
                                <div className="club-roles-perm-name">{p.name}</div>
                                <div className="club-muted-line">{p.description}</div>
                              </div>
                              <Switch
                                ariaLabel={p.name}
                                checked={current.permissions.includes(p.key)}
                                disabled={!canGrant(p.key)}
                                onChange={(checked) => togglePermission(area, i, checked)}
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Students with this role */}
            <div className="club-groups-block">
              <SectionHead>Students With This Role</SectionHead>
              {current.studentIds.length === 0 ? (
                <p className="club-muted-line">No students have this role.</p>
              ) : (
                <div className="club-groups-results">
                  {current.studentIds.map((id) => {
                    const m = memberById.get(id);
                    const name = m ? fullName(m) : `Student ${id}`;
                    return (
                      <div key={id} className="club-groups-result">
                        <span className="club-groups-result-text">
                          <span className="club-groups-result-name">{name}</span>
                          {m && !m.isActive && <span className="club-muted-line"> · Inactive, no access until reactivated</span>}
                        </span>
                        <span className="club-muted-line">ID {id}</span>
                        <IconButton
                          icon="x-lg"
                          label={`Take the role from ${name}`}
                          disabled={locked}
                          onClick={() => updateCurrent((r) => ({ ...r, studentIds: r.studentIds.filter((s) => s !== id) }))}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
              <Select
                ariaLabel="Assign Student To This Role"
                placeholder={unassigned.length ? "Assign Student To This Role" : "Every active member has a role"}
                options={unassigned.map((m) => ({ value: String(m.studentId), label: `${fullName(m)} · ID ${m.studentId}` }))}
                value=""
                disabled={locked || unassigned.length === 0}
                onChange={(e) => e.target.value && giveRole(Number(e.target.value))}
              />
            </div>
          </div>
        )}
      </div>

      {error && (
        <p className="club-error" role="alert">
          {error}
        </p>
      )}

      <ClubSaveBar dirty={dirty} saving={saving} onDiscard={handleDiscard} onSave={handleSave} />
    </div>
  );
}
