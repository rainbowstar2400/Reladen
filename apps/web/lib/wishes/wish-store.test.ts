import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ rows: new Map<string, any>(), relations: [] as any[], feelings: [] as any[] }));
vi.mock("@/lib/db/kv-server", () => ({
  getKV: vi.fn(async (_table: string, id: string) => db.rows.get(id) ?? null),
  listActiveKV: vi.fn(async (table: string) =>
    table === "relations" ? db.relations : table === "feelings" ? db.feelings : [...db.rows.values()].filter((r) => r.kind)),
  putKV: vi.fn(async (_table: string, row: any) => { db.rows.set(row.id, row); }),
}));
vi.mock("@/lib/newId", () => ({ newId: () => "wish" }));

import { createWish, runWish } from "@/lib/wishes/wish-store";

const input = {
  participants: ["a", "b"] as [string, string], text: "空を見てほしい", timing: "any" as const, dayRollover: "05:00" as const,
};
const now = new Date("2026-12-23T10:00:00+09:00");
const later = new Date("2026-12-24T12:00:00+09:00");
const payload = () => db.rows.get("wish")?.payload;
/** 乱数は、時刻・起こるかどうかの順に使う */
const happens = () => 0;
const nothing = () => 0.99;

describe("願い事の登録と実行", () => {
  beforeEach(() => {
    db.rows.clear();
    db.relations = [];
    db.feelings = [];
    for (const id of ["a", "b"]) {
      db.rows.set(id, { id, name: id.toUpperCase(), interests: [], sleep_profile: { baseBedtime: "23:00", baseWakeTime: "07:00" } });
    }
  });

  it("起こる願い事は、時刻が来たら1回だけ会話になり、その会話を覚えておく", async () => {
    await createWish(input, now, happens);
    expect(payload()).toMatchObject({ status: "waiting", willHappen: true, names: ["A", "B"] });
    const run = vi.fn(async () => {
      expect(payload().status).toBe("running");
      return { eventId: "conversation" };
    });
    await expect(runWish("wish", run, now)).rejects.toMatchObject({ code: "wish_not_due" });
    await runWish("wish", run, later);
    expect(payload()).toMatchObject({ status: "done", conversationId: "conversation" });
    await expect(runWish("wish", run, later)).rejects.toMatchObject({ code: "wish_not_due" });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("起こらない願い事は、会話を作らず、次の日に分かる", async () => {
    await createWish(input, now, nothing);
    expect(payload().willHappen).toBe(false);
    expect(Date.parse(payload().scheduledAt)).toBeGreaterThanOrEqual(Date.parse("2026-12-24T05:00:00+09:00"));
    const run = vi.fn();
    await expect(runWish("wish", run, later)).rejects.toMatchObject({ code: "wish_not_due" });
    expect(run).not.toHaveBeenCalled();
    // 結果が出たので、次を書ける
    await expect(createWish(input, later, happens)).resolves.toEqual({ id: "wish" });
  });

  it("関係と好感度が、起こりやすさに反映される", async () => {
    // 時刻の抽選に 0、起こるかどうかに 0.7 を使う
    const draw = () => { const values = [0, 0.7]; return () => values.shift()!; };
    await createWish(input, now, draw());
    expect(payload().willHappen).toBe(false);
    db.rows.delete("wish");
    db.relations = [{ a_id: "b", b_id: "a", type: "best_friend" }];
    db.feelings = [{ from_id: "a", to_id: "b", score: 60 }, { from_id: "b", to_id: "a", score: 60 }];
    await createWish(input, now, draw());
    expect(payload().willHappen).toBe(true);
  });

  it("結果が出るまでと、同じ日のうちは、次を書けない", async () => {
    await createWish(input, now, happens);
    await expect(createWish(input, later)).rejects.toMatchObject({ code: "wish_open" });
    payload().status = "done";
    await expect(createWish(input, now)).rejects.toMatchObject({ code: "wish_already_used" });
  });

  it("会話を作れなかったら、待ちに戻す", async () => {
    await createWish(input, now, happens);
    await expect(runWish("wish", async () => { throw new Error("gpt"); }, later)).rejects.toThrow("gpt");
    expect(payload().status).toBe("waiting");
  });

  it("起こる前に住人が削除されていたら、何もなかったことにする", async () => {
    await createWish(input, now, happens);
    db.rows.delete("b");
    const run = vi.fn();
    await expect(runWish("wish", run, later)).rejects.toMatchObject({ code: "resident_not_found" });
    expect(payload().status).toBe("cancelled");
    expect(run).not.toHaveBeenCalled();
  });
});
