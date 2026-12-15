# Keep JavaScript bridge methods exposed to the Távola WebView
-keepclassmembers class dev.tavola.android.MainActivity$TavolaBridge {
    @android.webkit.JavascriptInterface <methods>;
}
