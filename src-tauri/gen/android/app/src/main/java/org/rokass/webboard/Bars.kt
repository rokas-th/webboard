package org.rokass.webboard

import android.app.Activity
import android.content.res.Configuration
import android.graphics.drawable.ColorDrawable
import androidx.core.view.WindowCompat

object Bars {
  // The window starts on the dark ground and keeps it until the page has told its scheme.
  private var scheme = "dark"

  fun follow(activity: Activity, scheme: String) {
    this.scheme = scheme
    show(activity)
  }

  fun show(activity: Activity) {
    val light = when (scheme) {
      "light" -> true
      "dark" -> false
      "system" -> !night(activity.resources.configuration)
      else -> throw IllegalArgumentException("no appearance is called $scheme")
    }
    // The window shows beside the keyboard and, on older WebViews, behind the bars.
    val ground = activity.getColor(if (light) R.color.ground_light else R.color.ground)
    activity.window.setBackgroundDrawable(ColorDrawable(ground))
    val bars = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
    bars.isAppearanceLightStatusBars = light
    bars.isAppearanceLightNavigationBars = light
  }

  private fun night(configuration: Configuration): Boolean =
    configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
}
