# Local Mock Identity Provider Behind an SSO-Ready Auth Boundary

The long-term goal is to integrate with company SSO (e.g., Microsoft Entra ID), but the company's SSO structure and credentials are not yet available. We decided to implement a local user database and mock Identity Provider API behind an OIDC-compatible authentication boundary so development and GNS3 testing can proceed immediately, while allowing real company SSO to be plugged in later without rewriting the Portal or VPN Management API.
