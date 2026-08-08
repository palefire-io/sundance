import { AppSyncRoles, ResolverType, ResolverConfigType } from './types';

/**
 * resolverConfig is the single source of truth that maps GraphQL
 * Queries / Mutations / Subscriptions onto AppSync data sources, pipeline
 * functions and resolver mapping templates. The stack in
 * `lib/stacks/sundance-stack.ts` loops over this object and creates every
 * resolver generically — you should never have to touch the stack to add an
 * endpoint, only this file (and a mapping template or lambda handler).
 *
 * This example models a small blog / CMS and deliberately demonstrates BOTH
 * access patterns AppSync supports, so you can pick whichever suits an endpoint:
 *
 *   Post    -> "VTL is enough": resolvers talk DIRECTLY to the backend
 *              (DynamoDB / OpenSearch / HTTP) via velocity templates, no lambda.
 *   Comment -> "needs custom logic": resolvers are PIPELINEs that run the shared
 *              `auth` function then a per-backend lambda, so you can do things
 *              that are awkward in VTL (e.g. call an external moderation API,
 *              branch, then write).
 *
 * The `auth` pipeline function is created once by the stack (from `authDs`) and
 * referenced by name in the pipeline `functions` arrays below.
 */

// Reusable template locations.
const PIPELINE = {
  request: 'graphql/resolvers/pipeline/request.vl',
  response: 'graphql/resolvers/pipeline/response.vl',
};
const LAMBDA_FN = {
  type: ResolverType.Lambda,
  request: 'graphql/resolvers/lambda/request.vl',
  response: 'graphql/resolvers/lambda/response.vl',
};

// Handy role groupings for readability.
const ALL_ROLES = [AppSyncRoles.Reader, AppSyncRoles.Author, AppSyncRoles.Editor, AppSyncRoles.Admin];

export const resolverConfig: ResolverConfigType = {
  dataSources: {

    // ----------------------------------------------------------------------
    // POST — VTL path. AppSync talks straight to each backend; no lambda.
    // ----------------------------------------------------------------------

    // Direct DynamoDB data source: Post CRUD via velocity templates.
    postsTableDs: {
      Query: [
        {
          name: 'listPosts',
          type: ResolverType.Vtl,
          request: 'graphql/resolvers/ddb/listPosts.request.vl',
          response: 'graphql/resolvers/ddb/list.response.vl',
          roles: ALL_ROLES,
        },
        {
          name: 'getPost',
          type: ResolverType.Vtl,
          request: 'graphql/resolvers/ddb/getPost.request.vl',
          response: 'graphql/resolvers/ddb/item.response.vl',
          roles: ALL_ROLES,
        },
      ],
      Mutation: [
        {
          name: 'createPost',
          type: ResolverType.Vtl,
          request: 'graphql/resolvers/ddb/createPost.request.vl',
          response: 'graphql/resolvers/ddb/item.response.vl',
          roles: [AppSyncRoles.Author, AppSyncRoles.Editor, AppSyncRoles.Admin],
        },
        {
          name: 'publishPost',
          type: ResolverType.Vtl,
          request: 'graphql/resolvers/ddb/publishPost.request.vl',
          response: 'graphql/resolvers/ddb/item.response.vl',
          roles: [AppSyncRoles.Editor, AppSyncRoles.Admin],
        },
      ],
      Subscription: [],
      functions: [],
    },

    // Direct OpenSearch data source: full-text search over Posts via VTL.
    searchVtlDs: {
      Query: [
        {
          name: 'searchPosts',
          type: ResolverType.Vtl,
          request: 'graphql/resolvers/opensearch/search.request.vl',
          response: 'graphql/resolvers/opensearch/search.response.vl',
          roles: ALL_ROLES,
        },
      ],
      Mutation: [],
      Subscription: [],
      functions: [],
    },

    // Direct HTTP data source: fetch posts from an external API (jsonplaceholder).
    externalHttpDs: {
      Query: [
        {
          name: 'getExternalPosts',
          type: ResolverType.Vtl,
          request: 'graphql/resolvers/http/getExternalPosts.request.vl',
          response: 'graphql/resolvers/http/response.vl',
          roles: ALL_ROLES,
        },
      ],
      Mutation: [],
      Subscription: [],
      functions: [],
    },

    // ----------------------------------------------------------------------
    // COMMENT — Lambda path. Each backend has its own lambda; resolvers are
    // pipelines that run `auth` then the backend function.
    // ----------------------------------------------------------------------

    // Lambda over DynamoDB: list comments, and add a comment (with moderation).
    commentsDdbDs: {
      Query: [
        {
          name: 'listComments',
          type: ResolverType.Pipeline,
          functions: ['auth', 'listComments'],
          ...PIPELINE,
          roles: ALL_ROLES,
        },
      ],
      Mutation: [
        {
          name: 'addComment',
          type: ResolverType.Pipeline,
          functions: ['auth', 'addComment'],
          ...PIPELINE,
          roles: ALL_ROLES,
        },
      ],
      Subscription: [
        {
          name: 'commentAdded',
          roles: ALL_ROLES,
        },
      ],
      functions: [
        { name: 'listComments', ...LAMBDA_FN },
        { name: 'addComment', ...LAMBDA_FN },
      ],
    },

    // Lambda over OpenSearch: search comments.
    commentsSearchDs: {
      Query: [
        {
          name: 'searchComments',
          type: ResolverType.Pipeline,
          functions: ['auth', 'searchComments'],
          ...PIPELINE,
          roles: ALL_ROLES,
        },
      ],
      Mutation: [],
      Subscription: [],
      functions: [
        { name: 'searchComments', ...LAMBDA_FN },
      ],
    },

    // Lambda over an external API: fetch external comments (jsonplaceholder).
    commentsApiDs: {
      Query: [
        {
          name: 'getExternalComments',
          type: ResolverType.Pipeline,
          functions: ['auth', 'getExternalComments'],
          ...PIPELINE,
          roles: ALL_ROLES,
        },
      ],
      Mutation: [],
      Subscription: [],
      functions: [
        { name: 'getExternalComments', ...LAMBDA_FN },
      ],
    },

  },
};
