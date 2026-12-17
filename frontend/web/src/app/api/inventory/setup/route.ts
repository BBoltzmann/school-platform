import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";

export async function GET() {
  const response=await authenticatedBackendFetch("/api/inventory/setup");
  if (!response) return Response.json({error:"Not authenticated."},{status:401});
  return new Response(response.body,{status:response.status,headers:{"Cache-Control":"private, no-store","Content-Type":"application/json"}});
}
