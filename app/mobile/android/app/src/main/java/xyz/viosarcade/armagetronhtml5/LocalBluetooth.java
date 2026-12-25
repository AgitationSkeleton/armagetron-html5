package xyz.viosarcade.armagetronhtml5;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothServerSocket;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONObject;

import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

// Local games over Bluetooth (web/page/lan.js), as window.AABluetooth.
//
// The host listens on an RFCOMM service and makes the phone discoverable for
// five minutes; joiners list the phones they can see (paired ones first) and
// connect to the one that is hosting. Each link carries the game's datagrams,
// each one a two-byte length and then the bytes. The page sends with
// send(id, base64) and hears everything through AALan.bt(event, a, b):
//
//   listening            the host's service is up
//   peer id              a joiner connected (on the host)
//   connected id         connected to the host (on a joiner)
//   device address name  a phone found by a scan
//   scandone             the scan finished
//   data id base64       a datagram
//   closed id            a link ended
//   error message
//
// Insecure RFCOMM, so phones need not be paired first. Nothing is encrypted
// beyond what Bluetooth does for the link, which suits a game on a sofa.
public class LocalBluetooth {
    static final UUID SERVICE = UUID.fromString("a7e1d2c4-5b6f-4e3a-9c8d-41726d616765");
    static final int REQUEST_PERMISSIONS = 7301;
    private static final int MAX_DATAGRAM = 65535;

    private final Activity activity;
    private final WebView web;
    private final BluetoothAdapter adapter;
    private final Map<String, Link> links = new ConcurrentHashMap<>();
    private BluetoothServerSocket server;
    private BroadcastReceiver scanReceiver;
    private Runnable afterPermission;
    private int nextId = 1;

    private class Link {
        final String id;
        final BluetoothSocket socket;
        final OutputStream out;

        Link(String id, BluetoothSocket socket) throws IOException {
            this.id = id;
            this.socket = socket;
            this.out = socket.getOutputStream();
        }

        void read() {
            new Thread(() -> {
                try {
                    DataInputStream in = new DataInputStream(socket.getInputStream());
                    byte[] buffer = new byte[MAX_DATAGRAM];
                    while (true) {
                        int len = in.readUnsignedShort();
                        in.readFully(buffer, 0, len);
                        emit("data", id, Base64.encodeToString(buffer, 0, len, Base64.NO_WRAP));
                    }
                } catch (IOException e) {
                    // the link ended
                }
                drop(id);
            }, "aa-bt-read-" + id).start();
        }

        synchronized void write(byte[] bytes) throws IOException {
            out.write((bytes.length >> 8) & 0xff);
            out.write(bytes.length & 0xff);
            out.write(bytes);
            out.flush();
        }
    }

    LocalBluetooth(Activity activity, WebView web) {
        this.activity = activity;
        this.web = web;
        BluetoothManager m = (BluetoothManager) activity.getSystemService(Context.BLUETOOTH_SERVICE);
        this.adapter = m != null ? m.getAdapter() : null;
    }

    // ---- to the page --------------------------------------------------------------
    private void emit(String event, String a, String b) {
        final String js = "window.AALan&&AALan.bt(" + JSONObject.quote(event) + "," +
            JSONObject.quote(a == null ? "" : a) + "," + JSONObject.quote(b == null ? "" : b) + ")";
        activity.runOnUiThread(() -> web.evaluateJavascript(js, null));
    }

    // ---- permissions -----------------------------------------------------------------
    private String[] needed() {
        List<String> want = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            want.add(Manifest.permission.BLUETOOTH_SCAN);
            want.add(Manifest.permission.BLUETOOTH_CONNECT);
            want.add(Manifest.permission.BLUETOOTH_ADVERTISE);
        } else {
            want.add(Manifest.permission.ACCESS_FINE_LOCATION);
        }
        List<String> missing = new ArrayList<>();
        for (String p : want) {
            if (ContextCompat.checkSelfPermission(activity, p) != PackageManager.PERMISSION_GRANTED) missing.add(p);
        }
        return missing.toArray(new String[0]);
    }

    private void withPermissions(Runnable then) {
        String[] missing = needed();
        if (missing.length == 0) { ready(then); return; }
        afterPermission = then;
        activity.runOnUiThread(() -> ActivityCompat.requestPermissions(activity, missing, REQUEST_PERMISSIONS));
    }

    // MainActivity forwards the answer here.
    void onPermissionResult(int[] results) {
        Runnable then = afterPermission;
        afterPermission = null;
        boolean all = results.length > 0;
        for (int r : results) all &= r == PackageManager.PERMISSION_GRANTED;
        if (!all) { emit("error", "Bluetooth permission denied.", null); return; }
        if (then != null) ready(then);
    }

    @SuppressLint("MissingPermission")
    private void ready(Runnable then) {
        if (adapter == null) { emit("error", "This phone has no Bluetooth.", null); return; }
        if (!adapter.isEnabled()) {
            try { activity.startActivity(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)); } catch (Exception e) { /* settings only */ }
            emit("error", "Turn Bluetooth on, then try again.", null);
            return;
        }
        then.run();
    }

    // ---- what the page calls -------------------------------------------------------------
    @JavascriptInterface
    public boolean available() {
        return adapter != null;
    }

    @SuppressLint("MissingPermission")
    @JavascriptInterface
    public void host(String name) {
        withPermissions(() -> {
            stop();
            try {
                server = adapter.listenUsingInsecureRfcommWithServiceRecord("Armagetron_HTML5", SERVICE);
            } catch (IOException | SecurityException e) {
                emit("error", "Couldn't host over Bluetooth.", null);
                return;
            }
            try {
                Intent visible = new Intent(BluetoothAdapter.ACTION_REQUEST_DISCOVERABLE);
                visible.putExtra(BluetoothAdapter.EXTRA_DISCOVERABLE_DURATION, 300);
                activity.startActivity(visible);
            } catch (Exception e) {
                // paired phones can still connect
            }
            final BluetoothServerSocket listening = server;
            emit("listening", null, null);
            new Thread(() -> {
                while (true) {
                    BluetoothSocket s;
                    try {
                        s = listening.accept();
                    } catch (IOException e) {
                        break; // stopped
                    }
                    try {
                        Link link = new Link("b" + (nextId++), s);
                        links.put(link.id, link);
                        emit("peer", link.id, null);
                        link.read();
                    } catch (IOException e) {
                        try { s.close(); } catch (IOException ignored) { /* gone */ }
                    }
                }
            }, "aa-bt-accept").start();
        });
    }

    @SuppressLint("MissingPermission")
    @JavascriptInterface
    public void scan() {
        withPermissions(() -> {
            stopScan();
            Set<String> seen = new HashSet<>();
            try {
                for (BluetoothDevice d : adapter.getBondedDevices()) {
                    seen.add(d.getAddress());
                    emit("device", d.getAddress(), d.getName());
                }
            } catch (SecurityException e) { /* no bonded list */ }
            scanReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context c, Intent i) {
                    if (BluetoothDevice.ACTION_FOUND.equals(i.getAction())) {
                        BluetoothDevice d = i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
                        if (d == null || !seen.add(d.getAddress())) return;
                        String n = null;
                        try { n = d.getName(); } catch (SecurityException e) { /* unnamed */ }
                        if (n != null) emit("device", d.getAddress(), n);
                    } else if (BluetoothAdapter.ACTION_DISCOVERY_FINISHED.equals(i.getAction())) {
                        emit("scandone", null, null);
                        stopScan();
                    }
                }
            };
            IntentFilter f = new IntentFilter(BluetoothDevice.ACTION_FOUND);
            f.addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED);
            ContextCompat.registerReceiver(activity, scanReceiver, f, ContextCompat.RECEIVER_EXPORTED);
            try {
                if (!adapter.startDiscovery()) { emit("scandone", null, null); stopScan(); }
            } catch (SecurityException e) {
                emit("error", "Bluetooth permission denied.", null);
            }
        });
    }

    @SuppressLint("MissingPermission")
    private void stopScan() {
        if (scanReceiver != null) {
            try { activity.unregisterReceiver(scanReceiver); } catch (Exception e) { /* already */ }
            scanReceiver = null;
        }
        try { if (adapter != null && adapter.isDiscovering()) adapter.cancelDiscovery(); } catch (SecurityException e) { /* fine */ }
    }

    @SuppressLint("MissingPermission")
    @JavascriptInterface
    public void connect(String address) {
        withPermissions(() -> {
            stopScan();
            new Thread(() -> {
                try {
                    BluetoothDevice d = adapter.getRemoteDevice(address);
                    BluetoothSocket s = d.createInsecureRfcommSocketToServiceRecord(SERVICE);
                    s.connect();
                    Link link = new Link("h" + (nextId++), s);
                    links.put(link.id, link);
                    emit("connected", link.id, null);
                    link.read();
                } catch (IOException | IllegalArgumentException | SecurityException e) {
                    emit("error", "Couldn't connect.", null);
                }
            }, "aa-bt-connect").start();
        });
    }

    @JavascriptInterface
    public void send(String id, String base64) {
        Link link = links.get(id);
        if (link == null) return;
        try {
            byte[] bytes = Base64.decode(base64, Base64.NO_WRAP);
            if (bytes.length <= MAX_DATAGRAM) link.write(bytes);
        } catch (IOException | IllegalArgumentException e) {
            drop(id);
        }
    }

    @JavascriptInterface
    public void close(String id) {
        drop(id);
    }

    @JavascriptInterface
    public void stop() {
        stopScan();
        if (server != null) {
            try { server.close(); } catch (IOException e) { /* closed */ }
            server = null;
        }
        for (String id : new ArrayList<>(links.keySet())) drop(id);
    }

    private void drop(String id) {
        Link link = links.remove(id);
        if (link == null) return;
        try { link.socket.close(); } catch (IOException e) { /* closed */ }
        emit("closed", id, null);
    }
}
