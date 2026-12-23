import { parquetMetadata, parquetRead, parquetSchema } from "hyparquet";
import { nanExtent, nanMean, sampleIndices } from "./stats.js";

// Loads a dataset's per-cell table (df.parquet) and SHAP values (shap.parquet)
// into typed arrays, once per dataset. Each table comes from a source: the URL
// of its Parquet file or, for a DataFrame passed to the Jupyter widget, the
// file's bytes (an ArrayBuffer).

// Larger files are refused instead of downloaded. The demo datasets are a few
// MB.
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const POSITION_COLUMNS = ["CellID", "X_centroid", "Y_centroid", "UMAP_X", "UMAP_Y"];
const SUBSAMPLE_SIZE = 1000;

// Loads, by table source and then SHAP source.
const loaded = new Map();

export function loadDataset({ table, shap }) {
  if (!loaded.has(table)) loaded.set(table, new Map());
  const byShap = loaded.get(table);
  if (!byShap.has(shap)) {
    const loading = readDataset(table, shap);
    // Forget a failed load so the next request tries again.
    loading.catch(() => byShap.delete(shap));
    byShap.set(shap, loading);
  }
  return byShap.get(shap);
}

async function readDataset(tableSource, shapSource) {
  // One controller for both downloads, so a refused file stops the other one too.
  const controller = new AbortController();
  let tableFile;
  let shapFile;
  try {
    [tableFile, shapFile] = await Promise.all([readSource(tableSource, controller), readSource(shapSource, controller)]);
  } catch (error) {
    controller.abort();
    throw error;
  }
  const tableMetadata = parquetMetadata(tableFile);
  const shapMetadata = parquetMetadata(shapFile);
  const rowCount = Number(tableMetadata.num_rows);
  if (Number(shapMetadata.num_rows) !== rowCount) {
    throw new Error(`${sourceName(shapSource, "shap")} has ${shapMetadata.num_rows} rows, but ${sourceName(tableSource, "df")} has ${rowCount}`);
  }

  // The features are the SHAP columns; df.parquet holds their raw values.
  const features = columnNames(shapMetadata);
  const tableColumns = [...new Set([...POSITION_COLUMNS, ...features])];
  const available = new Set(columnNames(tableMetadata));
  const missing = tableColumns.filter((name) => !available.has(name));
  if (missing.length > 0) {
    throw new Error(`${sourceName(tableSource, "df")} has no column ${missing.join(", ")}`);
  }

  const [table, shap] = await Promise.all([
    readColumns(tableFile, tableMetadata, tableColumns),
    readColumns(shapFile, shapMetadata, features),
  ]);
  const featureValues = Object.fromEntries(features.map((feature) => [feature, table[feature]]));

  // Dataset-wide context returned with every selection.
  const summary = {
    embedding_ranges: [nanExtent(table.UMAP_X), nanExtent(table.UMAP_Y)],
    spatial_ranges: [nanExtent(table.X_centroid), nanExtent(table.Y_centroid)],
    embedding_subsample: sampleIndices(rowCount, SUBSAMPLE_SIZE, 1).map((row) => [table.UMAP_X[row], table.UMAP_Y[row]]),
    spatial_subsample: sampleIndices(rowCount, SUBSAMPLE_SIZE, 2).map((row) => [table.X_centroid[row], table.Y_centroid[row]]),
    // Averaged over the SHAP features only.
    global_mean_features: Object.fromEntries(features.map((feature) => [feature, nanMean(featureValues[feature])])),
  };

  return {
    rowCount,
    cellIds: table.CellID,
    coords: {
      spatial: [table.X_centroid, table.Y_centroid],
      embedding: [table.UMAP_X, table.UMAP_Y],
    },
    features,
    featureValues,
    shapValues: shap,
    summary,
    // Nearest-neighbor indexes, built on first use (see compute.js).
    indexes: {},
  };
}

function readSource(source, controller) {
  return typeof source === "string" ? fetchFile(source, controller) : source;
}

// argument: the widget's argument that gave the bytes (df or shap).
function sourceName(source, argument) {
  return typeof source === "string" ? source : `the widget's ${argument} DataFrame`;
}

// A plain GET of the whole file: the bucket's CORS rules allow GET but not HEAD,
// so hyparquet's range-request reader can't learn the file size.
async function fetchFile(url, controller) {
  const response = await fetch(url, { signal: controller.signal });
  if (!response.ok) {
    throw new Error(`Could not load ${url} (${response.status} ${response.statusText})`);
  }
  const size = Number(response.headers.get("Content-Length"));
  if (size > MAX_FILE_BYTES) {
    throw new Error(`${url} is ${Math.round(size / 1e6)} MB, too large to analyze in the browser`);
  }
  return response.arrayBuffer();
}

function columnNames(metadata) {
  return parquetSchema(metadata).children.map((column) => column.element.name);
}

// The named columns as Float64Arrays; nulls become NaN and int64 becomes Number.
async function readColumns(file, metadata, names) {
  const rowCount = Number(metadata.num_rows);
  const columns = Object.fromEntries(names.map((name) => [name, new Float64Array(rowCount)]));
  await parquetRead({
    file,
    metadata,
    columns: names,
    onChunk: ({ columnName, columnData, rowStart }) => {
      const target = columns[columnName];
      for (let i = 0; i < columnData.length; i++) {
        const value = columnData[i];
        target[rowStart + i] = value == null ? NaN : Number(value);
      }
    },
  });
  return columns;
}
