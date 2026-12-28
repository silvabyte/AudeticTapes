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

    private OfflineFiles() {}

    static File directory(Context context) {
        File directory = new File(context.getFilesDir(), "offline-audio");
        if (!directory.exists() && !directory.mkdirs()) {
            return context.getFilesDir();
        }
        return directory;
    }

    static File fileFor(Context context, String url) {
        return new File(directory(context), sha256(url) + ".audio");
    }

    static boolean isSaved(Context context, String url) {
        File file = fileFor(context, url);
        return file.isFile() && file.length() > 0;
    }

    static boolean isHttps(String url) {
        return url.startsWith("https://") || url.startsWith("http://localhost") || url.startsWith("http://127.0.0.1");
    }

    /** Downloads {@code url} unless it is already saved. Returns its size. */
    static long download(Context context, String url) throws IOException {
        File target = fileFor(context, url);
        if (target.isFile() && target.length() > 0) {
            return target.length();
        }
        if (!isHttps(url)) {
            throw new IOException("Only https audio can be saved.");
        }
        File partial = new File(target.getPath() + ".part");
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(TIMEOUT_MS);
        connection.setReadTimeout(TIMEOUT_MS);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", PlaybackService.USER_AGENT);
        try {
            int status = connection.getResponseCode();
            if (status == 403 || status == 404) {
                throw new IOException("A song on this tape isn’t public any more.");
            }
            if (status < 200 || status >= 300) {
                throw new IOException("The artist’s site answered " + status + ".");
            }
            long total = 0;
            try (InputStream input = connection.getInputStream(); OutputStream output = new FileOutputStream(partial)) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = input.read(buffer)) != -1) {
                    total += read;
                    if (total > MAX_BYTES) {
                        throw new IOException("This song is too large to save.");
                    }
                    output.write(buffer, 0, read);
                }
            }
            if (total == 0) {
                throw new IOException("The artist’s site sent an empty file.");
            }
            if (!partial.renameTo(target)) {
                throw new IOException("The song couldn’t be saved on this phone.");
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
        if (file.exists()) {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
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
