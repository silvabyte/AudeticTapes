package link.audetic.tapes;

import android.content.Intent;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import link.audetic.tapes.audio.TapesAudioPlugin;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Android rebuilt the screen (or brought the app back from Recents):
        // the link that first opened the app was opened then. Without this
        // Capacitor would hand it to the app again and pull the fan back to
        // it.
        if (savedInstanceState != null && getIntent() != null) {
            setIntent(new Intent(getIntent()).setData(null));
        }
        registerPlugin(TapesAudioPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
