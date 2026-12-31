package link.audetic.tapes.audio;

import android.content.Context;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * Songs a fan saved for offline listening, as files in the app's private
 * storage, named by a hash of their URL on the artist's site. The player
 * plays a saved file instead of streaming whenever one exists for the URL it
 * was asked to play. Only ever written when the fan saves a tape.
 */
final class OfflineFiles {

    // A take longer than this isn't a song; refuse rather than fill the phone.
    private static final long MAX_BYTES = 512L * 1024 * 1024;
    private static final int TIMEOUT_MS = 30_000;

    /** A failure already worded for a fan. */
    static final class SaveException extends IOException {

        SaveException(String message) {
            super(message);
        }
    }

    private OfflineFiles() {}

    static File directory(Context context) {
        // Not backed up: songs would push the app past Android's 25 MB backup
        // limit, and then the fan's shelf wouldn't be backed up either.
        File directory = new File(context.getNoBackupFilesDir(), "offline-audio");
        if (!directory.exists() && !directory.mkdirs()) {
            return context.getNoBackupFilesDir();
        }
        return directory;
    }

    static File fileFor(Context context, String url) {
        return new File(directory(context), sha256(url) + ".audio");
    }

    private static File partialFor(File file) {
        return new File(file.getPath() + ".part");
    }

    static boolean isSaved(Context context, String url) {
        File file = fileFor(context, url);
        return file.isFile() && file.length() > 0;
    }

    static boolean isHttps(String url) {
        return url.startsWith("https://") || url.startsWith("http://localhost") || url.startsWith("http://127.0.0.1");
    }

    /** Downloads {@code url} unless it is already saved. Returns its size. */
    static long download(Context context, String url) throws SaveException {
        try {
            return fetch(context, url);
        } catch (SaveException worded) {
            throw worded;
        } catch (IOException error) {
            // Android's own messages name hosts and system calls.
            String message = error.getMessage();
            throw new SaveException(
                message != null && message.contains("ENOSPC")
                    ? "This device is out of room for saved songs. Remove a saved tape to make space."
                    : "Couldn’t reach the artist’s site. Check your connection and try again."
            );
        }
    }

    private static long fetch(Context context, String url) throws IOException {
        File target = fileFor(context, url);
        if (target.isFile() && target.length() > 0) {
            return target.length();
        }
        if (!isHttps(url)) {
            throw new SaveException("Only https audio can be saved.");
        }
        File partial = partialFor(target);
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(TIMEOUT_MS);
        connection.setReadTimeout(TIMEOUT_MS);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", PlaybackService.USER_AGENT);
        try {
            int status = connection.getResponseCode();
            if (status == 403 || status == 404) {
                throw new SaveException("A song on this tape isn’t public any more.");
            }
            if (status < 200 || status >= 300) {
                throw new SaveException("The artist’s site answered " + status + ".");
            }
            // A site that answers a missing song with a page (its own "not
            // found", a captive portal) must not have that saved as the song.
            String type = connection.getContentType();
            if (type != null && (type.startsWith("text/") || type.startsWith("application/json"))) {
                throw new SaveException("The artist’s site didn’t send a song.");
            }
            long total = 0;
            try (InputStream input = connection.getInputStream(); OutputStream output = new FileOutputStream(partial)) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = input.read(buffer)) != -1) {
                    total += read;
                    if (total > MAX_BYTES) {
                        throw new SaveException("This song is too large to save.");
                    }
                    output.write(buffer, 0, read);
                }
            }
            if (total == 0) {
                throw new SaveException("The artist’s site sent an empty file.");
            }
            if (!partial.renameTo(target)) {
                throw new SaveException("The song couldn’t be saved on this phone.");
            }
            return total;
        } finally {
            connection.disconnect();
            if (partial.exists()) {
                //noinspection ResultOfMethodCallIgnored
                partial.delete();
            }
        }
    }

    static void remove(Context context, String url) {
        File file = fileFor(context, url);
        // The .part is left behind when the app is killed mid-download.
        for (File leftover : new File[] { file, partialFor(file) }) {
            if (leftover.exists()) {
                //noinspection ResultOfMethodCallIgnored
                leftover.delete();
            }
        }
    }

    private static String sha256(String text) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                hex.append(String.format("%02x", b));
            }
            return hex.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
