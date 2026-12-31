import assert from "node:assert/strict";
import test from "node:test";
import { Context, Service } from "@deepseek-ai/cordis";
import SystemPrompt from "@deepseek-ai/dsh-system-prompt";
import ToolRuntime from "@deepseek-ai/dsh-tools";
import { ToolExecutionPipeline } from "@deepseek-ai/dsh-tools/pipeline";
import { apply, Config, createProcessIdentity, inject } from "../index.js";

// DSH 0.4 SystemPrompt registers its section admission projection at startup.
// No DSH session, actual process discovery, terminal or shell is used.
class Projections extends Service {
  constructor(ctx) { super(ctx, "sessionProjections"); }
  register() { return { ready: Promise.resolve(), dispose() {} }; }
}

class WebServer extends Service {
  constructor(ctx) { super(ctx, "webServer"); }
  port;
}

test("the shared DSH pipeline enforces the guard after an allow and unloads cleanly", async () => {
  const ctx = new Context();
  await ctx.plugin(Projections);
  await ctx.plugin(SystemPrompt);
  await ctx.plugin(ToolRuntime);
  const identity = createProcessIdentity({
    pid: 29_112, ppid: 28_751, pgid: 29_112,
    argv: ["Electron", "/fixture/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js"],
    execPath: "/fixture/Electron", title: "Electron", platform: "darwin",
    uid: 501, gid: 20, username: "fixture",
  });
  const guardian = await ctx.plugin({
    inject, Config,
    apply: (child, config) => apply(child, config, { identity }),
  });
  const pipeline = new ToolExecutionPipeline(ctx, {
    get: (name) => ({ name, parameters: {}, execute: () => assert.fail("fixtures must never run") }),
  });
  ctx.on("tools/pre-execute", () => ({ kind: "allow" }));
  let index = 0;
  const prepare = (name, args) => pipeline.prepare({
    name, arguments: args, callId: String(++index), signal: new AbortController().signal,
  });
  async function denied(name, args) {
    const result = await prepare(name, args);
    assert.equal(result.kind, "post-result");
    assert.equal(result.result.isError, true);
    assert.match(result.result.content[0].text, /Blocked by dsh-process-guardian/);
  }

  await denied("bash", { command: "kill 29112" });
  await denied("pwsh", { command: "Stop-Process -Id 28751" });
  await denied("terminal_send", { text: "kill 29112", submit: true });
  assert.equal((await prepare("bash", { command: "echo ok" })).kind, "dispatch");

  const listener = await ctx.plugin(WebServer);
  const byPort = { command: "lsof -ti :49321 | xargs kill" };
  assert.equal((await prepare("bash", byPort)).kind, "dispatch");
  ctx.webServer.port = 49_321;
  await denied("bash", byPort);
  await listener.dispose();
  assert.equal((await prepare("bash", byPort)).kind, "dispatch");
  await denied("bash", { command: "kill 29112" });
  await guardian.dispose();
  assert.equal((await prepare("bash", { command: "kill 29112" })).kind, "dispatch");
});
