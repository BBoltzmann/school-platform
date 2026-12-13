import {
  NextResponse,
} from "next/server";

import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";

export async function GET(
  request: Request
) {
  const url =
    new URL(request.url);

  const academicSessionId = url.searchParams.get("academicSessionId");
  const academicTermId = url.searchParams.get("academicTermId");

  if (!academicSessionId || !academicTermId) {
    return NextResponse.json(
      {
        error:
          "Academic session and term are required.",
      },
      {
        status: 400,
      }
    );
  }

  const response =
    await authenticatedBackendFetch(
      `/api/fees/overview?academicSessionId=${encodeURIComponent(academicSessionId)}&academicTermId=${encodeURIComponent(academicTermId)}`
    );

  if (!response) {
    return NextResponse.json(
      {
        error:
          "Not authenticated.",
      },
      {
        status: 401,
      }
    );
  }

  let result: unknown = {};

  try {
    result =
      await response.json();
  } catch {
    // Keep empty object.
  }

  return NextResponse.json(
    result,
    {
      status: response.status,
    }
  );
}
