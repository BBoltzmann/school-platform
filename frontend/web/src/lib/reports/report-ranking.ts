// Competition ranking (1, 1, 3) uses the same displayed two-decimal
// recorded-mark percentage as the report. Pupils with no marks are unranked.
export function reportPositions(records: { studentId: string; percentage?: number | null }[]) {
  const values = records.map(r => r.percentage ?? null);
  return new Map(records.map((r, i) => [r.studentId,
    values[i] == null ? null : 1 + values.filter(v => v != null && v > values[i]!).length]));
}
