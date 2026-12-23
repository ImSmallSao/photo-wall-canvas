"""Browser regression test using a throwaway PHP installation."""
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
import shutil
import socket
import subprocess

root = Path(__file__).resolve().parents[1]
with TemporaryDirectory() as directory, sync_playwright() as pw:
    base = Path(directory)
    for name in ['api', 'js', 'assets', 'css']:
        shutil.copytree(root / name, base / name)
    for name in ['router.php', 'index.html', 'style.css', 'image-viewer.css']:
        shutil.copy(root / name, base)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        address = '127.0.0.1:%s' % sock.getsockname()[1]
    server = subprocess.Popen(['php', '-S', address, 'router.php'], cwd=base, stderr=subprocess.DEVNULL)
    try:
        browser = pw.chromium.launch()
        page = browser.new_page()
        page.set_default_timeout(6000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        url = 'http://' + address
        page.route('https://**', lambda route: route.abort())
        setup = page.request.post(url + '/api/auth.php?action=setup',
                                  data={'username': 'test', 'password': 'tempTest123'})
        assert setup.ok, setup.text()
        assert page.request.get(url+'/data/users.json').status == 404
        page.goto(url)
        page.evaluate("async () => { window.wall = (await import('./js/state.js')).app }")
        page.wait_for_function('wall._serverVersion >= 2 && !wall._dirty')
        page.on('dialog', lambda dialog: dialog.accept())
        with page.expect_file_chooser() as chooser:
            page.evaluate('wall.importJson()')
        chooser.value.set_files(root/'examples/journey.json')
        page.click('#confirm-import')
        page.wait_for_function("wall.getCurrentWall().name === '山间一日' && wall.getCurrentPage().photos.length === 3")
        page.wait_for_function("document.querySelectorAll('.photo-wrapper img').length === 3 && [...document.querySelectorAll('.photo-wrapper img')].every(i=>i.naturalWidth)")
        page.wait_for_timeout(450)
        assert page.evaluate("""() => {
            const area = wall.elements.canvasWrapper.getBoundingClientRect();
            const items = document.querySelectorAll('.photo-item, .node');
            return items.length === 6 && [...items].every(el => {
                const r = el.getBoundingClientRect();
                return r.left >= area.left && r.right <= area.right &&
                       r.top >= area.top && r.bottom <= area.bottom;
            });
        }"""), "Sample project did not fit inside the canvas"
        assert not errors, errors
        print("PASS: blank install and demo import")
    finally:
        server.terminate()
        server.wait()
