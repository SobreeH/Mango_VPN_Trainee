> 🌐 **Language / ภาษา**: **English (`docs/en/tutorial/README.md`)** | [🇹🇭 ภาษาไทย (`docs/th/tutorial/README.md`)](../../th/tutorial/README.md)

# MANGO VPN v2: First-Time Tutorial (Index)

Welcome! This handbook takes you from a fresh clone to a working MANGO VPN v2 setup on **Windows (PowerShell)** or **Linux (Bash)**. It is split into short chapters so you can read only the part you need. Start with chapter 00, then follow the track you chose.

> **Safety note:** This is a local development and demo setup, not a production deployment. Keep your `.env` file private, and do not reuse its generated secrets anywhere else.

## Which Track Should I Choose?

| Track | Choose this if… | What it proves | What you need |
|---|---|---|---|
| **Track A: Docker-free local dev** ([chapter 01](01-track-a-local-dev.md)) | You are learning the portal and Admin CRUD, or do not want to configure a real tunnel yet. | Sign-in with TOTP, the API, Admin CRUD, gateway peer and policy requests, and the simulated agent UI. The mock daemon and mock agent do **not** activate a real WireGuard tunnel or `nftables` enforcement. | Node.js, Git, and an authenticator app. **No Docker required.** Works on Windows and Linux. |
| **Track B1: GNS3 Single-EC2 lab** ([chapter 02, Part B1](02-track-b-gns3-mock-cloud.md#part-b1-single-ec2-lab-mango-vpn-trackb1-singleec2)) | You want the real Go agent, gateway, and WireGuard tunnel behind one cloud Linux server running Docker Compose. | Real ticket flow, agent key generation, real tunnel activation, and gateway peer and policy programming. The lab is project `Mango-VPN-TrackB1-SingleEC2` (15 nodes). | GNS3 v3.1+ on Linux with QEMU/KVM, Docker, Go 1.26+ (to build the Windows installer), `wireguard-tools`, a MikroTik CHR template, the Ubuntu 24.04 cloud image, and Windows 10/11 QEMU templates. Run Part B0 first. |
| **Track B2: GNS3 AWS Split-VPC lab** ([chapter 02, Part B2](02-track-b-gns3-mock-cloud.md#part-b2-aws-split-vpc-lab-mango-vpn-trackb2-aws-vpc)) | You want the same tunnel behind an AWS-style VPC with an ALB, a WireGuard gateway instance, ECS-style services, and an RDS-style database. | The same flow as B1, on the VPC layout (`aws-igw`, `aws-alb`, `ecs-api`, `ecs-portal`, `rds-postgres`). The lab is project `Mango-VPN-TrackB2-AWS-VPC` (22 nodes). | The same host prerequisites as B1. Run Part B0 first. Each lab has its own Windows VMs and database, so onboard its desktops separately. |
| **Track C1: Single cloud VM** ([chapter 03](03-track-c-cloud-deployment.md)) | You want the whole Docker stack running on one Linux server you control. | The API, portal, PostgreSQL, and gateway containers on a cloud VM, using the staged `deploy/cloud-vm/` files. | A Linux cloud VM, Docker with Compose v2, and a domain name or `<IP>.sslip.io` for HTTPS (plus SSH port-forward fallback). |
| **Track C2: Managed AWS stack** ([chapter 03](03-track-c-cloud-deployment.md)) | You want a managed AWS deployment built from CloudFormation. | The managed stack from `deploy/aws-managed/template.yaml`: ECS services, RDS PostgreSQL, a gateway EC2 instance, and secrets in Secrets Manager. | An AWS account with permission to create the stack, AWS CLI v2, Docker with `buildx`, and optionally an ACM certificate ARN for HTTPS (leave it empty for HTTP-only dev). |

Track A is the right first step for nearly everyone. Tracks B and C need more setup and cost more to run.

## Chapter Directory

| # | Chapter | Contents |
|---|---|---|
| 00 | [Overview & Setup](00-overview-and-setup.md) | The big picture, the v2 connection lifecycle, readiness checks, and `.env` setup. |
| 01 | [Track A: Local Dev (Docker-free)](01-track-a-local-dev.md) | Embedded PostgreSQL, the admin seed, and the five-terminal startup. |
| 02 | [Track B: GNS3 Mock Cloud Labs (B1 & B2)](02-track-b-gns3-mock-cloud.md) | Part B0 host setup, then two separate GNS3 labs: B1 Single-EC2 and B2 AWS Split-VPC. Each has its own routers, Windows desktops, and database. Only one runs at a time. |
| 03 | [Track C: Cloud Deployment](03-track-c-cloud-deployment.md) | Single cloud VM (C1) and the managed AWS stack (C2). |
| 04 | [Testing Playbook](04-testing-playbook.md) | Missions 1 to 4 in the portal, gateway inspection, and the automated suite. |
| 05 | [Troubleshooting & Reference](05-troubleshooting-and-reference.md) | Symptom tables, the environment variable reference, and clean shutdown for every track. |
| 06 | [Appendix: Local Docker Smoke Test](06-appendix-local-docker-smoke-test.md) | The Docker stack, optional test targets, and the localhost role harness. |

If you are new, read in this order: **00, then 01, then 04**. Use **05** whenever something does not match the expected result.
