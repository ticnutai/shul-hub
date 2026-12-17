package com.ticnutai.boardremote;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * The board remote (17.12.2026): the TV's screen as large as the phone allows (and, turned on its side, the
 * whole phone), the remote's ring and keys below it, typing, and the board's own buttons (the board back, its
 * jump over other screens paused, a restart). It speaks to the box directly (BoxLink) - over the private network
 * from anywhere, or over the same Wi-Fi - because the box refuses a phone as a Bluetooth keyboard.
 */
public class MainActivity extends Activity {

    private static final String BOARD = "com.ticnutai.bsr3synagogue.tv";
    private static final int BG = Color.parseColor("#0B1522");
    private static final int CARD = Color.parseColor("#14243A");
    private static final int KEY = Color.parseColor("#1D3352");
    private static final int GOLD = Color.parseColor("#E2BE55");
    private static final int TEXT = Color.parseColor("#EEF2F7");
    private static final int DIM = Color.parseColor("#8DA2BA");
    private static final int GOOD = Color.parseColor("#4CD38A");
    private static final int BAD = Color.parseColor("#F08A6E");

    private final Handler main = new Handler(Looper.getMainLooper());
    private BoxLink link;
    private SharedPreferences prefs;
    private final List<String[]> boxes = new ArrayList<>();
    private int chosen = 0;

    private boolean full = false;
    private boolean live = true;
    private boolean resumed = false;
    private boolean pictureInFlight = false;
    private Bitmap lastPicture;
    private String stateText = "";
    private boolean stateOk = false;

    // The views of the current layout (rebuilt when turning to the whole screen and back).
    private ImageView screen;
    private TextView screenNote;
    private TextView boxName;
    private TextView stateLine;
    private View stateDot;
    private ImageButton liveButton;
    private LinearLayout typing;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        prefs = getSharedPreferences("remote", MODE_PRIVATE);
        link = new BoxLink(getFilesDir(), (text, ok) -> {
            stateText = text;
            stateOk = ok;
            showState();
        });
        loadBoxes();
        chosen = Math.max(0, Math.min(prefs.getInt("chosen", 0), boxes.size() - 1));
        setContentView(buildPortrait());
        choose(chosen);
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

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (full) {
            setFull(false);
            return;
        }
        super.onBackPressed();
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

    private void choose(int i) {
        chosen = i;
        prefs.edit().putInt("chosen", i).apply();
        if (boxName != null) boxName.setText(boxes.get(i)[0]);
        lastPicture = null;
        if (screen != null) screen.setImageDrawable(null);
        if (screenNote != null) screenNote.setVisibility(View.VISIBLE);
        link.target(boxes.get(i)[1]);
    }

    private void boxMenu() {
        List<String> items = new ArrayList<>();
        for (String[] b : boxes) items.add(b[0]);
        items.add("＋ הוספת קופסה");
        if (boxes.size() > 1) items.add("הסרת \"" + boxes.get(chosen)[0] + "\" מהרשימה");
        new AlertDialog.Builder(this)
            .setTitle("בחירת קופסה")
            .setItems(items.toArray(new String[0]), (d, which) -> {
                if (which < boxes.size()) {
                    choose(which);
                } else if (which == boxes.size()) {
                    addBox();
                } else {
                    boxes.remove(chosen);
                    saveBoxes();
                    choose(0);
                }
            })
            .show();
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
                choose(boxes.size() - 1);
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
                lastPicture = b;
                if (screen != null) screen.setImageBitmap(b);
                if (screenNote != null) screenNote.setVisibility(View.GONE);
            }
            main.postDelayed(this::pictureLoop, b == null ? 3000 : 500);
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

    private void setFull(boolean on) {
        full = on;
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                if (on) {
                    c.hide(WindowInsets.Type.systemBars());
                    c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                } else {
                    c.show(WindowInsets.Type.systemBars());
                }
            }
        }
        setRequestedOrientation(on ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        setContentView(on ? buildFull() : buildPortrait());
        showState();
    }

    private void toggleLive() {
        live = !live;
        if (liveButton != null) liveButton.setImageResource(live ? R.drawable.ic_pause : R.drawable.ic_play);
        if (live) pictureLoop();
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

    private void boardBack() {
        link.run("input keyevent KEYCODE_WAKEUP; am start -n " + BOARD + "/.MainActivity");
        toast("הלוח חוזר למסך");
    }

    private void boxSettings() {
        pauseGuard(30);
        link.run("am start -a android.settings.SETTINGS");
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

    private void showState() {
        if (stateDot != null) stateDot.setBackground(oval(stateOk ? GOOD : BAD));
        if (stateLine != null) {
            stateLine.setText(stateOk ? "מחובר" : stateText.isEmpty() ? "לא מחובר" : stateText);
            stateLine.setTextColor(stateOk ? GOOD : BAD);
        }
    }

    // ---- the layouts ----

    private View buildPortrait() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BG);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int top, bottom;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                top = bars.top;
                bottom = bars.bottom;
            } else {
                top = insets.getSystemWindowInsetTop();
                bottom = insets.getSystemWindowInsetBottom();
            }
            v.setPadding(0, top, 0, bottom);
            return insets;
        });

        // The head: which box, and whether it answers.
        LinearLayout head = new LinearLayout(this);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.setPadding(dp(16), dp(10), dp(16), dp(10));
        LinearLayout who = new LinearLayout(this);
        who.setOrientation(LinearLayout.VERTICAL);
        TextView app = text("שלט ללוח", 12, GOLD, true);
        who.addView(app);
        LinearLayout nameRow = new LinearLayout(this);
        nameRow.setGravity(Gravity.CENTER_VERTICAL);
        boxName = text(boxes.get(chosen)[0], 19, TEXT, true);
        nameRow.addView(boxName);
        ImageView expand = new ImageView(this);
        expand.setImageResource(R.drawable.ic_expand);
        expand.setImageTintList(ColorStateList.valueOf(DIM));
        nameRow.addView(expand, new LinearLayout.LayoutParams(dp(22), dp(22)));
        who.addView(nameRow);
        who.setOnClickListener(v -> boxMenu());
        who.setBackground(ripple(Color.TRANSPARENT, dp(10)));
        head.addView(who, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        LinearLayout status = new LinearLayout(this);
        status.setGravity(Gravity.CENTER_VERTICAL);
        status.setPadding(dp(10), dp(5), dp(10), dp(5));
        status.setBackground(rounded(CARD, dp(14)));
        stateDot = new View(this);
        status.addView(stateDot, new LinearLayout.LayoutParams(dp(8), dp(8)));
        stateLine = text("", 12, DIM, false);
        stateLine.setPaddingRelative(dp(7), 0, 0, 0);
        stateLine.setMaxLines(2);
        stateLine.setMaxWidth(dp(170));
        stateLine.setEllipsize(TextUtils.TruncateAt.END);
        status.addView(stateLine, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout.LayoutParams statusLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        head.addView(status, statusLp);
        root.addView(head);

        // The TV's screen, the whole width of the phone.
        int width = getResources().getDisplayMetrics().widthPixels;
        root.addView(screenView(false), new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, width * 9 / 16));

        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setPadding(dp(14), dp(12), dp(14), dp(8));

        // The quick keys.
        LinearLayout quick = new LinearLayout(this);
        quick.setGravity(Gravity.CENTER);
        quick.addView(keyIcon(R.drawable.ic_power, "הדלקה", "KEYCODE_WAKEUP", false), evenly());
        quick.addView(keyIcon(R.drawable.ic_home, "בית", "KEYCODE_HOME", false), evenly());
        quick.addView(keyIcon(R.drawable.ic_back, "חזרה", "KEYCODE_BACK", false), evenly());
        quick.addView(keyIcon(R.drawable.ic_menu, "תפריט", "KEYCODE_MENU", false), evenly());
        quick.addView(actionIcon(R.drawable.ic_settings, "הגדרות", v -> boxSettings()), evenly());
        quick.addView(actionIcon(R.drawable.ic_keyboard, "הקלדה", v -> {
            typing.setVisibility(typing.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE);
        }), evenly());
        body.addView(quick);

        // Typing, opened by its key.
        typing = typingRow();
        typing.setVisibility(View.GONE);
        body.addView(typing);

        // The ring, between the volume and the board's own keys.
        LinearLayout middle = new LinearLayout(this);
        middle.setGravity(Gravity.CENTER);
        middle.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);
        middle.setPadding(0, dp(12), 0, dp(6));
        LinearLayout volume = pill("עוצמה");
        volume.addView(keyIcon(R.drawable.ic_volume_up, null, "KEYCODE_VOLUME_UP", true), pillItem());
        volume.addView(keyIcon(R.drawable.ic_volume_off, null, "KEYCODE_VOLUME_MUTE", false), pillItem());
        volume.addView(keyIcon(R.drawable.ic_volume_down, null, "KEYCODE_VOLUME_DOWN", true), pillItem());
        middle.addView(volume);
        DpadView dpad = new DpadView(this, this::key);
        LinearLayout.LayoutParams dpadLp = new LinearLayout.LayoutParams(dp(196), dp(196));
        dpadLp.setMargins(dp(18), 0, dp(18), 0);
        middle.addView(dpad, dpadLp);
        LinearLayout board = pill("הלוח");
        board.addView(explained(actionIcon(R.drawable.ic_tv, null, v -> boardBack()), "החזרת הלוח למסך"), pillItem());
        board.addView(explained(actionIcon(R.drawable.ic_timer_off, null, v -> pauseGuard(30)), "השהיית הקפיצה של הלוח לחצי שעה"), pillItem());
        board.addView(explained(actionIcon(R.drawable.ic_eye, null, v -> whatIsOn()), "מה מוצג עכשיו על המסך"), pillItem());
        middle.addView(board);
        body.addView(middle);


        // The rarer ones.
        LinearLayout rare = new LinearLayout(this);
        rare.setGravity(Gravity.CENTER);
        rare.setPadding(0, dp(14), 0, 0);
        rare.addView(chip(R.drawable.ic_restart, "הפעלה מחדש", v -> restart()));
        View gap = new View(this);
        rare.addView(gap, new LinearLayout.LayoutParams(dp(10), 1));
        rare.addView(chip(R.drawable.ic_tv, "הלוח קופץ שוב", v -> pauseGuard(0)));
        body.addView(rare);

        android.widget.ScrollView scroll = new android.widget.ScrollView(this);
        scroll.addView(body);
        root.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        showState();
        return root;
    }

    /** Turned on its side: the TV's screen over the whole phone, a small see-through remote at its edge. */
    private View buildFull() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        AspectFrame fit = new AspectFrame(this);
        fit.addView(screenView(true), new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(fit, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.CENTER));

        LinearLayout side = new LinearLayout(this);
        side.setOrientation(LinearLayout.VERTICAL);
        side.setGravity(Gravity.CENTER_HORIZONTAL);
        side.setPadding(dp(8), dp(10), dp(8), dp(10));
        side.setBackground(rounded(Color.argb(150, 11, 21, 34), dp(22)));
        LinearLayout keysRow = new LinearLayout(this);
        keysRow.addView(keyIcon(R.drawable.ic_back, null, "KEYCODE_BACK", false), new LinearLayout.LayoutParams(dp(44), dp(44)));
        keysRow.addView(keyIcon(R.drawable.ic_home, null, "KEYCODE_HOME", false), new LinearLayout.LayoutParams(dp(44), dp(44)));
        keysRow.addView(actionIcon(R.drawable.ic_fullscreen_exit, null, v -> setFull(false)), new LinearLayout.LayoutParams(dp(44), dp(44)));
        side.addView(keysRow);
        DpadView dpad = new DpadView(this, this::key);
        LinearLayout.LayoutParams dpadLp = new LinearLayout.LayoutParams(dp(150), dp(150));
        dpadLp.setMargins(0, dp(8), 0, 0);
        side.addView(dpad, dpadLp);
        FrameLayout.LayoutParams sideLp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.END | Gravity.BOTTOM);
        sideLp.setMargins(dp(12), dp(12), dp(16), dp(16));
        root.addView(side, sideLp);
        return root;
    }

    private View screenView(boolean fullScreen) {
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.BLACK);
        screen = new ImageView(this);
        screen.setScaleType(ImageView.ScaleType.FIT_XY);
        screen.setOnTouchListener(this::touchScreen);
        if (lastPicture != null) screen.setImageBitmap(lastPicture);
        frame.addView(screen, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        screenNote = text("מתחבר למסך של הטלוויזיה…\nנגיעה בתמונה היא נגיעה במסך עצמו", 13, DIM, false);
        screenNote.setGravity(Gravity.CENTER);
        screenNote.setVisibility(lastPicture == null ? View.VISIBLE : View.GONE);
        frame.addView(screenNote, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        if (!fullScreen) {
            // On the picture's corner: the live picture stopped or going, and the whole screen.
            LinearLayout corner = new LinearLayout(this);
            corner.setPadding(dp(8), dp(8), dp(8), dp(8));
            liveButton = glassIcon(live ? R.drawable.ic_pause : R.drawable.ic_play, v -> toggleLive());
            corner.addView(liveButton, new LinearLayout.LayoutParams(dp(38), dp(38)));
            View gap = new View(this);
            corner.addView(gap, new LinearLayout.LayoutParams(dp(8), 1));
            corner.addView(glassIcon(R.drawable.ic_fullscreen, v -> setFull(true)), new LinearLayout.LayoutParams(dp(38), dp(38)));
            frame.addView(corner, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.LEFT));
        }
        return frame;
    }

    private LinearLayout typingRow() {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, dp(10), 0, 0);
        EditText field = new EditText(this);
        field.setHint("הקלדה לטלוויזיה (אנגלית ומספרים)");
        field.setHintTextColor(DIM);
        field.setTextColor(TEXT);
        field.setTextSize(15);
        field.setSingleLine(true);
        field.setTextDirection(View.TEXT_DIRECTION_LTR);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD);
        field.setBackground(rounded(CARD, dp(22)));
        field.setPadding(dp(16), 0, dp(16), 0);
        row.addView(field, new LinearLayout.LayoutParams(0, dp(44), 1f));
        row.addView(actionIcon(R.drawable.ic_send, null, v -> sendText(field)), new LinearLayout.LayoutParams(dp(44), dp(44)));
        row.addView(keyIcon(R.drawable.ic_backspace, null, "KEYCODE_DEL", true), new LinearLayout.LayoutParams(dp(44), dp(44)));
        row.addView(keyIcon(R.drawable.ic_enter, null, "KEYCODE_ENTER", false), new LinearLayout.LayoutParams(dp(44), dp(44)));
        return row;
    }

    // ---- the parts ----

    /** A round key of the remote, with its name under it (or none); `repeats`: held down, it keeps going. */
    private View keyIcon(int icon, String label, String code, boolean repeats) {
        View v = iconTile(icon, label);
        View button = label == null ? v : ((ViewGroup) v).getChildAt(0);
        Runnable[] again = new Runnable[1];
        again[0] = () -> {
            key(code);
            main.postDelayed(again[0], 140);
        };
        button.setOnTouchListener((b, e) -> {
            switch (e.getAction()) {
                case MotionEvent.ACTION_DOWN:
                    b.setPressed(true);
                    b.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
                    key(code);
                    if (repeats) main.postDelayed(again[0], 450);
                    return true;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    b.setPressed(false);
                    main.removeCallbacks(again[0]);
                    return true;
                default:
                    return true;
            }
        });
        return v;
    }

    private View actionIcon(int icon, String label, View.OnClickListener click) {
        View v = iconTile(icon, label);
        View button = label == null ? v : ((ViewGroup) v).getChildAt(0);
        button.setOnClickListener(b -> {
            b.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
            click.onClick(b);
        });
        return v;
    }

    private View iconTile(int icon, String label) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(icon);
        b.setImageTintList(ColorStateList.valueOf(TEXT));
        b.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        b.setPadding(dp(11), dp(11), dp(11), dp(11));
        b.setBackground(ripple(KEY, dp(100)));
        b.setContentDescription(label);
        if (label == null) return b;
        LinearLayout tile = new LinearLayout(this);
        tile.setOrientation(LinearLayout.VERTICAL);
        tile.setGravity(Gravity.CENTER_HORIZONTAL);
        tile.addView(b, new LinearLayout.LayoutParams(dp(46), dp(46)));
        TextView t = text(label, 11, DIM, false);
        t.setGravity(Gravity.CENTER);
        t.setPadding(0, dp(4), 0, 0);
        tile.addView(t);
        return tile;
    }

    /** A key whose name is said on a long press (and to the phone's screen reader). */
    private View explained(View v, String what) {
        v.setContentDescription(what);
        v.setOnLongClickListener(x -> {
            toast(what);
            return true;
        });
        return v;
    }

    private ImageButton glassIcon(int icon, View.OnClickListener click) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(icon);
        b.setImageTintList(ColorStateList.valueOf(Color.WHITE));
        b.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        b.setPadding(dp(8), dp(8), dp(8), dp(8));
        b.setBackground(ripple(Color.argb(130, 0, 0, 0), dp(100)));
        b.setOnClickListener(v -> {
            v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
            click.onClick(v);
        });
        return b;
    }

    private View chip(int icon, String label, View.OnClickListener click) {
        LinearLayout c = new LinearLayout(this);
        c.setGravity(Gravity.CENTER_VERTICAL);
        c.setPadding(dp(14), dp(8), dp(14), dp(8));
        c.setBackground(ripple(CARD, dp(20)));
        ImageView i = new ImageView(this);
        i.setImageResource(icon);
        i.setImageTintList(ColorStateList.valueOf(DIM));
        c.addView(i, new LinearLayout.LayoutParams(dp(18), dp(18)));
        TextView t = text(label, 13, TEXT, false);
        t.setPaddingRelative(dp(8), 0, 0, 0);
        c.addView(t);
        c.setOnClickListener(v -> {
            v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
            click.onClick(v);
        });
        return c;
    }

    private LinearLayout pill(String caption) {
        LinearLayout p = new LinearLayout(this);
        p.setOrientation(LinearLayout.VERTICAL);
        p.setGravity(Gravity.CENTER_HORIZONTAL);
        p.setPadding(dp(5), dp(8), dp(5), dp(6));
        p.setBackground(rounded(CARD, dp(28)));
        TextView t = text(caption, 11, DIM, false);
        t.setGravity(Gravity.CENTER);
        p.addView(t);
        return p;
    }

    private LinearLayout.LayoutParams pillItem() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(46), dp(46));
        lp.setMargins(0, dp(3), 0, dp(3));
        return lp;
    }

    private LinearLayout.LayoutParams evenly() {
        return new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
    }

    private TextView text(String s, int size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(size);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        return t;
    }

    private Drawable ripple(int color, int radius) {
        return new RippleDrawable(ColorStateList.valueOf(Color.argb(70, 226, 190, 85)), rounded(color, radius), rounded(Color.WHITE, radius));
    }

    private GradientDrawable rounded(int color, int radius) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(radius);
        return g;
    }

    private GradientDrawable oval(int color) {
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.OVAL);
        g.setColor(color);
        return g;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show();
    }

    /** Holds its one child at the TV's own shape (16:9), as large as fits: a touch maps to the screen exactly. */
    private static final class AspectFrame extends FrameLayout {
        AspectFrame(android.content.Context c) {
            super(c);
        }

        @Override
        protected void onMeasure(int widthSpec, int heightSpec) {
            int w = MeasureSpec.getSize(widthSpec), h = MeasureSpec.getSize(heightSpec);
            if (w * 9 > h * 16) w = h * 16 / 9;
            else h = w * 9 / 16;
            super.onMeasure(MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY));
        }
    }
}
