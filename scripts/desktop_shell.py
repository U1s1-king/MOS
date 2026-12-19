"""无边框桌面外壳（Windows / WebView2，基于 pywebview）。

用法：npm run desktop  /  start-global.bat
负责：补齐本地服务与本地桥、创建无边框窗口、自动授权摄像头 / 麦克风 / 本地文件夹读取、窗口控制 IPC。
"""
import ctypes
import json
import os
import socket
import subprocess
import sys
import time
import traceback
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOG = ROOT / 'desktop-shell.log'
PROFILE = ROOT / '.desktop-profile'
PORT = int(os.environ.get('PORT', '4173'))
IS_WIN = os.name == 'nt'
STARTED = []


def log(*parts):
    line = time.strftime('%Y-%m-%d %H:%M:%S ') + ' '.join(str(p) for p in parts)
    try:
        with open(LOG, 'a', encoding='utf-8') as f:
            f.write(line + '\n')
    except Exception:
        pass
    print(line, flush=True)


def notify_error(title, message):
    log('ERROR', title, message)
    if os.environ.get('MOCAP_DEBUG_SHELL') == '1':
        return
    if not IS_WIN:
        return
    try:
        ctypes.windll.user32.MessageBoxW(0, str(message), str(title), 0x10)
    except Exception:
        pass


def parse_arg(name, default):
    prefix = f'--{name}='
    for a in sys.argv[1:]:
        if a.startswith(prefix):
            return a[len(prefix):]
    return os.environ.get('MOCAP_' + name.upper(), default)


def http_ok(url, timeout=1.2):
    try:
        with urllib.request.urlopen(url, timeout=timeout) as res:
            res.read(64)
            return True
    except Exception:
        return False


def port_ok(port, timeout=0.35):
    try:
        with socket.create_connection(('127.0.0.1', port), timeout=timeout):
            return True
    except Exception:
        return False


def wait_until(fn, timeout=12):
    started = time.time()
    while time.time() - started < timeout:
        if fn():
            return True
        time.sleep(0.25)
    return False


def node_executable():
    env_node = os.environ.get('MOCAP_NODE')
    if env_node and Path(env_node).exists():
        return env_node
    for name in ('node.exe', 'node'):
        from shutil import which
        found = which(name)
        if found:
            return found
    return 'node'


def spawn_node(script):
    cmd = [node_executable(), str(ROOT / script)]
    kwargs = {'cwd': str(ROOT), 'stdin': subprocess.DEVNULL, 'stdout': subprocess.DEVNULL, 'stderr': subprocess.DEVNULL}
    if IS_WIN:
        kwargs['creationflags'] = 0x08000000  # CREATE_NO_WINDOW
    proc = subprocess.Popen(cmd, **kwargs)
    STARTED.append(proc)
    return proc


def ensure_services():
    if not http_ok(f'http://127.0.0.1:{PORT}/'):
        log('start local server')
        spawn_node('server.mjs')
        if not wait_until(lambda: http_ok(f'http://127.0.0.1:{PORT}/'), 14):
            raise RuntimeError('本地服务没有启动成功（4173）')
    if not port_ok(8765):
        time.sleep(0.7)
        if not port_ok(8765):
            log('start local bridge')
            spawn_node('bridge/server.mjs')
            if not wait_until(lambda: port_ok(8765), 8):
                log('WARN local bridge not ready')
    log('services ready')


def cleanup_children():
    for proc in STARTED:
        try:
            if proc.poll() is None:
                if IS_WIN:
                    subprocess.run(['taskkill', '/pid', str(proc.pid), '/T', '/F'],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                   creationflags=0x08000000)
                else:
                    proc.terminate()
        except Exception:
            pass


def screen_geometry():
    """Work area and DPI scale so the frameless window fits high-DPI displays."""
    try:
        u = ctypes.windll.user32
        g = ctypes.windll.gdi32
        u.SetProcessDPIAware()
        class RECT(ctypes.Structure):
            _fields_ = [('left', ctypes.c_long), ('top', ctypes.c_long), ('right', ctypes.c_long), ('bottom', ctypes.c_long)]
        rect = RECT()
        u.SystemParametersInfoW(0x0030, 0, ctypes.byref(rect), 0)
        hdc = u.GetDC(0)
        dpi = g.GetDeviceCaps(hdc, 88) or 96
        u.ReleaseDC(0, hdc)
        scale = max(1.0, dpi / 96.0)
        return rect.left, rect.top, rect.right, rect.bottom, scale
    except Exception:
        return 0, 0, 1920, 1080, 1.0


def set_window_icon():
    """给无边框窗口设置任务栏 / Alt+Tab 图标（pywebview 的 icon 参数在 WebView2 下会崩溃）。"""
    if not IS_WIN:
        return
    try:
        from ctypes import wintypes
        u = ctypes.windll.user32
        u.FindWindowW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR]
        u.FindWindowW.restype = wintypes.HWND
        u.LoadImageW.argtypes = [wintypes.HINSTANCE, wintypes.LPCWSTR, wintypes.UINT, ctypes.c_int, ctypes.c_int, wintypes.UINT]
        u.LoadImageW.restype = wintypes.HANDLE
        u.SendMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
        u.SendMessageW.restype = wintypes.LPARAM
        hwnd = u.FindWindowW(None, 'MOS')
        if not hwnd:
            log('window icon: hwnd not found')
            return
        hicon = u.LoadImageW(0, str(ROOT / 'assets' / 'icon.ico'), 1, 0, 0, 0x0010 | 0x0040)
        if hicon:
            u.SendMessageW(hwnd, 0x0080, 0, hicon)
            u.SendMessageW(hwnd, 0x0080, 1, hicon)
            log('window icon set')
        else:
            log('window icon: LoadImage failed')
    except Exception as ex:
        log('window icon err', ex)


def install_permission_patch():
    """让 WebView2 自动允许本应用的摄像头 / 麦克风 / 自动播放 / 本地文件夹读取。

    桌面应用自己就是本机服务的前端：摄像头权限在页面内仍需点开启捕捉，
    Live2D 模型库的文件夹权限直接放行，避免恢复模型库时再弹系统/浏览器权限请求。
    FileReadWrite 只在较新的 WebView2 里存在，用 getattr 兼容旧运行时。
    """
    import webview.platforms.edgechromium as ec
    from Microsoft.Web.WebView2.Core import CoreWebView2PermissionKind, CoreWebView2PermissionState

    orig = ec.EdgeChrome.on_webview_ready
    refs = []

    def patched(self, sender, args):
        try:
            core = sender.CoreWebView2
            allowed = [CoreWebView2PermissionKind.Camera, CoreWebView2PermissionKind.Microphone,
                       CoreWebView2PermissionKind.Autoplay]
            for name in ('FileReadWrite',):
                kind = getattr(CoreWebView2PermissionKind, name, None)
                if kind is not None:
                    allowed.append(kind)
            allowed = tuple(set(allowed))

            def on_permission(_s, e):
                try:
                    if e.PermissionKind in allowed:
                        e.State = CoreWebView2PermissionState.Allow
                except Exception as ex:
                    log('permission err', ex)

            core.PermissionRequested += on_permission
            refs.append(on_permission)
        except Exception as ex:
            log('permission patch err', ex)
        orig(self, sender, args)

    ec.EdgeChrome.on_webview_ready = patched
    return refs


def main():
    try:
        import webview
    except Exception as ex:
        notify_error('MOS', '缺少桌面外壳依赖 pywebview。\n请在项目目录运行：npm run setup:desktop\n\n' + str(ex))
        return 1

    try:
        ensure_services()
    except Exception as ex:
        notify_error('MOS 启动失败', str(ex))
        return 1

    try:
        install_permission_patch()
    except Exception as ex:
        log('permission patch failed (native prompt will be used):', ex)

    webview.settings['ALLOW_DOWNLOADS'] = True
    webview.settings['OPEN_EXTERNAL_LINKS_IN_BROWSER'] = True
    debug_port = os.environ.get('MOCAP_REMOTE_DEBUG_PORT')
    if debug_port:
        try:
            webview.settings['REMOTE_DEBUGGING_PORT'] = int(debug_port)
            log('remote debugging port', debug_port)
        except Exception:
            pass

    mode = parse_arg('mode', 'fusion')
    page = parse_arg('page', '0')
    url = f'http://127.0.0.1:{PORT}/?autostart=1&mode={mode}&page={page}&desktop=1&global=1'

    # 让任务栏把窗口归到本应用，而不是 python.exe
    if IS_WIN:
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID('MOS.Desktop')
        except Exception:
            pass

    left, top, right, bottom, scale = screen_geometry()
    work_w = (right - left) / scale
    work_h = (bottom - top) / scale
    width = int(min(1600, max(1100, work_w - 90)))
    height = int(min(980, max(680, work_h - 70)))
    x = int(left / scale + (work_w - width) / 2)
    y = int(top / scale + (work_h - height) / 2)

    class Api:
        def __init__(self):
            # 注意：属性不能用公开名字保存 Window 对象。pywebview 会递归遍历 js_api 的
            # 公开属性来生成 JS API，遇到 Window 对象会展开大量内部方法并导致初始化异常。
            self._window = None
            self.maximized = False

        def _bind(self, window):
            self._window = window
            window.events.maximized += self._on_maximized
            window.events.restored += self._on_restored

        def _on_maximized(self):
            log('event maximized')
            self.maximized = True
            self._notify(True)

        def _on_restored(self):
            log('event restored')
            self.maximized = False
            self._notify(False)

        def _notify(self, value):
            try:
                if self._window:
                    self._window.evaluate_js(f'window.__mocapDesktopState && window.__mocapDesktopState({str(bool(value)).lower()})')
            except Exception:
                pass

        # 供页面 window.pywebview.api 调用
        def minimize(self):
            log('api minimize')
            if self._window:
                self._window.minimize()
            return True

        def toggle_maximize(self):
            log('api toggle_maximize')
            if not self._window:
                return False
            if self.maximized:
                self._window.restore()
            else:
                self._window.maximize()
            return True

        def close_window(self):
            log('api close_window')
            if self._window:
                self._window.destroy()
            return True

        def is_maximized(self):
            log('api is_maximized ->', bool(self.maximized))
            return bool(self.maximized)

    api = Api()
    PROFILE.mkdir(exist_ok=True)
    log('creating window', width, height, x, y, url)
    try:
        window = webview.create_window(
            'MOS',
            url=url,
            js_api=api,
            width=width,
            height=height,
            x=x,
            y=y,
            min_size=(1040, 680),
            resizable=True,
            frameless=True,
            easy_drag=False,
            shadow=False,
            background_color='#f6eef2',
            text_select=False,
            zoomable=False,
        )
        log('window created, binding events')
        api._bind(window)
        log('events bound')
    except Exception as ex:
        log('create_window failed', repr(ex), traceback.format_exc())
        raise

    def after_start(win):
        time.sleep(0.6)
        set_window_icon()

    try:
        log('starting webview')
        webview.start(after_start, window, gui='edgechromium', debug=False,
                      private_mode=False, storage_path=str(PROFILE),
                      icon=str(ROOT / 'assets' / 'icon.ico'))
        log('webview ended')
    except Exception as ex:
        log('webview.start failed', repr(ex), traceback.format_exc())
        notify_error('MOS 启动失败', str(ex))
        log('webview error', traceback.format_exc())
        return 1
    finally:
        cleanup_children()
    return 0


if __name__ == '__main__':
    try:
        code = main()
    except Exception as ex:
        notify_error('MOS 启动失败', str(ex))
        log(traceback.format_exc())
        code = 1
    finally:
        cleanup_children()
    sys.exit(code or 0)
