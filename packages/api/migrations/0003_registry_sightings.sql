-- Device registry sightings: what Android devices report about themselves, by model.
-- Nothing here identifies a unit or a sender. Dates are to the day.
CREATE TABLE "registry_sighting" (
  "make" text NOT NULL,
  "model" text NOT NULL,
  "device" text NOT NULL,
  "count" integer NOT NULL DEFAULT 1,
  "first_seen" text NOT NULL,
  "last_seen" text NOT NULL,
  PRIMARY KEY ("make", "model", "device")
);
CREATE INDEX "registry_sighting_first_seen_idx" ON "registry_sighting" ("first_seen");

CREATE TABLE "registry_sighting_screens" (
  "make" text NOT NULL,
  "model" text NOT NULL,
  "device" text NOT NULL,
  "screens" text NOT NULL,
  "count" integer NOT NULL DEFAULT 1,
  "first_seen" text NOT NULL,
  "last_seen" text NOT NULL,
  PRIMARY KEY ("make", "model", "device", "screens")
);
CREATE INDEX "registry_sighting_screens_first_seen_idx" ON "registry_sighting_screens" ("first_seen");
