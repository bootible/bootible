-- The chip and chip platform a model reports, counted beside its sighting row.
-- Makers reuse the platform's name as the device codename (a Retroid Pocket Nova
-- reports device "kalama"), and two editions of one model can carry different
-- chips, so the chip is what tells them apart. It is the same on every unit of
-- an edition and identifies nobody. Kept out of the main key, like screens, so a
-- firmware that renames its chip does not split one model across two rows.
CREATE TABLE "registry_sighting_chip" (
  "make" text NOT NULL,
  "model" text NOT NULL,
  "device" text NOT NULL,
  "soc" text NOT NULL,
  "platform" text NOT NULL,
  "count" integer NOT NULL DEFAULT 1,
  "first_seen" text NOT NULL,
  "last_seen" text NOT NULL,
  PRIMARY KEY ("make", "model", "device", "soc", "platform")
);
CREATE INDEX "registry_sighting_chip_first_seen_idx" ON "registry_sighting_chip" ("first_seen");
