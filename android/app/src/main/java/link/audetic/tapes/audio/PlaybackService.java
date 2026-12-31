package link.audetic.tapes.audio;

import android.app.PendingIntent;
import android.content.Intent;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import link.audetic.tapes.MainActivity;

/**
 * Plays Tapes' audio in the background: an ExoPlayer inside a media session
 * service, so Android shows the media notification and lock-screen controls,
 * routes headset and Bluetooth buttons here, handles audio focus, and keeps
 * playing while the app is in the background or the screen is off.
 *
 * <p>The web app still owns the queue. This service plays one song at a time;
 * the lock screen's previous and next buttons are passed back to the web app
 * (see {@link QueueForwardingPlayer}), which picks the song and loads it here.
 */
public class PlaybackService extends MediaSessionService {

    static final String USER_AGENT = "AudeticTapes/Android";

    @Nullable
    private MediaSession session;

    @Nullable
    private static QueueForwardingPlayer player;

    @Nullable
    static QueueForwardingPlayer currentPlayer() {
        return player;
    }

    @OptIn(markerClass = UnstableApi.class)
    @Override
    public void onCreate() {
        super.onCreate();
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setUserAgent(USER_AGENT)
            .setAllowCrossProtocolRedirects(false);
        ExoPlayer exoPlayer = new ExoPlayer.Builder(this)
            .setAudioAttributes(
                new AudioAttributes.Builder()
                    .setUsage(C.USAGE_MEDIA)
                    .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                    .build(),
                /* handleAudioFocus= */ true
            )
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(new DefaultDataSource.Factory(this, http)))
            .build();
        player = new QueueForwardingPlayer(exoPlayer);

        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openApp = PendingIntent.getActivity(
            this,
            0,
            open,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
        );
        session = new MediaSession.Builder(this, player).setSessionActivity(openApp).setCallback(new OwnSongsOnly()).build();
    }

    // The lock screen, headsets, cars and other apps may play, pause and
    // seek. Only Tapes itself chooses what is played: another app could
    // otherwise have this player open any address or file as Tapes.
    @OptIn(markerClass = UnstableApi.class)
    private final class OwnSongsOnly implements MediaSession.Callback {

        @NonNull
        @Override
        public MediaSession.ConnectionResult onConnect(
            @NonNull MediaSession session,
            @NonNull MediaSession.ControllerInfo controller
        ) {
            if (getPackageName().equals(controller.getPackageName())) {
                return MediaSession.Callback.super.onConnect(session, controller);
            }
            return new MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                .setAvailablePlayerCommands(
                    MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS.buildUpon()
                        .remove(Player.COMMAND_SET_MEDIA_ITEM)
                        .remove(Player.COMMAND_CHANGE_MEDIA_ITEMS)
                        .build()
                )
                .build();
        }
    }

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    // Swiping the app away stops the music. The queue (the rest of the
    // tape) lives in the app's WebView, which is gone with the task, so a
    // song left playing could neither move on nor be controlled from the
    // app once it reopened. Screen off and app in the background keep
    // playing as usual. A native queue would let this keep going.
    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        pauseAllPlayersAndStopSelf();
    }

    @Override
    public void onDestroy() {
        if (session != null) {
            session.getPlayer().release();
            session.release();
            session = null;
        }
        player = null;
        super.onDestroy();
    }
}
