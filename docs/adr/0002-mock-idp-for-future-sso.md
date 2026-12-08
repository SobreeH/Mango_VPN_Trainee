# Local Mock Identity Provider Behind an SSO-Ready Auth Boundary

- **Status**: Superseded by [ADR-0003](./0003-open-source-vpn-foundation.md)

The long-term goal is to integrate with company SSO (e.g., Microsoft Entra ID), but the company's SSO structure and credentials are not yet available. Originally we planned to build a custom local user database and Mock Identity Provider API behind an OIDC-compatible authentication boundary.

In [ADR-0003](./0003-open-source-vpn-foundation.md), we adopted **NetBird Self-Hosted**, which includes an embedded **Dex OIDC Identity Provider** with built-in local accounts, RFC 6238 TOTP MFA, and native external OIDC SSO cutover (`localAuthDisabled: true`). The OIDC-ready boundary principle remains intact, but we no longer build or maintain a custom Mock IdP service.
