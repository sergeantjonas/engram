CREATE TABLE "jobs" (
	"name" text PRIMARY KEY,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"error" text,
	"tries" integer DEFAULT 1 NOT NULL
);
