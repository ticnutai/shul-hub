package com.ticnutai.boardremote;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * The board remote (17.12.2026): every key of the box's remote on the phone, a live picture of the TV's screen
 * that is touched like the screen itself, typing, and the board's own buttons (the board back, the guard paused,
 * a restart). It speaks to the box directly (BoxLink) - over the private network from anywhere, or over the same
 * Wi-Fi - because the box refuses a phone as a Bluetooth keyboard (tried on the Xiaomi box the same evening).
 */
public class MainActivity extends Activity {

    private static final String BOARD = "com.ticnutai.bsr3synagogue.tv";
    private static final int BG = Color.parseColor("#0E1A2B");
    private static final int KEY = Color.parseColor("#1C3D63");
    private static final int KEY_DOWN = Color.parseColor("#2B5A8E");
    private static final int GOLD = Color.parseColor("#D4AF37");
    private static final int TEXT = Color.parseColor("#F5F1E6");
    private static final int DIM = Color.parseColor("#9FB3C8");

    private final Handler main = new Handler(Looper.getMainLooper());
    private BoxLink link;
    private SharedPreferences prefs;
    private final List<String[]> boxes = new ArrayList<>();
    private Spinner boxPicker;
    private TextView state;
    private ImageView screen;
    private TextView screenNote;
    private boolean live = true;
    private boolean resumed = false;
    private boolean pictureInFlight = false;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        prefs = getSharedPreferences("remote", MODE_PRIVATE);
        link = new BoxLink(getFilesDir(), (text, ok) -> {
            state.setText(text);
            state.setTextColor(ok ? Color.parseColor("#7DDB8E") : Color.parseColor("#F2B8A0"));
        });
        loadBoxes();
        setContentView(build());
        int chosen = Math.min(prefs.getInt("chosen", 0), boxes.size() - 1);
        boxPicker.setSelection(Math.max(chosen, 0));
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        pictureLoop();
    }

    @Override
    protected void onPause() {
        super.onPause();
        resumed = false;
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        link.close();
    }

    // ---- the boxes ----

    private void loadBoxes() {
        boxes.clear();
        try {
            JSONArray a = new JSONArray(prefs.getString("boxes", "[]"));
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.getJSONObject(i);
                boxes.add(new String[] {o.getString("name"), o.getString("address")});
            }
        } catch (Exception ignored) {
            boxes.clear();
        }
        if (boxes.isEmpty()) {
            // The Xiaomi box of Netiv Meir, on the private network (17.12.2026).
            boxes.add(new String[] {"נתיב מאיר (שיאומי)", "100.76.232.41:5555"});
            saveBoxes();
        }
    }

    private void saveBoxes() {
        JSONArray a = new JSONArray();
        try {
            for (String[] b : boxes) a.put(new JSONObject().put("name", b[0]).put("address", b[1]));
        } catch (Exception ignored) {
            // nothing to save
        }
        prefs.edit().putString("boxes", a.toString()).apply();
    }

    private List<String> boxNames() {
        List<String> names = new ArrayList<>();
        for (String[] b : boxes) names.add(b[0]);
        return names;
    }

    private void refreshPicker(int select) {
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, boxNames());
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        boxPicker.setAdapter(adapter);
        boxPicker.setSelection(Math.max(0, Math.min(select, boxes.size() - 1)));
    }

    private void addBox() {
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(dp(20), dp(8), dp(20), 0);
        EditText name = new EditText(this);
        name.setHint("שם (למשל: אפי קפיטל)");
        EditText address = new EditText(this);
        address.setHint("כתובת (למשל: 100.76.232.41:5555)");
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setTextDirection(View.TEXT_DIRECTION_LTR);
        form.addView(name);
        form.addView(address);
        new AlertDialog.Builder(this)
            .setTitle("הוספת קופסה")
            .setView(form)
            .setPositiveButton("הוספה", (d, w) -> {
                String n = name.getText().toString().trim(), a = address.getText().toString().trim();
                if (n.isEmpty() || a.isEmpty()) return;
                boxes.add(new String[] {n, a});
                saveBoxes();
                refreshPicker(boxes.size() - 1);
            })
            .setNegativeButton("ביטול", null)
            .show();
    }

    private void removeBox() {
        int i = boxPicker.getSelectedItemPosition();
        if (i < 0 || i >= boxes.size() || boxes.size() == 1) {
            toast("זו הקופסה היחידה ברשימה");
            return;
        }
        new AlertDialog.Builder(this)
            .setTitle("להסיר את \"" + boxes.get(i)[0] + "\" מהרשימה?")
            .setPositiveButton("הסרה", (d, w) -> {
                boxes.remove(i);
                saveBoxes();
                refreshPicker(0);
            })
            .setNegativeButton("ביטול", null)
            .show();
    }

    // ---- the screen ----

    private void pictureLoop() {
        if (!resumed || !live || pictureInFlight) return;
        pictureInFlight = true;
        link.picture(b -> {
            pictureInFlight = false;
            if (b != null) {
                screen.setImageBitmap(b);
                screenNote.setVisibility(View.GONE);
            }
            main.postDelayed(this::pictureLoop, b == null ? 3000 : 700);
        });
    }

    /** A touch on the picture is a touch on the TV's screen, at the same place. */
    private boolean touchScreen(View v, MotionEvent e) {
        if (e.getAction() != MotionEvent.ACTION_UP) return true;
        float fx = e.getX() / v.getWidth(), fy = e.getY() / v.getHeight();
        int x = Math.round(fx * link.screenWidth()), y = Math.round(fy * link.screenHeight());
        v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
        link.run("input tap " + x + " " + y);
        return true;
    }

    // ---- the keys ----

    private void key(String code) {
        link.run("input keyevent " + code);
    }

    private void sendText(EditText field) {
        String text = field.getText().toString();
        if (text.isEmpty()) return;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c < 32 || c > 126) {
                toast("אפשר להקליד כאן רק אותיות באנגלית, מספרים וסימנים");
                return;
            }
        }
        // `input text` reads %s as a space; the whole text in single quotes, a quote inside closed and reopened.
        String arg = text.replace(" ", "%s").replace("'", "'\\''");
        link.run("input text '" + arg + "'");
        field.setText("");
    }

    private void pauseGuard(int minutes) {
        link.run("am broadcast -n " + BOARD + "/.GuardPause -a " + BOARD + ".GUARD_PAUSE --ei minutes " + minutes);
        toast(minutes > 0 ? "הלוח לא יקפוץ לבד למשך " + minutes + " דקות" : "הלוח חוזר לקפוץ לבד מעל כל דבר");
    }

    private void restart() {
        new AlertDialog.Builder(this)
            .setTitle("להפעיל מחדש את הקופסה?")
            .setMessage("המסך יהיה כבוי כדקה, ואז הלוח יעלה לבד.")
            .setPositiveButton("הפעלה מחדש", (d, w) -> link.run("reboot"))
            .setNegativeButton("ביטול", null)
            .show();
    }

    private void whatIsOn() {
        link.ask("dumpsys activity activities | grep -m1 topResumedActivity; dumpsys power | grep -m1 mWakefulness=", out -> {
            if (out == null) return;
            String what = out.contains(BOARD) ? "הלוח" : out.contains("settings") ? "ההגדרות של הקופסה"
                : out.contains("launcher") ? "מסך הבית של גוגל" : out.contains("youtube") ? "יוטיוב" : "אפליקציה אחרת";
            boolean asleep = out.contains("Asleep") || out.contains("Dozing");
            toast(asleep ? "הקופסה ישנה (המסך כבוי)" : "על המסך: " + what);
        });
    }

    // ---- the layout ----

    private View build() {
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(BG);
        scroll.setFillViewport(true);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        col.setPadding(dp(14), dp(14), dp(14), dp(24));
        scroll.addView(col);
        // The phone draws behind its clock line and its buttons line: the remote starts below the one and ends above the other.
        scroll.setOnApplyWindowInsetsListener((v, insets) -> {
            int top, bottom;
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.ime());
                top = bars.top;
                bottom = bars.bottom;
            } else {
                top = insets.getSystemWindowInsetTop();
                bottom = insets.getSystemWindowInsetBottom();
            }
            col.setPadding(dp(14), top + dp(10), dp(14), bottom + dp(24));
            return insets;
        });

        TextView title = new TextView(this);
        title.setText("שלט ללוח");
        title.setTextColor(GOLD);
        title.setTextSize(24);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        col.addView(title);

        // The box, and the line's state.
        LinearLayout pick = row();
        boxPicker = new Spinner(this);
        boxPicker.setBackgroundColor(KEY);
        boxPicker.setPopupBackgroundDrawable(new GradientDrawable() {{ setColor(KEY); }});
        refreshPicker(0);
        boxPicker.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                if (view instanceof TextView) ((TextView) view).setTextColor(TEXT);
                prefs.edit().putInt("chosen", position).apply();
                link.target(boxes.get(position)[1]);
                screenNote.setVisibility(View.VISIBLE);
            }

            @Override
            public void onNothingSelected(AdapterView<?> parent) {}
        });
        pick.addView(boxPicker, new LinearLayout.LayoutParams(0, dp(48), 1f));
        pick.addView(small("+", v -> addBox()), new LinearLayout.LayoutParams(dp(48), dp(48)));
        pick.addView(small("−", v -> removeBox()), new LinearLayout.LayoutParams(dp(48), dp(48)));
        col.addView(pick);

        state = new TextView(this);
        state.setTextColor(DIM);
        state.setTextSize(13);
        state.setPadding(0, dp(6), 0, dp(6));
        col.addView(state);

        // The TV's screen.
        FrameLayout frame = new FrameLayout(this);
        frame.setBackground(rounded(Color.BLACK, dp(10)));
        frame.setClipToOutline(true);
        screen = new ImageView(this);
        screen.setScaleType(ImageView.ScaleType.FIT_XY);
        screen.setOnTouchListener(this::touchScreen);
        frame.addView(screen, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        screenNote = new TextView(this);
        screenNote.setText("כאן תופיע תמונה חיה של מסך הטלוויזיה.\nנגיעה בתמונה = נגיעה במסך.");
        screenNote.setTextColor(DIM);
        screenNote.setGravity(Gravity.CENTER);
        frame.addView(screenNote, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        int width = getResources().getDisplayMetrics().widthPixels - dp(28);
        col.addView(frame, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, width * 9 / 16));

        LinearLayout liveRow = row();
        Button liveButton = small("עצירת התמונה", null);
        liveButton.setOnClickListener(v -> {
            live = !live;
            liveButton.setText(live ? "עצירת התמונה" : "הפעלת התמונה");
            if (live) pictureLoop();
        });
        liveRow.addView(liveButton, weight());
        liveRow.addView(small("מה על המסך?", v -> whatIsOn()), weight());
        col.addView(liveRow);

        // Power, home, back, menu.
        LinearLayout top = row();
        top.addView(keyButton("הדלקה", "KEYCODE_WAKEUP", false), weight());
        top.addView(keyButton("⌂ בית", "KEYCODE_HOME", false), weight());
        top.addView(keyButton("↩ חזרה", "KEYCODE_BACK", false), weight());
        top.addView(keyButton("☰ תפריט", "KEYCODE_MENU", false), weight());
        col.addView(top);

        // The ring: arrows and OK. The arrows keep going while held.
        LinearLayout ring = new LinearLayout(this);
        ring.setOrientation(LinearLayout.VERTICAL);
        ring.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);
        ring.setGravity(Gravity.CENTER_HORIZONTAL);
        ring.setPadding(0, dp(10), 0, dp(10));
        int cell = dp(78);
        ring.addView(ringRow(null, keyButton("▲", "KEYCODE_DPAD_UP", true), null, cell));
        Button ok = keyButton("אישור", "KEYCODE_DPAD_CENTER", false);
        ok.setBackground(rounded(GOLD, cell / 2));
        ok.setTextColor(BG);
        ring.addView(ringRow(keyButton("◀", "KEYCODE_DPAD_LEFT", true), ok, keyButton("▶", "KEYCODE_DPAD_RIGHT", true), cell));
        ring.addView(ringRow(null, keyButton("▼", "KEYCODE_DPAD_DOWN", true), null, cell));
        col.addView(ring);

        // The volume.
        LinearLayout volume = row();
        volume.addView(keyButton("🔉 −", "KEYCODE_VOLUME_DOWN", true), weight());
        volume.addView(keyButton("🔇 השתקה", "KEYCODE_VOLUME_MUTE", false), weight());
        volume.addView(keyButton("🔊 +", "KEYCODE_VOLUME_UP", true), weight());
        col.addView(volume);

        // Typing.
        LinearLayout typing = row();
        EditText field = new EditText(this);
        field.setHint("הקלדה לטלוויזיה (אנגלית ומספרים)");
        field.setHintTextColor(DIM);
        field.setTextColor(TEXT);
        field.setSingleLine(true);
        field.setTextDirection(View.TEXT_DIRECTION_LTR);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD);
        field.setBackground(rounded(KEY, dp(8)));
        field.setPadding(dp(10), 0, dp(10), 0);
        typing.addView(field, new LinearLayout.LayoutParams(0, dp(48), 2f));
        typing.addView(small("שליחה", v -> sendText(field)), weight());
        col.addView(typing);
        LinearLayout edit = row();
        edit.addView(keyButton("⌫ מחיקה", "KEYCODE_DEL", true), weight());
        edit.addView(keyButton("↵ אנטר", "KEYCODE_ENTER", false), weight());
        col.addView(edit);

        // The board's own buttons.
        TextView boardTitle = new TextView(this);
        boardTitle.setText("הלוח");
        boardTitle.setTextColor(GOLD);
        boardTitle.setTextSize(16);
        boardTitle.setTypeface(Typeface.DEFAULT_BOLD);
        boardTitle.setPadding(0, dp(16), 0, dp(4));
        col.addView(boardTitle);
        LinearLayout board1 = row();
        board1.addView(small("החזרת הלוח למסך", v -> link.run("input keyevent KEYCODE_WAKEUP; am start -n " + BOARD + "/.MainActivity")), weight());
        board1.addView(small("ההגדרות של הקופסה", v -> {
            pauseGuard(30);
            link.run("am start -a android.settings.SETTINGS");
        }), weight());
        col.addView(board1);
        LinearLayout board2 = row();
        board2.addView(small("השהיית הקפיצה של הלוח (30 דק')", v -> pauseGuard(30)), weight());
        board2.addView(small("הלוח קופץ שוב", v -> pauseGuard(0)), weight());
        col.addView(board2);
        LinearLayout board3 = row();
        board3.addView(small("הפעלה מחדש של הקופסה", v -> restart()), weight());
        col.addView(board3);

        TextView note = new TextView(this);
        note.setText("עובד מכל מקום כשהרשת הפרטית דלוקה בטלפון, או כשהטלפון על אותה רשת עם הקופסה. "
            + "הלוח חוזר לבד למסך אחרי עשר שניות - לפני שנכנסים להגדרות, להשהות את הקפיצה שלו.");
        note.setTextColor(DIM);
        note.setTextSize(12);
        note.setPadding(0, dp(14), 0, 0);
        col.addView(note);
        return scroll;
    }

    private LinearLayout ringRow(View left, View middle, View right, int cell) {
        LinearLayout r = new LinearLayout(this);
        r.setGravity(Gravity.CENTER);
        for (View v : new View[] {left, middle, right}) {
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(cell, cell);
            lp.setMargins(dp(4), dp(4), dp(4), dp(4));
            r.addView(v != null ? v : new View(this), lp);
        }
        return r;
    }

    /** A key of the remote; `repeats`: held down, it keeps going (arrows, volume, delete). */
    private Button keyButton(String label, String code, boolean repeats) {
        Button b = small(label, null);
        b.setTextSize(label.length() <= 2 ? 26 : 15);
        Runnable[] again = new Runnable[1];
        again[0] = () -> {
            key(code);
            main.postDelayed(again[0], 140);
        };
        b.setOnTouchListener((v, e) -> {
            switch (e.getAction()) {
                case MotionEvent.ACTION_DOWN:
                    v.setPressed(true);
                    v.getBackground().setTint(KEY_DOWN);
                    v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
                    key(code);
                    if (repeats) main.postDelayed(again[0], 450);
                    return true;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    v.setPressed(false);
                    v.getBackground().setTintList(null);
                    main.removeCallbacks(again[0]);
                    return true;
                default:
                    return true;
            }
        });
        return b;
    }

    private Button small(String label, View.OnClickListener click) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextColor(TEXT);
        b.setTextSize(14);
        b.setBackground(rounded(KEY, dp(12)));
        b.setPadding(dp(6), 0, dp(6), 0);
        if (click != null) {
            b.setOnClickListener(v -> {
                v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
                click.onClick(v);
            });
        }
        return b;
    }

    private LinearLayout row() {
        LinearLayout r = new LinearLayout(this);
        r.setOrientation(LinearLayout.HORIZONTAL);
        r.setPadding(0, dp(4), 0, dp(4));
        return r;
    }

    private LinearLayout.LayoutParams weight() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, dp(52), 1f);
        lp.setMargins(dp(4), 0, dp(4), 0);
        return lp;
    }

    private GradientDrawable rounded(int color, int radius) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(radius);
        return g;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show();
    }
}
