import { bindingError } from "./errorDisplay.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadController } from "./controllerTestHarness.mjs";

const flush = () => new Promise(resolve => setImmediate(resolve));
const ref = current => ({ current });

function setup(invoke) {
  const saved = [], errors = [], opened = [], timers = new Set(), notices = [], reports = [];
  let next = 0;
  const listeners = { addEventListener() {}, removeEventListener() {} };
  const ctx = loadController([
    "returnToCreator", "releaseBindingModal", "stopPaidOauthPoll", "startPaidBinding", "checkPaidAuthorization", "doPaidUnbind", "beginOrderClaim",
  ], {
    afterBindRef: ref(null), paidAttempt: ref(null), paidBeginQueue: ref(Promise.resolve()), paidUnbinding: ref(false),
    paidSessionRevision: ref(0), paidListGenRef: ref(0), connected: ref({}),
    currentRoute: () => "paid", navStack: ref(["paid"]),
    invoke: async (command, args) => {
      if (command === "paid_binding_begin") return ++next;
      if (command === "open_external") opened.push(args.url);
      return invoke(command, args);
    },
    window: { ...listeners, setInterval(fn) { timers.add(fn); return fn; }, clearInterval(fn) { timers.delete(fn); } },
    document: listeners,
    setPaidError: error => { if (error) errors.push(error); },
    setPaidChecking: value => ctx.checking = value,
    setPaidBusy() {}, setPaidOauthCopied() {}, setPaidAccountConfirm() {},
    setPaidOauthUrl: url => ctx.url = url,
    paidAfdianBound: true,
    setOrderClaimOpen: open => ctx.claim = open,
    setSecondaryGuard: guard => ctx.guard = guard,
    acceptPaidStatus: value => saved.push(value.display),
    bindingError, diagReport: (...args) => reports.push(args), humanize: String, refreshPaidProductsBg() {},
    showToast: message => notices.push(message),
    goPaidBindPage: () => saved.push("switch"),
    goToList: () => saved.push("jump"),
  });
  return { ctx, saved, errors, opened, timers, notices, reports };
}

test("重新申请后，旧授权链接晚到不会打开浏览器或取代新尝试", async () => {
  const old = Promise.withResolvers();
  const { ctx, opened, timers } = setup((cmd, { attempt }) => {
    if (cmd === "paid_bind_oauth_start") return attempt === 1 ? old.promise : { url: "second" };
  });
  const first = ctx.startPaidBinding(false);
  await flush();
  await ctx.startPaidBinding(false);
  old.resolve({ url: "first" });
  await first;
  assert.deepEqual(opened, ["second"]);
  assert.equal(ctx.url, "second");
  assert.equal(timers.size, 1);
});

test("首次自动授权查询断网会静默记录，下一次轮询仍能成功登录", async () => {
  let polls = 0;
  const offline = Error("network offline");
  const { ctx, saved, reports, notices, timers, errors } = setup(cmd => {
    if (cmd === "paid_bind_oauth_start") return { url: "test" };
    if (cmd === "paid_bind_oauth_poll") {
      if (++polls === 1) throw offline;
      return { status: "ok" };
    }
    if (cmd === "paid_binding_confirm") return { display: "authorized" };
  });
  await ctx.startPaidBinding(false);
  const before = [...notices];
  [...timers][0]();
  await flush();
  assert.deepEqual(reports, [["bind", "oauth_poll", offline]]);
  assert.deepEqual(notices, before);
  assert.deepEqual(errors, []);
  assert.equal(timers.size, 1);
  [...timers][0]();
  await flush();
  assert.equal(reports.length, 1);
  assert.deepEqual(saved, ["authorized", "jump"]);
  assert.equal(timers.size, 0);
});

test("自动与手动共用一次查询，旧结果不关闭新轮询且不写入账号", async () => {
  const old = Promise.withResolvers(), current = Promise.withResolvers();
  const polls = [], confirmed = [];
  const { ctx, saved, timers, errors } = setup((cmd, { attempt }) => {
    if (cmd === "paid_bind_oauth_start") return { url: String(attempt) };
    if (cmd === "paid_bind_oauth_poll") {
      polls.push(attempt);
      return attempt === 1 ? old.promise : current.promise;
    }
    if (cmd === "paid_binding_confirm") {
      confirmed.push(attempt);
      return { display: "second" };
    }
  });
  await ctx.startPaidBinding(false);
  [...timers][0]();
  ctx.checkPaidAuthorization();
  await ctx.startPaidBinding(false);
  ctx.checkPaidAuthorization();
  old.resolve({ status: "ok" });
  await flush();
  assert.deepEqual(confirmed, []);
  assert.equal(ctx.checking, true);
  assert.equal(timers.size, 1);
  [...timers][0]();
  current.resolve({ status: "ok" });
  await flush();
  assert.deepEqual(polls, [1, 2]);
  assert.deepEqual(confirmed, [2]);
  assert.deepEqual(saved, ["second", "jump"]);
  assert.deepEqual(errors, []);
  assert.equal(timers.size, 0);
  assert.equal(ctx.checking, false);
});

test("离开或改用订单激活后，迟到的授权和联调回执均不会提交", async () => {
  for (const dev of [true, false]) {
    const old = Promise.withResolvers();
    const commands = [];
    const { ctx, saved, timers } = setup(cmd => {
      commands.push(cmd);
      if (cmd === "paid_bind_oauth_start") return { url: "first" };
      if (cmd === "paid_bind" || cmd === "paid_bind_oauth_poll") return old.promise;
    });
    const start = ctx.startPaidBinding(dev);
    await flush();
    if (!dev) ctx.checkPaidAuthorization();
    ctx.stopPaidOauthPoll();
    old.resolve({ status: "ok" });
    await start;
    await flush();
    assert.equal(commands.includes("paid_binding_confirm"), false);
    assert.equal(commands.includes("paid_binding_cancel"), true);
    assert.deepEqual(saved, []);
    assert.equal(timers.size, 0);
  }
});

test("本机退出后等待远端回执时两个订单入口都不能按旧账号激活", async () => {
  const reply = Promise.withResolvers();
  const { ctx, notices } = setup(() => reply.promise);
  ctx.doPaidUnbind("switch");
  ctx.beginOrderClaim(false);
  ctx.beginOrderClaim(true);
  assert.equal(ctx.claim, undefined);
  assert.equal(ctx.guard, undefined);
  assert.deepEqual(notices, ["正在退出，请稍后再试", "正在退出，请稍后再试"]);
  reply.resolve();
  await flush();
  ctx.paidAfdianBound = false;
  ctx.beginOrderClaim(false);
  assert.equal(ctx.guard.kind, "order_claim");
  ctx.beginOrderClaim(true);
  assert.equal(ctx.claim, true);
});

test("本机退出清理失败时保留当前界面，不自动启动换绑", async () => {
  const { ctx, saved, notices } = setup(cmd => {
    if (cmd === "paid_unbind") throw Error("storage");
  });
  ctx.doPaidUnbind("switch");
  await flush();
  assert.deepEqual(saved, []);
  assert.deepEqual(notices, ["本机登录信息未清除，请重试退出"]);
  assert.equal(ctx.paidUnbinding.current, false);
});

test("外部浏览器打开失败仍可复制链接，授权失败显示服务给出的安全原因", async () => {
  const { ctx, notices, errors, reports } = setup(cmd => {
    if (cmd === "paid_bind_oauth_start") return { url: "test" };
    if (cmd === "open_external") throw Error("not found");
    if (cmd === "paid_bind_oauth_poll") return { status: "error", message: "授权已过期，请重新授权" };
  });
  await ctx.startPaidBinding(false);
  assert.match(notices.at(-1), /复制授权链接/);
  assert.equal(ctx.url, "test");
  ctx.checkPaidAuthorization();
  await flush();
  assert.equal(errors.at(-1), "授权已过期，请重新授权");
  assert.deepEqual(reports.map(r => r[1]), ["open_external", "oauth_rejected"]);
});

test("创作绑定被拒绝或超时，回原工作台并停掉轮询，等待页面提交再清来源", async () => {
  for (const [origin, route] of [["photo", "photo-trial"], ["video", "video"], ["depth", "depth-watchface"]]) {
    for (const timeout of [true, false]) {
      let now = 0;
      const { ctx, notices, timers } = setup(cmd => {
        if (cmd === "paid_bind_oauth_start") return { url: "test" };
        if (cmd === "paid_bind_oauth_poll") return { status: "error", message: "授权失败" };
      });
      const destinations = [];
      ctx.Date = { now: () => now };
      ctx.afterBindRef.current = origin;
      ctx.modalSentinelRef = ref(false);
      ctx.goBackOr = value => destinations.push(value);
      await ctx.startPaidBinding(false);
      if (timeout) now += 601000;
      ctx.checkPaidAuthorization();
      await flush();
      assert.deepEqual(destinations, [route]);
      assert.equal(timers.size, 0);
      assert.equal(ctx.afterBindRef.current, origin);
      assert.match(notices.at(-1), timeout ? /超时/ : /授权/);
    }
  }
});
