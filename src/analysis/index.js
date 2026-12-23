import { getDatasetConfig } from "../config/datasets.js";
import { compareSets, findNeighborhood, parseId, summarizeSelection } from "./compute.js";
import { loadDataset } from "./dataset.js";

// Set summaries, neighborhoods and set comparisons. When the Jupyter widget
// passes a `serverUrl` (it was given a DataFrame), they come from its Python
// server (seal_widget/main.py); otherwise they are computed in the browser from
// the dataset's cell table and SHAP values.

// The table files of datasets whose config names them, such as the widget's.
const tableUrls = new Map();

function tablesFor(datasetId) {
  return loadDataset(tableUrls.get(datasetId) || getDatasetConfig(datasetId));
}

// Starts downloading a dataset's tables so the first selection is quick. They
// are read from the config's `parquetUrl` and `shapUrl` when it has them, and
// from the dataset's seal-vis folder otherwise.
export function preloadDataset(datasetId, config) {
  if (config?.parquetUrl && config?.shapUrl) {
    tableUrls.set(datasetId, { parquetUrl: config.parquetUrl, shapUrl: config.shapUrl });
  }
  return tablesFor(datasetId);
}

// The widget's server can take a few minutes to start the first time it runs
// (Python compiles and caches its modules), so requests keep trying until then.
const SERVER_RETRY_MS = 2000;
const SERVER_WAIT_MS = 5 * 60 * 1000;

async function callServer(serverUrl, endpoint, datasetId, body) {
  const url = `${serverUrl}/${endpoint}/${datasetId}`;
  const giveUpAt = Date.now() + SERVER_WAIT_MS;
  let response;
  for (;;) {
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      break;
    } catch (error) {
      // fetch rejects when it can't reach the server at all.
      if (Date.now() >= giveUpAt) {
        throw new Error(`Could not reach the analysis server at ${serverUrl} (${error.message})`);
      }
      await new Promise((resolve) => setTimeout(resolve, SERVER_RETRY_MS));
    }
  }
  if (!response.ok) {
    throw new Error(`${endpoint} request failed (${response.status} ${response.statusText})`);
  }
  const { data } = await response.json();
  return data;
}

export async function requestSelection({ datasetId, serverUrl, body }) {
  if (serverUrl) return callServer(serverUrl, "selection", datasetId, body);
  return summarizeSelection(await tablesFor(datasetId), body.set.map(parseId));
}

export async function requestNeighborhood({ datasetId, serverUrl, body }) {
  if (serverUrl) return callServer(serverUrl, "neighborhood", datasetId, body);
  return findNeighborhood(await tablesFor(datasetId), body);
}

export async function requestSetCompare({ datasetId, serverUrl, body }) {
  if (serverUrl) return callServer(serverUrl, "set-compare", datasetId, body);
  return compareSets(await tablesFor(datasetId), body);
}
