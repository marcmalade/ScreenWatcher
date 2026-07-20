package fr.seventhmoon.screenwatcher;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.provider.MediaStore;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.OutputStream;

final class OutputPublisher {
    private OutputPublisher() {}

    static Uri publish(Context context, File source, String mode) throws IOException {
        boolean video = "video".equals(mode);
        String extension = video ? ".mp4" : "wav".equals(mode) ? ".wav" : ".m4a";
        String mime = video ? "video/mp4" : "wav".equals(mode) ? "audio/wav" : "audio/mp4";
        String name = source.getName().endsWith(extension) ? source.getName() : source.getName() + extension;
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH,
                (video ? "Movies" : "Music") + "/ScreenWatcher");
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        ContentResolver resolver = context.getContentResolver();
        Uri collection = video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                : MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        Uri destination = resolver.insert(collection, values);
        if (destination == null) throw new IOException("Impossible de créer le fichier dans la médiathèque.");
        try (FileInputStream input = new FileInputStream(source);
             OutputStream output = resolver.openOutputStream(destination, "w")) {
            if (output == null) throw new IOException("Le stockage Android est indisponible.");
            byte[] buffer = new byte[128 * 1024];
            int read;
            while ((read = input.read(buffer)) >= 0) output.write(buffer, 0, read);
        } catch (IOException error) {
            resolver.delete(destination, null, null);
            throw error;
        }
        values.clear();
        values.put(MediaStore.MediaColumns.IS_PENDING, 0);
        resolver.update(destination, values, null, null);
        return destination;
    }
}
