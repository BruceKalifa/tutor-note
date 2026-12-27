package io.github.yjnote.tutor;

import android.view.MotionEvent;
import com.getcapacitor.BridgeActivity;

/**
 * S펜 버튼 → 지우개.
 * 안드로이드 웹 화면(WebView)은 펜이 화면에 닿아 있는 동안 펜 버튼이 눌렸는지 알려 주지 않아요.
 * 그래서 버튼을 누른 펜을 '지우개 끝'으로 바꿔서 넘겨요. 웹에서는 buttons 32로 보여 지우개로 동작해요.
 * scripts/prepare-android.mjs가 이 클래스 안쪽을 안드로이드 프로젝트의 MainActivity에 끼워 넣어요.
 */
public class MainActivity extends BridgeActivity {
    // 삼성 일부 기기는 버튼을 누른 채 쓰면 누름·뗌·움직임·취소를 211~214로 알려 줘요
    private static final int SPEN_DOWN = 211, SPEN_CANCEL = 214;
    private static final int PEN_BUTTONS =
        MotionEvent.BUTTON_STYLUS_PRIMARY | MotionEvent.BUTTON_STYLUS_SECONDARY | MotionEvent.BUTTON_SECONDARY;
    private boolean erasing = false;

    /** 태블릿의 위 상태 줄과 아래 홈·뒤로 단추를 숨김. 쓰다가 눌리지 않게요. 화면 끝을 밀면 잠깐 나왔다가 다시 숨어요 */
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (!hasFocus) return;
        androidx.core.view.WindowInsetsControllerCompat bars =
            androidx.core.view.WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setSystemBarsBehavior(androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        bars.hide(androidx.core.view.WindowInsetsCompat.Type.systemBars());
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        int masked = ev.getActionMasked();
        boolean special = masked >= SPEN_DOWN && masked <= SPEN_CANCEL;
        int action = special ? masked - SPEN_DOWN : ev.getAction();   // 0 누름, 1 뗌, 2 움직임, 3 취소
        int kind = special ? action : masked;

        int pen = -1;
        for (int i = 0; i < ev.getPointerCount(); i++) if (ev.getToolType(i) == MotionEvent.TOOL_TYPE_STYLUS) pen = i;
        if (pen < 0) return super.dispatchTouchEvent(ev);

        boolean button = special || (ev.getButtonState() & PEN_BUTTONS) != 0;
        boolean penDown = kind == MotionEvent.ACTION_DOWN || (kind == MotionEvent.ACTION_POINTER_DOWN && ev.getActionIndex() == pen);
        if (penDown) {
            erasing = button;
            getWindow().getDecorView().requestUnbufferedDispatch(ev);   // 펜 점을 모아 두지 않고 바로 받아 덜 늦게
        } else if (kind == MotionEvent.ACTION_MOVE && button && !erasing && ev.getPointerCount() == 1) {
            // 쓰는 도중에 버튼을 누름: 쓰던 획을 끝내고(막 시작한 획이면 없애고) 그 자리부터 지우개로.
            // 버튼을 놓아도 펜을 뗄 때까지는 지우개예요 (놓는 순간 점이 찍히지 않게)
            boolean justStarted = ev.getEventTime() - ev.getDownTime() < 250;
            send(ev, justStarted ? MotionEvent.ACTION_CANCEL : MotionEvent.ACTION_UP, false);
            erasing = true;
            send(ev, MotionEvent.ACTION_DOWN, false);
        }
        boolean handled = erasing || special ? send(ev, action, kind == MotionEvent.ACTION_MOVE) : super.dispatchTouchEvent(ev);
        boolean penUp = kind == MotionEvent.ACTION_UP || kind == MotionEvent.ACTION_CANCEL
            || (kind == MotionEvent.ACTION_POINTER_UP && ev.getActionIndex() == pen);
        if (penUp) erasing = false;
        return handled;
    }

    /** 같은 자리의 신호를 다시 만들어 넘김. 지우는 중이면 펜을 지우개 끝으로 바꿔요 */
    private boolean send(MotionEvent ev, int action, boolean withHistory) {
        int n = ev.getPointerCount(), past = withHistory ? ev.getHistorySize() : 0;
        MotionEvent.PointerProperties[] props = new MotionEvent.PointerProperties[n];
        for (int i = 0; i < n; i++) {
            props[i] = new MotionEvent.PointerProperties();
            ev.getPointerProperties(i, props[i]);
            if (erasing && props[i].toolType == MotionEvent.TOOL_TYPE_STYLUS) props[i].toolType = MotionEvent.TOOL_TYPE_ERASER;
        }
        MotionEvent out = null;
        for (int h = 0; h <= past; h++) {
            MotionEvent.PointerCoords[] at = new MotionEvent.PointerCoords[n];
            for (int i = 0; i < n; i++) {
                at[i] = new MotionEvent.PointerCoords();
                if (h < past) ev.getHistoricalPointerCoords(i, h, at[i]); else ev.getPointerCoords(i, at[i]);
            }
            long time = h < past ? ev.getHistoricalEventTime(h) : ev.getEventTime();
            if (out == null) {
                out = MotionEvent.obtain(ev.getDownTime(), time, action, n, props, at, ev.getMetaState(), 0,
                    ev.getXPrecision(), ev.getYPrecision(), ev.getDeviceId(), ev.getEdgeFlags(), ev.getSource(), ev.getFlags());
            } else out.addBatch(time, at, ev.getMetaState());
        }
        boolean handled = super.dispatchTouchEvent(out);
        out.recycle();
        return handled;
    }
}
