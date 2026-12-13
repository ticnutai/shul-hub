package com.ticnutai.bsr3synagogue.tv;

import android.app.Activity;
import android.app.Dialog;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * The box's own code, typed on the remote, that opens the box's settings (13.12.2026).
 *
 * Checked here, in the app, against a code the app carries: with no internet, with the board's page stuck or
 * not loaded at all, it still opens. The gabbai: the code must open the box "גם אם אין אינטרנט", through the
 * remote. Reached by Back five times quickly (a remote with no digits - most of them), or by typing the six
 * digits anywhere on a remote that has them. Up and down change a digit, the sides move between them, OK at
 * the end; Back closes.
 */
final class CodeGate {
    private CodeGate() {}

    /** The code. Six digits; the same one is in the board's menu (src/tv/ScreenMenu.tsx, OFFLINE_CODE). */
    static final String CODE = "543211";

    /** A box left with the code half-typed closes it by itself. */
    private static final long IDLE_MS = 60_000L;
    private static final int MAX_TRIES = 3;

    private static Dialog shown;

    /** True when the last six digits typed, within ten seconds, are the code. */
    private static final StringBuilder typed = new StringBuilder();
    private static long typedAt = 0L;

    static boolean typedDigit(int digit) {
        long now = SystemClock.elapsedRealtime();
        if (now - typedAt > 10_000L) typed.setLength(0);
        typedAt = now;
        typed.append(digit);
        if (typed.length() > CODE.length()) typed.delete(0, typed.length() - CODE.length());
        if (CODE.contentEquals(typed)) {
            typed.setLength(0);
            return true;
        }
        return false;
    }

    static boolean isShown() {
        return shown != null && shown.isShowing();
    }

    /** What the right code opens: the box's settings, the guard letting them be for a quarter of an hour. */
    static void openSettings(Activity a, String how) {
        BoardGuard.pause(a, 15);
        BoxJournal.note(a, "info", "box-guard", how + ": ההגדרות של הקופסה נפתחו, והשומר מניח להן רבע שעה", null, 0);
        Intent settings = new Intent(android.provider.Settings.ACTION_SETTINGS);
        settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        a.startActivity(settings);
    }

    static void ask(final Activity a) {
        if (isShown() || a.isFinishing()) return;
        final int[] digits = new int[CODE.length()];
        final int[] at = {0};
        final int[] tries = {0};
        final Handler h = new Handler(Looper.getMainLooper());

        LinearLayout card = new LinearLayout(a);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER_HORIZONTAL);
        int pad = dp(a, 28);
        card.setPadding(pad, pad, pad, pad);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#F2101A2E"));
        bg.setCornerRadius(dp(a, 18));
        card.setBackground(bg);

        card.addView(text(a, "קוד הקופסה", 30, Color.WHITE));
        final TextView status = text(a, "", 20, Color.parseColor("#FF8A80"));
        status.setVisibility(View.GONE);
        card.addView(status);

        LinearLayout row = new LinearLayout(a);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setLayoutDirection(View.LAYOUT_DIRECTION_LTR); // digits read left to right, as numbers do
        row.setGravity(Gravity.CENTER);
        final TextView[] cells = new TextView[digits.length];
        for (int i = 0; i < cells.length; i++) {
            TextView cell = text(a, "0", 44, Color.WHITE);
            cell.setWidth(dp(a, 64));
            cell.setHeight(dp(a, 80));
            cell.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            lp.setMargins(dp(a, 6), dp(a, 18), dp(a, 6), dp(a, 18));
            row.addView(cell, lp);
            cells[i] = cell;
        }
        card.addView(row);
        card.addView(text(a, "חיצים למעלה ולמטה משנים ספרה · לצדדים עוברים · אישור בסוף · חזור לסגירה", 18, Color.parseColor("#B0BEC5")));

        final Runnable paint = new Runnable() {
            @Override
            public void run() {
                for (int i = 0; i < cells.length; i++) {
                    cells[i].setText(String.valueOf(digits[i]));
                    GradientDrawable c = new GradientDrawable();
                    c.setCornerRadius(dp(a, 10));
                    c.setColor(i == at[0] ? Color.parseColor("#1E88E5") : Color.parseColor("#263238"));
                    cells[i].setBackground(c);
                }
            }
        };
        paint.run();

        final Dialog d = new Dialog(a);
        d.setContentView(card);
        d.setCancelable(true);
        if (d.getWindow() != null) d.getWindow().setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));

        final Runnable close = new Runnable() {
            @Override
            public void run() {
                try { d.dismiss(); } catch (Throwable ignored) { }
            }
        };
        final Runnable idle = new Runnable() {
            @Override
            public void run() {
                close.run();
            }
        };

        final Runnable check = new Runnable() {
            @Override
            public void run() {
                StringBuilder s = new StringBuilder();
                for (int x : digits) s.append(x);
                if (CODE.contentEquals(s)) {
                    close.run();
                    openSettings(a, "קוד הקופסה הוקלד בשלט");
                    return;
                }
                tries[0] += 1;
                BoxJournal.note(a, "warn", "box-guard", "קוד שגוי הוקלד בשלט (ניסיון " + tries[0] + ")", null, 0);
                if (tries[0] >= MAX_TRIES) {
                    close.run();
                    return;
                }
                java.util.Arrays.fill(digits, 0);
                at[0] = 0;
                status.setText("הקוד שגוי, נסו שוב");
                status.setVisibility(View.VISIBLE);
                paint.run();
            }
        };

        d.setOnKeyListener(new android.content.DialogInterface.OnKeyListener() {
            @Override
            public boolean onKey(android.content.DialogInterface dialog, int keyCode, KeyEvent e) {
                if (e.getAction() != KeyEvent.ACTION_DOWN) return keyCode != KeyEvent.KEYCODE_BACK;
                h.removeCallbacks(idle);
                h.postDelayed(idle, IDLE_MS);
                int last = digits.length - 1;
                if (keyCode >= KeyEvent.KEYCODE_0 && keyCode <= KeyEvent.KEYCODE_9) {
                    if (e.getRepeatCount() > 0) return true;
                    digits[at[0]] = keyCode - KeyEvent.KEYCODE_0;
                    paint.run();
                    // The last digit typed: checked at once.
                    if (at[0] < last) {
                        at[0] += 1;
                        paint.run();
                    } else {
                        check.run();
                    }
                    return true;
                }
                switch (keyCode) {
                    case KeyEvent.KEYCODE_DPAD_UP:
                        digits[at[0]] = (digits[at[0]] + 1) % 10;
                        break;
                    case KeyEvent.KEYCODE_DPAD_DOWN:
                        digits[at[0]] = (digits[at[0]] + 9) % 10;
                        break;
                    case KeyEvent.KEYCODE_DPAD_RIGHT:
                        at[0] = Math.min(last, at[0] + 1);
                        break;
                    case KeyEvent.KEYCODE_DPAD_LEFT:
                        at[0] = Math.max(0, at[0] - 1);
                        break;
                    case KeyEvent.KEYCODE_DPAD_CENTER:
                    case KeyEvent.KEYCODE_ENTER:
                    case KeyEvent.KEYCODE_NUMPAD_ENTER:
                        if (e.getRepeatCount() > 0) return true;
                        if (at[0] < last) at[0] += 1;
                        else check.run();
                        break;
                    case KeyEvent.KEYCODE_BACK:
                        return false; // the dialog closes, as Back does
                    default:
                        return true;
                }
                paint.run();
                return true;
            }
        });
        d.setOnDismissListener(new android.content.DialogInterface.OnDismissListener() {
            @Override
            public void onDismiss(android.content.DialogInterface dialog) {
                h.removeCallbacks(idle);
                if (shown == d) shown = null;
            }
        });
        shown = d;
        d.show();
        h.postDelayed(idle, IDLE_MS);
    }

    private static TextView text(Activity a, String s, int sp, int color) {
        TextView t = new TextView(a);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    private static int dp(Activity a, int v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, a.getResources().getDisplayMetrics()));
    }
}
