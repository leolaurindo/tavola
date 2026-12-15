package dev.tavola.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

class TavolaAlertService : Service() {

    companion object {
        const val CHANNEL_SERVICE = "tavola_service"
        const val CHANNEL_ALERTS = "tavola_alerts"
        private const val ACTION_STOP = "dev.tavola.android.ACTION_STOP_ALERTS"
        private const val SERVICE_NOTIF_ID = 1001

        @Volatile
        var appInForeground: Boolean = false

        fun sync(ctx: Context) {
            val url = ServerPrefs.getActiveUrl(ctx)
            if (ServerPrefs.isBgAlertsEnabled(ctx) && !url.isNullOrBlank()) {
                val intent = Intent(ctx, TavolaAlertService::class.java)
                ContextCompat.startForegroundService(ctx, intent)
            } else {
                ctx.stopService(Intent(ctx, TavolaAlertService::class.java))
            }
        }
    }

    private val running = AtomicBoolean(false)
    private var worker: Thread? = null
    @Volatile
    private var activeConnection: HttpURLConnection? = null
    private val actorPresence = ConcurrentHashMap<String, String>()
    private var notifCounter = 2000

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannels()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            ServerPrefs.setBgAlertsEnabled(this, false)
            stopSelf()
            return START_NOT_STICKY
        }

        val serverUrl = ServerPrefs.getActiveUrl(this)
        if (serverUrl.isNullOrBlank() || !ServerPrefs.isBgAlertsEnabled(this)) {
            stopSelf()
            return START_NOT_STICKY
        }

        val notification = buildServiceNotification(serverUrl, connected = false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                SERVICE_NOTIF_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
            )
        } else {
            startForeground(SERVICE_NOTIF_ID, notification)
        }

        if (running.compareAndSet(false, true)) {
            worker = Thread { runLoop() }.apply {
                name = "tavola-sse-alerts"
                isDaemon = true
                start()
            }
        } else {
            // Reconnect immediately if server URL changed
            activeConnection?.disconnect()
        }

        return START_STICKY
    }

    override fun onDestroy() {
        running.set(false)
        activeConnection?.disconnect()
        worker?.interrupt()
        super.onDestroy()
    }

    private fun runLoop() {
        var backoffMs = 2_000L
        while (running.get()) {
            val baseUrl = ServerPrefs.getActiveUrl(this)
            if (baseUrl.isNullOrBlank() || !ServerPrefs.isBgAlertsEnabled(this)) {
                stopSelf()
                return
            }

            try {
                val conn = (URL("$baseUrl/api/events").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    setRequestProperty("Accept", "text/event-stream")
                    connectTimeout = 8_000
                    readTimeout = 0
                }
                activeConnection = conn

                if (conn.responseCode == 200) {
                    backoffMs = 2_000L
                    updateServiceNotification(baseUrl, connected = true)
                    BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { reader ->
                        var eventType = ""
                        val dataBuf = StringBuilder()
                        while (running.get()) {
                            val line = reader.readLine() ?: break
                            if (line.isEmpty()) {
                                if (dataBuf.isNotEmpty()) {
                                    handleEvent(eventType, dataBuf.toString())
                                }
                                eventType = ""
                                dataBuf.setLength(0)
                            } else if (line.startsWith("event:")) {
                                eventType = line.removePrefix("event:").trim()
                            } else if (line.startsWith("data:")) {
                                if (dataBuf.isNotEmpty()) dataBuf.append('\n')
                                dataBuf.append(line.removePrefix("data:").trimStart())
                            }
                        }
                    }
                }
                conn.disconnect()
            } catch (_: Exception) {
                // Transient network or Tailscale sleep; retry with backoff.
            } finally {
                activeConnection = null
            }

            if (!running.get()) break
            updateServiceNotification(baseUrl, connected = false)
            try {
                Thread.sleep(backoffMs)
            } catch (_: InterruptedException) {
                if (!running.get()) break
            }
            backoffMs = (backoffMs * 2).coerceAtMost(15_000L)
        }
    }

    private fun handleEvent(eventType: String, rawJson: String) {
        if (eventType == "ready") return
        val json = try {
            JSONObject(rawJson)
        } catch (_: Exception) {
            return
        }

        val type = json.optString("type", eventType)
        when (type) {
            "actor.updated" -> {
                val actor = json.optJSONObject("actor") ?: return
                val id = actor.optString("id")
                val handle = actor.optString("handle", id)
                val presence = actor.optString("presence")
                val prev = actorPresence.put(id, presence)
                if (presence == "dropped" && prev != "dropped" && !appInForeground) {
                    postAlert(
                        title = "@$handle watch dropped",
                        body = "$id stopped listening unexpectedly.",
                    )
                }
            }

            "message.posted" -> {
                if (appInForeground) return
                val msg = json.optJSONObject("message") ?: return
                val me = ServerPrefs.getHandle(this)
                val authorActorId = msg.optString("authorActorId").lowercase()
                val authorHandle = msg.optString("authorHandle")
                if (me.isNotEmpty() && authorActorId == me) return

                val channelId = msg.optString("channelId", "general")
                val loopSuppressed = msg.optBoolean("loopSuppressed", false)
                val mentions = msg.optJSONArray("mentions")
                var mentionedMe = false
                if (mentions != null) {
                    for (i in 0 until mentions.length()) {
                        val m = mentions.optString(i).lowercase()
                        if (m == "all" || m == "everyone" || (me.isNotEmpty() && m == me)) {
                            mentionedMe = true
                            break
                        }
                    }
                }

                if (loopSuppressed || mentionedMe) {
                    val bodyPreview = msg.optString("body")
                        .replace(Regex("\\s+"), " ")
                        .trim()
                        .let { if (it.length > 120) "${it.take(120)}…" else it }
                    val title = if (loopSuppressed) {
                        "Anti-loop paused in #$channelId"
                    } else {
                        "@$authorHandle in #$channelId"
                    }
                    postAlert(title = title, body = bodyPreview)
                }
            }
        }
    }

    private fun postAlert(title: String, body: String) {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notif = NotificationCompat.Builder(this, CHANNEL_ALERTS)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build()

        val nm = getSystemService(NotificationManager::class.java)
        nm?.notify(++notifCounter, notif)
    }

    private fun buildServiceNotification(serverUrl: String, connected: Boolean): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPi = PendingIntent.getActivity(
            this,
            1,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val stopIntent = Intent(this, TavolaAlertService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPi = PendingIntent.getService(
            this,
            2,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val host = try {
            URL(serverUrl).host
        } catch (_: Exception) {
            serverUrl
        }
        val status = if (connected) "Connected to $host" else "Reconnecting to $host…"
        return NotificationCompat.Builder(this, CHANNEL_SERVICE)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("Távola")
            .setContentText(status)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openPi)
            .addAction(0, "Stop", stopPi)
            .build()
    }

    private fun updateServiceNotification(serverUrl: String, connected: Boolean) {
        val nm = getSystemService(NotificationManager::class.java)
        nm?.notify(SERVICE_NOTIF_ID, buildServiceNotification(serverUrl, connected))
    }

    private fun ensureChannels() {
        val nm = getSystemService(NotificationManager::class.java) ?: return
        val serviceChannel = NotificationChannel(
            CHANNEL_SERVICE,
            getString(R.string.notif_channel_service),
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            setShowBadge(false)
        }
        val alertsChannel = NotificationChannel(
            CHANNEL_ALERTS,
            getString(R.string.notif_channel_alerts),
            NotificationManager.IMPORTANCE_HIGH,
        )
        nm.createNotificationChannel(serviceChannel)
        nm.createNotificationChannel(alertsChannel)
    }
}
