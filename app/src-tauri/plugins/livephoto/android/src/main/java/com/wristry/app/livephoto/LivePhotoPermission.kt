package com.wristry.app.livephoto

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

/**
 * 相册视频权限的申请与回调。
 *
 * Tauri 的 Plugin 基类不转发 onRequestPermissionsResult，所以这里用单例挂住回调，
 * 由 MainActivity 覆写 onRequestPermissionsResult 时转发进来。
 */
object LivePhotoPermission {
  const val REQUEST_CODE = 4711

  private var pending: ((Boolean) -> Unit)? = null

  fun requiredPermission(): String =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      Manifest.permission.READ_MEDIA_VIDEO
    } else {
      Manifest.permission.READ_EXTERNAL_STORAGE
    }

  fun ensure(activity: Activity, callback: (Boolean) -> Unit) {
    val permission = requiredPermission()
    if (ContextCompat.checkSelfPermission(activity, permission) == PackageManager.PERMISSION_GRANTED) {
      callback(true)
      return
    }
    pending = callback
    ActivityCompat.requestPermissions(activity, arrayOf(permission), REQUEST_CODE)
  }

  /** MainActivity 收到权限结果后转发进来 */
  fun onResult(requestCode: Int, grantResults: IntArray) {
    if (requestCode != REQUEST_CODE) return
    val cb = pending
    pending = null
    cb?.invoke(grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED)
  }
}
