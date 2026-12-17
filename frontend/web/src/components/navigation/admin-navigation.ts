import {
  BarChart3,
  BookOpen,
  Boxes,
  Bus,
  CalendarClock,
  ClipboardList,
  FileText,
  GraduationCap,
  LayoutDashboard,
  Megaphone,
  Settings,
  Users,
  UserRound,
  WalletCards,
} from "lucide-react";

export const adminNavigation = [
  {
    label: "MAIN",
    items: [
      {
        title: "Dashboard",
        href: "dashboard",
        icon: LayoutDashboard,
      },
      {
        title: "Admissions",
        href: "admissions",
        permission: "students.read",
        icon: UserRound,
      },
      {
        title: "Students",
        href: "students",
        permission: "students.read",
        icon: Users,
      },
      {
        title: "Staff",
        href: "staff",
        permission: "students.read",
        icon: GraduationCap,
      },
    ],
  },
  {
    label: "ACADEMICS",
    items: [
      {
        title: "Academics",
        href: "academics",
        permission: "academics.configure",
        icon: BookOpen,
      },
      {
        title: "Timetable",
        href: "timetable",
        permission: "students.read",
        icon: CalendarClock,
      },
      {
        title: "Assessments",
        href: "assessments",
        permission: "students.read",
        icon: ClipboardList,
      },
    ],
  },
  {
    label: "FINANCE",
    items: [
      {
        title: "Finance",
        href: "finance",
        permission: "finance.read",
        icon: WalletCards,
      },
      {
        title: "Fees Management",
        href: "fees-management",
        permission: "finance.read",
        icon: FileText,
      },
      {
        title: "Next Session Billing",
        href: "fees-management/next-session",
        permission: "finance.configure",
        icon: CalendarClock,
      },
    ],
  },
  {
    label: "OPERATIONS",
    items: [
      {
        title: "Inventory",
        href: "inventory",
        permission: "students.read",
        icon: Boxes,
      },
      {
        title: "Communication",
        href: "communication",
        permission: "students.update",
        icon: Megaphone,
      },
      {
        title: "Transport",
        href: "transport",
        permission: "students.update",
        icon: Bus,
      },
    ],
  },
  {
    label: "REPORTS",
    items: [
      {
        title: "Report Cards",
        href: "reports",
        permission: "students.read",
        icon: BarChart3,
      },
    ],
  },
  {
    label: "SETTINGS",
    items: [
      {
        title: "Settings",
        href: "settings",
        icon: Settings,
      },
    ],
  },
];
