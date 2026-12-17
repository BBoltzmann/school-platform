import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";
type Context = { params: Promise<{ studentId: string }> };
async function relay(request: Request, {params}: Context) {
  const {studentId}=await params;
  const reply=await authenticatedBackendFetch(`/api/students/${encodeURIComponent(studentId)}/billing-lifecycle`, request.method === "POST" ? {
    method:"POST",headers:{"Content-Type":"application/json"},body:await request.text(),
  } : {});
  return reply ? new Response(reply.body,{status:reply.status,headers:{"Cache-Control":"private, no-store","Content-Type":"application/json"}})
    : Response.json({error:"Sign in first."},{status:401});
}
export const GET = relay;
export const POST = relay;
