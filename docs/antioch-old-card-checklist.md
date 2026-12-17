# Antioch old-card content audit — work in progress

Based on the supplied photograph, not a complete scan: both the left and right edges are cropped, including parts of subject names, student/photo area, attendance values and the rating scale. **Please supply a straight-on image of the entire card, especially the left subject-name column and the right-hand rating headings/legend and attendance block.** The visible header reads “10, Gboye ventures off Ikotun High School Street, college bus stop, Ikotun, Lagos.”, `08033422899`, `antiochschools210@gmail.com`. This transcription is not a verified school profile; don't hardcode it as school data.

Status is for the current draft, not release approval. “Missing” means no complete saved-data-to-PDF path was established. Values must not be fabricated. Preview is `/report-preview`; PDF is `/api/reports/report-card`.

| Old field / label | Current source and entry | PDF / status |
|---|---|---|
| School name | Saved tenant name via authenticated tenant context | Header; confirm school profile is accurate |
| Full address, phone, email | Saved tenant profile via authenticated tenant context; platform branding editor | Header when configured; confirm school profile is accurate |
| Logo / crest | Tenant branding logo | Header when available |
| Student name and admission number | Student record; student profile | Header |
| Student photo / photo area | Photo area cropped; storage/workflow unconfirmed | Missing |
| Class, session, term | Enrollment and selected term | Header |
| Class population | Term roster (admin fetch); historical placement rules | “No. in class”; teacher individual fetch may omit it |
| Position in class immediately below population, e.g. 3 out of 6 | No final ranking calculation | Label and blank placeholder below population; tie/incomplete policy and historical cohort need approval |
| Class average; student average | No final class average / eligible cohort calculation | Student percentage exists; final class average missing |
| Days school opened, times present, absent days (full / half), attendance score | Report-preview details: opened, present, absent; editor currently `students.update` | Opened/present/absent shown; separate full/half and attendance score missing |
| Term closing date, next term begins | Academic term dates configured by academic administrators | Both shown in the header when configured; THIS TERM ENDS uses the selected term end date |
| Subject name | Selected term class offering, parallel choice and student revisions | Subject column; historical membership may be unconfirmed |
| 1st Test (10), 2nd Test (10), 3rd Test (10), Attendance (10), Examination (60) | Configured assessment IDs, titles, type, maximum, weight and raw scores; assessment score sheet | PDF only has weighted CA subtotal and exam, not actual component columns. We must use actual configured names rather than assume this old breakdown |
| Total (100), grade | Weighted marks and term grade key | Shown if complete; no exam is incomplete. Grade key and 70+ A1 not yet verified end-to-end |
| Class Avg, Subject Position | Cohort calculations | Missing for final result; correct eligibility, ties and incomplete rules required |
| Teachers Remark | No verified per-subject remark entry/storage | Missing |
| Previous term | Previous term preview with matching student/term/subject IDs | Preserved as useful blue-card field |
| Total score / marks obtained, marks obtainable, subjects offered, overall average, overall grade | Complete subject totals and configured term grade bands | Shown when complete and membership confirmed; final grade-scale save, school-approved bands and end-to-end verification remain outstanding |
| Affective: punctuality, neatness, politeness, honesty, cooperation with others, leadership, helping others, emotional stability, health, attitude to school work, attentiveness, perseverance, speaking/writing | Report-preview rating details; editor currently `students.update` | 14 items including relationship with teachers; editor and PDF show 1–5. Existing saved numbers are retained unchanged, not rescaled; their historical interpretation requires school confirmation |
| Psychomotor: handling tools, games, sports, drawing & painting, musical skills | Same rating details | 5 items in PDF and editor, 1–5; existing saved numbers retained unchanged |
| Blue-card additional ratings: relationship with teachers, verbal fluency | Existing rating details | Relationship with teachers remains; verbal fluency removed from editor/PDF, historical saved value retained on normal edits |
| Class Teacher's Comment / Observation | Scoped audit record; report-preview editor, currently `students.update` | First separate labeled box |
| Principal's Comment / Observation | Separate scoped audit record; report-preview editor, `academics.configure` | Separate box directly below teacher comment; independent save/reload browser test added, CI required |
| Teacher signature, principal signature and stamp | No verified approved signature/stamp asset workflow | Blank signature/stamp lines beneath boxes; no actual signature or stamp is implied |
| Grade key | Term-scoped grade-band audit records; report-preview grade-key editor `academics.configure` | Printed when configured; live failure still unconfirmed; B2–F9 thresholds require approval |

The old card's lists and scale are only as legible as the image. One-page dimensions alone are not proof of readability: full component columns, all fields, realistic comments and branding must be implemented and the actual printed PDF visually inspected before release. Current comment boxes shrink long comments and are not yet verified as readable; they reject text that cannot fit rather than silently clipping. No migration is introduced by this draft.
