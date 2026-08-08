import { AppSyncResolverEvent, Context } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'crypto';

/**
 * Lambda-backed resolvers for Comment over DynamoDB.
 *
 * This is the "needs custom logic" path: `addComment` runs a moderation step
 * (an async external call plus a branch) before writing — the kind of thing that
 * is awkward or impossible in a single VTL template. `listComments` is a plain
 * read, included so this lambda covers both a Query and a Mutation.
 *
 * The AWS SDK v3 is provided by the nodejs22.x Lambda runtime, so it does not
 * need to be bundled into the deployment asset.
 */

const { TABLE_NAME } = process.env;
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const BANNED_WORDS = ['spam', 'scam', 'viagra'];

type CommentStatus = 'APPROVED' | 'REJECTED';

async function moderate(body: string): Promise<CommentStatus> {
  // A real implementation would call a moderation service and act on its verdict.
  // We demonstrate the shape: a local check that can reject, plus an async
  // external call. Branching on an external result like this is the reason to
  // reach for a lambda instead of VTL.
  const lower = body.toLowerCase();
  if (BANNED_WORDS.some((word) => lower.includes(word))) {
    return 'REJECTED';
  }
  await fetch('https://jsonplaceholder.typicode.com/posts/1').catch(() => undefined);
  return 'APPROVED';
}

async function listComments(postId: string) {
  const out = await ddb.send(
    new ScanCommand({
      TableName: TABLE_NAME,
      FilterExpression: '#type = :type AND postId = :postId',
      ExpressionAttributeNames: { '#type': 'type' },
      ExpressionAttributeValues: { ':type': 'comment', ':postId': postId },
    }),
  );
  return out.Items ?? [];
}

async function addComment(input: { postId: string; author: string; body: string }) {
  const status = await moderate(input.body);
  if (status === 'REJECTED') {
    throw new Error('Comment rejected by moderation');
  }
  const comment = {
    id: randomUUID(),
    type: 'comment',
    postId: input.postId,
    author: input.author,
    body: input.body,
    status,
    createdAt: new Date().toISOString(),
  };
  await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: comment }));
  return comment;
}

export const handler = async (
  event: AppSyncResolverEvent<Record<string, any>>,
  _context: Context,
) => {
  console.log(`ddb resolver: ${event.info.fieldName}`);
  switch (event.info.fieldName) {
    case 'listComments':
      return listComments(event.arguments.postId);
    case 'addComment':
      return addComment(event.arguments.input);
    default:
      throw new Error(`Unhandled field ${event.info.fieldName}`);
  }
};
