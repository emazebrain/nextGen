/** Team (design doc §5.2), for clinic managers: who works in this clinic. Invites come with email delivery. */
import { useState } from "react";
import { Alert, Avatar, Card, Chip, DataList, MazeLoader, PageHeader, type Column } from "@emb/ui";
import { useMe, useStaff, type StaffMember } from "../api/queries.ts";
import { DeleteUserButton } from "./delete-user.tsx";
import { useT } from "../i18n/index.tsx";
import { useClinic } from "../lib/clinic.tsx";
import { useTitle } from "../lib/title.ts";
import { LoadError } from "./shared.tsx";

export function TeamPage() {
  const t = useT();
  const { clinicId, clinics } = useClinic();
  const staff = useStaff(clinicId);
  const me = useMe();
  const [notice, setNotice] = useState<string | null>(null);
  // A clinic's manager (and the organisation's admin, and the system admin) can delete the people they manage.
  const manages = !!me.data?.is_platform_admin || !!me.data?.memberships.some((m) => (m.role === "clinic_manager" && m.clinic_id === clinicId) || m.role === "org_admin");
  useTitle(t("team.title"));
  const columns: Column<StaffMember>[] = [
    { id: "name", header: t("team.col.name"), primary: true, cell: (s) => s.full_name },
    {
      id: "role",
      header: t("team.col.role"),
      cell: (s) => (
        <span className="chips">
          {s.roles.map((r) => (
            <Chip key={r} tone={r === "clinic_manager" || r === "org_admin" ? "brand" : "neutral"}>
              {t("shell.role", { role: r })}
            </Chip>
          ))}
        </span>
      ),
    },
    { id: "email", header: t("team.col.email"), cell: (s) => <bdi dir="ltr">{s.email}</bdi> },
    ...(manages
      ? [
          {
            id: "actions",
            header: t("admin.users.actions"),
            cell: (s: StaffMember) => (s.id !== me.data?.user.id ? <DeleteUserButton user={s} onDeleted={(name) => setNotice(t("deleteUser.done", { name }))} /> : null),
          },
        ]
      : []),
  ];
  return (
    <div className="app-page">
      <PageHeader title={t("team.title")} description={clinics.find((c) => c.id === clinicId)?.name} />
      {notice && <Alert tone="info">{notice}</Alert>}
      {staff.isPending ? (
        <MazeLoader label={t("common.loading")} />
      ) : staff.isError ? (
        <LoadError error={staff.error} retry={() => void staff.refetch()} />
      ) : (
        <Card padded={false}>
          <DataList rows={staff.data} columns={columns} getRowKey={(s) => s.id} caption={t("team.caption")} leading={(s) => <Avatar name={s.full_name} size={36} />} />
        </Card>
      )}
    </div>
  );
}
