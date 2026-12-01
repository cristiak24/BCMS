-- Fișa de evoluție: club criteria, per-period player evaluations and goals.
-- New tables only: no change to existing data, safe to re-run.
CREATE TABLE IF NOT EXISTS "evaluation_criteria" (
	"id" serial PRIMARY KEY NOT NULL,
	"club_id" integer NOT NULL,
	"label" varchar(60) NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "evaluation_criteria_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "clubs"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "evaluation_criteria_club_idx" ON "evaluation_criteria" ("club_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "player_evaluations" (
	"id" serial PRIMARY KEY NOT NULL,
	"club_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"team_id" integer NOT NULL,
	"coach_user_id" integer,
	"period" varchar(40) NOT NULL,
	"scores" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"status" varchar(12) DEFAULT 'draft' NOT NULL,
	"published_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "player_evaluations_player_team_period_unique" UNIQUE ("player_id","team_id","period"),
	CONSTRAINT "player_evaluations_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "clubs"("id") ON DELETE cascade,
	CONSTRAINT "player_evaluations_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE cascade,
	CONSTRAINT "player_evaluations_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE cascade,
	CONSTRAINT "player_evaluations_coach_user_id_users_id_fk" FOREIGN KEY ("coach_user_id") REFERENCES "users"("id") ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "player_evaluations_team_period_idx" ON "player_evaluations" ("team_id","period");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "player_goals" (
	"id" serial PRIMARY KEY NOT NULL,
	"club_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"title" varchar(140) NOT NULL,
	"due_date" date,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"achieved_at" timestamp,
	"created_by" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "player_goals_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "clubs"("id") ON DELETE cascade,
	CONSTRAINT "player_goals_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE cascade,
	CONSTRAINT "player_goals_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "player_goals_player_idx" ON "player_goals" ("player_id");
