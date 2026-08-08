import { App, Stack, StackProps, CfnOutput, CfnResource, Duration, RemovalPolicy } from 'aws-cdk-lib';
import {
  aws_iam as iam,
  aws_cognito as cognito,
  aws_dynamodb as dynamodb,
  aws_appsync as appsync,
  aws_ssm as ssm,
} from 'aws-cdk-lib';
import * as path from 'path';
import * as fs from 'fs';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import {
  CfnDataSource,
  CfnDataSourceProps,
  CfnFunctionConfiguration,
  CfnGraphQLApi,
  CfnGraphQLSchema,
  CfnGraphQLSchemaProps,
  CfnResolver,
} from 'aws-cdk-lib/aws-appsync';
import { Role } from 'aws-cdk-lib/aws-iam';
import { chunk } from 'lodash';

import {
  resolverConfig,
  AppSyncRoles,
  DataSourceResolver,
  FieldDataSourceResolver,
  DataSourceResolverFunction,
  DataSourcePipelineResolver,
  DataSourceVtlResolver,
} from '../../graphql/resolver-config';
import { roleGenerator } from './helpers';

/**
 * Props for SundanceStack. The optional parameter-store names let another stack
 * (see SampleDependenciesStack) own configuration as code and hand it to this
 * stack — the values are read from Parameter Store at deploy time. When a name
 * is omitted the stack falls back to an environment variable / placeholder.
 */
export interface SundanceStackProps extends StackProps {
  searchEndpointParameterName?: string;
  externalApiBaseUrlParameterName?: string;
}

/**
 * SundanceStack is the whole framework: it stands up an AppSync GraphQL API and
 * then wires every Query / Mutation / Subscription to its data source, pipeline
 * function and mapping template purely by iterating `resolverConfig`. To add or
 * change an endpoint you edit graphql/resolver-config/config.ts (and a template
 * or lambda) — never this file.
 *
 * The constructor creates the example backends (a DynamoDB table, four lambdas,
 * and the data sources) and the config-driven Cognito roles; `addResolvers()`
 * and the `add*Resolver` helpers below are the generic engine.
 */
export class SundanceStack extends Stack {

  public readonly endpointOutput: CfnOutput;
  public readonly appsyncRole: Role;

  resolverDeps: CfnResource[] = [];
  datasources: { [key: string]: CfnDataSource } = {};
  api: CfnGraphQLApi;
  appsyncFunctions: { [key: string]: CfnFunctionConfiguration } = {};

  deployEnv = process.env.DEPLOY_ENV?.toLowerCase() || 'dev';

  constructor(scope: App, id: string, props?: SundanceStackProps) {
    super(scope, id, props);

    // --- GraphQL API (IAM auth) + schema ---
    this.api = new appsync.CfnGraphQLApi(this, 'Api', {
      name: this.envSpecific('sundance-api'),
      authenticationType: 'AWS_IAM',
      xrayEnabled: true,
    });

    const schematext = fs.readFileSync(path.join(__dirname, '../../graphql/schema.graphql'), 'utf-8');
    const schema = new appsync.CfnGraphQLSchema(this, 'Schema', {
      apiId: this.api.attrApiId,
      definition: schematext,
    } as CfnGraphQLSchemaProps);
    this.resolverDeps.push(schema);

    // Role AppSync assumes to reach its data sources.
    this.appsyncRole = new iam.Role(this, `appsyncRole_${this.deployEnv}`, {
      assumedBy: new iam.ServicePrincipal('appsync.amazonaws.com'),
    });

    // --- Example DynamoDB table (backs both Post VTL and Comment lambda paths) ---
    const contentTable = new dynamodb.Table(this, 'ContentTable', {
      tableName: this.envSpecific('sundance-content'),
      partitionKey: { name: 'id', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    contentTable.grantReadWriteData(this.appsyncRole);

    // Configuration that another stack manages as code. If a Parameter Store
    // name was passed in (see SampleDependenciesStack), read the value from it
    // at deploy time; otherwise fall back to an env var / placeholder. We never
    // provision the (costly) OpenSearch domain in this example — point the
    // endpoint at your own.
    const searchEndpoint = props?.searchEndpointParameterName
      ? ssm.StringParameter.valueForStringParameter(this, props.searchEndpointParameterName)
      : process.env.SEARCH_ENDPOINT || 'https://search-example.us-east-1.es.amazonaws.com';

    const externalApiBaseUrl = props?.externalApiBaseUrlParameterName
      ? ssm.StringParameter.valueForStringParameter(this, props.externalApiBaseUrlParameterName)
      : 'https://jsonplaceholder.typicode.com';

    const environment = {
      DEPLOY_ENV: this.deployEnv,
      REGION: this.region,
      TABLE_NAME: contentTable.tableName,
      SEARCH_ENDPOINT: searchEndpoint,
      API_BASE: externalApiBaseUrl,
    };

    // --- Example lambdas (each a standalone subproject built to dist/) ---
    const makeLambda = (constructId: string, dir: string): lambda.Function => {
      const functionName = this.envSpecific(`sundance-${dir}`);
      const fn = new lambda.Function(this, constructId, {
        runtime: lambda.Runtime.NODEJS_22_X,
        functionName,
        role: roleGenerator(this, functionName, null, null),
        handler: 'index.handler',
        code: lambda.Code.fromAsset(`./lib/lambda/node/${dir}/dist`),
        timeout: Duration.seconds(30),
        environment,
      });
      fn.grantInvoke(this.appsyncRole);
      return fn;
    };

    const authFn = makeLambda('authFunction', 'auth');
    const ddbFn = makeLambda('ddbResolverFunction', 'ddb');
    const opensearchFn = makeLambda('opensearchResolverFunction', 'opensearch');
    const apiFn = makeLambda('apiResolverFunction', 'api');
    contentTable.grantReadWriteData(ddbFn);

    // --- Data sources. Keys MUST match resolverConfig.dataSources ---
    const lambdaDs = (name: string, fn: lambda.Function) =>
      new appsync.CfnDataSource(this, name, {
        apiId: this.api.attrApiId,
        name,
        type: 'AWS_LAMBDA',
        lambdaConfig: { lambdaFunctionArn: fn.functionArn },
        serviceRoleArn: this.appsyncRole.roleArn,
      } as CfnDataSourceProps);

    // Lambda-backed data sources (the Comment path + shared auth function).
    const authDs = lambdaDs('authDs', authFn);
    const commentsDdbDs = lambdaDs('commentsDdbDs', ddbFn);
    const commentsSearchDs = lambdaDs('commentsSearchDs', opensearchFn);
    const commentsApiDs = lambdaDs('commentsApiDs', apiFn);

    // Direct DynamoDB data source for the Post VTL resolvers.
    const postsTableDs = new appsync.CfnDataSource(this, 'postsTableDs', {
      apiId: this.api.attrApiId,
      name: 'postsTableDs',
      type: 'AMAZON_DYNAMODB',
      dynamoDbConfig: { tableName: contentTable.tableName, awsRegion: this.region },
      serviceRoleArn: this.appsyncRole.roleArn,
    } as CfnDataSourceProps);

    // Direct OpenSearch data source for the searchPosts VTL resolver.
    const searchVtlDs = new appsync.CfnDataSource(this, 'searchVtlDs', {
      apiId: this.api.attrApiId,
      name: 'searchVtlDs',
      type: 'AMAZON_OPENSEARCH_SERVICE',
      openSearchServiceConfig: { endpoint: searchEndpoint, awsRegion: this.region },
      serviceRoleArn: this.appsyncRole.roleArn,
    } as CfnDataSourceProps);
    // Allow AppSync to query OpenSearch. Scope this to your domain ARN in production.
    this.appsyncRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['es:ESHttpGet', 'es:ESHttpPost', 'es:ESHttpHead'],
        resources: ['*'],
      }),
    );

    // Direct HTTP data source -> external API.
    const externalHttpDs = new appsync.CfnDataSource(this, 'externalHttpDs', {
      apiId: this.api.attrApiId,
      name: 'externalHttpDs',
      type: 'HTTP',
      httpConfig: { endpoint: externalApiBaseUrl },
      serviceRoleArn: this.appsyncRole.roleArn,
    } as CfnDataSourceProps);

    this.datasources = {
      authDs,
      postsTableDs,
      searchVtlDs,
      externalHttpDs,
      commentsDdbDs,
      commentsSearchDs,
      commentsApiDs,
    };

    // Config-driven Cognito identity pool + per-resolver IAM permissions.
    this.createRolesAndIdentities();

    // The generic engine: create every function and resolver from resolverConfig.
    this.addResolvers();

    this.endpointOutput = new CfnOutput(this, 'GraphUrl', {
      value: this.api.attrGraphQlUrl,
    });
  }

  private envSpecific(logicalName: string) {
    return `${this.deployEnv}-${logicalName}`;
  }

  // --------------------------------------------------------------------------
  // Generic resolver engine — walks resolverConfig and builds AppSync resources.
  // --------------------------------------------------------------------------

  private addResolvers() {
    console.log('Adding resolvers');

    // The shared `auth` pipeline function is created once, from authDs.
    const requestMappingTemplate = fs.readFileSync(path.join(__dirname, '..', '..', 'graphql/resolvers/auth/request.vl'), 'utf-8');
    const responseMappingTemplate = fs.readFileSync(path.join(__dirname, '..', '..', 'graphql/resolvers/auth/response.vl'), 'utf-8');

    const func = new appsync.CfnFunctionConfiguration(this, `function_auth_${this.deployEnv}`, {
      name: `auth_${this.deployEnv}`,
      apiId: this.api.attrApiId,
      functionVersion: '2018-05-29',
      dataSourceName: this.datasources['authDs'].attrName,
      requestMappingTemplate,
      responseMappingTemplate,
    });
    this.appsyncFunctions[path.basename('auth')] = func;

    for (const ds of Object.keys(resolverConfig.dataSources)) {
      const dataSource = resolverConfig.dataSources[ds];

      dataSource.functions?.map((fun) => {
        this.addFunctionResolver(fun, ds);
      });

      dataSource.Query?.map((query) => {
        if (query.type === 'vtl') this.addVtlResolver('Query', query as DataSourceVtlResolver, ds);
        if (query.type === 'lambda') this.addLambdaResolver('Query', query, ds);
        if (query.type === 'pipeline') this.addPipelineResolver('Query', query as DataSourcePipelineResolver);
      });

      dataSource.Mutation?.map((mutation) => {
        if (mutation.type === 'vtl') this.addVtlResolver('Mutation', mutation as DataSourceVtlResolver, ds);
        if (mutation.type === 'lambda') this.addLambdaResolver('Mutation', mutation, ds);
        if (mutation.type === 'pipeline') this.addPipelineResolver('Mutation', mutation as DataSourcePipelineResolver);
      });

      dataSource.Field?.map((field) => {
        this.addFieldResolver(field, ds);
      });
    }
  }

  private addFunctionResolver(fun: DataSourceResolverFunction, ds: string) {
    if (fun.name != 'auth') {
      const requestMappingTemplate = fun.request ? fs.readFileSync(path.join(__dirname, '..', '..', fun.request), 'utf-8') : undefined;
      const responseMappingTemplate = fun.response ? fs.readFileSync(path.join(__dirname, '..', '..', fun.response), 'utf-8') : undefined;
      const func = new CfnFunctionConfiguration(this, `function_${fun.name}`, {
        name: fun.name,
        apiId: this.api.attrApiId,
        dataSourceName: this.datasources[ds].attrName,
        functionVersion: '2018-05-29',
        requestMappingTemplate,
        responseMappingTemplate,
      });
      this.appsyncFunctions[path.basename(fun.name)] = func;
      this.resolverDeps.push(func);
    }
  }

  private addPipelineResolver(type: string, query: DataSourcePipelineResolver) {
    const requestMappingTemplate = query.request ? fs.readFileSync(path.join(__dirname, '..', '..', query.request), 'utf-8') : undefined;
    const responseMappingTemplate = query.response ? fs.readFileSync(path.join(__dirname, '..', '..', query.response), 'utf-8') : undefined;
    const nameList: string[] = [];
    query.functions.forEach((funcName) => {
      nameList.push(this.appsyncFunctions[funcName].attrFunctionId);
    });

    const resolver = new CfnResolver(this, `resolver_${query.name}`, {
      apiId: this.api.attrApiId,
      kind: 'PIPELINE',
      typeName: type,
      fieldName: query.name,
      requestMappingTemplate,
      responseMappingTemplate,
      pipelineConfig: { functions: nameList },
    });
    this.resolverDeps.map((myresource) => resolver.addDependsOn(myresource));
  }

  private addLambdaResolver(type: string, query: DataSourceResolver, ds: string) {
    const requestMappingTemplate = query.request ? fs.readFileSync(path.join(__dirname, '..', '..', query.request), 'utf-8') : undefined;
    const responseMappingTemplate = query.response ? fs.readFileSync(path.join(__dirname, '..', '..', query.response), 'utf-8') : undefined;

    const resolver = new CfnResolver(this, `resolver_${query.name}`, {
      apiId: this.api.attrApiId,
      dataSourceName: this.datasources[ds].attrName,
      typeName: type,
      fieldName: query.name,
      requestMappingTemplate,
      responseMappingTemplate,
    });
    this.resolverDeps.map((myresource) => resolver.addDependsOn(myresource));
  }

  private addVtlResolver(type: string, query: DataSourceVtlResolver, ds: string) {
    const requestMappingTemplate = query.request ? fs.readFileSync(path.join(__dirname, '..', '..', query.request), 'utf-8') : undefined;
    const responseMappingTemplate = query.response ? fs.readFileSync(path.join(__dirname, '..', '..', query.response), 'utf-8') : undefined;

    const resolver = new CfnResolver(this, `resolver_${query.name.replace('.', '')}`, {
      apiId: this.api.attrApiId,
      dataSourceName: this.datasources[ds].attrName,
      typeName: type,
      fieldName: query.name,
      requestMappingTemplate,
      responseMappingTemplate,
    });
    this.resolverDeps.map((myresource) => resolver.addDependsOn(myresource));
  }

  private addFieldResolver(field: FieldDataSourceResolver, ds: string) {
    const requestMappingTemplate = field.request ? fs.readFileSync(path.join(__dirname, '..', '..', field.request), 'utf-8') : undefined;
    const responseMappingTemplate = field.response ? fs.readFileSync(path.join(__dirname, '..', '..', field.response), 'utf-8') : undefined;
    const resolver = new CfnResolver(this, `resolver_${field.name.replace('.', '')}`, {
      apiId: this.api.attrApiId,
      dataSourceName: this.datasources[ds].attrName,
      typeName: field.type,
      fieldName: field.field,
      requestMappingTemplate,
      responseMappingTemplate,
    });
    this.resolverDeps.map((myresource) => resolver.addDependsOn(myresource));
  }

  // --------------------------------------------------------------------------
  // Config-driven auth: a Cognito identity pool, one IAM role per AppSyncRoles
  // value, and per-resolver appsync:GraphQL grants derived from each resolver's
  // `roles` in resolverConfig.
  // --------------------------------------------------------------------------

  private createRolesAndIdentities() {
    // --- User Pool: the login / user directory (authentication) ---
    // In a larger system this might be a shared identity stack or an external
    // IdP; for a self-contained example we create one here. Your frontend uses
    // the UserPoolId + UserPoolClientId (output below) to sign users in.
    const userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: this.envSpecific('sundance-users'),
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // Public (no-secret) client for a browser / SPA frontend.
    const userPoolClient = new cognito.UserPoolClient(this, 'UserPoolClient', {
      userPool,
      generateSecret: false,
      authFlows: { userSrp: true, userPassword: true },
    });

    // --- Identity Pool: exchanges a User Pool token for scoped AWS credentials
    // (authorization). This is where a login maps to one of our IAM roles. ---
    const idp = new cognito.CfnIdentityPool(this, 'idp', {
      identityPoolName: this.envSpecific('sundance-idp'),
      allowUnauthenticatedIdentities: false,
      cognitoIdentityProviders: [
        {
          clientId: userPoolClient.userPoolClientId,
          providerName: userPool.userPoolProviderName,
        },
      ],
    });

    // Principal that authenticated identity-pool users assume.
    const federatedPrincipal = new iam.FederatedPrincipal(
      'cognito-identity.amazonaws.com',
      {
        StringEquals: { 'cognito-identity.amazonaws.com:aud': idp.ref },
        'ForAnyValue:StringLike': { 'cognito-identity.amazonaws.com:amr': 'authenticated' },
      },
      'sts:AssumeRoleWithWebIdentity',
    );

    // Default role for any authenticated user (granted global API access below).
    const idpAuthRole = new iam.Role(this, 'idpAuthRole', {
      description: 'Default role for authenticated users',
      assumedBy: federatedPrincipal,
    });

    // One IAM role per application role.
    const roleForApp: Record<string, iam.Role> = {};
    for (const roleName of Object.values(AppSyncRoles)) {
      roleForApp[roleName] = new iam.Role(this, `${roleName}AuthRole`, {
        description: `Role permitting access to ${roleName} endpoints`,
        assumedBy: federatedPrincipal,
        maxSessionDuration: Duration.hours(12),
      });
    }

    // Identity-pool auth additionally requires sts:TagSession on the trust policy.
    const addTagSession = new iam.PolicyStatement({
      principals: [federatedPrincipal],
      actions: ['sts:TagSession'],
    });
    idpAuthRole.assumeRolePolicy?.addStatements(addTagSession);
    Object.values(roleForApp).forEach((role) => role.assumeRolePolicy?.addStatements(addTagSession));

    // The default authenticated role gets global API access.
    const appsyncGlobal = new iam.ManagedPolicy(this, 'appsyncGlobalManaged', {
      managedPolicyName: `${this.deployEnv}-sundance-appsync-global`,
      statements: [
        new iam.PolicyStatement({
          actions: ['appsync:GraphQL'],
          resources: [[this.api.attrArn, '*'].join('/')],
        }),
      ],
    });
    idpAuthRole.addManagedPolicy(appsyncGlobal);

    // Grant each role exactly the resolvers listed for it in resolverConfig,
    // chunked into managed policies of 25 to stay under the per-role size quota.
    for (const roleName of Object.values(AppSyncRoles)) {
      chunk(this.getRoleQueriesAndMutations(roleName), 25).map((slice, index) => {
        const policy = new iam.ManagedPolicy(this, `api-${roleName}-Managed${index}`, {
          managedPolicyName: `${this.deployEnv}-sundance-appsync-${roleName}-${index}`,
          statements: [
            new iam.PolicyStatement({
              actions: ['appsync:GraphQL'],
              resources: slice.map((q) => [this.api.attrArn, 'types', q.type, 'fields', q.name].join('/')),
            }),
          ],
        });
        roleForApp[roleName].addManagedPolicy(policy);
      });
    }

    // --- Map User Pool groups to our IAM roles ---
    // A user's group membership decides which role the identity pool hands out.
    // Lower precedence = higher priority, so an Admin-group member wins ties.
    const rolePriority = [AppSyncRoles.Admin, AppSyncRoles.Editor, AppSyncRoles.Author, AppSyncRoles.Reader];
    for (const roleName of Object.values(AppSyncRoles)) {
      new cognito.CfnUserPoolGroup(this, `${roleName}Group`, {
        userPoolId: userPool.userPoolId,
        groupName: roleName,
        description: `Members receive the ${roleName} IAM role`,
        roleArn: roleForApp[roleName].roleArn,
        precedence: rolePriority.indexOf(roleName),
      });
    }

    // Token-based role mapping: use the role attached to the user's group
    // (via cognito:preferred_role), falling back to the default role otherwise.
    new cognito.CfnIdentityPoolRoleAttachment(this, 'identity-pool-role-attachment', {
      identityPoolId: idp.ref,
      roles: { authenticated: idpAuthRole.roleArn },
      roleMappings: {
        cognito: {
          type: 'Token',
          ambiguousRoleResolution: 'AuthenticatedRole',
          identityProvider: `${userPool.userPoolProviderName}:${userPoolClient.userPoolClientId}`,
        },
      },
    });

    // --- Configuration the frontend project needs (plus the GraphUrl output) ---
    new CfnOutput(this, 'Region', { value: this.region });
    new CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', { value: userPoolClient.userPoolClientId });
    new CfnOutput(this, 'IdentityPoolId', { value: idp.ref });
  }

  // Collect every Query / Mutation / Subscription in resolverConfig that the
  // given role is allowed to call.
  private getRoleQueriesAndMutations(role: string) {
    type ResolverEntry = { name: string; roles: string[] };

    const permissioned: { name: string; type: string }[] = [];
    for (const ds of Object.keys(resolverConfig.dataSources)) {
      const dsentry = resolverConfig.dataSources[ds];
      dsentry.Mutation.forEach((entry: ResolverEntry) => {
        if (entry.roles.includes(role)) permissioned.push({ name: entry.name, type: 'Mutation' });
      });
      dsentry.Query.forEach((entry: ResolverEntry) => {
        if (entry.roles.includes(role)) permissioned.push({ name: entry.name, type: 'Query' });
      });
      dsentry.Subscription.forEach((entry: ResolverEntry) => {
        if (entry.roles.includes(role)) permissioned.push({ name: entry.name, type: 'Subscription' });
      });
    }
    return permissioned;
  }
}
