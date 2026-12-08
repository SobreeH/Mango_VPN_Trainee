CREATE TABLE IF NOT EXISTS "vpn_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"user_email" text NOT NULL,
	"device_id" text NOT NULL,
	"device_name" text NOT NULL,
	"vpn_ip" inet NOT NULL,
	"connected_at" timestamp with time zone NOT NULL,
	"disconnected_at" timestamp with time zone,
	"status" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vpn_sessions_device_status_idx" ON "vpn_sessions" USING btree ("device_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vpn_sessions_user_connected_idx" ON "vpn_sessions" USING btree ("user_id","connected_at");
