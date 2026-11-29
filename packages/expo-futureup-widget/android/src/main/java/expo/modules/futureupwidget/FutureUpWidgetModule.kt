package expo.modules.futureupwidget

import android.content.Context
import android.content.pm.PackageManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * App side of the FutureUp widget: stores the snapshot JSON in SharedPreferences and asks the
 * widget providers to redraw.
 */
class FutureUpWidgetModule : Module() {
  private val context: Context?
    get() = appContext.reactContext

  override fun definition() = ModuleDefinition {
    Name("FutureUpWidget")

    Function("isSupported") {
      context?.packageManager?.hasSystemFeature(PackageManager.FEATURE_APP_WIDGETS) == true
    }

    Function("setSnapshot") { json: String ->
      context?.let {
        FutureUpWidgetStore.write(it, json)
        FutureUpWidgetProvider.requestUpdate(it)
      }
      Unit
    }

    Function("clearSnapshot") {
      context?.let {
        FutureUpWidgetStore.clear(it)
        FutureUpWidgetProvider.requestUpdate(it)
      }
      Unit
    }
  }
}
