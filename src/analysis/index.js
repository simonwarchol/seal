import { getDatasetConfig } from "../config/datasets.js";
import { compareSets, findNeighborhood, parseId, summarizeSelection } from "./compute.js";
import { loadDataset } from "./dataset.js";

// Set summaries, neighborhoods and set comparisons, computed in the browser from
// a dataset's cell table and SHAP values. This is SEAL's only implementation of
// them: the web app and the Jupyter widget both run it, and neither has a server.

// Where each dataset's two tables come from, as its config gives them (see
// preloadDataset).
const sources = new Map();

// A config gives the tables as URLs (parquetUrl, shapUrl) or, when DataFrames
// were passed to the widget, as the Parquet files' bytes (parquetData, shapData).
function sourcesOf(config) {
  return {
    table: config?.parquetData ?? config?.parquetUrl,
    shap: config?.shapData ?? config?.shapUrl,
  };
}

function tablesFor(datasetId) {
  // Until Viewer has registered the config, a hosted dataset's own files.
  const { table, shap } = sources.get(datasetId) ?? sourcesOf(getDatasetConfig(datasetId));
  if (!table || !shap) {
    return Promise.reject(new Error("the config gives no cell table and SHAP values (parquetUrl and shapUrl, or the widget's df and shap)"));
  }
  return loadDataset({ table, shap });
}

// Registers a dataset's config and starts loading its tables, so the first
// selection is quick.
export function preloadDataset(datasetId, config) {
  sources.set(datasetId, sourcesOf(config));
  return tablesFor(datasetId);
}

export async function requestSelection({ datasetId, body }) {
  return summarizeSelection(await tablesFor(datasetId), body.set.map(parseId));
}

export async function requestNeighborhood({ datasetId, body }) {
  return findNeighborhood(await tablesFor(datasetId), body);
}

export async function requestSetCompare({ datasetId, body }) {
  return compareSets(await tablesFor(datasetId), body);
}
