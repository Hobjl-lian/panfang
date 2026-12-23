package com.wristry.app.livephoto

import android.app.Activity
import android.content.ContentUris
import android.provider.MediaStore
import android.util.Base64
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject

@InvokeArg
class FindPairedVideoArgs {
  lateinit var name: String
}

/**
 * 实况照片的配对视频查询。
 *
 * vivo（OriginOS）把实况照片存成「JPG + 同名 MP4」两个文件，JPG 本身不带视频；
 * 网页的 file input 只能拿到 JPG。这里按照片文件名去系统媒体库找同名视频，
 * 找到就返回 base64，让前端继续走普通视频链路。
 */
class LivePhotoPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun findPairedVideo(invoke: Invoke) {
    val args = invoke.parseArgs(FindPairedVideoArgs::class.java)
    val imageName = args.name
    LivePhotoPermission.ensure(activity) { granted ->
      if (!granted) {
        invoke.reject("没有相册视频权限，读不到实况照片的配对视频")
        return@ensure
      }
      Thread {
        try {
          val video = queryPairedVideo(imageName)
          val out = JSObject()
          if (video != null) out.put("video", video) else out.put("video", JSONObject.NULL)
          invoke.resolve(out)
        } catch (e: Exception) {
          invoke.reject("查询配对视频失败: ${e.message}")
        }
      }.start()
    }
  }

  private fun queryPairedVideo(imageName: String): JSObject? {
    val base = imageName.substringBeforeLast('.')
    if (base.isEmpty()) return null
    val resolver = activity.contentResolver
    val candidates = listOf("$base.mp4", "$base.MP4", "$base.mov", "$base.MOV", "$base.m4v")
    for (candidate in candidates) {
      val cursor = try {
        resolver.query(
          MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
          arrayOf(
            MediaStore.Video.Media._ID,
            MediaStore.Video.Media.DISPLAY_NAME,
            MediaStore.Video.Media.SIZE
          ),
          "${MediaStore.Video.Media.DISPLAY_NAME} = ?",
          arrayOf(candidate),
          null
        )
      } catch (_: Exception) {
        null
      } ?: continue

      cursor.use { c ->
        while (c.moveToNext()) {
          val id = c.getLong(0)
          val display = c.getString(1) ?: candidate
          val size = c.getLong(2)
          // 太小的多半是缩略图/坏文件，太大的超过 App 的素材上限
          if (size <= 0 || size > MAX_BYTES) continue
          val uri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id)
          val bytes = try {
            resolver.openInputStream(uri)?.use { it.readBytes() }
          } catch (_: Exception) {
            null
          } ?: continue
          if (bytes.isEmpty()) continue
          val obj = JSObject()
          obj.put("b64", Base64.encodeToString(bytes, Base64.NO_WRAP))
          obj.put("name", display)
          return obj
        }
      }
    }
    return null
  }

  private companion object {
    /** 与前端 saveVideo 的 80MB 上限保持一致 */
    const val MAX_BYTES = 80L * 1024 * 1024
  }
}
