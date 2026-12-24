package org.rokass.webboard

import android.content.Context
import android.webkit.WebSettings

object WebViewVersion {
  const val OLDEST = 111
  const val FILLS_SAFE_AREAS = 144

  private var major: Int? = null

  // Makers number their own WebView packages as they like; the user agent always names Chromium's version.
  fun of(context: Context): Int = major ?: read(context).also { major = it }

  private fun read(context: Context): Int {
    val agent = WebSettings.getDefaultUserAgent(context)
    return Regex("""Chrome/(\d+)""").find(agent)?.groupValues?.get(1)?.toInt()
      ?: throw IllegalStateException("the WebView names no Chromium version: $agent")
  }
}
