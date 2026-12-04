-- MANGO VPN v2 (Phase 2): Drop retired v1 custom-agent / multi-provider VPN tables and enums.
-- Headscale is now the single source of truth for nodes, pre-auth keys, routes, and ACL policies.

DROP TABLE IF EXISTS "connect_tickets" CASCADE;
DROP TABLE IF EXISTS "vpn_sessions" CASCADE;
DROP TABLE IF EXISTS "vpn_peers" CASCADE;
DROP TABLE IF EXISTS "devices" CASCADE;
DROP TABLE IF EXISTS "vpn_policies" CASCADE;
DROP TABLE IF EXISTS "vpn_gateways" CASCADE;
DROP TABLE IF EXISTS "agent_versions" CASCADE;

DROP TYPE IF EXISTS "DeviceStatus";
DROP TYPE IF EXISTS "SessionStatus";
DROP TYPE IF EXISTS "PolicyAction";
DROP TYPE IF EXISTS "PolicyProtocol";
DROP TYPE IF EXISTS "VpnProviderType";
DROP TYPE IF EXISTS "GatewayIpamMode";
