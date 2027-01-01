package link.audetic.tapes.audio;

import android.content.ComponentName;
import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.common.util.concurrent.ListenableFuture;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import link.audetic.tapes.R;

/**
 * The web app's handle on {@link PlaybackService}: load a song, play, pause,
 * seek, stop, and hear back what the player and the lock screen did, as
 * {@code audio} events. Also saves songs for offline listening.
 *
 * <p>Speaks to the service through a MediaController, as Media3 recommends,
 * so the service runs in the foreground (and survives the app going to the
 * background) exactly while something plays.
 */
@CapacitorPlugin(name = "TapesAudio")
public class TapesAudioPlugin extends Plugin implements QueueForwardingPlayer.RemoteListener {

    private static final long TIME_EVERY_MS = 500;

    // The code play() rejects with when the player has no song; native.ts
    // matches it.
    private static final String NOTHING_LOADED = "NOTHING_LOADED";

    // How long the phone is kept awake after a song ends, for the app to
    // start the next one.
    private static final long NEXT_SONG_WAKE_MS = 10_000;

    // One at a time, whichever screen asked: when Android rebuilds the
    // screen, a save the old one started and the new one's retry of it would
    // otherwise write the same file at once.
    private static final ExecutorService downloads = Executors.newSingleThreadExecutor();

    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<Runnable> whenConnected = new ArrayList<>();

    @Nullable
    private ListenableFuture<MediaController> connecting;

    @Nullable
    private MediaController controller;

    @Nullable
    private byte[] artwork;

    @Nullable
    private PowerManager.WakeLock nextSongWake;

    private final Runnable reportTime = new Runnable() {
        @Override
        public void run() {
            MediaController current = controller;
            if (current == null) {
                return;
            }
            emitTime(current);
            if (current.isPlaying()) {
                main.postDelayed(this, TIME_EVERY_MS);
            }
        }
    };

    private final Player.Listener playerListener = new Player.Listener() {
        @Override
        public void onIsPlayingChanged(boolean isPlaying) {
            if (isPlaying) {
                emit("playing");
                main.removeCallbacks(reportTime);
                main.post(reportTime);
            }
        }

        @Override
        public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
            if (!playWhenReady) {
                MediaController current = controller;
                if (current != null) {
                    emitTime(current);
                }
                emit("paused");
            }
        }

        @Override
        public void onPlaybackStateChanged(int state) {
            if (state == Player.STATE_ENDED) {
                holdForNextSong();
                emit("ended");
            } else if (state == Player.STATE_BUFFERING) {
                // Ran out of what has arrived; "playing" follows when it
                // goes on. The app ignores this for a song that hasn't
                // started.
                emit("waiting");
            } else if (state == Player.STATE_READY) {
                MediaController current = controller;
                if (current != null) {
                    emitTime(current);
                }
            }
        }

        @Override
        public void onPlayerError(@NonNull PlaybackException error) {
            emit("error");
        }

        @Override
        public void onPositionDiscontinuity(
            @NonNull Player.PositionInfo oldPosition,
            @NonNull Player.PositionInfo newPosition,
            int reason
        ) {
            if (reason == Player.DISCONTINUITY_REASON_SEEK) {
                MediaController current = controller;
                if (current != null) {
                    emitTime(current);
                }
                emit("seeked");
            }
        }
    };

    @Override
    public void load() {
        QueueForwardingPlayer.setRemoteListener(this);
        // A song still playing here belongs to a screen Android has since
        // rebuilt (a font size change does it). This one starts with no
        // player and no queue, so the song could neither be paused from the
        // app nor move on: stop it, as swiping the app away does.
        main.post(() -> {
            QueueForwardingPlayer left = PlaybackService.currentPlayer();
            if (left != null) {
                left.stop();
                left.clearMediaItems();
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        QueueForwardingPlayer.clearRemoteListener(this);
        // Nothing can play the next song without the app's queue.
        QueueForwardingPlayer current = PlaybackService.currentPlayer();
        if (current != null) {
            current.setHasNext(false);
        }
        main.removeCallbacks(reportTime);
        releaseNextSongWake();
        if (controller != null) {
            controller.removeListener(playerListener);
            controller.release();
            controller = null;
        }
        if (connecting != null) {
            MediaController.releaseFuture(connecting);
            connecting = null;
        }
    }

    // PLAYBACK

    @PluginMethod
    public void load(PluginCall call) {
        String src = call.getString("src");
        if (src == null || src.isEmpty()) {
            call.reject("No song to play.");
            return;
        }
        String title = call.getString("title", "");
        String artist = call.getString("artist", "");
        String album = call.getString("album", "Audetic Tapes");
        long durationMs = call.getDouble("durationMs", 0.0).longValue();
        boolean hasNext = Boolean.TRUE.equals(call.getBoolean("hasNext", false));

        boolean isSaved = OfflineFiles.isSaved(getContext(), src);
        // Songs come from artists' sites or from this app's saved copies,
        // never from another file or app on the phone.
        if (!isSaved && !src.startsWith("https://") && !src.startsWith("http://")) {
            call.reject("This song can’t be played.");
            return;
        }
        Uri uri = isSaved ? Uri.fromFile(OfflineFiles.fileFor(getContext(), src)) : Uri.parse(src);
        MediaMetadata.Builder metadata = new MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(artist)
            .setAlbumTitle(album)
            .setIsPlayable(true)
            .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC);
        if (durationMs > 0) {
            metadata.setDurationMs(durationMs);
        }
        byte[] art = artwork();
        if (art != null) {
            metadata.setArtworkData(art, MediaMetadata.PICTURE_TYPE_FRONT_COVER);
        }
        MediaItem item = new MediaItem.Builder().setMediaId(src).setUri(uri).setMediaMetadata(metadata.build()).build();

        withController(call, current -> {
            releaseNextSongWake();
            QueueForwardingPlayer player = PlaybackService.currentPlayer();
            if (player != null) {
                player.setHasNext(hasNext);
            }
            current.setMediaItem(item);
            current.prepare();
            current.play();
            call.resolve();
        });
    }

    @PluginMethod
    public void play(PluginCall call) {
        withController(call, current -> {
            // The service lost its song (Android stopped it to free memory
            // while paused). The app loads it again (see native.ts).
            if (current.getMediaItemCount() == 0) {
                call.reject("Nothing is loaded.", NOTHING_LOADED);
                return;
            }
            if (current.getPlaybackState() == Player.STATE_IDLE) {
                current.prepare();
            }
            current.play();
            call.resolve();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        withController(call, current -> {
            current.pause();
            call.resolve();
        });
    }

    @PluginMethod
    public void seek(PluginCall call) {
        long positionMs = Math.max(0, call.getDouble("positionMs", 0.0).longValue());
        withController(call, current -> {
            current.seekTo(positionMs);
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Runnable stop = () -> {
            main.removeCallbacks(reportTime);
            if (controller != null) {
                controller.stop();
                controller.clearMediaItems();
            }
            call.resolve();
        };
        main.post(() -> {
            // A song tapped just before is still waiting for the player to
            // start: stop after it, or it would play with no player showing.
            if (connecting != null) {
                whenConnected.add(stop);
            } else {
                stop.run();
            }
        });
    }

    // OFFLINE

    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("No song to save.");
            return;
        }
        Context context = getContext();
        downloads.execute(() -> {
            try {
                long bytes = OfflineFiles.download(context, url);
                JSObject result = new JSObject();
                result.put("bytes", bytes);
                call.resolve(result);
            } catch (OfflineFiles.SaveException error) {
                call.reject(error.getMessage());
            }
        });
    }

    @PluginMethod
    public void removeDownload(PluginCall call) {
        String url = call.getString("url");
        if (url == null) {
            call.resolve();
            return;
        }
        Context context = getContext();
        // A download of it still under way stops here; the removal waits its
        // turn behind it.
        OfflineFiles.cancel(url);
        downloads.execute(() -> {
            OfflineFiles.remove(context, url);
            call.resolve();
        });
    }

    @PluginMethod
    public void sweepDownloads(PluginCall call) {
        JSArray keep = call.getArray("keep");
        if (keep == null) {
            call.reject("No list of songs to keep.");
            return;
        }
        List<String> urls;
        try {
            urls = keep.toList();
        } catch (JSONException error) {
            call.reject("No list of songs to keep.");
            return;
        }
        Context context = getContext();
        downloads.execute(() -> {
            OfflineFiles.sweep(context, urls);
            call.resolve();
        });
    }

    @PluginMethod
    public void hasDownload(PluginCall call) {
        String url = call.getString("url", "");
        JSObject result = new JSObject();
        result.put("present", url != null && OfflineFiles.isSaved(getContext(), url));
        call.resolve(result);
    }

    // REMOTE (lock screen, notification, headset)

    @Override
    public void onRemoteNext() {
        emit("remoteNext");
    }

    @Override
    public void onRemotePrevious() {
        emit("remotePrevious");
    }

    // HELPERS

    private interface ControllerAction {
        void run(MediaController controller);
    }

    private void withController(PluginCall call, ControllerAction action) {
        main.post(() -> {
            if (controller != null && controller.isConnected()) {
                action.run(controller);
                return;
            }
            whenConnected.add(() -> {
                if (controller == null) {
                    call.reject("The player couldn’t start.");
                } else {
                    action.run(controller);
                }
            });
            connect();
        });
    }

    private void connect() {
        if (connecting != null) {
            return;
        }
        // A controller whose service went away can't be used again.
        if (controller != null) {
            controller.removeListener(playerListener);
            controller.release();
            controller = null;
        }
        Context context = getContext();
        SessionToken token = new SessionToken(context, new ComponentName(context, PlaybackService.class));
        ListenableFuture<MediaController> future = new MediaController.Builder(context, token)
            .setApplicationLooper(Looper.getMainLooper())
            .buildAsync();
        connecting = future;
        future.addListener(
            () -> {
                connecting = null;
                try {
                    controller = future.get();
                    controller.addListener(playerListener);
                } catch (Exception error) {
                    controller = null;
                }
                List<Runnable> pending = new ArrayList<>(whenConnected);
                whenConnected.clear();
                for (Runnable runnable : pending) {
                    runnable.run();
                }
            },
            ContextCompat.getMainExecutor(context)
        );
    }

    // NOTE: The player keeps the phone awake only while a song plays. The
    // next song is chosen by the web app, so with the screen off the phone
    // could fall asleep between the two and the tape would stop there.
    private void holdForNextSong() {
        QueueForwardingPlayer player = PlaybackService.currentPlayer();
        if (player == null || !player.hasNextMediaItem()) {
            return;
        }
        if (nextSongWake == null) {
            PowerManager power = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            if (power == null) {
                return;
            }
            nextSongWake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AudeticTapes:nextSong");
            nextSongWake.setReferenceCounted(false);
        }
        nextSongWake.acquire(NEXT_SONG_WAKE_MS);
    }

    private void releaseNextSongWake() {
        if (nextSongWake != null && nextSongWake.isHeld()) {
            nextSongWake.release();
        }
    }

    private void emit(String type) {
        JSObject event = new JSObject();
        event.put("type", type);
        notifyListeners("audio", event);
    }

    private void emitTime(MediaController current) {
        long duration = current.getDuration();
        JSObject event = new JSObject();
        event.put("type", "time");
        event.put("positionMs", Math.max(0, current.getCurrentPosition()));
        event.put("durationMs", duration == C.TIME_UNSET ? 0 : Math.max(0, duration));
        notifyListeners("audio", event);
    }

    @Nullable
    private byte[] artwork() {
        if (artwork != null) {
            return artwork;
        }
        try (InputStream input = getContext().getResources().openRawResource(R.drawable.now_playing_art)) {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[16 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) {
                output.write(buffer, 0, read);
            }
            artwork = output.toByteArray();
        } catch (IOException | RuntimeException error) {
            artwork = null;
        }
        return artwork;
    }
}
