export type FeesOption = {
  id: string;
  name: string;
};

export type FeesStudentOption = {
  id: string;
  name: string;
  admissionNumber: string;
  className: string | null;
};

export type FeeStructureStudent = {
  studentId: string;
  studentName: string;
  admissionNumber: string;
  className: string | null;
  assignedAtUtc: string;
};

export type FeeItem = {
  id: string;
  name: string;
  code: string | null;
  description: string | null;
};

export type FeeStructureLine = {
  id: string;
  feeItemId: string;
  feeItemName: string;
  amount: number;
  isRequired: boolean;
};

export type FeeStructure = {
  id: string;
  academicSessionId: string;
  academicTermId: string;
  name: string;
  audienceType: string;
  audienceId: string | null;
  audienceName: string;
  totalRequiredAmount: number;
  lines: FeeStructureLine[];
};

export type FeesSetup = {
  currentSession: {
    id: string;
    name: string;
    currentTermId?: string | null;
  } | null;
  /** Older APIs omit historical session options; callers should retain current-session view. */
  academicSessions?: Array<{
    id: string;
    name: string;
    isCurrent: boolean;
    currentTermId: string | null;
    terms: FeesOption[];
  }>;
  terms: FeesOption[];
  levels: FeesOption[];
  classes: FeesOption[];
  students: FeesStudentOption[];
  feeItems: FeeItem[];
  structures: FeeStructure[];
};

export type OutstandingStudent = {
  studentId: string;
  admissionNumber: string;
  studentName: string;
  totalCharges: number;
  totalPaid: number;
  outstandingBalance: number;
  className: string | null;
};

export type RecentFeePayment = {
  paymentId: string;
  studentId: string;
  admissionNumber: string;
  studentName: string;
  amount: number;
  paymentMethod: string;
  receiptNumber: string;
  reference: string | null;
  createdAtUtc: string;
};

export type FeeItemCollection = {
  feeItemId: string;
  feeItemName: string;
  totalBilled: number;
  totalCollected: number;
  totalOutstanding: number;
};

export type FeesOverview = {
  academicSessionId?: string;
  academicTermId: string;
  totalBilled: number;
  totalCollected: number;
  totalOutstanding: number;
  creditBalance: number;
  collectionRate: number;
  studentAccountCount: number;
  studentsOwing: number;
  fullyPaidStudents: number;
  topOutstanding: OutstandingStudent[];
  recentPayments: RecentFeePayment[];
  /** Absent on older API deployments; absent means unavailable, not zero. */
  classSummaries?: { classGroupId: string | null; className: string; totalBilled: number; totalCollected: number; totalOutstanding: number }[];
  collectionsByFeeItem?: FeeItemCollection[];
  /** Additive net-accounting breakdown; unavailable on pre-upgrade APIs. */
  netPayable?: number;
  settledCharges?: number;
  unallocatedCashApplied?: number;
  totalDiscounts?: number;
  debitAdjustments?: number;
  creditAdjustments?: number;
};
