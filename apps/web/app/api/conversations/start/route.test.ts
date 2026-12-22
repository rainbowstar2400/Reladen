import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runConversationFromApi: vi.fn(),
  runInvite: vi.fn(),
  MockInviteError: class MockInviteError extends Error {
    constructor(public code: string, public status: number) { super(code); }
  },
  MockConversationStartError: class MockConversationStartError extends Error {
    code: "thread_not_found" | "invalid_thread_participants" | "preset_load_failed";
    status: number;

    constructor(code: "thread_not_found" | "invalid_thread_participants" | "preset_load_failed", status: number) {
      super(code);
      this.name = "ConversationStartError";
      this.code = code;
      this.status = status;
    }
  },
  MockKvUnauthenticatedError: class MockKvUnauthenticatedError extends Error {},
}));

vi.mock("@/lib/conversation/run-conversation", () => ({
  runConversationFromApi: mocks.runConversationFromApi,
  ConversationStartError: mocks.MockConversationStartError,
}));

vi.mock("@/lib/invites/invite-store", () => ({ runInvite: mocks.runInvite, InviteError: mocks.MockInviteError }));

vi.mock("@/lib/db/kv-server", () => ({
  KvUnauthenticatedError: mocks.MockKvUnauthenticatedError,
}));

import { POST } from "@/app/api/conversations/start/route";

const A_ID = "11111111-1111-4111-8111-111111111111";
const B_ID = "22222222-2222-4222-8222-222222222222";
const THREAD_ID = "33333333-3333-4333-8333-333333333333";

function makeRequest(body: unknown): Request {
  return new Request("http://localhost/api/conversations/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/conversations/start", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("`{ threadId }` を受理する", async () => {
    mocks.runConversationFromApi.mockResolvedValue({
      eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      threadId: THREAD_ID,
    });

    const res = await POST(makeRequest({ threadId: THREAD_ID }));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data).toEqual({
      eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      threadId: THREAD_ID,
    });
    expect(mocks.runConversationFromApi).toHaveBeenCalledWith({ threadId: THREAD_ID });
  });

  it("`{ inviteId }` は、誘いの内容で会話を作る", async () => {
    mocks.runConversationFromApi.mockResolvedValue({ eventId: THREAD_ID, threadId: THREAD_ID });
    mocks.runInvite.mockImplementation(async (id: string, run: (invite: unknown) => unknown) => run({ id }));
    const res = await POST(makeRequest({ inviteId: THREAD_ID, weather: "rain" }));
    expect(res.status).toBe(200);
    expect(mocks.runConversationFromApi).toHaveBeenCalledWith({ invite: { id: THREAD_ID }, weather: "rain" });
  });

  it("まだ会う時刻でない誘いは 409 を返す", async () => {
    mocks.runInvite.mockRejectedValue(new mocks.MockInviteError("invite_not_due", 409));
    const res = await POST(makeRequest({ inviteId: THREAD_ID }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "invite_not_due" });
  });

  it("`{ participants }` を受理する", async () => {
    mocks.runConversationFromApi.mockResolvedValue({
      eventId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      threadId: THREAD_ID,
    });

    const res = await POST(makeRequest({ participants: [A_ID, B_ID] }));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data).toEqual({
      eventId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      threadId: THREAD_ID,
    });
    expect(mocks.runConversationFromApi).toHaveBeenCalledWith({ participants: [A_ID, B_ID] });
  });

  it("`{ threadId, participants }` は 400 invalid_payload を返す", async () => {
    const res = await POST(
      makeRequest({
        threadId: THREAD_ID,
        participants: [A_ID, B_ID],
      }),
    );
    const data = await res.json();

    expect(res.status).toBe(400);
    expect(data.error).toBe("invalid_payload");
    expect(mocks.runConversationFromApi).not.toHaveBeenCalled();
  });

  it("thread が見つからない場合は 404 thread_not_found を返す", async () => {
    mocks.runConversationFromApi.mockRejectedValue(
      new mocks.MockConversationStartError("thread_not_found", 404),
    );

    const res = await POST(makeRequest({ threadId: THREAD_ID }));
    const data = await res.json();

    expect(res.status).toBe(404);
    expect(data).toEqual({ error: "thread_not_found" });
  });

  it("presets 取得失敗時は 503 preset_load_failed を返す", async () => {
    mocks.runConversationFromApi.mockRejectedValue(
      new mocks.MockConversationStartError("preset_load_failed", 503),
    );

    const res = await POST(makeRequest({ participants: [A_ID, B_ID] }));
    const data = await res.json();

    expect(res.status).toBe(503);
    expect(data).toEqual({ error: "preset_load_failed" });
  });
});
