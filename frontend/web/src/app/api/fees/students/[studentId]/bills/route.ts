import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";
import { getSessionContext } from "@/lib/auth/session";
import { reportIdentity } from "@/lib/reports/report-card";
import { renderStudentBillPdf } from "@/lib/fees/student-bill-pdf";

type Context = { params: Promise<{studentId:string}> };
const headers = { "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff" };
const idPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const relay = (reply:Response|null) => reply ? new Response(reply.body,{status:reply.status,headers:{...headers,"Content-Type":"application/json"}}) : Response.json({error:"Sign in first."},{status:401,headers});
export async function POST(request:Request, context:Context) {
  const {studentId} = await context.params;
  return relay(await authenticatedBackendFetch(`/api/fees/students/${encodeURIComponent(studentId)}/bills`, {
    method:"POST",headers:{"Content-Type":"application/json"},body:await request.text(),
  }));
}
export async function GET(request:Request, context:Context) {
  const {studentId} = await context.params;
  const q = new URL(request.url).searchParams;
  const billId=q.get("billId"), term=q.get("academicTermId");
  if (!idPattern.test(studentId) || !idPattern.test(billId ?? term ?? "")) return Response.json({error:"Select a bill or academic term."},{status:400,headers});
  const path=`/api/fees/students/${studentId}/bills`;
  const reply=await authenticatedBackendFetch(billId ? `${path}/${billId}` : `${path}/${q.has("history") ? "history" : "preview"}?academicTermId=${term}`);
  if (!reply?.ok || !billId) return relay(reply);
  const session=await getSessionContext();
  if (!session) return relay(null);
  const {reference,issuedAt,bill}=await reply.json();
  const identity = reportIdentity({
    schoolName:session.tenantName,
    address:session.tenantBranding.address,
    phone:session.tenantBranding.contactPhone,
    email:session.tenantBranding.contactEmail,
    logoDataUrl:session.tenantBranding.logoDataUrl,
  });
  const pdf=await renderStudentBillPdf(bill,identity,{reference,issuedAt});
  const filename=String(reference).replace(/[^\da-z_-]/gi,"") || billId;
  return new Response(pdf,{headers:{...headers,"Content-Type":"application/pdf",
    "Content-Disposition":`${q.has("download") ? "attachment" : "inline"}; filename="${filename}.pdf"`}});
}
