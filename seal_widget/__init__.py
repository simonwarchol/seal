import importlib.metadata
import pathlib
import subprocess
import threading
from urllib.parse import urlparse

import anywidget
import traitlets


try:
    __version__ = importlib.metadata.version("seal_widget")
except importlib.metadata.PackageNotFoundError:
    __version__ = "unknown"


def _is_hosted(url):
    """Whether the browser can download this file itself: an http(s) URL on another machine."""
    if not isinstance(url, str):
        return False
    parsed = urlparse(url)
    return parsed.scheme in ("http", "https") and parsed.hostname not in ("localhost", "127.0.0.1", "0.0.0.0", "::1")


class Seal(anywidget.AnyWidget):
    """Seal widget"""

    build_dir = pathlib.Path(__file__).parents[1] / "seal_widget" / "static"
    _esm = build_dir / "index.js"
    _css = build_dir / "index.css"
    value = traitlets.Int(0).tag(sync=True)
    config = traitlets.Dict().tag(sync=True)
    server_url = traitlets.Unicode("http://localhost:8181").tag(sync=True)

    def __init__(self, df, config, server_url="http://localhost:8181", **kwargs):
        super().__init__(**kwargs)
        self.df = df
        self.config = config
        # With no DataFrame, and the cell table and SHAP values at public URLs (like
        # the demo datasets on S3), the browser computes the set summaries itself, as
        # the web app does. No server is started, so this also works in Colab, where
        # the browser can't reach a server running next to the kernel.
        if df is None and _is_hosted(config.get("parquetUrl")) and _is_hosted(config.get("shapUrl")):
            self.server_url = ""
            return
        # Otherwise start the FastAPI server in a separate thread.
        self.server_url = server_url
        print("Starting server", server_url)
        self.server_thread = threading.Thread(target=self._start_server, daemon=True)
        self.server_thread.start()

    def _start_server(self):
        # Import and run the FastAPI server
        from seal_widget.main import app, load_dataset
        import uvicorn

        if self.df is not None:
            # Serve the DataFrame, with the config's SHAP values, under its dataset ID.
            load_dataset(self.config.get("datasetId"), df=self.df, shap_path=self.config.get("shapUrl"))
        uvicorn.run(app, host="localhost", port=8181)
