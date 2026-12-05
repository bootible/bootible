import { describe, expect, it } from "vitest";
import { apiBase } from "./api-base";

describe("apiBase", () => {
  it("sends the live site to the live API", () => {
    expect(apiBase("bootible.dev")).toBe("https://api.bootible.dev");
  });

  it("sends a Pages preview to the staging API", () => {
    expect(apiBase("docs-v2.bootible-a2h.pages.dev")).toBe("https://api.staging.bootible.dev");
  });

  it("sends a local copy to the staging API", () => {
    expect(apiBase("localhost")).toBe("https://api.staging.bootible.dev");
  });
});
