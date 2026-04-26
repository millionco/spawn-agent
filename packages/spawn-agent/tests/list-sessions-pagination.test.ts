import { describe, expect, it } from "vite-plus/test";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { SessionInfo } from "@agentclientprotocol/sdk";

describe("listSessions cursor pagination", () => {
  it("paginates through pages via streamAllSessions", async () => {
    const pages = [
      {
        sessions: [
          { sessionId: "s1", cwd: "/p" },
          { sessionId: "s2", cwd: "/p" },
        ] as SessionInfo[],
        nextCursor: "c1",
      },
      {
        sessions: [{ sessionId: "s3", cwd: "/p" }] as SessionInfo[],
      },
    ];
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { list: {} } },
      }),
      listSessions: (request) => {
        if (!request.cursor) return pages[0];
        if (request.cursor === "c1") return pages[1];
        throw new Error(`unknown cursor ${request.cursor}`);
      },
    });

    const all: string[] = [];
    for await (const info of session.agent.streamAllSessions()) {
      all.push(info.sessionId);
    }
    expect(all).toEqual(["s1", "s2", "s3"]);
    await session.close();
  });

  it("forwards cwd filter to the agent", async () => {
    let receivedCwd: string | undefined;
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { list: {} } },
      }),
      listSessions: (request) => {
        receivedCwd = request.cwd ?? undefined;
        return { sessions: [] };
      },
    });
    await session.agent.listSessions({ cwd: "/scoped" });
    expect(receivedCwd).toBe("/scoped");
    await session.close();
  });
});
