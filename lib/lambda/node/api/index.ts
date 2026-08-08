import { AppSyncResolverEvent, Context } from 'aws-lambda';

/**
 * Lambda-backed resolver that fetches comments from an external API and reshapes
 * them into our ExternalComment type. This is the lambda counterpart to the
 * direct-HTTP VTL resolver used for Posts — reach for a lambda when you need to
 * transform, filter, page or combine the upstream response in ways VTL can't.
 */

const API_BASE = process.env.API_BASE ?? 'https://jsonplaceholder.typicode.com';

interface ExternalComment {
  id: number;
  postId: number;
  name: string;
  email: string;
  body: string;
}

async function getExternalComments(): Promise<ExternalComment[]> {
  const res = await fetch(`${API_BASE}/comments?_limit=20`);
  if (!res.ok) {
    throw new Error(`External API returned ${res.status}`);
  }
  const comments = (await res.json()) as ExternalComment[];
  return comments.map((c) => ({
    id: c.id,
    postId: c.postId,
    name: c.name,
    email: c.email,
    body: c.body,
  }));
}

export const handler = async (
  event: AppSyncResolverEvent<Record<string, any>>,
  _context: Context,
) => {
  console.log(`api resolver: ${event.info.fieldName}`);
  if (event.info.fieldName === 'getExternalComments') {
    return getExternalComments();
  }
  throw new Error(`Unhandled field ${event.info.fieldName}`);
};
