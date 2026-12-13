/**
 * Choosing a synagogue from the remote.
 *
 * The board is one system serving several synagogues, and which one a screen
 * shows was decided once, by an administrator at a computer. This is the
 * gabbai's way to change it with the remote in his hand, so what is held
 * down here is the part he touches: that the arrows move, that OK moves the
 * screen, that Back leaves nothing changed, and that a closed menu does not
 * quietly take the arrows away from the board underneath.
 */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listCommunities = vi.fn();
const setDeviceCommunity = vi.fn();

vi.mock("./device", () => ({
  listCommunities: (...a: unknown[]) => listCommunities(...a),
  setDeviceCommunity: (...a: unknown[]) => setDeviceCommunity(...a),
}));

const { ScreenMenu, OFFLINE_CODE } = await import("./ScreenMenu");

const MAIN = { id: "c9a6", slug: "main", name: "בית הכנסת אושר של יהודי", active: true };
const TORAH = { id: "4433", slug: "torah-veahavata", name: "תורה ואהבתה", active: false };

const { DEFAULT_TV_CONFIG } = await import("./config");
const { BUILTIN_DESIGNS } = await import("./designs");
const kitOf = (id: string, name: string) => ({ id, name, design: BUILTIN_DESIGNS.find((d) => d.id === id)!, thumb: `/t/${id}.webp` });
const KITS = [
  kitOf("d_room_hanukkahvelvet", "חנוכה — קטיפה וזהב"),
  kitOf("d_room_hanukkahstone", "חנוכה — אבן ירושלמית"),
  kitOf("d_room_hanukkahnight", "חנוכה — לילה כחול"),
];

function show(over: Partial<Parameters<typeof ScreenMenu>[0]> = {}) {
  const props = {
    open: true,
    onClose: vi.fn(),
    currentCommunity: TORAH.id,
    canSwitch: true,
    kits: KITS,
    currentKit: "d_room_hanukkahvelvet",
    dayName: "חנוכה",
    board: DEFAULT_TV_CONFIG,
    onWear: vi.fn(() => Promise.resolve()),
    reload: vi.fn(),
    ...over,
  };
  return { props, ...render(<ScreenMenu {...(props as Parameters<typeof ScreenMenu>[0])} />) };
}

const press = (key: string, repeat = false) =>
  act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, repeat })));

/** The clock the menu reads, moved on by hand: a second OK is a moment after the first. */
let shift = 0;
const realNow = Date.now.bind(Date);
const later = (ms: number) => {
  shift += ms;
};
/** Moving the screen: OK, which asks, and OK again a moment later, which moves. */
const okTwice = () => {
  press("Enter");
  later(700);
  press("Enter");
};

beforeEach(() => {
  shift = 0;
  vi.spyOn(Date, "now").mockImplementation(() => realNow() + shift);
  listCommunities.mockResolvedValue([MAIN, TORAH]);
  setDeviceCommunity.mockResolvedValue(MAIN);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("the synagogue menu on the screen", () => {
  it("lists every synagogue and marks the one this screen is showing", async () => {
    show();
    await screen.findByText(MAIN.name);
    expect(screen.getByText(TORAH.name)).toBeTruthy();
    expect(screen.getByText("המסך הזה")).toBeTruthy();
  });

  it("moves with the arrows and moves the screen with OK, confirmed", async () => {
    const { props } = show();
    await screen.findByText(MAIN.name);
    // It opens on this screen's synagogue (the second row); up is the first.
    press("ArrowUp");
    okTwice();
    await waitFor(() => expect(setDeviceCommunity).toHaveBeenCalledWith(MAIN.id));
    // The board is rebuilt from that synagogue's own data, so it starts again.
    await waitFor(() => expect(props.reload).toHaveBeenCalled());
  });

  it("OK on the synagogue it is already showing just closes", async () => {
    const { props } = show({ currentCommunity: MAIN.id });
    await screen.findByText(MAIN.name);
    press("Enter");
    expect(setDeviceCommunity).not.toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalled();
  });

  it("Back leaves without changing anything", async () => {
    const { props } = show();
    await screen.findByText(MAIN.name);
    press("Escape");
    expect(props.onClose).toHaveBeenCalled();
    expect(setDeviceCommunity).not.toHaveBeenCalled();
  });

  it("offers the day's kits as pictures; the side arrows move along them, OK wears one on every screen", async () => {
    const { props } = show();
    await screen.findByText(MAIN.name);
    const row = screen.getByTestId("screen-menu-look");
    expect(row.textContent).toContain("ערכה לחנוכה");
    expect(row.querySelectorAll(".tv-menu-look")).toHaveLength(3);
    // It starts on the kit worn now.
    expect(row.querySelector(".tv-menu-look.is-on")?.textContent).toContain("קטיפה וזהב");
    press("ArrowDown");
    press("ArrowLeft");
    expect(row.querySelector(".tv-menu-look.is-on")?.textContent).toContain("אבן ירושלמית");
    expect(props.onWear).not.toHaveBeenCalled();
    press("Enter");
    expect(props.onWear).toHaveBeenCalledWith(expect.objectContaining({ id: "d_room_hanukkahstone" }), "");
    await screen.findByText("הוחלפה בכל המסכים");
  });

  it("OK on the kit worn now changes nothing", async () => {
    const { props } = show();
    await screen.findByText(MAIN.name);
    press("ArrowDown");
    press("Enter");
    expect(props.onWear).not.toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalled();
  });

  it("asks for the box's own six-digit code when the server cannot be reached, and checks it on the screen", async () => {
    const unlock = vi.fn(() => Promise.reject(new Error("offline")));
    show({ unlock });
    const pin = await screen.findByTestId("screen-menu-pin");
    expect(pin.children).toHaveLength(6);
    expect(screen.getByText("אין אינטרנט · קוד הקופסה")).toBeTruthy();
    // A wrong code: told, and nothing opens.
    for (const k of ["1", "2", "3", "4", "5", "6"]) press(k);
    await screen.findByText("הקוד שגוי");
    expect(screen.queryByText(MAIN.name)).toBeNull();
    // The right one, typed with the arrows only (a remote with no digits): 5, 4, 3, 2, 1, 1.
    for (const n of [5, 4, 3, 2, 1, 1]) {
      for (let i = 0; i < n; i++) press("ArrowUp");
      press("Enter");
    }
    await screen.findByText(MAIN.name);
    // Checked here: the server was asked only whether a code is needed.
    expect(unlock).toHaveBeenCalledTimes(1);
  });

  it("after the box's code, with no internet at all, the menu answers the arrows (no endless 'loading')", async () => {
    listCommunities.mockRejectedValue(new Error("offline"));
    const { props } = show({ unlock: vi.fn(() => Promise.reject(new Error("offline"))) });
    await screen.findByTestId("screen-menu-pin");
    for (const k of OFFLINE_CODE.split("")) press(k);
    expect(await screen.findByText(/רשימת בתי הכנסת לא נטענה/)).toBeTruthy();
    expect(screen.queryByText("טוען…")).toBeNull();
    press("ArrowDown");
    press("Enter");
    expect(props.onClose).toHaveBeenCalled();
  });

  it("opens with the box's code typed on a remote with digits, with no internet", async () => {
    show({ unlock: vi.fn(() => Promise.reject(new Error("offline"))) });
    await screen.findByTestId("screen-menu-pin");
    for (const k of OFFLINE_CODE.split("")) press(k);
    await screen.findByText(MAIN.name);
  });

  it("asks for the synagogue's code first, when one is set", async () => {
    const unlock = vi.fn((pin: string) => Promise.resolve(pin === "1204"));
    const { props } = show({ unlock });
    await screen.findByTestId("screen-menu-pin");
    expect(screen.queryByText(MAIN.name)).toBeNull();
    // A wrong code: told, and nothing opens.
    for (const k of ["9", "9", "9", "9"]) press(k);
    await screen.findByText("הקוד שגוי");
    // The arrows: 1, 2, 0, 4.
    press("ArrowUp");
    press("ArrowRight");
    press("ArrowUp");
    press("ArrowUp");
    press("ArrowRight");
    press("ArrowRight");
    for (let n = 0; n < 4; n++) press("ArrowUp");
    press("Enter");
    await screen.findByText(MAIN.name);
    expect(unlock).toHaveBeenLastCalledWith("1204");
    press("ArrowDown");
    press("ArrowLeft");
    press("Enter");
    expect(props.onWear).toHaveBeenCalledWith(expect.objectContaining({ id: "d_room_hanukkahstone" }), "1204");
  });

  it("on a screen not paired yet: no code asked, the synagogues to choose from, and how to pair it - but no kits", async () => {
    const unlock = vi.fn(() => Promise.resolve(false));
    show({ unlock, unpaired: "344575" });
    await screen.findByText(MAIN.name);
    expect(screen.getByTestId("screen-menu-unpaired").textContent).toContain("344 575");
    expect(screen.queryByTestId("screen-menu-pin")).toBeNull();
    expect(screen.queryByTestId("screen-menu-look")).toBeNull();
    expect(unlock).not.toHaveBeenCalled();
  });

  it("with no code set, opens straight away", async () => {
    show({ unlock: vi.fn(() => Promise.resolve(true)) });
    await screen.findByText(MAIN.name);
    expect(screen.queryByTestId("screen-menu-pin")).toBeNull();
  });

  it("moves the screen once, however many times the OK key repeats", async () => {
    show();
    await screen.findByText(MAIN.name);
    // A TV remote's OK repeats while held, and the flag the handler could see
    // never changed, so the move was sent twice - twice in the screen's log,
    // as the real box showed.
    press("ArrowUp");
    press("Enter");
    // Held down: the repeats are not a second press.
    press("Enter", true);
    press("Enter", true);
    expect(setDeviceCommunity).not.toHaveBeenCalled();
    later(700);
    press("Enter");
    press("Enter", true);
    press("Enter", true);
    await waitFor(() => expect(setDeviceCommunity).toHaveBeenCalledTimes(1));
  });

  it("can be left with the arrows alone, because Back never reaches the page", async () => {
    // Android hands Back to the app, and the installed APK has no plugin to
    // receive it, so a menu that could only be left with Back would be a
    // trap on a wall. Past the synagogues and the theme is "סגירה".
    const { props } = show();
    await screen.findByText(MAIN.name);
    expect(screen.getByText("סגירה")).toBeTruthy();
    // From this screen's synagogue: the theme, then the close.
    for (let i = 0; i < 2; i++) press("ArrowDown");
    press("Enter");
    expect(props.onClose).toHaveBeenCalled();
    expect(setDeviceCommunity).not.toHaveBeenCalled();
  });

  it("the arrows move within the whole list, not the part that loaded first", async () => {
    // The synagogues arrive after the menu opens, so for a moment the list is
    // the theme and the close. The arrows used to wrap inside those two: four
    // presses moved one place, and when the synagogues arrived that place was
    // a synagogue. Pressing OK then moved the screen to another shul instead
    // of changing the theme - which is how it was reported.
    show();
    await screen.findByText(MAIN.name);
    // Four rows: two synagogues, the theme, the close. From the second, three
    // downs wrap round to the first, which only holds if the whole list is
    // being counted.
    for (let i = 0; i < 3; i++) press("ArrowDown");
    okTwice();
    // Row 0 is a synagogue, and this screen is not on it.
    await waitFor(() => expect(setDeviceCommunity).toHaveBeenCalledWith(MAIN.id));
  });

  it("ignores keys until the list has arrived, so none lands on the wrong row", async () => {
    let release: (v: unknown) => void = () => {};
    listCommunities.mockReturnValue(new Promise((r) => { release = r; }));
    const { props } = show();
    // While it is still loading, nothing is worth pressing.
    press("ArrowDown");
    press("Enter");
    expect(setDeviceCommunity).not.toHaveBeenCalled();
    expect(props.onWear).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
    // Once it is there, the keys work as normal.
    release([MAIN, TORAH]);
    await screen.findByText(MAIN.name);
    press("ArrowUp");
    okTwice();
    await waitFor(() => expect(setDeviceCommunity).toHaveBeenCalledWith(MAIN.id));
  });

  it("opens on the synagogue this screen shows, so a stray OK changes nothing", async () => {
    // אהל אברהם's screen was moved to another shul by the menu: it opened on
    // the first synagogue in the list, and an arrow and OK were enough.
    const { props } = show();
    await screen.findByText(MAIN.name);
    const active = document.querySelector(".tv-menu-row.is-active");
    expect(active?.textContent).toContain(TORAH.name);
    press("Enter");
    expect(setDeviceCommunity).not.toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalled();
  });

  it("says so rather than failing silently when the list will not load", async () => {
    listCommunities.mockRejectedValue(new Error("offline"));
    show();
    expect(await screen.findByText(/רשימת בתי הכנסת לא נטענה/)).toBeTruthy();
  });

  it("does not take the arrows while it is closed", () => {
    const { props } = show({ open: false });
    press("ArrowDown");
    press("Enter");
    expect(props.onClose).not.toHaveBeenCalled();
    expect(setDeviceCommunity).not.toHaveBeenCalled();
    expect(screen.queryByTestId("screen-menu")).toBeNull();
  });

  it("in a browser it offers the kits and says where the choice of synagogue belongs", async () => {
    const { props } = show({ canSwitch: false, currentKit: null });
    expect(screen.queryByText(MAIN.name)).toBeNull();
    expect(screen.getByText(/בחירת בית כנסת נעשית מהמסך עצמו/)).toBeTruthy();
    // Without synagogues the rows are the kits, then close.
    press("Enter");
    expect(props.onWear).toHaveBeenCalledWith(expect.objectContaining({ id: "d_room_hanukkahvelvet" }), "");
    expect(listCommunities).not.toHaveBeenCalled();
  });

  it("one OK on another synagogue only asks; an arrow, or time, lets it go", async () => {
    // תורה ואהבתה's screen was moved to another shul by one OK on the way down
    // to the theme (2.10.2026), and showed that shul's board from then on.
    const { props } = show();
    await screen.findByText(MAIN.name);
    press("ArrowUp");
    press("Enter");
    expect(setDeviceCommunity).not.toHaveBeenCalled();
    expect(screen.getByTestId("screen-menu-confirm").textContent).toContain(MAIN.name);
    // Going on down to the kits cancels it, and OK there is the kit.
    press("ArrowDown");
    expect(screen.queryByTestId("screen-menu-confirm")).toBeNull();
    press("ArrowDown");
    press("ArrowLeft");
    press("Enter");
    expect(props.onWear).toHaveBeenCalledWith(expect.objectContaining({ id: "d_room_hanukkahstone" }), "");
    expect(setDeviceCommunity).not.toHaveBeenCalled();
  });
});
