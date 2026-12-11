CREATE TYPE "public"."approval_kind" AS ENUM('rest', 'swap', 'free_day');--> statement-breakpoint
CREATE TYPE "public"."approval_status" AS ENUM('pending', 'approved', 'rejected', 'canceled', 'expired', 'failed');--> statement-breakpoint
CREATE TABLE "approval_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "approval_kind" NOT NULL,
	"status" "approval_status" DEFAULT 'pending' NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"policy_id" uuid,
	"swap_id" uuid,
	"reason" text,
	"approval_code" text NOT NULL,
	"instance_code" text,
	"failure_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "approval_requests_instanceCode_unique" UNIQUE("instance_code")
);
--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_swap_id_swap_requests_id_fk" FOREIGN KEY ("swap_id") REFERENCES "public"."swap_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_requests_status_idx" ON "approval_requests" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "approval_requests_rest_pending_uq" ON "approval_requests" USING btree ("employee_id","date") WHERE kind = 'rest' and status = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "approval_requests_free_day_pending_uq" ON "approval_requests" USING btree ("policy_id","date") WHERE kind = 'free_day' and status = 'pending';