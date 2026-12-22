import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ rows: new Map<string, any>() }));
vi.mock("@/lib/db/kv-server", () => ({
  getKV: vi.fn(async (_table: string, id: string) => db.rows.get(id) ?? null),
  listActiveKV: vi.fn(async () => [...db.rows.values()].filter((r) => r.kind)),
  putKV: vi.fn(async (_table: string, row: any) => { db.rows.set(row.id, row); }),
}));
vi.mock("@/lib/newId", () => ({ newId: () => "invite" }));

import { createInvite, runInvite } from "@/lib/invites/invite-store";

const input = {
  participants: ["a", "b"] as [string, string], wish: "空を見る", timing: "any" as const, dayRollover: "05:00" as const,
};
const now = new Date("2026-12-23T10:00:00+09:00");
const later = new Date("2026-12-24T12:00:00+09:00");
const status = () => db.rows.get("invite")?.payload.status;

describe("誘いの登録と実行", () => {
  beforeEach(() => {
    db.rows.clear();
    for (const id of ["a", "b"]) db.rows.set(id, { id, sleep_profile: { baseBedtime: "23:00", baseWakeTime: "07:00" } });
  });

  it("置いた誘いは、会う時刻が来たら1回だけ会話になる", async () => {
    await createInvite(input, now);
    expect(status()).toBe("waiting");
    const run = vi.fn(async () => {
      expect(status()).toBe("running");
      return "ok";
    });
    await expect(runInvite("invite", run, now)).rejects.toMatchObject({ code: "invite_not_due" });
    expect(await runInvite("invite", run, later)).toBe("ok");
    expect(status()).toBe("done");
    await expect(runInvite("invite", run, later)).rejects.toMatchObject({ code: "invite_not_due" });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("前の2人が会うまでと、同じ日のうちは、次を置けない", async () => {
    await createInvite(input, now);
    await expect(createInvite(input, later)).rejects.toMatchObject({ code: "invite_open" });
    db.rows.get("invite").payload.status = "done";
    await expect(createInvite(input, now)).rejects.toMatchObject({ code: "invite_already_used" });
    await expect(createInvite(input, later)).resolves.toEqual({ id: "invite" });
  });

  it("会話を作れなかったら、待ちに戻す", async () => {
    await createInvite(input, now);
    await expect(runInvite("invite", async () => { throw new Error("gpt"); }, later)).rejects.toThrow("gpt");
    expect(status()).toBe("waiting");
  });

  it("会う前に住人が削除されていたら、取り下げる", async () => {
    await createInvite(input, now);
    db.rows.delete("b");
    const run = vi.fn();
    await expect(runInvite("invite", run, later)).rejects.toMatchObject({ code: "resident_not_found" });
    expect(status()).toBe("cancelled");
    expect(run).not.toHaveBeenCalled();
  });
});
