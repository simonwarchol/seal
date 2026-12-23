import importlib.metadata
import io
import pathlib
import warnings

import anywidget
import traitlets


try:
    __version__ = importlib.metadata.version("seal_widget")
except importlib.metadata.PackageNotFoundError:
    __version__ = "unknown"


def _csv(df):
    return None if df is None else df.to_csv(index=False).encode()


def _parquet(df):
    if df is None:
        return None
    buffer = io.BytesIO()
    df.to_parquet(buffer, index=False)
    return buffer.getvalue()


class Seal(anywidget.AnyWidget):
    """SEAL in a notebook: the web app's front end, analysis included.

    config names the dataset's files (see the README). Instead of reading the cell
    table and SHAP values from the config's URLs, the widget can take pandas
    DataFrames: df, one row per cell (in place of csvUrl and parquetUrl), and
    shap, one row per row of df (in place of shapUrl). They are sent to the
    browser, which computes everything, as it does for the web app.
    """

    _esm = pathlib.Path(__file__).parent / "static" / "index.js"
    _css = pathlib.Path(__file__).parent / "static" / "index.css"
    value = traitlets.Int(0).tag(sync=True)
    config = traitlets.Dict().tag(sync=True)
    # The DataFrames as files: the cells as CSV for the views and as Parquet for
    # the analysis, the SHAP values as Parquet.
    cells_csv = traitlets.Bytes(None, allow_none=True).tag(sync=True)
    cells_parquet = traitlets.Bytes(None, allow_none=True).tag(sync=True)
    shap_parquet = traitlets.Bytes(None, allow_none=True).tag(sync=True)

    def __init__(self, df=None, config=None, shap=None, **kwargs):
        if config is None:
            raise TypeError("Seal() needs a config; see the README's notebook example")
        if shap is not None and df is not None and len(shap) != len(df):
            raise ValueError(f"shap has {len(shap)} rows but df has {len(df)}: it needs one row per cell, in df's order")
        if df is not None and shap is None and "shapUrl" not in config:
            warnings.warn("Seal: no shap DataFrame or shapUrl, so there will be no set summaries", stacklevel=2)
        super().__init__(
            config=config,
            cells_csv=_csv(df),
            cells_parquet=_parquet(df),
            shap_parquet=_parquet(shap),
            **kwargs,
        )
