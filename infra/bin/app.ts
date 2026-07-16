#!/usr/bin/env node
/**
 * Resume Tailor — AWS infra as one CDK stack (roadmap P5).
 *
 * What it provisions:
 *   - S3 artifact bucket (private)
 *   - VPC (2 AZ, PUBLIC subnets only — no NAT gateway cost; tasks get
 *     public IPs for egress to Neon/Anthropic/S3)
 *   - ECS cluster + two Fargate services:
 *       web    — Next.js standalone (Dockerfile.web), behind an ALB,
 *                health-checked on /api/health
 *       worker — long-lived queue worker (Dockerfile.worker), no LB,
 *                owns schema + pg-boss migrations (web runs DB_AUTO_MIGRATE=0)
 *   - Images are built & pushed automatically from the repo's Dockerfiles
 *     (DockerImageAsset) — no manual ECR/docker push steps.
 *   - Secrets are injected from SSM SecureString parameters under
 *     /resume-tailor/* (created by you once, outside CDK — secrets never
 *     live in code or in the synthesized template).
 *
 * Context flags (all optional):
 *   -c domain=resume.example.com   ALB gets HTTPS + this domain (needs a
 *                                  Route53 hosted zone for the parent zone;
 *                                  cert is DNS-validated automatically)
 *   -c zone=example.com            hosted zone name (default: domain minus
 *                                  first label)
 *   -c stripe=1                    inject the 4 Stripe secrets (leave off
 *                                  until runbook §Stripe — billing stays
 *                                  disabled without them)
 *   -c mock=1                      ANTHROPIC_MOCK=1 on web+worker (free
 *                                  load-testing mode)
 *   -c concurrency=2               QUEUE_WORKER_CONCURRENCY (default 2)
 *
 * Usage: see docs/deploy-runbook.md. TL;DR:
 *   cd infra && npm install
 *   npx cdk bootstrap                       # once per account/region
 *   npx cdk deploy                          # HTTP staging (ALB DNS name)
 *   npx cdk deploy -c domain=... -c zone=...# HTTPS production
 */
import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as ecsPatterns from "aws-cdk-lib/aws-ecs-patterns";
import * as ecrAssets from "aws-cdk-lib/aws-ecr-assets";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as ssm from "aws-cdk-lib/aws-ssm";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as elbv2 from "aws-cdk-lib/aws-elasticloadbalancingv2";
import * as logs from "aws-cdk-lib/aws-logs";
import * as path from "path";

const SSM_PREFIX = "/resume-tailor";

class ResumeTailorStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const domain = this.node.tryGetContext("domain") as string | undefined;
    const zoneName =
      (this.node.tryGetContext("zone") as string | undefined) ??
      (domain ? domain.split(".").slice(1).join(".") : undefined);
    const withStripe = this.node.tryGetContext("stripe") === "1";
    const mock = this.node.tryGetContext("mock") === "1";
    const concurrency =
      (this.node.tryGetContext("concurrency") as string | undefined) ?? "2";

    // ---- Artifacts bucket (EXTERNAL, like Neon + SSM) ----------------------
    // The bucket outlives the stack on purpose: this stack is designed to be
    // cdk-destroyed when idle ($0) and re-deployed when needed — user data
    // (DB rows in Neon, resumes in this bucket, secrets in SSM) must survive
    // every off/on cycle. Create it ONCE by hand (runbook §2); referenced by
    // fixed name here (`-c bucket=...` to override).
    const bucketName =
      (this.node.tryGetContext("bucket") as string | undefined) ??
      `resume-tailor-artifacts-${this.account}`;
    const artifacts = s3.Bucket.fromBucketName(this, "Artifacts", bucketName);

    // ---- Network + cluster ------------------------------------------------
    // Public subnets only: no NAT gateway (~$32/mo saved); tasks get public
    // IPs and the security group only admits traffic from the ALB.
    const vpc = new ec2.Vpc(this, "Vpc", {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        { name: "public", subnetType: ec2.SubnetType.PUBLIC },
      ],
    });
    const cluster = new ecs.Cluster(this, "Cluster", { vpc });
    // FARGATE_SPOT ≈ 70% off compute. The worker is BUILT for interruption
    // (pg-boss redelivery + idempotent writes + credits settle-on-success);
    // a reclaimed web task means seconds of 502 until the replacement passes
    // health checks — fine for a beta. `-c ondemand=1` to opt out.
    cluster.enableFargateCapacityProviders();
    const spot = this.node.tryGetContext("ondemand") !== "1";
    const capacity = spot
      ? [{ capacityProvider: "FARGATE_SPOT", weight: 1 }]
      : [{ capacityProvider: "FARGATE", weight: 1 }];

    // ---- Secrets from SSM (put there once, by hand — never in code) -------
    // Memoized: web + worker reference the SAME parameter constructs.
    const paramCache = new Map<string, ssm.IStringParameter>();
    const ssmSecret = (name: string) => {
      let p = paramCache.get(name);
      if (!p) {
        p = ssm.StringParameter.fromSecureStringParameterAttributes(
          this,
          `P${name}`,
          { parameterName: `${SSM_PREFIX}/${name}` },
        );
        paramCache.set(name, p);
      }
      return ecs.Secret.fromSsmParameter(p);
    };

    const stripeSecrets: Record<string, ecs.Secret> = withStripe
      ? {
          STRIPE_SECRET_KEY: ssmSecret("STRIPE_SECRET_KEY"),
          STRIPE_WEBHOOK_SECRET: ssmSecret("STRIPE_WEBHOOK_SECRET"),
          STRIPE_PRICE_PACK_STARTER: ssmSecret("STRIPE_PRICE_PACK_STARTER"),
          STRIPE_PRICE_PACK_PLUS: ssmSecret("STRIPE_PRICE_PACK_PLUS"),
        }
      : {};

    const commonEnv = {
      AWS_REGION: this.region,
      ARTIFACT_S3_BUCKET: artifacts.bucketName,
      SIGNUP_FREE_CREDITS: "10",
      USER_MONTHLY_TOKEN_CEILING: "2000000",
      ...(mock ? { ANTHROPIC_MOCK: "1" } : {}),
    };

    // ---- Images (built from the repo's Dockerfiles at deploy time) --------
    const repoRoot = path.join(__dirname, "..", "..");
    const webImage = new ecrAssets.DockerImageAsset(this, "WebImage", {
      directory: repoRoot,
      file: "Dockerfile.web",
      platform: ecrAssets.Platform.LINUX_AMD64,
    });
    const workerImage = new ecrAssets.DockerImageAsset(this, "WorkerImage", {
      directory: repoRoot,
      file: "Dockerfile.worker",
      platform: ecrAssets.Platform.LINUX_AMD64,
    });

    // ---- Worker service (no LB; owns migrations — deployed before web) ----
    const workerTask = new ecs.FargateTaskDefinition(this, "WorkerTask", {
      cpu: 256,
      memoryLimitMiB: 512,
    });
    workerTask.addContainer("worker", {
      image: ecs.ContainerImage.fromDockerImageAsset(workerImage),
      logging: ecs.LogDrivers.awsLogs({
        streamPrefix: "worker",
        logRetention: logs.RetentionDays.ONE_MONTH,
      }),
      environment: {
        ...commonEnv,
        DB_POOL_MAX_WORKER: "5",
        QUEUE_WORKER_CONCURRENCY: concurrency,
      },
      secrets: {
        DATABASE_URL: ssmSecret("DATABASE_URL_POOLED"),
        DATABASE_URL_DIRECT: ssmSecret("DATABASE_URL_DIRECT"),
        ANTHROPIC_API_KEY: ssmSecret("ANTHROPIC_API_KEY"),
        ...(withStripe
          ? { STRIPE_SECRET_KEY: ssmSecret("STRIPE_SECRET_KEY") }
          : {}),
      },
    });
    artifacts.grantReadWrite(workerTask.taskRole);

    const worker = new ecs.FargateService(this, "Worker", {
      cluster,
      taskDefinition: workerTask,
      desiredCount: 1,
      assignPublicIp: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      minHealthyPercent: 0, // single worker: replace, don't double-run
      maxHealthyPercent: 100,
      capacityProviderStrategies: capacity,
      // Fast-fail bad deployments (minutes, not hours) and auto-rollback.
      circuitBreaker: { rollback: true },
    });

    // ---- Web service behind an ALB ----------------------------------------
    const zone =
      domain && zoneName
        ? route53.HostedZone.fromLookup(this, "Zone", { domainName: zoneName })
        : undefined;
    const certificate =
      domain && zone
        ? new acm.Certificate(this, "Cert", {
            domainName: domain,
            validation: acm.CertificateValidation.fromDns(zone),
          })
        : undefined;

    // Without a domain the real URL is only known after the ALB exists; the
    // token below resolves to the ALB DNS name at deploy time (staging).
    let appUrl = domain ? `https://${domain}` : "";

    const web = new ecsPatterns.ApplicationLoadBalancedFargateService(
      this,
      "Web",
      {
        cluster,
        cpu: 512,
        memoryLimitMiB: 1024,
        desiredCount: 1,
        minHealthyPercent: 100, // zero-downtime rolling deploys
        maxHealthyPercent: 200,
        capacityProviderStrategies: capacity,
        circuitBreaker: { rollback: true }, // fast-fail + auto-rollback
        assignPublicIp: true,
        taskSubnets: { subnetType: ec2.SubnetType.PUBLIC },
        publicLoadBalancer: true,
        // HTTPS + redirect when a domain is provided; plain HTTP otherwise
        // (staging: use the ALB DNS name from the stack output).
        ...(certificate && zone && domain
          ? {
              certificate,
              redirectHTTP: true,
              protocol: elbv2.ApplicationProtocol.HTTPS,
              domainName: domain,
              domainZone: zone,
            }
          : {}),
        taskImageOptions: {
          image: ecs.ContainerImage.fromDockerImageAsset(webImage),
          containerPort: 3000,
          logDriver: ecs.LogDrivers.awsLogs({
            streamPrefix: "web",
            logRetention: logs.RetentionDays.ONE_MONTH,
          }),
          environment: {
            ...commonEnv,
            DB_AUTO_MIGRATE: "0", // worker owns all DDL
            DB_POOL_MAX: "3",
            ...(appUrl ? { APP_URL: appUrl, NEXTAUTH_URL: appUrl } : {}),
          },
          secrets: {
            DATABASE_URL: ssmSecret("DATABASE_URL_POOLED"),
            ANTHROPIC_API_KEY: ssmSecret("ANTHROPIC_API_KEY"),
            AUTH_SECRET: ssmSecret("AUTH_SECRET"),
            GOOGLE_CLIENT_ID: ssmSecret("GOOGLE_CLIENT_ID"),
            GOOGLE_CLIENT_SECRET: ssmSecret("GOOGLE_CLIENT_SECRET"),
            ...stripeSecrets,
          },
        },
      },
    );
    web.targetGroup.configureHealthCheck({
      path: "/api/health",
      healthyHttpCodes: "200",
    });
    // Staging (no domain): APP_URL/NEXTAUTH_URL = the ALB's real DNS name,
    // resolvable only now that the LB construct exists.
    if (!appUrl) {
      appUrl = `http://${web.loadBalancer.loadBalancerDnsName}`;
      const container = web.taskDefinition.defaultContainer;
      container?.addEnvironment("APP_URL", appUrl);
      container?.addEnvironment("NEXTAUTH_URL", appUrl);
    }
    artifacts.grantReadWrite(web.taskDefinition.taskRole);
    // First deploy: let the worker come up (and run migrations) before the
    // web service starts health-checking against empty tables.
    web.service.node.addDependency(worker);

    // Deletion-order fix (aws-cdk#19275): CloudFormation otherwise deletes the
    // cluster's CapacityProviderAssociations in parallel with the still-
    // draining services → "capacity provider is in use", which strands both
    // deploy rollbacks and cdk destroy. An explicit service → associations
    // dependency makes CFN delete services FIRST (and create associations
    // first on the way up, also correct). The associations resource is itself
    // created by a CDK-internal Aspect during synthesis, so it does not exist
    // yet at construction time — wire the dependency from our own Aspect that
    // runs after it (priority > the internal mutating aspect under both the
    // legacy [32333] and flagged [200] priority regimes).
    cdk.Aspects.of(this).add(
      {
        visit: (node) => {
          if (node instanceof ecs.CfnClusterCapacityProviderAssociations) {
            (worker.node.defaultChild as ecs.CfnService).addDependency(node);
            (web.service.node.defaultChild as ecs.CfnService).addDependency(node);
          }
        },
      },
      { priority: 40000 },
    );

    // ---- Outputs -----------------------------------------------------------
    new cdk.CfnOutput(this, "AlbUrl", {
      value: `http://${web.loadBalancer.loadBalancerDnsName}`,
      description: "Staging URL (use the domain instead once configured)",
    });
    new cdk.CfnOutput(this, "ArtifactBucket", { value: artifacts.bucketName });
    new cdk.CfnOutput(this, "AppUrl", { value: appUrl });
  }
}

const app = new cdk.App();
new ResumeTailorStack(app, "ResumeTailor", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION || "us-east-1",
  },
});
