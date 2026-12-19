-- Files a person keeps in their account (an APK they bought, say). The bytes are
-- encrypted on their computer and kept in the FILES bucket, one object per chunk,
-- under the chunk's own SHA-256. The key never reaches the server.

-- One stored file. The same file from two accounts is one row here: `ref` is a
-- hash over its size and its chunks, and `chunks_json` lists each chunk's hash.
CREATE TABLE "file_blob" (
  "ref" text PRIMARY KEY NOT NULL,
  "size" integer NOT NULL,
  "chunks_json" text NOT NULL,
  "created_at" integer NOT NULL
);

-- An account's link to a stored file. `info_enc` is the file's key and name,
-- encrypted with the account's own key (as `profile.secrets_enc` is).
CREATE TABLE "account_file" (
  "account_id" text NOT NULL,
  "id" text NOT NULL,
  "ref" text NOT NULL,
  "size" integer NOT NULL,
  "info_enc" text NOT NULL,
  "updated_at" integer NOT NULL,
  PRIMARY KEY ("account_id", "id")
);

CREATE INDEX "account_file_ref" ON "account_file" ("ref");
