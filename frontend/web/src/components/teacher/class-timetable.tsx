import type { TeacherPortal } from "@/types/teacher";

type Lesson = TeacherPortal["timetable"][number];
const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function dayName(day: string | number) {
  if (typeof day === "number") return days[day] ?? String(day);
  const index = days.findIndex(name => name.toLowerCase() === day.toLowerCase());
  return index < 0 ? day : days[index];
}

export function groupLessonsByClass(lessons: Lesson[], classes: Pick<TeacherPortal["classes"][number], "id" | "name">[] = []) {
  const groups = new Map<string, { id: string; name: string; lessons: { lesson: Lesson; index: number }[] }>();
  for (const item of classes) groups.set(item.id, { id: item.id, name: item.name, lessons: [] });
  lessons.forEach((lesson, index) => {
    const group = groups.get(lesson.classGroupId) ?? { id: lesson.classGroupId, name: lesson.className, lessons: [] };
    group.lessons.push({ lesson, index });
    groups.set(lesson.classGroupId, group);
  });
  const order = (day: string | number) => {
    const position = days.indexOf(dayName(day));
    return position < 0 ? 7 : position;
  };
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)).map(group => ({
    ...group,
    lessons: group.lessons.sort((a, b) => order(a.lesson.dayOfWeek) - order(b.lesson.dayOfWeek)
      || a.lesson.periodNumber - b.lesson.periodNumber || a.lesson.startTime.localeCompare(b.lesson.startTime) || a.index - b.index),
  }));
}

export function ClassTimetables({ lessons, classes = [] }: { lessons: Lesson[]; classes?: Pick<TeacherPortal["classes"][number], "id" | "name">[] }) {
  return <div className="mt-4 space-y-6">{groupLessonsByClass(lessons, classes).map(group => <div key={group.id}>
    <h3 className="mb-2 font-medium">{group.name}</h3>
    {group.lessons.length === 0 ? <p className="text-sm text-muted-foreground">No lessons scheduled for you in this class for the current term.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm">
      <caption className="sr-only">Timetable for {group.name}</caption>
      <thead><tr><th className="p-2">Day</th><th className="p-2">Period</th><th className="p-2">Time</th><th className="p-2">Subject</th></tr></thead>
      <tbody>{group.lessons.map(({ lesson, index }) => <tr key={index} className="border-t">
        <td className="p-2">{dayName(lesson.dayOfWeek)}</td><td className="p-2">{lesson.periodNumber}</td>
        <td className="p-2">{lesson.startTime}–{lesson.endTime}</td><td className="p-2">{lesson.subjectName}</td>
      </tr>)}</tbody>
    </table></div>}
  </div>)}</div>;
}
