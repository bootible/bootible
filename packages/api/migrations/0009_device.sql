-- The bootible app on a handheld signs in the way the setup page does: it starts
-- a request, a signed-in phone allows it. A request now records what is asking,
-- so the phone's page can name it.
ALTER TABLE "link_request" ADD COLUMN "client" text;
ALTER TABLE "link_request" ADD COLUMN "device" text;
-- What the app is given in place of the setup page's one-hour token: a sign-in
-- that lasts 30 days from its last use and is listed, and can be ended, in the
-- account space. Only the token's hash is kept, so a copy of this table cannot
-- be used to read anything. "id" is what the account space knows the row by.
CREATE TABLE "device_token" (
  "id" text PRIMARY KEY NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "account_id" text NOT NULL,
  "client" text NOT NULL,
  "device" text NOT NULL,
  "created_at" integer NOT NULL,
  "last_used_at" integer NOT NULL,
  "expires_at" integer NOT NULL
);
CREATE INDEX "device_token_account" ON "device_token" ("account_id");
