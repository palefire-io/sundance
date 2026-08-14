import * as fs from 'fs';
import * as path from 'path';
import { parse } from 'yaml';
import { ResolverConfigType } from './types';

/**
 * resolverConfig is the single source of truth that maps GraphQL
 * Queries / Mutations / Subscriptions onto AppSync data sources, pipeline
 * functions and resolver mapping templates. The stack in
 * `lib/stacks/sundance-stack.ts` loops over this object and creates every
 * resolver generically — you should never have to touch the stack to add an
 * endpoint, only `resolver-config.yaml` (and a mapping template or lambda handler).
 *
 * The config itself lives in `resolver-config.yaml`, next to this file. YAML
 * anchors (`&name`) and merge keys (`<<: *name`) stand in for the reusable
 * template/role groupings the TS version used to build with object spreads.
 */
const { dataSources } = parse(
  fs.readFileSync(path.join(__dirname, 'resolver-config.yaml'), 'utf8'),
  { merge: true },
);

export const resolverConfig: ResolverConfigType = { dataSources };
