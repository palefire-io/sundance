#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { SundanceStack } from '../lib/stacks/sundance-stack';
import { SampleDependenciesStack } from '../lib/stacks/sample-dependencies-stack';

// DEPLOY_ENV only affects resource naming (dev/test/uat/prod); account + region
// come from the standard CDK environment variables.
const deployEnv = process.env.DEPLOY_ENV?.toLowerCase() || 'dev';

const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION,
};

const app = new cdk.App();

// Supporting infrastructure (SSM parameters) managed as code in its own stack.
const dependencies = new SampleDependenciesStack(app, `Sundance-SampleDependencies-${deployEnv}`, { env });

// The main app reads that configuration by parameter name at deploy time.
const sundance = new SundanceStack(app, `Sundance-${deployEnv}`, {
  env,
  searchEndpointParameterName: dependencies.searchEndpointParameterName,
  externalApiBaseUrlParameterName: dependencies.externalApiBaseUrlParameterName,
});

// Make the ordering explicit: the parameters must exist before Sundance reads them.
sundance.addStackDependency(dependencies);
