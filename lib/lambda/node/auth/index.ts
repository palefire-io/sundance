import { AppSyncResolverEvent, Context } from 'aws-lambda';

/**
 * Shared `auth` pipeline function.
 *
 * Every lambda-backed resolver in resolverConfig runs this function first
 * (functions: ["auth", ...]). With AWS_IAM auth the caller always arrives as an
 * IAM identity — a real implementation would validate a token / session here and
 * reject unauthorised requests by throwing. We simply pass the identity through
 * so it lands in $ctx.prev.result for the next function in the pipeline.
 */

interface AuthResult {
  authorized: boolean;
  username?: string;
}

export const handler = async (
  event: AppSyncResolverEvent<Record<string, unknown>>,
  _context: Context,
): Promise<AuthResult> => {
  const identity = (event.identity ?? {}) as { username?: string };
  console.log(`auth: ${event.info?.fieldName} as ${identity.username ?? 'unknown'}`);
  return { authorized: true, username: identity.username };
};
