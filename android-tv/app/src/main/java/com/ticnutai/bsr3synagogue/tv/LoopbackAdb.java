package com.ticnutai.bsr3synagogue.tv;

import android.content.Context;
import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;

/**
 * The box's own command line, reached from inside the app.
 *
 * An app cannot wake the box, switch another app off, restart the box or press
 * a key - Android gives those to the debugging service (adbd) and to nobody
 * else. That service listens on the box itself (port 5555, the same one a
 * computer on the synagogue's network connects to), so the app connects to it
 * as such a computer would: over the box's own loopback, with a key of its
 * own, which a person approves once on the screen ("always allow").
 *
 * This is the wire protocol of ADB and no more of it than a shell command
 * needs: CNXN, AUTH (the token signed; the public key offered once), OPEN
 * "shell:", WRTE/OKAY, CLSE.
 */
final class LoopbackAdb implements Closeable {

    private static final int A_CNXN = 0x4e584e43;
    private static final int A_AUTH = 0x48545541;
    private static final int A_OPEN = 0x4e45504f;
    private static final int A_OKAY = 0x59414b4f;
    private static final int A_CLSE = 0x45534c43;
    private static final int A_WRTE = 0x45545257;
    private static final int VERSION = 0x01000000;
    private static final int MAX_PAYLOAD = 256 * 1024;
    private static final int AUTH_TOKEN = 1, AUTH_SIGNATURE = 2, AUTH_PUBLIC_KEY = 3;
    /** SHA-1's DigestInfo: adbd checks the signature as one over a SHA-1 digest, and the token is that "digest". */
    private static final byte[] SHA1_PREFIX = {
        0x30, 0x21, 0x30, 0x09, 0x06, 0x05, 0x2b, 0x0e, 0x03, 0x02, 0x1a, 0x05, 0x00, 0x04, 0x14,
    };
    static final int MAX_OUTPUT = 60_000;

    /** The box has not been told to trust this app's key yet: somebody has to press "allow" on its screen. */
    static final class NotAllowed extends Exception {
        NotAllowed() { super("the box has not allowed the board's key yet"); }
    }

    private final Socket socket = new Socket();
    private DataInputStream in;
    private OutputStream out;
    private int nextLocal = 1;

    private static final class Message {
        int command, arg0, arg1;
        byte[] data = new byte[0];
    }

    /* -------------------------------------------------------------- key -- */

    private static KeyPair keys(Context c) throws Exception {
        File priv = new File(c.getFilesDir(), "box-shell.key");
        File pub = new File(c.getFilesDir(), "box-shell.pub");
        KeyFactory factory = KeyFactory.getInstance("RSA");
        if (priv.exists() && pub.exists()) {
            return new KeyPair(
                factory.generatePublic(new X509EncodedKeySpec(read(pub))),
                factory.generatePrivate(new PKCS8EncodedKeySpec(read(priv))));
        }
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        KeyPair pair = generator.generateKeyPair();
        write(priv, pair.getPrivate().getEncoded());
        write(pub, pair.getPublic().getEncoded());
        return pair;
    }

    private static byte[] read(File f) throws Exception {
        byte[] bytes = new byte[(int) f.length()];
        try (DataInputStream s = new DataInputStream(new FileInputStream(f))) {
            s.readFully(bytes);
        }
        return bytes;
    }

    private static void write(File f, byte[] bytes) throws Exception {
        try (OutputStream s = new FileOutputStream(f)) {
            s.write(bytes);
        }
    }

    /** The public key as adbd reads it: the modulus, and two numbers worked out from it, in words from the low end. */
    static byte[] adbPublicKey(RSAPublicKey key, String name) {
        BigInteger n = key.getModulus();
        BigInteger r32 = BigInteger.ONE.shiftLeft(32);
        BigInteger n0inv = r32.subtract(n.mod(r32).modInverse(r32));
        BigInteger rr = BigInteger.ONE.shiftLeft(2048 * 2).mod(n);
        ByteBuffer b = ByteBuffer.allocate(4 + 4 + 256 + 256 + 4).order(ByteOrder.LITTLE_ENDIAN);
        b.putInt(64);
        b.putInt(n0inv.intValue());
        b.put(littleEndian(n, 256));
        b.put(littleEndian(rr, 256));
        b.putInt(key.getPublicExponent().intValue());
        String text = Base64.encodeToString(b.array(), Base64.NO_WRAP) + " " + name;
        byte[] ascii = text.getBytes(StandardCharsets.US_ASCII);
        byte[] withNull = new byte[ascii.length + 1];
        System.arraycopy(ascii, 0, withNull, 0, ascii.length);
        return withNull;
    }

    private static byte[] littleEndian(BigInteger v, int size) {
        byte[] big = v.toByteArray();
        byte[] out = new byte[size];
        for (int i = 0; i < size; i++) {
            int from = big.length - 1 - i;
            out[i] = from >= 0 ? big[from] : 0;
        }
        return out;
    }

    private static byte[] sign(PrivateKey key, byte[] token) throws Exception {
        Signature s = Signature.getInstance("NONEwithRSA");
        s.initSign(key);
        s.update(SHA1_PREFIX);
        s.update(token);
        return s.sign();
    }

    /* ------------------------------------------------------------- wire -- */

    private void send(int command, int arg0, int arg1, byte[] data) throws Exception {
        int sum = 0;
        for (byte b : data) sum += b & 0xff;
        ByteBuffer head = ByteBuffer.allocate(24).order(ByteOrder.LITTLE_ENDIAN);
        head.putInt(command).putInt(arg0).putInt(arg1).putInt(data.length).putInt(sum).putInt(~command);
        out.write(head.array());
        if (data.length > 0) out.write(data);
        out.flush();
    }

    private Message receive() throws Exception {
        byte[] head = new byte[24];
        in.readFully(head);
        ByteBuffer b = ByteBuffer.wrap(head).order(ByteOrder.LITTLE_ENDIAN);
        Message m = new Message();
        m.command = b.getInt();
        m.arg0 = b.getInt();
        m.arg1 = b.getInt();
        int length = b.getInt();
        if (length < 0 || length > MAX_PAYLOAD * 4) throw new Exception("bad message from the box");
        m.data = new byte[length];
        in.readFully(m.data);
        return m;
    }

    /**
     * Connects and proves who the app is. `waitForAllowMs`: how long to wait
     * for a person to press "allow" when the box does not know the key yet
     * (0 - not at all: NotAllowed at once).
     */
    static LoopbackAdb connect(Context context, int waitForAllowMs) throws Exception {
        KeyPair pair = keys(context.getApplicationContext());
        LoopbackAdb adb = new LoopbackAdb();
        try {
            adb.socket.connect(new InetSocketAddress("127.0.0.1", 5555), 5_000);
            adb.socket.setSoTimeout(10_000);
            adb.in = new DataInputStream(adb.socket.getInputStream());
            adb.out = adb.socket.getOutputStream();
            adb.send(A_CNXN, VERSION, MAX_PAYLOAD, "host::\0".getBytes(StandardCharsets.US_ASCII));
            boolean signed = false;
            while (true) {
                Message m = adb.receive();
                if (m.command == A_CNXN) return adb;
                if (m.command != A_AUTH || m.arg0 != AUTH_TOKEN) throw new Exception("the box answered with something else");
                if (!signed) {
                    signed = true;
                    adb.send(A_AUTH, AUTH_SIGNATURE, 0, sign(pair.getPrivate(), m.data));
                    continue;
                }
                // The signature was not enough: the box does not know this key. Offered, for a person to allow.
                if (waitForAllowMs <= 0) throw new NotAllowed();
                adb.send(A_AUTH, AUTH_PUBLIC_KEY, 0, adbPublicKey((RSAPublicKey) pair.getPublic(), "shul-board@box"));
                adb.socket.setSoTimeout(waitForAllowMs);
                Message answer;
                try {
                    answer = adb.receive();
                } catch (java.net.SocketTimeoutException e) {
                    throw new NotAllowed();
                }
                if (answer.command == A_CNXN) return adb;
                throw new NotAllowed();
            }
        } catch (Exception e) {
            adb.close();
            throw e;
        }
    }

    /** Runs one command line and gives back what it printed (both streams, as a terminal shows them). */
    String shell(String command, int timeoutMs) throws Exception {
        int local = nextLocal++;
        socket.setSoTimeout(timeoutMs);
        send(A_OPEN, local, 0, ("shell:" + command + "\0").getBytes(StandardCharsets.UTF_8));
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        int remote = 0;
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (true) {
            if (System.currentTimeMillis() > deadline) throw new Exception("the command did not finish in time");
            Message m = receive();
            if (m.arg1 != local && m.command != A_CLSE) continue;
            if (m.command == A_OKAY) {
                remote = m.arg0;
            } else if (m.command == A_WRTE) {
                remote = m.arg0;
                if (output.size() < MAX_OUTPUT) output.write(m.data, 0, Math.min(m.data.length, MAX_OUTPUT - output.size()));
                send(A_OKAY, local, remote, new byte[0]);
            } else if (m.command == A_CLSE) {
                if (m.arg1 != local && m.arg1 != 0) continue;
                try {
                    send(A_CLSE, local, m.arg0, new byte[0]);
                } catch (Exception ignored) {
                    // The box closed first; the answer is whole all the same.
                }
                return new String(output.toByteArray(), StandardCharsets.UTF_8);
            }
        }
    }

    @Override
    public void close() {
        try {
            socket.close();
        } catch (Exception ignored) {
            // Closed already.
        }
    }

    /** For the tests of the key's form: the same reading a stream gives. */
    static byte[] readAll(InputStream s) throws Exception {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int n;
        while ((n = s.read(buffer)) > 0) o.write(buffer, 0, n);
        return o.toByteArray();
    }
}
