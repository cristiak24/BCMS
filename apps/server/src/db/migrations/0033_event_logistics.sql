-- Deplasări (Val 6): transport to an event and help at home matches.
-- New tables only: no change to existing data, safe to re-run.
CREATE TABLE IF NOT EXISTS "event_logistics" (
	"event_id" integer PRIMARY KEY NOT NULL,
	"transport_open" boolean DEFAULT false NOT NULL,
	"opened_by" integer,
	"opened_at" timestamp,
	"last_reminded_at" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "event_logistics_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE cascade,
	CONSTRAINT "event_logistics_opened_by_users_id_fk" FOREIGN KEY ("opened_by") REFERENCES "users"("id") ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "event_rides" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer NOT NULL,
	"club_id" integer NOT NULL,
	"driver_user_id" integer NOT NULL,
	"label" varchar(80) NOT NULL,
	"seats" integer NOT NULL,
	"departure_place" varchar(120) NOT NULL,
	"departure_at" timestamp,
	"note" varchar(200),
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "event_rides_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE cascade,
	CONSTRAINT "event_rides_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "clubs"("id") ON DELETE cascade,
	CONSTRAINT "event_rides_driver_user_id_users_id_fk" FOREIGN KEY ("driver_user_id") REFERENCES "users"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_rides_event_idx" ON "event_rides" ("event_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_rides_driver_idx" ON "event_rides" ("driver_user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "event_transport" (
	"event_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"ride_id" integer,
	"set_by" integer,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "event_transport_pk" PRIMARY KEY ("event_id","player_id"),
	CONSTRAINT "event_transport_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE cascade,
	CONSTRAINT "event_transport_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE cascade,
	CONSTRAINT "event_transport_ride_id_event_rides_id_fk" FOREIGN KEY ("ride_id") REFERENCES "event_rides"("id") ON DELETE cascade,
	CONSTRAINT "event_transport_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "users"("id") ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_transport_ride_idx" ON "event_transport" ("ride_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "event_tasks" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer NOT NULL,
	"club_id" integer NOT NULL,
	"title" varchar(80) NOT NULL,
	"slots" integer NOT NULL,
	"created_by" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "event_tasks_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE cascade,
	CONSTRAINT "event_tasks_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "clubs"("id") ON DELETE cascade,
	CONSTRAINT "event_tasks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_tasks_event_idx" ON "event_tasks" ("event_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "event_task_signups" (
	"task_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "event_task_signups_pk" PRIMARY KEY ("task_id","user_id"),
	CONSTRAINT "event_task_signups_task_id_event_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "event_tasks"("id") ON DELETE cascade,
	CONSTRAINT "event_task_signups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_task_signups_user_idx" ON "event_task_signups" ("user_id");
