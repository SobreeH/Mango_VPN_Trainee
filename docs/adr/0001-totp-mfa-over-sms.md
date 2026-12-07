# Use Standard TOTP Authenticator Instead of SMS OTP for MFA

The initial requirements diagram describes sending a 6-digit OTP to a user's mobile phone. We decided to implement standard RFC 6238 TOTP (compatible with Microsoft Authenticator, Google Authenticator, and any standard authenticator app) instead of SMS OTP because the company already uses Microsoft Authenticator, and TOTP avoids third-party SMS gateway costs, delivery latency, and carrier reliability issues.
