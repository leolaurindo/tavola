package dev.tavola.android

import android.content.Context
import org.json.JSONArray

object ServerPrefs {
    private const val PREFS_NAME = "tavola_prefs"
    private const val KEY_ACTIVE_URL = "active_url"
    private const val KEY_SAVED_URLS = "saved_urls"
    private const val KEY_HANDLE = "my_handle"
    private const val KEY_BG_ALERTS = "bg_alerts"

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun normalizeUrl(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        if (trimmed.isEmpty()) return ""
        return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
            trimmed
        } else {
            "https://$trimmed"
        }
    }

    fun getActiveUrl(ctx: Context): String? =
        prefs(ctx).getString(KEY_ACTIVE_URL, null)?.takeIf { it.isNotBlank() }

    fun setActiveUrl(ctx: Context, url: String) {
        val clean = normalizeUrl(url)
        val list = getSavedUrls(ctx).toMutableList()
        list.remove(clean)
        list.add(0, clean)
        val arr = JSONArray()
        list.take(10).forEach { arr.put(it) }
        prefs(ctx).edit()
            .putString(KEY_ACTIVE_URL, clean)
            .putString(KEY_SAVED_URLS, arr.toString())
            .apply()
    }

    fun getSavedUrls(ctx: Context): List<String> {
        val raw = prefs(ctx).getString(KEY_SAVED_URLS, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).mapNotNull { i -> arr.optString(i).takeIf { it.isNotBlank() } }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun removeSavedUrl(ctx: Context, url: String) {
        val list = getSavedUrls(ctx).filterNot { it == url }
        val arr = JSONArray()
        list.forEach { arr.put(it) }
        val editor = prefs(ctx).edit().putString(KEY_SAVED_URLS, arr.toString())
        if (getActiveUrl(ctx) == url) {
            editor.remove(KEY_ACTIVE_URL)
        }
        editor.apply()
    }

    fun getHandle(ctx: Context): String =
        prefs(ctx).getString(KEY_HANDLE, "")?.trim()?.lowercase()?.removePrefix("@") ?: ""

    fun setHandle(ctx: Context, handle: String) {
        val clean = handle.trim().lowercase().removePrefix("@")
        prefs(ctx).edit().putString(KEY_HANDLE, clean).apply()
    }

    fun isBgAlertsEnabled(ctx: Context): Boolean =
        prefs(ctx).getBoolean(KEY_BG_ALERTS, false)

    fun setBgAlertsEnabled(ctx: Context, enabled: Boolean) {
        prefs(ctx).edit().putBoolean(KEY_BG_ALERTS, enabled).apply()
    }
}
