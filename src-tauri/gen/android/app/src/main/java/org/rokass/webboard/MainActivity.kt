package org.rokass.webboard

import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.Button
import android.widget.TextView
import android.widget.Toast
import androidx.activity.SystemBarStyle
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

private const val ASKED = "asked"

class MainActivity : TauriActivity() {
  private var webView: WebView? = null
  private var interrupted: String? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    val dark = SystemBarStyle.dark(Color.TRANSPARENT)
    enableEdgeToEdge(dark, dark)
    // For a Back that the page does not hear yet. Before super, so that Tauri's own callback is asked first. An activity
    // that finishes ends the process while Android still draws, and that can crash.
    onBackPressedDispatcher.addCallback { moveTaskToBack(true) }
    super.onCreate(savedInstanceState)
    interrupted = savedInstanceState?.getString(ASKED)
    ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content), ::fit)
    Bars.show(this)
  }

  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView
    // The page has rows of fixed height, so its text keeps its size as it does on the iPhone.
    webView.settings.textZoom = 100
    if (tooOld()) webView.settings.javaScriptEnabled = false
  }

  override fun setContentView(view: View?) {
    if (tooOld()) {
      setContentView(R.layout.webview_too_old)
      explain()
    } else {
      super.setContentView(view)
    }
    ViewCompat.requestApplyInsets(findViewById(android.R.id.content))
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    // The WebView reads prefers-color-scheme from this theme, which a handled change leaves as it was.
    theme.rebase()
    super.onConfigurationChanged(newConfig)
    Bars.show(this)
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    outState.putString(ASKED, NativePlugin.asked)
  }

  // Android may end the process while a file picker is open; the picked file then comes to one that never asked.
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    val lost = if (NativePlugin.asked == null) interrupted else null
    super.onActivityResult(requestCode, resultCode, data)
    val uri = data?.data
    if (lost == null || resultCode != RESULT_OK || uri == null) return
    val exporting = lost == "save"
    if (exporting) removeEmpty(applicationContext.contentResolver, uri)
    Toast.makeText(this, if (exporting) R.string.export_interrupted else R.string.import_interrupted, Toast.LENGTH_LONG).show()
  }

  override fun onResume() {
    super.onResume()
    // Android hands over the result of a picker before this, so a later one is another picker's.
    interrupted = null
  }

  override fun onDestroy() {
    super.onDestroy()
    webView?.let {
      (it.parent as? ViewGroup)?.removeView(it)
      it.destroy()
    }
    webView = null
  }

  private fun tooOld(): Boolean = WebViewVersion.of(this) < WebViewVersion.OLDEST

  // The keyboard and, on older WebViews, the system bars take their place here, so the page sees a smaller window.
  private fun fit(content: View, insets: WindowInsetsCompat): WindowInsetsCompat {
    val keyboard = Insets.of(0, 0, 0, insets.getInsets(WindowInsetsCompat.Type.ime()).bottom)
    val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
    val taken = if (WebViewVersion.of(this) < WebViewVersion.FILLS_SAFE_AREAS) Insets.max(bars, keyboard) else keyboard
    content.setPadding(taken.left, taken.top, taken.right, taken.bottom)
    return insets.inset(taken)
  }

  private fun explain() {
    findViewById<TextView>(R.id.webview_too_old_text).text =
      getString(R.string.webview_too_old_text, WebViewVersion.of(this), WebViewVersion.OLDEST)
    findViewById<Button>(R.id.webview_too_old_update).setOnClickListener { update() }
    findViewById<Button>(R.id.webview_too_old_close).setOnClickListener { moveTaskToBack(true) }
  }

  private fun update() {
    val app = WebView.getCurrentWebViewPackage()?.packageName ?: "com.google.android.webview"
    val opened = listOf("market://details?id=$app", "https://play.google.com/store/apps/details?id=$app").any { opens(it) }
    if (!opened) findViewById<TextView>(R.id.webview_too_old_text).setText(R.string.webview_no_store)
  }

  private fun opens(address: String): Boolean =
    try {
      startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(address)))
      true
    } catch (e: ActivityNotFoundException) {
      false
    }
}
