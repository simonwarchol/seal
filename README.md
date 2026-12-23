# SEAL: Spatially-resolved Embedding Analysis with Linked Imaging Data

**[Live demo](https://sealvis.com)** ·
**[Paper (IEEE TVCG)](https://doi.org/10.1109/TVCG.2025.3634794)** ·
**[Preprint (bioRxiv)](https://doi.org/10.1101/2025.07.19.665696)** ·
**[Colab notebook](https://colab.research.google.com/drive/19R40QsP7f5ZRu6L3BRfc3317_66yRL7S)**

Simon Warchol¹ ², Grace Guo¹ ², Johannes Knittel¹, Dan Freeman², Usha Bhalla¹, Jeremy L. Muhlich², Peter K. Sorger², and Hanspeter Pfister¹

¹ Harvard John A. Paulson School of Engineering and Applied Sciences<br>
² Laboratory of Systems Pharmacology, Harvard Medical School

Published in *IEEE Transactions on Visualization and Computer Graphics* (TVCG), vol. 32, no. 1, 2026, and presented at IEEE VIS 2025.

![The SEAL interface: a hybrid embedding view and a spatial image view above a set view of feature summaries](docs/teaser.jpg)

**SEAL's interface.** **(A)** The hybrid embedding view draws each cell as its own image crop, placed at its embedding coordinates. **(B)** The spatial image view shows the same cells in the original tissue. **(C)** The set view lists clusters and user selections side by side. **(D)** Set features show, for each set, which features matter most (importance) and how the set differs from the whole dataset (occurrence), and can add a set's neighbors or compare two sets. **(E)** Image channel controls.

## About

Embeddings such as UMAP are a common way to explore spatially-resolved data, like single cells segmented from multiplexed tissue images. A scatter plot of points, though, hides what each object looks like and where it sits in the image. SEAL links the embedding to the imaging data. Clusters and lasso selections are linked across both views, and every set is summarized with precomputed per-cell SHAP feature importance, feature enrichment against the whole dataset, spatial or embedding neighborhoods, and set operations (intersection, union, difference, complement) between two selections.

SEAL is built on [Vitessce](https://github.com/vitessce/vitessce) and [Viv](https://github.com/hms-dbmi/viv) and runs entirely in the browser, as a web app and as a notebook widget. It streams pyramidal OME-TIFF images straight from cloud storage, and computes set summaries, neighborhoods and set comparisons from each dataset's cell table and SHAP values.

## Demo datasets

| Dataset | ID | Description |
| --- | --- | --- |
| [Lung adenocarcinoma](https://sealvis.com/exemplar-001v2) | `exemplar-001v2` | 11,170 cells from a tissue microarray core, imaged with CyCIF over three cycles (six four-channel image tiles per cycle). [Open in Colab](https://colab.research.google.com/drive/19R40QsP7f5ZRu6L3BRfc3317_66yRL7S) |
| [Sloan Digital Sky Survey](https://sealvis.com/SDSS) | `SDSS` | 708 objects from multi-spectral SDSS imaging of galaxies NGC 450 and UGC 807, across five filters (u, g, r, i, z). |

The web app opens a dataset at `https://sealvis.com/<ID>`. Its files are public at `https://seal-vis.s3.us-east-1.amazonaws.com/<ID>/` (see [Data format](#data-format)).

## Using SEAL in a notebook

SEAL also ships as a Jupyter widget built with [anywidget](https://anywidget.dev). It is the web app's front end, analysis included, so it needs no server and runs in Jupyter and Google Colab. Install it from this repository (the built front end is checked in, so no JavaScript toolchain is needed):

```sh
pip install "git+https://github.com/simonwarchol/seal.git"
```

Then point the widget at a dataset's files:

```python
from seal_widget import Seal

base = "https://seal-vis.s3.us-east-1.amazonaws.com/exemplar-001v2"
config = {
    "datasetId": "exemplar-001v2",
    "imageUrl": f"{base}/image.ome.tif",
    "segmentationUrl": f"{base}/image.mask.ome.tif",
    "embeddingImageUrl": f"{base}/hybrid.ome.tif",
    "embeddingSegmentationUrl": f"{base}/hybrid.mask.ome.tif",
    "csvUrl": f"{base}/df.csv",
    "parquetUrl": f"{base}/df.parquet",
    "shapUrl": f"{base}/shap.parquet",
    "contourUrl": f"{base}/contour.json",
    "clusterColumns": ["cluster"],
}
Seal(config=config)
```

The cell table and SHAP values can also come from pandas DataFrames:

```python
import pandas as pd

cells = pd.read_parquet(f"{base}/df.parquet")  # stand-ins for your own DataFrames
shap_values = pd.read_parquet(f"{base}/shap.parquet")
Seal(config=config, df=cells, shap=shap_values)
```

`df` has one row per cell, with the columns of `df.parquet` (see [Data format](#data-format)), and takes the place of `csvUrl` and `parquetUrl`. `shap` has one row per row of `df`, in the same order, and takes the place of `shapUrl`. The config can then leave those three URLs out. The widget sends both DataFrames to the browser, which computes everything as it does for files at URLs. Images always come from the config's URLs.

## Data format

Each dataset is a folder with these files:

| File | Contents |
| --- | --- |
| `image.ome.tif` | Pyramidal OME-TIFF of the original image |
| `image.mask.ome.tif` | Segmentation mask whose label values are the `CellID`s |
| `hybrid.ome.tif` | Hybrid embedding image: each cell's crop drawn at its embedding position, without overlaps |
| `hybrid.mask.ome.tif` | Segmentation mask for the hybrid image |
| `df.csv`, `df.parquet` | One row per cell: `CellID`, `X_centroid`, `Y_centroid`, `UMAP_X`, `UMAP_Y` (in hybrid-image pixels), a cluster column (`cluster` by default) and one column per feature |
| `shap.parquet` | Absolute SHAP value of each feature for each cell, in the same row order as `df.parquet` |
| `contour.json` | Density contour lines of the embedding, as a list of polylines |

[`seal_widget/scripts.py`](seal_widget/scripts.py) shows how the hybrid image, SHAP values and contours were generated for the paper.

## Development

The front end is React + Vitessce, bundled with [Rsbuild](https://rsbuild.dev). The repository uses [Bun](https://bun.sh) (`bun.lockb`); npm also works.

```sh
bun install
bun run dev      # web app at http://localhost:3000
```

SEAL has no server. Its one analysis implementation, [`src/analysis/`](src/analysis/), runs in the browser for the web app and the widget alike. It reads a dataset's cell table and SHAP values with [hyparquet](https://github.com/hyparam/hyparquet), from their URLs or from the DataFrames passed to the widget, and computes set summaries, neighborhoods (with [flatbush](https://github.com/mourner/flatbush)) and set comparisons. It won't download files over 100 MB, so datasets whose tables are larger get no set summaries.

Other scripts:

| Command | Output |
| --- | --- |
| `bun run build` | Production web app in `build/dist/`: static files for any web host. Datasets are paths (`/SDSS`), so the host must answer unknown paths with `index.html` (the Pages workflow copies it to `404.html`) |
| `bun run widget` | Widget bundle in `seal_widget/static/`. It is checked in, and `pip install` uses it as is, so rebuild and commit it after front-end changes |

The Python package only hands the widget its config and DataFrames, so front-end and analysis changes need no Python changes. To try the widget, run `bun run widget`, then start `uv run jupyter lab` and run the [notebook example](#using-seal-in-a-notebook).

### Repository layout

| Path | What it is |
| --- | --- |
| `src/` | Front end shared by the web app and the widget |
| `src/analysis/` | Set summaries, neighborhoods and set comparisons, for the web app and the widget |
| `seal_widget/` | Python package: the anywidget wrapper (`__init__.py`), its built front end (`static/`) and the paper's preprocessing scripts (`scripts.py` and others) |
| `notebooks/` | Preprocessing and analysis notebooks from the paper |
| `.github/workflows/pages.yml` | Builds the web app and publishes it to GitHub Pages, which serves sealvis.com, on every push to `main` |

## Citation

If you use SEAL, please cite:

```bibtex
@article{warchol2026seal,
  author  = {Warchol, Simon and Guo, Grace and Knittel, Johannes and Freeman, Dan and Bhalla, Usha and Muhlich, Jeremy L. and Sorger, Peter K. and Pfister, Hanspeter},
  title   = {{SEAL}: Spatially-resolved Embedding Analysis with Linked Imaging Data},
  journal = {IEEE Transactions on Visualization and Computer Graphics},
  year    = {2026},
  volume  = {32},
  number  = {1},
  pages   = {484--494},
  doi     = {10.1109/TVCG.2025.3634794}
}
```
