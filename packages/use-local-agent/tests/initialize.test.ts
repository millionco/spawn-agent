import type { InitializeRequest, InitializeResponse } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vite-plus/test";
import {
  CapabilityNotSupportedError,
  ProtocolVersionMismatchError,
  AgentInitTimeoutError,
} from "../src/errors";
import { connectMockAgent } from "../src/testing/mock-agent";

describe("initialize", () => {
  it("sends clientCapabilities and clientInfo to the agent", async () => {
    let received: InitializeRequest | undefined;
    const session = await connectMockAgent({
      initialize: (request) => {
        received = request;
        return {
          protocolVersion: 1,
          agentCapabilities: {},
        };
      },
    });

    expect(received?.protocolVersion).toBe(1);
    expect(received?.clientInfo?.name).toBe("use-local-agent");
    expect(received?.clientInfo?.version).toBeTypeOf("string");
    expect(received?.clientCapabilities?.fs?.readTextFile).toBeFalsy();
    expect(received?.clientCapabilities?.fs?.writeTextFile).toBeFalsy();
    expect(received?.clientCapabilities?.terminal).toBeFalsy();
    await session.close();
  });

  it("advertises fs capability when handlers are provided", async () => {
    let received: InitializeRequest | undefined;
    const session = await connectMockAgent(
      {
        initialize: (request) => {
          received = request;
          return { protocolVersion: 1 };
        },
      },
      {
        fileSystem: {
          readTextFile: async () => ({ content: "" }),
          writeTextFile: async () => ({}),
        },
      },
    );

    expect(received?.clientCapabilities?.fs?.readTextFile).toBe(true);
    expect(received?.clientCapabilities?.fs?.writeTextFile).toBe(true);
    await session.close();
  });

  it("stores agent capabilities and info from response", async () => {
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { image: true },
        },
        agentInfo: { name: "test-agent", version: "9.9.9" },
        authMethods: [{ id: "oauth", name: "OAuth", description: "Sign in" }],
      }),
    });

    expect(session.agent.protocolVersion).toBe(1);
    expect(session.agent.agentCapabilities.loadSession).toBe(true);
    expect(session.agent.agentCapabilities.promptCapabilities?.image).toBe(true);
    expect(session.agent.agentInfo?.name).toBe("test-agent");
    expect(session.agent.agentInfo?.version).toBe("9.9.9");
    expect(session.agent.authMethods).toHaveLength(1);
    expect(session.agent.authMethods[0]?.id).toBe("oauth");
    await session.close();
  });

  it("rejects when agent returns higher protocol version", async () => {
    await expect(
      connectMockAgent({
        initialize: () => ({ protocolVersion: 99 }) as InitializeResponse,
      }),
    ).rejects.toBeInstanceOf(ProtocolVersionMismatchError);
  });

  it("times out if initialize hangs", async () => {
    await expect(
      connectMockAgent(
        {
          initialize: () => new Promise<InitializeResponse>(() => {}),
        },
        { initializeTimeoutMs: 50 },
      ),
    ).rejects.toBeInstanceOf(AgentInitTimeoutError);
  });

  it("loadSession throws CapabilityNotSupportedError when not advertised", async () => {
    const session = await connectMockAgent({
      initialize: () => ({ protocolVersion: 1, agentCapabilities: { loadSession: false } }),
    });

    await expect(
      session.agent.loadSession({
        sessionId: "abc" as never,
        cwd: "/tmp",
      }),
    ).rejects.toBeInstanceOf(CapabilityNotSupportedError);
    await session.close();
  });

  it("listSessions throws CapabilityNotSupportedError when not advertised", async () => {
    const session = await connectMockAgent({
      initialize: () => ({ protocolVersion: 1, agentCapabilities: {} }),
    });

    await expect(session.agent.listSessions()).rejects.toBeInstanceOf(CapabilityNotSupportedError);
    await session.close();
  });

  it("authenticate succeeds for advertised method", async () => {
    let methodCalled: string | undefined;
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        authMethods: [{ id: "anthropic-oauth", name: "Anthropic" }],
      }),
      authenticate: (request) => {
        methodCalled = request.methodId;
        return {};
      },
    });

    await session.agent.authenticate("anthropic-oauth");
    expect(methodCalled).toBe("anthropic-oauth");
    await session.close();
  });

  it("authenticate throws for unadvertised method", async () => {
    const session = await connectMockAgent({
      initialize: () => ({ protocolVersion: 1, authMethods: [] }),
    });

    await expect(session.agent.authenticate("oauth")).rejects.toBeInstanceOf(
      CapabilityNotSupportedError,
    );
    await session.close();
  });

  it("rejects HTTP MCP server when mcpCapabilities.http is not advertised", async () => {
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: { mcpCapabilities: {} },
      }),
    });
    await expect(
      session.agent.createSession({
        cwd: "/tmp",
        mcpServers: [{ type: "http", name: "remote", url: "https://example.com/mcp" }],
      }),
    ).rejects.toBeInstanceOf(CapabilityNotSupportedError);
    await session.close();
  });

  it("rejects SSE MCP server when mcpCapabilities.sse is not advertised", async () => {
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: { mcpCapabilities: { http: true } },
      }),
    });
    await expect(
      session.agent.createSession({
        cwd: "/tmp",
        mcpServers: [{ type: "sse", name: "events", url: "https://example.com/sse" }],
      }),
    ).rejects.toBeInstanceOf(CapabilityNotSupportedError);
    await session.close();
  });
});
