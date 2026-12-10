/** Which box a screen is: its serial number, its own name, Android's id for it (from the box beat). */
import { describe, expect, it } from "vitest";

import { boxIdentity } from "./tvAdminData";

describe("which box a screen is", () => {
  it("is not known from a box that never told it (an older app)", () => {
    expect(boxIdentity(null)).toBeNull();
    expect(boxIdentity({ inter: true })).toBeNull();
  });

  it("gives the serial number and the box's own name", () => {
    expect(boxIdentity({ sn: "13502351307638", dn: "מסך שני", aid: "a1b2c3d4e5f60718" })).toEqual({
      serial: "13502351307638",
      name: "מסך שני",
      androidId: "a1b2c3d4e5f60718",
    });
  });

  it("does not count the model's own name as the box's name", () => {
    expect(boxIdentity({ aid: "a1b2c3d4e5f60718", dn: "4K Android TV Box" })).toEqual({
      serial: "",
      name: "",
      androidId: "a1b2c3d4e5f60718",
    });
  });
});
