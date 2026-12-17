package ng.gaminghub.app.broadcaster

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import io.livekit.android.LiveKit
import io.livekit.android.room.Room
import io.livekit.android.room.track.LocalAudioTrack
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
    private var mediaProjection: MediaProjection? = null
    private var liveKitRoom: Room? = null
    private var internalAudioTrack: LocalAudioTrack? = null
    private var audioRecord: AudioRecord? = null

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
        val notification = createNotification("Transmitting $gameTitle gameplay...")
        startForeground(NOTIFICATION_ID, notification)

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
        val captureAudio = intent.getBooleanExtra(EXTRA_CAPTURE_AUDIO, true)

        if (resultData == null) {
            Log.e(TAG, "Result data is missing. User permission required.")
            reportBroadcastFailure("Android screen-capture permission data was missing.")
            stopSelf()
            return
        }

        val projectionManager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        mediaProjection = projectionManager.getMediaProjection(resultCode, resultData)

        if (mediaProjection == null) {
            Log.e(TAG, "Failed to acquire MediaProjection token")
            reportBroadcastFailure("Android could not initialize screen capture.")
            stopSelf()
            return
        }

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

        // Enable screen sharing using LiveKit official first-class API
        // setScreenShareEnabled encapsulates track creation, media projection binder, and publishing
        room.localParticipant.setScreenShareEnabled(true, permissionIntent)
        Log.i(TAG, "Screen sharing published successfully via LiveKit LocalParticipant.")
        eventListener?.invoke("gaminghub:native_broadcast_started", JSONObject().put("active", true))

        // Internal Audio Capture (Android 10+ / API 29+)
        if (captureAudio && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && mediaProjection != null) {
            try {
                setupInternalAudioCapture(mediaProjection!!, room)
            } catch (e: Exception) {
                Log.w(TAG, "Internal audio capture unsupported or rejected by target game: ${e.message}")
            }
        }
    }

    private fun reportBroadcastFailure(message: String) {
        eventListener?.invoke(
            "gaminghub:native_broadcast_denied",
            JSONObject().put("error", message)
        )
    }

    /**
     * Captures internal game audio via AudioPlaybackCaptureConfiguration (Android 10+)
     */
    private fun setupInternalAudioCapture(projection: MediaProjection, room: Room) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return

        val config = AudioPlaybackCaptureConfiguration.Builder(projection)
            .addMatchingUsage(AudioAttributes.USAGE_GAME)
            .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
            .build()

        val audioFormat = AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(44100)
            .setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
            .build()

        val minBufferSize = AudioRecord.getMinBufferSize(
            44100,
            AudioFormat.CHANNEL_IN_STEREO,
            AudioFormat.ENCODING_PCM_16BIT
        )

        audioRecord = AudioRecord.Builder()
            .setAudioPlaybackCaptureConfig(config)
            .setAudioFormat(audioFormat)
            .setBufferSizeInBytes(minBufferSize * 2)
            .build()

        audioRecord?.startRecording()
        Log.i(TAG, "Internal game audio recording initialized successfully.")
    }

    private fun handleStop() {
        serviceScope.launch {
            var stopError: String? = null

            try {
                audioRecord?.stop()
            } catch (e: Exception) {
                stopError = stopError ?: e.message ?: "Unable to stop audio capture."
            }
            try {
                audioRecord?.release()
            } catch (e: Exception) {
                stopError = stopError ?: e.message ?: "Unable to release audio capture."
            }
            audioRecord = null

            try {
                internalAudioTrack?.stop()
            } catch (e: Exception) {
                stopError = stopError ?: e.message ?: "Unable to stop the internal audio track."
            }
            internalAudioTrack = null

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

            try {
                mediaProjection?.stop()
            } catch (e: Exception) {
                stopError = stopError ?: e.message ?: "Unable to release screen capture."
            }
            mediaProjection = null

            Log.i(TAG, "Broadcast stop sequence completed.")
            val payload = JSONObject().put("success", stopError == null)
            if (stopError != null) payload.put("error", stopError)
            eventListener?.invoke("gaminghub:native_broadcast_stopped", payload)
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
    }

    override fun onDestroy() {
        try {
            audioRecord?.release()
            mediaProjection?.stop()
        } catch (_: Exception) {
            // Best-effort release if Android destroys the service unexpectedly.
        }
        serviceScope.cancel()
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
