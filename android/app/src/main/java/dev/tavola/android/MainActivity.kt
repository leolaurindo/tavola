package dev.tavola.android

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.net.URL

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var errorOverlay: LinearLayout
    private lateinit var offlineDetail: TextView
    private var currentServerUrl: String? = null
    private var currentHost: String? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val savedUrl = ServerPrefs.getActiveUrl(this)
        if (savedUrl.isNullOrBlank()) {
            openConnectScreen(finishSelf = true)
            return
        }

        setContentView(R.layout.activity_main)

        val root = findViewById<FrameLayout>(R.id.mainRoot)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        webView = findViewById(R.id.webView)
        errorOverlay = findViewById(R.id.errorOverlay)
        offlineDetail = findViewById(R.id.offlineDetail)

        findViewById<Button>(R.id.retryButton).setOnClickListener {
            currentServerUrl?.let { loadServer(it) }
        }
        findViewById<Button>(R.id.switchServerButton).setOnClickListener {
            openConnectScreen(finishSelf = false)
        }

        webView.setBackgroundColor(Color.parseColor("#0F1117"))
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            mediaPlaybackRequiresUserGesture = false
        }

        webView.addJavascriptInterface(TavolaBridge(), "TavolaAndroid")
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val targetUri = request.url ?: return false
                val targetHost = targetUri.host
                if (targetHost != null && targetHost == currentHost) {
                    return false
                }
                // Open external links in the user's default browser
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, targetUri))
                    true
                } catch (_: Exception) {
                    false
                }
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                // Sync the Web UI's stored handle into native prefs for accurate background @mention alerts
                view.evaluateJavascript("localStorage.getItem('tavola:handle')") { raw ->
                    val cleaned = raw?.trim()?.trim('"') ?: ""
                    if (cleaned.isNotEmpty() && cleaned != "null") {
                        ServerPrefs.setHandle(this@MainActivity, cleaned)
                    }
                }
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError,
            ) {
                if (request.isForMainFrame) {
                    showOffline("Unable to reach ${currentServerUrl ?: "server"} (${error.description}).")
                }
            }
        }

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (::webView.isInitialized && webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        moveTaskToBack(true)
                    }
                }
            },
        )

        loadServer(savedUrl)
        TavolaAlertService.sync(this)
    }

    override fun onResume() {
        super.onResume()
        TavolaAlertService.appInForeground = true
        val activeUrl = ServerPrefs.getActiveUrl(this)
        if (!activeUrl.isNullOrBlank() && activeUrl != currentServerUrl && ::webView.isInitialized) {
            loadServer(activeUrl)
        }
    }

    override fun onPause() {
        super.onPause()
        TavolaAlertService.appInForeground = false
    }

    private fun loadServer(url: String) {
        currentServerUrl = url
        currentHost = try {
            URL(url).host
        } catch (_: Exception) {
            null
        }
        errorOverlay.visibility = View.GONE
        webView.loadUrl(url)
    }

    private fun showOffline(detail: String) {
        offlineDetail.text = detail
        errorOverlay.visibility = View.VISIBLE
    }

    private fun openConnectScreen(finishSelf: Boolean) {
        startActivity(Intent(this, ConnectActivity::class.java))
        if (finishSelf) finish()
    }

    inner class TavolaBridge {
        @JavascriptInterface
        fun openServerSettings() {
            runOnUiThread {
                openConnectScreen(finishSelf = false)
            }
        }

        @JavascriptInterface
        fun setHandle(handle: String) {
            if (handle.isNotBlank()) {
                ServerPrefs.setHandle(this@MainActivity, handle)
            }
        }
    }
}
