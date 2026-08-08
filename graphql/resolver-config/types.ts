// The roles a request can be authorised as. Each resolver in the config lists the
// roles allowed to call it; the stack turns that into per-role IAM permissions.
// Swap these for whatever roles your application needs.
export enum AppSyncRoles {
    Reader = "reader",
    Author = "author",
    Editor = "editor",
    Admin  = "admin"
}

export enum ResolverType {
    Vtl = "vtl",
    Pipeline = "pipeline",
    Lambda = "lambda"
}

type DataSourceComponents = {
    Mutation: DataSourceResolver[];
    Query: DataSourceResolver[];
    Subscription: SubscriptionConfig[];
    Field?: FieldDataSourceResolver[];
    functions: DataSourceResolverFunction[];
}

export type DataSourceResolverFunction = {
    name: string;
    type: ResolverType;
    response: string;
    request: string;
};

export type DataSourceBaseResolver = {
    type: ResolverType,
    name: string;
    response: string;
    request: string;
    roles: AppSyncRoles[];
}

export type DataSourceLambdaResolver = DataSourceBaseResolver & {
    type: ResolverType.Lambda;
    functions: string[];
};

export type DataSourceVtlResolver = DataSourceBaseResolver & {
    type: ResolverType.Vtl;
};

export type DataSourcePipelineResolver = DataSourceBaseResolver & {
    type: ResolverType.Pipeline;
    functions: string[];
};

export type DataSourceResolver = DataSourceVtlResolver | DataSourceLambdaResolver | DataSourcePipelineResolver;

export type SubscriptionConfig = {
    name: string;
    roles: AppSyncRoles[];
};

export type FieldDataSourceResolver = {
    name: string;
    type: string;
    response: string;
    request: string;
    functions: [string];
    field: string;
};

export type DataSource = {
    Mutation: [DataSourceResolver];
    Query: [DataSourceResolver];
    functions: [DataSourceResolver];
};

export type ResolverConfigType = {
    dataSources: {
      [key: string]: DataSourceComponents
    }
  }
