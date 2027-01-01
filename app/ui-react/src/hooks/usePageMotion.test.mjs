import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { tabDirection, transitionPage } from "./usePageMotion.ts"

test("主标签保留原节奏，普通页和工作台共用短距进退与错峰淡化", () => {
  const css = readFileSync(new URL("../index.css", import.meta.url), "utf8")
  assert.match(css, /--pf-page-curve: cubic-bezier\(\.28,\.76,\.28,1\)/)
  for (const [name, ms] of [["tab-slide", 260], ["push", 280], ["pop", 250]]) {
    assert.deepEqual(css.match(new RegExp("--pf-" + name + ":[^;]+", "g")), [
      `--pf-${name}: ${ms}ms var(--pf-page-curve)`,
    ])
  }
  for (const [name, x] of [["Enter", 20], ["Exit", 20], ["Recede", -10], ["Reveal", -10]]) {
    const frames = css.split("@keyframes page" + name + " ")[1].split("@keyframes")[0]
    assert.ok(frames.includes(`translateX(${x}%)`))
  }
  assert.match(css, /@keyframes pageFadeOut[^@]*38%, to \{ opacity: 0/)
  assert.match(css, /@keyframes pageFadeIn[^@]*from, 20% \{ opacity: 0/)
  for (const [name, fade] of [["Enter", "In"], ["Exit", "Out"]]) {
    const frames = css.split("@keyframes pfTab" + name + " {")[1].split("\n  }")[0]
    assert.doesNotMatch(frames, /opacity/)
    assert.ok(css.includes(`animation: pfTab${name} var(--pf-tab-slide) both, pageFade${fade} var(--pf-tab-slide) both;`))
  }
  assert.doesNotMatch(css, /pageShade|pageUnshade|--pf-edge:/)
})

test("原生插件同曲线短距进退，取消入场保留位置与透明度，等宿主准备好再退出", () => {
  const source = readFileSync(new URL("../../../src-tauri/plugins/pluginwebview/android/src/main/java/com/wristry/pluginwebview/PluginWebViewPlugin.kt", import.meta.url), "utf8")
  assert.match(source, /PathInterpolator\(0\.28f, 0\.76f, 0\.28f, 1f\)/)
  assert.match(source, /enterMs = 280L/)
  assert.match(source, /exitMs = 250L/)
  assert.match(source, /v\.translationX = v\.width \* 0\.2f/)
  const closing = source.split("private fun beginExit(")[1].split("private fun startExit(")[0]
  assert.match(closing, /animate\(\)\?\.cancel\(\)/)
  assert.match(closing, /contentFade\?\.cancel\(\)/)
  assert.doesNotMatch(closing, /\.(translationX|alpha)\s*=/)
  assert.match(source, /"host-exit-ready" -> activity\.runOnUiThread \{ startExit\(\) \}/)
  assert.match(source, /View\.ALPHA, root\.alpha, 0f/)
  assert.match(source, /translationX\(root\.width \* 0\.2f\)\.setDuration\(exitMs\)/)
})

test("主标签按固定顺序双向切换，重复点击没有方向", () => {
  const tabs = ["home", "market", "manage", "settings"]
  tabs.forEach((from, i) => tabs.forEach((to, j) => {
    assert.equal(tabDirection(from, to), Math.sign(j - i))
  }))
})

function browser(t) {
  const media = { matches: false }
  globalThis.window = { matchMedia: () => media }
  globalThis.document = { hidden: false, startViewTransition: () => assert.fail("不应创建整屏快照") }
  t.after(() => {
    delete globalThis.window
    delete globalThis.document
  })
  return media
}

test("普通子页进退同步提交一次，浏览器支持快照时也只走真实双页", t => {
  browser(t)
  const seen = []
  for (const kind of ["forward", "back"]) transitionPage(kind, animate => seen.push(animate))
  assert.deepEqual(seen, [true, true])
})

test("连续导航按请求顺序提交，不留异步任务覆盖最新目标", async t => {
  browser(t)
  const seen = []
  transitionPage("forward", () => seen.push("old"))
  transitionPage("back", () => seen.push("latest"))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(seen, ["old", "latest"])
})

test("原生窗口静默返回和主标签切换都不启动宿主侧滑", t => {
  browser(t)
  const seen = []
  for (const kind of ["instant", "tab"]) transitionPage(kind, animate => seen.push(animate))
  assert.deepEqual(seen, [false, false])
})

test("减少动态效果或切到后台时进退直接完成", t => {
  const media = browser(t)
  const seen = []
  media.matches = true
  transitionPage("forward", animate => seen.push(animate))
  media.matches = false
  document.hidden = true
  transitionPage("back", animate => seen.push(animate))
  assert.deepEqual(seen, [false, false])
})
