package expo.modules.futureupwidget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.content.res.Resources
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.SizeF
import android.view.View
import android.widget.RemoteViews
import java.util.Locale
import kotlin.math.roundToInt

/**
 * Home-screen widget: streak, today's goal ring and the next lesson. Tapping it opens the next
 * lesson deep link, or the app when there is none. Registered in this library's AndroidManifest.
 */
open class FutureUpWidgetProvider : AppWidgetProvider() {
  /** Layout to use when the launcher has not reported a size yet (before Android 12). */
  protected open val prefersWide = false

  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    for (id in appWidgetIds) {
      FutureUpWidgetRenderer.update(context, appWidgetManager, id, prefersWide)
    }
  }

  override fun onAppWidgetOptionsChanged(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetId: Int,
    newOptions: Bundle
  ) {
    FutureUpWidgetRenderer.update(context, appWidgetManager, appWidgetId, prefersWide)
  }

  companion object {
    private val providers = arrayOf(FutureUpWidgetProvider::class.java, FutureUpWideWidgetProvider::class.java)

    /** Redraws every placed FutureUp widget. Called by the JS bridge after a new snapshot. */
    @JvmStatic
    fun requestUpdate(context: Context) {
      val app = context.applicationContext
      val manager = AppWidgetManager.getInstance(app) ?: return
      for (provider in providers) {
        val ids = manager.getAppWidgetIds(ComponentName(app, provider))
        if (ids.isEmpty()) continue
        app.sendBroadcast(
          Intent(app, provider)
            .setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
        )
      }
    }
  }
}

/** Same widget, 4x2 by default (the counterpart of the iOS medium widget). */
class FutureUpWideWidgetProvider : FutureUpWidgetProvider() {
  override val prefersWide = true
}

internal object FutureUpWidgetRenderer {
  /** Widths (dp) from which the wide layout is used. */
  private const val WIDE_MIN_WIDTH_DP = 250f
  private const val MIN_SIZE_DP = 100f

  private const val COLOR_TEXT = 0xFFF3F5FA.toInt()
  private const val COLOR_MUTED = 0xFFA9B6D3.toInt()
  private const val COLOR_SUCCESS = 0xFF34D399.toInt()
  private const val COLOR_RING = 0xFFCC2030.toInt()
  private const val COLOR_TRACK = 0x21FFFFFF

  fun update(context: Context, manager: AppWidgetManager, appWidgetId: Int, prefersWide: Boolean) {
    val views = render(context, manager.getAppWidgetOptions(appWidgetId), prefersWide)
    manager.updateAppWidget(appWidgetId, views)
  }

  private fun render(context: Context, options: Bundle?, prefersWide: Boolean): RemoteViews {
    val snapshot = FutureUpWidgetStore.read(context)
    val res = localizedResources(context, snapshot?.locale)
    val model = snapshot?.toModel(res.getString(R.string.futureup_widget_today_goal), System.currentTimeMillis())
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      // Android 12+: the launcher picks the layout for the current size, also while resizing.
      return RemoteViews(
        mapOf(
          SizeF(MIN_SIZE_DP, MIN_SIZE_DP) to bind(context, res, model, wide = false),
          SizeF(WIDE_MIN_WIDTH_DP, MIN_SIZE_DP) to bind(context, res, model, wide = true)
        )
      )
    }
    val minWidth = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) ?: 0
    val wide = if (minWidth > 0) minWidth >= WIDE_MIN_WIDTH_DP else prefersWide
    return bind(context, res, model, wide)
  }

  private fun bind(context: Context, res: Resources, model: WidgetModel?, wide: Boolean): RemoteViews {
    val layout = if (wide) R.layout.futureup_widget_medium else R.layout.futureup_widget_small
    val views = RemoteViews(context.packageName, layout)
    clickIntent(context, model?.url)?.let { views.setOnClickPendingIntent(android.R.id.background, it) }

    if (model == null) {
      views.setViewVisibility(R.id.futureup_widget_content, View.GONE)
      views.setViewVisibility(R.id.futureup_widget_empty, View.VISIBLE)
      views.setTextViewText(R.id.futureup_widget_empty_text, res.getString(R.string.futureup_widget_open_to_start))
      if (wide) views.setTextViewText(R.id.futureup_widget_empty_cta, res.getString(R.string.futureup_widget_open))
      views.setContentDescription(android.R.id.background, res.getString(R.string.futureup_widget_open_to_start))
      return views
    }

    views.setViewVisibility(R.id.futureup_widget_empty, View.GONE)
    views.setViewVisibility(R.id.futureup_widget_content, View.VISIBLE)
    val ringDp = if (wide) 100f else 54f
    val strokeDp = if (wide) 9f else 6f
    views.setImageViewBitmap(R.id.futureup_widget_ring, ringBitmap(context, ringDp, strokeDp, model.ratio, model.met))
    views.setImageViewResource(
      R.id.futureup_widget_flame,
      if (model.streak > 0) R.drawable.futureup_widget_flame else R.drawable.futureup_widget_flame_off
    )
    views.setTextViewText(R.id.futureup_widget_streak, model.streak.toString())
    views.setTextViewText(R.id.futureup_widget_streak_caption, res.getString(R.string.futureup_widget_streak))
    views.setTextViewText(R.id.futureup_widget_goal, model.goalLabel)
    views.setTextColor(R.id.futureup_widget_goal, if (model.met) COLOR_SUCCESS else if (wide) COLOR_TEXT else COLOR_MUTED)
    views.setTextViewText(R.id.futureup_widget_next_caption, res.getString(R.string.futureup_widget_next_lesson_caps))
    val lesson = model.lessonTitle ?: res.getString(R.string.futureup_widget_continue_learning)
    views.setTextViewText(R.id.futureup_widget_lesson, lesson)
    if (wide) {
      views.setTextViewText(R.id.futureup_widget_goal_caption, res.getString(R.string.futureup_widget_daily_goal_caps))
      views.setTextViewText(R.id.futureup_widget_cta, res.getString(R.string.futureup_widget_continue))
    }
    views.setContentDescription(
      android.R.id.background,
      "${model.streak} ${res.getString(R.string.futureup_widget_streak)}. ${model.goalLabel}. " +
        "${res.getString(R.string.futureup_widget_next_lesson)}: $lesson"
    )
    return views
  }

  /** Opens the deep link inside this app, or the app itself when there is no (usable) link. */
  private fun clickIntent(context: Context, url: String?): PendingIntent? {
    val pm = context.packageManager
    val view = url
      ?.let { Uri.parse(it) }
      ?.takeIf { !it.scheme.isNullOrEmpty() }
      ?.let { Intent(Intent.ACTION_VIEW, it).setPackage(context.packageName) }
      ?.takeIf { it.resolveActivity(pm) != null }
    val intent = view ?: pm.getLaunchIntentForPackage(context.packageName) ?: return null
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return PendingIntent.getActivity(
      context,
      0,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  /** Goal ring with round caps (RemoteViews cannot draw arcs themselves). */
  private fun ringBitmap(context: Context, sizeDp: Float, strokeDp: Float, ratio: Double, met: Boolean): Bitmap {
    val density = context.resources.displayMetrics.density
    val size = (sizeDp * density).roundToInt().coerceAtLeast(1)
    val stroke = strokeDp * density
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val inset = stroke / 2f
    val rect = RectF(inset, inset, size - inset, size - inset)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = stroke
      strokeCap = Paint.Cap.ROUND
      color = COLOR_TRACK
    }
    canvas.drawArc(rect, 0f, 360f, false, paint)
    if (ratio > 0.0) {
      paint.color = if (met) COLOR_SUCCESS else COLOR_RING
      val sweep = (360.0 * ratio.coerceIn(0.03, 1.0)).toFloat()
      canvas.drawArc(rect, -90f, sweep, false, paint)
    }
    return bitmap
  }

  /** The app's language when the snapshot has one (az / ru / en), otherwise the phone's. */
  private fun localizedResources(context: Context, language: String?): Resources {
    val tag = language?.takeIf { it in SUPPORTED_LANGUAGES } ?: return context.resources
    val config = Configuration(context.resources.configuration)
    config.setLocale(Locale.forLanguageTag(tag))
    return context.createConfigurationContext(config).resources
  }

  private val SUPPORTED_LANGUAGES = setOf("az", "ru", "en")
}
