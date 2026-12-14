from __future__ import annotations

import json
import re
import sys
import threading
import unittest
from pathlib import Path
from urllib.request import urlopen

PINBOARD_ROOT = Path(__file__).resolve().parents[1]
EXT_DIR = PINBOARD_ROOT / "extension"
APP_DIR = EXT_DIR / "app"
JS_DIR = APP_DIR / "js"

if str(PINBOARD_ROOT) not in sys.path:
    sys.path.insert(0, str(PINBOARD_ROOT))

from server import create_server  # noqa: E402


class PinboardPrototypeTests(unittest.TestCase):
    def test_http_server_serves_health_and_static_assets(self) -> None:
        server = create_server("127.0.0.1", 0)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()

        try:
            with urlopen(f"http://127.0.0.1:{port}/api/health", timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                self.assertIn("application/json", resp.headers.get("Content-Type", ""))
                data = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(data, {"status": "ok", "app": "pinboard"})

            expected_assets = [
                ("/", "text/html"),
                ("/styles.css", "text/css"),
                ("/js/state.js", "application/javascript"),
                ("/js/canvas.js", "application/javascript"),
                ("/js/parser.js", "application/javascript"),
                ("/js/renderer.js", "application/javascript"),
                ("/js/interact.js", "application/javascript"),
                ("/js/bridge.js", "application/javascript"),
                ("/js/layout.js", "application/javascript"),
                ("/js/exporter.js", "application/javascript"),
                ("/js/i18n.js", "application/javascript"),
                ("/js/main.js", "application/javascript"),
            ]
            for route, expected_mime in expected_assets:
                with urlopen(f"http://127.0.0.1:{port}{route}", timeout=5) as resp:
                    self.assertEqual(resp.status, 200, f"Unexpected status for {route}")
                    content_type = resp.headers.get("Content-Type", "")
                    self.assertIn(expected_mime, content_type, f"Bad MIME for {route}: {content_type}")
                    body = resp.read().decode("utf-8")
                    self.assertTrue(len(body) > 0, f"Empty body for {route}")
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def test_es_module_imports_resolve_to_existing_files(self) -> None:
        import_pattern = re.compile(r"""from\s+['"](\.[^'"]+)['"]""")
        js_files = sorted(JS_DIR.glob("*.js"))
        self.assertGreaterEqual(len(js_files), 7)

        for js_file in js_files:
            content = js_file.read_text(encoding="utf-8")
            for rel_import in import_pattern.findall(content):
                target = (js_file.parent / rel_import).resolve()
                self.assertTrue(
                    target.is_file(),
                    f"Broken ES import '{rel_import}' in {js_file.name}",
                )

    def test_index_html_contains_required_dom_ids(self) -> None:
        html = (APP_DIR / "index.html").read_text(encoding="utf-8")
        for dom_id in (
            "viewport",
            "world",
            "hud",
            "url-popover",
            "empty-guide",
            "btn-snap",
            "btn-layout",
            "layout-popover",
            "export-popover",
        ):
            self.assertIn(f'id="{dom_id}"', html)
        self.assertIn('data-layout-cols="10"', html)
        self.assertIn('data-export-format="json"', html)
        self.assertIn('data-export-format="html"', html)
        for removed_id in ("btn-add-text", "btn-layout-free", "btn-layout-1", "btn-layout-2", "btn-layout-3"):
            self.assertNotIn(f'id="{removed_id}"', html)

    def test_extension_manifest_v3_and_scripts_exist(self) -> None:
        manifest_path = EXT_DIR / "manifest.json"
        self.assertTrue(manifest_path.is_file())
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

        self.assertEqual(manifest.get("manifest_version"), 3)
        worker = manifest.get("background", {}).get("service_worker")
        self.assertTrue(worker)
        self.assertTrue((EXT_DIR / worker).is_file())

        content_scripts = manifest.get("content_scripts", [])
        self.assertEqual(len(content_scripts), 1)
        capture_entry = content_scripts[0]
        matches = capture_entry.get("matches", [])
        self.assertIn("http://*/*", matches)
        self.assertIn("https://*/*", matches)
        self.assertEqual(capture_entry.get("js"), ["content-capture.js"])
        for script_rel in capture_entry.get("js", []):
            self.assertTrue(
                (EXT_DIR / script_rel).is_file(),
                f"Missing content script: {script_rel}",
            )

        self.assertFalse((EXT_DIR / "content-board.js").exists())
        manifest_raw = manifest_path.read_text(encoding="utf-8")
        background_raw = (EXT_DIR / "background.js").read_text(encoding="utf-8")
        for dev_host in ("localhost:8787", "127.0.0.1:8787", "10.30.21.145:8787"):
            self.assertNotIn(dev_host, manifest_raw)
            self.assertNotIn(dev_host, background_raw)

    def test_text_card_support_present_in_modules_and_extension(self) -> None:
        state_js = (JS_DIR / "state.js").read_text(encoding="utf-8")
        parser_js = (JS_DIR / "parser.js").read_text(encoding="utf-8")
        renderer_js = (JS_DIR / "renderer.js").read_text(encoding="utf-8")
        background_js = (EXT_DIR / "background.js").read_text(encoding="utf-8")

        self.assertIn("'text'", state_js)
        self.assertIn("isSingleUrlText", parser_js)
        self.assertIn("type: 'text'", parser_js)
        self.assertIn("_buildTextContent", renderer_js)
        self.assertIn("enterTextEditMode", renderer_js)
        self.assertIn("pinboard-add-text", background_js)

    def test_snap_and_layout_modules_wired(self) -> None:
        canvas_js = (JS_DIR / "canvas.js").read_text(encoding="utf-8")
        interact_js = (JS_DIR / "interact.js").read_text(encoding="utf-8")
        layout_js = (JS_DIR / "layout.js").read_text(encoding="utf-8")
        main_js = (JS_DIR / "main.js").read_text(encoding="utf-8")

        self.assertIn("BASE_GRID_SIZE / 5", canvas_js)
        self.assertIn("snapToGrid", canvas_js)
        self.assertIn("snapToGrid", interact_js)
        self.assertIn("arrangeColumnsLayout", layout_js)
        self.assertIn("arrangeColumnsLayout", main_js)

    def test_i18n_supports_browser_languages_and_static_markers(self) -> None:
        i18n_js = (JS_DIR / "i18n.js").read_text(encoding="utf-8")
        index_html = (APP_DIR / "index.html").read_text(encoding="utf-8")

        self.assertIn("navigator.languages", i18n_js)
        self.assertIn("applyStaticTranslations", i18n_js)
        for locale in ("ko:", "en:", "ja:", "zh:"):
            self.assertIn(locale, i18n_js)
        for attr in ("data-i18n=", "data-i18n-title=", "data-i18n-placeholder="):
            self.assertIn(attr, index_html)

    def test_split_media_text_gap_scale_and_axis_handles(self) -> None:
        parser_js = (JS_DIR / "parser.js").read_text(encoding="utf-8")
        main_js = (JS_DIR / "main.js").read_text(encoding="utf-8")
        layout_js = (JS_DIR / "layout.js").read_text(encoding="utf-8")
        renderer_js = (JS_DIR / "renderer.js").read_text(encoding="utf-8")
        interact_js = (JS_DIR / "interact.js").read_text(encoding="utf-8")
        styles_css = (APP_DIR / "styles.css").read_text(encoding="utf-8")

        self.assertIn("parseDataTransferItems", parser_js)
        self.assertIn("extractItemsFromHtml", parser_js)
        self.assertIn("parseDataTransferItems", main_js)
        self.assertIn("GAP_SCALE = 0.7", layout_js)
        for axis in ("'n'", "'s'", "'e'", "'w'"):
            self.assertIn(axis, renderer_js)
        for cls in (".resize-handle.n", ".resize-handle.s", ".resize-handle.e", ".resize-handle.w"):
            self.assertIn(cls, styles_css)
        self.assertIn("isHorizontalOnly", interact_js)
        self.assertIn("isVerticalOnly", interact_js)

    def test_create_new_text_box_feature(self) -> None:
        main_js = (JS_DIR / "main.js").read_text(encoding="utf-8")
        i18n_js = (JS_DIR / "i18n.js").read_text(encoding="utf-8")
        styles_css = (APP_DIR / "styles.css").read_text(encoding="utf-8")

        self.assertIn("createNewTextBox", main_js)
        self.assertNotIn("btn-add-text", main_js)
        self.assertIn("text.placeholder", i18n_js)
        self.assertIn(".board-text-body:empty::before", styles_css)

    def test_text_style_controls_present(self) -> None:
        state_js = (JS_DIR / "state.js").read_text(encoding="utf-8")
        renderer_js = (JS_DIR / "renderer.js").read_text(encoding="utf-8")
        interact_js = (JS_DIR / "interact.js").read_text(encoding="utf-8")
        styles_css = (APP_DIR / "styles.css").read_text(encoding="utf-8")
        i18n_js = (JS_DIR / "i18n.js").read_text(encoding="utf-8")

        self.assertIn("DEFAULT_TEXT_STYLE", state_js)
        self.assertIn("normalizeTextStyle", state_js)
        self.assertIn("updateTextStyle", renderer_js)
        self.assertIn("_buildTextStyleBar", renderer_js)
        self.assertIn(".text-style-bar", styles_css)
        self.assertIn(".board-item.editing .text-style-bar", styles_css)
        self.assertNotIn("style-open", styles_css)
        self.assertNotIn("addBtn('style'", renderer_js)
        self.assertIn(".text-style-bar", interact_js)
        for key in ("style.bold", "style.italic", "style.bgColor", "style.resetTitle"):
            self.assertIn(key, i18n_js)

    def test_drag_reorder_in_layout_mode(self) -> None:
        state_js = (JS_DIR / "state.js").read_text(encoding="utf-8")
        layout_js = (JS_DIR / "layout.js").read_text(encoding="utf-8")
        interact_js = (JS_DIR / "interact.js").read_text(encoding="utf-8")
        styles_css = (APP_DIR / "styles.css").read_text(encoding="utf-8")
        i18n_js = (JS_DIR / "i18n.js").read_text(encoding="utf-8")

        self.assertIn("reorderUnlockedItems", state_js)
        self.assertIn("getLayoutCols", state_js)
        self.assertIn("computeLayoutPlacements", layout_js)
        self.assertIn("mode: 'reorder'", interact_js)
        self.assertIn("_onReorderMove", interact_js)
        self.assertIn(".reorder-placeholder", styles_css)
        self.assertIn("btn.layoutFree", i18n_js)

    def test_layout_popover_10_cols_and_export_credit(self) -> None:
        state_js = (JS_DIR / "state.js").read_text(encoding="utf-8")
        layout_js = (JS_DIR / "layout.js").read_text(encoding="utf-8")
        exporter_js = (JS_DIR / "exporter.js").read_text(encoding="utf-8")
        i18n_js = (JS_DIR / "i18n.js").read_text(encoding="utf-8")
        main_js = (JS_DIR / "main.js").read_text(encoding="utf-8")

        self.assertIn("EXPORT_CREDIT", state_js)
        self.assertIn("MoaShot : Instant Pinboard", state_js)
        self.assertIn("모아샷 : Instant Pinboard", state_js)
        self.assertIn("Studio 508", state_js)
        self.assertIn("getExportCredit", state_js)
        self.assertIn("credit:", state_js)
        self.assertIn("getExportCredit", exporter_js)
        self.assertIn("lang: getLocale()", main_js)
        self.assertIn("num <= 10", state_js)
        self.assertIn("Math.min(10,", layout_js)
        self.assertIn("'btn.layout'", i18n_js)
        self.assertIn("layoutPopoverEl", main_js)

    def test_html_export_feature(self) -> None:
        exporter_js = (JS_DIR / "exporter.js").read_text(encoding="utf-8")
        main_js = (JS_DIR / "main.js").read_text(encoding="utf-8")
        i18n_js = (JS_DIR / "i18n.js").read_text(encoding="utf-8")

        self.assertIn("exportBoardAsHtml", exporter_js)
        self.assertIn("export function formatLocalTimestamp", exporter_js)
        self.assertIn("escapeHtml", exporter_js)
        self.assertIn("EXPORT_CREDIT", exporter_js)
        self.assertIn("pinboard-credit", exporter_js)
        self.assertIn("exportBoardAsHtml", main_js)
        self.assertIn("formatLocalTimestamp()", main_js)
        self.assertIn("exportPopoverEl", main_js)
        self.assertIn("'export.html'", i18n_js)

    def test_text_box_newline_preservation(self) -> None:
        renderer_js = (JS_DIR / "renderer.js").read_text(encoding="utf-8")
        main_js = (JS_DIR / "main.js").read_text(encoding="utf-8")
        exporter_js = (JS_DIR / "exporter.js").read_text(encoding="utf-8")

        self.assertIn("export function extractEditableText", renderer_js)
        self.assertIn("extractEditableText(bodyEl)", renderer_js)
        self.assertNotIn("bodyEl.textContent ?? ''", renderer_js)
        self.assertIn("bodyEl.textContent = normalized;", renderer_js)
        self.assertIn("addEventListener('input', onInput)", renderer_js)
        self.assertIn("renderer.clearInteractiveModes();", main_js)
        self.assertIn("replace(/\\r\\n?/g, '\\n')", exporter_js)
        self.assertIn("white-space: pre-wrap;", exporter_js)

    def test_standalone_chrome_extension_ready(self) -> None:
        manifest = json.loads((EXT_DIR / "manifest.json").read_text(encoding="utf-8"))
        action = manifest.get("action", {})
        self.assertTrue(isinstance(action, dict) and "default_title" in action)
        self.assertNotIn("default_popup", action)

        icons = manifest.get("icons", {})
        for size in ("16", "32", "48", "128"):
            rel_icon = icons.get(size)
            self.assertTrue(rel_icon, f"Missing icon for size {size}")
            icon_path = EXT_DIR / rel_icon
            self.assertTrue(icon_path.is_file(), f"Missing icon file: {icon_path}")
            self.assertTrue(
                icon_path.read_bytes().startswith(b"\x89PNG\r\n\x1a\n"),
                f"Invalid PNG header in {icon_path}",
            )

        index_html = (APP_DIR / "index.html").read_text(encoding="utf-8")
        inline_script_bodies = re.findall(r"<script\b(?![^>]*\bsrc=)[^>]*>(.*?)</script>", index_html, re.S | re.I)
        self.assertEqual(inline_script_bodies, [], "MV3 forbids inline <script> bodies")
        self.assertIsNone(
            re.search(r"\son[a-z]+\s*=", index_html, re.I),
            "MV3 forbids inline event handlers in index.html",
        )

        for entry in EXT_DIR.rglob("*"):
            self.assertFalse(
                entry.name.startswith((".", "_")),
                f"Chrome Load unpacked rejects reserved dot/underscore entries: {entry}",
            )

        background_js = (EXT_DIR / "background.js").read_text(encoding="utf-8")
        bridge_js = (JS_DIR / "bridge.js").read_text(encoding="utf-8")
        renderer_js = (JS_DIR / "renderer.js").read_text(encoding="utf-8")

        self.assertIn("chrome.action.onClicked", background_js)
        self.assertIn("chrome.runtime.getURL('app/index.html')", background_js)
        self.assertIn("!payload.url && !payload.text", background_js)
        self.assertIn("chrome.runtime.sendMessage", bridge_js)
        self.assertIn("chrome.runtime.onMessage", bridge_js)
        self.assertIn("window.location.protocol === 'http:' || window.location.protocol === 'https:'", renderer_js)

    def test_split_view_and_side_panel_fallback(self) -> None:
        manifest = json.loads((EXT_DIR / "manifest.json").read_text(encoding="utf-8"))
        background_js = (EXT_DIR / "background.js").read_text(encoding="utf-8")
        styles_css = (APP_DIR / "styles.css").read_text(encoding="utf-8")

        self.assertIn("sidePanel", manifest.get("permissions", []))
        self.assertEqual(manifest.get("side_panel", {}).get("default_path"), "app/index.html")
        self.assertIn("supportsNativeSplitView", background_js)
        self.assertIn("splitWithTabId", background_js)
        self.assertIn("chrome.sidePanel.open", background_js)
        self.assertIn("setPanelBehavior", background_js)
        self.assertIn("pinboard-open-sidepanel", background_js)
        self.assertIn("pinboard-open-tab", background_js)
        self.assertIn("chrome.runtime.sendMessage({ type: 'PUSH_ITEM', payload })", background_js)
        self.assertIn("flex-wrap: wrap;", styles_css)
        self.assertIn("@media (max-width: 680px)", styles_css)

    def test_text_box_antigravity_scrollbar_style(self) -> None:
        styles_css = (APP_DIR / "styles.css").read_text(encoding="utf-8")
        exporter_js = (JS_DIR / "exporter.js").read_text(encoding="utf-8")
        canvas_js = (JS_DIR / "canvas.js").read_text(encoding="utf-8")
        interact_js = (JS_DIR / "interact.js").read_text(encoding="utf-8")

        for content in (styles_css, exporter_js):
            self.assertIn(".board-text-body::-webkit-scrollbar", content)
            self.assertIn(".board-text-body::-webkit-scrollbar-thumb", content)
            self.assertIn("background-clip: content-box;", content)
            self.assertIn("border-radius: 999px;", content)
            self.assertIn("overscroll-behavior: contain;", content)
            self.assertIn("@supports not selector(::-webkit-scrollbar)", content)

        self.assertIn("e.target?.closest?.('.board-text-body')", canvas_js)
        self.assertIn("e.target.closest?.('.board-text-body')", interact_js)

    def test_html_source_paste_preserves_text_and_image_order(self) -> None:
        parser_js = (JS_DIR / "parser.js").read_text(encoding="utf-8")
        main_js = (JS_DIR / "main.js").read_text(encoding="utf-8")
        renderer_js = (JS_DIR / "renderer.js").read_text(encoding="utf-8")
        manifest = json.loads((EXT_DIR / "manifest.json").read_text(encoding="utf-8"))

        self.assertIn("export function looksLikeHtmlSource", parser_js)
        self.assertIn("export function parsePlainInputs", parser_js)
        self.assertIn("SPLIT_HEADING_STYLES", parser_js)
        self.assertIn("H1: { fontSize: 28, fontWeight: 'bold' }", parser_js)
        self.assertIn("H2: { fontSize: 22, fontWeight: 'bold' }", parser_js)
        self.assertIn("H3: { fontSize: 18, fontWeight: 'bold' }", parser_js)
        self.assertIn("hasStructuredText", parser_js)
        self.assertIn("'BUTTON'", parser_js)
        self.assertIn("aria-hidden", parser_js)
        self.assertIn("flushText()", parser_js)
        self.assertIn("parsePlainInputs(plain)", parser_js)
        self.assertIn("parsePlainInputs", main_js)
        self.assertIn("descriptor.textStyle", main_js)
        self.assertIn("onItemAutoResize", main_js)
        self.assertIn("onItemAutoResize", renderer_js)
        self.assertIn("autoMaxWidths", renderer_js)
        self.assertEqual(manifest.get("version"), "1.2.15")

        privacy_path = PINBOARD_ROOT / "PRIVACY.md"
        self.assertTrue(privacy_path.is_file(), "Missing PRIVACY.md for Chrome Web Store")
        privacy_md = privacy_path.read_text(encoding="utf-8")
        self.assertIn("100% locally", privacy_md)
        self.assertIn("외부 서버", privacy_md)

    def test_layout_direction_toggle_and_vertical_flow(self) -> None:
        index_html = (APP_DIR / "index.html").read_text(encoding="utf-8")
        state_js = (JS_DIR / "state.js").read_text(encoding="utf-8")
        layout_js = (JS_DIR / "layout.js").read_text(encoding="utf-8")
        interact_js = (JS_DIR / "interact.js").read_text(encoding="utf-8")
        i18n_js = (JS_DIR / "i18n.js").read_text(encoding="utf-8")

        self.assertIn("layout-top-row", index_html)
        self.assertIn("btn-layout-direction", index_html)
        self.assertIn("layoutDirection", state_js)
        self.assertIn("getLayoutDirection", state_js)
        self.assertIn("setLayoutDirection", state_js)
        self.assertIn("direction === 'vertical'", layout_js)
        self.assertIn("maxColumnBottom", layout_js)
        self.assertIn("balancedColumnBottom", layout_js)
        self.assertIn("effectiveColumnBottom", layout_js)
        self.assertIn("currentCol < metrics.cols - 1", layout_js)
        self.assertIn("viewportHeight: act.viewportHeight", interact_js)
        self.assertIn("direction: act.direction", interact_js)
        self.assertIn("btn.layoutDirHorizontal", i18n_js)
        self.assertIn("btn.layoutDirVertical", i18n_js)

    def test_png_capture_feature(self) -> None:
        manifest = json.loads((EXT_DIR / "manifest.json").read_text(encoding="utf-8"))
        background_js = (EXT_DIR / "background.js").read_text(encoding="utf-8")
        bridge_js = (JS_DIR / "bridge.js").read_text(encoding="utf-8")
        exporter_js = (JS_DIR / "exporter.js").read_text(encoding="utf-8")
        index_html = (APP_DIR / "index.html").read_text(encoding="utf-8")
        main_js = (JS_DIR / "main.js").read_text(encoding="utf-8")
        i18n_js = (JS_DIR / "i18n.js").read_text(encoding="utf-8")
        privacy_md = (PINBOARD_ROOT / "PRIVACY.md").read_text(encoding="utf-8")

        self.assertEqual(manifest.get("host_permissions"), ["http://*/*", "https://*/*"])
        self.assertIn("FETCH_IMAGE_DATA_URL", background_js)
        self.assertIn("fetchImageAsDataUrl", bridge_js)
        self.assertIn("export function computeCaptureBounds", exporter_js)
        self.assertIn("export async function exportBoardAsPngBlob", exporter_js)
        self.assertNotIn('id="btn-capture"', index_html)
        self.assertIn('data-export-format="png"', index_html)
        self.assertIn("captureBoardAsPng", main_js)
        self.assertIn("format === 'png'", main_js)
        for key in (
            "export.png",
            "toast.capturingPng",
            "toast.exportedPng",
            "toast.captureEmpty",
            "toast.captureError",
        ):
            self.assertEqual(i18n_js.count(f"'{key}':"), 4, msg=f"Missing locale entries for {key}")
        self.assertIn("host_permissions", privacy_md)
        self.assertIn("PNG", privacy_md)

    def test_comma_delimited_multi_url_input(self) -> None:
        parser_js = (JS_DIR / "parser.js").read_text(encoding="utf-8")
        index_html = (APP_DIR / "index.html").read_text(encoding="utf-8")
        i18n_js = (JS_DIR / "i18n.js").read_text(encoding="utf-8")

        self.assertIn("export function splitDelimitedUrls", parser_js)
        self.assertIn("splitDelimitedUrls(trimmed)", parser_js)
        self.assertIn("comma-separated for multiple", index_html)
        self.assertIn("쉼표로 여러 개 구분", i18n_js)
        self.assertIn("comma-separated for multiple", i18n_js)
        self.assertIn("カンマ区切りで複数可", i18n_js)
        self.assertIn("可用逗号分隔多个", i18n_js)

    def test_markdown_table_detection_and_preview(self) -> None:
        markdown_js = (JS_DIR / "markdown.js").read_text(encoding="utf-8")
        parser_js = (JS_DIR / "parser.js").read_text(encoding="utf-8")
        renderer_js = (JS_DIR / "renderer.js").read_text(encoding="utf-8")
        styles_css = (APP_DIR / "styles.css").read_text(encoding="utf-8")
        main_js = (JS_DIR / "main.js").read_text(encoding="utf-8")
        exporter_js = (JS_DIR / "exporter.js").read_text(encoding="utf-8")

        for fn_name in (
            "escapeMarkdownCell",
            "rowsToMarkdownTable",
            "parseMarkdownBlocks",
            "hasMarkdownTable",
            "tsvToMarkdownTable",
        ):
            self.assertIn(f"export function {fn_name}", markdown_js)

        self.assertIn("extractTableToMarkdown", parser_js)
        self.assertIn("tsvToMarkdownTable", parser_js)
        self.assertIn("hasMarkdownTable(it.text)", parser_js)
        self.assertIn("_renderTextBodyView", renderer_js)
        self.assertIn("has-md-table", renderer_js)
        self.assertIn("md-table", styles_css)
        self.assertIn("hasMarkdownTable", main_js)
        self.assertIn("renderMarkdownHtml", exporter_js)
        self.assertIn("hasMarkdownTable(rawText)", exporter_js)

    def test_small_image_and_favicon_batch_filtering(self) -> None:
        parser_js = (JS_DIR / "parser.js").read_text(encoding="utf-8")
        main_js = (JS_DIR / "main.js").read_text(encoding="utf-8")

        self.assertIn("export const SMALL_IMAGE_MIN_PX = 100", parser_js)
        for fn_name in (
            "isSmallImageDimensions",
            "isFaviconUrl",
            "shouldFilterBatchImage",
        ):
            self.assertIn(f"export function {fn_name}", parser_js)

        self.assertIn("probeImageDimensions", main_js)
        self.assertIn("filterBatchSmallImages", main_js)
        self.assertEqual(main_js.count("await filterBatchSmallImages(descriptors)"), 2)

    def test_delete_all_text_toolbar_action(self) -> None:
        state_js = (JS_DIR / "state.js").read_text(encoding="utf-8")
        renderer_js = (JS_DIR / "renderer.js").read_text(encoding="utf-8")
        i18n_js = (JS_DIR / "i18n.js").read_text(encoding="utf-8")

        self.assertIn("removeTextItems(", state_js)
        self.assertIn("'delete-all-text'", renderer_js)
        self.assertIn("removeTextItems({ preserveLocked: true })", renderer_js)
        for key in (
            "item.deleteAllText",
            "item.deleteAllTextTitle",
            "confirm.deleteAllText",
            "toast.deletedAllText",
            "toast.deleteAllTextNone",
        ):
            self.assertEqual(i18n_js.count(f"'{key}':"), 4, msg=f"Missing locale entries for {key}")

    def test_large_paste_oom_protection(self) -> None:
        state_js = (JS_DIR / "state.js").read_text(encoding="utf-8")
        parser_js = (JS_DIR / "parser.js").read_text(encoding="utf-8")
        renderer_js = (JS_DIR / "renderer.js").read_text(encoding="utf-8")
        main_js = (JS_DIR / "main.js").read_text(encoding="utf-8")
        i18n_js = (JS_DIR / "i18n.js").read_text(encoding="utf-8")

        self.assertIn("addItemsBatch(", state_js)
        self.assertIn("export const MAX_BATCH_PASTE_ITEMS = 120", parser_js)
        self.assertIn("export function capBatchDescriptors", parser_js)
        self.assertIn("mediaDedupKey", parser_js)
        self.assertIn("img.decoding = 'async'", renderer_js)
        self.assertIn("img.loading = 'lazy'", renderer_js)
        self.assertIn("PROBE_CONCURRENCY = 6", main_js)
        self.assertIn("store.addItemsBatch(", main_js)
        self.assertIn("DOM_CHUNK_SIZE = 20", main_js)
        self.assertEqual(i18n_js.count("'toast.batchTruncated':"), 4)

    def test_batch_paste_options_modal(self) -> None:
        parser_js = (JS_DIR / "parser.js").read_text(encoding="utf-8")
        index_html = (APP_DIR / "index.html").read_text(encoding="utf-8")
        styles_css = (APP_DIR / "styles.css").read_text(encoding="utf-8")
        main_js = (JS_DIR / "main.js").read_text(encoding="utf-8")
        i18n_js = (JS_DIR / "i18n.js").read_text(encoding="utf-8")

        self.assertIn("export const BATCH_MODAL_THRESHOLD = 10", parser_js)
        self.assertIn("export function applyBatchPasteOptions", parser_js)
        self.assertIn("videoCount", parser_js)
        self.assertIn('id="batch-paste-modal"', index_html)
        self.assertIn('id="batch-opt-dedupe"', index_html)
        self.assertIn('id="batch-opt-remove-text"', index_html)
        self.assertIn('id="btn-batch-add-all"', index_html)
        self.assertIn("#batch-paste-modal", styles_css)
        self.assertIn("promptBatchPasteOptions", main_js)
        self.assertIn("videos: rawStats.videoCount", main_js)
        self.assertIn("{videos}", i18n_js)
        self.assertIn("BATCH_MODAL_THRESHOLD", main_js)
        for key in (
            "batch.title",
            "batch.summary",
            "batch.dedupeImages",
            "batch.removeText",
            "batch.result",
            "batch.addCapped",
            "batch.addAll",
        ):
            self.assertEqual(i18n_js.count(f"'{key}':"), 4, msg=f"Missing locale entries for {key}")

    def test_youtube_list_paste_and_dedupe(self) -> None:
        parser_js = (JS_DIR / "parser.js").read_text(encoding="utf-8")
        index_html = (APP_DIR / "index.html").read_text(encoding="utf-8")
        i18n_js = (JS_DIR / "i18n.js").read_text(encoding="utf-8")

        self.assertIn("export function parseYouTubeHref", parser_js)
        self.assertIn("hasYouTubeLink", parser_js)
        self.assertIn("tag === 'A'", parser_js)
        self.assertIn("existingYouTubeKeys", parser_js)
        self.assertIn("seenYouTubeKeys", parser_js)
        self.assertIn("YouTube", index_html)
        self.assertIn("이미지·YouTube 중복 제거", i18n_js)
        self.assertIn("Remove duplicate images & YouTube", i18n_js)
        self.assertIn("重複画像・YouTubeを除外", i18n_js)
        self.assertIn("去除重复图片和 YouTube", i18n_js)

    def test_viewport_resize_and_zoom_auto_reflow(self) -> None:
        layout_js = (JS_DIR / "layout.js").read_text(encoding="utf-8")
        main_js = (JS_DIR / "main.js").read_text(encoding="utf-8")

        self.assertIn("export function hasMeaningfulViewportResize", layout_js)
        self.assertIn("hasMeaningfulViewportResize", main_js)
        self.assertIn("VIEWPORT_RESIZE_DEBOUNCE_MS", main_js)
        self.assertIn("ResizeObserver", main_js)
        self.assertIn("applyViewportAutoReflow", main_js)
        self.assertIn("scheduleViewportReflow", main_js)
        self.assertIn("onZoomChange", main_js)
        self.assertIn("resetCamera: false", main_js)
        self.assertIn("preserveOrder: true", main_js)


if __name__ == "__main__":
    unittest.main()
