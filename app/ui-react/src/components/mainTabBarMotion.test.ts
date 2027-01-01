import assert from "node:assert/strict"
import test from "node:test"
import { lensOffset, lensShape, lensSpring, lensStep, lensVelocity, stepLensSpring, tabCenter, tabDrag, tabHit } from "./mainTabBarMotion.ts"

const pill = { left: 24, width: 332, padding: 6, top: 700 }
const hit = (x: number, y = 730) => tabHit(pill, x, y)

test("按下即滑，跨格先起速再减速，约 200ms 到达，帧率不改变轨迹", () => {
  for (const target of [1, 3, -3]) {
    let state: ReturnType<typeof lensStep> = { position: 0, velocity: 0 }
    const progress: number[] = []
    for (let i = 0; i < 14; i++) {
      state = lensStep(state.position, state.velocity, target, 16)
      progress.push(state.position / target)
    }
    assert(progress[0] > .05 && progress[0] < .2 && progress[1] < .4)
    assert(progress[1] - progress[0] > progress[0])
    assert(progress.every((p, i) => p <= 1 && (!i || p > progress[i - 1])))
    assert(progress[4] > .75 && progress[4] < .9 && progress[11] > .995)
    assert(progress[8] - progress[7] < progress[4] - progress[3])
    assert(Math.abs(lensStep(0, 0, target, 80).position / target - progress[4]) < 1e-10)
  }
})

test("追上后小幅横拖保持贴指，停下不震荡，突然换到远处也不闪跳", () => {
  let state: ReturnType<typeof lensStep> = { position: 0, velocity: 0 }
  for (let i = 0; i < 14; i++) state = lensStep(state.position, state.velocity, 1, 16)
  for (const target of [1.1, 1.2, 1.3, 1.2, 1.1, 1, 1, 1]) {
    state = lensStep(state.position, state.velocity, target, 16)
    assert(Math.abs(state.position - target) < .03)
  }
  assert(Math.abs(state.position - 1) < .002)
  const far = lensStep(state.position, state.velocity, 3, 16)
  assert(far.position > 1 && far.position < 1.4)
  const reverse = lensStep(far.position, far.velocity, 0, 16)
  assert(reverse.position < far.position && reverse.position > 1)
})

test("轻点按四格中心选中，点在内边距也落在最近一格", () => {
  for (const i of [0, 1, 2, 3]) {
    assert.deepEqual(hit(70 + i * 80), { index: i, position: i, pull: 0 })
  }
  assert.equal(hit(25)?.index, 0)
  assert.equal(hit(355)?.index, 3)
})

test("横划或原地长按都吸起，透镜按连续位置移动，松手按半格分界", () => {
  assert.equal(tabDrag(70, 74, false), false)
  assert.equal(tabDrag(70, 65, false), true)
  assert.equal(tabDrag(70, 70, true), true)
  assert.equal(hit(109)?.index, 0)
  assert.equal(hit(110)?.index, 1)
  assert.equal(lensOffset(hit(110)!.position), "50%")
  assert.equal(lensOffset(hit(250)!.position), "225%")
})

test("两端阻尼对称、逐步减弱，越界上限 12px，额外延展 8.5px 并压扁", () => {
  const a = hit(50)!.position
  const b = hit(30)!.position
  assert(b < a && a < 0 && a - b < -a)
  assert(Math.abs(hit(350)!.position + b - 3) < 1e-10)
  assert(hit(-32)!.position > -12 / 80 && hit(-32)!.position < -10 / 80)
  assert(hit(412)!.position < 3 + 12 / 80)
  const edge = hit(-32)!.pull
  assert(edge > hit(30)!.pull && edge < 1)
  assert(Math.abs(edge - hit(412)!.pull) < 1e-10)
  assert(Math.abs(-hit(-32)!.position * 80 - 12 * edge) < 1e-10)
  assert(Math.abs((hit(412)!.position - 3) * 80 - 12 * edge) < 1e-10)
  const extra = lensShape(0, edge).left * 2 - lensShape(0, 0).left * 2
  assert(Math.abs(extra - 8.5 * edge) < 1e-10)
  assert.equal(lensShape(0, 1).left * 2 - lensShape(0, 0).left * 2, 8.5)
  assert.equal(lensShape(0, 0).y - lensShape(0, 1).y, 2)
})

test("靠近新格中心只弹一次，交界抖动和同格重新靠近不触发，滑回原格可再弹", () => {
  let center = 0
  const entered: number[] = []
  for (const position of [.48, .51, .49, .74, .86, 1, 1.25, 1.08, .48, .52, .26, .12]) {
    const next = tabCenter(position, center)
    if (next !== center) entered.push(next)
    center = next
  }
  assert.deepEqual(entered, [1, 0])
})

test("快速跨格只弹实际抵达的中心，边缘阻尼不产生额外目标", () => {
  assert.equal(tabCenter(2.1, 0), 2)
  assert.equal(tabCenter(hit(-32)!.position, 2), 0)
  assert.equal(tabCenter(hit(412)!.position, 0), 3)
  assert.equal(tabCenter(hit(412)!.position, 3), 3)
})

test("左右和上方留缓冲，下方包含安全区，上划取消后拉回可继续选", () => {
  assert.equal(hit(-32)?.index, 0)
  assert.equal(hit(412)?.index, 3)
  assert.equal(hit(-33), null)
  assert.equal(hit(413), null)
  assert.equal(hit(150, 604)?.index, 1)
  assert.equal(hit(150, 603), null)
  assert.equal(hit(230, 650)?.index, 2)
  assert.equal(hit(230, 850)?.index, 2)
})

test("速度逐渐建立，与帧率无关，停指自然衰减且短促反向不突变", () => {
  const first = lensVelocity(0, 32, 16)
  const next = lensVelocity(first, 32, 16)
  assert(first > 1.2 && first < 1.3 && first < next && next < 2)
  assert(Math.abs(next - lensVelocity(0, 64, 32)) < 1e-10)
  assert.equal(lensVelocity(next, 100, 0), next)
  assert(lensVelocity(next, -10, 5) > 0)
  assert(lensVelocity(next, -100, 50) < 0)
  assert(lensVelocity(0, 500, 1) < .23)
  const paused = lensVelocity(next, 0, 48)
  assert(paused > 0 && paused < .1)
  assert(lensVelocity(paused, 0, 350) < .001)
})

test("握持浮起 3.75px，普通横拖即可明显拉长、收腰，向前探出且反向对称", () => {
  const rest = lensShape(0, 0)
  assert.deepEqual(rest, { left: 3.75, right: 3.75, y: 3.75 })
  for (const speed of [.25, .4, .5, .6, 2, 100]) {
    const fast = lensShape(speed, 0)
    const reverse = lensShape(-speed, 0)
    assert(fast.right > fast.left && fast.left > rest.left)
    assert.deepEqual(reverse, { left: fast.right, right: fast.left, y: fast.y })
    const extra = fast.left + fast.right - rest.left - rest.right
    assert(extra > 11 && extra <= 17 && fast.y >= -4 && fast.y < 0)
    if (speed >= .4) {
      assert(extra > 13.9 && (fast.right - fast.left) / 2 > 2.45)
      assert(2 * (rest.y - fast.y) > 12.6)
    }
  }
})

test("普通拖动急停会短暂鼓圆，随后精确休眠，低帧率下也不发散", () => {
  for (const dt of [8, 16, 32]) {
    const rest = lensShape(0, 0)
    const spring = lensSpring(rest)
    let speed = 0
    for (let t = 0; t < 240; t += dt) {
      speed = lensVelocity(speed, .5 * dt, dt)
      stepLensSpring(spring, lensShape(speed, 0), dt)
    }
    assert(spring.shape.left + spring.shape.right > 22 && spring.shape.y < -3)
    let peak = 0, narrowest = Infinity, settled = false
    for (let t = 0; t < 350 && !settled; t += dt) {
      speed = lensVelocity(speed, 0, dt)
      if (speed < .002) speed = 0
      settled = stepLensSpring(spring, lensShape(speed, 0), dt)
      peak = Math.max(peak, spring.shape.y)
      narrowest = Math.min(narrowest, spring.shape.left + spring.shape.right)
      if (t > 180) assert(Math.abs(spring.shape.y - rest.y) < .15)
    }
    assert(peak > 4.1 && peak < 4.6 && narrowest > 6 && narrowest < 7)
    assert(settled)
    assert.deepEqual(spring, lensSpring(rest))
  }
})

test("弹簧折返继承速度，同一段时间拆帧不改变形状", () => {
  const initial = lensShape(0, 0)
  const a = lensSpring(initial), b = lensSpring(initial)
  const forward = lensShape(.6, 0)
  stepLensSpring(a, forward, 32)
  stepLensSpring(b, forward, 16)
  stepLensSpring(b, forward, 16)
  assert(Math.abs(a.shape.right - b.shape.right) < 1e-10)
  const reverse = lensShape(-.6, 0)
  const oldRight = a.shape.right
  stepLensSpring(a, reverse, 4)
  assert(a.shape.right > oldRight)
  stepLensSpring(a, reverse, 70)
  assert(a.shape.left > a.shape.right)
})
