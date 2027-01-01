import type { GenParams } from "../tauri"

type PhotoDraft = {
  styleIndex: number
  picks: Record<string, Record<number, number>>
  editor: {
    layers: { full: string }[]
    params: GenParams[]
    color: number | null
    solidModes: boolean[]
  }
}

// 不序列化照片。只比较原图和影响成品的选择，预览缓存、焦点、展开状态不算改动。
function selections(picks: PhotoDraft["picks"]) {
  return Object.entries(picks).flatMap(([style, slots]) =>
    Object.entries(slots).filter(([, option]) => option !== 0)
      .map(([slot, option]) => [style, slot, option].join("/"))
  ).sort().join(",")
}

export function photoChanged(saved: PhotoDraft, draft: PhotoDraft) {
  const a = saved.editor, b = draft.editor
  if (saved.styleIndex !== draft.styleIndex || selections(saved.picks) !== selections(draft.picks)) return true
  if (a.color !== b.color || a.layers.length !== b.layers.length ||
      a.layers.some((layer, i) => layer.full !== b.layers[i].full)) return true
  return a.solidModes.some((mode, i) => mode !== b.solidModes[i]) ||
    a.params.some((params, i) => {
      const next = b.params[i]
      return !next || params.scale !== next.scale || params.rotation !== next.rotation ||
        params.darken !== next.darken || params.blur !== next.blur ||
        !!params.flipX !== !!next.flipX || !!params.flipY !== !!next.flipY ||
        (params.dx ?? 0) !== (next.dx ?? 0) || (params.dy ?? 0) !== (next.dy ?? 0) ||
        params.fill?.toUpperCase() !== next.fill?.toUpperCase()
    })
}

export function photoBackTarget(state: {
  busy: boolean
  detail: boolean
  editing: boolean
  dirty: boolean
  fromDetail: boolean
}) {
  if (state.busy) return "wait"
  if (state.detail) return "source"
  if (state.editing) return "panel"
  if (state.dirty) return "confirm"
  return state.fromDetail ? "detail" : "source"
}
