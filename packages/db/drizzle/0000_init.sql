-- Idempotent on purpose: databases created before migrations existed already have these.
DO $$ BEGIN
	CREATE TYPE "public"."fire_event" AS ENUM('cold-start', 'stoke');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fire_starts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"event" "fire_event" DEFAULT 'stoke' NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "outdoor_hourly" (
	"hour" timestamp with time zone PRIMARY KEY NOT NULL,
	"temp_c" double precision NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "outdoor_readings" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"temp_c" double precision NOT NULL,
	"humidity_pct" double precision NOT NULL,
	"timestamp" timestamp with time zone NOT NULL,
	CONSTRAINT "outdoor_readings_timestamp_unique" UNIQUE("timestamp")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "readings" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"temp_c" double precision NOT NULL,
	"humidity_pct" double precision NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL
);
