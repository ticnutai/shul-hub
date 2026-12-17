package com.ticnutai.boardremote;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;
import android.os.Handler;
import android.os.Looper;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;

/**
 * The remote's ring, drawn as one round control: four arrows on the ring and the OK key (אישור) in its middle, as on the box's
 * own remote. The part under the finger lights up; an arrow held down keeps going.
 */
final class DpadView extends View {

    interface Keys {
        void press(String code);
    }

    private static final String[] ZONES = {"KEYCODE_DPAD_UP", "KEYCODE_DPAD_RIGHT", "KEYCODE_DPAD_DOWN", "KEYCODE_DPAD_LEFT"};

    private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint edge = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint lit = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint ok = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint okText = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Drawable[] arrows;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Keys keys;
    /** -1 none, 0..3 an arrow (ZONES), 4 OK. */
    private int pressed = -1;
    private final Runnable again = new Runnable() {
        @Override
        public void run() {
            if (pressed >= 0 && pressed < 4) {
                keys.press(ZONES[pressed]);
                main.postDelayed(this, 130);
            }
        }
    };

    DpadView(Context c, Keys keys) {
        super(c);
        this.keys = keys;
        edge.setStyle(Paint.Style.STROKE);
        edge.setColor(Color.argb(60, 255, 255, 255));
        lit.setColor(Color.argb(70, 212, 175, 55));
        okText.setColor(Color.parseColor("#0E1A2B"));
        okText.setTextAlign(Paint.Align.CENTER);
        okText.setFakeBoldText(true);
        arrows = new Drawable[] {
            c.getDrawable(R.drawable.ic_up), c.getDrawable(R.drawable.ic_right),
            c.getDrawable(R.drawable.ic_down), c.getDrawable(R.drawable.ic_left),
        };
        for (Drawable d : arrows) d.setTint(Color.parseColor("#E8EEF5"));
    }

    @Override
    protected void onSizeChanged(int w, int h, int oldw, int oldh) {
        float r = Math.min(w, h) / 2f;
        ring.setShader(new LinearGradient(0, h / 2f - r, 0, h / 2f + r, Color.parseColor("#26486F"), Color.parseColor("#132B47"), Shader.TileMode.CLAMP));
        ok.setShader(new LinearGradient(0, h / 2f - r * 0.4f, 0, h / 2f + r * 0.4f, Color.parseColor("#F0CF63"), Color.parseColor("#C29A2B"), Shader.TileMode.CLAMP));
        edge.setStrokeWidth(Math.max(1f, r * 0.012f));
        okText.setTextSize(r * 0.16f);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        float cx = getWidth() / 2f, cy = getHeight() / 2f, r = Math.min(cx, cy) - edge.getStrokeWidth();
        canvas.drawCircle(cx, cy, r, ring);
        canvas.drawCircle(cx, cy, r, edge);
        if (pressed >= 0 && pressed < 4) {
            RectF box = new RectF(cx - r, cy - r, cx + r, cy + r);
            canvas.drawArc(box, -90 - 45 + pressed * 90, 90, true, lit);
        }
        float inner = r * 0.4f;
        canvas.drawCircle(cx, cy, inner * (pressed == 4 ? 0.94f : 1f), ok);
        canvas.drawText("אישור", cx, cy - (okText.descent() + okText.ascent()) / 2, okText);
        int a = Math.round(r * 0.26f);
        float d = r * 0.7f;
        float[][] at = {{0, -d}, {d, 0}, {0, d}, {-d, 0}};
        for (int i = 0; i < 4; i++) {
            int x = Math.round(cx + at[i][0]), y = Math.round(cy + at[i][1]);
            arrows[i].setBounds(x - a, y - a, x + a, y + a);
            arrows[i].setAlpha(pressed == i ? 255 : 210);
            arrows[i].draw(canvas);
        }
    }

    @Override
    public boolean onTouchEvent(MotionEvent e) {
        float cx = getWidth() / 2f, cy = getHeight() / 2f, r = Math.min(cx, cy);
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN: {
                float dx = e.getX() - cx, dy = e.getY() - cy;
                double dist = Math.hypot(dx, dy);
                if (dist > r) return false;
                if (dist < r * 0.4f) {
                    pressed = 4;
                    keys.press("KEYCODE_DPAD_CENTER");
                } else {
                    // Up is 0, then clockwise: right, down, left.
                    double angle = Math.toDegrees(Math.atan2(dx, -dy));
                    if (angle < 0) angle += 360;
                    pressed = (int) (((angle + 45) % 360) / 90);
                    keys.press(ZONES[pressed]);
                    main.postDelayed(again, 420);
                }
                performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
                invalidate();
                return true;
            }
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                pressed = -1;
                main.removeCallbacks(again);
                invalidate();
                return true;
            default:
                return true;
        }
    }
}
