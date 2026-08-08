# Sundance

A config-driven **AWS AppSync GraphQL resolver framework** and a clean starting
point for organising projects that need multiple CloudFormation stacks.

## Use Cases

The repo ships with a worked **blog / CMS** example that deliberately shows both
of AppSync's resolver styles (VTL and Lambda) so you can pick whichever fits an
endpoint.

It is a distillation of two projects we have worked on since 2021 — originally
used as a search application for one of our clients and a booking system for the
other.

We will be using it for our website but please fork it and use it for anything
that requires an AWS AppSync backend.

## How it fits together

```
graphql/
  schema.graphql              # your GraphQL schema
  resolver-config/
    types.ts                  # the config contract (roles, resolver types)
    config.ts                 # resolverConfig: the single source of truth
  resolvers/                  # VTL mapping templates (.vtl), grouped by backend
lib/
  stacks/sundance-stack.ts             # the generic engine + example infrastructure
  stacks/sample-dependencies-stack.ts  # example supporting stack (SSM config as code)
  stacks/helpers/                      # least-privilege Lambda role generator
  lambda/node/                         # one standalone Lambda subproject per backend
bin/sundance.ts                        # CDK entry point wiring the stacks together
```

## Two resolver styles (the blog example)

The example models `Post` and `Comment` and covers three backends — DynamoDB,
OpenSearch and an external HTTP API — twice, once per style:

- **VTL path (`Post`)** — AppSync talks straight to the backend through Velocity
  templates in [`graphql/resolvers/`](graphql/resolvers). No Lambda, lowest
  latency; best when the mapping is simple. Covers `listPosts`, `getPost`,
  `createPost`, `publishPost`, `searchPosts` and `getExternalPosts`.

- **Lambda path (`Comment`)** — resolvers are pipelines that run the shared
  `auth` function then a per-backend Lambda under
  [`lib/lambda/node/`](lib/lambda/node). Reach for this when you need real logic:
  `addComment` runs a moderation step (an external call plus a branch) before
  writing — awkward or impossible in a single VTL template. Also covers
  `listComments`, `searchComments` and `getExternalComments`.

`commentAdded` is a subscription (`@aws_subscribe` on `addComment`).

## Adding a resolver

1. Add the field to [`graphql/schema.graphql`](graphql/schema.graphql).
2. Add an entry under the appropriate data source in
   [`config.ts`](graphql/resolver-config/config.ts), with its `type`, templates
   and `roles`.
3. Provide the mapping template(s) in `graphql/resolvers/…`, and — for the
   Lambda path — a handler branch in the relevant `lib/lambda/node/<backend>`.

That's it; the stack picks it up on the next synth.

## The config-driven engine

You declare your GraphQL API's data sources, the relationship between every
Query / Mutation / Subscription and its resolver, and the roles that can access
each endpoint in one object —
[`resolverConfig`](graphql/resolver-config/config.ts).

Each entry in `resolverConfig.dataSources[<name>]` groups the `Query`,
`Mutation`, `Subscription` and pipeline `functions` served by one data source.
Every resolver names its `type` (`vtl` | `lambda` | `pipeline`), its request /
response templates, and the `roles` allowed to call it.

The stack ([`lib/stacks/sundance-stack.ts`](lib/stacks/sundance-stack.ts))
generically creates all of the AppSync data sources, pipeline functions,
resolvers and per-role IAM permissions. It turns those `roles` into per-resolver
`appsync:GraphQL` IAM permissions, one managed policy per role. Adding or
changing an endpoint means editing the config (and a mapping template or
Lambda), never the stack.

## Organising multiple stacks

Your middleware, queues, topics, policies and other resources belong in their own
stacks under [`lib/stacks/`](lib/stacks), wired together in
[`bin/sundance.ts`](bin/sundance.ts). Here is how stacks wire together in the
CDK entry point:

[`SampleDependenciesStack`](lib/stacks/sample-dependencies-stack.ts) manages a
couple of configuration values as code in **SSM Parameter Store**, and hands
their names to `SundanceStack`, which reads the values at deploy time:

```ts
const dependencies = new SampleDependenciesStack(app, `Sundance-SampleDependencies-${deployEnv}`, { env });

const sundance = new SundanceStack(app, `Sundance-${deployEnv}`, {
  env,
  searchEndpointParameterName: dependencies.searchEndpointParameterName,
  externalApiBaseUrlParameterName: dependencies.externalApiBaseUrlParameterName,
});

// deploy the dependencies (and their parameters) before Sundance reads them
sundance.addStackDependency(dependencies);
```

Those parameters flow through to the OpenSearch and HTTP data sources and into
the Lambda environments. Swap the hard-coded values for real ones — or replace
the parameters with real resources (a VPC, an OpenSearch domain, a queue) — and
the same pass-through-plus-dependency pattern carries you the rest of the way.

## Prerequisites

- Node.js 22.x
- npm
- AWS CLI configured, and CDK bootstrapped in your target account/region

## Commands

- `npm install` — install root (CDK app) dependencies
- `npm run build:lambdas` — build every Lambda subproject to its `dist/`
  (runs [`build.sh`](build.sh))
- `npm run build` — type-check and compile the CDK app with TypeScript
- `npm run synth` — build Lambdas, then `cdk synth`
- `npm run deploy` — build Lambdas, then `cdk deploy`

`DEPLOY_ENV` (default `dev`) only affects resource naming; account and region
come from the standard `CDK_DEFAULT_ACCOUNT` / `CDK_DEFAULT_REGION` variables.

## Frontend integration

Auth and authorization live in this backend stack; a frontend is a pure
consumer. On deploy the stack emits everything a separate frontend project needs
as CloudFormation outputs:

| Output | Use |
| --- | --- |
| `Region` | AWS region |
| `UserPoolId` | Cognito sign-in |
| `UserPoolClientId` | Cognito app client |
| `IdentityPoolId` | exchange the login for scoped AWS credentials |
| `GraphUrl` | the AppSync GraphQL endpoint |

Feed those into your frontend's config (e.g. an Amplify/Cognito setup) and sign
requests with the credentials the Identity Pool returns.

## Notes for real deployments

- The OpenSearch data source points at a placeholder endpoint — set
  `SEARCH_ENDPOINT` to your own domain and scope the `es:ESHttp*` grant in the
  stack to that domain's ARN.
- The example Lambdas rely on the AWS SDK v3 provided by the Node 22 Lambda
  runtime, so it isn't bundled into the deployment asset.
- Authentication is built in and end-to-end: a Cognito **User Pool** (+ app
  client) with four groups (`reader` / `author` / `editor` / `admin`). Identity
  Pool **token role mapping** hands each user the IAM role of their group (via
  `cognito:preferred_role`); users in no group get the default authenticated
  role. Put a user in a group to grant them that role's resolvers.

## Why not use Amplify?

Originally this approach made separate accounts for separate environments much
easier. It quickly became a way to keep full control of the CloudFormation
stacks, IAM policies and resolver wiring without the abstractions (and
constraints) that Amplify adds on top.