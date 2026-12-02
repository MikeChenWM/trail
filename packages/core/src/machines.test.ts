import { describe, expect, it } from "vitest";
import { isTimeZone, machineName, meInput, sameMachine } from "./index";

describe("machineName", () => {
  it("drops what the network adds to a Mac's name", () => {
    expect(machineName("Sams-MacBook-Pro.local")).toBe("Sams-MacBook-Pro");
    expect(machineName("Sams-MacBook-Pro.lan")).toBe("Sams-MacBook-Pro");
    expect(machineName("build-box.home.arpa")).toBe("build-box");
    expect(machineName("build-box")).toBe("build-box");
  });
});

describe("sameMachine", () => {
  it("is one machine however it spelled its name", () => {
    expect(sameMachine("Sams-MacBook-Pro.local", "sams-macbook-pro")).toBe(true);
    expect(sameMachine("box", "BOX.local")).toBe(true);
  });
  it("tells two machines apart", () => expect(sameMachine("Sams-MacBook-Pro.local", "grok-vm-1")).toBe(false));
  it("takes none only for none", () => {
    expect(sameMachine(null, null)).toBe(true);
    expect(sameMachine(null, "box")).toBe(false);
  });
});

describe("a person's time zone", () => {
  it("is an IANA name this runtime knows", () => {
    expect(isTimeZone("Asia/Shanghai")).toBe(true);
    expect(isTimeZone("UTC")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(isTimeZone("../../etc")).toBe(false);
  });
  it("is something a person's settings change", () => {
    expect(meInput.safeParse({ time_zone: "Europe/Berlin" }).success).toBe(true);
    expect(meInput.safeParse({ time_zone: "Nowhere/Land" }).success).toBe(false);
  });
});
