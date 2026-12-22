import { describe, expect, it } from "vitest";
import { isValidPhone } from "./phone";

describe("isValidPhone", () => {
  it.each([
    "0722123456",
    "0722 123 456",
    "0722.123.456",
    "+40722123456",
    "0040 722-123-456",
    "+44 7911 123456",
    "+373 69 123 456",
  ])("acceptă %s", (phone) => {
    expect(isValidPhone(phone)).toBe(true);
  });

  it.each([
    "",
    "1234",
    "072212345",
    "07221234567",
    "0212345678",
    "+4072212345",
    "722123456",
    "07abc12345",
    "++40722123456",
  ])("respinge „%s”", (phone) => {
    expect(isValidPhone(phone)).toBe(false);
  });
});
