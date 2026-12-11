"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import type { TeacherPortal } from "@/types/teacher";
import { downloadTimetablePdf, printTimetable } from "@/lib/timetable-pdf";
import { Button } from "@/components/ui/button";
import { groupStudentsByClass, StudentPicker } from "@/components/teacher/student-picker";
import { ClassTimetables, dayName } from "@/components/teacher/class-timetable";

type SubjectAssignment = TeacherPortal["subjects"][number];

export function groupAssignmentsBySubject(assignments: SubjectAssignment[]) {
  const groups = new Map<string, { id: string; name: string; code: string; classes: SubjectAssignment[] }>();
  for (const assignment of assignments) {
    const group = groups.get(assignment.subjectId) ?? {
      id: assignment.subjectId, name: assignment.subjectName, code: assignment.subjectCode, classes: [],
    };
    group.classes.push(assignment);
    groups.set(assignment.subjectId, group);
  }
  return [...groups.values()]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id))
    .map(group => ({
      ...group,
      classes: group.classes.sort((a, b) => a.className.localeCompare(b.className, undefined, { numeric: true }) || a.classGroupId.localeCompare(b.classGroupId)),
    }));
}

export function TeacherPortalView({ data, section = "dashboard", schoolName = "School timetable", tenantSlug }: { data: TeacherPortal; section?: string; schoolName?: string; tenantSlug?: string }) {
  const routeParams = useParams<{ tenantSlug: string }>();
  const resolvedTenantSlug = tenantSlug ?? routeParams.tenantSlug;
  const title = section === "profile" ? "My Profile" : section === "classes" ? "My Classes" : section === "students" ? "My Students" : section === "subjects" ? "My Subjects" : section === "timetable" ? "My Timetable" : "Teacher Dashboard";
  const studentGroups = groupStudentsByClass(data.students);
  const studentsByClass = new Map(studentGroups.map(group => [group.id, group.students]));
  const timetableLines = data.timetable.map(item => `${dayName(item.dayOfWeek)} | ${item.startTime}–${item.endTime} | ${item.className} | ${item.subjectName}`);
  const exportTeacherTimetable = () => downloadTimetablePdf("my-teacher-timetable.pdf", "Teacher Timetable", [`School: ${schoolName}`, `Teacher: ${data.profile.name}`, `Session: ${data.academic.sessionName ?? "—"}`, `Term: ${data.academic.termName ?? "—"}`, "", ...timetableLines], "a4-landscape", schoolName);
  const printTeacherTimetable = () => printTimetable("Teacher Timetable", [`School: ${schoolName}`, `Teacher: ${data.profile.name}`, `Session: ${data.academic.sessionName ?? "—"}`, `Term: ${data.academic.termName ?? "—"}`, "", ...timetableLines]);

  return <div className="space-y-6">
    <div><h1 className="text-3xl font-bold tracking-tight">{title}</h1><p className="mt-1 text-sm text-muted-foreground">Welcome back, {data.profile.name}. {data.academic.sessionName ?? "No active academic session has been configured."}</p></div>
    {section === "profile" ? <div className="rounded-xl border bg-card p-6"><h2 className="font-semibold">Staff profile</h2><dl className="mt-4 grid gap-4 sm:grid-cols-2">{[["Staff number", data.profile.staffNumber], ["Email", data.profile.email ?? "—"], ["Phone", data.profile.phone], ["Role", data.profile.jobTitle], ["Department", data.profile.department ?? "—"], ["Employment date", data.profile.employmentDate]].map(([label, value]) => <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt><dd className="mt-1 font-medium">{value}</dd></div>)}</dl></div> : <>
      <div className="grid gap-4 sm:grid-cols-3"><div className="rounded-xl border bg-card p-5"><p className="text-sm text-muted-foreground">My classes</p><p className="mt-1 text-2xl font-bold">{data.classes.length}</p></div><div className="rounded-xl border bg-card p-5"><p className="text-sm text-muted-foreground">Subject/class assignments</p><p className="mt-1 text-2xl font-bold">{data.subjects.length}</p></div><div className="rounded-xl border bg-card p-5"><p className="text-sm text-muted-foreground">Students taught</p><p className="mt-1 text-2xl font-bold">{data.students.length}</p></div></div>
      {(section === "dashboard" || section === "classes") && <section className="rounded-xl border bg-card p-6"><h2 className="font-semibold">{section === "dashboard" ? "Classes / Subjects" : "My Classes"}</h2><div className="mt-4 grid gap-3 md:grid-cols-2">{data.classes.length ? data.classes.map(item => <div key={item.id} className="rounded-lg border p-4"><div className="font-semibold">{item.name}</div><div className="text-sm text-muted-foreground">{item.levelName} · {item.studentCount} students</div><div className="mt-2 text-sm">You teach: {item.subjects.join(", ") || "—"}</div></div>) : <p className="py-8 text-sm text-muted-foreground">No teaching assignments yet.</p>}</div></section>}
      {section === "subjects" && <section className="rounded-xl border bg-card p-6">
        <h2 className="font-semibold">My Subjects</h2>
        {data.subjects.length ? <div className="mt-4 space-y-6">{groupAssignmentsBySubject(data.subjects).map(group => <section key={group.id} aria-label={`${group.name} classes`}>
          <h3 className="border-b pb-2 text-lg font-semibold">{group.name} <span className="text-sm font-normal text-muted-foreground">{group.code}</span></h3>
          <div className="mt-3 grid gap-3 md:grid-cols-2">{group.classes.map(item => {
            const roster = studentsByClass.get(item.classGroupId) ?? [];
            return <div key={`${item.subjectId}-${item.classGroupId}`} className="rounded-lg border p-4">
              <h4 className="font-semibold">{item.className}</h4>
              <p className="text-sm text-muted-foreground">{item.levelName} · {item.studentCount} students</p>
              <Link className="mt-3 inline-flex text-sm font-medium underline" href={`/app/${encodeURIComponent(resolvedTenantSlug)}/teacher/assessments?${new URLSearchParams({ classGroupId: item.classGroupId, subjectId: item.subjectId })}`}>Open grade editor</Link>
              <div className="mt-3 border-t pt-3"><p className="text-sm font-medium">Class roster</p>{roster.length ? <ul className="mt-2 space-y-1 text-sm">{roster.map(student => <li key={student.id}>{student.name} <span className="text-muted-foreground">· {student.admissionNumber}</span></li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">No students currently enrolled in this class.</p>}</div>
            </div>;
          })}</div>
        </section>)}</div> : <p className="py-8 text-sm text-muted-foreground">No subject assignments yet.</p>}
      </section>}
      {(section === "dashboard" || section === "students") && <section className="rounded-xl border bg-card p-6">
        <h2 className="font-semibold">My Students</h2><StudentPicker students={data.students} tenantSlug={resolvedTenantSlug} />
        {studentGroups.length ? <div className="mt-5 space-y-5">{studentGroups.map(group => <section key={group.id} aria-label={`${group.name} students`}>
          <h3 className="border-b pb-2 font-semibold">{group.name} <span className="text-sm font-normal text-muted-foreground">· {group.students.length} {group.students.length === 1 ? "student" : "students"}</span></h3>
          <ul className="divide-y">{group.students.map(item => <li key={item.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"><div><div className="font-medium">{item.name}</div><div className="text-sm text-muted-foreground">{item.admissionNumber}</div></div><Link className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-md border px-3 text-sm font-medium hover:bg-muted" href={`/app/${resolvedTenantSlug}/teacher/students/${item.id}/reports`}>Report Card</Link></li>)}</ul>
        </section>)}</div> : <p className="py-8 text-sm text-muted-foreground">No students are currently assigned to your classes.</p>}
      </section>}
      {(section === "dashboard" || section === "timetable") && <section className="rounded-xl border bg-card p-6"><div className="flex items-center justify-between gap-3"><h2 className="font-semibold">My Timetable</h2><div className="flex gap-2"><Button type="button" variant="outline" onClick={printTeacherTimetable} disabled={!data.timetable.length}>Print</Button><Button type="button" variant="outline" onClick={exportTeacherTimetable} disabled={!data.timetable.length}>Download PDF</Button></div></div><p className="mt-2 text-sm text-muted-foreground">Your scheduled lessons, grouped by assigned class, for the current term.</p>{!data.academic.termName && <p className="mt-2 text-sm text-muted-foreground">No current term is configured for today.</p>}{data.classes.length || data.timetable.length ? <ClassTimetables lessons={data.timetable} classes={data.classes} /> : <p className="py-8 text-sm text-muted-foreground">No teaching assignments or scheduled lessons yet.</p>}</section>}
    </>}
  </div>;
}
