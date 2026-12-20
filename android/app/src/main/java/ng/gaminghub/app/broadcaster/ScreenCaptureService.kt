package ng.gaminghub.app.broadcaster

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
        val gameTitle = intent.getStringExtra(EXTRA_GAME_TITLE) ?: "Mobile Game"
        val captureAudio = intent.getBooleanExtra(EXTRA_CAPTURE_AUDIO, true)
        val notification = createNotification("Transmitting $gameTitle gameplay...")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            var foregroundTypes = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            if (captureAudio && Build.VERSION.SDK_INT >= 34) {
                foregroundTypes = foregroundTypes or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            }
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, foregroundTypes)
        } else {
            startForeground(NOTIFICATION_ID, notification)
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
        serviceScope.launch {
            try {
                connectAndPublish(serverUrl, token, quality, captureAudio, resultData)
            } catch (e: Exception) {
                Log.e(TAG, "Error connecting LiveKit room: ${e.message}", e)
                reportBroadcastFailure(e.message ?: "Unable to connect and publish to LiveKit.")
                stopSelf()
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
        eventListener?.invoke(
            "gaminghub:native_broadcast_denied",
            JSONObject().put("error", message)
        )
    }

    private fun handleStop() {
        serviceScope.launch {
            var stopError: String? = null

            try {
                val audioTrack = liveKitRoom?.localParticipant
                    ?.getTrackPublication(Track.Source.MICROPHONE)?.track as? LocalAudioTrack
                audioTrack?.setAudioBufferCallback(null)
                screenAudioCapturer?.releaseAudioResources()
                screenAudioCapturer = null
                liveKitRoom?.localParticipant?.setMicrophoneEnabled(false)
                (liveKitRoom?.lkObjects?.audioDeviceModule as? JavaAudioDeviceModule)?.setAudioRecordEnabled(true)
            } catch (e: Exception) {
                stopError = stopError ?: e.message ?: "Unable to release internal audio capture."
            }

            try {
                liveKitRoom?.localParticipant?.setScreenShareEnabled(false)
            } catch (e: Exception) {
                stopError = stopError ?: e.message ?: "Unable to disable screen sharing."
                Log.w(TAG, "Error disabling screen share: ${e.message}")
            }
            try {
                liveKitRoom?.disconnect()
            } catch (e: Exception) {
                stopError = stopError ?: e.message ?: "Unable to disconnect from LiveKit."
            }
            liveKitRoom = null

            Log.i(TAG, "Broadcast stop sequence completed.")
            val payload = JSONObject().put("success", stopError == null)
            if (stopError != null) payload.put("error", stopError)
            eventListener?.invoke("gaminghub:native_broadcast_stopped", payload)
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
    }

    override fun onDestroy() {
        val roomToDisconnect = liveKitRoom
        val capturerToRelease = screenAudioCapturer
        liveKitRoom = null
        screenAudioCapturer = null

        if (roomToDisconnect != null || capturerToRelease != null) {
            // onDestroy is not a suspend function. Run best-effort LiveKit teardown
            // in the existing service scope before cancelling it, rather than
            // abandoning a connected room when Android destroys the service.
            serviceScope.launch {
                var cleanupError: String? = null
                try {
                    val audioTrack = roomToDisconnect?.localParticipant
                        ?.getTrackPublication(Track.Source.MICROPHONE)?.track as? LocalAudioTrack
                    audioTrack?.setAudioBufferCallback(null)
                    capturerToRelease?.releaseAudioResources()
                    roomToDisconnect?.localParticipant?.setMicrophoneEnabled(false)
                    roomToDisconnect?.localParticipant?.setScreenShareEnabled(false)
                    roomToDisconnect?.disconnect()
                } catch (e: Exception) {
                    cleanupError = e.message ?: "Unexpected service shutdown interrupted broadcast cleanup."
                    Log.w(TAG, "Unexpected shutdown cleanup failed: $cleanupError", e)
                } finally {
                    val payload = JSONObject()
                        .put("success", false)
                        .put("error", cleanupError ?: "Broadcast service ended unexpectedly; LiveKit cleanup was attempted.")
                    eventListener?.invoke("gaminghub:native_broadcast_stopped", payload)
                    serviceScope.cancel()
                }
            }
        } else {
            serviceScope.cancel()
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
