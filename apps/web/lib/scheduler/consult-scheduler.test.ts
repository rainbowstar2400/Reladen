import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetchResidents: vi.fn(), listLocal: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/data/residents", () => ({ fetchResidents: mocks.fetchResidents }));
vi.mock("@/lib/db-local", () => ({ listLocal: mocks.listLocal }));
vi.mock("@/lib/use-settings", () => ({ readDayRollover: () => 0 }));

import { runConsultCheck } from "@/lib/scheduler/consult-scheduler";

const NOW = new Date(2026, 11, 24, 2, 0);
// 予定の日付は、正午を境に切り替わる（日本時間）
const scheduleDate = new Date(NOW.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
const resident = (id: string, bedtime: string) => ({
  id, traits: {}, trustToPlayer: 60,
  sleepProfile: { prepMinutes: 30, todaySchedule: { date: scheduleDate, bedtime, wakeTime: "07:00" } },
});

describe("runConsultCheck", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    vi.spyOn(Math, "random").mockReturnValue(0);
    vi.stubGlobal("fetch", mocks.fetch);
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    mocks.fetch.mockReset().mockResolvedValue({ ok: false });
    mocks.listLocal.mockResolvedValue([]);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const requested = () => mocks.fetch.mock.calls.map(([, init]) => JSON.parse(init.body).residentId);

  it("寝ている住人は飛ばし、起きている住人が相談に来る", async () => {
    mocks.fetchResidents.mockResolvedValue([resident("asleep", "23:00"), resident("awake", "03:00")]);
    await runConsultCheck();
    expect(requested()).toEqual(["awake"]);
  });

  it("全員寝ていれば、告白の相談があっても来ない", async () => {
    mocks.fetchResidents.mockResolvedValue([resident("asleep", "23:00")]);
    mocks.listLocal.mockResolvedValue([{ id: "t", kind: "relation_trigger", payload: { residentId: "asleep", participants: [] } }]);
    await runConsultCheck();
    expect(requested()).toEqual([]);
  });
});
