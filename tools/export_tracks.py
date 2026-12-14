#!/usr/bin/env python3
"""v2.0e 多赛道（§20.11.1 / art §16.1）：用无头浏览器跑 ?export=track&track=<id>，把开发几何导出成
../assets/track/track_centerline_<id>_1.2px.json（与晨星 track_centerline_1.2px.json 同格式），美术 tracks_build.py 读它对齐整图。
用法（在 game/ 下）：python3 tools/export_tracks.py [id ...]   缺省 = config/meta.json tracks.defs 全部
"""
import asyncio, json, os, sys, threading, http.server, socketserver, functools
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.normpath(os.path.join(ROOT, '..', 'assets', 'track'))
ids = sys.argv[1:] or list(json.load(open(os.path.join(ROOT, 'config', 'meta.json')))['tracks']['defs'])
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = socketserver.TCPServer(('127.0.0.1', 0), functools.partial(Q, directory=ROOT)); port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
async def main():
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        for tid in ids:
            pg = await b.new_page(); errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto(f'http://127.0.0.1:{port}/index.html?export=track&track={tid}&online=0&meta=0')
            await pg.wait_for_function('document.title==="EXPORT_DONE"', timeout=120000)
            meta = await pg.evaluate('window.__export.meta')
            assert meta.get('trackId') == tid, (tid, meta.get('trackId'))
            meta['source'] = 'dev-export：game tools/export_tracks.py（?export=track&track=' + tid + '）'
            fn = os.path.join(OUT, f'track_centerline_{tid}_1.2px.json')
            json.dump(meta, open(fn, 'w'), ensure_ascii=False)
            print(tid, 'sizePx', meta['sizePx'], 'zones', [z['id'] for z in meta['zones']], '→', fn, ('errors: ' + '; '.join(errs)) if errs else '')
            await pg.close()
        await b.close()
asyncio.run(main())
