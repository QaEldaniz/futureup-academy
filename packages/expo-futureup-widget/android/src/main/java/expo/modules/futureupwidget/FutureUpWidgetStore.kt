package expo.modules.futureupwidget

import android.content.Context
import org.json.JSONException
import org.json.JSONObject
import java.text.ParseException
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

/** Snapshot JSON written by the app (see src/index.ts). */
internal data class WidgetSnapshot(
  val streak: Int,
  val goalRatio: Double,
  val goalMet: Boolean,
  val goalLabel: String,
  val nextLessonTitle: String?,
  val nextLessonUrl: String?,
  /** Epoch millis of `updatedAt`, null when missing or malformed. */
  val updatedAt: Long?,
  val locale: String?
) {
  companion object {
    fun parse(json: String): WidgetSnapshot? = try {
      val o = JSONObject(json)
      val ratio = o.optDouble("goalRatio", 0.0)
      WidgetSnapshot(
        streak = o.optInt("streak", 0).coerceAtLeast(0),
        goalRatio = if (ratio.isNaN()) 0.0 else ratio.coerceIn(0.0, 1.0),
        goalMet = o.optBoolean("goalMet", false),
        goalLabel = o.text("goalLabel") ?: "",
        nextLessonTitle = o.text("nextLessonTitle"),
        nextLessonUrl = o.text("nextLessonUrl"),
        updatedAt = parseIsoTime(o.text("updatedAt")),
        locale = o.text("locale")?.lowercase(Locale.ROOT)
      )
    } catch (e: JSONException) {
      null
    }

    /** optString() turns JSON null into "null": read strings explicitly. */
    private fun JSONObject.text(key: String): String? =
      if (isNull(key)) null else (opt(key) as? String)?.trim()?.takeIf { it.isNotEmpty() }

    /** `Date.prototype.toISOString()` output, e.g. 2026-11-30T09:15:00.000Z. */
    private fun parseIsoTime(value: String?): Long? {
      if (value == null) return null
      for (pattern in arrayOf("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", "yyyy-MM-dd'T'HH:mm:ss'Z'")) {
        try {
          val format = SimpleDateFormat(pattern, Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
            isLenient = false
          }
          return format.parse(value)?.time
        } catch (e: ParseException) {
          // try the next pattern
        }
      }
      return null
    }
  }
}

/** What the widget draws. */
internal data class WidgetModel(
  val streak: Int,
  val ratio: Double,
  val met: Boolean,
  val goalLabel: String,
  val lessonTitle: String?,
  val url: String?
)

/**
 * Today's view of the snapshot: data from an earlier day means today's goal starts from zero (a
 * label with progress would be wrong now, a zero-progress one is still right).
 */
internal fun WidgetSnapshot.toModel(todayGoal: String, now: Long): WidgetModel {
  var ratio = if (goalMet) 1.0 else goalRatio
  var met = goalMet
  var label = goalLabel
  if (updatedAt != null && !sameLocalDay(updatedAt, now)) {
    if (ratio > 0.0 || met) label = todayGoal
    ratio = 0.0
    met = false
  }
  return WidgetModel(
    streak = streak,
    ratio = ratio,
    met = met,
    goalLabel = label.ifEmpty { todayGoal },
    lessonTitle = nextLessonTitle,
    url = nextLessonUrl
  )
}

private fun sameLocalDay(a: Long, b: Long): Boolean {
  val ca = Calendar.getInstance().apply { timeInMillis = a }
  val cb = Calendar.getInstance().apply { timeInMillis = b }
  return ca.get(Calendar.YEAR) == cb.get(Calendar.YEAR) && ca.get(Calendar.DAY_OF_YEAR) == cb.get(Calendar.DAY_OF_YEAR)
}

internal object FutureUpWidgetStore {
  private const val PREFS = "futureup_widget"
  private const val KEY = "widget.snapshot"

  fun write(context: Context, json: String) {
    prefs(context).edit().putString(KEY, json).apply()
  }

  fun clear(context: Context) {
    prefs(context).edit().remove(KEY).apply()
  }

  fun read(context: Context): WidgetSnapshot? =
    prefs(context).getString(KEY, null)?.let { WidgetSnapshot.parse(it) }

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}
