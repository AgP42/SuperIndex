package com.superindex

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Point
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.TextView
import com.facebook.react.ReactInstanceManager
import com.facebook.react.ReactNativeHost
import com.facebook.react.ReactRootView
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.bridge.UiThreadUtil
import com.ratta.supernote.pluginlib.modules.PluginModule

/**
 * SuperIndexOverlayModule — the plugin's native side.
 *
 *  • The floating search panel: a system-level window (TYPE_APPLICATION_OVERLAY
 *    first; the plugin runs headless, without a foreground Activity of its own)
 *    hosting a ReactRootView; open / move / resize / close / focusable.
 *  • The heartbeat: a main-looper tick JS uses to keep its waits alive while
 *    the host NOTE/DOC app is in the foreground (RN freezes JS timers then).
 *  • keepAwake: a ref-counted wake lock (window flag fallback) for the length
 *    of a run.
 *  • Files: UTF-8 reads, ranged reads (base64), atomic UTF-8 writes, append,
 *    mkdirs, listDir, walkTree (a whole tree in one call), copy / rename /
 *    delete, storage volumes — all under the plugin's declared permissions.
 *    The short blocking ones run in call order on one thread (fsPool).
 *  • .note walkers on a bounded thread pool: walkNote (the JS walker
 *    src/native/noteTranscripts.ts is the ORACLE — same data) and noteStamps
 *    (footer signatures of many notes in one call).
 *
 * Every @ReactMethod settles its Promise exactly once and resolves a
 * structured {success, code, message} result so JS can branch and the logcat
 * tells the full story.
 */
class SuperIndexOverlayModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

  companion object {
    private const val TAG = "SuperIndexOverlay"
    private const val MODULE_NAME = "SuperIndexOverlay"
    // walkNote regexes, compiled once (audit 2026-09-06: ~5 000 compiles per scan).
    private val RE_RECOGN_TYPE = Regex("<FILE_RECOGN_TYPE:(\\d+)>")
    private val RE_PAGE = Regex("<PAGE(\\d+):(\\d+)>")
    private val RE_PAGEID = Regex("<PAGEID:([^>]+)>")
    private val RE_RECOGNTEXT = Regex("<RECOGNTEXT:(\\d+)>")
    private val RE_KEYWORD_BLOCK = Regex("<KEYWORD_[^:>]*:(\\d+)>")

    // ---- .note block reader (shared by noteStamps and walkNote) ----
    // The file is append-only: the last 4 bytes (LE u32) address the footer
    // block; a block = 4-byte LE length + content. Every address is checked
    // against the file size (stale offsets happen).
    private fun u32le(b: ByteArray, off: Int): Long =
        ((b[off].toLong() and 0xff)) or
        ((b[off + 1].toLong() and 0xff) shl 8) or
        ((b[off + 2].toLong() and 0xff) shl 16) or
        ((b[off + 3].toLong() and 0xff) shl 24)
    private fun readAt(f: java.io.RandomAccessFile, size: Long, off: Long, len: Int): ByteArray? {
      if (off < 0 || len <= 0 || off + len > size) return null
      val buf = ByteArray(len)
      f.seek(off)
      f.readFully(buf)
      return buf
    }
    private fun blockAt(f: java.io.RandomAccessFile, size: Long, addr: Long): ByteArray? {
      if (addr <= 0 || addr + 4 > size) return null
      val lenB = readAt(f, size, addr, 4) ?: return null
      val len = u32le(lenB, 0)
      if (len == 0L || len > 4_000_000L || addr + 4 + len > size) return null
      return readAt(f, size, addr + 4, len.toInt())
    }
    private fun latin1(b: ByteArray): String = String(b, Charsets.ISO_8859_1)
    // The footer keyword string ("…<PAGEn:addr>…"), or null when unreadable.
    private fun footerOf(f: java.io.RandomAccessFile, size: Long): String? {
      if (size < 32) return null
      val magic = readAt(f, size, 0, 6)
      if (magic == null || latin1(magic) != "noteSN") return null
      val tail = readAt(f, size, size - 4, 4) ?: return null
      val footerB = blockAt(f, size, u32le(tail, 0)) ?: return null
      return latin1(footerB)
    }
    private val RE_KEYWORD_PAGE = Regex("<KEYWORDPAGE:(\\d+)>")
    private val RE_KEYWORD_TEXT = Regex("<KEYWORD:([^>]*)>")

    // Sub-window types (need an Activity token).
    private const val FIRST_SUB_WINDOW = 1000
    private const val TYPE_APPLICATION_PANEL = FIRST_SUB_WINDOW + 2
    private const val TYPE_APPLICATION_ATTACHED_DIALOG = FIRST_SUB_WINDOW + 4

    // System-level window types (need SAW permission on Android 8+).
    // Surfaced as constants so the Kotlin compiler is happy without
    // pulling in the framework's @hide flags.
    private const val TYPE_PHONE = 2002
    private const val TYPE_SYSTEM_ALERT = 2003
    private const val TYPE_TOAST = 2005
    private const val TYPE_APPLICATION_OVERLAY = 2038

    // Visual chrome — kept in pixels (not dp) because the e-ink panel
    // pixel density is fixed per device and the overlay is sized in
    // raw pixels via WindowManager.LayoutParams (no Configuration
    // scaling). Tuned for visibility on the Carta-class panels every
    // Supernote uses.
    // v0.4.2 (device feedback): ONE thin frame, drawn here and nowhere else —
    // the React root has no border of its own. No inner padding: the JS
    // measures its content and the window is content + 2 × stroke.
    private const val BORDER_WIDTH_PX = 2
    private const val CORNER_RADIUS_PX = 0f // v0.7.1: square window (rounded corners showed white)
    private const val INNER_PADDING_PX = 0

    // JS-side AppRegistry key for the React component mounted inside
    // the overlay. Registered in index.js via
    // AppRegistry.registerComponent("SuperIndexPanel", () => …).
    // Keep this string in sync with the JS registration.
    private const val REACT_OVERLAY_COMPONENT = "SuperIndexPanel"

    // sn-plugin-lib registers PluginModule under this name (defined as
    // NativePluginManagerSpec.NAME in the SDK's codegen at
    // build/generated/.../NativePluginManagerSpec.java:27). We use it
    // for the string-based getNativeModule lookup in step 1 of the
    // reflection chain — class-based lookup throws because the SDK
    // doesn't carry a @ReactModule annotation on PluginModule.
    private const val MODULE_NAME_NATIVE_PLUGIN_MANAGER = "NativePluginManager"

    // Overlay window state is STATIC (process-wide), not per-instance.
    // PluginHost can recreate this module across a closePluginView /
    // re-open cycle; a per-instance reference would leave the previous
    // instance's window orphaned in the WindowManager — a ghost window
    // that keeps capturing input and can only be cleared by a device
    // restart (and re-adding on top of it crashes the window manager).
    // Keeping it static means any instance can find and remove the one
    // live overlay before opening again.
    private var overlayView: View? = null
    @Volatile private var jsHoldsHeartbeat: Boolean = false
    // Set by invalidate(): main-looper work posted before it must not add a
    // window on a dead React context.
    @Volatile private var invalidated: Boolean = false
    private var layoutParams: WindowManager.LayoutParams? = null
    private var hostWindowManager: WindowManager? = null

    // Heartbeat state is STATIC for the same reason as the window above
    // (audit 2026-07-19 D1): PluginHost recreates the module across
    // close/re-open cycles, and a per-instance Runnable kept re-posting
    // itself every 2.5 s FOREVER (each recreation orphaned one more —
    // doubled events, log spam, no way to stop them). Static state lets
    // any instance cancel the one live runnable before starting its own.
    private var heartbeat: Runnable? = null // main-looper only
    private val heartbeatHandler =
        android.os.Handler(android.os.Looper.getMainLooper())
    // The .note walkers run off the JS thread, but never unbounded (review
    // 2026-09-27 F11: one raw Thread per call, ~4 MB of buffers each — a
    // library-wide burst could exhaust the host process). Three at a time,
    // like the JS scan's three workers.
    private val walkerPool: java.util.concurrent.ExecutorService =
        java.util.concurrent.Executors.newFixedThreadPool(3) { r ->
          Thread(r, "superindex-walk").apply { isDaemon = true }
        }
    // Long jobs (WebDAV transfers, file copies)
    // get their own two threads so they never starve the library scan on the
    // walker pool (audit 2026-11-23).
    private val ioPool: java.util.concurrent.ExecutorService =
        java.util.concurrent.Executors.newFixedThreadPool(2) { r ->
          Thread(r, "superindex-io").apply { isDaemon = true }
        }
    // The short blocking file calls (read / write / append / list / stat /
    // delete / mkdirs) ran inline on the React NativeModules thread, shared with
    // sn-plugin-lib and with the hop move / resize make (audit 2026-11-23). ONE
    // thread, so they still run in the order JS called them (a write, then the
    // read of the same file).
    private val fsPool: java.util.concurrent.ExecutorService =
        java.util.concurrent.Executors.newSingleThreadExecutor { r ->
          Thread(r, "superindex-fs").apply { isDaemon = true }
        }
    // walkTree never enters a folder deeper than this under its root.
    private const val WALK_MAX_DEPTH = 32
    /**
     * A file's date in ms, always from File.lastModified(): JS stores these
     * values (copies, signatures of the documents sent to Mistral) and
     * compares them from one run to the next, so they must never shift by a
     * millisecond. One more stat per entry is the price of that certainty.
     */
    private fun mtimeMsOf(@Suppress("UNUSED_PARAMETER") st: android.system.StructStat, path: String): Long =
      java.io.File(path).lastModified()
    // ONE OkHttp client for the process: connections and TLS sessions are
    // reused; each call derives its timeouts with newBuilder() (which shares
    // the pool and dispatcher).
    private val httpShared: okhttp3.OkHttpClient by lazy {
      okhttp3.OkHttpClient.Builder().followRedirects(false).build()
    }
    // Keep-awake (review 2026-09-27 F39): ref-counted, one wake lock.
    private var awakeUsers = 0
    private var wakeLock: android.os.PowerManager.WakeLock? = null

  }

  override fun getName(): String = MODULE_NAME

  private fun logI(msg: String) {
    Log.i(TAG, msg)
  }
  private fun logW(msg: String) {
    Log.w(TAG, msg)
  }

  @ReactMethod
  fun open(width: Double, height: Double, x: Double, y: Double, promise: Promise) {
    logI("[SUPERINDEX_OVERLAY] open requested width=$width height=$height x=$x y=$y")
    // open() is invoked on the React Native bridge thread
    // (mqt_native_modules), not the UI thread. Everything below
    // creates/touches Android Views and calls WindowManager.addView,
    // both of which must run on the main thread — otherwise the
    // resulting ViewRootImpl claims the bridge thread as the
    // "owning" thread and the next time RN's UIManager (on main
    // thread) tries to populate our ReactRootView's children it
    // throws CalledFromWrongThreadException. The 2026-05-08 16:42
    // device run hit exactly that exception (logcat ViewRootImpl
    // checkThread → ViewGroup.addView → ReactViewGroupManager).
    //
    // UiThreadUtil.runOnUiThread posts to the main looper if not
    // already on it, so reflection helpers below run on the main
    // thread for the rest of the open() flow.
    invalidated = false // a new module instance is alive
    UiThreadUtil.runOnUiThread {
      // Review 2026-09-27 F9: an exception here used to escape the main
      // looper — FATAL EXCEPTION for the whole plugin host, Promise never
      // settled. Now: a failed result, and the host lives.
      try {
        if (invalidated) {
          promise.resolve(buildResult(false, "INVALIDATED", "Module invalidated before the window could open"))
          return@runOnUiThread
        }
        openOnUiThread(width, height, x, y, promise)
      } catch (e: Throwable) {
        val msg = "${e.javaClass.simpleName}: ${e.message}"
        Log.e(TAG, "[SUPERINDEX_OVERLAY] open threw: $msg", e)
        try {
          promise.resolve(buildResult(false, "OPEN_THREW", msg))
        } catch (_: Throwable) {
          // the promise was already settled
        }
      }
    }
  }

  private fun openOnUiThread(
      width: Double,
      height: Double,
      x: Double,
      y: Double,
      promise: Promise,
  ) {
    val appContext = reactApplicationContext.applicationContext
    val canDrawOverlays = canDrawOverlays(appContext)
    logI("[SUPERINDEX_OVERLAY] open: canDrawOverlays=$canDrawOverlays " +
        "sdkInt=${Build.VERSION.SDK_INT}")

    if (overlayView != null) {
      // Already open: KEEP it — a teardown would remount the React panel and
      // reset a window the user has moved/resized. Unless the window died
      // outside removeOverlay (its token Activity gone): then the statics are
      // stale and a fresh open must proceed (final review 2026-09-27).
      if (overlayView?.isAttachedToWindow != true) {
        logW("[SUPERINDEX_OVERLAY] open: stale overlay reference (window gone) — reopening")
        overlayView = null
        layoutParams = null
        hostWindowManager = null
      } else {
      logI("[SUPERINDEX_OVERLAY] open: overlay already exists; keeping it")
      // v0.88 (audit): PluginHost may have recreated this MODULE (fresh React
      // context) while the window survived — the live heartbeat runnable then
      // still emits into the DEAD context and the new JS never hears a beat
      // (context poll and pokes silently stop). Rebind it to THIS instance.
      startHeartbeat()
      promise.resolve(buildResult(true, "ALREADY_OPEN", "Overlay already open"))
      return
      }
    }

    val activity = currentActivity
    val attempts = mutableListOf<AttemptResult>()

    // 1. Activity-attached sub-windows — preferred when available
    //    because they don't need SAW.
    if (activity != null) {
      logI("[SUPERINDEX_OVERLAY] open: foreground activity=" +
          "${activity.javaClass.name}; trying sub-window types first")
      val subWindowTypes = listOf(
          "TYPE_APPLICATION_PANEL" to TYPE_APPLICATION_PANEL,
          "TYPE_APPLICATION_ATTACHED_DIALOG" to TYPE_APPLICATION_ATTACHED_DIALOG,
      )
      for ((typeName, typeValue) in subWindowTypes) {
        val r = tryAddView(
            label = typeName,
            type = typeValue,
            wm = activity.windowManager,
            context = activity,
            width = width, height = height, x = x, y = y,
            tokenSource = activity,
        )
        attempts.add(r)
        if (r.success) {
          succeed(promise, attempts, r)
          return
        }
      }
    } else {
      logW("[SUPERINDEX_OVERLAY] open: getCurrentActivity() returned null; " +
          "skipping sub-window types and falling through to system windows")
    }

    // 2. System window types — work without an Activity, but most
    //    require SAW permission on Android 8+.
    val systemWindowTypes = mutableListOf<Pair<String, Int>>()
    systemWindowTypes.add("TYPE_APPLICATION_OVERLAY" to TYPE_APPLICATION_OVERLAY)
    systemWindowTypes.add("TYPE_PHONE" to TYPE_PHONE)
    systemWindowTypes.add("TYPE_SYSTEM_ALERT" to TYPE_SYSTEM_ALERT)
    systemWindowTypes.add("TYPE_TOAST" to TYPE_TOAST)

    val systemWm = appContext.getSystemService(Context.WINDOW_SERVICE) as? WindowManager
    if (systemWm == null) {
      val msg = "Application context has no WINDOW_SERVICE — cannot fall back."
      Log.e(TAG, "[SUPERINDEX_OVERLAY] open: $msg")
      attempts.add(AttemptResult("APP_CONTEXT_WM", false, msg))
      fail(promise, attempts, "NO_WINDOW_MANAGER", msg, canDrawOverlays)
      return
    }

    for ((typeName, typeValue) in systemWindowTypes) {
      val r = tryAddView(
          label = typeName,
          type = typeValue,
          wm = systemWm,
          context = appContext,
          width = width, height = height, x = x, y = y,
          tokenSource = null,
      )
      attempts.add(r)
      if (r.success) {
        succeed(promise, attempts, r)
        return
      }
    }

    Log.e(TAG, "[SUPERINDEX_OVERLAY] open: ALL window types failed")
    fail(
        promise = promise,
        attempts = attempts,
        code = if (canDrawOverlays) "ADD_VIEW_FAILED" else "NO_OVERLAY_PERMISSION",
        message = "addView failed for every window type. canDrawOverlays=" +
            "$canDrawOverlays. " +
            (if (!canDrawOverlays)
              "The plugin host process does not hold SYSTEM_ALERT_WINDOW; " +
              "system window types require it on Android 8+. " +
              "Resolution requires either: (a) the firmware vendor adds " +
              "SAW to com.ratta.supernote.pluginhost's manifest, or (b) " +
              "the plugin framework exposes a sanctioned overlay API."
            else
              "SAW is granted but every type still failed; check the " +
              "per-type messages in the attempts list."),
        canDrawOverlays = canDrawOverlays,
    )
  }

  /**
   * Returns the actual screen dimensions of the underlying Android
   * Display via `Display.getRealSize()` — this is the panel's real
   * pixel size for whatever device we're on, in the current
   * orientation, regardless of system bars.
   *
   * Works on every Supernote device the SDK supports (A5, A6, A6X,
   * A5X, A6X2, A5X2/Manta) without us having to ship a
   * device-type → dimensions table. Same callsite handles 7.8" and
   * 10.3" panels and portrait/landscape rotations.
   *
   * Returns `{success, width, height, message}` — same convention as
   * the other methods, so the JS side branches on `success`.
   */
  @ReactMethod
  fun getScreenSize(promise: Promise) {
    val ctx = reactApplicationContext.applicationContext
    val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as? WindowManager
    if (wm == null) {
      logW("[SUPERINDEX_OVERLAY] getScreenSize: WINDOW_SERVICE unavailable")
      promise.resolve(buildScreenSizeResult(false, 0, 0,
          "WINDOW_SERVICE unavailable on application context"))
      return
    }
    return try {
      val display = wm.defaultDisplay
      val size = Point()
      display.getRealSize(size)
      logI("[SUPERINDEX_OVERLAY] getScreenSize: width=${size.x} height=${size.y}")
      promise.resolve(buildScreenSizeResult(true, size.x, size.y, "OK"))
    } catch (e: Throwable) {
      val msg = "${e.javaClass.simpleName}: ${e.message}"
      Log.e(TAG, "[SUPERINDEX_OVERLAY] getScreenSize: $msg", e)
      promise.resolve(buildScreenSizeResult(false, 0, 0, msg))
    }
  }

  @ReactMethod
  fun move(x: Double, y: Double, promise: Promise) {
    logI("[SUPERINDEX_OVERLAY] move requested x=$x y=$y")
    // Same UI-thread requirement as open() — wm.updateViewLayout
    // touches the view hierarchy and must run on the thread that
    // owns the ViewRootImpl (which is the main thread because we
    // open() on the main thread).
    UiThreadUtil.runOnUiThread { moveOnUiThread(x, y, promise) }
  }

  private fun moveOnUiThread(x: Double, y: Double, promise: Promise) {
    val view = overlayView
    val viewParams = layoutParams
    val wm = hostWindowManager
    if (view == null || viewParams == null || wm == null) {
      logW("[SUPERINDEX_OVERLAY] move: no overlay open")
      promise.resolve(buildResult(success = false, code = "NOT_OPEN",
          message = "move() called before open()"))
      return
    }
    viewParams.x = x.toInt()
    viewParams.y = y.toInt()
    try {
      wm.updateViewLayout(view, viewParams)
      logI("[SUPERINDEX_OVERLAY] move: SUCCESS x=${viewParams.x} y=${viewParams.y}")
      promise.resolve(buildResult(success = true, code = "OK",
          message = "Overlay moved to x=${viewParams.x} y=${viewParams.y}"))
    } catch (e: Throwable) {
      val msg = "${e.javaClass.simpleName}: ${e.message}"
      Log.e(TAG, "[SUPERINDEX_OVERLAY] move: $msg", e)
      promise.resolve(buildResult(success = false, code = "UPDATE_FAILED",
          message = msg))
    }
  }

  /**
   * Resize the overlay window in place. Same primitive as move() but
   * updates width/height instead of x/y — crucially it reuses the
   * existing view + ReactRootView (no remount), so the panel's React
   * state (messages, input, scroll) survives a resize. Callers clamp
   * to sane bounds on the JS side (min size, screen size).
   */
  @ReactMethod
  fun resize(width: Double, height: Double, promise: Promise) {
    logI("[SUPERINDEX_OVERLAY] resize requested width=$width height=$height")
    UiThreadUtil.runOnUiThread { resizeOnUiThread(width, height, promise) }
  }

  private fun resizeOnUiThread(width: Double, height: Double, promise: Promise) {
    val view = overlayView
    val viewParams = layoutParams
    val wm = hostWindowManager
    if (view == null || viewParams == null || wm == null) {
      logW("[SUPERINDEX_OVERLAY] resize: no overlay open")
      promise.resolve(buildResult(success = false, code = "NOT_OPEN",
          message = "resize() called before open()"))
      return
    }
    viewParams.width = width.toInt()
    viewParams.height = height.toInt()
    try {
      wm.updateViewLayout(view, viewParams)
      logI("[SUPERINDEX_OVERLAY] resize: SUCCESS " +
          "width=${viewParams.width} height=${viewParams.height}")
      promise.resolve(buildResult(success = true, code = "OK",
          message = "Overlay resized to ${viewParams.width}x${viewParams.height}"))
    } catch (e: Throwable) {
      val msg = "${e.javaClass.simpleName}: ${e.message}"
      Log.e(TAG, "[SUPERINDEX_OVERLAY] resize: $msg", e)
      promise.resolve(buildResult(success = false, code = "UPDATE_FAILED",
          message = msg))
    }
  }

  /**
   * Toggle the overlay's focusability at runtime (v0.70, gesture-bug fix).
   * The window opens NON-FOCUSABLE so it can never hold the system input
   * focus (which broke the note app's 2-finger lasso). But the panel
   * TextInput needs the keyboard, which requires a focusable window — so
   * JS calls this with `true` the instant the input is about to focus and
   * `false` when it blurs. Between those, the window is back to
   * non-focusable and cannot steal focus. Uses updateViewLayout like
   * resize/move. FLAG_NOT_TOUCH_MODAL / LAYOUT_NO_LIMITS are preserved.
   */
  @ReactMethod
  fun setPanelFocusable(focusable: Boolean, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      val view = overlayView
      val viewParams = layoutParams
      val wm = hostWindowManager
      if (view == null || viewParams == null || wm == null) {
        promise.resolve(buildResult(success = false, code = "NOT_OPEN",
            message = "setPanelFocusable() called before open()"))
        return@runOnUiThread
      }
      viewParams.flags = if (focusable) {
        viewParams.flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE.inv()
      } else {
        viewParams.flags or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
      }
      try {
        wm.updateViewLayout(view, viewParams)
        promise.resolve(buildResult(success = true, code = "OK",
            message = "focusable=$focusable"))
      } catch (e: Throwable) {
        val msg = "${e.javaClass.simpleName}: ${e.message}"
        Log.e(TAG, "[SUPERINDEX_OVERLAY] setPanelFocusable: $msg", e)
        promise.resolve(buildResult(success = false, code = "UPDATE_FAILED",
            message = msg))
      }
    }
  }

  /**
   * Jump the host app to a specific page of a note (or PDF). Fires the same
   * ACTION_VIEW intent the Dashboard plugin uses: the note editor
   * (NoteInsidePagesActivity) for .note, the Document viewer for .pdf, with
   * `file_path` + a 1-based `page` extra. The action is REQUIRED or the
   * file_path extra is ignored; NEW_TASK is required to start an Activity
   * from the (activity-less) plugin host process. The floating overlay is a
   * system window and stays on top, so the user keeps SuperIndex while the
   * page they searched for opens underneath.
   */
  @ReactMethod
  fun openNoteAt(path: String, page: Double, promise: Promise) {
    logI("[SUPERINDEX_OVERLAY] openNoteAt path=$path page=$page")
    try {
      // .epub opens in the DOCUMENT app too (audit 2026-09-06).
      val isPdf = path.endsWith(".pdf", ignoreCase = true) || path.endsWith(".epub", ignoreCase = true)
      val intent = Intent()
      intent.component =
          if (isPdf) {
            ComponentName(
                "com.supernote.document",
                "com.supernote.document.MainActivity",
            )
          } else {
            ComponentName(
                "com.ratta.supernote.note",
                "com.ratta.supernote.note.view.NoteInsidePagesActivity",
            )
          }
      intent.putExtra("file_path", path)
      // Callers pass a 1-based page. The NOTE app wants exactly that; the
      // DOCUMENT app counts from 0, so the same number landed one page too
      // far on PDFs (device report 2026-08-01: "Go to this page" opened the
      // next page). Convert per host.
      val p = page.toInt()
      val target = if (isPdf) (p - 1).coerceAtLeast(0) else p
      if (p > 0) {
        intent.putExtra("page", target)
      }
      intent.action = Intent.ACTION_VIEW
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      reactApplicationContext.startActivity(intent)
      promise.resolve(buildResult(true, "OK", "Opened $path p$p (extra=$target)"))
    } catch (e: Throwable) {
      val msg = "${e.javaClass.simpleName}: ${e.message}"
      Log.e(TAG, "[SUPERINDEX_OVERLAY] openNoteAt: $msg", e)
      promise.resolve(buildResult(false, "OPEN_FAILED", msg))
    }
  }

  @ReactMethod
  fun close(promise: Promise) {
    logI("[SUPERINDEX_OVERLAY] close requested")
    // wm.removeView() and ReactRootView.unmountReactApplication()
    // both touch the view hierarchy and must run on the main thread.
    UiThreadUtil.runOnUiThread { closeOnUiThread(promise) }
  }

  /**
   * Create a directory (and its missing parents). Companion to
   * writeFileUtf8, which refuses a missing parent on purpose — the
   * EXPORT module mirrors folder trees under /EXPORT and sets them up
   * with this before writing.
   */
  @ReactMethod
  fun mkdirs(path: String, promise: Promise) {
    fsPool.execute {
      logI("[SUPERINDEX_OVERLAY] mkdirs path=$path")
      try {
        val dir = java.io.File(path)
        // OK only when a directory is there afterwards: a FILE at the path is a failure.
        val ok = dir.mkdirs() || dir.isDirectory
        promise.resolve(buildResult(success = ok,
            code = if (ok) "OK" else "MKDIR_FAILED",
            message = if (!ok && dir.isFile) "A file is in the way: $path" else path))
      } catch (e: Throwable) {
        val msg = "${e.javaClass.simpleName}: ${e.message}"
        Log.e(TAG, "[SUPERINDEX_OVERLAY] mkdirs: $msg", e)
        promise.resolve(buildResult(success = false, code = "MKDIR_FAILED", message = msg))
      }
    }
  }

  /**
   * Random-access file read: `length` bytes from `offset`, base64.
   * length=0 → just the fileSize (stat). The .note metadata walker uses
   * this to read ~20 small blocks instead of fetch(file://)-ing whole
   * multi-MB notes through the JS bridge (measured 16 s for 5.5 MB —
   * the config UI jank of 2026-07-12).
   */
  @ReactMethod
  fun readFileRange(path: String, offset: Double, length: Double, promise: Promise) {
    fsPool.execute {
      try {
        val f = java.io.RandomAccessFile(path, "r")
        try {
          val size = f.length()
          val map = Arguments.createMap()
          map.putBoolean("success", true)
          map.putDouble("fileSize", size.toDouble())
          val off = offset.toLong().coerceIn(0L, size)
          val len = length.toLong().coerceAtMost(size - off).toInt()
          if (len > 0) {
            val buf = ByteArray(len)
            f.seek(off)
            f.readFully(buf)
            map.putString("bytesB64",
                android.util.Base64.encodeToString(buf, android.util.Base64.NO_WRAP))
          } else {
            map.putString("bytesB64", "")
          }
          promise.resolve(map)
        } finally {
          f.close()
        }
      } catch (e: Throwable) {
        val msg = "${e.javaClass.simpleName}: ${e.message}"
        Log.e(TAG, "[SUPERINDEX_OVERLAY] readFileRange: $msg")
        val map = Arguments.createMap()
        map.putBoolean("success", false)
        map.putString("message", msg)
        promise.resolve(map)
      }
    }
  }

  /**
   * Footer signatures for MANY notes in ONE bridge call (audit 2026-09-06:
   * the warm scan cost 4 round trips per note, 532 for the library, and
   * ~100 ms each while the Document app held the foreground). Same value as
   * the JS footerSignature(readFooterRevs()): "page:addr;page:addr;…" with
   * 0-indexed pages in ascending order, a later <PAGEn:> entry overriding an
   * earlier one. "" when the file cannot be read.
   */
  // ---- 1.12: titles, writing times and links of a note ----
  // Reads only what it needs: the header (FILE_ID), the footer (TITLE_ and
  // LINKO_ blocks), each page's block, and the recognised words of a page
  // with a title. (The iink zip's dates are not used: the tablet resets
  // them when it saves a page again.)
  private val reFileId = Regex("<FILE_ID:([^>]+)>")
  private val reTitle = Regex("<TITLE_(\\d{4})\\d*:(\\d+)>")
  private val reLink = Regex("<LINKO_(\\d{4})\\d*:(\\d+)>")
  private val reTag = Regex("<([A-Z_]+):([^>]*)>")
  private val PX_PER_MM = 300.0 / 25.4

  private fun tags(s: String): Map<String, String> {
    val m = HashMap<String, String>()
    for (t in reTag.findAll(s)) m.putIfAbsent(t.groupValues[1], t.groupValues[2])
    return m
  }
  private fun b64(s: String?): String {
    if (s == null || s.isEmpty() || s == "none" || s == "0") return ""
    return try {
      String(android.util.Base64.decode(s, android.util.Base64.DEFAULT), Charsets.UTF_8)
    } catch (e: Throwable) { "" }
  }
  // The words the tablet recognised inside a box (px) of a page.
  private fun wordsIn(recogn: org.json.JSONObject?, x: Double, y: Double, w: Double, h: Double): String {
    val els = recogn?.optJSONArray("elements") ?: return ""
    data class W(val t: String, val y: Double, val x: Double)
    val ws = ArrayList<W>()
    for (i in 0 until els.length()) {
      val words = els.optJSONObject(i)?.optJSONArray("words") ?: continue
      for (k in 0 until words.length()) {
        val wd = words.optJSONObject(k) ?: continue
        val label = wd.optString("label").trim()
        val bb = wd.optJSONObject("bounding-box") ?: continue
        if (label.isEmpty()) continue
        val cx = (bb.optDouble("x") + bb.optDouble("width") / 2) * PX_PER_MM
        val cy = (bb.optDouble("y") + bb.optDouble("height") / 2) * PX_PER_MM
        if (cx >= x && cx <= x + w && cy >= y && cy <= y + h) ws.add(W(label, bb.optDouble("y"), bb.optDouble("x")))
      }
    }
    return ws.joinToString(" ") { it.t }
  }

  /**
   * 1.12: {fileId, titles:[{p, level, y, words}],
   * links:[{p, y, x, type, file, fileId, pageId, objPage, text}]}, pages 0-based.
   */
  @ReactMethod
  fun noteDetails(path: String, promise: Promise) {
    walkerPool.execute {
      try {
        val f = java.io.RandomAccessFile(path, "r")
        try {
          val size = f.length()
          val out = org.json.JSONObject()
          val footer = footerOf(f, size)
          if (footer == null) {
            promise.resolve(buildResult(success = false, code = "NOT_A_NOTE", message = path))
            return@execute
          }
          val head = readAt(f, size, 0, minOf(size, 8192L).toInt())
          if (head != null) reFileId.find(latin1(head))?.let { out.put("fileId", it.groupValues[1]) }
          val pageBlocks = HashMap<Int, String>()
          for (m in RE_PAGE.findAll(footer)) {
            val p = m.groupValues[1].toInt() - 1
            val b = blockAt(f, size, m.groupValues[2].toLong()) ?: continue
            if (p >= 0) pageBlocks[p] = latin1(b)
          }
          val recognOf = HashMap<Int, org.json.JSONObject?>()
          fun recogn(p: Int): org.json.JSONObject? = recognOf.getOrPut(p) {
            val meta = pageBlocks[p] ?: return@getOrPut null
            val a = RE_RECOGNTEXT.find(meta)?.groupValues?.get(1)?.toLongOrNull() ?: return@getOrPut null
            val b = blockAt(f, size, a) ?: return@getOrPut null
            try {
              org.json.JSONObject(String(android.util.Base64.decode(latin1(b), android.util.Base64.DEFAULT), Charsets.UTF_8))
            } catch (e: Throwable) { null }
          }
          val titles = org.json.JSONArray()
          for (m in reTitle.findAll(footer)) {
            try {
              val p = m.groupValues[1].toInt() - 1
              val b = blockAt(f, size, m.groupValues[2].toLong()) ?: continue
              val t = tags(latin1(b))
              val r = (t["TITLERECT"] ?: "").split(",").mapNotNull { it.trim().toDoubleOrNull() }
              val o = org.json.JSONObject()
              o.put("p", p)
              o.put("level", t["TITLELEVEL"]?.toIntOrNull() ?: 1)
              if (r.size == 4) {
                o.put("y", r[1]); o.put("x", r[0])
                o.put("words", wordsIn(recogn(p), r[0], r[1], r[2], r[3]))
              }
              titles.put(o)
            } catch (e: Throwable) { }
          }
          out.put("titles", titles)
          val links = org.json.JSONArray()
          for (m in reLink.findAll(footer)) {
            try {
              val b = blockAt(f, size, m.groupValues[2].toLong()) ?: continue
              val t = tags(latin1(b))
              val r = (t["LINKRECT"] ?: "").split(",").mapNotNull { it.trim().toDoubleOrNull() }
              val o = org.json.JSONObject()
              o.put("p", m.groupValues[1].toInt() - 1)
              o.put("y", if (r.size == 4) r[1] else 0.0)
              o.put("x", if (r.size == 4) r[0] else 0.0)
              o.put("type", t["LINKTYPE"]?.toIntOrNull() ?: -1)
              o.put("inout", t["LINKINOUT"]?.toIntOrNull() ?: 0)
              o.put("file", b64(t["LINKFILE"]))
              o.put("fileId", t["LINKFILEID"] ?: "")
              o.put("pageId", t["PAGEID"] ?: "")
              o.put("objPage", t["OBJPAGE"]?.toIntOrNull() ?: 0)
              o.put("text", b64(t["SHOWTEXT"]).ifEmpty { b64(t["FULLTEXT"]) })
              links.put(o)
            } catch (e: Throwable) { }
          }
          out.put("links", links)
          val map = Arguments.createMap()
          map.putBoolean("success", true)
          map.putString("json", out.toString())
          promise.resolve(map)
        } finally {
          f.close()
        }
      } catch (e: Throwable) {
        promise.resolve(buildResult(success = false, code = "READ_FAILED", message = "${e.javaClass.simpleName}: ${e.message}"))
      }
    }
  }

  /** 1.12: each note's FILE_ID (from its header), "" when unreadable. */
  @ReactMethod
  fun noteFileIds(paths: ReadableArray, promise: Promise) {
    // the array is read here, on the bridge thread (as noteStamps does)
    val list = ArrayList<String>()
    for (i in 0 until paths.size()) paths.getString(i)?.let { list.add(it) }
    walkerPool.execute {
      val map = Arguments.createMap()
      for (p in list) {
        var id = ""
        try {
          java.io.RandomAccessFile(p, "r").use { f ->
            val size = f.length()
            val head = readAt(f, size, 0, minOf(size, 8192L).toInt())
            if (head != null && latin1(head).startsWith("noteSN")) {
              id = reFileId.find(latin1(head))?.groupValues?.get(1) ?: ""
            }
          }
        } catch (e: Throwable) { }
        map.putString(p, id)
      }
      promise.resolve(map)
    }
  }

  @ReactMethod
  fun noteStamps(paths: ReadableArray, promise: Promise) {
    // The array is read here, on the bridge thread, before the hop.
    val list = (0 until paths.size()).mapNotNull { paths.getString(it) }
    // Up to three workers (the pool's size) share the list: each takes the
    // next path not yet taken, so a slow note never holds the others back.
    // Nobody waits on anybody (a waiting task would hold a pool thread): the
    // last worker to finish builds the map, in the order of the list.
    val sigs = arrayOfNulls<String>(list.size)
    val next = java.util.concurrent.atomic.AtomicInteger(0)
    val workers = minOf(3, maxOf(1, list.size))
    val running = java.util.concurrent.atomic.AtomicInteger(workers)
    val settled = java.util.concurrent.atomic.AtomicBoolean(false)
    val work = Runnable {
      try {
        while (!settled.get()) {
          val i = next.getAndIncrement()
          if (i >= list.size) break
          sigs[i] = stampOf(list[i])
        }
        if (running.decrementAndGet() == 0 && !settled.get()) {
          val out = Arguments.createMap()
          for (i in list.indices) out.putString(list[i], sigs[i] ?: "")
          if (settled.compareAndSet(false, true)) promise.resolve(out)
        }
      } catch (e: Throwable) {
        if (settled.compareAndSet(false, true)) promise.reject("STAMPS", e.message, e)
      }
    }
    try {
      repeat(workers) { walkerPool.execute(work) }
    } catch (e: Throwable) {
      if (settled.compareAndSet(false, true)) promise.reject("STAMPS", e.message, e)
    }
  }

  /** One note's footer signature for noteStamps; "" when the file cannot be read. */
  private fun stampOf(path: String): String =
      try {
        java.io.RandomAccessFile(path, "r").use { f ->
          val footer = footerOf(f, f.length())
          if (footer == null) {
            ""
          } else {
            val revs = java.util.TreeMap<Int, String>()
            for (m in RE_PAGE.findAll(footer)) {
              val pg = m.groupValues[1].toInt() - 1
              if (pg >= 0) revs[pg] = m.groupValues[2]
            }
            revs.entries.joinToString(";") { "${it.key}:${it.value}" }
          }
        }
      } catch (e: Throwable) {
        ""
      }

  /**
   * Walk a .note file's metadata NATIVELY (v0.67 — the real fix for the
   * "2-7 s per note" JS walks that froze the UI after every reinstall):
   * one bridge call, all parsing on a background native thread. The JS
   * implementation in src/native/noteTranscripts.ts is the ORACLE — this
   * must produce identical data: footer <PAGEn:addr> entries → per-page
   * block → PAGEID / FIVESTAR / RECOGNTEXT (whose
   * block holds latin1 base64 → UTF-8 JSON {elements:[{label}]}), plus
   * footer KEYWORD_ blocks (KEYWORDPAGE + UTF-8 KEYWORD text).
   * Returns {success:true, json:"…"} with pages 0-indexed.
   */
  @ReactMethod
  fun walkNote(path: String, promise: Promise) {
    walkerPool.execute {
      try {
        val f = java.io.RandomAccessFile(path, "r")
        try {
          val size = f.length()
          fun readAt(off: Long, len: Int): ByteArray? = readAt(f, size, off, len)
          fun blockAt(addr: Long): ByteArray? = blockAt(f, size, addr)

          val out = org.json.JSONObject()
          val pagesArr = org.json.JSONArray()
          val kwsArr = org.json.JSONArray()
          var count = 0
          val magic = readAt(0, 6)
          if (size < 32 || magic == null || latin1(magic) != "noteSN") {
            out.put("count", 0)
            out.put("pages", pagesArr)
            out.put("kws", kwsArr)
          } else {
            // v0.5.4: the note's OWN real-time-recognition setting lives in
            // the header (<FILE_RECOGN_TYPE:1> = on). RECOGNTEXT blocks can
            // exist without it (recognition switched off later, or per-page
            // recognition) — the header is the truth the UI shows.
            val head = readAt(0, minOf(size, 4096L).toInt())
            if (head != null) {
              val rt = RE_RECOGN_TYPE.find(latin1(head))
              if (rt != null) out.put("rtr", rt.groupValues[1] == "1")
            }
            val tail = readAt(size - 4, 4)
            val footerB = if (tail != null) blockAt(u32le(tail, 0)) else null
            if (footerB != null) {
              val footer = latin1(footerB)
              for (m in RE_PAGE.findAll(footer)) {
                try {
                  val pageNum = m.groupValues[1].toInt() - 1
                  if (pageNum < 0) continue
                  if (pageNum + 1 > count) count = pageNum + 1
                  val page = org.json.JSONObject()
                  page.put("p", pageNum)
                  page.put("rev", m.groupValues[2])
                  val pageB = blockAt(m.groupValues[2].toLong())
                  if (pageB != null) {
                    val info = latin1(pageB)
                    RE_PAGEID.find(info)?.let {
                      if (it.groupValues[1].isNotEmpty()) page.put("id", it.groupValues[1])
                    }
                    if (info.contains("<FIVESTAR:")) page.put("star", true)
                    // v0.5.9: a page turned to landscape on the tablet.
                    if (info.contains("<ORIENTATION:1090>")) page.put("landscape", true)
                    val rt = RE_RECOGNTEXT.find(info)
                    val recognB = if (rt != null) blockAt(rt.groupValues[1].toLong()) else null
                    if (recognB != null) {
                      // v0.3.2: the block's PRESENCE is a signal on its own — a
                      // real-time page whose recognizer produced no label is a
                      // blank/drawing-only page, settled without on-device OCR.
                      page.put("hasRecogn", true)
                      try {
                        val jsonBytes = android.util.Base64.decode(
                            latin1(recognB), android.util.Base64.DEFAULT)
                        val obj = org.json.JSONObject(String(jsonBytes, Charsets.UTF_8))
                        val els = obj.optJSONArray("elements")
                        // v0.5.5: READING order. The JSON lists text blocks in
                        // recognition order; each word has a bounding box, so
                        // blocks are sorted by the top-left of their words
                        // (Pelican.note p.29: the top block was stored last).
                        // Blocks without geometry go last, in file order.
                        data class Blk(val label: String, val y: Double, val x: Double, val i: Int)
                        val blks = ArrayList<Blk>()
                        if (els != null) {
                          for (i in 0 until els.length()) {
                            val el = els.optJSONObject(i) ?: continue
                            val label = el.optString("label").trim()
                            if (label.isEmpty()) continue
                            var y = Double.POSITIVE_INFINITY
                            var x = Double.POSITIVE_INFINITY
                            val words = el.optJSONArray("words")
                            if (words != null) {
                              for (k in 0 until words.length()) {
                                val bb = words.optJSONObject(k)?.optJSONObject("bounding-box") ?: continue
                                val wy = bb.optDouble("y", Double.NaN)
                                val wx = bb.optDouble("x", Double.NaN)
                                if (wy.isNaN() || wx.isNaN()) continue
                                if (wy < y || (wy == y && wx < x)) { y = wy; x = wx }
                              }
                            }
                            blks.add(Blk(label, y, x, i))
                          }
                        }
                        blks.sortWith(compareBy<Blk> { if (it.y.isInfinite()) 1 else 0 }.thenBy { it.y }.thenBy { it.x }.thenBy { it.i })
                        val labels = StringBuilder()
                        for (b in blks) {
                          if (labels.isNotEmpty()) labels.append('\n')
                          labels.append(b.label)
                        }
                        if (labels.isNotEmpty()) page.put("recogn", labels.toString())
                      } catch (e: Throwable) {
                        // malformed transcript JSON — page kept, transcript skipped
                      }
                    }
                  }
                  pagesArr.put(page)
                } catch (e: Throwable) {
                  // skip this page, keep the others
                }
              }
              for (km in RE_KEYWORD_BLOCK.findAll(footer)) {
                try {
                  val kb = blockAt(km.groupValues[1].toLong()) ?: continue
                  val meta = latin1(kb)
                  val pg = RE_KEYWORD_PAGE.find(meta) ?: continue
                  val kw = RE_KEYWORD_TEXT.find(meta) ?: continue
                  if (kw.groupValues[1].isEmpty()) continue
                  // The keyword text is UTF-8 in the block: latin1 chars map
                  // 1:1 to bytes, so slice the RAW bytes at the match and
                  // decode properly (same trick as the JS oracle).
                  val start = kw.range.first + "<KEYWORD:".length
                  val text = String(
                      kb.copyOfRange(start, start + kw.groupValues[1].length),
                      Charsets.UTF_8)
                  val kwObj = org.json.JSONObject()
                  kwObj.put("p", pg.groupValues[1].toInt() - 1)
                  kwObj.put("t", text)
                  kwsArr.put(kwObj)
                } catch (e: Throwable) {
                  // skip this keyword, keep the others
                }
              }
            }
            out.put("count", count)
            out.put("pages", pagesArr)
            out.put("kws", kwsArr)
          }
          val map = Arguments.createMap()
          map.putBoolean("success", true)
          map.putString("json", out.toString())
          promise.resolve(map)
        } finally {
          f.close()
        }
      } catch (e: Throwable) {
        val msg = "${e.javaClass.simpleName}: ${e.message}"
        Log.e(TAG, "[SUPERINDEX_OVERLAY] walkNote: $msg")
        promise.resolve(buildResult(success = false, code = "WALK_FAILED", message = msg))
      }
    }
  }

  /**
   * UTF-8 text read without a JS-side codec (perf audit 2026-07-20): the
   * bridge marshals Java strings natively, so no per-character decoding
   * loop runs on the JS thread for the settings, index and job files.
   * Resolves {success, data}; NOT_FOUND when there is no file at the path
   * (JS tells a deleted file from a failed read), READ_FAILED otherwise.
   */
  @ReactMethod
  fun readFileUtf8(path: String, promise: Promise) {
    fsPool.execute {
      try {
        val f = java.io.File(path)
        if (!f.exists() || !f.isFile) {
          promise.resolve(buildResult(success = false, code = "NOT_FOUND",
              message = "No file at $path"))
          return@execute
        }
        val map = Arguments.createMap()
        map.putBoolean("success", true)
        map.putString("data", f.readText(Charsets.UTF_8))
        promise.resolve(map)
      } catch (e: Throwable) {
        val msg = "${e.javaClass.simpleName}: ${e.message}"
        Log.e(TAG, "[SUPERINDEX_OVERLAY] readFileUtf8: $msg", e)
        promise.resolve(buildResult(success = false, code = "READ_FAILED", message = msg))
      }
    }
  }

  /**
   * UTF-8 text write, atomic: a temp file beside the target, fsync, then a
   * rename, so the target only ever appears complete. A missing parent is
   * refused (PARENT_MISSING; see mkdirs). When the rename fails the new
   * content is kept in the temp file (RENAME_FAILED).
   */
  @ReactMethod
  fun writeFileUtf8(path: String, content: String, promise: Promise) {
    fsPool.execute {
      try {
        val target = java.io.File(path)
        val parent = target.parentFile
        if (parent != null && !parent.exists()) {
          promise.resolve(buildResult(success = false, code = "PARENT_MISSING",
              message = "Parent directory does not exist: ${parent.absolutePath}"))
          return@execute
        }
        val tmp = java.io.File(target.absolutePath + ".tmp-write")
        java.io.FileOutputStream(tmp).use { out ->
          out.write(content.toByteArray(Charsets.UTF_8))
          out.fd.sync() // durable before the rename
        }
        var renamed = tmp.renameTo(target)
        if (!renamed && target.exists()) {
          // Some filesystems refuse a rename onto an existing file. Delete the
          // target ONLY with the new copy ready, and never delete the temp file
          // afterwards: a failed rename must leave ONE readable copy behind
          // (review 2026-09-27: both were deleted, the shard was lost).
          target.delete()
          renamed = tmp.renameTo(target)
        }
        if (!renamed) {
          Log.e(TAG, "[SUPERINDEX_OVERLAY] writeFileUtf8: rename failed, the new content is kept at ${tmp.absolutePath}")
          promise.resolve(buildResult(success = false, code = "RENAME_FAILED",
              message = "Could not move temp file onto $path (kept as ${tmp.name})"))
          return@execute
        }
        promise.resolve(buildResult(success = true, code = "OK",
            message = "Wrote ${content.length} chars to $path"))
      } catch (e: Throwable) {
        val msg = "${e.javaClass.simpleName}: ${e.message}"
        Log.e(TAG, "[SUPERINDEX_OVERLAY] writeFileUtf8: $msg", e)
        promise.resolve(buildResult(success = false, code = "WRITE_FAILED", message = msg))
      }
    }
  }

  /**
   * Moves a finished temp file onto `target` without ever losing both copies
   * (audit 2026-11-23: `target.delete(); tmp.renameTo(target)` could). A plain
   * rename first (atomic where the filesystem allows replacing); else the old
   * target is moved aside to `<target>.bak`, the temp renamed in, and the
   * .bak deleted — or restored when the rename fails. On failure the temp is
   * deleted only when the target is back in place; otherwise it is kept (it
   * may be the only good copy) and logged. Same spirit as writeFileUtf8.
   */
  private fun replaceWith(tmp: java.io.File, target: java.io.File): Boolean {
    if (tmp.renameTo(target)) return true
    if (target.exists()) {
      val bak = java.io.File(target.path + ".bak")
      if (bak.exists()) bak.delete()
      if (!bak.exists() && target.renameTo(bak)) {
        if (tmp.renameTo(target)) {
          bak.delete()
          return true
        }
        if (!target.exists() && !bak.renameTo(target)) {
          Log.e(TAG, "[SUPERINDEX_OVERLAY] replaceWith: could not restore ${target.path}; old kept at ${bak.path}, new at ${tmp.path}")
          return false
        }
      }
    }
    if (target.exists()) tmp.delete()
    else Log.e(TAG, "[SUPERINDEX_OVERLAY] replaceWith: rename failed, the new content is kept at ${tmp.path}")
    return false
  }

  /** Appends UTF-8 text to a file (the export journal), created if missing. */
  @ReactMethod
  fun appendFileUtf8(path: String, content: String, promise: Promise) {
    fsPool.execute {
      try {
        java.io.FileOutputStream(java.io.File(path), true).use { it.write(content.toByteArray(Charsets.UTF_8)) }
        promise.resolve(buildResult(success = true, code = "OK", message = "appended"))
      } catch (e: Throwable) {
        promise.resolve(buildResult(success = false, code = "APPEND_FAILED", message = "${e.javaClass.simpleName}: ${e.message}"))
      }
    }
  }

  /** The tablet's free memory, and this process's heap, in MB (for the journal). */
  @ReactMethod
  fun memInfo(promise: Promise) {
    fsPool.execute {
      try {
        val am = reactApplicationContext.getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager
        val mi = android.app.ActivityManager.MemoryInfo()
        am.getMemoryInfo(mi)
        val rt = Runtime.getRuntime()
        val map = Arguments.createMap()
        map.putBoolean("success", true)
        map.putDouble("availMb", mi.availMem / 1048576.0)
        map.putDouble("totalMb", mi.totalMem / 1048576.0)
        map.putBoolean("low", mi.lowMemory)
        map.putDouble("heapMb", (rt.totalMemory() - rt.freeMemory()) / 1048576.0)
        map.putDouble("nativeMb", android.os.Debug.getNativeHeapAllocatedSize() / 1048576.0)
        promise.resolve(map)
      } catch (e: Throwable) {
        promise.resolve(buildResult(success = false, code = "MEMINFO_FAILED", message = "${e.message}"))
      }
    }
  }


  /**
   * v0.4.0 (from SmartNoteAI v0.67): POST a JSON body whose __FILE_B64__
   * placeholder is filled with the base64 of a local file, streamed natively
   * (the page render never crosses the JS thread, nothing whole is held in
   * memory). Transport errors resolve success=false; HTTP errors resolve
   * success=true with their status and body.
   */
  @ReactMethod
  fun postJsonWithFile(url: String, bearer: String, template: String,
                       dataFilePath: String, timeoutMs: Double, promise: Promise) {
    Thread {
      var connRef: java.net.HttpURLConnection? = null
      try {
        if (!url.startsWith("https://")) {
          promise.resolve(buildResult(success = false, code = "NOT_HTTPS", message = "HTTPS only"))
          return@Thread
        }
        val marker = "__FILE_B64__"
        val idx = template.indexOf(marker)
        val prefix = (if (idx >= 0) template.substring(0, idx) else template).toByteArray(Charsets.UTF_8)
        val suffix = (if (idx >= 0) template.substring(idx + marker.length) else "").toByteArray(Charsets.UTF_8)
        val file = java.io.File(dataFilePath)
        val fileLen = if (idx >= 0) file.length() else 0L
        val b64Len = if (idx >= 0) 4L * ((fileLen + 2L) / 3L) else 0L
        val contentLength = prefix.size.toLong() + b64Len + suffix.size.toLong()
        val conn = java.net.URL(url).openConnection() as java.net.HttpURLConnection
        connRef = conn
        conn.requestMethod = "POST"
        conn.setRequestProperty("Content-Type", "application/json")
        conn.setRequestProperty("Authorization", "Bearer $bearer")
        conn.connectTimeout = 30_000
        conn.readTimeout = timeoutMs.toInt().coerceAtLeast(30_000)
        conn.doOutput = true
        conn.setFixedLengthStreamingMode(contentLength)
        conn.outputStream.use { os ->
          os.write(prefix)
          if (idx >= 0) {
            val noClose = object : java.io.FilterOutputStream(os) {
              override fun write(b: ByteArray, off: Int, len: Int) { out.write(b, off, len) }
              override fun close() { flush() }
            }
            val b64Out = android.util.Base64OutputStream(noClose, android.util.Base64.NO_WRAP)
            file.inputStream().use { ins ->
              val buf = ByteArray(48 * 1024) // a multiple of 3 keeps base64 aligned
              while (true) {
                val n = ins.read(buf)
                if (n < 0) break
                b64Out.write(buf, 0, n)
              }
            }
            b64Out.close()
          }
          os.write(suffix)
          os.flush()
        }
        val status = conn.responseCode
        val stream = if (status in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
        val map = Arguments.createMap()
        map.putBoolean("success", true)
        map.putInt("status", status)
        map.putString("body", text)
        promise.resolve(map)
      } catch (e: Throwable) {
        promise.resolve(buildResult(success = false, code = "POST_FAILED", message = "${e.javaClass.simpleName}: ${e.message}"))
      } finally {
        try { connRef?.disconnect() } catch (e: Throwable) { }
      }
    }.start()
  }

  /** v0.5.4 (from SmartNoteAI v0.64): the system clipboard's text, for the
   *  API key field's Paste button (the Supernote keyboard has no Paste). */
  @ReactMethod
  fun getClipboardText(promise: Promise) {
    UiThreadUtil.runOnUiThread {
      try {
        val cm = reactApplicationContext.getSystemService(
            android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        val clip = cm.primaryClip
        val text = if (clip != null && clip.itemCount > 0)
            clip.getItemAt(0).coerceToText(reactApplicationContext)?.toString() ?: ""
          else ""
        val map = Arguments.createMap()
        map.putBoolean("success", true)
        map.putString("text", text)
        promise.resolve(map)
      } catch (e: Throwable) {
        promise.resolve(buildResult(success = false, code = "CLIPBOARD_FAILED", message = "${e.javaClass.simpleName}: ${e.message}"))
      }
    }
  }

  /** v0.5.9 (from SmartNoteAI v0.52): rotate a PNG in place, clockwise —
   *  a landscape page is rendered on a portrait canvas and must be turned
   *  upright before Mistral reads it. Atomic (tmp + rename). */
  @ReactMethod
  fun rotatePng(path: String, degrees: Double, promise: Promise) {
    walkerPool.execute {
      try {
        val src = android.graphics.BitmapFactory.decodeFile(path)
        if (src == null) {
          promise.resolve(buildResult(success = false, code = "DECODE_FAILED", message = "Not a decodable image: $path"))
          return@execute
        }
        val target = java.io.File(path)
        val tmp = java.io.File(target.absolutePath + ".tmp-write")
        var out: android.graphics.Bitmap? = null
        var encoded = false
        try {
          val mtx = android.graphics.Matrix()
          mtx.postRotate(degrees.toFloat())
          val rotated = android.graphics.Bitmap.createBitmap(src, 0, 0, src.width, src.height, mtx, true)
          out = rotated
          encoded = java.io.FileOutputStream(tmp).use {
            rotated.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
          }
        } catch (e: Throwable) {
          tmp.delete()
          throw e
        } finally {
          if (out != null && out !== src) out.recycle()
          src.recycle()
        }
        if (!encoded) {
          tmp.delete()
          promise.resolve(buildResult(success = false, code = "ROTATE_FAILED", message = "PNG encoding failed for $path"))
          return@execute
        }
        if (!replaceWith(tmp, target)) {
          promise.resolve(buildResult(success = false, code = "RENAME_FAILED", message = "Could not move rotated PNG onto $path"))
          return@execute
        }
        promise.resolve(buildResult(success = true, code = "OK", message = "rotated"))
      } catch (e: Throwable) {
        promise.resolve(buildResult(success = false, code = "ROTATE_FAILED", message = "${e.javaClass.simpleName}: ${e.message}"))
      }
    }
  }

  // v0.3.9: rename a file in place (the incremental PNG export moves a page's
  // file when pages were inserted or deleted before it). Replaces dst.
  @ReactMethod
  fun renameFile(src: String, dst: String, promise: Promise) {
    walkerPool.execute {
      try {
        val from = java.io.File(src)
        val target = java.io.File(dst)
        if (!from.exists()) {
          promise.resolve(buildResult(success = false, code = "NOT_FOUND", message = "Nothing at $src"))
          return@execute
        }
        target.parentFile?.mkdirs()
        var ok = from.renameTo(target)
        // A file may replace a file; a folder never replaces anything.
        if (!ok && from.isFile && target.isFile) {
          target.delete()
          ok = from.renameTo(target)
        }
        promise.resolve(if (ok) buildResult(success = true, code = "OK", message = "renamed")
            else buildResult(success = false, code = "RENAME_FAILED", message = "Could not rename $src"))
      } catch (e: Throwable) {
        promise.resolve(buildResult(success = false, code = "RENAME_FAILED", message = "${e.javaClass.simpleName}: ${e.message}"))
      }
    }
  }

  /**
   * 1.4.1: whether two files hold the same bytes (a page's new render and its
   * previous image: the same, the page did not change). Off the modules
   * thread. Resolves {success, code, same}; a file missing: same = false.
   */
  @ReactMethod
  fun sameFiles(a: String, b: String, promise: Promise) {
    ioPool.execute {
      try {
        val fa = java.io.File(a)
        val fb = java.io.File(b)
        var same = fa.isFile && fb.isFile && fa.length() == fb.length()
        if (same) {
          java.io.FileInputStream(fa).use { ia ->
            java.io.FileInputStream(fb).use { ib ->
              val ba = ByteArray(1 shl 16)
              val bb = ByteArray(1 shl 16)
              while (same) {
                val na = readFully(ia, ba)
                val nb = readFully(ib, bb)
                if (na != nb) {
                  same = false
                } else if (na == 0) {
                  break
                } else {
                  for (i in 0 until na) {
                    if (ba[i] != bb[i]) {
                      same = false
                      break
                    }
                  }
                }
              }
            }
          }
        }
        val map = buildResult(success = true, code = "OK", message = if (same) "same" else "different")
        map.putBoolean("same", same)
        promise.resolve(map)
      } catch (e: Throwable) {
        promise.resolve(buildResult(success = false, code = "COMPARE_FAILED", message = "${e.javaClass.simpleName}: ${e.message}"))
      }
    }
  }

  /**
   * Copy a file (a rendered PNG from the plugin's private dir to the export
   * folder): written to a temp file beside the target, then renamed, so the
   * target only ever appears complete. Resolves {success, code, message}.
   */
  @ReactMethod
  fun copyFile(src: String, dst: String, promise: Promise) {
    ioPool.execute {
      val target = java.io.File(dst)
      val tmp = java.io.File("$dst.tmp-write")
      try {
        val from = java.io.File(src)
        if (!from.isFile) {
          promise.resolve(buildResult(success = false, code = "NOT_FOUND", message = "No file at $src"))
          return@execute
        }
        java.io.FileInputStream(from).use { input ->
          java.io.FileOutputStream(tmp).use { out ->
            // 1 MB at a time: copyTo's 8 KB buffer made ~1 MB/s over FUSE
            // on big files (audit 2026-11-23).
            val buf = ByteArray(1 shl 20)
            while (true) {
              val n = input.read(buf)
              if (n < 0) break
              out.write(buf, 0, n)
            }
            out.fd.sync()
          }
        }
        if (!replaceWith(tmp, target)) {
          promise.resolve(buildResult(success = false, code = "RENAME_FAILED", message = "Could not move temp file onto $dst"))
          return@execute
        }
        promise.resolve(buildResult(success = true, code = "OK", message = "Copied to $dst"))
      } catch (e: Throwable) {
        tmp.delete()
        val msg = "${e.javaClass.simpleName}: ${e.message}"
        Log.e(TAG, "[SUPERINDEX_OVERLAY] copyFile: $msg", e)
        promise.resolve(buildResult(success = false, code = "COPY_FAILED", message = msg))
      }
    }
  }

  /**
   * v0.12.0: one WebDAV request (kDrive). Any method (PROPFIND, MKCOL, PUT,
   * MOVE, GET, DELETE) through OkHttp, Basic auth over HTTPS. The body is
   * `body`, or the file at `uploadPath` streamed from disk (big files never
   * go through JS). Resolves {success, status, body (first 512 KB), ms};
   * success=false only when no HTTP answer came (no network, DNS, timeout).
   */
  @ReactMethod
  fun webdav(method: String, url: String, user: String, pass: String,
             headers: ReadableMap?, body: String?, uploadPath: String?,
             timeoutMs: Double, promise: Promise) {
    ioPool.execute {
      val t0 = System.currentTimeMillis()
      try {
        if (!url.startsWith("https://")) {
          promise.resolve(buildResult(success = false, code = "NOT_HTTPS", message = "HTTPS only"))
          return@execute
        }
        // timeoutMs is the WHOLE request's budget (JS: max(120 s, size/20) for
        // a PUT) → callTimeout. Each socket operation has its own short limit,
        // so a Wi-Fi drop mid-PUT fails in a minute instead of hanging for
        // hours (audit 2026-11-23).
        val t = timeoutMs.toLong().coerceAtLeast(10_000L)
        val client = httpShared.newBuilder()
            .connectTimeout(30, java.util.concurrent.TimeUnit.SECONDS)
            .readTimeout(60, java.util.concurrent.TimeUnit.SECONDS)
            .writeTimeout(60, java.util.concurrent.TimeUnit.SECONDS)
            .callTimeout(t, java.util.concurrent.TimeUnit.MILLISECONDS)
            .build()
        val ctype = headers?.takeIf { it.hasKey("Content-Type") }?.getString("Content-Type")
        val media = ctype?.toMediaTypeOrNull()
        val reqBody: okhttp3.RequestBody? = when {
          !uploadPath.isNullOrEmpty() -> {
            val f = java.io.File(uploadPath)
            if (!f.isFile) {
              promise.resolve(buildResult(success = false, code = "NOT_FOUND", message = "No file at $uploadPath"))
              return@execute
            }
            f.asRequestBody(media)
          }
          body != null -> body.toByteArray(Charsets.UTF_8).toRequestBody(media)
          method == "PUT" || method == "MKCOL" || method == "MOVE" ->
            ByteArray(0).toRequestBody(null)
          else -> null
        }
        val b = okhttp3.Request.Builder()
            .url(url)
            .header("Authorization", okhttp3.Credentials.basic(user, pass, Charsets.UTF_8))
            // GET/HEAD never carry a body (OkHttp throws on one); MKCOL/MOVE send none.
            .method(method, if (method == "MKCOL" || method == "MOVE" ||
                method == "GET" || method == "HEAD") null else reqBody)
        headers?.let { h ->
          val it = h.keySetIterator()
          while (it.hasNextKey()) {
            val k = it.nextKey()
            if (k != "Content-Type") {
              h.getString(k)?.let { v -> b.header(k, v) }
            }
          }
        }
        client.newCall(b.build()).execute().use { res ->
          val src = res.body
          var text = ""
          if (src != null) {
            val bytes = src.byteStream().use { ins ->
              val out = java.io.ByteArrayOutputStream()
              val buf = ByteArray(16 * 1024)
              while (out.size() < 512 * 1024) {
                val n = ins.read(buf)
                if (n < 0) break
                out.write(buf, 0, n)
              }
              out.toByteArray()
            }
            text = String(bytes, Charsets.UTF_8)
          }
          val map = Arguments.createMap()
          map.putBoolean("success", true)
          map.putInt("status", res.code)
          map.putString("body", text)
          map.putDouble("ms", (System.currentTimeMillis() - t0).toDouble())
          // the headers that explain an answer (never cookies)
          val hs = StringBuilder()
          for (h in listOf("Location", "WWW-Authenticate", "DAV", "Server",
                           "Content-Type", "X-Request-Id")) {
            res.header(h)?.let { hs.append("$h: $it\n") }
          }
          map.putString("headers", hs.toString())
          promise.resolve(map)
        }
      } catch (e: Throwable) {
        val cause = e.cause?.let { " ← ${it.javaClass.simpleName}: ${it.message}" } ?: ""
        val msg = "${e.javaClass.simpleName}: ${e.message}$cause after ${System.currentTimeMillis() - t0} ms"
        logW("[SUPERINDEX_OVERLAY] webdav $method: $msg")
        promise.resolve(buildResult(success = false, code = "NO_ANSWER", message = msg))
      }
    }
  }

  /** Whether a file or folder exists. Resolves {success, exists, isDir}. */
  @ReactMethod
  fun fileExists(path: String, promise: Promise) {
    fsPool.execute {
      try {
        val f = java.io.File(path)
        val map = buildResult(success = true, code = "OK", message = path)
        map.putBoolean("exists", f.exists())
        map.putBoolean("isDir", f.isDirectory)
        promise.resolve(map)
      } catch (e: Throwable) {
        promise.resolve(buildResult(success = false, code = "STAT_FAILED", message = "${e.javaClass.simpleName}: ${e.message}"))
      }
    }
  }

  /** Delete one FILE (never a folder): the plugin's own temp renders. */
  @ReactMethod
  fun deleteFile(path: String, promise: Promise) {
    fsPool.execute {
      try {
        val f = java.io.File(path)
        val ok = !f.exists() || (f.isFile && f.delete())
        promise.resolve(buildResult(success = ok, code = if (ok) "OK" else "DELETE_FAILED", message = path))
      } catch (e: Throwable) {
        promise.resolve(buildResult(success = false, code = "DELETE_FAILED", message = "${e.javaClass.simpleName}: ${e.message}"))
      }
    }
  }

  /** v0.8.0: delete a folder only when it is EMPTY (never its content). */
  @ReactMethod
  fun deleteEmptyDir(path: String, promise: Promise) {
    fsPool.execute {
      try {
        val d = java.io.File(path)
        val ok = d.isDirectory && (d.list()?.isEmpty() == true) && d.delete()
        promise.resolve(buildResult(success = ok, code = if (ok) "OK" else "NOT_EMPTY", message = path))
      } catch (e: Throwable) {
        promise.resolve(buildResult(success = false, code = "DELETE_FAILED", message = "${e.javaClass.simpleName}: ${e.message}"))
      }
    }
  }

  /* ---------------- v0.16.0: audio (DJI Mic .wav → AAC → Voxtral) ---------------- */

  @Volatile private var audioStage = ""

  /** One step of the running encode: logged, and named in the log when the encode fails. */
  private fun audioStep(stage: String) {
    audioStage = stage
    logI("[SUPERINDEX_OVERLAY] encodeAudioAac: $stage")
  }

  private fun readFully(ins: java.io.InputStream, b: ByteArray, len: Int = b.size): Int {
    var n = 0
    while (n < len) {
      val r = ins.read(b, n, len - n)
      if (r < 0) break
      n += r
    }
    return n
  }

  private fun skipFully(ins: java.io.InputStream, len: Long) {
    var left = len
    val buf = ByteArray(8192)
    while (left > 0) {
      val r = ins.read(buf, 0, minOf(left, buf.size.toLong()).toInt())
      if (r < 0) break
      left -= r
    }
  }

  private fun le16(b: ByteArray, o: Int): Int =
      (b[o].toInt() and 0xFF) or ((b[o + 1].toInt() and 0xFF) shl 8)

  private fun le32(b: ByteArray, o: Int): Long =
      (le16(b, o).toLong()) or (le16(b, o + 2).toLong() shl 16)

  /**
   * A .wav (PCM 16/24/32-bit or float 32, any rate, any channel count) →
   * AAC-LC mono as raw ADTS (.aac), for Voxtral: 30 min of DJI Mic float 48 kHz
   * (345 MB) become ~7 MB at 16 kHz / 32 kb/s with the same transcript.
   * The file is streamed, never loaded. Channels are mixed down, the rate is
   * lowered by averaging (a box filter, enough for speech).
   * `tracePath` is ignored: it named a step-by-step trace file that JS no
   * longer asks for (always ""); the steps go to the logcat.
   */
  @ReactMethod
  fun encodeAudioAac(src: String, dst: String, outRateD: Double, bitrateD: Double, tracePath: String,
                     promise: Promise) {
    Thread {
      val t0 = System.currentTimeMillis()
      audioStep("start: $src → $dst")
      val tmp = java.io.File("$dst.tmp-write")
      var codec: android.media.MediaCodec? = null
      var out: java.io.OutputStream? = null
      var keepTmp = false
      try {
        val f = java.io.File(src)
        if (!f.isFile) {
          promise.resolve(buildResult(success = false, code = "NOT_FOUND", message = "No file at $src"))
          return@Thread
        }
        java.io.BufferedInputStream(java.io.FileInputStream(f), 1 shl 18).use { ins ->
          val hdr = ByteArray(12)
          if (readFully(ins, hdr) < 12 || String(hdr, 0, 4, Charsets.US_ASCII) != "RIFF" ||
              String(hdr, 8, 4, Charsets.US_ASCII) != "WAVE") {
            throw IllegalArgumentException("not a WAV file")
          }
          var tag = 0
          var ch = 0
          var rate = 0
          var bits = 0
          var dataLen: Long
          var read = 12L
          while (true) {
            val ck = ByteArray(8)
            if (readFully(ins, ck) < 8) {
              throw IllegalArgumentException("no audio data in the file")
            }
            read += 8
            val id = String(ck, 0, 4, Charsets.US_ASCII)
            val len = le32(ck, 4)
            if (id == "fmt ") {
              val b = ByteArray(len.toInt())
              readFully(ins, b)
              tag = le16(b, 0)
              ch = le16(b, 2)
              rate = le32(b, 4).toInt()
              bits = le16(b, 14)
              if (tag == 0xFFFE && len >= 26) {
                tag = le16(b, 24) // WAVE_FORMAT_EXTENSIBLE: the sub-format
              }
              if (len % 2 == 1L) skipFully(ins, 1)
              read += len + (len and 1)
            } else if (id == "data") {
              dataLen = if (len == 0L || len == 0xFFFFFFFFL) f.length() - read else len
              break
            } else {
              skipFully(ins, len + (len and 1))
              read += len + (len and 1)
            }
          }
          audioStep("WAV: tag $tag, $bits bits, $ch ch, $rate Hz, ${dataLen} data bytes, file ${f.length()} bytes")
          val isFloat = tag == 3 && bits == 32
          if (!(isFloat || (tag == 1 && (bits == 16 || bits == 24 || bits == 32))) || ch < 1 || rate < 8000) {
            throw IllegalArgumentException("unsupported WAV format (tag $tag, $bits bits, $ch ch, $rate Hz)")
          }
          val outRate = minOf(outRateD.toInt(), rate)
          val bitrate = bitrateD.toInt()
          val fmt = android.media.MediaFormat.createAudioFormat(
              android.media.MediaFormat.MIMETYPE_AUDIO_AAC, outRate, 1)
          fmt.setInteger(android.media.MediaFormat.KEY_AAC_PROFILE,
              android.media.MediaCodecInfo.CodecProfileLevel.AACObjectLC)
          fmt.setInteger(android.media.MediaFormat.KEY_BIT_RATE, bitrate)
          fmt.setInteger(android.media.MediaFormat.KEY_MAX_INPUT_SIZE, 16384)
          val enc = android.media.MediaCodec.createEncoderByType(android.media.MediaFormat.MIMETYPE_AUDIO_AAC)
          codec = enc
          audioStep("encoder: ${enc.name}, AAC $outRate Hz $bitrate b/s")
          enc.configure(fmt, null, null, android.media.MediaCodec.CONFIGURE_FLAG_ENCODE)
          enc.start()
          tmp.delete()
          // Raw AAC with an ADTS header per frame (.aac). 0.16.0 used MediaMuxer
          // (.m4a): its stop() never returned on the Manta. ADTS needs no
          // finishing step, and Voxtral takes it as it is.
          val sfi = intArrayOf(96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000)
              .indexOf(outRate)
          if (sfi < 0) throw IllegalArgumentException("unsupported output rate $outRate Hz")
          val os = java.io.BufferedOutputStream(java.io.FileOutputStream(tmp), 1 shl 16)
          out = os
          val adts = ByteArray(7)
          val info = android.media.MediaCodec.BufferInfo()
          var outSamples = 0L
          // The encoder's last frame (END_OF_STREAM) seen; a watchdog throws when
          // nothing moves for 20 s instead of spinning forever (0.16.0 hung here).
          var sawEos = false
          var outFrames = 0
          var lastMove = System.currentTimeMillis()
          fun stuck(where: String) {
            if (System.currentTimeMillis() - lastMove > 20_000) {
              throw java.util.concurrent.TimeoutException("the encoder did not move for 20 s ($where, $outFrames frames out)")
            }
          }
          fun drain(untilEos: Boolean) {
            while (!sawEos) {
              val idx = enc.dequeueOutputBuffer(info, if (untilEos) 10_000 else 0)
              if (idx == android.media.MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                lastMove = System.currentTimeMillis()
                audioStep("encoder output: ${enc.outputFormat}")
                continue
              }
              if (idx < 0) { // try again later, or output buffers changed
                if (!untilEos) return
                stuck("waiting for the last frames")
                continue
              }
              val buf = enc.getOutputBuffer(idx)
              if (info.flags and android.media.MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
                info.size = 0
              }
              if (buf != null && info.size > 0) {
                val len = info.size + 7
                adts[0] = 0xFF.toByte()
                adts[1] = 0xF1.toByte() // MPEG-4, no CRC
                adts[2] = ((1 shl 6) or (sfi shl 2)).toByte() // AAC LC, rate, channel bit 2 = 0
                adts[3] = ((1 shl 6) or ((len shr 11) and 3)).toByte() // 1 channel
                adts[4] = ((len shr 3) and 0xFF).toByte()
                adts[5] = (((len and 7) shl 5) or 0x1F).toByte()
                adts[6] = 0xFC.toByte()
                val frameBytes = ByteArray(info.size)
                buf.position(info.offset)
                buf.get(frameBytes)
                os.write(adts)
                os.write(frameBytes)
                outFrames++
              }
              enc.releaseOutputBuffer(idx, false)
              lastMove = System.currentTimeMillis()
              if (info.flags and android.media.MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) {
                sawEos = true
                audioStep("last frame out ($outFrames frames)")
              }
            }
          }
          val pcm = ByteArray(8192) // 4096 samples of 16-bit
          var pcmN = 0
          fun feed(eos: Boolean) {
            var off = 0
            while (off < pcmN || eos) {
              val idx = enc.dequeueInputBuffer(10_000)
              if (idx < 0) {
                drain(false)
                stuck("waiting for an input buffer")
                continue
              }
              val ib = enc.getInputBuffer(idx)!!
              ib.clear()
              val n = minOf(pcmN - off, ib.remaining())
              ib.put(pcm, off, n)
              val pts = outSamples * 1_000_000L / outRate
              outSamples += n / 2
              off += n
              val last = eos && off >= pcmN
              enc.queueInputBuffer(idx, 0, n, pts,
                  if (last) android.media.MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0)
              lastMove = System.currentTimeMillis()
              drain(false)
              if (last) break
            }
            pcmN = 0
          }
          val frame = ch * bits / 8
          val chunk = ByteArray(frame * 16384)
          val bb = java.nio.ByteBuffer.wrap(chunk).order(java.nio.ByteOrder.LITTLE_ENDIAN)
          val step = rate.toDouble() / outRate // input samples per output sample
          var acc = 0.0
          var cnt = 0
          var inIdx = 0L
          var nextOut = step
          var left = dataLen
          var loggedTenth = 0
          while (left > 0) {
            val want = minOf(left, chunk.size.toLong()).toInt() / frame * frame
            if (want <= 0) break
            val got = readFully(ins, chunk, want) / frame * frame
            if (got <= 0) break
            left -= got
            var o = 0
            while (o < got) {
              var sum = 0.0
              for (c in 0 until ch) {
                val p = o + c * bits / 8
                sum += when {
                  isFloat -> bb.getFloat(p).toDouble()
                  bits == 16 -> bb.getShort(p) / 32768.0
                  bits == 24 -> (((chunk[p].toInt() and 0xFF) or ((chunk[p + 1].toInt() and 0xFF) shl 8) or
                      (chunk[p + 2].toInt() shl 16))) / 8388608.0
                  else -> bb.getInt(p) / 2147483648.0
                }
              }
              acc += sum / ch
              cnt++
              inIdx++
              if (inIdx >= nextOut) {
                nextOut += step
                val v = (acc / cnt).coerceIn(-1.0, 1.0)
                val s = (v * 32767).toInt()
                pcm[pcmN] = (s and 0xFF).toByte()
                pcm[pcmN + 1] = ((s shr 8) and 0xFF).toByte()
                pcmN += 2
                acc = 0.0
                cnt = 0
                if (pcmN == pcm.size) feed(false)
              }
              o += frame
            }
            val tenth = ((1.0 - left.toDouble() / dataLen) * 10).toInt()
            if (tenth != loggedTenth) { // one line per 10 % read
              loggedTenth = tenth
              audioStep("read ${tenth * 10} % · $outFrames frames out")
            }
          }
          audioStep("input done: ${outSamples} samples queued, end of stream next")
          feed(true)
          audioStep("end of stream queued")
          drain(true)
          audioStep("stopping the encoder")
          enc.stop()
          enc.release()
          codec = null
          os.close()
          out = null
          audioStep("file closed: ${tmp.length()} bytes")
          val target = java.io.File(dst)
          if (!replaceWith(tmp, target)) {
            keepTmp = true // replaceWith deleted it when safe; else it is the new copy
            throw java.io.IOException("could not move the encoded file onto $dst")
          }
          audioStep("done in ${System.currentTimeMillis() - t0} ms → $dst")
          val m = Arguments.createMap()
          m.putBoolean("success", true)
          m.putString("code", "OK")
          m.putDouble("ms", (System.currentTimeMillis() - t0).toDouble())
          m.putDouble("inBytes", f.length().toDouble())
          m.putInt("inRate", rate)
          m.putInt("inChannels", ch)
          m.putInt("inBits", bits)
          m.putString("inFormat", if (isFloat) "float" else "pcm")
          m.putInt("outRate", outRate)
          m.putInt("bitrate", bitrate)
          m.putDouble("seconds", outSamples.toDouble() / outRate)
          m.putDouble("bytes", target.length().toDouble())
          promise.resolve(m)
        }
      } catch (e: Throwable) {
        try { out?.close() } catch (_: Throwable) {}
        try { codec?.release() } catch (_: Throwable) {}
        if (!keepTmp) tmp.delete()
        val msg = "${e.javaClass.simpleName}: ${e.message}"
        Log.e(TAG, "[SUPERINDEX_OVERLAY] encodeAudioAac: FAILED at \"$audioStage\": $msg", e)
        val m = Arguments.createMap()
        m.putBoolean("success", false)
        m.putString("code", "ENCODE_FAILED")
        m.putString("message", msg)
        m.putDouble("ms", (System.currentTimeMillis() - t0).toDouble())
        promise.resolve(m)
      }
    }.start()
  }

  // ---- SuperIndex 1.1: AAC (ADTS) tools for the recordings -----------------

  private val adtsRates = intArrayOf(96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350)

  private fun adtsHeader(len: Int, sfi: Int, ch: Int, aot: Int): ByteArray {
    val h = ByteArray(7)
    h[0] = 0xFF.toByte()
    h[1] = 0xF1.toByte() // MPEG-4, no CRC
    h[2] = (((aot - 1) shl 6) or (sfi shl 2) or ((ch shr 2) and 1)).toByte()
    h[3] = (((ch and 3) shl 6) or ((len shr 11) and 3)).toByte()
    h[4] = ((len shr 3) and 0xFF).toByte()
    h[5] = (((len and 7) shl 5) or 0x1F).toByte()
    h[6] = 0xFC.toByte()
    return h
  }

  /**
   * The AAC track of an .m4a / .mp4 (a phone recording, or a video: its
   * sound only) rewritten as raw ADTS .aac, without decoding. Fails with
   * NOT_AAC when the file holds no AAC-LC track (e.g. an .mp3).
   */
  @ReactMethod
  fun extractAdts(src: String, dst: String, promise: Promise) {
    Thread {
      val t0 = System.currentTimeMillis()
      val tmp = java.io.File("$dst.tmp-write")
      val ex = android.media.MediaExtractor()
      var keepTmp = false
      try {
        ex.setDataSource(src)
        var track = -1
        var fmt: android.media.MediaFormat? = null
        for (i in 0 until ex.trackCount) {
          val f = ex.getTrackFormat(i)
          if ((f.getString(android.media.MediaFormat.KEY_MIME) ?: "").startsWith("audio/mp4a")) {
            track = i
            fmt = f
            break
          }
        }
        if (track < 0 || fmt == null) {
          promise.resolve(buildResult(success = false, code = "NOT_AAC", message = "no AAC sound track in $src"))
          return@Thread
        }
        val rate = fmt.getInteger(android.media.MediaFormat.KEY_SAMPLE_RATE)
        val ch = fmt.getInteger(android.media.MediaFormat.KEY_CHANNEL_COUNT)
        var aot = 2
        val csd = fmt.getByteBuffer("csd-0")
        if (csd != null && csd.remaining() >= 1) {
          aot = (csd.get(csd.position()).toInt() and 0xFF) shr 3
        }
        val sfi = adtsRates.indexOf(rate)
        if (aot != 2 || sfi < 0 || ch < 1 || ch > 7) {
          promise.resolve(buildResult(success = false, code = "NOT_AAC",
              message = "AAC profile $aot at $rate Hz, $ch ch: not plain AAC-LC"))
          return@Thread
        }
        ex.selectTrack(track)
        val buf = java.nio.ByteBuffer.allocate(1 shl 16)
        var frames = 0L
        java.io.BufferedOutputStream(java.io.FileOutputStream(tmp), 1 shl 16).use { os ->
          val data = ByteArray(1 shl 16)
          while (true) {
            buf.clear()
            val n = ex.readSampleData(buf, 0)
            if (n < 0) break
            buf.get(data, 0, n)
            os.write(adtsHeader(n + 7, sfi, ch, aot))
            os.write(data, 0, n)
            frames++
            ex.advance()
          }
        }
        val target = java.io.File(dst)
        if (!replaceWith(tmp, target)) {
          keepTmp = true
          throw java.io.IOException("could not move the file onto $dst")
        }
        val m = Arguments.createMap()
        m.putBoolean("success", true)
        m.putString("code", "OK")
        m.putDouble("seconds", frames * 1024.0 / rate)
        m.putDouble("bytes", target.length().toDouble())
        m.putInt("rate", rate)
        m.putInt("channels", ch)
        m.putDouble("ms", (System.currentTimeMillis() - t0).toDouble())
        promise.resolve(m)
      } catch (e: Throwable) {
        if (!keepTmp) tmp.delete()
        promise.resolve(buildResult(success = false, code = "EXTRACT_FAILED", message = "${e.javaClass.simpleName}: ${e.message}"))
      } finally {
        try { ex.release() } catch (_: Throwable) {}
      }
    }.start()
  }

  /**
   * 1.6: the end of an ADTS .aac, from `fromSeconds` on, into `dst` (a
   * Voxtral answer that looped is heard again from there). Frame boundaries;
   * a truncated last frame is dropped. Resolves {success, code, seconds}.
   */
  @ReactMethod
  fun cutAdts(src: String, dst: String, fromSeconds: Double, promise: Promise) {
    Thread {
      val out = java.io.File(dst)
      try {
        val hdr = ByteArray(7)
        val body = ByteArray(8192)
        var at = 0.0
        var kept = 0.0
        out.parentFile?.mkdirs()
        java.io.BufferedInputStream(java.io.FileInputStream(src), 1 shl 16).use { ins ->
          java.io.BufferedOutputStream(java.io.FileOutputStream(out), 1 shl 16).use { os ->
            while (readFully(ins, hdr) == 7) {
              if ((hdr[0].toInt() and 0xFF) != 0xFF || (hdr[1].toInt() and 0xF0) != 0xF0) {
                throw IllegalArgumentException("not an ADTS stream")
              }
              val sfi = (hdr[2].toInt() shr 2) and 0x0F
              val len = ((hdr[3].toInt() and 3) shl 11) or ((hdr[4].toInt() and 0xFF) shl 3) or
                  ((hdr[5].toInt() and 0xFF) shr 5)
              if (len < 7 || sfi >= adtsRates.size) throw IllegalArgumentException("broken ADTS frame")
              val rest = len - 7
              if (rest > body.size) throw IllegalArgumentException("ADTS frame too large")
              if (readFully(ins, body, rest) < rest) break
              val d = 1024.0 / adtsRates[sfi]
              if (at >= fromSeconds) {
                os.write(hdr)
                os.write(body, 0, rest)
                kept += d
              }
              at += d
            }
          }
        }
        val m = buildResult(success = true, code = "OK", message = "cut")
        m.putDouble("seconds", kept)
        promise.resolve(m)
      } catch (e: Throwable) {
        try { out.delete() } catch (_: Throwable) {}
        promise.resolve(buildResult(success = false, code = "CUT_FAILED", message = "${e.javaClass.simpleName}: ${e.message}"))
      }
    }.start()
  }

  /**
   * Splits an ADTS .aac at frame boundaries into parts of at most
   * `maxSeconds` (Voxtral reads ~55 min at most): `<prefix>_part1.aac`…
   * One part only: nothing is written, the file itself is the part.
   * `seconds` per part and in all, counted from the frames.
   */
  @ReactMethod
  fun splitAdts(src: String, prefix: String, maxSeconds: Double, promise: Promise) {
    Thread {
      try {
        val f = java.io.File(src)
        // First pass: the duration, to know whether to split at all.
        var total = 0.0
        val hdr = ByteArray(7)
        java.io.BufferedInputStream(java.io.FileInputStream(f), 1 shl 16).use { ins ->
          while (readFully(ins, hdr) == 7) {
            if ((hdr[0].toInt() and 0xFF) != 0xFF || (hdr[1].toInt() and 0xF0) != 0xF0) {
              throw IllegalArgumentException("not an ADTS stream")
            }
            val sfi = (hdr[2].toInt() shr 2) and 0x0F
            val len = ((hdr[3].toInt() and 3) shl 11) or ((hdr[4].toInt() and 0xFF) shl 3) or
                ((hdr[5].toInt() and 0xFF) shr 5)
            if (len < 7 || sfi >= adtsRates.size) throw IllegalArgumentException("broken ADTS frame")
            total += 1024.0 / adtsRates[sfi]
            skipFully(ins, (len - 7).toLong())
          }
        }
        val parts = Arguments.createArray()
        if (total <= maxSeconds) {
          val one = Arguments.createMap()
          one.putString("path", src)
          one.putDouble("seconds", total)
          parts.pushMap(one)
        } else {
          val n = kotlin.math.ceil(total / maxSeconds).toInt()
          val per = total / n // even parts
          // Every part written so far, deleted again when the split fails
          // (audit 2026-11-23: half-written parts were left behind).
          val written = ArrayList<String>()
          var os: java.io.OutputStream? = null
          var done = false
          try {
            java.io.BufferedInputStream(java.io.FileInputStream(f), 1 shl 16).use { ins ->
              var k = 1
              var acc = 0.0
              var path = "${prefix}_part$k.aac"
              written.add(path)
              os = java.io.BufferedOutputStream(java.io.FileOutputStream(path), 1 shl 16)
              val body = ByteArray(8192)
              while (readFully(ins, hdr) == 7) {
                val sfi = (hdr[2].toInt() shr 2) and 0x0F
                val len = ((hdr[3].toInt() and 3) shl 11) or ((hdr[4].toInt() and 0xFF) shl 3) or
                    ((hdr[5].toInt() and 0xFF) shr 5)
                if (len < 7 || sfi >= adtsRates.size) throw IllegalArgumentException("broken ADTS frame")
                val rest = len - 7
                if (rest > body.size) throw IllegalArgumentException("ADTS frame too large")
                // A truncated last frame: dropped whole, never a header without its body.
                if (readFully(ins, body, rest) < rest) break
                val d = 1024.0 / adtsRates[sfi]
                if (acc + d > per + 0.5 && k < n) {
                  os?.close()
                  os = null
                  val m = Arguments.createMap()
                  m.putString("path", path)
                  m.putDouble("seconds", acc)
                  parts.pushMap(m)
                  k++
                  acc = 0.0
                  path = "${prefix}_part$k.aac"
                  written.add(path)
                  os = java.io.BufferedOutputStream(java.io.FileOutputStream(path), 1 shl 16)
                }
                os?.write(hdr)
                os?.write(body, 0, rest)
                acc += d
              }
              os?.close()
              os = null
              val m = Arguments.createMap()
              m.putString("path", path)
              m.putDouble("seconds", acc)
              parts.pushMap(m)
            }
            done = true
          } finally {
            try { os?.close() } catch (_: Throwable) {}
            if (!done) for (p in written) java.io.File(p).delete()
          }
        }
        val r = Arguments.createMap()
        r.putBoolean("success", true)
        r.putString("code", "OK")
        r.putDouble("seconds", total)
        r.putArray("parts", parts)
        promise.resolve(r)
      } catch (e: Throwable) {
        promise.resolve(buildResult(success = false, code = "SPLIT_FAILED", message = "${e.javaClass.simpleName}: ${e.message}"))
      }
    }.start()
  }

  /** Writes the files one after the other into `dst` (ADTS parts stay a valid stream). */
  @ReactMethod
  fun concatFiles(srcs: ReadableArray, dst: String, promise: Promise) {
    Thread {
      val tmp = java.io.File("$dst.tmp-write")
      var keepTmp = false
      try {
        java.io.BufferedOutputStream(java.io.FileOutputStream(tmp), 1 shl 16).use { os ->
          for (i in 0 until srcs.size()) {
            java.io.FileInputStream(srcs.getString(i)).use { it.copyTo(os, 1 shl 16) }
          }
        }
        val target = java.io.File(dst)
        if (!replaceWith(tmp, target)) {
          keepTmp = true
          throw java.io.IOException("could not move the file onto $dst")
        }
        val m = Arguments.createMap()
        m.putBoolean("success", true)
        m.putString("code", "OK")
        m.putDouble("bytes", target.length().toDouble())
        promise.resolve(m)
      } catch (e: Throwable) {
        if (!keepTmp) tmp.delete()
        promise.resolve(buildResult(success = false, code = "CONCAT_FAILED", message = "${e.javaClass.simpleName}: ${e.message}"))
      }
    }.start()
  }

  // ---- SuperIndex 1.3: the reader's Copy ------------------------------------

  /** Plain text to the Android clipboard (pasted with a long press). */
  @ReactMethod
  fun copyToClipboard(text: String, label: String, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      try {
        val cm = reactApplicationContext.applicationContext
            .getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        cm.setPrimaryClip(android.content.ClipData.newPlainText(label, text))
        promise.resolve(buildResult(success = true, code = "OK", message = ""))
      } catch (e: Throwable) {
        promise.resolve(buildResult(success = false, code = "CLIPBOARD_FAILED", message = "${e.javaClass.simpleName}: ${e.message}"))
      }
    }
  }

  /**
   * A multipart POST with one file (Mistral /v1/audio/transcriptions).
   * `fields` = [[name, value], …], a name may repeat (context_bias). HTTPS
   * only; the answer body is kept up to 8 MB.
   */
  @ReactMethod
  fun postMultipart(url: String, bearer: String, fields: ReadableArray, fileField: String,
                    filePath: String, mime: String, timeoutMs: Double, promise: Promise) {
    Thread {
      val t0 = System.currentTimeMillis()
      try {
        if (!url.startsWith("https://")) {
          promise.resolve(buildResult(success = false, code = "NOT_HTTPS", message = "HTTPS only"))
          return@Thread
        }
        val f = java.io.File(filePath)
        if (!f.isFile) {
          promise.resolve(buildResult(success = false, code = "NOT_FOUND", message = "No file at $filePath"))
          return@Thread
        }
        val mb = okhttp3.MultipartBody.Builder().setType(okhttp3.MultipartBody.FORM)
        for (i in 0 until fields.size()) {
          val pair = fields.getArray(i) ?: continue
          val k = pair.getString(0) ?: continue
          val v = pair.getString(1) ?: continue
          mb.addFormDataPart(k, v)
        }
        mb.addFormDataPart(fileField, f.name, f.asRequestBody(mime.toMediaTypeOrNull()))
        val t = timeoutMs.toLong().coerceAtLeast(30_000L)
        val client = httpShared.newBuilder()
            .connectTimeout(20, java.util.concurrent.TimeUnit.SECONDS)
            .readTimeout(t, java.util.concurrent.TimeUnit.MILLISECONDS)
            .writeTimeout(t, java.util.concurrent.TimeUnit.MILLISECONDS)
            .callTimeout(t + 60_000L, java.util.concurrent.TimeUnit.MILLISECONDS)
            .build()
        val req = okhttp3.Request.Builder()
            .url(url)
            .header("Authorization", "Bearer $bearer")
            .post(mb.build())
            .build()
        client.newCall(req).execute().use { res ->
          var text = ""
          res.body?.let { src ->
            val bytes = src.byteStream().use { ins ->
              val out = java.io.ByteArrayOutputStream()
              val buf = ByteArray(16 * 1024)
              while (out.size() < 8 * 1024 * 1024) {
                val n = ins.read(buf)
                if (n < 0) break
                out.write(buf, 0, n)
              }
              out.toByteArray()
            }
            text = String(bytes, Charsets.UTF_8)
          }
          val m = Arguments.createMap()
          m.putBoolean("success", true)
          m.putInt("status", res.code)
          m.putString("body", text)
          m.putDouble("ms", (System.currentTimeMillis() - t0).toDouble())
          promise.resolve(m)
        }
      } catch (e: Throwable) {
        val cause = e.cause?.let { " (cause: ${it.javaClass.simpleName}: ${it.message})" } ?: ""
        val m = Arguments.createMap()
        m.putBoolean("success", false)
        m.putString("code", "NO_ANSWER")
        m.putString("message", "${e.javaClass.simpleName}: ${e.message}$cause")
        m.putDouble("ms", (System.currentTimeMillis() - t0).toDouble())
        promise.resolve(m)
      }
    }.start()
  }

  /**
   * List one directory: {success, entries: [{name, isDir, size, mtime}]}
   * (mtime in ms). RN has no filesystem listing of its own. NOT_FOUND when
   * nothing is at the path (JS reads it as "the folder and its files are
   * gone"), LIST_FAILED when it cannot be listed (no evidence either way).
   * One stat per entry (audit 2026-11-23: isDirectory + length +
   * lastModified were three), the File methods when that stat fails. To
   * list a whole tree, walkTree does it in one call.
   */
  @ReactMethod
  fun listDir(dirPath: String, promise: Promise) {
    fsPool.execute {
      try {
        val dir = java.io.File(dirPath)
        if (!dir.exists()) {
          // Positive evidence for the JS prune: a gone folder means every file
          // it held is gone (final review 2026-09-27 P1).
          promise.resolve(buildResult(success = false, code = "NOT_FOUND", message = "No directory at $dirPath"))
          return@execute
        }
        val arr = Arguments.createArray()
        val files = dir.listFiles()
        if (files == null) {
          // Not a directory, or an I/O / permission error: NO evidence about
          // its contents (JS must not read it as "empty").
          promise.resolve(buildResult(success = false, code = "LIST_FAILED", message = "Could not list $dirPath"))
          return@execute
        }
        for (f in files) {
          var isDir: Boolean
          var size: Long
          var mtime: Long
          try {
            // stat follows a link, like the File methods it replaces.
            val st = android.system.Os.stat(f.path)
            isDir = android.system.OsConstants.S_ISDIR(st.st_mode)
            size = st.st_size
            mtime = mtimeMsOf(st, f.path)
          } catch (e: Exception) {
            isDir = f.isDirectory
            size = f.length()
            mtime = f.lastModified()
          }
          val m = Arguments.createMap()
          m.putString("name", f.name)
          m.putBoolean("isDir", isDir)
          m.putDouble("size", size.toDouble())
          m.putDouble("mtime", mtime.toDouble())
          arr.pushMap(m)
        }
        val map = Arguments.createMap()
        map.putBoolean("success", true)
        map.putArray("entries", arr)
        promise.resolve(map)
      } catch (e: Throwable) {
        val msg = "${e.javaClass.simpleName}: ${e.message}"
        Log.e(TAG, "[SUPERINDEX_OVERLAY] listDir: $msg", e)
        val map = Arguments.createMap()
        map.putBoolean("success", false)
        map.putString("message", msg)
        promise.resolve(map)
      }
    }
  }

  /**
   * Every FILE under `root`, recursively, in ONE call (audit 2026-11-23: the
   * JS walkers paid one bridge round trip per folder). Rules:
   *  - an entry (file or folder) whose name starts with "." is skipped;
   *  - an entry whose absolute path is one of `skipPaths` is skipped — a
   *    folder with its whole subtree;
   *  - symbolic links are not followed into folders (no loop): a linked
   *    folder is skipped, a linked file is listed with its target's size
   *    and mtime, as listDir shows it;
   *  - folders deeper than WALK_MAX_DEPTH (32) under root are not entered.
   * One lstat per entry; the File methods when it fails (an entry deleted
   * meanwhile is simply left out).
   *
   * Never a partial result: when ANY folder cannot be listed (root included,
   * missing or not) → {success:false, code:"LIST_FAILED", message:"Could not
   * list <dir>"}. Else {success:true, code:"OK", message, count, paths,
   * sizes, mtimes}: `paths` is ONE string, the absolute paths joined by "\n"
   * (cheap to marshal; "" when there is none), `sizes` (bytes) and `mtimes`
   * (ms) are arrays of numbers in the same order. The order is the
   * filesystem's, not sorted.
   *
   * Runs on walkerPool: off the NativeModules thread, and not on ioPool
   * (two threads, one held by a long kDrive upload) nor on fsPool (a walk
   * of seconds would hold every settings / journal read and write behind
   * it, and a read-only listing needs no ordering with them).
   */
  @ReactMethod
  fun walkTree(root: String, skipPaths: ReadableArray, promise: Promise) {
    // The array is read here, on the bridge thread, before the hop.
    val skip = HashSet<String>()
    for (i in 0 until skipPaths.size()) {
      val p: String? =
          if (skipPaths.getType(i) == com.facebook.react.bridge.ReadableType.String) skipPaths.getString(i) else null
      if (!p.isNullOrEmpty()) skip.add(java.io.File(p).absolutePath)
    }
    walkerPool.execute {
      val t0 = System.currentTimeMillis()
      try {
        val paths = StringBuilder()
        val sizes = Arguments.createArray()
        val mtimes = Arguments.createArray()
        var count = 0
        var failedDir: String? = null
        // false = a folder could not be listed (failedDir): the walk stops.
        fun walk(dir: String, depth: Int): Boolean {
          val names = java.io.File(dir).list()
          if (names == null) {
            failedDir = dir
            return false
          }
          for (name in names) {
            if (name.startsWith(".")) continue
            val path = if (dir.endsWith("/")) dir + name else "$dir/$name"
            if (skip.contains(path)) continue
            if (name.indexOf('\n') >= 0) {
              // Cannot be told apart in the "\n"-joined list.
              logW("[SUPERINDEX_OVERLAY] walkTree: name with a line break left out under $dir")
              continue
            }
            var isDir: Boolean
            var size: Long
            var mtime: Long
            try {
              var st = android.system.Os.lstat(path)
              if (android.system.OsConstants.S_ISLNK(st.st_mode)) {
                st = android.system.Os.stat(path) // the target
                if (android.system.OsConstants.S_ISDIR(st.st_mode)) continue
              }
              isDir = android.system.OsConstants.S_ISDIR(st.st_mode)
              size = st.st_size
              mtime = mtimeMsOf(st, path)
            } catch (e: Exception) {
              // Deleted since the listing, or a link to nothing: not there.
              if (e is android.system.ErrnoException && e.errno == android.system.OsConstants.ENOENT) continue
              val f = java.io.File(path)
              isDir = f.isDirectory
              if (isDir && java.nio.file.Files.isSymbolicLink(f.toPath())) continue
              size = f.length()
              mtime = f.lastModified()
            }
            if (isDir) {
              if (depth >= WALK_MAX_DEPTH) {
                logW("[SUPERINDEX_OVERLAY] walkTree: deeper than $WALK_MAX_DEPTH folders, not entered: $path")
                continue
              }
              if (!walk(path, depth + 1)) return false
            } else {
              if (count > 0) paths.append('\n')
              paths.append(path)
              sizes.pushDouble(size.toDouble())
              mtimes.pushDouble(mtime.toDouble())
              count++
            }
          }
          return true
        }
        val rootPath = java.io.File(root).absolutePath
        if (!walk(rootPath, 0)) {
          logW("[SUPERINDEX_OVERLAY] walkTree $root: could not list $failedDir")
          promise.resolve(buildResult(success = false, code = "LIST_FAILED",
              message = "Could not list $failedDir"))
          return@execute
        }
        val ms = System.currentTimeMillis() - t0
        logI("[SUPERINDEX_OVERLAY] walkTree $root: $count files in $ms ms")
        val map = buildResult(success = true, code = "OK", message = "$count files in $ms ms")
        map.putInt("count", count)
        map.putString("paths", paths.toString())
        map.putArray("sizes", sizes)
        map.putArray("mtimes", mtimes)
        promise.resolve(map)
      } catch (e: Throwable) {
        val msg = "${e.javaClass.simpleName}: ${e.message}"
        Log.e(TAG, "[SUPERINDEX_OVERLAY] walkTree: $msg", e)
        promise.resolve(buildResult(success = false, code = "WALK_FAILED", message = msg))
      }
    }
  }

  /**
   * External storage volumes (v0.52, SD-card discovery plan B): the
   * PluginHost runtime view of /storage does NOT list mounted cards
   * (device-verified 2026-07-18 — listDir("/storage") came back without
   * the mounted public volume), so ask Android properly. Two GENERIC
   * sources, deduplicated, primary (emulated) excluded:
   *  - StorageManager.storageVolumes → volume directory (API 30+);
   *  - getExternalFilesDirs: the app dir on each volume is
   *    /storage/<UUID>/Android/data/<pkg>/files — cut at "/Android/".
   * Nothing hardcoded: any card, any device.
   */
  @ReactMethod
  fun listStorageVolumes(promise: Promise) {
    fsPool.execute {
      try {
        val roots = LinkedHashSet<String>()
        val appDirs = ArrayList<String>()
        val vols = Arguments.createArray() // v0.16.0: each volume described (SD card or USB)
        val ctx = reactApplicationContext
        try {
          val sm = ctx.getSystemService(android.content.Context.STORAGE_SERVICE)
              as android.os.storage.StorageManager
          for (v in sm.storageVolumes) {
            if (v.isPrimary) {
              continue
            }
            if (android.os.Build.VERSION.SDK_INT >= 30) {
              v.directory?.absolutePath?.let {
                roots.add(it)
                val m = Arguments.createMap()
                m.putString("path", it)
                m.putString("desc", v.getDescription(ctx) ?: "")
                m.putBoolean("removable", v.isRemovable)
                m.putString("state", v.state ?: "")
                vols.pushMap(m)
              }
            }
          }
        } catch (e: Throwable) {
          logW("[SUPERINDEX_OVERLAY] storageVolumes: ${e.message}")
        }
        try {
          for (f in ctx.getExternalFilesDirs(null)) {
            if (f == null) {
              continue
            }
            val p = f.absolutePath
            if (p.startsWith("/storage/emulated/")) {
              continue
            }
            appDirs.add(p) // v0.10.0: always writable, plan B for the SD copy
            val i = p.indexOf("/Android/")
            if (i > 0) {
              roots.add(p.substring(0, i))
            }
          }
        } catch (e: Throwable) {
          logW("[SUPERINDEX_OVERLAY] externalFilesDirs: ${e.message}")
        }
        val arr = Arguments.createArray()
        for (r in roots) {
          arr.pushString(r)
        }
        logI("[SUPERINDEX_OVERLAY] storage volumes: $roots")
        val map = Arguments.createMap()
        map.putBoolean("success", true)
        map.putArray("roots", arr)
        val apps = Arguments.createArray()
        for (a in appDirs) {
          apps.pushString(a)
        }
        map.putArray("appDirs", apps)
        map.putArray("volumes", vols)
        promise.resolve(map)
      } catch (e: Throwable) {
        val map = Arguments.createMap()
        map.putBoolean("success", false)
        map.putString("message", "${e.javaClass.simpleName}: ${e.message}")
        promise.resolve(map)
      }
    }
  }

  private fun closeOnUiThread(promise: Promise) {
    val removed = removeOverlay()
    if (removed) {
      logI("[SUPERINDEX_OVERLAY] close: SUCCESS")
      promise.resolve(buildResult(success = true, code = "OK",
          message = "Overlay removed"))
    } else {
      logW("[SUPERINDEX_OVERLAY] close: nothing to remove")
      promise.resolve(buildResult(success = false, code = "NOT_OPEN",
          message = "close() called with no overlay open"))
    }
  }

  // -------------------------------------------------------------------
  // Internal helpers
  // -------------------------------------------------------------------

  private data class AttemptResult(
      val label: String,
      val success: Boolean,
      val message: String,
  )

  private fun tryAddView(
      label: String,
      type: Int,
      wm: WindowManager,
      context: Context,
      width: Double,
      height: Double,
      x: Double,
      y: Double,
      tokenSource: Activity?,
  ): AttemptResult {
    val params: WindowManager.LayoutParams
    val view: View
    try {
      params = buildLayoutParams(width, height, x, y, type, tokenSource)
      view = buildOverlayView(context)
    } catch (e: Throwable) {
      val msg = "$label: could not build the window (${e.javaClass.simpleName}: ${e.message})"
      logW("[SUPERINDEX_OVERLAY] open: $msg")
      return AttemptResult(label, false, msg)
    }
    return try {
      logI("[SUPERINDEX_OVERLAY] open: trying $label ($type)")
      wm.addView(view, params)
      view.keepScreenOn = awakeUsers > 0 // a run in progress keeps the new window awake too
      overlayView = view
      layoutParams = params
      hostWindowManager = wm
      startHeartbeat()
      val msg = "Overlay added with $label at " +
          "x=${params.x} y=${params.y} w=${params.width} h=${params.height}"
      logI("[SUPERINDEX_OVERLAY] open: SUCCESS using $label")
      AttemptResult(label, true, msg)
    } catch (e: Throwable) {
      // The discarded view already ran startReactApplication (inside
      // buildOverlayView) — unmount it, or each failed window-type attempt
      // leaks a LIVE React root (a full panel polling forever) that
      // close() can never reach (audit 2026-07-18).
      if (view is ViewGroup) {
        detachReactRootViews(view)
      }
      val msg = "$label failed: ${e.javaClass.simpleName}: ${e.message}"
      logW("[SUPERINDEX_OVERLAY] open: $msg")
      AttemptResult(label, false, msg)
    }
  }

  // v0.53 heartbeat: RN pauses JS timers while the HOST activity is
  // backgrounded — which is precisely the floating-panel situation (the
  // note app is foreground). setInterval in the panel never ticked, so
  // the context poll missed every page turn (device repro 2026-07-18;
  // same root cause as the v0.25.4 search-debounce bug). A native Handler
  // is not paused: it emits a JS event the bridge delivers regardless.
  // State lives in the companion (D1) — see the declaration there.

  // v1.3.3 (assisted-run stall, device logs 2026-08-30 19:52): the heartbeat
  // only ran while the floating overlay was up, so ANY JS await with no
  // plugin UI froze forever the moment the host app took the foreground
  // (openNoteAt -> run loop dead before showPluginView). Exposed so JS can
  // keep it alive from boot: sleepHybrid becomes freeze-proof everywhere
  // (assisted run, doc watcher, retry sleeps). The v0.88 dead-context guard
  // still self-stops it after 5 failed emits, so a torn-down JS never leaks
  // a ticking runnable.
  // Both run ON THE MAIN LOOPER (review 2026-09-27 F8): start/stop used to
  // run on the NativeModules thread while the runnable ticked on main, so
  // removeCallbacks could miss a tick in flight and two heartbeats lived on.
  @ReactMethod
  fun heartbeatOff(promise: Promise) {
    heartbeatHandler.post {
      try {
        jsHoldsHeartbeat = false
        // Only when no overlay window is up: the window owns its own heartbeat.
        if (overlayView == null) stopHeartbeat()
        promise.resolve(true)
      } catch (e: Throwable) {
        promise.reject("HEARTBEAT", e.message, e)
      }
    }
  }

  @ReactMethod
  fun heartbeatOn(promise: Promise) {
    heartbeatHandler.post {
      try {
        jsHoldsHeartbeat = true
        startHeartbeat()
        promise.resolve(true)
      } catch (e: Throwable) {
        promise.reject("HEARTBEAT", e.message, e)
      }
    }
  }

  /**
   * Keep the device awake while a run is on (review 2026-09-27 F39; device
   * log 13:28:05 "Going to sleep due to timeout" mid-pass, after which every
   * host call failed). Ref-counted: the first acquire takes ONE
   * SCREEN_DIM wake lock (4 h cap, released with the last release); when the
   * host process lacks WAKE_LOCK, the activity window / overlay view flag is
   * the fallback. Resolves {success, via} so JS can warn when nothing worked.
   */
  @ReactMethod
  fun keepAwake(on: Boolean, promise: Promise) {
    heartbeatHandler.post {
      try {
        awakeUsers = if (on) awakeUsers + 1 else maxOf(0, awakeUsers - 1)
        val want = awakeUsers > 0
        var via = ""
        if (want && wakeLock?.isHeld != true) {
          try {
            val pm = reactApplicationContext.getSystemService(Context.POWER_SERVICE) as? android.os.PowerManager
            @Suppress("DEPRECATION")
            val wl = pm?.newWakeLock(
                android.os.PowerManager.SCREEN_DIM_WAKE_LOCK or android.os.PowerManager.ON_AFTER_RELEASE,
                "SuperIndex:run")
            wl?.acquire(4L * 60 * 60 * 1000)
            wakeLock = wl
          } catch (e: Throwable) {
            logW("[SUPERINDEX_OVERLAY] keepAwake: wake lock unavailable (${e.message})")
          }
        } else if (!want) {
          try { wakeLock?.release() } catch (_: Throwable) {}
          wakeLock = null
        }
        if (wakeLock?.isHeld == true) via = "wakelock"
        // Window flag: the fallback, and harmless alongside the lock.
        try {
          currentActivity?.window?.let { w ->
            if (want) w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            if (via.isEmpty()) via = "activity"
          }
        } catch (_: Throwable) {}
        try {
          overlayView?.let { v ->
            v.keepScreenOn = want
            if (via.isEmpty()) via = "overlay"
          }
        } catch (_: Throwable) {}
        logI("[SUPERINDEX_OVERLAY] keepAwake=$want users=$awakeUsers via=${via.ifEmpty { "none" }}")
        val map = Arguments.createMap()
        map.putBoolean("success", via.isNotEmpty() || !want)
        map.putString("via", via.ifEmpty { "none" })
        promise.resolve(map)
      } catch (e: Throwable) {
        promise.reject("KEEP_AWAKE", e.message, e)
      }
    }
  }

  private fun startHeartbeat() {
    stopHeartbeat()
    val r = object : Runnable {
      // v0.88 (audit): a runnable bound to a DEAD React context re-posted
      // itself forever (zombie tick pinning the old context). After a few
      // consecutive emit failures it now stands down; a live open()/
      // ALREADY_OPEN path restarts it from the current instance.
      private var consecFails = 0
      override fun run() {
        var ok = true
        try {
          reactApplicationContext
              .getJSModule(com.facebook.react.modules.core.DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
              .emit("SuperIndexHeartbeat", null)
        } catch (e: Throwable) {
          ok = false
          logW("[SUPERINDEX_OVERLAY] heartbeat emit: ${e.message}")
        }
        if (!ok && ++consecFails >= 5) {
          logW("[SUPERINDEX_OVERLAY] heartbeat self-stopped (dead context)")
          if (heartbeat === this) {
            heartbeat = null
          }
          return
        }
        if (ok) {
          consecFails = 0
        }
        if (heartbeat === this) heartbeatHandler.postDelayed(this, 2500)
      }
    }
    heartbeat = r
    heartbeatHandler.postDelayed(r, 2500)
    logI("[SUPERINDEX_OVERLAY] heartbeat started")
  }

  // v0.88 (audit): when PluginHost destroys this module's React context with
  // the overlay open, the static window used to survive hosting a dead React
  // root (ghost overlay eating touch until force-stop) and the heartbeat kept
  // ticking into the void. Clean up on invalidation.
  override fun invalidate() {
    logI("[SUPERINDEX_OVERLAY] invalidate: cleaning up windows + heartbeat + keep-awake")
    invalidated = true
    heartbeatHandler.post {
      try {
        // The JS side is gone with its ref-counts (lot 3/4 review P1): drop
        // every hold it had, or the wake lock lives on for 4 h and the next
        // panel close would skip stopping the heartbeat.
        jsHoldsHeartbeat = false
        awakeUsers = 0
        try { wakeLock?.release() } catch (_: Throwable) {}
        wakeLock = null
        try { currentActivity?.window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) } catch (_: Throwable) {}
        stopHeartbeat()
        removeOverlay()
      } catch (e: Throwable) {
        logW("[SUPERINDEX_OVERLAY] invalidate cleanup: ${e.message}")
      }
    }
    super.invalidate()
  }

  private fun stopHeartbeat() {
    heartbeat?.let { heartbeatHandler.removeCallbacks(it) }
    heartbeat = null
  }

  private fun removeOverlay(): Boolean {
    // The attended run holds the heartbeat from JS (heartbeatOn/Off); closing
    // the panel must not stop it mid-run (code review 2026-09-13).
    if (!jsHoldsHeartbeat) stopHeartbeat()
    val view = overlayView ?: return false
    val wm = hostWindowManager
    overlayView = null
    layoutParams = null
    hostWindowManager = null

    // If a ReactRootView is mounted inside the overlay, unmount it so
    // the per-plugin React instance doesn't leak the previous root.
    // Without this, a second open() would re-mount on top of a stale
    // tree and the bridge would log "ReactRootView was unmounted but
    // not yet attached" warnings.
    if (view is ViewGroup) {
      detachReactRootViews(view)
    }

    if (wm == null) {
      logW("[SUPERINDEX_OVERLAY] removeOverlay: no WindowManager available")
      return false
    }
    return try {
      wm.removeView(view)
      true
    } catch (e: Throwable) {
      Log.w(TAG, "[SUPERINDEX_OVERLAY] removeOverlay: " +
          "${e.javaClass.simpleName}: ${e.message}", e)
      // The statics were nulled optimistically above. If the view is in
      // fact STILL attached (a transient WindowManager failure), restore
      // them — otherwise the window stays on screen with no reference left
      // to ever remove it (ghost window until reboot). Audit 2026-07-18.
      if (view.isAttachedToWindow) {
        overlayView = view
        hostWindowManager = wm
        // v0.88 (audit): layoutParams must come back too — without it every
        // move/resize/setPanelFocusable after a transient removeView failure
        // hit NOT_OPEN (no keyboard until close+reopen).
        layoutParams = view.layoutParams as? WindowManager.LayoutParams
      }
      false
    }
  }

  private fun detachReactRootViews(parent: ViewGroup) {
    for (i in 0 until parent.childCount) {
      val child = parent.getChildAt(i)
      if (child is ReactRootView) {
        try {
          child.unmountReactApplication()
          logI("[SUPERINDEX_OVERLAY] React root unmounted")
        } catch (e: Throwable) {
          Log.w(TAG,
              "[SUPERINDEX_OVERLAY] unmountReactApplication failed: " +
              "${e.javaClass.simpleName}: ${e.message}", e)
        }
      } else if (child is ViewGroup) {
        detachReactRootViews(child)
      }
    }
  }

  private fun canDrawOverlays(context: Context): Boolean {
    // Pre-Marshmallow had no runtime gate; treat as granted.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
    return try {
      Settings.canDrawOverlays(context)
    } catch (e: Throwable) {
      logW("[SUPERINDEX_OVERLAY] canDrawOverlays threw: ${e.message}")
      false
    }
  }

  private fun buildOverlayView(context: Context): View {
    // Visible border: white fill + thin black stroke, square corners. Without the stroke the overlay reads as a faint
    // rectangle on e-ink — adding a real border makes it obviously a
    // popup rather than a piece of the page (confirmed in the
    // 2026-05-08 device run).
    val borderDrawable = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      setColor(Color.WHITE)
      setStroke(BORDER_WIDTH_PX, Color.BLACK)
      cornerRadius = CORNER_RADIUS_PX
    }

    val frame = FrameLayout(context).apply {
      background = borderDrawable
      // Inset content from the border so the children don't touch
      // the black stroke.
      setPadding(
          BORDER_WIDTH_PX + INNER_PADDING_PX,
          BORDER_WIDTH_PX + INNER_PADDING_PX,
          BORDER_WIDTH_PX + INNER_PADDING_PX,
          BORDER_WIDTH_PX + INNER_PADDING_PX,
      )
    }

    // Try to mount the React tree via the reflection chain
    // If any step fails, fall back to a native diagnostic TextView so
    // the device shows something AND the logcat tells us which step
    // broke.
    val reactRootView = tryMountReactRootView(context)
    if (reactRootView != null) {
      val lp = FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT,
          ViewGroup.LayoutParams.MATCH_PARENT,
      )
      frame.addView(reactRootView, lp)
      logI("[SUPERINDEX_OVERLAY] React root mounted inside overlay")
    } else {
      val body = TextView(context).apply {
        text =
            "SuperIndex\n\n" +
            "React mount failed — see logcat [SUPERINDEX_OVERLAY] " +
            "for the per-step diagnostic. Tap to close."
        textSize = 16f
        setTextColor(Color.BLACK)
      }
      frame.addView(body)
      // Only the diagnostic fallback closes on tap. When the real React
      // panel is mounted, closing goes through the ✕ button — attaching
      // this to the frame made an arm/palm resting on the border close
      // the whole window (a stray tap on the non-interactive inset).
      frame.setOnTouchListener(TapToCloseListener())
      logW("[SUPERINDEX_OVERLAY] React root NOT mounted; using native fallback")
    }

    return frame
  }

  /**
   * Reflection chain to mount the per-plugin React tree inside our
   * overlay window.
   *
   * Step 1: get PluginModule via the public TurboModule API.
   * Step 2: read PluginModule.pluginApp (package-private) via reflection.
   * Step 3: invoke getReactInstanceManager() on the runtime concrete
   *         PluginApp via javaClass.getMethod(...).
   * Step 4: ReactRootView.startReactApplication with the per-plugin RIM.
   *
   * Each step logs precisely on failure so a single device run tells us
   * which symbol changed (and we can adapt by reading the SDK source
   * for the new field/method name).
   */
  private fun tryMountReactRootView(context: Context): ReactRootView? {
    val pluginModule = step1GetPluginModule() ?: return null
    val pluginApp = step2ReadPluginAppField(pluginModule) ?: return null
    val rim = step3InvokeGetReactInstanceManager(pluginApp) ?: return null
    return step4StartReactApplication(rim)
  }

  private fun step1GetPluginModule(): PluginModule? {
    // We deliberately use the string-based lookup with the registered
    // module name ("NativePluginManager"). The class-based overload
    // `getNativeModule(Class)` requires the target class to carry a
    // `@ReactModule(name=...)` annotation — sn-plugin-lib's
    // PluginModule does NOT, and the class-based call throws
    // `IllegalArgumentException: Could not find @ReactModule
    // annotation in com.ratta.supernote.pluginlib.modules.PluginModule`
    // (verified on device, logcat 2026-05-08 16:34 PID 17098).
    //
    // The string-based lookup goes through the same TurboModule /
    // legacy registry but doesn't require the annotation. The
    // "NativePluginManager" name is exposed as
    // NativePluginManagerSpec.NAME in the SDK codegen (sn-plugin-lib
    // 0.1.34 / build/generated/.../NativePluginManagerSpec.java:27)
    // and matches the JS-side getEnforcing<Spec>('NativePluginManager').
    return try {
      val module = reactApplicationContext.getNativeModule(MODULE_NAME_NATIVE_PLUGIN_MANAGER)
      if (module == null) {
        logW(
            "[SUPERINDEX_OVERLAY] reflect step1: native module " +
            "'$MODULE_NAME_NATIVE_PLUGIN_MANAGER' not registered " +
            "in this React context — bailing.")
        return null
      }
      if (module !is PluginModule) {
        Log.e(TAG,
            "[SUPERINDEX_OVERLAY] reflect step1: native module " +
            "'$MODULE_NAME_NATIVE_PLUGIN_MANAGER' is " +
            "${module.javaClass.name}, expected PluginModule. " +
            "SDK packaging changed — bailing.")
        return null
      }
      logI("[SUPERINDEX_OVERLAY] reflect step1: PluginModule=$module")
      module
    } catch (e: Throwable) {
      Log.e(TAG,
          "[SUPERINDEX_OVERLAY] reflect step1 threw: " +
          "${e.javaClass.simpleName}: ${e.message}", e)
      null
    }
  }

  private fun step2ReadPluginAppField(pluginModule: PluginModule): Any? {
    return try {
      val field = PluginModule::class.java.getDeclaredField("pluginApp")
      field.isAccessible = true
      val value = field.get(pluginModule)
      if (value == null) {
        logW(
            "[SUPERINDEX_OVERLAY] reflect step2: PluginModule.pluginApp is null. " +
            "Host did not inject pluginApp — bailing.")
      } else {
        logI(
            "[SUPERINDEX_OVERLAY] reflect step2: pluginApp=$value " +
            "(runtime class=${value.javaClass.name})")
      }
      value
    } catch (e: NoSuchFieldException) {
      Log.e(TAG,
          "[SUPERINDEX_OVERLAY] reflect step2: PluginModule.pluginApp field " +
          "not found — SDK rename? Declared fields: " +
          PluginModule::class.java.declaredFields.joinToString { it.name })
      null
    } catch (e: Throwable) {
      Log.e(TAG,
          "[SUPERINDEX_OVERLAY] reflect step2 threw: " +
          "${e.javaClass.simpleName}: ${e.message}", e)
      null
    }
  }

  private fun step3InvokeGetReactInstanceManager(pluginApp: Any): ReactInstanceManager? {
    // The 2026-05-08 16:38 PID 17098 device run dumped all available
    // methods on com.ratta.supernote.pluginhost.plugin.PluginApp and
    // confirmed: there is NO `getReactInstanceManager()` method
    // (the SDK's commented-out FileSelector reference at
    // FileSelector.java:44 was for an older shape). The current
    // method is `getReactNativeHost()` which returns a standard
    // ReactNativeHost; we then call `.getReactInstanceManager()` on
    // it (a public method on RN's own class, no reflection).
    //
    // ReactNativeHost is per-plugin in this firmware — confirmed by
    // the earlier logcat hint `PluginManager: getReactNativeHost
    // StubActivity:com.ratta.supernote.pluginhost.StubActivity@…` —
    // so the RIM we get from it is the per-plugin one our index.js
    // bundle was loaded into. That is what the original
    // crash (Invariant Violation: SuperIndexPanel has not been
    // registered) needed.
    return try {
      val method = pluginApp.javaClass.getMethod("getReactNativeHost")
      val hostRaw = method.invoke(pluginApp)
      if (hostRaw == null) {
        logW(
            "[SUPERINDEX_OVERLAY] reflect step3: getReactNativeHost() " +
            "returned null — host not yet attached? Bailing.")
        return null
      }
      if (hostRaw !is ReactNativeHost) {
        Log.e(TAG,
            "[SUPERINDEX_OVERLAY] reflect step3: getReactNativeHost() " +
            "returned ${hostRaw.javaClass.name}, expected " +
            "com.facebook.react.ReactNativeHost. SDK shape changed — bailing.")
        return null
      }
      logI(
          "[SUPERINDEX_OVERLAY] reflect step3a: ReactNativeHost=$hostRaw")

      val rim = hostRaw.reactInstanceManager
      if (rim == null) {
        logW(
            "[SUPERINDEX_OVERLAY] reflect step3b: " +
            "ReactNativeHost.reactInstanceManager is null — bailing.")
        return null
      }
      logI(
          "[SUPERINDEX_OVERLAY] reflect step3b: ReactInstanceManager=$rim")
      rim
    } catch (e: NoSuchMethodException) {
      val methods = pluginApp.javaClass.methods
          .map { it.name }
          .distinct()
          .sorted()
          .joinToString()
      Log.e(TAG,
          "[SUPERINDEX_OVERLAY] reflect step3: getReactNativeHost() " +
          "method not found on ${pluginApp.javaClass.name}. " +
          "Available methods: $methods")
      null
    } catch (e: Throwable) {
      Log.e(TAG,
          "[SUPERINDEX_OVERLAY] reflect step3 threw: " +
          "${e.javaClass.simpleName}: ${e.message}", e)
      null
    }
  }

  private fun step4StartReactApplication(rim: ReactInstanceManager): ReactRootView? {
    return try {
      val rootView = ReactRootView(reactApplicationContext)
      val initialProps = Bundle()
      // Initial props for the panel root.
      rootView.startReactApplication(rim, REACT_OVERLAY_COMPONENT, initialProps)
      logI(
          "[SUPERINDEX_OVERLAY] reflect step4: startReactApplication " +
          "(\"$REACT_OVERLAY_COMPONENT\") succeeded")
      rootView
    } catch (e: Throwable) {
      Log.e(TAG,
          "[SUPERINDEX_OVERLAY] reflect step4: startReactApplication threw: " +
          "${e.javaClass.simpleName}: ${e.message}", e)
      null
    }
  }

  private fun buildLayoutParams(
      width: Double,
      height: Double,
      x: Double,
      y: Double,
      type: Int,
      tokenSource: Activity?,
  ): WindowManager.LayoutParams {
    // Window flag rationale:
    //
    //  FLAG_NOT_TOUCH_MODAL — touches OUTSIDE our overlay still go
    //  to the underlying note canvas (so the user can keep writing
    //  on the page). This is the load-bearing flag for the page-
    //  stays-editable behaviour proven in the 2026-05-08 device
    //  run.
    //
    //  FLAG_LAYOUT_NO_LIMITS — overlay can extend outside the
    //  screen bounds (kept for safety; harmless when we right-dock
    //  on-screen).
    //
    //  FLAG_NOT_FOCUSABLE (v0.70, device bug 2026-07-20): a focusable
    //  APPLICATION_OVERLAY GRABS and HOLDS the system input focus. This
    //  window is the SAME one whether expanded (panel) or shrunk (the
    //  logo bubble) — so even the idle bubble, focusable, held the focus.
    //  While it does, system gestures routed to the note app (the
    //  2-finger side-bar lasso) stop working until a restart — the
    //  InputDispatcher sits "waiting to send key … because there are
    //  unprocessed events" on our window (confirmed via dumpsys). So the
    //  window opens NON-FOCUSABLE and can never steal focus at rest.
    //  The search TextInput still needs the keyboard, so setPanelFocusable()
    //  DROPS this flag for the moments the user is typing (JS toggles it
    //  on TextInput focus / blur) and restores it after. ALT_FOCUSABLE_IM
    //  alone did NOT deliver keystrokes to the RN TextInput (device-
    //  verified 2026-07-20: "no keyboard"), hence the dynamic toggle.
    val flags = (
        WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
        or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
        or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
    )
    val params = WindowManager.LayoutParams(
        width.toInt(),
        height.toInt(),
        type,
        flags,
        PixelFormat.TRANSLUCENT,
    )
    params.gravity = Gravity.TOP or Gravity.START
    params.x = x.toInt()
    params.y = y.toInt()
    // Sub-window types need an attached token; system types don't.
    if (tokenSource != null) {
      params.token = tokenSource.window.decorView.windowToken
    }
    return params
  }

  private fun buildResult(success: Boolean, code: String, message: String): WritableMap {
    val map = Arguments.createMap()
    map.putBoolean("success", success)
    map.putString("code", code)
    map.putString("message", message)
    return map
  }

  private fun buildScreenSizeResult(
      success: Boolean,
      width: Int,
      height: Int,
      message: String,
  ): WritableMap {
    val map = Arguments.createMap()
    map.putBoolean("success", success)
    map.putInt("width", width)
    map.putInt("height", height)
    map.putString("message", message)
    return map
  }


  private fun succeed(promise: Promise, attempts: List<AttemptResult>, winning: AttemptResult) {
    val msg = winning.message + " (attempted " + attempts.size + " type(s))"
    promise.resolve(buildResult(success = true, code = "OK", message = msg))
  }

  private fun fail(
      promise: Promise,
      attempts: List<AttemptResult>,
      code: String,
      message: String,
      canDrawOverlays: Boolean,
  ) {
    val combined = StringBuilder()
    combined.append(message)
    combined.append(" canDrawOverlays=").append(canDrawOverlays).append(". ")
    combined.append("Attempts: ")
    combined.append(attempts.joinToString("; ") { "${it.label}=${if (it.success) "ok" else "failed"} (${it.message})" })
    promise.resolve(buildResult(success = false, code = code, message = combined.toString()))
  }

  private inner class TapToCloseListener : View.OnTouchListener {
    private var downX = 0f
    private var downY = 0f
    private val tapSlopPx = 12

    override fun onTouch(v: View, event: MotionEvent): Boolean {
      when (event.action) {
        MotionEvent.ACTION_DOWN -> {
          downX = event.rawX
          downY = event.rawY
        }
        MotionEvent.ACTION_UP -> {
          val dx = kotlin.math.abs(event.rawX - downX)
          val dy = kotlin.math.abs(event.rawY - downY)
          if (dx <= tapSlopPx && dy <= tapSlopPx) {
            logI("[SUPERINDEX_OVERLAY] tap detected — closing overlay")
            removeOverlay()
          }
        }
      }
      return true
    }
  }
}
