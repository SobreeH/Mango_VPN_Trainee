# MANGO VPN

Zero-Trust Role-Based Remote Access & Policy Management System built on Headscale and official Tailscale clients.

## Language

**Headscale Control Plane**:
The self-hosted coordination service that manages WireGuard mesh membership, key distribution, subnet routing, and network access policies for all connected Tailscale clients.
_Avoid_: VPN gateway, enforcement daemon, tunnel server

**Node**:
An enrolled device running an official Tailscale client that belongs to a user in the Headscale Control Plane and participates in the tailnet.
_Avoid_: Peer, VPN client, tunnel endpoint

**Pre-Auth Key**:
A short-lived, single-use or reusable enrollment credential issued by the Headscale Control Plane with assigned Role Tags so a Node can join the tailnet without manual approval.
_Avoid_: Connect ticket, session token, VPN OTP

**ACL Policy**:
The declarative access-control ruleset governing which Role Tags and Nodes may communicate with each other and with advertised internal networks.
_Avoid_: Firewall script, nftables rule, vendor policy

**Role Tag**:
An immutable role label (`tag:admin`, `tag:staff`, `tag:customer`) attached to a Pre-Auth Key and inherited by a Node to determine its network permissions under the ACL Policy.
_Avoid_: Group claim, peer role, security group

**User Directory Adapter**:
The boundary through which MANGO VPN verifies user credentials and resolves account identity against either a local simulated directory or an external company login database.
_Avoid_: Auth plugin, identity provider, user sync script

**Subnet Router**:
A designated Node that advertises internal corporate IP ranges into the tailnet so authorized Nodes can reach private resources without installing Tailscale on every internal host.
_Avoid_: VPN gateway, NAT box, route bridge

**Admin (`ADMIN`)**:
A role that governs MANGO VPN: it provisions Users, manages Nodes, Pre-Auth Keys, Subnet Routers, and ACL Policies, and reviews Audit Logs and Analytics.
_Avoid_: Superuser, root

**Staff (`STAFF`)**:
A role for internal personnel who connect their Nodes to the tailnet and reach the networks permitted for `tag:staff` by the ACL Policy. It has no governance access.
_Avoid_: Employee, operator

**Customer (`CUSTOMER`)**:
A role for an external end user who connects their Nodes to the tailnet and reaches only the networks permitted for `tag:customer` by the ACL Policy. Admins provision Customer accounts.
_Avoid_: Client
