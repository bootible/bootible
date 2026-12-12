-- Saved passwords on their way from a phone to a handheld. The phone locks them
-- for a one-time key only the handheld holds, so the server cannot open the
-- bundle it keeps here. A row is made when a phone allows a request, filled when
-- that phone sends a bundle, and deleted when the handheld takes it, when the
-- phone says there is nothing to send, or when it runs out.
CREATE TABLE "link_secret" (
  "request_id" text PRIMARY KEY NOT NULL,
  "account_id" text NOT NULL,
  "secret_hash" text NOT NULL,
  "bundle" text,
  "expires_at" integer NOT NULL
);
