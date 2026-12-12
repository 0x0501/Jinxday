CREATE TYPE "public"."calendar_day_kind" AS ENUM('holiday', 'workday');--> statement-breakpoint
CREATE TYPE "public"."holiday_mode" AS ENUM('off', 'default', 'banked');--> statement-breakpoint
ALTER TYPE "public"."day_source" ADD VALUE 'holiday';--> statement-breakpoint
CREATE TABLE "calendar_days" (
	"date" date PRIMARY KEY NOT NULL,
	"kind" "calendar_day_kind" NOT NULL,
	"name" text NOT NULL,
	"statutory_days" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ledger_adjustments" ADD COLUMN "effective_on" date DEFAULT current_date NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_adjustments" ADD COLUMN "holiday_start" date;--> statement-breakpoint
ALTER TABLE "policies" ADD COLUMN "holiday_mode" "holiday_mode" DEFAULT 'off' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_adjustments_holiday_uq" ON "ledger_adjustments" USING btree ("employee_id","holiday_start") WHERE holiday_start is not null;--> statement-breakpoint
UPDATE "ledger_adjustments" SET "effective_on" = ("created_at" AT TIME ZONE 'Asia/Shanghai')::date;