-- Announcements (Val 5): a message from the club or a coach to the whole club
-- or to chosen teams, with read receipts and „Am citit”. New tables and two
-- nullable/defaulted columns only: no change to existing data, safe to re-run.
CREATE TABLE IF NOT EXISTS "announcements" (
	"id" serial PRIMARY KEY NOT NULL,
	"club_id" integer NOT NULL,
	"author_user_id" integer,
	"signed_as" varchar(10) NOT NULL,
	"scope" varchar(10) NOT NULL,
	"audience" varchar(10) NOT NULL,
	"title" varchar(120) NOT NULL,
	"body" text NOT NULL,
	"requires_ack" boolean DEFAULT false NOT NULL,
	"pinned_until" timestamp,
	"document_id" integer,
	"send_at" timestamp NOT NULL,
	"sent_at" timestamp,
	"last_reminded_at" timestamp,
	"edited_at" timestamp,
	"deleted_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "announcements_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "clubs"("id") ON DELETE cascade,
	CONSTRAINT "announcements_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "users"("id") ON DELETE set null,
	CONSTRAINT "announcements_document_id_club_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "club_documents"("id") ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "announcements_club_send_idx" ON "announcements" ("club_id","send_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "announcements_author_idx" ON "announcements" ("author_user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "announcement_teams" (
	"announcement_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	CONSTRAINT "announcement_teams_pk" PRIMARY KEY ("announcement_id","team_id"),
	CONSTRAINT "announcement_teams_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "announcements"("id") ON DELETE cascade,
	CONSTRAINT "announcement_teams_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "announcement_teams_team_idx" ON "announcement_teams" ("team_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "announcement_reads" (
	"announcement_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"read_at" timestamp DEFAULT now() NOT NULL,
	"acked_at" timestamp,
	CONSTRAINT "announcement_reads_pk" PRIMARY KEY ("announcement_id","user_id"),
	CONSTRAINT "announcement_reads_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "announcements"("id") ON DELETE cascade,
	CONSTRAINT "announcement_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "announcement_reads_user_idx" ON "announcement_reads" ("user_id");
--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "announcement_id" integer;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "notifications" ADD CONSTRAINT "notifications_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "announcements"("id") ON DELETE cascade;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notifications_announcement_idx" ON "notifications" ("announcement_id");
--> statement-breakpoint
ALTER TABLE "push_preferences" ADD COLUMN IF NOT EXISTS "announcement" boolean DEFAULT true NOT NULL;
