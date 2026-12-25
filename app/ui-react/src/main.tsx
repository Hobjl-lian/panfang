import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import './theme.css'
import './type.css'
import { applyTheme, readThemeMode } from './theme'
import { applyFontSize, readFontSizeMode } from './font'
import { invoke } from './tauri'

function captureRuntimeError(kind: string, reason: unknown, context?: string): Promise<unknown> {
  const error = reason instanceof Error ? reason : null
  const message = error?.message || (typeof reason === 'string' ? reason : kind)
  const stack = [error?.stack, context].filter(Boolean).join('\n')
    .replace(/(?:https?|tauri|asset):\/\/[^\s()]*\/(assets\/[a-zA-Z0-9_.-]+\.js:\d+:\d+)/g, '$1')
  return invoke?.('diag_ui_error', {
    kind,
    message: message.slice(0, 1600),
    stack: stack.slice(0, 4000),
  }).catch(() => undefined) ?? Promise.resolve()
}

window.addEventListener('error', (event) => {
  void captureRuntimeError('window_error', event.error ?? event.message)
})
window.addEventListener('unhandledrejection', (event) => {
  void captureRuntimeError('unhandled_rejection', event.reason)
})

// 必须在首帧渲染前落到 <html> 上：晚一步就会先闪一帧浅色（深色系统下尤其刺眼）
applyTheme(readThemeMode())
// 字号档位同理：首帧前落盘，否则会先闪一下标准字号
applyFontSize(readFontSizeMode())

/**
 * 渲染期异常兜底：React 会卸载整棵树 → 买家只看到白屏，只能杀进程。
 * 这里给一个能照做的出口（重新打开 = 重载页面，页面栈会退回安全位置）。
 */
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { err: Error | null; exportFailed: boolean }> {
  state = { err: null as Error | null, exportFailed: false }
  private capture: Promise<unknown> = Promise.resolve()
  private exporting = false
  static getDerivedStateFromError(err: Error) {
    return { err }
  }
  componentDidCatch(err: Error, info: React.ErrorInfo) {
    console.error('[ui] 渲染异常', err)
    this.capture = captureRuntimeError('react_render', err, info.componentStack ?? undefined)
  }
  render() {
    if (!this.state.err) return this.props.children
    const invokeNative = invoke
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 14,
          padding: 28,
          background: 'var(--pf-page)',
          color: 'var(--pf-ink)',
          fontFamily: "-apple-system, 'PingFang SC', sans-serif",
        }}
      >
        <div style={{ fontSize: 'var(--pf-fs-16)', fontWeight: 600 }}>页面出了点问题</div>
        <div style={{ fontSize: 'var(--pf-fs-13)', color: 'var(--pf-i-60)', textAlign: 'center', lineHeight: 1.7 }}>
          请先重新加载页面，仍有问题可导出诊断包。
        </div>
        <button aria-label="重新打开"
          onClick={() => {
            this.setState({ err: null })
            location.reload()
          }}
          className="w-full max-w-xs min-h-11 rounded-full bg-[var(--pf-primary-solid)] text-white pf-fs-16 font-semibold"
        >
          重载
        </button>
        {invokeNative && <>
          {this.state.exportFailed && <p role="alert" className="pf-note">导出失败，请检查可用空间后重新导出。</p>}
          <button aria-label={this.state.exportFailed ? "重新导出" : "导出诊断包"} className="w-full max-w-xs min-h-11 rounded-full bg-[var(--pf-bg-5)] pf-fs-16 font-semibold" onClick={async () => {
            if (this.exporting) return
            this.exporting = true
            this.setState({ exportFailed: false })
            try {
              await this.capture
              const { path } = await invokeNative('diag_export', { extra: { scene: 'crash' } })
              await invokeNative('diag_share', { path })
            } catch {
              this.setState({ exportFailed: true })
            } finally {
              this.exporting = false
            }
          }}>
            {this.state.exportFailed ? '重新导出' : '导出'}
          </button>
        </>}
      </div>
    )
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
)
