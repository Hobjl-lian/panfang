package com.wristry.app.connkeep

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Looper
import android.os.PowerManager
import android.provider.DocumentsContract
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.Executors
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import app.tauri.plugin.PluginManager

@InvokeArg
class StartArg {
    lateinit var name: String
    lateinit var addr: String
}

@InvokeArg
class StatusArg {
    lateinit var text: String
}

@InvokeArg
class PackageArg {
    lateinit var packageName: String
}

@InvokeArg
class ReadLogArg {
    var forcePick: Boolean = false
}

/**
 * 连接保活插件（只从 Rust 侧调用，不暴露给网页层）。
 *
 *  - start：拉起 / 刷新前台服务（保活）
 *  - stop：停掉前台服务（用户主动断开 / 切换设备时）
 *  - updateStatus：改通知正文（已连接 / 正在重连 / 已断开）
 *  - isRunning：服务在不在
 *  - openAppSettings：打开本应用的应用详情页（国产 ROM 的电池 / 后台设置入口）
 *  - requestIgnoreBattery：尝试弹「不限制电池优化」系统对话框，弹不出来返回 shown=false
 *
 * 通知权限（Android 13+）在第一次 start 时申请一次；用户拒绝也不影响保活：
 * 前台服务照跑，只是通知不显示（系统仍把进程视为前台服务进程）。
 */
@TauriPlugin
class ConnKeepPlugin(private val activity: Activity) : Plugin(activity) {

    @Command
    fun start(invoke: Invoke) {
        val args = invoke.parseArgs(StartArg::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ContextCompat.checkSelfPermission(activity, Manifest.permission.BLUETOOTH_CONNECT) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            invoke.reject("BT_PERMISSION_MISSING", "缺少蓝牙连接权限，无法启动前台保活服务")
            return
        }
        val intent = Intent(activity, ConnKeepService::class.java).apply {
            putExtra(ConnKeepService.EXTRA_NAME, args.name)
            putExtra("device_addr", args.addr)
        }
        try {
            // 前台服务只能在前台启动（Android 12+ 限制）；本命令都在用户操作链路里发起，
            // 但重连路径可能在后台跑到这里 —— 届时系统会抛异常，捕获后如实上报。
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                activity.startForegroundService(intent)
            } else {
                activity.startService(intent)
            }
            // startForegroundService 是异步的：服务回调还没跑，静态标记此刻还是旧值。
            // 调用方问的是「服务现在起没起」——刚发起的这次就是要它起来，所以这里直接置位。
            ConnKeepService.running = true
        } catch (e: Exception) {
            invoke.reject("FGS_START_FAILED", e.message ?: "无法启动保活服务")
            return
        }
        requestNotificationPermissionOnce()
        val ret = JSObject()
        ret.put("running", ConnKeepService.running)
        ret.put("notification_allowed", hasNotificationPermission())
        invoke.resolve(ret)
    }

    @Command
    fun stop(invoke: Invoke) {
        try {
            activity.stopService(Intent(activity, ConnKeepService::class.java))
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject("FGS_STOP_FAILED", e.message ?: "无法停止保活服务")
        }
    }

    /**
     * 改通知正文（Rust 侧 conn.rs 在连接状态变化时调）。
     * 只改文字、不起停服务 —— 保活本身不受影响。
     */
    @Command
    fun updateStatus(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(StatusArg::class.java)
            ConnKeepService.updateText(activity.applicationContext, args.text)
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject("FGS_STATUS_FAILED", e.message ?: "无法更新通知")
        }
    }

    @Command
    fun isRunning(invoke: Invoke) {
        val ret = JSObject()
        ret.put("running", ConnKeepService.running)
        invoke.resolve(ret)
    }

    /**
     * 连接前把「附近的设备」两个权限一起要齐（Android 12+）。
     *
     * 为什么不能只申请 BLUETOOTH_CONNECT：SPP 建链本身只要 CONNECT，但实测 vivo ROM
     * 在 BLUETOOTH_SCAN 被拒时 SDP / RFCOMM 通道探测会直接失败 —— 上层只能看到
     * 「未发现设备」，表现就是「哪个手环都连不上」。用户清数据 / 重装后权限被重置，
     * 而插件里只有 connect 那条路会申请权限（只含 CONNECT），SCAN 永远不会被问到。
     * 所以连接入口先调这个方法；已经齐了则不发弹窗。
     */
    @Command
    fun ensureBtPermissions(invoke: Invoke) {
        val missing = missingBtPermissions()
        if (missing.isEmpty()) {
            val ret = JSObject()
            ret.put("granted", true)
            invoke.resolve(ret)
            return
        }
        val request = {
            try {
                PluginManager.requestPermissions(missing) { _ ->
                    // 不看回调里的 map（不同 ROM 回报字段不一致），以系统当前的真实授权状态为准
                    val ret = JSObject()
                    ret.put("granted", missingBtPermissions().isEmpty())
                    invoke.resolve(ret)
                }
            } catch (e: Exception) {
                invoke.reject("BT_PERMISSION_FAILED", e.message ?: "无法申请蓝牙权限")
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) request() else activity.runOnUiThread(request)
    }

    /**
     * 手机型号与系统版本（只给失败打点用）。
     *
     * 为什么需要：第一次连不上手环时，诊断里的「手环型号」是空的 —— 后台只能看到
     * 一串 IP，CGNAT 下不同买家会同 IP，根本分不清是谁。手机型号 + App 安装标识
     * 才能把「同一台手环、不同手机/不同人」区分开。不含任何账号信息。
     */
    @Command
    fun deviceInfo(invoke: Invoke) {
        val manufacturer = (Build.MANUFACTURER ?: "").trim()
        val model = (Build.MODEL ?: "").trim()
        val ret = JSObject()
        ret.put("model", listOf(manufacturer, model).filter { it.isNotEmpty() }.joinToString(" "))
        ret.put("os", "Android ${Build.VERSION.RELEASE} (SDK ${Build.VERSION.SDK_INT})")
        invoke.resolve(ret)
    }

    /** Android 12+ 需要 BLUETOOTH_SCAN / CONNECT；Android 6~11 BLE 扫描需要 ACCESS_FINE_LOCATION。 */
    private fun missingBtPermissions(): Array<String> {
        val req = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            listOf(
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.BLUETOOTH_CONNECT,
            )
        } else {
            listOf(Manifest.permission.ACCESS_FINE_LOCATION)
        }
        return req.filter {
            ContextCompat.checkSelfPermission(activity, it) != PackageManager.PERMISSION_GRANTED
        }.toTypedArray()
    }

    @Command
    fun openAppSettings(invoke: Invoke) {
        // 拉起系统页要吞掉异常（在 UI 线程里抛 = 直接崩，不能只 try 外层）
        val launch = {
            if (startActivitySafely(appDetailsIntent())) invoke.resolve()
            else invoke.reject("OPEN_SETTINGS_FAILED", "无法打开系统设置页")
        }
        if (Looper.myLooper() == Looper.getMainLooper()) launch() else activity.runOnUiThread(launch)
    }

    @Command
    fun openBluetoothSettings(invoke: Invoke) {
        val launch = {
            val intent = Intent(Settings.ACTION_BLUETOOTH_SETTINGS)
            if (startActivitySafely(intent)) invoke.resolve()
            else invoke.reject("OPEN_BT_SETTINGS_FAILED", "无法打开系统蓝牙设置")
        }
        if (Looper.myLooper() == Looper.getMainLooper()) launch() else activity.runOnUiThread(launch)
    }

    /**
     * 小米运动健康 / Zepp Life / vivo 健康的安装与「强制停止」状态。
     *
     * 为什么只能查到这些：Android 10+ 普通应用拿不到别的 App 是否正在运行/是否连着手环。
     * `FLAG_STOPPED` 是唯一可靠的公共信号（用户去「应用信息 → 强行停止」后置位）；
     * 没置位只代表「没被强停」，不代表它在前台。所以前端文案只能说「已安装（未强停）」，
     * 不能写成「正在运行」。
     *
     * 包可见性靠 AndroidManifest 里的 <queries> 声明（不需要危险权限）。
     */
    @Command
    fun miFitnessStatus(invoke: Invoke) {
        val pm = activity.packageManager
        val apps = JSArray()
        for (pkg in FITNESS_PACKAGES) {
            val obj = JSObject()
            obj.put("package", pkg)
            try {
                @Suppress("DEPRECATION")
                val info = pm.getPackageInfo(pkg, 0)
                val ai = info.applicationInfo
                obj.put("installed", true)
                obj.put("version", info.versionName ?: "")
                obj.put("label", ai?.let { pm.getApplicationLabel(it).toString() } ?: "")
                obj.put("stopped", ai?.let { (it.flags and ApplicationInfo.FLAG_STOPPED) != 0 } ?: false)
            } catch (e: Exception) {
                // NameNotFound / 包可见性限制：都按「没装」处理，不让它变成上层错误
                obj.put("installed", false)
                obj.put("version", "")
                obj.put("label", "")
                obj.put("stopped", false)
            }
            apps.put(obj)
        }
        val ret = JSObject()
        ret.put("apps", apps)
        invoke.resolve(ret)
    }

    /**
     * 打开指定 App 的「应用信息」页（用户在那里点「强行停止」）。
     * 只允许已知的健身类包名（含 vivo 健康），避免这个命令变成任意 Intent 跳转。
     */
    @Command
    fun openPackageSettings(invoke: Invoke) {
        val args = invoke.parseArgs(PackageArg::class.java)
        if (args.packageName !in FITNESS_PACKAGES) {
            invoke.reject("PACKAGE_NOT_ALLOWED", "只支持打开小米运动健康/Zepp Life/vivo 健康的应用信息页")
            return
        }
        val launch = {
            val intent = Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:${args.packageName}")
            )
            if (startActivitySafely(intent)) invoke.resolve()
            else invoke.reject("OPEN_SETTINGS_FAILED", "无法打开应用信息页")
        }
        if (Looper.myLooper() == Looper.getMainLooper()) launch() else activity.runOnUiThread(launch)
    }

    /**
     * 「后台保持连接」一键入口：按最能帮到用户的那一步走，并如实回报做了什么。
     *
     * 判定顺序：
     *  1. 已经允许（或系统 < 6.0，本来就豁免）→ `already`
     *  2. 从没弹过系统对话框 → 弹「是否允许应用不受电池优化限制？」→ `dialog`
     *     （ROM 把这个对话框藏了/拉不起来 → 退到应用信息页 → `settings`）
     *  3. 弹过一次还没允许（上次被关掉/拒绝）→ 直接开应用信息页 → `settings`
     *     ★ 为什么必须有第 3 步：真机实测（vivo）第二次点这个对话框**什么都不显示**，
     *       用户看到的就是「点了没反应」；第二次起直接给设置页，保证每次点都有东西出来。
     *  任何界面都打不开 → `failed`（前端给一句手动操作指引）
     */
    @Command
    fun batteryHelp(invoke: Invoke) {
        val planned = when {
            Build.VERSION.SDK_INT < Build.VERSION_CODES.M -> "already"
            isIgnoringBatteryOptimizations() -> "already"
            !prefs.getBoolean(ASKED_DIALOG_KEY, false) -> {
                prefs.edit().putBoolean(ASKED_DIALOG_KEY, true).apply()
                "dialog"
            }
            else -> "settings"
        }
        val launch = {
            val actual = when (planned) {
                "dialog" ->
                    if (startActivitySafely(ignoreBatteryIntent())) "dialog"
                    else if (startActivitySafely(appDetailsIntent())) "settings"
                    else "failed"
                "settings" -> if (startActivitySafely(appDetailsIntent())) "settings" else "failed"
                else -> planned
            }
            val ret = JSObject()
            ret.put("result", actual)
            invoke.resolve(ret)
        }
        if (Looper.myLooper() == Looper.getMainLooper()) launch() else activity.runOnUiThread(launch)
    }

    /** 拉起小米运动健康（主包 com.mi.health，未装则尝试 com.xiaomi.wearable） */
    @Command
    fun openMiFitness(invoke: Invoke) {
        val launch = {
            val pm = activity.packageManager
            val intent = listOf("com.mi.health", "com.xiaomi.wearable")
                .firstNotNullOfOrNull { pkg -> pm.getLaunchIntentForPackage(pkg) }
            if (intent != null && startActivitySafely(intent)) {
                invoke.resolve()
            } else {
                invoke.reject("MI_FITNESS_NOT_FOUND", "未检测到小米运动健康，请先安装并连接手环")
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) launch() else activity.runOnUiThread(launch)
    }

    private val logExecutor = Executors.newSingleThreadExecutor()

    private sealed class ExtractOutcome {
        data class Ok(val obj: JSObject) : ExtractOutcome()
        data object NotFound : ExtractOutcome()
        data object TooLarge : ExtractOutcome()
        data class ReadFailed(val reason: String) : ExtractOutcome()
    }

    /** 清理本插件遗留的临时日志副本（含明文密钥，不长期留盘） */
    private fun purgeStaleLogTempFiles() {
        runCatching {
            activity.cacheDir.listFiles()?.forEach { f ->
                if (f.isFile && f.name.startsWith("mi_fitness_log_")) {
                    f.delete()
                }
            }
        }
    }

    /** 返回系统已配对的经典/双模蓝牙设备（日志缺 MAC 时直接补全真实 SPP 地址） */
    @SuppressLint("MissingPermission")
    @Command
    fun listBondedBluetoothDevices(invoke: Invoke) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ContextCompat.checkSelfPermission(activity, Manifest.permission.BLUETOOTH_CONNECT) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            invoke.reject("BT_PERMISSION_MISSING", "缺少蓝牙连接权限，请先允许「附近的设备」权限")
            return
        }
        try {
            val mgr = activity.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
            val adapter = mgr?.adapter
            if (adapter == null) {
                invoke.reject("BT_UNAVAILABLE", "当前设备不支持蓝牙")
                return
            }
            if (!adapter.isEnabled) {
                invoke.reject("BT_DISABLED", "系统蓝牙未开启，请先打开蓝牙")
                return
            }
            val arr = JSArray()
            val bonded = adapter.bondedDevices ?: emptySet()
            for (dev in bonded) {
                val addr = dev.address?.trim().orEmpty()
                if (addr.isEmpty()) continue
                val item = JSObject()
                item.put("name", runCatching { dev.name }.getOrNull().orEmpty())
                item.put("addr", addr)
                arr.put(item)
            }
            val ret = JSObject()
            ret.put("devices", arr)
            invoke.resolve(ret)
        } catch (e: SecurityException) {
            invoke.reject("BT_PERMISSION_MISSING", "缺少蓝牙权限，请在系统设置开启「附近的设备」")
        } catch (e: Exception) {
            invoke.reject("BT_LIST_FAILED", e.message ?: "读取已配对蓝牙设备失败")
        }
    }

    /**
     * 读取小米运动健康导出的日志（固定目录 Download/wearablelog）。
     *
     * 首次调用通过 ACTION_OPEN_DOCUMENT_TREE 并设置 EXTRA_INITIAL_URI 直达该目录；
     * 仅在所选目录实际提取到合法日志后才持久化该目录，避免选错目录后卡死。
     * 传入 forcePick=true 可随时强制重新选择目录。
     */
    @Command
    fun readMiFitnessLog(invoke: Invoke) {
        val forcePick = runCatching { invoke.parseArgs(ReadLogArg::class.java).forcePick }.getOrDefault(false)
        if (!forcePick) {
            val saved = prefs.getString(LOG_TREE_URI_KEY, null)?.let { runCatching { Uri.parse(it) }.getOrNull() }
            if (saved != null && hasPersistedReadPermission(saved)) {
                logExecutor.execute {
                    purgeStaleLogTempFiles()
                    when (val outcome = extractLatestLogFromTree(saved)) {
                        is ExtractOutcome.Ok -> invoke.resolve(outcome.obj)
                        is ExtractOutcome.TooLarge -> invoke.reject(
                            "LOG_TOO_LARGE",
                            "最新导出日志超过 40 MB，请重新在小米运动健康导出一次新日志或重选目录"
                        )
                        is ExtractOutcome.ReadFailed -> invoke.reject(
                            "LOG_READ_FAILED",
                            "无法读取日志文件（${outcome.reason}），可点击「重选目录」重新授权"
                        )
                        is ExtractOutcome.NotFound -> {
                            if (isTreeAccessible(saved)) {
                                invoke.reject(
                                    "LOG_NOT_FOUND",
                                    "这个文件夹里没找到日志，请先在小米运动健康导出日志，或点击下方「重新选择日志文件夹」选「下载 / wearablelog」"
                                )
                            } else {
                                openLogTreePicker(invoke)
                            }
                        }
                    }
                }
                return
            }
        }
        openLogTreePicker(invoke)
    }

    private fun openLogTreePicker(invoke: Invoke) {
        val launch = {
            try {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                    addFlags(
                        Intent.FLAG_GRANT_READ_URI_PERMISSION or
                            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
                            Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
                    )
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        putExtra(DocumentsContract.EXTRA_INITIAL_URI, Uri.parse(WEARABLE_LOG_INITIAL_URI))
                    }
                }
                startActivityForResult(invoke, intent, "onLogTreePicked")
            } catch (e: Exception) {
                invoke.reject("LOG_PICKER_FAILED", e.message ?: "无法打开文件夹授权")
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) launch() else activity.runOnUiThread(launch)
    }

    @ActivityCallback
    fun onLogTreePicked(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) {
            invoke.reject("LOG_PICKER_CANCELLED", "已取消文件夹授权")
            return
        }
        val treeUri = result.data?.data
        if (treeUri == null) {
            invoke.reject("LOG_PICKER_EMPTY", "未获取到日志目录")
            return
        }
        val takeFlags = (result.data?.flags ?: 0) and
            (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        logExecutor.execute {
            purgeStaleLogTempFiles()
            when (val outcome = extractLatestLogFromTree(treeUri)) {
                is ExtractOutcome.Ok -> {
                    // 只有真正提取到有效日志后才持久化该目录，防止选错目录被锁死
                    runCatching {
                        activity.contentResolver.takePersistableUriPermission(
                            treeUri,
                            if (takeFlags != 0) takeFlags else Intent.FLAG_GRANT_READ_URI_PERMISSION
                        )
                        prefs.edit().putString(LOG_TREE_URI_KEY, treeUri.toString()).apply()
                    }.onFailure { e ->
                        android.util.Log.w("ConnKeep", "持久化日志目录权限失败: ${e.message}")
                    }
                    invoke.resolve(outcome.obj)
                }
                is ExtractOutcome.TooLarge -> invoke.reject(
                    "LOG_TOO_LARGE",
                    "所选目录中的最新日志超过 40 MB，无法解析"
                )
                is ExtractOutcome.ReadFailed -> invoke.reject(
                    "LOG_READ_FAILED",
                    "无法读取所选目录中的日志（${outcome.reason}）"
                )
                is ExtractOutcome.NotFound -> invoke.reject(
                    "LOG_NOT_FOUND",
                    "所选文件夹里没找到日志，请确认选的是「下载 / wearablelog」且刚在小米运动健康导出过日志"
                )
            }
        }
    }

    private fun hasPersistedReadPermission(uri: Uri): Boolean =
        activity.contentResolver.persistedUriPermissions.any { it.uri == uri && it.isReadPermission }

    private fun isTreeAccessible(treeUri: Uri): Boolean = try {
        val docId = DocumentsContract.getTreeDocumentId(treeUri)
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId)
        activity.contentResolver.query(
            childrenUri,
            arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID),
            null,
            null,
            null
        )?.use { true } ?: false
    } catch (_: Exception) {
        false
    }

    private fun extractLatestLogFromTree(treeUri: Uri): ExtractOutcome {
        val resolver = activity.contentResolver
        val rootDocId = try {
            DocumentsContract.getTreeDocumentId(treeUri)
        } catch (e: Exception) {
            return ExtractOutcome.ReadFailed(e.message ?: "无效目录")
        }

        data class Candidate(val docId: String, val name: String, val modified: Long, val size: Long)

        fun collect(parentDocId: String, depth: Int, out: MutableList<Candidate>) {
            if (depth > 2 || out.size >= 256) return
            val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
            val projection = arrayOf(
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                DocumentsContract.Document.COLUMN_SIZE
            )
            val cursor = try {
                resolver.query(childrenUri, projection, null, null, null)
            } catch (_: Exception) {
                null
            } ?: return
            cursor.use { c ->
                val idxId = c.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
                val idxName = c.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
                val idxMime = c.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)
                val idxMod = c.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
                val idxSize = c.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)
                while (c.moveToNext() && out.size < 256) {
                    val id = if (idxId >= 0) c.getString(idxId) else continue
                    val name = (if (idxName >= 0) c.getString(idxName) else null) ?: continue
                    val mime = (if (idxMime >= 0) c.getString(idxMime) else null) ?: ""
                    val mod = if (idxMod >= 0 && !c.isNull(idxMod)) c.getLong(idxMod) else 0L
                    val size = if (idxSize >= 0 && !c.isNull(idxSize)) c.getLong(idxSize) else 0L
                    if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                        collect(id, depth + 1, out)
                    } else {
                        val lower = name.lowercase()
                        if (lower.endsWith(".zip") || lower.endsWith(".log") || lower.endsWith(".txt")) {
                            out.add(Candidate(id, name, mod, size))
                        }
                    }
                }
            }
        }

        val candidates = mutableListOf<Candidate>()
        collect(rootDocId, 0, candidates)
        if (candidates.isEmpty()) {
            return ExtractOutcome.NotFound
        }
        val withinLimit = candidates.filter { it.size in 1..MAX_LOG_FILE_BYTES }
        val latest = withinLimit.maxByOrNull { it.modified }
            ?: return if (candidates.any { it.size > MAX_LOG_FILE_BYTES }) {
                ExtractOutcome.TooLarge
            } else {
                ExtractOutcome.NotFound
            }

        val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, latest.docId)
        val outFile = File(activity.cacheDir, "mi_fitness_log_${UUID.randomUUID()}.tmp")
        try {
            val stream = resolver.openInputStream(docUri)
                ?: return ExtractOutcome.ReadFailed("系统拒绝打开该文件")
            stream.use { input ->
                FileOutputStream(outFile).use { output ->
                    val buf = ByteArray(16 * 1024)
                    var total = 0L
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        total += n
                        if (total > MAX_LOG_FILE_BYTES) {
                            outFile.delete()
                            return ExtractOutcome.TooLarge
                        }
                        output.write(buf, 0, n)
                    }
                }
            }
        } catch (e: Exception) {
            android.util.Log.w("ConnKeep", "读取日志文件失败: ${e.message}")
            outFile.delete()
            return ExtractOutcome.ReadFailed(e.message ?: "读取中断")
        }

        return ExtractOutcome.Ok(
            JSObject().apply {
                put("path", outFile.absolutePath)
                put("fileName", latest.name)
            }
        )
    }

    private fun isIgnoringBatteryOptimizations(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
        val pm = activity.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
        return runCatching { pm.isIgnoringBatteryOptimizations(activity.packageName) }.getOrDefault(false)
    }

    private fun ignoreBatteryIntent() = Intent(
        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
        Uri.parse("package:${activity.packageName}")
    )

    private fun appDetailsIntent() = Intent(
        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
        Uri.parse("package:${activity.packageName}")
    )

    /** 拉起一个系统页面；失败返回 false（不崩） */
    private fun startActivitySafely(intent: Intent): Boolean = try {
        activity.startActivity(intent)
        true
    } catch (e: Exception) {
        android.util.Log.w("ConnKeep", "startActivity 失败: ${e.message}")
        false
    }

    private val prefs by lazy {
        activity.getSharedPreferences("connkeep", Context.MODE_PRIVATE)
    }

    private fun hasNotificationPermission(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED

    /** 只在第一次 start 时申请一次；被拒不再打扰（保活本身不依赖它） */
    private fun requestNotificationPermissionOnce() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (hasNotificationPermission() || notificationAsked) return
        notificationAsked = true
        val ask = {
            ActivityCompat.requestPermissions(
                activity,
                arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                REQ_NOTIFICATION
            )
        }
        activity.runOnUiThread(ask)
    }

    private var notificationAsked = false

    private companion object {
        const val REQ_NOTIFICATION = 1002
        /** 「电池优化对话框已经弹过」的本地标记（见 batteryHelp 的判定顺序第 3 步） */
        const val ASKED_DIALOG_KEY = "asked_battery_dialog"
        const val LOG_TREE_URI_KEY = "mi_fitness_log_tree_uri"
        const val WEARABLE_LOG_INITIAL_URI =
            "content://com.android.externalstorage.documents/document/primary%3ADownload%2Fwearablelog"
        const val MAX_LOG_FILE_BYTES = 40L * 1024L * 1024L

        /** 中国版小米运动健康（com.mi.health）、国际版 Mi Fitness、Zepp Life、旧版小米穿戴、vivo 健康 */
        val FITNESS_PACKAGES = listOf(
            "com.mi.health",
            "com.xiaomi.wearable",
            "com.xiaomi.hm.health",
            "com.xiaomi.miwear",
            "com.vivo.health"
        )
    }
}
