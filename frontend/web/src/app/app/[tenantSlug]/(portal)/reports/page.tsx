import Link from "next/link";
import { redirect } from "next/navigation";

import { getStudents } from "@/lib/api/students";
import { getSessionContext } from "@/lib/auth/session";

export default async function ReportCardsPage({ params }: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const base = `/app/${encodeURIComponent(tenantSlug)}`;
  const session = await getSessionContext();
  if (!session || session.tenantSlug !== tenantSlug || !session.permissions.includes("students.read")) {
    redirect(`${base}/dashboard`);
  }

  const students = await getStudents();
  return (
    <section className="space-y-4">
      <h1 className="text-3xl font-bold tracking-tight">Report Cards</h1>
      <p className="text-muted-foreground">Select a student to open their report and choose an academic term.</p>
      {students.length === 0 ? <p>No students found.</p> : (
        <ul className="divide-y rounded-xl border bg-card">
          {students.map(student => (
            <li key={student.id}>
              <Link className="flex flex-wrap justify-between gap-2 px-4 py-3 hover:bg-muted" href={`${base}/students/${student.id}/reports`}>
                <span>{[student.firstName, student.middleName, student.lastName].filter(Boolean).join(" ")}</span>
                <span className="text-sm text-muted-foreground">{student.admissionNumber}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
