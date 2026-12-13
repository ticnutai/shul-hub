package com.ticnutai.bsr3synagogue.tv;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.nio.charset.StandardCharsets;

import org.junit.Test;

public class UsbWifiTest {

    private static byte[] utf8(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }

    @Test
    public void twoPlainLines() {
        assertArrayEquals(new String[] {"Netiv-Meir", "12345678"}, UsbWifi.parse(utf8("Netiv-Meir\r\n12345678\r\n")));
    }

    @Test
    public void hebrewLabelsAndBlankLines() {
        assertArrayEquals(new String[] {"בית הכנסת", "abc def 99"},
            UsbWifi.parse(utf8("\n שם הרשת: בית הכנסת \n\nסיסמה: abc def 99\n")));
    }

    @Test
    public void labelsInAnyOrder() {
        assertArrayEquals(new String[] {"Home", "pa:ss=word"}, UsbWifi.parse(utf8("password=pa:ss=word\nSSID: Home")));
    }

    @Test
    public void openNetworkHasNoPassword() {
        assertArrayEquals(new String[] {"Guest", ""}, UsbWifi.parse(utf8("Guest")));
    }

    @Test
    public void notepadUtf8WithMark() {
        byte[] body = utf8("רשת\n87654321");
        byte[] raw = new byte[body.length + 3];
        raw[0] = (byte) 0xef;
        raw[1] = (byte) 0xbb;
        raw[2] = (byte) 0xbf;
        System.arraycopy(body, 0, raw, 3, body.length);
        assertArrayEquals(new String[] {"רשת", "87654321"}, UsbWifi.parse(raw));
    }

    @Test
    public void notepadUnicode() {
        byte[] body = "Office\r\nsecret-pass".getBytes(StandardCharsets.UTF_16LE);
        byte[] raw = new byte[body.length + 2];
        raw[0] = (byte) 0xff;
        raw[1] = (byte) 0xfe;
        System.arraycopy(body, 0, raw, 2, body.length);
        assertArrayEquals(new String[] {"Office", "secret-pass"}, UsbWifi.parse(raw));
    }

    @Test
    public void emptyFile() {
        assertNull(UsbWifi.parse(new byte[0]));
        assertNull(UsbWifi.parse(utf8("\n  \n")));
        assertNull(UsbWifi.parse(null));
    }

    @Test
    public void quotingKeepsOddCharacters() {
        assertEquals("'it'\\''s $x'", UsbWifi.quoted("it's $x"));
    }
}
