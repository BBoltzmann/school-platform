export type AssessmentSession = {
  id: string;
  name: string;
};

export type AssessmentTerm = {
  id: string;
  name: string;
};

export type AssessmentClass = {
  id: string;
  name: string;
  academicLevelId: string;
  academicLevelName: string;
};

export type AssessmentSubject = {
  id: string;
  name: string;
};

export type AssessmentSetup = {
  currentSession: AssessmentSession | null;
  terms: AssessmentTerm[];
  classes: AssessmentClass[];
  subjects: AssessmentSubject[];
  assignments?: Array<{ classGroupId: string; subjectId: string }>;
};

export type Assessment = {
  id: string;
  academicSessionId: string;
  academicTermId: string;
  classGroupId: string;
  classGroupName: string;
  academicLevelName: string;
  subjectId: string;
  subjectName: string;
  type: string;
  title: string;
  maximumScore: number;
  weightPercentage: number;
  sortOrder: number;
  isActive: boolean;
};

export type AssessmentStudentScore = {
  studentId: string;
  admissionNumber: string;
  studentName: string;
  rawScore: number | null;
  percentageScore: number | null;
  weightedContribution: number | null;
};

export type AssessmentScoreSheet = {
  assessment: Assessment;
  configuredWeightTotal: number;
  revision: string;
  students: AssessmentStudentScore[];
  readiness?: AssessmentReadiness;
};

export type GradebookAssessment = {
  assessmentId: string;
  type: string;
  title: string;
  maximumScore: number;
  weightPercentage: number;
};

export type GradebookScore = {
  assessmentId: string;
  rawScore: number | null;
  percentageScore: number | null;
  weightedContribution: number | null;
};

export type GradebookStudent = {
  studentId: string;
  admissionNumber: string;
  studentName: string;
  totalWeightedScore: number;
  scores: GradebookScore[];
  isEligible?: boolean;
};

export type AssessmentGradebook = {
  academicTermId: string;
  classGroupId: string;
  classGroupName: string;
  subjectId: string;
  subjectName: string;
  configuredWeightTotal: number;
  isComplete: boolean;
  assessments: GradebookAssessment[];
  students: GradebookStudent[];
};

export type AssessmentReadiness = {
  reasons: string[]; activeStudents: number; eligibleStudents: number; unresolvedStudents: number;
  componentCount: number; configuredWeightTotal: number;
};
export type ChoiceStudent = { studentId: string; studentName: string; currentSubjectId: string | null;
  suggestedSubjectId: string | null; state: string; evidence: { subjectId: string; subjectName: string; scoreCount: number }[] };
export type ChoiceGroup = { groupId: string; name: string; classGroupId: string; className: string;
  academicSessionId: string; sessionName: string; academicTermId: string; termName: string; isDraft: boolean;
  assignedStudents: number; unresolvedStudents: number;
  alternatives: { subjectId: string; subjectName: string }[]; students: ChoiceStudent[] };
export type AssessmentReadinessReport = { academicTermId: string; academicSessionId: string; sessionName: string; termName: string;
  assignments: { classGroupId: string; className: string; subjectId: string; subjectName: string; readiness: AssessmentReadiness }[];
  groups: ChoiceGroup[] };
