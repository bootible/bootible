-- A handheld asks to read an account's saved profiles; a phone that is signed in
-- approves it. The handheld holds only the request's secret (kept here as a hash)
-- and, once approved, a token that reads profiles for an hour (also kept as a hash),
-- so a copy of this table cannot be used to read anyone's profiles.
CREATE TABLE "link_request" (
  "id" text PRIMARY KEY NOT NULL,
  "code" text NOT NULL,
  "secret_hash" text NOT NULL,
  "status" text NOT NULL,
  "account_id" text,
  "expires_at" integer NOT NULL
);
CREATE TABLE "link_token" (
  "token_hash" text PRIMARY KEY NOT NULL,
  "account_id" text NOT NULL,
  "expires_at" integer NOT NULL
);
