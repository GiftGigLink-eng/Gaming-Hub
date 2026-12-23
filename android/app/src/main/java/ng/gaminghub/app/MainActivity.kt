package ng.gaminghub.app

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.app.ActivityCompat
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.lifecycle.lifecycleScope
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.launch
import ng.gaminghub.app.broadcaster.GamingHubBridge
import ng.gaminghub.app.broadcaster.ScreenCaptureService
import org.json.JSONObject
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicBoolean

/**
 * MainActivity: Android container activity hosting the Gaming Hub web app in a hardened WebView.
 * Implements native Android Google Sign-In via Jetpack Credential Manager and handles MediaProjection.
 */
class MainActivity : AppCompatActivity() {

    companion object {
        private const val TAG = "MainActivity"
        // Web OAuth Client ID from Firebase configuration
        const val WEB_CLIENT_ID = "412030257080-rcsplujisfo70vif40gibte227eug7mk.apps.googleusercontent.com"
    }

    private lateinit var webView: WebView
    private val isSignInInProgress = AtomicBoolean(false)

    private fun isTrustedWebOrigin(target: Uri): Boolean {
        val configured = BuildConfig.WEB_APP_URL.trim()
        val trusted = runCatching { Uri.parse(configured) }.getOrNull()
        return target.scheme.equals("https", ignoreCase = true) &&
            trusted?.scheme.equals("https", ignoreCase = true) &&
            target.host.equals(trusted?.host, ignoreCase = true) &&
            target.port == (trusted?.port ?: -1)
    }

    private fun openExternalHttps(target: Uri) {
        runCatching {
            startActivity(Intent(Intent.ACTION_VIEW, target))
        }.onFailure { error ->
            Log.w(TAG, "Unable to open external HTTPS link", error)
        }
    }

    /**
     * Request audio-capture permission before MediaProjection when the player opted in.
     * If permission is denied, continue with video-only broadcast rather than failing the stream.
     */
    fun requestBroadcastStart() {
        val options = GamingHubBridge.pendingBroadcastOptions
        if (options == null) {
            GamingHubBridge.finishBroadcastStart()
            dispatchNativeEvent(
                "gaminghub:native_broadcast_denied",
                JSONObject().put("error", "Broadcast options were unavailable.")
            )
            return
        }
        val wantsInternalAudio = options.optBoolean("captureInternalAudio", true)
        if (wantsInternalAudio &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
        ) {
            ActivityCompat.requestPermissions(
                this,
                arrayOf(Manifest.permission.RECORD_AUDIO),
                GamingHubBridge.REQUEST_RECORD_AUDIO
            )
        } else {
            launchScreenCaptureConsent()
        }
    }

    private fun launchScreenCaptureConsent() {
        try {
            val projectionManager = getSystemService(android.content.Context.MEDIA_PROJECTION_SERVICE) as android.media.projection.MediaProjectionManager
            startActivityForResult(projectionManager.createScreenCaptureIntent(), GamingHubBridge.REQUEST_MEDIA_PROJECTION)
        } catch (e: Exception) {
            GamingHubBridge.pendingBroadcastOptions = null
            GamingHubBridge.finishBroadcastStart()
            GamingHubBridge.isBroadcasting = false
            dispatchNativeEvent(
                "gaminghub:native_broadcast_denied",
                JSONObject().put("error", e.message ?: "Unable to request screen-capture permission.")
            )
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != GamingHubBridge.REQUEST_RECORD_AUDIO) return

        if (GamingHubBridge.pendingBroadcastOptions == null) {
            GamingHubBridge.finishBroadcastStart()
            return
        }
        if (grantResults.firstOrNull() != PackageManager.PERMISSION_GRANTED) {
            GamingHubBridge.pendingBroadcastOptions?.put("captureInternalAudio", false)
            dispatchNativeEvent(
                "gaminghub:native_broadcast_audio_unavailable",
                JSONObject().put("reason", "RECORD_AUDIO permission was not granted; continuing with video only.")
            )
        }
        launchScreenCaptureConsent()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.cacheMode = WebSettings.LOAD_DEFAULT

            // Keep the bridge-enabled WebView isolated from local files and mixed content.
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.javaScriptCanOpenWindowsAutomatically = false
            settings.setSupportMultipleWindows(false)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                settings.safeBrowsingEnabled = true
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: android.webkit.WebResourceRequest
                ): Boolean {
                    val target = request.url
                    if (isTrustedWebOrigin(target)) return false

                    // Native JavaScript bridges must never follow the WebView to an
                    // untrusted origin. Open ordinary external HTTPS links outside
                    // the bridge-enabled WebView; block other schemes.
                    if (request.isForMainFrame && target.scheme.equals("https", ignoreCase = true)) {
                        openExternalHttps(target)
                    }
                    return true
                }

                // Android does not call shouldOverrideUrlLoading for POST navigations.
                // Re-check the committed top-level navigation here so a form POST cannot
                // move the bridge-enabled WebView onto an untrusted origin.
                override fun onPageStarted(
                    view: WebView?,
                    url: String?,
                    favicon: android.graphics.Bitmap?
                ) {
                    super.onPageStarted(view, url, favicon)
                    if (BuildConfig.WEB_APP_URL.isBlank()) return

                    val target = runCatching { Uri.parse(url ?: "") }.getOrNull()
                    if (target != null && isTrustedWebOrigin(target)) return

                    view?.stopLoading()
                    if (target?.scheme.equals("https", ignoreCase = true)) {
                        target?.let { openExternalHttps(it) }
                    }
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    val pageHost = url?.let { Uri.parse(it).host } ?: "unknown"
                    Log.d(TAG, "[WebView] onPageFinished host=$pageHost")
                }
            }
        }
        setContentView(webView)

        // Inject Native Bridges into WebView JavaScript context
        webView.addJavascriptInterface(AndroidBridge(this), "AndroidBridge")
        webView.addJavascriptInterface(GamingHubBridge(this), "GamingHubAndroidBridge")

        ScreenCaptureService.eventListener = { event, payload ->
            when (event) {
                "gaminghub:native_broadcast_started" -> {
                    GamingHubBridge.isBroadcasting = true
                    GamingHubBridge.finishBroadcastStart()
                }
                "gaminghub:native_broadcast_denied",
                "gaminghub:native_broadcast_stopped" -> {
                    GamingHubBridge.isBroadcasting = false
                    GamingHubBridge.pendingBroadcastOptions = null
                    GamingHubBridge.finishBroadcastStart()
                }
            }
            dispatchNativeEvent(event, payload)
        }

        // Load the Gaming Hub web app
        val webAppUrl = BuildConfig.WEB_APP_URL.trim()
        if (webAppUrl.isEmpty()) {
            webView.loadData(
                "<html><body style='font-family:sans-serif;background:#07090E;color:#fff;padding:24px'>" +
                    "<h2>Gaming Hub is not configured</h2>" +
                    "<p>Build the Android app with the GAMING_HUB_WEB_URL Gradle property set to the deployed HTTPS web-app URL.</p>" +
                    "</body></html>",
                "text/html",
                "UTF-8"
            )
        } else {
            val parsedUrl = android.net.Uri.parse(webAppUrl)
            require(parsedUrl.scheme == "https" && !parsedUrl.host.isNullOrBlank()) {
                "GAMING_HUB_WEB_URL must be a valid HTTPS URL."
            }
            webView.loadUrl(webAppUrl)
        }
    }

    /**
     * Dispatches native feature events to the trusted WebView.
     */
    fun dispatchNativeEvent(event: String, payload: JSONObject) {
        webView.post {
            val script = "(function() { window.dispatchEvent(new CustomEvent('$event', { detail: $payload })); })();"
            webView.evaluateJavascript(script, null)
        }
    }

    /**
     * Initiates Native Google Sign-In using Android Jetpack Credential Manager.
     * Prevents concurrent duplicate requests and dispatches results securely via JSON.
     */
    fun startNativeGoogleSignIn(requestId: String) {
        Log.i(TAG, "[AuthStage: 1_NATIVE_REQUEST_RECEIVED] requestId: $requestId")

        if (!isSignInInProgress.compareAndSet(false, true)) {
            Log.w(TAG, "[AuthStage: DUPLICATE_BLOCKED] Google sign-in request already in progress for requestId: $requestId")
            dispatchAuthEvent("error", requestId, "AUTH_IN_PROGRESS", "Google sign-in is already in progress.")
            return
        }

        lifecycleScope.launch {
            try {
                Log.i(TAG, "[AuthStage: 2_CREDENTIAL_MANAGER_INIT] Initializing CredentialManager with WEB_CLIENT_ID: $WEB_CLIENT_ID")
                val credentialManager = CredentialManager.create(this@MainActivity)

                // Generate secure random nonce for authentication verification
                val randomBytes = ByteArray(16)
                SecureRandom().nextBytes(randomBytes)
                val nonce = randomBytes.joinToString("") { "%02x".format(it) }

                val googleIdOption = GetGoogleIdOption.Builder()
                    .setFilterByAuthorizedAccounts(false)
                    .setServerClientId(WEB_CLIENT_ID)
                    .setNonce(nonce)
                    .setAutoSelectEnabled(false)
                    .build()

                val request = GetCredentialRequest.Builder()
                    .addCredentialOption(googleIdOption)
                    .build()

                Log.i(TAG, "[AuthStage: 3_LAUNCHING_BOTTOM_SHEET] Requesting user account selection from Google Play Services...")
                val result = credentialManager.getCredential(
                    context = this@MainActivity,
                    request = request
                )

                Log.i(TAG, "[AuthStage: 4_CREDENTIAL_RECEIVED] Received credential response of type: ${result.credential.javaClass.simpleName}")

                val credential = result.credential
                if (credential is CustomCredential &&
                    credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
                ) {
                    val googleIdTokenCredential = GoogleIdTokenCredential.createFrom(credential.data)
                    val idToken = googleIdTokenCredential.idToken

                    if (!idToken.isNullOrBlank()) {
                        Log.i(TAG, "[AuthStage: 5_ID_TOKEN_PARSED] Successfully obtained ID token (length: ${idToken.length}). Dispatching to Web layer.")
                        dispatchAuthSuccess(requestId, idToken)
                    } else {
                        Log.e(TAG, "[AuthStage: ERROR_EMPTY_TOKEN] ID token from GoogleIdTokenCredential is null or blank.")
                        dispatchAuthEvent("error", requestId, "EMPTY_ID_TOKEN", "Empty Google ID token received from Play Services.")
                    }
                } else {
                    Log.e(TAG, "[AuthStage: ERROR_UNSUPPORTED_CREDENTIAL] Received credential format: ${credential.type}")
                    dispatchAuthEvent("error", requestId, "UNSUPPORTED_CREDENTIAL", "Unsupported credential format received from Google Play Services.")
                }
            } catch (e: GetCredentialCancellationException) {
                Log.i(TAG, "[AuthStage: CANCELLED] Player dismissed Google account selection prompt: ${e.message}")
                dispatchAuthEvent("cancelled", requestId, "USER_CANCELLED", "Sign-in cancelled by player.")
            } catch (e: GetCredentialException) {
                val errorCode = e.javaClass.simpleName
                Log.e(TAG, "[AuthStage: CREDENTIAL_MANAGER_EXCEPTION] Code: $errorCode, Message: ${e.message}")
                dispatchAuthEvent("error", requestId, errorCode, e.message ?: "Authentication failed via Google Play Services.")
            } catch (e: Exception) {
                val errorCode = e.javaClass.simpleName
                Log.e(TAG, "[AuthStage: UNEXPECTED_EXCEPTION] Code: $errorCode, Message: ${e.message}")
                dispatchAuthEvent("error", requestId, errorCode, e.message ?: "An unexpected error occurred during sign-in.")
            } finally {
                isSignInInProgress.set(false)
            }
        }
    }

    /**
     * Dispatches successful ID token to WebView using a safe JSON string payload.
     * Tokens are neither logged nor string-interpolated directly into script bodies.
     */
    private fun dispatchAuthSuccess(requestId: String, idToken: String) {
        val payload = JSONObject().apply {
            put("type", "success")
            put("requestId", requestId)
            put("idToken", idToken)
        }

        webView.post {
            val script = "(function() { window.dispatchEvent(new CustomEvent('gaminghub:native_auth_response', { detail: $payload })); })();"
            webView.evaluateJavascript(script, null)
        }
    }

    /**
     * Dispatches cancellation or error events to WebView using safe JSON serialization.
     */
    private fun dispatchAuthEvent(type: String, requestId: String, errorCode: String, message: String) {
        val payload = JSONObject().apply {
            put("type", type)
            put("requestId", requestId)
            put("errorCode", errorCode)
            put("error", message)
        }

        webView.post {
            val script = "(function() { window.dispatchEvent(new CustomEvent('gaminghub:native_auth_response', { detail: $payload })); })();"
            webView.evaluateJavascript(script, null)
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)

        // 1. LiveKit WebRTC Screen Broadcast
        if (requestCode == GamingHubBridge.REQUEST_MEDIA_PROJECTION) {
            if (resultCode == Activity.RESULT_OK && data != null) {
                val options = GamingHubBridge.pendingBroadcastOptions
                if (options == null) {
                    GamingHubBridge.finishBroadcastStart()
                    GamingHubBridge.isBroadcasting = false
                    dispatchNativeEvent(
                        "gaminghub:native_broadcast_denied",
                        JSONObject().put("error", "Broadcast start was cancelled before screen capture was approved.")
                    )
                    return
                }
                val serviceIntent = Intent(this, ScreenCaptureService::class.java).apply {
                    action = ScreenCaptureService.ACTION_START
                    putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, resultCode)
                    putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, data)
                    putExtra(ScreenCaptureService.EXTRA_ROOM_ID, options.optString("roomId"))
                    putExtra(ScreenCaptureService.EXTRA_TOKEN, options.optString("token"))
                    putExtra(ScreenCaptureService.EXTRA_SERVER_URL, options.optString("serverUrl"))
                    putExtra(ScreenCaptureService.EXTRA_QUALITY, options.optString("quality", "auto"))
                    putExtra(ScreenCaptureService.EXTRA_CAPTURE_AUDIO, options.optBoolean("captureInternalAudio", true))
                    putExtra(ScreenCaptureService.EXTRA_GAME_TITLE, options.optString("gameTitle", "Mobile Game"))
                }
                try {
                    ContextCompat.startForegroundService(this, serviceIntent)
                } catch (e: Exception) {
                    GamingHubBridge.pendingBroadcastOptions = null
                    GamingHubBridge.finishBroadcastStart()
                    GamingHubBridge.isBroadcasting = false
                    dispatchNativeEvent(
                        "gaminghub:native_broadcast_denied",
                        JSONObject().put("error", e.message ?: "Unable to start the broadcast service.")
                    )
                }

            } else {
                GamingHubBridge.pendingBroadcastOptions = null
                GamingHubBridge.finishBroadcastStart()
                GamingHubBridge.isBroadcasting = false
                webView.post {
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('gaminghub:native_broadcast_denied', { detail: { error: 'MediaProjection permission was denied by user' } }));",
                        null
                    )
                }
            }
        }


    }

    override fun onDestroy() {
        ScreenCaptureService.eventListener = null
        if (isFinishing) {
            GamingHubBridge.pendingBroadcastOptions = null
            GamingHubBridge.finishBroadcastStart()
        }
        webView.destroy()
        super.onDestroy()
    }
}
