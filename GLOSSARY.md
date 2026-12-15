# MANGO VPN

A self-hosted WireGuard VPN management system that lets authorized users authenticate with MFA and connect from Windows machines to a private network.

## Language

**Device**:
A physical or virtual Windows machine registered to a user with the VPN Client installed.
_Avoid_: Client, endpoint, machine, host, Client Agent

**VPN Client**:
The company-branded Windows desktop tray application and background WireGuard tunnel service installed on a Device to authenticate and connect to the VPN.
_Avoid_: Peer client, Client Agent, NetBird client, WG client

**VPN Peer**:
The WireGuard cryptographic identity (public key and assigned VPN IP address) bound one-to-one to a registered Device.
_Avoid_: Tunnel key, WG client, node

**Routing Peer**:
A headless Linux infrastructure node enrolled via setup key that forwards traffic between the VPN overlay and private internal subnets; not bound to a human user or logged as a Device.
_Avoid_: Gateway, subnet router, bastion, exit node

**VPN Session**:
A single logged connection lifecycle from the moment a Device connects to the VPN until it disconnects or expires.
_Avoid_: Connection, login session, lease

**VPN Policy**:
A named set of allowed private network CIDRs (and optional port or protocol rules) assigned to a role or user to control which internal resources they can reach over the VPN.
_Avoid_: ACL, firewall rule, network permission

**Posture Check**:
A security condition evaluated against a Device (such as minimum installed VPN Client version) that must pass before VPN Policy traffic is allowed.
_Avoid_: Agent version check, client agent policy, device health check

**Audit Event**:
An immutable record of an authentication, MFA, Device, or VPN Policy action performed by a user or administrator, distinct from a VPN Session connection lifecycle.
_Avoid_: Activity log, system log, session log

**Companion Portal**:
The company-branded end-user web application for onboarding, checking VPN connection status and assigned VPN IP, downloading the Windows VPN Client, and viewing VPN Session history.
_Avoid_: Main portal, user dashboard, frontend

**Admin Dashboard**:
The internal IT Admin web interface for managing users, roles, Devices, VPN Policies, audit logs, and minimum VPN Client versions.
_Avoid_: Admin portal, NetBird UI, backend dashboard
