import * as iam from 'aws-cdk-lib/aws-iam';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import { Stack } from 'aws-cdk-lib';
import { NagSuppressions } from 'cdk-nag';

// A least-privilege Lambda execution role built by hand rather than from AWS
// managed policies (which cdk-nag flags via AwsSolutions-IAM4). It grants:
//   - CloudWatch Logs access scoped to this function's log group
//   - permission to put events on the default EventBridge bus
//   - VPC ENI permissions, only when the function actually runs in a VPC
//     (i.e. when `subnets` are supplied)

type PolicyGeneratorType = {
	statements: iam.PolicyStatement[];
	streamsuppressions: string[];
};

export const roleGenerator = (
	stack: Stack,
	functionName: string,
	subnets: ec2.ISubnet[] | null,
	vpc: ec2.IVpc | null,
): iam.Role => {
	const roleName = `${functionName}_role`;
	const policy = policyGenerator(stack, functionName, subnets, vpc);

	const role = new iam.Role(stack, roleName, {
		roleName,
		assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
		inlinePolicies: {
			BasicExeAndVpcAccess: new iam.PolicyDocument({ statements: policy.statements }),
		},
	});

	NagSuppressions.addResourceSuppressions(
		role,
		[
			{
				id: 'AwsSolutions-IAM5',
				reason:
					'Writing to CloudWatch log streams within a group requires a wildcard; it is scoped to this function log group only.',
				appliesTo: policy.streamsuppressions.map((resource) => `Resource::${resource}`),
			},
		],
		true,
	);

	return role;
};

export const policyGenerator = (
	stack: Stack,
	functionName: string,
	subnets: ec2.ISubnet[] | null,
	vpc: ec2.IVpc | null,
): PolicyGeneratorType => {
	const statements: iam.PolicyStatement[] = [];

	// Replicate AWSLambdaBasicExecutionRole, scoped to this function's log group.
	statements.push(
		new iam.PolicyStatement({
			actions: ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents'],
			resources: [
				`arn:aws:logs:${stack.region}:${stack.account}:log-group:/aws/lambda/${functionName}`,
				`arn:aws:logs:${stack.region}:${stack.account}:log-group:/aws/lambda/${functionName}:*`,
			],
		}),
	);

	// Only needed when the function is attached to a VPC.
	if (subnets?.length) {
		const subnetArns = subnets.map(
			(subnet) => `arn:aws:ec2:${stack.region}:${stack.account}:subnet/${subnet.subnetId}`,
		);
		statements.push(
			new iam.PolicyStatement({
				actions: [
					'ec2:CreateNetworkInterface',
					'ec2:DeleteNetworkInterface',
					'ec2:AssignPrivateIpAddresses',
					'ec2:UnassignPrivateIpAddresses',
				],
				resources: subnetArns,
			}),
		);
		statements.push(
			new iam.PolicyStatement({
				actions: ['ec2:DescribeNetworkInterfaces', 'ec2:DescribeSubnets'],
				resources: [`arn:aws:ec2:${stack.region}:${stack.account}:*`],
			}),
		);
	}

	// Allow every lambda to push to the default event bus.
	statements.push(
		new iam.PolicyStatement({
			actions: ['events:PutEvents'],
			resources: [`arn:aws:events:${stack.region}:${stack.account}:event-bus/default`],
		}),
	);

	return {
		statements,
		streamsuppressions: [`arn:aws:logs:${stack.region}:${stack.account}:log-group:/aws/lambda/${functionName}:*`],
	};
};
