package dev.tavola.android

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.widget.SwitchCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class ConnectActivity : AppCompatActivity() {

    private lateinit var urlInput: EditText
    private lateinit var handleInput: EditText
    private lateinit var bgAlertsSwitch: SwitchCompat
    private lateinit var errorText: TextView
    private lateinit var connectButton: Button
    private lateinit var savedHeader: TextView
    private lateinit var savedServersList: LinearLayout

    private val requestNotifPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (!granted) {
                bgAlertsSwitch.isChecked = false
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_connect)

        val scroll = findViewById<ScrollView>(R.id.connectScroll)
        ViewCompat.setOnApplyWindowInsetsListener(scroll) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        urlInput = findViewById(R.id.urlInput)
        handleInput = findViewById(R.id.handleInput)
        bgAlertsSwitch = findViewById(R.id.bgAlertsSwitch)
        errorText = findViewById(R.id.errorText)
        connectButton = findViewById(R.id.connectButton)
        savedHeader = findViewById(R.id.savedHeader)
        savedServersList = findViewById(R.id.savedServersList)

        ServerPrefs.getActiveUrl(this)?.let { urlInput.setText(it) }
        ServerPrefs.getHandle(this).takeIf { it.isNotEmpty() }?.let { handleInput.setText(it) }
        bgAlertsSwitch.isChecked = ServerPrefs.isBgAlertsEnabled(this)

        bgAlertsSwitch.setOnCheckedChangeListener { _, checked ->
            if (checked && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val perm = ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                if (perm != PackageManager.PERMISSION_GRANTED) {
                    requestNotifPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
            }
        }

        connectButton.setOnClickListener { testAndConnect() }
        renderSavedServers()
    }

    private fun testAndConnect() {
        val normalized = ServerPrefs.normalizeUrl(urlInput.text.toString())
        if (normalized.isEmpty()) {
            showError("Enter a valid Távola server URL.")
            return
        }

        errorText.visibility = View.GONE
        connectButton.isEnabled = false
        connectButton.text = getString(R.string.connecting_btn)

        Thread {
            val result = probeServer(normalized)
            runOnUiThread {
                connectButton.isEnabled = true
                connectButton.text = getString(R.string.connect_btn)
                if (result.ok) {
                    ServerPrefs.setActiveUrl(this, normalized)
                    val chosenHandle = handleInput.text.toString().trim().ifEmpty { result.defaultHandle ?: "" }
                    if (chosenHandle.isNotEmpty()) {
                        ServerPrefs.setHandle(this, chosenHandle)
                    }
                    ServerPrefs.setBgAlertsEnabled(this, bgAlertsSwitch.isChecked)
                    TavolaAlertService.sync(this)

                    val intent = Intent(this, MainActivity::class.java).apply {
                        flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
                    }
                    startActivity(intent)
                    finish()
                } else {
                    showError(result.error ?: "Could not reach Távola at $normalized")
                }
            }
        }.start()
    }

    private data class ProbeResult(val ok: Boolean, val defaultHandle: String? = null, val error: String? = null)

    private fun probeServer(baseUrl: String): ProbeResult {
        return try {
            val healthConn = (URL("$baseUrl/api/health").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 5_000
                readTimeout = 5_000
            }
            val code = healthConn.responseCode
            val body = try {
                healthConn.inputStream.bufferedReader().use { it.readText() }
            } catch (_: Exception) {
                ""
            }
            healthConn.disconnect()

            if (code != 200 || !body.contains("\"ok\":true")) {
                return ProbeResult(false, error = "Server responded with HTTP $code (not a Távola daemon).")
            }

            // Best-effort /api/info lookup for defaultHandle
            val detectedHandle = try {
                val infoConn = (URL("$baseUrl/api/info").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 3_000
                    readTimeout = 3_000
                }
                val raw = infoConn.inputStream.bufferedReader().use { it.readText() }
                infoConn.disconnect()
                JSONObject(raw).optJSONObject("data")?.optString("defaultHandle")?.takeIf { it.isNotBlank() }
            } catch (_: Exception) {
                null
            }

            ProbeResult(true, defaultHandle = detectedHandle)
        } catch (e: Exception) {
            ProbeResult(false, error = "${e.javaClass.simpleName}: ${e.message ?: "connection failed"}")
        }
    }

    private fun renderSavedServers() {
        val saved = ServerPrefs.getSavedUrls(this)
        savedServersList.removeAllViews()
        if (saved.isEmpty()) {
            savedHeader.visibility = View.GONE
            return
        }
        savedHeader.visibility = View.VISIBLE
        val dp = resources.displayMetrics.density

        for (url in saved) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = ContextCompat.getDrawable(context, R.drawable.bg_card)
                setPadding((14 * dp).toInt(), (10 * dp).toInt(), (10 * dp).toInt(), (10 * dp).toInt())
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply { bottomMargin = (8 * dp).toInt() }
            }

            val label = TextView(this).apply {
                text = url
                setTextColor(ContextCompat.getColor(context, R.color.text))
                textSize = 13.5f
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                setOnClickListener {
                    urlInput.setText(url)
                    testAndConnect()
                }
            }

            val removeBtn = TextView(this).apply {
                text = "✕"
                setTextColor(ContextCompat.getColor(context, R.color.text_muted))
                textSize = 15f
                setPadding((10 * dp).toInt(), (4 * dp).toInt(), (6 * dp).toInt(), (4 * dp).toInt())
                setOnClickListener {
                    ServerPrefs.removeSavedUrl(this@ConnectActivity, url)
                    renderSavedServers()
                }
            }

            row.addView(label)
            row.addView(removeBtn)
            savedServersList.addView(row)
        }
    }

    private fun showError(msg: String) {
        errorText.text = msg
        errorText.visibility = View.VISIBLE
    }
}
