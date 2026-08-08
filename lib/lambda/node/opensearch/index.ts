import { AppSyncResolverEvent, Context } from 'aws-lambda';

/**
 * Lambda-backed resolver for searching Comments in OpenSearch.
 *
 * A production version would SigV4-sign the request against your OpenSearch
 * domain (e.g. with @opensearch-project/opensearch + aws4). It is kept
 * dependency-free here to show the resolver shape; if SEARCH_ENDPOINT is unset
 * or unreachable it simply returns an empty list.
 */

const { SEARCH_ENDPOINT } = process.env;

async function searchComments(query: string) {
  if (!SEARCH_ENDPOINT) {
    return [];
  }
  const body = {
    query: { multi_match: { query, fields: ['author', 'body'] } },
  };
  try {
    const res = await fetch(`${SEARCH_ENDPOINT}/comments/_search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as { hits?: { hits?: Array<{ _source: unknown }> } };
    return (json.hits?.hits ?? []).map((hit) => hit._source);
  } catch (err) {
    console.error('OpenSearch query failed', err);
    return [];
  }
}

export const handler = async (
  event: AppSyncResolverEvent<Record<string, any>>,
  _context: Context,
) => {
  console.log(`opensearch resolver: ${event.info.fieldName}`);
  if (event.info.fieldName === 'searchComments') {
    return searchComments(event.arguments.query);
  }
  throw new Error(`Unhandled field ${event.info.fieldName}`);
};
