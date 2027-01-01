export const holdDelay = 140
export const tabCount = 4

type Pill = { left: number; top: number; width: number; padding: number }

export function tabHit(pill: Pill, x: number, y: number) {
  // 捕获后允许滑到导航条下方（包括系统安全区），上方和左右留出拇指活动空间。
  if (y < pill.top - 96 || x < pill.left - 56 || x > pill.left + pill.width + 56) return null
  const slot = (pill.width - 2 * pill.padding) / tabCount
  const raw = (x - pill.left - pill.padding) / slot - .5
  const clamped = Math.max(0, Math.min(tabCount - 1, raw))
  const beyond = (raw - clamped) * slot
  const edge = beyond / (Math.abs(beyond) + 19)
  return { index: Math.round(clamped), position: clamped + edge * 12 / slot, pull: Math.abs(edge) }
}

export function tabDrag(startX: number, x: number, held: boolean) {
  return held || Math.abs(x - startX) >= 5
}

// 只在进入新格中央 40% 时换目标。未抵达另一个中心前，往返抖动不重复轻弹。
export function tabCenter(position: number, previous: number) {
  const nearest = Math.round(position)
  return Math.abs(position - nearest) <= .2 ? Math.max(0, Math.min(tabCount - 1, nearest)) : previous
}

// 镜片与内部整排蓝色图文都以一格为基准，反向等距移动，保持图文在原位。
export function lensOffset(position: number) {
  return `${position * 100}%`
}

// 按下和大跨度追赶用临界阻尼的解析解，速度以格/ms 计。换向时不越过指尖。
// 追上后用 null 表示贴指跟随，直到下一次大幅跨格。按住时轻微抖动不会打断滑行。
export function lensStep(position: number, velocity: number | null, target: number, elapsed: number) {
  const distance = target - position
  if (elapsed <= 0) return { position, velocity }
  if (Math.abs(distance) <= (velocity === null ? 1 : .02)) {
    return { position: target - distance * Math.exp(-elapsed / 10), velocity: null }
  }
  const rate = 1 / 25
  const decay = Math.exp(-elapsed * rate)
  const toward = Math.max(0, Math.min(rate, (velocity ?? 0) / distance))
  const acceleration = rate - toward
  return {
    position: target - distance * (1 + acceleration * elapsed) * decay,
    velocity: distance * (toward + rate * acceleration * elapsed) * decay,
  }
}

// 贝塞尔首段斜率 y/x 对应松手时的速度。点在格内偏侧时也只向格心收稳，不冲过头。
export function tapTravel(distance: number, velocity: number | null) {
  const duration = 170
  const x = .18
  const slope = distance ? (velocity ?? 0) * duration / distance : 0
  const y = Math.max(0, Math.min(1, x * slope))
  return `${duration}ms cubic-bezier(${x}, ${y}, .28, 1)`
}

// 一帧内只采一次净位移。用实际帧间隔计算权重，停指时同一条曲线自然衰减。
export function lensVelocity(previous: number, distance: number, elapsed: number) {
  if (elapsed <= 0) return previous
  const speed = Math.max(-3.6, Math.min(3.6, distance / elapsed))
  return previous + (speed - previous) * (1 - Math.exp(-elapsed / 16))
}

export function lensShape(speed: number, pull: number, lift = 1) {
  // 拇指慢拖时提前起形，快速甩动时平滑饱和。前后缘的偏移等量反向，不改变总宽。
  const flow = Math.tanh(speed / .46 + .3 * Math.tanh(speed / .2))
  const stretch = Math.abs(flow)
  const width = 3.75 + 8.5 * stretch + 4.25 * pull
  return {
    left: (width - 3 * flow) * lift,
    right: (width + 3 * flow) * lift,
    y: (3.75 - 7.75 * stretch - 2 * pull) * lift,
  }
}

type Shape = ReturnType<typeof lensShape>

export function lensSpring(shape: Shape) {
  return { shape: { ...shape }, velocity: { left: 0, right: 0, y: 0 } }
}

// 形变独立于跟指位置。欠阻尼解析解保留各边速度，急停后允许回圆略过头。
const frequency = .046 // rad/ms
const damping = .56 * frequency
const oscillation = Math.sqrt(frequency ** 2 - damping ** 2)

export function stepLensSpring(spring: ReturnType<typeof lensSpring>, target: Shape, elapsed: number) {
  const decay = Math.exp(-damping * elapsed)
  const cos = decay * Math.cos(oscillation * elapsed)
  const sin = decay * Math.sin(oscillation * elapsed) / oscillation
  let settled = true
  for (const edge of ["left", "right", "y"] as const) {
    const distance = spring.shape[edge] - target[edge]
    const speed = spring.velocity[edge]
    const offset = distance * cos + (speed + damping * distance) * sin
    const next = speed * cos - (frequency ** 2 * distance + damping * speed) * sin
    spring.shape[edge] = target[edge] + offset
    spring.velocity[edge] = next
    if (Math.abs(offset) > .01 || Math.abs(next) > .0005) settled = false
  }
  if (settled) {
    spring.shape = { ...target }
    spring.velocity = { left: 0, right: 0, y: 0 }
  }
  return settled
}
