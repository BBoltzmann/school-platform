"use client";

import { useState } from "react";
import Link from "next/link";
import type { TeacherPortal } from "@/types/teacher";

type Student = TeacherPortal["students"][number];

export function groupStudentsByClass(students: Student[]) {
  const groups = new Map<string, { id: string; name: string; students: Student[] }>();
  for (const student of students) {
    const group = groups.get(student.classGroupId) ?? { id: student.classGroupId, name: student.className, students: [] };
    group.students.push(student);
    groups.set(student.classGroupId, group);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id))
    .map(group => ({ ...group, students: group.students.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)) }));
}

export function StudentPicker({ students, tenantSlug }: { students: Student[]; tenantSlug: string }) {
  const [studentId, setStudentId] = useState("");
  const selected = students.find(student => student.id === studentId);
  if (!students.length) return null;
  return <div className="mt-4 flex flex-wrap items-end gap-3">
    <label className="flex min-w-56 flex-1 flex-col gap-1 text-sm font-medium">Find a student
      <select value={selected?.id ?? ""} onChange={event => setStudentId(event.target.value)} className="h-10 rounded-md border bg-background px-3 text-sm">
        <option value="">Select a student</option>
        {groupStudentsByClass(students).map(group => <optgroup key={group.id} label={group.name}>
          {group.students.map(student => <option key={student.id} value={student.id}>{student.name} · {student.admissionNumber}</option>)}
        </optgroup>)}
      </select>
    </label>
    {selected && <Link className="inline-flex min-h-10 items-center rounded-md border px-3 text-sm font-medium hover:bg-muted" href={`/app/${encodeURIComponent(tenantSlug)}/teacher/students/${encodeURIComponent(selected.id)}/reports`}>Open Report Card</Link>}
  </div>;
}
