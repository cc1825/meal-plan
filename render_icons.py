"""assets/icon.svg → icon-32/180/192/512.png (Playwright Chromium 렌더, 전체 채움 정사각형)"""
import re, pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent
svg = (ROOT / "assets" / "icon.svg").read_text(encoding="utf-8")
# PNG 아이콘은 꽉 찬 정사각형 (iOS/Android 가 알아서 둥글게 마스킹)
square = re.sub(r'<rect width="512" height="512" rx="116"', '<rect width="512" height="512"', svg, count=1)
square = square.replace('viewBox="0 0 512 512"', 'viewBox="0 0 512 512" preserveAspectRatio="xMidYMid slice"')

HTML = f"""<!doctype html><html><head><style>
html,body{{margin:0;padding:0;background:transparent}}
svg{{display:block;width:100vw;height:100vh}}
</style></head><body>{square}</body></html>"""

with sync_playwright() as p:
    browser = p.chromium.launch()
    for size in (32, 180, 192, 512):
        ctx = browser.new_context(viewport={"width": size, "height": size}, device_scale_factor=1)
        page = ctx.new_page()
        page.set_content(HTML)
        out = ROOT / "assets" / f"icon-{size}.png"
        page.screenshot(path=str(out), omit_background=True, clip={"x": 0, "y": 0, "width": size, "height": size})
        ctx.close()
        print("wrote", out)
    browser.close()
