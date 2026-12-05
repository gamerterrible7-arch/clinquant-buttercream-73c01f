CREATE TABLE "reviews" (
	"id" serial PRIMARY KEY,
	"media_item_id" integer NOT NULL,
	"author_name" text NOT NULL,
	"rating" integer NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "reviews_rating_range" CHECK ("rating" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE TABLE "wallet_transactions" (
	"id" serial PRIMARY KEY,
	"from_wallet_id" integer,
	"to_wallet_id" integer NOT NULL,
	"amount" bigint NOT NULL,
	"kind" text NOT NULL,
	"memo" text DEFAULT '' NOT NULL,
	"initiated_by" text NOT NULL,
	"payroll_period" text UNIQUE,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "wallet_tx_amount_positive" CHECK ("amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "wallets" (
	"id" serial PRIMARY KEY,
	"wallet_number" text NOT NULL UNIQUE,
	"owner_key" text NOT NULL,
	"owner_name" text NOT NULL,
	"vault_type" text DEFAULT 'personal' NOT NULL,
	"balance" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "wallets_balance_non_negative" CHECK ("balance" >= 0)
);
--> statement-breakpoint
CREATE INDEX "reviews_media_item_idx" ON "reviews" ("media_item_id");--> statement-breakpoint
CREATE INDEX "wallet_tx_from_idx" ON "wallet_transactions" ("from_wallet_id");--> statement-breakpoint
CREATE INDEX "wallet_tx_to_idx" ON "wallet_transactions" ("to_wallet_id");--> statement-breakpoint
CREATE UNIQUE INDEX "wallets_owner_vault_unique" ON "wallets" ("owner_key","vault_type");--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_media_item_id_media_items_id_fkey" FOREIGN KEY ("media_item_id") REFERENCES "media_items"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_from_wallet_id_wallets_id_fkey" FOREIGN KEY ("from_wallet_id") REFERENCES "wallets"("id");--> statement-breakpoint
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_to_wallet_id_wallets_id_fkey" FOREIGN KEY ("to_wallet_id") REFERENCES "wallets"("id");