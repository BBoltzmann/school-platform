import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";
import { getSessionContext } from "@/lib/auth/session";
import { PDFDocument, PageSizes, StandardFonts } from "pdf-lib";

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
  const pdf=await PDFDocument.create();
  const font=await pdf.embedFont(StandardFonts.Helvetica);
  const money=(n:number)=>`NGN ${new Intl.NumberFormat("en-NG",{minimumFractionDigits:2,maximumFractionDigits:2}).format(n)}`;
  const lines=[session.tenantSlug==="antioch-college" ? "ANTIOCH ROYAL COLLEGE / IKOTUN" : session.tenantName,
    "STUDENT BILL — NOT A PAYMENT RECEIPT",reference,`Issued: ${String(issuedAt).slice(0,10)}`,
    `${bill.studentName} (${bill.admissionNumber})`,`Term: ${bill.termName}`,"",
    ...bill.lines.map((line:{description:string; amount:number})=>`${line.description}: ${money(line.amount)}`),"",
    `Charges: ${money(bill.totalCharges)}`,`Payments applied: ${money(bill.appliedPayments)}`,`Discounts: ${money(bill.discounts)}`,
    `Debit adjustments: ${money(bill.debitAdjustments)}`,`Credit adjustments: ${money(bill.creditAdjustments)}`,
    `Credit balance: ${money(bill.creditBalance)}`,`Outstanding: ${money(bill.outstandingBalance)}`];
  for(let offset=0;offset<lines.length;offset+=39) {
    const page=pdf.addPage(PageSizes.A4);
    lines.slice(offset,offset+39).forEach((line:string,index:number)=>{
      const text=Array.from(line,c=>{try {font.encodeText(c);return c;} catch{return "?";}}).join("");
      if(text) page.drawText(text,{x:42,y:790-19*index,font,size:Math.min(11,550/Math.max(1,font.widthOfTextAtSize(text,11))*11)});
    });
  }
  return new Response(new Uint8Array(await pdf.save()),{headers:{...headers,"Content-Type":"application/pdf",
    "Content-Disposition":`${q.has("download") ? "attachment" : "inline"}; filename="${billId}.pdf"`}});
}
