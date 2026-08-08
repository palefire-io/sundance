import { App, Stack, StackProps } from 'aws-cdk-lib';
import { aws_ssm as ssm } from 'aws-cdk-lib';

/**
 * SampleDependenciesStack is a deliberately tiny example of managing supporting
 * infrastructure as code alongside the main app, and handing configuration to
 * it across a stack boundary.
 *
 * It writes a couple of hard-coded values to SSM Parameter Store. The entry
 * point (bin/sundance.ts) passes the parameter *names* into SundanceStack, which
 * reads their values at deploy time, and declares an explicit dependency so this
 * stack is deployed first. Swap the hard-coded values (or replace them with real
 * resources — a VPC, an OpenSearch domain, a queue) as your project grows; the
 * wiring pattern stays the same.
 */
export class SampleDependenciesStack extends Stack {

  public readonly searchEndpointParameterName: string;
  public readonly externalApiBaseUrlParameterName: string;

  constructor(scope: App, id: string, props?: StackProps) {
    super(scope, id, props);

    const deployEnv = process.env.DEPLOY_ENV?.toLowerCase() || 'dev';

    // We keep the parameter names as plain string literals (rather than reading
    // them back off the constructs, which would be CloudFormation tokens) so the
    // Sundance stack can resolve them by concrete path at deploy time.
    this.searchEndpointParameterName = `/sundance/${deployEnv}/searchEndpoint`;
    this.externalApiBaseUrlParameterName = `/sundance/${deployEnv}/externalApiBaseUrl`;

    // OpenSearch domain endpoint the Sundance stack should query. Replace the
    // placeholder with your real domain endpoint per environment.
    new ssm.StringParameter(this, 'SearchEndpointParam', {
      parameterName: this.searchEndpointParameterName,
      stringValue: 'https://search-example.us-east-1.es.amazonaws.com',
      description: 'OpenSearch domain endpoint consumed by the Sundance stack.',
    });

    // Base URL of the external API the Sundance stack calls.
    new ssm.StringParameter(this, 'ExternalApiBaseUrlParam', {
      parameterName: this.externalApiBaseUrlParameterName,
      stringValue: 'https://jsonplaceholder.typicode.com',
      description: 'External API base URL consumed by the Sundance stack.',
    });
  }
}
