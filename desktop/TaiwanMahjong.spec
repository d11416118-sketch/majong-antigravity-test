# PyInstaller 設定：Windows 產出單一 .exe，macOS 產出 .app。
# 只打包 templates/ 與 static/；.env 與 data/ 含金鑰和帳號，絕對不可加入。
import os
import sys

ROOT = os.path.dirname(SPECPATH)
ICON = os.path.join(ROOT, "static", "icons", "app-icon-512.png")
IS_MAC = sys.platform == "darwin"

a = Analysis(
    [os.path.join(ROOT, "desktop_app.py")],
    pathex=[ROOT],
    datas=[
        (os.path.join(ROOT, "templates"), "templates"),
        (os.path.join(ROOT, "static"), "static"),
    ],
    hiddenimports=["engineio.async_drivers.threading", "simple_websocket"],
    excludes=["eventlet", "gevent", "tkinter", "PIL", "pytest"],
)
pyz = PYZ(a.pure)

if IS_MAC:
    exe = EXE(
        pyz,
        a.scripts,
        exclude_binaries=True,
        name="TaiwanMahjong",
        console=False,
        icon=ICON,
    )
    bundle = COLLECT(exe, a.binaries, a.datas, name="TaiwanMahjong")
    app = BUNDLE(
        bundle,
        name="TaiwanMahjong.app",
        icon=ICON,
        bundle_identifier="com.twmahjong.desktop",
        info_plist={
            "CFBundleDisplayName": "台灣麻將",
            "NSHighResolutionCapable": True,
            "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},
            "NSLocalNetworkUsageDescription": "讓同一個 Wi-Fi 的朋友可以連進來一起打麻將。",
        },
    )
else:
    exe = EXE(
        pyz,
        a.scripts,
        a.binaries,
        a.datas,
        name="TaiwanMahjong",
        console=False,
        upx=False,
        icon=ICON,
    )
