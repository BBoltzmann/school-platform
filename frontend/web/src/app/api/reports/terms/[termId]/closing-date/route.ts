import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";

export async function PUT(request: Request, { params }: { params: Promise<{termId:string}> }) {
  const { termId } = await params;
  const response = await authenticatedBackendFetch(`/api/reports/terms/${encodeURIComponent(termId)}/closing-date`, {
    method:"PUT",headers:{"Content-Type":"application/json"},body:await request.text(),
  });
  return response ? new Response(response.body,{status:response.status,headers:{"Cache-Control":"no-store","Content-Type":"application/json"}})
    : Response.json({error:"Not authenticated."},{status:401});
}
