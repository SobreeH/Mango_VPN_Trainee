# 04 · Testing Playbook

> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](../../th/tutorial/04-testing-playbook.md)
>
> 🏠 [Tutorial index](README.md) · [00 Overview](00-overview-and-setup.md) · [01 Local Development](01-track-a-local-dev.md) · [03 Cloud Deployment](03-track-c-cloud-deployment.md) · **04 Testing** · [05 Reference](05-troubleshooting-and-reference.md) · [06 Docker Smoke Test](06-appendix-local-docker-smoke-test.md)

Use this chapter after completing [local development](01-track-a-local-dev.md). The aim is to verify the MANGO identity flow, server-side role mapping, Headscale Nodes, Pre-Auth Keys, and ACL Policy. A portal status alone does not prove network reachability; test from an enrolled Tailscale client and against a destination covered by a working route and ACL rule.

## Mission 1: Sign in and complete TOTP

1. Open the Admin portal instance, normally `http://localhost:3000`.
2. Sign in as the Admin account created during seeding.
3. On first sign-in, enroll TOTP with an authenticator app. On later sign-ins, enter the current code.

**Expected:** The authenticated Admin experience loads. A non-Admin role must not see Admin governance controls.

## Mission 2: Create STAFF and CUSTOMER Users

From **Users**, create a test account for `STAFF` and another for `CUSTOMER`. Use unique usernames and private passwords meeting the application’s password requirements; do not reuse sample passwords from documentation. Sign out and confirm each account can complete its own TOTP enrollment or verification.

**Expected:** Each User is shown with the role selected by the Admin. Staff and Customer accounts do not receive Admin governance access.

## Mission 3: Review the active ACL Policy

Open **Policies** as Admin. Load or adapt the **Zero-Trust Role Baseline** template, then validate and save the policy. Verify that its `tagOwners` and access rules express the intended permissions for `tag:admin`, `tag:staff`, and `tag:customer`.

For a sample policy, grant Admin broad access, Staff only the required internal application ports, and Customer only the designated customer-facing service. Apply least privilege and adapt destinations to the resources in your own lab. A policy change is live tailnet state, so inspect the diff carefully before saving.

If the destination is on a private LAN rather than a tailnet Node, confirm a Subnet Router advertises the route, that an Admin has approved it, and that return routing exists. ACL rules do not create routes.

## Mission 4: Enroll a Tailscale Node for each role

Use a different test device or VM for each role where possible. The three-role test should not reuse one active client identity as though it represented three simultaneous Nodes.

For each role:

1. Sign in to the portal as the intended User and open **Connect with Tailscale**.
2. Generate a short-lived, single-use Pre-Auth Key. The API derives the Role Tag from the User’s server-side role; do not attempt to supply a tag from the client.
3. Install the official Tailscale client on that device and run the one-time `tailscale up` command shown by the portal. The command contains a secret key; keep it private and do not save it in shared shell history.
4. Confirm the client reports connected to the configured Headscale login server. Refresh **My Connected Nodes** and the Admin **Nodes** view.
5. In the Admin view, verify the Node’s User and Role Tag match the account used for enrollment.

**Expected role mapping:**

| MANGO User role | Required Role Tag |
|---|---|
| `ADMIN` | `tag:admin` |
| `STAFF` | `tag:staff` |
| `CUSTOMER` | `tag:customer` |

A Pre-Auth Key is for enrollment, not ongoing authentication. Expire unused keys from **Pre-Auth Keys** after the test.

## Mission 5: Verify allowed and denied access

From each enrolled Node, test only destinations configured in your ACL Policy. For a test environment with an Admin-only subnet, a Staff subnet, and a Customer service, the intended policy matrix may look like this:

| Node Role Tag | Admin-only destination | Staff destination | Customer destination |
|---|---:|---:|---:|
| `tag:admin` | Allow | Allow | Allow |
| `tag:staff` | Deny | Allow | Allow |
| `tag:customer` | Deny | Deny | Allow |

Use the destination’s actual address and permitted protocol/port. Record both successful and blocked probes. If a test times out, check route advertisement, route approval, host firewalls, return routes, and the active ACL Policy before concluding that role enforcement is wrong.

## Mission 6: Test governance and revocation

As Admin:

- **Nodes:** inspect owner, addresses, tags, online/last-seen status, and expire or delete only a disposable test Node.
- **Pre-Auth Keys:** verify the owning Headscale User, expiration, single-use/reusable setting, and tags. Expire a disposable unused key and confirm it can no longer enroll a Node.
- **Subnet Routers:** review advertised routes and explicitly approve only the routes required by the lab.
- **Policies:** make a narrowly scoped test change, save it, confirm the live policy reflects it, then restore the intended policy.
- **Audit Logs:** confirm governance actions are recorded.

Headscale is the source of truth for network state. If an action succeeds in MANGO but the Node/key/route/policy view does not reflect it, report the API error and inspect the live Headscale state rather than treating a UI notification as proof.

## Automated checks

From the repository root:

```bash
npm run build
npm test
```

`npm test` may require the local PostgreSQL service and migrated test database according to the workspace test setup. Follow any failing test’s setup instructions; do not substitute a mock success result for an unavailable dependency.

---

**Next:** [05 Troubleshooting & Reference](05-troubleshooting-and-reference.md) →
