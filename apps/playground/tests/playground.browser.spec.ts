import { expect, test } from "@playwright/test";

test.describe("e2e: wterm playground", () => {
  test("loads, connects, renders agent banner and session id", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready", {
      timeout: 15_000,
    });
    const terminal = page.getByTestId("terminal");
    await expect(terminal).toContainText("connected to Echo Agent");
    await expect(terminal).toContainText("session echo-session");
  });

  test("typing 'ping' streams 'pong' into the terminal", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready");

    await page.getByTestId("prompt-input").fill("ping");
    await page.getByTestId("send").click();

    await expect(page.getByTestId("status")).toHaveAttribute("data-state", "streaming");
    await expect(page.getByTestId("terminal")).toContainText("pong", { timeout: 10_000 });
    await expect(page.getByTestId("terminal")).toContainText("[end_turn]");
    await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready");
  });

  test("/tool prompt renders tool-call markers", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready");

    await page.getByTestId("prompt-input").fill("/tool");
    await page.getByTestId("send").click();

    await expect(page.getByTestId("terminal")).toContainText("List files");
    await expect(page.getByTestId("terminal")).toContainText("done");
  });

  test("cancel button stops a long-running prompt", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready");

    await page.getByTestId("prompt-input").fill("/cancel");
    await page.getByTestId("send").click();

    await expect(page.getByTestId("status")).toHaveAttribute("data-state", "streaming");
    await page.waitForTimeout(150);
    await page.getByTestId("cancel").click();
    await expect(page.getByTestId("terminal")).toContainText("[cancelled]", {
      timeout: 5_000,
    });
    await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready");
  });

  test("/usage prompt surfaces a usage line", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("status")).toHaveAttribute("data-state", "ready");

    await page.getByTestId("prompt-input").fill("/usage");
    await page.getByTestId("send").click();

    await expect(page.getByTestId("terminal")).toContainText("usage: 1234/200000");
  });

  test("server rejects a second prompt while one is streaming and stays alive", async ({
    page,
  }) => {
    await page.goto("/");

    const result = await page.evaluate(
      () =>
        new Promise<{ errored: boolean; survived: boolean }>((resolve) => {
          const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/agent`;
          const socket = new WebSocket(url);
          let errored = false;
          let firstFinish = false;
          let secondFinish = false;

          socket.addEventListener("message", (rawEvent) => {
            const text =
              typeof rawEvent.data === "string" ? rawEvent.data : rawEvent.data.toString();
            const message = JSON.parse(text) as {
              type: string;
              event?: { type: string };
            };
            if (message.type === "ready") {
              socket.send(JSON.stringify({ type: "prompt", text: "/cancel" }));
              socket.send(JSON.stringify({ type: "prompt", text: "ping" }));
              setTimeout(() => socket.send(JSON.stringify({ type: "cancel" })), 200);
              setTimeout(() => socket.send(JSON.stringify({ type: "prompt", text: "ping" })), 400);
            }
            if (message.type === "error") errored = true;
            if (message.type === "event" && message.event?.type === "finish") {
              if (!firstFinish) firstFinish = true;
              else secondFinish = true;
            }
            if (errored && firstFinish && secondFinish) {
              socket.close();
              resolve({ errored, survived: secondFinish });
            }
          });

          setTimeout(() => {
            socket.close();
            resolve({ errored, survived: secondFinish });
          }, 8_000);
        }),
    );

    expect(result.errored).toBe(true);
    expect(result.survived).toBe(true);
  });
});
