"use client";

import { useActionState, useState } from "react";
import { Plus, UserCog, X } from "lucide-react";

import type { StaffMember } from "@/lib/repositories/staff";
import { ROLES, ROLE_LABEL, type Role } from "@/lib/auth/roles";
import { CAPABILITIES, CAPABILITY_HINT, CAPABILITY_LABEL } from "@/lib/auth/capabilities";
import { IDLE } from "@/lib/admin/validation";
import { createStaff, grantRole, revokeRole, deactivateStaff, saveCapabilities } from "@/app/admin/_actions/staff";
import { Modal } from "@/components/admin/Modal";
import { useActionResult } from "@/components/admin/useActionResult";
import { Badge, Banner, Button, Field, Select, SubmitButton, TextInput } from "@/components/admin/primitives";
import { Td, Th } from "@/components/admin/ui";

type Loc = { id: string; name: string };

export function StaffManager({ staff, locations, canDeactivate, canSetAccess }: { staff: StaffMember[]; locations: Loc[]; canDeactivate: boolean; canSetAccess: boolean }) {
  const [addOpen, setAddOpen] = useState(false);
  const [managing, setManaging] = useState<StaffMember | null>(null);

  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" /> Add staff</Button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-sand bg-surface">
        <table className="w-full border-collapse">
          <thead className="border-b border-sand bg-bg/40"><tr><Th>Name</Th><Th>Email</Th><Th>Roles</Th><Th className="w-px" /></tr></thead>
          <tbody className="divide-y divide-sand">
            {staff.map((s) => (
              <tr key={s.id} className="hover:bg-bg/30">
                <Td className="font-medium">{s.name ?? "—"}</Td>
                <Td className="text-body">{s.email}</Td>
                <Td>
                  <div className="flex flex-wrap gap-1.5">
                    {s.grants.map((g, i) => <Badge key={i} tone="accent">{ROLE_LABEL[g.role]} · {g.locationName}</Badge>)}
                    {/* A role alone no longer says what somebody can open, so
                        a restricted login has to say so where the roles are
                        read — otherwise the row looks like full access. */}
                    {s.capabilities.length > 0 && (
                      <Badge tone="off">{s.capabilities.length} section{s.capabilities.length === 1 ? "" : "s"} only</Badge>
                    )}
                  </div>
                </Td>
                <Td className="text-right"><Button variant="ghost" onClick={() => setManaging(s)}><UserCog className="h-4 w-4" /></Button></Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add staff" description="Create an account (or promote an existing user) and assign a role.">
        <AddStaffForm locations={locations} onDone={() => setAddOpen(false)} />
      </Modal>
      <Modal open={managing !== null} onClose={() => setManaging(null)} title={managing ? `Manage ${managing.name ?? managing.email}` : "Manage"}>
        {managing && <ManageStaff key={managing.id} member={managing} locations={locations} canDeactivate={canDeactivate} canSetAccess={canSetAccess} onDone={() => setManaging(null)} />}
      </Modal>
    </>
  );
}

function RoleLocationFields({ locations }: { locations: Loc[] }) {
  return (
    <div className="grid grid-cols-2 gap-4">
      <Field label="Role" htmlFor="role">
        <Select id="role" name="role" defaultValue="staff">
          {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </Select>
      </Field>
      <Field label="Location" htmlFor="locationId" hint="Blank = all locations (org-wide).">
        <Select id="locationId" name="locationId" defaultValue="">
          <option value="">All locations</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </Select>
      </Field>
    </div>
  );
}

function AddStaffForm({ locations, onDone }: { locations: Loc[]; onDone: () => void }) {
  const [state, action] = useActionState(createStaff, IDLE);
  useActionResult(state, onDone);
  return (
    <form action={action} className="flex flex-col gap-4">
      <Banner state={state} />
      <div className="grid grid-cols-2 gap-4">
        <Field label="Name" htmlFor="name" required error={state.errors?.name}><TextInput id="name" name="name" defaultValue={state.values?.name} /></Field>
        <Field label="Email" htmlFor="email" required error={state.errors?.email}><TextInput id="email" name="email" type="email" defaultValue={state.values?.email} /></Field>
      </div>
      <Field label="Temporary password" htmlFor="password" required error={state.errors?.password} hint="Share securely; they can change it later."><TextInput id="password" name="password" type="text" /></Field>
      <RoleLocationFields locations={locations} />
      <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onDone}>Cancel</Button><SubmitButton>Add staff</SubmitButton></div>
    </form>
  );
}

function ManageStaff({ member, locations, canDeactivate, canSetAccess, onDone }: { member: StaffMember; locations: Loc[]; canDeactivate: boolean; canSetAccess: boolean; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="mb-2 text-sm font-medium text-text">Current roles</p>
        <div className="flex flex-col gap-2">
          {member.grants.map((g, i) => (
            <div key={i} className="flex items-center justify-between rounded-md border border-sand px-3 py-2">
              <span className="text-sm">{ROLE_LABEL[g.role]} · {g.locationName}</span>
              <RevokeButton profileId={member.id} role={g.role} locationId={g.locationId} />
            </div>
          ))}
          {member.grants.length === 0 && <p className="text-sm text-body">No roles.</p>}
        </div>
      </div>

      <GrantForm profileId={member.id} locations={locations} />

      {canSetAccess && <AccessForm member={member} />}

      {canDeactivate && (
        <div className="border-t border-sand pt-4">
          <DeactivateButton profileId={member.id} onDone={onDone} />
        </div>
      )}
    </div>
  );
}

function GrantForm({ profileId, locations }: { profileId: string; locations: Loc[] }) {
  const [state, action] = useActionState(grantRole, IDLE);
  useActionResult(state);
  return (
    <form action={action} className="rounded-lg border border-sand bg-bg/30 p-4">
      <Banner state={state} />
      <p className="my-2 text-sm font-medium text-text">Add a role</p>
      <input type="hidden" name="profileId" value={profileId} />
      <RoleLocationFields locations={locations} />
      <div className="mt-3 flex justify-end"><SubmitButton variant="secondary">Add role</SubmitButton></div>
    </form>
  );
}

function RevokeButton({ profileId, role, locationId }: { profileId: string; role: Role; locationId: string | null }) {
  const [state, action] = useActionState(revokeRole, IDLE);
  useActionResult(state);
  return (
    <form action={action} onSubmit={(e) => { if (!window.confirm("Remove this role?")) e.preventDefault(); }}>
      <input type="hidden" name="profileId" value={profileId} />
      <input type="hidden" name="role" value={role} />
      {locationId && <input type="hidden" name="locationId" value={locationId} />}
      <button type="submit" aria-label="Remove role" className="text-body hover:text-primary"><X className="h-4 w-4" /></button>
    </form>
  );
}

function DeactivateButton({ profileId, onDone }: { profileId: string; onDone: () => void }) {
  const [state, action] = useActionState(deactivateStaff, IDLE);
  useActionResult(state, onDone);
  return (
    <form action={action} onSubmit={(e) => { if (!window.confirm("Remove ALL access for this staff member?")) e.preventDefault(); }}>
      <input type="hidden" name="profileId" value={profileId} />
      <SubmitButton variant="danger">Deactivate (remove all access)</SubmitButton>
    </form>
  );
}

/**
 * Which sections of the panel this login may open.
 *
 * Nothing ticked means no restriction — the wording says so out loud, because
 * an empty set of boxes reads as "no access" and somebody would otherwise tick
 * every box to achieve what leaving them all clear already does.
 *
 * Super admins are not editable here: there is no level above them to undo a
 * mistake. The server refuses it too; this only saves the round trip.
 */
function AccessForm({ member }: { member: StaffMember }) {
  const [state, action] = useActionState(saveCapabilities, IDLE);
  useActionResult(state);

  const isSuperAdmin = member.grants.some((g) => g.role === "super_admin");
  const restricted = member.capabilities.length > 0;

  if (isSuperAdmin) {
    return (
      <div className="border-t border-sand pt-4">
        <p className="mb-1 text-sm font-medium text-text">Section access</p>
        <p className="text-sm text-body">A super admin always has every section. Lower their role to restrict them.</p>
      </div>
    );
  }

  return (
    <form action={action} className="border-t border-sand pt-4">
      <input type="hidden" name="profileId" value={member.id} />

      <p className="mb-1 text-sm font-medium text-text">Section access</p>
      <p className="mb-3 text-xs text-body">
        {restricted
          ? "Only the ticked sections are visible to them. Untick everything to give back whatever their role allows."
          : "Nothing ticked — they currently see everything their role allows. Tick some to restrict them to those sections."}
      </p>

      <Banner state={state} />

      <div className="mt-3 flex flex-col gap-2">
        {CAPABILITIES.map((c) => (
          <label key={c} className="flex items-start gap-2 rounded-md border border-sand px-3 py-2 hover:bg-bg/30">
            <input
              type="checkbox"
              name="capability"
              value={c}
              defaultChecked={member.capabilities.includes(c)}
              className="mt-0.5"
            />
            <span className="min-w-0">
              <span className="block text-sm text-text">{CAPABILITY_LABEL[c]}</span>
              <span className="block text-xs text-body">{CAPABILITY_HINT[c]}</span>
            </span>
          </label>
        ))}
      </div>

      <p className="mt-3 text-xs text-body">
        Access never adds to a role — someone who isn&rsquo;t senior enough for a section still can&rsquo;t open it after
        ticking. They may need to sign out and back in for the menu to change.
      </p>

      <div className="mt-3 flex justify-end">
        <SubmitButton>Save access</SubmitButton>
      </div>
    </form>
  );
}
