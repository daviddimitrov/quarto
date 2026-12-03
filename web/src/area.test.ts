import { describe, expect, it } from "vitest";

import { areaHash, DEFAULT_AREA, parseArea } from "./area";

describe("area", () => {
  it("reads the area from the hash", () => {
    expect(parseArea("#/todo")).toBe("todo");
    expect(parseArea("#/finanzen/abschluss")).toBe("finanzen");
    expect(parseArea("#todo")).toBe("todo");
    expect(parseArea("#/einkauf/haushalt")).toBe("einkauf");
  });

  it("falls back to the default area", () => {
    expect(parseArea("")).toBe(DEFAULT_AREA);
    expect(parseArea("#/garten")).toBe(DEFAULT_AREA);
  });

  it("builds the hash", () => {
    expect(areaHash("todo")).toBe("#/todo");
    expect(parseArea(areaHash("finanzen"))).toBe("finanzen");
  });
});
