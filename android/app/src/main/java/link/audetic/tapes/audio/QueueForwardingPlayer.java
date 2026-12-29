package link.audetic.tapes.audio;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import java.util.concurrent.CopyOnWriteArraySet;

/**
 * The service's player as the media session sees it. ExoPlayer only ever
 * holds the one song playing now, but the web app's queue has more: this
 * wrapper tells the session (and so the notification, the lock screen and
 * headset buttons) that previous and next are available, and passes those
 * presses to the web app instead of to ExoPlayer.
 */
@OptIn(markerClass = UnstableApi.class)
final class QueueForwardingPlayer extends ForwardingPlayer {

    interface RemoteListener {
        void onRemoteNext();

        void onRemotePrevious();
    }

    @Nullable
    private static RemoteListener remoteListener;

    private boolean hasNext = false;
    private final CopyOnWriteArraySet<Listener> listeners = new CopyOnWriteArraySet<>();

    QueueForwardingPlayer(Player player) {
        super(player);
    }

    static void setRemoteListener(@Nullable RemoteListener listener) {
        remoteListener = listener;
    }

    // Only the listener in charge can step down: when Android swaps the app's
    // screen for a new one, the old one may go after the new one has started.
    static void clearRemoteListener(RemoteListener listener) {
        if (remoteListener == listener) {
            remoteListener = null;
        }
    }

    void setHasNext(boolean hasNext) {
        if (this.hasNext == hasNext) {
            return;
        }
        this.hasNext = hasNext;
        Commands commands = getAvailableCommands();
        for (Listener listener : listeners) {
            listener.onAvailableCommandsChanged(commands);
        }
    }

    @Override
    public void addListener(@NonNull Listener listener) {
        listeners.add(listener);
        super.addListener(listener);
    }

    @Override
    public void removeListener(@NonNull Listener listener) {
        listeners.remove(listener);
        super.removeListener(listener);
    }

    @NonNull
    @Override
    public Commands getAvailableCommands() {
        Commands.Builder builder = super.getAvailableCommands()
            .buildUpon()
            .add(COMMAND_SEEK_TO_PREVIOUS)
            .add(COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM);
        if (hasNext) {
            builder.add(COMMAND_SEEK_TO_NEXT).add(COMMAND_SEEK_TO_NEXT_MEDIA_ITEM);
        } else {
            builder.remove(COMMAND_SEEK_TO_NEXT).remove(COMMAND_SEEK_TO_NEXT_MEDIA_ITEM);
        }
        return builder.build();
    }

    @Override
    public boolean isCommandAvailable(int command) {
        return getAvailableCommands().contains(command);
    }

    @Override
    public boolean hasNextMediaItem() {
        return hasNext;
    }

    @Override
    public boolean hasPreviousMediaItem() {
        return true;
    }

    @Override
    public void seekToNext() {
        notifyNext();
    }

    @Override
    public void seekToNextMediaItem() {
        notifyNext();
    }

    @Override
    public void seekToPrevious() {
        notifyPrevious();
    }

    @Override
    public void seekToPreviousMediaItem() {
        notifyPrevious();
    }

    private void notifyNext() {
        RemoteListener listener = remoteListener;
        if (listener != null && hasNext) {
            listener.onRemoteNext();
        }
    }

    // With no app to ask (its WebView is gone), Previous restarts the song.
    private void notifyPrevious() {
        RemoteListener listener = remoteListener;
        if (listener != null) {
            listener.onRemotePrevious();
        } else {
            seekTo(0);
        }
    }
}
