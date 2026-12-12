import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { WebProvider, isLoginNavigationError } from "./web-provider.mjs";

test("login retries only navigation-invalidated observations, never closures or unrelated failures", () => {
  for (const message of [
    "page.evaluate: Execution context was destroyed, most likely because of a navigation.",
    "Protocol error (Runtime.callFunctionOn): Cannot find context with specified id",
    "Cannot find context with id 42",
  ])
    assert.ok(isLoginNavigationError(Error(message)), message);
  for (const message of [
    "Target page, context or browser has been closed",
    "登录窗口已关闭。",
    "操作过于频繁",
    "HTTP 429",
    "Navigation timeout 45000ms exceeded",
    "Protocol error (Network.getResponseBody): No resource with given identifier found",
  ])
    assert.equal(isLoginNavigationError(Error(message)), false, message);
});

function fixture() {
  const context = new EventEmitter();
  const pages = [],
    actions = [];
  let connected = true,
    visible = false,
    fail = false;
  context.browser = () => ({ isConnected: () => connected });
  context.pages = () => pages.filter((page) => !page.isClosed());
  context.waitForEvent = async () => {
    throw Error("no startup tab");
  };
  context.newPage = async () => {
    actions.push("page");
    let closed = false;
    const page = {
      isClosed: () => closed,
      url: () => "about:blank",
      setDefaultTimeout: () => {},
      close: async () => {
        closed = true;
        visible = false;
      },
    };
    pages.push(page);
    return page;
  };
  context.setVisible = async (value) => {
    actions.push(value ? "show" : "hide");
    if (fail || !context.pages().length) throw Error("no native window");
    visible = value;
  };
  context.close = async () => {
    connected = false;
    context.emit("close");
  };
  return {
    context,
    actions,
    visible: () => visible,
    hideManually: () => {
      visible = false;
    },
    fail: (value) => {
      fail = value;
    },
    disconnect: () => {
      connected = false;
    },
  };
}
function providerFor(create) {
  const provider = new WebProvider("fixture", () => {}, {
    name: "fixture",
    origin: "https://example.invalid/",
    profile: "fixture",
    input: "textarea",
  });
  provider.createContext = create;
  return provider;
}

test("login restores a manually hidden window despite cached visible state", async () => {
  const f = fixture(),
    provider = providerFor(async () => f.context);
  await provider.open(true);
  assert.ok(f.visible());
  f.hideManually();
  assert.equal(f.context.managedVisible, true);
  await provider.open(true);
  assert.ok(f.visible());
  assert.deepEqual(f.actions, ["page", "show", "show"]);
});

test("closing the last login tab recreates the page before restoring visibility", async () => {
  const f = fixture(),
    provider = providerFor(async () => f.context);
  await provider.open(true);
  const previous = provider.page;
  await previous.close();
  await provider.open(true, provider.origin);
  assert.notEqual(provider.page, previous);
  assert.equal(f.context.pages().length, 1);
  assert.ok(f.visible());
  assert.deepEqual(f.actions, ["page", "show", "page", "show"]);
});

test("disconnected browser state is replaced and late close cannot erase the new context", async () => {
  const old = fixture(),
    next = fixture();
  let launches = 0;
  const provider = providerFor(async () =>
    ++launches === 1 ? old.context : next.context,
  );
  await provider.open(true);
  old.disconnect();
  await provider.open(true);
  old.context.emit("close");
  assert.equal(provider.context, next.context);
  assert.equal(launches, 2);
  assert.ok(next.visible());
});

test("failed native show is not cached or reported as an opened login window", async () => {
  const f = fixture(),
    provider = providerFor(async () => f.context);
  f.fail(true);
  await assert.rejects(() => provider.open(true), /无法显示登录窗口/);
  assert.equal(f.context.managedVisible, null);
  f.fail(false);
  await provider.open(true);
  assert.ok(f.visible());
});

test("background page recovery hides the new window but normal sends do not repeat hiding", async () => {
  const f = fixture(),
    provider = providerFor(async () => f.context);
  await provider.open(false);
  await provider.open(false);
  const previous = provider.page;
  await previous.close();
  await provider.open(false);
  assert.deepEqual(f.actions, ["page", "hide", "page", "hide"]);
  assert.equal(f.visible(), false);
});
