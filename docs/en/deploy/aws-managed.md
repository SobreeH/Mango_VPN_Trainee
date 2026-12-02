# MANGO VPN managed AWS stack (Track C2)

This directory deploys the MANGO VPN control plane to AWS with one CloudFormation template, [`template.yaml`](../../../deploy/aws-managed/template.yaml):

- A VPC (`10.50.0.0/16`) with two public and two private subnets across two Availability Zones.
- A private RDS PostgreSQL 16 instance, encrypted, with a snapshot on deletion.
- Secrets Manager secrets for the JWT, refresh, daemon, TOTP, database URL, and WireGuard key values.
- Three ECR repositories: `api`, `portal`, and `vpn-daemon`.
- An ECS Fargate cluster running the API (port 4000) and the portal (port 3000) in private subnets.
- An internet-facing Application Load Balancer. Only `AllowedWebCidr` can reach it.
- A `t4g.micro` (arm64) EC2 WireGuard gateway with an Elastic IP. It runs the `vpn-daemon` container, which manages WireGuard and nftables.

The API and portal services start with **zero** tasks. You scale them up only after the images, secrets, and gateway key are in place.

## Architecture

```
 Laptop (Windows agent 127.0.0.1:47821)
        |                                  WireGuard UDP 51820
        |                          +-----------------------------+
        |                          | WG gateway EC2 (EIP)        |
        |                          | vpn-daemon container        |
        |                          +--------------+--------------+
        |                                         ^ VPN_DAEMON_URL
   HTTP(S) :80/:443                              |
        |                                         |
 +------v--------------------------------------+  |
 | ALB (public, AllowedWebCidr only)           |  |
 |   /api/*, /health  -> API target group      |  |
 |   everything else  -> portal target group   |  |
 +------+-----------------------------+--------+  |
        |                             |           |
 +------v------+              +-------v------+    |
 | ECS portal  |              | ECS API      |----+
 | :3000       |              | :4000        |
 +-------------+              +------+-------+
                                     |
                              +------v------+
                              | RDS Postgres|
                              | (private)   |
                              +-------------+
```

## Prerequisites

- An AWS account and credentials with permission to create the resources above. Run `aws sts get-caller-identity` to confirm the account and Region you are using.
- AWS CLI v2, Docker with `buildx`, `jq`, `openssl`, and the [Session Manager plugin](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html) for `aws ssm start-session`.
- A Region that supports ECS Fargate, RDS PostgreSQL 16, and Secrets Manager.
- The public IP of the admin laptop, in CIDR form (for example `203.0.113.5/32`), for `AllowedWebCidr`.
- Optional: an ACM certificate ARN in the same Region if you want HTTPS.

Export these variables in your shell. Replace the placeholders with your values:

```bash
export AWS_REGION=ap-southeast-1
export STACK=mango-vpn-prod
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export ECR_REGISTRY=$ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com
```

## 1. Prepare the parameters file

Copy the example and edit it. The file holds only parameter values, not secrets:

```bash
cp deploy/aws-managed/parameters.example.json deploy/aws-managed/parameters.json
```

Set these values in `parameters.json`:

| Parameter | Meaning |
|---|---|
| `Environment` | `dev`, `staging`, or `prod`. |
| `AllowedWebCidr` | CIDR allowed to reach the ALB on ports 80 and 443 (for example `203.0.113.5/32`). |
| `AllowedWireGuardCidr` | CIDR allowed to send WireGuard UDP to the gateway. Use a range that covers your clients. |
| `CertificateArn` | ACM ARN for HTTPS. Leave empty for HTTP-only dev. |
| `ApiDesiredCount`, `PortalDesiredCount` | Keep `0` for the first deploy. |
| `DbInstanceClass` | `db.t4g.micro` is the default. |
| `GatewayInstanceType` | `t4g.micro` is the default. It must be arm64. |
| `UbuntuAmiId` | The SSM parameter path for the Ubuntu 24.04 arm64 AMI. The default is correct for most Regions. |
| `WgListenPort` | WireGuard UDP port. Default `51820`. |
| `EnableNatGateway` | `true` gives private subnets egress for ECR and Secrets Manager. When `false`, the template provisions no NAT gateway and no VPC endpoints, so Fargate tasks cannot pull images. |
| `WgServerPublicKey` | Leave empty on the first deploy. You set it in step 5. |
| `WgDns` | DNS server pushed to VPN clients. Default `1.1.1.1`. |

`parameters.json` is local to your environment. Keep it out of version control.

## 2. Deploy the stack

```bash
aws cloudformation create-stack \
  --region $AWS_REGION \
  --stack-name $STACK \
  --template-body file://deploy/aws-managed/template.yaml \
  --parameters file://deploy/aws-managed/parameters.json \
  --capabilities CAPABILITY_IAM

aws cloudformation wait stack-create-complete \
  --region $AWS_REGION \
  --stack-name $STACK
```

The first deploy takes roughly 15 to 25 minutes, mostly for RDS and the gateway. Read the outputs once it finishes:

```bash
aws cloudformation describe-stacks --region $AWS_REGION --stack-name $STACK \
  --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output table
```

The outputs you need later are `AlbDnsName`, `ApiEcrRepoUri`, `PortalEcrRepoUri`, `VpnDaemonEcrRepoUri`, `RdsEndpoint`, `WireGuardGatewayEip`, `WireGuardGatewayInstanceId`, `WireGuardKeySecretArn`, `DatabaseUrlSecretArn`, `TotpEncryptionSecretArn`, `ApiServiceName`, `PortalServiceName`, and `EcsClusterName`.

## 3. Populate the secrets

The template creates every secret. Two are placeholders you must fill in. Two are generated for you. None of the secret values appear in the template.

| Secret (output name) | Created by the template | What you do |
|---|---|---|
| `DbMasterSecret` | Yes, generated RDS master password | Nothing. Read it only in the Console when you need it for step 3b. |
| `JwtSecret`, `RefreshSecret`, `DaemonSharedSecret` | Yes, generated | Nothing. |
| `TotpEncryptionSecret` (`TotpEncryptionSecretArn`) | Placeholder | Step 3a. |
| `DatabaseUrlSecret` (`DatabaseUrlSecretArn`) | Placeholder | Step 3b. |
| `WireGuardKeySecret` (`WireGuardKeySecretArn`) | Placeholder | Step 4, on the gateway. |

The API task reads `DATABASE_URL`, `JWT_SECRET`, `REFRESH_SECRET`, `DAEMON_SHARED_SECRET`, and `TOTP_ENCRYPTION_KEY` from these secrets at container start. The shape of each secret matters:

- `TotpEncryptionSecret`: `{"key":"<64 hex characters>"}`
- `DatabaseUrlSecret`: `{"url":"postgresql://mango:<DB_PASSWORD>@<RDS_ENDPOINT>:5432/mangovpn?schema=public"}`
- `WireGuardKeySecret`: `{"privateKey":"<WireGuard private key>"}`

Keep secret values out of your shell history. Use the methods below.

### 3a. TOTP encryption key

Generate the key into a temporary file, write it to Secrets Manager from that file, then delete the file:

```bash
umask 077
jq -n --arg k "$(openssl rand -hex 32)" '{key:$k}' > /tmp/totp-secret.json
aws secretsmanager put-secret-value \
  --region $AWS_REGION \
  --secret-id "$(aws cloudformation describe-stacks --region $AWS_REGION --stack-name $STACK \
    --query "Stacks[0].Outputs[?OutputKey=='TotpEncryptionSecretArn'].OutputValue" --output text)" \
  --secret-string file:///tmp/totp-secret.json
shred -u /tmp/totp-secret.json
```

### 3b. Database URL

The database password is in `DbMasterSecret`. Open it in the AWS Management Console (Secrets Manager, then `DbMasterSecret`, then **Retrieve secret value**) and copy the `password` field. Then open `DatabaseUrlSecret`, choose **Retrieve secret value**, and **Edit**. Replace the value with:

```json
{"url":"postgresql://mango:<DB_PASSWORD>@<RDS_ENDPOINT>:5432/mangovpn?schema=public"}
```

- `<RDS_ENDPOINT>` is the `RdsEndpoint` output.
- The generated password excludes `"`, `@`, `/`, and `\`. It can still contain characters such as `:`, `#`, `%`, or `?`. If it does, percent-encode those characters in the URL (`:` becomes `%3A`, `#` becomes `%23`, `%` becomes `%25`, `?` becomes `%3F`).

The Console route keeps the password out of your terminal history.

### Dynamic references in the template

The template uses `{{resolve:secretsmanager:<secret-id>:SecretString:password}}` to set the RDS master password from `DbMasterSecret` at deploy time. The ECS task definition injects the other secrets at container start through its `Secrets` block. Neither method needs you to read a secret value yourself.

## 4. Build and push the images

Log in to ECR, then build from the repository root. The build contexts need the whole repo, so run these from the root of `Mango_VPN_Trainee`.

```bash
aws ecr get-login-password --region $AWS_REGION | \
  docker login --username AWS --password-stdin $ECR_REGISTRY

API_URI=$ECR_REGISTRY/$STACK-api
PORTAL_URI=$ECR_REGISTRY/$STACK-portal
VPN_URI=$ECR_REGISTRY/$STACK-vpn-daemon
ALB=$(aws cloudformation describe-stacks --region $AWS_REGION --stack-name $STACK \
  --query "Stacks[0].Outputs[?OutputKey=='AlbDnsName'].OutputValue" --output text)
```

**API** (`Sobree/api/Dockerfile`). The container runs `prisma migrate deploy` before it starts the server. Fargate defaults to x86_64, and the template does not set a `RuntimePlatform`, so build `linux/amd64`:

```bash
docker buildx build --platform linux/amd64 \
  -f Sobree/api/Dockerfile -t $API_URI:latest --push .
```

**Portal** (`Rain/portal/Dockerfile`). Pass `VITE_API_URL` as the ALB origin only, with no `/api` suffix, and with `http://` or `https://` matching your listener. The portal writes this value into `window.__MANGO_ENV__` at container start, so the build argument is only a build-time default:

```bash
docker buildx build --platform linux/amd64 \
  -f Rain/portal/Dockerfile \
  --build-arg VITE_API_URL=http://$ALB \
  -t $PORTAL_URI:latest --push .
```

**VPN daemon** (`Sobree/vpn-daemon/Dockerfile`). The gateway is arm64, so build `linux/arm64`:

```bash
docker buildx build --platform linux/arm64 \
  -f Sobree/vpn-daemon/Dockerfile -t $VPN_URI:latest --push .
```

Use `https://` in `VITE_API_URL` if you set `CertificateArn`.

## 5. Set up the WireGuard gateway

The gateway holds the WireGuard server key. The API needs the matching public key, so the order below matters:

1. Generate the keypair on the gateway, store the private key in `WireGuardKeySecret`, and start the daemon.
2. Write the public key into the stack with `WgServerPublicKey`.
3. Only then scale the API to 1 task.

### 5a. Open a shell on the gateway

Use Session Manager. The template does not open SSH:

```bash
aws ssm start-session --region $AWS_REGION \
  --target "$(aws cloudformation describe-stacks --region $AWS_REGION --stack-name $STACK \
    --query "Stacks[0].Outputs[?OutputKey=='WireGuardGatewayInstanceId'].OutputValue" --output text)"
```

Wait a few minutes after stack creation so the instance finishes its UserData script. Check with `cloud-init status` if needed.

### 5b. Generate the key and store the private key

Run these commands on the gateway. The private key stays in a file with mode 600 until it is stored and shredded:

```bash
umask 077
wg genkey > /tmp/wg.key
wg pubkey < /tmp/wg.key
```

The last command prints the **public key**. Keep it for step 5d.

Write the private key to the secret. The instance role may write only to `WireGuardKeySecret`. Replace the placeholders with your Region and secret ARN from the stack outputs:

```bash
jq -Rn --arg k "$(cat /tmp/wg.key)" '{privateKey:$k}' > /tmp/wg-secret.json
aws secretsmanager put-secret-value --region <AWS_REGION> \
  --secret-id <WireGuardKeySecretArn> \
  --secret-string file:///tmp/wg-secret.json
shred -u /tmp/wg.key /tmp/wg-secret.json
```

The gateway's AWS CLI does not discover the Region on its own. Pass `--region` explicitly or set `AWS_REGION` in the shell.

### 5c. Start the daemon

```bash
sudo /opt/mango-gateway/start-daemon.sh
```

The script logs in to ECR, pulls `<stack>-vpn-daemon:latest`, reads both secrets into `/run/mango-gateway.env` (tmpfs), starts the `mango-vpn-daemon` container with `NET_ADMIN`, and creates the `inet mango_vpn` nftables table and forward chain. It refuses to start while `WireGuardKeySecret` still holds the placeholder text.

Confirm that the daemon is healthy:

```bash
sudo docker ps --filter name=mango-vpn-daemon
sudo docker exec mango-vpn-daemon wg show
sudo docker exec mango-vpn-daemon nft list table inet mango_vpn
```

`wg show` should list interface `wg0` with the listen port and the public key from step 5b. `nft list table inet mango_vpn` should print the table and its forward chain.

### 5d. Set the public key in the stack

On your admin machine, update `WgServerPublicKey` in `deploy/aws-managed/parameters.json` with the public key from step 5b. Then update the stack. `--use-previous-template` reuses the template already on the stack, and the parameters file supplies every parameter value:

```bash
aws cloudformation update-stack \
  --region $AWS_REGION \
  --stack-name $STACK \
  --use-previous-template \
  --parameters file://deploy/aws-managed/parameters.json \
  --capabilities CAPABILITY_IAM

aws cloudformation wait stack-update-complete --region $AWS_REGION --stack-name $STACK
```

Do not change any other parameter in this step.

## 6. Start the API and portal

Start the API first. Its container runs database migrations on start. Then seed the first admin, then start the portal.

```bash
CLUSTER=$(aws cloudformation describe-stacks --region $AWS_REGION --stack-name $STACK \
  --query "Stacks[0].Outputs[?OutputKey=='EcsClusterName'].OutputValue" --output text)
API_SVC=$(aws cloudformation describe-stacks --region $AWS_REGION --stack-name $STACK \
  --query "Stacks[0].Outputs[?OutputKey=='ApiServiceName'].OutputValue" --output text)
PORTAL_SVC=$(aws cloudformation describe-stacks --region $AWS_REGION --stack-name $STACK \
  --query "Stacks[0].Outputs[?OutputKey=='PortalServiceName'].OutputValue" --output text)

aws ecs update-service --region $AWS_REGION --cluster $CLUSTER --service $API_SVC --desired-count 1
aws ecs wait services-stable --region $AWS_REGION --cluster $CLUSTER --services $API_SVC
```

Check that the API is healthy through the ALB:

```bash
curl -s http://$ALB/health
```

Then start the portal:

```bash
aws ecs update-service --region $AWS_REGION --cluster $CLUSTER --service $PORTAL_SVC --desired-count 1
aws ecs wait services-stable --region $AWS_REGION --cluster $CLUSTER --services $PORTAL_SVC
```

If the API or portal tasks stop, see [Troubleshooting](#troubleshooting).

### Seed the first admin

The API image contains the compiled seeder at `Rain/admin/dist/seed.js`. It requires `SEED_ADMIN_USERNAME` and `SEED_ADMIN_PASSWORD` (at least 12 characters). It runs once and exits. Run it as a one-off Fargate task that uses the API task definition, with a command override:

```bash
read -rs -p "Admin password (12+ characters): " SEED_PASSWORD; echo
read -r -p "Admin username: " SEED_USERNAME

SUBNETS=$(for L in PrivateSubnetA PrivateSubnetB; do aws cloudformation describe-stack-resource --region $AWS_REGION \
  --stack-name $STACK --logical-resource-id $L --query StackResourceDetail.PhysicalResourceId --output text; done | paste -sd, -)
SG=$(aws cloudformation describe-stack-resource --region $AWS_REGION \
  --stack-name $STACK --logical-resource-id EcsApiSecurityGroup --query StackResourceDetail.PhysicalResourceId --output text)

umask 077
jq -n --arg u "$SEED_USERNAME" --arg p "$SEED_PASSWORD" '{
  containerOverrides: [{
    name: "api",
    command: ["node", "Rain/admin/dist/seed.js"],
    environment: [
      {name: "SEED_ADMIN_USERNAME", value: $u},
      {name: "SEED_ADMIN_PASSWORD", value: $p}
    ]
  }]
}' > /tmp/seed-overrides.json

aws ecs run-task --region $AWS_REGION --cluster $CLUSTER \
  --task-definition $STACK-api --launch-type FARGATE \
  --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SG],assignPublicIp=DISABLED}" \
  --overrides file:///tmp/seed-overrides.json

shred -u /tmp/seed-overrides.json
unset SEED_PASSWORD SEED_USERNAME
```

Check the seed task's exit code and logs in `/ecs/<stack>/api` before you rely on the account. If the API task is still starting, wait until `ApiService` is stable first, because the seeder needs the migrated schema.

## 7. Open the portal

- With `CertificateArn` empty, the ALB serves HTTP on port 80: `http://<AlbDnsName>`.
- With `CertificateArn` set, the ALB serves HTTPS on 443 and redirects port 80 to HTTPS.

Only the `AllowedWebCidr` address can reach the ALB. Sign in with the seeded admin, then complete TOTP enrollment in the portal.

Routing is path-based. `/api/*` and `/health` go to the API. Everything else goes to the portal.

## 8. Connect a VPN client

The Windows agent uses the gateway's Elastic IP on UDP `WgListenPort`. The API's `WG_SERVER_ENDPOINT` is set to `<WireGuardGatewayEip>:<WgListenPort>` by the template, and `WG_SERVER_PUBLIC_KEY` comes from `WgServerPublicKey`. Make sure `AllowedWireGuardCidr` covers the client's public IP.

Each user installs the agent from the portal:

1. Build the installer with `scripts/package-agent.sh --version 2.0.0 --out dist/agent-packages`, then copy `mango-agent-setup-2.0.0.exe` into `Rain/portal/public/downloads/` **before** you build the portal image (see [chapter 03, C2.4](../tutorial/03-track-c-cloud-deployment.md#c24-build-and-push-the-three-images)). The portal serves it at `https://<portal origin>/downloads/`.
2. As ADMIN, publish the version in **Agent Versions**: Platform `windows-x64`, the Download URL `https://<portal origin>/downloads/mango-agent-setup-2.0.0.exe`, and the SHA-256 from `SHA256SUMS.txt`.
3. On the PC, run the installer. On the **API URL** page, enter the portal's HTTPS origin.
4. Sign in, click **Pair Agent (One Click)**, approve the request on the agent's pairing page, and click **Connect VPN**. The pairing token is exchanged automatically.

The tray and the `MangoVpnAgent` service are described in [chapter 00, section 1.5](../tutorial/00-overview-and-setup.md#15-the-windows-agent-and-tray).

## Cost and operations notes

- The stack bills for the NAT gateway, the ALB, the gateway instance and its Elastic IP, RDS, ECS tasks, ECR storage, and Secrets Manager secrets. Check the current prices in the AWS Pricing Calculator for your Region.
- Set `EnableNatGateway` to `false` only if the private tasks do not need to pull images, because without the NAT gateway or VPC endpoints Fargate cannot reach ECR.
- The ECS log groups `/ecs/<stack>/api` and `/ecs/<stack>/portal` keep logs for 14 days.
- RDS keeps 7 days of automated backups. Deleting the stack takes a final snapshot.
- This template does not configure automatic secret rotation. Rotate the secrets yourself by writing new values with `put-secret-value`, then restart the affected service.

## Troubleshooting

- **Gateway daemon will not start with "Populate WireGuardKeySecret"**: `WireGuardKeySecret` still holds the placeholder. Complete step 5b.
- **API tasks exit or fail health checks**: check `/ecs/<stack>/api` for the error. Common causes are an empty `TotpEncryptionSecret` (it must be 64 hex characters), a malformed `DatabaseUrlSecret` (wrong password or unencoded characters), or missing image tags.
- **Fargate tasks cannot pull images**: confirm `EnableNatGateway` is `true`. The template creates no VPC endpoints.
- **Portal loads but API calls fail**: confirm `VITE_API_URL` was the ALB origin with no `/api`, and that the portal task has been restarted since the value changed.
- **VPN clients connect but cannot reach anything**: on the gateway, run `sudo docker exec mango-vpn-daemon wg show` and `sudo docker exec mango-vpn-daemon nft list table inet mango_vpn`. Confirm the instance has `SourceDestCheck` disabled (the template sets it) and that the `VpnReturnRoute` for `10.13.13.0/24` points at the gateway instance.
- **Daemon logs**: `sudo docker logs mango-vpn-daemon`.

## Security notes

- The template contains no secret values. Generated values stay in Secrets Manager, and the placeholders are filled from the Console or from a file that is deleted after use.
- The gateway enforces IMDSv2 and has encrypted storage. Secrets resolve into `/run`, which is tmpfs, and the env file is removed after the daemon starts.
- The gateway role may write only to `WireGuardKeySecret`. It can read the daemon shared secret and that key.
- The ALB accepts traffic only from `AllowedWebCidr`. The API and portal security groups accept traffic only from the ALB security group. The database accepts traffic only from the API security group.
- Keep `AllowedWireGuardCidr` as narrow as your client population allows.

## Cleanup and Stack Deletion

<a id="cleanup-and-stack-deletion"></a>

Delete the stack in this order:

1. Scale the services down so no tasks hold connections:

   ```bash
   aws ecs update-service --region $AWS_REGION --cluster $CLUSTER --service $API_SVC --desired-count 0
   aws ecs update-service --region $AWS_REGION --cluster $CLUSTER --service $PORTAL_SVC --desired-count 0
   ```

2. Delete the images in the three ECR repositories. This template does not set `EmptyOnDelete`, so CloudFormation cannot delete a repository that still contains images:

   ```bash
   for R in api portal vpn-daemon; do
     IDS=$(aws ecr list-images --region $AWS_REGION --repository-name $STACK-$R --query 'imageIds[*]' --output json)
     [ "$IDS" != "[]" ] && aws ecr batch-delete-image --region $AWS_REGION --repository-name $STACK-$R --image-ids "$IDS"
   done
   ```

3. Delete the stack:

   ```bash
   aws cloudformation delete-stack --region $AWS_REGION --stack-name $STACK
   aws cloudformation wait stack-delete-complete --region $AWS_REGION --stack-name $STACK
   ```

The RDS instance uses `DeletionPolicy: Snapshot`, so CloudFormation takes a final snapshot before it removes the database. Delete that snapshot separately if you do not need it. Secrets Manager secrets have a recovery window before permanent deletion. The log groups have a 14-day retention and are deleted with the stack.

## Related documents

- [`template.yaml`](../../../deploy/aws-managed/template.yaml): the source of truth for parameters, resources, outputs, and the gateway UserData.
- [`parameters.example.json`](../../../deploy/aws-managed/parameters.example.json): a starter parameter set.
- [`docs/en/tutorial/03-track-c-cloud-deployment.md`](../tutorial/03-track-c-cloud-deployment.md): the Track C tutorial, including this stack.
