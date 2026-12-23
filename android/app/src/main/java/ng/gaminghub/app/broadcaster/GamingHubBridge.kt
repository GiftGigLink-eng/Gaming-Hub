package ng.gaminghub.app.broadcaster

import android.app.Activity
import android.content.Intent
import android.webkit.JavascriptInterface
import ng.gaminghub.app.MainActivity
import org.json.JSONObject

/**
 * JavaScript Interface injected into the Android WebView as window.GamingHubAndroidBridge.
 * Allows the React frontend to:
 * 1. Control the LiveKit screen broadcaster (ScreenCaptureService)
 * 
 * Keeps external game launching independent from optional screen broadcasting.
 */
class GamingHubBridge(private val activity: Activity) {

    companion object {
        const val REQUEST_MEDIA_PROJECTION = 1001
        const val REQUEST_RECORD_AUDIO = 1003

        @Volatile
        var isBroadcasting: Boolean = false

        @Volatile
        var pendingBroadcastOptions: JSONObject? = null

        private val broadcastStartLock = Any()
        private var broadcastStartPending = false

        fun beginBroadcastStart(): Boolean = synchronized(broadcastStartLock) {
            if (isBroadcasting || broadcastStartPending) {
                false
            } else {
                broadcastStartPending = true
                true
            }
        }

        fun finishBroadcastStart() {
            synchronized(broadcastStartLock) {
                broadcastStartPending = false
            }
        }
    }

    @JavascriptInterface
    fun isSupported(): Boolean {
        return true
    }

    // =========================================================================
    // LIVE BROADCASTER CONTROLS (LiveKit WebRTC Stream)
    // =========================================================================

    @JavascriptInterface
    fun startBroadcast(optionsJson: String): String {
        val result = JSONObject()
        try {
            val options = JSONObject(optionsJson)
            if (!beginBroadcastStart()) {
                result.put("success", false)
                result.put("error", "A broadcast is already starting or active.")
                return result.toString()
            }
            pendingBroadcastOptions = options

            // Runtime RECORD_AUDIO permission must be granted before LiveKit can publish
            // the captured device/game playback track. MainActivity then requests MediaProjection.
            activity.runOnUiThread {
                (activity as? MainActivity)?.requestBroadcastStart()
            }

            result.put("success", true)
            result.put("message", "Requested broadcast permissions")
        } catch (e: Exception) {
            finishBroadcastStart()
            pendingBroadcastOptions = null
            result.put("success", false)
            result.put("error", e.message ?: "Failed to initiate screen broadcast")
        }
        return result.toString()
    }

    @JavascriptInterface
    fun stopBroadcast(): String {
        val result = JSONObject()
        try {
            val stopIntent = Intent(activity, ScreenCaptureService::class.java).apply {
                action = ScreenCaptureService.ACTION_STOP
            }
            activity.startService(stopIntent)
            isBroadcasting = false
            pendingBroadcastOptions = null
            finishBroadcastStart()
            result.put("success", true)
            result.put("message", "Broadcast stopped")
        } catch (e: Exception) {
            result.put("success", false)
            result.put("error", e.message ?: "Failed to stop broadcast")
        }
        return result.toString()
    }

    @JavascriptInterface
    fun getBroadcastStatus(): String {
        val status = JSONObject()
        status.put("isBroadcasting", isBroadcasting)
        status.put("quality", pendingBroadcastOptions?.optString("quality", "auto") ?: "auto")
        return status.toString()
    }

}
