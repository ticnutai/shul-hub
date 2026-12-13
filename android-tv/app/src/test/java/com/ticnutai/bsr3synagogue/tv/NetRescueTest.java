package com.ticnutai.bsr3synagogue.tv;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class NetRescueTest {

    private static final String LIST = "Network Id      SSID                         Security type\n"
        + "0      AndroidWifi                  open\n"
        + "3      בית הכנסת אפי                 wpa2-psk\n";

    @Test
    public void findsSavedNetworks() {
        assertTrue(NetRescue.isSaved(LIST, "AndroidWifi"));
        assertTrue(NetRescue.isSaved(LIST, "בית הכנסת אפי"));
    }

    @Test
    public void doesNotMistakeAPrefixOrTheHeader() {
        assertFalse(NetRescue.isSaved(LIST, "Android"));
        assertFalse(NetRescue.isSaved(LIST, "SSID"));
        assertFalse(NetRescue.isSaved("", "AndroidWifi"));
    }
}
