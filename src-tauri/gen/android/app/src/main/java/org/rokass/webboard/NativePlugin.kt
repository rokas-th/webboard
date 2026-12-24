package org.rokass.webboard

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.system.ErrnoException
import android.system.Os
import android.view.HapticFeedbackConstants
import androidx.activity.result.ActivityResult
import androidx.appcompat.app.AppCompatActivity
import app.tauri.Logger
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import app.tauri.plugin.PluginManager
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import kotlin.concurrent.thread

@InvokeArg
class AppearanceArgs {
  lateinit var scheme: String
}

@InvokeArg
class HapticArgs {
  lateinit var kind: String
}

@InvokeArg
class SaveArgs {
  lateinit var name: String
  lateinit var mime: String
  lateinit var path: String
}

@InvokeArg
class OpenArgs {
  lateinit var path: String
  var limit: Long = 0
}

private class Picked(val name: String, val size: Long?)

@TauriPlugin
class NativePlugin(activity: Activity) : Plugin(activity) {
  companion object {
    private var asking: Invoke? = null
    val waiting: Boolean get() = asking != null
    val saving: Boolean get() = asking?.command == "save"
  }

  // The activity in the constructor is gone once Android has created another one.
  private val shown: AppCompatActivity
    get() = PluginManager.activity ?: throw IllegalStateException("WebBoard has no open window")

  @Command
  fun appearance(invoke: Invoke) {
    Bars.follow(shown, invoke.parseArgs(AppearanceArgs::class.java).scheme)
    invoke.resolve()
  }

  @Command
  fun haptic(invoke: Invoke) {
    shown.window.decorView.performHapticFeedback(feedback(invoke.parseArgs(HapticArgs::class.java).kind))
    invoke.resolve()
  }

  @Command
  fun leave(invoke: Invoke) {
    if (shown.moveTaskToBack(true)) invoke.resolve() else invoke.reject("Android kept it in front")
  }

  @Command
  fun save(invoke: Invoke) {
    val args = invoke.parseArgs(SaveArgs::class.java)
    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
      .addCategory(Intent.CATEGORY_OPENABLE)
      .setType(args.mime)
      .putExtra(Intent.EXTRA_TITLE, args.name)
    ask(invoke, intent, "saved")
  }

  @Command
  fun open(invoke: Invoke) {
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
      .addCategory(Intent.CATEGORY_OPENABLE)
      .setType("*/*")
    ask(invoke, intent, "opened")
  }

  @ActivityCallback
  fun saved(invoke: Invoke, result: ActivityResult) {
    val args = invoke.parseArgs(SaveArgs::class.java)
    val interrupted = shown.getString(R.string.export_interrupted)
    answer(invoke, result) { resolver, uri -> write(resolver, uri, File(args.path), interrupted) }
  }

  @ActivityCallback
  fun opened(invoke: Invoke, result: ActivityResult) {
    val args = invoke.parseArgs(OpenArgs::class.java)
    answer(invoke, result) { resolver, uri -> read(resolver, uri, File(args.path), args.limit) }
  }

  override fun onDestroy(activity: AppCompatActivity) {
    if (!activity.isFinishing) return
    asking?.reject("WebBoard was closed before a file was chosen.")
    asking = null
  }

  private fun ask(invoke: Invoke, intent: Intent, callback: String) {
    try {
      startActivityForResult(invoke, intent, callback)
      asking = invoke
    } catch (e: ActivityNotFoundException) {
      invoke.reject("This device has no app to choose files with.", e)
    }
  }

  private fun answer(invoke: Invoke, result: ActivityResult, work: (ContentResolver, Uri) -> String) {
    asking = null
    if (result.resultCode == Activity.RESULT_CANCELED) {
      invoke.resolve(JSObject())
      return
    }
    val uri = result.data?.data
    if (result.resultCode != Activity.RESULT_OK || uri == null) {
      invoke.reject("The file picker ended with ${result.resultCode} and no file.")
      return
    }
    val resolver = shown.applicationContext.contentResolver
    thread(name = "webboard-file") {
      val name = try {
        work(resolver, uri)
      } catch (e: Exception) {
        invoke.reject(reason(e), e)
        return@thread
      }
      invoke.resolve(JSObject().apply { put("name", name) })
    }
  }
}

private fun feedback(kind: String): Int {
  val named = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
  return when (kind) {
    "selection" -> HapticFeedbackConstants.CLOCK_TICK
    "light" -> HapticFeedbackConstants.CONTEXT_CLICK
    "medium" -> HapticFeedbackConstants.VIRTUAL_KEY
    "success" -> if (named) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.CONTEXT_CLICK
    "warning" -> HapticFeedbackConstants.LONG_PRESS
    "error" -> if (named) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
    else -> throw IllegalArgumentException("no haptic is called $kind")
  }
}

// A system error can name the path of WebBoard's own copy, so only what went wrong is told.
private fun reason(e: Exception): String =
  (e.cause as? ErrnoException)?.let { Os.strerror(it.errno) } ?: e.message ?: e.javaClass.simpleName

private fun describe(resolver: ContentResolver, uri: Uri): Picked {
  val columns = arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
  val picked = resolver.query(uri, columns, null, null, null)?.use { row ->
    val name = row.getColumnIndex(OpenableColumns.DISPLAY_NAME)
    val size = row.getColumnIndex(OpenableColumns.SIZE)
    if (name < 0 || !row.moveToFirst() || row.isNull(name)) null
    else Picked(row.getString(name), if (size < 0 || row.isNull(size)) null else row.getLong(size))
  }
  if (picked == null || picked.name.isEmpty()) throw IOException("The app that keeps the chosen file does not name it.")
  return picked
}

private fun write(resolver: ContentResolver, uri: Uri, from: File, interrupted: String): String {
  val picked = describe(resolver, uri)
  val empty = picked.size == 0L
  var touched = false
  try {
    from.inputStream().use { source ->
      touched = true
      truncated(resolver, uri, empty).use { to -> source.copyTo(to) }
    }
  } catch (e: Exception) {
    val clean = if (empty) deleted(resolver, uri) else !touched
    val left = if (clean) "" else " The file there may now be incomplete."
    // Android may clear the cache, and the copy in it, while the save picker is open.
    val why = if (touched || from.exists()) "Could not write ${picked.name}: ${reason(e)}." else interrupted
    throw IOException(why + left, e)
  }
  return picked.name
}

private fun truncated(resolver: ContentResolver, uri: Uri, empty: Boolean): OutputStream {
  val stream = try {
    resolver.openOutputStream(uri, "wt")
  } catch (e: Exception) {
    // Some apps only know "w", which would leave the end of a longer file behind.
    if (!empty) throw e
    resolver.openOutputStream(uri, "w")
  }
  return stream ?: throw IOException("the app that keeps it opened nothing to write to")
}

private fun deleted(resolver: ContentResolver, uri: Uri): Boolean =
  try {
    DocumentsContract.deleteDocument(resolver, uri)
  } catch (e: Exception) {
    Logger.error("webboard: could not remove the empty $uri", e)
    false
  }

fun removeEmpty(resolver: ContentResolver, uri: Uri) {
  thread(name = "webboard-file") {
    try {
      if (describe(resolver, uri).size == 0L) DocumentsContract.deleteDocument(resolver, uri)
    } catch (e: Exception) {
      Logger.error("webboard: could not remove $uri, left by an interrupted export", e)
    }
  }
}

private fun read(resolver: ContentResolver, uri: Uri, into: File, limit: Long): String {
  val picked = describe(resolver, uri)
  try {
    val from = resolver.openInputStream(uri) ?: throw IOException("the app that keeps it opened nothing to read")
    from.use { into.outputStream().use { to -> copy(it, to, limit) } }
  } catch (e: Exception) {
    throw IOException("Could not read ${picked.name}: ${reason(e)}.", e)
  }
  return picked.name
}

private fun copy(from: InputStream, to: OutputStream, limit: Long) {
  val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
  var total = 0L
  while (true) {
    val count = from.read(buffer)
    if (count < 0) return
    total += count
    if (total > limit) throw IOException("it is larger than ${limit shr 20} MB")
    to.write(buffer, 0, count)
  }
}
