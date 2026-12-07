# MANGO VPN

A self-hosted WireGuard VPN management system that lets authorized users authenticate with MFA and connect from Windows machines to a private network.

## Language

**Device**:
A physical or virtual Windows machine registered to a user with the Client Agent installed.
_Avoid_: Client, endpoint, machine, host

**VPN Peer**:
The WireGuard cryptographic identity (public key and assigned VPN IP address) bound one-to-one to a registered Device.
_Avoid_: Tunnel key, WG client, node

**VPN Session**:
A single logged connection lifecycle from the moment a Device connects to the VPN until it disconnects or expires.
_Avoid_: Connection, login session, lease

**VPN Policy**:
A named set of allowed private network CIDRs (and optional port or protocol rules) assigned to a role or user to control which internal resources they can reach over the VPN.
_Avoid_: ACL, firewall rule, network permission
