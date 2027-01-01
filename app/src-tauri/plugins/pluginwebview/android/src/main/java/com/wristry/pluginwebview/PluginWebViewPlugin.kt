package com.wristry.pluginwebview

import android.annotation.SuppressLint
import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.app.Activity
import android.app.Dialog
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.doOnLayout
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.view.animation.PathInterpolator
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.window.BackEvent
import android.window.OnBackAnimationCallback
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.RequiresApi
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.security.SecureRandom
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

@InvokeArg
class SafeAreaArgs {
    var top: Double = 0.0
    var right: Double = 0.0
    var bottom: Double = 0.0
    var left: Double = 0.0
}

@InvokeArg
class OpenPluginWebViewArgs {
    lateinit var sessionId: String
    lateinit var pluginId: String
    var generation: Long = 0L
    lateinit var html: String
    var title: String = ""
    var theme: String? = null
    var safeArea: SafeAreaArgs = SafeAreaArgs()
    lateinit var onEvent: Channel
}

@InvokeArg
class ClosePluginWebViewArgs {
    lateinit var sessionId: String
}

@InvokeArg
class PostWebResponseArgs {
    lateinit var sessionId: String
    lateinit var requestId: String
    var ok: Boolean = false
    lateinit var payload: String
}

@InvokeArg
class ConfirmPermissionArgs {
    lateinit var sessionId: String
    lateinit var pluginName: String
    lateinit var permissionName: String
    lateinit var permissionDesc: String
    var canRemember: Boolean = false
    var grantScope: String? = null
    var targetName: String? = null
    var highRisk: Boolean = false
}

@InvokeArg
class HostConfirmationArgs {
    lateinit var requestId: String
    var active: Boolean = false
}

private fun Invoke.resolvePermission(granted: Boolean, remember: Boolean, reason: String? = null) {
    resolve(JSObject().apply {
        put("supported", true)
        put("granted", granted)
        put("remember", granted && remember)
        if (reason != null) put("reason", reason)
    })
}

@InvokeArg
class PostWebEventArgs {
    lateinit var sessionId: String
    lateinit var eventType: String
    var payload: String = "null"
}

@InvokeArg
class UpdateSafeAreaArgs {
    lateinit var sessionId: String
    var theme: String? = null
    var safeArea: SafeAreaArgs = SafeAreaArgs()
}

@InvokeArg
class StageAbpUriArgs {
    lateinit var uri: String
}

@InvokeArg
class CleanupStagedAbpArgs {
    lateinit var path: String
}

/**
 * 盘坊 API 5 独立无 Tauri IPC 隔离 WebView 原生插件（Android）。
 *
 * 隔离架构：
 * 1. 创建完全独立于 Tauri 主 WebView 的 `android.webkit.WebView` 实例（宿主 Dialog 承载），
 *    绝不挂载任何 Tauri IPC / `__TAURI__` / `__TAURI_INTERNALS__` / `window.ipc`。
 * 2. WebView 顶层仅加载内存虚拟宿主页 `https://plugin.wristry.local/__host__.html`，
 *    由其承载 `<iframe sandbox="allow-scripts" src="https://plugin.wristry.local/index.html">`：
 *    - 插件运行在 opaque origin (`null`) 沙盒内，原生 `WebViewCompat.addWebMessageListener`
 *      （仅限 `https://plugin.wristry.local` 且 `isMainFrame == true`）对插件完全不可见；
 *    - 完整支持 `@astrobox/plugin-v5` 的 `window.parent !== window`、`MessageChannel` / `MessagePort`
 *      握手（`ready` -> `connect` -> `connected` -> `ready`）、并发 8 与 256 KiB payload 校验。
 * 3. `shouldInterceptRequest` 严格白名单放行虚拟入口并附带独立 CSP 响应头，其余一切请求全部 403；
 *    `shouldOverrideUrlLoading` 拦截一切顶层与非初始子帧导航劫持；`WebChromeClient` 拒绝一切弹窗与权限请求。
 */
@TauriPlugin
class PluginWebViewPlugin(private val activity: Activity) : Plugin(activity) {

    private val sessionLock = Any()
    @Volatile
    private var activeSession: IsolatedWebViewSession? = null

    private val hostConfirmations = mutableSetOf<String>()

    override fun onDestroy(activity: AppCompatActivity) {
        if (activity !== this.activity) return
        val session = synchronized(sessionLock) {
            activeSession.also { activeSession = null }
        }
        session?.destroyNow("activity_destroyed")
        super.onDestroy(activity)
    }

    @Command
    fun showHostConfirmation(invoke: Invoke) {
        val args = invoke.parseArgs(HostConfirmationArgs::class.java)
        activity.runOnUiThread {
            try {
                if (args.active) hostConfirmations.add(args.requestId)
                else hostConfirmations.remove(args.requestId)
                activeSession?.setHostConfirming(hostConfirmations.isNotEmpty())
                invoke.resolve()
            } catch (_: Exception) {
                invoke.reject("host_confirmation_failed")
            }
        }
    }

    @Command
    fun open(invoke: Invoke) {
        val args = invoke.parseArgs(OpenPluginWebViewArgs::class.java)
        val htmlBytes = args.html.toByteArray(Charsets.UTF_8)
        if (args.sessionId.isEmpty() || args.pluginId.isEmpty() || htmlBytes.isEmpty()) {
            invoke.reject("invalid_open_arguments")
            return
        }
        if (htmlBytes.size > MAX_HTML_BYTES) {
            invoke.reject("html_too_large")
            return
        }
        if (!isValidSafeArea(args.safeArea)) {
            invoke.reject("invalid_safe_area")
            return
        }

        val session = IsolatedWebViewSession(
            activity = activity,
            sessionId = args.sessionId,
            pluginId = args.pluginId,
            generation = args.generation,
            rawPluginHtml = args.html,
            initialTitle = truncateCodePoints(args.title, MAX_TITLE_CHARS),
            initialTheme = args.theme,
            initialSafeArea = SafeAreaArgs(), // 系统栏由外框避让，插件视口内无需再次留白。
            onEvent = args.onEvent,
            onDestroyed = { closed ->
                synchronized(sessionLock) {
                    if (activeSession === closed) {
                        activeSession = null
                    }
                }
            },
        )

        val previous: IsolatedWebViewSession?
        synchronized(sessionLock) {
            previous = activeSession
            activeSession = session
        }

        activity.runOnUiThread {
            try {
                // 热更新或新开会话前先强制销毁旧 WebView 实例与原生桥，确保零泄漏。
                previous?.destroyNow("replaced_by_new_session")
                // 若在 UI 线程排队期间已被 close() 或更新的 open() 取代/销毁，绝不创建幽灵 WebView。
                val stillActive = synchronized(sessionLock) { activeSession === session }
                if (!stillActive || session.isDisposed() || activity.isFinishing || activity.isDestroyed) {
                    session.destroyNow("cancelled_before_open")
                    invoke.resolve()
                    return@runOnUiThread
                }
                session.openOnUiThread()
                if (hostConfirmations.isNotEmpty()) session.setHostConfirming(true)
                invoke.resolve()
            } catch (err: Exception) {
                synchronized(sessionLock) {
                    if (activeSession === session) {
                        activeSession = null
                    }
                }
                runCatching { session.destroyNow("open_failed") }
                invoke.reject(err.message ?: "failed_to_open_plugin_webview")
            }
        }
    }

    @Command
    fun close(invoke: Invoke) {
        val args = invoke.parseArgs(ClosePluginWebViewArgs::class.java)
        val target: IsolatedWebViewSession?
        synchronized(sessionLock) {
            val cur = activeSession
            if (cur != null && cur.sessionId == args.sessionId) {
                target = cur
                activeSession = null
            } else {
                target = null
            }
        }
        if (target != null) {
            activity.runOnUiThread {
                target.destroyNow("host_requested_close")
                invoke.resolve()
            }
        } else {
            invoke.resolve()
        }
    }

    @Command
    fun postResponse(invoke: Invoke) {
        val args = invoke.parseArgs(PostWebResponseArgs::class.java)
        val payloadBytes = args.payload.toByteArray(Charsets.UTF_8)
        if (payloadBytes.size > MAX_PAYLOAD_BYTES) {
            invoke.reject("payload_exceeds_256kib")
            return
        }
        val session = activeSession
        if (session == null || session.sessionId != args.sessionId) {
            invoke.reject("session_not_found")
            return
        }
        session.postResponse(args.requestId, args.ok, args.payload)
        invoke.resolve()
    }

    @Command
    fun confirmPermission(invoke: Invoke) {
        val args = invoke.parseArgs(ConfirmPermissionArgs::class.java)
        activity.runOnUiThread {
            val session = activeSession
            if (session == null || args.sessionId != session.sessionId) {
                invoke.resolvePermission(false, false, "session_closed")
                return@runOnUiThread
            }
            session.confirmPermission(args, invoke)
        }
    }

    @Command
    fun postEvent(invoke: Invoke) {
        val args = invoke.parseArgs(PostWebEventArgs::class.java)
        val session = activeSession
        if (session == null || session.sessionId != args.sessionId) {
            invoke.reject("session_not_found")
            return
        }
        try {
            session.postEvent(args.eventType, args.payload)
            invoke.resolve()
        } catch (err: Exception) {
            invoke.reject(err.message ?: "invalid_event_payload")
        }
    }

    @Command
    fun updateSafeArea(invoke: Invoke) {
        val args = invoke.parseArgs(UpdateSafeAreaArgs::class.java)
        if (!isValidSafeArea(args.safeArea)) {
            invoke.reject("invalid_safe_area")
            return
        }
        val session = activeSession
        if (session == null || session.sessionId != args.sessionId) {
            invoke.reject("session_not_found")
            return
        }
        session.updateSafeArea(SafeAreaArgs())
        activity.runOnUiThread { session.updateTheme(args.theme) }
        invoke.resolve()
    }

    @Command
    fun stageAbpUri(invoke: Invoke) {
        val args = invoke.parseArgs(StageAbpUriArgs::class.java)
        val rawUri = args.uri.trim()
        if (rawUri.isEmpty() || rawUri.any { it.isISOControl() }) {
            invoke.reject("invalid_abp_uri")
            return
        }

        ioExecutor.execute {
            try {
                val stagingDir = File(activity.cacheDir, ABP_STAGING_DIR_NAME)
                pruneExpiredStagingFiles(stagingDir)

                if (rawUri.startsWith("content://", ignoreCase = true)) {
                    val result = stageContentUri(rawUri, stagingDir)
                    invoke.resolve(result)
                } else {
                    val result = stageLocalFileUri(rawUri)
                    invoke.resolve(result)
                }
            } catch (err: Exception) {
                invoke.reject(err.message ?: "failed_to_stage_abp_uri")
            }
        }
    }

    @Command
    fun cleanupStagedAbp(invoke: Invoke) {
        val args = invoke.parseArgs(CleanupStagedAbpArgs::class.java)
        val rawPath = args.path.trim()
        if (rawPath.isEmpty() || rawPath.any { it.isISOControl() }) {
            invoke.reject("invalid_cleanup_path")
            return
        }

        ioExecutor.execute {
            try {
                val stagingDir = File(activity.cacheDir, ABP_STAGING_DIR_NAME)
                val canonicalStaging = stagingDir.canonicalFile
                val stagingPrefix = canonicalStaging.path.let {
                    if (it.endsWith(File.separator)) it else it + File.separator
                }

                // 显式拒绝路径穿越段（..），无论目标文件是否存在。
                val rawSegments = rawPath.split('/', '\\')
                if (rawSegments.any { it == ".." }) {
                    invoke.reject("refused_path_traversal_outside_staging")
                    return@execute
                }

                val targetFile = File(rawPath)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                    runCatching { Files.isSymbolicLink(targetFile.toPath()) }.getOrDefault(false)
                ) {
                    invoke.reject("refused_symlink_in_staging")
                    return@execute
                }

                val canonicalTarget = targetFile.canonicalFile
                if (!canonicalTarget.path.startsWith(stagingPrefix) || canonicalTarget == canonicalStaging) {
                    invoke.reject("refused_path_outside_staging")
                    return@execute
                }

                if (canonicalTarget.isDirectory) {
                    invoke.reject("refused_directory_in_staging")
                    return@execute
                }

                val removed = if (canonicalTarget.exists()) canonicalTarget.delete() else false
                invoke.resolve(
                    JSObject().apply {
                        put("removed", removed)
                    },
                )
            } catch (err: Exception) {
                invoke.reject(err.message ?: "failed_to_cleanup_staged_abp")
            }
        }
    }

    private fun pruneExpiredStagingFiles(stagingDir: File) {
        if (!stagingDir.isDirectory) return
        val cutoff = System.currentTimeMillis() - STAGING_ORPHAN_MAX_AGE_MS
        val children = stagingDir.listFiles() ?: return
        for (child in children) {
            if (child.isFile && child.lastModified() in 1 until cutoff) {
                runCatching { child.delete() }
            }
        }
    }

    private fun stageContentUri(rawUri: String, stagingDir: File): JSObject {
        val parsedUri = Uri.parse(rawUri)
        var displayName = "plugin.abp"
        var reportedSize: Long? = null

        runCatching {
            activity.contentResolver.query(
                parsedUri,
                arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
                null,
                null,
                null,
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (nameIdx >= 0 && !cursor.isNull(nameIdx)) {
                        val cleaned = sanitizeDisplayName(cursor.getString(nameIdx))
                        if (cleaned.isNotEmpty()) {
                            displayName = cleaned
                        }
                    }
                    val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                        reportedSize = cursor.getLong(sizeIdx)
                    }
                }
            }
        }

        val knownSize = reportedSize
        if (knownSize != null && knownSize > MAX_ABP_FILE_BYTES) {
            throw IllegalStateException(
                "插件包超过 128 MiB 上限（${knownSize} 字节 > ${MAX_ABP_FILE_BYTES} 字节）",
            )
        }

        if (!stagingDir.exists() && !stagingDir.mkdirs()) {
            throw IllegalStateException("无法创建插件导入暂存目录")
        }
        if (!stagingDir.isDirectory) {
            throw IllegalStateException("插件导入暂存路径不是有效目录")
        }

        val targetFile = File(stagingDir, "${UUID.randomUUID()}.abp")
        val input = activity.contentResolver.openInputStream(parsedUri)
            ?: throw IllegalStateException("无法打开所选文件内容流，请重新选择 .abp 文件")

        var totalBytes = 0L
        var completed = false
        try {
            input.use { ins ->
                FileOutputStream(targetFile).use { outs ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val read = ins.read(buffer)
                        if (read < 0) break
                        if (read == 0) continue
                        totalBytes += read.toLong()
                        if (totalBytes > MAX_ABP_FILE_BYTES) {
                            throw IllegalStateException(
                                "插件包超过 128 MiB 硬上限（已中止复制并清理临时文件）",
                            )
                        }
                        outs.write(buffer, 0, read)
                    }
                    outs.flush()
                }
            }
            if (totalBytes <= 0L) {
                throw IllegalStateException("所选插件文件为空（0 字节）")
            }
            completed = true
        } finally {
            if (!completed) {
                runCatching { targetFile.delete() }
            }
        }

        return JSObject().apply {
            put("path", targetFile.absolutePath)
            put("fileName", displayName)
            put("size", totalBytes)
            put("temporary", true)
        }
    }

    private fun stageLocalFileUri(rawUri: String): JSObject {
        val localPath = if (rawUri.startsWith("file://", ignoreCase = true) || rawUri.startsWith("file:", ignoreCase = true)) {
            val parsed = Uri.parse(rawUri)
            val host = parsed.host
            if (!host.isNullOrEmpty() && !host.equals("localhost", ignoreCase = true)) {
                throw IllegalArgumentException("不支持远程 file:// 主机：$host")
            }
            parsed.path?.takeIf { it.isNotBlank() }
                ?: throw IllegalArgumentException("无效的 file:// URI：$rawUri")
        } else if (rawUri.contains("://")) {
            throw IllegalArgumentException("不支持的文件 URI 协议：$rawUri")
        } else {
            rawUri
        }

        val file = File(localPath)
        if (!file.exists() || !file.isFile) {
            throw IllegalArgumentException("所选文件不存在或不是普通文件")
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            runCatching { Files.isSymbolicLink(file.toPath()) }.getOrDefault(false)
        ) {
            throw IllegalArgumentException("不支持直接导入符号链接文件")
        }

        val size = file.length()
        if (size <= 0L) {
            throw IllegalStateException("所选插件文件为空（0 字节）")
        }
        if (size > MAX_ABP_FILE_BYTES) {
            throw IllegalStateException(
                "插件包超过 128 MiB 上限（${size} 字节 > ${MAX_ABP_FILE_BYTES} 字节）",
            )
        }

        return JSObject().apply {
            put("path", file.absolutePath)
            put("fileName", sanitizeDisplayName(file.name).ifEmpty { "plugin.abp" })
            put("size", size)
            put("temporary", false)
        }
    }

    companion object {
        internal const val PROTOCOL_VERSION = 5
        internal const val MAX_PAYLOAD_BYTES = 256 * 1024
        internal const val MAX_HTML_BYTES = 8 * 1024 * 1024
        internal const val MAX_ABP_FILE_BYTES = 128L * 1024L * 1024L
        internal const val ABP_STAGING_DIR_NAME = "plugin-import-staging"
        internal const val STAGING_ORPHAN_MAX_AGE_MS = 24L * 60L * 60L * 1000L
        internal const val MAX_TITLE_CHARS = 120
        internal const val MAX_CONCURRENT_RPC = 8

        private val ioExecutor = Executors.newCachedThreadPool()

        internal fun sanitizeDisplayName(raw: String?): String {
            if (raw.isNullOrBlank()) return ""
            val cleaned = buildString {
                for (ch in raw.trim()) {
                    if (!ch.isISOControl() && ch != '/' && ch != '\\') {
                        append(ch)
                    }
                }
            }.trim()
            if (cleaned.isEmpty() || cleaned == "." || cleaned == "..") {
                return ""
            }
            return truncateCodePoints(cleaned, 180)
        }

        internal const val VIRTUAL_ORIGIN = "https://plugin.wristry.local"
        internal const val VIRTUAL_HOST_URL = "https://plugin.wristry.local/__host__.html"
        internal const val VIRTUAL_PLUGIN_URL = "https://plugin.wristry.local/index.html"

        internal const val WEB_MESSAGE_BRIDGE_NAME = "__WRISTRY_PLUGIN_HOST_BRIDGE__"
        internal const val FALLBACK_BRIDGE_NAME = "__WRISTRY_FALLBACK_BRIDGE__"

        internal const val PLUGIN_CSP =
            "default-src 'self' 'unsafe-inline' blob: data:; " +
                "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: data:; " +
                "style-src 'self' 'unsafe-inline' blob: data:; " +
                "img-src 'self' blob: data:; " +
                "font-src 'self' blob: data:; " +
                "media-src 'self' blob: data:; " +
                "connect-src 'none'; " +
                "frame-src 'none'; " +
                "object-src 'none'; " +
                "base-uri 'none'; " +
                "form-action 'none';"

        internal const val HOST_SHELL_CSP =
            "default-src 'none'; " +
                "script-src 'unsafe-inline'; " +
                "style-src 'unsafe-inline'; " +
                "frame-src https://plugin.wristry.local; " +
                "connect-src 'none'; " +
                "object-src 'none'; " +
                "base-uri 'none'; " +
                "form-action 'none';"

        internal val METHOD_OR_TOPIC_REGEX = Regex("^[A-Za-z0-9._:-]{1,96}$")
        private val HEAD_OPEN_REGEX = Regex("<head(?:\\s[^>]*)?>", RegexOption.IGNORE_CASE)
        private val HTML_OPEN_REGEX = Regex("<html(?:\\s[^>]*)?>", RegexOption.IGNORE_CASE)
        private val DOCTYPE_REGEX = Regex("<!doctype\\s+[^>]*>", RegexOption.IGNORE_CASE)

        internal fun isValidSafeArea(insets: SafeAreaArgs): Boolean {
            return insets.top.isFinite() && insets.top >= 0.0 &&
                insets.right.isFinite() && insets.right >= 0.0 &&
                insets.bottom.isFinite() && insets.bottom >= 0.0 &&
                insets.left.isFinite() && insets.left >= 0.0
        }

        internal fun truncateCodePoints(raw: String, maxCodePoints: Int): String {
            val trimmed = raw.trim()
            if (trimmed.isEmpty()) return ""
            val sb = StringBuilder()
            var count = 0
            var idx = 0
            while (idx < trimmed.length && count < maxCodePoints) {
                val cp = trimmed.codePointAt(idx)
                sb.appendCodePoint(cp)
                idx += Character.charCount(cp)
                count++
            }
            return sb.toString()
        }

        internal fun generateBridgeToken(): String {
            val bytes = ByteArray(16)
            SecureRandom().nextBytes(bytes)
            val hex = CharArray(bytes.size * 2)
            val digits = "0123456789abcdef"
            for (i in bytes.indices) {
                val v = bytes[i].toInt() and 0xFF
                hex[i * 2] = digits[v ushr 4]
                hex[i * 2 + 1] = digits[v and 0x0F]
            }
            return String(hex)
        }

        /** 将不可信字符串安全转义为可嵌入 `<script>` 标签的 JSON 字面量。 */
        internal fun safeInlineJsonString(value: String): String {
            return JSONObject.quote(value)
                .replace("</", "<\\/")
                .replace("\u2028", "\\u2028")
                .replace("\u2029", "\\u2029")
        }

        /** 将引导脚本无破坏地注入到插件 HTML 首位（所有插件脚本执行前）。 */
        internal fun injectBootstrapScript(rawHtml: String, scriptTag: String): String {
            val clean = if (rawHtml.startsWith("\uFEFF")) rawHtml.substring(1) else rawHtml
            val headMatch = HEAD_OPEN_REGEX.find(clean)
            if (headMatch != null) {
                val pos = headMatch.range.last + 1
                return clean.substring(0, pos) + scriptTag + clean.substring(pos)
            }
            val htmlMatch = HTML_OPEN_REGEX.find(clean)
            if (htmlMatch != null) {
                val pos = htmlMatch.range.last + 1
                return clean.substring(0, pos) + "<head>" + scriptTag + "</head>" + clean.substring(pos)
            }
            val doctypeMatch = DOCTYPE_REGEX.find(clean)
            if (doctypeMatch != null) {
                val pos = doctypeMatch.range.last + 1
                return clean.substring(0, pos) + scriptTag + clean.substring(pos)
            }
            return scriptTag + clean
        }
    }
}

/**
 * 单个 API 5 插件会话的独立隔离 WebView 容器实例。
 */
private class IsolatedWebViewSession(
    private val activity: Activity,
    val sessionId: String,
    private val pluginId: String,
    private val generation: Long,
    private val rawPluginHtml: String,
    private val initialTitle: String,
    initialTheme: String?,
    private val initialSafeArea: SafeAreaArgs,
    private val onEvent: Channel,
    private val onDestroyed: (IsolatedWebViewSession) -> Unit,
) {
    private val bridgeToken = PluginWebViewPlugin.generateBridgeToken()
    private val disposed = AtomicBoolean(false)
    private val pluginHtmlServed = AtomicBoolean(false)
    private val pluginInitialNavConsumed = AtomicBoolean(false)
    private val replyProxyRef = AtomicReference<JavaScriptReplyProxy?>(null)
    private val useWebMessageListener = AtomicBoolean(false)
    private val inFlightRequests = ConcurrentHashMap.newKeySet<String>()

    @Volatile
    private var pluginCanGoBack: Boolean = false

    private var dialog: Dialog? = null
    private var windowContent: View? = null
    private val pageCurve = PathInterpolator(0.28f, 0.76f, 0.28f, 1f)
    private val enterMs = 280L
    private val exitMs = 250L
    private var windowBackdrop: View? = null
    private var contentFade: ObjectAnimator? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    @Volatile private var closingReason: String? = null
    private var exitStarted = false
    private val exitTimeout = Runnable { startExit() }
    private var closePermissionPrompt: (() -> Unit)? = null
    private var webView: WebView? = null
    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null
    private var fileLauncher: ActivityResultLauncher<Intent>? = null
    private var titleView: TextView? = null
    private var backButtonView: View? = null
    private var closePrompt: Dialog? = null
    private var hostConfirming = false
    @Volatile private var needsCloseConfirmation = false
    @Volatile private var hostNeedsCloseConfirmation = false
    private fun isNight(theme: String?) = when (theme) {
        "dark" -> true
        "light" -> false
        else -> (activity.resources.configuration.uiMode and
            Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    }
    private var night = isNight(initialTheme)
    private var refreshWindow: (() -> Unit)? = null
    private var activePanel: Panel? = null

    fun updateTheme(theme: String?) {
        val dark = isNight(theme)
        if (disposed.get() || night == dark) return
        night = dark
        refreshWindow?.invoke()
        activePanel?.refreshColors()
    }

    private fun tone(day: String, dark: String) = Color.parseColor(if (night) dark else day)
    private val surface get() = tone("#FFFFFF", "#20232B")
    private val primaryText get() = tone("#171C27", "#F4F6FC")
    private val secondary get() = tone("#505B6E", "#BEC6D6")
    private val line get() = tone("#DEE3ED", "#3B414F")
    private val danger get() = tone("#B3261E", "#FFABA3")

    fun setHostConfirming(active: Boolean) {
        if (disposed.get() || closingReason != null || hostConfirming == active) return
        hostConfirming = active
        if (active) {
            closePermissionPrompt?.invoke()
            closePrompt?.dismiss()
            dialog?.hide()
        } else if (!activity.isFinishing && !activity.isDestroyed) {
            dialog?.show()
        }
    }

    /** 回退极简桥：仅在旧版 WebView 不支持 WebMessageListener 时启用，仅暴露单个 postMessage 方法。 */
    private class MinimalFallbackBridge(
        private val onRawMessage: (String) -> Unit,
    ) {
        @JavascriptInterface
        fun postMessage(jsonStr: String?) {
            if (jsonStr != null) {
                onRawMessage(jsonStr)
            }
        }
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            activity.resources.displayMetrics,
        ).toInt()
    }

    fun isDisposed(): Boolean = disposed.get()

    private fun finishFileSelection(uris: Array<Uri>?) {
        val callback = pendingFileCallback
        val launcher = fileLauncher
        pendingFileCallback = null
        fileLauncher = null
        runCatching { launcher?.unregister() }
        runCatching { callback?.onReceiveValue(uris) }
    }

    private fun selectedDocuments(data: Intent?, multiple: Boolean): Array<Uri>? {
        if (data == null) return null
        val selected = linkedSetOf<Uri>()
        fun add(uri: Uri?) {
            if (uri?.scheme == "content" && !uri.authority.isNullOrBlank()) selected.add(uri)
        }
        add(data.data)
        data.clipData?.let { clip ->
            for (i in 0 until clip.itemCount) {
                if (!multiple && selected.isNotEmpty()) break
                add(clip.getItemAt(i).uri)
            }
        }
        return selected.takeIf { it.isNotEmpty() }?.toTypedArray()
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    fun openOnUiThread() {
        if (disposed.get()) {
            return
        }
        val web = WebView(activity)
        webView = web

        // 严格安全加固：关闭所有文件/内容/多窗/弹窗/表单/定位/存储能力，绝不挂载任何 Tauri IPC。
        web.settings.apply {
            javaScriptEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            @Suppress("DEPRECATION")
            saveFormData = false
            setGeolocationEnabled(false)
            domStorageEnabled = false
            @Suppress("DEPRECATION") // 旧版 WebView 仍需显式禁用 Web SQL。
            databaseEnabled = false
            cacheMode = WebSettings.LOAD_NO_CACHE
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                safeBrowsingEnabled = true
            }
        }
        web.clearCache(true)
        web.clearHistory()
        web.setDownloadListener { _, _, _, _, _ -> /* 禁止插件触发下载 */ }
        runCatching { CookieManager.getInstance().setAcceptThirdPartyCookies(web, false) }

        // 仅挂载极简受限单向原生桥（优先 WebViewCompat.addWebMessageListener，限定主帧 + 虚拟源）。
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            useWebMessageListener.set(true)
            WebViewCompat.addWebMessageListener(
                web,
                PluginWebViewPlugin.WEB_MESSAGE_BRIDGE_NAME,
                setOf(PluginWebViewPlugin.VIRTUAL_ORIGIN),
            ) { _, message, sourceOrigin, isMainFrame, replyProxy ->
                if (disposed.get()) return@addWebMessageListener
                if (!isMainFrame || sourceOrigin.toString() != PluginWebViewPlugin.VIRTUAL_ORIGIN) {
                    return@addWebMessageListener
                }
                replyProxyRef.set(replyProxy)
                val raw = message.data ?: return@addWebMessageListener
                handleShellBridgeMessage(raw)
            }
        } else {
            useWebMessageListener.set(false)
            web.addJavascriptInterface(
                MinimalFallbackBridge { raw ->
                    if (!disposed.get()) {
                        handleShellBridgeMessage(raw)
                    }
                },
                PluginWebViewPlugin.FALLBACK_BRIDGE_NAME,
            )
        }

        val hostShellHtmlBytes = buildHostShellHtml().toByteArray(Charsets.UTF_8)
        val pluginHtmlBytes = buildInjectedPluginHtml().toByteArray(Charsets.UTF_8)

        web.webViewClient = object : WebViewClient() {
            @RequiresApi(Build.VERSION_CODES.O)
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                destroyNow("renderer_gone")
                return true
            }

            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?,
            ): WebResourceResponse {
                if (disposed.get() || request == null) {
                    return forbiddenResponse()
                }
                val url = request.url?.toString().orEmpty()
                val method = request.method?.uppercase(Locale.US).orEmpty()

                if (method == "GET" && url == PluginWebViewPlugin.VIRTUAL_HOST_URL && request.isForMainFrame) {
                    return WebResourceResponse(
                        "text/html",
                        "utf-8",
                        200,
                        "OK",
                        mapOf(
                            "Content-Security-Policy" to PluginWebViewPlugin.HOST_SHELL_CSP,
                            "X-Content-Type-Options" to "nosniff",
                            "Cache-Control" to "no-store",
                            "Referrer-Policy" to "no-referrer",
                        ),
                        ByteArrayInputStream(hostShellHtmlBytes),
                    )
                }

                if (method == "GET" && url == PluginWebViewPlugin.VIRTUAL_PLUGIN_URL && !request.isForMainFrame) {
                    if (pluginHtmlServed.compareAndSet(false, true)) {
                        pluginInitialNavConsumed.set(true)
                        return WebResourceResponse(
                            "text/html",
                            "utf-8",
                            200,
                            "OK",
                            mapOf(
                                "Content-Security-Policy" to PluginWebViewPlugin.PLUGIN_CSP,
                                "X-Content-Type-Options" to "nosniff",
                                "Cache-Control" to "no-store",
                                "Referrer-Policy" to "no-referrer",
                            ),
                            ByteArrayInputStream(pluginHtmlBytes),
                        )
                    }
                }

                // 严格白名单外的一切请求（外网 https/http、file、content、javascript、自定义 scheme 等）全部 403 空响应。
                return forbiddenResponse()
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?,
            ): Boolean {
                val url = request?.url?.toString().orEmpty()
                val isMainFrame = request?.isForMainFrame ?: true
                if (!isMainFrame &&
                    url == PluginWebViewPlugin.VIRTUAL_PLUGIN_URL &&
                    pluginInitialNavConsumed.compareAndSet(false, true)
                ) {
                    // 仅放行宿主页内 iframe 的首次初始加载。
                    return false
                }
                // 拦截并阻断一切顶层与非初始子帧导航跳转。
                emitLifecycle(
                    "navigation-blocked",
                    JSObject().apply {
                        put("url", url)
                        put("isMainFrame", isMainFrame)
                    },
                )
                return true
            }

            @Suppress("DEPRECATION")
            override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean {
                return true
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: android.os.Message?,
            ): Boolean {
                return false
            }

            override fun onGeolocationPermissionsShowPrompt(
                origin: String?,
                callback: GeolocationPermissions.Callback?,
            ) {
                callback?.invoke(origin, false, false)
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                request?.deny()
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?,
            ): Boolean {
                if (filePathCallback == null) return false
                finishFileSelection(null)
                pendingFileCallback = filePathCallback
                if (disposed.get() || closingReason != null || activity !is ComponentActivity || webView !== this@IsolatedWebViewSession.webView) {
                    finishFileSelection(null)
                    return true
                }
                try {
                    val multiple = fileChooserParams?.mode == FileChooserParams.MODE_OPEN_MULTIPLE
                    val mime = Regex("""(?:\*/\*|[a-z0-9.+_-]+/(?:\*|[a-z0-9.+_-]+))""")
                    val types = fileChooserParams?.acceptTypes.orEmpty()
                        .flatMap { it.split(',') }
                        .map { it.trim().lowercase(Locale.ROOT) }
                        .filter { mime.matches(it) }
                        .distinct()
                    // 不采用网页提供的拍摄、保存或自定义 Intent，只通过系统文档选择器读取。
                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        type = types.singleOrNull() ?: "*/*"
                        if (types.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
                    }
                    val launcher = activity.activityResultRegistry.register(
                        "pwv_file_${sessionId}_${UUID.randomUUID()}",
                        ActivityResultContracts.StartActivityForResult(),
                    ) { result ->
                        if (pendingFileCallback !== filePathCallback) return@register
                        val uris = if (!disposed.get() && result.resultCode == Activity.RESULT_OK) {
                            runCatching { selectedDocuments(result.data, multiple) }.getOrNull()
                        } else null
                        finishFileSelection(uris)
                    }
                    fileLauncher = launcher
                    launcher.launch(intent)
                } catch (_: Exception) {
                    finishFileSelection(null)
                }
                return true
            }

            override fun onJsAlert(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?,
            ): Boolean {
                result?.cancel()
                return true
            }

            override fun onJsConfirm(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?,
            ): Boolean {
                result?.cancel()
                return true
            }

            override fun onJsPrompt(
                view: WebView?,
                url: String?,
                message: String?,
                defaultValue: String?,
                result: JsPromptResult?,
            ): Boolean {
                result?.cancel()
                return true
            }

            override fun onJsBeforeUnload(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?,
            ): Boolean {
                result?.cancel()
                return true
            }
        }

        // 原生容器布局：顶部简洁标题栏（返回/标题/关闭，绝不被插件覆盖）+ 独立隔离 WebView。
        // 宿主始终保留导航和四周边界，插件只能绘制在裁切后的内容区。
        val root = object : LinearLayout(activity) {
            override fun dispatchTouchEvent(ev: MotionEvent): Boolean =
                closingReason != null || super.dispatchTouchEvent(ev)
        }.apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left + dp(12), bars.top, bars.right + dp(12), bars.bottom + dp(16))
            WindowInsetsCompat.CONSUMED
        }
        val header = LinearLayout(activity).apply {
            gravity = Gravity.CENTER_VERTICAL
        }
        fun headerButton(back: Boolean, description: String, action: () -> Unit): View {
            val icon = object : View(activity) {
                private val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.STROKE
                    strokeCap = Paint.Cap.ROUND
                    strokeJoin = Paint.Join.ROUND
                    strokeWidth = dp(2).toFloat()
                }
                override fun onDraw(canvas: Canvas) {
                    super.onDraw(canvas)
                    canvas.translate(width / 2f, height / 2f)
                    pen.color = primaryText
                    val edge = dp(7).toFloat()
                    if (back) {
                        canvas.drawLine(edge / 2, -edge, -edge / 2, 0f, pen)
                        canvas.drawLine(-edge / 2, 0f, edge / 2, edge, pen)
                    } else {
                        canvas.drawLine(-edge, -edge, edge, edge, pen)
                        canvas.drawLine(-edge, edge, edge, -edge, pen)
                    }
                }
            }.apply {
                contentDescription = description
                isFocusable = true
                val ripple = TypedValue()
                activity.theme.resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, ripple, true)
                setBackgroundResource(ripple.resourceId)
                setOnClickListener { action() }
            }
            header.addView(icon, LinearLayout.LayoutParams(dp(48), dp(48)))
            return icon
        }

        backButtonView = headerButton(true, "返回上一级") {
            if (pluginCanGoBack) sendNavigateBackToPlugin()
        }.apply { visibility = View.INVISIBLE }
        titleView = TextView(activity).apply {
            text = "盘坊插件"
            gravity = Gravity.CENTER
            textSize = 17f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            header.addView(this, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        val closeButton = headerButton(false, "关闭插件") { requestClose("user_clicked_close") }
        root.addView(header, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(56)))

        val frame = FrameLayout(activity).apply {
            background = GradientDrawable().apply {
                cornerRadius = dp(20).toFloat()
            }
            clipToOutline = true
            addView(web, FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
        root.addView(frame, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        root.addOnLayoutChangeListener { _, left, _, right, _, _, _, _, _ ->
            val width = (right - left - root.paddingLeft - root.paddingRight).coerceIn(0, dp(600))
            for (child in listOf(header, frame)) {
                if (child.layoutParams.width != width) {
                    child.layoutParams = child.layoutParams.apply { this.width = width }
                }
            }
        }

        // 固定底色挡住宿主的打开中页面，收到宿主已返回的信号后才淡出。
        val backdrop = View(activity)
        windowBackdrop = backdrop
        val stage = FrameLayout(activity).apply {
            addView(backdrop)
            addView(root)
        }
        windowContent = root
        val created = Dialog(activity, if (night) android.R.style.Theme_Material_NoActionBar else android.R.style.Theme_Material_Light_NoActionBar).apply {
            requestWindowFeature(Window.FEATURE_NO_TITLE)
            setCancelable(false)
            setCanceledOnTouchOutside(false)
            setContentView(
                stage,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                ),
            )
            // Decor 安装时会读取主题动画，须在它完成后、show 之前覆盖。
            window?.let { configureWindow(it) }
            setOnKeyListener { _, keyCode, event ->
                if (keyCode == KeyEvent.KEYCODE_BACK) {
                    if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) handleSystemBackPressed()
                    true
                } else {
                    false
                }
            }
            setOnDismissListener {
                destroyNow("dialog_dismissed")
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            registerPredictiveBack(created)
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            created.onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, OnBackInvokedCallback { handleSystemBackPressed() },
            )
        }

        dialog = created
        refreshWindow = {
            backdrop.setBackgroundColor(tone("#F5F6F9", "#0E1014"))
            root.setBackgroundColor(tone("#F0F2F8", "#11141A"))
            titleView?.setTextColor(primaryText)
            backButtonView?.invalidate()
            closeButton.invalidate()
            (frame.background as GradientDrawable).apply {
                setColor(surface)
                setStroke(dp(1), line)
            }
            web.setBackgroundColor(surface)
            created.window?.let {
                WindowCompat.getInsetsController(it, it.decorView).apply {
                    isAppearanceLightStatusBars = !night
                    isAppearanceLightNavigationBars = !night
                }
            }
        }
        refreshWindow?.invoke()
        // 首次布局拿到真实窗口宽度后、第一次绘制前定位，避免先闪现一帧原位内容。
        root.alpha = 0f
        root.doOnLayout { v ->
            if (disposed.get() || closingReason != null) return@doOnLayout
            if (!motionEnabled()) {
                v.alpha = 1f
                return@doOnLayout
            }
            v.translationX = v.width * 0.2f
            v.animate().translationX(0f).setDuration(enterMs).setInterpolator(pageCurve).start()
            contentFade = ObjectAnimator.ofFloat(v, View.ALPHA, 1f).apply {
                startDelay = enterMs / 5
                duration = enterMs - startDelay
                interpolator = pageCurve
                start()
            }
        }
        created.show()
        ViewCompat.requestApplyInsets(root)
        emitLifecycle("opened", null)
        web.loadUrl(PluginWebViewPlugin.VIRTUAL_HOST_URL)
    }

    // 透明窗口内部由固定底色和滑动内容共同覆盖系统栏。
    @Suppress("DEPRECATION")
    private fun configureWindow(window: Window) {
        window.setWindowAnimations(0)
        window.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
        window.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
            window.isStatusBarContrastEnforced = false
        }
    }

    // 属性动画自身会应用系统倍率，不能再手动乘一次。
    private fun motionEnabled(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ValueAnimator.areAnimatorsEnabled()) return false
        val resolver = activity.contentResolver
        return Settings.Global.getFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f &&
            Settings.Global.getFloat(resolver, Settings.Global.WINDOW_ANIMATION_SCALE, 1f) > 0f &&
            Settings.Global.getFloat(resolver, Settings.Global.TRANSITION_ANIMATION_SCALE, 1f) > 0f
    }

    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    private fun registerPredictiveBack(targetDialog: Dialog) {
        targetDialog.onBackInvokedDispatcher.registerOnBackInvokedCallback(
            OnBackInvokedDispatcher.PRIORITY_DEFAULT,
            object : OnBackAnimationCallback {
                override fun onBackProgressed(backEvent: BackEvent) {
                    if (disposed.get() || closingReason != null || !pluginCanGoBack) return
                    val progress = backEvent.progress.toDouble().coerceIn(0.0, 1.0)
                    sendBackProgressToPlugin(progress)
                }

                override fun onBackCancelled() {
                    if (disposed.get() || closingReason != null || !pluginCanGoBack) return
                    sendBackProgressToPlugin(0.0)
                }

                override fun onBackInvoked() {
                    handleSystemBackPressed()
                }
            },
        )
    }

    private fun handleSystemBackPressed() {
        requestClose("system_back_pressed", allowPluginBack = true)
    }

    private fun sendBackProgressToPlugin(progress: Double) {
        val clamped = progress.coerceIn(0.0, 1.0)
        deliverToShell(
            JSONObject().apply {
                put("kind", "back-progress")
                put("progress", clamped)
            },
        )
        emitLifecycle(
            "back-progress",
            JSObject().apply { put("progress", clamped) },
        )
    }

    private fun sendNavigateBackToPlugin() {
        deliverToShell(
            JSONObject().apply {
                put("kind", "navigate-back")
            },
        )
        emitLifecycle("back", null)
    }

    fun postResponse(requestId: String, ok: Boolean, payload: String) {
        if (disposed.get()) return
        inFlightRequests.remove(requestId)
        deliverToShell(
            JSONObject().apply {
                put("kind", "response")
                put("requestId", requestId)
                put("ok", ok)
                put("payload", payload)
            },
        )
    }

    private inner class Panel(private val parent: Dialog) {
        private val colors = mutableListOf<() -> Unit>()
        private val content = LinearLayout(parent.context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(24), dp(22), dp(18))
        }
        val prompt = Dialog(parent.context, if (night) android.R.style.Theme_Material_Dialog_NoActionBar
            else android.R.style.Theme_Material_Light_Dialog_NoActionBar).apply {
            requestWindowFeature(Window.FEATURE_NO_TITLE)
            setContentView(ScrollView(context).apply { addView(content) })
        }

        fun refreshColors() {
            prompt.window?.setBackgroundDrawable(GradientDrawable().apply {
                setColor(surface)
                cornerRadius = dp(24).toFloat()
            })
            colors.forEach { it() }
        }

        fun label(value: String, size: Float = 14f, color: () -> Int = { secondary }, bold: Boolean = false) {
            content.addView(TextView(parent.context).apply {
                text = value
                textSize = size
                colors.add { setTextColor(color()) }
                if (bold) setTypeface(typeface, android.graphics.Typeface.BOLD)
                setLineSpacing(dp(2).toFloat(), 1f)
                setPadding(0, 0, 0, dp(9))
            })
        }

        fun divider() {
            content.addView(View(parent.context).apply { colors.add { setBackgroundColor(line) } },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)).apply {
                    topMargin = dp(3)
                    bottomMargin = dp(13)
                })
        }

        fun action(value: String, primary: Boolean = false, destructive: Boolean = false, choose: () -> Unit) {
            content.addView(android.widget.Button(parent.context).apply {
                text = value
                textSize = 15f
                gravity = Gravity.CENTER
                minHeight = dp(48)
                setPadding(dp(8), dp(10), dp(8), dp(10))
                backgroundTintList = null
                stateListAnimator = null
                colors.add {
                    setTextColor(when {
                        destructive -> danger
                        primary -> tone("#FFFFFF", "#10234A")
                        else -> primaryText
                    })
                    background = android.graphics.drawable.RippleDrawable(
                        android.content.res.ColorStateList.valueOf(tone("#22000000", "#33FFFFFF")),
                        GradientDrawable().apply {
                            setColor(if (primary) tone("#3553D4", "#AFC4FF") else tone("#EFF1F6", "#303642"))
                            cornerRadius = dp(14).toFloat()
                        }, null)
                }
                setOnClickListener { choose() }
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(10) })
        }

        fun show() {
            refreshColors()
            prompt.show()
            activePanel = this
            val available = parent.window?.decorView?.width ?: activity.resources.displayMetrics.widthPixels
            prompt.window?.setLayout((available - dp(32)).coerceIn(dp(1), dp(400)), ViewGroup.LayoutParams.WRAP_CONTENT)
        }
    }

    private fun requestClose(reason: String, allowPluginBack: Boolean = false) {
        val parent = dialog ?: return
        if (disposed.get() || closingReason != null || hostConfirming || closePrompt != null) return
        if (allowPluginBack && pluginCanGoBack) {
            sendBackProgressToPlugin(0.0)
            sendNavigateBackToPlugin()
            return
        }
        if (!hostNeedsCloseConfirmation && !needsCloseConfirmation && inFlightRequests.isEmpty() &&
            pendingFileCallback == null && closePermissionPrompt == null) {
            beginExit(reason)
            return
        }
        val panel = Panel(parent)
        closePrompt = panel.prompt
        panel.label("关闭插件？", 20f, { primaryText }, true)
        panel.label("还有操作没有完成，关闭后可能丢失当前进度。已加入安装队列的任务不会自动取消。")
        panel.action("继续操作", primary = true) { panel.prompt.dismiss() }
        panel.action("关闭插件", destructive = true) { beginExit(reason) }
        panel.prompt.setOnDismissListener { closePrompt = null; activePanel = null }
        panel.show()
    }

    private fun beginExit(reason: String) {
        if (disposed.get() || closingReason != null || hostConfirming) return
        closingReason = reason
        closePrompt?.dismiss()
        closePermissionPrompt?.invoke()
        finishFileSelection(null)
        // 只冻结，不回到原点。快速返回时从屏幕上的实际位置和透明度反向播放。
        windowContent?.animate()?.cancel()
        contentFade?.cancel()
        mainHandler.postDelayed(exitTimeout, 300L)
        if (!emitLifecycle("closing", JSObject().apply { put("reason", reason) })) {
            destroyNow("host_disconnected")
        }
    }

    private fun startExit() {
        val reason = closingReason ?: return
        if (disposed.get() || exitStarted) return
        exitStarted = true
        mainHandler.removeCallbacks(exitTimeout)
        val root = windowContent
        if (activity.isFinishing || activity.isDestroyed || root == null || !root.isShown ||
            root.width <= 0 || !motionEnabled()) {
            destroyNow(reason)
            return
        }
        contentFade = ObjectAnimator.ofFloat(root, View.ALPHA, root.alpha, 0f).apply {
            duration = exitMs * 38 / 100
            interpolator = pageCurve
            start()
        }
        windowBackdrop?.animate()?.alpha(0f)?.setStartDelay(exitMs / 5)
            ?.setDuration(exitMs * 4 / 5)?.setInterpolator(pageCurve)?.start()
        root.animate().translationX(root.width * 0.2f).setDuration(exitMs).setInterpolator(pageCurve)
            .withEndAction { destroyNow(reason) }.start()
    }

    fun confirmPermission(args: ConfirmPermissionArgs, invoke: Invoke) {
        val parent = dialog
        if (disposed.get() || closingReason != null || parent == null || !parent.isShowing) {
            invoke.resolvePermission(false, false, "session_closed")
            return
        }
        if (hostConfirming || closePermissionPrompt != null || closePrompt != null) {
            invoke.resolvePermission(false, false, "prompt_busy")
            return
        }

        var prompt: Dialog? = null
        var settled = false
        fun finish(granted: Boolean, remember: Boolean = false, reason: String? = null) {
            if (settled) return
            settled = true
            closePermissionPrompt = null
            activePanel = null
            runCatching { prompt?.dismiss() }
            if (disposed.get() || !parent.isShowing) {
                invoke.resolvePermission(false, false, "session_closed")
            } else {
                invoke.resolvePermission(granted, remember && args.canRemember, reason)
            }
        }

        closePermissionPrompt = { finish(false, reason = "session_closed") }
        try {
            val operation = args.permissionName
            val firmware = operation.contains("固件") || args.permissionDesc.contains("固件")
            val highRisk = args.highRisk || firmware || operation in setOf(
                "设备批量传输", "Canopus 安装队列", "控制浏览器", "局域网 HTTP 服务",
                "局域网套接字", "TCP 监听", "接管文件安装")
            val target = args.targetName?.trim()?.takeIf { it.isNotEmpty() } ?: when {
                firmware || operation.contains("设备") || operation.contains("表盘") ||
                    operation.contains("快应用") || operation.contains("Canopus") -> "当前请求的穿戴设备"
                operation.contains("剪贴板") -> "手机剪贴板"
                operation.contains("账号") -> "当前盘坊账号的公开资料"
                operation.contains("网络") || operation.contains("TCP") ||
                    operation.contains("UDP") || operation.contains("HTTP") -> "手机的网络连接"
                else -> "此手机上的盘坊应用"
            }
            val scope = args.grantScope?.substringBefore(':')
            val rememberLabel = if (!args.canRemember || highRisk) null else when (scope) {
                "scoped" -> "本次会话仅允许此设备"
                "session" -> "本次会话允许"
                "remembered" -> "始终允许"
                else -> null
            }
            val duration = when (rememberLabel) {
                null -> "仅对这一次请求生效，下次仍会询问。"
                "始终允许" -> "选择始终允许后，授权持续有效，可在插件权限中撤销。"
                "本次会话仅允许此设备" -> "会话授权只对这台设备有效，会话结束后失效。"
                else -> "会话结束后授权失效。"
            }
            val warning = when {
                firmware -> "高风险操作。固件错误或写入中断可能导致设备无法启动，请确认来源并保持连接。"
                operation.contains("Canopus") && highRisk -> "高风险操作。安装的模块会在设备上运行，可能影响设备稳定性。"
                operation == "设备批量传输" -> "高风险操作。写入可能覆盖设备数据，请保持连接。"
                highRisk -> "高风险操作。请核对操作范围，只允许可信插件执行。"
                operation.contains("剪贴板") -> "剪贴板可能包含私人信息，请先核对内容。"
                else -> "请确认该操作是你主动发起的，再允许插件访问。"
            }
            val panel = Panel(parent)
            prompt = panel.prompt
            panel.label("「${args.pluginName}」申请权限")
            panel.label(operation, 20f, { primaryText }, true)
            panel.label(args.permissionDesc)
            panel.divider()
            panel.label("影响对象　$target", 14f, { primaryText }, true)
            panel.label(warning, 14f, { if (highRisk) danger else secondary }, highRisk)
            panel.label(duration)
            panel.action("仅允许一次", primary = !highRisk) { finish(true) }
            if (rememberLabel != null) panel.action(rememberLabel) { finish(true, true) }
            panel.action("拒绝", primary = highRisk) { finish(false, reason = "user_denied") }
            panel.prompt.setOnDismissListener { finish(false, reason = "user_denied") }
            panel.show()
        } catch (_: Exception) {
            finish(false, reason = "prompt_failed")
        }
    }

    fun postEvent(eventType: String, payloadJson: String) {
        if (disposed.get()) return
        when (eventType) {
            "host-exit-ready" -> activity.runOnUiThread { startExit() }
            "host-request-back" -> activity.runOnUiThread { handleSystemBackPressed() }
            // 仅主窗口 postEvent 能写入。插件自己的 navigation-state 不得覆盖队列保护。
            "host-close-state" -> {
                hostNeedsCloseConfirmation = JSONObject(payloadJson).get("hostNeedsCloseConfirmation") as Boolean
            }
            "safe-area" -> {
                val obj = JSONObject(payloadJson)
                val insets = obj.optJSONObject("insets") ?: obj
                deliverToShell(
                    JSONObject().apply {
                        put("kind", "safe-area")
                        put("insets", insets)
                    },
                )
            }
            "back-progress" -> {
                val obj = JSONObject(payloadJson)
                val progress = obj.getDouble("progress")
                if (!progress.isFinite() || progress < 0.0 || progress > 1.0) {
                    throw IllegalArgumentException("back-progress out of range 0..1")
                }
                deliverToShell(
                    JSONObject().apply {
                        put("kind", "back-progress")
                        put("progress", progress)
                    },
                )
            }
            "back", "navigate-back" -> {
                deliverToShell(
                    JSONObject().apply {
                        put("kind", "navigate-back")
                    },
                )
            }
            "host-event", "event" -> {
                val obj = JSONObject(payloadJson)
                val topic = obj.getString("topic")
                val innerPayload = obj.getString("payload")
                if (!PluginWebViewPlugin.METHOD_OR_TOPIC_REGEX.matches(topic)) {
                    throw IllegalArgumentException("invalid host-event topic")
                }
                if (innerPayload.toByteArray(Charsets.UTF_8).size > PluginWebViewPlugin.MAX_PAYLOAD_BYTES) {
                    throw IllegalArgumentException("host-event payload exceeds 256 KiB")
                }
                deliverToShell(
                    JSONObject().apply {
                        put("kind", "host-event")
                        put("topic", topic)
                        put("payload", innerPayload)
                    },
                )
            }
            else -> throw IllegalArgumentException("unsupported event_type: $eventType")
        }
    }

    fun updateSafeArea(insets: SafeAreaArgs) {
        if (disposed.get()) return
        val obj = JSONObject().apply {
            put("top", insets.top)
            put("right", insets.right)
            put("bottom", insets.bottom)
            put("left", insets.left)
        }
        deliverToShell(
            JSONObject().apply {
                put("kind", "safe-area")
                put("insets", obj)
            },
        )
    }

    private fun handleShellBridgeMessage(raw: String) {
        if (disposed.get() || closingReason != null) return
        // 快速前置大小检查（允许信封字段额外开销，但严格阻断超大报文）。
        if (raw.toByteArray(Charsets.UTF_8).size > PluginWebViewPlugin.MAX_PAYLOAD_BYTES * 2 + 4096) {
            return
        }
        val msg = runCatching { JSONObject(raw) }.getOrNull() ?: return

        // 强制校验 bridgeToken + sessionId + generation 一致性。
        if (msg.optString("bridgeToken") != bridgeToken) return
        if (msg.optString("sessionId") != sessionId) return
        if (msg.optLong("generation", -1L) != generation) return

        when (msg.optString("kind")) {
            "shell-ready" -> {
                emitLifecycle("shell-ready", null)
            }
            "lifecycle" -> {
                val event = msg.optString("event")
                if (event == "ready" || event == "connected") {
                    emitLifecycle(event, null)
                }
            }
            "navigation-state" -> {
                val title = PluginWebViewPlugin.truncateCodePoints(
                    msg.optString("title", ""),
                    PluginWebViewPlugin.MAX_TITLE_CHARS,
                )
                val canGoBack = msg.optBoolean("canGoBack", false)
                pluginCanGoBack = canGoBack
                needsCloseConfirmation = msg.optBoolean("needsCloseConfirmation", false)
                activity.runOnUiThread {
                    if (disposed.get()) return@runOnUiThread
                    titleView?.text = if (canGoBack) title.ifEmpty { initialTitle } else "盘坊插件"
                    backButtonView?.visibility = if (canGoBack) View.VISIBLE else View.INVISIBLE
                }
                emitLifecycle(
                    "navigation-state",
                    JSObject().apply {
                        put("title", title)
                        put("canGoBack", canGoBack)
                    },
                )
            }
            "rpc-request" -> {
                val requestId = msg.optString("requestId")
                val method = msg.optString("method")
                val payload = msg.optString("payload", "null")

                if (requestId.isEmpty() || requestId.length > 128) return
                if (!PluginWebViewPlugin.METHOD_OR_TOPIC_REGEX.matches(method)) {
                    postResponse(requestId, false, JSONObject.quote("Invalid method name"))
                    return
                }
                if (payload.toByteArray(Charsets.UTF_8).size > PluginWebViewPlugin.MAX_PAYLOAD_BYTES) {
                    postResponse(requestId, false, JSONObject.quote("Payload exceeds 256 KiB"))
                    return
                }
                if (inFlightRequests.size >= PluginWebViewPlugin.MAX_CONCURRENT_RPC) {
                    postResponse(requestId, false, JSONObject.quote("Too many concurrent requests (max 8)"))
                    return
                }
                if (!inFlightRequests.add(requestId)) {
                    return
                }

                val eventObj = JSObject().apply {
                    put("kind", "rpc-request")
                    put("sessionId", sessionId)
                    put("pluginId", pluginId)
                    put("generation", generation)
                    put("requestId", requestId)
                    put("method", method)
                    put("payload", payload)
                }
                onEvent.send(eventObj)
            }
        }
    }

    private fun deliverToShell(payload: JSONObject) {
        val jsonStr = payload.toString()
        activity.runOnUiThread {
            if (disposed.get()) return@runOnUiThread
            val proxy = replyProxyRef.get()
            if (useWebMessageListener.get() && proxy != null) {
                runCatching { proxy.postMessage(jsonStr) }
            } else {
                val web = webView ?: return@runOnUiThread
                val js = "window.__wristryDeliver && window.__wristryDeliver(${JSONObject.quote(jsonStr)});"
                runCatching { web.evaluateJavascript(js, null) }
            }
        }
    }

    private fun emitLifecycle(event: String, detail: JSObject?): Boolean {
        val obj = JSObject().apply {
            put("kind", "lifecycle")
            put("sessionId", sessionId)
            put("pluginId", pluginId)
            put("generation", generation)
            put("event", event)
            if (detail != null) {
                put("detail", detail)
            }
        }
        return runCatching { onEvent.send(obj) }.isSuccess
    }

    /** 彻底销毁 WebView、解绑原生桥、拒绝未完成请求并向宿主发 `closed`。 */
    fun destroyNow(reason: String) {
        if (!disposed.compareAndSet(false, true)) return
        val pendingCount = inFlightRequests.size
        inFlightRequests.clear()
        pluginCanGoBack = false

        val doCleanup = {
            mainHandler.removeCallbacks(exitTimeout)
            contentFade?.cancel()
            contentFade = null
            windowBackdrop?.animate()?.cancel()
            windowBackdrop = null
            windowContent?.animate()?.cancel()
            windowContent = null
            closePrompt?.dismiss()
            closePrompt = null
            closePermissionPrompt?.invoke()
            finishFileSelection(null)
            val web = webView
            webView = null
            replyProxyRef.set(null)

            if (web != null && reason != "renderer_gone") {
                runCatching { web.stopLoading() }
                runCatching { web.webViewClient = WebViewClient() }
                runCatching { web.webChromeClient = null }
                if (useWebMessageListener.get() && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                    runCatching {
                        WebViewCompat.removeWebMessageListener(
                            web,
                            PluginWebViewPlugin.WEB_MESSAGE_BRIDGE_NAME,
                        )
                    }
                }
                runCatching { web.removeJavascriptInterface(PluginWebViewPlugin.FALLBACK_BRIDGE_NAME) }
                runCatching { web.loadUrl("about:blank") }
                runCatching { web.clearHistory() }
                runCatching { web.clearCache(true) }
            }
            if (web != null) {
                runCatching { (web.parent as? ViewGroup)?.removeView(web) }
                if (reason != "renderer_gone") runCatching { web.removeAllViews() }
                runCatching { web.destroy() }
            }

            val dlg = dialog
            dialog = null
            if (dlg != null) {
                runCatching { dlg.setOnDismissListener(null) }
                runCatching { dlg.setOnKeyListener(null) }
                if (dlg.isShowing) {
                    runCatching { dlg.dismiss() }
                }
            }

            titleView = null
            backButtonView = null
            refreshWindow = null
            activePanel = null
            onDestroyed(this)
            emitLifecycle(
                "closed",
                JSObject().apply {
                    put("reason", reason)
                    put("rejectedPendingRequests", pendingCount)
                },
            )
        }

        if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) {
            doCleanup()
        } else {
            activity.runOnUiThread { doCleanup() }
        }
    }

    private fun forbiddenResponse(): WebResourceResponse {
        return WebResourceResponse(
            "text/plain",
            "utf-8",
            403,
            "Forbidden",
            mapOf(
                "Cache-Control" to "no-store",
                "X-Content-Type-Options" to "nosniff",
            ),
            ByteArrayInputStream(ByteArray(0)),
        )
    }

    private fun buildInjectedPluginHtml(): String {
        val sessionLiteral = PluginWebViewPlugin.safeInlineJsonString(sessionId)
        val insetsJson = JSONObject().apply {
            put("top", initialSafeArea.top)
            put("right", initialSafeArea.right)
            put("bottom", initialSafeArea.bottom)
            put("left", initialSafeArea.left)
        }.toString()

        val bootstrapScript = """
            <script>(function(){
              var insets = $insetsJson;
              Object.defineProperty(window, "__ASTROBOX_WEB_SESSION__", { value: $sessionLiteral, writable: false, configurable: false });
              window.__ASTROBOX_WEB_SAFE_AREA__ = insets;
              Object.defineProperty(window, "__ASTROBOX_WEB_NAVIGATION__", { value: true, writable: false, configurable: false });
              var s = document.documentElement && document.documentElement.style;
              if (s && typeof s.setProperty === "function") {
                s.setProperty("--astrobox-safe-area-top", insets.top + "px");
                s.setProperty("--astrobox-safe-area-right", insets.right + "px");
                s.setProperty("--astrobox-safe-area-bottom", insets.bottom + "px");
                s.setProperty("--astrobox-safe-area-left", insets.left + "px");
              }
            })();</script>
        """.trimIndent()

        return PluginWebViewPlugin.injectBootstrapScript(rawPluginHtml, bootstrapScript)
    }

    private fun buildHostShellHtml(): String {
        val sessionLiteral = PluginWebViewPlugin.safeInlineJsonString(sessionId)
        val tokenLiteral = PluginWebViewPlugin.safeInlineJsonString(bridgeToken)
        val pluginUrlLiteral = PluginWebViewPlugin.safeInlineJsonString(PluginWebViewPlugin.VIRTUAL_PLUGIN_URL)
        val wmlNameLiteral = PluginWebViewPlugin.safeInlineJsonString(PluginWebViewPlugin.WEB_MESSAGE_BRIDGE_NAME)
        val fbNameLiteral = PluginWebViewPlugin.safeInlineJsonString(PluginWebViewPlugin.FALLBACK_BRIDGE_NAME)

        return """
            <!DOCTYPE html>
            <html>
            <head>
              <meta charset="UTF-8" />
              <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
              <style>
                html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
                #plugin-frame { border: 0; width: 100%; height: 100%; display: block; }
              </style>
            </head>
            <body>
              <iframe id="plugin-frame" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>
              <script>
                (function () {
                  "use strict";
                  var VERSION = ${PluginWebViewPlugin.PROTOCOL_VERSION};
                  var SESSION = $sessionLiteral;
                  var GENERATION = $generation;
                  var TOKEN = $tokenLiteral;
                  var MAX_BYTES = ${PluginWebViewPlugin.MAX_PAYLOAD_BYTES};
                  var MAX_CONCURRENT = ${PluginWebViewPlugin.MAX_CONCURRENT_RPC};
                  var METHOD_RE = /^[A-Za-z0-9._:-]{1,96}$/;
                  var encoder = new TextEncoder();

                  var iframe = document.getElementById("plugin-frame");
                  var port = null;
                  var handshakeStarted = false;
                  var handshakeCompleted = false;
                  var inFlight = new Set();
                  var queuedEvents = [];

                  function sendToNative(obj) {
                    var payload = JSON.stringify(Object.assign({
                      bridgeToken: TOKEN,
                      sessionId: SESSION,
                      generation: GENERATION
                    }, obj));
                    var wml = window[$wmlNameLiteral];
                    if (wml && typeof wml.postMessage === "function") {
                      wml.postMessage(payload);
                      return;
                    }
                    var fb = window[$fbNameLiteral];
                    if (fb && typeof fb.postMessage === "function") {
                      fb.postMessage(payload);
                    }
                  }

                  function wire(msg) {
                    return Object.assign({ astroboxWeb: VERSION, session: SESSION }, msg);
                  }

                  function postToPort(msg) {
                    if (!port) return;
                    try {
                      port.postMessage(wire(msg));
                    } catch (_) {}
                  }

                  function truncateTitle(raw) {
                    if (typeof raw !== "string") return "";
                    return Array.from(raw.trim()).slice(0, ${PluginWebViewPlugin.MAX_TITLE_CHARS}).join("");
                  }

                  function onPortMessage(ev) {
                    var msg = ev.data;
                    if (!msg || msg.astroboxWeb !== VERSION || msg.session !== SESSION) return;

                    if (msg.type === "connected") {
                      if (handshakeCompleted) return;
                      handshakeCompleted = true;
                      postToPort({ type: "ready" });
                      while (queuedEvents.length > 0) {
                        var next = queuedEvents.shift();
                        postToPort(next);
                      }
                      sendToNative({ kind: "lifecycle", event: "ready" });
                      return;
                    }

                    if (!handshakeCompleted) return;

                    if (msg.type === "navigation-state") {
                      var title = truncateTitle(msg.title);
                      var canGoBack = Boolean(msg.canGoBack);
                      sendToNative({
                        kind: "navigation-state",
                        title: title,
                        canGoBack: canGoBack,
                        needsCloseConfirmation: msg.needsCloseConfirmation === true
                      });
                      return;
                    }

                    if (msg.type === "request") {
                      var id = msg.id;
                      var method = msg.method;
                      var payload = msg.payload;
                      if (typeof id !== "string" || id.length === 0 || id.length > 128) return;
                      if (typeof method !== "string" || !METHOD_RE.test(method)) {
                        postToPort({ type: "response", id: id, ok: false, payload: "Invalid method name" });
                        return;
                      }
                      if (typeof payload !== "string") {
                        postToPort({ type: "response", id: id, ok: false, payload: "Payload must be a JSON string" });
                        return;
                      }
                      if (encoder.encode(payload).byteLength > MAX_BYTES) {
                        postToPort({ type: "response", id: id, ok: false, payload: "Payload exceeds 256 KiB" });
                        return;
                      }
                      if (inFlight.size >= MAX_CONCURRENT) {
                        postToPort({ type: "response", id: id, ok: false, payload: "Too many concurrent requests (max 8)" });
                        return;
                      }
                      if (inFlight.has(id)) return;
                      inFlight.add(id);
                      sendToNative({
                        kind: "rpc-request",
                        requestId: id,
                        method: method,
                        payload: payload
                      });
                    }
                  }

                  window.addEventListener("message", function (ev) {
                    if (handshakeStarted) return;
                    if (!iframe || ev.source !== iframe.contentWindow) return;
                    var data = ev.data;
                    if (!data || data.astroboxWeb !== VERSION || data.session !== SESSION || data.type !== "ready") return;
                    handshakeStarted = true;
                    var channel = new MessageChannel();
                    port = channel.port1;
                    port.addEventListener("message", onPortMessage);
                    port.start();
                    // 协议规定 connect 仅携 astroboxWeb 与转移端口，不带 session
                    iframe.contentWindow.postMessage({ astroboxWeb: VERSION, type: "connect" }, "*", [channel.port2]);
                  });

                  function handleNativeMessage(raw) {
                    var msg;
                    try {
                      msg = typeof raw === "string" ? JSON.parse(raw) : raw;
                    } catch (_) {
                      return;
                    }
                    if (!msg || typeof msg.kind !== "string") return;

                    if (msg.kind === "response") {
                      inFlight.delete(msg.requestId);
                      postToPort({
                        type: "response",
                        id: msg.requestId,
                        ok: Boolean(msg.ok),
                        payload: String(msg.payload)
                      });
                      return;
                    }

                    var outbound = null;
                    if (msg.kind === "safe-area") {
                      outbound = { type: "safe-area", insets: msg.insets };
                    } else if (msg.kind === "back-progress") {
                      outbound = { type: "back-progress", progress: msg.progress };
                    } else if (msg.kind === "navigate-back") {
                      outbound = { type: "navigate-back" };
                    } else if (msg.kind === "host-event") {
                      outbound = { type: "event", topic: msg.topic, payload: msg.payload };
                    }

                    if (outbound) {
                      if (handshakeCompleted) {
                        postToPort(outbound);
                      } else if (queuedEvents.length < 32) {
                        queuedEvents.push(outbound);
                      }
                    }
                  }

                  var wml = window[$wmlNameLiteral];
                  if (wml) {
                    wml.onmessage = function (ev) { handleNativeMessage(ev.data); };
                  }
                  window.__wristryDeliver = handleNativeMessage;

                  sendToNative({ kind: "shell-ready" });
                  iframe.src = $pluginUrlLiteral;
                })();
              </script>
            </body>
            </html>
        """.trimIndent()
    }
}
