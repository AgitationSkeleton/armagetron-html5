package xyz.viosarcade.armagetronhtml5;

import android.app.Activity;
import android.content.Context;
import android.net.wifi.WifiManager;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

// Local games over the Wi-Fi with no relay, as window.AALanUdp (web/page/lan.js).
// The same protocol as the desktop app's app/desktop/lan-udp.js:
//
//   * a host binds the game port (4534, or any free one) and answers "AAH5?"
//     on the discovery port 4539 with "AAH5!" + {"n": name, "p": port, "c": players};
//   * a joiner broadcasts "AAH5?" on every local network and lists who answers;
//   * the game's own datagrams then go straight between the devices: the UDP a
//     stock Armagetron server speaks, so a stock client can join a phone too.
//
// Events reach the page as AALan.udp(event, a, b): listening port ips | found
// json | scandone | ready | data "ip:port" base64 | error message.
public class LocalUdp {
    static final int GAME_PORT = 4534;
    static final int DISCOVERY_PORT = 4539;
    private static final byte[] QUERY = "AAH5?".getBytes(StandardCharsets.US_ASCII);
    private static final String ANSWER = "AAH5!";
    private static final int SCAN_MS = 1800;

    private final Activity activity;
    private final WebView web;
    private final WifiManager.MulticastLock multicast;
    private DatagramSocket game, discovery, scanner;
    private volatile String name = "";
    private volatile int port = 0, players = 1;

    LocalUdp(Activity activity, WebView web) {
        this.activity = activity;
        this.web = web;
        WifiManager wifi = (WifiManager) activity.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        multicast = wifi != null ? wifi.createMulticastLock("armagetron-lan") : null;
        if (multicast != null) multicast.setReferenceCounted(false);
    }

    private void emit(String event, String a, String b) {
        final String js = "window.AALan&&AALan.udp(" + JSONObject.quote(event) + "," +
            JSONObject.quote(a == null ? "" : a) + "," + JSONObject.quote(b == null ? "" : b) + ")";
        activity.runOnUiThread(() -> web.evaluateJavascript(js, null));
    }

    // this device's IPv4 addresses, and the broadcast address of each network
    private static List<InterfaceAddress> networks() {
        List<InterfaceAddress> out = new ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    if (ia.getAddress() instanceof Inet4Address) out.add(ia);
                }
            }
        } catch (SocketException e) { /* none */ }
        return out;
    }

    private void readLoop(final DatagramSocket s, final boolean isDiscovery) {
        new Thread(() -> {
            byte[] buf = new byte[65535];
            while (!s.isClosed()) {
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                try { s.receive(p); } catch (Exception e) { break; }
                if (isDiscovery) {
                    if (p.getLength() == QUERY.length && new String(buf, 0, p.getLength(), StandardCharsets.US_ASCII).equals("AAH5?")) {
                        try {
                            JSONObject info = new JSONObject();
                            info.put("n", name);
                            info.put("p", port);
                            info.put("c", players);
                            byte[] answer = (ANSWER + info).getBytes(StandardCharsets.UTF_8);
                            s.send(new DatagramPacket(answer, answer.length, p.getAddress(), p.getPort()));
                        } catch (Exception e) { /* the asker is gone */ }
                    }
                } else {
                    emit("data", p.getAddress().getHostAddress() + ":" + p.getPort(),
                         Base64.encodeToString(buf, 0, p.getLength(), Base64.NO_WRAP));
                }
            }
        }, isDiscovery ? "aa-lan-discovery" : "aa-lan-game").start();
    }

    private DatagramSocket openGame(int wanted) throws SocketException {
        try {
            return new DatagramSocket(wanted);
        } catch (SocketException e) {
            if (wanted == 0) throw e;
            return new DatagramSocket(0);
        }
    }

    @JavascriptInterface
    public boolean available() {
        return true;
    }

    @JavascriptInterface
    public void host(String gameName) {
        stop();
        new Thread(() -> {
            try {
                game = openGame(GAME_PORT);
            } catch (SocketException e) {
                emit("error", "Couldn't open a network port.", null);
                return;
            }
            name = gameName == null ? "" : gameName.length() > 32 ? gameName.substring(0, 32) : gameName;
            port = game.getLocalPort();
            players = 1;
            readLoop(game, false);
            if (multicast != null) multicast.acquire();
            try {
                discovery = new DatagramSocket(null);
                discovery.setReuseAddress(true);
                discovery.setBroadcast(true);
                discovery.bind(new java.net.InetSocketAddress(DISCOVERY_PORT));
                readLoop(discovery, true);
            } catch (SocketException e) {
                // discovery is optional: joining by address still works
            }
            List<String> ips = new ArrayList<>();
            for (InterfaceAddress ia : networks()) ips.add(ia.getAddress().getHostAddress());
            emit("listening", String.valueOf(port), android.text.TextUtils.join(",", ips));
        }, "aa-lan-host").start();
    }

    @JavascriptInterface
    public void players(String n) {
        try { int c = Integer.parseInt(n); if (c >= 0 && c <= 64) players = c; } catch (NumberFormatException e) { /* ignore */ }
    }

    @JavascriptInterface
    public void scan() {
        new Thread(() -> {
            if (scanner != null) scanner.close();
            final Set<String> seen = new HashSet<>();
            try {
                scanner = new DatagramSocket(0);
                scanner.setBroadcast(true);
                scanner.setSoTimeout(200);
            } catch (SocketException e) {
                emit("scandone", null, null);
                return;
            }
            final DatagramSocket s = scanner;
            if (multicast != null) multicast.acquire();
            Set<InetAddress> targets = new LinkedHashSet<>();
            try { targets.add(InetAddress.getByName("255.255.255.255")); } catch (Exception e) { /* none */ }
            for (InterfaceAddress ia : networks()) if (ia.getBroadcast() != null) targets.add(ia.getBroadcast());
            long end = System.currentTimeMillis() + SCAN_MS;
            long nextAsk = 0;
            byte[] buf = new byte[2048];
            while (System.currentTimeMillis() < end && !s.isClosed()) {
                if (System.currentTimeMillis() >= nextAsk) {
                    for (InetAddress t : targets) {
                        try { s.send(new DatagramPacket(QUERY, QUERY.length, t, DISCOVERY_PORT)); } catch (Exception e) { /* refused */ }
                    }
                    nextAsk = System.currentTimeMillis() + 500;
                }
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                try { s.receive(p); } catch (Exception e) { continue; }
                String text = new String(buf, 0, p.getLength(), StandardCharsets.UTF_8);
                if (!text.startsWith(ANSWER)) continue;
                try {
                    JSONObject info = new JSONObject(text.substring(ANSWER.length()));
                    String ip = p.getAddress().getHostAddress();
                    int gp = info.optInt("p", GAME_PORT);
                    if (!seen.add(ip + ":" + gp)) continue;
                    JSONObject found = new JSONObject();
                    found.put("ip", ip);
                    found.put("port", gp);
                    found.put("name", info.optString("n", ""));
                    found.put("players", info.optInt("c", 1));
                    emit("found", found.toString(), null);
                } catch (Exception e) { /* not ours */ }
            }
            s.close();
            if (scanner == s) scanner = null;
            if (discovery == null && multicast != null) multicast.release();
            emit("scandone", null, null);
        }, "aa-lan-scan").start();
    }

    @JavascriptInterface
    public void join() {
        stop();
        new Thread(() -> {
            try {
                game = new DatagramSocket(0);
            } catch (SocketException e) {
                emit("error", "Couldn't open a network port.", null);
                return;
            }
            readLoop(game, false);
            emit("ready", null, null);
        }, "aa-lan-join").start();
    }

    @JavascriptInterface
    public void send(String ip, String p, String base64) {
        final DatagramSocket s = game;
        if (s == null || ip == null || !ip.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return;
        final int to;
        try { to = Integer.parseInt(p); } catch (NumberFormatException e) { return; }
        if (to <= 0 || to > 65535) return;
        try {
            byte[] bytes = Base64.decode(base64, Base64.NO_WRAP);
            s.send(new DatagramPacket(bytes, bytes.length, InetAddress.getByName(ip), to));
        } catch (Exception e) {
            // lost, as UDP would lose it
        }
    }

    @JavascriptInterface
    public void stop() {
        if (game != null) { game.close(); game = null; }
        if (discovery != null) { discovery.close(); discovery = null; }
        if (scanner != null) { scanner.close(); scanner = null; }
        if (multicast != null && multicast.isHeld()) multicast.release();
    }
}
