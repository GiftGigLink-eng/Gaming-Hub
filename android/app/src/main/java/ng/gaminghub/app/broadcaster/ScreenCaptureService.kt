package ng.gaminghub.app.broadcaster

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import io.livekit.android.LiveKit
import io.livekit.android.audio.ScreenAudioCapturer
import io.livekit.android.room.track.LocalAudioTrack
import io.livekit.android.room.track.LocalVideoTrack
import io.livekit.android.room.track.Track
import io.livekit.android.room.track.ScreenSharePresets
import io.livekit.android.room.track.VideoCaptureParameter
import io.livekit.android.room.track.VideoEncoding
import io.livekit.android.room.participant.VideoTrackPublishDefaults
import livekit.org.webrtc.audio.JavaAudioDeviceModule
import io.livekit.android.room.Room
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Android Foreground Service for capturing mobile game screen and internal audio
 * using MediaProjection, then publishing via LiveKit WebRTC SDK.
 */
class ScreenCaptureService : Service() {

    companion object {
        const val TAG = "ScreenCaptureService"
        const val CHANNEL_ID = "gaming_hub_screen_broadcast"
        const val NOTIFICATION_ID = 2001

        const val ACTION_START = "ng.gaminghub.app.ACTION_START"
        const val ACTION_STOP = "ng.gaminghub.app.ACTION_STOP"

        const val EXTRA_RESULT_CODE = "extra_result_code"
        const val EXTRA_RESULT_DATA = "extra_result_data"
        const val EXTRA_ROOM_ID = "extra_room_id"
        const val EXTRA_TOKEN = "extra_token"
        const val EXTRA_SERVER_URL = "extra_server_url"
        const val EXTRA_QUALITY = "extra_quality"
        const val EXTRA_CAPTURE_AUDIO = "extra_capture_audio"
        const val EXTRA_GAME_TITLE = "extra_game_title"

        @Volatile
        var eventListener: ((String, JSONObject) -> Unit)? = null
    }

    private val serviceScope = CoroutineScope(Dispatchers.Main + Job())
    private var liveKitRoom: Room? = null
    private var screenAudioCapturer: ScreenAudioCapturer? = null
    private var startJob: Job? = null
    private var stopJob: Job? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) return START_NOT_STICKY

        when (intent.action) {
            ACTION_START -> handleStart(intent)
            ACTION_STOP -> handleStop()
        }

        return START_NOT_STICKY
    }

    private fun handleStart(intent: Intent) {
        if (startJob?.isActive == true || liveKitRoom != null) {
            // Ignore duplicate start intents without disturbing the existing broadcast
            // or its pending permission sequence.
            Log.w(TAG, "Ignoring duplicate broadcast start request.")
            return
        }
        if (stopJob?.isActive == true) {
            // A new request cannot start until the previous asynchronous stop completes.
            reportBroadcastFailure("The previous broadcast is still stopping. Please try again.")
            return
        }
        val gameTitle = intent.getStringExtra(EXTRA_GAME_TITLE) ?: "Mobile Game"
        val captureAudio = intent.getBooleanExtra(EXTRA_CAPTURE_AUDIO, true)
        if (
            captureAudio &&
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
        ) {
            reportBroadcastFailure("Microphone permission is required for internal gameplay audio capture.")
            stopSelf()
            return
        }
        val notification = createNotification("Transmitting $gameTitle gameplay...")
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                var foregroundTypes = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                if (captureAudio && Build.VERSION.SDK_INT >= 34) {
                    foregroundTypes = foregroundTypes or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                }
                ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, foregroundTypes)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (e: Exception) {
            // Android may reject foreground promotion when service-start restrictions
            // or foreground-service permissions are not satisfied. Fail closed rather
            // than continuing without the required foreground notification.
            Log.e(TAG, "Unable to promote broadcast service to foreground.", e)
            GamingHubBridge.isBroadcasting = false
            GamingHubBridge.pendingBroadcastOptions = null
            GamingHubBridge.finishBroadcastStart()
            try {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } catch (cleanupError: Exception) {
                Log.w(TAG, "Unable to remove broadcast notification after startup failure.", cleanupError)
            }
            reportBroadcastFailure("Android could not start the foreground broadcast service. Please try again.")
            stopSelf()
            return
        }

        val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0)
        val resultData: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(EXTRA_RESULT_DATA)
        }
        val roomId = intent.getStringExtra(EXTRA_ROOM_ID)
        val token = intent.getStringExtra(EXTRA_TOKEN)
        val serverUrl = intent.getStringExtra(EXTRA_SERVER_URL)
        if (roomId.isNullOrBlank() || token.isNullOrBlank() || serverUrl.isNullOrBlank()) {
            reportBroadcastFailure("Missing required LiveKit room, token, or server URL.")
            stopSelf()
            return
        }
        val quality = intent.getStringExtra(EXTRA_QUALITY) ?: "auto"
        if (resultCode != Activity.RESULT_OK) {
            reportBroadcastFailure("Android screen-capture permission was not granted.")
            stopSelf()
            return
        }
        if (resultData == null) {
            Log.e(TAG, "Result data is missing. User permission required.")
            reportBroadcastFailure("Android screen-capture permission data was missing.")
            stopSelf()
            return
        }

        // Do not call MediaProjectionManager.getMediaProjection() here.
        // LiveKit's createScreencastTrack consumes this consent result and creates
        // the MediaProjection itself. Reusing the same resultData for a second
        // getMediaProjection() call is rejected on Android 14+.
        // Initialize LiveKit room & publishing
        startJob = serviceScope.launch {
            try {
                connectAndPublish(serverUrl, token, quality, captureAudio, resultData)
            } catch (e: CancellationException) {
                Log.i(TAG, "Broadcast startup cancelled.")
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Error connecting LiveKit room: ${e.message}", e)
                reportBroadcastFailure(e.message ?: "Unable to connect and publish to LiveKit.")
                stopSelf()
            } finally {
                startJob = null
            }
        }
    }

    private suspend fun connectAndPublish(
        serverUrl: String,
        token: String,
        quality: String,
        captureAudio: Boolean,
        permissionIntent: Intent
    ) {
        val room = LiveKit.create(applicationContext)
        liveKitRoom = room

        // Connect room over WebRTC
        room.connect(serverUrl, token)
        Log.i(TAG, "Connected to LiveKit room: ${room.name}")

        // Apply the selected capture resolution and publish bitrate before creating the screen track.
        val captureParams: VideoCaptureParameter
        val videoEncoding: VideoEncoding
        when (quality.lowercase()) {
            "360p" -> {
                captureParams = ScreenSharePresets.H360_FPS15.capture
                videoEncoding = VideoEncoding(700_000, 15)
            }
            "480p" -> {
                captureParams = VideoCaptureParameter(854, 480, 15)
                videoEncoding = VideoEncoding(1_500_000, 15)
            }
            "720p" -> {
                captureParams = VideoCaptureParameter(1280, 720, 30)
                videoEncoding = VideoEncoding(2_500_000, 30)
            }
            else -> {
                // "auto" uses a 720p/15fps ceiling and a lower bitrate for mobile data efficiency.
                captureParams = ScreenSharePresets.H720_FPS15.capture
                videoEncoding = VideoEncoding(1_800_000, 15)
            }
        }
        room.localParticipant.screenShareTrackCaptureDefaults =
            room.localParticipant.screenShareTrackCaptureDefaults.copy(captureParams = captureParams)
        room.localParticipant.screenShareTrackPublishDefaults =
            VideoTrackPublishDefaults(videoEncoding = videoEncoding, simulcast = false)

        // Publish screen video through LiveKit's native MediaProjection integration.
        room.localParticipant.setScreenShareEnabled(true, permissionIntent)
        Log.i(TAG, "Screen sharing published successfully via LiveKit LocalParticipant.")

        // LiveKit's ScreenAudioCapturer mixes device playback into a published audio track.
        // It requires RECORD_AUDIO permission and a microphone foreground-service type.
        if (captureAudio && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                throw SecurityException("Microphone permission was revoked before internal gameplay audio capture started.")
            }
            // Publish a LiveKit audio track, but disable physical microphone recording so
            // only the device/game playback captured by ScreenAudioCapturer is shared.
            (room.lkObjects.audioDeviceModule as? JavaAudioDeviceModule)?.setAudioRecordEnabled(false)
            room.localParticipant.setMicrophoneEnabled(true)

            val screenTrack = room.localParticipant
                .getTrackPublication(Track.Source.SCREEN_SHARE)?.track as? LocalVideoTrack
            val audioTrack = room.localParticipant
                .getTrackPublication(Track.Source.MICROPHONE)?.track as? LocalAudioTrack

            if (screenTrack == null || audioTrack == null) {
                throw IllegalStateException("LiveKit did not create the screen or audio track required for internal audio capture.")
            }

            val capturer = ScreenAudioCapturer.createFromScreenShareTrack(screenTrack)
                ?: throw IllegalStateException("Unable to initialize LiveKit screen audio capture.")
            capturer.gain = 0.1f
            audioTrack.setAudioBufferCallback(capturer)
            screenAudioCapturer = capturer
            Log.i(TAG, "Internal gameplay audio attached to the LiveKit audio track.")
        }

        eventListener?.invoke(
            "gaminghub:native_broadcast_started",
            JSONObject().put("active", true).put("audioEnabled", captureAudio && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
        )
    }

    private fun reportBroadcastFailure(message: String) {
        // Clear startup state even if the Activity/WebView listener is no longer attached.
        // handleStart ignores duplicate requests while a broadcast is active, so this
        // failure path only resets the failed startup attempt.
        GamingHubBridge.isBroadcasting = false
        GamingHubBridge.pendingBroadcastOptions = null
        GamingHubBridge.finishBroadcastStart()
        try {
            eventListener?.invoke(
                "gaminghub:native_broadcast_denied",
                JSONObject().put("error", message)
            )
        } catch (e: Exception) {
            Log.e(TAG, "Failed to report broadcast startup failure.", e)
        }
    }

    private fun handleStop() {
        if (stopJob?.isActive == true) return
        startJob?.cancel()
        startJob = null
        stopJob = serviceScope.launch {
            var stopError: String? = null
            val room = liveKitRoom

            // Isolate cleanup operations so one failure cannot skip later cleanup.
            try {
                val audioTrack = room?.localParticipant
                    ?.getTrackPublication(Track.Source.MICROPHONE)?.track as? LocalAudioTrack
                audioTrack?.setAudioBufferCallback(null)
            } catch (e: Exception) {
                stopError = stopError ?: e.message ?: "Unable to detach screen audio callback."
                Log.w(TAG, "Error detaching screen audio callback: ${e.message}", e)
            }

            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    screenAudioCapturer?.releaseAudioResources()
                }
            } catch (e: Exception) {
                stopError = stopError ?: e.message ?: "Unable to release internal audio capture."
                Log.w(TAG, "Error releasing screen audio capturer: ${e.message}", e)
            } finally {
                screenAudioCapturer = null
            }

            try {
                room?.localParticipant?.setMicrophoneEnabled(false)
            } catch (e: Exception) {
                stopError = stopError ?: e.message ?: "Unable to disable microphone track."
                Log.w(TAG, "Error disabling microphone track: ${e.message}", e)
            }

            try {
                (room?.lkObjects?.audioDeviceModule as? JavaAudioDeviceModule)
                    ?.setAudioRecordEnabled(true)
            } catch (e: Exception) {
                stopError = stopError ?: e.message ?: "Unable to restore microphone audio device."
                Log.w(TAG, "Error restoring microphone audio device: ${e.message}", e)
            }

            try {
                room?.localParticipant?.setScreenShareEnabled(false)
            } catch (e: Exception) {
                stopError = stopError ?: e.message ?: "Unable to disable screen sharing."
                Log.w(TAG, "Error disabling screen share: ${e.message}", e)
            }

            try {
                room?.disconnect()
            } catch (e: Exception) {
                stopError = stopError ?: e.message ?: "Unable to disconnect from LiveKit."
                Log.w(TAG, "Error disconnecting LiveKit room: ${e.message}", e)
            }

            try {
                room?.release()
            } catch (e: Exception) {
                stopError = stopError ?: e.message ?: "Unable to release LiveKit room."
                Log.w(TAG, "Error releasing LiveKit room: ${e.message}", e)
            }

            liveKitRoom = null
            GamingHubBridge.isBroadcasting = false
            GamingHubBridge.pendingBroadcastOptions = null

            Log.i(TAG, "Broadcast stop sequence completed.")
            val payload = JSONObject().put("success", stopError == null)
            if (stopError != null) {
                payload.put("error", stopError)
            }

            try {
                eventListener?.invoke("gaminghub:native_broadcast_stopped", payload)
            } catch (e: Exception) {
                Log.e(TAG, "Failed to report broadcast stop result: ${e.message}", e)
            }

            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            stopJob = null
        }
    }

    override fun onDestroy() {
        // Cancel in-flight startup/stop coroutines before synchronous teardown. Otherwise
        // a suspended connect/publish operation could resume against a room being released.
        startJob?.cancel()
        stopJob?.cancel()
        serviceScope.cancel()

        val cleanupErrors = mutableListOf<String>()
        val room = liveKitRoom

        fun cleanup(step: String, action: () -> Unit) {
            try {
                action()
            } catch (e: Exception) {
                val message = e.message ?: e.javaClass.simpleName
                cleanupErrors += "$step: $message"
                Log.e(TAG, "Failed to $step: $message", e)
            }
        }

        cleanup("detach screen audio callback") {
            val audioTrack = room?.localParticipant
                ?.getTrackPublication(Track.Source.MICROPHONE)?.track as? LocalAudioTrack
            audioTrack?.setAudioBufferCallback(null)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            cleanup("release screen audio capturer") {
                screenAudioCapturer?.releaseAudioResources()
            }
        }
        screenAudioCapturer = null

        cleanup("restore microphone audio device") {
            (room?.lkObjects?.audioDeviceModule as? JavaAudioDeviceModule)?.setAudioRecordEnabled(true)
        }
        cleanup("disconnect LiveKit room") {
            if (room != null && room.state != Room.State.DISCONNECTED) {
                room.disconnect()
            }
        }
        cleanup("release LiveKit room") {
            room?.release()
        }
        liveKitRoom = null

        GamingHubBridge.isBroadcasting = false
        GamingHubBridge.pendingBroadcastOptions = null

        val cleanupResult = JSONObject().put("success", cleanupErrors.isEmpty())
        if (cleanupErrors.isNotEmpty()) {
            cleanupResult.put("error", cleanupErrors.joinToString("; "))
            Log.e(TAG, "Broadcast cleanup failed: ${cleanupErrors.joinToString("; ")}")
        } else {
            Log.i(TAG, "Broadcast cleanup completed successfully.")
        }
        try {
            eventListener?.invoke("gaminghub:native_broadcast_stopped", cleanupResult)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to report broadcast cleanup result: ${e.message}", e)
        }

        super.onDestroy()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Gaming Hub Live Broadcasting",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Shows persistent status while broadcasting your gameplay screen"
            }
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(channel)
        }
    }

    private fun createNotification(contentText: String): Notification {
        val stopIntent = Intent(this, ScreenCaptureService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPendingIntent = PendingIntent.getService(
            this,
            101,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Gaming Hub: Live Match Stream")
            .setContentText(contentText)
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .setOngoing(true)
            .addAction(android.R.drawable.ic_delete, "Stop Broadcast", stopPendingIntent)
            .build()
    }
}
