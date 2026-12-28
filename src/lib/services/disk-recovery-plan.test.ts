import { describe, expect, it } from "vitest";
import { diskStep } from "./disk-recovery-plan";

const SSD = { mount: "/media/ssd2tb", label: "M.2 2TB", kind: "missing" } as const;

describe("diskStep", () => {
  it("SSD nedetectat: doar repornire, fără montare", () => {
    expect(diskStep(SSD, false).actions).toEqual(["reboot"]);
  });
  it("nicio comandă copiată nu amestecă oprirea, repornirea și e2fsck", () => {
    for (const kind of ["missing", "gone", "readonly", "smart", "plex"] as const)
      for (const present of [true, false])
        for (const { command } of diskStep({ ...SSD, kind }, present).commands ?? []) {
          expect(command).not.toContain("\n");
          if (command.includes("e2fsck")) expect(command).toMatch(/^sudo e2fsck -f \S+$/);
          if (command.includes("shutdown")) expect(command).not.toContain("reboot");
        }
  });
});
