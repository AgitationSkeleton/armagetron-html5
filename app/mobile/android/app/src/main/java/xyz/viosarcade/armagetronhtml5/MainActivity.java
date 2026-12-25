package xyz.viosarcade.armagetronhtml5;

import android.content.pm.ActivityInfo;
import android.os.Bundle;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

// The game on the whole screen: status and navigation bars hidden, back for a
// moment with a swipe from the edge; the screen stays on while the app is open.
// Either way round: the page has a portrait layout (the touch pad under the
// picture) and a landscape one, and follows the phone as it turns
// (web/shell.html, "THE LAYOUT FOLLOWS THE PHONE"). The device decides unless
// the player picks one in Settings > Touch > Layout: the page then calls
// AAOrientation.lock("landscape" | "portrait" | "auto"), which is kept and
// applied again before the page loads on the next start.
//
// Gamepads (USB, Bluetooth): the page reads them with the Gamepad API, which
// Android's WebView feeds from the key and joystick events it receives.
// Android sends those to the focused view only, and nothing is focused until
// the screen is touched, so a pad could do nothing until a tap. Every pad event
// first gives the WebView the focus, then goes the usual way.
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        applyOrientation(getSharedPreferences("aa", MODE_PRIVATE).getString("orient", "auto"));
        immersive();
        // Local games over Bluetooth (LocalBluetooth.java, web/page/lan.js)
        WebView web = bridge != null ? bridge.getWebView() : null;
        if (web != null) {
            web.addJavascriptInterface(new OrientationBridge(), "AAOrientation");
            bluetooth = new LocalBluetooth(this, web);
            web.addJavascriptInterface(bluetooth, "AABluetooth");
            // ... and over the Wi-Fi with no relay (LocalUdp.java)
            lanUdp = new LocalUdp(this, web);
            web.addJavascriptInterface(lanUdp, "AALanUdp");
        }
    }

    private void applyOrientation(String o) {
        int r = "landscape".equals(o) ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
              : "portrait".equals(o) ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
              : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
        setRequestedOrientation(r);
    }

    private class OrientationBridge {
        @JavascriptInterface
        public void lock(final String o) {
            getSharedPreferences("aa", MODE_PRIVATE).edit().putString("orient", o).apply();
            runOnUiThread(() -> applyOrientation(o));
        }
    }

    private LocalBluetooth bluetooth;
    private LocalUdp lanUdp;

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == LocalBluetooth.REQUEST_PERMISSIONS && bluetooth != null) bluetooth.onPermissionResult(grantResults);
    }

    @Override
    public void onDestroy() {
        if (bluetooth != null) bluetooth.stop();
        if (lanUdp != null) lanUdp.stop();
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) immersive();
    }

    private static boolean fromPad(int source) {
        return (source & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD
            || (source & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK
            || (source & InputDevice.SOURCE_DPAD) == InputDevice.SOURCE_DPAD;
    }

    private void focusPage() {
        WebView web = bridge != null ? bridge.getWebView() : null;
        if (web != null && !web.hasFocus()) web.requestFocus();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (fromPad(event.getSource())) focusPage();
        return super.dispatchKeyEvent(event);
    }

    @Override
    public boolean dispatchGenericMotionEvent(MotionEvent event) {
        if (fromPad(event.getSource())) focusPage();
        return super.dispatchGenericMotionEvent(event);
    }

    private void immersive() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.hide(WindowInsetsCompat.Type.systemBars());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }
}
