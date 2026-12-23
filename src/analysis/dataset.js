import { parquetMetadata, parquetRead, parquetSchema } from "hyparquet";
import { nanExtent, nanMean, sampleIndices } from "./stats.js";

// Loads a dataset's per-cell table (df.parquet) and SHAP values (shap.parquet)
// into typed arrays, once per dataset.

// Larger files are refused instead of downloaded. The demo datasets are a few
// MB; the unlisted WD-76845-097 and melanoma tables are hundreds of MB.
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const POSITION_COLUMNS = ["CellID", "X_centroid", "Y_centroid", "UMAP_X", "UMAP_Y"];
const SUBSAMPLE_SIZE = 1000;

const loaded = new Map();

export function loadDataset({ parquetUrl, shapUrl }) {
  const key = `${parquetUrl} ${shapUrl}`;
  if (!loaded.has(key)) {
    const loading = readDataset(parquetUrl, shapUrl);
    // Forget a failed load so the next request tries again.
    loading.catch(() => loaded.delete(key));
    loaded.set(key, loading);
  }
  return loaded.get(key);
}

async function readDataset(parquetUrl, shapUrl) {
  // One controller for both downloads, so a refused file stops the other one too.
  const controller = new AbortController();
  let tableFile;
  let shapFile;
  try {
    [tableFile, shapFile] = await Promise.all([fetchFile(parquetUrl, controller), fetchFile(shapUrl, controller)]);
  } catch (error) {
    controller.abort();
    throw error;
  }
  const tableMetadata = parquetMetadata(tableFile);
  const shapMetadata = parquetMetadata(shapFile);
  const rowCount = Number(tableMetadata.num_rows);
  if (Number(shapMetadata.num_rows) !== rowCount) {
    throw new Error(`${shapUrl} has ${shapMetadata.num_rows} rows, but ${parquetUrl} has ${rowCount}`);
  }

  // The features are the SHAP columns; df.parquet holds their raw values.
  const features = columnNames(shapMetadata);
  const tableColumns = [...new Set([...POSITION_COLUMNS, ...features])];
  const available = new Set(columnNames(tableMetadata));
  const missing = tableColumns.filter((name) => !available.has(name));
  if (missing.length > 0) {
    throw new Error(`${parquetUrl} has no column ${missing.join(", ")}`);
  }

  const [table, shap] = await Promise.all([
    readColumns(tableFile, tableMetadata, tableColumns),
    readColumns(shapFile, shapMetadata, features),
  ]);
  const featureValues = Object.fromEntries(features.map((feature) => [feature, table[feature]]));

  // Dataset-wide context returned with every selection, as the server did.
  const summary = {
    embedding_ranges: [nanExtent(table.UMAP_X), nanExtent(table.UMAP_Y)],
    spatial_ranges: [nanExtent(table.X_centroid), nanExtent(table.Y_centroid)],
    embedding_subsample: sampleIndices(rowCount, SUBSAMPLE_SIZE, 1).map((row) => [table.UMAP_X[row], table.UMAP_Y[row]]),
    spatial_subsample: sampleIndices(rowCount, SUBSAMPLE_SIZE, 2).map((row) => [table.X_centroid[row], table.Y_centroid[row]]),
    // The server averaged a fixed list of marker names; only the SHAP features are used.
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
