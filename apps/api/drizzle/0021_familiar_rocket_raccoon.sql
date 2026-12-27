CREATE TYPE "public"."play_outage_reason" AS ENUM('tautulli-down', 'plex-lost', 'engram-away', 'stop-lost');--> statement-breakpoint
CREATE TABLE "play_outage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reason" "play_outage_reason" NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"walked_at" timestamp with time zone,
	"notice_key" text,
	CONSTRAINT "play_outage_started" UNIQUE("reason","started_at"),
	CONSTRAINT "play_outage_ends_after_start" CHECK ("play_outage"."ended_at" is null or "play_outage"."ended_at" >= "play_outage"."started_at"),
	CONSTRAINT "play_outage_walked_after_end" CHECK ("play_outage"."walked_at" is null or "play_outage"."ended_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "play_watch" (
	"id" integer PRIMARY KEY NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "play_watch_one_row" CHECK ("play_watch"."id" = 1)
);
