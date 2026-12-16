"""MOS 全局指向环：屏幕级、点击穿透的置顶悬浮窗。

由 bridge/server.mjs 在收到 overlay 指令时拉起；通过 UDP 接收页面状态：
  {"type":"overlay","action":"state","visible":true,"pressed":false,
   "hover":false,"moving":false,"style":"pointer","clickSeq":0}
  {"type":"overlay","action":"hide"}

用 Win32 Layered Window + UpdateLayeredWindow 绘制抗锯齿圆环 / 悬停 / 按压 / 点击涟漪；
窗口 WS_EX_TRANSPARENT 点击穿透，不抢焦点、不出现在任务栏。页面隐藏 / 最小化时仍可显示。
"""
import argparse
import ctypes
import json
import math
import os
import socket
import sys
import time
import traceback
from ctypes import wintypes as wt

from PIL import Image, ImageDraw

DEBUG = bool(os.environ.get('MOS_OVERLAY_DEBUG'))


def log(*args):
    if not DEBUG:
        return
    try:
        with open('overlay-debug.log', 'a', encoding='utf-8') as f:
            f.write(f'{time.perf_counter():.3f} ' + ' '.join(str(a) for a in args) + '\n')
    except Exception:
        pass

try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    try:
        ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass

user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32
kernel32 = ctypes.windll.kernel32

# 64 位下必须显式声明句柄类型，否则默认 c_int 会把 HWND / HDC 截断。
user32.GetDC.argtypes = [wt.HWND]
user32.GetDC.restype = wt.HDC
user32.CreateWindowExW.argtypes = [wt.DWORD, wt.LPCWSTR, wt.LPCWSTR, wt.DWORD, ctypes.c_int, ctypes.c_int,
                                   ctypes.c_int, ctypes.c_int, wt.HWND, wt.HMENU, wt.HINSTANCE, wt.LPVOID]
user32.CreateWindowExW.restype = wt.HWND
user32.ShowWindow.argtypes = [wt.HWND, ctypes.c_int]
user32.ShowWindow.restype = wt.BOOL
user32.SetWindowPos.argtypes = [wt.HWND, wt.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.UINT]
user32.SetWindowPos.restype = wt.BOOL
user32.DestroyWindow.argtypes = [wt.HWND]
user32.DestroyWindow.restype = wt.BOOL
user32.GetCursorPos.argtypes = [ctypes.POINTER(wt.POINT)]
user32.GetCursorPos.restype = wt.BOOL
user32.GetCursorInfo.argtypes = [ctypes.c_void_p]
user32.GetCursorInfo.restype = wt.BOOL
user32.LoadCursorW.argtypes = [wt.HINSTANCE, ctypes.c_void_p]
user32.LoadCursorW.restype = wt.HANDLE
user32.DefWindowProcW.argtypes = [wt.HWND, ctypes.c_uint, wt.WPARAM, wt.LPARAM]
user32.DefWindowProcW.restype = ctypes.c_ssize_t
user32.RegisterClassExW.argtypes = [ctypes.c_void_p]
user32.RegisterClassExW.restype = wt.ATOM
user32.PeekMessageW.argtypes = [ctypes.POINTER(wt.MSG), wt.HWND, ctypes.c_uint, ctypes.c_uint, ctypes.c_uint]
user32.PeekMessageW.restype = wt.BOOL
user32.TranslateMessage.argtypes = [ctypes.POINTER(wt.MSG)]
user32.DispatchMessageW.argtypes = [ctypes.POINTER(wt.MSG)]
user32.DispatchMessageW.restype = ctypes.c_ssize_t
user32.PostQuitMessage.argtypes = [ctypes.c_int]
user32.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]
user32.GetWindowRect.restype = wt.BOOL
user32.IsWindowVisible.argtypes = [wt.HWND]
user32.IsWindowVisible.restype = wt.BOOL
user32.UpdateLayeredWindow.argtypes = [wt.HWND, wt.HDC, ctypes.POINTER(wt.POINT), ctypes.POINTER(wt.SIZE),
                                       wt.HDC, ctypes.POINTER(wt.POINT), wt.DWORD, ctypes.c_void_p, wt.DWORD]
user32.UpdateLayeredWindow.restype = wt.BOOL
gdi32.CreateCompatibleDC.argtypes = [wt.HDC]
gdi32.CreateCompatibleDC.restype = wt.HDC
gdi32.CreateDIBSection.argtypes = [wt.HDC, ctypes.c_void_p, ctypes.c_uint, ctypes.POINTER(ctypes.c_void_p), wt.HANDLE, wt.DWORD]
gdi32.CreateDIBSection.restype = wt.HBITMAP
gdi32.SelectObject.argtypes = [wt.HDC, wt.HGDIOBJ]
gdi32.SelectObject.restype = wt.HGDIOBJ
kernel32.GetModuleHandleW.argtypes = [wt.LPCWSTR]
kernel32.GetModuleHandleW.restype = wt.HMODULE
kernel32.GetCurrentProcessId.restype = wt.DWORD

WS_POPUP = 0x80000000
WS_EX_LAYERED = 0x00080000
WS_EX_TRANSPARENT = 0x00000020
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_TOPMOST = 0x00000008
WS_EX_NOACTIVATE = 0x08000000
SW_SHOWNOACTIVATE = 4
SW_HIDE = 0
HWND_TOPMOST = ctypes.c_void_p(-1)
SWP_NOSIZE = 0x0001
SWP_NOMOVE = 0x0002
SWP_NOACTIVATE = 0x0010
ULW_ALPHA = 0x00000002
AC_SRC_OVER = 0x00
AC_SRC_ALPHA = 0x01
GWL_EXSTYLE = -20
WM_DESTROY = 0x0002
WM_TIMER = 0x0113
PM_REMOVE = 0x0001

SIZE = 260
SS = 2
W = SIZE * SS
CX = W // 2
CY = W // 2


class WNDCLASSEXW(ctypes.Structure):
    _fields_ = [
        ('cbSize', wt.UINT), ('style', wt.UINT), ('lpfnWndProc', ctypes.c_void_p),
        ('cbClsExtra', ctypes.c_int), ('cbWndExtra', ctypes.c_int), ('hInstance', wt.HINSTANCE),
        ('hIcon', wt.HICON), ('hCursor', wt.HANDLE), ('hbrBackground', wt.HBRUSH),
        ('lpszMenuName', wt.LPCWSTR), ('lpszClassName', wt.LPCWSTR), ('hIconSm', wt.HICON),
    ]


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ('biSize', wt.DWORD), ('biWidth', wt.LONG), ('biHeight', wt.LONG),
        ('biPlanes', wt.WORD), ('biBitCount', wt.WORD), ('biCompression', wt.DWORD),
        ('biSizeImage', wt.DWORD), ('biXPelsPerMeter', wt.LONG), ('biYPelsPerMeter', wt.LONG),
        ('biClrUsed', wt.DWORD), ('biClrImportant', wt.DWORD),
    ]


class BLENDFUNCTION(ctypes.Structure):
    _fields_ = [('BlendOp', ctypes.c_ubyte), ('BlendFlags', ctypes.c_ubyte),
                ('SourceConstantAlpha', ctypes.c_ubyte), ('AlphaFormat', ctypes.c_ubyte)]


class CURSORINFO(ctypes.Structure):
    _fields_ = [('cbSize', wt.DWORD), ('flags', wt.DWORD), ('hCursor', wt.HANDLE), ('ptScreenPos', wt.POINT)]


WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wt.HWND, ctypes.c_uint, wt.WPARAM, wt.LPARAM)


def clamp(v, a, b):
    return a if v < a else b if v > b else v


def premultiplied_bgra(img):
    """PIL RGBA -> premultiplied BGRA bytes for UpdateLayeredWindow(AC_SRC_ALPHA)."""
    raw = img.convert('RGBa').tobytes()  # RGBA, premultiplied
    out = bytearray(len(raw))
    out[0::4] = raw[2::4]
    out[1::4] = raw[1::4]
    out[2::4] = raw[0::4]
    out[3::4] = raw[3::4]
    return bytes(out)


class Overlay:
    def __init__(self, port=8769, idle_exit=25.0):
        self.port = port
        self.idle_exit = idle_exit
        self.hwnd = None
        self.class_name = f'MOSPointerOverlay_{ctypes.windll.kernel32.GetCurrentProcessId()}'
        self.hdc_screen = None
        self.memdc = None
        self.dib = None
        self.bits = None
        self.visible = False
        self.pressed = False
        self.hover = False
        self.external_hover = False
        self.moving = False
        self.style = 'pointer'
        self.click_seq = 0
        self.dwell = 0.0          # 0..1 sys-level hover-to-click progress
        self.force_frame = False
        self.ripples = []          # [{'t0': float}]
        self.trail = []            # [(x, y, t)] screen coords
        self.last_msg = time.perf_counter()
        self.last_state = 0.0
        self.cursor = (0, 0)
        self.prev_cursor = (0, 0)
        self.press_anim = 0.0
        self.hover_anim = 0.0
        self.move_energy = 0.0
        self._wndproc_ref = None
        self.sock = None
        self.hand_cursor = None

    # ---------- Win32 ----------
    def _register(self):
        self._wndproc_ref = WNDPROC(self._wndproc)
        hinst = kernel32.GetModuleHandleW(None)
        wc = WNDCLASSEXW()
        wc.cbSize = ctypes.sizeof(WNDCLASSEXW)
        wc.style = 0
        wc.lpfnWndProc = ctypes.cast(self._wndproc_ref, ctypes.c_void_p)
        wc.hInstance = hinst
        wc.lpszClassName = self.class_name
        user32.RegisterClassExW(ctypes.byref(wc))
        self.hwnd = user32.CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE,
            self.class_name, 'MOS Pointer Overlay', WS_POPUP,
            -SIZE, -SIZE, SIZE, SIZE, None, None, hinst, None,
        )
        if not self.hwnd:
            raise RuntimeError('CreateWindowExW failed')
        log('hwnd', self.hwnd, 'dib', self.dib, 'memdc', self.memdc)
        user32.SetWindowPos(self.hwnd, HWND_TOPMOST, -SIZE, -SIZE, SIZE, SIZE, SWP_NOACTIVATE)
        user32.ShowWindow(self.hwnd, SW_HIDE)
        self.hdc_screen = user32.GetDC(None)
        self.memdc = gdi32.CreateCompatibleDC(self.hdc_screen)
        bmi = BITMAPINFOHEADER()
        bmi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
        bmi.biWidth = SIZE
        bmi.biHeight = -SIZE
        bmi.biPlanes = 1
        bmi.biBitCount = 32
        bmi.biCompression = 0
        bits = ctypes.c_void_p()
        self.dib = gdi32.CreateDIBSection(self.hdc_screen, ctypes.cast(ctypes.byref(bmi), ctypes.c_void_p), 0, ctypes.byref(bits), None, 0)
        self.bits = bits
        gdi32.SelectObject(self.memdc, self.dib)

    def _wndproc(self, hwnd, msg, wparam, lparam):
        if msg == WM_DESTROY:
            user32.PostQuitMessage(0)
            return 0
        return user32.DefWindowProcW(hwnd, msg, wparam, lparam)

    def _hide(self):
        if self.hwnd and self.visible:
            user32.ShowWindow(self.hwnd, SW_HIDE)
            self.visible = False
        self.dwell = 0.0
        self.trail = []
        self.ripples = []
        self.force_frame = False

    # ---------- UDP state ----------
    def _bind_socket(self):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(('127.0.0.1', self.port))
        sock.setblocking(False)
        self.sock = sock

    def _read_messages(self):
        now = time.perf_counter()
        while True:
            try:
                data, _ = self.sock.recvfrom(8192)
            except BlockingIOError:
                break
            except OSError:
                break
            try:
                msg = json.loads(data.decode('utf-8'))
            except Exception:
                continue
            self.last_msg = now
            if not isinstance(msg, dict):
                continue
            if msg.get('action') == 'hide' or msg.get('visible') is False:
                log('hide msg')
                self._hide()
                continue
            if msg.get('visible') is True:
                if not self.visible:
                    log('show msg', msg)
                was_visible = self.visible
                was_pressed = self.pressed
                was_hover = self.hover
                was_style = self.style
                self.visible = True
                self.last_state = now
                self.pressed = bool(msg.get('pressed'))
                self.hover = bool(msg.get('hover'))
                self.moving = bool(msg.get('moving'))
                self.style = msg.get('style') or self.style
                dwell = msg.get('dwell')
                if isinstance(dwell, (int, float)):
                    self.dwell = clamp(float(dwell), 0.0, 1.0)
                if (not was_visible) or was_pressed != self.pressed or was_hover != self.hover or was_style != self.style:
                    self.force_frame = True
                seq = msg.get('clickSeq')
                if isinstance(seq, (int, float)) and seq != self.click_seq:
                    self.click_seq = int(seq)
                    self.ripples.append({'t0': now})
                    self.force_frame = True
                    if len(self.ripples) > 6:
                        self.ripples = self.ripples[-6:]

    # ---------- geometry / drawing ----------
    def _update_cursor(self, now):
        pt = wt.POINT()
        if not user32.GetCursorPos(ctypes.byref(pt)):
            return
        x, y = pt.x, pt.y
        if abs(x) > 100000 or abs(y) > 100000:
            # 个别远程桌面 / 多屏切换瞬间可能返回异常坐标；忽略这一帧，避免把脏坐标传给绘制层
            log('ignore cursor', x, y)
            return
        dx, dy = x - self.prev_cursor[0], y - self.prev_cursor[1]
        speed = math.hypot(dx, dy)
        self.move_energy = clamp(self.move_energy * 0.82 + min(speed, 40) * 0.12, 0, 1.2)
        self.prev_cursor = (x, y)
        self.cursor = (x, y)
        if speed > 1 or self.moving:
            self.trail.append((x, y, now))
        cutoff = now - 0.22
        self.trail = [p for p in self.trail if p[2] >= cutoff][-14:]
        # 外部应用没有可查询的 DOM；用系统手型光标（链接 / 可点击区域）近似判断 hover，
        # 让圆环在浏览器链接、按钮等手型光标上也能出现悬停动画。
        self.external_hover = False
        try:
            ci = CURSORINFO()
            ci.cbSize = ctypes.sizeof(CURSORINFO)
            if (user32.GetCursorInfo(ctypes.byref(ci)) and (ci.flags & 0x0001)
                    and self.hand_cursor and ci.hCursor == self.hand_cursor):
                self.external_hover = True
        except Exception:
            self.external_hover = False
        self.press_anim += ((1.0 if self.pressed else 0.0) - self.press_anim) * 0.35
        hover_now = self.hover or self.external_hover
        self.hover_anim += ((1.0 if hover_now else 0.0) - self.hover_anim) * 0.28

    def _draw(self, now):
        t = now % 1000.0
        img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
        d = ImageDraw.Draw(img, 'RGBA')
        cx, cy = self.cursor
        pointer = self.style != 'mouse'
        base = 22 if pointer else 15
        pulse = math.sin(now * 2.4) * 1.1
        radius = base + pulse + self.hover_anim * 5.5 - self.press_anim * 5.0 + self.move_energy * 2.2
        r = radius * SS
        cx2, cy2 = CX, CY

        # trail: recent screen positions relative to cursor
        for i, (tx, ty, ts) in enumerate(self.trail):
            age = clamp(1 - (now - ts) / 0.22, 0, 1)
            offx = (tx - cx) * SS
            offy = (ty - cy) * SS
            rr = (3.0 + 5.0 * age) * SS
            a = int(34 * age * (1.0 if pointer else 0.7))
            if a > 2:
                d.ellipse((cx2 + offx - rr, cy2 + offy - rr, cx2 + offx + rr, cy2 + offy + rr), fill=(255, 150, 185, a))

        # click ripples anchored to click start; approximate at current cursor
        for rp in list(self.ripples):
            age = (now - rp['t0']) / 0.55
            if age >= 1:
                self.ripples.remove(rp)
                continue
            rr = (16 + age * 78) * SS
            a = int((1 - age) ** 1.5 * 170)
            wdt = max(1, int((2.6 - age * 1.8) * SS))
            d.ellipse((cx2 - rr, cy2 - rr, cx2 + rr, cy2 + rr), outline=(255, 175, 205, a), width=wdt)

        # outer glow
        for k, alpha in ((14, 18), (9, 26), (5, 38)):
            rr = r + k * SS
            d.ellipse((cx2 - rr, cy2 - rr, cx2 + rr, cy2 + rr), outline=(255, 138, 176, alpha), width=max(2, int(3.2 * SS)))

        # main ring
        ring_a = int(212 + 34 * self.hover_anim)
        ring_col = (255, 196, 216, ring_a) if pointer else (255, 224, 234, int(170 + 50 * self.hover_anim))
        ring_w = max(2, int((2.6 + self.hover_anim * 1.0) * SS))
        d.ellipse((cx2 - r, cy2 - r, cx2 + r, cy2 + r), outline=ring_col, width=ring_w)

        # inner soft ring / pressed fill
        if self.pressed:
            rr = r * 0.72
            d.ellipse((cx2 - rr, cy2 - rr, cx2 + rr, cy2 + rr), fill=(255, 143, 180, 70), outline=(255, 224, 236, 210), width=max(2, int(2.2 * SS)))
        elif pointer:
            rr = r * 0.46
            d.ellipse((cx2 - rr, cy2 - rr, cx2 + rr, cy2 + rr), outline=(255, 233, 241, 120), width=max(1, int(1.4 * SS)))

        # hover arc (rotating)
        if self.hover_anim > 0.05:
            rr = r + 8 * SS
            start = (now * 150) % 360
            for off, alpha in ((0, 180), (120, 110), (240, 80)):
                d.arc((cx2 - rr, cy2 - rr, cx2 + rr, cy2 + rr), start=start + off, end=start + off + 82,
                      fill=(255, 238, 194, int(alpha * self.hover_anim)), width=max(2, int(2.4 * SS)))

        # dwell progress arc: 指向任意软件时，稳定悬停约 1.6 秒自动点击的进度
        if self.dwell > 0.012:
            rr = r + 2 * SS
            d.arc((cx2 - rr, cy2 - rr, cx2 + rr, cy2 + rr), start=-90,
                  end=-90 + 360.0 * self.dwell, fill=(255, 246, 210, 245), width=max(2, int(3.4 * SS)))

        # center dot / pointer cross
        if pointer:
            d.ellipse((cx2 - 2.6 * SS, cy2 - 2.6 * SS, cx2 + 2.6 * SS, cy2 + 2.6 * SS), fill=(255, 244, 249, 230))
            for ang in (0, 90, 180, 270):
                a = math.radians(ang)
                x1 = cx2 + math.cos(a) * 8 * SS
                y1 = cy2 + math.sin(a) * 8 * SS
                x2 = cx2 + math.cos(a) * 12 * SS
                y2 = cy2 + math.sin(a) * 12 * SS
                d.line((x1, y1, x2, y2), fill=(255, 214, 228, 150), width=max(1, int(1.5 * SS)))
        else:
            d.ellipse((cx2 - 2.2 * SS, cy2 - 2.2 * SS, cx2 + 2.2 * SS, cy2 + 2.2 * SS), fill=(255, 246, 250, 210))

        # downsample for antialias
        img = img.resize((SIZE, SIZE), Image.LANCZOS)
        return premultiplied_bgra(img)

    def _present(self, now):
        x, y = self.cursor
        ox, oy = x - SIZE // 2, y - SIZE // 2
        data = self._draw(now)
        ctypes.memmove(self.bits, data, len(data))
        pt_dst = wt.POINT(ox, oy)
        pt_src = wt.POINT(0, 0)
        size = wt.SIZE(SIZE, SIZE)
        blend = BLENDFUNCTION(AC_SRC_OVER, 0, 255, AC_SRC_ALPHA)
        if not self.visible:
            return
        user32.ShowWindow(self.hwnd, SW_SHOWNOACTIVATE)
        user32.SetWindowPos(self.hwnd, HWND_TOPMOST, ox, oy, SIZE, SIZE, SWP_NOACTIVATE)
        ok = user32.UpdateLayeredWindow(self.hwnd, self.hdc_screen, ctypes.byref(pt_dst), ctypes.byref(size),
                                        self.memdc, ctypes.byref(pt_src), 0, ctypes.byref(blend), ULW_ALPHA)
        if DEBUG and (not hasattr(self, '_logged') or time.perf_counter() - self._logged > 1.0):
            self._logged = time.perf_counter()
            r = wt.RECT()
            user32.GetWindowRect(self.hwnd, ctypes.byref(r))
            log('present ok=', ok, 'pos=', ox, oy, 'rect=', r.left, r.top, r.right, r.bottom, 'vis=', user32.IsWindowVisible(self.hwnd), 'data0=', data[:8].hex())

    def _pump_messages(self):
        msg = wt.MSG()
        while user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, PM_REMOVE):
            user32.TranslateMessage(ctypes.byref(msg))
            user32.DispatchMessageW(ctypes.byref(msg))

    def run(self):
        self._bind_socket()
        self._register()
        try:
            self.hand_cursor = user32.LoadCursorW(None, ctypes.c_void_p(32649))  # IDC_HAND
        except Exception:
            self.hand_cursor = None
        self.last_msg = time.perf_counter()
        next_frame = 0.0
        running = True
        while running:
            self._pump_messages()
            now = time.perf_counter()
            self._read_messages()
            if self.visible and now - self.last_state > 1.8:
                self._hide()
            if now - self.last_msg > self.idle_exit:
                running = False
                break
            if self.visible:
                try:
                    self._update_cursor(now)
                    fast = self.force_frame or self.pressed or self.hover or self.dwell > 0.01 or self.move_energy > 0.02
                    if fast or now >= next_frame:
                        next_frame = now + (1.0 / 60.0 if fast else 1.0 / 30.0)
                        self.force_frame = False
                        self._present(now)
                except Exception as exc:
                    log('frame error', repr(exc))
            time.sleep(0.004)
        self._hide()
        try:
            self.sock.close()
        except Exception:
            pass
        if self.hwnd:
            user32.DestroyWindow(self.hwnd)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8769)
    ap.add_argument('--idle-exit', type=float, default=25.0)
    args = ap.parse_args()
    try:
        Overlay(port=args.port, idle_exit=args.idle_exit).run()
    except Exception as exc:
        try:
            with open('overlay-error.log', 'a', encoding='utf-8') as f:
                f.write(f'{time.time():.3f} {exc}\n' + traceback.format_exc() + '\n')
        except Exception:
            pass
        sys.exit(0)


if __name__ == '__main__':
    main()
