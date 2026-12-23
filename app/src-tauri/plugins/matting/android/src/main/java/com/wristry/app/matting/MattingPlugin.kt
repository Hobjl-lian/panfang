package com.wristry.app.matting

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.Collections
import java.util.concurrent.Executors
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.roundToInt

@InvokeArg
class SegmentArgs {
  lateinit var modelPath: String
  lateinit var inputPath: String
  lateinit var outputPath: String
  var res: Int = 512
}

/**
 * 端侧景深抠图（BiRefNet lite / ONNX Runtime CPU 推理）。
 *
 * 设计要点：
 * - 推理在单线程池里串行执行，并额外加锁：并发跑两份 768 模型会直接把手机内存打爆；
 * - OrtSession 按 modelPath 缓存复用，模型换版本时才 close 旧 session；
 * - SessionOptions 关闭 CPU Arena（setCPUArenaAllocator(false)），768 输入峰值内存可从 ~2GB 降到 ~1GB；
 * - 输出 alpha 图平滑放大回原图尺寸，只保留照片 RGB + 模型 alpha，写成透明前景 PNG。
 */
class MattingPlugin(private val activity: Activity) : Plugin(activity) {
  private val worker = Executors.newSingleThreadExecutor()
  private val lock = Any()

  private var session: OrtSession? = null
  private var sessionOptions: OrtSession.SessionOptions? = null
  private var sessionModelPath: String? = null

  @Command
  fun modelApk(invoke: Invoke) {
    val out = JSObject()
    out.put("path", activity.applicationInfo.sourceDir)
    invoke.resolve(out)
  }

  @Command
  fun deviceRamMb(invoke: Invoke) {
    try {
      val manager = activity.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
      val info = ActivityManager.MemoryInfo()
      manager.getMemoryInfo(info)
      val out = JSObject()
      out.put("ramMb", info.totalMem / (1024L * 1024L))
      invoke.resolve(out)
    } catch (e: Exception) {
      invoke.reject("读取设备内存失败: ${e.message}")
    }
  }

  @Command
  fun segment(invoke: Invoke) {
    val args = invoke.parseArgs(SegmentArgs::class.java)
    worker.execute {
      try {
        val out = synchronized(lock) { segmentLocked(args) }
        invoke.resolve(out)
      } catch (e: Exception) {
        android.util.Log.e("WFMatting", "segment failed", e)
        invoke.reject("抠图失败: ${e.message ?: e.javaClass.simpleName}")
      }
    }
  }

  @Command
  fun release(invoke: Invoke) {
    worker.execute {
      try {
        synchronized(lock) { closeSessionLocked() }
        invoke.resolve(JSObject())
      } catch (e: Exception) {
        invoke.reject("释放抠图模型失败: ${e.message}")
      }
    }
  }

  // ------------------------------------------------------------ 推理主流程

  private fun segmentLocked(args: SegmentArgs): JSObject {
    val started = System.currentTimeMillis()
    val res = if (args.res in 256..1024) args.res else 512
    val model = File(args.modelPath)
    if (!model.isFile || model.length() <= 0L) {
      throw IllegalStateException("景深模型不存在，请先下载模型")
    }

    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(args.inputPath, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
      throw IllegalStateException("照片无法解码")
    }
    var sample = 1
    while (max(bounds.outWidth, bounds.outHeight) / sample > MAX_DECODE_DIM) {
      sample *= 2
    }
    val decodeOptions = BitmapFactory.Options().apply {
      inSampleSize = sample
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    val original = BitmapFactory.decodeFile(args.inputPath, decodeOptions)
      ?: throw IllegalStateException("照片无法解码")

    try {
      if (original.width <= 0 || original.height <= 0) {
        throw IllegalStateException("照片尺寸异常")
      }
      val input = if (original.width == res && original.height == res) {
        original
      } else {
        Bitmap.createScaledBitmap(original, res, res, true)
      }
      try {
        val inputBuffer = buildInputBuffer(input, res)
        val session = ensureSessionLocked(args.modelPath)
        val mask = runInference(session, inputBuffer, res)

        val alphaBitmap = Bitmap.createBitmap(mask.width, mask.height, Bitmap.Config.ARGB_8888)
        try {
          alphaBitmap.setPixels(mask.pixels, 0, mask.width, 0, 0, mask.width, mask.height)
          val scaledAlpha = if (mask.width == original.width && mask.height == original.height) {
            alphaBitmap
          } else {
            Bitmap.createScaledBitmap(alphaBitmap, original.width, original.height, true)
          }
          try {
            val fg = composeForeground(original, scaledAlpha)
            try {
              writePng(fg, args.outputPath)
            } finally {
              fg.recycle()
            }
          } finally {
            if (scaledAlpha !== alphaBitmap) scaledAlpha.recycle()
          }
        } finally {
          alphaBitmap.recycle()
        }
      } finally {
        if (input !== original) input.recycle()
      }

      val out = JSObject()
      out.put("elapsedMs", System.currentTimeMillis() - started)
      out.put("width", original.width)
      out.put("height", original.height)
      out.put("res", res)
      return out
    } finally {
      original.recycle()
    }
  }

  /** 照片缩放到 res×res 后归一化为 NCHW float32（ImageNet mean/std）。 */
  private fun buildInputBuffer(bitmap: Bitmap, res: Int): FloatBuffer {
    val plane = res * res
    val pixels = IntArray(plane)
    bitmap.getPixels(pixels, 0, res, 0, 0, res, res)

    val buffer = ByteBuffer.allocateDirect(plane * 3 * 4)
      .order(ByteOrder.nativeOrder())
      .asFloatBuffer()
    for (i in 0 until plane) {
      val p = pixels[i]
      val r = ((p shr 16) and 0xFF) / 255.0f
      val g = ((p shr 8) and 0xFF) / 255.0f
      val b = (p and 0xFF) / 255.0f
      buffer.put(i, (r - MEAN[0]) / STD[0])
      buffer.put(plane + i, (g - MEAN[1]) / STD[1])
      buffer.put(2 * plane + i, (b - MEAN[2]) / STD[2])
    }
    buffer.position(0)
    return buffer
  }

  private fun runInference(session: OrtSession, input: FloatBuffer, res: Int): AlphaMask {
    val env = OrtEnvironment.getEnvironment()
    val tensor = OnnxTensor.createTensor(
      env,
      input,
      longArrayOf(1, 3, res.toLong(), res.toLong())
    )
    try {
      val inputName = session.inputNames.firstOrNull()
        ?: throw IllegalStateException("模型没有输入节点")
      val result = session.run(Collections.singletonMap(inputName, tensor))
      try {
        val output = result.get(0) as? OnnxTensor
          ?: throw IllegalStateException("模型输出不是张量")
        val logits: FloatBuffer = output.floatBuffer
          ?: throw IllegalStateException("模型输出不是 float32 张量")
        val shape = output.info.shape
        var outW = res
        var outH = res
        if (shape.size >= 2) {
          val h = shape[shape.size - 2].toInt()
          val w = shape[shape.size - 1].toInt()
          if (h > 0 && w > 0) {
            outH = h
            outW = w
          }
        }
        val count = outW * outH
        if (logits.capacity() < count) {
          throw IllegalStateException("模型输出尺寸异常（$outW×$outH）")
        }
        val pixels = IntArray(count)
        for (i in 0 until count) {
          // sigmoid(logit) → 0..255 alpha；只把 alpha 写进 ARGB，放大时只读 alpha 通道
          val alpha = (255.0 / (1.0 + exp(-logits.get(i).toDouble())))
            .roundToInt()
            .coerceIn(0, 255)
          pixels[i] = alpha shl 24
        }
        return AlphaMask(outW, outH, pixels)
      } finally {
        result.close()
      }
    } finally {
      tensor.close()
    }
  }

  /** 用 alpha 蒙版合成 ARGB_8888 前景；逐行取像素，避免再分配两张整幅 IntArray。 */
  private fun composeForeground(original: Bitmap, mask: Bitmap): Bitmap {
    val w = original.width
    val h = original.height
    val fg = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    val srcRow = IntArray(w)
    val maskRow = IntArray(w)
    val alphaMask = 0xFF000000.toInt()
    for (y in 0 until h) {
      original.getPixels(srcRow, 0, w, 0, y, w, 1)
      mask.getPixels(maskRow, 0, w, 0, y, w, 1)
      for (x in 0 until w) {
        srcRow[x] = (srcRow[x] and 0x00FFFFFF) or (maskRow[x] and alphaMask)
      }
      fg.setPixels(srcRow, 0, w, 0, y, w, 1)
    }
    return fg
  }

  private fun writePng(bitmap: Bitmap, path: String) {
    val file = File(path)
    file.parentFile?.let { if (!it.exists()) it.mkdirs() }
    val ok = FileOutputStream(file).use {
      bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)
    }
    if (!ok) throw IllegalStateException("透明前景 PNG 写入失败")
  }

  // ------------------------------------------------------------ Session 生命周期

  private fun ensureSessionLocked(modelPath: String): OrtSession {
    val current = session
    if (current != null && sessionModelPath == modelPath) return current
    closeSessionLocked()

    val options = OrtSession.SessionOptions()
    try {
      options.setIntraOpNumThreads(4)
      options.setInterOpNumThreads(1)
      // 关键：关闭 CPU Arena 内存池，768 输入的峰值内存可减半
      options.setCPUArenaAllocator(false)
      options.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
      val created = OrtEnvironment.getEnvironment().createSession(modelPath, options)
      session = created
      sessionOptions = options
      sessionModelPath = modelPath
      return created
    } catch (t: Throwable) {
      try {
        options.close()
      } catch (_: Exception) {
      }
      throw t
    }
  }

  private fun closeSessionLocked() {
    try {
      session?.close()
    } catch (_: Exception) {
    }
    try {
      sessionOptions?.close()
    } catch (_: Exception) {
    }
    session = null
    sessionOptions = null
    sessionModelPath = null
  }

  private data class AlphaMask(val width: Int, val height: Int, val pixels: IntArray)

  private companion object {
    /** 超大照片先按 2 的幂降采样，避免原图解码就吃掉几百 MB。 */
    const val MAX_DECODE_DIM = 4096
    val MEAN = floatArrayOf(0.485f, 0.456f, 0.406f)
    val STD = floatArrayOf(0.229f, 0.224f, 0.225f)
  }
}
