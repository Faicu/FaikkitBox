import { describe, it, expect } from "vitest";
import { H3Event, unsealSession } from "h3";

// Plasă pentru delogări: cookie-ul de mai jos a fost sigilat de h3 2.0.1-rc.20,
// cel cu care TanStack Start emitea login-ul până la 22 dec 2026. Dacă testul
// pică după o actualizare a h3, toți cei deja logați ar fi scoși din cont.
const config = { password: "p".repeat(40), name: "sm-admin", maxAge: 60 * 60 * 24 * 36500 };
const OLD_COOKIE =
  "Fe26.2**4b5c957fb0928ec19d32116a37402a30ef7f9396bff770ab413ad4fb927ee155*aIWRwvWZ2Se3f4B7VeJVlA*fNzI0xhX088WKWMklniXKzeb9acP11AetWU76BIAKiL4frRjwOb5uKsjdG2G2wJ4SAiCixjcMMq-OVzE3WwgZniCruIIW7EbZx_2i2eTGroduGRYpUMTjAJIh8rKSSt9w1VQO369sUnQvgd3-2ywG0yw_7uzgFiYo1OB-Pq23RI*4951549402733*50c81f27379735fdf92ee20dcf2c096e96743ccc3df06f4d0c54a0a74059575c*SmN-8KU7J66NznKJdhU0rXVMK-EdUW9J3e4TmRLL0oM";

describe("cookie-ul de sesiune emis de versiunea veche", () => {
  it("se citește cu h3-ul actual", async () => {
    const event = new H3Event(new Request("http://localhost/"));
    const read = await unsealSession(event, config, OLD_COOKIE);
    expect(read.data).toEqual({
      userId: 1,
      username: "test",
      role: "admin",
      admin: true,
      sessionVersion: 2,
    });
  });
});
